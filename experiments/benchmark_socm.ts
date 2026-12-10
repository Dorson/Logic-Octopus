/**
 * Phase 756 External 4-Gate Quantitative Benchmark:
 * Stochastic Optimal Control Flow Matching (SOCM) — Cole-Hopf / HJB Optimal Feedback Control Flow.
 *
 * Proves all 4 gates in isolated execution before UI/browser certification:
 *  - Gate 1: Analytic Shifted 2D Gaussian Cole-Hopf / HJB Parity:
 *            Verifies X(x, tau, tau) = x, terminal Cole-Hopf value boundary V(x, 1) = h(x),
 *            HJB PDE residual |dV/dtau + (sigma0^2/2) Delta V - (sigma0^2/2) |grad V|^2| = 0,
 *            Chapman-Kolmogorov stochastic kernel semigroup parity (0 -> 0.45 -> 1.0 vs 0 -> 1.0),
 *            controlled Euler-Maruyama SDE target Mean/Var convergence,
 *            and Girsanov control-variate MSE reduction vs uncentered path-integral estimator.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE Asymmetric 4-Mode GMM Transport A/B:
 *            SOCM Controlled Flow Map vs Uncontrolled Base Diffusion vs Naive Euler Control.
 *            Measures 1/2-NFE mode capture, RBF MMD^2 gains, control-consistency loss L_SOCM vs Euler,
 *            semigroup defect L_semi vs Euler, weight L1 error, and ΔH entropy contraction.
 *  - Gate 3: Adversarial Pre-Solve Spec & Control Veto:
 *            Rejects invalid dim/batchSize/nfe, out-of-range tauStart/tauEnd, inverted tauEnd < tauStart,
 *            invalid controlReg, non-positive sigma0/bandwidth, singular/non-finite control vectors,
 *            collapsed variances, unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array SOCM Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

import {
  DEFAULT_SOCM_SPEC,
  validateSocmSpec,
  differentialEntropy1DSocm,
  StochasticOptimalControlFlowEngine,
} from "../src/cognition/StochasticOptimalControlFlowEngine.js";

function runGate1AnalyticGaussianSOCM(engine: StochasticOptimalControlFlowEngine): void {
  const r = engine.verifyGaussianSOCMExact({
    seed: 2026756,
    muX: -1.5,
    muY: 1.25,
    sigma1: DEFAULT_SOCM_SPEC.sigma1,
    sigma0: DEFAULT_SOCM_SPEC.sigma0,
    probeCount: DEFAULT_SOCM_SPEC.probeCount,
  });

  console.log(
    `[Gate 1 Analytic Gaussian SOCM / Cole-Hopf HJB Parity (${r.probeCount} probes)]\n` +
      `  BoundaryId=${r.maxBoundaryIdErr.toExponential(2)}, TermVal=${r.maxTermValErr.toExponential(2)}, HJBRes=${r.maxHjbResErr.toExponential(2)}\n` +
      `  SemigroupMean=${r.maxSemigroupMeanErr.toExponential(2)}, SemigroupVar=${r.maxSemigroupVarErr.toExponential(2)}, SDEStep=${r.maxSdeStepErr.toExponential(2)}\n` +
      `  Mean=(${r.estMeanX}, ${r.estMeanY}) err=${r.meanErr}, Var=${r.estVarPerAxis} vs ${r.exactVarPerAxis} (err=${r.varErr}), Disp=${r.meanDisp}\n` +
      `  ControlVariate MSE: Raw=${r.mcNoCvMSE} vs CV=${r.mcCvMSE} (Gain=${r.cvVarianceGain}x)`
  );

  if (r.maxBoundaryIdErr >= 1e-12) throw new Error(`Gate 1 boundary identity error >= 1e-12: ${r.maxBoundaryIdErr}`);
  if (r.maxTermValErr >= 1e-12) throw new Error(`Gate 1 terminal value boundary error >= 1e-12: ${r.maxTermValErr}`);
  if (r.maxHjbResErr >= 1e-12) throw new Error(`Gate 1 HJB PDE residual >= 1e-12: ${r.maxHjbResErr}`);
  if (r.maxSemigroupMeanErr >= 1e-12) throw new Error(`Gate 1 semigroup mean error >= 1e-12: ${r.maxSemigroupMeanErr}`);
  if (r.maxSemigroupVarErr >= 1e-12) throw new Error(`Gate 1 semigroup variance error >= 1e-12: ${r.maxSemigroupVarErr}`);
  if (r.maxSdeStepErr >= 1e-12) throw new Error(`Gate 1 SDE exact kernel std error >= 1e-12: ${r.maxSdeStepErr}`);
  if (r.meanErr >= 0.08) throw new Error(`Gate 1 SDE empirical mean error >= 0.08: ${r.meanErr}`);
  if (r.varErr >= 0.04) throw new Error(`Gate 1 SDE empirical variance error >= 0.04: ${r.varErr}`);
  if (r.meanDisp <= 0.5) throw new Error(`Gate 1 trajectory displacement collapsed: ${r.meanDisp}`);
  if (r.cvVarianceGain < 5.0) throw new Error(`Gate 1 Girsanov control-variate MSE gain < 5x: ${r.cvVarianceGain}x`);
}

function runGate2SOCMGMMAB(engine: StochasticOptimalControlFlowEngine): void {
  const r = engine.evaluateControlVarianceGap({
    seed: 2026756,
    batchSize: DEFAULT_SOCM_SPEC.batchSize,
    nParticles: DEFAULT_SOCM_SPEC.nParticlesAB,
    h0: DEFAULT_SOCM_SPEC.h0,
    h1: DEFAULT_SOCM_SPEC.h1,
    ridge: DEFAULT_SOCM_SPEC.ridge,
    sigma0: DEFAULT_SOCM_SPEC.sigma0,
  });

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM SOCM A/B]\n` +
      `  1-NFE: SOCM=${r.socmCapture1}% (MMD2=${r.socmMMD2_1}, W_L1=${r.weightL1SOCM1}) vs Base1=${r.baseCapture1}% (${r.mmdGain1VsBase}x) vs Euler1=${r.eulerCapture1}% (${r.mmdGain1VsEuler}x)\n` +
      `  2-NFE: SOCM=${r.socmCapture2}% (MMD2=${r.socmMMD2_2}, W_L1=${r.weightL1SOCM2}) vs Base2=${r.baseCapture2}% (${r.mmdGain2VsBase}x) vs Euler2=${r.eulerCapture2}% (${r.mmdGain2VsEuler}x)\n` +
      `  Action & Semigroup: L_SOCM=${r.lSocmAction} vs Euler=${r.lEulerAction} (CtrlGain=${r.ctrlGain}x), L_semi=${r.lSemiSocm} vs Euler=${r.lSemiEuler} (SemiGain=${r.semiGain}x), CV=${r.cvVarianceGain}x, dH1=${r.deltaEntropySOCM1Bits}b, dH2=${r.deltaEntropySOCM2Bits}b`
  );

  if (r.socmCapture1 < 75.0) throw new Error(`Gate 2 SOCM 1-NFE capture below 75%: ${r.socmCapture1}%`);
  if (r.socmCapture2 <= r.socmCapture1 || r.socmCapture2 < 82.0) {
    throw new Error(`Gate 2 SOCM 2-NFE did not strictly improve & reach >=82%: ${r.socmCapture1}% -> ${r.socmCapture2}%`);
  }
  if (r.mmdGain1VsBase < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs Base below 15x: ${r.mmdGain1VsBase}x`);
  if (r.mmdGain1VsEuler < 10.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs Euler below 10x: ${r.mmdGain1VsEuler}x`);
  if (r.ctrlGain < 10.0) throw new Error(`Gate 2 SOCM control-action optimality gain below 10x: ${r.ctrlGain}x`);
  if (r.semiGain < 5.0) throw new Error(`Gate 2 SOCM semigroup gain below 5x: ${r.semiGain}x`);
  if (r.weightL1SOCM1 > 0.12) throw new Error(`Gate 2 1-NFE mode weight L1 error > 0.12: ${r.weightL1SOCM1}`);
  if (r.deltaEntropySOCM2Bits >= -0.5) throw new Error(`Gate 2 SOCM 2-NFE did not contract entropy sufficiently: dH2=${r.deltaEntropySOCM2Bits}b`);
}

function runGate3AdversarialSOCMVeto(engine: StochasticOptimalControlFlowEngine): void {
  const r = engine.quarantineFlare({ trials: 500 });
  const directInvalid = validateSocmSpec({
    dim: 0,
    batchSize: 2,
    nfe: 0,
    tauStart: 0.9,
    tauEnd: 0.2,
    controlReg: -1,
    sigma0: 0,
    bandwidth: 0,
    weights: new Float64Array([0.5, 0.5]),
    variances: new Float64Array([0.1, 0.0]),
  });
  const emptyEntropy = differentialEntropy1DSocm(new Float64Array(4), 4);
  if (emptyEntropy < 0) throw new Error("Invalid entropy baseline");

  console.log(
    `[Gate 3 Adversarial SOCM Veto] Quarantined=${r.vetoes}/${r.trials} in ${r.elapsedMs.toFixed(3)}ms, dH=${r.deltaEntropyBits}b, syncStallMs=${r.syncStallMs}, sampleReason=${directInvalid.reason}`
  );
  if (!r.quarantined || r.vetoes !== 500) throw new Error(`Gate 3 failed to quarantine all 500 adversarial specs: ${r.vetoes}`);
  if (r.elapsedMs >= 5.0) throw new Error(`Gate 3 veto exceeded 5.0ms budget: ${r.elapsedMs.toFixed(3)}ms`);
  if (r.deltaEntropyBits >= -0.8) throw new Error(`Gate 3 entropy contraction insufficient: ${r.deltaEntropyBits}b`);
  if (r.syncStallMs !== 0) throw new Error(`Gate 3 non-zero stall: ${r.syncStallMs}`);
}

function runGate4SpeedAndZeroFill(engine: StochasticOptimalControlFlowEngine): void {
  const sp = engine.benchmarkStepSpeed({ iterations: 50000, seed: 7565000 });
  engine.destroy();
  const postZeroFillAbsSum = engine.getSlabAbsSum();

  console.log(
    `[Gate 4 SOCM Eval Speed & Zero-Fill] ${sp.iterations} evals in ${sp.elapsedMs}ms -> ${sp.meanUs} us/op (checksum=${sp.checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (sp.meanUs >= 35.0) throw new Error(`Gate 4 SOCM speed exceeded 35 us/op: ${sp.meanUs} us/op`);
  if (postZeroFillAbsSum !== 0) throw new Error(`Gate 4 zeroFill residual non-zero: ${postZeroFillAbsSum}`);
}

console.log("=== PHASE 756 EXTERNAL 4-GATE BENCHMARK: STOCHASTIC OPTIMAL CONTROL FLOW MATCHING (SOCM) ===");
const engine = new StochasticOptimalControlFlowEngine();
runGate1AnalyticGaussianSOCM(engine);
runGate2SOCMGMMAB(engine);
runGate3AdversarialSOCMVeto(engine);
runGate4SpeedAndZeroFill(engine);
console.log("=== PHASE 756 BENCHMARK ALL 4 GATES PASSED ===");
