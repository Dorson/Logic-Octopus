import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import assert from "node:assert/strict";

const targetUrl = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const outputPath = process.env.DRIVE_RESET_BROWSER_REPORT_OUT ||
  "artifacts/drive-reset/backup-view-browser.json";
const timeoutMs = Math.max(30_000, Number(process.env.DRIVE_RESET_BROWSER_TIMEOUT_MS || 120_000));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
const consoleErrors = [];
page.on("pageerror", error => pageErrors.push(error.message));
page.on("console", message => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

let report = {
  status: "FAIL",
  url: targetUrl,
  pageErrors,
  consoleErrors,
  assertions: [],
};

try {
  const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  assert.ok(response?.ok(), `application returned HTTP ${response?.status()}`);

  await page.waitForFunction(() =>
    window.Octopus &&
    window.Octopus.state === "ONLINE" &&
    window.UI?.viewManager?.views?.has("backup") &&
    document.getElementById("btn-backup-clear") &&
    document.getElementById("tpl-modal"),
  null, { timeout: 180_000 });

  await page.evaluate(async () => {
    const octopus = window.Octopus;
    const emotions = octopus.emotions;
    const drives = octopus.drives;
    const wasPausedBeforeClear = Boolean(window.isPaused);
    if (wasPausedBeforeClear) {
      throw new Error("Reset browser test requires the application to start unpaused.");
    }
    const workerBridge = octopus.workerBridge;
    if (!workerBridge) throw new Error("CognitionWorkerBridge must be available for reset drain verification.");

    const originalPause = workerBridge.pause.bind(workerBridge);
    const originalResume = workerBridge.resume.bind(workerBridge);
    let workerPauseCalls = 0;
    let workerResumeCalls = 0;
    let pauseObservedApplicationPaused = false;
    let resumeObservedApplicationPaused = null;
    workerBridge.pause = (...args) => {
      workerPauseCalls += 1;
      pauseObservedApplicationPaused = Boolean(window.isPaused);
      return originalPause(...args);
    };
    workerBridge.resume = (...args) => {
      workerResumeCalls += 1;
      resumeObservedApplicationPaused = Boolean(window.isPaused);
      return originalResume(...args);
    };

    const originalPersistenceClearState = octopus.persistence.clearState.bind(octopus.persistence);
    window.__driveResetGateObservation = null;
    window.__driveResetPersistenceSnapshot = null;
    octopus.persistence.clearState = async (...args) => {
      const schedulerTasks = octopus.scheduler?.getMetrics?.().tasks || [];
      window.__driveResetGateObservation = {
        applicationPaused: Boolean(window.isPaused),
        tickInProgressAtWipeStart: Boolean(workerBridge._isTickInProgress),
        schedulerTaskInFlightAtWipeStart: schedulerTasks.some(task => task.inFlight === true),
        simulatedTickSettled: Boolean(window.__driveResetSimulatedTickSettled),
        simulatedSchedulerTaskSettled: Boolean(window.__driveResetSimulatedSchedulerTaskSettled),
      };
      const result = await originalPersistenceClearState(...args);

      // Capture the reset contract before AgentCore.clearState() restores the
      // running worker. Resumed autonomous cognition is allowed to evolve the
      // operational drive immediately after reset has completed.
      const postEmotions = octopus.emotions;
      const postDrives = octopus.drives;
      const intrinsicGoalAfterClear = postDrives.generateIntrinsicGoal();
      window.__driveResetPersistenceSnapshot = {
        resetApplicationPaused: Boolean(window.isPaused),
        operationalEnergy: octopus.energy,
        operationalCuriosity: octopus.curiosity,
        operationalBoredom: octopus.boredom,
        operationalDriveDiagnostics: octopus.operationalDriveController?.getDiagnostics?.() ?? null,
        affective: {
          curiosity: postEmotions.curiosity,
          boredom: postEmotions.boredom,
          stress: postEmotions.stress,
          coherence: postEmotions.coherence,
          energy: postEmotions.energy,
          empathy: postEmotions.empathy,
          valence: postEmotions.valence,
          arousal: postEmotions.arousal,
          dominance: postEmotions.dominance,
          somaticHistoryLength: postEmotions.somaticHistory.length,
          somaticState: Array.from(postEmotions.state.b),
          resetClockRestarted: postEmotions.lastTime > 123,
        },
        intrinsic: {
          drives: { ...postDrives.drives },
          pid: Object.fromEntries(
            Object.entries(postDrives.pid).map(([name, value]) => [name, { ...value }]),
          ),
          historyLength: postDrives.history.length,
          lastDriveLog: postDrives._lastDriveLog ?? null,
          noStaleGoal: intrinsicGoalAfterClear === null,
        },
        references: {
          emotionalModel: postEmotions === references.emotionalModel,
          emotionalState: postEmotions.state === references.emotionalState,
          somaticHistory: postEmotions.somaticHistory === references.somaticHistory,
          emotionalMap: postEmotions.EMOTION_MAP === references.emotionalMap,
          driveEngine: postDrives === references.driveEngine,
          intrinsicDrives: postDrives.drives === references.intrinsicDrives,
          intrinsicPid: postDrives.pid === references.intrinsicPid,
          intrinsicPidEntries: Object.fromEntries(
            Object.entries(references.intrinsicPidEntries).map(([name, item]) => [
              name,
              postDrives.pid[name] === item,
            ]),
          ),
          intrinsicHistory: postDrives.history === references.intrinsicHistory,
          setPoints: postDrives.setPoints === references.setPoints,
          decayRates: postDrives.decayRates === references.decayRates,
          pidGains: postDrives.pidGains === references.pidGains,
        },
      };
      return result;
    };

    // Corrupt every dynamic reset domain to make a stale-state pass impossible.
    octopus.energy = 0.27;
    Object.assign(emotions, {
      curiosity: 0.23,
      boredom: 0.87,
      stress: 0.66,
      coherence: 0.24,
      energy: 0.42,
      valence: -0.38,
      arousal: 0.93,
      dominance: 0.18,
      lastTime: 123,
    });
    emotions._encodeSomaticSDR(0);

    Object.assign(drives.drives, {
      curiosity: 0.93,
      social: 0.77,
      preservation: 0.88,
      order: 0.66,
    });
    Object.assign(drives.pid.curiosity, { integral: 0.73, prevError: -0.21 });
    Object.assign(drives.pid.social, { integral: 0.41, prevError: 0.17 });
    Object.assign(drives.pid.preservation, { integral: 0.22, prevError: -0.31 });
    Object.assign(drives.pid.order, { integral: 0.37, prevError: 0.19 });
    drives.history.push({ curiosity: 0.93, timestamp: 123 });
    drives._lastDriveLog = {
      curiosity: 0.93, social: 0.77, preservation: 0.88, order: 0.66,
      load: 0.4, timestamp: 123,
    };

    const references = {
      emotionalModel: emotions,
      emotionalState: emotions.state,
      somaticHistory: emotions.somaticHistory,
      emotionalMap: emotions.EMOTION_MAP,
      driveEngine: drives,
      intrinsicDrives: drives.drives,
      intrinsicPid: drives.pid,
      intrinsicPidEntries: Object.fromEntries(Object.entries(drives.pid)),
      intrinsicHistory: drives.history,
      setPoints: drives.setPoints,
      decayRates: drives.decayRates,
      pidGains: drives.pidGains,
    };

    const originalClearState = octopus.clearState.bind(octopus);
    window.__driveResetUiCalls = 0;
    window.__driveResetUiError = null;
    window.__driveResetUiReport = null;
    octopus.clearState = async (...args) => {
      window.__driveResetUiCalls += 1;
      try {
        const result = await originalClearState(...args);
        const resetSnapshot = window.__driveResetPersistenceSnapshot;
        if (!resetSnapshot) {
          throw new Error("Persistence reset snapshot was not captured before worker resume.");
        }
        window.__driveResetUiReport = {
          ...resetSnapshot,
          runtimeGate: {
            wasPausedBeforeClear,
            applicationPausedAfterClear: Boolean(window.isPaused),
            workerPauseCalls,
            workerResumeCalls,
            pauseObservedApplicationPaused,
            resumeObservedApplicationPaused,
            ...window.__driveResetGateObservation,
          },
        };
        return result;
      } catch (error) {
        window.__driveResetUiError = error?.stack || error?.message || String(error);
        throw error;
      }
    };

  });

  // Exercise the real sidebar route and BackupView handler.
  await page.locator('.sb-item[data-view="view-backup"]').click();
  await page.waitForFunction(() =>
    document.getElementById("view-backup")?.classList.contains("active"),
  null, { timeout: 10_000 });

  await page.locator("#btn-backup-clear").click();
  await page.locator(".modal-confirm").waitFor({ state: "visible", timeout: 10_000 });
  const confirmationText = await page.locator(".modal-body").innerText();
  assert.match(confirmationText, /completely wipe the memory lattice/i);

  // Simulate an already-running scheduler pass. The production clearState
  // wrapper must pause new work and wait for this execution before wiping.
  await page.evaluate(() => {
    const octopus = window.Octopus;
    const bridge = octopus.workerBridge;
    const scheduler = octopus.scheduler;
    if (!scheduler) throw new Error("Autonomous scheduler must exist for reset-drain verification.");

    window.__driveResetSimulatedTickSettled = false;
    window.__driveResetSimulatedSchedulerTaskSettled = false;
    bridge._isTickInProgress = true;

    const originalGetMetrics = scheduler.getMetrics.bind(scheduler);
    scheduler.getMetrics = (...args) => {
      const report = originalGetMetrics(...args);
      if (window.__driveResetSimulatedSchedulerTaskSettled) return report;
      return {
        ...report,
        tasks: [...(report.tasks || []), {
          name: "test-in-flight-reset-drain",
          inFlight: true,
        }],
      };
    };

    setTimeout(() => {
      bridge._isTickInProgress = false;
      window.__driveResetSimulatedTickSettled = true;
      window.__driveResetSimulatedSchedulerTaskSettled = true;
    }, 75);
  });
  await page.locator(".modal-confirm").click();
  await page.waitForFunction(() =>
    window.__driveResetUiCalls === 1 &&
    (window.__driveResetUiReport !== null || window.__driveResetUiError !== null),
  null, { timeout: timeoutMs });

  const browserReport = await page.evaluate(() => ({
    calls: window.__driveResetUiCalls,
    error: window.__driveResetUiError,
    state: window.__driveResetUiReport,
  }));
  assert.equal(browserReport.error, null, browserReport.error || "clearState completed without an error");
  assert.equal(browserReport.calls, 1, "the confirmation invokes clearState exactly once");
  assert.ok(browserReport.state, "clearState completion snapshot exists");

  const expected = {
    operationalEnergy: 1,
    operationalCuriosity: 0.8,
    operationalBoredom: 0,
    affective: {
      curiosity: 0.6, boredom: 0, stress: 0, coherence: 1, energy: 1, empathy: 0.9,
      valence: 0.5, arousal: 0.5, dominance: 0.7,
      somaticHistoryLength: 0,
      somaticState: [31, 3, 255, 511, 0, 31, 127, 0],
      resetClockRestarted: true,
    },
    intrinsic: {
      drives: { curiosity: 0.5, social: 0.3, preservation: 0.2, order: 0.4 },
      pid: {
        curiosity: { integral: 0, prevError: 0 },
        social: { integral: 0, prevError: 0 },
        preservation: { integral: 0, prevError: 0 },
        order: { integral: 0, prevError: 0 },
      },
      historyLength: 0,
      lastDriveLog: null,
      noStaleGoal: true,
    },
    references: {
      emotionalModel: true,
      emotionalState: true,
      somaticHistory: true,
      emotionalMap: true,
      driveEngine: true,
      intrinsicDrives: true,
      intrinsicPid: true,
      intrinsicPidEntries: { curiosity: true, social: true, preservation: true, order: true },
      intrinsicHistory: true,
      setPoints: true,
      decayRates: true,
      pidGains: true,
    },
  };

  const actual = browserReport.state;
  const runtimeGate = actual.runtimeGate;
  const runtimeGatePassed =
    runtimeGate.wasPausedBeforeClear === false &&
    runtimeGate.applicationPaused === true &&
    actual.resetApplicationPaused === true &&
    runtimeGate.tickInProgressAtWipeStart === false &&
    runtimeGate.schedulerTaskInFlightAtWipeStart === false &&
    runtimeGate.simulatedTickSettled === true &&
    runtimeGate.simulatedSchedulerTaskSettled === true &&
    runtimeGate.workerPauseCalls === 1 &&
    runtimeGate.workerResumeCalls === 1 &&
    runtimeGate.pauseObservedApplicationPaused === true &&
    runtimeGate.resumeObservedApplicationPaused === false &&
    runtimeGate.applicationPausedAfterClear === false;
  const assertions = [
    ["the reset pauses new cognition, drains an active tick, and restores the previous running state", runtimeGatePassed],
    ["confirmation invokes the production clearState path exactly once", browserReport.calls === 1],
    ["operational energy and selector drives return to reset contract", actual.operationalEnergy === 1 && actual.operationalCuriosity === 0.8 && actual.operationalBoredom === 0],
    ["affective scalar defaults restored", JSON.stringify({ ...actual.affective, somaticState: undefined }) === JSON.stringify({ ...expected.affective, somaticState: undefined })],
    ["somatic SDR is re-encoded to constructor defaults", JSON.stringify(actual.affective.somaticState) === JSON.stringify(expected.affective.somaticState)],
    ["intrinsic drives, all PID memories, history and last log reset", JSON.stringify(actual.intrinsic) === JSON.stringify(expected.intrinsic)],
    ["all model, SDR, history and configuration references stay stable", JSON.stringify(actual.references) === JSON.stringify(expected.references)],
  ];
  report = {
    status: assertions.every(([, pass]) => pass) && pageErrors.length === 0 && consoleErrors.length === 0 ? "PASS" : "FAIL",
    url: targetUrl,
    browser: await browser.version(),
    testType: "real Backup & Restore navigation, confirmation modal, and production clearState completion",
    confirmationText,
    assertions: assertions.map(([name, pass]) => ({ name, pass })),
    failures: assertions.filter(([, pass]) => !pass).map(([name]) => name),
    pageErrors,
    consoleErrors,
    postClearState: browserReport.state,
    generatedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, assertions: report.assertions, failures: report.failures, reportPath: outputPath }, null, 2));
  assert.equal(report.status, "PASS", JSON.stringify(report, null, 2));
} catch (error) {
  report.error = error?.stack || error?.message || String(error);
  report.status = "FAIL";
  try {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));
  } catch (_) {}
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
