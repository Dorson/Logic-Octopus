// Test-only characterization against current main. No PR #156 accessor binding:
// public AgentCore scalars and BitwiseEmotionalModel state are independent domains.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { AgentCore } from "../src/agent/AgentCore.js";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import { WorkingMemory } from "../src/memory/WorkingMemory.js";
import { CognitiveGovernor } from "../src/agent/CognitiveGovernor.js";
import { installOperationalDriveController } from "../src/cognition/OperationalDriveController.js";
import { AutonomousScheduler } from "../src/agent/AutonomousScheduler.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { ToolForge } from "../src/ToolForge.js";
import { PersistenceManager } from "../src/agent/PersistenceManager.js";
import { DriveEngine } from "../src/engine/DriveEngine.js";
import { BinaryPacker } from "../src/core/BinaryPacker.js";
import { BitIntel } from "../src/BitIntel.js";
import { SyntaxFlywheel } from "../src/engine/SyntaxFlywheel.js";
import { BitwiseSemanticCloud } from "../src/intel/BitwiseSemanticCloud.js";
import { HierarchicalBinder } from "../src/HierarchicalBinder.js";
import { VFS } from "../src/vfs.js";
import { Sys, Bitwise, Profiler } from "../src/core/utils.js";
import { DB } from "../src/memory.js";
import { DataIngestor } from "../src/DataIngestor.js";
import { SemanticDataLoader } from "../src/agent/SemanticDataLoader.js";
import { CognitionWorkerBridge } from "../src/agent/CognitionWorkerBridge.js";
import { QuineEngine, CompassionEngine, MathEngine } from "../src/engine.js";
import { ErrorHandler } from "../src/utils/ErrorHandler.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { VM } from "../src/core/VM.js";
import { MetaprocessController } from "../src/cognition/MetaprocessManager.js";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { SDR } from "../src/core/structs.js";
import { autobiographicalMemory } from "../src/memory/AutobiographicalMemory.js";
import { RNG } from "../src/utils.js";

function boredomMask(value) {
  const activeBits = Math.max(0, Math.min(10, Math.round(value * 10)));
  return activeBits === 0 ? 0 : ((1 << activeBits) - 1) >>> 0;
}

// Passive instrumentation records public scalar writes without synchronizing
// them to the emotional model or changing production writer behavior.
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

test("actual affective writers show when public scalars and the emotional model synchronize or diverge", async () => {
  const { agent, emotions } = makeAgent();
  const trace = [];
  const selector = new AutonomousThoughtSelector(agent);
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
    const lowEntropy = observeWriter("AgentCore._autonomic / low entropy", agent, trace, selector);
    assert.ok(Math.abs(lowEntropy.curiosity - 0.39) < 1e-12);
    assert.ok(Math.abs(lowEntropy.boredom - 0.35) < 1e-12);
    assert.equal(lowEntropy.modelCuriosity, 0.4);
    assert.equal(lowEntropy.modelBoredom, 0.25);
    assert.equal(lowEntropy.publicModelCuriosityDiverged, true);
    assert.equal(lowEntropy.publicModelBoredomDiverged, true);

    agent.ctxSDR.entropy = () => 0.8;
    AgentCore.prototype._autonomic.call(agent);
    const highEntropy = observeWriter("AgentCore._autonomic / higher entropy", agent, trace, selector);
    assert.ok(Math.abs(highEntropy.curiosity - 0.3905) < 1e-12);
    assert.ok(Math.abs(highEntropy.boredom - 0.3) < 1e-12);
    assert.equal(highEntropy.publicModelCuriosityDiverged, true);
    assert.equal(highEntropy.publicModelBoredomDiverged, true);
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
    const metaReasoning = observeWriter("CognitionManager.metaReasoning", agent, trace, selector);
    assert.ok(Math.abs(metaReasoning.curiosity - 0.454) < 1e-12);
    assert.ok(Math.abs(metaReasoning.boredom - 0.13) < 1e-12);
    assert.equal(metaReasoning.modelCuriosity, 0.454);
    assert.equal(metaReasoning.modelBoredom, 0.13);
    assert.equal(metaReasoning.publicModelCuriosityDiverged, false);
    assert.equal(metaReasoning.publicModelBoredomDiverged, false);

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
    const lowNoveltyTune = observeWriter("MetaprocessController._tuneHyperparameters / low novelty", agent, trace, selector);
    assert.ok(Math.abs(lowNoveltyTune.curiosity - 0.504) < 1e-12);
    assert.equal(lowNoveltyTune.boredom, metaReasoning.boredom);
    assert.equal(lowNoveltyTune.publicModelCuriosityDiverged, true);
    assert.equal(lowNoveltyTune.publicModelBoredomDiverged, false);

    metaprocess.metrics.novelty = 0.95;
    metaprocess._tuneHyperparameters();
    const highNoveltyTune = observeWriter("MetaprocessController._tuneHyperparameters / high novelty", agent, trace, selector);
    assert.ok(Math.abs(highNoveltyTune.curiosity - 0.454) < 1e-12);
    assert.equal(highNoveltyTune.publicModelCuriosityDiverged, false);
    assert.equal(highNoveltyTune.publicModelBoredomDiverged, false);

    // 4. Exercise the actual stall-recovery writer at its strict >0.8 thresholds.
    agent.curiosity = 0.95;
    agent.boredom = 0.9;
    console.warn = () => {};
    cognition.escapeStall("writer-characterization");
    const stallRecovery = observeWriter("CognitionManager.escapeStall", agent, trace, selector);
    assert.equal(stallRecovery.curiosity, 0.5);
    assert.equal(stallRecovery.boredom, 0.2);
    assert.equal(stallRecovery.publicModelCuriosityDiverged, true);
    assert.equal(stallRecovery.publicModelBoredomDiverged, true);

    // 5. Exercise the real light-sleep branch, which clears boredom but preserves curiosity.
    cognition._isSleeping = false;
    cognition.lastDeepConsolidationTime = Date.now();
    agent.graph.nodes.clear();
    agent.graph.dirtySet.clear();
    await cognition.sleep();
    const lightSleep = observeWriter("CognitionManager.sleep / light rest", agent, trace, selector);
    assert.equal(lightSleep.curiosity, stallRecovery.curiosity);
    assert.equal(lightSleep.boredom, 0);
    assert.equal(lightSleep.modelBoredom, 0.13);
    assert.equal(lightSleep.publicModelCuriosityDiverged, true);
    assert.equal(lightSleep.publicModelBoredomDiverged, true);
    assert.equal(agent.energy, 1);
    assert.equal(agent.state, "ONLINE");

    const writerStacks = agent.__affectiveDriveWriteTrace.map((event) => event.stack).join("\n");
    assert.match(writerStacks, /src\/agent\/AgentCore\.js/, "autonomic writer source module must be traced");
    assert.match(writerStacks, /src\/agent\/CognitionManager\.js/, "cognition writer source module must be traced");
    assert.match(writerStacks, /src\/cognition\/MetaprocessManager\.js/, "metaprocess writer source module must be traced");
    assert.match(writerStacks, /src\/agent\/CognitionManager\.js/, "stall-recovery writer source module must be traced");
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
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager light-rest and deep-sleep finally resets are source-owned and preserve recovery semantics", async () => {
  const originals = {
    sysYield: Sys.yield,
    profilerStart: Profiler.start,
    profilerSetDetail: Profiler.setDetail,
    profilerEnd: Profiler.end,
    forget: BitIntel.adjMatrix?.forget,
    stepPageRank: BitIntel.adjMatrix?.stepPageRank,
    consolidateGraphAsync: BitIntel.consolidateGraphAsync,
    synthesizeHierarchicalLayers: HierarchicalBinder.synthesizeHierarchicalLayers,
    reclaimMemory: BitIntel.ramGovernor?.reclaimMemory,
    inferenceDecay: BitIntel.inference?.decay,
    handleError: ErrorHandler.handleError,
  };
  const errorRecords = [];
  let light;
  let deep;
  let failed;
  let deepReplayCalls = 0;
  let rebuildCalls = 0;
  let profilerEndCalls = 0;

  const makeSleepFixture = ({ curiosity = 0.62, boredom = 0.9, modelBoredom = 0.2, controller = true } = {}) => {
    const fixture = makeAgent({ curiosity, boredom });
    fixture.emotions.boredom = modelBoredom;
    fixture.emotions._encodeSomaticSDR(0);
    const driveController = controller ? installOperationalDriveController(fixture.agent) : null;
    fixture.agent.graph = {
      nodes: new Map(),
      dirtySet: new Set(),
      dirtyLSH: false,
      rebuildLSH: async () => { rebuildCalls += 1; },
      healTopology: async () => 0,
    };
    fixture.agent.sleepManager = {
      enterDeepSleep: async () => { deepReplayCalls += 1; },
    };
    const cognition = makeCognitionManager(fixture.agent);
    cognition._isSleeping = false;
    return { ...fixture, driveController, cognition };
  };

  try {
    Sys.yield = async () => {};
    Profiler.start = () => {};
    Profiler.setDetail = () => {};
    Profiler.end = () => { profilerEndCalls += 1; };
    if (BitIntel.adjMatrix) {
      BitIntel.adjMatrix.forget = () => {};
      BitIntel.adjMatrix.stepPageRank = () => {};
    }
    BitIntel.consolidateGraphAsync = async () => "fixture graph consolidation complete";
    HierarchicalBinder.synthesizeHierarchicalLayers = async () => ({ l0: 0, l1: 0, l2: 0, l3: 0 });
    if (BitIntel.ramGovernor) BitIntel.ramGovernor.reclaimMemory = () => {};
    if (BitIntel.inference) BitIntel.inference.decay = () => {};
    ErrorHandler.handleError = (moduleName, error) => {
      errorRecords.push({ moduleName, message: error?.message || String(error) });
    };

    // Light rest: preserve the existing no-consolidation branch and source attribution.
    light = makeSleepFixture({ boredom: 0.88, modelBoredom: 0.22 });
    light.cognition.lastDeepConsolidationTime = Date.now();
    light.agent.energy = 0.3;
    light.agent.state = "RESTING";
    light.agent.graph.dirtySet.clear();
    await light.cognition.sleep();

    assert.equal(light.agent.boredom, 0);
    assert.deepEqual(
      light.driveController.getDiagnostics().recentEvents.map(({ reason, source, operation, before, after }) => ({
        reason, source, operation, before, after,
      })),
      [{
        reason: "COGNITIONMANAGER_LIGHT_SLEEP_BOREDOM_RESET",
        source: "CognitionManager.sleep.light-rest",
        operation: "set",
        before: 0.88,
        after: 0,
      }],
    );
    assert.equal(light.driveController.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(light.agent.curiosity, 0.62);
    assert.equal(light.emotions.boredom, 0.22);
    assert.equal(light.emotions.state.b[4], boredomMask(0.22));
    assert.equal(light.agent.energy, 1);
    assert.equal(light.agent.state, "ONLINE");
    assert.equal(light.cognition._isSleeping, false);

    // Deep sleep success: the reset remains in the finally block after all
    // consolidation, replay, reindexing and topology phases have completed.
    deep = makeSleepFixture({ boredom: 0.93, modelBoredom: 0.31 });
    deep.cognition.lastDeepConsolidationTime = 0;
    deep.agent.energy = 0.25;
    deep.agent.state = "SLEEPING";
    deep.agent.graph.dirtySet.add("changed-node");
    await deep.cognition.sleep();

    assert.equal(deep.agent.boredom, 0);
    assert.deepEqual(
      deep.driveController.getDiagnostics().recentEvents.map(({ reason, source, operation, before, after }) => ({
        reason, source, operation, before, after,
      })),
      [{
        reason: "COGNITIONMANAGER_DEEP_SLEEP_BOREDOM_RESET",
        source: "CognitionManager.sleep.deep-sleep-finally",
        operation: "set",
        before: 0.93,
        after: 0,
      }],
    );
    assert.equal(deep.driveController.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(deep.agent.curiosity, 0.62);
    assert.equal(deep.emotions.boredom, 0.31);
    assert.equal(deep.emotions.state.b[4], boredomMask(0.31));
    assert.equal(deep.agent.energy, 1);
    assert.equal(deep.agent.state, "ONLINE");
    assert.equal(deep.cognition._isSleeping, false);
    assert.equal(deep.agent.graph.dirtySet.size, 0);
    assert.equal(deepReplayCalls, 1);
    assert.equal(rebuildCalls, 1);
    assert.equal(errorRecords.length, 0);

    // Deep sleep failure: the catch records the failure, but finally must
    // still reset boredom and restore energy/state for a controller-free agent.
    failed = makeSleepFixture({ boredom: 0.97, modelBoredom: 0.18, controller: false });
    failed.cognition.lastDeepConsolidationTime = 0;
    failed.agent.energy = 0.1;
    failed.agent.state = "SLEEPING";
    failed.agent.graph.dirtySet.add("retained-after-failure");
    BitIntel.consolidateGraphAsync = async () => {
      throw new Error("synthetic deep consolidation failure");
    };

    await failed.cognition.sleep();

    assert.equal(failed.agent.boredom, 0, "plain-object deep-sleep fallback must run in finally after a caught failure");
    assert.deepEqual(
      failed.agent.__affectiveDriveWriteTrace.slice(-1).map(({ field, previousValue, nextValue }) => ({
        field, previousValue, nextValue,
      })),
      [{ field: "boredom", previousValue: 0.97, nextValue: 0 }],
    );
    assert.equal(failed.agent.curiosity, 0.62);
    assert.equal(failed.emotions.boredom, 0.18);
    assert.equal(failed.emotions.state.b[4], boredomMask(0.18));
    assert.equal(failed.agent.energy, 1);
    assert.equal(failed.agent.state, "ONLINE");
    assert.equal(failed.cognition._isSleeping, false);
    assert.equal(failed.agent.graph.dirtySet.has("retained-after-failure"), true);
    assert.deepEqual(errorRecords, [{
      moduleName: "CognitionManager.sleep",
      message: "synthetic deep consolidation failure",
    }]);
    assert.equal(profilerEndCalls, 2, "Profiler.end must run for deep success and deep failure; light rest never starts the profiler");
  } finally {
    Sys.yield = originals.sysYield;
    Profiler.start = originals.profilerStart;
    Profiler.setDetail = originals.profilerSetDetail;
    Profiler.end = originals.profilerEnd;
    if (BitIntel.adjMatrix) {
      if (originals.forget) BitIntel.adjMatrix.forget = originals.forget;
      if (originals.stepPageRank) BitIntel.adjMatrix.stepPageRank = originals.stepPageRank;
    }
    BitIntel.consolidateGraphAsync = originals.consolidateGraphAsync;
    HierarchicalBinder.synthesizeHierarchicalLayers = originals.synthesizeHierarchicalLayers;
    if (BitIntel.ramGovernor && originals.reclaimMemory) {
      BitIntel.ramGovernor.reclaimMemory = originals.reclaimMemory;
    }
    if (BitIntel.inference && originals.inferenceDecay) {
      BitIntel.inference.decay = originals.inferenceDecay;
    }
    ErrorHandler.handleError = originals.handleError;
    light?.emotions?.destroy?.();
    deep?.emotions?.destroy?.();
    failed?.emotions?.destroy?.();
  }
});

test("selector and scheduler consume public curiosity while emotional bias and SDR consume model state", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.8, boredom: 0.0 });
  const selector = new AutonomousThoughtSelector(agent);
  try {
    emotions.curiosity = 0.2;
    emotions._encodeSomaticSDR(0);
    agent.curiosity = 0.85;
    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "consumer divergence candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected.length, 1);
    assert.equal(selected[0].curiosityDrive, 0.85);
    SDR.release(selected[0].sdr);
    const scheduler = Object.create(AutonomousScheduler.prototype);
    scheduler.agent = agent;
    assert.equal(scheduler._getCategoryMultiplier("epistemic"), 0.5);
    assert.notEqual(agent.curiosity, emotions.curiosity);
    const bias = emotions.getBias();
    assert.ok(Math.abs(bias.curiosity - 0.2 * (1 - emotions.stress * 0.4)) < 1e-12);
    assert.equal(emotions.state.b[4], 0);
    const lastWrite = agent.__affectiveDriveWriteTrace.at(-1);
    assert.equal(lastWrite.field, "curiosity");
    assert.equal(lastWrite.previousValue, 0.8);
    assert.equal(lastWrite.nextValue, 0.85);
  } finally {
    selector.destroy();
    emotions.destroy();
  }
});

test("AgentCore constructor starts with distinct public and emotional-model curiosity defaults", async () => {
  const [agentSource, modelSource] = await Promise.all([
    readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8"),
    readFile(new URL("../src/cognition/BitwiseEmotionalModel.js", import.meta.url), "utf8"),
  ]);
  const constructorStart = agentSource.indexOf("constructor() {");
  const modelConstruction = agentSource.indexOf("this.emotions = new BitwiseEmotionalModel();", constructorStart);
  const publicCuriosity = agentSource.indexOf('this.operationalDriveController.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");', modelConstruction);
  const publicBoredom = agentSource.indexOf('this.operationalDriveController.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");', publicCuriosity);
  const modelConstructor = modelSource.indexOf("constructor() {");
  const modelCuriosity = modelSource.indexOf("this.curiosity = 0.6;", modelConstructor);
  const modelBoredom = modelSource.indexOf("this.boredom = 0.0;", modelConstructor);

  assert.ok(constructorStart >= 0);
  assert.ok(modelConstruction > constructorStart);
  assert.ok(publicCuriosity > modelConstruction);
  assert.ok(publicBoredom > publicCuriosity);
  assert.ok(modelConstructor >= 0);
  assert.ok(modelCuriosity > modelConstructor);
  assert.ok(modelBoredom > modelCuriosity);
  assert.notEqual(0.8, 0.6, "public AgentCore curiosity default differs from model default");
});
test("WorkingMemory novelty-cloud pulse changes only public curiosity above its info-gain threshold", () => {
  const high = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(high.agent);
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  const originalSynthesizeGoal = NaturalLanguageSynthesizer.synthesizeGoalImperative;
  const admittedGoals = [];

  high.agent.goalManager.addGoal = (description, priority) => {
    admittedGoals.push({ description, priority });
  };
  NaturalLanguageSynthesizer.synthesizeGoalImperative = (concept) => "Investigate " + concept;
  globalThis.window = { Octopus: high.agent };

  try {
    const candidate = {
      lbl: "quantization",
      novelty: 0.6,
      sdr: SDR.simHash("quantization"),
      flags: 0,
    };
    const workingMemory = Object.create(WorkingMemory.prototype);
    Object.assign(workingMemory, {
      noveltyBuffer: [candidate],
      lastNoveltyEvaluationTime: 0,
      noveltyDebounceMs: 1500,
      _noveltyCycleIdx: 0,
      contextSDR: null,
    });

    workingMemory.processNoveltyCloud(true);

    assert.equal(admittedGoals.length, 1, "high information gain should create one curiosity goal");
    assert.equal(admittedGoals[0].priority, 0.72);
    assert.ok(Math.abs(high.agent.curiosity - 0.5) < 1e-12);
    assert.equal(high.emotions.curiosity, 0.4, "novelty pulse must not mutate emotional-model curiosity");
    assert.notEqual(high.agent.curiosity, high.emotions.curiosity);
    assert.equal(high.agent.emotions.state.b[4], 7);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "working memory candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, high.agent.curiosity);
    SDR.release(selected[0].sdr);

    // A lower novelty score produces infoGain below 0.70 and must not pulse the drive.
    const low = makeAgent({ curiosity: 0.4, boredom: 0.25 });
    const lowSelector = new AutonomousThoughtSelector(low.agent);
    const lowGoals = [];
    low.agent.goalManager.addGoal = (...args) => lowGoals.push(args);
    globalThis.window = { Octopus: low.agent };

    const lowCandidate = {
      lbl: "ontology",
      novelty: 0.3,
      sdr: SDR.simHash("ontology"),
      flags: 0,
    };
    const lowWorkingMemory = Object.create(WorkingMemory.prototype);
    Object.assign(lowWorkingMemory, {
      noveltyBuffer: [lowCandidate],
      lastNoveltyEvaluationTime: 0,
      noveltyDebounceMs: 1500,
      _noveltyCycleIdx: 0,
      contextSDR: null,
    });
    lowWorkingMemory.processNoveltyCloud(true);

    assert.equal(lowGoals.length, 0, "sub-threshold information gain must not admit a goal");
    assert.equal(low.agent.curiosity, 0.4);
    assert.equal(low.agent.curiosity, low.emotions.curiosity);
    assert.equal(low.agent.emotions.state.b[4], 7);

    lowSelector.destroy();
    low.emotions.destroy();
  } finally {
    NaturalLanguageSynthesizer.synthesizeGoalImperative = originalSynthesizeGoal;
    if (originalWindowPresent) {
      globalThis.window = originalWindow;
    } else {
      delete globalThis.window;
    }
    selector.destroy();
    high.emotions.destroy();
  }
});


test("CognitiveGovernor clamps public drives while emotional-model state remains independent", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.25, boredom: 0.75 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  let yielded = 0;
  agent.cognition = { escapeStall: () => {} };
  agent.metaprocess._isExecuting = true;
  agent.metaprocess.currentState = "EXPLORE";

  const governor = Object.create(CognitiveGovernor.prototype);
  Object.assign(governor, {
    agent,
    totalStateResetsInjected: 0,
    consecutiveLowRatioStreak: 2,
    lastGovernorActionTimestamp: 0,
    calculateIYR: () => 0.5,
    _recordHistory: () => {},
    recordYield: () => { yielded += 1; },
  });

  try {
    await governor.injectStateReset("writer-characterization");

    assert.equal(agent.curiosity, 0.3, "governor should apply the lower curiosity recovery bound");
    assert.equal(agent.boredom, 0.5, "governor should cap boredom at 0.5");
    assert.equal(emotions.curiosity, 0.25, "governor must leave model curiosity unchanged");
    assert.equal(emotions.boredom, 0.75, "governor must leave model boredom unchanged");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 255, "somatic boredom word must represent model boredom 0.75");

    const driveEvents = driveController.getDiagnostics().recentEvents;
    assert.deepEqual(driveEvents.map((event) => event.reason), [
      "COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY",
      "COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM",
    ]);
    assert.deepEqual(driveEvents.map((event) => event.operation), ["clamp", "clamp"]);
    assert.equal(driveController.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(agent.metaprocess.currentState, "EXPLOIT");
    assert.equal(yielded, 1);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "governor reset candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.3);
    SDR.release(selected[0].sdr);
  } finally {
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitiveGovernor preserves the plain-object fallback without a controller", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.25, boredom: 0.75 });
  assert.equal(agent.operationalDriveController, undefined);

  agent.cognition = { escapeStall: () => {} };
  agent.metaprocess._isExecuting = true;
  agent.metaprocess.currentState = "EXPLORE";

  const governor = Object.create(CognitiveGovernor.prototype);
  Object.assign(governor, {
    agent,
    totalStateResetsInjected: 0,
    consecutiveLowRatioStreak: 2,
    lastGovernorActionTimestamp: 0,
    calculateIYR: () => 0.5,
    _recordHistory: () => {},
    recordYield: () => {},
  });

  const previousTraceLength = agent.__affectiveDriveWriteTrace.length;
  try {
    await governor.injectStateReset("plain-object-fallback");

    assert.equal(agent.curiosity, 0.3, "fallback should retain the lower curiosity recovery bound");
    assert.equal(agent.boredom, 0.5, "fallback should retain the boredom ceiling");
    assert.equal(emotions.curiosity, 0.25, "fallback must not rewrite model curiosity");
    assert.equal(emotions.boredom, 0.75, "fallback must not rewrite model boredom");
    assert.equal(emotions.state.b[4], 255, "fallback must not re-encode somatic boredom");

    assert.deepEqual(
      agent.__affectiveDriveWriteTrace.slice(previousTraceLength).map(({ field, nextValue }) => ({
        field,
        nextValue,
      })),
      [
        { field: "curiosity", nextValue: 0.3 },
        { field: "boredom", nextValue: 0.5 },
      ],
      "plain-object fallback should make exactly the two legacy scalar writes",
    );
  } finally {
    emotions.destroy();
  }
});


test("successful KnowledgeManager forage satiates public curiosity only", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.6, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const originalUse = ToolForge.use;
  let callCount = 0;
  let requestedConcept = null;

  agent.ingest = () => {};
  const manager = Object.create(KnowledgeManager.prototype);
  manager.agent = agent;
  ToolForge.use = async (tool, concept) => {
    callCount += 1;
    requestedConcept = concept;
    return "A successful web-search result with sourced explanatory evidence about the concept.";
  };

  try {
    manager.autonomousWebForage("quantization");
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(callCount, 1);
    assert.equal(requestedConcept, "quantization");
    assert.ok(Math.abs(agent.curiosity - 0.4) < 1e-12);
    assert.equal(emotions.curiosity, 0.6, "forage satiation must not mutate model curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.coherence, 0.9);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "forage satiation candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, agent.curiosity);
    SDR.release(selected[0].sdr);
  } finally {
    ToolForge.use = originalUse;
    selector.destroy();
    emotions.destroy();
  }
});


function buildAffectiveBinaryState({ curiosity, boredom }) {
  const packer = new BinaryPacker(256);
  packer.writeUint32(4);
  packer.writeFloat64(curiosity);
  packer.writeFloat64(0.7); // coherence
  packer.writeFloat64(0.2); // preservation
  packer.writeFloat64(boredom);
  packer.writeFloat64(0.4); // entropy
  packer.writeFloat64(0.1); // shifts
  packer.writeUint32(4); // generation
  packer.writeUint32(2); // mutations
  packer.writeFloat64(0.8); // fitness
  packer.writeUint32(0); // graph nodes

  // The adjacency and causal subformats are orthogonal to this affective metadata
  // fixture; their import methods are stubbed and the causal JSON is empty.
  packer.writeString("{}");

  const sdm = BitIntel.sdm;
  const addrs = new Uint8Array(
    sdm.addrs.buffer,
    sdm.addrs.byteOffset,
    sdm.addrs.byteLength,
  ).slice();
  const counters = new Uint8Array(
    sdm.counters.buffer,
    sdm.counters.byteOffset,
    sdm.counters.byteLength,
  ).slice();

  return new Blob([packer.getBuffer(), addrs, counters], {
    type: "application/octet-stream",
  });
}

test("binary persistence import restores public drives independently of emotional-model state", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.2, boredom: 0.1 });
  const selector = new AutonomousThoughtSelector(agent);
  const originalAdjImport = BitIntel.adjMatrix.importBinary;
  const originalInferenceImport = BitIntel.inference.import;
  const originalConsoleError = console.error;
  let rebuildCalls = 0;

  agent.graph.clearNodes = () => agent.graph.nodes.clear();
  agent.graph.rebuildLSH = async () => { rebuildCalls += 1; };

  BitIntel.adjMatrix.importBinary = () => {};
  BitIntel.inference.import = () => {};
  console.error = () => {};

  try {
    const persistence = new PersistenceManager(agent);
    await persistence.importState(buildAffectiveBinaryState({
      curiosity: 0.73,
      boredom: 0.46,
    }));

    assert.equal(agent.curiosity, 0.73);
    assert.equal(agent.boredom, 0.46);
    assert.equal(emotions.curiosity, 0.2, "binary import updates public state, not model curiosity");
    assert.equal(emotions.boredom, 0.1, "binary import preserves model boredom");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 1);
    assert.equal(agent.generation, 4);
    assert.equal(rebuildCalls, 1);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "binary restored candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.73);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.adjMatrix.importBinary = originalAdjImport;
    BitIntel.inference.import = originalInferenceImport;
    console.error = originalConsoleError;
    selector.destroy();
    emotions.destroy();
  }
});

test("binary persistence import uses one source-owned operational drive snapshot", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.2, boredom: 0.1 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const originalAdjImport = BitIntel.adjMatrix.importBinary;
  const originalInferenceImport = BitIntel.inference.import;
  const originalConsoleError = console.error;
  let rebuildCalls = 0;

  agent.graph.clearNodes = () => agent.graph.nodes.clear();
  agent.graph.rebuildLSH = async () => { rebuildCalls += 1; };

  BitIntel.adjMatrix.importBinary = () => {};
  BitIntel.inference.import = () => {};
  console.error = () => {};

  try {
    const persistence = new PersistenceManager(agent);
    await persistence.importState(buildAffectiveBinaryState({
      curiosity: 0.73,
      boredom: 0.46,
    }));

    assert.equal(agent.curiosity, 0.73);
    assert.equal(agent.boredom, 0.46);
    assert.equal(emotions.curiosity, 0.2, "import must not mutate emotional-model curiosity");
    assert.equal(emotions.boredom, 0.1, "import must not mutate emotional-model boredom");
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "controller-backed import must not use legacy setters");

    const diagnostics = driveController.getDiagnostics();
    assert.equal(diagnostics.sequence, 1);
    assert.equal(diagnostics.counters.explicitWrites, 1);
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
    assert.equal(diagnostics.recentEvents.length, 1);
    assert.deepEqual(
      {
        drive: diagnostics.recentEvents[0].drive,
        source: diagnostics.recentEvents[0].source,
        reason: diagnostics.recentEvents[0].reason,
        operation: diagnostics.recentEvents[0].operation,
        before: diagnostics.recentEvents[0].before,
        after: diagnostics.recentEvents[0].after,
      },
      {
        drive: "curiosity+boredom",
        source: "PersistenceManager.importState.v4-metadata",
        reason: "PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE",
        operation: "snapshot_replace",
        before: { curiosity: 0.2, boredom: 0.1 },
        after: { curiosity: 0.73, boredom: 0.46 },
      },
    );
    assert.equal(rebuildCalls, 1);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "controller-backed binary restored candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.73);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.adjMatrix.importBinary = originalAdjImport;
    BitIntel.inference.import = originalInferenceImport;
    console.error = originalConsoleError;
    selector.destroy();
    emotions.destroy();
  }
});


test("binary persistence rejects malformed affective metadata before applying any restored fields", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.2, boredom: 0.1 });
  const driveController = installOperationalDriveController(agent);
  const originalAdjImport = BitIntel.adjMatrix.importBinary;
  const originalInferenceImport = BitIntel.inference.import;
  const originalConsoleError = console.error;
  agent.graph.clearNodes = () => agent.graph.nodes.clear();
  agent.graph.rebuildLSH = async () => {};

  BitIntel.adjMatrix.importBinary = () => {};
  BitIntel.inference.import = () => {};
  console.error = () => {};

  try {
    const persistence = new PersistenceManager(agent);
    await persistence.importState(buildAffectiveBinaryState({
      curiosity: 0.91,
      boredom: Number.NaN,
    }));

    assert.equal(driveController.getDiagnostics().sequence, 0, "invalid metadata must not emit a snapshot event");
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "invalid metadata must not reach a legacy scalar setter");
    assert.equal(agent.curiosity, 0.2, "invalid header must not partially restore public curiosity");
    assert.equal(agent.emotions.curiosity, 0.2, "invalid header must preserve model curiosity");
    assert.equal(agent.boredom, 0.1, "invalid header must preserve public boredom");
    assert.equal(agent.emotions.boredom, 0.1, "invalid header must preserve model boredom");
  } finally {
    BitIntel.adjMatrix.importBinary = originalAdjImport;
    BitIntel.inference.import = originalInferenceImport;
    console.error = originalConsoleError;
    emotions.destroy();
  }
});

test("SyntaxFlywheel correction uses its typed policy and preserves the plain-object fallback", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const graphNodes = agent.graph.nodes;
  agent.graph.setNode = (id, node) => graphNodes.set(id, node);
  const flywheel = new SyntaxFlywheel(agent);
  const originalSemanticEntries = [...VFS.semanticIndex.entries()];
  const grammar = BitIntel.grammar;
  const originals = {
    tokenize: Sys.tokenize,
    isNaturalLanguageToken: Sys.isNaturalLanguageToken,
    yield: Sys.yield,
    extractConstructionFrame: grammar.extractConstructionFrame,
    extractDependencyTree: grammar.extractDependencyTree,
    getPOS: grammar.getPOS,
    getPOSTransitionScore: grammar.getPOSTransitionScore,
    predict: agent.episodicMemory?.sequenceMemory?.predict,
    learn: BitIntel.temporal?.learn,
    art: BitIntel.art,
    transformerLearn: BitIntel.transformer?.learn,
    buildCloudForNode: BitwiseSemanticCloud.buildCloudForNode,
    buildSentenceCloud: BitwiseSemanticCloud.buildSentenceCloud,
    realizeTokenStream: NaturalLanguageSynthesizer.realizeTokenStream,
  };

  const sequenceMemory = {
    predict: () => SDR.acquire(), // zero SDR => MLM similarity below correction threshold
  };
  const nsr = {
    learnDPO: () => {},
    getRelationVector: () => null,
    learnRule: () => {},
  };
  agent.reasoning = { logicEngine: { nsr } };
  agent.episodicMemory = { sequenceMemory };

  try {
    VFS.semanticIndex.clear();
    VFS.semanticIndex.set("/writer-fixture/syntax.txt", [{
      text: "quantum lattice captures semantic memory patterns reliably",
    }]);

    Sys.tokenize = () => ["quantum", "lattice", "captures", "semantic", "memory"];
    Sys.isNaturalLanguageToken = () => true;
    Sys.yield = async () => {};

    grammar.extractConstructionFrame = () => null;
    grammar.extractDependencyTree = () => null;
    grammar.getPOS = () => "NOUN";
    grammar.getPOSTransitionScore = () => 0;

    BitIntel.temporal.learn = () => {};
    BitIntel.art = null;
    if (BitIntel.transformer) BitIntel.transformer.learn = () => {};

    BitwiseSemanticCloud.buildCloudForNode = () => ({ superposedSDR: null, layers: [] });
    BitwiseSemanticCloud.buildSentenceCloud = () => null;
    NaturalLanguageSynthesizer.realizeTokenStream = () => "Quantum lattice captures semantic memory.";

    const fallbackTraceStart = agent.__affectiveDriveWriteTrace.length;
    await flywheel.runSyntaxFlywheelCycle();

    assert.equal(flywheel.reconstructionAttempts, 1);
    assert.ok(flywheel.correctedErrors > 0, "zero sequence predictions should produce MLM corrections");
    assert.ok(Math.abs(agent.curiosity - 0.45) < 1e-12);
    assert.deepEqual(
      agent.__affectiveDriveWriteTrace.slice(fallbackTraceStart).map(({ field, previousValue, nextValue }) => ({
        field,
        previousValue,
        nextValue,
      })),
      [{ field: "curiosity", previousValue: 0.4, nextValue: 0.45 }],
      "controller-free flywheel doubles should retain the original +0.05 fallback write",
    );

    // Re-run the same real correction path with the operational controller
    // installed. The time guard is reset explicitly so the second invocation
    // tests the same writer family rather than the three-second scheduler.
    const driveController = installOperationalDriveController(agent);
    flywheel._lastCycleTime = 0;
    await flywheel.runSyntaxFlywheelCycle();

    assert.equal(flywheel.reconstructionAttempts, 2);
    assert.ok(Math.abs(agent.curiosity - 0.5) < 1e-12);
    assert.equal(emotions.curiosity, 0.4, "SyntaxFlywheel correction must not mutate model curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, 0.25);
    assert.equal(emotions.boredom, 0.25);
    assert.equal(emotions.state.b[4], boredomMask(0.25), "somatic boredom projection must remain affective-only");

    const diagnostics = driveController.getDiagnostics();
    assert.equal(diagnostics.recentEvents.length, 1, "the second correction should create exactly one explicit event");
    assert.deepEqual(
      diagnostics.recentEvents.map(({ reason, source, operation, requestedValue, before, after }) => ({
        reason, source, operation, requestedValue, before, after,
      })),
      [{
        reason: "SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE",
        source: "SyntaxFlywheel.runSyntaxFlywheelCycle",
        operation: "delta",
        requestedValue: 0.05,
        before: 0.45,
        after: 0.5,
      }],
    );
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
    assert.equal(
      agent.__affectiveDriveWriteTrace.length,
      fallbackTraceStart + 1,
      "controller-backed correction must not fall through to a legacy direct write",
    );

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "syntax correction candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.5);
    SDR.release(selected[0].sdr);
  } finally {
    for (const node of graphNodes.values()) {
      if (node?.sdr) SDR.release(node.sdr);
    }
    graphNodes.clear();
    VFS.semanticIndex.clear();
    for (const [path, chunks] of originalSemanticEntries) VFS.semanticIndex.set(path, chunks);

    Sys.tokenize = originals.tokenize;
    Sys.isNaturalLanguageToken = originals.isNaturalLanguageToken;
    Sys.yield = originals.yield;
    grammar.extractConstructionFrame = originals.extractConstructionFrame;
    grammar.extractDependencyTree = originals.extractDependencyTree;
    grammar.getPOS = originals.getPOS;
    grammar.getPOSTransitionScore = originals.getPOSTransitionScore;
    if (BitIntel.temporal && originals.learn) BitIntel.temporal.learn = originals.learn;
    BitIntel.art = originals.art;
    if (BitIntel.transformer && originals.transformerLearn) {
      BitIntel.transformer.learn = originals.transformerLearn;
    }
    BitwiseSemanticCloud.buildCloudForNode = originals.buildCloudForNode;
    BitwiseSemanticCloud.buildSentenceCloud = originals.buildSentenceCloud;
    NaturalLanguageSynthesizer.realizeTokenStream = originals.realizeTokenStream;

    flywheel.destroy();
    selector.destroy();
    emotions.destroy();
  }
});


test("AgentCore boot hydrates __APP_META__ into public scalars independently of emotional-model state", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.2, boredom: 0.1 });
  const driveController = installOperationalDriveController(agent);
  const original = {
    dbInit: DB.init,
    dbLoad: DB.load,
    vfsInit: VFS.init,
    toolForgeInit: ToolForge.init,
    dataIngestorInit: DataIngestor.init,
    quineExtractMemory: QuineEngine.extractMemory,
    compassionSeed: CompassionEngine.seedCompassion,
    semanticLoadAll: SemanticDataLoader.prototype.loadAll,
    workerInit: CognitionWorkerBridge.prototype.initComputeBridge,
    workerStart: CognitionWorkerBridge.prototype.start,
    bitIntelTrackConcept: BitIntel.trackConcept,
    bitIntelRebuildLSH: BitIntel.rebuildLSH,
  };
  const expectedMeta = {
    id: "__APP_META__",
    curiosity: 0.76,
    boredom: 0.64,
    generation: 7,
    mutations: 3,
    fitness: 0.9,
    coherence: 0.82,
    preservation: 0.1,
    entropy: 0.42,
    shifts: 0.05,
  };

  Object.assign(agent, {
    _booted: false,
    _bootingPromise: null,
    _destroyed: false,
    _metabolicPaused: false,
    graph: {
      nodes: new Map(),
      dirtySet: new Set(),
      persistenceDirtySet: new Set(),
      clearNodes() { this.nodes.clear(); },
      setNode(id, node) { this.nodes.set(id, node); },
      cleanupPollution() { return 0; },
      async rebuildLSH() {},
    },
    metaprocess: {
      metrics: { novelty: 0.2, surprise: 0.1, coherence: 0.82 },
      async init() {},
    },
    livingMemoir: null,
    hierarchicalPlanner: null,
    episodicMemory: null,
    scheduler: null,
    governor: null,
    cognition: null,
    flywheelEngine: null,
  });

  DB.init = async () => true;
  DB.load = async () => [
    { id: "fixture-node", lbl: "fixture concept", oIds: [], oNames: [], oRels: [] },
    expectedMeta,
  ];
  VFS.init = async () => {};
  ToolForge.init = () => {};
  DataIngestor.init = () => {};
  QuineEngine.extractMemory = async () => null;
  CompassionEngine.seedCompassion = () => {};
  SemanticDataLoader.prototype.loadAll = async () => {};
  CognitionWorkerBridge.prototype.initComputeBridge = () => {};
  CognitionWorkerBridge.prototype.start = () => {};
  BitIntel.trackConcept = () => {};
  BitIntel.rebuildLSH = () => {};

  try {
    await AgentCore.prototype.boot.call(agent);

    const restoreEvents = driveController.getDiagnostics().recentEvents;
    assert.equal(restoreEvents.length, 2, "database meta hydration must source-own each operational drive restore");
    assert.deepEqual(
      restoreEvents.map(({ drive, source, reason, operation, requestedValue, before, after }) => ({
        drive, source, reason, operation, requestedValue, before, after,
      })),
      [
        {
          drive: "curiosity",
          source: "AgentCore.boot.database-meta.curiosity",
          reason: "AGENTCORE_DATABASE_META_CURIOSITY_RESTORE",
          operation: "set",
          requestedValue: expectedMeta.curiosity,
          before: 0.2,
          after: expectedMeta.curiosity,
        },
        {
          drive: "boredom",
          source: "AgentCore.boot.database-meta.boredom",
          reason: "AGENTCORE_DATABASE_META_BOREDOM_RESTORE",
          operation: "set",
          requestedValue: expectedMeta.boredom,
          before: 0.1,
          after: expectedMeta.boredom,
        },
      ],
    );
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "valid metadata restore must not use legacy setters");
    assert.equal(driveController.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(agent.curiosity, expectedMeta.curiosity);
    assert.equal(agent.boredom, expectedMeta.boredom);
    assert.equal(emotions.curiosity, 0.2, "boot metadata hydration must not implicitly hydrate model curiosity");
    assert.equal(emotions.boredom, 0.1, "boot metadata hydration must not implicitly hydrate model boredom");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 1);
    assert.equal(agent.generation, expectedMeta.generation);
    assert.equal(agent.mutations, expectedMeta.mutations);
    assert.equal(agent.graph.nodes.has("fixture-node"), true);
    assert.equal(agent.state, "ONLINE");
    assert.equal(agent._booted, true);

    // Reboot the same isolated fixture with an invalid truthy curiosity value
    // and a valid boredom value. Preserve the legacy per-field semantics:
    // the invalid field is rejected without blocking the other field.
    agent._sysLogUnsub?.();
    agent.workerBridge?.destroy?.();
    agent.curiosity = 0.33;
    agent.boredom = 0.44;
    const beforeInvalidRestore = driveController.getDiagnostics();
    const beforeEventSequence = beforeInvalidRestore.sequence;

    DB.load = async () => [
      { id: "fixture-node", lbl: "fixture concept", oIds: [], oNames: [], oRels: [] },
      {
        ...expectedMeta,
        curiosity: 1.2,
        boredom: 0.91,
      },
    ];
    agent._booted = false;
    agent._bootingPromise = null;
    await AgentCore.prototype.boot.call(agent);

    assert.equal(agent.curiosity, 0.33, "invalid curiosity must be rejected independently");
    assert.equal(agent.boredom, 0.91, "valid boredom restore must proceed despite invalid curiosity");
    assert.equal(emotions.curiosity, 0.2, "invalid startup restore must not mutate model curiosity");
    assert.equal(emotions.boredom, 0.1, "valid startup restore must not mutate model boredom");

    const perFieldEvents = driveController.getDiagnostics().recentEvents
      .filter(event => event.sequence > beforeEventSequence);
    assert.deepEqual(
      perFieldEvents.map(({ drive, source, reason, operation, requestedValue, before, after, status }) => ({
        drive, source, reason, operation, requestedValue, before, after, status,
      })),
      [
        {
          drive: "curiosity",
          source: "LEGACY_COMPATIBILITY_SETTER",
          reason: "LEGACY_DIRECT_ASSIGNMENT",
          operation: "set",
          requestedValue: 1.2,
          before: 0.33,
          after: 0.33,
          status: "rejected",
        },
        {
          drive: "boredom",
          source: "AgentCore.boot.database-meta.boredom",
          reason: "AGENTCORE_DATABASE_META_BOREDOM_RESTORE",
          operation: "set",
          requestedValue: 0.91,
          before: 0.44,
          after: 0.91,
          status: "accepted",
        },
      ],
      "one invalid metadata field must not block source-owned restoration of its valid sibling",
    );
  } finally {
    if (typeof agent._sysLogUnsub === "function") agent._sysLogUnsub();
    agent.workerBridge?.destroy?.();
    DB.init = original.dbInit;
    DB.load = original.dbLoad;
    VFS.init = original.vfsInit;
    ToolForge.init = original.toolForgeInit;
    DataIngestor.init = original.dataIngestorInit;
    QuineEngine.extractMemory = original.quineExtractMemory;
    CompassionEngine.seedCompassion = original.compassionSeed;
    SemanticDataLoader.prototype.loadAll = original.semanticLoadAll;
    CognitionWorkerBridge.prototype.initComputeBridge = original.workerInit;
    CognitionWorkerBridge.prototype.start = original.workerStart;
    BitIntel.trackConcept = original.bitIntelTrackConcept;
    BitIntel.rebuildLSH = original.bitIntelRebuildLSH;
    emotions.destroy();
  }
});


test("CognitionManager deep-sleep recovery clears public boredom without rewriting model boredom", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.42, boredom: 0.9 });
  const selector = new AutonomousThoughtSelector(agent);
  const cognition = makeCognitionManager(agent);
  const originalForget = BitIntel.adjMatrix.forget;
  const originalHandleError = ErrorHandler.handleError;

  // Force the heavy consolidation path, then make its first maintenance action fail.
  // The actual sleep method must still execute its finally-based metabolic restoration.
  agent.graph.dirtySet.add("fixture-dirty-node");
  cognition.lastDeepConsolidationTime = Date.now() - 120_000;
  cognition._computeConflictFloor = () => 0;
  cognition._collectConflictState = () => ({ unresolvedCount: 0 });
  BitIntel.adjMatrix.forget = () => {
    throw new Error("intentional deep-sleep fixture interruption");
  };
  ErrorHandler.handleError = () => {};

  try {
    await cognition.sleep();

    assert.equal(agent.boredom, 0);
    assert.equal(emotions.boredom, 0.9, "deep-sleep resets public boredom, not model boredom");
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 511);
    assert.equal(agent.curiosity, 0.42);
    assert.equal(agent.energy, 1);
    assert.equal(agent.state, "ONLINE");
    assert.equal(cognition._isSleeping, false);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "deep sleep recovery candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.42);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.adjMatrix.forget = originalForget;
    ErrorHandler.handleError = originalHandleError;
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager logical-gap admission does not mutate operational or affective curiosity", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const cognition = makeCognitionManager(agent);
  const originalNominalCheck = NaturalLanguageSynthesizer._isValidNominalConcept;
  const node = {
    id: "gap-node",
    lbl: "photosynthesis",
    act: 0.9,
    blf: 0.4,
    oIds: [],
    flags: 0,
  };
  const admitted = [];
  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    addGoal(description, priority, metadata) {
      admitted.push({ description, priority, metadata });
      this.goals.push({ desc: description });
      return Promise.resolve("accepted-goal-id");
    },
    enqueueTask() {},
  };
  agent.graph.nodes.set(node.id, node);
  agent.graph.activeNodeSet = new Set([node.id]);
  agent.metaprocess.goalManager = goalManager;
  cognition._getCuriosityGapContextSimilarity = () => 0.9;
  NaturalLanguageSynthesizer._isValidNominalConcept = () => true;

  try {
    cognition._identifyLogicalGaps();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(admitted.length, 1);
    assert.equal(admitted[0].metadata.drive, "internal_curiosity_gap");
    assert.equal(admitted[0].metadata.commitment, "OPEN_MINDED");
    assert.ok(admitted[0].description.includes("photosynthesis"));
    assert.equal(agent.curiosity, 0.4);
    assert.equal(emotions.curiosity, 0.4, "goal admission must not mutate affective-model curiosity");
    assert.equal(agent.curiosity, emotions.curiosity, "gap admission must not create operational/model divergence");
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "gap admission must not write either public drive");
    assert.equal(agent.boredom, 0.25);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "curiosity-gap admission candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.4);
    SDR.release(selected[0].sdr);

    // Re-run with an equivalent frontier whose goal admission is rejected.
    const rejected = makeAgent({ curiosity: 0.4, boredom: 0.25 });
    const rejectedSelector = new AutonomousThoughtSelector(rejected.agent);
    const rejectedCognition = makeCognitionManager(rejected.agent);
    const rejectedNode = { ...node, id: "rejected-gap-node" };
    rejected.agent.graph.nodes.set(rejectedNode.id, rejectedNode);
    rejected.agent.graph.activeNodeSet = new Set([rejectedNode.id]);
    rejected.agent.metaprocess.goalManager = {
      goals: [],
      getCurrentGoal: () => null,
      addGoal: () => Promise.resolve(null),
    };
    rejectedCognition._getCuriosityGapContextSimilarity = () => 0.9;
    rejectedCognition._identifyLogicalGaps();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(rejected.agent.curiosity, 0.4);
    assert.equal(rejected.agent.curiosity, rejected.emotions.curiosity);
    const rejectedSelected = rejectedSelector.evaluateCandidateInquiries(
      [{ seed: "rejected curiosity-gap candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(rejectedSelected[0].curiosityDrive, 0.4);
    SDR.release(rejectedSelected[0].sdr);

    rejectedSelector.destroy();
    rejected.emotions.destroy();
  } finally {
    NaturalLanguageSynthesizer._isValidNominalConcept = originalNominalCheck;
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager accepted and rejected logical-gap admissions emit no operational-drive pulse", async () => {
  const acceptedFixture = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const acceptedController = installOperationalDriveController(acceptedFixture.agent);
  const acceptedDriveEventCountBeforeAdmission = acceptedController.getDiagnostics().recentEvents.length;
  const acceptedSelector = new AutonomousThoughtSelector(acceptedFixture.agent);
  const acceptedCognition = makeCognitionManager(acceptedFixture.agent);
  const originalNominalCheck = NaturalLanguageSynthesizer._isValidNominalConcept;

  const acceptedNode = {
    id: "controller-gap-node",
    lbl: "photosynthesis",
    act: 0.9,
    blf: 0.4,
    oIds: [],
    flags: 0,
  };
  const admitted = [];
  acceptedFixture.agent.graph.nodes.set(acceptedNode.id, acceptedNode);
  acceptedFixture.agent.graph.activeNodeSet = new Set([acceptedNode.id]);
  acceptedFixture.agent.metaprocess.goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    addGoal(description, priority, metadata) {
      admitted.push({ description, priority, metadata });
      return Promise.resolve("accepted-controller-goal-id");
    },
    enqueueTask() {},
  };
  acceptedCognition._getCuriosityGapContextSimilarity = () => 0.9;
  NaturalLanguageSynthesizer._isValidNominalConcept = () => true;

  let rejectedFixture;
  let rejectedSelector;
  try {
    acceptedCognition._identifyLogicalGaps();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(admitted.length, 1);
    assert.equal(admitted[0].metadata.drive, "internal_curiosity_gap");
    assert.equal(admitted[0].metadata.commitment, "OPEN_MINDED");
    assert.ok(admitted[0].description.includes("photosynthesis"));
    assert.equal(acceptedFixture.agent.curiosity, 0.4);
    assert.equal(acceptedFixture.emotions.curiosity, 0.4, "goal admission must not mutate model curiosity");
    assert.equal(acceptedFixture.emotions.boredom, 0.25);
    assert.equal(acceptedFixture.agent.boredom, 0.25);
    assert.equal(acceptedFixture.agent.__affectiveDriveWriteTrace.length, 0, "source-owned pulse must not pass through legacy assignment setter");

    assert.equal(
      acceptedController.getDiagnostics().recentEvents.length,
      acceptedDriveEventCountBeforeAdmission,
      "admitting an internal gap goal is not evidence-backed progress and must not emit a drive event",
    );

    const selected = acceptedSelector.evaluateCandidateInquiries(
      [{ seed: "controller-backed curiosity-gap admission candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.4);
    SDR.release(selected[0].sdr);

    rejectedFixture = makeAgent({ curiosity: 0.4, boredom: 0.25 });
    const rejectedController = installOperationalDriveController(rejectedFixture.agent);
    rejectedSelector = new AutonomousThoughtSelector(rejectedFixture.agent);
    const rejectedCognition = makeCognitionManager(rejectedFixture.agent);
    const rejectedNode = { ...acceptedNode, id: "rejected-controller-gap-node" };
    rejectedFixture.agent.graph.nodes.set(rejectedNode.id, rejectedNode);
    rejectedFixture.agent.graph.activeNodeSet = new Set([rejectedNode.id]);
    rejectedFixture.agent.metaprocess.goalManager = {
      goals: [],
      getCurrentGoal: () => null,
      addGoal: () => Promise.reject(new Error("deterministic goal admission rejection")),
    };
    rejectedCognition._getCuriosityGapContextSimilarity = () => 0.9;

    rejectedCognition._identifyLogicalGaps();
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(rejectedFixture.agent.curiosity, 0.4, "rejected admission must not pulse operational curiosity");
    assert.equal(rejectedFixture.emotions.curiosity, 0.4);
    assert.equal(rejectedFixture.agent.boredom, 0.25);
    assert.equal(rejectedController.getDiagnostics().recentEvents.length, 0, "rejected admission must emit no drive policy event");
    assert.equal(rejectedFixture.agent.__affectiveDriveWriteTrace.length, 0);

    const rejectedSelected = rejectedSelector.evaluateCandidateInquiries(
      [{ seed: "rejected controller-backed curiosity-gap candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(rejectedSelected[0].curiosityDrive, 0.4);
    SDR.release(rejectedSelected[0].sdr);
  } finally {
    NaturalLanguageSynthesizer._isValidNominalConcept = originalNominalCheck;
    acceptedSelector.destroy();
    acceptedFixture.emotions.destroy();
    if (rejectedSelector) rejectedSelector.destroy();
    if (rejectedFixture) rejectedFixture.emotions.destroy();
  }
});


test("CognitionManager hypothesis transitivity writer applies a source-owned public curiosity pulse", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };

  const n1 = { id: "n1", lbl: "photosynthesis", blf: 0.8, oIds: ["pivot"], sdr: SDR.simHash("photosynthesis") };
  const n2 = { id: "n2", lbl: "chlorophyll", blf: 0.8, oIds: [], sdr: SDR.simHash("chlorophyll") };
  const pivot = { id: "pivot", lbl: "plant biology", blf: 0.8, oIds: ["n1", "n2"], sdr: SDR.simHash("plant biology") };
  n1.sdr.hybridSimilarity = () => 0.1; // deterministic fallback to the only candidate
  n1.sdr.tversky = () => 0;
  n1.sdr.blendMut = () => {};

  agent.graph.nodes.set(n1.id, n1);
  agent.graph.nodes.set(n2.id, n2);
  agent.graph.nodes.set(pivot.id, pivot);
  agent.graph.activeNodeSet = new Set([n1.id]);
  agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
  agent.shifts = 0;
  const logic = {
    deduce: () => "Cannot deduce",
    addPremise: () => {},
  };
  agent.reasoning = { logicEngine: logic };
  const cognition = makeCognitionManager(agent);

  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => {
    output.fill(0);
    output[0] = 0xffffffff;
    output[1] = 0xffffffff;
    output[2] = 0xffffffff; // 96/256 = 0.375 transitivity density
  };
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  try {
    cognition._generateHypothesis();

    const events = driveController.getDiagnostics().recentEvents;
    assert.equal(events.length, 1, "transitivity success must emit exactly one policy event");
    assert.deepEqual(
      {
        reason: events[0].reason,
        source: events[0].source,
        operation: events[0].operation,
        requestedValue: events[0].requestedValue,
        before: events[0].before,
        after: events[0].after,
      },
      {
        reason: "COGNITIONMANAGER_HYPOTHESIS_TRANSITIVITY_PULSE",
        source: "CognitionManager.generateHypothesis.transitivity-discovered",
        operation: "delta",
        requestedValue: 0.15,
        before: 0.4,
        after: 0.55,
      },
    );
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "controller-backed pulse must not use legacy setter");
    assert.ok(Math.abs(agent.curiosity - 0.55) < 1e-12);
    assert.equal(emotions.curiosity, 0.4, "transitivity pulse changes only public curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, 0.25);
    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "hypothesis transitivity candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.ok(Math.abs(selected[0].curiosityDrive - 0.55) < 1e-12);
    SDR.release(selected[0].sdr);
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
    for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
    selector.destroy();
    emotions.destroy();
  }
});

test("CognitionManager proven-hypothesis no-interplay branch preserves the controller-free curiosity fallback", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };

  const n1 = { id: "n1", lbl: "photosynthesis", blf: 0.8, oIds: ["pivot"], sdr: SDR.simHash("photosynthesis") };
  const n2 = { id: "n2", lbl: "chlorophyll", blf: 0.8, oIds: [], sdr: SDR.simHash("chlorophyll") };
  const pivot = { id: "pivot", lbl: "plant biology", blf: 0.8, oIds: ["n1", "n2"], sdr: SDR.simHash("plant biology") };
  n1.sdr.hybridSimilarity = () => 0.1;
  n1.sdr.tversky = () => 0;

  agent.graph.nodes.set(n1.id, n1);
  agent.graph.nodes.set(n2.id, n2);
  agent.graph.nodes.set(pivot.id, pivot);
  agent.graph.activeNodeSet = new Set([n1.id]);
  agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
  agent.shifts = 0;
  let premiseCount = 0;
  agent.reasoning = {
    logicEngine: {
      deduce: () => "A proof was derived with certainty from the supplied premises.",
      addPremise: () => { premiseCount += 1; },
    },
  };
  const cognition = makeCognitionManager(agent);

  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => output.fill(0);
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  try {
    cognition._generateHypothesis();

    assert.equal(premiseCount, 1);
    assert.equal(agent.shifts, 1);
    assert.ok(Math.abs(agent.curiosity - 0.5) < 1e-12);
    assert.equal(emotions.curiosity, 0.4, "proven-hypothesis pulse changes only public curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, 0.25);
    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "proven hypothesis candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.5);
    SDR.release(selected[0].sdr);
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
    for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager proven-hypothesis no-interplay branch emits one source-owned curiosity pulse", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };

  const n1 = { id: "n1", lbl: "photosynthesis", blf: 0.8, oIds: ["pivot"], sdr: SDR.simHash("photosynthesis") };
  const n2 = { id: "n2", lbl: "chlorophyll", blf: 0.8, oIds: [], sdr: SDR.simHash("chlorophyll") };
  const pivot = { id: "pivot", lbl: "plant biology", blf: 0.8, oIds: ["n1", "n2"], sdr: SDR.simHash("plant biology") };
  n1.sdr.hybridSimilarity = () => 0.1;
  n1.sdr.tversky = () => 0;

  agent.graph.nodes.set(n1.id, n1);
  agent.graph.nodes.set(n2.id, n2);
  agent.graph.nodes.set(pivot.id, pivot);
  agent.graph.activeNodeSet = new Set([n1.id]);
  agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
  agent.shifts = 0;
  let premiseCount = 0;
  agent.reasoning = {
    logicEngine: {
      deduce: () => "A proof was derived with certainty from the supplied premises.",
      addPremise: () => { premiseCount += 1; },
    },
  };
  const cognition = makeCognitionManager(agent);

  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => output.fill(0);
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  try {
    cognition._generateHypothesis();

    assert.equal(premiseCount, 1);
    assert.equal(agent.shifts, 1);
    assert.equal(agent.curiosity, 0.5);
    assert.equal(emotions.curiosity, 0.4, "no-interplay pulse must not mutate model curiosity");
    assert.equal(emotions.boredom, 0.25, "no-interplay pulse must not mutate model boredom");
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "source-owned pulse must not use legacy setter");

    const events = driveController.getDiagnostics().recentEvents;
    assert.equal(events.length, 1, "proven no-interplay branch must emit exactly one pulse");
    assert.deepEqual(
      {
        reason: events[0].reason,
        source: events[0].source,
        operation: events[0].operation,
        requestedValue: events[0].requestedValue,
        before: events[0].before,
        after: events[0].after,
      },
      {
        reason: "COGNITIONMANAGER_HYPOTHESIS_PROVEN_NO_INTERPLAY_PULSE",
        source: "CognitionManager.generateHypothesis.proven-no-interplay",
        operation: "delta",
        requestedValue: 0.1,
        before: 0.4,
        after: 0.5,
      },
    );

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "controller-backed proven no-interplay hypothesis candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.5);
    SDR.release(selected[0].sdr);
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
    for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
    selector.destroy();
    emotions.destroy();
  }
});


async function runSelectedMetaReasoningTask(agent, selectedTaskType) {
  const cognition = makeCognitionManager(agent);
  const original = {
    emotionUpdate: agent.emotions.update,
    schedule: VM.schedule,
    randomNext: RNG.next,
    attentionAdjust: BitIntel.attention.adjustWindowSize,
  };
  let scheduled = null;

  cognition._isExecutingTask = false;
  cognition._lastTaskExecutionTime = Number.NEGATIVE_INFINITY;
  cognition._lastGapScanTime = Number.POSITIVE_INFINITY;
  cognition._lastPlasticityTime = Number.POSITIVE_INFINITY;
  cognition._collectConflictState = () => ({ unresolvedCount: 0 });
  cognition._computeConflictFloor = () => 0;
  cognition._completeCognitiveTask = () => {};
  cognition.metrics = { taskPerformance: new Map(), taskHistory: [], history: [] };
  cognition.rl = {
    evaluatePolicy: (_state, tasks) => {
      assert.ok(tasks.some((task) => task.type === selectedTaskType));
      return selectedTaskType;
    },
  };

  agent.metaprocess.metrics = { novelty: 0.2, surprise: 0.1, coherence: 0.8 };
  agent.emotions.update = () => ({
    curiosity: agent.curiosity,
    boredom: agent.boredom,
    energy: agent.energy,
  });
  VM.schedule = (callback) => {
    scheduled = Promise.resolve().then(callback);
    return scheduled;
  };
  RNG.next = () => 1;
  BitIntel.attention.adjustWindowSize = () => {};

  try {
    cognition.metaReasoning();
    assert.ok(scheduled, selectedTaskType + ": metaReasoning must schedule its selected task");
    await scheduled;
    return cognition;
  } finally {
    agent.emotions.update = original.emotionUpdate;
    VM.schedule = original.schedule;
    RNG.next = original.randomNext;
    BitIntel.attention.adjustWindowSize = original.attentionAdjust;
  }
}

test("CognitionManager LEARN_SYNTAX applies public-only curiosity and boredom satiation writes", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.7, boredom: 0.8 });
  const selector = new AutonomousThoughtSelector(agent);
  agent.syntaxFlywheel = {
    successfulReconstructions: 4,
    async runSyntaxFlywheelCycle() {
      this.successfulReconstructions += 1;
    },
  };

  try {
    await runSelectedMetaReasoningTask(agent, "LEARN_SYNTAX");

    assert.ok(Math.abs(agent.curiosity - 0.55) < 1e-12);
    assert.ok(Math.abs(agent.boredom - 0.4) < 1e-12);
    assert.equal(emotions.curiosity, 0.7, "LEARN_SYNTAX must not mutate model curiosity");
    assert.equal(emotions.boredom, 0.8, "LEARN_SYNTAX must not mutate model boredom");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 255);
    assert.equal(agent.state, "ONLINE");

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "successful syntax task candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.ok(Math.abs(selected[0].curiosityDrive - 0.55) < 1e-12);
    SDR.release(selected[0].sdr);
  } finally {
    selector.destroy();
    emotions.destroy();
  }
});

test("CognitionManager EXPLORE_AUTONOMIC applies its public-only pre-pulse before autonomic callback", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.5, boredom: 0.8 });
  const selector = new AutonomousThoughtSelector(agent);
  let autonomicSnapshot = null;
  agent._autonomic = async () => {
    autonomicSnapshot = {
      curiosity: agent.curiosity,
      boredom: agent.boredom,
    };
  };

  try {
    await runSelectedMetaReasoningTask(agent, "EXPLORE_AUTONOMIC");

    assert.deepEqual(autonomicSnapshot, { curiosity: 0.8, boredom: 0.4 });
    assert.equal(agent.curiosity, 0.8);
    assert.equal(agent.boredom, 0.4);
    assert.equal(emotions.curiosity, 0.5, "EXPLORE_AUTONOMIC must not mutate model curiosity");
    assert.equal(emotions.boredom, 0.8, "EXPLORE_AUTONOMIC must not mutate model boredom");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.notEqual(agent.boredom, emotions.boredom);
    assert.equal(emotions.state.b[4], 255);
    assert.equal(agent.state, "ONLINE");

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "explore autonomic candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.8);
    SDR.release(selected[0].sdr);
  } finally {
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager ponder latent-resonance bridge decays public curiosity only", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.8, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    batchPush: BitIntel.batcher.push,
    cmsQueryHashes: BitIntel.cms.queryHashes,
    attentionResonance: BitIntel.attention.resonance,
    adaptiveDecay: Sys.adaptiveDecayEWA,
    yield: Sys.yield,
    randomNext: RNG.next,
    vmStress: VM.stress,
    vmLastFrameTime: VM.lastFrameTime,
  };

  const nodes = new Map();
  for (let index = 0; index < 4; index += 1) {
    const id = "ponder-node-" + index;
    nodes.set(id, {
      id,
      lbl: ["photosynthesis", "chlorophyll", "stomata", "thylakoid"][index],
      sdr: SDR.simHash("ponder concept " + index),
      act: 0.5,
      blf: 0.8,
      oIds: [],
      flags: 0,
      cmsH1: index + 1,
      cmsH2: index + 101,
      ft: 100,
      fp: 100,
    });
  }

  agent.graph = {
    nodes,
    nodeIds: Array.from(nodes.keys()),
    activeNodeSet: new Set(nodes.keys()),
    hasNeighbor: () => true,
    removeNode: () => {},
  };
  agent.ctxSDR = null; // skip inference paths; reach the bounded latent-resonance branch
  agent.ctxWindow = [];
  agent.coherence = 0.8;
  agent.shifts = 0;
  agent.trackSequence = () => {};
  agent._extractInferenceRules = () => {};
  const cognition = makeCognitionManager(agent);
  cognition._ponderChunkCount = 1; // finish this single chunk without scheduling a continuation
  cognition._isPondering = false;
  cognition._ponderIterator = null;

  let rngCall = 0;
  BitIntel.batcher.push = (callback) => callback();
  BitIntel.cms.queryHashes = () => 0;
  BitIntel.attention.resonance = () => 0;
  Sys.adaptiveDecayEWA = (value) => value;
  Sys.yield = async () => {};
  RNG.next = () => {
    const phase = rngCall++ % 3;
    return phase === 2 ? 1 : 0;
  };
  VM.stress = 0.9;
  VM.lastFrameTime = performance.now() - 14;

  try {
    await cognition.ponder();

    assert.ok(Math.abs(agent.curiosity - 0.78) < 1e-12);
    assert.equal(emotions.curiosity, 0.8, "ponder decay must not mutate model curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, 0.25);
    assert.equal(agent.state, "ONLINE");
    assert.equal(cognition._isPondering, false);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "ponder latent bridge candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.ok(Math.abs(selected[0].curiosityDrive - 0.78) < 1e-12);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.batcher.push = original.batchPush;
    BitIntel.cms.queryHashes = original.cmsQueryHashes;
    BitIntel.attention.resonance = original.attentionResonance;
    Sys.adaptiveDecayEWA = original.adaptiveDecay;
    Sys.yield = original.yield;
    RNG.next = original.randomNext;
    VM.stress = original.vmStress;
    VM.lastFrameTime = original.vmLastFrameTime;
    for (const node of nodes.values()) SDR.release(node.sdr);
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager ponder latent-resonance probe records a source-owned curiosity decay", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.8, boredom: 0.25 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    batchPush: BitIntel.batcher.push,
    cmsQueryHashes: BitIntel.cms.queryHashes,
    attentionResonance: BitIntel.attention.resonance,
    adaptiveDecay: Sys.adaptiveDecayEWA,
    yield: Sys.yield,
    randomNext: RNG.next,
    vmStress: VM.stress,
    vmLastFrameTime: VM.lastFrameTime,
  };

  const nodes = new Map();
  for (let index = 0; index < 4; index += 1) {
    const id = "ponder-node-" + index;
    nodes.set(id, {
      id,
      lbl: ["photosynthesis", "chlorophyll", "stomata", "thylakoid"][index],
      sdr: SDR.simHash("ponder concept " + index),
      act: 0.5,
      blf: 0.8,
      oIds: [],
      flags: 0,
      cmsH1: index + 1,
      cmsH2: index + 101,
      ft: 100,
      fp: 100,
    });
  }

  agent.graph = {
    nodes,
    nodeIds: Array.from(nodes.keys()),
    activeNodeSet: new Set(nodes.keys()),
    hasNeighbor: () => true,
    removeNode: () => {},
  };
  agent.ctxSDR = null; // skip inference paths; reach the bounded latent-resonance branch
  agent.ctxWindow = [];
  agent.coherence = 0.8;
  agent.shifts = 0;
  agent.trackSequence = () => {};
  agent._extractInferenceRules = () => {};
  const cognition = makeCognitionManager(agent);
  cognition._ponderChunkCount = 1; // finish this single chunk without scheduling a continuation
  cognition._isPondering = false;
  cognition._ponderIterator = null;

  let rngCall = 0;
  BitIntel.batcher.push = (callback) => callback();
  BitIntel.cms.queryHashes = () => 0;
  BitIntel.attention.resonance = () => 0;
  Sys.adaptiveDecayEWA = (value) => value;
  Sys.yield = async () => {};
  RNG.next = () => {
    const phase = rngCall++ % 3;
    return phase === 2 ? 1 : 0;
  };
  VM.stress = 0.9;
  VM.lastFrameTime = performance.now() - 14;

  try {
    await cognition.ponder();

    const driveEvents = driveController.getDiagnostics().recentEvents;
    assert.equal(driveEvents.length, 1, "candidate-pool probe must produce exactly one curiosity-decay event");
    assert.deepEqual(
      {
        reason: driveEvents[0].reason,
        source: driveEvents[0].source,
        operation: driveEvents[0].operation,
        requestedValue: driveEvents[0].requestedValue,
        before: driveEvents[0].before,
        after: driveEvents[0].after,
      },
      {
        reason: "COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY",
        source: "CognitionManager.ponder.latent-resonance-probe",
        operation: "delta",
        requestedValue: -0.02,
        before: 0.8,
        after: 0.78,
      },
    );
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "controller-backed decay must not use legacy setter");
    assert.ok(Math.abs(agent.curiosity - 0.78) < 1e-12);
    assert.equal(emotions.curiosity, 0.8, "ponder decay must not mutate model curiosity");
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, 0.25);
    assert.equal(agent.state, "ONLINE");
    assert.equal(cognition._isPondering, false);

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "ponder latent bridge candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.ok(Math.abs(selected[0].curiosityDrive - 0.78) < 1e-12);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.batcher.push = original.batchPush;
    BitIntel.cms.queryHashes = original.cmsQueryHashes;
    BitIntel.attention.resonance = original.attentionResonance;
    Sys.adaptiveDecayEWA = original.adaptiveDecay;
    Sys.yield = original.yield;
    RNG.next = original.randomNext;
    VM.stress = original.vmStress;
    VM.lastFrameTime = original.vmLastFrameTime;
    for (const node of nodes.values()) SDR.release(node.sdr);
    selector.destroy();
    emotions.destroy();
  }
});


test("CognitionManager async hypothesis proposal distinguishes consensus, no-consensus and rejection", async () => {
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    deductor: BitIntel.deductor,
    dmn: BitIntel.dmn,
    sdm: BitIntel.sdm,
    appendScratchpad: ThoughtLogger.appendScratchpad,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };

  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  BitIntel.deductor = null;
  BitIntel.dmn = null;
  BitIntel.sdm = null;
  ThoughtLogger.appendScratchpad = async () => {};
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => output.fill(0);
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  const scenarios = [
    {
      name: "consensus",
      proposal: async () => ({ consensusReached: true, confidence: 0.88, sdr: null }),
      expectedCuriosity: 0.5,
      expectedPremises: 1,
      expectedCommits: 1,
      expectedReleases: 0,
    },
    {
      name: "no-consensus",
      proposal: async () => ({ consensusReached: false, confidence: 0.31, sdr: null }),
      expectedCuriosity: 0.4,
      expectedPremises: 0,
      expectedCommits: 1,
      expectedReleases: 0,
    },
    {
      name: "rejected-proposal",
      proposal: async () => { throw new Error("deterministic peer-review transport rejection"); },
      expectedCuriosity: 0.45,
      expectedPremises: 1,
      expectedCommits: 0,
      expectedReleases: 1,
    },
  ];

  try {
    for (const scenario of scenarios) {
      const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
      const driveController = installOperationalDriveController(agent);
      const selector = new AutonomousThoughtSelector(agent);
      const n1 = {
        id: "n1",
        lbl: "photosynthesis",
        blf: 0.8,
        oIds: ["pivot"],
        sdr: SDR.simHash("photosynthesis"),
      };
      const n2 = {
        id: "n2",
        lbl: "chlorophyll",
        blf: 0.8,
        oIds: [],
        sdr: SDR.simHash("chlorophyll"),
      };
      const pivot = {
        id: "pivot",
        lbl: "plant biology",
        blf: 0.8,
        oIds: ["n1", "n2"],
        sdr: SDR.simHash("plant biology"),
      };
      n1.sdr.hybridSimilarity = () => 0.1;
      n1.sdr.tversky = () => 0;

      agent.graph.nodes.set(n1.id, n1);
      agent.graph.nodes.set(n2.id, n2);
      agent.graph.nodes.set(pivot.id, pivot);
      agent.graph.activeNodeSet = new Set([n1.id]);
      agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
      agent.shifts = 0;
      agent.workingMemory = null;
      agent.globalWorkspace = null;

      let premiseCount = 0;
      agent.reasoning = {
        logicEngine: {
          deduce: () => "A proof was derived with certainty from the supplied premises.",
          addPremise: () => { premiseCount += 1; },
        },
      };

      let commitCount = 0;
      let releaseCount = 0;
      const cognition = makeCognitionManager(agent);
      cognition.interplayEngine = {
        proposeThought: () => scenario.proposal(),
      };
      cognition.hypothesisProposalGate = {
        reserve: () => ({
          allowed: true,
          reservation: { key: scenario.name, token: 1, tracked: true },
        }),
        commit: () => { commitCount += 1; return true; },
        release: () => { releaseCount += 1; return true; },
      };

      try {
        cognition._generateHypothesis();
        await new Promise((resolve) => setImmediate(resolve));

        const expectedPolicy = scenario.name === "consensus"
          ? "COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_CONSENSUS_PULSE"
          : scenario.name === "rejected-proposal"
            ? "COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_REJECTION_FALLBACK_PULSE"
            : null;
        const expectedSource = scenario.name === "consensus"
          ? "CognitionManager.generateHypothesis.interplay-consensus"
          : scenario.name === "rejected-proposal"
            ? "CognitionManager.generateHypothesis.interplay-rejection-fallback"
            : null;
        const driveEvents = driveController.getDiagnostics().recentEvents;
        assert.equal(driveEvents.length, expectedPolicy ? 1 : 0, scenario.name + ": pulse event count");
        if (expectedPolicy) {
          assert.deepEqual(
            {
              reason: driveEvents[0].reason,
              source: driveEvents[0].source,
              operation: driveEvents[0].operation,
              requestedValue: driveEvents[0].requestedValue,
              before: driveEvents[0].before,
              after: driveEvents[0].after,
            },
            {
              reason: expectedPolicy,
              source: expectedSource,
              operation: "delta",
              requestedValue: scenario.name === "consensus" ? 0.1 : 0.05,
              before: 0.4,
              after: scenario.expectedCuriosity,
            },
            scenario.name + ": source-owned event",
          );
        }
        assert.equal(agent.__affectiveDriveWriteTrace.length, 0, scenario.name + ": no legacy scalar assignment");
        assert.equal(premiseCount, scenario.expectedPremises, scenario.name + ": premise count");
        assert.equal(agent.shifts, scenario.expectedPremises, scenario.name + ": shift count");
        assert.equal(commitCount, scenario.expectedCommits, scenario.name + ": proposal commit count");
        assert.equal(releaseCount, scenario.expectedReleases, scenario.name + ": proposal release count");
        assert.ok(
          Math.abs(agent.curiosity - scenario.expectedCuriosity) < 1e-12,
          scenario.name + ": curiosity value",
        );
        assert.equal(emotions.curiosity, 0.4, scenario.name + ": proposal path must not mutate model curiosity");
        assert.equal(emotions.boredom, 0.25, scenario.name + ": proposal path must not mutate model boredom");
        assert.equal(Math.abs(agent.curiosity - 0.4) < 1e-12, Math.abs(scenario.expectedCuriosity - 0.4) < 1e-12, scenario.name + ": public/model divergence must match whether a public pulse occurred");
        assert.equal(agent.boredom, 0.25);

        const selected = selector.evaluateCandidateInquiries(
          [{ seed: scenario.name + " async proposal selector candidate" }],
          { b: new Uint32Array(8) },
        );
        assert.ok(
          Math.abs(selected[0].curiosityDrive - scenario.expectedCuriosity) < 1e-12,
          scenario.name + ": selector must consume the asynchronous final drive value",
        );
        SDR.release(selected[0].sdr);
      } finally {
        for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
        selector.destroy();
        emotions.destroy();
      }
    }
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    BitIntel.deductor = original.deductor;
    BitIntel.dmn = original.dmn;
    BitIntel.sdm = original.sdm;
    ThoughtLogger.appendScratchpad = original.appendScratchpad;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
  }
});


test("CognitionManager analogy may pulse curiosity but an unproven hypothesis goal does not", () => {
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };
  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => output.fill(0);
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  const scenarios = [
    {
      name: "analogy",
      secondDeduction: "Photosynthesis is analogous to chlorophyll.",
      expectedCuriosity: 0.45,
      expectedGoals: 0,
    },
    {
      name: "unproven-hypothesis",
      secondDeduction: "Cannot deduce",
      expectedCuriosity: 0.4,
      expectedGoals: 1,
    },
  ];

  try {
    for (const scenario of scenarios) {
      const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
      const driveController = installOperationalDriveController(agent);
      const selector = new AutonomousThoughtSelector(agent);
      const n1 = {
        id: "n1",
        lbl: "photosynthesis",
        blf: 0.8,
        oIds: ["pivot"],
        sdr: SDR.simHash("photosynthesis"),
      };
      const n2 = {
        id: "n2",
        lbl: "chlorophyll",
        blf: 0.8,
        oIds: [],
        sdr: SDR.simHash("chlorophyll"),
      };
      const pivot = {
        id: "pivot",
        lbl: "plant biology",
        blf: 0.8,
        oIds: ["n1", "n2"],
        sdr: SDR.simHash("plant biology"),
      };
      n1.sdr.hybridSimilarity = () => 0.1;
      n1.sdr.tversky = () => 0;
      agent.graph.nodes.set(n1.id, n1);
      agent.graph.nodes.set(n2.id, n2);
      agent.graph.nodes.set(pivot.id, pivot);
      agent.graph.activeNodeSet = new Set([n1.id]);
      agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));

      let deductionCalls = 0;
      let empiricalGoals = 0;
      agent.reasoning = {
        logicEngine: {
          deduce: () => {
            deductionCalls += 1;
            return deductionCalls === 1 ? "Cannot deduce" : scenario.secondDeduction;
          },
          addPremise: () => {},
        },
      };
      agent.metaprocess.goalManager = {
        getCurrentGoal: () => null,
        addGoal: (description, priority, ...rest) => {
          assert.ok(description.startsWith("Empirically test hypothesis:"));
          assert.equal(priority, 0.65);
          empiricalGoals += 1;
          return "empirical-goal-id";
        },
      };
      agent.actionStream = {};

      try {
        makeCognitionManager(agent)._generateHypothesis();

        const expectedPolicy = scenario.name === "analogy"
          ? "COGNITIONMANAGER_HYPOTHESIS_ANALOGY_PULSE"
          : null;
        const driveEvents = driveController.getDiagnostics().recentEvents;
        assert.equal(driveEvents.length, expectedPolicy ? 1 : 0, scenario.name + ": pulse event count");
        if (expectedPolicy) {
          assert.deepEqual(
            {
              reason: driveEvents[0].reason,
              source: driveEvents[0].source,
              operation: driveEvents[0].operation,
              requestedValue: driveEvents[0].requestedValue,
              before: driveEvents[0].before,
              after: driveEvents[0].after,
            },
            {
              reason: "COGNITIONMANAGER_HYPOTHESIS_ANALOGY_PULSE",
              source: "CognitionManager.generateHypothesis.analogy",
              operation: "delta",
              requestedValue: 0.05,
              before: 0.4,
              after: 0.45,
            },
            scenario.name + ": source-owned event",
          );
        }
        assert.equal(agent.__affectiveDriveWriteTrace.length, 0, scenario.name + ": no legacy scalar assignment");
        assert.equal(deductionCalls, 2, scenario.name + ": expected initial proof and analogy probes");
        assert.equal(empiricalGoals, scenario.expectedGoals, scenario.name + ": empirical goal count");
        assert.ok(
          Math.abs(agent.curiosity - scenario.expectedCuriosity) < 1e-12,
          scenario.name + ": drive change",
        );
        assert.equal(emotions.curiosity, 0.4, scenario.name + ": analogy/hypothesis path must not mutate model curiosity");
        assert.equal(emotions.boredom, 0.25, scenario.name + ": analogy/hypothesis path must not mutate model boredom");
        assert.equal(Math.abs(agent.curiosity - 0.4) < 1e-12, Math.abs(scenario.expectedCuriosity - 0.4) < 1e-12, scenario.name + ": public/model divergence must match whether a public pulse occurred");
        assert.equal(agent.boredom, 0.25);

        const selected = selector.evaluateCandidateInquiries(
          [{ seed: scenario.name + " hypothesis outcome selector candidate" }],
          { b: new Uint32Array(8) },
        );
        assert.ok(
          Math.abs(selected[0].curiosityDrive - scenario.expectedCuriosity) < 1e-12,
          scenario.name + ": selector must consume final drive value",
        );
        SDR.release(selected[0].sdr);
      } finally {
        for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
        selector.destroy();
        emotions.destroy();
      }
    }
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
  }
});


test("PersistenceManager clearState resets public and affective drives to their independent defaults", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.23, boredom: 0.87 });
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    bitIntelClear: BitIntel.clear,
    toolForgeInit: ToolForge.init,
    dbClear: DB.clear,
    mathSeedNumbers: MathEngine.seedNumbers,
    compassionSeed: CompassionEngine.seedCompassion,
  };
  const originalToolEntries = Array.from(ToolForge.registry.entries());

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

  try {
    const persistence = new PersistenceManager(agent);
    await persistence.clearState();

    assert.equal(agent.curiosity, 0.8);
    assert.equal(agent.boredom, 0);
    assert.equal(emotions.curiosity, 0.6, "clearState restores the affective constructor curiosity");
    assert.equal(emotions.boredom, 0, "clearState restores affective boredom");
    assert.notEqual(agent.curiosity, emotions.curiosity, "operational and affective curiosity remain distinct domains");
    assert.deepEqual(
      Array.from(emotions.state.b),
      [31, 3, 255, 511, 0, 31, 127, 0],
      "the existing somatic SDR is re-encoded to the affective constructor defaults",
    );
    assert.equal(agent.coherence, 0.5);
    assert.equal(agent.entropy, 0);
    assert.equal(agent.generation, 1);
    assert.equal(agent.mutations, 0);
    assert.equal(agent.graph.nodes.size, 0);
    assert.equal(agent.graph.dirtySet.size, 0);
    assert.equal(agent.metaprocess.goalManager.goals.length, 0);
    assert.equal(agent.metaprocess.goalManager.taskQueue.length, 0);
    assert.deepEqual(agent.hierarchical.sentenceBuffer, []);
    assert.deepEqual(agent.hierarchical.wordBuffer, []);
    assert.deepEqual(agent.optimizer.history, []);
    assert.equal(agent.optimizer.lastAction, "STABLE");

    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "cleared state selector candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.8);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.clear = original.bitIntelClear;
    ToolForge.init = original.toolForgeInit;
    DB.clear = original.dbClear;
    MathEngine.seedNumbers = original.mathSeedNumbers;
    CompassionEngine.seedCompassion = original.compassionSeed;
    ToolForge.registry.clear();
    for (const [name, tool] of originalToolEntries) ToolForge.registry.set(name, tool);
    if (agent.ctxSDR?.b) SDR.release(agent.ctxSDR);
    selector.destroy();
    emotions.destroy();
  }
});


test("DriveEngine maintains a distinct intrinsic curiosity field from the affective scalar", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  agent.metaprocess.metrics = { novelty: 0.1, entropy: 0.9 };
  const driveEngine = new DriveEngine(agent);
  agent.drives = driveEngine;
  const initialIntrinsicCuriosity = driveEngine.drives.curiosity;

  try {
    driveEngine.update();

    assert.notEqual(driveEngine.drives.curiosity, initialIntrinsicCuriosity);
    assert.equal(agent.curiosity, 0.4);
    assert.equal(emotions.curiosity, 0.4);
    assert.equal(agent.boredom, 0.25);

    // Intrinsic goal generation consumes the independent DriveEngine value,
    // while the actual inquiry selector consumes the affective AgentCore value.
    driveEngine.drives.curiosity = 0.95;
    const goal = driveEngine.generateIntrinsicGoal();
    assert.equal(goal.drive, "curiosity");
    assert.ok(goal.priority >= 0.95);
    assert.equal(agent.curiosity, 0.4);
    assert.equal(emotions.curiosity, 0.4);

    const selected = new AutonomousThoughtSelector(agent);
    const candidate = selected.evaluateCandidateInquiries(
      [{ seed: "separate intrinsic and affective curiosity candidate" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(candidate[0].curiosityDrive, 0.4);
    SDR.release(candidate[0].sdr);
    selected.destroy();
  } finally {
    driveEngine.destroy();
    emotions.destroy();
  }
});

test("PersistenceManager clearState resets emotional-model and intrinsic drive stores to their independent defaults", async () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.23, boredom: 0.87 });
  const driveController = installOperationalDriveController(agent);
  const selector = new AutonomousThoughtSelector(agent);
  const driveEngine = new DriveEngine(agent);
  agent.drives = driveEngine;
  Object.assign(driveEngine.drives, {
    curiosity: 0.93,
    social: 0.77,
    preservation: 0.88,
    order: 0.66,
  });
  driveEngine.pid.curiosity.integral = 0.73;
  driveEngine.history.push({ curiosity: 0.93, timestamp: 123 });

  const original = {
    bitIntelClear: BitIntel.clear,
    toolForgeInit: ToolForge.init,
    dbClear: DB.clear,
    mathSeedNumbers: MathEngine.seedNumbers,
    compassionSeed: CompassionEngine.seedCompassion,
  };
  const originalToolEntries = Array.from(ToolForge.registry.entries());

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

  try {
    const persistence = new PersistenceManager(agent);
    await persistence.clearState();

    const resetEvents = driveController.getDiagnostics().recentEvents;
    assert.equal(resetEvents.length, 2, "clearState must emit one event for each operational drive reset");
    assert.deepEqual(
      resetEvents.map(({ drive, source, reason, operation, requestedValue, before, after }) => ({
        drive, source, reason, operation, requestedValue, before, after,
      })),
      [
        {
          drive: "curiosity",
          source: "PersistenceManager.clearState.curiosity-reset",
          reason: "PERSISTENCE_MANAGER_CLEAR_STATE_CURIOSITY_RESET",
          operation: "set",
          requestedValue: 0.8,
          before: 0.23,
          after: 0.8,
        },
        {
          drive: "boredom",
          source: "PersistenceManager.clearState.boredom-reset",
          reason: "PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET",
          operation: "set",
          requestedValue: 0,
          before: 0.87,
          after: 0,
        },
      ],
    );
    assert.equal(agent.__affectiveDriveWriteTrace.length, 0, "controller-backed reset must not use legacy setters");

    // The three independent domains each return to their own constructor defaults.
    assert.equal(agent.energy, 1);
    assert.equal(agent.curiosity, 0.8);
    assert.equal(agent.boredom, 0);
    assert.equal(emotions.curiosity, 0.6);
    assert.equal(emotions.boredom, 0);
    assert.notEqual(agent.curiosity, emotions.curiosity);
    assert.deepEqual(
      Array.from(emotions.state.b),
      [31, 3, 255, 511, 0, 31, 127, 0],
      "affective reset re-encodes the existing somatic SDR",
    );
    assert.deepEqual(driveEngine.drives, {
      curiosity: 0.5,
      social: 0.3,
      preservation: 0.2,
      order: 0.4,
    });
    for (const [name, pidState] of Object.entries(driveEngine.pid)) {
      assert.equal(pidState.integral, 0, name + " PID integral resets");
      assert.equal(pidState.prevError, 0, name + " PID previous error resets");
    }
    assert.equal(driveEngine.history.length, 0);
    assert.equal(driveEngine._lastDriveLog, null);

    // The stale pre-clear intrinsic curiosity goal is no longer generated.
    assert.equal(driveEngine.generateIntrinsicGoal(), null);

    // The ordinary inquiry selector sees the fresh affective curiosity instead.
    const selected = selector.evaluateCandidateInquiries(
      [{ seed: "post clear intrinsic versus affective curiosity" }],
      { b: new Uint32Array(8) },
    );
    assert.equal(selected[0].curiosityDrive, 0.8);
    SDR.release(selected[0].sdr);
  } finally {
    BitIntel.clear = original.bitIntelClear;
    ToolForge.init = original.toolForgeInit;
    DB.clear = original.dbClear;
    MathEngine.seedNumbers = original.mathSeedNumbers;
    CompassionEngine.seedCompassion = original.compassionSeed;
    ToolForge.registry.clear();
    for (const [name, tool] of originalToolEntries) ToolForge.registry.set(name, tool);
    if (agent.ctxSDR?.b) SDR.release(agent.ctxSDR);
    selector.destroy();
    driveEngine.destroy();
    emotions.destroy();
  }
});


test("CognitionManager's real two-hop hypothesis path applies the live selector's superficial-association veto", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
  };

  const n1 = {
    id: "n1", lbl: "photosynthesis", blf: 0.8, fam: 180, oIds: ["pivot"],
    sdr: SDR.simHash("photosynthesis"),
  };
  const n2 = {
    id: "n2", lbl: "chlorophyll", blf: 0.98, fam: 255, oIds: [],
    sdr: SDR.simHash("chlorophyll"),
  };
  const pivot = {
    id: "pivot", lbl: "plant biology", blf: 0.8, fam: 180, oIds: ["n1", "n2"],
    sdr: SDR.simHash("plant biology"),
  };
  n1.sdr.hybridSimilarity = () => 0.1;

  agent.graph.nodes.set(n1.id, n1);
  agent.graph.nodes.set(n2.id, n2);
  agent.graph.nodes.set(pivot.id, pivot);
  agent.graph.activeNodeSet = new Set([n1.id]);
  agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
  agent.ctxSDR = null;
  agent.thoughtSelector = selector;
  agent.shifts = 0;

  let deductionCalls = 0;
  let premiseCalls = 0;
  let empiricalGoalCalls = 0;
  agent.reasoning = {
    logicEngine: {
      deduce() {
        deductionCalls++;
        throw new Error("superficial association must be vetoed before deduction");
      },
      addPremise() {
        premiseCalls++;
        throw new Error("superficial association must not insert a premise");
      },
    },
  };
  agent.metaprocess.goalManager = {
    getCurrentGoal: () => null,
    addGoal() {
      empiricalGoalCalls++;
      throw new Error("superficial association must not create an empirical goal");
    },
  };

  const selectorObservations = [];
  const originalEvaluate = selector.evaluateCandidateInquiries;
  selector.evaluateCandidateInquiries = function(candidates, context) {
    const evaluated = originalEvaluate.call(this, candidates, context);
    selectorObservations.push({
      input: candidates.map(candidate => ({
        seed: candidate.seed,
        type: candidate.type,
        nodeId: candidate.node?.id || null,
      })),
      output: evaluated.map(candidate => ({
        type: candidate.type,
        isMerelyInterestingAssociation: candidate.isMerelyInterestingAssociation,
        epistemicUncertainty: candidate.epistemicUncertainty,
        curiosityDrive: candidate.curiosityDrive,
        compositeScore: candidate.compositeScore,
      })),
    });
    return evaluated;
  };

  const cognition = makeCognitionManager(agent);
  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;

  const before = {
    nodeCount: agent.graph.nodes.size,
    nodeIds: [...agent.graph.nodes.keys()],
    n1Neighbors: [...n1.oIds],
    n2Neighbors: [...n2.oIds],
    pivotNeighbors: [...pivot.oIds],
    shifts: agent.shifts,
  };

  try {
    assert.doesNotThrow(() => cognition._generateHypothesis());

    assert.equal(selectorObservations.length, 1, "the production method must evaluate its two-hop candidate with the attached live selector");
    assert.deepEqual(selectorObservations[0].input, [{
      seed: "Investigate relationship between photosynthesis and chlorophyll",
      type: "CAUSAL_TEST",
      nodeId: "n2",
    }]);
    assert.equal(selectorObservations[0].output.length, 1);
    assert.equal(selectorObservations[0].output[0].type, "CAUSAL_TEST");
    assert.equal(selectorObservations[0].output[0].isMerelyInterestingAssociation, true,
      "the real selector must recognize the high-familiarity, high-belief, low-curiosity target as superficial");
    assert.ok(selectorObservations[0].output[0].epistemicUncertainty < 0.25);

    assert.deepEqual({
      deductionCalls,
      premiseCalls,
      empiricalGoalCalls,
      shifts: agent.shifts,
      nodeCount: agent.graph.nodes.size,
      nodeIds: [...agent.graph.nodes.keys()],
      n1Neighbors: [...n1.oIds],
      n2Neighbors: [...n2.oIds],
      pivotNeighbors: [...pivot.oIds],
    }, {
      deductionCalls: 0,
      premiseCalls: 0,
      empiricalGoalCalls: 0,
      shifts: before.shifts,
      nodeCount: before.nodeCount,
      nodeIds: before.nodeIds,
      n1Neighbors: before.n1Neighbors,
      n2Neighbors: before.n2Neighbors,
      pivotNeighbors: before.pivotNeighbors,
    }, "the veto must occur before hypothesis reasoning or graph mutation");
  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    selector.destroy();
    for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
    emotions.destroy();
  }
});


test("AutonomousThoughtSelector shares dynamic and homeostatic useful-work admission policy", () => {
  let searchRadiusMultiplier = 2;
  const homeostasis = {
    mode: "ACTIVE",
    metabolicEnergy: 100,
    getSearchRadiusMultiplier: () => searchRadiusMultiplier,
  };
  const agent = {
    metaLearner: { dynamicMetaTuner: { params: { usefulWorkThreshold: 0.6 } } },
    homeostasisEngine: homeostasis,
  };
  const selector = new AutonomousThoughtSelector(agent);

  try {
    assert.deepEqual(selector.evaluateUsefulWorkAdmission({
      compositeScore: 0.29,
      circularityPenalty: 0,
    }), {
      admitted: false,
      reason: "BELOW_EVIDENCE_THRESHOLD",
      activeThreshold: 0.3,
    });
    assert.deepEqual(selector.evaluateUsefulWorkAdmission({
      compositeScore: 0.3,
      circularityPenalty: 0,
    }), {
      admitted: true,
      reason: "USEFUL_WORK",
      activeThreshold: 0.3,
    }, "a candidate exactly at the active threshold must remain admissible");

    assert.deepEqual(selector.evaluateUsefulWorkAdmission({
      compositeScore: 1,
      circularityPenalty: 0.81,
    }), {
      admitted: false,
      reason: "CIRCULAR_RUMINATION_AVOIDED",
      activeThreshold: 0.3,
    }, "circularity remains the higher-precedence veto");

    homeostasis.mode = "RESTORATIVE_QUIESCENCE";
    assert.equal(selector.getActiveUsefulWorkThreshold(), 1.1,
      "restorative quiescence adds the existing 0.50 threshold surcharge");
    assert.equal(selector.evaluateUsefulWorkAdmission({
      compositeScore: 1,
      circularityPenalty: 0,
    }).admitted, false);

    homeostasis.mode = "ACTIVE";
    homeostasis.metabolicEnergy = 14;
    assert.equal(selector.getActiveUsefulWorkThreshold(), 1.1,
      "low metabolic energy uses the same 0.50 threshold surcharge");

    homeostasis.metabolicEnergy = 100;
    searchRadiusMultiplier = 0.2;
    assert.ok(Math.abs(selector.getActiveUsefulWorkThreshold() - 1.5) < 1e-12,
      "the existing 0.4 search-radius floor is retained");
  } finally {
    selector.destroy();
  }
});


test("CognitionManager direct hypothesis path shares the live selector useful-work admission gate", () => {
  const { agent, emotions } = makeAgent({ curiosity: 0.4, boredom: 0.25 });
  const selector = new AutonomousThoughtSelector(agent);
  const original = {
    randomNext: RNG.next,
    isValidConceptNode: Sys.isValidConceptNode,
    truthValidator: BitIntel.truthValidator,
    grammar: BitIntel.grammar,
    abduction: Bitwise.abduction,
    syllogism: Bitwise.bitwiseHypotheticalSyllogism,
    resolution: Bitwise.bitwiseHDCResolution,
  };

  const n1 = {
    id: "n1", lbl: "photosynthesis", blf: 0.8, fam: 200, oIds: ["pivot"],
    sdr: SDR.simHash("photosynthesis"),
  };
  const n2 = {
    id: "n2", lbl: "chlorophyll", blf: 0.75, fam: 200, oIds: [],
    sdr: SDR.simHash("chlorophyll"),
  };
  const pivot = {
    id: "pivot", lbl: "plant biology", blf: 0.8, fam: 200, oIds: ["n1", "n2"],
    sdr: SDR.simHash("plant biology"),
  };
  n1.sdr.hybridSimilarity = () => 0.1;
  n1.sdr.tversky = () => 0;

  agent.graph.nodes.set(n1.id, n1);
  agent.graph.nodes.set(n2.id, n2);
  agent.graph.nodes.set(pivot.id, pivot);
  agent.graph.activeNodeSet = new Set([n1.id]);
  agent.graph.hasNeighbor = (node, id) => Boolean(node?.oIds?.includes(id));
  agent.ctxSDR = null;
  agent.thoughtSelector = selector;
  agent.shifts = 0;
  agent.actionStream = {};

  // Characterize a candidate type with a very large history of disproven outcomes.
  // This drives the real selector's evidence-yield and exploration terms down
  // without triggering its superficial-association or circularity vetoes.
  selector.validatedEvidenceCount = 1_000_000_000;
  selector.yieldByType.set("CAUSAL_TEST", {
    total: 1_000_000_000,
    verified: 0,
    revised: 0,
    disproven: 1_000_000_000,
    unverified: 0,
  });

  let deductionCalls = 0;
  let premiseCalls = 0;
  const empiricalGoals = [];
  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    addGoal(...args) {
      empiricalGoals.push(args);
      return "empirical-low-utility-goal";
    },
  };
  agent.metaprocess.goalManager = goalManager;

  agent.reasoning = {
    logicEngine: {
      deduce() {
        deductionCalls++;
        return "Cannot deduce";
      },
      addPremise() {
        premiseCalls++;
      },
    },
  };

  let selectorDecisionCalls = 0;
  const admissionResults = [];
  let observedCandidate = null;
  const originalEvaluate = selector.evaluateCandidateInquiries;
  const originalAdmission = selector.evaluateUsefulWorkAdmission;
  const originalSelect = selector.selectNextInquiry;
  selector.evaluateCandidateInquiries = function(candidates, context) {
    const evaluated = originalEvaluate.call(this, candidates, context);
    observedCandidate = evaluated[0] ? {
      seed: evaluated[0].seed,
      type: evaluated[0].type,
      compositeScore: evaluated[0].compositeScore,
      expectedEvidenceGain: evaluated[0].expectedEvidenceGain,
      epistemicUncertainty: evaluated[0].epistemicUncertainty,
      verificationYield: evaluated[0].verificationYield,
      circularityPenalty: evaluated[0].circularityPenalty,
      isMerelyInterestingAssociation: evaluated[0].isMerelyInterestingAssociation,
    } : null;
    return evaluated;
  };
  selector.evaluateUsefulWorkAdmission = function(candidate) {
    const result = originalAdmission.call(this, candidate);
    admissionResults.push(result);
    return result;
  };
  selector.selectNextInquiry = function(...args) {
    selectorDecisionCalls++;
    return originalSelect.apply(this, args);
  };

  const cognition = makeCognitionManager(agent);
  RNG.next = () => 0;
  Sys.isValidConceptNode = () => true;
  BitIntel.truthValidator = null;
  BitIntel.grammar = null;
  Bitwise.abduction = () => {};
  Bitwise.bitwiseHypotheticalSyllogism = (_left, _right, output) => output.fill(0);
  Bitwise.bitwiseHDCResolution = (_left, _right, output) => output.fill(0);

  const before = {
    nodeCount: agent.graph.nodes.size,
    nodeIds: [...agent.graph.nodes.keys()],
    neighbors: [ [...n1.oIds], [...n2.oIds], [...pivot.oIds] ],
    shifts: agent.shifts,
  };

  try {
    assert.equal(selector.minUsefulWorkThreshold, 0.32,
      "the test uses the real default useful-work threshold, not a relaxed fixture threshold");
    assert.doesNotThrow(() => cognition._generateHypothesis());

    assert.ok(observedCandidate, "the live selector must evaluate the direct two-hop candidate");
    assert.equal(observedCandidate.type, "CAUSAL_TEST");
    assert.equal(observedCandidate.isMerelyInterestingAssociation, false);
    assert.ok(observedCandidate.circularityPenalty <= 0.8);
    assert.ok(observedCandidate.compositeScore < selector.minUsefulWorkThreshold,
      "the real selector score must be below its default useful-work threshold");

    assert.equal(admissionResults.length, 1);
    assert.deepEqual(admissionResults[0], {
      admitted: false,
      reason: "BELOW_EVIDENCE_THRESHOLD",
      activeThreshold: selector.minUsefulWorkThreshold,
    });
    assert.equal(selectorDecisionCalls, 0,
      "the direct producer applies the shared policy without calling the full inquiry selector");
    assert.equal(deductionCalls, 0,
      "a below-threshold hypothesis must be rejected before proof or analogy deduction");
    assert.equal(premiseCalls, 0);
    assert.equal(empiricalGoals.length, 0,
      "a below-threshold candidate must not create an empirical hypothesis-testing goal");

    assert.deepEqual({
      nodeCount: agent.graph.nodes.size,
      nodeIds: [...agent.graph.nodes.keys()],
      neighbors: [ [...n1.oIds], [...n2.oIds], [...pivot.oIds] ],
      shifts: agent.shifts,
    }, before, "the rejected low-utility path must not mutate graph topology or shifts");

    // With no adverse outcome history, the same real candidate receives the
    // selector's normal exploration prior and should remain eligible.
    selector.validatedEvidenceCount = 0;
    selector.yieldByType.delete("CAUSAL_TEST");
    assert.doesNotThrow(() => cognition._generateHypothesis());

    assert.ok(observedCandidate.compositeScore >= selector.minUsefulWorkThreshold,
      "the viable candidate must clear the same default threshold");
    assert.equal(admissionResults.length, 2);
    assert.deepEqual(admissionResults[1], {
      admitted: true,
      reason: "USEFUL_WORK",
      activeThreshold: selector.minUsefulWorkThreshold,
    });
    assert.equal(selectorDecisionCalls, 0,
      "the direct producer must not invoke the full selector for either decision");
    assert.equal(deductionCalls, 2,
      "a viable hypothesis must still continue through both deduction attempts");
    assert.equal(premiseCalls, 0);
    assert.equal(empiricalGoals.length, 1,
      "a viable candidate must preserve its empirical testing goal");
    assert.equal(empiricalGoals[0][0], "Empirically test hypothesis: Is photosynthesis related to chlorophyll?");
    assert.equal(empiricalGoals[0][1], 0.65);
    assert.equal(empiricalGoals[0][5], "empirical_hypothesis_testing");

    assert.deepEqual({
      nodeCount: agent.graph.nodes.size,
      nodeIds: [...agent.graph.nodes.keys()],
      neighbors: [ [...n1.oIds], [...n2.oIds], [...pivot.oIds] ],
      shifts: agent.shifts,
    }, before, "the admitted hypothesis path must not mutate graph topology or shifts");

  } finally {
    RNG.next = original.randomNext;
    Sys.isValidConceptNode = original.isValidConceptNode;
    BitIntel.truthValidator = original.truthValidator;
    BitIntel.grammar = original.grammar;
    Bitwise.abduction = original.abduction;
    Bitwise.bitwiseHypotheticalSyllogism = original.syllogism;
    Bitwise.bitwiseHDCResolution = original.resolution;
    selector.destroy();
    for (const node of [n1, n2, pivot]) SDR.release(node.sdr);
    emotions.destroy();
  }
});
