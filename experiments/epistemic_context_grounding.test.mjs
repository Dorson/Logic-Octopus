import test from "node:test";
import assert from "node:assert/strict";
import { FocusedThoughtChainEngine } from "../src/engine/FocusedThoughtChainEngine.js";
import { VFS } from "../src/vfs.js";

test("a concept mentioned only in the user's prompt stays unresolved", async () => {
  const term = "xqzvplorimetry";
  const addedNodes = [];
  const engine = Object.create(FocusedThoughtChainEngine.prototype);
  engine.agent = {
    _offline: true,
    graph: {
      nodes: new Map(),
      add(label) {
        addedNodes.push(label);
        return { lbl: label, flags: 0 };
      },
    },
  };
  engine.learningDesires = [];

  const originalRead = VFS.read;
  const originalWrite = VFS.write;
  VFS.read = async () => null;
  VFS.write = async () => true;
  let result;
  try {
    [result] = await engine.forageUnknowns(
      [{ word: term }],
      `Please explain the meaning of ${term}.`,
    );
  } finally {
    VFS.read = originalRead;
    VFS.write = originalWrite;
  }

  assert.equal(result.word, term);
  assert.equal(result.resolved, false);
  assert.equal(result.source, "unresolved");
  assert.deepEqual(addedNodes, []);
  assert.equal(engine.agent.graph.nodes.size, 0);
});

test("mentioning a term without a definition does not create protected graph knowledge", async () => {
  const term = "qvzxunverifiedconcept";
  const addedNodes = [];
  const engine = Object.create(FocusedThoughtChainEngine.prototype);
  engine.agent = {
    _offline: true,
    graph: {
      nodes: new Map(),
      add(label) {
        addedNodes.push(label);
        return { lbl: label, flags: 0 };
      },
    },
  };
  engine.learningDesires = [];

  const originalRead = VFS.read;
  const originalWrite = VFS.write;
  VFS.read = async () => null;
  VFS.write = async () => true;
  let result;
  try {
    [result] = await engine.forageUnknowns([{ word: term }], term);
  } finally {
    VFS.read = originalRead;
    VFS.write = originalWrite;
  }

  assert.equal(result.resolved, false);
  assert.deepEqual(addedNodes, []);
});
