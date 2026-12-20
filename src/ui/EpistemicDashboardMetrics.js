export const MAX_QA_EVIDENCE_SAMPLES = 100;

export function incrementQASkippedSummaryCount(count, event) {
  const current = Number.isSafeInteger(count) ? Math.max(0, count) : 0;
  if (event?.status !== "SKIPPED_NON_PROPOSITIONAL_SUMMARY") return current;
  return current >= Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : current + 1;
}

function safeStatus(value) {
  return typeof value === "string" && value.trim()
    ? value.trim().toUpperCase()
    : "UNKNOWN";
}

export function normalizeQAAssessment(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return null;
  return Object.freeze({
    parseEligible: typeof event.parseEligible === "boolean" ? event.parseEligible : null,
    internallyConsistent: event.internallyConsistent === true,
    independentEvidence: event.independentEvidence === true,
    verified: event.verified === true,
    verificationStatus: safeStatus(event.verificationStatus),
    retrievalMatchesExpected:
      typeof event.retrievalMatchesExpected === "boolean"
        ? event.retrievalMatchesExpected
        : null,
  });
}

/**
 * Returns a new bounded sample array. The source window and source event are
 * never mutated; this is presentation-only telemetry, not cognitive memory.
 */
export function appendQAAssessment(window = [], event, capacity = MAX_QA_EVIDENCE_SAMPLES) {
  const next = Array.isArray(window) ? window.slice() : [];
  const normalized = normalizeQAAssessment(event);
  const boundedCapacity = Number.isSafeInteger(capacity)
    ? Math.max(1, Math.min(MAX_QA_EVIDENCE_SAMPLES, capacity))
    : MAX_QA_EVIDENCE_SAMPLES;

  if (!normalized) return next;
  next.push(normalized);
  if (next.length > boundedCapacity) {
    next.splice(0, next.length - boundedCapacity);
  }
  return next;
}

/**
 * Summarizes one rolling window of autonomous QA assessments.
 *
 * Evidence-backed yield deliberately requires BOTH an authenticated
 * independent-evidence flag and verified=true. Internal consistency is
 * reported separately and never contributes to that numerator.
 */
export function summarizeQAAssessments(window = []) {
  const samples = Array.isArray(window) ? window : [];
  const sampleCount = samples.length;
  const counts = {
    ineligibleParse: 0,
    retrievalMismatch: 0,
    internalConsistencyOnly: 0,
    pending: 0,
    other: 0,
  };

  let independentEvidenceCount = 0;
  let verifiedCount = 0;
  let evidenceBackedCount = 0;
  let internallyConsistentCount = 0;

  for (const raw of samples) {
    const event = normalizeQAAssessment(raw);
    if (!event) {
      counts.other++;
      continue;
    }

    if (event.independentEvidence) independentEvidenceCount++;
    if (event.verified) verifiedCount++;
    if (event.independentEvidence && event.verified) evidenceBackedCount++;
    if (event.internallyConsistent) internallyConsistentCount++;

    if (event.parseEligible === false || event.verificationStatus === "INELIGIBLE_PARSE") {
      counts.ineligibleParse++;
    } else if (
      event.retrievalMatchesExpected === false ||
      /(?:RETRIEVAL|MEMORY)_MISMATCH/.test(event.verificationStatus)
    ) {
      counts.retrievalMismatch++;
    } else if (
      event.verificationStatus === "INTERNAL_CONSISTENCY_ONLY" ||
      (event.internallyConsistent && !event.independentEvidence && !event.verified)
    ) {
      counts.internalConsistencyOnly++;
    } else if (/PENDING|UNVERIFIED/.test(event.verificationStatus)) {
      counts.pending++;
    } else {
      counts.other++;
    }
  }

  return Object.freeze({
    sampleCount,
    sampleCapacity: MAX_QA_EVIDENCE_SAMPLES,
    hasSamples: sampleCount > 0,
    independentEvidenceCount,
    verifiedCount,
    evidenceBackedCount,
    internallyConsistentCount,
    evidenceBackedRate: sampleCount > 0 ? evidenceBackedCount / sampleCount : null,
    counts: Object.freeze(counts),
  });
}

/**
 * Read-only internal goal-to-context similarity. Null means the app has no
 * comparable active goal/context representation; it is not a zero score.
 */
export function getGoalContextResonance(goal, contextSDR) {
  if (
    !goal ||
    !goal.sdr ||
    typeof goal.sdr.hybridSimilarity !== "function" ||
    !contextSDR
  ) return null;

  try {
    const score = goal.sdr.hybridSimilarity(contextSDR);
    return Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : null;
  } catch {
    return null;
  }
}

/**
 * The selector counts only ledger-authenticated inquiry outcomes as validated.
 * This is a separate pipeline from the CompositionalQA assessment window.
 */
export function getAuthenticatedInquirySummary(thoughtSelector) {
  if (typeof thoughtSelector?.getWisdomStatus !== "function") return null;

  try {
    const status = thoughtSelector.getWisdomStatus();
    const totalAttempts = Number.isSafeInteger(status?.totalInquiryAttempts)
      ? Math.max(0, status.totalInquiryAttempts)
      : null;
    const validatedOutcomes = Number.isSafeInteger(status?.validatedEvidenceCount)
      ? Math.max(0, status.validatedEvidenceCount)
      : null;
    if (totalAttempts === null || validatedOutcomes === null) return null;

    return Object.freeze({
      totalAttempts,
      validatedOutcomes,
      unvalidatedOutcomes: Math.max(0, totalAttempts - validatedOutcomes),
    });
  } catch {
    return null;
  }
}
