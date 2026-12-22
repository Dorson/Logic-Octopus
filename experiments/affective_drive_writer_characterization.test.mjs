import test from "node:test";
import assert from "node:assert/strict";

import { AgentCore } from "../src/agent/AgentCore.js";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { bindAffectiveDriveScalars } from "../src/agent/DriveStateBinding.js";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { MetaprocessController } from "../src/cognition/MetaprocessManager.js";
import { autobiographicalMemory } from "../src/memory/AutobiographicalMemory.js";
import { RNG } from "../src/utils.js";

function makeAgent({ curiosity = 0.4, boredom = 0.25 } = {}) {
  const emotions = new BitwiseEmotionalModel();
  emotions.setDriveScalar("curiosity", curiosity);
  emotions.setDriveScalar("boredom", boredom);

  const agent = {
    emotions,
    ctxSDR: { entropy: () => 0.1 },
    coherence: 0.8,
    energy: 0.9,
    fitness: 0.6,
    entropy: 0.4,
    state: "ONLINE",
    graph: { nodes: { size: 12 }, dirtySet: new Set() },
    swarm: { hasActivePeers: () => false },
    reasoning: null,
    metaprocess: {
      metrics: { novelty: 0.2, surprise: 0, coherence: 0.8 },
    },
    knowledge: null,
    truthMaintenanceEngine: null,
    goalManager: { getCurrentGoal: () => null },
    _lastSensorySweepAt: Date.now(),
    _sensorySweepInFlight: false,
  };

  bindAffectiveDriveScalars(agent);
  return { agent, emotions };
}

function observeWriter(label, agent, trace) {
  const curiosity = agent.curiosity;
  const boredom = agent.boredom;

  assert.equal(curiosity, agent.emotions.curiosity, label + ": public curiosity must match model");
  assert.equal(boredom, agent.emotions.boredom, label + ": public boredom must match model");

  const activeBoredomBits = Math.round(boredom * 10);
  const expectedBoredomMask = activeBoredomBits === 0
    ? 0
    : ((1 << activeBoredomBits) - 1) >>> 0;
  assert.equal(
    agent.emotions.state.b[4],
    expectedBoredomMask,
    label + ": somatic boredom word must match the authoritative model",
  );

  const snapshot = Object.freeze({
    writer: label,
    curiosity,
    boredom,
    somaticBoredomWord: agent.emotions.state.b[4],
    selectorRead: {
      curiosity: agent.curiosity,
      boredom: agent.boredom,
    },
  });
  trace.push(snapshot);
  return snapshot;
}

function makeCognitionManager(agent) {
  const manager = Object.create(CognitionManager.prototype);
  Object.assign(manager, {
    agent,
    _preConflictEntropy: null,
    _lastUnresolvedConflicts: 0,
    _lastGapScanTime: Number.POSITIVE_INFINITY,
    _lastPlasticityTime: Number.POSITIVE_INFINITY,
    _isExecutingTask: true,
    _lastTaskExecutionTime: performance.now(),
  });
  return manager;
}

test("actual affective writers preserve one public/model/SDR state through a deterministic sequence", async () => {
  const { agent, emotions } = makeAgent();
  const trace = [];
  const originalNow = Date.now;
  const originalRandomNext = RNG.next;
  const originalPrune = autobiographicalMemory.prune;
  const originalWarn = console.warn;
  let pruneCalls = 0;

  try {
    // Deterministic guards: no sensory sweep, swarm work, worldview validation,
    // or incidental random gap scan is allowed to become part of this fixture.
    RNG.next = () => 1;
    autobiographicalMemory.prune = () => {
      pruneCalls += 1;
    };

    // 1. Run the real AgentCore autonomic writer at low and then high context entropy.
    agent.ctxSDR.entropy = () => 0.1;
    AgentCore.prototype._autonomic.call(agent);
    const lowEntropy = observeWriter("AgentCore._autonomic / low entropy", agent, trace);
    assert.ok(Math.abs(lowEntropy.curiosity - 0.39) < 1e-12);
    assert.ok(Math.abs(lowEntropy.boredom - 0.35) < 1e-12);

    agent.ctxSDR.entropy = () => 0.8;
    AgentCore.prototype._autonomic.call(agent);
    const highEntropy = observeWriter("AgentCore._autonomic / higher entropy", agent, trace);
    assert.ok(Math.abs(highEntropy.curiosity - 0.3905) < 1e-12);
    assert.ok(Math.abs(highEntropy.boredom - 0.3) < 1e-12);
    assert.equal(pruneCalls, 2);

    // 2. Run the real CognitionManager metaReasoning update with a fixed 200 ms dt.
    // The executing-task guard prevents unrelated task dispatch after the drive update.
    emotions.lastTime = 10_000;
    Date.now = () => 10_200;
    agent.metaprocess.metrics = { novelty: 0.2, surprise: 0, coherence: 0.8 };
    agent.energy = 0.9;
    agent.fitness = 0.6;
    const cognition = makeCognitionManager(agent);
    cognition.metaReasoning();
    const metaReasoning = observeWriter("CognitionManager.metaReasoning", agent, trace);
    assert.ok(Math.abs(metaReasoning.curiosity - 0.4445) < 1e-12);
    assert.ok(Math.abs(metaReasoning.boredom - 0.18) < 1e-12);

    // 3. Run the actual MetaprocessController novelty tuner in both directions.
    const metaprocess = Object.create(MetaprocessController.prototype);
    metaprocess.agent = agent;
    metaprocess.metrics = { novelty: 0, entropy: 0.5 };
    metaprocess.thresholds = {
      noveltyLow: 0.05,
      noveltyHigh: 0.8,
      entropyHigh: 0.85,
      entropyLow: 0.15,
    };
    metaprocess._tuneHyperparameters();
    const lowNoveltyTune = observeWriter("MetaprocessController._tuneHyperparameters / low novelty", agent, trace);
    assert.ok(Math.abs(lowNoveltyTune.curiosity - 0.4945) < 1e-12);
    assert.equal(lowNoveltyTune.boredom, metaReasoning.boredom);

    metaprocess.metrics.novelty = 0.95;
    metaprocess._tuneHyperparameters();
    const highNoveltyTune = observeWriter("MetaprocessController._tuneHyperparameters / high novelty", agent, trace);
    assert.ok(Math.abs(highNoveltyTune.curiosity - 0.4445) < 1e-12);

    // 4. Exercise the actual stall-recovery writer at its strict >0.8 thresholds.
    agent.curiosity = 0.95;
    agent.boredom = 0.9;
    console.warn = () => {};
    cognition.escapeStall("writer-characterization");
    const stallRecovery = observeWriter("CognitionManager.escapeStall", agent, trace);
    assert.equal(stallRecovery.curiosity, 0.5);
    assert.equal(stallRecovery.boredom, 0.2);

    // 5. Exercise the real light-sleep branch, which clears boredom but preserves curiosity.
    cognition._isSleeping = false;
    cognition.lastDeepConsolidationTime = Date.now();
    agent.graph.nodes.size = 0;
    agent.graph.dirtySet.clear();
    await cognition.sleep();
    const lightSleep = observeWriter("CognitionManager.sleep / light rest", agent, trace);
    assert.equal(lightSleep.curiosity, stallRecovery.curiosity);
    assert.equal(lightSleep.boredom, 0);
    assert.equal(agent.energy, 1);
    assert.equal(agent.state, "ONLINE");

    assert.deepEqual(
      trace.map(({ writer }) => writer),
      [
        "AgentCore._autonomic / low entropy",
        "AgentCore._autonomic / higher entropy",
        "CognitionManager.metaReasoning",
        "MetaprocessController._tuneHyperparameters / low novelty",
        "MetaprocessController._tuneHyperparameters / high novelty",
        "CognitionManager.escapeStall",
        "CognitionManager.sleep / light rest",
      ],
    );
  } finally {
    Date.now = originalNow;
    RNG.next = originalRandomNext;
    autobiographicalMemory.prune = originalPrune;
    console.warn = originalWarn;
    emotions.destroy();
  }
});
