#!/usr/bin/env node
/**
 * Two-run same-main selector A/A report. No treatment is applied.
 * Differences describe run-to-run variation, not causal improvements.
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const mean = values => {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null;
};
const round = value => Number.isFinite(value) ? Number(value.toFixed(4)) : null;
const increment = (counts, key) => {
  const label = typeof key === "string" && key ? key : "(unknown)";
  counts[label] = (counts[label] || 0) + 1;
};

export function summarizeSelectorRun(report) {
  const telemetry = report?.telemetry || {};
  const policy = telemetry.cognitivePolicy || {};
  const decisions = Array.isArray(policy.selectorDecisions) ? policy.selectorDecisions : [];
  const batches = Array.isArray(policy.selectorBatches) ? policy.selectorBatches : [];
  const divergence = Array.isArray(policy.divergenceSignals) ? policy.divergenceSignals : [];
  const selectedProducerCounts = {};
  const selectedSourceCounts = {};
  const candidatePoolProducerCounts = {};
  const selectionReasonCounts = {};
  const goalAlignment = [];
  const compositeScore = [];
  const evidenceGain = [];
  const uncertainty = [];
  const curiosityDrive = [];
  const curiosity = [];
  const boredom = [];
  const activeGoalCounts = [];
  const lowAlignmentSelections = [];
  let provenanceCount = 0;
  let withCandidates = 0;
  let candidateCountCaptured = 0;
  let candidateProvenanceCountCaptured = 0;
  const restorativeYieldDecisionCount = decisions.filter(
    event => event.result?.reason === "RESTORATIVE_QUIESCENCE"
  ).length;
  const decisionsWithoutCandidateBatch = decisions.filter(
    event => event.result?.reason === "RESTORATIVE_QUIESCENCE"
  );
  const decisionsRequiringCandidateBatch = decisions.filter(
    event => event.result?.reason !== "RESTORATIVE_QUIESCENCE"
  );

  for (const event of decisions) {
    const selected = event.selectedCandidate || null;
    increment(selectedProducerCounts, selected?.producer);
    increment(selectedSourceCounts, selected?.source);
    increment(selectionReasonCounts, event.result?.reason);
    if (Number.isFinite(selected?.goalAlignment)) goalAlignment.push(selected.goalAlignment);
    if (Number.isFinite(selected?.compositeScore)) compositeScore.push(selected.compositeScore);
    if (Number.isFinite(selected?.expectedEvidenceGain)) evidenceGain.push(selected.expectedEvidenceGain);
    if (Number.isFinite(selected?.epistemicUncertainty)) uncertainty.push(selected.epistemicUncertainty);
    if (Number.isFinite(selected?.curiosityDrive)) curiosityDrive.push(selected.curiosityDrive);
    if (Number.isFinite(event.curiosity)) curiosity.push(event.curiosity);
    if (Number.isFinite(event.boredom)) boredom.push(event.boredom);
    if (Number.isFinite(event.activeGoalCount)) activeGoalCounts.push(event.activeGoalCount);
    if (event.candidateCount > 0) withCandidates++;
    if (selected?.candidateId && selected?.source && selected?.producer) provenanceCount++;
    if (Number.isFinite(selected?.goalAlignment) && selected.goalAlignment < 0.25) {
      lowAlignmentSelections.push({
        t: event.t,
        seed: selected.seed,
        producer: selected.producer,
        goalAlignment: selected.goalAlignment,
        compositeScore: selected.compositeScore,
        activeGoal: event.activeGoal,
        activeGoalCount: event.activeGoalCount,
      });
    }
  }

  for (const batch of batches) {
    candidateCountCaptured += Number.isSafeInteger(batch.candidateCount) ? batch.candidateCount : 0;
    candidateProvenanceCountCaptured += Number.isSafeInteger(batch.provenanceCount) ? batch.provenanceCount : 0;
    for (const [producer, count] of Object.entries(batch.producerCounts || {})) {
      candidatePoolProducerCounts[producer] = (candidatePoolProducerCounts[producer] || 0) +
        (Number.isSafeInteger(count) ? count : 0);
    }
  }

  const divergenceEventCounts = {};
  for (const event of divergence) increment(divergenceEventCounts, event.eventName);
  const lowResonanceSignals = divergence.filter(event =>
    /low metacognitive resonance|possible hallucination|divergence|context drift/i.test(event.message || "")
  );

  return {
    runLabel: report?.runLabel || null,
    buildSha: report?.buildSha || null,
    observationWindowMs: report?.observationWindowMs ?? null,
    promptsSubmitted: report?.promptsSubmitted ?? null,
    renderedReplies: (report?.dialogueTurns || []).filter(turn => turn.received && turn.replyCount > 0).length,
    qualityPassCount: report?.qualityPassCount ?? null,
    qualityCheckCount: report?.qualityCheckCount ?? null,
    promotionEligible: report?.promotionEligible === true,
    browserErrors: {
      page: report?.browser?.pageErrors?.length ?? null,
      console: report?.browser?.consoleErrors?.length ?? null,
      requests: report?.browser?.requestFailures?.length ?? null,
      badResponses: report?.browser?.badResponses?.length ?? null,
    },
    qa: {
      thoughtChains: telemetry.thoughtChainCount ?? 0,
      assessments: telemetry.qaAssessmentCount ?? 0,
      skippedSummaries: telemetry.qaSkippedSummaryCount ?? 0,
      verified: (telemetry.qaAssessments || []).filter(item =>
        item.verified === true || item.verificationStatus === "VERIFIED"
      ).length,
      independentEvidence: (telemetry.qaAssessments || []).filter(item => item.independentEvidence === true).length,
    },
    selector: {
      hookAvailable: policy.hookAvailability?.selector === true,
      decisionCount: decisions.length,
      batchCount: batches.length,
      restorativeYieldDecisionCount,
      decisionCountRequiringCandidateBatch: decisionsRequiringCandidateBatch.length,
      decisionCountWithoutCandidateBatch: decisionsWithoutCandidateBatch.length,
      decisionsWithCandidateCloud: withCandidates,
      decisionsWithSelectedTrustedProvenance: provenanceCount,
      candidateCountCaptured,
      candidateProvenanceCountCaptured,
      divergenceSignalCount: divergence.length,
      divergenceEventCounts,
      lowResonanceSignalCount: lowResonanceSignals.length,
      selectedProducerCounts,
      selectedSourceCounts,
      candidatePoolProducerCounts,
      selectionReasonCounts,
      selectionsWithoutActiveGoal: decisions.filter(event => !event.activeGoal).length,
      selectionsWithoutTrustedTaskOwner: decisions.filter(event => event.selectedTaskOwned !== true).length,
      meanSelectedGoalAlignment: round(mean(goalAlignment)),
      meanSelectedCompositeScore: round(mean(compositeScore)),
      meanSelectedEvidenceGain: round(mean(evidenceGain)),
      meanSelectedUncertainty: round(mean(uncertainty)),
      meanSelectedCuriosityDrive: round(mean(curiosityDrive)),
      meanCuriosityAtSelection: round(mean(curiosity)),
      meanBoredomAtSelection: round(mean(boredom)),
      meanActiveGoalCountAtSelection: round(mean(activeGoalCounts)),
      lowAlignmentSelections: lowAlignmentSelections.slice(0, 30),
    },
    instrumentation: {
      droppedEvents: policy.droppedEvents ?? null,
      overflow: telemetry.overflow || {},
      hookAvailability: policy.hookAvailability || {},
    },
    graph: {
      initialNodes: telemetry.initialGraphNodeCount ?? null,
      finalNodes: report?.finalState?.graphNodeCount ?? null,
      growth: Number.isFinite(telemetry.initialGraphNodeCount) && Number.isFinite(report?.finalState?.graphNodeCount)
        ? report.finalState.graphNodeCount - telemetry.initialGraphNodeCount
        : null,
    },
    actions: {
      outcomeCount: policy.actionStreamOutcomes?.length ?? 0,
      executedCount: (policy.actionStreamOutcomes || []).filter(event => event.result?.executed === true).length,
    },
  };
}

export function validateSelectorRun(report, label) {
  assert.equal(report?.expectedNarrativeQASkip, true, label + ": expected current-main narrative QA boundary");
  assert.equal(report?.promotionEligible, true, label + ": browser gate must pass");
  assert.equal(report?.promptsSubmitted, 13, label + ": expected 13 prompts");
  assert.equal(report?.dialogueTurns?.length, 13, label + ": expected 13 dialogue turn records");
  assert.ok(report.dialogueTurns.every(turn => turn.received && turn.replyCount > 0), label + ": all turns must render");
  assert.equal(report?.observationWindowMs, 300_000, label + ": expected five-minute observation");
  assert.equal(report?.qualityPassCount, report?.qualityCheckCount, label + ": every behavioral quality check must pass");
  assert.equal(report?.runLabel, label, label + ": run label mismatch");
  assert.ok(report?.buildSha && report.buildSha !== "unknown", label + ": exact build SHA is required");
  for (const key of ["pageErrors", "consoleErrors", "requestFailures", "badResponses"]) {
    assert.equal(report.browser?.[key]?.length, 0, label + ": " + key + " must be empty");
  }

  const telemetry = report.telemetry || {};
  const policy = telemetry.cognitivePolicy || {};
  const summary = summarizeSelectorRun(report);
  assert.equal(summary.selector.hookAvailable, true, label + ": selector provenance hook unavailable");
  assert.ok(summary.selector.decisionCount > 0, label + ": no selector decisions captured");
  assert.equal(summary.selector.batchCount, summary.selector.decisionCountRequiringCandidateBatch,
    label + ": every non-restorative selector decision must have one gather batch");
  assert.equal(summary.selector.decisionCountWithoutCandidateBatch, summary.selector.restorativeYieldDecisionCount,
    label + ": only restorative-yield decisions may bypass candidate gathering");
  const restorativeYieldDecisions = (policy.selectorDecisions || []).filter(
    event => event.result?.reason === "RESTORATIVE_QUIESCENCE"
  );
  assert.ok(restorativeYieldDecisions.every(event =>
    event.candidateCount === 0 && event.result?.hasUsefulWork === false
  ), label + ": restorative-yield decisions must return without candidate work");
  assert.ok(summary.selector.decisionsWithCandidateCloud > 0, label + ": no candidate clouds captured");
  assert.equal(summary.selector.decisionsWithSelectedTrustedProvenance,
    summary.selector.decisionsWithCandidateCloud, label + ": selected provenance missing");
  assert.equal(summary.selector.candidateProvenanceCountCaptured,
    summary.selector.candidateCountCaptured, label + ": candidate provenance coverage incomplete");
  assert.equal(policy.droppedEvents, 0, label + ": instrumentation dropped events");
  for (const [key, count] of Object.entries(telemetry.overflow || {})) {
    assert.equal(count, 0, label + ": telemetry overflow " + key);
  }
  assert.equal(telemetry.qaAssessmentCount, 0, label + ": narrative summaries must not enter SVO QA");
  assert.equal(telemetry.qaSkippedSummaryCount, telemetry.thoughtChainCount,
    label + ": every thought chain needs one typed skip disposition");
}

export function compareSelectorRuns(runA, runB) {
  validateSelectorRun(runA, "A");
  validateSelectorRun(runB, "B");
  assert.equal(runA.buildSha, runB.buildSha, "A/A runs must share the exact main build SHA");
  assert.deepEqual(runA.promptSet, runB.promptSet, "A/A runs must use the same prompts");

  const a = summarizeSelectorRun(runA);
  const b = summarizeSelectorRun(runB);
  const producers = [...new Set([
    ...Object.keys(a.selector.selectedProducerCounts),
    ...Object.keys(b.selector.selectedProducerCounts),
  ])].sort();
  const producerDeltas = Object.fromEntries(producers.map(key => [
    key, (b.selector.selectedProducerCounts[key] || 0) - (a.selector.selectedProducerCounts[key] || 0),
  ]));
  const delta = (x, y) => Number.isFinite(x) && Number.isFinite(y) ? round(y - x) : null;

  return {
    status: "PASS",
    experimentType: "same-main A/A reproducibility baseline",
    causalInterpretation: "No treatment was applied. Differences estimate natural autonomous runtime variation and must not be attributed to an upgrade.",
    buildSha: runA.buildSha,
    promptCount: runA.promptsSubmitted,
    observationWindowMs: runA.observationWindowMs,
    runs: { A: a, B: b },
    differences: {
      thoughtChainCount: delta(a.qa.thoughtChains, b.qa.thoughtChains),
      selectorDecisionCount: delta(a.selector.decisionCount, b.selector.decisionCount),
      meanSelectedGoalAlignment: delta(a.selector.meanSelectedGoalAlignment, b.selector.meanSelectedGoalAlignment),
      meanSelectedCompositeScore: delta(a.selector.meanSelectedCompositeScore, b.selector.meanSelectedCompositeScore),
      meanCuriosityAtSelection: delta(a.selector.meanCuriosityAtSelection, b.selector.meanCuriosityAtSelection),
      meanBoredomAtSelection: delta(a.selector.meanBoredomAtSelection, b.selector.meanBoredomAtSelection),
      graphGrowth: delta(a.graph.growth, b.graph.growth),
      actionExecutions: delta(a.actions.executedCount, b.actions.executedCount),
      selectedProducerCounts: producerDeltas,
    },
    interpretationLimits: [
      "Two sequential A/A sessions provide only a first estimate of runtime variance; repeat matched pairs if producer shares or scores are unstable.",
      "Candidate provenance identifies a generator, not task authority, permission, relevance, or truth.",
      "Goal alignment and internal coherence are selector signals, not factual evidence.",
      "No CMF shadow decision is evaluated here and no production selection is changed.",
    ],
  };
}

async function main() {
  const [fileA, fileB, outputPath] = process.argv.slice(2);
  if (!fileA || !fileB || !outputPath) {
    throw new Error("Usage: node experiments/compare_autonomous_selector_baseline_runs.mjs <run-A.json> <run-B.json> <output.json>");
  }
  const [runA, runB] = await Promise.all([
    fs.readFile(fileA, "utf8").then(JSON.parse),
    fs.readFile(fileB, "utf8").then(JSON.parse),
  ]);
  const report = compareSelectorRuns(runA, runB);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2) + "\n");
  console.log(JSON.stringify({ ...report, outputPath }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch(error => {
    console.error("[selector relevance A/A comparator] FAIL:", error.stack || error.message || error);
    process.exitCode = 1;
  });
}
