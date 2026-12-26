import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function installHarness(t, {
  sources = ["/artifacts/thought_1001.txt"],
  contents = {},
  initialLog = "",
  rejectWrite = false,
  commitFailure = false,
  commitAcknowledgement = null,
  changeSourceOnLogWrite = false,
  retireResult = null,
  beforeCommit = null,
} = {}) {
  const keys = [
    "files", "_dirtySet", "_totalSize", "read", "write", "list",
    "delete", "deleteManyIfUnchanged", "deleteIfUnchanged",
    "commitPathsToIndexedDB", "scheduleSave"
  ];
  const originalVfs = Object.fromEntries(keys.map(key => [key, VFS[key]]));
  const originalQueue = ThoughtLogger._thoughtQueue;
  const files = new Map();
  const calls = {
    writes: 0,
    commits: 0,
    unsafeDeletes: [],
    conditionalDeletes: 0,
    commitPaths: [],
  };
  let clock = 100;

  VFS.files = files;
  VFS._dirtySet = new Set();
  VFS._totalSize = 0;
  VFS.scheduleSave = () => {};

  const addFile = (path, content) => {
    const file = {
      path,
      content,
      size: typeof content === "string" ? content.length : 0,
      created: clock,
      modified: clock++,
      type: "text/plain",
    };
    files.set(path, file);
    VFS._totalSize += file.size;
    return file;
  };

  if (initialLog) addFile(ThoughtLogger.LOG_PATH, initialLog);
  for (const path of sources) addFile(path, contents[path] ?? ("legacy thought content for " + path));

  VFS.read = async path => files.get(path)?.content ?? null;
  VFS.list = prefix => [...files.keys()].filter(path => path.startsWith(prefix)).sort();
  VFS.write = async (path, content) => {
    calls.writes++;
    if (rejectWrite) return false;
    const old = files.get(path);
    const file = {
      path,
      content,
      size: content.length,
      created: old?.created ?? clock,
      modified: clock++,
      type: "text/plain",
    };
    files.set(path, file);
    VFS._totalSize += file.size - (old?.size ?? 0);
    VFS._dirtySet.add(path);
    if (changeSourceOnLogWrite && path === ThoughtLogger.LOG_PATH && sources.length) {
      const source = files.get(sources[0]);
      source.content += " [concurrent append]";
      source.size = source.content.length;
      source.modified = clock++;
    }
    return true;
  };

  VFS.delete = async path => {
    calls.unsafeDeletes.push(path);
    const old = files.get(path);
    if (!old) return false;
    files.delete(path);
    VFS._totalSize -= old.size;
    return true;
  };

  VFS.deleteManyIfUnchanged = async snapshots => {
    calls.conditionalDeletes++;
    if (retireResult) return retireResult(snapshots, files, calls);
    const retained = snapshots.filter(snapshot => {
      const current = files.get(snapshot.path);
      return !current ||
        current.modified !== snapshot.modified ||
        current.size !== snapshot.size ||
        current.content !== snapshot.content;
    }).map(snapshot => snapshot.path);
    if (retained.length) return { deleted: [], retained };
    for (const snapshot of snapshots) {
      const old = files.get(snapshot.path);
      files.delete(snapshot.path);
      VFS._totalSize -= old.size;
    }
    return { deleted: snapshots.map(snapshot => snapshot.path), retained: [] };
  };
  VFS.deleteIfUnchanged = async (path, expected) => {
    const result = await VFS.deleteManyIfUnchanged([{ path, ...expected }]);
    return result.deleted.includes(path);
  };

  VFS.commitPathsToIndexedDB = async paths => {
    calls.commits++;
    calls.commitPaths.push([...paths]);
    if (beforeCommit) await beforeCommit(paths, files, calls);
    if (commitFailure) throw new Error("synthetic destination IndexedDB commit failure");
    if (commitAcknowledgement) return commitAcknowledgement;
    for (const path of paths) {
      if (!files.has(path)) throw new Error("missing destination path: " + path);
    }
    return { status: "COMMITTED", storage: "INDEXEDDB", paths: [...paths], count: paths.length };
  };

  ThoughtLogger._thoughtQueue = Promise.resolve();
  t.after(() => {
    for (const key of keys) VFS[key] = originalVfs[key];
    ThoughtLogger._thoughtQueue = originalQueue;
  });

  return { files, calls, addFile };
}

test("appendThought reports VFS write rejection instead of false success", async t => {
  const io = installHarness(t, { rejectWrite: true });
  const result = await ThoughtLogger.appendThought("quota-rejected thought", "TEST");
  assert.equal(result, false);
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), false);
});

test("legacy cleanup retains source when the destination write is rejected", async t => {
  const path = "/artifacts/thought_1001.txt";
  const io = installHarness(t, { sources: [path], rejectWrite: true });

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has(path), true);
  assert.deepEqual(io.calls.unsafeDeletes, []);
  assert.equal(io.calls.conditionalDeletes, 0);
});

test("legacy cleanup requires a verified IndexedDB destination commit before retirement", async t => {
  const path = "/artifacts/thought_1002.txt";
  const io = installHarness(t, { sources: [path], commitFailure: true });

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has(path), true);
  assert.equal(io.calls.commits, 1);
  assert.deepEqual(io.calls.unsafeDeletes, []);
  assert.equal(io.calls.conditionalDeletes, 0);
});

test("legacy cleanup retires only the exact source snapshot it migrated", async t => {
  const path = "/artifacts/thought_1003.txt";
  const io = installHarness(t, { sources: [path], changeSourceOnLogWrite: true });

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has(path), true);
  assert.match(io.files.get(path).content, /concurrent append/);
  assert.deepEqual(io.calls.unsafeDeletes, []);
  assert.equal(io.calls.conditionalDeletes, 1);
});

test("legacy cleanup does not evict existing FIFO log entries to force a migration", async t => {
  const path = "/artifacts/thought_1004.txt";
  const existing = Array.from({ length: ThoughtLogger.MAX_THOUGHTS }, (_, index) => "existing-" + index).join("\n") + "\n";
  const io = installHarness(t, { sources: [path], initialLog: existing });

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has(path), true);
  const finalLog = io.files.get(ThoughtLogger.LOG_PATH).content;
  assert.ok(finalLog.startsWith("existing-0\n"));
  assert.equal(finalLog.split("\n").filter(Boolean).length, ThoughtLogger.MAX_THOUGHTS);
  assert.equal(io.calls.writes, 0);
  assert.deepEqual(io.calls.unsafeDeletes, []);
});

test("legacy cleanup retains unreadable and oversized sources rather than dropping their contents", async t => {
  const unreadable = "/artifacts/thought_1005.txt";
  const oversized = "/artifacts/thought_1006.txt";
  const io = installHarness(t, {
    sources: [unreadable, oversized],
    contents: { [unreadable]: "will be hidden", [oversized]: "X".repeat(ThoughtLogger.MAX_THOUGHT_CHARS + 500) },
  });
  const originalRead = VFS.read;
  VFS.read = async path => path === unreadable ? null : originalRead(path);

  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0);
  assert.equal(io.files.has(unreadable), true);
  assert.equal(io.files.has(oversized), true);
  assert.deepEqual(io.calls.unsafeDeletes, []);
});

test("legacy cleanup is idempotent when destination commit succeeds before source retirement", async t => {
  const path = "/artifacts/thought_1007.txt";
  let allowRetirement = false;
  const io = installHarness(t, {
    sources: [path],
    retireResult: (snapshots, files, calls) => {
      if (!allowRetirement) return { deleted: [], retained: snapshots.map(snapshot => snapshot.path) };
      for (const snapshot of snapshots) files.delete(snapshot.path);
      return { deleted: snapshots.map(snapshot => snapshot.path), retained: [] };
    },
  });

  const first = await ThoughtLogger.cleanupLegacyArtifacts();
  const afterFirst = io.files.get(ThoughtLogger.LOG_PATH).content;
  const markerLinesAfterFirst = afterFirst.split("\n").filter(line => line.includes("LEGACY_ARTIFACT|"));

  allowRetirement = true;
  const second = await ThoughtLogger.cleanupLegacyArtifacts();
  const afterSecond = io.files.get(ThoughtLogger.LOG_PATH).content;
  const markerLinesAfterSecond = afterSecond.split("\n").filter(line => line.includes("LEGACY_ARTIFACT|"));

  assert.equal(first, 0);
  assert.equal(second, 1);
  assert.equal(io.files.has(path), false);
  assert.equal(markerLinesAfterFirst.length, 1);
  assert.equal(markerLinesAfterSecond.length, 1,
    "retry must reuse the already persisted migration marker instead of duplicating the thought");
});


test("legacy cleanup holds the thought-log queue through commit and source retirement", async t => {
  const path = "/artifacts/thought_1008.txt";
  let enteredResolve;
  let releaseResolve;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const blocked = new Promise(resolve => { releaseResolve = resolve; });
  const io = installHarness(t, {
    sources: [path],
    beforeCommit: async paths => {
      if (paths.includes(ThoughtLogger.LOG_PATH)) {
        enteredResolve();
        await blocked;
      }
    },
  });

  const migration = ThoughtLogger.cleanupLegacyArtifacts();
  await entered;
  let concurrentAppendFinished = false;
  const concurrentAppend = ThoughtLogger.appendThought("concurrent thought sentinel", "CONCURRENT")
    .then(result => {
      concurrentAppendFinished = true;
      return result;
    });

  await Promise.resolve();
  await Promise.resolve();
  assert.equal(concurrentAppendFinished, false,
    "ordinary thought writes must wait while migration holds the serialized thought-log queue");

  releaseResolve();
  const migrated = await migration;
  const appended = await concurrentAppend;

  assert.equal(migrated, 1);
  assert.equal(appended, true);
  const finalLog = io.files.get(ThoughtLogger.LOG_PATH).content;
  assert.ok(finalLog.includes("LEGACY_ARTIFACT|"));
  assert.ok(finalLog.includes("concurrent thought sentinel"));
});


test("legacy cleanup migrates large source directories in bounded resumable batches", async t => {
  const sources = Array.from({ length: 101 }, (_, index) =>
    "/artifacts/thought_" + (9912000 + index) + ".txt"
  );
  const io = installHarness(t, { sources });

  const first = await ThoughtLogger.cleanupLegacyArtifacts();
  assert.equal(first, 50, "one cleanup pass must retire at most 50 source files");
  assert.equal(sources.filter(path => io.files.has(path)).length, 51,
    "the first pass should leave the remaining 51 source files intact");

  const firstLog = io.files.get(ThoughtLogger.LOG_PATH)?.content || "";
  assert.equal(firstLog.split("\n").filter(line => line.includes("[LEGACY_ARTIFACT|")).length, 50);

  const second = await ThoughtLogger.cleanupLegacyArtifacts();
  assert.equal(second, 50, "the second pass should process the next bounded batch");
  assert.equal(sources.filter(path => io.files.has(path)).length, 1);

  const third = await ThoughtLogger.cleanupLegacyArtifacts();
  assert.equal(third, 1, "the final pass should retire the final source file");
  assert.equal(sources.filter(path => io.files.has(path)).length, 0);

  const finalLog = io.files.get(ThoughtLogger.LOG_PATH)?.content || "";
  assert.equal(finalLog.split("\n").filter(line => line.includes("[LEGACY_ARTIFACT|")).length, 101);
  for (const path of sources) {
    assert.ok(finalLog.includes(encodeURIComponent(path)),
      "every source path must have a durable migration marker");
  }
});


test("legacy cleanup can retire an already-recorded source when the FIFO log is full", async t => {
  const path = "/artifacts/thought_1009.txt";
  const content = "This exact source was committed during an earlier interrupted retirement.";
  const hash = await ThoughtLogger._legacyArtifactHash(path, content);
  const marker = "[LEGACY_ARTIFACT|" + encodeURIComponent(path) + "|" + hash + "]";
  const entry = marker + " " + JSON.stringify(content);
  const lines = Array.from({ length: ThoughtLogger.MAX_THOUGHTS - 1 }, (_, index) => "preserved-" + index);
  lines.push("[2026-12-26T00:00:00.000Z] [LEGACY_MIGRATION] " + entry);
  const initialLog = lines.join("\n") + "\n";
  const io = installHarness(t, {
    sources: [path],
    contents: { [path]: content },
    initialLog,
  });

  const retired = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(retired, 1,
    "a fully committed destination marker may retire its unchanged source without additional FIFO slots");
  assert.equal(io.files.has(path), false);
  assert.equal(io.files.get(ThoughtLogger.LOG_PATH).content, initialLog,
    "no new destination line is needed when the exact record is already present");
  assert.equal(io.calls.writes, 0,
    "full-capacity retry must not rewrite or evict the existing thought log");
  assert.deepEqual(io.calls.commitPaths, [[ThoughtLogger.LOG_PATH]]);
});


test("legacy cleanup retains a record when its timestamped destination line would exceed the per-entry limit", async t => {
  const path = "/artifacts/thought_1010.txt";
  const markerOnlyContent = "A";
  const hash = await ThoughtLogger._legacyArtifactHash(path, markerOnlyContent);
  const marker = "[LEGACY_ARTIFACT|" + encodeURIComponent(path) + "|" + hash + "]";
  const sourceLength = ThoughtLogger.MAX_THOUGHT_CHARS - marker.length - 3;
  const content = "A".repeat(sourceLength);
  const exactEntry = marker + " " + JSON.stringify(content);
  const finalLine = "[2026-12-26T21:00:00.000Z] [LEGACY_MIGRATION] " + exactEntry;
  assert.equal(exactEntry.length, ThoughtLogger.MAX_THOUGHT_CHARS,
    "fixture must fit the old marker+JSON-only check exactly");
  assert.ok(finalLine.length > ThoughtLogger.MAX_THOUGHT_CHARS,
    "the timestamp/source prefix makes the actual destination line oversized");

  const io = installHarness(t, { sources: [path], contents: { [path]: content } });
  const migrated = await ThoughtLogger.cleanupLegacyArtifacts();

  assert.equal(migrated, 0,
    "migration must refuse a record whose actual timestamped thought-log line exceeds the entry limit");
  assert.equal(io.files.has(path), true, "oversized destination record must retain its source");
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), false,
    "no invalid oversized thought-log line should be written");
  assert.deepEqual(io.calls.unsafeDeletes, []);
});
