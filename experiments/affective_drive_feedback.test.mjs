import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BitwiseEmotionalModel } from "../src/cognition/BitwiseEmotionalModel.js";
import { CognitionManager } from "../src/agent/CognitionManager.js";
import { SDR } from "../src/core/structs.js";

function makeModel() {
  const model = new BitwiseEmotionalModel();
  return model;
}

function withObservedCadence(model, updateMethod, metrics) {
  // The production audit's SYS_METRICS intervals were 322–523 ms (median 402 ms).
  // Freeze Date.now within this synchronous update so paired controls receive
  // exactly the same 400 ms delta without wall-clock sleeps.
  const realNow = Date.now;
  try {
    Date.now = () => 1_000_000;
    model.lastTime = 999_600;
    return updateMethod.call(model, metrics);
  } finally {
    Date.now = realNow;
  }
}

function advanceObservedTick(model, metrics) {
  return withObservedCadence(model, model.update, metrics);
}

function advanceCognitiveTick(model, metrics) {
  return withObservedCadence(model, model.updateFromCognition, metrics);
}

function releaseModel(model) {
  if (model?.state) SDR.release(model.state);
}

test("one ledger-authenticated progress pulse changes primary drives without being replayed", () => {
  const stagnant = makeModel();
  const progressing = makeModel();
  const receipt = Object.freeze({ validated: true, evidenceGain: 0.2 });
  const forgedRecord = Object.freeze({ validated: true, evidenceGain: 1 });
  const ledger = { isValidationRecord: value => value === receipt };

  try {
    assert.equal(progressing.queueValidatedEvidenceProgress(forgedRecord, ledger), false,
      "a caller-created object cannot manufacture a validation record");
    assert.equal(progressing.queueValidatedEvidenceProgress(receipt, ledger), true);
    assert.equal(progressing.queueValidatedEvidenceProgress(receipt, ledger), false,
      "the same receipt cannot queue a second pulse");

    const sharedMetrics = {
      novelty: 0.0015,
      predictionError: 0,
      vmStress: 0,
      coherence: 0.98,
      success: 0.2, // Identical non-authoritative fitness-derived affect input.
      energy: 1,
    };

    let stagnantState;
    let progressingState;
    for (let tick = 0; tick < 8; tick++) {
      stagnantState = advanceCognitiveTick(stagnant, sharedMetrics);
      progressingState = advanceCognitiveTick(progressing, sharedMetrics);
    }

    assert.ok(
      progressingState.curiosity > stagnantState.curiosity + 0.01 ||
      progressingState.boredom < stagnantState.boredom - 0.01,
      [
        "A validated evidence-progress pulse must make the primary drive state distinguishable from an otherwise identical no-progress trajectory.",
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

test("raw fitness-derived success may affect valence but does not itself reward primary drives", () => {
  const noSuccess = makeModel();
  const fitnessProxy = makeModel();

  try {
    const sharedMetrics = {
      novelty: 0.0015,
      predictionError: 0,
      vmStress: 0,
      coherence: 0.98,
      verifiedProgress: 0,
      energy: 1,
    };

    let noSuccessState;
    let fitnessProxyState;
    for (let tick = 0; tick < 18; tick++) {
      noSuccessState = advanceObservedTick(noSuccess, { ...sharedMetrics, success: 0 });
      fitnessProxyState = advanceObservedTick(fitnessProxy, { ...sharedMetrics, success: 0.2 });
    }

    assert.equal(fitnessProxyState.curiosity, noSuccessState.curiosity);
    assert.equal(fitnessProxyState.boredom, noSuccessState.boredom);
    assert.ok(fitnessProxyState.valence > noSuccessState.valence);
  } finally {
    releaseModel(noSuccess);
    releaseModel(fitnessProxy);
  }
});

test("CognitionManager forwards only authenticated receipts; the model caps and consumes the pulse once", () => {
  const acceptedRecords = new WeakSet();
  const receipt = Object.freeze({ validated: true, evidenceGain: 0.2 });
  const secondReceipt = Object.freeze({ validated: true, evidenceGain: 0.9 });
  const forgedRecord = Object.freeze({ validated: true, evidenceGain: 0.9 });
  acceptedRecords.add(receipt);
  acceptedRecords.add(secondReceipt);

  const emotions = makeModel();
  const expectedMax = makeModel();
  const maxReceipt = Object.freeze({ validated: true, evidenceGain: 1 });
  acceptedRecords.add(maxReceipt);
  const ledger = { isValidationRecord: value => acceptedRecords.has(value) };
  assert.equal(expectedMax.queueValidatedEvidenceProgress(maxReceipt, ledger), true);

  const cognition = Object.create(CognitionManager.prototype);
  cognition.agent = {
    emotions,
    epistemicEvidenceLedger: ledger,
    knowledge: {
      getStructuredConflictSummary: () => ({ totalConflicts: 0 }),
    },
    truthMaintenanceEngine: {
      getActiveConflictMetrics: () => ({ activeExternalNogoodCount: 0 }),
    },
    entropy: 0.5,
    coherence: 0.6,
  };
  cognition._appliedValidationRecords = new WeakSet();

  try {
    const first = cognition.applyValidatedEvidenceDelta(receipt);
    assert.equal(first.applied, true);
    const second = cognition.applyValidatedEvidenceDelta(secondReceipt);
    assert.equal(second.applied, true);

    const duplicate = cognition.applyValidatedEvidenceDelta(receipt);
    assert.equal(duplicate.applied, false);
    const forged = cognition.applyValidatedEvidenceDelta(forgedRecord);
    assert.equal(forged.applied, false);

    const metrics = {
      novelty: 0.0015,
      predictionError: 0,
      vmStress: 0,
      coherence: 0.98,
      success: 0.2,
      energy: 1,
    };
    const afterFirst = advanceCognitiveTick(emotions, metrics);
    const expectedFirst = advanceCognitiveTick(expectedMax, metrics);
    assert.equal(afterFirst.curiosity, expectedFirst.curiosity);
    assert.equal(afterFirst.boredom, expectedFirst.boredom,
      "two valid receipts saturate at the same bounded pulse as evidenceGain 1");

    const afterSecond = advanceCognitiveTick(emotions, metrics);
    const expectedSecond = advanceCognitiveTick(expectedMax, metrics);
    assert.equal(afterSecond.curiosity, expectedSecond.curiosity);
    assert.equal(afterSecond.boredom, expectedSecond.boredom,
      "the queued evidence pulse is consumed once and is not replayed on the next update");
  } finally {
    releaseModel(emotions);
    releaseModel(expectedMax);
  }
});

test("CognitionManager passes opaque records to the private queue and consumes it only on the cognitive path", async () => {
  const managerSource = await readFile(
    new URL("../src/agent/CognitionManager.js", import.meta.url),
    "utf8",
  );
  const applyStart = managerSource.indexOf("  applyValidatedEvidenceDelta(evidenceValidation) {");
  const metaStart = managerSource.indexOf("  metaReasoning(options = {}) {");
  assert.ok(applyStart >= 0 && metaStart > applyStart);
  const applyBlock = managerSource.slice(applyStart, metaStart);
  const metaBlock = managerSource.slice(metaStart, metaStart + 2_000);

  assert.match(applyBlock, /queueValidatedEvidenceProgress\(evidenceValidation, ledger\)/);
  assert.match(metaBlock, /const emotionalUpdate = typeof a\.emotions\.updateFromCognition/);
  assert.ok(metaBlock.includes("a.emotions.updateFromCognition.bind(a.emotions)"));
  assert.ok(metaBlock.includes("a.emotions.update.bind(a.emotions)"));
  assert.doesNotMatch(metaBlock, /verifiedProgress:/);
  assert.doesNotMatch(metaBlock, /pendingVerifiedDriveGain/);

  const modelSource = await readFile(
    new URL("../src/cognition/BitwiseEmotionalModel.js", import.meta.url),
    "utf8",
  );
  assert.match(modelSource, /#pendingVerifiedDriveGain/);
  assert.match(modelSource, /queueValidatedEvidenceProgress\(evidenceValidation, evidenceLedger\)/);
  assert.match(modelSource, /updateFromCognition\(metrics = \{\}\)/);
  assert.match(modelSource, /return this\.#updateWithProgress\(metrics, 0\)/);
  assert.doesNotMatch(modelSource, /metrics\.verifiedProgress/);
});

test("public numeric affect metrics cannot forge or consume verified progress", () => {
  const control = makeModel();
  const spoofed = makeModel();
  const receipt = Object.freeze({ validated: true, evidenceGain: 0.2 });
  const ledger = { isValidationRecord: value => value === receipt };
  try {
    assert.equal(spoofed.queueValidatedEvidenceProgress(receipt, ledger), true);

    // Public/tool update accepts ordinary metrics but cannot inject or consume credit.
    const controlPublic = advanceObservedTick(control, {
      novelty: 0.0015, predictionError: 0, vmStress: 0,
      coherence: 0.98, success: 0.2, energy: 1,
    });
    const spoofedPublic = advanceObservedTick(spoofed, {
      novelty: 0.0015, predictionError: 0, vmStress: 0,
      coherence: 0.98, success: 0.2, verifiedProgress: 1, energy: 1,
    });
    assert.equal(spoofedPublic.curiosity, controlPublic.curiosity);
    assert.equal(spoofedPublic.boredom, controlPublic.boredom);

    // Only the cognitive update consumes the previously queued, authenticated pulse.
    const controlCognitive = advanceCognitiveTick(control, {
      novelty: 0.0015, predictionError: 0, vmStress: 0,
      coherence: 0.98, success: 0.2, energy: 1,
    });
    const spoofedCognitive = advanceCognitiveTick(spoofed, {
      novelty: 0.0015, predictionError: 0, vmStress: 0,
      coherence: 0.98, success: 0.2, verifiedProgress: 1, energy: 1,
    });
    assert.ok(spoofedCognitive.curiosity > controlCognitive.curiosity + 0.01);
  } finally {
    releaseModel(control);
    releaseModel(spoofed);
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
