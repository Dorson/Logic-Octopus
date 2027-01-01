#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const EXPECTED_SHA = "3eee94194b3f906118737bb754b31e3a4b2620cd";
const MIN_WINDOW_MS = 300_000;
const MIN_SCANS = 10;
const MIN_SCANNED_NODES = 400;
const files = ["profile-1.json", "profile-2.json"];

const arr = value => Array.isArray(value) ? value : [];
const finite = value => typeof value === "number" && Number.isFinite(value);
const mean = values => {
  const valid = values.filter(finite);
  return valid.length ? Number((valid.reduce((sum, value) => sum + value, 0) / valid.length).toFixed(4)) : null;
};
const tally = (values, key) => values.reduce((counts, value) => {
  const name = String(key(value) || "UNKNOWN");
  counts[name] = (counts[name] || 0) + 1;
  return counts;
}, {});
const sum = values => values.reduce((total, value) => total + (finite(value) ? value : 0), 0);

async function readReport(file) {
  const fullPath = path.join(process.cwd(), "artifacts/pr105-graph-frontier", file);
  return JSON.parse(await fs.readFile(fullPath, "utf8"));
}

function validate(report, label) {
  const failures = [];
  if (report?.commitSha !== EXPECTED_SHA) failures.push(label + ": exact production SHA mismatch");
  if (!finite(report?.auditDurationMs) || report.auditDurationMs < MIN_WINDOW_MS) {
    failures.push(label + ": observation window shorter than five minutes");
  }
  if (!report?.gates || Object.values(report.gates).some(value => value !== true)) {
    failures.push(label + ": production/browser/observer integrity gate failed");
  }
  if (arr(report?.pageErrors).length || arr(report?.requestFailures).length || arr(report?.badResponses).length) {
    failures.push(label + ": browser, request or HTTP error present");
  }
  const live = report?.liveFeed || {};
  const lineage = live.selectorLineage || {};
  if (live.dialogueEventCount !== 0) failures.push(label + ": audit was not idle-only");
  if (lineage.installed !== true || lineage.captureComplete !== true ||
      lineage.requiredHooksAvailable !== true) {
    failures.push(label + ": selector observer incomplete");
  }
  if (lineage.unlinkedSelectedCount !== 0 || lineage.unlinkedChainCount !== 0) {
    failures.push(label + ": selector-to-thought-chain lineage incomplete");
  }
  if (lineage.droppedEventCount !== 0 || lineage.droppedCandidateCount !== 0 ||
      lineage.instrumentationErrorCount !== 0) {
    failures.push(label + ": observer dropped events/candidates or recorded instrumentation errors");
  }
  if (live.qaAssessmentCount !== 0 ||
      live.qaSkippedSummaryCount !== live.thoughtChainCount ||
      live.qaCandidateDispositionCount !== live.thoughtChainCount) {
    failures.push(label + ": narratives did not retain the explicit skipped-outside-SVO-QA contract");
  }
  const graph = lineage.graphFrontierScan || {};
  if (graph.installed !== true || !Array.isArray(graph.nodes) ||
      !finite(graph.batchCount) || graph.batchCount < MIN_SCANS ||
      !finite(graph.scannedNodeCount) || graph.scannedNodeCount < MIN_SCANNED_NODES) {
    failures.push(label + ": graph-frontier scan instrumentation absent or insufficient");
  }
  if (graph.scannedNodeCount !== arr(graph.nodes).length) {
    failures.push(label + ": graph-frontier scanned-node count does not equal captured node rows");
  }
  return failures;
}

function summarize(report, label) {
  const live = report.liveFeed || {};
  const lineage = live.selectorLineage || {};
  const graph = lineage.graphFrontierScan || {};
  const nodes = arr(graph.nodes);
  const selected = arr(lineage.selectedCandidates).filter(row =>
    row?.hasUsefulWork === true && row?.selected && typeof row.selected === "object");
  const ranked = arr(lineage.rankedCandidateBatches).flatMap(batch => arr(batch?.rankedCandidates));
  const graphCandidateRanked = ranked.filter(candidate => candidate?.producer === "GRAPH_FRONTIER");
  const scanOutcomes = tally(nodes, row => row?.outcome);
  const numeric = key => nodes.map(row => row?.[key]).filter(finite);
  const meanRelationCount = mean(nodes.map(row => row?.outgoingRelationCount).filter(finite));
  const meanLiveNeighborCount = mean(nodes.map(row => row?.liveNeighborCount).filter(finite));
  const typeCounts = tally(selected, row => row.selected.type);
  const producerCounts = tally(selected, row => row.selected.producer);
  const chainStatusCounts = tally(arr(lineage.thoughtChains), row => row?.verificationStatus);
  const goalAlignments = selected.map(row => row.selected.goalAlignment).filter(finite);
  const taskAlignments = selected.map(row => row.selected.taskContextAlignment).filter(finite);
  return {
    label,
    sourceSha: report.commitSha,
    auditDurationMs: report.auditDurationMs,
    thoughtChainCount: live.thoughtChainCount,
    selectionCount: lineage.selectionCount,
    graphFrontierScan: {
      batchCount: graph.batchCount,
      scannedNodeCount: graph.scannedNodeCount,
      eligibleNodeCount: graph.eligibleNodeCount,
      admittedCandidateCount: graph.admittedCandidateCount,
      outcomeCounts: scanOutcomes,
      blfGatePassCount: graph.blfGatePassCount,
      curiosityGatePassCount: graph.curiosityGatePassCount,
      nodeInterestGatePassCount: graph.nodeInterestGatePassCount,
      liveNeighborCount: graph.liveNeighborCount,
      structuredHypothesisCount: graph.structuredHypothesisCount,
      missingBlfCount: graph.missingBlfCount,
      missingCuriosityCount: graph.missingCuriosityCount,
      meanBlfRaw: mean(numeric("blfRaw")),
      meanBlfUsed: mean(numeric("blfUsed")),
      meanCuriosityRaw: mean(numeric("curiosityRaw")),
      meanCuriosityUsed: mean(numeric("curiosityUsed")),
      meanOutgoingRelationCount: meanRelationCount,
      meanLiveNeighborCount,
      admissionRateAmongScanned: graph.scannedNodeCount > 0
        ? Number((graph.admittedCandidateCount / graph.scannedNodeCount).toFixed(4)) : null,
      eligibilityRateAmongScanned: graph.scannedNodeCount > 0
        ? Number((graph.eligibleNodeCount / graph.scannedNodeCount).toFixed(4)) : null,
      outcomeCounts: scanOutcomes,
    },
    selectedProducerCounts: producerCounts,
    selectedTypeCounts: typeCounts,
    selectedMeanGoalAlignment: mean(goalAlignments),
    selectedMeanTaskContextAlignment: mean(taskAlignments),
    rankedCandidateSampleCount: ranked.length,
    rankedGraphFrontierSampleCount: graphCandidateRanked.length,
    rankedCandidateProducerCounts: tally(ranked, row => row?.producer),
    rankedCandidateTypeCounts: tally(ranked, row => row?.type),
    chainStatusCounts,
    qaAssessmentCount: live.qaAssessmentCount,
    qaSkippedSummaryCount: live.qaSkippedSummaryCount,
    dialogueEventCount: live.dialogueEventCount,
    wisdomDelta: report?.deltas?.wisdom ?? null,
    pageErrorCount: arr(report.pageErrors).length,
    requestFailureCount: arr(report.requestFailures).length,
    badResponseCount: arr(report.badResponses).length,
    integrityGates: report.gates,
    scannedNodes: nodes,
    selectedCandidates: selected.map(row => ({
      selected: row.selected,
      linkedChainId: row.linkedChainId,
      activeSubject: row.activeSubject,
      activeGoals: row.activeGoals,
      divergenceSignals: row.divergenceSignals,
    })),
    thoughtChains: arr(lineage.thoughtChains),
  };
}

const reports = await Promise.all(files.map(readReport));
const failures = reports.flatMap((report, index) => validate(report, files[index]));
const profiles = reports.map((report, index) => summarize(report, files[index]));
const combinedNodes = profiles.flatMap(profile => profile.scannedNodes);
const combinedOutcomeCounts = tally(combinedNodes, row => row?.outcome);
const combined = {
  profileCount: profiles.length,
  totalScannedNodes: sum(profiles.map(profile => profile.graphFrontierScan.scannedNodeCount)),
  totalEligibleNodes: sum(profiles.map(profile => profile.graphFrontierScan.eligibleNodeCount)),
  totalAdmittedCandidates: sum(profiles.map(profile => profile.graphFrontierScan.admittedCandidateCount)),
  combinedOutcomeCounts,
  combinedMeanBlfRaw: mean(combinedNodes.map(row => row?.blfRaw)),
  combinedMeanBlfUsed: mean(combinedNodes.map(row => row?.blfUsed)),
  combinedMeanCuriosityRaw: mean(combinedNodes.map(row => row?.curiosityRaw)),
  combinedMeanCuriosityUsed: mean(combinedNodes.map(row => row?.curiosityUsed)),
  combinedMeanOutgoingRelationCount: mean(combinedNodes.map(row => row?.outgoingRelationCount)),
  combinedMeanLiveNeighborCount: mean(combinedNodes.map(row => row?.liveNeighborCount)),
  missingBlfCount: combinedNodes.filter(row => row?.blfRaw === null).length,
  missingCuriosityCount: combinedNodes.filter(row => row?.curiosityRaw === null).length,
  structuredHypothesisCount: combinedNodes.filter(row => row?.hasStructuredCausalHypothesis === true).length,
  liveNeighborNodeCount: combinedNodes.filter(row => row?.hasLiveNeighbor === true).length,
};

const output = {
  schema: "logic-octopus.issue105.graph-frontier-admission-diagnostic",
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  status: failures.length === 0 ? "DIAGNOSTIC_CAPTURE_PASS" : "INCOMPLETE",
  promotionEligible: false,
  source: {
    productionSha: EXPECTED_SHA,
    profiles: files,
    requiredObservationMsPerProfile: MIN_WINDOW_MS,
    mode: "two sequential fresh-profile local production-preview idle observations; observer staged only after exact production build",
  },
  integrity: { failures, profileCount: profiles.length },
  combined,
  profiles: profiles.map(({ scannedNodes, selectedCandidates, thoughtChains, ...summary }) => ({
    ...summary,
    scannedNodes,
    selectedCandidates,
    thoughtChains,
  })),
  interpretation: {
    purpose: "Measure graph-frontier candidate scan/admission inputs and emitted candidates before any policy change.",
    notAClaim: "This diagnostic does not assess intelligence, truth quality, task performance, or policy improvement. Internal labels and graph growth are not evidence.",
    outcomeMeanings: {
      ADMITTED: "The scanned node emitted a graph-frontier candidate.",
      LABEL_FILTERED: "The node label was empty or excluded by the existing tool/file prefix rule.",
      NODE_INTEREST_FILTERED: "Neither the current BLF nor curiosity condition passed.",
      NO_HYPOTHESIS_OR_LIVE_NEIGHBOR: "The node passed BLF/curiosity but had neither an active structured hypothesis nor a live neighbor.",
      ELIGIBLE_NOT_EMITTED_POSSIBLE_DUPLICATE_SEED: "It passed the observed gates but no candidate correlated by node ID was emitted; inspect possible seed deduplication/candidate correlation.",
    },
  },
};

const outPath = path.join(process.cwd(), "artifacts/pr105-graph-frontier/comparison.json");
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify({
  report: outPath,
  status: output.status,
  failures,
  combined,
  profiles: profiles.map(p => ({
    label: p.label,
    batchCount: p.graphFrontierScan.batchCount,
    scannedNodeCount: p.graphFrontierScan.scannedNodeCount,
    eligibleNodeCount: p.graphFrontierScan.eligibleNodeCount,
    admittedCandidateCount: p.graphFrontierScan.admittedCandidateCount,
    selectedProducerCounts: p.selectedProducerCounts,
    selectedTypeCounts: p.selectedTypeCounts,
    selectedMeanGoalAlignment: p.selectedMeanGoalAlignment,
    selectedMeanTaskContextAlignment: p.selectedMeanTaskContextAlignment,
  })),
}, null, 2));
if (failures.length) process.exitCode = 1;
