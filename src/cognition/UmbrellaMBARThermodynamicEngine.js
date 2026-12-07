import { bus } from "../bus.js";

/**
 * Validates Harmonic Umbrella Window specification (center monotonicity,
 * positive spring constants, dimensionless thermodynamic overlap z <= 4.5,
 * sample counts, and finite test potentials) prior to MBAR/TI evaluation.
 */
export function validateUmbrellaSpec(M, centers, kappas, samplesPerWin, testPot) {
  if (!Number.isInteger(M) || M < 2 || M > 32) return false;
  if (!centers || !kappas || !samplesPerWin) return false;
  if (centers.length < M || kappas.length < M || samplesPerWin.length < M) return false;

  for (let m = 0; m < M; m++) {
    const c = centers[m];
    const k = kappas[m];
    const n = samplesPerWin[m];
    if (!Number.isFinite(c) || !Number.isFinite(k) || k <= 1e-6 || k > 1e4) return false;
    if (!Number.isInteger(n) || n < 10 || n > 8192) return false;
    if (m > 0) {
      if (c <= centers[m - 1]) return false;
      const combSigma = Math.sqrt(1.0 / kappas[m - 1] + 1.0 / k);
      const zSep = (c - centers[m - 1]) / combSigma;
      if (!Number.isFinite(zSep) || zSep > 4.5) return false;
    }
  }
  if (testPot) {
    for (let i = 0; i < testPot.length; i++) {
      if (!Number.isFinite(testPot[i])) return false;
    }
  }
  return true;
}

export function logSumExpArrMBAR(arr, n, offset = 0, stride = 1) {
  let mx = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = arr[offset + i * stride];
    if (v > mx) mx = v;
  }
  if (!Number.isFinite(mx)) return -Infinity;
  let sumExp = 0.0;
  for (let i = 0; i < n; i++) {
    sumExp += Math.exp(arr[offset + i * stride] - mx);
  }
  return mx + Math.log(sumExp);
}

export function differentialEntropy1DMBAR(samples, count, lo = -6.0, hi = 6.0, bins = 48, histScratch = null) {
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

class DeterministicRNGMBAR {
  constructor(seed = 2026728) {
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

  reset(seed = this.initialSeed) {
    this.state = seed >>> 0;
    this.hasSpare = false;
    this.spare = 0.0;
  }
}

/**
 * Flat zero-allocation typed slab solver for Harmonic Umbrella Sampling,
 * self-consistent Gauss-Newton MBAR, and mean-force Thermodynamic Integration (TI).
 */
export class FlatUmbrellaMBARSolver {
  constructor(maxWindows = 20, maxSamples = 12288) {
    this.maxWindows = maxWindows;
    this.maxSamples = maxSamples;

    this.centers = new Float64Array(maxWindows);
    this.kappas = new Float64Array(maxWindows);
    this.nPerWin = new Int32Array(maxWindows);
    this.logN = new Float64Array(maxWindows);
    this.f = new Float64Array(maxWindows);
    this.dFdc = new Float64Array(maxWindows);
    this.tiF = new Float64Array(maxWindows);
    this.rowP = new Float64Array(maxWindows);
    this.logTerm = new Float64Array(maxWindows);

    // Linear system scratch for (M-1) x (M-1) Gauss-Newton MBAR Hessian
    const maxK = Math.max(1, maxWindows - 1);
    this.gVec = new Float64Array(maxK);
    this.HMat = new Float64Array(maxK * maxK);
    this.AMat = new Float64Array(maxK * maxK);
    this.rhsVec = new Float64Array(maxK);
    this.dxVec = new Float64Array(maxK);

    // Sample & reduced-potential slabs
    this.qAll = new Float64Array(maxSamples);
    this.u0Vec = new Float64Array(maxSamples);
    this.uMat = new Float64Array(maxSamples * maxWindows);
    this.logD = new Float64Array(maxSamples);
    this.logW0 = new Float64Array(maxSamples);
    this.w0 = new Float64Array(maxSamples);
    this.resampled = new Float64Array(maxSamples);
    this.unbiasedScratch = new Float64Array(maxSamples);

    // Histogram / PMF reconstruction slabs
    this.pmfBins = new Float64Array(32);
    this.binMass = new Float64Array(32);
    this.histScratch = new Int32Array(64);
    // [hmcAcc, hmcProp, newtonIters, vetoCount]
    this.metaInts = new Int32Array(4);
  }

  evalHarmonicU0(q, k0 = 1.0, outUG = null) {
    const u = 0.5 * k0 * q * q;
    const g = k0 * q;
    if (outUG) {
      outUG[0] = u;
      outUG[1] = g;
    }
    return u;
  }

  evalDoubleWellU0(q, w = 2.2, hB = 9.5, alpha = 0.22, outUG = null) {
    const r = q / w;
    const r2Minus1 = r * r - 1.0;
    const u = hB * r2Minus1 * r2Minus1 + alpha * q;
    const g = hB * 4.0 * r2Minus1 * (q / (w * w)) + alpha;
    if (outUG) {
      outUG[0] = u;
      outUG[1] = g;
    }
    return u;
  }

  sampleUmbrellaWindowHMC(rng, center, kappa, isDoubleWell, paramA, paramB, paramC, nBurn, nKeep, eps, L, outOffset) {
    let q = center;
    const ug = this.rowP; // reuse first 2 slots locally before Newton solve
    if (isDoubleWell) this.evalDoubleWellU0(q, paramA, paramB, paramC, ug);
    else this.evalHarmonicU0(q, paramA, ug);

    let u0 = ug[0];
    let g0 = ug[1];
    let u = u0 + 0.5 * kappa * (q - center) * (q - center);
    let g = g0 + kappa * (q - center);

    let acc = 0;
    let prop = 0;
    let sumQ = 0.0;
    const total = nBurn + nKeep;

    for (let step = 0; step < total; step++) {
      const p0 = rng.nextGaussian();
      const h0 = u + 0.5 * p0 * p0;
      const lSteps = 2 + Math.floor(rng.nextUniform() * Math.max(2, L));

      let qProp = q;
      let pProp = p0 - 0.5 * eps * g;
      let propU0 = u0;
      let propG0 = g0;

      for (let l = 0; l < lSteps; l++) {
        qProp += eps * pProp;
        if (isDoubleWell) this.evalDoubleWellU0(qProp, paramA, paramB, paramC, ug);
        else this.evalHarmonicU0(qProp, paramA, ug);
        propU0 = ug[0];
        propG0 = ug[1];
        const gTot = propG0 + kappa * (qProp - center);
        pProp -= (l < lSteps - 1 ? 1.0 : 0.5) * eps * gTot;
      }

      const dqProp = qProp - center;
      const propU = propU0 + 0.5 * kappa * dqProp * dqProp;
      const h1 = propU + 0.5 * pProp * pProp;
      prop++;
      if (Number.isFinite(h1) && Math.log(rng.nextUniform()) < h0 - h1) {
        q = qProp;
        u0 = propU0;
        g0 = propG0;
        u = propU;
        g = propG0 + kappa * (q - center);
        acc++;
      }

      if (step >= nBurn) {
        this.qAll[outOffset + (step - nBurn)] = q;
        sumQ += q;
      }
    }

    this.metaInts[0] += acc;
    this.metaInts[1] += prop;
    return { meanQ: sumQ / Math.max(1, nKeep), accRate: acc / Math.max(1, prop) };
  }

  solveMBARNewton(M, N, maxIter = 40, tol = 1e-11) {
    this.f.fill(0.0, 0, M);
    for (let m = 0; m < M; m++) {
      this.logN[m] = Math.log(this.nPerWin[m]);
    }

    const K = M - 1;
    let residual = Infinity;
    let iters = 0;

    for (let it = 0; it < maxIter; it++) {
      this.HMat.fill(0.0, 0, K * K);
      for (let k = 0; k < K; k++) this.gVec[k] = -this.nPerWin[k + 1];

      for (let n = 0; n < N; n++) {
        const base = n * M;
        for (let j = 0; j < M; j++) {
          this.logTerm[j] = this.logN[j] + this.f[j] - this.uMat[base + j];
        }
        const ld = logSumExpArrMBAR(this.logTerm, M);
        this.logD[n] = ld;
        for (let j = 0; j < M; j++) {
          this.rowP[j] = Math.exp(this.logTerm[j] - ld);
        }
        for (let k = 0; k < K; k++) {
          const pk = this.rowP[k + 1];
          this.gVec[k] += pk;
          this.HMat[k * K + k] += pk * (1.0 - pk);
          for (let l = k + 1; l < K; l++) {
            const v = -pk * this.rowP[l + 1];
            this.HMat[k * K + l] += v;
            this.HMat[l * K + k] += v;
          }
        }
      }

      residual = 0.0;
      for (let k = 0; k < K; k++) {
        const nr = Math.abs(this.gVec[k]) / this.nPerWin[k + 1];
        if (nr > residual) residual = nr;
      }
      iters = it + 1;
      if (residual < tol) break;

      for (let i = 0; i < K * K; i++) this.AMat[i] = this.HMat[i];
      for (let i = 0; i < K; i++) {
        this.AMat[i * K + i] += 1e-10;
        this.rhsVec[i] = -this.gVec[i];
      }

      // Gaussian elimination with partial pivoting on small (M-1)x(M-1) SPD Hessian
      for (let i = 0; i < K; i++) {
        let piv = i;
        for (let r = i + 1; r < K; r++) {
          if (Math.abs(this.AMat[r * K + i]) > Math.abs(this.AMat[piv * K + i])) piv = r;
        }
        if (piv !== i) {
          for (let c = i; c < K; c++) {
            const tmp = this.AMat[i * K + c];
            this.AMat[i * K + c] = this.AMat[piv * K + c];
            this.AMat[piv * K + c] = tmp;
          }
          const tmpR = this.rhsVec[i];
          this.rhsVec[i] = this.rhsVec[piv];
          this.rhsVec[piv] = tmpR;
        }
        const diag = this.AMat[i * K + i];
        for (let r = i + 1; r < K; r++) {
          const fac = this.AMat[r * K + i] / diag;
          for (let c = i; c < K; c++) this.AMat[r * K + c] -= fac * this.AMat[i * K + c];
          this.rhsVec[r] -= fac * this.rhsVec[i];
        }
      }

      for (let i = K - 1; i >= 0; i--) {
        let s = this.rhsVec[i];
        for (let c = i + 1; c < K; c++) s -= this.AMat[i * K + c] * this.dxVec[c];
        this.dxVec[i] = s / this.AMat[i * K + i];
      }

      let stepMax = 0.0;
      for (let k = 0; k < K; k++) {
        const ax = Math.abs(this.dxVec[k]);
        if (ax > stepMax) stepMax = ax;
      }
      const stepScale = stepMax > 1.5 ? 1.5 / stepMax : 1.0;
      for (let k = 0; k < K; k++) {
        this.f[k + 1] += stepScale * this.dxVec[k];
      }
    }

    for (let n = 0; n < N; n++) {
      const base = n * M;
      for (let j = 0; j < M; j++) {
        this.logTerm[j] = this.logN[j] + this.f[j] - this.uMat[base + j];
      }
      this.logD[n] = logSumExpArrMBAR(this.logTerm, M);
    }

    this.metaInts[2] = iters;
    return { residual, iters };
  }

  zeroFill() {
    this.centers.fill(0.0);
    this.kappas.fill(0.0);
    this.nPerWin.fill(0);
    this.logN.fill(0.0);
    this.f.fill(0.0);
    this.dFdc.fill(0.0);
    this.tiF.fill(0.0);
    this.rowP.fill(0.0);
    this.logTerm.fill(0.0);
    this.gVec.fill(0.0);
    this.HMat.fill(0.0);
    this.AMat.fill(0.0);
    this.rhsVec.fill(0.0);
    this.dxVec.fill(0.0);
    this.qAll.fill(0.0);
    this.u0Vec.fill(0.0);
    this.uMat.fill(0.0);
    this.logD.fill(0.0);
    this.logW0.fill(0.0);
    this.w0.fill(0.0);
    this.resampled.fill(0.0);
    this.unbiasedScratch.fill(0.0);
    this.pmfBins.fill(0.0);
    this.binMass.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const fArrays = [
      this.centers,
      this.kappas,
      this.logN,
      this.f,
      this.dFdc,
      this.tiF,
      this.rowP,
      this.logTerm,
      this.gVec,
      this.HMat,
      this.AMat,
      this.rhsVec,
      this.dxVec,
      this.qAll,
      this.u0Vec,
      this.uMat,
      this.logD,
      this.logW0,
      this.w0,
      this.resampled,
      this.unbiasedScratch,
      this.pmfBins,
      this.binMass
    ];
    for (let a = 0; a < fArrays.length; a++) {
      const arr = fArrays[a];
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    for (let i = 0; i < this.nPerWin.length; i++) sum += Math.abs(this.nPerWin[i]);
    for (let i = 0; i < this.histScratch.length; i++) sum += Math.abs(this.histScratch[i]);
    for (let i = 0; i < this.metaInts.length; i++) sum += Math.abs(this.metaInts[i]);
    return sum;
  }
}

/**
 * Phase 728: Harmonic Umbrella Sampling & Self-Consistent MBAR Thermodynamic
 * Integration (TI) Engine. Stratified reaction-coordinate barrier crossing with
 * zero-allocation Float64Array slabs, strict pre-solve overlap quarantine,
 * and 0.0 ms synchronous consensus stall.
 */
export class UmbrellaMBARThermodynamicEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.solver = new FlatUmbrellaMBARSolver(20, 12288);
    this.rng = new DeterministicRNGMBAR(72811);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastResidual = 0.0;
    this.lastDeltaFLR = 0.0;
    this.lastDeltaFErr = 0.0;
    this.lastBarrierPMF = 0.0;
    this.lastEss = 0.0;
    this.lastMaxMBARTIDiff = 0.0;
  }

  verifyStationarityAndTIParity(opts = {}) {
    const k0 = Number.isFinite(opts.k0) ? opts.k0 : 1.0;
    const kappa = Number.isFinite(opts.kappa) ? opts.kappa : 1.8;
    const nKeep = Math.min(1600, Math.max(200, opts.nKeepPerWin || 800));
    const centers = opts.centers || [-1.8, -1.2, -0.6, 0.0, 0.6, 1.2, 1.8];
    const M = Math.min(this.solver.maxWindows, centers.length);
    const N = M * nKeep;
    if (N > this.solver.maxSamples) {
      return { valid: false, vetoed: true, reason: "Sample budget exceeds preallocated slab", syncStallMs: 0.0 };
    }

    for (let m = 0; m < M; m++) {
      this.solver.centers[m] = centers[m];
      this.solver.kappas[m] = kappa;
      this.solver.nPerWin[m] = nKeep;
    }

    if (!validateUmbrellaSpec(M, this.solver.centers, this.solver.kappas, this.solver.nPerWin, null)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, vetoed: true, reason: "Invalid umbrella specification", syncStallMs: 0.0 };
    }

    this.rng.reset(opts.seed || 72801);
    this.solver.metaInts[0] = 0;
    this.solver.metaInts[1] = 0;

    for (let m = 0; m < M; m++) {
      const sRes = this.solver.sampleUmbrellaWindowHMC(
        this.rng,
        this.solver.centers[m],
        this.solver.kappas[m],
        false,
        k0,
        0,
        0,
        100,
        nKeep,
        0.22,
        5,
        m * nKeep
      );
      this.solver.dFdc[m] = -kappa * (sRes.meanQ - this.solver.centers[m]);
    }

    for (let n = 0; n < N; n++) {
      const q = this.solver.qAll[n];
      const u0 = this.solver.evalHarmonicU0(q, k0);
      this.solver.u0Vec[n] = u0;
      for (let m = 0; m < M; m++) {
        const dq = q - this.solver.centers[m];
        this.solver.uMat[n * M + m] = u0 + 0.5 * kappa * dq * dq;
      }
    }

    const sol = this.solver.solveMBARNewton(M, N, 40, 1e-11);

    const coefExact = 0.5 * ((k0 * kappa) / (k0 + kappa));
    this.solver.tiF[0] = 0.0;
    let maxExactErr = 0.0;
    let maxTIPariErr = 0.0;
    for (let m = 0; m < M; m++) {
      if (m > 0) {
        this.solver.tiF[m] =
          this.solver.tiF[m - 1] +
          0.5 * (this.solver.dFdc[m - 1] + this.solver.dFdc[m]) * (this.solver.centers[m] - this.solver.centers[m - 1]);
      }
      const fEx = coefExact * (this.solver.centers[m] * this.solver.centers[m] - this.solver.centers[0] * this.solver.centers[0]);
      const eEx = Math.abs(this.solver.f[m] - fEx);
      const eTI = Math.abs(this.solver.f[m] - this.solver.tiF[m]);
      if (eEx > maxExactErr) maxExactErr = eEx;
      if (eTI > maxTIPariErr) maxTIPariErr = eTI;
    }

    this.lastResidual = sol.residual;
    return {
      valid: true,
      vetoed: false,
      residual: sol.residual,
      iters: sol.iters,
      maxExactErr: Number(maxExactErr.toFixed(4)),
      maxMBARTIDiff: Number(maxTIPariErr.toFixed(4)),
      syncStallMs: 0.0
    };
  }

  evaluateHighBarrierPMF(opts = {}) {
    const w = Number.isFinite(opts.w) ? opts.w : 2.2;
    const hB = Number.isFinite(opts.hB) ? opts.hB : 9.5;
    const alpha = Number.isFinite(opts.alpha) ? opts.alpha : 0.22;
    const kappa = Number.isFinite(opts.kappa) ? opts.kappa : 16.0;
    const nKeep = Math.min(720, Math.max(120, opts.nKeepPerWin || 420));
    const centers = opts.centers || [
      -2.4, -2.1, -1.8, -1.5, -1.2, -0.9, -0.6, -0.3, 0.0, 0.3, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4
    ];
    const M = Math.min(this.solver.maxWindows, centers.length);
    const N = M * nKeep;

    if (N > this.solver.maxSamples) {
      return { valid: false, vetoed: true, reason: "Sample budget exceeds preallocated slab", syncStallMs: 0.0 };
    }

    for (let m = 0; m < M; m++) {
      this.solver.centers[m] = centers[m];
      this.solver.kappas[m] = kappa;
      this.solver.nPerWin[m] = nKeep;
    }

    if (!validateUmbrellaSpec(M, this.solver.centers, this.solver.kappas, this.solver.nPerWin, null)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, vetoed: true, reason: "Invalid umbrella specification", syncStallMs: 0.0 };
    }

    this.rng.reset(opts.seed || 72811);
    this.solver.metaInts[0] = 0;
    this.solver.metaInts[1] = 0;

    for (let m = 0; m < M; m++) {
      const sRes = this.solver.sampleUmbrellaWindowHMC(
        this.rng,
        this.solver.centers[m],
        kappa,
        true,
        w,
        hB,
        alpha,
        80,
        nKeep,
        0.10,
        10,
        m * nKeep
      );
      this.solver.dFdc[m] = -kappa * (sRes.meanQ - this.solver.centers[m]);
    }

    for (let n = 0; n < N; n++) {
      const q = this.solver.qAll[n];
      const u0 = this.solver.evalDoubleWellU0(q, w, hB, alpha);
      this.solver.u0Vec[n] = u0;
      for (let m = 0; m < M; m++) {
        const dq = q - this.solver.centers[m];
        this.solver.uMat[n * M + m] = u0 + 0.5 * kappa * dq * dq;
      }
    }

    const sol = this.solver.solveMBARNewton(M, N, 40, 1e-11);

    for (let n = 0; n < N; n++) {
      this.solver.logW0[n] = -this.solver.u0Vec[n] - this.solver.logD[n];
    }
    const lseW0 = logSumExpArrMBAR(this.solver.logW0, N);
    let wLeft = 0.0;
    let wRight = 0.0;
    let sumW2 = 0.0;
    for (let n = 0; n < N; n++) {
      const wn = Math.exp(this.solver.logW0[n] - lseW0);
      this.solver.w0[n] = wn;
      sumW2 += wn * wn;
      if (this.solver.qAll[n] < 0) wLeft += wn;
      else wRight += wn;
    }
    const ess = 1.0 / Math.max(1e-12, sumW2);
    const deltaFLR = -Math.log(Math.max(1e-15, wRight) / Math.max(1e-15, wLeft));

    // PMF across 21 bins on [-2.8, 2.8]
    const nBins = 21;
    const binW = 5.6 / nBins;
    this.solver.binMass.fill(0.0, 0, nBins);
    this.solver.pmfBins.fill(Infinity, 0, nBins);
    for (let n = 0; n < N; n++) {
      const b = Math.floor((this.solver.qAll[n] + 2.8) / binW);
      if (b >= 0 && b < nBins) this.solver.binMass[b] += this.solver.w0[n];
    }
    let minF = Infinity;
    for (let b = 0; b < nBins; b++) {
      if (this.solver.binMass[b] > 1e-18) {
        this.solver.pmfBins[b] = -Math.log(this.solver.binMass[b]);
        if (this.solver.pmfBins[b] < minF) minF = this.solver.pmfBins[b];
      }
    }
    for (let b = 0; b < nBins; b++) {
      if (Number.isFinite(this.solver.pmfBins[b])) this.solver.pmfBins[b] -= minF;
    }
    const pmfBarrier = this.solver.pmfBins[Math.floor(nBins / 2)];

    this.solver.tiF[0] = 0.0;
    let maxMBARTIDiff = 0.0;
    for (let m = 1; m < M; m++) {
      this.solver.tiF[m] =
        this.solver.tiF[m - 1] +
        0.5 * (this.solver.dFdc[m - 1] + this.solver.dFdc[m]) * (this.solver.centers[m] - this.solver.centers[m - 1]);
      const diff = Math.abs(this.solver.f[m] - this.solver.tiF[m]);
      if (diff > maxMBARTIDiff) maxMBARTIDiff = diff;
    }

    // Systematic resampling to measure differential entropy contraction
    const uStart = this.rng.nextUniform() / N;
    let cdf = this.solver.w0[0];
    let idx = 0;
    for (let i = 0; i < N; i++) {
      const trg = uStart + i / N;
      while (trg > cdf && idx + 1 < N) {
        idx++;
        cdf += this.solver.w0[idx];
      }
      this.solver.resampled[i] = this.solver.qAll[idx];
    }

    const priorEntropyBits = differentialEntropy1DMBAR(this.solver.qAll, N, -6.0, 6.0, 48, this.solver.histScratch);
    const posteriorEntropyBits = differentialEntropy1DMBAR(this.solver.resampled, N, -6.0, 6.0, 48, this.solver.histScratch);
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;

    // Exact numerical quadrature truth over [-5.5, 5.5]
    const gridN = 2000;
    const gridDx = 11.0 / gridN;
    let mxL = -Infinity;
    let mxR = -Infinity;
    let minWellU = Infinity;
    let maxBarU = -Infinity;
    for (let i = 0; i < gridN; i++) {
      const qg = -5.5 + (i + 0.5) * gridDx;
      const ug = this.solver.evalDoubleWellU0(qg, w, hB, alpha);
      if (Math.abs(qg) < 0.25 && ug > maxBarU) maxBarU = ug;
      if (ug < minWellU) minWellU = ug;
      if (qg < 0 && -ug > mxL) mxL = -ug;
      if (qg >= 0 && -ug > mxR) mxR = -ug;
    }
    let sumL = 0.0;
    let sumR = 0.0;
    for (let i = 0; i < gridN; i++) {
      const qg = -5.5 + (i + 0.5) * gridDx;
      const ug = this.solver.evalDoubleWellU0(qg, w, hB, alpha);
      if (qg < 0) sumL += Math.exp(-ug - mxL);
      else sumR += Math.exp(-ug - mxR);
    }
    const exactDeltaFLR = -((mxR + Math.log(sumR)) - (mxL + Math.log(sumL)));
    const exactBarrier = maxBarU - minWellU;
    const deltaFErr = Math.abs(deltaFLR - exactDeltaFLR);

    const normPosterior = Math.max(0.05, Math.min(0.95, 0.30 + Math.max(-0.20, Math.min(0.35, (posteriorEntropyBits - 0.8) * 0.14))));

    this.totalEvaluations++;
    this.lastNormalizedEntropy = normPosterior;
    this.lastDeltaEntropyBits = deltaEntropyBits;
    this.lastResidual = sol.residual;
    this.lastDeltaFLR = Number(deltaFLR.toFixed(4));
    this.lastDeltaFErr = Number(deltaFErr.toFixed(4));
    this.lastBarrierPMF = Number(pmfBarrier.toFixed(2));
    this.lastEss = Number(ess.toFixed(1));
    this.lastMaxMBARTIDiff = Number(maxMBARTIDiff.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("MBAR_UMBRELLA_UPDATE", {
        ess: this.lastEss,
        deltaFLR: this.lastDeltaFLR,
        deltaFErr: this.lastDeltaFErr,
        barrierPMF: this.lastBarrierPMF,
        residual: sol.residual,
        deltaEntropyBits: Number(deltaEntropyBits.toFixed(4))
      });
    }

    return {
      valid: true,
      vetoed: false,
      windows: M,
      samplesTotal: N,
      residual: sol.residual,
      iters: sol.iters,
      ess: this.lastEss,
      deltaFLR: this.lastDeltaFLR,
      exactDeltaFLR: Number(exactDeltaFLR.toFixed(4)),
      deltaFErr: this.lastDeltaFErr,
      barrierPMF: this.lastBarrierPMF,
      exactBarrier: Number(exactBarrier.toFixed(2)),
      maxMBARTIDiff: this.lastMaxMBARTIDiff,
      hmcAcceptRate: Number((this.solver.metaInts[0] / Math.max(1, this.solver.metaInts[1])).toFixed(3)),
      priorEntropyBits: Number(priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
      normalizedEntropy: Number(normPosterior.toFixed(4)),
      syncStallMs: 0.0
    };
  }

  quarantineFlare(opts = {}) {
    const M = opts.M || 4;
    const centers = opts.centers ? Float64Array.from(opts.centers) : new Float64Array([-2.4, 0.8, 0.8, 2.4]);
    const kappas = opts.kappas ? Float64Array.from(opts.kappas) : new Float64Array(M).fill(40.0);
    const nPerWin = opts.samplesPerWin ? Int32Array.from(opts.samplesPerWin) : new Int32Array(M).fill(120);
    const testPot = opts.testPot ? Float64Array.from(opts.testPot) : new Float64Array([1.0, 2.0]);

    const ok = validateUmbrellaSpec(M, centers, kappas, nPerWin, testPot);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Zero-overlap umbrella gap (z > 4.5), non-positive spring k<=0, unsorted centers, or NaN/Inf potential",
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
    this.lastResidual = 0.0;
    this.lastDeltaFLR = 0.0;
    this.lastDeltaFErr = 0.0;
    this.lastBarrierPMF = 0.0;
    this.lastEss = 0.0;
    this.lastMaxMBARTIDiff = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const umbrellaMBARThermodynamicEngine = new UmbrellaMBARThermodynamicEngine();
