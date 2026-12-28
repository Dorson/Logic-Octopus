import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { TruthMaintenanceEngine } from "../src/cognition/TruthMaintenanceEngine.js";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { selectStructuredThoughtChainQACandidate } from "../src/engine/ThoughtChainQACandidate.js";

const ASSERTION = "The zephyrite gauge measures pressure.";
const SUBJECT = "zephyrite gauge";
const PREDICATE = "measures";
const OBJECT = "pressure";
const CLAIM_ID = "fact:" + SUBJECT + ":" + PREDICATE + ":positive:" + OBJECT;

function createHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] },
  };
  agent.truthMaintenanceEngine = new TruthMaintenanceEngine(agent);
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.knowledge = new KnowledgeManager(agent);
  return { agent, graph, classifier, tms: agent.truthMaintenanceEngine, qa: agent.qaEngine, knowledge: agent.knowledge };
}

// This test-only adapter represents the safety contract a future production
// producer must enforce before attaching structuredProposition to a chain step.
// The candidate selector itself validates shape/source type, not JTMS liveness.
function propositionFromActiveClaim(node, assertion) {
  if (
    !node ||
    node.id !== CLAIM_ID ||
    node.status !== "IN" ||
    node.isAssumption !== true ||
    node.metadata?.source !== "structured" ||
    node.metadata?.subject !== SUBJECT ||
    node.metadata?.verb !== PREDICATE ||
    node.metadata?.object !== OBJECT ||
    node.metadata?.polarity !== "positive"
  ) return null;

  return {
    schema: "structured-svo/v1",
    subject: node.metadata.subject,
    predicate: node.metadata.verb,
    object: node.metadata.object,
    assertion,
    polarity: node.metadata.polarity,
    provenance: {
      kind: "structured-memory-claim",
      id: node.id,
    },
  };
}

test("a real active JTMS structured-memory claim can back an internal QA candidate, but not external verification", () => {
  const harness = createHarness();
  try {
    const receipt = harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    assert.equal(receipt?.stored, true);
    assert.equal(receipt?.subject, SUBJECT);
    assert.equal(receipt?.verb, PREDICATE);
    assert.equal(receipt?.object, OBJECT);

    // The stable claim currently exists internally, but KnowledgeManager does
    // not return its identity as part of the ingestion receipt.
    const node = harness.tms.nodes.get(CLAIM_ID);
    assert.ok(node, "the deterministic JTMS claim node must exist");
    assert.equal(node.id, CLAIM_ID);
    assert.equal(node.status, "IN");
    assert.equal(node.isAssumption, true);
    assert.equal(node.metadata?.source, "structured");
    assert.equal(receipt.claimId, undefined);

    const proposition = propositionFromActiveClaim(node, ASSERTION);
    assert.ok(proposition, "an active, matching JTMS claim can produce a typed QA input");
    const selection = selectStructuredThoughtChainQACandidate([
      { concept: SUBJECT, structuredProposition: proposition },
    ]);
    assert.equal(selection.reason, null);
    assert.equal(selection.candidate?.provenance.id, CLAIM_ID);

    const assessment = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(assessment?.parseEligible, true);
    assert.equal(assessment?.verified, false);
    assert.equal(assessment?.independentEvidence, false);
    assert.notEqual(assessment?.verificationStatus, "VERIFIED");
  } finally {
    harness.knowledge.destroy?.();
  }
});

test("retraction invalidates the producer-side claim receipt; the selector alone does not authenticate liveness", () => {
  const harness = createHarness();
  try {
    harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    const node = harness.tms.nodes.get(CLAIM_ID);
    const proposition = propositionFromActiveClaim(node, ASSERTION);
    assert.ok(proposition);

    const retraction = harness.knowledge.retractStructuredAssertion("Retract: " + ASSERTION);
    assert.equal(retraction?.retracted, true);
    assert.equal(node.isAssumption, false);
    assert.equal(node.status, "OUT");
    assert.equal(propositionFromActiveClaim(node, ASSERTION), null);

    // This is intentional and documents the layer boundary: the selector is
    // not an authenticity checker. A production producer must validate the
    // active JTMS node before attaching the typed proposition.
    const shapeOnly = selectStructuredThoughtChainQACandidate([
      { structuredProposition: proposition },
    ]);
    assert.equal(shapeOnly.reason, null);
    assert.equal(shapeOnly.candidate?.provenance.id, CLAIM_ID);
  } finally {
    harness.knowledge.destroy?.();
  }
});

test("current production chain-step generation creates concept summaries, not typed SVO propositions", async () => {
  const source = await readFile(
    new URL("../src/engine/FocusedThoughtChainEngine.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("orderStratifiedChain(known, uncertain, foraged)");
  const end = source.indexOf("detectDataType(text)", start);
  assert.ok(start >= 0 && end > start, "the production stratified step builder must remain locatable");
  const builder = source.slice(start, end);

  assert.ok(builder.includes("functions as a grounded baseline concept"));
  assert.equal(builder.includes("structuredProposition:"), false);
  assert.ok(source.includes("selectStructuredThoughtChainQACandidate("));
});
