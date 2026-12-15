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
  try {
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
  } finally {
    gateA.resolve();
    gateB.resolve();
    await Promise.allSettled([taskA, taskB]);
  }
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
  try {
    assert.equal(childPcb.ppid, parentPcb.pid);
  } finally {
    parentGate.resolve();
    childGate.resolve();
    await Promise.allSettled([parentTask, childTask]);
  }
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
  try {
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
  } finally {
    gate.resolve();
    await Promise.allSettled([task]);
  }
});

test("freeze detector keeps concurrent process labels until each token ends", async () => {
  const { FreezeDetector } = await import("../src/core/FreezeDetector.js");
  const detector = new FreezeDetector();
  const tokenA = detector.startProcess("freeze-A");
  const tokenB = detector.startProcess("freeze-B");

  assert.match(detector.currentProcess, /freeze-A/);
  assert.match(detector.currentProcess, /freeze-B/);
  detector.markCheckpoint("B_WAITING", tokenB);
  assert.equal(detector.currentCheckpoint, "B_WAITING");

  detector.endProcess(tokenA);
  assert.doesNotMatch(detector.currentProcess || "", /freeze-A/);
  assert.match(detector.currentProcess || "", /freeze-B/);

  detector.endProcess(tokenB);
  assert.equal(detector.currentProcess, null);
  assert.equal(detector.activeProcesses.size, 0);
  detector.destroy();
});


test("scheduler never overlaps a timed-out task with its late original execution", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };

  const gate = deferred();
  let scheduler;
  try {
    const schedulerModule = await import("../src/agent/AutonomousScheduler.js");
    const vmModule = await import("../src/core/VM.js");
    vmModule.VM.ch?.port1?.unref?.();
    vmModule.VM.ch?.port2?.unref?.();
    const agent = {
      state: "ONLINE",
      curiosity: 0.5,
      boredom: 0,
      metaprocess: {
        goalManager: { taskQueue: [{}] },
        metrics: { load: 0.2, novelty: 0.5, surprise: 0.5 }
      }
    };
    scheduler = new schedulerModule.AutonomousScheduler(agent);

    let calls = 0;
    let observedSignal;
    scheduler.registerTask("async-timeout-race", 1, async (signal) => {
      calls += 1;
      observedSignal = signal;
      await gate.promise;
      return "late result";
    }, { category: "cognition", priority: 10000, maxTimeoutMs: 10 });
    scheduler.tasks[0].lastRun = performance.now() - 10000;

    await scheduler.orchestrate();
    assert.equal(calls, 1, "first orchestration should launch exactly one invocation");
    assert.ok(observedSignal, "scheduler should pass an AbortSignal to task code");
    assert.equal(observedSignal.aborted, true, "watchdog should request cooperative cancellation");
    assert.ok(scheduler.tasks[0].activeExecution, "timed-out Promise must remain attached to its task");

    await scheduler.orchestrate();
    assert.equal(calls, 1, "a later tick must not re-launch a still-live timed-out Promise");

    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(scheduler.tasks[0].activeExecution, null, "task becomes eligible only after original Promise settlement");
    assert.equal(scheduler.getMetrics().tasks[0].inFlight, false);
  } finally {
    gate.resolve();
    scheduler?.destroy();
    globalThis.setInterval = originalSetInterval;
  }
});


test("scheduler unregister waits for a live execution to settle before marking it killed", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  const gate = deferred();
  const started = deferred();
  let scheduler;
  try {
    const { AutonomousScheduler } = await import("../src/agent/AutonomousScheduler.js");
    const { VM } = await import("../src/core/VM.js");
    VM.ch?.port1?.unref?.();
    VM.ch?.port2?.unref?.();
    scheduler = new AutonomousScheduler({
      state: "ONLINE",
      curiosity: 0.5,
      boredom: 0,
      metaprocess: { goalManager: { taskQueue: [{}] }, metrics: { load: 0.2, novelty: 0.5, surprise: 0.5 } }
    });
    let signal;
    scheduler.registerTask("unregister-live-task", 1, async (abortSignal) => {
      signal = abortSignal;
      started.resolve();
      await gate.promise;
      return "late result";
    }, { category: "cognition", priority: 10000, maxTimeoutMs: 1000 });
    scheduler.tasks[0].lastRun = performance.now() - 10000;

    const orchestration = scheduler.orchestrate();
    await started.promise;
    const task = scheduler.tasks[0];
    const pcb = processManager.getActiveProcesses().find((item) => item.pid === task.pid);
    scheduler.unregisterTask("unregister-live-task");
    assert.equal(signal.aborted, true);
    assert.equal(processManager.getActiveProcesses().find((item) => item.pid === task.pid)?.state, ProcessState.TASK_CANCELLING);
    assert.ok(pcb);

    gate.resolve();
    await orchestration;
    assert.equal(processManager.getActiveProcesses().find((item) => item.pid === task.pid)?.state, ProcessState.TASK_KILLED);
  } finally {
    gate.resolve();
    scheduler?.destroy();
    globalThis.setInterval = originalSetInterval;
  }
});


test("a stale freeze checkpoint token cannot overwrite another active process checkpoint", async () => {
  const { FreezeDetector } = await import("../src/core/FreezeDetector.js");
  const detector = new FreezeDetector();
  const liveToken = detector.startProcess("live-process");
  const staleToken = "freeze-process-stale";
  detector.markCheckpoint("LIVE_WAITING", liveToken);
  assert.equal(detector.markCheckpoint("STALE_SHOULD_NOT_WIN", staleToken), false);
  assert.equal(detector.activeProcesses.get(liveToken).checkpoint, "LIVE_WAITING");
  assert.equal(detector.currentCheckpoint, "LIVE_WAITING");
  detector.endProcess(liveToken);
  detector.destroy();
});


test("VM admission control also bounds promises returned by non-async functions", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  const { ComputroniumVM } = await import("../src/core/VM.js");
  const vm = new ComputroniumVM();
  vm.ch?.port1?.unref?.();
  vm.ch?.port2?.unref?.();
  vm.maxAsyncConcurrency = 1;

  let resolveFirst;
  let secondCalls = 0;
  const first = new Promise((resolve) => { resolveFirst = resolve; });
  try {
    vm.schedule(() => first, "thenable-first");
    await vm.loop();
    assert.equal(vm.activeAsyncCount, 1);

    // This function is not declared async, but returns a Promise.
    vm.schedule(() => {
      secondCalls += 1;
      return Promise.resolve("second");
    }, "thenable-second");
    await vm.loop();
    assert.equal(secondCalls, 0, "a non-async function must not bypass the concurrency ceiling");
    assert.equal(vm.asyncWaitQueue.length, 1);
    assert.equal(vm.running, false, "VM should park rather than poll while every task awaits admission");

    resolveFirst("first");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(vm.activeAsyncCount, 0);
    assert.ok(
      secondCalls === 1 || vm.q.length > 0,
      "settlement should restart the parked loop or leave the queued task ready"
    );

    await vm.loop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(secondCalls, 1);
    assert.equal(vm.activeAsyncCount, 0);
  } finally {
    resolveFirst("cleanup");
    vm.ch?.port1?.close?.();
    vm.ch?.port2?.close?.();
    globalThis.setInterval = originalSetInterval;
  }
});


test("worker pool serializes each worker and dispatches queued jobs after settlement", async () => {
  const originalWorker = globalThis.Worker;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSetInterval = globalThis.setInterval;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const createdWorkers = [];

  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.messages = [];
      this.terminated = false;
      createdWorkers.push(this);
    }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
    complete(index = 0, result = "ok") {
      const message = this.messages[index];
      this.onmessage?.({ data: { id: message.id, result, success: true } });
    }
  }

  globalThis.Worker = FakeWorker;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hardwareConcurrency: 2 } });
  URL.createObjectURL = () => "blob:fake-worker";
  URL.revokeObjectURL = () => {};

  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    vm.workerTaskTimeoutMs = 1000;

    const first = vm.runHeavyTask("worker-first", { n: 1 }, (payload) => payload.n);
    const second = vm.runHeavyTask("worker-second", { n: 2 }, (payload) => payload.n);
    assert.equal(createdWorkers.length, 1);
    assert.equal(createdWorkers[0].messages.length, 1, "one active task per worker");
    assert.equal(vm.workerQueue.length, 1, "second task remains in bounded host queue");

    createdWorkers[0].complete(0, 1);
    assert.equal(await first, 1);
    assert.equal(createdWorkers[0].messages.length, 2, "second task dispatches after first settles");
    createdWorkers[0].complete(1, 2);
    assert.equal(await second, 2);
    assert.equal(vm.workerQueue.length, 0);
    assert.equal(vm.workerCallbacks.size, 0);
  } finally {
    vm?.workerPool?.forEach((record) => record.worker.terminate());
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.Worker = originalWorker;
    globalThis.setInterval = originalSetInterval;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});

test("worker error rejects its owned task and replaces the failed worker", async () => {
  const originalWorker = globalThis.Worker;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSetInterval = globalThis.setInterval;
  const originalCreateObjectURL = URL.createObjectURL;
  const createdWorkers = [];

  class FakeWorker {
    constructor() {
      this.messages = [];
      this.terminated = false;
      createdWorkers.push(this);
    }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
  }

  globalThis.Worker = FakeWorker;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hardwareConcurrency: 2 } });
  URL.createObjectURL = () => "blob:fake-worker";

  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    const failing = vm.runHeavyTask("worker-failure", {}, () => "fallback");
    const healthy = vm.runHeavyTask("worker-after-failure", {}, () => "fallback");
    const failedWorker = createdWorkers[0];
    failedWorker.onerror?.({ message: "simulated worker crash" });
    await assert.rejects(failing, /simulated worker crash/i);
    assert.equal(failedWorker.terminated, true);
    assert.equal(createdWorkers.length, 2, "failed worker should be replaced");
    assert.equal(createdWorkers[1].messages.length, 1, "queued task should dispatch to replacement");
    const message = createdWorkers[1].messages[0];
    createdWorkers[1].onmessage?.({ data: { id: message.id, result: "healthy", success: true } });
    assert.equal(await healthy, "healthy");
    assert.equal(vm.workerCallbacks.size, 0);
  } finally {
    vm?.workerPool?.forEach((record) => record.worker.terminate());
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.Worker = originalWorker;
    globalThis.setInterval = originalSetInterval;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    URL.createObjectURL = originalCreateObjectURL;
  }
});

test("worker timeout terminates the stuck worker and rejects instead of leaking a Promise", async () => {
  const originalWorker = globalThis.Worker;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSetInterval = globalThis.setInterval;
  const originalCreateObjectURL = URL.createObjectURL;
  const createdWorkers = [];

  class FakeWorker {
    constructor() { this.messages = []; this.terminated = false; createdWorkers.push(this); }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
  }

  globalThis.Worker = FakeWorker;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hardwareConcurrency: 2 } });
  URL.createObjectURL = () => "blob:fake-worker";

  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    const pending = vm.runHeavyTask("worker-timeout", {}, () => "fallback", { timeoutMs: 5 });
    await assert.rejects(pending, /timed out/i);
    assert.equal(createdWorkers[0].terminated, true);
    assert.ok(vm.workerPool.length > 0, "timeout should preserve the pool with a replacement worker");
    assert.equal(vm.workerCallbacks.size, 0);
  } finally {
    vm?.workerPool?.forEach((record) => record.worker.terminate());
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.Worker = originalWorker;
    globalThis.setInterval = originalSetInterval;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    URL.createObjectURL = originalCreateObjectURL;
  }
});


test("ProcessManager kill cancels the exact active scheduler execution", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  const gate = deferred();
  let scheduler;
  try {
    const { AutonomousScheduler } = await import("../src/agent/AutonomousScheduler.js");
    const { VM } = await import("../src/core/VM.js");
    VM.ch?.port1?.unref?.();
    VM.ch?.port2?.unref?.();
    scheduler = new AutonomousScheduler({
      state: "ONLINE",
      curiosity: 0.5,
      boredom: 0,
      metaprocess: { goalManager: { taskQueue: [{}] }, metrics: { load: 0.2, novelty: 0.5, surprise: 0.5 } }
    });
    let signal;
    scheduler.registerTask("externally-killed-task", 1, async (abortSignal) => {
      signal = abortSignal;
      await gate.promise;
      return "late result";
    }, { category: "cognition", priority: 10000, maxTimeoutMs: 1000 });
    scheduler.tasks[0].lastRun = performance.now() - 10000;

    const orchestration = scheduler.orchestrate();
    while (!signal) await Promise.resolve();
    const task = scheduler.tasks[0];
    const pid = task.pid;
    assert.ok(processManager.getTelemetry().activePids.includes(pid));

    assert.equal(processManager.kill(pid, "external cancellation"), true);
    assert.equal(signal.aborted, true);
    assert.equal(processManager.getActiveProcesses().find((item) => item.pid === pid)?.state, ProcessState.TASK_CANCELLING);

    gate.resolve();
    await orchestration;
    assert.equal(processManager.getActiveProcesses().find((item) => item.pid === pid)?.state, ProcessState.TASK_KILLED);
    assert.equal(task.disabled, true, "an externally killed scheduled task must not be automatically restarted");
    assert.equal(task.runCount, 0, "cancelled execution must not be credited as successful work");
  } finally {
    gate.resolve();
    scheduler?.destroy();
    globalThis.setInterval = originalSetInterval;
  }
});


test("worker pool abort removes queued jobs and terminates active worker jobs", async () => {
  const originalWorker = globalThis.Worker;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSetInterval = globalThis.setInterval;
  const originalCreateObjectURL = URL.createObjectURL;
  const createdWorkers = [];

  class FakeWorker {
    constructor() { this.messages = []; this.terminated = false; createdWorkers.push(this); }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
    complete(result = "ok") {
      const message = this.messages[0];
      this.onmessage?.({ data: { id: message.id, result, success: true } });
    }
  }

  globalThis.Worker = FakeWorker;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hardwareConcurrency: 2 } });
  URL.createObjectURL = () => "blob:fake-worker";

  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    const first = vm.runHeavyTask("worker-active", {}, () => "first");
    const queuedController = new AbortController();
    const queued = vm.runHeavyTask("worker-queued-abort", {}, () => "queued", { signal: queuedController.signal });
    queuedController.abort("queued no longer needed");
    await assert.rejects(queued, (error) => error.name === "AbortError");
    assert.equal(vm.workerQueue.length, 0, "aborted queued work must be removed before dispatch");

    const activeController = new AbortController();
    const active = vm.runHeavyTask("worker-active-abort", {}, () => "active", { signal: activeController.signal });
    const firstWorker = createdWorkers[0];
    firstWorker.complete("first");
    assert.equal(await first, "first");
    const activeWorker = createdWorkers[0];
    activeController.abort("active no longer needed");
    await assert.rejects(active, (error) => error.name === "AbortError");
    assert.equal(activeWorker.terminated, true, "abort must terminate the worker executing that isolated task");
    assert.ok(vm.workerPool.length > 0, "pool should replace a terminated worker");
    assert.equal(vm.workerCallbacks.size, 0);
  } finally {
    vm?.workerPool?.forEach((record) => record.worker.terminate());
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.Worker = originalWorker;
    globalThis.setInterval = originalSetInterval;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    URL.createObjectURL = originalCreateObjectURL;
  }
});


test("single-thread fallback timeout rejects its caller but retains VM capacity until actual settlement", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => { const timer = originalSetInterval(...args); timer?.unref?.(); return timer; };
  const gate = deferred();
  const started = deferred();
  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    vm.hasWorkers = false;
    const pending = vm.runHeavyTask("fallback-timeout", {}, async (_payload, signal) => {
      started.resolve(signal);
      await gate.promise;
      return "late";
    }, { timeoutMs: 15 });
    const signal = await started.promise;
    await assert.rejects(pending, /Fallback task .* timed out/i);
    assert.equal(signal.aborted, true);
    assert.equal(vm.activeAsyncCount, 1);
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(vm.activeAsyncCount, 0);
  } finally {
    gate.resolve();
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.setInterval = originalSetInterval;
  }
});

test("single-thread fallback external cancellation rejects promptly without releasing live capacity", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => { const timer = originalSetInterval(...args); timer?.unref?.(); return timer; };
  const gate = deferred();
  const started = deferred();
  const controller = new AbortController();
  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    vm.hasWorkers = false;
    const pending = vm.runHeavyTask("fallback-cancel", {}, async (_payload, signal) => {
      started.resolve(signal);
      await gate.promise;
      return "late";
    }, { signal: controller.signal, timeoutMs: 1000 });
    const signal = await started.promise;
    controller.abort("no longer needed");
    await assert.rejects(pending, (error) => error.name === "AbortError");
    assert.equal(signal.aborted, true);
    assert.equal(vm.activeAsyncCount, 1);
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(vm.activeAsyncCount, 0);
  } finally {
    gate.resolve();
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.setInterval = originalSetInterval;
  }
});

test("destroying worker pool rejects active and queued jobs and releases its script URL", async () => {
  const originalWorker = globalThis.Worker;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalSetInterval = globalThis.setInterval;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const createdWorkers = [];
  let revoked = null;
  class FakeWorker {
    constructor(url) { this.url = url; this.messages = []; this.terminated = false; createdWorkers.push(this); }
    postMessage(message) { this.messages.push(message); }
    terminate() { this.terminated = true; }
  }
  globalThis.Worker = FakeWorker;
  globalThis.setInterval = (...args) => { const timer = originalSetInterval(...args); timer?.unref?.(); return timer; };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { hardwareConcurrency: 2 } });
  URL.createObjectURL = () => "blob:destroy-test";
  URL.revokeObjectURL = (url) => { revoked = url; };
  let vm;
  try {
    const { ComputroniumVM } = await import("../src/core/VM.js");
    vm = new ComputroniumVM();
    const active = vm.runHeavyTask("destroy-active", {}, () => "never");
    const queued = vm.runHeavyTask("destroy-queued", {}, () => "never");
    assert.equal(createdWorkers.length, 1);
    assert.equal(vm.workerQueue.length, 1);
    vm.destroyWorkerPool("test teardown");
    await assert.rejects(active, (error) => error.name === "AbortError");
    await assert.rejects(queued, (error) => error.name === "AbortError");
    assert.equal(createdWorkers[0].terminated, true);
    assert.equal(vm.workerPool.length, 0);
    assert.equal(vm.workerQueue.length, 0);
    assert.equal(vm.workerCallbacks.size, 0);
    assert.equal(revoked, "blob:destroy-test");
  } finally {
    vm?.destroyWorkerPool("test cleanup");
    vm?.ch?.port1?.close?.();
    vm?.ch?.port2?.close?.();
    globalThis.Worker = originalWorker;
    globalThis.setInterval = originalSetInterval;
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});




test("successful scheduler execution records a cooperative governor yield", async () => {
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  let scheduler;
  try {
    const { AutonomousScheduler } = await import("../src/agent/AutonomousScheduler.js");
    const { VM } = await import("../src/core/VM.js");
    VM.ch?.port1?.unref?.();
    VM.ch?.port2?.unref?.();

    const yields = [];
    const agent = {
      state: "ONLINE",
      curiosity: 0.5,
      boredom: 0,
      governor: { recordYield: reason => yields.push(reason) },
      metaprocess: {
        goalManager: { taskQueue: [{}] },
        metrics: { load: 0.2, novelty: 0.5, surprise: 0.5 },
      },
    };
    scheduler = new AutonomousScheduler(agent);
    scheduler.registerTask("governor-yield-success", 1, async () => "completed", {
      category: "cognition",
      priority: 10000,
      maxTimeoutMs: 1000,
    });
    scheduler.tasks[0].lastRun = performance.now() - 10_000;

    await scheduler.orchestrate();

    assert.deepEqual(yields, ["SCHEDULER_COOP"]);
    assert.equal(scheduler.tasks[0].runCount, 1);
  } finally {
    scheduler?.destroy();
    globalThis.setInterval = originalSetInterval;
  }
});

test("scheduler timeout and late settlement are visible in the cognitive feed", async () => {
  const { UI } = await import("../src/UI.js");
  const originalLog = UI.log;
  const originalSetInterval = globalThis.setInterval;
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    timer?.unref?.();
    return timer;
  };
  const gate = deferred();
  const logs = [];
  let scheduler;
  UI.log = (type, message) => logs.push({ type, message: String(message) });
  try {
    const { AutonomousScheduler } = await import("../src/agent/AutonomousScheduler.js");
    const { VM } = await import("../src/core/VM.js");
    VM.ch?.port1?.unref?.();
    VM.ch?.port2?.unref?.();
    scheduler = new AutonomousScheduler({
      state: "ONLINE",
      curiosity: 0.5,
      boredom: 0,
      metaprocess: {
        goalManager: { taskQueue: [{}] },
        metrics: { load: 0.2, novelty: 0.5, surprise: 0.5 }
      }
    });
    let calls = 0;
    scheduler.registerTask("feed-visible-timeout", 1, async () => {
      calls += 1;
      await gate.promise;
      return "late";
    }, { category: "cognition", priority: 10000, maxTimeoutMs: 10 });
    const task = scheduler.tasks[0];
    task.lastRun = performance.now() - 10000;

    await scheduler.orchestrate();
    assert.equal(calls, 1);
    assert.ok(task.activeExecution);
    assert.ok(logs.some(item => item.type === "WARN" && /timed out.*in-flight/i.test(item.message)));

    task.lastRun = performance.now() - 10000;
    await scheduler.orchestrate();
    assert.equal(calls, 1, "timed-out work must not overlap a retry");

    gate.resolve();
    for (let i = 0; i < 50 && task.activeExecution; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    assert.equal(task.activeExecution, null);
    assert.ok(logs.some(item => item.type === "SYS" && /settled after timeout.*not credited/i.test(item.message)));
    assert.equal(task.runCount, 0, "late work must not be retroactively credited");
  } finally {
    gate.resolve();
    scheduler?.destroy();
    UI.log = originalLog;
    globalThis.setInterval = originalSetInterval;
  }
});


test("ProcessManager destroy requests cancellation and retains live PCB until settlement", async () => {
  const gate = deferred();
  const started = deferred();
  const task = processManager.spawn("destroy-during-await", async (pcb, _yieldCheck, signal) => {
    started.resolve({ pcb, signal });
    await gate.promise;
    return "late result";
  }, { ppid: 0 });

  const { pcb, signal } = await started.promise;
  processManager.destroy("test shutdown");

  assert.equal(signal.aborted, true);
  assert.equal(
    processManager.getActiveProcesses().find((item) => item.pid === pcb.pid)?.state,
    ProcessState.TASK_CANCELLING
  );
  assert.ok(
    processManager.getTelemetry().activePids.includes(pcb.pid),
    "live execution must remain tracked during shutdown"
  );

  gate.resolve();
  await assert.rejects(task, /cancel/i);

  assert.equal(
    processManager.getRecentProcesses().find((item) => item.pid === pcb.pid)?.state,
    ProcessState.TASK_KILLED
  );
  assert.deepEqual(processManager.getTelemetry().activePids, []);
  assert.equal(processManager.getActiveProcesses().some((item) => item.pid === pcb.pid), false);
  assert.throws(() => processManager.registerPcb({ name: "after-destroy" }), /destroyed/i);
});
