import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { GraphManager } from "../src/memory/GraphManager.js";

test("GraphManager label changes advance relationVersion and persist the renamed node", () => {
  const graph = new GraphManager();
  const node = {
    id: "placeholder-1",
    lbl: "placeholder-1",
    oIds: [],
    oNames: [],
    oRels: [],
    flags: 64,
    blf: 0.5,
    act: 0.5,
  };
  graph.nodes.set(node.id, node);

  const before = graph.relationVersion;
  assert.equal(graph.updateNodeLabel(node, "anemometer"), true);
  assert.equal(node.lbl, "anemometer");
  assert.equal(graph.relationVersion, before + 1);
  assert.equal(graph.version, 1);
  assert.ok(graph.dirtySet.has(node.id));
  assert.ok(graph.persistenceDirtySet.has(node.id));

  assert.equal(graph.updateNodeLabel(node.id, "anemometer"), false);
  assert.equal(graph.relationVersion, before + 1);
  assert.equal(graph.updateNodeLabel(node, "   "), false);
  assert.equal(graph.relationVersion, before + 1);
  assert.equal(graph.updateNodeLabel("missing", "airflow"), false);
  assert.equal(graph.relationVersion, before + 1);
});

test("VocabularyManager placeholder graduation uses GraphManager label mutation API", async () => {
  const source = await fs.readFile(
    new URL("../src/cognition/VocabularyManager.js", import.meta.url),
    "utf8",
  );
  assert.equal(source.includes("node.lbl = record.resolvedWord"), false);
  assert.equal(source.includes("graph.updateNodeLabel(node, record.resolvedWord)"), true);
});
