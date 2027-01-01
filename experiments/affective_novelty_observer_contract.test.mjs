import test from "node:test";
import assert from "node:assert/strict";
import { hasAffectiveNoveltyLifecycleEvidence } from "./affective_novelty_observer_contract.mjs";

test("legacy exact baseline is accepted only with measured graph/context novelty refreshes", () => {
  const valid = {
    affectiveNoveltyBaselineCompatibilityMode: true,
    metricRefreshCount: 18,
    graphNoveltyRefreshCount: 3,
    contextNoveltyRefreshCount: 8,
    affectiveNoveltyReadCount: 0,
    recordedAffectiveNoveltyInputCount: 0,
  };
  assert.equal(hasAffectiveNoveltyLifecycleEvidence(valid), true);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    ...valid,
    graphNoveltyRefreshCount: 0,
    contextNoveltyRefreshCount: 0,
  }), false);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    ...valid,
    metricRefreshCount: 0,
  }), false);
});

test("candidate requires the trusted recorder, actual getter reads and a recorded input", () => {
  const valid = {
    affectiveNoveltyBaselineCompatibilityMode: false,
    affectiveNoveltyRecorderAvailable: true,
    metricRefreshCount: 16,
    affectiveNoveltyReadCount: 150,
    recordedAffectiveNoveltyInputCount: 5,
  };
  assert.equal(hasAffectiveNoveltyLifecycleEvidence(valid), true);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    ...valid,
    affectiveNoveltyReadCount: 0,
  }), false);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    ...valid,
    recordedAffectiveNoveltyInputCount: 0,
  }), false);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    ...valid,
    affectiveNoveltyRecorderAvailable: false,
  }), false);
});

test("missing and malformed lifecycle telemetry fails closed", () => {
  assert.equal(hasAffectiveNoveltyLifecycleEvidence(null), false);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({}), false);
  assert.equal(hasAffectiveNoveltyLifecycleEvidence({
    affectiveNoveltyBaselineCompatibilityMode: true,
    metricRefreshCount: "18",
    graphNoveltyRefreshCount: 3,
    contextNoveltyRefreshCount: 2,
  }), false);
});
