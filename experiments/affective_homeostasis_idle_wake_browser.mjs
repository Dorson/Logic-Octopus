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
    const { AffectiveHomeostasisEngine } = await import("/src/cognition/AffectiveHomeostasisEngine.js");
    const { AutonomousThoughtSelector } = await import("/src/cognition/AutonomousThoughtSelector.js");

    // Attach fresh per-agent instances inside this disposable browser profile.
    // The test intentionally avoids the user's profile and persistent memory.
    const engine = new AffectiveHomeostasisEngine(agent);
    const selector = new AutonomousThoughtSelector(agent);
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

    // Exercise the real ReasoningEngine user-dialogue path. It marks this input
    // as a trusted user task; that provenance is what may wake the engine early.
    engine.mode = "RESTORATIVE_QUIESCENCE";
    engine.metabolicEnergy = 12;
    engine.restorativeQuiescenceStartedAt = Date.now();
    engine.restorativeQuiescenceUntil = Date.now() + 60_000;
    const stepCountBeforeUserTask = engine.stepCount;
    const originalFormulate = agent.thoughtChain.formulateThoughtChain;
    let observedTrustedUserTask = false;
    agent.thoughtChain.formulateThoughtChain = function (...args) {
      observedTrustedUserTask = args[1]?.trustedUserTask === true;
      return originalFormulate.apply(this, args);
    };

    let response;
    try {
      response = await agent.reasoningEngine.handleConversation(
        "think carefully about how solar panels convert sunlight into electrical energy"
      );
    } finally {
      agent.thoughtChain.formulateThoughtChain = originalFormulate;
    }

    if (!observedTrustedUserTask) {
      throw new Error("real dialogue path did not pass trusted-user-task provenance into thought-chain execution");
    }
    if (typeof response !== "string" || !response.includes("Infinite Thought Flow")) {
      throw new Error("real dialogue path did not complete a focused thought chain");
    }
    if (engine.mode === "RESTORATIVE_QUIESCENCE" || engine.restorativeQuiescenceUntil !== null) {
      throw new Error("trusted user task did not wake the restorative engine");
    }
    if (engine.stepCount <= stepCountBeforeUserTask) {
      throw new Error("trusted user thought-chain completion did not advance homeostasis");
    }

    const activeTaskState = {
      trustedUserTaskObserved: observedTrustedUserTask,
      responseLength: response.length,
      homeostasisStepCountBefore: stepCountBeforeUserTask,
      homeostasisStepCountAfter: engine.stepCount,
      mode: engine.mode,
      energy: engine.metabolicEnergy,
      restorativeUntil: engine.restorativeQuiescenceUntil,
    };

    selector.destroy?.();
    return {
      idleState,
      idleSelection: {
        reason: idleSelection.reason,
        hasUsefulWork: idleSelection.hasUsefulWork,
        candidateGatherCalls: gatherCalls,
      },
      activeTaskState,
      finalSelector: {
        validatedEvidenceCount: selector.validatedEvidenceCount,
        wisdomScore: selector.wisdomScore,
        idleUnverifiedAttemptsRemainUnverified: selector.yieldByType.get("BROWSER_IDLE_PROBE")?.unverified || 0,
      },
      sourceSha: agent.homeostasisEngine === engine ? "per-agent instance attached" : "unexpected engine identity",
    };
  }, { maxSyntheticAttempts: MAX_SYNTHETIC_ATTEMPTS });

  output = {
    ...output,
    status: "PASS",
    measured,
    pageErrors,
    consoleErrors,
    interpretation: "This browser test uses a fresh temporary profile. It drives the actual per-agent selector outcome-registration method with synthetic INTERNAL_SUPPORT outcomes that have no evidence receipt, confirms the real selector yields before candidate generation during restorative quiescence, then submits a bounded user thought-chain request through the real ReasoningEngine.handleConversation path and confirms the trusted task wakes and advances the same homeostasis engine. No persistent user profile or production source is mutated.",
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
