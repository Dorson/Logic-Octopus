#!/usr/bin/env node
/**
 * Dependency-free adversarial logic benchmark for ConsequenceLedger.
 * Run: node experiments/consequence_ledger_logic_bench.mjs
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ConsequenceLedger,
  CONSEQUENCE_LEDGER_MAX_HORIZON_MS,
  CONSEQUENCE_LEDGER_MAX_OBSERVATION_DELAY_MS,
  CONSEQUENCE_LEDGER_DEFAULT_MIN_SAMPLE_SIZE,
} from "../src/cognition/ConsequenceLedger.js";

const ROOT = process.cwd();
const BASE_TIME = 1_800_000_000_000;
const PREDICTION_ISSUER = "runtime.forecaster";
const OUTCOME_ISSUER = "independent.observer";
const failures = [];
let assertions = 0;

function check(name, fn) {
  try {
    fn();
    assertions += 1;
  } catch (error) {
    failures.push({ name, message: error?.message || String(error) });
  }
}

function makeLedger(options = {}) {
  return new ConsequenceLedger({
    trustedPredictionIssuers: [PREDICTION_ISSUER],
    trustedOutcomeIssuers: [OUTCOME_ISSUER],
    ...options,
  });
}

function prediction(id, patch = {}) {
  return {
    id,
    dimension: "task.progress",
    horizonMs: 60_000,
    issuedAt: BASE_TIME,
    outcomeType: "BINARY",
    estimate: 0.6,
    ...(patch.outcomeType === "CONTINUOUS"
      ? { lower: 0.3, upper: 0.8 }
      : {}),
    ...patch,
  };
}

function predictionReceipt(input, patch = {}) {
  return {
    receiptId: `prediction-receipt:${input.id}`,
    issuerId: PREDICTION_ISSUER,
    verified: true,
    scope: "PREDICTION_WRITE",
    predictionId: input.id,
    cohortId: "task.alpha",
    verifiedAt: input.issuedAt,
    observationToleranceMs: 1_000,
    dimension: input.dimension,
    horizonMs: input.horizonMs,
    issuedAt: input.issuedAt,
    outcomeType: input.outcomeType,
    estimate: input.estimate,
    ...(Object.hasOwn(input, "lower") ? { lower: input.lower } : {}),
    ...(Object.hasOwn(input, "upper") ? { upper: input.upper } : {}),
    ...patch,
  };
}

function outcome(input, patch = {}) {
  return {
    id: `outcome:${input.id}`,
    predictionId: input.id,
    value: 1,
    measuredAt: input.issuedAt + input.horizonMs,
    evidenceRef: `evidence:${input.id}`,
    ...patch,
  };
}

function outcomeReceipt(result, patch = {}) {
  return {
    receiptId: `outcome-receipt:${result.id}`,
    issuerId: OUTCOME_ISSUER,
    verified: true,
    scope: "OUTCOME_WRITE",
    predictionId: result.predictionId,
    cohortId: "task.alpha",
    verifiedAt: result.measuredAt + 1_000,
    outcomeId: result.id,
    value: result.value,
    measuredAt: result.measuredAt,
    evidenceRef: result.evidenceRef,
    ...patch,
  };
}

function gitBlobSha(bytes) {
  return createHash("sha1")
    .update(Buffer.from(`blob ${bytes.length}\0`))
    .update(bytes)
    .digest("hex");
}

function recordPair(ledger, p, y, { cohortId = "task.alpha", outcomeId, evidenceRef } = {}) {
  const pReceipt = predictionReceipt(p, { cohortId });
  const pResult = ledger.recordPrediction(p, pReceipt);
  assert.equal(pResult.status, "RECORDED");
  const o = outcome(p, {
    id: outcomeId || `outcome:${p.id}`,
    value: y,
    measuredAt: p.issuedAt + p.horizonMs,
    evidenceRef: evidenceRef || `evidence:${p.id}`,
  });
  const oResult = ledger.recordOutcome(o, outcomeReceipt(o, { cohortId }));
  assert.equal(oResult.status, "RECORDED");
  return { p, o };
}

// Constructor and strict trust-boundary checks.
check("issuer allowlists are mandatory", () => {
  assert.throws(() => new ConsequenceLedger(), /trustedPredictionIssuers/);
  assert.throws(() => new ConsequenceLedger({ trustedPredictionIssuers: [PREDICTION_ISSUER] }), /trustedOutcomeIssuers/);
});
check("capacity limits are bounded", () => {
  assert.throws(() => makeLedger({ maxPredictions: 0 }), /maxPredictions/);
  assert.throws(() => makeLedger({ maxOutcomes: 8193 }), /maxOutcomes/);
});
check("forecast horizon limit is explicit", () => {
  assert.equal(CONSEQUENCE_LEDGER_MAX_HORIZON_MS, 31_536_000_000);
  assert.equal(CONSEQUENCE_LEDGER_DEFAULT_MIN_SAMPLE_SIZE, 20);
  assert.equal(CONSEQUENCE_LEDGER_MAX_OBSERVATION_DELAY_MS, 30 * 24 * 60 * 60 * 1000);
  assert.equal(prediction("horizon-too-long", { horizonMs: CONSEQUENCE_LEDGER_MAX_HORIZON_MS + 1 }).horizonMs > CONSEQUENCE_LEDGER_MAX_HORIZON_MS, true);
});

// Core append-only prediction and outcome lifecycle.
const ledger = makeLedger();
const p1 = prediction("binary-1", { estimate: 0.9 });
check("valid forecast recorded under trusted cohort receipt", () => {
  assert.equal(ledger.recordPrediction(p1, predictionReceipt(p1)).status, "RECORDED");
});
check("forecast receipt is idempotent", () => {
  assert.equal(ledger.recordPrediction(p1, predictionReceipt(p1)).status, "DUPLICATE");
});
check("prediction identifier cannot be overwritten", () => {
  const changedPayload = { ...p1, estimate: 0.1 };
  assert.deepEqual(ledger.recordPrediction(changedPayload, predictionReceipt(changedPayload)), {
    status: "REJECTED", reason: "PREDICTION_ID_COLLISION",
  });
});
check("prediction data is copied, not aliased", () => {
  p1.estimate = 0.01;
  assert.equal(ledger.getPrediction("binary-1").estimate, 0.9);
});
const o1 = outcome({ ...p1, estimate: 0.9 }, { value: 1 });
check("outcome before target horizon is rejected", () => {
  const early = { ...o1, measuredAt: p1.issuedAt + p1.horizonMs - 1 };
  assert.deepEqual(ledger.recordOutcome(early, outcomeReceipt(early)), {
    status: "REJECTED", reason: "HORIZON_NOT_MATURED",
  });
});
check("outcome after the context-approved observation window is rejected", () => {
  const latePrediction = prediction("late-observation");
  const receipt = predictionReceipt(latePrediction, { observationToleranceMs: 1_000 });
  const local = makeLedger();
  local.recordPrediction(latePrediction, receipt);
  const late = outcome(latePrediction, { measuredAt: latePrediction.issuedAt + latePrediction.horizonMs + 1_001 });
  assert.equal(local.recordOutcome(late, outcomeReceipt(late)).reason, "OUTCOME_OBSERVATION_WINDOW_EXPIRED");
});
check("observation tolerance must come from bounded trusted context", () => {
  const p = prediction("bad-observation-window");
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p, { observationToleranceMs: CONSEQUENCE_LEDGER_MAX_OBSERVATION_DELAY_MS + 1 })).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("valid verified outcome is recorded", () => {
  assert.equal(ledger.recordOutcome(o1, outcomeReceipt(o1)).status, "RECORDED");
});
check("same outcome receipt is idempotent", () => {
  assert.equal(ledger.recordOutcome(o1, outcomeReceipt(o1)).status, "DUPLICATE");
});
check("a prediction cannot be relabelled with another outcome", () => {
  const conflicting = { ...o1, id: "outcome:conflicting", value: 0 };
  assert.deepEqual(ledger.recordOutcome(conflicting, outcomeReceipt(conflicting)), {
    status: "REJECTED", reason: "PREDICTION_ALREADY_HAS_OUTCOME",
  });
});
check("outcome ID cannot be reused for another payload", () => {
  const another = prediction("binary-2", { estimate: 0.2 });
  ledger.recordPrediction(another, predictionReceipt(another));
  const collision = { ...o1, predictionId: another.id };
  const receipt = outcomeReceipt(collision);
  assert.deepEqual(ledger.recordOutcome(collision, receipt), {
    status: "REJECTED", reason: "OUTCOME_ID_COLLISION",
  });
});

// Trust, scope, cohort and temporal integrity.
check("untrusted predictor is rejected", () => {
  const p = prediction("bad-predictor");
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p, { issuerId: "untrusted.agent" })).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("prediction receipt binds the exact forecast payload", () => {
  const p = prediction("tampered-forecast", { estimate: 0.1 });
  const signedForDifferentValue = predictionReceipt(p, { estimate: 0.9 });
  assert.equal(ledger.recordPrediction(p, signedForDifferentValue).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("prediction receipt cannot be replayed for another prediction", () => {
  const local = makeLedger();
  const first = prediction("receipt-replay-first");
  const second = prediction("receipt-replay-second");
  const reusedReceipt = predictionReceipt(first);
  assert.equal(local.recordPrediction(first, reusedReceipt).status, "RECORDED");
  assert.equal(local.recordPrediction(second, { ...reusedReceipt, predictionId: second.id, dimension: second.dimension, horizonMs: second.horizonMs, issuedAt: second.issuedAt, outcomeType: second.outcomeType, estimate: second.estimate }).reason, "PREDICTION_RECEIPT_REPLAY");
});
check("receipt IDs cannot be replayed across prediction and outcome scopes", () => {
  const local = makeLedger();
  const p = prediction("cross-scope-receipt");
  const predictionAuth = predictionReceipt(p);
  local.recordPrediction(p, predictionAuth);
  const o = outcome(p);
  const reusedPredictionReceipt = outcomeReceipt(o, { receiptId: predictionAuth.receiptId });
  assert.equal(local.recordOutcome(o, reusedPredictionReceipt).reason, "OUTCOME_RECEIPT_REPLAY");
});
check("unverified prediction receipt is rejected", () => {
  const p = prediction("unverified-predictor");
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p, { verified: false })).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("wrong prediction scope is rejected", () => {
  const p = prediction("wrong-scope");
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p, { scope: "OUTCOME_WRITE" })).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("receipt cannot authorize a different prediction", () => {
  const p = prediction("wrong-binding");
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p, { predictionId: "other-id" })).reason, "UNTRUSTED_PREDICTION_RECEIPT");
});
check("proposal cannot self-assign cohort", () => {
  const p = { ...prediction("self-cohort"), cohortId: "task.attacker" };
  assert.equal(ledger.recordPrediction(p, predictionReceipt(p)).reason, "INVALID_PREDICTION_SCHEMA");
});
check("untrusted outcome observer is rejected", () => {
  const p = prediction("untrusted-outcome");
  ledger.recordPrediction(p, predictionReceipt(p));
  const o = outcome(p, { value: 1 });
  assert.equal(ledger.recordOutcome(o, outcomeReceipt(o, { issuerId: "candidate.self-report" })).reason, "UNTRUSTED_OUTCOME_RECEIPT");
});
check("outcome receipt binds exact measured value and evidence reference", () => {
  const p = prediction("tampered-outcome");
  const local = makeLedger();
  local.recordPrediction(p, predictionReceipt(p));
  const o = outcome(p, { value: 1 });
  assert.equal(local.recordOutcome(o, outcomeReceipt(o, { value: 0 })).reason, "UNTRUSTED_OUTCOME_RECEIPT");
});
check("outcome receipt cannot be replayed across outcome events", () => {
  const local = makeLedger();
  const first = prediction("outcome-replay-first");
  const second = prediction("outcome-replay-second");
  local.recordPrediction(first, predictionReceipt(first));
  local.recordPrediction(second, predictionReceipt(second));
  const firstOutcome = outcome(first);
  const secondOutcome = outcome(second);
  const reused = outcomeReceipt(firstOutcome);
  assert.equal(local.recordOutcome(firstOutcome, reused).status, "RECORDED");
  const replay = { ...outcomeReceipt(secondOutcome), receiptId: reused.receiptId };
  assert.equal(local.recordOutcome(secondOutcome, replay).reason, "OUTCOME_RECEIPT_REPLAY");
});
check("outcome receipt must match the trusted cohort", () => {
  const p = prediction("cohort-binding");
  ledger.recordPrediction(p, predictionReceipt(p, { cohortId: "task.alpha" }));
  const o = outcome(p, { value: 1 });
  assert.equal(ledger.recordOutcome(o, outcomeReceipt(o, { cohortId: "task.other" })).reason, "UNTRUSTED_OUTCOME_RECEIPT");
});
check("verification receipt must post-date observed outcome", () => {
  const p = prediction("bad-verification-time");
  ledger.recordPrediction(p, predictionReceipt(p));
  const o = outcome(p);
  assert.equal(ledger.recordOutcome(o, outcomeReceipt(o, { verifiedAt: o.measuredAt - 1 })).reason, "UNTRUSTED_OUTCOME_RECEIPT");
});
check("unknown prediction cannot acquire an outcome", () => {
  const o = { id: "orphan-outcome", predictionId: "missing-prediction", value: 1, measuredAt: BASE_TIME + 1, evidenceRef: "evidence:orphan" };
  assert.equal(ledger.recordOutcome(o, outcomeReceipt(o)).reason, "UNKNOWN_PREDICTION");
});

// Binary proper scoring and calibration diagnostics.
const binaryLedger = makeLedger();
const binaryPairs = [
  [0.9, 1], [0.8, 1], [0.1, 0], [0.2, 0], [0.6, 1], [0.4, 0],
];
for (let index = 0; index < binaryPairs.length; index += 1) {
  const [estimate, actual] = binaryPairs[index];
  const p = prediction(`calibration-${index}`, { estimate });
  recordPair(binaryLedger, p, actual);
}
check("binary Brier score matches hand calculation", () => {
  const result = binaryLedger.summarize({ cohortId: "task.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY", minimumSampleSize: 5 });
  assert.equal(result.status, "READY");
  assert.equal(result.sampleCount, 6);
  assert.ok(Math.abs(result.metrics.brierScore - 0.07) < 1e-12);
  assert.ok(result.metrics.logLoss > 0);
  assert.equal(Object.hasOwn(result.metrics, "universalScore"), false);
  assert.ok(Math.abs(result.metrics.meanAbsoluteError - (0.1 / 6 + 0.2 / 6 + 0.1 / 6 + 0.2 / 6 + 0.4 / 6 + 0.4 / 6)) < 1e-12);
  assert.equal(result.metrics.calibrationBins.length, 5);
  assert.ok(result.metrics.expectedCalibrationError >= 0 && result.metrics.expectedCalibrationError <= 1);
});
check("binary outcomes must be exactly zero or one", () => {
  const p = prediction("binary-nonbinary");
  const local = makeLedger();
  local.recordPrediction(p, predictionReceipt(p));
  const o = outcome(p, { value: 0.5 });
  assert.equal(local.recordOutcome(o, outcomeReceipt(o)).reason, "BINARY_OUTCOME_MUST_BE_ZERO_OR_ONE");
});
check("default sample floor suppresses weak claims", () => {
  const result = binaryLedger.summarize({ cohortId: "task.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY" });
  assert.equal(result.status, "INSUFFICIENT_SAMPLE");
  const small = makeLedger();
  const p = prediction("small-sample");
  recordPair(small, p, 1);
  assert.equal(small.summarize({ cohortId: "task.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY" }).status, "INSUFFICIENT_SAMPLE");
  const threshold = makeLedger();
  for (let index = 0; index < 20; index += 1) {
    const p = prediction(`default-threshold-${index}`, { estimate: 0.5 });
    recordPair(threshold, p, index % 2);
  }
  assert.equal(threshold.summarize({ cohortId: "task.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY" }).status, "READY");
});

// Continuous forecast interval diagnostics.
const continuousLedger = makeLedger();
const continuousData = [[0.5, 0.4], [0.5, 0.8], [0.5, 0.6]];
for (let index = 0; index < continuousData.length; index += 1) {
  const [estimate, actual] = continuousData[index];
  const p = prediction(`continuous-${index}`, {
    dimension: "latency.normalized",
    outcomeType: "CONTINUOUS",
    estimate,
    lower: 0.3,
    upper: 0.7,
  });
  recordPair(continuousLedger, p, actual);
}
check("continuous forecast returns separate error and interval metrics", () => {
  const result = continuousLedger.summarize({ cohortId: "task.alpha", dimension: "latency.normalized", horizonMs: 60_000, outcomeType: "CONTINUOUS", minimumSampleSize: 3 });
  assert.equal(result.status, "READY");
  assert.ok(Math.abs(result.metrics.meanAbsoluteError - (0.1 + 0.3 + 0.1) / 3) < 1e-12);
  assert.ok(Math.abs(result.metrics.meanSignedError - (-0.1)) < 1e-12);
  assert.ok(Math.abs(result.metrics.intervalCoverage - (2 / 3)) < 1e-12);
  assert.ok(Math.abs(result.metrics.meanIntervalWidth - 0.4) < 1e-12);
});
check("continuous forecasts require a valid interval", () => {
  const p = prediction("invalid-interval", { outcomeType: "CONTINUOUS", lower: 0.8, estimate: 0.5, upper: 0.9 });
  const local = makeLedger();
  assert.equal(local.recordPrediction(p, predictionReceipt(p)).reason, "INVALID_CONTINUOUS_INTERVAL");
});
check("binary forecasts cannot smuggle an interval", () => {
  const p = prediction("binary-interval", { lower: 0.2, upper: 0.8 });
  assert.equal(makeLedger().recordPrediction(p, predictionReceipt(p)).reason, "BINARY_FORECAST_MUST_NOT_DECLARE_INTERVAL");
});

// Exact cohort isolation: no global averaging across contexts, dimensions or horizons.
const cohortLedger = makeLedger();
for (let index = 0; index < 5; index += 1) {
  const a = prediction(`cohort-a-${index}`, { estimate: 0.9 });
  recordPair(cohortLedger, a, 1, { cohortId: "context.alpha" });
  const b = prediction(`cohort-b-${index}`, { estimate: 0.1 });
  recordPair(cohortLedger, b, 0, { cohortId: "context.beta" });
}
check("cohort metrics remain isolated despite opposing neighboring cohort", () => {
  const a = cohortLedger.summarize({ cohortId: "context.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY", minimumSampleSize: 5 });
  const b = cohortLedger.summarize({ cohortId: "context.beta", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY", minimumSampleSize: 5 });
  assert.equal(a.sampleCount, 5);
  assert.equal(b.sampleCount, 5);
  assert.ok(Math.abs(a.metrics.brierScore - 0.01) < 1e-12);
  assert.ok(Math.abs(b.metrics.brierScore - 0.01) < 1e-12);
  assert.equal(a.metrics.meanPredicted, 0.9);
  assert.equal(b.metrics.meanPredicted, 0.1);
});
check("summary refuses to omit cohort identity", () => {
  assert.equal(cohortLedger.summarize({ dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY" }).status, "INVALID_QUERY");
});
check("summary refuses invalid horizon and sample floor", () => {
  assert.equal(cohortLedger.summarize({ cohortId: "context.alpha", dimension: "task.progress", horizonMs: 0, outcomeType: "BINARY" }).status, "INVALID_QUERY");
  assert.equal(cohortLedger.summarize({ cohortId: "context.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY", minimumSampleSize: 0 }).status, "INVALID_QUERY");
});

// Hostile shapes, untrusted fields, idempotency, and capacity backpressure.
check("accessor properties are rejected without executing getters", () => {
  let getterCalls = 0;
  const p = prediction("getter-prediction");
  Object.defineProperty(p, "estimate", { enumerable: true, get() { getterCalls += 1; return 0.9; } });
  assert.equal(makeLedger().recordPrediction(p, predictionReceipt({ id: p.id, issuedAt: p.issuedAt })).reason, "INVALID_PREDICTION_SCHEMA");
  assert.equal(getterCalls, 0);
});
check("unexpected outcome fields are rejected", () => {
  const p = prediction("extra-field");
  const local = makeLedger();
  local.recordPrediction(p, predictionReceipt(p));
  const o = { ...outcome(p), candidateClaimedVerified: true };
  assert.equal(local.recordOutcome(o, outcomeReceipt(o)).reason, "INVALID_OUTCOME_SCHEMA");
});
check("throwing proxy traps fail closed", () => {
  const hostile = new Proxy({}, { getPrototypeOf() { throw new Error("hostile proxy trap"); } });
  assert.equal(makeLedger().recordPrediction(hostile, {}).reason, "INVALID_PREDICTION_SCHEMA");
});
check("prediction capacity is not silently evicted", () => {
  const local = makeLedger({ maxPredictions: 1 });
  const first = prediction("capacity-first");
  const second = prediction("capacity-second");
  assert.equal(local.recordPrediction(first, predictionReceipt(first)).status, "RECORDED");
  assert.equal(local.recordPrediction(second, predictionReceipt(second)).reason, "PREDICTION_CAPACITY_REACHED");
  assert.equal(local.getMetrics().predictionCount, 1);
});
check("outcome capacity is not silently evicted", () => {
  const local = makeLedger({ maxOutcomes: 1 });
  const first = prediction("outcome-capacity-first");
  const second = prediction("outcome-capacity-second");
  local.recordPrediction(first, predictionReceipt(first));
  local.recordPrediction(second, predictionReceipt(second));
  const firstOutcome = outcome(first);
  const secondOutcome = outcome(second);
  assert.equal(local.recordOutcome(firstOutcome, outcomeReceipt(firstOutcome)).status, "RECORDED");
  assert.equal(local.recordOutcome(secondOutcome, outcomeReceipt(secondOutcome)).reason, "OUTCOME_CAPACITY_REACHED");
  assert.equal(local.getMetrics().outcomeCount, 1);
});
check("snapshot is immutable and detached", () => {
  const snapshot = binaryLedger.getSnapshot();
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.predictions), true);
  assert.equal(Object.isFrozen(snapshot.predictions[0]), true);
  assert.throws(() => snapshot.predictions.push({}), TypeError);
});

// Deterministic generated cohort stress test and ordering invariance.
function makePrng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}
const generated = [];
const random = makePrng(0x0C7A0C7);
const cohorts = ["domain.research", "domain.execution", "domain.recovery", "domain.safety", "domain.maintenance"];
const dimensions = ["task.progress", "risk.exposure", "latency.normalized", "evidence.quality", "resource.cost"];
const horizons = [10_000, 60_000, 3_600_000];
for (let index = 0; index < 500; index += 1) {
  const cohortId = cohorts[index % cohorts.length];
  const dimension = dimensions[Math.floor(index / cohorts.length) % dimensions.length];
  const horizonMs = horizons[Math.floor(index / (cohorts.length * dimensions.length)) % horizons.length];
  const estimate = Math.round(random() * 100) / 100;
  const outcomeValue = random() >= estimate ? 1 : 0;
  const input = prediction(`generated-${String(index).padStart(4, "0")}`, {
    dimension,
    horizonMs,
    estimate,
    issuedAt: BASE_TIME + index * 10_000,
  });
  generated.push({ input, outcomeValue, cohortId });
}
const generatedA = makeLedger();
const generatedB = makeLedger();
for (const item of generated) recordPair(generatedA, item.input, item.outcomeValue, { cohortId: item.cohortId });
for (const item of [...generated].reverse()) recordPair(generatedB, item.input, item.outcomeValue, { cohortId: item.cohortId });
let generatedCohortChecks = 0;
for (const cohortId of cohorts) {
  for (const dimension of dimensions) {
    for (const horizonMs of horizons) {
      const a = generatedA.summarize({ cohortId, dimension, horizonMs, outcomeType: "BINARY", minimumSampleSize: 1 });
      const b = generatedB.summarize({ cohortId, dimension, horizonMs, outcomeType: "BINARY", minimumSampleSize: 1 });
      const expected = generated.filter((item) => item.cohortId === cohortId && item.input.dimension === dimension && item.input.horizonMs === horizonMs).length;
      if (a.predictionCount !== expected || b.predictionCount !== expected || a.sampleCount !== expected || b.sampleCount !== expected) {
        failures.push({ name: `generated cohort count ${cohortId}/${dimension}/${horizonMs}`, message: `expected ${expected}, got ${a.sampleCount}/${b.sampleCount}` });
      }
      if (JSON.stringify(a.metrics) !== JSON.stringify(b.metrics)) {
        failures.push({ name: `generated order invariance ${cohortId}/${dimension}/${horizonMs}`, message: "summary changed with insertion order" });
      }
      generatedCohortChecks += 1;
    }
  }
}
assertions += generatedCohortChecks;

const moduleBytes = await readFile(path.join(ROOT, "src/cognition/ConsequenceLedger.js"));
const benchBytes = await readFile(path.join(ROOT, "experiments/consequence_ledger_logic_bench.mjs"));
const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "dependency-free deterministic logic and adversarial cohort-isolation validation; not production runtime",
  moduleGitBlobSha: gitBlobSha(moduleBytes),
  benchmarkGitBlobSha: gitBlobSha(benchBytes),
  checksPassed: assertions,
  failures: failures.slice(0, 30),
  generatedPredictions: generated.length,
  generatedCohorts: cohorts.length,
  generatedDimensions: dimensions.length,
  generatedHorizonsMs: horizons,
  generatedCohortChecks,
  insertionOrderInvariant: failures.every((failure) => !failure.name.includes("order invariance")),
  brierHandCheck: binaryLedger.summarize({ cohortId: "task.alpha", dimension: "task.progress", horizonMs: 60_000, outcomeType: "BINARY", minimumSampleSize: 5 }).metrics?.brierScore ?? null,
  limitations: [
    "Issuer receipts are structurally checked; cryptographic verification belongs to the trusted caller.",
    "Synthetic outcomes validate ledger mechanics, not real-world forecast skill.",
    "No selector integration or reward feedback is implemented; metrics are diagnostic only.",
    "Calibration is cohort-local and requires sufficient independently observed outcomes.",
  ],
};
const reportPath = path.join(ROOT, "artifacts/consequence-ledger/consequence-ledger-logic-bench.json");
await mkdir(path.dirname(reportPath), { recursive: true });
await writeFile(reportPath, `${JSON.stringify({ ...report, generatedAt: new Date().toISOString(), reportPath }, null, 2)}\n`);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
