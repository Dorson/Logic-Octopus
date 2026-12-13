#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { VFS_IDB } from "../src/vfs_idb.js";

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
  const transactions = [];
  VFS_IDB.db = {
    transaction(storeName, mode) {
      const requests = [];
      let abortCount = 0;
      const tx = {
        error: null,
        objectStore() {
          return {
            put(value) { const request = { value }; requests.push(request); return request; },
            get(path) { const request = { path }; requests.push(request); return request; },
          };
        },
        abort() { abortCount += 1; },
        get abortCount() { return abortCount; },
      };
      transactions.push({ tx, requests, mode, storeName });
      return tx;
    },
  };
  return transactions;
}
function latestTimer() {
  const entry = [...timers.entries()].at(-1);
  assert.ok(entry, "expected active watchdog");
  return entry;
}
function fireLatestTimer() {
  const [id, timer] = latestTimer();
  assert.equal(timer.delay, 8000);
  timer.callback(...timer.args);
  return id;
}
async function flushMicrotasks(count = 5) {
  for (let i = 0; i < count; i += 1) await Promise.resolve();
}

try {
  // 1. Direct single-record write keeps the intentional memory fallback.
  VFS_IDB.db = null;
  VFS_IDB.memStore.clear();
  await VFS_IDB.write("/single-fallback.txt", { content: "memory" });
  assert.equal(VFS_IDB.memStore.get("/single-fallback.txt").content, "memory");

  // 2. A normal direct write waits for transaction completion and resets on request progress.
  const singleSuccess = installFakeDatabase();
  const singleWrite = VFS_IDB.write("/single.txt", { content: "durable" });
  const firstSingleTimer = latestTimer()[0];
  singleSuccess[0].requests[0].onsuccess();
  assert.notEqual(latestTimer()[0], firstSingleTimer);
  singleSuccess[0].tx.oncomplete();
  await singleWrite;
  assert.equal(timers.size, 0);

  // 3. A stalled direct write aborts and rejects instead of silently falling back.
  const singleStall = installFakeDatabase();
  const singleStallPromise = VFS_IDB.write("/single-stalled.txt", { content: "x" });
  fireLatestTimer();
  await assert.rejects(singleStallPromise, (e) => e.code === "VFS_INDEXEDDB_SINGLE_WRITE_TIMEOUT");
  assert.equal(singleStall[0].tx.abortCount, 1);
  assert.equal(VFS_IDB.memStore.has("/single-stalled.txt"), false);

  // 4. Strict commit rejects unavailable IndexedDB and does not use memStore.
  VFS_IDB.db = null;
  await assert.rejects(
    VFS_IDB.commitManyToIndexedDB([["/no-db.txt", { content: "x" }]]),
    (e) => e.code === "VFS_INDEXEDDB_UNAVAILABLE"
  );
  const strictSuccess = installFakeDatabase();
  const strictPromise = VFS_IDB.commitManyToIndexedDB([
    ["/strict-a.txt", { content: "a" }],
    ["/strict-b.txt", { content: "b" }],
  ]);
  assert.equal(strictSuccess[0].requests.length, 2);
  const firstCommitTimer = latestTimer()[0];
  strictSuccess[0].requests[0].onsuccess();
  assert.notEqual(latestTimer()[0], firstCommitTimer);
  strictSuccess[0].requests[1].onsuccess();
  strictSuccess[0].tx.oncomplete();
  const strictResult = await strictPromise;
  assert.equal(strictResult.committed, true);
  assert.equal(strictResult.storage, "INDEXEDDB");
  assert.equal(timers.size, 0);

  // 5. Stalled strict commits abort and reject without a memory fallback.
  const strictStall = installFakeDatabase();
  const strictStallPromise = VFS_IDB.commitManyToIndexedDB([["/strict-stalled.txt", { content: "x" }]]);
  fireLatestTimer();
  await assert.rejects(strictStallPromise, (e) => e.code === "VFS_INDEXEDDB_COMMIT_TIMEOUT");
  assert.equal(strictStall[0].tx.abortCount, 1);
  assert.equal(VFS_IDB.memStore.has("/strict-stalled.txt"), false);

  // 6. Strict read-back waits for both request success and transaction completion.
  const readBackSuccess = installFakeDatabase();
  const readBackPromise = VFS_IDB.readCommittedFromIndexedDB("/verified.txt");
  const row = { path: "/verified.txt", content: "confirmed" };
  const initialReadTimer = latestTimer()[0];
  readBackSuccess[0].requests[0].result = row;
  readBackSuccess[0].requests[0].onsuccess();
  assert.notEqual(latestTimer()[0], initialReadTimer);
  let readBackSettled = false;
  readBackPromise.then(() => { readBackSettled = true; });
  await Promise.resolve();
  assert.equal(readBackSettled, false);
  readBackSuccess[0].tx.oncomplete();
  assert.deepEqual(await readBackPromise, row);

  // 7. A read-back that stalls after request success remains bounded.
  const readBackStall = installFakeDatabase();
  const readBackStallPromise = VFS_IDB.readCommittedFromIndexedDB("/readback-stalled.txt");
  readBackStall[0].requests[0].result = { path: "/readback-stalled.txt" };
  readBackStall[0].requests[0].onsuccess();
  fireLatestTimer();
  await assert.rejects(readBackStallPromise, (e) => e.code === "VFS_INDEXEDDB_VERIFY_READ_TIMEOUT");
  assert.equal(readBackStall[0].tx.abortCount, 1);

  // 8. Transaction completion without a read result is not proof of verification.
  const incompleteRead = installFakeDatabase();
  const incompleteReadPromise = VFS_IDB.readCommittedFromIndexedDB("/incomplete.txt");
  incompleteRead[0].tx.oncomplete();
  await assert.rejects(incompleteReadPromise, (e) => e.code === "VFS_INDEXEDDB_VERIFY_READ_INCOMPLETE");

  // 9. Execute production VFS.commitPathsToIndexedDB and _acquireLock methods.
  const vfsSource = await readFile(new URL("../src/vfs.js", import.meta.url), "utf8");
  const vfsAst = ts.createSourceFile("vfs.js", vfsSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const vfsDeclaration = vfsAst.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => Array.from(statement.declarationList.declarations))
    .find((declaration) => declaration.name?.getText(vfsAst) === "VFS");
  assert.ok(vfsDeclaration && ts.isObjectLiteralExpression(vfsDeclaration.initializer));
  const extractMethod = (name) => {
    const method = vfsDeclaration.initializer.properties.find((property) =>
      ts.isMethodDeclaration(property) && property.name?.getText(vfsAst) === name
    );
    assert.ok(method, "production VFS." + name + " method must exist");
    return vfsSource.slice(method.getStart(vfsAst), method.end);
  };
  const isolated = vm.runInNewContext(
    "({ " + [
      extractMethod("_blockMutationAfterLoadFailure"),
      extractMethod("_acquireLock"),
      extractMethod("commitPathsToIndexedDB"),
    ].join(",\n") + " })",
    { VFS_IDB, bus: { emit() {} }, sameVfsContent: (a, b) => a === b }
  );
  function commitHarness(path) {
    const content = "persist this exact payload";
    const file = { path, content, modified: 123, size: content.length };
    return {
      file,
      vfs: Object.assign(isolated, {
        files: new Map([[path, file]]),
        _dirtySet: new Set([path]),
        _savePromise: Promise.resolve(),
        _isSaving: false,
        _locks: new Map(),
        _loadFailed: false,
        _loadFailureNoticeEmitted: false,
      }),
    };
  }

  // 9a. Commit timeout restores dirty state and releases lock and saving latch.
  const commitPath = "/commit-timeout.txt";
  const commitFail = commitHarness(commitPath);
  const commitFailDb = installFakeDatabase();
  const commitFailPromise = commitFail.vfs.commitPathsToIndexedDB([commitPath]);
  await flushMicrotasks();
  fireLatestTimer();
  await assert.rejects(commitFailPromise, (e) => e.code === "VFS_INDEXEDDB_COMMIT_TIMEOUT");
  assert.equal(commitFailDb[0].tx.abortCount, 1);
  assert.equal(commitFail.vfs._locks.size, 0);
  assert.equal(commitFail.vfs._isSaving, false);
  assert.equal(commitFail.vfs._dirtySet.has(commitPath), true);

  // 9b. Read-back timeout after a committed transaction has the same cleanup guarantees.
  const verifyPath = "/commit-readback-timeout.txt";
  const verifyFail = commitHarness(verifyPath);
  const verifyFailDb = installFakeDatabase();
  const verifyFailPromise = verifyFail.vfs.commitPathsToIndexedDB([verifyPath]);
  await flushMicrotasks();
  verifyFailDb[0].requests[0].onsuccess();
  verifyFailDb[0].tx.oncomplete();
  await flushMicrotasks();
  assert.equal(verifyFailDb.length, 2);
  fireLatestTimer();
  await assert.rejects(verifyFailPromise, (e) => e.code === "VFS_INDEXEDDB_VERIFY_READ_TIMEOUT");
  assert.equal(verifyFailDb[1].tx.abortCount, 1);
  assert.equal(verifyFail.vfs._locks.size, 0);
  assert.equal(verifyFail.vfs._isSaving, false);
  assert.equal(verifyFail.vfs._dirtySet.has(verifyPath), true);

  // 9c. The commit only clears dirty state after a verified read-back.
  const goodPath = "/commit-success.txt";
  const commitGood = commitHarness(goodPath);
  const goodDb = installFakeDatabase();
  const goodPromise = commitGood.vfs.commitPathsToIndexedDB([goodPath]);
  await flushMicrotasks();
  goodDb[0].requests[0].onsuccess();
  goodDb[0].tx.oncomplete();
  await flushMicrotasks();
  assert.equal(goodDb.length, 2);
  goodDb[1].requests[0].result = { ...commitGood.file };
  goodDb[1].requests[0].onsuccess();
  goodDb[1].tx.oncomplete();
  const goodResult = await goodPromise;
  assert.equal(goodResult.status, "COMMITTED");
  assert.equal(goodResult.storage, "INDEXEDDB");
  assert.equal(commitGood.vfs._dirtySet.has(goodPath), false);
  assert.equal(commitGood.vfs._locks.size, 0);
  assert.equal(commitGood.vfs._isSaving, false);
  assert.equal(timers.size, 0);

  console.log(JSON.stringify({
    status: "PASS",
    directWriteScenarios: 3,
    strictCommitScenarios: 2,
    readBackScenarios: 3,
    vfsCommitIntegrationScenarios: 3,
    timedOutTransactionsAborted: singleStall[0].tx.abortCount +
      strictStall[0].tx.abortCount + readBackStall[0].tx.abortCount +
      commitFailDb[0].tx.abortCount + verifyFailDb[1].tx.abortCount,
    timerLeaks: timers.size,
    assertions: [
      "single-write memory fallback preserved",
      "single write watchdog resets on request progress and resolves only at transaction completion",
      "stalled single write aborts and rejects rather than falling back",
      "strict commit refuses unavailable IndexedDB",
      "strict commit validates and resolves only after transaction completion",
      "strict commit timeout aborts without memStore fallback",
      "strict read-back waits for transaction completion after request success",
      "strict read-back timeout covers post-request transaction stall",
      "strict read-back rejects incomplete transactions",
      "VFS commit timeout restores dirty state and releases locks",
      "VFS read-back timeout restores dirty state and releases locks",
      "VFS commit only clears dirty state after verified read-back",
    ],
  }, null, 2));
} finally {
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
  VFS_IDB.db = null;
}
