import test from "node:test";
import assert from "node:assert/strict";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { VFS } from "../src/vfs.js";

function stubVfs(t, options = {}) {
  const keys = ["files", "_dirtySet", "_totalSize", "write", "read", "list", "deleteIfUnchanged", "commitPathsToIndexedDB", "save"];
  const original = Object.fromEntries(keys.map(key => [key, VFS[key]]));
  const files = new Map(), dirty = new Set(), commits = [];
  const state = {
    failWritePaths: new Set(options.failWritePaths || []),
    failCommits: options.failCommits || 0,
    unconfirmedCommits: options.unconfirmedCommits || 0,
    failDeletes: options.failDeletes || 0,
    failSaves: options.failSaves || 0,
    changeBeforeDelete: false,
    nextModified: 1000,
  };
  VFS.files = files;
  VFS._dirtySet = dirty;
  VFS._totalSize = 0;
  VFS.read = async path => files.get(path)?.content ?? null;
  VFS.list = prefix => [...files.keys()].filter(path => path.startsWith(prefix)).sort();
  VFS.write = async (path, content, metadata = {}) => {
    if (state.failWritePaths.has(path)) return false;
    const previous = files.get(path);
    const size = typeof content === "string" ? content.length : (content?.byteLength ?? 0);
    files.set(path, {
      path, content, size, modified: ++state.nextModified,
      created: previous?.created ?? state.nextModified,
      origin: metadata.origin || "self",
      generatedBySelf: metadata.generatedBySelf === true,
      isScratchpad: metadata.isScratchpad === true,
    });
    VFS._totalSize += size - (previous?.size || 0);
    dirty.add(path);
    return true;
  };
  VFS.deleteIfUnchanged = async (path, expected) => {
    const current = files.get(path);
    if (!current) return false;
    if (state.changeBeforeDelete) {
      state.changeBeforeDelete = false;
      files.set(path, {
        ...current,
        content: current.content + " concurrent append",
        size: current.size + 17,
        modified: ++state.nextModified,
      });
      return false;
    }
    if (current.modified !== expected.modified || current.size !== expected.size || current.content !== expected.content) return false;
    if (state.failDeletes > 0) { state.failDeletes--; return false; }
    files.delete(path);
    VFS._totalSize -= current.size;
    dirty.add(path);
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => {
    if (state.failCommits > 0) { state.failCommits--; throw new Error("synthetic strict commit failure"); }
    if (state.unconfirmedCommits > 0) {
      state.unconfirmedCommits--;
      return { status: "COMMITTED", storage: "MEMORY", paths: [...paths], count: paths.length };
    }
    for (const path of paths) if (!files.has(path)) throw new Error("strict commit path missing: " + path);
    commits.push([...paths]);
    for (const path of paths) dirty.delete(path);
    return { status: "COMMITTED", storage: "INDEXEDDB", paths: [...paths], count: paths.length };
  };
  VFS.save = async () => {
    if (state.failSaves > 0) { state.failSaves--; return false; }
    dirty.clear();
    return true;
  };
  const oldThoughtQueue = ThoughtLogger._thoughtQueue;
  const oldScratchQueue = ThoughtLogger._scratchpadQueue;
  ThoughtLogger._thoughtQueue = Promise.resolve();
  ThoughtLogger._scratchpadQueue = Promise.resolve();
  t.after(() => {
    for (const key of keys) VFS[key] = original[key];
    ThoughtLogger._thoughtQueue = oldThoughtQueue;
    ThoughtLogger._scratchpadQueue = oldScratchQueue;
  });
  return { files, dirty, commits, state };
}

function addSource(io, path, content, modified = 123) {
  io.files.set(path, { path, content, size: content.length, modified, created: modified });
}

function extractContent(log, key) {
  const prefix = `[LEGACY_MIGRATION id=${key} part=`;
  const lines = log.split("\n").filter(line => line.includes(prefix));
  const parts = lines.map(line => {
    const match = line.match(/\[LEGACY_MIGRATION id=[a-f0-9]+ part=(\d+)\/(\d+) path=[^\]]+\] (.*)$/);
    assert.ok(match);
    return { part: Number(match[1]), total: Number(match[2]), payload: match[3] };
  }).sort((a,b) => a.part - b.part);
  if (!parts.length) return null;
  assert.equal(parts.length, parts[0].total);
  assert.deepEqual(parts.map(p => p.part), Array.from({length: parts[0].total}, (_, i) => i + 1));
  return JSON.parse(`"${parts.map(p => p.payload).join("")}"`);
}

test("appendThought returns false when VFS rejects its write", async t => {
  const io = stubVfs(t, { failWritePaths: [ThoughtLogger.LOG_PATH] });
  assert.equal(await ThoughtLogger.appendThought("not durable"), false);
  assert.equal(io.files.has(ThoughtLogger.LOG_PATH), false);
});

test("appendScratchpad returns false when VFS rejects its write", async t => {
  const io = stubVfs(t, { failWritePaths: [ThoughtLogger.SCRATCHPAD_PATH] });
  assert.equal(await ThoughtLogger.appendScratchpad("not durable"), false);
  assert.equal(io.files.has(ThoughtLogger.SCRATCHPAD_PATH), false);
});

test("migration round-trips long Unicode and multiline content before deleting the source", async t => {
  const io = stubVfs(t);
  const original = "line one\nline two\t" + "🧭".repeat(4_000);
  const path = "/artifacts/thought_123.txt";
  addSource(io, path, original);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 1);
  assert.equal(io.files.has(path), false);
  const log = io.files.get(ThoughtLogger.LOG_PATH).content;
  const key = log.match(/\[LEGACY_MIGRATION id=([a-f0-9]{16}) part=/)?.[1];
  assert.ok(key);
  assert.equal(extractContent(log, key), original);
  assert.ok(io.commits.some(paths => paths.includes(ThoughtLogger.LOG_PATH) && paths.includes(ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH)));
});

test("rejected manifest write keeps source and restores the previous thought log", async t => {
  const io = stubVfs(t, { failWritePaths: [ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH] });
  const path = "/artifacts/thought_124.txt";
  addSource(io, path, "retain on failed write");
  io.files.set(ThoughtLogger.LOG_PATH, { path: ThoughtLogger.LOG_PATH, content: "prior thought\n", size: 13, modified: 90, created: 90 });
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), true);
  assert.equal(io.files.get(ThoughtLogger.LOG_PATH).content, "prior thought\n");
  assert.equal(io.commits.length, 0);
});

test("strict commit failure retains source and retry does not duplicate migrated content", async t => {
  const io = stubVfs(t, { failCommits: 1 });
  const path = "/artifacts/thought_125.txt";
  const original = "retry safely\n" + "reasoning ".repeat(600);
  addSource(io, path, original);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), true);
  const key = io.files.get(ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH)?.content
    ? JSON.parse(io.files.get(ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH).content).entries[0].key
    : io.files.get(ThoughtLogger.LOG_PATH).content.match(/\[LEGACY_MIGRATION id=([a-f0-9]{16}) part=/)?.[1];
  assert.ok(key);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 1);
  assert.equal(io.files.has(path), false);
  assert.equal(extractContent(io.files.get(ThoughtLogger.LOG_PATH).content, key), original);
});

test("an unconfirmed non-IndexedDB commit never deletes a legacy source", async t => {
  const io = stubVfs(t, { unconfirmedCommits: 1 });
  const path = "/artifacts/thought_131.txt";
  addSource(io, path, "retain until IndexedDB confirms");
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), true);
  assert.equal(io.deletions.length, 0);
});

test("migration queue initializes safely on a fresh module state", async t => {
  const io = stubVfs(t);
  delete ThoughtLogger._thoughtQueue;
  const path = "/artifacts/thought_132.txt";
  addSource(io, path, "fresh startup queue");
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 1);
  assert.equal(io.files.has(path), false);
});

test("failed conditional deletion keeps receipt and source; retry does not duplicate content", async t => {
  const io = stubVfs(t, { failDeletes: 1 });
  const path = "/artifacts/thought_126.txt", original = "retry deletion after source retirement failure";
  addSource(io, path, original);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), true);
  const key = JSON.parse(io.files.get(ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH).content).entries[0].key;
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 1);
  assert.equal(io.files.has(path), false);
  assert.equal(extractContent(io.files.get(ThoughtLogger.LOG_PATH).content, key), original);
});

test("changed source snapshot is never deleted based on stale content", async t => {
  const io = stubVfs(t), path = "/artifacts/thought_127.txt";
  addSource(io, path, "original content");
  io.state.changeBeforeDelete = true;
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), true);
  assert.match(io.files.get(path).content, /concurrent append/);
});

test("unreadable and empty legacy files are conservatively retained", async t => {
  const io = stubVfs(t);
  addSource(io, "/artifacts/thought_128.txt", "");
  addSource(io, "/artifacts/thought_129.txt", "unreadable");
  const read = VFS.read;
  VFS.read = async path => path.endsWith("129.txt") ? null : read(path);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has("/artifacts/thought_128.txt"), true);
  assert.equal(io.files.has("/artifacts/thought_129.txt"), true);
});

test("failed deletion save leaves receipt available for a reloaded source and retry", async t => {
  const io = stubVfs(t, { failSaves: 1 });
  const path = "/artifacts/thought_130.txt", original = "save failure retry";
  addSource(io, path, original);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 0);
  assert.equal(io.files.has(path), false);
  io.files.set(path, { path, content: original, size: original.length, modified: 123, created: 123 });
  io.dirty.add(path);
  assert.equal(await ThoughtLogger.cleanupLegacyArtifacts(), 1);
  assert.equal(io.files.has(path), false);
  const manifest = JSON.parse(io.files.get(ThoughtLogger.LEGACY_MIGRATION_MANIFEST_PATH).content);
  assert.equal(manifest.entries.length, 0);
  const log = io.files.get(ThoughtLogger.LOG_PATH).content;
  const key = log.match(/\[LEGACY_MIGRATION id=([a-f0-9]{16}) part=/)?.[1];
  assert.equal(extractContent(log, key), original);
});
