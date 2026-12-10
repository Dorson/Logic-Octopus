import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AssumptionVerificationEngine } from "../src/engine/AssumptionVerificationEngine.js";
import { SDR } from "../src/core/structs.js";

const engineSource = await readFile(
  new URL("../src/engine/AssumptionVerificationEngine.js", import.meta.url),
  "utf8"
);
const logicToolsSource = await readFile(
  new URL("../src/tools/LogicTools.js", import.meta.url),
  "utf8"
);

function makeAgent(contextSDR = null) {
  return {
    ctxSDR: contextSDR,
    graph: {
      activeNodeSet: new Set(),
      nodes: new Map()
    }
  };
}

test("null assumption input is inconclusive, not an external-world refutation", () => {
  const engine = new AssumptionVerificationEngine(makeAgent());
  try {
    const result = engine.verifyAssumption("missing", null, { silent: true });
    assert.equal(result.verified, false);
    assert.equal(result.internallySupported, false);
    assert.equal(result.status, "INCONCLUSIVE");
    assert.equal(result.internalStatus, "INCONCLUSIVE");
    assert.equal(result.epistemicLevel, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.independentEvidenceValidated, false);
    assert.equal(result.claimTruthStatus, "UNVERIFIED");
    assert.match(result.reason, /no claim was assessed/i);
  } finally {
    engine.destroy();
  }
});

test("assumption assessment is marked internal-only and never crystallized into shared fact memory", () => {
  const assumptionSDR = SDR.simHash("The zephyrite sensor measures pressure in kilopascals.");
  const agent = makeAgent(assumptionSDR);
  const engine = new AssumptionVerificationEngine(agent);
  try {
    const result = engine.verifyAssumption(
      "zephyrite sensor pressure",
      assumptionSDR,
      { contextSDR: assumptionSDR, silent: true }
    );

    assert.equal(result.epistemicLevel, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.independentEvidenceValidated, false);
    assert.equal(result.claimTruthStatus, "UNVERIFIED");
    assert.equal(result.internallySupported, result.verified);
    assert.equal(result.status, result.internalStatus);
    assert.match(result.verificationSentence, /Internal Consistency Assessment/i);
    assert.match(result.verificationSentence, /claim truth remains UNVERIFIED/i);
    assert.doesNotMatch(result.verificationSentence, /\bVERIFIED\b/i);

    // Assessment history is retained, but internal model output must not become
    // a new graph node that can later be mistaken for independent supporting evidence.
    assert.equal(agent.graph.nodes.size, 0);
    assert.equal(engine.verificationHistory.length, 1);
    assert.equal(engine.verificationHistory[0].independentEvidenceValidated, false);
  } finally {
    engine.destroy();
    SDR.release(assumptionSDR);
  }
});

test("sequential SDR similarity assessment cannot claim independent confirmation", () => {
  const hypothesisSDR = SDR.simHash("The cobalt relay transmits telemetry in megahertz.");
  const evidenceSDR = SDR.simHash("The cobalt relay transmits telemetry in megahertz.");
  const engine = new AssumptionVerificationEngine(makeAgent());
  try {
    const result = engine.sequentialHypothesisTest(
      "cobalt relay telemetry",
      hypothesisSDR,
      [evidenceSDR]
    );
    assert.equal(result.status, "ACCEPT_H1");
    assert.equal(result.internalStatus, "INTERNAL_SUPPORT");
    assert.equal(result.epistemicLevel, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.independentEvidenceValidated, false);
    assert.equal(result.claimTruthStatus, "UNVERIFIED");
  } finally {
    engine.destroy();
    SDR.release(hypothesisSDR);
    SDR.release(evidenceSDR);
  }
});

test("public assumption tools describe support as internal consistency, not factual verification", () => {
  assert.match(logicToolsSource, /INTERNAL SUPPORT \(NOT INDEPENDENTLY VERIFIED\)/);
  assert.match(logicToolsSource, /INTERNAL REFUTATION \(NOT INDEPENDENTLY DISPROVEN\)/);
  assert.match(logicToolsSource, /Claim Truth: UNVERIFIED/);
  assert.match(logicToolsSource, /does not independently verify external facts/i);
  assert.doesNotMatch(logicToolsSource, /VERIFIED \(Empirically Coherent\)/);
  assert.doesNotMatch(logicToolsSource, /Hypothesis Confirmed/);
});

test("the internal assumption assessment has no graph-crystallization path", () => {
  const start = engineSource.indexOf("verifyAssumption(label, assumptionSDR");
  const end = engineSource.indexOf("sequentialHypothesisTest(", start);
  assert.ok(start >= 0 && end > start, "verifyAssumption method must exist");
  const method = engineSource.slice(start, end);
  assert.doesNotMatch(method, /crystallizeSentenceToLattice/);
  assert.match(method, /INTERNAL_CONSISTENCY_ONLY/);
  assert.match(method, /independentEvidenceValidated:\s*false/);
});


test("multi-hypothesis winner remains an internal match, not a verified fact", () => {
  const hypotheses = [
    { id: "h1", label: "Relay telemetry", sdr: SDR.simHash("The cobalt relay transmits telemetry in megahertz.") },
    { id: "h2", label: "Compass direction", sdr: SDR.simHash("The basalt compass measures direction in degrees.") }
  ];
  const sample = SDR.simHash("The cobalt relay transmits telemetry in megahertz.");
  const engine = new AssumptionVerificationEngine(makeAgent());
  try {
    const result = engine.multiHypothesisSequentialTest(hypotheses, [sample], { alpha: 0.05 });
    assert.equal(result.epistemicLevel, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.independentEvidenceValidated, false);
    assert.equal(result.claimTruthStatus, "UNVERIFIED");
    assert.ok(["DECIDED", "INCONCLUSIVE"].includes(result.status));
  } finally {
    engine.destroy();
    SDR.release(hypotheses[0].sdr);
    SDR.release(hypotheses[1].sdr);
    SDR.release(sample);
  }
});

test("cross-subsystem consistency does not claim independent evidence", () => {
  const engine = new AssumptionVerificationEngine(makeAgent());
  try {
    const missing = engine.crossVerifyAssumptionWithSelfReasoning("");
    assert.equal(missing.epistemicLevel, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(missing.independentEvidenceValidated, false);
    assert.equal(missing.claimTruthStatus, "UNVERIFIED");
    assert.equal(missing.internalStatus, "INCONCLUSIVE");
  } finally {
    engine.destroy();
  }
});
