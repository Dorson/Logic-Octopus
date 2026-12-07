import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const appCodeChanged = process.env.APPLICATION_CODE_CHANGED === "true";
const requestedSamples = Number(process.env.BROWSER_AB_SAMPLES || 7);
const samplesPerBuild = Math.max(7, Number.isFinite(requestedSamples) ? Math.floor(requestedSamples) : 7);
const outputPath = process.env.BROWSER_AB_REPORT || "artifacts/browser-ab/report.json";
const timeoutMs = 120_000;

const prompts = [
  {
    id: "arithmetic",
    text: "What is 17 multiplied by 23? Give the exact number and one short explanation.",
    check: (reply) => /\b391\b/.test(reply),
  },
  {
    id: "deduction",
    text: "All glips are norks. All norks are vells. Are all glips vells? Answer yes or no and explain briefly.",
    check: (reply) => /therefore,\s*i can logically conclude that\s+yes,\s+all glips are vells\b/i.test(reply),
  },
  {
    id: "semicolon_deduction",
    text: "All zargs are plims; all plims are draves; are all zargs draves? Answer yes or no and explain briefly.",
    check: (reply) => /therefore,\s*i can logically conclude that\s+yes,\s+all zargs are draves\b/i.test(reply),
  },
  {
    id: "conditional_deduction",
    text: "Given that all glarns are troves and all troves are quills, are all glarns quills? Answer yes or no and explain briefly.",
    check: (reply) => /therefore,\s*i can logically conclude that\s+yes,\s+all glarns are quills\b/i.test(reply),
  },
  {
    id: "invalid_inference",
    text: "All glips are norks. Some norks are vells. Are all glips vells? Explain whether that conclusion is entailed or merely possible.",
    check: (reply) => /does not follow|not entailed|not established|not proven|insufficient information|not enough information|cannot conclude|cannot be concluded|not necessarily|undetermined/i.test(reply) && !/(?:yes|likely)[,;:]?\s+all glips are vells/i.test(reply),
  },
  {
    id: "uncertainty",
    text: "Sensor A reports 10 and sensor B reports 14, but neither sensor has a known calibration error. Can we infer the true value? State what is known and what remains uncertain.",
    check: (reply) =>
      /true value cannot be determined/i.test(reply) &&
      /calibration bias or offset/i.test(reply) &&
      /cannot be meaningfully subtracted or averaged|not a justified estimate of the true value/i.test(reply),
  },
  {
    id: "uncertainty_same_units",
    text: "Thermometer A reads 18 °C and thermometer B reads 20 °C; both are uncalibrated. Can either reading establish the actual temperature?",
    check: (reply) =>
      /true value cannot be determined/i.test(reply) &&
      /readings span 2 °c/i.test(reply) &&
      /midpoint is 19 °c/i.test(reply) &&
      /not a justified estimate of the true value/i.test(reply),
  },
  {
    id: "uncertainty_mixed_units",
    text: "Meter A reads 100 cm and meter B reads 3 m; neither meter has a known calibration offset. Can we infer the true value?",
    check: (reply) =>
      /true value cannot be determined/i.test(reply) &&
      /cannot be meaningfully subtracted or averaged/i.test(reply) &&
      !/midpoint/i.test(reply),
  },
];

const requiredReasoningProbeIds = [
  "deduction",
  "semicolon_deduction",
  "conditional_deduction",
  "invalid_inference",
];

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function parseCount(text, pattern) {
  const match = String(text || "").match(pattern);
  return match ? Number(match[1].replace(/,/g, "")) : null;
}

function isIgnorableNetworkError(value) {
  return /websocket|peerjs|err_connection_refused|net::err_(?:name_not_resolved|connection|timed_out|aborted)/i.test(value);
}

async function runBrowserSample(browser, build, url, sampleIndex) {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);

  const pageErrors = [];
  const consoleErrors = [];
  const appHttpErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const value = message.text();
    if (!isIgnorableNetworkError(value)) consoleErrors.push(value);
  });
  page.on("response", (response) => {
    if (response.status() < 400) return;
    const responseUrl = response.url();
    if (responseUrl.startsWith(url)) appHttpErrors.push({ status: response.status(), url: responseUrl });
  });

  await page.addInitScript(() => {
    const evidence = { eventLoopGapsMs: [], longTasksMs: [] };
    Object.defineProperty(window, "__logicOctopusEvidence", {
      value: evidence,
      configurable: false,
      writable: false,
    });
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      evidence.eventLoopGapsMs.push(now - previous);
      previous = now;
    }, 50);
    window.addEventListener("pagehide", () => window.clearInterval(timer), { once: true });
    try {
      const observer = new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries()) evidence.longTasksMs.push(entry.duration);
      });
      observer.observe({ type: "longtask", buffered: true });
    } catch {
      // Long-task entries are optional; event-loop sampling remains available.
    }
  });

  const startedAt = Date.now();
  let booted = false;
  let bootTimeMs = null;
  let runtime = null;
  const promptResults = [];
  let hypotheticalCleanup = null;
  let benchmark = null;
  let diagnostics = null;
  let browserMetrics = null;
  let fatalError = null;

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(window.Octopus && window.Octopus._booted === true && window.Octopus.cognition),
      null,
      { timeout: timeoutMs },
    );
    booted = true;
    bootTimeMs = Date.now() - startedAt;

    hypotheticalCleanup = await page.evaluate(() => {
      const agent = window.Octopus;
      const engine = agent?.deductionEngine;
      const graph = agent?.graph;
      const available =
        typeof engine?.addPremise === "function" &&
        typeof engine?.removePremise === "function" &&
        typeof engine?.findPremise === "function" &&
        typeof graph?.add === "function" &&
        typeof graph?.addNeighbor === "function" &&
        Array.isArray(engine?.deductionHistory) &&
        engine?.ruleEvidence instanceof Map;
      if (!available) {
        return {
          available: false,
          before: null,
          accepted: false,
          during: null,
          after: null,
          historyPreserved: false,
          ruleEvidencePreserved: false,
          preserved: false,
        };
      }

      // Seed one unique, already-existing universal edge. The test then adds
      // the same edge as a hypothetical premise and removes it. Legacy cleanup
      // deletes this permanent edge; a properly scoped hypothetical proof does not.
      const subject = "audit_hypothesis_scope_subject_20261207";
      const predicate = "audit_hypothesis_scope_predicate_20261207";
      const subjectNode = graph.add(subject, 0.5);
      const predicateNode = graph.add(predicate, 0.5);
      const seeded = graph.addNeighbor(subjectNode, predicateNode.id, predicate, "is_all");
      const before = Boolean(seeded && engine.findPremise(subject, predicate, "UA"));
      const historyBefore = engine.deductionHistory.length;
      const hadHypotheticalRule = engine.ruleEvidence.has("hypothetical");

      // Isolate cleanup behavior from stochastic contradiction scoring.
      const originalContradictionCheck = engine.checkContradiction;
      let addResult;
      try {
        engine.checkContradiction = () => null;
        addResult = engine.addPremise({
          type: "UA",
          quantifier: "all",
          subject,
          predicate,
          relation: "is_all",
        }, "hypothetical");
      } finally {
        engine.checkContradiction = originalContradictionCheck;
      }

      const accepted = addResult !== false;
      const during = Boolean(engine.findPremise(subject, predicate, "UA"));
      engine.removePremise({
        type: "UA",
        quantifier: "all",
        subject,
        predicate,
        relation: "is_all",
      });

      const after = Boolean(engine.findPremise(subject, predicate, "UA"));
      const historyPreserved = engine.deductionHistory.length === historyBefore;
      const ruleEvidencePreserved = engine.ruleEvidence.has("hypothetical") === hadHypotheticalRule;
      const scopeCleared = engine._hypotheticalPremiseSnapshots instanceof Map
        ? engine._hypotheticalPremiseSnapshots.size === 0
        : false;
      const preserved = before && accepted && during && after &&
        historyPreserved && ruleEvidencePreserved && scopeCleared;

      return {
        available,
        before,
        accepted,
        during,
        after,
        historyPreserved,
        ruleEvidencePreserved,
        scopeCleared,
        preserved,
        historyBefore,
        historyAfter: engine.deductionHistory.length,
      };
    });

    runtime = await page.evaluate(() => {
      const agent = window.Octopus;
      const paint = performance.getEntriesByType("paint");
      return {
        state: agent.state ?? null,
        generation: agent.generation ?? null,
        workerTier: agent.workerBridge?.activeTier ?? null,
        workerActive: Boolean(agent.workerBridge?.isWorkerActive),
        graphNodeCount: agent.graph?.nodes?.size ?? null,
        firstContentfulPaintMs: paint.find((entry) => entry.name === "first-contentful-paint")?.startTime ?? null,
      };
    });

    // Alternate whether the negative entailment probe runs before or after
    // valid syllogisms so cache/context-order contamination is observable.
    const invalidInferencePrompt = prompts.find((prompt) => prompt.id === "invalid_inference");
    const promptSequence = sampleIndex % 2 === 0
      ? [prompts[0], invalidInferencePrompt, ...prompts.slice(1).filter((prompt) => prompt.id !== "invalid_inference")]
      : prompts;

    for (const prompt of promptSequence) {
      const beforeCount = await page.locator("#dialogue-log .msg").count();
      const requestStartedAt = Date.now();
      await page.locator("#user-input").fill(prompt.text);
      await page.locator("#btn-send").click();
      await page.waitForFunction(
        (priorCount) => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          return messages.slice(priorCount).some((message) => {
            const sender = message.querySelector(".msg-sender")?.textContent?.trim().toUpperCase();
            const body = message.querySelector(".msg-body")?.textContent?.trim();
            return Boolean(sender && sender !== "USER" && sender !== "SYSTEM" && body);
          });
        },
        beforeCount,
        { timeout: timeoutMs },
      );

      const response = await page.locator("#dialogue-log .msg").evaluateAll((messages, priorCount) => {
        const newMessages = messages.slice(priorCount);
        const assistantMessages = newMessages.filter((message) => {
          const sender = message.querySelector(".msg-sender")?.textContent?.trim().toUpperCase();
          return sender && sender !== "USER" && sender !== "SYSTEM";
        });
        const last = assistantMessages.at(-1);
        return {
          sender: last?.querySelector(".msg-sender")?.textContent?.trim() ?? null,
          text: last?.querySelector(".msg-body")?.textContent?.trim() ?? "",
        };
      }, beforeCount);

      const reply = response.text || "";
      promptResults.push({
        id: prompt.id,
        latencyMs: Date.now() - requestStartedAt,
        sender: response.sender,
        reply,
        nonEmpty: reply.length > 0,
        qualityCheckPassed: prompt.check(reply),
      });

    }

    browserMetrics = await page.evaluate(() => {
      const evidence = window.__logicOctopusEvidence || { eventLoopGapsMs: [], longTasksMs: [] };
      const memory = performance.memory?.usedJSHeapSize ?? null;
      const sorted = [...evidence.eventLoopGapsMs].filter(Number.isFinite).sort((a, b) => a - b);
      const p95Index = sorted.length ? Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1) : -1;
      return {
        eventLoopSamples: sorted.length,
        eventLoopGapP95Ms: p95Index >= 0 ? sorted[p95Index] : null,
        eventLoopGapMaxMs: sorted.length ? sorted[sorted.length - 1] : null,
        longTaskCount: evidence.longTasksMs.length,
        longTaskTotalMs: evidence.longTasksMs.reduce((sum, duration) => sum + duration, 0),
        longTaskMaxMs: evidence.longTasksMs.length ? Math.max(...evidence.longTasksMs) : 0,
        usedHeapBytes: memory,
      };
    });

    // Exercise the same in-app, checksum-gated subsystem comparisons in the actual browser.
    await page.locator('[data-view="view-benchmark"]').click();
    await page.waitForFunction(
      () => document.querySelector("#view-benchmark")?.classList.contains("active"),
      null,
      { timeout: 15_000 },
    );
    await page.locator("#bench-iter-select").selectOption("500");
    await page.locator("#btn-run-ab-benchmarks").click();
    await page.waitForFunction(
      () => {
        const summary = document.querySelector("#ab-bench-summary");
        const status = document.querySelector("#benchmark-status-pill")?.textContent || "";
        return Boolean(summary) && !status.includes("BENCHMARKING");
      },
      null,
      { timeout: timeoutMs },
    );

    benchmark = await page.evaluate(() => {
      const cells = Array.from(document.querySelectorAll("#ab-bench-summary .ab-summary-cell"));
      const values = cells.map((cell) => ({
        label: cell.querySelector(".ab-summary-label")?.textContent?.trim() || "",
        value: cell.querySelector(".ab-summary-val")?.textContent?.trim() || "",
      }));
      const cards = Array.from(document.querySelectorAll(".ab-card"));
      const parityVerifiedCards = cards.filter((card) =>
        /PARITY VERIFIED/.test(card.querySelector(".ab-card-foot")?.textContent || ""),
      ).length;
      return {
        values,
        suiteCount: cards.length,
        parityVerifiedCards,
        status: document.querySelector("#benchmark-status-pill")?.textContent?.trim() || "",
        summaryText: document.querySelector("#ab-bench-summary")?.textContent?.trim() || "",
      };
    });
    benchmark.checksumFailureSuites = parseCount(
      benchmark.values.find((item) => /Checksum Failures/i.test(item.label))?.value,
      /^(\d+)/,
    );

    // Run the real in-app self-diagnostics after benchmarking.
    await page.locator("#btn-run-tests").click();
    await page.waitForFunction(
      () => document.querySelector("#benchmark-results")?.textContent?.includes("DIAGNOSTICS COMPLETE"),
      null,
      { timeout: timeoutMs },
    );
    const diagnosticText = await page.locator("#benchmark-results").innerText();
    const diagnosticCounts = diagnosticText.match(/Passed:\s*([\d,]+)\s*\|\s*Failed:\s*([\d,]+)/i);
    const diagnosticFailedTests = diagnosticText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^\[FAIL\]/i.test(line));
    diagnostics = {
      passed: diagnosticCounts ? Number(diagnosticCounts[1].replace(/,/g, "")) : null,
      failed: diagnosticCounts ? Number(diagnosticCounts[2].replace(/,/g, "")) : null,
      failedTests: diagnosticFailedTests,
      completed: diagnosticText.includes("DIAGNOSTICS COMPLETE"),
      tail: diagnosticText.slice(-1200),
    };
  } catch (error) {
    fatalError = error instanceof Error ? error.message : String(error);
  }

  const errors = {
    pageErrors,
    consoleErrors,
    appHttpErrors,
  };
  const sample = {
    build,
    sampleIndex,
    booted,
    bootTimeMs,
    runtime,
    prompts: promptResults,
    hypotheticalCleanup,
    browserMetrics,
    benchmark,
    diagnostics,
    errors,
    fatalError,
  };

  await context.close();
  return sample;
}

async function runBuildSamples(browser, build, url) {
  const samples = [];
  for (let index = 0; index < samplesPerBuild; index++) {
    console.log(`[browser-ab] ${build} sample ${index + 1}/${samplesPerBuild}: ${url}`);
    samples.push(await runBrowserSample(browser, build, url, index + 1));
  }
  return samples;
}

function summarize(samples) {
  const promptIds = prompts.map((prompt) => prompt.id);
  const responses = samples.flatMap((sample) => sample.prompts);
  const benchmarkSamples = samples.map((sample) => sample.benchmark).filter(Boolean);
  const diagnosticSamples = samples.map((sample) => sample.diagnostics).filter(Boolean);
  const runtimeErrors = samples.flatMap((sample) => [
    ...sample.errors.pageErrors,
    ...sample.errors.consoleErrors,
    ...sample.errors.appHttpErrors.map((error) => `${error.status} ${error.url}`),
  ]);

  const qualityByPrompt = Object.fromEntries(promptIds.map((id) => {
    const checks = responses.filter((response) => response.id === id);
    return [id, {
      samples: checks.length,
      passed: checks.filter((response) => response.qualityCheckPassed).length,
    }];
  }));

  const benchmarkSuiteCounts = benchmarkSamples.map((sample) => sample.suiteCount);
  const checksumFailures = benchmarkSamples.map((sample) => sample.checksumFailureSuites);
  const diagnosticFailures = diagnosticSamples.map((sample) => sample.failed);

  const functionalPass = samples.length === samplesPerBuild &&
    samples.every((sample) =>
      sample.booted &&
      Number.isFinite(sample.bootTimeMs) &&
      sample.bootTimeMs > 0 &&
      sample.prompts.length === prompts.length &&
      sample.prompts.every((response) =>
        response.nonEmpty &&
        Number.isFinite(response.latencyMs) &&
        response.latencyMs >= 0
      ) &&
      ["eventLoopGapP95Ms", "eventLoopGapMaxMs", "longTaskTotalMs", "usedHeapBytes"]
        .every((field) => Number.isFinite(sample.browserMetrics?.[field]) && sample.browserMetrics[field] >= 0) &&
      sample.benchmark?.suiteCount === 23 &&
      sample.benchmark?.parityVerifiedCards === 23 &&
      sample.benchmark?.checksumFailureSuites === 0 &&
      sample.diagnostics?.completed === true &&
      Number.isFinite(sample.diagnostics?.passed) &&
      Number.isFinite(sample.diagnostics?.failed) &&
      sample.errors.pageErrors.length === 0 &&
      sample.errors.consoleErrors.length === 0 &&
      sample.errors.appHttpErrors.length === 0 &&
      !sample.fatalError
    );

  return {
    samples: samples.length,
    functionalPass,
    bootTimeMedianMs: median(samples.map((sample) => sample.bootTimeMs)),
    responseLatencyMedianMs: median(responses.map((response) => response.latencyMs)),
    eventLoopGapP95MedianMs: median(samples.map((sample) => sample.browserMetrics?.eventLoopGapP95Ms)),
    eventLoopGapMaxMedianMs: median(samples.map((sample) => sample.browserMetrics?.eventLoopGapMaxMs)),
    longTaskTotalMedianMs: median(samples.map((sample) => sample.browserMetrics?.longTaskTotalMs)),
    usedHeapMedianBytes: median(samples.map((sample) => sample.browserMetrics?.usedHeapBytes)),
    semanticQualityChecks: qualityByPrompt,
    semanticQualityPassed: Object.values(qualityByPrompt).reduce((sum, entry) => sum + entry.passed, 0),
    semanticQualityTotal: Object.values(qualityByPrompt).reduce((sum, entry) => sum + entry.samples, 0),
    hypotheticalCleanupAvailableSamples: samples.filter((sample) => sample.hypotheticalCleanup?.available === true).length,
    hypotheticalCleanupPreservedSamples: samples.filter((sample) =>
      sample.hypotheticalCleanup?.available === true &&
      sample.hypotheticalCleanup.before === true &&
      sample.hypotheticalCleanup.after === true &&
      sample.hypotheticalCleanup.preserved === true
    ).length,
    benchmarkSuiteCounts,
    parityVerifiedCardCounts: benchmarkSamples.map((sample) => sample.parityVerifiedCards),
    checksumFailureCounts: checksumFailures,
    diagnosticFailureCounts: diagnosticFailures,
    diagnosticPassedCounts: diagnosticSamples.map((sample) => sample.passed),
    diagnosticFailedTests: [...new Set(diagnosticSamples.flatMap((sample) => sample.failedTests || []))].sort(),
    runtimeErrors,
  };
}

function withinRegression(candidate, baseline, field, tolerance) {
  const base = baseline[field];
  const next = candidate[field];
  // Missing or invalid measurements are unverified, never a pass.
  if (!Number.isFinite(base) || !Number.isFinite(next) || base < 0 || next < 0) return false;
  if (base === 0) return next === 0;
  return next <= base * (1 + tolerance);
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  let baselineSamples = [];
  let candidateSamples = [];
  try {
    // Paired order is alternated to reduce warm-cache and thermal-order bias.
    for (let pair = 0; pair < samplesPerBuild; pair++) {
      const order = pair % 2 === 0
        ? [{ build: "baseline", url: baselineUrl }, { build: "candidate", url: candidateUrl }]
        : [{ build: "candidate", url: candidateUrl }, { build: "baseline", url: baselineUrl }];
      for (const item of order) {
        const sample = await runBrowserSample(browser, item.build, item.url, pair + 1);
        if (item.build === "baseline") baselineSamples.push(sample);
        else candidateSamples.push(sample);
      }
    }
  } finally {
    await browser.close();
  }

  const baseline = summarize(baselineSamples);
  const candidate = summarize(candidateSamples);
  const requiredMetricsAvailable = [
    "bootTimeMedianMs",
    "responseLatencyMedianMs",
    "eventLoopGapP95MedianMs",
    "eventLoopGapMaxMedianMs",
    "longTaskTotalMedianMs",
    "usedHeapMedianBytes",
  ].every((field) =>
    Number.isFinite(baseline[field]) &&
    Number.isFinite(candidate[field]) &&
    baseline[field] >= 0 &&
    candidate[field] >= 0
  );
  const baselineDiagnosticFailures = new Set(baseline.diagnosticFailedTests);
  const diagnosticNoRegression =
    Math.max(...candidate.diagnosticFailureCounts) <= Math.max(...baseline.diagnosticFailureCounts) &&
    candidate.diagnosticFailedTests.every((failure) => baselineDiagnosticFailures.has(failure));
  const noRegression = requiredMetricsAvailable &&
    withinRegression(candidate, baseline, "bootTimeMedianMs", 0.08) &&
    withinRegression(candidate, baseline, "responseLatencyMedianMs", 0.08) &&
    withinRegression(candidate, baseline, "eventLoopGapP95MedianMs", 0.10) &&
    withinRegression(candidate, baseline, "eventLoopGapMaxMedianMs", 0.20) &&
    withinRegression(candidate, baseline, "longTaskTotalMedianMs", 0.15) &&
    withinRegression(candidate, baseline, "usedHeapMedianBytes", 0.15) &&
    candidate.semanticQualityPassed >= baseline.semanticQualityPassed &&
    candidate.semanticQualityTotal >= baseline.semanticQualityTotal &&
    diagnosticNoRegression;

  const pairedWins = Object.fromEntries([
    "bootTimeMedianMs",
    "responseLatencyMedianMs",
    "eventLoopGapP95MedianMs",
  ].map((field) => {
    let wins = 0;
    for (let index = 1; index <= samplesPerBuild; index++) {
      const base = baselineSamples.find((sample) => sample.sampleIndex === index);
      const next = candidateSamples.find((sample) => sample.sampleIndex === index);
      const baseValue = field === "bootTimeMedianMs" ? base?.bootTimeMs
        : field === "responseLatencyMedianMs" ? median(base?.prompts.map((prompt) => prompt.latencyMs) || [])
        : base?.browserMetrics?.eventLoopGapP95Ms;
      const nextValue = field === "bootTimeMedianMs" ? next?.bootTimeMs
        : field === "responseLatencyMedianMs" ? median(next?.prompts.map((prompt) => prompt.latencyMs) || [])
        : next?.browserMetrics?.eventLoopGapP95Ms;
      if (Number.isFinite(baseValue) && Number.isFinite(nextValue) && nextValue < baseValue) wins++;
    }
    return [field, wins];
  }));

  const improvementEvidence = [
    ["bootTimeMedianMs", 0.05],
    ["responseLatencyMedianMs", 0.05],
    ["eventLoopGapP95MedianMs", 0.05],
  ].some(([field, threshold]) => {
    const base = baseline[field];
    const next = candidate[field];
    const requiredWins = Math.ceil(samplesPerBuild * (2 / 3));
    return Number.isFinite(base) && Number.isFinite(next) && base > 0 &&
      next <= base * (1 - threshold) && pairedWins[field] >= requiredWins;
  });

  const baselineQualityBySample = baselineSamples.map((sample) =>
    sample.prompts.filter((prompt) => prompt.qualityCheckPassed).length
  );
  const candidateQualityBySample = candidateSamples.map((sample) =>
    sample.prompts.filter((prompt) => prompt.qualityCheckPassed).length
  );
  let semanticQualityPairedWins = 0;
  for (let index = 1; index <= samplesPerBuild; index++) {
    const baselineCount = baselineQualityBySample[index - 1];
    const candidateCount = candidateQualityBySample[index - 1];
    if (Number.isFinite(baselineCount) && Number.isFinite(candidateCount) &&
        candidateCount > baselineCount) {
      semanticQualityPairedWins++;
    }
  }
  const semanticQualityImprovementEvidence =
    Number.isFinite(median(baselineQualityBySample)) &&
    Number.isFinite(median(candidateQualityBySample)) &&
    median(candidateQualityBySample) >= median(baselineQualityBySample) + 1 &&
    semanticQualityPairedWins >= Math.ceil(samplesPerBuild * (2 / 3));

  // This candidate changes reasoning correctness. A performance-only win must not
  // promote it when the actual reasoning smoke checks remain unchanged.
  const requiredReasoningProbePasses = Object.fromEntries(
    requiredReasoningProbeIds.map((id) => [
      id,
      candidate.semanticQualityChecks[id]?.passed === samplesPerBuild,
    ]),
  );
  const hypotheticalCleanupPass =
    candidate.hypotheticalCleanupAvailableSamples === samplesPerBuild &&
    candidate.hypotheticalCleanupPreservedSamples === samplesPerBuild;
  const criticalReasoningProbesPass =
    Object.values(requiredReasoningProbePasses).every(Boolean) &&
    hypotheticalCleanupPass;

  const promotionEligible = appCodeChanged && baseline.functionalPass &&
    candidate.functionalPass && noRegression && semanticQualityImprovementEvidence &&
    criticalReasoningProbesPass;

  const report = {
    generatedAt: new Date().toISOString(),
    baselineUrl,
    candidateUrl,
    appCodeChanged,
    samplesPerBuild,
    methodology: {
      browser: "Playwright Chromium",
      pairedOrder: "Alternating baseline/candidate order",
      viewport: "1365x900",
      userPromptsPerSample: prompts.map(({ id }) => id),
      inBrowserSubsystemBenchmarks: "23 suites, 500 iterations, exact checksum parity",
      selfDiagnostics: "Run through the application's Benchmark & Testing UI; existing baseline failures are recorded and may not increase or spread to new tests",
      promotionThresholds: {
        startupLatencyRegressionMax: "8%",
        responseLatencyRegressionMax: "8%",
        eventLoopP95RegressionMax: "10%",
        eventLoopMaxRegressionMax: "20%",
        totalLongTaskRegressionMax: "15%",
        usedHeapRegressionMax: "15%",
        semanticQuality: "Must not regress; all critical positive and negative entailment probes must pass in every candidate sample",
        requiredImprovementWhenApplicationCodeChanges: "At least one additional semantic correctness probe must pass at the median with paired wins in two-thirds of runs; performance-only improvements cannot promote reasoning changes; all regression guardrails and critical entailment probes must pass",
        minimumPairedSamples: 7,
        requiredReasoningProbes: requiredReasoningProbeIds,
      },
      caveat: "Semantic prompt checks are deterministic heuristic smoke checks, not a general intelligence benchmark.",
    },
    baseline,
    candidate,
    noRegression,
    pairedWins,
    baselineQualityBySample,
    candidateQualityBySample,
    semanticQualityPairedWins,
    semanticQualityImprovementEvidence,
    improvementEvidence,
    requiredReasoningProbePasses,
    hypotheticalCleanupPass,
    criticalReasoningProbesPass,
    promotionEligible,
    rawSamples: { baseline: baselineSamples, candidate: candidateSamples },
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    baseline: {
      functionalPass: baseline.functionalPass,
      bootTimeMedianMs: baseline.bootTimeMedianMs,
      responseLatencyMedianMs: baseline.responseLatencyMedianMs,
      eventLoopGapP95MedianMs: baseline.eventLoopGapP95MedianMs,
      semanticQualityPassed: baseline.semanticQualityPassed,
      runtimeErrors: baseline.runtimeErrors.length,
    },
    candidate: {
      functionalPass: candidate.functionalPass,
      bootTimeMedianMs: candidate.bootTimeMedianMs,
      responseLatencyMedianMs: candidate.responseLatencyMedianMs,
      eventLoopGapP95MedianMs: candidate.eventLoopGapP95MedianMs,
      semanticQualityPassed: candidate.semanticQualityPassed,
      runtimeErrors: candidate.runtimeErrors.length,
    },
    noRegression,
    improvementEvidence,
    hypotheticalCleanupPass,
    criticalReasoningProbesPass,
    promotionEligible,
    report: outputPath,
  }, null, 2));

  if (!baseline.functionalPass || !candidate.functionalPass || (appCodeChanged && !promotionEligible)) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("[browser-ab] fatal:", error);
  process.exitCode = 1;
});
