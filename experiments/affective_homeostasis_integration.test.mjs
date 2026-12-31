import test from "node:test";
import assert from "node:assert/strict";

import { AffectiveHomeostasisEngine } from "../src/cognition/AffectiveHomeostasisEngine.js";
import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { UserTaskLedger } from "../src/cognition/UserTaskLedger.js";
import { FocusedThoughtChainEngine } from "../src/engine/FocusedThoughtChainEngine.js";
import { SDR } from "../src/core/structs.js";

test("homeostasis keeps a restorative interval visible until its cooldown expires", () => {
  const originalNow = Date.now;
  let now = 10_000;
  Date.now = () => now;
  const engine = new AffectiveHomeostasisEngine();

  try {
    for (let index = 0; index < 64 && engine.mode !== "RESTORATIVE_QUIESCENCE"; index += 1) {
      engine.stepCycle({
        informationGain: 0,
        expectedGain: 0.35,
        contradictionDetected: false,
        stepComplexity: 0.5,
      });
    }

    assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE",
      "energy exhaustion must leave the engine in restorative quiescence after stepCycle returns");
    assert.ok(engine.metabolicEnergy < 20, "quiescence must retain the depleted energy state");
    assert.ok(engine.quiescenceCyclesCount >= 1);
    assert.ok(engine.getTelemetry().restorativeQuiescenceRemainingMs > 0,
      "telemetry must expose the remaining restorative interval");

    const energyBeforeExpiry = engine.metabolicEnergy;
    assert.equal(engine.completeRestorativeQuiescence(now + engine.restorativeQuiescenceDurationMs - 1), false,
      "rest must not complete before its deadline");
    assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE");
    assert.equal(engine.metabolicEnergy, energyBeforeExpiry);

    now += engine.restorativeQuiescenceDurationMs;
    assert.equal(engine.completeRestorativeQuiescence(now), true,
      "rest must complete once the monotonic deadline expires");
    assert.equal(engine.mode, "ACTIVE_EXPLORATION");
    assert.equal(engine.metabolicEnergy, 100);
    assert.ok(engine.getTelemetry().restorativeQuiescenceRemainingMs === 0);
  } finally {
    Date.now = originalNow;
  }
});

test("selector pauses before candidate generation during restorative quiescence", () => {
  const engine = new AffectiveHomeostasisEngine();
  engine.mode = "RESTORATIVE_QUIESCENCE";
  engine.metabolicEnergy = 12;
  engine.restorativeQuiescenceUntil = Date.now() + 5_000;

  const selector = new AutonomousThoughtSelector({
    homeostasisEngine: engine,
    metaLearner: { dynamicMetaTuner: { params: { usefulWorkThreshold: 0.25 } } },
  });
  let gatherCalls = 0;
  let evaluateCalls = 0;
  selector.gatherCandidateInquiries = () => {
    gatherCalls += 1;
    return [];
  };
  selector.evaluateCandidateInquiries = () => {
    evaluateCalls += 1;
    return [];
  };

  try {
    const result = selector.selectNextInquiry();
    assert.equal(result.hasUsefulWork, false);
    assert.equal(result.reason, "RESTORATIVE_QUIESCENCE");
    assert.equal(gatherCalls, 0, "the selector must not generate work while homeostasis is resting");
    assert.equal(evaluateCalls, 0, "the selector must not score candidates while homeostasis is resting");
  } finally {
    selector.destroy();
  }
});

test("an inquiry that enters restorative quiescence immediately clears the active-work indicator", () => {
  const engine = new AffectiveHomeostasisEngine();
  engine.metabolicEnergy = 21;
  const selector = new AutonomousThoughtSelector({ homeostasisEngine: engine });

  try {
    assert.equal(selector.hasUsefulWork, true);
    selector.recordInquiryOutcome(
      { seed: "workload exhaustion boundary", type: "CAUSAL_TEST", expectedEvidenceGain: 0.3 },
      { verificationStatus: "INTERNAL_SUPPORT", stepComplexity: 0.5 },
    );

    assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE");
    assert.equal(selector.hasUsefulWork, false,
      "the UI and diagnostics must reflect the REST transition immediately, before the next selection tick");
    assert.equal(selector.validatedEvidenceCount, 0);
    assert.equal(selector.wisdomScore, 0);
  } finally {
    selector.destroy();
  }
});

test("each completed inquiry advances homeostasis once without treating unverified claims as evidence", () => {
  const calls = [];
  const trustedReceipt = Object.freeze({
    validated: true,
    status: "DISPROVEN",
    evidenceGain: 0.65,
  });
  const agent = {
    homeostasisEngine: {
      stepCycle(params) {
        calls.push(params);
        return params;
      },
    },
    epistemicEvidenceLedger: {
      isValidationRecord(record) {
        return record === trustedReceipt;
      },
    },
  };
  const selector = new AutonomousThoughtSelector(agent);

  try {
    const unverified = selector.recordInquiryOutcome(
      { seed: "unverified internal support", type: "CAUSAL_TEST", expectedEvidenceGain: 0.4 },
      {
        verificationStatus: "INTERNAL_SUPPORT",
        evidenceValidation: { validated: true, status: "VERIFIED", evidenceGain: 0.99 },
        stepComplexity: 0.75,
      },
    );

    assert.equal(unverified.evidenceValidated, false);
    assert.equal(calls.length, 1, "an unverified completed inquiry still consumes metabolic work");
    assert.equal(calls[0].informationGain, 0,
      "unverified internal support must contribute zero empirical gain to homeostasis");
    assert.equal(calls[0].evidenceValidated, false,
      "homeostasis must receive the ledger-authenticated evidence disposition explicitly");
    assert.equal(calls[0].expectedGain, 0.4);
    assert.equal(calls[0].contradictionDetected, false);
    assert.equal(calls[0].stepComplexity, 0.75);
    assert.equal(selector.validatedEvidenceCount, 0);
    assert.equal(selector.wisdomScore, 0);

    const disproven = selector.recordInquiryOutcome(
      { seed: "independently disproven inquiry", type: "CAUSAL_TEST", expectedEvidenceGain: 0.5 },
      {
        verificationStatus: "INTERNAL_SUPPORT",
        evidenceValidation: trustedReceipt,
        stepComplexity: 0.5,
      },
    );

    assert.equal(disproven.evidenceValidated, true);
    assert.equal(calls.length, 2, "each completed inquiry must advance homeostasis exactly once");
    assert.equal(calls[1].informationGain, 0.65,
      "only the authenticated receipt contributes observed information gain");
    assert.equal(calls[1].evidenceValidated, true,
      "an authenticated receipt must reset operational no-progress backoff even if its gain is zero");
    assert.equal(calls[1].expectedGain, 0.5);
    assert.equal(calls[1].contradictionDetected, true,
      "only an authenticated DISPROVEN result may signal a contradiction");
    assert.equal(calls[1].stepComplexity, 0.5);
    assert.equal(selector.validatedEvidenceCount, 1);
    assert.equal(selector.wisdomScore, 0);
    assert.equal(selector.yieldByType.get("CAUSAL_TEST").unverified, 1);
    assert.equal(selector.yieldByType.get("CAUSAL_TEST").disproven, 1);
  } finally {
    selector.destroy();
  }
});


test("a ledger-authenticated active user task wakes restorative quiescence", () => {
  const engine = new AffectiveHomeostasisEngine();
  engine.mode = "RESTORATIVE_QUIESCENCE";
  engine.metabolicEnergy = 12;
  engine.restorativeQuiescenceUntil = Date.now() + 5_000;

  const goal = {
    id: "trusted-user-goal",
    desc: "Complete the requested user task",
    isExplicitUserTask: true,
    suspended: false,
    sdr: { b: new Uint32Array(8) },
  };
  const goals = [goal];
  const agent = {
    homeostasisEngine: engine,
    userTaskLedger: {
      sweep() {},
      getTaskProvenanceForGoal(candidate, currentGoals) {
        assert.equal(currentGoals, goals);
        return candidate === goal ? { taskId: "ticket-1", taskIds: ["ticket-1"] } : { taskId: null, taskIds: [] };
      },
    },
    metaprocess: {
      goalManager: {
        goals,
        getCurrentGoal() { return goal; },
      },
    },
  };
  const selector = new AutonomousThoughtSelector(agent);
  let modeAtCandidateGeneration = null;
  selector.gatherCandidateInquiries = () => {
    modeAtCandidateGeneration = engine.mode;
    return [];
  };

  try {
    selector.selectNextInquiry();
    assert.equal(modeAtCandidateGeneration, "ACTIVE_EXPLORATION",
      "a verified, live user task should explicitly wake the restorative engine before candidate generation");
    assert.equal(engine.metabolicEnergy, 100);
    assert.equal(engine.restorativeQuiescenceUntil, null);
  } finally {
    selector.destroy();
  }
});


test("only a live ledger-issued ingress ticket is accepted as active user provenance", () => {
  const authority = Object.freeze({});
  const goalManager = { goals: [] };
  const ledger = new UserTaskLedger(authority);
  assert.equal(ledger.registerGoalManager(authority, goalManager), true);

  const ticket = ledger.issueTicket(authority, goalManager.goals);
  assert.ok(ticket);
  assert.equal(ledger.isActiveTicket(ticket), true);
  assert.equal(ledger.isActiveTicket(Object.freeze({})), false);
  assert.equal(ledger.isActiveTicket(null), false);

  assert.equal(ledger.finishTurn(ticket, goalManager.goals), true);
  assert.equal(ledger.isActiveTicket(ticket), false,
    "a completed user turn must no longer authorize an early wake");
});

test("only an explicit trusted wake may advance homeostasis during a restorative interval", () => {
  const engine = new AffectiveHomeostasisEngine();
  engine.mode = "RESTORATIVE_QUIESCENCE";
  engine.metabolicEnergy = 12;
  engine.restorativeQuiescenceUntil = Date.now() + 5_000;
  engine.consecutiveNoProgressCycles = 17;
  engine.unproductiveRestPeriods = 3;
  engine.restorativeQuiescenceDurationMs = 40_000;

  const held = engine.stepCycle({
    informationGain: 0,
    noProgress: true,
    expectedGain: 0.3,
    stepComplexity: 0.5,
  });
  assert.equal(held.mode, "RESTORATIVE_QUIESCENCE");
  assert.equal(held.stepCount, 0,
    "untrusted background work must not bypass or consume the restorative interval");
  assert.equal(held.metabolicEnergy, 12);
  assert.equal(engine.consecutiveNoProgressCycles, 17,
    "an untrusted attempt must not reset no-evidence scheduling state while resting");
  assert.equal(engine.unproductiveRestPeriods, 3);

  const woken = engine.stepCycle({
    informationGain: 0,
    expectedGain: 0.3,
    stepComplexity: 0.5,
    trustedWake: true,
    noProgress: false,
  });
  assert.equal(woken.mode, "ACTIVE_EXPLORATION");
  assert.equal(engine.stepCount, 1,
    "the explicitly trusted task is accounted as the first post-wake work cycle");
  assert.ok(woken.metabolicEnergy < 100 && woken.metabolicEnergy > 90,
    "the wake restores energy before charging for the trusted task");
  assert.equal(engine.consecutiveNoProgressCycles, 0);
  assert.equal(engine.unproductiveRestPeriods, 0);
  assert.equal(engine.restorativeQuiescenceDurationMs, 10_000);
});

test("selected user-task provenance survives scoring and reaches the homeostasis wake path", () => {
  const authority = Object.freeze(Object.create(null));
  const goalManager = {
    goals: [],
    getCurrentGoal() {
      return this.goals[0] || null;
    },
  };
  const ledger = new UserTaskLedger(authority);
  assert.equal(ledger.registerGoalManager(authority, goalManager), true);

  const goal = {
    id: "selector-provenance-task",
    desc: "Complete the requested user task",
    isExplicitUserTask: true,
    suspended: false,
    priority: 0.7,
    sdr: SDR.simHash("Complete the requested user task"),
  };
  goalManager.goals.push(goal);

  const firstTicket = ledger.issueTicket(authority, goalManager.goals);
  const secondTicket = ledger.issueTicket(authority, goalManager.goals);
  assert.ok(firstTicket && secondTicket);
  assert.equal(ledger.attachGoal(firstTicket, goal, goalManager), true);
  assert.equal(ledger.attachGoal(secondTicket, goal, goalManager), true);
  assert.equal(ledger.finishTurn(firstTicket, goalManager.goals), true);
  assert.equal(ledger.finishTurn(secondTicket, goalManager.goals), true);

  const expectedOwnership = ledger.getTaskProvenanceForGoal(goal, goalManager.goals);
  assert.equal(expectedOwnership.taskId, null,
    "multiple owners must remain ambiguous rather than selecting one");
  assert.equal(expectedOwnership.taskIds.length, 2);

  const homeostasisCalls = [];
  const homeostasisEngine = {
    mode: "ACTIVE_EXPLORATION",
    metabolicEnergy: 100,
    getSearchRadiusMultiplier: () => 1,
    stepCycle(params) {
      homeostasisCalls.push(params);
      return params;
    },
  };
  const agent = {
    userTaskLedger: ledger,
    homeostasisEngine,
    metaprocess: { goalManager },
    graph: { nodes: new Map(), activeNodeSet: new Set() },
    thoughtChain: { learningDesires: [] },
    curiosity: 0.7,
  };
  const selector = new AutonomousThoughtSelector(agent);
  selector.temporalEngine.detectEpistemicBoundaryGaps = () => [];

  try {
    const selection = selector.selectNextInquiry();
    assert.equal(selection.hasUsefulWork, true);
    assert.ok(selection.inquiry, "the current live user task should be selected");
    assert.ok(Number.isFinite(selection.inquiry.goalAlignment),
      "the selected score must preserve goal alignment for the outcome-level progress classifier");

    const selectedProvenance = selector.getCandidateProvenance(selection.inquiry);
    assert.ok(selectedProvenance,
      "private provenance attached during candidate gathering must survive scored-object creation");
    assert.equal(selectedProvenance.taskGoalId, goal.id);
    assert.equal(selectedProvenance.taskId, null);
    assert.deepEqual(selectedProvenance.taskIds, expectedOwnership.taskIds);

    selector.recordInquiryOutcome(selection.inquiry, {
      verificationStatus: "INTERNAL_SUPPORT",
      stepComplexity: 0.5,
    });
    assert.equal(homeostasisCalls.length, 1);
    assert.equal(homeostasisCalls[0].trustedWake, true,
      "the selected ledger-backed task must be recognized without caller-supplied trustedUserTask flags");
    assert.equal(selector.validatedEvidenceCount, 0,
      "trusted task ownership is a wake credential, not independent evidence");
    assert.equal(selector.wisdomScore, 0,
      "trusted task ownership must not create epistemic credit");

    const spoofedRow = selector.evaluateCandidateInquiries([{
      seed: "Unrelated caller-created inquiry metadata",
      type: "FRONTIER_EXPLORATION",
      taskId: expectedOwnership.taskIds[0],
      taskIds: expectedOwnership.taskIds,
      taskGoalId: goal.id,
      sdr: { b: new Uint32Array(8).fill(0x0f0f0f0f) },
    }])[0];
    assert.ok(spoofedRow);
    assert.equal(selector.getCandidateProvenance(spoofedRow), null,
      "copying caller-supplied task metadata into a scored candidate must not create a private provenance record");
  } finally {
    selector.destroy();
    SDR.release(goal.sdr);
  }
});


test("repeated unverified cycles back off restorative intervals without altering evidence state", () => {
  const engine = new AffectiveHomeostasisEngine();
  let now = 50_000;
  const observedDurations = [];

  const stepUnverified = () => engine.stepCycle({
    now: now++,
    informationGain: 0,
    evidenceValidated: false,
    noProgress: true,
    expectedGain: 0.3,
    stepComplexity: 0.5,
  });

  const runUntilRest = () => {
    for (let index = 0; index < 64 && engine.mode !== "RESTORATIVE_QUIESCENCE"; index++) {
      stepUnverified();
    }
    assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE",
      "bounded repeated unverified work must eventually enter restorative quiescence");
    observedDurations.push(engine.restorativeQuiescenceDurationMs);
  };

  runUntilRest();
  for (let period = 1; period < 5; period++) {
    now = engine.restorativeQuiescenceUntil;
    stepUnverified(); // elapsed cooldown completes; this is the first cycle after rest
    runUntilRest();
  }

  assert.deepEqual(observedDurations, [10_000, 20_000, 40_000, 80_000, 80_000],
    "no-evidence rest periods must back off exponentially and remain capped");
  assert.equal(engine.unproductiveRestPeriods, 5);
  assert.ok(engine.consecutiveNoProgressCycles > 0);
  assert.equal(engine.metabolicEnergy < 20, true);
});

test("an authenticated evidence receipt resets no-progress rest backoff even with zero gain", () => {
  const engine = new AffectiveHomeostasisEngine();
  let now = 80_000;

  const step = (evidenceValidated) => engine.stepCycle({
    now: now++,
    informationGain: 0,
    evidenceValidated,
    noProgress: evidenceValidated ? false : true,
    expectedGain: 0.3,
    stepComplexity: 0.5,
  });

  for (let index = 0; index < 64 && engine.mode !== "RESTORATIVE_QUIESCENCE"; index++) {
    step(false);
  }
  assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE");
  assert.equal(engine.unproductiveRestPeriods, 1);
  assert.equal(engine.restorativeQuiescenceDurationMs, 10_000);

  now = engine.restorativeQuiescenceUntil;
  step(true); // the cooldown has elapsed; authenticated evidence is now processed
  assert.equal(engine.consecutiveNoProgressCycles, 0);
  assert.equal(engine.unproductiveRestPeriods, 0);
  assert.equal(engine.restorativeQuiescenceDurationMs, 10_000);

  for (let index = 0; index < 64 && engine.mode !== "RESTORATIVE_QUIESCENCE"; index++) {
    step(false);
  }
  assert.equal(engine.mode, "RESTORATIVE_QUIESCENCE");
  assert.equal(engine.unproductiveRestPeriods, 1,
    "a new no-evidence period after authenticated evidence starts again at the base interval");
  assert.equal(engine.restorativeQuiescenceDurationMs, 10_000);
});


test("only consecutive low-relevance repetitive unverified inquiries count as no-progress", () => {
  const calls = [];
  const selector = new AutonomousThoughtSelector({
    homeostasisEngine: {
      stepCycle(params) {
        calls.push(params);
        return params;
      },
    },
  });
  const record = (seed, producer) => selector.recordInquiryOutcome(
    { seed, type: "FRONTIER_EXPLORATION", expectedEvidenceGain: 0.3 },
    {
      verificationStatus: "INTERNAL_SUPPORT",
      taskContextAlignment: 0,
      goalAlignment: 0.2,
      inquiryProducer: producer,
      stepComplexity: 0.5,
    },
  );

  try {
    record("Explore semantic neighbors of human and inspect typed links", "GRAPH_FRONTIER");
    record("Investigate environmental calibration near the host system", "GRAPH_FRONTIER");
    record("Explore another unrelated concept about sensor reliability", "GRAPH_FRONTIER");
    record("Explore a new curriculum question about semantic modelling", "CURRICULUM_PROBE");

    assert.deepEqual(calls.map(call => call.noProgress), [false, false, true, false],
      "the third low-relevance selection from the same producer/type family counts; a new producer breaks the streak");
    assert.equal(selector.validatedEvidenceCount, 0,
      "operational no-progress classification does not create independent evidence");
    assert.equal(selector.wisdomScore, 0,
      "operational no-progress classification does not alter wisdom");
  } finally {
    selector.destroy();
  }
});


test("continuous selector loop carries goal relevance and trusted producer into chain outcome", async () => {
  const inquiry = {
    seed: "Explore a low-relevance graph frontier",
    type: "FRONTIER_EXPLORATION",
    expectedEvidenceGain: 0.3,
    taskContextAlignment: 0.1,
    goalAlignment: 0.2,
    inputParams: { source: "AUTONOMOUS_THOUGHT_SELECTOR" },
    isTempSDR: false,
  };
  const selector = {
    selectNextInquiry() {
      return { hasUsefulWork: true, inquiry };
    },
    getCandidateProvenance(candidate) {
      assert.equal(candidate, inquiry);
      return { producer: "GRAPH_FRONTIER", taskIds: ["ledger-ticket-17"] };
    },
  };
  const engine = Object.create(FocusedThoughtChainEngine.prototype);
  engine.agent = { thoughtSelector: selector };
  engine.isPonderingChain = false;
  let received = null;
  engine.formulateThoughtChain = async (seed, options) => {
    received = { seed, options };
    return { success: true };
  };

  const result = await engine.stepContinuousThoughtLoop();
  assert.equal(result.success, true);
  assert.equal(received.seed, inquiry.seed);
  assert.equal(received.options.taskContextAlignment, 0.1);
  assert.equal(received.options.goalAlignment, 0.2,
    "goal alignment must survive candidate packaging and reach recordInquiryOutcome");
  assert.equal(received.options.inquiryProducer, "GRAPH_FRONTIER",
    "trusted selector provenance must survive the continuous-loop handoff");
  assert.equal(received.options.trustedUserTask, true,
    "the trusted-task wake bit must be derived from private ledger provenance, not caller fields");
  assert.equal(engine.isPonderingChain, false);
});
