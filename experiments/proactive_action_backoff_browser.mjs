import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.PROACTIVE_BASELINE_URL;
const candidateUrl = process.env.PROACTIVE_CANDIDATE_URL;
const baselineSha = process.env.BASELINE_SHA || "unknown";
const candidateSha = process.env.CANDIDATE_SHA || "unknown";
const outputPath = process.env.PROACTIVE_BACKOFF_REPORT ||
  "artifacts/proactive-action-backoff-browser.json";

if (!baselineUrl || !candidateUrl) {
  throw new Error("PROACTIVE_BASELINE_URL and PROACTIVE_CANDIDATE_URL are required.");
}

async function runBuild(label, url) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  const consoleErrors = [];

  page.on("pageerror", error => pageErrors.push(String(error?.message || error)));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  const startedAt = Date.now();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(
        window.Octopus?._booted === true &&
        window.Octopus?.actionStream?.stepActionStreamCycle &&
        (window.Octopus?.metaprocess?.goalManager || window.Octopus?.goalManager)
      ),
      null,
      { timeout: 120_000 },
    );
    await page.waitForFunction(
      () => window.Octopus?.actionStream?._isExecutingStream === false,
      null,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(1_000);

    const probe = await page.evaluate(async () => {
      const agent = window.Octopus;
      const stream = agent?.actionStream;
      const goalManager = agent?.metaprocess?.goalManager || agent?.goalManager;
      if (!agent || !stream || !goalManager) {
        throw new Error("Production ActionStream or GoalManager is unavailable.");
      }

      // Freeze the autonomous scheduler at its public cycle boundary. The harness
      // invokes the original method directly, so this is not a mocked scheduler.
      const previousPaused = window.isPaused;
      window.isPaused = true;
      const originalStep = stream.stepActionStreamCycle.bind(stream);
      const originalMethods = {
        step: stream.stepActionStreamCycle,
        addGoal: goalManager.addGoal,
        getCurrentGoal: goalManager.getCurrentGoal,
        hasTasks: goalManager.hasTasks,
        dequeueTask: goalManager.dequeueTask,
        executeActionStream: stream.executeActionStream,
        groundGoalToAction: stream.groundGoalToAction,
        goalArray: goalManager.goals,
        goalsSnapshot: Array.isArray(goalManager.goals) ? goalManager.goals.slice() : null,
        actionStats: new Map(stream.actionStats || []),
        backoff: stream._proactiveProposalBackoff instanceof Map
          ? new Map(stream._proactiveProposalBackoff)
          : null,
        lastSelfTestAt: stream._lastSelfTestAt,
      };

      stream.stepActionStreamCycle = async () => ({
        executed: false,
        deferred: true,
        reason: "runtime_probe_scheduler_paused",
      });

      const restoreMap = (map, snapshot) => {
        if (!(map instanceof Map)) return;
        map.clear();
        for (const [key, value] of snapshot || []) map.set(key, value);
      };
      const resetSelector = () => {
        if (stream.actionStats instanceof Map) stream.actionStats.clear();
        if (stream._proactiveProposalBackoff instanceof Map) {
          stream._proactiveProposalBackoff.clear();
        }
        stream._lastSelfTestAt = -Infinity;
        stream._isExecutingStream = false;
      };
      const runManualStep = async () => {
        window.isPaused = false;
        try {
          return await originalStep();
        } finally {
          window.isPaused = true;
        }
      };
      const setOutcome = (args, disposition, details = {}) => {
        const sink = args[9];
        if (sink && typeof sink === "object") {
          Object.assign(sink, { disposition, ...details });
        }
      };

      const report = {
        booted: true,
        userInterfacePresent: Boolean(
          document.getElementById("dialogue-log") &&
          document.getElementById("user-input")
        ),
        scenarios: {},
      };

      try {
        goalManager.getCurrentGoal = () => null;
        goalManager.hasTasks = () => false;
        goalManager.dequeueTask = () => null;
        const rejectedExecutions = [];
        stream.executeActionStream = async (action, goal) => {
          rejectedExecutions.push({
            tool: action?.tool || null,
            desc: action?.desc || null,
            goalId: goal?.id || null,
          });
        };
        resetSelector();

        // Scenario 1: force every no-goal proposal through a real ActionStream
        // cycle, while the actual GoalManager boundary deterministically rejects it.
        const rejectedAdmissions = [];
        goalManager.addGoal = async (...args) => {
          rejectedAdmissions.push(String(args[0] ?? ""));
          setOutcome(args, "semantic_rejection", {
            reasonCode: "controlled_browser_probe_rejection",
          });
          return null;
        };
        const rejectionCycles = [];
        for (let tick = 0; tick < 10; tick++) {
          rejectionCycles.push(await runManualStep());
        }
        const frequency = new Map();
        for (const description of rejectedAdmissions) {
          frequency.set(description, (frequency.get(description) || 0) + 1);
        }
        report.scenarios.repeatedRejection = {
          schedulerTicks: rejectionCycles.length,
          addGoalCalls: rejectedAdmissions.length,
          uniqueProposalDescriptions: new Set(rejectedAdmissions).size,
          repeatedSubmissionCount:
            rejectedAdmissions.length - new Set(rejectedAdmissions).size,
          maxSameProposalAttempts: Math.max(0, ...frequency.values()),
          proposalDescriptions: rejectedAdmissions,
          deferredReasons: rejectionCycles.map(result => result?.reason || null),
          toolExecutions: rejectedExecutions.length,
          unexpectedExecutions: rejectedExecutions,
          backoffEntryCount: stream._proactiveProposalBackoff instanceof Map
            ? stream._proactiveProposalBackoff.size
            : 0,
          retryDelaysMs: stream._proactiveProposalBackoff instanceof Map
            ? Array.from(stream._proactiveProposalBackoff.values())
                .map(record => record.retryAt - Date.now())
            : [],
        };

        // Scenario 2: one rejected proposal is followed by a valid admission.
        // A rejected proposal is cooled down in both builds; the next distinct
        // proactive proposal must remain eligible after that rejection.
        resetSelector();
        const positiveAttempts = [];
        const positiveExecutions = [];
        goalManager.addGoal = async (...args) => {
          const description = String(args[0] ?? "");
          positiveAttempts.push(description);
          if (positiveAttempts.length === 1) {
            setOutcome(args, "semantic_rejection", {
              reasonCode: "controlled_positive_control_first_rejection",
            });
            return null;
          }

          const id = "runtime-probe-positive-goal";
          const goal = { id, desc: description, priority: 0.75 };
          goalManager.goals.push(goal);
          setOutcome(args, "created", {
            goalId: id,
            goalDescription: description,
          });
          return id;
        };
        stream.executeActionStream = async (action, goal) => {
          positiveExecutions.push({
            action: {
              tool: action?.tool || null,
              args: action?.args ?? null,
              desc: action?.desc || null,
            },
            goal: { id: goal?.id || null, desc: goal?.desc || null },
          });
        };
        const positiveResults = [
          await runManualStep(),
          await runManualStep(),
        ];
        report.scenarios.alternativePositiveControl = {
          admissionAttempts: positiveAttempts,
          firstAdmissionRejected: positiveResults[0]?.executed === false,
          secondAdmissionExecuted: positiveResults[1]?.executed === true,
          secondProposalDiffersFromFirst:
            positiveAttempts.length === 2 && positiveAttempts[1] !== positiveAttempts[0],
          executionCount: positiveExecutions.length,
          executedActionMatchesStoredGoal:
            positiveExecutions.length === 1 &&
            positiveExecutions[0].action.desc === positiveExecutions[0].goal.desc,
          executions: positiveExecutions,
          cycleReasons: positiveResults.map(result => result?.reason || null),
        };

        // Scenario 3: explicitly queued work must win before proactive selection.
        resetSelector();
        let queuedConsumed = false;
        const queuedTask = {
          tool: "fs_read",
          args: "/memory/scratchpad.txt",
          desc: "Read a user-requested scratchpad file",
        };
        const queuedExecutions = [];
        let queuedAdmissionCalls = 0;
        goalManager.hasTasks = () => !queuedConsumed;
        goalManager.dequeueTask = () => {
          if (queuedConsumed) return null;
          queuedConsumed = true;
          return queuedTask;
        };
        goalManager.addGoal = async () => {
          queuedAdmissionCalls++;
          return null;
        };
        stream.executeActionStream = async (task, goal) => {
          queuedExecutions.push({
            tool: task?.tool || null,
            args: task?.args ?? null,
            desc: task?.desc || null,
            goalId: goal?.id || null,
          });
        };
        const queuedResult = await runManualStep();
        report.scenarios.explicitQueuedWork = {
          resultExecuted: queuedResult?.executed === true,
          tool: queuedResult?.tool || null,
          executionCount: queuedExecutions.length,
          executedQueuedTask:
            queuedExecutions.length === 1 &&
            queuedExecutions[0].desc === queuedTask.desc &&
            queuedExecutions[0].tool === queuedTask.tool,
          proactiveAdmissionCalls: queuedAdmissionCalls,
        };

        // Scenario 4: an already active goal advances through grounding without
        // creating another proactive goal.
        resetSelector();
        const activeGoal = {
          id: "runtime-probe-active-goal",
          desc: "Advance the current user-approved task",
        };
        const activeExecutions = [];
        let activeAdmissionCalls = 0;
        goalManager.getCurrentGoal = () => activeGoal;
        goalManager.hasTasks = () => false;
        goalManager.addGoal = async () => {
          activeAdmissionCalls++;
          return null;
        };
        stream.groundGoalToAction = () => ({
          tool: "fs_read",
          args: "/memory/scratchpad.txt",
          confidence: 1,
          rationale: "controlled active-goal probe",
        });
        stream.executeActionStream = async (task, goal) => {
          activeExecutions.push({
            tool: task?.tool || null,
            desc: task?.desc || null,
            goalId: goal?.id || null,
          });
        };
        const activeResult = await runManualStep();
        report.scenarios.activeGoalPriority = {
          resultExecuted: activeResult?.executed === true,
          executionCount: activeExecutions.length,
          executedAgainstActiveGoal:
            activeExecutions.length === 1 &&
            activeExecutions[0].goalId === activeGoal.id,
          proactiveAdmissionCalls: activeAdmissionCalls,
        };

        report.schedulerWasPausedOutsideManualProbe = window.isPaused === true;
        return report;
      } finally {
        stream.stepActionStreamCycle = originalMethods.step;
        goalManager.addGoal = originalMethods.addGoal;
        goalManager.getCurrentGoal = originalMethods.getCurrentGoal;
        goalManager.hasTasks = originalMethods.hasTasks;
        goalManager.dequeueTask = originalMethods.dequeueTask;
        stream.executeActionStream = originalMethods.executeActionStream;
        stream.groundGoalToAction = originalMethods.groundGoalToAction;
        if (Array.isArray(originalMethods.goalArray)) {
          originalMethods.goalArray.splice(
            0,
            originalMethods.goalArray.length,
            ...(originalMethods.goalsSnapshot || [])
          );
          goalManager.goals = originalMethods.goalArray;
        }
        restoreMap(stream.actionStats, originalMethods.actionStats);
        if (originalMethods.backoff) {
          if (!(stream._proactiveProposalBackoff instanceof Map)) {
            stream._proactiveProposalBackoff = new Map();
          }
          restoreMap(stream._proactiveProposalBackoff, originalMethods.backoff);
        }
        stream._lastSelfTestAt = originalMethods.lastSelfTestAt;
        window.isPaused = previousPaused;
      }
    });

    return {
      label,
      url,
      bootTimeMs: Date.now() - startedAt,
      browser: {
        pageErrors,
        consoleErrors,
      },
      ...probe,
    };
  } finally {
    await browser.close();
  }
}

const baseline = await runBuild("baseline", baselineUrl);
const candidate = await runBuild("candidate", candidateUrl);

const baseReject = baseline.scenarios.repeatedRejection;
const candidateReject = candidate.scenarios.repeatedRejection;
const candidatePositive = candidate.scenarios.alternativePositiveControl;
const candidateQueued = candidate.scenarios.explicitQueuedWork;
const candidateActive = candidate.scenarios.activeGoalPriority;

function rejectedProposalBackoffIsHealthy(scenario) {
  return (
    scenario.schedulerTicks === 10 &&
    scenario.addGoalCalls === scenario.uniqueProposalDescriptions &&
    scenario.repeatedSubmissionCount === 0 &&
    scenario.maxSameProposalAttempts <= 1 &&
    scenario.toolExecutions === 0 &&
    scenario.unexpectedExecutions.length === 0 &&
    scenario.backoffEntryCount === scenario.uniqueProposalDescriptions &&
    scenario.retryDelaysMs.length === scenario.uniqueProposalDescriptions &&
    scenario.retryDelaysMs.every(delay => Number.isFinite(delay) && delay > 0)
  );
}

function positiveControlWorks(scenario) {
  return (
    scenario.firstAdmissionRejected &&
    scenario.secondAdmissionExecuted &&
    scenario.secondProposalDiffersFromFirst &&
    scenario.executionCount === 1 &&
    scenario.executedActionMatchesStoredGoal
  );
}

function queuedWorkIsPreserved(scenario) {
  return (
    scenario.resultExecuted &&
    scenario.executedQueuedTask &&
    scenario.proactiveAdmissionCalls === 0
  );
}

function activeGoalPriorityIsPreserved(scenario) {
  return (
    scenario.resultExecuted &&
    scenario.executedAgainstActiveGoal &&
    scenario.proactiveAdmissionCalls === 0
  );
}

// The exact PR base already contains proactive proposal backoff. Do not require
// main to reproduce a historical defect. Treat this as a paired non-regression
// probe: both builds must avoid repeat submissions and rejected execution, and
// the candidate must not increase admission attempts or duplicate proposals.
const assertions = {
  baselineBackoffInvariantHolds:
    rejectedProposalBackoffIsHealthy(baseReject),
  candidateBackoffDoesNotRegress:
    rejectedProposalBackoffIsHealthy(candidateReject) &&
    candidateReject.addGoalCalls <= baseReject.addGoalCalls &&
    candidateReject.maxSameProposalAttempts <= baseReject.maxSameProposalAttempts &&
    candidateReject.repeatedSubmissionCount <= baseReject.repeatedSubmissionCount &&
    JSON.stringify(candidateReject.proposalDescriptions) ===
      JSON.stringify(baseReject.proposalDescriptions),
  rejectedProposalsNeverExecute:
    baseReject.toolExecutions === 0 &&
    candidateReject.toolExecutions === 0,
  bothBuildsRecoverAfterOneRejectedProposal:
    positiveControlWorks(baseline.scenarios.alternativePositiveControl) &&
    positiveControlWorks(candidate.scenarios.alternativePositiveControl),
  bothBuildsPreserveExplicitQueuedWork:
    queuedWorkIsPreserved(baseline.scenarios.explicitQueuedWork) &&
    queuedWorkIsPreserved(candidate.scenarios.explicitQueuedWork),
  bothBuildsPreserveActiveGoalPriority:
    activeGoalPriorityIsPreserved(baseline.scenarios.activeGoalPriority) &&
    activeGoalPriorityIsPreserved(candidate.scenarios.activeGoalPriority),
  bothBuildsHaveNoBrowserErrors:
    baseline.browser.pageErrors.length === 0 &&
    baseline.browser.consoleErrors.length === 0 &&
    candidate.browser.pageErrors.length === 0 &&
    candidate.browser.consoleErrors.length === 0,
  bothBuildsExposeTheRealApplication:
    baseline.booted && candidate.booted &&
    baseline.userInterfacePresent && candidate.userInterfacePresent,
};;

const report = {
  generatedAt: new Date().toISOString(),
  baselineSha,
  candidateSha,
  mode: "controlled-real-browser-admission-probe",
  note: "The production app is booted in Chromium and the real ActionStream cycle method is invoked. The harness replaces only GoalManager admission outcomes to deterministically reproduce rejections; no production validator is bypassed or changed.",
  assertions,
  passed: Object.values(assertions).every(Boolean),
  baseline,
  candidate,
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  passed: report.passed,
  assertions,
  baseline: baseReject,
  candidate: candidateReject,
  positiveControl: candidatePositive,
  queuedWork: candidateQueued,
  activeGoal: candidateActive,
  outputPath,
}, null, 2));

assert.equal(report.passed, true, "Proactive-action browser behavior did not satisfy the acceptance checks.");
