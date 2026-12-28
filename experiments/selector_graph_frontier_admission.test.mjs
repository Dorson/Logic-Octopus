import test from "node:test";
import assert from "node:assert/strict";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { GraphManager } from "../src/memory/GraphManager.js";
import { SDR } from "../src/core/structs.js";

// Baseline characterization, not a desired-behavior assertion. This test pins
// the current admission/scoring path so a narrowly scoped follow-up can prove
// that it stops treating a disconnected lexical node as causal work.
test("characterization: an isolated low-belief graph node becomes a CAUSAL_TEST above the useful-work threshold", t => {
  const graph = new GraphManager();
  const contextSDR = SDR.simHash("general system reasoning and evidence");
  const node = graph.add("promulgate", 0.50);
  node.blf = 0.50;
  node.fam = 32;
  node.curiosity = 0.10;

  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
  };
  const agent = {
    graph,
    ctxSDR: contextSDR,
    curiosity: 0.10,
    thoughtChain: { learningDesires: [], lastOutputParams: null },
    metaprocess: { goalManager },
  };
  const selector = new AutonomousThoughtSelector(agent, {
    minUsefulWorkThreshold: 0.32,
  });

  t.after(() => {
    selector.destroy();
    graph.destroy();
    SDR.release(contextSDR);
  });

  // GraphManager created a leaf with no relations and no supporting neighbors.
  assert.deepEqual(node.oIds, []);
  assert.deepEqual(node.oNames, []);
  assert.deepEqual(node.oRels, []);
  assert.equal(graph.nodes.size, 1);

  const candidates = selector.gatherCandidateInquiries();
  const candidate = candidates.find(item => item.node?.id === node.id);
  assert.ok(candidate, "the isolated graph leaf should appear in the candidate batch");
  assert.equal(candidate.type, "CAUSAL_TEST");
  assert.equal(
    candidate.seed,
    "Deduce relational principles and causal constraints of promulgate",
  );

  const provenance = selector.getCandidateProvenance(candidate);
  assert.equal(provenance?.source, "AUTONOMOUS");
  assert.equal(provenance?.producer, "GRAPH_FRONTIER");

  const [scored] = selector.evaluateCandidateInquiries([candidate], contextSDR);
  assert.ok(scored);
  assert.equal(scored.validationSampleCount, 0);
  assert.equal(scored.verificationYield, 0.4);
  assert.ok(
    scored.explorationBonus > 1.2 && scored.explorationBonus < 1.23,
    "a type with no authenticated outcomes receives the global exploration prior",
  );
  assert.equal(scored.goalAlignment, 0.2);
  assert.equal(scored.taskContextAlignment, 0);
  assert.ok(
    scored.compositeScore > selector.minUsefulWorkThreshold,
    "the isolated leaf clears the active useful-work threshold despite having no relation evidence",
  );
});
