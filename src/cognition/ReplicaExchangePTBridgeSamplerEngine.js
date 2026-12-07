import { bus } from "../bus.js";

/**
 * Validates Parallel-Tempering Replica-Exchange HMC configuration and gradient buffers.
 * Quarantines non-monotonic / inverted temperature ladders, non-positive inverse temperatures,
 * non-unit cold rung (betas[0] != 1.0), invalid Leapfrog step sizes, and NaN/Inf state/gradients pre-solve.
 */
export function validatePTSpec(M, D, betas, q, grad, eps = 0.22) {
  if (!Number.isInteger(M) || M < 2 || M > 32) return false;
  if (!Number.isInteger(D) || D < 1 || D > 16) return false;
  if (!Number.isFinite(eps) || eps <= 1e-9 || eps > 2.5) return false;
  if (!betas || betas.length < M || !q || q.length < M * D || !grad || grad.length < M * D) {
    return false;
  }
  if (!Number.isFinite(betas[0]) || Math.abs(betas[0] - 1.0) > 1e-9) return false;
  for (let m = 0; m < M; m++) {
    const b = betas[m];
    if (!Number.isFinite(b) || b <= 0.0 || b > 1.0) return false;
    if (m > 0 && b >= betas[m - 1]) return false;
  }
  for (let i = 0; i < M * D; i++) {
    if (!Number.isFinite(q[i]) || !Number.isFinite(grad[i])) return false;
  }
  return true;
}

export function logSumExp2PT(a, b) {
  const m = a > b ? a : b;
  return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
}

/**
 * Meng-Wong (1996) optimal iterative Bridge Sampling marginal log-evidence estimator.
 * Uses symmetric ratio recursion on pre-allocated Float64Array buffers with zero heap allocation.
 */
export function computeMengWongBridgeLogZ(
  logPostSamples,
  logRefOnPost,
  nPost,
  logPostOnRef,
  logRefOnRef,
  nRef,
  workPostRatio,
  workRefRatio,
  maxIters = 40
) {
  const s1 = nPost / (nPost + nRef);
  const s2 = nRef / (nPost + nRef);

  let sumShift = 0.0;
  for (let j = 0; j < nPost; j++) {
    const lr = logPostSamples[j] - logRefOnPost[j];
    workPostRatio[j] = lr;
    sumShift += lr;
  }
  for (let i = 0; i < nRef; i++) {
    const lr = logPostOnRef[i] - logRefOnRef[i];
    workRefRatio[i] = lr;
    sumShift += lr;
  }
  const cShift = sumShift / (nPost + nRef);

  for (let j = 0; j < nPost; j++) {
    workPostRatio[j] = Math.exp(Math.max(-60.0, Math.min(60.0, workPostRatio[j] - cShift)));
  }
  for (let i = 0; i < nRef; i++) {
    workRefRatio[i] = Math.exp(Math.max(-60.0, Math.min(60.0, workRefRatio[i] - cShift)));
  }

  let r = 1.0;
  let relChange = 1.0;
  let iters = 0;
  for (let it = 0; it < maxIters; it++) {
    iters = it + 1;
    let numSum = 0.0;
    for (let i = 0; i < nRef; i++) {
      const li = workRefRatio[i];
      numSum += li / (s1 * li + s2 * r);
    }
    let denSum = 0.0;
    for (let j = 0; j < nPost; j++) {
      const lj = workPostRatio[j];
      denSum += 1.0 / (s1 * lj + s2 * r);
    }
    const rNext = (numSum / nRef) / Math.max(1e-300, denSum / nPost);
    relChange = Math.abs(rNext - r) / Math.max(1e-12, r);
    r = rNext;
    if (relChange < 1e-10) break;
  }

  return {
    logZ: cShift + Math.log(Math.max(1e-300, r)),
    iters,
    relChange
  };
}

export function differentialEntropy1DPT(samples, count, lo = -12.0, hi = 12.0, bins = 48, histScratch = null) {
  const hist = histScratch || new Int32Array(bins);
  hist.fill(0, 0, bins);
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;

  for (let i = 0; i < count; i++) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    hist[idx]++;
  }

  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (hist[b] > 0) {
      const p = hist[b] / count;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

export function computeESS1DPT(samples, n) {
  if (n < 4) return n;
  let mean = 0.0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;
  let c0 = 0.0;
  for (let i = 0; i < n; i++) {
    const d = samples[i] - mean;
    c0 += d * d;
  }
  c0 /= n;
  if (c0 < 1e-15) return 1.0;

  let tau = 1.0;
  const maxLag = Math.min(Math.floor(n / 3), 240);
  for (let lag = 1; lag < maxLag; lag++) {
    let ck = 0.0;
    const m = n - lag;
    for (let i = 0; i < m; i++) {
      ck += (samples[i] - mean) * (samples[i + lag] - mean);
    }
    const rho = ck / (n * c0);
    if (rho <= 0.0) break;
    tau += 2.0 * rho;
  }
  return Math.max(1.0, Math.min(n, n / tau));
}

class DeterministicRNGPT {
  constructor(seed = 2026726) {
    this.initialSeed = seed >>> 0;
    this.state = this.initialSeed;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    this.state = (Math.imul(1664525, this.state) + 1013904223) >>> 0;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, this.state / 0x100000000));
  }

  nextGaussian() {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  reset() {
    this.state = this.initialSeed;
    this.hasSpare = false;
    this.spare = 0.0;
  }
}

/**
 * Flat zero-allocation typed slab solver for Non-Reversible Even-Odd Parallel-Tempering HMC
 * and Meng-Wong Bridge Sampling marginal log-evidence estimation.
 */
export class FlatReplicaExchangePTSolver {
  constructor(M = 8, D = 2, maxSamples = 4096) {
    this.M = M;
    this.D = D;
    this.maxSamples = maxSamples;

    const totalDim = M * D;
    this.betas = new Float64Array(M);
    this.epsArr = new Float64Array(M);
    this.q = new Float64Array(totalDim);
    this.qProp = new Float64Array(totalDim);
    this.pProp = new Float64Array(totalDim);
    this.grad = new Float64Array(totalDim);
    this.uEnergy = new Float64Array(M);

    // Pre-allocated cold sample & Meng-Wong Bridge scratch buffers
    this.coldX = new Float64Array(maxSamples);
    this.coldY = new Float64Array(maxSamples);
    this.coldNegLogPi = new Float64Array(maxSamples);
    this.logRefOnPost = new Float64Array(maxSamples);
    this.logPostOnRef = new Float64Array(maxSamples);
    this.logRefOnRef = new Float64Array(maxSamples);
    this.workPostRatio = new Float64Array(maxSamples);
    this.workRefRatio = new Float64Array(maxSamples);
    this.priorSamples = new Float64Array(maxSamples);

    // Scratch vector for standalone reversibility & validation
    this.qRev = new Float64Array(D);
    this.pRev = new Float64Array(D);
    this.gRev = new Float64Array(D);
    this.qInit = new Float64Array(D);
    this.pInit = new Float64Array(D);

    // Integer arenas: replica index permutation, origin tags (+1 cold, -1 hot), histogram, telemetry
    this.replicaAtTemp = new Int32Array(M);
    this.originFlag = new Int32Array(M);
    this.histBins = new Int32Array(48);
    // metaInts[0]=roundTrips, [1]=swapAccepts, [2]=swapAttempts, [3]=vetoes, [4]=hmcAccepts, [5]=hmcProposals
    this.metaInts = new Int32Array(6);

    this.reset();
  }

  evalDoubleWellTarget(q0, q1, mu = 3.5, sx = 0.45, sy = 0.65, gradOut = null, gradOffset = 0) {
    const invSx2 = 1.0 / (sx * sx);
    const invSy2 = 1.0 / (sy * sy);
    const dxNeg = q0 + mu;
    const dxPos = q0 - mu;
    const logK1 = -0.5 * (dxNeg * dxNeg * invSx2 + q1 * q1 * invSy2);
    const logK2 = -0.5 * (dxPos * dxPos * invSx2 + q1 * q1 * invSy2);
    const logMix = logSumExp2PT(logK1, logK2) - Math.LN2;

    if (gradOut) {
      const maxLog = logK1 > logK2 ? logK1 : logK2;
      const w1 = Math.exp(logK1 - maxLog);
      const w2 = Math.exp(logK2 - maxLog);
      const wSum = w1 + w2;
      const p1 = w1 / wSum;
      const p2 = w2 / wSum;
      gradOut[gradOffset] = (p1 * dxNeg + p2 * dxPos) * invSx2;
      gradOut[gradOffset + 1] = q1 * invSy2;
    }
    return -logMix;
  }

  initLadder(mu = 3.5, sx = 0.45, sy = 0.65, betaMin = 0.02, baseEps = 0.22, rng = null) {
    const M = this.M;
    for (let m = 0; m < M; m++) {
      this.betas[m] = M === 1 ? 1.0 : Math.pow(betaMin, m / (M - 1));
      this.epsArr[m] = Math.min(0.85, baseEps * Math.pow(this.betas[m], -0.35));
      const n0 = rng ? 0.1 * rng.nextGaussian() : 0.05;
      const n1 = rng ? 0.1 * rng.nextGaussian() : -0.05;
      this.q[m * 2] = mu + n0;
      this.q[m * 2 + 1] = n1;
      this.uEnergy[m] = this.evalDoubleWellTarget(this.q[m * 2], this.q[m * 2 + 1], mu, sx, sy, this.grad, m * 2);
      this.replicaAtTemp[m] = m;
      this.originFlag[m] = m === 0 ? 1 : (m === M - 1 ? -1 : 0);
    }
  }

  temperedLeapfrogStep(qBuf, pBuf, gBuf, beta, eps, mu, sx, sy, steps) {
    this.evalDoubleWellTarget(qBuf[0], qBuf[1], mu, sx, sy, gBuf, 0);
    pBuf[0] -= 0.5 * eps * beta * gBuf[0];
    pBuf[1] -= 0.5 * eps * beta * gBuf[1];
    for (let l = 0; l < steps; l++) {
      qBuf[0] += eps * pBuf[0];
      qBuf[1] += eps * pBuf[1];
      this.evalDoubleWellTarget(qBuf[0], qBuf[1], mu, sx, sy, gBuf, 0);
      if (l < steps - 1) {
        pBuf[0] -= eps * beta * gBuf[0];
        pBuf[1] -= eps * beta * gBuf[1];
      } else {
        pBuf[0] -= 0.5 * eps * beta * gBuf[0];
        pBuf[1] -= 0.5 * eps * beta * gBuf[1];
      }
    }
  }

  reset() {
    this.betas.fill(0);
    this.epsArr.fill(0);
    this.q.fill(0);
    this.qProp.fill(0);
    this.pProp.fill(0);
    this.grad.fill(0);
    this.uEnergy.fill(0);
    this.coldX.fill(0);
    this.coldY.fill(0);
    this.coldNegLogPi.fill(0);
    this.logRefOnPost.fill(0);
    this.logPostOnRef.fill(0);
    this.logRefOnRef.fill(0);
    this.workPostRatio.fill(0);
    this.workRefRatio.fill(0);
    this.priorSamples.fill(0);
    this.qRev.fill(0);
    this.pRev.fill(0);
    this.gRev.fill(0);
    this.qInit.fill(0);
    this.pInit.fill(0);
    this.replicaAtTemp.fill(0);
    this.originFlag.fill(0);
    this.histBins.fill(0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const fArrays = [
      this.betas,
      this.epsArr,
      this.q,
      this.qProp,
      this.pProp,
      this.grad,
      this.uEnergy,
      this.coldX,
      this.coldY,
      this.coldNegLogPi,
      this.logRefOnPost,
      this.logPostOnRef,
      this.logRefOnRef,
      this.workPostRatio,
      this.workRefRatio,
      this.priorSamples,
      this.qRev,
      this.pRev,
      this.gRev,
      this.qInit,
      this.pInit
    ];
    for (const arr of fArrays) {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    const iArrays = [this.replicaAtTemp, this.originFlag, this.histBins, this.metaInts];
    for (const arr of iArrays) {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    return sum;
  }

  destroy() {
    this.reset();
  }
}

/**
 * Phase 726: Non-Reversible Even-Odd Parallel-Tempering HMC & Meng-Wong Bridge Evidence Engine.
 * Provides deterministic EO ballistic mode-tunneling, analytical log-evidence verification,
 * pre-solve ladder/gradient flare vetoes, and zero-stall cognitive entropy tracking.
 */
export class ReplicaExchangePTBridgeSamplerEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.M = 8;
    this.D = 2;
    this.maxSamples = 4096;
    this.solver = new FlatReplicaExchangePTSolver(this.M, this.D, this.maxSamples);
    this.rng = new DeterministicRNGPT(2026726);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastRoundTrips = 0;
    this.lastESS = 0.0;
    this.lastBridgeLogZ = 0.0;
    this.lastBridgeErr = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.lastDeltaEntropyBits = 0.0;
    this.lastEntropyBits = Math.log2(48);
  }

  quarantineFlare(spec = {}) {
    const M = spec.M !== undefined ? spec.M : 4;
    const D = spec.D !== undefined ? spec.D : 2;
    const betas = spec.betas instanceof Float64Array
      ? spec.betas
      : new Float64Array(Array.isArray(spec.betas) ? spec.betas : [1.0, 0.5, 0.25, 0.1]);
    const q = spec.q instanceof Float64Array
      ? spec.q
      : new Float64Array(M * D).fill(1.0);
    const grad = spec.grad instanceof Float64Array
      ? spec.grad
      : new Float64Array(M * D).fill(0.1);
    const eps = spec.eps !== undefined ? spec.eps : 0.2;

    const valid = validatePTSpec(M, D, betas, q, grad, eps);
    if (!valid) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Non-monotonic/non-positive inverse temperature ladder, invalid eps, or NaN/Inf gradient",
        syncStallMs: 0.0
      };
    }

    return {
      quarantined: false,
      valid: true,
      syncStallMs: 0.0
    };
  }

  verifyBridgeAndReversibility(opts = {}) {
    const mu = opts.mu !== undefined ? opts.mu : 3.5;
    const sx = opts.sx !== undefined ? opts.sx : 0.45;
    const sy = opts.sy !== undefined ? opts.sy : 0.65;
    const betaTest = opts.beta !== undefined ? opts.beta : 0.35;
    const eps = opts.eps !== undefined ? opts.eps : 0.14;
    const L = opts.L !== undefined ? opts.L : 14;

    this.solver.qRev[0] = mu - 0.12;
    this.solver.qRev[1] = 0.25;
    this.solver.pRev[0] = -0.68;
    this.solver.pRev[1] = 0.51;
    this.solver.qInit.set(this.solver.qRev);
    this.solver.pInit.set(this.solver.pRev);

    const u0 = this.solver.evalDoubleWellTarget(this.solver.qRev[0], this.solver.qRev[1], mu, sx, sy, this.solver.gRev, 0);
    const h0 = betaTest * u0 + 0.5 * (this.solver.pRev[0] * this.solver.pRev[0] + this.solver.pRev[1] * this.solver.pRev[1]);

    this.solver.temperedLeapfrogStep(this.solver.qRev, this.solver.pRev, this.solver.gRev, betaTest, eps, mu, sx, sy, L);
    const uMid = this.solver.evalDoubleWellTarget(this.solver.qRev[0], this.solver.qRev[1], mu, sx, sy);
    const hMid = betaTest * uMid + 0.5 * (this.solver.pRev[0] * this.solver.pRev[0] + this.solver.pRev[1] * this.solver.pRev[1]);
    const maxHamDrift = Math.abs(hMid - h0);

    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];
    this.solver.temperedLeapfrogStep(this.solver.qRev, this.solver.pRev, this.solver.gRev, betaTest, eps, mu, sx, sy, L);
    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];

    const revDefect = Math.hypot(
      this.solver.qRev[0] - this.solver.qInit[0],
      this.solver.qRev[1] - this.solver.qInit[1],
      this.solver.pRev[0] - this.solver.pInit[0],
      this.solver.pRev[1] - this.solver.pInit[1]
    );

    // Exact analytical normalizing constant test with oracle samples via Meng-Wong Bridge
    const nB = Math.min(this.maxSamples, opts.nBridge || 4000);
    const refStd = 3.2;
    const logRefNorm = -Math.log(2.0 * Math.PI * refStd * refStd);
    const inv2Var = 0.5 / (refStd * refStd);

    this.rng.reset();
    for (let i = 0; i < nB; i++) {
      const sign = this.rng.nextUniform() < 0.5 ? -mu : mu;
      const px = sign + sx * this.rng.nextGaussian();
      const py = sy * this.rng.nextGaussian();
      this.solver.coldNegLogPi[i] = -this.solver.evalDoubleWellTarget(px, py, mu, sx, sy);
      this.solver.logRefOnPost[i] = logRefNorm - (px * px + py * py) * inv2Var;

      const rx = refStd * this.rng.nextGaussian();
      const ry = refStd * this.rng.nextGaussian();
      this.solver.logPostOnRef[i] = -this.solver.evalDoubleWellTarget(rx, ry, mu, sx, sy);
      this.solver.logRefOnRef[i] = logRefNorm - (rx * rx + ry * ry) * inv2Var;
    }

    const mw = computeMengWongBridgeLogZ(
      this.solver.coldNegLogPi,
      this.solver.logRefOnPost,
      nB,
      this.solver.logPostOnRef,
      this.solver.logRefOnRef,
      nB,
      this.solver.workPostRatio,
      this.solver.workRefRatio
    );
    const exactLogZ = Math.log(2.0 * Math.PI * sx * sy);
    const bridgeErr = Math.abs(mw.logZ - exactLogZ);

    this.lastReversibilityDefect = Number(revDefect.toExponential(2));
    this.lastBridgeLogZ = Number(mw.logZ.toFixed(4));
    this.lastBridgeErr = Number(bridgeErr.toFixed(4));

    return {
      reversibilityDefect: this.lastReversibilityDefect,
      maxHamDrift: Number(maxHamDrift.toExponential(2)),
      exactLogZ: Number(exactLogZ.toFixed(4)),
      bridgeLogZ: this.lastBridgeLogZ,
      bridgeErr: this.lastBridgeErr,
      iters: mw.iters
    };
  }

  evaluateMultimodalBarrierPosterior(opts = {}) {
    const mu = opts.mu !== undefined ? opts.mu : 3.5;
    const sx = opts.sx !== undefined ? opts.sx : 0.45;
    const sy = opts.sy !== undefined ? opts.sy : 0.65;
    const betaMin = opts.betaMin !== undefined ? opts.betaMin : 0.02;
    const baseEps = opts.eps !== undefined ? opts.eps : 0.22;
    const L = opts.L !== undefined ? opts.L : 8;
    const nKeep = Math.min(this.maxSamples, Math.max(120, opts.nDraw || 800));
    const burn = Math.max(40, opts.burn !== undefined ? opts.burn : 200);
    const totalSweeps = nKeep + burn;

    this.rng.reset();
    this.solver.initLadder(mu, sx, sy, betaMin, baseEps, this.rng);

    if (!validatePTSpec(this.M, this.D, this.solver.betas, this.solver.q, this.solver.grad, baseEps)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, vetoed: true, syncStallMs: 0.0 };
    }

    let roundTrips = 0;
    let swapAttempt = 0;
    let swapAccept = 0;
    let leftHits = 0;
    let rightHits = 0;
    let hmcAcc = 0;
    let hmcProp = 0;

    for (let step = 0; step < totalSweeps; step++) {
      // 1. Tempered Leapfrog for all M replicas
      for (let m = 0; m < this.M; m++) {
        const r = this.solver.replicaAtTemp[m];
        const off = r * 2;
        const beta = this.solver.betas[m];
        const eps = this.solver.epsArr[m];

        const p0 = this.rng.nextGaussian();
        const p1 = this.rng.nextGaussian();
        const q0Init = this.solver.q[off];
        const q1Init = this.solver.q[off + 1];
        const uInit = this.solver.uEnergy[r];
        const H0 = beta * uInit + 0.5 * (p0 * p0 + p1 * p1);

        this.solver.qRev[0] = q0Init;
        this.solver.qRev[1] = q1Init;
        this.solver.pRev[0] = p0;
        this.solver.pRev[1] = p1;

        this.solver.temperedLeapfrogStep(this.solver.qRev, this.solver.pRev, this.solver.gRev, beta, eps, mu, sx, sy, L);
        const uCur = this.solver.evalDoubleWellTarget(this.solver.qRev[0], this.solver.qRev[1], mu, sx, sy);
        const H1 = beta * uCur + 0.5 * (this.solver.pRev[0] * this.solver.pRev[0] + this.solver.pRev[1] * this.solver.pRev[1]);

        hmcProp++;
        this.solver.metaInts[5]++;
        if (Number.isFinite(H1) && Math.log(this.rng.nextUniform()) < H0 - H1) {
          this.solver.q[off] = this.solver.qRev[0];
          this.solver.q[off + 1] = this.solver.qRev[1];
          this.solver.uEnergy[r] = uCur;
          hmcAcc++;
          this.solver.metaInts[4]++;
        }
      }

      // 2. Non-Reversible Even-Odd (EO) deterministic parity swap pass
      const parity = step & 1;
      for (let m = parity; m + 1 < this.M; m += 2) {
        const rA = this.solver.replicaAtTemp[m];
        const rB = this.solver.replicaAtTemp[m + 1];
        const dBeta = this.solver.betas[m] - this.solver.betas[m + 1];
        const dU = this.solver.uEnergy[rA] - this.solver.uEnergy[rB];
        swapAttempt++;
        this.solver.metaInts[2]++;
        if (Math.log(this.rng.nextUniform()) < dBeta * dU) {
          this.solver.replicaAtTemp[m] = rB;
          this.solver.replicaAtTemp[m + 1] = rA;
          swapAccept++;
          this.solver.metaInts[1]++;
        }
      }

      const coldR = this.solver.replicaAtTemp[0];
      if (this.solver.originFlag[coldR] === -1) {
        if (step >= burn) {
          roundTrips++;
          this.solver.metaInts[0]++;
        }
        this.solver.originFlag[coldR] = 1;
      } else if (this.solver.originFlag[coldR] === 0) {
        this.solver.originFlag[coldR] = 1;
      }
      const hotR = this.solver.replicaAtTemp[this.M - 1];
      if (this.solver.originFlag[hotR] === 1 || this.solver.originFlag[hotR] === 0) {
        this.solver.originFlag[hotR] = -1;
      }

      if (step >= burn) {
        const idx = step - burn;
        const cx = this.solver.q[coldR * 2];
        const cy = this.solver.q[coldR * 2 + 1];
        this.solver.coldX[idx] = cx;
        this.solver.coldY[idx] = cy;
        this.solver.coldNegLogPi[idx] = -this.solver.uEnergy[coldR];
        if (cx < 0) leftHits++;
        else rightHits++;
      }
    }

    // Empirical symmetric Gaussian-mixture reference g(x,y) estimated strictly from chain clusters
    // Normalized density g integrates identically to 1.0, giving near-optimal Meng-Wong overlap
    let absMeanX = 0.0;
    for (let i = 0; i < nKeep; i++) absMeanX += Math.abs(this.solver.coldX[i]);
    const muHat = Math.max(0.25, absMeanX / nKeep);
    let varWithinX = 0.0;
    let varY = 0.0;
    for (let i = 0; i < nKeep; i++) {
      const dx = Math.abs(this.solver.coldX[i]) - muHat;
      const dy = this.solver.coldY[i];
      varWithinX += dx * dx;
      varY += dy * dy;
    }
    const sxHat = Math.max(0.25, Math.sqrt(varWithinX / Math.max(1, nKeep - 1)) * 1.15);
    const syHat = Math.max(0.25, Math.sqrt(varY / Math.max(1, nKeep - 1)) * 1.15);
    const logMixNorm = -Math.log(2.0 * Math.PI * sxHat * syHat) - Math.LN2;
    const invSx2 = 0.5 / (sxHat * sxHat);
    const invSy2 = 0.5 / (syHat * syHat);
    const evalLogG = (px, py) => {
      const lpN = -((px + muHat) * (px + muHat) * invSx2 + py * py * invSy2);
      const lpP = -((px - muHat) * (px - muHat) * invSx2 + py * py * invSy2);
      return logMixNorm + logSumExp2PT(lpN, lpP);
    };

    for (let i = 0; i < nKeep; i++) {
      const cx = this.solver.coldX[i];
      const cy = this.solver.coldY[i];
      this.solver.logRefOnPost[i] = evalLogG(cx, cy);

      const sign = this.rng.nextUniform() < 0.5 ? -muHat : muHat;
      const rx = sign + sxHat * this.rng.nextGaussian();
      const ry = syHat * this.rng.nextGaussian();
      this.solver.logPostOnRef[i] = -this.solver.evalDoubleWellTarget(rx, ry, mu, sx, sy);
      this.solver.logRefOnRef[i] = evalLogG(rx, ry);

      // Tempered broad prior dispersion sample for entropy delta baseline
      this.solver.priorSamples[i] = (this.rng.nextUniform() < 0.5 ? -mu : mu) + 2.8 * this.rng.nextGaussian();
    }

    const mw = computeMengWongBridgeLogZ(
      this.solver.coldNegLogPi,
      this.solver.logRefOnPost,
      nKeep,
      this.solver.logPostOnRef,
      this.solver.logRefOnRef,
      nKeep,
      this.solver.workPostRatio,
      this.solver.workRefRatio
    );
    const exactLogZ = Math.log(2.0 * Math.PI * sx * sy);
    const bridgeErr = Math.abs(mw.logZ - exactLogZ);

    let meanX = 0.0;
    for (let i = 0; i < nKeep; i++) meanX += this.solver.coldX[i];
    meanX /= nKeep;

    const ess = computeESS1DPT(this.solver.coldX, nKeep);
    const hPrior = differentialEntropy1DPT(this.solver.priorSamples, nKeep, -12.0, 12.0, 48, this.solver.histBins);
    const hPost = differentialEntropy1DPT(this.solver.coldX, nKeep, -12.0, 12.0, 48, this.solver.histBins);
    const deltaEntropyBits = Number((hPost - hPrior).toFixed(4));

    // Tempered Leapfrog exact reversibility defect check (zero overwrite of cold bridge buffers)
    this.solver.qRev[0] = mu - 0.12;
    this.solver.qRev[1] = 0.25;
    this.solver.pRev[0] = -0.68;
    this.solver.pRev[1] = 0.51;
    this.solver.qInit.set(this.solver.qRev);
    this.solver.pInit.set(this.solver.pRev);
    this.solver.temperedLeapfrogStep(this.solver.qRev, this.solver.pRev, this.solver.gRev, 0.35, 0.14, mu, sx, sy, 14);
    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];
    this.solver.temperedLeapfrogStep(this.solver.qRev, this.solver.pRev, this.solver.gRev, 0.35, 0.14, mu, sx, sy, 14);
    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];
    const revDefect = Math.hypot(
      this.solver.qRev[0] - this.solver.qInit[0],
      this.solver.qRev[1] - this.solver.qInit[1],
      this.solver.pRev[0] - this.solver.pInit[0],
      this.solver.pRev[1] - this.solver.pInit[1]
    );

    this.totalEvaluations++;
    this.lastRoundTrips = roundTrips;
    this.lastESS = Number(ess.toFixed(1));
    this.lastBridgeLogZ = Number(mw.logZ.toFixed(4));
    this.lastBridgeErr = Number(bridgeErr.toFixed(4));
    this.lastReversibilityDefect = Number(revDefect.toExponential(2));
    this.lastEntropyBits = hPost;
    this.lastDeltaEntropyBits = deltaEntropyBits;

    const payload = {
      valid: true,
      vetoed: false,
      roundTrips,
      swapAcceptRate: Number((swapAccept / Math.max(1, swapAttempt)).toFixed(3)),
      hmcAcceptRate: Number((hmcAcc / Math.max(1, hmcProp)).toFixed(3)),
      leftModeFrac: Number((leftHits / nKeep).toFixed(3)),
      rightModeFrac: Number((rightHits / nKeep).toFixed(3)),
      meanX: Number(meanX.toFixed(3)),
      ess: this.lastESS,
      exactLogZ: Number(exactLogZ.toFixed(4)),
      bridgeLogZ: this.lastBridgeLogZ,
      bridgeErr: this.lastBridgeErr,
      reversibilityDefect: this.lastReversibilityDefect,
      priorEntropyBits: Number(hPrior.toFixed(4)),
      posteriorEntropyBits: Number(hPost.toFixed(4)),
      deltaEntropyBits,
      normalizedEntropy: Number(Math.min(1.0, Math.max(0.0, hPost / Math.log2(48))).toFixed(4)),
      syncStallMs: 0.0
    };

    try {
      bus.emit("PT_HMC_REPLICA_EXCHANGE", payload);
    } catch (e) {}

    return payload;
  }

  getNormalizedEntropy() {
    const maxBits = Math.log2(48);
    return Math.min(1.0, Math.max(0.0, this.lastEntropyBits / maxBits));
  }

  getTelemetry() {
    return {
      M: this.M,
      D: this.D,
      roundTrips: this.solver.metaInts[0],
      swapAccepts: this.solver.metaInts[1],
      swapAttempts: this.solver.metaInts[2],
      vetoes: this.solver.metaInts[3],
      totalEvaluations: this.totalEvaluations,
      totalVetoes: this.totalVetoes,
      lastRoundTrips: this.lastRoundTrips,
      lastESS: this.lastESS,
      lastBridgeLogZ: this.lastBridgeLogZ,
      lastBridgeErr: this.lastBridgeErr,
      lastReversibilityDefect: this.lastReversibilityDefect,
      lastEntropyBits: Number(this.lastEntropyBits.toFixed(4)),
      normalizedEntropy: Number(this.getNormalizedEntropy().toFixed(4)),
      lastDeltaEntropyBits: this.lastDeltaEntropyBits
    };
  }

  reset() {
    this.solver.reset();
    this.rng.reset();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastRoundTrips = 0;
    this.lastESS = 0.0;
    this.lastBridgeLogZ = 0.0;
    this.lastBridgeErr = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.lastDeltaEntropyBits = 0.0;
    this.lastEntropyBits = Math.log2(48);
  }

  destroy() {
    if (this.solver) {
      this.solver.destroy();
    }
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastRoundTrips = 0;
    this.lastESS = 0.0;
    this.lastBridgeLogZ = 0.0;
    this.lastBridgeErr = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.lastDeltaEntropyBits = 0.0;
    this.agent = null;
  }
}

export const replicaExchangePTBridgeSamplerEngine = new ReplicaExchangePTBridgeSamplerEngine();
