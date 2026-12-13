#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { VFS_IDB } from "../src/vfs_idb.js";

// Deterministic fake timers advance the transaction watchdog without real waits.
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

function installFakeWriteDatabase() {
  let transaction = null;
  let requests = [];
  let abortCount = 0;
  VFS_IDB.db = {
    transaction() {
      requests = [];
      transaction = {
        error: null,
        objectStore() {
          return {
            put(value) {
              const request = { value };
              requests.push(request);
              return request;
            },
          };
        },
        abort() { abortCount += 1; },
      };
      return transaction;
    },
  };
  return {
    get transaction() { return transaction; },
    get requests() { return requests; },
    get abortCount() { return abortCount; },
  };
}

function installFakeDeleteDatabase() {
  let transaction = null;
  let request = null;
  let abortCount = 0;
  VFS_IDB.db = {
    transaction() {
      request = {};
      transaction = {
        error: null,
        objectStore() {
          return { delete: (path) => { request.path = path; return request; } };
        },
        abort() { abortCount += 1; },
      };
      return transaction;
    },
  };
  return {
    get transaction() { return transaction; },
    get request() { return request; },
    get abortCount() { return abortCount; },
  };
}

try {
  // 1. Existing in-memory fallback remains functional.
  VFS_IDB.db = null;
  VFS_IDB.memStore.clear();
  await VFS_IDB.writeMany([
    ["/memory/a.txt", { content: "a" }],
    ["/memory/b.txt", { content: "b" }],
  ]);
  assert.equal(VFS_IDB.memStore.get("/memory/a.txt").content, "a");
  assert.equal(VFS_IDB.memStore.get("/memory/b.txt").content, "b");
  assert.equal(timers.size, 0);

  // 2. Normal bulk writes resolve only on transaction completion.
  const successDb = installFakeWriteDatabase();
  const successPromise = VFS_IDB.writeMany([
    ["/memory/one.txt", { content: "one" }],
    ["/memory/two.txt", { content: "two" }],
  ]);
  assert.equal(successDb.requests.length, 2);
  assert.equal(timers.size, 1);
  const initialTimerId = [...timers.keys()][0];
  successDb.requests[0].onsuccess();
  assert.equal(timers.size, 1, "request progress must retain one idle watchdog");
  assert.notEqual([...timers.keys()][0], initialTimerId, "request progress must reset the idle watchdog");
  successDb.requests[1].onsuccess();
  await Promise.resolve();
  let successSettled = false;
  successPromise.then(() => { successSettled = true; });
  await Promise.resolve();
  assert.equal(successSettled, false, "individual request success must not resolve the whole transaction");
  successDb.transaction.oncomplete();
  await successPromise;
  assert.equal(timers.size, 0, "successful transaction must clear watchdog");

  // 3. Transaction aborts surface their real error and clear the watchdog.
  const abortDb = installFakeWriteDatabase();
  const abortError = new Error("synthetic bulk-write abort");
  const abortPromise = VFS_IDB.writeMany([["/memory/abort.txt", { content: "x" }]]);
  abortDb.transaction.error = abortError;
  abortDb.transaction.onerror({ target: { error: abortError } });
  abortDb.transaction.onabort({ target: { error: abortError } });
  await assert.rejects(abortPromise, (error) => error === abortError);
  assert.equal(timers.size, 0);

  // 4. A transaction that makes no request progress is aborted at the idle deadline.
  const timeoutDb = installFakeWriteDatabase();
  const timeoutPromise = VFS_IDB.writeMany([["/memory/stalled.txt", { content: "x" }]]);
  const timeoutTimer = [...timers.values()].find((item) => item.delay === 8000);
  assert.ok(timeoutTimer, "bulk write must install an 8-second idle watchdog");
  timeoutTimer.callback(...timeoutTimer.args);
  await assert.rejects(timeoutPromise, (error) => error.code === "VFS_INDEXEDDB_WRITE_TIMEOUT");
  assert.equal(timeoutDb.abortCount, 1);
  assert.equal(timers.size, 0);
  // A late request event after timeout must not re-arm the watchdog.
  timeoutDb.requests[0].onsuccess();
  timeoutDb.transaction.oncomplete();
  assert.equal(timers.size, 0, "late request completion must not leak a new timer");

  // 5. Synchronous transaction setup failure preserves the existing memStore fallback.
  VFS_IDB.db = { transaction() { throw new Error("synthetic transaction setup failure"); } };
  await VFS_IDB.writeMany([["/memory/fallback.txt", { content: "fallback" }]]);
  assert.equal(VFS_IDB.memStore.get("/memory/fallback.txt").content, "fallback");
  assert.equal(timers.size, 0);

  // 6. Exercise delete completion, abort and timeout paths.
  VFS_IDB.db = null;
  VFS_IDB.memStore.set("/memory/delete-fallback.txt", { path: "/memory/delete-fallback.txt", content: "x" });
  await VFS_IDB.delete("/memory/delete-fallback.txt");
  assert.equal(VFS_IDB.memStore.has("/memory/delete-fallback.txt"), false);
  assert.equal(timers.size, 0);

  const deleteSuccessDb = installFakeDeleteDatabase();
  const deleteSuccessPromise = VFS_IDB.delete("/memory/delete-success.txt");
  const initialDeleteTimerId = [...timers.keys()][0];
  assert.equal(timers.size, 1);
  deleteSuccessDb.request.onsuccess();
  assert.equal(timers.size, 1, "delete request progress must retain one idle watchdog");
  assert.notEqual([...timers.keys()][0], initialDeleteTimerId, "delete request progress must reset the watchdog");
  deleteSuccessDb.transaction.oncomplete();
  await deleteSuccessPromise;
  assert.equal(timers.size, 0);

  const deleteAbortDb = installFakeDeleteDatabase();
  const deleteAbortError = new Error("synthetic delete abort");
  const deleteAbortPromise = VFS_IDB.delete("/memory/delete-abort.txt");
  deleteAbortDb.transaction.error = deleteAbortError;
  deleteAbortDb.transaction.onerror({ target: { error: deleteAbortError } });
  deleteAbortDb.transaction.onabort({ target: { error: deleteAbortError } });
  await assert.rejects(deleteAbortPromise, (error) => error === deleteAbortError);
  assert.equal(timers.size, 0);

  const deleteTimeoutDb = installFakeDeleteDatabase();
  const deleteTimeoutPromise = VFS_IDB.delete("/memory/delete-stalled.txt");
  const deleteTimeout = [...timers.values()].find((item) => item.delay === 8000);
  assert.ok(deleteTimeout, "delete must install an 8-second idle watchdog");
  deleteTimeout.callback(...deleteTimeout.args);
  await assert.rejects(deleteTimeoutPromise, (error) => error.code === "VFS_INDEXEDDB_DELETE_TIMEOUT");
  assert.equal(deleteTimeoutDb.abortCount, 1);
  assert.equal(timers.size, 0);
  deleteTimeoutDb.request.onsuccess();
  deleteTimeoutDb.transaction.oncomplete();
  assert.equal(timers.size, 0, "late delete request completion must not leak a timer");

  VFS_IDB.memStore.set("/memory/delete-setup-fallback.txt", { path: "/memory/delete-setup-fallback.txt" });
  VFS_IDB.db = { transaction() { throw new Error("synthetic delete setup failure"); } };
  await VFS_IDB.delete("/memory/delete-setup-fallback.txt");
  assert.equal(VFS_IDB.memStore.has("/memory/delete-setup-fallback.txt"), false);
  assert.equal(timers.size, 0);

  // 6. Run the actual production VFS.save() method and verify its queue recovers.
  const vfsSource = await readFile(new URL("../src/vfs.js", import.meta.url), "utf8");
  const vfsAst = ts.createSourceFile("vfs.js", vfsSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const vfsDeclaration = vfsAst.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => Array.from(statement.declarationList.declarations))
    .find((declaration) => declaration.name?.getText(vfsAst) === "VFS");
  assert.ok(vfsDeclaration && ts.isObjectLiteralExpression(vfsDeclaration.initializer));
  const loadGuardMethod = vfsDeclaration.initializer.properties.find((property) =>
    ts.isMethodDeclaration(property) && property.name?.getText(vfsAst) === "_blockMutationAfterLoadFailure"
  );
  assert.ok(loadGuardMethod, "production VFS load-failure mutation guard must exist");
  const loadGuardSource = vfsSource.slice(loadGuardMethod.getStart(vfsAst), loadGuardMethod.end);
  const saveMethod = vfsDeclaration.initializer.properties.find((property) =>
    ts.isMethodDeclaration(property) && property.name?.getText(vfsAst) === "save"
  );
  assert.ok(saveMethod, "production VFS.save method must exist");
  const saveMethodSource = vfsSource.slice(saveMethod.getStart(vfsAst), saveMethod.end);
  const isolatedSave = vm.runInNewContext(
    "({ " + loadGuardSource + ", " + saveMethodSource + " })",
    { VFS_IDB, bus: { emit() {} }, console: { error() {} } }
  );
  const savePath = "/memory/queued-save.txt";
  VFS_IDB.db = null;
  VFS_IDB.memStore.clear();
  const saveHarness = Object.assign(isolatedSave, {
    _loadFailed: false,
    _loadFailureNoticeEmitted: false,
    _savePromise: Promise.resolve(),
    _dirtySet: new Set([savePath]),
    _isSaving: false,
    files: new Map([[savePath, { path: savePath, content: "queued payload" }]]),
  });

  // First save: simulate a transaction that never completes.
  const stalledSaveDb = installFakeWriteDatabase();
  const timedOutSavePromise = saveHarness.save();
  await Promise.resolve(); // Let the serialized save enter VFS_IDB.writeMany().
  const saveTimeout = [...timers.values()].find((item) => item.delay === 8000);
  assert.ok(saveTimeout, "VFS.save must be waiting on the bulk-write watchdog");
  saveTimeout.callback(...saveTimeout.args);
  await timedOutSavePromise;
  await saveHarness._savePromise;
  assert.equal(stalledSaveDb.abortCount, 1);
  assert.equal(saveHarness._isSaving, false, "timed-out save must clear the saving flag");
  assert.ok(saveHarness._dirtySet.has(savePath), "failed save must restore its dirty path");
  assert.equal(timers.size, 0);

  // Second save: memory fallback completes the queued work and clears dirty state.
  VFS_IDB.db = null;
  await saveHarness.save();
  await saveHarness._savePromise;
  assert.equal(saveHarness._dirtySet.size, 0);
  assert.equal(VFS_IDB.memStore.get(savePath).content, "queued payload");
  assert.equal(saveHarness._isSaving, false);
  // A timed-out queued deletion must also restore its dirty marker, then retry.
  const deleteSavePath = "/memory/queued-delete.txt";
  VFS_IDB.db = null;
  VFS_IDB.memStore.set(deleteSavePath, { path: deleteSavePath, content: "old" });
  const deleteSaveHarness = Object.assign(isolatedSave, {
    _savePromise: Promise.resolve(),
    _dirtySet: new Set([deleteSavePath]),
    _isSaving: false,
    files: new Map(),
  });
  const stalledDeleteSaveDb = installFakeDeleteDatabase();
  const timedOutDeleteSavePromise = deleteSaveHarness.save();
  await Promise.resolve(); // Let the save queue enter VFS_IDB.delete().
  const queuedDeleteTimeout = [...timers.values()].find((item) => item.delay === 8000);
  assert.ok(queuedDeleteTimeout, "VFS.save must be waiting on the delete watchdog");
  queuedDeleteTimeout.callback(...queuedDeleteTimeout.args);
  await timedOutDeleteSavePromise;
  await deleteSaveHarness._savePromise;
  assert.equal(stalledDeleteSaveDb.abortCount, 1);
  assert.equal(deleteSaveHarness._isSaving, false);
  assert.ok(deleteSaveHarness._dirtySet.has(deleteSavePath), "failed delete must restore its dirty marker");
  assert.equal(timers.size, 0);

  VFS_IDB.db = null;
  await deleteSaveHarness.save();
  await deleteSaveHarness._savePromise;
  assert.equal(deleteSaveHarness._dirtySet.size, 0);
  assert.equal(VFS_IDB.memStore.has(deleteSavePath), false, "fallback retry must finish the queued deletion");
  assert.equal(deleteSaveHarness._isSaving, false);
  assert.equal(timers.size, 0);
  assert.equal(timers.size, 0);

  console.log(JSON.stringify({
    status: "PASS",
    scenarios: 6,
    deleteScenarios: 5,
    saveQueueRecoveryCases: 2,
    assertions: [
      "in-memory bulk-write fallback preserved",
      "transaction completion, not request completion, resolves the batch",
      "request progress resets the idle watchdog",
      "transaction abort rejects with its underlying error",
      "stalled transaction aborts at the 8-second idle deadline",
      "late request completion after timeout does not re-arm the timer",
      "transaction setup errors preserve memStore fallback",
      "actual VFS.save restores dirty paths after timeout",
      "a subsequent save completes and clears the dirty queue",
      "delete memory fallback preserved",
      "delete transaction waits for completion and resets the idle watchdog",
      "delete transaction abort surfaces the underlying error",
      "stalled delete is aborted at the idle deadline",
      "late delete completion does not re-arm the timer",
      "delete setup errors preserve memStore fallback",
      "VFS.save restores dirty markers after a timed-out delete",
      "a subsequent fallback save completes the queued deletion",
    ],
    timedOutTransactionsAborted: timeoutDb.abortCount + stalledSaveDb.abortCount + deleteTimeoutDb.abortCount + stalledDeleteSaveDb.abortCount,
    timerLeaks: timers.size,
  }, null, 2));
} finally {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  VFS_IDB.db = null;
}
