import assert from "node:assert/strict";
import test from "node:test";
import {
  INGEST_PROVENANCE,
  isTelemetryPayload,
  isSyntheticGoalBoilerplate,
  extractWorldFactsFromToolResult,
  extractCanonicalTopic,
} from "../src/cognition/ProvenanceGate.js";

test("Quarantines explicit system telemetry and multi-line env_explore envelopes while preserving user discourse", () => {
  assert.equal(isTelemetryPayload("Any string", { provenance: INGEST_PROVENANCE.SYSTEM_TELEMETRY }), true);
  assert.equal(
    isTelemetryPayload("Observation from env_explore: Time: 2026-12-15\nUserAgent: Mozilla/5.0 HeadlessChrome"),
    true
  );
  assert.equal(
    isTelemetryPayload("Time: 2026-12-15T23:00:00Z\nUserAgent: Mozilla/5.0 AppleWebKit/537.36\nMemory Limit: 25000\nVFS Files: 7"),
    true
  );
  // Intentional user sentence mentioning browser technologies must pass cleanly
  assert.equal(
    isTelemetryPayload("Mozilla HeadlessChrome renders WebRTC connections cleanly on Linux.", {
      provenance: INGEST_PROVENANCE.USER_INPUT,
    }),
    false
  );
  assert.equal(
    isTelemetryPayload("Mozilla HeadlessChrome renders WebRTC connections cleanly on Linux."),
    false
  );
});

test("extractWorldFactsFromToolResult strips internal graph/VFS prefixes and Wikipedia formatting chrome", () => {
  const raw = [
    '[Search Results for "understanding"]:',
    '- [Wikipedia] "Understanding": A psychological process related to an abstract or physical object. (https://en.wikipedia.org/wiki/Understanding)',
    '- [Internal Graph Knowledge]: [Belief] (Belief: 85%)',
    '- [VFS Storage Files]: /memory/logs.txt',
  ].join("\n");

  const facts = extractWorldFactsFromToolResult("web_search", raw);
  assert.ok(facts.includes("Understanding: A psychological process"));
  assert.ok(!facts.includes("Internal Graph Knowledge"));
  assert.ok(!facts.includes("VFS Storage Files"));
  assert.ok(!facts.includes("https://"));
  assert.equal(extractWorldFactsFromToolResult("env_explore", "UserAgent: Mozilla"), "");
});

test("extractCanonicalTopic unwraps templates, fallback wrappers, and analogy prefixes cleanly", () => {
  assert.equal(
    extractCanonicalTopic("Synthesize the memory consolidation gates within understanding"),
    "understanding"
  );
  assert.equal(
    extractCanonicalTopic('Search web knowledge for fallback information on "Reconcile the causal dependency bindings across thermodynamics"'),
    "thermodynamics"
  );
  assert.equal(
    extractCanonicalTopic("Analyze conceptual analogy: Heat isomorphic_analogies an oxygen"),
    "heat oxygen"
  );
  assert.equal(
    extractCanonicalTopic("Topological Betti-1 Void Exploration: Explore logical context for [resonance]"),
    "resonance"
  );
});

test("isSyntheticGoalBoilerplate identifies templated reflection/churn goals without flagging user directives", () => {
  assert.equal(
    isSyntheticGoalBoilerplate("Integrate the memory consolidation gates within thermodynamics"),
    true
  );
  assert.equal(
    isSyntheticGoalBoilerplate("Analyze conceptual analogy: Heat resembles oxygen."),
    true
  );
  assert.equal(
    isSyntheticGoalBoilerplate("enable background swarm telemetry sync"),
    false
  );
  assert.equal(
    isSyntheticGoalBoilerplate("Write benchmark results to /memory/notes.txt"),
    false
  );
});
