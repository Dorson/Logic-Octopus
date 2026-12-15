import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createCortexQuestionSignature,
  CortexQuestionGate,
} from "../src/cognition/CortexQuestionGate.js";

function sdr(...words) {
  return { b: Uint32Array.from(words) };
}
function sig(overrides = {}) {
  return createCortexQuestionSignature({
    source: "Memory",
    target: "Logic",
    questionType: "entailment",
    message: "Episodic memory is faint. Verify entailment.",
    questionSdr: sdr(1, 2, 3, 4),
    contextSdr: sdr(5, 6, 7, 8),
    ...overrides,
  });
}

test("unchanged question and context are suppressed during a fixed cooldown", () => {
  let now = 0;
  const gate = new CortexQuestionGate({ windowMs: 15_000, clock: () => now });
  assert.equal(gate.shouldAsk(sig()).allowed, true);
  now = 14_999;
  const suppressed = gate.shouldAsk(sig());
  assert.equal(suppressed.allowed, false);
  assert.equal(suppressed.reason, "unchanged-question-context");
  assert.equal(suppressed.suppressedCount, 1);

  // Suppressed repeats must not slide the expiry forward indefinitely.
  now = 15_001;
  assert.equal(gate.shouldAsk(sig()).allowed, true);
  assert.equal(gate.getMetrics().suppressed, 1);
  assert.equal(gate.getMetrics().expired, 1);
});

test("changed proposal SDR or relevant context SDR triggers a fresh question", () => {
  const base = sig();
  assert.notEqual(base, sig({ questionSdr: sdr(1, 2, 3, 99) }));
  assert.notEqual(base, sig({ contextSdr: sdr(5, 6, 7, 99) }));
  assert.notEqual(base, sig({ source: "Decision" }));
  assert.notEqual(base, sig({ questionType: "contradiction" }));

  const gate = new CortexQuestionGate();
  assert.equal(gate.shouldAsk(base).allowed, true);
  assert.equal(gate.shouldAsk(sig({ questionSdr: sdr(1, 2, 3, 99) })).allowed, true);
  assert.equal(gate.shouldAsk(sig({ contextSdr: sdr(5, 6, 7, 99) })).allowed, true);
});

test("five-minute replay of identical cortex questions avoids redundant exchanges", () => {
  let now = 0;
  const gate = new CortexQuestionGate({ windowMs: 15_000, clock: () => now });
  const requests = 750; // 2.5 unchanged proposals per second for five minutes.
  let asked = 0;
  let suppressed = 0;
  for (let i = 0; i < requests; i++) {
    now = Math.round(i * 300_000 / requests);
    if (gate.shouldAsk(sig()).allowed) asked++;
    else suppressed++;
  }
  assert.ok(asked <= 21, `expected at most 21 actual questions, got ${asked}`);
  assert.equal(asked + suppressed, requests);
  assert.ok(suppressed >= 729);
});

test("bounded gate evicts the oldest completed signature and clears on teardown", () => {
  let now = 0;
  const gate = new CortexQuestionGate({ maxEntries: 2, clock: () => now });
  assert.equal(gate.shouldAsk("A").allowed, true);
  now++;
  assert.equal(gate.shouldAsk("B").allowed, true);
  now++;
  assert.equal(gate.shouldAsk("C").allowed, true);
  assert.equal(gate.getMetrics().evicted, 1);
  assert.equal(gate.getMetrics().entriesTracked, 2);
  gate.clear();
  assert.equal(gate.getMetrics().entriesTracked, 0);
});

test("all three proposal listeners gate actual question dispatch by proposal and context", async () => {
  const [episodic, selfAwareness, deduction] = await Promise.all([
    readFile(new URL("../src/agent/EpisodicMemory.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/SelfAwarenessEngine.js", import.meta.url), "utf8"),
    readFile(new URL("../src/engine/DeductionEngine.js", import.meta.url), "utf8"),
  ]);
  for (const [source, label] of [
    [episodic, "Memory"],
    [selfAwareness, "Decision"],
    [deduction, "Logic"],
  ]) {
    assert.match(source, /new CortexQuestionGate\(\{\s*windowMs:\s*15_000,\s*maxEntries:\s*512\s*\}\)/, `${label} gate must be bounded`);
    assert.match(source, /this\.questionGate\.shouldAsk\(createCortexQuestionSignature\(/, `${label} must sign the proposal and context`);
    assert.match(source, /decision\.allowed/, `${label} must use the gate decision before dispatch`);
    assert.match(source, /decision\.suppressedCount/, `${label} must account for suppressed repeats`);
    assert.match(source, /bus\.emit\("CORTEX_QUESTION"/, `${label} must dispatch a question on the allowed path`);
    assert.match(source, /bus\.emit\("CORTEX_OPINION"/, `${label} must emit a neutral opinion on the suppressed path`);
  }
  assert.ok(episodic.includes('target: "Logic"'));
  assert.ok(selfAwareness.includes('target: "Logic"'));
  assert.ok(deduction.includes('target: "Memory"'));
});
