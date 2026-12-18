import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_MDLF_SPEC,
  validateMdlfSpec,
  MirrorDescentLyapunovFlowEngine,
} from "../src/cognition/MirrorDescentLyapunovFlowEngine.js";
import { DialecticSynthesisFlywheel } from "../src/cognition/DialecticSynthesisFlywheel.js";
import { DialecticAntiHallucinationEngine } from "../src/cognition/DialecticAntiHallucinationEngine.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import { GraphManager } from "../src/memory/GraphManager.js";

test("Phase 757 MDLF satisfies all 4 quantitative gates and zero-fill teardown", () => {
  const engine = new MirrorDescentLyapunovFlowEngine();
  try {
    const g1 = engine.verifyGaussianMDLFExact({ probeCount: DEFAULT_MDLF_SPEC.probeCount });
    assert.ok(Number(g1.maxBregmanErr) < 1e-13, `Bregman3Pt ${g1.maxBregmanErr}`);
    assert.ok(Number(g1.maxBoundaryIdErr) < 1e-12, `BoundaryId ${g1.maxBoundaryIdErr}`);
    assert.ok(Number(g1.maxSemigroupErr) < 1e-12, `Semigroup ${g1.maxSemigroupErr}`);
    assert.ok(Number(g1.maxLyapunovFdErr) < 1e-8, `DeBruijn ${g1.maxLyapunovFdErr}`);
    assert.equal(g1.klMonotonicRatePct, 100);
    assert.equal(Number(g1.maxPacMonoViolation), 0);
    assert.ok(g1.pacCvGain >= 10, `PAC-CV gain ${g1.pacCvGain}x`);

    const g2 = engine.runMDLFGMMAB();
    assert.ok(g2.mdlfCapture1 >= 90, `1-NFE ${g2.mdlfCapture1}%`);
    assert.ok(g2.mdlfCapture2 >= 95 && g2.mdlfCapture2 > g2.mdlfCapture1, `2-NFE ${g2.mdlfCapture2}%`);
    assert.equal(g2.mdlfLyapViolations, 0);
    assert.equal(g2.wisdomRegressionsMdlf, 0);
    assert.ok(g2.mdlfWisdomGainRatio >= 2.0, `Wisdom gain ratio ${g2.mdlfWisdomGainRatio}x`);
    assert.ok(g2.mdlfDeltaEntropyCycle < -0.1, `Cycle dH ${g2.mdlfDeltaEntropyCycle}`);

    const g3 = engine.quarantineFlare({ trials: 500 });
    assert.equal(g3.quarantined, true);
    assert.equal(g3.vetoes, 500);
    assert.equal(g3.syncStallMs, 0);
    assert.ok(g3.deltaEntropyBits < -0.8);

    const invalid = validateMdlfSpec({ dim: 0, batchSize: 2, nfe: 0, tauStart: 0.9, tauEnd: 0.2, eta: -1, sigma0: 0, bandwidth: 0, delta: 1.5, nEff: 0.5, klDivergence: -1, weights: [0.5, 0.5], variances: [0.1, 0] });
    assert.equal(invalid.valid, false);

    const g4 = engine.benchmarkStepSpeed({ iterations: 50000 });
    assert.ok(g4.meanUs < 35.0, `MDLF meanUs ${g4.meanUs} >= 35.0`);
  } finally {
    engine.destroy();
    assert.equal(engine.getSlabAbsSum(), 0);
  }
});

test("DialecticSynthesisFlywheel deduplicates context partitions and never awards wisdom for confidence-only changes", () => {
  const mockAgent = {
    thoughtSelector: { wisdomScore: 0 },
  };
  const flywheel = new DialecticSynthesisFlywheel(mockAgent);
  mockAgent.dialecticFlywheel = flywheel;

  const thesis = {
    statement: "wave localization concentrates particle density",
    context: "coherent regime",
    confidence: 0.65,
  };
  const antithesis = {
    statement: "thermal dispersion spreads particle density",
    context: "dissipative regime",
    confidence: 0.62,
  };

  const first = flywheel.synthesizeContradiction(thesis, antithesis, "Physics");
  assert.equal(first.duplicateBlocked, false);
  assert.equal(first.entropyDelta, 0);
  assert.equal(first.resolutionStatus, "CONTEXT_PARTITIONED");
  assert.equal(first.epistemicallyResolved, false);
  assert.equal(first.evidenceGrounded, false);
  assert.equal(first.newWisdom, 0);
  assert.equal(mockAgent.thoughtSelector.wisdomScore, 0);
  assert.equal(flywheel.totalContextPartitions, 1);

  const duplicate = flywheel.synthesizeContradiction(thesis, antithesis, "Physics");
  assert.equal(duplicate.duplicateBlocked, true);
  assert.equal(duplicate.entropyDelta, 0);
  assert.equal(duplicate.newWisdom, 0);
  assert.equal(flywheel.totalContextPartitions, 1);

  // Confidence changes alone are not new evidence and must not reopen a partition.
  const confidenceOnlyChange = flywheel.synthesizeContradiction(
    { ...thesis, confidence: 0.95 },
    { ...antithesis, confidence: 0.35 },
    "Physics"
  );
  assert.equal(confidenceOnlyChange.duplicateBlocked, true);
  assert.equal(confidenceOnlyChange.entropyDelta, 0);
  assert.equal(confidenceOnlyChange.newWisdom, 0);
  assert.equal(flywheel.totalContextPartitions, 1);

  // A genuinely different pair of contexts may create another representational
  // partition, but context separation still is not factual resolution.
  const newContextPartition = flywheel.synthesizeContradiction(
    { ...thesis, context: "high-energy coherent regime" },
    { ...antithesis, context: "low-energy dissipative regime" },
    "Physics"
  );
  assert.equal(newContextPartition.duplicateBlocked, false);
  assert.equal(newContextPartition.resolutionStatus, "CONTEXT_PARTITIONED");
  assert.equal(newContextPartition.epistemicallyResolved, false);
  assert.equal(newContextPartition.evidenceGrounded, false);
  assert.equal(newContextPartition.newWisdom, 0);
  assert.equal(mockAgent.thoughtSelector.wisdomScore, 0);
  assert.equal(flywheel.totalContextPartitions, 2);
});
test("DialecticAntiHallucinationEngine honors negation polarity and retrieves late-graph nodes past 32-entry cap", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  for (let i = 0; i < 80; i++) {
    graph.add(`spacer_concept_${i}`, 0.5);
  }
  graph.addEdge("thermal expansion", "material density", "reduces");
  graph.addEdge("universal compassion", "sentient suffering", "reduces");

  const anti = new DialecticAntiHallucinationEngine({ graph });

  const soundNegations = [
    "Thermal expansion does not increase material density.",
    "Entropy cannot spontaneously decrease in isolated closed systems.",
    "Consequences never precede physical causes.",
    "Suffering does not promote human flourishing.",
  ];
  for (const s of soundNegations) {
    const chk = anti.checkInvariants(s);
    assert.equal(chk.violates, false, `False positive on valid negation: "${s}"`);
    const proj = anti.evaluateProposition(s);
    assert.notEqual(proj.state, "BOTH", `Quarantined valid negated proposition: "${s}"`);
  }

  const realViolations = [
    "Heat causes material density to increase.",
    "Thermal expansion does not reduce material density.",
    "Suffering promotes flourishing.",
  ];
  for (const v of realViolations) {
    const chk = anti.checkInvariants(v);
    assert.equal(chk.violates, true, `Missed invariant violation: "${v}"`);
  }

  // Late-graph retrieval check (>80 spacer nodes added earlier)
  graph.addEdge("quantum entanglement", "nonlocal correlation", "preserves");
  const lateEval = anti.evaluateProposition("quantum entanglement");
  assert.ok(lateEval.posEvidence >= 0.45 && lateEval.state === "TRUE", `Expected late-graph node to score TRUE, got ${JSON.stringify(lateEval)}`);
});

test("NaturalLanguageSynthesizer blocks WordNet ontology stub edges in collectVerifiedGraphRelations and open queries", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  graph.addEdge("dark", "subdued", "semantic_prototype");
  graph.addEdge("dark", "blue", "synonymous_octet");
  graph.addEdge("phase", "wavelength", "semantic_prototype");
  graph.addEdge("optimize", "perfect", "forest_branch");

  const relsDark = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(["dark", "matter"], graph, 3);
  assert.equal(relsDark.length, 0, `Should block scaffold edges, got: ${JSON.stringify(relsDark)}`);

  const reply1 = NaturalLanguageSynthesizer.synthesizePhilosophicalResponse("Does dark matter emit X-rays?", { agent: { graph } });
  const reply2 = NaturalLanguageSynthesizer.synthesizePhilosophicalResponse("What does Phase 756 SOCM optimize?", { agent: { graph } });
  assert.ok(!/semantic prototype|synonymous octet|forest branch/i.test(reply1), `Leaked scaffold edge in reply1: ${reply1}`);
  assert.ok(!/semantic prototype|synonymous octet|forest branch/i.test(reply2), `Leaked scaffold edge in reply2: ${reply2}`);

  // Verified domain edges remain grounded
  graph.addEdge("dark matter", "gravitational lensing", "drives");
  const relsVerified = NaturalLanguageSynthesizer.collectVerifiedGraphRelations(["dark matter"], graph, 3);
  assert.equal(relsVerified.length, 1);
  assert.match(relsVerified[0].text.toLowerCase(), /dark matter drives .*lensing/);
});
