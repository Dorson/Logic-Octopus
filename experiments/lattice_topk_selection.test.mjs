import assert from "node:assert/strict";
import test from "node:test";
import { selectTopKNodeSample } from "../src/ui/topKNodeSelection.js";

function rankedReference(entries, limit) {
  return Array.from(entries)
    .map(([key, node], order) => ({
      key,
      node,
      activation: Number.isFinite(node?.act) ? node.act : 0,
      belief: Number.isFinite(node?.blf) ? node.blf : 0,
      isCore: node?.isCore === true,
      order,
    }))
    .filter(item => item.node)
    .sort((a, b) =>
      b.activation - a.activation ||
      b.belief - a.belief ||
      Number(b.isCore) - Number(a.isCore) ||
      a.order - b.order
    )
    .slice(0, limit)
    .map(item => item.node);
}

test("global top-150 includes highly activated nodes inserted after the first 150", () => {
  const nodes = new Map();
  for (let index = 0; index < 150; index++) {
    nodes.set(`early-${index}`, {
      id: `early-${index}`,
      lbl: `early-${index}`,
      act: 0.2 + index / 2000,
      blf: 0.4,
    });
  }
  for (let index = 150; index < 500; index++) {
    nodes.set(`late-${index}`, {
      id: `late-${index}`,
      lbl: `late-${index}`,
      act: 0.5 + (index - 150) / 1000,
      blf: 0.4,
    });
  }

  const legacyInsertionOrderOnly = Array.from(nodes.values())
    .slice(0, 150)
    .sort((left, right) => right.act - left.act);
  assert.equal(legacyInsertionOrderOnly[0].id, "early-149");
  assert.equal(legacyInsertionOrderOnly.filter(node => node.id.startsWith("late-")).length, 0,
    "the negative control must demonstrate the historic insertion-order omission");

  const result = selectTopKNodeSample(nodes, { limit: 150 });
  assert.equal(result.nodes.length, 150);
  assert.equal(result.nodes[0].id, "late-499");
  assert.ok(result.nodes.every(node => node.id.startsWith("late-")));
  assert.equal(result.nodes[0].id, "late-499",
    "the production selector must reject the negative-control result and choose the global maximum");
  assert.equal(result.scannedNodes, 500);
  assert.equal(result.eligibleNodes, 500);
  assert.equal(result.peakHeapSize, 150);
  assert.equal(result.retainedCandidates, 150);
});

test("bounded selector exactly matches a full-sort oracle for mixed eligibility and active nodes", () => {
  const nodes = new Map();
  let seed = 0x12345678;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  const activeIds = new Set();

  for (let index = 0; index < 5_000; index++) {
    const id = `node-${index}`;
    const node = {
      id,
      lbl: id,
      act: random(),
      blf: random(),
      isCore: index % 211 === 0,
    };
    nodes.set(id, node);
    if (index % 173 === 0) activeIds.add(id);
  }

  const expectedCandidates = Array.from(nodes.entries()).filter(([id, node]) =>
    activeIds.has(id) || node.act > 0.1 || node.blf > 0.8 || node.isCore
  );
  const expected = rankedReference(expectedCandidates, 150);
  const actual = selectTopKNodeSample(nodes, { limit: 150, activeNodeIds: activeIds });

  assert.deepEqual(actual.nodes, expected);
  assert.equal(actual.scannedNodes, nodes.size);
  assert.equal(actual.eligibleNodes, expectedCandidates.length);
  assert.equal(actual.selectedNodes, 150);
  assert.ok(actual.peakHeapSize <= 150);
});

test("active-set nodes remain eligible even below activation and belief thresholds", () => {
  const active = { id: "active-low", act: 0.01, blf: 0.02 };
  const ordinary = { id: "ordinary-low", act: 0.09, blf: 0.7 };
  const high = { id: "high-activation", act: 0.9, blf: 0.2 };
  const nodes = new Map([
    [active.id, active],
    [ordinary.id, ordinary],
    [high.id, high],
  ]);

  const result = selectTopKNodeSample(nodes, {
    limit: 10,
    activeNodeIds: new Set([active.id]),
  });
  assert.deepEqual(result.nodes, [high, active]);
  assert.equal(result.eligibleNodes, 2);
});

test("belief and core status break equal-activation ties deterministically", () => {
  const first = { id: "first", act: 0.5, blf: 0.2, isCore: false };
  const higherBelief = { id: "belief", act: 0.5, blf: 0.9, isCore: false };
  const core = { id: "core", act: 0.5, blf: 0.9, isCore: true };
  const laterTie = { id: "later", act: 0.5, blf: 0.2, isCore: false };
  const result = selectTopKNodeSample(
    new Map([["first", first], ["belief", higherBelief], ["core", core], ["later", laterTie]]),
    { limit: 4 },
  );
  assert.deepEqual(result.nodes, [core, higherBelief, first, laterTie]);
});

test("array input keeps every item eligible and uses the same bounded ranking", () => {
  const nodes = Array.from({ length: 1_000 }, (_, index) => ({
    id: index,
    act: index / 1000,
    blf: (index % 7) / 7,
  }));
  const result = selectTopKNodeSample(nodes, { limit: 25 });
  assert.deepEqual(result.nodes, rankedReference(nodes.entries(), 25));
  assert.equal(result.scannedNodes, 1_000);
  assert.equal(result.eligibleNodes, 1_000);
  assert.equal(result.peakHeapSize, 25);
});

test("invalid nodes and empty inputs are handled without exceeding the heap capacity", () => {
  const nodes = new Map([
    ["missing", null],
    ["primitive", 7],
    ["eligible", { id: "eligible", act: 0.2, blf: 0.1 }],
  ]);
  const result = selectTopKNodeSample(nodes, { limit: 1 });
  assert.deepEqual(result.nodes.map(node => node.id), ["eligible"]);
  assert.equal(result.scannedNodes, 3);
  assert.equal(result.eligibleNodes, 1);
  assert.equal(result.retainedCandidates, 1);
  assert.deepEqual(selectTopKNodeSample(new Map()).nodes, []);
  assert.deepEqual(selectTopKNodeSample(nodes, { limit: 0 }).nodes, []);
});

test("large-graph sample retains only K candidates while examining all eligible nodes", () => {
  const count = 50_000;
  const nodes = new Map();
  for (let index = 0; index < count; index++) {
    nodes.set(index, {
      id: index,
      act: 0.2 + ((index % 997) / 997) * 0.7,
      blf: (index % 89) / 89,
      isCore: index % 10_007 === 0,
    });
  }

  const started = performance.now();
  const result = selectTopKNodeSample(nodes, { limit: 150 });
  const durationMs = performance.now() - started;

  assert.equal(result.nodes.length, 150);
  assert.equal(result.scannedNodes, count);
  assert.equal(result.eligibleNodes, count);
  assert.equal(result.peakHeapSize, 150);
  assert.equal(result.retainedCandidates, 150);
  assert.ok(durationMs >= 0);
  assert.ok(Number.isFinite(durationMs));
  console.log(`[LATTICE TOP-K] scanned=${count} eligible=${result.eligibleNodes} retained=${result.retainedCandidates} elapsedMs=${durationMs.toFixed(2)}`);
});
