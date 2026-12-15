import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_GRAPH_NODE_DEGREE,
  projectMergeTargetDegree,
} from "../src/memory/MergeCapacity.js";

function simulateOutgoingContraction(target, source) {
  // Operationally model _mergeNodes: remove the backlink that becomes a
  // self-loop, then transfer each unique source endpoint as addNeighbor does.
  const finalIds = [...(target.oIds || [])].filter(id => id !== source.id);
  for (const neighborId of source.oIds || []) {
    if (neighborId === target.id || neighborId === source.id) continue;
    if (!finalIds.includes(neighborId)) finalIds.push(neighborId);
  }
  return {
    projectedTargetDegree: finalIds.length,
    fits: finalIds.length <= MAX_GRAPH_NODE_DEGREE,
  };
}

test("projection handles exact cap, overflow, overlap, duplicates, and backlink removal", () => {
  const target = { id: "target", oIds: Array.from({ length: 27 }, (_, i) => `t${i}`) };
  const source = { id: "source", oIds: ["new-edge"] };
  assert.equal(projectMergeTargetDegree(target, source).projectedTargetDegree, 28);
  assert.equal(projectMergeTargetDegree(target, source).fits, true);

  target.oIds.push("t27");
  assert.equal(projectMergeTargetDegree(target, source).projectedTargetDegree, 29);
  assert.equal(projectMergeTargetDegree(target, source).fits, false);

  source.oIds = ["t0", "t0", "target", "source"];
  assert.equal(projectMergeTargetDegree(target, source).projectedTargetDegree, 28);
  assert.equal(projectMergeTargetDegree(target, source).fits, true);

  target.oIds = Array.from({ length: 27 }, (_, i) => `b${i}`);
  target.oIds[0] = source.id;
  source.oIds = ["new-edge"];
  assert.equal(projectMergeTargetDegree(target, source).projectedTargetDegree, 27);
  assert.equal(projectMergeTargetDegree(target, source).fits, true);
});

test("projection matches imperative contraction simulation across 100,000 valid unique-edge graphs", () => {
  let state = 0x5eed1234;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const neighborIds = Array.from({ length: 96 }, (_, i) => `n${i}`);
  const sampleUnique = (maximum) => {
    const pool = [...neighborIds];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, Math.floor(random() * (maximum + 1)));
  };

  for (let trial = 0; trial < 100_000; trial++) {
    const targetIds = sampleUnique(28);
    const sourceIds = sampleUnique(28);
    if (random() < 0.25 && targetIds.length < 28) targetIds.push("source");
    if (random() < 0.25 && sourceIds.length < 28) sourceIds.push("target");
    const target = { id: "target", oIds: targetIds };
    const source = { id: "source", oIds: sourceIds };

    const projected = projectMergeTargetDegree(target, source);
    const simulated = simulateOutgoingContraction(target, source);
    assert.equal(projected.projectedTargetDegree, simulated.projectedTargetDegree,
      `projected degree mismatch in generated graph ${trial}`);
    assert.equal(projected.fits, simulated.fits,
      `capacity decision mismatch in generated graph ${trial}`);
  }
});
