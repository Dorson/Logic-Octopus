#!/usr/bin/env node
/**
 * Matched current-main vs task-credit candidate browser comparison.
 * The two runs are sequential and use separate Chromium processes.
 * This is a first A/B estimate; differences are not conclusive without repeats.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const CONTROL_SHA = "3ebf8d13b16fe426c69c98ca69e7cc6e130d38b8";
const EXPECTED_WINDOW_MS = 300_000;
const mean = values => {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null;
};
const round = value => Number.isFinite(value) ? Number(value.toFixed(4)) : null;
const hashPromptSet = promptSet => createHash("sha256").update(JSON.stringify(promptSet)).digest("hex");
const counts = items => items.reduce((result, item) => {
  const key = String(item || "(none)");
  result[key] = (result[key] || 0) + 1;
  return result;
}, {});
const hasMissingOutcome = event =>
  !event.rawOutcome || event.rawOutcome.kind === "null";
const hasExplicitSuccessDisposition = event =>
  event.rawOutcome?.kind === "object" &&
  (event.rawOutcome?.hasProducedOutput === true || event.rawOutcome?.homeostatic === true);
const isUncompleted = event =>
  !hasExplicitSuccessDisposition(event) ||
  event.rawOutcome?.deferred === true ||
  event.rawOutcome?.abstained === true ||
  event.rawOutcome?.hasProducedOutput === false ||
  Boolean(event.rawError);

function validateRun(report, label, expectedBuildSha) {
  assert.ok(report && typeof report === "object", label + ": report missing");
  assert.equal(report.runLabel, label, label + ": run label mismatch");
  assert.equal(report.buildSha, expectedBuildSha, label + ": unexpected production build SHA");
  assert.equal(report.expectedNarrativeQASkip, true, label + ": QA boundary changed");
  assert.equal(report.observationWindowMs, EXPECTED_WINDOW_MS, label + ": expected 300-second observation");
  assert.equal(report.promptsSubmitted, 13, label + ": expected the fixed 13-prompt set");
  assert.equal(report.dialogueTurns?.length, 13, label + ": expected 13 dialogue records");
  assert.ok(report.dialogueTurns.every(turn => turn.received && turn.replyCount > 0),
    label + ": every prompt must receive a rendered reply");
  assert.equal(report.qualityPassCount, report.qualityCheckCount, label + ": quality checks did not all pass");
  assert.equal(report.promotionEligible, true, label + ": browser observer gate failed");
  for (const key of ["pageErrors", "consoleErrors", "requestFailures", "badResponses"]) {
    assert.equal(report.browser?.[key]?.length, 0, label + ": browser errors in " + key);
  }
  assert.ok(Array.isArray(report.promptSet) && report.promptSet.length === 13, label + ": fixed prompt set missing");
  if (report.promptSetSha256) {
    assert.equal(report.promptSetSha256, hashPromptSet(report.promptSet), label + ": recorded prompt hash mismatch");
  }
  assert.equal(report.telemetry?.qaAssessmentCount, 0, label + ": narrative-only run entered SVO QA");
  assert.equal(report.telemetry?.qaSkippedSummaryCount, report.telemetry?.thoughtChainCount,
    label + ": each thought chain must have a typed QA skip disposition");
  assert.equal(report.qualityChecks?.taskCreditInstrumentationCaptured, true,
    label + ": task-credit observer was not installed");
  const completions = report.telemetry?.cognitivePolicy?.taskCompletions;
  assert.ok(Array.isArray(completions) && completions.length > 0,
    label + ": no task completions captured");
  assert.equal(report.telemetry?.overflow?.taskCompletions || 0, 0,
    label + ": task completion telemetry overflow");
}

function summarize(report) {
  const policy = report.telemetry.cognitivePolicy;
  const completions = policy.taskCompletions || [];
  const decisions = policy.selectorDecisions || [];
  const policySummary = report.telemetry.cognitivePolicySummary || {};
  const performanceByType = {};
  for (const event of completions) {
    const key = event.taskType || "(unknown)";
    const row = performanceByType[key] ||= {
      completions: 0,
      forwardedOutcome: 0,
      noProgress: 0,
      positiveROI: 0,
      roiValues: [],
      multiplierBefore: [],
      multiplierAfter: [],
    };
    row.completions++;
    if (event.outcomeForwardedToCompletion) row.forwardedOutcome++;
    if (event.noMeasuredProgress) row.noProgress++;
    if ((event.roiAfter ?? 0) > 0) row.positiveROI++;
    if (Number.isFinite(event.roiAfter)) row.roiValues.push(event.roiAfter);
    if (Number.isFinite(event.taskPerformanceBefore?.multiplier)) row.multiplierBefore.push(event.taskPerformanceBefore.multiplier);
    if (Number.isFinite(event.taskPerformanceAfter?.multiplier)) row.multiplierAfter.push(event.taskPerformanceAfter.multiplier);
  }
  for (const row of Object.values(performanceByType)) {
    row.meanROI = round(mean(row.roiValues));
    row.meanMultiplierBefore = round(mean(row.multiplierBefore));
    row.meanMultiplierAfter = round(mean(row.multiplierAfter));
    delete row.roiValues;
    delete row.multiplierBefore;
    delete row.multiplierAfter;
  }
  const taskContext = decisions.map(event => event.selectedCandidate?.taskContextAlignment).filter(Number.isFinite);
  const goalAlignment = decisions.map(event => event.selectedCandidate?.goalAlignment).filter(Number.isFinite);
  const taskOutcomeCaptured = completions.filter(event => event.taskOutcomeCaptured).length;
  const errors = completions.filter(event => event.rawError);
  const missingOutcomes = completions.filter(hasMissingOutcome);
  const missingOutcomePositiveROI = missingOutcomes.filter(event => (event.roiAfter ?? 0) > 0);
  const unrecognizedOutcomes = completions.filter(event => !hasExplicitSuccessDisposition(event));
  const unrecognizedOutcomePositiveROI = unrecognizedOutcomes.filter(event => (event.roiAfter ?? 0) > 0);
  const noProgress = completions.filter(event => event.noMeasuredProgress);
  const uncompleted = completions.filter(isUncompleted);
  const noProgressPositiveROI = noProgress.filter(event => (event.roiAfter ?? 0) > 0);
  const uncompletedPositiveROI = uncompleted.filter(event => (event.roiAfter ?? 0) > 0);
  const sysLogDivergence = policy.divergenceSignals.filter(event => event.eventName === "SYS_LOG");

  return {
    runLabel: report.runLabel,
    buildSha: report.buildSha,
    sourceSha: report.sourceSha,
    observerHarnessSha: report.observerHarnessSha,
    promptSetSha256: report.promptSetSha256 || hashPromptSet(report.promptSet),
    observationWindowMs: report.observationWindowMs,
    browser: {
      pageErrors: report.browser.pageErrors.length,
      consoleErrors: report.browser.consoleErrors.length,
      requestFailures: report.browser.requestFailures.length,
      badResponses: report.browser.badResponses.length,
      qualityPassCount: report.qualityPassCount,
      qualityCheckCount: report.qualityCheckCount,
      promotionEligible: report.promotionEligible,
    },
    qa: {
      thoughtChains: report.telemetry.thoughtChainCount,
      assessments: report.telemetry.qaAssessmentCount,
      skippedSummaries: report.telemetry.qaSkippedSummaryCount,
      verified: (report.telemetry.qaAssessments || []).filter(item =>
        item.verified === true || item.verificationStatus === "VERIFIED"
      ).length,
      independentEvidence: (report.telemetry.qaAssessments || []).filter(item => item.independentEvidence === true).length,
    },
    taskCredit: {
      completionCount: completions.length,
      taskOutcomeCapturedCount: taskOutcomeCaptured,
      outcomeForwardedToCompletionCount: completions.filter(event => event.outcomeForwardedToCompletion).length,
      errorCount: errors.length,
      errorForwardedToCompletionCount: completions.filter(event => event.errorForwardedToCompletion).length,
      missingOutcomeCount: missingOutcomes.length,
      missingOutcomeWithPositiveROICount: missingOutcomePositiveROI.length,
      unrecognizedOutcomeCount: unrecognizedOutcomes.length,
      unrecognizedOutcomeWithPositiveROICount: unrecognizedOutcomePositiveROI.length,
      deferredCount: completions.filter(event => event.rawOutcome?.deferred === true).length,
      abstainedCount: completions.filter(event => event.rawOutcome?.abstained === true).length,
      explicitNoOutputCount: completions.filter(event => event.rawOutcome?.hasProducedOutput === false).length,
      uncompletedCount: uncompleted.length,
      uncompletedWithPositiveROICount: uncompletedPositiveROI.length,
      noMeasuredProgressCount: noProgress.length,
      noProgressWithPositiveROICount: noProgressPositiveROI.length,
      positiveROICount: completions.filter(event => (event.roiAfter ?? 0) > 0).length,
      meanROI: round(mean(completions.map(event => event.roiAfter))),
      meanTaskPerformanceMultiplierBefore: round(mean(completions.map(event => event.taskPerformanceBefore?.multiplier))),
      meanTaskPerformanceMultiplierAfter: round(mean(completions.map(event => event.taskPerformanceAfter?.multiplier))),
      actorCriticRewardCount: completions.reduce((sum, event) => sum + (event.actorCriticRewards || []).length, 0),
      meanActorCriticReward: round(mean(completions.flatMap(event => event.actorCriticRewards || []))),
      performanceByType,
      samples: completions.slice(0, 12).map(event => ({
        taskType: event.taskType,
        outcomeForwarded: event.outcomeForwardedToCompletion,
        errorForwarded: event.errorForwardedToCompletion,
        outcome: event.rawOutcome,
        error: event.rawError,
        measuredGain: event.measuredGain,
        noMeasuredProgress: event.noMeasuredProgress,
        roi: event.roiAfter,
        multiplierBefore: event.taskPerformanceBefore?.multiplier,
        multiplierAfter: event.taskPerformanceAfter?.multiplier,
        actorCriticRewards: event.actorCriticRewards,
      })),
      instrumentationComplete: taskOutcomeCaptured > 0,
    },
    autonomy: {
      policyEvaluationCount: policySummary.policyEvaluationCount ?? 0,
      selectedTaskCounts: policySummary.selectedTaskCounts || {},
      noGoalSelectedTaskCounts: policySummary.noGoalSelectedTaskCounts || {},
      meanBoredomAtSelection: round(policySummary.meanBoredomAtSelection),
      meanCuriosityAtSelection: round(policySummary.meanCuriosityAtSelection),
      selectorDecisionCount: decisions.length,
      selectionsWithoutActiveGoal: decisions.filter(event => !event.activeGoal).length,
      shareWithoutActiveGoal: decisions.length
        ? round(decisions.filter(event => !event.activeGoal).length / decisions.length)
        : null,
      meanSelectedGoalAlignment: round(mean(goalAlignment)),
      meanSelectedTaskContextAlignment: round(mean(taskContext)),
      selectedProducerCounts: counts(decisions.map(event => event.selectedCandidate?.producer)),
      selectedTaskContextAlignmentSamples: taskContext.slice(0, 20),
      sysLogDivergenceCount: sysLogDivergence.length,
      sysLogDivergenceSamples: sysLogDivergence.slice(0, 20).map(event => ({
        type: event.type,
        message: event.message,
      })),
      graphGrowth: Number.isFinite(report.telemetry.initialGraphNodeCount) &&
        Number.isFinite(report.finalState?.graphNodeCount)
        ? report.finalState.graphNodeCount - report.telemetry.initialGraphNodeCount
        : null,
    },
  };
}

function compare(control, treatment) {
  validateRun(control, "A", CONTROL_SHA);
  validateRun(treatment, "B", process.env.ISSUE105_CANDIDATE_SHA);
  const controlPromptHash = hashPromptSet(control.promptSet);
  const treatmentPromptHash = hashPromptSet(treatment.promptSet);
  assert.equal(controlPromptHash, treatmentPromptHash, "A/B prompt sets differ");
  assert.deepEqual(control.promptSet, treatment.promptSet, "A/B prompts differ");

  const a = summarize(control);
  const b = summarize(treatment);
  assert.equal(b.taskCredit.outcomeForwardedToCompletionCount, b.taskCredit.completionCount,
    "candidate must forward every task outcome to credit assignment");
  assert.equal(b.taskCredit.errorForwardedToCompletionCount, b.taskCredit.errorCount,
    "candidate must forward every captured task error");
  assert.equal(b.taskCredit.missingOutcomeWithPositiveROICount, 0,
    "candidate must never reward a task with a null or missing outcome");
  assert.equal(b.taskCredit.unrecognizedOutcomeWithPositiveROICount, 0,
    "candidate must never reward a task without an explicit output or homeostatic disposition");
  assert.equal(b.taskCredit.noProgressWithPositiveROICount, 0,
    "candidate must never reward a zero-measured-progress task");
  assert.equal(b.taskCredit.performanceByType.GOAL_EXECUTION?.positiveROI || 0, 0,
    "candidate must not reward fixed per-action goal progress as if it were goal quality");
  assert.equal(b.taskCredit.uncompletedWithPositiveROICount, 0,
    "candidate must never reward explicitly deferred, abstained, failed, or no-output tasks");

  const delta = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? round(y - x) : null;
  return {
    status: "PASS",
    experimentType: "matched main-vs-task-credit candidate browser A/B",
    causalInterpretation: "Single sequential A/B pair; directional evidence only. Compare effect size against same-main A/A variability and repeat matched pairs before merge if outcomes are noisy or the effect is small.",
    controlBuildSha: a.buildSha,
    treatmentBuildSha: b.buildSha,
    promptSetSha256: a.promptSetSha256,
    observationWindowMs: EXPECTED_WINDOW_MS,
    runs: { A_control_main: a, B_task_credit_candidate: b },
    differences: {
      uncompletedWithPositiveROI: delta(a.taskCredit.uncompletedWithPositiveROICount, b.taskCredit.uncompletedWithPositiveROICount),
      zeroProgressWithPositiveROI: delta(a.taskCredit.noProgressWithPositiveROICount, b.taskCredit.noProgressWithPositiveROICount),
      missingOutcomeWithPositiveROI: delta(a.taskCredit.missingOutcomeWithPositiveROICount, b.taskCredit.missingOutcomeWithPositiveROICount),
      unrecognizedOutcomeWithPositiveROI: delta(a.taskCredit.unrecognizedOutcomeWithPositiveROICount, b.taskCredit.unrecognizedOutcomeWithPositiveROICount),
      meanROI: delta(a.taskCredit.meanROI, b.taskCredit.meanROI),
      meanTaskPerformanceMultiplier: delta(a.taskCredit.meanTaskPerformanceMultiplierAfter, b.taskCredit.meanTaskPerformanceMultiplierAfter),
      noGoalExploreAutonomicSelections: delta(
        a.autonomy.noGoalSelectedTaskCounts.EXPLORE_AUTONOMIC || 0,
        b.autonomy.noGoalSelectedTaskCounts.EXPLORE_AUTONOMIC || 0
      ),
      shareSelectorDecisionsWithoutActiveGoal: delta(a.autonomy.shareWithoutActiveGoal, b.autonomy.shareWithoutActiveGoal),
      meanSelectedGoalAlignment: delta(a.autonomy.meanSelectedGoalAlignment, b.autonomy.meanSelectedGoalAlignment),
      meanSelectedTaskContextAlignment: delta(a.autonomy.meanSelectedTaskContextAlignment, b.autonomy.meanSelectedTaskContextAlignment),
      graphGrowth: delta(a.autonomy.graphGrowth, b.autonomy.graphGrowth),
    },
    interpretationLimits: [
      "The 13-prompt suite tests dialogue behavior and a bounded autonomous observation, not broad real-world factual competence.",
      "Narrative thought chains are intentionally skipped by SVO QA in both arms; graph growth and fluent prose are not evidence of verified knowledge.",
      "The candidate credits only typed task-local progress fields for SLEEP, MEDITATE and LEARN_SYNTAX. GOAL_EXECUTION receives no reward from the fixed per-action 0.35 progress heuristic; other unsupported task types receive no positive reinforcement until they expose task-local outcome-quality measures.",
      "Task-context alignment is an internal relevance signal, not independent evidence or proof of task completion.",
      "A single sequential pair does not establish statistical significance. Use A/A variability to judge whether another matched pair is needed.",
    ],
  };
}

async function main() {
  const [controlPath, treatmentPath, outputPath] = process.argv.slice(2);
  if (!controlPath || !treatmentPath || !outputPath) {
    throw new Error("Usage: node experiments/compare_issue105_task_credit_ab.mjs <control-A.json> <treatment-B.json> <output.json>");
  }
  const [control, treatment] = await Promise.all([
    fs.readFile(controlPath, "utf8").then(JSON.parse),
    fs.readFile(treatmentPath, "utf8").then(JSON.parse),
  ]);
  const result = compare(control, treatment);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify({
    ...result,
    generatedAt: new Date().toISOString(),
  }, null, 2) + "\n");
  console.log(JSON.stringify({ ...result, outputPath }, null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch(error => {
    console.error("[issue105 task-credit A/B comparator] FAIL:", error.stack || error.message || error);
    process.exitCode = 1;
  });
}
