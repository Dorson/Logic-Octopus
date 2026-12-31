#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";

const BASELINE_SHA = "d956f2317ff70ef96d3a2b28a755bdc06b20ed27";
const CANDIDATE_SHA = "fe037c4aa3888ee8545470f9330b32da317eebff";
const MIN_WINDOW_MS = 300_000;
const MIN_TRIALS = 3;

const arr = value => Array.isArray(value) ? value : [];
const finite = value => typeof value === "number" && Number.isFinite(value);
const mean = values => values.length
  ? values.reduce((sum, value) => sum + value, 0) / values.length
  : null;
const median = values => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function reportIssues(report, expectedSha, label) {
  const failures = [];
  if (report?.commitSha !== expectedSha) failures.push(label + ": exact source SHA mismatch");
  if (!finite(report?.auditDurationMs) || report.auditDurationMs < MIN_WINDOW_MS) {
    failures.push(label + ": observation window shorter than five minutes");
  }
  if (!report?.gates || Object.values(report.gates).some(value => value !== true)) {
    failures.push(label + ": one or more live-audit integrity gates failed");
  }
  if (arr(report?.pageErrors).length || arr(report?.requestFailures).length || arr(report?.badResponses).length) {
    failures.push(label + ": browser, request or HTTP errors present");
  }

  const live = report?.liveFeed || {};
  const lineage = live.selectorLineage || {};
  if (lineage.installed !== true || lineage.captureComplete !== true ||
      lineage.requiredHooksAvailable !== true) {
    failures.push(label + ": selector or meta-tuner observer is incomplete");
  }
  if (lineage.metaTunerObservationCount !== arr(lineage.metaTunerObservations).length) {
    failures.push(label + ": meta-tuner observation count does not match captured events");
  }
  if (!finite(lineage.selectionCount) || lineage.selectionCount <= 0 ||
      !finite(lineage.unlinkedSelectedCount) || lineage.unlinkedSelectedCount !== 0 ||
      !finite(lineage.unlinkedChainCount) || lineage.unlinkedChainCount !== 0) {
    failures.push(label + ": selector-to-chain lineage is incomplete");
  }
  if (!finite(lineage.droppedEventCount) || lineage.droppedEventCount !== 0 ||
      !finite(lineage.droppedCandidateCount) || lineage.droppedCandidateCount !== 0 ||
      !finite(lineage.instrumentationErrorCount) || lineage.instrumentationErrorCount !== 0) {
    failures.push(label + ": read-only observer overflow or instrumentation errors");
  }
  if (live.dialogueEventCount !== 0) failures.push(label + ": idle-only profile contains user dialogue events");
  if (live.qaAssessmentCount !== 0 ||
      live.qaSkippedSummaryCount !== live.thoughtChainCount ||
      live.qaCandidateDispositionCount !== live.thoughtChainCount) {
    failures.push(label + ": narrative QA dispositions differ from the explicit skipped-summary contract");
  }
  return failures;
}

function summarize(report, label) {
  const live = report.liveFeed || {};
  const lineage = live.selectorLineage || {};
  const selected = arr(lineage.selectedCandidates)
    .filter(row => row?.hasUsefulWork === true && row?.selected && typeof row.selected === "object");
  const tunerEvents = arr(lineage.metaTunerObservations);
  const unverifiedTunerEvents = tunerEvents.filter(event =>
    event?.source === "EPISTEMIC_INQUIRY" && event?.metadata?.status === "UNVERIFIED"
  );
  const actionEffectEvents = tunerEvents.filter(event => event?.source === "ACTION_EFFECT");
  const otherTunerEvents = tunerEvents.filter(event =>
    event?.source !== "EPISTEMIC_INQUIRY" && event?.source !== "ACTION_EFFECT"
  );
  const thresholdSamples = arr(live.scalarSeries)
    .map(sample => sample?.selectorDiagnostics?.dynamicMetaTunerThreshold)
    .filter(finite);
  const effectiveThresholdSamples = arr(live.scalarSeries)
    .map(sample => sample?.selectorDiagnostics?.effectiveThreshold)
    .filter(finite);
  const familyCounts = {};
  const producers = {};
  const types = {};
  const uniqueSeeds = new Set();
  for (const row of selected) {
    const candidate = row.selected;
    const producer = candidate.producer || "UNKNOWN";
    const type = candidate.type || "UNKNOWN";
    const family = producer + "::" + type;
    familyCounts[family] = (familyCounts[family] || 0) + 1;
    producers[producer] = (producers[producer] || 0) + 1;
    types[type] = (types[type] || 0) + 1;
    if (typeof candidate.seed === "string" && candidate.seed.trim()) uniqueSeeds.add(candidate.seed.trim());
  }
  const chainStatuses = {};
  for (const chain of arr(lineage.thoughtChains)) {
    const status = String(chain?.verificationStatus || "UNKNOWN").toUpperCase();
    chainStatuses[status] = (chainStatuses[status] || 0) + 1;
  }
  const changedThresholdEvents = tunerEvents.filter(event =>
    finite(event?.before?.usefulWorkThreshold) &&
    finite(event?.after?.usefulWorkThreshold) &&
    Math.abs(event.before.usefulWorkThreshold - event.after.usefulWorkThreshold) > 1e-9
  );

  return {
    label,
    sourceSha: report.commitSha,
    auditDurationMs: report.auditDurationMs,
    selectedInquiryCount: selected.length,
    thoughtChainCount: live.thoughtChainCount,
    unverifiedEpistemicTunerUpdateCount: unverifiedTunerEvents.length,
    unverifiedEpistemicReportedStatusCounts: unverifiedTunerEvents.reduce((counts, event) => {
      const status = event.metadata?.reportedStatus || "UNKNOWN";
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {}),
    actionEffectTunerUpdateCount: actionEffectEvents.length,
    otherTunerUpdateCount: otherTunerEvents.length,
    totalMetaTunerUpdateCount: tunerEvents.length,
    thresholdChangingTunerUpdateCount: changedThresholdEvents.length,
    dynamicThreshold: {
      sampleCount: thresholdSamples.length,
      first: thresholdSamples[0] ?? null,
      last: thresholdSamples.at(-1) ?? null,
      min: thresholdSamples.length ? Math.min(...thresholdSamples) : null,
      max: thresholdSamples.length ? Math.max(...thresholdSamples) : null,
      mean: mean(thresholdSamples),
    },
    effectiveThreshold: {
      sampleCount: effectiveThresholdSamples.length,
      first: effectiveThresholdSamples[0] ?? null,
      last: effectiveThresholdSamples.at(-1) ?? null,
      min: effectiveThresholdSamples.length ? Math.min(...effectiveThresholdSamples) : null,
      max: effectiveThresholdSamples.length ? Math.max(...effectiveThresholdSamples) : null,
      mean: mean(effectiveThresholdSamples),
    },
    distinctProducerTypeFamilies: Object.keys(familyCounts).length,
    distinctProducers: Object.keys(producers).length,
    producerTypeCounts: familyCounts,
    producerCounts: producers,
    typeCounts: types,
    uniqueSelectedSeeds: uniqueSeeds.size,
    meanSelectedScore: lineage.meanSelectedScore ?? null,
    meanSelectedGoalAlignment: lineage.meanSelectedGoalAlignment ?? null,
    meanSelectedTaskContextAlignment: lineage.meanSelectedTaskContextAlignment ?? null,
    meanSelectedExplorationBonus: lineage.meanSelectedExplorationBonus ?? null,
    meanSelectedValidationSampleCount: lineage.meanSelectedValidationSampleCount ?? null,
    thoughtChainVerificationStatusCounts: chainStatuses,
    qaAssessmentCount: live.qaAssessmentCount,
    qaSkippedSummaryCount: live.qaSkippedSummaryCount,
    dialogueEventCount: live.dialogueEventCount,
    zeroWisdomDelta: report?.deltas?.wisdom === 0,
    pageErrors: arr(report.pageErrors).length,
    requestFailures: arr(report.requestFailures).length,
    badResponses: arr(report.badResponses).length,
    integrityGates: report.gates,
  };
}

async function readReport(root, filename, label) {
  const reportPath = path.join(root, "artifacts/pr224-epistemic-tuner-ab", filename);
  try {
    return JSON.parse(await fs.readFile(reportPath, "utf8"));
  } catch (error) {
    throw new Error(label + " report unreadable at " + reportPath + ": " + error.message);
  }
}

const root = process.cwd();
const baselineReports = await Promise.all([1, 2, 3].map(i =>
  readReport(root, "baseline-" + i + ".json", "baseline-" + i)
));
const candidateReports = await Promise.all([1, 2, 3].map(i =>
  readReport(root, "candidate-" + i + ".json", "candidate-" + i)
));

const failures = [
  ...baselineReports.flatMap((report, index) => reportIssues(report, BASELINE_SHA, "baseline-" + (index + 1))),
  ...candidateReports.flatMap((report, index) => reportIssues(report, CANDIDATE_SHA, "candidate-" + (index + 1))),
];

const baseline = baselineReports.map((report, index) => summarize(report, "baseline-" + (index + 1)));
const candidate = candidateReports.map((report, index) => summarize(report, "candidate-" + (index + 1)));

const baselineUnverified = baseline.map(profile => profile.unverifiedEpistemicTunerUpdateCount);
const candidateUnverified = candidate.map(profile => profile.unverifiedEpistemicTunerUpdateCount);
const baselineSelected = mean(baseline.map(profile => profile.selectedInquiryCount));
const candidateSelected = mean(candidate.map(profile => profile.selectedInquiryCount));
const baselineFamilies = mean(baseline.map(profile => profile.distinctProducerTypeFamilies));
const candidateFamilies = mean(candidate.map(profile => profile.distinctProducerTypeFamilies));
const selectedVolumeRetention = baselineSelected > 0 ? candidateSelected / baselineSelected : null;
const familyRetention = baselineFamilies > 0 ? candidateFamilies / baselineFamilies : null;
const baselineHasReproduction = baselineUnverified.filter(count => count > 0).length >= 2;
const candidateHasNoUnverifiedTuning = candidateUnverified.every(count => count === 0);
const integrityPassed = failures.length === 0;
const noMaterialSelectionCollapse = selectedVolumeRetention !== null && selectedVolumeRetention >= 0.75;
const diversityPreserved = familyRetention !== null && familyRetention >= 0.75;

let status = "INCONCLUSIVE";
if (!integrityPassed) status = "FAIL";
else if (!baselineHasReproduction) status = "INCONCLUSIVE";
else if (!candidateHasNoUnverifiedTuning) status = "FAIL";
else if (!noMaterialSelectionCollapse || !diversityPreserved) status = "FAIL";
else status = "PASS";

const comparison = {
  schema: "logic-octopus.pr224-epistemic-meta-tuner-ab",
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  status,
  promotionEligible: status === "PASS",
  exactBuilds: {
    baselineSha: BASELINE_SHA,
    candidateSha: CANDIDATE_SHA,
    observerHarnessSha: process.env.OBSERVER_HARNESS_SHA || null,
  },
  design: "Three five-minute idle-only production observations per arm; exact baseline/candidate production bundles; identical locked dependencies; same pinned read-only selector/meta-tuner observer; one browser runner; preview ports reversed for pair 2; no user dialogue or synthetic work in the observation windows.",
  integrity: {
    allReportsValid: integrityPassed,
    failures,
    baselineTrials: baseline.length,
    candidateTrials: candidate.length,
    requiredTrialsPerArm: MIN_TRIALS,
    baselineReproducesUnverifiedTunerInput: baselineHasReproduction,
    candidateHasZeroUnverifiedTunerInput: candidateHasNoUnverifiedTuning,
  },
  baseline: {
    profiles: baseline,
    meanUnverifiedEpistemicTunerUpdates: mean(baselineUnverified),
    meanSelectedInquiries: baselineSelected,
    meanDistinctProducerTypeFamilies: baselineFamilies,
  },
  candidate: {
    profiles: candidate,
    meanUnverifiedEpistemicTunerUpdates: mean(candidateUnverified),
    meanSelectedInquiries: candidateSelected,
    meanDistinctProducerTypeFamilies: candidateFamilies,
  },
  comparison: {
    baselineUnverifiedTunerCounts: baselineUnverified,
    candidateUnverifiedTunerCounts: candidateUnverified,
    candidateSelectedVolumeRetention: selectedVolumeRetention,
    candidateProducerTypeFamilyRetention: familyRetention,
    requiredSelectionVolumeRetention: 0.75,
    requiredProducerTypeFamilyRetention: 0.75,
  },
  interpretation: {
    passMeaning: "The baseline reproducibly sent unverified inquiry outcomes to the evidence meta-tuner; the candidate sent none, retained at least 75% of baseline inquiry volume and producer/type-family diversity, and all report-integrity gates passed.",
    notAClaim: "This experiment verifies correction of the evidence-tuner input contract and basic behavioral non-collapse. It does not show general intelligence improvement. Narrative summaries remain explicitly skipped by SVO QA and must not be interpreted as verified conclusions.",
    separateFeedbackPath: "Action-surprise observations are reported separately and are not changed by this patch.",
    nextGate: "Review peer-denial/trusted-wake browser results and the exact code diff before promotion.",
    limitations: "Three five-minute idle-only profiles per arm establish replicated behavior for this narrow feedback path, not general reasoning or task performance.",
  },
};

const output = path.join(root, "artifacts/pr224-epistemic-tuner-ab/comparison.json");
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, JSON.stringify(comparison, null, 2) + "\n");
console.log(JSON.stringify({
  report: output,
  status,
  promotionEligible: comparison.promotionEligible,
  integrityFailures: failures,
  baselineUnverifiedTunerCounts: baselineUnverified,
  candidateUnverifiedTunerCounts: candidateUnverified,
  selectedVolumeRetention,
  familyRetention,
}, null, 2));
if (status !== "PASS") process.exitCode = 1;
