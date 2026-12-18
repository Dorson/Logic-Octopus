import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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


test("full-app soak instruments scheduler, detached tools, and synchronous VFS listing", async () => {
  const source = await readFile(new URL("./async_execution_lifecycle_soak.mjs", import.meta.url), "utf8");
  assert.match(source, /task\.executeFn = function\(\.\.\.args\)/);
  assert.match(source, /taskName = "tool:" \+ String\(name/);
  assert.match(source, /VFS\.list = function\(prefix = "\/"\)/);
  assert.match(source, /navigator\.sendBeacon\(beaconUrl, payload\)/);
  assert.match(source, /keepalive: true/);
  assert.match(source, /send\("heartbeat", "eventLoop"/);
  assert.match(source, /eventLoopHeartbeatIntervalMs: 250/);
  assert.match(source, /schedulerTaskBeaconDiagnostics/);
  assert.match(source, /cdpSession\.send\("Debugger\.pause"\)/);
  assert.match(source, /summarizeDebuggerPause\(paused\)/);
  assert.match(source, /Debugger\.evaluateOnCallFrame/);
  assert.match(source, /pausedFrameState/);
  assert.match(source, /runnableQueueDepth/);
});


test("beacon summary separates event-loop heartbeats from task ownership", () => {
  const events = [
    { phase: "start", task: "autonomic", executionId: 1, receivedAt: 100 },
    { phase: "heartbeat", task: "eventLoop", executionId: "hb-1", receivedAt: 110 },
    { phase: "end", task: "autonomic", executionId: 1, receivedAt: 120 },
    { phase: "heartbeat", task: "eventLoop", executionId: "hb-2", receivedAt: 130 },
    { phase: "start", task: "metaReasoning", executionId: 2, receivedAt: 140 },
  ];
  const summary = summarizeSchedulerTaskBeacons(events);

  assert.equal(summary.heartbeatCount, 2);
  assert.equal(summary.lastHeartbeat.executionId, "hb-2");
  assert.equal(summary.outstandingCount, 1);
  assert.equal(summary.outstandingExecutions[0].task, "metaReasoning");
  assert.equal(summary.lastTaskEvents.length, 3);
  assert.equal(summary.lastHeartbeatEvents.length, 2);
});
