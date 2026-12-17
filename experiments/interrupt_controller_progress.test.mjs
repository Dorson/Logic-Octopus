import test from "node:test";
import assert from "node:assert/strict";
import { bus } from "../src/bus.js";
import { InterruptController, InterruptVector } from "../src/agent/InterruptController.js";

function makeAgent(overrides = {}) {
  return {
    cognition: { escapeStallCalls: 0, escapeStall() { this.escapeStallCalls++; } },
    metaprocess: { currentState: "IDLE" },
    actionStream: { stepActionStreamCycle: async () => ({ executed: true }) },
    ...overrides,
  };
}

test("substantive internal cognition resets output starvation", (t) => {
  const agent = makeAgent();
  const controller = new InterruptController(agent);
  t.after(() => controller.destroy());

  for (const type of [
    "META", "LOGIC", "THK_CHAIN", "THK_SELECT",
    "EPISTEMIC", "EXPERIENCE", "FLYWHEEL", "DEBATE",
  ]) {
    controller.cyclesSinceLastOutput = controller.outputCycleBudget - 1;
    bus.emit("SYS_LOG", { type, msg: "substantive cognitive progress" });
    assert.equal(controller.cyclesSinceLastOutput, 0, `${type} must count as cognitive progress`);
    assert.equal(controller.lastOutputType, type);
    assert.equal(controller.checkInterrupt("EXPLOIT").interruptTriggered, false);
  }
  assert.ok(controller.totalProgressEvents >= 8);
});

test("heartbeat-only telemetry does not conceal a genuine output stall", (t) => {
  const controller = new InterruptController(makeAgent());
  t.after(() => controller.destroy());

  for (let cycle = 1; cycle < controller.outputCycleBudget; cycle++) {
    bus.emit("SYS_LOG", { type: "DRIVE", msg: "routine PID drive heartbeat" });
    const check = controller.checkInterrupt("EXPLOIT");
    assert.equal(check.interruptTriggered, false);
    assert.equal(controller.cyclesSinceLastOutput, cycle);
  }

  bus.emit("SYS_LOG", { type: "DRIVE", msg: "routine PID drive heartbeat" });
  const stalled = controller.checkInterrupt("EXPLOIT");
  assert.equal(stalled.interruptTriggered, true);
  assert.equal(stalled.vector, InterruptVector.IV_WATCHDOG_TRIP);
  assert.match(stalled.reason, /Output starvation/);
});

test("watchdog recovery is single-flight across overlapping scheduler calls", async (t) => {
  let releaseAction;
  const actionPending = new Promise((resolve) => { releaseAction = resolve; });
  const agent = makeAgent({
    actionStream: { stepActionStreamCycle: () => actionPending },
  });
  const controller = new InterruptController(agent);
  t.after(() => controller.destroy());

  // The six-cycle threshold triggers the first recovery.
  controller.cyclesSinceLastOutput = controller.outputCycleBudget - 1;
  const first = controller.checkAndEnforce("ACTION");
  assert.equal(controller.getStatus().handlingInterrupt, true);
  const cycleAtRecoveryStart = controller.currentCycle;

  // A second scheduler must not advance counters or start another recovery.
  const second = await controller.checkAndEnforce("ACTION");
  assert.equal(second, false);
  assert.equal(controller.currentCycle, cycleAtRecoveryStart);
  assert.equal(controller.totalInterruptsFired, 1);
  assert.equal(agent.cognition.escapeStallCalls, 1);

  releaseAction({ executed: true });
  assert.equal(await first, true);
  assert.equal(controller.getStatus().handlingInterrupt, false);
  assert.equal(controller.totalInterruptsFired, 1);
});

test("Agent dialogue remains a progress signal while user dialogue does not", (t) => {
  const controller = new InterruptController(makeAgent());
  t.after(() => controller.destroy());

  controller.cyclesSinceLastOutput = 3;
  bus.emit("SYS_DLG", { src: "USER", msg: "hello" });
  assert.equal(controller.cyclesSinceLastOutput, 3);

  bus.emit("SYS_DLG", { src: "AGENT", msg: "hello" });
  assert.equal(controller.cyclesSinceLastOutput, 0);
  assert.equal(controller.lastOutputType, "DLG");
});


test("watchdog escape logs do not count as new cognitive progress", (t) => {
  const controller = new InterruptController(makeAgent());
  t.after(() => controller.destroy());

  controller.cyclesSinceLastOutput = controller.outputCycleBudget - 1;
  bus.emit("SYS_LOG", {
    type: "COG",
    msg: "[COG ESCAPE] Reset ponder iterator and cognitive bounds (watchdog recovery).",
  });

  assert.equal(controller.cyclesSinceLastOutput, controller.outputCycleBudget - 1);
  assert.notEqual(controller.lastOutputType, "COG");
  const check = controller.checkInterrupt("EXPLOIT");
  assert.equal(check.interruptTriggered, true);
  assert.equal(check.vector, InterruptVector.IV_WATCHDOG_TRIP);
});
