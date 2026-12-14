import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_GRAPH_NODE_DEGREE,
  projectMergeTargetDegree,
} from "../src/memory/MergeCapacity.js";

function referenceProjection(target, source) {
  const sourceOutgoing = [];
  const sourceOutgoingSeen = new Set();
  for (let i = 0; i < (source.oIds || []).length; i++) {
    const neighborId = source.oIds[i];
    if (neighborId === target.id || neighborId === source.id || sourceOutgoingSeen.has(neighborId)) {
      continue;
    }
    sourceOutgoingSeen.add(neighborId);
    sourceOutgoing.push(neighborId);
  }
  const additionalOutgoing = sourceOutgoing.filter(
    neighborId => !target.oIds?.includes(neighborId)
  ).length;
  const targetHasSourceBacklink = Boolean(target.oIds?.includes(source.id));
  const targetDegreeBefore = target.oIds?.length || 0;
  const targetDegreeAfterSelfLoopRemoval = Math.max(
    0,
    targetDegreeBefore - (targetHasSourceBacklink ? 1 : 0)
  );
  const projectedTargetDegree = targetDegreeAfterSelfLoopRemoval + additionalOutgoing;
  return {
    targetDegreeBefore,
    targetHasSourceBacklink,
    additionalOutgoing,
    projectedTargetDegree,
    maxDegree: MAX_GRAPH_NODE_DEGREE,
    fits: projectedTargetDegree <= MAX_GRAPH_NODE_DEGREE,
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

test("projection matches the former merge-preflight accounting across 100,000 deterministic graphs", () => {
  let state = 0x5eed1234;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const ids = ["target", "source", ...Array.from({ length: 64 }, (_, i) => `n${i}`)];

  for (let trial = 0; trial < 100_000; trial++) {
    const target = {
      id: "target",
      oIds: Array.from({ length: Math.floor(random() * 36) }, () => ids[Math.floor(random() * ids.length)]),
    };
    const source = {
      id: "source",
      oIds: Array.from({ length: Math.floor(random() * 36) }, () => ids[Math.floor(random() * ids.length)]),
    };
    assert.deepEqual(
      projectMergeTargetDegree(target, source),
      referenceProjection(target, source),
      `projection mismatch in generated graph ${trial}`
    );
  }
});
