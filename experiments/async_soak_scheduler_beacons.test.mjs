import test from "node:test";
import assert from "node:assert/strict";
import {
  createSchedulerBeaconCollector,
  summarizeSchedulerTaskBeacons,
} from "./async_soak_scheduler_beacons.mjs";

test("Node-side collector records task start/end while retaining a bounded event list", async (t) => {
  const collector = await createSchedulerBeaconCollector({ maxEvents: 4 });
  t.after(() => collector.close());

  for (const [phase, executionId] of [
    ["start", 1], ["end", 1],
    ["start", 2], ["reject", 2],
    ["start", 3], ["throw", 3],
  ]) {
    const response = await fetch(collector.url, {
      method: "POST",
      body: JSON.stringify({ phase, task: "autonomic", executionId, pageTimestamp: 123 }),
    });
    assert.equal(response.status, 204);
  }

  const summary = collector.snapshot();
  assert.equal(collector.events.length, 4);
  assert.equal(summary.startCount, 2);
  assert.equal(summary.endCount, 0);
  assert.equal(summary.rejectCount, 1);
  assert.equal(summary.throwCount, 1);
  assert.equal(summary.outstandingCount, 0);
});

test("beacon summary identifies the last task entered without a matching completion", () => {
  const summary = summarizeSchedulerTaskBeacons([
    { phase: "start", task: "autonomic", executionId: 1 },
    { phase: "end", task: "autonomic", executionId: 1 },
    { phase: "start", task: "verifyAndRepairECC", executionId: 2 },
  ]);
  assert.equal(summary.outstandingCount, 1);
  assert.equal(summary.outstandingExecutions[0].task, "verifyAndRepairECC");
  assert.equal(summary.outstandingExecutions[0].executionId, 2);
});

test("beacon receiver rejects malformed payloads and unrelated routes", async (t) => {
  const collector = await createSchedulerBeaconCollector();
  t.after(() => collector.close());
  const missing = await fetch(collector.url, { method: "POST", body: "not-json" });
  assert.equal(missing.status, 400);
  const route = await fetch(collector.url.replace("/scheduler-task", "/other"), { method: "POST", body: "{}" });
  assert.equal(route.status, 404);
  assert.equal(collector.events.length, 0);
});
