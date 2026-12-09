import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { TOOL_CAPABILITY_ALIASES, buildToolSearchProfile } from "../src/engine/ToolCapabilityAliases.js";
import {
  groundToolArguments,
  requiresGroundedToolArguments,
  clarificationForTool
} from "../src/engine/ToolArgumentGrounder.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const toolFiles = [
  "src/tools/LogicTools.js",
  "src/tools/SwarmTools.js",
  "src/tools/GoalPlannerTools.js"
];
const sources = await Promise.all(toolFiles.map(file => readFile(path.join(root, file), "utf8")));
const registered = new Set();
for (const source of sources) {
  for (const match of source.matchAll(/forge\._nat\(\s*["']([^"']+)["']/g)) {
    registered.add(match[1]);
  }
}

let passed = 0;
function gate(name, check) {
  check();
  passed += 1;
  process.stdout.write("PASS " + name + "\n");
}

gate("every capability alias is attached to a real registered tool", () => {
  for (const tool of Object.keys(TOOL_CAPABILITY_ALIASES)) {
    assert.ok(registered.has(tool), "unregistered capability alias: " + tool);
  }
});

gate("episodic recall aliases resolve to the actual bit_recall_memory tool", () => {
  assert.ok(registered.has("bit_recall_memory"));
  assert.ok(!Object.hasOwn(TOOL_CAPABILITY_ALIASES, "memory_recall"));
  const profile = buildToolSearchProfile("bit_recall_memory", {
    desc: "Retrieves relevant historical memories from long-term storage"
  });
  assert.match(profile, /earlier discussions|past discussion retrieval|project direction/i);
});

gate("abductive routing extracts the observed effect", () => {
  assert.equal(groundToolArguments("bit_abductive_reason",
    "Find the most plausible cause of a pressure drop by tracing causal links backward from the observed effect."),
    "pressure drop");
  assert.equal(groundToolArguments("bit_abductive_reason",
    "Work backward from the unexpected pressure loss to infer the most plausible explanation for it."),
    "unexpected pressure loss");
  assert.equal(groundToolArguments("bit_abductive_reason",
    "A pressure reading fell unexpectedly. Starting from that effect, work toward the most likely upstream explanation."),
    "pressure reading fell unexpectedly");
});

gate("swarm delta routing extracts the shared concept", () => {
  assert.equal(groundToolArguments("bit_swarm_delta",
    "Compare what other active nodes know about distributed consensus protocols with what this local instance knows."),
    "distributed consensus protocols");
  assert.equal(groundToolArguments("bit_swarm_delta",
    "Contrast this node's understanding of distributed voting protocols with the collective knowledge held by its peers."),
    "distributed voting protocols");
  assert.equal(groundToolArguments("bit_swarm_delta",
    "What differs between the other running nodes' understanding of replicated voting and the local graph?"),
    "replicated voting");
});

gate("episodic recall receives the specific historical topic", () => {
  assert.equal(groundToolArguments("bit_recall_memory",
    "Bring forward memories of earlier discussions in which I explained the project direction."),
    "project direction");
  assert.equal(groundToolArguments("bit_recall_memory",
    "Bring back the earlier conversations where I laid out the product direction."),
    "product direction");
  assert.equal(groundToolArguments("bit_recall_memory",
    "In which earlier meeting or chat did I set out the main reason for the product?"),
    "main reason for the product");
});

gate("plan adaptation receives the actual blocker or changed prerequisite", () => {
  assert.equal(groundToolArguments("plan_adapt",
    "Rework active subgoals after newly discovered friction changes the dependencies."),
    "newly discovered friction changes the dependencies");
  assert.equal(groundToolArguments("plan_adapt",
    "Reorganize the active tasks after the prerequisites have shifted and blockers emerged."),
    "prerequisites have shifted and blockers emerged");
  assert.equal(groundToolArguments("plan_adapt",
    "Reorder the remaining work after we discovered that one prerequisite no longer holds."),
    "one prerequisite no longer holds");
});

gate("Jaccard execution requires two explicit, distinct graph concepts", () => {
  assert.equal(groundToolArguments("bit_jaccard",
    "Compare concepts Alpha and Beta using intersection over union."), "Alpha | Beta");
  assert.equal(groundToolArguments("bit_jaccard",
    "Estimate how much two conceptual representations overlap by using intersection divided by union."), null);
  assert.equal(groundToolArguments("bit_jaccard",
    "For concepts X and Y, quantify their common share relative to the total distinct information they contain."), null);
});

gate("mandatory specialist input is never fabricated", () => {
  for (const tool of ["bit_abductive_reason", "bit_swarm_delta", "bit_jaccard"]) {
    assert.equal(groundToolArguments(tool, "Please do the specialist operation."), null);
    assert.ok(requiresGroundedToolArguments(tool));
    assert.ok(clarificationForTool(tool).length > 10);
  }
  assert.equal(requiresGroundedToolArguments("plan_status"), false);
});

const actionSource = await readFile(path.join(root, "src/engine/ActionStreamEngine.js"), "utf8");
const semanticSource = await readFile(path.join(root, "experiments/semantic_fallback_browser_ab.mjs"), "utf8");
const goalManagerSource = await readFile(path.join(root, "src/cognition/GoalManager.js"), "utf8");

gate("ActionStreamEngine abstains rather than dispatching missing required arguments", () => {
  assert.match(actionSource, /groundToolArguments\(chosenTool, text\)/);
  assert.match(actionSource, /requiresGroundedToolArguments\(chosenTool\) && !groundedArgs/);
  assert.match(actionSource, /intendedTool:\s*chosenTool/);
  assert.match(actionSource, /clarificationPrompt:\s*clarificationForTool\(chosenTool\)/);
});

gate("semantic fallback benchmark targets the real registered recall tool", () => {
  assert.match(semanticSource, /expectedTool:\s*"bit_recall_memory"/);
  assert.doesNotMatch(semanticSource, /expectedTool:\s*"memory_recall"/);
  assert.match(semanticSource, /candidateDoesNotDispatchMissingSpecialistArguments/);
});

gate("GoalManager persists, exposes, deduplicates, and clears clarification state", () => {
  assert.match(goalManagerSource, /_recordToolClarification\(goalId, proposal/);
  assert.match(goalManagerSource, /pendingClarifications: Array\.isArray\(g\.pendingClarifications\)/);
  assert.match(goalManagerSource, /getPendingClarifications\(\)/);
  assert.match(goalManagerSource, /grounded\?\.needsClarification/);
  assert.match(goalManagerSource, /ownerGoal\.pendingClarifications = remaining/);
  assert.match(goalManagerSource, /taskMetadata\.parentGoalId/);
  const taskPushIndex = goalManagerSource.indexOf("this.taskQueue.push(task);");
  const clearAfterPushIndex = goalManagerSource.indexOf("clearMatchingClarification();", taskPushIndex);
  assert.ok(taskPushIndex >= 0 && clearAfterPushIndex > taskPushIndex,
    "only clear a pending clarification after the executable task is admitted");
  assert.match(goalManagerSource, /clearMatchingClarification\(\);[\s\S]*?return;/,
    "an already-admitted duplicate task may also clear a stale clarification");
  assert.match(goalManagerSource, /type: "WARN",[\s\S]*?paused before/);
});

process.stdout.write("\n11/11 tool argument, capability, and clarification lifecycle gates passed.\n");
