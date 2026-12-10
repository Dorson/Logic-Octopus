import test from "node:test";
import assert from "node:assert/strict";

// Unref background handles started by singleton imports so Node's test runner exits cleanly.
const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = origSetInterval(...args);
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
  { DEFAULT_SOCM_SPEC, validateSocmSpec, StochasticOptimalControlFlowEngine },
  { NaturalLanguageSynthesizer },
  { ResponseGenerator },
  { ReasoningContext },
  { GraphManager }
] = await Promise.all([
  import("../src/cognition/StochasticOptimalControlFlowEngine.js"),
  import("../src/cognition/NaturalLanguageSynthesizer.js"),
  import("../src/engine/ResponseGenerator.js"),
  import("../src/engine/ReasoningContext.js"),
  import("../src/memory/GraphManager.js")
]);

const BANNED_NOISE_OR_FILLER = [
  "sham",
  "pretender",
  "charlatan",
  "impostor",
  "imposter",
  "quack",
  "humbug",
  "phoney",
  "phony",
  "bogus",
  "counterfeit",
  "postiche",
  "discharge",
  "wangle",
  "make-believe",
  "working memory",
  "epistemic state",
  "cognitive workspace",
  "knowledge graph",
  "invariant stability",
  "foundational principle",
  "stored assertion",
  "stored"
];

function assertNoBannedLeak(reply, label) {
  const lower = String(reply || "").toLowerCase();
  for (const term of BANNED_NOISE_OR_FILLER) {
    assert.ok(!lower.includes(term), `${label} leaked banned term "${term}": ${reply}`);
  }
}

test("StochasticOptimalControlFlowEngine satisfies all 4 gates and deterministic zero-fill teardown", () => {
  const engine = new StochasticOptimalControlFlowEngine();
  try {
    const g1 = engine.verifyGaussianSOCMExact({ probeCount: DEFAULT_SOCM_SPEC.probeCount });
    assert.ok(g1.maxBoundaryIdErr < 1e-12);
    assert.ok(g1.maxTermValErr < 1e-12);
    assert.ok(g1.maxHjbResErr < 1e-12);
    assert.ok(g1.maxSemigroupMeanErr < 1e-12);
    assert.ok(g1.maxSemigroupVarErr < 1e-12);
    assert.ok(g1.maxSdeStepErr < 1e-12);
    assert.ok(g1.cvVarianceGain >= 5.0);

    const g2 = engine.evaluateControlVarianceGap();
    assert.ok(g2.socmCapture1 >= 75.0);
    assert.ok(g2.socmCapture2 > g2.socmCapture1 && g2.socmCapture2 >= 82.0);
    assert.ok(g2.mmdGain1VsBase >= 15.0);
    assert.ok(g2.mmdGain1VsEuler >= 10.0);
    assert.ok(g2.ctrlGain >= 10.0);
    assert.ok(g2.semiGain >= 5.0);
    assert.ok(g2.weightL1SOCM1 <= 0.12);
    assert.ok(g2.deltaEntropySOCM2Bits < -0.5);

    const g3 = engine.quarantineFlare({ trials: 500 });
    assert.equal(g3.quarantined, true);
    assert.equal(g3.vetoes, 500);
    assert.equal(g3.syncStallMs, 0);
    assert.ok(g3.elapsedMs < 5.0);
    assert.ok(g3.deltaEntropyBits < -0.8);
    assert.equal(validateSocmSpec({ dim: 0 }).valid, false);

    const g4 = engine.benchmarkStepSpeed({ iterations: 50000 });
    assert.ok(g4.meanUs < 35.0, `SOCM meanUs ${g4.meanUs} >= 35.0`);
  } finally {
    engine.destroy();
    assert.equal(engine.getSlabAbsSum(), 0);
  }
});

test("Fallback NLG grounding eliminates weak dictionary noise and architectural filler on unstored open queries", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const queries = [
    "Is consciousness emergent?",
    "Does dark matter emit X-rays?",
    "Can dark energy stabilize cosmic filaments?",
    "What does obsidian anemometer record?"
  ];

  for (const q of queries) {
    const phil = NaturalLanguageSynthesizer.synthesizePhilosophicalResponse(q, graph);
    assert.ok(phil.length > 20, `non-empty reply for "${q}"`);
    assertNoBannedLeak(phil, `synthesizePhilosophicalResponse("${q}")`);

    const ep = NaturalLanguageSynthesizer.synthesizeEpistemicFallback(q);
    assert.ok(ep.length > 20);
    assertNoBannedLeak(ep, `synthesizeEpistemicFallback("${q}")`);
  }

  // When a verified graph edge exists, synthesizeEpistemicFallback cites it concisely without filler
  graph.addEdge("dark matter", "gravitational lensing", "drives");
  const grounded = NaturalLanguageSynthesizer.synthesizeEpistemicFallback(
    "Does dark matter emit X-rays?",
    ["dark matter", "rays"],
    NaturalLanguageSynthesizer.collectVerifiedGraphRelations(["dark matter"], graph, 2)
  );
  assertNoBannedLeak(grounded, "grounded dark matter fallback");
  assert.match(grounded.toLowerCase(), /dark matter drives .*lensing/);
});

test("ResponseGenerator and NaturalLanguageSynthesizer reject low-similarity neighbors and preserve Phase 754 explanation quality", async () => {
  const res = NaturalLanguageSynthesizer.realizeConceptDescription("continuous consistency flow", {});
  const sents = res.split(/(?<=[.!?])\s+/).filter(Boolean);
  assert.ok(sents.length >= 2, `Phase 754 hygiene requires >=2 sentences, got: ${res}`);
  assert.ok(!res.toLowerCase().includes("represents an active core concept in the knowledge base"));

  const strictGraph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const strictUnknown = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
    "obsidian anemometer",
    strictGraph,
    { strictGrounding: true }
  );
  if (strictUnknown) assertNoBannedLeak(strictUnknown, "strictGrounding synthesizeFromGrammaticalCloud");

  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const shamNode = graph.add("sham", 0.9);
  graph.add("pretender", 0.9);
  graph.add("discharge", 0.9);

  const mockEngine = {
    agent: {
      graph,
      hierarchical: { nodes: new Map() },
      workingMemory: { nodes: new Map(), buffer: [] },
      trackSequence: () => {},
      swarm: { hasActivePeers: () => false, getHiveConsensus: async () => null },
      autonomousWebForage: () => {},
      cognitiveEngine: null,
      qaEngine: null,
      episodic: null
    },
    logicEngine: { describeConcept: () => null },
    responseGenerator: null
  };

  const rg = new ResponseGenerator(mockEngine);
  mockEngine.responseGenerator = rg;
  const noCandReply = await rg._handleNoCandidates("Does dark matter emit X-rays?", ["dark", "matter", "emit", "rays"]);
  assertNoBannedLeak(noCandReply?.text, "_handleNoCandidates");

  const weakCandReply = await rg._generateResponse(
    { id: shamNode.id, lbl: "sham", sim: 0.42 },
    [{ id: shamNode.id, lbl: "sham", sim: 0.42 }],
    { queryText: "Is consciousness emergent?", queryWords: ["consciousness", "emergent"] }
  );
  assertNoBannedLeak(weakCandReply?.text, "_generateResponse weak candidate");

  const rc = new ReasoningContext(mockEngine);
  const rcReply = await rc._local("Does dark matter emit X-rays?", {});
  assert.ok(rcReply?.text && rcReply.text.length > 15);
  assertNoBannedLeak(rcReply.text, "ReasoningContext._local fallback");
});
