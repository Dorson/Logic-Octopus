import test from "node:test";
import assert from "node:assert/strict";

const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const handle = origSetInterval(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};
const origSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const handle = origSetTimeout(...args);
  if (handle && typeof handle.unref === "function") handle.unref();
  return handle;
};

const [
  { bus },
  { SDR },
  { GlobalWorkspaceOrchestrator },
  { AssumptionVerificationEngine },
  { StateTransitionVerifier },
  { ActionStreamEngine },
  { LongHorizonFlywheelEngine },
  { ThoughtLogger },
  { GoalManager },
  { VFS },
] = await Promise.all([
  import("../src/bus.js"),
  import("../src/core/structs.js"),
  import("../src/engine/GlobalWorkspaceOrchestrator.js"),
  import("../src/engine/AssumptionVerificationEngine.js"),
  import("../src/agent/StateTransitionVerifier.js"),
  import("../src/engine/ActionStreamEngine.js"),
  import("../src/cognition/LongHorizonFlywheelEngine.js"),
  import("../src/cognition/ThoughtLogger.js"),
  import("../src/cognition/GoalManager.js"),
  import("../src/vfs.js"),
]);

test("GlobalWorkspaceOrchestrator silently re-verifies unchanged candidates and dedupes duplicate ignition logs while still broadcasting", async (t) => {
  const originalScratchpad = ThoughtLogger.appendScratchpad;
  const scratchpadWrites = [];
  ThoughtLogger.appendScratchpad = async (msg) => {
    scratchpadWrites.push(msg);
    return true;
  };
  t.after(() => {
    ThoughtLogger.appendScratchpad = originalScratchpad;
  });

  const logs = [];
  const off = bus.on("SYS_LOG", (ev) => logs.push(ev));
  t.after(off);

  const ctxSDR = SDR.simHash("quantum resonance navigation");
  const candSDR = ctxSDR.clone();
  let broadcasts = 0;

  const agent = {
    ctxSDR,
    coherence: 0.6,
    graph: {
      nodes: new Map(),
      activeNodeSet: new Set(),
      findId: () => null,
    },
    metaprocess: {
      goalManager: {
        goals: [],
        getCurrentGoal: () => null,
      },
    },
  };

  agent.assumptionVerifier = new AssumptionVerificationEngine(agent);
  const gw = new GlobalWorkspaceOrchestrator(agent);
  const origBroadcast = gw.broadcast.bind(gw);
  gw.broadcast = () => {
    broadcasts++;
    return origBroadcast();
  };

  try {
    gw.submitCandidate("DriveEngine", candSDR, 1.0, { concept: "curiosity" });
    const w1 = gw.orchestrate();
    assert.equal(w1, "DriveEngine");

    // Re-submit identical candidate and orchestrate again inside TTL
    gw.submitCandidate("DriveEngine", candSDR, 1.0, { concept: "curiosity" });
    const w2 = gw.orchestrate();
    assert.equal(w2, "DriveEngine");

    gw.submitCandidate("DriveEngine", candSDR, 1.0, { concept: "curiosity" });
    const w3 = gw.orchestrate();
    assert.equal(w3, "DriveEngine");

    const verifyLogs = logs.filter((e) =>
      e.type === "VERIFY_PENDING" || e.type === "INTERNAL_SUPPORT" || e.type === "INTERNAL_REFUTATION"
    );
    const ignitionLogs = logs.filter((e) => e.type === "META" && /Global Workspace: Ignition/.test(e.msg));

    assert.equal(verifyLogs.length, 1, `Expected 1 verification log across 3 identical wins, got ${verifyLogs.length}`);
    assert.equal(ignitionLogs.length, 1, `Expected 1 ignition log across 3 identical wins, got ${ignitionLogs.length}`);
    assert.equal(scratchpadWrites.length, 1, "Expected duplicate scratchpad writes suppressed");
    assert.equal(broadcasts, 3, "Internal workspace broadcast must continue on every ignition");
  } finally {
    gw.destroy();
    agent.assumptionVerifier.destroy();
    SDR.release(ctxSDR);
    SDR.release(candSDR);
  }
});

test("GoalManager completion and empty-goal GW orchestration evict stale GoalManager candidate cleanly", async (t) => {
  const origAppend = VFS.append;
  const origThought = ThoughtLogger.appendThought;
  const origScratch = ThoughtLogger.appendScratchpad;
  VFS.append = async () => true;
  ThoughtLogger.appendThought = async () => true;
  ThoughtLogger.appendScratchpad = async () => true;
  t.after(() => {
    VFS.append = origAppend;
    ThoughtLogger.appendThought = origThought;
    ThoughtLogger.appendScratchpad = origScratch;
  });

  const agent = {
    coherence: 0.5,
    fitness: 0,
    ctxSDR: SDR.simHash("environmental survey"),
  };
  const gw = new GlobalWorkspaceOrchestrator(agent);
  agent.globalWorkspace = gw;
  const gm = new GoalManager(agent);
  agent.metaprocess = { goalManager: gm };

  try {
    const id = await gm.addGoal("Survey environmental metrics and host parameters", 0.85, null, null, null, "proactive_operational_action");
    assert.ok(id);
    const current = gm.getCurrentGoal();
    assert.ok(current);
    assert.equal(gw.candidates.has("GoalManager"), true);

    await gm.completeGoal(current.sdr, true);
    assert.equal(gm.goals.length, 0);
    assert.equal(gw.candidates.has("GoalManager"), false, "Completed last goal must remove stale GoalManager workspace candidate");

    // Re-inject a stale GoalManager candidate manually and verify orchestrate() prunes it when goals.length === 0
    const staleSDR = SDR.simHash("stale goal");
    gw.submitCandidate("GoalManager", staleSDR, 0.9, { concept: "stale goal" });
    SDR.release(staleSDR);
    assert.equal(gw.candidates.has("GoalManager"), true);

    const winner = gw.orchestrate({ skipVerification: true });
    assert.equal(winner, null);
    assert.equal(gw.candidates.has("GoalManager"), false);
  } finally {
    gm.destroy();
    gw.destroy();
    SDR.release(agent.ctxSDR);
  }
});

test("StateTransitionVerifier respects epistemic abstentions and homeostasis while preserving genuine stuck detection", () => {
  const logs = [];
  const off = bus.on("SYS_LOG", (ev) => logs.push(ev));

  const enqueued = [];
  const agent = {
    ctxSDR: SDR.simHash("verifier context"),
    shifts: 0,
    graph: { nodes: new Map(), activeNodeSet: new Set() },
    metaprocess: {
      goalManager: {
        goals: [],
        taskQueue: [],
        hasTasks: () => enqueued.length > 0,
        getCurrentGoal: () => null,
        enqueueTaskPriority(desc, tool, args) {
          enqueued.push({ desc, tool, args });
        },
      },
    },
    actionStream: {
      proposeNextAction: () => ({ tool: "env_explore", args: "", desc: "Survey env" }),
    },
  };

  const verifier = new StateTransitionVerifier(agent, { stuckThreshold: 2, breakthroughCooldownMs: 30_000 });
  try {
    // 1. Intentional abstention, deferred async, and homeostasis never warn or trigger intervention
    for (const details of [{ abstained: true }, { deferred: true }, { homeostatic: true }]) {
      const snap = verifier.captureSnapshot(agent);
      const res = verifier.verifyInferenceStep(snap, "CognitionTask:EXPLORE_AUTONOMIC", details);
      assert.equal(res.verified, true);
      assert.equal(res.stuck, false);
      assert.equal(res.consecutiveStuckSteps, 0);
      assert.equal(res.interventionTriggered, false);
    }
    assert.equal(logs.filter((l) => l.type === "WARN").length, 0);
    assert.equal(enqueued.length, 0);

    // 2. Genuine unflagged zero-progress steps still trigger stuck + intervention (Phase 624 contract)
    const stuckSnap1 = verifier.captureSnapshot(agent);
    const r1 = verifier.verifyInferenceStep(stuckSnap1, "TestStuckStep1");
    assert.equal(r1.verified, false);
    assert.equal(r1.stuck, true);
    assert.equal(r1.consecutiveStuckSteps, 1);

    const stuckSnap2 = verifier.captureSnapshot(agent);
    const r2 = verifier.verifyInferenceStep(stuckSnap2, "TestStuckStep2");
    assert.equal(r2.interventionTriggered, true);
    assert.equal(enqueued.length, 1);

    // 3. Subsequent intervention while taskQueue already has pending work must not stack breakthroughs
    const stuckSnap3 = verifier.captureSnapshot(agent);
    verifier.verifyInferenceStep(stuckSnap3, "TestStuckStep3");
    const stuckSnap4 = verifier.captureSnapshot(agent);
    const r4 = verifier.verifyInferenceStep(stuckSnap4, "TestStuckStep4");
    assert.equal(r4.interventionTriggered, true);
    assert.equal(enqueued.length, 1, "Must not enqueue duplicate breakthrough when work is already queued or on cooldown");
  } finally {
    off();
    verifier.destroy();
    SDR.release(agent.ctxSDR);
  }
});

test("ActionStreamEngine cools down proactive self_test_run and skips duplicate anti-rumination enqueues", () => {
  const enqueued = [];
  let hasTasks = false;
  const engine = new ActionStreamEngine({
    ctxSDR: null,
    metaprocess: {
      goalManager: {
        hasTasks: () => hasTasks,
        taskQueue: [],
        enqueueTaskPriority(desc, tool, args) {
          enqueued.push({ desc, tool, args });
          hasTasks = true;
        },
      },
    },
  });

  // Pretend all other tools have already executed once so self_test_run gets picked once
  engine.actionStats.set("fs_list", { successes: 1, failures: 0 });
  engine.actionStats.set("fs_read", { successes: 1, failures: 0 });
  engine.actionStats.set("env_explore", { successes: 1, failures: 0 });

  const first = engine.proposeNextAction(null, null);
  assert.equal(first.tool, "self_test_run");

  // During cooldown, self_test_run must not be selected again even if other stats are higher
  const second = engine.proposeNextAction(null, null);
  assert.notEqual(second.tool, "self_test_run");

  // Anti-rumination resets counter on threshold, skips enqueue if task already pending
  engine.consecutiveUngroundedDeductions = 0;
  hasTasks = true;
  engine.handleDeduction("Deduction step 1");
  engine.handleDeduction("Deduction step 2");
  engine.handleDeduction("Deduction step 3");
  assert.equal(engine.consecutiveUngroundedDeductions, 0);
  assert.equal(enqueued.length, 0, "Must not enqueue anti-rumination task when task queue is non-empty");
});

test("LongHorizonFlywheelEngine tracks compaction cadence with _cyclesSinceCompaction and guards provisional partitions", () => {
  let compactionCalls = 0;
  const fakeGraph = {
    nodes: new Map(),
    nodeIds: [],
    totalMdlBitsSaved: 0,
    compactGraphMDL() {
      compactionCalls++;
    },
  };
  const flywheel = new LongHorizonFlywheelEngine({ graph: fakeGraph, coherence: 0.6 });

  flywheel.stepCycle({ provisionalContextPartition: false });
  flywheel.stepCycle({ provisionalContextPartition: false });
  assert.equal(compactionCalls, 0);

  // Cycle 3 hits provisional partition -> must NOT run compaction
  flywheel.stepCycle({ provisionalContextPartition: true });
  assert.equal(compactionCalls, 0);

  // Next non-provisional cycle catches up immediately (_cyclesSinceCompaction >= 3)
  flywheel.stepCycle({ provisionalContextPartition: false });
  assert.equal(compactionCalls, 1);
  assert.equal(flywheel._cyclesSinceCompaction, 0);
});
