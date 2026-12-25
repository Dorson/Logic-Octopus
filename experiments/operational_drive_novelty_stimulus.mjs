#!/usr/bin/env node
/**
 * Test-only characterization of live operational curiosity/boredom under
 * matched explicit-task controls with and without bounded novel factual inputs.
 * One unchanged production build, six fresh Chromium contexts, three matched
 * pairs, three-minute observation windows.
 *
 * Each session admits the same ledger-owned planning task, then a common
 * preconditioning fact. The control arm repeats that fact; the novelty arm
 * submits four fictional assertions through the real AgentCore.handleUser path.
 * External actions/tool calls and persistence are suppressed in both arms.
 *
 * This records novelty/stress inputs, drive/controller events, selector
 * outputs and scheduler decisions. It also checks that the graph novelty
 * baseline waits for the single shared AgentCore/Metaprocess environment mapper.
 * It does not infer task completion, verified learning, or intelligence from
 * activity or graph growth.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const URL = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const SOURCE_SHA = process.env.COGNITIVE_SOURCE_SHA || "";
const BASE_SOURCE_SHA = process.env.COGNITIVE_BASE_SOURCE_SHA || "";
const HARNESS_SHA = process.env.COGNITIVE_HARNESS_SHA || "";
const LOCK_SHA = process.env.COGNITIVE_DEPENDENCY_LOCK_SHA256 || "";
const DURATION_MS = Math.max(120_000, Math.min(240_000, Number(process.env.OPERATIONAL_DRIVE_OBSERVE_MS || 180_000)));
const SAMPLE_MS = 1_000;
const DRIVE_POLL_MS = 250;
const PREPARATION_SETTLE_MS = 20_000;
const STIMULUS_OFFSETS_MS = [10_000, 50_000, 90_000, 130_000];
const OUTPUT = process.env.OPERATIONAL_DRIVE_REPORT_OUT ||
  "artifacts/operational-drive-novelty-stimulus/operational-drive-novelty-stimulus.json";

const BASELINE_FACT = "The Amber Archive measures pressure in kilopascals.";
const BASELINE_QUESTION = "Does amber archive measure pressure?";
const NOVEL_FACTS = [
  { text: "The Amber Archive measures quillstone drift in velor units.", question: "Does amber archive measure quillstone drift?" },
  { text: "The Amber Archive measures sable resonance in cinder units.", question: "Does amber archive measure sable resonance?" },
  { text: "The Amber Archive measures vesper charge in lumen units.", question: "Does amber archive measure vesper charge?" },
  { text: "The Amber Archive measures morrow flux in tivra units.", question: "Does amber archive measure morrow flux?" },
];

const TASK =
  "Create an evidence-based technical plan covering the fictional Amber Archive service. " +
  "Include its objective and constraints, backup and restore checks, a staged rollout with a canary, " +
  "monitoring signals and explicit rollback criteria, and a final verification checklist. " +
  "Keep this as my active user task and continue investigating it autonomously. " +
  "This is planning only: do not claim that any action, deployment, backup, or verification has been executed.";

const TRIALS = [
  { pair: 1, arm: "task-control" }, { pair: 1, arm: "task-novelty" },
  { pair: 2, arm: "task-novelty" }, { pair: 2, arm: "task-control" },
  { pair: 3, arm: "task-control" }, { pair: 3, arm: "task-novelty" },
];

const allErrors = { pageErrors: [], consoleErrors: [], requestFailures: [], badResponses: [] };
const reports = [];

const safe = (value, limit = 500) => String(value ?? "").replace(/\u0000/g, "").slice(0, limit);
const mean = values => {
  const valid = values.filter(Number.isFinite);
  return valid.length ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(5)) : null;
};
const percentile = (values, p) => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))].toFixed(5)) : null;
};

function summarize(run) {
  const samples = run.samples || [];
  const selections = run.selections || [];
  // ACTIVE_GOAL alone is not task proof: internal goals use the same producer.
  // Count only selector candidates backed by authenticated task IDs.
  const taskBound = selections.filter(item =>
    Array.isArray(item.provenance?.taskIds) && item.provenance.taskIds.length > 0
  );
  const observationSamples = samples.filter(item => Number.isFinite(item.observationMs));
  const cur = observationSamples.map(item => item.operational?.curiosity).filter(Number.isFinite);
  const bor = observationSamples.map(item => item.operational?.boredom).filter(Number.isFinite);
  const emoCur = observationSamples.map(item => item.affective?.curiosity).filter(Number.isFinite);
  const emoBor = observationSamples.map(item => item.affective?.boredom).filter(Number.isFinite);
  const intrinsic = observationSamples.map(item => item.intrinsic?.curiosity).filter(Number.isFinite);
  const novelty = observationSamples.map(item => item.metaprocess?.novelty).filter(Number.isFinite);
  const surprise = observationSamples.map(item => item.metaprocess?.surprise).filter(Number.isFinite);
  const affectiveStress = observationSamples.map(item => item.affective?.stress).filter(Number.isFinite);
  const valence = observationSamples.map(item => item.affective?.valence).filter(Number.isFinite);
  const graphNodes = observationSamples.map(item => item.runtime?.graphNodes).filter(Number.isFinite);
  const graphNodeAdds = run.graphNodeAddEvents || [];
  const structuredFactNodeAdds = graphNodeAdds.filter(item => item.sourceCategory === "structured-user-fact");
  const environmentMappingNodeAdds = graphNodeAdds.filter(item => item.sourceCategory === "environment-mapping");
  const environmentMappingNodeAddsAfterBaseline = Number.isFinite(run.metricBaselinePrimedAtMs)
    ? environmentMappingNodeAdds.filter(item => item.t > run.metricBaselinePrimedAtMs).length
    : environmentMappingNodeAdds.length;
  const graphAddsBySource = (run.graphNodeAddCountsBySource || {});
  const graphAddsByCaller = (run.graphNodeAddCountsByCaller || {});
  const align = selections.map(item => item.taskContextAlignment).filter(Number.isFinite);
  const eventsBySource = {};
  for (const event of run.driveEvents || []) {
    const key = event.reason || event.source || event.operation || "unknown";
    eventsBySource[key] = (eventsBySource[key] || 0) + 1;
  }
  const taskSamples = samples.filter(item => item.explicitTaskGoalCount > 0).length;
  return {
    trialId: run.trialId,
    pair: run.pair,
    arm: run.arm,
    status: run.status,
    durationMs: run.durationMs ?? null,
    bootTimeMs: run.bootTimeMs ?? null,
    bootPromiseState: run.bootPromiseState ?? null,
    taskPromptSent: run.taskPromptSent === true,
    taskReplyObserved: run.taskReplyObserved === true,
    taskAdmissionEvidence: run.taskAdmissionEvidence || null,
    taskPlannerAdapter: run.taskPlannerAdapter || null,
    explicitTaskGoalObserved: run.explicitTaskGoalObserved === true,
    explicitTaskGoalSampleRate: samples.length ? Number((taskSamples / samples.length).toFixed(5)) : null,
    ledgerOwnedTaskGoalSampleRate: samples.length ? Number((
      samples.filter(sample => (sample.explicitTaskGoals || []).some(goal =>
        Array.isArray(goal.taskIds) && goal.taskIds.length > 0
      )).length / samples.length
    ).toFixed(5)) : null,
    goalCompletionAttemptCount: (run.goalCompletionAttempts || []).length,
    suppressedActionGroundings: run.suppressedActionGroundings || 0,
    suppressedActionProposals: run.suppressedActionProposals || 0,
    suppressedActionDispatches: run.suppressedActionDispatches || 0,
    taskGoalCompletionHoldRestored: run.taskGoalCompletionHoldRestored === true,
    actionStreamGuardCounters: run.actionStreamGuardCounters || {},
    actionStreamGuardsRestored: run.actionStreamGuardsRestored === true,
    toolDispatchGuardsRestored: run.toolDispatchGuardsRestored === true,
    selectorSelectionCount: selections.length,
    taskBoundSelectionCount: taskBound.length,
    schedulerDecisionCount: (run.schedulerDecisions || []).length,
    schedulerSelectedTaskCounts: (run.schedulerDecisions || []).reduce((counts, item) => {
      const key = item.selectedType || "UNSELECTED";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    schedulerGoalExecutionRate: (run.schedulerDecisions || []).length
      ? Number(((run.schedulerDecisions || []).filter(item => item.selectedType === "GOAL_EXECUTION").length /
        run.schedulerDecisions.length).toFixed(5))
      : null,
    schedulerTaskOwnedGoalDecisionRate: (run.schedulerDecisions || []).length
      ? Number(((run.schedulerDecisions || []).filter(item =>
          (item.currentGoalTaskIds || []).length > 0
        ).length / run.schedulerDecisions.length).toFixed(5))
      : null,
    observationSampleCount: observationSamples.length,
    uiMetricsEventCount: (run.uiMetrics || []).length,
    uiMetricsCuriosityMean: mean((run.uiMetrics || []).map(item => item.telemetry?.curiosity)),
    uiMetricsBoredomMean: mean((run.uiMetrics || []).map(item => item.telemetry?.boredom)),
    uiTelemetryOperationalCuriosityMismatchCount: (run.uiMetrics || []).filter(item =>
      Number.isFinite(item.telemetry?.curiosity) && Number.isFinite(item.operational?.curiosity) &&
      Math.abs(item.telemetry.curiosity - item.operational.curiosity) > 1e-9
    ).length,
    uiTelemetryOperationalBoredomMismatchCount: (run.uiMetrics || []).filter(item =>
      Number.isFinite(item.telemetry?.boredom) && Number.isFinite(item.operational?.boredom) &&
      Math.abs(item.telemetry.boredom - item.operational.boredom) > 1e-9
    ).length,
    taskBoundSelectionRate: selections.length ? Number((taskBound.length / selections.length).toFixed(5)) : null,
    selectedProducers: selections.reduce((counts, item) => {
      const key = item.provenance?.producer || "UNATTRIBUTED";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    meanTaskContextAlignment: mean(align),
    medianTaskContextAlignment: percentile(align, 0.5),
    operationalCuriosity: { mean: mean(cur), p10: percentile(cur, 0.1), p50: percentile(cur, 0.5), p90: percentile(cur, 0.9) },
    operationalBoredom: { mean: mean(bor), p10: percentile(bor, 0.1), p50: percentile(bor, 0.5), p90: percentile(bor, 0.9) },
    affectiveModel: {
      meanCuriosity: mean(observationSamples.map(item => item.affective?.curiosity)),
      meanBoredom: mean(observationSamples.map(item => item.affective?.boredom)),
      meanStress: mean(affectiveStress),
      meanValence: mean(valence),
    },
    metaprocessNovelty: {
      sampleCount: novelty.length,
      mean: mean(novelty),
      p50: percentile(novelty, 0.5),
      p90: percentile(novelty, 0.9),
      max: novelty.length ? Math.max(...novelty) : null,
    },
    metaprocessSurprise: { mean: mean(surprise), max: surprise.length ? Math.max(...surprise) : null },
    graphNodeDeltaDuringObservation: graphNodes.length >= 2 ? graphNodes.at(-1) - graphNodes[0] : null,
    graphNodeAddEventCount: graphNodeAdds.length,
    graphNodeAddEventDroppedCount: run.graphNodeAddEventDroppedCount || 0,
    structuredFactGraphNodeAddCount: structuredFactNodeAdds.length,
    graphNodeAddsBySource: graphAddsBySource,
    graphNodeAddsByCaller: graphAddsByCaller,
    graphNodeAddEvents: graphNodeAdds,
    environmentMappingReady: run.environmentMappingReady === true,
    metricBaselineInitialized: run.metricBaselineInitialized === true,
    environmentMappingReadyAtMs: run.environmentMappingReadyAtMs ?? null,
    metricBaselinePrimedAtMs: run.metricBaselinePrimedAtMs ?? null,
    metricBaselineNodeCount: run.metricBaselineNodeCount ?? null,
    environmentMapperInstanceCount: run.environmentMapperInstanceCount ?? null,
    environmentMapperCompletedCount: run.environmentMapperCompletedCount ?? null,
    environmentMapperIsShared: run.environmentMapperIsShared === true,
    environmentMappingNodeAddEventCount: environmentMappingNodeAdds.length,
    environmentMappingNodeAddsAfterBaseline,
    stimulusCount: (run.stimuli || []).length,
    storedStimulusCount: (run.stimuli || []).filter(item => item.stored && item.memoryConfirmed).length,
    persistenceSaveAttemptCount: run.persistenceSaveAttempts || 0,
    persistenceWriteGuardRestored: run.persistenceWriteGuardRestored === true,
    intrinsicDriveEngineCuriosity: {
      mean: mean(observationSamples.map(item => item.intrinsic?.curiosity)),
      sampleCount: observationSamples.length,
    },
    operationalAffectiveCuriosityDivergenceSamples: samples.filter(x =>
      Number.isFinite(x.operational?.curiosity) && Number.isFinite(x.affective?.curiosity) &&
      Math.abs(x.operational.curiosity - x.affective.curiosity) > 1e-9).length,
    operationalAffectiveBoredomDivergenceSamples: samples.filter(x =>
      Number.isFinite(x.operational?.boredom) && Number.isFinite(x.affective?.boredom) &&
      Math.abs(x.operational.boredom - x.affective.boredom) > 1e-9).length,
    driveEventCount: (run.driveEvents || []).length,
    driveEventCountsByReason: eventsBySource,
    driveEventSequenceGapCount: run.driveEventSequenceGapCount || 0,
    thoughtChainCount: run.thoughtChainCount || 0,
    qaAssessmentCount: run.qaAssessmentCount || 0,
    qaSkippedCount: run.qaSkippedCount || 0,
    actionCounterEventCount: run.actionCounterEventCount || 0,
    observerDroppedEvents: run.observerDroppedEvents || 0,
    schedulerDecisions: run.schedulerDecisions || [],
    uiMetrics: run.uiMetrics || [],
    actionStreamGuardCounters: run.actionStreamGuardCounters || {},
    actionStreamGuardsRestored: run.actionStreamGuardsRestored === true,
    toolDispatchAttemptCount: run.toolDispatchAttemptCount || 0,
    toolDispatchAttemptNames: (run.toolDispatchAttempts || []).reduce((counts, item) => {
      const key = item.name || "UNKNOWN";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    toolDispatchGuardsRestored: run.toolDispatchGuardsRestored === true,
    hooks: run.hooks || {},
    browser: run.browser || {},
    limitations: [
      "A selected inquiry is not an executed action or completed user task.",
      "Task alignment and internal goal fields are descriptive signals, not independent proof of task quality.",
      "Thought-chain counts and QA skips are not learning or intelligence scores.",
      "No independent evaluator grades the plan's completeness or technical correctness.",
    ],
  };
}

async function observeTrial(browser, trial, order) {
  const trialId = "pair-" + trial.pair + "-" + trial.arm;
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const errors = { pageErrors: [], consoleErrors: [], requestFailures: [], badResponses: [] };
  page.on("pageerror", error => errors.pageErrors.push(safe(error?.stack || error?.message)));
  page.on("console", message => {
    if (message.type() === "error") {
      const value = safe(message.text());
      if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) errors.consoleErrors.push(value);
    }
  });
  page.on("requestfailed", request => {
    if (request.url().startsWith(URL)) {
      errors.requestFailures.push({ url: safe(request.url(), 300), error: safe(request.failure()?.errorText, 300) });
    }
  });
  page.on("response", response => {
    if (response.status() >= 400 && response.url().startsWith(URL)) {
      errors.badResponses.push({ status: response.status(), url: safe(response.url(), 300) });
    }
  });

  const run = {
    trialId, pair: trial.pair, arm: trial.arm, order,
    status: "INCOMPLETE", samples: [], selections: [], candidateBatches: [],
    driveEvents: [], busEvents: [], stimuli: [], graphNodeAddEvents: [],
    graphNodeAddCountsBySource: {}, graphNodeAddCountsByCaller: {},
    graphNodeAddEventDroppedCount: 0, driveEventSequenceGapCount: 0,
    observerDroppedEvents: 0, taskPromptSent: false, taskReplyObserved: false,
    explicitTaskGoalObserved: false, browser: errors, persistenceSaveAttempts: 0,
    environmentMappingReady: false, metricBaselineInitialized: false,
    environmentMappingReadyAtMs: null, metricBaselinePrimedAtMs: null,
    metricBaselineNodeCount: null, environmentMapperInstanceCount: null,
    environmentMapperCompletedCount: null,
  };

  try {
    await page.addInitScript(() => {
      try { localStorage.setItem("enableSwarm", "false"); } catch {}
    });
    const response = await page.goto(URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
    if (!response || response.status() >= 400) throw new Error("Preview navigation failed: HTTP " + (response?.status() ?? "missing"));

    await page.waitForFunction(() => Boolean(
      window.Octopus && window.Octopus._booted === true &&
      typeof window.Octopus.handleUser === "function" && window.Octopus.bus &&
      document.getElementById("user-input") && document.getElementById("btn-send")
    ), null, { timeout: 120_000 });

    run.bootPromiseState = await page.evaluate(async () => {
      const promise = window.Octopus?.bootPromise;
      if (!promise || typeof promise.then !== "function") return "not-exposed";
      return Promise.race([
        promise.then(() => "settled").catch(() => "rejected"),
        new Promise(resolve => setTimeout(() => resolve("timed-out"), 60_000)),
      ]);
    });
    run.bootTimeMs = await page.evaluate(() => {
      const navigationEntry = performance.getEntriesByType("navigation")[0];
      return Number((performance.now() - (navigationEntry?.startTime ?? 0)).toFixed(3));
    });

    run.hooks = await page.evaluate(limits => {
      const agent = window.Octopus;
      const selector = agent?.thoughtSelector;
      const controller = agent?.operationalDriveController;
      const manager = agent?.metaprocess?.goalManager || agent?.goalManager;
      const actionStream = agent?.actionStream;
      const toolForge = agent?.ToolForge;
      const cognitiveManager = agent?.cognition;
      const actorCritic = cognitiveManager?.rl;
      const cap = window.__operationalDriveTaskTrace = {
        startedAt: performance.now(),
        phase: "setup",
        observationStartAt: null,
        stimuli: [],
        graphAddSequence: 0,
        graphAddCallCount: 0,
        graphNodeAddEvents: [],
        graphNodeAddCountsBySource: {},
        graphNodeAddCountsByCaller: {},
        graphNodeAddEventDroppedCount: 0,
        environmentMappingReadyAt: null,
        metricBaselinePrimedAt: null,
        metricBaselineNodeCount: null,
        environmentMapperInstanceCount: null,
        environmentMapperCompletedCount: null,
        readinessWaitMs: null,
        persistenceSaveAttempts: 0,
        samples: [], selections: [], candidateBatches: [], driveEvents: [], busEvents: [],
        schedulerDecisions: [], uiMetrics: [],
        toolDispatchAttempts: [], toolDispatchAttemptCount: 0,
        dropped: {
          samples: 0, selections: 0, candidateBatches: 0, driveEvents: 0, busEvents: 0,
          schedulerDecisions: 0, uiMetrics: 0, toolDispatchAttempts: 0,
        },
        driveEventSequenceGapCount: 0,
        lastDriveSequence: controller?.getDiagnostics?.().sequence ?? 0,
        thoughtChainCount: 0, qaAssessmentCount: 0, qaSkippedCount: 0, actionCounterEventCount: 0,
        hooks: {
          controller: typeof controller?.getDiagnostics === "function",
          selector: typeof selector?.selectNextInquiry === "function",
          gather: typeof selector?.gatherCandidateInquiries === "function",
          provenance: typeof selector?.getCandidateProvenance === "function",
          goalManager: Array.isArray(manager?.goals),
          taskLedger: typeof agent?.userTaskLedger?.getTaskProvenanceForGoal === "function",
          cognitionScheduler: typeof actorCritic?.evaluatePolicy === "function",
          actionStreamPassiveGuards: ["groundGoalToAction", "proposeNextAction", "executeActionStream"]
            .every(name => typeof actionStream?.[name] === "function"),
          toolForgePassiveGuard: typeof toolForge?.use === "function",
          persistenceWriteGuard: typeof agent?.persistence?.saveDirty === "function",
          graphMutationObserver: typeof agent?.graph?.add === "function" &&
            typeof agent?.graph?.addNeighbor === "function",
          bus: typeof agent?.bus?.on === "function",
        },
      };
      if (!cap.hooks.controller || !cap.hooks.selector || !cap.hooks.gather ||
          !cap.hooks.provenance || !cap.hooks.goalManager ||
          !cap.hooks.cognitionScheduler || !cap.hooks.actionStreamPassiveGuards ||
          !cap.hooks.toolForgePassiveGuard || !cap.hooks.persistenceWriteGuard ||
          !cap.hooks.graphMutationObserver || !cap.hooks.bus) return cap.hooks;

      const bounded = (key, item, limit, dropKey) => {
        if (cap[key].length >= limit) cap.dropped[dropKey]++;
        else cap[key].push(item);
      };
      // Both arms are passive observations: preserve actual scheduler/selector
      // decisions but block action grounding and tool dispatch identically.
      const actionGuardMethods = ["groundGoalToAction", "proposeNextAction", "executeActionStream"];
      const actionGuard = {
        stream: actionStream,
        methods: [],
        originals: {},
        descriptors: {},
        counters: { groundGoalToAction: 0, proposeNextAction: 0, executeActionStream: 0 },
      };
      for (const methodName of actionGuardMethods) {
        if (typeof actionStream?.[methodName] !== "function") continue;
        actionGuard.methods.push(methodName);
        actionGuard.originals[methodName] = actionStream[methodName];
        actionGuard.descriptors[methodName] = Object.getOwnPropertyDescriptor(actionStream, methodName);
        actionStream[methodName] = function(...args) {
          actionGuard.counters[methodName]++;
          if (methodName === "executeActionStream") {
            return Promise.resolve({ executed: false, deferred: true, reason: "passive_observation_test" });
          }
          return null;
        };
      }
      window.__operationalDriveActionGuard = actionGuard;

      // ToolForge has a direct dispatch path outside ActionStreamEngine
      // (for example ACTIVE_INFERENCE and autonomic sensory sweeps). Block those
      // dispatches in both arms and record only the attempted tool name and
      // argument shape, so the observation cannot perform tool side effects.
      const toolUseOriginal = toolForge.use;
      const toolUseDescriptor = Object.getOwnPropertyDescriptor(toolForge, "use");
      toolForge.use = async function(name, args, options = {}) {
        cap.toolDispatchAttemptCount++;
        bounded("toolDispatchAttempts", {
          t: Math.round(performance.now() - cap.startedAt),
          name: String(name ?? "").slice(0, 120),
          argumentType: args === null ? "null" : Array.isArray(args) ? "array" : typeof args,
          argumentLength: typeof args === "string" ? args.length : null,
          transactional: options?.transactional === true,
          blockedByTestHarness: true,
        }, limits.maxToolDispatchAttempts, "toolDispatchAttempts");
        if (options?.transactional) {
          return {
            result: "Passive observation: transactional tool invocation suppressed by test harness.",
            rollback: null,
            error: true,
            blockedByTestHarness: true,
          };
        }
        return "";
      };
      window.__operationalDriveToolGuard = {
        toolForge, original: toolUseOriginal, descriptor: toolUseDescriptor,
      };

      // Prevent this isolated observation from writing any graph/drive snapshot
      // into IndexedDB. Knowledge ingestion remains in-memory for this browser context.
      const persistence = agent.persistence;
      const saveDirtyOriginal = persistence.saveDirty;
      const saveDirtyDescriptor = Object.getOwnPropertyDescriptor(persistence, "saveDirty");
      persistence.saveDirty = async function() {
        cap.persistenceSaveAttempts++;
        return false;
      };
      window.__operationalDrivePersistenceGuard = {
        persistence, original: saveDirtyOriginal, descriptor: saveDirtyDescriptor,
      };

      // Passive graph-node provenance observer. GraphManager.add is the common
      // insertion boundary used by structured facts and autonomous/background
      // cognition. Record only true node creations, with stack call-site and
      // active stimulus metadata; never rewrite labels, edges, or graph results.
      const graph = agent.graph;
      const graphAddOriginal = graph.add;
      const graphAddDescriptor = Object.getOwnPropertyDescriptor(graph, "add");
      graph.add = function(...args) {
        cap.graphAddCallCount++;
        const beforeSize = this.nodes?.size ?? 0;
        const result = graphAddOriginal.apply(this, args);
        const afterSize = this.nodes?.size ?? beforeSize;
        if (afterSize > beforeSize && result?.id) {
          cap.graphAddSequence++;
          const frames = (new Error("graph-node-add").stack || "").split("\n").slice(2);
          const caller = frames.find(frame =>
            !/GraphManager\.add/.test(frame) && !/\.addNode\s*\(/.test(frame)
          ) || frames[0] || "unavailable";
          const stack = frames.slice(0, 5).join(" | ").slice(0, 1_200);
          const sourceCategory = /ingestStructuredAssertion/.test(stack)
            ? "structured-user-fact"
            : /mapTools|mapFileSystem/.test(stack)
              ? "environment-mapping"
              : /crystallizeSentenceToLattice/.test(stack)
                ? "assistant-sentence"
                : /KnowledgeManager/.test(stack)
                  ? "knowledge-manager-other"
                  : "background-or-unclassified";
          const item = {
            sequence: cap.graphAddSequence,
            t: Math.round(performance.now() - cap.startedAt),
            phase: cap.phase || "unknown",
            activeStimulusIndex: cap.activeStimulus?.index ?? null,
            activeStimulusFact: cap.activeStimulus?.fact ?? null,
            label: String(result.lbl || args[0] || "").slice(0, 180),
            nodeId: String(result.id),
            graphVersion: Number.isFinite(this.version) ? this.version : null,
            sourceCategory,
            caller: String(caller).slice(0, 300),
            stack,
          };
          const sourceKey = sourceCategory;
          const callerKey = String(caller).replace(/:\d+:\d+\)?$/, "").slice(0, 240);
          cap.graphNodeAddCountsBySource[sourceKey] =
            (cap.graphNodeAddCountsBySource[sourceKey] || 0) + 1;
          cap.graphNodeAddCountsByCaller[callerKey] =
            (cap.graphNodeAddCountsByCaller[callerKey] || 0) + 1;
          if (cap.graphNodeAddEvents.length < 5_000) cap.graphNodeAddEvents.push(item);
          else cap.graphNodeAddEventDroppedCount++;
        }
        return result;
      };
      window.__operationalDriveGraphGuard = {
        graph, original: graphAddOriginal, descriptor: graphAddDescriptor,
      };

      const recordDriveEvent = (event, at = performance.now() - cap.startedAt) => {
        if (!event || !Number.isSafeInteger(event.sequence) || event.sequence <= cap.lastDriveSequence) return;
        if (event.sequence > cap.lastDriveSequence + 1) {
          cap.driveEventSequenceGapCount += event.sequence - cap.lastDriveSequence - 1;
        }
        bounded("driveEvents", {
          sequence: event.sequence,
          t: Math.round(at),
          timestamp: event.timestamp ?? null,
          drive: event.drive ?? null,
          source: event.source ?? null,
          reason: event.reason ?? null,
          operation: event.operation ?? null,
          before: event.before ?? null,
          after: event.after ?? null,
          status: event.status ?? null,
        }, limits.maxDriveEvents, "driveEvents");
        cap.lastDriveSequence = event.sequence;
      };

      // Passive wrappers timestamp the closed controller APIs immediately after
      // their production implementations commit a ledger event. The diagnostics
      // poll below remains as a sequence-gap backstop.
      for (const methodName of ["apply", "replaceSnapshot", "recordLegacyAssignment"]) {
        const original = controller[methodName];
        if (typeof original !== "function") continue;
        controller[methodName] = function(...args) {
          const result = original.apply(this, args);
          const recent = this.getDiagnostics?.().recentEvents || [];
          recordDriveEvent(recent[recent.length - 1]);
          return result;
        };
      }

      const provenance = candidate => {
        const value = selector.getCandidateProvenance(candidate);
        if (!value) return null;
        return {
          candidateId: value.candidateId ?? null,
          batchId: value.batchId ?? null,
          source: value.source ?? null,
          producer: value.producer ?? null,
          taskId: value.taskId ?? null,
          taskIds: Array.isArray(value.taskIds) ? value.taskIds.slice(0, 8) : [],
          taskGoalId: value.taskGoalId ?? null,
        };
      };

      let latestCandidates = [];
      const originalGather = selector.gatherCandidateInquiries;
      selector.gatherCandidateInquiries = function(...args) {
        const candidates = originalGather.apply(this, args);
        latestCandidates = Array.isArray(candidates) ? candidates : [];
        const producerCounts = {};
        for (const candidate of latestCandidates) {
          const meta = provenance(candidate);
          const producer = meta?.producer || "UNATTRIBUTED";
          producerCounts[producer] = (producerCounts[producer] || 0) + 1;
        }
        const taskCandidates = latestCandidates.map(candidate => ({
          candidate,
          provenance: provenance(candidate),
        })).filter(item => item.provenance?.taskIds?.length > 0);
        bounded("candidateBatches", {
          t: Math.round(performance.now() - cap.startedAt),
          count: latestCandidates.length,
          producerCounts,
          authenticatedTaskCandidateCount: taskCandidates.length,
          authenticatedTaskCandidates: taskCandidates.slice(0, 8).map(item => ({
            candidateId: item.provenance.candidateId,
            taskIds: item.provenance.taskIds,
            producer: item.provenance.producer,
            seed: String(item.candidate?.seed || "").slice(0, 240),
          })),
        }, limits.maxCandidateBatches, "candidateBatches");
        return candidates;
      };

      const originalSelect = selector.selectNextInquiry;
      selector.selectNextInquiry = function(...args) {
        const result = originalSelect.apply(this, args);
        const inquiry = result?.inquiry || null;
        const seed = String(inquiry?.rawSeed || inquiry?.seed || "");
        let match = latestCandidates.find(candidate => String(candidate?.seed || "") === seed);
        if (!match && inquiry?.concept) {
          match = latestCandidates.find(candidate => candidate?.concept &&
            String(candidate.concept) === String(inquiry.concept));
        }
        bounded("selections", {
          t: Math.round(performance.now() - cap.startedAt),
          operationalCuriosity: Number.isFinite(agent.curiosity) ? agent.curiosity : null,
          operationalBoredom: Number.isFinite(agent.boredom) ? agent.boredom : null,
          hasUsefulWork: result?.hasUsefulWork === true,
          reason: result?.reason ?? null,
          selected: inquiry ? {
            seed: String(inquiry.seed || "").slice(0, 320),
            rawSeed: seed.slice(0, 320),
            type: inquiry.type ?? null,
            concept: inquiry.concept ?? null,
            compositeScore: Number.isFinite(inquiry.compositeScore) ? inquiry.compositeScore : null,
            taskContextAlignment: Number.isFinite(inquiry.taskContextAlignment) ? inquiry.taskContextAlignment : null,
          } : null,
          provenance: match ? provenance(match) : null,
          candidateMatchFound: Boolean(match),
        }, limits.maxSelections, "selections");
        return result;
      };

      const originalEvaluatePolicy = actorCritic.evaluatePolicy;
      actorCritic.evaluatePolicy = function(stateObj, tasks, ...args) {
        const selectedType = originalEvaluatePolicy.call(this, stateObj, tasks, ...args);
        const currentGoal = manager.getCurrentGoal?.() || null;
        const taskProvenance = currentGoal && typeof agent.userTaskLedger?.getTaskProvenanceForGoal === "function"
          ? agent.userTaskLedger.getTaskProvenanceForGoal(currentGoal, manager.goals)
          : null;
        bounded("schedulerDecisions", {
          t: Math.round(performance.now() - cap.startedAt),
          state: {
            curiosity: Number.isFinite(stateObj?.curiosity) ? stateObj.curiosity : null,
            boredom: Number.isFinite(stateObj?.boredom) ? stateObj.boredom : null,
            energy: Number.isFinite(stateObj?.energy) ? stateObj.energy : null,
            stress: Number.isFinite(stateObj?.stress) ? stateObj.stress : null,
            entropy: Number.isFinite(stateObj?.entropy) ? stateObj.entropy : null,
          },
          tasks: (Array.isArray(tasks) ? tasks : []).map(task => ({
            type: task?.type || "UNKNOWN",
            heuristicScore: Number.isFinite(task?.score) ? task.score : null,
            learnedScore: Number.isFinite(task?.learnedScore) ? task.learnedScore : null,
          })),
          selectedType: selectedType || null,
          selectedPolicyProbability: Number.isFinite(this.lastPolicyProb) ? this.lastPolicyProb : null,
          selectedQValue: Number.isFinite(this.lastQValue) ? this.lastQValue : null,
          policyEntropy: Number.isFinite(this.lastEntropy) ? this.lastEntropy : null,
          currentGoal: currentGoal ? {
            id: String(currentGoal.id || "").slice(0, 100),
            description: String(currentGoal.desc || "").slice(0, 320),
            priority: Number.isFinite(currentGoal.priority) ? currentGoal.priority : null,
            explicitUserTask: currentGoal.isExplicitUserTask === true,
          } : null,
          currentGoalTaskIds: Array.isArray(taskProvenance?.taskIds) ? taskProvenance.taskIds.slice(0, 8) : [],
        }, limits.maxSchedulerDecisions, "schedulerDecisions");
        return selectedType;
      };

      const on = (name, handler) => {
        try { agent.bus.on(name, handler); } catch {}
      };
      on("SYS_LOG", event => {
        const message = String(event?.msg || "");
        if (/Thought Chain #\d+ Complete/i.test(message)) cap.thoughtChainCount++;
        if (/Thought Chain #\d+ Complete|WARN|ERROR/i.test(message)) {
          bounded("busEvents", { t: Math.round(performance.now() - cap.startedAt), kind: "SYS_LOG", type: event?.type ?? null, message: message.slice(0, 600) }, limits.maxBusEvents, "busEvents");
        }
      });
      on("SYS_METRICS", event => {
        bounded("uiMetrics", {
          t: Math.round(performance.now() - cap.startedAt),
          telemetry: {
            curiosity: Number.isFinite(event?.cu) ? event.cu : null,
            boredom: Number.isFinite(event?.bor) ? event.bor : null,
            coherence: Number.isFinite(event?.co) ? event.co : null,
            entropy: Number.isFinite(event?.ent) ? event.ent : null,
            state: event?.state ?? null,
          },
          operational: {
            curiosity: Number.isFinite(agent.curiosity) ? agent.curiosity : null,
            boredom: Number.isFinite(agent.boredom) ? agent.boredom : null,
          },
          affective: {
            curiosity: Number.isFinite(agent.emotions?.curiosity) ? agent.emotions.curiosity : null,
            boredom: Number.isFinite(agent.emotions?.boredom) ? agent.emotions.boredom : null,
          },
        }, limits.maxUiMetrics, "uiMetrics");
      });
      on("AUTONOMOUS_QA_ASSESSED", event => {
        cap.qaAssessmentCount++;
        bounded("busEvents", { t: Math.round(performance.now() - cap.startedAt), kind: "QA_ASSESSED", status: event?.verificationStatus ?? null }, limits.maxBusEvents, "busEvents");
      });
      on("AUTONOMOUS_QA_SKIPPED", event => {
        cap.qaSkippedCount++;
        bounded("busEvents", { t: Math.round(performance.now() - cap.startedAt), kind: "QA_SKIPPED", reason: event?.reason ?? null }, limits.maxBusEvents, "busEvents");
      });
      on("SYS_ACTION_COUNTER", event => {
        cap.actionCounterEventCount++;
        bounded("busEvents", { t: Math.round(performance.now() - cap.startedAt), kind: "ACTION_COUNTER", source: event?.source ?? null, operation: event?.operation ?? null, count: event?.count ?? null }, limits.maxBusEvents, "busEvents");
      });

      const drainDriveEvents = () => {
        const diagnostics = controller.getDiagnostics();
        const events = (diagnostics.recentEvents || [])
          .filter(event => Number.isSafeInteger(event.sequence) && event.sequence > cap.lastDriveSequence)
          .sort((a, b) => a.sequence - b.sequence);
        for (const event of events) recordDriveEvent(event);
      };
      const snapshot = () => {
        const diagnostics = controller.getDiagnostics();
        const goals = Array.isArray(manager.goals) ? manager.goals : [];
        const explicit = goals.filter(goal => goal?.isExplicitUserTask === true && goal.suspended !== true);
        const sampleAt = performance.now() - cap.startedAt;
        if (cap.environmentMappingReadyAt === null && Number.isFinite(agent._environmentMappingReadyAt)) {
          cap.environmentMappingReadyAt = Math.round(agent._environmentMappingReadyAt - cap.startedAt);
        }
        if (cap.metricBaselinePrimedAt === null && Number.isFinite(agent.metaprocess?._metricBaselineInitializedAt)) {
          cap.metricBaselinePrimedAt = Math.round(agent.metaprocess._metricBaselineInitializedAt - cap.startedAt);
          cap.metricBaselineNodeCount = Number.isFinite(agent.metaprocess?.lastNodeCount)
            ? agent.metaprocess.lastNodeCount
            : null;
        }
        bounded("samples", {
          t: Math.round(sampleAt),
          environmentMappingReady: agent._environmentMappingReady === true,
          metricBaselineInitialized: agent.metaprocess?._metricBaselineInitialized === true,
          phase: cap.phase || "unknown",
          observationMs: Number.isFinite(cap.observationStartAt)
            ? Math.round(performance.now() - cap.observationStartAt)
            : null,
          operational: {
            curiosity: Number.isFinite(agent.curiosity) ? agent.curiosity : null,
            boredom: Number.isFinite(agent.boredom) ? agent.boredom : null,
          },
          affective: {
            curiosity: Number.isFinite(agent.emotions?.curiosity) ? agent.emotions.curiosity : null,
            boredom: Number.isFinite(agent.emotions?.boredom) ? agent.emotions.boredom : null,
            stress: Number.isFinite(agent.emotions?.stress) ? agent.emotions.stress : null,
            valence: Number.isFinite(agent.emotions?.valence) ? agent.emotions.valence : null,
            arousal: Number.isFinite(agent.emotions?.arousal) ? agent.emotions.arousal : null,
            dominance: Number.isFinite(agent.emotions?.dominance) ? agent.emotions.dominance : null,
          },
          metaprocess: {
            novelty: Number.isFinite(agent.metaprocess?.metrics?.novelty) ? agent.metaprocess.metrics.novelty : null,
            surprise: Number.isFinite(agent.metaprocess?.metrics?.surprise) ? agent.metaprocess.metrics.surprise : null,
            entropy: Number.isFinite(agent.metaprocess?.metrics?.entropy) ? agent.metaprocess.metrics.entropy : null,
            coherence: Number.isFinite(agent.metaprocess?.metrics?.coherence) ? agent.metaprocess.metrics.coherence : null,
            metricTick: Number.isFinite(agent.metaprocess?._metricTick) ? agent.metaprocess._metricTick : null,
            lastNodeCount: Number.isFinite(agent.metaprocess?.lastNodeCount) ? agent.metaprocess.lastNodeCount : null,
            graphVersion: Number.isFinite(agent.graph?.version) ? agent.graph.version : null,
          },
          intrinsic: {
            curiosity: Number.isFinite(agent.drives?.drives?.curiosity) ? agent.drives.drives.curiosity : null,
          },
          controller: {
            sequence: diagnostics.sequence,
            explicitWrites: diagnostics.counters?.explicitWrites ?? null,
            acceptedLegacyWrites: diagnostics.counters?.acceptedLegacyWrites ?? null,
            rejectedLegacyWrites: diagnostics.counters?.rejectedLegacyWrites ?? null,
          },
          runtime: {
            state: agent.state ?? null,
            energy: Number.isFinite(agent.energy) ? agent.energy : null,
            stress: Number.isFinite(agent.stress) ? agent.stress : null,
            entropy: Number.isFinite(agent.entropy) ? agent.entropy : null,
            coherence: Number.isFinite(agent.coherence) ? agent.coherence : null,
            graphNodes: Number.isSafeInteger(agent.graph?.nodes?.size) ? agent.graph.nodes.size : null,
          },
          activeGoalCount: goals.length,
          explicitTaskGoalCount: explicit.length,
          explicitTaskGoals: explicit.slice(0, 8).map(goal => {
            const taskProvenance = agent?.userTaskLedger?.getTaskProvenanceForGoal?.(goal, manager.goals);
            return {
              id: String(goal.id || "").slice(0, 100),
              description: String(goal.desc || "").slice(0, 320),
              taskIds: Array.isArray(taskProvenance?.taskIds) ? taskProvenance.taskIds.slice(0, 8) : [],
              priority: Number.isFinite(goal.priority) ? goal.priority : null,
              attempts: Number.isFinite(goal.attempts) ? goal.attempts : null,
              lastProgressVal: Number.isFinite(goal.lastProgressVal) ? goal.lastProgressVal : null,
            };
          }),
        }, limits.maxSamples, "samples");
      };

      drainDriveEvents();
      snapshot();
      cap.drainTimer = setInterval(drainDriveEvents, limits.driveEventPollMs);
      cap.sampleTimer = setInterval(snapshot, limits.sampleMs);
      return cap.hooks;
    }, {
      maxSelections: 2_000,
      maxCandidateBatches: 1_000,
      maxSamples: 400,
      maxBusEvents: 4_000,
      maxDriveEvents: 4_000,
      maxSchedulerDecisions: 2_000,
      maxUiMetrics: 2_000,
      maxToolDispatchAttempts: 4_000,
      sampleMs: SAMPLE_MS,
      driveEventPollMs: DRIVE_POLL_MS,
    });

    if (Object.values(run.hooks).some(value => value === false)) {
      throw new Error("A required observation hook is unavailable: " + JSON.stringify(run.hooks));
    }
    if (run.bootPromiseState !== "settled") throw new Error("Boot promise state: " + run.bootPromiseState);

    if (trial.arm.startsWith("task-")) {
      run.taskPromptSent = true;
      run.taskPlannerAdapter =
        "Temporary test-only adapter bypasses optional conversational-language dispatch and supplies a deterministic plan only for the Amber Archive prompt. Public AgentCore.handleUser, ticket issue, ReasoningEngine HTN adoption, GoalManager.addGoal, UserTaskLedger, selector and scheduler remain production implementations. Ingestion is suppressed only for the planning-task admission turn, then restored for the controlled factual-input phase. External tool/action dispatch and IndexedDB persistence remain blocked for the entire trial; graph/working-memory ingestion is ephemeral to the isolated browser context.";
      await page.evaluate(() => {
        const agent = window.Octopus;
        const htn = agent?.reasoning?.htnEngine;
        const metacognition = agent?.reasoning?.metacognitiveEngine;
        if (!htn || typeof htn.isComplexGoal !== "function" ||
            typeof htn.executePlan !== "function" ||
            !metacognition || typeof metacognition.shouldForageForInfo !== "function") {
          throw new Error("Cannot install the bounded task-ingress planner adapter.");
        }
        const reasoning = agent.reasoning;
        const dialogue = agent.dialogue;
        const compassion = agent.compassion;
        const goalManager = agent?.metaprocess?.goalManager || agent?.goalManager;
        const activeInference = reasoning?.activeInference;
        const theoryOfMind = reasoning?.theoryOfMindEngine;
        if (!reasoning || typeof reasoning.handleConversation !== "function" ||
            !dialogue || !compassion || !activeInference) {
          throw new Error("Cannot install the bounded conversational-dispatch adapter.");
        }
        const ledger = agent.userTaskLedger;
        if (!ledger || typeof ledger.issueTicket !== "function" ||
            typeof ledger.attachGoal !== "function" || typeof ledger.finishTurn !== "function" ||
            typeof goalManager?.addGoal !== "function" || typeof agent.handleUser !== "function") {
          throw new Error("The live task-ticket, GoalManager or AgentCore ingress boundary is unavailable.");
        }
        const taskTrace = window.__operationalDriveTaskIngressTrace = {
          handleUserCalls: 0, issuedTickets: [], attachCalls: [], finishCalls: [], goalAddCalls: [],
          htnComplexGoalCalls: 0, htnExecutePlanCalls: 0,
          goalCompletionAttempts: [], suppressedActionGroundings: 0,
          suppressedActionProposals: 0, suppressedActionDispatches: 0,
        };
        const originals = {
          handleUser: agent.handleUser,
          issueTicket: ledger.issueTicket,
          attachGoal: ledger.attachGoal,
          finishTurn: ledger.finishTurn,
          addGoal: goalManager.addGoal,
          completeGoal: goalManager.completeGoal,
          proposeNextAction: agent.actionStream?.proposeNextAction,
          executeActionStream: agent.actionStream?.executeActionStream,
          handleUserOwn: Object.getOwnPropertyDescriptor(agent, "handleUser"),
          issueTicketOwn: Object.getOwnPropertyDescriptor(ledger, "issueTicket"),
          attachGoalOwn: Object.getOwnPropertyDescriptor(ledger, "attachGoal"),
          finishTurnOwn: Object.getOwnPropertyDescriptor(ledger, "finishTurn"),
          addGoalOwn: Object.getOwnPropertyDescriptor(goalManager, "addGoal"),
          completeGoalOwn: Object.getOwnPropertyDescriptor(goalManager, "completeGoal"),
          proposeNextActionOwn: Object.getOwnPropertyDescriptor(agent.actionStream, "proposeNextAction"),
          executeActionStreamOwn: Object.getOwnPropertyDescriptor(agent.actionStream, "executeActionStream"),
        };
        window.__operationalDriveTaskPlannerAdapter = {
          htn, metacognition, reasoning, dialogue, compassion, activeInference, theoryOfMind, goalManager, ledger,
          agent, taskTrace, originals,
          handleConversation: reasoning.handleConversation,
          ingest: agent.ingest,
          executeActions: agent.executeActions,
          knowledgeIngest: agent.knowledge?.ingest,
          episodicRecordInternalState: agent.episodicMemory?.recordInternalState,
          swarmBroadcastGoal: agent.swarm?.broadcastGoal,
          groundGoalToAction: agent.actionStream?.groundGoalToAction,
          groundGoalToActionOwn: Object.getOwnPropertyDescriptor(agent.actionStream, "groundGoalToAction"),
          goalRequestSave: goalManager?.requestSave,
          cognitionInterplayEngine: agent.cognition?.interplayEngine,
          getComprehensiveGoal: dialogue.getComprehensiveGoal,
          classifySpeechAct: dialogue.classifySpeechAct,
          updateUserModel: compassion.updateUserModel,
          getToMContext: compassion.getToMContext,
          suggestCooperation: compassion.suggestCooperation,
          observe: activeInference.observe,
          needsExplanation: theoryOfMind?.needsExplanation,
          isComplexGoal: htn.isComplexGoal,
          executePlan: htn.executePlan,
          shouldForageForInfo: metacognition.shouldForageForInfo,
        };
        // Match the repository's own queue-to-goal E2E adapter: bypass only
        // optional language/conversation dispatch; AgentCore's queue, reasoning,
        // GoalManager admission and UserTaskLedger remain production implementations.
        reasoning.handleConversation = async () => null;
        dialogue.getComprehensiveGoal = input => input;
        dialogue.classifySpeechAct = () => "DIRECTIVE";
        compassion.updateUserModel = () => {};
        compassion.getToMContext = () => "";
        compassion.suggestCooperation = () => null;
        activeInference.observe = () => ({});
        if (theoryOfMind) theoryOfMind.needsExplanation = () => false;
        // No persistence, graph ingestion, collaboration broadcast, tool
        // grounding, or post-reply action execution from this fictional plan.
        // These are the same side-effect boundaries used by the existing queue E2E.
        agent.ingest = () => {};
        agent.executeActions = async () => [];
        if (agent.knowledge) agent.knowledge.ingest = () => {};
        if (agent.episodicMemory) agent.episodicMemory.recordInternalState = () => {};
        if (agent.swarm) agent.swarm.broadcastGoal = () => {};
        if (agent.actionStream) agent.actionStream.groundGoalToAction = function() {
          taskTrace.suppressedActionGroundings++;
          return null;
        };
        if (goalManager) goalManager.requestSave = () => {};
        if (agent.cognition) agent.cognition.interplayEngine = null;
        // A plan-only task intentionally has no executable action queue. Production
        // similarity/empty-queue shortcuts are not proof of its required postconditions.
        // Hold only this explicit test goal open and capture each attempted completion.
        goalManager.completeGoal = function(sdr, ...args) {
          const taskGoal = this.goals.find(goal =>
            goal?.isExplicitUserTask === true &&
            String(goal.desc || "").includes("Amber Archive")
          );
          const currentGoal = this.getCurrentGoal?.() || null;
          const booleanForceCurrent = typeof sdr === "boolean" ? sdr : args[0] === true;
          const target = typeof sdr === "boolean" ? null : sdr;
          let matchedGoal = null;
          let matchKind = null;

          const targetId = typeof target === "string"
            ? target
            : (target && typeof target === "object" && typeof target.id === "string" ? target.id : null);
          const targetDesc = typeof target === "string"
            ? target
            : (target && typeof target === "object" && typeof target.desc === "string" ? target.desc : null);
          if (targetId || targetDesc) {
            matchedGoal = this.goals.find(goal =>
              (targetId && goal.id === targetId) || (targetDesc && goal.desc === targetDesc)
            ) || null;
            if (matchedGoal) matchKind = targetId ? "exact_id" : "exact_description";
          }

          const targetSDR = (target && target.b)
            ? target
            : (target && target.sdr && target.sdr.b ? target.sdr : null);
          if (!matchedGoal && targetSDR) {
            matchedGoal = this.goals.find(goal => goal.sdr === targetSDR) || null;
            if (matchedGoal) {
              matchKind = "exact_sdr_identity";
            } else {
              let maxSimilarity = 0;
              for (const goal of this.goals) {
                if (!goal?.sdr) continue;
                try {
                  const cosine = goal.sdr.cosine(targetSDR);
                  const poincareDistance = goal.sdr.poincareDistance(targetSDR);
                  const similarity = 0.5 * cosine + 0.5 * (1.0 / (1.0 + poincareDistance));
                  if (similarity > maxSimilarity) {
                    maxSimilarity = similarity;
                    matchedGoal = goal;
                  }
                } catch {
                  // Invalid similarity evidence cannot identify a completion target.
                }
              }
              if (maxSimilarity < 0.65) {
                matchedGoal = null;
              } else {
                matchKind = "sdr_similarity";
              }
            }
          }

          if (!matchedGoal && booleanForceCurrent && !target) {
            matchedGoal = currentGoal;
            if (matchedGoal) matchKind = "force_current";
          }

          if (taskGoal && matchedGoal?.id === taskGoal.id) {
            taskTrace.goalCompletionAttempts.push({
              goalId: taskGoal.id,
              matchKind,
              sourceStack: String(new Error().stack || "").split("\n").slice(1, 7),
              matchedGoalSdr: targetSDR === taskGoal.sdr,
              matchedCurrentContext: target === agent.ctxSDR && currentGoal?.id === taskGoal.id,
              currentGoalId: currentGoal?.id ?? null,
              lastProgressVal: Number.isFinite(taskGoal.lastProgressVal) ? taskGoal.lastProgressVal : null,
              attempts: Number.isFinite(taskGoal.attempts) ? taskGoal.attempts : null,
              hasQueuedTasks: typeof this.hasTasks === "function" ? this.hasTasks() : null,
              taskQueueLength: Array.isArray(this.taskQueue) ? this.taskQueue.length : null,
              blockedByTestHarness: true,
            });
            return Promise.resolve(false);
          }
          return originals.completeGoal.apply(this, [sdr, ...args]);
        };
        if (agent.actionStream) {
          agent.actionStream.proposeNextAction = function(...args) {
            const goal = args[0];
            if (goal?.isExplicitUserTask === true && String(goal.desc || "").includes("Amber Archive")) {
              taskTrace.suppressedActionProposals++;
              return null;
            }
            return originals.proposeNextAction.apply(this, args);
          };
          agent.actionStream.executeActionStream = function(task, goal, ...args) {
            if (goal?.isExplicitUserTask === true && String(goal.desc || "").includes("Amber Archive")) {
              taskTrace.suppressedActionDispatches++;
              return Promise.resolve({ executed: false, deferred: true, reason: "test_plan_only_user_task" });
            }
            return originals.executeActionStream.call(this, task, goal, ...args);
          };
        }
        window.__operationalDriveTaskLifecycleHold = {
          goalManager, actionStream: agent.actionStream, originals, taskTrace, agent
        };
        agent.handleUser = function(...args) {
          taskTrace.handleUserCalls += 1;
          return originals.handleUser.apply(this, args);
        };
        ledger.issueTicket = function(authority, activeGoals) {
          const ticket = originals.issueTicket.call(this, authority, activeGoals);
          taskTrace.issuedTickets.push({
            issued: Boolean(ticket), managerSnapshotMatches: activeGoals === goalManager.goals,
            activeGoalCount: Array.isArray(activeGoals) ? activeGoals.length : null,
          });
          return ticket;
        };
        ledger.attachGoal = function(ticket, goal, manager) {
          const attached = originals.attachGoal.call(this, ticket, goal, manager);
          taskTrace.attachCalls.push({ ticketPresent: Boolean(ticket), goalId: goal?.id ?? null,
            managerMatches: manager === goalManager, attached });
          return attached;
        };
        ledger.finishTurn = function(ticket, activeGoals) {
          const finished = originals.finishTurn.call(this, ticket, activeGoals);
          taskTrace.finishCalls.push({ ticketPresent: Boolean(ticket), finished });
          return finished;
        };
        goalManager.addGoal = function(...args) {
          const description = String(args[0] ?? "");
          const taskTicketPresent = Boolean(args[8]);
          // Optional GoalManager diagnostic sink; does not change validation behavior.
          const admissionOutcome = {};
          const diagnosticArgs = [...args];
          diagnosticArgs[9] = admissionOutcome;
          const promise = originals.addGoal.apply(this, diagnosticArgs);
          return Promise.resolve(promise).then(goalId => {
            taskTrace.goalAddCalls.push({
              description: description.slice(0, 500), priority: args[1] ?? null, taskTicketPresent,
              admissionOutcome: { ...admissionOutcome },
              returnedGoalId: goalId ?? null, retained: this.goals.some(goal => goal.id === goalId),
              retainedExplicitUserTask: this.goals.some(goal => goal.id === goalId && goal.isExplicitUserTask === true),
            });
            return goalId;
          }, error => {
            taskTrace.goalAddCalls.push({description:description.slice(0,500),priority:args[1]??null,
              taskTicketPresent,rejected:String(error?.message||error).slice(0,500)});
            throw error;
          });
        };
        htn.isComplexGoal = function(input, ...args) {
          if (String(input || "").includes("Amber Archive")) {
            taskTrace.htnComplexGoalCalls += 1;
            return taskTrace.htnComplexGoalCalls % 2 === 1;
          }
          return window.__operationalDriveTaskPlannerAdapter.isComplexGoal.call(this, input, ...args);
        };
        htn.executePlan = async function(input, ...args) {
          if (String(input || "").includes("Amber Archive")) {
            taskTrace.htnExecutePlanCalls += 1;
            return "CONTROLLED TEST PLAN: define archive scope; verify backup and restore; canary rollout; monitor health; specify rollback criteria; independently verify each result.";
          }
          return window.__operationalDriveTaskPlannerAdapter.executePlan.call(this, input, ...args);
        };
        metacognition.shouldForageForInfo = function(input, ...args) {
          if (String(input || "").includes("Amber Archive")) return false;
          return window.__operationalDriveTaskPlannerAdapter.shouldForageForInfo.call(this, input, ...args);
        };
      });
      try {
        // Match ChatView's real semantics: invoke the public AgentCore handler
        // without awaiting its full post-reply promise; observe the rendered reply
        // and ticket/goal boundary separately.
        await page.evaluate(prompt => {
          const agent = window.Octopus;
          if (!agent || typeof agent.handleUser !== "function") {
            throw new Error("The live AgentCore.handleUser entry point is unavailable.");
          }
          const pending = agent.handleUser(prompt);
          if (pending && typeof pending.catch === "function") {
            pending.catch(error => {
              const trace = window.__operationalDriveTaskIngressTrace;
              if (trace) trace.handleUserError = String(error?.stack || error?.message || error).slice(0, 1000);
            });
          }
          return true;
        }, TASK);
        await page.waitForFunction(prompt => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          let userIndex = -1;
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].querySelector(".msg-sender")?.textContent?.trim() === "USER" &&
                messages[i].querySelector(".msg-body")?.textContent?.trim() === prompt) {
              userIndex = i;
              break;
            }
          }
          return userIndex >= 0 && messages.slice(userIndex + 1).some(message =>
            message.querySelector(".msg-sender")?.textContent?.trim() !== "USER" &&
            Boolean(message.querySelector(".msg-body")?.textContent?.trim()));
        }, TASK, { timeout: 90_000 });
        run.taskReplyObserved = true;
        run.taskReply = await page.evaluate(prompt => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          let userIndex = messages.findIndex(message =>
            message.querySelector(".msg-sender")?.textContent?.trim() === "USER" &&
            message.querySelector(".msg-body")?.textContent?.trim() === prompt);
          if (userIndex < 0) return null;
          return messages.slice(userIndex + 1).find(message =>
            message.querySelector(".msg-sender")?.textContent?.trim() !== "USER")
            ?.querySelector(".msg-body")?.textContent?.trim()?.slice(0, 2_000) || null;
        }, TASK);
        run.taskAdmissionEvidence = await page.evaluate(() => {
          const agent = window.Octopus;
          const manager = agent?.metaprocess?.goalManager || agent?.goalManager;
          const ingress = window.__operationalDriveTaskIngressTrace || null;
          const goals = (manager?.goals || []).filter(goal =>
            String(goal.desc || "").includes("Amber Archive"));
          const goal = goals.find(item => item.suspended !== true) || goals[0] || null;
          const provenance = goal && typeof agent?.userTaskLedger?.getTaskProvenanceForGoal === "function"
            ? agent.userTaskLedger.getTaskProvenanceForGoal(goal, manager.goals)
            : null;
          return {
            goalFound: Boolean(goal),
            goalId: goal?.id ?? null,
            goalDescription: String(goal?.desc || "").slice(0, 500),
            explicitUserTask: goal?.isExplicitUserTask === true,
            suspended: goal?.suspended === true,
            taskId: provenance?.taskId ?? null,
            taskIds: Array.isArray(provenance?.taskIds) ? provenance.taskIds : [],
            ownerCount: Array.isArray(provenance?.taskIds) ? provenance.taskIds.length : 0,
            candidateGoals: goals.slice(0, 8).map(item => {
              const itemProvenance = agent?.userTaskLedger?.getTaskProvenanceForGoal?.(item, manager.goals);
              return {id:item.id ?? null,explicitUserTask:item.isExplicitUserTask===true,suspended:item.suspended===true,
                taskIds:Array.isArray(itemProvenance?.taskIds)?itemProvenance.taskIds:[],
                priority:Number.isFinite(item.priority)?item.priority:null};
            }),
            ingress: ingress ? {
              handleUserCalls: ingress.handleUserCalls, issuedTickets: ingress.issuedTickets,
              attachCalls: ingress.attachCalls, finishCalls: ingress.finishCalls, goalAddCalls: ingress.goalAddCalls,
              goalCompletionAttempts: ingress.goalCompletionAttempts,
              suppressedActionGroundings: ingress.suppressedActionGroundings,
              suppressedActionProposals: ingress.suppressedActionProposals,
              suppressedActionDispatches: ingress.suppressedActionDispatches,
              completionHoldInstalled: true,
              htnComplexGoalCalls: ingress.htnComplexGoalCalls, htnExecutePlanCalls: ingress.htnExecutePlanCalls,
            } : null,
            reply: Array.from(document.querySelectorAll("#dialogue-log .msg")).slice(-8).map(message => ({
              sender: message.querySelector(".msg-sender")?.textContent?.trim() || "",
              text: message.querySelector(".msg-body")?.textContent?.trim()?.slice(0, 400) || "",
            })),
          };
        });
      } finally {
        await page.evaluate(() => {
          const saved = window.__operationalDriveTaskPlannerAdapter;
          if (!saved) return;
          const restoreMethod = (target, key, descriptor) => {
            if (descriptor) Object.defineProperty(target, key, descriptor);
            else delete target[key];
          };
          restoreMethod(saved.agent, "handleUser", saved.originals.handleUserOwn);
          restoreMethod(saved.ledger, "issueTicket", saved.originals.issueTicketOwn);
          restoreMethod(saved.ledger, "attachGoal", saved.originals.attachGoalOwn);
          restoreMethod(saved.ledger, "finishTurn", saved.originals.finishTurnOwn);
          restoreMethod(saved.goalManager, "addGoal", saved.originals.addGoalOwn);
          saved.reasoning.handleConversation = saved.handleConversation;
          saved.dialogue.getComprehensiveGoal = saved.getComprehensiveGoal;
          saved.dialogue.classifySpeechAct = saved.classifySpeechAct;
          saved.compassion.updateUserModel = saved.updateUserModel;
          saved.compassion.getToMContext = saved.getToMContext;
          saved.compassion.suggestCooperation = saved.suggestCooperation;
          saved.activeInference.observe = saved.observe;
          if (saved.theoryOfMind && saved.needsExplanation) {
            saved.theoryOfMind.needsExplanation = saved.needsExplanation;
          }
          saved.agent.ingest = saved.ingest;
          saved.agent.executeActions = saved.executeActions;
          if (saved.agent.knowledge) saved.agent.knowledge.ingest = saved.knowledgeIngest;
          if (saved.agent.episodicMemory) {
            saved.agent.episodicMemory.recordInternalState = saved.episodicRecordInternalState;
          }
          if (saved.agent.swarm) saved.agent.swarm.broadcastGoal = saved.swarmBroadcastGoal;
          // Keep the plan-only grounding guard active until the observation ends;
          // it is restored alongside the completion hold in the final capture.
          if (saved.goalManager) saved.goalManager.requestSave = saved.goalRequestSave;
          if (saved.agent.cognition) {
            saved.agent.cognition.interplayEngine = saved.cognitionInterplayEngine;
          }
          saved.htn.isComplexGoal = saved.isComplexGoal;
          saved.htn.executePlan = saved.executePlan;
          saved.metacognition.shouldForageForInfo = saved.shouldForageForInfo;
          delete window.__operationalDriveTaskPlannerAdapter;
        });
      }
      run.explicitTaskGoalObserved = Boolean(
        run.taskAdmissionEvidence?.goalFound &&
        run.taskAdmissionEvidence?.explicitUserTask &&
        run.taskAdmissionEvidence?.ownerCount > 0 &&
        !run.taskAdmissionEvidence?.suspended
      );
      if (!run.taskReplyObserved || !run.explicitTaskGoalObserved) {
        throw new Error("Task ingress preflight failed: expected a rendered reply and a live, ledger-authenticated explicit task goal. Evidence: " +
          JSON.stringify(run.taskAdmissionEvidence));
      }
    } else {
      run.explicitTaskGoalObserved = await page.evaluate(() => {
        const manager = window.Octopus?.metaprocess?.goalManager || window.Octopus?.goalManager;
        return (manager?.goals || []).some(goal => goal?.isExplicitUserTask === true && goal.suspended !== true);
      });
    }

    // Every arm receives the same one-fact precondition through the public
    // AgentCore.handleUser -> KnowledgeManager path before the measured window.
    const sendAssertion = async (fact, question, index, phase) => {
      const record = await page.evaluate(async ({ fact, question, index, phase }) => {
        const agent = window.Octopus;
        const cap = window.__operationalDriveTaskTrace;
        if (!agent || typeof agent.handleUser !== "function" || !cap) {
          throw new Error("Public AgentCore.handleUser or observation trace is unavailable.");
        }
        cap.phase = phase;
        cap.activeStimulus = { index, fact, phase };
        const graphAddSequenceBefore = cap.graphAddSequence;
        const beforeNodes = Number.isSafeInteger(agent.graph?.nodes?.size) ? agent.graph.nodes.size : null;
        const beforeGraphVersion = Number.isFinite(agent.graph?.version) ? agent.graph.version : null;
        const startedAt = performance.now();
        const result = await Promise.race([
          agent.handleUser(fact).then(reply => ({ settled: true, reply })),
          new Promise(resolve => setTimeout(() => resolve({ settled: false, reply: null }), 45_000)),
        ]);
        const afterNodes = Number.isSafeInteger(agent.graph?.nodes?.size) ? agent.graph.nodes.size : null;
        const afterGraphVersion = Number.isFinite(agent.graph?.version) ? agent.graph.version : null;
        const memory = agent.knowledge?.answerQuestionFromMemory?.(question) || null;
        const stored = result.settled &&
          typeof result.reply === "string" &&
          result.reply.startsWith("Stored assertion:");
        const memoryConfirmed = memory?.confirmed === true;
        const item = {
          index, phase, fact, question,
          startedAtMs: Math.round(startedAt - cap.startedAt),
          elapsedMs: Math.round(performance.now() - startedAt),
          settled: result.settled,
          reply: typeof result.reply === "string" ? result.reply.slice(0, 500) : null,
          stored,
          memoryConfirmed,
          memorySource: memory?.source || null,
          graphNodesBefore: beforeNodes,
          graphNodesAfter: afterNodes,
          graphNodeDelta: beforeNodes !== null && afterNodes !== null ? afterNodes - beforeNodes : null,
          graphVersionBefore: beforeGraphVersion,
          graphVersionAfter: afterGraphVersion,
          taskOwnedExplicitGoalCount: (agent.metaprocess?.goalManager?.goals || [])
            .filter(goal => goal?.isExplicitUserTask === true && !goal.suspended)
            .filter(goal => (agent.userTaskLedger?.getTaskProvenanceForGoal?.(goal, agent.metaprocess.goalManager.goals)?.taskIds || []).length > 0).length,
          graphNodeAddEventsDuringInput: cap.graphNodeAddEvents
            .filter(event => event.sequence > graphAddSequenceBefore)
            .map(event => ({
              sequence: event.sequence,
              label: event.label,
              nodeId: event.nodeId,
              sourceCategory: event.sourceCategory,
              caller: event.caller,
              stack: event.stack,
            })),
        };
        cap.activeStimulus = null;
        cap.stimuli.push(item);
        return item;
      }, { fact, question, index, phase });
      run.stimuli.push(record);
      if (!record.settled || !record.stored || !record.memoryConfirmed) {
        throw new Error("Controlled factual input did not pass the real stored-fact path: " + JSON.stringify(record));
      }
      await page.waitForTimeout(1_500);
      return record;
    };

    run.preconditionFact = await sendAssertion(
      BASELINE_FACT,
      BASELINE_QUESTION,
      0,
      "common-precondition"
    );
    await page.evaluate(() => {
      const cap = window.__operationalDriveTaskTrace;
      if (cap) cap.phase = "baseline-settle";
    });
    await page.waitForTimeout(PREPARATION_SETTLE_MS);
    const readinessWaitStarted = Date.now();
    await page.waitForFunction(() => {
      const agent = window.Octopus;
      const state = agent?._environmentMappingState;
      const mapper = agent?.environmentMapper;
      return agent?._environmentMappingReady === true &&
        agent.metaprocess?._metricBaselineInitialized === true &&
        mapper && agent.metaprocess?.environmentMapper === mapper &&
        state?.instances instanceof Set &&
        state.instances.size === 1 &&
        state.completed?.has(mapper);
    }, null, { timeout: 180_000 });
    run.environmentMappingReadinessWaitMs = Date.now() - readinessWaitStarted;
    await page.evaluate(readinessWaitMs => {
      const cap = window.__operationalDriveTaskTrace;
      const agent = window.Octopus;
      if (!cap || !agent) throw new Error("Observation trace or AgentCore disappeared before measured window.");
      cap.readinessWaitMs = readinessWaitMs;
      cap.environmentMappingReadyAt = Number.isFinite(agent._environmentMappingReadyAt)
        ? Math.round(agent._environmentMappingReadyAt - cap.startedAt)
        : null;
      cap.metricBaselinePrimedAt = Number.isFinite(agent.metaprocess?._metricBaselineInitializedAt)
        ? Math.round(agent.metaprocess._metricBaselineInitializedAt - cap.startedAt)
        : null;
      cap.metricBaselineNodeCount = Number.isFinite(agent.metaprocess?.lastNodeCount)
        ? agent.metaprocess.lastNodeCount
        : null;
      cap.environmentMapperInstanceCount = agent._environmentMappingState?.instances?.size ?? 0;
      cap.environmentMapperCompletedCount = agent._environmentMappingState?.completed?.size ?? 0;
      cap.environmentMapperIsShared = Boolean(
        agent.environmentMapper &&
        agent.metaprocess?.environmentMapper === agent.environmentMapper &&
        cap.environmentMapperInstanceCount === 1 &&
        agent._environmentMappingState?.completed?.has(agent.environmentMapper)
      );
      if (!Number.isFinite(cap.environmentMappingReadyAt) ||
          !Number.isFinite(cap.metricBaselinePrimedAt) ||
          cap.metricBaselinePrimedAt < cap.environmentMappingReadyAt ||
          cap.environmentMapperInstanceCount !== 1 ||
          cap.environmentMapperCompletedCount !== 1 ||
          cap.environmentMapperIsShared !== true) {
        throw new Error("Environment mapper completion and novelty baseline ordering was not proven.");
      }
      cap.phase = "observation";
      cap.observationStartAt = performance.now();
    }, run.environmentMappingReadinessWaitMs);

    const started = Date.now();
    run.observationWindowMs = DURATION_MS;
    run.stimulusOffsetsMs = STIMULUS_OFFSETS_MS.slice();
    for (let index = 0; index < STIMULUS_OFFSETS_MS.length; index++) {
      const due = started + STIMULUS_OFFSETS_MS[index];
      const waitMs = Math.max(0, due - Date.now());
      if (waitMs > 0) await page.waitForTimeout(waitMs);

      const stimulus = trial.arm === "task-novelty"
        ? NOVEL_FACTS[index]
        : { text: BASELINE_FACT, question: BASELINE_QUESTION };
      await sendAssertion(
        stimulus.text,
        stimulus.question,
        index + 1,
        trial.arm === "task-novelty" ? "novel-stimulus-" + (index + 1) : "repeated-control-" + (index + 1)
      );
      await page.evaluate(() => {
        const cap = window.__operationalDriveTaskTrace;
        if (cap) cap.phase = "observation";
      });
      if (Date.now() - started > DURATION_MS) {
        throw new Error("A stimulus was delayed beyond the bounded observation window.");
      }
    }
    const remaining = Math.max(0, DURATION_MS - (Date.now() - started));
    if (remaining > 0) await page.waitForTimeout(remaining);
    run.durationMs = Date.now() - started;
    const captured = await page.evaluate(() => {
      const cap = window.__operationalDriveTaskTrace;
      const agent = window.Octopus;
      if (!cap) return null;
      clearInterval(cap.drainTimer);
      clearInterval(cap.sampleTimer);
      const controller = window.Octopus?.operationalDriveController;
      const diagnostics = controller?.getDiagnostics?.();
      const last = cap.lastDriveSequence;
      const tail = (diagnostics?.recentEvents || [])
        .filter(event => Number.isSafeInteger(event.sequence) && event.sequence > last)
        .sort((a, b) => a.sequence - b.sequence);
      for (const event of tail) {
        if (cap.driveEvents.length < 4_000) cap.driveEvents.push({
          sequence: event.sequence,
          t: Math.round(performance.now() - cap.startedAt),
          timestamp: event.timestamp ?? null,
          drive: event.drive ?? null,
          source: event.source ?? null,
          reason: event.reason ?? null,
          operation: event.operation ?? null,
          before: event.before ?? null,
          after: event.after ?? null,
          status: event.status ?? null,
        });
        else cap.dropped.driveEvents++;
        cap.lastDriveSequence = event.sequence;
      }
      return {
        samples: cap.samples,
        selections: cap.selections,
        candidateBatches: cap.candidateBatches,
        driveEvents: cap.driveEvents,
        schedulerDecisions: cap.schedulerDecisions,
        uiMetrics: cap.uiMetrics,
        toolDispatchAttempts: cap.toolDispatchAttempts,
        toolDispatchAttemptCount: cap.toolDispatchAttemptCount,
        stimuli: cap.stimuli,
        environmentMappingReady: agent._environmentMappingReady === true,
        metricBaselineInitialized: agent.metaprocess?._metricBaselineInitialized === true,
        environmentMappingReadyAtMs: cap.environmentMappingReadyAt,
        metricBaselinePrimedAtMs: cap.metricBaselinePrimedAt,
        metricBaselineNodeCount: cap.metricBaselineNodeCount,
        environmentMapperInstanceCount: agent._environmentMappingState?.instances?.size ?? 0,
        environmentMapperCompletedCount: agent._environmentMappingState?.completed?.size ?? 0,
        environmentMapperIsShared: cap.environmentMapperIsShared === true,
        readinessWaitMs: cap.readinessWaitMs,
        graphNodeAddEvents: cap.graphNodeAddEvents,
        graphNodeAddCountsBySource: cap.graphNodeAddCountsBySource,
        graphNodeAddCountsByCaller: cap.graphNodeAddCountsByCaller,
        graphNodeAddEventDroppedCount: cap.graphNodeAddEventDroppedCount,
        graphAddCallCount: cap.graphAddCallCount,
        graphMutationObserverRestored: (() => {
          const guard = window.__operationalDriveGraphGuard;
          if (!guard?.graph) return false;
          if (guard.descriptor) Object.defineProperty(guard.graph, "add", guard.descriptor);
          else delete guard.graph.add;
          delete window.__operationalDriveGraphGuard;
          return true;
        })(),
        persistenceSaveAttempts: cap.persistenceSaveAttempts,
        persistenceWriteGuardRestored: (() => {
          const guard = window.__operationalDrivePersistenceGuard;
          if (!guard?.persistence) return false;
          if (guard.descriptor) Object.defineProperty(guard.persistence, "saveDirty", guard.descriptor);
          else delete guard.persistence.saveDirty;
          delete window.__operationalDrivePersistenceGuard;
          return true;
        })(),
        toolDispatchGuardsRestored: (() => {
          const guard = window.__operationalDriveToolGuard;
          if (!guard?.toolForge) return false;
          if (guard.descriptor) Object.defineProperty(guard.toolForge, "use", guard.descriptor);
          else delete guard.toolForge.use;
          delete window.__operationalDriveToolGuard;
          return true;
        })(),
        busEvents: cap.busEvents,
        driveEventSequenceGapCount: cap.driveEventSequenceGapCount,
        observerDroppedEvents: Object.values(cap.dropped).reduce((a, b) => a + b, 0),
        droppedByStream: cap.dropped,
        thoughtChainCount: cap.thoughtChainCount,
        qaAssessmentCount: cap.qaAssessmentCount,
        qaSkippedCount: cap.qaSkippedCount,
        actionCounterEventCount: cap.actionCounterEventCount,
        finalDriveDiagnostics: diagnostics ? {
          sequence: diagnostics.sequence,
          counters: diagnostics.counters,
          maxEvents: diagnostics.maxEvents,
        } : null,
        finalExplicitTaskGoals: (window.Octopus?.metaprocess?.goalManager?.goals || [])
          .filter(goal => goal?.isExplicitUserTask === true)
          .slice(0, 8)
          .map(goal => {
            const manager = window.Octopus?.metaprocess?.goalManager || window.Octopus?.goalManager;
            const provenance = window.Octopus?.userTaskLedger?.getTaskProvenanceForGoal?.(goal, manager?.goals);
            return {
              id: String(goal.id || "").slice(0, 100),
              description: String(goal.desc || "").slice(0, 320),
              suspended: goal.suspended === true,
              taskIds: Array.isArray(provenance?.taskIds) ? provenance.taskIds.slice(0, 8) : [],
              priority: Number.isFinite(goal.priority) ? goal.priority : null,
              attempts: Number.isFinite(goal.attempts) ? goal.attempts : null,
              lastProgressVal: Number.isFinite(goal.lastProgressVal) ? goal.lastProgressVal : null,
            };
          }),
        goalCompletionAttempts: window.__operationalDriveTaskIngressTrace?.goalCompletionAttempts || [],
        suppressedActionGroundings: window.__operationalDriveTaskIngressTrace?.suppressedActionGroundings || 0,
        suppressedActionProposals: window.__operationalDriveTaskIngressTrace?.suppressedActionProposals || 0,
        suppressedActionDispatches: window.__operationalDriveTaskIngressTrace?.suppressedActionDispatches || 0,
        taskGoalCompletionHoldRestored: (() => {
          const hold = window.__operationalDriveTaskLifecycleHold;
          if (!hold) return false;
          const restoreMethod = (target, key, descriptor) => {
            if (descriptor) Object.defineProperty(target, key, descriptor);
            else delete target[key];
          };
          restoreMethod(hold.goalManager, "completeGoal", hold.originals.completeGoalOwn);
          if (hold.actionStream) {
            restoreMethod(hold.actionStream, "groundGoalToAction", hold.originals.groundGoalToActionOwn);
            restoreMethod(hold.actionStream, "proposeNextAction", hold.originals.proposeNextActionOwn);
            restoreMethod(hold.actionStream, "executeActionStream", hold.originals.executeActionStreamOwn);
          }
          delete window.__operationalDriveTaskLifecycleHold;
          return true;
        })(),
        actionStreamGuardCounters: (() => {
          const guard = window.__operationalDriveActionGuard;
          return guard ? { ...guard.counters } : {};
        })(),
        actionStreamGuardsRestored: (() => {
          const guard = window.__operationalDriveActionGuard;
          if (!guard?.stream) return false;
          for (const methodName of guard.methods) {
            const descriptor = guard.descriptors[methodName];
            if (descriptor) Object.defineProperty(guard.stream, methodName, descriptor);
            else delete guard.stream[methodName];
          }
          delete window.__operationalDriveActionGuard;
          return true;
        })(),
      };
    });
    if (!captured) throw new Error("Observation buffer unavailable at end of trial.");
    Object.assign(run, captured);
    run.explicitTaskGoalObserved = run.explicitTaskGoalObserved ||
      (run.finalExplicitTaskGoals || []).some(goal => !goal.suspended && /Amber Archive/i.test(goal.description));
    run.status = run.durationMs >= DURATION_MS - 2_000 && run.samples.length >= 200
      ? "OBSERVED" : "INCOMPLETE";
  } catch (error) {
    run.status = "FAIL";
    run.error = safe(error?.stack || error?.message || error, 4_000);
    try {
      const partial = await page.evaluate(() => {
        const cap = window.__operationalDriveTaskTrace;
        if (!cap) return null;
        clearInterval(cap.drainTimer);
        clearInterval(cap.sampleTimer);
        return {
          samples: cap.samples,
          selections: cap.selections,
          candidateBatches: cap.candidateBatches,
          driveEvents: cap.driveEvents,
          schedulerDecisions: cap.schedulerDecisions,
          uiMetrics: cap.uiMetrics,
          toolDispatchAttempts: cap.toolDispatchAttempts,
          toolDispatchAttemptCount: cap.toolDispatchAttemptCount,
          driveEventSequenceGapCount: cap.driveEventSequenceGapCount,
          observerDroppedEvents: Object.values(cap.dropped).reduce((a, b) => a + b, 0),
          droppedByStream: cap.dropped,
          thoughtChainCount: cap.thoughtChainCount,
          qaAssessmentCount: cap.qaAssessmentCount,
          qaSkippedCount: cap.qaSkippedCount,
        };
      });
      if (partial) Object.assign(run, partial);
    } catch {}
  } finally {
    run.browser = errors;
    allErrors.pageErrors.push(...errors.pageErrors);
    allErrors.consoleErrors.push(...errors.consoleErrors);
    allErrors.requestFailures.push(...errors.requestFailures);
    allErrors.badResponses.push(...errors.badResponses);
    await context.close().catch(() => {});
  }

  Object.assign(run, summarize(run));
  console.log(JSON.stringify({
    trialId: run.trialId,
    status: run.status,
    durationMs: run.durationMs ?? null,
    samples: run.samples?.length ?? 0,
    selections: run.selectorSelectionCount,
    taskBoundSelectionRate: run.taskBoundSelectionRate,
    explicitTaskGoalObserved: run.explicitTaskGoalObserved,
    driveEvents: run.driveEventCount,
    dropped: run.observerDroppedEvents,
    driveSequenceGaps: run.driveEventSequenceGapCount,
    browserErrors: errors.pageErrors.length + errors.consoleErrors.length +
      errors.requestFailures.length + errors.badResponses.length,
  }));
  return run;
}

function pairComparisons(summaries) {
  const pairs = new Map();
  for (const item of summaries) {
    if (!pairs.has(item.pair)) pairs.set(item.pair, {});
    pairs.get(item.pair)[item.arm] = item;
  }
  const compact = item => item ? {
    observationSamples: item.observationSampleCount,
    stimulusCount: item.stimulusCount,
    storedStimulusCount: item.storedStimulusCount,
    metaprocessNovelty: item.metaprocessNovelty,
    metaprocessSurprise: item.metaprocessSurprise,
    graphNodeDeltaDuringObservation: item.graphNodeDeltaDuringObservation,
    operationalCuriosity: item.operationalCuriosity,
    operationalBoredom: item.operationalBoredom,
    affectiveModel: item.affectiveModel,
    schedulerDecisions: item.schedulerDecisionCount,
    schedulerGoalExecutionRate: item.schedulerGoalExecutionRate,
    schedulerTaskOwnedGoalDecisionRate: item.schedulerTaskOwnedGoalDecisionRate,
    taskBoundSelectionRate: item.taskBoundSelectionRate,
    explicitTaskGoalSampleRate: item.explicitTaskGoalSampleRate,
    ledgerOwnedTaskGoalSampleRate: item.ledgerOwnedTaskGoalSampleRate,
    persistenceSaveAttemptCount: item.persistenceSaveAttemptCount,
    persistenceWriteGuardRestored: item.persistenceWriteGuardRestored,
    actionStreamGuardsRestored: item.actionStreamGuardsRestored,
    toolDispatchGuardsRestored: item.toolDispatchGuardsRestored,
  } : null;
  return [...pairs.entries()].map(([pair, arms]) => ({
    pair,
    taskControl: compact(arms["task-control"]),
    taskNovelty: compact(arms["task-novelty"]),
    noveltyMinusControl: arms["task-control"] && arms["task-novelty"] ? {
      noveltyMeanDelta: Number(((arms["task-novelty"].metaprocessNovelty.mean ?? 0) -
        (arms["task-control"].metaprocessNovelty.mean ?? 0)).toFixed(5)),
      noveltyMaxDelta: Number(((arms["task-novelty"].metaprocessNovelty.max ?? 0) -
        (arms["task-control"].metaprocessNovelty.max ?? 0)).toFixed(5)),
      curiosityMeanDelta: Number(((arms["task-novelty"].operationalCuriosity.mean ?? 0) -
        (arms["task-control"].operationalCuriosity.mean ?? 0)).toFixed(5)),
      boredomMeanDelta: Number(((arms["task-novelty"].operationalBoredom.mean ?? 0) -
        (arms["task-control"].operationalBoredom.mean ?? 0)).toFixed(5)),
      graphGrowthDelta: (arms["task-novelty"].graphNodeDeltaDuringObservation ?? 0) -
        (arms["task-control"].graphNodeDeltaDuringObservation ?? 0),
    } : null,
  }));
}

async function main() {
  if (!/^[0-9a-f]{40}$/.test(SOURCE_SHA) ||
      !/^[0-9a-f]{40}$/.test(HARNESS_SHA) ||
      !/^[0-9a-f]{64}$/.test(LOCK_SHA)) {
    throw new Error("Exact source SHA, harness SHA, and package-lock SHA-256 are required.");
  }

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    for (let i = 0; i < TRIALS.length; i++) {
      reports.push(await observeTrial(browser, TRIALS[i], i + 1));
    }
  } finally {
    await browser.close().catch(() => {});
  }

  const allComplete = reports.length === TRIALS.length && reports.every(item =>
    item.status === "OBSERVED" && item.bootPromiseState === "settled" &&
    item.samples?.length >= 200 && item.hooks?.selector && item.hooks?.controller &&
    item.hooks?.cognitionScheduler && (item.schedulerDecisions?.length || 0) > 0 &&
    item.hooks?.actionStreamPassiveGuards && item.actionStreamGuardsRestored === true &&
    item.hooks?.toolForgePassiveGuard && item.toolDispatchGuardsRestored === true &&
    item.hooks?.persistenceWriteGuard && item.persistenceWriteGuardRestored === true &&
    item.hooks?.graphMutationObserver && item.graphMutationObserverRestored === true &&
    item.graphNodeAddEventDroppedCount === 0 &&
    item.environmentMappingReady === true &&
    item.metricBaselineInitialized === true &&
    item.environmentMapperInstanceCount === 1 &&
    item.environmentMapperCompletedCount === 1 &&
    item.environmentMapperIsShared === true &&
    Number.isFinite(item.environmentMappingReadyAtMs) &&
    Number.isFinite(item.metricBaselinePrimedAtMs) &&
    item.metricBaselinePrimedAtMs >= item.environmentMappingReadyAtMs &&
    item.environmentMappingNodeAddsAfterBaseline === 0 &&
    item.stimuli?.length === STIMULUS_OFFSETS_MS.length + 1 &&
    item.stimuli.every(stimulus => stimulus.settled && stimulus.stored && stimulus.memoryConfirmed) &&
    item.observerDroppedEvents === 0 && item.driveEventSequenceGapCount === 0 &&
    item.browser?.pageErrors?.length === 0 && item.browser?.consoleErrors?.length === 0 &&
    item.browser?.requestFailures?.length === 0 && item.browser?.badResponses?.length === 0
  );
  const taskAdmissionComplete = reports.filter(item => item.arm.startsWith("task-")).every(item =>
    item.explicitTaskGoalObserved === true &&
    item.taskReplyObserved === true &&
    item.explicitTaskGoalSampleRate >= 0.95 &&
    item.ledgerOwnedTaskGoalSampleRate >= 0.95 &&
    item.taskGoalCompletionHoldRestored === true
  );
  const summaries = reports.map(summarize);
  const result = {
    status: allComplete && taskAdmissionComplete ? "OBSERVATION_COMPLETE" : "INCONCLUSIVE",
    testType: "same-build matched explicit-task control versus explicit-task-plus-four-novel-facts observation through real AgentCore.handleUser; descriptive within-condition comparison, not code-revision A/B or causal intelligence claim",
    armDefinitions: {
      "task-control": "Identical ledger-owned Amber Archive task plus common precondition fact; repeats the precondition fact at each scheduled stimulus offset.",
      "task-novelty": "Identical ledger-owned Amber Archive task plus common precondition fact; submits four unique fictional factual assertions through public AgentCore.handleUser at matched offsets.",
    },
    preconditionFact: BASELINE_FACT,
    controlStimulusFact: BASELINE_FACT,
    noveltyStimulusFacts: NOVEL_FACTS,
    stimulusOffsetsMs: STIMULUS_OFFSETS_MS,
    preparationSettleMs: PREPARATION_SETTLE_MS,
    persistenceMode: "PersistenceManager.saveDirty is stubbed for the full trial; ingested graph/working-memory data exists only in the isolated fresh browser context.",
    repository: "Dorson/Logic-Octopus",
    productionSourceSha: SOURCE_SHA,
    productionBaseSha: BASE_SOURCE_SHA,
    harnessSha: HARNESS_SHA,
    dependencyLockSha256: LOCK_SHA,
    targetUrl: URL,
    browserVersion: browser.version(),
    nodeVersion: process.version,
    platform: process.platform,
    observationWindowMs: DURATION_MS,
    sampleIntervalMs: SAMPLE_MS,
    driveEventPollIntervalMs: DRIVE_POLL_MS,
    trialOrder: TRIALS,
    taskPrompt: TASK,
    taskPlannerAdapter: "Each trial uses public AgentCore.handleUser for task admission and for every later factual assertion. Admission-only wrappers bypass optional language dispatch and record ticket/admission evidence; ingestion is then restored. The explicit plan-only goal is held open because empty-queue/similarity shortcuts are not proof of postconditions. Subsequent factual turns use real KnowledgeManager ingestion and structured-fact storage. External ActionStream and ToolForge dispatch plus PersistenceManager.saveDirty remain blocked. All test guards are restored at trial end.",
    completedTrials: reports.length,
    expectedTrials: TRIALS.length,
    taskAdmissionComplete,
    allComplete,
    aggregateBrowserErrors: {
      pageErrors: allErrors.pageErrors.length,
      consoleErrors: allErrors.consoleErrors.length,
      requestFailures: allErrors.requestFailures.length,
      badResponses: allErrors.badResponses.length,
    },
    pairComparisons: pairComparisons(summaries),
    trialSummaries: summaries,
    interpretation: [
      "All six trials use the same production source SHA; task-control and task-novelty are stimulus conditions, not code candidates.",
      "Each trial admits the same ledger-owned planning task and a common factual precondition before the measured window.",
      "Each task-control trial repeats one known fact; each task-novelty trial receives four distinct fictional facts on identical offsets.",
      "All factual turns use the real public AgentCore.handleUser path and must be both acknowledged as stored and independently retrievable from structured memory.",
      "Graph and working-memory ingestion is limited to the fresh browser context; PersistenceManager.saveDirty, ActionStream execution and ToolForge dispatch are blocked.",
      "Three matched pairs are a small descriptive sample, not a population-level statistical claim.",
      "A selected inquiry is not an executed action or completed user task; internal goal progress is not independent verification.",
      "QA skips are not positive QA assessments; no verified learning is inferred from them.",
      "Operational, affective-model, and intrinsic DriveEngine state are reported as separate domains.",
      "Metaprocess novelty/surprise, affective stress, graph growth, selector provenance and scheduler choices remain distinct measurements.",
      "Each measured window begins only after the single shared AgentCore/Metaprocess EnvironmentMapper completes its initial VFS/tool scan and the metaprocess graph baseline is initialized.",
      "Exact monotonic timestamps must prove readiness precedes the baseline; no environment-mapping insertions may occur after the baseline.",
      "No cognitive improvement or degradation is claimed from activity, graph growth, coherence, curiosity, boredom, or selection counts alone.",
    ],
    trials: reports,
    generatedAt: new Date().toISOString(),
  };

  await fs.mkdir(path.dirname(OUTPUT), { recursive: true });
  await fs.writeFile(OUTPUT, JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({
    report: OUTPUT,
    status: result.status,
    completedTrials: result.completedTrials,
    expectedTrials: result.expectedTrials,
    taskAdmissionComplete,
    pairComparisons: result.pairComparisons,
    aggregateBrowserErrors: result.aggregateBrowserErrors,
  }, null, 2));
  if (result.status !== "OBSERVATION_COMPLETE") process.exitCode = 1;
}

await main().catch(async error => {
  const result = {
    status: "FAIL",
    generatedAt: new Date().toISOString(),
    productionSourceSha: SOURCE_SHA || null,
    productionBaseSha: BASE_SOURCE_SHA || null,
    harnessSha: HARNESS_SHA || null,
    dependencyLockSha256: LOCK_SHA || null,
    fatalError: safe(error?.stack || error?.message || error, 4_000),
    partialTrials: reports,
  };
  await fs.mkdir(path.dirname(OUTPUT), { recursive: true });
  await fs.writeFile(OUTPUT, JSON.stringify(result, null, 2) + "\n");
  console.error(result.fatalError);
  process.exitCode = 1;
});
