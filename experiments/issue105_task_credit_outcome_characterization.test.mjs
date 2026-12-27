import test from "node:test";
import assert from "node:assert/strict";

import { CognitionManager } from "../src/agent/CognitionManager.js";
import { VM } from "../src/VM.js";

async function executeDiagnosticTask({ type = "ISSUE105_DIAGNOSTIC_TASK", action }) {
  const originalSchedule = VM.schedule;
  const originalWarn = console.warn;
  const scheduled = [];
  const verifierDetails = [];
  const reflectionCalls = [];
  let completion = null;

  const agent = {
    energy: 0.8,
    fitness: 0.25,
    coherence: 0.7,
    entropy: 0.6,
    graph: {
      nodes: new Map(Array.from({ length: 400 }, (_, index) => [index, { id: index }])),
    },
    swarm: { peers: new Map() },
    shifts: 0,
    stateVerifier: {
      captureSnapshot: () => ({ marker: "issue105" }),
      verifyInferenceStep: (_snapshot, _label, details) => verifierDetails.push(details),
    },
  };

  const manager = Object.create(CognitionManager.prototype);
  Object.assign(manager, {
    agent,
    _isExecutingTask: false,
    metrics: {
      history: [],
      taskPerformance: new Map(),
      lastFitness: agent.fitness,
      lastCoherence: agent.coherence,
      lastNodeCount: agent.graph.nodes.size,
      lastEnergy: agent.energy,
    },
    _reflectOnPerformance: (...args) => reflectionCalls.push(args),
  });

  manager._completeCognitiveTask = function(taskRecord, taskCompletion) {
    completion = { taskRecord, taskCompletion };
    // Make the minimum-cost branch deterministic for these contract tests.
    taskRecord.startTime = performance.now() + 10_000;
    return CognitionManager.prototype._completeCognitiveTask.call(
      this,
      taskRecord,
      taskCompletion,
    );
  };

  VM.schedule = (fn, name, options) => {
    scheduled.push({ fn, name, options });
    return scheduled.length;
  };
  console.warn = () => {};

  try {
    manager._executeCognitiveTask({ type, score: 1, action: () => action(agent) });
    assert.equal(scheduled.length, 1, "task must be scheduled exactly once");
    await scheduled.shift().fn();
    return { agent, manager, completion, verifierDetails, reflectionCalls };
  } finally {
    VM.schedule = originalSchedule;
    console.warn = originalWarn;
  }
}

test("deferred outcomes reach completion and cannot earn task reinforcement", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      // Simulate unrelated/global state movement during a task that explicitly
      // reports deferral. It must not be attributed as completed-task progress.
      agent.coherence = 0.9;
      return { deferred: true };
    },
  });
  assert.deepEqual(result.completion.taskCompletion.outcome, { deferred: true });
  assert.equal(result.completion.taskCompletion.error, null);
  assert.deepEqual(result.verifierDetails[0], { deferred: true });
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.history[0], 0);
  assert.equal(result.manager._isExecutingTask, false);
});

test("thrown task errors reach completion and cannot earn task reinforcement", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      agent.coherence = 0.9;
      throw new Error("diagnostic execution failure");
    },
  });
  assert.equal(result.completion.taskCompletion.outcome, null);
  assert.equal(result.completion.taskCompletion.error.message, "diagnostic execution failure");
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager._isExecutingTask, false);
});

test("a completed task with measured progress still earns ROI feedback", async () => {
  const result = await executeDiagnosticTask({
    type: "MEDITATE",
    action: async (agent) => {
      agent.coherence = 0.8;
      return { homeostatic: true, progress: { coherenceGain: 0.1 } };
    },
  });
  assert.deepEqual(result.completion.taskCompletion.outcome, {
    homeostatic: true,
    progress: { coherenceGain: 0.1 }
  });
  assert.equal(result.completion.taskCompletion.error, null);
  assert.ok(result.manager.roi > 0);
  assert.equal(result.reflectionCalls.length, 1);
  assert.equal(result.reflectionCalls[0][0].type, "MEDITATE");
  assert.equal(result.reflectionCalls[0][1], result.manager.roi);
});

test("a no-progress task receives zero ROI rather than the former unconditional reward floor", async () => {
  const result = await executeDiagnosticTask({
    action: async () => ({ hasProducedOutput: true }),
  });
  assert.equal(result.manager.roi, 0);
  assert.ok(result.agent.fitness > result.completion.taskRecord.startFitness,
    "the real fitness recalculation changes the stale composite snapshot despite no task-window progress");
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("undefined task outcomes cannot earn reinforcement from unrelated state movement", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      agent.coherence = 0.9;
      // Deliberately return undefined after an unrelated state change.
    },
  });
  assert.equal(result.completion.taskCompletion.outcome, undefined);
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.taskPerformance.size, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("null task outcomes cannot earn reinforcement from unrelated state movement", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      agent.coherence = 0.9;
      return null;
    },
  });
  assert.equal(result.completion.taskCompletion.outcome, null);
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.taskPerformance.size, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("an empty outcome object cannot earn reinforcement", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      agent.coherence = 0.9;
      return {};
    },
  });
  assert.deepEqual(result.completion.taskCompletion.outcome, {});
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.taskPerformance.size, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("successful output cannot borrow unrelated concurrent coherence or graph growth", async () => {
  const result = await executeDiagnosticTask({
    action: async (agent) => {
      await new Promise(resolve => setTimeout(resolve, 0));
      agent.coherence = 0.95;
      agent.graph.nodes.set("background-write", { id: "background-write" });
      return { hasProducedOutput: true };
    },
  });
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.taskPerformance.size, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("task-local progress remains eligible despite unrelated concurrent state movement", async () => {
  const result = await executeDiagnosticTask({
    type: "MEDITATE",
    action: async (agent) => {
      await new Promise(resolve => setTimeout(resolve, 0));
      agent.coherence = 0.95;
      agent.graph.nodes.set("background-write", { id: "background-write" });
      return {
        homeostatic: true,
        progress: { coherenceGain: 0.1 },
      };
    },
  });
  assert.ok(result.manager.roi > 0);
  assert.equal(result.reflectionCalls.length, 1);
});

test("fixed action-count goal progress is not credited as goal outcome quality", async () => {
  const result = await executeDiagnosticTask({
    type: "GOAL_EXECUTION",
    action: async () => ({
      hasProducedOutput: true,
      progress: { goalProgressDelta: 0.35 },
    }),
  });
  assert.equal(result.manager.roi, 0);
  assert.equal(result.reflectionCalls.length, 0);
  assert.equal(result.manager.metrics.taskPerformance.size, 0);
  assert.equal(result.manager.metrics.history[0], 0);
});

test("actor-critic reward is invariant to unrelated global state movement", () => {
  const evaluate = ({ coherence, entropy, energy, graphSize }) => {
    let learnedReward = null;
    const agent = {
      curiosity: 0.5,
      preservation: 0.6,
      boredom: 0.4,
      coherence,
      entropy,
      energy,
      graph: {
        nodes: new Map(Array.from({ length: graphSize }, (_, index) => [index, { id: index }]))
      },
    };
    const manager = Object.create(CognitionManager.prototype);
    Object.assign(manager, {
      agent,
      reflectionHistory: [],
      metrics: { taskPerformance: new Map() },
      rl: { learn: reward => { learnedReward = reward; } },
    });
    manager._reflectOnPerformance(
      {
        type: "SLEEP",
        expectedScore: 1,
        startCoherence: 0.5,
        startNodeCount: 400,
        startEntropy: 0.7,
        startEnergy: 0.2,
      },
      1.5,
      1000,
      { energyRecovered: 0.4, coherenceGain: 0.1 },
    );
    return learnedReward;
  };

  const baseline = evaluate({ coherence: 0.6, entropy: 0.65, energy: 0.6, graphSize: 400 });
  const unrelatedGrowth = evaluate({ coherence: 0.98, entropy: 0.1, energy: 1, graphSize: 1200 });
  assert.equal(unrelatedGrowth, baseline);
  assert.ok(baseline > 0);
});

test("measured homeostatic energy recovery remains eligible for learning", async () => {
  const result = await executeDiagnosticTask({
    type: "SLEEP",
    action: async (agent) => {
      agent.energy = 0.95;
      return { homeostatic: true, progress: { energyRecovered: 0.15 } };
    },
  });
  assert.deepEqual(result.completion.taskCompletion.outcome, {
    homeostatic: true,
    progress: { energyRecovered: 0.15 }
  });
  assert.ok(result.manager.roi > 0);
  assert.ok(result.manager.roi <= 3, "ROI must remain inside the calibrated learning scale");
  assert.equal(result.reflectionCalls.length, 1);
  assert.equal(result.reflectionCalls[0][0].type, "SLEEP");
});

