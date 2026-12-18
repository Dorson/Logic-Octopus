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

test("known active past-tense assertions can form a finite core SVO assessment", () => {
  const classifier = new BitwiseGrammarClassifier();
  const engine = new CompositionalQAEngine(null, {}, classifier);
  const calls = [];
  engine.answerQuestion = (...args) => {
    calls.push(args);
    return { bestMatchConcept: "preliminary semantic constraints explore", similarity: 0.88, latencyMs: 0.4 };
  };

  const assertion = "Frontier exploration generated preliminary semantic constraints for explore (internal cloud coherence: 62.7%).";
  const result = engine.autonomousVerifyAssertion(assertion);

  assert.equal(result.normalizedAssertion, "Frontier exploration generated preliminary semantic constraints for explore");
  assert.ok(result.removedPresentationLabels.includes("internal_cloud_coherence"));
  assert.equal(result.reconstructionScope, "CORE_SVO");
  assert.equal(result.parseEligible, true);
  assert.equal(result.question, "What does Frontier exploration generate?");
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidence, false);
  assert.equal(calls.length, 1);
});
