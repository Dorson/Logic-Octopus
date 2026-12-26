import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  deriveSubgoalPriority,
  MAX_GOAL_PRIORITY,
  SUBGOAL_PRIORITY_MARGIN,
} from "../src/cognition/GoalPriorityPolicy.js";

test("subgoal priority preserves ordering without multiplying parent urgency", () => {
  assert.equal(deriveSubgoalPriority(0.72), 0.77);
  assert.equal(deriveSubgoalPriority(0.4), 0.45);
  assert.equal(deriveSubgoalPriority(0.98), 1.0);
  assert.equal(deriveSubgoalPriority(1.72), 1.0);
  assert.equal(deriveSubgoalPriority(-2), SUBGOAL_PRIORITY_MARGIN);
  assert.equal(deriveSubgoalPriority(Number.NaN), 0.55);
  assert.equal(MAX_GOAL_PRIORITY, 1.0);
});

test("repeated hierarchy levels remain bounded and cannot escalate above 1.0", () => {
  let priority = 0.72;
  const levels = [];
  for (let depth = 0; depth < 12; depth++) {
    priority = deriveSubgoalPriority(priority);
    levels.push(priority);
  }
  assert.ok(levels.every((value) => Number.isFinite(value) && value >= 0 && value <= 1));
  assert.equal(levels.at(0), 0.77);
  assert.equal(levels.at(-1), 1.0);
});

test("GoalManager uses bounded child priority and only enqueues admitted local subgoals", async () => {
  const source = await readFile(
    new URL("../src/cognition/GoalManager.js", import.meta.url),
    "utf8"
  );
  assert.match(source, /import \{ deriveSubgoalPriority \} from "\.\/GoalPriorityPolicy\.js"/);
  assert.match(source, /const subgoalPriority = deriveSubgoalPriority\(goal\.priority\)/);
  assert.doesNotMatch(source, /goal\.priority\s*\+\s*1/);

  const localStart = source.indexOf("const sgId = await this.addGoal(", source.indexOf("async decompose(goalId)"));
  const localEnd = source.indexOf("bus.emit(\"SYS_LOG\"", localStart);
  const localBlock = source.slice(localStart, localEnd);
  const admittedIf = localBlock.indexOf("if (sgId)");
  const enqueue = localBlock.indexOf("this.enqueueTask(subTaskDesc");
  assert.ok(admittedIf >= 0);
  assert.ok(enqueue > admittedIf, "local task enqueue must occur only after a goal ID is returned");

  const selectStart = source.indexOf("const admittedGoalId = await this.addGoal(goalDesc, dynamicPriority)");
  const selectEnd = source.indexOf("// Ground into actionable causal tool sequence immediately", selectStart);
  const selectBlock = source.slice(selectStart, selectEnd);
  assert.match(selectBlock, /if \(!admittedGoalId\)\s*\{\s*\/\/ A capacity-rejected candidate/s);
  assert.match(selectBlock, /return false;/);
});

test("proactive Metaprocess work is enqueued only after goal admission", async () => {
  const source = await readFile(
    new URL("../src/cognition/MetaprocessManager.js", import.meta.url),
    "utf8"
  );
  const start = source.indexOf("const newGId = await this.goalManager.addGoal(proactive.desc");
  const end = source.indexOf('}, "Proactive Goal Grounding")', start);
  const block = source.slice(start, end);
  assert.match(block, /if \(newGId\)/);
  assert.ok(block.indexOf("this.goalManager.enqueueTask") > block.indexOf("if (newGId)"));
});

test("curiosity work is enqueued and logged only after asynchronous goal admission", async () => {
  const source = await readFile(
    new URL("../src/agent/CognitionManager.js", import.meta.url),
    "utf8"
  );
  const admissionStart = source.indexOf("_identifyLogicalGaps() {");
  const admissionEnd = source.indexOf("\n  _generateHypothesis()", admissionStart);
  assert.ok(admissionStart >= 0 && admissionEnd > admissionStart,
    "the exact curiosity-gap admission method must be found");
  const block = source.slice(admissionStart, admissionEnd);

  assert.match(block, /this\._curiosityGapAdmissionPending = true/);
  assert.match(block, /Promise\.resolve\(\)\s*\.then\(\(\) => goalManager\.addGoal/);
  assert.match(block, /drive:\s*"internal_curiosity_gap"/);
  assert.match(block, /\.then\(\(admittedGoalId\) => \{/);
  assert.match(block, /if \(!admittedGoalId\) return;/);
  assert.ok(block.indexOf("groundGoalToAction") > block.indexOf("if (!admittedGoalId) return;"));
  assert.ok(block.indexOf("enqueueTask") > block.indexOf("if (!admittedGoalId) return;"));
  assert.match(block, /\.finally\(\(\) => \{\s*this\._curiosityGapAdmissionPending = false;\s*\}\)/,
    "success and rejection must both release the pending-admission guard");
  assert.doesNotMatch(block, /a\.curiosity\s*=\s*Math\.min\(1,\s*a\.curiosity\s*\+\s*0\.1\)/,
    "admission must not reward curiosity before investigation or learning");
});
