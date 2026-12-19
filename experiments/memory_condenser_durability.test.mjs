import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { bus } from "../src/bus.js";
import { MemoryCondenser } from "../src/cognition/MemoryCondenser.js";

const DAILY_PATHS = [
  "/memory/logs_2099-12-01.txt",
  "/memory/logs_2099-12-02.txt",
  "/memory/logs_2099-12-03.txt"
];

function makeDailyContent(index) {
  return "Daily source " + index +
    " records a distinctive confirmed observation about the observatory system and causal event.";
}

function installHarness(t, { commit } = {}) {
  bus.emit("SYS_METRICS", { ent: 0.5 });
  const originals = {
    files: VFS.files,
    list: VFS.list,
    read: VFS.read,
    write: VFS.write,
    commit: VFS.commitPathsToIndexedDB,
    deleteMany: VFS.deleteManyIfUnchanged,
    scoreSentence: MemoryCondenser.scoreSentence,
    generateSummary: MemoryCondenser.generateSummaryFromScored,
    isCondensing: MemoryCondenser._isCondensing
  };
  const contents = new Map();
  const durable = new Map();
  const calls = { writes: 0, commits: 0, retirements: 0, summaries: [] };
  let clock = 100;
  const files = new Map();
  DAILY_PATHS.forEach((path, index) => {
    const content = makeDailyContent(index + 1);
    contents.set(path, content);
    files.set(path, {
      path,
      content,
      size: content.length,
      modified: clock++,
      created: clock,
      type: "text/plain"
    });
  });
  VFS.files = files;
  VFS.list = prefix => [...VFS.files.keys()].filter(path => path.startsWith(prefix)).sort();
  VFS.read = async path => contents.get(path) ?? null;
  VFS.write = async (path, content) => {
    calls.writes++;
    const old = VFS.files.get(path);
    const metadata = {
      path,
      content,
      size: content.length,
      modified: clock++,
      created: old?.created ?? clock,
      type: "text/plain"
    };
    VFS.files.set(path, metadata);
    contents.set(path, content);
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => {
    calls.commits++;
    if (commit) return commit({ paths, contents, durable, files, calls });
    for (const path of paths) durable.set(path, contents.get(path));
    return {
      status: "COMMITTED",
      storage: "INDEXEDDB",
      paths: [...paths],
      count: paths.length
    };
  };
  VFS.deleteManyIfUnchanged = async snapshots => {
    calls.retirements++;
    const retained = snapshots.filter(snapshot => {
      const current = files.get(snapshot.path);
      return !current ||
        current.modified !== snapshot.modified ||
        current.size !== snapshot.size ||
        contents.get(snapshot.path) !== snapshot.content;
    }).map(snapshot => snapshot.path);
    if (retained.length > 0) return { deleted: [], retained };
    for (const snapshot of snapshots) {
      files.delete(snapshot.path);
      contents.delete(snapshot.path);
    }
    return { deleted: snapshots.map(snapshot => snapshot.path), retained: [] };
  };
  MemoryCondenser.scoreSentence = () => 1;
  MemoryCondenser.generateSummaryFromScored = scored => {
    const summary = scored.map(item => item.s).join("\n");
    calls.summaries.push(summary);
    return summary;
  };
  MemoryCondenser._isCondensing = false;

  t.after(() => {
    VFS.files = originals.files;
    VFS.list = originals.list;
    VFS.read = originals.read;
    VFS.write = originals.write;
    VFS.commitPathsToIndexedDB = originals.commit;
    VFS.deleteManyIfUnchanged = originals.deleteMany;
    MemoryCondenser.scoreSentence = originals.scoreSentence;
    MemoryCondenser.generateSummaryFromScored = originals.generateSummary;
    MemoryCondenser._isCondensing = originals.isCondensing;
  });
  return { contents, durable, files, calls };
}

function weekPath() {
  const week = MemoryCondenser.getWeekNumber(new Date("2099-12-01"));
  return "/memory/week_2099-W" + week + ".txt";
}

test("weekly condensation retains every daily source when strict IndexedDB commit fails", async t => {
  const harness = installHarness(t, {
    commit: async () => {
      throw Object.assign(new Error("synthetic IndexedDB transaction abort"), {
        code: "VFS_INDEXEDDB_COMMIT_FAILED"
      });
    }
  });

  const result = await MemoryCondenser.condense();

  assert.match(result, /No weeks durably condensed/);
  assert.ok(DAILY_PATHS.every(path => harness.files.has(path)));
  assert.equal(harness.calls.retirements, 0, "source retirement must not run after failed commit");
  assert.equal(harness.calls.commits, 1);
  assert.ok(harness.contents.has(weekPath()), "the staged weekly copy may remain in memory for retry");
  assert.equal(harness.durable.has(weekPath()), false, "the failed replacement was not durable");
});

test("ambiguous weekly commit retry does not duplicate summary sections and retires only after verification", async t => {
  let first = true;
  const harness = installHarness(t, {
    commit: async ({ paths, contents, durable }) => {
      for (const path of paths) durable.set(path, contents.get(path));
      if (first) {
        first = false;
        throw new Error("synthetic acknowledgement lost after actual transaction commit");
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  await MemoryCondenser.condense();
  assert.ok(DAILY_PATHS.every(path => harness.files.has(path)));
  assert.equal(harness.calls.retirements, 0);

  const weekly = weekPath();
  const committedAfterLostAck = harness.durable.get(weekly);
  assert.equal(typeof committedAfterLostAck, "string");
  const sourceMarkers = DAILY_PATHS.map(path => {
    const source = harness.contents.get(path);
    const header = "<!-- LOGIC_OCTOPUS_DAILY_SOURCE|" + encodeURIComponent(path) +
      "|" + source.length + "|";
    const line = committedAfterLostAck.split("\n").find(item => item.startsWith(header));
    assert.ok(line, "a deterministic source marker should be part of the durable summary");
    return line;
  });

  const secondResult = await MemoryCondenser.condense();
  assert.match(secondResult, /Durably condensed 1 week/);
  assert.equal(harness.calls.writes, 1, "retry reuses the already staged weekly replacement");
  assert.equal(harness.calls.commits, 2);
  assert.equal(harness.files.size, 1, "only the weekly summary remains in the VFS");
  const finalWeekly = harness.durable.get(weekly);
  for (const marker of sourceMarkers) {
    assert.equal(finalWeekly.split(marker).length - 1, 1, "each source marker appears exactly once");
  }
});

test("daily append during weekly commit prevents partial deletion; retry summarizes only the appended tail", async t => {
  let injectAppend = true;
  const appendedSentence = "A later appended event records a new independent observation for future recall.";
  const harness = installHarness(t, {
    commit: async ({ paths, contents, durable, files }) => {
      if (injectAppend) {
        injectAppend = false;
        const path = DAILY_PATHS[2];
        const appended = contents.get(path) + "\n" + appendedSentence;
        contents.set(path, appended);
        const metadata = files.get(path);
        files.set(path, {
          ...metadata,
          content: appended,
          size: appended.length,
          modified: metadata.modified + 100
        });
      }
      for (const path of paths) durable.set(path, contents.get(path));
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  const firstResult = await MemoryCondenser.condense();
  assert.match(firstResult, /retained 3 changed or stale source snapshot/);
  assert.ok(DAILY_PATHS.every(path => harness.files.has(path)),
    "atomic retirement keeps the whole source batch when one file changed during commit");

  const callsBeforeRetry = harness.calls.retirements;
  const secondResult = await MemoryCondenser.condense();
  assert.match(secondResult, /Durably condensed 1 week/);
  assert.equal(harness.calls.retirements, callsBeforeRetry + 1);
  assert.equal(harness.files.size, 1, "all daily source files are retired after the unchanged retry");
  assert.equal(harness.calls.summaries.length, 2);
  assert.ok(harness.calls.summaries[1].includes(appendedSentence));
  assert.ok(!harness.calls.summaries[1].includes("Daily source 3 records"),
    "the already summarized prefix is not summarized a second time");
});

test("VFS batch retirement is all-or-nothing when one inspected source snapshot is stale", async t => {
  const originals = {
    files: VFS.files,
    totalSize: VFS._totalSize,
    cacheQueue: VFS._cacheQueue,
    cacheSize: VFS._cacheSize,
    dirtySet: VFS._dirtySet,
    acquireLock: VFS._acquireLock,
    scheduleSave: VFS.scheduleSave,
    cleanSemanticIndex: VFS._cleanSemanticIndex
  };
  const files = new Map([
    ["/memory/a.txt", { path: "/memory/a.txt", content: "first", size: 5, modified: 1 }],
    ["/memory/b.txt", { path: "/memory/b.txt", content: "second", size: 6, modified: 2 }]
  ]);
  VFS.files = files;
  VFS._totalSize = 11;
  VFS._cacheQueue = ["/memory/a.txt", "/memory/b.txt"];
  VFS._cacheSize = 11;
  VFS._dirtySet = new Set();
  VFS._acquireLock = async () => () => {};
  VFS.scheduleSave = () => {};
  VFS._cleanSemanticIndex = () => {};

  t.after(() => {
    VFS.files = originals.files;
    VFS._totalSize = originals.totalSize;
    VFS._cacheQueue = originals.cacheQueue;
    VFS._cacheSize = originals.cacheSize;
    VFS._dirtySet = originals.dirtySet;
    VFS._acquireLock = originals.acquireLock;
    VFS.scheduleSave = originals.scheduleSave;
    VFS._cleanSemanticIndex = originals.cleanSemanticIndex;
  });

  const staleBatch = await VFS.deleteManyIfUnchanged([
    { path: "/memory/a.txt", content: "first", size: 5, modified: 1 },
    { path: "/memory/b.txt", content: "changed", size: 7, modified: 3 }
  ]);
  assert.deepEqual(staleBatch, { deleted: [], retained: ["/memory/b.txt"] });
  assert.equal(VFS.files.size, 2, "no source is removed on a partially stale snapshot batch");

  const currentBatch = await VFS.deleteManyIfUnchanged([
    { path: "/memory/a.txt", content: "first", size: 5, modified: 1 },
    { path: "/memory/b.txt", content: "second", size: 6, modified: 2 }
  ]);
  assert.deepEqual(currentBatch, {
    deleted: ["/memory/a.txt", "/memory/b.txt"],
    retained: []
  });
  assert.equal(VFS.files.size, 0);
  assert.equal(VFS._totalSize, 0);
});
