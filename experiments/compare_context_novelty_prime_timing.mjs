#!/usr/bin/env node
import fs from "node:fs";
import assert from "node:assert/strict";

const immediatePath = process.env.CONTEXT_NOVELTY_IMMEDIATE_REPORT ||
  "artifacts/flywheel/context-novelty-immediate.json";
const delayedPath = process.env.CONTEXT_NOVELTY_AFTER_PRIME_REPORT ||
  "artifacts/flywheel/context-novelty-after-prime.json";
const outputPath = process.env.CONTEXT_NOVELTY_TIMING_COMPARISON_OUT ||
  "artifacts/flywheel/context-novelty-prime-timing-comparison.json";
const expectedWindowMs = 300_000;

function read(path, label) {
  if (!fs.existsSync(path)) throw new Error(label + " report is missing: " + path);
  const report = JSON.parse(fs.readFileSync(path, "utf8"));
  if (report.fatalError) throw new Error(label + " browser run failed: " + report.fatalError);
  return report;
}
function browserErrors(report) {
  const b = report.browser || {};
  return {
    page: (b.pageErrors || []).length,
    console: (b.consoleErrors || []).length,
    request: (b.requestFailures || []).length,
    http: (b.badResponses || []).length,
  };
}
function mean(values) {
  const xs = values.filter(Number.isFinite);
  return xs.length ? xs.reduce((sum, value) => sum + value, 0) / xs.length : null;
}
function quantile(values, q) {
  const xs = values.filter(Number.isFinite).sort((a, b) => a - b);
  return xs.length ? xs[Math.min(xs.length - 1, Math.floor((xs.length - 1) * q))] : null;
}
function subtract(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? a - b : null;
}
function summarize(report, expectedMode) {
  const telemetry = report.telemetry || {};
  const trace = telemetry.schedulerTrace || {};
  const metricRefreshes = trace.metricRefreshes || [];
  const affectUpdates = trace.affectUpdates || [];
  const dialogueEvents = telemetry.dialogueEvents || [];
  const contextPrime = metricRefreshes.find(event => event.contextBaselinePrimed === true) || null;
  const graphRefreshes = metricRefreshes.filter(event => event.graphNoveltyUpdated === true);
  const contextRefreshes = metricRefreshes.filter(event => event.contextNoveltyUpdated === true);
  const users = dialogueEvents.filter(event => event.src === "USER");
  const agents = dialogueEvents.filter(event => event.src === "AGENT");
  const firstUserMs = users.length ? Math.min(...users.map(event => event.t)) : null;
  const lastUserMs = users.length ? Math.max(...users.map(event => event.t)) : null;
  const lastAgentMs = agents.length ? Math.max(...agents.map(event => event.t)) : null;
  const dialogueEndMs = [lastUserMs, lastAgentMs].filter(Number.isFinite).length
    ? Math.max(...[lastUserMs, lastAgentMs].filter(Number.isFinite))
    : null;
  const novelty = affectUpdates.map(event => event.input?.novelty).filter(Number.isFinite);
  const postDialogueAffect = affectUpdates.filter(event =>
    dialogueEndMs !== null && event.t > dialogueEndMs
  );
  const postDialogueNovelty = postDialogueAffect.map(event => event.input?.novelty).filter(Number.isFinite);
  const postDialogueContextRefreshes = contextRefreshes.filter(event =>
    dialogueEndMs !== null && event.t > dialogueEndMs
  );
  const firstAffect = affectUpdates[0] || null;
  const lastAffect = affectUpdates.at(-1) || null;
  const gate = report.dialogueStartGate || {};
  const dialogueMessages = (report.finalState?.dialogueMessages || []).map(message => [
    message.sender, message.tag, message.text,
  ]);
  const taskActionCounts = {};
  for (const action of trace.taskActionRuns || []) {
    const key = action.taskType || "UNKNOWN";
    taskActionCounts[key] = (taskActionCounts[key] || 0) + 1;
  }
  const noveltyBelowThresholdCount = novelty.filter(value => value < 0.15).length;
  const err = browserErrors(report);
  return {
    sourceSha: report.sourceSha,
    observerHarnessSha: report.observerHarnessSha,
    trialId: report.trialId,
    observationWindowMs: report.observationWindowMs,
    promptSetVersion: report.promptSetVersion,
    promptSetSha256: report.promptSetSha256,
    promptCount: report.promptsSubmitted,
    qualityPassCount: report.qualityPassCount,
    qualityCheckCount: report.qualityCheckCount,
    qualityChecksAllTrue: Object.keys(report.qualityChecks || {}).length > 0 &&
      Object.values(report.qualityChecks).every(value => value === true),
    promotionEligible: report.promotionEligible === true,
    browserErrors: err,
    browserErrorsClean: Object.values(err).every(value => value === 0),
    dialogueStartGate: gate,
    contextBaselinePrime: contextPrime ? {
      atMs: contextPrime.t,
      phase: contextPrime.phase,
      noveltyBefore: contextPrime.noveltyBefore,
      noveltyAfter: contextPrime.noveltyAfter,
      contextBaselineReadyBefore: contextPrime.contextBaselineReadyBefore,
    } : null,
    dialogueTiming: { firstUserMs, lastUserMs, lastAgentMs, dialogueEndMs },
    contextBaselineWasAfterDialogue:
      Boolean(contextPrime && dialogueEndMs !== null && contextPrime.t > dialogueEndMs),
    dialogueStartedAfterContextBaseline:
      Boolean(contextPrime && Number.isFinite(gate.dialogueStartAtMs) &&
        gate.dialogueStartAtMs >= contextPrime.t),
    metricRefreshCount: metricRefreshes.length,
    graphNoveltyRefreshCount: graphRefreshes.length,
    contextNoveltyRefreshCount: contextRefreshes.length,
    graphNoveltyValues: graphRefreshes.map(event => ({
      t: event.t, before: event.noveltyBefore, after: event.noveltyAfter,
      newNodes: event.newNodeCountBeforeRefresh,
    })),
    contextNoveltyValues: contextRefreshes.map(event => ({
      t: event.t, before: event.noveltyBefore, after: event.noveltyAfter,
    })),
    postDialogueContextNoveltyValues: postDialogueContextRefreshes.map(event => ({
      t: event.t, before: event.noveltyBefore, after: event.noveltyAfter,
    })),
    affectUpdateCount: affectUpdates.length,
    meanAffectNovelty: mean(novelty),
    p50AffectNovelty: quantile(novelty, 0.5),
    p90AffectNovelty: quantile(novelty, 0.9),
    maxAffectNovelty: novelty.length ? Math.max(...novelty) : null,
    zeroNoveltyAffectUpdates: novelty.filter(value => value === 0).length,
    belowBoredomThresholdCount: noveltyBelowThresholdCount,
    belowBoredomThresholdRate: novelty.length ? noveltyBelowThresholdCount / novelty.length : null,
    postDialogueAffectUpdateCount: postDialogueAffect.length,
    postDialogueMeanAffectNovelty: mean(postDialogueNovelty),
    postDialogueMaxAffectNovelty: postDialogueNovelty.length
      ? Math.max(...postDialogueNovelty) : null,
    modelDrives: {
      firstCuriosity: firstAffect?.modelBefore?.curiosity ?? null,
      lastCuriosity: lastAffect?.modelAfter?.curiosity ?? null,
      firstBoredom: firstAffect?.modelBefore?.boredom ?? null,
      lastBoredom: lastAffect?.modelAfter?.boredom ?? null,
    },
    qaAssessmentCount: telemetry.qaAssessmentCount || 0,
    qaSkippedSummaryCount: telemetry.qaSkippedSummaryCount || 0,
    qaCandidateDispositionCount: telemetry.qaCandidateDispositionCount || 0,
    thoughtChainCount: telemetry.thoughtChainCount || 0,
    actionStreamOutcomeCount: telemetry.cognitivePolicySummary?.actionStreamOutcomeCount || 0,
    actionStreamExecutedCount: telemetry.cognitivePolicySummary?.actionStreamExecutedCount || 0,
    taskActionRunTypeCounts: taskActionCounts,
    dialogueMessages,
    expectedMode,
  };
}

const immediate = read(immediatePath, "Immediate-start");
const delayed = read(delayedPath, "After-prime");
const expectedSha = process.env.COGNITIVE_SOURCE_SHA || "";
const expectedObserverSha = process.env.COGNITIVE_OBSERVER_HARNESS_SHA || "";
const expectedLock = process.env.COGNITIVE_DEPENDENCY_LOCK_SHA256 || "";
assert.ok(expectedSha && expectedObserverSha && expectedLock,
  "exact source/observer/lock identities are required");

for (const [label, report, mode] of [
  ["immediate", immediate, "IMMEDIATE_AFTER_OBSERVER_INSTALL"],
  ["after-prime", delayed, "AFTER_CONTEXT_BASELINE_PRIME"],
]) {
  assert.equal(report.sourceSha, expectedSha, label + " source SHA mismatch");
  assert.equal(report.observerHarnessSha, expectedObserverSha, label + " observer SHA mismatch");
  assert.equal(report.environment?.dependencyLockSha256, expectedLock, label + " dependency lock mismatch");
  assert.equal(report.observationWindowMs, expectedWindowMs,
    label + " must complete the full five-minute window");
  assert.equal(report.promptsSubmitted, 13, label + " must submit all 13 prompts");
  assert.equal(report.qualityPassCount, report.qualityCheckCount,
    label + " quality checks incomplete");
  assert.ok(report.qualityCheckCount > 0, label + " did not report quality checks");
  assert.equal(report.promotionEligible, true, label + " report not promotion-eligible");
  assert.equal(report.dialogueStartGate?.mode, mode, label + " dialogue start mode mismatch");
  assert.equal(report.dialogueStartGate?.waitTimedOut, false, label + " context-prime wait timed out");
  assert.deepEqual(browserErrors(report), { page: 0, console: 0, request: 0, http: 0 },
    label + " browser errors detected");
  assert.equal(report.qualityChecks?.allTurnsReceivedRenderedReply, true,
    label + " did not render every dialogue reply");
}
assert.deepEqual(
  {
    version: immediate.promptSetVersion,
    hash: immediate.promptSetSha256,
    prompts: immediate.promptSet,
  },
  {
    version: delayed.promptSetVersion,
    hash: delayed.promptSetSha256,
    prompts: delayed.promptSet,
  },
  "both arms must use the exact same ordered prompt set"
);
assert.deepEqual(
  { node: immediate.environment?.nodeVersion, platform: immediate.environment?.platform,
    arch: immediate.environment?.architecture, browser: immediate.environment?.browserVersion,
    lock: immediate.environment?.dependencyLockSha256 },
  { node: delayed.environment?.nodeVersion, platform: delayed.environment?.platform,
    arch: delayed.environment?.architecture, browser: delayed.environment?.browserVersion,
    lock: delayed.environment?.dependencyLockSha256 },
  "runtime, browser and dependency lock must match"
);

const immediateSummary = summarize(immediate, "IMMEDIATE_AFTER_OBSERVER_INSTALL");
const delayedSummary = summarize(delayed, "AFTER_CONTEXT_BASELINE_PRIME");
assert.ok(immediateSummary.contextBaselinePrime, "immediate arm never primed context baseline");
assert.ok(delayedSummary.contextBaselinePrime, "delayed arm never primed context baseline");
assert.ok(immediateSummary.dialogueTiming.dialogueEndMs !== null,
  "immediate dialogue event timing unavailable");
assert.ok(delayedSummary.dialogueTiming.dialogueEndMs !== null,
  "delayed dialogue event timing unavailable");
assert.ok(immediateSummary.contextBaselineWasAfterDialogue,
  "immediate arm did not place all dialogue before its first context baseline prime");
assert.ok(delayedSummary.dialogueStartedAfterContextBaseline,
  "delayed arm did not wait for context baseline priming before dialogue");
assert.ok(
  Math.abs(delayedSummary.dialogueStartGate.contextBaselinePrimedAtMs -
    delayedSummary.contextBaselinePrime.atMs) <= 5,
  "delayed arm did not record the same context baseline prime event",
);

const transcriptMatches = JSON.stringify(immediateSummary.dialogueMessages) ===
  JSON.stringify(delayedSummary.dialogueMessages);
const immediatePostContextRefreshCount = immediateSummary.postDialogueContextNoveltyValues.length;
const delayedPostContextRefreshCount = delayedSummary.postDialogueContextNoveltyValues.length;

const report = {
  generatedAt: new Date().toISOString(),
  experiment: "same-build prompt timing relative to initial context-SDR novelty baseline",
  sourceSha: expectedSha,
  observerHarnessSha: expectedObserverSha,
  observationWindowMs: expectedWindowMs,
  sameSourceAndObserver: true,
  sameRuntimeAndDependencyLock: true,
  samePromptPack: true,
  dialogueTranscriptIdentical: transcriptMatches,
  immediate: immediateSummary,
  afterContextBaselinePrime: delayedSummary,
  deltas: {
    meanAffectNovelty: subtract(delayedSummary.meanAffectNovelty, immediateSummary.meanAffectNovelty),
    maxAffectNovelty: subtract(delayedSummary.maxAffectNovelty, immediateSummary.maxAffectNovelty),
    postDialogueMeanAffectNovelty:
      subtract(delayedSummary.postDialogueMeanAffectNovelty, immediateSummary.postDialogueMeanAffectNovelty),
    contextRefreshesAfterDialogue: delayedPostContextRefreshCount - immediatePostContextRefreshCount,
    affectBelowThresholdRate:
      subtract(delayedSummary.belowBoredomThresholdRate, immediateSummary.belowBoredomThresholdRate),
    finalCuriosity: subtract(delayedSummary.modelDrives.lastCuriosity, immediateSummary.modelDrives.lastCuriosity),
    finalBoredom: subtract(delayedSummary.modelDrives.lastBoredom, immediateSummary.modelDrives.lastBoredom),
  },
  interpretation: {
    status: "CHARACTERIZATION_COMPLETE",
    startupBaselineTimingGapConfirmed:
      immediateSummary.contextBaselineWasAfterDialogue &&
      delayedSummary.dialogueStartedAfterContextBaseline,
    semanticNoveltySignalAfterDelayedDialogue:
      delayedPostContextRefreshCount > 0 &&
      Number.isFinite(delayedSummary.postDialogueMaxAffectNovelty) &&
      Number.isFinite(immediateSummary.postDialogueMaxAffectNovelty) &&
      delayedSummary.postDialogueMaxAffectNovelty > immediateSummary.postDialogueMaxAffectNovelty,
    delayedContextRefreshCountAfterDialogue: delayedPostContextRefreshCount,
    note: "This is a timing characterization, not a production behavior change or intelligence test. Any novelty scalar increase is interpreted alongside exact dialogue, QA dispositions, validated evidence, affect response and autonomous output. A higher scalar or event count alone is not an upgrade.",
  },
};
fs.mkdirSync("artifacts/flywheel", { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
