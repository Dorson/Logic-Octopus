import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  buildCognitiveCapabilityProfile,
  compareCognitiveCapabilityRuns,
  COGNITIVE_CAPABILITY_PROFILE_CONTRACT,
} from "./cognitive_capability_profile.mjs";

const TEST_OBSERVER_HARNESS_SHA = "e".repeat(40);

const PROMPTS = [
  { id: "assert-measurement", prompt: "The obsidian anemometer measures airflow in knots.", kind: "assertion" },
  { id: "initial-value-recall", prompt: "What does obsidian anemometer measure?", kind: "question" },
  { id: "possessive-follow-up", prompt: "It also records humidity in percent.", kind: "assertion" },
  { id: "possessive-fact-recall", prompt: "What does it record?", kind: "question" },
  { id: "correction", prompt: "Correction: it measures airflow in meters per second.", kind: "correction" },
  { id: "negative-assertion", prompt: "It does not transmit telemetry in bauds.", kind: "denial" },
  { id: "retraction", prompt: "Retract: it records humidity in percent.", kind: "retraction" },
  { id: "corrected-value-query", prompt: "What does obsidian anemometer measure?", kind: "question" },
  { id: "pronoun-locator-query", prompt: "Where does it measure airflow?", kind: "question" },
  { id: "negative-polarity-query", prompt: "Does it transmit telemetry?", kind: "question" },
  { id: "inverse-subject-query", prompt: "What measures airflow?", kind: "question" },
  { id: "retracted-fact-query", prompt: "What does obsidian anemometer record?", kind: "question" },
  { id: "unknown-claim-query", prompt: "Does the obsidian anemometer contain a quantum compass?", kind: "unknown-question" },
];

function makeReport({
  sourceSha,
  trialId,
  selectedBestScoringCandidateRate = 0.8,
  selectionMeanScoreRank = 1.8,
  meanAdmittedGoalContextSimilarity = 0.72,
  bootTimeMs = 800,
  qualityOverrides = {},
  qualityChecksOmit = [],
  overflowOverrides = {},
  qaAssessments = [],
  observationWindowMs = 300_000,
  promptSet = PROMPTS,
  promotionEligible = true,
  observerCaptureDroppedEvents = 0,
  droppedEventsByStream = {},
  hookAvailability = {
    cognition: true,
    evaluatePolicy: true,
    executeCognitiveTask: true,
    identifyLogicalGaps: true,
    generateHypothesis: true,
    goalManager: true,
    goalAdd: true,
    currentGoal: true,
    actionStream: true,
  },
  observerHarnessSha = TEST_OBSERVER_HARNESS_SHA,
  expectedNarrativeQASkip = true,
  expectedReflectionGate = true,
} = {}) {
  const requiredChecks = [
    ...COGNITIVE_CAPABILITY_PROFILE_CONTRACT.criticalQualityChecks,
    ...(expectedNarrativeQASkip
      ? COGNITIVE_CAPABILITY_PROFILE_CONTRACT.narrativeSkipQualityChecks
      : COGNITIVE_CAPABILITY_PROFILE_CONTRACT.legacyNarrativeQaQualityChecks),
    ...(expectedReflectionGate
      ? COGNITIVE_CAPABILITY_PROFILE_CONTRACT.reflectionGateQualityChecks
      : []),
  ];
  const qualityChecks = Object.fromEntries([...new Set(requiredChecks)].map(name => [name, true]));
  Object.assign(qualityChecks, qualityOverrides);
  for (const name of qualityChecksOmit) delete qualityChecks[name];

  const telemetry = {
    thoughtChainCount: 6,
    qaCandidateDispositionCount: 6,
    qaAssessmentCount: qaAssessments.length,
    qaSkippedSummaryCount: 6 - qaAssessments.length,
    qaAssessments,
    qaSkippedSummaries: Array.from(
      { length: 6 - qaAssessments.length },
      (_, index) => ({ status: "SKIPPED_NON_PROPOSITIONAL_SUMMARY", index }),
    ),
    sysLogEventCount: 48,
    initialGraphNodeCount: 100,
    overflow: {
      sysLog: 0,
      dialogue: 0,
      metrics: 0,
      actionCounters: 0,
      qaAssessments: 0,
      qaSkippedSummaries: 0,
      ...overflowOverrides,
    },
    cognitivePolicySummary: {
      selectedBestScoringCandidateRate,
      selectionMeanScoreRank,
      meanAdmittedGoalContextSimilarity,
      lowResonanceAdmissions: 0,
      lowCuriosityGapScans: 0,
      policyEvaluationCount: 10,
      goalAdmissionAttempts: 4,
      admittedGoalCount: 3,
      rejectedGoalCount: 1,
      actionStreamOutcomeCount: 2,
      actionStreamExecutedCount: 2,
      gapScanCount: 2,
      gapGoalAdmissions: 1,
      currentGoalSelectionCount: 4,
      meanGoalCountAtSelection: 1.75,
      maxGoalCountAtSelection: 3,
      droppedEvents: observerCaptureDroppedEvents,
      observerCaptureDroppedEvents,
      hookAvailability,
      droppedEventsByStream: {
        policyEvaluations: 0,
        selectedTasks: 0,
        gapScans: 0,
        hypothesisGenerations: 0,
        goalAdmissions: 0,
        currentGoalSelections: 0,
        actionStreamOutcomes: 0,
        ...droppedEventsByStream,
      },
    },
  };

  const dialogueTurns = promptSet.map(turn => ({
    id: turn.id,
    prompt: turn.prompt,
    received: true,
    replyCount: 1,
    replyText: "Synthetic grounded reply",
  }));

  const qualityPassCount = Object.values(qualityChecks).filter(Boolean).length;
  return {
    sourceSha,
    trialId,
    observerHarnessSha,
    generatedAt: "2026-12-21T00:00:00.000Z",
    observationWindowMs,
    promptsSubmitted: promptSet.length,
    promptSetVersion: "logic-octopus-dialogue-qna-v1",
    promptSetSha256: "54b4fa3ec0e43f8869f737197fd9223b835de52171d5501909aa91856a137948",
    promptSet,
    dialogueTurns,
    qualityChecks,
    qualityPassCount,
    qualityCheckCount: Object.keys(qualityChecks).length,
    promotionEligible,
    expectedNarrativeQASkip,
    expectedReflectionGate,
    bootPromiseState: "settled",
    environment: {
      nodeVersion: "v22.0.0",
      platform: "linux",
      architecture: "x64",
      browserVersion: "Chromium 131.0.0",
      dependencyLockSha256: "lock-sha-256",
    },
    bootTimeMs,
    browser: {
      pageErrors: [],
      consoleErrors: [],
      requestFailures: [],
      badResponses: [],
    },
    telemetry,
    finalState: {
      graphNodeCount: 125,
      activeGoals: [{ description: "Synthetic goal" }],
      actionCounters: {
        autoActCount: 4,
        actionStreamTotalActionsExecuted: 2,
      },
      memoryAnswers: [{
        question: "What does the synthetic gauge measure?",
        answer: {
          source: "structured-memory",
          object: "pressure",
          measurementUnit: "kPa",
          physicalLocation: "engine room",
          polarity: "positive",
          text: "The synthetic gauge measures pressure.",
        },
      }],
    },
  };
}

function arms({
  baselineMetric = [0.8, 0.81, 0.79],
  candidateMetric = [0.8, 0.81, 0.79],
  baselineBoot = [800, 810, 790],
  candidateBoot = [800, 810, 790],
  candidateOverride = {},
} = {}) {
  return {
    baselineReports: baselineMetric.map((value, index) => makeReport({
      sourceSha: "base-sha",
      trialId: "trial-" + (index + 1),
      selectedBestScoringCandidateRate: value,
      bootTimeMs: baselineBoot[index],
    })),
    candidateReports: candidateMetric.map((value, index) => makeReport({
      sourceSha: "candidate-sha",
      trialId: "trial-" + (index + 1),
      selectedBestScoringCandidateRate: value,
      bootTimeMs: candidateBoot[index],
      ...candidateOverride,
    })),
  };
}

function compare(input) {
  return compareCognitiveCapabilityRuns({
    ...input,
    expectedBaselineSha: "base-sha",
    expectedCandidateSha: "candidate-sha",
    expectedObserverHarnessSha: TEST_OBSERVER_HARNESS_SHA,
  });
}

test("three matched, clean A/A and A/B report pairs pass without inventing a composite intelligence score", () => {
  const result = compare(arms());
  assert.equal(result.status, "PASS");
  assert.equal(result.baseline.sampleCount, 3);
  assert.equal(result.candidate.sampleCount, 3);
  assert.equal(result.observerCapture.complete, true);
  assert.equal(result.observerCapture.droppedEventCount, 0);
  assert.equal(result.observerHarness.sha, TEST_OBSERVER_HARNESS_SHA);
  assert.equal(result.observerHarness.complete, true);
  assert.equal(result.activityTails.candidate.length, 3);
  assert.equal(result.activityTails.candidate[0].goalAdmissionAttempts, 4);
  assert.equal(result.activityTails.candidate[0].gapScanCount, 2);
  assert.equal(result.activityTails.candidate[0].gapGoalAdmissions, 1);
  assert.equal(result.activityTails.candidate[0].currentGoalSelectionCount, 4);
  assert.equal(result.activityTails.candidate[0].maxGoalCountAtSelection, 3);
  assert.equal(result.activityTails.candidate[0].actionStreamExecutedCount, 2);
  assert.equal(result.pairedMetrics.length, COGNITIVE_CAPABILITY_PROFILE_CONTRACT.metricSpecs.length);
  assert.ok(result.pairedMetrics.every(metric =>
    ["NO_CLEAR_CHANGE", "NOT_MEASURED"].includes(metric.status)
  ));
  assert.equal(Object.hasOwn(result, "intelligenceScore"), false);
  assert.equal(Object.hasOwn(result, "compositeScore"), false);
  assert.match(result.interpretation.notAClaim, /does not measure general intelligence/i);
});

test("paired deltas are matched by trialId even when report arrays arrive in different orders", () => {
  const input = arms({
    baselineMetric: [0.6, 0.8, 1.0],
    candidateMetric: [0.65, 0.85, 1.05],
  });
  input.candidateReports.reverse();
  const result = compare(input);
  const metric = result.pairedMetrics.find(item =>
    item.key === "selector.selectedBestScoringCandidateRate"
  );
  assert.equal(result.status, "PASS");
  assert.ok(metric.pairedDifferencesInPreferredDirection.every(value =>
    Math.abs(value - 0.05) < 1e-10
  ));
  assert.deepEqual(result.baseline.trialIds, result.candidate.trialIds);
});

test("uncertain intervals that still permit material degradation are inconclusive, not passing", () => {
  const result = compare(arms({
    baselineMetric: [0.8, 0.81, 0.79],
    candidateMetric: [0.7, 0.8, 0.9],
  }));
  const metric = result.pairedMetrics.find(item =>
    item.key === "selector.selectedBestScoringCandidateRate"
  );
  assert.equal(metric.status, "INCONCLUSIVE");
  assert.ok(metric.confidenceInterval95.lower < -metric.baselineAANoiseEnvelope95);
  assert.ok(metric.confidenceInterval95.upper >= -metric.baselineAANoiseEnvelope95);
  assert.equal(result.status, "INCONCLUSIVE");
  assert.deepEqual(result.evidenceCoverage.inconclusiveMetricKeys, [
    "selector.selectedBestScoringCandidateRate",
  ]);
});

test("a wide interval may pass only when its lower bound rules out regression beyond A/A noise", () => {
  const result = compare(arms({
    baselineMetric: [0.8, 0.81, 0.79],
    candidateMetric: [0.82, 0.85, 0.85],
  }));
  const metric = result.pairedMetrics.find(item =>
    item.key === "selector.selectedBestScoringCandidateRate"
  );
  assert.equal(metric.status, "NO_MATERIAL_REGRESSION");
  assert.ok(metric.confidenceInterval95.lower >= -metric.baselineAANoiseEnvelope95);
  assert.ok(metric.confidenceInterval95.upper > metric.baselineAANoiseEnvelope95);
  assert.equal(result.status, "PASS");
});

test("a material selector-proxy regression beyond baseline A/A noise fails the comparison", () => {
  const result = compare(arms({
    baselineMetric: [0.90, 0.91, 0.89],
    candidateMetric: [0.45, 0.46, 0.44],
  }));
  assert.equal(result.status, "FAIL");
  const selectorRate = result.pairedMetrics.find(metric =>
    metric.key === "selector.selectedBestScoringCandidateRate"
  );
  assert.equal(selectorRate.status, "REGRESSION");
  assert.ok(selectorRate.confidenceInterval95.upper < -selectorRate.baselineAANoiseEnvelope95);
  assert.equal(result.materialRegressionCount, 1);
});

test("mode-specific narrative QA and reflection checks are required", () => {
  const missingNarrativeSkip = arms();
  missingNarrativeSkip.candidateReports[0] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-1",
    qualityChecksOmit: ["narrativeSummariesAreSkippedSeparately"],
  });
  const narrativeResult = compare(missingNarrativeSkip);
  assert.equal(narrativeResult.status, "FAIL");
  assert.ok(narrativeResult.failures.some(message =>
    /missing required checks.*narrativeSummariesAreSkippedSeparately/i.test(message)
  ));

  const missingReflectionGate = arms();
  missingReflectionGate.candidateReports[0] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-1",
    qualityChecksOmit: ["rejectedReflectionsDoNotShiftWorkingMemory"],
  });
  const reflectionResult = compare(missingReflectionGate);
  assert.equal(reflectionResult.status, "FAIL");
  assert.ok(reflectionResult.failures.some(message =>
    /missing required checks.*rejectedReflectionsDoNotShiftWorkingMemory/i.test(message)
  ));
});

test("legacy-mode baseline reports require legacy QA checks while candidate reports require skip and reflection-gate checks", () => {
  const input = arms();
  input.baselineReports = input.baselineReports.map((report, index) => makeReport({
    sourceSha: "base-sha",
    trialId: "trial-" + (index + 1),
    selectedBestScoringCandidateRate: [0.8, 0.81, 0.79][index],
    bootTimeMs: [800, 810, 790][index],
    expectedNarrativeQASkip: false,
    expectedReflectionGate: false,
  }));
  const result = compare(input);
  assert.equal(result.status, "PASS");
  assert.equal(result.baseline.profiles[0].runtime.sourceSha, "base-sha");
  assert.equal(result.candidate.profiles[0].runtime.sourceSha, "candidate-sha");
});

test("a rejected or timed-out application boot promise invalidates its timing sample", () => {
  for (const bootPromiseState of ["rejected", "timed-out"]) {
    const input = arms();
    input.candidateReports[0].bootPromiseState = bootPromiseState;
    const result = compare(input);

    assert.equal(result.status, "FAIL");
    assert.ok(result.failures.some(message =>
      /candidate trial \d+ application boot promise did not settle cleanly/i.test(message)
    ));
  }
});

test("critical Q&A quality-check regression is a hard failure", () => {
  const input = arms();
  input.candidateReports[1] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-2",
    qualityOverrides: { correctionUsesNewUnit: false },
  });
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /failed quality checks.*correctionUsesNewUnit/i.test(message)));
});

test("verified output without independent evidence is a hard epistemic failure", () => {
  const input = arms();
  input.candidateReports[0] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-1",
    qaAssessments: [{ verified: true, independentEvidence: false }],
  });
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /verified claims without independent evidence/i.test(message)));
});

test("missing browser diagnostics are not treated as zero browser errors", () => {
  const input = arms();
  delete input.candidateReports[0].browser.requestFailures;
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /missing browser diagnostic arrays: requestFailures/i.test(message)));
});

test("missing overflow counter or inconsistent QA assessment arrays are hard failures", () => {
  const missingOverflow = arms();
  delete missingOverflow.candidateReports[0].telemetry.overflow.qaSkippedSummaries;
  const overflowResult = compare(missingOverflow);
  assert.equal(overflowResult.status, "FAIL");
  assert.ok(overflowResult.failures.some(message =>
    /missing or malformed telemetry overflow counters/i.test(message)
  ));

  const inconsistentQa = arms();
  inconsistentQa.candidateReports[0].telemetry.qaAssessmentCount = 1;
  const qaResult = compare(inconsistentQa);
  assert.equal(qaResult.status, "FAIL");
  assert.ok(qaResult.failures.some(message =>
    /QA assessment array\/count is missing or inconsistent/i.test(message)
  ));
});

test("telemetry overflow blocks a candidate instead of being averaged away", () => {
  const input = arms();
  input.candidateReports[2] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-3",
    overflowOverrides: { sysLog: 1 },
  });
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /telemetry overflow/i.test(message)));
});

test("different prompts or mismatched trial identities fail exact-workload validation", () => {
  const promptMismatch = arms();
  promptMismatch.candidateReports[1] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-2",
    promptSet: PROMPTS.map((turn, index) =>
      index === 4 ? { ...turn, prompt: "Changed prompt" } : turn
    ),
  });
  assert.equal(compare(promptMismatch).status, "FAIL");

  const trialMismatch = arms();
  trialMismatch.candidateReports[1] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "different-trial",
  });
  assert.equal(compare(trialMismatch).status, "FAIL");
});

test("different browser/runtime or dependency-lock environments fail parity validation", () => {
  const input = arms();
  input.candidateReports[0].environment.dependencyLockSha256 = "different-lock";
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /same Node, OS, browser version, and dependency-lock SHA-256/i.test(message)));
});


test("observation windows longer than five minutes are allowed when matched across arms", () => {
  const input = arms();
  for (const report of [...input.baselineReports, ...input.candidateReports]) {
    report.observationWindowMs = 360_000;
  }
  const result = compareCognitiveCapabilityRuns({
    ...input,
    expectedBaselineSha: "base-sha",
    expectedCandidateSha: "candidate-sha",
    expectedObserverHarnessSha: TEST_OBSERVER_HARNESS_SHA,
    minimumObservationMs: 300_000,
  });
  assert.equal(result.status, "PASS");
});

test("exact checkout SHA mismatch fails rather than trusting a supplied label", () => {
  const input = arms();
  input.candidateReports[0] = makeReport({
    sourceSha: "wrong-candidate-sha",
    trialId: "trial-1",
  });
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /sourceSha does not match/i.test(message)));
});

test("one matched pair remains inconclusive because stochastic A/A variation is not estimated", () => {
  const input = arms();
  const result = compareCognitiveCapabilityRuns({
    baselineReports: input.baselineReports.slice(0, 1),
    candidateReports: input.candidateReports.slice(0, 1),
    expectedBaselineSha: "base-sha",
    expectedCandidateSha: "candidate-sha",
    expectedObserverHarnessSha: TEST_OBSERVER_HARNESS_SHA,
  });
  assert.equal(result.status, "INCONCLUSIVE");
  assert.equal(result.requiredSampleCount, 3);
});

test("missing metric data remains NOT_MEASURED and is never coerced to zero", () => {
  const input = arms();
  input.candidateReports[1].telemetry.cognitivePolicySummary.selectedBestScoringCandidateRate = null;
  const result = compare(input);
  const metric = result.pairedMetrics.find(item =>
    item.key === "selector.selectedBestScoringCandidateRate"
  );
  assert.equal(metric.status, "NOT_MEASURED");
  assert.equal(metric.candidateMean, undefined);
});

test("profile is inconclusive when selector/relevance metrics are unavailable in every report", () => {
  const input = arms();
  for (const report of [...input.baselineReports, ...input.candidateReports]) {
    report.telemetry.cognitivePolicySummary.selectedBestScoringCandidateRate = null;
    report.telemetry.cognitivePolicySummary.selectionMeanScoreRank = null;
    report.telemetry.cognitivePolicySummary.meanAdmittedGoalContextSimilarity = null;
  }
  const result = compare(input);
  assert.equal(result.status, "INCONCLUSIVE");
  assert.equal(result.evidenceCoverage.measuredSelectorOrRelevanceMetricCount, 0);
  assert.equal(result.evidenceCoverage.minimumCognitiveCoverageSatisfied, false);
});

test("observer capture drops make the comparison inconclusive rather than a product failure", () => {
  const input = arms();
  input.candidateReports[0] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-1",
    observerCaptureDroppedEvents: 1_964,
    droppedEventsByStream: { currentGoalSelections: 1_964 },
    promotionEligible: false,
  });
  const result = compare(input);

  assert.equal(result.status, "INCONCLUSIVE");
  assert.equal(result.failures, undefined);
  assert.equal(result.observerCapture.complete, false);
  assert.ok(result.observerCapture.issues.some(issue =>
    issue.reason === "positive_observer_capture_drops" &&
    issue.droppedEvents === 1_964 &&
    issue.droppedEventsByStream.currentGoalSelections === 1_964
  ));
});

test("missing, malformed or internally inconsistent observer capture metadata is inconclusive", () => {
  const missing = arms();
  delete missing.candidateReports[0].telemetry.cognitivePolicySummary.observerCaptureDroppedEvents;
  const missingResult = compare(missing);
  assert.equal(missingResult.status, "INCONCLUSIVE");
  assert.ok(missingResult.observerCapture.issues.some(issue =>
    issue.reason === "missing_or_malformed_observer_capture_count"
  ));

  const malformed = arms();
  malformed.candidateReports[0].telemetry.cognitivePolicySummary.observerCaptureDroppedEvents = -1;
  const malformedResult = compare(malformed);
  assert.equal(malformedResult.status, "INCONCLUSIVE");
  assert.ok(malformedResult.observerCapture.issues.some(issue =>
    issue.reason === "missing_or_malformed_observer_capture_count"
  ));

  const inconsistent = arms();
  inconsistent.candidateReports[0].telemetry.cognitivePolicySummary.droppedEventsByStream.currentGoalSelections = 1;
  const inconsistentResult = compare(inconsistent);
  assert.equal(inconsistentResult.status, "INCONCLUSIVE");
  assert.ok(inconsistentResult.observerCapture.issues.some(issue =>
    issue.reason === "observer_capture_stream_count_mismatch"
  ));
});

test("independent browser and application telemetry failures remain hard failures even when observer capture is incomplete", () => {
  const input = arms();
  input.candidateReports[0] = makeReport({
    sourceSha: "candidate-sha",
    trialId: "trial-1",
    observerCaptureDroppedEvents: 1,
    droppedEventsByStream: { currentGoalSelections: 1 },
    promotionEligible: false,
  });
  input.candidateReports[0].browser.pageErrors.push("independent product page error");
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message => /contains browser, console, request, or HTTP errors/i.test(message)));
});

test("missing or unavailable observer hooks make the comparison inconclusive", () => {
  const missing = arms();
  delete missing.candidateReports[0].telemetry.cognitivePolicySummary.hookAvailability;
  const missingResult = compare(missing);
  assert.equal(missingResult.status, "INCONCLUSIVE");
  assert.ok(missingResult.observerCapture.issues.some(issue =>
    issue.reason === "missing_or_malformed_observer_hook_availability"
  ));

  const unavailable = arms();
  unavailable.candidateReports[1].telemetry.cognitivePolicySummary.hookAvailability.generateHypothesis = false;
  const unavailableResult = compare(unavailable);
  assert.equal(unavailableResult.status, "INCONCLUSIVE");
  assert.ok(unavailableResult.observerCapture.issues.some(issue =>
    issue.reason === "required_observer_hook_unavailable" &&
    issue.unavailableHooks.includes("generateHypothesis")
  ));
});

test("missing or mismatched observer-harness identity is inconclusive, never a product failure", () => {
  const missing = arms();
  missing.candidateReports[0].observerHarnessSha = null;
  const missingResult = compare(missing);
  assert.equal(missingResult.status, "INCONCLUSIVE");
  assert.ok(missingResult.observerHarness.issues.some(issue =>
    issue.reason === "observer_harness_sha_missing_or_mismatched" &&
    issue.actualSha === null
  ));

  const mismatched = arms();
  mismatched.baselineReports[1].observerHarnessSha = "f".repeat(40);
  const mismatchResult = compare(mismatched);
  assert.equal(mismatchResult.status, "INCONCLUSIVE");
  assert.ok(mismatchResult.observerHarness.issues.some(issue =>
    issue.reason === "observer_harness_sha_missing_or_mismatched" &&
    issue.expectedSha === TEST_OBSERVER_HARNESS_SHA &&
    issue.actualSha === "f".repeat(40)
  ));

  const missingExpected = compareCognitiveCapabilityRuns({
    ...arms(),
    expectedBaselineSha: "base-sha",
    expectedCandidateSha: "candidate-sha",
    expectedObserverHarnessSha: undefined,
  });
  assert.equal(missingExpected.status, "INCONCLUSIVE");
  assert.ok(missingExpected.observerHarness.issues.some(issue =>
    issue.reason === "expected_observer_harness_sha_missing_or_malformed"
  ));
});

test("profile separates observable capability dimensions and labels selector values as proxies", () => {
  const report = makeReport({
    sourceSha: "base-sha",
    trialId: "profile",
  });
  const profile = buildCognitiveCapabilityProfile(report);
  assert.equal(profile.task.replyRate, 1);
  assert.equal(profile.memory.correctionUsesNewUnit, true);
  assert.equal(profile.memory.retractedFactNotReasserted, true);
  assert.equal(profile.epistemic.verifiedWithoutIndependentEvidence, 0);
  assert.equal(profile.selector.selectedBestScoringCandidateRate, 0.8);
  assert.equal(profile.selector.gapScanCount, 2);
  assert.equal(profile.selector.gapGoalAdmissions, 1);
  assert.equal(profile.selector.currentGoalSelectionCount, 4);
  assert.equal(profile.selector.meanGoalCountAtSelection, 1.75);
  assert.equal(profile.selector.maxGoalCountAtSelection, 3);
  assert.equal(profile.runtime.observerHarnessSha, TEST_OBSERVER_HARNESS_SHA);
  assert.equal(profile.cognitiveFlow.observerCaptureDroppedEvents, 0);
  assert.deepEqual(profile.cognitiveFlow.observerCaptureDroppedEventsByStream, {
    policyEvaluations: 0,
    selectedTasks: 0,
    gapScans: 0,
    hypothesisGenerations: 0,
    goalAdmissions: 0,
    currentGoalSelections: 0,
    actionStreamOutcomes: 0,
  });
  assert.equal(profile.actions.executedCount, 2);
  assert.equal(profile.runtime.graphNodeGrowth, 25);
  assert.equal(Object.hasOwn(profile, "intelligenceScore"), false);
});

test("live Dialogue report and existing reflection A/B workflow record exact source SHA and trial identity", async () => {
  const [runner, comparator, workflow, profile, profileWorkflow] = await Promise.all([
    readFile(new URL("./live_cognitive_output_test.mjs", import.meta.url), "utf8"),
    readFile(new URL("./compare_reflection_gate_ab.mjs", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/episodic-archive-durability.yml", import.meta.url), "utf8"),
    readFile(new URL("./cognitive_capability_profile.mjs", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/cognitive-capability-profile.yml", import.meta.url), "utf8"),
  ]);
  assert.match(runner, /sourceSha:\s*process\.env\.COGNITIVE_SOURCE_SHA/);
  assert.match(runner, /trialId:\s*process\.env\.COGNITIVE_TRIAL_ID/);
  assert.match(runner, /PROMPT_SET_VERSION/);
  assert.match(runner, /EXPECTED_PROMPT_SET_SHA256/);
  assert.match(runner, /promptSetSha256/);
  assert.match(runner, /promptSetVersion: PROMPT_SET_VERSION/);
  assert.match(profile, /CANONICAL_PROMPT_SET_VERSION/);
  assert.match(profile, /CANONICAL_PROMPT_SET_SHA256/);
  assert.match(runner, /browserVersion:\s*browser\.version\(\)/);
  assert.match(runner, /COGNITIVE_DEPENDENCY_LOCK_SHA256/);
  assert.match(runner, /observerCaptureDroppedEvents:\s*capture\.cognitivePolicy\.droppedEvents/);
  assert.match(runner, /observerHarnessSha:\s*process\.env\.COGNITIVE_OBSERVER_HARNESS_SHA/);
  assert.match(runner, /droppedEventsByStream/);
  assert.match(runner, /capture\.cognitivePolicy\.droppedEvents === 0/);
  assert.match(profile, /positive_observer_capture_drops/);
  assert.match(profile, /status: "INCONCLUSIVE"/);
  assert.match(profile, /observerCaptureDroppedEvents/);
  assert.match(profile, /observerHarnessIssue\(report, expectedObserverHarnessSha\)/);
  assert.match(profile, /observerHarnessSha: report\?\.observerHarnessSha/);
  assert.match(profile, /required_observer_hook_unavailable/);
  assert.match(profile, /REQUIRED_OBSERVER_HOOKS/);
  assert.match(profile, /maxGoalCountAtSelection/);
  assert.match(profile, /currentGoalSelectionCount/);
  assert.match(profile, /expectedObserverHarnessSha/);
  assert.match(profileWorkflow, /observer_harness_sha:/);
  assert.match(profileWorkflow, /ref: \$\{\{ inputs\.observer_harness_sha \}\}/);
  assert.match(profileWorkflow, /Checkout exact cognitive observer harness/);
  assert.match(profileWorkflow, /observer-harness\/experiments\/\$FILE/);
  assert.match(profileWorkflow, /candidate\/experiments\/\$FILE/);
  assert.match(profileWorkflow, /OBSERVER_HARNESS_SHA: \$\{\{ env\.OBSERVER_HARNESS_SHA \}\}/);
  assert.match(comparator, /baseline\.sourceSha/);
  assert.match(comparator, /candidate\.sourceSha/);
  assert.match(comparator, /assert\.notEqual\(baseline\.sourceSha, candidate\.sourceSha/);
  assert.match(comparator, /baseline\.trialId/);
  assert.match(comparator, /candidate\.trialId/);
  assert.match(comparator, /comparableEnvironment/);
  assert.match(workflow, /if: github\.event_name == 'pull_request'/);
  assert.match(workflow, /if: always\(\) && github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /COGNITIVE_SOURCE_SHA:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  assert.match(workflow, /COGNITIVE_OBSERVER_HARNESS_SHA:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  // Six bindings belong to the existing selector/reflection/action-grounding jobs;
  // the context-baseline timing job adds four exact observer-SHA bindings.
  assert.equal((workflow.match(/COGNITIVE_OBSERVER_HARNESS_SHA:/g) || []).length, 10);
  assert.match(workflow, /COGNITIVE_OBSERVER_HARNESS_SHA:\s*\$\{\{\s*env\.CANDIDATE_SHA\s*\}\}/);
  assert.match(workflow, /COGNITIVE_TRIAL_ID:\s*issue105-selector-aa-01/);
  assert.match(workflow, /Collect two additional exact-SHA selector baseline profiles sequentially/);
  assert.match(workflow, /run: node experiments\/run_selector_baseline_profiles\.mjs/);
  assert.match(workflow, /COGNITIVE_DEPENDENCY_LOCK_SHA256:\s*\$\{\{\s*steps\.repository-lock\.outputs\.sha256\s*\}\}/);
  assert.match(workflow, /COGNITIVE_SOURCE_SHA:\s*\$\{\{\s*env\.BASELINE_SHA\s*\}\}/);
  assert.match(workflow, /COGNITIVE_SOURCE_SHA:\s*\$\{\{\s*env\.CANDIDATE_SHA\s*\}\}/);
  assert.match(workflow, /baseline_sha:/);

  assert.match(workflow, /autonomous-action-grounding-ab:/);
  assert.match(workflow, /Five-minute real-browser baseline run/);
  assert.match(workflow, /Five-minute real-browser candidate run/);
  assert.match(workflow, /compare_autonomous_action_grounding_ab/);
  assert.match(workflow, /context-novelty-prime-timing-ab:/);
  assert.match(workflow, /needs: \\[durable-archive-browser, autonomous-action-grounding-ab\\]/);
  assert.match(workflow, /Five-minute immediate-dialogue context-novelty profile/);
  assert.match(workflow, /Five-minute dialogue-after-context-prime profile/);
  assert.match(workflow, /COGNITIVE_DIALOGUE_START_AFTER_CONTEXT_BASELINE: "false"/);
  assert.match(workflow, /COGNITIVE_DIALOGUE_START_AFTER_CONTEXT_BASELINE: "true"/);
  assert.match(workflow, /compare_context_novelty_prime_timing\\.mjs/);
  assert.match(workflow, /candidate_sha:/);
  assert.match(workflow, /inputs\.baseline_sha/);
  assert.match(workflow, /inputs\.candidate_sha/);
  assert.match(workflow, /COGNITIVE_DEPENDENCY_LOCK_SHA256:\s*\$\{\{\s*steps\.dependency-locks\.outputs\.baseline\s*\}\}/);
  assert.match(workflow, /COGNITIVE_DEPENDENCY_LOCK_SHA256:\s*\$\{\{\s*steps\.dependency-locks\.outputs\.candidate\s*\}\}/);
});


test("manual capability workflow runs six exact five-minute paired trials with balanced preview ports and no ordinary PR trigger", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/cognitive-capability-profile.yml", import.meta.url),
    "utf8",
  );
  assert.match(workflow, /^name: Repeated cognitive capability profile A\/A and A\/B/m);
  assert.match(workflow, /^  workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^  (?:push|pull_request):/m);
  assert.match(workflow, /ref: \$\{\{ inputs\.baseline_sha \}\}/);
  assert.match(workflow, /ref: \$\{\{ inputs\.candidate_sha \}\}/);
  assert.match(workflow, /BASELINE_LOCK.*CANDIDATE_LOCK/);
  assert.equal((workflow.match(/COGNITIVE_OUTPUT_AUDIT_MS: "300000"/g) || []).length, 12);
  assert.equal((workflow.match(/run: node experiments\/live_cognitive_output_test\.mjs/g) || []).length, 12);
  for (let trial = 1; trial <= 6; trial++) {
    assert.match(workflow, new RegExp("COGNITIVE_TRIAL_ID: capability-pair-" + trial));
    assert.match(workflow, new RegExp("baseline-" + trial + "\\.json"));
    assert.match(workflow, new RegExp("candidate-" + trial + "\\.json"));
  }
  assert.match(workflow, /setsid npm run preview --prefix baseline .*--port 4173/);
  assert.match(workflow, /setsid npm run preview --prefix candidate .*--port 4174/);
  assert.match(workflow, /Switch isolated preview ports to counterbalance baseline and candidate/);
  assert.match(workflow, /kill -- "-\$\(cat baseline-preview\.pgid\)"/);
  assert.match(workflow, /kill -- "-\$\(cat candidate-preview\.pgid\)"/);
  assert.match(workflow, /Both preview ports are closed after stopping original server processes/);
  assert.match(workflow, /Original preview process group still serving; refusing to reuse ports/);
  assert.match(workflow, /Preview ports are reversed: candidate on 4173, baseline on 4174/);
  assert.match(workflow, /PAGES_URL: http:\/\/127\.0\.0\.1:4173\//);
  assert.match(workflow, /PAGES_URL: http:\/\/127\.0\.0\.1:4174\//);
  assert.match(workflow, /COGNITIVE_BASELINE_REPORTS:/);
  assert.match(workflow, /COGNITIVE_CANDIDATE_REPORTS:/);
  assert.match(workflow, /node experiments\/compare_cognitive_capability_profile\.mjs/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /Upload all twelve reports, comparison and preview logs/);
});


test("canonical dialogue prompt pack version and SHA are pinned and tampered prompt content fails", () => {
  const input = arms();
  const tampered = input.candidateReports[0];
  tampered.promptSet[0] = {
    ...tampered.promptSet[0],
    prompt: "Replace the canonical regression prompt",
  };
  const result = compare(input);
  assert.equal(result.status, "FAIL");
  assert.ok(result.failures.some(message =>
    /canonical pinned prompt pack version or SHA-256/i.test(message)
  ));
});
