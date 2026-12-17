import test from "node:test";
import assert from "node:assert/strict";
import { BitwiseAdjacencyMatrix } from "../src/memory/BitwiseAdjacencyMatrix.js";
import { RNG } from "../src/core/utils.js";
import { computeUndirectedGraphDensity } from "../src/cognition/MetaprocessMetricBaseline.js";

test("logical undirected edgeCount is half the symmetric sparse adjacency bit count", () => {
  const adjacency = new BitwiseAdjacencyMatrix(64);

  adjacency.addEdge("a", "a");
  assert.equal(adjacency.edgeCount, 0, "self-loops are not logical simple-graph edges");
  assert.equal(adjacency.matrix.edgeCount, 0, "self-loops must not create diagonal adjacency bits");

  assert.equal(adjacency.edgeCount, 0);
  assert.equal(adjacency.matrix.edgeCount, 0);

  adjacency.addEdge("a", "b");
  assert.equal(adjacency.edgeCount, 1);
  assert.equal(adjacency.matrix.edgeCount, 2);

  // Duplicate insertion must not inflate either representation.
  adjacency.addEdge("a", "b");
  assert.equal(adjacency.edgeCount, 1);
  assert.equal(adjacency.matrix.edgeCount, 2);

  adjacency.addEdge("b", "c");
  assert.equal(adjacency.edgeCount, 2);
  assert.equal(adjacency.matrix.edgeCount, 4);

  adjacency.removeNode("b");
  assert.equal(adjacency.edgeCount, 0);
  assert.equal(adjacency.matrix.edgeCount, 0);
});

test("dirEdgeCount reports unique forward edges and remains independent of undirected edges", () => {
  const adjacency = new BitwiseAdjacencyMatrix(64);

  adjacency.addEdge("a", "b");
  adjacency.addDirectedEdge("a", "c");
  adjacency.addDirectedEdge("c", "a");
  adjacency.addDirectedEdge("a", "c");

  assert.equal(adjacency.edgeCount, 1);
  assert.equal(adjacency.dirEdgeCount, 2);
  assert.equal(adjacency.dirMatrix.edgeCount, 2);
  assert.equal(adjacency.revDirMatrix.edgeCount, 2);

  adjacency.removeDirectedEdge("a", "c");
  assert.equal(adjacency.dirEdgeCount, 1);
  assert.equal(adjacency.revDirMatrix.edgeCount, 1);
  assert.equal(adjacency.edgeCount, 1);

  adjacency.removeNode("a");
  assert.equal(adjacency.edgeCount, 0);
  assert.equal(adjacency.dirEdgeCount, 0);
});

test("edge-count accessors remain correct after clear and binary-shape import/export", () => {
  const source = new BitwiseAdjacencyMatrix(64);
  source.addEdge("a", "b");
  source.addEdge("b", "c");
  source.addDirectedEdge("c", "a");

  const restored = new BitwiseAdjacencyMatrix(64);
  restored.import(source.export());

  assert.equal(restored.edgeCount, 2);
  assert.equal(restored.matrix.edgeCount, 4);
  assert.equal(restored.dirEdgeCount, 1);

  restored.clear();
  assert.equal(restored.edgeCount, 0);
  assert.equal(restored.dirEdgeCount, 0);
  assert.equal(restored.matrix.edgeCount, 0);
  assert.equal(restored.dirMatrix.edgeCount, 0);
});

test("undirected graph density uses the simple-graph maximum edge count", () => {
  assert.equal(computeUndirectedGraphDensity(0, 0), 0);
  assert.equal(computeUndirectedGraphDensity(1, 0), 0);
  assert.equal(computeUndirectedGraphDensity(3, 0), 0);
  assert.equal(computeUndirectedGraphDensity(3, 1), 1 / 3);
  assert.equal(computeUndirectedGraphDensity(3, 3), 1);
  assert.equal(computeUndirectedGraphDensity(3, 9), 1);
  assert.equal(computeUndirectedGraphDensity(3, -1), 0);
  assert.equal(computeUndirectedGraphDensity(Number.NaN, 1), 0);
  assert.equal(computeUndirectedGraphDensity(3, Number.NaN), 0);
});


test("legacy self-loops are removed during object and binary snapshot import", () => {
  const source = new BitwiseAdjacencyMatrix(64);
  const a = source.getIndex("a");
  source.getIndex("b");
  source.addEdge("a", "b");

  // Emulate a snapshot written by an older build that allowed an undirected self-loop.
  source.matrix.setBit(a, a);
  assert.equal(source.matrix.edgeCount, 3);

  const restored = new BitwiseAdjacencyMatrix(64);
  restored.import(source.export());
  const restoredA = restored.idMap.get("a");
  assert.equal(restored.edgeCount, 1);
  assert.equal(restored.matrix.edgeCount, 2);
  assert.equal(restored.matrix.getWord(restoredA, restoredA >> 5) & (1 << (restoredA & 31)), 0);

  const entries = [];
  let readIndex = 0;
  const packer = {
    writeUint32(value) { entries.push({ type: "uint32", value: Number(value) >>> 0 }); },
    writeString(value) { entries.push({ type: "string", value: String(value) }); },
  };
  const unpacker = {
    readUint32() {
      const entry = entries[readIndex++];
      assert.equal(entry?.type, "uint32");
      return entry.value;
    },
    readString() {
      const entry = entries[readIndex++];
      assert.equal(entry?.type, "string");
      return entry.value;
    },
  };

  source.exportBinary(packer);
  const binaryRestored = new BitwiseAdjacencyMatrix(64);
  binaryRestored.importBinary(unpacker);
  const binaryRestoredA = binaryRestored.idMap.get("a");
  assert.equal(binaryRestored.edgeCount, 1);
  assert.equal(binaryRestored.matrix.edgeCount, 2);
  assert.equal(
    binaryRestored.matrix.getWord(binaryRestoredA, binaryRestoredA >> 5) &
      (1 << (binaryRestoredA & 31)),
    0,
  );
});


test("forget preserves undirected symmetry when a skipped edge precedes a removed edge", () => {
  const adjacency = new BitwiseAdjacencyMatrix(64);
  adjacency.addEdge("a", "b");
  adjacency.addEdge("a", "c");
  assert.equal(adjacency.matrix.edgeCount, 4);

  const originalNext = RNG.next;
  const values = [0.7, 0.1, 0.7, 0.7];
  let cursor = 0;
  RNG.next = () => {
    const value = values[cursor];
    cursor++;
    if (value === undefined) throw new Error("Unexpected RNG draw in deterministic forget fixture");
    return value;
  };

  try {
    // At rate 0.1, initial 0.7 produces a one-edge skip. The next
    // canonical edge is then accepted for forgetting by the 0.1 draw.
    adjacency.forget(0.1);
  } finally {
    RNG.next = originalNext;
  }

  assert.equal(cursor, values.length, "the deterministic sampling path must consume the expected draws");
  assert.deepEqual(adjacency.getNeighbors("a"), ["b"]);
  assert.deepEqual(adjacency.getNeighbors("b"), ["a"]);
  assert.deepEqual(adjacency.getNeighbors("c"), []);
  assert.equal(adjacency.matrix.edgeCount, 2);
  assert.equal(adjacency.edgeCount, 1);
  assert.equal(adjacency.degrees[adjacency.idMap.get("a")], 1);
  assert.equal(adjacency.degrees[adjacency.idMap.get("b")], 1);
  assert.equal(adjacency.degrees[adjacency.idMap.get("c")], 0);
});
