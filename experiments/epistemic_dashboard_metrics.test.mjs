import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  MAX_QA_EVIDENCE_SAMPLES,
  appendQAAssessment,
  getAuthenticatedInquirySummary,
  incrementQASkippedSummaryCount,
  getGoalContextResonance,
  normalizeQAAssessment,
  summarizeQAAssessments,
} from "../src/ui/EpistemicDashboardMetrics.js";

test("narrative-summary skips use a separate counter and never enter the QA sample denominator", () => {
  const first = incrementQASkippedSummaryCount(0, {
    status: "SKIPPED_NON_PROPOSITIONAL_SUMMARY",
    reason: "NO_STRUCTURED_SVO_PROPOSITION",
  });
  const ignored = incrementQASkippedSummaryCount(first, {
    status: "INELIGIBLE_PARSE",
  });
  const bounded = incrementQASkippedSummaryCount(Number.MAX_SAFE_INTEGER, {
    status: "SKIPPED_NON_PROPOSITIONAL_SUMMARY",
  });

  assert.equal(first, 1);
  assert.equal(ignored, 1);
  assert.equal(bounded, Number.MAX_SAFE_INTEGER);
  assert.equal(summarizeQAAssessments([]).sampleCount, 0);
});

test("missing QA telemetry remains an unavailable sample, not a zero-percent score", () => {
  const summary = summarizeQAAssessments([]);
  assert.equal(summary.hasSamples, false);
  assert.equal(summary.sampleCount, 0);
  assert.equal(summary.evidenceBackedCount, 0);
  assert.equal(summary.evidenceBackedRate, null);
});

test("high internal coherence is independent from evidence-backed QA yield", () => {
  const assessments = [
    ...Array.from({ length: 12 }, () => ({
      parseEligible: false,
      verificationStatus: "INELIGIBLE_PARSE",
      independentEvidence: false,
      verified: false,
    })),
    ...Array.from({ length: 3 }, () => ({
      parseEligible: true,
      retrievalMatchesExpected: false,
      verificationStatus: "INTERNAL_RETRIEVAL_MISMATCH",
      independentEvidence: false,
      verified: false,
    })),
  ];
  const summary = summarizeQAAssessments(assessments);

  assert.equal(summary.sampleCount, 15);
  assert.equal(summary.evidenceBackedCount, 0);
  assert.equal(summary.evidenceBackedRate, 0);
  assert.equal(summary.independentEvidenceCount, 0);
  assert.equal(summary.verifiedCount, 0);
  assert.equal(summary.counts.ineligibleParse, 12);
  assert.equal(summary.counts.retrievalMismatch, 3);
  assert.equal(
    Object.values(summary.counts).reduce((sum, count) => sum + count, 0),
    15,
    "status mix must account for the full denominator",
  );
});

test("a verified result counts as evidence-backed only when independent evidence is also present", () => {
  const summary = summarizeQAAssessments([
    {
      parseEligible: true,
      verificationStatus: "VERIFIED",
      independentEvidence: true,
      verified: true,
    },
    {
      parseEligible: true,
      verificationStatus: "VERIFIED",
      independentEvidence: false,
      verified: true,
    },
  ]);

  assert.equal(summary.sampleCount, 2);
  assert.equal(summary.independentEvidenceCount, 1);
  assert.equal(summary.verifiedCount, 2);
  assert.equal(summary.evidenceBackedCount, 1);
  assert.equal(summary.evidenceBackedRate, 0.5);
});

test("pending-only samples remain pending and do not become evidence-backed", () => {
  const summary = summarizeQAAssessments([
    { parseEligible: true, verificationStatus: "PENDING", verified: false },
    { parseEligible: true, verificationStatus: "UNVERIFIED", verified: false },
  ]);

  assert.equal(summary.sampleCount, 2);
  assert.equal(summary.evidenceBackedCount, 0);
  assert.equal(summary.evidenceBackedRate, 0);
  assert.equal(summary.counts.pending, 2);
});

test("internal consistency is reported separately from independent evidence", () => {
  const summary = summarizeQAAssessments([
    {
      parseEligible: true,
      internallyConsistent: true,
      independentEvidence: false,
      verified: false,
      verificationStatus: "INTERNAL_CONSISTENCY_ONLY",
    },
  ]);

  assert.equal(summary.internallyConsistentCount, 1);
  assert.equal(summary.evidenceBackedCount, 0);
  assert.equal(summary.counts.internalConsistencyOnly, 1);
});

test("rolling QA window is bounded and does not mutate prior samples or input events", () => {
  const original = [
    Object.freeze({
      parseEligible: true,
      verificationStatus: "INTERNAL_RETRIEVAL_EMPTY",
      independentEvidence: false,
      verified: false,
    }),
  ];
  const event = {
    parseEligible: true,
    verificationStatus: "PENDING",
    independentEvidence: false,
    verified: false,
  };
  const window = appendQAAssessment(original, event, 2);
  const next = appendQAAssessment(window, {
    parseEligible: true,
    verificationStatus: "VERIFIED",
    independentEvidence: true,
    verified: true,
  }, 2);

  assert.equal(original.length, 1);
  assert.equal(window.length, 2);
  assert.equal(next.length, 2);
  assert.equal(next[0].verificationStatus, "PENDING");
  assert.equal(next[1].verificationStatus, "VERIFIED");
  assert.equal(event.verificationStatus, "PENDING");
  assert.equal(MAX_QA_EVIDENCE_SAMPLES, 100);
});

test("rolling window drops old evidence after more than the maximum number of samples", () => {
  let window = [];
  for (let index = 0; index < MAX_QA_EVIDENCE_SAMPLES + 5; index++) {
    window = appendQAAssessment(window, {
      parseEligible: true,
      verificationStatus: index === 0 ? "VERIFIED" : "PENDING",
      independentEvidence: index === 0,
      verified: index === 0,
    });
  }

  const summary = summarizeQAAssessments(window);
  assert.equal(window.length, MAX_QA_EVIDENCE_SAMPLES);
  assert.equal(summary.sampleCount, MAX_QA_EVIDENCE_SAMPLES);
  assert.equal(summary.evidenceBackedCount, 0, "expired samples must not remain in the rolling numerator");
  assert.equal(summary.counts.pending, MAX_QA_EVIDENCE_SAMPLES);
});

test("goal-context resonance returns a bounded internal similarity or unavailable", () => {
  const context = {};
  const goal = { sdr: { hybridSimilarity: value => value === context ? 0.76 : 0.1 } };
  assert.equal(getGoalContextResonance(goal, context), 0.76);
  assert.equal(getGoalContextResonance({ sdr: { hybridSimilarity: () => 1.4 } }, context), 1);
  assert.equal(getGoalContextResonance({ sdr: { hybridSimilarity: () => -0.2 } }, context), 0);
  assert.equal(getGoalContextResonance({ sdr: { hybridSimilarity: () => NaN } }, context), null);
  assert.equal(getGoalContextResonance(null, context), null);
  assert.equal(getGoalContextResonance(goal, null), null);
});

test("authenticated inquiry summary reports validated outcomes separately from QA events", () => {
  const summary = getAuthenticatedInquirySummary({
    getWisdomStatus: () => ({
      totalInquiryAttempts: 8,
      validatedEvidenceCount: 2,
    }),
  });
  assert.deepEqual(summary, {
    totalAttempts: 8,
    validatedOutcomes: 2,
    unvalidatedOutcomes: 6,
  });
  assert.equal(getAuthenticatedInquirySummary(null), null);
  assert.deepEqual(
    getAuthenticatedInquirySummary({
      getWisdomStatus: () => ({ totalInquiryAttempts: 0, validatedEvidenceCount: 0 }),
    }),
    { totalAttempts: 0, validatedOutcomes: 0, unvalidatedOutcomes: 0 },
  );
});

test("normalization is conservative when status fields are missing", () => {
  const event = { parseEligible: null, verified: false };
  const normalized = normalizeQAAssessment(event);
  assert.equal(normalized.verificationStatus, "UNKNOWN");
  assert.equal(normalized.parseEligible, null);
  assert.equal(normalized.independentEvidence, false);
  assert.equal(event.verificationStatus, undefined);
});


test("epistemic dashboard rendering and metric helpers remain VFS-independent", async () => {
  const uiSource = await readFile(new URL("../src/UI.js", import.meta.url), "utf8");
  const helperSource = await readFile(
    new URL("../src/ui/EpistemicDashboardMetrics.js", import.meta.url),
    "utf8",
  );
  const rendererStart = uiSource.indexOf("  _renderEpistemicDashboard(");
  const rendererEnd = uiSource.indexOf("\n  _push(", rendererStart);
  assert.ok(rendererStart >= 0 && rendererEnd > rendererStart);

  const renderer = uiSource.slice(rendererStart, rendererEnd);
  assert.doesNotMatch(uiSource, /from ["'][^"']*vfs(?:_idb)?\.js["']/i);
  assert.doesNotMatch(renderer, /\bVFS\s*\./);
  assert.doesNotMatch(renderer, /\b(?:write|append|delete|conditionalReplace|conditionalDelete)\s*\(/i);
  assert.doesNotMatch(helperSource, /from ["'][^"']*(?:vfs|indexeddb|memory)\.js["']/i);
  assert.doesNotMatch(helperSource, /\bVFS\s*\./);
});


test("dashboard exposes a separate skipped-narrative count without changing QA samples", async () => {
  const [uiSource, htmlSource] = await Promise.all([
    readFile(new URL("../src/UI.js", import.meta.url), "utf8"),
    readFile(new URL("../index.html", import.meta.url), "utf8"),
  ]);
  assert.match(uiSource, /AUTONOMOUS_QA_SKIPPED/);
  assert.match(uiSource, /incrementQASkippedSummaryCount/);
  assert.match(uiSource, /ui-qa-skipped-count/);
  assert.match(htmlSource, /Narrative summaries skipped \(not SVO QA\)/);
  assert.match(htmlSource, /id="ui-qa-skipped-count"/);
});
