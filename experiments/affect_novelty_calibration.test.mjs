import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { OperationalDriveController } from "../src/cognition/OperationalDriveController.js";
import { MetaprocessController } from "../src/cognition/MetaprocessManager.js";

function makeMetricController({
  nodeCount,
  previousNodeCount,
  currentGraphVersion = 2,
  previousGraphVersion = 1,
  metricTick = 1,
  initialNovelty = 0,
  entropy = 0.22,
}) {
  const controller = Object.create(MetaprocessController.prototype);
  controller.agent = {
    ctxSDR: null,
    graph: {
      nodes: { size: nodeCount },
      version: currentGraphVersion,
      activeNodeSet: new Set(),
    },
  };
  controller.metrics = {
    entropy,
    density: 0,
    novelty: initialNovelty,
    coherence: 0,
    curiosity: 0,
    load: 0,
    resonance: 0,
    efficiency: 1,
    surprise: 0,
  };
  controller._metricTick = metricTick;
  controller._metricBaselineInitialized = true;
  controller.lastNodeCount = previousNodeCount;
  controller._lastGraphVersion = previousGraphVersion;
  controller._lastEntropyVersion = currentGraphVersion;
  controller._lastProgress = 0;
  controller._lastCoherence = 0;
  controller._lastCycleTime = Date.now();
  controller.goalManager = { getCurrentGoal: () => null, taskQueue: [] };
  controller.loadThreshold = 0.8;
  return controller;
}

function simulateAffect(noveltySamples, stepMs = 200) {
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  const model = new BitwiseEmotionalModel();
  model.lastTime = now;
  const samples = [];
  try {
    for (const novelty of noveltySamples) {
      now += stepMs;
      const snapshot = model.update({
        novelty,
        predictionError: 0,
        vmStress: 0,
        coherence: 0.8,
        success: 0,
        energy: 1,
      });
      samples.push({
        novelty,
        curiosity: snapshot.curiosity,
        boredom: snapshot.boredom,
        stress: snapshot.stress,
        arousal: snapshot.arousal,
      });
    }
  } finally {
    model.destroy();
    Date.now = originalNow;
  }
  return samples;
}

test("actual phase-2 metaprocess formula strongly dilutes equal graph growth as the restored graph gets larger", () => {
  const largeGraph = makeMetricController({
    nodeCount: 13_100,
    previousNodeCount: 13_000,
  });
  const smallGraph = makeMetricController({
    nodeCount: 200,
    previousNodeCount: 100,
  });

  // metricTick starts at 1, so evaluateMetrics advances to phase 2 and runs
  // the real MetaprocessController graph-novelty calculation.
  largeGraph.evaluateMetrics({ refreshOnly: true });
  smallGraph.evaluateMetrics({ refreshOnly: true });

  const largeNovelty = largeGraph.metrics.novelty;
  const smallNovelty = smallGraph.metrics.novelty;
  const expectedLarge = 0.5 * (100 / 13_100);
  const expectedSmall = 0.5 * (100 / 200);

  assert.ok(Math.abs(largeNovelty - expectedLarge) < 1e-9);
  assert.ok(Math.abs(smallNovelty - expectedSmall) < 1e-9);
  assert.ok(smallNovelty / largeNovelty > 60);
  assert.ok(largeNovelty < 0.01,
    "100 newly created nodes in a 13.1k-node graph currently produce less than 1% novelty");
});

test("phase cadence can leave the prior novelty value unchanged between novelty phases", () => {
  const controller = makeMetricController({
    nodeCount: 13_100,
    previousNodeCount: 13_000,
    currentGraphVersion: 2,
    previousGraphVersion: 1,
    metricTick: 0,
    initialNovelty: 0.0015,
  });

  // The graph version has advanced, but the next phase-1 tick refreshes
  // active-subspace entropy rather than graph novelty.
  controller.evaluateMetrics({ refreshOnly: true });
  assert.equal(controller.metrics.novelty, 0.0015);
  assert.equal(controller.lastNodeCount, 13_000);

  // The following phase-2 tick sees the same new graph version and catches up.
  controller.evaluateMetrics({ refreshOnly: true });
  const expected = 0.5 * 0.0015 + 0.5 * (100 / 13_100);
  assert.ok(Math.abs(controller.metrics.novelty - expected) < 1e-9);
  assert.equal(controller.lastNodeCount, 13_100);
});

test("actual emotional model reaches curiosity floor and boredom saturation under measured near-zero novelty", () => {
  const samples = simulateAffect(Array(40).fill(0.0015), 200);
  const saturation = samples[33];
  const final = samples.at(-1);

  assert.equal(saturation.curiosity, 0.1);
  assert.equal(saturation.boredom, 1);
  assert.equal(saturation.stress, 0);
  assert.ok(final.curiosity >= 0.1 && final.curiosity <= 0.100001);
  assert.equal(final.boredom, 1);
  assert.ok(final.arousal < 0.01);
});

test("emotional-model curiosity has a clear novelty break-even point and recovers when novelty is materially higher", () => {
  const breakEven = (0.08 * 0.2) / 0.35;
  const low = simulateAffect(Array(40).fill(0.0015), 200);
  const higher = simulateAffect([
    ...Array(40).fill(0.0015),
    ...Array(9).fill(0.4),
  ], 200);

  assert.ok(breakEven > 0.04 && breakEven < 0.05);
  assert.equal(low.at(-1).curiosity, 0.1);
  assert.ok(higher.at(-1).curiosity > 0.25);
  assert.equal(higher.at(-1).boredom, 0);
});

test("CognitionManager forwards the persistent metaprocess novelty scalar without a metric-age guard", async () => {
  const source = await readFile(
    new URL("../src/agent/CognitionManager.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  metaReasoning(options = {}) {");
  const end = source.indexOf("\n  ", start + 10);
  const methodHead = source.slice(start, start + 1_200);

  assert.ok(start >= 0 && end > start);
  assert.match(methodHead, /const mpMetrics = a\.metaprocess \? a\.metaprocess\.metrics : null/);
  assert.match(methodHead, /novelty:\s*mpMetrics\s*\?\s*mpMetrics\.novelty/);
  assert.doesNotMatch(methodHead, /novelty.*(?:lastUpdate|updatedAt|ageMs|freshness)/i);
});

test("metaprocess novelty uses total graph node count as its denominator", async () => {
  const source = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  evaluateMetrics(options = {}) {");
  const end = source.indexOf("\n  _getBitwiseState()", start);
  const method = source.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.match(method, /const newNodeCount = nodeCount - this\.lastNodeCount/);
  assert.match(method, /newNodeCount \/ Math\.max\(1, nodeCount\)/);
  assert.match(method, /this\.metrics\.novelty \* 0\.5/);
});


test("characterization: next saturated affect snapshot overwrites an operational boredom-satiation pulse", () => {
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  const model = new BitwiseEmotionalModel();
  model.curiosity = 0.1;
  model.boredom = 1.0;
  model.stress = 0;
  model.lastTime = now;
  const controller = new OperationalDriveController({
    initialValues: { curiosity: model.curiosity, boredom: model.boredom },
  });

  try {
    // The autonomous-exploration task applies this source-owned -0.4 pulse.
    const satiatedBoredom = controller.apply(
      "COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION",
    );
    assert.equal(satiatedBoredom, 0.6);

    // Low novelty and low stress leave the emotional model saturated.
    now += 200;
    const emotionalState = model.update({
      novelty: 0.0015,
      predictionError: 0,
      vmStress: 0,
      coherence: 0.8,
      success: 0,
      energy: 1,
    });
    assert.equal(emotionalState.boredom, 1);
    assert.equal(emotionalState.curiosity, 0.1);

    // CognitionManager.metaReasoning() bridges this model snapshot back into
    // the operational scheduler domain on its next cycle.
    controller.syncAffectiveSnapshot({
      curiosity: emotionalState.curiosity,
      boredom: emotionalState.boredom,
    });
    assert.equal(controller.get("boredom"), 1);
    assert.equal(controller.get("curiosity"), 0.1);
  } finally {
    model.destroy();
    Date.now = originalNow;
  }
});
