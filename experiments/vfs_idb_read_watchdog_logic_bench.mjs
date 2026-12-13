#!/usr/bin/env node
import assert from "node:assert/strict";
import { VFS_IDB } from "../src/vfs_idb.js";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";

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

  // 6. Exercise the real VFS lock/read/append methods around a timed-out IDB read.
  const vfsSource = await readFile(new URL("../src/vfs.js", import.meta.url), "utf8");
  const vfsAst = ts.createSourceFile("vfs.js", vfsSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const vfsDeclaration = vfsAst.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => Array.from(statement.declarationList.declarations))
    .find((declaration) => declaration.name?.getText(vfsAst) === "VFS");
  assert.ok(vfsDeclaration && ts.isObjectLiteralExpression(vfsDeclaration.initializer),
    "production VFS object must be present");
  const vfsObject = vfsDeclaration.initializer;
  const extractVfsMethod = (name) => {
    const method = vfsObject.properties.find((property) =>
      ts.isMethodDeclaration(property) && property.name?.getText(vfsAst) === name
    );
    assert.ok(method, "production VFS." + name + " method must be present");
    return vfsSource.slice(method.getStart(vfsAst), method.end);
  };
  const vfsMethods = [extractVfsMethod("_acquireLock"), extractVfsMethod("read"), extractVfsMethod("append")];
  const extractedVfsMethods = vm.runInNewContext(
    "({ " + vfsMethods.join(",\n") + " })",
    { VFS_IDB, VFS_MAX_BYTES: 1_000_000, bus: { emit() {} } }
  );
  const timedOutPath = "/memory/scratchpad.txt";
  VFS_IDB.memStore.delete(timedOutPath);
  VFS_IDB.db = {
    transaction() {
      const request = {};
      return { objectStore() { return { get: () => request }; }, abort() {} };
    },
  };
  const vfsHarness = Object.assign(extractedVfsMethods, {
    files: new Map([[timedOutPath, {
      path: timedOutPath, content: null, size: 0, created: Date.now(), modified: Date.now(),
    }]]),
    _locks: new Map(),
    _totalSize: 0,
    _dirtySet: new Set(),
    _cacheQueue: [],
    _cacheSize: 0,
    _classifyFileOrigin: () => ({ origin: "SELF_GENERATED", isScratchpad: true, generatedBySelf: true }),
    _detectType: () => "text",
    _addToCache() {},
    scheduleSave() {},
  });
  const appendPromise = vfsHarness.append(timedOutPath, "first");
  await Promise.resolve();
  await Promise.resolve(); // Allow the async path-lock acquisition to enter VFS.read().
  const vfsTimeoutTimer = [...timers.values()].find((item) => item.delay === 8000);
  assert.ok(vfsTimeoutTimer, "VFS append must wait on the read watchdog");
  vfsTimeoutTimer.callback(...vfsTimeoutTimer.args);
  await assert.rejects(appendPromise, (error) => error.code === "VFS_INDEXEDDB_READ_TIMEOUT");
  assert.equal(vfsHarness._locks.size, 0, "timed-out VFS append must release the per-path lock");

  // A later operation on the same path can now obtain the lock and append.
  VFS_IDB.db = null;
  VFS_IDB.memStore.set(timedOutPath, { path: timedOutPath, content: "previous" });
  const retryResult = await vfsHarness.append(timedOutPath, "+retry");
  assert.equal(retryResult, true);
  assert.equal(vfsHarness.files.get(timedOutPath).content, "previous+retry");
  assert.equal(vfsHarness._locks.size, 0, "successful retry must also release the per-path lock");
  console.log(JSON.stringify({
    status: "PASS",
    scenarios: 6,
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
      "real VFS append releases its path lock after a timed-out read",
      "a subsequent append on the same path succeeds",
    ],
  }, null, 2));
} finally {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  VFS_IDB.db = null;
}
