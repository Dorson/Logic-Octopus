#!/usr/bin/env node
/**
 * Cycle 5 Evidence-Based Benchmark & Live Chromium Audit Harness
 * Measures Global Workspace repetition, VERIFY_PENDING floods, StateTransitionVerifier
 * false stall interventions, self_test_run churn, and long-horizon stability.
 *
 * Strictly read-only during live feed observation; lives outside src/.
 *
 * Usage:
 *   node experiments/gw_stall_gating_live_ab.mjs --mode=baseline
 *   node experiments/gw_stall_gating_live_ab.mjs --mode=candidate
 *   node experiments/gw_stall_gating_live_ab.mjs --mode=live --duration-ms=180000 --no-ab --out=artifacts/flywheel/gw-stall-3min-live.json
 *   node experiments/gw_stall_gating_live_ab.mjs --selftest
 */
import fs from "node:fs";
import path from "node:path";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = await import("/usr/local/share/bun-global/node_modules/playwright/index.mjs"));
}

const rawArgs = process.argv.slice(2);
const argSet = new Set(rawArgs);
const getArg = (prefix, fallback = null) => {
  const hit = rawArgs.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const APP_URL = (process.env.LOCAL_APP_URL || getArg("--url=", "http://127.0.0.1:3000")).replace(/\/?$/, "/");
const MODE = getArg("--mode=", argSet.has("--baseline") ? "baseline" : "candidate");
const DURATION_MS = Math.max(5_000, Math.min(300_000, Number(getArg("--duration-ms=", "30000"))));
const NO_AB = argSet.has("--no-ab");
const RUN_SELFTEST = argSet.has("--selftest");
const BASELINE_PATH = getArg("--baseline-out=", "artifacts/flywheel/gw-stall-baseline.json");
const DEFAULT_OUT = MODE === "baseline"
  ? BASELINE_PATH
  : (NO_AB ? "artifacts/flywheel/gw-stall-live.json" : "artifacts/flywheel/gw-stall-ab.json");
const OUT_PATH = getArg("--out=", DEFAULT_OUT);
const SELFTEST_OUT = getArg("--selftest-out=", "artifacts/flywheel/gw-stall-selftest.json");
const EVENT_LIMIT = 20_000;

function safeString(value) {
  return String(value ?? "").replace(/\u0000/g, "").slice(0, 2_000);
}

async function launchBrowser() {
  const defaultExec = chromium.executablePath();
  const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  const executablePath = fs.existsSync(defaultExec)
    ? defaultExec
    : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

  return chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
}

async function createMonitoredPage(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);

  const pageErrors = [];
  const requestFailures = [];
  const badResponses = [];

  page.on("pageerror", (err) => pageErrors.push(safeString(err.message)));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(text)) {
      pageErrors.push(safeString(text));
    }
  });
  page.on("requestfailed", (req) => {
    const url = req.url();
    if (url.startsWith(APP_URL) && !/WebSocket|ERR_CONNECTION_REFUSED/i.test(url)) {
      requestFailures.push({ url: url.slice(0, 300), error: safeString(req.failure()?.errorText) });
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && res.url().startsWith(APP_URL)) {
      badResponses.push({ status: res.status(), url: res.url().slice(0, 300) });
    }
  });

  const t0 = performance.now();
  const navRes = await page.goto(APP_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!navRes || navRes.status() >= 400) {
    throw new Error(`Navigation failed: HTTP ${navRes?.status() ?? "no response"}`);
  }

  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted &&
      window.Octopus.bus &&
      window.Octopus.metaprocess?.goalManager &&
      window.Octopus.actionStream &&
      window.Octopus.globalWorkspace &&
      window.Octopus.stateVerifier
    ),
    null,
    { timeout: 90_000 }
  );
  const bootTimeMs = Number((performance.now() - t0).toFixed(1));

  return { context, page, pageErrors, requestFailures, badResponses, bootTimeMs };
}

async function runReadOnlyLiveAudit(label, durationMs) {
  const browser = await launchBrowser();
  let monitored;
  try {
    monitored = await createMonitoredPage(browser);
    const { page, pageErrors, requestFailures, badResponses, bootTimeMs } = monitored;

    await page.evaluate((eventLimit) => {
      const a = window.Octopus;
      const sampleState = (t) => {
        const goals = a.metaprocess?.goalManager?.goals || [];
        return {
          t,
          entropy: Number((a.entropy ?? 0).toFixed(4)),
          coherence: Number((a.coherence ?? 0).toFixed(4)),
          wisdom: Number((a.wisdomScore ?? a.flywheelEngine?.lastWisdom ?? 0).toFixed(4)),
          activeGoals: goals.length,
          graphNodes: a.graph?.nodes?.size ?? null,
          workingMemoryNodes: a.workingMemory?.nodes?.size ?? null,
          taskQueue: a.metaprocess?.goalManager?.taskQueue?.length ?? null,
          mdlBitsSaved: a.graph?.totalMdlBitsSaved ?? a.flywheelEngine?.totalMdlBitsSaved ?? 0,
          verifierSteps: a.stateVerifier?.totalStepsVerified ?? 0,
          verifierStuck: a.stateVerifier?.totalStuckStepsFlagged ?? 0,
          verifierInterventions: a.stateVerifier?.totalInterventionsTriggered ?? 0,
        };
      };

      window.__gwStallAudit = {
        startedAt: performance.now(),
        eventLimit,
        overflow: 0,
        events: [],
        samples: [sampleState(0)],
      };

      a.bus.on("SYS_LOG", (ev) => {
        if (!ev) return;
        const audit = window.__gwStallAudit;
        if (audit.events.length >= audit.eventLimit) {
          audit.overflow++;
          return;
        }
        const goalsCount = a.metaprocess?.goalManager?.goals?.length ?? 0;
        audit.events.push({
          t: Math.round(performance.now() - audit.startedAt),
          type: String(ev.type || "SYS"),
          msg: String(ev.msg || "").slice(0, 1000),
          activeGoalsAtEvent: goalsCount,
        });
      });

      window.__gwStallSample = sampleState;
    }, EVENT_LIMIT);

    const sampleCount = Math.max(2, Math.ceil(durationMs / 5_000));
    const stepMs = Math.floor(durationMs / sampleCount);
    for (let i = 1; i <= sampleCount; i++) {
      await page.waitForTimeout(stepMs);
      await page.evaluate((t) => {
        window.__gwStallAudit.samples.push(window.__gwStallSample(t));
      }, i * stepMs);
    }

    const metrics = await page.evaluate(() => {
      const a = window.Octopus;
      const audit = window.__gwStallAudit;
      const events = audit.events || [];
      const tagCounts = {};
      for (const ev of events) {
        tagCounts[ev.type] = (tagCounts[ev.type] || 0) + 1;
      }

      const exactMap = new Map();
      const templateMap = new Map();
      for (const ev of events) {
        const exactKey = `[${ev.type}] ${ev.msg.replace(/\s+/g, " ").trim().toLowerCase()}`;
        exactMap.set(exactKey, (exactMap.get(exactKey) || 0) + 1);
        const tplKey = exactKey.replace(/\d+(?:\.\d+)?/g, "#");
        templateMap.set(tplKey, (templateMap.get(tplKey) || 0) + 1);
      }

      const topRepeats = (map) => [...map.entries()]
        .filter(([, count]) => count >= 2)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 20)
        .map(([message, count]) => ({ count, message: message.slice(0, 240) }));

      const gwEvents = events.filter((ev) => ev.type === "META" && /^Global Workspace: Ignition in '/i.test(ev.msg));
      const gwLastSeen = new Map();
      let gwDuplicateIgnitions = 0;
      let gwRapidDuplicateIgnitions = 0;
      let staleGoalEchoCount = 0;
      const gwBySignature = new Map();

      for (const ev of gwEvents) {
        const sig = ev.msg.replace(/\s+/g, " ").trim().toLowerCase();
        gwBySignature.set(sig, (gwBySignature.get(sig) || 0) + 1);
        if (gwLastSeen.has(sig)) {
          gwDuplicateIgnitions++;
          if (ev.t - gwLastSeen.get(sig) <= 25_000) {
            gwRapidDuplicateIgnitions++;
          }
        }
        gwLastSeen.set(sig, ev.t);

        if (
          ev.activeGoalsAtEvent === 0 &&
          /GoalManager/i.test(ev.msg) &&
          /(?:Survey environmental metrics|Catalog memory directory|Review scratchpad|Audit active and completed goal records)/i.test(ev.msg)
        ) {
          staleGoalEchoCount++;
        }
      }

      const stuckWarningsCount = events.filter((ev) => /\[State Verification Warning\]/i.test(ev.msg)).length;
      const stuckInterventionsCount = events.filter((ev) => /\[State Verification Intervention\]/i.test(ev.msg)).length;
      const antiRuminationCount = events.filter((ev) => /\[Anti-Rumination Watchdog\]/i.test(ev.msg)).length;
      const abstainedPathSphereCount = events.filter((ev) => /Octet Path Sphere:.*abstaining/i.test(ev.msg)).length;
      const breakthroughEnqueueCount = events.filter((ev) => /\[Verification Breakthrough\]|\[Anti-Rumination Action\]/i.test(ev.msg)).length;

      const toolCounts = {};
      for (const ev of events) {
        if (ev.type !== "ACT") continue;
        const m = ev.msg.match(/Executing:\s*([A-Za-z0-9_]+)\s*\(/i);
        if (m) toolCounts[m[1]] = (toolCounts[m[1]] || 0) + 1;
      }

      const first = audit.samples[0] || {};
      const last = audit.samples[audit.samples.length - 1] || {};

      return {
        auditElapsedMs: Math.round(performance.now() - audit.startedAt),
        totalEvents: events.length,
        bufferOverflow: audit.overflow,
        tagCounts,
        verifyPendingCount: tagCounts.VERIFY_PENDING || 0,
        internalSupportCount: tagCounts.INTERNAL_SUPPORT || 0,
        internalRefutationCount: tagCounts.INTERNAL_REFUTATION || 0,
        warnCount: tagCounts.WARN || 0,
        gwTotalIgnitions: gwEvents.length,
        gwUniqueIgnitions: gwBySignature.size,
        gwDuplicateIgnitions,
        gwRapidDuplicateIgnitions,
        staleGoalEchoCount,
        stuckWarningsCount,
        stuckInterventionsCount,
        antiRuminationCount,
        breakthroughEnqueueCount,
        abstainedPathSphereCount,
        toolCounts,
        selfTestRunCount: toolCounts.self_test_run || 0,
        exactRepetitionRatio: events.length ? Number((1 - exactMap.size / events.length).toFixed(4)) : 0,
        templateRepetitionRatio: events.length ? Number((1 - templateMap.size / events.length).toFixed(4)) : 0,
        topRepeatedExact: topRepeats(exactMap),
        topRepeatedTemplates: topRepeats(templateMap),
        entropyInitial: first.entropy ?? null,
        entropyFinal: last.entropy ?? null,
        entropyDelta: first.entropy !== undefined && last.entropy !== undefined
          ? Number((last.entropy - first.entropy).toFixed(4))
          : null,
        coherenceFinal: last.coherence ?? null,
        wisdomInitial: first.wisdom ?? null,
        wisdomFinal: last.wisdom ?? null,
        graphNodesInitial: first.graphNodes ?? null,
        graphNodesFinal: last.graphNodes ?? null,
        graphNodeDelta: first.graphNodes !== null && last.graphNodes !== null
          ? last.graphNodes - first.graphNodes
          : null,
        mdlBitsSavedFinal: last.mdlBitsSaved ?? 0,
        verifierStepsDelta: (last.verifierSteps ?? 0) - (first.verifierSteps ?? 0),
        verifierStuckDelta: (last.verifierStuck ?? 0) - (first.verifierStuck ?? 0),
        verifierInterventionsDelta: (last.verifierInterventions ?? 0) - (first.verifierInterventions ?? 0),
        finalWorkspaceCandidates: Array.from(a.globalWorkspace?.candidates?.keys?.() || []),
        scalarSeries: audit.samples,
      };
    });

    return {
      label,
      timestamp: new Date().toISOString(),
      appUrl: APP_URL,
      observationMode: "read-only-live-feed",
      requestedDurationMs: durationMs,
      bootTimeMs,
      pageErrors,
      requestFailures,
      badResponses,
      ...metrics,
    };
  } finally {
    await browser.close();
  }
}

function evaluateAbGates(baseline, candidate) {
  const b = baseline;
  const c = candidate;
  const minutes = Math.max(0.5, (c.auditElapsedMs || c.requestedDurationMs || 30_000) / 60_000);

  const gates = {
    zeroPageErrors:
      c.pageErrors.length === 0 &&
      c.requestFailures.length === 0 &&
      c.badResponses.length === 0,
    verifyPendingReduced:
      b.verifyPendingCount <= 3
        ? c.verifyPendingCount <= 3
        : c.verifyPendingCount <= Math.max(4, Math.floor(b.verifyPendingCount * 0.25)),
    gwRapidDuplicatesSilenced:
      b.gwRapidDuplicateIgnitions <= 1
        ? c.gwRapidDuplicateIgnitions <= 1
        : c.gwRapidDuplicateIgnitions <= Math.max(2, Math.floor(b.gwRapidDuplicateIgnitions * 0.2)),
    staleGoalEchoEliminated:
      b.staleGoalEchoCount === 0
        ? c.staleGoalEchoCount === 0
        : c.staleGoalEchoCount < b.staleGoalEchoCount && c.staleGoalEchoCount <= 1,
    falseStuckWarningsEliminated:
      c.stuckWarningsCount === 0 && c.stuckInterventionsCount === 0,
    selfTestRunStormEliminated:
      c.selfTestRunCount <= Math.max(1, Math.ceil(minutes)),
    pathSphereAbstentionThrottled:
      c.abstainedPathSphereCount <= Math.max(2, Math.ceil(minutes * 2)),
    graphAndEntropyStable:
      (c.graphNodeDelta ?? 0) >= 0 && Math.abs(c.entropyDelta ?? 0) <= 0.1,
  };

  const failedGates = Object.entries(gates).filter(([, ok]) => !ok).map(([k]) => k);
  return {
    passed: failedGates.length === 0,
    failedGates,
    gates,
    deltas: {
      verifyPendingDelta: c.verifyPendingCount - b.verifyPendingCount,
      gwTotalIgnitionsDelta: c.gwTotalIgnitions - b.gwTotalIgnitions,
      gwDuplicateIgnitionsDelta: c.gwDuplicateIgnitions - b.gwDuplicateIgnitions,
      gwRapidDuplicateIgnitionsDelta: c.gwRapidDuplicateIgnitions - b.gwRapidDuplicateIgnitions,
      staleGoalEchoDelta: c.staleGoalEchoCount - b.staleGoalEchoCount,
      stuckWarningsDelta: c.stuckWarningsCount - b.stuckWarningsCount,
      stuckInterventionsDelta: c.stuckInterventionsCount - b.stuckInterventionsCount,
      selfTestRunDelta: c.selfTestRunCount - b.selfTestRunCount,
      abstainedPathSphereDelta: c.abstainedPathSphereCount - b.abstainedPathSphereCount,
      exactRepetitionDelta: Number((c.exactRepetitionRatio - b.exactRepetitionRatio).toFixed(4)),
    },
  };
}

async function runBrowserSelfTests() {
  const browser = await launchBrowser();
  try {
    const { page, pageErrors, requestFailures, badResponses, bootTimeMs } = await createMonitoredPage(browser);
    const res = await page.evaluate(async () => {
      const a = window.Octopus;
      if (!a.selfTest || typeof a.selfTest.runAll !== "function") {
        throw new Error("window.Octopus.selfTest.runAll is unavailable");
      }
      const started = performance.now();
      const summary = await a.selfTest.runAll();
      const results = Array.isArray(summary)
        ? summary.map((r) => ({
            name: r.name,
            passed: r.status === "PASS",
            status: r.status,
            error: r.error || null,
            result: r.result || null,
          }))
        : [];
      return {
        durationMs: Math.round(performance.now() - started),
        summary,
        results,
      };
    });

    const failedTests = res.results.filter((r) => !r.passed);
    const uncaughtPageErrors = pageErrors.filter((msg) => !/^\[FAIL\]\s+/i.test(msg));
    const report = {
      timestamp: new Date().toISOString(),
      appUrl: APP_URL,
      bootTimeMs,
      durationMs: res.durationMs,
      totalTests: res.results.length,
      passedCount: res.results.filter((r) => r.passed).length,
      failedCount: failedTests.length,
      failedTests,
      uncaughtPageErrors,
      pageErrors,
      requestFailures,
      badResponses,
      summary: res.summary,
    };

    fs.mkdirSync(path.dirname(SELFTEST_OUT), { recursive: true });
    fs.writeFileSync(SELFTEST_OUT, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({
      mode: "selftest",
      savedTo: SELFTEST_OUT,
      totalTests: report.totalTests,
      passedCount: report.passedCount,
      failedCount: report.failedCount,
      failedTests: report.failedTests,
      durationMs: report.durationMs,
      pageErrorCount: report.pageErrors.length,
    }, null, 2));

    if (report.failedCount > 0 || report.pageErrors.length > 0 || report.requestFailures.length > 0 || report.badResponses.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

if (RUN_SELFTEST) {
  await runBrowserSelfTests();
} else if (MODE === "baseline") {
  const baseline = await runReadOnlyLiveAudit("baseline", DURATION_MS);
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(baseline, null, 2));
  console.log(JSON.stringify({
    mode: "baseline",
    savedTo: OUT_PATH,
    auditElapsedMs: baseline.auditElapsedMs,
    totalEvents: baseline.totalEvents,
    tagCounts: baseline.tagCounts,
    verifyPendingCount: baseline.verifyPendingCount,
    gwTotalIgnitions: baseline.gwTotalIgnitions,
    gwUniqueIgnitions: baseline.gwUniqueIgnitions,
    gwDuplicateIgnitions: baseline.gwDuplicateIgnitions,
    gwRapidDuplicateIgnitions: baseline.gwRapidDuplicateIgnitions,
    staleGoalEchoCount: baseline.staleGoalEchoCount,
    stuckWarningsCount: baseline.stuckWarningsCount,
    stuckInterventionsCount: baseline.stuckInterventionsCount,
    antiRuminationCount: baseline.antiRuminationCount,
    selfTestRunCount: baseline.selfTestRunCount,
    abstainedPathSphereCount: baseline.abstainedPathSphereCount,
    exactRepetitionRatio: baseline.exactRepetitionRatio,
    entropyInitial: baseline.entropyInitial,
    entropyFinal: baseline.entropyFinal,
    mdlBitsSavedFinal: baseline.mdlBitsSavedFinal,
    pageErrorCount: baseline.pageErrors.length,
    topRepeatedExact: baseline.topRepeatedExact.slice(0, 8),
  }, null, 2));
  if (baseline.pageErrors.length > 0 || baseline.requestFailures.length > 0 || baseline.badResponses.length > 0) {
    process.exitCode = 1;
  }
} else if (NO_AB) {
  const liveReport = await runReadOnlyLiveAudit(MODE, DURATION_MS);
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(liveReport, null, 2));
  console.log(JSON.stringify({
    mode: MODE,
    savedTo: OUT_PATH,
    auditElapsedMs: liveReport.auditElapsedMs,
    totalEvents: liveReport.totalEvents,
    tagCounts: liveReport.tagCounts,
    verifyPendingCount: liveReport.verifyPendingCount,
    gwTotalIgnitions: liveReport.gwTotalIgnitions,
    gwUniqueIgnitions: liveReport.gwUniqueIgnitions,
    gwDuplicateIgnitions: liveReport.gwDuplicateIgnitions,
    gwRapidDuplicateIgnitions: liveReport.gwRapidDuplicateIgnitions,
    staleGoalEchoCount: liveReport.staleGoalEchoCount,
    stuckWarningsCount: liveReport.stuckWarningsCount,
    stuckInterventionsCount: liveReport.stuckInterventionsCount,
    antiRuminationCount: liveReport.antiRuminationCount,
    selfTestRunCount: liveReport.selfTestRunCount,
    abstainedPathSphereCount: liveReport.abstainedPathSphereCount,
    exactRepetitionRatio: liveReport.exactRepetitionRatio,
    entropyInitial: liveReport.entropyInitial,
    entropyFinal: liveReport.entropyFinal,
    graphNodeDelta: liveReport.graphNodeDelta,
    mdlBitsSavedFinal: liveReport.mdlBitsSavedFinal,
    pageErrorCount: liveReport.pageErrors.length,
    topRepeatedExact: liveReport.topRepeatedExact.slice(0, 8),
  }, null, 2));
  if (
    liveReport.pageErrors.length > 0 ||
    liveReport.requestFailures.length > 0 ||
    liveReport.badResponses.length > 0 ||
    liveReport.stuckWarningsCount > 0 ||
    liveReport.stuckInterventionsCount > 0
  ) {
    process.exitCode = 1;
  }
} else {
  if (!fs.existsSync(BASELINE_PATH)) {
    throw new Error(`Missing baseline artifact at ${BASELINE_PATH}. Run with --mode=baseline first.`);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  const candidate = await runReadOnlyLiveAudit("candidate", DURATION_MS);
  const ab = evaluateAbGates(baseline, candidate);
  const report = {
    baselineTimestamp: baseline.timestamp,
    candidateTimestamp: candidate.timestamp,
    ab,
    baseline,
    candidate,
  };
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    mode: "candidate",
    savedTo: OUT_PATH,
    passed: ab.passed,
    failedGates: ab.failedGates,
    gates: ab.gates,
    deltas: ab.deltas,
    candidateMetrics: {
      auditElapsedMs: candidate.auditElapsedMs,
      totalEvents: candidate.totalEvents,
      tagCounts: candidate.tagCounts,
      verifyPendingCount: candidate.verifyPendingCount,
      gwTotalIgnitions: candidate.gwTotalIgnitions,
      gwUniqueIgnitions: candidate.gwUniqueIgnitions,
      gwDuplicateIgnitions: candidate.gwDuplicateIgnitions,
      gwRapidDuplicateIgnitions: candidate.gwRapidDuplicateIgnitions,
      staleGoalEchoCount: candidate.staleGoalEchoCount,
      stuckWarningsCount: candidate.stuckWarningsCount,
      stuckInterventionsCount: candidate.stuckInterventionsCount,
      antiRuminationCount: candidate.antiRuminationCount,
      selfTestRunCount: candidate.selfTestRunCount,
      abstainedPathSphereCount: candidate.abstainedPathSphereCount,
      exactRepetitionRatio: candidate.exactRepetitionRatio,
      entropyInitial: candidate.entropyInitial,
      entropyFinal: candidate.entropyFinal,
      mdlBitsSavedFinal: candidate.mdlBitsSavedFinal,
      pageErrorCount: candidate.pageErrors.length,
    },
  }, null, 2));
  if (!ab.passed) {
    process.exitCode = 1;
  }
}
