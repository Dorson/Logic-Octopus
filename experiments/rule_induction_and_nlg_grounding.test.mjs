import test from "node:test";
import assert from "node:assert/strict";

// Ensure singleton intervals/channels inside imported engine modules do not keep Node open.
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
  { GraphManager },
  { LogicEngine },
  { ReasoningEngine },
  { NaturalLanguageSynthesizer },
  { BitIntel },
  { SDR },
] = await Promise.all([
  import("../src/memory/GraphManager.js"),
  import("../src/engine/LogicEngine.js"),
  import("../src/engine/ReasoningEngine.js"),
  import("../src/cognition/NaturalLanguageSynthesizer.js"),
  import("../src/BitIntel.js"),
  import("../src/core/structs.js"),
]);

test("DeductionEngine.induceSemanticRules advances persistent cursor within time budget without SDR leaks", () => {
  const prewarm = [];
  for (let i = 0; i < 64; i++) prewarm.push(SDR.acquire());
  for (const s of prewarm) SDR.release(s);

  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = {
    _offline: true,
    graph,
    hierarchical: { nodes: new Map() },
    workingMemory: { nodes: new Map(), buffer: [] },
    emotions: { state: null },
  };
  graph.agent = agent;
  BitIntel.agent = agent;
  const logic = new LogicEngine(agent);

  try {
    const nodes = [];
    for (let i = 0; i < 600; i++) {
      const n = graph.add(`unit_concept_${i}`, 0.5);
      n.act = i < 16 ? 0.98 : 0.78;
      graph.activeNodeSet.add(n.id);
      if (BitIntel.lsh && n.sdr) BitIntel.lsh.insert(n.id, n.sdr);
      if (i < 12) nodes.push(n);
    }
    for (let i = 0; i < nodes.length - 1; i++) {
      BitIntel.temporal.learn(nodes[i].sdr, nodes[i + 1].sdr);
    }

    const poolBefore = SDR._pool.length;
    const t0 = performance.now();
    const induced = logic.deductionEngine.induceSemanticRules({
      maxScan: 80,
      topK: 4,
      budgetMs: 6.0,
    });
    const dt = performance.now() - t0;

    assert.ok(dt < 30, `induceSemanticRules exceeded tight bound: ${dt.toFixed(2)}ms`);
    assert.ok(induced >= 0);
    assert.ok(logic.deductionEngine._ruleScanIterator !== null);
    assert.ok(SDR._pool.length >= poolBefore - 8, "induceSemanticRules leaked excessive SDRs");
  } finally {
    logic.destroy();
    assert.equal(logic.deductionEngine._ruleScanIterator, null);
    assert.equal(logic._metaActiveIterator, null);
  }
});

test("NaturalLanguageSynthesizer eliminates sparse no-isA stub and retains secondary analytical clauses", async () => {
  const prompt = "Explain continuous consistency flow, and clarify why its tangent reduces variance.";
  assert.equal(
    NaturalLanguageSynthesizer.extractFocalTopicPhrase(
      "continuous consistency flow, and clarify why continuous consistency flow's tangent reduces variance."
    ),
    "continuous consistency flow"
  );

  const clauses = NaturalLanguageSynthesizer.extractAnalyticalClauses(
    "continuous consistency flow, and clarify why its tangent reduces variance.",
    prompt
  );
  assert.equal(clauses.primary, "continuous consistency flow");
  assert.ok(clauses.secondaryConcepts.includes("tangent"));
  assert.ok(clauses.secondaryConcepts.includes("variance"));

  const noIsA = NaturalLanguageSynthesizer.realizeConceptDescription(
    "continuous consistency flow",
    { neighbors: ["variance", "tangent"] }
  );
  assert.ok(!/represents an active core concept in the knowledge base/i.test(noIsA));
  assert.ok(noIsA.split(/[.!?]+/).filter((s) => s.trim().length > 4).length >= 2);

  // Cloud synthesis survives stem overlap without collapsing to 1 sentence
  const stemColliding = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
    "state pattern dynamics",
    null,
    { contextTokens: ["tangent", "variance"] }
  );
  assert.ok(stemColliding.split(/[.!?]+/).filter((s) => s.trim().length > 4).length >= 2);

  // ReasoningEngine must not mutate graph on analytical explain query
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  graph.add("tangent", 0.8);
  graph.add("variance", 0.8);
  const agent = {
    _offline: true,
    graph,
    hierarchical: { nodes: new Map() },
    workingMemory: { nodes: new Map(), buffer: [] },
    emotions: { state: null },
    dialogue: null,
    thoughtChain: null,
    temporalEngine: null,
    analogyEngine: null,
    swarm: { hasActivePeers: () => false, getHiveConsensus: async () => null },
    autonomousWebForage: () => {},
    trackSequence: () => {},
  };
  graph.agent = agent;
  BitIntel.agent = agent;
  const reasoning = new ReasoningEngine(agent);
  try {
    const sizeBefore = graph.nodes.size;
    const reply = await reasoning.handleConversation(prompt);
    const sizeAfter = graph.nodes.size;
    assert.equal(sizeAfter, sizeBefore, "analytical explain query must not pollute graph.nodes");
    assert.ok(!/represents an active core concept in the knowledge base/i.test(reply));
    assert.ok(reply.split(/[.!?]+/).filter((s) => s.trim().length > 4).length >= 2);
    assert.match(reply.toLowerCase(), /\b(?:tangent|variance)\b/);
  } finally {
    reasoning.logicEngine?.destroy?.();
  }
});
