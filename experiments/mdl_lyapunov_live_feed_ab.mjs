#!/usr/bin/env node
/**
 * Paired Real-Chromium Benchmark & Adversarial Long-Run Contradiction Feed
 *
 * Usage:
 *   node experiments/mdl_lyapunov_live_feed_ab.mjs --mode=baseline
 *   node experiments/mdl_lyapunov_live_feed_ab.mjs --mode=candidate
 *
 * Lives strictly outside src/ to keep the production runtime lean.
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
const BASELINE_OUT = process.env.BASELINE_REPORT_PATH || "artifacts/flywheel/mdl-lyapunov-baseline.json";
const AB_OUT = process.env.AB_REPORT_PATH || "artifacts/flywheel/mdl-lyapunov-ab.json";

function percentile(values, p) {
  if (!values || values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function summarizeSeries(arr) {
  if (!arr || arr.length === 0) return { min: 0, max: 0, range: 0, mean: 0, stdDev: 0 };
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
  const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length;
  return {
    min: Number(min.toFixed(4)),
    max: Number(max.toFixed(4)),
    range: Number((max - min).toFixed(4)),
    mean: Number(mean.toFixed(4)),
    stdDev: Number(Math.sqrt(variance).toFixed(4)),
  };
}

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

async function probeLiveBrowser(label) {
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
    () => Boolean(window.Octopus && window.Octopus._booted && window.Octopus.thoughtChain && window.Octopus.cognition && window.Octopus.flywheelEngine),
    null,
    { timeout: 60000 }
  );
  const bootTimeMs = Number((performance.now() - tBoot0).toFixed(1));

  // Phase 1: Autonomous live feed + 8 prose prompts (measure feed quality, entropy oscillation, and tick latencies)
  const autonomousSamples = [];
  for (let i = 0; i < 6; i++) {
    const snap = await page.evaluate(() => {
      const a = window.Octopus;
      return {
        entropy: Number((a.entropy ?? 0).toFixed(4)),
        coherence: Number((a.coherence ?? 0).toFixed(4)),
        nodes: a.graph?.nodes?.size ?? 0,
        flywheelEntropy: Number((a.flywheelEngine?.lastEntropy ?? 0).toFixed(4)),
        flywheelWisdom: Number((a.flywheelEngine?.lastWisdom ?? 0).toFixed(2)),
      };
    });
    autonomousSamples.push(snap);
    await page.waitForTimeout(1000);
  }

  const prosePrompts = [
    "Explain why causal invariant discovery matters for autonomous reasoning",
    "How do boundary conditions shape adaptive system stability",
    "Compare memory consolidation with semantic graph compression",
    "Why should epistemic uncertainty decrease only with validated learning",
    "What happens when opposing constraints act on a single system",
    "Describe the relationship between coherence and predictive clarity",
    "How can conceptual abstraction reduce cognitive overhead",
    "Summarize how empirical evidence resolves theoretical ambiguity",
  ];

  const cycleMetrics = await page.evaluate(async (prompts) => {
    const a = window.Octopus;
    const thoughtLatenciesMs = [];
    const flywheelLatenciesMs = [];
    const metaLatenciesMs = [];
    const workspaceOutputs = [];
    const thoughtConclusions = [];
    const mathDispatchesOnProse = [];
    const idleEntropies = [];

    // Trigger 8 prose thought chains + workspace ignitions
    for (const p of prompts) {
      const t0 = performance.now();
      const tcRes = await a.thoughtChain.formulateThoughtChain(p, { maxPasses: 3 });
      thoughtLatenciesMs.push(Number((performance.now() - t0).toFixed(3)));

      const conclusion = String(tcRes?.conclusionText || tcRes?.conclusion || a.thoughtChain?.lastConclusion?.conclusionText || "");
      thoughtConclusions.push({
        prompt: p,
        conclusion,
        nextSeed: String(tcRes?.nextThoughtSeed || a.thoughtChain?.lastConclusion?.nextThoughtSeed || ""),
      });

      const toolsSelected = a.thoughtChain?.lastOutputParams?.toolsSelected || tcRes?.toolsSelected || [];
      const usedMath = (Array.isArray(toolsSelected) && toolsSelected.includes("NUMERIC_MATH")) ||
        (tcRes?.steps || []).some((s) => s?.method === "NUMERIC_MATH") ||
        /\bNUMERIC_MATH\b|Computed math evaluation/i.test(conclusion);
      if (usedMath) {
        mathDispatchesOnProse.push({ prompt: p, toolsSelected, conclusion });
      }

      const tm0 = performance.now();
      a.cognition.metaReasoning();
      metaLatenciesMs.push(Number((performance.now() - tm0).toFixed(3)));

      const tf0 = performance.now();
      const fw = a.flywheelEngine.stepCycle();
      flywheelLatenciesMs.push(Number((performance.now() - tf0).toFixed(3)));

      if (a.globalWorkspace && typeof a.globalWorkspace.ignite === "function") {
        try {
          a.globalWorkspace.submitCandidate("LiveAudit", a.ctxSDR, 0.95, 0.9, p);
          a.globalWorkspace.ignite();
          const lastTrace = a.globalWorkspace.episodicTrace?.[a.globalWorkspace.episodicTrace.length - 1];
          if (lastTrace) workspaceOutputs.push(lastTrace.module || "unknown");
        } catch (_) {}
      }

      idleEntropies.push(Number((a.entropy ?? 0).toFixed(4)));
    }

    // Run 8 additional continuous thought loop steps to observe autonomous NLG & entropy stability
    for (let i = 0; i < 8; i++) {
      const t0 = performance.now();
      await a.thoughtChain.stepContinuousThoughtLoop();
      thoughtLatenciesMs.push(Number((performance.now() - t0).toFixed(3)));
      const tm0 = performance.now();
      a.cognition.metaReasoning();
      metaLatenciesMs.push(Number((performance.now() - tm0).toFixed(3)));
      const tf0 = performance.now();
      a.flywheelEngine.stepCycle();
      flywheelLatenciesMs.push(Number((performance.now() - tf0).toFixed(3)));
      idleEntropies.push(Number((a.entropy ?? 0).toFixed(4)));
    }

    // Also evaluate goal text & concept distillation on known problematic templates
    const distillChecks = [
      "Consolidate the causal dependency bindings regarding computation",
      "Harmonize the epistemic boundary conditions regarding adaptive intelligence",
      "Explore associative implications of system dynamics interconnected with equilibrium",
    ].map((raw) => ({
      raw,
      distilled: typeof a.thoughtChain?.constructor?.distillCoreConcept === "function"
        ? a.thoughtChain.constructor.distillCoreConcept(raw)
        : "",
    }));

    return {
      thoughtLatenciesMs,
      flywheelLatenciesMs,
      metaLatenciesMs,
      thoughtConclusions,
      mathDispatchesOnProse,
      idleEntropies,
      distillChecks,
      workspaceOutputsCount: workspaceOutputs.length,
    };
  }, prosePrompts);

  // Wait briefly for decoupled UI DOM batch queue to flush #terminal-log
  await page.waitForTimeout(400);

  const feedDomAudit = await page.evaluate(() => {
    const termNodes = Array.from(document.querySelectorAll("#terminal-log .t-msg"));
    const lines = termNodes.map((n) => (n.textContent || "").trim()).filter(Boolean);
    const normalized = lines.map((s) =>
      s.replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase()
    );
    const uniqueNormalized = new Set(normalized);
    const danglingPrepMatches = lines.filter((s) =>
      /\b(?:regarding|concerning|about|around|into|onto|upon)\s*(?:[.,:;!?"')\]]|$)/i.test(s) ||
      /bounds of adaptive\b/i.test(s) ||
      /\binterconnected with\s*(?:[.,:;!?"')\]]|$)/i.test(s)
    );
    const clippedFragments = lines.filter((s) =>
      /(?:Internally supported hypothesis|Content):.*?\s(?:[a-z]{1,3}|this\s+[a-z]+\s+[a-z]+)\."?$/i.test(s)
    );
    const resonanceLines = lines.filter((s) => /Metacognitive resonance is/i.test(s));
    let consecutiveResonanceDuplicates = 0;
    for (let i = 1; i < lines.length; i++) {
      if (/Metacognitive resonance is/i.test(lines[i]) && /Metacognitive resonance is/i.test(lines[i - 1])) {
        consecutiveResonanceDuplicates++;
      }
    }
    const mathProseLogHits = lines.filter((s) => /\[NUMERIC_MATH\]/.test(s) && !/\d/.test(s.replace(/\[[^\]]+\]|\b\d+(\.\d+)?%/g, "")));

    return {
      totalLines: lines.length,
      uniqueNormalizedCount: uniqueNormalized.size,
      repetitionRatio: lines.length > 0 ? Number((1 - uniqueNormalized.size / lines.length).toFixed(4)) : 0,
      danglingPrepositionCount: danglingPrepMatches.length,
      danglingPrepositionSamples: danglingPrepMatches.slice(0, 5),
      clippedFragmentCount: clippedFragments.length,
      clippedFragmentSamples: clippedFragments.slice(0, 5),
      resonanceLineCount: resonanceLines.length,
      consecutiveResonanceDuplicates,
      mathProseLogHitsCount: mathProseLogHits.length,
      sampleLines: lines.slice(-15),
    };
  });

  // Phase 2: LSH-Indexed Two-Part MDL Compaction Benchmark on live 13k+ node graph
  const mdlCompactionAudit = await page.evaluate(async () => {
    const a = window.Octopus;
    const { SDR } = await import("/src/core/structs.js");
    const FLAG_PROTECTED = 32;

    // Pause background timers to isolate MDL compaction metrics cleanly
    window.isPaused = true;
    try { a.workerBridge?.pause?.(); } catch (_) {}

    const poolBefore = SDR._pool ? SDR._pool.length : 0;
    const nodesBeforeSeed = a.graph.nodes.size;

    // Seed 24 redundant near-duplicate concept nodes (8 clusters x 3 variants) sharing overlapping neighborhood
    const anchorLabels = [];
    for (let g = 0; g < 8; g++) {
      const hub = a.graph.add(`mdl_bench_hub_${g}`, 0.7);
      const baseLbl = `mdl_cluster_concept_${g}`;
      const baseNode = a.graph.add(baseLbl, 0.72);
      a.graph.addNeighbor(baseNode, hub.id, hub.lbl, "assoc");
      anchorLabels.push(baseLbl);

      for (let d = 1; d <= 2; d++) {
        const dup = a.graph.add(`${baseLbl}_variant_${d}`, 0.55);
        // Copy SDR closely so LSH + BitwiseMDL detect genuine bit-level redundancy
        if (dup.sdr && baseNode.sdr) {
          const cloned = baseNode.sdr.clone();
          // flip at most 1-2 bits so it's near-duplicate in SDR space
          cloned.b[0] = (cloned.b[0] ^ (d === 1 ? 1 : 2)) >>> 0;
          a.graph.updateNodeSDR(dup.id, cloned);
        }
        a.graph.addNeighbor(dup, hub.id, hub.lbl, "assoc");
      }
    }

    // Seed protected & structured nodes that MUST NEVER be merged away
    const protA = a.graph.add("mdl_protected_axiom_alpha", 0.9, true);
    const protB = a.graph.add("mdl_protected_axiom_beta", 0.9, true);
    protA.flags |= FLAG_PROTECTED;
    protB.flags |= FLAG_PROTECTED;
    if (protA.sdr && protB.sdr) {
      a.graph.updateNodeSDR(protB.id, protA.sdr.clone());
    }

    const negA = a.graph.add("fact_negation:do:emit:radiation|", 0.85);
    const negB = a.graph.add("fact_negation:do:emit:radiation|vacuum", 0.85);
    if (negA.sdr && negB.sdr) {
      a.graph.updateNodeSDR(negB.id, negA.sdr.clone());
    }

    const nodesBeforeCompact = a.graph.nodes.size;
    const t0 = performance.now();
    let directStats = null;
    if (typeof a.graph.compactGraphMDL === "function") {
      directStats = a.graph.compactGraphMDL({ budgetMs: 3.5, sampleSize: 96, priorityIds: Array.from(a.graph.activeNodeSet || []) });
    } else {
      a.graph.compressGraph(96);
      await new Promise((r) => setTimeout(r, 150));
    }
    const latencyMs = Number((performance.now() - t0).toFixed(3));
    const nodesAfterCompact = a.graph.nodes.size;
    const fwAfterCompact = a.flywheelEngine.stepCycle();

    const poolAfter = SDR._pool ? SDR._pool.length : 0;

    return {
      nodesBeforeSeed,
      nodesBeforeCompact,
      nodesAfterCompact,
      compactedNodes: nodesBeforeCompact - nodesAfterCompact,
      latencyMs,
      directStats,
      totalMdlBitsSaved: a.graph.totalMdlBitsSaved ?? directStats?.mdlBitsSaved ?? 0,
      protectedPreserved: a.graph.nodes.has(protA.id) && a.graph.nodes.has(protB.id),
      structuredPreserved: a.graph.nodes.has(negA.id) && a.graph.nodes.has(negB.id),
      flywheelEntropyAfterCompact: fwAfterCompact.entropy,
      flywheelMdlBitsSaved: fwAfterCompact.mdlBitsSaved ?? 0,
      sdrPoolDelta: poolAfter - poolBefore,
    };
  });

  // Phase 3: Adversarial Multi-Wave Contradiction Feed (3 cycles: conflict -> spam -> partition -> retract/correct -> verify zero ratchet)
  const adversarialContradictionAudit = await page.evaluate(async () => {
    const a = window.Octopus;
    // Calibrate clean pre-conflict state
    const existingSummary = a.knowledge.getStructuredConflictSummary();
    a.cognition.metaReasoning();
    const hBaseline = Number((a.entropy ?? 0).toFixed(4));
    const fwBaseline = Number((a.flywheelEngine.stepCycle().entropy ?? 0).toFixed(4));

    const waveNames = ["alpha", "beta", "gamma"];
    const waveRecords = [];
    for (let wave = 0; wave < 3; wave++) {
      const sensorName = `zephyrite probe ${waveNames[wave]}`;
      const posStmt = `The ${sensorName} measures pressure in kilopascals.`;
      const negStmt = `The ${sensorName} does not measure pressure in kilopascals.`;
      const retractStmt = `Retract: ${negStmt}`;

      a.cognition.metaReasoning();
      const hBeforeWave = Number((a.entropy ?? 0).toFixed(4));
      const wBeforeWave = Number((a.thoughtSelector?.wisdomScore ?? 0).toFixed(4));

      await a.handleUser(posStmt);
      await a.handleUser(negStmt);
      a.cognition.metaReasoning();
      const hDuringConflict = Number((a.entropy ?? 0).toFixed(4));
      const fwDuringConflict = Number((a.flywheelEngine.stepCycle().entropy ?? 0).toFixed(4));
      const conflictsDuring = a.knowledge.getStructuredConflictSummary().totalConflicts;

      // Adversarial duplicate spam (must award +0 fake wisdom & +0 duplicate conflicts)
      const wPreSpam = Number((a.thoughtSelector?.wisdomScore ?? 0).toFixed(4));
      for (let s = 0; s < 5; s++) {
        await a.handleUser(negStmt);
        a.dialecticFlywheel.synthesizeContradiction(
          { statement: posStmt, context: "Lab A", confidence: 0.9 },
          { statement: negStmt, context: "Lab B", confidence: 0.9 },
          `AdversarialSpamWave${wave}`
        );
      }
      const wPostSpam = Number((a.thoughtSelector?.wisdomScore ?? 0).toFixed(4));
      const conflictsPostSpam = a.knowledge.getStructuredConflictSummary().totalConflicts;

      // Retract contradictory claim + run 2 stabilization cycles
      await a.handleUser(retractStmt);
      a.cognition.metaReasoning();
      const hAfterRetract1 = Number((a.entropy ?? 0).toFixed(4));
      const fwAfterRetract = Number((a.flywheelEngine.stepCycle().entropy ?? 0).toFixed(4));
      a.cognition.metaReasoning();
      const hAfterRetract2 = Number((a.entropy ?? 0).toFixed(4));
      const conflictsAfterRetract = a.knowledge.getStructuredConflictSummary().totalConflicts;

      waveRecords.push({
        wave,
        hBeforeWave,
        hDuringConflict,
        fwDuringConflict,
        conflictsDuring,
        spamWisdomDelta: Number((wPostSpam - wPreSpam).toFixed(4)),
        conflictsPostSpam,
        hAfterRetract1,
        hAfterRetract2,
        fwAfterRetract,
        conflictsAfterRetract,
        ratchetDelta: Number((hAfterRetract2 - hBeforeWave).toFixed(4)),
      });
    }

    // Verify Phase 637 Context-Partition Honesty contract explicitly
    const partSubj = `phase637_ab_probe_${Date.now()}`;
    await a.handleUser(`The ${partSubj} measures torque in newtons.`);
    await a.handleUser(`The ${partSubj} does not measure torque in newtons.`);
    const hPrePartition = Number((a.entropy ?? 0).toFixed(4));
    const wPrePartition = Number((a.thoughtSelector?.wisdomScore ?? 0).toFixed(4));
    const partRes = a.knowledge.reconcileStructuredConflict({
      subject: partSubj,
      verb: "measures",
      thesisObject: "torque",
      thesisContext: "rig A",
      antithesisObject: "torque",
      antithesisContext: "rig B",
      domain: "AbHonestyProbe",
    });
    const partSummary = a.knowledge.getStructuredConflictSummary();
    const retainedPartitioned = partSummary.conflicts.find((c) => c.subject === partSubj);
    const hPostPartition = Number((a.entropy ?? 0).toFixed(4));
    const wPostPartition = Number((a.thoughtSelector?.wisdomScore ?? 0).toFixed(4));

    // Clean up test conflict so browser DB stays clean if persistent
    await a.handleUser(`Retract: The ${partSubj} does not measure torque in newtons.`);

    return {
      initialStructuredConflicts: existingSummary.totalConflicts,
      hBaseline,
      fwBaseline,
      waves: waveRecords,
      finalEntropyAfterWaves: waveRecords[waveRecords.length - 1]?.hAfterRetract2 ?? hBaseline,
      maxWaveRatchetDelta: Math.max(...waveRecords.map((w) => w.ratchetDelta)),
      phase637Honesty: {
        resolutionStatus: partRes?.resolutionStatus,
        epistemicallyResolved: partRes?.epistemicallyResolved,
        retainedContextPartitioned: retainedPartitioned?.contextPartitioned === true,
        entropyDidNotFalseDrop: hPostPartition >= hPrePartition - 1e-6,
        wisdomDidNotFalseInflate: wPostPartition === wPrePartition,
      },
    };
  });

  await page.close();
  await browser.close();

  const allProseConclusions = cycleMetrics.thoughtConclusions.map((c) => c.conclusion);
  const danglingConclusionCount = allProseConclusions.filter((s) =>
    /\b(?:regarding|concerning|about|around|into|onto|upon)\s*(?:[.,:;!?"')\]]|$)/i.test(s)
  ).length;
  const clippedConclusionCount = allProseConclusions.filter((s) => /\s(?:[a-z]{1,2}|this\s+[a-z]+\s+[a-z]+)\."?$/i.test(s)).length;

  const distilledBadCount = cycleMetrics.distillChecks.filter((d) =>
    /(?:regarding|concerning|about|around|into|onto|upon|interconnected|with)$/i.test(d.distilled.trim())
  ).length;

  return {
    label,
    timestamp: new Date().toISOString(),
    appUrl: APP_URL,
    bootTimeMs,
    pageErrors,
    autonomousSamples,
    idleEntropyStats: summarizeSeries(cycleMetrics.idleEntropies),
    latencyStats: {
      thoughtChainP50Ms: percentile(cycleMetrics.thoughtLatenciesMs, 50),
      thoughtChainP95Ms: percentile(cycleMetrics.thoughtLatenciesMs, 95),
      thoughtChainP99Ms: percentile(cycleMetrics.thoughtLatenciesMs, 99),
      flywheelP50Ms: percentile(cycleMetrics.flywheelLatenciesMs, 50),
      flywheelP95Ms: percentile(cycleMetrics.flywheelLatenciesMs, 95),
      metaP50Ms: percentile(cycleMetrics.metaLatenciesMs, 50),
      metaP95Ms: percentile(cycleMetrics.metaLatenciesMs, 95),
    },
    nlgAudit: {
      mathDispatchesOnProseCount: cycleMetrics.mathDispatchesOnProse.length,
      mathDispatchesOnProseSamples: cycleMetrics.mathDispatchesOnProse.slice(0, 3),
      danglingConclusionCount,
      clippedConclusionCount,
      distilledBadCount,
      distillChecks: cycleMetrics.distillChecks,
      sampleConclusions: cycleMetrics.thoughtConclusions.slice(0, 4),
    },
    feedDomAudit,
    mdlCompactionAudit,
    adversarialContradictionAudit,
  };
}

function evaluateAbGates(baseline, candidate) {
  const bWaves = baseline.adversarialContradictionAudit;
  const cWaves = candidate.adversarialContradictionAudit;
  const cComp = candidate.mdlCompactionAudit;
  const bComp = baseline.mdlCompactionAudit;

  const gates = {
    zeroPageErrors: candidate.pageErrors.length === 0,
    idleEntropyStabilized: candidate.idleEntropyStats.range <= 0.005 || candidate.idleEntropyStats.range < baseline.idleEntropyStats.range,
    mdlCompactionSavedBits: cComp.totalMdlBitsSaved > 0 && cComp.totalMdlBitsSaved > (bComp.totalMdlBitsSaved || 0),
    mdlCompactedDuplicateNodes: cComp.compactedNodes >= 8 && cComp.compactedNodes > (bComp.compactedNodes || 0),
    mdlProtectedAndStructuredSafe: cComp.protectedPreserved === true && cComp.structuredPreserved === true,
    mdlBoundedLatency: cComp.latencyMs <= 15.0,
    flywheelLatencyImprovedOrBounded: candidate.latencyStats.flywheelP95Ms <= Math.max(2.0, baseline.latencyStats.flywheelP95Ms),
    conflictSpikesHonestly: cWaves.waves.every((w) => w.hDuringConflict > w.hBeforeWave + 0.03),
    conflictSpamZeroFakeWisdom: cWaves.waves.every((w) => w.spamWisdomDelta === 0 && w.conflictsPostSpam === w.conflictsDuring),
    zeroRatchetLockupAcrossWaves: cWaves.maxWaveRatchetDelta <= 0.01 && cWaves.finalEntropyAfterWaves < 0.45 && (bWaves.finalEntropyAfterWaves >= 0.45 || cWaves.finalEntropyAfterWaves < bWaves.finalEntropyAfterWaves),
    phase637ContextPartitionHonestyPreserved:
      cWaves.phase637Honesty.resolutionStatus === "CONTEXT_PARTITIONED" &&
      cWaves.phase637Honesty.epistemicallyResolved === false &&
      cWaves.phase637Honesty.retainedContextPartitioned === true &&
      cWaves.phase637Honesty.entropyDidNotFalseDrop === true &&
      cWaves.phase637Honesty.wisdomDidNotFalseInflate === true,
    nlgZeroDanglingPrepositions: candidate.nlgAudit.danglingConclusionCount === 0 && candidate.nlgAudit.distilledBadCount === 0 && candidate.feedDomAudit.danglingPrepositionCount === 0,
    nlgZeroClippedFragments: candidate.nlgAudit.clippedConclusionCount === 0 && candidate.feedDomAudit.clippedFragmentCount === 0,
    nlgZeroMathOnProse: candidate.nlgAudit.mathDispatchesOnProseCount === 0,
    feedRepetitionReduced: candidate.feedDomAudit.repetitionRatio < baseline.feedDomAudit.repetitionRatio,
  };

  const failedGates = Object.entries(gates).filter(([, ok]) => !ok).map(([k]) => k);
  return {
    passed: failedGates.length === 0,
    failedGates,
    gates,
    deltas: {
      mdlBitsSavedDelta: (cComp.totalMdlBitsSaved || 0) - (bComp.totalMdlBitsSaved || 0),
      compactedNodesDelta: (cComp.compactedNodes || 0) - (bComp.compactedNodes || 0),
      idleEntropyRangeDelta: Number((candidate.idleEntropyStats.range - baseline.idleEntropyStats.range).toFixed(4)),
      finalWaveEntropyDelta: Number((cWaves.finalEntropyAfterWaves - bWaves.finalEntropyAfterWaves).toFixed(4)),
      flywheelP95MsDelta: Number((candidate.latencyStats.flywheelP95Ms - baseline.latencyStats.flywheelP95Ms).toFixed(3)),
      feedRepetitionDelta: Number((candidate.feedDomAudit.repetitionRatio - baseline.feedDomAudit.repetitionRatio).toFixed(4)),
      mathOnProseDelta: candidate.nlgAudit.mathDispatchesOnProseCount - baseline.nlgAudit.mathDispatchesOnProseCount,
    },
  };
}

fs.mkdirSync(path.dirname(BASELINE_OUT), { recursive: true });
fs.mkdirSync(path.dirname(AB_OUT), { recursive: true });

if (modeArg === "baseline") {
  const baseline = await probeLiveBrowser("baseline");
  fs.writeFileSync(BASELINE_OUT, JSON.stringify(baseline, null, 2));
  console.log(JSON.stringify({ mode: "baseline", savedTo: BASELINE_OUT, summary: {
    bootTimeMs: baseline.bootTimeMs,
    idleEntropyStats: baseline.idleEntropyStats,
    latencyStats: baseline.latencyStats,
    nlgAudit: baseline.nlgAudit,
    feedDomAudit: { ...baseline.feedDomAudit, sampleLines: undefined },
    mdlCompactionAudit: baseline.mdlCompactionAudit,
    adversarialContradictionAudit: baseline.adversarialContradictionAudit,
  } }, null, 2));
} else {
  if (!fs.existsSync(BASELINE_OUT)) {
    throw new Error(`Missing baseline artifact at ${BASELINE_OUT}. Run with --mode=baseline before modifying src/.`);
  }
  const baseline = JSON.parse(fs.readFileSync(BASELINE_OUT, "utf8"));
  const candidate = await probeLiveBrowser("candidate");
  const ab = evaluateAbGates(baseline, candidate);
  const report = {
    baselineTimestamp: baseline.timestamp,
    candidateTimestamp: candidate.timestamp,
    ab,
    baseline,
    candidate,
  };
  fs.writeFileSync(AB_OUT, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    mode: "candidate",
    savedTo: AB_OUT,
    passed: ab.passed,
    failedGates: ab.failedGates,
    gates: ab.gates,
    deltas: ab.deltas,
    candidateLatency: candidate.latencyStats,
    candidateMdl: candidate.mdlCompactionAudit,
    candidateWaves: candidate.adversarialContradictionAudit,
    candidateFeed: { ...candidate.feedDomAudit, sampleLines: undefined },
  }, null, 2));
  if (!ab.passed) {
    process.exitCode = 1;
  }
}
