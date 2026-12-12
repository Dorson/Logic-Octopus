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
console.log(JSON.stringify({ status: "PASS", checks: 26, privateStateKeys: privateNames.length }));
