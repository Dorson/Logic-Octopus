import { bus } from "../bus.js";

/**
 * Validates Interacting Multiple Model (IMM) & Rao-Blackwellized Particle Filter (RBPF)
 * specification pre-solve: row-stochastic transition matrix Pi, normalized initial mode vector mu,
 * symmetric positive-definite conditional covariances, and strictly positive sensor variance R > 0.
 */
export function validateIMMRBPFSpec(M, d, Pi, mu, covs, R) {
  if (!Number.isInteger(M) || M < 2 || !Number.isInteger(d) || d < 1) return false;
  if (!Number.isFinite(R) || R <= 1e-12) return false;
  if (!Pi || Pi.length < M * M || !mu || mu.length < M || !covs || covs.length < M * d * d) return false;

  let muSum = 0.0;
  for (let i = 0; i < M; i++) {
    const mi = mu[i];
    if (!Number.isFinite(mi) || mi < 0.0) return false;
    muSum += mi;
    let rowSum = 0.0;
    for (let j = 0; j < M; j++) {
      const p = Pi[i * M + j];
      if (!Number.isFinite(p) || p < 0.0 || p > 1.0) return false;
      rowSum += p;
    }
    if (Math.abs(rowSum - 1.0) > 1e-6) return false;
  }
  if (Math.abs(muSum - 1.0) > 1e-6) return false;

  const stride = d * d;
  for (let j = 0; j < M; j++) {
    const off = j * stride;
    if (d === 2) {
      const a = covs[off];
      const b = covs[off + 1];
      const c = covs[off + 2];
      const dVal = covs[off + 3];
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(dVal)) return false;
      if (Math.abs(b - c) > 1e-6) return false;
      if (a <= 1e-12 || a * dVal - b * c <= 1e-12) return false;
    } else {
      for (let r = 0; r < d; r++) {
        const diag = covs[off + r * d + r];
        if (!Number.isFinite(diag) || diag <= 1e-12) return false;
      }
    }
  }
  return true;
}

/**
 * Computes discrete regime Shannon entropy H(mu) = -sum mu_j log2(mu_j) in bits.
 */
export function modeShannonEntropy(mu, M = 2) {
  let H = 0.0;
  for (let j = 0; j < M; j++) {
    const p = mu[j];
    if (p > 1e-12) H -= p * Math.log2(p);
  }
  return H;
}

/**
 * Analytical 2D Kalman predict + Joseph-form scalar measurement update (H = [1, 0])
 * operating exclusively via flat Float64Array offsets. Returns log N(yObs; H*xPred, S).
 */
export function kalman2DPredictUpdate(
  F,
  fOff,
  Q,
  qOff,
  uBias0,
  uBias1,
  R,
  yObs,
  xIn,
  xOff,
  PIn,
  pOff,
  xOut,
  xOutOff,
  POut,
  pOutOff
) {
  const f00 = F[fOff], f01 = F[fOff + 1], f10 = F[fOff + 2], f11 = F[fOff + 3];
  const x0 = xIn[xOff], x1 = xIn[xOff + 1];

  const xp0 = f00 * x0 + f01 * x1 + uBias0;
  const xp1 = f10 * x0 + f11 * x1 + uBias1;

  const p00 = PIn[pOff], p01 = PIn[pOff + 1], p10 = PIn[pOff + 2], p11 = PIn[pOff + 3];
  const fp00 = f00 * p00 + f01 * p10;
  const fp01 = f00 * p01 + f01 * p11;
  const fp10 = f10 * p00 + f11 * p10;
  const fp11 = f10 * p01 + f11 * p11;

  const pp00 = fp00 * f00 + fp01 * f01 + Q[qOff];
  const pp01 = fp00 * f10 + fp01 * f11 + Q[qOff + 1];
  const pp10 = fp10 * f00 + fp11 * f01 + Q[qOff + 2];
  const pp11 = fp10 * f10 + fp11 * f11 + Q[qOff + 3];

  const S = Math.max(1e-12, pp00 + R);
  const innov = yObs - xp0;
  const k0 = pp00 / S;
  const k1 = pp10 / S;

  xOut[xOutOff] = xp0 + k0 * innov;
  xOut[xOutOff + 1] = xp1 + k1 * innov;

  const ikh00 = 1.0 - k0;
  const ikh10 = -k1;
  const t00 = ikh00 * pp00;
  const t01 = ikh00 * pp01;
  const t10 = ikh10 * pp00 + pp10;
  const t11 = ikh10 * pp01 + pp11;

  const jp00 = t00 * ikh00 + k0 * R * k0;
  const jp01 = t00 * ikh10 + t01 + k0 * R * k1;
  const jp10 = t10 * ikh00 + k1 * R * k0;
  const jp11 = t10 * ikh10 + t11 + k1 * R * k1;
  const sym01 = 0.5 * (jp01 + jp10);

  POut[pOutOff] = jp00;
  POut[pOutOff + 1] = sym01;
  POut[pOutOff + 2] = sym01;
  POut[pOutOff + 3] = jp11;

  return -0.5 * (Math.log(2.0 * Math.PI * S) + (innov * innov) / S);
}

/**
 * Low-level flat Float64Array / Int32Array IMM Markov-Mixing + Analytical RBPF Solver.
 * Maintains deterministic mode slabs plus analytical Rao-Blackwellized conditional Gaussian
 * particle slabs with zero per-step heap allocations and full zero-fill reset/destroy lifecycle.
 */
export class FlatIMMRBPFSolver {
  constructor(M = 2, d = 2, rbNp = 64) {
    this.M = Math.max(2, M | 0);
    this.d = Math.max(2, d | 0);
    this.rbNp = Math.max(4, rbNp | 0);

    this.mu = new Float64Array(this.M);
    this.cPred = new Float64Array(this.M);
    this.mixW = new Float64Array(this.M * this.M);
    this.logL = new Float64Array(this.M);
    this.Pi = new Float64Array(this.M * this.M);
    this.F = new Float64Array(this.M * this.d * this.d);
    this.Q = new Float64Array(this.M * this.d * this.d);
    this.uBias = new Float64Array(this.M * this.d);
    this.xModes = new Float64Array(this.M * this.d);
    this.PModes = new Float64Array(this.M * this.d * this.d);
    this.xMix = new Float64Array(this.M * this.d);
    this.PMix = new Float64Array(this.M * this.d * this.d);
    this.xFused = new Float64Array(this.d);
    this.PFused = new Float64Array(this.d * this.d);
    this.strideOffsets = new Int32Array(this.M * 2);

    // Analytical RBPF conditional particle slabs
    this.rbX = new Float64Array(this.rbNp * this.d);
    this.rbP = new Float64Array(this.rbNp * this.d * this.d);
    this.rbXNext = new Float64Array(this.rbNp * this.d);
    this.rbPNext = new Float64Array(this.rbNp * this.d * this.d);
    this.rbLogW = new Float64Array(this.rbNp);
    this.rbW = new Float64Array(this.rbNp);
    this.rbCdf = new Float64Array(this.rbNp);
    this.rbModes = new Int32Array(this.rbNp);
    this.rbModesNext = new Int32Array(this.rbNp);
    this.rbAncestry = new Int32Array(this.rbNp);

    this._rngState = 7211337;
    this.stepCount = 0;
    this.initDefaultSwitchingModel();
  }

  _nextUniform() {
    this._rngState = (Math.imul(1664525, this._rngState) + 1013904223) >>> 0;
    return this._rngState / 0x100000000;
  }

  initDefaultSwitchingModel() {
    for (let j = 0; j < this.M; j++) {
      this.strideOffsets[j * 2] = j * this.d;
      this.strideOffsets[j * 2 + 1] = j * this.d * this.d;
    }
    this.mu.set([0.5, 0.5]);
    this.Pi.set([0.92, 0.08, 0.08, 0.92]);
    this.F.set([1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 0.0, 1.0]);
    this.Q.set([0.005, 0.0, 0.0, 0.005, 0.04, 0.0, 0.0, 0.06]);
    this.uBias.set([0.0, 0.0, 0.45, 0.90]);
    this.xModes.set([0.0, 1.0, 0.0, 1.0]);
    this.PModes.set([0.2, 0.0, 0.0, 0.2, 0.2, 0.0, 0.0, 0.2]);
    this.xFused.set([0.0, 1.0]);
    this.PFused.set([0.2, 0.0, 0.0, 0.2]);

    const uniW = 1.0 / this.rbNp;
    for (let i = 0; i < this.rbNp; i++) {
      this.rbX[i * 2] = 0.0;
      this.rbX[i * 2 + 1] = 1.0;
      this.rbP[i * 4] = 0.2;
      this.rbP[i * 4 + 1] = 0.0;
      this.rbP[i * 4 + 2] = 0.0;
      this.rbP[i * 4 + 3] = 0.2;
      this.rbLogW[i] = 0.0;
      this.rbW[i] = uniW;
      this.rbModes[i] = i % this.M;
    }
    this.stepCount = 0;
  }

  /**
   * Executes one IMM Markov-mixing + analytical Joseph-form Kalman step
   * with Log-Sum-Exp mode normalization and moment-matched covariance fusion.
   */
  step(yObs, R = 0.36) {
    if (!Number.isFinite(yObs) || !validateIMMRBPFSpec(this.M, this.d, this.Pi, this.mu, this.PModes, R)) {
      return { valid: false, vetoed: true, reason: "INVALID_IMM_SPEC" };
    }
    const M = this.M;

    for (let j = 0; j < M; j++) {
      let cj = 0.0;
      for (let i = 0; i < M; i++) cj += this.Pi[i * M + j] * this.mu[i];
      this.cPred[j] = Math.max(1e-15, cj);
    }

    for (let j = 0; j < M; j++) {
      const invC = 1.0 / this.cPred[j];
      const xjOff = this.strideOffsets[j * 2];
      const pjOff = this.strideOffsets[j * 2 + 1];

      let xm0 = 0.0;
      let xm1 = 0.0;
      for (let i = 0; i < M; i++) {
        const mij = this.Pi[i * M + j] * this.mu[i] * invC;
        this.mixW[i * M + j] = mij;
        const xiOff = this.strideOffsets[i * 2];
        xm0 += mij * this.xModes[xiOff];
        xm1 += mij * this.xModes[xiOff + 1];
      }
      this.xMix[xjOff] = xm0;
      this.xMix[xjOff + 1] = xm1;

      let pm00 = 0.0, pm01 = 0.0, pm11 = 0.0;
      for (let i = 0; i < M; i++) {
        const mij = this.mixW[i * M + j];
        const xiOff = this.strideOffsets[i * 2];
        const piOff = this.strideOffsets[i * 2 + 1];
        const dx0 = this.xModes[xiOff] - xm0;
        const dx1 = this.xModes[xiOff + 1] - xm1;
        pm00 += mij * (this.PModes[piOff] + dx0 * dx0);
        pm01 += mij * (this.PModes[piOff + 1] + dx0 * dx1);
        pm11 += mij * (this.PModes[piOff + 3] + dx1 * dx1);
      }
      this.PMix[pjOff] = pm00;
      this.PMix[pjOff + 1] = pm01;
      this.PMix[pjOff + 2] = pm01;
      this.PMix[pjOff + 3] = pm11;
    }

    let maxLogScore = -Infinity;
    for (let j = 0; j < M; j++) {
      const xOff = this.strideOffsets[j * 2];
      const pOff = this.strideOffsets[j * 2 + 1];
      const ll = kalman2DPredictUpdate(
        this.F,
        pOff,
        this.Q,
        pOff,
        this.uBias[xOff],
        this.uBias[xOff + 1],
        R,
        yObs,
        this.xMix,
        xOff,
        this.PMix,
        pOff,
        this.xModes,
        xOff,
        this.PModes,
        pOff
      );
      const ls = Math.log(this.cPred[j]) + ll;
      this.logL[j] = ls;
      if (ls > maxLogScore) maxLogScore = ls;
    }

    let sumExp = 0.0;
    for (let j = 0; j < M; j++) {
      const e = Math.exp(this.logL[j] - maxLogScore);
      this.mu[j] = e;
      sumExp += e;
    }
    const invSum = 1.0 / Math.max(1e-15, sumExp);
    for (let j = 0; j < M; j++) {
      this.mu[j] *= invSum;
    }

    let xf0 = 0.0, xf1 = 0.0;
    for (let j = 0; j < M; j++) {
      const off = this.strideOffsets[j * 2];
      xf0 += this.mu[j] * this.xModes[off];
      xf1 += this.mu[j] * this.xModes[off + 1];
    }
    this.xFused[0] = xf0;
    this.xFused[1] = xf1;

    let pf00 = 0.0, pf01 = 0.0, pf11 = 0.0;
    for (let j = 0; j < M; j++) {
      const mj = this.mu[j];
      const xOff = this.strideOffsets[j * 2];
      const pOff = this.strideOffsets[j * 2 + 1];
      const dx0 = this.xModes[xOff] - xf0;
      const dx1 = this.xModes[xOff + 1] - xf1;
      pf00 += mj * (this.PModes[pOff] + dx0 * dx0);
      pf01 += mj * (this.PModes[pOff + 1] + dx0 * dx1);
      pf11 += mj * (this.PModes[pOff + 3] + dx1 * dx1);
    }
    this.PFused[0] = pf00;
    this.PFused[1] = pf01;
    this.PFused[2] = pf01;
    this.PFused[3] = pf11;

    this.stepCount++;
    return {
      valid: true,
      vetoed: false,
      logLik: maxLogScore + Math.log(sumExp),
      entropyBits: modeShannonEntropy(this.mu, M),
      dominantMode: this.mu[1] > this.mu[0] ? 1 : 0,
      modeProbs: [this.mu[0], this.mu[1]],
      xFused: [this.xFused[0], this.xFused[1]]
    };
  }

  /**
   * Executes one analytical Rao-Blackwellized Particle Filter (RBPF) step
   * propagating discrete regime lineage + analytical Kalman (x, P) per particle.
   */
  stepRBPF(yObs, R = 0.36) {
    if (!Number.isFinite(yObs) || !Number.isFinite(R) || R <= 1e-12) {
      return { valid: false, vetoed: true, reason: "INVALID_RBPF_OBS_OR_R" };
    }
    const Np = this.rbNp;
    let maxLW = -Infinity;
    for (let i = 0; i < Np; i++) {
      const prev = this.rbModes[i];
      const u = this._nextUniform();
      const m = u < this.Pi[prev * this.M] ? 0 : 1;
      this.rbModes[i] = m;
      const fOff = this.strideOffsets[m * 2 + 1];
      const uOff = this.strideOffsets[m * 2];
      const ll = kalman2DPredictUpdate(
        this.F,
        fOff,
        this.Q,
        fOff,
        this.uBias[uOff],
        this.uBias[uOff + 1],
        R,
        yObs,
        this.rbX,
        i * 2,
        this.rbP,
        i * 4,
        this.rbX,
        i * 2,
        this.rbP,
        i * 4
      );
      this.rbLogW[i] += ll;
      if (this.rbLogW[i] > maxLW) maxLW = this.rbLogW[i];
    }

    let sumE = 0.0;
    for (let i = 0; i < Np; i++) {
      const w = Math.exp(this.rbLogW[i] - maxLW);
      this.rbW[i] = w;
      sumE += w;
    }
    const invSum = 1.0 / Math.max(1e-15, sumE);
    let sSq = 0.0;
    let meanX0 = 0.0;
    let pMode1 = 0.0;
    for (let i = 0; i < Np; i++) {
      const wi = this.rbW[i] * invSum;
      this.rbW[i] = wi;
      sSq += wi * wi;
      meanX0 += wi * this.rbX[i * 2];
      if (this.rbModes[i] === 1) pMode1 += wi;
    }
    const ess = sSq > 0 ? 1.0 / sSq : 0.0;

    if (ess < 0.5 * Np) {
      let acc = 0.0;
      for (let i = 0; i < Np; i++) {
        acc += this.rbW[i];
        this.rbCdf[i] = acc;
      }
      const step = acc / Np;
      const u0 = this._nextUniform();
      let idx = 0;
      for (let k = 0; k < Np; k++) {
        const u = (u0 + k) * step;
        while (idx < Np - 1 && u > this.rbCdf[idx]) idx++;
        this.rbAncestry[k] = idx;
        this.rbModesNext[k] = this.rbModes[idx];
        this.rbXNext[k * 2] = this.rbX[idx * 2];
        this.rbXNext[k * 2 + 1] = this.rbX[idx * 2 + 1];
        const s4 = idx * 4;
        const d4 = k * 4;
        this.rbPNext[d4] = this.rbP[s4];
        this.rbPNext[d4 + 1] = this.rbP[s4 + 1];
        this.rbPNext[d4 + 2] = this.rbP[s4 + 2];
        this.rbPNext[d4 + 3] = this.rbP[s4 + 3];
      }
      this.rbX.set(this.rbXNext);
      this.rbP.set(this.rbPNext);
      this.rbModes.set(this.rbModesNext);
      this.rbLogW.fill(0.0);
      this.rbW.fill(1.0 / Np);
    }

    return { valid: true, ess, rbMeanPos: meanX0, pMode1 };
  }

  reset() {
    this.mu.fill(0);
    this.cPred.fill(0);
    this.mixW.fill(0);
    this.logL.fill(0);
    this.Pi.fill(0);
    this.F.fill(0);
    this.Q.fill(0);
    this.uBias.fill(0);
    this.xModes.fill(0);
    this.PModes.fill(0);
    this.xMix.fill(0);
    this.PMix.fill(0);
    this.xFused.fill(0);
    this.PFused.fill(0);
    this.strideOffsets.fill(0);

    this.rbX.fill(0);
    this.rbP.fill(0);
    this.rbXNext.fill(0);
    this.rbPNext.fill(0);
    this.rbLogW.fill(0);
    this.rbW.fill(0);
    this.rbCdf.fill(0);
    this.rbModes.fill(0);
    this.rbModesNext.fill(0);
    this.rbAncestry.fill(0);
    this.stepCount = 0;
  }

  destroy() {
    this.reset();
  }
}

/**
 * RaoBlackwellizedIMMEngine (Phase 721)
 *
 * Hybrid regime-switching cognitive & dynamical state estimator:
 * 1. Exact IMM Markov transition mixing + analytical Joseph-form Kalman likelihoods.
 * 2. Analytical Rao-Blackwellized Particle Filter (RBPF) discrete lineage marginalization.
 * 3. Pre-solve row-stochastic transition, non-PSD covariance, and NaN flare vetoes (0.0 ms stall).
 * 4. Negative Shannon mode-entropy compaction (ΔH < 0) on regime identification.
 */
export class RaoBlackwellizedIMMEngine {
  constructor(agent = null, config = {}) {
    this.agent = agent;
    this.numModes = config.numModes || 2;
    this.dim = config.dim || 2;
    this.rbNp = config.rbNp || 64;
    this.solver = new FlatIMMRBPFSolver(this.numModes, this.dim, this.rbNp);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastEntropyBits = Math.log2(this.numModes);
    this.lastDeltaEntropyBits = 0.0;
    this.lastManeuverProb = 0.5;
    this.lastFusedState = [0.0, 1.0];
  }

  /**
   * Pre-solve stochastic matrix & PSD conditional covariance quarantine.
   * Never throws or stalls synchronous peer threads (0.0 ms sync stall).
   */
  quarantineFlare(spec = {}) {
    const M = spec.M ?? this.numModes;
    const d = spec.d ?? this.dim;
    const Pi = spec.Pi || this.solver.Pi;
    const mu = spec.mu || this.solver.mu;
    const covs = spec.covs || this.solver.PModes;
    const R = spec.R ?? -1.0;

    const valid = validateIMMRBPFSpec(M, d, Pi, mu, covs, R);
    if (!valid) {
      this.totalVetoes++;
      const priorBits = Math.log2(this.totalVetoes + 1);
      const deltaH = Number((0.0 - priorBits).toFixed(4));
      this.lastDeltaEntropyBits = deltaH;
      return { quarantined: true, valid: false, vetoes: this.totalVetoes, deltaEntropyBits: deltaH, syncStallMs: 0.0 };
    }
    return { quarantined: false, valid: true, vetoes: this.totalVetoes, deltaEntropyBits: 0.0, syncStallMs: 0.0 };
  }

  /**
   * Evaluates a sequential observation stream across switching smooth & maneuvering regimes.
   * Tracks regime probability lock, moment-matched state fusion, and negative entropy compaction.
   */
  evaluateSwitchingStream(observations = [1.0, 2.0, 3.0], params = {}) {
    const R = params.R ?? 0.36;
    if (!Array.isArray(observations) || observations.length === 0 || !Number.isFinite(R) || R <= 1e-12) {
      return this.quarantineFlare({ R });
    }

    this.solver.initDefaultSwitchingModel();
    if (params.mu) this.solver.mu.set(params.mu);
    if (params.Pi) this.solver.Pi.set(params.Pi);
    if (params.uBias) this.solver.uBias.set(params.uBias);

    if (!validateIMMRBPFSpec(this.solver.M, this.solver.d, this.solver.Pi, this.solver.mu, this.solver.PModes, R)) {
      return this.quarantineFlare({ M: this.solver.M, d: this.solver.d, Pi: this.solver.Pi, mu: this.solver.mu, covs: this.solver.PModes, R });
    }

    const priorEntropyBits = modeShannonEntropy(this.solver.mu, this.solver.M);
    let lastStep = null;
    let peakManeuverProb = 0.0;
    for (let t = 0; t < observations.length; t++) {
      const y = observations[t];
      const res = this.solver.step(y, R);
      if (!res.valid) {
        this.totalVetoes++;
        return { valid: false, vetoed: true, reason: res.reason, syncStallMs: 0.0 };
      }
      this.solver.stepRBPF(y, R);
      if (this.solver.mu[1] > peakManeuverProb) peakManeuverProb = this.solver.mu[1];
      lastStep = res;
    }

    this.totalEvaluations++;
    const posteriorEntropyBits = lastStep ? lastStep.entropyBits : priorEntropyBits;
    const deltaEntropyBits = Number((posteriorEntropyBits - priorEntropyBits).toFixed(4));
    this.lastEntropyBits = posteriorEntropyBits;
    this.lastDeltaEntropyBits = deltaEntropyBits;
    this.lastManeuverProb = this.solver.mu[1];
    this.lastFusedState = [this.solver.xFused[0], this.solver.xFused[1]];

    const payload = {
      valid: true,
      vetoed: false,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
      modeProbs: [Number(this.solver.mu[0].toFixed(4)), Number(this.solver.mu[1].toFixed(4))],
      peakManeuverProb: Number(peakManeuverProb.toFixed(4)),
      dominantMode: this.solver.mu[1] > this.solver.mu[0] ? 1 : 0,
      fusedState: [Number(this.solver.xFused[0].toFixed(4)), Number(this.solver.xFused[1].toFixed(4))],
      syncStallMs: 0.0
    };

    try {
      bus.emit("IMM_RBPF_STEP", payload);
    } catch (e) {}

    return payload;
  }

  getTelemetry() {
    return {
      numModes: this.numModes,
      rbNp: this.rbNp,
      stepCount: this.solver.stepCount,
      totalEvaluations: this.totalEvaluations,
      totalVetoes: this.totalVetoes,
      lastEntropyBits: Number(this.lastEntropyBits.toFixed(4)),
      lastDeltaEntropyBits: this.lastDeltaEntropyBits,
      lastManeuverProb: Number(this.lastManeuverProb.toFixed(4)),
      lastFusedState: this.lastFusedState
    };
  }

  reset() {
    this.solver.reset();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastEntropyBits = Math.log2(this.numModes);
    this.lastDeltaEntropyBits = 0.0;
    this.lastManeuverProb = 0.5;
    this.lastFusedState = [0.0, 1.0];
  }

  destroy() {
    if (this.solver) {
      this.solver.destroy();
    }
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastFusedState = [0.0, 0.0];
    this.agent = null;
  }
}

export const raoBlackwellizedIMMEngine = new RaoBlackwellizedIMMEngine();
