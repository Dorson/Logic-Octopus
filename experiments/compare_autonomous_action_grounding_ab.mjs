#!/usr/bin/env node
import fs from "node:fs";
import assert from "node:assert/strict";

const baselinePath =
  process.env.ACTION_GROUNDING_BASELINE_REPORT ||
  "artifacts/flywheel/action-grounding-baseline.json";
const candidatePath =
  process.env.ACTION_GROUNDING_CANDIDATE_REPORT ||
  "artifacts/flywheel/action-grounding-candidate.json";
const outputPath =
  process.env.ACTION_GROUNDING_AB_REPORT ||
  "artifacts/flywheel/action-grounding-ab-comparison.json";
const expectedWindowMs = 300_000;
const minimumActivityRetention = 0.60;

function readReport(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(label + " report is missing: " + filePath);
  }
  const report = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (report.fatalError) {
    throw new Error(label + " browser run failed: " + report.fatalError);
  }
  return report;
}

function errors(report) {
  const browser = report.browser || {};
  return {
    page: (browser.pageErrors || []).length,
    console: (browser.consoleErrors || []).length,
    request: (browser.requestFailures || []).length,
    http: (browser.badResponses || []).length,
  };
}

function dialogue(report) {
  const turns = Array.isArray(report.dialogueTurns) ? report.dialogueTurns : [];
  const checks = report.qualityChecks || {};
  return {
    promptsSubmitted: Number(report.promptsSubmitted || 0),
    renderedReplies: turns.filter(turn => turn.received && turn.replyCount > 0).length,
    allTurnsReceivedRenderedReply: checks.allTurnsReceivedRenderedReply === true,
    qualityPassCount: Number(report.qualityPassCount || 0),
    qualityCheckCount: Number(report.qualityCheckCount || 0),
    allQualityChecksTrue:
      Object.keys(checks).length > 0 && Object.values(checks).every(value => value === true),
    thoughtChainCount: Number(report.telemetry?.thoughtChainCount || 0),
    actionStreamExecutedCount: Number(
      report.telemetry?.cognitivePolicySummary?.actionStreamExecutedCount || 0
    ),
    actionStreamOutcomeCount: Number(
      report.telemetry?.cognitivePolicySummary?.actionStreamOutcomeCount || 0
    ),
    graphNodeGrowth: Number.isFinite(report.finalState?.graphNodeCount) &&
      Number.isFinite(report.telemetry?.initialGraphNodeCount)
        ? report.finalState.graphNodeCount - report.telemetry.initialGraphNodeCount
        : null,
    vfsMutationEventCount: Number(
      report.telemetry?.autonomousOutputEvidence?.vfs?.mutationEventCount || 0
    ),
  };
}

function executedToolCounts(report) {
  const outcomes = report.telemetry?.cognitivePolicy?.actionStreamOutcomes || [];
  const counts = {};
  for (const event of outcomes) {
    if (event?.result?.executed !== true || typeof event.result.tool !== "string") continue;
    counts[event.result.tool] = (counts[event.result.tool] || 0) + 1;
  }
  return counts;
}

function ratio(candidate, baseline) {
  return baseline > 0 ? candidate / baseline : null;
}

const baseline = readReport(baselinePath, "Baseline");
const candidate = readReport(candidatePath, "Candidate");
const baselineSha = process.env.BASELINE_SHA || "";
const candidateSha = process.env.CANDIDATE_SHA || "";

assert.ok(baselineSha && candidateSha, "exact baseline and candidate SHAs are required");
assert.equal(baseline.sourceSha, baselineSha, "baseline report must identify the exact base SHA");
assert.equal(candidate.sourceSha, candidateSha, "candidate report must identify the exact PR head SHA");
assert.notEqual(baseline.sourceSha, candidate.sourceSha, "baseline and candidate must differ");
assert.equal(baseline.trialId, candidate.trialId, "runs must share one trial identity");
assert.ok(baseline.trialId, "a matched trial identity is required");
assert.equal(baseline.observerHarnessSha, candidate.observerHarnessSha,
  "both builds must use the exact same observer harness");
assert.equal(candidate.observerHarnessSha, candidateSha,
  "observer harness must be pinned to the candidate revision");

const runtime = report => ({
  nodeVersion: report.environment?.nodeVersion || null,
  platform: report.environment?.platform || null,
  architecture: report.environment?.architecture || null,
  browserVersion: report.environment?.browserVersion || null,
  dependencyLockSha256: report.environment?.dependencyLockSha256 || null,
});
assert.ok(Object.values(runtime(baseline)).every(value => typeof value === "string" && value.length > 0),
  "baseline runtime identity must be complete");
assert.deepEqual(runtime(candidate), runtime(baseline),
  "baseline and candidate must use the same Node, OS, Chromium and dependency lock");

for (const [label, report] of [["baseline", baseline], ["candidate", candidate]]) {
  assert.equal(report.observationWindowMs, expectedWindowMs,
    label + " must complete the full five-minute observation window");
  assert.equal(report.promptsSubmitted, 13, label + " must submit the 13-turn prompt set");
  assert.equal(report.expectedReflectionGate, false,
    label + " must use the same reflection-gate expectation");
  assert.equal(report.expectedNarrativeQASkip, true,
    label + " must use the same narrative QA expectation");
  assert.equal(report.promotionEligible, true, label + " browser run must be promotion-eligible");
  assert.deepEqual(errors(report), { page: 0, console: 0, request: 0, http: 0 },
    label + " browser must be free of page, console, request and HTTP errors");
}

assert.equal(baseline.promptSetSha256, candidate.promptSetSha256,
  "both runs must use the same prompt-set hash");
assert.equal(baseline.promptSetVersion, candidate.promptSetVersion,
  "both runs must use the same prompt-set version");
assert.deepEqual(
  (baseline.promptSet || []).map(turn => [turn.id, turn.prompt, turn.kind]),
  (candidate.promptSet || []).map(turn => [turn.id, turn.prompt, turn.kind]),
  "both runs must use the exact same ordered prompts"
);

const baselineDialogue = dialogue(baseline);
const candidateDialogue = dialogue(candidate);
for (const [label, metrics] of [["baseline", baselineDialogue], ["candidate", candidateDialogue]]) {
  assert.equal(metrics.promptsSubmitted, 13, label + " prompt count mismatch");
  assert.equal(metrics.renderedReplies, 13, label + " must render every prompt reply");
  assert.equal(metrics.allTurnsReceivedRenderedReply, true,
    label + " must satisfy the rendered-reply invariant");
  assert.equal(metrics.qualityPassCount, metrics.qualityCheckCount,
    label + " must pass every quality check");
  assert.equal(metrics.allQualityChecksTrue, true, label + " contains a failed quality check");
  assert.ok(metrics.thoughtChainCount > 0, label + " must produce thought chains");
  assert.ok(metrics.actionStreamExecutedCount > 0, label + " must execute real actions");
}

const thoughtRetention = ratio(
  candidateDialogue.thoughtChainCount,
  baselineDialogue.thoughtChainCount
);
const actionRetention = ratio(
  candidateDialogue.actionStreamExecutedCount,
  baselineDialogue.actionStreamExecutedCount
);
assert.ok(thoughtRetention >= minimumActivityRetention,
  "candidate retained less than 60% of baseline thought-chain activity");
assert.ok(actionRetention >= minimumActivityRetention,
  "candidate retained less than 60% of baseline ActionStream execution activity");

const baselineTools = executedToolCounts(baseline);
const candidateTools = executedToolCounts(candidate);
const report = {
  generatedAt: new Date().toISOString(),
  comparison: "exact PR base versus autonomous thought-action grounding candidate",
  baselineSha,
  candidateSha,
  observerHarnessSha: candidate.observerHarnessSha,
  observationWindowMs: expectedWindowMs,
  samePromptSet: true,
  sameRuntimeAndDependencyLock: true,
  baseline: {
    browserErrors: errors(baseline),
    dialogue: baselineDialogue,
    executedToolCounts: baselineTools,
    promotionEligible: baseline.promotionEligible,
  },
  candidate: {
    browserErrors: errors(candidate),
    dialogue: candidateDialogue,
    executedToolCounts: candidateTools,
    promotionEligible: candidate.promotionEligible,
  },
  deltas: {
    thoughtChainCount: candidateDialogue.thoughtChainCount - baselineDialogue.thoughtChainCount,
    thoughtChainRetention: thoughtRetention,
    actionStreamExecutedCount:
      candidateDialogue.actionStreamExecutedCount - baselineDialogue.actionStreamExecutedCount,
    actionStreamExecutionRetention: actionRetention,
    vfsMutationEventCount:
      candidateDialogue.vfsMutationEventCount - baselineDialogue.vfsMutationEventCount,
    fsReadExecutions:
      (candidateTools.fs_read || 0) - (baselineTools.fs_read || 0),
    fsListExecutions:
      (candidateTools.fs_list || 0) - (baselineTools.fs_list || 0),
  },
  acceptance: {
    exactShasVerified: true,
    samePromptSet: true,
    fiveMinuteRunsCompleted: true,
    bothBrowsersClean: true,
    allDialogueRepliesRendered: true,
    allQualityChecksPassed: true,
    thoughtChainActivityRetentionAtLeast60Percent: thoughtRetention >= minimumActivityRetention,
    actionStreamActivityRetentionAtLeast60Percent: actionRetention >= minimumActivityRetention,
  },
  interpretation: {
    status: "PASS_NO_REGRESSION_FOR_MERGE_REVIEW",
    note: "The A/B test evaluates matched dialogue quality, general thought-chain activity and real ActionStream activity. It does not claim that a higher event count is greater intelligence or that the exact invalid analogy was naturally generated in this five-minute sample. The deterministic real-ActionStream integration regression separately verifies that vague list language is withheld while explicitly grounded reads and listings remain available.",
  },
};

fs.mkdirSync("artifacts/flywheel", { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
