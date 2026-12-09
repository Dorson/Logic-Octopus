import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { isGoalHierarchyRunnable } from "../src/cognition/GoalTaskReadiness.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const managerSource = await readFile(path.join(root, "src/cognition/GoalManager.js"), "utf8");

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

gate("GoalManager uses the ancestor-aware readiness helper", () => {
  assert.match(managerSource, /isGoalHierarchyRunnable\(ownerGoal, this\.goals, task\.parentGoalId\)/);
  assert.doesNotMatch(managerSource, /if \(ownerGoal\?\.suspended\) continue/);
});

process.stdout.write("\n9/9 goal ancestor readiness gates passed.\n");
