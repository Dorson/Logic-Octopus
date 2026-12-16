import test from "node:test";
import assert from "node:assert/strict";
import { ContextualTruthValidator, EPISTEMIC_FLAGS } from "../src/intel/ContextualTruthValidator.js";
import { Bitwise } from "../src/utils.js";
import { SDR } from "../src/core/structs.js";

const PATCHABLE_BITWISE_METHODS = [
  "popcount",
  "popcountAnd",
  "bitwiseCognitiveDissonance",
  "poincareDistance",
  "bitwiseAssumptionVerification",
  "bitwiseHopfieldEnergy",
];

function withBitwisePatch(overrides, callback) {
  const originals = Object.fromEntries(
    PATCHABLE_BITWISE_METHODS.map((name) => [name, Bitwise[name]])
  );
  for (const [name, implementation] of Object.entries(overrides)) {
    assert.equal(typeof originals[name], "function", name + " must exist before patching");
    Bitwise[name] = implementation;
  }
  try {
    return callback();
  } finally {
    for (const name of PATCHABLE_BITWISE_METHODS) Bitwise[name] = originals[name];
  }
}

function makeHarness() {
  const contextSDR = SDR.acquire();
  const propositionSDR = SDR.acquire();
  contextSDR.b.fill(0xAAAAAAAA);
  propositionSDR.b.fill(0x55555555);

  const graph = {
    nodes: new Map(),
    addCount: 0,
    addEdgeCount: 0,
    addNode(label, sdr) {
      this.addCount++;
      const id = "test-node-" + this.addCount;
      this.nodes.set(id, { id, lbl: label, sdr, flags: 0, blf: 0.5 });
      return id;
    },
    addEdge() {
      this.addEdgeCount++;
    },
  };

  const agent = { ctxSDR: contextSDR, graph };
  const validator = new ContextualTruthValidator(agent);
  const node = {
    id: "test-proposition",
    lbl: "temperature rise",
    sdr: propositionSDR,
    flags: 0,
    blf: 0.5,
  };

  return {
    validator,
    node,
    graph,
    cleanup() {
      validator.destroy();
      SDR.release(contextSDR);
      SDR.release(propositionSDR);
    },
  };
}

const internallyCompatible = {
  popcount: () => 32,
  popcountAnd: () => 20,
  bitwiseCognitiveDissonance: () => 0.10,
  poincareDistance: () => 0.10,
  bitwiseAssumptionVerification: () => 0.50,
  bitwiseHopfieldEnergy: () => -20,
};

test("internal consistency is diagnostic only and never creates a high-belief graph fact", () => {
  const harness = makeHarness();
  try {
    const report = withBitwisePatch(internallyCompatible, () =>
      harness.validator.validateTruthAndContext(harness.node, "global")
    );

    assert.equal(report.epistemicStatus, "INTERNAL_CONTEXT_SUPPORTED");
    assert.equal(report.internallySupported, true);
    assert.equal(report.epistemicLevel, "INTERNAL_CONTEXT_ONLY");
    assert.equal(report.independentEvidenceValidated, false);
    assert.equal(report.claimTruthStatus, "UNVERIFIED");
    assert.equal(Boolean(harness.node.flags & EPISTEMIC_FLAGS.GLOBAL_REALITY), false);
    assert.equal(harness.graph.addCount, 0, "the validator must not crystallize its own verdict into the graph");
    assert.equal(harness.graph.nodes.size, 0);
  } finally {
    harness.cleanup();
  }
});

test("zero entailment cannot be promoted by low dissonance or Hopfield coherence", () => {
  const harness = makeHarness();
  try {
    const zeroEntailment = {
      ...internallyCompatible,
      bitwiseAssumptionVerification: () => 0,
    };

    // The old weighted score would still cross its 0.45 acceptance threshold:
    // low dissonance + Hopfield coherence outweighed zero entailment.
    const legacyLogOdds =
      Math.log(0.05 / 0.95) * 1.2 +
      Math.log(0.95 / (0.095 + 0.05)) +
      1.2 +
      0.8;
    const legacyConfidence = 1 / (1 + Math.exp(-legacyLogOdds));
    assert.ok(legacyConfidence >= 0.45, "the fixture must reproduce the old false-positive path");

    const report = withBitwisePatch(zeroEntailment, () =>
      harness.validator.validateTruthAndContext(harness.node, "global")
    );

    assert.equal(report.globalEntailment, 0);
    assert.equal(report.isGlobalValid, false);
    assert.equal(report.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
    assert.equal(report.claimTruthStatus, "UNVERIFIED");
    assert.equal(Boolean(harness.node.flags & EPISTEMIC_FLAGS.GLOBAL_REALITY), false);
    assert.equal(harness.graph.addCount, 0);
  } finally {
    harness.cleanup();
  }
});

test("re-audit clears a legacy GLOBAL_REALITY flag minted by the old internal-only validator", () => {
  const harness = makeHarness();
  try {
    harness.node.flags = EPISTEMIC_FLAGS.GLOBAL_REALITY;
    const report = withBitwisePatch({
      ...internallyCompatible,
      bitwiseAssumptionVerification: () => 0,
    }, () => harness.validator.validateTruthAndContext(harness.node, "global"));

    assert.equal(report.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
    assert.equal(report.claimTruthStatus, "UNVERIFIED");
    assert.equal(Boolean(harness.node.flags & EPISTEMIC_FLAGS.GLOBAL_REALITY), false);
    assert.equal(harness.graph.addCount, 0);
  } finally {
    harness.cleanup();
  }
});

test("an empty global context is inconclusive, not a source of global truth", () => {
  const harness = makeHarness();
  harness.validator.agent.ctxSDR.b.fill(0);
  try {
    const report = withBitwisePatch({
      ...internallyCompatible,
      popcount: (bits) => bits.every((value) => value === 0) ? 0 : 32,
      bitwiseAssumptionVerification: () => 0.95,
    }, () => harness.validator.validateTruthAndContext(harness.node, "global"));

    assert.equal(report.epistemicStatus, "INTERNAL_CONTEXT_INCONCLUSIVE");
    assert.equal(report.isGlobalValid, false);
    assert.equal(report.claimTruthStatus, "UNVERIFIED");
    assert.equal(Boolean(harness.node.flags & EPISTEMIC_FLAGS.GLOBAL_REALITY), false);
    assert.equal(harness.graph.addCount, 0);
  } finally {
    harness.cleanup();
  }
});

test("internal inconsistency is not described as proof that an external claim is false", () => {
  const harness = makeHarness();
  try {
    const report = withBitwisePatch({
      ...internallyCompatible,
      bitwiseCognitiveDissonance: () => 0.95,
      poincareDistance: () => 4,
      bitwiseAssumptionVerification: () => 0.05,
      bitwiseHopfieldEnergy: () => 0,
    }, () => harness.validator.validateTruthAndContext(harness.node, "global"));

    assert.equal(report.epistemicStatus, "INTERNAL_CONTEXT_INCONSISTENT");
    assert.equal(report.claimTruthStatus, "UNVERIFIED");
    assert.match(report.reasoning, /does not prove the external claim false/i);
    assert.equal(harness.node.blf, 0.5, "internal mismatch must not reduce factual belief strength");
    assert.equal(harness.graph.addCount, 0);
  } finally {
    harness.cleanup();
  }
});
