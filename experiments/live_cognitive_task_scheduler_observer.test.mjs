import test from "node:test";
import assert from "node:assert/strict";
import { installLiveCognitiveTaskSchedulerObserver } from "./live_cognitive_task_scheduler_observer.mjs";
import { installOperationalDriveController } from "../src/cognition/OperationalDriveController.js";

function setup({ maxEvents = 20 } = {}) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const calls = { meta: 0, tick: 0, scheduled: 0, affect: 0, policy: 0, currentGoal: 0, execute: 0, taskAction: 0, complete: 0 };
  const goal = {
    id: "goal-current", desc: "Complete the calibration task", priority: 0.8,
    suspended: false, attempts: 1, drive: "user_task", isExplicitUserTask: true,
  };
  const goals = [
    goal,
    { id: "goal-blocked", desc: "Blocked child", priority: 0.4, suspended: false, dependsOn: "goal-current" },
    { id: "goal-suspended", desc: "Suspended", priority: 0.2, suspended: true },
  ];
  const goalManager = {
    goals,
    getCurrentGoal(...args) {
      calls.currentGoal++;
      this.currentGoalArgs = args;
      return goal;
    },
  };
  const state = {
    curiosity: 0.2, boredom: 0.8, energy: 0.6, stress: 0.4,
    coherence: 0.7, entropy: 0.3, preservation: 0.5,
  };
  const tasks = [
    { type: "GOAL_EXECUTION", score: 4.34, action() { calls.taskAction++; } },
    { type: "SLEEP", score: 0.8, action() { calls.taskAction++; } },
    { type: "MEDITATE", score: 0.1, action() { calls.taskAction++; } },
    { type: "LEARN_SYNTAX", score: 2.0, action() { calls.taskAction++; } },
    { type: "EXPLORE_AUTONOMIC", score: 1.18, action() { calls.taskAction++; } },
    { type: "WEAVE", score: 0.1, action() { calls.taskAction++; } },
    { type: "REASON_PONDER", score: 0.32, action() { calls.taskAction++; } },
    { type: "ACTIVE_INFERENCE", score: 0.7, action() { calls.taskAction++; } },
    { type: "OCTET_PATH_SPHERE", score: 0.86, action() { calls.taskAction++; } },
  ];
  const qValues = [0.2, 0.1, 0.15, 0.7, 0.4, 0.05, 0.3, 0.2, 0.1];
  const probabilities = [0.1, 0.12, 0.08, 0.2, 0.15, 0.05, 0.1, 0.1, 0.1];
  const rl = {
    baseTemperature: 0.4,
    _probs: new Float32Array(probabilities.length),
    lastEntropy: 0,
    evaluatePolicy(inputState, inputTasks, ...args) {
      calls.policy++;
      this.policyThis = this;
      this.policyArgs = [inputState, inputTasks, ...args];
      inputTasks.forEach((task, index) => {
        task.learnedScore = task.score * 0.4 + qValues[index] * 0.6;
        this._probs[index] = probabilities[index];
      });
      this.lastEntropy = probabilities.reduce((sum, p) => sum - p * Math.log(p), 0);
      return "EXPLORE_AUTONOMIC";
    },
  };
  const emotions = {
    curiosity: 0.6,
    boredom: 0.2,
    stress: 0.1,
    coherence: 0.7,
    lastTime: Date.now(),
    update(input = {}) {
      calls.affect++;
      this.lastInput = input;
      this.lastTime = Date.now();
      this.curiosity = this.forceSaturatedAffect ? 0.1 : 0.45;
      this.boredom = this.forceSaturatedAffect ? 1.0 : 0.4;
      this.stress = Number.isFinite(input.vmStress) ? input.vmStress : this.stress;
      return {
        curiosity: this.curiosity,
        boredom: this.boredom,
        stress: this.stress,
        coherence: this.coherence,
        energy: input.energy,
      };
    },
  };
  const graph = {
    nodes: new Map([["a", {}], ["b", {}], ["c", {}]]),
    version: 2,
    activeNodeSet: new Set(["a", "b"]),
  };
  const metaprocess = {
    metrics: { novelty: 0.01, surprise: 0.03, coherence: 0.7 },
    _metricTick: 0,
    _lastGraphVersion: 1,
    lastNodeCount: 2,
    _prevCtxSDR: { b: new Uint32Array([1]) },
    evaluateMetrics(options = {}) {
      this._metricTick++;
      const phase = this._metricTick % 4;
      if (phase === 2 && this.agent.graph.version !== this._lastGraphVersion) {
        this.metrics.novelty = 0.08;
        this._lastGraphVersion = this.agent.graph.version;
        this.lastNodeCount = this.agent.graph.nodes.size;
      } else if (phase === 0) {
        if (this._prevCtxSDR && this.agent.ctxSDR) {
          this.metrics.novelty = 0.04;
        }
        if (!this._prevCtxSDR && this.agent.ctxSDR) {
          this._prevCtxSDR = { b: new Uint32Array([1]) };
        }
      }
      this.lastOptions = options;
      return this.metrics.novelty;
    },
  };
  const cognition = {
    rl,
    metrics: {
      taskPerformance: new Map([
        ["LEARN_SYNTAX", { avgROI: 3.5, count: 4 }],
      ]),
    },
    _isExecutingTask: false,
    _lastTaskExecutionTime: -100000,
    _executeCognitiveTask(task, ...args) { calls.execute++; this.executeArgs = [task, ...args]; return "scheduled"; },
    _completeCognitiveTask(record) { calls.complete++; this.completedRecord = record; this.roi = 2.75; return "completed"; },
    metaReasoning(...args) {
      calls.meta++;
      this.metaArgs = args;
      const affectiveState = this.agent.emotions.update({
        novelty: this.agent.metaprocess.metrics.novelty,
        predictionError: this.agent.metaprocess.metrics.surprise,
        vmStress: this.agent.stress,
        coherence: this.agent.metaprocess.metrics.coherence,
        success: 0,
        energy: this.agent.energy,
      });
      if (typeof this.agent.operationalDriveController?.syncAffectiveSnapshot === "function") {
        this.agent.operationalDriveController.syncAffectiveSnapshot({
          curiosity: affectiveState.curiosity,
          boredom: affectiveState.boredom,
        });
      } else {
        this.agent.curiosity = affectiveState.curiosity;
        this.agent.boredom = affectiveState.boredom;
      }
      if (this._isExecutingTask || performance.now() - this._lastTaskExecutionTime < 2500) {
        return "gated";
      }
      this.agent.goalManager.getCurrentGoal({ from: "goal-score" });
      return this.rl.evaluatePolicy(state, tasks, { from: "test-cycle" });
    },
    tick(...args) {
      calls.tick++;
      return this.metaReasoning(...args);
    },
    agent: null,
  };
  const scheduler = {
    tasks: [{
      name: "metaReasoning",
      executeFn(...args) {
        calls.scheduled++;
        return cognition.metaReasoning(...args);
      },
    }],
  };
  const agent = {
    cognition,
    scheduler,
    emotions,
    metaprocess,
    goalManager,
    curiosity: state.curiosity,
    boredom: state.boredom,
    energy: state.energy,
    stress: state.stress,
    coherence: state.coherence,
    entropy: state.entropy,
    preservation: state.preservation,
    graph,
    ctxSDR: { b: new Uint32Array([1]) },
  };
  metaprocess.agent = agent;
  cognition.agent = agent;
  const operationalDriveController = installOperationalDriveController(agent);
  emotions.agent = agent;
  emotions.forceSaturatedAffect = false;
  const capture = {
    startedAt: performance.now(),
    cognitivePolicy: { policyEvaluations: [], selectedTasks: [], currentGoalSelections: [] },
  };
  globalThis.window = { Octopus: agent, __liveCognitiveOutputTest: capture };
  const installation = installLiveCognitiveTaskSchedulerObserver({ maxEvents });
  return {
    agent, cognition, rl, goalManager, capture, calls, state, tasks, emotions, metaprocess, scheduler, installation,
    operationalDriveController,
    restore() {
      if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
      else delete globalThis.window;
    },
  };
}

const close = (actual, expected) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8,
  "expected " + actual + " to be within tolerance of " + expected,
);

test("attributes all nine raw heuristic formulas, performance multiplier, actor Q and Boltzmann sampling", () => {
  const env = setup();
  try {
    assert.equal(env.installation.installed, true);
    const marker = { exact: true };
    const selected = env.cognition.metaReasoning(marker);
    assert.equal(selected, "EXPLORE_AUTONOMIC");
    assert.equal(env.calls.meta, 1);
    assert.equal(env.calls.policy, 1);
    assert.equal(env.calls.currentGoal, 1);
    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.decisions.length, 1);
    const decision = trace.decisions[0];
    assert.equal(decision.selectedType, "EXPLORE_AUTONOMIC");
    assert.equal(decision.selectionMechanism, "BOLTZMANN_SOFTMAX_SAMPLE");
    assert.equal(decision.temperature.dynamicTau, 0.544);
    assert.equal(decision.temperature.boredomContributionBeforeStressAndClamp, 0.16);
    assert.equal(decision.goalState.totalStoredGoalCount, 3);
    assert.equal(decision.goalState.readyGoalCount, 1);
    assert.equal(decision.goalState.suspendedGoalCount, 1);
    assert.equal(decision.goalState.dependencyBlockedGoalCount, 1);
    assert.equal(decision.goalExecutionCurrentGoal.id, "goal-current");
    const goalTask = decision.candidates.find(item => item.type === "GOAL_EXECUTION");
    const syntaxTask = decision.candidates.find(item => item.type === "LEARN_SYNTAX");
    const exploreTask = decision.candidates.find(item => item.type === "EXPLORE_AUTONOMIC");
    assert.equal(goalTask.formulaModelled, true);
    assert.equal(goalTask.reconstructionResidual, 0);
    assert.equal(goalTask.heuristicComponents.goalPriority, 2);
    assert.equal(syntaxTask.performanceMultiplier, 2);
    close(syntaxTask.heuristicComponents.boredomDrive, 1.2);
    close(syntaxTask.reconstructionResidual, 0);
    close(syntaxTask.actorQContributionDerived, 0.7);
    close(exploreTask.heuristicComponents.boredomDrive, 0.96);
    close(exploreTask.reconstructionResidual, 0);
    close(exploreTask.actionProbability, 0.15);
    close(decision.selectedProbability, 0.15);
    assert.equal(decision.candidates.length, 9);
    for (const candidate of decision.candidates) {
      assert.equal(candidate.formulaModelled, true, candidate.type + " formula should be modelled");
      close(candidate.reconstructionResidual, 0);
    }
    const byType = Object.fromEntries(decision.candidates.map(item => [item.type, item]));
    close(byType.SLEEP.reconstructedHeuristicScore, 0.8);
    close(byType.MEDITATE.reconstructedHeuristicScore, 0.1);
    close(byType.WEAVE.reconstructedHeuristicScore, 0.1);
    close(byType.REASON_PONDER.reconstructedHeuristicScore, 0.32);
    close(byType.ACTIVE_INFERENCE.reconstructedHeuristicScore, 0.7);
    close(byType.OCTET_PATH_SPHERE.reconstructedHeuristicScore, 0.86);
    assert.equal(decision.selectedRanks.sampledProbability, 2);
    assert.equal(decision.probabilityMassComplete, true);
    assert.equal(trace.metaCycles[0].decisionMade, true);
    assert.equal(trace.metaCycles[0].skipReason, null);
    assert.equal(trace.instrumentationErrors.length, 0);
    assert.equal(env.calls.execute, 0);
  } finally { env.restore(); }
});

test("attributes affect updates to metabolic ticks versus the scheduled meta-reasoning task", () => {
  const env = setup();
  try {
    assert.equal(env.installation.installed, true);
    assert.equal(env.installation.hookAvailability.cognitionTick, true);
    assert.equal(env.installation.hookAvailability.scheduledMetaReasoning, true);
    assert.equal(env.installation.hookAvailability.affectiveModelUpdate, true);
    assert.equal(env.installation.hookAvailability.metaprocessMetrics, true);

    env.cognition.tick({ from: "metabolic-tick" });
    env.scheduler.tasks[0].executeFn({ from: "scheduled-task" });
    env.cognition.metaReasoning({ from: "direct-call" });

    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(env.calls.tick, 1);
    assert.equal(env.calls.scheduled, 1);
    assert.equal(env.calls.meta, 3);
    assert.equal(env.calls.affect, 3);
    assert.equal(trace.totalMetaCycles, 3);
    assert.equal(trace.totalAffectUpdates, 3);
    assert.deepEqual(
      trace.metaCycles.map(cycle => cycle.source),
      ["COGNITION_MANAGER_TICK", "SCHEDULED_META_REASONING_TASK", "OTHER_META_REASONING"],
    );
    assert.deepEqual(
      trace.affectUpdates.map(update => update.source),
      ["COGNITION_MANAGER_TICK", "SCHEDULED_META_REASONING_TASK", "OTHER_META_REASONING"],
    );
    assert.deepEqual(trace.metaCycles.map(cycle => cycle.affectUpdateCount), [1, 1, 1]);
    assert.deepEqual(trace.affectUpdates.map(update => update.input.novelty), [0.01, 0.01, 0.01]);
    assert.equal(trace.affectUpdates[0].metricSnapshot.metricTick, 0);
    assert.equal(trace.affectUpdates[0].graph.nodeCount, 3);
    assert.equal(trace.affectUpdates[0].graph.activeNodeCount, 2);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("records phase-specific graph and context novelty refreshes and their age at affect update", () => {
  const env = setup();
  try {
    // metric tick 1: phase 1, no novelty refresh
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    // metric tick 2: graph-version change refreshes graph novelty
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    // metric tick 3 then 4: context temporal delta refreshes context novelty
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    env.cognition.metaReasoning();

    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.totalMetricRefreshes, 4);
    assert.deepEqual(
      trace.metricRefreshes.map(event => event.phase),
      [1, 2, 3, 0],
    );
    assert.equal(trace.metricRefreshes[1].graphNoveltyUpdated, true);
    assert.equal(trace.metricRefreshes[3].contextNoveltyUpdated, true);
    assert.equal(trace.affectUpdates.length, 1);
    assert.equal(trace.affectUpdates[0].metricSnapshot.noveltyRefreshKind, "CONTEXT_SDR_DELTA");
    assert.ok(Number.isFinite(trace.affectUpdates[0].metricSnapshot.graphNoveltyAgeMs));
    assert.ok(Number.isFinite(trace.affectUpdates[0].metricSnapshot.contextNoveltyAgeMs));
    assert.ok(Number.isFinite(trace.affectUpdates[0].metricSnapshot.noveltyAgeMs));
    assert.equal(trace.affectUpdates[0].metricSnapshot.metricPhase, 0);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});

test("records phase-zero context baseline priming separately from a later temporal novelty refresh", () => {
  const env = setup();
  try {
    env.metaprocess._metricTick = 3;
    env.metaprocess._prevCtxSDR = null;
    env.metaprocess.evaluateMetrics({ refreshOnly: true });

    let trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.metricRefreshes[0].phase, 0);
    assert.equal(trace.metricRefreshes[0].contextBaselineReadyBefore, false);
    assert.equal(trace.metricRefreshes[0].contextBaselinePrimed, true);
    assert.equal(trace.metricRefreshes[0].contextNoveltyUpdated, false);

    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    env.metaprocess.evaluateMetrics({ refreshOnly: true });
    trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.metricRefreshes[4].phase, 0);
    assert.equal(trace.metricRefreshes[4].contextBaselineReadyBefore, true);
    assert.equal(trace.metricRefreshes[4].contextBaselinePrimed, false);
    assert.equal(trace.metricRefreshes[4].contextNoveltyUpdated, true);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});


test("records in-flight and cooldown scheduler gates without invoking policy", () => {
  const env = setup();
  try {
    env.cognition._isExecutingTask = true;
    env.cognition.metaReasoning();
    env.cognition._isExecutingTask = false;
    env.cognition._lastTaskExecutionTime = performance.now();
    env.cognition.metaReasoning();
    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(env.calls.policy, 0);
    assert.equal(trace.gateSkipCounts.IN_FLIGHT_TASK, 1);
    assert.equal(trace.gateSkipCounts.EXECUTION_COOLDOWN, 1);
    assert.equal(trace.metaCycles[0].skipReason, "IN_FLIGHT_TASK");
    assert.equal(trace.metaCycles[1].skipReason, "EXECUTION_COOLDOWN");
  } finally { env.restore(); }
});

test("wrapper preserves receiver, arguments and exact results; goal getter is not called extra", () => {
  const env = setup();
  try {
    const args = { identity: "sentinel" };
    const returned = env.cognition.metaReasoning(args);
    assert.equal(returned, "EXPLORE_AUTONOMIC");
    assert.equal(env.cognition.metaArgs[0], args);
    assert.equal(env.rl.policyThis, env.rl);
    assert.equal(env.rl.policyArgs[0], env.state);
    assert.equal(env.rl.policyArgs[1], env.tasks);
    assert.equal(env.rl.policyArgs[2].from, "test-cycle");
    assert.equal(env.calls.currentGoal, 1);
    assert.equal(env.calls.policy, 1);
  } finally { env.restore(); }
});

test("decision and cycle buffers remain bounded and report every dropped record", () => {
  const env = setup({ maxEvents: 1 });
  try {
    env.cognition.metaReasoning();
    env.cognition.metaReasoning();
    env.cognition.metaReasoning();
    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.decisions.length, 1);
    assert.equal(trace.metaCycles.length, 1);
    assert.equal(trace.droppedEvents.decisions, 2);
    assert.equal(trace.droppedEvents.metaCycles, 2);
    assert.equal(trace.totalPolicyDecisions, 3);
    assert.equal(trace.totalMetaCycles, 3);
  } finally { env.restore(); }
});


test("task dispatch and completion telemetry preserve method results and do not execute task actions", () => {
  const env = setup();
  try {
    const task = env.tasks.find(item => item.type === "EXPLORE_AUTONOMIC");
    const marker = { schedulerDispatch: true };
    const dispatched = env.cognition._executeCognitiveTask(task, marker);
    assert.equal(dispatched, "scheduled");
    assert.equal(env.calls.execute, 1);
    assert.equal(env.calls.taskAction, 0);
    assert.equal(env.cognition.executeArgs[0], task);
    assert.equal(env.cognition.executeArgs[1], marker);

    const taskRecord = {
      type: "EXPLORE_AUTONOMIC",
      startTime: performance.now() - 15,
      expectedScore: 1.18,
      startNodeCount: 2,
    };
    const completed = env.cognition._completeCognitiveTask(taskRecord);
    assert.equal(completed, "completed");
    assert.equal(env.calls.complete, 1);
    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.taskRuns.length, 1);
    assert.equal(trace.taskRuns[0].type, "EXPLORE_AUTONOMIC");
    assert.equal(trace.taskCompletions.length, 1);
    assert.equal(trace.taskCompletions[0].type, "EXPLORE_AUTONOMIC");
    assert.equal(trace.taskCompletions[0].actualROI, 2.75);
    assert.equal(trace.instrumentationErrors.length, 0);
  } finally { env.restore(); }
});


test("attributes boredom satiation pulses and the next affective snapshot sync to the task that just ran", async () => {
  const env = setup();
  try {
    assert.equal(env.installation.installed, true);
    assert.equal(env.installation.hookAvailability.operationalDriveApply, true);
    assert.equal(env.installation.hookAvailability.syncAffectiveSnapshot, true);

    const explore = env.tasks.find(task => task.type === "EXPLORE_AUTONOMIC");
    explore.action = async function() {
      const result = env.operationalDriveController.apply(
        "COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION",
      );
      return { homeostatic: true, satiatedTo: result };
    };

    // The first meta cycle wraps the task action without executing it.
    assert.equal(env.cognition.metaReasoning(), "EXPLORE_AUTONOMIC");
    assert.equal(env.capture.cognitivePolicy.schedulerTrace.hookAvailability.taskActionWrapper, true);

    // Reproduce a live saturated emotional state immediately before the action.
    env.emotions.forceSaturatedAffect = true;
    env.emotions.curiosity = 0.1;
    env.emotions.boredom = 1.0;
    env.operationalDriveController.syncAffectiveSnapshot({ curiosity: 0.1, boredom: 1.0 });
    assert.equal(env.agent.boredom, 1.0);

    const taskResult = await explore.action();
    assert.deepEqual(taskResult, { homeostatic: true, satiatedTo: 0.6 });
    assert.equal(env.agent.boredom, 0.6);

    // The next real scheduling path updates the model and synchronizes its
    // saturated snapshot back into the operational scheduler values.
    assert.equal(env.cognition.metaReasoning(), "EXPLORE_AUTONOMIC");
    assert.equal(env.agent.boredom, 1.0);

    const trace = env.capture.cognitivePolicy.schedulerTrace;
    assert.equal(trace.instrumentationErrors.length, 0);
    assert.equal(Object.values(trace.droppedEvents).reduce((sum, value) => sum + value, 0), 0);
    assert.equal(trace.taskActionRuns.length, 1);
    assert.equal(trace.taskActionRuns[0].taskType, "EXPLORE_AUTONOMIC");
    assert.equal(trace.taskActionRuns[0].outcome.homeostatic, true);
    assert.equal(trace.taskActionRuns[0].driveTransitionCount, 1);

    const pulse = trace.driveTransitions.find(event =>
      event.reason === "COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION"
    );
    assert.ok(pulse);
    assert.equal(pulse.taskContext.phase, "ACTIVE_TASK_ACTION");
    assert.equal(pulse.taskContext.taskType, "EXPLORE_AUTONOMIC");
    assert.equal(pulse.operationalBefore.boredom, 1);
    assert.equal(pulse.operationalAfter.boredom, 0.6);

    const nextSync = trace.driveTransitions.filter(event =>
      event.kind === "AFFECTIVE_SNAPSHOT_SYNC" &&
      event.taskContext?.phase === "LAST_COMPLETED_TASK_ACTION"
    ).at(-1);
    assert.ok(nextSync);
    assert.equal(nextSync.taskContext.taskType, "EXPLORE_AUTONOMIC");
    assert.equal(nextSync.operationalBefore.boredom, 0.6);
    assert.equal(nextSync.requestedSnapshot.boredom, 1);
    assert.equal(nextSync.operationalAfter.boredom, 1);
  } finally { env.restore(); }
});
