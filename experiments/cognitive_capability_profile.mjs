import { createHash } from "node:crypto";

const MIN_OBSERVATION_MS = 300_000;
const MIN_MATCHED_TRIALS = 3;
const CANONICAL_PROMPT_SET_VERSION = "logic-octopus-dialogue-qna-v1";
const CANONICAL_PROMPT_SET_SHA256 = "54b4fa3ec0e43f8869f737197fd9223b835de52171d5501909aa91856a137948";

const CRITICAL_QUALITY_CHECKS = Object.freeze([
  "allTurnsReceivedRenderedReply",
  "positiveAssertionAcknowledgementIsGrounded",
  "initialAssertionIsRetrievableBeforeCorrection",
  "possessiveAssertionAcknowledgementUsesResolvedSubject",
  "possessiveFactIsRetrievableBeforeRetraction",
  "negativeAssertionAcknowledgementPreservesPolarity",
  "correctionUsesNewUnit",
  "pronounWhereQueryAbstainsFromMeasurementUnit",
  "negativeAssertionPreserved",
  "inverseSubjectResolvesEntity",
  "retractedFactNotReasserted",
  "unknownClaimCalibrated",
  "everyThoughtChainHasOneQaDisposition",
  "autonomousGapGoalsAreContextAligned",
  "lowCuriosityDoesNotTriggerGapScans",
  "reflectionPreinjectionDiagnosticsCaptured",
]);

const NARRATIVE_SKIP_QUALITY_CHECKS = Object.freeze([
  "allCurrentThoughtChainsAreSkippedOutsideSvoQa",
  "narrativeSummariesAreSkippedSeparately",
  "narrativeSummariesNeverReachTheSvoVerifier",
]);

const LEGACY_NARRATIVE_QA_QUALITY_CHECKS = Object.freeze([
  "baselineRetainsOneNarrativeQaAssessmentPerThoughtChain",
  "baselineQaInputsAreNarrativeSummaries",
]);

const REFLECTION_GATE_QUALITY_CHECKS = Object.freeze([
  "everyReflectionCandidateHasAnAdmissionDecision",
  "rejectedReflectionsDoNotShiftWorkingMemory",
  "admittedReflectionsMeetPreInjectionThreshold",
]);

export function requiredQualityChecksForReport(report) {
  const required = [...CRITICAL_QUALITY_CHECKS];
  if (report?.expectedNarrativeQASkip === true) {
    required.push(...NARRATIVE_SKIP_QUALITY_CHECKS);
  } else if (report?.expectedNarrativeQASkip === false) {
    required.push(...LEGACY_NARRATIVE_QA_QUALITY_CHECKS);
  }
  if (report?.expectedReflectionGate === true) {
    required.push(...REFLECTION_GATE_QUALITY_CHECKS);
  }
  return [...new Set(required)];
}

const METRIC_SPECS = Object.freeze([
  {
    key: "task.replyRate",
    dimension: "task fidelity",
    direction: "higher",
    label: "Rendered dialogue reply rate",
    interpretation: "User-visible reply coverage for the fixed 13-turn contract.",
  },
  {
    key: "selector.selectedBestScoringCandidateRate",
    dimension: "selection",
    direction: "higher",
    label: "Selected top-scoring candidate rate",
    interpretation: "Selector proxy only; not a direct measure of reasoning quality.",
  },
  {
    key: "selector.selectionMeanScoreRank",
    dimension: "selection",
    direction: "lower",
    label: "Mean selected candidate rank",
    interpretation: "Selector proxy only; rank 1 is the highest-scoring candidate.",
  },
  {
    key: "selector.meanAdmittedGoalContextSimilarity",
    dimension: "task relevance",
    direction: "higher",
    label: "Mean admitted-goal context similarity",
    interpretation: "Goal-admission context proxy; interpret with sample counts and task outcomes.",
  },
  {
    key: "runtime.bootTimeMs",
    dimension: "runtime",
    direction: "lower",
    label: "Application boot time",
    interpretation: "Lower is faster; compare only equivalent production builds and runners.",
  },
]);

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function sumNumeric(values) {
  return values.reduce((total, value) =>
    total + (finite(value) && value >= 0 ? value : 0), 0);
}

function stablePromptSet(report) {
  return Array.isArray(report?.promptSet)
    ? report.promptSet.map(turn => ({
      id: turn?.id ?? null,
      prompt: turn?.prompt ?? null,
      kind: turn?.kind ?? null,
    }))
    : null;
}

function promptSetKey(report) {
  const prompts = stablePromptSet(report);
  return prompts ? JSON.stringify(prompts) : null;
}

function browserFailureCount(report) {
  const browser = report?.browser || {};
  return ["pageErrors", "consoleErrors", "requestFailures", "badResponses"]
    .reduce((total, key) => total + (Array.isArray(browser[key]) ? browser[key].length : 0), 0);
}

const REQUIRED_OVERFLOW_COUNTERS = Object.freeze([
  "sysLog",
  "dialogue",
  "metrics",
  "actionCounters",
  "qaAssessments",
  "qaSkippedSummaries",
]);

const REQUIRED_OBSERVER_CAPTURE_STREAMS = Object.freeze([
  "policyEvaluations",
  "selectedTasks",
  "gapScans",
  "hypothesisGenerations",
  "goalAdmissions",
  "currentGoalSelections",
  "actionStreamOutcomes",
]);

const REQUIRED_OBSERVER_HOOKS = Object.freeze([
  "cognition",
  "evaluatePolicy",
  "executeCognitiveTask",
  "identifyLogicalGaps",
  "generateHypothesis",
  "goalManager",
  "goalAdd",
  "currentGoal",
  "actionStream",
]);

function observerCaptureIssue(report) {
  const policy = report?.telemetry?.cognitivePolicySummary;
  const dropped = policy?.observerCaptureDroppedEvents;
  if (!Number.isSafeInteger(dropped) || dropped < 0) {
    return {
      reason: "missing_or_malformed_observer_capture_count",
      droppedEvents: null,
    };
  }
  if (!Number.isSafeInteger(policy?.droppedEvents) ||
      policy.droppedEvents !== dropped) {
    return {
      reason: "observer_capture_count_mismatch",
      droppedEvents: dropped,
      legacyDroppedEvents: policy?.droppedEvents ?? null,
    };
  }
  const hooks = policy?.hookAvailability;
  if (!isRecord(hooks)) {
    return {
      reason: "missing_or_malformed_observer_hook_availability",
      unavailableHooks: [...REQUIRED_OBSERVER_HOOKS],
    };
  }
  const unavailableHooks = REQUIRED_OBSERVER_HOOKS.filter(key => hooks[key] !== true);
  if (unavailableHooks.length > 0) {
    return {
      reason: "required_observer_hook_unavailable",
      unavailableHooks,
    };
  }
  const byStream = policy?.droppedEventsByStream;
  if (!isRecord(byStream) ||
      !REQUIRED_OBSERVER_CAPTURE_STREAMS.every(key =>
        Number.isSafeInteger(byStream[key]) && byStream[key] >= 0
      )) {
    return {
      reason: "missing_or_malformed_observer_capture_stream_counts",
      droppedEvents: dropped,
    };
  }
  const streamTotal = REQUIRED_OBSERVER_CAPTURE_STREAMS.reduce(
    (total, key) => total + byStream[key],
    0,
  );
  if (streamTotal !== dropped) {
    return {
      reason: "observer_capture_stream_count_mismatch",
      droppedEvents: dropped,
      streamTotal,
    };
  }
  if (dropped > 0) {
    return {
      reason: "positive_observer_capture_drops",
      droppedEvents: dropped,
      droppedEventsByStream: Object.fromEntries(
        REQUIRED_OBSERVER_CAPTURE_STREAMS.map(key => [key, byStream[key]])
      ),
    };
  }
  return null;
}

function observerHarnessIssue(report, expectedSha) {
  if (typeof expectedSha !== "string" || !/^[0-9a-f]{40}$/.test(expectedSha)) {
    return {
      reason: "expected_observer_harness_sha_missing_or_malformed",
      expectedSha: expectedSha ?? null,
      actualSha: report?.observerHarnessSha ?? null,
    };
  }
  if (report?.observerHarnessSha !== expectedSha) {
    return {
      reason: "observer_harness_sha_missing_or_mismatched",
      expectedSha,
      actualSha: report?.observerHarnessSha ?? null,
    };
  }
  return null;
}

function overflowCount(report) {
  const overflow = report?.telemetry?.overflow;
  if (!isRecord(overflow) ||
      !REQUIRED_OVERFLOW_COUNTERS.every(key =>
        Number.isSafeInteger(overflow[key]) && overflow[key] >= 0
      )) {
    return null;
  }
  const values = Object.values(overflow);
  if (!values.every(value => Number.isSafeInteger(value) && value >= 0)) return null;
  return sumNumeric(values);
}

function unfoundedVerificationCount(report) {
  const assessments = report?.telemetry?.qaAssessments;
  if (!Array.isArray(assessments)) return null;
  return assessments.filter(item =>
    item?.verified === true && item?.independentEvidence !== true
  ).length;
}

function validateOneReport(report, expectedSha, armName, expectedObservationMs) {
  const failures = [];
  if (!isRecord(report)) return ["report is not a JSON object"];
  if (typeof expectedSha !== "string" || !expectedSha.trim()) {
    failures.push("expected source SHA was not supplied for " + armName);
  }
  if (report.sourceSha !== expectedSha) {
    failures.push(armName + " report sourceSha does not match the exact expected checkout SHA");
  }
  if (typeof report.trialId !== "string" || !report.trialId.trim()) {
    failures.push(armName + " report is missing trialId");
  }
  if (typeof report.expectedNarrativeQASkip !== "boolean" ||
      typeof report.expectedReflectionGate !== "boolean") {
    failures.push(armName + " report is missing explicit cognitive-test mode flags");
  }
  if (report.bootPromiseState !== "settled" && report.bootPromiseState !== "not-exposed") {
    failures.push(armName + " application boot promise did not settle cleanly");
  }
  if (!finite(report.bootTimeMs) || report.bootTimeMs < 0) {
    failures.push(armName + " report is missing a valid boot-time measurement");
  }
  const environment = report.environment;
  if (!isRecord(environment) ||
      !["nodeVersion", "platform", "architecture", "browserVersion", "dependencyLockSha256"]
        .every(key => typeof environment[key] === "string" && environment[key].trim())) {
    failures.push(armName + " report is missing Node, OS, browser, or dependency-lock identity");
  }
  if (!finite(report.observationWindowMs) || report.observationWindowMs < MIN_OBSERVATION_MS) {
    failures.push(armName + " report must contain at least a five-minute observation window");
  }
  if (finite(expectedObservationMs) && report.observationWindowMs < expectedObservationMs) {
    failures.push(armName + " report observation window is shorter than the required minimum");
  }
  if (!Array.isArray(report.promptSet) || report.promptSet.length !== 13) {
    failures.push(armName + " report must contain the canonical 13-turn prompt set");
  }
  const computedPromptSha256 = Array.isArray(report.promptSet)
    ? createHash("sha256").update(JSON.stringify(stablePromptSet(report))).digest("hex")
    : null;
  if (report.promptSetVersion !== CANONICAL_PROMPT_SET_VERSION ||
      report.promptSetSha256 !== CANONICAL_PROMPT_SET_SHA256 ||
      computedPromptSha256 !== CANONICAL_PROMPT_SET_SHA256) {
    failures.push(armName + " report does not match the canonical pinned prompt pack version or SHA-256");
  }
  if (report.promptsSubmitted !== report.promptSet?.length) {
    failures.push(armName + " promptsSubmitted does not match promptSet length");
  }
  if (!Array.isArray(report.dialogueTurns) || report.dialogueTurns.length !== 13) {
    failures.push(armName + " report must contain 13 dialogue turn results");
  }
  if (report.promotionEligible !== true && !observerCaptureIssue(report)) {
    failures.push(armName + " report is not promotionEligible");
  }
  if (!isRecord(report.qualityChecks) || Object.keys(report.qualityChecks).length === 0) {
    failures.push(armName + " report has no qualityChecks object");
  } else {
    const failedChecks = Object.entries(report.qualityChecks)
      .filter(([, passed]) => passed !== true)
      .map(([name]) => name);
    if (failedChecks.length > 0) {
      failures.push(armName + " failed quality checks: " + failedChecks.join(", "));
    }
    const missing = requiredQualityChecksForReport(report).filter(name =>
      !Object.hasOwn(report.qualityChecks, name)
    );
    if (missing.length > 0) {
      failures.push(armName + " is missing required checks for its declared cognitive test modes: " + missing.join(", "));
    }
    if (report.qualityPassCount !== Object.keys(report.qualityChecks).length ||
        report.qualityCheckCount !== Object.keys(report.qualityChecks).length) {
      failures.push(armName + " quality pass/check counts do not match the qualityChecks object");
    }
  }

  const browser = report.browser;
  if (!isRecord(browser)) {
    failures.push(armName + " report is missing browser diagnostics");
  } else {
    const diagnosticFields = ["pageErrors", "consoleErrors", "requestFailures", "badResponses"];
    const missingDiagnostics = diagnosticFields.filter(key => !Array.isArray(browser[key]));
    if (missingDiagnostics.length > 0) {
      failures.push(armName + " report is missing browser diagnostic arrays: " + missingDiagnostics.join(", "));
    } else if (browserFailureCount(report) > 0) {
      failures.push(armName + " report contains browser, console, request, or HTTP errors");
    }
  }

  const overflow = overflowCount(report);
  if (overflow === null) failures.push(armName + " report has missing or malformed telemetry overflow counters");
  else if (overflow > 0) failures.push(armName + " report has telemetry overflow");

  const telemetry = report.telemetry || {};
  if (!finite(telemetry.thoughtChainCount) || telemetry.thoughtChainCount <= 0) {
    failures.push(armName + " report contains no completed thought chains");
  }
  if (!finite(telemetry.qaCandidateDispositionCount) ||
      telemetry.qaCandidateDispositionCount !== telemetry.thoughtChainCount) {
    failures.push(armName + " report does not have exactly one QA disposition per thought chain");
  }
  if (!finite(telemetry.qaAssessmentCount) ||
      !Array.isArray(telemetry.qaAssessments) ||
      telemetry.qaAssessments.length !== telemetry.qaAssessmentCount) {
    failures.push(armName + " QA assessment array/count is missing or inconsistent");
  }
  if (!finite(telemetry.qaSkippedSummaryCount) ||
      !Array.isArray(telemetry.qaSkippedSummaries) ||
      telemetry.qaSkippedSummaries.length !== telemetry.qaSkippedSummaryCount) {
    failures.push(armName + " QA skipped-summary array/count is missing or inconsistent");
  }
  if (finite(telemetry.qaAssessmentCount) && finite(telemetry.qaSkippedSummaryCount) &&
      finite(telemetry.thoughtChainCount) &&
      telemetry.qaAssessmentCount + telemetry.qaSkippedSummaryCount !== telemetry.thoughtChainCount) {
    failures.push(armName + " QA assessment and skip counts do not account for every thought chain");
  }
  const unfounded = unfoundedVerificationCount(report);
  if (unfounded === null) failures.push(armName + " report has no QA assessment list for evidence-integrity validation");
  else if (unfounded > 0) failures.push(armName + " contains verified claims without independent evidence");

  return failures;
}

function getMetric(profile, key) {
  const [dimension, field] = key.split(".");
  const value = profile?.[dimension]?.[field];
  return finite(value) ? value : null;
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function sampleStandardDeviation(values) {
  if (values.length < 2) return 0;
  const average = mean(values);
  const sumSquares = values.reduce((sum, value) => sum + ((value - average) ** 2), 0);
  return Math.sqrt(sumSquares / (values.length - 1));
}

function percentile(values, proportion) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.min(sorted.length - 1, Math.ceil(proportion * sorted.length) - 1));
  return sorted[index];
}

const T_CRITICAL_95 = Object.freeze({
  2: 4.303, 3: 3.182, 4: 2.776, 5: 2.571, 6: 2.447, 7: 2.365, 8: 2.306,
  9: 2.262, 10: 2.228, 11: 2.201, 12: 2.179, 13: 2.160, 14: 2.145,
  15: 2.131, 16: 2.120, 17: 2.110, 18: 2.101, 19: 2.093, 20: 2.086,
  21: 2.080, 22: 2.074, 23: 2.069, 24: 2.064, 25: 2.060, 26: 2.056,
  27: 2.052, 28: 2.048, 29: 2.045,
});

function tCritical95(degreesOfFreedom) {
  return T_CRITICAL_95[degreesOfFreedom] || 1.96;
}

function summarizeMetric(spec, baselineValues, candidateValues) {
  if (baselineValues.some(value => !finite(value)) ||
      candidateValues.some(value => !finite(value))) {
    return {
      ...spec,
      status: "NOT_MEASURED",
      sampleCount: 0,
      note: "At least one matched run did not expose a finite value; missing values are not treated as zero.",
    };
  }

  const orientation = spec.direction === "lower" ? -1 : 1;
  const pairedDifferences = candidateValues.map((candidate, index) =>
    (candidate - baselineValues[index]) * orientation
  );
  const baselineAadifferences = [];
  for (let left = 0; left < baselineValues.length; left++) {
    for (let right = left + 1; right < baselineValues.length; right++) {
      baselineAadifferences.push(Math.abs(baselineValues[left] - baselineValues[right]));
    }
  }

  const effect = mean(pairedDifferences);
  const sd = sampleStandardDeviation(pairedDifferences);
  const standardError = sd / Math.sqrt(pairedDifferences.length);
  const critical = tCritical95(pairedDifferences.length - 1);
  const ciLower = effect - critical * standardError;
  const ciUpper = effect + critical * standardError;
  const aaNoise95 = percentile(baselineAadifferences, 0.95) ?? 0;
  // A non-significant result is not automatically evidence of preservation.
  // PASS is permitted only when the interval rules out degradation beyond the
  // observed A/A noise boundary. If the interval still overlaps that harmful
  // region, more matched trials are needed and the metric is inconclusive.
  let status = "INCONCLUSIVE";
  if (ciLower > aaNoise95) status = "IMPROVEMENT";
  else if (ciUpper < -aaNoise95) status = "REGRESSION";
  else if (ciLower >= -aaNoise95 && ciUpper <= aaNoise95) status = "NO_CLEAR_CHANGE";
  else if (ciLower >= -aaNoise95) status = "NO_MATERIAL_REGRESSION";

  return {
    ...spec,
    status,
    sampleCount: pairedDifferences.length,
    baselineMean: mean(baselineValues),
    candidateMean: mean(candidateValues),
    candidateEffectInPreferredDirection: effect,
    confidenceInterval95: { lower: ciLower, upper: ciUpper },
    baselineAANoiseEnvelope95: aaNoise95,
    pairedDifferencesInPreferredDirection: pairedDifferences,
    note: "A/A noise is estimated from repeated baseline runs. This metric is descriptive evidence, not a stand-alone measure of intelligence.",
  };
}

function compactMemoryAnswer(item) {
  const answer = item?.answer;
  if (!isRecord(answer)) {
    return { question: item?.question || "", answer: answer ?? null };
  }
  return {
    question: item?.question || "",
    source: answer.source ?? null,
    object: answer.object ?? null,
    polarity: answer.polarity ?? null,
    measurementUnit: answer.measurementUnit ?? null,
    physicalLocation: answer.physicalLocation ?? null,
    locator: answer.locator ?? null,
    missingPhysicalLocation: answer.missingPhysicalLocation ?? null,
    text: answer.text ?? null,
  };
}

export function buildCognitiveCapabilityProfile(report) {
  const telemetry = report?.telemetry || {};
  const policy = telemetry.cognitivePolicySummary || {};
  const finalState = report?.finalState || {};
  const browserErrors = browserFailureCount(report);
  const overflow = overflowCount(report);
  const initialGraphNodeCount = telemetry.initialGraphNodeCount;
  const finalGraphNodeCount = finalState.graphNodeCount;
  const thoughtChainCount = finite(telemetry.thoughtChainCount) ? telemetry.thoughtChainCount : null;
  const observationMinutes = finite(report?.observationWindowMs)
    ? report.observationWindowMs / 60_000
    : null;
  const assessments = Array.isArray(telemetry.qaAssessments) ? telemetry.qaAssessments : [];
  const verifiedWithoutIndependentEvidence = unfoundedVerificationCount(report);

  return {
    task: {
      promptsSubmitted: finite(report?.promptsSubmitted) ? report.promptsSubmitted : null,
      renderedReplyCount: Array.isArray(report?.dialogueTurns)
        ? report.dialogueTurns.filter(turn => turn?.received === true && turn?.replyCount > 0).length
        : null,
      replyRate: finite(report?.promptsSubmitted) && report.promptsSubmitted > 0 &&
          Array.isArray(report?.dialogueTurns)
        ? report.dialogueTurns.filter(turn => turn?.received === true && turn?.replyCount > 0).length /
          report.promptsSubmitted
        : null,
    },
    epistemic: {
      unknownClaimCalibrated: report?.qualityChecks?.unknownClaimCalibrated === true,
      verifiedClaimCount: assessments.filter(item => item?.verified === true).length,
      independentEvidenceCount: assessments.filter(item => item?.independentEvidence === true).length,
      verifiedWithoutIndependentEvidence,
      qaAssessmentCount: finite(telemetry.qaAssessmentCount) ? telemetry.qaAssessmentCount : null,
      qaSkippedSummaryCount: finite(telemetry.qaSkippedSummaryCount) ? telemetry.qaSkippedSummaryCount : null,
    },
    memory: {
      correctionUsesNewUnit: report?.qualityChecks?.correctionUsesNewUnit === true,
      retractedFactNotReasserted: report?.qualityChecks?.retractedFactNotReasserted === true,
      pronounLocationAbstention: report?.qualityChecks?.pronounWhereQueryAbstainsFromMeasurementUnit === true,
      answers: Array.isArray(finalState.memoryAnswers)
        ? finalState.memoryAnswers.map(compactMemoryAnswer)
        : null,
    },
    selector: {
      selectedBestScoringCandidateRate: finite(policy.selectedBestScoringCandidateRate)
        ? policy.selectedBestScoringCandidateRate : null,
      selectionMeanScoreRank: finite(policy.selectionMeanScoreRank) ? policy.selectionMeanScoreRank : null,
      meanAdmittedGoalContextSimilarity: finite(policy.meanAdmittedGoalContextSimilarity)
        ? policy.meanAdmittedGoalContextSimilarity : null,
      lowResonanceAdmissions: finite(policy.lowResonanceAdmissions) ? policy.lowResonanceAdmissions : null,
      lowCuriosityGapScans: finite(policy.lowCuriosityGapScans) ? policy.lowCuriosityGapScans : null,
      gapScanCount: finite(policy.gapScanCount) ? policy.gapScanCount : null,
      gapGoalAdmissions: finite(policy.gapGoalAdmissions) ? policy.gapGoalAdmissions : null,
      currentGoalSelectionCount: finite(policy.currentGoalSelectionCount) ? policy.currentGoalSelectionCount : null,
      meanGoalCountAtSelection: finite(policy.meanGoalCountAtSelection) ? policy.meanGoalCountAtSelection : null,
      maxGoalCountAtSelection: finite(policy.maxGoalCountAtSelection) ? policy.maxGoalCountAtSelection : null,
      policyEvaluationCount: finite(policy.policyEvaluationCount) ? policy.policyEvaluationCount : null,
      goalAdmissionAttempts: finite(policy.goalAdmissionAttempts) ? policy.goalAdmissionAttempts : null,
      admittedGoalCount: finite(policy.admittedGoalCount) ? policy.admittedGoalCount : null,
      rejectedGoalCount: finite(policy.rejectedGoalCount) ? policy.rejectedGoalCount : null,
    },
    actions: {
      outcomeCount: finite(policy.actionStreamOutcomeCount) ? policy.actionStreamOutcomeCount : null,
      executedCount: finite(policy.actionStreamExecutedCount) ? policy.actionStreamExecutedCount : null,
      autoActCount: finite(finalState.actionCounters?.autoActCount) ? finalState.actionCounters.autoActCount : null,
      actionStreamTotalActionsExecuted: finite(finalState.actionCounters?.actionStreamTotalActionsExecuted)
        ? finalState.actionCounters.actionStreamTotalActionsExecuted : null,
    },
    cognitiveFlow: {
      thoughtChainCount,
      thoughtChainsPerMinute: finite(thoughtChainCount) && finite(observationMinutes) && observationMinutes > 0
        ? thoughtChainCount / observationMinutes : null,
      qaCandidateDispositionCount: finite(telemetry.qaCandidateDispositionCount)
        ? telemetry.qaCandidateDispositionCount : null,
      sysLogEventCount: finite(telemetry.sysLogEventCount) ? telemetry.sysLogEventCount : null,
      cognitivePolicyDroppedEvents: finite(policy.droppedEvents) ? policy.droppedEvents : null,
      observerCaptureDroppedEvents: finite(policy.observerCaptureDroppedEvents)
        ? policy.observerCaptureDroppedEvents : null,
      observerCaptureDroppedEventsByStream: isRecord(policy.droppedEventsByStream)
        ? { ...policy.droppedEventsByStream } : null,
    },
    runtime: {
      sourceSha: report?.sourceSha ?? null,
      trialId: report?.trialId ?? null,
      environment: report?.environment ?? null,
      observationWindowMs: report?.observationWindowMs ?? null,
      bootTimeMs: finite(report?.bootTimeMs) ? report.bootTimeMs : null,
      bootPromiseState: report?.bootPromiseState ?? null,
      observerHarnessSha: report?.observerHarnessSha ?? null,
      graphNodeGrowth: finite(initialGraphNodeCount) && finite(finalGraphNodeCount)
        ? finalGraphNodeCount - initialGraphNodeCount : null,
      finalGraphNodeCount: finite(finalGraphNodeCount) ? finalGraphNodeCount : null,
      activeGoalCount: Array.isArray(finalState.activeGoals) ? finalState.activeGoals.length : null,
      browserFailureCount: browserErrors,
      telemetryOverflowCount: overflow,
    },
  };
}

function validateArm(reports, expectedSha, armName, expectedObservationMs) {
  const failures = [];
  if (!Array.isArray(reports) || reports.length < MIN_MATCHED_TRIALS) {
    return [armName + " requires at least " + MIN_MATCHED_TRIALS + " repeated runs for a stochastic comparison"];
  }
  const seenTrials = new Set();
  for (let index = 0; index < reports.length; index++) {
    const report = reports[index];
    for (const failure of validateOneReport(report, expectedSha, armName + " trial " + index, expectedObservationMs)) {
      failures.push(failure);
    }
    const trialId = report?.trialId;
    if (typeof trialId === "string" && trialId) {
      if (seenTrials.has(trialId)) failures.push(armName + " contains duplicate trialId: " + trialId);
      seenTrials.add(trialId);
    }
    if (index > 0) {
      if (promptSetKey(report) !== promptSetKey(reports[0])) {
        failures.push(armName + " trials do not share an identical prompt set");
      }
      if (report?.observationWindowMs !== reports[0]?.observationWindowMs) {
        failures.push(armName + " trials do not share an identical observation window");
      }
      if (report?.expectedNarrativeQASkip !== reports[0]?.expectedNarrativeQASkip) {
        failures.push(armName + " trials disagree about the expected narrative-QA contract");
      }
      if (report?.expectedReflectionGate !== reports[0]?.expectedReflectionGate) {
        failures.push(armName + " trials disagree about the expected reflection-gate contract");
      }
    }
  }
  return failures;
}

export function compareCognitiveCapabilityRuns({
  baselineReports,
  candidateReports,
  expectedBaselineSha,
  expectedCandidateSha,
  expectedObserverHarnessSha,
  minimumObservationMs = MIN_OBSERVATION_MS,
} = {}) {
  const baselineCount = Array.isArray(baselineReports) ? baselineReports.length : 0;
  const candidateCount = Array.isArray(candidateReports) ? candidateReports.length : 0;
  if (baselineCount < MIN_MATCHED_TRIALS || candidateCount < MIN_MATCHED_TRIALS) {
    return {
      schema: "logic-octopus.cognitive-capability-comparison",
      schemaVersion: 1,
      status: "INCONCLUSIVE",
      reason: "At least " + MIN_MATCHED_TRIALS + " repeated baseline and candidate runs are required to estimate baseline A/A variation.",
      baselineSampleCount: baselineCount,
      candidateSampleCount: candidateCount,
      requiredSampleCount: MIN_MATCHED_TRIALS,
    };
  }

  const failures = [];
  if (expectedBaselineSha === expectedCandidateSha) {
    failures.push("baseline and candidate SHAs must differ for an A/B comparison");
  }
  if (baselineReports.length !== candidateReports.length) {
    failures.push("baseline and candidate must contain the same number of matched trials");
  }

  const expectedObservationMs = finite(minimumObservationMs) ? minimumObservationMs : MIN_OBSERVATION_MS;
  failures.push(...validateArm(baselineReports, expectedBaselineSha, "baseline", expectedObservationMs));
  failures.push(...validateArm(candidateReports, expectedCandidateSha, "candidate", expectedObservationMs));

  const observerCaptureIssues = [];
  const observerHarnessIssues = [];
  for (const [arm, reports] of [
    ["baseline", baselineReports],
    ["candidate", candidateReports],
  ]) {
    reports.forEach((report, index) => {
      const identity = {
        arm,
        trialIndex: index,
        trialId: report?.trialId ?? null,
      };
      const captureIssue = observerCaptureIssue(report);
      if (captureIssue) observerCaptureIssues.push({ ...identity, ...captureIssue });
      const harnessIssue = observerHarnessIssue(report, expectedObserverHarnessSha);
      if (harnessIssue) observerHarnessIssues.push({ ...identity, ...harnessIssue });
    });
  }

  const baselineByTrial = new Map((baselineReports || []).map(report => [report?.trialId, report]));
  const candidateByTrial = new Map((candidateReports || []).map(report => [report?.trialId, report]));
  const baselineTrialIds = [...baselineByTrial.keys()].sort();
  const candidateTrialIds = [...candidateByTrial.keys()].sort();
  if (JSON.stringify(baselineTrialIds) !== JSON.stringify(candidateTrialIds)) {
    failures.push("baseline and candidate trialId sets do not match");
  }

  const allReports = [...(baselineReports || []), ...(candidateReports || [])];
  const environmentKeys = ["nodeVersion", "platform", "architecture", "browserVersion", "dependencyLockSha256"];
  const environmentKeysEqual = report => JSON.stringify(
    Object.fromEntries(environmentKeys.map(key => [key, report?.environment?.[key] ?? null]))
  );
  if (allReports.some(report => environmentKeysEqual(report) !== environmentKeysEqual(allReports[0]))) {
    failures.push("baseline and candidate runs must use the same Node, OS, browser version, and dependency-lock SHA-256");
  }
  const promptKeys = allReports.map(promptSetKey);
  if (promptKeys.some(key => !key || key !== promptKeys[0])) {
    failures.push("baseline and candidate reports do not use the exact same prompt set");
  }
  const observationWindows = allReports.map(report => report?.observationWindowMs);
  if (observationWindows.some(value => value !== observationWindows[0])) {
    failures.push("baseline and candidate reports do not use identical observation windows");
  }
  if (failures.length > 0) {
    return {
      schema: "logic-octopus.cognitive-capability-comparison",
      schemaVersion: 1,
      status: "FAIL",
      failures,
      baselineSampleCount: baselineCount,
      candidateSampleCount: candidateCount,
      expectedBaselineSha,
      expectedCandidateSha,
    };
  }
  if (observerCaptureIssues.length > 0 || observerHarnessIssues.length > 0) {
    return {
      schema: "logic-octopus.cognitive-capability-comparison",
      schemaVersion: 1,
      status: "INCONCLUSIVE",
      reason: "At least one trial has incomplete observer capture or was produced by a different/unidentified observer harness; the product outcome cannot be classified from mixed or incomplete measurement.",
      baselineSampleCount: baselineCount,
      candidateSampleCount: candidateCount,
      expectedBaselineSha,
      expectedCandidateSha,
      observerCapture: {
        complete: observerCaptureIssues.length === 0,
        policy: "Every observer stream must expose valid counts and zero dropped events. Positive drops or missing/malformed counters invalidate the observation, not the product.",
        issues: observerCaptureIssues,
      },
      observerHarness: {
        complete: observerHarnessIssues.length === 0,
        expectedSha: expectedObserverHarnessSha ?? null,
        policy: "Every baseline and candidate report must identify the same exact, pinned 40-character observer-harness commit.",
        issues: observerHarnessIssues,
      },
    };
  }

  const orderedBaselineReports = baselineTrialIds.map(trialId => baselineByTrial.get(trialId));
  const orderedCandidateReports = baselineTrialIds.map(trialId => candidateByTrial.get(trialId));
  const baselineProfiles = orderedBaselineReports.map(buildCognitiveCapabilityProfile);
  const candidateProfiles = orderedCandidateReports.map(buildCognitiveCapabilityProfile);
  const activityTail = profile => ({
    trialId: profile.runtime.trialId,
    goalAdmissionAttempts: profile.selector.goalAdmissionAttempts,
    admittedGoalCount: profile.selector.admittedGoalCount,
    gapScanCount: profile.selector.gapScanCount,
    gapGoalAdmissions: profile.selector.gapGoalAdmissions,
    currentGoalSelectionCount: profile.selector.currentGoalSelectionCount,
    meanGoalCountAtSelection: profile.selector.meanGoalCountAtSelection,
    maxGoalCountAtSelection: profile.selector.maxGoalCountAtSelection,
    actionStreamOutcomeCount: profile.actions.outcomeCount,
    actionStreamExecutedCount: profile.actions.executedCount,
  });
  const comparisonMetrics = METRIC_SPECS.map(spec => {
    const baselineValues = orderedBaselineReports.map(report => getMetric(buildCognitiveCapabilityProfile(report), spec.key));
    const candidateValues = orderedCandidateReports.map(report => getMetric(buildCognitiveCapabilityProfile(report), spec.key));
    return summarizeMetric(spec, baselineValues, candidateValues);
  });
  const regressions = comparisonMetrics.filter(metric => metric.status === "REGRESSION");
  const inconclusiveMetrics = comparisonMetrics.filter(metric => metric.status === "INCONCLUSIVE");
  const measured = comparisonMetrics.filter(metric => metric.status !== "NOT_MEASURED");
  const measuredSelectorMetrics = comparisonMetrics.filter(metric =>
    ["selection", "task relevance"].includes(metric.dimension) &&
    metric.status !== "NOT_MEASURED"
  );
  const status = regressions.length > 0
    ? "FAIL"
    : measuredSelectorMetrics.length === 0 || inconclusiveMetrics.length > 0
      ? "INCONCLUSIVE"
      : "PASS";

  return {
    schema: "logic-octopus.cognitive-capability-comparison",
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    status,
    observerHarness: {
      sha: expectedObserverHarnessSha,
      complete: true,
    },
    baseline: {
      sourceSha: expectedBaselineSha,
      sampleCount: baselineCount,
      trialIds: baselineTrialIds,
      profiles: baselineProfiles,
    },
    candidate: {
      sourceSha: expectedCandidateSha,
      sampleCount: candidateCount,
      trialIds: candidateTrialIds,
      profiles: candidateProfiles,
    },
    pairedMetrics: comparisonMetrics,
    activityTails: {
      baseline: baselineProfiles.map(activityTail),
      candidate: candidateProfiles.map(activityTail),
    },
    observerCapture: {
      complete: true,
      droppedEventCount: 0,
      policy: "All seven cognitive-policy observer streams were captured without loss for every trial.",
    },
    evidenceCoverage: {
      measuredMetricCount: measured.length,
      notMeasuredMetricCount: comparisonMetrics.length - measured.length,
      measuredSelectorOrRelevanceMetricCount: measuredSelectorMetrics.length,
      inconclusiveMetricCount: inconclusiveMetrics.length,
      inconclusiveMetricKeys: inconclusiveMetrics.map(metric => metric.key),
      minimumCognitiveCoverageSatisfied: measuredSelectorMetrics.length > 0,
    },
    materialRegressionCount: regressions.length,
    materialRegressions: regressions.map(metric => ({
      key: metric.key,
      label: metric.label,
      candidateEffectInPreferredDirection: metric.candidateEffectInPreferredDirection,
      confidenceInterval95: metric.confidenceInterval95,
      baselineAANoiseEnvelope95: metric.baselineAANoiseEnvelope95,
    })),
    interpretation: {
      passMeaning: "All hard invariants passed and no measured capability metric showed a regression beyond the repeated-baseline A/A noise envelope at the stated confidence interval.",
      notAClaim: "This profile does not measure general intelligence or prove a cognitive improvement. It reports observable contracts and descriptive proxies separately.",
      proxyWarning: "Selector metrics are proxies and require interpretation alongside actual task outcomes. Thought-chain counts, goal counts, action counts, graph growth, coherence and activity are not treated as intelligence scores.",
      samplePolicy: "At least three repeated runs per arm, identical prompts and observation windows, exact source SHAs, and repeated baseline runs are required. A confidence interval that still permits degradation beyond the baseline A/A noise boundary is INCONCLUSIVE, not PASS; gather more matched trials.",
      missingDataPolicy: "Missing/non-finite metric values are reported as NOT_MEASURED; they are never coerced to zero.",
    },
  };
}

export const COGNITIVE_CAPABILITY_PROFILE_CONTRACT = Object.freeze({
  minimumObservationMs: MIN_OBSERVATION_MS,
  minimumMatchedTrials: MIN_MATCHED_TRIALS,
  criticalQualityChecks: CRITICAL_QUALITY_CHECKS,
  narrativeSkipQualityChecks: NARRATIVE_SKIP_QUALITY_CHECKS,
  legacyNarrativeQaQualityChecks: LEGACY_NARRATIVE_QA_QUALITY_CHECKS,
  reflectionGateQualityChecks: REFLECTION_GATE_QUALITY_CHECKS,
  requiredOverflowCounters: REQUIRED_OVERFLOW_COUNTERS,
  metricSpecs: METRIC_SPECS,
});
