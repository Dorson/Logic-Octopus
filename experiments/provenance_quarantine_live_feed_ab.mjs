#!/usr/bin/env node
/**
 * Paired Real-Chromium Benchmark & 30s Live Cognitive Feed Audit:
 * Provenance Quarantine, Typed Concept Extraction & Canonical Goal Deduplication
 *
 * Usage:
 *   node experiments/provenance_quarantine_live_feed_ab.mjs --mode=baseline
 *   node experiments/provenance_quarantine_live_feed_ab.mjs --mode=candidate
 *
 * Strictly external to src/ so the core codebase remains lean and clean.
 */
import fs from "node:fs";
import path from "node:path";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = await import("/usr/local/share/bun-global/node_modules/playwright/index.mjs"));
}

const args = new Set(process.argv.slice(2));
const modeArg = process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] || (args.has("--baseline") ? "baseline" : "candidate");
const APP_URL = process.env.LOCAL_APP_URL || "http://127.0.0.1:3000";
const LIVE_AUDIT_MS = Number(process.env.LIVE_AUDIT_MS || 30000);
const BASELINE_OUT = process.env.PROVENANCE_BASELINE_REPORT_PATH || "artifacts/flywheel/provenance-quarantine-baseline.json";
const AB_OUT = process.env.PROVENANCE_AB_REPORT_PATH || "artifacts/flywheel/provenance-quarantine-ab.json";

async function launchBrowser() {
  const defaultExec = chromium.executablePath();
  const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  const executablePath = fs.existsSync(defaultExec)
    ? defaultExec
    : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

  return chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });
}

async function runBrowserProbe(label) {
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(90000);

  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (!txt.includes("WebSocket") && !txt.includes("ERR_CONNECTION_REFUSED")) {
        pageErrors.push(`console.error: ${txt}`);
      }
    }
  });

  const tBoot0 = performance.now();
  await page.goto(`${APP_URL}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(
    () => Boolean(
      window.Octopus &&
      window.Octopus._booted &&
      window.Octopus.bus &&
      window.Octopus.metaprocess?.goalManager &&
      window.Octopus.actionStream &&
      window.Octopus.knowledge &&
      window.Octopus.workingMemory &&
      window.Octopus.hierarchical &&
      window.Octopus.thoughtChain &&
      window.Octopus.selfTest
    ),
    null,
    { timeout: 60000 }
  );
  const bootTimeMs = Number((performance.now() - tBoot0).toFixed(1));

  // Attach full SYS_LOG recorder + scalar trajectory sampler over LIVE_AUDIT_MS
  await page.evaluate(() => {
    const a = window.Octopus;
    window.__feedEvents = [];
    window.__scalarSeries = [];
    a.bus.on("SYS_LOG", (ev) => {
      if (!ev) return;
      window.__feedEvents.push({
        t: Math.round(performance.now()),
        type: String(ev.type || "SYS"),
        msg: String(ev.msg || ""),
      });
    });
    window.__scalarSeries.push({
      t: 0,
      entropy: Number((a.entropy ?? 0).toFixed(4)),
      coherence: Number((a.coherence ?? 0).toFixed(4)),
      wisdom: Number((a.wisdomScore ?? 0).toFixed(4)),
      goals: a.metaprocess?.goalManager?.goals?.length || 0,
      graphNodes: a.graph?.nodes?.size || 0,
      wmNodes: a.workingMemory?.nodes?.size || 0,
      hierNodes: a.hierarchical?.nodes?.size || 0,
    });
  });

  const sampleCount = Math.max(3, Math.round(LIVE_AUDIT_MS / 5000));
  const stepMs = Math.round(LIVE_AUDIT_MS / sampleCount);
  for (let s = 1; s <= sampleCount; s++) {
    await page.waitForTimeout(stepMs);
    await page.evaluate((stepIdx) => {
      const a = window.Octopus;
      window.__scalarSeries.push({
        t: stepIdx,
        entropy: Number((a.entropy ?? 0).toFixed(4)),
        coherence: Number((a.coherence ?? 0).toFixed(4)),
        wisdom: Number((a.wisdomScore ?? 0).toFixed(4)),
        goals: a.metaprocess?.goalManager?.goals?.length || 0,
        graphNodes: a.graph?.nodes?.size || 0,
        wmNodes: a.workingMemory?.nodes?.size || 0,
        hierNodes: a.hierarchical?.nodes?.size || 0,
      });
    }, s * Math.round(stepMs / 1000));
  }

  // Extract 30s live autonomous feed metrics
  const liveFeedAudit = await page.evaluate(() => {
    const a = window.Octopus;
    const events = window.__feedEvents || [];
    const domLines = Array.from(document.querySelectorAll("#terminal-log .t-msg"))
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean);

    const tagCounts = {};
    for (const ev of events) {
      tagCounts[ev.type] = (tagCounts[ev.type] || 0) + 1;
    }

    const telemetryPattern = /(?:Mozilla\/|HeadlessChrome|AppleWebKit|KHTML|Gecko|x86_64|Memory Limit:|VFS Files:|Swarm Peers:|Internal Graph Knowledge|VFS Storage Files)/i;
    const rawRelPattern = /\b[a-z]+_[a-z]+\b/;
    const boilerplateTemplatePattern = /\b(?:memory consolidation gates|state-space trajectories|causal dependency bindings|epistemic boundary conditions|semantic graph invariants|broader cognitive architecture)\b/i;

    const memChunkLeaks = events.filter((e) => e.type === "MEM" && telemetryPattern.test(e.msg));
    const goalEvents = events.filter((e) => e.type === "GOAL");
    const newGoalSum = goalEvents.reduce((acc, e) => {
      const m = e.msg.match(/(\d+)\s+new goals set/i);
      return acc + (m ? Number(m[1]) : 0);
    }, 0);
    const evictedGoalSum = goalEvents.reduce((acc, e) => {
      const m = e.msg.match(/Evicted\s+(\d+)\s+low-priority goals/i);
      return acc + (m ? Number(m[1]) : 0);
    }, 0);

    const actEvents = events.filter((e) => e.type === "ACT");
    const malformedWebSearches = actEvents.filter((e) => {
      const m = e.msg.match(/Executing:\s*web_search\(([^)]*)\)/i);
      if (!m) return false;
      const arg = m[1].trim();
      const words = arg.split(/\s+/).filter(Boolean);
      return words.length > 4 || boilerplateTemplatePattern.test(arg) || /^(?:synthesize|integrate|reconcile|consolidate|harmonize|analyze)\s+the\b/i.test(arg);
    });
    const malformedBitInfers = actEvents.filter((e) => /Executing:\s*bit_infer\(ual\s+analogy/i.test(e.msg));

    const reflectionRawRelLeaks = events.filter(
      (e) =>
        e.type === "BIT" &&
        e.msg.includes("Linguistic Flywheel Reflection:") &&
        (e.msg.includes("isomorphic_analog") || /\ba\s+(?:boiling|running|hot|cold|fresh|pure)\s+water\b/i.test(e.msg) || rawRelPattern.test(e.msg.replace("Linguistic Flywheel Reflection:", "")))
    );

    const activeGoals = (a.metaprocess?.goalManager?.goals || []).map((g) => ({
      desc: g.desc,
      drive: g.drive || null,
      delegatorId: g.delegatorId || null,
      priority: Number((g.priority ?? 0).toFixed(3)),
    }));
    const badDelegatorCuriosityGoals = activeGoals.filter((g) => g.delegatorId === "CURIOSITY_TDA");
    const telemetryActiveGoals = activeGoals.filter((g) => telemetryPattern.test(g.desc) || /\b(?:firefox|chrome|safari|webkit|mozilla|linux|gecko|khtml)\b/i.test(g.desc));

    const inspectStoreForTelemetry = (map) => {
      if (!map || typeof map.values !== "function") return [];
      const hits = [];
      for (const n of map.values()) {
        const lbl = String(n?.lbl || "");
        if (/(?:mozilla|headlesschrome|applewebkit|webkit|khtml|gecko|x86_64|useragent)/i.test(lbl)) {
          hits.push(lbl);
        }
      }
      return hits;
    };

    const wmTelemetryHits = inspectStoreForTelemetry(a.workingMemory?.nodes);
    const graphTelemetryHits = inspectStoreForTelemetry(a.graph?.nodes);
    const hierTelemetryHits = inspectStoreForTelemetry(a.hierarchical?.nodes);

    // Normalized uniqueness of DOM feed
    const normSet = new Set(events.map((e) => e.msg.replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase()));

    return {
      totalEvents: events.length,
      uniqueNormEvents: normSet.size,
      domLineCount: domLines.length,
      tagCounts,
      memChunkTelemetryLeaks: memChunkLeaks.map((e) => e.msg),
      newGoalSum,
      evictedGoalSum,
      activeGoalCount: activeGoals.length,
      badDelegatorCuriosityGoalsCount: badDelegatorCuriosityGoals.length,
      telemetryActiveGoals: telemetryActiveGoals.map((g) => g.desc),
      malformedWebSearchCount: malformedWebSearches.length,
      malformedWebSearchSamples: malformedWebSearches.slice(0, 5).map((e) => e.msg),
      malformedBitInferCount: malformedBitInfers.length,
      malformedBitInferSamples: malformedBitInfers.slice(0, 5).map((e) => e.msg),
      reflectionRawRelLeakCount: reflectionRawRelLeaks.length,
      reflectionLeakSamples: reflectionRawRelLeaks.slice(0, 5).map((e) => e.msg),
      wmTelemetryHits,
      graphTelemetryHits,
      hierTelemetryHits,
      scalarSeries: window.__scalarSeries,
      sampleEvents: events.slice(0, 15).map((e) => `[${e.type}] ${e.msg}`),
      tailEvents: events.slice(-15).map((e) => `[${e.type}] ${e.msg}`),
    };
  });

  // Controlled Adversarial & Unit Scenarios inside real browser
  const controlledScenarios = await page.evaluate(async () => {
    const a = window.Octopus;
    const { SDR } = await import("/src/core/structs.js");
    const { NaturalLanguageSynthesizer } = await import("/src/cognition/NaturalLanguageSynthesizer.js");
    const gm = a.metaprocess.goalManager;
    const poolStart = SDR._pool ? SDR._pool.length : 0;

    // Scenario A: Provenance quarantine for system telemetry tool output
    const telemetryPayload = "UserAgent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/145.0.0.0\nMemory Limit: 2048 MB\nVFS Files: 7";
    const beforeStatsCount = a.actionStream.totalActionsExecuted || 0;
    await a.actionStream.executeActionStream(
      { tool: "env_explore", args: "", desc: "Survey host telemetry probe", telemetryOnly: true },
      null
    );
    // Explicitly test direct ingestion if telemetry payload goes via actionStream
    const telemetryLeakedIntoGraph = Array.from(a.graph.nodes.values()).some((n) =>
      /(?:headlesschrome|applewebkit|mozilla|khtml)/i.test(String(n?.lbl || ""))
    );
    const telemetryLeakedIntoWM = Array.from(a.workingMemory.nodes.values()).some((n) =>
      /(?:headlesschrome|applewebkit|mozilla|khtml)/i.test(String(n?.lbl || ""))
    );
    const telemetryLeakedIntoHier = Array.from(a.hierarchical.nodes.values()).some((n) =>
      /(?:headlesschrome|applewebkit|mozilla|khtml)/i.test(String(n?.lbl || ""))
    );
    const afterStatsCount = a.actionStream.totalActionsExecuted || 0;

    // Scenario B: Intentional User Directive referencing technical browser words MUST still ingest cleanly!
    const tUser0 = performance.now();
    const userReply = await a.handleUser("Mozilla HeadlessChrome renders WebRTC connections cleanly on Linux.");
    const userLatencyMs = Number((performance.now() - tUser0).toFixed(2));
    const userConceptPreserved =
      a.graph.nodes.has(a.graph.findNodeByLabel?.("webrtc")?.id || -1) ||
      Array.from(a.graph.nodes.values()).some((n) => /webrtc|connections|renders/i.test(String(n?.lbl || "")));

    // Scenario C: Canonical Goal Deduplication vs Polarity Preservation
    const baseGoalsBefore = gm.goals.length;
    const gA = await gm.addGoal("Integrate the memory consolidation gates within thermodynamics", 0.61, null, null, null, "internal_synthetic");
    const gB = await gm.addGoal("Reconcile the causal dependency bindings across thermodynamics", 0.63, null, null, null, "internal_synthetic");
    const gC = await gm.addGoal("Synthesize the epistemic boundary conditions for thermodynamics", 0.65, null, null, null, "internal_synthetic");
    const distinctThermoGoals = new Set([gA, gB, gC].filter(Boolean)).size;

    // Adversarial polarity edge case: opposing actions MUST remain distinct
    const gEnable = await gm.addGoal("enable telemetry monitoring", 0.72);
    const gDisable = await gm.addGoal("disable telemetry monitoring", 0.72);
    const opposingPreserved = Boolean(gEnable && gDisable && gEnable !== gDisable);

    // Scenario D: Tool argument grounding & surface realization
    const groundedSearch = a.actionStream.groundGoalToAction(
      'Search web knowledge for fallback information on "Synthesize the memory consolidation gates within understanding"',
      a.ctxSDR
    );
    const defaultSearchArgs = a.actionStream._generateDefaultArgsForTool(
      "web_search",
      "synthesize the memory consolidation gates within understanding"
    );
    const searchQueryTokens = String(groundedSearch?.args || "").trim().split(/\s+/).filter(Boolean);
    const searchQueryClean = Boolean(
      groundedSearch?.tool === "web_search" &&
      searchQueryTokens.length <= 3 &&
      !/\bsynthesize\b|\bgates\b|\bconsolidation\b|\bfallback\b/i.test(String(groundedSearch.args)) &&
      !/\bsynthesize\b|\bgates\b|\bconsolidation\b/i.test(String(defaultSearchArgs))
    );

    const groundedGap = a.actionStream.groundGoalToAction(
      "Analyze conceptual analogy: Heat isomorphic_analogies an oxygen",
      a.ctxSDR
    );
    const gapClean = !/^ual\b/i.test(String(groundedGap?.args || "")) && !/isomorphic_analog/i.test(String(groundedGap?.args || ""));

    const analogySurface = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "isomorphic_analogy",
      roles: { AGENT: "heat", THEME: "boiling water", CONTEXT: "epistemic reflection analogy" },
    });
    const analogySurfaceClean = Boolean(
      analogySurface &&
      !analogySurface.includes("_") &&
      !/\ba\s+boiling\s+water\b/i.test(analogySurface)
    );

    // Scenario E: Adversarial contradiction handling (entropy must not explode unrecoverably; wisdom must stay monotonic/non-degrading)
    const entBefore = Number((a.entropy ?? 0).toFixed(4));
    const wisBefore = Number((a.wisdomScore ?? 0).toFixed(4));
    await a.handleUser("Thermal conduction increases entropy monotonically in isolated chambers.");
    await a.handleUser("However, feedback cooling reduces local thermal disorder when energy is exported.");
    const entAfter = Number((a.entropy ?? 0).toFixed(4));
    const wisAfter = Number((a.wisdomScore ?? 0).toFixed(4));

    const poolEnd = SDR._pool ? SDR._pool.length : 0;

    return {
      scenarioA: {
        telemetryPayloadLen: telemetryPayload.length,
        telemetryLeakedIntoGraph,
        telemetryLeakedIntoWM,
        telemetryLeakedIntoHier,
        actionStatsIncremented: afterStatsCount > beforeStatsCount,
      },
      scenarioB: {
        userLatencyMs,
        userReplyLen: String(userReply || "").length,
        userConceptPreserved,
      },
      scenarioC: {
        baseGoalsBefore,
        distinctThermoGoals,
        opposingPreserved,
      },
      scenarioD: {
        groundedSearch,
        searchQueryClean,
        groundedGap,
        gapClean,
        analogySurface,
        analogySurfaceClean,
      },
      scenarioE: {
        entBefore,
        entAfter,
        wisBefore,
        wisAfter,
        wisdomNonDegrading: wisAfter >= wisBefore,
      },
      poolDelta: poolEnd - poolStart,
    };
  });

  await browser.close();

  return {
    label,
    bootTimeMs,
    liveAuditMs: LIVE_AUDIT_MS,
    pageErrors,
    liveFeedAudit,
    controlledScenarios,
  };
}

function evaluateGates(baseline, candidate) {
  const bLive = baseline.liveFeedAudit;
  const cLive = candidate.liveFeedAudit;
  const cCtrl = candidate.controlledScenarios;

  return {
    zeroPageErrors: candidate.pageErrors.length === 0,
    telemetryQuarantinedInLiveFeed:
      cLive.memChunkTelemetryLeaks.length === 0 &&
      cLive.wmTelemetryHits.length === 0 &&
      cLive.graphTelemetryHits.length === 0 &&
      cLive.hierTelemetryHits.length === 0 &&
      cLive.telemetryActiveGoals.length === 0,
    telemetryQuarantinedUnderStress:
      !cCtrl.scenarioA.telemetryLeakedIntoGraph &&
      !cCtrl.scenarioA.telemetryLeakedIntoWM &&
      !cCtrl.scenarioA.telemetryLeakedIntoHier &&
      cCtrl.scenarioA.actionStatsIncremented,
    userDirectiveNotCensored: cCtrl.scenarioB.userConceptPreserved,
    goalChurnReduced:
      cLive.newGoalSum <= Math.max(4, Math.floor(bLive.newGoalSum * 0.6)) &&
      cLive.evictedGoalSum <= Math.max(0, Math.floor(bLive.evictedGoalSum * 0.4)) &&
      cCtrl.scenarioC.distinctThermoGoals === 1 &&
      cCtrl.scenarioC.opposingPreserved,
    tdaDelegatorSignatureFixed: cLive.badDelegatorCuriosityGoalsCount === 0,
    malformedToolDispatchEliminated:
      cLive.malformedWebSearchCount === 0 &&
      cLive.malformedBitInferCount === 0 &&
      cCtrl.scenarioD.searchQueryClean &&
      cCtrl.scenarioD.gapClean,
    rawRelationSurfaceEliminated:
      cLive.reflectionRawRelLeakCount === 0 &&
      cCtrl.scenarioD.analogySurfaceClean,
    wisdomAndEntropyHealthy:
      cCtrl.scenarioE.wisdomNonDegrading &&
      Number.isFinite(cCtrl.scenarioE.entAfter),
    sdrPoolSafe: cCtrl.poolDelta >= -10,
  };
}

async function main() {
  fs.mkdirSync(path.dirname(BASELINE_OUT), { recursive: true });
  fs.mkdirSync(path.dirname(AB_OUT), { recursive: true });

  if (modeArg === "baseline") {
    console.log(`[AB] Running BASELINE live 30s Chromium audit + controlled suite against ${APP_URL}...`);
    const baseline = await runBrowserProbe("baseline");
    fs.writeFileSync(BASELINE_OUT, JSON.stringify({ generatedAt: new Date().toISOString(), baseline }, null, 2));
    console.log(`[AB] Baseline saved -> ${BASELINE_OUT}`);
    console.log(JSON.stringify({
      bootTimeMs: baseline.bootTimeMs,
      pageErrors: baseline.pageErrors.length,
      totalEvents: baseline.liveFeedAudit.totalEvents,
      memChunkTelemetryLeaks: baseline.liveFeedAudit.memChunkTelemetryLeaks.length,
      wmTelemetryHits: baseline.liveFeedAudit.wmTelemetryHits.length,
      hierTelemetryHits: baseline.liveFeedAudit.hierTelemetryHits.length,
      newGoalSum: baseline.liveFeedAudit.newGoalSum,
      evictedGoalSum: baseline.liveFeedAudit.evictedGoalSum,
      badDelegatorCuriosityGoalsCount: baseline.liveFeedAudit.badDelegatorCuriosityGoalsCount,
      malformedWebSearchCount: baseline.liveFeedAudit.malformedWebSearchCount,
      malformedBitInferCount: baseline.liveFeedAudit.malformedBitInferCount,
      reflectionRawRelLeakCount: baseline.liveFeedAudit.reflectionRawRelLeakCount,
      distinctThermoGoals: baseline.controlledScenarios.scenarioC.distinctThermoGoals,
      gapClean: baseline.controlledScenarios.scenarioD.gapClean,
      analogySurfaceClean: baseline.controlledScenarios.scenarioD.analogySurfaceClean,
    }, null, 2));
    return;
  }

  if (!fs.existsSync(BASELINE_OUT)) {
    throw new Error(`Missing baseline report at ${BASELINE_OUT}. Run with --mode=baseline first.`);
  }
  const { baseline } = JSON.parse(fs.readFileSync(BASELINE_OUT, "utf8"));
  console.log(`[AB] Running CANDIDATE live 30s Chromium audit + controlled suite against ${APP_URL}...`);
  const candidate = await runBrowserProbe("candidate");
  const gates = evaluateGates(baseline, candidate);
  const allPassed = Object.values(gates).every(Boolean);

  const report = {
    generatedAt: new Date().toISOString(),
    appUrl: APP_URL,
    promotionEligible: allPassed,
    gates,
    baseline,
    candidate,
  };
  fs.writeFileSync(AB_OUT, JSON.stringify(report, null, 2));
  console.log(`[AB] A/B comparison saved -> ${AB_OUT}`);
  console.log(JSON.stringify({ promotionEligible: allPassed, gates }, null, 2));
  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[AB] Fatal error:", err);
  process.exit(1);
});
