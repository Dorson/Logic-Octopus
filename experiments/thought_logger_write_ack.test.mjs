import test from "node:test";
import assert from "node:assert/strict";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { VFS } from "../src/vfs.js";
import { VFS_IDB } from "../src/vfs_idb.js";

function installMemoryVfs(t, { writeAccepted = true, commitAccepted = true, saveAccepted = true } = {}) {
  const vfsKeys = [
    "files", "_dirtySet", "_thoughtQueue", "_scratchpadQueue", "_legacyCleanupQueue",
    "write", "read", "list", "commitPathsToIndexedDB", "deleteManyIfUnchanged", "save"
  ];
  const idbKeys = ["readCommittedFromIndexedDB"];
  const originalVfs = Object.fromEntries(vfsKeys.map(key => [key, VFS[key]]));
  const originalIdb = Object.fromEntries(idbKeys.map(key => [key, VFS_IDB[key]]));
  const files = new Map();
  const persisted = new Map();
  const dirty = new Set();
  const state = {
    writeAccepted,
    commitAccepted,
    saveAccepted,
    writes: [],
    commits: [],
    deletions: [],
    saveCount: 0
  };

  VFS.files = files;
  VFS._dirtySet = dirty;
  VFS._thoughtQueue = Promise.resolve();
  VFS._scratchpadQueue = Promise.resolve();
  VFS._legacyCleanupQueue = Promise.resolve();

  const put = (path, content, { durable = true } = {}) => {
    const previous = files.get(path);
    const record = {
      path,
      content,
      size: content?.byteLength ?? content?.length ?? 0,
      modified: (previous?.modified || 1000) + 1
    };
    files.set(path, record);
    if (durable) {
      persisted.set(path, { ...record });
      dirty.delete(path);
    } else {
      dirty.add(path);
    }
    return record;
  };

  VFS.write = async (path, content) => {
    state.writes.push({ path, content });
    if (state.writeAccepted !== true) return false;
    put(path, content, { durable: false });
    return true;
  };
  VFS.read = async path => files.get(path)?.content ?? null;
  VFS.list = prefix => [...files.keys()].filter(path => path.startsWith(prefix)).sort();
  VFS.commitPathsToIndexedDB = async paths => {
    state.commits.push([...paths]);
    if (state.commitAccepted !== true) {
      const error = new Error("synthetic IndexedDB commit rejection");
      error.code = "VFS_INDEXEDDB_COMMIT_FAILED";
      throw error;
    }
    for (const path of paths) {
      const record = files.get(path);
      if (!record) throw new Error("cannot commit missing file: " + path);
      persisted.set(path, { ...record });
      dirty.delete(path);
    }
    return {
      status: "COMMITTED",
      storage: "INDEXEDDB",
      paths: [...paths],
      count: paths.length
    };
  };
  VFS.deleteManyIfUnchanged = async snapshots => {
    const deleted = [];
    for (const snapshot of snapshots) {
      const current = files.get(snapshot.path);
      if (!current ||
          current.modified !== snapshot.modified ||
          current.size !== snapshot.size ||
          current.content !== snapshot.content) {
        continue;
      }
      files.delete(snapshot.path);
      dirty.add(snapshot.path);
      deleted.push(snapshot.path);
      state.deletions.push(snapshot.path);
    }
    return { deleted, retained: snapshots.map(item => item.path).filter(path => !deleted.includes(path)) };
  };
  VFS.save = async () => {
    state.saveCount++;
    if (state.saveAccepted !== true) return;
    for (const path of dirty) {
      if (files.has(path)) persisted.set(path, { ...files.get(path) });
      else persisted.delete(path);
    }
    dirty.clear();
  };
  VFS_IDB.readCommittedFromIndexedDB = async path => {
    const record = persisted.get(path);
    return record ? { ...record } : null;
  };

  t.after(() => {
    for (const key of vfsKeys) VFS[key] = originalVfs[key];
    for (const key of idbKeys) VFS_IDB[key] = originalIdb[key];
  });

  return { files, persisted, dirty, state, put };
}

test("appendThought returns false when VFS rejects the rolling-log write", async t => {
  const io = installMemoryVfs(t, { writeAccepted: false });
  const result = await ThoughtLogger.appendThought("write rejected", "TEST");
  assert.equal(result, false);
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), false);
  assert.equal(io.state.writes.length, 1);
});

test("appendScratchpad returns false when VFS rejects the scratchpad write", async t => {
  const io = installMemoryVfs(t, { writeAccepted: false });
  const result = await ThoughtLogger.appendScratchpad("scratchpad write rejected");
  assert.equal(result, false);
  assert.equal(io.files.has(ThoughtLogger.SCRATCHPAD_PATH), false);
  assert.equal(io.state.writes.length, 1);
});

test("legacy cleanup retains an oversized source rather than migrating a truncated entry", async t => {
  const io = installMemoryVfs(t);
  const sourcePath = "/artifacts/thought_100.txt";
  const sourceText = "x".repeat(ThoughtLogger.MAX_THOUGHT_CHARS + 500);
  io.put(sourcePath, sourceText);

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.get(sourcePath).content, sourceText);
  assert.equal(io.persisted.get(sourcePath).content, sourceText);
  assert.equal(io.state.writes.length, 0);
  assert.equal(io.state.commits.length, 0);
  assert.equal(io.state.deletions.length, 0);
});

test("legacy cleanup retains the source when the destination log write is rejected", async t => {
  const io = installMemoryVfs(t, { writeAccepted: false });
  io.put("/artifacts/thought_101.txt", "legacy thought that must survive a rejected migration");

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has("/artifacts/thought_101.txt"), true);
  assert.equal(io.state.commits.length, 0);
  assert.equal(io.state.deletions.length, 0);
});

test("legacy cleanup retains the source when destination durability cannot be confirmed", async t => {
  const io = installMemoryVfs(t, { commitAccepted: false });
  io.put("/artifacts/thought_102.txt", "legacy thought whose destination commit fails");

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has("/artifacts/thought_102.txt"), true);
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), true, "the attempted destination remains available for retry");
  assert.equal(io.state.deletions.length, 0);
  assert.equal(io.persisted.has("/artifacts/thought_102.txt"), true, "the original persisted source must remain");
});

test("legacy cleanup retains a source when deletion was not durably persisted", async t => {
  const io = installMemoryVfs(t, { saveAccepted: false });
  io.put("/artifacts/thought_103.txt", "legacy thought whose delete commit fails");

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has("/artifacts/thought_103.txt"), false, "in-memory deletion was staged");
  assert.equal(io.persisted.has("/artifacts/thought_103.txt"), true, "the durable source remains in IndexedDB");
  assert.equal(io.state.deletions.length, 1);
});

test("legacy cleanup retry does not duplicate a committed log entry", async t => {
  const io = installMemoryVfs(t, { saveAccepted: false });
  const sourcePath = "/artifacts/thought_104.txt";
  const sourceText = "retry-safe legacy thought";
  io.put(sourcePath, sourceText);

  const firstAttempt = await ThoughtLogger.cleanupLegacyArtifacts();
  assert.equal(firstAttempt, 0);
  const firstLog = io.files.get(ThoughtLogger.LOG_PATH).content;
  const markerMatches = firstLog.match(/\[LEGACY_SOURCE:/g) || [];
  assert.equal(markerMatches.length, 1);

  // Simulate process restart: rehydrate the still-durable legacy source and
  // the already committed destination log from IndexedDB.
  io.files.clear();
  io.dirty.clear();
  for (const [path, record] of io.persisted) io.files.set(path, { ...record });
  io.state.saveAccepted = true;
  io.state.writeAccepted = true;

  const writesBeforeRetry = io.state.writes.length;
  const secondAttempt = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(secondAttempt, 1);
  assert.equal(io.state.writes.length, writesBeforeRetry, "marker detection must skip a duplicate append");
  assert.equal(io.files.has(sourcePath), false);
  assert.equal(io.persisted.has(sourcePath), false);
  const finalLog = io.persisted.get(ThoughtLogger.LOG_PATH).content;
  assert.equal((finalLog.match(/\[LEGACY_SOURCE:/g) || []).length, 1);
  assert.equal(finalLog.includes(sourceText), true);
});

test("successful legacy cleanup counts only confirmed durable migrations", async t => {
  const io = installMemoryVfs(t);
  io.put("/artifacts/thought_105.txt", "one durable legacy thought");
  io.put("/artifacts/thought_106.txt", "another durable legacy thought");

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 2);
  assert.equal(io.files.has("/artifacts/thought_105.txt"), false);
  assert.equal(io.files.has("/artifacts/thought_106.txt"), false);
  assert.equal(io.persisted.has("/artifacts/thought_105.txt"), false);
  assert.equal(io.persisted.has("/artifacts/thought_106.txt"), false);
  assert.equal(io.persisted.has(ThoughtLogger.LOG_PATH), true);
  const log = io.persisted.get(ThoughtLogger.LOG_PATH).content;
  assert.equal((log.match(/\[LEGACY_SOURCE:/g) || []).length, 2);
});
