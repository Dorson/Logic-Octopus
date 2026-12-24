import test from "node:test";
import assert from "node:assert/strict";

import { AgentCore } from "../src/agent/AgentCore.js";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { MetaprocessController } from "../src/cognition/MetaprocessManager.js";
import { WorkingMemory } from "../src/memory/WorkingMemory.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { ToolForge } from "../src/ToolForge.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import { SDR } from "../src/structs.js";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { BitIntel } from "../src/BitIntel.js";
import { VM } from "../src/VM.js";
import {
  createOperationalDriveController,
  installOperationalDriveAccessor,
  installOperationalDriveController,
  OperationalDriveController,
} from "../src/cognition/OperationalDriveController.js";
import { autobiographicalMemory } from "../src/memory/AutobiographicalMemory.js";
import { RNG } from "../src/utils.js";

test("installed public operational scalar accessors preserve uninitialized constructor semantics", () => {
  const agent = { marker: "plain-agent" };
  const controller = installOperationalDriveController(agent);

  assert.equal(agent.curiosity, undefined);
  assert.equal(agent.boredom, undefined);
  assert.equal(agent.operationalDriveController, controller);
  assert.deepEqual(Object.keys(agent).sort(), ["boredom", "curiosity", "marker"]);
  assert.equal(Object.getOwnPropertyDescriptor(agent, "curiosity").enumerable, true);
  assert.equal(Object.getOwnPropertyDescriptor(agent, "curiosity").configurable, false);
  assert.equal(JSON.stringify(agent), '{"marker":"plain-agent"}');

  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");
  assert.equal(agent.curiosity, 0.8);
  assert.equal(agent.boredom, 0);
  assert.equal(JSON.stringify(agent), '{"marker":"plain-agent","curiosity":0.8,"boredom":0}');
});

test("explicit autonomic policies preserve the existing EWMA and boredom transition equations", () => {
  const agent = {};
  const controller = installOperationalDriveController(agent);

  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");

  const curiosity = controller.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", 0.2);
  const boredomBuild = controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_BUILD");
  const boredomDecay = controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_DECAY");

  assert.ok(Math.abs(curiosity - 0.77) < 1e-12);
  assert.ok(Math.abs(boredomBuild - 0.1) < 1e-12);
  assert.ok(Math.abs(boredomDecay - 0.05) < 1e-12);

  // The target has a floor of 0.2, but the result does not: the old EWMA
  // smoothly lifts low operational curiosity instead of snapping it to 0.2.
  const lowDriveController = new OperationalDriveController({
    initialValues: { curiosity: 0.1 },
  });
  assert.ok(Math.abs(
    lowDriveController.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", 0.2) - 0.105,
  ) < 1e-12);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(events.slice(-3).map((event) => event.reason), [
    "AGENTCORE_AUTONOMIC_CURIOSITY_EWMA",
    "AGENTCORE_AUTONOMIC_BOREDOM_BUILD",
    "AGENTCORE_AUTONOMIC_BOREDOM_DECAY",
  ]);
  assert.deepEqual(events.slice(-3).map((event) => event.source), [
    "AgentCore._autonomic",
    "AgentCore._autonomic",
    "AgentCore._autonomic",
  ]);
  assert.deepEqual(events.slice(-3).map((event) => event.operation), ["ewma", "delta", "delta"]);
});

test("operational policy boundaries retain their original per-writer floors and ceilings", () => {
  const agent = {};
  const controller = installOperationalDriveController(agent);
  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");

  agent.curiosity = 0.99;
  agent.boredom = 0.02;
  assert.ok(Math.abs(controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_BUILD") - 0.12) < 1e-12);
  assert.ok(Math.abs(controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_DECAY") - 0.07) < 1e-12);

  // The legacy setter preserves the bounded operational state; the explicit
  // delta policy itself cannot overshoot either [0, 1] boundary.
  agent.boredom = 0.98;
  assert.equal(controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_BUILD"), 1);
  agent.boredom = 0.02;
  assert.equal(controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_DECAY"), 0);
});

test("CognitionManager light-rest and deep-sleep reset policies are separately attributed unconditional boredom sets", () => {
  const controller = new OperationalDriveController({
    initialValues: { curiosity: 0.62, boredom: 0.91 },
  });

  assert.equal(controller.apply("COGNITIONMANAGER_LIGHT_SLEEP_BOREDOM_RESET"), 0);
  assert.equal(controller.apply("COGNITIONMANAGER_DEEP_SLEEP_BOREDOM_RESET"), 0);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(
    events.map(({ reason, source, operation, requestedValue, before, after }) => ({
      reason, source, operation, requestedValue, before, after,
    })),
    [
      {
        reason: "COGNITIONMANAGER_LIGHT_SLEEP_BOREDOM_RESET",
        source: "CognitionManager.sleep.light-rest",
        operation: "set",
        requestedValue: 0,
        before: 0.91,
        after: 0,
      },
      {
        reason: "COGNITIONMANAGER_DEEP_SLEEP_BOREDOM_RESET",
        source: "CognitionManager.sleep.deep-sleep-finally",
        operation: "set",
        requestedValue: 0,
        before: 0,
        after: 0,
      },
    ],
  );
  assert.equal(controller.get("curiosity"), 0.62, "sleep reset must not change curiosity");
});

test("CognitionManager admitted logical-gap goal pulse is source-owned and bounded", () => {
  const ordinary = new OperationalDriveController({
    initialValues: { curiosity: 0.4, boredom: 0.25 },
  });
  assert.equal(ordinary.apply("COGNITIONMANAGER_CURIOSITY_GAP_GOAL_ADMITTED_PULSE"), 0.5);

  const zero = new OperationalDriveController({
    initialValues: { curiosity: 0, boredom: 0.25 },
  });
  assert.equal(zero.apply("COGNITIONMANAGER_CURIOSITY_GAP_GOAL_ADMITTED_PULSE"), 0.1);

  const ceiling = new OperationalDriveController({
    initialValues: { curiosity: 0.97, boredom: 0.25 },
  });
  assert.equal(ceiling.apply("COGNITIONMANAGER_CURIOSITY_GAP_GOAL_ADMITTED_PULSE"), 1);

  const event = ordinary.getDiagnostics().recentEvents[0];
  assert.deepEqual(
    {
      drive: event.drive,
      source: event.source,
      reason: event.reason,
      operation: event.operation,
      requestedValue: event.requestedValue,
      before: event.before,
      after: event.after,
      status: event.status,
    },
    {
      drive: "curiosity",
      source: "CognitionManager.identifyLogicalGaps.goal-admitted",
      reason: "COGNITIONMANAGER_CURIOSITY_GAP_GOAL_ADMITTED_PULSE",
      operation: "delta",
      requestedValue: 0.1,
      before: 0.4,
      after: 0.5,
      status: "accepted",
    },
  );
  assert.equal(ordinary.get("boredom"), 0.25, "goal admission pulse must not change boredom");
});

test("CognitionManager hypothesis pulse policies preserve distinct source deltas and bounds", () => {
  const cases = [
    {
      reason: "COGNITIONMANAGER_HYPOTHESIS_TRANSITIVITY_PULSE",
      source: "CognitionManager.generateHypothesis.transitivity-discovered",
      delta: 0.15,
    },
    {
      reason: "COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_CONSENSUS_PULSE",
      source: "CognitionManager.generateHypothesis.interplay-consensus",
      delta: 0.1,
    },
    {
      reason: "COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_REJECTION_FALLBACK_PULSE",
      source: "CognitionManager.generateHypothesis.interplay-rejection-fallback",
      delta: 0.05,
    },
    {
      reason: "COGNITIONMANAGER_HYPOTHESIS_PROVEN_NO_INTERPLAY_PULSE",
      source: "CognitionManager.generateHypothesis.proven-no-interplay",
      delta: 0.1,
    },
    {
      reason: "COGNITIONMANAGER_HYPOTHESIS_ANALOGY_PULSE",
      source: "CognitionManager.generateHypothesis.analogy",
      delta: 0.05,
    },
  ];

  for (const policy of cases) {
    const controller = new OperationalDriveController({
      initialValues: { curiosity: 0.4, boredom: 0.25 },
    });
    assert.equal(controller.apply(policy.reason), 0.4 + policy.delta, policy.reason + ": exact additive delta");

    const event = controller.getDiagnostics().recentEvents[0];
    assert.deepEqual(
      {
        drive: event.drive,
        source: event.source,
        reason: event.reason,
        operation: event.operation,
        requestedValue: event.requestedValue,
        before: event.before,
        after: event.after,
        status: event.status,
      },
      {
        drive: "curiosity",
        source: policy.source,
        reason: policy.reason,
        operation: "delta",
        requestedValue: policy.delta,
        before: 0.4,
        after: 0.4 + policy.delta,
        status: "accepted",
      },
      policy.reason + ": source attribution",
    );

    const lower = new OperationalDriveController({
      initialValues: { curiosity: 0, boredom: 0.25 },
    });
    assert.equal(lower.apply(policy.reason), policy.delta, policy.reason + ": zero floor");

    const upper = new OperationalDriveController({
      initialValues: { curiosity: 0.97, boredom: 0.25 },
    });
    assert.equal(upper.apply(policy.reason), 1, policy.reason + ": upper cap");
  }
});

test("CognitionManager ponder latent-resonance probe applies an attributed -0.02 curiosity decay with a 0.1 floor", () => {
  const ordinary = new OperationalDriveController({
    initialValues: { curiosity: 0.8, boredom: 0.25 },
  });
  assert.ok(Math.abs(ordinary.apply("COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY") - 0.78) < 1e-12);

  const event = ordinary.getDiagnostics().recentEvents[0];
  assert.deepEqual(
    {
      drive: event.drive,
      source: event.source,
      reason: event.reason,
      operation: event.operation,
      requestedValue: event.requestedValue,
      before: event.before,
      after: event.after,
      status: event.status,
    },
    {
      drive: "curiosity",
      source: "CognitionManager.ponder.latent-resonance-probe",
      reason: "COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY",
      operation: "delta",
      requestedValue: -0.02,
      before: 0.8,
      after: 0.78,
      status: "accepted",
    },
  );

  const atFloor = new OperationalDriveController({
    initialValues: { curiosity: 0.1, boredom: 0.25 },
  });
  assert.equal(atFloor.apply("COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY"), 0.1);
  assert.equal(atFloor.get("boredom"), 0.25, "ponder decay must not change boredom");

  const aboveFloor = new OperationalDriveController({
    initialValues: { curiosity: 0.11, boredom: 0.25 },
  });
  assert.ok(Math.abs(aboveFloor.apply("COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY") - 0.1) < 1e-12);
});

test("PersistenceManager.clearState drive resets are separately source-owned fixed sets", () => {
  const controller = new OperationalDriveController({
    initialValues: { curiosity: 0.23, boredom: 0.87 },
  });

  assert.equal(controller.apply("PERSISTENCE_MANAGER_CLEAR_STATE_CURIOSITY_RESET"), 0.8);
  assert.equal(controller.apply("PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET"), 0);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(
    events.map(({ drive, source, reason, operation, requestedValue, before, after, status }) => ({
      drive, source, reason, operation, requestedValue, before, after, status,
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
        status: "accepted",
      },
      {
        drive: "boredom",
        source: "PersistenceManager.clearState.boredom-reset",
        reason: "PERSISTENCE_MANAGER_CLEAR_STATE_BOREDOM_RESET",
        operation: "set",
        requestedValue: 0,
        before: 0.87,
        after: 0,
        status: "accepted",
      },
    ],
  );
});

test("SyntaxFlywheel correction pulse preserves the bounded +0.05 operational curiosity delta", () => {
  const ordinary = new OperationalDriveController({
    initialValues: { curiosity: 0.4, boredom: 0.25 },
  });
  assert.equal(ordinary.apply("SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE"), 0.45);

  const ordinaryEvent = ordinary.getDiagnostics().recentEvents[0];
  assert.equal(ordinaryEvent.source, "SyntaxFlywheel.runSyntaxFlywheelCycle");
  assert.equal(ordinaryEvent.reason, "SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE");
  assert.equal(ordinaryEvent.operation, "delta");
  assert.equal(ordinaryEvent.requestedValue, 0.05);
  assert.equal(ordinaryEvent.before, 0.4);
  assert.equal(ordinaryEvent.after, 0.45);

  const zero = new OperationalDriveController({
    initialValues: { curiosity: 0, boredom: 0.25 },
  });
  assert.equal(
    zero.apply("SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE"),
    0.05,
    "zero curiosity must remain the calculation base; unlike other writers it has no 0.5 fallback",
  );

  const nearCeiling = new OperationalDriveController({
    initialValues: { curiosity: 0.98, boredom: 0.25 },
  });
  assert.equal(nearCeiling.apply("SYNTAX_FLYWHEEL_CORRECTION_CURIOSITY_PULSE"), 1);
});

test("source-owned clamp policies preserve CognitiveGovernor state-reset bounds", () => {
  const controller = new OperationalDriveController({
    initialValues: { curiosity: 0.25, boredom: 0.75 },
  });

  assert.equal(controller.apply("COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY"), 0.3);
  assert.equal(controller.apply("COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM"), 0.5);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(events.map((event) => event.reason), [
    "COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY",
    "COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM",
  ]);
  assert.deepEqual(events.map((event) => event.source), [
    "CognitiveGovernor.injectStateReset",
    "CognitiveGovernor.injectStateReset",
  ]);
  assert.deepEqual(events.map((event) => event.operation), ["clamp", "clamp"]);
  assert.deepEqual(events.map((event) => event.requestedValue), [
    { minimum: 0.3, maximum: 0.8 },
    { minimum: 0, maximum: 0.5 },
  ]);

  const inRange = new OperationalDriveController({
    initialValues: { curiosity: 0.6, boredom: 0.2 },
  });
  assert.equal(inRange.apply("COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY"), 0.6);
  assert.equal(inRange.apply("COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM"), 0.2);

  assert.throws(
    () => inRange.apply("COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY", 0.4),
    /fixed bounds/,
  );
});

test("legacy assignments remain compatible, auditable and isolated from affective state", () => {
  const emotions = {
    curiosity: 0.61,
    boredom: 0.42,
    somaticVector: new Uint32Array([1, 2, 3]),
  };
  const originalSomatic = Array.from(emotions.somaticVector);
  const agent = { emotions };
  const controller = installOperationalDriveController(agent);
  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");

  agent.curiosity = 0.37;
  agent.boredom = 0.29;

  assert.equal(agent.curiosity, 0.37);
  assert.equal(agent.boredom, 0.29);
  assert.equal(emotions.curiosity, 0.61);
  assert.equal(emotions.boredom, 0.42);
  assert.deepEqual(Array.from(emotions.somaticVector), originalSomatic);

  const events = controller.getDiagnostics().recentEvents.slice(-2);
  assert.deepEqual(events.map((event) => event.reason), [
    "LEGACY_DIRECT_ASSIGNMENT",
    "LEGACY_DIRECT_ASSIGNMENT",
  ]);
  assert.deepEqual(events.map((event) => event.source), [
    "LEGACY_COMPATIBILITY_SETTER",
    "LEGACY_COMPATIBILITY_SETTER",
  ]);
  assert.ok(events.every((event) => event.status === "accepted"));
  assert.ok(events.every((event) => typeof event.origin === "string" && event.origin.length > 0));
  assert.deepEqual(events.map((event) => event.sequence), [
    events[0].sequence,
    events[0].sequence + 1,
  ]);
  assert.equal(controller.getDiagnostics().counters.acceptedLegacyWrites, 2);
});

test("invalid legacy assignments fail closed without throwing or corrupting current state", () => {
  const agent = { curiosity: 0.4, boredom: 0.2 };
  const controller = installOperationalDriveController(agent);

  for (const invalid of [NaN, Infinity, -0.01, 1.01, "0.5", null]) {
    agent.curiosity = invalid;
    assert.equal(agent.curiosity, 0.4);
  }

  const diagnostics = controller.getDiagnostics();
  assert.equal(diagnostics.counters.rejectedLegacyWrites, 6);
  assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
  assert.equal(diagnostics.recentEvents.length, 6);
  assert.ok(diagnostics.recentEvents.every((event) => event.status === "rejected"));
});

test("event ledger is bounded while its monotone sequence and counters remain cumulative", () => {
  const controller = new OperationalDriveController({ maxEvents: 3 });
  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");
  controller.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", 0.7);
  controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_BUILD");
  controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_DECAY");

  const diagnostics = controller.getDiagnostics();
  assert.equal(diagnostics.sequence, 5);
  assert.equal(diagnostics.recentEvents.length, 3);
  assert.equal(diagnostics.maxEvents, 3);
  assert.deepEqual(diagnostics.recentEvents.map((event) => event.sequence), [3, 4, 5]);
  assert.equal(diagnostics.counters.explicitWrites, 5);
});

test("explicit policy API rejects unknown reasons, invalid targets and uninitialized transitions", () => {
  const controller = new OperationalDriveController();

  assert.throws(() => controller.apply("UNKNOWN_REASON"), /Unknown operational drive reason/);
  assert.throws(() => controller.apply("constructor"), /Unknown operational drive reason/);
  assert.throws(() => controller.apply("__proto__"), /Unknown operational drive reason/);
  assert.throws(() => controller.apply({ toString: () => "AGENTCORE_CONSTRUCTOR_CURIOSITY" }), /Unknown operational drive reason/);
  assert.throws(() => controller.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", NaN), /EWMA target/);
  assert.throws(() => controller.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", 1.2), /EWMA target/);
  assert.throws(() => controller.apply("AGENTCORE_AUTONOMIC_BOREDOM_BUILD"), /before boredom is initialized/);
  assert.throws(() => controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY", 0.4), /fixed target/);
});

test("AgentCore autonomic cycle uses the controller without changing the emotional model", () => {
  const originalPrune = autobiographicalMemory.prune;
  const originalRandomNext = RNG.next;
  const emotions = { curiosity: 0.63, boredom: 0.34 };
  const agent = {
    emotions,
    ctxSDR: { entropy: () => 0.1 },
    _lastSensorySweepAt: Date.now(),
    _sensorySweepInFlight: false,
    swarm: { hasActivePeers: () => false },
    coherence: 0.8,
    reasoning: null,
  };
  const controller = installOperationalDriveController(agent);
  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");

  autobiographicalMemory.prune = () => {};
  RNG.next = () => 1;

  try {
    AgentCore.prototype._autonomic.call(agent);

    assert.ok(Math.abs(agent.curiosity - 0.77) < 1e-12);
    assert.ok(Math.abs(agent.boredom - 0.1) < 1e-12);
    assert.equal(emotions.curiosity, 0.63);
    assert.equal(emotions.boredom, 0.34);

    const events = controller.getDiagnostics().recentEvents;
    assert.deepEqual(events.slice(-2).map((event) => event.reason), [
      "AGENTCORE_AUTONOMIC_CURIOSITY_EWMA",
      "AGENTCORE_AUTONOMIC_BOREDOM_BUILD",
    ]);
  } finally {
    autobiographicalMemory.prune = originalPrune;
    RNG.next = originalRandomNext;
  }
});


test("AgentCore staged accessors preserve the original enumerable property insertion order", () => {
  const agent = {};
  const controller = createOperationalDriveController(agent);

  assert.deepEqual(Object.keys(agent), []);
  assert.equal(agent.curiosity, undefined);
  assert.equal(agent.boredom, undefined);

  controller.apply("AGENTCORE_CONSTRUCTOR_CURIOSITY");
  installOperationalDriveAccessor(agent, "curiosity");
  assert.deepEqual(Object.keys(agent), ["curiosity"]);

  agent.coherence = 0.5;
  agent.preservation = 0;
  controller.apply("AGENTCORE_CONSTRUCTOR_BOREDOM");
  installOperationalDriveAccessor(agent, "boredom");

  assert.deepEqual(Object.keys(agent), ["curiosity", "coherence", "preservation", "boredom"]);
  assert.equal(agent.curiosity, 0.8);
  assert.equal(agent.coherence, 0.5);
  assert.equal(agent.preservation, 0);
  assert.equal(agent.boredom, 0);
  assert.equal(JSON.stringify(agent), '{"curiosity":0.8,"coherence":0.5,"preservation":0,"boredom":0}');
});


test("controller internals cannot be mutated outside the owner API and rejected objects are not retained", () => {
  const agent = { curiosity: 0.4, boredom: 0.2 };
  const controller = installOperationalDriveController(agent);

  assert.deepEqual(Object.keys(controller), []);
  for (const field of [
    "_values",
    "_events",
    "_maxEvents",
    "_sequence",
    "_acceptedLegacyWrites",
    "_rejectedLegacyWrites",
    "_explicitWrites",
    "_assertDrive",
    "_record",
  ]) {
    assert.equal(controller[field], undefined, field + " must not expose controller internals");
  }

  const rejectedPayload = { large: "payload".repeat(1000) };
  agent.curiosity = rejectedPayload;
  rejectedPayload.large = "mutated";

  const event = controller.getDiagnostics().recentEvents.at(-1);
  assert.equal(event.status, "rejected");
  assert.equal(event.requestedValue, "object");
  assert.notEqual(event.requestedValue, rejectedPayload);
  assert.equal(agent.curiosity, 0.4);
});


test("affective snapshot replacement is atomic, source-owned and fail-closed", () => {
  const agent = { curiosity: 0.2, boredom: 0.8 };
  const controller = installOperationalDriveController(agent);

  const applied = controller.syncAffectiveSnapshot({ curiosity: 0.63, boredom: 0.14 });
  assert.deepEqual(applied, { curiosity: 0.63, boredom: 0.14 });
  assert.equal(agent.curiosity, 0.63);
  assert.equal(agent.boredom, 0.14);

  const afterValid = controller.getDiagnostics();
  assert.equal(afterValid.sequence, 1);
  assert.equal(afterValid.counters.explicitWrites, 1);
  assert.equal(afterValid.counters.acceptedLegacyWrites, 0);
  assert.equal(afterValid.recentEvents.length, 1);
  const event = afterValid.recentEvents[0];
  assert.equal(event.source, "CognitionManager.metaReasoning");
  assert.equal(event.reason, "AFFECTIVE_STATE_SYNC");
  assert.equal(event.operation, "snapshot_replace");
  assert.deepEqual(event.before, { curiosity: 0.2, boredom: 0.8 });
  assert.deepEqual(event.after, { curiosity: 0.63, boredom: 0.14 });
  assert.deepEqual(event.requestedValue, { curiosity: 0.63, boredom: 0.14 });
  assert.ok(Object.isFrozen(event.before));
  assert.ok(Object.isFrozen(event.after));
  assert.ok(Object.isFrozen(event.requestedValue));

  for (const invalid of [
    null,
    undefined,
    [],
    {},
    { curiosity: 0.7 },
    { curiosity: 0.7, boredom: NaN },
    { curiosity: Infinity, boredom: 0.3 },
    { curiosity: -0.01, boredom: 0.3 },
    { curiosity: 0.3, boredom: 1.01 },
  ]) {
    assert.throws(() => controller.syncAffectiveSnapshot(invalid));
    assert.equal(agent.curiosity, 0.63, "invalid snapshots must not partially update curiosity");
    assert.equal(agent.boredom, 0.14, "invalid snapshots must not partially update boredom");
  }

  const afterInvalid = controller.getDiagnostics();
  assert.equal(afterInvalid.sequence, 1, "rejected snapshots must not append accepted ledger events");
  assert.equal(afterInvalid.counters.explicitWrites, 1);
  assert.equal(afterInvalid.recentEvents.length, 1);
});

test("persistence v4 import snapshot replacement is source-owned and atomic", () => {
  const agent = { curiosity: 0.2, boredom: 0.8 };
  const controller = installOperationalDriveController(agent);
  const applied = controller.replaceSnapshot(
    "PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE",
    { curiosity: 0.73, boredom: 0.46 },
  );
  assert.deepEqual(applied, { curiosity: 0.73, boredom: 0.46 });
  assert.equal(agent.curiosity, 0.73);
  assert.equal(agent.boredom, 0.46);

  const valid = controller.getDiagnostics();
  assert.equal(valid.sequence, 1);
  assert.equal(valid.counters.explicitWrites, 1);
  assert.equal(valid.counters.acceptedLegacyWrites, 0);
  assert.equal(valid.recentEvents.length, 1);
  assert.deepEqual(
    {
      drive: valid.recentEvents[0].drive,
      source: valid.recentEvents[0].source,
      reason: valid.recentEvents[0].reason,
      operation: valid.recentEvents[0].operation,
      requestedValue: valid.recentEvents[0].requestedValue,
      before: valid.recentEvents[0].before,
      after: valid.recentEvents[0].after,
      status: valid.recentEvents[0].status,
    },
    {
      drive: "curiosity+boredom",
      source: "PersistenceManager.importState.v4-metadata",
      reason: "PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE",
      operation: "snapshot_replace",
      requestedValue: { curiosity: 0.73, boredom: 0.46 },
      before: { curiosity: 0.2, boredom: 0.8 },
      after: { curiosity: 0.73, boredom: 0.46 },
      status: "accepted",
    },
  );

  for (const invalid of [
    null,
    undefined,
    [],
    {},
    { curiosity: 0.6 },
    { curiosity: 0.6, boredom: Number.NaN },
    { curiosity: Number.POSITIVE_INFINITY, boredom: 0.3 },
    { curiosity: -0.01, boredom: 0.3 },
    { curiosity: 0.3, boredom: 1.01 },
  ]) {
    assert.throws(() => controller.replaceSnapshot(
      "PERSISTENCE_MANAGER_IMPORT_STATE_V4_DRIVE_RESTORE",
      invalid,
    ));
    assert.equal(agent.curiosity, 0.73, "invalid snapshot must not partially restore curiosity");
    assert.equal(agent.boredom, 0.46, "invalid snapshot must not partially restore boredom");
  }

  assert.throws(
    () => controller.replaceSnapshot("UNREGISTERED_PERSISTENCE_IMPORT", { curiosity: 0.4, boredom: 0.5 }),
    /Unknown operational drive snapshot reason/,
  );
  const rejected = controller.getDiagnostics();
  assert.equal(rejected.sequence, 1, "invalid or unregistered snapshots must not emit accepted events");
  assert.equal(rejected.counters.explicitWrites, 1);
  assert.equal(rejected.recentEvents.length, 1);
});

test("AgentCore database metadata hydration policies are source-owned dynamic sets", () => {
  const controller = new OperationalDriveController({
    initialValues: { curiosity: 0.2, boredom: 0.1 },
  });

  assert.equal(controller.apply("AGENTCORE_DATABASE_META_CURIOSITY_RESTORE", 0.76), 0.76);
  assert.equal(controller.apply("AGENTCORE_DATABASE_META_BOREDOM_RESTORE", 0.64), 0.64);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(
    events.map(({ drive, source, reason, operation, requestedValue, before, after, status }) => ({
      drive, source, reason, operation, requestedValue, before, after, status,
    })),
    [
      {
        drive: "curiosity",
        source: "AgentCore.boot.database-meta.curiosity",
        reason: "AGENTCORE_DATABASE_META_CURIOSITY_RESTORE",
        operation: "set",
        requestedValue: 0.76,
        before: 0.2,
        after: 0.76,
        status: "accepted",
      },
      {
        drive: "boredom",
        source: "AgentCore.boot.database-meta.boredom",
        reason: "AGENTCORE_DATABASE_META_BOREDOM_RESTORE",
        operation: "set",
        requestedValue: 0.64,
        before: 0.1,
        after: 0.64,
        status: "accepted",
      },
    ],
  );

  for (const [reason, invalid] of [
    ["AGENTCORE_DATABASE_META_CURIOSITY_RESTORE", Number.NaN],
    ["AGENTCORE_DATABASE_META_CURIOSITY_RESTORE", 1.01],
    ["AGENTCORE_DATABASE_META_BOREDOM_RESTORE", Number.NEGATIVE_INFINITY],
    ["AGENTCORE_DATABASE_META_BOREDOM_RESTORE", -0.01],
  ]) {
    assert.throws(() => controller.apply(reason, invalid));
    assert.equal(controller.get("curiosity"), 0.76);
    assert.equal(controller.get("boredom"), 0.64);
  }
  assert.equal(controller.getDiagnostics().sequence, 2, "invalid restored values must not produce accepted source events");
});

test("CognitionManager metaReasoning performs one affective update then one operational snapshot bridge", () => {
  const originalNow = Date.now;
  const originalRandomNext = RNG.next;
  const originalStress = VM.stress;
  const attention = BitIntel.attention;
  const originalAdjustWindowSize = attention.adjustWindowSize;

  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = 0.3;
  emotions.boredom = 0.8;
  emotions.lastTime = 10_000;
  emotions._encodeSomaticSDR(0);
  const initialSomaticBoredom = emotions.state.b[4];

  const agent = {
    curiosity: 0.11,
    boredom: 0.93,
    emotions,
    metaprocess: { metrics: { novelty: 0.2, surprise: 0, coherence: 0.8 } },
    coherence: 0.8,
    energy: 0.9,
    fitness: 0.6,
    entropy: 0.4,
    state: "ONLINE",
    graph: { nodes: new Map(), dirtySet: new Set() },
    knowledge: null,
    truthMaintenanceEngine: null,
    reasoning: null,
    drives: null,
  };
  const controller = installOperationalDriveController(agent);
  const originalUpdate = emotions.update.bind(emotions);
  const originalEncode = emotions._encodeSomaticSDR.bind(emotions);
  let updateCalls = 0;
  let encodeCalls = 0;

  emotions.update = (metrics) => {
    updateCalls += 1;
    return originalUpdate(metrics);
  };
  emotions._encodeSomaticSDR = (dt) => {
    encodeCalls += 1;
    return originalEncode(dt);
  };
  attention.adjustWindowSize = () => {};
  Date.now = () => 10_200;
  RNG.next = () => 1;
  VM.stress = 0;

  const manager = Object.create(CognitionManager.prototype);
  Object.assign(manager, {
    agent,
    _preConflictEntropy: null,
    _lastUnresolvedConflicts: 0,
    _lastGapScanTime: Infinity,
    _lastPlasticityTime: Infinity,
    _isExecutingTask: true,
    _lastTaskExecutionTime: performance.now(),
  });

  try {
    manager.metaReasoning();

    assert.equal(updateCalls, 1, "metaReasoning must update the emotional model exactly once");
    assert.equal(encodeCalls, 1, "only the emotional-model update may re-encode somatic SDR");
    assert.notEqual(emotions.state.b[4], initialSomaticBoredom, "the one affective update should change somatic boredom encoding");

    assert.equal(agent.curiosity, emotions.curiosity);
    assert.equal(agent.boredom, emotions.boredom);
    assert.equal(agent.energy, emotions.energy, "energy remains on its existing non-drive scalar path");

    const diagnostics = controller.getDiagnostics();
    assert.equal(diagnostics.sequence, 1, "the two scalar replacements should be one atomic bridge event");
    assert.equal(diagnostics.counters.explicitWrites, 1);
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0, "metaReasoning must not use legacy setters");
    assert.equal(diagnostics.recentEvents.length, 1);
    assert.equal(diagnostics.recentEvents[0].reason, "AFFECTIVE_STATE_SYNC");
    assert.equal(diagnostics.recentEvents[0].source, "CognitionManager.metaReasoning");
    assert.deepEqual(diagnostics.recentEvents[0].after, {
      curiosity: emotions.curiosity,
      boredom: emotions.boredom,
    });
  } finally {
    Date.now = originalNow;
    RNG.next = originalRandomNext;
    VM.stress = originalStress;
    attention.adjustWindowSize = originalAdjustWindowSize;
    emotions.destroy();
  }
});


test("CognitionManager.escapeStall uses typed reset policies without touching affective state", () => {
  const originalWarn = console.warn;
  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = 0.61;
  emotions.boredom = 0.74;
  emotions._encodeSomaticSDR(0);
  const affectiveBefore = {
    curiosity: emotions.curiosity,
    boredom: emotions.boredom,
    somatic: Array.from(emotions.state.b),
  };
  const agent = {
    curiosity: 0.95,
    boredom: 0.92,
    emotions,
  };
  const controller = installOperationalDriveController(agent);
  const manager = Object.create(CognitionManager.prototype);
  Object.assign(manager, {
    agent,
    _ponderIterator: { index: 3 },
    _isPondering: true,
    _ponderStartTime: 123,
    _ponderContinuationScheduled: true,
    _isExecutingTask: true,
  });
  console.warn = () => {};

  try {
    manager.escapeStall("controller-contract");

    assert.equal(agent.curiosity, 0.5);
    assert.equal(agent.boredom, 0.2);
    assert.equal(emotions.curiosity, affectiveBefore.curiosity);
    assert.equal(emotions.boredom, affectiveBefore.boredom);
    assert.deepEqual(Array.from(emotions.state.b), affectiveBefore.somatic);

    assert.equal(manager._ponderIterator, null);
    assert.equal(manager._isPondering, false);
    assert.equal(manager._ponderStartTime, null);
    assert.equal(manager._ponderContinuationScheduled, false);
    assert.equal(manager._isExecutingTask, false);

    const events = controller.getDiagnostics().recentEvents;
    assert.equal(events.length, 2);
    assert.deepEqual(events.map((event) => event.reason), [
      "COGNITIONMANAGER_ESCAPE_STALL_CURIOSITY",
      "COGNITIONMANAGER_ESCAPE_STALL_BOREDOM",
    ]);
    assert.ok(events.every((event) => event.source === "CognitionManager.escapeStall"));
    assert.deepEqual(events.map((event) => event.operation), ["set", "set"]);
    assert.deepEqual(events.map((event) => event.after), [0.5, 0.2]);
    assert.equal(controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
  } finally {
    console.warn = originalWarn;
    emotions.destroy();
  }
});

test("CognitionManager.escapeStall preserves strict greater-than thresholds and independent drive conditions", () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const atThreshold = { curiosity: 0.8, boredom: 0.8 };
    const atThresholdController = installOperationalDriveController(atThreshold);
    const atThresholdManager = Object.create(CognitionManager.prototype);
    atThresholdManager.agent = atThreshold;
    atThresholdManager.escapeStall("exact-threshold");

    assert.equal(atThreshold.curiosity, 0.8);
    assert.equal(atThreshold.boredom, 0.8);
    assert.equal(atThresholdController.getDiagnostics().sequence, 0);

    const partial = { curiosity: 0.800001, boredom: 0.8 };
    const partialController = installOperationalDriveController(partial);
    const partialManager = Object.create(CognitionManager.prototype);
    partialManager.agent = partial;
    partialManager.escapeStall("curiosity-only");

    assert.equal(partial.curiosity, 0.5);
    assert.equal(partial.boredom, 0.8);
    const events = partialController.getDiagnostics().recentEvents;
    assert.equal(events.length, 1);
    assert.equal(events[0].reason, "COGNITIONMANAGER_ESCAPE_STALL_CURIOSITY");
  } finally {
    console.warn = originalWarn;
  }
});

test("CognitionManager.escapeStall retains its plain-agent compatibility fallback", () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const agent = { curiosity: 0.91, boredom: 0.88 };
    const manager = Object.create(CognitionManager.prototype);
    manager.agent = agent;
    manager.escapeStall("plain-agent-test");
    assert.equal(agent.curiosity, 0.5);
    assert.equal(agent.boredom, 0.2);
  } finally {
    console.warn = originalWarn;
  }
});


function captureLearnSyntaxTask({
  curiosity = 0.6,
  boredom = 0.7,
  successfulReconstructions = 5,
  successIncrement = 1,
  includeSyntaxFlywheel = true,
  useController = true,
  selectedTaskType = "LEARN_SYNTAX",
} = {}) {
  let emotionalUpdateCalls = 0;
  let selectedTask = null;
  let syntaxRuns = 0;

  const agent = {
    curiosity: 0.4,
    boredom: 0.8,
    emotions: {
      update() {
        emotionalUpdateCalls += 1;
        return { curiosity, boredom, energy: 0.9 };
      },
    },
    metaprocess: null,
    coherence: 0.8,
    preservation: 0,
    energy: 0.9,
    fitness: 0.6,
    entropy: 0.4,
    state: "ONLINE",
    graph: { nodes: new Map(), dirtySet: new Set() },
    knowledge: null,
    truthMaintenanceEngine: null,
    reasoning: null,
    drives: null,
    goalManager: null,
  };

  if (includeSyntaxFlywheel) {
    agent.syntaxFlywheel = {
      _lastCycleTime: 0,
      successfulReconstructions,
      async runSyntaxFlywheelCycle() {
        syntaxRuns += 1;
        this.successfulReconstructions += successIncrement;
      },
    };
  }

  const controller = useController
    ? installOperationalDriveController(agent)
    : null;
  const manager = Object.create(CognitionManager.prototype);
  Object.assign(manager, {
    agent,
    _preConflictEntropy: null,
    _lastUnresolvedConflicts: 0,
    _lastGapScanTime: Infinity,
    _lastPlasticityTime: Infinity,
    _isExecutingTask: false,
    _lastTaskExecutionTime: -Infinity,
    _appliedValidationRecords: new WeakSet(),
    _lastPathSphereAbstainAt: -Infinity,
    _lastPathSphereCtxWords: null,
    lastTaskType: "LEARN_SYNTAX",
    expectedROI: 0,
    metrics: { taskPerformance: new Map(), history: [] },
    rl: {
      evaluatePolicy(_state, tasks) {
        selectedTask = tasks.find((task) => task.type === selectedTaskType) || null;
        return selectedTaskType;
      },
    },
  });
  manager._executeCognitiveTask = (task) => {
    selectedTask = task;
  };

  const originalAdjustWindowSize = BitIntel.attention.adjustWindowSize;
  const originalRandomNext = RNG.next;
  const originalStress = VM.stress;
  try {
    BitIntel.attention.adjustWindowSize = () => {};
    RNG.next = () => 1;
    VM.stress = 0;
    manager.metaReasoning();
  } finally {
    BitIntel.attention.adjustWindowSize = originalAdjustWindowSize;
    RNG.next = originalRandomNext;
    VM.stress = originalStress;
  }

  return {
    agent,
    controller,
    manager,
    task: selectedTask,
    get emotionalUpdateCalls() { return emotionalUpdateCalls; },
    get syntaxRuns() { return syntaxRuns; },
  };
}

test("successful LEARN_SYNTAX outcome applies the two source-owned bounded drive deltas", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    successfulReconstructions: 5,
    successIncrement: 1,
  });
  assert.equal(fixture.task?.type, "LEARN_SYNTAX");
  assert.equal(fixture.emotionalUpdateCalls, 1);
  assert.equal(fixture.agent.curiosity, 0.6);
  assert.equal(fixture.agent.boredom, 0.7);

  const result = await fixture.task.action();

  assert.deepEqual(result, { hasProducedOutput: true });
  assert.equal(fixture.syntaxRuns, 1);
  assert.equal(fixture.agent.state, "ONLINE");
  assert.ok(Math.abs(fixture.agent.curiosity - 0.45) < 1e-12);
  assert.ok(Math.abs(fixture.agent.boredom - 0.3) < 1e-12);

  const events = fixture.controller.getDiagnostics().recentEvents;
  assert.equal(events.length, 3);
  assert.equal(events[0].reason, "AFFECTIVE_STATE_SYNC");
  assert.deepEqual(events.slice(1).map((event) => event.reason), [
    "COGNITIONMANAGER_LEARN_SYNTAX_BOREDOM_SATIATION",
    "COGNITIONMANAGER_LEARN_SYNTAX_CURIOSITY_SATIATION",
  ]);
  assert.ok(events.slice(1).every((event) =>
    event.source === "CognitionManager.metaReasoning.LEARN_SYNTAX"
  ));
  assert.deepEqual(events.slice(1).map((event) => event.operation), ["delta", "delta"]);
  assert.deepEqual(events.slice(1).map((event) => event.requestedValue), [-0.4, -0.15]);
  assert.ok(Math.abs(events[1].before - 0.7) < 1e-12);
  assert.ok(Math.abs(events[1].after - 0.3) < 1e-12);
  assert.ok(Math.abs(events[2].before - 0.6) < 1e-12);
  assert.ok(Math.abs(events[2].after - 0.45) < 1e-12);
  assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
});

test("successful LEARN_SYNTAX outcome floors both operational drives at zero", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.1,
    boredom: 0.2,
    successfulReconstructions: 0,
    successIncrement: 1,
  });
  assert.equal(fixture.task?.type, "LEARN_SYNTAX");

  const result = await fixture.task.action();

  assert.deepEqual(result, { hasProducedOutput: true });
  assert.equal(fixture.agent.curiosity, 0);
  assert.equal(fixture.agent.boredom, 0);
  const events = fixture.controller.getDiagnostics().recentEvents.slice(1);
  assert.deepEqual(events.map((event) => event.after), [0, 0]);
  assert.deepEqual(events.map((event) => event.before), [0.2, 0.1]);
});

test("LEARN_SYNTAX does not satiate either drive unless the success counter increases", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    successfulReconstructions: 5,
    successIncrement: 0,
  });
  assert.equal(fixture.task?.type, "LEARN_SYNTAX");

  const result = await fixture.task.action();

  assert.deepEqual(result, { homeostatic: true, deferred: true });
  assert.equal(fixture.syntaxRuns, 1);
  assert.equal(fixture.agent.curiosity, 0.6);
  assert.equal(fixture.agent.boredom, 0.7);
  const events = fixture.controller.getDiagnostics().recentEvents;
  assert.equal(events.length, 1, "only the pre-task affective sync may be recorded");
  assert.equal(events[0].reason, "AFFECTIVE_STATE_SYNC");
  assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
  assert.equal(fixture.agent.state, "ONLINE");
});

test("LEARN_SYNTAX without a callable SyntaxFlywheel defers without changing drives", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    includeSyntaxFlywheel: false,
  });
  assert.equal(fixture.task?.type, "LEARN_SYNTAX");

  const result = await fixture.task.action();

  assert.deepEqual(result, { homeostatic: true, deferred: true });
  assert.equal(fixture.agent.curiosity, 0.6);
  assert.equal(fixture.agent.boredom, 0.7);
  assert.equal(fixture.controller.getDiagnostics().recentEvents.length, 1);
  assert.equal(fixture.agent.state, "ONLINE");
});

test("LEARN_SYNTAX keeps the bounded plain-agent fallback for controller-free test doubles", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    useController: false,
  });
  assert.equal(fixture.task?.type, "LEARN_SYNTAX");

  const result = await fixture.task.action();

  assert.deepEqual(result, { hasProducedOutput: true });
  assert.ok(Math.abs(fixture.agent.curiosity - 0.45) < 1e-12);
  assert.ok(Math.abs(fixture.agent.boredom - 0.3) < 1e-12);
  assert.equal(fixture.agent.state, "ONLINE");
});


test("EXPLORE_AUTONOMIC applies typed pulses then runs the real AgentCore autonomic transition", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    selectedTaskType: "EXPLORE_AUTONOMIC",
  });
  assert.equal(fixture.task?.type, "EXPLORE_AUTONOMIC");
  assert.equal(fixture.agent.curiosity, 0.6);
  assert.equal(fixture.agent.boredom, 0.7);

  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = 0.55;
  emotions.boredom = 0.45;
  emotions._encodeSomaticSDR(0);
  const emotionalSnapshot = {
    curiosity: emotions.curiosity,
    boredom: emotions.boredom,
    somatic: Array.from(emotions.state.b),
  };
  fixture.agent.emotions = emotions;
  fixture.agent.ctxSDR = { entropy: () => 0.1 };
  fixture.agent._lastSensorySweepAt = Date.now();
  fixture.agent._sensorySweepInFlight = false;
  fixture.agent.swarm = { hasActivePeers: () => false };
  fixture.agent.reasoning = null;
  let autonomicCalls = 0;
  let stateAtAutonomic = null;
  let drivesAtAutonomic = null;
  fixture.agent._autonomic = function () {
    autonomicCalls += 1;
    stateAtAutonomic = this.state;
    drivesAtAutonomic = { curiosity: this.curiosity, boredom: this.boredom };
    return AgentCore.prototype._autonomic.call(this);
  };

  const originalPrune = autobiographicalMemory.prune;
  const originalRandomNext = RNG.next;
  autobiographicalMemory.prune = () => {};
  RNG.next = () => 1;

  try {
    const result = await fixture.task.action();

    assert.deepEqual(result, { homeostatic: true });
    assert.equal(autonomicCalls, 1, "the explore task must invoke AgentCore._autonomic exactly once");
    assert.equal(stateAtAutonomic, "EXPLORING");
    assert.ok(Math.abs(drivesAtAutonomic.curiosity - 0.9) < 1e-12);
    assert.ok(Math.abs(drivesAtAutonomic.boredom - 0.3) < 1e-12);
    assert.ok(Math.abs(fixture.agent.curiosity - 0.865) < 1e-12);
    assert.ok(Math.abs(fixture.agent.boredom - 0.4) < 1e-12);
    assert.equal(fixture.agent.state, "ONLINE");

    assert.equal(emotions.curiosity, emotionalSnapshot.curiosity);
    assert.equal(emotions.boredom, emotionalSnapshot.boredom);
    assert.deepEqual(Array.from(emotions.state.b), emotionalSnapshot.somatic);

    const events = fixture.controller.getDiagnostics().recentEvents;
    assert.equal(events.length, 5);
    assert.equal(events[0].reason, "AFFECTIVE_STATE_SYNC");
    assert.deepEqual(events.slice(1).map((event) => event.reason), [
      "COGNITIONMANAGER_EXPLORE_AUTONOMIC_CURIOSITY_PULSE",
      "COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION",
      "AGENTCORE_AUTONOMIC_CURIOSITY_EWMA",
      "AGENTCORE_AUTONOMIC_BOREDOM_BUILD",
    ]);
    assert.deepEqual(events.slice(1).map((event) => event.operation), [
      "delta",
      "delta",
      "ewma",
      "delta",
    ]);
    assert.deepEqual(events.slice(1).map((event) => event.source), [
      "CognitionManager.metaReasoning.EXPLORE_AUTONOMIC",
      "CognitionManager.metaReasoning.EXPLORE_AUTONOMIC",
      "AgentCore._autonomic",
      "AgentCore._autonomic",
    ]);
    assert.deepEqual(events.slice(1).map((event) => event.requestedValue), [
      0.3,
      -0.4,
      0.2,
      0.1,
    ]);
    assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
  } finally {
    autobiographicalMemory.prune = originalPrune;
    RNG.next = originalRandomNext;
    emotions.destroy();
  }
});

test("EXPLORE_AUTONOMIC pulses retain the original one-sided ceiling and floor", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.85,
    boredom: 0.2,
    selectedTaskType: "EXPLORE_AUTONOMIC",
  });
  fixture.agent._autonomic = async () => {};
  const result = await fixture.task.action();

  assert.deepEqual(result, { homeostatic: true });
  assert.equal(fixture.agent.curiosity, 1);
  assert.equal(fixture.agent.boredom, 0);
  const events = fixture.controller.getDiagnostics().recentEvents;
  assert.deepEqual(events.slice(1).map((event) => event.after), [1, 0]);
  assert.deepEqual(events.slice(1).map((event) => event.before), [0.85, 0.2]);
  assert.deepEqual(events.slice(1).map((event) => event.requestedValue), [0.3, -0.4]);
  assert.equal(fixture.agent.state, "ONLINE");
});

test("EXPLORE_AUTONOMIC retains the bounded controller-free fallback", async () => {
  const fixture = captureLearnSyntaxTask({
    curiosity: 0.6,
    boredom: 0.7,
    useController: false,
    selectedTaskType: "EXPLORE_AUTONOMIC",
  });
  fixture.agent._autonomic = async () => {};
  const result = await fixture.task.action();

  assert.deepEqual(result, { homeostatic: true });
  assert.ok(Math.abs(fixture.agent.curiosity - 0.9) < 1e-12);
  assert.ok(Math.abs(fixture.agent.boredom - 0.3) < 1e-12);
  assert.equal(fixture.agent.state, "ONLINE");
});


function makeMetaprocessNoveltyFixture({
  curiosity = 0.4,
  boredom = 0.23,
  novelty = 0,
  emotionalCuriosity = 0.65,
  useController = true,
} = {}) {
  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = emotionalCuriosity;
  emotions.boredom = 0.37;
  emotions.stress = 0;
  emotions._encodeSomaticSDR(0);
  const emotionalSnapshot = {
    curiosity: emotions.curiosity,
    boredom: emotions.boredom,
    stress: emotions.stress,
    somatic: Array.from(emotions.state.b),
  };
  const agent = { curiosity, boredom, emotions };
  const controller = useController ? installOperationalDriveController(agent) : null;
  const metaprocess = Object.create(MetaprocessController.prototype);
  Object.assign(metaprocess, {
    agent,
    metrics: { novelty, entropy: 0.5 },
    thresholds: {
      noveltyLow: 0.08,
      noveltyHigh: 0.25,
      entropyHigh: 0.85,
      entropyLow: 0.15,
    },
  });
  return { agent, emotions, controller, metaprocess, emotionalSnapshot };
}

function withStableMetaprocessLearningRate(fn) {
  const originalLearningRate = BitIntel.learningRate;
  BitIntel.learningRate = 0.08;
  try {
    return fn();
  } finally {
    BitIntel.learningRate = originalLearningRate;
  }
}

test("MetaprocessController low-novelty tuning uses its typed +0.05 operational policy", () => {
  const fixture = makeMetaprocessNoveltyFixture({ curiosity: 0.4, novelty: 0.02 });
  try {
    withStableMetaprocessLearningRate(() => fixture.metaprocess._tuneHyperparameters());

    assert.ok(Math.abs(fixture.agent.curiosity - 0.45) < 1e-12);
    assert.equal(fixture.agent.boredom, 0.23);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.equal(fixture.emotions.boredom, fixture.emotionalSnapshot.boredom);
    assert.equal(fixture.emotions.stress, fixture.emotionalSnapshot.stress);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);

    const diagnostics = fixture.controller.getDiagnostics();
    assert.equal(diagnostics.sequence, 1);
    assert.equal(diagnostics.counters.explicitWrites, 1);
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
    const event = diagnostics.recentEvents[0];
    assert.equal(event.reason, "METAPROCESS_TUNE_CURIOSITY_LOW_NOVELTY");
    assert.equal(event.source, "MetaprocessController._tuneHyperparameters");
    assert.equal(event.operation, "delta");
    assert.equal(event.requestedValue, 0.05);
    assert.equal(event.before, 0.4);
    assert.ok(Math.abs(event.after - 0.45) < 1e-12);
    assert.equal(event.fallbackApplied, undefined);
  } finally {
    fixture.emotions.destroy();
  }
});

test("MetaprocessController high-novelty tuning preserves its 0.1 output floor", () => {
  const fixture = makeMetaprocessNoveltyFixture({ curiosity: 0.12, novelty: 0.95 });
  try {
    withStableMetaprocessLearningRate(() => fixture.metaprocess._tuneHyperparameters());

    assert.equal(fixture.agent.curiosity, 0.1);
    assert.equal(fixture.agent.boredom, 0.23);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);

    const event = fixture.controller.getDiagnostics().recentEvents[0];
    assert.equal(event.reason, "METAPROCESS_TUNE_CURIOSITY_HIGH_NOVELTY");
    assert.equal(event.source, "MetaprocessController._tuneHyperparameters");
    assert.equal(event.operation, "delta");
    assert.equal(event.requestedValue, -0.05);
    assert.equal(event.before, 0.12);
    assert.equal(event.after, 0.1);
    assert.equal(event.fallbackApplied, undefined);
    assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
  } finally {
    fixture.emotions.destroy();
  }
});

test("Metaprocess novelty policies preserve the original falsy-curiosity 0.5 calculation base", () => {
  const low = makeMetaprocessNoveltyFixture({ curiosity: 0, novelty: 0.01 });
  const high = makeMetaprocessNoveltyFixture({ curiosity: 0, novelty: 0.9 });
  try {
    withStableMetaprocessLearningRate(() => {
      low.metaprocess._tuneHyperparameters();
      high.metaprocess._tuneHyperparameters();
    });

    assert.ok(Math.abs(low.agent.curiosity - 0.55) < 1e-12);
    assert.ok(Math.abs(high.agent.curiosity - 0.45) < 1e-12);

    const lowEvent = low.controller.getDiagnostics().recentEvents[0];
    assert.equal(lowEvent.reason, "METAPROCESS_TUNE_CURIOSITY_LOW_NOVELTY");
    assert.equal(lowEvent.before, 0);
    assert.equal(lowEvent.calculationBase, 0.5);
    assert.equal(lowEvent.fallbackApplied, true);
    assert.equal(lowEvent.requestedValue, 0.05);
    assert.ok(Math.abs(lowEvent.after - 0.55) < 1e-12);

    const highEvent = high.controller.getDiagnostics().recentEvents[0];
    assert.equal(highEvent.reason, "METAPROCESS_TUNE_CURIOSITY_HIGH_NOVELTY");
    assert.equal(highEvent.before, 0);
    assert.equal(highEvent.calculationBase, 0.5);
    assert.equal(highEvent.fallbackApplied, true);
    assert.equal(highEvent.requestedValue, -0.05);
    assert.ok(Math.abs(highEvent.after - 0.45) < 1e-12);
    assert.equal(low.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(high.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);

    // The fallback belongs only to the metaprocess policies. An ordinary
    // operational delta from zero still starts from zero.
    const ordinaryZeroBaseline = new OperationalDriveController({
      initialValues: { curiosity: 0 },
    });
    assert.ok(Math.abs(
      ordinaryZeroBaseline.apply("COGNITIONMANAGER_EXPLORE_AUTONOMIC_CURIOSITY_PULSE") - 0.3,
    ) < 1e-12);
    assert.equal(ordinaryZeroBaseline.getDiagnostics().recentEvents[0].fallbackApplied, undefined);
  } finally {
    low.emotions.destroy();
    high.emotions.destroy();
  }
});

test("Metaprocess novelty policies retain one-sided upper/lower bounds", () => {
  const lowAtCeiling = makeMetaprocessNoveltyFixture({ curiosity: 1, novelty: 0 });
  const highAtFloor = makeMetaprocessNoveltyFixture({ curiosity: 0.1, novelty: 0.99 });
  try {
    withStableMetaprocessLearningRate(() => {
      lowAtCeiling.metaprocess._tuneHyperparameters();
      highAtFloor.metaprocess._tuneHyperparameters();
    });

    assert.equal(lowAtCeiling.agent.curiosity, 1);
    assert.equal(highAtFloor.agent.curiosity, 0.1);
    assert.equal(lowAtCeiling.controller.getDiagnostics().recentEvents[0].after, 1);
    assert.equal(highAtFloor.controller.getDiagnostics().recentEvents[0].after, 0.1);
  } finally {
    lowAtCeiling.emotions.destroy();
    highAtFloor.emotions.destroy();
  }
});

test("Metaprocess novelty tuner keeps strict thresholds and plain-agent fallback", () => {
  const atLowThreshold = makeMetaprocessNoveltyFixture({ curiosity: 0.4, novelty: 0.08 });
  const atHighThreshold = makeMetaprocessNoveltyFixture({ curiosity: 0.4, novelty: 0.25 });
  const plainLow = makeMetaprocessNoveltyFixture({ curiosity: 0, novelty: 0.01, useController: false });
  const plainHigh = makeMetaprocessNoveltyFixture({ curiosity: 0, novelty: 0.9, useController: false });
  try {
    withStableMetaprocessLearningRate(() => {
      atLowThreshold.metaprocess._tuneHyperparameters();
      atHighThreshold.metaprocess._tuneHyperparameters();
      plainLow.metaprocess._tuneHyperparameters();
      plainHigh.metaprocess._tuneHyperparameters();
    });

    assert.equal(atLowThreshold.agent.curiosity, 0.4);
    assert.equal(atHighThreshold.agent.curiosity, 0.4);
    assert.equal(atLowThreshold.controller.getDiagnostics().sequence, 0);
    assert.equal(atHighThreshold.controller.getDiagnostics().sequence, 0);
    assert.ok(Math.abs(plainLow.agent.curiosity - 0.55) < 1e-12);
    assert.ok(Math.abs(plainHigh.agent.curiosity - 0.45) < 1e-12);
  } finally {
    atLowThreshold.emotions.destroy();
    atHighThreshold.emotions.destroy();
    plainLow.emotions.destroy();
    plainHigh.emotions.destroy();
  }
});


function makeWorkingMemoryNoveltyPulseFixture({
  curiosity = 0.4,
  boredom = 0.23,
  novelty = 0.6,
  useController = true,
  includeGoalManager = true,
} = {}) {
  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = 0.63;
  emotions.boredom = 0.41;
  emotions.stress = 0;
  emotions._encodeSomaticSDR(0);
  const emotionalSnapshot = {
    curiosity: emotions.curiosity,
    boredom: emotions.boredom,
    stress: emotions.stress,
    somatic: Array.from(emotions.state.b),
  };
  const agent = { curiosity, boredom, emotions };
  if (includeGoalManager) {
    agent.goalManager = {
      addGoal: async () => ({ id: "novelty-goal" }),
    };
  }
  const controller = useController
    ? installOperationalDriveController(agent)
    : null;
  const workingMemory = Object.create(WorkingMemory.prototype);
  Object.assign(workingMemory, {
    noveltyBuffer: [{
      lbl: "quantization",
      novelty,
      sdr: SDR.simHash("quantization"),
      flags: 0,
    }],
    lastNoveltyEvaluationTime: 0,
    noveltyDebounceMs: 1500,
    _noveltyCycleIdx: 0,
    contextSDR: null,
  });
  return { agent, emotions, controller, workingMemory, emotionalSnapshot };
}

test("WorkingMemory high-information novelty pulse is logged before goal synthesis and async admission", async () => {
  const fixture = makeWorkingMemoryNoveltyPulseFixture({ curiosity: 0.4, novelty: 0.6 });
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  const originalSynthesize = NaturalLanguageSynthesizer.synthesizeGoalImperative;
  const order = [];
  let resolveAdmission;
  let admissionSettled = false;
  const admissionPromise = new Promise((resolve) => {
    resolveAdmission = resolve;
  });
  const controller = fixture.controller;
  const agent = fixture.agent;

  globalThis.window = { Octopus: agent };
  NaturalLanguageSynthesizer.synthesizeGoalImperative = (concept) => {
    order.push({
      step: "synthesize",
      curiosity: agent.curiosity,
      sequence: controller.getDiagnostics().sequence,
    });
    return "Investigate " + concept;
  };
  agent.goalManager.addGoal = (description, priority) => {
    order.push({
      step: "addGoal",
      description,
      priority,
      curiosity: agent.curiosity,
      sequence: controller.getDiagnostics().sequence,
    });
    admissionPromise.then(() => { admissionSettled = true; });
    return admissionPromise;
  };

  try {
    fixture.workingMemory.processNoveltyCloud(true);

    assert.ok(Math.abs(agent.curiosity - 0.5) < 1e-12);
    assert.deepEqual(order.map((event) => event.step), ["synthesize", "addGoal"]);
    assert.ok(order.every((event) => event.curiosity === agent.curiosity));
    assert.ok(order.every((event) => event.sequence === 1), "the drive pulse must precede synthesis and addGoal");
    assert.equal(order[1].priority, 0.72);
    assert.equal(order[1].description, "Investigate quantization");
    assert.equal(admissionSettled, false, "processNoveltyCloud must not await async goal admission");

    const diagnostics = controller.getDiagnostics();
    assert.equal(diagnostics.sequence, 1);
    assert.equal(diagnostics.counters.explicitWrites, 1);
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
    const event = diagnostics.recentEvents[0];
    assert.equal(event.reason, "WORKING_MEMORY_NOVELTY_CURIOSITY_PULSE");
    assert.equal(event.source, "WorkingMemory.processNoveltyCloud");
    assert.equal(event.operation, "delta");
    assert.equal(event.requestedValue, 0.1);
    assert.equal(event.before, 0.4);
    assert.ok(Math.abs(event.after - 0.5) < 1e-12);
    assert.equal(event.fallbackApplied, undefined);

    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.equal(fixture.emotions.boredom, fixture.emotionalSnapshot.boredom);
    assert.equal(fixture.emotions.stress, fixture.emotionalSnapshot.stress);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);

    resolveAdmission("admitted");
    await admissionPromise;
    await Promise.resolve();
    assert.equal(admissionSettled, true);
    assert.ok(Math.abs(agent.curiosity - 0.5) < 1e-12, "later admission completion must not reapply the pulse");
  } finally {
    NaturalLanguageSynthesizer.synthesizeGoalImperative = originalSynthesize;
    if (originalWindowPresent) globalThis.window = originalWindow;
    else delete globalThis.window;
    fixture.emotions.destroy();
  }
});

test("WorkingMemory novelty pulse preserves the legacy falsy-curiosity 0.5 calculation base", () => {
  const fixture = makeWorkingMemoryNoveltyPulseFixture({ curiosity: 0, novelty: 0.6 });
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  const originalSynthesize = NaturalLanguageSynthesizer.synthesizeGoalImperative;
  globalThis.window = { Octopus: fixture.agent };
  NaturalLanguageSynthesizer.synthesizeGoalImperative = (concept) => "Investigate " + concept;
  try {
    fixture.workingMemory.processNoveltyCloud(true);

    assert.ok(Math.abs(fixture.agent.curiosity - 0.6) < 1e-12);
    const event = fixture.controller.getDiagnostics().recentEvents[0];
    assert.equal(event.reason, "WORKING_MEMORY_NOVELTY_CURIOSITY_PULSE");
    assert.equal(event.before, 0);
    assert.equal(event.calculationBase, 0.5);
    assert.equal(event.fallbackApplied, true);
    assert.equal(event.requestedValue, 0.1);
    assert.ok(Math.abs(event.after - 0.6) < 1e-12);
    assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);
  } finally {
    NaturalLanguageSynthesizer.synthesizeGoalImperative = originalSynthesize;
    if (originalWindowPresent) globalThis.window = originalWindow;
    else delete globalThis.window;
    fixture.emotions.destroy();
  }
});

test("WorkingMemory novelty pulse preserves its 1.0 ceiling and strict infoGain threshold", () => {
  const atCeiling = makeWorkingMemoryNoveltyPulseFixture({ curiosity: 0.95, novelty: 0.6 });
  const atThreshold = makeWorkingMemoryNoveltyPulseFixture({ curiosity: 0.4, novelty: 0.5 });
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  const originalSynthesize = NaturalLanguageSynthesizer.synthesizeGoalImperative;
  globalThis.window = { Octopus: atCeiling.agent };
  NaturalLanguageSynthesizer.synthesizeGoalImperative = (concept) => "Investigate " + concept;
  try {
    atCeiling.workingMemory.processNoveltyCloud(true);
    assert.equal(atCeiling.agent.curiosity, 1);
    assert.equal(atCeiling.controller.getDiagnostics().recentEvents[0].after, 1);

    globalThis.window = { Octopus: atThreshold.agent };
    atThreshold.workingMemory.processNoveltyCloud(true);
    assert.equal(atThreshold.agent.curiosity, 0.4);
    assert.equal(atThreshold.controller.getDiagnostics().sequence, 0,
      "infoGain exactly 0.70 must not pass the strict greater-than threshold");
  } finally {
    NaturalLanguageSynthesizer.synthesizeGoalImperative = originalSynthesize;
    if (originalWindowPresent) globalThis.window = originalWindow;
    else delete globalThis.window;
    atCeiling.emotions.destroy();
    atThreshold.emotions.destroy();
  }
});

test("WorkingMemory high-information candidate does not pulse without callable goal admission or above-threshold gain", () => {
  const noGoalManager = makeWorkingMemoryNoveltyPulseFixture({
    curiosity: 0.4, novelty: 0.6, includeGoalManager: false,
  });
  const lowGain = makeWorkingMemoryNoveltyPulseFixture({ curiosity: 0.4, novelty: 0.3 });
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  globalThis.window = { Octopus: noGoalManager.agent };
  try {
    noGoalManager.workingMemory.processNoveltyCloud(true);
    assert.equal(noGoalManager.agent.curiosity, 0.4);
    assert.equal(noGoalManager.controller.getDiagnostics().sequence, 0);

    globalThis.window = { Octopus: lowGain.agent };
    lowGain.workingMemory.processNoveltyCloud(true);
    assert.equal(lowGain.agent.curiosity, 0.4);
    assert.equal(lowGain.controller.getDiagnostics().sequence, 0);
  } finally {
    if (originalWindowPresent) globalThis.window = originalWindow;
    else delete globalThis.window;
    noGoalManager.emotions.destroy();
    lowGain.emotions.destroy();
  }
});

test("WorkingMemory novelty pulse retains the controller-free legacy fallback", () => {
  const fixture = makeWorkingMemoryNoveltyPulseFixture({
    curiosity: 0, novelty: 0.6, useController: false,
  });
  const originalWindowPresent = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const originalWindow = globalThis.window;
  const originalSynthesize = NaturalLanguageSynthesizer.synthesizeGoalImperative;
  globalThis.window = { Octopus: fixture.agent };
  NaturalLanguageSynthesizer.synthesizeGoalImperative = (concept) => "Investigate " + concept;
  try {
    fixture.workingMemory.processNoveltyCloud(true);
    assert.ok(Math.abs(fixture.agent.curiosity - 0.6) < 1e-12);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.equal(fixture.emotions.boredom, fixture.emotionalSnapshot.boredom);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);
  } finally {
    NaturalLanguageSynthesizer.synthesizeGoalImperative = originalSynthesize;
    if (originalWindowPresent) globalThis.window = originalWindow;
    else delete globalThis.window;
    fixture.emotions.destroy();
  }
});


function makeKnowledgeWebForageFixture({
  curiosity = 0.6,
  boredom = 0.23,
  coherence = 0.6,
  graphSize = 100,
  useController = true,
  includeActionStream = true,
} = {}) {
  const emotions = new BitwiseEmotionalModel();
  emotions.curiosity = 0.63;
  emotions.boredom = 0.41;
  emotions.stress = 0.12;
  emotions._encodeSomaticSDR(0);
  const emotionalSnapshot = {
    curiosity: emotions.curiosity,
    boredom: emotions.boredom,
    stress: emotions.stress,
    somatic: Array.from(emotions.state.b),
  };
  const events = [];
  const agent = {
    curiosity,
    boredom,
    coherence,
    emotions,
    graph: { nodes: { size: graphSize } },
    ingest(...args) {
      events.push({
        type: "ingest",
        args,
        curiosity: this.curiosity,
        sequence: this.operationalDriveController?.getDiagnostics().sequence ?? null,
      });
    },
  };
  if (includeActionStream) {
    agent.actionStream = {
      _ingestEmpiricalActionOutcome(...args) {
        events.push({
          type: "action-outcome",
          args,
          curiosity: agent.curiosity,
          sequence: agent.operationalDriveController?.getDiagnostics().sequence ?? null,
        });
      },
    };
  }
  const controller = useController
    ? installOperationalDriveController(agent)
    : null;
  const manager = Object.create(KnowledgeManager.prototype);
  manager.agent = agent;
  return { agent, emotions, controller, manager, events, emotionalSnapshot };
}

async function flushKnowledgeForageMicrotask() {
  await Promise.resolve();
  await Promise.resolve();
}

test("KnowledgeManager successful web forage records external side effects before one operational satiation event", async () => {
  const fixture = makeKnowledgeWebForageFixture({
    curiosity: 0.6,
    boredom: 0.23,
    coherence: 0.6,
  });
  const originalUse = ToolForge.use;
  const response = "[Search Results for quantum]\nQuantum mechanics describes the behavior of matter and energy at atomic scales.";
  let toolCalls = 0;
  ToolForge.use = async (name, args) => {
    toolCalls += 1;
    assert.equal(name, "web_search");
    assert.equal(args, "quantum");
    return response;
  };

  try {
    fixture.manager.autonomousWebForage("quantum");
    await flushKnowledgeForageMicrotask();

    assert.equal(toolCalls, 1);
    assert.deepEqual(fixture.events.map((event) => event.type), ["ingest", "action-outcome"]);
    assert.ok(fixture.events.every((event) => event.sequence === 0),
      "world-fact ingestion and action feedback must precede the satiation policy");
    assert.ok(fixture.events.every((event) => event.curiosity === 0.6));
    assert.ok(fixture.events[0].args[0].includes("Quantum mechanics describes"));
    assert.equal(fixture.events[0].args[1], 0.85);
    assert.equal(fixture.events[0].args[2], 0);
    assert.equal(fixture.events[0].args[3].provenance, "world_fact");
    assert.equal(fixture.events[1].args[0].tool, "web_search");
    assert.equal(fixture.events[1].args[0].args, "quantum");
    assert.equal(fixture.events[1].args[2], true);

    assert.ok(Math.abs(fixture.agent.curiosity - 0.4) < 1e-12);
    assert.ok(Math.abs(fixture.agent.coherence - 0.7) < 1e-12);
    assert.equal(fixture.agent.boredom, 0.23);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.equal(fixture.emotions.boredom, fixture.emotionalSnapshot.boredom);
    assert.equal(fixture.emotions.stress, fixture.emotionalSnapshot.stress);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);

    const diagnostics = fixture.controller.getDiagnostics();
    assert.equal(diagnostics.sequence, 1);
    assert.equal(diagnostics.counters.explicitWrites, 1);
    assert.equal(diagnostics.counters.acceptedLegacyWrites, 0);
    assert.equal(diagnostics.recentEvents[0].reason, "KNOWLEDGE_MANAGER_WEB_FORAGE_CURIOSITY_SATIATION");
    assert.equal(diagnostics.recentEvents[0].source, "KnowledgeManager.autonomousWebForage");
    assert.equal(diagnostics.recentEvents[0].operation, "delta");
    assert.equal(diagnostics.recentEvents[0].requestedValue, -0.2);
    assert.equal(diagnostics.recentEvents[0].before, 0.6);
    assert.ok(Math.abs(diagnostics.recentEvents[0].after - 0.4) < 1e-12);
  } finally {
    ToolForge.use = originalUse;
    fixture.emotions.destroy();
  }
});

test("KnowledgeManager successful web forage preserves the curiosity zero floor and coherence ceiling", async () => {
  const fixture = makeKnowledgeWebForageFixture({
    curiosity: 0.1,
    coherence: 0.95,
    includeActionStream: false,
  });
  const originalUse = ToolForge.use;
  ToolForge.use = async () => "[Search Results for quantum]\nQuantum mechanics describes a physical theory.";

  try {
    fixture.manager.autonomousWebForage("quantum");
    await flushKnowledgeForageMicrotask();

    assert.equal(fixture.agent.curiosity, 0);
    assert.equal(fixture.agent.coherence, 1);
    const event = fixture.controller.getDiagnostics().recentEvents[0];
    assert.equal(event.reason, "KNOWLEDGE_MANAGER_WEB_FORAGE_CURIOSITY_SATIATION");
    assert.equal(event.before, 0.1);
    assert.equal(event.after, 0);
    assert.equal(event.requestedValue, -0.2);
  } finally {
    ToolForge.use = originalUse;
    fixture.emotions.destroy();
  }
});

test("KnowledgeManager fault, short and non-string search responses do not satiate curiosity", async () => {
  const responses = [
    "Fault: provider unavailable",
    "short",
    null,
    { result: "not a string" },
  ];
  const originalUse = ToolForge.use;
  try {
    for (const response of responses) {
      const fixture = makeKnowledgeWebForageFixture({
        curiosity: 0.6,
        coherence: 0.6,
      });
      ToolForge.use = async () => response;

      fixture.manager.autonomousWebForage("quantum");
      await flushKnowledgeForageMicrotask();

      assert.equal(fixture.agent.curiosity, 0.6);
      assert.equal(fixture.agent.coherence, 0.6);
      assert.equal(fixture.controller.getDiagnostics().sequence, 0);
      assert.equal(fixture.controller.getDiagnostics().counters.acceptedLegacyWrites, 0);
      assert.equal(fixture.events.length, 0);
      assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
      assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);
      fixture.emotions.destroy();
    }
  } finally {
    ToolForge.use = originalUse;
  }
});

test("KnowledgeManager topic and graph guards still reject web forage before tool use", () => {
  const originalUse = ToolForge.use;
  let toolCalls = 0;
  ToolForge.use = async () => {
    toolCalls += 1;
    return "[Search Results] valid response longer than ten characters";
  };
  const fixtures = [
    { topic: "quantum.js", graphSize: 10 },
    { topic: "quantum mechanics", graphSize: 10 },
    { topic: "bad{topic}", graphSize: 10 },
    { topic: "quantum", graphSize: 15001 },
    { topic: "the", graphSize: 10 },
  ];
  const made = [];
  try {
    for (const item of fixtures) {
      const fixture = makeKnowledgeWebForageFixture({
        curiosity: 0.6,
        coherence: 0.6,
        graphSize: item.graphSize,
      });
      made.push(fixture);
      fixture.manager.autonomousWebForage(item.topic);
    }
    assert.equal(toolCalls, 0);
    for (const fixture of made) {
      assert.equal(fixture.agent.curiosity, 0.6);
      assert.equal(fixture.agent.coherence, 0.6);
      assert.equal(fixture.controller.getDiagnostics().sequence, 0);
    }
  } finally {
    ToolForge.use = originalUse;
    for (const fixture of made) fixture.emotions.destroy();
  }
});

test("KnowledgeManager successful web forage retains the controller-free legacy fallback", async () => {
  const fixture = makeKnowledgeWebForageFixture({
    curiosity: 0.6,
    coherence: 0.6,
    useController: false,
  });
  const originalUse = ToolForge.use;
  ToolForge.use = async () => "[Search Results for quantum]\nQuantum mechanics describes a physical theory.";

  try {
    fixture.manager.autonomousWebForage("quantum");
    await flushKnowledgeForageMicrotask();

    assert.ok(Math.abs(fixture.agent.curiosity - 0.4) < 1e-12);
    assert.ok(Math.abs(fixture.agent.coherence - 0.7) < 1e-12);
    assert.equal(fixture.emotions.curiosity, fixture.emotionalSnapshot.curiosity);
    assert.equal(fixture.emotions.boredom, fixture.emotionalSnapshot.boredom);
    assert.deepEqual(Array.from(fixture.emotions.state.b), fixture.emotionalSnapshot.somatic);
  } finally {
    ToolForge.use = originalUse;
    fixture.emotions.destroy();
  }
});
