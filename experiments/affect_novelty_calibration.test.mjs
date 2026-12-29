import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { MetaprocessController } from "../src/cognition/MetaprocessManager.js";
import {
  computeStandardizedAffectiveNovelty,
  decayAffectiveNovelty,
} from "../src/cognition/MetaprocessMetricBaseline.js";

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
  controller._affectiveLastNodeCount = null;
  controller._affectivePreviousContextWords = null;
  controller._affectiveContextDeltaBuf = new Uint32Array(8);
  controller._affectiveGraphPulse = 0;
  controller._affectiveGraphPulseAt = null;
  controller._affectiveContextPulse = 0;
  controller._affectiveContextPulseAt = null;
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

test("standardized affective graph-growth novelty is bounded and less sensitive to lifetime graph size", () => {
  const smallGraph = computeStandardizedAffectiveNovelty(100, 200);
  const largeGraph = computeStandardizedAffectiveNovelty(100, 13_100);
  const observedLargeGrowth = computeStandardizedAffectiveNovelty(15, 13_100);

  assert.equal(smallGraph, 1, "the standardized score is bounded at one");
  assert.ok(largeGraph > 0.87 && largeGraph < 0.88);
  assert.ok(smallGraph / largeGraph < 1.2,
    "equal growth in small and restored large graphs should not differ by 60x");
  assert.ok(observedLargeGrowth > 0.12 && observedLargeGrowth < 0.14,
    "15 new nodes in a 13.1k graph retain a measurable affect pulse");
  assert.equal(computeStandardizedAffectiveNovelty(0, 13_100), 0);
  assert.equal(computeStandardizedAffectiveNovelty(-2, 13_100), 0);
});

test("affective novelty pulses decay with a deterministic 30-second half-life", () => {
  assert.ok(Math.abs(decayAffectiveNovelty(0.8, 30_000) - 0.4) < 1e-12);
  assert.ok(Math.abs(decayAffectiveNovelty(0.8, 60_000) - 0.2) < 1e-12);
  assert.ok(Math.abs(decayAffectiveNovelty(0.8, 90_000) - 0.1) < 1e-12);
  assert.equal(decayAffectiveNovelty(0.4, -5_000), 0.4,
    "clock skew must not amplify a pulse");
  assert.equal(decayAffectiveNovelty(0.4, 10_000, 0), 0);
});

test("affective novelty uses symmetric context changes and leaves legacy global novelty untouched", () => {
  const controller = makeMetricController({
    nodeCount: 13_100,
    previousNodeCount: 13_100,
    initialNovelty: 0.37,
  });
  const context = { b: new Uint32Array(8) };
  context.b[0] = 0xffffffff;
  context.b[1] = 0x1f; // 37 active bits.
  controller.agent.ctxSDR = context;

  const start = 1_800_000_000_000;
  assert.equal(controller._refreshAffectiveNovelty(context, start), 0,
    "first context and graph snapshots only establish baselines");

  // Add two bits and remove one: symmetric difference counts all three changes.
  context.b[1] = 0x7f;
  context.b[0] &= ~0x1;
  const pulse = controller._refreshAffectiveNovelty(context, start + 7_500);
  assert.ok(pulse > 0.45 && pulse < 0.50);
  assert.equal(controller.metrics.affectiveNoveltySource, "CONTEXT_SDR_CHANGE");
  assert.equal(controller.metrics.novelty, 0.37,
    "the legacy global novelty scalar must remain unchanged by the affect-only signal");

  const halfLife = controller.getAffectiveNovelty(start + 37_500);
  assert.ok(Math.abs(halfLife - pulse * 0.5) < 1e-10);
  assert.equal(controller.metrics.affectiveNoveltyAgeMs, 30_000);
  assert.ok(controller.getAffectiveNovelty(start + 307_500) < 0.001,
    "ten half-lives without a new event should decay close to zero");
});

test("new graph nodes create a decaying affect-only pulse while graph pruning only resets its baseline", () => {
  const controller = makeMetricController({
    nodeCount: 13_100,
    previousNodeCount: 13_100,
    initialNovelty: 0.22,
  });
  const context = { b: new Uint32Array(8) };
  controller.agent.ctxSDR = context;
  const start = 1_800_000_000_000;

  controller._refreshAffectiveNovelty(context, start);
  controller.agent.graph.nodes.size += 15;
  const pulse = controller._refreshAffectiveNovelty(context, start + 7_500);
  assert.ok(pulse > 0.12 && pulse < 0.14);
  assert.equal(controller.metrics.affectiveNoveltySource, "GRAPH_NODE_GROWTH");
  assert.equal(controller.metrics.novelty, 0.22);

  controller.agent.graph.nodes.size -= 10;
  assert.ok(Math.abs(
    controller._refreshAffectiveNovelty(context, start + 15_000) -
      pulse * Math.pow(0.5, 7_500 / 30_000)
  ) < 1e-12, "node pruning resets the count baseline and does not create positive novelty");
});

test("affective novelty refresh runs before the legacy four-phase novelty gates", async () => {
  const source = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  evaluateMetrics(options = {}) {");
  const end = source.indexOf("\n  _getBitwiseState()", start);
  const method = source.slice(start, end);
  const refresh = method.indexOf("this._refreshAffectiveNovelty(currentStateSDR, Date.now())");
  const phaseZero = method.indexOf("if (tick === 0)");
  const phaseTwo = method.indexOf("if (tick === 2)");

  assert.ok(start >= 0 && end > start);
  assert.ok(refresh >= 0 && refresh < phaseZero && refresh < phaseTwo,
    "affective novelty is refreshed every metric pass, independently of phase-0/phase-2 legacy novelty");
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

test("CognitionManager forwards age-decayed affective novelty without replacing legacy novelty consumers", async () => {
  const source = await readFile(
    new URL("../src/agent/CognitionManager.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  metaReasoning(options = {}) {");
  const end = source.indexOf("\n  ", start + 10);
  const methodHead = source.slice(start, start + 1_500);

  assert.ok(start >= 0 && end > start);
  assert.match(methodHead, /const mpMetrics = a\.metaprocess \? a\.metaprocess\.metrics : null/);
  assert.match(methodHead, /typeof a\.metaprocess\?\.getAffectiveNovelty === "function"/);
  assert.match(methodHead, /a\.metaprocess\.getAffectiveNovelty\(\)/);
  assert.match(methodHead, /mpMetrics\.affectiveNovelty/);
  assert.doesNotMatch(methodHead, /novelty:\s*mpMetrics\s*\?\s*mpMetrics\.novelty/);
});

test("legacy global metaprocess novelty retains its existing total-graph denominator", async () => {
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
