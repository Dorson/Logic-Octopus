import test from "node:test";
import assert from "node:assert/strict";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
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

  assert.equal(calls[0].length, 2);
  assert.equal(calls[0][0], "What does engine reduce?");
  assert.equal(calls[0][1], "The engine reduces entropy");
  assert.equal(result.retrievedAnswer, "gravity");
  assert.equal(result.retrievalMatchesExpected, false);
  assert.equal(result.internallyConsistent, false);
  assert.equal(result.verificationStatus, "INTERNAL_RETRIEVAL_MISMATCH");
  assert.equal(result.independentEvidence, false);
  assert.equal(result.verified, false);
});

test("a high similarity score cannot verify a different retrieved answer", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "gravity", similarity: 0.9999 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.similarity, 0.9999);
  assert.equal(result.verificationStatus, "INTERNAL_RETRIEVAL_MISMATCH");
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
  assert.equal(result.internallyConsistent, false);
});

test("exact retrieval with weak tensor similarity is not internally consistent", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "entropy", similarity: 0.31 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.retrievalMatchesExpected, true);
  assert.equal(result.internallyConsistent, false);
  assert.equal(result.verificationStatus, "INTERNAL_RETRIEVAL_LOW_CONFIDENCE");
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
});


test("empty tensor retrieval remains unresolved rather than claiming internal consistency", () => {
  const { engine } = makeEngine({
    answer: { bestMatchConcept: "", similarity: 0 },
  });
  const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");

  assert.equal(result.retrievalMatchesExpected, false);
  assert.equal(result.internallyConsistent, false);
  assert.equal(result.verificationStatus, "INTERNAL_RETRIEVAL_EMPTY");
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

test("modifier and locator assertions are withheld until optional-role unbinding is exact", () => {
  for (const parsed of [
    parsedSvo({ modifier: "rapidly" }),
    parsedSvo({ locator: "in the laboratory" }),
  ]) {
    const { engine, calls } = makeEngine({ parsed });
    const result = engine.autonomousVerifyAssertion("The engine reduces entropy.");
    assert.equal(result.parseEligible, false);
    assert.equal(result.reason, "OPTIONAL_ROLE_UNBINDING_NOT_SUPPORTED");
    assert.equal(result.verified, false);
    assert.equal(calls.length, 0);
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


test("generated hypothesis wrappers normalize to an auditable core SVO claim", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  const calls = [];
  engine.answerQuestion = (...args) => {
    calls.push(args);
    return { bestMatchConcept: "energy dissipation and procedure and trigonometry", similarity: 0.91, latencyMs: 0.4 };
  };

  const assertion = "Internally supported hypothesis: Computation drives energy dissipation and procedure and trigonometry through verified empirical dynamics. Decision reached via LANGUAGE_SYNTAX_MODEL: ACCEPTED_BRANCH_ALPHA.";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.assertion, assertion);
  assert.equal(result.normalizedAssertion, "Computation drives energy dissipation and procedure and trigonometry");
  assert.deepEqual(result.removedPresentationLabels, [
    "internally_supported_hypothesis",
    "decision_reached_via",
  ]);
  assert.equal(result.removedLocator, "through verified empirical dynamics");
  assert.equal(result.reconstructionScope, "CORE_SVO");
  assert.equal(result.parseEligible, true);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], result.normalizedAssertion);
});

test("leading subordinate frame, adverbial modifier and trailing rhetorical locator are explicit omissions", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  const calls = [];
  engine.answerQuestion = (...args) => {
    calls.push(args);
    return { bestMatchConcept: "structural working memory", similarity: 0.92, latencyMs: 0.4 };
  };

  const assertion = "Internally supported hypothesis: By modulating fundamental working memory, subject peer swarm gossip coherently generates structural working memory relative to active inferential reasoning. Decision reached via TEMPORAL_LOGIC: ACCEPTED_BRANCH_ALPHA.";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.normalizedAssertion, "subject peer swarm gossip generates structural working memory");
  assert.deepEqual(result.removedLeadingClauses, ["By modulating fundamental working memory"]);
  assert.deepEqual(result.removedModifiers, ["coherently"]);
  assert.equal(result.removedLocator, "relative to active inferential reasoning");
  assert.equal(result.reconstructionScope, "CORE_SVO");
  assert.equal(result.parseEligible, true);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
  assert.equal(calls.length, 1);
});


test("prepositional predicates are ineligible rather than silently dropping their preposition", () => {
  const parsed = parsedSvo({
    subject: "Cryovolcanism",
    verb: "relates",
    object: "Europa",
    tokens: [
      { word: "Cryovolcanism", role: "SUBJECT" },
      { word: "relates", role: "VERB" },
      { word: "Europa", role: "OBJECT" },
    ],
  });
  const { engine, calls } = makeEngine({ parsed });
  const result = engine.autonomousVerifyAssertion("Cryovolcanism relates to Europa.");

  assert.equal(result.parseEligible, false);
  assert.equal(result.verificationStatus, "INELIGIBLE_PARSE");
  assert.equal(result.reason, "UNSUPPORTED_PREPOSITIONAL_PREDICATE");
  assert.equal(result.question, "");
  assert.equal(calls.length, 0);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
});

test("predicative complements and clause-shaped objects are withheld from direct-object unbinding", () => {
  const cases = [
    {
      sentence: "Attest functions as intrinsic catalyst that interacts architectures thereby establishing balanced coherence.",
      parsed: parsedSvo({
        subject: "Attest", verb: "functions",
        object: "as intrinsic catalyst that interacts architectures thereby establishing balanced coherence",
      }),
      reason: "UNSUPPORTED_PREDICATIVE_COMPLEMENT",
    },
    {
      sentence: "Frontier exploration generated preliminary semantic constraints for explore.",
      parsed: parsedSvo({
        subject: "Frontier exploration", verb: "generated",
        object: "preliminary semantic constraints for explore",
      }),
      reason: "OBJECT_ROLE_CONTAINS_EMBEDDED_CLAUSE",
    },
    {
      sentence: "The mechanism governs principles that shape architectures thereby establishing coherence.",
      parsed: parsedSvo({
        subject: "mechanism", verb: "governs",
        object: "principles that shape architectures thereby establishing coherence",
      }),
      reason: "OBJECT_ROLE_CONTAINS_EMBEDDED_CLAUSE",
    },
  ];

  for (const item of cases) {
    const { engine, calls } = makeEngine({ parsed: item.parsed });
    const result = engine.autonomousVerifyAssertion(item.sentence);
    assert.equal(result.parseEligible, false, item.sentence);
    assert.equal(result.reason, item.reason, item.sentence);
    assert.equal(result.question, "", item.sentence);
    assert.equal(result.verified, false, item.sentence);
    assert.equal(result.independentEvidence, false, item.sentence);
    assert.equal(calls.length, 0, item.sentence);
  }
});

test("modal clauses are not accepted as nominal assertion subjects", () => {
  const parsed = parsedSvo({
    subject: "I must explore my function",
    verb: "modulates",
    object: "working memory",
  });
  const { engine, calls } = makeEngine({ parsed });
  const result = engine.autonomousVerifyAssertion("I must explore my function modulates working memory.");

  assert.equal(result.parseEligible, false);
  assert.equal(result.reason, "SUBJECT_CONTAINS_MODAL_CLAUSE");
  assert.equal(calls.length, 0);
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
});

test("past-tense and historical-modifier assertions are withheld without temporal memory", () => {
  const cases = [
    {
      assertion: "Frontier exploration generated preliminary semantic constraints (internal cloud coherence: 62.7%).",
      parsed: parsedSvo({ verb: "generated" }),
    },
    {
      assertion: "The engine formerly reduces entropy.",
      parsed: parsedSvo(),
    },
    {
      assertion: "The engine previously reduced entropy.",
      parsed: parsedSvo({ verb: "reduced" }),
    },
  ];

  for (const item of cases) {
    const { engine, calls } = makeEngine({ parsed: item.parsed });
    const result = engine.autonomousVerifyAssertion(item.assertion);
    assert.equal(result.parseEligible, false, item.assertion);
    assert.equal(result.verificationStatus, "INELIGIBLE_PARSE", item.assertion);
    assert.equal(result.reason, "TEMPORAL_SCOPE_UNSUPPORTED", item.assertion);
    assert.equal(result.question, "", item.assertion);
    assert.equal(result.verified, false, item.assertion);
    assert.equal(result.independentEvidence, false, item.assertion);
    assert.equal(calls.length, 0, "temporal claims must not be rewritten into present-tense retrieval");
  }
});
