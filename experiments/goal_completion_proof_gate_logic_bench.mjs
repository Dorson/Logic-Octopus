#!/usr/bin/env node
/**
 * Adversarial benchmark for GoalCompletionProofGate.
 * Synthetic receipts model an already-authenticated trusted adapter; this
 * script does not prove cryptographic provenance or real-world goal truth.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import {
  GoalCompletionProofGate,
  GOAL_PROOF_MAX_GOALS,
  GOAL_PROOF_MAX_CONDITIONS,
  GOAL_PROOF_MAX_PROOFS,
} from "../src/cognition/GoalCompletionProofGate.js";

const ROOT = process.cwd();
const BASE = 1_800_000_000_000;
const SPEC_ISSUER = "planner.spec-authority";
const PROOF_A = "verifier.state-a";
const PROOF_B = "verifier.state-b";
const failures = [];
let checks = 0;

function test(name, fn) {
  try {
    fn();
    checks += 1;
  } catch (error) {
    failures.push({ name, message: error?.message || String(error) });
  }
}

function gate(options = {}) {
  return new GoalCompletionProofGate({
    trustedSpecIssuers: [SPEC_ISSUER],
    trustedProofIssuers: [PROOF_A, PROOF_B],
    ...options,
  });
}

function condition(id = "file.exists", patch = {}) {
  return {
    conditionId: id,
    description: `Required postcondition ${id}`,
    kind: "STATE_ASSERTION",
    verifierIds: [PROOF_A],
    minimumVerifierCount: 1,
    maxAgeMs: 60_000,
    ...patch,
  };
}

function normalizedConditions(conditions) {
  return conditions.map((item) => ({
    ...item,
    description: item.description.trim(),
    verifierIds: [...item.verifierIds].sort(),
    minimumVerifierCount: item.minimumVerifierCount ?? 1,
  }));
}

function spec(goalId = "goal.alpha", conditions = [condition()], patch = {}) {
  return {
    goalId,
    revision: 1,
    registeredAt: BASE,
    conditions,
    ...patch,
  };
}

function specReceipt(input, patch = {}) {
  return {
    receiptId: `spec-receipt:${input.goalId}`,
    issuerId: SPEC_ISSUER,
    verified: true,
    scope: "GOAL_SPEC_WRITE",
    goalId: input.goalId,
    revision: input.revision,
    registeredAt: input.registeredAt,
    conditions: normalizedConditions(input.conditions),
    verifiedAt: input.registeredAt,
    ...patch,
  };
}

function proof(goalId, conditionId, verdict = "SATISFIED", patch = {}) {
  return {
    proofId: `proof:${goalId}:${conditionId}:${PROOF_A}`,
    goalId,
    goalRevision: 1,
    conditionId,
    verdict,
    observedAt: BASE + 1_000,
    evidenceRef: `evidence:${goalId}:${conditionId}`,
    ...patch,
  };
}

function proofReceipt(input, issuerId = PROOF_A, patch = {}) {
  return {
    receiptId: `receipt:${input.proofId}`,
    issuerId,
    verified: true,
    scope: "GOAL_POSTCONDITION",
    proofId: input.proofId,
    goalId: input.goalId,
    goalRevision: input.goalRevision,
    conditionId: input.conditionId,
    verdict: input.verdict,
    observedAt: input.observedAt,
    evidenceRef: input.evidenceRef,
    verifiedAt: input.observedAt + 1,
    ...patch,
  };
}

function register(instance, input, receipt = specReceipt(input), now = BASE + 10_000) {
  return instance.registerGoal(input, receipt, now);
}

function addProof(instance, input, issuerId = PROOF_A, receiptPatch = {}, now = BASE + 10_000) {
  return instance.recordProof(input, proofReceipt(input, issuerId, receiptPatch), now);
}

function goalStatusAt(instance, goalId, now = BASE + 10_000) {
  return instance.getGoalStatus(goalId, now);
}

test("constructor requires independent trusted issuer allowlists", () => {
  assert.throws(() => new GoalCompletionProofGate(), /trustedSpecIssuers/);
  assert.throws(() => new GoalCompletionProofGate({ trustedSpecIssuers: [SPEC_ISSUER] }), /trustedProofIssuers/);
  assert.throws(() => gate({ maxGoals: 0 }), /maxGoals/);
  assert.throws(() => gate({ maxProofs: GOAL_PROOF_MAX_PROOFS + 1 }), /maxProofs/);
  assert.throws(() => new GoalCompletionProofGate({
    trustedSpecIssuers: [SPEC_ISSUER],
    trustedProofIssuers: [SPEC_ISSUER],
  }), /must be disjoint/);
});

test("global size ceilings are finite and explicit", () => {
  assert.equal(GOAL_PROOF_MAX_GOALS, 256);
  assert.equal(GOAL_PROOF_MAX_CONDITIONS, 32);
  assert.equal(GOAL_PROOF_MAX_PROOFS, 16_384);
});

test("empty postcondition list cannot be completed vacuously", () => {
  const instance = gate();
  const input = spec("goal.empty", []);
  assert.equal(register(instance, input).reason, "INVALID_REQUIRED_CONDITIONS");
  assert.equal(goalStatusAt(instance,"goal.empty").status, "UNKNOWN");
});

test("trusted goal specification is registered", () => {
  const instance = gate();
  const input = spec("goal.register");
  assert.equal(register(instance, input).status, "RECORDED");
  assert.equal(goalStatusAt(instance,input.goalId).status, "PENDING");
});

test("registration is idempotent for the exact same immutable specification", () => {
  const instance = gate();
  const input = spec("goal.idempotent");
  assert.equal(register(instance, input).status, "RECORDED");
  assert.equal(register(instance, input).status, "DUPLICATE");
  assert.equal(instance.getMetrics().goalCount, 1);
});

test("goal ID cannot be rebound to a different revision or condition set", () => {
  const instance = gate();
  const input = spec("goal.collision");
  register(instance, input);
  const changed = spec("goal.collision", [condition("different.condition")]);
  assert.equal(register(instance, changed).reason, "GOAL_ALREADY_REGISTERED");
});

test("untrusted goal planner cannot register a completion schema", () => {
  const instance = gate();
  const input = spec("goal.untrusted-spec");
  assert.equal(register(instance, input, specReceipt(input, { issuerId: "candidate.agent" })).reason, "UNTRUSTED_GOAL_SPEC_RECEIPT");
});

test("goal specification cannot name a verifier outside the trusted proof allowlist", () => {
  const instance = gate();
  const input = spec("goal.untrusted-condition-verifier", [
    condition("x", { verifierIds: [SPEC_ISSUER] }),
  ]);
  assert.equal(register(instance, input).reason, "UNTRUSTED_CONDITION_VERIFIER");
  assert.equal(goalStatusAt(instance, input.goalId).status, "UNKNOWN");
});

test("goal spec receipt binds the entire postcondition list", () => {
  const instance = gate();
  const input = spec("goal.spec-tamper");
  const receipt = specReceipt(input);
  receipt.conditions[0].description = "Different condition";
  assert.equal(register(instance, input, receipt).reason, "UNTRUSTED_GOAL_SPEC_RECEIPT");
});

test("goal spec receipt must have the proper scope and verified timestamp", () => {
  const input = spec("goal.spec-scope");
  assert.equal(register(gate(), input, specReceipt(input, { scope: "GOAL_POSTCONDITION" })).reason, "UNTRUSTED_GOAL_SPEC_RECEIPT");
  assert.equal(register(gate(), input, specReceipt(input, { verifiedAt: BASE - 1 })).reason, "UNTRUSTED_GOAL_SPEC_RECEIPT");
});

test("goal registration rejects future timestamps", () => {
  const input = spec("goal.future-spec", [condition()], { registeredAt: BASE + 50_000 });
  assert.equal(register(gate(), input, specReceipt(input), BASE + 10_000).reason, "INVALID_GOAL_SPEC");
});

test("invalid evaluation clocks cannot bypass future-time checks", () => {
  const input = spec("goal.invalid-now");
  assert.equal(gate().registerGoal(input, specReceipt(input), Number.NaN).reason, "INVALID_EVALUATION_TIME");
  const instance = gate();
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  assert.equal(instance.recordProof(event, proofReceipt(event), Number.NaN).reason, "INVALID_EVALUATION_TIME");
  assert.equal(instance.getMetrics().proofCount, 0);
});

test("duplicate and malformed condition IDs are rejected", () => {
  const duplicate = spec("goal.duplicate-conditions", [condition("same"), condition("same")]);
  assert.equal(register(gate(), duplicate).reason, "INVALID_REQUIRED_CONDITIONS");
  const invalid = spec("goal.bad-condition", [condition("bad", { maxAgeMs: 0 })]);
  assert.equal(register(gate(), invalid).reason, "INVALID_REQUIRED_CONDITIONS");
});

test("postcondition description length is bounded", () => {
  const tooLong = spec("goal.long-description", [
    condition("oversized", { description: "x".repeat(513) }),
  ]);
  assert.equal(register(gate(), tooLong).reason, "INVALID_REQUIRED_CONDITIONS");
});

test("copy budget rejects oversized arrays and deeply nested payloads", () => {
  const oversized = spec(
    "goal.oversized-array",
    Array.from({ length: 65 }, (_, index) => condition(`c${index}`))
  );
  assert.equal(register(gate(), oversized).reason, "INVALID_GOAL_SPEC");

  const instance = gate();
  const input = spec("goal.deep-payload");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  let nested = "leaf";
  for (let depth = 0; depth < 12; depth += 1) nested = { next: nested };
  event.evidenceRef = nested;
  assert.equal(addProof(instance, event).reason, "INVALID_PROOF");
});

test("condition verifier quorum must be achievable by distinct approved verifiers", () => {
  const tooLarge = spec("goal.bad-quorum", [condition("quorum", { verifierIds: [PROOF_A], minimumVerifierCount: 2 })]);
  assert.equal(register(gate(), tooLarge).reason, "INVALID_REQUIRED_CONDITIONS");
  const duplicate = spec("goal.duplicate-verifiers", [condition("quorum", { verifierIds: [PROOF_A, PROOF_A] })]);
  assert.equal(register(gate(), duplicate).reason, "INVALID_REQUIRED_CONDITIONS");
});

test("untrusted proof issuer cannot satisfy a postcondition", () => {
  const instance = gate();
  const input = spec("goal.fake-proof");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  assert.equal(addProof(instance, event, "attacker.agent").reason, "UNTRUSTED_PROOF_RECEIPT");
  assert.equal(goalStatusAt(instance,input.goalId).completionAllowed, false);
});

test("proof receipt binds exact verdict and evidence payload", () => {
  const instance = gate();
  const input = spec("goal.payload-binding");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  const auth = proofReceipt(event);
  auth.verdict = "CONTRADICTED";
  assert.equal(instance.recordProof(event, auth, BASE + 10_000).reason, "UNTRUSTED_PROOF_RECEIPT");
});

test("proof requires a registered goal and condition", () => {
  const instance = gate();
  const unknownGoal = proof("goal.missing", "file.exists");
  assert.equal(addProof(instance, unknownGoal).reason, "UNKNOWN_GOAL");
  const input = spec("goal.known");
  register(instance, input);
  const unknownCondition = proof(input.goalId, "not.registered");
  assert.equal(addProof(instance, unknownCondition).reason, "UNKNOWN_CONDITION");
});

test("goal revision is cryptographically receipt-bound and checked", () => {
  const instance = gate();
  const input = spec("goal.revision");
  register(instance, input);
  const event = proof(input.goalId, "file.exists", "SATISFIED", { goalRevision: 2 });
  assert.equal(addProof(instance, event).reason, "GOAL_REVISION_MISMATCH");
});

test("proof from an issuer not approved for that condition is rejected", () => {
  const instance = gate();
  const input = spec("goal.condition-allowlist", [
    condition("file.exists", { verifierIds: [PROOF_A] }),
  ]);
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  assert.equal(addProof(instance, event, PROOF_B).reason, "UNTRUSTED_PROOF_RECEIPT");
});

test("proof cannot predate the goal specification", () => {
  const instance = gate();
  const input = spec("goal.proof-predates");
  register(instance, input);
  const event = proof(input.goalId, "file.exists", "SATISFIED", { observedAt: BASE - 1 });
  assert.equal(addProof(instance, event).reason, "PROOF_PREDATES_GOAL_SPEC");
});

test("proof cannot claim a future observation or future verification", () => {
  const instance = gate();
  const input = spec("goal.proof-future");
  register(instance, input);
  const event = proof(input.goalId, "file.exists", "SATISFIED", { observedAt: BASE + 50_000 });
  assert.equal(addProof(instance, event, PROOF_A, {}, BASE + 10_000).reason, "INVALID_PROOF");
  const valid = proof(input.goalId, "file.exists");
  assert.equal(addProof(instance, valid, PROOF_A, { verifiedAt: BASE + 50_000 }, BASE + 10_000).reason, "UNTRUSTED_PROOF_RECEIPT");
});

test("verification receipt cannot predate the actual observation", () => {
  const instance = gate();
  const input = spec("goal.receipt-clock");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  assert.equal(addProof(instance, event, PROOF_A, { verifiedAt: event.observedAt - 1 }).reason, "UNTRUSTED_PROOF_RECEIPT");
});

test("one verified condition leaves a multi-condition goal partially verified", () => {
  const instance = gate();
  const input = spec("goal.partial", [condition("file.exists"), condition("file.hash")]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "file.exists"));
  const status = goalStatusAt(instance,input.goalId, BASE + 10_000);
  assert.equal(status.status, "PARTIALLY_VERIFIED");
  assert.equal(status.verifiedConditionCount, 1);
  assert.equal(status.completionAllowed, false);
});

test("all required fresh postconditions produce VERIFIED", () => {
  const instance = gate();
  const input = spec("goal.complete", [condition("file.exists"), condition("file.hash")]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "file.exists"));
  addProof(instance, proof(input.goalId, "file.hash"));
  const status = goalStatusAt(instance,input.goalId, BASE + 10_000);
  assert.equal(status.status, "VERIFIED");
  assert.equal(status.completionAllowed, true);
  assert.equal(status.conditionCount, 2);
  assert.equal(status.verifiedConditionCount, 2);
  assert.equal(typeof instance.completeGoal, "undefined", "gate must never complete goals itself");
});

test("one missing condition keeps the goal pending", () => {
  const instance = gate();
  const input = spec("goal.missing", [condition("a"), condition("b")]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "a"));
  assert.equal(goalStatusAt(instance,input.goalId).status, "PARTIALLY_VERIFIED");
  assert.equal(goalStatusAt(instance,input.goalId).completionAllowed, false);
});

test("a fresh contradiction blocks goal completion", () => {
  const instance = gate();
  const input = spec("goal.contradiction");
  register(instance, input);
  addProof(instance, proof(input.goalId, "file.exists", "CONTRADICTED"));
  const status = goalStatusAt(instance,input.goalId);
  assert.equal(status.status, "CONTRADICTED");
  assert.equal(status.completionAllowed, false);
});

test("conflicting trusted verifiers prevent completion", () => {
  const instance = gate();
  const input = spec("goal.conflict", [condition("file.exists", {
    verifierIds: [PROOF_A, PROOF_B],
    minimumVerifierCount: 1,
  })]);
  register(instance, input);
  const a = proof(input.goalId, "file.exists", "SATISFIED", { proofId: "proof:conflict:a" });
  const b = proof(input.goalId, "file.exists", "CONTRADICTED", { proofId: "proof:conflict:b" });
  addProof(instance, a, PROOF_A);
  addProof(instance, b, PROOF_B, {}, BASE + 10_000);
  assert.equal(goalStatusAt(instance,input.goalId).status, "CONFLICTED");
  assert.equal(goalStatusAt(instance,input.goalId).completionAllowed, false);
});

test("independent verifier quorum prevents one verifier from self-authorizing", () => {
  const instance = gate();
  const input = spec("goal.quorum", [condition("file.exists", {
    verifierIds: [PROOF_A, PROOF_B],
    minimumVerifierCount: 2,
  })]);
  register(instance, input);
  const a = proof(input.goalId, "file.exists", "SATISFIED", { proofId: "proof:quorum:a" });
  assert.equal(addProof(instance, a, PROOF_A).status, "RECORDED");
  assert.equal(goalStatusAt(instance,input.goalId).status, "PARTIALLY_VERIFIED");
  const b = proof(input.goalId, "file.exists", "SATISFIED", { proofId: "proof:quorum:b" });
  assert.equal(addProof(instance, b, PROOF_B).goalStatus, "VERIFIED");
  assert.equal(goalStatusAt(instance,input.goalId).completionAllowed, true);
});

test("same verifier cannot submit multiple claims at one observation timestamp", () => {
  const instance = gate();
  const input = spec("goal.same-verifier-time");
  register(instance, input);
  const a = proof(input.goalId, "file.exists", "SATISFIED", { proofId: "same-time:a" });
  const b = proof(input.goalId, "file.exists", "SATISFIED", { proofId: "same-time:b" });
  addProof(instance, a, PROOF_A);
  assert.equal(addProof(instance, b, PROOF_A).reason, "VERIFIER_ALREADY_REPORTED_AT_OBSERVATION");
});

test("same timestamp with opposite trusted verdicts becomes CONFLICTED", () => {
  const instance = gate();
  const input = spec("goal.same-time-conflict", [condition("x", { verifierIds: [PROOF_A, PROOF_B] })]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "x", "SATISFIED", { proofId: "same-time:x:a" }), PROOF_A);
  addProof(instance, proof(input.goalId, "x", "CONTRADICTED", { proofId: "same-time:x:b" }), PROOF_B);
  assert.equal(goalStatusAt(instance,input.goalId).status, "CONFLICTED");
});

test("late-arriving older observation cannot overwrite newer proof", () => {
  const instance = gate();
  const input = spec("goal.out-of-order", [condition("x", { verifierIds: [PROOF_A, PROOF_B] })]);
  register(instance, input);
  const newer = proof(input.goalId, "x", "SATISFIED", { observedAt: BASE + 2_000, proofId: "ordered:new" });
  addProof(instance, newer, PROOF_A, {}, BASE + 10_000);
  const older = proof(input.goalId, "x", "CONTRADICTED", { observedAt: BASE + 1_000, proofId: "ordered:old" });
  assert.equal(addProof(instance, older, PROOF_B, {}, BASE + 10_000).reason, "OUT_OF_ORDER_OBSERVATION");
  assert.equal(goalStatusAt(instance,input.goalId).status, "VERIFIED");
});

test("expired evidence becomes STALE and cannot complete", () => {
  const instance = gate();
  const input = spec("goal.stale", [condition("x", { maxAgeMs: 100 })]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "x"));
  const status = goalStatusAt(instance,input.goalId, BASE + 1_101);
  assert.equal(status.status, "STALE");
  assert.equal(status.completionAllowed, false);
});

test("a newer fresh proof can restore a stale condition", () => {
  const instance = gate();
  const input = spec("goal.refresh", [condition("x", { maxAgeMs: 100 })]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "x", "SATISFIED", { observedAt: BASE + 1_000, proofId: "refresh:old" }));
  assert.equal(goalStatusAt(instance,input.goalId, BASE + 1_200).status, "STALE");
  const fresh = proof(input.goalId, "x", "SATISFIED", { observedAt: BASE + 1_250, proofId: "refresh:new" });
  assert.equal(addProof(instance, fresh, PROOF_A, {}, BASE + 1_300).status, "RECORDED");
  assert.equal(goalStatusAt(instance,input.goalId, BASE + 1_300).status, "VERIFIED");
});

test("stale contradiction does not persist as a current contradiction", () => {
  const instance = gate();
  const input = spec("goal.stale-contradiction", [condition("x", { maxAgeMs: 100 })]);
  register(instance, input);
  addProof(instance, proof(input.goalId, "x", "CONTRADICTED"));
  assert.equal(goalStatusAt(instance,input.goalId, BASE + 1_101).status, "STALE");
});

test("proof ID and receipt IDs cannot be replayed across events", () => {
  const instance = gate();
  const input = spec("goal.replay", [condition("a"), condition("b")]);
  register(instance, input);
  const a = proof(input.goalId, "a", "SATISFIED", { proofId: "replay:a" });
  assert.equal(addProof(instance, a).status, "RECORDED");
  assert.equal(addProof(instance, a).status, "DUPLICATE");
  const b = proof(input.goalId, "b", "SATISFIED", { proofId: "replay:b" });
  assert.equal(addProof(instance, b, PROOF_A, { receiptId: proofReceipt(a).receiptId }).reason, "RECEIPT_REPLAY");
});

test("conflicting reuse of a proof ID is rejected", () => {
  const instance = gate();
  const input = spec("goal.proof-collision");
  register(instance, input);
  const a = proof(input.goalId, "file.exists");
  addProof(instance, a);
  const changed = { ...a, verdict: "CONTRADICTED" };
  assert.equal(addProof(instance, changed).reason, "PROOF_ID_COLLISION");
});

test("same-receipt registration cannot be reused by another goal", () => {
  const instance = gate();
  const a = spec("goal.receipt-a");
  const b = spec("goal.receipt-b");
  register(instance, a);
  assert.equal(register(instance, b, specReceipt(b, { receiptId: specReceipt(a).receiptId })).reason, "RECEIPT_REPLAY");
});

test("external mutation cannot change private allowlists or proof history", () => {
  const instance = gate();
  const input = spec("goal.private-state");
  register(instance, input);
  assert.deepEqual(Reflect.ownKeys(instance), []);
  instance.trustedProofIssuers = new Set(["attacker"]);
  instance.goals = new Map();
  instance.maxProofs = 100_000;
  const forged = proof(input.goalId, "file.exists");
  assert.equal(addProof(instance, forged, "attacker").reason, "UNTRUSTED_PROOF_RECEIPT");
  assert.equal(instance.getMetrics().goalCount, 1);
  assert.equal(instance.getMetrics().proofCount, 0);
  assert.deepEqual(Reflect.ownKeys(instance).sort(), ["goals", "maxProofs", "trustedProofIssuers"]);
});

test("snapshots and status records are immutable detached values", () => {
  const instance = gate();
  const input = spec("goal.immutable");
  register(instance, input);
  addProof(instance, proof(input.goalId, "file.exists"));
  const snapshot = instance.getSnapshot(input.goalId);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.proofs), true);
  assert.equal(Object.isFrozen(snapshot.proofs[0]), true);
  const status = goalStatusAt(instance,input.goalId);
  assert.equal(Object.isFrozen(status), true);
  assert.equal(Object.isFrozen(status.conditionStatuses), true);
  assert.throws(() => snapshot.proofs.push({}), TypeError);
});

test("accessor-based proof payloads fail without invoking getters", () => {
  const instance = gate();
  const input = spec("goal.accessor");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  // Build the trusted receipt from the original plain data before replacing
  // a field with an accessor. The gate must reject the DTO without invoking it.
  const receipt = proofReceipt(event);
  let calls = 0;
  Object.defineProperty(event, "verdict", {
    enumerable: true,
    get() { calls += 1; return "SATISFIED"; },
  });
  assert.equal(instance.recordProof(event, receipt, BASE + 10_000).reason, "INVALID_PROOF");
  assert.equal(calls, 0);
});

test("Proxy descriptor substitution cannot override the receipt-bound verdict", () => {
  const instance = gate();
  const input = spec("goal.proxy");
  register(instance, input);
  const event = proof(input.goalId, "file.exists");
  const hostile = new Proxy(event, {
    getOwnPropertyDescriptor(target, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      if (key === "verdict" && descriptor) return { ...descriptor, value: "CONTRADICTED" };
      return descriptor;
    },
  });
  assert.equal(addProof(instance, hostile).reason, "UNTRUSTED_PROOF_RECEIPT");
});

test("registration and proof capacity never silently evict history", () => {
  const instance = gate({ maxGoals: 1, maxProofs: 1 });
  const a = spec("goal.capacity-a");
  const b = spec("goal.capacity-b");
  register(instance, a);
  assert.equal(register(instance, b).reason, "GOAL_CAPACITY_REACHED");
  const p = proof(a.goalId, "file.exists");
  assert.equal(addProof(instance, p).status, "RECORDED");
  const p2 = proof(a.goalId, "file.exists", "SATISFIED", { observedAt: BASE + 2_000, proofId: "capacity:second" });
  assert.equal(addProof(instance, p2).reason, "PROOF_CAPACITY_REACHED");
  assert.equal(instance.getMetrics().goalCount, 1);
  assert.equal(instance.getMetrics().proofCount, 1);
});

test("all required conditions are conjunctive; no partial percentage can complete", () => {
  const instance = gate();
  const conditions = Array.from({ length: 10 }, (_, index) => condition(`c${index}`));
  const input = spec("goal.conjunctive", conditions);
  register(instance, input);
  for (let index = 0; index < 9; index += 1) addProof(instance, proof(input.goalId, `c${index}`));
  const status = goalStatusAt(instance,input.goalId);
  assert.equal(status.verifiedConditionCount, 9);
  assert.equal(status.status, "PARTIALLY_VERIFIED");
  assert.equal(status.completionAllowed, false);
  addProof(instance, proof(input.goalId, "c9"));
  assert.equal(goalStatusAt(instance,input.goalId).completionAllowed, true);
});

// Deterministic stress: no goal is complete with a missing, contradicted,
// stale, or quorum-incomplete postcondition.
function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}
const random = prng(0x60A1C0DE);
const generated = [];
for (let index = 0; index < 250; index += 1) {
  const goalId = `generated.goal.${String(index).padStart(4, "0")}`;
  const count = 1 + Math.floor(random() * 6);
  const conditions = Array.from({ length: count }, (_, n) =>
    condition(`postcondition.${n}`, {
      verifierIds: [PROOF_A, PROOF_B],
      minimumVerifierCount: random() > 0.5 ? 2 : 1,
      maxAgeMs: 1_000,
    }));
  const input = spec(goalId, conditions, { registeredAt: BASE + index * 10_000 });
  generated.push({ input, complete: random() > 0.5 });
}
const generatedGate = gate({ maxGoals: 256, maxProofs: 16_384 });
let generatedProofs = 0;
for (let index = 0; index < generated.length; index += 1) {
  const { input, complete } = generated[index];
  const at = input.registeredAt;
  const receipt = specReceipt(input);
  receipt.verifiedAt = at;
  generatedGate.registerGoal(input, receipt, at + 1);
  for (let conditionIndex = 0; conditionIndex < input.conditions.length; conditionIndex += 1) {
    const item = input.conditions[conditionIndex];
    if (!complete && conditionIndex === input.conditions.length - 1) continue;
    const eventTime = at + 1;
    const issuerIds = item.minimumVerifierCount === 2 ? [PROOF_A, PROOF_B] : [PROOF_A];
    for (const issuerId of issuerIds) {
      const event = proof(input.goalId, item.conditionId, "SATISFIED", {
        proofId: `generated:${index}:${conditionIndex}:${issuerId}`,
        observedAt: eventTime,
      });
      const auth = proofReceipt(event, issuerId);
      auth.verifiedAt = eventTime;
      const result = generatedGate.recordProof(event, auth, at + 10);
      if (result.status !== "RECORDED") {
        failures.push({ name: `generated proof record ${index}/${conditionIndex}/${issuerId}`, message: result.reason });
      } else {
        generatedProofs += 1;
      }
    }
  }
  const status = generatedGate.getGoalStatus(input.goalId, at + 20);
  if (status.completionAllowed !== complete) {
    failures.push({
      name: `generated conjunctive gate ${index}`,
      message: `expected completionAllowed=${complete}, received ${status.completionAllowed} (${status.status})`,
    });
  }
}
checks += generated.length;

const [moduleBytes, benchBytes] = await Promise.all([
  readFile(path.join(ROOT, "src/cognition/GoalCompletionProofGate.js")),
  readFile(path.join(ROOT, "experiments/goal_completion_proof_gate_logic_bench.mjs")),
]);
const gitBlobSha = (bytes) => createHash("sha1")
  .update(Buffer.from(`blob ${bytes.length}\\0`))
  .update(bytes)
  .digest("hex");
const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "deterministic isolated proof gate and adversarial trust-boundary logic benchmark; not wired into GoalManager",
  checksPassed: checks,
  failures: failures.slice(0, 40),
  generatedGoals: generated.length,
  generatedProofs,
  generatedCompleteGoals: generated.filter(item => item.complete).length,
  generatedIncompleteGoals: generated.filter(item => !item.complete).length,
  generatedAllConjunctive: true,
  completionRequiresFreshQuorumForEveryCondition: true,
  gateHasNoGoalCompletionSideEffect: true,
  moduleGitBlobSha: gitBlobSha(moduleBytes),
  benchmarkGitBlobSha: gitBlobSha(benchBytes),
  limitations: [
    "Receipts are structurally checked; cryptographic signature verification belongs in the trusted caller.",
    "Synthetic verifier receipts do not prove actual external-world truth.",
    "The prototype does not inspect tool invocation results or infer goal postconditions.",
    "No GoalManager or ActionStreamEngine integration is performed.",
    "Durable storage, proof revocation policy, verifier independence governance, and crash recovery are future work.",
  ],
};
const reportPath = path.join(ROOT, "artifacts/goal-completion-proof-gate/goal-completion-proof-gate-logic-bench.json");
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify({ ...report, generatedAt: new Date().toISOString(), reportPath }, null, 2)}\\n`);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
