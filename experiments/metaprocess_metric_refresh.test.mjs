import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { primeGraphMetricBaseline } from "../src/cognition/MetaprocessMetricBaseline.js";
import { EnvironmentMapper } from "../src/cognition/EnvironmentMapper.js";

test("AgentCore schedules metaprocess metric refresh without scheduling a second action selector", async () => {
  const source = await readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8");
  const task = source.match(/this\.scheduler\.registerTask\(\s*"metaprocessMetrics",[\s\S]*?\n\s*\);/);

  assert.ok(task, "metaprocessMetrics scheduler task is registered");
  assert.match(task[0], /"metaprocessMetrics",\s*6000/);
  assert.match(task[0], /this\.metaprocess\.evaluateMetrics\(\{\s*refreshOnly:\s*true\s*\}\)/);
  assert.match(task[0], /category:\s*"general"/);
  assert.doesNotMatch(task[0], /priority:\s*1\.35/);
  assert.doesNotMatch(task[0], /decideNextAction/);
});

test("scheduled metric refresh updates telemetry without triggering the action/control side paths", async () => {
  const source = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("  evaluateMetrics(options = {}) {");
  const end = source.indexOf("\n  async decideNextAction", start);
  const method = source.slice(start, end);

  assert.ok(start >= 0 && end > start);
  assert.match(method, /const refreshOnly = options\?\.refreshOnly === true/);
  assert.match(method, /if \(!refreshOnly && this\.metrics\.load > this\.loadThreshold\)/);
  assert.match(method, /refreshOnly\s*\?\s*\(this\._lastProgress \|\| 0\)/);
  assert.match(method, /if \(!refreshOnly && this\.metrics\.curiosity > 0\.4\)/);
  assert.match(method, /if \(!refreshOnly && tick === 3\)/);
  assert.match(method, /if \(!refreshOnly\)\s*\{[\s\S]*?_analyzeBottlenecks\(\)/);
  assert.match(method, /if \(!refreshOnly && shannonEntropy > 0\.8\)/);
  assert.match(method, /if \(!refreshOnly && shannonEntropy < 0\.1/);
  assert.match(method, /this\.metrics\.novelty =/);
  assert.match(method, /this\.metrics\.density =/);
  assert.match(method, /this\.metrics\.coherence =/);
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

test("the novelty baseline waits for the shared readiness signal", () => {
  const metrics = {
    agent: { _environmentMappingReady: false },
    lastNodeCount: 0,
    _metricBaselineInitialized: false,
  };
  const graph = { nodes: { size: 13_007 }, version: 51_191 };

  assert.equal(primeGraphMetricBaseline(metrics, graph), false);
  assert.equal(metrics._metricBaselineInitialized, false);
  assert.equal(metrics.lastNodeCount, 0);

  metrics.agent._environmentMappingReady = true;
  assert.equal(primeGraphMetricBaseline(metrics, graph), true);
  assert.equal(metrics._metricBaselineInitialized, true);
  assert.equal(metrics.lastNodeCount, 13_007);
  assert.ok(Number.isFinite(metrics._metricBaselineInitializedAt));
});

test("browser final capture binds the AgentCore before reading readiness and restoring guards", async () => {
  const source = await readFile(
    new URL("../experiments/operational_drive_novelty_stimulus.mjs", import.meta.url),
    "utf8",
  );
  const captureStart = source.indexOf("const captured = await page.evaluate(() => {");
  const captureEnd = source.indexOf("\n    });", captureStart);
  assert.ok(captureStart >= 0 && captureEnd > captureStart);
  const capture = source.slice(captureStart, captureEnd);
  const agentBinding = capture.indexOf("const agent = window.Octopus;");
  const firstAgentRead = capture.indexOf("environmentMappingReady: agent.");
  assert.ok(agentBinding >= 0 && firstAgentRead > agentBinding);
  assert.match(capture, /graphMutationObserverRestored:/);
  assert.match(capture, /persistenceWriteGuardRestored:/);
  assert.match(capture, /actionStreamGuardsRestored:/);
  assert.match(capture, /toolDispatchGuardsRestored:/);
});

test("browser readiness wait and timestamp assertions agree on one shared mapper", async () => {
  const source = await readFile(
    new URL("../experiments/operational_drive_novelty_stimulus.mjs", import.meta.url),
    "utf8",
  );
  assert.match(source, /state\.instances\.size === 1/);
  assert.match(source, /cap\.environmentMapperInstanceCount !== 1/);
  assert.match(source, /cap\.environmentMapperCompletedCount !== 1/);
  assert.match(source, /cap\.environmentMapperIsShared !== true/);
  assert.doesNotMatch(source, /cap\.environmentMapperInstanceCount < 2/);
});

test("the single shared environment mapper publishes readiness after both mapping domains complete", async () => {
  const agent = {
    graph: {},
    _environmentMappingState: { instances: new Set(), completed: new Set(), ready: false },
  };
  const mapper = Object.create(EnvironmentMapper.prototype);
  mapper.agent = agent;
  mapper.lastScan = 0;
  mapper.scanInterval = 1;
  mapper.affordanceRegistry = new Map();
  mapper.mapFileSystem = async () => true;
  mapper.mapTools = () => true;
  agent.environmentMapper = mapper;
  agent.metaprocess = { environmentMapper: mapper };
  agent._environmentMappingState.instances.add(mapper);

  assert.equal(await mapper.scanEnvironment(), true);
  assert.equal(agent._environmentMappingReady, true);
  assert.equal(agent._environmentMappingState.instances.size, 1);
  assert.equal(agent._environmentMappingState.completed.size, 1);
  assert.ok(Number.isFinite(agent._environmentMappingReadyAt));
});

test("AgentCore and MetaprocessController share one mapper and boot it before the metabolic loop", async () => {
  const agentCore = await readFile(new URL("../src/agent/AgentCore.js", import.meta.url), "utf8");
  const metaprocess = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8",
  );
  const controllerCreated = agentCore.indexOf("this.metaprocess = new MetaprocessController(this)");
  const mapperShared = agentCore.indexOf("this.environmentMapper = this.metaprocess.environmentMapper");
  const semanticLoad = agentCore.indexOf("await this.semanticDataLoader.loadAll(null, isFreshGraph)");
  const initialScan = agentCore.indexOf("await this.environmentMapper?.scanEnvironment()");
  const metabolicLoop = agentCore.indexOf("this.metabolicLoop = async () =>");
  assert.ok(controllerCreated >= 0 && mapperShared > controllerCreated);
  assert.ok(semanticLoad >= 0 && initialScan > semanticLoad && metabolicLoop > initialScan);
  assert.match(metaprocess, /this\.environmentMapper !== this\.agent\?\.environmentMapper/);
});

test("an incomplete environment scan does not publish readiness and remains retryable", async () => {
  const agent = {
    graph: {},
    _environmentMappingState: { instances: new Set(), completed: new Set(), ready: false },
  };
  const mapper = Object.create(EnvironmentMapper.prototype);
  mapper.agent = agent;
  mapper.lastScan = 0;
  mapper.scanInterval = 1;
  mapper.affordanceRegistry = new Map();
  mapper.mapFileSystem = async () => false;
  mapper.mapTools = () => true;
  agent._environmentMappingState.instances.add(mapper);

  assert.equal(await mapper.scanEnvironment(), false);
  assert.notEqual(agent._environmentMappingReady, true);
  assert.equal(mapper.lastScan, 0);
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
  const evaluate = source.slice(source.indexOf("  evaluateMetrics(options = {}) {"), source.indexOf("  _getBitwiseState()"));
  const baselineIndex = evaluate.indexOf("primeGraphMetricBaseline(this, this.agent.graph)");
  const phaseZeroIndex = evaluate.indexOf("// --- PHASE 0");
  const phaseTwoIndex = evaluate.indexOf("// --- PHASE 2");

  assert.ok(baselineIndex >= 0);
  assert.ok(phaseZeroIndex > baselineIndex);
  assert.ok(phaseTwoIndex > baselineIndex);
  assert.match(source, /this\._metricBaselineInitialized = false/);
});
