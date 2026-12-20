import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const appUrl = process.env.EPISTEMIC_DASHBOARD_URL;
const outputPath = process.env.EPISTEMIC_DASHBOARD_REPORT ||
  "artifacts/epistemic-dashboard-browser.json";

if (!appUrl) throw new Error("EPISTEMIC_DASHBOARD_URL is required.");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
page.on("console", message => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

try {
  const startedAt = Date.now();
  await page.goto(appUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () => Boolean(
      window.Octopus?._booted === true &&
      window.Octopus?.bus &&
      typeof window.Octopus.bus.emit === "function" &&
      typeof window.UI?._updMetrics === "function" &&
      window.UI?._qaEvidenceEventsBound === true &&
      window.UI?._qaSkippedSummaryEventsBound === true
    ),
    null,
    { timeout: 120_000 },
  );

  const browserReport = await page.evaluate(async () => {
    const agent = window.Octopus;
    const ui = window.UI;
    const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
    if (!goalManager) throw new Error("GoalManager was not exposed after boot.");

    const waitForRender = () => new Promise(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });
    const text = id => document.getElementById(id)?.textContent?.trim() ?? null;

    // Reset only the UI's own rolling presentation buffer, so the first state
    // exercises the no-telemetry case regardless of boot-time QA activity.
    ui._qaEvidenceWindow = [];
    ui._qaSkippedSummaryCount = 0;
    const originalGetCurrentGoal = goalManager.getCurrentGoal;
    const originalDashboardGoal = ui._lastDashboardGoal;
    const contextGoal = {
      id: "dashboard-fixture-user-goal",
      desc: "Compare evidence yield with internal coherence",
      drive: "user_ingress",
      isExplicitUserTask: true,
      sdr: {
        hybridSimilarity: context => context === agent.ctxSDR ? 0.76 : 0.1,
      },
    };
    goalManager.getCurrentGoal = () => contextGoal;

    const before = {
      graphNodeCount: agent.graph?.nodes?.size ?? null,
      actionExecutionCount: agent.actionStream?.totalActionsExecuted ?? null,
      goalCount: Array.isArray(goalManager.goals) ? goalManager.goals.length : null,
      wisdomScore: agent.thoughtSelector?.wisdomScore ?? null,
      validatedEvidenceCount: agent.thoughtSelector?.validatedEvidenceCount ?? null,
      epistemicMaturity: agent.epistemicMaturity ?? null,
    };

    try {
      // High internal coherence is intentionally independent from the QA event
      // stream. No factual claim is inserted or promoted by this metrics fixture.
      ui._updMetrics({
        st: 0.05,
        cu: 0.10,
        co: 0.98,
        pr: 0.20,
        bor: 1.0,
        ent: 0.15,
        nd: before.graphNodeCount || 0,
        shf: 0,
        bdg: 1.0,
        state: "ACTIVE",
        fit: 0.75,
        aa: before.actionExecutionCount || 0,
      });
      await waitForRender();

      const initialState = {
        sampleWindow: text("ui-qa-sample-count"),
        skippedSummaryCount: text("ui-qa-skipped-count"),
        evidenceBacked: text("ui-qa-evidence-backed"),
        independentEvidence: text("ui-qa-independent-evidence"),
        verified: text("ui-qa-verified-count"),
        statusMix: text("ui-qa-status-mix"),
        coherence: text("ui-coh"),
        goalContextResonance: text("ui-goal-context-resonance"),
        goalOrigin: text("ui-goal-origin"),
        authenticatedInquiries: text("ui-validated-inquiries"),
      };

      // Skipped narrative summaries are visible separately and must not enter
      // the QA rolling sample denominator or evidence numerator.
      for (let index = 0; index < 5; index++) {
        agent.bus.emit("AUTONOMOUS_QA_SKIPPED", {
          source: "FocusedThoughtChainEngine",
          status: "SKIPPED_NON_PROPOSITIONAL_SUMMARY",
          candidateType: "NARRATIVE_THOUGHT_CHAIN_SUMMARY",
          reason: "NO_STRUCTURED_SVO_PROPOSITION",
          invalidCandidateCount: 0,
          thoughtChainId: index + 1,
        });
      }
      await waitForRender();

      const skippedState = {
        skippedSummaryCount: text("ui-qa-skipped-count"),
        sampleWindow: text("ui-qa-sample-count"),
        evidenceBacked: text("ui-qa-evidence-backed"),
      };

      for (let index = 0; index < 12; index++) {
        agent.bus.emit("AUTONOMOUS_QA_ASSESSED", {
          assertion: `ineligible fixture ${index}`,
          parseEligible: false,
          internallyConsistent: false,
          independentEvidence: false,
          verified: false,
          verificationStatus: "INELIGIBLE_PARSE",
        });
      }
      for (let index = 0; index < 3; index++) {
        agent.bus.emit("AUTONOMOUS_QA_ASSESSED", {
          assertion: `retrieval mismatch fixture ${index}`,
          parseEligible: true,
          retrievalMatchesExpected: false,
          internallyConsistent: false,
          independentEvidence: false,
          verified: false,
          verificationStatus: "INTERNAL_RETRIEVAL_MISMATCH",
        });
      }
      await waitForRender();

      const mixedState = {
        sampleWindow: text("ui-qa-sample-count"),
        skippedSummaryCount: text("ui-qa-skipped-count"),
        evidenceBacked: text("ui-qa-evidence-backed"),
        independentEvidence: text("ui-qa-independent-evidence"),
        verified: text("ui-qa-verified-count"),
        statusMix: text("ui-qa-status-mix"),
        coherence: text("ui-coh"),
        goalContextResonance: text("ui-goal-context-resonance"),
        goalOrigin: text("ui-goal-origin"),
      };

      agent.bus.emit("AUTONOMOUS_QA_ASSESSED", {
        assertion: "verified independent positive-control fixture",
        parseEligible: true,
        retrievalMatchesExpected: true,
        internallyConsistent: true,
        independentEvidence: true,
        verified: true,
        verificationStatus: "VERIFIED",
      });
      await waitForRender();

      const positiveState = {
        sampleWindow: text("ui-qa-sample-count"),
        skippedSummaryCount: text("ui-qa-skipped-count"),
        evidenceBacked: text("ui-qa-evidence-backed"),
        independentEvidence: text("ui-qa-independent-evidence"),
        verified: text("ui-qa-verified-count"),
        statusMix: text("ui-qa-status-mix"),
      };

      // Overflow the rolling window with pending-only observations. Old positive
      // samples must age out of both numerator and denominator.
      for (let index = 0; index < 100; index++) {
        agent.bus.emit("AUTONOMOUS_QA_ASSESSED", {
          assertion: `pending fixture ${index}`,
          parseEligible: true,
          internallyConsistent: false,
          independentEvidence: false,
          verified: false,
          verificationStatus: "PENDING",
        });
      }
      await waitForRender();

      const pendingState = {
        sampleWindow: text("ui-qa-sample-count"),
        skippedSummaryCount: text("ui-qa-skipped-count"),
        evidenceBacked: text("ui-qa-evidence-backed"),
        independentEvidence: text("ui-qa-independent-evidence"),
        verified: text("ui-qa-verified-count"),
        statusMix: text("ui-qa-status-mix"),
        rollingWindowLength: ui._qaEvidenceWindow?.length ?? null,
      };

      const after = {
        graphNodeCount: agent.graph?.nodes?.size ?? null,
        actionExecutionCount: agent.actionStream?.totalActionsExecuted ?? null,
        goalCount: Array.isArray(goalManager.goals) ? goalManager.goals.length : null,
        wisdomScore: agent.thoughtSelector?.wisdomScore ?? null,
        validatedEvidenceCount: agent.thoughtSelector?.validatedEvidenceCount ?? null,
        epistemicMaturity: agent.epistemicMaturity ?? null,
      };

      return {
        initialState,
        skippedState,
        mixedState,
        positiveState,
        pendingState,
        before,
        after,
        readOnlyStateUnchanged: JSON.stringify(before) === JSON.stringify(after),
      };
    } finally {
      goalManager.getCurrentGoal = originalGetCurrentGoal;
      ui._lastDashboardGoal = originalDashboardGoal;
    }
  });

  const assertions = {
    zeroSampleIsNotPresentedAsZeroPercent:
      browserReport.initialState.sampleWindow === "Awaiting QA assessments" &&
      browserReport.initialState.evidenceBacked === "Unavailable",
    skippedSummaryCounterStartsAtZero:
      browserReport.initialState.skippedSummaryCount === "0",
    skippedNarrativesDisplaySeparatelyFromQASamples:
      browserReport.skippedState.skippedSummaryCount === "5" &&
      browserReport.skippedState.sampleWindow === "Awaiting QA assessments" &&
      browserReport.skippedState.evidenceBacked === "Unavailable",
    skippedCounterDoesNotChangeWhenQAEventsArrive:
      browserReport.mixedState.skippedSummaryCount === "5" &&
      browserReport.positiveState.skippedSummaryCount === "5" &&
      browserReport.pendingState.skippedSummaryCount === "5",
    highCoherenceIsDisplayedSeparately:
      browserReport.mixedState.coherence === "98%" &&
      browserReport.mixedState.evidenceBacked === "0 / 15 (0%)",
    statusDenominatorIsCorrect:
      browserReport.mixedState.sampleWindow === "15 / 100 (rolling)" &&
      browserReport.mixedState.statusMix.includes("Ineligible parse: 12") &&
      browserReport.mixedState.statusMix.includes("Retrieval mismatch: 3"),
    goalContextMetricIsLabeledAndRendered:
      browserReport.mixedState.goalContextResonance === "76%" &&
      browserReport.mixedState.goalOrigin === "User-requested",
    positiveEvidenceChangesNumeratorAndDenominator:
      browserReport.positiveState.sampleWindow === "16 / 100 (rolling)" &&
      browserReport.positiveState.evidenceBacked === "1 / 16 (6%)" &&
      browserReport.positiveState.independentEvidence === "1 / 16" &&
      browserReport.positiveState.verified === "1 / 16",
    pendingOnlyWindowDoesNotRetainExpiredPositiveEvidence:
      browserReport.pendingState.sampleWindow === "100 / 100 (rolling)" &&
      browserReport.pendingState.evidenceBacked === "0 / 100 (0%)" &&
      browserReport.pendingState.statusMix.includes("Ineligible parse: 0") &&
      browserReport.pendingState.statusMix.includes("Retrieval mismatch: 0") &&
      browserReport.pendingState.statusMix.includes("Internal consistency only: 0") &&
      browserReport.pendingState.statusMix.includes("Pending: 100") &&
      browserReport.pendingState.statusMix.includes("Other: 0"),
    boundedWindowHasExactlyOneHundredSamples:
      browserReport.pendingState.rollingWindowLength === 100,
    readOnlyPresentationDoesNotChangeCognitiveState:
      browserReport.readOnlyStateUnchanged === true,
    expectedPanelElementsExist:
      browserReport.initialState.authenticatedInquiries !== null &&
      browserReport.initialState.statusMix !== null,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    appUrl,
    bootTimeMs: Date.now() - startedAt,
    pageErrors,
    consoleErrors,
    assertions,
    passed: Object.values(assertions).every(Boolean),
    browserReport,
  };

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    passed: report.passed,
    assertions,
    initialState: browserReport.initialState,
    skippedState: browserReport.skippedState,
    mixedState: browserReport.mixedState,
    positiveState: browserReport.positiveState,
    pendingState: browserReport.pendingState,
    readOnlyStateUnchanged: browserReport.readOnlyStateUnchanged,
    pageErrors,
    outputPath,
  }, null, 2));

  assert.equal(report.passed, true, "Epistemic dashboard browser acceptance checks failed.");
  assert.equal(pageErrors.length, 0, "Epistemic dashboard browser run recorded page errors.");
} finally {
  await browser.close();
}
