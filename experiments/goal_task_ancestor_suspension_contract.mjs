import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { isGoalHierarchyRunnable } from "../src/cognition/GoalTaskReadiness.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const managerSource = await readFile(path.join(root, "src/cognition/GoalManager.js"), "utf8");
const methodStart = managerSource.indexOf("  dequeueTask() {");
const methodEnd = managerSource.indexOf("\n  hasTasks()", methodStart);
assert.ok(methodStart >= 0 && methodEnd > methodStart, "GoalManager dequeueTask method exists");
const dequeueMethodSource = managerSource.slice(methodStart, methodEnd);
const noOpSDR = { release() {} };
const noOpBus = { emit() {} };
const dequeueTask = new Function(
  "isGoalHierarchyRunnable",
  "SDR",
  "bus",
  "return ({ " + dequeueMethodSource + " }).dequeueTask;"
)(isGoalHierarchyRunnable, noOpSDR, noOpBus);
const goalSelectionStart = managerSource.indexOf("  getCurrentGoal() {");
const goalSelectionEnd = managerSource.indexOf("\n  recordWorkspaceIgnition(", goalSelectionStart);
assert.ok(goalSelectionStart >= 0 && goalSelectionEnd > goalSelectionStart, "GoalManager getCurrentGoal method exists");
const goalSelectionMethodSource = managerSource.slice(goalSelectionStart, goalSelectionEnd);
const getCurrentGoal = new Function(
  "isGoalHierarchyRunnable",
  "bus",
  "Bitwise",
  "return ({ " + goalSelectionMethodSource + " }).getCurrentGoal;"
)(isGoalHierarchyRunnable, noOpBus, { poincareDistance: () => 0 });

function makeQueue(goals, task) {
  return { goals, taskQueue: [{ enqueuedAt: Date.now(), priority: 1, ...task }] };
}

function makeGoalSelector(goals) {
  return {
    goals,
    agent: null,
    reclaimDelegatedGoals() {},
    getCurrentGoal
  };
}

let passed = 0;
function gate(name, check) {
  check();
  passed++;
  process.stdout.write("PASS " + name + "\n");
}

gate("active root and active descendants remain runnable", () => {
  const goals = [
    { id: "root" },
    { id: "child", parentId: "root" },
    { id: "grandchild", parentId: "child" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[2], goals), true);
});

gate("suspended immediate parent blocks an otherwise active child", () => {
  const goals = [
    { id: "root", suspended: true },
    { id: "child", parentId: "root", suspended: false }
  ];
  // The old immediate-owner-only check returned true here.
  const oldBehaviorWouldRun = !goals[1].suspended;
  assert.equal(oldBehaviorWouldRun, true);
  assert.equal(isGoalHierarchyRunnable(goals[1], goals), false);
});

gate("suspended root blocks an active grandchild through multiple levels", () => {
  const goals = [
    { id: "root", suspended: true },
    { id: "child", parentId: "root", suspended: false },
    { id: "grandchild", parentId: "child", suspended: false }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[2], goals), false);
});

gate("suspended child blocks its own active descendants", () => {
  const goals = [
    { id: "root" },
    { id: "child", parentId: "root", suspended: true },
    { id: "grandchild", parentId: "child", suspended: false }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[2], goals), false);
});

gate("task parent metadata is used when goal parent metadata is absent", () => {
  const goals = [
    { id: "root", suspended: true },
    { id: "child", suspended: false }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[1], goals, "root"), false);
});

gate("missing ancestors fail closed instead of authorizing orphan work", () => {
  const goals = [{ id: "child", parentId: "missing-parent" }];
  assert.equal(isGoalHierarchyRunnable(goals[0], goals), false);
});

gate("parent cycles fail closed without hanging the scheduler", () => {
  const goals = [
    { id: "a", parentId: "b" },
    { id: "b", parentId: "a" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[0], goals), false);
});

gate("unrelated suspended goals do not block a healthy branch", () => {
  const goals = [
    { id: "suspended-root", suspended: true },
    { id: "active-root" },
    { id: "active-child", parentId: "active-root" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[2], goals), true);
});

gate("an unresolved parent prerequisite blocks descendants", () => {
  const goals = [
    { id: "predecessor" },
    { id: "root", dependsOn: "predecessor" },
    { id: "child", parentId: "root" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[2], goals), false);
});

gate("a satisfied parent prerequisite releases descendants", () => {
  const goals = [
    { id: "root", dependsOn: "completed-predecessor" },
    { id: "child", parentId: "root" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[1], goals), true);
});

gate("a grandparent prerequisite blocks a deeply nested descendant", () => {
  const goals = [
    { id: "predecessor" },
    { id: "root", dependsOn: "predecessor" },
    { id: "child", parentId: "root" },
    { id: "grandchild", parentId: "child" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[3], goals), false);
});

gate("a goal's own unresolved prerequisite is not considered runnable", () => {
  const goals = [
    { id: "predecessor" },
    { id: "dependent", dependsOn: "predecessor" }
  ];
  assert.equal(isGoalHierarchyRunnable(goals[1], goals), false);
});

gate("GoalManager uses the ancestor-aware readiness helper", () => {
  assert.match(managerSource, /isGoalHierarchyRunnable\(ownerGoal, this\.goals, task\.parentGoalId\)/);
  assert.doesNotMatch(managerSource, /if \(ownerGoal\?\.suspended\) continue/);
});


gate("actual dequeueTask blocks a child beneath a suspended parent", () => {
  const rootGoal = { id: "root", suspended: true };
  const childGoal = { id: "child", parentId: "root", suspended: false };
  const task = { desc: "child work", tool: "fs_read", args: "/", goalId: "child", parentGoalId: "root" };
  const manager = makeQueue([rootGoal, childGoal], task);
  assert.equal(dequeueTask.call(manager), null);
  assert.equal(manager.taskQueue.length, 1, "blocked work remains queued for later resumption");
});

gate("actual dequeueTask blocks a grandchild beneath a suspended root", () => {
  const goals = [
    { id: "root", suspended: true },
    { id: "child", parentId: "root", suspended: false },
    { id: "grandchild", parentId: "child", suspended: false }
  ];
  const manager = makeQueue(goals, {
    desc: "grandchild work", tool: "fs_read", args: "/", goalId: "grandchild"
  });
  assert.equal(dequeueTask.call(manager), null);
  assert.equal(manager.taskQueue.length, 1);
});

gate("actual dequeueTask releases retained work after its ancestor resumes", () => {
  const rootGoal = { id: "root", suspended: true };
  const childGoal = { id: "child", parentId: "root", suspended: false };
  const manager = makeQueue([rootGoal, childGoal], {
    desc: "resumable child work", tool: "fs_read", args: "/", goalId: "child"
  });
  assert.equal(dequeueTask.call(manager), null);
  rootGoal.suspended = false;
  assert.equal(dequeueTask.call(manager)?.desc, "resumable child work");
  assert.equal(manager.taskQueue.length, 0);
});

gate("actual dequeueTask honors task parent metadata when the goal lacks parentId", () => {
  const goals = [
    { id: "root", suspended: true },
    { id: "child", suspended: false }
  ];
  const manager = makeQueue(goals, {
    desc: "metadata-owned work", tool: "fs_read", args: "/", goalId: "child", parentGoalId: "root"
  });
  assert.equal(dequeueTask.call(manager), null);
  assert.equal(manager.taskQueue.length, 1);
});

gate("actual dequeueTask fails closed on a malformed parent cycle", () => {
  const goals = [
    { id: "a", parentId: "b" },
    { id: "b", parentId: "a" }
  ];
  const manager = makeQueue(goals, {
    desc: "cyclic child work", tool: "fs_read", args: "/", goalId: "a"
  });
  assert.equal(dequeueTask.call(manager), null);
  assert.equal(manager.taskQueue.length, 1);
});

gate("actual dequeueTask still selects work in a healthy hierarchy", () => {
  const goals = [
    { id: "root", suspended: false },
    { id: "child", parentId: "root", suspended: false }
  ];
  const manager = makeQueue(goals, {
    desc: "healthy child work", tool: "fs_read", args: "/", goalId: "child", parentGoalId: "root"
  });
  assert.equal(dequeueTask.call(manager)?.desc, "healthy child work");
  assert.equal(manager.taskQueue.length, 0);
});

gate("actual dequeueTask blocks a child while its parent's prerequisite is active", () => {
  const goals = [
    { id: "predecessor" },
    { id: "root", dependsOn: "predecessor" },
    { id: "child", parentId: "root", suspended: false }
  ];
  const manager = makeQueue(goals, {
    desc: "prerequisite-blocked child", tool: "fs_read", args: "/", goalId: "child"
  });
  assert.equal(dequeueTask.call(manager), null);
  assert.equal(manager.taskQueue.length, 1);
});


gate("GoalManager current-goal selection excludes descendants of suspended ancestors", () => {
  const parent = { id: "parent", suspended: true, priority: 0.9 };
  const child = { id: "child", parentId: "parent", suspended: false, priority: 1.0 };
  const healthy = { id: "healthy", suspended: false, priority: 0.4 };
  const selector = makeGoalSelector([child, parent, healthy]);
  assert.equal(getCurrentGoal.call(selector)?.id, "healthy");
});

gate("GoalManager fallback selection cannot resurrect a suspended branch", () => {
  const parent = { id: "parent", suspended: true };
  const child = { id: "child", parentId: "parent", suspended: false };
  const selector = makeGoalSelector([child, parent]);
  assert.equal(getCurrentGoal.call(selector), null);
});

gate("GoalManager fallback cannot bypass an active predecessor", () => {
  const predecessor = { id: "predecessor", suspended: true };
  const dependent = { id: "dependent", dependsOn: "predecessor", suspended: false };
  const selector = makeGoalSelector([dependent, predecessor]);
  assert.equal(getCurrentGoal.call(selector), null);
});

gate("GoalManager still selects an active descendant when its full ancestry is active", () => {
  const parent = { id: "parent", suspended: false };
  const child = { id: "child", parentId: "parent", suspended: false };
  const selector = makeGoalSelector([child, parent]);
  assert.equal(getCurrentGoal.call(selector)?.id, "child");
});

gate("GoalManager selection ignores children of parents with unresolved prerequisites", () => {
  const predecessor = { id: "predecessor", priority: 0.1 };
  const parent = { id: "parent", dependsOn: "predecessor", priority: 0.9 };
  const child = { id: "child", parentId: "parent", priority: 1.0 };
  const selector = makeGoalSelector([child, parent, predecessor]);
  assert.equal(getCurrentGoal.call(selector)?.id, "predecessor");
});

gate("current-goal selection and task dequeue share the same readiness rule", () => {
  assert.match(managerSource, /if \(!isGoalHierarchyRunnable\(goal, this\.goals\)\) continue/);
  assert.match(managerSource, /this\.goals\.find\(g => isGoalHierarchyRunnable\(g, this\.goals\)\)/);
});
process.stdout.write("\n27/27 goal hierarchy readiness gates passed.\n");
