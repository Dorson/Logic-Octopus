import test from "node:test";
import assert from "node:assert/strict";

// Keep singleton import timers and message ports from holding the test process open.
const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};
const OriginalMessageChannel = globalThis.MessageChannel;
if (typeof OriginalMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OriginalMessageChannel {
    constructor() {
      super();
      this.port1?.unref?.();
      this.port2?.unref?.();
    }
  };
}

const [
  { KnowledgeManager },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { GraphManager },
] = await Promise.all([
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/memory/GraphManager.js"),
]);

const SUBJECT = "zephyrite gauge";
const ASSERTION = "The zephyrite gauge measures pressure.";
const EXPECTED_OBJECT = "pressure";

function makeHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] },
  };
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.knowledge = new KnowledgeManager(agent);
  return { agent, graph, qa: agent.qaEngine, knowledge: agent.knowledge };
}

function assessAgainstPriorMemory(harness) {
  const tensorAssessment = harness.qa.autonomousVerifyAssertion(ASSERTION);
  assert.equal(tensorAssessment.parseEligible, true);
  assert.equal(tensorAssessment.verified, false);
  assert.equal(tensorAssessment.independentEvidence, false);
  const structuredMemory = harness.knowledge.answerQuestionFromMemory(tensorAssessment.question);
  let structuredStatus = "NO_PRIOR_STRUCTURED_MEMORY";
  if (structuredMemory?.conflict) structuredStatus = "CONFLICT";
  else if (structuredMemory?.polarity === "negative" || structuredMemory?.source === "structured-memory-negative") structuredStatus = "PRIOR_DENIAL";
  else if (structuredMemory?.source === "structured-memory" || structuredMemory?.source === "structured-memory-subject") {
    structuredStatus = String(structuredMemory.object || "").toLowerCase() === EXPECTED_OBJECT
      ? "EXACT_PRIOR_MEMORY_MATCH"
      : "PRIOR_MEMORY_MISMATCH";
  }
  return { tensorAssessment, structuredMemory, structuredStatus };
}

test("prior exact structured memory gives an exact internal-consistency signal without external verification", () => {
  const harness = makeHarness();
  try {
    const stored = harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    assert.equal(stored?.subject, SUBJECT);
    const result = assessAgainstPriorMemory(harness);
    assert.equal(result.tensorAssessment.question, "What does zephyrite gauge measure?");
    assert.equal(result.structuredStatus, "EXACT_PRIOR_MEMORY_MATCH");
    assert.equal(result.structuredMemory?.source, "structured-memory");
    assert.equal(result.structuredMemory?.object, EXPECTED_OBJECT);
    assert.equal(result.tensorAssessment.independentEvidence, false);
    assert.equal(result.tensorAssessment.verified, false);
  } finally { harness.knowledge.destroy?.(); }
});

test("a different prior object is a mismatch and must not be reinterpreted as a match", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion("The zephyrite gauge measures voltage.", 0.8);
    const result = assessAgainstPriorMemory(harness);
    assert.equal(result.structuredStatus, "PRIOR_MEMORY_MISMATCH");
    assert.equal(result.structuredMemory?.object, "voltage");
    assert.equal(result.tensorAssessment.verified, false);
    assert.equal(result.tensorAssessment.independentEvidence, false);
  } finally { harness.knowledge.destroy?.(); }
});

test("conflicting positive objects remain explicitly ambiguous", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion("The zephyrite gauge measures pressure.", 0.8);
    harness.knowledge.ingestStructuredAssertion("The zephyrite gauge measures voltage.", 0.8);
    const result = assessAgainstPriorMemory(harness);
    assert.equal(result.structuredStatus, "CONFLICT");
    assert.equal(result.structuredMemory?.source, "structured-memory-polarity-conflict");
    assert.match(result.structuredMemory?.text || "", /conflicting/i);
    assert.equal(result.tensorAssessment.verified, false);
    assert.equal(result.tensorAssessment.independentEvidence, false);
  } finally { harness.knowledge.destroy?.(); }
});

test("a prior stored denial is not treated as positive support", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion("The zephyrite gauge does not measure pressure.", 0.8);
    const result = assessAgainstPriorMemory(harness);
    assert.equal(result.structuredStatus, "PRIOR_DENIAL");
    assert.equal(result.structuredMemory?.polarity, "negative");
    assert.equal(result.structuredMemory?.source, "structured-memory-negative");
    assert.equal(result.tensorAssessment.verified, false);
    assert.equal(result.tensorAssessment.independentEvidence, false);
  } finally { harness.knowledge.destroy?.(); }
});

test("absent prior structured memory returns null and remains eligible for the existing tensor fallback", () => {
  const harness = makeHarness();
  try {
    const result = assessAgainstPriorMemory(harness);
    assert.equal(result.structuredMemory, null);
    assert.equal(result.structuredStatus, "NO_PRIOR_STRUCTURED_MEMORY");
    assert.equal(result.tensorAssessment.parseEligible, true);
    assert.equal(result.tensorAssessment.verified, false);
    assert.equal(result.tensorAssessment.independentEvidence, false);
  } finally { harness.knowledge.destroy?.(); }
});
