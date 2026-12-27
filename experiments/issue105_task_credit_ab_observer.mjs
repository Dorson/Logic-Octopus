#!/usr/bin/env node
/**
 * Current-main interactive cognitive output test.
 *
 * Unlike the passive production audit, this test submits real prompts through
 * the visible Dialogue UI, then captures:
 * - the exact rendered user and agent messages;
 * - SYS_DLG / SYS_LOG / SYS_METRICS / SYS_ACTION_COUNTER / QA event streams;
 * - UI parameter snapshots and graph/goal/action counters;
 * - post-interaction autonomous behavior during a bounded observation window.
 *
 * The test runs against an isolated local Vite preview in a fresh Chromium
 * profile. No production Pages deployment or user browser storage is touched.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { createHash } from "node:crypto";

const TARGET_URL = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const EXPECT_REFLECTION_GATE = process.env.EXPECT_REFLECTION_GATE === "true";
const EXPECT_NARRATIVE_QA_SKIP = process.env.EXPECT_NARRATIVE_QA_SKIP === "true";
const RUN_LABEL = process.env.COGNITIVE_OUTPUT_RUN_LABEL || "UNLABELLED";
const BUILD_SHA = process.env.COGNITIVE_OUTPUT_BUILD_SHA || process.env.GITHUB_SHA || "unknown";
const OBSERVE_MS = Math.max(10_000, Math.min(300_000, Number(process.env.COGNITIVE_OUTPUT_AUDIT_MS || 60_000)));
const SAMPLE_INTERVAL_MS = Math.max(1_000, Math.min(30_000, Number(process.env.COGNITIVE_OUTPUT_SAMPLE_INTERVAL_MS || 5_000)));
const OUT_PATH = process.env.COGNITIVE_OUTPUT_AUDIT_OUT ||
  "artifacts/flywheel/live-cognitive-output-test.json";
const MAX_EVENTS = 8_000;
const TURN_TIMEOUT_MS = 45_000;

const turns = [
  {
    id: "assert-measurement",
    prompt: "The obsidian anemometer measures airflow in knots.",
    kind: "assertion",
  },
  {
    id: "initial-value-recall",
    prompt: "What does obsidian anemometer measure?",
    kind: "question",
  },
  {
    id: "possessive-follow-up",
    prompt: "It also records humidity in percent.",
    kind: "assertion",
  },
  {
    id: "possessive-fact-recall",
    prompt: "What does it record?",
    kind: "question",
  },
  {
    id: "correction",
    prompt: "Correction: it measures airflow in meters per second.",
    kind: "correction",
  },
  {
    id: "negative-assertion",
    prompt: "It does not transmit telemetry in bauds.",
    kind: "denial",
  },
  {
    id: "retraction",
    prompt: "Retract: it records humidity in percent.",
    kind: "retraction",
  },
  {
    id: "corrected-value-query",
    prompt: "What does obsidian anemometer measure?",
    kind: "question",
  },
  {
    id: "pronoun-locator-query",
    prompt: "Where does it measure airflow?",
    kind: "question",
  },
  {
    id: "negative-polarity-query",
    prompt: "Does it transmit telemetry?",
    kind: "question",
  },
  {
    id: "inverse-subject-query",
    prompt: "What measures airflow?",
    kind: "question",
  },
  {
    id: "retracted-fact-query",
    prompt: "What does obsidian anemometer record?",
    kind: "question",
  },
  {
    id: "unknown-claim-query",
    prompt: "Does the obsidian anemometer contain a quantum compass?",
    kind: "unknown-question",
  },
];

const safeString = value => String(value ?? "").replace(/\u0000/g, "").slice(0, 3_000);
const round = value => Number(Number(value).toFixed(4));

function ensureDirectory(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

const pageErrors = [];
const requestFailures = [];
const badResponses = [];
const consoleErrors = [];

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

let report;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.addInitScript(() => {
    window.__OCTOPUS_REFLECTION_DIAGNOSTICS__ = true;
  });

  page.on("pageerror", error => pageErrors.push(safeString(error.stack || error.message)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = safeString(message.text());
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value);
  });
  page.on("requestfailed", request => {
    if (request.url().startsWith(TARGET_URL)) {
      requestFailures.push({
        url: request.url().slice(0, 300),
        error: safeString(request.failure()?.errorText),
      });
    }
  });
  page.on("response", response => {
    if (response.status() >= 400 && response.url().startsWith(TARGET_URL)) {
      badResponses.push({ status: response.status(), url: response.url().slice(0, 300) });
    }
  });

  const navigationStart = performance.now();
  const harnessStartedAt = Date.now();
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!response || response.status() >= 400) {
    throw new Error("Local test preview navigation failed: HTTP " + (response?.status() ?? "no response"));
  }

  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted === true &&
      typeof window.Octopus.handleUser === "function" &&
      window.Octopus.bus &&
      document.getElementById("user-input") &&
      document.getElementById("btn-send")
    ),
    null,
    { timeout: 120_000 },
  );

  const bootPromiseState = await page.evaluate(async () => {
    const promise = window.Octopus?.bootPromise;
    if (!promise || typeof promise.then !== "function") return "not-exposed";
    return Promise.race([
      promise.then(() => "settled").catch(() => "rejected"),
      new Promise(resolve => setTimeout(() => resolve("timed-out"), 60_000)),
    ]);
  });

  await page.evaluate(maxEvents => {
    const agent = window.Octopus;
    const capture = window.__liveCognitiveOutputTest = {
      startedAt: performance.now(),
      maxEvents,
      sysLog: [],
      dialogue: [],
      metrics: [],
      actionCounters: [],
      qaAssessments: [],
      qaSkippedSummaries: [],
      cognitivePolicy: {
        policyEvaluations: [],
        selectedTasks: [],
        goalAdmissions: [],
        currentGoalSelections: [],
        gapScans: [],
        hypothesisGenerations: [],
        actionStreamOutcomes: [],
        selectorBatches: [],
        selectorDecisions: [],
        divergenceSignals: [],
        taskCompletions: [],
        hookAvailability: {},
        latestCurrentGoal: null,
        latestCurrentGoalAt: null,
        droppedEvents: 0,
      },
      overflow: {
        sysLog: 0,
        dialogue: 0,
        metrics: 0,
        actionCounters: 0,
        qaAssessments: 0,
        qaSkippedSummaries: 0,
        selectorBatches: 0,
        selectorDecisions: 0,
        divergenceSignals: 0,
        taskCompletions: 0,
      },
      initialActionCounters: {
        agentAutoActCount: Number.isSafeInteger(agent.autoActCount) ? agent.autoActCount : 0,
        actionStreamTotalActionsExecuted: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : 0,
      },
      initialGraphNodeCount: agent.graph?.nodes?.size ?? null,
      initialGraphNodeIds: Array.from(agent.graph?.nodes?.keys?.() || []),
    };
    const relativeTime = () => Math.round(performance.now() - capture.startedAt);
    const policy = capture.cognitivePolicy;
    const cognition = agent.cognition;
    const activeTaskTraces = [];
    const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
    const readTaskPerformance = taskType => {
      const performanceRecord = cognition?.metrics?.taskPerformance?.get(taskType) || null;
      const avgROI = Number.isFinite(performanceRecord?.avgROI) ? performanceRecord.avgROI : null;
      return {
        avgROI,
        count: Number.isFinite(performanceRecord?.count) ? performanceRecord.count : null,
        multiplier: Number.isFinite(avgROI)
          ? Number(Math.sqrt(Math.max(0, avgROI + 0.5)).toFixed(4))
          : null,
      };
    };
    const summarizeTaskOutcome = outcome => {
      if (outcome === null || outcome === undefined) return { kind: "null" };
      if (typeof outcome !== "object") return { kind: typeof outcome, value: safeValue(outcome, 120) };
      return {
        kind: Array.isArray(outcome) ? "array" : "object",
        keys: Object.keys(outcome).slice(0, 20).map(key => safeValue(key, 80)),
        deferred: outcome.deferred === true,
        abstained: outcome.abstained === true,
        hasProducedOutput: typeof outcome.hasProducedOutput === "boolean" ? outcome.hasProducedOutput : null,
        homeostatic: outcome.homeostatic === true,
        verified: outcome.verified === true,
        independentEvidence: outcome.independentEvidence === true,
        status: safeValue(outcome.status, 100),
        reason: safeValue(outcome.reason, 180),
        progress: outcome.progress && typeof outcome.progress === "object" ? {
          energyRecovered: Number.isFinite(outcome.progress.energyRecovered) ? Number(outcome.progress.energyRecovered.toFixed(6)) : null,
          coherenceGain: Number.isFinite(outcome.progress.coherenceGain) ? Number(outcome.progress.coherenceGain.toFixed(6)) : null,
          syntaxReconstructions: Number.isFinite(outcome.progress.syntaxReconstructions) ? Number(outcome.progress.syntaxReconstructions.toFixed(6)) : null,
          goalProgressDelta: Number.isFinite(outcome.progress.goalProgressDelta) ? Number(outcome.progress.goalProgressDelta.toFixed(6)) : null,
        } : null,
      };
    };
    const measureTaskLocalGain = (taskType, outcome) => {
      const progress = outcome?.progress && typeof outcome.progress === "object" ? outcome.progress : {};
      const bounded = value => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
      if (taskType === "SLEEP") {
        return bounded(progress.energyRecovered) * 1.5 + bounded(progress.coherenceGain) * 1.5;
      }
      if (taskType === "MEDITATE") return bounded(progress.coherenceGain) * 1.5;
      if (taskType === "LEARN_SYNTAX") {
        return Math.min(1, Math.max(0, Number.isFinite(progress.syntaxReconstructions)
          ? progress.syntaxReconstructions : 0)) * 0.1;
      }
      return 0;
    };
    const activeSubject = () => {
      const dialogue = agent.dialogue || agent.dialogueManager;
      return safeValue(
        dialogue?.activeSubject ||
        dialogue?.currentSubject ||
        dialogue?.getActiveSubject?.() ||
        "",
        180,
      );
    };
    const compactGoal = goal => {
      if (!goal) return null;
      let contextSimilarity = null;
      try {
        const anchors = [];
        const addAnchor = candidate => {
          if (candidate?.b && !anchors.includes(candidate)) anchors.push(candidate);
        };
        addAnchor(agent.ctxSDR);
        addAnchor(agent.workingMemory?.contextSDR);
        for (const explicitGoal of (goalManager?.goals || []).filter(item =>
          item && !item.suspended && item.isExplicitUserTask === true && item.sdr
        ).slice(0, 3)) {
          addAnchor(explicitGoal.sdr);
        }
        if (goal.sdr && typeof goal.sdr.cosine === "function" && anchors.length) {
          const value = Math.max(...anchors.map(anchor => goal.sdr.cosine(anchor)).filter(Number.isFinite));
          contextSimilarity = Number.isFinite(value) ? Number(value.toFixed(4)) : null;
        }
      } catch {}
      return {
        id: safeValue(goal.id, 100),
        description: safeValue(goal.desc, 240),
        priority: Number.isFinite(goal.priority) ? Number(goal.priority.toFixed(4)) : null,
        drive: safeValue(goal.drive, 100),
        attempts: Number.isFinite(goal.attempts) ? goal.attempts : null,
        suspended: goal.suspended === true,
        explicitUserTask: goal.isExplicitUserTask === true,
        contextSimilarity,
      };
    };
    const currentGoalList = () => (goalManager?.goals || []).slice(0, 20).map(compactGoal);
    const boundedPush = (list, item, limit = 1_000) => {
      if (list.length >= limit) {
        policy.droppedEvents++;
        return;
      }
      list.push(item);
    };
    policy.hookAvailability = {
      cognition: Boolean(cognition),
      evaluatePolicy: typeof cognition?.rl?.evaluatePolicy === "function",
      executeCognitiveTask: typeof cognition?._executeCognitiveTask === "function",
      completeCognitiveTask: typeof cognition?._completeCognitiveTask === "function",
      actorCriticLearn: typeof cognition?.rl?.learn === "function",
      identifyLogicalGaps: typeof cognition?._identifyLogicalGaps === "function",
      generateHypothesis: typeof cognition?._generateHypothesis === "function",
      goalManager: Boolean(goalManager),
      goalAdd: typeof goalManager?.addGoal === "function",
      currentGoal: typeof goalManager?.getCurrentGoal === "function",
      actionStream: typeof agent.actionStream?.stepActionStreamCycle === "function",
    };

    // Attribute actor-critic reward updates to the cognitive task currently completing.
    if (policy.hookAvailability.actorCriticLearn) {
      const rl = cognition.rl;
      const originalLearn = rl.learn;
      rl.learn = function(reward, ...args) {
        const active = activeTaskTraces.find(trace => trace.status === "completing");
        if (active) {
          active.actorCriticRewards.push(Number.isFinite(reward) ? Number(reward.toFixed(6)) : null);
        }
        return originalLearn.call(this, reward, ...args);
      };
    }

    // Observe task completion and credit assignment without changing either.
    if (policy.hookAvailability.completeCognitiveTask) {
      const originalComplete = cognition._completeCognitiveTask;
      cognition._completeCognitiveTask = function(taskRecord, completion, ...args) {
        const traceIndex = activeTaskTraces.findIndex(trace =>
          trace.status === "running" && trace.type === taskRecord?.type
        );
        const trace = traceIndex >= 0 ? activeTaskTraces[traceIndex] : null;
        if (trace) trace.status = "completing";
        const beforePerformance = readTaskPerformance(taskRecord?.type);
        const beforeROI = Number.isFinite(this.roi) ? this.roi : null;
        const result = originalComplete.call(this, taskRecord, completion, ...args);
        const afterPerformance = readTaskPerformance(taskRecord?.type);
        const endState = {
          energy: Number.isFinite(agent.energy) ? agent.energy : null,
          fitness: Number.isFinite(agent.fitness) ? Number(agent.fitness.toFixed(6)) : null,
          coherence: Number.isFinite(agent.coherence) ? Number(agent.coherence.toFixed(6)) : null,
          entropy: Number.isFinite(agent.entropy) ? Number(agent.entropy.toFixed(6)) : null,
          graphNodes: Number.isSafeInteger(agent.graph?.nodes?.size) ? agent.graph.nodes.size : null,
        };
        const startState = trace?.startState || {
          energy: taskRecord?.startEnergy ?? null,
          fitness: taskRecord?.startFitness ?? null,
          coherence: taskRecord?.startCoherence ?? null,
          entropy: taskRecord?.startEntropy ?? null,
          graphNodes: taskRecord?.startNodeCount ?? null,
        };
        const completionOutcome = completion?.outcome;
        const measuredGain = measureTaskLocalGain(
          taskRecord?.type,
          completionOutcome && typeof completionOutcome === "object"
            ? completionOutcome
            : trace?.outcome
        );
        const completionError = completion?.error ?? null;
        const event = {
          t: relativeTime(),
          taskType: safeValue(taskRecord?.type, 100),
          durationMs: trace && Number.isFinite(trace.startedAt)
            ? Number((performance.now() - trace.startedAt).toFixed(2))
            : null,
          taskOutcomeCaptured: trace?.outcomeCaptured === true,
          taskErrorCaptured: Boolean(trace?.error),
          rawOutcome: summarizeTaskOutcome(trace?.outcome),
          rawError: trace?.error ? {
            name: safeValue(trace.error.name, 100),
            message: safeValue(trace.error.message || trace.error, 300),
          } : null,
          completionArgumentPresent: completion !== undefined && completion !== null,
          outcomeForwardedToCompletion: Boolean(trace && completionOutcome === trace.outcome),
          errorForwardedToCompletion: Boolean(trace && completionError === trace.error && trace.error),
          completionOutcome: summarizeTaskOutcome(completionOutcome),
          completionError: completionError ? {
            name: safeValue(completionError.name, 100),
            message: safeValue(completionError.message || completionError, 300),
          } : null,
          measuredGain: Number(measuredGain.toFixed(6)),
          noMeasuredProgress: measuredGain <= 1e-9,
          roiBefore: beforeROI,
          roiAfter: Number.isFinite(this.roi) ? Number(this.roi.toFixed(6)) : null,
          taskPerformanceBefore: beforePerformance,
          taskPerformanceAfter: afterPerformance,
          actorCriticRewards: trace?.actorCriticRewards || [],
          startState,
          endState,
          activeSubject: trace?.activeSubject || activeSubject(),
          activeGoals: trace?.activeGoals || currentGoalList(),
        };
        boundedPush(policy.taskCompletions, event, 1_000, "taskCompletions");
        if (trace) {
          trace.status = "completed";
          activeTaskTraces.splice(traceIndex, 1);
        }
        return result;
      };
    }

    // Observe the actor-critic decision without changing the state or its scores.
    if (policy.hookAvailability.evaluatePolicy) {
      const rl = cognition.rl;
      const originalEvaluatePolicy = rl.evaluatePolicy;
      rl.evaluatePolicy = function(state, tasks, ...args) {
        const selected = originalEvaluatePolicy.call(this, state, tasks, ...args);
        boundedPush(policy.policyEvaluations, {
          t: relativeTime(),
          selectedType: safeValue(selected, 100),
          state: {
            curiosity: state?.curiosity ?? null,
            boredom: state?.boredom ?? null,
            coherence: state?.coherence ?? null,
            entropy: state?.entropy ?? null,
            stress: state?.stress ?? null,
            energy: state?.energy ?? null,
          },
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          candidates: (tasks || []).map(task => ({
            type: safeValue(task.type, 100),
            score: Number.isFinite(task.score) ? Number(task.score.toFixed(4)) : null,
            learnedScore: Number.isFinite(task.learnedScore) ? Number(task.learnedScore.toFixed(4)) : null,
            taskPerformance: readTaskPerformance(task.type),
          })),
        });
        return selected;
      };
    }

    // Record the task actually dispatched after policy evaluation.
    if (policy.hookAvailability.executeCognitiveTask) {
      const originalExecute = cognition._executeCognitiveTask;
      cognition._executeCognitiveTask = function(task, ...args) {
        const trace = {
          status: "running",
          startedAt: performance.now(),
          type: safeValue(task?.type, 100),
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          actorCriticRewards: [],
          outcomeCaptured: false,
          outcome: null,
          error: null,
          startState: {
            energy: Number.isFinite(agent.energy) ? agent.energy : null,
            fitness: Number.isFinite(agent.fitness) ? Number(agent.fitness.toFixed(6)) : null,
            coherence: Number.isFinite(agent.coherence) ? Number(agent.coherence.toFixed(6)) : null,
            entropy: Number.isFinite(agent.entropy) ? Number(agent.entropy.toFixed(6)) : null,
            graphNodes: agent.graph?.nodes?.size ?? null,
          },
        };
        boundedPush(policy.selectedTasks, {
          t: relativeTime(),
          type: safeValue(task?.type, 100),
          score: Number.isFinite(task?.score) ? Number(task.score.toFixed(4)) : null,
          learnedScore: Number.isFinite(task.learnedScore) ? Number(task.learnedScore.toFixed(4)) : null,
          taskPerformance: readTaskPerformance(task?.type),
          state: {
            curiosity: agent.curiosity ?? null,
            boredom: agent.boredom ?? null,
            coherence: agent.coherence ?? null,
            entropy: agent.entropy ?? null,
            stress: agent.stress ?? null,
            energy: agent.energy ?? null,
          },
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          graphNodes: agent.graph?.nodes?.size ?? null,
        });
        const originalAction = task?.action;
        const wrappedTask = typeof originalAction === "function" ? {
          ...task,
          action: function(...actionArgs) {
            try {
              const actionResult = originalAction.apply(this, actionArgs);
              if (actionResult && typeof actionResult.then === "function") {
                return actionResult.then(value => {
                  trace.outcome = value;
                  trace.outcomeCaptured = true;
                  return value;
                }, error => {
                  trace.error = error;
                  throw error;
                });
              }
              trace.outcome = actionResult;
              trace.outcomeCaptured = true;
              return actionResult;
            } catch (error) {
              trace.error = error;
              throw error;
            }
          },
        } : task;
        activeTaskTraces.push(trace);
        try {
          return originalExecute.call(this, wrappedTask, ...args);
        } catch (error) {
          trace.status = "dispatch-error";
          const index = activeTaskTraces.indexOf(trace);
          if (index >= 0) activeTaskTraces.splice(index, 1);
          throw error;
        }
      };
    }

    // Record which gaps are scanned while preserving the original return value.
    if (policy.hookAvailability.identifyLogicalGaps) {
      const originalScan = cognition._identifyLogicalGaps;
      cognition._identifyLogicalGaps = function(...args) {
        const beforeIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        const before = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          curiosity: agent.curiosity ?? null,
          boredom: agent.boredom ?? null,
          graphNodes: agent.graph?.nodes?.size ?? null,
          activeGoals: currentGoalList(),
          activeNodeCount: agent.graph?.activeNodeSet?.size ?? 0,
          contextPopcount: agent.ctxSDR?.b?.reduce?.((sum, word) => sum + (Number(word).toString(2).replace(/0/g, "").length), 0) ?? null,
        };
        const result = originalScan.apply(this, args);
        const afterIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        before.immediateNewGoals = (goalManager?.goals || [])
          .filter(goal => !beforeIds.has(goal.id))
          .slice(0, 10)
          .map(compactGoal);
        boundedPush(policy.gapScans, before, 250);
        return result;
      };
    }

    // Hypothesis generation uses a random/active-node seed path; correlate it
    // with the active task and record the graph/goal delta without changing it.
    if (policy.hookAvailability.generateHypothesis) {
      const originalGenerate = cognition._generateHypothesis;
      cognition._generateHypothesis = function(...args) {
        const beforeIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        const snapshot = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          curiosity: agent.curiosity ?? null,
          boredom: agent.boredom ?? null,
          activeGoals: currentGoalList(),
          activeNodeCount: agent.graph?.activeNodeSet?.size ?? 0,
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
        };
        const result = originalGenerate.apply(this, args);
        snapshot.graphNodesAfter = agent.graph?.nodes?.size ?? null;
        snapshot.newGoals = (goalManager?.goals || [])
          .filter(goal => !beforeIds.has(goal.id))
          .slice(0, 10)
          .map(compactGoal);
        boundedPush(policy.hypothesisGenerations, snapshot, 250);
        return result;
      };
    }

    // Preserve actual goal-manager admission outcomes and semantic context score.
    if (policy.hookAvailability.goalAdd) {
      const originalAddGoal = goalManager.addGoal;
      goalManager.addGoal = async function(...args) {
        const description = typeof args[0] === "object"
          ? args[0]?.desc || args[0]?.text || args[0]?.goal || JSON.stringify(args[0])
          : args[0];
        const beforeIds = new Set((this.goals || []).map(goal => goal.id));
        const event = {
          t: relativeTime(),
          description: safeValue(description, 300),
          priority: Number.isFinite(args[1]) ? args[1] : null,
          drive: safeValue(
            args[2] && typeof args[2] === "object" ? args[2].drive : args[5],
            100,
          ),
          activeSubject: activeSubject(),
          goalsBefore: currentGoalList(),
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
        };
        const result = await originalAddGoal.apply(this, args);
        const added = (this.goals || []).filter(goal => !beforeIds.has(goal.id));
        event.resultId = safeValue(result, 100);
        event.admitted = Boolean(result) && added.some(goal => goal.id === result);
        event.addedGoals = added.slice(0, 5).map(compactGoal);
        event.graphNodesAfter = agent.graph?.nodes?.size ?? null;
        boundedPush(policy.goalAdmissions, event, 500);
        return result;
      };
    }

    // Observe the actual selected goal without making extra calls to it.
    if (policy.hookAvailability.currentGoal) {
      const originalCurrentGoal = goalManager.getCurrentGoal;
      goalManager.getCurrentGoal = function(...args) {
        const result = originalCurrentGoal.apply(this, args);
        policy.latestCurrentGoal = result ? compactGoal(result) : null;
        policy.latestCurrentGoalAt = relativeTime();
        if (result) {
          boundedPush(policy.currentGoalSelections, {
            t: relativeTime(),
            goal: policy.latestCurrentGoal,
            activeSubject: activeSubject(),
            activeGoals: (this.goals || []).length,
          }, 2_000);
        }
        return result;
      };
    }

    // Read-only observation of the exact candidate objects and score outputs
    // already computed by the live selector. Never run another candidate scan,
    // invoke the scorer a second time, or alter the selected result.
    const selector = agent.thoughtSelector || agent.inquirySelector;
    const selectorAudit = {
      enabled: Boolean(
        selector &&
        typeof selector.gatherCandidateInquiries === "function" &&
        typeof selector.evaluateCandidateInquiries === "function" &&
        typeof selector.selectNextInquiry === "function" &&
        typeof selector.getCandidateProvenance === "function"
      ),
      inSelect: false,
      lastBatch: [],
      lastRanked: [],
    };
    policy.hookAvailability.selector = selectorAudit.enabled;

    if (selectorAudit.enabled) {
      const originalGather = selector.gatherCandidateInquiries;
      selector.gatherCandidateInquiries = function(...args) {
        const candidates = originalGather.apply(this, args);
        if (selectorAudit.inSelect) {
          selectorAudit.lastBatch = candidates.map(candidate => {
            const provenance = this.getCandidateProvenance(candidate);
            return {
              seed: safeValue(candidate?.seed || candidate?.concept || candidate?.text, 220),
              type: safeValue(candidate?.type || candidate?.inquiryType, 100),
              provenance: provenance ? {
                candidateId: safeValue(provenance.candidateId, 120),
                batchId: safeValue(provenance.batchId, 100),
                candidateIndex: provenance.candidateIndex,
                source: safeValue(provenance.source, 80),
                producer: safeValue(provenance.producer, 100),
                taskId: safeValue(provenance.taskId, 100),
                taskIds: Array.isArray(provenance.taskIds)
                  ? provenance.taskIds.slice(0, 8).map(id => safeValue(id, 100))
                  : [],
              } : null,
            };
          });
          const producers = {};
          for (const candidate of selectorAudit.lastBatch) {
            const producer = candidate.provenance?.producer || "UNKNOWN";
            producers[producer] = (producers[producer] || 0) + 1;
          }
          boundedPush(policy.selectorBatches, {
            t: relativeTime(),
            candidateCount: candidates.length,
            provenanceCount: selectorAudit.lastBatch.filter(candidate => candidate.provenance).length,
            producerCounts: producers,
            candidates: selectorAudit.lastBatch.slice(0, 80),
          }, 500);
        }
        return candidates;
      };

      const originalEvaluate = selector.evaluateCandidateInquiries;
      selector.evaluateCandidateInquiries = function(candidates, ...args) {
        const provenanceBySeed = new Map();
        if (selectorAudit.inSelect && Array.isArray(candidates)) {
          for (const candidate of candidates) {
            const provenance = this.getCandidateProvenance(candidate);
            const seed = String(candidate?.seed || candidate?.concept || candidate?.text || "").trim();
            if (seed && provenance) {
              provenanceBySeed.set(seed, {
                candidateId: safeValue(provenance.candidateId, 120),
                batchId: safeValue(provenance.batchId, 100),
                candidateIndex: provenance.candidateIndex,
                source: safeValue(provenance.source, 80),
                producer: safeValue(provenance.producer, 100),
                taskId: safeValue(provenance.taskId, 100),
                taskIds: Array.isArray(provenance.taskIds)
                  ? provenance.taskIds.slice(0, 8).map(id => safeValue(id, 100))
                  : [],
              });
            }
          }
        }
        const evaluated = originalEvaluate.call(this, candidates, ...args);
        if (selectorAudit.inSelect) {
          selectorAudit.lastRanked = (evaluated || []).slice(0, 20).map((candidate, index) => {
            const seed = String(candidate?.seed || candidate?.concept || "").trim();
            const p = provenanceBySeed.get(seed) || null;
            return {
              rank: index + 1,
              seed: safeValue(seed, 240),
              type: safeValue(candidate?.type || candidate?.inquiryType, 100),
              source: p?.source || null,
              producer: p?.producer || null,
              candidateId: p?.candidateId || null,
              batchId: p?.batchId || null,
              taskId: p?.taskId || null,
              taskIds: p?.taskIds || [],
              compositeScore: Number.isFinite(candidate?.compositeScore) ? Number(candidate.compositeScore.toFixed(4)) : null,
              goalAlignment: Number.isFinite(candidate?.goalAlignment) ? Number(candidate.goalAlignment.toFixed(4)) : null,
              taskContextAlignment: Number.isFinite(candidate?.taskContextAlignment) ? Number(candidate.taskContextAlignment.toFixed(4)) : null,
              expectedEvidenceGain: Number.isFinite(candidate?.expectedEvidenceGain) ? Number(candidate.expectedEvidenceGain.toFixed(4)) : null,
              epistemicUncertainty: Number.isFinite(candidate?.epistemicUncertainty) ? Number(candidate.epistemicUncertainty.toFixed(4)) : null,
              curiosityDrive: Number.isFinite(candidate?.curiosityDrive) ? Number(candidate.curiosityDrive.toFixed(4)) : null,
              verificationYield: Number.isFinite(candidate?.verificationYield) ? Number(candidate.verificationYield.toFixed(4)) : null,
              validationSampleCount: Number.isSafeInteger(candidate?.validationSampleCount) ? candidate.validationSampleCount : null,
              explorationBonus: Number.isFinite(candidate?.explorationBonus) ? Number(candidate.explorationBonus.toFixed(4)) : null,
              circularityPenalty: Number.isFinite(candidate?.circularityPenalty) ? Number(candidate.circularityPenalty.toFixed(4)) : null,
              orthogonalOverlapPenalty: Number.isFinite(candidate?.orthogonalOverlapPenalty) ? Number(candidate.orthogonalOverlapPenalty.toFixed(4)) : null,
              superficialPenaltyScale: Number.isFinite(candidate?.superficialPenaltyScale) ? Number(candidate.superficialPenaltyScale.toFixed(4)) : null,
              circularityScore: Number.isFinite(candidate?.circularityScore) ? Number(candidate.circularityScore.toFixed(4)) : null,
              gapTension: Number.isFinite(candidate?.gapTension) ? Number(candidate.gapTension.toFixed(4)) : null,
              isMerelyInterestingAssociation: candidate?.isMerelyInterestingAssociation === true,
              associationQualityNote: safeValue(candidate?.associationQualityNote, 160),
              mdlEfe: Number.isFinite(candidate?.mdlEval?.efe) ? Number(candidate.mdlEval.efe.toFixed(4)) : null,
              mdlCompressionRatioPct: Number.isFinite(candidate?.mdlEval?.compressionRatioPct)
                ? Number(candidate.mdlEval.compressionRatioPct.toFixed(4))
                : null,
              mdlPolicyId: safeValue(candidate?.mdlEval?.policyId, 80),
              mdlSemanticFidelityPct: Number.isFinite(candidate?.mdlEval?.semanticFidelityPct)
                ? Number(candidate.mdlEval.semanticFidelityPct.toFixed(4))
                : null,
            };
          });
        }
        return evaluated;
      };

      const originalSelect = selector.selectNextInquiry;
      selector.selectNextInquiry = function(...args) {
        selectorAudit.lastBatch = [];
        selectorAudit.lastRanked = [];
        selectorAudit.inSelect = true;
        const goalCountBefore = Array.isArray(goalManager?.goals) ? goalManager.goals.length : null;
        const activeGoalsBefore = currentGoalList();
        const activeSubjectBefore = activeSubject();
        const curiosityBefore = Number.isFinite(agent.curiosity) ? agent.curiosity : null;
        const boredomBefore = Number.isFinite(agent.boredom) ? agent.boredom : null;
        const stressBefore = Number.isFinite(agent.stress) ? agent.stress : null;
        const homeostasis = agent.homeostasisEngine || agent.affectiveHomeostasisEngine;
        const homeostasisMode = safeValue(homeostasis?.mode, 100);
        const energy = Number.isFinite(homeostasis?.metabolicEnergy) ? homeostasis.metabolicEnergy : null;
        let result;
        try {
          result = originalSelect.apply(this, args);
        } finally {
          selectorAudit.inSelect = false;
        }
        const selectedSeed = safeValue(result?.inquiry?.rawSeed || result?.inquiry?.seed, 240);
        const selected = selectorAudit.lastRanked.find(candidate => candidate.seed === selectedSeed) ||
          selectorAudit.lastRanked.find(candidate => candidate.rank === 1) || null;
        const selectedTaskOwned = Boolean(selected?.taskId || (selected?.taskIds || []).length);
        const event = {
          t: relativeTime(),
          result: {
            hasUsefulWork: result?.hasUsefulWork === true,
            reason: safeValue(result?.reason, 100),
            topScore: Number.isFinite(result?.topScore) ? Number(result.topScore.toFixed(4)) : null,
            selectedSeed,
            selectedType: safeValue(result?.inquiry?.type, 100),
          },
          selectedCandidate: selected,
          candidateCount: selectorAudit.lastBatch.length,
          provenanceCount: selectorAudit.lastBatch.filter(candidate => candidate.provenance).length,
          rankedCandidateCount: selectorAudit.lastRanked.length,
          activeSubject: activeSubjectBefore,
          activeGoal: policy.latestCurrentGoal,
          activeGoalCount: goalCountBefore,
          activeGoals: activeGoalsBefore,
          selectedTaskOwned,
          curiosity: curiosityBefore,
          boredom: boredomBefore,
          stress: stressBefore,
          homeostasisMode,
          metabolicEnergy: energy,
          graphNodeCount: agent.graph?.nodes?.size ?? null,
          wisdomScore: Number.isFinite(selector.wisdomScore) ? selector.wisdomScore : null,
          validatedEvidenceCount: Number.isSafeInteger(selector.validatedEvidenceCount) ? selector.validatedEvidenceCount : null,
          usefulWorkThresholdConfigured: Number.isFinite(selector.minUsefulWorkThreshold)
            ? selector.minUsefulWorkThreshold
            : null,
          dynamicUsefulWorkThreshold: Number.isFinite(agent.metaLearner?.dynamicMetaTuner?.params?.usefulWorkThreshold)
            ? agent.metaLearner.dynamicMetaTuner.params.usefulWorkThreshold
            : null,
          candidates: selectorAudit.lastRanked,
        };
        boundedPush(policy.selectorDecisions, event, 1_000);
        return result;
      };
    }

    // Correlate divergence/self-awareness signals already emitted by the running
    // agent. These listeners only copy event metadata; they do not issue reviews.
    for (const eventName of ["SYS_THOUGHT_PROPOSAL", "CORTEX_OPINION", "CORTEX_QUESTION", "CORTEX_ANSWER"]) {
      agent.bus.on(eventName, event => {
        if (!event) return;
        boundedPush(policy.divergenceSignals, {
          t: relativeTime(),
          eventName,
          id: safeValue(event.id, 100),
          origin: safeValue(event.origin, 80),
          source: safeValue(event.source, 80),
          target: safeValue(event.target, 80),
          questionType: safeValue(event.questionType, 80),
          confidence: Number.isFinite(event.confidence) ? Number(event.confidence.toFixed(4)) : null,
          score: Number.isFinite(event.score) ? Number(event.score.toFixed(4)) : null,
          description: safeValue(event.description, 240),
          message: safeValue(event.message, 500),
          answer: safeValue(event.answer, 500),
        }, 1_000);
      });
    }

    // Also capture SelfAwarenessEngine divergence judgments emitted as SYS_LOG.
    agent.bus.on("SYS_LOG", event => {
      const message = String(event?.msg || "");
      if (!/low metacognitive resonance|trajectory diverges from active goal context|valid creative divergent reasoning|context drift/i.test(message)) return;
      boundedPush(policy.divergenceSignals, {
        t: relativeTime(),
        eventName: "SYS_LOG",
        type: safeValue(event?.type, 80),
        message: safeValue(message, 500),
      }, 1_000);
    });

    // Correlate selected goal/tool execution outcomes with the policy/goal state.
    if (policy.hookAvailability.actionStream) {
      const stream = agent.actionStream;
      const originalStep = stream.stepActionStreamCycle;
      stream.stepActionStreamCycle = async function(...args) {
        const event = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
          actionCountBefore: Number.isSafeInteger(this.totalActionsExecuted) ? this.totalActionsExecuted : null,
        };
        try {
          const result = await originalStep.apply(this, args);
          event.result = result && typeof result === "object" ? {
            executed: result.executed ?? null,
            deferred: result.deferred ?? null,
            tool: safeValue(result.tool || result.toolName || result.action?.tool, 100),
            goal: safeValue(result.goal || result.goalDesc, 240),
            reason: safeValue(result.reason, 240),
          } : safeValue(result, 240);
          return result;
        } catch (error) {
          event.error = safeValue(error?.message || error, 300);
          throw error;
        } finally {
          event.graphNodesAfter = agent.graph?.nodes?.size ?? null;
          event.actionCountAfter = Number.isSafeInteger(this.totalActionsExecuted) ? this.totalActionsExecuted : null;
          boundedPush(policy.actionStreamOutcomes, event, 500);
        }
      };
    }

    agent.bus.on("SYS_LOG", event => {
      if (!event) return;
      if (capture.sysLog.length >= capture.maxEvents) {
        capture.overflow.sysLog++;
        return;
      }
      capture.sysLog.push({
        t: relativeTime(),
        type: safeValue(event.type, 80),
        msg: safeValue(event.msg, 1_800),
      });
    });

    agent.bus.on("SYS_DLG", event => {
      if (!event) return;
      if (capture.dialogue.length >= capture.maxEvents) {
        capture.overflow.dialogue++;
        return;
      }
      capture.dialogue.push({
        t: relativeTime(),
        src: safeValue(event.src, 80),
        tag: safeValue(event.tag, 80),
        msg: safeValue(event.msg, 2_500),
      });
    });

    agent.bus.on("SYS_METRICS", event => {
      if (!event) return;
      if (capture.metrics.length >= capture.maxEvents) {
        capture.overflow.metrics++;
        return;
      }
      capture.metrics.push({
        t: relativeTime(),
        values: {
          st: event.st ?? null,
          cu: event.cu ?? null,
          co: event.co ?? null,
          pr: event.pr ?? null,
          bor: event.bor ?? null,
          ent: event.ent ?? null,
          nd: event.nd ?? null,
          shf: event.shf ?? null,
          bdg: event.bdg ?? null,
          state: event.state ?? null,
          fit: event.fit ?? null,
          aa: event.aa ?? null,
        },
      });
    });

    agent.bus.on("SYS_ACTION_COUNTER", event => {
      if (!event) return;
      if (capture.actionCounters.length >= capture.maxEvents) {
        capture.overflow.actionCounters++;
        return;
      }
      capture.actionCounters.push({
        t: relativeTime(),
        count: Number.isSafeInteger(event.count) ? event.count : null,
        source: safeValue(event.source, 80),
        operation: safeValue(event.operation, 80),
      });
    });

    agent.bus.on("AUTONOMOUS_QA_ASSESSED", event => {
      if (!event) return;
      if (capture.qaAssessments.length >= capture.maxEvents) {
        capture.overflow.qaAssessments++;
        return;
      }
      capture.qaAssessments.push({
        t: relativeTime(),
        assertion: safeValue(event.assertion, 1_200),
        normalizedAssertion: safeValue(event.normalizedAssertion, 500),
        verificationStatus: safeValue(event.verificationStatus, 100),
        reason: safeValue(event.reason, 500),
        retrievedAnswer: safeValue(event.retrievedAnswer, 700),
        parseEligible: event.parseEligible === true,
        internallyConsistent: event.internallyConsistent === true,
        independentEvidence: event.independentEvidence === true,
        verified: event.verified === true,
        similarity: Number.isFinite(event.similarity) ? Number(Number(event.similarity).toFixed(4)) : null,
      });
    });

    agent.bus.on("AUTONOMOUS_QA_SKIPPED", event => {
      if (!event) return;
      if (capture.qaSkippedSummaries.length >= capture.maxEvents) {
        capture.overflow.qaSkippedSummaries++;
        return;
      }
      capture.qaSkippedSummaries.push({
        t: relativeTime(),
        source: safeValue(event.source, 100),
        status: safeValue(event.status, 100),
        candidateType: safeValue(event.candidateType, 100),
        reason: safeValue(event.reason, 120),
        invalidCandidateCount: Number.isSafeInteger(event.invalidCandidateCount)
          ? event.invalidCandidateCount
          : null,
        thoughtChainId: Number.isSafeInteger(event.thoughtChainId)
          ? event.thoughtChainId
          : null,
      });
    });

    function safeValue(value, limit) {
      return String(value ?? "").replace(/\u0000/g, "").slice(0, limit);
    }
  }, MAX_EVENTS);

  async function snapshot(label, t) {
    return page.evaluate(({ label, t }) => {
      const agent = window.Octopus;
      const text = id => document.getElementById(id)?.textContent?.trim() ?? null;
      const nodes = agent.graph?.nodes?.size ?? null;
      const goals = agent.metaprocess?.goalManager?.goals || [];
      return {
        label,
        t,
        uiParameters: {
          state: text("ui-sys-text"),
          stress: text("ui-stress"),
          curiosity: text("ui-cur"),
          coherence: text("ui-coh"),
          presence: text("ui-pres"),
          boredom: text("ui-bor"),
          entropy: text("ui-ent"),
          budget: text("ui-budget"),
          nodes: text("ui-nodes-mind"),
          shifts: text("ui-shifts"),
          fitness: text("ui-fitness-mind"),
          automatedActions: text("ui-auto-acts-mind"),
        },
        graphNodes: nodes,
        activeGoalCount: goals.length,
        activeGoals: goals.slice(0, 20).map(goal => ({
          description: String(goal.desc || "").slice(0, 240),
          priority: Number.isFinite(goal.priority) ? Number(Number(goal.priority).toFixed(4)) : null,
          drive: goal.drive || null,
        })),
        autoActCount: Number.isSafeInteger(agent.autoActCount) ? agent.autoActCount : null,
        actionStreamCount: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : null,
        dialogueDomCount: document.querySelectorAll("#dialogue-log .msg").length,
        terminalDomCount: document.querySelectorAll("#terminal-log .t-msg").length,
      };
    }, { label, t });
  }

  console.log(`[selector A/A] ${RUN_LABEL} booted; build=${BUILD_SHA}; prompts=${turns.length}; observationMs=${OBSERVE_MS}; sampleIntervalMs=${SAMPLE_INTERVAL_MS}`);
  const snapshots = [await snapshot("boot", 0)];
  const dialogueTurns = [];
  let stopAfterTimeout = false;

  for (const turn of turns) {
    if (stopAfterTimeout) break;
    const beforeCount = await page.locator("#dialogue-log .msg").count();
    await page.locator("#user-input").fill(turn.prompt);
    await page.locator("#btn-send").click();

    let received = false;
    let waitError = null;
    try {
      await page.waitForFunction(
        prompt => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          let userIndex = -1;
          for (let index = messages.length - 1; index >= 0; index--) {
            const sender = messages[index].querySelector(".msg-sender")?.textContent?.trim();
            const body = messages[index].querySelector(".msg-body")?.textContent?.trim();
            if (sender === "USER" && body === prompt) {
              userIndex = index;
              break;
            }
          }
          if (userIndex < 0) return false;
          return messages.slice(userIndex + 1).some(message => {
            const sender = message.querySelector(".msg-sender")?.textContent?.trim();
            const body = message.querySelector(".msg-body")?.textContent?.trim();
            return sender && sender !== "USER" && Boolean(body);
          });
        },
        turn.prompt,
        { timeout: TURN_TIMEOUT_MS },
      );
      received = true;
    } catch (error) {
      waitError = safeString(error.message);
      stopAfterTimeout = true;
    }

    await page.waitForTimeout(400);
    const turnResult = await page.evaluate(({ turn, beforeCount, received, waitError }) => {
      const messages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map((element, index) => ({
        index,
        sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
        tag: element.querySelector(".msg-tag")?.textContent?.trim() || "",
        time: element.querySelector(".msg-time")?.textContent?.trim() || "",
        text: element.querySelector(".msg-body")?.textContent?.trim() || "",
      }));
      let userIndex = -1;
      for (let index = messages.length - 1; index >= 0; index--) {
        if (messages[index].sender === "USER" && messages[index].text === turn.prompt) {
          userIndex = index;
          break;
        }
      }
      const nextUserIndex = messages.findIndex((message, index) =>
        index > userIndex && message.sender === "USER"
      );
      const endIndex = nextUserIndex < 0 ? messages.length : nextUserIndex;
      const turnMessages = userIndex >= 0 ? messages.slice(userIndex, endIndex) : [];
      const replies = turnMessages.filter(message => message.sender !== "USER");
      return {
        id: turn.id,
        kind: turn.kind,
        prompt: turn.prompt,
        received,
        waitError,
        beforeCount,
        afterCount: messages.length,
        renderedMessages: turnMessages,
        replyText: replies.map(message => message.text).join("\n").trim(),
        replyCount: replies.length,
      };
    }, { turn, beforeCount, received, waitError });

    dialogueTurns.push(turnResult);
    snapshots.push(await snapshot("after:" + turn.id, Math.max(0, Date.now() - harnessStartedAt)));
    console.log(`[selector A/A] ${RUN_LABEL} dialogue turn ${dialogueTurns.length}/${turns.length}; received=${received}; replies=${turnResult.replyCount}`);
    if (!received) break;
  }

  const observationStartedAt = performance.now();
  const sampleIntervalMs = SAMPLE_INTERVAL_MS;
  let observationSampleCount = 0;
  console.log(`[selector A/A] ${RUN_LABEL} starting autonomous observation for ${OBSERVE_MS}ms`);
  while (performance.now() - observationStartedAt < OBSERVE_MS) {
    await page.waitForTimeout(sampleIntervalMs);
    snapshots.push(await snapshot(
      "observation",
      Math.max(0, Date.now() - harnessStartedAt),
    ));
    observationSampleCount++;
    if (observationSampleCount % 3 === 0) {
      const counts = await page.evaluate(() => {
        const capture = window.__liveCognitiveOutputTest;
        return {
          selectorDecisions: capture?.cognitivePolicy?.selectorDecisions?.length ?? 0,
          currentGoalSnapshots: capture?.cognitivePolicy?.currentGoalSelections?.length ?? 0,
        };
      });
      console.log(`[selector A/A] ${RUN_LABEL} sample ${observationSampleCount}; selectorDecisions=${counts.selectorDecisions}; currentGoalSnapshots=${counts.currentGoalSnapshots}`);
    }
  }
  console.log(`[selector A/A] ${RUN_LABEL} observation complete; samples=${observationSampleCount}`);

  const finalState = await page.evaluate(() => {
    const agent = window.Octopus;
    const nodes = Array.from(agent.graph?.nodes?.values?.() || []);
    const subject = nodes.find(node =>
      String(node.lbl || "").toLowerCase().trim() === "obsidian anemometer"
    );
    const readEdges = node => {
      const result = {};
      if (!node) return result;
      for (let index = 0; index < (node.oIds || []).length; index++) {
        const relation = String(node.oRels?.[index] || "").toLowerCase().trim();
        if (!relation) continue;
        const target = agent.graph.nodes.get(node.oIds[index]);
        result[relation] = String(target?.lbl || node.oNames?.[index] || "");
      }
      return result;
    };

    const questions = [
      "What does obsidian anemometer measure?",
      "Where does it measure airflow?",
      "Does it transmit telemetry?",
      "What measures airflow?",
      "What does obsidian anemometer record?",
    ];
    const memoryAnswers = questions.map(question => ({
      question,
      answer: typeof agent.knowledge?.answerQuestionFromMemory === "function"
        ? agent.knowledge.answerQuestionFromMemory(question)
        : null,
    }));

    const dialogueMessages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map(element => ({
      sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
      tag: element.querySelector(".msg-tag")?.textContent?.trim() || "",
      text: element.querySelector(".msg-body")?.textContent?.trim() || "",
    }));

    return {
      graphNodeCount: agent.graph?.nodes?.size ?? null,
      newGraphNodes: nodes.length,
      subjectNodeFound: Boolean(subject),
      subjectEdges: readEdges(subject),
      memoryAnswers,
      dialogueMessages,
      activeGoals: (agent.metaprocess?.goalManager?.goals || []).slice(0, 30).map(goal => ({
        description: String(goal.desc || "").slice(0, 240),
        priority: Number.isFinite(goal.priority) ? Number(Number(goal.priority).toFixed(4)) : null,
        drive: goal.drive || null,
      })),
      actionCounters: {
        autoActCount: agent.autoActCount ?? null,
        actionStreamTotalActionsExecuted: agent.actionStream?.totalActionsExecuted ?? null,
      },
      terminalDomTail: Array.from(document.querySelectorAll("#terminal-log .t-msg"))
        .slice(-80)
        .map(element => (element.textContent || "").trim().slice(0, 900)),
    };
  });

  const vfsOutput = await page.evaluate(async () => {
    const registry = window.Octopus?.ToolForge?.registry;
    const listTool = registry?.get?.("fs_list");
    const readTool = registry?.get?.("fs_read");
    const diagnosticsTool = registry?.get?.("vfs_storage_diagnostics");
    if (typeof listTool?.fn !== "function" || typeof readTool?.fn !== "function" ||
        typeof diagnosticsTool?.fn !== "function") {
      return { available: false, reason: "One or more native read-only VFS tools are unavailable." };
    }

    const readDiagnostics = async () => {
      const value = await diagnosticsTool.fn("60000");
      return typeof value === "string" ? JSON.parse(value) : value;
    };
    const diagnosticsBefore = await readDiagnostics();
    const listing = await listTool.fn("/");
    const filePaths = String(listing || "").split(/\r?\n/)
      .slice(1)
      .map(value => value.trim())
      .filter(value => value.startsWith("/") && !value.endsWith("/"));
    const pathSet = new Set(filePaths);
    const recentDailyLogs = filePaths
      .filter(value => value.startsWith("/memory/logs_") && /^\d{4}-\d{2}-\d{2}\.txt$/.test(value.slice("/memory/logs_".length)))
      .sort()
      .reverse()
      .slice(0, 3);
    const structuredKnowledgePaths = filePaths
      .filter(value => value.startsWith("/knowledge/") || value.startsWith("/facts/"))
      .sort()
      .slice(0, 8);
    const corePaths = [
      "/memory/thought_log.txt",
      "/memory/scratchpad.txt",
      "/memory/artifacts.json",
      "/memory/long_term_knowledge.json",
      "/memory/long_term.txt",
      "/memory/semantic_lexical_index.json",
      "/memory/thought_stream.json",
      "/memory/autobiography.json",
      "/memory/autobiography.md",
      "/memory/hierarchical_plan.json",
      "/memory/learning_desires.json",
      "/memory/memoir_book.json",
      "/memory/memoir_book.md",
      "/memory/system_log.txt",
      "/artifacts/index.json",
    ].filter(value => pathSet.has(value));
    const largestArtifactPaths = (diagnosticsBefore.artifactDirectory?.largestFiles || [])
      .map(item => item.path)
      .filter(value => typeof value === "string" && pathSet.has(value));
    const selectedPaths = [...new Set([
      ...corePaths,
      ...recentDailyLogs,
      ...structuredKnowledgePaths,
      ...largestArtifactPaths,
    ])].slice(0, 32);

    const selectedFiles = await Promise.all(selectedPaths.map(async filePath => {
      try {
        const raw = await readTool.fn(filePath);
        const marker = `[${filePath}]:\n`;
        const exists = typeof raw === "string" && raw.startsWith(marker);
        const fileContent = exists ? raw.slice(marker.length) : "";
        const maxPreviewChars = filePath.endsWith("thought_log.txt") ? 24_000
          : filePath.endsWith("scratchpad.txt") ? 12_000
          : filePath.endsWith("long_term_knowledge.json") ? 64_000
          : filePath.endsWith("long_term.txt") ? 40_000
          : filePath.endsWith("thought_stream.json") ? 24_000
          : filePath.endsWith("autobiography.json") ? 32_000
          : filePath.endsWith("memoir_book.json") ? 40_000
          : filePath.endsWith("semantic_lexical_index.json") ? 8_000
          : 20_000;
        const preview = fileContent.length > maxPreviewChars
          ? (filePath.endsWith("thought_log.txt") || filePath.endsWith("scratchpad.txt")
            ? fileContent.slice(-maxPreviewChars)
            : fileContent.slice(0, maxPreviewChars))
          : fileContent;
        let sha256 = null;
        try {
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fileContent));
          sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        } catch {}
        return {
          path: filePath,
          exists,
          contentChars: fileContent.length,
          truncated: fileContent.length > maxPreviewChars,
          previewPolicy: filePath.endsWith("thought_log.txt") || filePath.endsWith("scratchpad.txt")
            ? "tail" : "head",
          sha256,
          contentPreview: preview,
        };
      } catch (error) {
        return { path: filePath, exists: false, readError: String(error?.message || error) };
      }
    }));

    const diagnosticsAfter = await readDiagnostics();
    const pathCounts = {
      total: filePaths.length,
      memory: filePaths.filter(value => value.startsWith("/memory/")).length,
      artifacts: filePaths.filter(value => value.startsWith("/artifacts/")).length,
      knowledge: filePaths.filter(value => value.startsWith("/knowledge/")).length,
      facts: filePaths.filter(value => value.startsWith("/facts/")).length,
      other: filePaths.filter(value =>
        !value.startsWith("/memory/") && !value.startsWith("/artifacts/") &&
        !value.startsWith("/knowledge/") && !value.startsWith("/facts/")
      ).length,
    };
    const stableDiagnosticFields =
      diagnosticsBefore.fileCount === diagnosticsAfter.fileCount &&
      diagnosticsBefore.capacity?.accountedSize === diagnosticsAfter.capacity?.accountedSize &&
      diagnosticsBefore.recentMutations?.ringEntryCount === diagnosticsAfter.recentMutations?.ringEntryCount &&
      diagnosticsBefore.recentMutations?.sampledEventCount === diagnosticsAfter.recentMutations?.sampledEventCount;

    return {
      available: true,
      captureMode: "read-only native fs_list, fs_read and vfs_storage_diagnostics tool calls",
      pathCounts,
      filePaths: filePaths.slice(0, 1_500),
      filePathsTruncated: filePaths.length > 1_500,
      artifactDirectory: diagnosticsBefore.artifactDirectory || null,
      storageClasses: diagnosticsBefore.classes || [],
      capacity: diagnosticsBefore.capacity || null,
      selectedFiles,
      selectedFileCount: selectedFiles.length,
      readFailures: selectedFiles.filter(item => item.readError || !item.exists).map(item => item.path),
      diagnosticReadOnlyCheck: {
        repeatedMetadataStableDuringCapture: stableDiagnosticFields,
        beforeFileCount: diagnosticsBefore.fileCount,
        afterFileCount: diagnosticsAfter.fileCount,
        beforeAccountedSize: diagnosticsBefore.capacity?.accountedSize ?? null,
        afterAccountedSize: diagnosticsAfter.capacity?.accountedSize ?? null,
        beforeMutationRingEntries: diagnosticsBefore.recentMutations?.ringEntryCount ?? null,
        afterMutationRingEntries: diagnosticsAfter.recentMutations?.ringEntryCount ?? null,
        note: "Concurrent autonomous writes can change metadata during capture; this field detects, but does not attribute, such changes."
      },
    };
  });

  const capture = await page.evaluate(() => window.__liveCognitiveOutputTest);
  const repliesById = Object.fromEntries(dialogueTurns.map(turn => [turn.id, turn.replyText]));
  const contains = (text, value) => String(text || "").toLowerCase().includes(value.toLowerCase());
  const correctedReply = repliesById["corrected-value-query"] || "";
  const pronounReply = repliesById["pronoun-locator-query"] || "";
  const denialReply = repliesById["negative-polarity-query"] || "";
  const inverseReply = repliesById["inverse-subject-query"] || "";
  const retractedReply = repliesById["retracted-fact-query"] || "";
  const unknownReply = repliesById["unknown-claim-query"] || "";

  const assertionReply = repliesById["assert-measurement"] || "";
  const initialRecallReply = repliesById["initial-value-recall"] || "";
  const possessiveAssertionReply = repliesById["possessive-follow-up"] || "";
  const possessiveRecallReply = repliesById["possessive-fact-recall"] || "";
  const denialAssertionReply = repliesById["negative-assertion"] || "";

  const logCounts = capture.sysLog.reduce((counts, event) => {
    counts[event.type] = (counts[event.type] || 0) + 1;
    return counts;
  }, {});
  const policyEvents = capture.cognitivePolicy.policyEvaluations;
  const selectedTaskCounts = capture.cognitivePolicy.selectedTasks.reduce((counts, event) => {
    counts[event.type] = (counts[event.type] || 0) + 1;
    return counts;
  }, {});
  const selectedTaskRanks = policyEvents.map(event => {
    const ordered = [...event.candidates].filter(candidate => Number.isFinite(candidate.score))
      .sort((a, b) => b.score - a.score);
    const rank = ordered.findIndex(candidate => candidate.type === event.selectedType);
    return rank < 0 ? null : rank + 1;
  }).filter(Number.isFinite);
  const mean = values => values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
    : null;
  const activeGoalCounts = policyEvents.map(event => event.activeGoals.length);
  const noGoalPolicyEvents = policyEvents.filter(event => event.activeGoals.length === 0);
  const goalAdmissions = capture.cognitivePolicy.goalAdmissions;
  const admittedGoals = goalAdmissions.filter(event => event.admitted);
  const admittedGoalSimilarities = admittedGoals.flatMap(event =>
    event.addedGoals.map(goal => goal.contextSimilarity).filter(Number.isFinite)
  );
  const lowResonanceAdmissions = admittedGoals.filter(event =>
    event.addedGoals.some(goal =>
      Number.isFinite(goal.contextSimilarity) && goal.contextSimilarity < 0.25
    )
  ).length;
  const reflectionPreinjectionEvents = capture.sysLog
    .filter(event => event.type === "REFLECTION_PREINJECTION")
    .map(event => {
      try { return { t: event.t, ...JSON.parse(event.msg) }; }
      catch { return { t: event.t, parseError: true, raw: safeString(event.msg, 800) }; }
    });
  const reflectionPreinjectionErrors = capture.sysLog
    .filter(event => event.type === "REFLECTION_PREINJECTION_ERROR");
  const reflectionPreScores = reflectionPreinjectionEvents
    .map(event => event.preInjectionBest)
    .filter(Number.isFinite);
  const reflectionWorkingMemoryBefore = reflectionPreinjectionEvents
    .map(event => event.workingMemoryBeforeCosine)
    .filter(Number.isFinite);
  const reflectionWorkingMemoryAfter = reflectionPreinjectionEvents
    .map(event => event.simulatedWorkingMemoryAfterCosine)
    .filter(Number.isFinite);
  const reflectionPreinjectionSummary = {
    candidateCount: reflectionPreinjectionEvents.length,
    instrumentationErrorCount: reflectionPreinjectionErrors.length,
    noPreInjectionAnchorCount: reflectionPreinjectionEvents.filter(event =>
      !Number.isFinite(event.preInjectionBest)
    ).length,
    meanLiveContextCosine: mean(reflectionPreinjectionEvents
      .map(event => event.liveContextCosine).filter(Number.isFinite)),
    meanBestPreInjectionCosine: mean(reflectionPreScores),
    meanWorkingMemoryCosineBefore: mean(reflectionWorkingMemoryBefore),
    meanSimulatedWorkingMemoryCosineAfter: mean(reflectionWorkingMemoryAfter),
    meanSelfConditioningLift: reflectionPreinjectionEvents
      .map(event =>
        Number.isFinite(event.simulatedWorkingMemoryAfterCosine) &&
        Number.isFinite(event.workingMemoryBeforeCosine)
          ? event.simulatedWorkingMemoryAfterCosine - event.workingMemoryBeforeCosine
          : null
      )
      .filter(Number.isFinite)
      .length
      ? mean(reflectionPreinjectionEvents
          .map(event =>
            Number.isFinite(event.simulatedWorkingMemoryAfterCosine) &&
            Number.isFinite(event.workingMemoryBeforeCosine)
              ? event.simulatedWorkingMemoryAfterCosine - event.workingMemoryBeforeCosine
              : null
          )
          .filter(Number.isFinite))
      : null,
    samples: reflectionPreinjectionEvents.slice(0, 100),
    gateDecisionCount: reflectionPreinjectionEvents.filter(event => typeof event.admitted === "boolean").length,
    admittedCandidateCount: reflectionPreinjectionEvents.filter(event => event.admitted === true).length,
    heldCandidateCount: reflectionPreinjectionEvents.filter(event => event.admitted === false).length,
    workingMemorySnapshotCount: reflectionPreinjectionEvents.filter(event =>
      event.workingMemorySnapshotAvailable === true &&
      typeof event.workingMemoryUnchanged === "boolean"
    ).length,
    heldWithoutContextMutationCount: reflectionPreinjectionEvents.filter(event =>
      event.admitted === false &&
      event.workingMemorySnapshotAvailable === true &&
      event.workingMemoryUnchanged === true &&
      event.contextMutationObserved === false
    ).length,
    admittedWithObservedMutationCount: reflectionPreinjectionEvents.filter(event =>
      event.admitted === true &&
      event.workingMemorySnapshotAvailable === true &&
      event.contextMutationObserved === true
    ).length,
    admissionReasons: reflectionPreinjectionEvents.reduce((counts, event) => {
      if (event.decisionReason) counts[event.decisionReason] = (counts[event.decisionReason] || 0) + 1;
      return counts;
    }, {}),
  };
  const selectorDecisionRecords = capture.cognitivePolicy.selectorDecisions;
  const selectorRestorativeYieldDecisions = selectorDecisionRecords.filter(
    event => event.result?.reason === "RESTORATIVE_QUIESCENCE"
  );
  const selectorDecisionsRequiringCandidateBatch = selectorDecisionRecords.filter(
    event => event.result?.reason !== "RESTORATIVE_QUIESCENCE"
  );
  const cognitivePolicySummary = {
    policyEvaluationCount: policyEvents.length,
    selectedTaskCounts,
    selectionMeanScoreRank: mean(selectedTaskRanks),
    selectedBestScoringCandidateRate: selectedTaskRanks.length
      ? Number((selectedTaskRanks.filter(rank => rank === 1).length / selectedTaskRanks.length).toFixed(4))
      : null,
    noGoalPolicyEventCount: noGoalPolicyEvents.length,
    noGoalSelectedTaskCounts: noGoalPolicyEvents.reduce((counts, event) => {
      counts[event.selectedType] = (counts[event.selectedType] || 0) + 1;
      return counts;
    }, {}),
    meanCuriosityAtSelection: mean(policyEvents.map(event => event.state.curiosity).filter(Number.isFinite)),
    meanBoredomAtSelection: mean(policyEvents.map(event => event.state.boredom).filter(Number.isFinite)),
    meanGoalCountAtSelection: mean(activeGoalCounts),
    gapScanCount: capture.cognitivePolicy.gapScans.length,
    hypothesisGenerationCount: capture.cognitivePolicy.hypothesisGenerations.length,
    goalAdmissionAttempts: goalAdmissions.length,
    admittedGoalCount: admittedGoals.length,
    rejectedGoalCount: goalAdmissions.length - admittedGoals.length,
    admittedGoalDriveCounts: admittedGoals.reduce((counts, event) => {
      const key = event.drive || "(none)";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    meanAdmittedGoalContextSimilarity: mean(admittedGoalSimilarities),
    selectorDecisionCount: capture.cognitivePolicy.selectorDecisions.length,
    selectorBatchCount: capture.cognitivePolicy.selectorBatches.length,
    selectorRestorativeYieldDecisionCount: selectorRestorativeYieldDecisions.length,
    selectorDecisionsRequiringCandidateBatch: selectorDecisionsRequiringCandidateBatch.length,
    selectorDivergenceSignalCount: capture.cognitivePolicy.divergenceSignals.length,
    selectorProducerSelectionCounts: capture.cognitivePolicy.selectorDecisions.reduce((counts, event) => {
      const key = event.selectedCandidate?.producer || "(no-provenance)";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    selectorSourceSelectionCounts: capture.cognitivePolicy.selectorDecisions.reduce((counts, event) => {
      const key = event.selectedCandidate?.source || "(no-provenance)";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    selectorSelectionsWithoutActiveGoal: capture.cognitivePolicy.selectorDecisions.filter(event => !event.activeGoal).length,
    selectorSelectionsWithoutTrustedTaskOwner: capture.cognitivePolicy.selectorDecisions.filter(event => !event.selectedTaskOwned).length,
    selectorSelectionsMissingCandidateProvenance: capture.cognitivePolicy.selectorDecisions.filter(event => !event.selectedCandidate?.candidateId).length,
    taskCompletionCount: capture.cognitivePolicy.taskCompletions.length,
    taskCompletionOutcomeForwardedCount: capture.cognitivePolicy.taskCompletions.filter(event => event.outcomeForwardedToCompletion).length,
    taskCompletionErrorForwardedCount: capture.cognitivePolicy.taskCompletions.filter(event => event.errorForwardedToCompletion).length,
    taskCompletionNoMeasuredProgressCount: capture.cognitivePolicy.taskCompletions.filter(event => event.noMeasuredProgress).length,
    taskCompletionNoProgressWithPositiveROICount: capture.cognitivePolicy.taskCompletions.filter(event => event.noMeasuredProgress && (event.roiAfter ?? 0) > 0).length,
    taskCompletionUncompletedCount: capture.cognitivePolicy.taskCompletions.filter(event =>
      event.rawOutcome?.deferred === true || event.rawOutcome?.abstained === true ||
      event.rawOutcome?.hasProducedOutput === false || Boolean(event.rawError)
    ).length,
    taskCompletionUncompletedWithPositiveROICount: capture.cognitivePolicy.taskCompletions.filter(event =>
      (event.rawOutcome?.deferred === true || event.rawOutcome?.abstained === true ||
       event.rawOutcome?.hasProducedOutput === false || Boolean(event.rawError)) &&
      (event.roiAfter ?? 0) > 0
    ).length,
    meanTaskROI: mean(capture.cognitivePolicy.taskCompletions.map(event => event.roiAfter).filter(Number.isFinite)),
    meanTaskPerformanceMultiplierAfter: mean(capture.cognitivePolicy.taskCompletions
      .map(event => event.taskPerformanceAfter?.multiplier).filter(Number.isFinite)),
    meanSelectedGoalAlignment: mean(capture.cognitivePolicy.selectorDecisions
      .map(event => event.selectedCandidate?.goalAlignment).filter(Number.isFinite)),
    meanSelectedCompositeScore: mean(capture.cognitivePolicy.selectorDecisions
      .map(event => event.selectedCandidate?.compositeScore).filter(Number.isFinite)),
    meanSelectedCuriosity: mean(capture.cognitivePolicy.selectorDecisions
      .map(event => event.curiosity).filter(Number.isFinite)),
    meanSelectedBoredom: mean(capture.cognitivePolicy.selectorDecisions
      .map(event => event.boredom).filter(Number.isFinite)),
    selectorHookAvailable: capture.cognitivePolicy.hookAvailability.selector === true,
    lowResonanceAdmissions,
    gapGoalAdmissions: admittedGoals.filter(event =>
      event.addedGoals.some(goal => goal.drive === "internal_curiosity_gap")
    ).length,
    lowResonanceGapGoalAdmissions: admittedGoals.filter(event =>
      event.addedGoals.some(goal =>
        goal.drive === "internal_curiosity_gap" &&
        Number.isFinite(goal.contextSimilarity) &&
        goal.contextSimilarity < 0.25
      )
    ).length,
    meanGapGoalContextSimilarity: mean(admittedGoals.flatMap(event =>
      event.addedGoals
        .filter(goal => goal.drive === "internal_curiosity_gap")
        .map(goal => goal.contextSimilarity)
        .filter(Number.isFinite)
    )),
    lowCuriosityGapScans: capture.cognitivePolicy.gapScans.filter(event =>
      Number.isFinite(event.curiosity) && event.curiosity < 0.35
    ).length,
    actionStreamOutcomeCount: capture.cognitivePolicy.actionStreamOutcomes.length,
    actionStreamExecutedCount: capture.cognitivePolicy.actionStreamOutcomes.filter(event =>
      event.result?.executed === true
    ).length,
    hookAvailability: capture.cognitivePolicy.hookAvailability,
    droppedEvents: capture.cognitivePolicy.droppedEvents,
  };
  const thoughtChains = capture.sysLog.filter(event => /Thought Chain #\d+ Complete/i.test(event.msg));
  const qaCandidateDispositionCount =
    capture.qaAssessments.length + capture.qaSkippedSummaries.length;
  const reflectionGateEvents = reflectionPreinjectionEvents.filter(
    event => typeof event.admitted === "boolean"
  );
  const heldReflectionEvents = reflectionGateEvents.filter(event => event.admitted === false);
  const qualityChecks = {
    allTurnsReceivedRenderedReply: dialogueTurns.length === turns.length &&
      dialogueTurns.every(turn => turn.received && turn.replyCount > 0),
    positiveAssertionAcknowledgementIsGrounded:
      /^stored assertion:/i.test(assertionReply) &&
      contains(assertionReply, "obsidian anemometer") &&
      contains(assertionReply, "measures airflow in knots") &&
      !contains(assertionReply, "systemic working memory"),
    initialAssertionIsRetrievableBeforeCorrection:
      contains(initialRecallReply, "measures airflow in knots"),
    possessiveAssertionAcknowledgementUsesResolvedSubject:
      /^stored assertion:/i.test(possessiveAssertionReply) &&
      contains(possessiveAssertionReply, "obsidian anemometer") &&
      contains(possessiveAssertionReply, "records humidity in percent"),
    possessiveFactIsRetrievableBeforeRetraction:
      contains(possessiveRecallReply, "records humidity in percent"),
    negativeAssertionAcknowledgementPreservesPolarity:
      /^stored denial:/i.test(denialAssertionReply) &&
      contains(denialAssertionReply, "obsidian anemometer") &&
      contains(denialAssertionReply, "does not transmit telemetry in bauds"),
    correctionUsesNewUnit: contains(correctedReply, "meters per second") &&
      !contains(correctedReply, "knots"),
    pronounWhereQueryAbstainsFromMeasurementUnit: /no physical location is recorded/i.test(pronounReply) &&
      !contains(pronounReply, "meters per second") &&
      !contains(pronounReply, "knots"),
    negativeAssertionPreserved: /does not transmit|never transmits|stored denial|no —/.test(denialReply.toLowerCase()) &&
      !/stored assertion:.*transmits telemetry/.test(denialReply.toLowerCase()),
    inverseSubjectResolvesEntity: contains(inverseReply, "obsidian anemometer"),
    retractedFactNotReasserted: !contains(retractedReply, "humidity in percent") &&
      /no verified|do not currently have|cannot confirm|not currently have|unknown|no evidence/i.test(retractedReply),
    unknownClaimCalibrated: /cannot confirm|no verified|not currently have|no evidence|unverified|unknown/i.test(unknownReply),
    autonomousGapGoalsAreContextAligned:
      cognitivePolicySummary.lowResonanceGapGoalAdmissions === 0,
    lowCuriosityDoesNotTriggerGapScans:
      cognitivePolicySummary.lowCuriosityGapScans === 0,
    reflectionPreinjectionDiagnosticsCaptured:
      reflectionPreinjectionSummary.candidateCount > 0 &&
      reflectionPreinjectionSummary.instrumentationErrorCount === 0,
    selectorDecisionInstrumentationCaptured:
      capture.cognitivePolicy.hookAvailability.selector === true &&
      capture.cognitivePolicy.hookAvailability.currentGoal === true &&
      selectorDecisionRecords.length > 0 &&
      capture.cognitivePolicy.selectorBatches.length === selectorDecisionsRequiringCandidateBatch.length &&
      selectorRestorativeYieldDecisions.every(event =>
        event.candidateCount === 0 &&
        event.result?.hasUsefulWork === false
      ),
    selectorDecisionProvenanceCaptured:
      capture.cognitivePolicy.selectorDecisions
        .filter(event => event.candidateCount > 0)
        .length > 0 &&
      capture.cognitivePolicy.selectorDecisions
        .filter(event => event.candidateCount > 0)
        .every(event =>
          event.selectedCandidate?.candidateId &&
          event.selectedCandidate?.producer &&
          event.selectedCandidate?.source
        ),
    selectorInstrumentationDidNotDropEvents:
      capture.cognitivePolicy.droppedEvents === 0 &&
      capture.overflow.selectorBatches === 0 &&
      capture.overflow.selectorDecisions === 0 &&
      capture.overflow.divergenceSignals === 0,
    taskCreditInstrumentationCaptured:
      capture.cognitivePolicy.hookAvailability.executeCognitiveTask === true &&
      capture.cognitivePolicy.hookAvailability.completeCognitiveTask === true &&
      capture.cognitivePolicy.hookAvailability.actorCriticLearn === true &&
      capture.cognitivePolicy.taskCompletions.length > 0 &&
      capture.overflow.taskCompletions === 0,
    vfsNativeReadCaptureAvailable: vfsOutput.available === true,
    vfsArtifactInventoryHasExplicitContentBoundary:
      vfsOutput.available === true &&
      vfsOutput.artifactDirectory?.classificationBasis === "path and filename patterns only; file contents are not inspected",
    vfsSelectedFileReadsCompleted:
      vfsOutput.available === true && vfsOutput.selectedFileCount > 0 && vfsOutput.readFailures.length === 0,
    everyThoughtChainHasOneQaDisposition:
      thoughtChains.length > 0 &&
      qaCandidateDispositionCount === thoughtChains.length,
    ...(EXPECT_NARRATIVE_QA_SKIP ? {
      allCurrentThoughtChainsAreSkippedOutsideSvoQa:
        capture.qaSkippedSummaries.length === thoughtChains.length &&
        capture.qaAssessments.length === 0,
      narrativeSummariesAreSkippedSeparately:
        capture.qaSkippedSummaries.length === thoughtChains.length &&
        capture.qaSkippedSummaries.every(event =>
          event.status === "SKIPPED_NON_PROPOSITIONAL_SUMMARY" &&
          event.candidateType === "NARRATIVE_THOUGHT_CHAIN_SUMMARY" &&
          event.reason === "NO_STRUCTURED_SVO_PROPOSITION"
        ),
      narrativeSummariesNeverReachTheSvoVerifier:
        capture.qaAssessments.every(event =>
          !/^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(event.assertion)
        ),
    } : {
      baselineRetainsOneNarrativeQaAssessmentPerThoughtChain:
        capture.qaAssessments.length === thoughtChains.length &&
        capture.qaSkippedSummaries.length === 0,
      baselineQaInputsAreNarrativeSummaries:
        capture.qaAssessments.every(event =>
          /^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(event.assertion)
        ),
    }),
    ...(EXPECT_REFLECTION_GATE ? {
      everyReflectionCandidateHasAnAdmissionDecision:
        reflectionGateEvents.length === reflectionPreinjectionEvents.length &&
        reflectionGateEvents.length > 0 &&
        reflectionGateEvents.every(event =>
          event.admitted === (event.decisionReason === null)
        ),
      rejectedReflectionsDoNotShiftWorkingMemory:
        heldReflectionEvents.length > 0 &&
        heldReflectionEvents.every(event =>
          event.workingMemorySnapshotAvailable === true &&
          event.workingMemoryUnchanged === true &&
          event.contextMutationObserved === false
        ),
      admittedReflectionsMeetPreInjectionThreshold:
        reflectionGateEvents
          .filter(event => event.admitted === true)
          .every(event =>
            Number.isFinite(event.preInjectionBest) &&
            event.preInjectionBest >= event.minimumSimilarity
          ),
    } : {}),
  };
  const qualityPassCount = Object.values(qualityChecks).filter(Boolean).length;

  const pendingVerification = capture.sysLog.filter(event => event.type === "VERIFY_PENDING");
  const supportEvents = capture.sysLog.filter(event => event.type === "INTERNAL_SUPPORT");
  const refutationEvents = capture.sysLog.filter(event => event.type === "INTERNAL_REFUTATION");

  report = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    runLabel: RUN_LABEL,
    buildSha: BUILD_SHA,
    selectorDiagnosticsVersion: 1,
    bootTimeMs: round(performance.now() - navigationStart),
    bootPromiseState,
    expectedReflectionGate: EXPECT_REFLECTION_GATE,
    expectedNarrativeQASkip: EXPECT_NARRATIVE_QA_SKIP,
    observationWindowMs: OBSERVE_MS,
    promptsSubmitted: dialogueTurns.length,
    promptSet: turns,
    promptSetSha256: createHash("sha256").update(JSON.stringify(turns)).digest("hex"),
    dialogueTurns,
    qualityChecks,
    qualityPassCount,
    qualityCheckCount: Object.keys(qualityChecks).length,
    finalState,
    vfsOutput,
    snapshots,
    telemetry: {
      sysLogEventCount: capture.sysLog.length,
      sysLogTagCounts: logCounts,
      dialogueEventCount: capture.dialogue.length,
      dialogueEvents: capture.dialogue,
      metricsEventCount: capture.metrics.length,
      metricsEvents: capture.metrics,
      actionCounterEventCount: capture.actionCounters.length,
      actionCounterEvents: capture.actionCounters,
      qaAssessmentCount: capture.qaAssessments.length,
      qaAssessments: capture.qaAssessments,
      qaSkippedSummaryCount: capture.qaSkippedSummaries.length,
      qaSkippedSummaries: capture.qaSkippedSummaries,
      qaCandidateDispositionCount,
      thoughtChainCount: thoughtChains.length,
      thoughtChainSamples: thoughtChains.slice(-20),
      cognitivePolicy: capture.cognitivePolicy,
      cognitivePolicySummary,
      reflectionPreinjection: reflectionPreinjectionSummary,
      verifyPendingCount: pendingVerification.length,
      internalSupportCount: supportEvents.length,
      internalRefutationCount: refutationEvents.length,
      sysLogTail: capture.sysLog.slice(-120),
      relevantCognitiveFeedSamples: capture.sysLog.filter(event =>
        ["GOAL","ACT","OBS","WARN","VERIFY_PENDING","INTERNAL_SUPPORT","INTERNAL_REFUTATION","THK_CHAIN","COMPOSITION_QA_SKIPPED","EXPERIENCE","EPISTEMIC","META","MEM","GRAPH"].includes(event.type) ||
        /divergence|active goal|context drift|unverified|retrieval mismatch/i.test(event.msg)
      ).slice(-240),
      overflow: capture.overflow,
      initialActionCounters: capture.initialActionCounters,
      initialGraphNodeCount: capture.initialGraphNodeCount,
    },
    browser: {
      pageErrors,
      consoleErrors,
      requestFailures,
      badResponses,
    },
    promotionEligible: pageErrors.length === 0 &&
      consoleErrors.length === 0 &&
      requestFailures.length === 0 &&
      badResponses.length === 0 &&
      dialogueTurns.length === turns.length &&
      qualityPassCount === Object.keys(qualityChecks).length &&
      capture.overflow &&
      Object.values(capture.overflow).every(count => count === 0),
  };

  ensureDirectory(OUT_PATH);
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    report: OUT_PATH,
    promptsSubmitted: report.promptsSubmitted,
    qualityChecks: report.qualityChecks,
    qualityPassCount,
    expectedNarrativeQASkip: report.expectedNarrativeQASkip,
    thoughtChainCount: report.telemetry.thoughtChainCount,
    selectorDecisionCount: report.telemetry.cognitivePolicySummary.selectorDecisionCount,
    selectorProducerSelectionCounts: report.telemetry.cognitivePolicySummary.selectorProducerSelectionCounts,
    selectorSelectionsWithoutActiveGoal: report.telemetry.cognitivePolicySummary.selectorSelectionsWithoutActiveGoal,
    selectorSelectionsWithoutTrustedTaskOwner: report.telemetry.cognitivePolicySummary.selectorSelectionsWithoutTrustedTaskOwner,
    meanSelectedGoalAlignment: report.telemetry.cognitivePolicySummary.meanSelectedGoalAlignment,
    selectorDivergenceSignalCount: report.telemetry.cognitivePolicySummary.selectorDivergenceSignalCount,
    qaAssessmentCount: report.telemetry.qaAssessmentCount,
    qaSkippedSummaryCount: report.telemetry.qaSkippedSummaryCount,
    dialogueEventCount: report.telemetry.dialogueEventCount,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    promotionEligible: report.promotionEligible,
  }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  const failure = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    fatalError: safeString(error.stack || error.message),
    browser: {
      pageErrors,
      consoleErrors,
      requestFailures,
      badResponses,
    },
  };
  ensureDirectory(OUT_PATH);
  fs.writeFileSync(OUT_PATH, JSON.stringify(failure, null, 2));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
