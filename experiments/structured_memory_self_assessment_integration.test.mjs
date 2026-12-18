import test from "node:test";
import assert from "node:assert/strict";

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

const ASSERTION = "The engine reduces entropy.";
const QUESTION = "What does engine reduce?";

function makeHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = { graph, grammarClassifier: classifier, workingMemory: { nodes: new Map(), buffer: [] } };
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.knowledge = new KnowledgeManager(agent);
  const originalAnswerQuestion = agent.qaEngine.answerQuestion.bind(agent.qaEngine);
  let tensorFallbackCalls = 0;
  agent.qaEngine.answerQuestion = (...args) => {
    tensorFallbackCalls += 1;
    return originalAnswerQuestion(...args);
  };
  return { agent, graph, qa: agent.qaEngine, knowledge: agent.knowledge, tensorFallbackCount: () => tensorFallbackCalls };
}

function assertEpistemicBoundary(result) {
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
}

test("unique prior positive structured memory is used before tensor self-assessment", () => {
  const harness = makeHarness();
  try {
    const stored = harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    assert.equal(stored?.subject, "engine");
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.question, QUESTION);
    assert.equal(result.retrievalSource, "structured-memory");
    assert.equal(result.structuredMemorySource, "structured-memory");
    assert.equal(result.retrievedAnswer, "entropy");
    assert.equal(result.retrievalMatchesExpected, true);
    assert.equal(result.internallyConsistent, true);
    assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.similarity, null);
    assert.equal(harness.tensorFallbackCount(), 0, "an exact structured-memory result should bypass tensor fallback");
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("a different prior positive object is an internal mismatch and blocks tensor fallback", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion("The engine reduces gravity.", 0.8);
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.retrievalSource, "structured-memory");
    assert.equal(result.structuredMemorySource, "structured-memory");
    assert.equal(result.retrievedAnswer, "gravity");
    assert.equal(result.retrievalMatchesExpected, false);
    assert.equal(result.internallyConsistent, false);
    assert.equal(result.verificationStatus, "INTERNAL_MEMORY_MISMATCH");
    assert.equal(harness.tensorFallbackCount(), 0, "tensor similarity must not override a conflicting prior object");
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("multiple positive objects remain a conflict and cannot be resolved by tensor fallback", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    harness.knowledge.ingestStructuredAssertion("The engine reduces gravity.", 0.8);
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.retrievalSource, "structured-memory");
    assert.equal(result.structuredMemorySource, "structured-memory-polarity-conflict");
    assert.equal(result.retrievalMatchesExpected, false);
    assert.equal(result.internallyConsistent, false);
    assert.equal(result.verificationStatus, "INTERNAL_MEMORY_CONFLICT");
    assert.equal(harness.tensorFallbackCount(), 0, "tensor fallback must not choose one side of a structured conflict");
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("a prior structured denial is not treated as positive support and blocks tensor fallback", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion("The engine does not reduce entropy.", 0.8);
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.retrievalSource, "structured-memory");
    assert.equal(result.structuredMemorySource, "structured-memory-negative");
    assert.equal(result.retrievalMatchesExpected, false);
    assert.equal(result.internallyConsistent, false);
    assert.equal(result.verificationStatus, "INTERNAL_MEMORY_DENIAL");
    assert.equal(harness.tensorFallbackCount(), 0, "tensor fallback must not convert a denial into support");
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("null structured memory retains the existing tensor fallback", () => {
  const harness = makeHarness();
  try {
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.retrievalSource, "tensor");
    assert.equal(result.retrievalMatchesExpected, true);
    assert.equal(result.internallyConsistent, true);
    assert.equal(harness.tensorFallbackCount(), 1);
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("a structured-memory lookup error is visible and cannot be hidden by tensor fallback", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.answerQuestionFromMemory = () => { throw new Error("synthetic read fault"); };
    const result = harness.qa.autonomousVerifyAssertion(ASSERTION);
    assert.equal(result.retrievalSource, "structured-memory");
    assert.equal(result.verificationStatus, "INTERNAL_MEMORY_LOOKUP_FAILED");
    assert.match(result.reason, /synthetic read fault/);
    assert.equal(harness.tensorFallbackCount(), 0);
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});

test("present-tense memory cannot support a past-tense assertion without temporal memory", () => {
  const harness = makeHarness();
  try {
    harness.knowledge.ingestStructuredAssertion(ASSERTION, 0.8);
    const result = harness.qa.autonomousVerifyAssertion("The engine reduced entropy.");
    assert.equal(result.parseEligible, false);
    assert.equal(result.verificationStatus, "INELIGIBLE_PARSE");
    assert.equal(result.reason, "TEMPORAL_SCOPE_UNSUPPORTED");
    assert.equal(result.question, "");
    assert.equal(harness.tensorFallbackCount(), 0, "past claims must not be rewritten into present-tense retrieval");
    assertEpistemicBoundary(result);
  } finally { harness.knowledge.destroy?.(); }
});
