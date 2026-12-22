import test from "node:test";
import assert from "node:assert/strict";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { SDR } from "../src/core/structs.js";

function makeModel() {
  const model = new BitwiseEmotionalModel();
  return model;
}

function advanceObservedTick(model, metrics) {
  // The production audit's SYS_METRICS intervals were 322–523 ms (median 402 ms).
  // Use 400 ms deterministically so the fixture matches the observed update cadence
  // without wall-clock sleeps or forcing dt to its one-second clamp.
  model.lastTime = Date.now() - 400;
  return model.update(metrics);
}

function releaseModel(model) {
  if (model?.state) SDR.release(model.state);
}

test("positive progress feedback prevents the drive state matching an otherwise identical stagnant trajectory", () => {
  const stagnant = makeModel();
  const progressing = makeModel();

  try {
    const sharedMetrics = {
      novelty: 0.0015,
      predictionError: 0,
      vmStress: 0,
      coherence: 0.98,
      energy: 1,
    };

    let stagnantState;
    let progressingState;
    for (let tick = 0; tick < 18; tick++) {
      stagnantState = advanceObservedTick(stagnant, {
        ...sharedMetrics,
        success: 0,
      });
      progressingState = advanceObservedTick(progressing, {
        ...sharedMetrics,
        // CognitionManager currently supplies 0.2 when agent.fitness > 0.5.
        success: 0.2,
      });
    }

    assert.ok(
      progressingState.curiosity > stagnantState.curiosity + 0.01 ||
      progressingState.boredom < stagnantState.boredom - 0.01,
      [
        "Positive success feedback must make the primary drive state distinguishable from an otherwise identical stagnant trajectory.",
        "Observed stagnant=" + JSON.stringify({
          curiosity: stagnantState.curiosity,
          boredom: stagnantState.boredom,
          valence: stagnantState.valence,
        }),
        "Observed progressing=" + JSON.stringify({
          curiosity: progressingState.curiosity,
          boredom: progressingState.boredom,
          valence: progressingState.valence,
        }),
      ].join("\n"),
    );
  } finally {
    releaseModel(stagnant);
    releaseModel(progressing);
  }
});

test("sustained low novelty without progress still increases boredom", () => {
  const model = makeModel();
  try {
    const before = model.boredom;
    let state;
    for (let tick = 0; tick < 10; tick++) {
      state = advanceObservedTick(model, {
        novelty: 0.0015,
        predictionError: 0,
        vmStress: 0,
        coherence: 0.98,
        success: 0,
        energy: 1,
      });
    }

    assert.ok(state.boredom > before + 0.5);
  } finally {
    releaseModel(model);
  }
});

test("genuine contextual novelty can recover boredom after a stagnant period", () => {
  const model = makeModel();
  try {
    let state;
    for (let tick = 0; tick < 18; tick++) {
      state = advanceObservedTick(model, {
        novelty: 0.0015,
        predictionError: 0,
        vmStress: 0,
        coherence: 0.98,
        success: 0,
        energy: 1,
      });
    }
    const saturatedBoredom = state.boredom;
    const depletedCuriosity = state.curiosity;

    for (let tick = 0; tick < 3; tick++) {
      state = advanceObservedTick(model, {
        novelty: 0.30,
        predictionError: 0,
        vmStress: 0,
        coherence: 0.98,
        success: 0.2,
        energy: 1,
      });
    }

    assert.ok(state.boredom < saturatedBoredom - 0.5);
    assert.ok(state.curiosity > depletedCuriosity);
  } finally {
    releaseModel(model);
  }
});

test("emotional-model output stays finite and bounded across measured novelty extremes", () => {
  const model = makeModel();
  try {
    const samples = [
      { novelty: 0, success: 0 },
      { novelty: 0.0015, success: 0.2 },
      { novelty: 0.15, success: 0.2 },
      { novelty: 0.30, success: 0.2 },
      { novelty: 1, success: 1 },
    ];

    for (const sample of samples) {
      const state = advanceObservedTick(model, {
        ...sample,
        predictionError: 0,
        vmStress: 0,
        coherence: 0.98,
        energy: 1,
      });
      for (const key of ["curiosity", "boredom", "stress", "coherence", "energy", "valence", "arousal", "dominance"]) {
        assert.ok(Number.isFinite(state[key]), key + " must remain finite");
      }
      assert.ok(state.curiosity >= 0 && state.curiosity <= 1);
      assert.ok(state.boredom >= 0 && state.boredom <= 1);
    }
  } finally {
    releaseModel(model);
  }
});
