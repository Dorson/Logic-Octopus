#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.env.GITHUB_WORKSPACE || process.cwd());
const outPath = path.resolve(root, process.env.AB_COMPARISON_OUT ||
  "artifacts/affective-homeostasis-ab/comparison.json");
const baselineSha = process.env.AB_BASELINE_SHA;
const candidateSha = process.env.AB_CANDIDATE_SHA;
const requiredDurationMs = 300_000;

const reportPaths = {
  baseline1: "artifacts/affective-homeostasis-ab/baseline-1.json",
  candidate1: "artifacts/affective-homeostasis-ab/candidate-1.json",
  candidate2: "artifacts/affective-homeostasis-ab/candidate-2.json",
  baseline2: "artifacts/affective-homeostasis-ab/baseline-2.json",
};

function fail(message) { throw new Error(message); }

function loadReport(label, relativePath, expectedSha, requireHomeostasis) {
  const fullPath = path.join(root, relativePath);
  if (!fs.existsSync(fullPath)) fail(label + ": missing report " + relativePath);
  const report = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  if (report.commitSha !== expectedSha) {
    fail(label + ": report SHA " + report.commitSha + " does not match expected " + expectedSha);
  }
  if (report.auditDurationMs !== requiredDurationMs ||
      report.liveFeed?.auditElapsedMs < requiredDurationMs) {
    fail(label + ": audit did not complete the required 300,000 ms observation");
  }
  if (report.requireHomeostasis !== requireHomeostasis) {
    fail(label + ": requireHomeostasis=" + report.requireHomeostasis +
      ", expected " + requireHomeostasis);
  }
  if (!report.browserRuntimeMetrics ||
      !Number.isFinite(report.browserRuntimeMetrics.taskDurationSeconds) ||
      report.browserRuntimeMetrics.taskDurationSeconds <= 0 ||
      !Number.isFinite(report.browserRuntimeMetrics.scriptDurationSeconds) ||
      report.browserRuntimeMetrics.scriptDurationSeconds <= 0) {
    fail(label + ": Chromium CDP task/script CPU metrics are missing or invalid");
  }
  if (Object.values(report.gates || {}).some(value => value !== true)) {
    const failed = Object.entries(report.gates || {})
      .filter(([, value]) => value !== true)
      .map(([key]) => key);
    fail(label + ": failed audit gates: " + failed.join(", "));
  }
  return report;
}

function metric(report, name) {
  const value = report.browserRuntimeMetrics?.[name];
  if (!Number.isFinite(value) || value <= 0) fail("missing or invalid metric " + name);
  return value / (report.liveFeed.auditElapsedMs / 60_000);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function reductionPct(baseline, candidate) {
  return Number(((baseline - candidate) / baseline * 100).toFixed(2));
}

function summarize(report) {
  const samples = report.liveFeed.scalarSeries || [];
  const restSamples = samples.filter(sample =>
    sample.homeostasisDiagnostics?.mode === "RESTORATIVE_QUIESCENCE");
  const finalHomeostasisSteps = samples.at(-1)?.homeostasisDiagnostics?.stepCount ?? null;
  const selectorViolations = restSamples.filter(sample =>
    sample.selectorDiagnostics?.hasUsefulWork !== false).length;
  return {
    commitSha: report.commitSha,
    auditElapsedMs: report.liveFeed.auditElapsedMs,
    taskCpuSecondsPerMinute: Number(metric(report, "taskDurationSeconds").toFixed(4)),
    scriptCpuSecondsPerMinute: Number(metric(report, "scriptDurationSeconds").toFixed(4)),
    threadTimeSecondsPerMinute: Number.isFinite(report.browserRuntimeMetrics.threadTimeSeconds)
      ? Number((report.browserRuntimeMetrics.threadTimeSeconds /
        (report.liveFeed.auditElapsedMs / 60_000)).toFixed(4))
      : null,
    jsHeapUsedStartBytes: report.browserRuntimeMetrics.jsHeapUsedStartBytes,
    jsHeapUsedEndBytes: report.browserRuntimeMetrics.jsHeapUsedEndBytes,
    thoughtChains: report.liveFeed.thoughtChainCount,
    thoughtChainsPerMinute: Number((report.liveFeed.thoughtChainCount /
      (report.liveFeed.auditElapsedMs / 60_000)).toFixed(3)),
    actionEvents: report.liveFeed.actionEvents,
    graphNodeGrowth: report.deltas.graphNodes,
    hierarchicalNodeGrowth: report.deltas.hierarchicalNodes,
    wisdomDelta: report.deltas.wisdom,
    qaAssessmentCount: report.liveFeed.qaAssessmentCount,
    qaSkippedSummaryCount: report.liveFeed.qaSkippedSummaryCount,
    restSamples: restSamples.length,
    restSelectorViolations: selectorViolations,
    finalHomeostasisStepCount: finalHomeostasisSteps,
    pageErrors: report.pageErrors.length,
    requestFailures: report.requestFailures.length,
    badResponses: report.badResponses.length,
    bufferOverflow: report.liveFeed.bufferOverflow,
    channelOverflow: Object.values(report.liveFeed.channelOverflow || {}).reduce((sum, value) => sum + value, 0),
    gates: report.gates,
  };
}

const reports = {
  baseline1: loadReport("baseline-1", reportPaths.baseline1, baselineSha, false),
  candidate1: loadReport("candidate-1", reportPaths.candidate1, candidateSha, true),
  candidate2: loadReport("candidate-2", reportPaths.candidate2, candidateSha, true),
  baseline2: loadReport("baseline-2", reportPaths.baseline2, baselineSha, false),
};
const summaries = Object.fromEntries(
  Object.entries(reports).map(([key, report]) => [key, summarize(report)])
);

function assertCommonSafety(label, report) {
  if (report.pageErrors.length || report.requestFailures.length || report.badResponses.length) {
    fail(label + ": browser errors, failed requests, or bad responses detected");
  }
  if (report.liveFeed.bufferOverflow !== 0 ||
      Object.values(report.liveFeed.channelOverflow || {}).some(value => value !== 0)) {
    fail(label + ": telemetry buffer overflow detected");
  }
  if (report.liveFeed.qaAssessmentCount !== 0 ||
      report.liveFeed.qaSkippedSummaryCount !== report.liveFeed.thoughtChainCount) {
    fail(label + ": unexpected proposition-QA disposition for idle narrative summaries");
  }
  if (report.deltas.wisdom !== 0) {
    fail(label + ": idle-only workload changed wisdom (" + report.deltas.wisdom + ")");
  }
  if (!report.gates.noUnfoundedVerificationClaims ||
      !report.gates.observationReadOnly) {
    fail(label + ": epistemic or read-only safety gate failed");
  }
}
for (const [label, report] of Object.entries(reports)) assertCommonSafety(label, report);

const baselineReports = [reports.baseline1, reports.baseline2];
const candidateReports = [reports.candidate1, reports.candidate2];
for (const [index, report] of baselineReports.entries()) {
  const samples = report.liveFeed.scalarSeries || [];
  if (!samples.length ||
      samples.some(sample => sample.homeostasisDiagnostics?.stepCount !== 0) ||
      samples.some(sample => sample.homeostasisDiagnostics?.mode === "RESTORATIVE_QUIESCENCE")) {
    fail("baseline-" + (index + 1) +
      ": control unexpectedly ran homeostasis cycles or entered restorative quiescence");
  }
}
for (const [index, report] of candidateReports.entries()) {
  const samples = report.liveFeed.scalarSeries || [];
  const restSamples = samples.filter(sample =>
    sample.homeostasisDiagnostics?.mode === "RESTORATIVE_QUIESCENCE");
  if (restSamples.length === 0 ||
      restSamples.some(sample => sample.selectorDiagnostics?.hasUsefulWork !== false)) {
    fail("candidate-" + (index + 1) + ": restorative selector-yield invariant was not observed");
  }
  const last = samples.at(-1);
  if (last?.homeostasisDiagnostics?.stepCount !== report.liveFeed.thoughtChainCount) {
    fail("candidate-" + (index + 1) +
      ": homeostasis work count differs from completed thought chains");
  }
}

const baselineTaskCpu = [
  summaries.baseline1.taskCpuSecondsPerMinute,
  summaries.baseline2.taskCpuSecondsPerMinute,
];
const candidateTaskCpu = [
  summaries.candidate1.taskCpuSecondsPerMinute,
  summaries.candidate2.taskCpuSecondsPerMinute,
];
const baselineScriptCpu = [
  summaries.baseline1.scriptCpuSecondsPerMinute,
  summaries.baseline2.scriptCpuSecondsPerMinute,
];
const candidateScriptCpu = [
  summaries.candidate1.scriptCpuSecondsPerMinute,
  summaries.candidate2.scriptCpuSecondsPerMinute,
];

const pair1ReductionPct = reductionPct(baselineTaskCpu[0], candidateTaskCpu[0]);
const pair2ReductionPct = reductionPct(baselineTaskCpu[1], candidateTaskCpu[1]);
const medianBaselineTaskCpu = median(baselineTaskCpu);
const medianCandidateTaskCpu = median(candidateTaskCpu);
const medianTaskCpuReductionPct = reductionPct(medianBaselineTaskCpu, medianCandidateTaskCpu);
const medianScriptCpuRegressionPct = Number(
  ((median(candidateScriptCpu) - median(baselineScriptCpu)) /
    median(baselineScriptCpu) * 100).toFixed(2)
);

const decisionRules = {
  minimumMedianTaskCpuReductionPct: 10,
  minimumEachPairTaskCpuReductionPct: 5,
  maximumMedianScriptCpuRegressionPct: 5,
  requiredReplicatesPerArm: 2,
  sequence: ["baseline-1", "candidate-1", "candidate-2", "baseline-2"],
};
const candidateClearlyBetter =
  medianTaskCpuReductionPct >= decisionRules.minimumMedianTaskCpuReductionPct &&
  pair1ReductionPct >= decisionRules.minimumEachPairTaskCpuReductionPct &&
  pair2ReductionPct >= decisionRules.minimumEachPairTaskCpuReductionPct &&
  medianScriptCpuRegressionPct <= decisionRules.maximumMedianScriptCpuRegressionPct;

const report = {
  generatedAt: new Date().toISOString(),
  comparisonType: "counterbalanced ABBA paired sequential idle comparison",
  baselineSha,
  candidateSha,
  durationPerRunMs: requiredDurationMs,
  decisionRules,
  decision: candidateClearlyBetter ? "CANDIDATE_CLEARLY_BETTER" : "NO_CLEAR_CANDIDATE_ADVANTAGE",
  primaryMetric: "Chromium renderer main-thread TaskDuration per observed minute (CDP Performance.getMetrics)",
  secondaryMetrics: [
    "renderer ScriptDuration per observed minute",
    "thought chains per minute",
    "action events",
    "graph and hierarchical node growth",
    "JS heap used",
    "rest samples and selector yield",
    "page/request errors, telemetry overflow and epistemic integrity",
  ],
  sessions: summaries,
  comparisons: {
    pair1TaskCpuReductionPct: pair1ReductionPct,
    pair2TaskCpuReductionPct: pair2ReductionPct,
    medianBaselineTaskCpuSecondsPerMinute: Number(medianBaselineTaskCpu.toFixed(4)),
    medianCandidateTaskCpuSecondsPerMinute: Number(medianCandidateTaskCpu.toFixed(4)),
    medianTaskCpuReductionPct,
    medianScriptCpuRegressionPct,
    medianBaselineThoughtChainsPerMinute: Number(median([
      summaries.baseline1.thoughtChainsPerMinute,
      summaries.baseline2.thoughtChainsPerMinute,
    ]).toFixed(3)),
    medianCandidateThoughtChainsPerMinute: Number(median([
      summaries.candidate1.thoughtChainsPerMinute,
      summaries.candidate2.thoughtChainsPerMinute,
    ]).toFixed(3)),
  },
  candidateClearlyBetter,
  mergeGate: candidateClearlyBetter ? "PASS" : "FAIL_NO_CLEAR_IMPROVEMENT",
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
if (!candidateClearlyBetter) process.exitCode = 1;
