#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const BASELINE_SHA = process.env.BASELINE_SHA || "3eee94194b3f906118737bb754b31e3a4b2620cd";
const CANDIDATE_SHA = process.env.CANDIDATE_SHA;
const ROOT = "artifacts/pr105-low-belief-frontier-ab";
const PAIRS = [1, 2, 3];
const MIN_DURATION_MS = 300_000;

if (!/^[0-9a-f]{40}$/.test(BASELINE_SHA) ||
    !/^[0-9a-f]{40}$/.test(CANDIDATE_SHA || "") ||
    BASELINE_SHA === CANDIDATE_SHA) {
  throw new Error("Exact, distinct baseline and candidate SHAs are required.");
}

const finite = value => typeof value === "number" && Number.isFinite(value);
const arr = value => Array.isArray(value) ? value : [];
const mean = values => {
  const valid = values.filter(finite);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
};
const distinct = record => Object.keys(record && typeof record === "object" ? record : {}).length;
const ratio = (a, b) => b > 0 ? a / b : null;

async function readReport(label, index) {
  const file = path.join(ROOT, `${label}-${index}.json`);
  return JSON.parse(await fs.readFile(file, "utf8"));
}

function validate(report, expectedSha, label) {
  const failures = [];
  if (report.commitSha !== expectedSha) failures.push(`${label}: commit SHA mismatch`);
  if (!finite(report.auditDurationMs) || report.auditDurationMs < MIN_DURATION_MS) {
    failures.push(`${label}: observation shorter than five minutes`);
  }
  if (!report.gates || Object.values(report.gates).some(value => value !== true)) {
    failures.push(`${label}: production/observer integrity gate failed`);
  }
  if (arr(report.pageErrors).length || arr(report.requestFailures).length || arr(report.badResponses).length) {
    failures.push(`${label}: browser/request/HTTP error present`);
  }
  const feed = report.liveFeed || {};
  const lineage = feed.selectorLineage || {};
  if (feed.dialogueEventCount !== 0) failures.push(`${label}: idle-only profile contains dialogue events`);
  if (lineage.installed !== true || lineage.captureComplete !== true ||
      lineage.requiredHooksAvailable !== true) failures.push(`${label}: selector observer incomplete`);
  if (lineage.droppedEventCount !== 0 || lineage.droppedCandidateCount !== 0 ||
      lineage.instrumentationErrorCount !== 0 || lineage.provenanceMissingCandidateCount !== 0) {
    failures.push(`${label}: observer drops/errors/provenance gaps present`);
  }
  if (lineage.unlinkedSelectedCount !== 0 || lineage.unlinkedChainCount !== 0 ||
      lineage.linkedChainCount !== lineage.eventCounts?.thoughtChains) {
    failures.push(`${label}: selector-to-chain lineage incomplete`);
  }
  if (feed.qaAssessmentCount !== 0 ||
      feed.qaSkippedSummaryCount !== feed.thoughtChainCount ||
      feed.qaCandidateDispositionCount !== feed.thoughtChainCount) {
    failures.push(`${label}: narrative QA skip contract changed or disposition incomplete`);
  }
  const scan = lineage.graphFrontierScan || {};
  if (scan.installed !== true || !Array.isArray(scan.nodes) ||
      !finite(scan.batchCount) || scan.batchCount < 10 ||
      !finite(scan.scannedNodeCount) || scan.scannedNodeCount < 400 ||
      scan.scannedNodeCount !== scan.nodes.length) {
    failures.push(`${label}: graph scan capture incomplete`);
  }
  return failures;
}

function summarize(report, label, index) {
  const feed = report.liveFeed || {};
  const lineage = feed.selectorLineage || {};
  const scan = lineage.graphFrontierScan || {};
  const nodes = arr(scan.nodes);
  const selected = arr(lineage.selectedCandidates).filter(row =>
    row?.hasUsefulWork === true && row?.selected && typeof row.selected === "object");
  const neutralRows = nodes.filter(row =>
    row?.noLowBeliefOrCuriosityNode === true && row?.hasLiveNeighbor === true);
  const baselineNeutralAdmissions = neutralRows.filter(row => row?.admitted === true).length;
  const graphSelections = selected.filter(row => row.selected.producer === "GRAPH_FRONTIER").length;
  const seeds = selected.map(row => String(row.selected.seed || "").trim().toLowerCase()).filter(Boolean);
  return {
    id: `${label}-${index}`,
    sha: report.commitSha,
    auditDurationMs: report.auditDurationMs,
    scan: {
      batchCount: scan.batchCount,
      scannedNodeCount: scan.scannedNodeCount,
      noLowBeliefOrCuriosityNodeCount: neutralRows.length,
      noLowBeliefOrCuriosityAdmittedCount: baselineNeutralAdmissions,
      noLowBeliefOrCuriosityAdmissionRate: ratio(baselineNeutralAdmissions, neutralRows.length),
      lowBeliefNodeCount: scan.lowBeliefNodeCount,
      lowBeliefAdmittedCount: scan.lowBeliefAdmittedCount,
      explicitHighCuriosityNodeCount: scan.explicitHighCuriosityNodeCount,
      explicitHighCuriosityAdmittedCount: scan.explicitHighCuriosityAdmittedCount,
      structuredHypothesisNodeCount: scan.structuredHypothesisNodeCount,
      structuredHypothesisAdmittedCount: scan.structuredHypothesisAdmittedCount,
      liveNeighborCount: scan.liveNeighborCount,
      scannedMeanBlf: mean(nodes.map(row => row?.blfUsed)),
    },
    selectedCount: selected.length,
    graphFrontierSelectedCount: graphSelections,
    graphFrontierSelectionShare: ratio(graphSelections, selected.length),
    producerCounts: lineage.selectedProducerCounts || {},
    typeCounts: lineage.selectedTypeCounts || {},
    producerFamilyCount: distinct(lineage.selectedProducerCounts),
    typeFamilyCount: distinct(lineage.selectedTypeCounts),
    meanGoalAlignment: lineage.meanSelectedGoalAlignment,
    meanTaskContextAlignment: lineage.meanSelectedTaskContextAlignment,
    meanExplorationBonus: lineage.meanSelectedExplorationBonus,
    meanValidationSampleCount: lineage.meanSelectedValidationSampleCount,
    noUsefulWorkCount: lineage.noUsefulWorkCount,
    thoughtChainCount: feed.thoughtChainCount,
    qaAssessmentCount: feed.qaAssessmentCount,
    qaSkippedSummaryCount: feed.qaSkippedSummaryCount,
    wisdomDelta: report.deltas?.wisdom ?? null,
    graphNodeDelta: report.deltas?.graphNodes ?? null,
    exactRepetitionRatio: feed.exactRepetitionRatio ?? null,
    templateRepetitionRatio: feed.templateRepetitionRatio ?? null,
    selectedSeedUniqueRate: ratio(new Set(seeds).size, seeds.length),
    selectedRows: selected.map(row => ({
      producer: row.selected.producer,
      type: row.selected.type,
      seed: row.selected.seed,
      score: row.selected.compositeScore,
      goalAlignment: row.selected.goalAlignment,
      taskContextAlignment: row.selected.taskContextAlignment,
    })),
  };
}

const baselines = [];
const candidates = [];
const failures = [];
for (const index of PAIRS) {
  const baseline = await readReport("baseline", index);
  const candidate = await readReport("candidate", index);
  failures.push(...validate(baseline, BASELINE_SHA, `baseline-${index}`));
  failures.push(...validate(candidate, CANDIDATE_SHA, `candidate-${index}`));
  baselines.push(summarize(baseline, "baseline", index));
  candidates.push(summarize(candidate, "candidate", index));
}

const pairResults = baselines.map((baseline, index) => {
  const candidate = candidates[index];
  const gates = {
    baselineReproducesNeutralPriorAdmissions:
      baseline.scan.noLowBeliefOrCuriosityNodeCount >= 100 &&
      baseline.scan.noLowBeliefOrCuriosityAdmittedCount > 0,
    candidateBlocksNeutralPriorOnlyAdmissions:
      candidate.scan.noLowBeliefOrCuriosityNodeCount >= 100 &&
      candidate.scan.noLowBeliefOrCuriosityAdmittedCount === 0,
    selectedInquiryVolumeRetainedAtLeast75Percent:
      candidate.selectedCount >= Math.ceil(baseline.selectedCount * 0.75),
    producerFamilyRetentionAtLeast75Percent:
      candidate.producerFamilyCount >= Math.ceil(baseline.producerFamilyCount * 0.75),
    typeFamilyRetentionAtLeast75Percent:
      candidate.typeFamilyCount >= Math.ceil(baseline.typeFamilyCount * 0.75),
    goalAlignmentNoWorseByMoreThanFivePoints:
      finite(candidate.meanGoalAlignment) && finite(baseline.meanGoalAlignment) &&
      candidate.meanGoalAlignment >= baseline.meanGoalAlignment - 0.05,
    taskContextAlignmentNoWorseByMoreThanTwoPoints:
      finite(candidate.meanTaskContextAlignment) && finite(baseline.meanTaskContextAlignment) &&
      Math.abs(candidate.meanTaskContextAlignment - baseline.meanTaskContextAlignment) <= 0.02,
    explorationBonusUnchangedWithinFivePoints:
      finite(candidate.meanExplorationBonus) && finite(baseline.meanExplorationBonus) &&
      Math.abs(candidate.meanExplorationBonus - baseline.meanExplorationBonus) <= 0.05,
    candidateRetainsSomeSelectedWork: candidate.selectedCount > 0,
    candidateNarrativeQAContractPreserved:
      candidate.qaAssessmentCount === 0 &&
      candidate.qaSkippedSummaryCount === candidate.thoughtChainCount,
  };
  return { pair: index + 1, baseline: baseline.id, candidate: candidate.id, gates };
});

const allPairGates = pairResults.flatMap(row => Object.entries(row.gates).map(([name, value]) => ({
  pair: row.pair, name, passed: value,
})));
const gateFailures = allPairGates.filter(row => !row.passed);
const baselineNeutral = baselines.reduce((sum, row) => sum + row.scan.noLowBeliefOrCuriosityAdmittedCount, 0);
const candidateNeutral = candidates.reduce((sum, row) => sum + row.scan.noLowBeliefOrCuriosityAdmittedCount, 0);
const baselineNeutralNodes = baselines.reduce((sum, row) => sum + row.scan.noLowBeliefOrCuriosityNodeCount, 0);
const candidateNeutralNodes = candidates.reduce((sum, row) => sum + row.scan.noLowBeliefOrCuriosityNodeCount, 0);
const baselineSelected = baselines.reduce((sum, row) => sum + row.selectedCount, 0);
const candidateSelected = candidates.reduce((sum, row) => sum + row.selectedCount, 0);
const neutralAdmissionReduction = baselineNeutral > 0
  ? Number((1 - candidateNeutral / baselineNeutral).toFixed(4)) : null;

const output = {
  schema: "logic-octopus.issue105.low-belief-frontier-ab",
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  status: failures.length === 0 && gateFailures.length === 0
    ? "AB_STRUCTURAL_CORRECTION_PASS"
    : "NO_GO_OR_INCOMPLETE",
  promotionEligible: false,
  source: {
    baselineSha: BASELINE_SHA,
    candidateSha: CANDIDATE_SHA,
    pairCount: 3,
    observationMsPerProfile: MIN_DURATION_MS,
    dependencyLockSha256: process.env.DEPENDENCY_LOCK_SHA256 || null,
    observerHarnessSha: process.env.OBSERVER_HARNESS_SHA || null,
    mode: "three matched five-minute idle pairs, counterbalanced preview ports; same production-build procedure and read-only observer",
  },
  integrityFailures: failures,
  gateFailures,
  pairResults,
  aggregate: {
    baselineNeutralPriorNodes: baselineNeutralNodes,
    candidateNeutralPriorNodes: candidateNeutralNodes,
    baselineNeutralPriorAdmissions: baselineNeutral,
    candidateNeutralPriorAdmissions: candidateNeutral,
    noLowBeliefOrCuriosityAdmissionReduction: neutralAdmissionReduction,
    baselineSelectedInquiries: baselineSelected,
    candidateSelectedInquiries: candidateSelected,
    selectedInquiryRetention: ratio(candidateSelected, baselineSelected),
    baselineGraphFrontierSelectionShare: mean(baselines.map(row => row.graphFrontierSelectionShare)),
    candidateGraphFrontierSelectionShare: mean(candidates.map(row => row.graphFrontierSelectionShare)),
    baselineProducerFamilyCount: mean(baselines.map(row => row.producerFamilyCount)),
    candidateProducerFamilyCount: mean(candidates.map(row => row.producerFamilyCount)),
    baselineTypeFamilyCount: mean(baselines.map(row => row.typeFamilyCount)),
    candidateTypeFamilyCount: mean(candidates.map(row => row.typeFamilyCount)),
  },
  profiles: { baselines, candidates },
  interpretation: {
    scope: "This compares the low-belief admission contract and basic selector non-collapse only.",
    noIntelligenceClaim: "All candidate narrative summaries are expected to remain skipped outside SVO QA. This experiment cannot establish truth, reasoning quality, or intelligence improvement.",
    positiveControls: "The deterministic tests in the same candidate PR separately preserve below-neutral BLF, explicit high node curiosity, and active structured-hypothesis admission. Structured hypotheses remain UNVERIFIED_STRUCTURED_ASSUMPTION until independently validated.",
    mergeDecision: "A passing comparator is necessary but not sufficient. Review actual selected seeds/chains and run task/dialogue positive controls before any merge decision.",
  },
};

const outPath = path.join(ROOT, "comparison.json");
await fs.writeFile(outPath, JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify({
  status: output.status,
  promotionEligible: false,
  integrityFailures: failures,
  gateFailures,
  aggregate: output.aggregate,
  pairResults,
  comparison: outPath,
}, null, 2));
if (failures.length || gateFailures.length) process.exitCode = 1;
