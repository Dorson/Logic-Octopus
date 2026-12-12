#!/usr/bin/env node
import assert from "node:assert/strict";
import { ConsequenceLedger } from "../src/cognition/ConsequenceLedger.js";

const now = 1_800_000_000_000;
const ledger = new ConsequenceLedger({
  trustedPredictionIssuers: ["trusted.forecaster"],
  trustedOutcomeIssuers: ["trusted.observer"],
  maxPredictions: 1,
  maxOutcomes: 1,
});
const privateNames = [
  "trustedPredictionIssuers", "trustedOutcomeIssuers", "maxPredictions", "maxOutcomes",
  "predictions", "predictionReceiptIds", "outcomesByPrediction", "outcomeIds",
  "outcomeReceiptIds", "counters",
];
for (const name of privateNames) {
  assert.equal(name in ledger, false, `${name} must not be externally readable`);
  assert.equal(Object.hasOwn(ledger, name), false, `${name} must not be an own property`);
}
assert.deepEqual(Reflect.ownKeys(ledger), [], "private state must not leak via reflection");

// A caller may attach lookalike public fields, but they must not alter private state.
ledger.trustedPredictionIssuers = new Set(["attacker.forecaster"]);
ledger.maxPredictions = 10_000;
ledger.predictions = new Map();
const forecast = (id, issuerId) => ({
  input: {
    id, dimension: "task.progress", horizonMs: 60_000, issuedAt: now,
    outcomeType: "BINARY", estimate: 0.5,
  },
  receipt: {
    receiptId: `prediction-receipt:${id}`, issuerId, verified: true,
    scope: "PREDICTION_WRITE", predictionId: id, cohortId: "task.alpha",
    verifiedAt: now, observationToleranceMs: 1_000,
    dimension: "task.progress", horizonMs: 60_000, issuedAt: now,
    outcomeType: "BINARY", estimate: 0.5,
  },
});
const trusted = forecast("private-state-1", "trusted.forecaster");
assert.equal(ledger.recordPrediction(trusted.input, trusted.receipt).status, "RECORDED");
const attacker = forecast("private-state-2", "attacker.forecaster");
assert.equal(ledger.recordPrediction(attacker.input, attacker.receipt).reason, "UNTRUSTED_PREDICTION_RECEIPT");
assert.equal(ledger.getMetrics().predictionCount, 1, "public lookalike map must not corrupt internal ledger");
assert.equal(ledger.getMetrics().predictionRejections, 1);
assert.equal(Object.isFrozen(ledger.getMetrics()), true, "metrics snapshot must be immutable");

// Proxies are rejected even when their descriptor traps imitate signed values.
// This also blocks proxies whose getOwnPropertyDescriptor trap attempts payload substitution.
const proxyLedger = new ConsequenceLedger({
  trustedPredictionIssuers: ["trusted.forecaster"],
  trustedOutcomeIssuers: ["trusted.observer"],
});
const signedPrediction = forecast("proxy-payload-attack", "trusted.forecaster");
const lieAbout = (record, key, value) => new Proxy(record, {
  get(target, property, receiver) {
    return property === key ? value : Reflect.get(target, property, receiver);
  },
  getOwnPropertyDescriptor(target, property) {
    const descriptor = Reflect.getOwnPropertyDescriptor(target, property);
    if (property === key && descriptor && Object.hasOwn(descriptor, "value")) {
      return { ...descriptor, value };
    }
    return descriptor;
  },
});
const tamperedProposal = lieAbout(signedPrediction.input, "estimate", 0.01);
assert.equal(proxyLedger.recordPrediction(tamperedProposal, signedPrediction.receipt).reason, "INVALID_PREDICTION_SCHEMA");
assert.equal(proxyLedger.getPrediction("proxy-payload-attack"), null,
  "proxy proposal must not enter the ledger");
assert.equal(proxyLedger.recordPrediction(
  signedPrediction.input,
  lieAbout(signedPrediction.receipt, "estimate", 0.01),
).reason, "UNTRUSTED_PREDICTION_RECEIPT");

const plainPrediction = forecast("proxy-outcome-attack", "trusted.forecaster");
assert.equal(proxyLedger.recordPrediction(plainPrediction.input, plainPrediction.receipt).status, "RECORDED");
const signedOutcome = {
  id: "proxy-outcome-event", predictionId: "proxy-outcome-attack", value: 1,
  measuredAt: now + 60_000, evidenceRef: "evidence:proxy-outcome",
};
const outcomeAuth = {
  receiptId: "proxy-outcome-receipt", issuerId: "trusted.observer", verified: true,
  scope: "OUTCOME_WRITE", predictionId: signedOutcome.predictionId, cohortId: "task.alpha",
  verifiedAt: now + 60_001, outcomeId: signedOutcome.id, value: 1,
  measuredAt: signedOutcome.measuredAt, evidenceRef: signedOutcome.evidenceRef,
};
assert.equal(proxyLedger.recordOutcome(
  lieAbout(signedOutcome, "value", 0), outcomeAuth,
).reason, "INVALID_OUTCOME_SCHEMA");
assert.equal(proxyLedger.recordOutcome(
  signedOutcome,
  lieAbout(outcomeAuth, "value", 0),
).reason, "UNTRUSTED_OUTCOME_RECEIPT");
assert.equal(proxyLedger.getSnapshot().outcomes.length, 0,
  "proxy outcome and proxy receipt must not alter stored evidence");
console.log(JSON.stringify({ status: "PASS", checks: 30, privateStateKeys: privateNames.length, proxyPayloadSubstitution: "BLOCKED" }));
