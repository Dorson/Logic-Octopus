import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { MemoryRecallIndex, buildMemoryRecallChunks, loadMemoryRecallFileChunks } from "../src/memory/MemoryRecallIndex.js";

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function encode(text) {
  let state = hashText(text);
  const bits = new Uint32Array(8);
  for (let i = 0; i < bits.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bits[i] = state >>> 0;
  }
  return bits;
}

function popcount32(value) {
  value >>>= 0;
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function rank(chunks, queryBits) {
  return chunks.map(chunk => {
    let overlap = 0;
    for (let i = 0; i < 8; i++) overlap += popcount32(chunk.bits[i] & queryBits[i]);
    return { text: chunk.text, overlap };
  }).filter(item => item.overlap > 5)
    .sort((a, b) => b.overlap - a.overlap)
    .slice(0, 3)
    .map(item => ({ text: item.text, overlap: item.overlap }));
}

const FILES = 20;
const CHUNKS_PER_FILE = 200;
const source = new Map();
const metadata = new Map();
for (let fileIndex = 0; fileIndex < FILES; fileIndex++) {
  const path = `/memory/week_2026-W${String(fileIndex + 1).padStart(2, "0")}.txt`;
  const content = Array.from({ length: CHUNKS_PER_FILE }, (_, chunkIndex) =>
    `Historical episode ${fileIndex}-${chunkIndex}: a verified event with stable contextual details for recall performance testing and ranking equivalence.`
  ).join("\n\n");
  source.set(path, content);
  metadata.set(path, { modified: fileIndex + 1, size: content.length });
}

const index = new MemoryRecallIndex();
let readCount = 0;
let encodeCount = 0;
const vfs = {
  files: metadata,
  async read(path) { readCount++; return source.get(path) ?? null; }
};
const measuredEncode = text => { encodeCount++; return encode(text); };
const paths = [...source.keys()];
const coldStart = performance.now();
const baseline = [];
for (const path of paths) {
  const chunks = await loadMemoryRecallFileChunks(index, vfs, path, measuredEncode);
  baseline.push(...chunks.map(chunk => ({ file: path, ...chunk })));
}
const coldMs = performance.now() - coldStart;
const coldReads = readCount;
const coldEncodes = encodeCount;

const warmStart = performance.now();
const warm = [];
for (const path of paths) {
  const chunks = await loadMemoryRecallFileChunks(index, vfs, path, measuredEncode);
  warm.push(...chunks.map(chunk => ({ file: path, ...chunk })));
}
const warmMs = performance.now() - warmStart;
const warmReads = readCount - coldReads;
const warmEncodes = encodeCount - coldEncodes;

assert.equal(baseline.length, FILES * CHUNKS_PER_FILE);
assert.equal(warm.length, baseline.length);
assert.equal(coldReads, FILES);
assert.equal(coldEncodes, FILES * CHUNKS_PER_FILE);
assert.equal(warmReads, 0, "unchanged indexed files should not be read again");
assert.equal(warmEncodes, 0, "unchanged indexed chunks should not be re-encoded");
for (let i = 0; i < baseline.length; i++) {
  assert.deepEqual(Array.from(warm[i].bits), Array.from(baseline[i].bits));
  assert.equal(warm[i].text, baseline[i].text);
}

const queryBits = encode("historical verified event contextual details for retrieval");
assert.deepEqual(rank(warm, queryBits), rank(baseline, queryBits), "cached top-three ranking must exactly match fresh encoding");
const stats = index.getStats();
assert.equal(stats.fileCount, FILES);
assert.equal(stats.chunkCount, FILES * CHUNKS_PER_FILE);
assert.ok(stats.estimatedBytes <= stats.maxBytes);
assert.ok(stats.chunkCount <= stats.maxChunks);

console.log(JSON.stringify({
  benchmark: "bounded-memory-recall-index",
  files: FILES,
  chunks: baseline.length,
  cold_read_count: coldReads,
  cold_encoded_chunks: coldEncodes,
  warm_read_count: warmReads,
  warm_encoded_chunks: warmEncodes,
  cold_index_ms: Number(coldMs.toFixed(3)),
  warm_recall_load_ms: Number(warmMs.toFixed(3)),
  cache: stats,
  exact_vector_equivalence: true,
  top_three_ranking_equivalence: true
}, null, 2));

