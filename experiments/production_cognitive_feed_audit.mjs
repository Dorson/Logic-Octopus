#!/usr/bin/env node
/**
 * Live production cognitive-feed audit.
 *
 * Observes the deployed app in a fresh Chromium context, records real SYS_LOG
 * events and state trajectories, then runs isolated provenance/goal/tool probes.
 * No application source is imported from /src, so this works against Vite output
 * on GitHub Pages rather than only against the development server.
 *
 * Environment:
 *   PAGES_URL=https://dorson.github.io/Logic-Octopus/
 *   COGNITIVE_FEED_AUDIT_MS=60000
 *   COGNITIVE_FEED_AUDIT_OUT=artifacts/flywheel/production-cognitive-feed-audit.json
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const TARGET_URL = (process.env.PAGES_URL || "https://dorson.github.io/Logic-Octopus/").replace(/\/?$/, "/");
const AUDIT_MS = Math.max(10_000, Math.min(300_000, Number(process.env.COGNITIVE_FEED_AUDIT_MS || 60_000)));
const OUT_PATH = process.env.COGNITIVE_FEED_AUDIT_OUT || "artifacts/flywheel/production-cognitive-feed-audit.json";
const HEAD_SHA = process.env.GITHUB_SHA || null;
const EVENT_LIMIT = 20_000;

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

  await page.evaluate((eventLimit) => {
    const agent = window.Octopus;
    window.__productionCognitiveAudit = {
      events: [],
      overflow: 0,
      samples: [],
      startedAt: performance.now(),
      eventLimit,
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

    const sample = (t) => {
      const current = window.Octopus;
      const goals = current.metaprocess?.goalManager?.goals || [];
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
        schedulerTasks: current.scheduler?.tasks?.size ?? null,
        processCount: current.processManager?.activeProcesses?.size ?? null,
        metaprocessState: String(current.metaprocess?.currentState || "unknown"),
      });
    };
    sample(0);
  }, EVENT_LIMIT);

  const sampleCount = Math.max(2, Math.ceil(AUDIT_MS / 5_000));
  const stepMs = Math.floor(AUDIT_MS / sampleCount);
  for (let index = 1; index <= sampleCount; index++) {
    await page.waitForTimeout(stepMs);
    await page.evaluate((t) => {
      const audit = window.__productionCognitiveAudit;
      const current = window.Octopus;
      const goals = current.metaprocess?.goalManager?.goals || [];
      audit.samples.push({
        t,
        entropy: Number((current.entropy ?? 0).toFixed(4)),
        coherence: Number((current.coherence ?? 0).toFixed(4)),
        wisdom: Number((current.wisdomScore ?? 0).toFixed(4)),
        activeGoals: goals.length,
        graphNodes: current.graph?.nodes?.size ?? null,
        workingMemoryNodes: current.workingMemory?.nodes?.size ?? null,
        hierarchicalNodes: current.hierarchical?.nodes?.size ?? null,
        taskQueue: current.metaprocess?.goalManager?.taskQueue?.length ?? null,
        schedulerTasks: current.scheduler?.tasks?.size ?? null,
        processCount: current.processManager?.activeProcesses?.size ?? null,
        metaprocessState: String(current.metaprocess?.currentState || "unknown"),
      });
    }, index * stepMs);
  }

  const liveFeed = await page.evaluate(() => {
    const agent = window.Octopus;
    const audit = window.__productionCognitiveAudit;
    const events = audit.events || [];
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

    return {
      totalEvents: events.length,
      bufferOverflow: audit.overflow,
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
      graphGrowth: {
        initialNodeCount: audit.initialGraphNodeCount,
        finalNodeCount: agent.graph?.nodes?.size ?? null,
        delta: audit.initialGraphNodeCount === null ? null : (agent.graph?.nodes?.size ?? 0) - audit.initialGraphNodeCount,
        classes: graphGrowthClasses,
        newNodeSamples: newGraphNodes.slice(0, 150),
      },
      scalarSeries: audit.samples,
      auditElapsedMs: Math.round(performance.now() - audit.startedAt),
    };
  });

  const probes = await page.evaluate(async () => {
    const agent = window.Octopus;
    const knowledge = agent.knowledge;
    const head = () => Number(knowledge._recentIngestHead ?? 0);

    const explicitPayload =
      "UserAgent: ProbeAgent/1.0 HeadlessChrome\nMemory Limit: 2048 MB\nVFS Files: 987";
    const heuristicPayload =
      "Time: 2026-12-16T00:00:00Z\nUserAgent: ProbeAgent/2.0 HeadlessChrome\nMemory Limit: 4096 MB\nVFS Files: 988";

    const beforeExplicit = head();
    agent.ingest(explicitPayload, 0.8, 0, { provenance: "system_telemetry" });
    const afterExplicit = head();

    const beforeHeuristic = head();
    agent.ingest(heuristicPayload, 0.8, 0);
    const afterHeuristic = head();

    const userInput = "Mozilla HeadlessChrome renders WebRTC connections cleanly on Linux.";
    const beforeUser = head();
    agent.ingest(userInput, 0.8, 0, { provenance: "user_input" });
    const afterUser = head();

    // Do not mutate GoalManager during a production observation. Goal canonicalization
    // and polarity preservation are covered by the isolated source-module A/B suite.
    const goalMutationProbe = "skipped: production cognitive state kept passive";

    const search = agent.actionStream?.groundGoalToAction?.(
      'Search web knowledge for fallback information on "Synthesize the memory consolidation gates within understanding"',
      agent.ctxSDR
    ) || null;
    const gap = agent.actionStream?.groundGoalToAction?.(
      "Analyze conceptual analogy: Heat isomorphic_analogies an oxygen",
      agent.ctxSDR
    ) || null;

    return {
      telemetryExplicitRejected: beforeExplicit === afterExplicit,
      telemetryHeuristicRejected: beforeHeuristic === afterHeuristic,
      userInputAccepted: beforeUser !== afterUser,
      ingestHead: { beforeExplicit, afterExplicit, beforeHeuristic, afterHeuristic, beforeUser, afterUser },
      goalMutationProbe,
      groundedSearch: search,
      groundedGap: gap,
    };
  });

  const lastSample = liveFeed.scalarSeries.at(-1) || {};
  const firstSample = liveFeed.scalarSeries[0] || {};
  const gates = {
    appBooted: true,
    bootPromiseSettled: bootPromiseState === "settled" || bootPromiseState === "not-exposed",
    zeroPageErrors: pageErrors.length === 0,
    telemetryExplicitRejected: probes.telemetryExplicitRejected,
    telemetryHeuristicRejected: probes.telemetryHeuristicRejected,
    userInputAccepted: probes.userInputAccepted,
    productionObservationDoesNotMutateGoals: probes.goalMutationProbe.startsWith("skipped"),
    canonicalWebSearch: probes.groundedSearch?.tool === "web_search" && String(probes.groundedSearch?.args || "").trim() === "understanding",
    canonicalConceptInference: probes.groundedGap?.tool === "bit_infer" && String(probes.groundedGap?.args || "").trim() === "heat oxygen",
  };

  report = {
    generatedAt: new Date().toISOString(),
    appUrl: TARGET_URL,
    commitSha: HEAD_SHA,
    auditDurationMs: AUDIT_MS,
    bootTimeMs,
    bootPromiseState,
    pageErrors,
    requestFailures,
    badResponses,
    gates,
    probes,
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
    eventCount: liveFeed.totalEvents,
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
