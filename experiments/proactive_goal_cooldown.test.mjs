import test from "node:test";
import assert from "node:assert/strict";
import { GoalManager } from "../src/cognition/GoalManager.js";
import { ActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { VFS } from "../src/vfs.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function stubCompletionSideEffects(t) {
  const originalAppend = VFS.append;
  const originalAppendThought = ThoughtLogger.appendThought;
  const originalAppendScratchpad = ThoughtLogger.appendScratchpad;

  VFS.append = async () => true;
  ThoughtLogger.appendThought = () => Promise.resolve(true);
  ThoughtLogger.appendScratchpad = () => Promise.resolve(true);

  t.after(() => {
    VFS.append = originalAppend;
    ThoughtLogger.appendThought = originalAppendThought;
    ThoughtLogger.appendScratchpad = originalAppendScratchpad;
  });
}

function createGoalManager() {
  const agent = {
    coherence: 0.5,
    fitness: 0,
  };
  return { agent, manager: new GoalManager(agent) };
}

async function completeGoal(manager, description, drive = "proactive_operational_action") {
  const id = await manager.addGoal(
    description,
    0.75,
    null,
    null,
    null,
    drive,
  );
  assert.ok(id, "initial goal should be admitted");
  const goal = manager.goals.find((item) => item.id === id);
  assert.ok(goal);
  await manager.completeGoal(goal.sdr, true);
  assert.equal(manager.goals.some((item) => item.id === id), false);
}

test("completed proactive operational goal is not recreated repeatedly during its cooldown", async (t) => {
  stubCompletionSideEffects(t);
  const { manager } = createGoalManager();
  const description = "Catalog memory directory for active artifacts";
  try {
    await completeGoal(manager, description);

    let suppressed = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      const id = await manager.addGoal(
        description,
        0.75,
        null,
        null,
        null,
        "proactive_operational_action",
      );
      if (id === null) suppressed++;
    }

    assert.equal(suppressed, 6);
    assert.equal(manager.goals.length, 0);
    assert.equal(manager._recentlyCompletedProactiveGoals.size, 1);
  } finally {
    manager.destroy();
  }
});

test("explicit user-task ticket bypasses proactive cooldown for the same description", async (t) => {
  stubCompletionSideEffects(t);
  const { manager } = createGoalManager();
  const description = "Catalog memory directory for active artifacts";
  try {
    await completeGoal(manager, description);

    const id = await manager.addGoal(
      description,
      0.95,
      null,
      null,
      null,
      "proactive_operational_action",
      "OPEN_MINDED",
      null,
      "user-task-ticket-1",
    );

    assert.ok(id, "explicit user intent must not be hidden by autonomous cooldown");
    const goal = manager.goals.find((item) => item.id === id);
    assert.equal(goal.userTaskTicket, "user-task-ticket-1");
  } finally {
    manager.destroy();
  }
});

test("cooldown is scoped to proactive operational goals, not other goal drives", async (t) => {
  stubCompletionSideEffects(t);
  const { manager } = createGoalManager();
  const description = "Catalog memory directory for active artifacts";
  try {
    await completeGoal(manager, description);

    const id = await manager.addGoal(
      description,
      0.7,
      null,
      null,
      null,
      "internal_curiosity_tda",
    );

    assert.ok(id, "a different internal drive should retain its own admission policy");
  } finally {
    manager.destroy();
  }
});

test("expired proactive cooldown permits a fresh admission", async (t) => {
  stubCompletionSideEffects(t);
  const { manager } = createGoalManager();
  const description = "Catalog memory directory for active artifacts";
  try {
    await completeGoal(manager, description);

    const key = manager._getProactiveGoalCooldownKey(description);
    const record = manager._recentlyCompletedProactiveGoals.get(key);
    assert.ok(record);
    record.completedAt = Date.now() - GoalManager.PROACTIVE_GOAL_COOLDOWN_MS - 1;

    const id = await manager.addGoal(
      description,
      0.75,
      null,
      null,
      null,
      "proactive_operational_action",
    );

    assert.ok(id, "the same operational goal may be reconsidered after the bounded cooldown");
    assert.equal(manager.goals.length, 1);
  } finally {
    manager.destroy();
  }
});

test("ActionStreamEngine does not execute a proactive action when GoalManager rejects admission", async () => {
  const engine = Object.create(ActionStreamEngine.prototype);
  let executions = 0;
  engine._isExecutingStream = false;
  engine.agent = {
    ctxSDR: null,
    metaprocess: {
      goalManager: {
        getCurrentGoal: () => null,
        hasTasks: () => false,
        addGoal: async () => null,
        goals: [],
      },
    },
  };
  engine.proposeNextAction = () => ({
    tool: "fs_list",
    args: "/memory",
    desc: "Catalog memory directory for active artifacts",
  });
  engine.executeActionStream = async () => {
    executions++;
  };

  await engine.stepActionStreamCycle();
  assert.equal(executions, 0);
});

test("ActionStreamEngine executes a proactive action only for a stored admitted goal", async () => {
  const engine = Object.create(ActionStreamEngine.prototype);
  let executedWith = null;
  const storedGoal = { id: "stored-goal-1", desc: "Inspect active artifacts" };
  engine._isExecutingStream = false;
  engine.agent = {
    ctxSDR: null,
    metaprocess: {
      goalManager: {
        getCurrentGoal: () => null,
        hasTasks: () => false,
        addGoal: async () => storedGoal.id,
        goals: [storedGoal],
      },
    },
  };
  engine.proposeNextAction = () => ({
    tool: "fs_list",
    args: "/memory",
    desc: storedGoal.desc,
  });
  engine.executeActionStream = async (_action, goal) => {
    executedWith = goal;
  };

  await engine.stepActionStreamCycle();
  assert.equal(executedWith, storedGoal);
});
