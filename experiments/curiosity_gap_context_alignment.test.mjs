import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { SDR } from "../src/structs.js";
import { OperationalDriveController } from "../src/cognition/OperationalDriveController.js";
import { GoalManager } from "../src/cognition/GoalManager.js";
import { VFS } from "../src/vfs.js";
import { ThoughtLogger } from "../src/cognition/ThoughtLogger.js";

function makeCognition({ labels = ["radioresistant"], curiosity = 0.9 } = {}) {
  const calls = { addGoal: [], groundGoal: [], enqueueTask: [] };
  const goals = [];
  const nodes = new Map();
  const activeNodeSet = new Set();

  labels.forEach((label, index) => {
    const id = "node-" + index;
    const node = {
      id,
      lbl: label,
      flags: 0,
      act: 0.9 - index * 0.1,
      blf: 0.1,
      oIds: [],
      sdr: { label }
    };
    nodes.set(id, node);
    activeNodeSet.add(id);
  });

  const goalManager = {
    goals,
    async addGoal(...args) {
      calls.addGoal.push(args);
      const id = "goal-" + calls.addGoal.length;
      goals.push({
        id,
        desc: args[0],
        priority: args[1],
        drive: args[2]?.drive || args[5] || null,
        sdr: { cosine: () => 0.5 }
      });
      return id;
    },
    enqueueTask(...args) {
      calls.enqueueTask.push(args);
    }
  };

  const agent = {
    curiosity,
    ctxSDR: { b: new Uint32Array(8).fill(0xffffffff) },
    graph: {
      nodes,
      nodeIds: [...nodes.keys()],
      activeNodeSet,
      getRandomNode() {
        return nodes.values().next().value || null;
      }
    },
    metaprocess: { goalManager },
    actionStream: {
      groundGoalToAction(...args) {
        calls.groundGoal.push(args);
        return { tool: "test_gap_probe", args: {} };
      }
    }
  };

  const cognition = Object.create(CognitionManager.prototype);
  cognition.agent = agent;
  cognition._gapScanOffset = 0;
  cognition._lastGapAlignmentLogTime = -Infinity;
  return { cognition, agent, goalManager, calls };
}

test("gap-goal context scorer uses the exact candidate description SDR and best explicit-task anchor", () => {
  const originalSimHash = SDR.simHash;
  const context = { b: new Uint32Array(8).fill(0xffffffff) };
  const unrelated = { b: new Uint32Array(8).fill(0xffffffff) };
  const probe = {
    cosine(anchor) {
      return anchor === context ? 0.61 : 0.09;
    }
  };
  SDR.simHash = description => {
    assert.equal(description, "Explore logical context for [radioresistant]");
    return probe;
  };

  try {
    const cognition = Object.create(CognitionManager.prototype);
    cognition.agent = {
      ctxSDR: context,
      workingMemory: { contextSDR: context },
      metaprocess: {
        goalManager: {
          goals: [{
            id: "explicit-user-goal",
            isExplicitUserTask: true,
            suspended: false,
            priority: 1,
            sdr: unrelated
          }]
        }
      }
    };
    const similarity = cognition._getCuriosityGapContextSimilarity(
      "Explore logical context for [radioresistant]"
    );
    assert.equal(similarity, 0.61,
      "the best of the live context and explicit user-task anchors is returned");
  } finally {
    SDR.simHash = originalSimHash;
  }
});

test("gap-goal context scorer returns null when no usable live or explicit-task anchor exists", () => {
  const cognition = Object.create(CognitionManager.prototype);
  cognition.agent = {
    ctxSDR: null,
    workingMemory: null,
    metaprocess: { goalManager: { goals: [] } }
  };
  assert.equal(
    cognition._getCuriosityGapContextSimilarity("Explore logical context for [radioresistant]"),
    null
  );
});

test("a gap at 0.1933 resonance is held below the 0.25 admission boundary", async () => {
  const { cognition, calls } = makeCognition();
  cognition._getCuriosityGapContextSimilarity = () => 0.1933;
  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.addGoal.length, 0);
  assert.equal(calls.groundGoal.length, 0);
  assert.equal(calls.enqueueTask.length, 0);
});

test("off-context high-salience gaps are not promoted to actionable goals", async () => {
  const { cognition, calls } = makeCognition();
  cognition._getCuriosityGapContextSimilarity = () => 0.12;

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.addGoal.length, 0,
    "a lexical/structural gap with weak context resonance must not become an active goal");
  assert.equal(calls.groundGoal.length, 0,
    "off-context candidates must not be sent to action grounding");
  assert.equal(calls.enqueueTask.length, 0);
});

test("a context-aligned gap remains actionable and is marked synthetic internal curiosity", async () => {
  const { cognition, calls } = makeCognition();
  cognition._getCuriosityGapContextSimilarity = () => 0.58;

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.addGoal.length, 1);
  assert.match(calls.addGoal[0][0], /radioresistant/);
  assert.deepEqual(calls.addGoal[0][2], {
    drive: "internal_curiosity_gap",
    commitment: "OPEN_MINDED",
    contextSimilarityAtAdmission: 0.58
  });
  assert.equal(calls.groundGoal.length, 1,
    "only an admitted context-aligned gap reaches action grounding");
  assert.equal(calls.enqueueTask.length, 1);
});

test("the highest-scoring off-context node does not hide a lower-scoring aligned candidate", async () => {
  const { cognition, calls } = makeCognition({
    labels: ["radioresistant", "anemometer"]
  });
  cognition._getCuriosityGapContextSimilarity = description =>
    description.includes("radioresistant") ? 0.08 : 0.52;

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.addGoal.length, 1);
  assert.match(calls.addGoal[0][0], /anemometer/,
    "selection continues through the bounded score-ordered candidate list");
  assert.doesNotMatch(calls.addGoal[0][0], /radioresistant/);
});

test("random logical-gap scans are gated by a minimum curiosity floor", async () => {
  const source = await readFile(
    new URL("../src/agent/CognitionManager.js", import.meta.url),
    "utf8"
  );
  const scanStart = source.indexOf("const curiosityForagingEligible =");
  const scanEnd = source.indexOf("this._identifyLogicalGaps();", scanStart);
  assert.ok(scanStart >= 0 && scanEnd > scanStart);
  const scheduling = source.slice(scanStart, scanEnd);
  assert.match(scheduling, /a\.curiosity\s*>=\s*MIN_CURIOSITY_FOR_RANDOM_GAP_SCAN/);
  assert.match(scheduling, /curiosityForagingEligible\s*&&/);
  assert.match(scheduling, /RNG\.next\(\)\s*<\s*0\.05/);
});


test("unresolved curiosity-gap admission must not self-reward or multiply active gap goals", async () => {
  const { cognition, agent, goalManager, calls } = makeCognition({
    labels: ["radioresistant"],
    curiosity: 0.85,
  });
  const driveController = new OperationalDriveController({
    initialValues: { curiosity: 0.85, boredom: 0.25 },
  });
  agent.operationalDriveController = driveController;
  Object.defineProperty(agent, "curiosity", {
    configurable: true,
    enumerable: true,
    get: () => driveController.get("curiosity"),
  });
  cognition._getCuriosityGapContextSimilarity = () => 0.58;

  cognition._identifyLogicalGaps();
  // A second, distinct gap arrives before the first GoalManager promise settles.
  agent.graph.nodes.get("node-0").lbl = "anemometer";
  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));
  const curiosityAfterPendingAdmission = driveController.get("curiosity");

  // Suspension is not completion: a suspended gap still owns the slot.
  goalManager.goals[0].suspended = true;
  // A third distinct gap arrives after the first goal is stored but unresolved.
  agent.graph.nodes.get("node-0").lbl = "technosignature";
  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  const activeGapGoalCount = goalManager.goals.filter(goal =>
    goal.drive === "internal_curiosity_gap"
  ).length;

  assert.deepEqual(
    {
      curiosityAfterPendingAdmission,
      finalCuriosity: driveController.get("curiosity"),
      admissionAttempts: calls.addGoal.length,
      activeGapGoalCount,
    },
    {
      curiosityAfterPendingAdmission: 0.85,
      finalCuriosity: 0.85,
      admissionAttempts: 1,
      activeGapGoalCount: 1,
    },
    "admission is not verified learning and one unresolved internal gap must not trigger a cascade",
  );
});




test("a rejected curiosity-gap admission releases the slot so a later scan can retry", async () => {
  const { cognition, goalManager, calls } = makeCognition();
  cognition._getCuriosityGapContextSimilarity = () => 0.58;

  const successfulAddGoal = goalManager.addGoal.bind(goalManager);
  let rejectFirstAdmission = true;
  goalManager.addGoal = async (...args) => {
    if (rejectFirstAdmission) {
      rejectFirstAdmission = false;
      calls.addGoal.push(args);
      throw new Error("synthetic GoalManager admission rejection");
    }
    return successfulAddGoal(...args);
  };

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(cognition._curiosityGapAdmissionPending, false,
    "a rejected GoalManager call must not leave the exploration slot locked");
  assert.equal(calls.addGoal.length, 1);
  assert.equal(calls.groundGoal.length, 0);
  assert.equal(calls.enqueueTask.length, 0);

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(cognition._curiosityGapAdmissionPending, false);
  assert.equal(calls.addGoal.length, 2,
    "a later scan must retry admission after the rejection");
  assert.equal(goalManager.goals.length, 1);
  assert.equal(calls.groundGoal.length, 1);
  assert.equal(calls.enqueueTask.length, 1);
});

test("a completed curiosity-gap goal releases the exploration slot through real GoalManager completion", async (t) => {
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

  const { cognition, agent } = makeCognition({
    labels: ["radioresistant"],
    curiosity: 0.85,
  });
  agent.coherence = 0.5;
  agent.fitness = 0;
  agent.actionStream.groundGoalToAction = () => null;

  const goalManager = new GoalManager(agent);
  agent.metaprocess.goalManager = goalManager;
  agent.goalManager = goalManager;
  cognition._getCuriosityGapContextSimilarity = () => 0.58;

  try {
    cognition._identifyLogicalGaps();
    await new Promise(resolve => setImmediate(resolve));

    const firstGoal = goalManager.goals.find(goal =>
      goal.drive === "internal_curiosity_gap"
    );
    assert.ok(firstGoal, "the first context-aligned gap must be admitted by the real GoalManager");
    assert.equal(firstGoal.contextSimilarityAtAdmission, 0.58,
      "GoalManager must persist the exact score that passed the admission gate");
    const admissionScorer = cognition._getCuriosityGapContextSimilarity;
    cognition._getCuriosityGapContextSimilarity = () => 0.1933;
    assert.equal(firstGoal.contextSimilarityAtAdmission, 0.58,
      "later live-context drift must not rewrite the admission-time snapshot");
    cognition._getCuriosityGapContextSimilarity = admissionScorer;

    // Exercise the production completion path, not a fixture-side array splice.
    // The test temporarily omits the graph only to avoid unrelated graph reward
    // side effects; GoalManager's goal removal and drive-specific behavior remain real.
    const graph = agent.graph;
    agent.graph = null;
    try {
      await goalManager.completeGoal(firstGoal.sdr, true);
    } finally {
      agent.graph = graph;
    }
    assert.equal(
      goalManager.goals.some(goal => goal.id === firstGoal.id),
      false,
      "GoalManager.completeGoal must remove the completed gap goal",
    );

    agent.graph.nodes.get("node-0").lbl = "anemometer";
    cognition._identifyLogicalGaps();
    await new Promise(resolve => setImmediate(resolve));

    const remainingGapGoals = goalManager.goals.filter(goal =>
      goal.drive === "internal_curiosity_gap"
    );
    assert.equal(remainingGapGoals.length, 1);
    assert.match(remainingGapGoals[0].desc, /anemometer/,
      "a new distinct gap must be admitted after real completion releases the slot");
  } finally {
    goalManager.destroy();
  }
});
