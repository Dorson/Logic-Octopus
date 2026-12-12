/**
 * ConsequenceLedger
 *
 * An isolated, append-only audit ledger for predictions and independently
 * verified outcomes. It measures forecast quality by exact context cohort,
 * dimension, outcome type, and horizon. It is not a reward function and must
 * never be fed directly into the action selector as a scalar motivation.
 *
 * Trust boundary: this module validates the shape and issuer of authorization
 * receipts. The caller must authenticate/verify those receipts before passing
 * them here; this module does not perform cryptographic signature checking.
 */

const MAX_HORIZON_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 8192;
const DEFAULT_CAPACITY = 4096;
const DEFAULT_MIN_SAMPLE_SIZE = 20;
const MAX_OBSERVATION_DELAY_MS = 30 * 24 * 60 * 60 * 1000;
const BINARY_BINS = 5;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const OUTCOME_TYPES = Object.freeze(["BINARY", "CONTINUOUS"]);
const PREDICTION_FIELDS = Object.freeze([
  "id", "dimension", "horizonMs", "issuedAt", "outcomeType", "estimate", "lower", "upper",
]);
const OUTCOME_FIELDS = Object.freeze([
  "id", "predictionId", "value", "measuredAt", "evidenceRef",
]);
const PREDICTION_RECEIPT_FIELDS = Object.freeze([
  "receiptId", "issuerId", "verified", "scope", "predictionId", "cohortId", "verifiedAt",
  "observationToleranceMs", "dimension", "horizonMs", "issuedAt", "outcomeType", "estimate", "lower", "upper",
]);
const OUTCOME_RECEIPT_FIELDS = Object.freeze([
  "receiptId", "issuerId", "verified", "scope", "predictionId", "cohortId", "verifiedAt",
  "outcomeId", "value", "measuredAt", "evidenceRef",
]);

const isRecord = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isId = (value) => typeof value === "string" && ID_PATTERN.test(value);
const isUnit = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;
const isHorizon = (value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_HORIZON_MS;

function copyDataFields(value, allowedFields) {
  try {
    if (!isRecord(value)) return null;
    const allowed = new Set(allowedFields);
    const copy = Object.create(null);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string" || !allowed.has(key)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value")) return null;
      // Read the descriptor's data value once. Never use value[key] on caller
      // objects: an accessor could execute arbitrary code during verification.
      Object.defineProperty(copy, key, {
        value: descriptor.value,
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    // Descriptor checks alone do not reject a Proxy: its descriptor trap can
    // lie as well. Structured cloning rejects Proxies without invoking their
    // get trap. The descriptor scan above has already rejected accessors, so
    // cloning an ordinary data object cannot run caller code.
    structuredClone(value);
    return copy;
  } catch {
    // Hostile Proxy traps and exotic reflective objects are invalid input.
    return null;
  }
}

function immutableCopy(value) {
  return Object.freeze({ ...value });
}

function sameRecord(a, b) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function normalizeIssuerList(value, name) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 32) {
    throw new TypeError(`${name} must be a non-empty array with at most 32 issuer IDs`);
  }
  const issuers = [...new Set(value)];
  if (issuers.length !== value.length || issuers.some((issuer) => !isId(issuer))) {
    throw new TypeError(`${name} contains an invalid or duplicate issuer ID`);
  }
  return Object.freeze(issuers);
}

function validateCapacity(value, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_ENTRIES) {
    throw new RangeError(`${name} must be an integer between 1 and ${MAX_ENTRIES}`);
  }
  return value;
}

function validateReceipt(
  receipt,
  allowedFields,
  trustedIssuers,
  scope,
  boundPredictionId = null,
  boundOutcomeId = null,
) {
  const data = copyDataFields(receipt, allowedFields);
  if (!data) return null;
  if (
    !isId(data.receiptId) || !isId(data.issuerId) ||
    data.verified !== true || data.scope !== scope ||
    !isId(data.predictionId) || !isId(data.cohortId) ||
    !isTime(data.verifiedAt) || !trustedIssuers.has(data.issuerId) ||
    (boundPredictionId !== null && data.predictionId !== boundPredictionId) ||
    (boundOutcomeId !== null && data.outcomeId !== boundOutcomeId) ||
    (scope === "PREDICTION_WRITE" &&
      (!Number.isSafeInteger(data.observationToleranceMs) ||
       data.observationToleranceMs < 0 || data.observationToleranceMs > MAX_OBSERVATION_DELAY_MS))
  ) return null;
  return {
    receiptId: data.receiptId,
    issuerId: data.issuerId,
    predictionId: data.predictionId,
    cohortId: data.cohortId,
    verifiedAt: data.verifiedAt,
    outcomeId: scope === "OUTCOME_WRITE" ? data.outcomeId : null,
    observationToleranceMs: scope === "PREDICTION_WRITE" ? data.observationToleranceMs : null,
    payload: data,
  };
}

function cohortMatches(prediction, query) {
  return prediction.cohortId === query.cohortId &&
    prediction.dimension === query.dimension &&
    prediction.horizonMs === query.horizonMs &&
    prediction.outcomeType === query.outcomeType;
}

/**
 * Append-only, bounded forecast/outcome audit ledger.
 *
 * The ledger refuses silent eviction when capacity is reached. Callers must
 * export/archive the audit stream through a separate authorized process and
 * create a fresh ledger instance rather than deleting history in place.
 */
class ConsequenceLedger {
  #trustedPredictionIssuers;
  #trustedOutcomeIssuers;
  #maxPredictions;
  #maxOutcomes;
  #predictions;
  #predictionReceiptIds;
  #outcomesByPrediction;
  #outcomeIds;
  #outcomeReceiptIds;
  #counters;
  constructor({
    trustedPredictionIssuers,
    trustedOutcomeIssuers,
    maxPredictions = DEFAULT_CAPACITY,
    maxOutcomes = DEFAULT_CAPACITY,
  } = {}) {
    this.#trustedPredictionIssuers = new Set(
      normalizeIssuerList(trustedPredictionIssuers, "trustedPredictionIssuers"),
    );
    this.#trustedOutcomeIssuers = new Set(
      normalizeIssuerList(trustedOutcomeIssuers, "trustedOutcomeIssuers"),
    );
    this.#maxPredictions = validateCapacity(maxPredictions, "maxPredictions");
    this.#maxOutcomes = validateCapacity(maxOutcomes, "maxOutcomes");
    this.#predictions = new Map();
    this.#predictionReceiptIds = new Map();
    this.#outcomesByPrediction = new Map();
    this.#outcomeIds = new Map();
    this.#outcomeReceiptIds = new Map();
    this.#counters = {
      predictionAttempts: 0,
      predictionsRecorded: 0,
      predictionDuplicates: 0,
      predictionRejections: 0,
      outcomeAttempts: 0,
      outcomesRecorded: 0,
      outcomeDuplicates: 0,
      outcomeRejections: 0,
    };
  }

  recordPrediction(input, receipt) {
    this.#counters.predictionAttempts += 1;
    input = copyDataFields(input, PREDICTION_FIELDS);
    if (!input) return this.#rejectPrediction("INVALID_PREDICTION_SCHEMA");
    if (!isId(input.id) || !isId(input.dimension) || !isHorizon(input.horizonMs) ||
        !isTime(input.issuedAt) || !OUTCOME_TYPES.includes(input.outcomeType) || !isUnit(input.estimate)) {
      return this.#rejectPrediction("INVALID_PREDICTION_VALUES");
    }

    const authorization = validateReceipt(
      receipt,
      PREDICTION_RECEIPT_FIELDS,
      this.#trustedPredictionIssuers,
      "PREDICTION_WRITE",
      input.id,
    );
    const signedPrediction = authorization?.payload;
    const receiptMatchesPrediction = authorization &&
      signedPrediction.dimension === input.dimension &&
      signedPrediction.horizonMs === input.horizonMs &&
      signedPrediction.issuedAt === input.issuedAt &&
      signedPrediction.outcomeType === input.outcomeType &&
      signedPrediction.estimate === input.estimate &&
      Object.hasOwn(signedPrediction, "lower") === Object.hasOwn(input, "lower") &&
      Object.hasOwn(signedPrediction, "upper") === Object.hasOwn(input, "upper") &&
      (!Object.hasOwn(input, "lower") || signedPrediction.lower === input.lower) &&
      (!Object.hasOwn(input, "upper") || signedPrediction.upper === input.upper);
    if (!authorization || authorization.verifiedAt < input.issuedAt || !receiptMatchesPrediction) {
      return this.#rejectPrediction("UNTRUSTED_PREDICTION_RECEIPT");
    }

    let lower = null;
    let upper = null;
    if (input.outcomeType === "BINARY") {
      if (Object.hasOwn(input, "lower") || Object.hasOwn(input, "upper")) {
        return this.#rejectPrediction("BINARY_FORECAST_MUST_NOT_DECLARE_INTERVAL");
      }
    } else {
      if (!isUnit(input.lower) || !isUnit(input.upper) ||
          input.lower > input.estimate || input.estimate > input.upper) {
        return this.#rejectPrediction("INVALID_CONTINUOUS_INTERVAL");
      }
      lower = input.lower;
      upper = input.upper;
    }

    const targetAt = input.issuedAt + input.horizonMs;
    const latestObservationAt = targetAt + authorization.observationToleranceMs;
    if (!Number.isSafeInteger(targetAt) || !Number.isSafeInteger(latestObservationAt)) {
      return this.#rejectPrediction("INVALID_TARGET_TIME");
    }

    const record = immutableCopy({
      id: input.id,
      cohortId: authorization.cohortId,
      dimension: input.dimension,
      horizonMs: input.horizonMs,
      outcomeType: input.outcomeType,
      issuedAt: input.issuedAt,
      targetAt,
      latestObservationAt,
      observationToleranceMs: authorization.observationToleranceMs,
      estimate: input.estimate,
      lower,
      upper,
      receiptId: authorization.receiptId,
      issuerId: authorization.issuerId,
    });

    const existing = this.#predictions.get(record.id);
    if (existing) {
      if (sameRecord(existing, record)) {
        this.#counters.predictionDuplicates += 1;
        return { status: "DUPLICATE", predictionId: record.id };
      }
      return this.#rejectPrediction("PREDICTION_ID_COLLISION");
    }
    if (this.#predictionReceiptIds.has(record.receiptId) || this.#outcomeReceiptIds.has(record.receiptId)) {
      return this.#rejectPrediction("PREDICTION_RECEIPT_REPLAY");
    }
    if (this.#predictions.size >= this.#maxPredictions) return this.#rejectPrediction("PREDICTION_CAPACITY_REACHED");

    this.#predictions.set(record.id, record);
    this.#predictionReceiptIds.set(record.receiptId, record.id);
    this.#counters.predictionsRecorded += 1;
    return { status: "RECORDED", predictionId: record.id, targetAt };
  }

  recordOutcome(input, receipt) {
    this.#counters.outcomeAttempts += 1;
    input = copyDataFields(input, OUTCOME_FIELDS);
    if (!input) return this.#rejectOutcome("INVALID_OUTCOME_SCHEMA");
    if (!isId(input.id) || !isId(input.predictionId) || !isUnit(input.value) ||
        !isTime(input.measuredAt) || !isId(input.evidenceRef)) {
      return this.#rejectOutcome("INVALID_OUTCOME_VALUES");
    }

    const prediction = this.#predictions.get(input.predictionId);
    if (!prediction) return this.#rejectOutcome("UNKNOWN_PREDICTION");
    const authorization = validateReceipt(
      receipt,
      OUTCOME_RECEIPT_FIELDS,
      this.#trustedOutcomeIssuers,
      "OUTCOME_WRITE",
      input.predictionId,
      input.id,
    );
    const signedOutcome = authorization?.payload;
    const receiptMatchesOutcome = authorization &&
      signedOutcome.value === input.value &&
      signedOutcome.measuredAt === input.measuredAt &&
      signedOutcome.evidenceRef === input.evidenceRef;
    if (!authorization || authorization.cohortId !== prediction.cohortId ||
        authorization.verifiedAt < input.measuredAt || !receiptMatchesOutcome) {
      return this.#rejectOutcome("UNTRUSTED_OUTCOME_RECEIPT");
    }
    if (input.measuredAt < prediction.targetAt) return this.#rejectOutcome("HORIZON_NOT_MATURED");
    if (input.measuredAt > prediction.latestObservationAt) {
      return this.#rejectOutcome("OUTCOME_OBSERVATION_WINDOW_EXPIRED");
    }
    if (prediction.outcomeType === "BINARY" && input.value !== 0 && input.value !== 1) {
      return this.#rejectOutcome("BINARY_OUTCOME_MUST_BE_ZERO_OR_ONE");
    }

    const record = immutableCopy({
      id: input.id,
      predictionId: input.predictionId,
      cohortId: prediction.cohortId,
      value: input.value,
      measuredAt: input.measuredAt,
      verifiedAt: authorization.verifiedAt,
      evidenceRef: input.evidenceRef,
      receiptId: authorization.receiptId,
      issuerId: authorization.issuerId,
    });

    const priorEvent = this.#outcomeIds.get(record.id);
    if (priorEvent) {
      if (sameRecord(priorEvent, record)) {
        this.#counters.outcomeDuplicates += 1;
        return { status: "DUPLICATE", predictionId: record.predictionId, outcomeId: record.id };
      }
      return this.#rejectOutcome("OUTCOME_ID_COLLISION");
    }
    if (this.#outcomeReceiptIds.has(record.receiptId) || this.#predictionReceiptIds.has(record.receiptId)) {
      return this.#rejectOutcome("OUTCOME_RECEIPT_REPLAY");
    }
    if (this.#outcomesByPrediction.has(record.predictionId)) {
      return this.#rejectOutcome("PREDICTION_ALREADY_HAS_OUTCOME");
    }
    if (this.#outcomeIds.size >= this.#maxOutcomes) return this.#rejectOutcome("OUTCOME_CAPACITY_REACHED");

    this.#outcomeIds.set(record.id, record);
    this.#outcomesByPrediction.set(record.predictionId, record);
    this.#outcomeReceiptIds.set(record.receiptId, record.id);
    this.#counters.outcomesRecorded += 1;
    return { status: "RECORDED", predictionId: record.predictionId, outcomeId: record.id };
  }

  summarize(query = {}) {
    const allowed = ["cohortId", "dimension", "horizonMs", "outcomeType", "minimumSampleSize"];
    query = copyDataFields(query, allowed);
    if (!query || !isId(query.cohortId) || !isId(query.dimension) ||
        !isHorizon(query.horizonMs) || !OUTCOME_TYPES.includes(query.outcomeType)) {
      return { status: "INVALID_QUERY", metrics: null };
    }
    const minimumSampleSize = query.minimumSampleSize ?? DEFAULT_MIN_SAMPLE_SIZE;
    if (!Number.isSafeInteger(minimumSampleSize) || minimumSampleSize < 1 || minimumSampleSize > 1000) {
      return { status: "INVALID_QUERY", metrics: null };
    }

    const predictions = [...this.#predictions.values()].filter((item) => cohortMatches(item, query));
    const samples = predictions
      .map((prediction) => ({ prediction, outcome: this.#outcomesByPrediction.get(prediction.id) }))
      .filter((pair) => pair.outcome)
      .sort((a, b) => a.outcome.measuredAt - b.outcome.measuredAt || a.prediction.id.localeCompare(b.prediction.id));

    const base = {
      cohortId: query.cohortId,
      dimension: query.dimension,
      horizonMs: query.horizonMs,
      outcomeType: query.outcomeType,
      predictionCount: predictions.length,
      sampleCount: samples.length,
      pendingCount: predictions.length - samples.length,
      minimumSampleSize,
    };
    if (samples.length < minimumSampleSize) {
      return { ...base, status: "INSUFFICIENT_SAMPLE", metrics: null };
    }

    const errors = samples.map(({ prediction, outcome }) => prediction.estimate - outcome.value);
    const meanSignedError = mean(errors);
    const meanAbsoluteError = mean(errors.map(Math.abs));
    const meanSquaredError = mean(errors.map((error) => error * error));
    const metrics = {
      meanPredicted: mean(samples.map(({ prediction }) => prediction.estimate)),
      meanObserved: mean(samples.map(({ outcome }) => outcome.value)),
      meanSignedError,
      meanAbsoluteError,
      meanSquaredError,
    };

    if (query.outcomeType === "BINARY") {
      const bins = Array.from({ length: BINARY_BINS }, (_, index) => ({
        lowerBound: index / BINARY_BINS,
        upperBound: (index + 1) / BINARY_BINS,
        count: 0,
        meanForecast: null,
        observedRate: null,
        absoluteGap: null,
      }));
      for (const { prediction, outcome } of samples) {
        const index = Math.min(BINARY_BINS - 1, Math.floor(prediction.estimate * BINARY_BINS));
        bins[index].count += 1;
        bins[index]._forecastTotal = (bins[index]._forecastTotal || 0) + prediction.estimate;
        bins[index]._outcomeTotal = (bins[index]._outcomeTotal || 0) + outcome.value;
      }
      let calibrationError = 0;
      for (const bin of bins) {
        if (bin.count > 0) {
          bin.meanForecast = bin._forecastTotal / bin.count;
          bin.observedRate = bin._outcomeTotal / bin.count;
          bin.absoluteGap = Math.abs(bin.meanForecast - bin.observedRate);
          calibrationError += bin.count / samples.length * bin.absoluteGap;
        }
        delete bin._forecastTotal;
        delete bin._outcomeTotal;
        Object.freeze(bin);
      }
      const clippedProbabilities = samples.map(({ prediction }) =>
        Math.min(1 - Number.EPSILON, Math.max(Number.MIN_VALUE, prediction.estimate)));
      metrics.brierScore = meanSquaredError;
      metrics.logLoss = mean(samples.map(({ outcome }, index) => {
        const probability = clippedProbabilities[index];
        return -(outcome.value * Math.log(probability) + (1 - outcome.value) * Math.log1p(-probability));
      }));
      metrics.expectedCalibrationError = calibrationError;
      metrics.calibrationBins = Object.freeze(bins);
    } else {
      const covered = samples.map(({ prediction, outcome }) =>
        outcome.value >= prediction.lower && outcome.value <= prediction.upper ? 1 : 0);
      metrics.intervalCoverage = mean(covered);
      metrics.meanIntervalWidth = mean(samples.map(({ prediction }) => prediction.upper - prediction.lower));
      metrics.intervalMissRate = 1 - metrics.intervalCoverage;
    }

    return { ...base, status: "READY", metrics: Object.freeze(metrics) };
  }

  getPrediction(predictionId) {
    const record = this.#predictions.get(predictionId);
    return record ? immutableCopy(record) : null;
  }

  getSnapshot() {
    return Object.freeze({
      predictions: Object.freeze([...this.#predictions.values()].sort((a, b) => a.id.localeCompare(b.id)).map(immutableCopy)),
      outcomes: Object.freeze([...this.#outcomeIds.values()].sort((a, b) => a.id.localeCompare(b.id)).map(immutableCopy)),
    });
  }

  getMetrics() {
    return Object.freeze({
      ...this.#counters,
      predictionCount: this.#predictions.size,
      predictionReceiptCount: this.#predictionReceiptIds.size,
      outcomeCount: this.#outcomeIds.size,
      outcomeReceiptCount: this.#outcomeReceiptIds.size,
      pendingCount: this.#predictions.size - this.#outcomeIds.size,
      maxPredictions: this.#maxPredictions,
      maxOutcomes: this.#maxOutcomes,
    });
  }

  #rejectPrediction(reason) {
    this.#counters.predictionRejections += 1;
    return { status: "REJECTED", reason };
  }

  #rejectOutcome(reason) {
    this.#counters.outcomeRejections += 1;
    return { status: "REJECTED", reason };
  }
}

function mean(values) {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

export {
  ConsequenceLedger,
  MAX_HORIZON_MS as CONSEQUENCE_LEDGER_MAX_HORIZON_MS,
  MAX_OBSERVATION_DELAY_MS as CONSEQUENCE_LEDGER_MAX_OBSERVATION_DELAY_MS,
  DEFAULT_MIN_SAMPLE_SIZE as CONSEQUENCE_LEDGER_DEFAULT_MIN_SAMPLE_SIZE,
};
