import test from "node:test";
import assert from "node:assert/strict";
import { CognitiveLogCoalescer } from "../src/cognition/CognitiveLogCoalescer.js";

test("first occurrence remains visible; repeats are summarized with their count", () => {
  let now = 0;
  const coalescer = new CognitiveLogCoalescer({ windowMs: 30_000, clock: () => now });
  const message = '[Logic] cortex responded with confidence 0.40: "Logical coherence score: 0.40"';

  assert.deepEqual(coalescer.push("opinion:Logic:0.40", message, "hypothesis A"), [message]);
  now = 1_000;
  assert.deepEqual(coalescer.push("opinion:Logic:0.40", message, "hypothesis B"), []);
  now = 12_000;
  assert.deepEqual(coalescer.push("opinion:Logic:0.40", message, "hypothesis C"), []);
  now = 30_001;
  const summary = coalescer.push("opinion:Logic:0.40", message, "hypothesis D");

  assert.equal(summary.length, 1);
  assert.match(summary[0], /3 identical events/);
  assert.match(summary[0], /First context: "hypothesis A"/);
  assert.match(summary[0], /Latest context: "hypothesis D"/);
  assert.equal(coalescer.getMetrics().eventsSeen, 4);
  assert.equal(coalescer.getMetrics().rawMessagesEmitted, 1);
  assert.equal(coalescer.getMetrics().coalescedEvents, 3);
  assert.equal(coalescer.getMetrics().summaryMessagesEmitted, 1);
});

test("different message content and sources are never coalesced together", () => {
  const coalescer = new CognitiveLogCoalescer({ clock: () => 10 });
  assert.equal(coalescer.push("opinion:Logic", "Logic says A").length, 1);
  assert.equal(coalescer.push("opinion:Memory", "Memory says A").length, 1);
  assert.equal(coalescer.push("opinion:Logic", "Logic says B").length, 1);
  assert.equal(coalescer.getMetrics().coalescedEvents, 0);
  assert.equal(coalescer.getMetrics().rawMessagesEmitted, 3);
});

test("flush emits a final summary for suppressed events and clears bounded state", () => {
  let now = 0;
  const coalescer = new CognitiveLogCoalescer({ windowMs: 60_000, maxEntries: 3, clock: () => now });
  coalescer.push("a", "A");
  coalescer.push("a", "A", "context 1");
  coalescer.push("b", "B");
  coalescer.push("c", "C");
  coalescer.push("d", "D"); // Evicts A and emits its pending summary.

  assert.equal(coalescer.getMetrics().entriesTracked, 3);
  assert.equal(coalescer.getMetrics().evictedEntries, 1);
  assert.equal(coalescer.getMetrics().summaryMessagesEmitted, 1);
  assert.equal(coalescer.flush().length, 0);
  assert.equal(coalescer.getMetrics().entriesTracked, 0);
});

test("a 5-minute replay of repeated cortex templates sharply reduces display rows", () => {
  let now = 0;
  const coalescer = new CognitiveLogCoalescer({ windowMs: 30_000, clock: () => now });
  const volumes = [214, 214, 214, 210, 210, 153];
  const replay = volumes.flatMap((count, keyIndex) =>
    Array.from({ length: count }, (_, occurrence) => ({
      at: Math.floor((occurrence / Math.max(1, count - 1)) * 300_000) + keyIndex,
      keyIndex,
      occurrence,
    }))
  ).sort((a, b) => a.at - b.at);
  let inputEvents = 0;
  let outputRows = 0;

  for (const event of replay) {
    now = event.at;
    const emitted = coalescer.push(
      "cortex-template-" + event.keyIndex,
      "Cortex " + event.keyIndex + " repeated response template",
      "proposal-" + event.occurrence
    );
    inputEvents++;
    outputRows += emitted.length;
  }
  outputRows += coalescer.flush().length;

  const metrics = coalescer.getMetrics();
  assert.equal(metrics.eventsSeen, inputEvents);
  assert.equal(metrics.eventsSeen, metrics.rawMessagesEmitted + metrics.coalescedEvents);
  assert.ok(metrics.coalescedEvents > 1_000);
  assert.ok(outputRows < inputEvents * 0.2, outputRows + " output rows from " + inputEvents + " events");
});
