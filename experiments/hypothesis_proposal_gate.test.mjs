import test from "node:test";
import assert from "node:assert/strict";
import {
  createHypothesisProposalSignature,
  HypothesisProposalGate,
} from "../src/cognition/HypothesisProposalGate.js";

function sdr(...words) {
  return { b: Uint32Array.from(words) };
}

function signature(overrides = {}) {
  return createHypothesisProposalSignature({
    hypothesis: "Is alpha related to beta?",
    proofResult: "certainty 0.92",
    subjectId: "alpha",
    objectId: "beta",
    referenceId: "gamma",
    commonNeighborIds: ["gamma", "delta"],
    subjectSdr: sdr(1, 2, 3, 4),
    objectSdr: sdr(5, 6, 7, 8),
    referenceSdr: sdr(9, 10, 11, 12),
    beliefs: [0.8, 0.7, 0.6],
    ...overrides,
  });
}

test("identical in-flight proposals are single-flight; completion starts a bounded cooldown", () => {
  let now = 0;
  const gate = new HypothesisProposalGate({ windowMs: 30_000, clock: () => now });
  const first = gate.reserve(signature());
  assert.equal(first.allowed, true);

  const concurrent = gate.reserve(signature());
  assert.equal(concurrent.allowed, false);
  assert.equal(concurrent.reason, "in-flight");
  assert.equal(concurrent.suppressedCount, 1);

  assert.equal(gate.commit(first.reservation), true);
  now = 29_999;
  const repeated = gate.reserve(signature());
  assert.equal(repeated.allowed, false);
  assert.equal(repeated.reason, "cooldown");

  now = 30_001;
  const renewed = gate.reserve(signature());
  assert.equal(renewed.allowed, true);
  assert.equal(gate.commit(renewed.reservation), true);

  const metrics = gate.getMetrics();
  assert.equal(metrics.suppressedInFlight, 1);
  assert.equal(metrics.suppressedCooldown, 1);
  assert.equal(metrics.committed, 2);
});

test("changed SDRs, beliefs, proof, or local neighborhood remain eligible for a fresh review", () => {
  const base = signature();
  const changedVector = signature({ subjectSdr: sdr(1, 2, 3, 99) });
  const changedBelief = signature({ beliefs: [0.81, 0.7, 0.6] });
  const changedProof = signature({ proofResult: "certainty 0.87" });
  const changedNeighborhood = signature({ commonNeighborIds: ["gamma", "epsilon"] });
  assert.notEqual(base, changedVector);
  assert.notEqual(base, changedBelief);
  assert.notEqual(base, changedProof);
  assert.notEqual(base, changedNeighborhood);

  const gate = new HypothesisProposalGate();
  const first = gate.reserve(base);
  assert.equal(first.allowed, true);
  assert.equal(gate.commit(first.reservation), true);
  assert.equal(gate.reserve(changedVector).allowed, true);
  assert.equal(gate.reserve(changedBelief).allowed, true);
});

test("a failed proposal releases its reservation so an immediate retry can proceed", () => {
  const gate = new HypothesisProposalGate();
  const first = gate.reserve(signature());
  assert.equal(first.allowed, true);
  assert.equal(gate.release(first.reservation), true);

  const retry = gate.reserve(signature());
  assert.equal(retry.allowed, true);
  assert.equal(gate.commit(retry.reservation), true);
  assert.equal(gate.getMetrics().released, 1);
});

test("five-minute replay of repeated unchanged hypotheses prevents redundant peer reviews", () => {
  let now = 0;
  const gate = new HypothesisProposalGate({ windowMs: 30_000, clock: () => now });
  const inputEvents = 214;
  let peerReviews = 0;
  let suppressed = 0;

  for (let i = 0; i < inputEvents; i++) {
    now = Math.round((i / (inputEvents - 1)) * 300_000);
    const decision = gate.reserve(signature());
    if (decision.allowed) {
      peerReviews++;
      gate.commit(decision.reservation);
    } else {
      suppressed++;
    }
  }

  assert.ok(peerReviews <= 11, peerReviews + " peer reviews for " + inputEvents + " unchanged proposals");
  assert.equal(peerReviews + suppressed, inputEvents);
  assert.ok(suppressed >= 203);
  assert.equal(gate.getMetrics().committed, peerReviews);
});

test("bounded capacity never evicts in-flight reservations", () => {
  const gate = new HypothesisProposalGate({ maxEntries: 2 });
  const a = gate.reserve("A");
  const b = gate.reserve("B");
  const c = gate.reserve("C");

  assert.equal(a.allowed, true);
  assert.equal(b.allowed, true);
  assert.equal(c.allowed, true);
  assert.equal(c.reservation.tracked, false, "capacity pressure fails open rather than evicting pending work");
  assert.equal(gate.reserve("A").allowed, false, "the original pending reservation remains protected");

  gate.commit(a.reservation);
  const d = gate.reserve("D");
  assert.equal(d.allowed, true);
  assert.equal(d.reservation.tracked, true, "completed LRU entries can be evicted to admit new work");
  assert.equal(gate.getMetrics().entriesTracked, 2);
});

test("cooldown uses the injected monotonic clock", () => {
  let monotonic = 10_000;
  const gate = new HypothesisProposalGate({ windowMs: 60_000, clock: () => monotonic });
  const first = gate.reserve(signature());
  gate.commit(first.reservation);

  monotonic += 59_999;
  assert.equal(gate.reserve(signature()).allowed, false);
  monotonic += 1;
  assert.equal(gate.reserve(signature()).allowed, true);
});


test("successful proposal commits the cooldown only after review resolves", async () => {
  let now = 100;
  const gate = new HypothesisProposalGate({ windowMs: 30_000, clock: () => now });
  const first = gate.reserve(signature());
  assert.equal(first.allowed, true);

  const { settleHypothesisProposalReservation } = await import("../src/cognition/HypothesisProposalGate.js");
  const result = await settleHypothesisProposalReservation(
    gate,
    first.reservation,
    Promise.resolve({ consensusReached: true })
  );
  assert.equal(result.consensusReached, true);
  assert.equal(gate.getMetrics().committed, 1);
  assert.equal(gate.getMetrics().released, 0);
  assert.equal(gate.reserve(signature()).reason, "cooldown");
});

test("rejected proposal releases its reservation and allows immediate retry", async () => {
  const gate = new HypothesisProposalGate();
  const first = gate.reserve(signature());
  assert.equal(first.allowed, true);

  const { settleHypothesisProposalReservation } = await import("../src/cognition/HypothesisProposalGate.js");
  await assert.rejects(
    settleHypothesisProposalReservation(
      gate,
      first.reservation,
      Promise.reject(new Error("peer review failed"))
    ),
    /peer review failed/
  );

  assert.equal(gate.getMetrics().released, 1);
  assert.equal(gate.getMetrics().committed, 0);
  const retry = gate.reserve(signature());
  assert.equal(retry.allowed, true);
});
