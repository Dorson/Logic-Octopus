import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MemoryRecallIndex, buildMemoryRecallChunks, visitMemoryRecallFileChunks } from "../src/memory/MemoryRecallIndex.js";

function makeBits(value) {
  const bits = new Uint32Array(8);
  bits[0] = value >>> 0;
  return bits;
}

function chunk(text, value = 1) {
  return { text, bits: makeBits(value) };
}

test("memory recall chunking preserves boundaries and the existing minimum length", () => {
  const input = "This memory entry is long enough to be considered a recall chunk.\n\nshort\n\nA second independent memory entry is also sufficiently long.";
  const result = buildMemoryRecallChunks(input, text => makeBits(text.length));
  assert.equal(result.length, 2);
  assert.match(result[0].text, /^This memory entry/);
  assert.match(result[1].text, /^A second independent/);
  assert.ok(result.every(item => item.bits instanceof Uint32Array && item.bits.length === 8));
});

test("unchanged VFS file versions reuse encoded chunks without reading or encoding again", async () => {
  const index = new MemoryRecallIndex();
  const files = new Map([["/memory/logs_2026-12-19.txt", { modified: 100, size: 130 }]]);
  let reads = 0;
  let encodes = 0;
  const vfs = {
    files,
    async read(path) {
      reads++;
      assert.equal(path, "/memory/logs_2026-12-19.txt");
      return "A recently archived episodic event remains available for retrieval."; 
    }
  };
  const encode = () => { encodes++; return makeBits(encodes); };

  const first = [];
  const second = [];
  await visitMemoryRecallFileChunks(index, vfs, "/memory/logs_2026-12-19.txt", encode, chunk => first.push(chunk));
  await visitMemoryRecallFileChunks(index, vfs, "/memory/logs_2026-12-19.txt", encode, chunk => second.push(chunk));

  assert.equal(reads, 1);
  assert.equal(encodes, 1);
  assert.equal(first.length, 1);
  assert.deepEqual(Array.from(first[0].bits), Array.from(second[0].bits));
  assert.deepEqual(index.getStats(), { fileCount: 1, chunkCount: 1, estimatedBytes: index.getStats().estimatedBytes, maxFiles: 128, maxChunks: 4096, maxBytes: 2 * 1024 * 1024 });
});

test("same-size updates with a new VFS modified timestamp rebuild the cache", async () => {
  const index = new MemoryRecallIndex();
  const files = new Map([["/memory/week_2026-W51.txt", { modified: 100, size: 80 }]]);
  let reads = 0;
  let encodes = 0;
  const vfs = { files, async read() { reads++; return "A historical weekly memory entry for stable exact-version cache validation."; } };
  const encode = () => { encodes++; return makeBits(encodes); };

  const first = [];
  const second = [];
  await visitMemoryRecallFileChunks(index, vfs, "/memory/week_2026-W51.txt", encode, chunk => first.push(chunk));
  files.set("/memory/week_2026-W51.txt", { modified: 101, size: 80 });
  await visitMemoryRecallFileChunks(index, vfs, "/memory/week_2026-W51.txt", encode, chunk => second.push(chunk));

  assert.equal(first[0].bits[0], 1);
  assert.equal(second[0].bits[0], 2);
  assert.equal(reads, 2);
  assert.equal(encodes, 2);
});

test("cache invalidation forces a fresh read even when the metadata version is unchanged", async () => {
  const index = new MemoryRecallIndex();
  const files = new Map([["/memory/long_term.txt", { modified: 10, size: 75 }]]);
  let reads = 0;
  let encodes = 0;
  const vfs = { files, async read() { reads++; return "A compact durable memory record for invalidation testing."; } };
  const encode = () => { encodes++; return makeBits(encodes); };

  await visitMemoryRecallFileChunks(index, vfs, "/memory/long_term.txt", encode, () => {});
  assert.equal(index.invalidate("/memory/long_term.txt"), true);
  await visitMemoryRecallFileChunks(index, vfs, "/memory/long_term.txt", encode, () => {});

  assert.equal(reads, 2);
  assert.equal(encodes, 2);
});

test("missing VFS version metadata falls back to source reads and is never cached", async () => {
  const index = new MemoryRecallIndex();
  let reads = 0;
  let encodes = 0;
  const vfs = { files: new Map(), async read() { reads++; return "This archived memory must be read when metadata is unavailable."; } };
  const encode = () => { encodes++; return makeBits(encodes); };

  await visitMemoryRecallFileChunks(index, vfs, "/memory/logs_2026-12-19.txt", encode, () => {});
  await visitMemoryRecallFileChunks(index, vfs, "/memory/logs_2026-12-19.txt", encode, () => {});

  assert.equal(reads, 2);
  assert.equal(encodes, 2);
  assert.equal(index.getStats().fileCount, 0);
});

test("oversized files remain fully queryable but are not truncated into the bounded cache", async () => {
  const index = new MemoryRecallIndex({ maxFiles: 4, maxChunks: 1, maxBytes: 4096 });
  const files = new Map([["/memory/long_term.txt", { modified: 100, size: 200 }]]);
  let reads = 0;
  const vfs = {
    files,
    async read() {
      reads++;
      return "First archived memory entry is safely longer than twenty characters.\n\nSecond archived memory entry is also longer than twenty characters."; 
    }
  };
  const encode = text => makeBits(text.length);

  const result = [];
  const total = await visitMemoryRecallFileChunks(index, vfs, "/memory/long_term.txt", encode, chunk => result.push(chunk));

  assert.equal(total, 2, "cache limits must not truncate recall candidates");
  assert.equal(result.length, 2);
  assert.equal(index.getStats().fileCount, 0);
  assert.equal(reads, 1);
});

test("LRU file eviction enforces file, chunk and estimated-byte caps", () => {
  const index = new MemoryRecallIndex({ maxFiles: 2, maxChunks: 3, maxBytes: 4096 });
  assert.equal(index.set("/memory/week_a.txt", "a:1", [chunk("memory chunk alpha", 1)]), true);
  assert.equal(index.set("/memory/week_b.txt", "b:1", [chunk("memory chunk bravo", 2)]), true);
  assert.ok(index.get("/memory/week_a.txt", "a:1"));
  assert.equal(index.set("/memory/week_c.txt", "c:1", [chunk("memory chunk charlie", 3)]), true);

  assert.ok(index.get("/memory/week_a.txt", "a:1"));
  assert.equal(index.get("/memory/week_b.txt", "b:1"), null, "least-recently-used file should be evicted");
  assert.ok(index.get("/memory/week_c.txt", "c:1"));
  const stats = index.getStats();
  assert.equal(stats.fileCount, 2);
  assert.equal(stats.chunkCount, 2);
  assert.ok(stats.estimatedBytes <= stats.maxBytes);
});

test("set rejects invalid bit arrays and retainPaths reconciles deleted VFS paths", () => {
  const index = new MemoryRecallIndex();
  assert.equal(index.set("/memory/bad.txt", "v1", [{ text: "invalid memory entry", bits: new Uint32Array(7) }]), false);
  assert.equal(index.set("/memory/keep.txt", "v1", [chunk("retained memory record", 1)]), true);
  assert.equal(index.set("/memory/deleted.txt", "v1", [chunk("deleted memory record", 2)]), true);
  assert.equal(index.retainPaths(["/memory/keep.txt"]), 1);
  assert.ok(index.get("/memory/keep.txt", "v1"));
  assert.equal(index.get("/memory/deleted.txt", "v1"), null);
});

test("a concurrent VFS update prevents caching a stale in-flight read", async () => {
  const index = new MemoryRecallIndex();
  const path = "/memory/long_term.txt";
  const files = new Map([[path, { modified: 1, size: 70 }]]);
  const vfs = {
    files,
    async read() {
      files.set(path, { modified: 2, size: 70 });
      return "This memory was read across a concurrent version change."; 
    }
  };
  const result = [];
  const total = await visitMemoryRecallFileChunks(index, vfs, path, () => makeBits(7), chunk => result.push(chunk));

  assert.equal(total, 1);
  assert.equal(result.length, 1);
  assert.equal(index.get(path, "1:70"), null);
  assert.equal(index.getStats().fileCount, 0);
});

test("full-archive scans do not evict a warm file to admit the next cold file", async () => {
  const index = new MemoryRecallIndex({ maxFiles: 1, maxChunks: 10, maxBytes: 4096 });
  const files = new Map([
    ["/memory/recent.txt", { modified: 20, size: 90 }],
    ["/memory/older.txt", { modified: 10, size: 90 }]
  ]);
  let recentReads = 0;
  let olderReads = 0;
  const vfs = {
    files,
    async read(path) {
      if (path === "/memory/recent.txt") {
        recentReads++;
        return "A recent memory entry with enough words to be indexed and retrieved.";
      }
      olderReads++;
      return "An older memory entry with enough words to be indexed and retrieved.";
    }
  };
  const encode = () => makeBits(7);
  const visit = (path) => visitMemoryRecallFileChunks(index, vfs, path, encode, () => {});

  // Simulate production's recent-first cache admission order.
  await visit("/memory/recent.txt");
  await visit("/memory/older.txt");
  await visit("/memory/recent.txt");
  await visit("/memory/older.txt");

  assert.equal(recentReads, 1, "the admitted recent working set should remain cached");
  assert.equal(olderReads, 2, "the overflow file remains queryable without displacing the cache");
  assert.equal(index.getStats().fileCount, 1);
  assert.ok(index.get("/memory/recent.txt", "20:90"));
  assert.equal(index.get("/memory/older.txt", "10:90"), null);
});

test("production recall scan prioritizes recent file cache admission but preserves source-order tie breaks", async () => {
  const logicTools = await readFile(new URL("../src/tools/LogicTools.js", import.meta.url), "utf8");
  const recallIndex = await readFile(new URL("../src/memory/MemoryRecallIndex.js", import.meta.url), "utf8");
  assert.match(logicTools, /const cachePriorityFiles = \[\.\.\.memoryFiles\]\.sort/);
  assert.match(logicTools, /return bTime - aTime \|\| sourceFileOrder\.get\(a\) - sourceFileOrder\.get\(b\)/);
  assert.match(logicTools, /sourceOrder < existing\.sourceOrder/);
  assert.match(recallIndex, /index\.set\(path, version, cacheCandidate, \{ evict: false \}\)/);
});

test("bit_recall_memory includes daily logs and invalidates/prunes cache paths", async () => {
  const logicTools = await readFile(new URL("../src/tools/LogicTools.js", import.meta.url), "utf8");
  assert.match(logicTools, /VFS\.list\("\/memory\/logs_"\)/);
  assert.match(logicTools, /VFS\.list\("\/memory\/week_"\)/);
  assert.match(logicTools, /memoryRecallIndex\.retainPaths\(memoryFiles\)/);
  assert.match(logicTools, /bus\.on\("VFS_FILE_WRITTEN"/);
  assert.match(logicTools, /memoryRecallIndex\.invalidate\(path\)/);
  assert.match(logicTools, /Bitwise\.popcount256And\(chunk\.bits, 0, targetSDR\.b, 0\)/);
});

