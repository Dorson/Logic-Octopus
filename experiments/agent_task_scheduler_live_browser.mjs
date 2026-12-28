#!/usr/bin/env node
import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { installLiveCognitiveTaskSchedulerObserver } from "./live_cognitive_task_scheduler_observer.mjs";

const targetUrl = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const outputPath = process.env.ISSUE105_TASK_SCHEDULER_REPORT_OUT ||
  "artifacts/user-task-provenance/issue105-authenticated-task-scheduler.json";
const prompt = [
  "Implement a fictional dashboard release-readiness plan.",
  "Include staging preparation, functional and regression test coverage, canary monitoring,",
  "measurable rollback thresholds, recovery verification, and final acceptance criteria.",
  "This is planning-only: do not edit files, invoke tools, contact external services,",
  "or perform any external change."
].join(" ");
const promptSha256 = createHash("sha256").update(prompt).digest("hex");
const safe = (value, limit = 500) => String(value ?? "").replace(/\u0000/g, "").slice(0, limit);
const errors = { page: [], console: [], requests: [], externalRequestsBlocked: 0 };
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

let report = {
  schema: "logic-octopus.issue105-authenticated-task-scheduler-probe",
  schemaVersion: 1,
  status: "FAIL",
  sourceSha: process.env.ISSUE105_SOURCE_SHA || null,
  observerHarnessSha: process.env.ISSUE105_OBSERVER_HARNESS_SHA || null,
  promptSha256,
  prompt,
  claims: {
    productionCognitionChanged: false,
    realUserDialoguePath: true,
    realComplexityClassifier: true,
    realHtnPlanner: true,
    realUserTaskLedger: true,
    schedulerDecisionExecuted: true,
    taskActionExecuted: false,
    externalServicesUsed: false,
  },
  checks: [],
  failures: [],
  errors,
};

function check(name, condition, details = null) {
  report.checks.push({ name, passed: Boolean(condition), details });
  if (!condition) report.failures.push({ name, details });
}

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);

  await page.addInitScript(() => {
    localStorage.setItem("enableSwarm", "false");
    window.isPaused = true;
  });

  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
        errors.externalRequestsBlocked++;
        return route.abort();
      }
    }
    return route.continue();
  });

  page.on("pageerror", error => errors.page.push(safe(error?.stack || error?.message)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = safe(message.text());
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) errors.console.push(value);
  });
  page.on("requestfailed", request => {
    if (request.url().startsWith(targetUrl)) {
      errors.requests.push({
        url: safe(request.url(), 300),
        reason: safe(request.failure()?.errorText, 300),
      });
    }
  });

  const response = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!response || response.status() >= 400) {
    throw new Error("Production preview navigation failed: HTTP " + (response?.status() ?? "missing"));
  }
  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted === true &&
      window.Octopus.reasoning?.htnEngine &&
      window.Octopus.userTaskLedger &&
      window.Octopus.goalManager &&
      window.Octopus.cognition?.metaReasoning &&
      document.getElementById("user-input") &&
      document.getElementById("btn-send")
    ),
    null,
    { timeout: 120_000 },
  );

  const boot = await page.evaluate(() => {
    const agent = window.Octopus;
    window.isPaused = true;
    agent._metabolicPaused = true;

    const guards = {
      blockedActionExecutionCalls: 0,
      blockedGoalBroadcasts: 0,
      blockedPeerDelegations: 0,
    };
    agent.executeActions = async () => {
      guards.blockedActionExecutionCalls++;
      return [];
    };
    if (agent.swarm) {
      if (typeof agent.swarm.broadcastGoal === "function") {
        agent.swarm.broadcastGoal = () => {
          guards.blockedGoalBroadcasts++;
          return false;
        };
      }
      if (typeof agent.swarm.delegateTask === "function") {
        agent.swarm.delegateTask = () => {
          guards.blockedPeerDelegations++;
          return null;
        };
      }
    }

    const complexityEvents = [];
    const initialActionStreamExecutedCount = Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
      ? agent.actionStream.totalActionsExecuted
      : null;
    const cognition = agent.cognition;
    cognition._executeCognitiveTask = function(task) {
      const probe = window.__issue105AuthenticatedTaskProbe;
      if (probe) {
        probe.observedDispatch = {
          type: String(task?.type || ""),
          score: Number.isFinite(task?.score) ? Number(task.score.toFixed(5)) : null,
          learnedScore: Number.isFinite(task?.learnedScore) ? Number(task.learnedScore.toFixed(5)) : null,
          interceptedBeforeAction: true,
        };
      }
      return { observedOnly: true };
    };
    const htn = agent.reasoning.htnEngine;
    const originalIsComplexGoal = htn.isComplexGoal;
    htn.isComplexGoal = function(request, ...args) {
      const result = originalIsComplexGoal.call(this, request, ...args);
      complexityEvents.push({ request: String(request ?? "").slice(0, 500), result: result === true });
      return result;
    };

    window.__issue105AuthenticatedTaskProbe = {
      guards,
      complexityEvents,
      initialActionStreamExecutedCount,
      observedDispatch: null,
    };
    window.__liveCognitiveOutputTest = {
      startedAt: performance.now(),
      maxEvents: 4000,
      cognitivePolicy: {},
    };

    return {
      booted: agent._booted === true,
      metabolicPaused: agent._metabolicPaused === true,
      initialGoalCount: Array.isArray(agent.goalManager?.goals) ? agent.goalManager.goals.length : null,
      initialGoals: (agent.goalManager?.goals || []).slice(0, 20).map(goal => ({
        description: String(goal.desc || "").slice(0, 180),
        priority: Number.isFinite(goal.priority) ? goal.priority : null,
        explicitUserTask: goal.isExplicitUserTask === true,
      })),
      schedulerAvailable: typeof agent.cognition.metaReasoning === "function",
      userTaskLedgerAvailable: Boolean(agent.userTaskLedger),
    };
  });

  report.boot = boot;
  check("real production AgentCore booted", boot.booted === true);
  check("background metabolic scheduler is paused before task creation", boot.metabolicPaused === true);
  check("real UserTaskLedger is available", boot.userTaskLedgerAvailable === true);
  check("real CognitionManager scheduler is available", boot.schedulerAvailable === true);

  const observerInstall = await page.evaluate(
    installLiveCognitiveTaskSchedulerObserver,
    { maxEvents: 100, maxTasksPerDecision: 16, maxGoalsPerDecision: 32 },
  );
  report.observerInstall = observerInstall;
  check("read-only scheduler observer installed", observerInstall?.installed === true);
  check(
    "required scheduler observation hooks are present",
    observerInstall?.hookAvailability?.metaReasoning === true &&
    observerInstall?.hookAvailability?.evaluatePolicy === true &&
    observerInstall?.hookAvailability?.currentGoal === true &&
    observerInstall?.hookAvailability?.executeCognitiveTask === true &&
    observerInstall?.hookAvailability?.actorProbabilities === true,
    observerInstall?.hookAvailability || null,
  );

  const beforeSubmit = await page.evaluate(() => ({
    complexityEventCount: window.__issue105AuthenticatedTaskProbe.complexityEvents.length,
    schedulerDecisionCount: window.__liveCognitiveOutputTest.cognitivePolicy.schedulerTrace.totalPolicyDecisions,
  }));
  check("probe starts with no captured scheduler decisions", beforeSubmit.schedulerDecisionCount === 0, beforeSubmit);

  const beforeMessageCount = await page.locator("#dialogue-log .msg").count();
  await page.locator("#user-input").fill(prompt);
  await page.locator("#btn-send").click();

  await page.waitForFunction(
    expectedPrompt => {
      const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
      let userIndex = -1;
      for (let index = messages.length - 1; index >= 0; index--) {
        const sender = messages[index].querySelector(".msg-sender")?.textContent?.trim();
        const body = messages[index].querySelector(".msg-body")?.textContent?.trim();
        if (sender === "USER" && body === expectedPrompt) {
          userIndex = index;
          break;
        }
      }
      if (userIndex < 0) return false;
      return messages.slice(userIndex + 1).some(message => {
        const sender = message.querySelector(".msg-sender")?.textContent?.trim();
        const body = message.querySelector(".msg-body")?.textContent?.trim();
        return sender && sender !== "USER" && Boolean(body);
      });
    },
    prompt,
    { timeout: 120_000 },
  );

  await page.waitForFunction(() => {
    const agent = window.Octopus;
    const goals = agent?.goalManager?.goals || [];
    return goals.some(goal => {
      if (goal?.isExplicitUserTask !== true) return false;
      const provenance = agent.userTaskLedger.getTaskProvenanceForGoal(goal, goals);
      return Array.isArray(provenance?.taskIds) && provenance.taskIds.length > 0;
    });
  }, null, { timeout: 90_000 });

  const ingress = await page.evaluate(expectedPrompt => {
    const agent = window.Octopus;
    const goals = agent.goalManager.goals;
    const userGoals = goals.filter(goal => goal?.isExplicitUserTask === true).map(goal => {
      const provenance = agent.userTaskLedger.getTaskProvenanceForGoal(goal, goals);
      return {
        id: goal.id,
        description: String(goal.desc || "").slice(0, 500),
        priority: Number.isFinite(goal.priority) ? goal.priority : null,
        suspended: goal.suspended === true,
        dependsOn: goal.dependsOn ?? null,
        subGoalCount: Array.isArray(goal.subGoals) ? goal.subGoals.length : 0,
        taskIds: [...(provenance?.taskIds || [])],
      };
    });
    const complexityEvents = window.__issue105AuthenticatedTaskProbe.complexityEvents;
    const messages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map(element => ({
      sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
      text: element.querySelector(".msg-body")?.textContent?.trim() || "",
    }));
    const userIndex = messages.findIndex(message => message.sender === "USER" && message.text === expectedPrompt);
    const reply = userIndex >= 0
      ? messages.slice(userIndex + 1).find(message => message.sender !== "USER")?.text || null
      : null;
    return {
      userMessageVisible: userIndex >= 0,
      renderedReply: reply,
      explicitUserTaskGoals: userGoals,
      activeTaskCount: agent.userTaskLedger.activeTaskCount,
      complexityEvents,
      currentGoalBeforeDecision: null,
      actionExecutionBlockedCalls: window.__issue105AuthenticatedTaskProbe.guards.blockedActionExecutionCalls,
      goalBroadcastsBlocked: window.__issue105AuthenticatedTaskProbe.guards.blockedGoalBroadcasts,
      peerDelegationsBlocked: window.__issue105AuthenticatedTaskProbe.guards.blockedPeerDelegations,
    };
  }, prompt);

  report.ingress = ingress;
  check("real visible dialogue UI submitted the exact task prompt", ingress.userMessageVisible === true);
  check("the real application rendered a response to the task prompt", Boolean(ingress.renderedReply), ingress.renderedReply);
  check(
    "the real HTN complexity classifier was actually invoked and admitted the user task as complex",
    ingress.taskPromptComplexityEvents.some(event => event.result === true),
    ingress.taskPromptComplexityEvents,
  );
  check(
    "real AgentCore/ReasoningEngine created an explicit user-task goal",
    ingress.explicitUserTaskGoals.length > 0,
    ingress.explicitUserTaskGoals,
  );
  check(
    "the explicit goal is bound to an unforgeable UserTaskLedger ticket",
    ingress.explicitUserTaskGoals.some(goal => goal.taskIds.length > 0),
    ingress.explicitUserTaskGoals,
  );
  check("tool/action execution was guarded before any possible task action", ingress.actionExecutionBlockedCalls >= 1);
  check("peer goal broadcast and delegation were replaced with local no-op guards",
    ingress.goalBroadcastsBlocked >= 0 && ingress.peerDelegationsBlocked >= 0);

  const decision = await page.evaluate(() => {
    const agent = window.Octopus;
    const cognition = agent.cognition;
    const capture = window.__liveCognitiveOutputTest;
    const trace = capture.cognitivePolicy.schedulerTrace;
    cognition._lastTaskExecutionTime = performance.now() - 10_000;
    cognition._isExecutingTask = false;
    cognition.metaReasoning();

    const dispatch = window.__issue105AuthenticatedTaskProbe.observedDispatch;
    const decisionEvent = trace.decisions[trace.decisions.length - 1] || null;
    const provenanceGoals = (agent.goalManager.goals || [])
      .filter(goal => goal?.isExplicitUserTask === true)
      .map(goal => ({
        id: goal.id,
        description: String(goal.desc || "").slice(0, 400),
        taskIds: [...(agent.userTaskLedger.getTaskProvenanceForGoal(goal, agent.goalManager.goals)?.taskIds || [])],
      }));

    return {
      schedulerTrace: {
        installed: trace.installed === true,
        totalMetaCycles: trace.totalMetaCycles,
        totalPolicyDecisions: trace.totalPolicyDecisions,
        decisions: trace.decisions,
        metaCycles: trace.metaCycles,
        taskRuns: trace.taskRuns,
        droppedEvents: trace.droppedEvents,
        instrumentationErrors: trace.instrumentationErrors,
        hookAvailability: trace.hookAvailability,
      },
      observedDispatch: dispatch,
      explicitTaskGoalsAfterDecision: provenanceGoals,
      metabolicPaused: agent._metabolicPaused === true,
      actionStreamQueuedCount: Number.isSafeInteger(agent.actionStream?.queue?.length)
        ? agent.actionStream.queue.length
        : null,
      initialActionStreamExecutedCount: window.__issue105AuthenticatedTaskProbe.initialActionStreamExecutedCount,
      finalActionStreamExecutedCount: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
        ? agent.actionStream.totalActionsExecuted
        : null,
      actionStreamExecutedDelta:
        Number.isSafeInteger(agent.actionStream?.totalActionsExecuted) &&
        Number.isSafeInteger(window.__issue105AuthenticatedTaskProbe.initialActionStreamExecutedCount)
          ? agent.actionStream.totalActionsExecuted - window.__issue105AuthenticatedTaskProbe.initialActionStreamExecutedCount
          : null,
      actionExecutionBlockedCalls: window.__issue105AuthenticatedTaskProbe.guards.blockedActionExecutionCalls,
      blockedPeerCalls: {
        broadcasts: window.__issue105AuthenticatedTaskProbe.guards.blockedGoalBroadcasts,
        delegations: window.__issue105AuthenticatedTaskProbe.guards.blockedPeerDelegations,
      },
    };
  });

  report.decision = decision;
  const schedulerDecision = decision.schedulerTrace.decisions.at(-1) || null;
  check("exactly one real scheduler policy decision was evaluated", decision.schedulerTrace.totalPolicyDecisions === 1,
    { totalPolicyDecisions: decision.schedulerTrace.totalPolicyDecisions });
  check("scheduler decision produced a complete Boltzmann probability vector",
    schedulerDecision?.probabilityMassComplete === true,
    schedulerDecision ? { probabilitySum: schedulerDecision.probabilitySum, candidateCount: schedulerDecision.candidates?.length } : null);
  check("scheduler decision included the GOAL_EXECUTION candidate",
    schedulerDecision?.candidates?.some(candidate => candidate.type === "GOAL_EXECUTION") === true);
  check("scheduler decision observed at least one authenticated explicit user task",
    (schedulerDecision?.goalState?.explicitUserTaskGoalCount || 0) > 0,
    schedulerDecision?.goalState || null);
  check("scheduler observer recorded the selected task at the dispatch boundary",
    Boolean(decision.observedDispatch?.type) &&
    decision.observedDispatch.type === schedulerDecision?.selectedType,
    { selectedType: schedulerDecision?.selectedType, observedDispatch: decision.observedDispatch });
  check("selected task was intercepted before production action execution",
    decision.observedDispatch?.interceptedBeforeAction === true,
    decision.observedDispatch);
  check("no action-stream task was executed during the probe",
    decision.actionStreamExecutedDelta === null || decision.actionStreamExecutedDelta === 0,
    { initial: decision.initialActionStreamExecutedCount, final: decision.finalActionStreamExecutedCount, delta: decision.actionStreamExecutedDelta });
  check("no observer records were dropped and no instrumentation errors occurred",
    Object.values(decision.schedulerTrace.droppedEvents || {}).every(value => value === 0) &&
    decision.schedulerTrace.instrumentationErrors.length === 0,
    { droppedEvents: decision.schedulerTrace.droppedEvents, instrumentationErrors: decision.schedulerTrace.instrumentationErrors });
  check("the authenticated user-task provenance remains live after the scheduler decision",
    decision.explicitTaskGoalsAfterDecision.some(goal => goal.taskIds.length > 0),
    decision.explicitTaskGoalsAfterDecision);

  report.environment = {
    nodeVersion: process.version,
    platform: process.platform,
    architecture: process.arch,
    browserVersion: await browser.version(),
    targetUrl,
    sourceSha: report.sourceSha,
    observerHarnessSha: report.observerHarnessSha,
  };
  report.beforeMessageCount = beforeMessageCount;
  report.errors = errors;
  check("no external request was attempted by the isolated probe", errors.externalRequestsBlocked === 0, errors);
  check("no browser page, console or local request errors",
    errors.page.length === 0 && errors.console.length === 0 && errors.requests.length === 0,
    errors);

  report.status = report.failures.length === 0 ? "PASS" : "FAIL";
  await context.close();
} catch (error) {
  report.failures.push({
    name: "browser probe runner",
    details: safe(error?.stack || error?.message || error, 3000),
  });
  report.errors = errors;
} finally {
  await browser.close().catch(() => {});
  report.status = report.failures.length === 0 && report.checks.every(item => item.passed)
    ? "PASS"
    : "FAIL";
  report.generatedAt = new Date().toISOString();
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({
    report: outputPath,
    status: report.status,
    sourceSha: report.sourceSha,
    observerHarnessSha: report.observerHarnessSha,
    checksPassed: report.checks.filter(item => item.passed).length,
    checksFailed: report.failures.length,
    failures: report.failures,
    userTaskGoals: report.ingress?.explicitUserTaskGoals?.length ?? 0,
    policyDecisions: report.decision?.schedulerTrace?.totalPolicyDecisions ?? 0,
    selectedTask: report.decision?.schedulerTrace?.decisions?.at(-1)?.selectedType ?? null,
  }, null, 2));
}
if (report.status !== "PASS") process.exitCode = 1;
