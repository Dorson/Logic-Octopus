import assert from "node:assert/strict";
import test from "node:test";
import { GraphManager } from "../src/memory/GraphManager.js";

function createSdr(similarity) {
  return {
    hybridSimilarity: () => similarity,
  };
}

function createSourceNode(id) {
  return {
    id,
    lbl: "source sensor",
    sdr: createSdr(1),
    oIds: [],
    oNames: [],
    oRels: [],
    blf: 0.5,
    act: 0.5,
    flags: 0,
    _neighborsSearched: false,
  };
}

test("incremental localized neighbor discovery advances relationVersion", async () => {
  const graph = new GraphManager();
  const source = createSourceNode("source");
  const candidate = {
    id: "target",
    lbl: "airflow",
    sdr: createSdr(0.9),
  };

  graph.nodes.set(source.id, source);
  graph.nodeIds.push(source.id);
  graph.nodeIdToIndex.set(source.id, 0);
  graph.dirtySet.add(source.id);
  graph.updateMicroFeatures = () => {};
  graph.chunkManager = {
    hasDirtyChunks: () => false,
    getLocalizedCandidates: () => [candidate],
  };

  const before = graph.relationVersion;
  await graph.incrementalUpdate();

  assert.deepEqual(source.oIds, ["target"]);
  assert.deepEqual(source.oNames, ["airflow"]);
  assert.deepEqual(source.oRels, ["assoc"]);
  assert.equal(graph.relationVersion, before + 1);
  assert.ok(graph.persistenceDirtySet.has(source.id));
});

test("incremental neighbor discovery with no candidates does not change relationVersion", async () => {
  const graph = new GraphManager();
  const source = createSourceNode("source");

  graph.nodes.set(source.id, source);
  graph.nodeIds.push(source.id);
  graph.nodeIdToIndex.set(source.id, 0);
  graph.dirtySet.add(source.id);
  graph.updateMicroFeatures = () => {};
  graph.chunkManager = {
    hasDirtyChunks: () => false,
    getLocalizedCandidates: () => [],
  };

  const before = graph.relationVersion;
  await graph.incrementalUpdate();

  assert.deepEqual(source.oIds, []);
  assert.deepEqual(source.oNames, []);
  assert.deepEqual(source.oRels, []);
  assert.equal(graph.relationVersion, before);
});
