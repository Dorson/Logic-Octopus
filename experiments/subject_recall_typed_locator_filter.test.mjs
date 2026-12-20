import assert from "node:assert/strict";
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

function createKnowledgeHarness() {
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

test("SUBJECT recall filters by a matching typed measurement unit without a ReferenceError", () => {
  const h = createKnowledgeHarness();
  try {
    const stored = h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.equal(stored?.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);

    const result = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in knots?",
    );
    assert.equal(result?.source, "structured-memory-subject");
    assert.equal(result?.subject, "obsidian anemometer");
    assert.equal(result?.measurementUnit, "knots");
    assert.match(result?.text || "", /obsidian anemometer/i);
    assert.match(result?.text || "", /knots/i);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("SUBJECT recall rejects a different measurement unit rather than returning an unrelated subject", () => {
  const h = createKnowledgeHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );

    const result = h.knowledge.answerQuestionFromMemory(
      "Who measures airflow in meters per second?",
    );
    assert.equal(result, null);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("SUBJECT recall filters by a matching typed physical location", () => {
  const h = createKnowledgeHarness();
  try {
    const stored = h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in the engine room.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.equal(stored?.locatorType, STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION);

    const result = h.knowledge.answerQuestionFromMemory(
      "Who detects airflow in the engine room?",
    );
    assert.equal(result?.source, "structured-memory-subject");
    assert.equal(result?.subject, "ventilation monitor");
    assert.equal(result?.physicalLocation, "engine room");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});
