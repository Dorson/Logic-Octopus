import test from "node:test";
import assert from "node:assert/strict";

import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";

function makeGraphNode(id, label) {
  return {
    id,
    lbl: label,
    blf: 0.5,
    curiosity: 0.1,
    sdr: { b: new Uint32Array(8) },
    oIds: [],
    oNames: [],
    oRels: [],
  };
}

function createHarness({ rows, nodes = [], probeFactory = null }) {
  const graphNodes = new Map(nodes.map(node => [node.id, node]));
  const generatedFor = [];
  const curriculumEngine = {
    scanHighEntropyVoids() {
      return rows;
    },
    generateCuriosityProbe(label) {
      generatedFor.push(label);
      return probeFactory
        ? probeFactory(label)
        : {
            query: "Investigate evidence for " + label,
            targetNode: label,
            type: "CAUSAL_DIRECTIONALITY",
            expectedInfoGain: 0.6,
            projectedGapReduction: 50,
          };
    },
  };
  const agent = {
    graph: {
      nodes: graphNodes,
      activeNodeSet: new Set(),
    },
    curriculumEngine,
  };
  const selector = new AutonomousThoughtSelector(agent);
  const candidates = selector.gatherCandidateInquiries();
  const curriculumCandidates = candidates.filter(candidate =>
    selector.getCandidateProvenance(candidate)?.producer === "CURRICULUM_PROBE"
  );
  return {
    agent,
    selector,
    graphNodes,
    generatedFor,
    candidates,
    curriculumCandidates,
    close() {
      selector.destroy();
    },
  };
}

test("selector does not promote standalone synthetic curriculum fallback rows", () => {
  const fallbackRows = [
    { node: "Thermal Dissipation Boundary", entropy: 0.842, confidence: 0.62, degree: 3 },
    { node: "Electrical Potential Gradient", entropy: 0.765, confidence: 0.71, degree: 4 },
  ];
  const harness = createHarness({ rows: fallbackRows });
  try {
    assert.deepEqual(harness.generatedFor, []);
    assert.deepEqual(harness.curriculumCandidates, []);
  } finally {
    harness.close();
  }
});

test("selector skips synthetic and stale rows, then uses the highest-ranked live node", () => {
  const selectedNode = makeGraphNode("node-live-2", "Second Live Concept");
  const lowerRankedNode = makeGraphNode("node-live-3", "Third Live Concept");
  const rows = [
    { node: "Thermal Dissipation Boundary", entropy: 0.842, confidence: 0.62, degree: 3 },
    { node: "Removed Concept", nodeId: "node-removed", entropy: 0.81, confidence: 0.70, degree: 1 },
    { node: "Second Live Concept", nodeId: selectedNode.id, entropy: 0.78, confidence: 0.70, degree: 2 },
    { node: "Third Live Concept", nodeId: lowerRankedNode.id, entropy: 0.74, confidence: 0.70, degree: 1 },
  ];
  const harness = createHarness({ rows, nodes: [selectedNode, lowerRankedNode] });
  try {
    assert.deepEqual(harness.generatedFor, ["Second Live Concept"]);
    assert.equal(harness.curriculumCandidates.length, 1);
    const candidate = harness.curriculumCandidates[0];
    assert.equal(candidate.concept, selectedNode.lbl);
    assert.equal(candidate.node, selectedNode);
    assert.equal(candidate.sdr, selectedNode.sdr);
    assert.equal(harness.selector.getCandidateProvenance(candidate)?.producer, "CURRICULUM_PROBE");
  } finally {
    harness.close();
  }
});

test("selector rejects a scanner row whose label does not match its resolved node", () => {
  const mismatchedNode = makeGraphNode("node-mismatch", "Actual Graph Label");
  const matchingNode = makeGraphNode("node-match", "Matching Graph Label");
  const rows = [
    { node: "Forged Scanner Label", nodeId: mismatchedNode.id, entropy: 0.90, confidence: 0.70, degree: 2 },
    { node: matchingNode.lbl, nodeId: matchingNode.id, entropy: 0.75, confidence: 0.70, degree: 1 },
  ];
  const harness = createHarness({ rows, nodes: [mismatchedNode, matchingNode] });
  try {
    assert.deepEqual(harness.generatedFor, ["Matching Graph Label"]);
    assert.equal(harness.curriculumCandidates.length, 1);
    assert.equal(harness.curriculumCandidates[0].node, matchingNode);
  } finally {
    harness.close();
  }
});

test("selector does not resolve a row by label when its nodeId is absent", () => {
  const sameNamedNode = makeGraphNode("node-real", "Thermal Dissipation Boundary");
  const harness = createHarness({
    rows: [
      { node: sameNamedNode.lbl, entropy: 0.842, confidence: 0.62, degree: 3 },
    ],
    nodes: [sameNamedNode],
  });
  try {
    assert.deepEqual(harness.generatedFor, []);
    assert.deepEqual(harness.curriculumCandidates, []);
  } finally {
    harness.close();
  }
});

test("selector rejects a generated probe that changes the validated graph target", () => {
  const liveNode = makeGraphNode("node-live", "Live Graph Concept");
  const harness = createHarness({
    rows: [
      { node: liveNode.lbl, nodeId: liveNode.id, entropy: 0.78, confidence: 0.70, degree: 2 },
    ],
    nodes: [liveNode],
    probeFactory: () => ({
      query: "Investigate an unrelated fallback target",
      targetNode: "Thermal Dissipation Boundary",
      type: "CAUSAL_DIRECTIONALITY",
      expectedInfoGain: 0.6,
      projectedGapReduction: 50,
    }),
  });
  try {
    assert.deepEqual(harness.generatedFor, [liveNode.lbl]);
    assert.deepEqual(harness.curriculumCandidates, []);
  } finally {
    harness.close();
  }
});
