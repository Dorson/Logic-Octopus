import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  compareSelectorRuns,
  summarizeSelectorRun,
} from "./compare_autonomous_selector_baseline_runs.mjs";

function makeRun(label, overrides = {}) {
  const selectorDecision = {
    t: 1,
    result: { hasUsefulWork: true, reason: "HIGH_EVIDENCE_INQUIRY_SELECTED" },
    candidateCount: 2,
    provenanceCount: 2,
    selectedTaskOwned: false,
    activeGoal: null,
    activeGoalCount: 0,
    curiosity: 0.1,
    boredom: 0.95,
    selectedCandidate: {
      rank: 1,
      seed: "Graph frontier: alpha",
      candidateId: "selector:1:0",
      batchId: "selector:1",
      source: "AUTONOMOUS",
      producer: "GRAPH_FRONTIER",
      goalAlignment: 0.2,
      compositeScore: 1.8,
      epistemicUncertainty: 0.8,
      expectedEvidenceGain: 0.7,
      curiosityDrive: 0.2,
      taskId: null,
      taskIds: [],
    },
  };
  return {
    runLabel: label,
    buildSha: "a418c6b1ec1d6bf8fbfb4f344ffdd0db0c1d08e0",
    expectedNarrativeQASkip: true,
    promotionEligible: true,
    promptsSubmitted: 13,
    observationWindowMs: 300000,
    qualityPassCount: 3,
    qualityCheckCount: 3,
    promptSet: [{ id: "p1", prompt: "same prompt" }],
    dialogueTurns: Array.from({ length: 13 }, () => ({ received: true, replyCount: 1 })),
    browser: { pageErrors: [], consoleErrors: [], requestFailures: [], badResponses: [] },
    finalState: { graphNodeCount: 500 },
    telemetry: {
      thoughtChainCount: 1,
      qaAssessmentCount: 0,
      qaAssessments: [],
      qaSkippedSummaryCount: 1,
      initialGraphNodeCount: 490,
      overflow: { sysLog: 0, selectorBatches: 0, selectorDecisions: 0, divergenceSignals: 0 },
      cognitivePolicy: {
        droppedEvents: 0,
        hookAvailability: { selector: true, currentGoal: true },
        selectorDecisions: [selectorDecision],
        selectorBatches: [{
          candidateCount: 2,
          provenanceCount: 2,
          producerCounts: { GRAPH_FRONTIER: 2 },
        }],
        divergenceSignals: [{
          eventName: "CORTEX_OPINION",
          message: "Low metacognitive resonance. Possible divergence.",
        }],
        actionStreamOutcomes: [{ result: { executed: true } }],
      },
    },
    ...overrides,
  };
}

test("selector A/A summary reports producer, task and score diagnostics", () => {
  const summary = summarizeSelectorRun(makeRun("A"));
  assert.equal(summary.selector.decisionCount, 1);
  assert.deepEqual(summary.selector.selectedProducerCounts, { GRAPH_FRONTIER: 1 });
  assert.equal(summary.selector.selectionsWithoutActiveGoal, 1);
  assert.equal(summary.selector.selectionsWithoutTrustedTaskOwner, 1);
  assert.equal(summary.selector.meanSelectedGoalAlignment, 0.2);
  assert.equal(summary.selector.lowResonanceSignalCount, 1);
  assert.equal(summary.graph.growth, 10);
  assert.equal(summary.actions.executedCount, 1);
});

test("same-main A/A comparison allows stochastic counts to differ", () => {
  const runA = makeRun("A");
  const baseB = makeRun("B");
  const decisionB = {
    ...baseB.telemetry.cognitivePolicy.selectorDecisions[0],
    t: 2,
  };
  const batchB = {
    ...baseB.telemetry.cognitivePolicy.selectorBatches[0],
  };
  const runB = makeRun("B", {
    telemetry: {
      ...baseB.telemetry,
      thoughtChainCount: 2,
      qaSkippedSummaryCount: 2,
      cognitivePolicy: {
        ...baseB.telemetry.cognitivePolicy,
        selectorDecisions: [baseB.telemetry.cognitivePolicy.selectorDecisions[0], decisionB],
        selectorBatches: [baseB.telemetry.cognitivePolicy.selectorBatches[0], batchB],
      },
    },
  });
  const result = compareSelectorRuns(runA, runB);
  assert.equal(result.status, "PASS");
  assert.equal(result.experimentType, "same-main A/A reproducibility baseline");
  assert.equal(result.differences.thoughtChainCount, 1);
  assert.equal(result.differences.graphGrowth, 0);
  assert.match(result.causalInterpretation, /No treatment was applied/);
});

test("A/A comparison rejects different build SHAs and incomplete candidate provenance", () => {
  const runA = makeRun("A");
  const differentBuild = makeRun("B", { buildSha: "different-sha" });
  assert.throws(() => compareSelectorRuns(runA, differentBuild), /exact main build SHA/);

  const missingProvenance = makeRun("B");
  missingProvenance.telemetry.cognitivePolicy.selectorDecisions[0].selectedCandidate.producer = null;
  assert.throws(() => compareSelectorRuns(runA, missingProvenance), /selected provenance/);
});

test("live Chromium diagnostic wraps one selector call path and returns original results", async () => {
  const source = await readFile(new URL("./live_cognitive_output_test.mjs", import.meta.url), "utf8");
  assert.match(source, /originalGather\.apply\(this, args\)/);
  assert.match(source, /originalEvaluate\.call\(this, candidates, \.\.\.args\)/);
  assert.match(source, /originalSelect\.apply\(this, args\)/);
  assert.match(source, /return candidates;/);
  assert.match(source, /return evaluated;/);
  assert.match(source, /return result;/);
  assert.match(source, /getCandidateProvenance\(candidate\)/);
  assert.match(source, /selectorAudit\.inSelect/);
  assert.match(source, /selectorDecisions/);
  assert.match(source, /divergenceSignals/);
});

test("A/A workflow uses the exact base SHA and runs A then B sequentially for five minutes", async () => {
  const [workflow, source] = await Promise.all([
    readFile(new URL("../.github/workflows/issue105-selector-aa.yml", import.meta.url), "utf8"),
    readFile(new URL("./live_cognitive_output_test.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(workflow, /COGNITIVE_OUTPUT_AUDIT_MS: "300000"/);
  assert.ok(workflow.includes("timeout-minutes: 20"), "each five-minute session needs a generous step timeout");
  assert.ok(source.includes("observationSampleCount % 3 === 0"), "long runs must emit sample progress markers");
  assert.ok(source.includes("[selector A/A]"), "long runs must emit diagnostic progress labels");
  assert.match(workflow, /COGNITIVE_OUTPUT_RUN_LABEL:\s*A/);
  assert.match(workflow, /COGNITIVE_OUTPUT_RUN_LABEL:\s*B/);
  assert.match(workflow, /COGNITIVE_OUTPUT_BUILD_SHA/);
  assert.match(workflow, /BASE_SHA/);
  assert.match(workflow, /compare_autonomous_selector_baseline_runs\.mjs/);
  const runAIndex = workflow.indexOf("- name: Run A — five-minute post-merge main observation");
  const runBIndex = workflow.indexOf("- name: Run B — five-minute post-merge main observation in a fresh context");
  assert.ok(runAIndex >= 0, "five-minute run A step must exist");
  assert.ok(runBIndex > runAIndex, "five-minute run B step must exist after run A");
});


test("restorative quiescence selector returns are accounted without candidate batches", async () => {
  const [source, comparator] = await Promise.all([
    readFile(new URL("./live_cognitive_output_test.mjs", import.meta.url), "utf8"),
    readFile(new URL("./compare_autonomous_selector_baseline_runs.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(source, /selectorRestorativeYieldDecisions/);
  assert.match(source, /selectorDecisionsRequiringCandidateBatch/);
  assert.match(source, /RESTORATIVE_QUIESCENCE/);
  assert.match(comparator, /decisionCountRequiringCandidateBatch/);
  assert.match(comparator, /decisionCountWithoutCandidateBatch/);
  assert.match(comparator, /only restorative-yield decisions may bypass candidate gathering/);
});
