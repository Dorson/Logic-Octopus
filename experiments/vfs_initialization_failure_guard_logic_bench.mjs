#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { VFS_IDB } from "../src/vfs_idb.js";

const originalIdbInit = VFS_IDB.init;
const systemEvents = [];
const bus = { emit: (event, payload) => systemEvents.push({ event, payload }) };
const quietConsole = { error() {} };
VFS_IDB.init = async () => true;

function extractVfsMethods(source, names) {
  const ast = ts.createSourceFile("vfs.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declaration = ast.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => Array.from(statement.declarationList.declarations))
    .find((item) => item.name?.getText(ast) === "VFS");
  assert.ok(declaration && ts.isObjectLiteralExpression(declaration.initializer), "production VFS object must exist");

  return names.map((name) => {
    const method = declaration.initializer.properties.find((property) =>
      ts.isMethodDeclaration(property) && property.name?.getText(ast) === name
    );
    assert.ok(method, "production VFS." + name + " method must exist");
    return source.slice(method.getStart(ast), method.end);
  });
}

function createHarness(methods) {
  const object = Object.assign(Object.create(null), methods);
  Object.assign(object, {
    files: new Map(),
    _totalSize: 0,
    _dirtySet: new Set(),
    _isSaving: false,
    _loadFailed: false,
    _loadFailureNoticeEmitted: false,
    _savePromise: Promise.resolve(),
    initExitHandler() {},
  });
  return object;
}

try {
  const source = await readFile(new URL("../src/vfs.js", import.meta.url), "utf8");
  const names = [
    "_blockMutationAfterLoadFailure",
    "init",
    "load",
    "write",
    "append",
    "delete",
    "save",
    "commitPathsToIndexedDB",
  ];
  const methodSources = extractVfsMethods(source, names);
  const isolatedMethods = vm.runInNewContext(
    "({ " + methodSources.join(",\n") + " })",
    { VFS_IDB, bus, console: quietConsole }
  );

  // 1. Failed metadata transaction setup must reject, not masquerade as an empty database.
  VFS_IDB.db = {
    transaction() {
      throw new Error("injected IndexedDB metadata transaction creation failure");
    },
  };
  VFS_IDB.memStore.clear();
  const originalStoredRecord = {
    path: "/goals/active.txt",
    content: "existing user goal data",
    type: "text/plain",
    size: 23,
  };
  VFS_IDB.memStore.set(originalStoredRecord.path, originalStoredRecord);
  const failedVfs = createHarness(isolatedMethods);
  const initResult = await failedVfs.init();
  assert.equal(initResult, false, "VFS.init must report a failed persisted-workspace load");
  assert.equal(failedVfs._loadFailed, true, "load failure must persist as a mutation guard");
  assert.equal(failedVfs._loadFailureNoticeEmitted, true, "startup failure must be reported once");
  assert.equal(failedVfs.files.size, 0, "failed metadata scan must not create a partial file map");
  assert.equal(VFS_IDB.memStore.get(originalStoredRecord.path).content, originalStoredRecord.content);
  assert.equal(systemEvents.filter((item) => item.event === "SYS_LOG" && item.payload?.type === "ERR").length, 1);

  // 2. Every VFS mutation surface must be blocked until a successful reload.
  assert.equal(await failedVfs.write("/goals/active.txt", "overwrite"), false);
  assert.equal(await failedVfs.append("/goals/active.txt", " append"), false);
  assert.equal(await failedVfs.delete("/goals/active.txt"), false);
  assert.equal(await failedVfs.save(), false);
  await assert.rejects(
    failedVfs.commitPathsToIndexedDB(["/goals/active.txt"]),
    (error) => error.code === "VFS_LOAD_FAILED"
  );
  assert.equal(failedVfs.files.size, 0);
  assert.equal(failedVfs._dirtySet.size, 0);
  assert.equal(VFS_IDB.memStore.get(originalStoredRecord.path).content, originalStoredRecord.content);

  // 3. Once storage recovers, a successful reload clears the guard and loads persisted metadata.
  VFS_IDB.db = null;
  const recovered = await failedVfs.load();
  assert.equal(recovered, true);
  assert.equal(failedVfs._loadFailed, false);
  assert.equal(failedVfs._loadFailureNoticeEmitted, false);
  assert.equal(failedVfs.files.get(originalStoredRecord.path).content, null);
  assert.equal(failedVfs.files.get(originalStoredRecord.path).size, originalStoredRecord.size);

  // 4. A genuinely empty, successfully scanned workspace still receives its defaults.
  VFS_IDB.memStore.clear();
  const emptyVfs = createHarness(isolatedMethods);
  const defaultWrites = [];
  let defaultSaveCount = 0;
  emptyVfs.write = async (path, value) => {
    defaultWrites.push(path);
    emptyVfs.files.set(path, { path, content: value, size: value.length });
    return true;
  };
  emptyVfs.save = async () => { defaultSaveCount += 1; };
  const emptyInit = await emptyVfs.init();
  assert.equal(emptyInit, true);
  assert.equal(emptyVfs._loadFailed, false);
  assert.equal(defaultWrites.length, 4);
  assert.equal(defaultSaveCount, 1);
  assert.ok(emptyVfs.files.has("/goals/active.txt"));

  console.log(JSON.stringify({
    status: "PASS",
    scenarios: 4,
    mutationGuards: 5,
    assertions: [
      "metadata transaction setup failure rejects instead of returning empty metadata",
      "VFS.init aborts default seeding after load failure",
      "write, append, delete, save and strict commit are blocked after load failure",
      "persisted memStore record remains unchanged during failed load",
      "successful reload clears the mutation guard",
      "existing persisted metadata loads without default seeding",
      "a genuinely empty successful load still creates defaults",
    ],
    systemErrorEvents: systemEvents.filter((item) => item.event === "SYS_LOG" && item.payload?.type === "ERR").length,
  }, null, 2));
} finally {
  VFS_IDB.init = originalIdbInit;
  VFS_IDB.db = null;
}
