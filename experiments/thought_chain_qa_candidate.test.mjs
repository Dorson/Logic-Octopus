import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { selectStructuredThoughtChainQACandidate } from "../src/engine/ThoughtChainQACandidate.js";

function structuredClaim(overrides = {}) {
  return {
    schema: "structured-svo/v1",
    subject: "the engine",
    predicate: "reduces",
    object: "entropy",
    assertion: "The engine reduces entropy.",
    polarity: "positive",
    provenance: {
      kind: "structured-memory-claim",
      id: "claim-001",
    },
    ...overrides,
  };
}

test("narrative-only thought-chain steps are not SVO QA candidates", () => {
  const result = selectStructuredThoughtChainQACandidate([
    {
      concept: "entropy",
      premise: "Entropy relates to uncertainty through verified empirical dynamics.",
      tag: "[PROVEN]",
    },
  ], "Internally supported hypothesis: Entropy relates to uncertainty.");

  assert.equal(result.candidate, null);
  assert.equal(result.reason, "NO_STRUCTURED_SVO_PROPOSITION");
  assert.equal(result.invalidCandidateCount, 0);
});

test("an explicit structured-memory SVO claim is selected without reconstructing it from prose", () => {
  const claim = structuredClaim();
  const result = selectStructuredThoughtChainQACandidate([
    {
      concept: "entropy",
      premise: "A free-form step premise that must not be used.",
      structuredProposition: claim,
    },
  ], "Internally supported hypothesis: Entropy relates to uncertainty.");

  assert.equal(result.reason, null);
  assert.equal(result.candidate.assertion, "The engine reduces entropy.");
  assert.equal(result.candidate.subject, "the engine");
  assert.equal(result.candidate.predicate, "reduces");
  assert.equal(result.candidate.object, "entropy");
  assert.equal(result.candidate.provenance.id, "claim-001");
  assert.equal(Object.isFrozen(result.candidate), true);
  assert.equal(Object.isFrozen(result.candidate.provenance), true);
});

test("negative structured-memory propositions retain explicit polarity", () => {
  const result = selectStructuredThoughtChainQACandidate([
    {
      structuredProposition: structuredClaim({
        assertion: "The engine does not reduce entropy.",
        polarity: "negative",
      }),
    },
  ]);

  assert.equal(result.candidate?.polarity, "negative");
  assert.equal(result.candidate?.assertion, "The engine does not reduce entropy.");
});

test("a missing provenance record or incomplete SVO shape is rejected", () => {
  const result = selectStructuredThoughtChainQACandidate([
    {
      structuredProposition: structuredClaim({
        provenance: { kind: "structured-memory-claim", id: "" },
      }),
    },
    {
      structuredProposition: structuredClaim({ object: " ".repeat(2) }),
    },
  ]);

  assert.equal(result.candidate, null);
  assert.equal(result.reason, "INVALID_STRUCTURED_SVO_PROPOSITION");
  assert.equal(result.invalidCandidateCount, 2);
});

test("narrative thought-chain conclusion strings cannot be relabelled as structured claims", () => {
  const result = selectStructuredThoughtChainQACandidate([
    {
      structuredProposition: structuredClaim({
        assertion: "Internally supported hypothesis: The engine reduces entropy.",
      }),
    },
    {
      structuredProposition: structuredClaim({
        assertion: "The engine reduces entropy. Decision reached via LOGIC_CORE_DEDUCTION: ACCEPTED_BRANCH_ALPHA.",
      }),
    },
  ]);

  assert.equal(result.candidate, null);
  assert.equal(result.reason, "INVALID_STRUCTURED_SVO_PROPOSITION");
  assert.equal(result.invalidCandidateCount, 2);
});

test("the narrative summary itself is never passed through as the proposition", () => {
  const narrative = "Frontier exploration generated preliminary semantic constraints for entropy.";
  const result = selectStructuredThoughtChainQACandidate([
    { structuredProposition: structuredClaim({ assertion: narrative }) },
  ], narrative);

  assert.equal(result.candidate, null);
  assert.equal(result.reason, "INVALID_STRUCTURED_SVO_PROPOSITION");
});

test("the selector chooses the first valid structured claim and does not mutate source steps", () => {
  const invalid = structuredClaim({ subject: "" });
  const valid = structuredClaim({ assertion: "The sensor measures pressure." });
  const steps = [
    { structuredProposition: invalid },
    { premise: "Narrative-only text.", structuredProposition: valid },
  ];
  const result = selectStructuredThoughtChainQACandidate(steps);

  assert.equal(result.candidate?.assertion, "The sensor measures pressure.");
  assert.equal(result.invalidCandidateCount, 1);
  assert.equal(steps[0].structuredProposition.subject, "");
  assert.equal(steps[1].structuredProposition.assertion, "The sensor measures pressure.");
});

test("the production thought-chain QA callsite uses the typed selector, never the narrative conclusion", async () => {
  const source = await readFile(
    new URL("../src/engine/FocusedThoughtChainEngine.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /selectStructuredThoughtChainQACandidate\(\s*revisedSteps,\s*conclusionObj\.conclusionText\s*\)/);
  assert.match(source, /qaEngine\.autonomousVerifyAssertion\(\s*qaCandidateSelection\.candidate\.assertion\s*\)/);
  assert.doesNotMatch(source, /autonomousVerifyAssertion\(conclusionObj\.conclusionText\)/);
  assert.match(source, /AUTONOMOUS_QA_SKIPPED/);
  assert.match(source, /SKIPPED_NON_PROPOSITIONAL_SUMMARY/);
});


test("the browser A/B harness requires typed narrative QA skips on both current-main and candidate builds", async () => {
  const [testSource, workflowSource, comparatorSource] = await Promise.all([
    readFile(new URL("./live_cognitive_output_test.mjs", import.meta.url), "utf8"),
    readFile(new URL("../.github/workflows/episodic-archive-durability.yml", import.meta.url), "utf8"),
    readFile(new URL("./compare_reflection_gate_ab.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(testSource, /EXPECT_NARRATIVE_QA_SKIP/);
  assert.match(testSource, /baselineRetainsOneNarrativeQaAssessmentPerThoughtChain/);
  assert.match(testSource, /allCurrentThoughtChainsAreSkippedOutsideSvoQa/);
  const reflectionWorkflow = workflowSource.split("reflection-gate-ab:")[1] || "";
  assert.equal((reflectionWorkflow.match(/EXPECT_NARRATIVE_QA_SKIP: "true"/g) || []).length, 2,
    "both exact-main and candidate reflection runs must enforce the current typed-QA contract");
  assert.doesNotMatch(reflectionWorkflow, /EXPECT_NARRATIVE_QA_SKIP: "false"/);
  assert.match(comparatorSource, /baselineDialogue\.qaAssessmentCount, 0/);
  assert.match(comparatorSource, /baselineDialogue\.qaSkippedSummaryCount, baselineDialogue\.thoughtChainCount/);
  assert.match(comparatorSource, /candidateDialogue\.qaAssessmentCount, 0/);
  assert.match(comparatorSource, /candidateDialogue\.qaSkippedSummaryCount, candidateDialogue\.thoughtChainCount/);
  assert.match(comparatorSource, /qaBoundaryValidated/);
});


test("typed SVO selection remains stable across 25,000 malformed candidate steps", () => {
  const malformed = structuredClaim({
    provenance: { kind: "structured-memory-claim", id: "" },
  });
  const steps = Array.from({ length: 25_000 }, () => ({
    structuredProposition: malformed,
  }));
  steps.push({
    structuredProposition: structuredClaim({
      assertion: "The final sensor measures pressure.",
      provenance: { kind: "structured-memory-claim", id: "claim-final" },
    }),
  });

  const startedAt = Date.now();
  const result = selectStructuredThoughtChainQACandidate(steps);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(result.invalidCandidateCount, 25_000);
  assert.equal(result.reason, null);
  assert.equal(result.candidate?.assertion, "The final sensor measures pressure.");
  assert.equal(result.candidate?.provenance.id, "claim-final");
  assert.ok(elapsedMs < 5_000, `25,001-step selector scan took ${elapsedMs} ms`);
  assert.equal(steps[0].structuredProposition.provenance.id, "");
});
