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
  { GraphManager },
  { BitwiseMDLCompressor },
  { CognitionManager },
  { KnowledgeManager },
  { TruthMaintenanceEngine },
  { DialecticSynthesisFlywheel },
  { LongHorizonFlywheelEngine },
  { MirrorDescentLyapunovFlowEngine },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { DialogueManager },
  { FocusedThoughtChainEngine },
  { EpistemicEvidenceLedger },
  { WorkingMemory },
  { SDR },
] = await Promise.all([
  import("../src/memory/GraphManager.js"),
  import("../src/memory/BitwiseMDLCompressor.js"),
  import("../src/agent/CognitionManager.js"),
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/TruthMaintenanceEngine.js"),
  import("../src/cognition/DialecticSynthesisFlywheel.js"),
  import("../src/cognition/LongHorizonFlywheelEngine.js"),
  import("../src/cognition/MirrorDescentLyapunovFlowEngine.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/cognition/DialogueManager.js"),
  import("../src/engine/FocusedThoughtChainEngine.js"),
  import("../src/cognition/EpistemicEvidenceLedger.js"),
  import("../src/memory/WorkingMemory.js"),
  import("../src/core/structs.js"),
]);

function createHarnessAgent() {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const workingMemory = new WorkingMemory();
  const mdlf = new MirrorDescentLyapunovFlowEngine();
  const classifier = new BitwiseGrammarClassifier();

  const agent = {
    graph,
    workingMemory,
    grammarClassifier: classifier,
    mdlf,
    mdlfEngine: mdlf,
    curiosity: 0.5,
    boredom: 0.2,
    coherence: 0.72,
    preservation: 0.6,
    entropy: 0.22,
    energy: 0.9,
    fitness: 0.6,
    shifts: 0,
    state: "ONLINE",
    ctxWindow: [],
    ctxSDR: SDR.acquire(),
    thoughtSelector: {
      wisdomScore: 10,
      epistemicMaturity: 0.11,
      wisdomTitle: "Initiate",
      getMaturityTitle() { return "Seeker"; },
    },
    emotions: {
      state: null,
      update() {
        return { curiosity: 0.5, boredom: 0.2, energy: 0.9 };
      },
    },
    drives: { getThrottleFactor: () => 0 },
    goalManager: { getCurrentGoal: () => null },
    reasoning: { logicEngine: null },
  };

  agent.epistemicEvidenceLedger = new EpistemicEvidenceLedger(agent);
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new DialogueManager(agent);
  agent.truthMaintenanceEngine = new TruthMaintenanceEngine(agent);
  agent.jtms = agent.truthMaintenanceEngine;
  agent.dialecticFlywheel = new DialecticSynthesisFlywheel(agent);
  agent.flywheelEngine = new LongHorizonFlywheelEngine(agent);
  agent.flywheelEngine.lastEntropy = 0.22;
  agent.cognition = new CognitionManager(agent);
  agent.knowledge = new KnowledgeManager(agent);

  const cleanup = () => {
    try { agent.dialogue.destroy(); } catch (_) {}
    try { agent.cognition.destroy(); } catch (_) {}
    try { agent.truthMaintenanceEngine.destroy(); } catch (_) {}
    try { agent.epistemicEvidenceLedger.destroy(); } catch (_) {}
    try { mdlf.destroy(); } catch (_) {}
    try { SDR.release(agent.ctxSDR); } catch (_) {}
  };

  return { agent, graph, cleanup };
}

test("Two-Part LSH MDL graph compaction saves MDL bits, bounds runtime, preserves protected/structured nodes, and leaks zero SDRs", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const FLAG_PROTECTED = 32;

  // Populate 120 background concepts + 8 redundant near-duplicate pairs sharing neighbors
  for (let i = 0; i < 120; i++) {
    graph.add(`bg_domain_concept_${i}`, 0.5);
  }
  const hub = graph.add("mdl_shared_hub", 0.8);
  for (let i = 0; i < 8; i++) {
    const canon = graph.add(`mdl_canon_${i}`, 0.75);
    const dup = graph.add(`mdl_canon_${i}_dup`, 0.52);
    if (canon.sdr) {
      const near = canon.sdr.clone();
      near.b[0] = (near.b[0] ^ 1) >>> 0;
      graph.updateNodeSDR(dup.id, near);
    }
    graph.addNeighbor(canon, hub.id, hub.lbl, "assoc");
    graph.addNeighbor(dup, hub.id, hub.lbl, "assoc");
  }

  // Protected + structured negation traps sharing identical SDRs
  const p1 = graph.add("protected_axiom_1", 0.9, true);
  const p2 = graph.add("protected_axiom_2", 0.9, true);
  p1.flags |= FLAG_PROTECTED;
  p2.flags |= FLAG_PROTECTED;
  graph.updateNodeSDR(p2.id, p1.sdr.clone());

  const f1 = graph.add("fact_negation:do:emit:alpha|", 0.8);
  const f2 = graph.add("fact_negation:do:emit:beta|", 0.8);
  graph.updateNodeSDR(f2.id, f1.sdr.clone());

  const poolBefore = SDR._pool.length;
  const stats1 = graph.compactGraphMDL({ budgetMs: 4.0, sampleSize: 160 });
  const stats2 = graph.compactGraphMDL({ budgetMs: 4.0, sampleSize: 160 });
  const totalMerged = stats1.mergedCount + stats2.mergedCount;
  const totalSaved = stats1.mdlBitsSaved + stats2.mdlBitsSaved;
  const totalElapsed = stats1.elapsedMs + stats2.elapsedMs;

  assert.ok(stats1 && typeof stats1 === "object", "compactGraphMDL must return structured telemetry");
  assert.ok(stats1.mergedCount >= 1 && totalMerged >= 8, `Expected >= 1 cold-tick and >= 8 two-tick redundant nodes merged via Two-Part MDL, got ${stats1.mergedCount} + ${stats2.mergedCount}`);
  assert.ok(totalSaved > 0, `Expected positive Two-Part MDL bits saved, got ${totalSaved}`);
  assert.ok(totalElapsed <= 12.0, `Expected bounded execution <= 12ms across 2 ticks, got ${totalElapsed}ms`);
  assert.equal(graph.nodes.has(p1.id) && graph.nodes.has(p2.id), true, "FLAG_PROTECTED nodes must never be merged");
  assert.equal(graph.nodes.has(f1.id) && graph.nodes.has(f2.id), true, "Structured fact nodes must never be merged");
  assert.ok(SDR._pool.length >= poolBefore, "Merged SDRs must be returned cleanly to pool without leaks");
});

test("Multi-wave contradiction -> retraction releases temporary conflict surcharge without ratchet lockup while keeping Phase 637 context-partition honesty", () => {
  const { agent, cleanup } = createHarnessAgent();
  try {
    agent.cognition.metaReasoning();
    const initialEntropy = agent.entropy;

    // Run 5 sequential conflict -> retraction waves
    for (let wave = 0; wave < 5; wave++) {
      const subj = `telemetry probe ${wave}`;
      agent.knowledge.ingestStructuredAssertion(`The ${subj} measures flux in teslas.`, 0.8);
      agent.knowledge.ingestStructuredAssertion(`The ${subj} does not measure flux in teslas.`, 0.8);
      agent.cognition.metaReasoning();
      assert.ok(agent.entropy > initialEntropy + 0.05, `Wave ${wave}: conflict must spike entropy (got ${agent.entropy} vs ${initialEntropy})`);

      agent.knowledge.retractStructuredAssertion(`Retract: The ${subj} does not measure flux in teslas.`);
      agent.cognition.metaReasoning();
      assert.equal(agent.knowledge.getStructuredConflictSummary().totalConflicts, 0);
      assert.ok(agent.entropy < 0.45, `Wave ${wave}: retraction must release temporary conflict surcharge cleanly without ratchet lockup (got ${agent.entropy})`);
    }

    // Phase 637 strict context-partition check: context partitioning must NOT lower global entropy or award fake wisdom
    const prePartWisdom = agent.thoughtSelector.wisdomScore;
    agent.knowledge.ingestStructuredAssertion("The obsidian probe measures pressure in kilopascals.", 0.85);
    agent.knowledge.ingestStructuredAssertion("The obsidian probe does not measure pressure in kilopascals.", 0.85);
    agent.cognition.metaReasoning();
    const duringConflictEntropy = agent.entropy;
    const partRes = agent.knowledge.reconcileStructuredConflict({
      subject: "obsidian probe",
      verb: "measures",
      thesisObject: "pressure",
      thesisContext: "chamber A",
      antithesisObject: "pressure",
      antithesisContext: "chamber B",
      domain: "HonestyCheck",
    });
    assert.equal(partRes.resolutionStatus, "CONTEXT_PARTITIONED");
    assert.equal(partRes.epistemicallyResolved, false);
    assert.ok(agent.entropy >= duringConflictEntropy - 1e-6, "Context partitioning must preserve conflict floor");
    assert.equal(agent.thoughtSelector.wisdomScore, prePartWisdom, "Context partitioning must award zero fake wisdom");

    // Genuine MDL graph compaction reduces structural entropy cleanly in LongHorizonFlywheelEngine
    const hub = agent.graph.add("lyapunov_hub", 0.8);
    for (let i = 0; i < 6; i++) {
      const aNode = agent.graph.add(`lyapunov_node_${i}`, 0.7);
      const bNode = agent.graph.add(`lyapunov_node_${i}_clone`, 0.5);
      agent.graph.updateNodeSDR(bNode.id, aNode.sdr.clone());
      agent.graph.addNeighbor(aNode, hub.id, hub.lbl, "assoc");
      agent.graph.addNeighbor(bNode, hub.id, hub.lbl, "assoc");
    }
    agent.knowledge.retractStructuredAssertion("Retract: The obsidian probe does not measure pressure in kilopascals.");
    agent.cognition.metaReasoning();
    const fwBefore = agent.flywheelEngine.stepCycle();
    const comp = agent.graph.compactGraphMDL({ budgetMs: 4.0, sampleSize: 80 });
    assert.ok(comp.mdlBitsSaved > 0);
    const fwAfter = agent.flywheelEngine.stepCycle();
    assert.ok(fwAfter.structuralEntropy <= fwBefore.structuralEntropy, "MDL bit reduction must reduce or stabilize structural entropy");
    assert.ok(fwAfter.mdlBitsSaved >= 0);
  } finally {
    cleanup();
  }
});

test("FocusedThoughtChainEngine strips dangling prepositions, truncates on word boundaries, and gates NUMERIC_MATH on prose", () => {
  const concepts = [
    ["Consolidate the causal dependency bindings regarding computation", "causal dependency bindings"],
    ["Harmonize epistemic boundary conditions concerning adaptive systems", "epistemic boundary conditions"],
    ["Analyze how cognitive coherence advances autonomous goal of semantic synthesis", "cognitive coherence"],
  ];
  for (const [input, forbiddenTail] of concepts) {
    const out = FocusedThoughtChainEngine.distillCoreConcept(input);
    assert.ok(out.length > 0);
    assert.ok(!/\b(?:regarding|concerning|about|around|into|onto|upon|with|from|by|as)$/i.test(out), `Dangling preposition remained in "${out}"`);
    if (forbiddenTail) {
      assert.ok(!out.includes("regarding") && !out.includes("concerning"), `Preposition leaked into "${out}"`);
    }
  }

  // Gate NUMERIC_MATH off prose prompts with no arithmetic/digits
  const { agent, cleanup } = createHarnessAgent();
  try {
    const tc = new FocusedThoughtChainEngine(agent);
    const scores = tc.detectDataType("How do boundary conditions shape adaptive system stability?");
    assert.equal(scores.NUMERIC_MATH, 0, "Prose prompt without numbers/math terms must receive zero NUMERIC_MATH affinity");
    for (let i = 0; i < 40; i++) {
      const m = tc.probabilisticSelectMethod(scores, 0.35);
      assert.notEqual(m, "NUMERIC_MATH", "NUMERIC_MATH must never be dispatched on prose prompts");
    }

    const mathScores = tc.detectDataType("Calculate 12 * 14 + 7 percentage ratio");
    assert.ok(mathScores.NUMERIC_MATH > 0.7, "Explicit arithmetic prompt must score high for NUMERIC_MATH");
  } finally {
    cleanup();
  }
});
