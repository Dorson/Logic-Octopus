import test from "node:test";
import assert from "node:assert/strict";
import { collectRuntimeHealthSnapshot } from "../src/agent/RuntimeHealthMonitor.js";
import { registerSelfTestTools } from "../src/tools/SelfTestTools.js";

test("runtime health snapshot reports production metrics without mutating agent state", () => {
  const nodes = new Map([["a", {}], ["b", {}]]);
  const workingMemoryBuffer = ["one", "two"];
  let graphMutationCalls = 0;
  const agent = {
    graph: {
      nodes,
      add() { graphMutationCalls++; },
      removeNode() { graphMutationCalls++; },
    },
    metaprocess: {
      workingMemoryBuffer,
      metrics: {
        entropy: 0.32,
        coherence: 0.81,
        novelty: 0.2,
        curiosity: 0.4,
        load: 0.18,
        efficiency: 0.9,
        surprise: 0.1,
        density: 0.03,
      },
    },
    energy: 0.72,
    fitness: 0.64,
    wisdomScore: 0.57,
    boredom: 0.12,
  };

  const before = {
    graphKeys: [...nodes.keys()],
    workingMemory: [...workingMemoryBuffer],
    graphMutationCalls,
  };
  const snapshot = collectRuntimeHealthSnapshot(agent);

  assert.equal(snapshot.readOnly, true);
  assert.equal(snapshot.status, "healthy");
  assert.equal(snapshot.graphNodeCount, 2);
  assert.equal(snapshot.workingMemoryBufferLength, 2);
  assert.equal(snapshot.metrics.entropy, 0.32);
  assert.equal(snapshot.metrics.coherence, 0.81);
  assert.deepEqual(snapshot.warnings, []);
  assert.deepEqual([...nodes.keys()], before.graphKeys);
  assert.deepEqual(workingMemoryBuffer, before.workingMemory);
  assert.equal(graphMutationCalls, before.graphMutationCalls);
});

test("runtime health snapshot surfaces bounded pressure warnings without side effects", () => {
  const snapshot = collectRuntimeHealthSnapshot({
    graph: { nodes: { size: 50_001 } },
    metaprocess: {
      workingMemoryBuffer: { length: 5_001 },
      metrics: { entropy: 0.99, load: 0.98, efficiency: 0.05 },
    },
  });

  assert.equal(snapshot.status, "warning");
  assert.deepEqual(snapshot.warnings, [
    "GRAPH_NODE_LIMIT_EXCEEDED",
    "WORKING_MEMORY_BUFFER_HIGH",
    "COGNITIVE_LOAD_HIGH",
    "ENTROPY_HIGH",
    "LOW_EFFICIENCY_UNDER_LOAD",
  ]);
});

test("runtime health snapshot handles partially initialized and unavailable agents", () => {
  const partial = collectRuntimeHealthSnapshot({});
  assert.equal(partial.status, "partial");
  assert.equal(partial.graphNodeCount, null);
  assert.equal(partial.metrics.entropy, null);

  const missing = collectRuntimeHealthSnapshot(null);
  assert.equal(missing.status, "unavailable");
  assert.deepEqual(missing.warnings, ["AGENT_UNAVAILABLE"]);
});

test("legacy diagnostic tool names return passive snapshots rather than running a suite", async () => {
  const registered = new Map();
  const forge = {
    agent: {
      graph: { nodes: new Map([["fixture", {}]]) },
      metaprocess: { metrics: { entropy: 0.2, load: 0.1 } },
    },
    _nat(name, fn, description, argsDef, preConditions, postConditions, category) {
      registered.set(name, { fn, description, category });
    },
  };
  registerSelfTestTools(forge);

  for (const name of ["self_test_run", "run_self_diagnostics"]) {
    const tool = registered.get(name);
    assert.equal(typeof tool?.fn, "function");
    assert.equal(tool.category, "TEST");
    const result = JSON.parse(await tool.fn({ mode: "full" }));
    assert.equal(result.readOnly, true);
    assert.equal(result.graphNodeCount, 1);
    assert.equal(result.status, "healthy");
    assert.match(tool.description, /read-only/i);
    assert.match(tool.description, /does not run tests/i);
    assert.doesNotMatch(tool.description, /runs? the full suite|starts? a diagnostic suite/i);
  }
  assert.equal(registered.size, 2);
});
