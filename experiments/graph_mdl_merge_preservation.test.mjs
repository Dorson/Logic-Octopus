import test from "node:test";
import assert from "node:assert/strict";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};
const originalSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const handle = originalSetTimeout(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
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

const [{ GraphManager }, { BitwiseAdjacencyMatrix }] = await Promise.all([
  import("../src/memory/GraphManager.js"),
  import("../src/memory/BitwiseAdjacencyMatrix.js"),
]);

function makeGraph(withAdjacency = true) {
  const bitIntel = { grammar: { analyze: () => ({ structure: {} }) } };
  const adjacency = withAdjacency ? new BitwiseAdjacencyMatrix(256) : null;
  if (adjacency) bitIntel.adjMatrix = adjacency;
  return { graph: new GraphManager(bitIntel), adjacency };
}

function assertAligned(node) {
  assert.equal(node.oIds.length, node.oNames.length, `${node.lbl}: oIds/oNames length mismatch`);
  assert.equal(node.oIds.length, node.oRels.length, `${node.lbl}: oIds/oRels length mismatch`);
  assert.equal(new Set(node.oIds).size, node.oIds.length, `${node.lbl}: duplicate neighbor IDs`);
}

function assertNoDanglingReference(graph, removedId) {
  for (const node of graph.nodes.values()) {
    assert.ok(!node.oIds.includes(removedId), `${node.lbl} still points to removed node ${removedId}`);
    assertAligned(node);
  }
}

function cleanup(graph) {
  for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
  graph.chunkManager?.clear();
}

test("MDL merge preserves indexed associative and directed inbound edges, outgoing direction, and endpoint uniqueness", () => {
  const { graph, adjacency } = makeGraph(true);
  try {
    const source = graph.add("merge_source_concept", 0.45);
    const target = graph.add("merge_target_concept", 0.8);
    const associativeIn = graph.add("merge_associative_predecessor", 0.7);
    const directedIn = graph.add("merge_causal_predecessor", 0.75);
    const outgoing = graph.add("merge_outgoing_effect", 0.6);

    graph.addNeighbor(associativeIn, source.id, source.lbl, "assoc");
    graph.addNeighbor(associativeIn, target.id, target.lbl, "assoc");
    graph.addNeighbor(directedIn, source.id, source.lbl, "causes");
    graph.addNeighbor(source, outgoing.id, outgoing.lbl, "part of");
    graph.addNeighbor(target, source.id, source.lbl, "assoc");

    assert.equal(graph._mergeNodes(target.id, source.id), true);
    assert.equal(graph.nodes.has(source.id), false);

    assert.deepEqual(associativeIn.oIds, [target.id], "associative inbound duplicate must collapse to one endpoint");
    assert.equal(associativeIn.oNames[0], target.lbl);
    assert.equal(associativeIn.oRels[0], "assoc");
    assert.equal(adjacency.hasEdge(associativeIn.id, target.id), true);

    assert.deepEqual(directedIn.oIds, [target.id]);
    assert.equal(directedIn.oRels[0], "causes");
    assert.ok(adjacency.getDirectedNeighbors(directedIn.id).includes(target.id),
      "incoming causal edge must remain in dirMatrix, not be downgraded to an undirected edge");

    assert.deepEqual(target.oIds, [outgoing.id], "source outgoing edge must transfer to the canonical target");
    assert.equal(target.oRels[0], "part of");
    assert.ok(adjacency.getDirectedNeighbors(target.id).includes(outgoing.id),
      "outgoing directional relation must retain its directed index");
    assert.ok(!target.oIds.includes(target.id), "target -> source must not become a self-loop");
    assertNoDanglingReference(graph, source.id);
  } finally {
    cleanup(graph);
  }
});

test("MDL merge uses an actual graph scan when no reverse adjacency index exists", () => {
  const { graph } = makeGraph(false);
  try {
    const source = graph.add("fallback_merge_source", 0.4);
    const target = graph.add("fallback_merge_target", 0.8);
    const incoming = graph.add("fallback_merge_incoming", 0.7);
    const outgoing = graph.add("fallback_merge_outgoing", 0.6);

    graph.addNeighbor(incoming, source.id, source.lbl, "assoc");
    graph.addNeighbor(source, outgoing.id, outgoing.lbl, "assoc");

    assert.equal(graph._mergeNodes(target.id, source.id), true);
    assert.equal(incoming.oIds.includes(target.id), true);
    assert.equal(incoming.oIds.includes(source.id), false);
    assert.equal(target.oIds.includes(outgoing.id), true);
    assertNoDanglingReference(graph, source.id);
  } finally {
    cleanup(graph);
  }
});

test("MDL merge refuses conflicting formal inbound relations without partial mutation", () => {
  const { graph } = makeGraph(true);
  try {
    const source = graph.add("conflict_in_source", 0.4);
    const target = graph.add("conflict_in_target", 0.8);
    const predecessor = graph.add("conflict_in_predecessor", 0.7);
    graph.addNeighbor(predecessor, source.id, source.lbl, "causes");
    graph.addNeighbor(predecessor, target.id, target.lbl, "prevents");

    const before = {
      sourceEdges: [...source.oIds],
      targetEdges: [...target.oIds],
      predecessorIds: [...predecessor.oIds],
      predecessorRelations: [...predecessor.oRels],
      targetBelief: target.blf,
    };
    graph.collectMdlDiagnostics = true;
    assert.equal(graph._mergeNodes(target.id, source.id), false);
    assert.equal(graph._lastMdlMergeRejectReason, "incoming-relation-conflict");
    assert.equal(graph.nodes.has(source.id), true);
    assert.deepEqual(source.oIds, before.sourceEdges);
    assert.deepEqual(target.oIds, before.targetEdges);
    assert.deepEqual(predecessor.oIds, before.predecessorIds);
    assert.deepEqual(predecessor.oRels, before.predecessorRelations);
    assert.equal(target.blf, before.targetBelief);
  } finally {
    cleanup(graph);
  }
});

test("MDL merge refuses conflicting formal outgoing relations without partial mutation", () => {
  const { graph } = makeGraph(true);
  try {
    const source = graph.add("conflict_out_source", 0.4);
    const target = graph.add("conflict_out_target", 0.8);
    const shared = graph.add("conflict_out_effect", 0.7);
    graph.addNeighbor(source, shared.id, shared.lbl, "causes");
    graph.addNeighbor(target, shared.id, shared.lbl, "prevents");

    const beforeSourceEdges = [...source.oIds];
    const beforeTargetEdges = [...target.oIds];
    graph.collectMdlDiagnostics = true;
    assert.equal(graph._mergeNodes(target.id, source.id), false);
    assert.equal(graph._lastMdlMergeRejectReason, "outgoing-relation-conflict");
    assert.equal(graph.nodes.has(source.id), true);
    assert.deepEqual(source.oIds, beforeSourceEdges);
    assert.deepEqual(target.oIds, beforeTargetEdges);
  } finally {
    cleanup(graph);
  }
});


test("MDL merge promotes existing weak edges to directional relations in both adjacency indexes", () => {
  const { graph, adjacency } = makeGraph(true);
  try {
    const source = graph.add("promote_source_concept", 0.4);
    const target = graph.add("promote_target_concept", 0.8);
    const outgoing = graph.add("promote_outgoing_effect", 0.65);
    const incoming = graph.add("promote_incoming_cause", 0.7);

    graph.addNeighbor(target, outgoing.id, outgoing.lbl, "assoc");
    graph.addNeighbor(source, outgoing.id, outgoing.lbl, "causes");

    graph.addNeighbor(incoming, target.id, target.lbl, "assoc");
    graph.addNeighbor(incoming, source.id, source.lbl, "prevents");

    assert.equal(adjacency.hasEdge(target.id, outgoing.id), true);
    assert.equal(adjacency.hasEdge(incoming.id, target.id), true);

    assert.equal(graph._mergeNodes(target.id, source.id), true);

    const outgoingIndex = target.oIds.indexOf(outgoing.id);
    assert.notEqual(outgoingIndex, -1);
    assert.equal(target.oRels[outgoingIndex], "causes");
    assert.ok(adjacency.getDirectedNeighbors(target.id).includes(outgoing.id));
    assert.equal(adjacency.hasEdge(target.id, outgoing.id), false,
      "directional outgoing upgrade must remove stale undirected adjacency");

    const incomingIndex = incoming.oIds.indexOf(target.id);
    assert.notEqual(incomingIndex, -1);
    assert.equal(incoming.oRels[incomingIndex], "prevents");
    assert.ok(adjacency.getDirectedNeighbors(incoming.id).includes(target.id));
    assert.equal(adjacency.hasEdge(incoming.id, target.id), false,
      "directional incoming upgrade must remove stale undirected adjacency");
    assertNoDanglingReference(graph, source.id);
  } finally {
    cleanup(graph);
  }
});


test("MDL merge refuses protected nodes even when invoked directly", () => {
  const { graph } = makeGraph(true);
  try {
    const source = graph.add("direct_protected_source", 0.4);
    const target = graph.add("direct_protected_target", 0.8);
    source.flags |= 32;
    const before = { sourceBelief: source.blf, targetBelief: target.blf };
    assert.equal(graph._mergeNodes(target.id, source.id), false);
    assert.equal(graph.nodes.has(source.id), true);
    assert.equal(source.blf, before.sourceBelief);
    assert.equal(target.blf, before.targetBelief);
  } finally {
    cleanup(graph);
  }
});

test("MDL merge rejects target degree overflow before mutating either node", () => {
  const { graph } = makeGraph(true);
  try {
    const source = graph.add("degree_guard_source", 0.4);
    const target = graph.add("degree_guard_target", 0.8);
    const neighbors = Array.from({ length: 29 }, (_, i) => graph.add(`degree_guard_neighbor_${i}`, 0.5));
    for (let i = 0; i < 28; i++) graph.addNeighbor(target, neighbors[i].id, neighbors[i].lbl, "assoc");
    graph.addNeighbor(source, neighbors[28].id, neighbors[28].lbl, "assoc");
    const targetBefore = [...target.oIds];
    const sourceBefore = [...source.oIds];
    assert.equal(graph._mergeNodes(target.id, source.id), false);
    assert.equal(graph.nodes.has(source.id), true);
    assert.deepEqual(target.oIds, targetBefore);
    assert.deepEqual(source.oIds, sourceBefore);
  } finally {
    cleanup(graph);
  }
});


test("MDL eligibility distinguishes sentence scaffolds from unresolved placeholders", () => {
  const { graph } = makeGraph(false);
  try {
    const sentence = graph.add("this is a long sentence-level scaffold that may be compacted when structurally redundant", 0.6);
    const placeholder = graph.add("bit_unresolvedplaceholder", 0.6);

    assert.equal(sentence.flags & 64, 64, "sentence scaffolds use the overloaded flag 64");
    assert.equal(placeholder.flags & 64, 64, "unresolved placeholders also use flag 64");
    assert.equal(graph._isProtectedOrStructured(sentence), false,
      "sentence scaffolds should still be eligible for relation-aware MDL evaluation");
    assert.equal(graph._isProtectedOrStructured(placeholder), true,
      "technical unresolved placeholders must remain protected");
    assert.equal(graph._canMergeNodes(sentence, placeholder), false);

    const otherSentence = graph.add("another long sentence-level scaffold that may be merged only after the normal safety checks", 0.6);
    assert.equal(graph._isProtectedOrStructured(otherSentence), false);
    assert.equal(graph._mergeNodes(sentence.id, otherSentence.id), true,
      "sentence scaffolds may be contracted when the ordinary relation-preservation preflight passes");
    assert.equal(graph.nodes.has(sentence.id), true);
    assert.equal(graph.nodes.has(otherSentence.id), false);
    assert.equal(graph.nodes.has(placeholder.id), true);
  } finally {
    cleanup(graph);
  }
});

test("MDL eligibility rejects cross-modal nodes even with identical SDR bits", () => {
  const { graph } = makeGraph(false);
  try {
    const textNode = graph.add("crossmodaltextanchor", 0.85, false, 1);
    const imageNode = graph.add("crossmodalimageanchor", 0.65, false, 2);
    imageNode.sdr.b.set(textNode.sdr.b);
    imageNode.sdr.modality = 2;

    assert.equal(textNode.modality, 1);
    assert.equal(textNode.sdr.modality, 1);
    assert.equal(imageNode.modality, 2);
    assert.ok(textNode.sdr.hybridSimilarity(imageNode.sdr) > 0.999,
      "control: equal bit arrays should yield near-identical similarity even across modalities");
    assert.equal(graph._isProtectedOrStructured(textNode), false);
    assert.equal(graph._isProtectedOrStructured(imageNode), false);
    assert.equal(graph._canMergeNodes(textNode, imageNode), false);
    assert.equal(graph._mergeNodes(textNode.id, imageNode.id), false);
    assert.equal(graph.nodes.has(textNode.id), true);
    assert.equal(graph.nodes.has(imageNode.id), true);
  } finally {
    cleanup(graph);
  }
});

test("MDL candidate scan filters cross-modal near-duplicates before scoring and queueing", () => {
  const { graph } = makeGraph(false);
  try {
    for (let i = 0; i < 18; i++) {
      const protectedNode = graph.add(`cross_modal_scan_guard_${i}`, 0.5);
      protectedNode.flags |= 32;
    }
    const hub = graph.add("cross_modal_scan_shared_hub", 0.8);
    hub.flags |= 32;

    const canonical = graph.add("textscananchor", 0.85, false, 1);
    const duplicate = graph.add("imagescananchor", 0.65, false, 2);
    // Guarantee a deterministic word-pigeonhole hit for this exact-SDR control.
    for (const wordIndex of [1, 3, 5, 7]) {
      canonical.sdr.b[wordIndex] = (canonical.sdr.b[wordIndex] | 1) >>> 0;
    }
    duplicate.sdr.b.set(canonical.sdr.b);
    duplicate.sdr.modality = 2;
    graph.addNeighbor(canonical, hub.id, hub.lbl, "assoc");
    graph.addNeighbor(duplicate, hub.id, hub.lbl, "assoc");

    const realCanMerge = graph._canMergeNodes.bind(graph);
    let testedPair = 0;
    graph._canMergeNodes = (a, b) => {
      if ((a.id === canonical.id && b.id === duplicate.id) ||
          (a.id === duplicate.id && b.id === canonical.id)) testedPair++;
      return realCanMerge(a, b);
    };
    let mergeCalls = 0;
    const realMerge = graph._mergeNodes.bind(graph);
    graph._mergeNodes = (...args) => {
      mergeCalls++;
      return realMerge(...args);
    };

    const result = graph.compactGraphMDL({ budgetMs: 20, sampleSize: 48, maxMerges: 4 });
    assert.ok(testedPair >= 1, "the identical-SDR candidate pair must reach the compatibility gate");
    assert.equal(result.evaluatedPairs, 0,
      "cross-modal pairs are filtered before the pair scorer increments its evaluated count");
    assert.equal(result.mergedCount, 0);
    assert.equal(mergeCalls, 0);
    assert.equal(graph.nodes.has(canonical.id), true);
    assert.equal(graph.nodes.has(duplicate.id), true);
  } finally {
    cleanup(graph);
  }
});

test("MDL eligibility rejects mismatched persisted node and SDR modality metadata", () => {
  const { graph } = makeGraph(false);
  try {
    const canonical = graph.add("modality_metadata_consistent", 0.8, false, 1);
    const corrupt = graph.add("modality_metadata_corrupt", 0.7, false, 1);
    corrupt.sdr.modality = 2;

    assert.equal(graph._canMergeNodes(canonical, corrupt), false);
    assert.equal(graph._mergeNodes(canonical.id, corrupt.id), false);
    assert.equal(graph.nodes.has(canonical.id), true);
    assert.equal(graph.nodes.has(corrupt.id), true);
  } finally {
    cleanup(graph);
  }
});


test("new GraphManager.add nodes receive explicit complete merge metadata", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  try {
    const node = graph.add("certifiedconcept", 0.6);
    assert.equal(node.mergeMetadataComplete, true);
    assert.ok(Array.isArray(node.structuredVerbs));
    assert.equal(graph._isProtectedOrStructured(node), false);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("GraphManager refuses a merge when either node lacks an explicit completeness certificate", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  try {
    const a = graph.add("uncertified_node_a", 0.7);
    const b = graph.add("uncertified_node_b", 0.7);
    delete b.mergeMetadataComplete;
    assert.equal(graph._canMergeNodes(a, b), false);
    assert.equal(graph._mergeNodes(a.id, b.id), false);
    assert.equal(graph.nodes.has(a.id), true);
    assert.equal(graph.nodes.has(b.id), true);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});

test("GraphManager rejects malformed modality types before MDL contraction", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  try {
    const a = graph.add("validnumericmodality", 0.7);
    const b = graph.add("stringmodalitybad", 0.7);
    b.modality = "2";
    b.sdr.modality = "2";
    assert.equal(graph._isProtectedOrStructured(a), false);
    assert.equal(graph._isProtectedOrStructured(b), false);
    assert.equal(graph._canMergeNodes(a, b), false);
    assert.equal(graph._mergeNodes(a.id, b.id), false);
    assert.equal(graph.nodes.has(a.id), true);
    assert.equal(graph.nodes.has(b.id), true);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});


test("GraphManager refuses explicit certificates whose runtime metadata shape is corrupted", () => {
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  try {
    const a = graph.add("metadatashapevalidsource", 0.7);
    const b = graph.add("metadatashapecorrup", 0.7);
    b.flags = "0";
    assert.equal(graph._isProtectedOrStructured(b), true);
    assert.equal(graph._canMergeNodes(a, b), false);
    assert.equal(graph._mergeNodes(a.id, b.id), false);
    assert.equal(graph.nodes.has(a.id), true);
    assert.equal(graph.nodes.has(b.id), true);
  } finally {
    for (const id of [...graph.nodes.keys()]) graph.removeNode(id, true);
    graph.chunkManager?.clear();
  }
});


test("MDL merge frees the target-source backlink slot before applying the 28-edge cap", () => {
  const { graph } = makeGraph(false);
  try {
    const target = graph.add("capacitytarget", 0.9);
    const source = graph.add("capacitysource", 0.8);
    const neighbors = Array.from({ length: 28 }, (_, i) =>
      graph.add(`capacityneighbor${i}`, 0.5)
    );

    // Avoid incidental auto-neighbor links from the small-fixture constructor.
    for (const node of [target, source]) {
      node.oIds = [];
      node.oNames = [];
      node.oRels = [];
    }
    for (let i = 0; i < 27; i++) {
      graph.addNeighbor(target, neighbors[i].id, neighbors[i].lbl, "assoc");
    }
    graph.addNeighbor(target, source.id, source.lbl, "assoc");
    graph.addNeighbor(source, neighbors[27].id, neighbors[27].lbl, "assoc");

    assert.equal(target.oIds.length, 28);
    assert.equal(source.oIds.length, 1);
    assert.equal(graph._mergeNodes(target.id, source.id), true);
    assert.equal(graph.nodes.has(source.id), false);
    assert.equal(target.oIds.length, 28,
      "the source backlink is removed before the unique source edge is added");
    assert.ok(target.oIds.includes(neighbors[27].id));
    assert.ok(!target.oIds.includes(source.id));
    assert.equal(new Set(target.oIds).size, target.oIds.length);
  } finally {
    cleanup(graph);
  }
});


test("MDL candidate scan skips capacity-rejected targets without reserving the anchor source", () => {
  const { graph } = makeGraph(false);
  try {
    const targets = [
      graph.add("capacity_selection_reject_1", 0.99),
      graph.add("capacity_selection_reject_2", 0.98),
      graph.add("capacity_selection_reject_3", 0.97),
      graph.add("capacity_selection_reject_4", 0.96),
      graph.add("capacity_selection_feasible_target", 0.95),
    ];
    const fillers = Array.from({ length: 14 }, (_, i) =>
      graph.add(`capacity_selection_filler_${i}`, 0.5)
    );
    const source = graph.add("capacity_selection_anchor_source", 0.4);
    const allNodes = [...targets, ...fillers, source];

    for (const node of allNodes) {
      node.oIds = [];
      node.oNames = [];
      node.oRels = [];
      node.sdr.b.fill(0);
    }
    // Only the five targets and the latest-created anchor share these exact SDRs.
    for (const node of [...targets, source]) {
      for (const wordIndex of [1, 3, 5, 7]) node.sdr.b[wordIndex] = 1;
    }

    const sharedNeighbor = "capacity_selection_shared_neighbor";
    const sourceOnlyNeighbor = "capacity_selection_source_only_neighbor";
    const setEdges = (node, ids) => {
      node.oIds = [...ids];
      node.oNames = ids.map(id => String(id));
      node.oRels = ids.map(() => "assoc");
    };

    for (let i = 0; i < 4; i++) {
      setEdges(targets[i], [
        sharedNeighbor,
        ...Array.from({ length: 27 }, (_, j) => `reject_${i}_neighbor_${j}`),
      ]);
    }
    setEdges(targets[4], [
      sharedNeighbor,
      ...Array.from({ length: 26 }, (_, j) => `feasible_neighbor_${j}`),
    ]);
    setEdges(source, [sharedNeighbor, sourceOnlyNeighbor]);

    graph.collectMdlDiagnostics = true;
    const result = graph.compactGraphMDL({ budgetMs: 20, sampleSize: 20, maxMerges: 1 });

    assert.equal(result.diagnostics.capacityRejectedPairs, 4,
      "the four full targets must be rejected before reserving the source");
    assert.equal(result.mergedCount, 1,
      "the fifth, capacity-feasible target must still be considered and merged");
    assert.equal(graph.nodes.has(source.id), false);
    assert.equal(graph.nodes.has(targets[4].id), true);
    assert.equal(targets[4].oIds.length, 28);
    assert.ok(targets[4].oIds.includes(sourceOnlyNeighbor));
    assert.ok(!targets[4].oIds.includes(source.id));
    assertAligned(targets[4]);
    assertNoDanglingReference(graph, source.id);
  } finally {
    cleanup(graph);
  }
});


test("MDL capacity-deferred pairs are promoted when an earlier merge frees an inbound degree slot", () => {
  const { graph } = makeGraph(false);
  try {
    const target = graph.add("deferred_capacity_target", 0.99);
    const freeingTarget = graph.add("deferred_capacity_freeing_target", 0.95);
    const freeingSource = graph.add("deferred_capacity_freeing_source", 0.3);
    const fillers = Array.from({ length: 16 }, (_, i) =>
      graph.add(`deferred_capacity_filler_${i}`, 0.5)
    );
    const source = graph.add("deferred_capacity_anchor_source", 0.4);
    const allNodes = [target, freeingTarget, freeingSource, ...fillers, source];

    for (const node of allNodes) {
      node.oIds = [];
      node.oNames = [];
      node.oRels = [];
      node.sdr.b.fill(0);
    }
    for (const node of [target, source]) {
      for (const wordIndex of [1, 3, 5, 7]) node.sdr.b[wordIndex] = 1;
    }
    for (const node of [freeingTarget, freeingSource]) {
      for (const wordIndex of [1, 3, 5, 7]) node.sdr.b[wordIndex] = 2;
    }

    const sharedNeighbor = "deferred_capacity_shared_neighbor";
    const sourceOnlyNeighbor = "deferred_capacity_source_only_neighbor";
    const setEdges = (node, ids) => {
      node.oIds = [...ids];
      node.oNames = ids.map(id => String(id));
      node.oRels = ids.map(() => "assoc");
    };

    // The target begins full and has inbound edges to both members of the
    // independent pair. Contracting that pair collapses two inbound edges to one.
    setEdges(target, [
      sharedNeighbor,
      freeingTarget.id,
      freeingSource.id,
      ...Array.from({ length: 25 }, (_, i) => `deferred_capacity_neighbor_${i}`),
    ]);
    setEdges(source, [sharedNeighbor, sourceOnlyNeighbor]);

    graph.collectMdlDiagnostics = true;
    const result = graph.compactGraphMDL({ budgetMs: 100, sampleSize: 20, maxMerges: 2 });

    assert.equal(result.diagnostics.capacityRejectedPairs, 1,
      "the initially full target must be deferred rather than reserved");
    assert.equal(result.diagnostics.capacityPromotedPairs, 1,
      "the deferred pair must be requeued after inbound-edge deduplication frees a slot");
    assert.equal(result.diagnostics.capacityScoreRecheckedPairs, 1,
      "the deferred pair score and neighborhood eligibility must be recomputed after graph mutation");
    assert.equal(result.diagnostics.capacityDeferredRemaining, 0,
      "the now-feasible deferred pair must be consumed rather than left behind");
    assert.equal(result.mergedCount, 2);
    assert.equal(graph.nodes.has(freeingSource.id), false);
    assert.equal(graph.nodes.has(source.id), false);
    assert.equal(graph.nodes.has(freeingTarget.id), true);
    assert.equal(graph.nodes.has(target.id), true);
    assert.equal(target.oIds.length, 28);
    assert.ok(target.oIds.includes(sourceOnlyNeighbor));
    assert.ok(!target.oIds.includes(freeingSource.id));
    assertAligned(target);
    assertNoDanglingReference(graph, freeingSource.id);
    assertNoDanglingReference(graph, source.id);
  } finally {
    cleanup(graph);
  }
});
