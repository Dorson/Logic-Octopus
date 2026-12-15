import test from "node:test";
import assert from "node:assert/strict";
import { FeedDedupeTracker } from "../src/ui/FeedDedupeTracker.js";

function legacyArrayEmit(state, type, message, now) {
  const normalized = message
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const key = type + ":" + normalized;
  state.entries = state.entries.filter(item => now - item.at < 15_000);
  if (state.entries.some(item => item.key === key)) return false;
  state.entries.push({ key, at: now });
  if (state.entries.length > 32) state.entries.shift();
  return true;
}

function uniqueLetter(index) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let value = index;
  let result = "";
  do {
    result = alphabet[value % alphabet.length] + result;
    value = Math.floor(value / alphabet.length) - 1;
  } while (value >= 0);
  return "unique diagnostic " + result;
}

test("512-entry TTL map fixes duplicate leaks after more than 32 unique messages", () => {
  const tracker = new FeedDedupeTracker({ windowMs: 15_000, maxEntries: 512 });
  const legacy = { entries: [] };
  let now = 0;
  const repeated = "Cortex response confidence 0.40";

  assert.equal(legacyArrayEmit(legacy, "INTERPLAY", repeated, now), true);
  assert.equal(tracker.process("INTERPLAY", repeated, now).emit, true);

  for (let i = 0; i < 80; i++) {
    now += 100;
    const message = uniqueLetter(i);
    assert.equal(legacyArrayEmit(legacy, "META", message, now), true);
    assert.equal(tracker.process("META", message, now).emit, true);
  }

  now += 100;
  const legacyEmitsDuplicate = legacyArrayEmit(legacy, "INTERPLAY", repeated, now);
  const candidate = tracker.process("INTERPLAY", repeated, now);

  assert.equal(legacyEmitsDuplicate, true, "the old 32-entry ring leaks an exact duplicate");
  assert.equal(candidate.emit, false, "the bounded map retains the exact signature for its full TTL");
  assert.equal(tracker.getMetrics().coalescedEvents, 1);
});

test("1024-entry tracker retains a signature across 700 unique live signatures", () => {
  const tracker = new FeedDedupeTracker({ windowMs: 15_000, maxEntries: 1_024 });
  let now = 0;
  const repeated = "Cortex confidence 0.50";

  assert.equal(tracker.process("INTERPLAY", repeated, now).emit, true);
  for (let i = 0; i < 700; i++) {
    now += 10;
    assert.equal(
      tracker.process("META", uniqueLetter(1_000 + i), now).emit,
      true
    );
  }

  now += 10;
  const duplicate = tracker.process("INTERPLAY", repeated, now);
  const metrics = tracker.getMetrics();

  assert.equal(duplicate.emit, false, "the first signature must remain tracked beyond the measured 572-signature peak");
  assert.equal(metrics.entriesTracked, 701);
  assert.equal(metrics.evictedEntries, 0);
  assert.equal(metrics.coalescedEvents, 1);
});

test("suppressed bursts summarize whitespace-equivalent exact content", () => {
  const tracker = new FeedDedupeTracker({ windowMs: 15_000, maxEntries: 32 });
  assert.equal(tracker.process("INTERPLAY", "Logic confidence 0.40", 0).emit, true);
  assert.equal(tracker.process("INTERPLAY", "Logic  confidence 0.40", 1_000).emit, false);
  assert.equal(tracker.process("INTERPLAY", "Logic confidence  0.40", 2_000).emit, false);

  const next = tracker.process("SYS", "new event after window", 15_001);
  assert.equal(next.emit, true);
  assert.equal(next.summaries.length, 1);
  assert.match(next.summaries[0].message, /suppressed 2 repeated entries/);
  assert.ok(next.summaries[0].message.includes("Logic confidence 0.40"));
});

test("numeric confidence changes and case-sensitive paths remain distinct", () => {
  const tracker = new FeedDedupeTracker();
  assert.equal(tracker.process("INTERPLAY", "Logical confidence: 0.40", 0).emit, true);
  assert.equal(tracker.process("INTERPLAY", "Logical confidence: 0.44", 1).emit, true);
  assert.equal(tracker.process("VFS", "File saved: /memory/Alpha.txt", 2).emit, true);
  assert.equal(tracker.process("VFS", "File saved: /memory/alpha.txt", 3).emit, true);
  assert.equal(tracker.getMetrics().coalescedEvents, 0);
});
test("errors, warnings and thought-chain messages are never compacted", () => {
  const tracker = new FeedDedupeTracker();
  for (const type of ["ERR", "WARN", "THK_CHAIN"]) {
    assert.equal(tracker.process(type, "same urgent message", 0).emit, true);
    assert.equal(tracker.process(type, "same urgent message", 1).emit, true);
  }
  assert.equal(tracker.getMetrics().coalescedEvents, 0);
});

test("the signature map stays bounded and summarizes a repeated entry on capacity eviction", () => {
  const tracker = new FeedDedupeTracker({ windowMs: 60_000, maxEntries: 3 });
  tracker.process("INTERPLAY", "repeat me 0.40", 0);
  tracker.process("INTERPLAY", "repeat   me 0.40", 1);
  tracker.process("META", "unique one", 2);
  tracker.process("META", "unique two", 3);
  const overflow = tracker.process("META", "unique three", 4);

  assert.equal(tracker.getMetrics().entriesTracked, 3);
  assert.equal(tracker.getMetrics().evictedEntries, 1);
  assert.equal(overflow.summaries.length, 1);
  assert.match(overflow.summaries[0].message, /suppressed 1 repeated entries/);
  assert.match(overflow.summaries[0].message, /dedupe capacity reached/);
});

test("flush emits pending suppression summaries and clears bounded state", () => {
  const tracker = new FeedDedupeTracker();
  tracker.process("INTERPLAY", "question", 0);
  tracker.process("INTERPLAY", "question", 1);
  const summaries = tracker.flush(2);

  assert.equal(summaries.length, 1);
  assert.match(summaries[0].message, /suppressed 1 repeated entries/);
  assert.equal(tracker.getMetrics().entriesTracked, 0);
});
