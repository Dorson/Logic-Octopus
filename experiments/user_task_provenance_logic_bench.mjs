#!/usr/bin/env node
/**
 * Dependency-free UserTaskLedger behavior and source-contract checks.
 * Deliberately avoids importing the full cognition runtime into Node.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { UserTaskLedger } from "../src/cognition/UserTaskLedger.js";

const checks = [];
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    checks.push(name);
  } catch (error) {
    failures.push({ name, message: error?.stack || error?.message || String(error) });
  }
}
function createLedger(options = {}) {
  const authority = Object.freeze(Object.create(null));
  const ledger = new UserTaskLedger(authority, options);
  return {
    ledger,
    issue: activeGoals => ledger.issueTicket(authority, activeGoals),
    authority,
  };
}
const goal = id => ({ id });

await test("ticket issuance requires the unforgeable ingress capability", () => {
  const { ledger, issue } = createLedger();
  assert.equal(ledger.issueTicket({}, []), null);
  const ticket = issue([]);
  assert.ok(ticket);
  assert.equal(Object.isFrozen(ticket), true);
  assert.equal(Object.getPrototypeOf(ticket), null);
  assert.deepEqual(Object.keys(ticket), []);
  assert.equal(ledger.attachGoal({}, goal("goal-a")), false);
  assert.equal(ledger.attachGoal(Object.freeze({ taskId: "user-task:1" }), goal("goal-a")), false);
});

await test("a ticket binds only to an exact adopted goal object", () => {
  const { ledger, issue } = createLedger();
  const activeGoal = goal("goal-a");
  const ticket = issue([activeGoal]);
  assert.equal(ledger.getTaskProvenanceForGoal(activeGoal, [activeGoal]).taskId, null);
  assert.equal(ledger.attachGoal(ticket, "goal-a"), false);
  assert.equal(ledger.attachGoal(ticket, activeGoal), true);
  assert.equal(ledger.finishTurn(ticket, [activeGoal]), true);
  const provenance = ledger.getTaskProvenanceForGoal(activeGoal, [activeGoal]);
  assert.match(provenance.taskId, /^user-task:/);
  assert.deepEqual(provenance.taskIds, [provenance.taskId]);
  assert.equal(Object.isFrozen(provenance), true);
  assert.equal(Object.isFrozen(provenance.taskIds), true);
});

await test("a turn without a goal is closed and cannot attach later", () => {
  const { ledger, issue } = createLedger();
  const ticket = issue([]);
  assert.equal(ledger.finishTurn(ticket, []), true);
  assert.equal(ledger.activeTaskCount, 0);
  assert.equal(ledger.attachGoal(ticket, goal("late-goal")), false);
});

await test("a finished ticket cannot be rebound to another goal", () => {
  const { ledger, issue } = createLedger();
  const firstGoal = goal("goal-a");
  const otherGoal = goal("goal-b");
  const ticket = issue([firstGoal, otherGoal]);
  assert.equal(ledger.attachGoal(ticket, firstGoal), true);
  assert.equal(ledger.finishTurn(ticket, [firstGoal, otherGoal]), true);
  assert.equal(ledger.attachGoal(ticket, otherGoal), false);
  assert.equal(ledger.getTaskProvenanceForGoal(firstGoal, [firstGoal, otherGoal]).taskIds.length, 1);
  assert.equal(ledger.getTaskProvenanceForGoal(otherGoal, [firstGoal, otherGoal]).taskId, null);
});

await test("a shared duplicate goal preserves multiple owners as ambiguous", () => {
  const { ledger, issue } = createLedger();
  const sharedGoal = goal("shared-goal");
  const goals = [sharedGoal];
  const first = issue(goals);
  const second = issue(goals);
  assert.equal(ledger.attachGoal(first, sharedGoal), true);
  assert.equal(ledger.attachGoal(second, sharedGoal), true);
  ledger.finishTurn(first, goals);
  ledger.finishTurn(second, goals);
  const provenance = ledger.getTaskProvenanceForGoal(sharedGoal, goals);
  assert.equal(provenance.taskId, null);
  assert.equal(provenance.taskIds.length, 2);
  assert.notEqual(provenance.taskIds[0], provenance.taskIds[1]);
});

await test("child goals inherit through exact live parent and child objects", () => {
  const { ledger, issue } = createLedger();
  const parent = goal("parent");
  const child = goal("child");
  const ticket = issue([parent, child]);
  assert.equal(ledger.attachGoal(ticket, parent), true);
  ledger.finishTurn(ticket, [parent, child]);
  assert.equal(ledger.inheritGoalBindings(parent, child, [parent, child]), true);
  const childProvenance = ledger.getTaskProvenanceForGoal(child, [parent, child]);
  assert.ok(childProvenance.taskId);
});

await test("removing a parent does not end a task while an inherited child survives", () => {
  const { ledger, issue } = createLedger();
  const parent = goal("parent");
  const child = goal("child");
  const ticket = issue([parent, child]);
  ledger.attachGoal(ticket, parent);
  ledger.finishTurn(ticket, [parent, child]);
  ledger.inheritGoalBindings(parent, child, [parent, child]);
  const childTaskId = ledger.getTaskProvenanceForGoal(child, [parent, child]).taskId;
  ledger.sweep([child]);
  assert.equal(ledger.getTaskProvenanceForGoal(child, [child]).taskId, childTaskId);
  assert.equal(ledger.activeTaskCount, 1);
});

await test("removing the final child closes the task", () => {
  const { ledger, issue } = createLedger();
  const parent = goal("parent");
  const child = goal("child");
  const ticket = issue([parent, child]);
  ledger.attachGoal(ticket, parent);
  ledger.finishTurn(ticket, [parent, child]);
  ledger.inheritGoalBindings(parent, child, [parent, child]);
  ledger.sweep([]);
  assert.equal(ledger.activeTaskCount, 0);
  assert.deepEqual(ledger.getTaskProvenanceForGoal(child, []).taskIds, []);
});

await test("a reloaded goal with the same ID cannot inherit stale identity", () => {
  const { ledger, issue } = createLedger();
  const oldGoal = goal("reloaded-id");
  const ticket = issue([oldGoal]);
  ledger.attachGoal(ticket, oldGoal);
  ledger.finishTurn(ticket, [oldGoal]);
  const replacementGoal = goal("reloaded-id");
  assert.equal(ledger.getTaskProvenanceForGoal(replacementGoal, [replacementGoal]).taskId, null);
  assert.equal(ledger.activeTaskCount, 0);
});

await test("separate queued user tickets cannot cross-associate", () => {
  const { ledger, issue } = createLedger();
  const goalA = goal("goal-a");
  const goalB = goal("goal-b");
  const goals = [goalA, goalB];
  const first = issue(goals);
  const second = issue(goals);
  ledger.attachGoal(first, goalA);
  ledger.attachGoal(second, goalB);
  ledger.finishTurn(first, goals);
  ledger.finishTurn(second, goals);
  const a = ledger.getTaskProvenanceForGoal(goalA, goals);
  const b = ledger.getTaskProvenanceForGoal(goalB, goals);
  assert.ok(a.taskId && b.taskId);
  assert.notEqual(a.taskId, b.taskId);
});

await test("tickets from one ledger are not trusted by another", () => {
  const a = createLedger();
  const b = createLedger();
  const ticket = a.issue([]);
  assert.equal(b.ledger.attachGoal(ticket, goal("goal-a")), false);
  assert.equal(a.ledger.activeTaskCount, 1);
  assert.equal(b.ledger.activeTaskCount, 0);
});

await test("per-goal owner cap fails closed", () => {
  const { ledger, issue } = createLedger({ maxTasksPerGoal: 1 });
  const sharedGoal = goal("goal-a");
  const goals = [sharedGoal];
  const first = issue(goals);
  const second = issue(goals);
  assert.equal(ledger.attachGoal(first, sharedGoal), true);
  assert.equal(ledger.attachGoal(second, sharedGoal), false);
  ledger.finishTurn(first, goals);
  ledger.finishTurn(second, goals);
  assert.equal(ledger.getTaskProvenanceForGoal(sharedGoal, goals).taskIds.length, 1);
  assert.equal(ledger.activeTaskCount, 1);
});

await test("active-ticket cap is bounded and freed after reconciliation", () => {
  const { ledger, issue } = createLedger({ maxActiveTasks: 2 });
  const firstGoal = goal("goal-a");
  const first = issue([firstGoal]);
  ledger.attachGoal(first, firstGoal);
  ledger.finishTurn(first, [firstGoal]);
  const second = issue([]);
  assert.equal(issue([]), null);
  ledger.finishTurn(second, []);
  ledger.sweep([]);
  assert.equal(ledger.activeTaskCount, 0);
  assert.ok(issue([]));
});

await test("selector reads trusted task ownership separately from producer source", async () => {
  const selector = await readFile(path.join(process.cwd(), "src/cognition/AutonomousThoughtSelector.js"), "utf8");
  const ledgerSource = await readFile(path.join(process.cwd(), "src/cognition/UserTaskLedger.js"), "utf8");
  assert.match(ledgerSource, /#ticketRecords\s*=\s*new WeakMap\(\)/);
  assert.match(ledgerSource, /#ingressAuthority/);
  assert.match(ledgerSource, /Object\.freeze\(Object\.create\(null\)\)/);
  assert.match(selector, /taskLedger\.getTaskProvenanceForGoal\(taskGoal, activeGoals\)/);
  assert.match(selector, /taskIds:\s*Object\.freeze\(taskIds\)/);
  assert.match(selector, /taskId:\s*taskProvenance\.taskId/);
  assert.doesNotMatch(selector, /taskId:\s*cand\./);
  assert.match(selector, /"AUTONOMOUS",\s*"ACTIVE_GOAL",\s*currentGoal\)/);
  assert.doesNotMatch(selector, /"USER_TASK"/);
});

await test("AgentCore tickets originate at user ingress and finish every turn", async () => {
  const source = await readFile(path.join(process.cwd(), "src/agent/AgentCore.js"), "utf8");
  assert.match(source, /#userTaskIngressAuthority/);
  assert.match(source, /new UserTaskLedger\(this\.#userTaskIngressAuthority\)/);
  assert.match(source, /issueTicket\(this\.#userTaskIngressAuthority,\s*this\.goalManager\?\.goals\)/);
  assert.match(source, /taskTicket,\s*resolve:\s*resolveTurn/);
  assert.match(source, /_processUserTurn\(queuedTurn\.text,\s*queuedTurn\.taskTicket\)/);
  assert.match(source, /finishTurn\(taskTicket,\s*this\.goalManager\?\.goals\)/);
});

await test("only the user-origin HTN adoption path receives the ticket", async () => {
  const source = await readFile(path.join(process.cwd(), "src/engine/ReasoningEngine.js"), "utf8");
  assert.match(source, /async process\(txt, options = \{\}, context = null, userTaskTicket = null\)/);
  assert.match(source, /_processInternal\(txt, options, context, userTaskTicket\)/);
  assert.match(source, /gm\.addGoal\(txt,\s*1\.0,\s*null,\s*null,\s*null,\s*null,\s*"OPEN_MINDED",\s*null,\s*userTaskTicket\)/);
  assert.doesNotMatch(source, /addGoal\(debugGoalDesc,[\s\S]{0,80}userTaskTicket/);
});

await test("GoalManager attaches exact goal objects and inherits only live parent relations", async () => {
  const source = await readFile(path.join(process.cwd(), "src/cognition/GoalManager.js"), "utf8");
  assert.match(source, /userTaskTicket\s*=\s*null/);
  assert.match(source, /userTaskLedger\?\.attachGoal\(userTaskTicket,\s*g\)/);
  assert.match(source, /userTaskLedger\?\.attachGoal\(userTaskTicket,\s*createdGoal\)/);
  assert.match(source, /userTaskLedger\?\.inheritGoalBindings\(parentGoal,\s*g,\s*this\.goals\)/);
  assert.match(source, /userTaskLedger\?\.inheritGoalBindings\(parentGoal,\s*createdGoal,\s*this\.goals\)/);
}));

const sourceBytes = await readFile(path.join(process.cwd(), "src/cognition/UserTaskLedger.js"));
const report = {
  status: failures.length === 0 ? "PASS" : "FAIL",
  testType: "UserTaskLedger behavior plus static AgentCore, ReasoningEngine, GoalManager and selector contracts",
  checksPassed: checks.length,
  failures,
  checks,
  sourceSha256: createHash("sha256").update(sourceBytes).digest("hex"),
  limitations: [
    "This test does not run the full AgentCore reasoning stack end-to-end.",
    "Tickets identify live goal ownership only; they do not prove consent, admissibility, safety approval, or interrupt authority.",
    "Task provenance is session-scoped and is not restored from persisted goal text."
  ]
};
console.log(JSON.stringify(report, null, 2));
if (report.status !== "PASS") process.exitCode = 1;
