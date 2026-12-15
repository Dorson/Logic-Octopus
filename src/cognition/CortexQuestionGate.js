function monotonicNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function vectorWords(sdr) {
  const bits = sdr && sdr.b;
  if (!bits || typeof bits.length !== "number") return null;
  return Array.from(bits, value => {
    const number = Number(value);
    return Number.isFinite(number) ? number >>> 0 : null;
  });
}

/**
 * Exact signature for a repeated cortex question. Wording alone is not enough:
 * both the proposal SDR and the context SDR must remain unchanged.
 */
export function createCortexQuestionSignature({
  source = "",
  target = "",
  questionType = "",
  message = "",
  questionSdr = null,
  contextSdr = null,
} = {}) {
  return JSON.stringify({
    version: 1,
    source: String(source),
    target: String(target),
    questionType: String(questionType),
    message: String(message),
    question: vectorWords(questionSdr),
    context: vectorWords(contextSdr),
  });
}

/**
 * Synchronous, bounded TTL gate for question/answer exchanges on the cognitive
 * event bus. It never caches or reuses an answer; suppressed repeats are
 * replaced by an explicit neutral opinion from the asking cortex.
 */
export class CortexQuestionGate {
  constructor({ windowMs = 15_000, maxEntries = 512, clock = monotonicNow } = {}) {
    if (!Number.isFinite(windowMs) || windowMs < 1) {
      throw new TypeError("windowMs must be a positive finite number");
    }
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new TypeError("maxEntries must be a positive integer");
    }
    if (typeof clock !== "function") {
      throw new TypeError("clock must be a function");
    }
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
    this.clock = clock;
    this.entries = new Map();
    this.metrics = { requests: 0, allowed: 0, suppressed: 0, expired: 0, evicted: 0 };
  }

  shouldAsk(signature) {
    const key = String(signature ?? "");
    if (!key) throw new TypeError("question signature must be non-empty");
    const now = this.clock();
    if (!Number.isFinite(now)) throw new TypeError("clock must return a finite number");
    this.metrics.requests++;

    const previous = this.entries.get(key);
    if (previous !== undefined) {
      const elapsed = now - previous;
      if (elapsed >= 0 && elapsed < this.windowMs) {
        // A suppressed repeat must not extend the cooldown. Otherwise a
        // continuously repeated question can keep itself suppressed forever.
        this.metrics.suppressed++;
        return {
          allowed: false,
          reason: "unchanged-question-context",
          suppressedCount: this.metrics.suppressed,
        };
      }

      // Expired (or clock-reset) signatures start a fresh fixed window.
      this.entries.delete(key);
      this.metrics.expired++;
    }

    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
        this.metrics.evicted++;
      }
    }
    this.entries.set(key, now);
    this.metrics.allowed++;
    return { allowed: true, reason: null, suppressedCount: this.metrics.suppressed };
  }

  clear() {
    this.entries.clear();
  }

  getMetrics() {
    return {
      ...this.metrics,
      entriesTracked: this.entries.size,
      windowMs: this.windowMs,
      maxEntries: this.maxEntries,
    };
  }
}
