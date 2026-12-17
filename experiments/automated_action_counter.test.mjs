import test from "node:test";
import assert from "node:assert/strict";
import { bus } from "../src/bus.js";
import { recordAutomatedAction } from "../src/agent/AutomatedActionCounter.js";

test("every automated action source increments the shared counter and emits one event", (t) => {
  const agent = { autoActCount: 0 };
  const events = [];
  const off = bus.on("SYS_ACTION_COUNTER", (event) => events.push(event));
  t.after(off);

  assert.equal(recordAutomatedAction(agent, "action_stream"), 1);
  assert.equal(recordAutomatedAction(agent, "reasoning_engine"), 2);
  assert.equal(recordAutomatedAction(agent, "command_processor"), 3);
  assert.equal(agent.autoActCount, 3);

  assert.deepEqual(events.map((event) => [event.count, event.source]), [
    [1, "action_stream"],
    [2, "reasoning_engine"],
    [3, "command_processor"],
  ]);
});

test("counter repairs invalid prior state and saturates at the safe integer limit", (t) => {
  const events = [];
  const off = bus.on("SYS_ACTION_COUNTER", (event) => events.push(event));
  t.after(off);

  const invalidAgent = { autoActCount: -12 };
  assert.equal(recordAutomatedAction(invalidAgent, "repair"), 1);
  assert.equal(invalidAgent.autoActCount, 1);

  const maxAgent = { autoActCount: Number.MAX_SAFE_INTEGER };
  assert.equal(recordAutomatedAction(maxAgent, "saturated"), Number.MAX_SAFE_INTEGER);
  assert.equal(maxAgent.autoActCount, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(events.map((event) => event.count), [1, Number.MAX_SAFE_INTEGER]);
});

test("null agents are harmless and do not emit phantom action events", (t) => {
  let eventCount = 0;
  const off = bus.on("SYS_ACTION_COUNTER", () => { eventCount++; });
  t.after(off);

  assert.equal(recordAutomatedAction(null, "missing-agent"), null);
  assert.equal(eventCount, 0);
});
