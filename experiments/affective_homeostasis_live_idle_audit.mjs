#!/usr/bin/env node
/**
 * Live production cognitive-feed audit.
 *
 * Observes the deployed app in a fresh Chromium context and records real SYS_LOG
 * events, graph growth and state trajectories. This audit is strictly read-only:
 * it never ingests probe text, adds goals, enqueues tools, or grounds synthetic
 * actions. Those behaviors are covered by isolated deterministic regressions.
 * No application source is imported from /src, so this tests the deployed bundle.
 *
 * Environment:
 *   PAGES_URL=https://dorson.github.io/Logic-Octopus/
 *   COGNITIVE_FEED_AUDIT_MS=60000
 *   COGNITIVE_FEED_AUDIT_OUT=artifacts/flywheel/production-cognitive-feed-audit.json
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { installLiveCognitiveSelectorObserver } from "./live_cognitive_selector_observer.mjs";
import { summarizeAffectiveIdleSelectorLineage } from "./affective_idle_selector_lineage.mjs";
import { installAgentCoherenceWriteObserver } from "./agent_coherence_write_observer.mjs";
import { installGoalCompletionDecisionObserver } from "./goal_completion_decision_observer.mjs";

const TARGET_URL = (process.env.PAGES_URL || "https://dorson.github.io/Logic-Octopus/").replace(/\/?$/, "/");
const AUDIT_MS = Math.max(10_000, Math.min(300_000, Number(process.env.COGNITIVE_FEED_AUDIT_MS || 60_000)));
const OUT_PATH = process.env.COGNITIVE_FEED_AUDIT_OUT || "artifacts/flywheel/production-cognitive-feed-audit.json";
const HEAD_SHA = process.env.COGNITIVE_SOURCE_SHA || process.env.GITHUB_SHA || null;
const WORKFLOW_SHA = process.env.GITHUB_SHA || null;
const EVENT_LIMIT = 20_000;
const REQUIRE_HOMEOSTASIS = process.env.COGNITIVE_FEED_REQUIRE_HOMEOSTASIS !== "false";
const TRACE_COHERENCE_WRITES = process.env.COHERENCE_WRITE_TRACE === "true";
const TRACE_GOAL_COMPLETION = process.env.GOAL_COMPLETION_TRACE === "true";

function safeString(value) {
  return String(value ?? "").replace(/\u0000/g, "").slice(0, 2_000);
}

function normalizeMessage(value) {
  return safeString(value)
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
});

let pageErrors = [];
let requestFailures = [];
let badResponses = [];
let report;

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    serviceWorkers: "allow",
  });
  const page = await context.newPage();
  const cdpSession = await context.newCDPSession(page);
  await cdpSession.send("Performance.enable");
  page.setDefaultTimeout(90_000);

  page.on("pageerror", (error) => pageErrors.push(safeString(error.message)));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const value = message.text();
    if (!/WebSocket|ERR_CONNECTION_REFUSED/i.test(value)) {
      pageErrors.push(safeString(value));
    }
  });
  page.on("requestfailed", (request) => {
    const url = request.url();
    if (url.startsWith(TARGET_URL) && !/WebSocket|ERR_CONNECTION_REFUSED/i.test(url)) {
      requestFailures.push({ url: url.slice(0, 300), error: safeString(request.failure()?.errorText) });
    }
  });
  page.on("response", (response) => {
    if (response.status() >= 400 && response.url().startsWith(TARGET_URL)) {
      badResponses.push({ status: response.status(), url: response.url().slice(0, 300) });
    }
  });

  const navigationStarted = performance.now();
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (!response || response.status() >= 400) {
    throw new Error("Production Pages navigation failed: HTTP " + (response?.status() ?? "no response"));
  }

  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted &&
      window.Octopus.bus &&
      window.Octopus.metaprocess?.goalManager &&
      window.Octopus.actionStream &&
      window.Octopus.knowledge &&
      window.Octopus.workingMemory &&
      window.Octopus.hierarchical
    ),
    null,
    { timeout: 90_000 }
  );

  const bootPromiseState = await page.evaluate(async () => {
    const agent = window.Octopus;
    if (!agent?.bootPromise || typeof agent.bootPromise.then !== "function") return "not-exposed";
    return await Promise.race([
      agent.bootPromise.then(() => "settled").catch(() => "rejected"),
      new Promise((resolve) => setTimeout(() => resolve("timed-out"), 60_000)),
    ]);
  });
  const bootTimeMs = Number((performance.now() - navigationStarted).toFixed(1));
  const cdpStartMetricsResponse = await cdpSession.send("Performance.getMetrics");
  const cdpStartMetrics = Object.fromEntries(
    (cdpStartMetricsResponse.metrics || []).map((metric) => [metric.name, metric.value])
  );

  await page.evaluate(async (eventLimit) => {
    const agent = window.Octopus;
    window.__productionCognitiveAudit = {
      events: [],
      dialogues: [],
      metricsEvents: [],
      actionCounterEvents: [],
      qaAssessments: [],
      qaSkippedSummaries: [],
      overflow: 0,
      channelOverflow: {
        SYS_LOG: 0,
        SYS_DLG: 0,
        SYS_METRICS: 0,
        SYS_ACTION_COUNTER: 0,
        AUTONOMOUS_QA_ASSESSED: 0,
        AUTONOMOUS_QA_SKIPPED: 0,
      },
      samples: [],
      startedAt: performance.now(),
      eventLimit,
      initialActionCounters: {
        agentAutoActCount: Number.isSafeInteger(agent.autoActCount) ? agent.autoActCount : 0,
        actionStreamTotalActionsExecuted: Number.isSafeInteger(agent.actionStream?.totalActionsExecuted)
          ? agent.actionStream.totalActionsExecuted
          : 0,
      },
      initialGraphNodeIds: Array.from(agent.graph?.nodes?.keys?.() || []),
      initialGraphNodeCount: agent.graph?.nodes?.size ?? null,
    };

    agent.bus.on("SYS_LOG", (event) => {
      if (!event) return;
      const buffer = window.__productionCognitiveAudit.events;
      if (buffer.length >= window.__productionCognitiveAudit.eventLimit) {
        window.__productionCognitiveAudit.overflow++;
        return;
      }
      buffer.push({
        t: Math.round(performance.now() - window.__productionCognitiveAudit.startedAt),
        type: String(event.type || "SYS"),
        msg: String(event.msg || ""),
      });
    });

    // Read-only observation of the three user-visible channels plus the
    // structured result of the autonomous compositional-QA verifier.
    agent.bus.on("SYS_DLG", (event) => {
      if (!event) return;
      const buffer = window.__productionCognitiveAudit.dialogues;
      if (buffer.length >= window.__productionCognitiveAudit.eventLimit) {
        window.__productionCognitiveAudit.channelOverflow.SYS_DLG++;
        return;
      }
      buffer.push({
        t: Math.round(performance.now() - window.__productionCognitiveAudit.startedAt),
        src: String(event.src || "unknown"),
        tag: String(event.tag || ""),
        msg: String(event.msg || "").slice(0, 2_000),
      });
    });

    agent.bus.on("SYS_METRICS", (event) => {
      if (!event) return;
      const audit = window.__productionCognitiveAudit;
      if (audit.metricsEvents.length >= audit.eventLimit) {
        audit.channelOverflow.SYS_METRICS++;
        return;
      }
      audit.metricsEvents.push({
        t: Math.round(performance.now() - audit.startedAt),
        values: {
          st: event.st ?? null, cu: event.cu ?? null, co: event.co ?? null,
          pr: event.pr ?? null, bor: event.bor ?? null, ent: event.ent ?? null,
          nd: event.nd ?? null, shf: event.shf ?? null, bdg: event.bdg ?? null,
          state: event.state ?? null, fit: event.fit ?? null, aa: event.aa ?? null,
        },
      });
    });

    agent.bus.on("SYS_ACTION_COUNTER", (event) => {
      if (!event) return;
      const audit = window.__productionCognitiveAudit;
      if (audit.actionCounterEvents.length >= audit.eventLimit) {
        audit.channelOverflow.SYS_ACTION_COUNTER++;
        return;
      }
      audit.actionCounterEvents.push({
        t: Math.round(performance.now() - audit.startedAt),
        count: Number.isSafeInteger(event.count) ? event.count : null,
        source: String(event.source || "unknown"),
      });
    });

    agent.bus.on("AUTONOMOUS_QA_ASSESSED", (event) => {
      if (!event) return;
      const audit = window.__productionCognitiveAudit;
      if (audit.qaAssessments.length >= audit.eventLimit) {
        audit.channelOverflow.AUTONOMOUS_QA_ASSESSED++;
        return;
      }
      audit.qaAssessments.push({
        t: Math.round(performance.now() - audit.startedAt),
        assertion: String(event.assertion || "").slice(0, 1_000),
        normalizedAssertion: String(event.normalizedAssertion || "").slice(0, 1_000),
        reconstructionScope: String(event.reconstructionScope || ""),
        removedPresentationLabels: Array.isArray(event.removedPresentationLabels) ? event.removedPresentationLabels.slice(0, 8) : [],
        removedLeadingClauses: Array.isArray(event.removedLeadingClauses) ? event.removedLeadingClauses.slice(0, 4) : [],
        removedModifiers: Array.isArray(event.removedModifiers) ? event.removedModifiers.slice(0, 8) : [],
        removedLocator: String(event.removedLocator || "").slice(0, 500),
        question: String(event.question || "").slice(0, 500),
        expectedAnswer: String(event.expectedAnswer || "").slice(0, 500),
        retrievedAnswer: String(event.retrievedAnswer || "").slice(0, 500),
        parseEligible: event.parseEligible === true,
        retrievalMatchesExpected: typeof event.retrievalMatchesExpected === "boolean" ? event.retrievalMatchesExpected : null,
        retrievalSource: String(event.retrievalSource || "not-attempted"),
        structuredMemorySource: String(event.structuredMemorySource || ""),
        internallyConsistent: event.internallyConsistent === true,
        independentEvidence: event.independentEvidence === true,
        verificationStatus: String(event.verificationStatus || "UNKNOWN"),
        reason: String(event.reason || "").slice(0, 500),
        verified: event.verified === true,
        similarity: Number.isFinite(event.similarity) ? event.similarity : null,
        latencyMs: Number.isFinite(event.latencyMs) ? event.latencyMs : null,
      });
    });

    agent.bus.on("AUTONOMOUS_QA_SKIPPED", (event) => {
      if (!event) return;
      const audit = window.__productionCognitiveAudit;
      if (audit.qaSkippedSummaries.length >= audit.eventLimit) {
        audit.channelOverflow.AUTONOMOUS_QA_SKIPPED++;
        return;
      }
      audit.qaSkippedSummaries.push({
        t: Math.round(performance.now() - audit.startedAt),
        source: String(event.source || "").slice(0, 100),
        status: String(event.status || "").slice(0, 100),
        candidateType: String(event.candidateType || "").slice(0, 100),
        reason: String(event.reason || "").slice(0, 120),
        invalidCandidateCount: Number.isSafeInteger(event.invalidCandidateCount)
          ? event.invalidCandidateCount
          : null,
        thoughtChainId: Number.isSafeInteger(event.thoughtChainId)
          ? event.thoughtChainId
          : null,
      });
    });

    const sample = (t, uiCounterReadiness = {}) => {
      const current = window.Octopus;
      const goals = current.metaprocess?.goalManager?.goals || [];
      const metaprocess = current.metaprocess || null;
      const metaprocessMetrics = metaprocess?.metrics || null;
      const emotions = current.emotions || null;
      const homeostasis = current.homeostasisEngine || current.affectiveHomeostasisEngine || null;
      const selector = current.thoughtSelector || current.inquirySelector || null;
      const homeostasisTelemetry = typeof homeostasis?.getTelemetry === "function"
        ? (() => { try { return homeostasis.getTelemetry(); } catch { return null; } })()
        : null;
      const selectorYieldStats = selector?.yieldByType instanceof Map
        ? [...selector.yieldByType.entries()].map(([type, value]) => ({
            type,
            total: Number(value?.total || 0),
            verified: Number(value?.verified || 0),
            revised: Number(value?.revised || 0),
            disproven: Number(value?.disproven || 0),
            unverified: Number(value?.unverified || 0),
          }))
        : null;
      const dynamicThreshold = Number.isFinite(selector?.agent?.metaLearner?.dynamicMetaTuner?.params?.usefulWorkThreshold)
        ? selector.agent.metaLearner.dynamicMetaTuner.params.usefulWorkThreshold
        : null;
      let effectiveThreshold = dynamicThreshold ?? selector?.minUsefulWorkThreshold ?? null;
      if (Number.isFinite(effectiveThreshold) && homeostasis) {
        if (homeostasis.mode === "RESTORATIVE_QUIESCENCE" || homeostasis.metabolicEnergy < 15) {
          effectiveThreshold += 0.50;
        } else if (typeof homeostasis.getSearchRadiusMultiplier === "function") {
          try {
            effectiveThreshold /= Math.max(0.4, homeostasis.getSearchRadiusMultiplier());
          } catch {}
        }
      }
      const lastSelected = selector?.lastSelectedInquiry || null;
      const currentGoal = current.metaprocess?.goalManager?.getCurrentGoal?.() || null;
      const contextSDR = current.ctxSDR || null;
      const previousContextSDR = metaprocess?._prevCtxSDR || null;
      const workingContextSDR = current.workingMemory?.contextSDR || null;
      const adjacencyMatrix =
        current.bitIntel?.adjMatrix ||
        current.memoryOrchestrator?.adjMatrix ||
        null;
      const schedulerTasks = Array.isArray(current.scheduler?.tasks)
        ? current.scheduler.tasks
        : [];
      const countBits = (sdr) =>
        sdr && typeof sdr.popcount === "function" ? sdr.popcount() : null;
      const calculateBitEntropy = (sdr) =>
        sdr && typeof sdr.entropy === "function" ? Number(sdr.entropy().toFixed(4)) : null;
      const trackedTaskNames = [
        "autonomic",
        "metaprocessMetrics",
        "metaReasoning",
        "thoughtChainCycle",
        "actionStreamCycle",
        "ponder",
      ];
      const schedulerTaskStats = schedulerTasks
        .filter((task) => trackedTaskNames.includes(task.name))
        .map((task) => ({
          name: task.name,
          runCount: Number(task.runCount || 0),
          errorCount: Number(task.errorCount || 0),
          activeExecution: Boolean(task.activeExecution),
          avgDurationMs: Number.isFinite(task.avgDurationMs)
            ? Number(task.avgDurationMs.toFixed(3))
            : null,
          lastRunAgeMs: Number.isFinite(task.lastRun)
            ? Number(Math.max(0, performance.now() - task.lastRun).toFixed(1))
            : null,
          mlfqLevel: Number.isFinite(task.mlfqLevel) ? task.mlfqLevel : null,
          backoff: Number.isFinite(task.backoff) ? Number(task.backoff.toFixed(3)) : null,
        }));
      window.__productionCognitiveAudit.samples.push({
        t,
        entropy: Number((current.entropy ?? 0).toFixed(4)),
        coherence: Number((current.coherence ?? 0).toFixed(4)),
        wisdom: Number((current.wisdomScore ?? 0).toFixed(4)),
        activeGoals: goals.length,
        graphNodes: current.graph?.nodes?.size ?? null,
        workingMemoryNodes: current.workingMemory?.nodes?.size ?? null,
        hierarchicalNodes: current.hierarchical?.nodes?.size ?? null,
        taskQueue: current.metaprocess?.goalManager?.taskQueue?.length ?? null,
        schedulerTaskCount: schedulerTasks.length,
        schedulerTaskStats,
        processCount: current.processManager?.activeProcesses?.size ?? null,
        metaprocessState: String(current.metaprocess?.currentState || "unknown"),
        homeostasisDiagnostics: homeostasis ? {
          stepCount: Number.isSafeInteger(homeostasis.stepCount) ? homeostasis.stepCount : null,
          mode: String(homeostasis.mode || "unknown"),
          metabolicEnergy: Number.isFinite(homeostasis.metabolicEnergy)
            ? Number(homeostasis.metabolicEnergy.toFixed(3))
            : null,
          dopamine: Number.isFinite(homeostasis.dopamine) ? Number(homeostasis.dopamine.toFixed(4)) : null,
          noradrenaline: Number.isFinite(homeostasis.noradrenaline) ? Number(homeostasis.noradrenaline.toFixed(4)) : null,
          serotonin: Number.isFinite(homeostasis.serotonin) ? Number(homeostasis.serotonin.toFixed(4)) : null,
          telemetry: homeostasisTelemetry,
        } : null,
        selectorDiagnostics: selector ? {
          minUsefulWorkThreshold: Number.isFinite(selector.minUsefulWorkThreshold)
            ? selector.minUsefulWorkThreshold
            : null,
          dynamicMetaTunerThreshold: dynamicThreshold,
          effectiveThreshold: Number.isFinite(effectiveThreshold) ? Number(effectiveThreshold.toFixed(4)) : null,
          hasUsefulWork: typeof selector.hasUsefulWork === "boolean" ? selector.hasUsefulWork : null,
          consecutiveQuiescentSteps: Number.isSafeInteger(selector.consecutiveQuiescentSteps)
            ? selector.consecutiveQuiescentSteps
            : null,
          validatedEvidenceCount: Number.isFinite(selector.validatedEvidenceCount)
            ? selector.validatedEvidenceCount
            : null,
          yieldTypeCount: selector.yieldByType instanceof Map ? selector.yieldByType.size : null,
          yieldValidationSampleCount: Array.isArray(selectorYieldStats)
            ? selectorYieldStats.reduce((sum, item) => sum + item.verified + item.revised + item.disproven, 0)
            : null,
          yieldStats: selectorYieldStats,
          lastSelectedInquiry: lastSelected ? {
            type: lastSelected.type || null,
            seed: String(lastSelected.seed || "").slice(0, 180),
            compositeScore: Number.isFinite(lastSelected.compositeScore) ? lastSelected.compositeScore : null,
            goalAlignment: Number.isFinite(lastSelected.goalAlignment) ? lastSelected.goalAlignment : null,
            taskContextAlignment: Number.isFinite(lastSelected.taskContextAlignment) ? lastSelected.taskContextAlignment : null,
            expectedEvidenceGain: Number.isFinite(lastSelected.expectedEvidenceGain) ? lastSelected.expectedEvidenceGain : null,
            validationSampleCount: Number.isFinite(lastSelected.validationSampleCount) ? lastSelected.validationSampleCount : null,
            explorationBonus: Number.isFinite(lastSelected.explorationBonus) ? lastSelected.explorationBonus : null,
          } : null,
          currentGoal: currentGoal ? {
            id: currentGoal.id || null,
            description: String(currentGoal.desc || "").slice(0, 180),
            isExplicitUserTask: currentGoal.isExplicitUserTask === true,
            priority: Number.isFinite(currentGoal.priority) ? currentGoal.priority : null,
          } : null,
          activeUserTaskCount: Number.isFinite(current.userTaskLedger?.activeTaskCount)
            ? current.userTaskLedger.activeTaskCount
            : null,
        } : null,
        adjacencyDiagnostics: {
          hasMatrix: Boolean(adjacencyMatrix),
          logicalUndirectedEdges: Number.isFinite(adjacencyMatrix?.edgeCount)
            ? Number(adjacencyMatrix.edgeCount)
            : null,
          storedUndirectedArcs: Number.isFinite(adjacencyMatrix?.matrix?.edgeCount)
            ? Number(adjacencyMatrix.matrix.edgeCount)
            : null,
          directedEdges: Number.isFinite(adjacencyMatrix?.dirEdgeCount)
            ? Number(adjacencyMatrix.dirEdgeCount)
            : null,
          edgeCountInvariant: Number.isFinite(adjacencyMatrix?.edgeCount) &&
            Number.isFinite(adjacencyMatrix?.matrix?.edgeCount)
            ? adjacencyMatrix.matrix.edgeCount === adjacencyMatrix.edgeCount * 2
            : false,
        },
        contextDiagnostics: {
          contextPopcount: countBits(contextSDR),
          contextEntropy: calculateBitEntropy(contextSDR),
          previousContextPopcount: countBits(previousContextSDR),
          previousContextEntropy: calculateBitEntropy(previousContextSDR),
          workingContextPopcount: countBits(workingContextSDR),
          workingContextEntropy: calculateBitEntropy(workingContextSDR),
          contextWindowLength: Array.isArray(current.ctxWindow) ? current.ctxWindow.length : null,
          hasContext: Boolean(contextSDR && countBits(contextSDR) > 0),
          hasPreviousContext: Boolean(previousContextSDR && countBits(previousContextSDR) > 0),
          hasWorkingContext: Boolean(workingContextSDR && countBits(workingContextSDR) > 0),
        },
        metaprocessMetrics: {
          metricTick: Number.isFinite(metaprocess?._metricTick) ? metaprocess._metricTick : null,
          lastNodeCount: Number.isFinite(metaprocess?.lastNodeCount) ? metaprocess.lastNodeCount : null,
          graphVersion: Number.isFinite(current.graph?.version) ? current.graph.version : null,
          novelty: Number.isFinite(metaprocessMetrics?.novelty) ? Number(metaprocessMetrics.novelty.toFixed(4)) : null,
          entropy: Number.isFinite(metaprocessMetrics?.entropy) ? Number(metaprocessMetrics.entropy.toFixed(4)) : null,
          density: Number.isFinite(metaprocessMetrics?.density) ? Number(metaprocessMetrics.density.toFixed(4)) : null,
          coherence: Number.isFinite(metaprocessMetrics?.coherence) ? Number(metaprocessMetrics.coherence.toFixed(4)) : null,
          load: Number.isFinite(metaprocessMetrics?.load) ? Number(metaprocessMetrics.load.toFixed(4)) : null,
          resonance: Number.isFinite(metaprocessMetrics?.resonance) ? Number(metaprocessMetrics.resonance.toFixed(4)) : null,
          efficiency: Number.isFinite(metaprocessMetrics?.efficiency) ? Number(metaprocessMetrics.efficiency.toFixed(4)) : null,
          surprise: Number.isFinite(metaprocessMetrics?.surprise) ? Number(metaprocessMetrics.surprise.toFixed(4)) : null,
        },
        emotionalState: {
          agentCuriosity: Number.isFinite(current.curiosity) ? Number(current.curiosity.toFixed(4)) : null,
          agentBoredom: Number.isFinite(current.boredom) ? Number(current.boredom.toFixed(4)) : null,
          modelCuriosity: Number.isFinite(emotions?.curiosity) ? Number(emotions.curiosity.toFixed(4)) : null,
          modelBoredom: Number.isFinite(emotions?.boredom) ? Number(emotions.boredom.toFixed(4)) : null,
          modelStress: Number.isFinite(emotions?.stress) ? Number(emotions.stress.toFixed(4)) : null,
          modelLastUpdateAgeMs: Number.isFinite(emotions?.lastTime)
            ? Math.max(0, Date.now() - emotions.lastTime)
            : null,
          modelArousal: Number.isFinite(emotions?.arousal) ? Number(emotions.arousal.toFixed(4)) : null,
          modelValence: Number.isFinite(emotions?.valence) ? Number(emotions.valence.toFixed(4)) : null,
        },
        driveState: current.drives?.drives
          ? Object.fromEntries(Object.entries(current.drives.drives).map(([key, value]) => [
              key,
              Number.isFinite(value) ? Number(value.toFixed(4)) : null,
            ]))
          : null,
        actionCounterDiagnostics: {
          agentAutoActCount: Number.isSafeInteger(current.autoActCount) ? current.autoActCount : null,
          actionStreamTotalActionsExecuted: Number.isSafeInteger(current.actionStream?.totalActionsExecuted)
            ? current.actionStream.totalActionsExecuted
            : null,
          actionCounterEventCount: window.__productionCognitiveAudit.actionCounterEvents.length,
          latestActionCounterEventCount: window.__productionCognitiveAudit.actionCounterEvents.at(-1)?.count ??
            window.__productionCognitiveAudit.initialActionCounters.agentAutoActCount,
          uiCounterSettled: uiCounterReadiness.settled === true,
          uiCounterSettleFrames: Number.isSafeInteger(uiCounterReadiness.frames)
            ? uiCounterReadiness.frames
            : null,
        },
        uiParameters: {
          state: document.getElementById("ui-sys-text")?.textContent?.trim() ?? null,
          stress: document.getElementById("ui-stress")?.textContent?.trim() ?? null,
          curiosity: document.getElementById("ui-cur")?.textContent?.trim() ?? null,
          coherence: document.getElementById("ui-coh")?.textContent?.trim() ?? null,
          presence: document.getElementById("ui-pres")?.textContent?.trim() ?? null,
          boredom: document.getElementById("ui-bor")?.textContent?.trim() ?? null,
          entropy: document.getElementById("ui-ent")?.textContent?.trim() ?? null,
          budget: document.getElementById("ui-budget")?.textContent?.trim() ?? null,
          nodes: document.getElementById("ui-nodes-mind")?.textContent?.trim() ?? null,
          shifts: document.getElementById("ui-shifts")?.textContent?.trim() ?? null,
          fitness: document.getElementById("ui-fitness-mind")?.textContent?.trim() ?? null,
          automatedActions: document.getElementById("ui-auto-acts-mind")?.textContent?.trim() ?? null,
        },
        dialogueDomCount: document.querySelectorAll("#dialogue-log .msg").length,
        terminalDomCount: document.querySelectorAll("#terminal-log .t-msg").length,
      });
    };
    // Wait for the rendered counter itself to catch up with the model. A fixed
    // two-frame delay can still race an event emitted just after the first frame;
    // this bounded settle loop observes the actual UI contract instead.
    const maxUiCounterSettleFrames = 12;
    window.__productionCognitiveAudit.takeSample = (t) => new Promise((resolve) => {
      let frames = 0;
      const attempt = () => {
        requestAnimationFrame(() => {
          frames++;
          const count = Number.isSafeInteger(window.Octopus?.autoActCount)
            ? String(window.Octopus.autoActCount)
            : null;
          const compactElement = document.getElementById("ui-auto-acts");
          const compact = compactElement?.textContent?.trim() ?? null;
          const detailedElement = document.getElementById("ui-auto-acts-mind");
          const detailed = detailedElement?.textContent?.trim() ?? null;
          // The compact counter is optional in the current production layout.
          // Require the real detailed display and check the compact one only
          // when that element is actually mounted.
          const settled = count !== null && detailedElement !== null &&
            detailed === count && (compactElement === null || compact === count);
          if (settled || frames >= maxUiCounterSettleFrames) {
            sample(t, { settled, frames });
            resolve();
            return;
          }
          attempt();
        });
      };
      attempt();
    });
    await window.__productionCognitiveAudit.takeSample(0);
  }, EVENT_LIMIT);

  // The selector observer is shared with the dialogue diagnostic, but the
  // passive idle audit has its own event recorder. Expose that same live,
  // read-only SYS_LOG array through the observer's narrow capture contract.
  await page.evaluate(() => {
    const audit = window.__productionCognitiveAudit;
    window.__liveCognitiveOutputTest = {
      startedAt: audit.startedAt,
      maxEvents: audit.eventLimit,
      sysLog: audit.events,
      cognitivePolicy: {},
    };
  });
  const selectorObserverInstall = await page.evaluate(
    installLiveCognitiveSelectorObserver,
    { maxEvents: 500, maxCandidatesPerBatch: 256, maxRankedCandidates: 64, maxSeedChars: 180 },
  );
  const coherenceWriteObserverInstall = TRACE_COHERENCE_WRITES
    ? await page.evaluate(installAgentCoherenceWriteObserver, { maxRecords: 10000 })
    : null;
  const goalCompletionObserverInstall = TRACE_GOAL_COMPLETION
    ? await page.evaluate(installGoalCompletionDecisionObserver, { maxRecords: 10000 })
    : null;

  const sampleCount = Math.max(2, Math.ceil(AUDIT_MS / 5_000));
  const stepMs = Math.floor(AUDIT_MS / sampleCount);
  for (let index = 1; index <= sampleCount; index++) {
    await page.waitForTimeout(stepMs);
    await page.evaluate((t) => window.__productionCognitiveAudit.takeSample(t), index * stepMs);
  }

  const cdpEndMetricsResponse = await cdpSession.send("Performance.getMetrics");
  const cdpEndMetrics = Object.fromEntries(
    (cdpEndMetricsResponse.metrics || []).map((metric) => [metric.name, metric.value])
  );
  const metricDelta = (name) =>
    Number.isFinite(cdpStartMetrics[name]) && Number.isFinite(cdpEndMetrics[name])
      ? Number((cdpEndMetrics[name] - cdpStartMetrics[name]).toFixed(4))
      : null;
  const browserRuntimeMetrics = {
    taskDurationSeconds: metricDelta("TaskDuration"),
    scriptDurationSeconds: metricDelta("ScriptDuration"),
    threadTimeSeconds: metricDelta("ThreadTime"),
    jsHeapUsedStartBytes: Number.isFinite(cdpStartMetrics.JSHeapUsedSize) ? cdpStartMetrics.JSHeapUsedSize : null,
    jsHeapUsedEndBytes: Number.isFinite(cdpEndMetrics.JSHeapUsedSize) ? cdpEndMetrics.JSHeapUsedSize : null,
    jsHeapUsedDeltaBytes: metricDelta("JSHeapUsedSize"),
  };

  const liveFeed = await page.evaluate(() => {
    const agent = window.Octopus;
    const audit = window.__productionCognitiveAudit;
    const events = audit.events || [];
    const dialogues = audit.dialogues || [];
    const metricsEvents = audit.metricsEvents || [];
    const qaAssessments = audit.qaAssessments || [];
    const qaSkippedSummaries = audit.qaSkippedSummaries || [];
    const messages = events.map((event) => event.msg);
    const tags = {};
    for (const event of events) tags[event.type] = (tags[event.type] || 0) + 1;

    const goalEvents = events.filter((event) => event.type === "GOAL");
    const newGoals = goalEvents.reduce((sum, event) => {
      const match = event.msg.match(/(\d+)\s+new goals set/i);
      return sum + (match ? Number(match[1]) : 0);
    }, 0);
    const evictedGoals = goalEvents.reduce((sum, event) => {
      const match = event.msg.match(/Evicted\s+(\d+)\s+low-priority goals/i);
      return sum + (match ? Number(match[1]) : 0);
    }, 0);

    const exactNormalized = new Map();
    const templateNormalized = new Map();
    for (const message of messages) {
      const exactKey = message.replace(/\s+/g, " ").trim().toLowerCase();
      exactNormalized.set(exactKey, (exactNormalized.get(exactKey) || 0) + 1);
      const templateKey = exactKey.replace(/\d+(?:\.\d+)?/g, "#");
      templateNormalized.set(templateKey, (templateNormalized.get(templateKey) || 0) + 1);
    }
    const topRepeats = (source) => [...source.entries()]
      .filter((entry) => entry[1] >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([message, count]) => ({ count, message: message.slice(0, 240) }));
    const repeatedExactMessages = topRepeats(exactNormalized);
    const repeatedTemplateMessages = topRepeats(templateNormalized);

    const initialGraphIds = new Set(audit.initialGraphNodeIds || []);
    const newGraphNodes = Array.from(agent.graph?.nodes?.values?.() || [])
      .filter((node) => !initialGraphIds.has(node?.id))
      .map((node) => ({
        id: String(node?.id || ""),
        label: String(node?.lbl || node?.label || "").slice(0, 220),
        isSentence: Boolean(node?.isSentence),
        blf: Number.isFinite(node?.blf) ? Number(node.blf.toFixed(3)) : null,
        flags: Number.isFinite(node?.flags) ? node.flags : null,
      }));
    const graphGrowthClasses = {
      pathLike: newGraphNodes.filter((node) => /^\//.test(node.label)).length,
      sentenceNodes: newGraphNodes.filter((node) => node.isSentence).length,
      truthAuditNodes: newGraphNodes.filter((node) => /Contextual Truth Validation|Contextual Truth Audit/i.test(node.label)).length,
      validatorStatusNodes: newGraphNodes.filter((node) => /INTERNAL_CONTEXT_|GLOBAL_REALITY|LOCAL_CONTEXT_ONLY/.test(node.label)).length,
    };

    const logicCycles = messages.map((message) => {
      const match = message.match(/Discoveries:\s*(\d+),\s*Corrections:\s*(\d+),\s*Duration:\s*(\d+)ms/i);
      return match ? { discoveries: Number(match[1]), corrections: Number(match[2]), durationMs: Number(match[3]) } : null;
    }).filter(Boolean);

    const thoughtChains = messages.map((message) => {
      if (!/Thought Chain #\d+ Complete/i.test(message)) return null;
      const status = message.match(/Status:\s*([A-Z_]+)/);
      const progress = message.match(/Internal Progress:\s*([\d.]+)/);
      const steps = message.match(/Steps:\s*(\d+)/);
      const mindChanges = message.match(/Mind-Changes:\s*(\d+)/);
      const duration = message.match(/Complete in\s*([\d.]+)ms/);
      return {
        status: status?.[1] || "unknown",
        internalProgress: progress ? Number(progress[1]) : null,
        steps: steps ? Number(steps[1]) : null,
        mindChanges: mindChanges ? Number(mindChanges[1]) : null,
        durationMs: duration ? Number(duration[1]) : null,
      };
    }).filter(Boolean);

    const toolCounts = {};
    const actionEvents = events.filter((event) => event.type === "ACT");
    for (const event of actionEvents) {
      const match = event.msg.match(/Executing:\s*([A-Za-z0-9_]+)\s*\(/i);
      if (match) toolCounts[match[1]] = (toolCounts[match[1]] || 0) + 1;
    }

    const activeGoals = (agent.metaprocess?.goalManager?.goals || []).map((goal) => ({
      description: String(goal.desc || "").slice(0, 240),
      priority: Number((goal.priority ?? 0).toFixed(3)),
      drive: goal.drive || null,
      delegatorId: goal.delegatorId || null,
    }));

    const domLines = Array.from(document.querySelectorAll("#terminal-log .t-msg"))
      .map((element) => (element.textContent || "").trim())
      .filter(Boolean);

    const countType = (type) => tags[type] || 0;
    const verifyPending = countType("VERIFY_PENDING");
    const internalSupport = countType("INTERNAL_SUPPORT");
    const internalRefutation = countType("INTERNAL_REFUTATION");
    const unresolved = events.filter((event) => /Claim truth remains UNVERIFIED|remains unverified|INCONCLUSIVE/i.test(event.msg)).length;
    const relationLeaks = events.filter((event) =>
      /isomorphic_analog|category_functor|structural_analogy|corresponds?_to/.test(event.msg)
    );

    // Independently verify the simple undirected matrix once after observation.
    // Per-sample edgeCount*2 checks alone are tautological when edgeCount is
    // implemented as storedArcs / 2.
    const adjacencyMatrix = agent.bitIntel?.adjMatrix || agent.memoryOrchestrator?.adjMatrix || null;
    let asymmetricUndirectedArcCount = 0;
    let undirectedSelfLoopCount = 0;
    let inspectedUndirectedArcCount = 0;
    if (adjacencyMatrix?.matrix?.rows instanceof Map) {
      const matrix = adjacencyMatrix.matrix;
      for (const [u, row] of matrix.rows.entries()) {
        for (let k = 0; k < row.wordIdxs.length; k++) {
          const baseV = row.wordIdxs[k] << 5;
          let bits = row.words[k] >>> 0;
          while (bits !== 0) {
            const lowestBit = (bits & -bits) >>> 0;
            const bit = 31 - Math.clz32(lowestBit);
            const v = baseV + bit;
            inspectedUndirectedArcCount++;
            if (u === v) {
              undirectedSelfLoopCount++;
            } else if ((matrix.getWord(v, u >> 5) & (1 << (u & 31))) === 0) {
              asymmetricUndirectedArcCount++;
            }
            bits = (bits & (bits - 1)) >>> 0;
          }
        }
      }
    }
    const storedUndirectedArcs = Number.isFinite(adjacencyMatrix?.matrix?.edgeCount)
      ? Number(adjacencyMatrix.matrix.edgeCount)
      : null;
    const logicalUndirectedEdges = Number.isFinite(adjacencyMatrix?.edgeCount)
      ? Number(adjacencyMatrix.edgeCount)
      : null;
    const adjacencyIntegrity = {
      hasMatrix: Boolean(adjacencyMatrix),
      storedUndirectedArcs,
      logicalUndirectedEdges,
      logicalEdgeCountIsInteger: Number.isSafeInteger(logicalUndirectedEdges),
      inspectedUndirectedArcCount,
      asymmetricUndirectedArcCount,
      undirectedSelfLoopCount,
      symmetricSimpleGraph: Boolean(adjacencyMatrix) &&
        asymmetricUndirectedArcCount === 0 &&
        undirectedSelfLoopCount === 0 &&
        Number.isSafeInteger(logicalUndirectedEdges),
    };

    return {
      totalEvents: events.length,
      bufferOverflow: audit.overflow,
      channelOverflow: audit.channelOverflow,
      dialogueEventCount: dialogues.length,
      dialogueSourceCounts: dialogues.reduce((counts, event) => {
        counts[event.src] = (counts[event.src] || 0) + 1;
        return counts;
      }, {}),
      dialogueEvents: dialogues,
      metricsEventCount: metricsEvents.length,
      metricsEvents,
      actionCounterEventCount: audit.actionCounterEvents.length,
      actionCounterEvents: audit.actionCounterEvents,
      initialActionCounters: audit.initialActionCounters,
      qaAssessmentCount: qaAssessments.length,
      qaSkippedSummaryCount: qaSkippedSummaries.length,
      qaSkippedSummaries,
      qaCandidateDispositionCount: qaAssessments.length + qaSkippedSummaries.length,
      thoughtChainCount: thoughtChains.length,
      qaAssessmentStats: {
        eligible: qaAssessments.filter((event) => event.parseEligible).length,
        ineligible: qaAssessments.filter((event) => !event.parseEligible).length,
        internallyConsistent: qaAssessments.filter((event) => event.internallyConsistent).length,
        independentEvidence: qaAssessments.filter((event) => event.independentEvidence).length,
        verified: qaAssessments.filter((event) => event.verified).length,
        statusCounts: qaAssessments.reduce((counts, event) => {
          const status = event.verificationStatus || "UNKNOWN";
          counts[status] = (counts[status] || 0) + 1;
          return counts;
        }, {}),
        retrievalSourceCounts: qaAssessments.reduce((counts, event) => {
          const source = event.retrievalSource || "not-attempted";
          counts[source] = (counts[source] || 0) + 1;
          return counts;
        }, {}),
        structuredMemorySourceCounts: qaAssessments.reduce((counts, event) => {
          const source = event.structuredMemorySource || "unspecified";
          if (event.retrievalSource === "structured-memory") counts[source] = (counts[source] || 0) + 1;
          return counts;
        }, {}),
        structuredMemoryAssessmentCount: qaAssessments.filter((event) => event.retrievalSource === "structured-memory").length,
        tensorFallbackAssessmentCount: qaAssessments.filter((event) => event.retrievalSource === "tensor").length,
        retrievalMatchCount: qaAssessments.filter((event) => event.retrievalMatchesExpected === true).length,
        retrievalMismatchCount: qaAssessments.filter((event) => event.retrievalMatchesExpected === false).length,
        retrievalUnassessedCount: qaAssessments.filter((event) => event.retrievalMatchesExpected === null).length,
        coreSvoScopeCount: qaAssessments.filter((event) => event.reconstructionScope === "CORE_SVO").length,
        normalizedWrapperCount: qaAssessments.filter((event) =>
          Array.isArray(event.removedPresentationLabels) && event.removedPresentationLabels.length > 0
        ).length,
        meanSimilarity: qaAssessments.some((event) => Number.isFinite(event.similarity))
          ? Number((qaAssessments.filter((event) => Number.isFinite(event.similarity)).reduce((sum, event) => sum + event.similarity, 0) /
            qaAssessments.filter((event) => Number.isFinite(event.similarity)).length).toFixed(4))
          : null,
      },
      qaAssessments,
      uiParameterSeries: (audit.samples || []).map((sample) => ({
        t: sample.t,
        values: sample.uiParameters || {},
      })),
      uniqueExactEvents: exactNormalized.size,
      exactRepetitionRatio: events.length ? Number((1 - exactNormalized.size / events.length).toFixed(4)) : 0,
      uniqueTemplateEvents: templateNormalized.size,
      templateRepetitionRatio: events.length ? Number((1 - templateNormalized.size / events.length).toFixed(4)) : 0,
      tagCounts: tags,
      newGoalSum: newGoals,
      evictedGoalSum: evictedGoals,
      activeGoalCount: activeGoals.length,
      activeGoals,
      verifyPendingCount: verifyPending,
      internalSupportCount: internalSupport,
      internalRefutationCount: internalRefutation,
      unresolvedClaimLogCount: unresolved,
      logicCycles: {
        count: logicCycles.length,
        discoveries: logicCycles.reduce((sum, item) => sum + item.discoveries, 0),
        corrections: logicCycles.reduce((sum, item) => sum + item.corrections, 0),
        meanDurationMs: logicCycles.length
          ? Number((logicCycles.reduce((sum, item) => sum + item.durationMs, 0) / logicCycles.length).toFixed(2))
          : null,
        samples: logicCycles.slice(-20),
      },
      thoughtChains: {
        count: thoughtChains.length,
        statusCounts: thoughtChains.reduce((result, item) => {
          result[item.status] = (result[item.status] || 0) + 1;
          return result;
        }, {}),
        meanInternalProgress: thoughtChains.length
          ? Number((thoughtChains.filter((item) => item.internalProgress !== null).reduce((sum, item) => sum + item.internalProgress, 0) /
            Math.max(1, thoughtChains.filter((item) => item.internalProgress !== null).length)).toFixed(4))
          : null,
        mindChanges: thoughtChains.reduce((sum, item) => sum + (item.mindChanges || 0), 0),
        samples: thoughtChains.slice(-20),
      },
      actionEvents: actionEvents.length,
      toolCounts,
      repeatedExactMessages,
      repeatedTemplateMessages,
      relationLeakCount: relationLeaks.length,
      relationLeakSamples: relationLeaks.slice(0, 10).map((event) => event.msg.slice(0, 300)),
      sampleEvents: events.slice(0, 30).map((event) => "[" + event.type + "] " + event.msg.slice(0, 600)),
      tailEvents: events.slice(-100).map((event) => "[" + event.type + "] " + event.msg.slice(0, 800)),
      terminalDomTail: domLines.slice(-80),
      allEvents: events.map((event) => ({ t: event.t, type: event.type, msg: event.msg.slice(0, 1_000) })),
      adjacencyIntegrity,
      graphGrowth: {
        initialNodeCount: audit.initialGraphNodeCount,
        finalNodeCount: agent.graph?.nodes?.size ?? null,
        delta: audit.initialGraphNodeCount === null ? null : (agent.graph?.nodes?.size ?? 0) - audit.initialGraphNodeCount,
        classes: graphGrowthClasses,
        newNodeSamples: newGraphNodes.slice(0, 150),
      },
      scalarSeries: audit.samples,
      coherenceWriteAudit: window.__agentCoherenceWriteAudit || null,
      goalCompletionAudit: window.__goalCompletionDecisionAudit || null,
      auditElapsedMs: Math.round(performance.now() - audit.startedAt),
    };
  });

  const selectorTrace = await page.evaluate(
    () => window.__liveCognitiveOutputTest?.cognitivePolicy?.selectorTrace || null,
  );
  liveFeed.selectorObserverInstall = selectorObserverInstall;
  liveFeed.selectorLineage = summarizeAffectiveIdleSelectorLineage(
    selectorTrace,
    [...liveFeed.qaAssessments, ...liveFeed.qaSkippedSummaries],
  );

  // No production-side probes are executed here. The live observation must
  // not perturb the entity whose cognitive cycles are being measured.
  const observationReadOnly = true;

  const lastSample = liveFeed.scalarSeries.at(-1) || {};
  const firstSample = liveFeed.scalarSeries[0] || {};
  const restorativeSamples = liveFeed.scalarSeries.filter((sample) =>
    sample.homeostasisDiagnostics?.mode === "RESTORATIVE_QUIESCENCE"
  );
  const restingSelectorViolations = restorativeSamples.filter((sample) =>
    sample.selectorDiagnostics?.hasUsefulWork !== false
  );
  const homeostasisStepSamples = liveFeed.scalarSeries.map((sample) =>
    sample.homeostasisDiagnostics?.stepCount
  );
  // A thought chain may already be running when the engine enters restorative
  // quiescence. stepCycle() intentionally returns before incrementing stepCount
  // while resting unless a trusted wake is supplied. Therefore an exact
  // stepCount === completedThoughtChainCount equality is not a valid invariant.
  // Keep the telemetry integrity check strict (finite, non-negative, monotonic)
  // and retain the count delta as descriptive evidence instead.
  const homeostasisStepTelemetryAvailableAndMonotonic =
    homeostasisStepSamples.length > 1 &&
    homeostasisStepSamples.every((value) => Number.isSafeInteger(value) && value >= 0) &&
    homeostasisStepSamples.every((value, index) => index === 0 || value >= homeostasisStepSamples[index - 1]);
  const homeostasisStepCountDelta = homeostasisStepSamples.length > 1
    ? homeostasisStepSamples.at(-1) - homeostasisStepSamples[0]
    : null;
  const gates = {
    appBooted: true,
    bootPromiseSettled: bootPromiseState === "settled" || bootPromiseState === "not-exposed",
    restorativeQuiescenceObserved: !REQUIRE_HOMEOSTASIS || restorativeSamples.length > 0,
    restingSelectorReportsNoUsefulWork:
      !REQUIRE_HOMEOSTASIS ||
      (restorativeSamples.length > 0 && restingSelectorViolations.length === 0),
    homeostasisStepTelemetryAvailableAndMonotonic:
      !REQUIRE_HOMEOSTASIS || homeostasisStepTelemetryAvailableAndMonotonic,
    browserTaskMetricsAvailable: Number.isFinite(browserRuntimeMetrics.taskDurationSeconds) &&
      browserRuntimeMetrics.taskDurationSeconds > 0,
    zeroPageErrors: pageErrors.length === 0,
    noUnfoundedVerificationClaims: liveFeed.qaAssessments.every((event) =>
      event.verified !== true || event.independentEvidence === true
    ),
    thoughtChainQaDispositionComplete:
      liveFeed.thoughtChainCount > 0 &&
      liveFeed.qaCandidateDispositionCount === liveFeed.thoughtChainCount,
    allCurrentThoughtChainsAreSkippedOutsideSvoQa:
      liveFeed.qaSkippedSummaryCount === liveFeed.thoughtChainCount &&
      liveFeed.qaAssessmentCount === 0,
    skippedNarrativeQaEventsAreWellFormed:
      liveFeed.qaSkippedSummaryCount === liveFeed.thoughtChainCount &&
      liveFeed.qaSkippedSummaries.every((event) =>
        event.status === "SKIPPED_NON_PROPOSITIONAL_SUMMARY" &&
        event.candidateType === "NARRATIVE_THOUGHT_CHAIN_SUMMARY" &&
        event.reason === "NO_STRUCTURED_SVO_PROPOSITION"
      ),
    narrativeSummariesNeverReachTheSvoVerifier:
      liveFeed.qaAssessments.every((event) =>
        !/^(?:frontier exploration generated|internally supported hypothesis|candidate dialectic synthesis|internal model revision generated)\b/i.test(event.assertion)
      ),
    qaTelemetryHasNoOverflow:
      liveFeed.channelOverflow?.AUTONOMOUS_QA_SKIPPED === 0 &&
      liveFeed.channelOverflow?.AUTONOMOUS_QA_ASSESSED === 0 &&
      liveFeed.channelOverflow?.SYS_LOG === 0,
    coherenceWriteObserverInstalled:
      !TRACE_COHERENCE_WRITES || coherenceWriteObserverInstall?.installed === true,
    coherenceWriteObserverNoOverflow:
      !TRACE_COHERENCE_WRITES || liveFeed.coherenceWriteAudit?.overflow === 0,
    goalCompletionObserverInstalled:
      !TRACE_GOAL_COMPLETION || goalCompletionObserverInstall?.installed === true,
    goalCompletionObserverNoOverflow:
      !TRACE_GOAL_COMPLETION || liveFeed.goalCompletionAudit?.overflow === 0,
    adjacencyAccessorsAvailable: liveFeed.scalarSeries.length > 0 &&
      liveFeed.scalarSeries.every((sample) =>
        sample.adjacencyDiagnostics?.hasMatrix === true &&
        Number.isFinite(sample.adjacencyDiagnostics?.logicalUndirectedEdges) &&
        Number.isFinite(sample.adjacencyDiagnostics?.storedUndirectedArcs) &&
        Number.isFinite(sample.adjacencyDiagnostics?.directedEdges) &&
        sample.adjacencyDiagnostics?.edgeCountInvariant === true &&
        Number.isFinite(sample.metaprocessMetrics?.density)
      ),
    adjacencySymmetryAndParity: liveFeed.adjacencyIntegrity?.symmetricSimpleGraph === true &&
      liveFeed.adjacencyIntegrity?.asymmetricUndirectedArcCount === 0 &&
      liveFeed.adjacencyIntegrity?.undirectedSelfLoopCount === 0 &&
      Number.isSafeInteger(liveFeed.adjacencyIntegrity?.logicalUndirectedEdges),
    automatedActionCounterConsistent: liveFeed.scalarSeries.length > 0 &&
      liveFeed.scalarSeries.every((sample) => {
        const agentCount = sample.actionCounterDiagnostics?.agentAutoActCount;
        const streamCount = sample.actionCounterDiagnostics?.actionStreamTotalActionsExecuted;
        const uiCount = Number(sample.uiParameters?.automatedActions);
        return Number.isSafeInteger(agentCount) &&
          Number.isSafeInteger(streamCount) &&
          agentCount >= streamCount &&
          Number.isSafeInteger(uiCount) &&
          uiCount === agentCount &&
          sample.actionCounterDiagnostics?.latestActionCounterEventCount === agentCount &&
          sample.actionCounterDiagnostics?.uiCounterSettled === true;
      }) &&
      liveFeed.actionCounterEventCount ===
        (Number.isSafeInteger(liveFeed.scalarSeries.at(-1)?.actionCounterDiagnostics?.agentAutoActCount)
          ? liveFeed.scalarSeries.at(-1).actionCounterDiagnostics.agentAutoActCount -
            liveFeed.initialActionCounters.agentAutoActCount
          : -1),
    observationReadOnly,
  };

  report = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    commitSha: HEAD_SHA,
    workflowSha: WORKFLOW_SHA,
    auditDurationMs: AUDIT_MS,
    bootTimeMs,
    bootPromiseState,
    requireHomeostasis: REQUIRE_HOMEOSTASIS,
    browserRuntimeMetrics,
    pageErrors,
    requestFailures,
    badResponses,
    homeostasisStepDiagnostics: {
      initialStepCount: homeostasisStepSamples[0] ?? null,
      finalStepCount: homeostasisStepSamples.at(-1) ?? null,
      stepCountDelta: homeostasisStepCountDelta,
      completedThoughtChainCount: liveFeed.thoughtChainCount,
      deltaMinusThoughtChains: Number.isSafeInteger(homeostasisStepCountDelta)
        ? homeostasisStepCountDelta - liveFeed.thoughtChainCount
        : null,
      exactStepPerChainEqualityRequired: false,
      rationale: "In-flight chains may complete during restorative quiescence, where stepCycle intentionally returns without incrementing unless a trusted wake occurs.",
    },
    gates,
    observationMode: TRACE_COHERENCE_WRITES ? "pass-through-coherence-write-instrumentation" : "read-only-multichannel",
    coherenceWriteObserverInstall,
    goalCompletionObserverInstall,
    liveFeed,
    deltas: {
      entropy: lastSample.entropy === undefined || firstSample.entropy === undefined ? null : Number((lastSample.entropy - firstSample.entropy).toFixed(4)),
      coherence: lastSample.coherence === undefined || firstSample.coherence === undefined ? null : Number((lastSample.coherence - firstSample.coherence).toFixed(4)),
      wisdom: lastSample.wisdom === undefined || firstSample.wisdom === undefined ? null : Number((lastSample.wisdom - firstSample.wisdom).toFixed(4)),
      graphNodes: lastSample.graphNodes === null || firstSample.graphNodes === null ? null : lastSample.graphNodes - firstSample.graphNodes,
      workingMemoryNodes: lastSample.workingMemoryNodes === null || firstSample.workingMemoryNodes === null ? null : lastSample.workingMemoryNodes - firstSample.workingMemoryNodes,
      hierarchicalNodes: lastSample.hierarchicalNodes === null || firstSample.hierarchicalNodes === null ? null : lastSample.hierarchicalNodes - firstSample.hierarchicalNodes,
      activeGoals: lastSample.activeGoals === undefined || firstSample.activeGoals === undefined ? null : lastSample.activeGoals - firstSample.activeGoals,
    },
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2));

  console.log("[Production cognitive audit] Report saved: " + OUT_PATH);
  console.log(JSON.stringify({
    commitSha: HEAD_SHA,
    bootTimeMs,
    bootPromiseState,
    auditDurationMs: report.liveFeed.auditElapsedMs,
    browserRuntimeMetrics,
    eventCount: liveFeed.totalEvents,
    restorativeSampleCount: restorativeSamples.length,
    restingSelectorViolationCount: restingSelectorViolations.length,
    homeostasisStepCount: lastSample.homeostasisDiagnostics?.stepCount ?? null,
    completedThoughtChainCount: liveFeed.thoughtChainCount,
    tagCounts: liveFeed.tagCounts,
    newGoalSum: liveFeed.newGoalSum,
    evictedGoalSum: liveFeed.evictedGoalSum,
    graphNodeDelta: report.deltas.graphNodes,
    workingMemoryNodeDelta: report.deltas.workingMemoryNodes,
    hierarchicalNodeDelta: report.deltas.hierarchicalNodes,
    entropyDelta: report.deltas.entropy,
    wisdomDelta: report.deltas.wisdom,
    logicCycles: liveFeed.logicCycles,
    thoughtChains: liveFeed.thoughtChains.statusCounts,
    qaAssessmentCount: liveFeed.qaAssessmentCount,
    qaSkippedSummaryCount: liveFeed.qaSkippedSummaryCount,
    qaCandidateDispositionCount: liveFeed.qaCandidateDispositionCount,
    coherenceWriteCount: liveFeed.coherenceWriteAudit?.records?.length ?? 0,
    coherenceWriteOverflow: liveFeed.coherenceWriteAudit?.overflow ?? 0,
    goalCompletionCount: liveFeed.goalCompletionAudit?.records?.length ?? 0,
    goalCompletionOverflow: liveFeed.goalCompletionAudit?.overflow ?? 0,
    toolCounts: liveFeed.toolCounts,
    gates,
  }, null, 2));

  if (Object.values(gates).some((passed) => !passed) || requestFailures.length || badResponses.length) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error("[Production cognitive audit] Fatal:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
