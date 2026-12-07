import { bus } from "../bus.js";

/**
 * Validates Geometric Beta-Ladder Annealed Importance Sampling (AIS) schedule,
 * step size, state vector, and gradient buffers prior to trajectory evolution.
 */
export function validateAISSpec(K, D, betas, q, grad, eps = 0.18) {
  if (!Number.isInteger(K) || K < 2 || K > 256) return false;
  if (!Number.isInteger(D) || D < 1 || D > 16) return false;
  if (!Number.isFinite(eps) || eps <= 1e-9 || eps > 2.5) return false;
  if (!betas || betas.length < K + 1 || !q || q.length < D || !grad || grad.length < D) {
    return false;
  }
  if (!Number.isFinite(betas[0]) || !Number.isFinite(betas[K])) return false;
  if (Math.abs(betas[0]) > 1e-9 || Math.abs(betas[K] - 1.0) > 1e-9) return false;
  for (let k = 0; k <= K; k++) {
    const b = betas[k];
    if (!Number.isFinite(b) || b < 0.0 || b > 1.0) return false;
    if (k > 0 && b <= betas[k - 1]) return false;
  }
  for (let i = 0; i < D; i++) {
    if (!Number.isFinite(q[i]) || !Number.isFinite(grad[i])) return false;
  }
  return true;
}

export function logSumExpArrAIS(arr, n) {
  let mx = -Infinity;
  for (let i = 0; i < n; i++) {
    if (arr[i] > mx) mx = arr[i];
  }
  if (!Number.isFinite(mx)) return -Infinity;
  let sumExp = 0.0;
  for (let i = 0; i < n; i++) {
    sumExp += Math.exp(arr[i] - mx);
  }
  return mx + Math.log(sumExp);
}

export function differentialEntropy1DAIS(samples, count, lo = -12.0, hi = 12.0, bins = 48, histScratch = null) {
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

class DeterministicRNGAIS {
  constructor(seed = 2026727) {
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
 * Flat zero-allocation typed slab solver for Geometric Beta-Ladder + Tempered HMC
 * Path-Integral Jarzynski Annealed Importance Sampling (AIS).
 */
export class FlatJarzynskiAISSolver {
  constructor(maxRungs = 128, maxTraj = 512) {
    this.maxRungs = maxRungs;
    this.maxTraj = maxTraj;
    this.D = 2;

    this.betas = new Float64Array(maxRungs + 1);
    this.endX = new Float64Array(maxTraj);
    this.endY = new Float64Array(maxTraj);
    this.logWeights = new Float64Array(maxTraj);
    this.normWeights = new Float64Array(maxTraj);
    this.resampledX = new Float64Array(maxTraj);
    this.naiveLogWeights = new Float64Array(maxTraj);
    this.priorEntropyScratch = new Float64Array(maxTraj);

    // Phase-space reversibility & tempered Leapfrog scratch vectors
    this.qRev = new Float64Array(2);
    this.pRev = new Float64Array(2);
    this.qInit = new Float64Array(2);
    this.pInit = new Float64Array(2);
    this.g0 = new Float64Array(2);
    this.g1 = new Float64Array(2);

    this.histScratch = new Int32Array(64);
    // [hmcAcc, hmcProp, vetoCount, leftHits, rightHits]
    this.metaInts = new Int32Array(5);
  }

  initGeometricSchedule(K, power = 2.6) {
    const safeK = Math.min(this.maxRungs, Math.max(2, K));
    for (let k = 0; k <= safeK; k++) {
      this.betas[k] = k === 0 ? 0.0 : k === safeK ? 1.0 : Math.pow(k / safeK, power);
    }
    return safeK;
  }

  evalPriorEnergy2D(q0, q1, sigma0, gradOut = null) {
    const invVar = 1.0 / (sigma0 * sigma0);
    const logNorm = Math.log(2.0 * Math.PI * sigma0 * sigma0);
    if (gradOut) {
      gradOut[0] = q0 * invVar;
      gradOut[1] = q1 * invVar;
    }
    return logNorm + 0.5 * (q0 * q0 + q1 * q1) * invVar;
  }

  evalShiftedGaussianTarget2D(q0, q1, mx, my, sx, sy, gradOut = null) {
    const dx = q0 - mx;
    const dy = q1 - my;
    const invSx2 = 1.0 / (sx * sx);
    const invSy2 = 1.0 / (sy * sy);
    if (gradOut) {
      gradOut[0] = dx * invSx2;
      gradOut[1] = dy * invSy2;
    }
    return 0.5 * (dx * dx * invSx2 + dy * dy * invSy2);
  }

  evalNarrowBimodalTarget2D(q0, q1, mu, sx, sy, gradOut = null) {
    const invSx2 = 1.0 / (sx * sx);
    const invSy2 = 1.0 / (sy * sy);
    const dNeg = q0 + mu;
    const dPos = q0 - mu;
    const k1 = -0.5 * (dNeg * dNeg * invSx2 + q1 * q1 * invSy2);
    const k2 = -0.5 * (dPos * dPos * invSx2 + q1 * q1 * invSy2);
    const mx = k1 > k2 ? k1 : k2;
    const w1 = Math.exp(k1 - mx);
    const w2 = Math.exp(k2 - mx);
    const ws = w1 + w2;
    if (gradOut) {
      gradOut[0] = ((w1 / ws) * dNeg + (w2 / ws) * dPos) * invSx2;
      gradOut[1] = q1 * invSy2;
    }
    return -(mx + Math.log(ws) - Math.LN2);
  }

  temperedLeapfrogBimodal(qVec, pVec, beta, eps, sigma0, mu, sx, sy, L = 5) {
    this.evalPriorEnergy2D(qVec[0], qVec[1], sigma0, this.g0);
    this.evalNarrowBimodalTarget2D(qVec[0], qVec[1], mu, sx, sy, this.g1);
    pVec[0] -= 0.5 * eps * ((1.0 - beta) * this.g0[0] + beta * this.g1[0]);
    pVec[1] -= 0.5 * eps * ((1.0 - beta) * this.g0[1] + beta * this.g1[1]);

    let propU0 = 0.0;
    let propU1 = 0.0;
    for (let l = 0; l < L; l++) {
      qVec[0] += eps * pVec[0];
      qVec[1] += eps * pVec[1];
      propU0 = this.evalPriorEnergy2D(qVec[0], qVec[1], sigma0, this.g0);
      propU1 = this.evalNarrowBimodalTarget2D(qVec[0], qVec[1], mu, sx, sy, this.g1);
      const mult = l < L - 1 ? 1.0 : 0.5;
      pVec[0] -= mult * eps * ((1.0 - beta) * this.g0[0] + beta * this.g1[0]);
      pVec[1] -= mult * eps * ((1.0 - beta) * this.g0[1] + beta * this.g1[1]);
    }
    return { propU0, propU1 };
  }

  temperedLeapfrogGaussian(qVec, pVec, beta, eps, sigma0, mxG, myG, sxG, syG, L = 4) {
    this.evalPriorEnergy2D(qVec[0], qVec[1], sigma0, this.g0);
    this.evalShiftedGaussianTarget2D(qVec[0], qVec[1], mxG, myG, sxG, syG, this.g1);
    pVec[0] -= 0.5 * eps * ((1.0 - beta) * this.g0[0] + beta * this.g1[0]);
    pVec[1] -= 0.5 * eps * ((1.0 - beta) * this.g0[1] + beta * this.g1[1]);

    let propU0 = 0.0;
    let propU1 = 0.0;
    for (let l = 0; l < L; l++) {
      qVec[0] += eps * pVec[0];
      qVec[1] += eps * pVec[1];
      propU0 = this.evalPriorEnergy2D(qVec[0], qVec[1], sigma0, this.g0);
      propU1 = this.evalShiftedGaussianTarget2D(qVec[0], qVec[1], mxG, myG, sxG, syG, this.g1);
      const mult = l < L - 1 ? 1.0 : 0.5;
      pVec[0] -= mult * eps * ((1.0 - beta) * this.g0[0] + beta * this.g1[0]);
      pVec[1] -= mult * eps * ((1.0 - beta) * this.g0[1] + beta * this.g1[1]);
    }
    return { propU0, propU1 };
  }

  zeroFill() {
    this.betas.fill(0.0);
    this.endX.fill(0.0);
    this.endY.fill(0.0);
    this.logWeights.fill(0.0);
    this.normWeights.fill(0.0);
    this.resampledX.fill(0.0);
    this.naiveLogWeights.fill(0.0);
    this.priorEntropyScratch.fill(0.0);
    this.qRev.fill(0.0);
    this.pRev.fill(0.0);
    this.qInit.fill(0.0);
    this.pInit.fill(0.0);
    this.g0.fill(0.0);
    this.g1.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    for (let i = 0; i < this.betas.length; i++) sum += Math.abs(this.betas[i]);
    for (let i = 0; i < this.endX.length; i++) {
      sum += Math.abs(this.endX[i]) + Math.abs(this.endY[i]) + Math.abs(this.logWeights[i]) +
        Math.abs(this.normWeights[i]) + Math.abs(this.resampledX[i]) + Math.abs(this.naiveLogWeights[i]) +
        Math.abs(this.priorEntropyScratch[i]);
    }
    for (let i = 0; i < 2; i++) {
      sum += Math.abs(this.qRev[i]) + Math.abs(this.pRev[i]) + Math.abs(this.qInit[i]) +
        Math.abs(this.pInit[i]) + Math.abs(this.g0[i]) + Math.abs(this.g1[i]);
    }
    for (let i = 0; i < this.histScratch.length; i++) sum += Math.abs(this.histScratch[i]);
    for (let i = 0; i < this.metaInts.length; i++) sum += Math.abs(this.metaInts[i]);
    return sum;
  }
}

/**
 * Cognitive runtime wrapper uniting Geometric Beta-Ladder + Tempered HMC
 * Jarzynski Annealed Importance Sampling with negative-entropy monitoring and lifecycle teardown.
 */
export class JarzynskiAnnealedImportanceEngine {
  constructor(orchestrator = null, opts = {}) {
    this.orchestrator = orchestrator;
    this.maxRungs = opts.maxRungs || 128;
    this.maxTraj = opts.maxTraj || 512;
    this.rng = new DeterministicRNGAIS(opts.seed || 2026727);
    this.solver = new FlatJarzynskiAISSolver(this.maxRungs, this.maxTraj);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastLogZErr = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.lastEss = 0.0;
    this.lastBridgeLogZ = 0.0;
  }

  verifyJarzynskiAndReversibility(opts = {}) {
    const sigma0 = opts.sigma0 !== undefined ? opts.sigma0 : 2.0;
    const mxG = opts.mxG !== undefined ? opts.mxG : 2.4;
    const myG = opts.myG !== undefined ? opts.myG : -1.6;
    const sxG = opts.sxG !== undefined ? opts.sxG : 0.40;
    const syG = opts.syG !== undefined ? opts.syG : 0.55;
    const K = this.solver.initGeometricSchedule(opts.K || 64, opts.power || 2.4);
    const nTraj = Math.min(this.maxTraj, Math.max(120, opts.nTraj || 360));
    const baseEps = opts.eps !== undefined ? opts.eps : 0.16;
    const L = opts.L !== undefined ? opts.L : 4;

    // 1. Tempered Leapfrog time-reversibility check
    const betaRev = 0.42;
    const epsRev = 0.14;
    this.solver.qRev[0] = 1.35;
    this.solver.qRev[1] = -0.82;
    this.solver.pRev[0] = 0.74;
    this.solver.pRev[1] = -0.51;
    this.solver.qInit.set(this.solver.qRev);
    this.solver.pInit.set(this.solver.pRev);

    const u0Init = this.solver.evalPriorEnergy2D(this.solver.qRev[0], this.solver.qRev[1], sigma0);
    const u1Init = this.solver.evalShiftedGaussianTarget2D(this.solver.qRev[0], this.solver.qRev[1], mxG, myG, sxG, syG);
    const h0 = (1.0 - betaRev) * u0Init + betaRev * u1Init + 0.5 * (this.solver.pRev[0] ** 2 + this.solver.pRev[1] ** 2);

    const mid = this.solver.temperedLeapfrogGaussian(this.solver.qRev, this.solver.pRev, betaRev, epsRev, sigma0, mxG, myG, sxG, syG, 12);
    const hMid = (1.0 - betaRev) * mid.propU0 + betaRev * mid.propU1 + 0.5 * (this.solver.pRev[0] ** 2 + this.solver.pRev[1] ** 2);
    const maxHamDrift = Math.abs(hMid - h0);

    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];
    this.solver.temperedLeapfrogGaussian(this.solver.qRev, this.solver.pRev, betaRev, epsRev, sigma0, mxG, myG, sxG, syG, 12);
    this.solver.pRev[0] = -this.solver.pRev[0];
    this.solver.pRev[1] = -this.solver.pRev[1];

    const revDefect = Math.hypot(
      this.solver.qRev[0] - this.solver.qInit[0],
      this.solver.qRev[1] - this.solver.qInit[1],
      this.solver.pRev[0] - this.solver.pInit[0],
      this.solver.pRev[1] - this.solver.pInit[1]
    );

    // 2. Closed-form Gaussian Jarzynski AIS free-energy recovery
    this.rng.reset();
    let meanWork = 0.0;
    for (let i = 0; i < nTraj; i++) {
      let x = sigma0 * this.rng.nextGaussian();
      let y = sigma0 * this.rng.nextGaussian();
      let u0 = this.solver.evalPriorEnergy2D(x, y, sigma0);
      let u1 = this.solver.evalShiftedGaussianTarget2D(x, y, mxG, myG, sxG, syG);
      let lw = 0.0;

      for (let k = 1; k <= K; k++) {
        const bPrev = this.solver.betas[k - 1];
        const b = this.solver.betas[k];
        lw += (b - bPrev) * (u0 - u1);

        const eps = baseEps * (1.0 - 0.45 * b);
        const p0 = this.rng.nextGaussian();
        const p1 = this.rng.nextGaussian();
        const H0 = (1.0 - b) * u0 + b * u1 + 0.5 * (p0 * p0 + p1 * p1);
        this.solver.qRev[0] = x;
        this.solver.qRev[1] = y;
        this.solver.pRev[0] = p0;
        this.solver.pRev[1] = p1;

        const prop = this.solver.temperedLeapfrogGaussian(this.solver.qRev, this.solver.pRev, b, eps, sigma0, mxG, myG, sxG, syG, L);
        const H1 = (1.0 - b) * prop.propU0 + b * prop.propU1 + 0.5 * (this.solver.pRev[0] ** 2 + this.solver.pRev[1] ** 2);
        if (Number.isFinite(H1) && Math.log(this.rng.nextUniform()) < H0 - H1) {
          x = this.solver.qRev[0];
          y = this.solver.qRev[1];
          u0 = prop.propU0;
          u1 = prop.propU1;
        }
      }
      this.solver.logWeights[i] = lw;
      meanWork += -lw;
    }

    meanWork /= nTraj;
    const lse = logSumExpArrAIS(this.solver.logWeights, nTraj);
    const aisLogZ = lse - Math.log(nTraj);
    let w2 = 0.0;
    for (let i = 0; i < nTraj; i++) {
      const w = Math.exp(this.solver.logWeights[i] - lse);
      w2 += w * w;
    }
    const ess = 1.0 / Math.max(1e-12, w2);
    const exactLogZ = Math.log(2.0 * Math.PI * sxG * syG);
    const exactDeltaF = -exactLogZ;
    const logZErr = Math.abs(aisLogZ - exactLogZ);
    const dissipatedWork = meanWork - exactDeltaF;

    this.lastReversibilityDefect = Number(revDefect.toExponential(2));
    this.lastBridgeLogZ = Number(aisLogZ.toFixed(4));
    this.lastLogZErr = Number(logZErr.toFixed(4));

    return {
      reversibilityDefect: this.lastReversibilityDefect,
      maxHamDrift: Number(maxHamDrift.toExponential(2)),
      exactLogZ: Number(exactLogZ.toFixed(4)),
      aisLogZ: this.lastBridgeLogZ,
      logZErr: this.lastLogZErr,
      meanWork: Number(meanWork.toFixed(4)),
      exactDeltaF: Number(exactDeltaF.toFixed(4)),
      dissipatedWork: Number(dissipatedWork.toFixed(4)),
      ess: Number(ess.toFixed(1))
    };
  }

  evaluateAnnealedShiftedPosterior(opts = {}) {
    const sigma0 = opts.sigma0 !== undefined ? opts.sigma0 : 1.6;
    const mu = opts.mu !== undefined ? opts.mu : 3.6;
    const sx = opts.sx !== undefined ? opts.sx : 0.26;
    const sy = opts.sy !== undefined ? opts.sy : 0.35;
    const power = opts.power !== undefined ? opts.power : 2.6;
    const baseEps = opts.eps !== undefined ? opts.eps : 0.18;
    const L = opts.L !== undefined ? opts.L : 5;
    const nTraj = Math.min(this.maxTraj, Math.max(120, opts.nTraj || 320));
    const K = this.solver.initGeometricSchedule(opts.K || 88, power);

    this.solver.qRev[0] = 0.5;
    this.solver.qRev[1] = -0.3;
    this.solver.evalNarrowBimodalTarget2D(this.solver.qRev[0], this.solver.qRev[1], mu, sx, sy, this.solver.g1);

    if (!validateAISSpec(K, 2, this.solver.betas, this.solver.qRev, this.solver.g1, baseEps)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, vetoed: true, syncStallMs: 0.0 };
    }

    this.rng.reset();
    let hmcAcc = 0;
    let hmcProp = 0;
    let meanWork = 0.0;

    for (let i = 0; i < nTraj; i++) {
      let x = sigma0 * this.rng.nextGaussian();
      let y = sigma0 * this.rng.nextGaussian();
      let u0 = this.solver.evalPriorEnergy2D(x, y, sigma0);
      let u1 = this.solver.evalNarrowBimodalTarget2D(x, y, mu, sx, sy);
      let lw = 0.0;

      for (let k = 1; k <= K; k++) {
        const bPrev = this.solver.betas[k - 1];
        const b = this.solver.betas[k];
        lw += (b - bPrev) * (u0 - u1);

        const eps = baseEps * (1.0 - 0.45 * b);
        const p0 = this.rng.nextGaussian();
        const p1 = this.rng.nextGaussian();
        const H0 = (1.0 - b) * u0 + b * u1 + 0.5 * (p0 * p0 + p1 * p1);
        this.solver.qRev[0] = x;
        this.solver.qRev[1] = y;
        this.solver.pRev[0] = p0;
        this.solver.pRev[1] = p1;

        const prop = this.solver.temperedLeapfrogBimodal(this.solver.qRev, this.solver.pRev, b, eps, sigma0, mu, sx, sy, L);
        const H1 = (1.0 - b) * prop.propU0 + b * prop.propU1 + 0.5 * (this.solver.pRev[0] ** 2 + this.solver.pRev[1] ** 2);
        hmcProp++;
        this.solver.metaInts[1]++;
        if (Number.isFinite(H1) && Math.log(this.rng.nextUniform()) < H0 - H1) {
          x = this.solver.qRev[0];
          y = this.solver.qRev[1];
          u0 = prop.propU0;
          u1 = prop.propU1;
          hmcAcc++;
          this.solver.metaInts[0]++;
        }
      }

      this.solver.endX[i] = x;
      this.solver.endY[i] = y;
      this.solver.logWeights[i] = lw;
      meanWork += -lw;
    }

    meanWork /= nTraj;
    const aisLSE = logSumExpArrAIS(this.solver.logWeights, nTraj);
    const aisLogZ = aisLSE - Math.log(nTraj);
    let sumW2 = 0.0;
    let leftWeight = 0.0;
    let rightWeight = 0.0;
    for (let i = 0; i < nTraj; i++) {
      const w = Math.exp(this.solver.logWeights[i] - aisLSE);
      this.solver.normWeights[i] = w;
      sumW2 += w * w;
      if (this.solver.endX[i] < 0) leftWeight += w;
      else rightWeight += w;
    }
    const ess = 1.0 / Math.max(1e-12, sumW2);

    // Unannealed Naive IS baseline on identical particle count for direct ESS uplift measurement
    const nRng = new DeterministicRNGAIS(72721);
    for (let i = 0; i < nTraj; i++) {
      const nx = sigma0 * nRng.nextGaussian();
      const ny = sigma0 * nRng.nextGaussian();
      this.solver.naiveLogWeights[i] =
        this.solver.evalPriorEnergy2D(nx, ny, sigma0) -
        this.solver.evalNarrowBimodalTarget2D(nx, ny, mu, sx, sy);
    }
    const naiveLSE = logSumExpArrAIS(this.solver.naiveLogWeights, nTraj);
    const naiveLogZ = naiveLSE - Math.log(nTraj);
    let naiveW2 = 0.0;
    for (let i = 0; i < nTraj; i++) {
      const w = Math.exp(this.solver.naiveLogWeights[i] - naiveLSE);
      naiveW2 += w * w;
    }
    const naiveEss = 1.0 / Math.max(1e-12, naiveW2);
    const essGain = ess / Math.max(1e-6, naiveEss);

    // Systematic resampling of AIS posterior to measure differential entropy contraction
    const uStart = this.rng.nextUniform() / nTraj;
    let cdf = this.solver.normWeights[0];
    let idx = 0;
    for (let i = 0; i < nTraj; i++) {
      const target = uStart + i / nTraj;
      while (target > cdf && idx + 1 < nTraj) {
        idx++;
        cdf += this.solver.normWeights[idx];
      }
      this.solver.resampledX[i] = this.solver.endX[idx];
    }

    const pEntRng = new DeterministicRNGAIS(72733);
    for (let i = 0; i < nTraj; i++) {
      this.solver.priorEntropyScratch[i] = (pEntRng.nextUniform() < 0.5 ? -mu : mu) + 2.4 * pEntRng.nextGaussian();
    }
    const priorEntropyBits = differentialEntropy1DAIS(this.solver.priorEntropyScratch, nTraj, -12.0, 12.0, 48, this.solver.histScratch);
    const posteriorEntropyBits = differentialEntropy1DAIS(this.solver.resampledX, nTraj, -12.0, 12.0, 48, this.solver.histScratch);
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;

    const exactLogZ = Math.log(2.0 * Math.PI * sx * sy);
    const exactDeltaF = -exactLogZ;
    const logZErr = Math.abs(aisLogZ - exactLogZ);
    const naiveErr = Math.abs(naiveLogZ - exactLogZ);

    const revCheck = this.verifyJarzynskiAndReversibility({ sigma0: 2.0 });

    const normPosterior = Math.max(0.05, Math.min(0.95, 0.32 + Math.max(-0.22, Math.min(0.35, (posteriorEntropyBits - 2.2) * 0.14))));
    this.totalEvaluations++;
    this.lastNormalizedEntropy = normPosterior;
    this.lastDeltaEntropyBits = deltaEntropyBits;
    this.lastEss = ess;
    this.lastBridgeLogZ = Number(aisLogZ.toFixed(4));
    this.lastLogZErr = Number(logZErr.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("AIS_JARZYNSKI_UPDATE", {
        ess: Number(ess.toFixed(1)),
        naiveEss: Number(naiveEss.toFixed(1)),
        essGain: Number(essGain.toFixed(1)),
        logZErr: this.lastLogZErr,
        deltaEntropyBits: Number(deltaEntropyBits.toFixed(4))
      });
    }

    return {
      valid: true,
      vetoed: false,
      ess: Number(ess.toFixed(1)),
      naiveEss: Number(naiveEss.toFixed(1)),
      essGain: Number(essGain.toFixed(1)),
      exactLogZ: Number(exactLogZ.toFixed(4)),
      aisLogZ: Number(aisLogZ.toFixed(4)),
      logZErr: this.lastLogZErr,
      naiveLogZ: Number(naiveLogZ.toFixed(4)),
      naiveErr: Number(naiveErr.toFixed(4)),
      leftWeight: Number(leftWeight.toFixed(3)),
      rightWeight: Number(rightWeight.toFixed(3)),
      meanWork: Number(meanWork.toFixed(4)),
      exactDeltaF: Number(exactDeltaF.toFixed(4)),
      dissipatedWork: Number((meanWork - exactDeltaF).toFixed(4)),
      hmcAcceptRate: Number((hmcAcc / Math.max(1, hmcProp)).toFixed(3)),
      reversibilityDefect: revCheck.reversibilityDefect,
      priorEntropyBits: Number(priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
      normalizedEntropy: Number(normPosterior.toFixed(4)),
      syncStallMs: 0.0
    };
  }

  quarantineFlare(opts = {}) {
    const K = opts.K || 4;
    const D = opts.D || 2;
    const betas = opts.betas ? Float64Array.from(opts.betas) : new Float64Array([0.0, 0.65, 0.35, 0.8, 1.0]);
    const q = opts.q ? Float64Array.from(opts.q) : new Float64Array(D).fill(0.5);
    const grad = opts.grad ? Float64Array.from(opts.grad) : new Float64Array(D).fill(0.1);
    const eps = opts.eps !== undefined ? opts.eps : 0.18;

    const ok = validateAISSpec(K, D, betas, q, grad, eps);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Non-monotonic/out-of-bounds annealing schedule, invalid eps, or NaN/Inf gradient",
        syncStallMs: 0.0
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  getNormalizedEntropy() {
    return this.lastNormalizedEntropy;
  }

  reset() {
    this.rng.reset();
    this.solver.zeroFill();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastLogZErr = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.lastEss = 0.0;
    this.lastBridgeLogZ = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const jarzynskiAnnealedImportanceEngine = new JarzynskiAnnealedImportanceEngine();
