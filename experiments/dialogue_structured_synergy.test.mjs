import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// Unref background handles started by singleton imports so Node's test runner exits cleanly.
const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};
const OrigMessageChannel = globalThis.MessageChannel;
if (typeof OrigMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OrigMessageChannel {
    constructor() {
      super();
      if (typeof this.port1?.unref === "function") this.port1.unref();
      if (typeof this.port2?.unref === "function") this.port2.unref();
    }
  };
}

const [
  { DialogueManager },
  { KnowledgeManager },
  { CompositionalQAEngine },
  { BitwiseGrammarClassifier },
  { GraphManager },
  { ReasoningEngine },
  { AgentCore },
  { Sys }
] = await Promise.all([
  import("../src/cognition/DialogueManager.js"),
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/memory/GraphManager.js"),
  import("../src/engine/ReasoningEngine.js"),
  import("../src/agent/AgentCore.js"),
  import("../src/core/utils.js")
]);

function createHarness() {
  const classifier = new BitwiseGrammarClassifier();
  const graph = new GraphManager({ grammar: { analyze: () => ({ structure: {} }) } });
  const agent = {
    graph,
    grammarClassifier: classifier,
    workingMemory: { nodes: new Map(), buffer: [] }
  };
  agent.qaEngine = new CompositionalQAEngine(agent, undefined, classifier);
  agent.dialogue = new DialogueManager(agent);
  agent.knowledge = new KnowledgeManager(agent);
  return { agent, graph, dialogue: agent.dialogue, knowledge: agent.knowledge };
}

test("DialogueManager preserves long-clause pronoun continuations and guards pleonastic 'it'", () => {
  const { dialogue } = createHarness();
  try {
    const t1 = "The zephyrite gauge measures pressure in kilopascals.";
    dialogue.recordTurn("USER", t1);
    assert.equal(dialogue.slots.get("topic")?.toLowerCase(), "zephyrite gauge");

    const t2 = "It also records temperature in degrees Celsius.";
    assert.equal(dialogue.isContinuation(t2), true, "long pronoun assertion (>40 chars) must continue active subject");
    dialogue.recordTurn("USER", t2);
    assert.equal(
      dialogue.getComprehensiveGoal(t2).toLowerCase(),
      "zephyrite gauge also records temperature in degrees celsius."
    );

    const t3 = "It does not measure voltage in volts.";
    assert.equal(dialogue.isContinuation(t3), true);
    dialogue.recordTurn("USER", t3);
    assert.equal(
      dialogue.getComprehensiveGoal(t3).toLowerCase(),
      "zephyrite gauge does not measure voltage in volts."
    );

    const t4 = "Correction: it measures current in amperes.";
    assert.equal(dialogue.isContinuation(t4), true);
    dialogue.recordTurn("USER", t4);
    assert.equal(
      dialogue.getComprehensiveGoal(t4).toLowerCase(),
      "correction: zephyrite gauge measures current in amperes."
    );

    const t5 = "Where does it measure current?";
    dialogue.recordTurn("USER", t5);
    assert.equal(
      dialogue.getComprehensiveGoal(t5).toLowerCase(),
      "where does zephyrite gauge measure current?"
    );

    const t6 = "Does it measure current?";
    dialogue.recordTurn("USER", t6);
    assert.equal(
      dialogue.getComprehensiveGoal(t6).toLowerCase(),
      "does zephyrite gauge measure current?"
    );

    const pleonastic = "It is clear that thermodynamics governs heat dissipation across open systems.";
    assert.equal(dialogue.isContinuation(pleonastic), false, "pleonastic 'it is clear that' starts a fresh topic");
    dialogue.recordTurn("USER", pleonastic);
    assert.ok(dialogue.getComprehensiveGoal(pleonastic).startsWith("It is clear that"));

    const freshDecl = "The basalt beacon emits cyan pulses.";
    assert.equal(dialogue.isContinuation(freshDecl), false, "different explicit subject starts fresh context");
    dialogue.recordTurn("USER", freshDecl);
    assert.equal(dialogue.slots.get("topic")?.toLowerCase(), "basalt beacon");
  } finally {
    dialogue.destroy();
  }
});

test("DialogueManager retains possessive antecedent without topic hijacking", () => {
  const grammarEngine = {
    analyze(text) {
      if (/^what is /i.test(text)) {
        return { structure: { object: text.replace(/^what is |\?$/gi, ""), action: "is" } };
      }
      if (/costs/i.test(text)) {
        return { structure: { object: "costs", action: "concerns" } };
      }
      return { structure: {} };
    }
  };
  const dialogue = new DialogueManager({ grammarEngine });
  try {
    dialogue.recordTurn("USER", "What is quantum flux?");
    assert.equal(dialogue.isContinuation("What about its costs?"), true);
    dialogue.recordTurn("USER", "What about its costs?");
    const resolved = dialogue.getComprehensiveGoal("What about its costs?");
    assert.equal(resolved, "What about quantum flux's costs?");
  } finally {
    dialogue.destroy();
  }
});

test("KnowledgeManager supports cross-turn resolved assertions, SUBJECT recall, and grounded verification", () => {
  const { dialogue, knowledge } = createHarness();
  try {
    const turn1 = "The zephyrite gauge measures pressure in kilopascals.";
    dialogue.recordTurn("USER", turn1);
    const fact1 = knowledge.ingestStructuredAssertion(dialogue.getComprehensiveGoal(turn1), 0.8);
    assert.equal(fact1?.subject, "zephyrite gauge");
    dialogue.setActiveSubject(fact1.subject);

    const turn2 = "It also records temperature in degrees Celsius.";
    dialogue.recordTurn("USER", turn2);
    const fact2 = knowledge.ingestStructuredAssertion(dialogue.getComprehensiveGoal(turn2), 0.8);
    assert.equal(fact2?.subject, "zephyrite gauge");
    assert.equal(fact2?.verb, "records");
    assert.equal(fact2?.object, "temperature");
    assert.equal(fact2?.locator, "degrees celsius");

    const turn3 = "It does not measure salinity in psu.";
    dialogue.recordTurn("USER", turn3);
    const fact3 = knowledge.ingestStructuredAssertion(dialogue.getComprehensiveGoal(turn3), 0.8);
    assert.equal(fact3?.polarity, "negative");
    assert.equal(fact3?.object, "salinity");

    const subjAns = knowledge.answerQuestionFromMemory("What records temperature?");
    assert.equal(subjAns?.source, "structured-memory-subject");
    assert.match(subjAns?.text || "", /Zephyrite gauge records temperature in degrees celsius\./);

    const verifyYes = knowledge.answerQuestionFromMemory("Does zephyrite gauge measure pressure?");
    assert.equal(verifyYes?.confirmed, true);
    assert.match(verifyYes?.text || "", /Yes .* Zephyrite gauge measures pressure in kilopascals\./);

    const verifyWrongUnit = knowledge.answerQuestionFromMemory("Does zephyrite gauge measure pressure in pascals?");
    assert.equal(verifyWrongUnit?.confirmed, false);
    assert.match(verifyWrongUnit?.text || "", /No .* kilopascals \(not pascals\)/);

    const verifyNo = knowledge.answerQuestionFromMemory("Does zephyrite gauge measure salinity?");
    assert.equal(verifyNo?.confirmed, false);
    assert.equal(verifyNo?.polarity, "negative");
    assert.match(verifyNo?.text || "", /No — stored denial: Zephyrite gauge does not measure salinity in psu\./);

    const philControl = knowledge.answerQuestionFromMemory("Is consciousness emergent?");
    assert.equal(philControl, null, "unstored philosophical queries must remain null for general reasoning");
  } finally {
    dialogue.destroy();
  }
});

test("ReasoningEngine deictic dispatch handles 'do it' and 'fix it' without TypeError", async () => {
  const reasoning = Object.create(ReasoningEngine.prototype);
  reasoning.ntm = { write: () => {} };
  reasoning.handleConversation = async () => null;
  reasoning.activeInference = { observe: () => ({}) };
  reasoning.theoryOfMindEngine = null;
  reasoning.htnEngine = { isComplexGoal: () => false };
  reasoning.metacognitiveEngine = null;
  reasoning.logicEngine = {
    detectFallacy: () => null,
    parsePremise: () => null,
    deduce: () => null
  };
  reasoning.consistency = {
    verifyConsistency: async () => ({ consistent: true })
  };
  reasoning._handleNaturalLanguageQuery = async () => null;
  reasoning.contextManager = {
    _local: async (prompt) => ({ text: `Executed: ${prompt}`, src: "TEST" })
  };
  reasoning.agent = {
    graph: null,
    workingMemory: { buffer: [] },
    metaprocess: {
      goalManager: {
        getCurrentGoal: () => ({ desc: "calibrate resonance manifold" })
      }
    },
    compassion: null
  };

  const resDo = await reasoning._processInternal("do it");
  assert.equal(resDo?.text, "Executed: calibrate resonance manifold");

  const resFix = await reasoning._processInternal("fix it");
  assert.equal(resFix?.text, "Executed: Resolve issues and fix: calibrate resonance manifold");
});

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
      return { text: "Anemometer coherently synthesizes systemic working memory unrelated to the user's assertion." };
    }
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

test("AgentCore acknowledges a stored positive assertion from the exact structured proposition", async () => {
  const harness = createHarness();
  const agent = prepareAgentCoreHarness(harness);
  try {
    const input = "The zephyrite gauge measures pressure in kilopascals.";
    const reply = await agent._processUserTurn(input);

    assert.equal(reply, "Stored assertion: Zephyrite gauge measures pressure in kilopascals.");
    assert.deepEqual(agent.replies, [reply]);
    assert.equal(agent.reasoningCalls.length, 0,
      "a successfully stored structured assertion must not be replaced by free-form reasoning");
    assert.equal(agent.actionExecutions, 0,
      "a factual assertion must not dispatch actions extracted from an unrelated generated response");

    const recalled = harness.knowledge.answerQuestionFromMemory(
      "What does zephyrite gauge measure?"
    );
    assert.match(recalled?.text || "", /Zephyrite gauge measures pressure in kilopascals\./);
    assert.equal(recalled?.source, "structured-memory");
  } finally {
    harness.dialogue.destroy();
  }
});

test("AgentCore resolves a possessive continuation before acknowledging the stored fact", async () => {
  const harness = createHarness();
  const agent = prepareAgentCoreHarness(harness);
  try {
    const first = await agent._processUserTurn(
      "The zephyrite gauge measures pressure in kilopascals."
    );
    const second = await agent._processUserTurn(
      "It also records temperature in degrees Celsius."
    );

    assert.equal(first, "Stored assertion: Zephyrite gauge measures pressure in kilopascals.");
    assert.equal(second, "Stored assertion: Zephyrite gauge records temperature in degrees celsius.");
    assert.equal(agent.reasoningCalls.length, 0);
    const recalled = harness.knowledge.answerQuestionFromMemory(
      "What does zephyrite gauge record?"
    );
    assert.match(recalled?.text || "", /Zephyrite gauge records temperature in degrees celsius\./);
  } finally {
    harness.dialogue.destroy();
  }
});

test("AgentCore acknowledges a stored negative assertion as a denial, without polarity loss", async () => {
  const harness = createHarness();
  const agent = prepareAgentCoreHarness(harness);
  try {
    const reply = await agent._processUserTurn(
      "The zephyrite gauge does not transmit telemetry in bauds."
    );

    assert.equal(
      reply,
      "Stored denial: Zephyrite gauge does not transmit telemetry in bauds."
    );
    assert.deepEqual(agent.replies, [reply]);
    assert.equal(agent.reasoningCalls.length, 0);
    assert.equal(agent.actionExecutions, 0);

    const negative = harness.knowledge.answerQuestionFromMemory(
      "Does zephyrite gauge transmit telemetry?"
    );
    assert.equal(negative?.polarity, "negative");
    assert.match(negative?.text || "", /stored denial: Zephyrite gauge does not transmit telemetry in bauds/i);
  } finally {
    harness.dialogue.destroy();
  }
});

test("AgentCore does not claim storage when an unsupported past-tense assertion is rejected", async () => {
  const harness = createHarness();
  const agent = prepareAgentCoreHarness(harness);
  try {
    const reply = await agent._processUserTurn(
      "The zephyrite gauge measured pressure in kilopascals."
    );

    assert.match(reply, /unrelated to the user's assertion/);
    assert.equal(agent.reasoningCalls.length, 1,
      "unsupported structured constructions retain the existing general-reasoning fallback");
    assert.equal(agent.replies.length, 1);
    assert.doesNotMatch(agent.replies[0], /^Stored (?:assertion|denial):/i);
    assert.equal(
      harness.knowledge.answerQuestionFromMemory("What did zephyrite gauge measure?"),
      null,
      "rejected historical input must not create a present-tense structured fact",
    );
  } finally {
    harness.dialogue.destroy();
  }
});

test("AgentCore._processUserTurn routes resolvedInput to structured memory gates", async () => {
  const sourceUrl = new URL("../src/agent/AgentCore.js", import.meta.url);
  const source = await readFile(sourceUrl, "utf8");
  const start = source.indexOf("async _processUserTurn(");
  const end = source.indexOf("async executeActions(", start);
  const method = source.slice(start, end);

  assert.match(method, /retractStructuredAssertion\(resolvedInput\)/);
  assert.match(method, /correctStructuredAssertion\(resolvedInput/);
  assert.match(method, /ingestStructuredAssertion\?\.\(resolvedInput/);
  assert.match(method, /answerQuestionFromMemory\(resolvedInput\)/);
});
