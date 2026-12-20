import assert from "node:assert/strict";
import fs from "node:fs/promises";
import test from "node:test";
import { DialogueManager } from "../src/cognition/DialogueManager.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { STRUCTURED_QUALIFIER_TYPE } from "../src/cognition/StructuredQualifier.js";

const originalSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};

function createHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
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

function cleanup(harness) {
  harness.dialogue.destroy();
  harness.knowledge.destroy?.();
}

test("cached SUBJECT recall matches the full-scan answer and reuses one snapshot", () => {
  const h = createHarness();
  try {
    const stored = h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.equal(stored?.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);

    const indexedAnswer = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    const firstDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();

    assert.equal(indexedAnswer?.source, "structured-memory-subject");
    assert.equal(indexedAnswer?.subject, "obsidian anemometer");
    assert.equal(indexedAnswer?.measurementUnit, "knots");
    assert.equal(firstDiagnostics.available, true);
    assert.equal(firstDiagnostics.current, true);
    assert.equal(firstDiagnostics.buildCount, 1);
    assert.ok(firstDiagnostics.lastQueryCandidateCount > 0);
    assert.ok(firstDiagnostics.lastQueryCandidateCount < firstDiagnostics.graphNodeCount);

    // Disable the generation only for this direct oracle call. The exact same
    // production method then uses its retained full graph scan.
    const relationVersion = h.graph.relationVersion;
    h.graph.relationVersion = undefined;
    const fullScanAnswer = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    h.graph.relationVersion = relationVersion;

    assert.deepEqual(indexedAnswer, fullScanAnswer);

    const repeatedAnswer = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    const secondDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.deepEqual(repeatedAnswer, indexedAnswer);
    assert.equal(secondDiagnostics.buildCount, 1);
    assert.ok(secondDiagnostics.cacheHitCount >= 1);
    assert.equal(secondDiagnostics.current, true);
  } finally {
    cleanup(h);
  }
});

test("relation ingestion invalidates the cache and the next SUBJECT query rebuilds it", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const first = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    assert.equal(first?.subject, "obsidian anemometer");
    const firstDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(firstDiagnostics.buildCount, 1);

    const beforeMutationVersion = h.graph.relationVersion;
    const stored = h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in the engine room.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.ok(h.graph.relationVersion > beforeMutationVersion);
    assert.equal(h.knowledge.getReverseSubjectIndexDiagnostics().current, false);

    const second = h.knowledge.answerQuestionFromMemory(
      "Who detects airflow in the engine room?",
    );
    const secondDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();

    assert.equal(second?.source, "structured-memory-subject");
    assert.equal(second?.subject, "ventilation monitor");
    assert.equal(second?.physicalLocation, "engine room");
    assert.equal(secondDiagnostics.buildCount, 2);
    assert.equal(secondDiagnostics.indexedRelationVersion, h.graph.relationVersion);
    assert.equal(secondDiagnostics.current, true);

    const repeated = h.knowledge.answerQuestionFromMemory(
      "Who detects airflow in the engine room?",
    );
    const thirdDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.deepEqual(repeated, second);
    assert.equal(thirdDiagnostics.buildCount, 2);
    assert.ok(thirdDiagnostics.cacheHitCount >= 1);
  } finally {
    cleanup(h);
  }
});

test("GraphManager target-label mutation invalidates the cache and rebuilds target buckets", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const first = h.knowledge.answerQuestionFromMemory("Who measures airflow?");
    assert.equal(first?.subject, "obsidian anemometer");
    assert.equal(h.knowledge.getReverseSubjectIndexDiagnostics().buildCount, 1);

    const airflowNode = Array.from(h.graph.nodes.values()).find(node =>
      String(node?.lbl || "").toLowerCase().trim() === "airflow"
    );
    assert.ok(airflowNode, "structured assertion should create an airflow target node");
    const beforeRenameVersion = h.graph.relationVersion;
    assert.equal(h.graph.updateNodeLabel(airflowNode, "wind flow"), true);
    assert.ok(h.graph.relationVersion > beforeRenameVersion);
    assert.equal(h.knowledge.getReverseSubjectIndexDiagnostics().current, false);

    const oldObjectAnswer = h.knowledge.answerQuestionFromMemory("Who measures airflow?");
    const afterOldObject = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(oldObjectAnswer, null);
    assert.equal(afterOldObject.buildCount, 2);
    assert.equal(afterOldObject.current, true);

    const renamedObjectAnswer = h.knowledge.answerQuestionFromMemory("Who measures wind flow?");
    const afterNewObject = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(renamedObjectAnswer?.subject, "obsidian anemometer");
    assert.equal(afterNewObject.buildCount, 2);
    assert.ok(afterNewObject.cacheHitCount >= 1);
  } finally {
    cleanup(h);
  }
});

test("node deletion invalidates the cached source bucket before the next SUBJECT lookup", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const first = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    assert.equal(first?.subject, "obsidian anemometer");
    const beforeDelete = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(beforeDelete.buildCount, 1);

    const subjectNode = Array.from(h.graph.nodes.values()).find(node =>
      String(node?.lbl || "").toLowerCase().trim() === "obsidian anemometer"
    );
    assert.ok(subjectNode);
    assert.equal(h.graph.removeNode(subjectNode.id, true), true);
    assert.equal(h.knowledge.getReverseSubjectIndexDiagnostics().current, false);

    const afterDelete = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    const afterDiagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(afterDelete, null);
    assert.equal(afterDiagnostics.buildCount, 2);
    assert.equal(afterDiagnostics.current, true);
    assert.equal(afterDiagnostics.indexedRelationVersion, h.graph.relationVersion);
  } finally {
    cleanup(h);
  }
});

test("replacing the graph node Map invalidates the cached snapshot even if relationVersion is unchanged", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const initial = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    assert.equal(initial?.subject, "obsidian anemometer");
    const before = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(before.buildCount, 1);

    const relationVersion = h.graph.relationVersion;
    h.graph.nodes = new Map(h.graph.nodes);
    assert.equal(h.graph.relationVersion, relationVersion);

    const afterMapReplacement = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    const after = h.knowledge.getReverseSubjectIndexDiagnostics();

    assert.deepEqual(afterMapReplacement, initial);
    assert.equal(after.buildCount, 2);
    assert.equal(after.current, true);
  } finally {
    cleanup(h);
  }
});

test("an empty persistence restore invalidates the old source snapshot", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    const first = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    assert.equal(first?.subject, "obsidian anemometer");
    const before = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(before.buildCount, 1);

    // Mirror PersistenceManager's bulk restore boundary for a valid empty graph.
    h.graph.nodes.clear();
    h.graph.invalidateRelationSnapshots();
    assert.equal(h.knowledge.getReverseSubjectIndexDiagnostics().current, false);

    const afterRestore = h.knowledge.answerQuestionFromMemory("Who measures airflow in knots?");
    const after = h.knowledge.getReverseSubjectIndexDiagnostics();
    assert.equal(afterRestore, null);
    assert.equal(after.buildCount, 2);
    assert.equal(after.current, true);
    assert.equal(after.indexedRelationVersion, h.graph.relationVersion);
    assert.equal(after.graphNodeCount, 0);
  } finally {
    cleanup(h);
  }
});

test("PersistenceManager invalidates relation snapshots immediately after clearing the graph", async () => {
  const source = await fs.readFile(
    new URL("../src/agent/PersistenceManager.js", import.meta.url),
    "utf8",
  );
  assert.match(source, /a\.graph\.nodes\.clear\(\);\s*a\.graph\.invalidateRelationSnapshots\?\.\(\);/);
});

test("negative-only and positive/negative-conflict SUBJECT answers match the full-scan oracle", () => {
  const negativeOnly = createHarness();
  try {
    const stored = negativeOnly.knowledge.ingestStructuredAssertion(
      "The zephyrite sensor does not measure humidity.",
      0.8,
    );
    assert.equal(stored?.stored, true);

    const indexed = negativeOnly.knowledge.answerQuestionFromMemory("Who measures humidity?");
    assert.equal(indexed?.source, "structured-memory-negative");
    assert.equal(indexed?.polarity, "negative");
    assert.equal(indexed?.negationStyle, "do");
    assert.match(indexed?.text || "", /zephyrite sensor does not measure humidity/i);

    const relationVersion = negativeOnly.graph.relationVersion;
    negativeOnly.graph.relationVersion = undefined;
    const fullScan = negativeOnly.knowledge.answerQuestionFromMemory("Who measures humidity?");
    negativeOnly.graph.relationVersion = relationVersion;
    assert.deepEqual(indexed, fullScan);
  } finally {
    cleanup(negativeOnly);
  }

  const conflict = createHarness();
  try {
    assert.equal(conflict.knowledge.ingestStructuredAssertion(
      "The zephyrite sensor measures humidity.",
      0.8,
    )?.stored, true);
    assert.equal(conflict.knowledge.ingestStructuredAssertion(
      "The zephyrite sensor does not measure humidity.",
      0.8,
    )?.stored, true);

    const indexedConflict = conflict.knowledge.answerQuestionFromMemory("Who measures humidity?");
    assert.equal(indexedConflict?.source, "structured-memory-polarity-conflict");
    assert.equal(indexedConflict?.conflict, true);

    const relationVersion = conflict.graph.relationVersion;
    conflict.graph.relationVersion = undefined;
    const fullScanConflict = conflict.knowledge.answerQuestionFromMemory("Who measures humidity?");
    conflict.graph.relationVersion = relationVersion;
    assert.deepEqual(indexedConflict, fullScanConflict);
  } finally {
    cleanup(conflict);
  }
});

test("graphs without a trustworthy relationVersion safely retain full-scan SUBJECT recall", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.graph.relationVersion = undefined;

    const result = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    const diagnostics = h.knowledge.getReverseSubjectIndexDiagnostics();

    assert.equal(result?.source, "structured-memory-subject");
    assert.equal(result?.subject, "obsidian anemometer");
    assert.equal(diagnostics.available, false);
    assert.equal(diagnostics.buildCount, 0);
    assert.equal(diagnostics.relationVersion, null);
  } finally {
    cleanup(h);
  }
});
