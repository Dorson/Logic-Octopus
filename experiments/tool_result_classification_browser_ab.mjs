import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4183";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4178";
const reportPath = process.env.TOOL_RESULT_REPORT ||
  "artifacts/intelligence/tool-result-classification-browser-ab.json";

const cases = [
  {
    id: "valid-narrative-unknown",
    result: "The reference says the parameter is unknown until a calibration measurement is available.",
    expectedSuccess: true,
    reason: "The word 'unknown' in ordinary research content is not an execution error."
  },
  {
    id: "valid-narrative-file-not-found",
    result: "The paper explains why the phrase File not found is common in filesystem diagnostics.",
    expectedSuccess: true,
    reason: "A quoted or discussed error phrase is not itself a failed tool invocation."
  },
  {
    id: "actual-error-prefix",
    result: "Error: upstream search request failed.",
    expectedSuccess: false,
    reason: "Explicit error-prefixed results must still fail."
  },
  {
    id: "actual-fault-prefix",
    result: "Fault: requested tool is unavailable.",
    expectedSuccess: false,
    reason: "Explicit fault-prefixed results must still fail."
  }
];

async function probe(browser, build, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted),
    null,
    { timeout: 180000 }
  );

  const observations = await page.evaluate(async testCases => {
    const [
      { ActionStreamEngine },
      { GoalManager },
      { ToolForge }
    ] = await Promise.all([
      import("/src/engine/ActionStreamEngine.js"),
      import("/src/cognition/GoalManager.js"),
      import("/src/ToolForge.js")
    ]);

    window.isPaused = true;
    try { window.Octopus.workerBridge?.pause?.(); } catch (_) {}

    const originalUse = ToolForge.use;
    const results = [];
    try {
      for (const testCase of testCases) {
        const goal = {
          id: "result-classification-" + testCase.id,
          desc: "Validate result classification: " + testCase.id,
          subGoals: [],
          lastProgressVal: 0,
          attempts: 0,
          sequenceId: "result-classification-" + testCase.id
        };
        const manager = new GoalManager({});
        manager.goals = [goal];
        manager.hasTasksForGoal = () => true;
        manager.completeGoal = async () => {};

        const agent = {
          ctxSDR: window.Octopus.ctxSDR,
          graph: window.Octopus.graph,
          metaprocess: { goalManager: manager },
          ingest() {}
        };
        const stream = new ActionStreamEngine(agent);
        stream._produceGoalOutcomeArtifact = async () => {};
        stream._ingestEmpiricalActionOutcome = () => {};

        ToolForge.use = async () => testCase.result;
        const outcome = await stream.executeActionStream({
          tool: "web_search",
          args: "synthetic result classification probe",
          desc: testCase.id,
          goalId: goal.id,
          sequenceId: goal.sequenceId,
          sequenceIndex: 0,
          sequencePhase: 0
        }, goal);

        results.push({
          id: testCase.id,
          expectedSuccess: testCase.expectedSuccess,
          actualSuccess: Boolean(outcome.success),
          result: String(outcome.result || ""),
          storedSequenceResult: Boolean(goal.lastToolResult),
          sequenceFailure: goal.sequenceFailure || null,
          pass: Boolean(outcome.success) === testCase.expectedSuccess &&
            (testCase.expectedSuccess
              ? Boolean(goal.lastToolResult) && !goal.sequenceFailure
              : !goal.lastToolResult && Boolean(goal.sequenceFailure))
        });
      }
    } finally {
      ToolForge.use = originalUse;
    }
    return results;
  }, cases);

  await page.close();
  return { build, observations, pageErrors };
}

function summarize(run) {
  const positives = run.observations.filter(item => item.expectedSuccess);
  const negatives = run.observations.filter(item => !item.expectedSuccess);
  return {
    build: run.build,
    total: run.observations.length,
    validContentCases: positives.length,
    realErrorCases: negatives.length,
    correctClassifications: run.observations.filter(item => item.pass).length,
    validContentFalseFailureCount: positives.filter(item => !item.actualSuccess).length,
    realErrorFalseSuccessCount: negatives.filter(item => item.actualSuccess).length,
    allValidContentAccepted: positives.every(item => item.actualSuccess && item.storedSequenceResult),
    allRealErrorsRejected: negatives.every(item => !item.actualSuccess && Boolean(item.sequenceFailure)),
    observations: run.observations,
    pageErrors: run.pageErrors
  };
}

const browser = await chromium.launch({ headless: true });
try {
  const baseline = summarize(await probe(browser, "baseline", baselineUrl));
  const candidate = summarize(await probe(browser, "candidate", candidateUrl));
  const gates = {
    baselineReproducesNarrativeFalseFailure:
      baseline.validContentFalseFailureCount > 0,
    baselineStillRejectsActualErrors:
      baseline.allRealErrorsRejected,
    noBrowserPageErrors:
      baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0
  };
  const report = {
    generatedAt: new Date().toISOString(),
    design: "Paired Chromium full-app execution diagnostic. Runs synthetic web_search results through ActionStreamEngine, verifying that error-like words in normal prose do not fail a sequence while explicit Error:/Fault: outputs remain failures.",
    baseline,
    candidate,
    gates,
    diagnosticComplete: Object.values(gates).every(Boolean),
    candidateReadyForPromotion: candidate.allValidContentAccepted &&
      candidate.allRealErrorsRejected &&
      candidate.pageErrors.length === 0
  };
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.diagnosticComplete) process.exitCode = 1;
} finally {
  await browser.close();
}
