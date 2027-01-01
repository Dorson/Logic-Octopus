import test from "node:test";
import assert from "node:assert/strict";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { TruthMaintenanceEngine } from "../src/cognition/TruthMaintenanceEngine.js";
import { GraphManager } from "../src/memory/GraphManager.js";

const CAUSAL_ASSERTION = "The catalyst causes a reaction.";
const CAUSAL_CLAIM_ID = "fact:catalyst:causes:positive:reaction";

function createHarness(t) {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] },
    metaprocess: { goalManager: { goals: [], getCurrentGoal: () => null } },
    thoughtChain: { learningDesires: [], lastOutputParams: null },
    curiosity: 0.1,
  };
  agent.truthMaintenanceEngine = new TruthMaintenanceEngine(agent);
  agent.knowledge = new KnowledgeManager(agent);
  const selector = new AutonomousThoughtSelector(agent, { minUsefulWorkThreshold: 0.32 });
  t.after(() => {
    selector.destroy();
    graph.destroy();
  });
  return { agent, graph, selector, knowledge: agent.knowledge, tms: agent.truthMaintenanceEngine };
}

function prepareFrontierNode(node) {
  node.blf = 0.449;
  node.curiosity = 0.10;
  node.fam = 32;
}

function findGraphFrontierCandidate(selector, node) {
  return selector.gatherCandidateInquiries()
    .find(candidate => candidate.node?.id === node.id);
}

function findNode(graph, label) {
  return [...graph.nodes.values()].find(node => node.lbl === label) || null;
}

test("isolated low-belief graph nodes do not become causal or frontier inquiries", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("promulgate", 0.5);
  prepareFrontierNode(node);

  assert.deepEqual(node.oIds, []);
  assert.equal(findGraphFrontierCandidate(selector, node), undefined);
});

test("the neutral GraphManager belief prior alone does not admit an ordinary connected frontier node", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("neutral prior node");
  const target = graph.add("neighbor for neutral prior");
  assert.equal(node.blf, 0.5);
  assert.equal(Object.hasOwn(node, "curiosity"), false);
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");

  assert.equal(findGraphFrontierCandidate(selector, node), undefined);
});

test("belief exactly at the documented 0.45 high-belief boundary is not a low-belief signal", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("belief threshold node");
  const target = graph.add("belief threshold neighbor");
  node.blf = 0.45;
  node.curiosity = 0.10;
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");
  assert.equal(findGraphFrontierCandidate(selector, node), undefined);
});

test("explicit high node curiosity remains an independent admission signal at neutral belief", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("curiosity signal node");
  const target = graph.add("curiosity signal neighbor");
  assert.equal(node.blf, 0.5);
  node.curiosity = 0.46;
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
  assert.equal(candidate.concept, node.lbl);
  assert.equal(candidate.structuredCausalHypothesis, undefined);
});

test("curiosity exactly at its threshold does not admit a neutral-prior graph node", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("threshold curiosity node");
  const target = graph.add("threshold curiosity neighbor");
  assert.equal(node.blf, 0.5);
  node.curiosity = 0.45;
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");

  assert.equal(findGraphFrontierCandidate(selector, node), undefined);
});

test("a belief just below the documented 0.45 high-belief boundary remains eligible", t => {
  const { graph, selector } = createHarness(t);
  const node = graph.add("below neutral belief node");
  const target = graph.add("below neutral neighbor");
  node.blf = 0.449;
  node.curiosity = 0.10;
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
});

test("semantic-prototype neighbors remain available as non-causal frontier exploration", t => {
  const { graph, selector, agent } = createHarness(t);
  const node = graph.add("promulgate", 0.5);
  const target = graph.add("related concept", 0.5);
  prepareFrontierNode(node);
  graph.addNeighbor(node, target.id, target.lbl, "semantic_prototype");

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
  assert.match(candidate.seed, /^Explore semantic neighbors of promulgate/);
  assert.doesNotMatch(candidate.seed, /\b(?:causal|causes?|deduce)\b/i);
  assert.equal(candidate.structuredCausalHypothesis, undefined);
  assert.equal(selector.getCandidateProvenance(candidate)?.producer, "GRAPH_FRONTIER");
  assert.equal(agent.knowledge.getActiveStructuredCausalHypothesisForNode(node), null);
});

test("a raw causes edge and a stale structuredVerbs marker are not enough for CAUSAL_TEST", t => {
  const { graph, selector, agent } = createHarness(t);
  const node = graph.add("catalyst", 0.5);
  const target = graph.add("reaction", 0.5);
  prepareFrontierNode(node);
  // Protected-token co-occurrence can create this edge without a structured
  // assertion. Simulate the conservative worst case: the explicit-verb marker
  // is also present, but there is no matching active Truth Maintenance claim.
  node.structuredVerbs = ["causes"];
  graph.addNeighbor(node, target.id, target.lbl, "causes");

  assert.equal(agent.knowledge.getActiveStructuredCausalHypothesisForNode(node), null);
  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
  assert.equal(candidate.structuredCausalHypothesis, undefined);
  assert.doesNotMatch(candidate.seed, /\b(?:causal|causes?|deduce)\b/i);
});

test("an active structured causal assumption remains testable at neutral prior", t => {
  const { graph, selector, knowledge, tms, agent } = createHarness(t);
  const receipt = knowledge.ingestStructuredAssertion(CAUSAL_ASSERTION, 0.8);
  assert.equal(receipt?.stored, true);
  assert.equal(receipt?.subject, "catalyst");
  assert.equal(receipt?.verb, "causes");
  assert.equal(receipt?.object, "reaction");

  const node = findNode(graph, "catalyst");
  const target = findNode(graph, "reaction");
  assert.ok(node && target);
  // An active structured hypothesis remains independently testable even when
  // the node has only the neutral 0.5 prior and no live edge. It is still an
  // UNVERIFIED_STRUCTURED_ASSUMPTION, not independent evidence.
  node.blf = 0.5;
  node.curiosity = 0.10;
  node.fam = 32;
  // The actual structured claim is encoded in the graph's typed causal edge.
  // Keep that edge intact; this control tests the neutral-BLF admission path.
  const assumption = tms.nodes.get(CAUSAL_CLAIM_ID);
  assert.equal(assumption?.status, "IN");
  assert.equal(assumption?.isAssumption, true);
  assert.equal(assumption?.metadata?.source, "structured");

  const hypothesis = knowledge.getActiveStructuredCausalHypothesisForNode(node);
  assert.deepEqual(hypothesis, {
    claimId: CAUSAL_CLAIM_ID,
    subject: "catalyst",
    verb: "causes",
    object: "reaction",
    locator: "",
    locatorType: "UNKNOWN",
    polarity: "positive",
    source: "structured",
    epistemicStatus: "UNVERIFIED_STRUCTURED_ASSUMPTION",
    independentEvidence: false,
  });

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "CAUSAL_TEST");
  assert.deepEqual(candidate.structuredCausalHypothesis, hypothesis);
  assert.match(candidate.seed, /explicit, unverified structured causal hypothesis/i);
  assert.equal(candidate.inputParams, undefined);
  assert.equal(tms.nodes.get(CAUSAL_CLAIM_ID).status, "IN");
});

test("retraction plus a reintroduced heuristic causes edge cannot revive a causal test", t => {
  const { graph, selector, knowledge, tms, agent } = createHarness(t);
  assert.equal(knowledge.ingestStructuredAssertion(CAUSAL_ASSERTION, 0.8)?.stored, true);
  const node = findNode(graph, "catalyst");
  const target = findNode(graph, "reaction");
  assert.ok(node && target);
  prepareFrontierNode(node);

  const retraction = knowledge.retractStructuredAssertion("Retract: " + CAUSAL_ASSERTION);
  assert.equal(retraction?.retracted, true);
  const assumption = tms.nodes.get(CAUSAL_CLAIM_ID);
  assert.equal(assumption?.status, "OUT");
  assert.equal(assumption?.isAssumption, false);

  // Recreate a word-order/co-occurrence edge after retraction. Even a stale
  // structuredVerbs marker cannot revive a retracted assumption.
  node.structuredVerbs = ["causes"];
  graph.addNeighbor(node, target.id, target.lbl, "causes");
  assert.equal(agent.knowledge.getActiveStructuredCausalHypothesisForNode(node), null);

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
  assert.equal(candidate.structuredCausalHypothesis, undefined);
});

test("a live structured non-causal assertion remains frontier exploration, not a causal test", t => {
  const { graph, selector, knowledge, tms } = createHarness(t);
  assert.equal(
    knowledge.ingestStructuredAssertion("The zephyrite gauge measures pressure.", 0.8)?.stored,
    true
  );
  const node = findNode(graph, "zephyrite gauge");
  assert.ok(node);
  prepareFrontierNode(node);

  const candidate = findGraphFrontierCandidate(selector, node);
  assert.ok(candidate);
  assert.equal(candidate.type, "FRONTIER_EXPLORATION");
  assert.equal(candidate.structuredCausalHypothesis, undefined);
  assert.ok(tms.nodes.size > 0, "the non-causal control really has a structured TMS assumption");
});
