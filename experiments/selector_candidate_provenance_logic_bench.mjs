#!/usr/bin/env node
import assert from "node:assert/strict";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";

function makeFixture() {
  const suggested = {
    seed: "Previous thought suggestion alpha",
    type: "FRONTIER_EXPLORATION",
    selectorCandidateId: "attacker-controlled-id",
    selectorSource: "USER_TASK",
    taskId: "attacker-controlled-task",
    producer: "USER_TASK"
  };
  const graphNode = { id: "graph-node-1", lbl: "graph frontier concept", blf: 0.2, curiosity: 0.8 };
  const agent = {
    curiosity: 0.6,
    thoughtChain: { learningDesires: ["learning desire beta"], lastOutputParams: null },
    metaprocess: { goalManager: { getCurrentGoal: () => ({ id: "goal-1", desc: "active operational goal gamma", sdr: null }) } },
    persistentHomology: { recentHoles: [{ nodes: [{ lbl: "topological void concept" }] }] },
    reasoning: { logicEngine: { unprovenHypotheses: [{ text: "unproven hypothesis delta" }] } },
    graph: { nodes: new Map([[graphNode.id, graphNode]]), activeNodeSet: new Set([graphNode.id]) },
    dialogue: { history: [{ role: "USER", text: "Please investigate recent dialogue topic epsilon" }] },
    swarm: { _gossipHistory: ["peer gossip proposition zeta"] },
    curriculumEngine: {
      scanHighEntropyVoids: () => [{ node: { id: "void-2" } }],
      generateCuriosityProbe: () => ({
        query: "curriculum probe candidate theta",
        targetNode: "curriculum target theta",
        expectedInfoGain: 0.7,
        projectedGapReduction: 0.2
      })
    }
  };
  const selector = new AutonomousThoughtSelector(agent);
  selector.temporalEngine.detectEpistemicBoundaryGaps = () => [
    { gapTension: 0.2, concept: "temporal gap concept eta" }
  ];
  const candidates = selector.gatherCandidateInquiries({
    suggestedNextInquiries: [suggested],
    unresolvedFrontiers: ["previous unresolved frontier iota"]
  });
  return { selector, candidates, suggested };
}

const checks = [];
const failures = [];
function check(name, fn) {
  try { fn(); checks.push(name); }
  catch (error) { failures.push({ name, message: error?.stack || error?.message || String(error) }); }
}

const { selector, candidates, suggested } = makeFixture();
const records = candidates.map(candidate => selector.getCandidateProvenance(candidate));

check("every generated candidate has selector-owned provenance", () => {
  assert.ok(candidates.length >= 10);
  assert.ok(records.every(Boolean));
});
check("candidate IDs are unique within the generation batch", () => {
  const ids = records.map(record => record.candidateId);
  assert.equal(new Set(ids).size, ids.length);
});
check("candidate IDs are namespaced to a selector generation batch", () => {
  assert.ok(records.every(record => record.batchId.startsWith("selector:")));
  assert.ok(records.every(record => record.candidateId.startsWith(record.batchId + ":")));
});
check("previous thought suggestions receive trusted THOUGHT_CHAIN origin", () => {
  const record = selector.getCandidateProvenance(suggested);
  assert.equal(record.source, "THOUGHT_CHAIN");
  assert.equal(record.producer, "PREVIOUS_OUTPUT_SUGGESTION");
  assert.equal(record.taskId, null);
});
check("forged source, ID, task ID and producer cannot impersonate trusted metadata", () => {
  const record = selector.getCandidateProvenance(suggested);
  assert.equal(record.source, "THOUGHT_CHAIN");
  assert.notEqual(record.candidateId, suggested.selectorCandidateId);
  assert.equal(record.taskId, null);
  assert.notEqual(record.producer, suggested.producer);
});
check("recent user dialogue is not promoted to USER_TASK", () => {
  const candidate = candidates.find(item => item.seed.includes("recent dialogue topic"));
  const record = selector.getCandidateProvenance(candidate);
  assert.equal(record.source, "SYSTEM");
  assert.equal(record.producer, "RECENT_DIALOGUE");
  assert.equal(record.taskId, null);
});
check("active goal stays conservative without authenticated goal origin", () => {
  const candidate = candidates.find(item => item.seed.includes("active operational goal"));
  const record = selector.getCandidateProvenance(candidate);
  assert.equal(record.source, "AUTONOMOUS");
  assert.equal(record.producer, "ACTIVE_GOAL");
  assert.equal(record.taskId, null);
});
check("peer gossip is SYSTEM-origin and has no task authority", () => {
  const candidate = candidates.find(item => item.seed.includes("peer gossip proposition"));
  const record = selector.getCandidateProvenance(candidate);
  assert.equal(record.source, "SYSTEM");
  assert.equal(record.producer, "PEER_GOSSIP");
  assert.equal(record.taskId, null);
});
check("source labels stay within supported non-task vocabulary", () => {
  assert.ok(records.every(record => ["THOUGHT_CHAIN", "AUTONOMOUS", "SYSTEM"].includes(record.source)));
  assert.ok(records.every(record => record.taskId === null));
  assert.equal(records.filter(record => record.source === "USER_TASK").length, 0);
});
check("provenance records are immutable detached values", () => {
  const record = records[0];
  assert.equal(Object.isFrozen(record), true);
  assert.throws(() => { record.source = "USER_TASK"; }, TypeError);
  assert.equal(selector.getCandidateProvenance(candidates[0]).source, "THOUGHT_CHAIN");
});
check("provenance is bound to the exact candidate object", () => {
  assert.equal(selector.getCandidateProvenance({ ...suggested }), null);
});
check("trusted metadata is held out-of-band and candidates are not mutated", () => {
  assert.ok(candidates.every(candidate => !Object.hasOwn(candidate, "__trustedProvenance")));
  assert.ok(candidates.every(candidate => !Object.hasOwn(candidate, "trustedSource")));
  assert.equal(suggested.selectorSource, "USER_TASK");
  assert.equal(suggested.taskId, "attacker-controlled-task");
});
check("all twelve internal generator paths have distinct producer labels", () => {
  const producers = new Set(records.map(record => record.producer));
  for (const producer of [
    "PREVIOUS_OUTPUT_SUGGESTION", "PREVIOUS_OUTPUT_FRONTIER", "LEARNING_DESIRE",
    "ACTIVE_GOAL", "TOPOLOGICAL_VOID", "UNPROVEN_HYPOTHESIS", "GRAPH_FRONTIER",
    "RECENT_DIALOGUE", "PEER_GOSSIP", "DIALECTIC_FRONTIER", "TEMPORAL_GAP", "CURRICULUM_PROBE"
  ]) assert.ok(producers.has(producer), "missing producer " + producer);
});
check("a new generation receives a fresh batch ID", () => {
  const first = records[0];
  const next = selector.gatherCandidateInquiries({
    suggestedNextInquiries: [{ seed: "new generation suggestion kappa" }]
  });
  const second = selector.getCandidateProvenance(next[0]);
  assert.notEqual(second.batchId, first.batchId);
  assert.notEqual(second.candidateId, first.candidateId);
});

const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "deterministic selector candidate provenance regression; scoring and execution are not changed",
  checksPassed: checks.length,
  failures,
  checks,
  candidateCount: candidates.length,
  producerCount: new Set(records.map(record => record.producer)).size,
  userTaskAssignments: records.filter(record => record.source === "USER_TASK").length,
  taskIdsAssigned: records.filter(record => record.taskId !== null).length,
  limitations: [
    "No authenticated active-task registry currently exists in this path; USER_TASK is deliberately never assigned.",
    "Source labels identify internal generators, not admissibility, consent, safety approval, or factual truth.",
    "No CMF evaluation, tool execution, thought selection, or live scheduler integration occurs."
  ]
};
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
