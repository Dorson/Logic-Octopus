import test from "node:test";
import assert from "node:assert/strict";

import { AgentCore } from "../src/agent/AgentCore.js";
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
  agent.curiosity = 0.1;
  const lowCuriosityRecovery = controller.apply("AGENTCORE_AUTONOMIC_CURIOSITY_EWMA", 0.2);
  assert.ok(Math.abs(lowCuriosityRecovery - 0.105) < 1e-12);

  const events = controller.getDiagnostics().recentEvents;
  assert.deepEqual(events.slice(-4).map((event) => event.reason), [
    "AGENTCORE_AUTONOMIC_CURIOSITY_EWMA",
    "AGENTCORE_AUTONOMIC_BOREDOM_BUILD",
    "AGENTCORE_AUTONOMIC_BOREDOM_DECAY",
    "AGENTCORE_AUTONOMIC_CURIOSITY_EWMA",
  ]);
  assert.deepEqual(events.slice(-4).map((event) => event.source), [
    "AgentCore._autonomic",
    "AgentCore._autonomic",
    "AgentCore._autonomic",
    "AgentCore._autonomic",
  ]);
  assert.deepEqual(events.slice(-4).map((event) => event.operation), ["ewma", "delta", "delta", "ewma"]);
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
