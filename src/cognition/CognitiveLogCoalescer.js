function monotonicNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function compactContext(value) {
  if (value === null || value === undefined) return "";
  const text = String(value)
    .replaceAll("\r", " ")
    .replaceAll("\n", " ")
    .replaceAll("\t", " ")
    .split(" ")
    .filter(Boolean)
    .join(" ");
  return text.length > 160 ? text.slice(0, 157) + "..." : text;
}

/**
 * Coalesces only identical presentation logs. Cognitive opinions, questions,
 * answers, event delivery, and consensus calculations are never suppressed.
 */
export class CognitiveLogCoalescer {
  constructor({ windowMs = 30_000, maxEntries = 256, clock = monotonicNow } = {}) {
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
    this.metrics = {
      eventsSeen: 0,
      rawMessagesEmitted: 0,
      coalescedEvents: 0,
      summaryMessagesEmitted: 0,
      evictedEntries: 0,
    };
  }

  push(key, message, context = "") {
    const categoryKey = String(key ?? "");
    const normalizedMessage = String(message ?? "");
    if (!categoryKey || !normalizedMessage) return [];

    // Message text is part of identity: a changing response must never be
    // swallowed just because its source/category matches a prior event.
    const normalizedKey = categoryKey + String.fromCharCode(0) + normalizedMessage;
    const now = this.clock();
    if (!Number.isFinite(now)) throw new TypeError("clock must return a finite number");
    this.metrics.eventsSeen++;

    const entry = this.entries.get(normalizedKey);
    if (entry) {
      // Refresh LRU position without changing the original display wording.
      this.entries.delete(normalizedKey);
      this.entries.set(normalizedKey, entry);
      entry.suppressedCount++;
      entry.lastAt = now;
      entry.lastContext = compactContext(context) || entry.lastContext;
      this.metrics.coalescedEvents++;

      if (now - entry.windowStartedAt < this.windowMs) return [];

      const summary = this._buildSummary(entry, now);
      entry.windowStartedAt = now;
      entry.suppressedCount = 0;
      entry.firstContext = entry.lastContext;
      entry.lastContext = "";
      this.metrics.summaryMessagesEmitted++;
      return [summary];
    }

    const output = [];
    if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      const oldestEntry = this.entries.get(oldestKey);
      if (oldestEntry && oldestEntry.suppressedCount > 0) {
        output.push(this._buildSummary(oldestEntry, now));
        this.metrics.summaryMessagesEmitted++;
      }
      this.entries.delete(oldestKey);
      this.metrics.evictedEntries++;
    }

    const initialContext = compactContext(context);
    this.entries.set(normalizedKey, {
      message: normalizedMessage,
      windowStartedAt: now,
      lastAt: now,
      suppressedCount: 0,
      firstContext: initialContext,
      lastContext: initialContext,
    });
    this.metrics.rawMessagesEmitted++;
    output.push(normalizedMessage);
    return output;
  }

  _buildSummary(entry, now) {
    const durationMs = Math.max(0, Math.round(now - entry.windowStartedAt));
    const firstContext = entry.firstContext
      ? ' First context: "' + entry.firstContext + '".'
      : "";
    const lastContext = entry.lastContext
      ? ' Latest context: "' + entry.lastContext + '".'
      : "";
    return "[COALESCED] " + entry.suppressedCount +
      " identical events over " + durationMs + "ms: " + entry.message + "." +
      firstContext + lastContext;
  }

  flush() {
    const output = [];
    const now = this.clock();
    for (const entry of this.entries.values()) {
      if (entry.suppressedCount <= 0) continue;
      output.push(this._buildSummary(entry, now));
      this.metrics.summaryMessagesEmitted++;
      entry.suppressedCount = 0;
      entry.windowStartedAt = now;
      entry.firstContext = "";
      entry.lastContext = "";
    }
    this.entries.clear();
    return output;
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
