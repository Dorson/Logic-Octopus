import test from "node:test";
import assert from "node:assert/strict";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  if (typeof handle?.unref === "function") handle.unref();
  return handle;
};
const originalSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const handle = originalSetTimeout(...args);
  if (typeof handle?.unref === "function") handle.unref();
  return handle;
};
const OriginalMessageChannel = globalThis.MessageChannel;
if (typeof OriginalMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OriginalMessageChannel {
    constructor() {
      super();
      this.port1?.unref?.();
      this.port2?.unref?.();
    }
  };
}

const [
  { BinaryPacker, BinaryUnpacker },
  { writeNodeMergeMetadata, readNodeMergeMetadata, normalizeHydratedNodeMetadata, normalizeIndexedDBNodeMetadata },
  { GraphManager },
  { BitwiseAdjacencyMatrix },
] = await Promise.all([
  import("../src/core/BinaryPacker.js"),
  import("../src/agent/PersistenceNodeMetadata.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/memory/BitwiseAdjacencyMatrix.js"),
]);

function makeGraph(withAdjacency = false) {
  const bitIntel = { grammar: { analyze: () => ({ structure: {} }) } };
  if (withAdjacency) bitIntel.adjMatrix = new BitwiseAdjacencyMatrix(64);
  return new GraphManager(bitIntel);
}

test("v5 binary metadata round-trips modality, flags, core status and structured predicates", () => {
  const original = {
    modality: 3,
    flags: 96 | 128,
    isCore: true,
    wordEquivalent: "spectrometer",
    structuredVerbs: ["measures", "calibrates"],
    mergeMetadataComplete: true,
  };
  const packer = new BinaryPacker(64);
  writeNodeMergeMetadata(packer, original);
  const bytes = packer.getBuffer();
  const unpacker = new BinaryUnpacker(bytes);
  const restored = readNodeMergeMetadata(unpacker, 5);

  assert.deepEqual(restored, original);
  assert.equal(unpacker.offset, bytes.byteLength, "metadata reader must consume the exact encoded block");
});

test("v4 legacy payloads are decoded without consuming bytes and fail closed for MDL merging", () => {
  const unpacker = new BinaryUnpacker(new ArrayBuffer(0));
  const restored = readNodeMergeMetadata(unpacker, 4);
  assert.deepEqual(restored, {
    modality: 0,
    flags: 0,
    isCore: false,
    wordEquivalent: undefined,
    structuredVerbs: [],
    mergeMetadataComplete: false,
  });
  assert.equal(unpacker.offset, 0, "v4 layout has no metadata block to consume");

  const graph = makeGraph();
  try {
    const node = graph.add("legacy_imported_node", 0.6);
    Object.assign(node, restored);
    const peer = graph.add("legacy_imported_peer", 0.6);
    Object.assign(peer, restored);

    assert.equal(graph._isProtectedOrStructured(node), true,
      "legacy v4 nodes cannot be safely compacted because their metadata was not saved");
    assert.equal(graph._canMergeNodes(node, peer), false);
    assert.equal(graph._mergeNodes(node.id, peer.id), false);
    assert.equal(graph.nodes.has(node.id), true);
    assert.equal(graph.nodes.has(peer.id), true);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("v5 restored metadata feeds the graph compaction protection gates", () => {
  const graph = makeGraph();
  try {
    const packer = new BinaryPacker(64);
    writeNodeMergeMetadata(packer, {
      modality: 2,
      flags: 64,
      isCore: false,
      wordEquivalent: undefined,
      structuredVerbs: [],
      mergeMetadataComplete: true,
    });
    const restored = readNodeMergeMetadata(new BinaryUnpacker(packer.getBuffer()), 5);
    const node = graph.add("restored_unresolved_placeholder", 0.6);
    Object.assign(node, restored);
    node.sdr.modality = restored.modality;

    assert.equal(node.modality, 2);
    assert.equal(graph._isProtectedOrStructured(node), true,
      "the restored unresolved-placeholder flag must continue to protect the node");
    assert.equal(node.sdr.modality, 2);
    assert.equal(node.modality, 2);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});


test("v5 codec marks inconsistent node-versus-SDR modality metadata incomplete", () => {
  const packer = new BinaryPacker(64);
  writeNodeMergeMetadata(packer, {
    modality: 1,
    sdr: { modality: 2 },
    flags: 0,
    isCore: false,
    structuredVerbs: [],
  });
  const restored = readNodeMergeMetadata(new BinaryUnpacker(packer.getBuffer()), 5);
  assert.equal(restored.modality, 1);
  assert.equal(restored.mergeMetadataComplete, false);
});


test("metadata-incomplete v4 nodes remain incomplete after a v5 re-export", () => {
  const legacy = readNodeMergeMetadata(new BinaryUnpacker(new ArrayBuffer(0)), 4);
  const packer = new BinaryPacker(64);
  writeNodeMergeMetadata(packer, legacy);
  const restoredAgain = readNodeMergeMetadata(new BinaryUnpacker(packer.getBuffer()), 5);
  assert.equal(restoredAgain.mergeMetadataComplete, false);
});

test("PersistenceManager writes and reads the v5 metadata block in matching node-record order", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/agent/PersistenceManager.js", import.meta.url), "utf8");
  assert.match(source, /packer\.writeUint32\(5\);\s*\/\/ FORMAT_VERSION 5/);
  assert.match(source, /versionHeader === 4 \|\| versionHeader === 5/);
  assert.ok(source.includes("metadataIncompleteCount"));
  assert.ok(source.includes("MDL contraction is disabled"));
  assert.ok(source.includes("await a.graph.resetForStateImport()"));
  assert.ok(source.includes("a.graph.finishStateImport()"));
  const importStart = source.indexOf("  async importState(file)");
  const importEnd = source.indexOf("  async saveDirty()", importStart);
  assert.ok(importStart >= 0 && importEnd > importStart, "PersistenceManager importState boundaries must exist");
  const importSource = source.slice(importStart, importEnd);
  assert.ok(!importSource.includes("a.graph.nodes.clear()"),
    "importState must use the centralized graph reset instead of clearing only the node map");
  assert.ok(source.includes('import { Sys } from "../utils.js";'));
  assert.ok(source.includes("await Sys.yield();"));

  const exportOrder = [
    "packer.writeUint32(n.fp || 0);",
    "writeNodeMergeMetadata(packer, n);",
    "packer.writeSDR(n.sdr);",
  ];
  const exportPositions = exportOrder.map(token => source.indexOf(token));
  assert.ok(exportPositions.every(position => position >= 0));
  assert.ok(exportPositions[0] < exportPositions[1] && exportPositions[1] < exportPositions[2]);

  const importOrder = [
    "const fp = unpacker.readUint32();",
    "const mergeMetadata = readNodeMergeMetadata(unpacker, versionHeader);",
    "unpacker.readSDR(sdr);",
    "sdr.modality = mergeMetadata.modality;",
  ];
  const importPositions = importOrder.map(token => source.indexOf(token));
  assert.ok(importPositions.every(position => position >= 0));
  assert.ok(importPositions.every((position, index) => index === 0 || importPositions[index - 1] < position));

  for (const field of ["modality", "flags", "isCore", "wordEquivalent", "structuredVerbs", "mergeMetadataComplete"]) {
    assert.ok(source.includes(`${field}: mergeMetadata.${field}`), `PersistenceManager must restore ${field}`);
  }
});


test("v5 export marks pre-metadata IndexedDB records incomplete instead of inventing defaults", () => {
  const packer = new BinaryPacker(64);
  writeNodeMergeMetadata(packer, {
    modality: 1,
    sdr: { modality: 1 },
    // Legacy record has no flags or isCore fields.
  });
  const restored = readNodeMergeMetadata(new BinaryUnpacker(packer.getBuffer()), 5);
  assert.equal(restored.modality, 1);
  assert.equal(restored.flags, 0);
  assert.equal(restored.isCore, false);
  assert.equal(restored.mergeMetadataComplete, false);
});


test("GraphManager resets every node index and LSH/chunk cache before restoring a new state", async () => {
  const graph = makeGraph();
  try {
    const source = graph.add("pre_import_source", 0.7);
    const target = graph.add("pre_import_target", 0.6);
    graph.addNeighbor(source, target.id, target.lbl, "causes");
    graph.activeNodeSet.add(source.id);
    graph.persistenceDeleteSet.add("deleted_before_import");
    graph.conflictDirtyNodeIds.add(source.id);
    assert.ok(graph.nodeIds.length > 0);
    assert.ok(graph.nodeIdToIndex.size > 0);
    assert.ok(graph.lshBuckets.totalBuckets > 0);
    assert.ok(graph.chunkManager.chunks.size > 0);

    await graph.resetForStateImport();

    assert.equal(graph.nodes.size, 0);
    assert.equal(graph.nodeIds.length, 0);
    assert.equal(graph.nodeIdToIndex.size, 0);
    assert.equal(graph.activeNodeSet.size, 0);
    assert.equal(graph.dirtySet.size, 0);
    assert.equal(graph.persistenceDirtySet.size, 0);
    assert.equal(graph.persistenceDeleteSet.size, 0);
    assert.equal(graph.conflictDirtyNodeIds.size, 0);
    assert.equal(graph.chunkManager.chunks.size, 0);
    assert.equal(graph.lshBuckets.totalBuckets, 0);
    assert.equal(graph._isStateImporting, true);

    graph.finishStateImport();
    assert.equal(graph._isStateImporting, false);
    assert.equal(graph.dirtyLSH, true);
  } finally {
    graph.finishStateImport();
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("BitwiseAdjacencyMatrix binary re-import clears stale free slots and reverse-map entries", () => {
  const existing = new BitwiseAdjacencyMatrix(64);
  const oldIndex = existing.getIndex("old_state_node");
  existing.removeNode("old_state_node");
  assert.ok(existing.freeIndices.includes(oldIndex), "control: old graph left a reusable free slot");

  const incoming = new BitwiseAdjacencyMatrix(64);
  incoming.addEdge("live_left", "live_right");
  const packer = new BinaryPacker(256);
  incoming.exportBinary(packer);

  existing.importBinary(new BinaryUnpacker(packer.getBuffer()));

  assert.equal(existing.freeIndices.length, 0);
  assert.equal(existing.idMap.size, 2);
  assert.equal(existing.reverseMap[0], "live_left");
  assert.equal(existing.reverseMap[1], "live_right");
  assert.equal(existing.hasEdge("live_left", "live_right"), true);

  const nextIndex = existing.getIndex("new_after_import");
  assert.equal(nextIndex, 2, "new IDs must not reuse indices already assigned by the imported state");
  assert.equal(existing.reverseMap[nextIndex], "new_after_import");
});


test("IndexedDB migration protects legacy rows and restores saved modality on the SDR", () => {
  const legacy = {
    id: "legacy-indexeddb",
    lbl: "legacy record",
    sdr: { modality: 0 },
  };
  normalizeHydratedNodeMetadata(legacy);
  assert.equal(legacy.mergeMetadataComplete, false);
  assert.equal(legacy.modality, 0);
  assert.equal(legacy.sdr.modality, 0);
  assert.equal(legacy.flags, 0);
  assert.equal(legacy.isCore, false);

  const current = {
    id: "current-indexeddb",
    lbl: "current record",
    modality: 2,
    flags: 0,
    isCore: false,
    structuredVerbs: [],
    mergeMetadataComplete: true,
    sdr: { modality: 0 },
  };
  normalizeHydratedNodeMetadata(current);
  assert.equal(current.mergeMetadataComplete, true);
  assert.equal(current.sdr.modality, 2);

  const graph = makeGraph();
  try {
    const legacyNode = graph.add("legacy_indexeddb_merge_candidate", 0.6);
    Object.assign(legacyNode, legacy);
    assert.equal(graph._isProtectedOrStructured(legacyNode), true);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("GraphManager state reset clears the shared bitwise adjacency map before re-import", async () => {
  const graph = makeGraph(true);
  try {
    const left = graph.add("pre_import_left", 0.7);
    const right = graph.add("pre_import_right", 0.7);
    graph.addNeighbor(left, right.id, right.lbl, "causes");
    const matrix = graph.bitIntel.adjMatrix;
    let cacheCleared = 0;
    graph.bitIntel.clearCache = () => { cacheCleared++; };
    const oldIndex = matrix.idMap.get(left.id);
    assert.notEqual(oldIndex, undefined);
    assert.equal(matrix.idMap.size > 0, true);
    assert.equal(graph._canMergeNodes(left, right), true);

    await graph.resetForStateImport();

    assert.equal(matrix.idMap.size, 0);
    assert.equal(matrix.reverseMap[oldIndex], undefined);
    assert.equal(matrix.freeIndices.length, 0);
    assert.equal(matrix.nextId, 0);
    assert.equal(cacheCleared, 1);
    assert.equal(graph.nodes.size, 0);
    assert.equal(graph._isStateImporting, true);
    graph.finishStateImport();
  } finally {
    graph.finishStateImport();
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("PersistenceManager discards a partial import instead of unlocking a mixed graph", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/agent/PersistenceManager.js", import.meta.url), "utf8");
  assert.ok(source.includes("await a.graph.resetForStateImport();"));
  assert.ok(source.includes("Never expose a half-imported graph"));
  assert.ok(source.includes("await a.graph.resetForStateImport();\n        } catch (resetError)"));
  assert.ok(source.includes("finally {\n          try { a.graph.finishStateImport(); } catch (_) {}\n        }"));
});


test("stored records with populated fields but no explicit completeness marker stay fail-closed", () => {
  const olderButPopulated = {
    id: "older-record-with-defaults",
    modality: 0,
    flags: 0,
    isCore: false,
    structuredVerbs: [],
    sdr: { modality: 0 },
  };
  normalizeHydratedNodeMetadata(olderButPopulated);
  assert.equal(olderButPopulated.mergeMetadataComplete, false);
});

test("genetic-memory hydration invokes the same normalizer and preserves source protection flags", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8");
  assert.ok(source.includes("normalizeHydratedNodeMetadata(nodeData);"));
  assert.ok(source.includes("normalizeHydratedNodeMetadata(n);"));
  assert.ok(source.includes("flags: n.flags ?? 0"));
  assert.ok(source.indexOf("normalizeHydratedNodeMetadata(n);") <
    source.indexOf("this.graph.setNode(n.id, n);"));
  assert.ok(source.indexOf("normalizeHydratedNodeMetadata(nodeData);") <
    source.indexOf("this.graph.setNode(n.id, nodeData);"));
});


test("v5 codec marks a string-valued flags field incomplete", () => {
  const packer = new BinaryPacker(64);
  writeNodeMergeMetadata(packer, {
    modality: 0,
    flags: "0",
    isCore: false,
    structuredVerbs: [],
    mergeMetadataComplete: true,
  });
  const restored = readNodeMergeMetadata(new BinaryUnpacker(packer.getBuffer()), 5);
  assert.equal(restored.mergeMetadataComplete, false);
});
