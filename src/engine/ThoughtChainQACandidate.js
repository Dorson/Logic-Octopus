const MAX_FIELD_LENGTH = 240;
const MAX_ASSERTION_LENGTH = 1_200;

function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text.length > 0 && text.length <= maxLength ? text : "";
}

function normalizedText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isNarrativeSummary(assertion) {
  return /^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(assertion) ||
    /\bdecision reached via [a-z_]+:\s*accepted_branch_[a-z]+/i.test(assertion);
}

/**
 * Selects one explicit structured-memory SVO claim for internal reconstruction QA.
 *
 * Free-form step premises and conclusion summaries are deliberately never used
 * as a fallback. The claim producer must attach this shape to step.structuredProposition:
 * {
 *   schema: "structured-svo/v1",
 *   subject, predicate, object, assertion,
 *   polarity: "positive" | "negative",
 *   provenance: { kind: "structured-memory-claim", id: "<stored-claim-id>" }
 * }
 *
 * This is a source-type boundary, not a truth or independent-evidence validator.
 */
export function selectStructuredThoughtChainQACandidate(revisedSteps, narrativeSummary = "") {
  if (!Array.isArray(revisedSteps)) {
    return {
      candidate: null,
      reason: "NO_STRUCTURED_SVO_PROPOSITION",
      invalidCandidateCount: 0,
    };
  }

  const narrativeKey = normalizedText(narrativeSummary);
  let invalidCandidateCount = 0;

  for (const step of revisedSteps) {
    const raw = step?.structuredProposition;
    if (raw === null || raw === undefined) continue;

    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      invalidCandidateCount++;
      continue;
    }

    const subject = cleanText(raw.subject, MAX_FIELD_LENGTH);
    const predicate = cleanText(raw.predicate, MAX_FIELD_LENGTH);
    const object = cleanText(raw.object, MAX_FIELD_LENGTH);
    const assertion = cleanText(raw.assertion, MAX_ASSERTION_LENGTH);
    const polarity = raw.polarity;
    const provenanceId = cleanText(raw.provenance?.id, MAX_FIELD_LENGTH);

    const valid =
      raw.schema === "structured-svo/v1" &&
      Boolean(subject && predicate && object && assertion && provenanceId) &&
      (polarity === "positive" || polarity === "negative") &&
      raw.provenance?.kind === "structured-memory-claim" &&
      normalizedText(assertion) !== narrativeKey &&
      !isNarrativeSummary(assertion);

    if (!valid) {
      invalidCandidateCount++;
      continue;
    }

    return {
      candidate: Object.freeze({
        schema: raw.schema,
        subject,
        predicate,
        object,
        assertion,
        polarity,
        provenance: Object.freeze({
          kind: raw.provenance.kind,
          id: provenanceId,
        }),
      }),
      reason: null,
      invalidCandidateCount,
    };
  }

  return {
    candidate: null,
    reason: invalidCandidateCount > 0
      ? "INVALID_STRUCTURED_SVO_PROPOSITION"
      : "NO_STRUCTURED_SVO_PROPOSITION",
    invalidCandidateCount,
  };
}
