#!/usr/bin/env node
/**
 * Passive, real-application ActionStream observation.
 *
 * This runner does not submit prompts, inject goals, enqueue tasks, invoke tools,
 * or fabricate tool outputs. It observes the autonomous scheduler and the
 * shadow-only action outcome telemetry already wired into ActionStreamEngine.
 *
 * Run the app separately with: npm run dev
 * Then run: npm run trace:action-outcome:live
 */

import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const targetUrl = process.env.ACTION_OUTCOME_TRACE_URL || process.env.PROFILE_URL || "http://127.0.0.1:3000";
const observationMs = Math.max(30_000, Math.min(300_000,
  Number(process.env.ACTION_OUTCOME_LIVE_OBSERVE_MS || 90_000) || 90_000));
const sampleIntervalMs = Math.max(1_000, Math.min(5_000,
  Number(process.env.ACTION_OUTCOME_LIVE_SAMPLE_MS || 2_000) || 2_000));
const outputPath = path.resolve(
  process.env.ACTION_OUTCOME_LIVE_REPORT ||
  "artifacts/action-outcome/action-outcome-live-trace.json"
);
const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
const executablePath = fs.existsSync(chromium.executablePath())
  ? chromium.executablePath()
  : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

const pageErrors = [];
const consoleErrors = [];
const navigationFailures = [];
const snapshots = [];
const evaluationErrors = [];
let finalSnapshot = null;
let initialSnapshot = null;

async function readRuntimeSnapshot(page) {
  return page.evaluate(() => {
    const agent = window.Octopus;
    if (!agent) return { appPresent: false };

    const schedulerTask = agent.scheduler?.tasks?.find((task) => task.name === "actionStreamCycle");
    const goalManager = agent.metaprocess?.goalManager;
    const actionStream = agent.actionStream;
    const shadow = actionStream?.getActionOutcomeShadowSnapshot?.() || null;
    const history = Array.isArray(actionStream?.actionHistory)
      ? actionStream.actionHistory.slice(-12).map((item) => ({
          tool: item.tool || "",
          success: item.success === true,
          durationMs: Number.isFinite(item.durationMs) ? item.durationMs : null,
          executionDisposition: item.executionDisposition || null,
          executionReasonCode: item.executionReasonCode || null,
          invocationReturned: item.invocationReturned ?? null,
          returnClassificationDisagreement: item.returnClassificationDisagreement ?? null,
          timestamp: Number.isFinite(item.timestamp) ? item.timestamp : null,
        }))
      : [];

    const feedNodes = Array.from(document.querySelectorAll(
      "#cognitiveFeed > div, #terminal-log .t-msg"
    ));
    const feedSample = feedNodes.slice(-8).map((node) =>
      (node.textContent || "").replace(/\s+/g, " ").trim().slice(0, 240)
    );

    return {
      appPresent: true,
      booted: Boolean(agent._booted),
      paused: Boolean(window.isPaused),
      documentHidden: Boolean(document.hidden),
      agentState: String(agent.state || ""),
      scheduler: schedulerTask ? {
        runCount: Number(schedulerTask.runCount) || 0,
        errorCount: Number(schedulerTask.errorCount) || 0,
        avgDurationMs: Number.isFinite(schedulerTask.avgDurationMs) ? schedulerTask.avgDurationMs : null,
        urgency: Number.isFinite(schedulerTask.urgency) ? schedulerTask.urgency : null,
        backoff: Number.isFinite(schedulerTask.backoff) ? schedulerTask.backoff : null,
        mlfqLevel: Number.isFinite(schedulerTask.mlfqLevel) ? schedulerTask.mlfqLevel : null,
        lastRunAgeMs: Number.isFinite(schedulerTask.lastRun)
          ? Math.max(0, performance.now() - schedulerTask.lastRun)
          : null,
      } : null,
      actionStream: actionStream ? {
        totalActionsExecuted: Number(actionStream.totalActionsExecuted) || 0,
        totalGoalsSatisfied: Number(actionStream.totalGoalsSatisfied) || 0,
        totalPrerequisitesLearned: Number(actionStream.totalPrerequisitesLearned) || 0,
        executing: Boolean(actionStream._isExecutingStream),
        history,
        shadow,
      } : null,
      goals: goalManager ? {
        activeGoalCount: Array.isArray(goalManager.goals) ? goalManager.goals.length : null,
        queuedTaskCount: Array.isArray(goalManager.taskQueue) ? goalManager.taskQueue.length : null,
        currentGoalPresent: Boolean(goalManager.getCurrentGoal?.()),
      } : null,
      feedSample,
    };
  });
}

async function readRuntimeSnapshotWithTimeout(page, timeoutMs = 8_000) {
  let timer = null;
  try {
    return await Promise.race([
      readRuntimeSnapshot(page),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Runtime snapshot exceeded ${timeoutMs}ms.`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (error) => pageErrors.push(error?.stack || error?.message || String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(targetUrl)) {
      navigationFailures.push({
        url: request.url(),
        method: request.method(),
        error: request.failure()?.errorText || "request failed",
      });
    }
  });

  const navigation = await page.goto(targetUrl, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (!navigation?.ok()) {
    throw new Error(`Application returned HTTP ${navigation?.status() ?? "no response"}.`);
  }

  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted && window.Octopus.actionStream),
    null,
    { timeout: 120_000 }
  );
  initialSnapshot = await readRuntimeSnapshot(page);

  // Passive observation only. The runner makes no calls into the agent.
  const startedAt = new Date().toISOString();
  const start = Date.now();
  while (Date.now() - start < observationMs) {
    try {
      const snapshot = await readRuntimeSnapshotWithTimeout(page);
      snapshots.push({ elapsedMs: Date.now() - start, ...snapshot });
      finalSnapshot = snapshot;
    } catch (error) {
      evaluationErrors.push({
        elapsedMs: Date.now() - start,
        message: error?.message || String(error),
      });
      if (page.isClosed()) break;
    }
    await delay(sampleIntervalMs);
  }

  if (!finalSnapshot && !page.isClosed()) {
    try {
      finalSnapshot = await readRuntimeSnapshot(page);
    } catch (error) {
      evaluationErrors.push({ elapsedMs: Date.now() - start, message: error?.message || String(error) });
    }
  }

  const initialShadow = initialSnapshot?.actionStream?.shadow;
  const finalShadow = finalSnapshot?.actionStream?.shadow;
  const initialShadowSamples = initialShadow?.sampleCount || 0;
  const finalShadowSamples = finalShadow?.sampleCount || 0;
  const initialDisagreements = initialShadow?.returnClassificationDisagreementCount || 0;
  const finalDisagreements = finalShadow?.returnClassificationDisagreementCount || 0;
  const initialDispositions = initialShadow?.dispositionCounts || {};
  const finalDispositions = finalShadow?.dispositionCounts || {};
  const observedDispositions = Object.fromEntries(
    Array.from(new Set([...Object.keys(initialDispositions), ...Object.keys(finalDispositions)]),
      (key) => [key, Math.max(0, (finalDispositions[key] || 0) - (initialDispositions[key] || 0))])
  );
  const observedActionCount = Math.max(
    0,
    (finalSnapshot?.actionStream?.totalActionsExecuted || 0) -
    (initialSnapshot?.actionStream?.totalActionsExecuted || 0)
  );
  const observedShadowSampleCount = Math.max(0, finalShadowSamples - initialShadowSamples);
  const schedulerRunDelta = Math.max(
    0,
    (finalSnapshot?.scheduler?.runCount || 0) -
    (initialSnapshot?.scheduler?.runCount || 0)
  );
  const schedulerErrorDelta = Math.max(
    0,
    (finalSnapshot?.scheduler?.errorCount || 0) -
    (initialSnapshot?.scheduler?.errorCount || 0)
  );
  const observationStartedAtMs = Date.parse(startedAt);
  const observedActionHistory = (finalSnapshot?.actionStream?.history || [])
    .filter((item) => Number.isFinite(item.timestamp) && item.timestamp >= observationStartedAtMs);

  const report = {
    status: pageErrors.length || navigationFailures.length || evaluationErrors.length
      ? "REVIEW_REQUIRED"
      : observedShadowSampleCount > 0 ? "OBSERVED" : "INSUFFICIENT_SAMPLE",
    testType: "passive real-application browser trace",
    source: "live autonomous scheduler and ActionStreamEngine; no synthetic outcomes",
    targetUrl,
    startedAt,
    generatedAt: new Date().toISOString(),
    observationWindowMs: Date.now() - start,
    configuredObservationMs: observationMs,
    sampleIntervalMs,
    interventions: {
      promptsSent: 0,
      goalsInjected: 0,
      tasksEnqueued: 0,
      toolsInvokedByRunner: 0,
      fabricatedOutcomes: 0,
    },
    counts: {
      schedulerRunDelta,
      schedulerErrorDelta,
      observedActionCount,
      observedShadowSampleCount,
      observedShadowDisagreements: Math.max(0, finalDisagreements - initialDisagreements),
      observedDispositions,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
      navigationFailures: navigationFailures.length,
      evaluationErrors: evaluationErrors.length,
      snapshots: snapshots.length,
    },
    initialSnapshot,
    finalSnapshot,
    observedActionHistory,
    snapshots,
    pageErrors,
    consoleErrors,
    navigationFailures,
    evaluationErrors,
    interpretation: observedShadowSampleCount > 0
      ? "Real ActionStream executions were observed. Disagreements compare the legacy success heuristic with invocation-return classification only; they are not proof of goal success or failure."
      : "No new shadow samples were recorded in this window. Inspect paused state, scheduler run delta, active goals, task queue and execution state; do not infer classifier correctness from zero activity.",
    reportPath: outputPath,
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));

  // Zero natural actions is a valid observation outcome, not a harness crash.
  if (pageErrors.length || navigationFailures.length || evaluationErrors.length) {
    process.exitCode = 1;
  }
} catch (error) {
  const report = {
    status: "FAIL",
    testType: "passive real-application browser trace",
    targetUrl,
    error: error?.stack || error?.message || String(error),
    pageErrors,
    consoleErrors,
    navigationFailures,
    evaluationErrors,
  };
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
}
