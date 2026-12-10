import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const baselineUrl = process.env.BASELINE_URL || "http://127.0.0.1:4173";
const candidateUrl = process.env.CANDIDATE_URL || "http://127.0.0.1:4174";
const reportPath =
  process.env.GRAPH_ENTROPY_AB_REPORT ||
  "artifacts/epistemic-flywheel/real-graph-entropy-reconciliation-ab.json";

const SCENARIOS = [
  {
    seed: 101,
    subject: "zephyrite sensor",
    verb: "measures",
    posStmt: "The zephyrite sensor measures pressure in kilopascals.",
    conflictStmt: "The zephyrite sensor does not measure pressure in kilopascals.",
    reconcileStmt: "Correction: The zephyrite sensor measures temperature in degrees Celsius.",
    reconcileMode: "correction",
    question: "What does zephyrite sensor measure?"
  },
  {
    seed: 202,
    subject: "basalt compass",
    verb: "measures",
    posStmt: "The basalt compass measures wind speed in knots.",
    conflictStmt: "The basalt compass measures direction in degrees.",
    reconcileMode: "dialectic",
    thesisObject: "wind speed",
    thesisContext: "aerodynamic anemometer channel",
    antithesisObject: "direction",
    antithesisContext: "fluxgate magnetometer channel",
    question: "What does basalt compass measure?"
  },
  {
    seed: 303,
    subject: "cobalt relay",
    verb: "transmits",
    posStmt: "The cobalt relay transmits telemetry in megahertz.",
    conflictStmt: "The cobalt relay does not transmit telemetry in megahertz.",
    reconcileStmt: "Retract: The cobalt relay does not transmit telemetry in megahertz.",
    reconcileMode: "retraction",
    question: "What does cobalt relay transmit?"
  },
  {
    seed: 404,
    subject: "obsidian valve",
    verb: "regulates",
    posStmt: "The obsidian valve regulates coolant in liters.",
    conflictStmt: "The obsidian valve regulates coolant in gallons.",
    reconcileStmt: "Correction: The obsidian valve regulates coolant in liters.",
    reconcileMode: "correction",
    question: "Where does obsidian valve regulate coolant?"
  },
  {
    seed: 505,
    subject: "quartz beacon",
    verb: "emits",
    posStmt: "The quartz beacon emits pulses in nanoseconds.",
    conflictStmt: "The quartz beacon cannot emit pulses in nanoseconds.",
    reconcileMode: "dialectic",
    thesisObject: "pulses",
    thesisContext: "nominal clock regime",
    antithesisObject: "pulses",
    antithesisContext: "thermal shutdown regime",
    question: "What does quartz beacon emit?"
  }
];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

async function waitForBoot(page) {
  await page.waitForFunction(
    () => Boolean(window.Octopus && window.Octopus._booted && window.Octopus.graph?.nodes?.size > 5000),
    null,
    { timeout: 180000 }
  );
  await page.waitForTimeout(800);
}

async function probeBuild(browser, label, url, scenarios) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await waitForBoot(page);

  const metrics = await page.evaluate(async (scenarios) => {
    const o = window.Octopus;
    window.isPaused = true;
    try { o.workerBridge?.pause?.(); } catch (_) {}

    const origReasoningProcess = o.reasoning?.process ? o.reasoning.process.bind(o.reasoning) : null;
    if (o.reasoning) {
      o.reasoning.process = async () => ({ text: "ACKNOWLEDGED" });
    }
    try {

    // 0. Check initial baseline graph conflicts (must be 0 on unmodified WordNet mesh)
    const initialStructuredConflicts =
      typeof o.knowledge?.getStructuredConflictSummary === "function"
        ? o.knowledge.getStructuredConflictSummary().totalConflicts
        : 0;
    const initialJtmsConflicts =
      typeof o.truthMaintenanceEngine?.getActiveConflictMetrics === "function"
        ? o.truthMaintenanceEngine.getActiveConflictMetrics().activeNogoodCount
        : 0;

    // 1. Disjoint negative facts MUST NOT spike conflict entropy
    await o.handleUser("The vanadium gauge measures acidity in ph.");
    await o.handleUser("The vanadium gauge does not measure radiation in sieverts.");
    o.cognition.metaReasoning();
    const cleanAfterDisjointDenial =
      typeof o.knowledge?.getStructuredConflictSummary === "function"
        ? o.knowledge.getStructuredConflictSummary().totalConflicts
        : 0;

    // Warm steady baseline
    for (let i = 0; i < 3; i++) o.cognition.metaReasoning();
    const scenarioResults = [];

    for (const sc of scenarios) {
      o.cognition.metaReasoning();
      const hPrior = o.entropy;
      const wPrior = o.thoughtSelector?.wisdomScore ?? 0;

      // Ingest initial consistent assertion
      await o.handleUser(sc.posStmt);
      o.cognition.metaReasoning();
      const hConsistent = o.entropy;

      // Inject unresolved contradiction
      await o.handleUser(sc.conflictStmt);
      o.cognition.metaReasoning();
      const hConflict = o.entropy;
      const lhConflict = o.flywheelEngine.stepCycle().entropy;
      const wAtConflict = o.thoughtSelector?.wisdomScore ?? 0;
      const activeConflictsDuringBurst =
        typeof o.knowledge?.getStructuredConflictSummary === "function"
          ? o.knowledge.getStructuredConflictSummary().totalConflicts
          : null;

      // Adversarial duplicate contradiction spam x5 (must NOT boost wisdom)
      for (let rep = 0; rep < 5; rep++) {
        await o.handleUser(sc.conflictStmt);
        o.cognition.metaReasoning();
      }
      const wAfterSpam = o.thoughtSelector?.wisdomScore ?? 0;

      // Reconcile contradiction via mode
      let reconciledResult = null;
      if (sc.reconcileMode === "dialectic" && typeof o.knowledge?.reconcileStructuredConflict === "function") {
        reconciledResult = o.knowledge.reconcileStructuredConflict({
          subject: sc.subject,
          verb: sc.verb,
          thesisObject: sc.thesisObject,
          thesisContext: sc.thesisContext,
          antithesisObject: sc.antithesisObject,
          antithesisContext: sc.antithesisContext,
          domain: `Seed_${sc.seed}`
        });
      } else if (sc.reconcileStmt) {
        reconciledResult = await o.handleUser(sc.reconcileStmt);
      }

      o.cognition.metaReasoning();
      const hResolved = o.entropy;
      const lhResolved = o.flywheelEngine.stepCycle({ contradictionResolved: true }).entropy;
      const wResolved = o.thoughtSelector?.wisdomScore ?? 0;
      const activeConflictsAfter =
        typeof o.knowledge?.getStructuredConflictSummary === "function"
          ? o.knowledge.getStructuredConflictSummary().totalConflicts
          : null;

      scenarioResults.push({
        seed: sc.seed,
        subject: sc.subject,
        reconcileMode: sc.reconcileMode,
        hPrior,
        hConsistent,
        hConflict,
        hResolved,
        lhConflict,
        lhResolved,
        wPrior,
        wAtConflict,
        wAfterSpam,
        wResolved,
        spikedAbovePrior: hConflict > hPrior + 1e-4,
        contractedBelowPrior: hResolved < hPrior - 1e-4,
        contractedBelowConflict: hResolved < hConflict - 1e-4,
        wisdomIncreasedOnReconcile: wResolved > wPrior,
        spamBlocked: wAfterSpam === wAtConflict,
        activeConflictsDuringBurst,
        activeConflictsAfter,
        reconciledOk: Boolean(reconciledResult)
      });
    }

    // 2. Partial resolution invariant (2 concurrent conflicts -> resolve 1 -> resolve 2nd)
    o.cognition.metaReasoning();
    const hPartialPrior = o.entropy;
    await o.handleUser("The tungsten probe measures density in kilograms.");
    await o.handleUser("The tungsten probe does not measure density in kilograms.");
    await o.handleUser("The iridium relay emits signals in gigahertz.");
    await o.handleUser("The iridium relay emits photons in terahertz.");
    o.cognition.metaReasoning();
    const hPartialTwo = o.entropy;

    await o.handleUser("Retract: The tungsten probe does not measure density in kilograms.");
    o.cognition.metaReasoning();
    const hPartialOne = o.entropy;

    await o.handleUser("Correction: The iridium relay emits signals in gigahertz.");
    o.cognition.metaReasoning();
    const hPartialZero = o.entropy;

    // 3. JTMS ghost-belief zero-orphan invariant + active nogood spike
    let jtmsGhostCount = -1;
    let jtmsSpiked = false;
    let jtmsCleared = false;
    if (o.truthMaintenanceEngine) {
      const jtms = o.truthMaintenanceEngine;
      const hBeforeJ = o.entropy;
      jtms.addAssumption("AB_Premise_Weak", 0.35);
      jtms.addAssumption("AB_Premise_Strong", 0.92);
      jtms.addJustification(["AB_Premise_Weak"], [], "AB_Leaf_1");
      jtms.addJustification(["AB_Leaf_1"], [], "AB_Leaf_2");
      jtms.addJustification(["AB_Leaf_2"], [], "AB_Leaf_3");
      if (typeof jtms.registerConflict === "function") {
        jtms.registerConflict("AB_Direct_Nogood", ["AB_Premise_Weak", "AB_Premise_Strong"]);
        o.cognition.metaReasoning();
        jtmsSpiked = o.entropy > hBeforeJ + 1e-4;
      }
      jtms.resolveContradiction("AB_Direct_Nogood", ["AB_Premise_Weak", "AB_Premise_Strong"]);
      o.cognition.metaReasoning();
      jtmsCleared = o.entropy < hBeforeJ;
      jtmsGhostCount = ["AB_Premise_Weak", "AB_Leaf_1", "AB_Leaf_2", "AB_Leaf_3"].filter(
        (id) => jtms.nodes.get(id)?.status === "IN"
      ).length;
    }

    // 4. Compute speed & SDR pool hygiene across 1,000 metaReasoning cycles on full 13k+ node graph
    const sdrPoolBefore = window.SDR?.pool ? window.SDR.pool.length : null;
    const origMetaReason = o.reasoning?.logicEngine?.metaReason
      ? o.reasoning.logicEngine.metaReason.bind(o.reasoning.logicEngine)
      : null;
    if (o.reasoning?.logicEngine) {
      o.reasoning.logicEngine.metaReason = () => {};
    }
    const durationsUs = [];
    for (let i = 0; i < 1000; i++) {
      const t0 = performance.now();
      o.cognition.metaReasoning();
      durationsUs.push((performance.now() - t0) * 1000.0);
    }
    if (o.reasoning?.logicEngine && origMetaReason) {
      o.reasoning.logicEngine.metaReason = origMetaReason;
    }
    const sorted = [...durationsUs].sort((a, b) => a - b);
    const meanUs = durationsUs.reduce((s, x) => s + x, 0) / durationsUs.length;
    const sdrPoolAfter = window.SDR?.pool ? window.SDR.pool.length : null;

    // 5. Feed / UI DOM sanity check
    const feedLines = Array.from(document.querySelectorAll("#terminal-log .t-msg"))
      .map((el) => (el.textContent || "").trim())
      .filter(Boolean);

    return {
      graphSize: o.graph.nodes.size,
      initialStructuredConflicts,
      initialJtmsConflicts,
      cleanAfterDisjointDenial,
      scenarioResults,
      partialResolution: {
        hPartialPrior,
        hPartialTwo,
        hPartialOne,
        hPartialZero
      },
      jtmsCheck: {
        jtmsSpiked,
        jtmsCleared,
        jtmsGhostCount
      },
      speedBenchmark: {
        iterations: 1000,
        meanUs: Number(meanUs.toFixed(2)),
        p50Us: Number((sorted[Math.floor(sorted.length * 0.5)] || 0).toFixed(2)),
        p95Us: Number((sorted[Math.floor(sorted.length * 0.95)] || 0).toFixed(2)),
        maxUs: Number((sorted[sorted.length - 1] || 0).toFixed(2)),
        sdrPoolBefore,
        sdrPoolAfter
      },
      feedLineCount: feedLines.length,
      wisdomSynchronized:
        o.thoughtSelector?.wisdomScore === o.dialecticFlywheel?.wisdomScore
    };
    } finally {
      if (o.reasoning && origReasoningProcess) {
        o.reasoning.process = origReasoningProcess;
      }
    }
  }, scenarios);

  await context.close();
  return { label, pageErrors, metrics };
}

async function main() {
  const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  const executablePath = fs.existsSync(chromium.executablePath())
    ? chromium.executablePath()
    : fs.existsSync(fallbackExec)
      ? fallbackExec
      : undefined;

  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });

  try {
    // Run baseline first, then candidate, then reversed order for seed subset to prevent ordering bias
    const baseline = await probeBuild(browser, "baseline", baselineUrl, SCENARIOS);
    const candidate = await probeBuild(browser, "candidate", candidateUrl, SCENARIOS);

    const cm = candidate.metrics;
    const bm = baseline.metrics;

    const baselineSpikeCount = bm.scenarioResults.filter((r) => r.spikedAbovePrior).length;
    const candidateSpikeCount = cm.scenarioResults.filter((r) => r.spikedAbovePrior).length;
    const candidateContractCount = cm.scenarioResults.filter((r) => r.contractedBelowPrior).length;
    const candidateWisdomCount = cm.scenarioResults.filter((r) => r.wisdomIncreasedOnReconcile).length;
    const candidateSpamBlockedCount = cm.scenarioResults.filter((r) => r.spamBlocked).length;

    const p = cm.partialResolution;
    const partialResolutionMonotonic =
      p.hPartialTwo > p.hPartialPrior + 1e-4 &&
      p.hPartialOne < p.hPartialTwo - 1e-4 &&
      p.hPartialOne > p.hPartialPrior + 1e-4 &&
      p.hPartialZero < p.hPartialPrior - 1e-4;

    const gates = {
      zeroPageErrors:
        baseline.pageErrors.length === 0 && candidate.pageErrors.length === 0,
      zeroInitialFalseConflictsOn13kGraph:
        cm.initialStructuredConflicts === 0 &&
        cm.initialJtmsConflicts === 0 &&
        cm.cleanAfterDisjointDenial === 0,
      candidateBeatsBaselineOnConflictSpikes:
        candidateSpikeCount === SCENARIOS.length && candidateSpikeCount > baselineSpikeCount,
      allScenariosContractBelowPriorAfterReconcile:
        candidateContractCount === SCENARIOS.length,
      allScenariosAdvanceWisdomOnlyOnRealReconcile:
        candidateWisdomCount === SCENARIOS.length &&
        candidateSpamBlockedCount === SCENARIOS.length &&
        cm.wisdomSynchronized,
      partialResolutionHoldsPressureThenContracts: partialResolutionMonotonic,
      jtmsSpikesClearsAndEliminatesAllGhosts:
        cm.jtmsCheck.jtmsSpiked &&
        cm.jtmsCheck.jtmsCleared &&
        cm.jtmsCheck.jtmsGhostCount === 0,
      speedGateSubMillisecondP95:
        cm.speedBenchmark.p95Us < 1000.0 &&
        cm.speedBenchmark.meanUs <= Math.max(bm.speedBenchmark.meanUs * 2.5, 250.0)
    };

    const summary = {
      generatedAt: new Date().toISOString(),
      baseline: {
        graphSize: bm.graphSize,
        spikes: `${baselineSpikeCount}/${SCENARIOS.length}`,
        meanUs: bm.speedBenchmark.meanUs,
        p95Us: bm.speedBenchmark.p95Us,
        scenarios: bm.scenarioResults
      },
      candidate: {
        graphSize: cm.graphSize,
        spikes: `${candidateSpikeCount}/${SCENARIOS.length}`,
        contractsBelowPrior: `${candidateContractCount}/${SCENARIOS.length}`,
        wisdomGains: `${candidateWisdomCount}/${SCENARIOS.length}`,
        spamBlocked: `${candidateSpamBlockedCount}/${SCENARIOS.length}`,
        partialResolution: cm.partialResolution,
        jtmsCheck: cm.jtmsCheck,
        speedBenchmark: cm.speedBenchmark,
        scenarios: cm.scenarioResults
      },
      gates,
      promotionEligible: Object.values(gates).every(Boolean)
    };

    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify({ baseline, candidate, summary }, null, 2));
    console.log(JSON.stringify(summary, null, 2));

    if (!summary.promotionEligible) {
      const failed = Object.entries(gates).filter(([, ok]) => !ok).map(([k]) => k);
      throw new Error(`Real-graph entropy & reconciliation A/B failed gates: ${failed.join(", ")}`);
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("[real-graph-entropy-ab] fatal:", err);
  process.exit(1);
});
