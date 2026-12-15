import test, { after } from "node:test";
import assert from "node:assert/strict";
import { processManager, ProcessState } from "../src/core/ProcessManager.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

after(() => {
  processManager.destroy();
});

test("concurrent processes keep explicit parentage and out-of-order active identity", async () => {
  const gateA = deferred();
  const gateB = deferred();
  const startedA = deferred();
  const startedB = deferred();

  const taskA = processManager.spawn("async-root-A", async (pcb) => {
    startedA.resolve(pcb);
    await gateA.promise;
    return "A done";
  }, { ppid: 0 });

  const pcbA = await startedA.promise;
  const taskB = processManager.spawn("async-root-B", async (pcb) => {
    startedB.resolve(pcb);
    await gateB.promise;
    return "B done";
  }, { ppid: 0 });

  const pcbB = await startedB.promise;
  assert.equal(pcbA.ppid, 0);
  assert.equal(pcbB.ppid, 0, "a concurrent root must not inherit another task's PID");
  assert.deepEqual(processManager.getTelemetry().activePids, [pcbA.pid, pcbB.pid]);
  assert.equal(processManager.getTelemetry().currentRunningPid, pcbB.pid);

  // Complete A first, while B remains suspended. B must remain the active
  // telemetry identity; A's stale prior context must not overwrite it.
  gateA.resolve();
  assert.equal(await taskA, "A done");
  assert.deepEqual(processManager.getTelemetry().activePids, [pcbB.pid]);
  assert.equal(processManager.getTelemetry().currentRunningPid, pcbB.pid);

  gateB.resolve();
  assert.equal(await taskB, "B done");
  assert.deepEqual(processManager.getTelemetry().activePids, []);
  assert.equal(processManager.getTelemetry().currentRunningPid, null);
});

test("child parentage is explicit rather than inferred from a global async context", async () => {
  const parentGate = deferred();
  const childGate = deferred();
  const parentStarted = deferred();
  const childStarted = deferred();

  const parentTask = processManager.spawn("explicit-parent", async (parentPcb) => {
    parentStarted.resolve(parentPcb);
    await parentGate.promise;
  }, { ppid: 0 });

  const parentPcb = await parentStarted.promise;
  const childTask = processManager.spawn("explicit-child", async (childPcb) => {
    childStarted.resolve(childPcb);
    await childGate.promise;
  }, { ppid: parentPcb.pid });

  const childPcb = await childStarted.promise;
  assert.equal(childPcb.ppid, parentPcb.pid);

  parentGate.resolve();
  await parentTask;
  childGate.resolve();
  await childTask;
});

test("cancellation is a request until async execution actually settles", async () => {
  const gate = deferred();
  const started = deferred();
  let bodyResumed = false;

  const task = processManager.spawn("cancel-during-await", async (pcb, _yieldCheck, signal) => {
    started.resolve({ pcb, signal });
    await gate.promise;
    bodyResumed = true;
    // Cooperative task code should check signal.aborted before committing state.
    if (signal?.aborted) return "cooperatively-stopped";
    return "late-result";
  }, { ppid: 0 });

  const { pcb, signal } = await started.promise;
  assert.ok(signal, "managed processes must receive an AbortSignal");
  assert.equal(signal.aborted, false);

  assert.equal(processManager.kill(pcb.pid, "regression-test"), true);
  assert.equal(signal.aborted, true);
  assert.equal(
    processManager.getActiveProcesses().find((item) => item.pid === pcb.pid)?.state,
    ProcessState.TASK_CANCELLING
  );

  // The promise is still live while user code is awaiting. The manager must
  // not free the process identity or report terminal cancellation yet.
  assert.ok(processManager.getTelemetry().activePids.includes(pcb.pid));
  gate.resolve();
  await assert.rejects(task, /cancel/i);

  assert.equal(bodyResumed, true);
  const completed = processManager.getRecentProcesses().find((item) => item.pid === pcb.pid);
  assert.equal(completed.state, ProcessState.TASK_KILLED);
  assert.notEqual(completed.state, ProcessState.TASK_TERMINATED);
  assert.deepEqual(processManager.getTelemetry().activePids, []);
});
