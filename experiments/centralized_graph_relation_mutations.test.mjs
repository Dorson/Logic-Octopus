import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { GraphManager } from "../src/memory/GraphManager.js";
import { vocabularyManager } from "../src/cognition/VocabularyManager.js";
import {
  buildReverseTypedRelationIndex,
  isReverseTypedRelationIndexCurrent,
} from "./reverse_typed_relation_index.mjs";

function createAdjacencySpy() {
  const calls = [];
  return {
    calls,
    addEdge: (...args) => calls.push(["addEdge", ...args]),
    addDirectedEdge: (...args) => calls.push(["addDirectedEdge", ...args]),
    removeEdge: (...args) => calls.push(["removeEdge", ...args]),
    removeDirectedEdge: (...args) => calls.push(["removeDirectedEdge", ...args]),
  };
}

function createNode(id, lbl = id) {
  return {
    id,
    lbl,
    oIds: [],
    oNames: [],
    oRels: [],
    blf: 0.5,
    act: 0.5,
    flags: 0,
  };
}

function graphWithNodes(...nodes) {
  const graph = new GraphManager();
  for (const node of nodes) graph.nodes.set(node.id, node);
  return graph;
}

test("relationVersion tracks node insertion, replacement and in-place changes followed by setNode", () => {
  const graph = new GraphManager();
  graph.chunkManager = null;
  graph.lshBuckets = { insert() {}, remove() {} };
  const first = createNode("sensor");
  assert.equal(graph.relationVersion, 0);

  graph.setNode(first.id, first);
  const afterInsert = graph.relationVersion;
  assert.equal(afterInsert, 1);

  first.oIds.push("airflow");
  first.oNames.push("airflow");
  first.oRels.push("measures");
  graph.setNode(first.id, first);
  assert.equal(graph.relationVersion, afterInsert + 1,
    "same-object setNode calls conservatively invalidate relation snapshots");

  const replacement = {
    ...first,
    lbl: "renamed sensor",
    oIds: ["pressure"],
    oNames: ["pressure"],
    oRels: ["measures"],
  };
  graph.setNode(first.id, replacement);
  assert.equal(graph.relationVersion, afterInsert + 2);
});

test("addNeighbor advances relationVersion only for a new relation or formal relation upgrade", () => {
  const source = createNode("source");
  const target = createNode("target");
  const graph = graphWithNodes(source, target);

  const initial = graph.relationVersion;
  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "assoc"), true);
  assert.equal(graph.relationVersion, initial + 1);

  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "assoc"), false);
  assert.equal(graph.relationVersion, initial + 1);

  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "measures"), true);
  assert.equal(source.oRels[0], "measures");
  assert.equal(graph.relationVersion, initial + 2);
});

test("updateNeighborRelation updates the label and generation without changing edge order", () => {
  const source = createNode("source");
  const first = createNode("first");
  const second = createNode("second");
  const graph = graphWithNodes(source, first, second);

  graph.addNeighbor(source, first.id, first.lbl, "assoc");
  graph.addNeighbor(source, second.id, second.lbl, "connected_to");
  const before = graph.relationVersion;

  assert.equal(graph.updateNeighborRelation(source, first.id, "measures_unit:airflow"), true);
  assert.deepEqual(source.oIds, ["first", "second"]);
  assert.deepEqual(source.oNames, ["first", "second"]);
  assert.deepEqual(source.oRels, ["measures_unit:airflow", "connected_to"]);
  assert.equal(graph.relationVersion, before + 1);

  assert.equal(graph.updateNeighborRelation(source, first.id, "measures_unit:airflow"), true,
    "an existing edge with the requested relation remains a successful no-op");
  assert.equal(graph.relationVersion, before + 1);
  assert.equal(graph.updateNeighborRelation("missing-source", first.id, "other"), false);
});

test("bidirectional directed adjacency mode preserves HierarchicalBinder matrix semantics", () => {
  const matrix = createAdjacencySpy();
  const graph = new GraphManager({ adjMatrix: matrix });
  const source = createNode("child");
  const target = createNode("forest");
  graph.nodes.set(source.id, source);
  graph.nodes.set(target.id, target);

  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "part_of", {
    allowCapacityBypass: true,
    adjacencyMode: "bidirectional-directed",
  }), true);

  assert.deepEqual(matrix.calls, [
    ["addDirectedEdge", "child", "forest", true],
    ["addDirectedEdge", "forest", "child", true],
  ]);
  assert.deepEqual(source.oRels, ["part_of"]);
  assert.equal(graph.relationVersion, 1);

  // The legacy binder requested the directed links even when the relation row
  // already existed. Repeating the operation must ensure matrix parity without
  // duplicating the outgoing relation row.
  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "part_of", {
    allowCapacityBypass: true,
    adjacencyMode: "bidirectional-directed",
  }), false);
  assert.equal(source.oIds.length, 1);
  assert.equal(matrix.calls.length, 4);
  assert.equal(graph.relationVersion, 1);
});

test("addNeighbor preserves the normal 28-edge cap but supports explicit binder bypass", () => {
  const source = createNode("source");
  const targets = Array.from({ length: 30 }, (_, index) => createNode(`target-${index}`));
  const graph = graphWithNodes(source, ...targets);

  for (const target of targets.slice(0, 28)) {
    assert.equal(graph.addNeighbor(source, target.id, target.lbl, "part_of"), true);
  }
  assert.equal(source.oIds.length, 28);

  assert.equal(graph.addNeighbor(source, targets[28].id, targets[28].lbl, "part_of"), false);
  assert.equal(source.oIds.length, 28);
  assert.equal(graph.addNeighbor(source, targets[28].id, targets[28].lbl, "part_of", {
    allowCapacityBypass: true,
  }), true);
  assert.equal(source.oIds.length, 29);
});

test("removeNeighbor advances relationVersion and supports owned, directed and undirected matrices", () => {
  const matrix = createAdjacencySpy();
  const graph = new GraphManager({ adjMatrix: matrix });
  const source = createNode("source");
  const target = createNode("target");
  graph.nodes.set(source.id, source);
  graph.nodes.set(target.id, target);

  graph.addNeighbor(source, target.id, target.lbl, "assoc");
  const beforeNone = graph.relationVersion;
  assert.equal(graph.removeNeighbor(source, target.id, { matrixMode: "none" }), true);
  assert.equal(graph.relationVersion, beforeNone + 1);
  assert.equal(source.oIds.length, 0);
  assert.equal(matrix.calls.filter(call => call[0] === "removeEdge" || call[0] === "removeDirectedEdge").length, 0);

  graph.addNeighbor(source, target.id, target.lbl, "assoc");
  assert.equal(graph.removeNeighbor(source, target.id, { matrixMode: "directed" }), true);
  assert.equal(matrix.calls.at(-1)[0], "removeDirectedEdge");

  graph.addNeighbor(source, target.id, target.lbl, "assoc");
  assert.equal(graph.removeNeighbor(source, target.id), true);
  assert.equal(matrix.calls.at(-1)[0], "removeEdge");
});

test("removeNode advances the relation generation for node deletion", () => {
  const graph = new GraphManager();
  graph.lshBuckets = { insert() {}, remove() {} };
  const source = createNode("source");
  const target = createNode("target");
  source.oIds = ["target"];
  source.oNames = ["target"];
  source.oRels = ["measures"];
  graph.nodes.set(source.id, source);
  graph.nodes.set(target.id, target);

  const before = graph.relationVersion;
  assert.equal(graph.removeNode("target"), true);
  assert.equal(graph.relationVersion, before + 1);
  assert.equal(graph.nodes.has("target"), false);
  assert.equal(graph.nodes.has("source"), true);
});

test("external graph relation writers route through GraphManager APIs", async () => {
  const binder = await fs.readFile(new URL("../src/HierarchicalBinder.js", import.meta.url), "utf8");
  const deduction = await fs.readFile(new URL("../src/engine/DeductionEngine.js", import.meta.url), "utf8");
  const orchestrator = await fs.readFile(new URL("../src/intel/MemoryOrchestrator.js", import.meta.url), "utf8");

  assert.equal(binder.includes(".oIds.push("), false);
  assert.equal(binder.includes(".oRels.push("), false);
  assert.equal(
    (binder.match(/graphManager\.addNeighbor\(/g) || []).length,
    3,
    "all three hierarchical part_of writers should use GraphManager.addNeighbor",
  );

  assert.equal(deduction.includes("sNode.oRels[exIdx] = relation"), false);
  assert.equal(deduction.includes("updateNeighborRelation(sNode, pNode.id, relation)"), true);

  assert.equal(orchestrator.includes("node.oIds.pop()"), false);
  assert.equal(orchestrator.includes("node.oRels.pop()"), false);
  assert.equal(orchestrator.includes('removeNeighbor(node, peerId, { matrixMode: "none" })'), true);
});


test("GraphManager placeholder fallback renames through updateNodeLabel and advances relationVersion", () => {
  const graph = new GraphManager();
  const node = createNode("placeholder-node", "placeholder-node");
  node.flags = 64;
  node.sdr = { b: new Uint32Array(8) };
  graph.nodes.set(node.id, node);

  const originalReconcile = vocabularyManager.reconcileGraphPlaceholders;
  try {
    // Force the legacy SemanticSpace fallback path.
    vocabularyManager.reconcileGraphPlaceholders = null;
    const semanticSpace = {
      isPlaceholderHash: () => true,
      correlatePlaceholder: () => ({
        resolvedWord: "anemometer",
        confidence: 0.95,
      }),
    };

    const before = graph.relationVersion;
    assert.equal(graph.correlatePlaceholdersWithVocabulary(semanticSpace), 1);
    assert.equal(node.lbl, "anemometer");
    assert.equal(node.flags & 64, 0);
    assert.equal(graph.relationVersion, before + 1);
    assert.ok(graph.dirtySet.has(node.id));
    assert.ok(graph.persistenceDirtySet.has(node.id));
  } finally {
    vocabularyManager.reconcileGraphPlaceholders = originalReconcile;
  }
});

test("GraphManager placeholder fallback contains no direct label assignment", async () => {
  const source = await fs.readFile(new URL("../src/memory/GraphManager.js", import.meta.url), "utf8");
  assert.equal(source.includes("node.lbl = res.resolvedWord"), false);
  assert.equal(source.includes("this.updateNodeLabel(node, res.resolvedWord)"), true);
});


test("GraphManager.clearNodes invalidates a previously built reverse-relation snapshot", () => {
  const graph = new GraphManager();
  const source = createNode("source");
  const target = createNode("target");
  graph.nodes.set(source.id, source);
  graph.nodes.set(target.id, target);
  assert.equal(graph.addNeighbor(source, target.id, target.lbl, "measures"), true);

  const snapshot = buildReverseTypedRelationIndex(graph);
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), true);
  const versionBefore = graph.version;
  const relationVersionBefore = graph.relationVersion;

  assert.equal(graph.clearNodes(), true);
  assert.equal(graph.nodes.size, 0);
  assert.equal(graph.version, versionBefore + 1);
  assert.equal(graph.relationVersion, relationVersionBefore + 1);
  assert.equal(isReverseTypedRelationIndexCurrent(snapshot, graph), false);

  assert.equal(graph.clearNodes(), false,
    "clearing an already-empty node map is an idempotent no-op");
  assert.equal(graph.relationVersion, relationVersionBefore + 1);
});

test("all main-graph restore and reset paths invalidate relation snapshots through clearNodes", async () => {
  const persistence = await fs.readFile(new URL("../src/agent/PersistenceManager.js", import.meta.url), "utf8");
  const backupView = await fs.readFile(new URL("../src/ui/BackupView.js", import.meta.url), "utf8");

  assert.equal(persistence.includes("a.graph.nodes.clear()"), false);
  assert.equal((persistence.match(/a\.graph\.clearNodes\(\)/g) || []).length, 2,
    "binary state import and full state wipe must both use GraphManager.clearNodes");

  assert.equal(backupView.includes("Octopus.graph.nodes.clear()"), false);
  assert.equal(backupView.includes("Octopus.graph.clearNodes()"), true,
    "backup restore must use the same graph invalidation API");
});
