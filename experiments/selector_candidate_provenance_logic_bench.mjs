#!/usr/bin/env node
/**
 * Static source-contract checks. Runtime behavior is covered by the real
 * Chromium regression so Node does not import the full cognition runtime or
 * inherit unrelated module-level event-loop handles.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const source = await readFile(
  path.join(process.cwd(), "src/cognition/AutonomousThoughtSelector.js"),
  "utf8"
);
const checks = [];
const failures = [];
function check(name, fn) {
  try { fn(); checks.push(name); }
  catch (error) { failures.push({ name, message: error?.stack || error?.message || String(error) }); }
}

const gatherStart = source.indexOf("gatherCandidateInquiries(previousOutputParams = null)");
const gatherEnd = source.indexOf("evaluateCandidateInquiries(candidates", gatherStart);
const gather = gatherStart >= 0 && gatherEnd > gatherStart
  ? source.slice(gatherStart, gatherEnd)
  : "";

check("candidate provenance is held in an internal WeakMap", () => {
  assert.match(source, /#candidateProvenance\s*=\s*new WeakMap\(\)/);
  assert.match(source, /#candidateProvenance\.set\(cand,\s*Object\.freeze\(/);
  assert.match(source, /getCandidateProvenance\(candidate\)/);
  assert.match(source, /#candidateProvenance\.get\(candidate\)/);
});
check("candidate batch identifiers are monotonic BigInt values", () => {
  assert.match(source, /#candidateBatchSequence\s*=\s*0n/);
  assert.match(source, /#candidateBatchSequence\s*\+=\s*1n/);
  assert.match(source, /const candidateId\s*=/);
});
check("candidate identity and batch index are assigned by the selector", () => {
  assert.match(gather, /const candidateIndex = candidates\.length/);
  assert.match(gather, /candidateId\s*=/);
  assert.match(gather, /taskId:\s*taskProvenance\.taskId/);
  assert.match(gather, /taskIds:\s*Object\.freeze\(taskIds\)/);
});
check("all candidate producers receive a fixed internal source and producer tag", () => {
  const matches = [...gather.matchAll(/,\s*"(THOUGHT_CHAIN|AUTONOMOUS|SYSTEM)",\s*"([A-Z_]+)"(?:,\s*currentGoal)?\);/g)];
  assert.equal(matches.length, 12, "expected exactly twelve provenance-labelled generator paths");
  const expected = new Set([
    "PREVIOUS_OUTPUT_SUGGESTION", "PREVIOUS_OUTPUT_FRONTIER", "LEARNING_DESIRE",
    "ACTIVE_GOAL", "TOPOLOGICAL_VOID", "UNPROVEN_HYPOTHESIS", "GRAPH_FRONTIER",
    "RECENT_DIALOGUE", "PEER_GOSSIP", "DIALECTIC_FRONTIER", "TEMPORAL_GAP", "CURRICULUM_PROBE"
  ]);
  assert.deepEqual(new Set(matches.map(match => match[2])), expected);
});
check("candidate fields cannot forge trusted provenance", () => {
  assert.doesNotMatch(gather, /source:\s*cand\./);
  assert.doesNotMatch(gather, /producer:\s*cand\./);
  assert.doesNotMatch(gather, /taskId:\s*cand\./);
  assert.match(gather, /source,\s*producer/);
});
check("USER_TASK is not granted by selector heuristics", () => {
  assert.doesNotMatch(gather, /"USER_TASK"/);
  assert.match(gather, /taskLedger\?\.getTaskProvenanceForGoal/);
  assert.match(gather, /getTaskProvenanceForGoal\(taskGoal, activeGoals\)/);
});
check("the provenance helper does not mutate or freeze candidate objects", () => {
  assert.match(gather, /this\.#candidateProvenance\.set\(cand/);
  assert.doesNotMatch(gather, /Object\.assign\(cand|Object\.freeze\(cand|cand\.(?:source|producer|taskId|candidateId)\s*=/);
});

const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "static selector candidate provenance contract; real behavior is exercised in Chromium",
  checksPassed: checks.length,
  failures,
  checks,
  expectedProducerPaths: 12,
  userTaskSourceAssignmentsAllowed: false,
  trustedTaskOwnershipMetadataEnabled: true,
  sourceSha256: createHash("sha256").update(source).digest("hex"),
  limitations: [
    "Static checks do not prove the runtime mapping; see the separate Chromium regression.",
    "Provenance does not provide admissibility, consent, active-task authority, or permission to interrupt."
  ]
};
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
