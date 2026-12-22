import assert from "node:assert/strict";
import test from "node:test";
import { DialogueManager } from "../src/cognition/DialogueManager.js";
import { KnowledgeManager } from "../src/agent/KnowledgeManager.js";
import { CompositionalQAEngine } from "../src/cognition/CompositionalQAEngine.js";
import { BitwiseGrammarClassifier } from "../src/cognition/BitwiseGrammarClassifier.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { AgentCore } from "../src/agent/AgentCore.js";
import { classifyStructuredQualifier, STRUCTURED_QUALIFIER_TYPE } from "../src/cognition/StructuredQualifier.js";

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

function prepareAgentCoreHarness(harness) {
  const { agent } = harness;
  Object.setPrototypeOf(agent, AgentCore.prototype);
  agent.compassion = { updateUserModel: () => {} };
  agent.ingestedTurns = [];
  agent.replies = [];
  agent.reasoningCalls = [];
  agent.actionExecutions = 0;
  agent.ingest = (...args) => agent.ingestedTurns.push(args);
  agent.reasoning = {
    process: async (...args) => {
      agent.reasoningCalls.push(args);
      return { text: "A fallback answer unrelated to the user's question." };
    },
  };
  agent.reply = async message => {
    agent.replies.push(String(message));
  };
  agent.executeActions = async () => {
    agent.actionExecutions++;
    return [];
  };
  agent.userTaskLedger = { finishTurn: () => {} };
  return agent;
}


test("angular degree qualifiers are typed measurement units and never satisfy physical where queries", () => {
  const h = createHarness();
  try {
    for (const value of ["degree", "degrees"]) {
      assert.equal(
        classifyStructuredQualifier(value, "in").type,
        STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT,
        `Expected ${value} to be recognized as an angular measurement unit.`,
      );
    }

    const stored = h.knowledge.ingestStructuredAssertion(
      "The zephyrite compass measures direction in degrees.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.equal(stored?.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);

    const subject = Array.from(h.graph.nodes.values()).find(
      node => String(node.lbl || "").toLowerCase().trim() === "zephyrite compass"
    );
    assert.ok(subject, "the angular measurement subject should be stored");
    const edgeIndex = subject.oRels.findIndex(
      relation => relation === "measures_unit:direction"
    );
    assert.notEqual(edgeIndex, -1, "degrees must use the typed measurement-unit relation");
    const qualifierNode = h.graph.nodes.get(subject.oIds[edgeIndex]);
    assert.equal(
      String(qualifierNode?.lbl || "").toLowerCase(),
      "fact_locator:direction|degrees",
    );

    const unitRecall = h.knowledge.answerQuestionFromMemory(
      "What does zephyrite compass measure?",
    );
    assert.equal(unitRecall?.measurementUnit, "degrees");
    assert.match(unitRecall?.text || "", /degrees/i);

    const where = h.knowledge.answerQuestionFromMemory(
      "Where does zephyrite compass measure direction?",
    );
    assert.equal(where?.missingPhysicalLocation, true);
    assert.match(where?.text || "", /No physical location is recorded/i);
    assert.doesNotMatch(where?.text || "", /degrees/i);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("unit-only assertion remains recallable as a measurement but cannot answer a physical where question", () => {
  const h = createHarness();
  try {
    const stored = h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    assert.equal(stored?.stored, true);
    assert.equal(stored.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);

    const recall = h.knowledge.answerQuestionFromMemory(
      "What does obsidian anemometer measure?",
    );
    assert.equal(recall?.source, "structured-memory");
    assert.equal(recall?.measurementUnit, "knots");
    assert.match(recall?.text || "", /airflow/);
    assert.match(recall?.text || "", /knots/);

    const where = h.knowledge.answerQuestionFromMemory(
      "Where does obsidian anemometer measure airflow?",
    );
    assert.equal(where?.missingPhysicalLocation, true);
    assert.equal(where?.source, "structured-memory-missing-physical-location");
    assert.match(where?.text || "", /No physical location is recorded/i);
    assert.doesNotMatch(where?.text || "", /knots/i);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("explicit physical location answers where while the measurement unit remains a separate attribute", () => {
  const h = createHarness();
  try {
    const unit = h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in knots.",
      0.8,
    );
    const location = h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in the engine room.",
      0.8,
    );
    assert.equal(unit?.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);
    assert.equal(location?.locatorType, STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION);

    const where = h.knowledge.answerQuestionFromMemory(
      "Where does ventilation monitor detect airflow?",
    );
    assert.equal(where?.source, "structured-memory-physical-location");
    assert.equal(where?.locatorType, STRUCTURED_QUALIFIER_TYPE.PHYSICAL_LOCATION);
    assert.equal(where?.locator, "engine room");
    assert.match(where?.text || "", /in engine room/i);
    assert.doesNotMatch(where?.text || "", /knots/i);

    const what = h.knowledge.answerQuestionFromMemory(
      "What does ventilation monitor detect?",
    );
    assert.equal(what?.source, "structured-memory");
    assert.equal(what?.measurementUnit, "knots");
    assert.equal(what?.physicalLocation, "engine room");
    assert.match(what?.text || "", /measurement unit: knots/i);
    assert.match(what?.text || "", /physical location: engine room/i);

    const conflicts = h.knowledge.getStructuredConflictSummary();
    assert.equal(conflicts.locatorConflicts, 0,
      "a unit and a physical location are separate dimensions, not competing locators");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("two distinct measurement units remain a same-dimension locator conflict", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in meters per second.",
      0.8,
    );

    const conflicts = h.knowledge.getStructuredConflictSummary();
    assert.equal(conflicts.locatorConflicts, 1);
    const where = h.knowledge.answerQuestionFromMemory(
      "Where does obsidian anemometer measure airflow?",
    );
    assert.equal(where?.missingPhysicalLocation, true);
    assert.doesNotMatch(where?.text || "", /knots|meters per second/i);
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("unit corrections preserve location and typed retractions remove only the requested dimension", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in knots.",
      0.8,
    );
    h.knowledge.ingestStructuredAssertion(
      "The obsidian anemometer measures airflow in the engine room.",
      0.8,
    );

    const corrected = h.knowledge.correctStructuredAssertion(
      "Correction: The obsidian anemometer measures airflow in meters per second.",
      0.9,
    );
    assert.equal(corrected?.stored, true);
    assert.equal(corrected.locatorType, STRUCTURED_QUALIFIER_TYPE.MEASUREMENT_UNIT);

    const recallAfterCorrection = h.knowledge.answerQuestionFromMemory(
      "What does obsidian anemometer measure?",
    );
    assert.equal(recallAfterCorrection?.measurementUnit, "meters per second");
    assert.equal(recallAfterCorrection?.physicalLocation, "engine room");
    assert.doesNotMatch(recallAfterCorrection?.text || "", /knots/i);

    const retractedUnit = h.knowledge.retractStructuredAssertion(
      "Retract: The obsidian anemometer measures airflow in meters per second.",
    );
    assert.equal(retractedUnit?.retracted, true);

    const whereAfterUnitRetraction = h.knowledge.answerQuestionFromMemory(
      "Where does obsidian anemometer measure airflow?",
    );
    assert.equal(whereAfterUnitRetraction?.source, "structured-memory-physical-location");
    assert.equal(whereAfterUnitRetraction?.locator, "engine room");

    const recallAfterUnitRetraction = h.knowledge.answerQuestionFromMemory(
      "What does obsidian anemometer measure?",
    );
    assert.equal(recallAfterUnitRetraction?.measurementUnit, "");
    assert.equal(recallAfterUnitRetraction?.physicalLocation, "engine room");

    const retractedLocation = h.knowledge.retractStructuredAssertion(
      "Retract: The obsidian anemometer measures airflow in the engine room.",
    );
    assert.equal(retractedLocation?.retracted, true);
    assert.equal(
      h.knowledge.answerQuestionFromMemory("What does obsidian anemometer measure?"),
      null,
    );
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("actual AgentCore dialogue resolves 'it' but does not return a unit as the physical location", async () => {
  const h = createHarness();
  const agent = prepareAgentCoreHarness(h);
  try {
    const storedReply = await agent._processUserTurn(
      "The obsidian anemometer measures airflow in knots.",
    );
    assert.match(storedReply, /^Stored assertion:/);

    const subjectNodeBefore = Array.from(h.graph.nodes.values()).find(
      node => String(node.lbl || "").toLowerCase().trim() === "obsidian anemometer"
    );
    assert.ok(subjectNodeBefore);
    const structuredEdgesBefore = subjectNodeBefore.oRels
      .map((relation, index) => ({ relation, targetId: subjectNodeBefore.oIds[index] }))
      .filter(edge =>
        edge.relation === "measures" ||
        edge.relation.startsWith("measures_unit:") ||
        edge.relation.startsWith("measures_location:") ||
        edge.relation.startsWith("measures_in:")
      );

    const before = {
      structuredEdges: structuredEdgesBefore,
      goals: agent.metaprocess?.goalManager?.goals?.length ?? 0,
      actions: agent.actionExecutions,
    };
    const whereReply = await agent._processUserTurn("Where does it measure airflow?");
    const resolvedSubject = h.dialogue.slots.get("topic") || h.dialogue.slots.get("subject") || "";

    assert.match(String(resolvedSubject).toLowerCase(), /obsidian anemometer/);
    assert.match(whereReply || "", /No physical location is recorded/i);
    assert.doesNotMatch(whereReply || "", /knots/i);
    assert.equal(agent.reasoningCalls.length, 0,
      "a supported structured-memory abstention should return before free-form fallback");
    assert.equal(agent.actionExecutions, 0);

    const subjectNodeAfter = Array.from(h.graph.nodes.values()).find(
      node => String(node.lbl || "").toLowerCase().trim() === "obsidian anemometer"
    );
    assert.ok(subjectNodeAfter);
    const structuredEdgesAfter = subjectNodeAfter.oRels
      .map((relation, index) => ({ relation, targetId: subjectNodeAfter.oIds[index] }))
      .filter(edge =>
        edge.relation === "measures" ||
        edge.relation.startsWith("measures_unit:") ||
        edge.relation.startsWith("measures_location:") ||
        edge.relation.startsWith("measures_in:")
      );

    const after = {
      structuredEdges: structuredEdgesAfter,
      goals: agent.metaprocess?.goalManager?.goals?.length ?? 0,
      actions: agent.actionExecutions,
    };
    assert.deepEqual(after, before,
      "asking a where-question must not add structured facts, goals or actions");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});

test("typed physical-location qualifier survives a direct retraction while unit-only evidence does not answer where", () => {
  const h = createHarness();
  try {
    h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in knots.",
      0.8,
    );
    h.knowledge.ingestStructuredAssertion(
      "The ventilation monitor detects airflow in the engine room.",
      0.8,
    );
    const retracted = h.knowledge.retractStructuredAssertion(
      "Retract: The ventilation monitor detects airflow in the engine room.",
    );
    assert.equal(retracted?.retracted, true);

    const where = h.knowledge.answerQuestionFromMemory(
      "Where does ventilation monitor detect airflow?",
    );
    assert.equal(where?.missingPhysicalLocation, true);
    assert.doesNotMatch(where?.text || "", /engine room|knots/i);

    const what = h.knowledge.answerQuestionFromMemory(
      "What does ventilation monitor detect?",
    );
    assert.equal(what?.measurementUnit, "knots");
    assert.equal(what?.physicalLocation, "");
  } finally {
    h.dialogue.destroy();
    h.knowledge.destroy?.();
  }
});
