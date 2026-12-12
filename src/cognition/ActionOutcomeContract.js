/**
 * Typed Action Outcome Contract
 *
 * Separates operational tool execution from verified goal progress and factual
 * truth. A tool returning is not evidence that the requested goal was achieved.
 *
 * This is an isolated adapter prototype. It is not yet wired into ActionStreamEngine.
 */

const FAILURE_STATUSES = new Set(["ERROR", "FAILED", "FAILURE", "FAULT", "REJECTED"]);
const SUCCESS_STATUSES = new Set(["OK", "SUCCESS", "COMPLETED", "COMPLETE", "RETURNED"]);
const SIGNAL_FIELDS = Object.freeze(["error", "success", "status", "result"]);

function resultRecord(disposition, reasonCode, resultPresent = false) {
  const invocationReturned = disposition === "RETURNED" || disposition === "RETURNED_EMPTY";
  return Object.freeze({
    contractVersion: 1,
    executionDisposition: disposition,
    invocationReturned,
    resultPresent,
    goalProgressStatus: "UNASSESSED",
    factualTruthStatus: "UNASSESSED",
    reasonCode,
  });
}

function readDataField(record, key) {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (!descriptor) return { present: false, value: undefined, valid: true };
  if (!Object.hasOwn(descriptor, "value")) {
    return { present: true, value: undefined, valid: false };
  }
  return { present: true, value: descriptor.value, valid: true };
}

/**
 * Classify only the execution-level contract.
 *
 * response is the transactional result from ToolForge.use().
 * thrown is an exception caught by the invocation boundary.
 * timedOut is supplied by the timeout boundary (not inferred from text).
 */
function classifyToolExecution({ response, thrown = null, timedOut = false } = {}) {
  if (timedOut === true) return resultRecord("TIMED_OUT", "EXECUTION_TIMEOUT");
  if (thrown !== null && thrown !== undefined) return resultRecord("THREW", "THROWN_EXCEPTION");

  if (typeof response === "string") {
    const normalized = response.trimStart();
    if (/^(?:Error|Fault):/i.test(normalized)) {
      return resultRecord("FAILED", /^Fault:/i.test(normalized) ? "FAULT_PREFIX" : "ERROR_PREFIX", true);
    }
    return resultRecord(normalized.length === 0 ? "RETURNED_EMPTY" : "RETURNED",
      normalized.length === 0 ? "EMPTY_TEXT_RESULT" : "NORMAL_TEXT_RETURN",
      normalized.length > 0);
  }

  if (response === null || response === undefined) {
    return resultRecord("RETURNED_EMPTY", "EMPTY_RESULT", false);
  }

  if (typeof response !== "object" || Array.isArray(response)) {
    if (typeof response === "number" || typeof response === "boolean") {
      return resultRecord("RETURNED", "NORMAL_SCALAR_RETURN", true);
    }
    return resultRecord("AMBIGUOUS", "INVALID_RESPONSE_SHAPE", false);
  }

  let prototype;
  let keys;
  try {
    prototype = Object.getPrototypeOf(response);
    keys = Reflect.ownKeys(response);
  } catch {
    return resultRecord("AMBIGUOUS", "UNREADABLE_RESPONSE_OBJECT", false);
  }
  if (prototype !== Object.prototype && prototype !== null) {
    return resultRecord("AMBIGUOUS", "NON_PLAIN_RESPONSE_OBJECT", false);
  }
  if (keys.some((key) => typeof key !== "string")) {
    return resultRecord("AMBIGUOUS", "NON_STRING_RESPONSE_KEY", false);
  }

  const fields = Object.create(null);
  for (const key of SIGNAL_FIELDS) {
    let field;
    try {
      field = readDataField(response, key);
    } catch {
      return resultRecord("AMBIGUOUS", "UNREADABLE_RESPONSE_FIELD", false);
    }
    if (!field.valid) return resultRecord("AMBIGUOUS", "ACCESSOR_RESPONSE_FIELD", false);
    fields[key] = field;
  }

  const { error, success, status, result } = fields;
  if (error.present && typeof error.value !== "boolean") {
    return resultRecord("AMBIGUOUS", "NON_BOOLEAN_ERROR_FLAG", result.present && result.value != null);
  }
  if (success.present && typeof success.value !== "boolean") {
    return resultRecord("AMBIGUOUS", "NON_BOOLEAN_SUCCESS_FLAG", result.present && result.value != null);
  }

  let normalizedStatus = null;
  if (status.present) {
    if (typeof status.value !== "string") {
      return resultRecord("AMBIGUOUS", "NON_STRING_STATUS", result.present && result.value != null);
    }
    normalizedStatus = status.value.trim().toUpperCase();
    if (!FAILURE_STATUSES.has(normalizedStatus) && !SUCCESS_STATUSES.has(normalizedStatus)) {
      return resultRecord("AMBIGUOUS", "UNRECOGNIZED_STATUS", result.present && result.value != null);
    }
  }

  const resultHasFailurePrefix = result.present &&
    typeof result.value === "string" &&
    /^(?:Error|Fault):/i.test(result.value.trimStart());
  const hasFailureSignal =
    error.value === true ||
    success.value === false ||
    (normalizedStatus !== null && FAILURE_STATUSES.has(normalizedStatus)) ||
    resultHasFailurePrefix;
  const hasSuccessSignal =
    success.value === true ||
    (normalizedStatus !== null && SUCCESS_STATUSES.has(normalizedStatus));

  if (hasFailureSignal && hasSuccessSignal) {
    return resultRecord("CONFLICTED", "CONFLICTING_EXECUTION_SIGNALS", result.present && result.value != null);
  }
  if (hasFailureSignal) {
    const reasonCode = error.value === true
      ? "EXPLICIT_ERROR_FLAG"
      : success.value === false
        ? "EXPLICIT_SUCCESS_FALSE"
        : normalizedStatus !== null && FAILURE_STATUSES.has(normalizedStatus)
          ? "FAILURE_STATUS"
          : /^Fault:/i.test(result.value.trimStart())
            ? "FAULT_PREFIX"
            : "ERROR_PREFIX";
    return resultRecord("FAILED", reasonCode, result.present && result.value != null);
  }

  if (result.present) {
    const value = result.value;
    if (typeof value === "string") {
      const normalized = value.trimStart();
      if (/^(?:Error|Fault):/i.test(normalized)) {
        return resultRecord("FAILED", /^Fault:/i.test(normalized) ? "FAULT_PREFIX" : "ERROR_PREFIX", true);
      }
      if (value.trim().length === 0) return resultRecord("RETURNED_EMPTY", "EMPTY_TEXT_RESULT", false);
      return resultRecord("RETURNED", "NORMAL_TRANSACTIONAL_RETURN", true);
    }
    if (value === null || value === undefined) {
      return resultRecord("RETURNED_EMPTY", "EMPTY_RESULT", false);
    }
    return resultRecord("RETURNED", "NORMAL_TRANSACTIONAL_RETURN", true);
  }

  if (hasSuccessSignal) return resultRecord("RETURNED_EMPTY", "SUCCESS_SIGNAL_WITHOUT_RESULT", false);
  return resultRecord("AMBIGUOUS", "NO_RECOGNIZED_EXECUTION_SIGNAL", false);
}

export { classifyToolExecution };
