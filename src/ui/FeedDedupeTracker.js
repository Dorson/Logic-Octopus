const DEFAULT_WINDOW_MS = 15_000;
const DEFAULT_MAX_ENTRIES = 1_024;

function monotonicNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function normalizeMessage(type, message) {
  let normalized = message
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  if (normalized.startsWith("dreaming: discovered conceptual bridge!")) {
    normalized = "dreaming: discovered conceptual bridge!";
  } else if (type === "VFS" && normalized.startsWith("file saved to vfs:")) {
    normalized = "vfs:file saved to vfs";
  } else if (
    type === "INTERPLAY" &&
    normalized.includes("weakly entailed; lacks contextual support")
  ) {
    normalized = "interplay:weakly entailed";
  } else if (normalized.startsWith("tot path discovered:")) {
    normalized = "tot:path discovered";
  }

  return String(type) + ":" + normalized;
}

/**
 * Bounded, time-aware presentation deduper for the terminal feed.
 *
 * The previous 32-entry array could not retain signatures for the full
 * 15-second window under high-cardinality feed traffic. This insertion-ordered
 * Map preserves the TTL for up to maxEntries signatures and turns suppressed
 * repeats into explicit summary rows. SYS_LOG delivery and cognitive state are
 * never modified.
 */
export class FeedDedupeTracker {
  constructor({
    windowMs = DEFAULT_WINDOW_MS,
    maxEntries = DEFAULT_MAX_ENTRIES,
    clock = monotonicNow,
  } = {}) {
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

  process(type, message, now = this.clock()) {
    const timestamp = Number.isFinite(now) ? now : this.clock();
    const summaries = this._expire(timestamp);
    this.metrics.eventsSeen++;

    if (
      type === "ERR" ||
      type === "WARN" ||
      type === "THK_CHAIN" ||
      typeof message !== "string"
    ) {
      this.metrics.rawMessagesEmitted++;
      return { emit: true, summaries };
    }

    const key = normalizeMessage(type, message);
    const existing = this.entries.get(key);
    if (existing && timestamp - existing.firstAt < this.windowMs) {
      existing.suppressedCount++;
      existing.lastAt = timestamp;
      existing.latestMessage = message;
      this.metrics.coalescedEvents++;
      return { emit: false, summaries };
    }

    this.entries.set(key, {
      type,
      firstAt: timestamp,
      lastAt: timestamp,
      latestMessage: message,
      suppressedCount: 0,
    });
    this.metrics.rawMessagesEmitted++;

    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      this.metrics.evictedEntries++;
      const summary = this._summarize(oldest, "dedupe capacity reached");
      if (summary) {
        summaries.push(summary);
        this.metrics.summaryMessagesEmitted++;
      }
    }

    return { emit: true, summaries };
  }

  flush(now = this.clock()) {
    const timestamp = Number.isFinite(now) ? now : this.clock();
    const summaries = [];
    for (const entry of this.entries.values()) {
      const summary = this._summarize(entry, "feed flush", timestamp);
      if (summary) {
        summaries.push(summary);
        this.metrics.summaryMessagesEmitted++;
      }
    }
    this.entries.clear();
    return summaries;
  }

  _expire(now) {
    const summaries = [];
    for (const [key, entry] of this.entries) {
      if (now - entry.firstAt < this.windowMs) break;
      this.entries.delete(key);
      const summary = this._summarize(entry, "time window elapsed", now);
      if (summary) {
        summaries.push(summary);
        this.metrics.summaryMessagesEmitted++;
      }
    }
    return summaries;
  }

  _summarize(entry, reason, now = entry.lastAt) {
    if (!entry || entry.suppressedCount < 1) return null;
    const latest = entry.latestMessage.replace(/\s+/g, " ").trim().slice(0, 150);
    const durationMs = Math.max(0, Math.round(now - entry.firstAt));
    return {
      type: entry.type,
      message:
        "Feed compaction: suppressed " + entry.suppressedCount +
        " repeated entries (" + reason + "; span " + durationMs +
        "ms). Latest sample: " + latest,
    };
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
