import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { primeGraphMetricBaseline } from "../src/cognition/MetaprocessMetricBaseline.js";

test("AgentCore schedules metaprocess metric refresh without scheduling a second action selector", async () => {
  const source = await readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8");
  const task = source.match(/this\.scheduler\.registerTask\(\s*"metaprocessMetrics",[\s\S]*?\n\s*\);/);

  assert.ok(task, "metaprocessMetrics scheduler task is registered");
  assert.match(task[0], /"metaprocessMetrics",\s*3500/);
  assert.match(task[0], /this\.metaprocess\.evaluateMetrics\(\)/);
  assert.match(task[0], /category:\s*"cognition"/);
  assert.doesNotMatch(task[0], /decideNextAction/);
});

test("the first non-empty graph establishes a baseline instead of being counted as new novelty", () => {
  const metrics = {
    lastNodeCount: 0,
    _metricBaselineInitialized: false,
  };
  const graph = {
    nodes: { size: 13_007 },
    version: 51_191,
  };

  assert.equal(primeGraphMetricBaseline(metrics, graph), true);
  assert.equal(metrics.lastNodeCount, 13_007);
  assert.equal(metrics._lastGraphVersion, undefined, "first phase-2 pass must still initialize density");
  assert.equal(metrics._lastEntropyVersion, undefined, "first phase-1 pass must still initialize entropy");
  assert.equal(metrics._metricBaselineInitialized, true);

  graph.nodes.size = 13_020;
  graph.version = 51_365;
  assert.equal(primeGraphMetricBaseline(metrics, graph), false);
  assert.equal(graph.nodes.size - metrics.lastNodeCount, 13);
  assert.equal(metrics.lastNodeCount, 13_007);
});

test("an empty graph does not lock in a false zero-node baseline", () => {
  const metrics = {
    lastNodeCount: 0,
    _metricBaselineInitialized: false,
  };
  const graph = { nodes: { size: 0 }, version: 0 };

  assert.equal(primeGraphMetricBaseline(metrics, graph), false);
  assert.equal(metrics._metricBaselineInitialized, false);

  graph.nodes.size = 13_000;
  graph.version = 100;
  assert.equal(primeGraphMetricBaseline(metrics, graph), true);
  assert.equal(metrics.lastNodeCount, 13_000);
});

test("MetaprocessController calls the baseline helper before calculating phase metrics", async () => {
  const source = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8",
  );
  const evaluate = source.slice(source.indexOf("  evaluateMetrics() {"), source.indexOf("  _getBitwiseState()"));
  const baselineIndex = evaluate.indexOf("primeGraphMetricBaseline(this, this.agent.graph)");
  const phaseZeroIndex = evaluate.indexOf("// --- PHASE 0");
  const phaseTwoIndex = evaluate.indexOf("// --- PHASE 2");

  assert.ok(baselineIndex >= 0);
  assert.ok(phaseZeroIndex > baselineIndex);
  assert.ok(phaseTwoIndex > baselineIndex);
  assert.match(source, /this\._metricBaselineInitialized = false/);
});
