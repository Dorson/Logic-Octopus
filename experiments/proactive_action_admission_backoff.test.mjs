import test from "node:test";
import assert from "node:assert/strict";
import { ActionStreamEngine } from "../src/engine/ActionStreamEngine.js";
import { GoalManager } from "../src/cognition/GoalManager.js";
import { VFS } from "../src/vfs.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function addProactiveGoal(manager, description, priority = 0.75, outcome = {}) {
  return manager.addGoal(
    description, priority, null, null, null, "proactive_operational_action",
    "OPEN_MINDED", null, null, outcome
  ).then((id) => ({ id, outcome }));
}

function createEngine(goalManager) {
  const engine = Object.create(ActionStreamEngine.prototype);
  Object.assign(engine, {
    agent: { ctxSDR: null, metaprocess: { goalManager } },
    _isExecutingStream: false,
    actionStats: new Map(),
    _lastSelfTestAt: -Infinity,
    selfTestProactiveCooldownMs: 120_000,
    _proactiveProposalBackoff: new Map(),
    _maxProactiveProposalBackoffEntries: 32,
    _proactiveProposalBackoffTtlMs: 30 * 60_000,
  });
  return engine;
}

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

async function completeProactiveGoal(manager, description) {
  const id = await manager.addGoal(
    description, 0.75, null, null, null, "proactive_operational_action"
  );
  assert.ok(id);
  const goal = manager.goals.find((item) => item.id === id);
  assert.ok(goal);
  await manager.completeGoal(goal.sdr, true);
  assert.equal(manager.goals.some((item) => item.id === id), false);
}

test("GoalManager keeps id/null compatibility while exposing invalid and semantic outcomes on demand", async () => {
  const manager = new GoalManager(null);
  try {
    const missing = {};
    assert.equal((await addProactiveGoal(manager, null, 0.75, missing)).id, null);
    assert.deepEqual(missing, { disposition: "invalid_description", reasonCode: "missing_description" });

    const empty = {};
    assert.equal((await addProactiveGoal(manager, "   ", 0.75, empty)).id, null);
    assert.deepEqual(empty, { disposition: "invalid_description", reasonCode: "empty_description" });

    const semantic = {};
    assert.equal((await addProactiveGoal(manager, "0", 0.75, semantic)).id, null);
    assert.equal(semantic.disposition, "semantic_rejection");
    assert.equal(semantic.reasonCode, "non_substantive_singleton");
    assert.equal(manager.goals.length, 0);
  } finally { manager.destroy(); }
});

test("GoalManager separates created goals from matching-goal adoption", async () => {
  const manager = new GoalManager(null);
  const description = "Catalog memory directory for active artifacts";
  try {
    const created = await addProactiveGoal(manager, description);
    assert.ok(created.id);
    assert.equal(created.outcome.disposition, "created");
    assert.equal(created.outcome.goalId, created.id);

    const adopted = await addProactiveGoal(manager, description);
    assert.equal(adopted.id, created.id);
    assert.equal(adopted.outcome.disposition, "existing_goal_adopted");
    assert.equal(adopted.outcome.goalId, created.id);
    assert.equal(manager.goals.length, 1);
  } finally { manager.destroy(); }
});

test("GoalManager reports completed proactive cooldown with remaining time", async (t) => {
  stubCompletionSideEffects(t);
  const manager = new GoalManager({ coherence: 0.5, fitness: 0 });
  const description = "Catalog memory directory for active artifacts";
  try {
    await completeProactiveGoal(manager, description);
    const outcome = {};
    const result = await addProactiveGoal(manager, description, 0.75, outcome);
    assert.equal(result.id, null);
    assert.equal(outcome.disposition, "completed_proactive_cooldown");
    assert.equal(outcome.reasonCode, "recently_completed_proactive_goal");
    assert.ok(Number.isFinite(outcome.remainingMs) && outcome.remainingMs > 0);
    assert.ok(outcome.remainingMs <= GoalManager.PROACTIVE_GOAL_COOLDOWN_MS);
  } finally { manager.destroy(); }
});

test("GoalManager reports a candidate evicted by the capacity cap", async () => {
  const manager = new GoalManager(null);
  manager.maxGoals = 1;
  try {
    const first = await manager.addGoal(
      "Audit the cognitive runtime architecture", 0.99, null, null, null, "manual_request"
    );
    assert.ok(first);
    const outcome = {};
    const candidate = await addProactiveGoal(
      manager, "Catalog memory directory for active artifacts", 0.01, outcome
    );
    assert.equal(candidate.id, null);
    assert.equal(outcome.disposition, "capacity_eviction");
    assert.equal(outcome.reasonCode, "candidate_evicted_by_goal_capacity");
    assert.equal(outcome.maxGoals, 1);
    assert.equal(manager.goals.length, 1);
    assert.equal(manager.goals[0].id, first);
  } finally { manager.destroy(); }
});

test("ten scheduler ticks do not resubmit any of the five rejected proactive proposals", async () => {
  const attempts = [];
  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    hasTasks: () => false,
    async addGoal(description, ...args) {
      attempts.push(description);
      const outcome = args[8];
      outcome.disposition = "semantic_rejection";
      outcome.reasonCode = "deterministic_test_rejection";
      return null;
    },
  };
  const engine = createEngine(goalManager);
  engine.executeActionStream = async () => { throw new Error("Rejected proposals must not execute."); };

  const results = [];
  for (let tick = 0; tick < 10; tick++) results.push(await engine.stepActionStreamCycle());

  assert.equal(attempts.length, 5);
  assert.equal(new Set(attempts).size, attempts.length);
  assert.equal(goalManager.goals.length, 0);
  assert.equal(results.slice(5).every((item) => item.deferred), true);
  assert.equal(results[5].reason, "proactive_proposals_cooling_down");
});

test("another proactive candidate can be admitted after the first candidate is rejected", async () => {
  const attempts = [];
  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    hasTasks: () => false,
    async addGoal(description, ...args) {
      attempts.push(description);
      const outcome = args[8];
      if (attempts.length === 1) {
        outcome.disposition = "semantic_rejection";
        outcome.reasonCode = "first_candidate_rejected";
        return null;
      }
      const goal = { id: "stored-proactive-goal", desc: description };
      this.goals.push(goal);
      outcome.disposition = "created";
      outcome.goalId = goal.id;
      return goal.id;
    },
  };
  const engine = createEngine(goalManager);
  let execution = null;
  engine.executeActionStream = async (action, goal) => { execution = { action, goal }; };

  const rejected = await engine.stepActionStreamCycle();
  const admitted = await engine.stepActionStreamCycle();

  assert.equal(rejected.reason, "proactive_goal_admission_rejected");
  assert.equal(admitted.executed, true);
  assert.equal(attempts.length, 2);
  assert.notEqual(attempts[0], attempts[1]);
  assert.equal(execution.goal.desc, attempts[1]);
  assert.equal(execution.action.desc, attempts[1]);
});

test("an adopted existing goal is not used to execute a different proposed tool action", async () => {
  const existingGoal = {
    id: "existing-goal-1",
    desc: "Inspect active cognitive memory and summarize its state",
  };
  const goalManager = {
    goals: [existingGoal],
    getCurrentGoal: () => null,
    hasTasks: () => false,
    async addGoal(_description, ...args) {
      const outcome = args[8];
      outcome.disposition = "existing_goal_adopted";
      outcome.goalId = existingGoal.id;
      outcome.existingGoalDescription = existingGoal.desc;
      return existingGoal.id;
    },
  };
  const engine = createEngine(goalManager);
  let executions = 0;
  engine.proposeNextAction = () => ({
    tool: "fs_list", args: "/memory", desc: "Catalog memory directory for active artifacts"
  });
  engine.executeActionStream = async () => { executions++; };

  const result = await engine.stepActionStreamCycle();
  assert.equal(result.reason, "existing_goal_adopted");
  assert.equal(executions, 0);
});

test("explicit queued work bypasses proactive proposal backoff", async () => {
  const queuedTask = {
    tool: "fs_read", args: "/memory/scratchpad.txt", desc: "Read a user-requested scratchpad file"
  };
  const goalManager = {
    goals: [],
    getCurrentGoal: () => null,
    hasTasks: () => true,
    dequeueTask: () => queuedTask,
    async addGoal() { throw new Error("Queued work must not invoke proactive admission."); },
  };
  const engine = createEngine(goalManager);
  let executedTask = null;
  engine.proposeNextAction = () => { throw new Error("Queued work must not use proactive selection."); };
  engine.executeActionStream = async (task) => { executedTask = task; };

  const result = await engine.stepActionStreamCycle();
  assert.equal(result.executed, true);
  assert.equal(executedTask, queuedTask);
});
