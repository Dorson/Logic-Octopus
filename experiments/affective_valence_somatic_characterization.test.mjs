import test from "node:test";
import assert from "node:assert/strict";

import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { SDR } from "../src/core/structs.js";

function popcount32(value) {
  let bits = value >>> 0;
  let count = 0;
  while (bits !== 0) {
    count += bits & 1;
    bits >>>= 1;
  }
  return count;
}

function makeModel(valence) {
  const model = new BitwiseEmotionalModel();
  Object.assign(model, {
    valence,
    arousal: 0.8,
    dominance: 0.7,
    curiosity: 0.42,
    stress: 0.2,
    boredom: 0.35,
    coherence: 0.7,
    energy: 0.8,
    empathy: 0.9,
  });
  model._encodeSomaticSDR(0);
  return model;
}

test("valence changes somatic curiosity, friction, success and risk signals without rewriting primary drives", () => {
  const positive = makeModel(0.8);
  const negative = makeModel(-0.8);
  const positiveProbe = positive.state.clone();
  const negativeProbe = negative.state.clone();

  try {
    assert.ok(popcount32(positive.state.b[0]) > popcount32(negative.state.b[0]),
      "positive valence must strengthen the somatic curiosity/novelty partition");
    assert.ok(popcount32(negative.state.b[1]) > popcount32(positive.state.b[1]),
      "negative valence must strengthen the somatic stress/friction partition");
    assert.ok(popcount32(positive.state.b[5]) > popcount32(negative.state.b[5]),
      "positive valence must strengthen the somatic success partition");

    assert.ok(positive.getBias().riskAversion < negative.getBias().riskAversion,
      "negative valence must increase the model's reported risk aversion");
    assert.ok(positive.evaluateSomaticCongruence(positiveProbe) > 0,
      "a congruent marker under non-negative valence must remain positive");
    assert.ok(negative.evaluateSomaticCongruence(negativeProbe) < 0,
      "a congruent marker under negative valence must be down-weighted as negative");

    assert.equal(positive.curiosity, negative.curiosity,
      "changing valence alone must not rewrite the separate primary curiosity scalar");
    assert.equal(positive.boredom, negative.boredom,
      "changing valence alone must not rewrite the separate primary boredom scalar");
  } finally {
    SDR.release(positiveProbe);
    SDR.release(negativeProbe);
    positive.destroy();
    negative.destroy();
  }
});

function updateAtElapsedMilliseconds(elapsedMs) {
  const model = new BitwiseEmotionalModel();
  const originalNow = Date.now;
  const fixedNow = 2_000_000;

  try {
    Date.now = () => fixedNow;
    Object.assign(model, {
      lastTime: fixedNow - elapsedMs,
      valence: 0.5,
      arousal: 0.5,
      dominance: 0.7,
      curiosity: 0.4,
      stress: 0,
      boredom: 0.2,
      coherence: 0.7,
      energy: 0.8,
    });

    const snapshot = model.update({
      novelty: 0.1,
      predictionError: 1.0,
      vmStress: 1.0,
      coherence: 0.0,
      success: 0.0,
      energy: 1.0,
    });

    return {
      valence: snapshot.valence,
      arousal: snapshot.arousal,
      dominance: snapshot.dominance,
    };
  } finally {
    Date.now = originalNow;
    model.destroy();
  }
}

for (const elapsedMs of [400, 1000]) {
  test(`VAD remains inside its documented domain after a ${elapsedMs}ms update interval`, () => {
    const state = updateAtElapsedMilliseconds(elapsedMs);
    const violations = [];

    if (!Number.isFinite(state.valence) || state.valence < -1 || state.valence > 1) {
      violations.push(`valence=${state.valence} (expected [-1, 1])`);
    }
    if (!Number.isFinite(state.arousal) || state.arousal < 0 || state.arousal > 1) {
      violations.push(`arousal=${state.arousal} (expected [0, 1])`);
    }
    if (!Number.isFinite(state.dominance) || state.dominance < 0.1 - 1e-12 || state.dominance > 1 + 1e-12) {
      violations.push(`dominance=${state.dominance} (expected [0.1, 1])`);
    }

    assert.deepEqual(violations, [],
      `VAD state escaped its declared range after a ${elapsedMs}ms update: ${violations.join(", ")}`);
  });
}
