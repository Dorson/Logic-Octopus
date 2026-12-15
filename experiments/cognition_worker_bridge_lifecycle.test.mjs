import test, { after } from "node:test";
import assert from "node:assert/strict";
import { CognitionWorkerBridge, IsolationTier } from "../src/agent/CognitionWorkerBridge.js";
import { processManager } from "../src/core/ProcessManager.js";
import { VM } from "../src/core/VM.js";

const GLOBAL_KEYS = ["window", "Worker", "Blob", "MessageChannel"];
const NativeMessageChannel = globalThis.MessageChannel;
const originalGlobals = new Map(GLOBAL_KEYS.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

function setGlobal(key, value) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

function restoreGlobals() {
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
  if (originalCreateObjectURL) Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
  else delete URL.createObjectURL;
  if (originalRevokeObjectURL) Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
  else delete URL.revokeObjectURL;
}

const fakeWorkers = [];
const fakeBlobs = [];

class FakeBlob {
  constructor(parts, options) {
    this.parts = parts;
    this.options = options;
    fakeBlobs.push(this);
  }
}

class FakeWorker {
  constructor(url) {
    this.url = url;
    this.messages = [];
    this.terminated = false;
    this.throwNext = false;
    fakeWorkers.push(this);
  }
  postMessage(message) {
    if (this.throwNext) {
      this.throwNext = false;
      const error = new Error("Cannot clone test payload");
      error.name = "DataCloneError";
      throw error;
    }
    this.messages.push(message);
  }
  terminate() { this.terminated = true; }
  send(data) { this.onmessage?.({ data }); }
  fail(message = "simulated worker failure") {
    this.onerror?.({ message, error: new Error(message) });
  }
}

function installWorkerEnvironment() {
  fakeWorkers.length = 0;
  fakeBlobs.length = 0;
  setGlobal("window", {});
  setGlobal("Worker", FakeWorker);
  setGlobal("Blob", FakeBlob);
  setGlobal("MessageChannel", NativeMessageChannel);
  URL.createObjectURL = () => "blob:cognition-worker-bridge-test";
  URL.revokeObjectURL = () => {};
}

function installInlineEnvironment() {
  setGlobal("window", undefined);
  setGlobal("Worker", undefined);
  setGlobal("Blob", undefined);
  setGlobal("MessageChannel", undefined);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, timeoutMs = 1000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(5);
  }
  return Boolean(predicate());
}

after(() => {
  restoreGlobals();
  try { processManager.destroy(); } catch (_) {}
  try { VM.ch?.port1?.close?.(); VM.ch?.port2?.close?.(); } catch (_) {}
});

test("CognitionWorkerBridge lifecycle and compute ownership regression", async (t) => {
  await t.test("Blob → Data URI → MessageChannel recovery restarts heartbeat", async () => {
    installWorkerEnvironment();
    const ticks = [];
    const bridge = new CognitionWorkerBridge({
      tick() { ticks.push(Date.now()); },
      scheduler: { async orchestrate() {} },
      metaprocess: { metrics: { load: 0.2 } },
      governor: { recordYield() {} },
    });
    try {
      bridge.start(10);
      const blobWorker = fakeWorkers[0];
      assert.equal(blobWorker.messages[0]?.type, "START");
      blobWorker.fail("blob worker crashed");
      assert.equal(blobWorker.terminated, true);

      const dataWorker = fakeWorkers[1];
      assert.equal(dataWorker.messages[0]?.type, "START", "Data URI replacement must receive START");
      dataWorker.fail("data URI worker crashed");
      assert.equal(dataWorker.terminated, true);
      assert.equal(bridge.activeTier, IsolationTier.MESSAGE_CHANNEL);
      assert.equal(bridge.isWorkerActive, false);
      assert.equal(bridge.stats.computeIsolationAvailable, false);
      assert.equal(await waitFor(() => ticks.length > 0), true, "heartbeat must continue after both Worker tiers fail");
    } finally {
      bridge.destroy();
    }
  });

  await t.test("generated Worker script settles valid and invalid compute payloads", () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      const messages = [];
      const self = { postMessage(message) { messages.push(message); } };
      const handler = new Function(
        "self",
        "setTimeout",
        "clearTimeout",
        fakeBlobs[0].parts[0] + "\nreturn self.onmessage;"
      )(self, setTimeout, clearTimeout);

      handler({ data: { type: "OFFLOAD_COMPUTE", taskId: 1, payload: { type: "BITWISE_REDUCTION", words: [1, 2, 3] } } });
      handler({ data: { type: "OFFLOAD_COMPUTE", taskId: 2, payload: { type: "SDR_MATRIX_MULTIPLY", dim: 65536, A: [], B: [] } } });

      assert.equal(messages[0].type, "COMPUTE_COMPLETE");
      assert.equal(messages[0].taskId, 1);
      assert.equal(messages[0].result, 0);
      assert.equal(messages[1].type, "COMPUTE_FAILED");
      assert.equal(messages[1].taskId, 2);
      assert.match(messages[1].error, /Invalid array length/i);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("inline compute exception rejects and cleans its Promise", async () => {
    installInlineEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      const badA = Object.defineProperty({}, "0", {
        get() { throw new Error("malformed compute input"); },
      });
      const pending = bridge.dispatchCompute(
        { type: "SDR_MATRIX_MULTIPLY", dim: 1, A: badA, B: [1] },
        { timeoutMs: 0 }
      );
      await assert.rejects(pending, /malformed compute input/);
      assert.equal(bridge._pendingTasks.size, 0);
      assert.equal(bridge.stats.tasksFailed, 1);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("pending queue is bounded and admitted task keeps its own result", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    bridge.maxPendingComputeTasks = 1;
    try {
      const first = bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [5, 2] }, { timeoutMs: 0 });
      await assert.rejects(
        bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [7] }, { timeoutMs: 0 }),
        /queue is full/
      );
      assert.equal(bridge._pendingTasks.size, 1);
      const message = fakeWorkers[0].messages.find(item => item.type === "OFFLOAD_COMPUTE");
      fakeWorkers[0].send({ type: "COMPUTE_COMPLETE", taskId: message.taskId, result: 7, durationMs: 1 });
      assert.equal(await first, 7);
      assert.equal(bridge._pendingTasks.size, 0);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("DataCloneError rejects only its payload; earlier posted task remains owned", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      const worker = fakeWorkers[0];
      const first = bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [1] }, { timeoutMs: 0 });
      worker.throwNext = true;
      await assert.rejects(
        bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [2] }, { timeoutMs: 0 }),
        error => error.name === "DataCloneError"
      );
      assert.equal(bridge._pendingTasks.size, 1);
      const firstMessage = worker.messages.find(item => item.type === "OFFLOAD_COMPUTE");
      worker.send({ type: "COMPUTE_COMPLETE", taskId: firstMessage.taskId, result: 11, durationMs: 1 });
      assert.equal(await first, 11);
      assert.equal(bridge._pendingTasks.size, 0);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("actual Worker failure rejects all pending jobs and restarts replacement", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      bridge.start(8);
      const firstWorker = fakeWorkers[0];
      const first = bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [1] }, { timeoutMs: 0 });
      const second = bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [2] }, { timeoutMs: 0 });
      firstWorker.fail("runtime failure");

      const results = await Promise.allSettled([first, second]);
      assert.ok(results.every(result => result.status === "rejected"));
      assert.equal(bridge._pendingTasks.size, 0);
      assert.equal(firstWorker.terminated, true);
      assert.equal(bridge.activeTier, IsolationTier.DATA_URI_WORKER);
      assert.ok(fakeWorkers[1].messages.some(message => message.type === "START"));
    } finally {
      bridge.destroy();
    }
  });

  await t.test("timeout terminates Worker, rejects caller and starts replacement", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      bridge.start(8);
      const originalWorker = fakeWorkers[0];
      const pending = bridge.dispatchCompute(
        { type: "BITWISE_REDUCTION", words: [1] },
        { timeoutMs: 15 }
      );
      await assert.rejects(pending, /timed out/);
      assert.equal(originalWorker.terminated, true);
      assert.equal(bridge._pendingTasks.size, 0);
      assert.equal(bridge.stats.tasksTimedOut, 1);
      assert.ok(fakeWorkers[1].messages.some(message => message.type === "START"));
    } finally {
      bridge.destroy();
    }
  });

  await t.test("AbortSignal cancellation preserves AbortError and terminates active Worker", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      bridge.start(8);
      const originalWorker = fakeWorkers[0];
      const controller = new AbortController();
      const pending = bridge.dispatchCompute(
        { type: "BITWISE_REDUCTION", words: [1] },
        { timeoutMs: 0, signal: controller.signal }
      );
      controller.abort("no longer needed");
      await assert.rejects(pending, error => error.name === "AbortError");
      assert.equal(originalWorker.terminated, true);
      assert.equal(bridge._pendingTasks.size, 0);
      assert.ok(fakeWorkers[1].messages.some(message => message.type === "START"));
    } finally {
      bridge.destroy();
    }
  });

  await t.test("MessageChannel skips queued work after its caller is cancelled", async () => {
    installInlineEnvironment();
    setGlobal("MessageChannel", MessageChannel);
    let localExecutions = 0;
    const originalExecutor = CognitionWorkerBridge.executeTaskLocally;
    CognitionWorkerBridge.executeTaskLocally = () => {
      localExecutions += 1;
      return 123;
    };
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    try {
      assert.equal(bridge.activeTier, IsolationTier.MESSAGE_CHANNEL);
      const controller = new AbortController();
      const pending = bridge.dispatchCompute(
        { type: "BITWISE_REDUCTION", words: [1] },
        { timeoutMs: 0, signal: controller.signal }
      );
      controller.abort("cancel before channel dispatch");
      await assert.rejects(pending, error => error.name === "AbortError");
      await sleep(20);
      assert.equal(localExecutions, 0);
      assert.equal(bridge._pendingTasks.size, 0);
    } finally {
      bridge.destroy();
      CognitionWorkerBridge.executeTaskLocally = originalExecutor;
    }
  });

  await t.test("MessageChannel transport failure falls back to inline and restarts heartbeat", async () => {
    installInlineEnvironment();
    class BrokenMessageChannel {
      constructor() {
        this.port1 = { onmessage: null, onmessageerror: null, close() {} };
        this.port2 = {
          postMessage() { throw new Error("simulated MessageChannel transport failure"); },
          close() {},
        };
      }
    }
    setGlobal("MessageChannel", BrokenMessageChannel);
    const ticks = [];
    const bridge = new CognitionWorkerBridge({
      tick() { ticks.push(Date.now()); },
      scheduler: { async orchestrate() {} },
      metaprocess: { metrics: { load: 0.2 } },
    });
    try {
      bridge.start(1);
      assert.equal(bridge.activeTier, IsolationTier.MESSAGE_CHANNEL);
      assert.equal(await waitFor(() => ticks.length > 0), true);
      assert.equal(bridge.activeTier, IsolationTier.INLINE_TIMER);
      assert.equal(bridge.isWorkerActive, false);
      assert.equal(bridge.stats.zeroStallGuaranteed, false);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("MessageChannel dispatch failure settles pending tasks and switches tier", async () => {
    installInlineEnvironment();
    class BrokenMessageChannel {
      constructor() {
        this.port1 = { onmessage: null, onmessageerror: null, close() {} };
        this.port2 = {
          postMessage() { throw new Error("closed channel"); },
          close() {},
        };
      }
    }
    setGlobal("MessageChannel", BrokenMessageChannel);
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    bridge.start(1);
    try {
      const pending = bridge.dispatchCompute(
        { type: "BITWISE_REDUCTION", words: [1] },
        { timeoutMs: 0 }
      );
      await assert.rejects(pending, /Cognition MessageChannel failed/);
      assert.equal(bridge._pendingTasks.size, 0);
      assert.equal(bridge.activeTier, IsolationTier.INLINE_TIMER);
      assert.equal(await waitFor(() => bridge._fallbackTimer !== null), true);
    } finally {
      bridge.destroy();
    }
  });

  await t.test("destroy rejects pending compute and terminates Worker resources", async () => {
    installWorkerEnvironment();
    const bridge = new CognitionWorkerBridge({ tick() {}, metaprocess: { metrics: {} } });
    const worker = fakeWorkers[0];
    const pending = bridge.dispatchCompute({ type: "BITWISE_REDUCTION", words: [1] }, { timeoutMs: 0 });
    bridge.destroy();
    await assert.rejects(pending, /Bridge destroyed/);
    assert.equal(worker.terminated, true);
    assert.equal(bridge._pendingTasks.size, 0);
    assert.equal(bridge.worker, null);
    assert.equal(bridge.stats.computeIsolationAvailable, false);
  });
});
