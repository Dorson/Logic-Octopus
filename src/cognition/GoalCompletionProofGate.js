/**
 * GoalCompletionProofGate
 *
 * Pure, bounded gate for determining whether every registered goal
 * postcondition has fresh, authorized independent evidence.
 *
 * It never completes a goal, rewards nodes, changes drives, changes fitness,
 * changes coherence, or issues factual truth receipts. The caller must
 * authenticate these receipts cryptographically before they reach this module.
 */

const MAX_GOALS = 256;
const MAX_CONDITIONS_PER_GOAL = 32;
const MAX_PROOFS = 16_384;
const MAX_VERIFIERS_PER_CONDITION = 16;
const MAX_DESCRIPTION_CHARS = 512;
const MAX_QUORUM = 8;
const MAX_PROOF_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_COPY_DEPTH = 8;
const MAX_COPY_NODES = 1_024;
const MAX_COPY_ARRAY_LENGTH = 64;
const MAX_COPY_OBJECT_KEYS = 16;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const VERDICTS = Object.freeze(["SATISFIED", "CONTRADICTED"]);
const GOAL_STATUSES = Object.freeze([
  "UNKNOWN", "PENDING", "PARTIALLY_VERIFIED", "VERIFIED",
  "CONTRADICTED", "CONFLICTED", "STALE",
]);
const SPEC_FIELDS = Object.freeze(["goalId", "revision", "registeredAt", "conditions"]);
const CONDITION_FIELDS = Object.freeze([
  "conditionId", "description", "kind", "verifierIds", "minimumVerifierCount", "maxAgeMs",
]);
const SPEC_RECEIPT_FIELDS = Object.freeze([
  "receiptId", "issuerId", "verified", "scope", "goalId", "revision",
  "registeredAt", "conditions", "verifiedAt",
]);
const PROOF_FIELDS = Object.freeze([
  "proofId", "goalId", "goalRevision", "conditionId", "verdict", "observedAt", "evidenceRef",
]);
const PROOF_RECEIPT_FIELDS = Object.freeze([
  "receiptId", "issuerId", "verified", "scope", "proofId", "goalId",
  "goalRevision", "conditionId", "verdict", "observedAt", "evidenceRef", "verifiedAt",
]);

const isRecord = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
const isId = (value) => typeof value === "string" && ID_PATTERN.test(value);
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;
const isRevision = (value) => Number.isSafeInteger(value) && value >= 1;
const isDuration = (value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_PROOF_AGE_MS;

function copyData(value, allowedFields = null, budget = { nodes: 0 }, depth = 0) {
  try {
    // Bound recursive copying before inspecting nested values. Only descriptor
    // values are read, so ordinary accessor properties are rejected without
    // executing their getter.
    if (depth > MAX_COPY_DEPTH || (budget.nodes += 1) > MAX_COPY_NODES) return null;
    if (value === null || typeof value === "string" || typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "object") return null;

    if (Array.isArray(value)) {
      // Inspect length first so an oversized array is rejected before walking
      // its entries or allocating a copied array.
      const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
      const arrayLength = lengthDescriptor?.value;
      if (!Number.isSafeInteger(arrayLength) || arrayLength < 0 ||
          arrayLength > MAX_COPY_ARRAY_LENGTH) return null;

      const ownKeys = Reflect.ownKeys(value);
      if (ownKeys.length !== arrayLength + 1) return null;
      for (const key of ownKeys) {
        if (key === "length") continue;
        const index = Number(key);
        if (typeof key !== "string" || !Number.isSafeInteger(index) ||
            index < 0 || String(index) !== key || index >= arrayLength) return null;
      }

      const output = new Array(arrayLength);
      for (let index = 0; index < arrayLength; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return null;
        const child = copyData(descriptor.value, null, budget, depth + 1);
        if (child === null && descriptor.value !== null) return null;
        output[index] = child;
      }
      return output;
    }

    if (!isRecord(value)) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.length > MAX_COPY_OBJECT_KEYS) return null;
    const output = Object.create(null);
    for (const key of keys) {
      if (typeof key !== "string" || (allowedFields && !allowedFields.includes(key))) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value") || !descriptor.enumerable) return null;
      const child = copyData(descriptor.value, null, budget, depth + 1);
      if (child === null && descriptor.value !== null) return null;
      Object.defineProperty(output, key, {
        value: child, enumerable: true, writable: false, configurable: false,
      });
    }
    return output;
  } catch {
    return null;
  }
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function sameRecord(a, b) {
  return stableStringify(a) === stableStringify(b);
}

function normalizeVerifierIds(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_VERIFIERS_PER_CONDITION) return null;
  const ids = [...new Set(value)];
  if (ids.length !== value.length || ids.some((id) => !isId(id))) return null;
  return ids.sort();
}

function normalizeConditions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CONDITIONS_PER_GOAL) return null;
  const conditions = [];
  const ids = new Set();
  for (const raw of value) {
    const condition = copyData(raw, CONDITION_FIELDS);
    if (!condition ||
        !isId(condition.conditionId) ||
        typeof condition.description !== "string" || condition.description.trim().length < 3 ||
        condition.description.length > MAX_DESCRIPTION_CHARS ||
        !isId(condition.kind) ||
        !isDuration(condition.maxAgeMs)) return null;
    const verifierIds = normalizeVerifierIds(condition.verifierIds);
    const minimumVerifierCount = condition.minimumVerifierCount ?? 1;
    if (!verifierIds || !Number.isSafeInteger(minimumVerifierCount) ||
        minimumVerifierCount < 1 || minimumVerifierCount > verifierIds.length ||
        minimumVerifierCount > MAX_QUORUM || ids.has(condition.conditionId)) return null;
    ids.add(condition.conditionId);
    conditions.push(deepFreeze({
      conditionId: condition.conditionId,
      description: condition.description.trim(),
      kind: condition.kind,
      verifierIds: Object.freeze(verifierIds),
      minimumVerifierCount,
      maxAgeMs: condition.maxAgeMs,
    }));
  }
  return Object.freeze(conditions);
}

function receiptForSpec(receipt, issuers, spec, now) {
  const data = copyData(receipt, SPEC_RECEIPT_FIELDS);
  if (!data || !isId(data.receiptId) || !isId(data.issuerId) ||
      !issuers.has(data.issuerId) || data.verified !== true ||
      data.scope !== "GOAL_SPEC_WRITE" || data.goalId !== spec.goalId ||
      data.revision !== spec.revision || data.registeredAt !== spec.registeredAt ||
      !isTime(data.verifiedAt) || data.verifiedAt < spec.registeredAt ||
      data.verifiedAt > now || !sameRecord(data.conditions, spec.conditions)) return null;
  return data;
}

function receiptForProof(receipt, issuers, proof, now) {
  const data = copyData(receipt, PROOF_RECEIPT_FIELDS);
  if (!data || !isId(data.receiptId) || !isId(data.issuerId) ||
      !issuers.has(data.issuerId) || data.verified !== true ||
      data.scope !== "GOAL_POSTCONDITION" || data.proofId !== proof.proofId ||
      data.goalId !== proof.goalId || data.goalRevision !== proof.goalRevision ||
      data.conditionId !== proof.conditionId || data.verdict !== proof.verdict ||
      data.observedAt !== proof.observedAt || data.evidenceRef !== proof.evidenceRef ||
      !isTime(data.verifiedAt) || data.verifiedAt < proof.observedAt ||
      data.verifiedAt > now) return null;
  return data;
}

class GoalCompletionProofGate {
  #trustedSpecIssuers;
  #trustedProofIssuers;
  #maxGoals;
  #maxProofs;
  #goals;
  #proofIds;
  #receiptIds;
  #proofCount;

  constructor({
    trustedSpecIssuers,
    trustedProofIssuers,
    maxGoals = MAX_GOALS,
    maxProofs = MAX_PROOFS,
  } = {}) {
    const specs = normalizeVerifierIds(trustedSpecIssuers);
    const proofs = normalizeVerifierIds(trustedProofIssuers);
    if (!specs) throw new TypeError("trustedSpecIssuers must be a non-empty allowlist");
    if (!proofs) throw new TypeError("trustedProofIssuers must be a non-empty allowlist");
    if (specs.some((issuerId) => proofs.includes(issuerId))) {
      throw new TypeError("trustedSpecIssuers and trustedProofIssuers must be disjoint");
    }
    if (!Number.isSafeInteger(maxGoals) || maxGoals < 1 || maxGoals > MAX_GOALS) throw new RangeError("maxGoals out of range");
    if (!Number.isSafeInteger(maxProofs) || maxProofs < 1 || maxProofs > MAX_PROOFS) throw new RangeError("maxProofs out of range");
    this.#trustedSpecIssuers = new Set(specs);
    this.#trustedProofIssuers = new Set(proofs);
    this.#maxGoals = maxGoals;
    this.#maxProofs = maxProofs;
    this.#goals = new Map();
    this.#proofIds = new Map();
    this.#receiptIds = new Map();
    this.#proofCount = 0;
  }

  registerGoal(input, receipt, now = Date.now()) {
    if (!isTime(now)) return { status: "REJECTED", reason: "INVALID_EVALUATION_TIME" };
    const spec = copyData(input, SPEC_FIELDS);
    if (!spec || !isId(spec.goalId) || !isRevision(spec.revision) ||
        !isTime(spec.registeredAt) || spec.registeredAt > now) {
      return { status: "REJECTED", reason: "INVALID_GOAL_SPEC" };
    }
    const conditions = normalizeConditions(spec.conditions);
    if (!conditions) return { status: "REJECTED", reason: "INVALID_REQUIRED_CONDITIONS" };
    if (conditions.some((condition) =>
      condition.verifierIds.some((issuerId) => !this.#trustedProofIssuers.has(issuerId)))) {
      return { status: "REJECTED", reason: "UNTRUSTED_CONDITION_VERIFIER" };
    }
    const normalizedSpec = { ...spec, conditions };
    const authorization = receiptForSpec(receipt, this.#trustedSpecIssuers, normalizedSpec, now);
    if (!authorization) return { status: "REJECTED", reason: "UNTRUSTED_GOAL_SPEC_RECEIPT" };

    const existing = this.#goals.get(spec.goalId);
    const record = deepFreeze({
      goalId: normalizedSpec.goalId,
      revision: normalizedSpec.revision,
      registeredAt: normalizedSpec.registeredAt,
      conditions,
      registrationReceiptId: authorization.receiptId,
      registeredBy: authorization.issuerId,
    });
    if (existing) {
      if (sameRecord(existing.record, record)) return { status: "DUPLICATE", goalId: spec.goalId };
      return { status: "REJECTED", reason: "GOAL_ALREADY_REGISTERED" };
    }
    if (this.#receiptIds.has(authorization.receiptId)) return { status: "REJECTED", reason: "RECEIPT_REPLAY" };
    if (this.#goals.size >= this.#maxGoals) return { status: "REJECTED", reason: "GOAL_CAPACITY_REACHED" };
    this.#goals.set(spec.goalId, {
      record,
      proofsByCondition: new Map(conditions.map((condition) => [condition.conditionId, []])),
    });
    this.#receiptIds.set(authorization.receiptId, { scope: "GOAL_SPEC_WRITE", goalId: spec.goalId });
    return { status: "RECORDED", goalId: spec.goalId, revision: spec.revision };
  }

  recordProof(input, receipt, now = Date.now()) {
    if (!isTime(now)) return { status: "REJECTED", reason: "INVALID_EVALUATION_TIME" };
    const proof = copyData(input, PROOF_FIELDS);
    if (!proof || !isId(proof.proofId) || !isId(proof.goalId) ||
        !isRevision(proof.goalRevision) || !isId(proof.conditionId) ||
        !VERDICTS.includes(proof.verdict) || !isTime(proof.observedAt) ||
        !isId(proof.evidenceRef) || proof.observedAt > now) {
      return { status: "REJECTED", reason: "INVALID_PROOF" };
    }
    const goal = this.#goals.get(proof.goalId);
    if (!goal) return { status: "REJECTED", reason: "UNKNOWN_GOAL" };
    if (goal.record.revision !== proof.goalRevision) return { status: "REJECTED", reason: "GOAL_REVISION_MISMATCH" };
    if (proof.observedAt < goal.record.registeredAt) return { status: "REJECTED", reason: "PROOF_PREDATES_GOAL_SPEC" };
    const condition = goal.record.conditions.find((item) => item.conditionId === proof.conditionId);
    if (!condition) return { status: "REJECTED", reason: "UNKNOWN_CONDITION" };
    const authorization = receiptForProof(receipt, this.#trustedProofIssuers, proof, now);
    if (!authorization || !condition.verifierIds.includes(authorization.issuerId)) {
      return { status: "REJECTED", reason: "UNTRUSTED_PROOF_RECEIPT" };
    }

    const existing = this.#proofIds.get(proof.proofId);
    const event = deepFreeze({
      proofId: proof.proofId,
      goalId: proof.goalId,
      goalRevision: proof.goalRevision,
      conditionId: proof.conditionId,
      verdict: proof.verdict,
      observedAt: proof.observedAt,
      evidenceRef: proof.evidenceRef,
      receiptId: authorization.receiptId,
      issuerId: authorization.issuerId,
      verifiedAt: authorization.verifiedAt,
    });
    if (existing) {
      if (sameRecord(existing, event)) return { status: "DUPLICATE", proofId: proof.proofId };
      return { status: "REJECTED", reason: "PROOF_ID_COLLISION" };
    }
    const reusedReceipt = this.#receiptIds.get(authorization.receiptId);
    if (reusedReceipt) return { status: "REJECTED", reason: "RECEIPT_REPLAY" };
    if (this.#proofCount >= this.#maxProofs) return { status: "REJECTED", reason: "PROOF_CAPACITY_REACHED" };

    const events = goal.proofsByCondition.get(proof.conditionId);
    const latestObservedAt = events.length ? events[events.length - 1].observedAt : -1;
    if (proof.observedAt < latestObservedAt) return { status: "REJECTED", reason: "OUT_OF_ORDER_OBSERVATION" };
    if (events.some((prior) => prior.observedAt === proof.observedAt && prior.issuerId === authorization.issuerId)) {
      return { status: "REJECTED", reason: "VERIFIER_ALREADY_REPORTED_AT_OBSERVATION" };
    }

    events.push(event);
    this.#proofIds.set(event.proofId, event);
    this.#receiptIds.set(event.receiptId, { scope: "GOAL_POSTCONDITION", proofId: event.proofId });
    this.#proofCount += 1;
    return {
      status: "RECORDED",
      proofId: event.proofId,
      goalStatus: this.getGoalStatus(proof.goalId, now).status,
    };
  }

  getGoalStatus(goalId, now = Date.now()) {
    if (!isId(goalId) || !isTime(now)) return { status: "INVALID_QUERY", completionAllowed: false };
    const goal = this.#goals.get(goalId);
    if (!goal) return { status: "UNKNOWN", completionAllowed: false, goalId };
    const conditionStatuses = goal.record.conditions.map((condition) => {
      const events = goal.proofsByCondition.get(condition.conditionId);
      if (!events.length) return {
        conditionId: condition.conditionId,
        status: "PENDING",
        proofCount: 0,
        verifiedVerifierCount: 0,
      };
      const latestObservedAt = events[events.length - 1].observedAt;
      if (now < latestObservedAt || now - latestObservedAt > condition.maxAgeMs) return {
        conditionId: condition.conditionId,
        status: "STALE",
        proofCount: events.length,
        verifiedVerifierCount: 0,
        latestObservedAt,
      };
      const latestEvents = events.filter((event) => event.observedAt === latestObservedAt);
      const satisfied = new Set(latestEvents.filter((event) => event.verdict === "SATISFIED").map((event) => event.issuerId));
      const contradicted = new Set(latestEvents.filter((event) => event.verdict === "CONTRADICTED").map((event) => event.issuerId));
      if (satisfied.size > 0 && contradicted.size > 0) return {
        conditionId: condition.conditionId,
        status: "CONFLICTED",
        proofCount: events.length,
        verifiedVerifierCount: Math.max(satisfied.size, contradicted.size),
        latestObservedAt,
      };
      const quorum = condition.minimumVerifierCount;
      if (satisfied.size >= quorum) return {
        conditionId: condition.conditionId,
        status: "VERIFIED",
        proofCount: events.length,
        verifiedVerifierCount: satisfied.size,
        latestObservedAt,
      };
      if (contradicted.size >= quorum) return {
        conditionId: condition.conditionId,
        status: "CONTRADICTED",
        proofCount: events.length,
        verifiedVerifierCount: contradicted.size,
        latestObservedAt,
      };
      return {
        conditionId: condition.conditionId,
        status: "PARTIALLY_VERIFIED",
        proofCount: events.length,
        verifiedVerifierCount: Math.max(satisfied.size, contradicted.size),
        latestObservedAt,
      };
    });

    const states = conditionStatuses.map((item) => item.status);
    let status = "PENDING";
    if (states.includes("CONFLICTED")) status = "CONFLICTED";
    else if (states.includes("CONTRADICTED")) status = "CONTRADICTED";
    else if (states.every((item) => item === "VERIFIED")) status = "VERIFIED";
    else if (states.includes("STALE")) status = "STALE";
    else if (states.some((item) => item === "PARTIALLY_VERIFIED" || item === "VERIFIED")) status = "PARTIALLY_VERIFIED";

    return deepFreeze({
      goalId,
      revision: goal.record.revision,
      status,
      completionAllowed: status === "VERIFIED",
      conditionCount: conditionStatuses.length,
      verifiedConditionCount: states.filter((item) => item === "VERIFIED").length,
      conditionStatuses,
    });
  }

  getSnapshot(goalId) {
    const goal = this.#goals.get(goalId);
    if (!goal) return null;
    return deepFreeze({
      goal: goal.record,
      proofs: goal.record.conditions.flatMap((condition) =>
        goal.proofsByCondition.get(condition.conditionId).map((event) => event)),
    });
  }

  getMetrics() {
    return Object.freeze({
      goalCount: this.#goals.size,
      proofCount: this.#proofCount,
      receiptCount: this.#receiptIds.size,
      maxGoals: this.#maxGoals,
      maxProofs: this.#maxProofs,
    });
  }
}

export {
  GoalCompletionProofGate,
  MAX_GOALS as GOAL_PROOF_MAX_GOALS,
  MAX_CONDITIONS_PER_GOAL as GOAL_PROOF_MAX_CONDITIONS,
  MAX_PROOFS as GOAL_PROOF_MAX_PROOFS,
  MAX_PROOF_AGE_MS as GOAL_PROOF_MAX_AGE_MS,
  GOAL_STATUSES as GOAL_PROOF_STATUSES,
};