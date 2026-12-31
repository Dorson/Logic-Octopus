import test from "node:test";
import assert from "node:assert/strict";

import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";
import { DynamicMetaTuningEngine } from "../src/cognition/DynamicMetaTuningEngine.js";

function createHarness(trustedReceipt) {
  const tuner = new DynamicMetaTuningEngine();
  const recordCalls = [];
  const agent = {
    epistemicEvidenceLedger: {
      isValidationRecord(record) {
        return record === trustedReceipt;
      },
    },
    metaLearner: {
      recordEpistemicOutcome(...args) {
        recordCalls.push(args);
        return tuner.recordStep(...args);
      },
    },
  };
  const selector = new AutonomousThoughtSelector(agent);
  return { selector, tuner, recordCalls, agent };
}

test("unverified internal outcomes count as experience but do not train the epistemic meta-tuner", () => {
  const trustedReceipt = Object.freeze({
    validated: true,
    status: "VERIFIED",
    evidenceGain: 0.99,
  });
  const forgedReceipt = {
    validated: true,
    status: "VERIFIED",
    evidenceGain: 0.99,
  };
  const { selector, tuner, recordCalls } = createHarness(trustedReceipt);

  try {
    const result = selector.recordInquiryOutcome(
      { seed: "unverified semantic association", type: "FRONTIER_EXPLORATION" },
      {
        verificationStatus: "INTERNAL_SUPPORT",
        evidenceValidation: forgedReceipt,
      },
    );

    assert.equal(result.status, "UNVERIFIED");
    assert.equal(result.evidenceValidated, false);
    assert.equal(selector.experienceScore, 1,
      "a completed internal cycle remains visible as experience");
    assert.equal(selector.validatedEvidenceCount, 0);
    assert.equal(selector.wisdomScore, 0);
    assert.equal(selector.inquiryHistory[0].reportedStatus, "INTERNAL_SUPPORT");
    assert.equal(selector.inquiryHistory[0].actualEvidenceGain, 0);

    assert.equal(recordCalls.length, 0,
      "an unverified/no-receipt outcome is not an epistemic tuner observation");
    assert.equal(tuner.history.length, 0);
    assert.equal(tuner.currentRegime, "INITIALIZING");
    assert.equal(tuner.params.usefulWorkThreshold, 0.25,
      "unverified internal support must not relax the work threshold as if evidence were measured");
  } finally {
    selector.destroy();
  }
});

test("an authenticated zero-gain receipt reaches the tuner as exactly zero", () => {
  const trustedReceipt = Object.freeze({
    validated: true,
    status: "VERIFIED",
    evidenceGain: 0,
  });
  const { selector, tuner, recordCalls } = createHarness(trustedReceipt);

  try {
    const result = selector.recordInquiryOutcome(
      { seed: "independently checked zero-gain inquiry", type: "EMPIRICAL_GROUNDING" },
      {
        verificationStatus: "INTERNAL_SUPPORT",
        evidenceValidation: trustedReceipt,
      },
    );

    assert.equal(result.evidenceValidated, true);
    assert.equal(result.actualEvidenceGain, 0);
    assert.equal(selector.validatedEvidenceCount, 1);
    assert.equal(selector.wisdomScore, 2);

    assert.equal(recordCalls.length, 1,
      "an authenticated observation remains eligible to update the epistemic tuner");
    assert.equal(recordCalls[0][0], 0);
    assert.equal(recordCalls[0][1], -0.045);
    assert.equal(tuner.history.length, 1);
    assert.equal(tuner.history[0].evidenceGain, 0,
      "numeric zero is a valid observation, not a request for the default prior");
    assert.equal(tuner.history[0].metadata.status, "VERIFIED");
  } finally {
    selector.destroy();
  }
});
