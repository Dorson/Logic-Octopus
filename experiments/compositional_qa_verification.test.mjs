import test from "node:test";
import assert from "node:assert/strict";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { SemanticTensorPathEngine } from "../src/cognition/SemanticTensorPathEngine.js";
import { bus } from "../src/core/bus.js";

function parsedSvo(overrides = {}) {
  return {
    subject: "engine",
    verb: "reduces",
    object: "entropy",
    modifier: "",
    locator: "",
    tokens: [
      { word: "engine", role: "SUBJECT" },
      { word: "reduces", role: "VERB" },
      { word: "entropy", role: "OBJECT" },
    ],
    ...overrides,
  };
}

function makeEngine({ parsed = parsedSvo(), answer = {} } = {}) {
  const calls = [];
  const engine = new CompositionalQAEngine(
    null,
    {},
    { classifySentence: () => parsed },
  );
  engine.answerQuestion = (...args) => {
    calls.push(args);
    return {
      bestMatchConcept: answer.bestMatchConcept ?? "entropy",
      similarity: answer.similarity ?? 0.93,
      latencyMs: answer.latencyMs ?? 0.2,
    };
  };
  return { engine, calls };
}

test("internal tensor reconstruction is never promoted to external verification", () => {
  const { engine, calls } = makeEngine({
    answer: { bestMatchConcept: "entropy", similarity: 0.99 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
  assert.equal(result.internallyConsistent, true);
  assert.equal(engine.successfulInternalConsistencyChecks, 1);
  assert.equal(calls.length, 1);
});

test("expected answer is not injected into the retrieval candidate pool", () => {
  const { engine, calls } = makeEngine({
    answer: { bestMatchConcept: "gravity", similarity: 0.99 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(calls[0].length, 4);
  assert.equal(calls[0][0], "What does engine reduce?");
  assert.equal(calls[0][1], "The engine reduces entropy");
  assert.equal(calls[0][2], null);
  assert.equal(calls[0][3].subject, "engine");
  assert.equal(result.retrievedAnswer, "gravity");
  assert.equal(result.retrievalMatchesExpected, false);
  assert.equal(result.internallyConsistent, false);
  assert.equal(result.verified, false);
});

test("a high similarity score cannot verify a different retrieved answer", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "gravity", similarity: 0.9999 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.similarity, 0.9999);
  assert.equal(result.verified, false);
  assert.equal(result.internallyConsistent, false);
});

test("exact retrieval with weak tensor similarity is not internally consistent", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "entropy", similarity: 0.31 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.retrievalMatchesExpected, true);
  assert.equal(result.internallyConsistent, false);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
});

test("strong exact internal reconstruction remains unverified without independent evidence", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "entropy", similarity: 0.91 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.retrievalMatchesExpected, true);
  assert.equal(result.internallyConsistent, true);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
});

test("placeholder subject from an incomplete parse is ineligible", () => {
  const { engine, calls } = makeEngine({
    parsed: parsedSvo({
      subject: "entity",
      verb: "supported",
      object: "hypothesis",
      tokens: [
        { word: "Internally", role: "MODIFIER" },
        { word: "supported", role: "VERB" },
        { word: "hypothesis", role: "OBJECT" },
      ],
    }),
  });
  const result = engine.autonomousVerifyAssertion("Internally supported hypothesis: ...");

  assert.equal(result.parseEligible, false);
  assert.equal(result.verificationStatus, "INELIGIBLE_PARSE");
  assert.equal(result.reason, "NO_EXPLICIT_SVO_TOKEN_ROLES");
  assert.equal(result.verified, false);
  assert.equal(calls.length, 0);
});

test("the production grammar parser's placeholder subject is rejected for self-assessment", () => {
  const classifier = new BitwiseGrammarClassifier();
  const parsed = classifier.classifySentence("Internally supported hypothesis");
  const roles = new Set(parsed.tokens.map((token) => token.role));

  assert.equal(parsed.subject, "entity");
  assert.equal(roles.has("SUBJECT"), false);

  const { engine, calls } = makeEngine({ parsed });
  const result = engine.autonomousVerifyAssertion("Internally supported hypothesis");
  assert.equal(result.parseEligible, false);
  assert.equal(result.reason, "NO_EXPLICIT_SVO_TOKEN_ROLES");
  assert.equal(result.verified, false);
  assert.equal(calls.length, 0);
});

test("optional modifier and locator roles remain eligible only through an exact internal reconstruction path", () => {
  for (const parsed of [
    parsedSvo({ modifier: "rapidly" }),
    parsedSvo({ locator: "in the laboratory" }),
    parsedSvo({ modifier: "rapidly", locator: "in the laboratory" }),
  ]) {
    const { engine, calls } = makeEngine({ parsed });
    const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");
    assert.equal(result.parseEligible, true);
    assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(result.internallyConsistent, true);
    assert.equal(result.independentEvidence, false);
    assert.equal(result.verified, false);
    assert.equal(calls.length, 1);
  }
});

test("participle and copular parses are withheld rather than generating malformed questions", () => {
  for (const verb of ["supported", "functioning", "is"]) {
    const { engine, calls } = makeEngine({ parsed: parsedSvo({ verb }) });
    const result = engine.autonomousVerifyAssertion("A sentence.");
    assert.equal(result.parseEligible, false);
    assert.equal(result.verified, false);
    assert.equal(calls.length, 0);
  }
});

test("assessment event is emitted with an explicit epistemic boundary", () => {
  const { engine } = makeEngine();
  let payload = null;
  const unsubscribe = bus.on("AUTONOMOUS_QA_ASSESSED", (event) => { payload = event; });
  try {
    const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");
    assert.equal(payload, result);
    assert.equal(payload.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
    assert.equal(payload.verified, false);
  } finally {
    unsubscribe();
  }
});


test("generated hypothesis presentation label is removed before strict SVO parsing", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  const calls = [];
  engine.answerQuestion = (...args) => {
    calls.push(args);
    return { bestMatchConcept: "entropy", similarity: 0.91, latencyMs: 0.2 };
  };

  const assertion = "Internally supported hypothesis: The engine reduces entropy.";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.assertion, assertion, "retain the original full sentence for auditability");
  assert.equal(result.parseEligible, true);
  assert.equal(result.question, "What does engine reduce?");
  assert.equal(result.expectedAnswer, "entropy");
  assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
  assert.equal(result.internallyConsistent, true);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "What does engine reduce?");
  assert.equal(calls[0][1], "The engine reduces entropy");
  assert.equal(calls[0][2], null);
  assert.equal(calls[0][3].subject, "engine");
});

test("dialectic wrapper with a supported locator proceeds only to internal consistency assessment", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  let retrievalCalls = 0;
  engine.answerQuestion = (...args) => {
    retrievalCalls++;
    assert.equal(args[3].locator, "laboratory");
    return { bestMatchConcept: "entropy", similarity: 0.99, latencyMs: 0.2 };
  };

  const assertion = "Candidate dialectic synthesis (not factually resolved): The engine reduces entropy in the laboratory.";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.assertion, assertion);
  assert.equal(result.parseEligible, true);
  assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
  assert.equal(result.internallyConsistent, true);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
  assert.equal(retrievalCalls, 1);
});

test("conceptual analogy presentation label is removed without promoting verification", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  engine.answerQuestion = () => ({
    bestMatchConcept: "entropy",
    similarity: 0.91,
    latencyMs: 0.2,
  });

  const result = engine.autonomousVerifyAssertion("Conceptual analogy: The engine reduces entropy.");

  assert.equal(result.parseEligible, true);
  assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
  assert.equal(result.internallyConsistent, true);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
});


test("production tensor unbinding cancels no optional roles, modifier-only, locator-only, and combined roles exactly", () => {
  const classifier = new BitwiseGrammarClassifier();
  const tensorEngine = new SemanticTensorPathEngine(classifier);
  const engine = new CompositionalQAEngine(null, tensorEngine, classifier);
  const assertions = [
    "The engine reduces entropy.",
    "The engine quickly reduces entropy.",
    "The engine reduces entropy in the laboratory.",
    "The engine quickly reduces entropy in the laboratory.",
  ];

  for (const assertion of assertions) {
    const result = engine.autonomousVerifyAssertion(assertion);
    assert.equal(result.parseEligible, true, assertion);
    assert.equal(result.question, "What does engine reduce?", assertion);
    assert.equal(result.expectedAnswer, "entropy", assertion);
    assert.equal(result.retrievedAnswer.toLowerCase(), "entropy", assertion);
    assert.equal(result.retrievalMatchesExpected, true, assertion);
    assert.equal(result.internallyConsistent, true, assertion);
    assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY", assertion);
    assert.equal(result.independentEvidence, false, assertion);
    assert.equal(result.verified, false, assertion);
  }
});

test("repeated generated presentation labels are stripped before role parsing", () => {
  const classifier = new BitwiseGrammarClassifier();
  const tensorEngine = new SemanticTensorPathEngine(classifier);
  const engine = new CompositionalQAEngine(null, tensorEngine, classifier);
  const assertion = "Internally supported hypothesis: Conceptual analogy: The engine quickly reduces entropy in the laboratory.";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.assertion, assertion);
  assert.equal(result.parseEligible, true);
  assert.equal(result.question, "What does engine reduce?");
  assert.equal(result.expectedAnswer, "entropy");
  assert.equal(result.verificationStatus, "INTERNAL_CONSISTENCY_ONLY");
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
});


test("all four answer roles unbind exactly from a source tensor containing modifier and locator", () => {
  const classifier = new BitwiseGrammarClassifier();
  const tensorEngine = new SemanticTensorPathEngine(classifier);
  const engine = new CompositionalQAEngine(null, tensorEngine, classifier);
  const source = "The engine quickly reduces entropy in the laboratory.";
  const cases = [
    { question: "What does engine reduce?", candidate: "entropy" },
    { question: "Who reduces entropy?", candidate: "engine" },
    { question: "How does engine reduce entropy?", candidate: "quickly" },
    { question: "Where does engine reduce entropy?", candidate: "laboratory" },
  ];

  for (const { question, candidate } of cases) {
    const result = engine.answerQuestion(question, source, [candidate]);
    assert.equal(result.bestMatchConcept.toLowerCase(), candidate, question);
    assert.ok(result.similarity > 0.99, question);
    assert.equal(Number.isFinite(result.entropy), true, question);
  }
});


test("role round-trip fidelity is reported separately from semantic candidate retrieval", () => {
  const classifier = new BitwiseGrammarClassifier();
  const tensorEngine = new SemanticTensorPathEngine(classifier);
  const engine = new CompositionalQAEngine(null, tensorEngine, classifier);
  const assertions = [
    "The engine reduces entropy.",
    "The engine quickly reduces entropy.",
    "The engine reduces entropy in the laboratory.",
    "The engine quickly reduces entropy in the laboratory.",
  ];

  for (const assertion of assertions) {
    const result = engine.autonomousVerifyAssertion(assertion);
    assert.ok(result.roleReconstructionSimilarity >= 0.99, assertion);
    assert.equal(result.verified, false, assertion);
    assert.equal(result.independentEvidence, false, assertion);
  }
});


test("autonomous QA uses nearest graph candidates instead of the first insertion-ordered nodes", () => {
  const classifier = new BitwiseGrammarClassifier();
  const tensorEngine = new SemanticTensorPathEngine(classifier);
  const observed = { query: null, topK: null };
  const graph = {
    nodes: new Map(),
    search(query, topK) {
      observed.query = query;
      observed.topK = topK;
      return [
        { lbl: "structural working memory", flags: 0 },
        { lbl: "unrelated candidate", flags: 0 },
        { lbl: "file:internal", flags: 0 },
        { lbl: "quarantined concept", flags: 64 },
      ];
    },
  };
  const engine = new CompositionalQAEngine({ graph }, tensorEngine, classifier);
  const result = engine.autonomousVerifyAssertion("The engine reduces structural working memory.");

  assert.ok(observed.query && observed.query.b, "graph search receives the reconstructed role SDR");
  assert.equal(observed.topK, 64);
  assert.ok(result.roleReconstructionSimilarity >= 0.99);
  assert.equal(result.graphCandidateCount, 2);
  assert.equal(result.retrievalCandidateCount >= 2, true);
  assert.equal(result.retrievedAnswer, "structural working memory");
  assert.equal(result.internallyConsistent, true);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
});
