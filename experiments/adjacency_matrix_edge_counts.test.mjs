import test from "node:test";
import assert from "node:assert/strict";
import { BitwiseAdjacencyMatrix } from "../src/memory/BitwiseAdjacencyMatrix.js";
import { computeUndirectedGraphDensity } from "../src/cognition/MetaprocessMetricBaseline.js";

test("logical undirected edgeCount is half the symmetric sparse adjacency bit count", () => {
  const adjacency = new BitwiseAdjacencyMatrix(64);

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
