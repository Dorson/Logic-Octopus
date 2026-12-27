import test from "node:test";
import assert from "node:assert/strict";

import { CognitionManager } from "../src/agent/CognitionManager.js";
import { VM } from "../src/VM.js";

test("baseline characterization: deferred and failed task outcomes are not forwarded to completion", async () => {
  const originalSchedule = VM.schedule;
  const originalWarn = console.warn;
  const scheduled = [];
  const captured = [];
  const verifierDetails = [];
  VM.schedule = (fn, name, options) => {
    scheduled.push({ fn, name, options });
    return scheduled.length;
  };
  console.warn = () => {};

  try {
    const cases = [
      {
        name: "deferred",
        action: async () => ({ deferred: true }),
        expectedVerifierDetails: { deferred: true },
      },
      {
        name: "failed",
        action: async () => {
          throw new Error("diagnostic task failure");
        },
        expectedVerifierDetails: {},
      },
    ];

    for (const scenario of cases) {
      const agent = {
        energy: 0.9,
        fitness: 0.6,
        coherence: 0.8,
        entropy: 0.4,
        graph: { nodes: new Map([[1, { id: 1 }]]) },
        stateVerifier: {
          captureSnapshot: () => ({ marker: scenario.name }),
          verifyInferenceStep: (_snapshot, _label, details) => verifierDetails.push(details),
        },
      };
      const manager = Object.create(CognitionManager.prototype);
      Object.assign(manager, {
        agent,
        _isExecutingTask: false,
        _completeCognitiveTask: (...args) => captured.push({ name: scenario.name, args }),
      });

      manager._executeCognitiveTask({
        type: "ISSUE105_DIAGNOSTIC_TASK",
        score: 1,
        action: scenario.action,
      });
      assert.equal(scheduled.length, 1, "task must be scheduled exactly once");
      const job = scheduled.shift();
      await job.fn();

      const completion = captured.at(-1);
      assert.equal(completion.name, scenario.name);
      assert.equal(completion.args.length, 1,
        "baseline defect: completion receives only taskRecord, not outcome/error metadata");
      assert.equal(completion.args[0].type, "ISSUE105_DIAGNOSTIC_TASK");
      assert.deepEqual(verifierDetails.at(-1), scenario.expectedVerifierDetails,
        "the state verifier sees the result, demonstrating that the scheduler has it before discarding it");
      assert.equal(manager._isExecutingTask, false);
    }
  } finally {
    VM.schedule = originalSchedule;
    console.warn = originalWarn;
  }

  assert.equal(captured.length, 2);
});

test("baseline characterization: a fast task with zero measured progress receives the unconditional ROI floor", () => {
  const agent = {
    energy: 0.8,
    fitness: 0.25,
    coherence: 0.7,
    entropy: 0.6,
    graph: { nodes: new Map(Array.from({ length: 400 }, (_, i) => [i, { id: i }])) },
  };
  const manager = Object.create(CognitionManager.prototype);
  let reflected = null;
  Object.assign(manager, {
    agent,
    roi: 0,
    metrics: {
      history: [],
      taskPerformance: new Map(),
      lastFitness: agent.fitness,
      lastCoherence: agent.coherence,
      lastNodeCount: agent.graph.nodes.size,
      lastEnergy: agent.energy,
    },
    _calcFitness: () => {},
    _reflectOnPerformance: (record, actualROI, dt) => {
      reflected = { record, actualROI, dt };
    },
  });

  // Future start time is clamped by the implementation to dt=1 ms, making
  // the minimum-cost branch deterministic without mocking the performance clock.
  const taskRecord = {
    type: "ISSUE105_NO_PROGRESS_TASK",
    startTime: performance.now() + 10_000,
    startEnergy: agent.energy,
    startFitness: agent.fitness,
    startCoherence: agent.coherence,
    startNodeCount: agent.graph.nodes.size,
    startEntropy: agent.entropy,
    expectedScore: 0.2,
  };

  manager._completeCognitiveTask(taskRecord);

  assert.equal(reflected.dt, 1);
  assert.equal(reflected.actualROI, 2,
    "baseline defect: gain floor 0.1 divided by minimum cost 0.05 creates ROI=2 with no measured progress");
  assert.equal(manager.roi, 2);
});

