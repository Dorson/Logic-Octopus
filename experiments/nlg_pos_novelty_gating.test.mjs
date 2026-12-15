import test from "node:test";
import assert from "node:assert/strict";

const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};
const origSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const handle = origSetTimeout(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};
const OrigMessageChannel = globalThis.MessageChannel;
if (typeof OrigMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OrigMessageChannel {
    constructor() {
      super();
      if (typeof this.port1?.unref === "function") this.port1.unref();
      if (typeof this.port2?.unref === "function") this.port2.unref();
    }
  };
}

const [
  { BitwiseSemanticCloud },
  { NaturalLanguageSynthesizer },
  { FocusedThoughtChainEngine },
  { GlobalWorkspaceOrchestrator },
  { AutonomousThoughtSelector },
  { BitwiseGrammarEngine },
  { CognitiveGovernor },
  { GraphManager },
  { BitIntel },
  { SDR },
] = await Promise.all([
  import("../src/intel/BitwiseSemanticCloud.js"),
  import("../src/cognition/NaturalLanguageSynthesizer.js"),
  import("../src/engine/FocusedThoughtChainEngine.js"),
  import("../src/engine/GlobalWorkspaceOrchestrator.js"),
  import("../src/cognition/AutonomousThoughtSelector.js"),
  import("../src/cognition/BitwiseGrammarEngine.js"),
  import("../src/agent/CognitiveGovernor.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/intel/MemoryOrchestrator.js"),
  import("../src/core/structs.js"),
]);

test("Clause-complete distillCoreConcept preserves complete nominal phrases without dangling verbs or modifiers", () => {
  const cases = [
    ["How do boundary conditions shape adaptive system stability", ["boundary conditions", "adaptive system stability"]],
    ["What happens when opposing constraints act on a single system", ["opposing constraints", "single system"]],
    ["Describe how empirical evidence resolves theoretical ambiguity", ["empirical evidence", "theoretical ambiguity"]],
    ["Compare memory consolidation with semantic graph compression", ["memory consolidation"]],
    ["Catalog memory directory for active artifacts", ["memory directory", "active artifacts"]],
  ];

  for (const [input, acceptable] of cases) {
    const out = FocusedThoughtChainEngine.distillCoreConcept(input);
    assert.ok(
      acceptable.includes(out),
      `Expected complete nominal phrase for "${input}", got "${out}"`
    );
    assert.ok(
      !/\b(?:shape|resolves|act|happens)\b$/i.test(out) &&
      !/\s(?:adaptive|theoretical|opposing)\s*$/i.test(out),
      `Detected truncated clause/modifier tail in "${out}"`
    );
  }
});

test("BitwiseSemanticCloud preserves Phase 649 salient noun phrases and filters unlinked noise & non-nouns", () => {
  const graph = new GraphManager();
  graph.add("memory directory", 0.85, true);
  graph.add("active artifacts", 0.85, true);

  // Inject noisy isolated dictionary tokens (verbs, adjectives, unsegmented compound, rare unrelated nouns)
  const noiseTokens = ["divulge", "persuade", "convince", "epizootic", "flabbergasted", "thickheaded", "garbagecollection", "dumper", "fossilization"];
  for (const tok of noiseTokens) {
    const n = graph.add(tok, 0.35);
    n.fam = 16; // low familiarity unlinked dictionary dump
  }

  // Force LSH/index awareness in test agent without leaking pool SDRs
  const clouds = BitwiseSemanticCloud.distillGrammaticalClouds(
    "Catalog memory directory for active artifacts",
    graph,
    { domain: "global_workspace" }
  );

  assert.ok(
    clouds.relatedConcepts.some((c) => /memory directory|active artifacts/i.test(c)),
    `Expected salient chunks ("memory directory" / "active artifacts") in ${JSON.stringify(clouds.relatedConcepts)}`
  );

  for (const bad of noiseTokens) {
    assert.ok(
      !clouds.objects.some((o) => o.toLowerCase() === bad) &&
      !clouds.relatedConcepts.some((r) => r.toLowerCase() === bad),
      `Noise token "${bad}" leaked into grammatical cloud`
    );
  }
});

test("NaturalLanguageSynthesizer rejects non-nouns, unsegmented compounds, and blind unknown suffix grounding", () => {
  // Reject bare verbs, adjectives/participles, and unsegmented compounds as nominal concepts
  for (const invalid of ["divulge", "compare", "persuade", "convince", "purport", "stabilizes", "epizootic", "flabbergasted", "thickheaded", "garbagecollection", "memoryconsolidation"]) {
    assert.equal(
      NaturalLanguageSynthesizer._isValidNominalConcept(invalid),
      false,
      `Expected _isValidNominalConcept("${invalid}") to be false`
    );
  }

  // Accept legitimate academic nouns and domain phrases (zero false-positive length rejections)
  for (const valid of ["consolidation", "understanding", "epistemology", "equilibrium", "adaptive stability", "memory directory"]) {
    assert.equal(
      NaturalLanguageSynthesizer._isValidNominalConcept(valid),
      true,
      `Expected _isValidNominalConcept("${valid}") to be true`
    );
  }

  // Do not blindly glue "trajectories" or "dynamics" onto unknown "-ic/-ed" words
  assert.equal(NaturalLanguageSynthesizer._groundAdjectivalConcept("epizootic", false), "epizootic");
  assert.equal(NaturalLanguageSynthesizer._groundAdjectivalConcept("flabbergasted", false), "flabbergasted");
  // Preserve curated scientific groundings
  assert.equal(NaturalLanguageSynthesizer._groundAdjectivalConcept("causal", true), "causality");
  assert.equal(NaturalLanguageSynthesizer._groundAdjectivalConcept("coherent", false), "coherent states");
});

test("GlobalWorkspaceOrchestrator anti-rumination fixes findId->nodes.get lookup and rotates away from repeated concept", () => {
  const graph = new GraphManager();
  const root = graph.add("causal stability", 0.9, true);
  const alt1 = graph.add("feedback equilibrium", 0.88, true);
  const alt2 = graph.add("adaptive calibration", 0.87, true);
  const badVerb = graph.add("persuade", 0.7);
  graph.addNeighbor(root, badVerb.id, badVerb.lbl, "assoc");
  graph.addNeighbor(root, alt1.id, alt1.lbl, "causes");
  graph.addNeighbor(root, alt2.id, alt2.lbl, "modulates");

  const fakeAgent = {
    graph,
    ctxSDR: SDR.simHash("causal stability"),
    metaprocess: {
      goalManager: {
        getCurrentGoal: () => ({ desc: "causal stability" }),
      },
    },
    thoughtChain: { constructor: FocusedThoughtChainEngine },
  };

  const gwo = new GlobalWorkspaceOrchestrator(fakeAgent);
  const poolBefore = SDR._pool.length;

  for (let i = 0; i < 4; i++) {
    gwo.submitCandidate("GoalManager", fakeAgent.ctxSDR, 0.95, 0.9, "causal stability");
    gwo.orchestrate();
  }

  assert.ok(gwo._recentGroundedConcepts.length >= 4);
  const tail = gwo._recentGroundedConcepts[gwo._recentGroundedConcepts.length - 1];
  assert.notEqual(tail, "causal stability", "GlobalWorkspace failed to rotate away from saturated goal concept");
  assert.notEqual(tail, "persuade", "GlobalWorkspace rotated into a non-nominal verb neighbor");
  assert.ok(tail === "feedback equilibrium" || tail === "adaptive calibration", `Expected clean rotated neighbor, got "${tail}"`);

  SDR.release(fakeAgent.ctxSDR);
  // Cleanup GWO candidate SDRs
  for (const cand of gwo.candidates.values()) {
    if (cand?.sdr) SDR.release(cand.sdr);
  }
  if (gwo.consciousStateSDR) SDR.release(gwo.consciousStateSDR);
  if (gwo.priorBroadcastSDR) SDR.release(gwo.priorBroadcastSDR);
  assert.ok(SDR._pool.length >= poolBefore - 5, "SDR pool showed unexpected leakage during GWO rotation");
});

test("AutonomousThoughtSelector applies orthogonal novelty repulsion across saturated attractors", () => {
  const graph = new GraphManager();
  const cA = graph.add("boundary conditions", 0.55);
  cA.curiosity = 0.7;
  const cB = graph.add("empirical verification", 0.55);
  cB.curiosity = 0.7;

  const fakeAgent = {
    graph,
    curiosity: 0.75,
    ctxSDR: SDR.simHash("cognitive reasoning"),
    thoughtChain: { learningDesires: [], lastOutputParams: null },
    metaprocess: { goalManager: { getCurrentGoal: () => null, goals: [] } },
  };

  const selector = new AutonomousThoughtSelector(fakeAgent);
  const candA = { seed: "Investigate boundary conditions and equilibrium", concept: "boundary conditions", node: cA, type: "CAUSAL_TEST", sdr: cA.sdr };
  const candB = { seed: "Evaluate empirical verification across observations", concept: "empirical verification", node: cB, type: "CAUSAL_TEST", sdr: cB.sdr };

  // Record 3 recent visits onto candA's subspace
  if (typeof selector.recordVisitedSignature === "function") {
    selector.recordVisitedSignature(candA.seed, cA.sdr, candA.type);
    selector.recordVisitedSignature(candA.seed, cA.sdr, candA.type);
    selector.recordVisitedSignature(candA.seed, cA.sdr, candA.type);
  } else {
    selector.recordInquiryOutcome(candA, { status: "FRONTIER" });
    selector.recordInquiryOutcome(candA, { status: "FRONTIER" });
    selector.recordInquiryOutcome(candA, { status: "FRONTIER" });
  }

  const ranked = selector.evaluateCandidateInquiries([candA, candB], fakeAgent.ctxSDR);
  assert.equal(ranked.length, 2);
  assert.equal(
    ranked[0].concept,
    "empirical verification",
    `Orthogonal novelty repulsion should prefer fresh attractor over saturated one (got ${ranked[0].concept})`
  );
  assert.ok(
    (ranked.find((r) => r.concept === "boundary conditions")?.orthogonalOverlapPenalty || 0) > 0,
    "Expected positive orthogonalOverlapPenalty on saturated basin"
  );

  SDR.release(fakeAgent.ctxSDR);
  selector.destroy?.();
});

test("BitwiseGrammarEngine assigns non-NOUN POS to key analytical verbs/adjectives and CognitiveGovernor preserves burst detection", async () => {
  const grammar = new BitwiseGrammarEngine(null);
  assert.equal(grammar.getPOS("divulge"), "VERB");
  assert.equal(grammar.getPOS("persuade"), "VERB");
  assert.equal(grammar.getPOS("compare"), "VERB");
  assert.equal(grammar.getPOS("epizootic"), "ADJECTIVE");

  const gov = new CognitiveGovernor(null);
  // Cooperative yield interleaving sustains healthy IYR >= 0.25 without No-Op
  for (let i = 0; i < 6; i++) {
    gov.recordInference("TICK");
    gov.recordYield("EVENT_LOOP_YIELD");
  }
  const healthy = await gov.checkAndGovern("ONLINE");
  assert.equal(healthy.governed, false);
  assert.ok(healthy.iyr >= 0.45);

  // Unyielding synchronous inference burst still triggers NO_OP / STATE_RESET
  gov.rollingEvents = [];
  gov.recordYield("COOP");
  for (let i = 0; i < 8; i++) gov.recordInference("INFER_BURST");
  const governed = await gov.checkAndGovern("REASONING");
  assert.equal(governed.governed, true);
  assert.ok(governed.action === "NO_OP" || governed.action === "STATE_RESET");
  gov.destroy?.();
});
