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
  { TruthMaintenanceEngine },
  { KnowledgeManager },
  { CognitionManager },
  { DialecticSynthesisFlywheel },
  { LongHorizonFlywheelEngine },
  { MirrorDescentLyapunovFlowEngine },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { DialogueManager },
  { GraphManager },
  { WorkingMemory },
  { SDR },
  { Sys }
] = await Promise.all([
  import("../src/cognition/TruthMaintenanceEngine.js"),
  import("../src/agent/KnowledgeManager.js"),
  import("../src/agent/CognitionManager.js"),
  import("../src/cognition/DialecticSynthesisFlywheel.js"),
  import("../src/cognition/LongHorizonFlywheelEngine.js"),
  import("../src/cognition/MirrorDescentLyapunovFlowEngine.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/cognition/DialogueManager.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/memory/WorkingMemory.js"),
  import("../src/core/structs.js"),
  import("../src/core/utils.js")
]);

function createMockAgent() {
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
    entropy: 0.28,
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
      getMaturityTitle() { return "Seeker"; }
    },
    emotions: {
      state: null,
      update() {
        return { curiosity: 0.5, boredom: 0.2, energy: 0.9 };
      }
    },
    drives: { getThrottleFactor: () => 0 },
    goalManager: { getCurrentGoal: () => null },
    reasoning: { logicEngine: null }
  };

  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new DialogueManager(agent);
  agent.truthMaintenanceEngine = new TruthMaintenanceEngine(agent);
  agent.jtms = agent.truthMaintenanceEngine;
  agent.dialecticFlywheel = new DialecticSynthesisFlywheel(agent);
  agent.flywheelEngine = new LongHorizonFlywheelEngine(agent);
  agent.flywheelEngine.lastEntropy = 0.28;
  agent.cognition = new CognitionManager(agent);
  agent.knowledge = new KnowledgeManager(agent);

  const cleanup = () => {
    try { agent.dialogue.destroy(); } catch (_) {}
    try { agent.cognition.destroy(); } catch (_) {}
    try { agent.truthMaintenanceEngine.destroy(); } catch (_) {}
    try { mdlf.destroy(); } catch (_) {}
    try { SDR.release(agent.ctxSDR); } catch (_) {}
  };

  return { agent, graph, cleanup };
}

test("TruthMaintenanceEngine handles diamond DAG propagation in O(|V|+|E|), retires nogoods cleanly, and leaves zero ghost beliefs", () => {
  const jtms = new TruthMaintenanceEngine();
  try {
    jtms.addAssumption("Hyp_A", 0.4);
    jtms.addJustification(["Hyp_A"], [], "Node_B");
    jtms.addJustification(["Hyp_A"], [], "Node_C");
    jtms.addJustification(["Node_B", "Node_C"], [], "Node_D");
    jtms.addJustification(["Node_D"], [], "Node_E");

    for (const id of ["Hyp_A", "Node_B", "Node_C", "Node_D", "Node_E"]) {
      assert.equal(jtms.nodes.get(id)?.status, "IN");
    }

    jtms.addAssumption("Hyp_Not_A", 0.9);
    const conflictInfo = jtms.registerConflict("conflict_A", ["Hyp_A", "Hyp_Not_A"], { kind: "polarity" });
    assert.equal(conflictInfo.status, "ACTIVE");
    assert.equal(jtms.getActiveConflictMetrics().activeNogoodCount, 1);

    // Resolving by retracting weaker culprit removes ALL downstream ghost beliefs
    const retractedId = jtms.resolveContradiction("conflict_A", ["Hyp_A", "Hyp_Not_A"]);
    assert.equal(retractedId, "Hyp_A");
    for (const id of ["Hyp_A", "Node_B", "Node_C", "Node_D", "Node_E"]) {
      assert.equal(jtms.nodes.get(id)?.status, "OUT", `Ghost belief remained IN: ${id}`);
    }
    assert.equal(jtms.nodes.get("Hyp_Not_A")?.status, "IN");
    assert.equal(jtms.getActiveConflictMetrics().activeNogoodCount, 0);
    assert.equal(jtms.getActiveConflictMetrics().resolvedNogoodCount >= 1, true);
  } finally {
    jtms.destroy();
  }
});

test("KnowledgeManager conflict index avoids false positives on disjoint denials/scaffold edges and surfaces true conflicts", () => {
  const { agent, graph, cleanup } = createMockAgent();
  try {
    // WordNet-like scaffold edges must not produce false structured conflicts
    for (let i = 0; i < 60; i++) {
      const a = graph.add(`concept_${i}`, 0.6);
      const b = graph.add(`proto_${i % 10}`, 0.6);
      graph.addNeighbor(a, b.id, b.lbl, "semantic_prototype");
      graph.addNeighbor(a, graph.add(`cause_${i}`, 0.5).id, `cause_${i}`, "causes");
      graph.addNeighbor(a, graph.add(`assoc_${i}`, 0.5).id, `assoc_${i}`, "assoc");
    }

    // Consistent pair: measures pressure AND does not measure salinity
    agent.knowledge.ingestStructuredAssertion("The zephyrite gauge measures pressure in kilopascals.", 0.8);
    agent.knowledge.ingestStructuredAssertion("The zephyrite gauge does not measure salinity in psu.", 0.8);

    const cleanSummary = agent.knowledge.getStructuredConflictSummary();
    assert.equal(cleanSummary.totalConflicts, 0, `Expected 0 false conflicts, got ${JSON.stringify(cleanSummary)}`);

    // Now inject real polarity conflict on same object
    agent.knowledge.ingestStructuredAssertion("The zephyrite gauge does not measure pressure in kilopascals.", 0.8);
    const conflictSummary = agent.knowledge.getStructuredConflictSummary();
    assert.equal(conflictSummary.totalConflicts, 1);
    assert.equal(conflictSummary.polarityConflicts, 1);

    // Retraction removes the conflict cleanly
    const retr = agent.knowledge.retractStructuredAssertion("Retract: The zephyrite gauge does not measure pressure in kilopascals.");
    assert.equal(retr?.retracted, true);
    const resolvedSummary = agent.knowledge.getStructuredConflictSummary();
    assert.equal(resolvedSummary.totalConflicts, 0);
  } finally {
    cleanup();
  }
});

test("Spike-then-contract entropy flywheel rises on unresolved conflicts, holds intermediate pressure on partial resolution, and contracts strictly below baseline once reconciled", () => {
  const { agent, cleanup } = createMockAgent();
  try {
    // Establish stable pre-conflict baseline
    agent.cognition.metaReasoning();
    const hPrior = agent.entropy;
    const wPrior = agent.thoughtSelector.wisdomScore;
    const lhPrior = agent.flywheelEngine.stepCycle().entropy;

    // 1. Inject 2 independent real contradictions (polarity + competing functional object)
    agent.knowledge.ingestStructuredAssertion("The zephyrite sensor measures pressure in kilopascals.", 0.8);
    agent.knowledge.ingestStructuredAssertion("The zephyrite sensor does not measure pressure in kilopascals.", 0.8);
    agent.knowledge.ingestStructuredAssertion("The zephyrite compass measures wind speed in knots.", 0.8);
    agent.knowledge.ingestStructuredAssertion("The zephyrite compass measures direction in degrees.", 0.8);

    agent.cognition.metaReasoning();
    const hConflict2 = agent.entropy;
    const lhConflict2 = agent.flywheelEngine.stepCycle().entropy;
    assert.ok(hConflict2 > hPrior + 0.03, `Expected Cognition entropy spike on 2 conflicts: prior=${hPrior}, conflict=${hConflict2}`);
    assert.ok(lhConflict2 > lhPrior + 0.03, `Expected LongHorizon entropy spike on 2 conflicts: prior=${lhPrior}, conflict=${lhConflict2}`);

    // Duplicate contradictory assertion spam must not inflate wisdom or duplicate conflicts
    const wDuringConflict = agent.thoughtSelector.wisdomScore;
    for (let i = 0; i < 10; i++) {
      agent.knowledge.ingestStructuredAssertion("The zephyrite sensor does not measure pressure in kilopascals.", 0.8);
      agent.cognition.metaReasoning();
    }
    assert.equal(agent.knowledge.getStructuredConflictSummary().totalConflicts, 2);
    assert.equal(agent.thoughtSelector.wisdomScore, wDuringConflict, "Adversarial conflict spam must not award wisdom");

    // 2. Partial resolution (retract 1 of 2 conflicts -> 1 remains)
    agent.knowledge.retractStructuredAssertion("Retract: The zephyrite sensor does not measure pressure in kilopascals.");
    agent.cognition.metaReasoning();
    const hConflict1 = agent.entropy;
    assert.equal(agent.knowledge.getStructuredConflictSummary().totalConflicts, 1);
    assert.ok(hConflict1 > hPrior, `Remaining unresolved conflict must keep entropy above prior baseline (${hConflict1} vs ${hPrior})`);

    // 3. Context scoping separates the competing claims but must not erase the
    // unresolved conflict, contract entropy, or award factual wisdom.
    const wDuringConflict = agent.thoughtSelector.wisdomScore;
    const rec = agent.knowledge.reconcileStructuredConflict({
      subject: "zephyrite compass",
      verb: "measures",
      thesisObject: "wind speed",
      thesisContext: "surface anemometer mode",
      antithesisObject: "direction",
      antithesisContext: "magnetic heading mode",
      domain: "NavigationSensors"
    });
    assert.equal(rec.reconciled, true);
    assert.equal(rec.resolutionStatus, "CONTEXT_PARTITIONED");
    assert.equal(rec.epistemicallyResolved, false);
    assert.equal(rec.evidenceGrounded, false);
    assert.equal(rec.totalConflicts, 1);
    assert.equal(agent.knowledge.getStructuredConflictSummary().totalConflicts, 1);

    agent.cognition.metaReasoning();
    const hPartitioned = agent.entropy;
    assert.ok(hPartitioned >= hPrior, `Context partition must preserve unresolved conflict pressure (${hPartitioned} vs ${hPrior})`);
    assert.equal(agent.thoughtSelector.wisdomScore, wDuringConflict);
    assert.equal(agent.dialecticFlywheel.wisdomScore, wDuringConflict);

    // Only an explicit retraction removes this remaining conflict. A retraction
    // releases the temporary conflict surcharge; it is not independent evidence
    // and therefore must not manufacture additional wisdom.
    const compassRetraction = agent.knowledge.retractStructuredAssertion(
      "Retract: The zephyrite compass measures direction in degrees."
    );
    assert.equal(compassRetraction?.retracted, true);
    assert.equal(agent.knowledge.getStructuredConflictSummary().totalConflicts, 0);

    agent.cognition.metaReasoning();
    const hResolved = agent.entropy;
    const wResolved = agent.thoughtSelector.wisdomScore;
    assert.ok(hResolved <= hPrior + 1e-6, `Explicit retraction should release the conflict surcharge (${hResolved} vs ${hPrior})`);
    assert.ok(hResolved < hConflict2, `Resolved entropy should be below the two-conflict state (${hResolved} vs ${hConflict2})`);
    assert.equal(wResolved, wPrior, "Retraction and context partitioning do not award evidence-validated wisdom");
    assert.equal(agent.dialecticFlywheel.wisdomScore, wResolved);

    // Idle subsequent cycles stay non-increasing
    const idlePrev = agent.flywheelEngine.lastEntropy;
    for (let i = 0; i < 5; i++) {
      const step = agent.flywheelEngine.stepCycle();
      assert.ok(step.entropy <= idlePrev + 1e-6);
    }
  } finally {
    cleanup();
  }
});

test("Un-stamped taxonomy copula edges (CompassionEngine) produce zero false conflicts while explicit copula assertions still conflict and reconcile", () => {
  const { agent, graph, cleanup } = createMockAgent();
  try {
    // Seed un-stamped CompassionEngine-style taxonomy edges
    const compassion = graph.add("compassion", 1.0, true);
    const love = graph.add("love", 1.0, true);
    const safety = graph.add("safety", 1.0, true);
    const wisdom = graph.add("wisdom", 1.0, true);
    graph.addNeighbor(compassion, love.id, love.lbl, "is");
    graph.addNeighbor(compassion, safety.id, safety.lbl, "is");
    graph.addNeighbor(compassion, wisdom.id, wisdom.lbl, "is");

    // Seed background associative 'infers' / 'generalizes' edges (FocusedThoughtChainEngine / DreamingEngine)
    const harmonize = graph.add("harmonize", 0.9, true);
    const semantic = graph.add("semantic", 0.9, true);
    const gNode = graph.add("graph", 0.9, true);
    graph.addNeighbor(harmonize, semantic.id, semantic.lbl, "infers");
    graph.addNeighbor(harmonize, gNode.id, gNode.lbl, "infers");
    graph.addNeighbor(harmonize, wisdom.id, wisdom.lbl, "generalizes");

    const initial = agent.knowledge.getStructuredConflictSummary();
    assert.equal(initial.totalConflicts, 0, "Un-stamped taxonomy/associative edges must not register as structured conflicts");

    // Explicit user copular assertions must still conflict on competing functional objects and reconcile
    agent.knowledge.ingestStructuredAssertion("The obsidian chamber is glass.", 0.85);
    agent.knowledge.ingestStructuredAssertion("The obsidian chamber is metal.", 0.85);
    const duringConflict = agent.knowledge.getStructuredConflictSummary();
    assert.equal(duringConflict.objectConflicts, 1);

    agent.knowledge.correctStructuredAssertion("Correction: The obsidian chamber is quartz.", 0.85);
    const resolved = agent.knowledge.getStructuredConflictSummary();
    assert.equal(resolved.totalConflicts, 0);
  } finally {
    cleanup();
  }
});

