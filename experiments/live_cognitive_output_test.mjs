#!/usr/bin/env node
/**
 * Current-main interactive cognitive output test.
 *
 * Unlike the passive production audit, this test submits real prompts through
 * the visible Dialogue UI, then captures:
 * - the exact rendered user and agent messages;
 * - SYS_DLG / SYS_LOG / SYS_METRICS / SYS_ACTION_COUNTER / QA event streams;
 * - UI parameter snapshots and graph/goal/action counters;
 * - post-interaction autonomous behavior during a bounded observation window.
 *
 * The test runs against an isolated local Vite preview in a fresh Chromium
 * profile. No production Pages deployment or user browser storage is touched.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { installLiveCognitiveSelectorObserver } from "./live_cognitive_selector_observer.mjs";
import { installLiveCognitiveTaskSchedulerObserver } from "./live_cognitive_task_scheduler_observer.mjs";
import {
  installAutonomousOutputEvidenceObserver,
  readVfsMetadataSnapshot,
  readVfsContentPreviews,
  compareVfsMetadataSnapshots,
} from "./autonomous_output_evidence_observer.mjs";

const TARGET_URL = (process.env.PAGES_URL || "http://127.0.0.1:4173/").replace(/\/?$/, "/");
const EXPECT_REFLECTION_GATE = process.env.EXPECT_REFLECTION_GATE === "true";
const EXPECT_NARRATIVE_QA_SKIP = process.env.EXPECT_NARRATIVE_QA_SKIP === "true";
const OBSERVE_MS = Math.max(10_000, Math.min(300_000, Number(process.env.COGNITIVE_OUTPUT_AUDIT_MS || 60_000)));
const OUT_PATH = process.env.COGNITIVE_OUTPUT_AUDIT_OUT ||
  "artifacts/flywheel/live-cognitive-output-test.json";
const MAX_EVENTS = 8_000;
const TURN_TIMEOUT_MS = 45_000;

const turns = [
  {
    id: "assert-measurement",
    prompt: "The obsidian anemometer measures airflow in knots.",
    kind: "assertion",
  },
  {
    id: "initial-value-recall",
    prompt: "What does obsidian anemometer measure?",
    kind: "question",
  },
  {
    id: "possessive-follow-up",
    prompt: "It also records humidity in percent.",
    kind: "assertion",
  },
  {
    id: "possessive-fact-recall",
    prompt: "What does it record?",
    kind: "question",
  },
  {
    id: "correction",
    prompt: "Correction: it measures airflow in meters per second.",
    kind: "correction",
  },
  {
    id: "negative-assertion",
    prompt: "It does not transmit telemetry in bauds.",
    kind: "denial",
  },
  {
    id: "retraction",
    prompt: "Retract: it records humidity in percent.",
    kind: "retraction",
  },
  {
    id: "corrected-value-query",
    prompt: "What does obsidian anemometer measure?",
    kind: "question",
  },
  {
    id: "pronoun-locator-query",
    prompt: "Where does it measure airflow?",
    kind: "question",
  },
  {
    id: "negative-polarity-query",
    prompt: "Does it transmit telemetry?",
    kind: "question",
  },
  {
    id: "inverse-subject-query",
    prompt: "What measures airflow?",
    kind: "question",
  },
  {
    id: "retracted-fact-query",
    prompt: "What does obsidian anemometer record?",
    kind: "question",
  },
  {
    id: "unknown-claim-query",
    prompt: "Does the obsidian anemometer contain a quantum compass?",
    kind: "unknown-question",
  },
];

const PROMPT_SET_VERSION = "logic-octopus-dialogue-qna-v1";
const EXPECTED_PROMPT_SET_SHA256 = "54b4fa3ec0e43f8869f737197fd9223b835de52171d5501909aa91856a137948";
const promptSetSha256 = createHash("sha256").update(JSON.stringify(turns)).digest("hex");
if (promptSetSha256 !== EXPECTED_PROMPT_SET_SHA256) {
  throw new Error("Canonical dialogue prompt pack changed without an explicit version/hash review.");
}

const safeString = value => String(value ?? "").replace(/\u0000/g, "").slice(0, 3_000);
const round = value => Number(Number(value).toFixed(4));

function ensureDirectory(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

const pageErrors = [];
const requestFailures = [];
const badResponses = [];
const consoleErrors = [];

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

let report;
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.addInitScript(() => {
    window.__OCTOPUS_REFLECTION_DIAGNOSTICS__ = true;
  });

  page.on("pageerror", error => pageErrors.push(safeString(error.stack || error.message)));
  page.on("console", message => {
    if (message.type() !== "error") return;
    const value = safeString(message.text());
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) consoleErrors.push(value);
  });
  page.on("requestfailed", request => {
    if (request.url().startsWith(TARGET_URL)) {
      requestFailures.push({
        url: request.url().slice(0, 300),
        error: safeString(request.failure()?.errorText),
      });
    }
  });
  page.on("response", response => {
    if (response.status() >= 400 && response.url().startsWith(TARGET_URL)) {
      badResponses.push({ status: response.status(), url: response.url().slice(0, 300) });
    }
  });

  const navigationStart = performance.now();
  const harnessStartedAt = Date.now();
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!response || response.status() >= 400) {
    throw new Error("Local test preview navigation failed: HTTP " + (response?.status() ?? "no response"));
  }

  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted === true &&
      typeof window.Octopus.handleUser === "function" &&
      window.Octopus.bus &&
      document.getElementById("user-input") &&
      document.getElementById("btn-send")
    ),
    null,
    { timeout: 120_000 },
  );

  const bootPromiseState = await page.evaluate(async () => {
    const promise = window.Octopus?.bootPromise;
    if (!promise || typeof promise.then !== "function") return "not-exposed";
    return Promise.race([
      promise.then(() => "settled").catch(() => "rejected"),
      new Promise(resolve => setTimeout(() => resolve("timed-out"), 60_000)),
    ]);
  });

  // Freeze the boot measurement at the readiness boundary. Dialogue turns and
  // the autonomous observation window must never be included in this metric.
  const bootTimeMs = round(performance.now() - navigationStart);

  await page.evaluate(maxEvents => {
    // This callback runs in the isolated browser context, so keep its capture limit local.
    // 5,000 bounded entries cover the observed 3,244-event candidate run; overflow stays fail-closed.
    const MAX_CURRENT_GOAL_SELECTION_EVENTS = 5_000;
    const agent = window.Octopus;
    const capture = window.__liveCognitiveOutputTest = {
      startedAt: performance.now(),
      maxEvents,
      sysLog: [],
      dialogue: [],
      metrics: [],
      actionCounters: [],
      qaAssessments: [],
      qaSkippedSummaries: [],
      cognitivePolicy: {
        policyEvaluations: [],
        selectedTasks: [],
        goalAdmissions: [],
        currentGoalSelections: [],
        gapScans: [],
        hypothesisGenerations: [],
        actionStreamOutcomes: [],
        hookAvailability: {},
        droppedEvents: 0,
        droppedEventsByStream: {
          policyEvaluations: 0,
          selectedTasks: 0,
          gapScans: 0,
          hypothesisGenerations: 0,
          goalAdmissions: 0,
          currentGoalSelections: 0,
          actionStreamOutcomes: 0,
        },
      },
      overflow: {
        sysLog: 0,
        dialogue: 0,
        metrics: 0,
        actionCounters: 0,
        qaAssessments: 0,
        qaSkippedSummaries: 0,
      },
      initialActionCounters: {
        agentAutoActCount: Number.isSafeInteger(agent.autoActCount) ? agent.autoActCount : 0,
        actionStreamTotalActionsExecuted: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : 0,
      },
      initialGraphNodeCount: agent.graph?.nodes?.size ?? null,
      initialGraphNodeIds: Array.from(agent.graph?.nodes?.keys?.() || []),
    };
    const relativeTime = () => Math.round(performance.now() - capture.startedAt);
    const policy = capture.cognitivePolicy;
    const cognition = agent.cognition;
    const goalManager = agent.metaprocess?.goalManager || agent.goalManager;
    const activeSubject = () => {
      const dialogue = agent.dialogue || agent.dialogueManager;
      return safeValue(
        dialogue?.activeSubject ||
        dialogue?.currentSubject ||
        dialogue?.getActiveSubject?.() ||
        "",
        180,
      );
    };
    const compactGoal = goal => {
      if (!goal) return null;
      let contextSimilarity = null;
      try {
        const anchors = [];
        const addAnchor = candidate => {
          if (candidate?.b && !anchors.includes(candidate)) anchors.push(candidate);
        };
        addAnchor(agent.ctxSDR);
        addAnchor(agent.workingMemory?.contextSDR);
        for (const explicitGoal of (goalManager?.goals || []).filter(item =>
          item && !item.suspended && item.isExplicitUserTask === true && item.sdr
        ).slice(0, 3)) {
          addAnchor(explicitGoal.sdr);
        }
        if (goal.sdr && typeof goal.sdr.cosine === "function" && anchors.length) {
          const value = Math.max(...anchors.map(anchor => goal.sdr.cosine(anchor)).filter(Number.isFinite));
          contextSimilarity = Number.isFinite(value) ? Number(value.toFixed(4)) : null;
        }
      } catch {}
      return {
        id: safeValue(goal.id, 100),
        description: safeValue(goal.desc, 240),
        priority: Number.isFinite(goal.priority) ? Number(goal.priority.toFixed(4)) : null,
        drive: safeValue(goal.drive, 100),
        attempts: Number.isFinite(goal.attempts) ? goal.attempts : null,
        suspended: goal.suspended === true,
        explicitUserTask: goal.isExplicitUserTask === true,
        // Keep live similarity for drift diagnostics; acceptance uses the stored admission snapshot.
        contextSimilarity,
        contextSimilarityAtAdmission: Number.isFinite(goal.contextSimilarityAtAdmission)
          ? Number(goal.contextSimilarityAtAdmission.toFixed(4))
          : null,
      };
    };
    const currentGoalList = () => (goalManager?.goals || []).slice(0, 20).map(compactGoal);
    const boundedPush = (list, item, limit = 1_000, streamKey = null) => {
      if (list.length >= limit) {
        policy.droppedEvents++;
        if (streamKey && Object.hasOwn(policy.droppedEventsByStream, streamKey)) {
          policy.droppedEventsByStream[streamKey]++;
        }
        return false;
      }
      list.push(item);
      return true;
    };
    policy.hookAvailability = {
      cognition: Boolean(cognition),
      evaluatePolicy: typeof cognition?.rl?.evaluatePolicy === "function",
      executeCognitiveTask: typeof cognition?._executeCognitiveTask === "function",
      identifyLogicalGaps: typeof cognition?._identifyLogicalGaps === "function",
      generateHypothesis: typeof cognition?._generateHypothesis === "function",
      goalManager: Boolean(goalManager),
      goalAdd: typeof goalManager?.addGoal === "function",
      currentGoal: typeof goalManager?.getCurrentGoal === "function",
      actionStream: typeof agent.actionStream?.stepActionStreamCycle === "function",
    };

    // Observe the actor-critic decision without changing the state or its scores.
    if (policy.hookAvailability.evaluatePolicy) {
      const rl = cognition.rl;
      const originalEvaluatePolicy = rl.evaluatePolicy;
      rl.evaluatePolicy = function(state, tasks, ...args) {
        const selected = originalEvaluatePolicy.call(this, state, tasks, ...args);
        boundedPush(policy.policyEvaluations, {
          t: relativeTime(),
          selectedType: safeValue(selected, 100),
          state: {
            curiosity: state?.curiosity ?? null,
            boredom: state?.boredom ?? null,
            coherence: state?.coherence ?? null,
            entropy: state?.entropy ?? null,
            stress: state?.stress ?? null,
            energy: state?.energy ?? null,
          },
          activeSubject: activeSubject(),
          activeGoalCount: Array.isArray(goalManager?.goals) ? goalManager.goals.length : 0,
          activeGoals: currentGoalList(),
          candidates: (tasks || []).map(task => ({
            type: safeValue(task.type, 100),
            score: Number.isFinite(task.score) ? Number(task.score.toFixed(4)) : null,
            learnedScore: Number.isFinite(task.learnedScore) ? Number(task.learnedScore.toFixed(4)) : null,
          })),
        }, 1_000, "policyEvaluations");
        return selected;
      };
    }

    // Record the task actually dispatched after policy evaluation.
    if (policy.hookAvailability.executeCognitiveTask) {
      const originalExecute = cognition._executeCognitiveTask;
      cognition._executeCognitiveTask = function(task, ...args) {
        boundedPush(policy.selectedTasks, {
          t: relativeTime(),
          type: safeValue(task?.type, 100),
          score: Number.isFinite(task?.score) ? Number(task.score.toFixed(4)) : null,
          learnedScore: Number.isFinite(task?.learnedScore) ? Number(task.learnedScore.toFixed(4)) : null,
          state: {
            curiosity: agent.curiosity ?? null,
            boredom: agent.boredom ?? null,
            coherence: agent.coherence ?? null,
            entropy: agent.entropy ?? null,
            stress: agent.stress ?? null,
            energy: agent.energy ?? null,
          },
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          graphNodes: agent.graph?.nodes?.size ?? null,
        }, 1_000, "selectedTasks");
        return originalExecute.call(this, task, ...args);
      };
    }

    // Record which gaps are scanned while preserving the original return value.
    if (policy.hookAvailability.identifyLogicalGaps) {
      const originalScan = cognition._identifyLogicalGaps;
      cognition._identifyLogicalGaps = function(...args) {
        const beforeIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        const before = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          curiosity: agent.curiosity ?? null,
          boredom: agent.boredom ?? null,
          graphNodes: agent.graph?.nodes?.size ?? null,
          activeGoals: currentGoalList(),
          activeNodeCount: agent.graph?.activeNodeSet?.size ?? 0,
          contextPopcount: agent.ctxSDR?.b?.reduce?.((sum, word) => sum + (Number(word).toString(2).replace(/0/g, "").length), 0) ?? null,
        };
        const result = originalScan.apply(this, args);
        const afterIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        before.immediateNewGoals = (goalManager?.goals || [])
          .filter(goal => !beforeIds.has(goal.id))
          .slice(0, 10)
          .map(compactGoal);
        boundedPush(policy.gapScans, before, 250, "gapScans");
        return result;
      };
    }

    // Hypothesis generation uses a random/active-node seed path; correlate it
    // with the active task and record the graph/goal delta without changing it.
    if (policy.hookAvailability.generateHypothesis) {
      const originalGenerate = cognition._generateHypothesis;
      cognition._generateHypothesis = function(...args) {
        const beforeIds = new Set((goalManager?.goals || []).map(goal => goal.id));
        const snapshot = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          curiosity: agent.curiosity ?? null,
          boredom: agent.boredom ?? null,
          activeGoals: currentGoalList(),
          activeNodeCount: agent.graph?.activeNodeSet?.size ?? 0,
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
        };
        const result = originalGenerate.apply(this, args);
        snapshot.graphNodesAfter = agent.graph?.nodes?.size ?? null;
        snapshot.newGoals = (goalManager?.goals || [])
          .filter(goal => !beforeIds.has(goal.id))
          .slice(0, 10)
          .map(compactGoal);
        boundedPush(policy.hypothesisGenerations, snapshot, 250, "hypothesisGenerations");
        return result;
      };
    }

    // Preserve actual goal-manager admission outcomes and semantic context score.
    if (policy.hookAvailability.goalAdd) {
      const originalAddGoal = goalManager.addGoal;
      goalManager.addGoal = async function(...args) {
        const description = typeof args[0] === "object"
          ? args[0]?.desc || args[0]?.text || args[0]?.goal || JSON.stringify(args[0])
          : args[0];
        const beforeIds = new Set((this.goals || []).map(goal => goal.id));
        const event = {
          t: relativeTime(),
          description: safeValue(description, 300),
          priority: Number.isFinite(args[1]) ? args[1] : null,
          drive: safeValue(
            args[2] && typeof args[2] === "object" ? args[2].drive : args[5],
            100,
          ),
          activeSubject: activeSubject(),
          goalsBefore: currentGoalList(),
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
        };
        const result = await originalAddGoal.apply(this, args);
        const added = (this.goals || []).filter(goal => !beforeIds.has(goal.id));
        event.resultId = safeValue(result, 100);
        event.admitted = Boolean(result) && added.some(goal => goal.id === result);
        event.addedGoals = added.slice(0, 5).map(compactGoal);
        event.graphNodesAfter = agent.graph?.nodes?.size ?? null;
        boundedPush(policy.goalAdmissions, event, 500, "goalAdmissions");
        return result;
      };
    }

    // Observe the actual selected goal without making extra calls to it.
    if (policy.hookAvailability.currentGoal) {
      const originalCurrentGoal = goalManager.getCurrentGoal;
      goalManager.getCurrentGoal = function(...args) {
        const result = originalCurrentGoal.apply(this, args);
        if (result) {
          boundedPush(policy.currentGoalSelections, {
            t: relativeTime(),
            goal: compactGoal(result),
            activeSubject: activeSubject(),
            activeGoals: (this.goals || []).length,
          }, MAX_CURRENT_GOAL_SELECTION_EVENTS, "currentGoalSelections");
        }
        return result;
      };
    }

    // Correlate selected goal/tool execution outcomes with the policy/goal state.
    if (policy.hookAvailability.actionStream) {
      const stream = agent.actionStream;
      const originalStep = stream.stepActionStreamCycle;
      stream.stepActionStreamCycle = async function(...args) {
        const event = {
          t: relativeTime(),
          activeSubject: activeSubject(),
          activeGoals: currentGoalList(),
          graphNodesBefore: agent.graph?.nodes?.size ?? null,
          actionCountBefore: Number.isSafeInteger(this.totalActionsExecuted) ? this.totalActionsExecuted : null,
        };
        try {
          const result = await originalStep.apply(this, args);
          event.result = result && typeof result === "object" ? {
            executed: result.executed ?? null,
            deferred: result.deferred ?? null,
            tool: safeValue(result.tool || result.toolName || result.action?.tool, 100),
            goal: safeValue(result.goal || result.goalDesc, 240),
            reason: safeValue(result.reason, 240),
          } : safeValue(result, 240);
          return result;
        } catch (error) {
          event.error = safeValue(error?.message || error, 300);
          throw error;
        } finally {
          event.graphNodesAfter = agent.graph?.nodes?.size ?? null;
          event.actionCountAfter = Number.isSafeInteger(this.totalActionsExecuted) ? this.totalActionsExecuted : null;
          boundedPush(policy.actionStreamOutcomes, event, 500, "actionStreamOutcomes");
        }
      };
    }

    agent.bus.on("SYS_LOG", event => {
      if (!event) return;
      if (capture.sysLog.length >= capture.maxEvents) {
        capture.overflow.sysLog++;
        return;
      }
      capture.sysLog.push({
        t: relativeTime(),
        type: safeValue(event.type, 80),
        msg: safeValue(event.msg, 1_800),
      });
    });

    agent.bus.on("SYS_DLG", event => {
      if (!event) return;
      if (capture.dialogue.length >= capture.maxEvents) {
        capture.overflow.dialogue++;
        return;
      }
      capture.dialogue.push({
        t: relativeTime(),
        src: safeValue(event.src, 80),
        tag: safeValue(event.tag, 80),
        msg: safeValue(event.msg, 2_500),
      });
    });

    agent.bus.on("SYS_METRICS", event => {
      if (!event) return;
      if (capture.metrics.length >= capture.maxEvents) {
        capture.overflow.metrics++;
        return;
      }
      capture.metrics.push({
        t: relativeTime(),
        values: {
          st: event.st ?? null,
          cu: event.cu ?? null,
          co: event.co ?? null,
          pr: event.pr ?? null,
          bor: event.bor ?? null,
          ent: event.ent ?? null,
          nd: event.nd ?? null,
          shf: event.shf ?? null,
          bdg: event.bdg ?? null,
          state: event.state ?? null,
          fit: event.fit ?? null,
          aa: event.aa ?? null,
        },
      });
    });

    agent.bus.on("SYS_ACTION_COUNTER", event => {
      if (!event) return;
      if (capture.actionCounters.length >= capture.maxEvents) {
        capture.overflow.actionCounters++;
        return;
      }
      capture.actionCounters.push({
        t: relativeTime(),
        count: Number.isSafeInteger(event.count) ? event.count : null,
        source: safeValue(event.source, 80),
        operation: safeValue(event.operation, 80),
      });
    });

    agent.bus.on("AUTONOMOUS_QA_ASSESSED", event => {
      if (!event) return;
      if (capture.qaAssessments.length >= capture.maxEvents) {
        capture.overflow.qaAssessments++;
        return;
      }
      capture.qaAssessments.push({
        t: relativeTime(),
        thoughtChainId: Number.isSafeInteger(event.thoughtChainId) ? event.thoughtChainId : null,
        assertion: safeValue(event.assertion, 1_200),
        normalizedAssertion: safeValue(event.normalizedAssertion, 500),
        verificationStatus: safeValue(event.verificationStatus, 100),
        reason: safeValue(event.reason, 500),
        retrievedAnswer: safeValue(event.retrievedAnswer, 700),
        parseEligible: event.parseEligible === true,
        internallyConsistent: event.internallyConsistent === true,
        independentEvidence: event.independentEvidence === true,
        verified: event.verified === true,
        similarity: Number.isFinite(event.similarity) ? Number(Number(event.similarity).toFixed(4)) : null,
      });
    });

    agent.bus.on("AUTONOMOUS_QA_SKIPPED", event => {
      if (!event) return;
      if (capture.qaSkippedSummaries.length >= capture.maxEvents) {
        capture.overflow.qaSkippedSummaries++;
        return;
      }
      capture.qaSkippedSummaries.push({
        t: relativeTime(),
        source: safeValue(event.source, 100),
        status: safeValue(event.status, 100),
        candidateType: safeValue(event.candidateType, 100),
        reason: safeValue(event.reason, 120),
        invalidCandidateCount: Number.isSafeInteger(event.invalidCandidateCount)
          ? event.invalidCandidateCount
          : null,
        thoughtChainId: Number.isSafeInteger(event.thoughtChainId)
          ? event.thoughtChainId
          : null,
      });
    });

    function safeValue(value, limit) {
      return String(value ?? "").replace(/\u0000/g, "").slice(0, limit);
    }
  }, MAX_EVENTS);

  const selectorObserverInstall = await page.evaluate(
    installLiveCognitiveSelectorObserver,
    { maxEvents: 500, maxCandidatesPerBatch: 96, maxRankedCandidates: 64, maxSeedChars: 180 },
  );
  const schedulerObserverInstall = await page.evaluate(
    installLiveCognitiveTaskSchedulerObserver,
    { maxEvents: 1500, maxTasksPerDecision: 16, maxGoalsPerDecision: 16 },
  );
  const autonomousOutputObserverInstall = await page.evaluate(
    installAutonomousOutputEvidenceObserver,
    { maxEvents: 1500 },
  );
  const vfsBeforeDialogue = await readVfsMetadataSnapshot(page);

  async function snapshot(label, t) {
    return page.evaluate(({ label, t }) => {
      const agent = window.Octopus;
      const text = id => document.getElementById(id)?.textContent?.trim() ?? null;
      const nodes = agent.graph?.nodes?.size ?? null;
      const goals = agent.metaprocess?.goalManager?.goals || [];
      return {
        label,
        t,
        uiParameters: {
          state: text("ui-sys-text"),
          stress: text("ui-stress"),
          curiosity: text("ui-cur"),
          coherence: text("ui-coh"),
          presence: text("ui-pres"),
          boredom: text("ui-bor"),
          entropy: text("ui-ent"),
          budget: text("ui-budget"),
          nodes: text("ui-nodes-mind"),
          shifts: text("ui-shifts"),
          fitness: text("ui-fitness-mind"),
          automatedActions: text("ui-auto-acts-mind"),
        },
        graphNodes: nodes,
        activeGoalCount: goals.length,
        activeGoals: goals.slice(0, 20).map(goal => ({
          description: String(goal.desc || "").slice(0, 240),
          priority: Number.isFinite(goal.priority) ? Number(Number(goal.priority).toFixed(4)) : null,
          drive: goal.drive || null,
        })),
        autoActCount: Number.isSafeInteger(agent.autoActCount) ? agent.autoActCount : null,
        actionStreamCount: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : null,
        dialogueDomCount: document.querySelectorAll("#dialogue-log .msg").length,
        terminalDomCount: document.querySelectorAll("#terminal-log .t-msg").length,
      };
    }, { label, t });
  }

  const snapshots = [await snapshot("boot", 0)];
  const dialogueTurns = [];
  let stopAfterTimeout = false;

  for (const turn of turns) {
    if (stopAfterTimeout) break;
    const beforeCount = await page.locator("#dialogue-log .msg").count();
    await page.locator("#user-input").fill(turn.prompt);
    await page.locator("#btn-send").click();

    let received = false;
    let waitError = null;
    try {
      await page.waitForFunction(
        prompt => {
          const messages = Array.from(document.querySelectorAll("#dialogue-log .msg"));
          let userIndex = -1;
          for (let index = messages.length - 1; index >= 0; index--) {
            const sender = messages[index].querySelector(".msg-sender")?.textContent?.trim();
            const body = messages[index].querySelector(".msg-body")?.textContent?.trim();
            if (sender === "USER" && body === prompt) {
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
        turn.prompt,
        { timeout: TURN_TIMEOUT_MS },
      );
      received = true;
    } catch (error) {
      waitError = safeString(error.message);
      stopAfterTimeout = true;
    }

    await page.waitForTimeout(400);
    const turnResult = await page.evaluate(({ turn, beforeCount, received, waitError }) => {
      const messages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map((element, index) => ({
        index,
        sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
        tag: element.querySelector(".msg-tag")?.textContent?.trim() || "",
        time: element.querySelector(".msg-time")?.textContent?.trim() || "",
        text: element.querySelector(".msg-body")?.textContent?.trim() || "",
      }));
      let userIndex = -1;
      for (let index = messages.length - 1; index >= 0; index--) {
        if (messages[index].sender === "USER" && messages[index].text === turn.prompt) {
          userIndex = index;
          break;
        }
      }
      const nextUserIndex = messages.findIndex((message, index) =>
        index > userIndex && message.sender === "USER"
      );
      const endIndex = nextUserIndex < 0 ? messages.length : nextUserIndex;
      const turnMessages = userIndex >= 0 ? messages.slice(userIndex, endIndex) : [];
      const replies = turnMessages.filter(message => message.sender !== "USER");
      return {
        id: turn.id,
        kind: turn.kind,
        prompt: turn.prompt,
        received,
        waitError,
        beforeCount,
        afterCount: messages.length,
        renderedMessages: turnMessages,
        replyText: replies.map(message => message.text).join("\n").trim(),
        replyCount: replies.length,
      };
    }, { turn, beforeCount, received, waitError });

    dialogueTurns.push(turnResult);
    snapshots.push(await snapshot("after:" + turn.id, Math.max(0, Date.now() - harnessStartedAt)));
    if (!received) break;
  }

  const vfsAfterDialogue = await readVfsMetadataSnapshot(page);
  const vfsDialogueDelta = compareVfsMetadataSnapshots(vfsBeforeDialogue, vfsAfterDialogue);
  const vfsDialogueChangedPaths = [
    ...(vfsDialogueDelta.added || []).map(item => item.path),
    ...(vfsDialogueDelta.changed || []).map(item => item.after?.path),
  ].filter(Boolean);
  const vfsDialoguePreviews = await readVfsContentPreviews(page, vfsDialogueChangedPaths);

  const observationStartedAt = performance.now();
  const sampleIntervalMs = 5_000;
  while (performance.now() - observationStartedAt < OBSERVE_MS) {
    await page.waitForTimeout(sampleIntervalMs);
    snapshots.push(await snapshot(
      "observation",
      Math.max(0, Date.now() - harnessStartedAt),
    ));
  }

  const vfsAfterObservation = await readVfsMetadataSnapshot(page);
  const vfsAutonomousDelta = compareVfsMetadataSnapshots(vfsAfterDialogue, vfsAfterObservation);
  const vfsAutonomousChangedPaths = [
    ...(vfsAutonomousDelta.added || []).map(item => item.path),
    ...(vfsAutonomousDelta.changed || []).map(item => item.after?.path),
  ].filter(Boolean);
  const vfsAutonomousPreviews = await readVfsContentPreviews(page, vfsAutonomousChangedPaths);
  const swarmFinalState = await page.evaluate(() => {
    const swarm = window.Octopus?.swarm;
    const peers = swarm?.peers instanceof Map ? [...swarm.peers.entries()] : [];
    const connections = swarm?.conns instanceof Map ? [...swarm.conns.entries()] : [];
    let hasActivePeers = null;
    try {
      hasActivePeers = typeof swarm?.hasActivePeers === "function" ? swarm.hasActivePeers() : null;
    } catch {}
    return {
      available: Boolean(swarm),
      peerMapSize: peers.length,
      peerIds: peers.slice(0, 12).map(([id]) => String(id).slice(0, 48)),
      connectionCount: connections.length,
      openConnectionCount: connections.filter(([, connection]) => connection?.open === true).length,
      hasActivePeers,
      transport: swarm?.transport ?? null,
      broadcastChannelPresent: Boolean(swarm?.bc),
    };
  });
  await page.evaluate(finalState => {
    if (window.__liveCognitiveOutputTest?.swarm) {
      window.__liveCognitiveOutputTest.swarm.finalState = finalState;
    }
  }, swarmFinalState);

  const finalState = await page.evaluate(() => {
    const agent = window.Octopus;
    const nodes = Array.from(agent.graph?.nodes?.values?.() || []);
    const subject = nodes.find(node =>
      String(node.lbl || "").toLowerCase().trim() === "obsidian anemometer"
    );
    const readEdges = node => {
      const result = {};
      if (!node) return result;
      for (let index = 0; index < (node.oIds || []).length; index++) {
        const relation = String(node.oRels?.[index] || "").toLowerCase().trim();
        if (!relation) continue;
        const target = agent.graph.nodes.get(node.oIds[index]);
        result[relation] = String(target?.lbl || node.oNames?.[index] || "");
      }
      return result;
    };

    const questions = [
      "What does obsidian anemometer measure?",
      "Where does it measure airflow?",
      "Does it transmit telemetry?",
      "What measures airflow?",
      "What does obsidian anemometer record?",
    ];
    const memoryAnswers = questions.map(question => ({
      question,
      answer: typeof agent.knowledge?.answerQuestionFromMemory === "function"
        ? agent.knowledge.answerQuestionFromMemory(question)
        : null,
    }));

    const dialogueMessages = Array.from(document.querySelectorAll("#dialogue-log .msg")).map(element => ({
      sender: element.querySelector(".msg-sender")?.textContent?.trim() || "",
      tag: element.querySelector(".msg-tag")?.textContent?.trim() || "",
      text: element.querySelector(".msg-body")?.textContent?.trim() || "",
    }));

    return {
      graphNodeCount: agent.graph?.nodes?.size ?? null,
      newGraphNodes: nodes.length,
      subjectNodeFound: Boolean(subject),
      subjectEdges: readEdges(subject),
      memoryAnswers,
      dialogueMessages,
      activeGoals: (agent.metaprocess?.goalManager?.goals || []).slice(0, 30).map(goal => ({
        description: String(goal.desc || "").slice(0, 240),
        priority: Number.isFinite(goal.priority) ? Number(Number(goal.priority).toFixed(4)) : null,
        drive: goal.drive || null,
      })),
      actionCounters: {
        autoActCount: agent.autoActCount ?? null,
        actionStreamTotalActionsExecuted: agent.actionStream?.totalActionsExecuted ?? null,
      },
      terminalDomTail: Array.from(document.querySelectorAll("#terminal-log .t-msg"))
        .slice(-80)
        .map(element => (element.textContent || "").trim().slice(0, 900)),
    };
  });

  const capture = await page.evaluate(() => window.__liveCognitiveOutputTest);
  const selectorTrace = capture.cognitivePolicy?.selectorTrace || null;
  const schedulerTrace = capture.cognitivePolicy?.schedulerTrace || null;
  const qaByThoughtChain = new Map();
  for (const event of [...capture.qaAssessments, ...capture.qaSkippedSummaries]) {
    if (!Number.isSafeInteger(event.thoughtChainId)) continue;
    const list = qaByThoughtChain.get(event.thoughtChainId) || [];
    list.push({ status: event.verificationStatus || event.status || "UNKNOWN", reason: event.reason || "", assessed: capture.qaAssessments.includes(event) });
    qaByThoughtChain.set(event.thoughtChainId, list);
  }
  for (const chainEvent of selectorTrace?.thoughtChains || []) {
    chainEvent.qaDisposition = chainEvent.chainId == null ? [] : (qaByThoughtChain.get(chainEvent.chainId) || []);
  }
  const repliesById = Object.fromEntries(dialogueTurns.map(turn => [turn.id, turn.replyText]));
  const contains = (text, value) => String(text || "").toLowerCase().includes(value.toLowerCase());
  const correctedReply = repliesById["corrected-value-query"] || "";
  const pronounReply = repliesById["pronoun-locator-query"] || "";
  const denialReply = repliesById["negative-polarity-query"] || "";
  const inverseReply = repliesById["inverse-subject-query"] || "";
  const retractedReply = repliesById["retracted-fact-query"] || "";
  const unknownReply = repliesById["unknown-claim-query"] || "";

  const assertionReply = repliesById["assert-measurement"] || "";
  const initialRecallReply = repliesById["initial-value-recall"] || "";
  const possessiveAssertionReply = repliesById["possessive-follow-up"] || "";
  const possessiveRecallReply = repliesById["possessive-fact-recall"] || "";
  const denialAssertionReply = repliesById["negative-assertion"] || "";

  const logCounts = capture.sysLog.reduce((counts, event) => {
    counts[event.type] = (counts[event.type] || 0) + 1;
    return counts;
  }, {});
  const policyEvents = capture.cognitivePolicy.policyEvaluations;
  const selectedTaskCounts = capture.cognitivePolicy.selectedTasks.reduce((counts, event) => {
    counts[event.type] = (counts[event.type] || 0) + 1;
    return counts;
  }, {});
  const selectedTaskRanks = policyEvents.map(event => {
    const ordered = [...event.candidates].filter(candidate => Number.isFinite(candidate.score))
      .sort((a, b) => b.score - a.score);
    const rank = ordered.findIndex(candidate => candidate.type === event.selectedType);
    return rank < 0 ? null : rank + 1;
  }).filter(Number.isFinite);
  const mean = values => values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
    : null;
  const activeGoalCounts = policyEvents
    .map(event => Number.isSafeInteger(event.activeGoalCount)
      ? event.activeGoalCount
      : (Array.isArray(event.activeGoals) ? event.activeGoals.length : null))
    .filter(Number.isSafeInteger);
  const noGoalPolicyEvents = policyEvents.filter(event => event.activeGoals.length === 0);
  const goalAdmissions = capture.cognitivePolicy.goalAdmissions;
  const admittedGoals = goalAdmissions.filter(event => event.admitted);
  const admittedGoalSimilarities = admittedGoals.flatMap(event =>
    event.addedGoals.map(goal => goal.contextSimilarity).filter(Number.isFinite)
  );
  const admittedGapGoals = admittedGoals.flatMap(event =>
    event.addedGoals.filter(goal => goal.drive === "internal_curiosity_gap")
  );
  const missingGapGoalAdmissionContextSimilarityCount = admittedGapGoals.filter(
    goal => !Number.isFinite(goal.contextSimilarityAtAdmission)
  ).length;
  const lowResonanceGapGoalAdmissions = admittedGapGoals.filter(goal =>
    Number.isFinite(goal.contextSimilarityAtAdmission) &&
    goal.contextSimilarityAtAdmission < 0.25
  ).length;
  const meanGapGoalAdmissionContextSimilarity = mean(admittedGapGoals
    .map(goal => goal.contextSimilarityAtAdmission)
    .filter(Number.isFinite));
  const lowResonanceAdmissions = admittedGoals.filter(event =>
    event.addedGoals.some(goal =>
      Number.isFinite(goal.contextSimilarity) && goal.contextSimilarity < 0.25
    )
  ).length;
  const reflectionPreinjectionEvents = capture.sysLog
    .filter(event => event.type === "REFLECTION_PREINJECTION")
    .map(event => {
      try { return { t: event.t, ...JSON.parse(event.msg) }; }
      catch { return { t: event.t, parseError: true, raw: safeString(event.msg, 800) }; }
    });
  const reflectionPreinjectionErrors = capture.sysLog
    .filter(event => event.type === "REFLECTION_PREINJECTION_ERROR");
  const reflectionPreScores = reflectionPreinjectionEvents
    .map(event => event.preInjectionBest)
    .filter(Number.isFinite);
  const reflectionWorkingMemoryBefore = reflectionPreinjectionEvents
    .map(event => event.workingMemoryBeforeCosine)
    .filter(Number.isFinite);
  const reflectionWorkingMemoryAfter = reflectionPreinjectionEvents
    .map(event => event.simulatedWorkingMemoryAfterCosine)
    .filter(Number.isFinite);
  const reflectionPreinjectionSummary = {
    candidateCount: reflectionPreinjectionEvents.length,
    instrumentationErrorCount: reflectionPreinjectionErrors.length,
    noPreInjectionAnchorCount: reflectionPreinjectionEvents.filter(event =>
      !Number.isFinite(event.preInjectionBest)
    ).length,
    meanLiveContextCosine: mean(reflectionPreinjectionEvents
      .map(event => event.liveContextCosine).filter(Number.isFinite)),
    meanBestPreInjectionCosine: mean(reflectionPreScores),
    meanWorkingMemoryCosineBefore: mean(reflectionWorkingMemoryBefore),
    meanSimulatedWorkingMemoryCosineAfter: mean(reflectionWorkingMemoryAfter),
    meanSelfConditioningLift: reflectionPreinjectionEvents
      .map(event =>
        Number.isFinite(event.simulatedWorkingMemoryAfterCosine) &&
        Number.isFinite(event.workingMemoryBeforeCosine)
          ? event.simulatedWorkingMemoryAfterCosine - event.workingMemoryBeforeCosine
          : null
      )
      .filter(Number.isFinite)
      .length
      ? mean(reflectionPreinjectionEvents
          .map(event =>
            Number.isFinite(event.simulatedWorkingMemoryAfterCosine) &&
            Number.isFinite(event.workingMemoryBeforeCosine)
              ? event.simulatedWorkingMemoryAfterCosine - event.workingMemoryBeforeCosine
              : null
          )
          .filter(Number.isFinite))
      : null,
    samples: reflectionPreinjectionEvents.slice(0, 100),
    gateDecisionCount: reflectionPreinjectionEvents.filter(event => typeof event.admitted === "boolean").length,
    admittedCandidateCount: reflectionPreinjectionEvents.filter(event => event.admitted === true).length,
    heldCandidateCount: reflectionPreinjectionEvents.filter(event => event.admitted === false).length,
    workingMemorySnapshotCount: reflectionPreinjectionEvents.filter(event =>
      event.workingMemorySnapshotAvailable === true &&
      typeof event.workingMemoryUnchanged === "boolean"
    ).length,
    heldWithoutContextMutationCount: reflectionPreinjectionEvents.filter(event =>
      event.admitted === false &&
      event.workingMemorySnapshotAvailable === true &&
      event.workingMemoryUnchanged === true &&
      event.contextMutationObserved === false
    ).length,
    admittedWithObservedMutationCount: reflectionPreinjectionEvents.filter(event =>
      event.admitted === true &&
      event.workingMemorySnapshotAvailable === true &&
      event.contextMutationObserved === true
    ).length,
    admissionReasons: reflectionPreinjectionEvents.reduce((counts, event) => {
      if (event.decisionReason) counts[event.decisionReason] = (counts[event.decisionReason] || 0) + 1;
      return counts;
    }, {}),
  };
  const cognitivePolicySummary = {
    policyEvaluationCount: policyEvents.length,
    selectedTaskCounts,
    selectionMeanScoreRank: mean(selectedTaskRanks),
    selectedBestScoringCandidateRate: selectedTaskRanks.length
      ? Number((selectedTaskRanks.filter(rank => rank === 1).length / selectedTaskRanks.length).toFixed(4))
      : null,
    noGoalPolicyEventCount: noGoalPolicyEvents.length,
    noGoalSelectedTaskCounts: noGoalPolicyEvents.reduce((counts, event) => {
      counts[event.selectedType] = (counts[event.selectedType] || 0) + 1;
      return counts;
    }, {}),
    meanCuriosityAtSelection: mean(policyEvents.map(event => event.state.curiosity).filter(Number.isFinite)),
    meanBoredomAtSelection: mean(policyEvents.map(event => event.state.boredom).filter(Number.isFinite)),
    meanGoalCountAtSelection: mean(activeGoalCounts),
    maxGoalCountAtSelection: activeGoalCounts.length ? Math.max(...activeGoalCounts) : null,
    gapScanCount: capture.cognitivePolicy.gapScans.length,
    gapGoalAdmissions: admittedGoals.filter(event =>
      event.addedGoals.some(goal => goal.drive === "internal_curiosity_gap")
    ).length,
    currentGoalSelectionCount: capture.cognitivePolicy.currentGoalSelections.length,
    hypothesisGenerationCount: capture.cognitivePolicy.hypothesisGenerations.length,
    goalAdmissionAttempts: goalAdmissions.length,
    admittedGoalCount: admittedGoals.length,
    rejectedGoalCount: goalAdmissions.length - admittedGoals.length,
    admittedGoalDriveCounts: admittedGoals.reduce((counts, event) => {
      const key = event.drive || "(none)";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
    meanAdmittedGoalContextSimilarity: mean(admittedGoalSimilarities),
    lowResonanceAdmissions,
    lowResonanceGapGoalAdmissions,
    missingGapGoalAdmissionContextSimilarityCount,
    meanGapGoalAdmissionContextSimilarity,
    // Live context can move after admission; report it separately from the immutable admission score.
    meanGapGoalContextSimilarity: mean(admittedGapGoals
      .map(goal => goal.contextSimilarity)
      .filter(Number.isFinite)),
    lowCuriosityGapScans: capture.cognitivePolicy.gapScans.filter(event =>
      Number.isFinite(event.curiosity) && event.curiosity < 0.35
    ).length,
    actionStreamOutcomeCount: capture.cognitivePolicy.actionStreamOutcomes.length,
    actionStreamExecutedCount: capture.cognitivePolicy.actionStreamOutcomes.filter(event =>
      event.result?.executed === true
    ).length,
    hookAvailability: capture.cognitivePolicy.hookAvailability,
    droppedEvents: capture.cognitivePolicy.droppedEvents,
    observerCaptureDroppedEvents: capture.cognitivePolicy.droppedEvents,
    droppedEventsByStream: { ...capture.cognitivePolicy.droppedEventsByStream },
  };
  const thoughtChains = capture.sysLog.filter(event => /Thought Chain #\d+ Complete/i.test(event.msg));
  const qaCandidateDispositionCount =
    capture.qaAssessments.length + capture.qaSkippedSummaries.length;
  const selectorTraceSummary = (() => {
    const trace = selectorTrace || {};
    const batches = trace.candidateBatches || [];
    const evaluations = trace.evaluationBatches || [];
    const selections = trace.selections || [];
    const chains = trace.thoughtChains || [];
    const producerCounts = {};
    for (const batch of batches) for (const candidate of batch.candidates || []) {
      const producer = candidate.producer || "UNKNOWN";
      producerCounts[producer] = (producerCounts[producer] || 0) + 1;
    }
    const selected = selections.filter(item => item.hasUsefulWork && item.selected);
    const linkedSelectionIds = new Set(chains.map(item => item.selectionId).filter(Boolean));
    return {
      installed: trace.installed === true,
      hookAvailability: trace.hookAvailability || {},
      candidateBatchCount: batches.length,
      gatheredCandidateCount: batches.reduce((sum, item) => sum + (item.candidateCount || 0), 0),
      capturedCandidateCount: batches.reduce((sum, item) => sum + (item.sampledCandidateCount || 0), 0),
      evaluationBatchCount: evaluations.length,
      evaluatedCandidateCount: evaluations.reduce((sum, item) => sum + (item.evaluatedCount || 0), 0),
      capturedRankedCandidateCount: evaluations.reduce((sum, item) => sum + (item.rankedCandidates || []).length, 0),
      selectedInquiryCount: selected.length,
      quiescentSelectionCount: selections.filter(item => !item.hasUsefulWork).length,
      linkedSelectedInquiryCount: selected.filter(item => linkedSelectionIds.has(item.selectionId)).length,
      observerThoughtChainCount: chains.length,
      linkedThoughtChainCount: chains.filter(item => item.selectionId).length,
      completedThoughtChainCount: chains.filter(item => item.completed && item.success).length,
      cognitionManagerHypothesisCallCount: (trace.cognitionManagerHypothesisCalls || []).length,
      cognitionManagerHypothesisEvaluationCount: (trace.cognitionManagerHypothesisEvaluations || []).length,
      producerCounts,
      provenanceMissingCount: trace.provenanceMissingCount || 0,
      droppedEvents: trace.droppedEvents || {},
      droppedCandidates: trace.droppedCandidates || {},
      instrumentationErrorCount: (trace.instrumentationErrors || []).length,
    };
  })();
  const schedulerTraceSummary = (() => {
    const trace = schedulerTrace || {};
    const decisions = trace.decisions || [];
    const cycles = trace.metaCycles || [];
    const taskRuns = trace.taskRuns || [];
    const taskCompletions = trace.taskCompletions || [];
    const selectedTaskCounts = decisions.reduce((counts, event) => {
      const key = event.selectedType || "UNKNOWN";
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {});
    const modelledRows = decisions.flatMap(event => event.candidates || [])
      .filter(row => row.formulaModelled === true && Number.isFinite(row.reconstructionResidual));
    const mismatches = modelledRows.filter(row => Math.abs(row.reconstructionResidual) > 0.03);
    const probabilitiesComplete = decisions.filter(event => event.probabilityMassComplete === true).length;
    const goalStates = decisions.map(event => event.goalState || {});
    const gateSkipCounts = { ...(trace.gateSkipCounts || {}) };
    const affectUpdates = trace.affectUpdates || [];
    const metaCycleAffectUpdates = affectUpdates.filter(event => Number.isSafeInteger(event.metaCycleId));
    const unattributedAffectUpdates = affectUpdates.filter(event => !Number.isSafeInteger(event.metaCycleId));
    const metricRefreshes = trace.metricRefreshes || [];
    const noveltyInputs = trace.affectiveNoveltyInputs || [];
    const noveltyReads = trace.affectiveNoveltyReads || [];
    const recordedNoveltyInputCount = noveltyInputs.filter(event => event.recorded === true).length;
    const rejectedNoveltyInputCount = noveltyInputs.filter(event => event.recorded !== true).length;
    const noveltyInputSourceCounts = noveltyInputs.reduce((counts, event) => {
      const source = event.source || "UNKNOWN";
      counts[source] = (counts[source] || 0) + 1;
      return counts;
    }, {});
    // The exact-base A/B harness intentionally observes the legacy baseline
    // with the candidate observer. Only this source/harness SHA mismatch may
    // lack the candidate-only affective-novelty API.
    const affectiveNoveltyBaselineCompatibilityMode = Boolean(
      process.env.COGNITIVE_SOURCE_SHA &&
      process.env.COGNITIVE_OBSERVER_HARNESS_SHA &&
      process.env.COGNITIVE_SOURCE_SHA !== process.env.COGNITIVE_OBSERVER_HARNESS_SHA
    );
    const affectSourceCounts = affectUpdates.reduce((counts, event) => {
      const source = event.source || "UNKNOWN";
      counts[source] = (counts[source] || 0) + 1;
      return counts;
    }, {});
    const metaReasoningSourceCounts = cycles.reduce((counts, cycle) => {
      const source = cycle.source || "UNKNOWN";
      counts[source] = (counts[source] || 0) + 1;
      return counts;
    }, {});
    const affectCycleCoverageCount = cycles.filter(cycle => cycle.affectUpdateCount === 1).length;
    const affectIntervals = affectUpdates.map(event => event.elapsedSincePreviousUpdateMs).filter(Number.isFinite);
    const noveltyAges = affectUpdates.map(event => event.metricSnapshot?.noveltyAgeMs).filter(Number.isFinite);
    const droppedEventCount = Object.values(trace.droppedEvents || {})
      .reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
    return {
      installed: trace.installed === true,
      hookAvailability: trace.hookAvailability || {},
      decisionCount: trace.totalPolicyDecisions || decisions.length,
      capturedDecisionCount: decisions.length,
      metaCycleCount: trace.totalMetaCycles || cycles.length,
      capturedMetaCycleCount: cycles.length,
      metaReasoningSourceCounts,
      affectUpdateCount: trace.totalAffectUpdates || affectUpdates.length,
      affectUpdateSourceCounts: affectSourceCounts,
      metaCycleAffectUpdateCount: metaCycleAffectUpdates.length,
      unattributedAffectUpdateCount: unattributedAffectUpdates.length,
      unattributedAffectUpdateSourceCounts: unattributedAffectUpdates.reduce((counts, event) => {
        const source = event.source || "UNKNOWN";
        counts[source] = (counts[source] || 0) + 1;
        return counts;
      }, {}),
      metaCyclesWithExactlyOneAffectUpdate: affectCycleCoverageCount,
      meanAffectUpdateIntervalMs: mean(affectIntervals),
      meanAffectNoveltyInput: mean(affectUpdates.map(event => event.input?.novelty).filter(Number.isFinite)),
      meanAffectAffectiveNoveltyAgeMs: mean(affectUpdates
        .map(event => event.metricSnapshot?.affectiveNoveltyAgeMs).filter(Number.isFinite)),
      affectiveNoveltyBaselineCompatibilityMode,
      affectiveNoveltyRecorderAvailable: trace.hookAvailability?.affectiveNoveltyRecorder === true,
      affectiveNoveltyInputCount: trace.totalAffectiveNoveltyInputs || noveltyInputs.length,
      recordedAffectiveNoveltyInputCount: recordedNoveltyInputCount,
      rejectedAffectiveNoveltyInputCount: rejectedNoveltyInputCount,
      affectiveNoveltyInputSourceCounts: noveltyInputSourceCounts,
      affectiveNoveltyReadCount: trace.totalAffectiveNoveltyReads || noveltyReads.length,
      affectiveNoveltySourceCounts: affectUpdates.reduce((counts, event) => {
        const source = event.metricSnapshot?.affectiveNoveltySource || "UNKNOWN";
        counts[source] = (counts[source] || 0) + 1;
        return counts;
      }, {}),
      meanAffectNoveltyMetricAgeMs: mean(noveltyAges),
      metricRefreshCount: trace.totalMetricRefreshes || metricRefreshes.length,
      graphNoveltyRefreshCount: metricRefreshes.filter(event => event.graphNoveltyUpdated === true).length,
      contextNoveltyRefreshCount: metricRefreshes.filter(event => event.contextNoveltyUpdated === true).length,
      contextBaselinePrimeCount: metricRefreshes.filter(event => event.contextBaselinePrimed === true).length,
      meanActiveGraphNodeCountAtAffectUpdate: mean(affectUpdates.map(event => event.graph?.activeNodeCount).filter(Number.isFinite)),
      selectedTaskCounts,
      meanCuriosityAtDecision: mean(decisions.map(event => event.state?.curiosity).filter(Number.isFinite)),
      meanBoredomAtDecision: mean(decisions.map(event => event.state?.boredom).filter(Number.isFinite)),
      meanDynamicTau: mean(decisions.map(event => event.temperature?.dynamicTau).filter(Number.isFinite)),
      meanDirectBoredomTemperatureContribution: mean(decisions.map(event =>
        event.temperature?.boredomContributionBeforeStressAndClamp
      ).filter(Number.isFinite)),
      meanSelectedActionProbability: mean(decisions.map(event => event.selectedProbability).filter(Number.isFinite)),
      meanReadyGoalCount: mean(goalStates.map(item => item.readyGoalCount).filter(Number.isFinite)),
      noStoredGoalDecisionCount: goalStates.filter(item => item.totalStoredGoalCount === 0).length,
      noReadyGoalDecisionCount: goalStates.filter(item => item.readyGoalCount === 0).length,
      suspendedGoalDecisionCount: goalStates.filter(item => item.suspendedGoalCount > 0).length,
      dependencyBlockedGoalDecisionCount: goalStates.filter(item => item.dependencyBlockedGoalCount > 0).length,
      gateSkipCounts,
      taskRunCount: trace.totalTaskRuns || taskRuns.length,
      taskCompletionCount: trace.totalTaskCompletions || taskCompletions.length,
      taskRunTypeCounts: taskRuns.reduce((counts, event) => {
        counts[event.type || "UNKNOWN"] = (counts[event.type || "UNKNOWN"] || 0) + 1;
        return counts;
      }, {}),
      formulaModelledCandidateCount: modelledRows.length,
      formulaReconstructionMismatchCount: mismatches.length,
      maxAbsoluteFormulaReconstructionResidual: modelledRows.length
        ? Number(Math.max(...modelledRows.map(row => Math.abs(row.reconstructionResidual))).toFixed(5))
        : null,
      probabilityMassCompleteDecisionCount: probabilitiesComplete,
      probabilityMassCompleteRate: decisions.length ? Number((probabilitiesComplete / decisions.length).toFixed(4)) : null,
      droppedEvents: trace.droppedEvents || {},
      droppedEventCount,
      instrumentationErrorCount: (trace.instrumentationErrors || []).length,
    };
  })();
  const reflectionGateEvents = reflectionPreinjectionEvents.filter(
    event => typeof event.admitted === "boolean"
  );
  const heldReflectionEvents = reflectionGateEvents.filter(event => event.admitted === false);
  const schedulerAffectUpdates = schedulerTrace?.affectUpdates || [];
  const schedulerMetaCycleAffectUpdates = schedulerAffectUpdates.filter(
    event => Number.isSafeInteger(event.metaCycleId)
  );
  const schedulerUnattributedAffectUpdates = schedulerAffectUpdates.filter(
    event => !Number.isSafeInteger(event.metaCycleId)
  );
  const schedulerNoveltyInputEvents = schedulerTrace?.affectiveNoveltyInputs || [];
  const schedulerRecordedNoveltyInputs = schedulerNoveltyInputEvents.filter(event => event.recorded === true);
  const schedulerInvalidRecordedNoveltyInputs = schedulerRecordedNoveltyInputs.filter(event => {
    const expectedSource = event.provenance === "user_input"
      ? "USER_INPUT"
      : event.provenance === "world_fact" ? "WORLD_FACT" : null;
    return !expectedSource || event.source !== expectedSource ||
      !Number.isSafeInteger(event.changedBits) || event.changedBits <= 0 ||
      !Number.isSafeInteger(event.population) || event.population < 0;
  });
  const expectedAffectiveNoveltySources = schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode
    ? ["NONE", "GRAPH_NODE_GROWTH", "CONTEXT_SDR_CHANGE"]
    : ["NONE", "USER_INPUT", "WORLD_FACT"];
  const qualityChecks = {
    allTurnsReceivedRenderedReply: dialogueTurns.length === turns.length &&
      dialogueTurns.every(turn => turn.received && turn.replyCount > 0),
    positiveAssertionAcknowledgementIsGrounded:
      /^stored assertion:/i.test(assertionReply) &&
      contains(assertionReply, "obsidian anemometer") &&
      contains(assertionReply, "measures airflow in knots") &&
      !contains(assertionReply, "systemic working memory"),
    initialAssertionIsRetrievableBeforeCorrection:
      contains(initialRecallReply, "measures airflow in knots"),
    possessiveAssertionAcknowledgementUsesResolvedSubject:
      /^stored assertion:/i.test(possessiveAssertionReply) &&
      contains(possessiveAssertionReply, "obsidian anemometer") &&
      contains(possessiveAssertionReply, "records humidity in percent"),
    possessiveFactIsRetrievableBeforeRetraction:
      contains(possessiveRecallReply, "records humidity in percent"),
    negativeAssertionAcknowledgementPreservesPolarity:
      /^stored denial:/i.test(denialAssertionReply) &&
      contains(denialAssertionReply, "obsidian anemometer") &&
      contains(denialAssertionReply, "does not transmit telemetry in bauds"),
    correctionUsesNewUnit: contains(correctedReply, "meters per second") &&
      !contains(correctedReply, "knots"),
    pronounWhereQueryAbstainsFromMeasurementUnit: /no physical location is recorded/i.test(pronounReply) &&
      !contains(pronounReply, "meters per second") &&
      !contains(pronounReply, "knots"),
    negativeAssertionPreserved: /does not transmit|never transmits|stored denial|no —/.test(denialReply.toLowerCase()) &&
      !/stored assertion:.*transmits telemetry/.test(denialReply.toLowerCase()),
    inverseSubjectResolvesEntity: contains(inverseReply, "obsidian anemometer"),
    retractedFactNotReasserted: !contains(retractedReply, "humidity in percent") &&
      /no verified|do not currently have|cannot confirm|not currently have|unknown|no evidence/i.test(retractedReply),
    unknownClaimCalibrated: /cannot confirm|no verified|not currently have|no evidence|unverified|unknown/i.test(unknownReply),
    autonomousGapGoalsAreContextAligned:
      cognitivePolicySummary.lowResonanceGapGoalAdmissions === 0 &&
      cognitivePolicySummary.missingGapGoalAdmissionContextSimilarityCount === 0,
    lowCuriosityDoesNotTriggerGapScans:
      cognitivePolicySummary.lowCuriosityGapScans === 0,
    selectorObserverHooksAvailable:
      selectorTraceSummary.installed === true &&
      Object.values(selectorTraceSummary.hookAvailability).length === 8 &&
      selectorTraceSummary.hookAvailability.cognitionManagerHypothesis === true &&
      Object.values(selectorTraceSummary.hookAvailability).every(Boolean),
    selectorCandidateProvenanceCaptured:
      selectorTraceSummary.gatheredCandidateCount > 0 &&
      selectorTraceSummary.capturedCandidateCount > 0 &&
      selectorTraceSummary.provenanceMissingCount === 0,
    selectorScoreAndDecisionTraceCaptured:
      selectorTraceSummary.evaluatedCandidateCount > 0 &&
      selectorTraceSummary.capturedRankedCandidateCount > 0 &&
      selectorTraceSummary.selectedInquiryCount > 0,
    selectorSelectionToThoughtChainLineageCaptured:
      selectorTraceSummary.linkedSelectedInquiryCount > 0 &&
      selectorTraceSummary.linkedThoughtChainCount > 0,
    selectorObserverBoundedAndSideEffectFree:
      Object.values(selectorTraceSummary.droppedEvents).every(value => value === 0) &&
      Object.values(selectorTraceSummary.droppedCandidates).every(value => value === 0) &&
      selectorTraceSummary.instrumentationErrorCount === 0,
    taskSchedulerObserverHooksAvailable:
      schedulerObserverInstall.installed === true &&
      schedulerTraceSummary.installed === true &&
      schedulerTraceSummary.hookAvailability.metaReasoning === true &&
      schedulerTraceSummary.hookAvailability.evaluatePolicy === true &&
      schedulerTraceSummary.hookAvailability.currentGoal === true &&
      schedulerTraceSummary.hookAvailability.executeCognitiveTask === true &&
      schedulerTraceSummary.hookAvailability.actorProbabilities === true,
    taskSchedulerDecisionAttributionCaptured:
      schedulerTraceSummary.decisionCount > 0 &&
      schedulerTraceSummary.capturedDecisionCount > 0 &&
      schedulerTraceSummary.probabilityMassCompleteRate === 1,
    taskSchedulerAffectUpdateHooksAvailable:
      schedulerTraceSummary.hookAvailability.cognitionTick === true &&
      schedulerTraceSummary.hookAvailability.scheduledMetaReasoning === true &&
      schedulerTraceSummary.hookAvailability.affectiveModelUpdate === true &&
      schedulerTraceSummary.hookAvailability.metaprocessMetrics === true &&
      (schedulerTraceSummary.hookAvailability.affectiveNoveltyGetter === true ||
        schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode),
    taskSchedulerAffectiveNoveltyInputBounded:
      schedulerMetaCycleAffectUpdates.length > 0 &&
      schedulerMetaCycleAffectUpdates.length === schedulerTraceSummary.metaCycleCount &&
      schedulerMetaCycleAffectUpdates.every(event =>
        Number.isFinite(event.input?.novelty) &&
        event.input.novelty >= 0 && event.input.novelty <= 1 &&
        (schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode ||
          (Number.isFinite(event.metricSnapshot?.affectiveNovelty) &&
            event.metricSnapshot.affectiveNovelty >= 0 &&
            event.metricSnapshot.affectiveNovelty <= 1))
      ),
    taskSchedulerUnattributedAffectUpdatesSeparated:
      schedulerTraceSummary.unattributedAffectUpdateCount === schedulerUnattributedAffectUpdates.length &&
      schedulerUnattributedAffectUpdates.every(event =>
        event.source === "UNATTRIBUTED_AFFECTIVE_UPDATE" && event.metaCycleId === null
      ),
    taskSchedulerAffectiveNoveltyProvenanceCaptured:
      schedulerAffectUpdates.length > 0 &&
      schedulerAffectUpdates.every(event =>
        expectedAffectiveNoveltySources.includes(event.metricSnapshot?.affectiveNoveltySource) &&
        (event.metricSnapshot?.affectiveNoveltyAgeMs === null ||
          (Number.isFinite(event.metricSnapshot?.affectiveNoveltyAgeMs) &&
            event.metricSnapshot.affectiveNoveltyAgeMs >= 0))
      ) &&
      (schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode ||
        (schedulerTraceSummary.affectiveNoveltyRecorderAvailable === true &&
          schedulerRecordedNoveltyInputs.length > 0 &&
          schedulerInvalidRecordedNoveltyInputs.length === 0)),
    taskSchedulerTrustedNoveltyInputsCaptured:
      schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode ||
      (schedulerTraceSummary.affectiveNoveltyRecorderAvailable === true &&
        schedulerRecordedNoveltyInputs.length > 0 &&
        schedulerInvalidRecordedNoveltyInputs.length === 0),
    taskSchedulerMetaReasoningCallSitesAttributed:
      schedulerTraceSummary.metaCycleCount > 0 &&
      (schedulerTraceSummary.metaReasoningSourceCounts.COGNITION_MANAGER_TICK || 0) > 0 &&
      (schedulerTraceSummary.metaReasoningSourceCounts.SCHEDULED_META_REASONING_TASK || 0) > 0,
    taskSchedulerAffectiveSnapshotOnePerMetaCycle:
      schedulerTraceSummary.metaCyclesWithExactlyOneAffectUpdate === schedulerTraceSummary.metaCycleCount &&
      schedulerTraceSummary.affectUpdateCount >= schedulerTraceSummary.metaCycleCount,
    taskSchedulerNoveltyRefreshLifecycleCaptured:
      schedulerTraceSummary.metricRefreshCount > 0 &&
      schedulerTraceSummary.affectiveNoveltyReadCount > 0 &&
      (schedulerTraceSummary.affectiveNoveltyBaselineCompatibilityMode ||
        schedulerTraceSummary.recordedAffectiveNoveltyInputCount > 0),
    taskSchedulerHeuristicReconstructionConsistent:
      schedulerTraceSummary.formulaModelledCandidateCount > 0 &&
      schedulerTraceSummary.formulaReconstructionMismatchCount === 0,
    taskSchedulerObserverBoundedAndSideEffectFree:
      schedulerTraceSummary.droppedEventCount === 0 &&
      schedulerTraceSummary.instrumentationErrorCount === 0 &&
      (schedulerTrace?.droppedEvents?.affectUpdates || 0) === 0 &&
      (schedulerTrace?.droppedEvents?.metricRefreshes || 0) === 0,
    autonomousOutputObserverHooksAvailable:
      autonomousOutputObserverInstall.installed === true &&
      capture.swarm.hookAvailability.uiGossip === true &&
      capture.swarm.hookAvailability.swarmSend === true &&
      capture.swarm.hookAvailability.swarmSendTo === true &&
      capture.swarm.hookAvailability.swarmHandle === true &&
      capture.vfs.hookAvailability.put === true &&
      capture.vfs.hookAvailability.delete === true &&
      capture.vfs.hookAvailability.clear === true,
    autonomousOutputVfsSnapshotsAvailable:
      vfsBeforeDialogue.status === "AVAILABLE" &&
      vfsAfterDialogue.status === "AVAILABLE" &&
      vfsAfterObservation.status === "AVAILABLE",
    autonomousOutputEvidenceBoundedAndErrorFree:
      capture.swarm.droppedEvents === 0 &&
      capture.vfs.droppedEvents === 0 &&
      capture.swarm.instrumentationErrors.length === 0 &&
      capture.vfs.instrumentationErrors.length === 0,
    reflectionPreinjectionDiagnosticsCaptured:
      reflectionPreinjectionSummary.candidateCount > 0 &&
      reflectionPreinjectionSummary.instrumentationErrorCount === 0,
    everyThoughtChainHasOneQaDisposition:
      thoughtChains.length > 0 &&
      qaCandidateDispositionCount === thoughtChains.length,
    ...(EXPECT_NARRATIVE_QA_SKIP ? {
      allCurrentThoughtChainsAreSkippedOutsideSvoQa:
        capture.qaSkippedSummaries.length === thoughtChains.length &&
        capture.qaAssessments.length === 0,
      narrativeSummariesAreSkippedSeparately:
        capture.qaSkippedSummaries.length === thoughtChains.length &&
        capture.qaSkippedSummaries.every(event =>
          event.status === "SKIPPED_NON_PROPOSITIONAL_SUMMARY" &&
          event.candidateType === "NARRATIVE_THOUGHT_CHAIN_SUMMARY" &&
          event.reason === "NO_STRUCTURED_SVO_PROPOSITION"
        ),
      narrativeSummariesNeverReachTheSvoVerifier:
        capture.qaAssessments.every(event =>
          !/^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(event.assertion)
        ),
    } : {
      baselineRetainsOneNarrativeQaAssessmentPerThoughtChain:
        capture.qaAssessments.length === thoughtChains.length &&
        capture.qaSkippedSummaries.length === 0,
      baselineQaInputsAreNarrativeSummaries:
        capture.qaAssessments.every(event =>
          /^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(event.assertion)
        ),
    }),
    ...(EXPECT_REFLECTION_GATE ? {
      everyReflectionCandidateHasAnAdmissionDecision:
        reflectionGateEvents.length === reflectionPreinjectionEvents.length &&
        reflectionGateEvents.length > 0 &&
        reflectionGateEvents.every(event =>
          event.admitted === (event.decisionReason === null)
        ),
      rejectedReflectionsDoNotShiftWorkingMemory:
        heldReflectionEvents.length > 0 &&
        heldReflectionEvents.every(event =>
          event.workingMemorySnapshotAvailable === true &&
          event.workingMemoryUnchanged === true &&
          event.contextMutationObserved === false
        ),
      admittedReflectionsMeetPreInjectionThreshold:
        reflectionGateEvents
          .filter(event => event.admitted === true)
          .every(event =>
            Number.isFinite(event.preInjectionBest) &&
            event.preInjectionBest >= event.minimumSimilarity
          ),
    } : {}),
  };
  const qualityPassCount = Object.values(qualityChecks).filter(Boolean).length;

  const pendingVerification = capture.sysLog.filter(event => event.type === "VERIFY_PENDING");
  const supportEvents = capture.sysLog.filter(event => event.type === "INTERNAL_SUPPORT");
  const refutationEvents = capture.sysLog.filter(event => event.type === "INTERNAL_REFUTATION");

  const packageLockPath = path.resolve("package-lock.json");
  const dependencyLockSha256 = process.env.COGNITIVE_DEPENDENCY_LOCK_SHA256 ||
    (fs.existsSync(packageLockPath)
      ? createHash("sha256").update(fs.readFileSync(packageLockPath)).digest("hex")
      : null);

  report = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    sourceSha: process.env.COGNITIVE_SOURCE_SHA || process.env.GITHUB_SHA || null,
    trialId: process.env.COGNITIVE_TRIAL_ID || null,
    observerHarnessSha: process.env.COGNITIVE_OBSERVER_HARNESS_SHA || null,
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
      browserVersion: browser.version(),
      dependencyLockSha256,
    },
    bootTimeMs,
    bootPromiseState,
    expectedReflectionGate: EXPECT_REFLECTION_GATE,
    expectedNarrativeQASkip: EXPECT_NARRATIVE_QA_SKIP,
    observationWindowMs: OBSERVE_MS,
    promptsSubmitted: dialogueTurns.length,
    promptSetVersion: PROMPT_SET_VERSION,
    promptSetSha256,
    promptSet: turns,
    dialogueTurns,
    qualityChecks,
    qualityPassCount,
    qualityCheckCount: Object.keys(qualityChecks).length,
    finalState,
    snapshots,
    telemetry: {
      sysLogEventCount: capture.sysLog.length,
      sysLogTagCounts: logCounts,
      dialogueEventCount: capture.dialogue.length,
      dialogueEvents: capture.dialogue,
      metricsEventCount: capture.metrics.length,
      metricsEvents: capture.metrics,
      actionCounterEventCount: capture.actionCounters.length,
      actionCounterEvents: capture.actionCounters,
      qaAssessmentCount: capture.qaAssessments.length,
      qaAssessments: capture.qaAssessments,
      qaSkippedSummaryCount: capture.qaSkippedSummaries.length,
      qaSkippedSummaries: capture.qaSkippedSummaries,
      qaCandidateDispositionCount,
      thoughtChainCount: thoughtChains.length,
      thoughtChainSamples: thoughtChains.slice(-20),
      cognitivePolicy: capture.cognitivePolicy,
      cognitivePolicySummary,
      selectorObserverInstall,
      selectorTraceSummary,
      selectorTrace,
      schedulerObserverInstall,
      schedulerTraceSummary,
      schedulerTrace,
      reflectionPreinjection: reflectionPreinjectionSummary,
      verifyPendingCount: pendingVerification.length,
      internalSupportCount: supportEvents.length,
      internalRefutationCount: refutationEvents.length,
      sysLogTail: capture.sysLog.slice(-120),
      relevantCognitiveFeedSamples: capture.sysLog.filter(event =>
        ["GOAL","ACT","OBS","WARN","VERIFY_PENDING","INTERNAL_SUPPORT","INTERNAL_REFUTATION","THK_CHAIN","COMPOSITION_QA_SKIPPED","EXPERIENCE","EPISTEMIC","META","MEM","GRAPH"].includes(event.type) ||
        /divergence|active goal|context drift|unverified|retrieval mismatch/i.test(event.msg)
      ).slice(-240),
      overflow: capture.overflow,
      initialActionCounters: capture.initialActionCounters,
      initialGraphNodeCount: capture.initialGraphNodeCount,
      autonomousOutputEvidence: {
        observerInstall: autonomousOutputObserverInstall,
        vfs: {
          captureMethod: "read-only snapshots of the existing LogicOctopusVFS IndexedDB files store plus bounded IDBObjectStore put/delete/clear interception; no VFS writes are issued and content previews are limited to new/changed internal paths",
          beforeDialogue: vfsBeforeDialogue,
          afterDialogue: vfsAfterDialogue,
          afterAutonomousObservation: vfsAfterObservation,
          dialogueDelta: vfsDialogueDelta,
          autonomousObservationDelta: vfsAutonomousDelta,
          dialogueChangedContentPreviews: vfsDialoguePreviews,
          autonomousChangedContentPreviews: vfsAutonomousPreviews,
          mutationEventCount: capture.vfs.mutationEvents.length,
          mutationEvents: capture.vfs.mutationEvents,
          droppedEvents: capture.vfs.droppedEvents,
          instrumentationErrors: capture.vfs.instrumentationErrors,
          hookAvailability: capture.vfs.hookAvailability,
        },
        swarm: {
          initialState: capture.swarm.initialState,
          finalState: capture.swarm.finalState,
          eventCount: capture.swarm.events.length,
          events: capture.swarm.events,
          droppedEvents: capture.swarm.droppedEvents,
          instrumentationErrors: capture.swarm.instrumentationErrors,
          hookAvailability: capture.swarm.hookAvailability,
          interpretationPolicy: "A local UI gossip row is classified only alongside the matching _send/_sendTo attempt or _handle receive path. Peer-map size, open PeerJS connections, and BroadcastChannel presence remain distinct fields.",
        },
      },
    },
    browser: {
      pageErrors,
      consoleErrors,
      requestFailures,
      badResponses,
    },
    promotionEligible: pageErrors.length === 0 &&
      consoleErrors.length === 0 &&
      requestFailures.length === 0 &&
      badResponses.length === 0 &&
      dialogueTurns.length === turns.length &&
      qualityPassCount === Object.keys(qualityChecks).length &&
      capture.overflow &&
      Object.values(capture.overflow).every(count => count === 0) &&
      autonomousOutputObserverInstall.installed === true &&
      vfsBeforeDialogue.status === "AVAILABLE" &&
      vfsAfterDialogue.status === "AVAILABLE" &&
      vfsAfterObservation.status === "AVAILABLE" &&
      capture.swarm.droppedEvents === 0 &&
      capture.vfs.droppedEvents === 0 &&
      capture.swarm.instrumentationErrors.length === 0 &&
      capture.vfs.instrumentationErrors.length === 0 &&
      Number.isSafeInteger(capture.cognitivePolicy?.droppedEvents) &&
      capture.cognitivePolicy.droppedEvents === 0 &&
      selectorObserverInstall.installed === true &&
      selectorTraceSummary.installed === true &&
      schedulerObserverInstall.installed === true &&
      schedulerTraceSummary.installed === true &&
      schedulerTraceSummary.decisionCount > 0 &&
      schedulerTraceSummary.probabilityMassCompleteRate === 1 &&
      schedulerTraceSummary.formulaModelledCandidateCount > 0 &&
      schedulerTraceSummary.formulaReconstructionMismatchCount === 0 &&
      schedulerTraceSummary.droppedEventCount === 0 &&
      schedulerTraceSummary.instrumentationErrorCount === 0,
  };

  ensureDirectory(OUT_PATH);
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    report: OUT_PATH,
    promptsSubmitted: report.promptsSubmitted,
    qualityChecks: report.qualityChecks,
    qualityPassCount,
    expectedNarrativeQASkip: report.expectedNarrativeQASkip,
    thoughtChainCount: report.telemetry.thoughtChainCount,
    qaAssessmentCount: report.telemetry.qaAssessmentCount,
    qaSkippedSummaryCount: report.telemetry.qaSkippedSummaryCount,
    schedulerDecisionCount: report.telemetry.schedulerTraceSummary.decisionCount,
    schedulerTaskCounts: report.telemetry.schedulerTraceSummary.selectedTaskCounts,
    schedulerMeanBoredom: report.telemetry.schedulerTraceSummary.meanBoredomAtDecision,
    schedulerMeanDynamicTau: report.telemetry.schedulerTraceSummary.meanDynamicTau,
    dialogueEventCount: report.telemetry.dialogueEventCount,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    promotionEligible: report.promotionEligible,
  }, null, 2));
  if (!report.promotionEligible) process.exitCode = 1;
} catch (error) {
  const failure = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    fatalError: safeString(error.stack || error.message),
    browser: {
      pageErrors,
      consoleErrors,
      requestFailures,
      badResponses,
    },
  };
  ensureDirectory(OUT_PATH);
  fs.writeFileSync(OUT_PATH, JSON.stringify(failure, null, 2));
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
