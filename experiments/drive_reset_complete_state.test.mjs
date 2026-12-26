import test from "node:test";
import assert from "node:assert/strict";

import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { installOperationalDriveController } from "../src/cognition/OperationalDriveController.js";
import { ToolForge } from "../src/ToolForge.js";
import { PersistenceManager } from "../src/agent/PersistenceManager.js";
import { DriveEngine } from "../src/engine/DriveEngine.js";
import { BitIntel } from "../src/BitIntel.js";
import { DB } from "../src/memory.js";
import { MathEngine, CompassionEngine } from "../src/engine.js";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { SDR } from "../src/core/structs.js";
import { CognitionWorkerBridge } from "../src/agent/CognitionWorkerBridge.js";
import { AgentCore } from "../src/agent/AgentCore.js";

function instrumentDriveWrites(agent) {
  const events = [];
  for (const field of ["curiosity", "boredom"]) {
    let currentValue = agent[field];
    Object.defineProperty(agent, field, {
      configurable: true,
      enumerable: true,
      get() { return currentValue; },
      set(nextValue) {
        const previousValue = currentValue;
        currentValue = nextValue;
        events.push({
          field,
          previousValue,
          nextValue,
          stack: new Error("drive-write:" + field).stack || "",
        });
      },
    });
  }
  Object.defineProperty(agent, "__affectiveDriveWriteTrace", {
    configurable: false,
    enumerable: false,
    value: events,
  });
  return events;
}

function makeAgent({ curiosity = 0.4, boredom = 0.25 } = {}) {
  const emotions = new BitwiseEmotionalModel();
  // Set both domains explicitly at fixture creation, then leave them independent.
  emotions.curiosity = curiosity;
  emotions.boredom = boredom;
  emotions._encodeSomaticSDR(0);

  const agent = {
    curiosity,
    boredom,
    emotions,
    ctxSDR: { entropy: () => 0.1 },
    coherence: 0.8,
    energy: 0.9,
    fitness: 0.6,
    entropy: 0.4,
    state: "ONLINE",
    graph: { nodes: new Map(), dirtySet: new Set() },
    swarm: { hasActivePeers: () => false },
    reasoning: null,
    metaprocess: { metrics: { novelty: 0.2, surprise: 0, coherence: 0.8 } },
    knowledge: null,
    truthMaintenanceEngine: null,
    goalManager: { getCurrentGoal: () => null },
    _lastSensorySweepAt: Date.now(),
    _sensorySweepInFlight: false,
  };
  instrumentDriveWrites(agent);
  return { agent, emotions };
}

function observeWriter(label, agent, trace, selector) {
  const publicCuriosity = agent.curiosity;
  const publicBoredom = agent.boredom;
  const modelCuriosity = agent.emotions.curiosity;
  const modelBoredom = agent.emotions.boredom;
  assert.equal(
    agent.emotions.state.b[4],
    boredomMask(modelBoredom),
    label + ": somatic boredom SDR must represent emotional-model boredom",
  );

  const selectorResults = selector.evaluateCandidateInquiries(
    [{ seed: "characterization candidate" }],
    { b: new Uint32Array(8) },
  );
  assert.equal(selectorResults.length, 1, label + ": selector should evaluate the fixture candidate");
  const selectorCuriosityDrive = selectorResults[0].curiosityDrive;
  assert.equal(selectorCuriosityDrive, publicCuriosity, label + ": selector should consume the public AgentCore scalar");
  SDR.release(selectorResults[0].sdr);

  const bias = agent.emotions.getBias();
  const expectedModelBias = modelCuriosity * (1.0 - agent.emotions.stress * 0.4);
  assert.ok(Math.abs(bias.curiosity - expectedModelBias) < 1e-12, label + ": emotional bias should consume model curiosity");

  const snapshot = Object.freeze({
    writer: label,
    curiosity: publicCuriosity,
    boredom: publicBoredom,
    modelCuriosity,
    modelBoredom,
    publicModelCuriosityDiverged: publicCuriosity !== modelCuriosity,
    publicModelBoredomDiverged: publicBoredom !== modelBoredom,
    somaticBoredomWord: agent.emotions.state.b[4],
    selectorCuriosityDrive,
    emotionalBiasCuriosity: bias.curiosity,
    emotionalBiasExploration: bias.exploration,
    writeEvents: agent.__affectiveDriveWriteTrace.slice(),
  });
  trace.push(snapshot);
  return snapshot;
}

test("PersistenceManager.clearState resets operational, affective and intrinsic drive state in place", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.23, boredom: 0.87 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const driveEngine = new DriveEngine(agent);
  agent.drives = driveEngine;

  // Make every dynamic affective field observably non-default before the wipe.
  Object.assign(emotions, {
    stress: 0.66,
    coherence: 0.24,
    energy: 0.42,
    valence: -0.38,
    arousal: 0.93,
    dominance: 0.18,
    lastTime: 123,
  });
  emotions._encodeSomaticSDR(0);
  const staleSomaticSdr = SDR.acquire();
  staleSomaticSdr.set(7);
  emotions.somaticHistory.push({
    sdr: staleSomaticSdr,
    emotion: "fear",
    valence: emotions.valence,
    arousal: emotions.arousal,
    timestamp: 123,
  });
  agent.energy = 0.27;

  Object.assign(driveEngine.drives, {
    curiosity: 0.93,
    social: 0.77,
    preservation: 0.88,
    order: 0.66,
  });
  Object.assign(driveEngine.pid.curiosity, { integral: 0.73, prevError: -0.21 });
  Object.assign(driveEngine.pid.social, { integral: 0.41, prevError: 0.17 });
  driveEngine.history.push({ curiosity: 0.93, timestamp: 123 });
  driveEngine._lastDriveLog = {
    curiosity: 0.93,
    social: 0.77,
    preservation: 0.88,
    order: 0.66,
    load: 0.4,
    timestamp: 123,
  };

  const emotionalStateRef = emotions.state;
  const somaticHistoryRef = emotions.somaticHistory;
  const emotionalMapRef = emotions.EMOTION_MAP;
  const intrinsicDrivesRef = driveEngine.drives;
  const intrinsicPidRef = driveEngine.pid;
  const intrinsicPidEntries = Object.fromEntries(
    Object.entries(driveEngine.pid).map(([name, value]) => [name, value]),
  );
  const intrinsicHistoryRef = driveEngine.history;
  const intrinsicSetPointsRef = driveEngine.setPoints;
  const intrinsicDecayRatesRef = driveEngine.decayRates;
  const intrinsicPidGainsRef = driveEngine.pidGains;

  const defaultEmotion = new BitwiseEmotionalModel();
  defaultEmotion._encodeSomaticSDR(0);
  const defaultDriveEngine = new DriveEngine(agent);

  const original = {
    bitIntelClear: BitIntel.clear,
    toolForgeInit: ToolForge.init,
    dbClear: DB.clear,
    mathSeedNumbers: MathEngine.seedNumbers,
    compassionSeed: CompassionEngine.seedCompassion,
    sdrRelease: SDR.release,
  };
  const originalToolEntries = Array.from(ToolForge.registry.entries());
  let releasedSomaticEntries = 0;

  agent.graph = {
    nodes: new Map([["stale", { id: "stale" }]]),
    dirtySet: new Set(["stale"]),
    persistenceDirtySet: new Set(["stale"]),
    persistenceDeleteSet: new Set(["deleted"]),
    dirtyLSH: true,
    clearNodes() { this.nodes.clear(); },
  };
  agent.hierarchical = { sentenceBuffer: ["stale"], wordBuffer: ["stale"] };
  agent.optimizer = {
    history: [1, 2, 3],
    lastAction: "OLD",
    lastStress: 0.9,
  };
  agent.metaprocess.goalManager = {
    goals: [{ desc: "stale goal" }],
    taskQueue: [{ tool: "stale" }],
    getCurrentGoal: () => null,
  };
  agent.semanticDataLoader = { forceReload: async () => {} };

  BitIntel.clear = () => {};
  ToolForge.init = () => {};
  ToolForge.registry.clear();
  DB.clear = async () => {};
  MathEngine.seedNumbers = () => {};
  CompassionEngine.seedCompassion = () => {};
  SDR.release = (sdr) => {
    if (sdr === staleSomaticSdr) releasedSomaticEntries += 1;
    return original.sdrRelease(sdr);
  };

  try {
    const persistence = new PersistenceManager(agent);
    const clearStartedAt = Date.now();
    await persistence.clearState();
    // Snapshot ownership releases before the subsequent selector probe can reuse
    // the just-released SDR object from the pool.
    const releasedSomaticEntriesAtClear = releasedSomaticEntries;

    assert.equal(agent.curiosity, 0.8);
    assert.equal(agent.boredom, 0);
    assert.deepEqual(
      driveController.getDiagnostics().recentEvents.map(({ reason, source, before, after }) => ({
        reason, source, before, after,
      })),
      [
        {
          reason: "PERSISTENCE_MANAGER_CLEAR_STATE_CURIOSITY_RESET",
          source: "PersistenceManager.clearState.curiosity-reset",
          before: 0.23,
          after: 0.8,
        },
        {
          reason: "PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET",
          source: "PersistenceManager.clearState.boredom-reset",
          before: 0.87,
          after: 0,
        },
      ],
    );
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0,
      "controller-backed resets must not fall through the legacy property setters");

    const affectiveState = {
      operationalEnergy: agent.energy,
      curiosity: emotions.curiosity,
      boredom: emotions.boredom,
      stress: emotions.stress,
      coherence: emotions.coherence,
      energy: emotions.energy,
      empathy: emotions.empathy,
      valence: emotions.valence,
      arousal: emotions.arousal,
      dominance: emotions.dominance,
      somaticHistoryLength: emotions.somaticHistory.length,
      somaticState: Array.from(emotions.state.b),
    };
    const expectedAffectiveState = {
      operationalEnergy: 1,
      curiosity: defaultEmotion.curiosity,
      boredom: defaultEmotion.boredom,
      stress: defaultEmotion.stress,
      coherence: defaultEmotion.coherence,
      energy: defaultEmotion.energy,
      empathy: defaultEmotion.empathy,
      valence: defaultEmotion.valence,
      arousal: defaultEmotion.arousal,
      dominance: defaultEmotion.dominance,
      somaticHistoryLength: 0,
      somaticState: Array.from(defaultEmotion.state.b),
    };

    const intrinsicState = {
      drives: { ...driveEngine.drives },
      pid: Object.fromEntries(
        Object.entries(driveEngine.pid).map(([name, value]) => [name, { ...value }]),
      ),
      history: driveEngine.history,
      lastDriveLog: driveEngine._lastDriveLog ?? null,
    };
    const expectedIntrinsicState = {
      drives: { ...defaultDriveEngine.drives },
      pid: Object.fromEntries(
        Object.entries(defaultDriveEngine.pid).map(([name, value]) => [name, { ...value }]),
      ),
      history: [],
      lastDriveLog: null,
    };

    const postClearGoal = driveEngine.generateIntrinsicGoal();
    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "post-clear operational drive" }],
      { b: new Uint32Array(8) },
    );
    const selectorCuriosity = selected[0]?.curiosityDrive ?? null;
    if (selected[0]?.sdr) SDR.release(selected[0].sdr);

    const resetObservations = {
      affective: affectiveState,
      intrinsic: intrinsicState,
      resetClockRestarted: emotions.lastTime >= clearStartedAt,
      releasedSomaticEntries: releasedSomaticEntriesAtClear,
      references: {
        emotionalState: emotions.state === emotionalStateRef,
        somaticHistory: emotions.somaticHistory === somaticHistoryRef,
        emotionalMap: emotions.EMOTION_MAP === emotionalMapRef,
        intrinsicDrives: driveEngine.drives === intrinsicDrivesRef,
        intrinsicPid: driveEngine.pid === intrinsicPidRef,
        intrinsicHistory: driveEngine.history === intrinsicHistoryRef,
        setPoints: driveEngine.setPoints === intrinsicSetPointsRef,
        decayRates: driveEngine.decayRates === intrinsicDecayRatesRef,
        pidGains: driveEngine.pidGains === intrinsicPidGainsRef,
        pidEntries: Object.fromEntries(
          Object.entries(intrinsicPidEntries).map(([name, pidState]) => [
            name,
            driveEngine.pid[name] === pidState,
          ]),
        ),
      },
      noStaleIntrinsicGoal: postClearGoal === null,
      selectorCuriosity,
    };
    const expectedResetObservations = {
      affective: expectedAffectiveState,
      intrinsic: expectedIntrinsicState,
      resetClockRestarted: true,
      releasedSomaticEntries: 1,
      references: {
        emotionalState: true,
        somaticHistory: true,
        emotionalMap: true,
        intrinsicDrives: true,
        intrinsicPid: true,
        intrinsicHistory: true,
        setPoints: true,
        decayRates: true,
        pidGains: true,
        pidEntries: {
          curiosity: true,
          social: true,
          preservation: true,
          order: true,
        },
      },
      noStaleIntrinsicGoal: true,
      selectorCuriosity: 0.8,
    };

    assert.deepEqual(
      resetObservations,
      expectedResetObservations,
      "complete reset must restore all drive domains, preserve configuration/object identity, release retained SDRs exactly once, and leave no stale intrinsic goal",
    );
  } finally {
    BitIntel.clear = original.bitIntelClear;
    ToolForge.init = original.toolForgeInit;
    DB.clear = original.dbClear;
    MathEngine.seedNumbers = original.mathSeedNumbers;
    CompassionEngine.seedCompassion = original.compassionSeed;
    SDR.release = original.sdrRelease;
    ToolForge.registry.clear();
    for (const [name, tool] of originalToolEntries) ToolForge.registry.set(name, tool);
    if (agent.ctxSDR?.b) SDR.release(agent.ctxSDR);
    selector.destroy();
    driveEngine.destroy();
    defaultDriveEngine.destroy();
    defaultEmotion.destroy();
    emotions.destroy();
  }
});

test("CognitionWorkerBridge.waitForIdle drains active ticks and late scheduler work, then fails closed on timeout", async () => {
  let schedulerTaskInFlight = false;
  const bridge = Object.create(CognitionWorkerBridge.prototype);
  bridge._isTickInProgress = true;
  bridge.agent = {
    scheduler: {
      getMetrics: () => ({ tasks: [{ name: "late-task", inFlight: schedulerTaskInFlight }] }),
    },
  };

  const drain = bridge.waitForIdle(500, 2);
  setTimeout(() => {
    bridge._isTickInProgress = false;
    schedulerTaskInFlight = true;
  }, 10);
  setTimeout(() => {
    schedulerTaskInFlight = false;
  }, 30);
  await drain;
  assert.equal(bridge._isTickInProgress, false);
  assert.equal(schedulerTaskInFlight, false);

  bridge._isTickInProgress = true;
  await assert.rejects(
    bridge.waitForIdle(10, 2),
    /Timed out waiting for cognitive work to settle/,
  );
});


test("AgentCore.clearState restores the prior pause state and skips persistence when the cognitive drain times out", async t => {
  const priorWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  const fakeWindow = { isPaused: false };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    enumerable: true,
    writable: true,
    value: fakeWindow,
  });
  t.after(() => {
    if (priorWindowDescriptor) {
      Object.defineProperty(globalThis, "window", priorWindowDescriptor);
    } else {
      delete globalThis.window;
    }
  });

  for (const wasPaused of [false, true]) {
    await t.test(wasPaused ? "preserves an already-paused application" : "restores a previously-running application", async () => {
      fakeWindow.isPaused = wasPaused;
      const calls = [];
      const agent = Object.create(AgentCore.prototype);
      agent.workerBridge = {
        pause() {
          calls.push(["pause", fakeWindow.isPaused]);
        },
        async waitForIdle() {
          calls.push(["waitForIdle", fakeWindow.isPaused]);
          throw new Error("simulated cognitive drain timeout");
        },
        resume() {
          calls.push(["resume", fakeWindow.isPaused]);
        },
      };
      agent.persistence = {
        clearState() {
          calls.push(["persistence.clearState"]);
          return true;
        },
      };

      await assert.rejects(agent.clearState(), /simulated cognitive drain timeout/);
      assert.equal(fakeWindow.isPaused, wasPaused, "the previous application pause gate must be restored");
      assert.deepEqual(
        calls,
        wasPaused
          ? [["pause", true], ["waitForIdle", true]]
          : [["pause", true], ["waitForIdle", true], ["resume", false]],
        "persistence must not be cleared after a failed drain, and worker resume must follow the restored gate",
      );
    });
  }
});
