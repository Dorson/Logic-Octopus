import test from "node:test";
import assert from "node:assert/strict";
import { VFS } from "../src/vfs.js";
import { EpisodicMemory } from "../src/agent/EpisodicMemory.js";

function makeMemory(events = []) {
  const memory = Object.create(EpisodicMemory.prototype);
  memory.agent = null;
  memory.logs = [...events];
  memory.lastArchive = 1234;
  memory._pendingArchiveBatch = null;
  memory._archivePromise = null;
  memory._archiveSequence = 0;
  return memory;
}

function installVfsHarness(t, { commit } = {}) {
  const original = {
    read: VFS.read,
    append: VFS.append,
    commit: VFS.commitPathsToIndexedDB,
    consoleError: console.error
  };
  const working = new Map();
  const durable = new Map();
  const calls = { reads: 0, appends: 0, commits: 0 };
  VFS.read = async path => {
    calls.reads++;
    return working.get(path) ?? null;
  };
  VFS.append = async (path, content) => {
    calls.appends++;
    working.set(path, (working.get(path) ?? "") + content);
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => {
    calls.commits++;
    if (commit) return commit({ paths, working, durable, calls });
    for (const path of paths) durable.set(path, working.get(path));
    return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
  };
  console.error = () => {};
  t.after(() => {
    VFS.read = original.read;
    VFS.append = original.append;
    VFS.commitPathsToIndexedDB = original.commit;
    console.error = original.consoleError;
  });
  return { working, durable, calls };
}

test("episodic archive retries an ambiguous durable acknowledgement without appending twice", async t => {
  let first = true;
  const harness = installVfsHarness(t, {
    commit: async ({ paths, working, durable }) => {
      // Model a transaction that committed but whose acknowledgement/read-back
      // was lost before the caller could safely clear its source buffer.
      for (const path of paths) durable.set(path, working.get(path));
      if (first) {
        first = false;
        throw new Error("synthetic acknowledgement lost after durable commit");
      }
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });
  const event = {
    timestamp: "2026-12-19T10:00:00.000Z",
    type: "logic",
    content: "A durable archive batch must not be duplicated after retry."
  };
  const memory = makeMemory([event]);
  const originalLastArchive = memory.lastArchive;

  assert.equal(await memory.archive(), false);
  assert.deepEqual(memory.logs, [event], "source events remain buffered until verified commit acknowledgement");
  assert.equal(memory.lastArchive, originalLastArchive);
  assert.equal(harness.calls.appends, 1);
  assert.equal(harness.calls.commits, 1);

  const path = [...harness.durable.keys()][0];
  const durableAfterUncertainAck = harness.durable.get(path);
  const marker = memory._pendingArchiveBatch.marker;
  assert.ok(durableAfterUncertainAck.includes(marker));

  assert.equal(await memory.archive(), true);
  assert.deepEqual(memory.logs, []);
  assert.equal(harness.calls.appends, 1, "retry detects the already-appended batch marker");
  assert.equal(harness.calls.commits, 2);
  assert.equal(harness.durable.get(path).split(marker).length - 1, 1);
  assert.ok(memory.lastArchive > originalLastArchive);
});

test("events arriving during an archive commit survive and are archived by the next batch", async t => {
  let enteredResolve;
  let releaseResolve;
  const entered = new Promise(resolve => { enteredResolve = resolve; });
  const blocked = new Promise(resolve => { releaseResolve = resolve; });
  let firstCommit = true;
  const harness = installVfsHarness(t, {
    commit: async ({ paths, working, durable }) => {
      if (firstCommit) {
        firstCommit = false;
        enteredResolve();
        await blocked;
      }
      for (const path of paths) durable.set(path, working.get(path));
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });

  const firstEvent = {
    timestamp: "2026-12-19T10:00:00.000Z",
    type: "logic",
    content: "The first event belongs to the in-flight archive snapshot."
  };
  const laterEvent = {
    timestamp: "2026-12-19T10:00:01.000Z",
    type: "observation",
    content: "This later event must stay in the live buffer during commit."
  };
  const memory = makeMemory([firstEvent]);

  const firstArchive = memory.archive();
  await entered;
  memory.logs.push(laterEvent);
  const overlappingArchive = memory.archive();
  assert.equal(overlappingArchive, firstArchive, "overlapping archive calls share one in-flight operation");
  releaseResolve();
  assert.equal(await firstArchive, true);

  assert.deepEqual(memory.logs, [laterEvent], "only the committed snapshot is removed");
  const path = [...harness.durable.keys()][0];
  const firstDurableText = harness.durable.get(path);
  assert.match(firstDurableText, /first event belongs to the in-flight archive snapshot/);
  assert.doesNotMatch(firstDurableText, /later event must stay in the live buffer/);

  assert.equal(await memory.archive(), true);
  assert.deepEqual(memory.logs, []);
  const finalDurableText = harness.durable.get(path);
  assert.match(finalDurableText, /later event must stay in the live buffer/);
  assert.equal(harness.calls.appends, 2, "one append per distinct archive batch");
  assert.equal(harness.calls.commits, 2);
});

test("rejected strict commit preserves events and pending batch for a later retry", async t => {
  let reject = true;
  const harness = installVfsHarness(t, {
    commit: async ({ paths, working, durable }) => {
      if (reject) {
        reject = false;
        throw Object.assign(new Error("IndexedDB unavailable"), { code: "VFS_INDEXEDDB_UNAVAILABLE" });
      }
      for (const path of paths) durable.set(path, working.get(path));
      return { status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length };
    }
  });
  const event = {
    timestamp: "2026-12-19T10:00:00.000Z",
    type: "memory",
    content: "The durable source buffer remains available while storage is unavailable."
  };
  const memory = makeMemory([event]);

  assert.equal(await memory.archive(), false);
  assert.deepEqual(memory.logs, [event]);
  const pendingId = memory._pendingArchiveBatch.id;
  assert.equal(harness.calls.appends, 1);

  assert.equal(await memory.archive(), true);
  assert.deepEqual(memory.logs, []);
  assert.equal(memory._pendingArchiveBatch, null);
  assert.equal(harness.calls.appends, 1);
  assert.equal(harness.calls.commits, 2);
  assert.ok([...harness.durable.values()][0].includes(pendingId));
});
