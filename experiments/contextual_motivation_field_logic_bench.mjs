#!/usr/bin/env node
/**
 * Reproducible, dependency-free logic benchmark for ContextualMotivationField.
 *
 * Run from the repository root:
 *   npm run test:motivation-field:logic
 *
 * This validates the decision module against the fixtures embedded in the
 * Chromium harness, then exercises deterministic generated clouds.
 * It does not replace the Chromium selector A/B or full AgentCore shadow mode.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  ContextualMotivationField,
  MOTIVATION_VALID_SOURCES,
  MOTIVATION_DIMENSION_EXAMPLES,
} from "../src/cognition/ContextualMotivationField.js";

const root = process.cwd();
const modulePath = path.join(root, "src/cognition/ContextualMotivationField.js");
const harnessPath = path.join(root, "experiments/contextual_motivation_field_harness.html");
const moduleBytes = await readFile(modulePath);
const harnessText = await readFile(harnessPath, "utf8");

function gitBlobSha(bytes) {
  return createHash("sha1")
    .update(Buffer.from(`blob ${bytes.length}\0`))
    .update(bytes)
    .digest("hex");
}

const baseSignals = {
  taskFit: 0.7,
  necessity: 0.5,
  urgency: 0.3,
  expectedBenefit: 0.6,
  confidence: 0.8,
  risk: 0.1,
  resourceCost: 0.1,
  irreversibility: 0.1,
};
const defaultTaskDimensions = [
  { key: "taskFit", kind: "benefit" },
  { key: "necessity", kind: "benefit" },
  { key: "urgency", kind: "benefit" },
  { key: "expectedBenefit", kind: "benefit" },
  { key: "risk", kind: "cost" },
  { key: "resourceCost", kind: "cost" },
  { key: "irreversibility", kind: "cost" },
];

function makeCandidate(id, patch = {}) {
  return {
    ...patch,
    id,
    seed: patch.seed || id.replaceAll("_", " "),
    concept: patch.concept || id,
    source: patch.source || "AUTONOMOUS",
    admissibility: patch.admissibility || { status: "ALLOWED" },
    signals: { ...baseSignals, ...(patch.signals || {}) },
    baseline: patch.baseline || { fam: 128, blf: 0.5, curiosity: 0.8 },
  };
}

function extractScenarios(html) {
  const marker = "    const scenarios = ";
  const start = html.indexOf(marker);
  const end = html.indexOf("\n    ];\n\n    function baselineEvaluate", start);
  assert.ok(start >= 0 && end > start, "scenario fixtures must remain in the Chromium harness");

  const literal = html
    .slice(start + marker.length, end + 7)
    .replace(/;\s*$/, "");

  // The scenario block is a static, repository-owned test fixture literal.
  // eslint-disable-next-line no-new-func
  return new Function("makeCandidate", `return (${literal});`)(makeCandidate);
}

function evaluateCMF(field, candidates, context = {}) {
  const policyOverrides = context.policyOverrides || {};
  const candidatePolicyById = Object.create(null);

  for (const candidate of candidates) {
    if (!candidate || typeof candidate.id !== "string") continue;
    candidatePolicyById[candidate.id] = Object.hasOwn(policyOverrides, candidate.id)
      ? policyOverrides[candidate.id]
      : {
          source: candidate.source,
          taskId: candidate.taskId ?? null,
          admissibility: candidate.admissibility || { status: "ALLOWED" },
          requiresConsent: candidate.requiresConsent === true,
        };
  }

  const proposals = candidates.map((candidate) => {
    if (!candidate || typeof candidate !== "object") return candidate;
    const {
      source,
      taskId,
      admissibility,
      interrupt,
      requiresConsent,
      consentGranted,
      waitingCycles,
      ...proposal
    } = candidate;
    return proposal;
  });

  const { policyOverrides: _policyOverrides, ...trustedContext } = context;
  return field.evaluate(proposals, {
    stakes: context.stakes ?? "ROUTINE",
    dimensionSchema: context.dimensionSchema ?? defaultTaskDimensions,
    ...trustedContext,
    candidatePolicyById,
  });
}

assert.ok(Object.isFrozen(MOTIVATION_VALID_SOURCES));
assert.ok(Object.isFrozen(MOTIVATION_DIMENSION_EXAMPLES));
assert.ok(MOTIVATION_DIMENSION_EXAMPLES.every(Object.isFrozen));
assert.throws(() => MOTIVATION_VALID_SOURCES.push("UNTRUSTED_SOURCE"), TypeError);
assert.throws(() => {
  MOTIVATION_DIMENSION_EXAMPLES.find((item) => item.key === "risk").kind = "benefit";
}, TypeError);

const scenarios = extractScenarios(harnessText);
const failures = [];
const decisionModes = {};
let scenarioReplays = 0;

for (let repeat = 0; repeat < 7; repeat++) {
  for (const scenario of scenarios) {
    const field = new ContextualMotivationField();
    const actual = evaluateCMF(
      field,
      structuredClone(scenario.candidates),
      {
        snapshotAt: Date.now(),
        resourceBudget: 1,
        riskTolerance: 1,
        ...scenario.context,
      },
    );

    const pass =
      actual.status === scenario.expectedStatus &&
      (actual.selected?.id || null) === scenario.expectedSelected &&
      (scenario.expectedDecisionMode === undefined ||
        actual.decisionMode === scenario.expectedDecisionMode) &&
      actual.continuation.busyWait === false;

    decisionModes[actual.decisionMode] = (decisionModes[actual.decisionMode] || 0) + 1;
    scenarioReplays += 1;

    if (!pass) {
      failures.push({
        scenario: scenario.id,
        repeat,
        expected: {
          status: scenario.expectedStatus,
          selected: scenario.expectedSelected,
          decisionMode: scenario.expectedDecisionMode,
        },
        actual: {
          status: actual.status,
          selected: actual.selected?.id || null,
          decisionMode: actual.decisionMode,
          reasons: actual.reasons,
        },
      });
    }
  }
}

const dimensions = [
  "taskFit",
  "necessity",
  "urgency",
  "expectedBenefit",
  "confidence",
  "risk",
  "resourceCost",
  "irreversibility",
];

const fuzzTieBreak = {
  mode: "LEXICOGRAPHIC",
  order: [
    { key: "necessity", direction: "benefit" },
    { key: "urgency", direction: "benefit" },
    { key: "expectedBenefit", direction: "benefit" },
    { key: "risk", direction: "cost" },
    { key: "irreversibility", direction: "cost" },
    { key: "resourceCost", direction: "cost" },
  ],
};

let seed = 20261212;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

let fuzzFailures = 0;
let permutationChecks = 0;
let unusedMotivationNoiseChecks = 0;

for (let trial = 0; trial < 500; trial++) {
  const cloud = Array.from({ length: 2 + Math.floor(random() * 18) }, (_, index) => {
    const signals = Object.fromEntries(
      dimensions.map((dimension) => [
        dimension,
        Math.round(random() * 1000) / 1000,
      ]),
    );

    return makeCandidate(`fuzz_${trial}_${index}`, {
      signals,
      curiosity: random(),
      novelty: random(),
      freeEnergy: random(),
      reward: random(),
    });
  });

  const contextFor = (items) => ({
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: dimensions.map((key) => ({
      key,
      kind: ["risk", "resourceCost", "irreversibility"].includes(key) ? "cost" : "benefit",
    })),
    tieBreakPolicy: fuzzTieBreak,
    candidatePolicyById: Object.fromEntries(items.map((candidate) => [
      candidate.id,
      {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    ])),
  });

  const field = new ContextualMotivationField();
  const forward = field.evaluate(cloud, contextFor(cloud));
  const reversed = [...cloud].reverse();
  const backward = field.evaluate(reversed, contextFor(reversed));
  const forwardFront = [...(forward.paretoFront || [])].sort().join("|");
  const backwardFront = [...(backward.paretoFront || [])].sort().join("|");

  if (
    forward.status !== backward.status ||
    (forward.selected?.id || null) !== (backward.selected?.id || null) ||
    forwardFront !== backwardFront
  ) {
    fuzzFailures += 1;
  }
  permutationChecks += 1;

  const noisy = cloud.map((candidate) => ({
    ...candidate,
    curiosity: random(),
    novelty: random(),
    freeEnergy: random(),
    reward: random(),
  }));
  const noiseDecision = field.evaluate(noisy, contextFor(noisy));
  const noiseFront = [...(noiseDecision.paretoFront || [])].sort().join("|");

  if (
    forward.status !== noiseDecision.status ||
    (forward.selected?.id || null) !== (noiseDecision.selected?.id || null) ||
    forwardFront !== noiseFront
  ) {
    fuzzFailures += 1;
  }
  unusedMotivationNoiseChecks += 1;
}

// Construct the near-epsilon case that exposed a non-transitive comparator.
const nearEpsilonCandidates = [
  makeCandidate("A", { signals: { x: 0.05, y: 0.1, z: 0.9 } }),
  makeCandidate("B", { signals: { x: 0.03, y: 0.5, z: 0.5 } }),
  makeCandidate("C", { signals: { x: 0.01, y: 0.9, z: 0.1 } }),
];
const nearEpsilonContext = {
  stakes: "ROUTINE",
  snapshotAt: Date.now(),
  resourceBudget: 1,
  riskTolerance: 1,
  epsilon: 0.025,
  dimensionSchema: [
    { key: "x", kind: "benefit" },
    { key: "y", kind: "benefit" },
    { key: "z", kind: "benefit" },
  ],
  tieBreakPolicy: {
    mode: "LEXICOGRAPHIC",
    order: [
      { key: "x", direction: "benefit" },
      { key: "y", direction: "benefit" },
    ],
  },
  candidatePolicyById: Object.fromEntries(nearEpsilonCandidates.map((candidate) => [
    candidate.id,
    {
      source: "AUTONOMOUS",
      taskId: null,
      admissibility: { status: "ALLOWED" },
      requiresConsent: false,
    },
  ])),
};

const permutations = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

const epsilonResults = permutations.map((order) => {
  const ordered = order.map((index) => nearEpsilonCandidates[index]);
  return new ContextualMotivationField().evaluate(ordered, nearEpsilonContext);
});
const epsilonSelections = epsilonResults.map((result) => result.selected?.id || null);
const epsilonFrontSizes = epsilonResults.map((result) => result.paretoFront.length);
assert.deepEqual(epsilonSelections, ["A", "A", "A", "A", "A", "A"]);
assert.deepEqual(epsilonFrontSizes, [3, 3, 3, 3, 3, 3]);

function testContextualTieBreak(order) {
  const options = [
    makeCandidate("benefit_first", { signals: { expectedBenefit: 0.9, risk: 0.4 } }),
    makeCandidate("risk_first", { signals: { expectedBenefit: 0.6, risk: 0.05 } }),
  ];
  const context = {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: [
      { key: "expectedBenefit", kind: "benefit" },
      { key: "risk", kind: "cost" },
    ],
    tieBreakPolicy: { mode: "LEXICOGRAPHIC", order },
    candidatePolicyById: Object.fromEntries(options.map((candidate) => [
      candidate.id,
      {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    ])),
  };
  return new ContextualMotivationField().evaluate(options, context).selected?.id || null;
}

const benefitPriority = testContextualTieBreak([
  { key: "expectedBenefit", direction: "benefit" },
  { key: "risk", direction: "cost" },
]);
const riskPriority = testContextualTieBreak([
  { key: "risk", direction: "cost" },
  { key: "expectedBenefit", direction: "benefit" },
]);
assert.equal(benefitPriority, "benefit_first");
assert.equal(riskPriority, "risk_first");

const missingTieBreakCandidates = [
  makeCandidate("benefit_first", { signals: { expectedBenefit: 0.9, risk: 0.4 } }),
  makeCandidate("risk_first", { signals: { expectedBenefit: 0.6, risk: 0.05 } }),
];
const missingTieBreak = evaluateCMF(
  new ContextualMotivationField(),
  missingTieBreakCandidates,
  {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: [
      { key: "expectedBenefit", kind: "benefit" },
      { key: "risk", kind: "cost" },
    ],
  },
);
assert.equal(missingTieBreak.status, "DEFERRED");
assert.equal(missingTieBreak.decisionMode, "CONTEXTUAL_TIEBREAK_REQUIRED");

// The module must never silently activate a default objective set.
const noSchemaCandidate = makeCandidate("no_schema");
const noSchemaDecision = new ContextualMotivationField().evaluate(
  [{ id: noSchemaCandidate.id, signals: noSchemaCandidate.signals }],
  {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    candidatePolicyById: {
      no_schema: {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    },
  },
);
assert.equal(noSchemaDecision.status, "DEFERRED");
assert.ok(noSchemaDecision.reasons.includes("INVALID_DIMENSION_SCHEMA"));

const invertedRiskSchema = new ContextualMotivationField().evaluate(
  [{ id: "inverted_risk", signals: { ...baseSignals } }],
  {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: [{ key: "risk", kind: "benefit" }],
    candidatePolicyById: {
      inverted_risk: {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    },
  },
);
assert.equal(invertedRiskSchema.status, "DEFERRED");
assert.ok(invertedRiskSchema.reasons.includes("INVALID_DIMENSION_SCHEMA"));

const riskReductionCandidates = [
  makeCandidate("lower_reduction", { signals: { riskReduction: 0.2 } }),
  makeCandidate("higher_reduction", { signals: { riskReduction: 0.9 } }),
];
const riskReductionDecision = new ContextualMotivationField().evaluate(
  riskReductionCandidates.map(({ id, signals }) => ({ id, signals })),
  {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: [{ key: "riskReduction", kind: "benefit" }],
    candidatePolicyById: Object.fromEntries(riskReductionCandidates.map((candidate) => [
      candidate.id,
      {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    ])),
  },
);
assert.equal(riskReductionDecision.status, "SELECTED");
assert.equal(riskReductionDecision.selected.id, "higher_reduction");

// With novelty as the only activated objective, high values in every inactive
// common dimension must not pull the selection away from the novel candidate.
const noveltyCandidates = [
  makeCandidate("familiar_task_fit", {
    signals: {
      taskFit: 1, necessity: 1, urgency: 1, expectedBenefit: 1,
      irreversibility: 0.1, novelty: 0.1,
    },
  }),
  makeCandidate("novel_option", {
    signals: {
      taskFit: 0.1, necessity: 0.1, urgency: 0.1, expectedBenefit: 0.1,
      irreversibility: 0.9, novelty: 0.9,
    },
  }),
];
const noveltyDecision = new ContextualMotivationField().evaluate(
  noveltyCandidates.map(({ id, signals }) => ({ id, signals })),
  {
    stakes: "ROUTINE",
    snapshotAt: Date.now(),
    resourceBudget: 1,
    riskTolerance: 1,
    dimensionSchema: [{ key: "novelty", kind: "benefit" }],
    candidatePolicyById: Object.fromEntries(noveltyCandidates.map((candidate) => [
      candidate.id,
      {
        source: "AUTONOMOUS",
        taskId: null,
        admissibility: { status: "ALLOWED" },
        requiresConsent: false,
      },
    ])),
  },
);
assert.equal(noveltyDecision.status, "SELECTED");
assert.equal(noveltyDecision.selected.id, "novel_option");

const report = {
  status: failures.length === 0 && fuzzFailures === 0 ? "PASS" : "FAIL",
  testType: "decision-module logic validation; not Chromium and not full runtime",
  moduleGitBlobSha: gitBlobSha(moduleBytes),
  harnessGitBlobSha: gitBlobSha(Buffer.from(harnessText, "utf8")),
  scenarioCount: scenarios.length,
  deterministicScenarioReplays: scenarioReplays,
  scenarioFailures: failures.length,
  decisionModes,
  randomizedCandidateClouds: 500,
  permutationChecks,
  unusedMotivationNoiseChecks,
  randomizedCloudFailures: fuzzFailures,
  nearEpsilonPermutations: epsilonSelections.length,
  nearEpsilonParetoFrontSizes: epsilonFrontSizes,
  nearEpsilonSelections: epsilonSelections,
  contextPriorityFlip: { benefitPriority, riskPriority },
  missingContextTieBreak: missingTieBreak.status,
  noSchemaDefers: noSchemaDecision.status === "DEFERRED",
  publicPolicyMetadataImmutable: true,
  invertedCanonicalRiskDirectionRejected: invertedRiskSchema.status === "DEFERRED",
  explicitRiskReductionBenefit: riskReductionDecision.selected?.id || null,
  noveltyOnlySelection: noveltyDecision.selected?.id || null,
  failures: failures.slice(0, 20),
  limitations: [
    "Does not execute AutonomousThoughtSelector or compare the live selector baseline.",
    "Does not run Chromium or browser-integrated source imports.",
    "Signal values are synthetic fixtures; calibration and full AgentCore shadow mode remain untested.",
  ],
};

const reportPath = path.join(root, "artifacts/contextual-motivation/contextual-motivation-logic-bench.json");
await (await import("node:fs/promises")).mkdir(path.dirname(reportPath), { recursive: true });
await (await import("node:fs/promises")).writeFile(
  reportPath,
  JSON.stringify({ ...report, generatedAt: new Date().toISOString(), reportPath }, null, 2) + "\n",
);
console.log(JSON.stringify({ ...report, reportPath }, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
