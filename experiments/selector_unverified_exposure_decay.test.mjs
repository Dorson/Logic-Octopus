import test from "node:test";
import assert from "node:assert/strict";

import { AutonomousThoughtSelector } from "../src/cognition/AutonomousThoughtSelector.js";

function scoreCandidate(selector, type, seed) {
  const result = selector.evaluateCandidateInquiries([{
    seed,
    concept: seed,
    type,
    // A caller-owned zero vector avoids allocating a temporary selector SDR.
    sdr: { b: new Uint32Array(8) },
  }])[0];
  assert.ok(result, `expected a score for ${type}`);
  return result;
}

test("repeated unverified attempts decay exploration exposure without becoming evidence", t => {
  const selector = new AutonomousThoughtSelector({ curiosity: 0.1 });
  t.after(() => selector.destroy());

  const initialFrontier = scoreCandidate(
    selector,
    "FRONTIER_EXPLORATION",
    "untouched frontier candidate"
  );
  assert.ok(initialFrontier.explorationBonus > 1);

  const attempts = 69;
  for (let index = 0; index < attempts; index += 1) {
    const outcome = selector.recordInquiryOutcome(
      {
        seed: `unverified frontier attempt ${index}`,
        concept: `frontier target ${index}`,
        type: "FRONTIER_EXPLORATION",
      },
      { verificationStatus: "INTERNAL_SUPPORT" }
    );
    assert.equal(outcome.evidenceValidated, false);
    assert.equal(outcome.wisdomDelta, 0);
  }

  const repeatedFrontier = scoreCandidate(
    selector,
    "FRONTIER_EXPLORATION",
    "a new but same-class frontier candidate"
  );
  assert.ok(
    repeatedFrontier.explorationBonus < initialFrontier.explorationBonus * 0.25,
    `expected exposure bonus to decay; initial=${initialFrontier.explorationBonus}, after=${repeatedFrontier.explorationBonus}`
  );

  // The attempt history is an operational exposure signal only. None of the
  // independently validated evidence or wisdom counters may advance.
  assert.equal(repeatedFrontier.validationSampleCount, 0);
  assert.equal(repeatedFrontier.verificationYield, 0.4,
    "the neutral Laplace evidence-yield prior must remain unchanged");
  assert.equal(selector.validatedEvidenceCount, 0);
  assert.equal(selector.wisdomScore, 0);
  assert.equal(selector.epistemicMaturity, 0.05);

  const frontierStats = selector.yieldByType.get("FRONTIER_EXPLORATION");
  assert.equal(frontierStats.total, attempts);
  assert.equal(frontierStats.unverified, attempts);
  assert.equal(frontierStats.verified, 0);
  assert.equal(frontierStats.revised, 0);
  assert.equal(frontierStats.disproven, 0);

  const unseenType = scoreCandidate(
    selector,
    "UNSEEN_INQUIRY_TYPE",
    "a distinct candidate from an untried producer"
  );
  assert.ok(
    unseenType.explorationBonus > repeatedFrontier.explorationBonus,
    "an untried inquiry type should retain exploration opportunity"
  );
});
