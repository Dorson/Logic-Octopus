import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { VFS } from "../src/vfs.js";
import { EpisodicMemory } from "../src/agent/EpisodicMemory.js";
import { ActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function restoreAfter(testContext, originals) {
  testContext.after(() => {
    VFS.append = originals.append;
    VFS.read = originals.read;
    VFS.write = originals.write;
    VFS.commitPathsToIndexedDB = originals.commitPathsToIndexedDB;
    ThoughtLogger.appendThought = originals.appendThought;
    console.error = originals.consoleError;
    console.warn = originals.consoleWarn;
  });
}

function captureOriginals() {
  return {
    append: VFS.append,
    read: VFS.read,
    write: VFS.write,
    commitPathsToIndexedDB: VFS.commitPathsToIndexedDB,
    appendThought: ThoughtLogger.appendThought,
    consoleError: console.error,
    consoleWarn: console.warn
  };
}

function makeEpisodicMemory() {
  const memory = Object.create(EpisodicMemory.prototype);
  memory.logs = [{ timestamp: "2026-12-19T10:00:00.000Z", type: "logic", content: "A verified event remains available for later recall." }];
  memory.lastArchive = 1234;
  return memory;
}

test("episodic archive retains buffered events when VFS rejects append", async t => {
  const originals = captureOriginals();
  restoreAfter(t, originals);
  const memory = makeEpisodicMemory();
  const before = [...memory.logs];
  let appendCalls = 0;
  VFS.append = async (path, content) => {
    appendCalls++;
    assert.match(path, /^\/memory\/logs_\d{4}-\d{2}-\d{2}\.txt$/);
    assert.match(content, /verified event remains available/);
    return false;
  };
  console.error = () => {};

  await memory.archive();

  assert.equal(appendCalls, 1);
  assert.deepEqual(memory.logs, before, "rejected persistence must not discard the episodic buffer");
  assert.equal(memory.lastArchive, 1234, "failed persistence must not advance the archive timestamp");
});

test("episodic archive clears buffered events only after a successful append", async t => {
  const originals = captureOriginals();
  restoreAfter(t, originals);
  const memory = makeEpisodicMemory();
  let appendCalls = 0;
  VFS.read = async () => null;
  VFS.append = async (path, content) => {
    appendCalls++;
    assert.match(content, /LOGIC_OCTOPUS_ARCHIVE_BATCH/);
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => ({
    status: "COMMITTED", storage: "INDEXEDDB", paths, count: paths.length
  });

  await memory.archive();

  assert.equal(appendCalls, 1);
  assert.deepEqual(memory.logs, []);
  assert.ok(memory.lastArchive > 1234);
});

test("action outcome persistence stops before claiming success when scratchpad append is rejected", async t => {
  const originals = captureOriginals();
  restoreAfter(t, originals);
  const engine = Object.create(ActionStreamEngine.prototype);
  let readCalls = 0;
  let writeCalls = 0;
  let thoughtCalls = 0;
  VFS.append = async () => false;
  VFS.read = async () => { readCalls++; return null; };
  VFS.write = async () => { writeCalls++; return true; };
  ThoughtLogger.appendThought = async () => { thoughtCalls++; };
  console.warn = () => {};

  await engine._produceGoalOutcomeArtifact(
    { desc: "bounded persistence regression" },
    { tool: "test_tool", args: "" },
    "The action completed successfully."
  );

  assert.equal(readCalls, 0, "structured artifact work must not proceed after the scratchpad append failed");
  assert.equal(writeCalls, 0);
  assert.equal(thoughtCalls, 0, "no success-looking thought log may be emitted");
});

test("action outcome persistence stops before success telemetry when artifact JSON write is rejected", async t => {
  const originals = captureOriginals();
  restoreAfter(t, originals);
  const engine = Object.create(ActionStreamEngine.prototype);
  let writeCalls = 0;
  let thoughtCalls = 0;
  VFS.append = async () => true;
  VFS.read = async () => null;
  VFS.write = async () => { writeCalls++; return false; };
  ThoughtLogger.appendThought = async () => { thoughtCalls++; };
  console.warn = () => {};

  await engine._produceGoalOutcomeArtifact(
    { desc: "bounded persistence regression" },
    { tool: "test_tool", args: "" },
    "The action completed successfully."
  );

  assert.equal(writeCalls, 1);
  assert.equal(thoughtCalls, 0, "the completion thought must not describe a rejected artifact write as durable");
});

test("completed-goal and swarm append writers explicitly inspect the VFS result", async () => {
  const [goalManager, swarm] = await Promise.all([
    readFile(new URL("../src/cognition/GoalManager.js", import.meta.url), "utf8"),
    readFile(new URL("../src/swarm.js", import.meta.url), "utf8")
  ]);

  assert.match(goalManager, /requireVfsMutationSucceeded\(\s*await VFS\.append\(/);
  assert.match(goalManager, /GoalManager: completed-goal audit record was not persisted/);
  assert.match(swarm, /requireVfsMutationSucceeded\(\s*await VFS\.append\(longTermPath, entry\)/);
  assert.match(swarm, /Swarm memory sync was ingested but not archived/);
});

