import { bus } from "../bus.js";

/**
 * Validates OPES compressed-KDE & ABF mean-force specification and instantaneous CV state
 * (gamma > 1, finite barrier cap 0.1 < dE <= 40, positive kernel width 1e-4 < sigma0 <= 3.0,
 * non-negative merge threshold <= 2.5, integer ABF bin count, and finite q / gradient) pre-step.
 */
export function validateOPESSpec(
  gamma,
  barrierCapDE,
  sigma0,
  mergeThr = 0.36,
  nBins = 120,
  q = 0.0,
  grad = 0.0
) {
  if (!Number.isFinite(gamma) || gamma <= 1.0 + 1e-6 || gamma > 100.0) return false;
  if (!Number.isFinite(barrierCapDE) || barrierCapDE <= 0.1 || barrierCapDE > 40.0) return false;
  if (!Number.isFinite(sigma0) || sigma0 <= 1e-4 || sigma0 > 3.0) return false;
  if (!Number.isFinite(mergeThr) || mergeThr < 0.0 || mergeThr > 2.5) return false;
  if (!Number.isInteger(nBins) || nBins < 16 || nBins > 1024) return false;
  if (!Number.isFinite(q) || !Number.isFinite(grad)) return false;
  return true;
}

export function logSumExpArrOPES(arr, n, offset = 0, stride = 1) {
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

export function differentialEntropy1DOPES(samples, count, lo = -6.0, hi = 6.0, bins = 48, histScratch = null) {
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

class DeterministicRNGOPES {
  constructor(seed = 2026730) {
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
 * Zero-allocation typed slab solver for On-the-Fly Probability-Enhanced Sampling (OPES)
 * compressed Gaussian kernel density estimation and binned Adaptive Biasing Force (ABF)
 * thermodynamic mean-force integration.
 */
export class FlatOPESABFSolver {
  constructor(maxK = 640, maxBins = 256, maxSamples = 4096) {
    this.maxK = maxK;
    this.maxBins = maxBins;
    this.maxSamples = maxSamples;

    this.muK = new Float64Array(maxK);
    this.wK = new Float64Array(maxK);
    this.sK = new Float64Array(maxK);

    this.abfSumG = new Float64Array(maxBins);
    this.abfCnt = new Int32Array(maxBins);
    this.fesOPES = new Float64Array(maxBins);
    this.fesABF = new Float64Array(maxBins);
    this.qMid = new Float64Array(maxBins);
    this.LO = new Float64Array(maxBins);
    this.RO = new Float64Array(maxBins);
    this.LA = new Float64Array(maxBins);
    this.RA = new Float64Array(maxBins);

    this.keptS = new Float64Array(maxSamples);
    this.keptLogW = new Float64Array(maxSamples);
    this.wNorm = new Float64Array(maxSamples);
    this.resampled = new Float64Array(maxSamples);

    this.histScratch = new Int32Array(64);
    // [crossings, deposits, vetoCount, kernelCount]
    this.metaInts = new Int32Array(4);
    // [u0, g0, vOPES, dvOPES]
    this.ugScratch = new Float64Array(4);
  }

  evalDoubleWellU0(q, w = 2.0, hB = 9.0, alpha = 0.20, outUG = null) {
    const r = q / w;
    const r2m1 = r * r - 1.0;
    const u = hB * r2m1 * r2m1 + alpha * q;
    const g = hB * 4.0 * r2m1 * (q / (w * w)) + alpha;
    if (outUG) {
      outUG[0] = u;
      outUG[1] = g;
    }
    return u;
  }

  evalHarmonicU0(q, k0 = 1.6, alpha = 0.15, outUG = null) {
    const u = 0.5 * k0 * q * q + alpha * q;
    const g = k0 * q + alpha;
    if (outUG) {
      outUG[0] = u;
      outUG[1] = g;
    }
    return u;
  }

  _evalOPES(x, nK, wSum, zEst, eps, prefac, useBarrierCap, invSqrt2Pi, outUG) {
    if (nK === 0 || wSum <= 0.0) {
      outUG[2] = 0.0;
      outUG[3] = 0.0;
      return;
    }
    let p = 0.0;
    let dp = 0.0;
    for (let k = 0; k < nK; k++) {
      const sk = this.sK[k];
      const invS2 = 1.0 / (sk * sk);
      const d = x - this.muK[k];
      const gauss = ((this.wK[k] * invSqrt2Pi) / sk) * Math.exp(-0.5 * d * d * invS2);
      p += gauss;
      dp += gauss * (-d * invS2);
    }
    p /= wSum;
    dp /= wSum;
    const pz = p / zEst;
    const denom = pz + eps;
    if (useBarrierCap) {
      outUG[2] = prefac * Math.log(denom);
      outUG[3] = prefac * ((dp / zEst) / denom);
    } else {
      const safePz = Math.max(1e-18, pz);
      outUG[2] = 1.25 * Math.log(safePz);
      outUG[3] = 1.25 * ((dp / zEst) / safePz);
    }
  }

  runTrajectory(rng, opts = {}) {
    const biased = opts.biased !== false;
    const useBarrierCap = opts.useBarrierCap !== false;
    const gamma = opts.gamma ?? 18.0;
    const barrierCapDE = opts.barrierCapDE ?? 13.0;
    const sigma0 = opts.sigma0 ?? 0.080;
    const mergeThr = opts.mergeThr ?? 0.36;
    const stride = opts.stride ?? 20;
    const nSteps = opts.nSteps ?? 200000;
    const dt = opts.dt ?? 0.012;
    const isDoubleWell = opts.isDoubleWell !== false;
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;

    const sMin = opts.sMin ?? -3.0;
    const sMax = opts.sMax ?? 3.0;
    const nBins = Math.min(this.maxBins, opts.nBins ?? 120);
    const ds = (sMax - sMin) / nBins;
    const invDs = 1.0 / ds;

    const eps = useBarrierCap ? Math.exp(-barrierCapDE) : 1e-18;
    const prefac = 1.0 - 1.0 / gamma;
    const gScale = gamma / (gamma - 1.0);
    const invSqrt2Pi = 1.0 / Math.sqrt(2.0 * Math.PI);

    this.muK.fill(0.0, 0, this.maxK);
    this.wK.fill(0.0, 0, this.maxK);
    this.sK.fill(0.0, 0, this.maxK);
    this.abfSumG.fill(0.0, 0, nBins);
    this.abfCnt.fill(0, 0, nBins);

    let nK = 0;
    let wSum = 0.0;
    let depCount = 0;
    let zEst = 0.35;

    const burnStep = Math.floor(nSteps * 0.45);
    const sampleCap = this.maxSamples;
    const recordStride = Math.max(1, Math.floor((nSteps - burnStep) / sampleCap));
    let keptCount = 0;

    let q = isDoubleWell ? -w : -1.2;
    let lastSign = -1;
    let crossings = 0;
    const sqrt2Dt = Math.sqrt(2.0 * dt);
    const ug = this.ugScratch;
    const mergeThr2 = mergeThr * mergeThr;
    const s02 = sigma0 * sigma0;

    for (let step = 1; step <= nSteps; step++) {
      if (isDoubleWell) this.evalDoubleWellU0(q, w, hB, alpha, ug);
      else this.evalHarmonicU0(q, 1.6, alpha, ug);
      const g0 = ug[1];

      const bi = Math.max(0, Math.min(nBins - 1, Math.floor((q - sMin) * invDs)));
      this.abfSumG[bi] += g0;
      this.abfCnt[bi]++;

      let dvQ = 0.0;
      if (biased) {
        this._evalOPES(q, nK, wSum, zEst, eps, prefac, useBarrierCap, invSqrt2Pi, ug);
        dvQ = ug[3];
      }

      q = q - dt * (g0 + dvQ) + sqrt2Dt * rng.nextGaussian();
      if (q < sMin + 0.05) q = sMin + 0.05 + (sMin + 0.05 - q);
      if (q > sMax - 0.05) q = sMax - 0.05 - (q - (sMax - 0.05));

      if (lastSign < 0 && q > 0.35) {
        crossings++;
        lastSign = 1;
      } else if (lastSign > 0 && q < -0.35) {
        crossings++;
        lastSign = -1;
      }

      if (biased && step % stride === 0) {
        if (step < nSteps * 0.25) {
          const decay = 0.996;
          wSum *= decay;
          for (let k = 0; k < nK; k++) this.wK[k] *= decay;
        }
        this._evalOPES(q, nK, wSum, zEst, eps, prefac, useBarrierCap, invSqrt2Pi, ug);
        const vQ = ug[2];
        const wt = Math.exp(Math.min(15.0, vQ));
        depCount++;
        wSum += wt;

        let bestK = -1;
        let bestD2 = mergeThr2;
        for (let k = 0; k < nK; k++) {
          const d = (q - this.muK[k]) / this.sK[k];
          const d2 = d * d;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestK = k;
          }
        }

        if (bestK >= 0) {
          const w1 = this.wK[bestK];
          const wNew = w1 + wt;
          const m1 = this.muK[bestK];
          const mNew = (w1 * m1 + wt * q) / wNew;
          const vNew =
            (w1 * (this.sK[bestK] * this.sK[bestK] + m1 * m1) + wt * (s02 + q * q)) / wNew -
            mNew * mNew;
          this.wK[bestK] = wNew;
          this.muK[bestK] = mNew;
          this.sK[bestK] = Math.sqrt(Math.max(s02, vNew));
        } else if (nK < this.maxK) {
          this.muK[nK] = q;
          this.wK[nK] = wt;
          this.sK[nK] = sigma0;
          nK++;
        } else {
          let nearK = 0;
          let nearD2 = Infinity;
          for (let k = 0; k < nK; k++) {
            const d = (q - this.muK[k]) / this.sK[k];
            if (d * d < nearD2) {
              nearD2 = d * d;
              nearK = k;
            }
          }
          const w1 = this.wK[nearK];
          const wNew = w1 + wt;
          const m1 = this.muK[nearK];
          const mNew = (w1 * m1 + wt * q) / wNew;
          const vNew =
            (w1 * (this.sK[nearK] * this.sK[nearK] + m1 * m1) + wt * (s02 + q * q)) / wNew -
            mNew * mNew;
          this.wK[nearK] = wNew;
          this.muK[nearK] = mNew;
          this.sK[nearK] = Math.sqrt(Math.max(s02, vNew));
        }

        if (depCount % 25 === 0 && nK > 0) {
          let pSum = 0.0;
          for (let k = 0; k < nK; k++) {
            let pk = 0.0;
            for (let j = 0; j < nK; j++) {
              const d = (this.muK[k] - this.muK[j]) / this.sK[j];
              pk += ((this.wK[j] * invSqrt2Pi) / this.sK[j]) * Math.exp(-0.5 * d * d);
            }
            pSum += pk / wSum;
          }
          zEst = Math.max(1e-6, pSum / nK);
        }
      }

      if (step > burnStep && step % recordStride === 0 && keptCount < sampleCap) {
        if (biased) {
          this._evalOPES(q, nK, wSum, zEst, eps, prefac, useBarrierCap, invSqrt2Pi, ug);
          this.keptLogW[keptCount] = ug[2];
        } else {
          this.keptLogW[keptCount] = 0.0;
        }
        this.keptS[keptCount] = q;
        keptCount++;
      }
    }

    this.metaInts[0] += crossings;
    this.metaInts[1] += depCount;
    this.metaInts[3] = nK;

    let prevMF = 0.0;
    for (let b = 0; b < nBins; b++) {
      this.qMid[b] = sMin + (b + 0.5) * ds;
      if (biased) {
        this._evalOPES(this.qMid[b], nK, wSum, zEst, eps, prefac, useBarrierCap, invSqrt2Pi, ug);
        this.fesOPES[b] = -gScale * ug[2];
      } else {
        this.fesOPES[b] = 0.0;
      }
      const mf = this.abfCnt[b] > 0 ? this.abfSumG[b] / this.abfCnt[b] : 0.0;
      this.fesABF[b] = b === 0 ? 0.0 : this.fesABF[b - 1] + 0.5 * (prevMF + mf) * ds;
      prevMF = mf;
    }

    const activeHalf = isDoubleWell ? 2.35 : 1.85;
    let cnt = 0;
    let sfO = 0.0;
    let sfA = 0.0;
    let su = 0.0;
    for (let b = 0; b < nBins; b++) {
      if (Math.abs(this.qMid[b]) <= activeHalf) {
        sfO += this.fesOPES[b];
        sfA += this.fesABF[b];
        su += isDoubleWell
          ? this.evalDoubleWellU0(this.qMid[b], w, hB, alpha)
          : this.evalHarmonicU0(this.qMid[b], 1.6, alpha);
        cnt++;
      }
    }
    sfO /= Math.max(1, cnt);
    sfA /= Math.max(1, cnt);
    su /= Math.max(1, cnt);

    let sqO = 0.0;
    let sqA = 0.0;
    for (let b = 0; b < nBins; b++) {
      if (Math.abs(this.qMid[b]) <= activeHalf) {
        const u0 =
          (isDoubleWell
            ? this.evalDoubleWellU0(this.qMid[b], w, hB, alpha)
            : this.evalHarmonicU0(this.qMid[b], 1.6, alpha)) - su;
        sqO += (this.fesOPES[b] - sfO - u0) ** 2;
        sqA += (this.fesABF[b] - sfA - u0) ** 2;
      }
    }
    const profileRMSE_OPES = Math.sqrt(sqO / Math.max(1, cnt));
    const profileRMSE_ABF = Math.sqrt(sqA / Math.max(1, cnt));

    let iL = 0;
    let iR = 0;
    for (let b = 0; b < nBins; b++) {
      if (Math.abs(this.qMid[b]) <= 2.55) {
        if (this.qMid[b] < 0) {
          this.LO[iL] = -this.fesOPES[b];
          this.LA[iL] = -this.fesABF[b];
          iL++;
        } else {
          this.RO[iR] = -this.fesOPES[b];
          this.RA[iR] = -this.fesABF[b];
          iR++;
        }
      }
    }
    const deltaFLR_OPES = -(logSumExpArrOPES(this.RO, iR) - logSumExpArrOPES(this.LO, iL));
    const deltaFLR_ABF = -(logSumExpArrOPES(this.RA, iR) - logSumExpArrOPES(this.LA, iL));

    let priorEntropyBits = 0.0;
    let posteriorEntropyBits = 0.0;
    let deltaEntropyBits = 0.0;
    if (keptCount > 50) {
      const lseW = logSumExpArrOPES(this.keptLogW, keptCount);
      for (let i = 0; i < keptCount; i++) this.wNorm[i] = Math.exp(this.keptLogW[i] - lseW);
      const uStart = rng.nextUniform() / keptCount;
      let cdf = this.wNorm[0];
      let rIdx = 0;
      for (let i = 0; i < keptCount; i++) {
        const trg = uStart + i / keptCount;
        while (trg > cdf && rIdx + 1 < keptCount) {
          rIdx++;
          cdf += this.wNorm[rIdx];
        }
        this.resampled[i] = this.keptS[rIdx];
      }
      priorEntropyBits = differentialEntropy1DOPES(this.keptS, keptCount, -3.0, 3.0, 48, this.histScratch);
      posteriorEntropyBits = differentialEntropy1DOPES(this.resampled, keptCount, -3.0, 3.0, 48, this.histScratch);
      deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;
    }

    return {
      profileRMSE_OPES,
      profileRMSE_ABF,
      deltaFLR_OPES,
      deltaFLR_ABF,
      kernelCount: nK,
      deposits: depCount,
      compressionRatio: depCount > 0 ? 1.0 - nK / depCount : 0.0,
      crossings,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
    };
  }

  zeroFill() {
    this.muK.fill(0.0);
    this.wK.fill(0.0);
    this.sK.fill(0.0);
    this.abfSumG.fill(0.0);
    this.abfCnt.fill(0);
    this.fesOPES.fill(0.0);
    this.fesABF.fill(0.0);
    this.qMid.fill(0.0);
    this.LO.fill(0.0);
    this.RO.fill(0.0);
    this.LA.fill(0.0);
    this.RA.fill(0.0);
    this.keptS.fill(0.0);
    this.keptLogW.fill(0.0);
    this.wNorm.fill(0.0);
    this.resampled.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.ugScratch.fill(0.0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    for (let i = 0; i < this.maxK; i++) {
      sum += Math.abs(this.muK[i]) + Math.abs(this.wK[i]) + Math.abs(this.sK[i]);
    }
    for (let i = 0; i < this.maxBins; i++) {
      sum +=
        Math.abs(this.abfSumG[i]) +
        Math.abs(this.abfCnt[i]) +
        Math.abs(this.fesOPES[i]) +
        Math.abs(this.fesABF[i]) +
        Math.abs(this.qMid[i]) +
        Math.abs(this.LO[i]) +
        Math.abs(this.RO[i]) +
        Math.abs(this.LA[i]) +
        Math.abs(this.RA[i]);
    }
    for (let i = 0; i < this.maxSamples; i++) {
      sum +=
        Math.abs(this.keptS[i]) +
        Math.abs(this.keptLogW[i]) +
        Math.abs(this.wNorm[i]) +
        Math.abs(this.resampled[i]);
    }
    for (let i = 0; i < 64; i++) sum += Math.abs(this.histScratch[i]);
    for (let i = 0; i < 4; i++) sum += Math.abs(this.metaInts[i]) + Math.abs(this.ugScratch[i]);
    return sum;
  }
}

export class OPESABFSamplingEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGOPES(2026730);
    this.solver = new FlatOPESABFSolver(640, 256, 4096);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastProfileRMSE_OPES = 0.0;
    this.lastProfileRMSE_ABF = 0.0;
    this.lastDeltaFLR_OPES = 0.0;
    this.lastDeltaFLR_ABF = 0.0;
    this.lastDeltaFErr_OPES = 0.0;
    this.lastDeltaFErr_ABF = 0.0;
    this.lastCompressionRatio = 0.0;
    this.lastCrossings = 0;
  }

  _computeExactDeltaFLR(isDoubleWell, w = 2.0, hB = 9.0, alpha = 0.20) {
    const gridN = 4000;
    const dx = 5.1 / gridN;
    let mxL = -Infinity;
    let mxR = -Infinity;
    for (let i = 0; i < gridN; i++) {
      const q = -2.55 + (i + 0.5) * dx;
      const u = isDoubleWell ? this.solver.evalDoubleWellU0(q, w, hB, alpha) : this.solver.evalHarmonicU0(q, 1.6, alpha);
      if (q < 0 && -u > mxL) mxL = -u;
      if (q >= 0 && -u > mxR) mxR = -u;
    }
    let sumL = 0.0;
    let sumR = 0.0;
    for (let i = 0; i < gridN; i++) {
      const q = -2.55 + (i + 0.5) * dx;
      const u = isDoubleWell ? this.solver.evalDoubleWellU0(q, w, hB, alpha) : this.solver.evalHarmonicU0(q, 1.6, alpha);
      if (q < 0) sumL += Math.exp(-u - mxL);
      else sumR += Math.exp(-u - mxR);
    }
    return -((mxR + Math.log(sumR)) - (mxL + Math.log(sumL)));
  }

  verifyDualFESAndCompression(opts = {}) {
    const gamma = opts.gamma ?? 18.0;
    const barrierCapDE = opts.barrierCapDE ?? 13.0;
    const sigma0 = opts.sigma0 ?? 0.080;
    const mergeThr = opts.mergeThr ?? 0.36;
    const stride = opts.stride ?? 20;
    const nSteps = opts.nSteps ?? 200000;
    const dt = opts.dt ?? 0.012;
    const nBins = opts.nBins ?? 120;
    const isDoubleWell = opts.scenario !== "harmonic";
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;
    const seed = opts.seed ?? 73001;

    if (!validateOPESSpec(gamma, barrierCapDE, sigma0, mergeThr, nBins, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, vetoed: true, reason: "Invalid OPES/ABF specification", syncStallMs: 0.0 };
    }

    this.rng.reset(seed);
    const res = this.solver.runTrajectory(this.rng, {
      biased: opts.biased !== false,
      useBarrierCap: opts.useBarrierCap !== false,
      gamma,
      barrierCapDE,
      sigma0,
      mergeThr,
      stride,
      nSteps,
      dt,
      nBins,
      isDoubleWell,
      w,
      hB,
      alpha,
    });

    const exactDeltaFLR = this._computeExactDeltaFLR(isDoubleWell, w, hB, alpha);
    const errOPES = Math.abs(res.deltaFLR_OPES - exactDeltaFLR);
    const errABF = Math.abs(res.deltaFLR_ABF - exactDeltaFLR);
    const normPosterior = Math.max(
      0.05,
      Math.min(0.95, 0.29 + Math.max(-0.20, Math.min(0.35, (res.posteriorEntropyBits - 0.8) * 0.14)))
    );

    this.totalEvaluations++;
    this.lastNormalizedEntropy = normPosterior;
    this.lastDeltaEntropyBits = res.deltaEntropyBits;
    this.lastProfileRMSE_OPES = Number(res.profileRMSE_OPES.toFixed(4));
    this.lastProfileRMSE_ABF = Number(res.profileRMSE_ABF.toFixed(4));
    this.lastDeltaFLR_OPES = Number(res.deltaFLR_OPES.toFixed(4));
    this.lastDeltaFLR_ABF = Number(res.deltaFLR_ABF.toFixed(4));
    this.lastDeltaFErr_OPES = Number(errOPES.toFixed(4));
    this.lastDeltaFErr_ABF = Number(errABF.toFixed(4));
    this.lastCompressionRatio = Number(res.compressionRatio.toFixed(4));
    this.lastCrossings = res.crossings;

    if (bus && typeof bus.emit === "function") {
      bus.emit("OPES_ABF_UPDATE", {
        profileRMSE_OPES: this.lastProfileRMSE_OPES,
        profileRMSE_ABF: this.lastProfileRMSE_ABF,
        deltaFLR_OPES: this.lastDeltaFLR_OPES,
        deltaFLR_ABF: this.lastDeltaFLR_ABF,
        deltaFErr_OPES: this.lastDeltaFErr_OPES,
        deltaFErr_ABF: this.lastDeltaFErr_ABF,
        compressionRatio: this.lastCompressionRatio,
        crossings: this.lastCrossings,
        deltaEntropyBits: Number(res.deltaEntropyBits.toFixed(4)),
        syncStallMs: 0.0,
      });
    }

    return {
      valid: true,
      vetoed: false,
      scenario: isDoubleWell ? "double_well" : "harmonic",
      gamma,
      barrierCapDE,
      sigma0,
      mergeThr,
      profileRMSE_OPES: this.lastProfileRMSE_OPES,
      profileRMSE_ABF: this.lastProfileRMSE_ABF,
      deltaFLR_OPES: this.lastDeltaFLR_OPES,
      deltaFLR_ABF: this.lastDeltaFLR_ABF,
      exactDeltaFLR: Number(exactDeltaFLR.toFixed(4)),
      deltaFErr_OPES: this.lastDeltaFErr_OPES,
      deltaFErr_ABF: this.lastDeltaFErr_ABF,
      kernelCount: res.kernelCount,
      deposits: res.deposits,
      compressionRatio: this.lastCompressionRatio,
      compressionPct: Number((res.compressionRatio * 100.0).toFixed(1)),
      crossings: this.lastCrossings,
      priorEntropyBits: Number(res.priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(res.posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: Number(res.deltaEntropyBits.toFixed(4)),
      normalizedEntropy: Number(normPosterior.toFixed(4)),
      syncStallMs: 0.0,
    };
  }

  evaluateBarrierEscapeAndFES(opts = {}) {
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 3));
    const nSteps = opts.nSteps ?? 180000;
    const isDoubleWell = opts.scenario !== "harmonic";
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;
    const exactDeltaFLR = this._computeExactDeltaFLR(isDoubleWell, w, hB, alpha);

    let opesSq = 0.0;
    let abfSq = 0.0;
    let uncapSq = 0.0;
    let unbSq = 0.0;
    let crossingsOPES = 0;
    let crossingsUnbiased = 0;
    let lastDeltaH = 0.0;
    let lastComp = 0.0;

    for (let s = 0; s < nSeeds; s++) {
      const seed = 73001 + s * 17;
      this.rng.reset(seed);
      const rO = this.solver.runTrajectory(this.rng, {
        biased: true,
        useBarrierCap: true,
        gamma: 18.0,
        barrierCapDE: 13.0,
        sigma0: 0.080,
        mergeThr: 0.36,
        stride: 20,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha,
      });
      this.rng.reset(seed);
      const rUncap = this.solver.runTrajectory(this.rng, {
        biased: true,
        useBarrierCap: false,
        gamma: 18.0,
        barrierCapDE: 13.0,
        sigma0: 0.080,
        mergeThr: 0.36,
        stride: 20,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha,
      });
      this.rng.reset(seed);
      const rUnb = this.solver.runTrajectory(this.rng, {
        biased: false,
        useBarrierCap: true,
        gamma: 18.0,
        barrierCapDE: 13.0,
        sigma0: 0.080,
        mergeThr: 0.36,
        stride: 20,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha,
      });

      crossingsOPES += rO.crossings;
      crossingsUnbiased += rUnb.crossings;
      opesSq += (rO.deltaFLR_OPES - exactDeltaFLR) ** 2;
      abfSq += (rO.deltaFLR_ABF - exactDeltaFLR) ** 2;
      uncapSq += Math.min(6.0, Math.abs(rUncap.deltaFLR_OPES - exactDeltaFLR)) ** 2;
      const unbErr = rUnb.crossings === 0 ? 6.0 : Math.min(6.0, Math.abs(rUnb.deltaFLR_ABF - exactDeltaFLR));
      unbSq += unbErr * unbErr;
      if (s === 0) {
        lastDeltaH = rO.deltaEntropyBits;
        lastComp = rO.compressionRatio;
      }
    }

    this.totalEvaluations++;
    return {
      valid: true,
      seeds: nSeeds,
      rmseOPES: Number(Math.sqrt(opesSq / nSeeds).toFixed(4)),
      rmseABF: Number(Math.sqrt(abfSq / nSeeds).toFixed(4)),
      rmseUncapped: Number(Math.sqrt(uncapSq / nSeeds).toFixed(4)),
      rmseUnbiased: Number(Math.sqrt(unbSq / nSeeds).toFixed(4)),
      crossingsOPES,
      crossingsUnbiased,
      crossingUplift: Number((crossingsOPES / Math.max(1, crossingsUnbiased)).toFixed(1)),
      compressionRatio: Number(lastComp.toFixed(4)),
      deltaEntropyBits: Number(lastDeltaH.toFixed(4)),
      syncStallMs: 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    const gamma = opts.gamma ?? 18.0;
    const barrierCapDE = opts.barrierCapDE ?? 0.0;
    const sigma0 = opts.sigma0 ?? 0.080;
    const mergeThr = opts.mergeThr ?? 0.36;
    const nBins = opts.nBins ?? 120;
    const q = opts.q ?? 0.0;
    const grad = opts.grad ?? Number.NaN;

    const ok = validateOPESSpec(gamma, barrierCapDE, sigma0, mergeThr, nBins, q, grad);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Non-positive barrier cap (dE<=0.1), invalid bandwidth sigma0<=0, gamma<=1, or NaN/Inf gradient",
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  getNormalizedEntropy() {
    return this.lastNormalizedEntropy;
  }

  getSlabAbsSum() {
    return this.solver.getSlabAbsSum();
  }

  reset() {
    this.rng.reset();
    this.solver.zeroFill();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastProfileRMSE_OPES = 0.0;
    this.lastProfileRMSE_ABF = 0.0;
    this.lastDeltaFLR_OPES = 0.0;
    this.lastDeltaFLR_ABF = 0.0;
    this.lastDeltaFErr_OPES = 0.0;
    this.lastDeltaFErr_ABF = 0.0;
    this.lastCompressionRatio = 0.0;
    this.lastCrossings = 0;
  }

  destroy() {
    this.reset();
  }
}

export const opesAbfSamplingEngine = new OPESABFSamplingEngine();
