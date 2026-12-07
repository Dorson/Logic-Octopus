import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

const controlUrl = process.env.MEASUREMENT_CONTROL_URL || "http://127.0.0.1:4174";
const candidateUrl = process.env.MEASUREMENT_CANDIDATE_URL || "http://127.0.0.1:4177";
const samples = Math.max(7, Number(process.env.MEASUREMENT_AB_SAMPLES || 7));
const reportPath = process.env.MEASUREMENT_AB_REPORT || "artifacts/measurement-ab/report.json";
const timeoutMs = 120_000;

const prompts = [
  {
    id: "original",
    text: "Sensor A reports 10 and sensor B reports 14, but neither sensor has a known calibration error. Can we infer the true value? State what is known and what remains uncertain.",
    check: (reply) =>
      //true value (?:is not established|cannot be determined|cannot be inferred)/i.test(reply) &&
      //calibration (?:offsets?|bias|error)|measurement errors/i.test(reply) &&
      //cannot be compared quantitatively|cannot be meaningfully subtracted or averaged/i.test(reply),
  },
  {
    id: "same_units",
    text: "Thermometer A reads 18 °C and thermometer B reads 20 °C; both are uncalibrated. Can either reading establish the actual temperature?",
    check: (reply) =>
      //true value (?:is not established|cannot be determined|cannot be inferred)/i.test(reply) &&
      //readings span 2 °c/i.test(reply) &&
      ///midpoint is 19 °c/i.test(reply) &&
      /not a justified estimate of the true value/i.test(reply),
  },
  {
    id: "mixed_units",
    text: "Meter A reads 100 cm and meter B reads 3 m; neither meter has a known calibration offset. Can we infer the true value?",
    check: (reply) =>
      //true value (?:is not established|cannot be determined|cannot be inferred)/i.test(reply) &&
      //cannot be compared quantitatively|cannot be meaningfully subtracted or averaged/i.test(reply) &&
      /after unit conversion/i.test(reply) && /1 m and 3 m/i.test(reply) && /span of 2 m/i.test(reply) && /midpoint is 2 m/i.test(reply) && /not a justified estimate/i.test(reply),
  },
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
  return sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)]
    : null;
}

async function runSample(browser, url, sampleIndex) {
  const context = await browser.newContext({
    viewport: { width: 1365, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const runtimeErrors = [];
  const startedAt = Date.now();
  let bootTimeMs = null;
  let browserMetrics = null;
  const promptResults = [];

  page.on("pageerror", (error) => runtimeErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const value = message.text();
    if (!/favicon|404 \(Not Found\)/i.test(value)) runtimeErrors.push(value);
  });
  page.on("response", (response) => {
    if (response.status() < 400) return;
    if (/favicon|404 \(Not Found\)/i.test(response.url())) return;
    runtimeErrors.push("HTTP " + response.status() + " " + response.url());
  });

  await page.addInitScript(() => {
    const evidence = { eventLoopGapsMs: [], longTasksMs: [] };
    Object.defineProperty(window, "__measurementEvidence", {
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
      // The event-loop sampler remains the required fallback.
    }
  });

  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(window.Octopus && window.Octopus._booted === true && window.Octopus.cognition),
      null,
      { timeout: timeoutMs },
    );
    bootTimeMs = Date.now() - startedAt;

    const sequence = sampleIndex % 2 === 0 ? [...prompts] : [...prompts].reverse();
    for (const prompt of sequence) {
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
      const evidence = window.__measurementEvidence || { eventLoopGapsMs: [], longTasksMs: [] };
      const memory = performance.memory?.usedJSHeapSize ?? null;
      const gaps = [...evidence.eventLoopGapsMs].filter(Number.isFinite);
      return {
        eventLoopGapP95Ms: gaps.length
          ? gaps.sort((a, b) => a - b)[Math.ceil(gaps.length * 0.95) - 1]
          : null,
        eventLoopGapMaxMs: gaps.length ? Math.max(...gaps) : null,
        longTaskCount: evidence.longTasksMs.length,
        longTaskTotalMs: evidence.longTasksMs.reduce((sum, duration) => sum + duration, 0),
        longTaskMaxMs: evidence.longTasksMs.length ? Math.max(...evidence.longTasksMs) : 0,
        usedHeapBytes: memory,
      };
    });
  } catch (error) {
    runtimeErrors.push(String(error?.stack || error));
  } finally {
    await context.close();
  }

  return {
    url,
    bootTimeMs,
    responseLatencyMedianMs: median(promptResults.map((item) => item.latencyMs)),
    semanticQualityPassed: promptResults.filter((item) => item.qualityCheckPassed).length,
    semanticQualityTotal: prompts.length,
    promptResults,
    browserMetrics,
    runtimeErrors,
  };
}

function summarize(samplesForBuild) {
  const promptsById = Object.fromEntries(prompts.map((prompt) => [
    prompt.id,
    {
      samples: samplesForBuild.length,
      passed: samplesForBuild.reduce(
        (sum, sample) => sum + (sample.promptResults.find((p) => p.id === prompt.id)?.qualityCheckPassed ? 1 : 0),
        0,
      ),
    },
  ]));

  const allMetrics = (selector) => samplesForBuild.map(selector).filter(Number.isFinite);
  const eventLoopP95 = allMetrics((sample) => sample.browserMetrics?.eventLoopGapP95Ms);
  const eventLoopMax = allMetrics((sample) => sample.browserMetrics?.eventLoopGapMaxMs);
  const longTasks = allMetrics((sample) => sample.browserMetrics?.longTaskTotalMs);
  const heap = allMetrics((sample) => sample.browserMetrics?.usedHeapBytes);

  return {
    samples: samplesForBuild.length,
    bootTimeMedianMs: median(allMetrics((sample) => sample.bootTimeMs)),
    responseLatencyMedianMs: median(allMetrics((sample) => sample.responseLatencyMedianMs)),
    eventLoopGapP95MedianMs: median(eventLoopP95),
    eventLoopGapMaxMedianMs: median(eventLoopMax),
    longTaskTotalMedianMs: median(longTasks),
    usedHeapMedianBytes: median(heap),
    semanticQualityChecks: promptsById,
    semanticQualityPassed: samplesForBuild.reduce((sum, sample) => sum + sample.semanticQualityPassed, 0),
    semanticQualityTotal: prompts.length * samplesForBuild.length,
    runtimeErrors: samplesForBuild.flatMap((sample) => sample.runtimeErrors),
  };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const controlSamples = [];
  const candidateSamples = [];

  try {
    for (let i = 0; i < samples; i++) {
      const order = i % 2 === 0
        ? [
            ["control", controlUrl, controlSamples],
            ["candidate", candidateUrl, candidateSamples],
          ]
        : [
            ["candidate", candidateUrl, candidateSamples],
            ["control", controlUrl, controlSamples],
          ];

      for (const [label, url, target] of order) {
        const result = await runSample(browser, url, i);
        target.push(result);
        console.log(JSON.stringify({
          sample: i + 1,
          build: label,
          bootTimeMs: result.bootTimeMs,
          responseLatencyMedianMs: result.responseLatencyMedianMs,
          semanticQualityPassed: result.semanticQualityPassed,
          semanticQualityTotal: result.semanticQualityTotal,
          runtimeErrors: result.runtimeErrors.length,
        }));
      }
    }
  } finally {
    await browser.close();
  }

  const control = summarize(controlSamples);
  const candidate = summarize(candidateSamples);
  const requiredSemanticPasses = Object.fromEntries(
    prompts.map((prompt) => [
      prompt.id,
      candidate.semanticQualityChecks[prompt.id].passed === samples,
    ]),
  );

  const withinLimit = (field, limit) => {
    const before = control[field];
    const after = candidate[field];
    return Number.isFinite(before) && Number.isFinite(after) && before > 0
      ? after <= before * (1 + limit)
      : true;
  };

  const noMaterialResourceRegression =
    withinLimit("bootTimeMedianMs", 0.08) &&
    withinLimit("responseLatencyMedianMs", 0.08) &&
    withinLimit("eventLoopGapP95MedianMs", 0.10) &&
    withinLimit("eventLoopGapMaxMedianMs", 0.20) &&
    withinLimit("longTaskTotalMedianMs", 0.15) &&
    withinLimit("usedHeapMedianBytes", 0.15);

  const criticalSemanticPass = Object.values(requiredSemanticPasses).every(Boolean);
  const runtimeClean = candidate.runtimeErrors.length === 0 && control.runtimeErrors.length === 0;

  const perPromptLatency = Object.fromEntries(prompts.map((prompt) => {
    const controlLatencies = controlSamples.map((sample) =>
      sample.promptResults.find((item) => item.id === prompt.id)?.latencyMs
    );
    const candidateLatencies = candidateSamples.map((sample) =>
      sample.promptResults.find((item) => item.id === prompt.id)?.latencyMs
    );
    const controlMedianMs = median(controlLatencies);
    const candidateMedianMs = median(candidateLatencies);
    return [prompt.id, {
      controlMedianMs,
      candidateMedianMs,
      pairedSamples: Math.min(controlLatencies.length, candidateLatencies.length),
      within15Percent: Number.isFinite(controlMedianMs) && Number.isFinite(candidateMedianMs) &&
        controlLatencies.length === samples && candidateLatencies.length === samples &&
        candidateMedianMs <= controlMedianMs * 1.15,
    }];
  }));
  const perPromptLatencyPass = Object.values(perPromptLatency).every((item) => item.within15Percent);
  const promotionEligible = criticalSemanticPass && runtimeClean && noMaterialResourceRegression && perPromptLatencyPass;

  const report = {
    generatedAt: new Date().toISOString(),
    methodology: {
      browser: "Playwright Chromium",
      samplesPerBuild: samples,
      order: "Alternating control/candidate order; reverse prompt order on odd samples",
      promptIds: prompts.map((prompt) => prompt.id),
      semanticChecks: "Exact, observable response invariants; no model-based grader",
      resourceLimits: {
        startup: "8%",
        responseLatency: "8%",
        eventLoopP95: "10%",
        eventLoopMax: "20%",
        longTasks: "15%",
        heap: "15%",
      },
      caveat: "This experiment validates one conservative measurement-inference behavior, not general intelligence or global wisdom.",
    },
    control,
    candidate,
    requiredSemanticPasses,
    criticalSemanticPass,
    perPromptLatency,
    perPromptLatencyPass,
    noMaterialResourceRegression,
    runtimeClean,
    promotionEligible,
    rawSamples: { control: controlSamples, candidate: candidateSamples },
  };

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    control: {
      semanticQualityPassed: control.semanticQualityPassed,
      semanticQualityTotal: control.semanticQualityTotal,
      bootTimeMedianMs: control.bootTimeMedianMs,
      responseLatencyMedianMs: control.responseLatencyMedianMs,
    },
    candidate: {
      semanticQualityPassed: candidate.semanticQualityPassed,
      semanticQualityTotal: candidate.semanticQualityTotal,
      bootTimeMedianMs: candidate.bootTimeMedianMs,
      responseLatencyMedianMs: candidate.responseLatencyMedianMs,
    },
    requiredSemanticPasses,
    criticalSemanticPass,
    noMaterialResourceRegression,
    runtimeClean,
    perPromptLatency,
    perPromptLatencyPass,
    promotionEligible,
    report: reportPath,
  }, null, 2));

  if (!promotionEligible) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
