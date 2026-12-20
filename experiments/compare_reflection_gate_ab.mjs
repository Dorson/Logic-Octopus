#!/usr/bin/env node
/**
 * Compare the exact main build with the candidate using the same interactive
 * prompt set and five-minute Chromium workload. Both builds must preserve the
 * typed narrative-QA boundary; the candidate must also exercise reflection
 * admission decisions without allowing rejected context mutations.
 */
import fs from "node:fs";
import assert from "node:assert/strict";

const baselinePath =
  process.env.REFLECTION_BASELINE_REPORT ||
  "artifacts/flywheel/reflection-baseline.json";
const candidatePath =
  process.env.REFLECTION_CANDIDATE_REPORT ||
  "artifacts/flywheel/reflection-candidate.json";
const outputPath =
  process.env.REFLECTION_AB_REPORT ||
  "artifacts/flywheel/reflection-ab-comparison.json";
const minimumObservationMs = 300_000;

function readReport(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} report is missing: ${filePath}`);
  }
  const value = JSON.parse(fs.readFileSync(filePath, "utf8"));
  if (value.fatalError) throw new Error(`${label} browser run failed: ${value.fatalError}`);
  return value;
}

function cleanCount(value) {
  return Number.isFinite(value) ? value : 0;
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

function reflectionMetrics(report) {
  const summary = report.telemetry?.reflectionPreinjection || {};
  const samples = Array.isArray(summary.samples) ? summary.samples : [];
  const thresholdOf = event =>
    Number.isFinite(event.minimumSimilarity) ? event.minimumSimilarity : 0.25;
  const weak = samples.filter(event =>
    Number.isFinite(event.preInjectionBest) &&
    event.preInjectionBest < thresholdOf(event)
  );
  const gateEvents = samples.filter(event => typeof event.admitted === "boolean");
  const held = gateEvents.filter(event => event.admitted === false);
  const weakAccepted = weak.filter(event => event.admitted === true);
  const heldWithoutMutation = held.filter(event =>
    event.workingMemorySnapshotAvailable === true &&
    event.workingMemoryUnchanged === true &&
    event.contextMutationObserved === false
  );
  return {
    candidateCount: cleanCount(summary.candidateCount),
    meanPreInjectionSimilarity: summary.meanBestPreInjectionCosine ?? null,
    meanSimulatedPostShiftSimilarity: summary.meanSimulatedWorkingMemoryCosineAfter ?? null,
    meanSelfConditioningLift: summary.meanSelfConditioningLift ?? null,
    belowThresholdCandidateCount: weak.length,
    gateDecisionCount: cleanCount(summary.gateDecisionCount ?? gateEvents.length),
    summaryAdmittedCandidateCount: cleanCount(summary.admittedCandidateCount),
    heldCandidateCount: cleanCount(summary.heldCandidateCount),
    heldWithoutContextMutationCount: cleanCount(summary.heldWithoutContextMutationCount),
    weakAcceptedCandidateCount: weakAccepted.length,
    admittedCandidateCount: gateEvents.filter(event => event.admitted === true).length,
    positiveAdmissionObserved: gateEvents.some(event => event.admitted === true),
    positiveAdmissionEffectObserved: gateEvents.some(event =>
      event.admitted === true &&
      event.contextShiftAttempted === true &&
      event.goalInsertionAttempted === true &&
      event.workingMemorySnapshotAvailable === true &&
      event.workingMemoryUnchanged === false &&
      event.contextMutationObserved === true
    ),
    workingMemorySnapshotCount: samples.filter(event =>
      event.workingMemorySnapshotAvailable === true &&
      typeof event.workingMemoryUnchanged === "boolean"
    ).length,
    heldWithoutMutationObservedCount: heldWithoutMutation.length,
    admissionReasons: summary.admissionReasons || {},
    weakCandidatesWereNotAdmitted: weakAccepted.length === 0,
    everyHeldCandidateAvoidedContextMutation:
      cleanCount(summary.heldCandidateCount) > 0 &&
      cleanCount(summary.heldWithoutContextMutationCount) === cleanCount(summary.heldCandidateCount),
    gateDecisionTelemetryComplete:
      gateEvents.length === samples.length &&
      gateEvents.length > 0 &&
      cleanCount(summary.gateDecisionCount) === cleanCount(summary.candidateCount),
  };
}

function dialogueMetrics(report) {
  const turns = report.dialogueTurns || [];
  const quality = report.qualityChecks || {};
  return {
    promptsSubmitted: cleanCount(report.promptsSubmitted),
    turnsWithRenderedReply: turns.filter(turn => turn.received && turn.replyCount > 0).length,
    allTurnsReceivedRenderedReply: quality.allTurnsReceivedRenderedReply === true,
    qualityPassCount: cleanCount(report.qualityPassCount),
    qualityCheckCount: cleanCount(report.qualityCheckCount),
    qaAssessmentCount: cleanCount(report.telemetry?.qaAssessmentCount),
    qaSkippedSummaryCount: cleanCount(report.telemetry?.qaSkippedSummaryCount),
    thoughtChainCount: cleanCount(report.telemetry?.thoughtChainCount),
    qaCandidateDispositionCount: cleanCount(report.telemetry?.qaCandidateDispositionCount),
    qaParseIneligibleCount: (report.telemetry?.qaAssessments || []).filter(item =>
      item.parseEligible === false || item.verificationStatus === "INELIGIBLE_PARSE"
    ).length,
    qaRetrievalMismatchCount: (report.telemetry?.qaAssessments || []).filter(item =>
      item.verificationStatus === "INTERNAL_RETRIEVAL_MISMATCH"
    ).length,
    qaVerifiedCount: (report.telemetry?.qaAssessments || []).filter(item =>
      item.verified === true || item.verificationStatus === "VERIFIED"
    ).length,
    qaIndependentEvidenceCount: (report.telemetry?.qaAssessments || []).filter(item =>
      item.independentEvidence === true
    ).length,
  };
}

const baseline = readReport(baselinePath, "Baseline");
const candidate = readReport(candidatePath, "Candidate");

assert.equal(baseline.observationWindowMs, minimumObservationMs,
  "baseline must include the complete five-minute observation window");
assert.equal(candidate.observationWindowMs, minimumObservationMs,
  "candidate must include the complete five-minute observation window");
assert.equal(baseline.promptsSubmitted, 13, "baseline must submit all 13 turns");
assert.equal(candidate.promptsSubmitted, 13, "candidate must submit all 13 turns");
assert.equal(baseline.expectedNarrativeQASkip, true,
  "current-main baseline must declare the typed narrative-QA skip contract");
assert.equal(candidate.expectedNarrativeQASkip, true,
  "candidate must preserve the typed narrative-QA skip contract");

const baselineDialogue = dialogueMetrics(baseline);
const candidateDialogue = dialogueMetrics(candidate);

assert.equal(baselineDialogue.thoughtChainCount > 0, true,
  "baseline must complete thought chains during the observation window");
assert.equal(baselineDialogue.qaAssessmentCount, 0,
  "current-main baseline must not submit narrative summaries to the SVO verifier");
assert.equal(baselineDialogue.qaSkippedSummaryCount, baselineDialogue.thoughtChainCount,
  "current-main baseline must emit one typed skip event per thought chain");
assert.equal(baselineDialogue.qaCandidateDispositionCount, baselineDialogue.thoughtChainCount,
  "every baseline thought chain must have exactly one QA disposition");

assert.equal(candidateDialogue.thoughtChainCount > 0, true,
  "candidate must complete thought chains during the observation window");
assert.equal(candidateDialogue.qaAssessmentCount, 0,
  "candidate must not submit narrative summaries to the SVO verifier");
assert.equal(candidateDialogue.qaSkippedSummaryCount, candidateDialogue.thoughtChainCount,
  "candidate must emit exactly one typed skip event per thought chain");
assert.equal(candidateDialogue.qaCandidateDispositionCount, candidateDialogue.thoughtChainCount,
  "every candidate thought chain must have exactly one QA disposition");
assert.equal(candidateDialogue.qaVerifiedCount, 0,
  "the source-type gate must not inflate verified results");
assert.equal(candidateDialogue.qaIndependentEvidenceCount, 0,
  "the source-type gate must not invent independent evidence");
assert.ok(
  candidateDialogue.qaSkippedSummaryCount > 0,
  "candidate must demonstrate actual narrative summary skips"
);
assert.deepEqual(
  (baseline.promptSet || []).map(turn => [turn.id, turn.prompt, turn.kind]),
  (candidate.promptSet || []).map(turn => [turn.id, turn.prompt, turn.kind]),
  "baseline and candidate must use the exact same prompt set"
);
assert.equal(baseline.promotionEligible, true, "baseline browser run must be clean");
assert.equal(candidate.promotionEligible, true, "candidate browser run must be clean");

const baselineErrors = browserErrors(baseline);
const candidateErrors = browserErrors(candidate);
assert.deepEqual(baselineErrors, { page: 0, console: 0, request: 0, http: 0 },
  "baseline browser must have no page, console, request or HTTP errors");
assert.deepEqual(candidateErrors, { page: 0, console: 0, request: 0, http: 0 },
  "candidate browser must have no page, console, request or HTTP errors");

const sharedQualityKeys = Object.keys(baseline.qualityChecks || {})
  .filter(key => Object.hasOwn(candidate.qualityChecks || {}, key));
const failedSharedChecks = sharedQualityKeys.filter(key =>
  baseline.qualityChecks[key] !== true || candidate.qualityChecks[key] !== true
);
assert.deepEqual(failedSharedChecks, [],
  "the shared dialogue, assertion, correction and QA behavior checks must pass on both builds");

const baselineReflection = reflectionMetrics(baseline);
const candidateReflection = reflectionMetrics(candidate);
assert.ok(baselineReflection.belowThresholdCandidateCount > 0,
  "baseline run must reproduce at least one below-threshold reflection candidate");
assert.ok(candidate.expectedReflectionGate === true,
  "candidate report must explicitly declare that the reflection gate is expected");
assert.ok(candidateReflection.gateDecisionTelemetryComplete,
  "candidate must record a decision for every measured reflection candidate");
assert.ok(candidateReflection.heldCandidateCount > 0,
  "candidate run must exercise at least one held reflection candidate");
assert.ok(candidateReflection.belowThresholdCandidateCount > 0,
  "candidate run must exercise at least one below-threshold reflection candidate");
assert.ok(candidateReflection.everyHeldCandidateAvoidedContextMutation,
  "every held reflection must leave working memory unchanged");
assert.ok(candidateReflection.weakCandidatesWereNotAdmitted,
  "no below-threshold reflection may be admitted");

const baselineInternalReflectionGoals = cleanCount(
  baseline.telemetry?.cognitivePolicySummary?.admittedGoalDriveCounts?.internal_reflection
);
const candidateInternalReflectionGoals = cleanCount(
  candidate.telemetry?.cognitivePolicySummary?.admittedGoalDriveCounts?.internal_reflection
);
const qaBoundaryValidated =
  baselineDialogue.qaAssessmentCount === 0 &&
  baselineDialogue.qaSkippedSummaryCount === baselineDialogue.thoughtChainCount &&
  baselineDialogue.qaCandidateDispositionCount === baselineDialogue.thoughtChainCount &&
  baselineDialogue.qaVerifiedCount === 0 &&
  baselineDialogue.qaIndependentEvidenceCount === 0 &&
  candidateDialogue.qaAssessmentCount === 0 &&
  candidateDialogue.qaSkippedSummaryCount === candidateDialogue.thoughtChainCount &&
  candidateDialogue.qaCandidateDispositionCount === candidateDialogue.thoughtChainCount &&
  candidateDialogue.qaVerifiedCount === 0 &&
  candidateDialogue.qaIndependentEvidenceCount === 0 &&
  candidateDialogue.turnsWithRenderedReply === baselineDialogue.turnsWithRenderedReply;

const report = {
  generatedAt: new Date().toISOString(),
  comparison: "exact-main versus candidate with the same typed narrative-QA boundary and reflection-admission checks",
  observationWindowMs: minimumObservationMs,
  samePromptSet: true,
  baseline: {
    commit: process.env.BASELINE_SHA || null,
    browserErrors: baselineErrors,
    dialogue: dialogueMetrics(baseline),
    reflection: baselineReflection,
    admittedInternalReflectionGoals: baselineInternalReflectionGoals,
    actionStreamExecutions: cleanCount(baseline.telemetry?.cognitivePolicySummary?.actionStreamExecutedCount),
    graphNodeGrowth: Number.isFinite(baseline.finalState?.graphNodeCount) &&
      Number.isFinite(baseline.telemetry?.initialGraphNodeCount)
        ? baseline.finalState.graphNodeCount - baseline.telemetry.initialGraphNodeCount
        : null,
    promotionEligible: baseline.promotionEligible,
  },
  candidate: {
    commit: process.env.CANDIDATE_SHA || null,
    browserErrors: candidateErrors,
    dialogue: dialogueMetrics(candidate),
    reflection: candidateReflection,
    admittedInternalReflectionGoals: candidateInternalReflectionGoals,
    actionStreamExecutions: cleanCount(candidate.telemetry?.cognitivePolicySummary?.actionStreamExecutedCount),
    graphNodeGrowth: Number.isFinite(candidate.finalState?.graphNodeCount) &&
      Number.isFinite(candidate.telemetry?.initialGraphNodeCount)
        ? candidate.finalState.graphNodeCount - candidate.telemetry.initialGraphNodeCount
        : null,
    promotionEligible: candidate.promotionEligible,
  },
  deltas: {
    admittedInternalReflectionGoals:
      candidateInternalReflectionGoals - baselineInternalReflectionGoals,
    candidateHeldCandidateCount: candidateReflection.heldCandidateCount,
    candidateWeakAcceptedCandidateCount: candidateReflection.weakAcceptedCandidateCount,
    dialogueTurnDelta:
      candidateDialogue.turnsWithRenderedReply -
      baselineDialogue.turnsWithRenderedReply,
    narrativeQaAssessmentDelta:
      candidateDialogue.qaAssessmentCount - baselineDialogue.qaAssessmentCount,
    skippedNarrativeSummaryDelta:
      candidateDialogue.qaSkippedSummaryCount - baselineDialogue.qaSkippedSummaryCount,
    parseIneligibleQaDelta:
      candidateDialogue.qaParseIneligibleCount - baselineDialogue.qaParseIneligibleCount,
    verifiedResultDelta:
      candidateDialogue.qaVerifiedCount - baselineDialogue.qaVerifiedCount,
    independentEvidenceDelta:
      candidateDialogue.qaIndependentEvidenceCount - baselineDialogue.qaIndependentEvidenceCount,
  },
  acceptance: {
    samePrompts: true,
    positiveAdmissionObservedInCandidateRun: candidateReflection.positiveAdmissionObserved,
    positiveAdmissionEffectObservedInCandidateRun: candidateReflection.positiveAdmissionEffectObserved,
    bothFiveMinuteRunsCompleted: true,
    bothBrowserRunsClean: true,
    commonDialogueChecksPassed: true,
    baselineNarrativeQASkipsComplete:
      baselineDialogue.qaAssessmentCount === 0 &&
      baselineDialogue.qaSkippedSummaryCount === baselineDialogue.thoughtChainCount &&
      baselineDialogue.qaCandidateDispositionCount === baselineDialogue.thoughtChainCount,
    candidateNarrativeQASkipsComplete:
      candidateDialogue.qaAssessmentCount === 0 &&
      candidateDialogue.qaSkippedSummaryCount === candidateDialogue.thoughtChainCount,
    candidateNoEvidenceInflation:
      candidateDialogue.qaVerifiedCount === 0 &&
      candidateDialogue.qaIndependentEvidenceCount === 0,
    qaBoundaryValidated,
    candidateDecisionsComplete: candidateReflection.gateDecisionTelemetryComplete,
    atLeastOneCandidateHeld: candidateReflection.heldCandidateCount > 0,
    heldCandidatesDidNotMutateWorkingMemory:
      candidateReflection.everyHeldCandidateAvoidedContextMutation,
    noWeakCandidateAdmitted: candidateReflection.weakCandidatesWereNotAdmitted,
  },
  promotionReview: {
    status: qaBoundaryValidated
      ? "qa-boundary-pass-for-human-review"
      : "not-ready-qa-boundary-not-established",
    qaBoundaryValidated,
    note: "A passing result means narrative-only thought summaries no longer enter the SVO verifier; each is separately counted as skipped. It does not claim improved factual knowledge, verification yield, motivation or task relevance. The retained reflection-admission metrics are independent regression context."
  }
};

fs.mkdirSync("artifacts/flywheel", { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
