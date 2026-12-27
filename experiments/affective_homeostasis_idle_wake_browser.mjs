import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = process.env.PAGES_URL || "http://127.0.0.1:4173/";
const SOURCE_SHA = process.env.HOMEOSTASIS_SOURCE_SHA || process.env.GITHUB_SHA || null;
const PROFILE_DIR = process.env.HOMEOSTASIS_PROFILE_DIR || "/tmp/logic-octopus-homeostasis-idle-wake";
const OUTPUT_PATH = "artifacts/affective-homeostasis/idle-wake-browser-report.json";
const MAX_SYNTHETIC_ATTEMPTS = 40;

const context = await chromium.launchPersistentContext(PROFILE_DIR, {
  headless: true,
  viewport: { width: 1440, height: 1000 },
  serviceWorkers: "allow",
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});
const page = context.pages()[0] || await context.newPage();
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(String(error.message || error)));
page.on("console", message => {
  if (message.type() !== "error") return;
  const value = message.text();
  if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value.slice(0, 1000));
});

let output = {
  status: "FAIL",
  sourceSha: SOURCE_SHA,
  url: TARGET_URL,
  profileType: "isolated temporary Chromium profile; synthetic internal outcomes only",
  maxSyntheticAttempts: MAX_SYNTHETIC_ATTEMPTS,
  pageErrors,
  consoleErrors,
};

try {
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  assert.ok(response && response.ok(), "local application must return an HTTP success response");
  await page.waitForFunction(() => Boolean(window.Octopus && window.Octopus._booted &&
    window.Octopus.thoughtChain && window.Octopus.reasoningEngine), null, { timeout: 120_000 });

  await page.evaluate(async () => {
    window.isPaused = true;
    const bridge = window.Octopus?.workerBridge;
    bridge?.pause?.();
    if (typeof bridge?.waitForIdle === "function") await bridge.waitForIdle(30_000, 10);
  });

  const measured = await page.evaluate(async ({ maxSyntheticAttempts }) => {
    const agent = window.Octopus;
    const productionEngine = agent?.homeostasisEngine || agent?.affectiveHomeostasisEngine;
    const productionSelector = agent?.thoughtSelector || agent?.inquirySelector;
    if (!productionEngine || typeof productionEngine.stepCycle !== "function" ||
        !productionSelector || typeof productionSelector.recordInquiryOutcome !== "function" ||
        typeof productionSelector.selectNextInquiry !== "function") {
      throw new Error("The production bundle did not expose the expected per-agent homeostasis and selector instances");
    }

    // Reconstruct fresh disposable instances from constructors already loaded by
    // the production bundle. Do not import /src modules: Vite preview serves only
    // built assets. This preserves test isolation without bypassing production code.
    const engine = new productionEngine.constructor(agent);
    const selector = new productionSelector.constructor(agent);
    if (engine.agent !== agent || selector.agent !== agent) {
      throw new Error("Fresh production-bundle instances were not bound to the live AgentCore");
    }
    agent.homeostasisEngine = engine;
    agent.affectiveHomeostasisEngine = engine;
    agent.thoughtSelector = selector;

    // Model idle internal attempts through the same outcome-registration boundary
    // used by production thought-chain completion. These carry no validation receipt.
    let syntheticAttempts = 0;
    for (; syntheticAttempts < maxSyntheticAttempts && engine.mode !== "RESTORATIVE_QUIESCENCE"; syntheticAttempts += 1) {
      selector.recordInquiryOutcome({
        seed: "isolated idle workload probe " + syntheticAttempts,
        type: "BROWSER_IDLE_PROBE",
        expectedEvidenceGain: 0.30,
        sdr: null,
      }, {
        verificationStatus: "INTERNAL_SUPPORT",
        internalProgressScore: 0.1,
        stepComplexity: 0.5,
      });
    }
    if (engine.mode !== "RESTORATIVE_QUIESCENCE") {
      throw new Error("homeostasis did not reach restorative quiescence within the bounded synthetic workload");
    }

    const idleState = {
      syntheticAttempts,
      stepCount: engine.stepCount,
      mode: engine.mode,
      energy: engine.metabolicEnergy,
      validatedEvidenceCount: selector.validatedEvidenceCount,
      wisdomScore: selector.wisdomScore,
      unverifiedAttempts: selector.yieldByType.get("BROWSER_IDLE_PROBE")?.unverified || 0,
      quiescenceCyclesCount: engine.quiescenceCyclesCount,
      restRemainingMs: engine.getTelemetry().restorativeQuiescenceRemainingMs,
    };

    let gatherCalls = 0;
    const originalGather = selector.gatherCandidateInquiries;
    selector.gatherCandidateInquiries = function (...args) {
      gatherCalls += 1;
      return originalGather.apply(this, args);
    };
    const idleSelection = selector.selectNextInquiry();
    selector.gatherCandidateInquiries = originalGather;
    if (idleSelection.reason !== "RESTORATIVE_QUIESCENCE" || idleSelection.hasUsefulWork !== false) {
      throw new Error("idle selector failed to yield during restorative quiescence: " + JSON.stringify(idleSelection));
    }
    if (gatherCalls !== 0) {
      throw new Error("idle selector generated/scored candidates while it should be resting");
    }

    // The peer answerQuery path has no AgentCore user-ingress ticket and must not
    // bypass restorative quiescence or execute an unmetered thought chain.
    engine.mode = "RESTORATIVE_QUIESCENCE";
    engine.metabolicEnergy = 12;
    engine.restorativeQuiescenceStartedAt = Date.now();
    engine.restorativeQuiescenceUntil = Date.now() + 60_000;
    const stepCountBeforeUserTask = engine.stepCount;
    const userTaskPrompt = "Can you reason carefully about a hypothetical lumiflex capacitor's thermal feedback loop?";
    const originalFormulate = agent.thoughtChain.formulateThoughtChain;
    const ledger = agent.userTaskLedger;
    const originalIssueTicket = ledger.issueTicket;
    const originalIsActiveTicket = ledger.isActiveTicket;
    let issuedTicket = null;
    let ticketValidation = null;
    let observedTrustedUserTask = false;
    let modeAtTrustedChainStart = null;
    let energyAtTrustedChainStart = null;
    let quiescenceUntilAtTrustedChainStart = undefined;
    let formulateCalls = 0;
    ledger.issueTicket = function (...args) {
      issuedTicket = originalIssueTicket.apply(this, args);
      return issuedTicket;
    };
    ledger.isActiveTicket = function (ticket) {
      const active = originalIsActiveTicket.call(this, ticket);
      ticketValidation = { matchesIssuedTicket: ticket === issuedTicket, active };
      return active;
    };
    agent.thoughtChain.formulateThoughtChain = function (...args) {
      formulateCalls += 1;
      observedTrustedUserTask = args[1]?.trustedUserTask === true;
      if (observedTrustedUserTask) {
        modeAtTrustedChainStart = engine.mode;
        energyAtTrustedChainStart = engine.metabolicEnergy;
        quiescenceUntilAtTrustedChainStart = engine.restorativeQuiescenceUntil;
      }
      return originalFormulate.apply(this, args);
    };

    let peerResponse;
    let response;
    try {
      peerResponse = await agent.reasoning.answerQuery(userTaskPrompt);
      if (formulateCalls !== 0) {
        throw new Error("peer answerQuery without a user ticket executed a thought chain during restorative quiescence");
      }
      if (engine.mode !== "RESTORATIVE_QUIESCENCE" || engine.stepCount !== stepCountBeforeUserTask) {
        throw new Error("peer answerQuery without a user ticket bypassed restorative quiescence");
      }

      // AgentCore.handleUser issues a real unforgeable ingress ticket and passes
      // it through ReasoningEngine.process; this is the only direct early-wake route.
      response = await agent.handleUser(userTaskPrompt);
    } finally {
      agent.thoughtChain.formulateThoughtChain = originalFormulate;
      ledger.issueTicket = originalIssueTicket;
      ledger.isActiveTicket = originalIsActiveTicket;
    }

    if (typeof peerResponse !== "string" || !/restorative quiescence is active/i.test(peerResponse)) {
      throw new Error("peer request was not explicitly deferred while the agent was resting");
    }
    const untrustedPeerState = {
      formulateCallsBeforeUserTurn: 0,
      modeStayedResting: true,
      stepCountUnchanged: stepCountBeforeUserTask,
      response: peerResponse,
    };
    if (!issuedTicket || !ticketValidation?.matchesIssuedTicket || ticketValidation.active !== true) {
      throw new Error("AgentCore user ingress ticket issuance/validation failed: " + JSON.stringify({
        ticketIssued: Boolean(issuedTicket),
        ticketValidation,
        responsePreview: String(response || "").slice(0, 180),
      }));
    }
    if (!observedTrustedUserTask) {
      throw new Error("AgentCore user ingress ticket did not pass trusted-user-task provenance into thought-chain execution: " + JSON.stringify({
        ticketIssued: Boolean(issuedTicket),
        ticketValidation,
        responsePreview: String(response || "").slice(0, 180),
      }));
    }
    if (modeAtTrustedChainStart !== "ACTIVE_EXPLORATION" ||
        energyAtTrustedChainStart !== 100 ||
        quiescenceUntilAtTrustedChainStart !== null) {
      throw new Error("authenticated user request did not restore homeostasis before thought-chain execution: " + JSON.stringify({
        modeAtTrustedChainStart,
        energyAtTrustedChainStart,
        quiescenceUntilAtTrustedChainStart,
      }));
    }
    if (typeof response !== "string" || !response.includes("Infinite Thought Flow")) {
      throw new Error("AgentCore user-turn path did not complete a focused thought chain");
    }
    if (engine.mode === "RESTORATIVE_QUIESCENCE" || engine.restorativeQuiescenceUntil !== null) {
      throw new Error("authenticated AgentCore user task did not wake the restorative engine");
    }
    if (engine.stepCount <= stepCountBeforeUserTask) {
      throw new Error("authenticated user thought-chain completion did not advance homeostasis");
    }

    const activeTaskState = {
      trustedUserTaskObserved: observedTrustedUserTask,
      ticketIssued: Boolean(issuedTicket),
      ticketValidation,
      modeAtTrustedChainStart,
      energyAtTrustedChainStart,
      quiescenceUntilAtTrustedChainStart,
      responseLength: response.length,
      homeostasisStepCountBefore: stepCountBeforeUserTask,
      homeostasisStepCountAfter: engine.stepCount,
      mode: engine.mode,
      energy: engine.metabolicEnergy,
      restorativeUntil: engine.restorativeQuiescenceUntil,
    };

    const finalSelector = {
      validatedEvidenceCount: selector.validatedEvidenceCount,
      wisdomScore: selector.wisdomScore,
      idleUnverifiedAttemptsRemainUnverified: selector.yieldByType.get("BROWSER_IDLE_PROBE")?.unverified || 0,
    };
    if (finalSelector.idleUnverifiedAttemptsRemainUnverified !== idleState.unverifiedAttempts ||
        finalSelector.validatedEvidenceCount !== 0 ||
        finalSelector.wisdomScore !== 0) {
      throw new Error("unverified idle outcomes or epistemic credit changed during the user-task wake test: " + JSON.stringify(finalSelector));
    }
    selector.destroy?.();
    return {
      idleState,
      idleSelection: {
        reason: idleSelection.reason,
        hasUsefulWork: idleSelection.hasUsefulWork,
        candidateGatherCalls: gatherCalls,
      },
      untrustedPeerState,
      activeTaskState,
      finalSelector,
      sourceSha: agent.homeostasisEngine === engine ? "per-agent instance attached" : "unexpected engine identity",
    };
  }, { maxSyntheticAttempts: MAX_SYNTHETIC_ATTEMPTS });

  output = {
    ...output,
    status: "PASS",
    measured,
    pageErrors,
    consoleErrors,
    interpretation: "This browser test uses a fresh temporary profile. It drives the actual per-agent selector outcome-registration method with synthetic INTERNAL_SUPPORT outcomes that have no evidence receipt, confirms the real selector yields before candidate generation during restorative quiescence, then confirms the swarm-style answerQuery path without a user-ingress ticket is deferred during rest, and submits a bounded thought-chain request through AgentCore.handleUser so a real ledger-issued ticket authorizes waking the same homeostasis engine. No persistent user profile or production source is mutated.",
  };
} catch (error) {
  output.error = String(error?.stack || error?.message || error);
  output.pageErrors = pageErrors;
  output.consoleErrors = consoleErrors;
} finally {
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2));
  await context.close();
}

assert.equal(output.status, "PASS", output.error || "homeostasis idle/wake browser validation failed");
assert.equal(pageErrors.length, 0, "no uncaught browser errors");
assert.equal(consoleErrors.length, 0, "no browser console errors");

console.log("[Affective homeostasis idle/wake browser] report:", OUTPUT_PATH);
console.log(JSON.stringify({
  sourceSha: SOURCE_SHA,
  measured: output.measured,
  pageErrors: pageErrors.length,
  consoleErrors: consoleErrors.length,
}, null, 2));
