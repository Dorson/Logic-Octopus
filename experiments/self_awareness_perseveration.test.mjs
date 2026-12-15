import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const originalSetInterval = globalThis.setInterval;
const originalSetTimeout = globalThis.setTimeout;
const OriginalMessageChannel = globalThis.MessageChannel;

globalThis.setInterval = (...args) => {
  const handle = originalSetInterval(...args);
  handle?.unref?.();
  return handle;
};
globalThis.setTimeout = (...args) => {
  const handle = originalSetTimeout(...args);
  handle?.unref?.();
  return handle;
};
if (typeof OriginalMessageChannel === "function") {
  globalThis.MessageChannel = class UnreffedMessageChannel extends OriginalMessageChannel {
    constructor() {
      super();
      this.port1?.unref?.();
      this.port2?.unref?.();
    }
  };
}
after(() => {
  globalThis.setInterval = originalSetInterval;
  globalThis.setTimeout = originalSetTimeout;
  if (OriginalMessageChannel) globalThis.MessageChannel = OriginalMessageChannel;
});

const [{ SDR }, { bus }, { SelfAwarenessEngine }, { OctetMentalSpace }] = await Promise.all([
  import("../src/core/structs.js"),
  import("../src/core/bus.js"),
  import("../src/engine/SelfAwarenessEngine.js"),
  import("../src/cognition/OctetMentalSpace.js"),
]);
const selfAwarenessSource = await readFile(
  new URL("../src/engine/SelfAwarenessEngine.js", import.meta.url),
  "utf8"
);

function makeHarness() {
  const contextSDR = SDR.simHash("current task goal: maintain stable reasoning");
  const ctxSDR = SDR.simHash("active reasoning context and exploration");
  const loads = [];
  const octetSpace = {
    lastCoherence: 0.72,
    lastEntropy: 0.42,
    loadContext(sdr) {
      loads.push(SDR.from(sdr));
    },
  };
  const agent = {
    graph: {},
    ctxSDR,
    stress: 0,
    workingMemory: {
      contextSDR,
      octetSpace,
      sdm: { read: () => null },
    },
  };
  const engine = new SelfAwarenessEngine(agent);
  const logs = [];
  const unsubscribe = bus.on("SYS_LOG", payload => {
    if (payload?.msg) logs.push({ type: payload.type, msg: String(payload.msg) });
  });
  return { agent, engine, contextSDR, ctxSDR, loads, logs, unsubscribe };
}

function evaluate(engine, state) {
  const sample = state.clone();
  try {
    engine.evaluateWorkspace(sample);
  } finally {
    SDR.release(sample);
  }
}

function complementaryState(state) {
  const out = state.clone();
  for (let i = 0; i < out.b.length; i++) out.b[i] = (~state.b[i]) >>> 0;
  out._pop = -1;
  return out;
}

test("a persistent attractor triggers one intervention, waits for observed divergence, then rearms", () => {
  const harness = makeHarness();
  const stable = SDR.simHash("repeated attractor: boundary conditions and stable inference");
  const divergent = complementaryState(stable);
  const nextDistinct = SDR.simHash("new workspace regime: causal control and evidence-guided planning");
  try {
    assert.doesNotMatch(
      selfAwarenessSource,
      /crystallizeSentenceToLattice/,
      "self-awareness interventions must not be crystallized as resolved knowledge"
    );
    assert.ok(stable.hybridSimilarity(divergent) < 0.88, "fixture states must be distinguishable");

    // Four identical observations give the detector three prior matches.
    for (let i = 0; i < 4; i++) evaluate(harness.engine, stable);

    const detections = () => harness.logs.filter(x => /(?:Persistent cognitive attractor detected|Cognitive Perseveration Detected)/i.test(x.msg));
    const recoveries = () => harness.logs.filter(x => /Workspace divergence observed.*detector rearmed/i.test(x.msg));

    assert.equal(detections().length, 1, "the initial attractor should trigger exactly one intervention");
    assert.equal(harness.engine.perseverationInterventionCount, 1);
    assert.equal(harness.engine.perseverationRecoveryCount, 0);
    assert.equal(harness.engine.recoveryPending, true, "the detector must wait for recovery evidence");
    assert.equal(harness.engine.recoveryDivergenceStreak, 0);
    assert.equal(harness.engine.recentAttractors.length, 1, "history must be reset to the post-intervention state");
    assert.ok(
      harness.engine.recentAttractors[0].hybridSimilarity(harness.loads.at(-1)) > 0.999,
      "the retained history entry must match the state actually loaded into the workspace within numeric similarity tolerance"
    );

    assert.doesNotMatch(
      detections()[0].msg,
      /resolved/i,
      "the detection message must not claim successful resolution before observing recovery"
    );

    // A workspace that remains in the same attractor must not cause another
    // de-trapping kick every three seconds.
    for (let i = 0; i < 16; i++) evaluate(harness.engine, stable);
    assert.equal(detections().length, 1, "a persistent unresolved episode must not spam repeated kicks");
    assert.equal(harness.engine.recoveryPending, true);
    assert.equal(
      harness.logs.filter(x => /recovery not yet observed/i.test(x.msg)).length,
      1,
      "persistent failure should produce one explicit unresolved-recovery warning"
    );

    // Two consecutive observations that diverge from the old attractor are
    // sufficient to record observed recovery and re-arm the detector.
    evaluate(harness.engine, divergent);
    assert.equal(harness.engine.recoveryDivergenceStreak, 1);
    evaluate(harness.engine, divergent);
    assert.equal(harness.engine.recoveryPending, false);
    assert.equal(harness.engine.recoveryAnchor, null);
    assert.equal(recoveries().length, 1);
    assert.equal(harness.engine.perseverationInterventionCount, 1);
    assert.equal(harness.engine.perseverationRecoveryCount, 1);
    assert.equal(harness.engine.recoveryUnresolvedWarningCount, 1);


    assert.ok(harness.engine.recoveredWorkspaceAnchor, "the observed post-intervention state must become the new baseline");
    assert.ok(
      harness.engine.recoveredWorkspaceAnchor.hybridSimilarity(divergent) > 0.999,
      "the recovered baseline must be the state whose divergence was actually observed within numeric similarity tolerance"
    );

    // A stable post-intervention state is not itself a new pathology.
    for (let i = 0; i < 16; i++) evaluate(harness.engine, divergent);
    assert.equal(detections().length, 1, "the same recovered state must not trigger another intervention");
    assert.equal(harness.engine.recoveryPending, false);
    assert.equal(harness.engine.perseverationInterventionCount, 1);

    // This part tests baseline re-arming independently of the timed dwell gate.
    harness.engine.perseverationMinDurationMs = 0;

    // One transient departure must not discard the recovered baseline.
    assert.ok(nextDistinct.hybridSimilarity(divergent) < 0.88, "new regime fixture must be distinct");
    evaluate(harness.engine, nextDistinct);
    assert.equal(harness.engine.recoveredWorkspaceDivergenceStreak, 1);
    evaluate(harness.engine, divergent);
    assert.equal(harness.engine.recoveredWorkspaceDivergenceStreak, 0);
    assert.ok(harness.engine.recoveredWorkspaceAnchor);

    // Two consecutive samples from a distinct regime release the old baseline;
    // recurrence detection then identifies a genuinely persistent new attractor.
    evaluate(harness.engine, nextDistinct);
    assert.equal(harness.engine.recoveredWorkspaceDivergenceStreak, 1);
    evaluate(harness.engine, nextDistinct);
    assert.equal(harness.engine.recoveredWorkspaceAnchor, null);
    assert.equal(harness.engine.recoveredWorkspaceDivergenceStreak, 0);
    assert.equal(detections().length, 1);

    for (let i = 0; i < 3; i++) evaluate(harness.engine, nextDistinct);
    assert.equal(detections().length, 2, "a later distinct persistent attractor remains detectable");
    assert.equal(harness.engine.perseverationInterventionCount, 2);
    assert.equal(harness.engine.perseverationRecoveryCount, 1);
    assert.equal(harness.engine.recoveryPending, true);
  } finally {
    harness.unsubscribe();
    harness.engine.destroy();
    SDR.release(stable);
    SDR.release(divergent);
    SDR.release(nextDistinct);
    SDR.release(harness.contextSDR);
    SDR.release(harness.ctxSDR);
    for (const loaded of harness.loads) SDR.release(loaded);
    globalThis.setInterval = originalSetInterval;
  }

  assert.equal(harness.engine.recentAttractors.length, 0, "destroy must release attractor history");
  assert.equal(harness.engine.recoveryAnchor, null, "destroy must release the pending recovery anchor");
  assert.equal(harness.engine.recoveredWorkspaceAnchor, null, "destroy must release the recovered workspace baseline");
});

test("a recurrent state must persist for the configured dwell time before intervention", () => {
  const harness = makeHarness();
  const stable = SDR.simHash("persistent attractor dwell: repeated causal inference");
  const originalNow = Date.now;
  let fakeMonotonicNow = 100_000;
  Date.now = () => 100_000;
  harness.engine._monotonicNow = () => fakeMonotonicNow;

  try {
    harness.engine.perseverationInterventionCount = 1; // Model a previously recovered episode.
    harness.engine.perseverationMinDurationMs = 60_000;
    for (let i = 0; i < 4; i++) evaluate(harness.engine, stable);
    assert.equal(harness.engine.perseverationInterventionCount, 1, "the modeled prior intervention must remain the only intervention before the dwell expires");
    assert.equal(harness.engine.perseverationCandidateSamples, 1);

    fakeMonotonicNow += 59_999;
    Date.now = () => -3_600_000; // A wall-clock correction must not accelerate or rewind elapsed dwell.
    evaluate(harness.engine, stable);
    evaluate(harness.engine, stable);
    assert.equal(harness.engine.perseverationInterventionCount, 1, "fast repeated samples alone cannot trigger a new intervention");
    assert.equal(harness.engine.perseverationCandidateSamples, 3);

    fakeMonotonicNow += 1;
    evaluate(harness.engine, stable);
    assert.equal(harness.engine.perseverationInterventionCount, 2, "a recurrent state becomes eligible only after its full dwell interval");
    assert.equal(harness.engine.recoveryPending, true);
  } finally {
    Date.now = originalNow;
    harness.unsubscribe();
    harness.engine.destroy();
    SDR.release(stable);
    SDR.release(harness.contextSDR);
    SDR.release(harness.ctxSDR);
    for (const loaded of harness.loads) SDR.release(loaded);
  }
  assert.equal(harness.engine.perseverationCandidateAnchor, null, "destroy must release any candidate anchor");
});

test("non-repeating workspace states do not trigger the attractor intervention", () => {
  const harness = makeHarness();
  const states = [
    "topic alpha: causal evidence and inference",
    "topic beta: memory consolidation and retrieval",
    "topic gamma: graph topology and semantic relations",
    "topic delta: adaptive control and feedback",
    "topic epsilon: independent verification and uncertainty",
    "topic zeta: exploration and information gain",
  ].map(text => SDR.simHash(text));

  try {
    for (const state of states) evaluate(harness.engine, state);
    assert.equal(harness.logs.filter(x => /(?:Persistent cognitive attractor detected|Cognitive Perseveration Detected)/i.test(x.msg)).length, 0);
    assert.equal(harness.engine.recoveryPending, false);
  } finally {
    harness.unsubscribe();
    harness.engine.destroy();
    for (const state of states) SDR.release(state);
    SDR.release(harness.contextSDR);
    SDR.release(harness.ctxSDR);
    for (const loaded of harness.loads) SDR.release(loaded);
    globalThis.setInterval = originalSetInterval;
  }
});


test("real OctetMentalSpace broadcast retains the intervention and verifies observed recovery", () => {
  const stable = SDR.simHash("octet workspace attractor: stable causal inference");
  const ctxSDR = SDR.simHash("current task context");
  const octetSpace = new OctetMentalSpace();
  octetSpace.lastCoherence = 0.72;
  octetSpace.lastEntropy = 0.42;
  octetSpace.loadContext(stable);

  const agent = {
    ctxSDR,
    stress: 0,
    workingMemory: {
      contextSDR: stable,
      octetSpace,
      sdm: { read: () => null },
    },
  };
  const engine = new SelfAwarenessEngine(agent);
  const logs = [];
  const unsubscribe = bus.on("SYS_LOG", payload => {
    if (payload?.msg) logs.push(String(payload.msg));
  });
  const broadcastAndEvaluate = () => {
    const sample = octetSpace.broadcast();
    try {
      engine.evaluateWorkspace(sample);
      return sample.clone();
    } finally {
      SDR.release(sample);
    }
  };

  try {
    for (let i = 0; i < 4; i++) {
      const current = broadcastAndEvaluate();
      SDR.release(current);
    }

    assert.equal(engine.recoveryPending, true, "the real workspace should detect the repeated attractor");
    assert.ok(engine.recoveryAnchor);
    const postIntervention = octetSpace.broadcast();
    try {
      const similarityToOldAttractor = postIntervention.hybridSimilarity(engine.recoveryAnchor);
      assert.ok(
        similarityToOldAttractor < engine.perseverationThreshold,
        `loadContext/broadcast must retain the de-trapped state (similarity was ${similarityToOldAttractor.toFixed(3)})`
      );
    } finally {
      SDR.release(postIntervention);
    }

    const firstPostKick = broadcastAndEvaluate();
    SDR.release(firstPostKick);
    assert.equal(engine.recoveryPending, true, "one changed sample is not enough to re-arm");
    assert.equal(engine.recoveryDivergenceStreak, 1);

    const secondPostKick = broadcastAndEvaluate();
    SDR.release(secondPostKick);
    assert.equal(engine.recoveryPending, false, "two consecutive changed real broadcasts should verify divergence");
    assert.ok(logs.some(msg => /Workspace divergence observed.*detector rearmed/i.test(msg)));
    assert.equal(logs.filter(msg => /(?:Persistent cognitive attractor detected|Cognitive Perseveration Detected)/i.test(msg)).length, 1);
    assert.equal(engine.perseverationInterventionCount, 1);
    assert.equal(engine.perseverationRecoveryCount, 1);

    // Repeated real broadcasts at the recovered workspace state stay quiet.
    for (let i = 0; i < 16; i++) {
      const settled = broadcastAndEvaluate();
      SDR.release(settled);
    }
    assert.equal(engine.perseverationInterventionCount, 1);
    assert.equal(engine.perseverationRecoveryCount, 1);
    assert.equal(engine.recoveryPending, false);
  } finally {
    unsubscribe();
    engine.destroy();
    octetSpace.destroy();
    SDR.release(stable);
    SDR.release(ctxSDR);
  }
  assert.equal(engine.recoveredWorkspaceAnchor, null, "real workspace teardown must release the recovery baseline");
});
