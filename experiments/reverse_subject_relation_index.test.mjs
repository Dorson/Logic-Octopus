import test from "node:test";
import assert from "node:assert/strict";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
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

const [
  { KnowledgeManager },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { GraphManager },
  { DialogueManager }
] = await Promise.all([
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/cognition/DialogueManager.js")
]);

const {
  ReadOnlyReverseSubjectIndex,
  answerWithFullScan
} = await import("./reverse_subject_relation_index.mjs");

function createHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({
    grammar: { analyze: () => ({ structure: {} }) }
  });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] }
  };
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new DialogueManager(agent);
  agent.knowledge = new KnowledgeManager(agent);
  return { agent, graph, knowledge: agent.knowledge, dialogue: agent.dialogue };
}

function addFact(knowledge, text) {
  const result = knowledge.ingestStructuredAssertion(text, 0.8);
  assert.equal(result?.stored, true, `Fixture fact was not stored: ${text}`);
  return result;
}

function assertParity(knowledge, index, questions) {
  for (const question of questions) {
    const expected = answerWithFullScan(knowledge, question);
    const actual = index.answerQuestion(knowledge, question);
    assert.deepEqual(actual.result, expected, `Indexed result drifted for: ${question}`);
  }
}

test("reverse index preserves exact positive, negative, locator and ambiguity results", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    addFact(knowledge, "The zephyrite gauge measures pressure in kilopascals.");
    addFact(knowledge, "The basalt sensor measures pressure in pascals.");
    addFact(knowledge, "The obsidian relay does not transmit signals in megahertz.");
    addFact(knowledge, "The amber meter records temperature in degrees Celsius.");

    const index = new ReadOnlyReverseSubjectIndex(graph);
    const questions = [
      "What measures pressure?",
      "What measures pressure in kilopascals?",
      "What measures pressure in bars?",
      "What transmits signals?",
      "What records temperature?",
      "What measures salinity?",
      "What is consciousness?"
    ];

    assertParity(knowledge, index, questions);

    const multi = index.answerQuestion(knowledge, "What measures pressure?");
    assert.equal(multi.strategy, "INDEXED_CANDIDATES");
    assert.equal(multi.result?.source, "structured-memory-subject-multi");
    assert.equal(multi.candidateCount, 2);
    assert.ok(multi.visitedNodes <= multi.candidateCount);
    assert.ok(multi.visitedNodes < graph.nodes.size);
  } finally {
    dialogue.destroy();
  }
});

test("reverse index preserves positive-negative conflict precedence and formatting", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    addFact(knowledge, "The zephyrite gauge measures pressure in kilopascals.");
    addFact(knowledge, "The zephyrite gauge does not measure pressure in kilopascals.");
    addFact(knowledge, "The basalt sensor measures pressure in pascals.");

    const index = new ReadOnlyReverseSubjectIndex(graph);
    const questions = [
      "What measures pressure?",
      "What measures pressure in kilopascals?",
      "What measures pressure in pascals?"
    ];
    assertParity(knowledge, index, questions);

    const conflict = index.answerQuestion(knowledge, "What measures pressure?");
    assert.equal(conflict.result?.conflict, true);
    assert.equal(conflict.result?.source, "structured-memory-polarity-conflict");
  } finally {
    dialogue.destroy();
  }
});

test("reverse index preserves graph insertion order for multi-subject results", () => {
  const first = createHarness();
  const second = createHarness();
  try {
    for (const h of [first, second]) {
      addFact(h.knowledge, "The zephyrite gauge measures pressure.");
      addFact(h.knowledge, "The basalt sensor measures pressure.");
      addFact(h.knowledge, "The amber meter measures pressure.");
    }
    const indexA = new ReadOnlyReverseSubjectIndex(first.graph);
    const indexB = new ReadOnlyReverseSubjectIndex(second.graph);

    const expectedA = answerWithFullScan(first.knowledge, "What measures pressure?");
    const expectedB = answerWithFullScan(second.knowledge, "What measures pressure?");
    assert.deepEqual(indexA.answerQuestion(first.knowledge, "What measures pressure?").result, expectedA);
    assert.deepEqual(indexB.answerQuestion(second.knowledge, "What measures pressure?").result, expectedB);
    assert.deepEqual(expectedA, expectedB);
  } finally {
    first.dialogue.destroy();
    second.dialogue.destroy();
  }
});

test("reverse index honors oNames fallback for a dangling target ID", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    const subject = "cobalt pressure probe";
    const subjectId = graph.add(subject, 0.8).id;
    const node = graph.nodes.get(subjectId);
    node.oIds = ["missing-target-node"];
    node.oNames = ["pressure"];
    node.oRels = ["measures"];

    const index = new ReadOnlyReverseSubjectIndex(graph);
    const question = "What measures pressure?";
    const expected = answerWithFullScan(knowledge, question);
    const actual = index.answerQuestion(knowledge, question);

    assert.deepEqual(actual.result, expected);
    assert.equal(actual.result?.subject, subject);
    assert.equal(actual.strategy, "INDEXED_CANDIDATES");
  } finally {
    dialogue.destroy();
  }
});

test("reverse index falls back to full scan after GraphManager-managed mutation", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    addFact(knowledge, "The zephyrite gauge measures pressure.");
    const index = new ReadOnlyReverseSubjectIndex(graph);
    const question = "What measures pressure?";

    const before = index.answerQuestion(knowledge, question);
    assert.equal(before.strategy, "INDEXED_CANDIDATES");
    assert.equal(before.result?.subject, "zephyrite gauge");

    const ambient = graph.add("unrelated mutation sentinel", 0.5);
    const target = graph.add("unrelated mutation target", 0.5);
    graph.addNeighbor(ambient, target.id, target.lbl, "causes");

    const stale = index.answerQuestion(knowledge, question);
    assert.equal(stale.strategy, "FULL_SCAN_FALLBACK");
    assert.equal(stale.reason, "GRAPH_VERSION_CHANGED");
    assert.deepEqual(stale.result, answerWithFullScan(knowledge, question));

    index.rebuild();
    const refreshed = index.answerQuestion(knowledge, question);
    assert.equal(refreshed.strategy, "INDEXED_CANDIDATES");
    assert.deepEqual(refreshed.result, answerWithFullScan(knowledge, question));
  } finally {
    dialogue.destroy();
  }
});

test("reverse index restores the original Map and does not mutate graph edges", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    addFact(knowledge, "The zephyrite gauge measures pressure in kilopascals.");
    const index = new ReadOnlyReverseSubjectIndex(graph);
    const originalMap = graph.nodes;
    const snapshot = Array.from(graph.nodes.values()).map(node => ({
      id: node.id,
      oIds: [...(node.oIds || [])],
      oNames: [...(node.oNames || [])],
      oRels: [...(node.oRels || [])]
    }));

    for (let i = 0; i < 3; i++) {
      index.answerQuestion(knowledge, "What measures pressure?");
      assert.equal(graph.nodes, originalMap);
    }

    const after = Array.from(graph.nodes.values()).map(node => ({
      id: node.id,
      oIds: [...(node.oIds || [])],
      oNames: [...(node.oNames || [])],
      oRels: [...(node.oRels || [])]
    }));
    assert.deepEqual(after, snapshot);
  } finally {
    dialogue.destroy();
  }
});

test("non-SUBJECT questions use the original full-scan path without altering results", () => {
  const { graph, knowledge, dialogue } = createHarness();
  try {
    addFact(knowledge, "The zephyrite gauge measures pressure in kilopascals.");
    const index = new ReadOnlyReverseSubjectIndex(graph);
    const question = "What does zephyrite gauge measure?";
    const expected = answerWithFullScan(knowledge, question);
    const actual = index.answerQuestion(knowledge, question);

    assert.deepEqual(actual.result, expected);
    assert.equal(actual.strategy, "FULL_SCAN_FALLBACK");
    assert.equal(actual.reason, "NOT_A_SUPPORTED_SUBJECT_QUERY");
  } finally {
    dialogue.destroy();
  }
});
