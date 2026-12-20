import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NaturalLanguageSynthesizer } from "../src/cognition/NaturalLanguageSynthesizer.js";
import {
  assessInternalReflectionCandidate,
  applyInternalReflectionAdmission,
  MIN_INTERNAL_REFLECTION_CONTEXT_SIMILARITY,
} from "../src/intel/reflectionAdmission.js";

function makeSdr(name, scores = {}) {
  return {
    name,
    b: new Uint32Array([0xffffffff, 0xffffffff]),
    cosine(anchor) {
      return scores[anchor.name] ?? 0;
    },
  };
}

const validNominal = value =>
  typeof value === "string" &&
  value.trim().length >= 2 &&
  !/^\d+(?:\.\d+)?$/.test(value.trim()) &&
  !/^[a-z]$/i.test(value.trim());

function assess({ contextScore, goalScore, source = "heat", target = "trees", agentOverrides = {} } = {}) {
  const context = contextScore === undefined
    ? null
    : { name: "context", b: new Uint32Array([1, 1]) };
  const task = goalScore === undefined
    ? null
    : { name: "task", b: new Uint32Array([2, 2]) };
  const insightSDR = makeSdr("insight", {
    context: contextScore,
    task: goalScore,
  });
  const agent = {
    ctxSDR: context,
    metaprocess: {
      goalManager: {
        goals: task ? [{
          desc: "User requested anemometer analysis",
          priority: 1,
          isExplicitUserTask: true,
          suspended: false,
          sdr: task,
        }] : [],
      },
    },
    ...agentOverrides,
  };
  return assessInternalReflectionCandidate({
    insight: `${source} resembles ${target}`,
    sourceLabel: source,
    targetLabel: target,
    insightSDR,
    agent,
    isValidNominalConcept: validNominal,
  });
}

test("the admission threshold is explicitly calibrated at the current experimental 0.25", () => {
  assert.equal(MIN_INTERNAL_REFLECTION_CONTEXT_SIMILARITY, 0.25);
});

test("off-context analogies are held before they can alter working memory or become goals", () => {
  const result = assess({ contextScore: 0.1089, target: "trees" });
  assert.equal(result.admitted, false);
  assert.equal(result.reason, "below_minimum_context_similarity");
  assert.equal(result.preInjectionBest, 0.1089);
});

test("a high post-injection working-memory score cannot self-validate a candidate", () => {
  const workingMemory = { name: "working-memory", b: new Uint32Array([3, 3]) };
  const result = assess({
    target: "trees",
    agentOverrides: {
      workingMemory: { contextSDR: workingMemory },
    },
  });
  assert.equal(result.admitted, false);
  assert.equal(result.reason, "no_preinjection_anchor");
  assert.equal(result.anchorCount, 0);
});

test("malformed numeric or one-character target concepts are rejected even with high resonance", () => {
  const numeric = assess({ contextScore: 0.91, target: "0" });
  const singleton = assess({ contextScore: 0.91, target: "i" });
  assert.equal(numeric.admitted, false);
  assert.equal(numeric.reason, "invalid_target_concept");
  assert.equal(singleton.admitted, false);
  assert.equal(singleton.reason, "invalid_target_concept");
});

test("a context-aligned, well-formed analogy remains admissible as a positive control", () => {
  const result = assess({ contextScore: 0.62, target: "temperature rise" });
  assert.equal(result.admitted, true);
  assert.equal(result.reason, null);
  assert.equal(result.preInjectionBest, 0.62);
});

test("an active explicit user-task anchor can admit a relevant candidate when the live context is weaker", () => {
  const result = assess({
    contextScore: 0.12,
    goalScore: 0.54,
    target: "temperature rise",
  });
  assert.equal(result.admitted, true);
  assert.equal(result.preInjectionBest, 0.54);
  assert.equal(result.explicitGoalSimilarities.length, 1);
});

test("suspended and non-explicit goals cannot become reflection admission anchors", () => {
  const context = { name: "context", b: new Uint32Array([1, 1]) };
  const suspended = { name: "suspended", b: new Uint32Array([2, 2]) };
  const synthetic = { name: "synthetic", b: new Uint32Array([3, 3]) };
  const insightSDR = makeSdr("insight", {
    context: 0.10,
    suspended: 0.95,
    synthetic: 0.90,
  });
  const agent = {
    ctxSDR: context,
    metaprocess: {
      goalManager: {
        goals: [
          { desc: "suspended task", priority: 2, isExplicitUserTask: true, suspended: true, sdr: suspended },
          { desc: "synthetic goal", priority: 1, isExplicitUserTask: false, suspended: false, sdr: synthetic },
        ],
      },
    },
  };
  const result = assessInternalReflectionCandidate({
    insight: "heat resembles trees",
    sourceLabel: "heat",
    targetLabel: "trees",
    insightSDR,
    agent,
    isValidNominalConcept: validNominal,
  });
  assert.equal(result.admitted, false);
  assert.equal(result.anchorCount, 1);
  assert.equal(result.preInjectionBest, 0.10);
});

test("an exact threshold match is admissible", () => {
  const result = assess({ contextScore: 0.25, target: "temperature rise" });
  assert.equal(result.admitted, true);
  assert.equal(result.preInjectionBest, 0.25);
});


test("production reflection admission runs before any live context shift or goal insertion", async () => {
  const source = await readFile(
    new URL("../src/intel/MemoryOrchestrator.js", import.meta.url),
    "utf8"
  );
  const helper = await readFile(
    new URL("../src/intel/reflectionAdmission.js", import.meta.url),
    "utf8"
  );

  const decisionIndex = source.indexOf(
    "const reflectionAdmission = assessInternalReflectionCandidate("
  );
  const applyIndex = source.indexOf(
    "const reflectionApplication = applyInternalReflectionAdmission(",
    decisionIndex
  );

  assert.ok(decisionIndex >= 0, "the real reflection path must compute an admission decision");
  assert.ok(applyIndex > decisionIndex,
    "the production reflection path must use the shared effect helper after admission");
  assert.match(helper, /export function applyInternalReflectionAdmission/,
    "the shared effect helper must be available to deterministic positive/negative controls");
  assert.match(source, /workingMemoryUnchanged/,
    "the live path must record actual post-decision working-memory integrity");
  assert.ok(!/addAnchor\(agent\?\.workingMemory\?\.contextSDR/.test(helper),
    "mutable working memory must never be used as a pre-injection relevance anchor");
  assert.match(source, /__OCTOPUS_REFLECTION_DIAGNOSTICS__ === true/,
    "expensive before/after diagnostics must remain opt-in");
});


test("the production nominal-concept validator accepts ordinary concept labels and rejects fragments", () => {
  const validConcept = value =>
    NaturalLanguageSynthesizer._isValidNominalConcept(value);
  assert.equal(validConcept("heat"), true);
  assert.equal(validConcept("trees"), true);
  assert.equal(validConcept("anemometer"), true);
  assert.equal(validConcept("temperature"), true);
  assert.equal(validConcept("0"), false);
  assert.equal(validConcept("i"), false);
});

test("reflection admission can use the exact production nominal-concept validator", () => {
  const result = assessInternalReflectionCandidate({
    insight: "heat resembles trees",
    sourceLabel: "heat",
    targetLabel: "trees",
    insightSDR: makeSdr("insight", { context: 0.62 }),
    agent: {
      ctxSDR: { name: "context", b: new Uint32Array([1, 1]) },
      metaprocess: { goalManager: { goals: [] } },
    },
    isValidNominalConcept: value =>
      NaturalLanguageSynthesizer._isValidNominalConcept(value),
  });
  assert.equal(result.admitted, true);
  assert.equal(result.preInjectionBest, 0.62);
});


test("a rejected reflection cannot mutate working memory or request an actionable goal through the production effect helper", () => {
  const contextSDR = { b: new Uint32Array([0x00000001, 0x00000002]) };
  const insightSDR = { b: new Uint32Array([0x00000010, 0x00000020]) };
  const before = Array.from(contextSDR.b);
  const goalManager = {
    goals: [],
    addGoal() {
      throw new Error("rejected reflection must not request goal insertion");
    },
  };
  const decision = {
    admitted: false,
    reason: "below_minimum_context_similarity",
    preInjectionBest: 0.10,
  };
  let shifts = 0;

  const result = applyInternalReflectionAdmission({
    decision,
    contextSDR,
    insightSDR,
    shiftContext(context, candidate) {
      shifts++;
      context.b[0] ^= candidate.b[0];
      context.b[1] ^= candidate.b[1];
    },
    goalManager,
    goalDescription: "Analyze conceptual analogy: heat resembles trees",
  });

  assert.equal(result.admitted, false);
  assert.equal(result.contextShiftAttempted, false);
  assert.equal(result.goalInsertionAttempted, false);
  assert.equal(shifts, 0);
  assert.deepEqual(Array.from(contextSDR.b), before);
  assert.equal(goalManager.goals.length, 0);
});

test("a relevant production-validated positive control shifts context and requests an internal-reflection goal", () => {
  const contextSDR = { name: "context", b: new Uint32Array([0x00000001, 0x00000002]) };
  const insightSDR = makeSdr("insight", { context: 0.62 });
  const goalManager = {
    goals: [],
    addGoal(description, priority, parent, delegator, request, drive) {
      this.goals.push({ desc: description, priority, drive });
      return Promise.resolve("positive-control-goal");
    },
  };
  const decision = assessInternalReflectionCandidate({
    insight: "heat resembles trees",
    sourceLabel: "heat",
    targetLabel: "trees",
    insightSDR,
    agent: {
      ctxSDR: contextSDR,
      metaprocess: { goalManager },
    },
    isValidNominalConcept: value =>
      NaturalLanguageSynthesizer._isValidNominalConcept(value),
  });
  const before = Array.from(contextSDR.b);

  const result = applyInternalReflectionAdmission({
    decision,
    contextSDR,
    insightSDR,
    shiftContext(context, candidate) {
      for (let i = 0; i < context.b.length; i++) {
        context.b[i] = (context.b[i] ^ candidate.b[i]) >>> 0;
      }
    },
    goalManager,
    goalDescription: "Analyze conceptual analogy: heat resembles trees",
    goalPriority: 0.55,
    goalDrive: "internal_reflection",
  });

  assert.equal(decision.admitted, true);
  assert.equal(result.admitted, true);
  assert.equal(result.contextShiftAttempted, true);
  assert.equal(result.goalInsertionAttempted, true);
  assert.notDeepEqual(Array.from(contextSDR.b), before);
  assert.equal(goalManager.goals.length, 1);
  assert.equal(goalManager.goals[0].drive, "internal_reflection");
});
