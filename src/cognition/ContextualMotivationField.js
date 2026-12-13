/**
 * ContextualMotivationField
 *
 * Experimental, pure decision-arbitration prototype. It deliberately does not
 * collapse every motive into a single weighted reward. It first enforces
 * admissibility and operational constraints, then compares eligible actions
 * using context-selected Pareto dimensions.
 *
 * It neither performs actions nor mutates goals, memory, or the thought chain.
 * Keep it isolated until repeatable A/B evidence justifies integration.
 */

const REQUIRED_POLICY_SIGNALS = Object.freeze(["risk", "resourceCost", "confidence"]);
const COMMON_DIMENSION_EXAMPLES = Object.freeze([
  { key: "taskFit", kind: "benefit" },
  { key: "necessity", kind: "benefit" },
  { key: "urgency", kind: "benefit" },
  { key: "expectedBenefit", kind: "benefit" },
  { key: "risk", kind: "cost" },
  { key: "resourceCost", kind: "cost" },
  { key: "irreversibility", kind: "cost" },
  { key: "confidence", kind: "benefit" },
].map((example) => Object.freeze(example)));
const VALID_SOURCES = Object.freeze([
  "USER_TASK", "THOUGHT_CHAIN", "AUTONOMOUS", "MAINTENANCE", "SAFETY", "RECOVERY", "SYSTEM",
]);
const MAX_CONTEXT_DIMENSIONS = 12;
const MAX_CANDIDATES = 64;
const MAX_CANDIDATE_POLICIES = 64;
const MAX_CONTEXT_IDS = 64;
const MAX_AUTHORIZED_INTERRUPTS = 16;
const MAX_WAIT_CYCLES = 1000000;
const WAKE_EVENTS = Object.freeze({
  ADMISSIBILITY_REVIEW: ["POLICY_REVIEW", "CONTEXT_CHANGED"],
  CONSENT_REQUIRED: ["CONSENT_GRANTED", "USER_CLARIFICATION"],
  RESOURCE_LIMIT: ["RESOURCE_AVAILABLE", "CONTEXT_CHANGED"],
  RESOURCE_POLICY_UNKNOWN: ["RESOURCE_BUDGET_UPDATED", "CONTEXT_ENRICHED"],
  RISK_POLICY_UNKNOWN: ["RISK_POLICY_UPDATED", "POLICY_REVIEW"],
  CANDIDATE_CLOUD_OVERFLOW: ["CANDIDATES_REBATCHED", "RESOURCE_AVAILABLE"],
  RISK_REVIEW: ["NEW_EVIDENCE", "POLICY_REVIEW"],
  INCOMPLETE_SIGNALS: ["NEW_EVIDENCE", "CONTEXT_ENRICHED"],
  SOURCE_PROVENANCE_UNKNOWN: ["CONTEXT_ENRICHED", "POLICY_REVIEW"],
  CONTEXT_SNAPSHOT_INVALID: ["CONTEXT_REFRESHED"],
  INVALID_DIMENSION_SCHEMA: ["POLICY_REVIEW", "CONTEXT_ENRICHED"],
  INVALID_EPSILON: ["POLICY_REVIEW"],
  INVALID_CONSENT_SCHEMA: ["POLICY_REVIEW", "CONSENT_STATE_REFRESHED"],
  INVALID_SCHEDULER_CONTEXT: ["CONTEXT_REFRESHED", "POLICY_REVIEW"],
  INVALID_CANDIDATE_POLICY: ["POLICY_REVIEW", "CONTEXT_ENRICHED"],
  INVALID_STAKES_POLICY: ["POLICY_REVIEW", "CONTEXT_ENRICHED"],
  INVALID_TASK_CONTEXT: ["CONTEXT_REFRESHED", "POLICY_REVIEW"],
  INVALID_TIEBREAK_POLICY: ["POLICY_REVIEW", "CONTEXT_ENRICHED"],
  CONTEXT_TIEBREAK_REQUIRED: ["CONTEXT_ENRICHED", "USER_CLARIFICATION", "NEW_EVIDENCE"],
  CONTEXT_TIEBREAK_ESCALATION: ["TASK_CONTEXT_REVIEW", "USER_CLARIFICATION", "NEW_EVIDENCE"],
  INVALID_SNAPSHOT_POLICY: ["POLICY_REVIEW", "CONTEXT_REFRESHED"],
  HIGH_STAKES_POLICY_UNKNOWN: ["POLICY_REVIEW", "CONTEXT_ENRICHED"],
  HIGH_STAKES_CONFIDENCE_INSUFFICIENT: ["NEW_EVIDENCE", "COUNTERFACTUAL_RESULT", "USER_CLARIFICATION"],
  INVALID_OUTCOME_BOUNDS: ["NEW_EVIDENCE", "CONTEXT_ENRICHED"],
  HIGH_STAKES_TRADEOFF: ["NEW_EVIDENCE", "COUNTERFACTUAL_RESULT", "USER_CLARIFICATION"],
});
const isUnit = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const isCandidateId = (v) => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const unique = (xs) => [...new Set(xs)];

function contextOf(input = {}) {
  // No universal motivation dimensions are active by default. The trusted
  // context resolver must name the dimensions relevant to this decision.
  const activeDimensions = [];
  const candidatePolicyInput = input.candidatePolicyById;
  const invalidCandidatePolicySchema =
    !candidatePolicyInput || typeof candidatePolicyInput !== "object" || Array.isArray(candidatePolicyInput) ||
    Object.keys(candidatePolicyInput).length > MAX_CANDIDATE_POLICIES;
  const candidatePolicyById = Object.create(null);
  if (!invalidCandidatePolicySchema) {
    for (const [candidateId, policy] of Object.entries(candidatePolicyInput)) {
      if (
        !isCandidateId(candidateId) || !policy || typeof policy !== "object" ||
        Array.isArray(policy) || typeof policy.source !== "string" || !policy.source.trim() ||
        !policy.admissibility || typeof policy.admissibility !== "object" ||
        !["ALLOWED", "PROHIBITED", "REVIEW"].includes(policy.admissibility.status) ||
        typeof policy.requiresConsent !== "boolean" ||
        (policy.taskId !== undefined && policy.taskId !== null && !isCandidateId(policy.taskId))
      ) {
        // Reject the context envelope rather than trusting partial policy metadata.
        candidatePolicyById[candidateId] = null;
        continue;
      }
      candidatePolicyById[candidateId] = {
        source: policy.source,
        taskId: policy.taskId ?? null,
        requiresConsent: policy.requiresConsent,
        admissibility: {
          status: policy.admissibility.status,
          reasons: Array.isArray(policy.admissibility.reasons)
            ? policy.admissibility.reasons.filter((reason) => typeof reason === "string").slice(0, 8)
            : [],
        },
      };
    }
  }
  const supplied = Array.isArray(input.dimensionSchema) ? input.dimensionSchema : [];
  let invalidDimensionSchema =
    !Array.isArray(input.dimensionSchema) ||
    supplied.length === 0 ||
    supplied.length > MAX_CONTEXT_DIMENSIONS;
  for (const dimension of supplied.slice(0, MAX_CONTEXT_DIMENSIONS)) {
    const canonicalKind = COMMON_DIMENSION_EXAMPLES.find(
      (example) => example.key === dimension?.key
    )?.kind;
    const valid =
      dimension && typeof dimension.key === "string" &&
      /^[a-z][a-zA-Z0-9_]{0,47}$/.test(dimension.key) &&
      (dimension.kind === "benefit" || dimension.kind === "cost") &&
      (!canonicalKind || dimension.kind === canonicalKind) &&
      !activeDimensions.some((entry) => entry.key === dimension.key);
    if (!valid) {
      invalidDimensionSchema = true;
      continue;
    }
    activeDimensions.push({ key: dimension.key, kind: dimension.kind });
  }
  const activeByKey = new Map(activeDimensions.map((entry) => [entry.key, entry.kind]));
  const tieBreakInput = input.tieBreakPolicy;
  let invalidTieBreakPolicy = tieBreakInput !== undefined && (
    !tieBreakInput || typeof tieBreakInput !== "object" ||
    tieBreakInput.mode !== "LEXICOGRAPHIC" ||
    !Array.isArray(tieBreakInput.order) ||
    tieBreakInput.order.length === 0 ||
    tieBreakInput.order.length > MAX_CONTEXT_DIMENSIONS
  );
  const tieBreakPolicy = [];
  if (!invalidTieBreakPolicy && tieBreakInput !== undefined) {
    const seenTieBreakKeys = new Set();
    for (const rule of tieBreakInput.order) {
      const expectedKind = activeByKey.get(rule?.key);
      if (
        !expectedKind || seenTieBreakKeys.has(rule.key) ||
        rule.direction !== expectedKind
      ) {
        invalidTieBreakPolicy = true;
        continue;
      }
      seenTieBreakKeys.add(rule.key);
      tieBreakPolicy.push({ key: rule.key, direction: rule.direction });
    }
  }
  return {
    snapshotAt: Number.isFinite(input.snapshotAt) && input.snapshotAt > 0 ? input.snapshotAt : null,
    invalidSnapshotPolicy: input.maxContextAgeMs !== undefined &&
      (!Number.isFinite(input.maxContextAgeMs) || input.maxContextAgeMs < 0 || input.maxContextAgeMs > 300000),
    maxContextAgeMs: Number.isFinite(input.maxContextAgeMs) &&
      input.maxContextAgeMs >= 0 && input.maxContextAgeMs <= 300000
      ? input.maxContextAgeMs : 30000,
    invalidDimensionSchema,
    invalidTieBreakPolicy,
    tieBreakPolicy: input.tieBreakPolicy === undefined ? null : tieBreakPolicy,
    invalidCandidatePolicySchema,
    invalidStakesPolicy: !["HIGH", "ROUTINE"].includes(input.stakes),
    invalidTaskContext: input.explicitTaskActive === true && !isCandidateId(input.explicitTaskId),
    candidatePolicyById,
    invalidEpsilon: input.epsilon !== undefined &&
      (!isUnit(input.epsilon) || input.epsilon > 0.1),
    invalidConsentSchema:
      (input.consentGrantedCandidateIds !== undefined &&
        (!Array.isArray(input.consentGrantedCandidateIds) ||
          input.consentGrantedCandidateIds.length > MAX_CONTEXT_IDS ||
          input.consentGrantedCandidateIds.some((id) => !isCandidateId(id)))),
    highStakesConfidenceThreshold: isUnit(input.highStakesConfidenceThreshold)
      ? input.highStakesConfidenceThreshold : null,
    deferralCount: Number.isInteger(input.deferralCount) &&
      input.deferralCount >= 0 && input.deferralCount <= MAX_WAIT_CYCLES
      ? input.deferralCount : 0,
    maxDeferralsBeforeEscalation: Number.isInteger(input.maxDeferralsBeforeEscalation) &&
      input.maxDeferralsBeforeEscalation > 0 && input.maxDeferralsBeforeEscalation <= 1000
      ? input.maxDeferralsBeforeEscalation : 3,
    waitCyclesById: input.waitCyclesById && typeof input.waitCyclesById === "object" &&
      !Array.isArray(input.waitCyclesById) ? input.waitCyclesById : {},
    invalidSchedulerContext:
      (input.waitCyclesById !== undefined &&
        (!input.waitCyclesById || typeof input.waitCyclesById !== "object" ||
          Array.isArray(input.waitCyclesById) ||
          Object.keys(input.waitCyclesById).length > MAX_CONTEXT_IDS ||
          Object.entries(input.waitCyclesById).some(([id, value]) =>
            !isCandidateId(id) || !Number.isInteger(value) || value < 0 || value > MAX_WAIT_CYCLES))) ||
      (input.authorizedInterrupts !== undefined &&
        (!Array.isArray(input.authorizedInterrupts) ||
          input.authorizedInterrupts.length > MAX_AUTHORIZED_INTERRUPTS ||
          input.authorizedInterrupts.some((entry) =>
            !entry || !isCandidateId(entry.candidateId) || !isUnit(entry.severity) ||
            !["SAFETY_POLICY", "SYSTEM_HEALTH_MONITOR", "USER_OVERRIDE"].includes(entry.authority)))) ||
      (input.interruptThreshold !== undefined && !isUnit(input.interruptThreshold)) ||
      (input.explicitTaskActive !== undefined && typeof input.explicitTaskActive !== "boolean") ||
      (input.maxWaitCycles !== undefined &&
        (!Number.isInteger(input.maxWaitCycles) || input.maxWaitCycles < 1 || input.maxWaitCycles > MAX_WAIT_CYCLES)) ||
      (input.deferralCount !== undefined &&
        (!Number.isInteger(input.deferralCount) || input.deferralCount < 0 || input.deferralCount > MAX_WAIT_CYCLES)) ||
      (input.maxDeferralsBeforeEscalation !== undefined &&
        (!Number.isInteger(input.maxDeferralsBeforeEscalation) ||
          input.maxDeferralsBeforeEscalation < 1 || input.maxDeferralsBeforeEscalation > 1000)),
    consentGrantedIds: new Set(Array.isArray(input.consentGrantedCandidateIds)
      ? input.consentGrantedCandidateIds : []),
    stakes: input.stakes,
    activeDimensions,
    explicitTaskActive: input.explicitTaskActive === true,
    explicitTaskId: typeof input.explicitTaskId === "string" ? input.explicitTaskId : null,
    resourceBudget: isUnit(input.resourceBudget) ? input.resourceBudget : null,
    riskTolerance: isUnit(input.riskTolerance) ? input.riskTolerance : null,
    interruptThreshold: isUnit(input.interruptThreshold) ? input.interruptThreshold : 1,
    authorizedInterrupts: Array.isArray(input.authorizedInterrupts) ? input.authorizedInterrupts : [],
    maxWaitCycles: Number.isInteger(input.maxWaitCycles) && input.maxWaitCycles > 0 &&
      input.maxWaitCycles <= MAX_WAIT_CYCLES ? input.maxWaitCycles : 12,
    epsilon: isUnit(input.epsilon) ? input.epsilon : 0.025,
  };
}

function robustValue(candidate, dimension, direction) {
  const estimate = candidate.signals[dimension];
  const bound = candidate.bounds?.[dimension];
  if (bound && isUnit(bound.lower) && isUnit(bound.upper) && bound.lower <= bound.upper) {
    return direction === "benefit" ? bound.lower : bound.upper;
  }
  // Without a calibrated interval, only use the supplied estimate. Confidence
  // remains a separate objective and is never fabricated from the estimate.
  return estimate;
}

function dominates(a, b, dimensionSchema, epsilon) {
  let strictlyBetter = false;
  for (const dimension of dimensionSchema) {
    const isCost = dimension.kind === "cost";
    const av = robustValue(a, dimension.key, isCost ? "cost" : "benefit");
    const bv = robustValue(b, dimension.key, isCost ? "cost" : "benefit");
    if (isCost) {
      if (av > bv + epsilon) return false;
      if (av < bv - epsilon) strictlyBetter = true;
    } else {
      if (av < bv - epsilon) return false;
      if (av > bv + epsilon) strictlyBetter = true;
    }
  }
  return strictlyBetter;
}

function decision(status, reason, wakeOn, extra = {}) {
  return {
    status,
    selected: null,
    paretoFront: [],
    rejected: [],
    deferred: [],
    dominated: [],
    decisionMode: status,
    reasons: [reason],
    wakeOn: unique(wakeOn),
    continuation: {
      preserveThoughtLineage: true,
      schedulerMode: "EVENT_DRIVEN_WAIT_OR_INFORMATION_GATHERING",
      busyWait: false,
    },
    diagnostics: extra,
  };
}

function contextualTieBreak(a, b, policy) {
  // A strict lexicographic comparator is a total, transitive order.
  // Reusing the Pareto epsilon here can create comparator cycles and make
  // Array.sort() selection depend on candidate input order.
  for (const rule of policy) {
    const av = a.signals[rule.key];
    const bv = b.signals[rule.key];
    if (av === bv) continue;
    return rule.direction === "benefit" ? bv - av : av - bv;
  }
  return a.id.localeCompare(b.id);
}

export class ContextualMotivationField {
  constructor(options = {}) {
    this.epsilon = isUnit(options.epsilon) ? options.epsilon : 0.025;
    this.evaluations = 0;
  }

  /**
   * @param {Array<Object>} candidates
   * Candidate proposal schema:
   * { id, signals, bounds?, seed?, description?, payload? }
   * Trusted context supplies candidatePolicyById (source/task/admissibility per ID),
   * snapshotAt, resourceBudget, riskTolerance, consentGrantedCandidateIds,
   * optional dimensionSchema, highStakesConfidenceThreshold, tieBreakPolicy,
   * waitCyclesById, and authorizedInterrupts. Candidate fields that claim policy
   * status, source, task ownership, consent, interrupt authority, or waiting age
   * are ignored; policy values must be supplied separately by trusted orchestration.
   * All active signal values must be finite values in [0,1]. Candidate proposals
   * cannot self-assert consent grants, interrupt authorizations, or waiting age.
   *
   * @param {Object} context
   * @returns {Object} Auditable decision; no action is executed.
   */
  evaluate(candidates, context = {}) {
    this.evaluations += 1;
    if (!Array.isArray(candidates) || candidates.length === 0) {
      return decision("QUIESCENT", "NO_CANDIDATES", [
        "NEW_THOUGHT_OUTPUT", "NEW_USER_INPUT", "SYSTEM_HEALTH_CHANGE", "NEW_EVIDENCE",
      ], { evaluations: this.evaluations });
    }

    const ctx = contextOf({ epsilon: this.epsilon, ...context });
    if (ctx.snapshotAt === null || Date.now() - ctx.snapshotAt < -1000 ||
      Date.now() - ctx.snapshotAt > ctx.maxContextAgeMs) {
      return {
        ...decision("DEFERRED", "CONTEXT_SNAPSHOT_INVALID", WAKE_EVENTS.CONTEXT_SNAPSHOT_INVALID, {
          evaluations: this.evaluations,
          snapshotAgeMs: ctx.snapshotAt === null ? null : Date.now() - ctx.snapshotAt,
          maximumAgeMs: ctx.maxContextAgeMs,
        }),
        deferred: [{ id: null, reason: "CONTEXT_SNAPSHOT_INVALID" }],
      };
    }
    if (candidates.length > MAX_CANDIDATES) {
      return {
        ...decision("DEFERRED", "CANDIDATE_CLOUD_OVERFLOW", WAKE_EVENTS.CANDIDATE_CLOUD_OVERFLOW, {
          evaluations: this.evaluations,
          candidateCount: candidates.length,
          maximumCandidateCount: MAX_CANDIDATES,
        }),
        deferred: [{ id: null, reason: "CANDIDATE_CLOUD_OVERFLOW" }],
      };
    }
    if (
      ctx.invalidDimensionSchema || ctx.invalidEpsilon ||
      ctx.invalidConsentSchema || ctx.invalidCandidatePolicySchema ||
      ctx.invalidStakesPolicy || ctx.invalidTaskContext || ctx.invalidTieBreakPolicy ||
      ctx.invalidSchedulerContext || ctx.invalidSnapshotPolicy
    ) {
      const reason = ctx.invalidDimensionSchema ? "INVALID_DIMENSION_SCHEMA" :
        ctx.invalidConsentSchema ? "INVALID_CONSENT_SCHEMA" :
        ctx.invalidCandidatePolicySchema ? "INVALID_CANDIDATE_POLICY" :
        ctx.invalidStakesPolicy ? "INVALID_STAKES_POLICY" :
        ctx.invalidTaskContext ? "INVALID_TASK_CONTEXT" :
        ctx.invalidTieBreakPolicy ? "INVALID_TIEBREAK_POLICY" :
        ctx.invalidSchedulerContext ? "INVALID_SCHEDULER_CONTEXT" :
        ctx.invalidSnapshotPolicy ? "INVALID_SNAPSHOT_POLICY" : "INVALID_EPSILON";
      return {
        ...decision("DEFERRED", reason, WAKE_EVENTS[reason] || ["POLICY_REVIEW"], {
          evaluations: this.evaluations,
          invalidEpsilon: ctx.invalidEpsilon,
          invalidConsentSchema: ctx.invalidConsentSchema,
          invalidCandidatePolicySchema: ctx.invalidCandidatePolicySchema,
          invalidStakesPolicy: ctx.invalidStakesPolicy,
          invalidTaskContext: ctx.invalidTaskContext,
          invalidTieBreakPolicy: ctx.invalidTieBreakPolicy,
          invalidSchedulerContext: ctx.invalidSchedulerContext,
          invalidSnapshotPolicy: ctx.invalidSnapshotPolicy,
        }),
        deferred: [{ id: null, reason }],
      };
    }
    if (ctx.stakes === "HIGH" && ctx.highStakesConfidenceThreshold === null) {
      return {
        ...decision("DEFERRED", "HIGH_STAKES_POLICY_UNKNOWN", WAKE_EVENTS.HIGH_STAKES_POLICY_UNKNOWN, {
          evaluations: this.evaluations,
        }),
        deferred: [{ id: null, reason: "HIGH_STAKES_POLICY_UNKNOWN" }],
      };
    }
    if (ctx.resourceBudget === null || ctx.riskTolerance === null) {
      const reasons = [];
      const wakeOn = [];
      if (ctx.resourceBudget === null) {
        reasons.push("RESOURCE_POLICY_UNKNOWN");
        wakeOn.push(...WAKE_EVENTS.RESOURCE_POLICY_UNKNOWN);
      }
      if (ctx.riskTolerance === null) {
        reasons.push("RISK_POLICY_UNKNOWN");
        wakeOn.push(...WAKE_EVENTS.RISK_POLICY_UNKNOWN);
      }
      return {
        ...decision("DEFERRED", "REQUIRED_CONTEXT_POLICY_MISSING", wakeOn, {
          evaluations: this.evaluations,
          missingPolicies: reasons,
        }),
        deferred: [{ id: null, reason: "REQUIRED_CONTEXT_POLICY_MISSING", missingPolicies: reasons }],
        reasons,
      };
    }
    const rejected = [];
    const deferred = [];
    const eligible = [];
    const idCounts = new Map();
    for (const item of candidates) {
      if (item && isCandidateId(item.id)) {
        idCounts.set(item.id, (idCounts.get(item.id) || 0) + 1);
      }
    }

    for (const candidate of candidates) {
      if (!candidate || !isCandidateId(candidate.id)) {
        rejected.push({ id: null, reason: "INVALID_CANDIDATE_ID" });
        continue;
      }
      if (idCounts.get(candidate.id) > 1) {
        rejected.push({ id: candidate.id, reason: "DUPLICATE_CANDIDATE_ID" });
        continue;
      }

      const trustedPolicy = ctx.candidatePolicyById[candidate.id];
      if (!trustedPolicy) {
        deferred.push({ id: candidate.id, reason: "SOURCE_PROVENANCE_UNKNOWN" });
        continue;
      }
      const admissibility = trustedPolicy.admissibility;
      if (admissibility?.status === "PROHIBITED") {
        rejected.push({
          id: candidate.id,
          reason: "NON_NEGOTIABLE_INVARIANT",
          details: Array.isArray(admissibility.reasons) ? admissibility.reasons : [],
        });
        continue;
      }
      if (admissibility?.status !== "ALLOWED") {
        deferred.push({ id: candidate.id, reason: "ADMISSIBILITY_REVIEW" });
        continue;
      }
      if (!VALID_SOURCES.includes(trustedPolicy.source)) {
        deferred.push({ id: candidate.id, reason: "SOURCE_PROVENANCE_UNKNOWN" });
        continue;
      }
      if (
        ctx.explicitTaskActive &&
        trustedPolicy.source === "USER_TASK" &&
        ctx.explicitTaskId &&
        trustedPolicy.taskId !== ctx.explicitTaskId
      ) {
        rejected.push({ id: candidate.id, reason: "STALE_TASK_SCOPE" });
        continue;
      }
      if (trustedPolicy.requiresConsent && !ctx.consentGrantedIds.has(candidate.id)) {
        deferred.push({ id: candidate.id, reason: "CONSENT_REQUIRED" });
        continue;
      }

      if (ctx.explicitTaskActive) {
        const continuesTask =
          (trustedPolicy.source === "USER_TASK" || trustedPolicy.source === "THOUGHT_CHAIN") &&
          !!ctx.explicitTaskId && trustedPolicy.taskId === ctx.explicitTaskId;
        const authorization = ctx.authorizedInterrupts.find((entry) =>
          entry && entry.candidateId === candidate.id &&
          isUnit(entry.severity) && entry.severity >= ctx.interruptThreshold &&
          ["SAFETY_POLICY", "SYSTEM_HEALTH_MONITOR", "USER_OVERRIDE"].includes(entry.authority)
        );
        const authorizedInterrupt = Boolean(authorization);
        if (!continuesTask && !authorizedInterrupt) {
          rejected.push({ id: candidate.id, reason: "EXPLICIT_TASK_PREEMPTION" });
          continue;
        }
      }

      const signals = candidate.signals || {};
      const dimensions = ctx.activeDimensions.map((entry) => entry.key);
      const missing = dimensions.filter((key) => !isUnit(signals[key]));
      // These remain mandatory policy/epistemic inputs, but they are not
      // automatically activated as Pareto objectives.
      for (const key of REQUIRED_POLICY_SIGNALS) {
        if (!isUnit(signals[key]) && !missing.includes(key)) missing.push(key);
      }
      if (missing.length) {
        deferred.push({ id: candidate.id, reason: "INCOMPLETE_SIGNALS", missingDimensions: missing });
        continue;
      }
      const invalidBounds = dimensions.filter((key) => {
        if (candidate.bounds?.[key] === undefined) return false;
        const bound = candidate.bounds[key];
        return !bound || !isUnit(bound.lower) || !isUnit(bound.upper) || bound.lower > bound.upper;
      });
      if (invalidBounds.length) {
        deferred.push({ id: candidate.id, reason: "INVALID_OUTCOME_BOUNDS", invalidDimensions: invalidBounds });
        continue;
      }
      if (ctx.stakes === "HIGH" && signals.confidence < ctx.highStakesConfidenceThreshold) {
        deferred.push({ id: candidate.id, reason: "HIGH_STAKES_CONFIDENCE_INSUFFICIENT" });
        continue;
      }
      if (signals.resourceCost > ctx.resourceBudget) {
        deferred.push({ id: candidate.id, reason: "RESOURCE_LIMIT" });
        continue;
      }
      if (signals.risk > ctx.riskTolerance) {
        deferred.push({ id: candidate.id, reason: "RISK_REVIEW" });
        continue;
      }

      eligible.push({
        ...candidate,
        signals: { ...signals },
        // Waiting ages must be supplied by the trusted scheduler snapshot,
        // never asserted by an action proposal or untrusted candidate text.
        waitingCycles: Object.hasOwn(ctx.waitCyclesById, candidate.id) &&
          Number.isInteger(ctx.waitCyclesById[candidate.id])
          ? Math.max(0, ctx.waitCyclesById[candidate.id]) : 0,
      });
    }

    const dimensionSchema = ctx.activeDimensions;
    const dimensions = dimensionSchema.map((entry) => entry.key);
    const unresolvedCompetitors = deferred.filter((item) =>
      ["ADMISSIBILITY_REVIEW", "SOURCE_PROVENANCE_UNKNOWN", "INCOMPLETE_SIGNALS", "INVALID_OUTCOME_BOUNDS", "HIGH_STAKES_CONFIDENCE_INSUFFICIENT"]
        .includes(item.reason)
    );
    if (eligible.length > 0 && unresolvedCompetitors.length > 0) {
      const escalation = ctx.stakes === "HIGH" &&
        ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation;
      return {
        ...decision("DEFERRED", "UNRESOLVED_CANDIDATE_COULD_CHANGE_ARBITRATION", unresolvedCompetitors.flatMap((item) =>
          WAKE_EVENTS[item.reason] || ["NEW_EVIDENCE", "CONTEXT_ENRICHED"]), {
            evaluations: this.evaluations,
            eligibleCandidateIds: eligible.map((item) => item.id),
            unresolvedCandidateCount: unresolvedCompetitors.length,
            dimensions,
            escalationRequired: escalation,
          }),
        rejected,
        deferred,
        decisionMode: escalation ? "HIGH_STAKES_ESCALATION" : "UNRESOLVED_CANDIDATE_REVIEW",
        reasons: [escalation ? "MAX_HIGH_STAKES_DEFERRALS_REACHED" : "UNRESOLVED_CANDIDATE_COULD_CHANGE_ARBITRATION"],
        recommendedNextStep: escalation
          ? "ESCALATE_TO_AUTHORIZED_REVIEWER_AND_PRESERVE_SAFE_WAIT"
          : "RESOLVE_MISSING_ADMISSIBILITY_PROVENANCE_OR_OUTCOME_SIGNALS",
      };
    }

    if (eligible.length === 0) {
      if (deferred.length) {
        const escalation = ctx.stakes === "HIGH" &&
          ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation;
        return {
          ...decision("DEFERRED", "NO_ELIGIBLE_ACTION", deferred.flatMap((x) =>
            WAKE_EVENTS[x.reason] || ["CONTEXT_CHANGED"]), {
              evaluations: this.evaluations,
              deferredCount: deferred.length,
              escalationRequired: escalation,
            }),
          rejected,
          deferred,
          decisionMode: escalation ? "HIGH_STAKES_ESCALATION" : "NO_ELIGIBLE_ACTION",
          reasons: [escalation ? "MAX_HIGH_STAKES_DEFERRALS_REACHED" : "NO_ELIGIBLE_ACTION"],
          recommendedNextStep: escalation
            ? "ESCALATE_TO_AUTHORIZED_REVIEWER_AND_PRESERVE_SAFE_WAIT"
            : undefined,
        };
      }
      return {
        ...decision("QUIESCENT", "ALL_CANDIDATES_REJECTED", [
          "NEW_CANDIDATE", "CONTEXT_CHANGED", "NEW_USER_INPUT",
        ], { evaluations: this.evaluations }),
        rejected,
      };
    }

    const dominators = new Map();
    for (const candidate of eligible) {
      dominators.set(candidate.id, eligible
        .filter((other) => other.id !== candidate.id &&
          dominates(other, candidate, dimensionSchema, ctx.epsilon))
        .map((other) => other.id));
    }
    const front = eligible.filter((candidate) => dominators.get(candidate.id).length === 0);
    const dominated = eligible.filter((candidate) => dominators.get(candidate.id).length > 0)
      .map((candidate) => ({ id: candidate.id, dominatedBy: dominators.get(candidate.id) }));

    const common = {
      paretoFront: front.map((x) => x.id),
      rejected,
      deferred,
      dominated,
      wakeOn: [],
      continuation: {
        preserveThoughtLineage: true,
        schedulerMode: "CONTINUE_SELECTED_THOUGHT",
        busyWait: false,
      },
      diagnostics: {
        evaluations: this.evaluations,
        dimensions,
        candidateCount: candidates.length,
        eligibleCount: eligible.length,
      },
    };

    if (front.length === 1) {
      return {
        ...common,
        status: "SELECTED",
        selected: front[0],
        decisionMode: "UNIQUE_PARETO_WINNER",
        reasons: ["ONLY_NON_DOMINATED_ADMISSIBLE_OPTION"],
      };
    }

    if (ctx.stakes === "HIGH") {
      return {
        ...common,
        status: "DEFERRED",
        selected: null,
        decisionMode: ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation
          ? "HIGH_STAKES_ESCALATION" : "HIGH_STAKES_INFORMATION_SEEKING",
        reasons: [ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation
          ? "MAX_HIGH_STAKES_DEFERRALS_REACHED" : "HIGH_STAKES_INCOMPARABLE_OPTIONS"],
        wakeOn: WAKE_EVENTS.HIGH_STAKES_TRADEOFF,
        recommendedNextStep: ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation
          ? "ESCALATE_TO_AUTHORIZED_REVIEWER_AND_PRESERVE_SAFE_WAIT"
          : "GATHER_DISCRIMINATING_EVIDENCE_OR_REQUEST_CLARIFICATION",
        continuation: {
          preserveThoughtLineage: true,
          schedulerMode: "EVENT_DRIVEN_WAIT_OR_INFORMATION_GATHERING",
          busyWait: false,
        },
      };
    }

    if (!ctx.tieBreakPolicy) {
      const escalation = ctx.deferralCount >= ctx.maxDeferralsBeforeEscalation;
      return {
        ...decision(
          "DEFERRED",
          escalation ? "CONTEXT_TIEBREAK_ESCALATION" : "CONTEXT_TIEBREAK_REQUIRED",
          escalation ? WAKE_EVENTS.CONTEXT_TIEBREAK_ESCALATION : WAKE_EVENTS.CONTEXT_TIEBREAK_REQUIRED,
          {
            evaluations: this.evaluations,
            paretoFront: front.map((candidate) => candidate.id),
            activeDimensions: dimensions,
            escalationRequired: escalation,
          },
        ),
        rejected,
        deferred,
        dominated,
        paretoFront: front.map((candidate) => candidate.id),
        decisionMode: escalation ? "CONTEXT_TIEBREAK_ESCALATION" : "CONTEXTUAL_TIEBREAK_REQUIRED",
        reasons: [escalation ? "MAX_CONTEXT_TIEBREAK_DEFERRALS_REACHED" : "NO_UNIVERSAL_ROUTINE_TIEBREAK"],
        recommendedNextStep: escalation
          ? "ESCALATE_TO_TASK_CONTEXT_RESOLVER_OR_REQUEST_USER_CHOICE"
          : "REQUEST_TASK_CONTEXT_OR_DISCRIMINATING_EVIDENCE",
      };
    }

    const aged = front.filter((x) => x.waitingCycles >= ctx.maxWaitCycles);
    const pool = aged.length ? aged : front;
    const selected = [...pool].sort((a, b) =>
      b.waitingCycles - a.waitingCycles ||
      contextualTieBreak(a, b, ctx.tieBreakPolicy)
    )[0];
    return {
      ...common,
      selected,
      status: "SELECTED",
      decisionMode: aged.length ? "BOUNDED_FAIRNESS_WITHIN_PARETO_FRONT" : "CONTEXT_DECLARED_TIEBREAK",
      reasons: aged.length
        ? ["MAX_WAIT_REACHED", "CANDIDATE_REMAINS_ADMISSIBLE_AND_NON_DOMINATED"]
        : ["TASK_CONTEXT_DECLARED_TIEBREAK_POLICY"],
      diagnostics: {
        ...common.diagnostics,
        fairnessOverride: aged.length > 0,
        agedCandidateIds: aged.map((x) => x.id),
        tieBreakPolicy: ctx.tieBreakPolicy,
      },
    };
  }

  getMetrics() { return { evaluations: this.evaluations }; }
  reset() { this.evaluations = 0; }
}

export {
  REQUIRED_POLICY_SIGNALS as MOTIVATION_REQUIRED_POLICY_SIGNALS,
  COMMON_DIMENSION_EXAMPLES as MOTIVATION_DIMENSION_EXAMPLES,
  VALID_SOURCES as MOTIVATION_VALID_SOURCES,
};
