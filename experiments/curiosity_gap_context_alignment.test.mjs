import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { SDR } from "../src/structs.js";
import { OperationalDriveController } from "../src/cognition/OperationalDriveController.js";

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
    commitment: "OPEN_MINDED"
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


test("a completed curiosity-gap goal releases the exploration slot for a later gap", async () => {
  const { cognition, agent, goalManager, calls } = makeCognition({
    labels: ["radioresistant"],
    curiosity: 0.85,
  });
  cognition._getCuriosityGapContextSimilarity = () => 0.58;

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.addGoal.length, 1);
  assert.equal(
    goalManager.goals.filter(goal => goal.drive === "internal_curiosity_gap").length,
    1,
  );

  // GoalManager.completeGoal() removes the completed goal from this.goals.
  // The curiosity-gap admission guard must follow that authoritative live set,
  // rather than permanently latching after the first successful admission.
  goalManager.goals.splice(
    0,
    goalManager.goals.findIndex(goal => goal.drive === "internal_curiosity_gap") + 1,
  );
  agent.graph.nodes.get("node-0").lbl = "anemometer";

  cognition._identifyLogicalGaps();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(calls.addGoal.length, 2);
  assert.match(calls.addGoal[1][0], /anemometer/);
  assert.equal(
    goalManager.goals.filter(goal => goal.drive === "internal_curiosity_gap").length,
    1,
    "the next distinct gap may occupy the released slot",
  );
});
