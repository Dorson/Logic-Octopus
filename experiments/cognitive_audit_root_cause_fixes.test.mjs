import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { bus } from "../src/bus.js";
import { VFS } from "../src/vfs.js";
import { SDR } from "../src/core/structs.js";
import { DriveEngine } from "../src/engine/DriveEngine.js";
import { BitwiseEpistemicDebate } from "../src/cognition/BitwiseEpistemicDebate.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";

test("NaturalLanguageSynthesizer does not inflate internal graph edges into verified empirical claims", async () => {
  const src = await fs.readFile("src/cognition/NaturalLanguageSynthesizer.js", "utf8");
  assert.doesNotMatch(
    src,
    /through verified empirical dynamics\./,
    "Synthesizer must not fabricate verified empirical dynamics for unverified graph edges."
  );
  assert.doesNotMatch(
    src,
    /\?\s*clouds\.contexts\[0\]\s*:\s*"verified empirical observations"/,
    "Synthesizer fallback context must not claim verified empirical observations."
  );

  const mockNode = {
    lbl: "polish",
    oNames: ["perfect"],
    oIds: ["n2"],
    oRels: ["relates_to"],
    flags: 0,
  };
  const mockGraph = {
    nodes: new Map([
      ["n1", mockNode],
      ["n2", { lbl: "perfect", oIds: ["n1"], iIds: [], flags: 0, fam: 128 }],
    ]),
  };
  const original = NaturalLanguageSynthesizer.getGraphNode;
  try {
    const out = NaturalLanguageSynthesizer.synthesizeGroundedAssertion?.("polish", mockGraph)
      ?? NaturalLanguageSynthesizer.generateContextualAssertion?.("polish", mockGraph)
      ?? null;
    if (typeof out === "string") {
      assert.doesNotMatch(out, /verified empirical/i);
    }
  } finally {
    if (original) NaturalLanguageSynthesizer.getGraphNode = original;
  }
});

test("BitwiseEpistemicDebate breaks duplicate rounds, strips interrogative wrappers, and avoids ValidInvariant inflation", async () => {
  const narsCalls = [];
  const crystallized = [];
  const allocatedSdrs = [];
  const makeNode = (id, lbl) => {
    const sdr = SDR.simHash(lbl);
    allocatedSdrs.push(sdr);
    return { id, lbl, sdr, oIds: [], iIds: [] };
  };
  const originalCrystallize = NaturalLanguageSynthesizer.crystallizeSentenceToLattice;
  NaturalLanguageSynthesizer.crystallizeSentenceToLattice = (sentence, _graph, opts) => {
    crystallized.push({ sentence, opts });
    return makeNode("syn1", sentence);
  };

  const events = [];
  const unsub = bus.on("SYS_LOG", (ev) => {
    if (ev?.type === "DEBATE") events.push(ev.msg);
  });

  try {
    // 1. Thesis defeats antithesis repeatedly -> must terminate after Round 1 (no duplicate Round 2)
    const thesisAgent = {
      graph: { nodes: new Map(), add: (l) => makeNode("t1", l), addNeighbor() {}, updateMicroFeatures() {}, setNode(id, n) { this.nodes.set(id, n); } },
      intel: {
        aaf: {
          clear() {},
          addArgument() {},
          discoverAttacks() {},
          removeAttack() {},
          computeGroundedExtension() { return { IN: new Set(["T1"]) }; },
        },
        nars: {
          addStatement(text, predicate, freq, conf) {
            narsCalls.push({ text, predicate, freq, conf });
          },
        },
      },
    };
    const debate1 = new BitwiseEpistemicDebate(thesisAgent);
    const res1 = await debate1.conductInternalDebate("polish firmly grounds operational continuity", { maxRounds: 3 });
    debate1.destroy();

    assert.equal(res1.roundsCompleted, 1, "Fixed-point thesis victory must stop instead of repeating identical rounds.");
    assert.equal(narsCalls.length, 1);
    assert.notEqual(narsCalls[0].predicate, "ValidInvariant", "Internal dialectic output must not be stamped ValidInvariant.");
    assert.ok(narsCalls[0].conf <= 0.5, `Expected modest internal dialectic confidence <= 0.5, got ${narsCalls[0].conf}`);
    assert.ok(crystallized[0]?.opts?.blf <= 0.7, `Expected modest graph belief <= 0.7, got ${crystallized[0]?.opts?.blf}`);

    // 2. Antithesis prompt defeats thesis -> must not promote raw "Consider if..." prompt verbatim
    const antiAgent = {
      graph: { nodes: new Map(), add: (l) => makeNode("a1", l), addNeighbor() {}, updateMicroFeatures() {}, setNode(id, n) { this.nodes.set(id, n); } },
      intel: {
        aaf: {
          clear() {},
          addArgument() {},
          discoverAttacks() {},
          removeAttack() {},
          computeGroundedExtension() { return { IN: new Set(["A1"]) }; },
        },
        nars: { addStatement() {} },
      },
    };
    const debate2 = new BitwiseEpistemicDebate(antiAgent);
    debate2.generateNaturalLanguageAntithesis = () => "Consider if dynamic is fundamentally constrained by heat.";
    const res2 = await debate2.conductInternalDebate("dynamic governs equilibrium", { maxRounds: 3 });
    debate2.destroy();

    assert.doesNotMatch(
      res2.synthesisText,
      /^(?:Consider if|What if|Dialectic challenge:)/i,
      "Debate synthesis must not promote raw interrogative/imperative antithesis prompts verbatim."
    );

    // 3. Tied AAF -> Quantum Arbitration picks A1 prompt -> must also strip prompt wrapper
    const tiedCtx = SDR.simHash("heat");
    allocatedSdrs.push(tiedCtx);
    const tiedAgent = {
      ctxSDR: tiedCtx,
      graph: { nodes: new Map(), add: (l) => makeNode("q1", l), addNeighbor() {}, updateMicroFeatures() {}, setNode(id, n) { this.nodes.set(id, n); } },
      reasoning: {
        quantumCognition: {
          quantumHypothesisArbitration(cands) {
            return {
              rankings: [{ score: 0.9 }, { score: 0.2 }],
              bestCandidate: cands[1],
            };
          },
        },
      },
      intel: {
        aaf: {
          clear() {},
          addArgument() {},
          discoverAttacks() {},
          removeAttack() {},
          computeGroundedExtension() { return { IN: new Set() }; },
        },
        nars: { addStatement() {} },
      },
    };
    const debate3 = new BitwiseEpistemicDebate(tiedAgent);
    debate3.generateNaturalLanguageAntithesis = () => "Consider if dynamic is fundamentally constrained by heat.";
    const res3 = await debate3.conductInternalDebate("dynamic governs equilibrium", { maxRounds: 2 });
    debate3.destroy();

    assert.doesNotMatch(
      res3.synthesisText,
      /^(?:Consider if|What if|Dialectic challenge:)/i,
      "Quantum Arbitration winning antithesis prompt must also be normalized."
    );
  } finally {
    unsub();
    NaturalLanguageSynthesizer.crystallizeSentenceToLattice = originalCrystallize;
    for (const sdr of allocatedSdrs) SDR.release(sdr);
  }
});

test("ThoughtLogger.analyzeThoughtTrends does not pollute graph with meta-diagnostic sentences or claim zero memory bloat", async () => {
  const originalRead = VFS.read;
  const originalAppendScratchpad = ThoughtLogger.appendScratchpad;
  const originalCrystallize = NaturalLanguageSynthesizer.crystallizeSentenceToLattice;
  let crystallizeCalls = 0;

  VFS.read = async () => "[2026-12-21T00:00:00Z] [THK] thermal dissipation interacts with heat exchange\n";
  ThoughtLogger.appendScratchpad = async () => true;
  NaturalLanguageSynthesizer.crystallizeSentenceToLattice = () => {
    crystallizeCalls++;
    return null;
  };

  try {
    const mockGraph = { nodes: new Map() };
    const report = await ThoughtLogger.analyzeThoughtTrends({ graph: mockGraph });
    assert.equal(crystallizeCalls, 0, "Meta-diagnostic thought trend logs must not be crystallized into the semantic graph.");
    assert.doesNotMatch(report.trendSentence, /zero memory bloat/i, "Trend report must not claim unverified zero memory bloat.");
  } finally {
    VFS.read = originalRead;
    ThoughtLogger.appendScratchpad = originalAppendScratchpad;
    NaturalLanguageSynthesizer.crystallizeSentenceToLattice = originalCrystallize;
  }
});

test("DriveEngine.update change-gates routine PID telemetry without blocking drive updates", () => {
  const logs = [];
  const unsub = bus.on("SYS_LOG", (ev) => {
    if (ev?.type === "DRIVE") logs.push(ev.msg);
  });

  const agent = {
    energy: 1.0,
    metaprocess: { metrics: { entropy: 0.22, novelty: 0.8 } },
    globalWorkspace: { submitCandidate() {} },
  };
  const engine = new DriveEngine(agent);

  try {
    for (let i = 0; i < 20; i++) {
      engine.update();
    }
    assert.equal(engine.history.length, 20, "All drive state updates must still be recorded.");
    assert.ok(logs.length <= 4, `Expected change-gated DRIVE logs <= 4 across 20 steady ticks, got ${logs.length}`);
    assert.ok(logs.length >= 1, "Initial DRIVE state must still be logged.");
  } finally {
    unsub();
    engine.destroy();
  }
});

test("AgentCore configures InterruptController budgets above the normal scheduler cadence", async () => {
  const src = await fs.readFile("src/agent/AgentCore.js", "utf8");
  const match = src.match(/this\.interruptController\s*=\s*new InterruptController\(this,\s*\{([\s\S]*?)\}\);/);
  assert.ok(match, "AgentCore must pass explicit scheduler-matched budgets to InterruptController.");
  const budgetMatch = match[1].match(/outputCycleBudget\s*:\s*(\d+)/);
  assert.ok(budgetMatch, "AgentCore must configure outputCycleBudget explicitly.");
  assert.ok(Number(budgetMatch[1]) >= 18, `outputCycleBudget must exceed normal scheduler interval (>= 18), got ${budgetMatch[1]}`);
});
