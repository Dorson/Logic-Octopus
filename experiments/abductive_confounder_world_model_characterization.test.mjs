import test from "node:test";
import assert from "node:assert/strict";

import { AbductiveEngine } from "../src/engine/AbductiveEngine.js";
import { FocusedThoughtChainEngine } from "../src/engine/FocusedThoughtChainEngine.js";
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
  assert.ok(source, "missing source node " + sourceId);
  assert.ok(target, "missing target node " + targetId);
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
  premise = "Possible latent explanation: grounds",
  treatmentEdges = [{ target: OUTCOME, relation: "causes" }],
  confounderEdges = []
} = {}) {
  const nodes = new Map([
    ["treatment-id", makeNode("treatment-id", TREATMENT)],
    ["outcome-id", makeNode("outcome-id", OUTCOME)],
    ["grounds-id", makeNode("grounds-id", CONFOUNDER, similarity)],
    ["background-id", makeNode("background-id", "background")]
  ]);

  for (const edge of treatmentEdges) {
    addInitialEdge(nodes, "treatment-id", edge.target + "-id", edge.relation);
  }
  for (const edge of confounderEdges) {
    addInitialEdge(nodes, "grounds-id", edge.target + "-id", edge.relation);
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
      return true;
    }
  };

  const agent = { graph, livingMemoir };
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
    if (event?.type === "ABDUCTION_HYPOTHESIS" || event?.type === "ABDUCTION") {
      events.push(event);
    }
  });
  try {
    return { result: await callback(), events };
  } finally {
    unsubscribe();
  }
}

function createMemoirFixture({ authorized = false } = {}) {
  const validationRecord = Object.freeze({ opaqueTestReceipt: Symbol("causal-intervention") });
  const manager = new LivingMemoirManager({
    causalInterventionVerifier: {
      async isValidatedIntervention(record, scope) {
        return authorized &&
          record === validationRecord &&
          scope?.treatment === TREATMENT &&
          scope?.outcome === OUTCOME &&
          scope?.confounder === CONFOUNDER;
      }
    }
  });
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
  return { manager, validationRecord };
}

test("premise-only confounder remains an unverified hypothesis and does not rewire the graph", async () => {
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

    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(result.verdict, "UNVERIFIED_HYPOTHESIS");
    assert.equal(result.abducedConfounder, CONFOUNDER);
    assert.equal(result.evidenceStatus, "UNVERIFIED");
    assert.equal(result.theoryRevised, false);
    assert.equal(result.interventionPerformed, false);
    assert.equal(result.graphMutated, false);
    assert.deepEqual(result.structuralSupport, {
      candidateToTreatment: false,
      candidateToOutcome: false,
      commonParentFork: false
    });
    assert.match(result.explanation, /no graph edges were changed/i);
    assert.match(result.explanation, /no World Models revision was written/i);
    assert.equal(fixture.memoirCalls.length, 0);
    assert.equal(fixture.graph.addCalls, 0);
    assert.equal(fixture.graph.removeCalls, 0);
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "ABDUCTION_HYPOTHESIS");
    assert.match(events[0].msg, /Unverified/i);
  });
});

test("generic causes metadata on an unrelated edge is reported as metadata, not a common-parent fork", async () => {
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
    const before = snapshotEdges(fixture.nodes);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, "");

    assert.equal(result.verdict, "UNVERIFIED_HYPOTHESIS");
    assert.equal(result.abducedConfounder, CONFOUNDER);
    assert.equal(result.structuralSupport.commonParentFork, false);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});

test("one pre-existing common-parent edge is reported as incomplete structural support", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.1, 0.1],
      premise: CONFOUNDER,
      treatmentEdges: [{ target: OUTCOME, relation: "causes" }],
      confounderEdges: [{ target: TREATMENT, relation: "causes" }]
    });
    const before = snapshotEdges(fixture.nodes);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(result.verdict, "UNVERIFIED_HYPOTHESIS");
    assert.deepEqual(result.structuralSupport, {
      candidateToTreatment: true,
      candidateToOutcome: false,
      commonParentFork: false
    });
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.graph.addCalls, 0);
    assert.equal(fixture.graph.removeCalls, 0);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});

test("a two-edge common-parent fork remains structural support, not intervention proof", async () => {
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
    const before = snapshotEdges(fixture.nodes);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.equal(result.verdict, "UNVERIFIED_HYPOTHESIS");
    assert.deepEqual(result.structuralSupport, {
      candidateToTreatment: true,
      candidateToOutcome: true,
      commonParentFork: true
    });
    assert.equal(result.interventionPerformed, false);
    assert.equal(result.theoryRevised, false);
    assert.match(result.explanation, /not an executed do\(treatment\) intervention/i);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});

test("high semantic similarity without directed common-parent edges cannot rewrite the graph", async () => {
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
    const before = snapshotEdges(fixture.nodes);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, "");

    assert.equal(result.verdict, "UNVERIFIED_HYPOTHESIS");
    assert.equal(result.abducedConfounder, CONFOUNDER);
    assert.equal(result.structuralSupport.commonParentFork, false);
    assert.equal(result.causalScore <= 0.49, true);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});

test("absence of a confounder candidate does not become an acceptance of direct causality", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      premise: "",
      treatmentEdges: [{ target: OUTCOME, relation: "causes" }],
      confounderEdges: []
    });
    const before = snapshotEdges(fixture.nodes);

    const result = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, "");

    assert.equal(result.verdict, "UNRESOLVED");
    assert.equal(result.abducedConfounder, null);
    assert.equal(result.evidenceStatus, "UNVERIFIED");
    assert.equal(result.theoryRevised, false);
    assert.equal(result.interventionPerformed, false);
    assert.match(result.explanation, /does not establish direct causality/i);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});

test("repeated calls across thought branches do not create repeated World Models revisions", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({ premise: CONFOUNDER });
    const before = snapshotEdges(fixture.nodes);

    const first = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);
    const second = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);
    const third = await fixture.engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

    assert.deepEqual(
      [first.verdict, second.verdict, third.verdict],
      ["UNVERIFIED_HYPOTHESIS", "UNVERIFIED_HYPOTHESIS", "UNVERIFIED_HYPOTHESIS"]
    );
    assert.equal(fixture.memoirCalls.length, 0);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
  });
});

test("CAUSAL_LOGIC thought-chain branches propagate unverified status and bounded score", async () => {
  const calls = [];
  const chain = Object.create(FocusedThoughtChainEngine.prototype);
  chain.agent = {
    abductiveEngine: {
      async abductiveDisentangle(treatment, outcome, premise) {
        calls.push({ treatment, outcome, premise });
        return {
          verdict: "UNVERIFIED_HYPOTHESIS",
          abducedConfounder: CONFOUNDER,
          causalScore: 0.2,
          explanation: "Unverified candidate; no intervention was executed.",
          evidenceStatus: "UNVERIFIED",
          structuralSupport: {
            candidateToTreatment: false,
            candidateToOutcome: false,
            commonParentFork: false
          },
          interventionPerformed: false,
          theoryRevised: false
        };
      }
    }
  };

  const singleBranch = await chain.executeCognitiveMethod(
    "CAUSAL_LOGIC",
    "Rainfall causes erosion",
    { concept: "rainfall", node: { oNames: [OUTCOME] }, entailment: 0.99 }
  );
  assert.equal(singleBranch.validity, 0.2);
  assert.equal(singleBranch.meta.evidenceStatus, "UNVERIFIED");
  assert.equal(singleBranch.meta.abducedConfounder, CONFOUNDER);
  assert.equal(singleBranch.meta.interventionPerformed, false);
  assert.equal(singleBranch.meta.theoryRevised, false);
  assert.match(singleBranch.resultText, /no intervention was executed/i);
  assert.doesNotMatch(singleBranch.resultText, /confirmed invariant|theory revised/i);

  chain.detectDataType = () => ({ CAUSAL_LOGIC: 1 });
  chain.probabilisticSelectMethod = () => "CAUSAL_LOGIC";
  const originalExecute = chain.executeCognitiveMethod.bind(chain);
  chain.executeCognitiveMethod = async (...args) => ({
    ...(await originalExecute(...args)),
    // The branch priors alone would push 0.49 above the epistemic cap.
    validity: 0.49
  });
  const branchSet = await chain.exploreThoughtBranches(
    { concept: "rainfall", premise: "Rainfall causes erosion", node: { oNames: [OUTCOME] }, entailment: 0.99 },
    null
  );
  assert.equal(calls.length, 4);
  assert.equal(branchSet.method, "CAUSAL_LOGIC");
  assert.equal(branchSet.alternatives.length, 2);
  assert.equal(branchSet.winningBranch.meta.evidenceStatus, "UNVERIFIED");
  assert.equal(branchSet.winningBranch.meta.interventionPerformed, false);
  assert.ok(branchSet.winningBranch.score <= 0.49);
  assert.ok(branchSet.alternatives.every(branch => branch.score <= 0.49));
});

test("unvalidated CAUSAL_LOGIC steps cannot be promoted to PROVEN by internal entailment alone", () => {
  const chain = Object.create(FocusedThoughtChainEngine.prototype);
  chain.totalRevisionsExecuted = 0;
  chain.totalMindChanges = 0;
  const result = chain.executeMultiPassRevisions([{
    concept: "rainfall",
    premise: "Rainfall causes erosion",
    stage: "AXIOM",
    selectedMethod: "CAUSAL_LOGIC",
    causalEvidenceStatus: "UNVERIFIED",
    causalInterventionPerformed: false,
    entailment: 0.99,
    tag: "[PROVEN]",
    polarity: "[POSITIVE]"
  }], null, 4);

  assert.equal(result.revisedSteps[0].tag, "[MAYBE]");
  assert.equal(result.revisedSteps[0].polarity, "[NEUTRAL]");
});


test("World Models writer refuses unvalidated candidates and rejects replayed causal-intervention receipts", async () => {
  const fixture = createMemoirFixture({ authorized: false });
  const originalWrite = VFS.write;
  let writes = 0;
  let theoryEvents = 0;
  const unsubscribe = bus.on("SYS_LOG", event => {
    if (event?.type === "THEORY_REVISED") theoryEvents += 1;
  });
  VFS.write = async () => {
    writes += 1;
    return true;
  };

  try {
    const noReceipt = await fixture.manager.recordScientificRevision(
      TREATMENT, OUTCOME, CONFOUNDER, "Unverified candidate."
    );
    const rejectedReceipt = await fixture.manager.recordScientificRevision(
      TREATMENT, OUTCOME, CONFOUNDER, "Unverified candidate.", fixture.validationRecord
    );

    assert.equal(noReceipt, false);
    assert.equal(rejectedReceipt, false);
    assert.equal(writes, 0);
    assert.equal(fixture.manager.data.chapters.WORLD_MODELS.entries.length, 0);
    assert.equal(fixture.manager.data.chapters.WORLD_MODELS.revisionCount, 0);
    assert.equal(theoryEvents, 0);
  } finally {
    VFS.write = originalWrite;
    unsubscribe();
  }
});

test("causal intervention validation cannot be reused for a different T/Y/C scope", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  const originalWrite = VFS.write;
  let writes = 0;
  VFS.write = async () => {
    writes += 1;
    return true;
  };

  try {
    const mismatchedScope = await manager.recordScientificRevision(
      "different treatment",
      OUTCOME,
      CONFOUNDER,
      "A validation receipt for another claim must not authorize this one.",
      validationRecord
    );
    assert.equal(mismatchedScope, false);
    assert.equal(writes, 0);
    assert.equal(manager.data.chapters.WORLD_MODELS.entries.length, 0);
    assert.equal(manager.data.totalRevisions, 0);
  } finally {
    VFS.write = originalWrite;
  }
});

test("World Models revision rolls back when canonical JSON persistence fails", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  const originalWrite = VFS.write;
  const writeAttempts = [];
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => events.push(event));
  VFS.write = async (path, payload) => {
    writeAttempts.push({ path, payload });
    throw new Error("synthetic canonical VFS persistence failure");
  };

  try {
    const result = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Validated test-only scientific revision.",
      validationRecord
    );

    assert.equal(result, false);
    assert.deepEqual(writeAttempts.map(item => item.path), [LivingMemoirManager.VFS_JSON_PATH]);
    assert.deepEqual(manager.data.chapters.WORLD_MODELS.entries, []);
    assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 0);
    assert.equal(manager.data.totalRevisions, 0);
    assert.equal(events.some(event => event?.type === "THEORY_REVISED"), false);
    assert.equal(events.some(event => event?.type === "ERR"), true);
  } finally {
    VFS.write = originalWrite;
    unsubscribe();
  }
});


test("World Models revision rolls back when canonical JSON VFS write returns false", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  const originalWrite = VFS.write;
  const attempts = [];
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => events.push(event));
  VFS.write = async (path, payload) => {
    attempts.push({ path, payload });
    return false;
  };

  try {
    const result = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Validated test-only scientific revision.",
      validationRecord
    );
    assert.equal(result, false);
    assert.deepEqual(attempts.map(item => item.path), [LivingMemoirManager.VFS_JSON_PATH]);
    assert.deepEqual(manager.data.chapters.WORLD_MODELS.entries, []);
    assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 0);
    assert.equal(manager.data.totalRevisions, 0);
    assert.equal(events.some(event => event?.type === "THEORY_REVISED"), false);
    assert.equal(events.some(event => event?.type === "ERR"), true);
  } finally {
    VFS.write = originalWrite;
    unsubscribe();
  }
});


test("World Models revision rolls back when IndexedDB commit or read-back verification fails", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  const originalWrite = VFS.write;
  const originalCommit = VFS.commitPathsToIndexedDB;
  const writes = [];
  const events = [];
  const unsubscribe = bus.on("SYS_LOG", event => events.push(event));
  VFS.write = async (path, payload) => {
    writes.push(path);
    return true;
  };
  VFS.commitPathsToIndexedDB = async paths => {
    assert.deepEqual(paths, [LivingMemoirManager.VFS_JSON_PATH]);
    throw new Error("synthetic IndexedDB commit/read-back failure");
  };

  try {
    const result = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Validated test-only scientific revision.",
      validationRecord
    );
    assert.equal(result, false);
    assert.deepEqual(writes, [LivingMemoirManager.VFS_JSON_PATH]);
    assert.deepEqual(manager.data.chapters.WORLD_MODELS.entries, []);
    assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 0);
    assert.equal(manager.data.totalRevisions, 0);
    assert.equal(events.some(event => event?.type === "THEORY_REVISED"), false);
    assert.equal(events.some(event => event?.type === "ERR"), true);
  } finally {
    VFS.write = originalWrite;
    VFS.commitPathsToIndexedDB = originalCommit;
    unsubscribe();
  }
});

test("World Models revision remains durable when only the Markdown projection fails", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  const originalWrite = VFS.write;
  const originalCommit = VFS.commitPathsToIndexedDB;
  const writeAttempts = [];
  const commitAttempts = [];
  const events = [];
  let canonicalJson = null;
  const unsubscribe = bus.on("SYS_LOG", event => events.push(event));
  VFS.commitPathsToIndexedDB = async paths => {
    commitAttempts.push(paths);
    return {
      status: "COMMITTED",
      storage: "INDEXEDDB",
      paths: [...paths],
      count: paths.length
    };
  };
  VFS.write = async (path, payload) => {
    writeAttempts.push(path);
    if (path === LivingMemoirManager.VFS_JSON_PATH) {
      canonicalJson = payload;
      return true;
    }
    return false;
  };

  try {
    const result = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Validated test-only scientific revision.",
      validationRecord
    );

    assert.equal(result, true);
    assert.deepEqual(writeAttempts, [
      LivingMemoirManager.VFS_JSON_PATH,
      LivingMemoirManager.VFS_MD_PATH
    ]);
    assert.deepEqual(commitAttempts, [[LivingMemoirManager.VFS_JSON_PATH]]);
    const persisted = JSON.parse(canonicalJson);
    assert.equal(persisted.chapters.WORLD_MODELS.entries.length, 1);
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].confidence, null);
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].status, "THEORY_REVISED");
    assert.equal(persisted.chapters.WORLD_MODELS.entries[0].evidenceValidated, true);
    assert.equal(
      persisted.chapters.WORLD_MODELS.entries[0].evidenceProvenance.source,
      "CausalInterventionVerifier"
    );
    assert.equal(
      persisted.chapters.WORLD_MODELS.entries[0].claimId,
      "causal-revision:" + TREATMENT + " -> " + OUTCOME + " | " + CONFOUNDER
    );
    assert.equal(events.some(event => event?.type === "THEORY_REVISED"), true);
    assert.equal(events.some(event => event?.type === "WARN"), true);
    const repeated = await manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Same validated receipt must not replay.",
      validationRecord
    );
    assert.equal(repeated, false);
    assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 1);
    assert.equal(manager.data.totalRevisions, 1);
  } finally {
    VFS.write = originalWrite;
    VFS.commitPathsToIndexedDB = originalCommit;
    unsubscribe();
  }
});


test("real three-branch CAUSAL_LOGIC exploration remains read-only and unverified", async () => {
  await withScratchpadStub(async () => {
    const fixture = createFixture({
      similarity: [0.2, 0.2],
      premise: "",
      treatmentEdges: [
        { target: CONFOUNDER, relation: "associated_with" },
        { target: OUTCOME, relation: "causes" }
      ],
      confounderEdges: []
    });
    const before = snapshotEdges(fixture.nodes);
    const originalAnalyze = fixture.engine.abductiveDisentangle.bind(fixture.engine);
    let analysisCalls = 0;
    fixture.engine.abductiveDisentangle = async (...args) => {
      analysisCalls += 1;
      return originalAnalyze(...args);
    };

    const chain = Object.create(FocusedThoughtChainEngine.prototype);
    chain.agent = { abductiveEngine: fixture.engine };
    chain.detectDataType = () => ({ CAUSAL_LOGIC: 1 });
    chain.probabilisticSelectMethod = () => "CAUSAL_LOGIC";

    const branches = await chain.exploreThoughtBranches({
      concept: TREATMENT,
      premise: TREATMENT + " causes " + OUTCOME,
      node: { oNames: [OUTCOME] },
      entailment: 0.99
    }, null);

    assert.equal(branches.method, "CAUSAL_LOGIC");
    assert.equal(analysisCalls, 3);
    assert.equal(branches.alternatives.length, 2);
    assert.equal(branches.winningBranch.meta.evidenceStatus, "UNVERIFIED");
    assert.equal(branches.winningBranch.meta.interventionPerformed, false);
    assert.equal(branches.winningBranch.meta.theoryRevised, false);
    assert.doesNotMatch(branches.winningBranch.resultText, /confirmed invariant|theory revised/i);
    assert.deepEqual(snapshotEdges(fixture.nodes), before);
    assert.equal(fixture.memoirCalls.length, 0);
  });
});


test("abduction returns unresolved, not accepted causal, when the graph is unavailable", async () => {
  const engine = new AbductiveEngine({ graph: null });
  const result = await engine.abductiveDisentangle(TREATMENT, OUTCOME, CONFOUNDER);

  assert.equal(result.verdict, "UNRESOLVED");
  assert.equal(result.abducedConfounder, null);
  assert.equal(result.evidenceStatus, "UNVERIFIED");
  assert.equal(result.theoryRevised, false);
  assert.equal(result.interventionPerformed, false);
  assert.equal(result.graphMutated, false);
  assert.deepEqual(result.structuralSupport, {
    candidateToTreatment: false,
    candidateToOutcome: false,
    commonParentFork: false
  });
  assert.match(result.explanation, /graph is unavailable/i);
  assert.match(result.explanation, /does not establish direct causality/i);
});


test("World Models writer reserves a causal validation receipt against concurrent replay", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: true });
  let verifierCalls = 0;
  let saveCalls = 0;
  manager.agent.causalInterventionVerifier.isValidatedIntervention = async (record, scope) => {
    verifierCalls += 1;
    await new Promise(resolve => setTimeout(resolve, 20));
    return record === validationRecord &&
      scope?.treatment === TREATMENT &&
      scope?.outcome === OUTCOME &&
      scope?.confounder === CONFOUNDER;
  };
  manager.saveMemoir = async () => {
    saveCalls += 1;
    await new Promise(resolve => setTimeout(resolve, 10));
    return true;
  };

  const outcomes = await Promise.all([
    manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "First concurrent revision attempt.",
      validationRecord
    ),
    manager.recordScientificRevision(
      TREATMENT,
      OUTCOME,
      CONFOUNDER,
      "Concurrent receipt replay attempt.",
      validationRecord
    )
  ]);

  assert.equal(outcomes.filter(Boolean).length, 1);
  assert.equal(outcomes.filter(value => value === false).length, 1);
  assert.equal(verifierCalls, 1);
  assert.equal(saveCalls, 1);
  assert.equal(manager.data.chapters.WORLD_MODELS.entries.length, 1);
  assert.equal(manager.data.chapters.WORLD_MODELS.revisionCount, 1);
  assert.equal(manager.data.totalRevisions, 1);
  assert.equal(manager._usedCausalInterventionRecords.has(validationRecord), true);
  assert.equal(manager._inFlightCausalInterventionRecords.has(validationRecord), false);
});

test("World Models writer releases the in-flight reservation after verifier rejection", async () => {
  const { manager, validationRecord } = createMemoirFixture({ authorized: false });
  let authorized = false;
  manager.agent.causalInterventionVerifier.isValidatedIntervention = async () => authorized;
  let saveCalls = 0;
  manager.saveMemoir = async () => {
    saveCalls += 1;
    return true;
  };

  const rejected = await manager.recordScientificRevision(
    TREATMENT,
    OUTCOME,
    CONFOUNDER,
    "Initially unvalidated revision.",
    validationRecord
  );
  assert.equal(rejected, false);
  assert.equal(manager._inFlightCausalInterventionRecords.has(validationRecord), false);
  assert.equal(manager._usedCausalInterventionRecords.has(validationRecord), false);
  assert.equal(saveCalls, 0);

  authorized = true;
  const retried = await manager.recordScientificRevision(
    TREATMENT,
    OUTCOME,
    CONFOUNDER,
    "Retry after independent validation becomes available.",
    validationRecord
  );
  assert.equal(retried, true);
  assert.equal(manager._inFlightCausalInterventionRecords.has(validationRecord), false);
  assert.equal(manager._usedCausalInterventionRecords.has(validationRecord), true);
  assert.equal(saveCalls, 1);
});
