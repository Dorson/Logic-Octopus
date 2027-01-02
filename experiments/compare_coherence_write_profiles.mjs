#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const [profileOnePath, profileTwoPath, outputPath] = process.argv.slice(2);
if (!profileOnePath || !profileTwoPath || !outputPath) {
  console.error("Usage: node compare_coherence_write_profiles.mjs <profile-1.json> <profile-2.json> <output.json>");
  process.exit(2);
}

function readReport(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function sourceGroup(stack = "") {
  const value = String(stack);
  if (/GoalManager|completeGoal/.test(value)) return "GOAL_MANAGER";
  if (/GlobalWorkspaceOrchestrator|updateWorkspace|globalWorkspace/.test(value)) return "GLOBAL_WORKSPACE";
  if (/CognitionManager|metaReasoning|MEDITATE/.test(value)) return "COGNITION_MANAGER";
  if (/SyntaxFlywheel/.test(value)) return "SYNTAX_FLYWHEEL";
  if (/DreamingEngine|Syntax Reconstruction/.test(value)) return "DREAMING_ENGINE";
  if (/PersistenceManager/.test(value)) return "PERSISTENCE";
  return "OTHER_OR_BUNDLED_CALLSITE";
}

function summarize(file) {
  const report = readReport(file);
  const live = report.liveFeed || {};
  const trace = live.coherenceWriteAudit || {};
  const records = Array.isArray(trace.records) ? trace.records : [];
  const bySource = {};
  const byStack = new Map();

  for (const record of records) {
    const group = sourceGroup(record.sourceStack);
    const entry = bySource[group] || (bySource[group] = {
      writes: 0,
      increases: 0,
      decreases: 0,
      netDelta: 0,
      absoluteDelta: 0,
      validatedEvidenceReceiptWrites: 0,
    });
    entry.writes += 1;
    const delta = Number.isFinite(record.delta) ? record.delta : 0;
    if (delta > 0) entry.increases += 1;
    if (delta < 0) entry.decreases += 1;
    entry.netDelta = Number((entry.netDelta + delta).toFixed(6));
    entry.absoluteDelta = Number((entry.absoluteDelta + Math.abs(delta)).toFixed(6));
    if ((record.validatedEvidenceEventCount || 0) > 0) entry.validatedEvidenceReceiptWrites += 1;

    const stackKey = String(record.sourceStack || "stack-unavailable")
      .split("\n").slice(0, 4).join("\n");
    const prior = byStack.get(stackKey) || { writes: 0, netDelta: 0, example: record };
    prior.writes += 1;
    prior.netDelta = Number((prior.netDelta + delta).toFixed(6));
    byStack.set(stackKey, prior);
  }

  const events = Array.isArray(live.allEvents) ? live.allEvents : [];
  const goalCompletions = events.filter((event) =>
    event.type === "GOAL" && /Goal Completed:/i.test(event.msg || "")
  ).length;
  const globalWorkspaceIgnitions = events.filter((event) =>
    event.type === "META" && /Global Workspace: Ignition/i.test(event.msg || "")
  ).length;
  const validatedEvidenceEvents = events.filter((event) =>
    event.type === "EVIDENCE" && /\[Validated Evidence Event\]/i.test(event.msg || "")
  ).length;

  const first = live.scalarSeries?.[0] || {};
  const last = live.scalarSeries?.at(-1) || {};
  const metric = last.metaprocessMetrics || {};

  const validation = {
    productionRuntimeShaPinned: report.commitSha === process.env.RUNTIME_SHA,
    expectedObservationDuration: report.auditDurationMs >= 300000,
    allAuditGatesPassed: Object.values(report.gates || {}).every(Boolean),
    browserAndNetworkClean:
      (report.pageErrors || []).length === 0 &&
      (report.requestFailures || []).length === 0 &&
      (report.badResponses || []).length === 0,
    coherenceObserverInstalled: trace.installed === true,
    coherenceObserverNoDroppedWrites: trace.overflow === 0,
    coherentValueTracePresent: records.length > 0,
    sysLogBufferNoOverflow: live.bufferOverflow === 0,
  };

  return {
    file,
    generatedAt: report.generatedAt,
    runtimeSha: report.commitSha,
    workflowHarnessSha: report.workflowSha,
    auditDurationMs: report.auditDurationMs,
    bootTimeMs: report.bootTimeMs,
    validation,
    passed: Object.values(validation).every(Boolean),
    agentCoherence: {
      initial: first.coherence ?? null,
      final: last.coherence ?? null,
      delta: Number.isFinite(first.coherence) && Number.isFinite(last.coherence)
        ? Number((last.coherence - first.coherence).toFixed(5))
        : null,
    },
    metaprocessStructure: {
      finalCoherence: metric.coherence ?? null,
      finalEntropy: metric.entropy ?? null,
      finalDensity: metric.density ?? null,
      finalNovelty: metric.novelty ?? null,
      finalResonance: metric.resonance ?? null,
    },
    cognition: {
      thoughtChains: live.thoughtChainCount ?? null,
      thoughtChainStatuses: live.thoughtChains?.statusCounts ?? null,
      qaAssessments: live.qaAssessmentCount ?? null,
      qaSkippedNarrativeSummaries: live.qaSkippedSummaryCount ?? null,
      verifyPending: live.verifyPendingCount ?? null,
      internalSupport: live.internalSupportCount ?? null,
      wisdomDelta: report.deltas?.wisdom ?? null,
      graphNodeDelta: report.deltas?.graphNodes ?? null,
      goalCompletions,
      globalWorkspaceIgnitions,
      validatedEvidenceEvents,
    },
    coherenceWrites: {
      installed: trace.installed === true,
      initialValue: trace.initialValue ?? null,
      writeCount: records.length,
      droppedWrites: trace.overflow ?? null,
      bySource,
      topCallStacks: [...byStack.entries()]
        .map(([stack, value]) => ({ stack, writes: value.writes, netDelta: value.netDelta }))
        .sort((a, b) => b.writes - a.writes)
        .slice(0, 20),
      examples: records.slice(0, 50),
    },
  };
}

const one = summarize(profileOnePath);
const two = summarize(profileTwoPath);
const result = {
  status: one.passed && two.passed ? "PASS_TWO_FRESH_CURRENT_MAIN_PROFILES" : "FAIL_DIAGNOSTIC_VALIDATION",
  protocol: {
    design: "Two independent fresh Chromium profiles; same pinned production runtime source; prompt-free five-minute idle observation; pass-through coherence setter instrumentation.",
    productionRuntimeSha: process.env.RUNTIME_SHA || null,
    productionSourcesChanged: false,
    instrumentationChangesAssignedValues: false,
    observerAddsSynchronousInstrumentationOverhead: true,
    interpretation: "This is a repeated current-main diagnostic, not an A/B or a cognitive capability score.",
  },
  profiles: [one, two],
  repeatedWriterGroups: [...new Set([
    ...Object.keys(one.coherenceWrites.bySource),
    ...Object.keys(two.coherenceWrites.bySource),
  ])].sort(),
};
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify({
  status: result.status,
  runtimeSha: result.protocol.productionRuntimeSha,
  profiles: result.profiles.map((profile) => ({
    generatedAt: profile.generatedAt,
    passed: profile.passed,
    agentCoherence: profile.agentCoherence,
    metaprocessStructure: profile.metaprocessStructure,
    cognition: profile.cognition,
    coherenceWrites: {
      writeCount: profile.coherenceWrites.writeCount,
      droppedWrites: profile.coherenceWrites.droppedWrites,
      bySource: profile.coherenceWrites.bySource,
    },
    validation: profile.validation,
  })),
  output: outputPath,
}, null, 2));
if (result.status !== "PASS_TWO_FRESH_CURRENT_MAIN_PROFILES") process.exitCode = 1;
