import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { BitwiseEpistemicCuckoo } from "../src/intel/BitwiseEpistemicCuckoo.js";
import { registerLogicTools } from "../src/tools/LogicTools.js";
import { ConsistencyEngine } from "../src/engine/ConsistencyEngine.js";
import { AssumptionVerificationEngine } from "../src/engine/AssumptionVerificationEngine.js";
import { BitIntel } from "../src/BitIntel.js";
import { SemanticCuckooFilter, SDR } from "../src/core/structs.js";

const sourcePaths = {
  structs: "../src/core/structs.js",
  cuckoo: "../src/intel/BitwiseEpistemicCuckoo.js",
  cognition: "../src/agent/CognitionManager.js",
  synthesis: "../src/cognition/KnowledgeSynthesizer.js",
  consistency: "../src/engine/ConsistencyEngine.js",
  assumption: "../src/engine/AssumptionVerificationEngine.js",
};

const sources = Object.fromEntries(
  await Promise.all(
    Object.entries(sourcePaths).map(async ([name, path]) => [
      name,
      await readFile(new URL(path, import.meta.url), "utf8"),
    ]),
  ),
);

function registerCuckooTools(cuckoo) {
  const tools = new Map();
  registerLogicTools({
    agent: { epistemicCuckoo: cuckoo },
    _nat(name, handler, description = "", argsDef = []) {
      tools.set(name, { name, handler, description, argsDef });
    },
  });
  return tools;
}

test("untrusted registration defaults to provisional membership, not empirical evidence", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "an internally generated claim without external corroboration";

  assert.equal(cuckoo.registerFact(statement), true);
  assert.equal(cuckoo.hasMembership(statement, "PROVISIONAL"), true);
  assert.equal(cuckoo.hasMembership(statement, "EMPIRICAL"), false);
  assert.equal(cuckoo.hasMembership(statement, "AXIOMATIC"), false);
  assert.equal(cuckoo.verifyFact(statement, "ANY"), true, "legacy alias means membership only");
});

test("caller-supplied AXIOMATIC and EMPIRICAL tiers are rejected", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);

  assert.equal(cuckoo.registerFact("caller supplied axiom", "AXIOMATIC"), false);
  assert.equal(cuckoo.registerFact("caller supplied empirical claim", "EMPIRICAL"), false);
  assert.equal(cuckoo.hasMembership("caller supplied axiom", "ANY"), false);
  assert.equal(cuckoo.filters.AXIOMATIC.count, 0);
  assert.equal(cuckoo.filters.EMPIRICAL.count, 0);
});

test("membership evaluation never returns a verification verdict or crystallizes a graph fact", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "filter member is not independently validated";
  const graph = { nodes: new Map() };
  assert.equal(cuckoo.registerMembership(statement), true);

  const result = cuckoo.evaluateEpistemicPresence(statement, "ANY", graph);

  assert.equal(result.membershipFound, true);
  assert.equal(result.matchedTier, "PROVISIONAL");
  assert.equal(result.verified, false);
  assert.equal(result.independentEvidenceValidated, false);
  assert.equal(result.claimTruthStatus, "UNVERIFIED");
  assert.match(result.membershipSentence, /membership index contains/i);
  assert.doesNotMatch(result.membershipSentence, /confirmed as verified/i);
  assert.equal(graph.nodes.size, 0);
});

test("public query tool reports approximate membership and leaves claim truth unverified", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const statement = "membership is not proof of claim truth";
  assert.equal(cuckoo.registerMembership(statement), true);

  const tools = registerCuckooTools(cuckoo);
  const query = tools.get("epistemic_cuckoo_query");
  assert.ok(query, "epistemic_cuckoo_query must be registered");
  assert.match(query.description, /approximate fingerprint membership only/i);

  const output = query.handler(statement + " | ANY");
  assert.match(output, /MATCHING FINGERPRINT FOUND/);
  assert.match(output, /Claim truth: UNVERIFIED/);
  assert.match(output, /Independent evidence: NOT VALIDATED/);
  assert.doesNotMatch(output, /\bVERIFIED\b|confirmed as verified/i);
});

test("native registration tool rejects caller-selected evidence tiers", () => {
  const calls = [];
  const tools = new Map();
  registerLogicTools({
    agent: {
      epistemicCuckoo: {
        registerMembership(statement) {
          calls.push(statement);
          return true;
        },
      },
    },
    _nat(name, handler, description = "", argsDef = []) {
      tools.set(name, { name, handler, description, argsDef });
    },
  });

  const register = tools.get("epistemic_cuckoo_register");
  assert.ok(register, "epistemic_cuckoo_register must be registered");
  assert.match(register.description, /provisional fingerprint membership hint only/i);

  const rejected = register.handler("untrusted free text | AXIOMATIC");
  assert.match(rejected, /Registration rejected/);
  assert.match(rejected, /authenticated validator/i);
  assert.deepEqual(calls, []);

  const accepted = register.handler("untrusted free text");
  assert.match(accepted, /Index tier: PROVISIONAL/);
  assert.match(accepted, /Claim truth: UNVERIFIED/);
  assert.deepEqual(calls, ["untrusted free text"]);
});

test("automatic graph and MDL meta-concept paths store membership hints only", () => {
  assert.match(sources.cognition, /epistemicCuckoo\.registerMembership\(n\.lbl\)/);
  assert.doesNotMatch(sources.cognition, /epistemicCuckoo\.registerFact\(n\.lbl\)/);

  assert.match(sources.synthesis, /cuckoo\.hasMembership\(clusterHash\)/);
  assert.match(sources.synthesis, /cuckoo\.registerMembership\(metaName\)/);
  assert.match(sources.synthesis, /cuckoo\.registerMembership\(clusterHash\)/);
  assert.match(sources.synthesis, /cuckoo\.registerMembership\(metaNode\.sdr\)/);
  assert.doesNotMatch(sources.synthesis, /registerFact\(/);
});

test("Cuckoo membership alone cannot promote belief entrenchment or assumption coherence", () => {
  const statement = "synthetic proposition without independent evidence";
  const cuckoo = new BitwiseEpistemicCuckoo(128);

  // Simulate legacy trusted-tier entries that may exist in an old in-memory
  // index. The public registration API no longer permits these writes.
  assert.equal(cuckoo.filters.AXIOMATIC.add(statement), true);
  assert.equal(cuckoo.filters.EMPIRICAL.add(statement), true);
  assert.equal(cuckoo.hasMembership(statement, "AXIOMATIC"), true);
  assert.equal(cuckoo.hasMembership(statement, "EMPIRICAL"), true);

  const agent = {
    ctxSDR: null,
    graph: { nodes: new Map(), activeNodeSet: new Set() },
    memory: null,
    reasoning: null,
    theoryOfMind: {
      simulatePerspective: () => ({ isFalseBelief: true }),
    },
  };
  const previousCuckoo = BitIntel.epistemicCuckoo;

  try {
    BitIntel.epistemicCuckoo = null;
    const baselineEntrenchment = new ConsistencyEngine({
      agent,
      logicEngine: null,
    }).evaluateEpistemicEntrenchment(statement);
    const baselineAssessment = new AssumptionVerificationEngine(agent)
      .crossVerifyAssumptionWithSelfReasoning(statement, SDR.simHash(statement));

    // The singleton is the exact dependency used by both production engines.
    // The seeded legacy AXIOMATIC/EMPIRICAL fingerprints must not change either
    // output or undo the Theory-of-Mind false-belief penalty.
    BitIntel.epistemicCuckoo = cuckoo;
    const membershipEntrenchment = new ConsistencyEngine({
      agent,
      logicEngine: null,
    }).evaluateEpistemicEntrenchment(statement);
    const membershipAssessment = new AssumptionVerificationEngine(agent)
      .crossVerifyAssumptionWithSelfReasoning(statement, SDR.simHash(statement));

    assert.equal(membershipEntrenchment, baselineEntrenchment);
    assert.deepEqual(
      membershipAssessment.subsystemScores,
      baselineAssessment.subsystemScores,
    );
    assert.equal(
      membershipAssessment.subsystemScores.epistemicCoherence,
      baselineAssessment.subsystemScores.epistemicCoherence,
    );
    assert.equal(membershipAssessment.subsystemScores.epistemicCoherence, 0.2);
    assert.equal(
      membershipAssessment.epistemicTrustScore,
      baselineAssessment.epistemicTrustScore,
    );
    assert.equal(membershipAssessment.independentEvidenceValidated, false);
    assert.equal(membershipAssessment.claimTruthStatus, "UNVERIFIED");
  } finally {
    BitIntel.epistemicCuckoo = previousCuckoo;
  }

  // Keep a structural guard as a supplement to the runtime behavior checks.
  assert.doesNotMatch(sources.consistency, /epistemicCuckoo\.verifyFact/);
  assert.doesNotMatch(sources.consistency, /epistemicCuckoo\.hasMembership/);
  assert.doesNotMatch(sources.assumption, /epistemicCuckoo\.verifyFact/);
  assert.doesNotMatch(sources.assumption, /epistemicCuckoo\.hasMembership/);
});

test("the full configured bucket budget is assigned to the writable provisional index", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  assert.equal(cuckoo.filters.PROVISIONAL.capacity, 128);
  assert.equal(cuckoo.filters.AXIOMATIC.capacity, 1);
  assert.equal(cuckoo.filters.EMPIRICAL.capacity, 1);
  assert.equal(cuckoo.filters.AXIOMATIC.count, 0);
  assert.equal(cuckoo.filters.EMPIRICAL.count, 0);
});

test("repeated autonomous registration is idempotent and does not consume extra buckets", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const repeatedNodeLabel = "frequently pondered graph node";

  assert.equal(cuckoo.registerMembership(repeatedNodeLabel), true);
  const countAfterFirstInsert = cuckoo.filters.PROVISIONAL.count;
  assert.equal(cuckoo.registerMembership(repeatedNodeLabel), false);
  assert.equal(cuckoo.registerMembership(repeatedNodeLabel), false);
  assert.equal(cuckoo.filters.PROVISIONAL.count, countAfterFirstInsert);
  assert.equal(cuckoo.membershipInsertions, 1);
});

test("membership lookup, eviction, provisional decay and clear remain functional", () => {
  const cuckoo = new BitwiseEpistemicCuckoo(128);
  const first = "first provisional membership";
  const second = "second provisional membership";

  assert.equal(cuckoo.registerMembership(first), true);
  assert.equal(cuckoo.hasMembership(first), true);
  assert.equal(cuckoo.evictFact(first, "PROVISIONAL"), true);
  assert.equal(cuckoo.hasMembership(first), false);

  assert.equal(cuckoo.registerMembership(second), true);
  cuckoo.decayProvisional();
  assert.equal(cuckoo.hasMembership(second), false);
  assert.equal(cuckoo.filters.PROVISIONAL.capacity, 128);
  assert.equal(cuckoo.filters.AXIOMATIC.capacity, 1);
  assert.equal(cuckoo.filters.EMPIRICAL.capacity, 1);

  assert.equal(cuckoo.registerMembership(first), true);
  cuckoo.clear();
  assert.equal(cuckoo.hasMembership(first), false);
  assert.equal(cuckoo.filters.PROVISIONAL.capacity, 128);
  assert.equal(cuckoo.filters.AXIOMATIC.capacity, 1);
  assert.equal(cuckoo.filters.EMPIRICAL.capacity, 1);
});

test("the approximate membership index retains its bounded 16-bit fingerprint implementation", () => {
  const filter = new SemanticCuckooFilter(32);
  assert.ok(filter.buckets instanceof Uint16Array);
  assert.match(sources.structs, /_fingerprint\(hash\)\s*\{\s*let fp = hash & 0xFFFF/);
  assert.match(sources.cuckoo, /Approximate Cuckoo membership index/);
});

test("exact-base Cuckoo comparison workflow pins both runtime revisions and lock parity", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/cuckoo-membership-provenance-ab.yml", import.meta.url),
    "utf8",
  );
  const comparison = await readFile(
    new URL("./cuckoo_membership_provenance_ab.mjs", import.meta.url),
    "utf8",
  );

  assert.match(workflow, /^  pull_request:/m);
  assert.ok(workflow.includes("ref: ${{ github.event.pull_request.base.sha || inputs.baseline_sha }}"));
  assert.ok(workflow.includes("ref: ${{ github.event.pull_request.head.sha || inputs.candidate_sha }}"));
  assert.match(workflow, /npm ci --prefix baseline/);
  assert.match(workflow, /npm ci --prefix candidate/);
  assert.match(workflow, /Require identical dependency lockfiles/);
  assert.match(workflow, /cancel-in-progress: false/);

  assert.match(comparison, /baselineCallerCouldAssignAxiom/);
  assert.match(comparison, /candidateRejectsCallerAssignedAxiom/);
  assert.match(comparison, /baselineAxiomMembershipForcedMaximumEntrenchment/);
  assert.match(comparison, /candidateLegacyMembershipDoesNotPromoteEntrenchment/);
  assert.match(comparison, /baselineAxiomMembershipOverrodeFalseBeliefPenalty/);
  assert.match(comparison, /candidatePreservesFalseBeliefPenalty/);
  assert.match(comparison, /candidateToolExplicitlyLeavesClaimUnverified/);
  assert.match(comparison, /identicalDependencyLocks/);
});
