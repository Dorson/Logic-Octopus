#!/usr/bin/env node
import assert from "node:assert/strict";
import { VFS_IDB } from "../src/vfs_idb.js";

// Deterministic fake IndexedDB timers: the test explicitly advances the watchdog,
// so the timeout path is covered without sleeping or browser APIs.
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;
let nextTimerId = 1;
const timers = new Map();
globalThis.setTimeout = (callback, delay, ...args) => {
  const id = nextTimerId++;
  timers.set(id, { callback, delay, args });
  return id;
};
globalThis.clearTimeout = (id) => timers.delete(id);

function installFakeDatabase() {
  let transaction = null;
  let request = null;
  let abortCount = 0;
  VFS_IDB.db = {
    transaction(storeName, mode) {
      request = {};
      transaction = {
        error: null,
        objectStore(name) {
          return { get: (path) => request };
        },
        abort() { abortCount += 1; },
      };
      return transaction;
    },
  };
  return {
    get request() { return request; },
    get transaction() { return transaction; },
    get abortCount() { return abortCount; },
  };
}

try {
  // 1. In-memory fallback remains unchanged when IndexedDB is unavailable.
  VFS_IDB.db = null;
  VFS_IDB.memStore.set("/fallback.txt", { path: "/fallback.txt", content: "memory" });
  assert.equal(await VFS_IDB.read("/fallback.txt"), VFS_IDB.memStore.get("/fallback.txt"));
  assert.equal(timers.size, 0);

  // 2. A normal request resolves and clears its watchdog.
  const successDb = installFakeDatabase();
  const successPromise = VFS_IDB.read("/success.txt");
  assert.equal(timers.size, 1);
  successDb.request.result = { path: "/success.txt", content: "ok" };
  successDb.request.onsuccess();
  assert.deepEqual(await successPromise, { path: "/success.txt", content: "ok" });
  assert.equal(timers.size, 0, "successful read must clear watchdog");

  // 3. Request errors reject with the underlying IndexedDB error.
  const requestErrorDb = installFakeDatabase();
  const requestError = new Error("synthetic request error");
  const requestErrorPromise = VFS_IDB.read("/request-error.txt");
  requestErrorDb.request.error = requestError;
  requestErrorDb.request.onerror({ target: { error: requestError } });
  await assert.rejects(requestErrorPromise, (error) => error === requestError);
  assert.equal(timers.size, 0, "request error must clear watchdog");

  // 4. Transaction aborts reject even if the request itself never reports.
  const abortDb = installFakeDatabase();
  const abortError = new Error("synthetic transaction abort");
  const abortPromise = VFS_IDB.read("/aborted.txt");
  abortDb.transaction.error = abortError;
  abortDb.transaction.onabort({ target: { error: abortError } });
  await assert.rejects(abortPromise, (error) => error === abortError);
  assert.equal(timers.size, 0, "transaction abort must clear watchdog");

  // 5. A request that never completes is aborted and rejected at the deadline.
  const stalledDb = installFakeDatabase();
  const stalledPromise = VFS_IDB.read("/stalled.txt");
  const [timerId, timer] = [...timers.entries()][0];
  assert.equal(timer.delay, 8000, "read watchdog must use the configured 8-second bound");
  timer.callback(...timer.args);
  await assert.rejects(stalledPromise, (error) => error.code === "VFS_INDEXEDDB_READ_TIMEOUT");
  assert.equal(stalledDb.abortCount, 1, "timed-out read must abort its transaction");
  assert.equal(timers.size, 0, "timed-out read must clear watchdog");
  // Late request completion after timeout must be ignored safely.
  stalledDb.request.result = { path: "/stalled.txt", content: "late" };
  stalledDb.request.onsuccess();

  console.log(JSON.stringify({
    status: "PASS",
    scenarios: 5,
    timeoutMs: 8000,
    timedOutTransactionsAborted: stalledDb.abortCount,
    timerLeaks: timers.size,
    assertions: [
      "in-memory fallback preserved",
      "successful read resolves and clears watchdog",
      "request error rejects and clears watchdog",
      "transaction abort rejects and clears watchdog",
      "stalled read is aborted and rejected at the deadline",
      "late completion after timeout is ignored",
    ],
  }, null, 2));
} finally {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  VFS_IDB.db = null;
}
