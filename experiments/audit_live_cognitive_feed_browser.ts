import { chromium } from "playwright";
import fs from "node:fs";

interface AuditMetrics {
  bootTimeMs: number;
  pageErrors: string[];
  terminalLineCount: number;
  uniqueTerminalLines: number;
  repetitionRatio: number;
  dialogueReplies: string[];
  sampleTerminalLines: string[];
  entropySeries: number[];
  coherenceSeries: number[];
  agentWisdomSeries: number[];
  flywheelBefore: any;
  flywheelAfterDuplicateStress: any;
  longHorizonBefore: any;
  longHorizonAfterIdleStress: any;
  bimodalContradictionAudit: {
    unimodalCollapseMean: number;
    collapseErrorFromTrueModes: number;
    entropyAfterUnimodalCollapse: string;
  };
  labCard85Status: string;
}

async function runLiveBrowserAudit(): Promise<void> {
  const baseUrl = process.env.LOCAL_APP_URL || "http://localhost:3000";
  const tBoot0 = performance.now();

  const defaultExec = chromium.executablePath();
  const fallbackExec = "/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell";
  const executablePath = fs.existsSync(defaultExec)
    ? defaultExec
    : (fs.existsSync(fallbackExec) ? fallbackExec : undefined);

  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (!txt.includes("WebSocket") && !txt.includes("ERR_CONNECTION_REFUSED")) {
        pageErrors.push(`console.error: ${txt}`);
      }
    }
  });

  console.log(`[Audit] Navigating to ${baseUrl}/ ...`);
  await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  console.log(`[Audit] Loaded URL=${page.url()} Title="${await page.title()}"`);

  await page.waitForFunction(
    () => Boolean((window as any).Octopus && (window as any).Octopus.thoughtChain && (window as any).Octopus.cognition),
    null,
    { timeout: 45000 }
  );
  const bootTimeMs = Number((performance.now() - tBoot0).toFixed(1));
  console.log(`[Audit] window.Octopus booted in ${bootTimeMs} ms`);

  // Sample baseline scalars across initial autonomous cycles + trigger thoughtChain & handleUser with contradictory evidence
  const entropySeries: number[] = [];
  const coherenceSeries: number[] = [];
  const agentWisdomSeries: number[] = [];

  for (let s = 0; s < 5; s++) {
    const snap = await page.evaluate(() => {
      const o = (window as any).Octopus;
      return {
        entropy: Number((o.entropy ?? 0).toFixed(4)),
        coherence: Number((o.coherence ?? 0).toFixed(4)),
        wisdom: Number((o.wisdomScore ?? 0).toFixed(2)),
      };
    });
    entropySeries.push(snap.entropy);
    coherenceSeries.push(snap.coherence);
    agentWisdomSeries.push(snap.wisdom);
    await page.waitForTimeout(1000);
  }

  // Feed genuine contradictory statements via handleUser & autonomous thoughtChain
  const dialogueInputs = [
    "Redundant telemetry channels always reduce sensor uncertainty.",
    "However, conflicting uncalibrated sensors split probability into opposite extremes and increase decision error.",
    "How should an autonomous mind reconcile contradictory sensor evidence without losing truth?",
    "Explain adaptive variance reduction and what is convergence",
    "Can rare transitions be sampled without bias?",
    "Define causality and mechanism",
    "What happens when system dynamics bifurcate under stress?",
    "Explain continuous consistency flow, and clarify why its tangent reduces variance.",
    "How do sparse invariants evolve under stress, and why do they preserve stability?",
    "Why does trigonometric parameterization eliminate singularity? Confirm the boundary limit.",
  ];

  const dialogueReplies: string[] = [];
  for (const input of dialogueInputs) {
    const reply = await page.evaluate(async (promptText: string) => {
      const o = (window as any).Octopus;
      const res = await o.handleUser(promptText);
      if (o.thoughtChain && typeof o.thoughtChain.stepContinuousThoughtLoop === "function") {
        await o.thoughtChain.stepContinuousThoughtLoop();
      }
      if (o.cognition && typeof o.cognition.metaReasoning === "function") {
        o.cognition.metaReasoning();
      }
      return String(res || "");
    }, input);
    dialogueReplies.push(reply);
    const snap = await page.evaluate(() => {
      const o = (window as any).Octopus;
      return {
        entropy: Number((o.entropy ?? 0).toFixed(4)),
        coherence: Number((o.coherence ?? 0).toFixed(4)),
        wisdom: Number((o.wisdomScore ?? 0).toFixed(2)),
      };
    });
    entropySeries.push(snap.entropy);
    coherenceSeries.push(snap.coherence);
    agentWisdomSeries.push(snap.wisdom);
  }

  // Flush decoupled UI queue before inspecting live DOM feed
  await page.waitForTimeout(500);
  console.log(`[Audit] Dialogue + feed warm-up complete (${(performance.now() - tBoot0).toFixed(0)} ms elapsed)`);

  const feedAudit = await page.evaluate(() => {
    const termNodes = Array.from(document.querySelectorAll("#terminal-log .t-msg"));
    const lines = termNodes.map((n) => (n.textContent || "").trim()).filter(Boolean);
    const dlgNodes = Array.from(document.querySelectorAll("#dialogue-log .msg-body"));
    const dlgLines = dlgNodes.map((n) => (n.textContent || "").trim()).filter(Boolean);

    // Measure normalized structural uniqueness (strip dynamic numbers/timestamps to spot formulaic loops)
    const normSet = new Set(
      lines.map((s) => s.replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase())
    );

    const o = (window as any).Octopus;
    const flywheelBefore = o.dialecticFlywheel ? o.dialecticFlywheel.getTelemetry() : null;

    // Stress test: pass IDENTICAL paradox 5 times (must block duplicates after 1st resolution -> +0 spam wisdom)
    const dupThesis = { statement: "Signal lies at +2.0", context: "Channel A", confidence: 0.9 };
    const dupAnti = { statement: "Signal lies at -2.0", context: "Channel B", confidence: 0.9 };
    const flywheelErrors: string[] = [];
    if (o.dialecticFlywheel) {
      for (let i = 0; i < 5; i++) {
        try {
          o.dialecticFlywheel.synthesizeContradiction(dupThesis, dupAnti, "AdversarialDup");
        } catch (err: any) {
          flywheelErrors.push(err?.message || String(err));
        }
      }
    }
    const flywheelAfterDuplicateStress = o.dialecticFlywheel ? o.dialecticFlywheel.getTelemetry() : null;

    const longHorizonBefore = o.flywheelEngine ? o.flywheelEngine.getTelemetry() : null;
    if (o.flywheelEngine) {
      for (let i = 0; i < 5; i++) {
        try {
          o.flywheelEngine.stepCycle();
        } catch (err: any) {
          flywheelErrors.push(err?.message || String(err));
        }
      }
    }
    const longHorizonAfterIdleStress = o.flywheelEngine ? o.flywheelEngine.getTelemetry() : null;

    // Evaluate mounted SMC engine under bimodal contradictory observations y = x^2 = 4 (x in {-2, +2})
    const multimodalSamples = [-2.05, -1.95, 1.98, 2.02];
    const unimodalMean = multimodalSamples.reduce((a, b) => a + b, 0) / multimodalSamples.length;
    const distToNearestMode = Math.min(Math.abs(unimodalMean - 2.0), Math.abs(unimodalMean + 2.0));
    const smcBimodalEval = o.smc && typeof o.smc.evaluateContradictoryModes === "function"
      ? o.smc.evaluateContradictoryModes([4.0, 4.1, 3.9, 4.05], 0.25)
      : null;

    // Evaluate mounted IMM-RBPF engine across calm cruise -> abrupt maneuver -> calm return
    const switchingObs = [
      0.1, 1.05, 2.0, 3.05, 4.0, 5.0,
      6.45, 8.85, 12.2, 16.5, 21.7, 27.8,
      32.9, 38.0, 43.1, 48.2, 53.3, 58.4
    ];
    const immSwitchEval = o.imm && typeof o.imm.evaluateSwitchingStream === "function"
      ? o.imm.evaluateSwitchingStream(switchingObs, { R: 0.36 })
      : null;
    const immFlareVeto = o.imm && typeof o.imm.quarantineFlare === "function"
      ? o.imm.quarantineFlare({ R: -0.5 })
      : null;

    // Evaluate mounted SVGD Variational Bayes engine under bimodal non-Gaussian target
    const svgdEval = o.svgd && typeof o.svgd.evaluateNonGaussianPosterior === "function"
      ? o.svgd.evaluateNonGaussianPosterior({ steps: 60, peakRadius: 2.0 })
      : null;
    const svgdFlareVeto = o.svgd && typeof o.svgd.quarantineFlare === "function"
      ? o.svgd.quarantineFlare({ particles: new Float64Array([1.0, 1.0, 1.0, 1.0]), grads: new Float64Array([0, 0, 0, 0]), N: 4, stepSize: 0.2 })
      : null;

    // Evaluate mounted Symplectic HMC + NUTS engine under correlated 8D narrow-valley target (rho=0.98)
    const hmcEval = o.hmc && typeof o.hmc.evaluateCorrelatedPosterior === "function"
      ? o.hmc.evaluateCorrelatedPosterior({ rho: 0.98, nDraw: 180, burn: 60 })
      : null;
    const hmcFlareVeto = o.hmc && typeof o.hmc.quarantineFlare === "function"
      ? o.hmc.quarantineFlare({ deltaHam: 2450.0, eps: -0.05 })
      : null;

    // Evaluate mounted HMC + NUTS & Phase 724 Exact Cholesky Elliptical Slice Sampler (ESS)
    const essEval = o.ess && typeof o.ess.evaluateCorrelatedPriorPosterior === "function"
      ? o.ess.evaluateCorrelatedPriorPosterior({ rho: 0.96, nDraw: 220, burn: 60 })
      : null;
    const essFlareVeto = o.ess && typeof o.ess.quarantineFlare === "function"
      ? o.ess.quarantineFlare({ dim: 2, sigma: new Float64Array([1.0, 1.5, 1.5, 1.0]) })
      : null;

    // Evaluate mounted Phase 725 SoftAbs Fisher Metric Riemann Manifold HMC (RMHMC)
    const rmhmcEval = o.rmhmc && typeof o.rmhmc.evaluateCurvedFunnelPosterior === "function"
      ? o.rmhmc.evaluateCurvedFunnelPosterior({ sv: 2.0, alpha: 2.5, nDraw: 200, burn: 50 })
      : null;
    const rmhmcFlareVeto = o.rmhmc && typeof o.rmhmc.quarantineFlare === "function"
      ? o.rmhmc.quarantineFlare({ dim: 2, alpha: -1.0 })
      : null;

    // Evaluate mounted Phase 726 Non-Reversible EO PT-HMC & Meng-Wong Bridge Sampler
    const ptHmcEval = o.ptHmc && typeof o.ptHmc.evaluateMultimodalBarrierPosterior === "function"
      ? o.ptHmc.evaluateMultimodalBarrierPosterior({ mu: 3.5, nDraw: 600, burn: 150 })
      : null;
    const ptHmcFlareVeto = o.ptHmc && typeof o.ptHmc.quarantineFlare === "function"
      ? o.ptHmc.quarantineFlare({ M: 4, D: 2, betas: new Float64Array([1.0, 0.25, 0.55, 0.1]) })
      : null;

    // Evaluate mounted Phase 727 Geometric Beta-Ladder Jarzynski AIS Engine
    const aisEval = o.ais && typeof o.ais.evaluateAnnealedShiftedPosterior === "function"
      ? o.ais.evaluateAnnealedShiftedPosterior({ mu: 3.6, sx: 0.26, sy: 0.35, nTraj: 320, K: 88 })
      : null;
    const aisFlareVeto = o.ais && typeof o.ais.quarantineFlare === "function"
      ? o.ais.quarantineFlare({ K: 4, D: 2, betas: new Float64Array([0.0, 0.7, 0.3, 0.9, 1.0]) })
      : null;

    // Evaluate mounted Phase 728 Harmonic Umbrella Sampling & MBAR Thermodynamic Integration Engine
    const mbarEval = o.mbar && typeof o.mbar.evaluateHighBarrierPMF === "function"
      ? o.mbar.evaluateHighBarrierPMF({ nKeepPerWin: 360 })
      : null;
    const mbarFlareVeto = o.mbar && typeof o.mbar.quarantineFlare === "function"
      ? o.mbar.quarantineFlare({ M: 4, centers: new Float64Array([-2.4, 0.8, 0.8, 2.4]), kappas: new Float64Array([40, 40, 40, 40]) })
      : null;

    // Evaluate mounted Phase 729 Adaptive-Bias Well-Tempered Metadynamics & Wang-Landau Engine
    const metadEval = o.metad && typeof o.metad.verifyFESAndWangLandau === "function"
      ? o.metad.verifyFESAndWangLandau()
      : null;
    const metadFlareVeto = o.metad && typeof o.metad.quarantineFlare === "function"
      ? o.metad.quarantineFlare({ gamma: 0.9, w0: 8.5, grad: Number.NaN })
      : null;

    // Evaluate mounted Phase 730 OPES Compressed KDE & ABF Mean-Force Engine
    const opesEval = o.opes && typeof o.opes.verifyDualFESAndCompression === "function"
      ? o.opes.verifyDualFESAndCompression()
      : null;
    const opesFlareVeto = o.opes && typeof o.opes.quarantineFlare === "function"
      ? o.opes.quarantineFlare({ gamma: 0.9, barrierCapDE: 0.0, grad: Number.NaN })
      : null;

    // Evaluate mounted Phase 731 MFEP Discrete String Method & q=0.5 Committor Engine
    const mfepEval = o.mfep && typeof o.mfep.verifyStringAndCommittor === "function"
      ? o.mfep.verifyStringAndCommittor()
      : null;
    const mfepFlareVeto = o.mfep && typeof o.mfep.quarantineFlare === "function"
      ? o.mfep.quarantineFlare({ bx: -1.64, by: -0.15 })
      : null;

    // Evaluate mounted Phase 732 Aimless-Shooting TPS & Bennett-Chandler Reactive Flux Engine
    const tpsEval = o.tps && typeof o.tps.verifyTPSAndReactiveFlux === "function"
      ? o.tps.verifyTPSAndReactiveFlux()
      : null;
    const tpsRateAB = o.tps && typeof o.tps.evaluateRateConstantsAB === "function"
      ? o.tps.evaluateRateConstantsAB({ nSeeds: 3, nFluxTraj: 1800, nTPSShoot: 400, nBFSteps: 650000 })
      : null;
    const tpsFlareVeto = o.tps && typeof o.tps.quarantineFlare === "function"
      ? o.tps.quarantineFlare({ trials: 500 })
      : null;

    // Evaluate mounted Phase 733 Direct-Interface Branched Forward Flux Sampling (FFS) Engine
    const ffsEval = o.ffs && typeof o.ffs.verifyFFSAndNonEqCurl === "function"
      ? o.ffs.verifyFFSAndNonEqCurl()
      : null;
    const ffsRateAB = o.ffs && typeof o.ffs.evaluateEqualComputeAB === "function"
      ? o.ffs.evaluateEqualComputeAB({ nSeeds: 3, nBFSteps: 22000000 })
      : null;
    const ffsFlareVeto = o.ffs && typeof o.ffs.quarantineFlare === "function"
      ? o.ffs.quarantineFlare({ trials: 500 })
      : null;

    // Evaluate mounted Phase 734 Exact Voronoi Milestoning & TIS Engine
    const milestoningEval = o.milestoning && typeof o.milestoning.evaluateContinuousMilestoning === "function"
      ? o.milestoning.evaluateContinuousMilestoning({ nIters: 5, nBurn: 3, nSegBase: 750 })
      : null;
    const milestoningRateAB = o.milestoning && typeof o.milestoning.evaluateEqualComputeAB === "function"
      ? o.milestoning.evaluateEqualComputeAB({ nSeeds: 3, nIters: 5, nBurn: 3, nSegBase: 750, nBFSteps: 14000000 })
      : null;
    const milestoningFlareVeto = o.milestoning && typeof o.milestoning.quarantineFlare === "function"
      ? o.milestoning.quarantineFlare({ trials: 500 })
      : null;

    // Evaluate mounted Phase 735 Adaptive Voronoi Weighted Ensemble (WE) + Huber-Kim Engine
    const weEval = o.we && typeof o.we.evaluateWeightedEnsemble === "function"
      ? o.we.evaluateWeightedEnsemble({ nCycles: 12000, nBurn: 3000, tauSteps: 2 })
      : null;
    const weRateAB = o.we && typeof o.we.evaluateEqualComputeAB === "function"
      ? o.we.evaluateEqualComputeAB({ nSeeds: 3, nCycles: 12000, nBurn: 3000, tauSteps: 2, nBFSteps: 28000000 })
      : null;
    const weFlareVeto = o.we && typeof o.we.quarantineFlare === "function"
      ? o.we.quarantineFlare({ trials: 500 })
      : null;
    let weDestroyPostSlabSum = null;
    if (o.we && typeof o.we.constructor === "function" && typeof o.we.getSlabAbsSum === "function") {
      try {
        const tmpWE = new o.we.constructor(null);
        tmpWE.evaluateWeightedEnsemble({ nCycles: 400, nBurn: 100, tauSteps: 2 });
        tmpWE.destroy();
        weDestroyPostSlabSum = tmpWE.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 736 Multi-Threshold RESTART Steady-State Flux Engine
    const restartMarkov = o.restart && typeof o.restart.verifyMarkovExact === "function"
      ? o.restart.verifyMarkovExact()
      : null;
    const restartEval = o.restart && typeof o.restart.verifyRESTARTFluxParity === "function"
      ? o.restart.verifyRESTARTFluxParity()
      : null;
    const restartRateAB = o.restart && typeof o.restart.benchmarkRareBarrierAB === "function"
      ? o.restart.benchmarkRareBarrierAB({ seeds: 3, nMainSteps: 600000, nBurnSteps: 60000, kBFRareRef: 0.00156, bfCrossings: 217 })
      : null;
    const restartFlareVeto = o.restart && typeof o.restart.quarantineFlare === "function"
      ? o.restart.quarantineFlare({ trials: 500 })
      : null;
    let restartDestroyPostSlabSum = null;
    if (o.restart && typeof o.restart.constructor === "function" && typeof o.restart.getSlabAbsSum === "function") {
      try {
        const tmpRS = new o.restart.constructor(null);
        tmpRS.verifyMarkovExact({ nMain: 10000 });
        tmpRS.verifyRESTARTFluxParity({ nMainSteps: 5000, nBurnSteps: 500 });
        tmpRS.destroy();
        restartDestroyPostSlabSum = tmpRS.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 737 Adaptive Multilevel Splitting (AMS) + Fleming-Viot Engine
    const amsMarkov = o.ams && typeof o.ams.verifyMarkovExact === "function"
      ? o.ams.verifyMarkovExact()
      : null;
    const amsEval = o.ams && typeof o.ams.verifyAMSFluxParity === "function"
      ? o.ams.verifyAMSFluxParity()
      : null;
    const amsRateAB = o.ams && typeof o.ams.benchmarkRareBarrierAB === "function"
      ? o.ams.benchmarkRareBarrierAB({ seeds: 3, kBFRareRef: 0.00149, bfCrossings: 266 })
      : null;
    const amsFlareVeto = o.ams && typeof o.ams.quarantineFlare === "function"
      ? o.ams.quarantineFlare({ trials: 500 })
      : null;
    let amsDestroyPostSlabSum = null;
    if (o.ams && typeof o.ams.constructor === "function" && typeof o.ams.getSlabAbsSum === "function") {
      try {
        const tmpAMS = new o.ams.constructor(null);
        tmpAMS.verifyMarkovExact({ nRuns: 20 });
        tmpAMS.verifyAMSFluxParity({ replicas: 1, nEnsemble: 32, kDrop: 2, nFVSteps: 600, nFVBurn: 100 });
        tmpAMS.destroy();
        amsDestroyPostSlabSum = tmpAMS.getSlabAbsSum();
      } catch (e) {}
    }

    const msmClosedForm = o.msm && typeof o.msm.verifyClosedFormMSM === "function"
      ? o.msm.verifyClosedFormMSM()
      : null;
    const msmEval = o.msm && typeof o.msm.verifyContinuous2DMSM === "function"
      ? o.msm.verifyContinuous2DMSM({ computeEq: true })
      : null;
    const msmRateAB = o.msm && typeof o.msm.benchmarkRareBarrierAB === "function"
      ? o.msm.benchmarkRareBarrierAB({ seeds: 5 })
      : null;
    const msmFlareVeto = o.msm && typeof o.msm.quarantineFlare === "function"
      ? o.msm.quarantineFlare({ trials: 500 })
      : null;
    let msmDestroyPostSlabSum = null;
    if (o.msm && typeof o.msm.constructor === "function" && typeof o.msm.getSlabAbsSum === "function") {
      try {
        const tmpMSM = new o.msm.constructor(null);
        tmpMSM.verifyClosedFormMSM();
        tmpMSM.verifyContinuous2DMSM({ computeEq: false, trajArr: [80, 120, 120, 120, 120, 120, 120, 120, 80, 60, 40, 40, 40, 40, 40] });
        tmpMSM.destroy();
        msmDestroyPostSlabSum = tmpMSM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 739 Transition Path Theory (TPT) Reactive Current Network Engine
    const tptClosedForm = o.tpt && typeof o.tpt.evaluateClosedForm6State === "function"
      ? o.tpt.evaluateClosedForm6State()
      : null;
    const tptEval = o.tpt && typeof o.tpt.evaluateContinuous2DTPT === "function"
      ? o.tpt.evaluateContinuous2DTPT({ computeEq: true })
      : null;
    const tptRateAB = o.tpt && typeof o.tpt.benchmarkRareBarrierAB === "function"
      ? o.tpt.benchmarkRareBarrierAB({ seeds: 5 })
      : null;
    const tptFlareVeto = o.tpt && typeof o.tpt.quarantineFlare === "function"
      ? o.tpt.quarantineFlare({ trials: 500 })
      : null;
    let tptDestroyPostSlabSum = null;
    if (o.tpt && typeof o.tpt.constructor === "function" && typeof o.tpt.getSlabAbsSum === "function") {
      try {
        const tmpTPT = new o.tpt.constructor(null);
        tmpTPT.evaluateClosedForm6State();
        tmpTPT.evaluateContinuous2DTPT({ computeEq: false, trajArr: [80, 120, 120, 120, 120, 120, 120, 120, 80, 60, 40, 40, 40, 40, 40] });
        tmpTPT.destroy();
        tptDestroyPostSlabSum = tmpTPT.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 740 Geometric Minimum Action (gMAM) Instanton Tunneling Engine
    const gmamEq = o.gmam && typeof o.gmam.evaluateEquilibriumParity === "function"
      ? o.gmam.evaluateEquilibriumParity()
      : null;
    const gmamEval = o.gmam && typeof o.gmam.evaluateDrivenCurlInstanton === "function"
      ? o.gmam.evaluateDrivenCurlInstanton()
      : null;
    const gmamAB = o.gmam && typeof o.gmam.benchmarkWeakNoiseKramersAB === "function"
      ? o.gmam.benchmarkWeakNoiseKramersAB()
      : null;
    const gmamFlareVeto = o.gmam && typeof o.gmam.quarantineFlare === "function"
      ? o.gmam.quarantineFlare({ trials: 500 })
      : null;
    let gmamDestroyPostSlabSum = null;
    if (o.gmam && typeof o.gmam.constructor === "function" && typeof o.gmam.getSlabAbsSum === "function") {
      try {
        const tmpGMAM = new o.gmam.constructor(null);
        tmpGMAM.evaluateEquilibriumParity();
        tmpGMAM.evaluateDrivenCurlInstanton();
        tmpGMAM.destroy();
        gmamDestroyPostSlabSum = tmpGMAM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 741 Dynamic Schrödinger Bridge Entropic Diffusion Matching Engine
    const sbOU = o.sb && typeof o.sb.evaluateGaussianOUParity === "function"
      ? o.sb.evaluateGaussianOUParity()
      : null;
    const sbDriven = o.sb && typeof o.sb.evaluateDrivenCurlBridge === "function"
      ? o.sb.evaluateDrivenCurlBridge()
      : null;
    const sbAB = o.sb && typeof o.sb.benchmarkDoobControlAB === "function"
      ? o.sb.benchmarkDoobControlAB()
      : null;
    const sbFlareVeto = o.sb && typeof o.sb.quarantineFlare === "function"
      ? o.sb.quarantineFlare({ trials: 500 })
      : null;
    let sbDestroyPostSlabSum = null;
    if (o.sb && typeof o.sb.constructor === "function" && typeof o.sb.getSlabAbsSum === "function") {
      try {
        const tmpSB = new o.sb.constructor(null);
        tmpSB.evaluateGaussianOUParity();
        tmpSB.evaluateDrivenCurlBridge();
        tmpSB.destroy();
        sbDestroyPostSlabSum = tmpSB.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 742 Probability Flow ODE & Reverse-Time Score Matching Engine
    const pfodeExact = o.pfode && typeof o.pfode.evaluateGaussianLikelihoodParity === "function"
      ? o.pfode.evaluateGaussianLikelihoodParity()
      : null;
    const pfodeAB = o.pfode && typeof o.pfode.evaluateMultimodalFlowAB === "function"
      ? o.pfode.evaluateMultimodalFlowAB()
      : null;
    const pfodeFlareVeto = o.pfode && typeof o.pfode.quarantineFlare === "function"
      ? o.pfode.quarantineFlare({ trials: 500 })
      : null;
    let pfodeDestroyPostSlabSum = null;
    if (o.pfode && typeof o.pfode.constructor === "function" && typeof o.pfode.getSlabAbsSum === "function") {
      try {
        const tmpPF = new o.pfode.constructor(null);
        tmpPF.evaluateGaussianLikelihoodParity();
        tmpPF.evaluateMultimodalFlowAB();
        tmpPF.destroy();
        pfodeDestroyPostSlabSum = tmpPF.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 743 Conditional Flow Matching (OT-CFM) & 2-Rectified Flow Engine
    const cfmExact = o.cfm && typeof o.cfm.evaluateGaussianBridgeParity === "function"
      ? o.cfm.evaluateGaussianBridgeParity()
      : null;
    const cfmAB = o.cfm && typeof o.cfm.evaluateLowNFEFlowAB === "function"
      ? o.cfm.evaluateLowNFEFlowAB()
      : null;
    const cfmFlareVeto = o.cfm && typeof o.cfm.quarantineFlare === "function"
      ? o.cfm.quarantineFlare({ trials: 500 })
      : null;
    let cfmDestroyPostSlabSum = null;
    if (o.cfm && typeof o.cfm.constructor === "function" && typeof o.cfm.getSlabAbsSum === "function") {
      try {
        const tmpCFM = new o.cfm.constructor(null);
        tmpCFM.evaluateGaussianBridgeParity();
        tmpCFM.evaluateLowNFEFlowAB();
        tmpCFM.destroy();
        cfmDestroyPostSlabSum = tmpCFM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 744 Stochastic Interpolants & Consistency Flow Distillation Engine
    const siExact = o.si && typeof o.si.evaluateGaussianParity === "function"
      ? o.si.evaluateGaussianParity()
      : null;
    const siAB = o.si && typeof o.si.evaluateLowNFEConsistencyAB === "function"
      ? o.si.evaluateLowNFEConsistencyAB()
      : null;
    const siFlareVeto = o.si && typeof o.si.quarantineFlare === "function"
      ? o.si.quarantineFlare({ trials: 500 })
      : null;
    let siDestroyPostSlabSum = null;
    if (o.si && typeof o.si.constructor === "function" && typeof o.si.getSlabAbsSum === "function") {
      try {
        const tmpSI = new o.si.constructor(null);
        tmpSI.evaluateGaussianParity();
        tmpSI.evaluateLowNFEConsistencyAB();
        tmpSI.destroy();
        siDestroyPostSlabSum = tmpSI.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 745 Shortcut Models & Dyadic Step-Size Self-Consistency Engine
    const scExact = o.shortcut && typeof o.shortcut.evaluateGaussianParity === "function"
      ? o.shortcut.evaluateGaussianParity()
      : null;
    const scAB = o.shortcut && typeof o.shortcut.evaluateMultiNFEShortcutAB === "function"
      ? o.shortcut.evaluateMultiNFEShortcutAB()
      : null;
    const scFlareVeto = o.shortcut && typeof o.shortcut.quarantineFlare === "function"
      ? o.shortcut.quarantineFlare({ trials: 500 })
      : null;
    let scDestroyPostSlabSum = null;
    if (o.shortcut && typeof o.shortcut.constructor === "function" && typeof o.shortcut.getSlabAbsSum === "function") {
      try {
        const tmpSC = new o.shortcut.constructor(null);
        tmpSC.evaluateGaussianParity();
        tmpSC.evaluateMultiNFEShortcutAB();
        tmpSC.destroy();
        scDestroyPostSlabSum = tmpSC.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 746 MeanFlows + JVP Average Velocity Engine
    const mfExact = o.meanFlow && typeof o.meanFlow.verifyGaussianJVPExact === "function"
      ? o.meanFlow.verifyGaussianJVPExact()
      : null;
    const mfAB = o.meanFlow && typeof o.meanFlow.runMultiNfeGMMAB === "function"
      ? o.meanFlow.runMultiNfeGMMAB()
      : null;
    const mfFlareVeto = o.meanFlow && typeof o.meanFlow.quarantineFlare === "function"
      ? o.meanFlow.quarantineFlare({ trials: 500 })
      : null;
    let mfDestroyPostSlabSum = null;
    if (o.meanFlow && typeof o.meanFlow.constructor === "function" && typeof o.meanFlow.getSlabAbsSum === "function") {
      try {
        const tmpMF = new o.meanFlow.constructor(null);
        tmpMF.verifyGaussianJVPExact();
        tmpMF.runMultiNfeGMMAB();
        tmpMF.destroy();
        mfDestroyPostSlabSum = tmpMF.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 747 TrigFlow Continuous-Time sCM + Flow Map Engine
    const tfExact = o.trigFlow && typeof o.trigFlow.verifyGaussianSCMExact === "function"
      ? o.trigFlow.verifyGaussianSCMExact()
      : null;
    const tfAB = o.trigFlow && typeof o.trigFlow.runMultiNfeGMMAB === "function"
      ? o.trigFlow.runMultiNfeGMMAB()
      : null;
    const tfFlareVeto = o.trigFlow && typeof o.trigFlow.quarantineFlare === "function"
      ? o.trigFlow.quarantineFlare({ trials: 500 })
      : null;
    let tfDestroyPostSlabSum = null;
    if (o.trigFlow && typeof o.trigFlow.constructor === "function" && typeof o.trigFlow.getSlabAbsSum === "function") {
      try {
        const tmpTF = new o.trigFlow.constructor(null);
        tmpTF.verifyGaussianSCMExact();
        tmpTF.runMultiNfeGMMAB();
        tmpTF.destroy();
        tfDestroyPostSlabSum = tmpTF.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 748 Dual Flow Map (Eulerian-Lagrangian AYF) Engine
    const ayfExact = o.dualFlow && typeof o.dualFlow.verifyGaussianDualFlowExact === "function"
      ? o.dualFlow.verifyGaussianDualFlowExact()
      : null;
    const ayfAB = o.dualFlow && typeof o.dualFlow.runMultiNfeGMMAB === "function"
      ? o.dualFlow.runMultiNfeGMMAB()
      : null;
    const ayfFlareVeto = o.dualFlow && typeof o.dualFlow.quarantineFlare === "function"
      ? o.dualFlow.quarantineFlare({ trials: 500 })
      : null;
    let ayfDestroyPostSlabSum = null;
    if (o.dualFlow && typeof o.dualFlow.constructor === "function" && typeof o.dualFlow.getSlabAbsSum === "function") {
      try {
        const tmpAYF = new o.dualFlow.constructor(null);
        tmpAYF.verifyGaussianDualFlowExact();
        tmpAYF.runMultiNfeGMMAB();
        tmpAYF.destroy();
        ayfDestroyPostSlabSum = tmpAYF.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 749 Inductive Moment Matching (IMM) Flow Maps Engine
    const immFlowExact = o.immFlow && typeof o.immFlow.verifyGaussianIMMExact === "function"
      ? o.immFlow.verifyGaussianIMMExact()
      : null;
    const immFlowAB = o.immFlow && typeof o.immFlow.runMultiNfeGMMAB === "function"
      ? o.immFlow.runMultiNfeGMMAB()
      : null;
    const immFlowFlareVeto = o.immFlow && typeof o.immFlow.quarantineFlare === "function"
      ? o.immFlow.quarantineFlare({ trials: 500 })
      : null;
    let immFlowDestroyPostSlabSum = null;
    if (o.immFlow && typeof o.immFlow.constructor === "function" && typeof o.immFlow.getSlabAbsSum === "function") {
      try {
        const tmpImmFlow = new o.immFlow.constructor(null);
        tmpImmFlow.verifyGaussianIMMExact();
        tmpImmFlow.runMultiNfeGMMAB();
        tmpImmFlow.destroy();
        immFlowDestroyPostSlabSum = tmpImmFlow.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 750 Split MeanFlow Boundary Distillation (SMF) Engine
    const smfExact = o.smf && typeof o.smf.verifyGaussianSMFExact === "function"
      ? o.smf.verifyGaussianSMFExact()
      : null;
    const smfAB = o.smf && typeof o.smf.runMultiNfeGMMAB === "function"
      ? o.smf.runMultiNfeGMMAB()
      : null;
    const smfFlareVeto = o.smf && typeof o.smf.quarantineFlare === "function"
      ? o.smf.quarantineFlare({ trials: 500 })
      : null;
    let smfDestroyPostSlabSum = null;
    if (o.smf && typeof o.smf.constructor === "function" && typeof o.smf.getSlabAbsSum === "function") {
      try {
        const tmpSMF = new o.smf.constructor(null);
        tmpSMF.verifyGaussianSMFExact();
        tmpSMF.runMultiNfeGMMAB();
        tmpSMF.destroy();
        smfDestroyPostSlabSum = tmpSMF.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 751 Terminal Velocity Matching Flow Maps (TVM) Engine
    const tvmExact = o.tvm && typeof o.tvm.verifyGaussianTVMExact === "function"
      ? o.tvm.verifyGaussianTVMExact()
      : null;
    const tvmAB = o.tvm && typeof o.tvm.runMultiNfeGMMAB === "function"
      ? o.tvm.runMultiNfeGMMAB()
      : null;
    const tvmFlareVeto = o.tvm && typeof o.tvm.quarantineFlare === "function"
      ? o.tvm.quarantineFlare({ trials: 500 })
      : null;
    let tvmDestroyPostSlabSum = null;
    if (o.tvm && typeof o.tvm.constructor === "function" && typeof o.tvm.getSlabAbsSum === "function") {
      try {
        const tmpTVM = new o.tvm.constructor(null);
        tmpTVM.verifyGaussianTVMExact();
        tmpTVM.runMultiNfeGMMAB();
        tmpTVM.destroy();
        tvmDestroyPostSlabSum = tmpTVM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 752 Consistency Trajectory Models (CTM Any-to-Any) Engine
    const ctmExact = o.ctm && typeof o.ctm.verifyGaussianCTMExact === "function"
      ? o.ctm.verifyGaussianCTMExact()
      : null;
    const ctmAB = o.ctm && typeof o.ctm.runMultiNfeGMMAB === "function"
      ? o.ctm.runMultiNfeGMMAB()
      : null;
    const ctmFlareVeto = o.ctm && typeof o.ctm.quarantineFlare === "function"
      ? o.ctm.quarantineFlare({ trials: 500 })
      : null;
    let ctmDestroyPostSlabSum = null;
    if (o.ctm && typeof o.ctm.constructor === "function" && typeof o.ctm.getSlabAbsSum === "function") {
      try {
        const tmpCTM = new o.ctm.constructor(null);
        tmpCTM.verifyGaussianCTMExact();
        tmpCTM.runMultiNfeGMMAB();
        tmpCTM.destroy();
        ctmDestroyPostSlabSum = tmpCTM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 753 Phased Consistency Models (PCM) Engine
    const pcmExact = o.pcm && typeof o.pcm.verifyGaussianPCMExact === "function"
      ? o.pcm.verifyGaussianPCMExact()
      : null;
    const pcmAB = o.pcm && typeof o.pcm.runMultiPhaseGMMAB === "function"
      ? o.pcm.runMultiPhaseGMMAB()
      : null;
    const pcmFlareVeto = o.pcm && typeof o.pcm.quarantineFlare === "function"
      ? o.pcm.quarantineFlare({ trials: 500 })
      : null;
    let pcmDestroyPostSlabSum = null;
    if (o.pcm && typeof o.pcm.constructor === "function" && typeof o.pcm.getSlabAbsSum === "function") {
      try {
        const tmpPCM = new o.pcm.constructor(null);
        tmpPCM.verifyGaussianPCMExact();
        tmpPCM.runMultiPhaseGMMAB();
        tmpPCM.destroy();
        pcmDestroyPostSlabSum = tmpPCM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 754 Lagrangian 2nd-Order Flow Maps (LFM) Engine
    const lfmExact = o.lfm && typeof o.lfm.verifyGaussianLFMExact === "function"
      ? o.lfm.verifyGaussianLFMExact()
      : null;
    const lfmAB = o.lfm && typeof o.lfm.runLagrangianGMMAB === "function"
      ? o.lfm.runLagrangianGMMAB()
      : null;
    const lfmFlareVeto = o.lfm && typeof o.lfm.quarantineFlare === "function"
      ? o.lfm.quarantineFlare({ trials: 500 })
      : null;
    let lfmDestroyPostSlabSum = null;
    if (o.lfm && typeof o.lfm.constructor === "function" && typeof o.lfm.getSlabAbsSum === "function") {
      try {
        const tmpLFM = new o.lfm.constructor(null);
        tmpLFM.verifyGaussianLFMExact();
        tmpLFM.runLagrangianGMMAB();
        tmpLFM.destroy();
        lfmDestroyPostSlabSum = tmpLFM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 755 Adjoint Matching Flow Maps (AM) Engine
    const amExact = o.am && typeof o.am.verifyGaussianAMExact === "function"
      ? o.am.verifyGaussianAMExact()
      : null;
    const amAB = o.am && typeof o.am.runAdjointMatchingGMMAB === "function"
      ? o.am.runAdjointMatchingGMMAB()
      : null;
    const amFlareVeto = o.am && typeof o.am.quarantineFlare === "function"
      ? o.am.quarantineFlare({ trials: 500 })
      : null;
    let amDestroyPostSlabSum = null;
    if (o.am && typeof o.am.constructor === "function" && typeof o.am.getSlabAbsSum === "function") {
      try {
        const tmpAM = new o.am.constructor(null);
        tmpAM.verifyGaussianAMExact();
        tmpAM.runAdjointMatchingGMMAB();
        tmpAM.destroy();
        amDestroyPostSlabSum = tmpAM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 756 Stochastic Optimal Control Flow Matching (SOCM) Engine
    const socmExact = o.socm && typeof o.socm.verifyGaussianSOCMExact === "function"
      ? o.socm.verifyGaussianSOCMExact()
      : null;
    const socmAB = o.socm && typeof o.socm.evaluateControlVarianceGap === "function"
      ? o.socm.evaluateControlVarianceGap()
      : null;
    const socmFlareVeto = o.socm && typeof o.socm.quarantineFlare === "function"
      ? o.socm.quarantineFlare({ trials: 500 })
      : null;
    let socmDestroyPostSlabSum = null;
    if (o.socm && typeof o.socm.constructor === "function" && typeof o.socm.getSlabAbsSum === "function") {
      try {
        const tmpSOCM = new o.socm.constructor(null);
        tmpSOCM.verifyGaussianSOCMExact();
        tmpSOCM.evaluateControlVarianceGap();
        tmpSOCM.destroy();
        socmDestroyPostSlabSum = tmpSOCM.getSlabAbsSum();
      } catch (e) {}
    }

    // Evaluate mounted Phase 757 Mirror-Descent Lyapunov Flow (MDLF) & Monotonic Wisdom Engine
    const mdlfExact = o.mdlf && typeof o.mdlf.verifyGaussianMDLFExact === "function"
      ? o.mdlf.verifyGaussianMDLFExact()
      : null;
    const mdlfAB = o.mdlf && typeof o.mdlf.runMDLFGMMAB === "function"
      ? o.mdlf.runMDLFGMMAB()
      : null;
    const mdlfFlareVeto = o.mdlf && typeof o.mdlf.quarantineFlare === "function"
      ? o.mdlf.quarantineFlare({ trials: 500 })
      : null;
    const mdlfSpeed = o.mdlf && typeof o.mdlf.benchmarkStepSpeed === "function"
      ? o.mdlf.benchmarkStepSpeed({ iterations: 50000 })
      : null;
    let mdlfDestroyPostSlabSum = null;
    if (o.mdlf && typeof o.mdlf.constructor === "function" && typeof o.mdlf.getSlabAbsSum === "function") {
      try {
        const tmpMDLF = new o.mdlf.constructor(null);
        tmpMDLF.verifyGaussianMDLFExact();
        tmpMDLF.runMDLFGMMAB();
        tmpMDLF.destroy();
        mdlfDestroyPostSlabSum = tmpMDLF.getSlabAbsSum();
      } catch (e) {}
    }

    // Phase 757 Live Anti-Negation False Positive & Synchronized Wisdom Probes
    const antiNegSamples = [
      "Thermal expansion does not increase material density.",
      "Entropy cannot spontaneously decrease in isolated closed systems.",
      "Consequences never precede physical causes.",
      "Suffering does not promote human flourishing.",
    ];
    let antiNegFalsePositives = 0;
    const antiEngine = o.antiHallucinationEngine || o.antiHallucination;
    if (antiEngine && typeof antiEngine.evaluateProposition === "function") {
      for (const s of antiNegSamples) {
        if (antiEngine.evaluateProposition(s)?.state === "BOTH") antiNegFalsePositives++;
      }
    }
    const shiftPre = o.dialecticFlywheel?.synthesizeContradiction(
      { statement: "Audit coherent bound check", context: "clean audit ctx", confidence: 0.65 },
      { statement: "Audit noisy bound check", context: "noisy audit ctx", confidence: 0.62 },
      "AuditSync"
    );
    const shiftPost = o.dialecticFlywheel?.synthesizeContradiction(
      { statement: "Audit coherent bound check", context: "clean audit ctx", confidence: 0.94 },
      { statement: "Audit noisy bound check", context: "noisy audit ctx", confidence: 0.34 },
      "AuditSync"
    );
    const wisdomSynchronized =
      Boolean(o.thoughtSelector && o.dialecticFlywheel) &&
      Math.abs((o.dialecticFlywheel.wisdomScore || 0) - (o.thoughtSelector.wisdomScore || 0)) < 1e-6;
    const shiftedEvidenceResynthesized = Boolean(shiftPre && shiftPost && shiftPost.duplicateBlocked === false);

    // Live in-browser DialogueManager cross-clause anaphora & pleonastic guard probes
    const dlgAnaphoraProbes = (() => {
      if (!o.dialogue || typeof o.dialogue.resolveAnaphora !== "function") {
        return { mounted: false, possessiveResolved: false, pluralResolved: false, pleonasticPreserved: false };
      }
      const p1 = o.dialogue.resolveAnaphora("Analyze TrigFlow consistency, and clarify its convergence");
      const p2 = o.dialogue.resolveAnaphora("Evaluate sparse invariants, and check why they stabilize error");
      const p3 = o.dialogue.resolveAnaphora("It is clear that TrigFlow consistency holds, and why does it converge");
      return {
        mounted: true,
        p1,
        p2,
        p3,
        possessiveResolved: /TrigFlow consistency's convergence/i.test(p1) && !/\bits\b/i.test(p1),
        pluralResolved: /why\s+sparse invariants\s+stabilize error/i.test(p2) && !/\bthey\b/i.test(p2),
        pleonasticPreserved: /^It is clear that TrigFlow consistency holds/i.test(p3) && /does\s+TrigFlow consistency\s+converge/i.test(p3),
      };
    })();

    // Deterministic live probe on Compassion word-boundary harm guard ("harmonize")
    let harmonizeCompassionConf = null;
    const interplayRef = o.cognition?.interplayEngine || o.interplayEngine || null;
    if (interplayRef && interplayRef.registeredCortexes && o.ctxSDR) {
      const compCortex = interplayRef.registeredCortexes.get("Compassion");
      if (compCortex && typeof compCortex.evaluateProposal === "function") {
        harmonizeCompassionConf = compCortex.evaluateProposal(
          "probe-735",
          o.ctxSDR,
          "Self",
          "Harmonize the core invariants regarding probability"
        )?.confidence ?? null;
      }
    }

    const flywheelSpamCount = lines.filter((l) => l.includes("Assumption Verification [Flywheel_")).length;
    const syntheticMemoirLeaks = lines.filter(
      (l) => l.includes("Flywheel_Concept") || l.includes("Flywheel_n_is_a_zero") || l.includes("shares_archetype")
    );
    const nestedLogicCascadeMatches = lines.filter(
      (l) => l.includes("[LOGIC]") && /Updating confidence on\s+"sentence:/i.test(l)
    );
    const thirdPersonGoalLeaks = lines.filter(
      (l) => /Proposing goal:\s*(?:Governs|Transforms|Modulates|Synthesizes|Structures)\b|Goal\s+"(?:Governs|Transforms|Modulates)|\bregarding causal(?:"|\s*$)/i.test(l)
    );
    const subLexicalAxiomLeaks = lines.filter(
      (l) =>
        /\bshares archetype with\s+(?:[a-z0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten)(?:"|\s|\]|$)|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\s+is a\s+[a-z0-9]\b|\[(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\]\s+(?:analogical inference|shares archetype|implies)\b/i.test(l) ||
        (/\[THK_CHAIN\]/.test(l) && /(?<!\.)\.\.(?!\.)/.test(l))
    );
    const tautologicalGoalLeaks = lines.filter(
      (l) =>
        /\b(?:knowledge\s+schemas\s+regarding\s+(?:knowledge|schemas?)|core\s+invariants\s+regarding\s+invariants?|associative\s+links\s+regarding\s+links?|structural\s+coherence\s+regarding\s+coherence|semantic\s+boundaries\s+regarding\s+semantic|cognitive\s+state\s+regarding\s+cognitive|operational\s+parameters\s+regarding\s+operational)\b/i.test(l)
    );
    const machineEdgeTargetLeaks = lines.filter(
      (l) => /\bassoc\s+\d+\b|\bassoc\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(l)
    );
    const bareVerbSeedLeaks = lines.filter(
      (l) =>
        /\binterconnected with\s+(?:synthesize|integrate|evaluate|analyze|explore|verify|validate|reconcile|compute|construct|modulate|coordinate|orchestrate|derive|infer|deduce)(?:"|\s|$)/i.test(l) ||
        /\bimplications of\s+(?:integrate|reconcile|establish|consolidate|refine|compress|recombine|perturb|generalize)\s+the\b/i.test(l)
    );
    const interplayLines = lines.filter((l) => l.includes("[INTERPLAY]"));
    const invalidConfMatches = interplayLines
      .map((l) => {
        const m = l.match(/Avg Confidence:\s*([0-9]+(?:\.[0-9]+)?)/i);
        return m ? Number(m[1]) : null;
      })
      .filter((v): v is number => v !== null && v > 1.0001);
    const leakedHashMatches = interplayLines.filter((l) => /Matched existing memory node:\s*[a-z0-9]{5,8}\b/i.test(l));
    const pluralEvaluatesMatches = interplayLines.filter((l) => /,\s+[A-Za-z]+.*\bevaluates\b/i.test(l));

    return {
      lines,
      dlgLines,
      uniqueNormCount: normSet.size,
      flywheelSpamCount,
      syntheticMemoirLeaks,
      nestedLogicCascadeMatches,
      thirdPersonGoalLeaks,
      subLexicalAxiomLeaks,
      tautologicalGoalLeaks,
      machineEdgeTargetLeaks,
      bareVerbSeedLeaks,
      interplayLines,
      invalidConfMatches,
      leakedHashMatches,
      pluralEvaluatesMatches,
      flywheelBefore,
      flywheelAfterDuplicateStress,
      flywheelErrors,
      longHorizonBefore,
      longHorizonAfterIdleStress,
      unimodalMean,
      distToNearestMode,
      smcBimodalEval,
      immSwitchEval,
      immFlareVeto,
      svgdEval,
      svgdFlareVeto,
      hmcEval,
      hmcFlareVeto,
      essEval,
      essFlareVeto,
      rmhmcEval,
      rmhmcFlareVeto,
      ptHmcEval,
      ptHmcFlareVeto,
      aisEval,
      aisFlareVeto,
      mbarEval,
      mbarFlareVeto,
      metadEval,
      metadFlareVeto,
      opesEval,
      opesFlareVeto,
      mfepEval,
      mfepFlareVeto,
      tpsEval,
      tpsRateAB,
      tpsFlareVeto,
      ffsEval,
      ffsRateAB,
      ffsFlareVeto,
      milestoningEval,
      milestoningRateAB,
      milestoningFlareVeto,
      weEval,
      weRateAB,
      weFlareVeto,
      weDestroyPostSlabSum,
      restartMarkov,
      restartEval,
      restartRateAB,
      restartFlareVeto,
      restartDestroyPostSlabSum,
      amsMarkov,
      amsEval,
      amsRateAB,
      amsFlareVeto,
      amsDestroyPostSlabSum,
      msmClosedForm,
      msmEval,
      msmRateAB,
      msmFlareVeto,
      msmDestroyPostSlabSum,
      tptClosedForm,
      tptEval,
      tptRateAB,
      tptFlareVeto,
      tptDestroyPostSlabSum,
      gmamEq,
      gmamEval,
      gmamAB,
      gmamFlareVeto,
      gmamDestroyPostSlabSum,
      sbOU,
      sbDriven,
      sbAB,
      sbFlareVeto,
      sbDestroyPostSlabSum,
      pfodeExact,
      pfodeAB,
      pfodeFlareVeto,
      pfodeDestroyPostSlabSum,
      cfmExact,
      cfmAB,
      cfmFlareVeto,
      cfmDestroyPostSlabSum,
      siExact,
      siAB,
      siFlareVeto,
      siDestroyPostSlabSum,
      scExact,
      scAB,
      scFlareVeto,
      scDestroyPostSlabSum,
      mfExact,
      mfAB,
      mfFlareVeto,
      mfDestroyPostSlabSum,
      tfExact,
      tfAB,
      tfFlareVeto,
      tfDestroyPostSlabSum,
      ayfExact,
      ayfAB,
      ayfFlareVeto,
      ayfDestroyPostSlabSum,
      immFlowExact,
      immFlowAB,
      immFlowFlareVeto,
      immFlowDestroyPostSlabSum,
      smfExact,
      smfAB,
      smfFlareVeto,
      smfDestroyPostSlabSum,
      tvmExact,
      tvmAB,
      tvmFlareVeto,
      tvmDestroyPostSlabSum,
      ctmExact,
      ctmAB,
      ctmFlareVeto,
      ctmDestroyPostSlabSum,
      pcmExact,
      pcmAB,
      pcmFlareVeto,
      pcmDestroyPostSlabSum,
      lfmExact,
      lfmAB,
      lfmFlareVeto,
      lfmDestroyPostSlabSum,
      amExact,
      amAB,
      amFlareVeto,
      amDestroyPostSlabSum,
      socmExact,
      socmAB,
      socmFlareVeto,
      socmDestroyPostSlabSum,
      mdlfExact,
      mdlfAB,
      mdlfFlareVeto,
      mdlfSpeed,
      mdlfDestroyPostSlabSum,
      antiNegFalsePositives,
      wisdomSynchronized,
      shiftedEvidenceResynthesized,
      dlgAnaphoraProbes,
      harmonizeCompassionConf,
    };
  });

  // Live ESM probe of BitwisePunctuationReasoning, NaturalLanguageSynthesizer, & CompositionalQAEngine in Chromium context
  const liveNlgModuleProbes = await page.evaluate(async () => {
    const punctUrl = "/src/cognition/BitwisePunctuationReasoning.js";
    const synthUrl = "/src/cognition/NaturalLanguageSynthesizer.js";
    const qaUrl = "/src/cognition/CompositionalQAEngine.js";
    const [{ bitwisePunctuationReasoning }, { NaturalLanguageSynthesizer }, { CompositionalQAEngine }] = await Promise.all([
      import(punctUrl),
      import(synthUrl),
      import(qaUrl),
    ]);
    const mixedCadence = bitwisePunctuationReasoning.evaluateNaturalLanguagePunctuation(
      "How does TrigFlow stabilize trajectories? The LogVar scale adapts smoothly"
    ).text;
    const subordinatorComma = bitwisePunctuationReasoning.evaluateNaturalLanguagePunctuation(
      "When noise rises the LogVar scale adapts smoothly"
    ).text;
    const compCausalPlural = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { agent: "sparse invariants", action: "preserve", patient: "causal coherence" },
      { agent: "sparse invariants", action: "stabilize", patient: "noisy trajectories" },
      "causal"
    );
    const compAcronymSafe = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { agent: "TrigFlow model", action: "preserve", patient: "equilibrium" },
      { agent: "SDR encoder", action: "align", patient: "belief vectors" },
      "temporal"
    );
    const relSingSubj = "The trajectory which stabilizes noise gradients";
    const relPlurSubj = "The trajectories that stabilize noise";
    const compoundDemSubj = "This tensor and that matrix";
    const relSingFrame = NaturalLanguageSynthesizer.realizeSemanticFrame({
      subject: "the trajectory",
      relativeClause: { marker: "which", restrictive: true, action: "stabilize", object: "noise gradients" },
      action: "preserve",
      object: "coherence",
    });
    const relPlurFrame = NaturalLanguageSynthesizer.realizeSemanticFrame({
      subject: "the flow maps",
      relativeClause: { marker: "that", restrictive: true, action: "preserve", object: "stability" },
      action: "adapt",
    });
    const passiveNegIrreg = NaturalLanguageSynthesizer.realizeSemanticFrame({
      isPassive: true,
      isNegative: true,
      action: "shrink",
      agent: "The AYF solver",
      patient: "SDR variance",
    });
    const passiveNegInquiry = NaturalLanguageSynthesizer.realizeSemanticFrame({
      isPassive: true,
      isNegative: true,
      modality: "inquiry",
      action: "shake",
      patient: "SDR bounds",
    });
    const passiveForgot = NaturalLanguageSynthesizer.realizeSemanticFrame({
      isPassive: true,
      action: "forget",
      agent: "swarm peers",
      patient: "critical invariants",
    });
    const compPastInherit = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { agent: "the moment kernel", action: "converge", tense: "past" },
      { agent: "the moment kernel", action: "minimize", object: "witness MMD gap" },
      "causal"
    );
    const futurePassiveDecl = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "transport",
      patient: "the latent distribution",
      agent: "the IMM solver",
      tense: "future",
      isPassive: true,
    });
    const futurePassiveNegInq = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "quarantine",
      patient: "the trajectories",
      tense: "future",
      isPassive: true,
      isNegative: true,
      modality: "inquiry",
    });
    const partActive = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "map",
      agent: "the IMM flow solver",
      theme: "the cloud",
      tense: "past",
      participialModifier: { action: "converge", manner: "smoothly" },
    });
    const partPerfectNeg = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "abort",
      agent: "the kernel",
      tense: "present",
      isNegative: true,
      participialModifier: { action: "verify", object: "invariant bounds", perfect: true },
    });
    const partPassiveGuarded = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "align",
      patient: "the batches",
      isPassive: true,
      participialModifier: { action: "converge", manner: "smoothly" },
    });
    const doubleNegGuarded = NaturalLanguageSynthesizer.conjugateVerb("not stabilize", "It", "present", true);
    const futureActiveInq = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "tracks",
      agent: "the witness kernel",
      theme: "moment drift",
      tense: "future",
      modality: "inquiry",
    });
    const modalPassiveDecl = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "stabilize",
      patient: "the manifold",
      agent: "the SMF solver",
      isPassive: true,
      modal: "would",
    });
    const modalCannotPass = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "forget",
      patient: "critical invariants",
      agent: "swarm peers",
      isPassive: true,
      modal: "cannot",
    });
    const modalPassPerfNeg = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "align",
      patient: "the batch",
      agent: "orchestrator",
      isPassive: true,
      modal: "would",
      isNegative: true,
      perfect: true,
    });
    const modalPassNegInq = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "shake",
      patient: "SDR bounds",
      agent: "solver",
      isPassive: true,
      modal: "could",
      isNegative: true,
      modality: "inquiry",
    });
    const modalActiveInq = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "stabilize",
      agent: "the SMF solver",
      patient: "noisy trajectories",
      modal: "could",
      modality: "inquiry",
    });
    const cfSubjPassive = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "bound",
      patient: "noise variance",
      isPassive: true,
      mood: "counterfactual",
    });
    const cfPerfPassInq = NaturalLanguageSynthesizer.realizeSemanticFrame({
      action: "align",
      patient: "the batch",
      isPassive: true,
      mood: "counterfactual",
      perfect: true,
      modality: "inquiry",
    });
    const compCounterfactual = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { action: "stabilize", patient: "latent trajectories", isPassive: true, modal: "would", isNegative: true },
      { action: "bound", patient: "noise variance", isPassive: true, mood: "counterfactual", isNegative: true },
      "counterfactual"
    );
    const compCondPassCoref = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { action: "stabilize", patient: "the manifold", isPassive: true, modal: "would", leadSub: true },
      { action: "constrain", patient: "the manifold", isPassive: true, mood: "counterfactual" },
      "conditional"
    );
    const compCondPassInq = NaturalLanguageSynthesizer.realizeCompositionalFrame(
      { action: "stabilize", patient: "the manifold", isPassive: true, modal: "would", modality: "inquiry" },
      { action: "constrain", patient: "the manifold", isPassive: true, mood: "counterfactual" },
      "conditional"
    );
    const tvmFocalTopic = NaturalLanguageSynthesizer.extractFocalTopicPhrase(
      "continuous consistency flow, and clarify why continuous consistency flow's tangent reduces variance."
    );
    const tvmDescClean = NaturalLanguageSynthesizer.realizeConceptDescription(
      "continuous consistency flow, and clarify why its tangent reduces variance.",
      { neighbors: ["10", "v", "ten", "subvert", "flow matching"], isA: ["transport mechanism"] }
    );
    const tvmPathClean = NaturalLanguageSynthesizer.synthesizePathParagraph(["sparse", "invariants", "evolve"]);
    const tvmCausalClean = NaturalLanguageSynthesizer.synthesizeCausalDiscourse(
      "trigonometric parameterization eliminate singularity? confirm the boundary limit.",
      { causes: ["v", "ten", "subvert", "tangent continuity"], mechanisms: ["bounded phase gradient"] }
    );
    const ctmRelClean = NaturalLanguageSynthesizer.synthesizeRelationalReasoning(
      "stochastic gradient",
      "boundary constraint",
      { oNames: ["determinative", "pride", "variance bounds"] },
      { oNames: ["regarding", "stability"] }
    );
    const ctmStreamClean = NaturalLanguageSynthesizer.realizeTokenStream(
      ["regarding", "accomplish", "determinative", "ecmwf", "variance"],
      "consistency"
    );
    const ctmDescClean = NaturalLanguageSynthesizer.realizeConceptDescription(
      "consistency",
      { neighbors: ["regarding", "accomplish", "determinative", "ecmwf", "equilibrium"], isA: ["accomplish", "transport framework"] }
    );
    const pcmStreamClean = NaturalLanguageSynthesizer.realizeTokenStream(
      ["internal", "fulfill", "socrates", "system"],
      "internal"
    );
    const pcmRefinedMassNoun = NaturalLanguageSynthesizer.refineSentence(
      "System builds a coherent benevolence within active reasoning."
    );
    const pcmMassNounNP1 = NaturalLanguageSynthesizer.formatNounPhrase("benevolence");
    const pcmMassNounNP2 = NaturalLanguageSynthesizer.formatNounPhrase("coherent benevolence");
    const pcmQaEngine = new CompositionalQAEngine((window as any).Octopus);
    const pcmQaProbe = pcmQaEngine.autonomousVerifyAssertion(
      "Thermal dissipation boundary represents heat dissipation in thermodynamic boundary."
    );
    const lfmDescSparse = NaturalLanguageSynthesizer.realizeConceptDescription(
      "continuous consistency flow",
      {}
    );
    const lfmCloudSparse = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
      "continuous consistency flow",
      {
        verbs: [],
        relatedConcepts: ["consistency trajectory", "variance reduction"],
        adjectives: [],
        relatedTerms: [],
      }
    );
    const lfmStreamClean = NaturalLanguageSynthesizer.realizeTokenStream(
      ["merge", "modest", "core", "input", "devsecops", "anima", "blizzard", "router", "gentleness", "variance"],
      "variance"
    );
    const lfmGoalMgr = (window as any).Octopus?.goalManager;
    const lfmGoalRejectMerge = lfmGoalMgr ? await lfmGoalMgr.addGoal("Integrate the core invariants regarding merge") : "skip";
    const lfmGoalRejectDevSecOps = lfmGoalMgr ? await lfmGoalMgr.addGoal("Stabilize system stability for devsecops") : "skip";
    const lfmGoalRejectCore = lfmGoalMgr ? await lfmGoalMgr.addGoal("core") : "skip";
    const lfmGoalRejectModest = lfmGoalMgr ? await lfmGoalMgr.addGoal("modest") : "skip";
    const amStreamClean = NaturalLanguageSynthesizer.realizeTokenStream(
      ["mycorrhiza", "synteny", "acoustics", "xylem", "phonon", "tokamak", "variance"],
      "variance"
    );
    const amCloudEchoClean = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
      "equilibrium",
      {
        verbs: ["structure", "stabilize"],
        adjectives: ["intrinsic", "structural"],
        adverbs: ["intrinsically", "structurally"],
        relatedConcepts: ["structural invariance", "causal stability"],
      }
    );
    const amGoalConceptsSynth = NaturalLanguageSynthesizer.synthesizeGoalImperative("concepts", (window as any).Octopus, 0);
    const amGoalQuerySynth = NaturalLanguageSynthesizer.synthesizeGoalImperative("query", (window as any).Octopus, 1);
    const amGoalRejectConcepts = lfmGoalMgr ? await lfmGoalMgr.addGoal("Integrate the inferential coherence regarding concepts") : "skip";
    const amGoalRejectQuery = lfmGoalMgr ? await lfmGoalMgr.addGoal("Unify the associative links regarding query") : "skip";
    const amGoalRejectMycorrhiza = lfmGoalMgr ? await lfmGoalMgr.addGoal("Stabilize mycorrhiza dynamics") : "skip";
    return {
      mixedCadence,
      subordinatorComma,
      compCausalPlural,
      compAcronymSafe,
      relSingFrame,
      relPlurFrame,
      passiveNegIrreg,
      passiveNegInquiry,
      passiveForgot,
      compPastInherit,
      futurePassiveDecl,
      futurePassiveNegInq,
      partActive,
      partPerfectNeg,
      partPassiveGuarded,
      doubleNegGuarded,
      futureActiveInq,
      modalPassiveDecl,
      modalCannotPass,
      modalPassPerfNeg,
      modalPassNegInq,
      modalActiveInq,
      cfSubjPassive,
      cfPerfPassInq,
      compCounterfactual,
      compCondPassCoref,
      compCondPassInq,
      tvmFocalTopic,
      tvmDescClean,
      tvmPathClean,
      tvmCausalClean,
      ctmRelClean,
      ctmStreamClean,
      ctmDescClean,
      pcmStreamClean,
      pcmRefinedMassNoun,
      pcmMassNounNP1,
      pcmMassNounNP2,
      pcmQaProbe,
      mixedCadenceValid: /\?\s+The LogVar scale adapts smoothly\.$/.test(mixedCadence),
      subordinatorValid: /^When noise rises,\s+the LogVar scale adapts smoothly\.$/.test(subordinatorComma),
      pluralCataphoraFixed: /^Because\s+sparse invariants\b/i.test(compCausalPlural) && /,\s*they\s+preserve\b/i.test(compCausalPlural),
      acronymCasingValid: /\bSDR\b/.test(compAcronymSafe) && !/\bsDR\b/.test(compAcronymSafe),
      relSingularPluralCheck:
        NaturalLanguageSynthesizer.isPluralSubject(relSingSubj) === false &&
        NaturalLanguageSynthesizer.isPluralSubject(relPlurSubj) === true &&
        NaturalLanguageSynthesizer.isPluralSubject(compoundDemSubj) === true,
      relClauseRealizationValid:
        relSingFrame === "The trajectory which stabilizes noise gradients preserves coherence." &&
        relPlurFrame === "The flow maps that preserve stability adapt.",
      passiveNegativeIrregularValid:
        passiveNegIrreg === "SDR variance is not shrunk by the AYF solver." &&
        passiveNegInquiry === "Are SDR bounds not shaken?",
      passiveParticipleForgotValid:
        passiveForgot === "Critical invariants are forgotten by swarm peers.",
      tenseInheritanceValid:
        compPastInherit === "Because the moment kernel minimized a witness MMD gap, it converged." &&
        futureActiveInq === "Will the witness kernel track moment drift?",
      futurePassiveValid:
        futurePassiveDecl === "The latent distribution will be transported by the IMM solver." &&
        futurePassiveNegInq === "Will the trajectories not be quarantined?",
      participialAttachmentValid:
        partActive === "Converging smoothly, the IMM flow solver mapped the cloud." &&
        partPerfectNeg === "Having verified invariant bounds, the kernel does not abort." &&
        partPassiveGuarded === "The batches are aligned.",
      doubleNegGuardValid:
        doubleNegGuarded === "does not stabilize",
      unstressedCvcValid:
        NaturalLanguageSynthesizer.conjugateVerb("open", "It", "past") === "opened" &&
        NaturalLanguageSynthesizer.conjugateVerb("edit", "It", "past") === "edited" &&
        NaturalLanguageSynthesizer.conjugateVerb("exit", "It", "past") === "exited" &&
        NaturalLanguageSynthesizer.conjugateVerb("need", "It", "past") === "needed" &&
        NaturalLanguageSynthesizer.conjugateVerb("stop", "It", "past") === "stopped" &&
        NaturalLanguageSynthesizer.conjugateVerb("commit", "It", "past") === "committed",
      modalPassValid:
        modalPassiveDecl === "The manifold would be stabilized by the SMF solver." &&
        modalCannotPass === "Critical invariants cannot be forgotten by swarm peers." &&
        modalPassPerfNeg === "The batch would not have been aligned by orchestrator." &&
        modalPassNegInq === "Could SDR bounds not be shaken by solver?" &&
        modalActiveInq === "Could the SMF solver stabilize noisy trajectories?",
      counterfactualPassValid:
        cfSubjPassive === "Noise variance were bounded." &&
        cfPerfPassInq === "Had the batch been aligned?",
      compCounterfactualCorefValid:
        compCounterfactual === "If noise variance were not bounded, latent trajectories would not be stabilized." &&
        compCondPassCoref === "If the manifold were constrained, it would be stabilized." &&
        compCondPassInq === "Would the manifold be stabilized if it were constrained?",
      phase751HygieneValid:
        tvmFocalTopic === "continuous consistency flow" &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("10") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("v") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("ten") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("subvert") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("evolve") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("continuous consistency flow") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("sparse invariants") &&
        !/\b10\b|\bv\b|\bten\b|\bsubvert\b|clarify why/i.test(tvmDescClean || "") &&
        !/\ban (?:emergent )?evolve\b/i.test(tvmPathClean || "") &&
        !/\?|\bv,\s*ten\b|\bsubvert\b/i.test(tvmCausalClean || ""),
      phase752HygieneValid:
        !NaturalLanguageSynthesizer._isValidNominalConcept("regarding") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("accomplish") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("determinative") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("ecmwf") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("noaa") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("determinative constraint") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("consistency trajectory") &&
        !/\b(?:regarding|determinative)\b/i.test(ctmRelClean || "") &&
        !/\b(?:regarding|accomplish|determinative|ecmwf)\b/i.test(ctmStreamClean || "") &&
        !/\b(?:regarding|accomplish|determinative|ecmwf)\b/i.test(ctmDescClean || ""),
      phase753HygieneValid:
        !NaturalLanguageSynthesizer._isValidNominalConcept("fulfill") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("assess") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("socrates") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("plato") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("internal") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("meta_domain_sentence") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("invariant_L3_1") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("causality and mechanism") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("coherent benevolence") &&
        pcmMassNounNP1 === "benevolence" &&
        pcmMassNounNP2 === "coherent benevolence" &&
        pcmRefinedMassNoun === "System builds coherent benevolence within active reasoning." &&
        !/\b(?:internal\s+interacts|fulfill|socrates)\b/i.test(pcmStreamClean || "") &&
        /\bsystem\b/i.test(pcmStreamClean || "") &&
        Boolean(pcmQaProbe) &&
        !/\bWhere\s+does\s+[^?]+\brepresents\b/i.test(pcmQaProbe?.question || "") &&
        !/meta_domain_sentence|invariant_l\d+|octet_forest|macro_rl/i.test(pcmQaProbe?.retrievedAnswer || ""),
      lfmDescSparse,
      lfmCloudSparse,
      lfmStreamClean,
      lfmGoalRejectMerge,
      lfmGoalRejectDevSecOps,
      lfmGoalRejectCore,
      lfmGoalRejectModest,
      phase754HygieneValid:
        !NaturalLanguageSynthesizer._isValidNominalConcept("merge") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("combine") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("modest") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("felicitous") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("core") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("input") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("devsecops") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("mlops") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("anima") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("blizzard") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("router") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("gentleness") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("core invariants") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("lagrangian flow") &&
        lfmDescSparse.split(/[.!?]+/).filter((s: string) => s.trim().length > 4).length >= 2 &&
        !/represents an active core concept in the knowledge base/i.test(lfmDescSparse || "") &&
        lfmCloudSparse.split(/[.!?]+/).filter((s: string) => s.trim().length > 4).length >= 2 &&
        !/\b(?:merge|modest|devsecops|anima|blizzard|router|gentleness)\b/i.test(lfmStreamClean || "") &&
        lfmGoalRejectMerge === null &&
        lfmGoalRejectDevSecOps === null &&
        lfmGoalRejectCore === null &&
        lfmGoalRejectModest === null,
      amStreamClean,
      amCloudEchoClean,
      amGoalConceptsSynth,
      amGoalQuerySynth,
      phase755HygieneValid:
        !NaturalLanguageSynthesizer._isValidNominalConcept("mycorrhiza") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("synteny") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("acoustics") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("xylem") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("phonon") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("concepts") &&
        !NaturalLanguageSynthesizer._isValidNominalConcept("query") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("adjoint matching") &&
        NaturalLanguageSynthesizer._isValidNominalConcept("pontryagin costate") &&
        !/\b(?:mycorrhiza|synteny|acoustics|xylem|phonon|tokamak)\b/i.test(amStreamClean || "") &&
        !/\b(?:intrinsically\b[^.!?]*\bintrinsic|structurally\b[^.!?]*\bstructural|structures\b[^.!?]*\bstructural)\b/i.test(amCloudEchoClean || "") &&
        !/\b(?:regarding concepts|regarding query|associative links|inferential coherence)\b/i.test(`${amGoalConceptsSynth || ""} ${amGoalQuerySynth || ""}`) &&
        amGoalRejectConcepts === null &&
        amGoalRejectQuery === null &&
        amGoalRejectMycorrhiza === null,
    };
  });

  // Also test laboratory page Card 85, Card 86, Card 87, Card 88 (SVGD), & Card 89 (HMC+NUTS)
  console.log(`[Audit] Main page feedAudit complete (${(performance.now() - tBoot0).toFixed(0)} ms elapsed)`);
  await page.goto(`${baseUrl}/topological_intelligence_experiment.html`, {
    waitUntil: "domcontentloaded",
    timeout: 25000,
  });
  console.log(`[Audit] Lab page loaded (${(performance.now() - tBoot0).toFixed(0)} ms elapsed)`);
  await page.click("#btnUKFExact");
  const labCard85Status = await page.textContent("#ukfBadge");
  await page.click("#btnSMCExact");
  const labCard86ExactStatus = await page.textContent("#smcBadge");
  await page.click("#btnSMCBimodalAB");
  const labCard86BimodalStatus = await page.textContent("#smcBadge");
  await page.click("#btnSMCFlareVeto");
  const labCard86VetoStatus = await page.textContent("#smcBadge");
  await page.click("#btnIMMExact");
  const labCard87ExactStatus = await page.textContent("#immBadge");
  await page.click("#btnIMMSwitchAB");
  const labCard87SwitchStatus = await page.textContent("#immBadge");
  await page.click("#btnIMMFlareVeto");
  const labCard87VetoStatus = await page.textContent("#immBadge");
  await page.click("#btnSVGDExact");
  const labCard88ExactStatus = await page.textContent("#svgdBadge");
  await page.click("#btnSVGDBimodalAB");
  const labCard88BimodalStatus = await page.textContent("#svgdBadge");
  await page.click("#btnSVGDFlareVeto");
  const labCard88VetoStatus = await page.textContent("#svgdBadge");
  await page.click("#btnHMCExact");
  const labCard89ExactStatus = await page.textContent("#hmcBadge");
  await page.click("#btnHMCAvRWMH");
  const labCard89ValleyStatus = await page.textContent("#hmcBadge");
  await page.click("#btnHMCFlareVeto");
  const labCard89VetoStatus = await page.textContent("#hmcBadge");
  await page.click("#btnESSExact");
  const labCard90ExactStatus = await page.textContent("#essBadge");
  await page.click("#btnESSRidgeAB");
  const labCard90RidgeStatus = await page.textContent("#essBadge");
  await page.click("#btnESSFlareVeto");
  const labCard90VetoStatus = await page.textContent("#essBadge");
  await page.click("#btnESSSpeed");
  const labCard90SpeedStatus = await page.textContent("#essBadge");
  await page.click("#btnRMHMCExact");
  const labCard91ExactStatus = await page.textContent("#rmhmcBadge");
  await page.click("#btnRMHMCFunnelAB");
  const labCard91FunnelStatus = await page.textContent("#rmhmcBadge");
  await page.click("#btnRMHMCFlareVeto");
  const labCard91VetoStatus = await page.textContent("#rmhmcBadge");
  await page.click("#btnRMHMCSpeed");
  const labCard91SpeedStatus = await page.textContent("#rmhmcBadge");
  await page.click("#btnPTHMCExact");
  const labCard92ExactStatus = await page.textContent("#ptHmcBadge");
  await page.click("#btnPTHMCBarrierAB");
  const labCard92BarrierStatus = await page.textContent("#ptHmcBadge");
  await page.click("#btnPTHMCTunnel");
  const labCard92TunnelStatus = await page.textContent("#ptHmcBadge");
  await page.click("#btnPTHMCFlareVeto");
  const labCard92VetoStatus = await page.textContent("#ptHmcBadge");
  await page.click("#btnPTHMCSpeed");
  const labCard92SpeedStatus = await page.textContent("#ptHmcBadge");
  await page.click("#btnAISExact");
  const labCard93ExactStatus = await page.textContent("#aisBadge");
  await page.click("#btnAISShiftedAB");
  const labCard93ShiftedStatus = await page.textContent("#aisBadge");
  await page.click("#btnAISWorkFluct");
  const labCard93WorkStatus = await page.textContent("#aisBadge");
  await page.click("#btnAISFlareVeto");
  const labCard93VetoStatus = await page.textContent("#aisBadge");
  await page.click("#btnAISSpeed");
  const labCard93SpeedStatus = await page.textContent("#aisBadge");
  await page.click("#btnMBARExact");
  const labCard94ExactStatus = await page.textContent("#mbarBadge");
  await page.click("#btnMBARBarrierAB");
  const labCard94BarrierStatus = await page.textContent("#mbarBadge");
  await page.click("#btnMBARTIOverlap");
  const labCard94TIStatus = await page.textContent("#mbarBadge");
  await page.click("#btnMBARFlareVeto");
  const labCard94VetoStatus = await page.textContent("#mbarBadge");
  await page.click("#btnMBARSpeed");
  const labCard94SpeedStatus = await page.textContent("#mbarBadge");
  await page.click("#btnMetaDExact");
  const labCard95ExactStatus = await page.textContent("#metadBadge");
  await page.click("#btnMetaDBarrierAB");
  const labCard95BarrierStatus = await page.textContent("#metadBadge");
  await page.click("#btnMetaDFlatness");
  const labCard95FlatnessStatus = await page.textContent("#metadBadge");
  await page.click("#btnMetaDFlareVeto");
  const labCard95VetoStatus = await page.textContent("#metadBadge");
  await page.click("#btnMetaDSpeed");
  const labCard95SpeedStatus = await page.textContent("#metadBadge");
  await page.click("#btnOPESExact");
  const labCard96ExactStatus = await page.textContent("#opesBadge");
  await page.click("#btnOPESBarrierAB");
  const labCard96BarrierStatus = await page.textContent("#opesBadge");
  await page.click("#btnOPESCompression");
  const labCard96CompStatus = await page.textContent("#opesBadge");
  await page.click("#btnOPESFlareVeto");
  const labCard96VetoStatus = await page.textContent("#opesBadge");
  await page.click("#btnOPESSpeed");
  const labCard96SpeedStatus = await page.textContent("#opesBadge");
  await page.click("#btnStringExact");
  const labCard97ExactStatus = await page.textContent("#stringBadge");
  await page.click("#btnStringBarrierAB");
  const labCard97BarrierStatus = await page.textContent("#stringBadge");
  await page.click("#btnStringCommittor");
  const labCard97CommittorStatus = await page.textContent("#stringBadge");
  await page.click("#btnStringFlareVeto");
  const labCard97VetoStatus = await page.textContent("#stringBadge");
  await page.click("#btnStringSpeed");
  const labCard97SpeedStatus = await page.textContent("#stringBadge");
  await page.click("#btnTPSExact");
  const labCard98ExactStatus = await page.textContent("#tpsBadge");
  await page.click("#btnTPSRateAB");
  const labCard98RateStatus = await page.textContent("#tpsBadge");
  await page.click("#btnTPSKappa");
  const labCard98KappaStatus = await page.textContent("#tpsBadge");
  await page.click("#btnTPSFlareVeto");
  const labCard98VetoStatus = await page.textContent("#tpsBadge");
  await page.click("#btnTPSSpeed");
  const labCard98SpeedStatus = await page.textContent("#tpsBadge");
  await page.click("#btnFFSExact");
  const labCard99ExactStatus = await page.textContent("#ffsBadge");
  await page.click("#btnFFSRateAB");
  const labCard99RateStatus = await page.textContent("#ffsBadge");
  await page.click("#btnFFSStages");
  const labCard99StagesStatus = await page.textContent("#ffsBadge");
  await page.click("#btnFFSFlares");
  const labCard99VetoStatus = await page.textContent("#ffsBadge");
  await page.click("#btnFFSSpeed");
  const labCard99SpeedStatus = await page.textContent("#ffsBadge");
  await page.click("#btnMilestoningExact");
  const labCard100ExactStatus = await page.textContent("#milestoningBadge");
  await page.click("#btnMilestoningRateAB");
  const labCard100RateStatus = await page.textContent("#milestoningBadge");
  await page.click("#btnMilestoningFlux");
  const labCard100FluxStatus = await page.textContent("#milestoningBadge");
  await page.click("#btnMilestoningFlares");
  const labCard100VetoStatus = await page.textContent("#milestoningBadge");
  await page.click("#btnMilestoningSpeed");
  const labCard100SpeedStatus = await page.textContent("#milestoningBadge");
  await page.click("#btnWEExact");
  const labCard101ExactStatus = await page.textContent("#weBadge");
  await page.click("#btnWERateAB");
  const labCard101RateStatus = await page.textContent("#weBadge");
  await page.click("#btnWEWeights");
  const labCard101WeightsStatus = await page.textContent("#weBadge");
  await page.click("#btnWEFlares");
  const labCard101VetoStatus = await page.textContent("#weBadge");
  await page.click("#btnWESpeed");
  const labCard101SpeedStatus = await page.textContent("#weBadge");
  await page.click("#btnRESTARTExact");
  const labCard102ExactStatus = await page.textContent("#restartBadge");
  await page.click("#btnRESTARTRateAB");
  const labCard102RateStatus = await page.textContent("#restartBadge");
  await page.click("#btnRESTARTTails");
  const labCard102TailsStatus = await page.textContent("#restartBadge");
  await page.click("#btnRESTARTFlares");
  const labCard102VetoStatus = await page.textContent("#restartBadge");
  await page.click("#btnRESTARTSpeed");
  const labCard102SpeedStatus = await page.textContent("#restartBadge");
  await page.click("#btnAMSExact");
  const labCard103ExactStatus = await page.textContent("#amsBadge");
  await page.click("#btnAMSRateAB");
  const labCard103RateStatus = await page.textContent("#amsBadge");
  await page.click("#btnAMSLadder");
  const labCard103LadderStatus = await page.textContent("#amsBadge");
  await page.click("#btnAMSFlares");
  const labCard103VetoStatus = await page.textContent("#amsBadge");
  await page.click("#btnAMSSpeed");
  const labCard103SpeedStatus = await page.textContent("#amsBadge");
  await page.click("#btnMSMExact");
  const labCard104ExactStatus = await page.textContent("#msmBadge");
  await page.click("#btnMSMLagAB");
  const labCard104LagStatus = await page.textContent("#msmBadge");
  await page.click("#btnMSMPCCA");
  const labCard104PCCAStatus = await page.textContent("#msmBadge");
  await page.click("#btnMSMFlares");
  const labCard104VetoStatus = await page.textContent("#msmBadge");
  await page.click("#btnMSMSpeed");
  const labCard104SpeedStatus = await page.textContent("#msmBadge");
  await page.click("#btnTPTExact");
  const labCard105ExactStatus = await page.textContent("#tptBadge");
  await page.click("#btnTPTCurrentAB");
  const labCard105ABStatus = await page.textContent("#tptBadge");
  await page.click("#btnTPTPaths");
  const labCard105PathsStatus = await page.textContent("#tptBadge");
  await page.click("#btnTPTFlares");
  const labCard105VetoStatus = await page.textContent("#tptBadge");
  await page.click("#btnTPTSpeed");
  const labCard105SpeedStatus = await page.textContent("#tptBadge");
  await page.click("#btnGMAMExact");
  const labCard106ExactStatus = await page.textContent("#gmamBadge");
  await page.click("#btnGMAMKramersAB");
  const labCard106ABStatus = await page.textContent("#gmamBadge");
  await page.click("#btnGMAMAsym");
  const labCard106AsymStatus = await page.textContent("#gmamBadge");
  await page.click("#btnGMAMFlares");
  const labCard106VetoStatus = await page.textContent("#gmamBadge");
  await page.click("#btnGMAMSpeed");
  const labCard106SpeedStatus = await page.textContent("#gmamBadge");
  await page.click("#btnSBExact");
  const labCard107ExactStatus = await page.textContent("#sbBadge");
  await page.click("#btnSBControlAB");
  const labCard107ABStatus = await page.textContent("#sbBadge");
  await page.click("#btnSBCurlBridge");
  const labCard107BridgeStatus = await page.textContent("#sbBadge");
  await page.click("#btnSBFlares");
  const labCard107VetoStatus = await page.textContent("#sbBadge");
  await page.click("#btnSBSpeed");
  const labCard107SpeedStatus = await page.textContent("#sbBadge");
  await page.click("#btnPFODEExact");
  const labCard108ExactStatus = await page.textContent("#pfodeBadge");
  await page.click("#btnPFODEScoreAB");
  const labCard108ABStatus = await page.textContent("#pfodeBadge");
  await page.click("#btnPFODELikelihood");
  const labCard108LLStatus = await page.textContent("#pfodeBadge");
  await page.click("#btnPFODEFlares");
  const labCard108VetoStatus = await page.textContent("#pfodeBadge");
  await page.click("#btnPFODESpeed");
  const labCard108SpeedStatus = await page.textContent("#pfodeBadge");
  await page.click("#btnCFMExact");
  const labCard109ExactStatus = await page.textContent("#cfmBadge");
  await page.click("#btnCFMAB");
  const labCard109ABStatus = await page.textContent("#cfmBadge");
  await page.click("#btnCFMStraight");
  const labCard109StraightStatus = await page.textContent("#cfmBadge");
  await page.click("#btnCFMFlares");
  const labCard109VetoStatus = await page.textContent("#cfmBadge");
  await page.click("#btnCFMSpeed");
  const labCard109SpeedStatus = await page.textContent("#cfmBadge");
  await page.click("#btnSIExact");
  const labCard110ExactStatus = await page.textContent("#siBadge");
  await page.click("#btnSIAB");
  const labCard110ABStatus = await page.textContent("#siBadge");
  await page.click("#btnSIConsistency");
  const labCard110GapStatus = await page.textContent("#siBadge");
  await page.click("#btnSIVeto");
  const labCard110VetoStatus = await page.textContent("#siBadge");
  await page.click("#btnSISpeed");
  const labCard110SpeedStatus = await page.textContent("#siBadge");
  await page.click("#btnSCExact");
  const labCard111ExactStatus = await page.textContent("#scBadge");
  await page.click("#btnSCAB");
  const labCard111ABStatus = await page.textContent("#scBadge");
  await page.click("#btnSCDyadic");
  const labCard111DyadicStatus = await page.textContent("#scBadge");
  await page.click("#btnSCVeto");
  const labCard111VetoStatus = await page.textContent("#scBadge");
  await page.click("#btnSCSpeed");
  const labCard111SpeedStatus = await page.textContent("#scBadge");
  await page.click("#btnMFExact");
  const labCard112ExactStatus = await page.textContent("#mfBadge");
  await page.click("#btnMFAB");
  const labCard112ABStatus = await page.textContent("#mfBadge");
  await page.click("#btnMFJVP");
  const labCard112JVPStatus = await page.textContent("#mfBadge");
  await page.click("#btnMFVeto");
  const labCard112VetoStatus = await page.textContent("#mfBadge");
  await page.click("#btnMFSpeed");
  const labCard112SpeedStatus = await page.textContent("#mfBadge");
  await page.click("#btnTrigScmExact");
  const labCard113ExactStatus = await page.textContent("#trigScmBadge");
  await page.click("#btnTrigScmAB");
  const labCard113ABStatus = await page.textContent("#trigScmBadge");
  await page.click("#btnTrigScmTangent");
  const labCard113TangentStatus = await page.textContent("#trigScmBadge");
  await page.click("#btnTrigScmVeto");
  const labCard113VetoStatus = await page.textContent("#trigScmBadge");
  await page.click("#btnTrigScmSpeed");
  const labCard113SpeedStatus = await page.textContent("#trigScmBadge");
  await page.click("#btnAyfExact");
  const labCard114ExactStatus = await page.textContent("#ayfBadge");
  await page.click("#btnAyfAB");
  const labCard114ABStatus = await page.textContent("#ayfBadge");
  await page.click("#btnAyfResiduals");
  const labCard114ResidualsStatus = await page.textContent("#ayfBadge");
  await page.click("#btnAyfVeto");
  const labCard114VetoStatus = await page.textContent("#ayfBadge");
  await page.click("#btnAyfSpeed");
  const labCard114SpeedStatus = await page.textContent("#ayfBadge");
  await page.click("#btnImmFlowExact");
  const labCard115ExactStatus = await page.textContent("#immFlowBadge");
  await page.click("#btnImmFlowAB");
  const labCard115ABStatus = await page.textContent("#immFlowBadge");
  await page.click("#btnImmFlowKernel");
  const labCard115KernelStatus = await page.textContent("#immFlowBadge");
  await page.click("#btnImmFlowVeto");
  const labCard115VetoStatus = await page.textContent("#immFlowBadge");
  await page.click("#btnImmFlowSpeed");
  const labCard115SpeedStatus = await page.textContent("#immFlowBadge");
  await page.click("#btnSmfExact");
  const labCard116ExactStatus = await page.textContent("#smfBadge");
  await page.click("#btnSmfAB");
  const labCard116ABStatus = await page.textContent("#smfBadge");
  await page.click("#btnSmfSplit");
  const labCard116SplitStatus = await page.textContent("#smfBadge");
  await page.click("#btnSmfVeto");
  const labCard116VetoStatus = await page.textContent("#smfBadge");
  await page.click("#btnSmfSpeed");
  const labCard116SpeedStatus = await page.textContent("#smfBadge");
  await page.click("#btnTvmExact");
  const labCard117ExactStatus = await page.textContent("#tvmBadge");
  await page.click("#btnTvmAB");
  const labCard117ABStatus = await page.textContent("#tvmBadge");
  await page.click("#btnTvmTermGap");
  const labCard117TermGapStatus = await page.textContent("#tvmBadge");
  await page.click("#btnTvmVeto");
  const labCard117VetoStatus = await page.textContent("#tvmBadge");
  await page.click("#btnTvmSpeed");
  const labCard117SpeedStatus = await page.textContent("#tvmBadge");
  await page.click("#btnCtmExact");
  const labCard118ExactStatus = await page.textContent("#ctmBadge");
  await page.click("#btnCtmAB");
  const labCard118ABStatus = await page.textContent("#ctmBadge");
  await page.click("#btnCtmSoftGap");
  const labCard118SoftGapStatus = await page.textContent("#ctmBadge");
  await page.click("#btnCtmVeto");
  const labCard118VetoStatus = await page.textContent("#ctmBadge");
  await page.click("#btnCtmSpeed");
  const labCard118SpeedStatus = await page.textContent("#ctmBadge");
  await page.click("#btnPcmExact");
  const labCard119ExactStatus = await page.textContent("#pcmBadge");
  await page.click("#btnPcmAB");
  const labCard119ABStatus = await page.textContent("#pcmBadge");
  await page.click("#btnPcmPhaseGap");
  const labCard119PhaseGapStatus = await page.textContent("#pcmBadge");
  await page.click("#btnPcmVeto");
  const labCard119VetoStatus = await page.textContent("#pcmBadge");
  await page.click("#btnPcmSpeed");
  const labCard119SpeedStatus = await page.textContent("#pcmBadge");
  await page.click("#btnLfmExact");
  const labCard120ExactStatus = await page.textContent("#lfmBadge");
  await page.click("#btnLfmAB");
  const labCard120ABStatus = await page.textContent("#lfmBadge");
  await page.click("#btnLfmCurvGap");
  const labCard120CurvGapStatus = await page.textContent("#lfmBadge");
  await page.click("#btnLfmVeto");
  const labCard120VetoStatus = await page.textContent("#lfmBadge");
  await page.click("#btnLfmSpeed");
  const labCard120SpeedStatus = await page.textContent("#lfmBadge");
  await page.click("#btnAmExact");
  const labCard121ExactStatus = await page.textContent("#amBadge");
  await page.click("#btnAmAB");
  const labCard121ABStatus = await page.textContent("#amBadge");
  await page.click("#btnAmActionGap");
  const labCard121ActionGapStatus = await page.textContent("#amBadge");
  await page.click("#btnAmVeto");
  const labCard121VetoStatus = await page.textContent("#amBadge");
  await page.click("#btnAmSpeed");
  const labCard121SpeedStatus = await page.textContent("#amBadge");
  await page.click("#btnSocmExact");
  const labCard122ExactStatus = await page.textContent("#socmBadge");
  await page.click("#btnSocmAB");
  const labCard122ABStatus = await page.textContent("#socmBadge");
  await page.click("#btnSocmCtrlGap");
  const labCard122CtrlStatus = await page.textContent("#socmBadge");
  await page.click("#btnSocmVeto");
  const labCard122VetoStatus = await page.textContent("#socmBadge");
  await page.click("#btnSocmSpeed");
  const labCard122SpeedStatus = await page.textContent("#socmBadge");
  await page.click("#btnMdlfExact");
  const labCard123ExactStatus = await page.textContent("#mdlfBadge");
  await page.click("#btnMdlfAB");
  const labCard123ABStatus = await page.textContent("#mdlfBadge");
  await page.click("#btnMdlfWisdom");
  const labCard123WisdomStatus = await page.textContent("#mdlfBadge");
  await page.click("#btnMdlfVeto");
  const labCard123VetoStatus = await page.textContent("#mdlfBadge");
  await page.click("#btnMdlfSpeed");
  const labCard123SpeedStatus = await page.textContent("#mdlfBadge");
  console.log(`[Audit] All lab cards 85-123 verified (${(performance.now() - tBoot0).toFixed(0)} ms elapsed)`);

  await browser.close();

  const repRatio =
    feedAudit.lines.length > 0
      ? Number((1 - feedAudit.uniqueNormCount / feedAudit.lines.length).toFixed(3))
      : 0;

  const smcModeErr = feedAudit.smcBimodalEval?.bimodal
    ? Math.min(
        Math.abs(feedAudit.smcBimodalEval.bimodal.negModeMean + 2.0),
        Math.abs(feedAudit.smcBimodalEval.bimodal.posModeMean - 2.0)
      )
    : feedAudit.distToNearestMode;

  const report = {
    bootTimeMs,
    pageErrors,
    flywheelErrors: feedAudit.flywheelErrors,
    terminalLineCount: feedAudit.lines.length,
    uniqueTerminalLines: feedAudit.uniqueNormCount,
    flywheelSpamCount: feedAudit.flywheelSpamCount,
    repetitionRatio: repRatio,
    dialogueReplies,
    sampleTerminalLines: feedAudit.lines.slice(-15),
    entropySeries,
    coherenceSeries,
    agentWisdomSeries,
    flywheelBefore: feedAudit.flywheelBefore,
    flywheelAfterDuplicateStress: feedAudit.flywheelAfterDuplicateStress,
    longHorizonBefore: feedAudit.longHorizonBefore,
    longHorizonAfterIdleStress: feedAudit.longHorizonAfterIdleStress,
    bimodalContradictionAudit: {
      unimodalCollapseMean: Number(feedAudit.unimodalMean.toFixed(4)),
      unimodalCollapseError: Number(feedAudit.distToNearestMode.toFixed(4)),
      smcMounted: Boolean(feedAudit.smcBimodalEval),
      smcBimodalModes: feedAudit.smcBimodalEval?.bimodal || null,
      smcDeltaEntropyBits: feedAudit.smcBimodalEval?.deltaEntropyBits ?? null,
      smcModeError: Number(smcModeErr.toFixed(4)),
    },
    labCard85Status: (labCard85Status || "").trim(),
    labCard86ExactStatus: (labCard86ExactStatus || "").trim(),
    labCard86BimodalStatus: (labCard86BimodalStatus || "").trim(),
    labCard86VetoStatus: (labCard86VetoStatus || "").trim(),
    immAudit: {
      immMounted: Boolean(feedAudit.immSwitchEval),
      deltaEntropyBits: feedAudit.immSwitchEval?.deltaEntropyBits ?? null,
      peakManeuverProb: feedAudit.immSwitchEval?.peakManeuverProb ?? null,
      flareQuarantined: Boolean(feedAudit.immFlareVeto?.quarantined),
      syncStallMs: feedAudit.immSwitchEval?.syncStallMs ?? null,
    },
    labCard87ExactStatus: (labCard87ExactStatus || "").trim(),
    labCard87SwitchStatus: (labCard87SwitchStatus || "").trim(),
    labCard87VetoStatus: (labCard87VetoStatus || "").trim(),
    svgdAudit: {
      svgdMounted: Boolean(feedAudit.svgdEval),
      deltaEntropyBits: feedAudit.svgdEval?.deltaEntropyBits ?? null,
      posterior: feedAudit.svgdEval?.posterior || null,
      flareQuarantined: Boolean(feedAudit.svgdFlareVeto?.quarantined),
      syncStallMs: feedAudit.svgdEval?.syncStallMs ?? null,
    },
    labCard88ExactStatus: (labCard88ExactStatus || "").trim(),
    labCard88BimodalStatus: (labCard88BimodalStatus || "").trim(),
    labCard88VetoStatus: (labCard88VetoStatus || "").trim(),
    interplaySemanticAudit: {
      interplayCount: feedAudit.interplayLines.length,
      invalidConfMatches: feedAudit.invalidConfMatches,
      leakedHashMatches: feedAudit.leakedHashMatches,
      pluralEvaluatesMatches: feedAudit.pluralEvaluatesMatches,
    },
    hmcAudit: {
      hmcMounted: Boolean(feedAudit.hmcEval),
      reversibilityDefect: feedAudit.hmcEval?.reversibilityDefect ?? null,
      ess: feedAudit.hmcEval?.ess ?? null,
      deltaEntropyBits: feedAudit.hmcEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.hmcFlareVeto?.quarantined),
      syncStallMs: feedAudit.hmcEval?.syncStallMs ?? null,
    },
    labCard89ExactStatus: (labCard89ExactStatus || "").trim(),
    labCard89ValleyStatus: (labCard89ValleyStatus || "").trim(),
    labCard89VetoStatus: (labCard89VetoStatus || "").trim(),
    essAudit: {
      essMounted: Boolean(feedAudit.essEval),
      choleskyDefect: feedAudit.essEval?.choleskyDefect ?? null,
      ess: feedAudit.essEval?.ess ?? null,
      bracketShrinks: feedAudit.essEval?.bracketShrinks ?? null,
      deltaEntropyBits: feedAudit.essEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.essFlareVeto?.quarantined),
      syncStallMs: feedAudit.essEval?.syncStallMs ?? null,
    },
    semanticPhase724Audit: {
      syntheticMemoirLeaks: feedAudit.syntheticMemoirLeaks,
      nestedLogicCascadeMatches: feedAudit.nestedLogicCascadeMatches,
    },
    labCard90ExactStatus: (labCard90ExactStatus || "").trim(),
    labCard90RidgeStatus: (labCard90RidgeStatus || "").trim(),
    labCard90VetoStatus: (labCard90VetoStatus || "").trim(),
    labCard90SpeedStatus: (labCard90SpeedStatus || "").trim(),
    rmhmcAudit: {
      rmhmcMounted: Boolean(feedAudit.rmhmcEval),
      minSoftLambda: feedAudit.rmhmcEval?.minSoftLambda ?? null,
      reversibilityDefect: feedAudit.rmhmcEval?.reversibilityDefect ?? null,
      ess: feedAudit.rmhmcEval?.ess ?? null,
      acceptRate: feedAudit.rmhmcEval?.acceptRate ?? null,
      deltaEntropyBits: feedAudit.rmhmcEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.rmhmcFlareVeto?.quarantined),
      syncStallMs: feedAudit.rmhmcEval?.syncStallMs ?? null,
    },
    semanticPhase725Audit: {
      thirdPersonGoalLeaks: feedAudit.thirdPersonGoalLeaks,
    },
    labCard91ExactStatus: (labCard91ExactStatus || "").trim(),
    labCard91FunnelStatus: (labCard91FunnelStatus || "").trim(),
    labCard91VetoStatus: (labCard91VetoStatus || "").trim(),
    labCard91SpeedStatus: (labCard91SpeedStatus || "").trim(),
    ptHmcAudit: {
      ptHmcMounted: Boolean(feedAudit.ptHmcEval),
      roundTrips: feedAudit.ptHmcEval?.roundTrips ?? null,
      leftModeFrac: feedAudit.ptHmcEval?.leftModeFrac ?? null,
      ess: feedAudit.ptHmcEval?.ess ?? null,
      exactLogZ: feedAudit.ptHmcEval?.exactLogZ ?? null,
      bridgeLogZ: feedAudit.ptHmcEval?.bridgeLogZ ?? null,
      bridgeErr: feedAudit.ptHmcEval?.bridgeErr ?? null,
      reversibilityDefect: feedAudit.ptHmcEval?.reversibilityDefect ?? null,
      deltaEntropyBits: feedAudit.ptHmcEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.ptHmcFlareVeto?.quarantined),
      syncStallMs: feedAudit.ptHmcEval?.syncStallMs ?? null,
    },
    semanticPhase726Audit: {
      subLexicalAxiomLeaks: feedAudit.subLexicalAxiomLeaks,
    },
    labCard92ExactStatus: (labCard92ExactStatus || "").trim(),
    labCard92BarrierStatus: (labCard92BarrierStatus || "").trim(),
    labCard92TunnelStatus: (labCard92TunnelStatus || "").trim(),
    labCard92VetoStatus: (labCard92VetoStatus || "").trim(),
    labCard92SpeedStatus: (labCard92SpeedStatus || "").trim(),
    aisAudit: {
      aisMounted: Boolean(feedAudit.aisEval),
      ess: feedAudit.aisEval?.ess ?? null,
      naiveEss: feedAudit.aisEval?.naiveEss ?? null,
      essGain: feedAudit.aisEval?.essGain ?? null,
      exactLogZ: feedAudit.aisEval?.exactLogZ ?? null,
      aisLogZ: feedAudit.aisEval?.aisLogZ ?? null,
      logZErr: feedAudit.aisEval?.logZErr ?? null,
      leftWeight: feedAudit.aisEval?.leftWeight ?? null,
      dissipatedWork: feedAudit.aisEval?.dissipatedWork ?? null,
      reversibilityDefect: feedAudit.aisEval?.reversibilityDefect ?? null,
      deltaEntropyBits: feedAudit.aisEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.aisFlareVeto?.quarantined),
      syncStallMs: feedAudit.aisEval?.syncStallMs ?? null,
    },
    semanticPhase727Audit: {
      tautologicalGoalLeaks: feedAudit.tautologicalGoalLeaks,
    },
    labCard93ExactStatus: (labCard93ExactStatus || "").trim(),
    labCard93ShiftedStatus: (labCard93ShiftedStatus || "").trim(),
    labCard93WorkStatus: (labCard93WorkStatus || "").trim(),
    labCard93VetoStatus: (labCard93VetoStatus || "").trim(),
    labCard93SpeedStatus: (labCard93SpeedStatus || "").trim(),
    mbarAudit: {
      mbarMounted: Boolean(feedAudit.mbarEval),
      residual: feedAudit.mbarEval?.residual ?? null,
      ess: feedAudit.mbarEval?.ess ?? null,
      deltaFLR: feedAudit.mbarEval?.deltaFLR ?? null,
      exactDeltaFLR: feedAudit.mbarEval?.exactDeltaFLR ?? null,
      deltaFErr: feedAudit.mbarEval?.deltaFErr ?? null,
      barrierPMF: feedAudit.mbarEval?.barrierPMF ?? null,
      exactBarrier: feedAudit.mbarEval?.exactBarrier ?? null,
      maxMBARTIDiff: feedAudit.mbarEval?.maxMBARTIDiff ?? null,
      deltaEntropyBits: feedAudit.mbarEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.mbarFlareVeto?.quarantined),
      syncStallMs: feedAudit.mbarEval?.syncStallMs ?? null,
    },
    semanticPhase728Audit: {
      machineEdgeTargetLeaks: feedAudit.machineEdgeTargetLeaks,
      bareVerbSeedLeaks: feedAudit.bareVerbSeedLeaks,
    },
    labCard94ExactStatus: (labCard94ExactStatus || "").trim(),
    labCard94BarrierStatus: (labCard94BarrierStatus || "").trim(),
    labCard94TIStatus: (labCard94TIStatus || "").trim(),
    labCard94VetoStatus: (labCard94VetoStatus || "").trim(),
    labCard94SpeedStatus: (labCard94SpeedStatus || "").trim(),
    metadAudit: {
      metadMounted: Boolean(feedAudit.metadEval),
      profileRMSE: feedAudit.metadEval?.profileRMSE ?? null,
      deltaFLR: feedAudit.metadEval?.deltaFLR ?? null,
      exactDeltaFLR: feedAudit.metadEval?.exactDeltaFLR ?? null,
      deltaFErr: feedAudit.metadEval?.deltaFErr ?? null,
      wlFlatness: feedAudit.metadEval?.wlFlatness ?? null,
      crossings: feedAudit.metadEval?.crossings ?? null,
      finalHillHeight: feedAudit.metadEval?.finalHillHeight ?? null,
      deltaEntropyBits: feedAudit.metadEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.metadFlareVeto?.quarantined),
      syncStallMs: feedAudit.metadEval?.syncStallMs ?? null,
    },
    semanticPhase729Audit: {
      maxBalancedCoherenceRepeatsPerReply: Math.max(
        0,
        ...dialogueReplies.map((r) => (r.match(/thereby establishing balanced coherence/gi) || []).length)
      ),
      clonedKnowledgeSchemaGoalsCount: feedAudit.lines.filter((l) =>
        /Proposing goal:\s*Integrate the knowledge schemas regarding\b/i.test(l)
      ).length,
    },
    labCard95ExactStatus: (labCard95ExactStatus || "").trim(),
    labCard95BarrierStatus: (labCard95BarrierStatus || "").trim(),
    labCard95FlatnessStatus: (labCard95FlatnessStatus || "").trim(),
    labCard95VetoStatus: (labCard95VetoStatus || "").trim(),
    labCard95SpeedStatus: (labCard95SpeedStatus || "").trim(),
    opesAudit: {
      opesMounted: Boolean(feedAudit.opesEval),
      profileRMSE_OPES: feedAudit.opesEval?.profileRMSE_OPES ?? null,
      profileRMSE_ABF: feedAudit.opesEval?.profileRMSE_ABF ?? null,
      deltaFLR_OPES: feedAudit.opesEval?.deltaFLR_OPES ?? null,
      deltaFLR_ABF: feedAudit.opesEval?.deltaFLR_ABF ?? null,
      exactDeltaFLR: feedAudit.opesEval?.exactDeltaFLR ?? null,
      deltaFErr_OPES: feedAudit.opesEval?.deltaFErr_OPES ?? null,
      deltaFErr_ABF: feedAudit.opesEval?.deltaFErr_ABF ?? null,
      compressionRatio: feedAudit.opesEval?.compressionRatio ?? null,
      crossings: feedAudit.opesEval?.crossings ?? null,
      deltaEntropyBits: feedAudit.opesEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.opesFlareVeto?.quarantined),
      syncStallMs: feedAudit.opesEval?.syncStallMs ?? null,
    },
    semanticPhase730Audit: {
      maxBroaderCogArchRepeatsPerReply: Math.max(
        0,
        ...dialogueReplies.map((r) => (r.match(/the broader cognitive architecture/gi) || []).length)
      ),
      scaffoldNoveltyGoalsCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Assimilate the knowledge schemas|Task Enqueued.*:.*)\bregarding\s+(?:links|schemas|parameters|invariants|boundaries|variables)\b/i.test(l)
      ).length,
    },
    labCard96ExactStatus: (labCard96ExactStatus || "").trim(),
    labCard96BarrierStatus: (labCard96BarrierStatus || "").trim(),
    labCard96CompStatus: (labCard96CompStatus || "").trim(),
    labCard96VetoStatus: (labCard96VetoStatus || "").trim(),
    labCard96SpeedStatus: (labCard96SpeedStatus || "").trim(),
    mfepAudit: {
      mfepMounted: Boolean(feedAudit.mfepEval),
      maxPerpGrad: feedAudit.mfepEval?.maxPerpGrad ?? null,
      meanPerpGrad: feedAudit.mfepEval?.meanPerpGrad ?? null,
      barrierHeight: feedAudit.mfepEval?.barrierHeight ?? null,
      exactBarrier: feedAudit.mfepEval?.exactBarrier ?? null,
      barrierErr: feedAudit.mfepEval?.barrierErr ?? null,
      qAtTS: feedAudit.mfepEval?.qAtTS ?? null,
      qErr: feedAudit.mfepEval?.qErr ?? null,
      arcUniformityCV: feedAudit.mfepEval?.arcUniformityCV ?? null,
      deltaEntropyBits: feedAudit.mfepEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.mfepFlareVeto?.quarantined),
      syncStallMs: feedAudit.mfepEval?.syncStallMs ?? null,
    },
    semanticPhase731Audit: {
      scaffoldVerbNoveltyGoalsCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*)\s*(?:\[(?:increase|decrease|reduce|split|lose|gain|always|never)\]|.*\bregarding\s+(?:increase|decrease|reduce|split|lose|gain|always|never)\b)/i.test(l)
      ).length,
      bracketedTokenListRepliesCount: dialogueReplies.filter((r) =>
        /\[[a-z][a-z0-9_-]*(?:\s*,\s*[a-z][a-z0-9_-]*)+\]/i.test(r)
      ).length,
    },
    labCard97ExactStatus: (labCard97ExactStatus || "").trim(),
    labCard97BarrierStatus: (labCard97BarrierStatus || "").trim(),
    labCard97CommittorStatus: (labCard97CommittorStatus || "").trim(),
    labCard97VetoStatus: (labCard97VetoStatus || "").trim(),
    labCard97SpeedStatus: (labCard97SpeedStatus || "").trim(),
    tpsAudit: {
      tpsMounted: Boolean(feedAudit.tpsEval),
      tpsAcceptRate: feedAudit.tpsEval?.tpsAcceptRate ?? null,
      midpointMean: feedAudit.tpsEval?.midpointMean ?? null,
      dirABFrac: feedAudit.tpsEval?.dirABFrac ?? null,
      kappaInit: feedAudit.tpsEval?.kappaInit ?? null,
      kappaPlat: feedAudit.tpsEval?.kappaPlat ?? null,
      plateauStd: feedAudit.tpsEval?.plateauStd ?? null,
      kTST: feedAudit.tpsEval?.kTST ?? null,
      kBC: feedAudit.tpsEval?.kBC ?? null,
      tpsYieldGain: feedAudit.tpsRateAB?.tpsYieldGain ?? feedAudit.tpsEval?.tpsYieldGain ?? null,
      bcRelRMSE: feedAudit.tpsRateAB?.bcRelRMSE ?? null,
      tstRelErr: feedAudit.tpsRateAB?.tstRelErr ?? null,
      deltaEntropyBits: feedAudit.tpsEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.tpsFlareVeto?.quarantined),
      syncStallMs: feedAudit.tpsEval?.syncStallMs ?? null,
    },
    semanticPhase732Audit: {
      numeralWordGoalsCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*)\bregarding\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b|Proposing goal:\s*(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\s*$/i.test(l)
      ).length,
      bareVerbConflictRepliesCount: dialogueReplies.filter((r) =>
        /regime split over\b[^:.]*\b(?:increase|increases|decrease|decreases|reduce|reduces|gain|gains)\b|conflicting evidence across\b[^:.]*\b(?:increase|increases|decrease|decreases|reduce|reduces|gain|gains)\b/i.test(r)
      ).length,
    },
    labCard98ExactStatus: (labCard98ExactStatus || "").trim(),
    labCard98RateStatus: (labCard98RateStatus || "").trim(),
    labCard98KappaStatus: (labCard98KappaStatus || "").trim(),
    labCard98VetoStatus: (labCard98VetoStatus || "").trim(),
    labCard98SpeedStatus: (labCard98SpeedStatus || "").trim(),
    ffsAudit: {
      ffsMounted: Boolean(feedAudit.ffsEval),
      phiA: feedAudit.ffsEval?.phiA ?? null,
      cumProb: feedAudit.ffsEval?.cumProb ?? null,
      stageProbs: feedAudit.ffsEval?.stageProbs ?? null,
      kFFS: feedAudit.ffsEval?.kFFS ?? null,
      curlBoost: feedAudit.ffsEval?.curlBoost ?? null,
      saddleYMean: feedAudit.ffsEval?.saddleYMean ?? null,
      ffsRelRMSE: feedAudit.ffsRateAB?.ffsRelRMSE ?? null,
      directRelRMSE: feedAudit.ffsRateAB?.directRelRMSE ?? null,
      varianceReduction: feedAudit.ffsRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.ffsEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.ffsFlareVeto?.quarantined),
      syncStallMs: feedAudit.ffsEval?.syncStallMs ?? null,
    },
    semanticPhase733Audit: {
      bareChangeVerbGoalsCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned)(?:\s*\])?(?:\s|$|[.?!])/i.test(l) ||
        /Contextual Novelty Cloud:\s*\[(?:rise|rises|fall|falls|melt|melts|drop|drops|grow|grows|burn|burns)\]/i.test(l)
      ).length,
      danglingModifierGoalsCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:core|inferential|basic|general|various|multiple)(?:\s*\])?(?:\s|$|[.?!])/i.test(l) ||
        /Contextual Novelty Cloud:\s*\[(?:core|inferential|basic|general|various|multiple)\]/i.test(l)
      ).length,
      truthEchoRepliesCount: dialogueReplies.filter((r) =>
        /\btruth\s+without\s+erasing\s+truth\b/i.test(r)
      ).length,
    },
    labCard99ExactStatus: (labCard99ExactStatus || "").trim(),
    labCard99RateStatus: (labCard99RateStatus || "").trim(),
    labCard99StagesStatus: (labCard99StagesStatus || "").trim(),
    labCard99VetoStatus: (labCard99VetoStatus || "").trim(),
    labCard99SpeedStatus: (labCard99SpeedStatus || "").trim(),
    milestoningAudit: {
      milestoningMounted: Boolean(feedAudit.milestoningEval),
      exact3Defect: feedAudit.milestoningEval?.exact3Defect ?? null,
      exactFluxResidual: feedAudit.milestoningEval?.exactFluxResidual ?? null,
      mfpt: feedAudit.milestoningEval?.mfpt ?? null,
      kMS: feedAudit.milestoningEval?.kMS ?? null,
      kTIS: feedAudit.milestoningEval?.kTIS ?? null,
      pTisBGiven1: feedAudit.milestoningEval?.pTisBGiven1 ?? null,
      msTisParityPct: feedAudit.milestoningEval?.msTisParityPct ?? null,
      curlBoost: feedAudit.milestoningEval?.curlBoost ?? null,
      msRelRMSE: feedAudit.milestoningRateAB?.msRelRMSE ?? null,
      directRelRMSE: feedAudit.milestoningRateAB?.directRelRMSE ?? null,
      varianceReduction: feedAudit.milestoningRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.milestoningEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.milestoningFlareVeto?.quarantined),
      syncStallMs: feedAudit.milestoningEval?.syncStallMs ?? null,
    },
    semanticPhase734Audit: {
      swarmReconnectSpamCount: feedAudit.lines.filter((l) =>
        /PeerJS signaling connection lost \(Could not connect to peer lo16-hive-boot-/i.test(l)
      ).length,
      stemEchoRepliesCount: dialogueReplies.filter((r) =>
        /\bchannels\s+(?:within|across|through)\s+channel\s+modeling\b/i.test(r) ||
        /\b([a-z]{5,})s?\s+(?:within|across|through)\s+\1[a-z]*\s+(?:modeling|dynamics|systems?)\b/i.test(r)
      ).length,
      bareDecisionConflictRepliesCount: dialogueReplies.filter((r) =>
        /regime split over\b[^:.]*,\s*and\s+decision\b/i.test(r)
      ).length,
    },
    labCard100ExactStatus: (labCard100ExactStatus || "").trim(),
    labCard100RateStatus: (labCard100RateStatus || "").trim(),
    labCard100FluxStatus: (labCard100FluxStatus || "").trim(),
    labCard100VetoStatus: (labCard100VetoStatus || "").trim(),
    labCard100SpeedStatus: (labCard100SpeedStatus || "").trim(),
    weAudit: {
      weMounted: Boolean(feedAudit.weEval),
      exact2RelErr: feedAudit.weEval?.exact2RelErr ?? null,
      exact2WeightDefect: feedAudit.weEval?.exact2WeightDefect ?? null,
      kWE: feedAudit.weEval?.kWE ?? null,
      mfptWE: feedAudit.weEval?.mfptWE ?? null,
      weRateErrPct: feedAudit.weEval?.weRateErrPct ?? null,
      maxWeightDefect: feedAudit.weEval?.maxWeightDefect ?? null,
      curlBoost: feedAudit.weEval?.curlBoost ?? null,
      weRelRMSE: feedAudit.weRateAB?.weRelRMSE ?? null,
      directRelRMSE: feedAudit.weRateAB?.directRelRMSE ?? null,
      varianceReduction: feedAudit.weRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.weEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.weFlareVeto?.quarantined),
      syncStallMs: feedAudit.weEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.weDestroyPostSlabSum,
    },
    semanticPhase735Audit: {
      harmonizeCompassionConf: feedAudit.harmonizeCompassionConf,
      falseHarmonizeHarmCount: (() => {
        let count = 0;
        for (let i = 0; i < feedAudit.interplayLines.length; i++) {
          if (/\bharmoniz/i.test(feedAudit.interplayLines[i])) {
            const windowStr = feedAudit.interplayLines.slice(i, i + 10).join(" ");
            if (/\[Compassion\].*Ethical objection: potential harm detected/i.test(windowStr)) count++;
          }
        }
        return count;
      })(),
      colloquialHoHumMatchCount: feedAudit.interplayLines.filter((l) =>
        /Matched existing memory concept:\s*"(?:ho-hum|uh-huh|ha-ha|so-so)"/i.test(l)
      ).length,
      duplicateConceptEchoCount: dialogueReplies.filter((r) =>
        /functional alignment with ([a-z_-]+)\.\s*In broader conceptual context, it is closely associated with \1\b/i.test(r)
      ).length,
    },
    labCard101ExactStatus: (labCard101ExactStatus || "").trim(),
    labCard101RateStatus: (labCard101RateStatus || "").trim(),
    labCard101WeightsStatus: (labCard101WeightsStatus || "").trim(),
    labCard101VetoStatus: (labCard101VetoStatus || "").trim(),
    labCard101SpeedStatus: (labCard101SpeedStatus || "").trim(),
    restartAudit: {
      restartMounted: Boolean(feedAudit.restartMarkov && feedAudit.restartEval),
      markovRelErrRate: feedAudit.restartMarkov?.relErrRate ?? null,
      markovRelErrPi2: feedAudit.restartMarkov?.relErrPi2 ?? null,
      markovNormDefect: feedAudit.restartMarkov?.normDefect ?? null,
      kRESTART: feedAudit.restartEval?.kRESTART ?? null,
      mfptRESTART: feedAudit.restartEval?.mfptRESTART ?? null,
      rateErrPct: feedAudit.restartEval?.rateErrPct ?? null,
      curlBoost: feedAudit.restartEval?.curlBoost ?? null,
      tailsMonotonic: feedAudit.restartEval?.tailsMonotonic ?? null,
      rawBHits: feedAudit.restartEval?.rawBHits ?? null,
      prunedBranches: feedAudit.restartEval?.prunedBranches ?? null,
      maxDepth: feedAudit.restartEval?.maxDepth ?? null,
      restartRelRMSE: feedAudit.restartRateAB?.restartRelRMSE ?? null,
      directRelRMSE: feedAudit.restartRateAB?.directRelRMSE ?? null,
      varianceReduction: feedAudit.restartRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.restartEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.restartFlareVeto?.quarantined),
      syncStallMs: feedAudit.restartEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.restartDestroyPostSlabSum,
    },
    semanticPhase736Audit: {
      dstInterrogativeLeakCount: feedAudit.lines.filter((l) =>
        /DST Slot Belief Updated.*\[(?:target|topic)\]\s*=\s*"(?:is\s+convergence|what\s+is\b|and\s+what\s+is\b)/i.test(l)
      ).length,
      whatIsRelationLeakCount: dialogueReplies.filter((r) =>
        /\bin relation to\s+what\s+is\b/i.test(r)
      ).length,
      bareModifierNounLeakCount: dialogueReplies.filter((r) =>
        /\b(?:rare|adaptive|sampled|biased|unbiased)\s+(?:directly\s+determines|plays\s+a\s+pivotal\s+role|serves\s+as\s+a\s+key\s+bridge)\b/i.test(r) ||
        /\binteracts\s+with\s+(?:rare|sampled|biased|unbiased)\b/i.test(r) ||
        /\b(?:causal|a\s+reciprocal)\s+(?:rare|sampled|biased|unbiased)\b/i.test(r)
      ).length,
    },
    labCard102ExactStatus: (labCard102ExactStatus || "").trim(),
    labCard102RateStatus: (labCard102RateStatus || "").trim(),
    labCard102TailsStatus: (labCard102TailsStatus || "").trim(),
    labCard102VetoStatus: (labCard102VetoStatus || "").trim(),
    labCard102SpeedStatus: (labCard102SpeedStatus || "").trim(),
    amsAudit: {
      amsMounted: Boolean(feedAudit.amsMarkov && feedAudit.amsEval),
      markovRelErr: feedAudit.amsMarkov?.relErr ?? null,
      phiA: feedAudit.amsEval?.phiA ?? null,
      pCond: feedAudit.amsEval?.pCond ?? null,
      kAMS: feedAudit.amsEval?.kAMS ?? null,
      mfptAMS: feedAudit.amsEval?.mfptAMS ?? null,
      rateErrPct: feedAudit.amsEval?.rateErrPct ?? null,
      curlBoost: feedAudit.amsEval?.curlBoost ?? null,
      nLevels: feedAudit.amsEval?.nLevels ?? null,
      ladderMonotonic: feedAudit.amsEval?.ladderMonotonic ?? null,
      amsRelRMSE: feedAudit.amsRateAB?.amsRelRMSE ?? null,
      directRelRMSE: feedAudit.amsRateAB?.directRelRMSE ?? null,
      varianceReduction: feedAudit.amsRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.amsEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.amsFlareVeto?.quarantined),
      syncStallMs: feedAudit.amsEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.amsDestroyPostSlabSum,
    },
    semanticPhase737Audit: {
      whVerbFocalLeakCount: dialogueReplies.filter((r) =>
        /\b(?:Happens|Occurs|Exists|Becomes|Seems|Appears)\s+(?:intrinsically|systematically|dynamically|coherently|directly|fundamentally|adaptively|actively|reciprocally|functions|represents)\b/i.test(r) ||
        /\b(?:fundamental|systemic|dynamic|coherent|intrinsic)\s+(?:happens|occurs|exists|becomes|seems|appears)\b/i.test(r)
      ).length,
      numeralNeighborLeakCount: dialogueReplies.filter((r) =>
        /\b(?:interconnected|influences?|interacts?\s+with|connects?\s+with|relative\s+to|in\s+relation\s+to)\s+(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|hundred|thousand)\b/i.test(r)
      ).length,
      scalarAdjectiveGoalCount: feedAudit.lines.filter((l) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal)(?:\s*\])?(?:\s|$|[.?!])/i.test(l) ||
        /Contextual Novelty Cloud:\s*\[(?:slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal)\]/i.test(l)
      ).length,
    },
    labCard103ExactStatus: (labCard103ExactStatus || "").trim(),
    labCard103RateStatus: (labCard103RateStatus || "").trim(),
    labCard103LadderStatus: (labCard103LadderStatus || "").trim(),
    labCard103VetoStatus: (labCard103VetoStatus || "").trim(),
    labCard103SpeedStatus: (labCard103SpeedStatus || "").trim(),
    msmAudit: {
      msmMounted: Boolean(feedAudit.msmClosedForm && feedAudit.msmEval),
      closedFormPiDefect: feedAudit.msmClosedForm?.piDefect ?? null,
      closedFormLambda2: feedAudit.msmClosedForm?.lambda2 ?? null,
      closedFormCKPct: feedAudit.msmClosedForm?.ckTimescaleErrPct ?? null,
      closedFormSimplexDefect: feedAudit.msmClosedForm?.simplexDefect ?? null,
      closedFormMfptResidual: feedAudit.msmClosedForm?.maxMfptResidual ?? null,
      closedFormClusterClean: feedAudit.msmClosedForm?.clusterClean ?? null,
      kMSM: feedAudit.msmEval?.kMSM ?? null,
      mfptA: feedAudit.msmEval?.mfptA ?? null,
      rateErrPct: feedAudit.msmEval?.rateErrPct ?? null,
      curlBoost: feedAudit.msmEval?.curlBoost ?? null,
      t2Lag1: feedAudit.msmEval?.t2Lag1 ?? null,
      t2Lag2: feedAudit.msmEval?.t2Lag2 ?? null,
      ckTimescaleDiffPct: feedAudit.msmEval?.ckTimescaleDiffPct ?? null,
      simplexDefect: feedAudit.msmEval?.simplexDefect ?? null,
      coreAChiA: feedAudit.msmEval?.coreAChiA ?? null,
      saddleChiB: feedAudit.msmEval?.saddleChiB ?? null,
      coreBChiB: feedAudit.msmEval?.coreBChiB ?? null,
      msmRelRMSE: feedAudit.msmRateAB?.msmRelRMSE ?? null,
      directRelRMSE: feedAudit.msmRateAB?.directRelRMSE ?? null,
      tau1RelRMSEPct: feedAudit.msmRateAB?.tau1RelRMSEPct ?? null,
      varianceReduction: feedAudit.msmRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.msmEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.msmFlareVeto?.quarantined),
      syncStallMs: feedAudit.msmEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.msmDestroyPostSlabSum,
    },
    semanticPhase738Audit: {
      immoralTrajectoriesLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:immoral|wicked|evil|vile|nefarious|heinous|atrocious|abominable|deplorable|reprehensible|profligate|degraded|degenerate)\s+(?:trajectories|dynamics)\b|\bregarding\s+(?:immoral|wicked|evil|vile|nefarious|heinous|atrocious|abominable|deplorable|reprehensible)\b/i.test(t)
      ).length,
      archaicVerbGoalCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:enfeeble|debilitate|debilitated|sap|enervate|enervated|wishy-washy|namby-pamby|wimpy|wimpish|shoddy|puny|spineless|nerveless|adynamic|asthenic|impotent|feeble)(?:\s*\])?(?:\s|$|[.?!])/i.test(t) ||
        /\b(?:enfeeble|debilitate|enervate)\s+(?:trajectories|dynamics)\b/i.test(t)
      ).length,
      stemDoubletClauseCount: dialogueReplies.filter((r) =>
        /\bthis\s+dynamic\b[^.]*\bdynamics\b|\bdynamic\s+dynamic\b|\bstructural\s+structural\b|\bsystemic\s+systemic\b/i.test(r)
      ).length,
      bareQuantumObjectCount: dialogueReplies.filter((r) =>
        /\b(?:and|with|interacts\s+with|connects\s+with|relative\s+to)\s+quantum(?:\s+(?:within|across|through|during|in|under|via)\b|[.,?!]|$)/i.test(r)
      ).length,
    },
    labCard104ExactStatus: (labCard104ExactStatus || "").trim(),
    labCard104LagStatus: (labCard104LagStatus || "").trim(),
    labCard104PCCAStatus: (labCard104PCCAStatus || "").trim(),
    labCard104VetoStatus: (labCard104VetoStatus || "").trim(),
    labCard104SpeedStatus: (labCard104SpeedStatus || "").trim(),
    tptAudit: {
      tptMounted: Boolean(feedAudit.tptClosedForm && feedAudit.tptEval),
      closedFormPiDefect: feedAudit.tptClosedForm?.piDefect ?? null,
      closedFormMaxKirchhoffDiv: feedAudit.tptClosedForm?.maxKirchhoffDiv ?? null,
      closedFormFluxConservDefect: feedAudit.tptClosedForm?.fluxConservDefect ?? null,
      closedFormReversibilityAsym: feedAudit.tptClosedForm?.reversibilityAsym ?? null,
      closedFormKAB: feedAudit.tptClosedForm?.kAB ?? null,
      closedFormKMC: feedAudit.tptClosedForm?.kMC ?? null,
      closedFormKRelErrPct: feedAudit.tptClosedForm?.kRelErrPct ?? null,
      closedFormEddyGross13: feedAudit.tptClosedForm?.eddyGross13 ?? null,
      closedFormEddyNet13: feedAudit.tptClosedForm?.eddyNet13 ?? null,
      closedFormTopPath: feedAudit.tptClosedForm?.topPathStr ?? null,
      closedFormCapturedPct: feedAudit.tptClosedForm?.capturedSharePct ?? null,
      kAB: feedAudit.tptEval?.kAB ?? null,
      kBF: feedAudit.tptEval?.kBF ?? null,
      rateErrPct: feedAudit.tptEval?.rateErrPct ?? null,
      curlBoost: feedAudit.tptEval?.curlBoost ?? null,
      maxKirchhoffDiv: feedAudit.tptEval?.maxKirchhoffDiv ?? null,
      fluxConservDefect: feedAudit.tptEval?.fluxConservDefect ?? null,
      reversibilityAsym: feedAudit.tptEval?.reversibilityAsym ?? null,
      yReactiveMean: feedAudit.tptEval?.yReactiveMean ?? null,
      nPaths: feedAudit.tptEval?.nPaths ?? null,
      capturedSharePct: feedAudit.tptEval?.capturedSharePct ?? null,
      tptRelRMSE: feedAudit.tptRateAB?.tptRelRMSE ?? null,
      directRelRMSE: feedAudit.tptRateAB?.directRelRMSE ?? null,
      naiveRelRMSEPct: feedAudit.tptRateAB?.naiveRelRMSEPct ?? null,
      varianceReduction: feedAudit.tptRateAB?.varianceReduction ?? null,
      deltaEntropyBits: feedAudit.tptEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.tptFlareVeto?.quarantined),
      syncStallMs: feedAudit.tptEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.tptDestroyPostSlabSum,
    },
    semanticPhase739Audit: {
      syntheticHashProbeCount: feedAudit.lines.filter((l) =>
        /Target:\s*"(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{4,10}"/i.test(l) ||
        /\bfrontier concept\s+(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{4,10}\b/i.test(l) ||
        /\bq3qflu\b/i.test(l)
      ).length,
      truncatedInterrogativeFrontierCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\bfrontier concept\s+(?:Could|Would|Should|Does|Did|Can|Will|May|Might|What\s+if|At\s+what)\b/i.test(t) ||
        /\binterconnected\s+with\s+(?:allow|allows|modulate|modulates|constrain|constrains|dissolve|dissolves|preserve|preserves|enable|enables|prevent|prevents)\b/i.test(t) ||
        /\bCould retroactive feedback allow\b/i.test(t)
      ).length,
      strippedDecimalQACount: feedAudit.lines.filter((l) =>
        /\[COMPOSITION_QA\].*\b(?:10[1-9]|1[1-9]\d|[2-9]\d{2}|\d{4})%\b/i.test(l)
      ).length,
      clippedOfAdjectiveCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\blimiting cases of\s+(?:epistemic|foundational|retroactive|structural|operational|systemic|contextual|homomorphic)\b(?:\s*[.)"\]]|$)/i.test(t) ||
        /Dialectic Synthesis:\s*"[^"]*\bof\s+(?:epistemic|foundational|retroactive|structural|operational)\s*"/i.test(t)
      ).length,
      pluralAgreementMismatchCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:premises|boundaries|constraints|trajectories|mechanisms|processes|concepts)\s+(?:represents|determines|evaluates|relates|associates|plays|serves|is classified)\b/i.test(t)
      ).length,
    },
    labCard105ExactStatus: (labCard105ExactStatus || "").trim(),
    labCard105ABStatus: (labCard105ABStatus || "").trim(),
    labCard105PathsStatus: (labCard105PathsStatus || "").trim(),
    labCard105VetoStatus: (labCard105VetoStatus || "").trim(),
    labCard105SpeedStatus: (labCard105SpeedStatus || "").trim(),
    gmamAudit: {
      gmamMounted: Boolean(feedAudit.gmamEq && feedAudit.gmamEval),
      eqExactAction: feedAudit.gmamEq?.exactAction ?? null,
      eqSFwd: feedAudit.gmamEq?.sFwd ?? null,
      eqSRev: feedAudit.gmamEq?.sRev ?? null,
      eqRelErrPct: feedAudit.gmamEq?.relErrPct ?? null,
      eqRevGap: feedAudit.gmamEq?.revGap ?? null,
      eqYPeakAbs: feedAudit.gmamEq?.yPeakAbs ?? null,
      eqPerpGrad: feedAudit.gmamEq?.perpGradNorm ?? null,
      exactEqAction: feedAudit.gmamEval?.exactEqAction ?? null,
      sFwd: feedAudit.gmamEval?.sFwd ?? null,
      sRev: feedAudit.gmamEval?.sRev ?? null,
      actionGap: feedAudit.gmamEval?.actionGap ?? null,
      barrierDropPct: feedAudit.gmamEval?.barrierDropPct ?? null,
      yMeanFwd: feedAudit.gmamEval?.yMeanFwd ?? null,
      yMeanRev: feedAudit.gmamEval?.yMeanRev ?? null,
      lobeSplit: feedAudit.gmamEval?.lobeSplit ?? null,
      perpGradFwd: feedAudit.gmamEval?.perpGradFwd ?? null,
      empSlopeS: feedAudit.gmamAB?.empSlopeS ?? null,
      gmamS: feedAudit.gmamAB?.gmamS ?? null,
      gmamSlopeErrPct: feedAudit.gmamAB?.gmamSlopeErrPct ?? null,
      naiveEqSlopeErrPct: feedAudit.gmamAB?.naiveEqSlopeErrPct ?? null,
      slopeErrReduction: feedAudit.gmamAB?.slopeErrReduction ?? null,
      empYSaddleMean: feedAudit.gmamAB?.empYSaddleMean ?? null,
      gmamYMean: feedAudit.gmamAB?.gmamYMean ?? null,
      deltaEntropyBits: feedAudit.gmamEval?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.gmamFlareVeto?.quarantined),
      syncStallMs: feedAudit.gmamEval?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.gmamDestroyPostSlabSum,
    },
    semanticPhase740Audit: {
      diminutiveAdjectiveObjectCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:synthesizing|causal|coherent|reciprocal|interacts\s+with|interconnected\s+with|regarding|for)\s+(?:causal\s+|structural\s+)?(?:paltry|meager|scant|teensy|petite|minuscule|microscopic|pocket|slender|frail|flimsy|decrepit)\b/i.test(t) ||
        /\b(?:paltry|meager|scant)\s+(?:trajectories|dynamics)\b/i.test(t)
      ).length,
      lowercaseAcronymLeakCount: dialogueReplies.filter((r) =>
        /\b(?:interacts\s+with|connects\s+with|influences|drives|in\s+relation\s+to|associated\s+with|alignment\s+with)\s+(?:irl|gail|ppo|trpo|ddpg|td3|sac|dqn|a2c|a3c|ucb|her|cql|dhar|rl2|d4rl|marl|maddpg|mdp|pomdp)\b/.test(r)
      ).length,
      mortalGoalLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:mortal|immortal)(?:\s*\])?(?:\s|$|[.?!])/i.test(t) ||
        /\b(?:mortal|immortal)\s+(?:trajectories|dynamics)\b/i.test(t)
      ).length,
    },
    labCard106ExactStatus: (labCard106ExactStatus || "").trim(),
    labCard106ABStatus: (labCard106ABStatus || "").trim(),
    labCard106AsymStatus: (labCard106AsymStatus || "").trim(),
    labCard106VetoStatus: (labCard106VetoStatus || "").trim(),
    labCard106SpeedStatus: (labCard106SpeedStatus || "").trim(),
    sbAudit: {
      sbMounted: Boolean(feedAudit.sbOU && feedAudit.sbDriven),
      ouMarginalDefect: feedAudit.sbOU?.marginalDefect ?? null,
      ouExactKL: feedAudit.sbOU?.exactKL ?? null,
      ouNumKL: feedAudit.sbOU?.numKL ?? null,
      ouKlRelErrPct: feedAudit.sbOU?.klRelErrPct ?? null,
      ouExactCov: feedAudit.sbOU?.exactCov ?? null,
      ouNumCov: feedAudit.sbOU?.numCov ?? null,
      ouCovRelErrPct: feedAudit.sbOU?.covRelErrPct ?? null,
      ouMidStdRelErrPct: feedAudit.sbOU?.midStdRelErrPct ?? null,
      drivenMarginalDefectFwd: feedAudit.sbDriven?.marginalDefectFwd ?? null,
      klFwd: feedAudit.sbDriven?.klFwd ?? null,
      klRev: feedAudit.sbDriven?.klRev ?? null,
      klGap: feedAudit.sbDriven?.klGap ?? null,
      yMeanFwd: feedAudit.sbDriven?.yMeanFwd ?? null,
      yMeanRev: feedAudit.sbDriven?.yMeanRev ?? null,
      lobeSplit: feedAudit.sbDriven?.lobeSplit ?? null,
      deltaEntropyBits: feedAudit.sbDriven?.deltaEntropyBits ?? null,
      sbCapturePct: feedAudit.sbAB?.sbCapturePct ?? null,
      uncCapturePct: feedAudit.sbAB?.uncCapturePct ?? null,
      sbTargetRMSE: feedAudit.sbAB?.sbTargetRMSE ?? null,
      uncTargetRMSE: feedAudit.sbAB?.uncTargetRMSE ?? null,
      rmseGainUnc: feedAudit.sbAB?.rmseGainUnc ?? null,
      sbControlWork: feedAudit.sbAB?.sbControlWork ?? null,
      linControlWork: feedAudit.sbAB?.linControlWork ?? null,
      workGain: feedAudit.sbAB?.workGain ?? null,
      flareQuarantined: Boolean(feedAudit.sbFlareVeto?.quarantined),
      syncStallMs: feedAudit.sbDriven?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.sbDestroyPostSlabSum,
    },
    semanticPhase741Audit: {
      bareDiscourseVerbGoalCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:express|expresses|expressed|expressing|state|states|stated|stating|mention|mentions|mentioned|note|notes|noted|noting|describe|describes|described|clarify|clarifies|clarified|frame|frames|framed|reflect|reflects|reflected|convey|conveys|conveyed)(?:\s*\])?(?:\s|$|[.?!])/i.test(t) ||
        /Contextual Novelty Cloud:\s*\[(?:express|state|mention|note|describe|clarify|frame|reflect|convey)\]/i.test(t)
      ).length,
      offDomainSocialSynonymCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:interconnected|influences?|interacts?\s+with|connects?\s+with|relative\s+to|in\s+relation\s+to|associated\s+with|alignment\s+with|regarding)\s+(?:league|pace|club|troupe|biz|hon|seance|townhall|fellowship|comradeship|guild|lodge|gild|parliamentary|conspire|dawdling|sluggish|tardily|dilatory|laggard|slothful|plodding|ho-hum|irksome|wiredtiger|innodb|rocksdb|badgerdb)\b/i.test(t)
      ).length,
      bareVerbObjectLeakCount: dialogueReplies.filter((r) =>
        /\b(?:interconnected|influence|influences|interact\s+with|interacts\s+with|connect\s+with|connects\s+with|synthesizes|governs|modulates)\s+(?:substantiate|accelerate|decelerate|corroborate|expedite|hasten|quicken|propel|stimulate|authenticate|ratify|certify|galvanize|promulgate|disseminate)\b/i.test(r)
      ).length,
      mechanismDoubletReplyCount: dialogueReplies.filter((r) =>
        /\bmechanism\b[^.]*\bgoverning\s+mechanism\b|\bconvergence\b[^.]*\bconvergence\s+guarantees\b|\bstability\b[^.]*\bformal\s+stability\b/i.test(r)
      ).length,
    },
    labCard107ExactStatus: (labCard107ExactStatus || "").trim(),
    labCard107ABStatus: (labCard107ABStatus || "").trim(),
    labCard107BridgeStatus: (labCard107BridgeStatus || "").trim(),
    labCard107VetoStatus: (labCard107VetoStatus || "").trim(),
    labCard107SpeedStatus: (labCard107SpeedStatus || "").trim(),
    pfodeAudit: {
      pfodeMounted: Boolean(feedAudit.pfodeExact && feedAudit.pfodeAB),
      maxAbsLogLikErr: feedAudit.pfodeExact?.maxAbsLogLikErr ?? null,
      maxDensityRelErrPct: feedAudit.pfodeExact?.maxDensityRelErrPct ?? null,
      maxRoundTripDefect: feedAudit.pfodeExact?.maxRoundTripDefect ?? null,
      meanLogLikExact: feedAudit.pfodeExact?.meanLogLikExact ?? null,
      meanLogLikOde: feedAudit.pfodeExact?.meanLogLikOde ?? null,
      estMeanX: feedAudit.pfodeExact?.estMeanX ?? null,
      estMeanY: feedAudit.pfodeExact?.estMeanY ?? null,
      estVarPerAxis: feedAudit.pfodeExact?.estVarPerAxis ?? null,
      exactVarPerAxis: feedAudit.pfodeExact?.exactVarPerAxis ?? null,
      dsmLoss: feedAudit.pfodeAB?.dsmLoss ?? null,
      refNLL: feedAudit.pfodeAB?.refNLL ?? null,
      odeNLL: feedAudit.pfodeAB?.odeNLL ?? null,
      sdeNLL: feedAudit.pfodeAB?.sdeNLL ?? null,
      twNLL: feedAudit.pfodeAB?.twNLL ?? null,
      odeMMD2: feedAudit.pfodeAB?.odeMMD2 ?? null,
      sdeMMD2: feedAudit.pfodeAB?.sdeMMD2 ?? null,
      twMMD2: feedAudit.pfodeAB?.twMMD2 ?? null,
      mmdGainVsSDE: feedAudit.pfodeAB?.mmdGainVsSDE ?? null,
      mmdGainVsTw: feedAudit.pfodeAB?.mmdGainVsTw ?? null,
      odeCapturePct: feedAudit.pfodeAB?.odeCapturePct ?? null,
      sdeCapturePct: feedAudit.pfodeAB?.sdeCapturePct ?? null,
      twCapturePct: feedAudit.pfodeAB?.twCapturePct ?? null,
      weightL1Err: feedAudit.pfodeAB?.weightL1Err ?? null,
      sdeWeightL1Err: feedAudit.pfodeAB?.sdeWeightL1Err ?? null,
      odeCondVar: feedAudit.pfodeAB?.odeCondVar ?? null,
      sdeCondVar: feedAudit.pfodeAB?.sdeCondVar ?? null,
      deltaEntropyBits: feedAudit.pfodeAB?.deltaEntropyBits ?? null,
      flareQuarantined: Boolean(feedAudit.pfodeFlareVeto?.quarantined),
      syncStallMs: feedAudit.pfodeAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.pfodeDestroyPostSlabSum,
    },
    semanticPhase742Audit: {
      bareModifierObjectLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:interconnected|interacts\s+with|connects\s+with|influences|drives|in\s+relation\s+to|associated\s+with|alignment\s+with)\s+(?:human|artificial|bayesian|markovian|gaussian|hamiltonian|euclidean|riemannian|latent|sparse|dense|linear|nonlinear|discrete|continuous|stationary|finite|infinite|global|local|robust|active|emergent|underlying|fundamental|invariant)(?=[.,?!"]|\s+(?:within|across|through|during|in|under|via|by|relative|to|from|and)\b|$)/i.test(t)
      ).length,
      bareModifierGoalCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:Proposing goal:|Contextual Novelty Cloud:|Task Enqueued.*:.*|Curiosity-Driven Goal:)\b[^:\n]*\b(?:regarding|for)\s+(?:\[\s*)?(?:human|artificial|bayesian|markovian|gaussian|hamiltonian|euclidean|riemannian|latent|sparse|dense|linear|nonlinear|discrete|continuous|stationary|finite|infinite|global|local|robust|active|emergent|underlying|fundamental|invariant)(?:\s*\])?(?:\s|$|[.?!])/i.test(t) ||
        /Contextual Novelty Cloud:\s*\[(?:human|artificial|bayesian|markovian|gaussian|hamiltonian|euclidean|riemannian|latent|sparse|dense|linear|nonlinear|discrete|continuous|stationary|finite|infinite|global|local|robust|active|emergent|underlying|fundamental|invariant)\]/i.test(t) ||
        /\b(?:artificial|human)\s+(?:trajectories|dynamics)\b/i.test(t)
      ).length,
    },
    labCard108ExactStatus: (labCard108ExactStatus || "").trim(),
    labCard108ABStatus: (labCard108ABStatus || "").trim(),
    labCard108LLStatus: (labCard108LLStatus || "").trim(),
    labCard108VetoStatus: (labCard108VetoStatus || "").trim(),
    labCard108SpeedStatus: (labCard108SpeedStatus || "").trim(),
    cfmAudit: {
      cfmMounted: Boolean(feedAudit.cfmExact && feedAudit.cfmAB),
      velMSE: feedAudit.cfmExact?.velMSE ?? null,
      maxRoundTripErr: feedAudit.cfmExact?.maxRoundTripErr ?? null,
      meanErr: feedAudit.cfmExact?.meanErr ?? null,
      varErr: feedAudit.cfmExact?.varErr ?? null,
      w2Gain: feedAudit.cfmExact?.w2Gain ?? null,
      centeredGain: feedAudit.cfmExact?.centeredGain ?? null,
      straightGain: feedAudit.cfmExact?.straightGain ?? null,
      indW2: feedAudit.cfmAB?.indW2 ?? null,
      otW2: feedAudit.cfmAB?.otW2 ?? null,
      w2CostGain: feedAudit.cfmAB?.w2CostGain ?? null,
      straightInd: feedAudit.cfmAB?.straightInd ?? null,
      straightOT: feedAudit.cfmAB?.straightOT ?? null,
      straightReFlow: feedAudit.cfmAB?.straightReFlow ?? null,
      straightGainOT: feedAudit.cfmAB?.straightGainOT ?? null,
      straightGainRF: feedAudit.cfmAB?.straightGainRF ?? null,
      rfCapture2: feedAudit.cfmAB?.rfCapture2 ?? null,
      otCapture2: feedAudit.cfmAB?.otCapture2 ?? null,
      indCapture2: feedAudit.cfmAB?.indCapture2 ?? null,
      meanCapture1: feedAudit.cfmAB?.meanCapture1 ?? null,
      rfMMD2: feedAudit.cfmAB?.rfMMD2 ?? null,
      otMMD2: feedAudit.cfmAB?.otMMD2 ?? null,
      indMMD2: feedAudit.cfmAB?.indMMD2 ?? null,
      mmdGain2RFvsInd: feedAudit.cfmAB?.mmdGain2RFvsInd ?? null,
      mmdGain2OTvsInd: feedAudit.cfmAB?.mmdGain2OTvsInd ?? null,
      weightL1RF2: feedAudit.cfmAB?.weightL1RF2 ?? null,
      empWeightsRF2: feedAudit.cfmAB?.empWeightsRF2 ?? null,
      rfCapture4: feedAudit.cfmAB?.rfCapture4 ?? null,
      otCapture4: feedAudit.cfmAB?.otCapture4 ?? null,
      indCapture4: feedAudit.cfmAB?.indCapture4 ?? null,
      deltaEntropyOTBits: feedAudit.cfmAB?.deltaEntropyOTBits ?? null,
      deltaEntropyRFBits: feedAudit.cfmAB?.deltaEntropyRFBits ?? null,
      flareQuarantined: Boolean(feedAudit.cfmFlareVeto?.quarantined),
      syncStallMs: feedAudit.cfmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.cfmDestroyPostSlabSum,
    },
    semanticPhase743Audit: {
      offDomainLexicalLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:atrium|courtyard|motel|porch|patio|bedroom|backyard|vestibule|foyer|rotunda|corridor|hallway|clerestory|portico|veranda|pergola|balustrade|colonnade|pilaster|entablature|cornice|fenestration|facade|façade|parapet|gable|dormer|gazebo|alcove|mezzanine|breezeway|buckler|breastplate|overcoat|masquerade|vizard|mascara|ventricle|auricle|aorta|sternum|femur|thorax|cranium|pelvis|esophagus|trachea|duodenum|pancreas|clavicle|scapula|patella|mixolydian|dorian|phrygian|lydian|ionian|aeolian|locrian|boiling|baking|frying|simmering|woo|solicit)\b/i.test(t)
      ).length,
      bareGoalVerbLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:Proposing goal:|Task Enqueued.*:.*)\b[^:\n]*\bregarding\s+(?:unify|review|integrate|assimilate|synthesize|harmonize|consolidate|reconcile|compress|refine|perturb|generalize|investigate|evaluate|analyze|examine|explore|mitigate|stabilize|fortify)(?:\s|$|[."?!])/i.test(t) ||
        /\binterconnected\s+review\b/i.test(t)
      ).length,
      repeatedConnectiveLeadCounts: (() => {
        const leads = dialogueReplies
          .map((r) => (r.match(/^(Initially|At first|To begin|In a primary thread),/i)?.[1] || "").toLowerCase())
          .filter(Boolean);
        const counts: Record<string, number> = {};
        for (const lead of leads) counts[lead] = (counts[lead] || 0) + 1;
        return counts;
      })(),
      maxConsecutiveConnectiveRepeat: (() => {
        const leads = dialogueReplies
          .map((r) => (r.match(/^(Initially|At first|To begin|In a primary thread),/i)?.[1] || "").toLowerCase())
          .filter(Boolean);
        let maxRun = leads.length > 0 ? 1 : 0;
        let curRun = leads.length > 0 ? 1 : 0;
        for (let i = 1; i < leads.length; i++) {
          curRun = leads[i] === leads[i - 1] ? curRun + 1 : 1;
          if (curRun > maxRun) maxRun = curRun;
        }
        return maxRun;
      })(),
      maxConsecutiveSentenceConnWithinReply: Math.max(
        0,
        ...dialogueReplies.map((r) => {
          const sents = r.split(/(?<=[.!?])\s+/).map((s) => (s.match(/^([A-Z][a-z]+(?:\s+[a-z]+){0,2}),/)?.[1] || "").toLowerCase());
          let maxRun = 0, curRun = 0, prev = "";
          for (const c of sents) {
            if (!c) { curRun = 0; prev = ""; continue; }
            curRun = c === prev ? curRun + 1 : 1;
            prev = c;
            if (curRun > maxRun) maxRun = curRun;
          }
          return maxRun;
        })
      ),
      duplicateSentenceAcrossRepliesCount: (() => {
        const sents = dialogueReplies.flatMap((r) => r.split(/(?<=[.!?])\s+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length > 25));
        const seen = new Set<string>();
        let dups = 0;
        for (const s of sents) {
          if (seen.has(s)) dups++;
          else seen.add(s);
        }
        return dups;
      })(),
    },
    labCard109ExactStatus: (labCard109ExactStatus || "").trim(),
    labCard109ABStatus: (labCard109ABStatus || "").trim(),
    labCard109StraightStatus: (labCard109StraightStatus || "").trim(),
    labCard109VetoStatus: (labCard109VetoStatus || "").trim(),
    labCard109SpeedStatus: (labCard109SpeedStatus || "").trim(),
    siConsistencyAudit: {
      siMounted: Boolean(feedAudit.siExact && feedAudit.siAB),
      maxDecompErr: feedAudit.siExact?.maxDecompErr ?? null,
      maxAnalyticConsErr: feedAudit.siExact?.maxAnalyticConsErr ?? null,
      maxBoundaryErr: feedAudit.siExact?.maxBoundaryErr ?? null,
      maxRoundTripErr: feedAudit.siExact?.maxRoundTripErr ?? null,
      meanErr: feedAudit.siExact?.meanErr ?? null,
      varErr: feedAudit.siExact?.varErr ?? null,
      cdCapture1: feedAudit.siAB?.cdCapture1 ?? null,
      cdCapture2: feedAudit.siAB?.cdCapture2 ?? null,
      eulerCapture1: feedAudit.siAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.siAB?.indCapture1 ?? null,
      indCapture2: feedAudit.siAB?.indCapture2 ?? null,
      cdMMD2_1: feedAudit.siAB?.cdMMD2_1 ?? null,
      cdMMD2_2: feedAudit.siAB?.cdMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.siAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.siAB?.mmdGain1VsInd ?? null,
      mmdGain2VsInd: feedAudit.siAB?.mmdGain2VsInd ?? null,
      consistencyGapCD: feedAudit.siAB?.consistencyGapCD ?? null,
      consistencyGapEuler: feedAudit.siAB?.consistencyGapEuler ?? null,
      consGapReduction: feedAudit.siAB?.consGapReduction ?? null,
      weightL1CD1: feedAudit.siAB?.weightL1CD1 ?? null,
      empWeightsCD1: feedAudit.siAB?.empWeightsCD1 ?? null,
      deltaEntropyCD1Bits: feedAudit.siAB?.deltaEntropyCD1Bits ?? null,
      deltaEntropyCD2Bits: feedAudit.siAB?.deltaEntropyCD2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.siFlareVeto?.quarantined),
      syncStallMs: feedAudit.siAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.siDestroyPostSlabSum,
    },
    semanticPhase744Audit: {
      withinReplyRepeatedParticipleCount: dialogueReplies.filter((r) => {
        const matches = [...r.matchAll(/,\s*(?:thereby|thus|effectively|consequently|progressively|systematically)\s+([^.!?]+)[.!?]/gi)]
          .map((m) => m[1].toLowerCase().replace(/\s+/g, " ").trim());
        return matches.length > new Set(matches).size;
      }).length,
      withinReplyRepeatedFunctionsAsCount: dialogueReplies.filter(
        (r) => (r.match(/\bfunctions?\s+as\s+/gi) || []).length > 1
      ).length,
      withinReplyDuplicateCommaClauseCount: dialogueReplies.filter((r) => {
        const clauses = r
          .split(/[.!?]+/)
          .flatMap((s) => s.split(","))
          .map((c) =>
            c
              .toLowerCase()
              .replace(/^(?:thereby|thus|effectively|consequently|progressively|systematically|specifically|initially|moreover|furthermore|in parallel|as a synthesis|fundamentally|correspondingly|taken together|at the core|simultaneously|collectively|by inspection|across coupled paths|in aggregate)\s+/i, "")
              .replace(/\s+/g, " ")
              .trim()
          )
          .filter((c) => c.split(" ").length >= 4);
        return clauses.length > new Set(clauses).size;
      }).length,
      offDomainLexicalLeakCount744: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:atrium|courtyard|motel|porch|patio|bedroom|backyard|vestibule|foyer|rotunda|corridor|hallway|clerestory|portico|veranda|pergola|balustrade|colonnade|pilaster|entablature|cornice|fenestration|facade|façade|parapet|gable|dormer|gazebo|alcove|mezzanine|breezeway|buckler|breastplate|overcoat|masquerade|vizard|mascara|ventricle|auricle|aorta|sternum|femur|thorax|cranium|pelvis|esophagus|trachea|duodenum|pancreas|clavicle|scapula|patella|mixolydian|dorian|phrygian|lydian|ionian|aeolian|locrian|boiling|baking|frying|simmering|roasting|braising|steaming|poaching|grilling|broiling|sauteing|marinating|kneading|whisking|arpeggio|staccato|legato|pizzicato|crescendo|diminuendo|rubato|vibrato|tremolo|ostinato|solfege|wainscot|transom|lintel|spandrel|waistcoat|corset|bodice|bonnet|petticoat|cravat|doublet|pantaloons|pistil|stamen|sepal|rhizome|petiole|stalactite|stalagmite|woo|solicit)\b/i.test(t)
      ).length,
    },
    labCard110ExactStatus: (labCard110ExactStatus || "").trim(),
    labCard110ABStatus: (labCard110ABStatus || "").trim(),
    labCard110GapStatus: (labCard110GapStatus || "").trim(),
    labCard110VetoStatus: (labCard110VetoStatus || "").trim(),
    labCard110SpeedStatus: (labCard110SpeedStatus || "").trim(),
    shortcutAudit: {
      scMounted: Boolean(feedAudit.scExact && feedAudit.scAB),
      maxContinuityErr: feedAudit.scExact?.maxContinuityErr ?? null,
      maxDyadicHalfErr: feedAudit.scExact?.maxDyadicHalfErr ?? null,
      maxDyadicQuarterErr: feedAudit.scExact?.maxDyadicQuarterErr ?? null,
      max1vs2NfeErr: feedAudit.scExact?.max1vs2NfeErr ?? null,
      max1vs4NfeErr: feedAudit.scExact?.max1vs4NfeErr ?? null,
      max1vsRK4Err: feedAudit.scExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.scExact?.maxRoundTripErr ?? null,
      meanErr: feedAudit.scExact?.meanErr ?? null,
      varErr: feedAudit.scExact?.varErr ?? null,
      scCapture1: feedAudit.scAB?.scCapture1 ?? null,
      scCapture2: feedAudit.scAB?.scCapture2 ?? null,
      scCapture4: feedAudit.scAB?.scCapture4 ?? null,
      eulerCapture1: feedAudit.scAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.scAB?.indCapture1 ?? null,
      scMMD2_1: feedAudit.scAB?.scMMD2_1 ?? null,
      scMMD2_2: feedAudit.scAB?.scMMD2_2 ?? null,
      scMMD2_4: feedAudit.scAB?.scMMD2_4 ?? null,
      mmdGain1VsEuler: feedAudit.scAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.scAB?.mmdGain1VsInd ?? null,
      mmdGain2VsEuler: feedAudit.scAB?.mmdGain2VsEuler ?? null,
      mmdGain2VsInd: feedAudit.scAB?.mmdGain2VsInd ?? null,
      lscShortcutHalf: feedAudit.scAB?.lscShortcutHalf ?? null,
      lscShortcutQuarter: feedAudit.scAB?.lscShortcutQuarter ?? null,
      lscEulerHalf: feedAudit.scAB?.lscEulerHalf ?? null,
      lscReduction: feedAudit.scAB?.lscReduction ?? null,
      weightL1SC1: feedAudit.scAB?.weightL1SC1 ?? null,
      empWeightsSC1: feedAudit.scAB?.empWeightsSC1 ?? null,
      deltaEntropySC1Bits: feedAudit.scAB?.deltaEntropySC1Bits ?? null,
      deltaEntropySC2Bits: feedAudit.scAB?.deltaEntropySC2Bits ?? null,
      deltaEntropySC4Bits: feedAudit.scAB?.deltaEntropySC4Bits ?? null,
      flareQuarantined: Boolean(feedAudit.scFlareVeto?.quarantined),
      syncStallMs: feedAudit.scAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.scDestroyPostSlabSum,
    },
    semanticPhase745Audit: {
      withinReplyRepeatedVerbCount: dialogueReplies.filter((r) => {
        const sents = r.split(/(?<=[.!?])\s+/).filter(Boolean);
        const verbRx = /\b(synthesiz(?:e|es)|integrat(?:e|es)|coordinat(?:e|es)|stabiliz(?:e|es)|calibrat(?:e|es)|bridg(?:e|es)|constrain(?:s)?|connect(?:s)?(?:\s+with)?|govern(?:s)?|modulat(?:e|es)|influenc(?:e|es)|driv(?:e|es)|shap(?:e|es)|orchestrat(?:e|es)|evaluat(?:e|es)|reconcil(?:e|es)|enforc(?:e|es)|structur(?:e|es)|mediat(?:e|es)|regulat(?:e|es)|anchor(?:s)?|align(?:s)?|refin(?:e|es)|ground(?:s)?|transform(?:s)?|interact(?:s)?(?:\s+with)?|function(?:s)?(?:\s+as)?|maintains?|establishes?|reduces?|enhances?|preserves?|constrains?)\b/i;
        const stems: string[] = [];
        for (const s of sents) {
          const body = s.replace(/^[A-Z][a-z]+(?:\s+[a-z]+){0,3},\s*/, "");
          const m = body.match(verbRx);
          if (m) {
            const w = m[1].toLowerCase().replace(/\s+(?:with|as)$/, "");
            const stem = w.replace(/(?:es|s)$/, "").replace(/i$/, "y");
            stems.push(stem);
          }
        }
        return stems.length > new Set(stems).size;
      }).length,
      missingArticleDefectCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:influences?|interacts?\s+with|connects?\s+with|governs?|modulates?|synthesizes?|bridges?|calibrates?|coordinates?|stabilizes?|constrains?|drives?|shapes?|evaluates?|reconciles?|anchors?|integrates?|functions?\s+as)\s+(?!a\b|an\b|the\b|this\b|that\b|each\b|every\b|any\b|no\b|some\b|such\b|its\b|their\b|our\b|your\b|my\b|one\b|two\b|three\b|multiple\b|various\b|several\b|diverse\b|coupled\b)(?:(?:interconnected|structural|causal|coherent|adaptive|recursive|bayesian|probabilistic|dynamic|epistemic|formal|autonomous|generative|semantic|topological)\s+)?(?:question|mechanism|hypothesis|invariant|trajectory|pathway|property|constraint|variable|signal|channel|policy|framework|principle|relationship|model|system|process|network|graph|lattice|manifold|bridge|theorem|axiom|lemma|criterion|operator|kernel|tensor|matrix|distribution|estimator|metric|algorithm|heuristic|architecture|module|component|interface|protocol|boundary|horizon|basin|attractor|concept|topic|pattern|thread|entity|agent)\b(?!\s+(?:checking|dynamics|topology|theory|space|learning|flow|matching|selection|synthesis|verification|alignment|coherence|analysis|reasoning|inference|calibration|consolidation|reduction|compression|discovery|estimation))/i.test(t)
      ).length,
      missingArticleDefectSamples: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:influences?|interacts?\s+with|connects?\s+with|governs?|modulates?|synthesizes?|bridges?|calibrates?|coordinates?|stabilizes?|constrains?|drives?|shapes?|evaluates?|reconciles?|anchors?|integrates?|functions?\s+as)\s+(?!a\b|an\b|the\b|this\b|that\b|each\b|every\b|any\b|no\b|some\b|such\b|its\b|their\b|our\b|your\b|my\b|one\b|two\b|three\b|multiple\b|various\b|several\b|diverse\b|coupled\b)(?:(?:interconnected|structural|causal|coherent|adaptive|recursive|bayesian|probabilistic|dynamic|epistemic|formal|autonomous|generative|semantic|topological)\s+)?(?:question|mechanism|hypothesis|invariant|trajectory|pathway|property|constraint|variable|signal|channel|policy|framework|principle|relationship|model|system|process|network|graph|lattice|manifold|bridge|theorem|axiom|lemma|criterion|operator|kernel|tensor|matrix|distribution|estimator|metric|algorithm|heuristic|architecture|module|component|interface|protocol|boundary|horizon|basin|attractor|concept|topic|pattern|thread|entity|agent)\b(?!\s+(?:checking|dynamics|topology|theory|space|learning|flow|matching|selection|synthesis|verification|alignment|coherence|analysis|reasoning|inference|calibration|consolidation|reduction|compression|discovery|estimation))/i.test(t)
      ).slice(0, 5),
      spuriousUncountableArticleCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:a|an)\s+(?:(?!and\b|or\b|of\b|in\b|to\b|for\b|with\b|via\b|within\b|across\b|through\b|by\b|from\b|that\b|which\b|where\b|when\b|while\b)[a-z-]+\s+){0,2}(?:sampling|relativity|emergence|learning|planning|reasoning|modeling|filtering|smoothing|splitting|tunneling|annealing|coherence|stability|fidelity|entropy|uncertainty|precision|consistency|convergence|divergence|redundancy|causality|telemetry|dynamics|cognition|intelligence|knowledge|evidence|information|feedback)\b(?!\s+(?:model|system|network|loop|channel|mechanism|algorithm|estimator|process|framework|equation|theory|property|metric|principle|hypothesis|variable|signal|matrix|operator|kernel|space))/i.test(t)
      ).length,
    },
    labCard111ExactStatus: (labCard111ExactStatus || "").trim(),
    labCard111ABStatus: (labCard111ABStatus || "").trim(),
    labCard111DyadicStatus: (labCard111DyadicStatus || "").trim(),
    labCard111VetoStatus: (labCard111VetoStatus || "").trim(),
    labCard111SpeedStatus: (labCard111SpeedStatus || "").trim(),
    meanflowAudit: {
      mfMounted: Boolean(feedAudit.mfExact && feedAudit.mfAB),
      maxContinuityErr: feedAudit.mfExact?.maxContinuityErr ?? null,
      maxBwdJvpErr: feedAudit.mfExact?.maxBwdJvpErr ?? null,
      maxFwdJvpErr: feedAudit.mfExact?.maxFwdJvpErr ?? null,
      maxSemigroupErr: feedAudit.mfExact?.maxSemigroupErr ?? null,
      max1vs2NfeErr: feedAudit.mfExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.mfExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.mfExact?.maxRoundTripErr ?? null,
      meanJvpMagnitude: feedAudit.mfExact?.meanJvpMagnitude ?? null,
      meanErr: feedAudit.mfExact?.meanErr ?? null,
      varErr: feedAudit.mfExact?.varErr ?? null,
      mfCapture1: feedAudit.mfAB?.mfCapture1 ?? null,
      mfCapture2: feedAudit.mfAB?.mfCapture2 ?? null,
      eulerCapture1: feedAudit.mfAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.mfAB?.indCapture1 ?? null,
      mfMMD2_1: feedAudit.mfAB?.mfMMD2_1 ?? null,
      mfMMD2_2: feedAudit.mfAB?.mfMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.mfAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.mfAB?.mmdGain1VsInd ?? null,
      lmfMeanFlow: feedAudit.mfAB?.lmfMeanFlow ?? null,
      lmfEuler: feedAudit.mfAB?.lmfEuler ?? null,
      lmfGain: feedAudit.mfAB?.lmfGain ?? null,
      weightL1MF1: feedAudit.mfAB?.weightL1MF1 ?? null,
      empWeightsMF1: feedAudit.mfAB?.empWeightsMF1 ?? null,
      deltaEntropyMF1Bits: feedAudit.mfAB?.deltaEntropyMF1Bits ?? null,
      deltaEntropyMF2Bits: feedAudit.mfAB?.deltaEntropyMF2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.mfFlareVeto?.quarantined),
      syncStallMs: feedAudit.mfAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.mfDestroyPostSlabSum,
    },
    semanticPhase746Audit: {
      icsPluralVerbMismatchCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:thermodynamics|kinematics|mechanics|cybernetics|semantics|statistics|linguistics|optics|acoustics|ethics|robotics|heuristics|calculus|diagnosis)\s+(?:are|were|have|actively\s+(?:transform|calibrate|regulate|map|bridge|encode|synthesize|govern|modulate|stabilize))\b/i.test(t)
      ).length,
      irregularPluralSingularVerbCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:phenomena|criteria|matrices|vertices|indices|equilibria|spectra|strata|hypotheses|theses|axes|analyses|syntheses)\s+(?:is|was|has|does|actively\s+[a-z]+s)\b/i.test(t)
      ).length,
      quarantinedTokenLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:minus|plus|equals|versus|vla|academy|conservatory|seminary|monastery|convent|abbey)\b/i.test(t)
      ).length,
      bareSingularSystemSubjectCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:In relation to [^,]+,\s*|^|[.!?]\s+)system\s+(?:actively\s+|is\s+|governs?|transforms?|synthesizes?|modulates?|calibrates?|maps?|bridges?|encodes?|stabilizes?|operates?)/i.test(t)
      ).length,
    },
    labCard112ExactStatus: (labCard112ExactStatus || "").trim(),
    labCard112ABStatus: (labCard112ABStatus || "").trim(),
    labCard112JVPStatus: (labCard112JVPStatus || "").trim(),
    labCard112VetoStatus: (labCard112VetoStatus || "").trim(),
    labCard112SpeedStatus: (labCard112SpeedStatus || "").trim(),
    trigFlowAudit: {
      tfMounted: Boolean(feedAudit.tfExact && feedAudit.tfAB),
      maxBoundaryZeroErr: feedAudit.tfExact?.maxBoundaryZeroErr ?? null,
      maxTrigParamErr: feedAudit.tfExact?.maxTrigParamErr ?? null,
      maxTangentDefect: feedAudit.tfExact?.maxTangentDefect ?? null,
      maxNormTangentDefect: feedAudit.tfExact?.maxNormTangentDefect ?? null,
      maxSemigroupErr: feedAudit.tfExact?.maxSemigroupErr ?? null,
      max1vs2NfeErr: feedAudit.tfExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.tfExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.tfExact?.maxRoundTripErr ?? null,
      meanVelocityNorm: feedAudit.tfExact?.meanVelocityNorm ?? null,
      meanErr: feedAudit.tfExact?.meanErr ?? null,
      varErr: feedAudit.tfExact?.varErr ?? null,
      scmCapture1: feedAudit.tfAB?.scmCapture1 ?? null,
      scmCapture2: feedAudit.tfAB?.scmCapture2 ?? null,
      eulerCapture1: feedAudit.tfAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.tfAB?.indCapture1 ?? null,
      scmMMD2_1: feedAudit.tfAB?.scmMMD2_1 ?? null,
      scmMMD2_2: feedAudit.tfAB?.scmMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.tfAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.tfAB?.mmdGain1VsInd ?? null,
      lScm: feedAudit.tfAB?.lScm ?? null,
      lScmEuler: feedAudit.tfAB?.lScmEuler ?? null,
      lScmGain: feedAudit.tfAB?.lScmGain ?? null,
      weightL1SCM1: feedAudit.tfAB?.weightL1SCM1 ?? null,
      empWeightsSCM1: feedAudit.tfAB?.empWeightsSCM1 ?? null,
      deltaEntropySCM1Bits: feedAudit.tfAB?.deltaEntropySCM1Bits ?? null,
      deltaEntropySCM2Bits: feedAudit.tfAB?.deltaEntropySCM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.tfFlareVeto?.quarantined),
      syncStallMs: feedAudit.tfAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.tfDestroyPostSlabSum,
    },
    semanticPhase747Audit: {
      dlgAnaphoraProbes: feedAudit.dlgAnaphoraProbes,
      liveNlgModuleProbes,
      determinerCommaSplitCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:the|a|an|this|these|those|its|their|our),\s+[a-z]{2,}\b/i.test(t)
      ).length,
      brokenTerminalCadenceCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /(?:,\s*[.?!]|;\s*[.?!])/.test(t)
      ).length,
      cataphoricPronounLeadCount: dialogueReplies.filter((t) =>
        /^(?:Because|While|Although)\s+(?:it|they)\s+[^,]+,\s+/i.test(t)
      ).length,
      mangledAcronymLowercaseCount: dialogueReplies.filter((t) =>
        /\b(?:sDR|jVP|gMM|rK4)\b/.test(t)
      ).length,
    },
    labCard113ExactStatus: (labCard113ExactStatus || "").trim(),
    labCard113ABStatus: (labCard113ABStatus || "").trim(),
    labCard113TangentStatus: (labCard113TangentStatus || "").trim(),
    labCard113VetoStatus: (labCard113VetoStatus || "").trim(),
    labCard113SpeedStatus: (labCard113SpeedStatus || "").trim(),
    dualFlowAudit: {
      ayfMounted: Boolean(feedAudit.ayfExact && feedAudit.ayfAB),
      maxIdentityErr: feedAudit.ayfExact?.maxIdentityErr ?? null,
      maxEulerResidual: feedAudit.ayfExact?.maxEulerResidual ?? null,
      maxLagResidual: feedAudit.ayfExact?.maxLagResidual ?? null,
      maxSemigroupErr: feedAudit.ayfExact?.maxSemigroupErr ?? null,
      max1vs2NfeErr: feedAudit.ayfExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.ayfExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.ayfExact?.maxRoundTripErr ?? null,
      meanVelocityNorm: feedAudit.ayfExact?.meanVelocityNorm ?? null,
      meanErr: feedAudit.ayfExact?.meanErr ?? null,
      varErr: feedAudit.ayfExact?.varErr ?? null,
      ayfCapture1: feedAudit.ayfAB?.ayfCapture1 ?? null,
      ayfCapture2: feedAudit.ayfAB?.ayfCapture2 ?? null,
      eulerCapture1: feedAudit.ayfAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.ayfAB?.indCapture1 ?? null,
      ayfMMD2_1: feedAudit.ayfAB?.ayfMMD2_1 ?? null,
      ayfMMD2_2: feedAudit.ayfAB?.ayfMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.ayfAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.ayfAB?.mmdGain1VsInd ?? null,
      lEuler: feedAudit.ayfAB?.lEuler ?? null,
      eulerGain: feedAudit.ayfAB?.eulerGain ?? null,
      lLag: feedAudit.ayfAB?.lLag ?? null,
      lagGain: feedAudit.ayfAB?.lagGain ?? null,
      lAyf: feedAudit.ayfAB?.lAyf ?? null,
      dualGain: feedAudit.ayfAB?.dualGain ?? null,
      weightL1AYF1: feedAudit.ayfAB?.weightL1AYF1 ?? null,
      empWeightsAYF1: feedAudit.ayfAB?.empWeightsAYF1 ?? null,
      deltaEntropyAYF1Bits: feedAudit.ayfAB?.deltaEntropyAYF1Bits ?? null,
      deltaEntropyAYF2Bits: feedAudit.ayfAB?.deltaEntropyAYF2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.ayfFlareVeto?.quarantined),
      syncStallMs: feedAudit.ayfAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.ayfDestroyPostSlabSum,
    },
    semanticPhase748Audit: {
      passiveIrregularPastLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:is|are|was|were)\s+(?:not\s+)?(?:shrank|forgot|shook|threw|stole|wove|tore|woke|forgave|hid|rode|sank|rang|sang|sprang|swam|bore|swore)\b/.test(t)
      ).length,
      passiveAcronymLowercaseLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:Is|Are|Was|Were)\s+(?:sdr|ayf|jvp|gmm|rk4)\b/.test(t)
      ).length,
      relativeAgreementLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:trajectory|manifold|kernel|model|estimator)\s+(?:which|that)\s+(?:stabilizes|governs|preserves|aligns)\s+[a-z]+\s+(?:preserve|stabilize|govern|adapt)\b/.test(t)
      ).length,
    },
    labCard114ExactStatus: (labCard114ExactStatus || "").trim(),
    labCard114ABStatus: (labCard114ABStatus || "").trim(),
    labCard114ResidualsStatus: (labCard114ResidualsStatus || "").trim(),
    labCard114VetoStatus: (labCard114VetoStatus || "").trim(),
    labCard114SpeedStatus: (labCard114SpeedStatus || "").trim(),
    immFlowAudit: {
      immFlowMounted: Boolean(feedAudit.immFlowExact && feedAudit.immFlowAB),
      maxIdentityErr: feedAudit.immFlowExact?.maxIdentityErr ?? null,
      maxInductiveCompErr: feedAudit.immFlowExact?.maxInductiveCompErr ?? null,
      witnessMMD2: feedAudit.immFlowExact?.witnessMMD2 ?? null,
      pushMMD2: feedAudit.immFlowExact?.pushMMD2 ?? null,
      max1vs2NfeErr: feedAudit.immFlowExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.immFlowExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.immFlowExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.immFlowExact?.meanDisp ?? null,
      meanErr: feedAudit.immFlowExact?.meanErr ?? null,
      varErr: feedAudit.immFlowExact?.varErr ?? null,
      immCapture1: feedAudit.immFlowAB?.immCapture1 ?? null,
      immCapture2: feedAudit.immFlowAB?.immCapture2 ?? null,
      eulerCapture1: feedAudit.immFlowAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.immFlowAB?.indCapture1 ?? null,
      immMMD2_1: feedAudit.immFlowAB?.immMMD2_1 ?? null,
      immMMD2_2: feedAudit.immFlowAB?.immMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.immFlowAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.immFlowAB?.mmdGain1VsInd ?? null,
      lImm: feedAudit.immFlowAB?.lImm ?? null,
      lImmBase: feedAudit.immFlowAB?.lImmBase ?? null,
      immGapGain: feedAudit.immFlowAB?.immGapGain ?? null,
      weightL1IMM1: feedAudit.immFlowAB?.weightL1IMM1 ?? null,
      empWeightsIMM1: feedAudit.immFlowAB?.empWeightsIMM1 ?? null,
      deltaEntropyIMM1Bits: feedAudit.immFlowAB?.deltaEntropyIMM1Bits ?? null,
      deltaEntropyIMM2Bits: feedAudit.immFlowAB?.deltaEntropyIMM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.immFlowFlareVeto?.quarantined),
      syncStallMs: feedAudit.immFlowAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.immFlowDestroyPostSlabSum,
    },
    semanticPhase749Audit: {
      doubleNegationLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:does|do|did|will|is|are|was|were|not)\s+not\s+not\b/i.test(t)
      ).length,
      cvcDoublingLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:openned|openning|editted|editting|exitted|exitting|needded|waitted|lookked|seemmed|gainned|failled)\b/i.test(t)
      ).length,
      determinerStackLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:a|an)\s+(?:the|this|that|these|those|its|their)\b/i.test(t)
      ).length,
    },
    labCard115ExactStatus: (labCard115ExactStatus || "").trim(),
    labCard115ABStatus: (labCard115ABStatus || "").trim(),
    labCard115KernelStatus: (labCard115KernelStatus || "").trim(),
    labCard115VetoStatus: (labCard115VetoStatus || "").trim(),
    labCard115SpeedStatus: (labCard115SpeedStatus || "").trim(),
    smfAudit: {
      smfMounted: Boolean(feedAudit.smfExact && feedAudit.smfAB),
      maxIdentityErr: feedAudit.smfExact?.maxIdentityErr ?? null,
      maxBoundaryErr: feedAudit.smfExact?.maxBoundaryErr ?? null,
      maxSplitResid: feedAudit.smfExact?.maxSplitResid ?? null,
      max1vs2NfeErr: feedAudit.smfExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.smfExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.smfExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.smfExact?.meanDisp ?? null,
      meanErr: feedAudit.smfExact?.meanErr ?? null,
      varErr: feedAudit.smfExact?.varErr ?? null,
      smfCapture1: feedAudit.smfAB?.smfCapture1 ?? null,
      smfCapture2: feedAudit.smfAB?.smfCapture2 ?? null,
      eulerCapture1: feedAudit.smfAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.smfAB?.indCapture1 ?? null,
      smfMMD2_1: feedAudit.smfAB?.smfMMD2_1 ?? null,
      smfMMD2_2: feedAudit.smfAB?.smfMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.smfAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.smfAB?.mmdGain1VsInd ?? null,
      lSplitSMF: feedAudit.smfAB?.lSplitSMF ?? null,
      lSplitEuler: feedAudit.smfAB?.lSplitEuler ?? null,
      splitGapGain: feedAudit.smfAB?.splitGapGain ?? null,
      lBndSMF: feedAudit.smfAB?.lBndSMF ?? null,
      lBndICFM: feedAudit.smfAB?.lBndICFM ?? null,
      bndGain: feedAudit.smfAB?.bndGain ?? null,
      weightL1SMF1: feedAudit.smfAB?.weightL1SMF1 ?? null,
      empWeightsSMF1: feedAudit.smfAB?.empWeightsSMF1 ?? null,
      deltaEntropySMF1Bits: feedAudit.smfAB?.deltaEntropySMF1Bits ?? null,
      deltaEntropySMF2Bits: feedAudit.smfAB?.deltaEntropySMF2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.smfFlareVeto?.quarantined),
      syncStallMs: feedAudit.smfAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.smfDestroyPostSlabSum,
    },
    semanticPhase750Audit: {
      modalAuxStackLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:does|do|did)\s+(?:not\s+)?(?:would|could|should|might|must|can|cannot)\b|\b(?:would|could|should|might|must|can|cannot)\s+(?:does|do|did)\b|\bcannot\s+not\b/i.test(t)
      ).length,
      modalIrregularParticipleLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:would|could|should|might|must|can|cannot|had|were)\s+(?:not\s+)?(?:have\s+)?been\s+(?:shrank|forgot|shook|threw|stole|wove|tore|woke|forgave|hid|rode|sank|rang|sang|sprang|swam|bore|swore)\b/i.test(t)
      ).length,
      modalAcronymLowercaseLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:Would|Could|Should|Might|Must|Can|Were|Had)\s+(?:sdr|smf|imm|ayf|jvp|gmm|rk4)\b/.test(t)
      ).length,
    },
    labCard116ExactStatus: (labCard116ExactStatus || "").trim(),
    labCard116ABStatus: (labCard116ABStatus || "").trim(),
    labCard116SplitStatus: (labCard116SplitStatus || "").trim(),
    labCard116VetoStatus: (labCard116VetoStatus || "").trim(),
    labCard116SpeedStatus: (labCard116SpeedStatus || "").trim(),
    tvmAudit: {
      tvmMounted: Boolean(feedAudit.tvmExact && feedAudit.tvmAB),
      maxIdentityErr: feedAudit.tvmExact?.maxIdentityErr ?? null,
      maxBoundaryErr: feedAudit.tvmExact?.maxBoundaryErr ?? null,
      maxTermCompErr: feedAudit.tvmExact?.maxTermCompErr ?? null,
      maxTermVelResid: feedAudit.tvmExact?.maxTermVelResid ?? null,
      max1vs2NfeErr: feedAudit.tvmExact?.max1vs2NfeErr ?? null,
      max1vsRK4Err: feedAudit.tvmExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.tvmExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.tvmExact?.meanDisp ?? null,
      meanErr: feedAudit.tvmExact?.meanErr ?? null,
      varErr: feedAudit.tvmExact?.varErr ?? null,
      tvmCapture1: feedAudit.tvmAB?.tvmCapture1 ?? null,
      tvmCapture2: feedAudit.tvmAB?.tvmCapture2 ?? null,
      eulerCapture1: feedAudit.tvmAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.tvmAB?.indCapture1 ?? null,
      tvmMMD2_1: feedAudit.tvmAB?.tvmMMD2_1 ?? null,
      tvmMMD2_2: feedAudit.tvmAB?.tvmMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.tvmAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.tvmAB?.mmdGain1VsInd ?? null,
      lTvm: feedAudit.tvmAB?.lTvm ?? null,
      lTvmEuler: feedAudit.tvmAB?.lTvmEuler ?? null,
      tvmGapGain: feedAudit.tvmAB?.tvmGapGain ?? null,
      lTermX0Tvm: feedAudit.tvmAB?.lTermX0Tvm ?? null,
      lTermX0ICFM: feedAudit.tvmAB?.lTermX0ICFM ?? null,
      termX0Gain: feedAudit.tvmAB?.termX0Gain ?? null,
      weightL1TVM1: feedAudit.tvmAB?.weightL1TVM1 ?? null,
      empWeightsTVM1: feedAudit.tvmAB?.empWeightsTVM1 ?? null,
      deltaEntropyTVM1Bits: feedAudit.tvmAB?.deltaEntropyTVM1Bits ?? null,
      deltaEntropyTVM2Bits: feedAudit.tvmAB?.deltaEntropyTVM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.tvmFlareVeto?.quarantined),
      syncStallMs: feedAudit.tvmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.tvmDestroyPostSlabSum,
    },
    semanticPhase751Audit: {
      clauseBoundaryConceptLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /,\s*(?:and|or)\s+clarify\b.*\brepresent active core concepts\b|\?\s*confirm\b.*\bis fundamentally driven\b/i.test(t)
      ).length,
      bareVerbNounLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:an?|the)\s+(?:emergent\s+|coherent\s+|causal\s+|structural\s+)?(?:evolve|subvert|clarify|confirm|eliminate|emerge)\b/i.test(t)
      ).length,
      numeralSingleLetterKgLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:associated with|brought about by|driven by)\s+(?:\d+|ten|subvert|v)\b|\b(?:v|ten),\s*(?:ten|subvert)\b/i.test(t)
      ).length,
    },
    labCard117ExactStatus: (labCard117ExactStatus || "").trim(),
    labCard117ABStatus: (labCard117ABStatus || "").trim(),
    labCard117TermGapStatus: (labCard117TermGapStatus || "").trim(),
    labCard117VetoStatus: (labCard117VetoStatus || "").trim(),
    labCard117SpeedStatus: (labCard117SpeedStatus || "").trim(),
    ctmAudit: {
      ctmMounted: Boolean(feedAudit.ctmExact && feedAudit.ctmAB),
      maxIdentityErr: feedAudit.ctmExact?.maxIdentityErr ?? null,
      maxScoreResid: feedAudit.ctmExact?.maxScoreResid ?? null,
      maxSemigroupErr: feedAudit.ctmExact?.maxSemigroupErr ?? null,
      maxSoftConsErr: feedAudit.ctmExact?.maxSoftConsErr ?? null,
      max1vs2NfeErr: feedAudit.ctmExact?.max1vs2NfeErr ?? null,
      max1vs3NfeErr: feedAudit.ctmExact?.max1vs3NfeErr ?? null,
      max1vsRK4Err: feedAudit.ctmExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.ctmExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.ctmExact?.meanDisp ?? null,
      meanErr: feedAudit.ctmExact?.meanErr ?? null,
      varErr: feedAudit.ctmExact?.varErr ?? null,
      ctmCapture1: feedAudit.ctmAB?.ctmCapture1 ?? null,
      ctmCapture2: feedAudit.ctmAB?.ctmCapture2 ?? null,
      eulerCapture1: feedAudit.ctmAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.ctmAB?.indCapture1 ?? null,
      ctmMMD2_1: feedAudit.ctmAB?.ctmMMD2_1 ?? null,
      ctmMMD2_2: feedAudit.ctmAB?.ctmMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.ctmAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.ctmAB?.mmdGain1VsInd ?? null,
      lCtmSoft: feedAudit.ctmAB?.lCtmSoft ?? null,
      lCtmSoftEuler: feedAudit.ctmAB?.lCtmSoftEuler ?? null,
      softGapGain: feedAudit.ctmAB?.softGapGain ?? null,
      lSemiCtm: feedAudit.ctmAB?.lSemiCtm ?? null,
      lSemiICFM: feedAudit.ctmAB?.lSemiICFM ?? null,
      semiGain: feedAudit.ctmAB?.semiGain ?? null,
      weightL1CTM1: feedAudit.ctmAB?.weightL1CTM1 ?? null,
      empWeightsCTM1: feedAudit.ctmAB?.empWeightsCTM1 ?? null,
      deltaEntropyCTM1Bits: feedAudit.ctmAB?.deltaEntropyCTM1Bits ?? null,
      deltaEntropyCTM2Bits: feedAudit.ctmAB?.deltaEntropyCTM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.ctmFlareVeto?.quarantined),
      syncStallMs: feedAudit.ctmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.ctmDestroyPostSlabSum,
    },
    semanticPhase752Audit: {
      verbPrepKgLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:regulates|influences|modulates|shapes|governs)\s+(?:regarding|concerning|including|excluding|following|according|accomplish|establish|diminish)\b|\b(?:an?|the)\s+(?:accomplish|establish|diminish|distinguish|relinquish)\b/i.test(t)
      ).length,
      predAdjNounLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:regulates|influences|modulates|shapes|governs)\s+(?:determinative|indicative|conducive|pertinent|arbitrary)\b|\b(?:determinative|indicative)\s+and\s+/i.test(t)
      ).length,
      opaqueAcronymLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:a|an|the)\s+(?:vital|coherent|structural|systemic|emergent|causal|dynamic)?\s*(?:ecmwf|noaa|ipcc|nwp|wmo|ukmo|ncep|gfs|hrrr|cmip)\b|\bassociated with\s+(?:ecmwf|noaa|ipcc|nwp|wmo)\b/i.test(t)
      ).length,
    },
    labCard118ExactStatus: (labCard118ExactStatus || "").trim(),
    labCard118ABStatus: (labCard118ABStatus || "").trim(),
    labCard118SoftGapStatus: (labCard118SoftGapStatus || "").trim(),
    labCard118VetoStatus: (labCard118VetoStatus || "").trim(),
    labCard118SpeedStatus: (labCard118SpeedStatus || "").trim(),
    pcmAudit: {
      pcmMounted: Boolean(feedAudit.pcmExact && feedAudit.pcmAB),
      maxIdentityErr: feedAudit.pcmExact?.maxIdentityErr ?? null,
      maxBoundaryTangentErr: feedAudit.pcmExact?.maxBoundaryTangentErr ?? null,
      maxPhaseConsErr: feedAudit.pcmExact?.maxPhaseConsErr ?? null,
      max1vs2NfeErr: feedAudit.pcmExact?.max1vs2NfeErr ?? null,
      max1vs4PhaseErr: feedAudit.pcmExact?.max1vs4PhaseErr ?? null,
      max1vsRK4Err: feedAudit.pcmExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.pcmExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.pcmExact?.meanDisp ?? null,
      meanErr: feedAudit.pcmExact?.meanErr ?? null,
      varErr: feedAudit.pcmExact?.varErr ?? null,
      pcmCapture1: feedAudit.pcmAB?.pcmCapture1 ?? null,
      pcmCapture2: feedAudit.pcmAB?.pcmCapture2 ?? null,
      pcmCapture4: feedAudit.pcmAB?.pcmCapture4 ?? null,
      eulerCapture1: feedAudit.pcmAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.pcmAB?.indCapture1 ?? null,
      pcmMMD2_1: feedAudit.pcmAB?.pcmMMD2_1 ?? null,
      pcmMMD2_2: feedAudit.pcmAB?.pcmMMD2_2 ?? null,
      pcmMMD2_4: feedAudit.pcmAB?.pcmMMD2_4 ?? null,
      mmdGain1VsEuler: feedAudit.pcmAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.pcmAB?.mmdGain1VsInd ?? null,
      lPcmIntra: feedAudit.pcmAB?.lPcmIntra ?? null,
      lPcmEuler: feedAudit.pcmAB?.lPcmEuler ?? null,
      intraGain: feedAudit.pcmAB?.intraGain ?? null,
      lPhaseCompPcm: feedAudit.pcmAB?.lPhaseCompPcm ?? null,
      lPhaseCompICFM: feedAudit.pcmAB?.lPhaseCompICFM ?? null,
      phaseCompGain: feedAudit.pcmAB?.phaseCompGain ?? null,
      weightL1PCM1: feedAudit.pcmAB?.weightL1PCM1 ?? null,
      empWeightsPCM1: feedAudit.pcmAB?.empWeightsPCM1 ?? null,
      deltaEntropyPCM1Bits: feedAudit.pcmAB?.deltaEntropyPCM1Bits ?? null,
      deltaEntropyPCM2Bits: feedAudit.pcmAB?.deltaEntropyPCM2Bits ?? null,
      deltaEntropyPCM4Bits: feedAudit.pcmAB?.deltaEntropyPCM4Bits ?? null,
      flareQuarantined: Boolean(feedAudit.pcmFlareVeto?.quarantined),
      syncStallMs: feedAudit.pcmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.pcmDestroyPostSlabSum,
    },
    semanticPhase753Audit: {
      bareVerbArticleLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:an?|the)\s+(?:coherent\s+|structural\s+|emergent\s+)?(?:fulfill|fulfil|assess|obey|comply|enact)\b/i.test(t)
      ).length,
      massNounArticleLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\ba(?:n)?\s+(?:[a-z]+\s+)?(?:benevolence|periodicity|singularity|plasticity|empathy|sympathy|rationality|intentionality|altruism|solidarity)\b/i.test(t)
      ).length,
      vfsOrStructuralIdLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /meta_domain_sentence|invariant_l\d+|octet_forest:|macro_rl_/i.test(t)
      ).length,
      offDomainProperNameOrAdjLeadCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:socrates|plato|aristotle|sheldon|allah)\b|\bInternal\s+interacts\b|\binterconnected\s+(?:fulfill|fulfil|assess)\b/i.test(t)
      ).length,
      ungrammaticalWhereDoesCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\bWhere\s+does\s+[^?]+\b(?:represents|contains|stabilizes|regulates|governs|generates|exhibits)\b/i.test(t)
      ).length,
      defineCausalityReply: dialogueReplies[5] || "",
      defineCausalityTopicDrift:
        !/causality/i.test(dialogueReplies[5] || "") ||
        !/mechanism/i.test(dialogueReplies[5] || "") ||
        /\btelemetry\b/i.test(dialogueReplies[5] || ""),
    },
    labCard119ExactStatus: (labCard119ExactStatus || "").trim(),
    labCard119ABStatus: (labCard119ABStatus || "").trim(),
    labCard119PhaseGapStatus: (labCard119PhaseGapStatus || "").trim(),
    labCard119VetoStatus: (labCard119VetoStatus || "").trim(),
    labCard119SpeedStatus: (labCard119SpeedStatus || "").trim(),
    lfmAudit: {
      lfmMounted: Boolean(feedAudit.lfmExact && feedAudit.lfmAB),
      maxBoundaryIdErr: feedAudit.lfmExact?.maxBoundaryIdErr ?? null,
      maxEdgeVelErr: feedAudit.lfmExact?.maxEdgeVelErr ?? null,
      maxEulerLagAccErr: feedAudit.lfmExact?.maxEulerLagAccErr ?? null,
      taylorCurvatureGain: feedAudit.lfmExact?.taylorCurvatureGain ?? null,
      maxSemigroupErr: feedAudit.lfmExact?.maxSemigroupErr ?? null,
      max1vsRK4Err: feedAudit.lfmExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.lfmExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.lfmExact?.meanDisp ?? null,
      meanErr: feedAudit.lfmExact?.meanErr ?? null,
      varErr: feedAudit.lfmExact?.varErr ?? null,
      lfmCapture1: feedAudit.lfmAB?.lfmCapture1 ?? null,
      lfmCapture2: feedAudit.lfmAB?.lfmCapture2 ?? null,
      eulerCapture1: feedAudit.lfmAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.lfmAB?.indCapture1 ?? null,
      lfmMMD2_1: feedAudit.lfmAB?.lfmMMD2_1 ?? null,
      lfmMMD2_2: feedAudit.lfmAB?.lfmMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.lfmAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.lfmAB?.mmdGain1VsInd ?? null,
      lLfmCurv: feedAudit.lfmAB?.lLfmCurv ?? null,
      lEuler1st: feedAudit.lfmAB?.lEuler1st ?? null,
      curvGain: feedAudit.lfmAB?.curvGain ?? null,
      lSemiLfm: feedAudit.lfmAB?.lSemiLfm ?? null,
      lSemiICFM: feedAudit.lfmAB?.lSemiICFM ?? null,
      semiGain: feedAudit.lfmAB?.semiGain ?? null,
      weightL1LFM1: feedAudit.lfmAB?.weightL1LFM1 ?? null,
      empWeightsLFM1: feedAudit.lfmAB?.empWeightsLFM1 ?? null,
      deltaEntropyLFM1Bits: feedAudit.lfmAB?.deltaEntropyLFM1Bits ?? null,
      deltaEntropyLFM2Bits: feedAudit.lfmAB?.deltaEntropyLFM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.lfmFlareVeto?.quarantined),
      syncStallMs: feedAudit.lfmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.lfmDestroyPostSlabSum,
    },
    semanticPhase754Audit: {
      bareVerbVagueGoalLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:regarding|for)\s+(?:the\s+|a\s+|an\s+)?(?:merge|combine|regard|split|align|couple|route|modest|felicitous|core|input|output)\b|\b(?:a|an)\s+(?:merge|combine|modest|felicitous|core|input|output)\b/i.test(t)
      ).length,
      offDomainLexicalLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:anima|blizzard|router|gentleness|devsecops|mlops|aiops|sysops|finops|cicd|kubernetes|terraform)\b/i.test(t)
      ).length,
      consistencyFlowReply: dialogueReplies[7] || "",
      consistencyFlowSentenceCount: (dialogueReplies[7] || "").split(/[.!?]+/).filter((s) => s.trim().length > 4).length,
      consistencyFlowIsStub:
        (dialogueReplies[7] || "").split(/[.!?]+/).filter((s) => s.trim().length > 4).length < 2 ||
        /represents an active core concept in the knowledge base/i.test(dialogueReplies[7] || ""),
    },
    labCard120ExactStatus: (labCard120ExactStatus || "").trim(),
    labCard120ABStatus: (labCard120ABStatus || "").trim(),
    labCard120CurvGapStatus: (labCard120CurvGapStatus || "").trim(),
    labCard120VetoStatus: (labCard120VetoStatus || "").trim(),
    labCard120SpeedStatus: (labCard120SpeedStatus || "").trim(),
    amAudit: {
      amMounted: Boolean(feedAudit.amExact && feedAudit.amAB),
      maxBoundaryIdErr: feedAudit.amExact?.maxBoundaryIdErr ?? null,
      maxTermCostateErr: feedAudit.amExact?.maxTermCostateErr ?? null,
      maxAdjointMatchErr: feedAudit.amExact?.maxAdjointMatchErr ?? null,
      maxAdjointOdeErr: feedAudit.amExact?.maxAdjointOdeErr ?? null,
      maxSemigroupErr: feedAudit.amExact?.maxSemigroupErr ?? null,
      max1vsRK4Err: feedAudit.amExact?.max1vsRK4Err ?? null,
      maxRoundTripErr: feedAudit.amExact?.maxRoundTripErr ?? null,
      meanDisp: feedAudit.amExact?.meanDisp ?? null,
      meanErr: feedAudit.amExact?.meanErr ?? null,
      varErr: feedAudit.amExact?.varErr ?? null,
      amCapture1: feedAudit.amAB?.amCapture1 ?? null,
      amCapture2: feedAudit.amAB?.amCapture2 ?? null,
      eulerCapture1: feedAudit.amAB?.eulerCapture1 ?? null,
      indCapture1: feedAudit.amAB?.indCapture1 ?? null,
      amMMD2_1: feedAudit.amAB?.amMMD2_1 ?? null,
      amMMD2_2: feedAudit.amAB?.amMMD2_2 ?? null,
      mmdGain1VsEuler: feedAudit.amAB?.mmdGain1VsEuler ?? null,
      mmdGain1VsInd: feedAudit.amAB?.mmdGain1VsInd ?? null,
      lAmAction: feedAudit.amAB?.lAmAction ?? null,
      lEulerAction: feedAudit.amAB?.lEulerAction ?? null,
      actionGain: feedAudit.amAB?.actionGain ?? null,
      lSemiAm: feedAudit.amAB?.lSemiAm ?? null,
      lSemiICFM: feedAudit.amAB?.lSemiICFM ?? null,
      semiGain: feedAudit.amAB?.semiGain ?? null,
      weightL1AM1: feedAudit.amAB?.weightL1AM1 ?? null,
      empWeightsAM1: feedAudit.amAB?.empWeightsAM1 ?? null,
      deltaEntropyAM1Bits: feedAudit.amAB?.deltaEntropyAM1Bits ?? null,
      deltaEntropyAM2Bits: feedAudit.amAB?.deltaEntropyAM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.amFlareVeto?.quarantined),
      syncStallMs: feedAudit.amAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.amDestroyPostSlabSum,
    },
    semanticPhase755Audit: {
      bioPhysicsKgLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:mycorrhiza|mycorrhizal|synteny|syntenic|acoustics|acoustic|xylem|phloem|chloroplast|mitochondria|ribosome|allele|operon|intron|exon|codon|plasmid|transposon|meiosis|mitosis|gamete|zygote|embryo|placenta|spore|hypha|hyphae|mycelium|lichen|bryophyte|angiosperm|gymnosperm|cotyledon|endosperm|phylogeny|phylogenetic|clade|cladistics|taxon|speciation|symbiont|epiphyte|saprophyte|estuary|tundra|savanna|permafrost|moraine|subduction|magma|basalt|granite|igneous|sedimentary|metamorphic|phonon|magnon|polariton|exciton|quark|gluon|muon|neutrino|tachyon|tokamak|stellarator|perihelion|aphelion|photosphere|chromosphere|sonoluminescence|timbre|reverberation|echolocation|chlorophyll|photosynthesis|cytoplasm|flagellum|vacuole|lysosome|centrosome|histone|haplotype)\b/i.test(t)
      ).length,
      stemEchoLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:intrinsically\b[^.!?]{0,35}\bintrinsic|structurally\b[^.!?]{0,35}\bstructural|structures\b[^.!?]{0,35}\bstructural|coherently\b[^.!?]{0,35}\bcoherent|systematically\b[^.!?]{0,35}\bsystem(?:ic|atic)|fundamentally\b[^.!?]{0,35}\bfundamental|adaptively\b[^.!?]{0,35}\badaptive|dynamically\b[^.!?]{0,35}\bdynamic|recursively\b[^.!?]{0,35}\brecursive)\b/i.test(t)
      ).length,
      vagueGoalLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:regarding|for)\s+(?:the\s+|a\s+|an\s+)?(?:concepts?|quer(?:y|ies)|items?|things?|aspects?|facets?|parts?|ways?|links?|nodes?|tokens?|words?|ideas?|topics?|facts?|info|details?|objects?|entities|entity|elements?)(?:["\s.?!]|$)|\b(?:unify the associative links|integrate the inferential coherence)\b|\bProposing goal:/i.test(t)
      ).length,
    },
    labCard121ExactStatus: (labCard121ExactStatus || "").trim(),
    labCard121ABStatus: (labCard121ABStatus || "").trim(),
    labCard121ActionGapStatus: (labCard121ActionGapStatus || "").trim(),
    labCard121VetoStatus: (labCard121VetoStatus || "").trim(),
    labCard121SpeedStatus: (labCard121SpeedStatus || "").trim(),
    socmAudit: {
      socmMounted: Boolean(feedAudit.socmExact && feedAudit.socmAB),
      maxBoundaryIdErr: feedAudit.socmExact?.maxBoundaryIdErr ?? null,
      maxTermValErr: feedAudit.socmExact?.maxTermValErr ?? null,
      maxHjbResErr: feedAudit.socmExact?.maxHjbResErr ?? null,
      cvVarianceGain: feedAudit.socmExact?.cvVarianceGain ?? null,
      socmCapture1: feedAudit.socmAB?.socmCapture1 ?? null,
      socmCapture2: feedAudit.socmAB?.socmCapture2 ?? null,
      ctrlGain: feedAudit.socmAB?.ctrlGain ?? null,
      semiGain: feedAudit.socmAB?.semiGain ?? null,
      weightL1SOCM1: feedAudit.socmAB?.weightL1SOCM1 ?? null,
      deltaEntropySOCM2Bits: feedAudit.socmAB?.deltaEntropySOCM2Bits ?? null,
      flareQuarantined: Boolean(feedAudit.socmFlareVeto?.quarantined),
      syncStallMs: feedAudit.socmAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.socmDestroyPostSlabSum,
    },
    labCard122ExactStatus: (labCard122ExactStatus || "").trim(),
    labCard122ABStatus: (labCard122ABStatus || "").trim(),
    labCard122CtrlStatus: (labCard122CtrlStatus || "").trim(),
    labCard122VetoStatus: (labCard122VetoStatus || "").trim(),
    labCard122SpeedStatus: (labCard122SpeedStatus || "").trim(),
    mdlfAudit: {
      mdlfMounted: Boolean(feedAudit.mdlfExact && feedAudit.mdlfAB),
      maxBregmanErr: feedAudit.mdlfExact?.maxBregmanErr ?? null,
      maxBoundaryIdErr: feedAudit.mdlfExact?.maxBoundaryIdErr ?? null,
      maxSemigroupErr: feedAudit.mdlfExact?.maxSemigroupErr ?? null,
      maxLyapunovFdErr: feedAudit.mdlfExact?.maxLyapunovFdErr ?? null,
      klMonotonicRatePct: feedAudit.mdlfExact?.klMonotonicRatePct ?? null,
      maxPacMonoViolation: feedAudit.mdlfExact?.maxPacMonoViolation ?? null,
      pacCvGain: feedAudit.mdlfExact?.pacCvGain ?? null,
      mdlfCapture1: feedAudit.mdlfAB?.mdlfCapture1 ?? null,
      mdlfCapture2: feedAudit.mdlfAB?.mdlfCapture2 ?? null,
      semiGain: feedAudit.mdlfAB?.semiGain ?? null,
      lyapGain: feedAudit.mdlfAB?.lyapGain ?? null,
      mdlfLyapViolations: feedAudit.mdlfAB?.mdlfLyapViolations ?? null,
      wisdomRegressionsMdlf: feedAudit.mdlfAB?.wisdomRegressionsMdlf ?? null,
      mdlfWisdomGainRatio: feedAudit.mdlfAB?.mdlfWisdomGainRatio ?? null,
      mdlfDeltaEntropyCycle: feedAudit.mdlfAB?.mdlfDeltaEntropyCycle ?? null,
      flareQuarantined: Boolean(feedAudit.mdlfFlareVeto?.quarantined),
      meanUs: feedAudit.mdlfSpeed?.meanUs ?? null,
      syncStallMs: feedAudit.mdlfAB?.syncStallMs ?? null,
      postDestroySlabSum: feedAudit.mdlfDestroyPostSlabSum,
    },
    wisdomContradictionAudit: {
      antiNegFalsePositives: feedAudit.antiNegFalsePositives,
      wisdomSynchronized: feedAudit.wisdomSynchronized,
      shiftedEvidenceResynthesized: feedAudit.shiftedEvidenceResynthesized,
      scaffoldEdgeLeakCount: [...feedAudit.lines, ...dialogueReplies].filter((t) =>
        /\b(?:semantic prototype|synonymous octet|forest branch)\b/i.test(t)
      ).length,
    },
    labCard123ExactStatus: (labCard123ExactStatus || "").trim(),
    labCard123ABStatus: (labCard123ABStatus || "").trim(),
    labCard123WisdomStatus: (labCard123WisdomStatus || "").trim(),
    labCard123VetoStatus: (labCard123VetoStatus || "").trim(),
    labCard123SpeedStatus: (labCard123SpeedStatus || "").trim(),
  };

  console.log("=== LIVE BROWSER COGNITIVE FEED AUDIT ===");
  console.log(JSON.stringify(report, null, 2));

  // Verify post-upgrade engineering & epistemic invariants strictly
  const failures: string[] = [];
  if (report.pageErrors.length > 0) failures.push(`pageErrors detected: ${report.pageErrors.join(" | ")}`);
  if (report.flywheelErrors.length > 0) failures.push(`flywheelErrors detected: ${report.flywheelErrors.join(" | ")}`);
  if (!report.bimodalContradictionAudit.smcMounted) failures.push("window.Octopus.smc is not mounted!");
  if (
    report.bimodalContradictionAudit.smcDeltaEntropyBits === null ||
    report.bimodalContradictionAudit.smcDeltaEntropyBits >= 0
  ) {
    failures.push(`SMC contradiction eval did not contract entropy: ΔH=${report.bimodalContradictionAudit.smcDeltaEntropyBits}`);
  }
  if (report.longHorizonAfterIdleStress && report.longHorizonBefore) {
    if (report.longHorizonAfterIdleStress.currentEntropy > report.longHorizonBefore.currentEntropy + 1e-6) {
      failures.push(
        `LongHorizon entropy rose on idle cycles: ${report.longHorizonBefore.currentEntropy} -> ${report.longHorizonAfterIdleStress.currentEntropy}`
      );
    }
  }
  if (report.flywheelAfterDuplicateStress) {
    if ((report.flywheelAfterDuplicateStress.duplicateBlockedCount || 0) < 4) {
      failures.push(`Expected >=4 duplicate paradoxes blocked, got ${report.flywheelAfterDuplicateStress.duplicateBlockedCount}`);
    }
  }
  if (/greeting/i.test(report.dialogueReplies[0] || "")) {
    failures.push(`Dialogue #1 still misrouted to GREETING: "${report.dialogueReplies[0]}"`);
  }
  if (/telemetry telemetry/i.test(report.dialogueReplies[2] || "")) {
    failures.push(`Dialogue #3 still leaked double telemetry topic: "${report.dialogueReplies[2]}"`);
  }
  if (!report.labCard86ExactStatus.includes("LOGSUMEXP PROOF")) {
    failures.push(`Card 86 Exact click failed: "${report.labCard86ExactStatus}"`);
  }
  if (!report.immAudit.immMounted) failures.push("window.Octopus.imm is not mounted!");
  if (report.immAudit.deltaEntropyBits === null || report.immAudit.deltaEntropyBits >= 0) {
    failures.push(`IMM switching eval did not contract entropy: ΔH=${report.immAudit.deltaEntropyBits}`);
  }
  if ((report.immAudit.peakManeuverProb || 0) < 0.75) {
    failures.push(`IMM maneuver onset peak prob too low: ${report.immAudit.peakManeuverProb}`);
  }
  if (!report.immAudit.flareQuarantined) failures.push("IMM flare veto failed to quarantine invalid spec!");
  if (!report.labCard87ExactStatus.includes("IMM EXACT PROOF")) {
    failures.push(`Card 87 Exact click failed: "${report.labCard87ExactStatus}"`);
  }
  if (!report.labCard87SwitchStatus.includes("SWITCHING A/B")) {
    failures.push(`Card 87 Switching A/B click failed: "${report.labCard87SwitchStatus}"`);
  }
  if (!report.labCard87VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 87 Flare Veto click failed: "${report.labCard87VetoStatus}"`);
  }
  if (report.flywheelSpamCount > 0) {
    failures.push(`Expected zero background Flywheel assumption verification log spam, got ${report.flywheelSpamCount}`);
  }
  const latestCoherence = report.coherenceSeries[report.coherenceSeries.length - 1] ?? 0;
  if (latestCoherence < 0.40) {
    failures.push(`Scalar coherence collapsed below 0.40 threshold: ${JSON.stringify(report.coherenceSeries)}`);
  }
  const entStart = report.entropySeries[0] ?? 0;
  const entEnd = report.entropySeries[report.entropySeries.length - 1] ?? 1;
  if (entEnd > entStart + 1e-6) {
    failures.push(`Scalar entropy drifted upward across cycles instead of compacting: ${JSON.stringify(report.entropySeries)}`);
  }
  if (!report.svgdAudit.svgdMounted) failures.push("window.Octopus.svgd is not mounted!");
  if (report.svgdAudit.deltaEntropyBits === null || report.svgdAudit.deltaEntropyBits >= 0) {
    failures.push(`SVGD posterior eval did not contract entropy: ΔH=${report.svgdAudit.deltaEntropyBits}`);
  }
  if (!report.svgdAudit.posterior?.isBimodal) {
    failures.push(`SVGD did not preserve bimodal non-Gaussian posterior: ${JSON.stringify(report.svgdAudit.posterior)}`);
  }
  if (!report.svgdAudit.flareQuarantined) failures.push("SVGD collapse veto failed to quarantine singular particle slab!");
  if (!report.labCard88ExactStatus.includes("SVGD GRAD PROOF")) {
    failures.push(`Card 88 Exact click failed: "${report.labCard88ExactStatus}"`);
  }
  if (!report.labCard88BimodalStatus.includes("SVGD A/B")) {
    failures.push(`Card 88 Bimodal A/B click failed: "${report.labCard88BimodalStatus}"`);
  }
  if (!report.labCard88VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 88 Collapse Veto click failed: "${report.labCard88VetoStatus}"`);
  }
  if (report.interplaySemanticAudit.invalidConfMatches.length > 0) {
    failures.push(`Interplay Avg Confidence exceeded 1.0: ${JSON.stringify(report.interplaySemanticAudit.invalidConfMatches)}`);
  }
  if (report.interplaySemanticAudit.leakedHashMatches.length > 0) {
    failures.push(`Interplay leaked raw node hash ID: ${JSON.stringify(report.interplaySemanticAudit.leakedHashMatches)}`);
  }
  if (report.interplaySemanticAudit.pluralEvaluatesMatches.length > 0) {
    failures.push(`Interplay plural subject conjugated singular 'evaluates': ${JSON.stringify(report.interplaySemanticAudit.pluralEvaluatesMatches)}`);
  }
  if (report.dialogueReplies[1] && report.dialogueReplies[2] && report.dialogueReplies[1] === report.dialogueReplies[2]) {
    failures.push(`Dialogue #2 and #3 returned identical template text: "${report.dialogueReplies[1]}"`);
  }
  if (!report.hmcAudit.hmcMounted) failures.push("window.Octopus.hmc is not mounted!");
  if (report.hmcAudit.reversibilityDefect === null || report.hmcAudit.reversibilityDefect >= 1e-6) {
    failures.push(`HMC reversibility defect exceeded 1e-6: ${report.hmcAudit.reversibilityDefect}`);
  }
  if ((report.hmcAudit.ess || 0) < 35) {
    failures.push(`HMC ESS too low: ${report.hmcAudit.ess}`);
  }
  if (report.hmcAudit.deltaEntropyBits === null || report.hmcAudit.deltaEntropyBits >= 0) {
    failures.push(`HMC posterior eval did not contract entropy: ΔH=${report.hmcAudit.deltaEntropyBits}`);
  }
  if (!report.hmcAudit.flareQuarantined) failures.push("HMC flare veto failed to quarantine energy spike/negative eps!");
  if (!report.labCard89ExactStatus.includes("HMC REVERSIBILITY")) {
    failures.push(`Card 89 Reversibility click failed: "${report.labCard89ExactStatus}"`);
  }
  if (!report.labCard89ValleyStatus.includes("HMC A/B: ESS")) {
    failures.push(`Card 89 Valley A/B click failed: "${report.labCard89ValleyStatus}"`);
  }
  if (!report.labCard89VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 89 Blow-Up Veto click failed: "${report.labCard89VetoStatus}"`);
  }
  const dlg0 = (report.dialogueReplies[0] || "").toLowerCase();
  const consecDynamicMatches = dlg0.match(/consequently,\s+this dynamic/g) || [];
  if (consecDynamicMatches.length > 1) {
    failures.push(`Dialogue #1 repeated 'Consequently, this dynamic' ${consecDynamicMatches.length} times: "${report.dialogueReplies[0]}"`);
  }
  if (/\bii\b/.test(dlg0)) {
    failures.push(`Dialogue #1 leaked isolated Roman numeral fragment 'ii': "${report.dialogueReplies[0]}"`);
  }
  if (report.semanticPhase724Audit.syntheticMemoirLeaks.length > 0) {
    failures.push(`Leaked synthetic Flywheel identifiers into memoir/feed: ${JSON.stringify(report.semanticPhase724Audit.syntheticMemoirLeaks)}`);
  }
  if (report.semanticPhase724Audit.nestedLogicCascadeMatches.length > 0) {
    failures.push(`Nested [LOGIC] belief propagation meta-sentence leak: ${JSON.stringify(report.semanticPhase724Audit.nestedLogicCascadeMatches)}`);
  }
  if (!report.essAudit.essMounted) failures.push("window.Octopus.ess is not mounted!");
  if (report.essAudit.choleskyDefect === null || report.essAudit.choleskyDefect >= 1e-12) {
    failures.push(`ESS Cholesky defect exceeded 1e-12: ${report.essAudit.choleskyDefect}`);
  }
  if ((report.essAudit.ess || 0) < 25) {
    failures.push(`ESS effective sample size too low: ${report.essAudit.ess}`);
  }
  if (report.essAudit.deltaEntropyBits === null || report.essAudit.deltaEntropyBits >= 0) {
    failures.push(`ESS posterior eval did not contract entropy: ΔH=${report.essAudit.deltaEntropyBits}`);
  }
  if (!report.essAudit.flareQuarantined) failures.push("ESS flare veto failed to quarantine non-SPD covariance!");
  if (report.essAudit.syncStallMs !== 0) {
    failures.push(`ESS syncStallMs non-zero: ${report.essAudit.syncStallMs}`);
  }
  if (!report.labCard90ExactStatus.includes("ESS CHOLESKY PROOF")) {
    failures.push(`Card 90 Cholesky Proof click failed: "${report.labCard90ExactStatus}"`);
  }
  if (!report.labCard90RidgeStatus.includes("ESS A/B:")) {
    failures.push(`Card 90 GP Ridge A/B click failed: "${report.labCard90RidgeStatus}"`);
  }
  if (!report.labCard90VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 90 Non-SPD Veto click failed: "${report.labCard90VetoStatus}"`);
  }
  if (!report.labCard90SpeedStatus.includes("ESS SPEED:")) {
    failures.push(`Card 90 Speed click failed: "${report.labCard90SpeedStatus}"`);
  }
  if (/the domain of |\b(?:a|an)\s+(?:fundamental|intrinsic|systemic|dynamic|coherent)\s+redundant\b|\bredundant(?:\s+functions)?\b(?!\s+(?:signal|signaling|channel|channels|sensor|sensors|path|paths|stream|streams|mechanism|mechanisms|routing|system|systems|node|nodes|feedback|architecture)\b)|\bchannels\s+functions\b|\bthat\s+manifest\b|\bchannels\s+modeling\b/i.test(dlg0)) {
    failures.push(`Dialogue #1 leaked bare adjective-as-noun, disagreement, or 'the domain of' phrasing: "${report.dialogueReplies[0]}"`);
  }
  if (report.semanticPhase725Audit.thirdPersonGoalLeaks.length > 0) {
    failures.push(`Autonomous goal leaked third-person/truncated clause: ${JSON.stringify(report.semanticPhase725Audit.thirdPersonGoalLeaks)}`);
  }
  if (!report.rmhmcAudit.rmhmcMounted) failures.push("window.Octopus.rmhmc is not mounted!");
  if ((report.rmhmcAudit.minSoftLambda || 0) <= 0) {
    failures.push(`RMHMC SoftAbs min eigenvalue not positive: ${report.rmhmcAudit.minSoftLambda}`);
  }
  if (report.rmhmcAudit.reversibilityDefect === null || report.rmhmcAudit.reversibilityDefect >= 1e-6) {
    failures.push(`RMHMC implicit reversibility defect exceeded 1e-6: ${report.rmhmcAudit.reversibilityDefect}`);
  }
  if ((report.rmhmcAudit.ess || 0) < 50) {
    failures.push(`RMHMC funnel ESS too low: ${report.rmhmcAudit.ess}`);
  }
  if (report.rmhmcAudit.deltaEntropyBits === null || report.rmhmcAudit.deltaEntropyBits >= 0) {
    failures.push(`RMHMC posterior eval did not contract entropy: ΔH=${report.rmhmcAudit.deltaEntropyBits}`);
  }
  if (!report.rmhmcAudit.flareQuarantined) failures.push("RMHMC flare veto failed to quarantine degenerate alpha/metric!");
  if (report.rmhmcAudit.syncStallMs !== 0) {
    failures.push(`RMHMC syncStallMs non-zero: ${report.rmhmcAudit.syncStallMs}`);
  }
  if (!report.labCard91ExactStatus.includes("RMHMC REVERSIBILITY")) {
    failures.push(`Card 91 SoftAbs Proof click failed: "${report.labCard91ExactStatus}"`);
  }
  if (!report.labCard91FunnelStatus.includes("RMHMC A/B:")) {
    failures.push(`Card 91 Curved Funnel A/B click failed: "${report.labCard91FunnelStatus}"`);
  }
  if (!report.labCard91VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 91 Metric Veto click failed: "${report.labCard91VetoStatus}"`);
  }
  if (!report.labCard91SpeedStatus.includes("RMHMC SPEED:")) {
    failures.push(`Card 91 Metric Speed click failed: "${report.labCard91SpeedStatus}"`);
  }
  if (/\bduring\s+(?:the\s+broader\s+cognitive\s+architecture|channel\s+modeling|active\s+working\s+memory|systemic\s+causal\s+models)\b/i.test(dlg0)) {
    failures.push(`Dialogue #1 used incompatible temporal preposition 'during' for architectural context: "${report.dialogueReplies[0]}"`);
  }
  if (report.semanticPhase726Audit.subLexicalAxiomLeaks.length > 0) {
    failures.push(`Sub-lexical single-char/numeral axiom or '..' leak in feed: ${JSON.stringify(report.semanticPhase726Audit.subLexicalAxiomLeaks)}`);
  }
  if (!report.ptHmcAudit.ptHmcMounted) failures.push("window.Octopus.ptHmc is not mounted!");
  if ((report.ptHmcAudit.roundTrips || 0) < 20) {
    failures.push(`PT-HMC EO round-trips too low: ${report.ptHmcAudit.roundTrips}`);
  }
  if (
    report.ptHmcAudit.leftModeFrac === null ||
    report.ptHmcAudit.leftModeFrac < 0.25 ||
    report.ptHmcAudit.leftModeFrac > 0.75
  ) {
    failures.push(`PT-HMC failed balanced multimodal coverage: leftModeFrac=${report.ptHmcAudit.leftModeFrac}`);
  }
  if (report.ptHmcAudit.bridgeErr === null || report.ptHmcAudit.bridgeErr >= 0.08) {
    failures.push(`PT-HMC Meng-Wong Bridge error exceeded 0.08 nats: ${report.ptHmcAudit.bridgeErr}`);
  }
  if (report.ptHmcAudit.reversibilityDefect === null || report.ptHmcAudit.reversibilityDefect >= 1e-6) {
    failures.push(`PT-HMC tempered reversibility defect exceeded 1e-6: ${report.ptHmcAudit.reversibilityDefect}`);
  }
  if (report.ptHmcAudit.deltaEntropyBits === null || report.ptHmcAudit.deltaEntropyBits >= 0) {
    failures.push(`PT-HMC posterior eval did not contract entropy: ΔH=${report.ptHmcAudit.deltaEntropyBits}`);
  }
  if (!report.ptHmcAudit.flareQuarantined) failures.push("PT-HMC flare veto failed to quarantine inverted ladder!");
  if (report.ptHmcAudit.syncStallMs !== 0) {
    failures.push(`PT-HMC syncStallMs non-zero: ${report.ptHmcAudit.syncStallMs}`);
  }
  if (!report.labCard92ExactStatus.includes("BRIDGE PROOF:")) {
    failures.push(`Card 92 Bridge Proof click failed: "${report.labCard92ExactStatus}"`);
  }
  if (!report.labCard92BarrierStatus.includes("PTHMC A/B: EO")) {
    failures.push(`Card 92 Barrier A/B click failed: "${report.labCard92BarrierStatus}"`);
  }
  if (!report.labCard92TunnelStatus.includes("PTHMC TUNNEL:")) {
    failures.push(`Card 92 EO Round-Trips click failed: "${report.labCard92TunnelStatus}"`);
  }
  if (!report.labCard92VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 92 Ladder Veto click failed: "${report.labCard92VetoStatus}"`);
  }
  if (!report.labCard92SpeedStatus.includes("PTHMC SPEED:")) {
    failures.push(`Card 92 Swap Speed click failed: "${report.labCard92SpeedStatus}"`);
  }
  if (report.semanticPhase727Audit.tautologicalGoalLeaks.length > 0) {
    failures.push(`Circular tautological goal leak in feed: ${JSON.stringify(report.semanticPhase727Audit.tautologicalGoalLeaks)}`);
  }
  if (!report.aisAudit.aisMounted) failures.push("window.Octopus.ais is not mounted!");
  if ((report.aisAudit.essGain || 0) < 15) {
    failures.push(`AIS ESS gain vs naive IS too low: ${report.aisAudit.essGain}x`);
  }
  if (report.aisAudit.logZErr === null || report.aisAudit.logZErr >= 0.08) {
    failures.push(`AIS logZ error exceeded 0.08 nats: ${report.aisAudit.logZErr}`);
  }
  if (report.aisAudit.reversibilityDefect === null || report.aisAudit.reversibilityDefect >= 1e-6) {
    failures.push(`AIS tempered reversibility defect exceeded 1e-6: ${report.aisAudit.reversibilityDefect}`);
  }
  if (report.aisAudit.deltaEntropyBits === null || report.aisAudit.deltaEntropyBits >= 0) {
    failures.push(`AIS posterior eval did not contract entropy: ΔH=${report.aisAudit.deltaEntropyBits}`);
  }
  if (!report.aisAudit.flareQuarantined) failures.push("AIS flare veto failed to quarantine inverted schedule!");
  if (report.aisAudit.syncStallMs !== 0) {
    failures.push(`AIS syncStallMs non-zero: ${report.aisAudit.syncStallMs}`);
  }
  if (!report.labCard93ExactStatus.includes("AIS PROOF:")) {
    failures.push(`Card 93 Jarzynski Proof click failed: "${report.labCard93ExactStatus}"`);
  }
  if (!report.labCard93ShiftedStatus.includes("AIS A/B: ESS")) {
    failures.push(`Card 93 Shifted A/B click failed: "${report.labCard93ShiftedStatus}"`);
  }
  if (!report.labCard93WorkStatus.includes("AIS WORK:")) {
    failures.push(`Card 93 Work Path click failed: "${report.labCard93WorkStatus}"`);
  }
  if (!report.labCard93VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 93 Schedule Veto click failed: "${report.labCard93VetoStatus}"`);
  }
  if (!report.labCard93SpeedStatus.includes("AIS SPEED:")) {
    failures.push(`Card 93 AIS Speed click failed: "${report.labCard93SpeedStatus}"`);
  }
  if (report.semanticPhase728Audit.machineEdgeTargetLeaks.length > 0) {
    failures.push(`Raw machine relation/numeric target leak in feed: ${JSON.stringify(report.semanticPhase728Audit.machineEdgeTargetLeaks)}`);
  }
  if (report.semanticPhase728Audit.bareVerbSeedLeaks.length > 0) {
    failures.push(`Bare verb seed or unnominalized action clause leak in feed: ${JSON.stringify(report.semanticPhase728Audit.bareVerbSeedLeaks)}`);
  }
  if (/consequently[^.?!]*\.\s*consequently\b/i.test(dlg0)) {
    failures.push(`Dialogue #1 repeated 'consequently' across consecutive sentence boundary: "${report.dialogueReplies[0]}"`);
  }
  if (!report.mbarAudit.mbarMounted) failures.push("window.Octopus.mbar is not mounted!");
  if (report.mbarAudit.residual === null || report.mbarAudit.residual >= 1e-10) {
    failures.push(`MBAR Newton stationarity residual exceeded 1e-10: ${report.mbarAudit.residual}`);
  }
  if (report.mbarAudit.deltaFErr === null || report.mbarAudit.deltaFErr >= 0.14) {
    failures.push(`MBAR double-well DeltaF_LR error exceeded 0.14 nats: ${report.mbarAudit.deltaFErr}`);
  }
  if (report.mbarAudit.deltaEntropyBits === null || report.mbarAudit.deltaEntropyBits >= -0.5) {
    failures.push(`MBAR PMF eval did not contract entropy: ΔH=${report.mbarAudit.deltaEntropyBits}`);
  }
  if (!report.mbarAudit.flareQuarantined) failures.push("MBAR flare veto failed to quarantine zero-overlap gap!");
  if (report.mbarAudit.syncStallMs !== 0) {
    failures.push(`MBAR syncStallMs non-zero: ${report.mbarAudit.syncStallMs}`);
  }
  if (!report.labCard94ExactStatus.includes("MBAR PROOF:")) {
    failures.push(`Card 94 MBAR Proof click failed: "${report.labCard94ExactStatus}"`);
  }
  if (!report.labCard94BarrierStatus.includes("MBAR A/B:")) {
    failures.push(`Card 94 Barrier A/B click failed: "${report.labCard94BarrierStatus}"`);
  }
  if (!report.labCard94TIStatus.includes("TI PARITY:")) {
    failures.push(`Card 94 TI & Overlap click failed: "${report.labCard94TIStatus}"`);
  }
  if (!report.labCard94VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 94 Gap Veto click failed: "${report.labCard94VetoStatus}"`);
  }
  if (!report.labCard94SpeedStatus.includes("MBAR SPEED:")) {
    failures.push(`Card 94 MBAR Speed click failed: "${report.labCard94SpeedStatus}"`);
  }
  if (report.semanticPhase729Audit.maxBalancedCoherenceRepeatsPerReply > 1) {
    failures.push(`Archetype 3 repeated 'thereby establishing balanced coherence' ${report.semanticPhase729Audit.maxBalancedCoherenceRepeatsPerReply}x in a single reply`);
  }
  if (report.semanticPhase729Audit.clonedKnowledgeSchemaGoalsCount > 1) {
    failures.push(`WorkingMemory/GoalManager cloned 'Integrate the knowledge schemas regarding ...' ${report.semanticPhase729Audit.clonedKnowledgeSchemaGoalsCount}x`);
  }
  if (!report.metadAudit.metadMounted) failures.push("window.Octopus.metad is not mounted!");
  if (report.metadAudit.profileRMSE === null || report.metadAudit.profileRMSE >= 0.18) {
    failures.push(`WT-MetaD FES profile RMSE exceeded 0.18: ${report.metadAudit.profileRMSE}`);
  }
  if (report.metadAudit.deltaFErr === null || report.metadAudit.deltaFErr >= 0.08) {
    failures.push(`WT-MetaD DeltaF_LR error exceeded 0.08 nats: ${report.metadAudit.deltaFErr}`);
  }
  if ((report.metadAudit.wlFlatness || 0) < 0.68) {
    failures.push(`WT-MetaD Wang-Landau flatness below 0.68: ${report.metadAudit.wlFlatness}`);
  }
  if (report.metadAudit.deltaEntropyBits === null || report.metadAudit.deltaEntropyBits >= -0.5) {
    failures.push(`WT-MetaD FES eval did not contract entropy: ΔH=${report.metadAudit.deltaEntropyBits}`);
  }
  if (!report.metadAudit.flareQuarantined) failures.push("WT-MetaD flare veto failed to quarantine runaway hill/gamma<=1!");
  if (report.metadAudit.syncStallMs !== 0) {
    failures.push(`WT-MetaD syncStallMs non-zero: ${report.metadAudit.syncStallMs}`);
  }
  if (!report.labCard95ExactStatus.includes("METAD PROOF:")) {
    failures.push(`Card 95 FES Proof click failed: "${report.labCard95ExactStatus}"`);
  }
  if (!report.labCard95BarrierStatus.includes("METAD A/B:")) {
    failures.push(`Card 95 Barrier A/B click failed: "${report.labCard95BarrierStatus}"`);
  }
  if (!report.labCard95FlatnessStatus.includes("WL FLATNESS:")) {
    failures.push(`Card 95 WL Flatness click failed: "${report.labCard95FlatnessStatus}"`);
  }
  if (!report.labCard95VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 95 Hill Veto click failed: "${report.labCard95VetoStatus}"`);
  }
  if (!report.labCard95SpeedStatus.includes("METAD SPEED:")) {
    failures.push(`Card 95 MetaD Speed click failed: "${report.labCard95SpeedStatus}"`);
  }
  if (report.semanticPhase730Audit.maxBroaderCogArchRepeatsPerReply > 1) {
    failures.push(`Paragraph synthesis repeated 'the broader cognitive architecture' ${report.semanticPhase730Audit.maxBroaderCogArchRepeatsPerReply}x in a single reply`);
  }
  if (report.semanticPhase730Audit.scaffoldNoveltyGoalsCount > 0) {
    failures.push(`WorkingMemory/GoalManager spawned recursive scaffold-noun novelty goals ${report.semanticPhase730Audit.scaffoldNoveltyGoalsCount}x`);
  }
  if (!report.opesAudit.opesMounted) failures.push("window.Octopus.opes is not mounted!");
  if (report.opesAudit.profileRMSE_OPES === null || report.opesAudit.profileRMSE_OPES >= 0.18) {
    failures.push(`OPES KDE FES profile RMSE exceeded 0.18: ${report.opesAudit.profileRMSE_OPES}`);
  }
  if (report.opesAudit.profileRMSE_ABF === null || report.opesAudit.profileRMSE_ABF >= 0.02) {
    failures.push(`ABF mean-force profile RMSE exceeded 0.02: ${report.opesAudit.profileRMSE_ABF}`);
  }
  if (report.opesAudit.deltaFErr_OPES === null || report.opesAudit.deltaFErr_OPES >= 0.06) {
    failures.push(`OPES DeltaF_LR error exceeded 0.06 nats: ${report.opesAudit.deltaFErr_OPES}`);
  }
  if (report.opesAudit.deltaFErr_ABF === null || report.opesAudit.deltaFErr_ABF >= 0.02) {
    failures.push(`ABF DeltaF_LR error exceeded 0.02 nats: ${report.opesAudit.deltaFErr_ABF}`);
  }
  if ((report.opesAudit.compressionRatio || 0) < 0.95) {
    failures.push(`OPES kernel compression ratio below 0.95: ${report.opesAudit.compressionRatio}`);
  }
  if (report.opesAudit.deltaEntropyBits === null || report.opesAudit.deltaEntropyBits >= -0.5) {
    failures.push(`OPES+ABF FES eval did not contract entropy: ΔH=${report.opesAudit.deltaEntropyBits}`);
  }
  if (!report.opesAudit.flareQuarantined) failures.push("OPES flare veto failed to quarantine barrierCapDE<=0/gamma<=1!");
  if (report.opesAudit.syncStallMs !== 0) {
    failures.push(`OPES syncStallMs non-zero: ${report.opesAudit.syncStallMs}`);
  }
  if (!report.labCard96ExactStatus.includes("OPES PROOF:")) {
    failures.push(`Card 96 OPES+ABF Proof click failed: "${report.labCard96ExactStatus}"`);
  }
  if (!report.labCard96BarrierStatus.includes("OPES A/B:")) {
    failures.push(`Card 96 Barrier A/B click failed: "${report.labCard96BarrierStatus}"`);
  }
  if (!report.labCard96CompStatus.includes("OPES COMP:")) {
    failures.push(`Card 96 Compress & Force click failed: "${report.labCard96CompStatus}"`);
  }
  if (!report.labCard96VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 96 Cap & Force Veto click failed: "${report.labCard96VetoStatus}"`);
  }
  if (!report.labCard96SpeedStatus.includes("OPES SPEED:")) {
    failures.push(`Card 96 OPES Speed click failed: "${report.labCard96SpeedStatus}"`);
  }
  if (report.semanticPhase731Audit.scaffoldVerbNoveltyGoalsCount > 0) {
    failures.push(`WorkingMemory/GoalManager spawned bare-verb novelty goals ${report.semanticPhase731Audit.scaffoldVerbNoveltyGoalsCount}x`);
  }
  if (report.semanticPhase731Audit.bracketedTokenListRepliesCount > 0) {
    failures.push(`Dialogue replies leaked raw bracketed token lists ${report.semanticPhase731Audit.bracketedTokenListRepliesCount}x`);
  }
  if (!report.mfepAudit.mfepMounted) failures.push("window.Octopus.mfep is not mounted!");
  if (report.mfepAudit.maxPerpGrad === null || report.mfepAudit.maxPerpGrad >= 0.08) {
    failures.push(`MFEP max perpendicular gradient exceeded 0.08: ${report.mfepAudit.maxPerpGrad}`);
  }
  if (report.mfepAudit.barrierErr === null || report.mfepAudit.barrierErr >= 0.03) {
    failures.push(`MFEP saddle barrier error exceeded 0.03 kT: ${report.mfepAudit.barrierErr}`);
  }
  if (report.mfepAudit.qErr === null || report.mfepAudit.qErr >= 0.06) {
    failures.push(`MFEP TS committor |q(TS)-0.5| exceeded 0.06: ${report.mfepAudit.qErr}`);
  }
  if (report.mfepAudit.arcUniformityCV === null || report.mfepAudit.arcUniformityCV >= 0.01) {
    failures.push(`MFEP arc uniformity CV exceeded 0.01: ${report.mfepAudit.arcUniformityCV}`);
  }
  if (report.mfepAudit.deltaEntropyBits === null || report.mfepAudit.deltaEntropyBits >= -0.5) {
    failures.push(`MFEP reactive committor did not contract entropy: ΔH=${report.mfepAudit.deltaEntropyBits}`);
  }
  if (!report.mfepAudit.flareQuarantined) failures.push("MFEP flare veto failed to quarantine collapsed endpoints!");
  if (report.mfepAudit.syncStallMs !== 0) {
    failures.push(`MFEP syncStallMs non-zero: ${report.mfepAudit.syncStallMs}`);
  }
  if (!report.labCard97ExactStatus.includes("MFEP PROOF:")) {
    failures.push(`Card 97 MFEP Proof click failed: "${report.labCard97ExactStatus}"`);
  }
  if (!report.labCard97BarrierStatus.includes("STRING A/B:")) {
    failures.push(`Card 97 Barrier A/B click failed: "${report.labCard97BarrierStatus}"`);
  }
  if (!report.labCard97CommittorStatus.includes("COMMITTOR q=0.5:")) {
    failures.push(`Card 97 q=0.5 Shoot click failed: "${report.labCard97CommittorStatus}"`);
  }
  if (!report.labCard97VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 97 String Veto click failed: "${report.labCard97VetoStatus}"`);
  }
  if (!report.labCard97SpeedStatus.includes("STRING SPEED:")) {
    failures.push(`Card 97 String Speed click failed: "${report.labCard97SpeedStatus}"`);
  }
  if (report.semanticPhase732Audit.numeralWordGoalsCount > 0) {
    failures.push(`WorkingMemory/GoalManager spawned numeral-word goals (e.g. regarding zero) ${report.semanticPhase732Audit.numeralWordGoalsCount}x`);
  }
  if (report.semanticPhase732Audit.bareVerbConflictRepliesCount > 0) {
    failures.push(`Contradiction regime-split reply leaked bare generic verb (e.g. 'increase') ${report.semanticPhase732Audit.bareVerbConflictRepliesCount}x`);
  }
  if (!report.tpsAudit.tpsMounted) failures.push("window.Octopus.tps is not mounted!");
  if ((report.tpsAudit.tpsAcceptRate || 0) <= 0.28) {
    failures.push(`TPS aimless-shooting acceptance rate <= 28%: ${report.tpsAudit.tpsAcceptRate}`);
  }
  if (report.tpsAudit.midpointMean === null || Math.abs(report.tpsAudit.midpointMean) >= 0.08) {
    failures.push(`TPS reactive midpoint |mean| >= 0.08: ${report.tpsAudit.midpointMean}`);
  }
  if (report.tpsAudit.dirABFrac === null || Math.abs(report.tpsAudit.dirABFrac - 0.5) >= 0.09) {
    failures.push(`TPS directional A->B balance deviated from 0.5: ${report.tpsAudit.dirABFrac}`);
  }
  if ((report.tpsAudit.kappaInit || 0) <= 0.85) {
    failures.push(`Bennett-Chandler kappa(0+) <= 0.85: ${report.tpsAudit.kappaInit}`);
  }
  if (report.tpsAudit.kappaPlat === null || report.tpsAudit.kappaPlat < 0.20 || report.tpsAudit.kappaPlat > 0.70) {
    failures.push(`Bennett-Chandler kappa_plat outside [0.20, 0.70]: ${report.tpsAudit.kappaPlat}`);
  }
  if (report.tpsAudit.bcRelRMSE === null || report.tpsAudit.bcRelRMSE >= 0.14) {
    failures.push(`TPS Bennett-Chandler 3-seed RelRMSE exceeded 14%: ${report.tpsAudit.bcRelRMSE}`);
  }
  if ((report.tpsAudit.tpsYieldGain || 0) < 2.0) {
    failures.push(`Aimless TPS yield gain vs broad shooting below 2.0x: ${report.tpsAudit.tpsYieldGain}`);
  }
  if (report.tpsAudit.deltaEntropyBits === null || report.tpsAudit.deltaEntropyBits >= -0.5) {
    failures.push(`TPS path ensemble did not contract entropy: ΔH=${report.tpsAudit.deltaEntropyBits}`);
  }
  if (!report.tpsAudit.flareQuarantined) failures.push("TPS flare veto failed to quarantine collapsed basins / non-finite forces!");
  if (report.tpsAudit.syncStallMs !== 0) {
    failures.push(`TPS syncStallMs non-zero: ${report.tpsAudit.syncStallMs}`);
  }
  if (!report.labCard98ExactStatus.includes("TPS PROOF:")) {
    failures.push(`Card 98 TPS Proof click failed: "${report.labCard98ExactStatus}"`);
  }
  if (!report.labCard98RateStatus.includes("FLUX A/B:")) {
    failures.push(`Card 98 Flux Rate A/B click failed: "${report.labCard98RateStatus}"`);
  }
  if (!report.labCard98KappaStatus.includes("KAPPA PLATEAU:")) {
    failures.push(`Card 98 Plateau kappa(t) click failed: "${report.labCard98KappaStatus}"`);
  }
  if (!report.labCard98VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 98 TPS Veto click failed: "${report.labCard98VetoStatus}"`);
  }
  if (!report.labCard98SpeedStatus.includes("TPS SPEED:")) {
    failures.push(`Card 98 TPS Speed click failed: "${report.labCard98SpeedStatus}"`);
  }
  if (report.semanticPhase733Audit.bareChangeVerbGoalsCount > 0) {
    failures.push(`Feed spawned bare change-verb curiosity goal/novelty (e.g. 'regarding rise') ${report.semanticPhase733Audit.bareChangeVerbGoalsCount}x`);
  }
  if (report.semanticPhase733Audit.danglingModifierGoalsCount > 0) {
    failures.push(`Feed spawned dangling generic modifier goal/novelty (e.g. 'regarding core' or '[inferential]') ${report.semanticPhase733Audit.danglingModifierGoalsCount}x`);
  }
  if (report.semanticPhase733Audit.truthEchoRepliesCount > 0) {
    failures.push(`Dialogue reconciliation reply echoed 'truth without erasing truth' ${report.semanticPhase733Audit.truthEchoRepliesCount}x`);
  }
  if (!report.ffsAudit.ffsMounted) failures.push("window.Octopus.ffs is not mounted!");
  if ((report.ffsAudit.phiA || 0) <= 2.0) {
    failures.push(`FFS initial flux Phi_A unexpectedly low: ${report.ffsAudit.phiA}`);
  }
  if ((report.ffsAudit.curlBoost || 0) < 2.0) {
    failures.push(`FFS non-equilibrium curl boost below 2.0x: ${report.ffsAudit.curlBoost}`);
  }
  if ((report.ffsAudit.saddleYMean || 0) <= 0.15) {
    failures.push(`FFS saddle transverse bias <y_TS> <= 0.15: ${report.ffsAudit.saddleYMean}`);
  }
  if (report.ffsAudit.ffsRelRMSE === null || report.ffsAudit.ffsRelRMSE >= 0.14) {
    failures.push(`FFS equal-compute RelRMSE exceeded 14%: ${report.ffsAudit.ffsRelRMSE}`);
  }
  if ((report.ffsAudit.varianceReduction || 0) < 2.5) {
    failures.push(`FFS equal-compute variance reduction below 2.5x: ${report.ffsAudit.varianceReduction}`);
  }
  if (report.ffsAudit.deltaEntropyBits === null || report.ffsAudit.deltaEntropyBits >= -0.8) {
    failures.push(`FFS reactive bank did not contract entropy: ΔH=${report.ffsAudit.deltaEntropyBits}`);
  }
  if (!report.ffsAudit.flareQuarantined) failures.push("FFS flare veto failed to quarantine non-monotonic interfaces / NaN curl forces!");
  if (report.ffsAudit.syncStallMs !== 0) {
    failures.push(`FFS syncStallMs non-zero: ${report.ffsAudit.syncStallMs}`);
  }
  if (!report.labCard99ExactStatus.includes("FFS PROOF:")) {
    failures.push(`Card 99 FFS Proof click failed: "${report.labCard99ExactStatus}"`);
  }
  if (!report.labCard99RateStatus.includes("NON-EQ A/B:")) {
    failures.push(`Card 99 Non-Eq Rate A/B click failed: "${report.labCard99RateStatus}"`);
  }
  if (!report.labCard99StagesStatus.includes("STAGE FUNNEL:")) {
    failures.push(`Card 99 Stage Survival click failed: "${report.labCard99StagesStatus}"`);
  }
  if (!report.labCard99VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 99 FFS Flare Veto click failed: "${report.labCard99VetoStatus}"`);
  }
  if (!report.labCard99SpeedStatus.includes("FFS SPEED:")) {
    failures.push(`Card 99 FFS Speed click failed: "${report.labCard99SpeedStatus}"`);
  }
  if (report.semanticPhase734Audit.swarmReconnectSpamCount > 0) {
    failures.push(`Terminal emitted spurious PeerJS boot probe reconnect warnings ${report.semanticPhase734Audit.swarmReconnectSpamCount}x`);
  }
  if (report.semanticPhase734Audit.stemEchoRepliesCount > 0) {
    failures.push(`Dialogue replies emitted stem-echo context phrase (e.g. channels within channel modeling) ${report.semanticPhase734Audit.stemEchoRepliesCount}x`);
  }
  if (report.semanticPhase734Audit.bareDecisionConflictRepliesCount > 0) {
    failures.push(`Dialogue regime-split reply leaked truncated bare 'and decision' noun ${report.semanticPhase734Audit.bareDecisionConflictRepliesCount}x`);
  }
  if (!report.milestoningAudit.milestoningMounted) failures.push("window.Octopus.milestoning is not mounted!");
  if (report.milestoningAudit.exact3Defect === null || report.milestoningAudit.exact3Defect >= 1e-12) {
    failures.push(`Milestoning exact 3-state MFPT defect exceeded 1e-12: ${report.milestoningAudit.exact3Defect}`);
  }
  if (report.milestoningAudit.exactFluxResidual === null || report.milestoningAudit.exactFluxResidual >= 1e-12) {
    failures.push(`Milestoning exact 3-state flux residual exceeded 1e-12: ${report.milestoningAudit.exactFluxResidual}`);
  }
  if (report.milestoningAudit.msTisParityPct === null || report.milestoningAudit.msTisParityPct >= 10.0) {
    failures.push(`Milestoning vs TIS rate parity exceeded 10%: ${report.milestoningAudit.msTisParityPct}%`);
  }
  if ((report.milestoningAudit.curlBoost || 0) < 2.0) {
    failures.push(`Milestoning non-equilibrium curl boost below 2.0x: ${report.milestoningAudit.curlBoost}`);
  }
  if (report.milestoningAudit.msRelRMSE === null || report.milestoningAudit.msRelRMSE >= 0.14) {
    failures.push(`Milestoning+TIS equal-compute RelRMSE exceeded 14%: ${report.milestoningAudit.msRelRMSE}`);
  }
  if ((report.milestoningAudit.varianceReduction || 0) < 2.5) {
    failures.push(`Milestoning+TIS equal-compute variance reduction below 2.5x: ${report.milestoningAudit.varianceReduction}`);
  }
  if (report.milestoningAudit.deltaEntropyBits === null || report.milestoningAudit.deltaEntropyBits >= -0.8) {
    failures.push(`Milestoning+TIS reactive ensemble did not contract entropy: ΔH=${report.milestoningAudit.deltaEntropyBits}`);
  }
  if (!report.milestoningAudit.flareQuarantined) failures.push("Milestoning flare veto failed to quarantine collapsed Voronoi anchors / non-stochastic rows!");
  if (report.milestoningAudit.syncStallMs !== 0) {
    failures.push(`Milestoning syncStallMs non-zero: ${report.milestoningAudit.syncStallMs}`);
  }
  if (!report.labCard100ExactStatus.includes("MILESTONING PROOF:")) {
    failures.push(`Card 100 Milestoning MFPT click failed: "${report.labCard100ExactStatus}"`);
  }
  if (!report.labCard100RateStatus.includes("TIS A/B:")) {
    failures.push(`Card 100 TIS Rate A/B click failed: "${report.labCard100RateStatus}"`);
  }
  if (!report.labCard100FluxStatus.includes("FLUX PROFILE:")) {
    failures.push(`Card 100 Kernel & Flux click failed: "${report.labCard100FluxStatus}"`);
  }
  if (!report.labCard100VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 100 Milestone Veto click failed: "${report.labCard100VetoStatus}"`);
  }
  if (!report.labCard100SpeedStatus.includes("MILESTONING SPEED:")) {
    failures.push(`Card 100 Milestone Speed click failed: "${report.labCard100SpeedStatus}"`);
  }
  if ((report.semanticPhase735Audit.harmonizeCompassionConf ?? 0) < 0.8) {
    failures.push(`Compassion Cortex falsely penalized "Harmonize": conf=${report.semanticPhase735Audit.harmonizeCompassionConf}`);
  }
  if (report.semanticPhase735Audit.falseHarmonizeHarmCount > 0) {
    failures.push(`Interplay emitted false harm objection on "harmonize" goal ${report.semanticPhase735Audit.falseHarmonizeHarmCount}x`);
  }
  if (report.semanticPhase735Audit.colloquialHoHumMatchCount > 0) {
    failures.push(`Memory Cortex matched colloquial slang concept (e.g. "ho-hum") ${report.semanticPhase735Audit.colloquialHoHumMatchCount}x`);
  }
  if (report.semanticPhase735Audit.duplicateConceptEchoCount > 0) {
    failures.push(`Dialogue fallback repeated same neighbor term across alignment & context ${report.semanticPhase735Audit.duplicateConceptEchoCount}x`);
  }
  if (!report.weAudit.weMounted) failures.push("window.Octopus.we is not mounted!");
  if (report.weAudit.exact2WeightDefect === null || report.weAudit.exact2WeightDefect >= 1e-13) {
    failures.push(`WE exact 2-state weight defect exceeded 1e-13: ${report.weAudit.exact2WeightDefect}`);
  }
  if (report.weAudit.exact2RelErr === null || report.weAudit.exact2RelErr >= 0.04) {
    failures.push(`WE exact 2-state rate error exceeded 4%: ${report.weAudit.exact2RelErr}`);
  }
  if (report.weAudit.maxWeightDefect === null || report.weAudit.maxWeightDefect >= 1e-13) {
    failures.push(`WE 2D weight conservation defect exceeded 1e-13: ${report.weAudit.maxWeightDefect}`);
  }
  if (report.weAudit.weRateErrPct === null || report.weAudit.weRateErrPct >= 11.0) {
    failures.push(`WE 2D steady-state rate error exceeded 11%: ${report.weAudit.weRateErrPct}%`);
  }
  if ((report.weAudit.curlBoost || 0) < 2.0) {
    failures.push(`WE non-equilibrium curl boost below 2.0x: ${report.weAudit.curlBoost}`);
  }
  if (report.weAudit.weRelRMSE === null || report.weAudit.weRelRMSE >= 0.14) {
    failures.push(`WE equal-compute RelRMSE exceeded 14%: ${report.weAudit.weRelRMSE}`);
  }
  if ((report.weAudit.varianceReduction || 0) < 2.5) {
    failures.push(`WE equal-compute variance reduction below 2.5x: ${report.weAudit.varianceReduction}`);
  }
  if (report.weAudit.deltaEntropyBits === null || report.weAudit.deltaEntropyBits >= -0.8) {
    failures.push(`WE ensemble did not contract entropy: ΔH=${report.weAudit.deltaEntropyBits}`);
  }
  if (!report.weAudit.flareQuarantined) failures.push("WE flare veto failed to quarantine negative/non-conserved weights or collapsed bins!");
  if (report.weAudit.syncStallMs !== 0) {
    failures.push(`WE syncStallMs non-zero: ${report.weAudit.syncStallMs}`);
  }
  if (report.weAudit.postDestroySlabSum !== 0) {
    failures.push(`WE destroy() did not zero-fill all slabs cleanly: sum=${report.weAudit.postDestroySlabSum}`);
  }
  if (!report.labCard101ExactStatus.includes("WE PROOF:")) {
    failures.push(`Card 101 WE Proof click failed: "${report.labCard101ExactStatus}"`);
  }
  if (!report.labCard101RateStatus.includes("WE A/B:")) {
    failures.push(`Card 101 WE Rate A/B click failed: "${report.labCard101RateStatus}"`);
  }
  if (!report.labCard101WeightsStatus.includes("BIN WEIGHTS:")) {
    failures.push(`Card 101 Bin Weights click failed: "${report.labCard101WeightsStatus}"`);
  }
  if (!report.labCard101VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 101 Weight Veto click failed: "${report.labCard101VetoStatus}"`);
  }
  if (!report.labCard101SpeedStatus.includes("WE SPEED:")) {
    failures.push(`Card 101 Step Speed click failed: "${report.labCard101SpeedStatus}"`);
  }
  if (report.semanticPhase736Audit.dstInterrogativeLeakCount > 0) {
    failures.push(`DST emitted interrogative leak in [topic]/[target] slot ${report.semanticPhase736Audit.dstInterrogativeLeakCount}x`);
  }
  if (report.semanticPhase736Audit.whatIsRelationLeakCount > 0) {
    failures.push(`Dialogue reply leaked 'in relation to What is ...' ${report.semanticPhase736Audit.whatIsRelationLeakCount}x`);
  }
  if (report.semanticPhase736Audit.bareModifierNounLeakCount > 0) {
    failures.push(`Dialogue reply promoted bare adjective/participle to noun slot ${report.semanticPhase736Audit.bareModifierNounLeakCount}x`);
  }
  if (!report.restartAudit.restartMounted) failures.push("window.Octopus.restart is not mounted!");
  if (report.restartAudit.markovRelErrRate === null || report.restartAudit.markovRelErrRate >= 0.025) {
    failures.push(`RESTART exact Markov rate error exceeded 2.5%: ${report.restartAudit.markovRelErrRate}`);
  }
  if (report.restartAudit.markovRelErrPi2 === null || report.restartAudit.markovRelErrPi2 >= 0.025) {
    failures.push(`RESTART exact Markov pi2 error exceeded 2.5%: ${report.restartAudit.markovRelErrPi2}`);
  }
  if (report.restartAudit.markovNormDefect === null || report.restartAudit.markovNormDefect >= 0.025) {
    failures.push(`RESTART exact Markov norm defect exceeded 2.5%: ${report.restartAudit.markovNormDefect}`);
  }
  if (report.restartAudit.rateErrPct === null || report.restartAudit.rateErrPct >= 10.0) {
    failures.push(`RESTART 2D steady-state rate error exceeded 10%: ${report.restartAudit.rateErrPct}%`);
  }
  if ((report.restartAudit.curlBoost || 0) < 2.0) {
    failures.push(`RESTART non-equilibrium curl boost below 2.0x: ${report.restartAudit.curlBoost}`);
  }
  if (!report.restartAudit.tailsMonotonic) {
    failures.push("RESTART nested threshold tail probabilities were not monotonic!");
  }
  if (report.restartAudit.restartRelRMSE === null || report.restartAudit.restartRelRMSE >= 0.14) {
    failures.push(`RESTART equal-compute RelRMSE exceeded 14%: ${report.restartAudit.restartRelRMSE}`);
  }
  if ((report.restartAudit.varianceReduction || 0) < 2.5) {
    failures.push(`RESTART equal-compute variance reduction below 2.5x: ${report.restartAudit.varianceReduction}`);
  }
  if (report.restartAudit.deltaEntropyBits === null || report.restartAudit.deltaEntropyBits >= -0.8) {
    failures.push(`RESTART ensemble did not contract entropy: ΔH=${report.restartAudit.deltaEntropyBits}`);
  }
  if (!report.restartAudit.flareQuarantined) {
    failures.push("RESTART flare veto failed to quarantine invalid thresholds, splits, or NaN curl drift!");
  }
  if (report.restartAudit.syncStallMs !== 0) {
    failures.push(`RESTART syncStallMs non-zero: ${report.restartAudit.syncStallMs}`);
  }
  if (report.restartAudit.postDestroySlabSum !== 0) {
    failures.push(`RESTART destroy() did not zero-fill all slabs cleanly: sum=${report.restartAudit.postDestroySlabSum}`);
  }
  if (!report.labCard102ExactStatus.includes("RESTART PROOF:")) {
    failures.push(`Card 102 RESTART Proof click failed: "${report.labCard102ExactStatus}"`);
  }
  if (!report.labCard102RateStatus.includes("RESTART A/B:")) {
    failures.push(`Card 102 Rate A/B click failed: "${report.labCard102RateStatus}"`);
  }
  if (!report.labCard102TailsStatus.includes("TAILS:")) {
    failures.push(`Card 102 Threshold Tail click failed: "${report.labCard102TailsStatus}"`);
  }
  if (!report.labCard102VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 102 Split Veto click failed: "${report.labCard102VetoStatus}"`);
  }
  if (!report.labCard102SpeedStatus.includes("RESTART SPEED:")) {
    failures.push(`Card 102 Step Speed click failed: "${report.labCard102SpeedStatus}"`);
  }
  if (report.semanticPhase737Audit.whVerbFocalLeakCount > 0) {
    failures.push(`Dialogue reply promoted finite wh-occurrence verb to focal noun ${report.semanticPhase737Audit.whVerbFocalLeakCount}x`);
  }
  if (report.semanticPhase737Audit.numeralNeighborLeakCount > 0) {
    failures.push(`Dialogue reply fetched cardinal numeral word as associative neighbor ${report.semanticPhase737Audit.numeralNeighborLeakCount}x`);
  }
  if (report.semanticPhase737Audit.scalarAdjectiveGoalCount > 0) {
    failures.push(`Feed promoted bare scalar adjective into curiosity goal/novelty ${report.semanticPhase737Audit.scalarAdjectiveGoalCount}x`);
  }
  if (!report.amsAudit.amsMounted) failures.push("window.Octopus.ams is not mounted!");
  if (report.amsAudit.markovRelErr === null || report.amsAudit.markovRelErr >= 0.03) {
    failures.push(`AMS exact Markov probability error exceeded 3%: ${report.amsAudit.markovRelErr}`);
  }
  if (report.amsAudit.rateErrPct === null || report.amsAudit.rateErrPct >= 10.0) {
    failures.push(`AMS 2D steady-state rate error exceeded 10%: ${report.amsAudit.rateErrPct}%`);
  }
  if ((report.amsAudit.curlBoost || 0) < 2.0) {
    failures.push(`AMS non-equilibrium curl boost below 2.0x: ${report.amsAudit.curlBoost}`);
  }
  if (!report.amsAudit.ladderMonotonic) {
    failures.push("AMS adaptive quantile ladder levels were not monotonic!");
  }
  if (report.amsAudit.amsRelRMSE === null || report.amsAudit.amsRelRMSE >= 0.14) {
    failures.push(`AMS equal-compute RelRMSE exceeded 14%: ${report.amsAudit.amsRelRMSE}`);
  }
  if ((report.amsAudit.varianceReduction || 0) < 2.5) {
    failures.push(`AMS equal-compute variance reduction below 2.5x: ${report.amsAudit.varianceReduction}`);
  }
  if (report.amsAudit.deltaEntropyBits === null || report.amsAudit.deltaEntropyBits >= -0.8) {
    failures.push(`AMS ensemble did not contract entropy: ΔH=${report.amsAudit.deltaEntropyBits}`);
  }
  if (!report.amsAudit.flareQuarantined) {
    failures.push("AMS flare veto failed to quarantine invalid kDrop, N<8, collapsed bounds, or NaN curl drift!");
  }
  if (report.amsAudit.syncStallMs !== 0) {
    failures.push(`AMS syncStallMs non-zero: ${report.amsAudit.syncStallMs}`);
  }
  if (report.amsAudit.postDestroySlabSum !== 0) {
    failures.push(`AMS destroy() did not zero-fill all slabs cleanly: sum=${report.amsAudit.postDestroySlabSum}`);
  }
  if (!report.labCard103ExactStatus.includes("AMS PROOF:")) {
    failures.push(`Card 103 AMS Proof click failed: "${report.labCard103ExactStatus}"`);
  }
  if (!report.labCard103RateStatus.includes("AMS A/B:")) {
    failures.push(`Card 103 Rate A/B click failed: "${report.labCard103RateStatus}"`);
  }
  if (!report.labCard103LadderStatus.includes("AMS LADDER:")) {
    failures.push(`Card 103 Level Ladder click failed: "${report.labCard103LadderStatus}"`);
  }
  if (!report.labCard103VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 103 Quantile Veto click failed: "${report.labCard103VetoStatus}"`);
  }
  if (!report.labCard103SpeedStatus.includes("AMS SPEED:")) {
    failures.push(`Card 103 Step Speed click failed: "${report.labCard103SpeedStatus}"`);
  }
  if (report.semanticPhase738Audit.immoralTrajectoriesLeakCount > 0) {
    failures.push(`Off-domain moral/pejorative synonym-cluster leak detected ${report.semanticPhase738Audit.immoralTrajectoriesLeakCount}x`);
  }
  if (report.semanticPhase738Audit.archaicVerbGoalCount > 0) {
    failures.push(`Archaic verb target or -ble mis-tagging detected ${report.semanticPhase738Audit.archaicVerbGoalCount}x`);
  }
  if (report.semanticPhase738Audit.stemDoubletClauseCount > 0) {
    failures.push(`Morphological stem-doublet clause detected ${report.semanticPhase738Audit.stemDoubletClauseCount}x`);
  }
  if (report.semanticPhase738Audit.bareQuantumObjectCount > 0) {
    failures.push(`Ungrounded bare modifier 'quantum' object detected ${report.semanticPhase738Audit.bareQuantumObjectCount}x`);
  }
  if (!report.msmAudit.msmMounted) failures.push("window.Octopus.msm is not mounted!");
  if (report.msmAudit.closedFormPiDefect === null || report.msmAudit.closedFormPiDefect >= 1e-12) {
    failures.push(`MSM closed-form stationary defect exceeded 1e-12: ${report.msmAudit.closedFormPiDefect}`);
  }
  if (report.msmAudit.closedFormSimplexDefect === null || report.msmAudit.closedFormSimplexDefect >= 1e-12) {
    failures.push(`MSM closed-form PCCA+ simplex defect exceeded 1e-12: ${report.msmAudit.closedFormSimplexDefect}`);
  }
  if (report.msmAudit.closedFormMfptResidual === null || report.msmAudit.closedFormMfptResidual >= 1e-12) {
    failures.push(`MSM closed-form MFPT residual exceeded 1e-12: ${report.msmAudit.closedFormMfptResidual}`);
  }
  if (!report.msmAudit.closedFormClusterClean) {
    failures.push("MSM closed-form PCCA+ failed clean cluster separation!");
  }
  if (report.msmAudit.rateErrPct === null || report.msmAudit.rateErrPct >= 10.0) {
    failures.push(`MSM continuous 2D rate error exceeded 10%: ${report.msmAudit.rateErrPct}%`);
  }
  if ((report.msmAudit.curlBoost || 0) < 2.5) {
    failures.push(`MSM non-equilibrium curl boost below 2.5x: ${report.msmAudit.curlBoost}`);
  }
  if (report.msmAudit.simplexDefect === null || report.msmAudit.simplexDefect >= 1e-12) {
    failures.push(`MSM continuous PCCA+ simplex defect exceeded 1e-12: ${report.msmAudit.simplexDefect}`);
  }
  if (report.msmAudit.msmRelRMSE === null || report.msmAudit.msmRelRMSE >= 0.14) {
    failures.push(`MSM equal-compute RelRMSE exceeded 14%: ${report.msmAudit.msmRelRMSE}`);
  }
  if ((report.msmAudit.varianceReduction || 0) < 2.5) {
    failures.push(`MSM equal-compute variance reduction below 2.5x: ${report.msmAudit.varianceReduction}`);
  }
  if (report.msmAudit.deltaEntropyBits === null || report.msmAudit.deltaEntropyBits >= -0.8) {
    failures.push(`MSM coarse-graining did not contract entropy: ΔH=${report.msmAudit.deltaEntropyBits}`);
  }
  if (!report.msmAudit.flareQuarantined) {
    failures.push("MSM flare veto failed to quarantine absorbing sinks, non-stochastic rows, or NaN entries!");
  }
  if (report.msmAudit.syncStallMs !== 0) {
    failures.push(`MSM syncStallMs non-zero: ${report.msmAudit.syncStallMs}`);
  }
  if (report.msmAudit.postDestroySlabSum !== 0) {
    failures.push(`MSM destroy() did not zero-fill all slabs cleanly: sum=${report.msmAudit.postDestroySlabSum}`);
  }
  if (!report.labCard104ExactStatus.includes("MSM PROOF:")) {
    failures.push(`Card 104 MSM Proof click failed: "${report.labCard104ExactStatus}"`);
  }
  if (!report.labCard104LagStatus.includes("MSM A/B:")) {
    failures.push(`Card 104 Lag A/B click failed: "${report.labCard104LagStatus}"`);
  }
  if (!report.labCard104PCCAStatus.includes("PCCA+ MACRO:")) {
    failures.push(`Card 104 PCCA+ Macrostates click failed: "${report.labCard104PCCAStatus}"`);
  }
  if (!report.labCard104VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 104 Ergodic Veto click failed: "${report.labCard104VetoStatus}"`);
  }
  if (!report.labCard104SpeedStatus.includes("MSM SPEED:")) {
    failures.push(`Card 104 Step Speed click failed: "${report.labCard104SpeedStatus}"`);
  }
  if (report.semanticPhase739Audit.syntheticHashProbeCount > 0) {
    failures.push(`Curriculum emitted synthetic alphanumeric hash probe target ${report.semanticPhase739Audit.syntheticHashProbeCount}x`);
  }
  if (report.semanticPhase739Audit.truncatedInterrogativeFrontierCount > 0) {
    failures.push(`Frontier/thought chain leaked truncated interrogative slice or trailing bare verb ${report.semanticPhase739Audit.truncatedInterrogativeFrontierCount}x`);
  }
  if (report.semanticPhase739Audit.strippedDecimalQACount > 0) {
    failures.push(`CompositionalQA stripped percentage decimal point (e.g. 871%) ${report.semanticPhase739Audit.strippedDecimalQACount}x`);
  }
  if (report.semanticPhase739Audit.clippedOfAdjectiveCount > 0) {
    failures.push(`Dialectic/branch synthesis clipped on trailing preposition+adjective ("of epistemic") ${report.semanticPhase739Audit.clippedOfAdjectiveCount}x`);
  }
  if (report.semanticPhase739Audit.pluralAgreementMismatchCount > 0) {
    failures.push(`Live synthesis emitted plural subject + singular verb disagreement ${report.semanticPhase739Audit.pluralAgreementMismatchCount}x`);
  }
  if (!report.tptAudit.tptMounted) failures.push("window.Octopus.tpt is not mounted!");
  if (report.tptAudit.closedFormPiDefect === null || report.tptAudit.closedFormPiDefect >= 1e-12) {
    failures.push(`TPT closed-form stationary defect exceeded 1e-12: ${report.tptAudit.closedFormPiDefect}`);
  }
  if (report.tptAudit.closedFormMaxKirchhoffDiv === null || report.tptAudit.closedFormMaxKirchhoffDiv >= 1e-12) {
    failures.push(`TPT closed-form Kirchhoff divergence exceeded 1e-12: ${report.tptAudit.closedFormMaxKirchhoffDiv}`);
  }
  if (report.tptAudit.closedFormFluxConservDefect === null || report.tptAudit.closedFormFluxConservDefect >= 1e-12) {
    failures.push(`TPT closed-form flux conservation defect exceeded 1e-12: ${report.tptAudit.closedFormFluxConservDefect}`);
  }
  if ((report.tptAudit.closedFormReversibilityAsym || 0) <= 0.05) {
    failures.push(`TPT closed-form non-equilibrium reversibility asymmetry too small: ${report.tptAudit.closedFormReversibilityAsym}`);
  }
  if (report.tptAudit.closedFormKRelErrPct === null || report.tptAudit.closedFormKRelErrPct >= 5.0) {
    failures.push(`TPT closed-form rate vs MC error exceeded 5%: ${report.tptAudit.closedFormKRelErrPct}%`);
  }
  if (report.tptAudit.closedFormEddyNet13 === null || report.tptAudit.closedFormEddyGross13 === null || report.tptAudit.closedFormEddyNet13 >= report.tptAudit.closedFormEddyGross13 * 0.25) {
    failures.push(`TPT closed-form failed detour eddy cancellation: net=${report.tptAudit.closedFormEddyNet13} vs gross=${report.tptAudit.closedFormEddyGross13}`);
  }
  if (report.tptAudit.rateErrPct === null || report.tptAudit.rateErrPct >= 12.0) {
    failures.push(`TPT continuous 2D rate error exceeded 12%: ${report.tptAudit.rateErrPct}%`);
  }
  if ((report.tptAudit.curlBoost || 0) < 2.5) {
    failures.push(`TPT non-equilibrium curl boost below 2.5x: ${report.tptAudit.curlBoost}`);
  }
  if (report.tptAudit.maxKirchhoffDiv === null || report.tptAudit.maxKirchhoffDiv >= 1e-12) {
    failures.push(`TPT continuous Kirchhoff divergence exceeded 1e-12: ${report.tptAudit.maxKirchhoffDiv}`);
  }
  if ((report.tptAudit.yReactiveMean || 0) <= 0.10) {
    failures.push(`TPT upper reactive transition channel mean <y_reactive> <= 0.10: ${report.tptAudit.yReactiveMean}`);
  }
  if (report.tptAudit.tptRelRMSE === null || report.tptAudit.tptRelRMSE >= 0.14) {
    failures.push(`TPT equal-compute RelRMSE exceeded 14%: ${report.tptAudit.tptRelRMSE}`);
  }
  if ((report.tptAudit.varianceReduction || 0) < 2.2) {
    failures.push(`TPT equal-compute variance reduction below 2.2x: ${report.tptAudit.varianceReduction}`);
  }
  if (report.tptAudit.deltaEntropyBits === null || report.tptAudit.deltaEntropyBits >= -0.8) {
    failures.push(`TPT reactive pathway decomposition did not contract entropy: ΔH=${report.tptAudit.deltaEntropyBits}`);
  }
  if (!report.tptAudit.flareQuarantined) {
    failures.push("TPT flare veto failed to quarantine overlapping A∩B, empty masks, absorbing sinks, or NaN entries!");
  }
  if (report.tptAudit.syncStallMs !== 0) {
    failures.push(`TPT syncStallMs non-zero: ${report.tptAudit.syncStallMs}`);
  }
  if (report.tptAudit.postDestroySlabSum !== 0) {
    failures.push(`TPT destroy() did not zero-fill all slabs cleanly: sum=${report.tptAudit.postDestroySlabSum}`);
  }
  if (!report.labCard105ExactStatus.includes("TPT PROOF:")) {
    failures.push(`Card 105 TPT Proof click failed: "${report.labCard105ExactStatus}"`);
  }
  if (!report.labCard105ABStatus.includes("TPT A/B:")) {
    failures.push(`Card 105 Current A/B click failed: "${report.labCard105ABStatus}"`);
  }
  if (!report.labCard105PathsStatus.includes("BOTTLENECK:")) {
    failures.push(`Card 105 Bottleneck Paths click failed: "${report.labCard105PathsStatus}"`);
  }
  if (!report.labCard105VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 105 Kirchhoff Veto click failed: "${report.labCard105VetoStatus}"`);
  }
  if (!report.labCard105SpeedStatus.includes("TPT SPEED:")) {
    failures.push(`Card 105 Step Speed click failed: "${report.labCard105SpeedStatus}"`);
  }
  if (report.semanticPhase740Audit.diminutiveAdjectiveObjectCount > 0) {
    failures.push(`Live synthesis leaked off-domain diminutive/weakness adjective into object slot ${report.semanticPhase740Audit.diminutiveAdjectiveObjectCount}x`);
  }
  if (report.semanticPhase740Audit.lowercaseAcronymLeakCount > 0) {
    failures.push(`Live synthesis leaked bare unexpanded lowercase DRL acronym (e.g. 'irl') ${report.semanticPhase740Audit.lowercaseAcronymLeakCount}x`);
  }
  if (report.semanticPhase740Audit.mortalGoalLeakCount > 0) {
    failures.push(`Autonomous goal/synthesis promoted non-domain 'mortal'/'immortal' target ${report.semanticPhase740Audit.mortalGoalLeakCount}x`);
  }
  if (!report.gmamAudit.gmamMounted) failures.push("window.Octopus.gmam is not mounted!");
  if (report.gmamAudit.eqRelErrPct === null || report.gmamAudit.eqRelErrPct >= 0.35) {
    failures.push(`gMAM equilibrium exact action error exceeded 0.35%: ${report.gmamAudit.eqRelErrPct}%`);
  }
  if (report.gmamAudit.eqRevGap === null || report.gmamAudit.eqRevGap >= 1e-4) {
    failures.push(`gMAM equilibrium reversibility gap exceeded 1e-4: ${report.gmamAudit.eqRevGap}`);
  }
  if (report.gmamAudit.eqYPeakAbs === null || report.gmamAudit.eqYPeakAbs >= 1e-3) {
    failures.push(`gMAM equilibrium transverse y peak exceeded 1e-3: ${report.gmamAudit.eqYPeakAbs}`);
  }
  if (report.gmamAudit.sFwd === null || report.gmamAudit.exactEqAction === null || report.gmamAudit.sFwd >= report.gmamAudit.exactEqAction - 0.4) {
    failures.push(`gMAM driven forward action did not drop significantly below 2H: sFwd=${report.gmamAudit.sFwd}, eq=${report.gmamAudit.exactEqAction}`);
  }
  if (report.gmamAudit.sRev === null || report.gmamAudit.sFwd === null || report.gmamAudit.sRev <= report.gmamAudit.sFwd + 0.4) {
    failures.push(`gMAM reverse quasipotential asymmetry gap too small: sFwd=${report.gmamAudit.sFwd}, sRev=${report.gmamAudit.sRev}`);
  }
  if ((report.gmamAudit.yMeanFwd || 0) <= 0.14) {
    failures.push(`gMAM forward instanton mean <y_AB> <= 0.14: ${report.gmamAudit.yMeanFwd}`);
  }
  if (report.gmamAudit.yMeanRev === null || report.gmamAudit.yMeanRev >= -0.05) {
    failures.push(`gMAM reverse instanton mean <y_BA> >= -0.05: ${report.gmamAudit.yMeanRev}`);
  }
  if ((report.gmamAudit.lobeSplit || 0) <= 0.25) {
    failures.push(`gMAM forward/reverse lobe splitting <= 0.25: ${report.gmamAudit.lobeSplit}`);
  }
  if (report.gmamAudit.gmamSlopeErrPct === null || report.gmamAudit.gmamSlopeErrPct >= 14.0) {
    failures.push(`gMAM weak-noise Kramers slope error exceeded 14%: ${report.gmamAudit.gmamSlopeErrPct}%`);
  }
  if ((report.gmamAudit.slopeErrReduction || 0) < 2.2) {
    failures.push(`gMAM weak-noise slope error reduction vs naiveEq below 2.2x: ${report.gmamAudit.slopeErrReduction}x`);
  }
  if ((report.gmamAudit.empYSaddleMean || 0) <= 0.14) {
    failures.push(`Empirical weak-noise Langevin trajectories did not concentrate in +y curl lobe: ${report.gmamAudit.empYSaddleMean}`);
  }
  if (report.gmamAudit.deltaEntropyBits === null || report.gmamAudit.deltaEntropyBits >= -0.8) {
    failures.push(`gMAM instanton path focusing did not contract entropy: ΔH=${report.gmamAudit.deltaEntropyBits}`);
  }
  if (!report.gmamAudit.flareQuarantined) {
    failures.push("gMAM flare veto failed to quarantine collapsed endpoints, N<5, eps<=0, H<0, or NaN curl!");
  }
  if (report.gmamAudit.syncStallMs !== 0) {
    failures.push(`gMAM syncStallMs non-zero: ${report.gmamAudit.syncStallMs}`);
  }
  if (report.gmamAudit.postDestroySlabSum !== 0) {
    failures.push(`gMAM destroy() did not zero-fill all slabs cleanly: sum=${report.gmamAudit.postDestroySlabSum}`);
  }
  if (!report.labCard106ExactStatus.includes("gMAM PROOF:")) {
    failures.push(`Card 106 gMAM Proof click failed: "${report.labCard106ExactStatus}"`);
  }
  if (!report.labCard106ABStatus.includes("gMAM A/B:")) {
    failures.push(`Card 106 Weak-Noise A/B click failed: "${report.labCard106ABStatus}"`);
  }
  if (!report.labCard106AsymStatus.includes("INSTANTON:")) {
    failures.push(`Card 106 Instanton Asym click failed: "${report.labCard106AsymStatus}"`);
  }
  if (!report.labCard106VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 106 Action Veto click failed: "${report.labCard106VetoStatus}"`);
  }
  if (!report.labCard106SpeedStatus.includes("gMAM SPEED:")) {
    failures.push(`Card 106 Step Speed click failed: "${report.labCard106SpeedStatus}"`);
  }
  if (report.semanticPhase741Audit.bareDiscourseVerbGoalCount > 0) {
    failures.push(`Feed promoted bare discourse verb into curiosity goal/novelty ${report.semanticPhase741Audit.bareDiscourseVerbGoalCount}x`);
  }
  if (report.semanticPhase741Audit.offDomainSocialSynonymCount > 0) {
    failures.push(`Live feed/synthesis leaked off-domain social/organizational synonym token ('league'/'pace') ${report.semanticPhase741Audit.offDomainSocialSynonymCount}x`);
  }
  if (report.semanticPhase741Audit.bareVerbObjectLeakCount > 0) {
    failures.push(`Live synthesis leaked bare action verb ('substantiate'/'accelerate') into nominal object slot ${report.semanticPhase741Audit.bareVerbObjectLeakCount}x`);
  }
  if (report.semanticPhase741Audit.mechanismDoubletReplyCount > 0) {
    failures.push(`Dialogue synthesis emitted 'mechanism ... governing mechanism' closing echo ${report.semanticPhase741Audit.mechanismDoubletReplyCount}x`);
  }
  if (!report.sbAudit.sbMounted) failures.push("window.Octopus.sb is not mounted!");
  if (report.sbAudit.ouMarginalDefect === null || report.sbAudit.ouMarginalDefect >= 1e-8) {
    failures.push(`SB 1D OU marginal defect exceeded 1e-8: ${report.sbAudit.ouMarginalDefect}`);
  }
  if (report.sbAudit.ouKlRelErrPct === null || report.sbAudit.ouKlRelErrPct >= 0.75) {
    failures.push(`SB 1D OU exact KL relative error exceeded 0.75%: ${report.sbAudit.ouKlRelErrPct}%`);
  }
  if (report.sbAudit.ouCovRelErrPct === null || report.sbAudit.ouCovRelErrPct >= 0.75) {
    failures.push(`SB 1D OU exact covariance relative error exceeded 0.75%: ${report.sbAudit.ouCovRelErrPct}%`);
  }
  if ((report.sbAudit.klGap || 0) <= 0.30) {
    failures.push(`SB driven forward/reverse KL asymmetry gap <= 0.30: ${report.sbAudit.klGap}`);
  }
  if ((report.sbAudit.yMeanFwd || 0) <= 0.15) {
    failures.push(`SB driven forward midpoint mean <y_AB> <= 0.15: ${report.sbAudit.yMeanFwd}`);
  }
  if (report.sbAudit.yMeanRev === null || report.sbAudit.yMeanRev >= -0.05) {
    failures.push(`SB driven reverse midpoint mean <y_BA> >= -0.05: ${report.sbAudit.yMeanRev}`);
  }
  if ((report.sbAudit.lobeSplit || 0) <= 0.25) {
    failures.push(`SB forward/reverse lobe split <= 0.25: ${report.sbAudit.lobeSplit}`);
  }
  if (report.sbAudit.deltaEntropyBits === null || report.sbAudit.deltaEntropyBits >= -0.35) {
    failures.push(`SB bridge density focusing did not contract entropy: ΔH=${report.sbAudit.deltaEntropyBits}`);
  }
  if ((report.sbAudit.sbCapturePct || 0) < 80.0) {
    failures.push(`SB Doob-h controlled SDE capture below 80%: ${report.sbAudit.sbCapturePct}%`);
  }
  if ((report.sbAudit.workGain || 0) < 1.5) {
    failures.push(`SB optimal control work gain vs naive linear below 1.5x: ${report.sbAudit.workGain}x`);
  }
  if (!report.sbAudit.flareQuarantined) {
    failures.push("SB flare veto failed to quarantine N<6, eps<=0, T<=0, negative/NaN, or unnormalized marginals!");
  }
  if (report.sbAudit.syncStallMs !== 0) {
    failures.push(`SB syncStallMs non-zero: ${report.sbAudit.syncStallMs}`);
  }
  if (report.sbAudit.postDestroySlabSum !== 0) {
    failures.push(`SB destroy() did not zero-fill all slabs cleanly: sum=${report.sbAudit.postDestroySlabSum}`);
  }
  if (!report.labCard107ExactStatus.includes("SB PROOF:")) {
    failures.push(`Card 107 SB Exact click failed: "${report.labCard107ExactStatus}"`);
  }
  if (!report.labCard107ABStatus.includes("SB A/B:")) {
    failures.push(`Card 107 Doob A/B click failed: "${report.labCard107ABStatus}"`);
  }
  if (!report.labCard107BridgeStatus.includes("BRIDGE:")) {
    failures.push(`Card 107 Driven Bridge click failed: "${report.labCard107BridgeStatus}"`);
  }
  if (!report.labCard107VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 107 Margin Veto click failed: "${report.labCard107VetoStatus}"`);
  }
  if (!report.labCard107SpeedStatus.includes("SB SPEED:")) {
    failures.push(`Card 107 Step Speed click failed: "${report.labCard107SpeedStatus}"`);
  }
  if (report.semanticPhase742Audit.bareModifierObjectLeakCount > 0) {
    failures.push(`Live synthesis leaked ungrounded bare modifier ('human'/'gaussian'/etc.) into nominal object slot ${report.semanticPhase742Audit.bareModifierObjectLeakCount}x`);
  }
  if (report.semanticPhase742Audit.bareModifierGoalCount > 0) {
    failures.push(`Feed promoted bare modifier into curiosity goal/novelty ${report.semanticPhase742Audit.bareModifierGoalCount}x`);
  }
  if (!report.pfodeAudit.pfodeMounted) failures.push("window.Octopus.pfode is not mounted!");
  if (report.pfodeAudit.maxAbsLogLikErr === null || report.pfodeAudit.maxAbsLogLikErr >= 0.005) {
    failures.push(`PF-ODE exact log-likelihood error exceeded 0.005 nats: ${report.pfodeAudit.maxAbsLogLikErr}`);
  }
  if (report.pfodeAudit.maxDensityRelErrPct === null || report.pfodeAudit.maxDensityRelErrPct >= 0.5) {
    failures.push(`PF-ODE exact density relative error exceeded 0.5%: ${report.pfodeAudit.maxDensityRelErrPct}%`);
  }
  if (report.pfodeAudit.maxRoundTripDefect === null || report.pfodeAudit.maxRoundTripDefect >= 1e-4) {
    failures.push(`PF-ODE forward-backward round-trip defect exceeded 1e-4: ${report.pfodeAudit.maxRoundTripDefect}`);
  }
  if ((report.pfodeAudit.odeCapturePct || 0) < 93.0) {
    failures.push(`PF-ODE 16-NFE multimodal capture below 93%: ${report.pfodeAudit.odeCapturePct}%`);
  }
  if ((report.pfodeAudit.mmdGainVsSDE || 0) < 2.0) {
    failures.push(`PF-ODE MMD^2 gain vs equal-compute RevSDE below 2.0x: ${report.pfodeAudit.mmdGainVsSDE}x`);
  }
  if ((report.pfodeAudit.mmdGainVsTw || 0) < 100.0) {
    failures.push(`PF-ODE MMD^2 gain vs Tweedie-1 below 100.0x: ${report.pfodeAudit.mmdGainVsTw}x`);
  }
  if (report.pfodeAudit.weightL1Err === null || report.pfodeAudit.weightL1Err >= 0.12) {
    failures.push(`PF-ODE mixture weight L1 error exceeded 0.12: ${report.pfodeAudit.weightL1Err}`);
  }
  if (report.pfodeAudit.deltaEntropyBits === null || report.pfodeAudit.deltaEntropyBits >= -0.5) {
    failures.push(`PF-ODE flow concentration did not contract entropy: ΔH=${report.pfodeAudit.deltaEntropyBits}`);
  }
  if (!report.pfodeAudit.flareQuarantined) {
    failures.push("PF-ODE flare veto failed to quarantine invalid beta schedule, collapsed variance, or NaN particle states!");
  }
  if (report.pfodeAudit.syncStallMs !== 0) {
    failures.push(`PF-ODE syncStallMs non-zero: ${report.pfodeAudit.syncStallMs}`);
  }
  if (report.pfodeAudit.postDestroySlabSum !== 0) {
    failures.push(`PF-ODE destroy() did not zero-fill all slabs cleanly: sum=${report.pfodeAudit.postDestroySlabSum}`);
  }
  if (!report.labCard108ExactStatus.includes("PF-ODE PROOF:")) {
    failures.push(`Card 108 PF-ODE Exact click failed: "${report.labCard108ExactStatus}"`);
  }
  if (!report.labCard108ABStatus.includes("PF-ODE A/B:")) {
    failures.push(`Card 108 16-NFE A/B click failed: "${report.labCard108ABStatus}"`);
  }
  if (!report.labCard108LLStatus.includes("FLOW LL:")) {
    failures.push(`Card 108 Flow NLL click failed: "${report.labCard108LLStatus}"`);
  }
  if (!report.labCard108VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 108 Score Veto click failed: "${report.labCard108VetoStatus}"`);
  }
  if (!report.labCard108SpeedStatus.includes("PF-ODE SPEED:")) {
    failures.push(`Card 108 Score Speed click failed: "${report.labCard108SpeedStatus}"`);
  }
  if (report.semanticPhase743Audit.offDomainLexicalLeakCount > 0) {
    failures.push(`Off-domain architectural/domestic/anatomical noun leak detected ${report.semanticPhase743Audit.offDomainLexicalLeakCount}x`);
  }
  if (report.semanticPhase743Audit.bareGoalVerbLeakCount > 0) {
    failures.push(`Bare goal action verb or 'interconnected review' leak detected ${report.semanticPhase743Audit.bareGoalVerbLeakCount}x`);
  }
  if (report.semanticPhase743Audit.maxConsecutiveConnectiveRepeat > 1) {
    failures.push(`Consecutive dialogue replies repeated identical opening connective: ${JSON.stringify(report.semanticPhase743Audit.repeatedConnectiveLeadCounts)}`);
  }
  if (report.semanticPhase743Audit.maxConsecutiveSentenceConnWithinReply > 1) {
    failures.push(`Dialogue reply repeated identical sentence-initial connective consecutively within one reply`);
  }
  if (!report.cfmAudit.cfmMounted) failures.push("window.Octopus.cfm is not mounted!");
  if (report.cfmAudit.velMSE === null || Number(report.cfmAudit.velMSE) >= 1e-12) {
    failures.push(`OT-CFM Gaussian conditional velocity MSE exceeded 1e-12: ${report.cfmAudit.velMSE}`);
  }
  if (report.cfmAudit.maxRoundTripErr === null || Number(report.cfmAudit.maxRoundTripErr) >= 1e-10) {
    failures.push(`OT-CFM Gaussian round-trip defect exceeded 1e-10: ${report.cfmAudit.maxRoundTripErr}`);
  }
  if ((report.cfmAudit.centeredGain || 0) < 2.2) {
    failures.push(`OT-CFM Gaussian centered W2^2 gain below 2.2x: ${report.cfmAudit.centeredGain}x`);
  }
  if ((report.cfmAudit.straightGain || 0) < 30.0) {
    failures.push(`OT-CFM Gaussian straightness gain below 30x: ${report.cfmAudit.straightGain}x`);
  }
  if ((report.cfmAudit.rfCapture2 || 0) < 75.0) {
    failures.push(`2-ReFlow 2-NFE multimodal capture below 75%: ${report.cfmAudit.rfCapture2}%`);
  }
  if ((report.cfmAudit.otCapture2 || 0) < 75.0) {
    failures.push(`OT-CFM 2-NFE multimodal capture below 75%: ${report.cfmAudit.otCapture2}%`);
  }
  if ((report.cfmAudit.mmdGain2RFvsInd || 0) < 12.0) {
    failures.push(`2-ReFlow 2-NFE MMD^2 gain vs I-CFM below 12x: ${report.cfmAudit.mmdGain2RFvsInd}x`);
  }
  if ((report.cfmAudit.straightGainRF || 0) < 100.0) {
    failures.push(`2-ReFlow straightness S(Z) reduction vs I-CFM below 100x: ${report.cfmAudit.straightGainRF}x`);
  }
  if (report.cfmAudit.weightL1RF2 === null || report.cfmAudit.weightL1RF2 >= 0.12) {
    failures.push(`2-ReFlow 2-NFE mode weight L1 error exceeded 0.12: ${report.cfmAudit.weightL1RF2}`);
  }
  if (report.cfmAudit.deltaEntropyRFBits === null || report.cfmAudit.deltaEntropyRFBits >= -0.5) {
    failures.push(`2-ReFlow flow transport did not contract entropy: ΔH=${report.cfmAudit.deltaEntropyRFBits}`);
  }
  if (!report.cfmAudit.flareQuarantined) {
    failures.push("OT-CFM flare veto failed to quarantine out-of-range tEval, h<=0, batchSize<8, collapsed variance, or NaN states!");
  }
  if (report.cfmAudit.syncStallMs !== 0) {
    failures.push(`OT-CFM syncStallMs non-zero: ${report.cfmAudit.syncStallMs}`);
  }
  if (report.cfmAudit.postDestroySlabSum !== 0) {
    failures.push(`OT-CFM destroy() did not zero-fill all slabs cleanly: sum=${report.cfmAudit.postDestroySlabSum}`);
  }
  if (!report.labCard109ExactStatus.includes("CFM PROOF:")) {
    failures.push(`Card 109 OT-CFM Exact click failed: "${report.labCard109ExactStatus}"`);
  }
  if (!report.labCard109ABStatus.includes("CFM A/B:")) {
    failures.push(`Card 109 2-NFE A/B click failed: "${report.labCard109ABStatus}"`);
  }
  if (!report.labCard109StraightStatus.includes("REFLOW S(Z):")) {
    failures.push(`Card 109 2-ReFlow S(Z) click failed: "${report.labCard109StraightStatus}"`);
  }
  if (!report.labCard109VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 109 Flow Veto click failed: "${report.labCard109VetoStatus}"`);
  }
  if (!report.labCard109SpeedStatus.includes("CFM SPEED:")) {
    failures.push(`Card 109 Vel Speed click failed: "${report.labCard109SpeedStatus}"`);
  }
  if (!report.siConsistencyAudit.siMounted) failures.push("window.Octopus.si is not mounted!");
  if (report.siConsistencyAudit.maxDecompErr === null || Number(report.siConsistencyAudit.maxDecompErr) >= 1e-12) {
    failures.push(`SI+CD drift-score decomposition error exceeded 1e-12: ${report.siConsistencyAudit.maxDecompErr}`);
  }
  if (report.siConsistencyAudit.maxAnalyticConsErr === null || Number(report.siConsistencyAudit.maxAnalyticConsErr) >= 1e-12) {
    failures.push(`SI+CD analytic consistency invariance error exceeded 1e-12: ${report.siConsistencyAudit.maxAnalyticConsErr}`);
  }
  if (report.siConsistencyAudit.maxBoundaryErr === null || Number(report.siConsistencyAudit.maxBoundaryErr) >= 1e-13) {
    failures.push(`SI+CD boundary identity error exceeded 1e-13: ${report.siConsistencyAudit.maxBoundaryErr}`);
  }
  if (report.siConsistencyAudit.maxRoundTripErr === null || Number(report.siConsistencyAudit.maxRoundTripErr) >= 1e-5) {
    failures.push(`SI+CD RK4 round-trip error exceeded 1e-5: ${report.siConsistencyAudit.maxRoundTripErr}`);
  }
  if ((report.siConsistencyAudit.cdCapture1 || 0) < 72.0) {
    failures.push(`SI-CD 1-NFE multimodal capture below 72%: ${report.siConsistencyAudit.cdCapture1}%`);
  }
  if ((report.siConsistencyAudit.cdCapture2 || 0) < 85.0) {
    failures.push(`SI-CD 2-NFE multimodal capture below 85%: ${report.siConsistencyAudit.cdCapture2}%`);
  }
  if ((report.siConsistencyAudit.mmdGain1VsEuler || 0) < 5.0) {
    failures.push(`SI-CD 1-NFE MMD^2 gain vs Euler-1 below 5x: ${report.siConsistencyAudit.mmdGain1VsEuler}x`);
  }
  if ((report.siConsistencyAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`SI-CD 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.siConsistencyAudit.mmdGain1VsInd}x`);
  }
  if ((report.siConsistencyAudit.mmdGain2VsInd || 0) < 15.0) {
    failures.push(`SI-CD 2-NFE MMD^2 gain vs I-CFM-2 below 15x: ${report.siConsistencyAudit.mmdGain2VsInd}x`);
  }
  if ((report.siConsistencyAudit.consGapReduction || 0) < 3.0) {
    failures.push(`SI-CD trajectory self-consistency L_CD gain below 3x: ${report.siConsistencyAudit.consGapReduction}x`);
  }
  if (report.siConsistencyAudit.weightL1CD1 === null || report.siConsistencyAudit.weightL1CD1 >= 0.14) {
    failures.push(`SI-CD 1-NFE weight L1 error exceeded 0.14: ${report.siConsistencyAudit.weightL1CD1}`);
  }
  if (report.siConsistencyAudit.deltaEntropyCD1Bits === null || report.siConsistencyAudit.deltaEntropyCD1Bits >= -0.5) {
    failures.push(`SI-CD 1-NFE flow did not contract entropy: ΔH1=${report.siConsistencyAudit.deltaEntropyCD1Bits}`);
  }
  if (report.siConsistencyAudit.deltaEntropyCD2Bits === null || report.siConsistencyAudit.deltaEntropyCD2Bits >= -0.5) {
    failures.push(`SI-CD 2-NFE flow did not contract entropy: ΔH2=${report.siConsistencyAudit.deltaEntropyCD2Bits}`);
  }
  if (!report.siConsistencyAudit.flareQuarantined) {
    failures.push("SI-CD flare veto failed to quarantine out-of-range tEval, gammaScale, batchSize<8, collapsed variance, or NaN states!");
  }
  if (report.siConsistencyAudit.syncStallMs !== 0) {
    failures.push(`SI-CD syncStallMs non-zero: ${report.siConsistencyAudit.syncStallMs}`);
  }
  if (report.siConsistencyAudit.postDestroySlabSum !== 0) {
    failures.push(`SI-CD destroy() did not zero-fill all slabs cleanly: sum=${report.siConsistencyAudit.postDestroySlabSum}`);
  }
  if (report.semanticPhase744Audit.withinReplyRepeatedParticipleCount > 0) {
    failures.push(`Within-reply repeated participle tail clause detected ${report.semanticPhase744Audit.withinReplyRepeatedParticipleCount}x`);
  }
  if (report.semanticPhase744Audit.withinReplyRepeatedFunctionsAsCount > 0) {
    failures.push(`Within-reply repeated 'functions as' skeleton detected ${report.semanticPhase744Audit.withinReplyRepeatedFunctionsAsCount}x`);
  }
  if (report.semanticPhase744Audit.withinReplyDuplicateCommaClauseCount > 0) {
    failures.push(`Within-reply duplicate >=4-word clause detected ${report.semanticPhase744Audit.withinReplyDuplicateCommaClauseCount}x`);
  }
  if (report.semanticPhase744Audit.offDomainLexicalLeakCount744 > 0) {
    failures.push(`Phase 744 off-topic culinary/music/costume/architectural leak detected ${report.semanticPhase744Audit.offDomainLexicalLeakCount744}x`);
  }
  if (!report.labCard110ExactStatus.includes("SI PROOF:")) {
    failures.push(`Card 110 SI Exact click failed: "${report.labCard110ExactStatus}"`);
  }
  if (!report.labCard110ABStatus.includes("SI A/B:")) {
    failures.push(`Card 110 1-NFE A/B click failed: "${report.labCard110ABStatus}"`);
  }
  if (!report.labCard110GapStatus.includes("CD L_CD:")) {
    failures.push(`Card 110 CD L_CD Gap click failed: "${report.labCard110GapStatus}"`);
  }
  if (!report.labCard110VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 110 Interp Veto click failed: "${report.labCard110VetoStatus}"`);
  }
  if (!report.labCard110SpeedStatus.includes("SI SPEED:")) {
    failures.push(`Card 110 Distill Speed click failed: "${report.labCard110SpeedStatus}"`);
  }
  if (!report.shortcutAudit.scMounted) failures.push("window.Octopus.shortcut is not mounted!");
  if (report.shortcutAudit.maxContinuityErr === null || Number(report.shortcutAudit.maxContinuityErr) >= 1e-6) {
    failures.push(`Shortcut continuity limit (d->0) error exceeded 1e-6: ${report.shortcutAudit.maxContinuityErr}`);
  }
  if (report.shortcutAudit.maxDyadicHalfErr === null || Number(report.shortcutAudit.maxDyadicHalfErr) >= 1e-12) {
    failures.push(`Shortcut dyadic half-step parity error exceeded 1e-12: ${report.shortcutAudit.maxDyadicHalfErr}`);
  }
  if (report.shortcutAudit.maxDyadicQuarterErr === null || Number(report.shortcutAudit.maxDyadicQuarterErr) >= 1e-12) {
    failures.push(`Shortcut dyadic quarter-step parity error exceeded 1e-12: ${report.shortcutAudit.maxDyadicQuarterErr}`);
  }
  if (report.shortcutAudit.max1vs4NfeErr === null || Number(report.shortcutAudit.max1vs4NfeErr) >= 1e-12) {
    failures.push(`Shortcut 1-NFE vs 4-NFE exact error exceeded 1e-12: ${report.shortcutAudit.max1vs4NfeErr}`);
  }
  if (report.shortcutAudit.maxRoundTripErr === null || Number(report.shortcutAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`Shortcut round-trip error exceeded 1e-12: ${report.shortcutAudit.maxRoundTripErr}`);
  }
  if ((report.shortcutAudit.scCapture1 || 0) < 70.0) {
    failures.push(`Shortcut 1-NFE multimodal capture below 70%: ${report.shortcutAudit.scCapture1}%`);
  }
  if ((report.shortcutAudit.scCapture2 || 0) <= (report.shortcutAudit.scCapture1 || 0)) {
    failures.push(`Shortcut 2-NFE did not strictly improve over 1-NFE: ${report.shortcutAudit.scCapture1}% -> ${report.shortcutAudit.scCapture2}%`);
  }
  if ((report.shortcutAudit.scCapture4 || 0) <= (report.shortcutAudit.scCapture2 || 0) || (report.shortcutAudit.scCapture4 || 0) < 85.0) {
    failures.push(`Shortcut 4-NFE did not satisfy progressive capture >2-NFE & >=85%: ${report.shortcutAudit.scCapture2}% -> ${report.shortcutAudit.scCapture4}%`);
  }
  if ((report.shortcutAudit.mmdGain1VsEuler || 0) < 20.0) {
    failures.push(`Shortcut 1-NFE MMD^2 gain vs Euler-1 below 20x: ${report.shortcutAudit.mmdGain1VsEuler}x`);
  }
  if ((report.shortcutAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`Shortcut 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.shortcutAudit.mmdGain1VsInd}x`);
  }
  if ((report.shortcutAudit.lscReduction || 0) < 10.0) {
    failures.push(`Shortcut dyadic self-consistency L_SC gain below 10x: ${report.shortcutAudit.lscReduction}x`);
  }
  if (report.shortcutAudit.weightL1SC1 === null || report.shortcutAudit.weightL1SC1 > 0.12) {
    failures.push(`Shortcut 1-NFE weight L1 error exceeded 0.12: ${report.shortcutAudit.weightL1SC1}`);
  }
  if (report.shortcutAudit.deltaEntropySC4Bits === null || report.shortcutAudit.deltaEntropySC4Bits >= -0.5) {
    failures.push(`Shortcut 4-NFE flow did not contract entropy: ΔH4=${report.shortcutAudit.deltaEntropySC4Bits}`);
  }
  if (!report.shortcutAudit.flareQuarantined) {
    failures.push("Shortcut flare veto failed to quarantine invalid d<0/>1, t+d>1, batchSize<8, collapsed variance, or NaN states!");
  }
  if (report.shortcutAudit.syncStallMs !== 0) {
    failures.push(`Shortcut syncStallMs non-zero: ${report.shortcutAudit.syncStallMs}`);
  }
  if (report.shortcutAudit.postDestroySlabSum !== 0) {
    failures.push(`Shortcut destroy() did not zero-fill all slabs cleanly: sum=${report.shortcutAudit.postDestroySlabSum}`);
  }
  if (report.semanticPhase745Audit.withinReplyRepeatedVerbCount > 0) {
    failures.push(`Within-reply main-verb reuse detected ${report.semanticPhase745Audit.withinReplyRepeatedVerbCount}x`);
  }
  if (report.semanticPhase745Audit.missingArticleDefectCount > 0) {
    failures.push(`Missing indefinite article before singular countable noun phrase detected ${report.semanticPhase745Audit.missingArticleDefectCount}x`);
  }
  if (report.semanticPhase745Audit.spuriousUncountableArticleCount > 0) {
    failures.push(`Spurious indefinite article before uncountable/gerund noun phrase detected ${report.semanticPhase745Audit.spuriousUncountableArticleCount}x`);
  }
  if (!report.labCard111ExactStatus.includes("SC PROOF:")) {
    failures.push(`Card 111 SC Exact click failed: "${report.labCard111ExactStatus}"`);
  }
  if (!report.labCard111ABStatus.includes("SC A/B:")) {
    failures.push(`Card 111 Multi-NFE A/B click failed: "${report.labCard111ABStatus}"`);
  }
  if (!report.labCard111DyadicStatus.includes("SC DYADIC:")) {
    failures.push(`Card 111 Dyadic L_SC click failed: "${report.labCard111DyadicStatus}"`);
  }
  if (!report.labCard111VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 111 Step Veto click failed: "${report.labCard111VetoStatus}"`);
  }
  if (!report.labCard111SpeedStatus.includes("SC SPEED:")) {
    failures.push(`Card 111 Shortcut Speed click failed: "${report.labCard111SpeedStatus}"`);
  }
  if (!report.meanflowAudit.mfMounted) failures.push("window.Octopus.meanFlow is not mounted!");
  if (report.meanflowAudit.maxContinuityErr === null || Number(report.meanflowAudit.maxContinuityErr) >= 1e-6) {
    failures.push(`MeanFlow continuity limit (r->t) error exceeded 1e-6: ${report.meanflowAudit.maxContinuityErr}`);
  }
  if (report.meanflowAudit.maxBwdJvpErr === null || Number(report.meanflowAudit.maxBwdJvpErr) >= 1e-12) {
    failures.push(`MeanFlow backward JVP identity error exceeded 1e-12: ${report.meanflowAudit.maxBwdJvpErr}`);
  }
  if (report.meanflowAudit.maxFwdJvpErr === null || Number(report.meanflowAudit.maxFwdJvpErr) >= 1e-12) {
    failures.push(`MeanFlow forward JVP identity error exceeded 1e-12: ${report.meanflowAudit.maxFwdJvpErr}`);
  }
  if (report.meanflowAudit.maxSemigroupErr === null || Number(report.meanflowAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`MeanFlow non-dyadic semigroup error exceeded 1e-12: ${report.meanflowAudit.maxSemigroupErr}`);
  }
  if (report.meanflowAudit.max1vsRK4Err === null || Number(report.meanflowAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`MeanFlow 1-NFE vs RK4 error exceeded 1e-5: ${report.meanflowAudit.max1vsRK4Err}`);
  }
  if (report.meanflowAudit.maxRoundTripErr === null || Number(report.meanflowAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`MeanFlow round-trip error exceeded 1e-12: ${report.meanflowAudit.maxRoundTripErr}`);
  }
  if ((report.meanflowAudit.meanJvpMagnitude || 0) <= 0.1) {
    failures.push(`MeanFlow JVP non-trivial curvature magnitude collapsed: ${report.meanflowAudit.meanJvpMagnitude}`);
  }
  if ((report.meanflowAudit.mfCapture1 || 0) < 68.0) {
    failures.push(`MeanFlow 1-NFE multimodal capture below 68%: ${report.meanflowAudit.mfCapture1}%`);
  }
  if ((report.meanflowAudit.mfCapture2 || 0) <= (report.meanflowAudit.mfCapture1 || 0) || (report.meanflowAudit.mfCapture2 || 0) < 73.0) {
    failures.push(`MeanFlow 2-NFE did not strictly improve over 1-NFE & reach >=73%: ${report.meanflowAudit.mfCapture1}% -> ${report.meanflowAudit.mfCapture2}%`);
  }
  if ((report.meanflowAudit.mmdGain1VsEuler || 0) < 25.0) {
    failures.push(`MeanFlow 1-NFE MMD^2 gain vs Euler-1 below 25x: ${report.meanflowAudit.mmdGain1VsEuler}x`);
  }
  if ((report.meanflowAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`MeanFlow 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.meanflowAudit.mmdGain1VsInd}x`);
  }
  if ((report.meanflowAudit.lmfGain || 0) < 15.0) {
    failures.push(`MeanFlow non-dyadic JVP defect L_MF gain below 15x: ${report.meanflowAudit.lmfGain}x`);
  }
  if (report.meanflowAudit.weightL1MF1 === null || report.meanflowAudit.weightL1MF1 > 0.12) {
    failures.push(`MeanFlow 1-NFE weight L1 error exceeded 0.12: ${report.meanflowAudit.weightL1MF1}`);
  }
  if (report.meanflowAudit.deltaEntropyMF2Bits === null || report.meanflowAudit.deltaEntropyMF2Bits >= -0.5) {
    failures.push(`MeanFlow 2-NFE flow did not contract entropy: ΔH2=${report.meanflowAudit.deltaEntropyMF2Bits}`);
  }
  if (!report.meanflowAudit.flareQuarantined) {
    failures.push("MeanFlow flare veto failed to quarantine invalid r<0, t>1, r>t, bandwidth<=0, batchSize<8, collapsed variance, or NaN states!");
  }
  if (report.meanflowAudit.syncStallMs !== 0) {
    failures.push(`MeanFlow syncStallMs non-zero: ${report.meanflowAudit.syncStallMs}`);
  }
  if (report.meanflowAudit.postDestroySlabSum !== 0) {
    failures.push(`MeanFlow destroy() did not zero-fill all slabs cleanly: sum=${report.meanflowAudit.postDestroySlabSum}`);
  }
  if (report.semanticPhase746Audit.icsPluralVerbMismatchCount > 0) {
    failures.push(`-ics singular subject paired with plural verb detected ${report.semanticPhase746Audit.icsPluralVerbMismatchCount}x`);
  }
  if (report.semanticPhase746Audit.irregularPluralSingularVerbCount > 0) {
    failures.push(`Irregular Latin/Greek plural paired with singular verb detected ${report.semanticPhase746Audit.irregularPluralSingularVerbCount}x`);
  }
  if (report.semanticPhase746Audit.quarantinedTokenLeakCount > 0) {
    failures.push(`Quarantined off-domain lexical token leak detected ${report.semanticPhase746Audit.quarantinedTokenLeakCount}x`);
  }
  if (report.semanticPhase746Audit.bareSingularSystemSubjectCount > 0) {
    failures.push(`Bare singular countable "system" subject missing determiner detected ${report.semanticPhase746Audit.bareSingularSystemSubjectCount}x`);
  }
  if (!report.labCard112ExactStatus.includes("MF EXACT:")) {
    failures.push(`Card 112 MF Exact click failed: "${report.labCard112ExactStatus}"`);
  }
  if (!report.labCard112ABStatus.includes("MF A/B:")) {
    failures.push(`Card 112 Multi-NFE A/B click failed: "${report.labCard112ABStatus}"`);
  }
  if (!report.labCard112JVPStatus.includes("MF JVP:")) {
    failures.push(`Card 112 Continuous JVP L_MF click failed: "${report.labCard112JVPStatus}"`);
  }
  if (!report.labCard112VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 112 Dual-Time Veto click failed: "${report.labCard112VetoStatus}"`);
  }
  if (!report.labCard112SpeedStatus.includes("MF SPEED:")) {
    failures.push(`Card 112 MeanFlow Speed click failed: "${report.labCard112SpeedStatus}"`);
  }
  if (!report.trigFlowAudit.tfMounted) failures.push("window.Octopus.trigFlow is not mounted!");
  if (report.trigFlowAudit.maxBoundaryZeroErr === null || Number(report.trigFlowAudit.maxBoundaryZeroErr) >= 1e-12) {
    failures.push(`TrigFlow t=0 boundary identity error exceeded 1e-12: ${report.trigFlowAudit.maxBoundaryZeroErr}`);
  }
  if (report.trigFlowAudit.maxTrigParamErr === null || Number(report.trigFlowAudit.maxTrigParamErr) >= 1e-12) {
    failures.push(`TrigFlow parameterization error exceeded 1e-12: ${report.trigFlowAudit.maxTrigParamErr}`);
  }
  if (report.trigFlowAudit.maxNormTangentDefect === null || Number(report.trigFlowAudit.maxNormTangentDefect) >= 1e-12) {
    failures.push(`TrigFlow normalized continuous sCM tangent error exceeded 1e-12: ${report.trigFlowAudit.maxNormTangentDefect}`);
  }
  if (report.trigFlowAudit.maxSemigroupErr === null || Number(report.trigFlowAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`TrigFlow non-dyadic Flow Map semigroup error exceeded 1e-12: ${report.trigFlowAudit.maxSemigroupErr}`);
  }
  if (report.trigFlowAudit.max1vs2NfeErr === null || Number(report.trigFlowAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`TrigFlow 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.trigFlowAudit.max1vs2NfeErr}`);
  }
  if (report.trigFlowAudit.max1vsRK4Err === null || Number(report.trigFlowAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`TrigFlow 1-NFE vs RK4 error exceeded 1e-5: ${report.trigFlowAudit.max1vsRK4Err}`);
  }
  if (report.trigFlowAudit.maxRoundTripErr === null || Number(report.trigFlowAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`TrigFlow round-trip error exceeded 1e-12: ${report.trigFlowAudit.maxRoundTripErr}`);
  }
  if ((report.trigFlowAudit.meanVelocityNorm || 0) <= 0.1) {
    failures.push(`TrigFlow velocity norm collapsed: ${report.trigFlowAudit.meanVelocityNorm}`);
  }
  if ((report.trigFlowAudit.scmCapture1 || 0) < 72.0) {
    failures.push(`TrigFlow 1-NFE multimodal capture below 72%: ${report.trigFlowAudit.scmCapture1}%`);
  }
  if ((report.trigFlowAudit.scmCapture2 || 0) <= (report.trigFlowAudit.scmCapture1 || 0) || (report.trigFlowAudit.scmCapture2 || 0) < 82.0) {
    failures.push(`TrigFlow 2-NFE did not strictly improve over 1-NFE & reach >=82%: ${report.trigFlowAudit.scmCapture1}% -> ${report.trigFlowAudit.scmCapture2}%`);
  }
  if ((report.trigFlowAudit.mmdGain1VsEuler || 0) < 8.0) {
    failures.push(`TrigFlow 1-NFE MMD^2 gain vs Euler-1 below 8x: ${report.trigFlowAudit.mmdGain1VsEuler}x`);
  }
  if ((report.trigFlowAudit.mmdGain1VsInd || 0) < 8.0) {
    failures.push(`TrigFlow 1-NFE MMD^2 gain vs I-CFM-1 below 8x: ${report.trigFlowAudit.mmdGain1VsInd}x`);
  }
  if ((report.trigFlowAudit.lScmGain || 0) < 20.0) {
    failures.push(`TrigFlow LogVar continuous sCM tangent L_sCM gain below 20x: ${report.trigFlowAudit.lScmGain}x`);
  }
  if (report.trigFlowAudit.weightL1SCM1 === null || report.trigFlowAudit.weightL1SCM1 > 0.12) {
    failures.push(`TrigFlow 1-NFE weight L1 error exceeded 0.12: ${report.trigFlowAudit.weightL1SCM1}`);
  }
  if (report.trigFlowAudit.deltaEntropySCM2Bits === null || report.trigFlowAudit.deltaEntropySCM2Bits >= -0.5) {
    failures.push(`TrigFlow 2-NFE flow did not contract entropy: ΔH2=${report.trigFlowAudit.deltaEntropySCM2Bits}`);
  }
  if (!report.trigFlowAudit.flareQuarantined) {
    failures.push("TrigFlow flare veto failed to quarantine invalid t/s angles, s>t, sigmaData<=0, |logVar|>12, batchSize<8, or NaN states!");
  }
  if (report.trigFlowAudit.syncStallMs !== 0) {
    failures.push(`TrigFlow syncStallMs non-zero: ${report.trigFlowAudit.syncStallMs}`);
  }
  if (report.trigFlowAudit.postDestroySlabSum !== 0) {
    failures.push(`TrigFlow destroy() did not zero-fill all slabs cleanly: sum=${report.trigFlowAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.dlgAnaphoraProbes?.mounted ||
      !report.semanticPhase747Audit.dlgAnaphoraProbes?.possessiveResolved ||
      !report.semanticPhase747Audit.dlgAnaphoraProbes?.pluralResolved ||
      !report.semanticPhase747Audit.dlgAnaphoraProbes?.pleonasticPreserved) {
    failures.push(`DialogueManager live cross-clause anaphora probe failed: ${JSON.stringify(report.semanticPhase747Audit.dlgAnaphoraProbes)}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.mixedCadenceValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.subordinatorValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.pluralCataphoraFixed ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.acronymCasingValid) {
    failures.push(`Live NLG cadence/compositional module probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase747Audit.determinerCommaSplitCount > 0) {
    failures.push(`Determiner/preposition split comma detected ${report.semanticPhase747Audit.determinerCommaSplitCount}x`);
  }
  if (report.semanticPhase747Audit.brokenTerminalCadenceCount > 0) {
    failures.push(`Malformed clause+terminal punctuation sequence detected ${report.semanticPhase747Audit.brokenTerminalCadenceCount}x`);
  }
  if (report.semanticPhase747Audit.cataphoricPronounLeadCount > 0) {
    failures.push(`Backwards cataphoric pronoun lead detected ${report.semanticPhase747Audit.cataphoricPronounLeadCount}x`);
  }
  if (report.semanticPhase747Audit.mangledAcronymLowercaseCount > 0) {
    failures.push(`Mangled acronym lowercasing detected ${report.semanticPhase747Audit.mangledAcronymLowercaseCount}x`);
  }
  if (!report.labCard113ExactStatus.includes("TRIG EXACT:")) {
    failures.push(`Card 113 sCM Exact click failed: "${report.labCard113ExactStatus}"`);
  }
  if (!report.labCard113ABStatus.includes("TRIG A/B:")) {
    failures.push(`Card 113 1/2-NFE A/B click failed: "${report.labCard113ABStatus}"`);
  }
  if (!report.labCard113TangentStatus.includes("TRIG TANGENT:")) {
    failures.push(`Card 113 Trig Tangent click failed: "${report.labCard113TangentStatus}"`);
  }
  if (!report.labCard113VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 113 Phase Veto click failed: "${report.labCard113VetoStatus}"`);
  }
  if (!report.labCard113SpeedStatus.includes("TRIG SPEED:")) {
    failures.push(`Card 113 sCM Speed click failed: "${report.labCard113SpeedStatus}"`);
  }
  if (!report.dualFlowAudit.ayfMounted) failures.push("window.Octopus.dualFlow is not mounted!");
  if (report.dualFlowAudit.maxIdentityErr === null || Number(report.dualFlowAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`AYF t=s identity error exceeded 1e-12: ${report.dualFlowAudit.maxIdentityErr}`);
  }
  if (report.dualFlowAudit.maxEulerResidual === null || Number(report.dualFlowAudit.maxEulerResidual) >= 1e-12) {
    failures.push(`AYF Eulerian PDE residual exceeded 1e-12: ${report.dualFlowAudit.maxEulerResidual}`);
  }
  if (report.dualFlowAudit.maxLagResidual === null || Number(report.dualFlowAudit.maxLagResidual) >= 1e-12) {
    failures.push(`AYF Lagrangian ODE residual exceeded 1e-12: ${report.dualFlowAudit.maxLagResidual}`);
  }
  if (report.dualFlowAudit.maxSemigroupErr === null || Number(report.dualFlowAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`AYF semigroup error exceeded 1e-12: ${report.dualFlowAudit.maxSemigroupErr}`);
  }
  if (report.dualFlowAudit.max1vs2NfeErr === null || Number(report.dualFlowAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`AYF 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.dualFlowAudit.max1vs2NfeErr}`);
  }
  if (report.dualFlowAudit.max1vsRK4Err === null || Number(report.dualFlowAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`AYF 1-NFE vs RK4 error exceeded 1e-5: ${report.dualFlowAudit.max1vsRK4Err}`);
  }
  if (report.dualFlowAudit.maxRoundTripErr === null || Number(report.dualFlowAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`AYF round-trip error exceeded 1e-12: ${report.dualFlowAudit.maxRoundTripErr}`);
  }
  if ((report.dualFlowAudit.meanVelocityNorm || 0) <= 0.1) {
    failures.push(`AYF velocity norm collapsed: ${report.dualFlowAudit.meanVelocityNorm}`);
  }
  if ((report.dualFlowAudit.ayfCapture1 || 0) < 72.0) {
    failures.push(`AYF 1-NFE multimodal capture below 72%: ${report.dualFlowAudit.ayfCapture1}%`);
  }
  if ((report.dualFlowAudit.ayfCapture2 || 0) <= (report.dualFlowAudit.ayfCapture1 || 0) || (report.dualFlowAudit.ayfCapture2 || 0) < 82.0) {
    failures.push(`AYF 2-NFE did not strictly improve over 1-NFE & reach >=82%: ${report.dualFlowAudit.ayfCapture1}% -> ${report.dualFlowAudit.ayfCapture2}%`);
  }
  if ((report.dualFlowAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`AYF 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.dualFlowAudit.mmdGain1VsEuler}x`);
  }
  if ((report.dualFlowAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`AYF 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.dualFlowAudit.mmdGain1VsInd}x`);
  }
  if ((report.dualFlowAudit.eulerGain || 0) < 15.0) {
    failures.push(`AYF Eulerian PDE residual gain below 15x: ${report.dualFlowAudit.eulerGain}x`);
  }
  if ((report.dualFlowAudit.lagGain || 0) < 8.0) {
    failures.push(`AYF Lagrangian ODE residual gain below 8x: ${report.dualFlowAudit.lagGain}x`);
  }
  if ((report.dualFlowAudit.dualGain || 0) < 10.0) {
    failures.push(`AYF combined dual residual gain below 10x: ${report.dualFlowAudit.dualGain}x`);
  }
  if (report.dualFlowAudit.weightL1AYF1 === null || report.dualFlowAudit.weightL1AYF1 > 0.12) {
    failures.push(`AYF 1-NFE weight L1 error exceeded 0.12: ${report.dualFlowAudit.weightL1AYF1}`);
  }
  if (report.dualFlowAudit.deltaEntropyAYF2Bits === null || report.dualFlowAudit.deltaEntropyAYF2Bits >= -0.5) {
    failures.push(`AYF 2-NFE flow did not contract entropy: ΔH2=${report.dualFlowAudit.deltaEntropyAYF2Bits}`);
  }
  if (!report.dualFlowAudit.flareQuarantined) {
    failures.push("AYF flare veto failed to quarantine invalid t/s bounds, sigma0<=0, lambda<=0, batchSize<8, or NaN states!");
  }
  if (report.dualFlowAudit.syncStallMs !== 0) {
    failures.push(`AYF syncStallMs non-zero: ${report.dualFlowAudit.syncStallMs}`);
  }
  if (report.dualFlowAudit.postDestroySlabSum !== 0) {
    failures.push(`AYF destroy() did not zero-fill all slabs cleanly: sum=${report.dualFlowAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.relSingularPluralCheck ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.relClauseRealizationValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.passiveNegativeIrregularValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.passiveParticipleForgotValid) {
    failures.push(`Phase 748 live NLG relative-clause/passive probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase748Audit.passiveIrregularPastLeakCount > 0) {
    failures.push(`Passive simple-past instead of past-participle leak detected ${report.semanticPhase748Audit.passiveIrregularPastLeakCount}x`);
  }
  if (report.semanticPhase748Audit.passiveAcronymLowercaseLeakCount > 0) {
    failures.push(`Passive acronym lowercasing leak detected ${report.semanticPhase748Audit.passiveAcronymLowercaseLeakCount}x`);
  }
  if (report.semanticPhase748Audit.relativeAgreementLeakCount > 0) {
    failures.push(`Relative clause matrix verb agreement leak detected ${report.semanticPhase748Audit.relativeAgreementLeakCount}x`);
  }
  if (!report.labCard114ExactStatus.includes("AYF EXACT:")) {
    failures.push(`Card 114 Dual Exact click failed: "${report.labCard114ExactStatus}"`);
  }
  if (!report.labCard114ABStatus.includes("AYF A/B:")) {
    failures.push(`Card 114 1/2-NFE A/B click failed: "${report.labCard114ABStatus}"`);
  }
  if (!report.labCard114ResidualsStatus.includes("DUAL L_AYF:")) {
    failures.push(`Card 114 PDE+ODE click failed: "${report.labCard114ResidualsStatus}"`);
  }
  if (!report.labCard114VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 114 AYF Veto click failed: "${report.labCard114VetoStatus}"`);
  }
  if (!report.labCard114SpeedStatus.includes("AYF SPEED:")) {
    failures.push(`Card 114 AYF Speed click failed: "${report.labCard114SpeedStatus}"`);
  }
  if (!report.immFlowAudit.immFlowMounted) failures.push("window.Octopus.immFlow is not mounted!");
  if (report.immFlowAudit.maxIdentityErr === null || Number(report.immFlowAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`IMM t=s identity error exceeded 1e-12: ${report.immFlowAudit.maxIdentityErr}`);
  }
  if (report.immFlowAudit.maxInductiveCompErr === null || Number(report.immFlowAudit.maxInductiveCompErr) >= 1e-12) {
    failures.push(`IMM inductive composition error exceeded 1e-12: ${report.immFlowAudit.maxInductiveCompErr}`);
  }
  if (report.immFlowAudit.witnessMMD2 === null || Number(report.immFlowAudit.witnessMMD2) >= 0.015) {
    failures.push(`IMM witness MMD^2 exceeded 0.015: ${report.immFlowAudit.witnessMMD2}`);
  }
  if (report.immFlowAudit.pushMMD2 === null || Number(report.immFlowAudit.pushMMD2) >= 0.015) {
    failures.push(`IMM pushforward MMD^2 exceeded 0.015: ${report.immFlowAudit.pushMMD2}`);
  }
  if (report.immFlowAudit.max1vs2NfeErr === null || Number(report.immFlowAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`IMM 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.immFlowAudit.max1vs2NfeErr}`);
  }
  if (report.immFlowAudit.max1vsRK4Err === null || Number(report.immFlowAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`IMM 1-NFE vs RK4 error exceeded 1e-5: ${report.immFlowAudit.max1vsRK4Err}`);
  }
  if (report.immFlowAudit.maxRoundTripErr === null || Number(report.immFlowAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`IMM round-trip error exceeded 1e-12: ${report.immFlowAudit.maxRoundTripErr}`);
  }
  if ((report.immFlowAudit.meanDisp || 0) <= 0.1) {
    failures.push(`IMM displacement norm collapsed: ${report.immFlowAudit.meanDisp}`);
  }
  if ((report.immFlowAudit.immCapture1 || 0) < 72.0) {
    failures.push(`IMM 1-NFE multimodal capture below 72%: ${report.immFlowAudit.immCapture1}%`);
  }
  if ((report.immFlowAudit.immCapture2 || 0) <= (report.immFlowAudit.immCapture1 || 0) || (report.immFlowAudit.immCapture2 || 0) < 82.0) {
    failures.push(`IMM 2-NFE did not strictly improve over 1-NFE & reach >=82%: ${report.immFlowAudit.immCapture1}% -> ${report.immFlowAudit.immCapture2}%`);
  }
  if ((report.immFlowAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`IMM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.immFlowAudit.mmdGain1VsEuler}x`);
  }
  if ((report.immFlowAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`IMM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.immFlowAudit.mmdGain1VsInd}x`);
  }
  if ((report.immFlowAudit.immGapGain || 0) < 10.0) {
    failures.push(`IMM inductive witness MMD gap gain below 10x: ${report.immFlowAudit.immGapGain}x`);
  }
  if (report.immFlowAudit.weightL1IMM1 === null || report.immFlowAudit.weightL1IMM1 > 0.12) {
    failures.push(`IMM 1-NFE weight L1 error exceeded 0.12: ${report.immFlowAudit.weightL1IMM1}`);
  }
  if (report.immFlowAudit.deltaEntropyIMM2Bits === null || report.immFlowAudit.deltaEntropyIMM2Bits >= -0.5) {
    failures.push(`IMM 2-NFE flow did not contract entropy: ΔH2=${report.immFlowAudit.deltaEntropyIMM2Bits}`);
  }
  if (!report.immFlowAudit.flareQuarantined) {
    failures.push("IMM flare veto failed to quarantine invalid s<=r<=t order, groupSize<2, sigma0<=0, kernelScale<=0, batchSize<8, or NaN states!");
  }
  if (report.immFlowAudit.syncStallMs !== 0) {
    failures.push(`IMM syncStallMs non-zero: ${report.immFlowAudit.syncStallMs}`);
  }
  if (report.immFlowAudit.postDestroySlabSum !== 0) {
    failures.push(`IMM destroy() did not zero-fill all slabs cleanly: sum=${report.immFlowAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.tenseInheritanceValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.futurePassiveValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.participialAttachmentValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.doubleNegGuardValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.unstressedCvcValid) {
    failures.push(`Phase 749 live NLG tense/participial/negation probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase749Audit.doubleNegationLeakCount > 0) {
    failures.push(`Double negation leak detected ${report.semanticPhase749Audit.doubleNegationLeakCount}x`);
  }
  if (report.semanticPhase749Audit.cvcDoublingLeakCount > 0) {
    failures.push(`Unstressed CVC / VV+C doubling leak detected ${report.semanticPhase749Audit.cvcDoublingLeakCount}x`);
  }
  if (report.semanticPhase749Audit.determinerStackLeakCount > 0) {
    failures.push(`Determiner stacking leak ('a the...') detected ${report.semanticPhase749Audit.determinerStackLeakCount}x`);
  }
  if (!report.labCard115ExactStatus.includes("IMM EXACT:")) {
    failures.push(`Card 115 IMM Exact click failed: "${report.labCard115ExactStatus}"`);
  }
  if (!report.labCard115ABStatus.includes("IMM A/B:")) {
    failures.push(`Card 115 1/2-NFE A/B click failed: "${report.labCard115ABStatus}"`);
  }
  if (!report.labCard115KernelStatus.includes("WITNESS L_IMM:")) {
    failures.push(`Card 115 Witness MMD click failed: "${report.labCard115KernelStatus}"`);
  }
  if (!report.labCard115VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 115 IMM Veto click failed: "${report.labCard115VetoStatus}"`);
  }
  if (!report.labCard115SpeedStatus.includes("IMM SPEED:")) {
    failures.push(`Card 115 IMM Speed click failed: "${report.labCard115SpeedStatus}"`);
  }
  if (!report.smfAudit.smfMounted) failures.push("window.Octopus.smf is not mounted!");
  if (report.smfAudit.maxIdentityErr === null || Number(report.smfAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`SMF t=t identity error exceeded 1e-12: ${report.smfAudit.maxIdentityErr}`);
  }
  if (report.smfAudit.maxBoundaryErr === null || Number(report.smfAudit.maxBoundaryErr) >= 1e-12) {
    failures.push(`SMF u(x_t,t,t)=v(x_t,t) boundary error exceeded 1e-12: ${report.smfAudit.maxBoundaryErr}`);
  }
  if (report.smfAudit.maxSplitResid === null || Number(report.smfAudit.maxSplitResid) >= 1e-12) {
    failures.push(`SMF midpoint split consistency residual exceeded 1e-12: ${report.smfAudit.maxSplitResid}`);
  }
  if (report.smfAudit.max1vs2NfeErr === null || Number(report.smfAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`SMF 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.smfAudit.max1vs2NfeErr}`);
  }
  if (report.smfAudit.max1vsRK4Err === null || Number(report.smfAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`SMF 1-NFE vs RK4 error exceeded 1e-5: ${report.smfAudit.max1vsRK4Err}`);
  }
  if (report.smfAudit.maxRoundTripErr === null || Number(report.smfAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`SMF round-trip error exceeded 1e-12: ${report.smfAudit.maxRoundTripErr}`);
  }
  if ((report.smfAudit.meanDisp || 0) <= 0.1) {
    failures.push(`SMF displacement norm collapsed: ${report.smfAudit.meanDisp}`);
  }
  if ((report.smfAudit.smfCapture1 || 0) < 72.0) {
    failures.push(`SMF 1-NFE multimodal capture below 72%: ${report.smfAudit.smfCapture1}%`);
  }
  if ((report.smfAudit.smfCapture2 || 0) <= (report.smfAudit.smfCapture1 || 0) || (report.smfAudit.smfCapture2 || 0) < 80.0) {
    failures.push(`SMF 2-NFE did not strictly improve over 1-NFE & reach >=80%: ${report.smfAudit.smfCapture1}% -> ${report.smfAudit.smfCapture2}%`);
  }
  if ((report.smfAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`SMF 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.smfAudit.mmdGain1VsEuler}x`);
  }
  if ((report.smfAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`SMF 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.smfAudit.mmdGain1VsInd}x`);
  }
  if ((report.smfAudit.splitGapGain || 0) < 10.0) {
    failures.push(`SMF midpoint split consistency gain below 10x: ${report.smfAudit.splitGapGain}x`);
  }
  if ((report.smfAudit.bndGain || 0) < 10.0) {
    failures.push(`SMF boundary loss gain vs I-CFM below 10x: ${report.smfAudit.bndGain}x`);
  }
  if (report.smfAudit.weightL1SMF1 === null || report.smfAudit.weightL1SMF1 > 0.12) {
    failures.push(`SMF 1-NFE weight L1 error exceeded 0.12: ${report.smfAudit.weightL1SMF1}`);
  }
  if (report.smfAudit.deltaEntropySMF2Bits === null || report.smfAudit.deltaEntropySMF2Bits >= -0.5) {
    failures.push(`SMF 2-NFE flow did not contract entropy: ΔH2=${report.smfAudit.deltaEntropySMF2Bits}`);
  }
  if (!report.smfAudit.flareQuarantined) {
    failures.push("SMF flare veto failed to quarantine invalid r<=m<=t order, lambda not in (0,1), sigma0<=0, bw<=0, batchSize<4, or NaN states!");
  }
  if (report.smfAudit.syncStallMs !== 0) {
    failures.push(`SMF syncStallMs non-zero: ${report.smfAudit.syncStallMs}`);
  }
  if (report.smfAudit.postDestroySlabSum !== 0) {
    failures.push(`SMF destroy() did not zero-fill all slabs cleanly: sum=${report.smfAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.modalPassValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.counterfactualPassValid ||
      !report.semanticPhase747Audit.liveNlgModuleProbes?.compCounterfactualCorefValid) {
    failures.push(`Phase 750 live NLG modal/conditional/counterfactual passive probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase750Audit.modalAuxStackLeakCount > 0) {
    failures.push(`Modal/do-support stack or cannot-not leak detected ${report.semanticPhase750Audit.modalAuxStackLeakCount}x`);
  }
  if (report.semanticPhase750Audit.modalIrregularParticipleLeakCount > 0) {
    failures.push(`Modal/counterfactual irregular simple-past participle leak detected ${report.semanticPhase750Audit.modalIrregularParticipleLeakCount}x`);
  }
  if (report.semanticPhase750Audit.modalAcronymLowercaseLeakCount > 0) {
    failures.push(`Modal/counterfactual acronym lowercasing leak detected ${report.semanticPhase750Audit.modalAcronymLowercaseLeakCount}x`);
  }
  if (!report.labCard116ExactStatus.includes("SMF EXACT:")) {
    failures.push(`Card 116 SMF Exact click failed: "${report.labCard116ExactStatus}"`);
  }
  if (!report.labCard116ABStatus.includes("SMF A/B:")) {
    failures.push(`Card 116 1/2-NFE A/B click failed: "${report.labCard116ABStatus}"`);
  }
  if (!report.labCard116SplitStatus.includes("SPLIT L_SMF:")) {
    failures.push(`Card 116 Split Gap click failed: "${report.labCard116SplitStatus}"`);
  }
  if (!report.labCard116VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 116 SMF Veto click failed: "${report.labCard116VetoStatus}"`);
  }
  if (!report.labCard116SpeedStatus.includes("SMF SPEED:")) {
    failures.push(`Card 116 SMF Speed click failed: "${report.labCard116SpeedStatus}"`);
  }
  if (!report.tvmAudit.tvmMounted) failures.push("window.Octopus.tvm is not mounted!");
  if (report.tvmAudit.maxIdentityErr === null || Number(report.tvmAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`TVM s=t identity error exceeded 1e-12: ${report.tvmAudit.maxIdentityErr}`);
  }
  if (report.tvmAudit.maxBoundaryErr === null || Number(report.tvmAudit.maxBoundaryErr) >= 1e-12) {
    failures.push(`TVM u(x_t,t,t)=v(x_t,t) boundary error exceeded 1e-12: ${report.tvmAudit.maxBoundaryErr}`);
  }
  if (report.tvmAudit.maxTermCompErr === null || Number(report.tvmAudit.maxTermCompErr) >= 1e-12) {
    failures.push(`TVM terminal composition residual exceeded 1e-12: ${report.tvmAudit.maxTermCompErr}`);
  }
  if (report.tvmAudit.maxTermVelResid === null || Number(report.tvmAudit.maxTermVelResid) >= 1e-12) {
    failures.push(`TVM terminal velocity consistency residual exceeded 1e-12: ${report.tvmAudit.maxTermVelResid}`);
  }
  if (report.tvmAudit.max1vs2NfeErr === null || Number(report.tvmAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`TVM 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.tvmAudit.max1vs2NfeErr}`);
  }
  if (report.tvmAudit.max1vsRK4Err === null || Number(report.tvmAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`TVM 1-NFE vs RK4 error exceeded 1e-5: ${report.tvmAudit.max1vsRK4Err}`);
  }
  if (report.tvmAudit.maxRoundTripErr === null || Number(report.tvmAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`TVM round-trip error exceeded 1e-12: ${report.tvmAudit.maxRoundTripErr}`);
  }
  if ((report.tvmAudit.meanDisp || 0) <= 0.1) {
    failures.push(`TVM displacement norm collapsed: ${report.tvmAudit.meanDisp}`);
  }
  if ((report.tvmAudit.tvmCapture1 || 0) < 72.0) {
    failures.push(`TVM 1-NFE multimodal capture below 72%: ${report.tvmAudit.tvmCapture1}%`);
  }
  if ((report.tvmAudit.tvmCapture2 || 0) <= (report.tvmAudit.tvmCapture1 || 0) || (report.tvmAudit.tvmCapture2 || 0) < 80.0) {
    failures.push(`TVM 2-NFE did not strictly improve over 1-NFE & reach >=80%: ${report.tvmAudit.tvmCapture1}% -> ${report.tvmAudit.tvmCapture2}%`);
  }
  if ((report.tvmAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`TVM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.tvmAudit.mmdGain1VsEuler}x`);
  }
  if ((report.tvmAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`TVM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.tvmAudit.mmdGain1VsInd}x`);
  }
  if ((report.tvmAudit.tvmGapGain || 0) < 10.0) {
    failures.push(`TVM terminal velocity consistency gain below 10x: ${report.tvmAudit.tvmGapGain}x`);
  }
  if ((report.tvmAudit.termX0Gain || 0) < 10.0) {
    failures.push(`TVM terminal endpoint consistency gain vs I-CFM below 10x: ${report.tvmAudit.termX0Gain}x`);
  }
  if (report.tvmAudit.weightL1TVM1 === null || report.tvmAudit.weightL1TVM1 > 0.12) {
    failures.push(`TVM 1-NFE weight L1 error exceeded 0.12: ${report.tvmAudit.weightL1TVM1}`);
  }
  if (report.tvmAudit.deltaEntropyTVM2Bits === null || report.tvmAudit.deltaEntropyTVM2Bits >= -0.5) {
    failures.push(`TVM 2-NFE flow did not contract entropy: ΔH2=${report.tvmAudit.deltaEntropyTVM2Bits}`);
  }
  if (!report.tvmAudit.flareQuarantined) {
    failures.push("TVM flare veto failed to quarantine invalid 0<=r<=s<=t order, alpha not in (0,1), sigma0<=0, bw<=0, batchSize<4, or NaN states!");
  }
  if (report.tvmAudit.syncStallMs !== 0) {
    failures.push(`TVM syncStallMs non-zero: ${report.tvmAudit.syncStallMs}`);
  }
  if (report.tvmAudit.postDestroySlabSum !== 0) {
    failures.push(`TVM destroy() did not zero-fill all slabs cleanly: sum=${report.tvmAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.phase751HygieneValid) {
    failures.push(`Phase 751 live NLG clause/bare-verb/KG hygiene probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase751Audit.clauseBoundaryConceptLeakCount > 0) {
    failures.push(`Clause-boundary concept/question leak detected ${report.semanticPhase751Audit.clauseBoundaryConceptLeakCount}x`);
  }
  if (report.semanticPhase751Audit.bareVerbNounLeakCount > 0) {
    failures.push(`Bare-verb promoted to countable noun leak detected ${report.semanticPhase751Audit.bareVerbNounLeakCount}x`);
  }
  if (report.semanticPhase751Audit.numeralSingleLetterKgLeakCount > 0) {
    failures.push(`Number/single-letter/bare-verb KG neighbor leak detected ${report.semanticPhase751Audit.numeralSingleLetterKgLeakCount}x`);
  }
  if (!report.labCard117ExactStatus.includes("TVM EXACT:")) {
    failures.push(`Card 117 TVM Exact click failed: "${report.labCard117ExactStatus}"`);
  }
  if (!report.labCard117ABStatus.includes("TVM A/B:")) {
    failures.push(`Card 117 1/2-NFE A/B click failed: "${report.labCard117ABStatus}"`);
  }
  if (!report.labCard117TermGapStatus.includes("TERM L_TVM:")) {
    failures.push(`Card 117 Terminal Gap click failed: "${report.labCard117TermGapStatus}"`);
  }
  if (!report.labCard117VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 117 TVM Veto click failed: "${report.labCard117VetoStatus}"`);
  }
  if (!report.labCard117SpeedStatus.includes("TVM SPEED:")) {
    failures.push(`Card 117 TVM Speed click failed: "${report.labCard117SpeedStatus}"`);
  }
  if (!report.ctmAudit.ctmMounted) failures.push("window.Octopus.ctm is not mounted!");
  if (report.ctmAudit.maxIdentityErr === null || Number(report.ctmAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`CTM s=t identity error exceeded 1e-12: ${report.ctmAudit.maxIdentityErr}`);
  }
  if (report.ctmAudit.maxScoreResid === null || Number(report.ctmAudit.maxScoreResid) >= 1e-12) {
    failures.push(`CTM DSM score consistency residual exceeded 1e-12: ${report.ctmAudit.maxScoreResid}`);
  }
  if (report.ctmAudit.maxSemigroupErr === null || Number(report.ctmAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`CTM any-to-any semigroup error exceeded 1e-12: ${report.ctmAudit.maxSemigroupErr}`);
  }
  if (report.ctmAudit.maxSoftConsErr === null || Number(report.ctmAudit.maxSoftConsErr) >= 1e-12) {
    failures.push(`CTM soft-consistency residual exceeded 1e-12: ${report.ctmAudit.maxSoftConsErr}`);
  }
  if (report.ctmAudit.max1vs2NfeErr === null || Number(report.ctmAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`CTM 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.ctmAudit.max1vs2NfeErr}`);
  }
  if (report.ctmAudit.max1vs3NfeErr === null || Number(report.ctmAudit.max1vs3NfeErr) >= 1e-12) {
    failures.push(`CTM 1-NFE vs 3-NFE parity error exceeded 1e-12: ${report.ctmAudit.max1vs3NfeErr}`);
  }
  if (report.ctmAudit.max1vsRK4Err === null || Number(report.ctmAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`CTM 1-NFE vs RK4 error exceeded 1e-5: ${report.ctmAudit.max1vsRK4Err}`);
  }
  if (report.ctmAudit.maxRoundTripErr === null || Number(report.ctmAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`CTM round-trip error exceeded 1e-12: ${report.ctmAudit.maxRoundTripErr}`);
  }
  if ((report.ctmAudit.meanDisp || 0) <= 0.1) {
    failures.push(`CTM displacement norm collapsed: ${report.ctmAudit.meanDisp}`);
  }
  if ((report.ctmAudit.ctmCapture1 || 0) < 72.0) {
    failures.push(`CTM 1-NFE multimodal capture below 72%: ${report.ctmAudit.ctmCapture1}%`);
  }
  if ((report.ctmAudit.ctmCapture2 || 0) <= (report.ctmAudit.ctmCapture1 || 0) || (report.ctmAudit.ctmCapture2 || 0) < 80.0) {
    failures.push(`CTM 2-NFE did not strictly improve over 1-NFE & reach >=80%: ${report.ctmAudit.ctmCapture1}% -> ${report.ctmAudit.ctmCapture2}%`);
  }
  if ((report.ctmAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`CTM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.ctmAudit.mmdGain1VsEuler}x`);
  }
  if ((report.ctmAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`CTM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.ctmAudit.mmdGain1VsInd}x`);
  }
  if ((report.ctmAudit.softGapGain || 0) < 10.0) {
    failures.push(`CTM clean-space soft-consistency gain below 10x: ${report.ctmAudit.softGapGain}x`);
  }
  if ((report.ctmAudit.semiGain || 0) < 10.0) {
    failures.push(`CTM semigroup composition gain vs I-CFM below 10x: ${report.ctmAudit.semiGain}x`);
  }
  if (report.ctmAudit.weightL1CTM1 === null || report.ctmAudit.weightL1CTM1 > 0.12) {
    failures.push(`CTM 1-NFE weight L1 error exceeded 0.12: ${report.ctmAudit.weightL1CTM1}`);
  }
  if (report.ctmAudit.deltaEntropyCTM2Bits === null || report.ctmAudit.deltaEntropyCTM2Bits >= -0.5) {
    failures.push(`CTM 2-NFE flow did not contract entropy: ΔH2=${report.ctmAudit.deltaEntropyCTM2Bits}`);
  }
  if (!report.ctmAudit.flareQuarantined) {
    failures.push("CTM flare veto failed to quarantine invalid 0<=s<=u<=t order, gammaHop not in [0,1), sigma0<=0, bw<=0, batchSize<4, or NaN states!");
  }
  if (report.ctmAudit.syncStallMs !== 0) {
    failures.push(`CTM syncStallMs non-zero: ${report.ctmAudit.syncStallMs}`);
  }
  if (report.ctmAudit.postDestroySlabSum !== 0) {
    failures.push(`CTM destroy() did not zero-fill all slabs cleanly: sum=${report.ctmAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.phase752HygieneValid) {
    failures.push(`Phase 752 live NLG verb/preposition/adjective/acronym probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase752Audit.verbPrepKgLeakCount > 0) {
    failures.push(`Verb/preposition KG leak detected ${report.semanticPhase752Audit.verbPrepKgLeakCount}x`);
  }
  if (report.semanticPhase752Audit.predAdjNounLeakCount > 0) {
    failures.push(`Predicate-adjective noun promotion leak detected ${report.semanticPhase752Audit.predAdjNounLeakCount}x`);
  }
  if (report.semanticPhase752Audit.opaqueAcronymLeakCount > 0) {
    failures.push(`Opaque unexpanded acronym leak detected ${report.semanticPhase752Audit.opaqueAcronymLeakCount}x`);
  }
  if (!report.labCard118ExactStatus.includes("CTM EXACT:")) {
    failures.push(`Card 118 CTM Exact click failed: "${report.labCard118ExactStatus}"`);
  }
  if (!report.labCard118ABStatus.includes("CTM A/B:")) {
    failures.push(`Card 118 1/2-NFE A/B click failed: "${report.labCard118ABStatus}"`);
  }
  if (!report.labCard118SoftGapStatus.includes("SOFT L_CTM:")) {
    failures.push(`Card 118 Soft Gap click failed: "${report.labCard118SoftGapStatus}"`);
  }
  if (!report.labCard118VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 118 CTM Veto click failed: "${report.labCard118VetoStatus}"`);
  }
  if (!report.labCard118SpeedStatus.includes("CTM SPEED:")) {
    failures.push(`Card 118 CTM Speed click failed: "${report.labCard118SpeedStatus}"`);
  }
  if (!report.pcmAudit.pcmMounted) failures.push("window.Octopus.pcm is not mounted!");
  if (report.pcmAudit.maxIdentityErr === null || Number(report.pcmAudit.maxIdentityErr) >= 1e-12) {
    failures.push(`PCM phase-edge identity error exceeded 1e-12: ${report.pcmAudit.maxIdentityErr}`);
  }
  if (report.pcmAudit.maxBoundaryTangentErr === null || Number(report.pcmAudit.maxBoundaryTangentErr) >= 1e-12) {
    failures.push(`PCM phase-edge tangent parity error exceeded 1e-12: ${report.pcmAudit.maxBoundaryTangentErr}`);
  }
  if (report.pcmAudit.maxPhaseConsErr === null || Number(report.pcmAudit.maxPhaseConsErr) >= 1e-12) {
    failures.push(`PCM intra-phase consistency residual exceeded 1e-12: ${report.pcmAudit.maxPhaseConsErr}`);
  }
  if (report.pcmAudit.max1vs2NfeErr === null || Number(report.pcmAudit.max1vs2NfeErr) >= 1e-12) {
    failures.push(`PCM 1-NFE vs 2-NFE parity error exceeded 1e-12: ${report.pcmAudit.max1vs2NfeErr}`);
  }
  if (report.pcmAudit.max1vs4PhaseErr === null || Number(report.pcmAudit.max1vs4PhaseErr) >= 1e-12) {
    failures.push(`PCM 1-NFE vs 4-Phase (M=4) parity error exceeded 1e-12: ${report.pcmAudit.max1vs4PhaseErr}`);
  }
  if (report.pcmAudit.max1vsRK4Err === null || Number(report.pcmAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`PCM 1-NFE vs RK4 error exceeded 1e-5: ${report.pcmAudit.max1vsRK4Err}`);
  }
  if (report.pcmAudit.maxRoundTripErr === null || Number(report.pcmAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`PCM round-trip error exceeded 1e-12: ${report.pcmAudit.maxRoundTripErr}`);
  }
  if ((report.pcmAudit.meanDisp || 0) <= 0.1) {
    failures.push(`PCM displacement norm collapsed: ${report.pcmAudit.meanDisp}`);
  }
  if ((report.pcmAudit.pcmCapture1 || 0) < 72.0) {
    failures.push(`PCM 1-NFE multimodal capture below 72%: ${report.pcmAudit.pcmCapture1}%`);
  }
  if ((report.pcmAudit.pcmCapture2 || 0) <= (report.pcmAudit.pcmCapture1 || 0) || (report.pcmAudit.pcmCapture2 || 0) < 80.0) {
    failures.push(`PCM 2-NFE did not strictly improve over 1-NFE & reach >=80%: ${report.pcmAudit.pcmCapture1}% -> ${report.pcmAudit.pcmCapture2}%`);
  }
  if ((report.pcmAudit.pcmCapture4 || 0) <= (report.pcmAudit.pcmCapture2 || 0) || (report.pcmAudit.pcmCapture4 || 0) < 90.0) {
    failures.push(`PCM 4-Phase (M=4) did not strictly improve over 2-NFE & reach >=90%: ${report.pcmAudit.pcmCapture2}% -> ${report.pcmAudit.pcmCapture4}%`);
  }
  if ((report.pcmAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`PCM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.pcmAudit.mmdGain1VsEuler}x`);
  }
  if ((report.pcmAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`PCM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.pcmAudit.mmdGain1VsInd}x`);
  }
  if ((report.pcmAudit.intraGain || 0) < 15.0) {
    failures.push(`PCM intra-phase boundary gain L_PCM below 15x: ${report.pcmAudit.intraGain}x`);
  }
  if ((report.pcmAudit.phaseCompGain || 0) < 10.0) {
    failures.push(`PCM multi-phase composition gain vs I-CFM below 10x: ${report.pcmAudit.phaseCompGain}x`);
  }
  if (report.pcmAudit.weightL1PCM1 === null || report.pcmAudit.weightL1PCM1 > 0.12) {
    failures.push(`PCM 1-NFE weight L1 error exceeded 0.12: ${report.pcmAudit.weightL1PCM1}`);
  }
  if (report.pcmAudit.deltaEntropyPCM4Bits === null || report.pcmAudit.deltaEntropyPCM4Bits >= -0.8) {
    failures.push(`PCM 4-Phase flow did not contract entropy: ΔH4=${report.pcmAudit.deltaEntropyPCM4Bits}`);
  }
  if (!report.pcmAudit.flareQuarantined) {
    failures.push("PCM flare veto failed to quarantine invalid phaseSchedule, phaseIndex, tTime, sigma0<=0, bw<=0, or NaN states!");
  }
  if (report.pcmAudit.syncStallMs !== 0) {
    failures.push(`PCM syncStallMs non-zero: ${report.pcmAudit.syncStallMs}`);
  }
  if (report.pcmAudit.postDestroySlabSum !== 0) {
    failures.push(`PCM destroy() did not zero-fill all slabs cleanly: sum=${report.pcmAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.phase753HygieneValid) {
    failures.push(`Phase 753 live NLG/QA/mass-noun hygiene probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase753Audit.bareVerbArticleLeakCount > 0) {
    failures.push(`Bare-verb article promotion leak detected ${report.semanticPhase753Audit.bareVerbArticleLeakCount}x`);
  }
  if (report.semanticPhase753Audit.massNounArticleLeakCount > 0) {
    failures.push(`Abstract mass-noun indefinite article leak detected ${report.semanticPhase753Audit.massNounArticleLeakCount}x`);
  }
  if (report.semanticPhase753Audit.vfsOrStructuralIdLeakCount > 0) {
    failures.push(`VFS/structural ID leak detected ${report.semanticPhase753Audit.vfsOrStructuralIdLeakCount}x`);
  }
  if (report.semanticPhase753Audit.offDomainProperNameOrAdjLeadCount > 0) {
    failures.push(`Off-domain proper-name or standalone adjective lead leak detected ${report.semanticPhase753Audit.offDomainProperNameOrAdjLeadCount}x`);
  }
  if (report.semanticPhase753Audit.ungrammaticalWhereDoesCount > 0) {
    failures.push(`Ungrammatical 'Where does ... inflectedVerb' QA question detected ${report.semanticPhase753Audit.ungrammaticalWhereDoesCount}x`);
  }
  if (report.semanticPhase753Audit.defineCausalityTopicDrift) {
    failures.push(`'Define causality and mechanism' suffered topic drift: "${report.semanticPhase753Audit.defineCausalityReply}"`);
  }
  if (!report.labCard119ExactStatus.includes("PCM EXACT:")) {
    failures.push(`Card 119 PCM Exact click failed: "${report.labCard119ExactStatus}"`);
  }
  if (!report.labCard119ABStatus.includes("PCM A/B:")) {
    failures.push(`Card 119 1/2/4-Phase A/B click failed: "${report.labCard119ABStatus}"`);
  }
  if (!report.labCard119PhaseGapStatus.includes("INTRA L_PCM:")) {
    failures.push(`Card 119 Intra L_PCM click failed: "${report.labCard119PhaseGapStatus}"`);
  }
  if (!report.labCard119VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 119 PCM Veto click failed: "${report.labCard119VetoStatus}"`);
  }
  if (!report.labCard119SpeedStatus.includes("PCM SPEED:")) {
    failures.push(`Card 119 PCM Speed click failed: "${report.labCard119SpeedStatus}"`);
  }
  if (!report.lfmAudit.lfmMounted) {
    failures.push("window.Octopus.lfm is not mounted!");
  }
  if (report.lfmAudit.maxBoundaryIdErr === null || Number(report.lfmAudit.maxBoundaryIdErr) >= 1e-12) {
    failures.push(`LFM boundary identity error exceeded 1e-12: ${report.lfmAudit.maxBoundaryIdErr}`);
  }
  if (report.lfmAudit.maxEdgeVelErr === null || Number(report.lfmAudit.maxEdgeVelErr) >= 1e-12) {
    failures.push(`LFM edge velocity parity error exceeded 1e-12: ${report.lfmAudit.maxEdgeVelErr}`);
  }
  if (report.lfmAudit.maxEulerLagAccErr === null || Number(report.lfmAudit.maxEulerLagAccErr) >= 1e-12) {
    failures.push(`LFM Eulerian-Lagrangian acceleration residual exceeded 1e-12: ${report.lfmAudit.maxEulerLagAccErr}`);
  }
  if ((report.lfmAudit.taylorCurvatureGain || 0) < 2.5) {
    failures.push(`LFM 2nd-order Taylor curvature gain below 2.5x: ${report.lfmAudit.taylorCurvatureGain}x`);
  }
  if (report.lfmAudit.maxSemigroupErr === null || Number(report.lfmAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`LFM semigroup error exceeded 1e-12: ${report.lfmAudit.maxSemigroupErr}`);
  }
  if (report.lfmAudit.max1vsRK4Err === null || Number(report.lfmAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`LFM 1-NFE vs RK4 error exceeded 1e-5: ${report.lfmAudit.max1vsRK4Err}`);
  }
  if (report.lfmAudit.maxRoundTripErr === null || Number(report.lfmAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`LFM round-trip error exceeded 1e-12: ${report.lfmAudit.maxRoundTripErr}`);
  }
  if ((report.lfmAudit.meanDisp || 0) <= 0.1) {
    failures.push(`LFM displacement norm collapsed: ${report.lfmAudit.meanDisp}`);
  }
  if ((report.lfmAudit.lfmCapture1 || 0) < 75.0) {
    failures.push(`LFM 1-NFE multimodal capture below 75%: ${report.lfmAudit.lfmCapture1}%`);
  }
  if ((report.lfmAudit.lfmCapture2 || 0) <= (report.lfmAudit.lfmCapture1 || 0) || (report.lfmAudit.lfmCapture2 || 0) < 84.0) {
    failures.push(`LFM 2-NFE did not strictly improve over 1-NFE & reach >=84%: ${report.lfmAudit.lfmCapture1}% -> ${report.lfmAudit.lfmCapture2}%`);
  }
  if ((report.lfmAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`LFM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.lfmAudit.mmdGain1VsEuler}x`);
  }
  if ((report.lfmAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`LFM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.lfmAudit.mmdGain1VsInd}x`);
  }
  if ((report.lfmAudit.curvGain || 0) < 15.0) {
    failures.push(`LFM curvature invariance gain L_curv below 15x: ${report.lfmAudit.curvGain}x`);
  }
  if ((report.lfmAudit.semiGain || 0) < 10.0) {
    failures.push(`LFM semigroup composition gain vs I-CFM below 10x: ${report.lfmAudit.semiGain}x`);
  }
  if (report.lfmAudit.weightL1LFM1 === null || report.lfmAudit.weightL1LFM1 > 0.12) {
    failures.push(`LFM 1-NFE weight L1 error exceeded 0.12: ${report.lfmAudit.weightL1LFM1}`);
  }
  if (report.lfmAudit.deltaEntropyLFM2Bits === null || report.lfmAudit.deltaEntropyLFM2Bits >= -0.5) {
    failures.push(`LFM 2-NFE flow did not contract entropy: ΔH2=${report.lfmAudit.deltaEntropyLFM2Bits}`);
  }
  if (!report.lfmAudit.flareQuarantined) {
    failures.push("LFM flare veto failed to quarantine invalid sTime>tTime, curvatureScale, singular Jacobian, sigma0<=0, bw<=0, or NaN states!");
  }
  if (report.lfmAudit.syncStallMs !== 0) {
    failures.push(`LFM syncStallMs non-zero: ${report.lfmAudit.syncStallMs}`);
  }
  if (report.lfmAudit.postDestroySlabSum !== 0) {
    failures.push(`LFM destroy() did not zero-fill all slabs cleanly: sum=${report.lfmAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.phase754HygieneValid) {
    failures.push(`Phase 754 live NLG/Goal/sparse-reply hygiene probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase754Audit.bareVerbVagueGoalLeakCount > 0) {
    failures.push(`Bare-verb or vague-singleton leak detected ${report.semanticPhase754Audit.bareVerbVagueGoalLeakCount}x`);
  }
  if (report.semanticPhase754Audit.offDomainLexicalLeakCount > 0) {
    failures.push(`Off-domain lexical leak (anima/blizzard/router/devsecops/etc.) detected ${report.semanticPhase754Audit.offDomainLexicalLeakCount}x`);
  }
  if (report.semanticPhase754Audit.consistencyFlowIsStub) {
    failures.push(`'Explain continuous consistency flow...' returned 1-sentence stub (${report.semanticPhase754Audit.consistencyFlowSentenceCount} sent): "${report.semanticPhase754Audit.consistencyFlowReply}"`);
  }
  if (!report.labCard120ExactStatus.includes("LFM EXACT:")) {
    failures.push(`Card 120 LFM Exact click failed: "${report.labCard120ExactStatus}"`);
  }
  if (!report.labCard120ABStatus.includes("LFM A/B:")) {
    failures.push(`Card 120 1/2N A/B click failed: "${report.labCard120ABStatus}"`);
  }
  if (!report.labCard120CurvGapStatus.includes("CURV L_LFM:")) {
    failures.push(`Card 120 Curv Gap click failed: "${report.labCard120CurvGapStatus}"`);
  }
  if (!report.labCard120VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 120 LFM Veto click failed: "${report.labCard120VetoStatus}"`);
  }
  if (!report.labCard120SpeedStatus.includes("LFM SPEED:")) {
    failures.push(`Card 120 LFM Speed click failed: "${report.labCard120SpeedStatus}"`);
  }
  if (!report.amAudit.amMounted) {
    failures.push("window.Octopus.am is not mounted!");
  }
  if (report.amAudit.maxBoundaryIdErr === null || Number(report.amAudit.maxBoundaryIdErr) >= 1e-12) {
    failures.push(`AM boundary identity error exceeded 1e-12: ${report.amAudit.maxBoundaryIdErr}`);
  }
  if (report.amAudit.maxTermCostateErr === null || Number(report.amAudit.maxTermCostateErr) >= 1e-12) {
    failures.push(`AM terminal costate boundary error exceeded 1e-12: ${report.amAudit.maxTermCostateErr}`);
  }
  if (report.amAudit.maxAdjointMatchErr === null || Number(report.amAudit.maxAdjointMatchErr) >= 1e-12) {
    failures.push(`AM Pontryagin adjoint velocity identity error exceeded 1e-12: ${report.amAudit.maxAdjointMatchErr}`);
  }
  if (report.amAudit.maxAdjointOdeErr === null || Number(report.amAudit.maxAdjointOdeErr) >= 1e-6) {
    failures.push(`AM backward costate ODE residual exceeded 1e-6: ${report.amAudit.maxAdjointOdeErr}`);
  }
  if (report.amAudit.maxSemigroupErr === null || Number(report.amAudit.maxSemigroupErr) >= 1e-12) {
    failures.push(`AM semigroup error exceeded 1e-12: ${report.amAudit.maxSemigroupErr}`);
  }
  if (report.amAudit.max1vsRK4Err === null || Number(report.amAudit.max1vsRK4Err) >= 1e-5) {
    failures.push(`AM 1-NFE vs RK4 error exceeded 1e-5: ${report.amAudit.max1vsRK4Err}`);
  }
  if (report.amAudit.maxRoundTripErr === null || Number(report.amAudit.maxRoundTripErr) >= 1e-12) {
    failures.push(`AM round-trip error exceeded 1e-12: ${report.amAudit.maxRoundTripErr}`);
  }
  if ((report.amAudit.meanDisp || 0) <= 0.1) {
    failures.push(`AM displacement norm collapsed: ${report.amAudit.meanDisp}`);
  }
  if ((report.amAudit.amCapture1 || 0) < 75.0) {
    failures.push(`AM 1-NFE multimodal capture below 75%: ${report.amAudit.amCapture1}%`);
  }
  if ((report.amAudit.amCapture2 || 0) <= (report.amAudit.amCapture1 || 0) || (report.amAudit.amCapture2 || 0) < 82.0) {
    failures.push(`AM 2-NFE did not strictly improve over 1-NFE & reach >=82%: ${report.amAudit.amCapture1}% -> ${report.amAudit.amCapture2}%`);
  }
  if ((report.amAudit.mmdGain1VsEuler || 0) < 15.0) {
    failures.push(`AM 1-NFE MMD^2 gain vs Euler-1 below 15x: ${report.amAudit.mmdGain1VsEuler}x`);
  }
  if ((report.amAudit.mmdGain1VsInd || 0) < 15.0) {
    failures.push(`AM 1-NFE MMD^2 gain vs I-CFM-1 below 15x: ${report.amAudit.mmdGain1VsInd}x`);
  }
  if ((report.amAudit.actionGain || 0) < 15.0) {
    failures.push(`AM Pontryagin action optimality gain L_AM below 15x: ${report.amAudit.actionGain}x`);
  }
  if ((report.amAudit.semiGain || 0) < 10.0) {
    failures.push(`AM semigroup composition gain vs I-CFM below 10x: ${report.amAudit.semiGain}x`);
  }
  if (report.amAudit.weightL1AM1 === null || report.amAudit.weightL1AM1 > 0.12) {
    failures.push(`AM 1-NFE weight L1 error exceeded 0.12: ${report.amAudit.weightL1AM1}`);
  }
  if (report.amAudit.deltaEntropyAM2Bits === null || report.amAudit.deltaEntropyAM2Bits >= -0.5) {
    failures.push(`AM 2-NFE flow did not contract entropy: ΔH2=${report.amAudit.deltaEntropyAM2Bits}`);
  }
  if (!report.amAudit.flareQuarantined) {
    failures.push("AM flare veto failed to quarantine invalid sTime>tTime, adjointGain, exploding costate, sigma0<=0, bw<=0, or NaN states!");
  }
  if (report.amAudit.syncStallMs !== 0) {
    failures.push(`AM syncStallMs non-zero: ${report.amAudit.syncStallMs}`);
  }
  if (report.amAudit.postDestroySlabSum !== 0) {
    failures.push(`AM destroy() did not zero-fill all slabs cleanly: sum=${report.amAudit.postDestroySlabSum}`);
  }
  if (!report.semanticPhase747Audit.liveNlgModuleProbes?.phase755HygieneValid) {
    failures.push(`Phase 755 live NLG bio/physics leak, stem echo & vague goal hygiene probe failed: ${JSON.stringify(report.semanticPhase747Audit.liveNlgModuleProbes)}`);
  }
  if (report.semanticPhase755Audit.bioPhysicsKgLeakCount > 0) {
    failures.push(`Bio/physics KG leak (mycorrhiza/synteny/acoustics/etc.) detected ${report.semanticPhase755Audit.bioPhysicsKgLeakCount}x`);
  }
  if (report.semanticPhase755Audit.stemEchoLeakCount > 0) {
    failures.push(`Cognate stem echo (e.g. 'intrinsically ... intrinsic') detected ${report.semanticPhase755Audit.stemEchoLeakCount}x`);
  }
  if (report.semanticPhase755Audit.vagueGoalLeakCount > 0) {
    failures.push(`Vague goal or 'Proposing goal:' wrapper leak detected ${report.semanticPhase755Audit.vagueGoalLeakCount}x`);
  }
  if (!report.labCard121ExactStatus.includes("AM EXACT:")) {
    failures.push(`Card 121 AM Exact click failed: "${report.labCard121ExactStatus}"`);
  }
  if (!report.labCard121ABStatus.includes("AM A/B:")) {
    failures.push(`Card 121 1/2N A/B click failed: "${report.labCard121ABStatus}"`);
  }
  if (!report.labCard121ActionGapStatus.includes("ACT L_AM:")) {
    failures.push(`Card 121 Action Gap click failed: "${report.labCard121ActionGapStatus}"`);
  }
  if (!report.labCard121VetoStatus.includes("500/500 FLARES")) {
    failures.push(`Card 121 AM Veto click failed: "${report.labCard121VetoStatus}"`);
  }
  if (!report.labCard121SpeedStatus.includes("AM SPEED:")) {
    failures.push(`Card 121 AM Speed click failed: "${report.labCard121SpeedStatus}"`);
  }
  if (!report.socmAudit.socmMounted) failures.push("window.Octopus.socm is not mounted!");
  if ((report.socmAudit.socmCapture2 || 0) < 85.0) {
    failures.push(`SOCM 2-NFE capture below 85%: ${report.socmAudit.socmCapture2}%`);
  }
  if (!report.socmAudit.flareQuarantined || report.socmAudit.syncStallMs !== 0 || report.socmAudit.postDestroySlabSum !== 0) {
    failures.push(`SOCM veto/stall/zero-fill check failed: ${JSON.stringify(report.socmAudit)}`);
  }
  if (!report.labCard122ExactStatus.includes("SOCM EXACT:") || !report.labCard122ABStatus.includes("SOCM A/B:") || !report.labCard122CtrlStatus.includes("CTRL CV:") || !report.labCard122VetoStatus.includes("500/500 FLARES") || !report.labCard122SpeedStatus.includes("SOCM SPEED:")) {
    failures.push(`Card 122 SOCM interactive buttons failed: ${report.labCard122ExactStatus} | ${report.labCard122ABStatus} | ${report.labCard122CtrlStatus}`);
  }
  if (!report.mdlfAudit.mdlfMounted) failures.push("window.Octopus.mdlf is not mounted!");
  if (report.mdlfAudit.maxBregmanErr === null || Number(report.mdlfAudit.maxBregmanErr) >= 1e-13) {
    failures.push(`MDLF Bregman 3-pt identity residual exceeded 1e-13: ${report.mdlfAudit.maxBregmanErr}`);
  }
  if (report.mdlfAudit.maxLyapunovFdErr === null || Number(report.mdlfAudit.maxLyapunovFdErr) >= 1e-8) {
    failures.push(`MDLF De Bruijn Lyapunov FD residual exceeded 1e-8: ${report.mdlfAudit.maxLyapunovFdErr}`);
  }
  if ((report.mdlfAudit.mdlfCapture1 || 0) < 90.0 || (report.mdlfAudit.mdlfCapture2 || 0) < 95.0) {
    failures.push(`MDLF 1/2-NFE capture below threshold: ${report.mdlfAudit.mdlfCapture1}% -> ${report.mdlfAudit.mdlfCapture2}%`);
  }
  if (report.mdlfAudit.mdlfLyapViolations !== 0 || report.mdlfAudit.wisdomRegressionsMdlf !== 0) {
    failures.push(`MDLF contradiction-burst had violations: viol=${report.mdlfAudit.mdlfLyapViolations}, reg=${report.mdlfAudit.wisdomRegressionsMdlf}`);
  }
  if (!report.mdlfAudit.flareQuarantined || report.mdlfAudit.syncStallMs !== 0 || report.mdlfAudit.postDestroySlabSum !== 0) {
    failures.push(`MDLF veto/stall/zero-fill check failed: ${JSON.stringify(report.mdlfAudit)}`);
  }
  if (report.mdlfAudit.meanUs === null || report.mdlfAudit.meanUs >= 35.0) {
    failures.push(`MDLF 50k speed exceeded 35 us/op: ${report.mdlfAudit.meanUs}`);
  }
  if (report.wisdomContradictionAudit.antiNegFalsePositives > 0) {
    failures.push(`Negated axioms falsely quarantined: ${report.wisdomContradictionAudit.antiNegFalsePositives}`);
  }
  if (!report.wisdomContradictionAudit.wisdomSynchronized || !report.wisdomContradictionAudit.shiftedEvidenceResynthesized) {
    failures.push(`Wisdom synchronization or confidence-shift re-synthesis failed: ${JSON.stringify(report.wisdomContradictionAudit)}`);
  }
  if (report.wisdomContradictionAudit.scaffoldEdgeLeakCount > 0) {
    failures.push(`Leaked WordNet scaffold edge prose (semantic prototype/synonymous octet) ${report.wisdomContradictionAudit.scaffoldEdgeLeakCount}x`);
  }
  if (!report.labCard123ExactStatus.includes("MDLF EXACT:") || !report.labCard123ABStatus.includes("MDLF A/B:") || !report.labCard123WisdomStatus.includes("WISDOM 20C:") || !report.labCard123VetoStatus.includes("500/500 FLARES") || !report.labCard123SpeedStatus.includes("MDLF SPEED:")) {
    failures.push(`Card 123 MDLF interactive buttons failed: ${report.labCard123ExactStatus} | ${report.labCard123ABStatus} | ${report.labCard123WisdomStatus}`);
  }
  if (failures.length > 0) {
    console.error("\n=== AUDIT INVARIANT FAILURES ===\n" + failures.join("\n"));
    process.exit(1);
  }
  console.log("\n=== ALL LIVE BROWSER COGNITIVE AUDIT INVARIANTS PASSED ===");
}

runLiveBrowserAudit().catch((err) => {
  console.error("Browser audit failed:", err);
  process.exit(1);
});
