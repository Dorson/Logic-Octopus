import assert from "node:assert/strict";
import test from "node:test";
import { DialogueManager } from "../src/cognition/DialogueManager.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { STRUCTURED_QUALIFIER_TYPE } from "../src/cognition/StructuredQualifier.js";
import { buildReverseTypedRelationIndex } from "../src/memory/ReverseTypedRelationIndex.js";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};

function createKnowledgeHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager();
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] },
  };
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new DialogueManager(agent);
  agent.knowledge = new KnowledgeManager(agent);
  return { agent, graph, dialogue: agent.dialogue, knowledge: agent.knowledge };
}

function answerUsingFullScan(knowledge, prompt) {
  const indexedLookup = knowledge._getReverseSubjectCandidateIds;
  try {
    knowledge._getReverseSubjectCandidateIds = () => null;
    return knowledge.answerQuestionFromMemory(prompt);
  } finally {
    knowledge._getReverseSubjectCandidateIds = indexedLookup;
  }
}

test("production subject recall matches the full-scan oracle for typed units and physical locations", () => {
  const h = createKnowledgeHarness();
  try {
    const unitFact = h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const locationFact = h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in the engine room.",
      0.8,
    );
    assert.equal(unitFact?.stored, true);
    assert.equal(unitFact?.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);
    assert.equal(locationFact?.stored, true);
    assert.equal(locationFact?.locatorType, STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION);

    const prompts = [
      "Who measures airflow in knots?",
      "Who detects airflow in the engine room?",
      "Who measures airflow in meters per second?",
    ];

    for (const prompt of prompts) {
      const indexed = h.knowledge.answerQuestionFromMemory(prompt);
      const fullScan = answerUsingFullScan(h.knowledge, prompt);
      assert.deepEqual(indexed, fullScan, prompt);
    }

    assert.equal(h.knowledge._reverseSubjectIndexMetrics.lastMode, "reverse-index");
    assert.ok(
      h.knowledge._reverseSubjectIndexMetrics.lastCandidateSubjectCount < h.graph.nodes.size,
      "the cached index should narrow the source-subject candidates",
    );
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("production reverse subject cache is reused until relationVersion changes", () => {
  const h = createKnowledgeHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge.ingestStructuredAssertion(
      "The zephyrite gauge measures humidity in kilopascals.",
      0.8,
    );

    const first = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    assert.equal(first?.subject, "obsidian anemometer");
    const afterFirst = { ...h.knowledge._reverseSubjectIndexMetrics };
    assert.equal(afterFirst.rebuildCount, 1);
    assert.equal(afterFirst.lastMode, "reverse-index");

    // General graph version changes do not affect the relation-only snapshot.
    const relationVersion = h.graph.relationVersion;
    h.graph.version++;
    assert.equal(h.graph.relationVersion, relationVersion);

    const second = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    assert.deepEqual(second, first);
    assert.equal(h.knowledge._reverseSubjectIndexMetrics.rebuildCount, 1);
    assert.ok(h.knowledge._reverseSubjectIndexMetrics.cacheHitCount >= 1);

    // Ingesting a new relation advances relationVersion; the next query rebuilds.
    h.knowledge.ingestStructuredAssertion(
      "The zephyrite gauge measures airflow in knots.",
      0.8,
    );
    const multi = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    const fullScan = answerUsingFullScan(h.knowledge, "Who measures airflow in knots?");
    assert.deepEqual(multi, fullScan);
    assert.equal(multi?.source, "structured-memory-subject-multi");
    assert.equal(h.knowledge._reverseSubjectIndexMetrics.rebuildCount, 2);
    assert.equal(h.knowledge._reverseSubjectIndexMetrics.lastMode, "reverse-index");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("production SUBJECT recall retains polarity-conflict behavior with the cached index", () => {
  const h = createKnowledgeHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer does not measure airflow in knots.",
      0.8,
    );

    const prompt = "Who measures airflow in knots?";
    const indexed = h.knowledge.answerQuestionFromMemory(prompt);
    const fullScan = answerUsingFullScan(h.knowledge, prompt);
    assert.deepEqual(indexed, fullScan);
    assert.equal(indexed?.conflict, true);
    assert.equal(indexed?.source, "structured-memory-polarity-conflict");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("production SUBJECT recall falls back to the full scan when the index build budget is exceeded", () => {
  const h = createKnowledgeHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge._buildReverseSubjectIndex = graph =>
      buildReverseTypedRelationIndex(graph, { maxScannedEdges: 0 });

    const prompt = "Who measures airflow in knots?";
    const indexedFallback = h.knowledge.answerQuestionFromMemory(prompt);
    const fullScan = answerUsingFullScan(h.knowledge, prompt);

    assert.deepEqual(indexedFallback, fullScan);
    assert.equal(h.knowledge._reverseSubjectIndexMetrics.lastMode, "full-scan-scanned-edge-budget-exceeded");
    assert.equal(h.knowledge._reverseSubjectIndexMetrics.fallbackCount, 1);
    assert.equal(h.graph._reverseTypedRelationIndexCache?.available, false);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("clearing the main graph releases the cached reverse index and forces a later rebuild", () => {
  const h = createKnowledgeHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    assert.equal(h.graph._reverseTypedRelationIndexCache?.available, true);

    assert.equal(h.graph.clearNodes(), true);
    assert.equal(h.graph._reverseTypedRelationIndexCache, null);
    assert.equal(h.graph.nodes.size, 0);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});
