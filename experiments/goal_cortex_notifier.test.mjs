import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { notifyCortexesForStoredGoal } from "../src/cognition/GoalCortexNotifier.js";

test("missing or evicted goals never trigger peer review", () => {
  let proposals = 0;
  const agent = { cognition: { interplayEngine: { proposeThought() { proposals++; } } } };
  assert.equal(notifyCortexesForStoredGoal(agent, null), false);
  assert.equal(notifyCortexesForStoredGoal(agent, { sdr: {}, desc: "" }), false);
  assert.equal(proposals, 0);
});

test("a stored new goal sends one asynchronous peer review with cleaned description", async () => {
  const calls = [];
  const goalSdr = { id: "stored-goal-sdr" };
  const agent = {
    cognition: {
      interplayEngine: {
        proposeThought(...args) {
          calls.push(args);
          return Promise.resolve({ confidence: 0.8 });
        },
      },
    },
  };
  const goal = {
    id: "goal-1",
    sdr: goalSdr,
    desc: "Proposing goal:  proposing goal: Consolidate episodic memory",
  };

  assert.equal(notifyCortexesForStoredGoal(agent, goal), true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], goalSdr);
  assert.equal(calls[0][1], "GoalManager");
  assert.equal(calls[0][2], "Consolidate episodic memory");
});

test("a thrown or rejected peer review cannot break goal admission", async () => {
  const throwingAgent = {
    cognition: { interplayEngine: { proposeThought() { throw new Error("offline"); } } },
  };
  const rejectingAgent = {
    cognition: { interplayEngine: { proposeThought() { return Promise.reject(new Error("offline")); } } },
  };
  const goal = { sdr: { id: "sdr" }, desc: "Reconcile local memory" };
  assert.equal(notifyCortexesForStoredGoal(throwingAgent, goal), false);
  assert.equal(notifyCortexesForStoredGoal(rejectingAgent, goal), true);
  await Promise.resolve();
  await Promise.resolve();
});

test("GoalManager dispatches cortex review only after duplicate and capacity checks", async () => {
  const source = await readFile(
    new URL("../src/cognition/GoalManager.js", import.meta.url),
    "utf8"
  );
  const duplicateReturn = source.indexOf("return dupId;");
  const createdGoalLookup = source.indexOf("const createdGoal = this.goals.find");
  const notifyCall = source.indexOf("notifyCortexesForStoredGoal(this.agent, createdGoal)");
  const requestSave = source.indexOf("this.requestSave();", createdGoalLookup);

  assert.ok(duplicateReturn >= 0);
  assert.ok(createdGoalLookup > duplicateReturn, "stored-goal lookup must follow duplicate early return");
  assert.ok(notifyCall > createdGoalLookup, "cortex review must occur only after the stored-goal lookup");
  assert.ok(notifyCall < requestSave, "notification must be inside the surviving-goal branch");
});
