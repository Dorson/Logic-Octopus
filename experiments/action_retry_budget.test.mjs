import test from "node:test";
import assert from "node:assert/strict";
import { ActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { ToolForge } from "../src/ToolForge.js";
import { bus } from "../src/bus.js";
import { GoalManager } from "../src/cognition/GoalManager.js";

function makeFailingEngine(t, failureResult) {
  const taskQueue = [];
  const goal = {
    id: "goal-retry-loop",
    desc: "Explore logical context for [deficient]",
  };
  const goalManager = {
    goals: [goal],
    enqueueTask(...args) {
      taskQueue.push(args);
    },
    requestSave() {},
  };
  const previousTool = ToolForge.registry.get("retry_budget_probe");
  const hadPreviousTool = ToolForge.registry.has("retry_budget_probe");
  const previousUse = ToolForge.use;

  ToolForge.registry.set("retry_budget_probe", { argsDef: [] });
  ToolForge.use = async () => failureResult;

  t.after(() => {
    ToolForge.use = previousUse;
    if (hadPreviousTool) ToolForge.registry.set("retry_budget_probe", previousTool);
    else ToolForge.registry.delete("retry_budget_probe");
  });

  const engine = Object.create(ActionStreamEngine.prototype);
  Object.assign(engine, {
    agent: { autoActCount: 0, metaprocess: { goalManager } },
    actionHistory: [],
    maxActionHistory: 32,
    actionStats: new Map(),
    totalActionsExecuted: 0,
    totalPrerequisitesLearned: 0,
    consecutiveUngroundedDeductions: 0,
    _isExecutingStream: false,
  });

  return { engine, goal, goalManager, taskQueue };
}

test("a failed action receives one canonical retry with numeric retry metadata", async (t) => {
  const counterEvents = [];
  const offCounter = bus.on("SYS_ACTION_COUNTER", (event) => counterEvents.push(event));
  t.after(offCounter);
  const { engine, goal, taskQueue } = makeFailingEngine(t, "Fault: temporary synthetic failure");

  await engine.executeActionStream({
    tool: "retry_budget_probe",
    args: "",
    desc: "Retry: Retry: Explore logical context for [deficient]",
    retryCount: 0,
    priority: 1,
  }, goal);

  assert.equal(taskQueue.length, 1);
  assert.equal(engine.totalActionsExecuted, 1);
  assert.equal(engine.agent.autoActCount, 1, "resolved ActionStream tool attempts must update the global Auto Actions counter");
  assert.equal(counterEvents.at(-1)?.count, 1, "resolved ActionStream tool attempts must emit an immediate UI counter event");
  assert.equal(counterEvents.at(-1)?.source, "action_stream");
  assert.equal(taskQueue[0][0], "Explore logical context for [deficient]");
  assert.equal(taskQueue[0][1], "retry_budget_probe");
  assert.equal(taskQueue[0][4], 1);
  assert.equal(goal.suspended, undefined);
});

test("a second failed attempt exhausts the retry budget and suspends its exact goal", async (t) => {
  const { engine, goal, taskQueue } = makeFailingEngine(t, "Fault: temporary synthetic failure");

  await engine.executeActionStream({
    tool: "retry_budget_probe",
    args: "",
    desc: "Explore logical context for [deficient]",
    retryCount: 1,
    priority: 1,
  }, goal);

  assert.equal(taskQueue.length, 0);
  assert.equal(goal.suspended, true);
  assert.equal(goal.suspensionReason, "action_retry_limit_exhausted");
});

test("a structural null-reference failure is not blindly retried", async (t) => {
  const { engine, goal, taskQueue } = makeFailingEngine(
    t,
    "Fault: Cannot read properties of null (reading 'b')",
  );

  await engine.executeActionStream({
    tool: "retry_budget_probe",
    args: "",
    desc: "Retry: Explore logical context for [deficient]",
    retryCount: 0,
    priority: 1,
  }, goal);

  assert.equal(taskQueue.length, 0);
  assert.equal(goal.suspended, true);
  assert.equal(goal.suspensionReason, "non_retryable_structural_tool_failure");
});

test("unrelated goals are not suspended when another queued task exhausts retries", async (t) => {
  const { engine, goalManager } = makeFailingEngine(t, "Fault: Cannot read properties of null (reading 'b')");
  const unrelated = { id: "unrelated", desc: "Explore another independent topic" };
  goalManager.goals.push(unrelated);

  await engine.executeActionStream({
    tool: "retry_budget_probe",
    args: "",
    desc: "Explore another independent topic",
    retryCount: 0,
    priority: 1,
  }, goalManager.goals[0]);

  assert.equal(goalManager.goals.find(g => g.id === "goal-retry-loop").suspended, undefined);
  assert.equal(unrelated.suspended, true);
});

test("GoalManager stores retry count separately and deduplicates nested retry labels", () => {
  const manager = new GoalManager(null);
  try {
    manager.enqueueTask(
      "Retry: Retry: Explore logical context for [deficient]",
      "bit_network_quantize",
      "",
      1,
      1,
    );
    manager.enqueueTask(
      "Retry: Explore logical context for [deficient]",
      "bit_network_quantize",
      "",
      2,
      0,
    );

    assert.equal(manager.taskQueue.length, 1);
    assert.equal(manager.taskQueue[0].desc, "Explore logical context for [deficient]");
    assert.equal(manager.taskQueue[0].retryCount, 1);
    assert.equal(manager.taskQueue[0].priority, 2);
  } finally {
    manager.destroy();
  }
});

