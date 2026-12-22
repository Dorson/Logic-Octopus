import test from "node:test";
import assert from "node:assert/strict";

import { AbductiveEngine } from "../src/engine/AbductiveEngine.js";
import { LivingMemoirManager } from "../src/cognition/LivingMemoirManager.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { VFS } from "../src/vfs.js";
import { bus } from "../src/bus.js";

const TREATMENT = "treatment";
const OUTCOME = "outcome";
const CONFOUNDER = "grounds";

function makeSdr(similarities = [0.1, 0.1]) {
  const values = [...similarities];
  let index = 0;
  return {
    b: new Uint32Array(8),
    i: new Uint32Array(8),
    modality: 0,
    complexity: 0.5,
    hybridSimilarity() {
      const result = values[Math.min(index, values.length - 1)] ?? 0;
      index += 1;
      return result;
    }
  };
}

function makeNode(id, lbl, similarities = [0.01, 0.01]) {
  return {
    id,
    lbl,
    oIds: [],
    oNames: [],
    oRels: [],
    iIds: [],
    sdr: makeSdr(similarities)
  };
}

function addInitialEdge(nodes, sourceId, targetId, relation = "causes") {
  const source = nodes.get(sourceId);
  const target = nodes.get(targetId);
  assert.ok(source, \`missing source node \${sourceId}\`);
  assert.ok(target, \`missing target node \${targetId}\`);
  source.oIds.push(targetId);
  source.oNames.push(target.lbl);
  source.oRels.push(relation);
  target.iIds.push(sourceId);
}

function edgeExists(nodes, sourceLabel, targetLabel, relation = null) {
  const source = Array.from(nodes.values()).find(
    node => node.lbl.toLowerCase() === sourceLabel.toLowerCase()
  );
  if (!source) return false;
  return source.oIds.some((id, index) => {
    const target = nodes.get(id);
    return target?.lbl.toLowerCase() === targetLabel.toLowerCase() &&
      (relation === null || source.oRels[index] === relation);
  });
}

function snapshotEdges(nodes) {
  return Array.from(nodes.values())
    .flatMap(source => source.oIds.map((targetId, index) => ({
      source: source.lbl,
      target: nodes.get(targetId)?.lbl || targetId,
      relation: source.oRels[index] || null
    })))
    .sort((a, b) =>
      a.source.localeCompare(b.source) ||
      a.target.localeCompare(b.target) ||
      String(a.relation).localeCompare(String(b.relation))
    );
}

function createFixture({
  similarity = [0.1, 0.1],
  premise = \`Possible latent explanation: \${CONFOUNDER}\`,
  treatmentEdges = [{ target: OUTCOME, relation: "causes" }],
  confounderEdges = [],
  confounderRelations = null,
  memoirResult = true,
  memoirThrows = false
} = {}) {
  const nodes = new Map([
    ["treatment-id", makeNode("treatment-id", TREATMENT)],
    ["outcome-id", makeNode("outcome-id", OUTCOME)],
    ["grounds-id", makeNode("grounds-id", CONFOUNDER, similarity)],
    ["background-id", makeNode("background-id", "background")]
  ]);

  for (const edge of treatmentEdges) {
    addInitialEdge(nodes, "treatment-id", \`\${edge.target}-id\`, edge.relation);
  }
  for (const edge of confounderEdges) {
    addInitialEdge(nodes, "grounds-id", \`\${edge.target}-id\`, edge.relation);
  }
  if (confounderRelations) {
    nodes.get("grounds-id").oRels = [...confounderRelations];
  }

  const graph = {
    nodes,
    findId(label) {
      const normalized = String(label || "").toLowerCase().trim();
      for (const node of nodes.values()) {
        if (node.lbl.toLowerCase() === normalized) return node.id;
      }
      return null;
    },
    hasNeighbor(source, targetId) {
      return Boolean(source?.oIds?.includes(targetId));
    },
    addNeighbor(source, targetId, targetName, relation) {
      if (!source || !nodes.has(targetId) || source.oIds.includes(targetId)) return false;
      source.oIds.push(targetId);
      source.oNames.push(targetName);
      source.oRels.push(relation);
      const target = nodes.get(targetId);
      target.iIds ||= [];
      if (!target.iIds.includes(source.id)) target.iIds.push(source.id);
      this.addCalls += 1;
      return true;
    },
    removeNeighbor(source, targetId) {
      if (!source) return false;
      const index = source.oIds.indexOf(targetId);
      if (index < 0) return false;
      source.oIds.splice(index, 1);
      source.oNames.splice(index, 1);
      source.oRels.splice(index, 1);
      const target = nodes.get(targetId);
      if (target?.iIds) target.iIds = target.iIds.filter(id => id !== source.id);
      this.removeCalls += 1;
      return true;
    },
    addCalls: 0,
    removeCalls: 0
  };

  const memoirCalls = [];
  const livingMemoir = {
    async recordScientificRevision(...args) {
      memoirCalls.push(args);
      if (memoirThrows) throw new Error("synthetic memoir persistence failure");
      return memoirResult;
    }
  };

  const agent = {
    graph,
    livingMemoir,
    interventionCalls: 0
  };

  return {
    agent,
    graph,
    nodes,
    memoirCalls,
    engine: new AbductiveEngine(agent),
    premise,
    initialEdges: snapshotEdges(nodes)
  };
}

async function withScratchpadStub(callback) {
  const original = ThoughtLogger.appendScratchpad;
  ThoughtLogger.appendScratchpad = () => Promise.resolve(true);
  try {
    return await callback();
  } finally {
    ThoughtLogger.appendScratchpad = original;
  }
}

async function captureAbductionEvents(callback) {
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => {
    if (event?.type === "ABDUCTION") events.push(event);
  });
  try {
    return { result: await callback(), events };
  } finally {
    unsubscribe();
  }
}

test("red baseline: premise mention alone promotes a zero-edge confounder and rewires the graph", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: "grounds is a possible explanation",
      treatmentEdges: [{ target: OUTCOME, relation: "causes" }],
      confounderEdges: []
    });
    const before = snapshotEdges(fixture.nodes);
    const { result, events } = await captureAbductionEvents(() =>
      fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, fixture.premise)
    );

    assert.deepEqual(before, fixture.initialEdges);
    assert.equal(result.verdict, "SPURIOUS_CORRELATION_REJECTED");
    assert.equal(result.abducedConfounder, CONFOUNDER);
    assert.equal(result.theoryRevised, true);
    assert.match(result.explanation, /Virtual intervention do\(treatment\)/i);

    // Unsafe baseline behavior: the direct claim is removed, then the supposed
    // common-parent fork is created by the same inference that "confirmed" it.
    assert.equal(edgeExists(fixture.nodes, TREATMENT, OUTCOME), false);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
    assert.equal(fixture.graph.removeCalls, 1);
    assert.equal(fixture.graph.addCalls, 2);
    assert.equal(fixture.memoirCalls.length, 1);
    assert.equal(fixture.agent.interventionCalls, 0);
    assert.equal(events.length, 1);
    assert.match(events[0].msg, /True common cause: grounds/i);
  });
});

test("red baseline: generic causes metadata on an unrelated edge is enough to promote a candidate", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: "",
      treatmentEdges: [
        { target: CONFOUNDER, relation: "associated_with" },
        { target: OUTCOME, relation: "causes" }
      ],
      confounderEdges: [{ target: "background", relation: "causes" }]
    });

    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT), false);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME), false);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, "");

    assert.equal(result.verdict, "SPURIOUS_CORRELATION_REJECTED");
    assert.equal(result.abducedConfounder, CONFOUNDER);
    assert.equal(result.theoryRevised, true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
    assert.equal(fixture.memoirCalls.length, 1);
  });
});

test("red baseline: one pre-existing common-parent edge is promoted into a two-edge fork", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: CONFOUNDER,
      treatmentEdges: [{ target: OUTCOME, relation: "causes" }],
      confounderEdges: [{ target: TREATMENT, relation: "causes" }]
    });

    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME), false);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(result.verdict, "SPURIOUS_CORRELATION_REJECTED");
    assert.equal(result.theoryRevised, true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
    assert.equal(fixture.graph.addCalls, 1);
    assert.equal(fixture.memoirCalls.length, 1);
  });
});

test("red baseline: a two-edge common-parent fork is reported as an executed intervention without one", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.2, 0.2],
      premise: CONFOUNDER,
      treatmentEdges: [{ target: OUTCOME, relation: "causes" }],
      confounderEdges: [
        { target: TREATMENT, relation: "causes" },
        { target: OUTCOME, relation: "causes" }
      ]
    });

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(result.verdict, "SPURIOUS_CORRELATION_REJECTED");
    assert.match(result.explanation, /Virtual intervention do\(treatment\)/i);
    assert.equal(fixture.agent.interventionCalls, 0);
    assert.equal(fixture.memoirCalls.length, 1);
    assert.equal(result.theoryRevised, true);
  });
});

test("red baseline: high semantic similarity alone can rewrite causal structure without a common-parent fork", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.8, 0.8],
      premise: "",
      treatmentEdges: [
        { target: CONFOUNDER, relation: "associated_with" },
        { target: OUTCOME, relation: "causes" }
      ],
      confounderEdges: []
    });

    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT), false);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME), false);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, "");

    assert.equal(result.verdict, "SPURIOUS_CORRELATION_REJECTED");
    assert.equal(result.theoryRevised, true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
    assert.equal(fixture.memoirCalls.length, 1);
  });
});

test("red baseline: a false memoir persistence result is reported as a successful theory revision", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: CONFOUNDER,
      memoirResult: false
    });

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(fixture.memoirCalls.length, 1);
    assert.equal(result.theoryRevised, true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
  });
});

test("red baseline: a thrown memoir persistence error leaves causal rewrites in place", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: CONFOUNDER,
      memoirThrows: true
    });

    await assert.rejects(
      fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER),
      /synthetic memoir persistence failure/
    );

    assert.equal(edgeExists(fixture.nodes, TREATMENT, OUTCOME), false);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, TREATMENT, "causes"), true);
    assert.equal(edgeExists(fixture.nodes, CONFOUNDER, OUTCOME, "causes"), true);
  });
});

test("red baseline: repeated evaluation of the same pair writes another scientific revision", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: CONFOUNDER
    });

    const first = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);
    const second = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(first.theoryRevised, true);
    assert.equal(second.theoryRevised, true);
    assert.equal(fixture.memoirCalls.length, 2);
    assert.equal(fixture.graph.addCalls, 2);
  });
});

test("red baseline: LivingMemoirManager reports success and emits THEORY_REVISED when VFS persistence fails", async () => {
  const manager = new LivingMemoirManager(null);
  manager.data = {
    chapters: {
      WORLD_MODELS: {
        title: "Causal World Models",
        description: "Controlled test chapter",
        entries: [],
        revisionCount: 0,
        lastRevised: null
      }
    },
    totalRevisions: 0,
    lastUpdated: null
  };

  const originalWrite = VFS.write;
  const writeAttempts = [];
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => {
    if (event?.type === "THEORY_REVISED" || event?.type === "ERR") events.push(event);
  });
  VFS.write = async (path, ...args) => {
    writeAttempts.push(path);
    throw new Error("synthetic VFS persistence failure");
  };

  try {
    const result = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Test-only unvalidated causal revision."
    );

    assert.equal(result, true);
    assert.deepEqual(writeAttempts, [LivingMemoirManager.VFS_MD_PATH]);
    assert.equal(manager.data.chapters.WORLD_MODELS.entries.length, 1);
    assert.equal(manager.data.chapters.WORLD_MODELS.entries[0].confidence, 0.95);
    assert.equal(manager.data.chapters.WORLD_MODELS.entries[0].status, "THEORY_REVISED");
    assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 1);
    assert.ok(events.some(event => event.type === "THEORY_REVISED"));
    assert.ok(events.some(event => event.type === "ERR"));
  } finally {
    VFS.write = originalWrite;
    unsubscribe();
  }
});
