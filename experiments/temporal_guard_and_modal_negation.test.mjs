import test from "node:test";
import assert from "node:assert/strict";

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
  { Sys }
] = await Promise.all([
  import("../src/cognition/DialogueManager.js"),
  import("../src/agent/KnowledgeManager.js"),
  import("../src/cognition/CompositionalQAEngine.js"),
  import("../src/cognition/BitwiseGrammarClassifier.js"),
  import("../src/memory/GraphManager.js"),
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

test("KnowledgeManager rejects affirmative past-tense and historical assertions from timeless structured memory", () => {
  const { knowledge, dialogue, graph } = createHarness();
  try {
    const historicalInputs = [
      "The zephyrite gauge measured pressure in kilopascals.",
      "The zephyrite valve was connected to the pump.",
      "Previously, the zephyrite sensor recorded temperature in degrees Celsius.",
      "Yesterday, the basalt relay transmitted signals in megahertz.",
      "The obsidian beacon used to emit cyan pulses.",
      "The quartz conduit broke the seal.",
      "The cobalt probe went offline two hours ago."
    ];
    for (const stmt of historicalInputs) {
      dialogue.recordTurn("USER", stmt);
      const res = knowledge.ingestStructuredAssertion(stmt, 0.8);
      assert.equal(res, null, `Historical assertion should be rejected: ${stmt}`);
    }
    assert.equal(dialogue.history.length, historicalInputs.length, "Dialogue history must retain all historical turns");
    assert.equal(graph.nodes.get(Sys.hash("zephyrite gauge")), undefined);
    assert.equal(graph.nodes.get(Sys.hash("zephyrite valve")), undefined);
  } finally {
    dialogue.destroy();
  }
});

test("KnowledgeManager preserves null rejection contract for past-tense denials and unsupported modal contractions", () => {
  const { knowledge, dialogue } = createHarness();
  try {
    const rejectedDenials = [
      "The zephyrite sensor did not measure pressure in kilopascals.",
      "The zephyrite sensor didn't record temperature.",
      "The zephyrite valve was not connected to the pump.",
      "The zephyrite valves weren't calibrated properly.",
      "The zephyrite relay never transmitted signals.",
      "The zephyrite sensor couldn't measure voltage.",
      "The zephyrite sensor won't emit signals."
    ];
    for (const stmt of rejectedDenials) {
      assert.equal(knowledge.ingestStructuredAssertion(stmt, 0.8), null, `Must reject: ${stmt}`);
    }

    // Present-tense copular denial and -ed base verbs must still work without false positives.
    const validPresent = knowledge.ingestStructuredAssertion("The zephyrite valve is not connected to the pump.", 0.8);
    assert.equal(validPresent?.polarity, "negative");
    assert.equal(validPresent?.negationStyle, "copula");

    const validBaseEdVerb = knowledge.ingestStructuredAssertion("The zephyrite sensor does not exceed safety limits.", 0.8);
    assert.equal(validBaseEdVerb?.polarity, "negative");
    assert.equal(validBaseEdVerb?.verb, "exceeds");
  } finally {
    dialogue.destroy();
  }
});

test("Historical corrections and retractions cannot bypass the temporal guard", () => {
  const { knowledge, dialogue } = createHarness();
  try {
    const present = knowledge.ingestStructuredAssertion("The zephyrite gauge measures pressure in kilopascals.", 0.8);
    assert.equal(present?.stored, true);

    const bypassInputs = [
      "Correction: The zephyrite gauge measured voltage in volts.",
      "To clarify, the zephyrite gauge previously measured current in amperes.",
      "Retract: The zephyrite gauge measured pressure in kilopascals.",
      "Withdraw: The zephyrite gauge did not measure pressure in kilopascals."
    ];
    for (const cmd of bypassInputs) {
      assert.equal(knowledge.correctStructuredAssertion(cmd, 0.8), null, `Correction must reject historical text: ${cmd}`);
      assert.equal(knowledge.retractStructuredAssertion(cmd), null, `Retraction must reject historical text: ${cmd}`);
    }

    const recalled = knowledge.answerQuestionFromMemory("What does zephyrite gauge measure?");
    assert.match(recalled?.text || "", /Zephyrite gauge measures pressure in kilopascals\./);
    assert.equal(knowledge.answerQuestionFromMemory("What did zephyrite gauge measure?"), null);
    assert.equal(knowledge.answerQuestionFromMemory("Did zephyrite gauge measure pressure?"), null);
  } finally {
    dialogue.destroy();
  }
});

test("Present-tense cannot and can't assertions store, verify, resolve anaphora, and support correction/retraction", () => {
  const { knowledge, dialogue } = createHarness();
  try {
    const turn1 = "The zephyrite sensor cannot measure pressure in kilopascals.";
    dialogue.recordTurn("USER", turn1);
    const fact1 = knowledge.ingestStructuredAssertion(dialogue.getComprehensiveGoal(turn1), 0.8);
    assert.equal(fact1?.stored, true);
    assert.equal(fact1?.polarity, "negative");
    assert.equal(fact1?.negationStyle, "modal");
    assert.equal(fact1?.verb, "measures");
    assert.equal(fact1?.object, "pressure");
    assert.equal(fact1?.locator, "kilopascals");

    const turn2 = "It can't record salinity in psu.";
    assert.equal(dialogue.isContinuation(turn2), true);
    dialogue.recordTurn("USER", turn2);
    const resolved2 = dialogue.getComprehensiveGoal(turn2);
    assert.match(resolved2, /zephyrite sensor can't record salinity in psu\./i);
    const fact2 = knowledge.ingestStructuredAssertion(resolved2, 0.8);
    assert.equal(fact2?.stored, true);
    assert.equal(fact2?.polarity, "negative");
    assert.equal(fact2?.negationStyle, "modal");
    assert.equal(fact2?.verb, "records");

    const whAns = knowledge.answerQuestionFromMemory("What does zephyrite sensor measure?");
    assert.equal(whAns?.source, "structured-memory-negative");
    assert.match(whAns?.text || "", /Zephyrite sensor cannot measure pressure in kilopascals\./);

    const canVerify = knowledge.answerQuestionFromMemory("Can zephyrite sensor measure pressure?");
    assert.equal(canVerify?.confirmed, false);
    assert.equal(canVerify?.polarity, "negative");
    assert.match(canVerify?.text || "", /No — stored denial: Zephyrite sensor cannot measure pressure in kilopascals\./);

    const doesVerify = knowledge.answerQuestionFromMemory("Does zephyrite sensor record salinity?");
    assert.equal(doesVerify?.confirmed, false);
    assert.match(doesVerify?.text || "", /cannot record salinity in psu\./);

    // Copular modal: "cannot be connected"
    const modalCopula = knowledge.ingestStructuredAssertion("The zephyrite pipe cannot be connected to the manifold.", 0.8);
    assert.equal(modalCopula?.stored, true);
    assert.equal(modalCopula?.negationStyle, "modal_copula");
    const canBeVerify = knowledge.answerQuestionFromMemory("Can zephyrite pipe be connected to the manifold?");
    assert.equal(canBeVerify?.confirmed, false);
    assert.match(canBeVerify?.text || "", /cannot be connected to manifold\./);

    // Correction from modal negative to positive
    const corrected = knowledge.correctStructuredAssertion("Correction: it measures pressure in kilopascals.".replace(/\bit\b/i, "the zephyrite sensor"), 0.8);
    assert.equal(corrected?.stored, true);
    assert.equal(corrected?.polarity, "positive");
    const afterCorrection = knowledge.answerQuestionFromMemory("Does zephyrite sensor measure pressure?");
    assert.equal(afterCorrection?.confirmed, true);
    assert.match(afterCorrection?.text || "", /Yes — stored memory says: Zephyrite sensor measures pressure in kilopascals\./);

    // Retraction of can't negative fact
    const retracted = knowledge.retractStructuredAssertion("Retract: The zephyrite sensor can't record salinity in psu.");
    assert.equal(retracted?.retracted, true);
    assert.equal(knowledge.answerQuestionFromMemory("What does zephyrite sensor record?"), null);
  } finally {
    dialogue.destroy();
  }
});
