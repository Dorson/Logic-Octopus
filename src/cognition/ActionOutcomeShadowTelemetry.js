const EXECUTION_DISPOSITIONS = Object.freeze([
  "RETURNED", "RETURNED_EMPTY", "FAILED", "THREW", "TIMED_OUT", "CONFLICTED", "AMBIGUOUS",
]);
const VALID_DISPOSITIONS = new Set(EXECUTION_DISPOSITIONS);
const MAX_RECENT_RECORDS = 12;
const TELEMETRY_STATE = new WeakMap();

function createActionOutcomeShadowTelemetry() {
  // Expose an immutable opaque handle; mutable counters/history stay private.
  const handle = Object.freeze(Object.create(null));
  TELEMETRY_STATE.set(handle, {
    sampleCount: 0,
    legacyHeuristicSuccessCount: 0,
    typedInvocationReturnedCount: 0,
    returnClassificationDisagreementCount: 0,
    dispositionCounts: Object.create(null),
    recent: [],
  });
  return handle;
}

function recordActionOutcomeShadow(telemetry, executionOutcome, legacyHeuristicSuccess, toolName = "") {
  const state = TELEMETRY_STATE.get(telemetry);
  if (!state || !executionOutcome || typeof executionOutcome !== "object" ||
      !VALID_DISPOSITIONS.has(executionOutcome.executionDisposition) ||
      typeof executionOutcome.invocationReturned !== "boolean" ||
      typeof legacyHeuristicSuccess !== "boolean") {
    return null;
  }

  const invocationReturned = executionOutcome.invocationReturned;
  const disagreement = legacyHeuristicSuccess !== invocationReturned;
  const record = Object.freeze({
    tool: typeof toolName === "string" ? toolName.slice(0, 80) : "",
    executionDisposition: executionOutcome.executionDisposition,
    reasonCode: typeof executionOutcome.reasonCode === "string" ? executionOutcome.reasonCode : "",
    legacyHeuristicSuccess,
    invocationReturned,
    returnClassificationDisagreement: disagreement,
  });

  state.sampleCount += 1;
  if (legacyHeuristicSuccess) state.legacyHeuristicSuccessCount += 1;
  if (invocationReturned) state.typedInvocationReturnedCount += 1;
  if (disagreement) state.returnClassificationDisagreementCount += 1;
  const disposition = record.executionDisposition;
  state.dispositionCounts[disposition] = (state.dispositionCounts[disposition] || 0) + 1;
  state.recent.push(record);
  if (state.recent.length > MAX_RECENT_RECORDS) state.recent.shift();
  return record;
}

function snapshotActionOutcomeShadowTelemetry(telemetry) {
  const state = TELEMETRY_STATE.get(telemetry);
  if (!state) return null;
  return Object.freeze({
    sampleCount: state.sampleCount,
    legacyHeuristicSuccessCount: state.legacyHeuristicSuccessCount,
    typedInvocationReturnedCount: state.typedInvocationReturnedCount,
    returnClassificationDisagreementCount: state.returnClassificationDisagreementCount,
    dispositionCounts: Object.freeze({ ...state.dispositionCounts }),
    recent: Object.freeze(state.recent.slice()),
  });
}

export {
  createActionOutcomeShadowTelemetry,
  recordActionOutcomeShadow,
  snapshotActionOutcomeShadowTelemetry,
  MAX_RECENT_RECORDS as ACTION_OUTCOME_SHADOW_MAX_RECENT,
};
