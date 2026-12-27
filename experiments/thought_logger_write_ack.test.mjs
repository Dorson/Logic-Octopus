import test from "node:test";
import assert from "node:assert/strict";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { VFS } from "../src/vfs.js";

function installVfs(t, { writeAccepted = true } = {}) {
  const original = {
    files: VFS.files,
    read: VFS.read,
    write: VFS.write,
    thoughtQueue: ThoughtLogger._thoughtQueue,
    scratchpadQueue: ThoughtLogger._scratchpadQueue
  };
  const files = new Map();
  const writes = [];
  let modified = 1000;

  VFS.files = files;
  VFS.read = async path => files.get(path)?.content ?? null;
  VFS.write = async (path, content) => {
    writes.push({ path, content });
    if (writeAccepted !== true) return false;
    files.set(path, {
      path,
      content,
      size: content?.byteLength ?? content?.length ?? 0,
      modified: ++modified
    });
    return true;
  };
  ThoughtLogger._thoughtQueue = Promise.resolve();
  ThoughtLogger._scratchpadQueue = Promise.resolve();

  t.after(() => {
    VFS.files = original.files;
    VFS.read = original.read;
    VFS.write = original.write;
    ThoughtLogger._thoughtQueue = original.thoughtQueue;
    ThoughtLogger._scratchpadQueue = original.scratchpadQueue;
  });

  return { files, writes };
}

test("appendThought returns false when VFS rejects the rolling-log write", async t => {
  const io = installVfs(t, { writeAccepted: false });
  io.files.set(ThoughtLogger.LOG_PATH, {
    path: ThoughtLogger.LOG_PATH,
    content: "previous durable thought\n",
    size: 23,
    modified: 1000
  });

  const result = await ThoughtLogger.appendThought("write rejected", "TEST");

  assert.equal(result, false);
  assert.equal(io.writes.length, 1);
  assert.equal(io.writes[0].path, ThoughtLogger.LOG_PATH);
  assert.equal(io.files.get(ThoughtLogger.LOG_PATH).content, "previous durable thought\n");
});

test("appendScratchpad returns false when VFS rejects the scratchpad write", async t => {
  const io = installVfs(t, { writeAccepted: false });
  io.files.set(ThoughtLogger.SCRATCHPAD_PATH, {
    path: ThoughtLogger.SCRATCHPAD_PATH,
    content: "previous active context\n",
    size: 24,
    modified: 1000
  });

  const result = await ThoughtLogger.appendScratchpad("scratchpad write rejected");

  assert.equal(result, false);
  assert.equal(io.writes.length, 1);
  assert.equal(io.writes[0].path, ThoughtLogger.SCRATCHPAD_PATH);
  assert.equal(io.files.get(ThoughtLogger.SCRATCHPAD_PATH).content, "previous active context\n");
});

test("appendThought reports success after a confirmed VFS write", async t => {
  const io = installVfs(t);
  const result = await ThoughtLogger.appendThought("confirmed thought", "TEST");

  assert.equal(result, true);
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), true);
  assert.match(io.files.get(ThoughtLogger.LOG_PATH).content, /\[TEST\] confirmed thought\n$/);
});

test("appendScratchpad reports success after a confirmed VFS write", async t => {
  const io = installVfs(t);
  const result = await ThoughtLogger.appendScratchpad("confirmed active context");

  assert.equal(result, true);
  assert.equal(io.files.has(ThoughtLogger.SCRATCHPAD_PATH), true);
  assert.match(io.files.get(ThoughtLogger.SCRATCHPAD_PATH).content, /confirmed active context\n$/);
});
