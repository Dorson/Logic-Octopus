import { bus } from "../bus.js";

/**
 * Validates Well-Tempered Metadynamics configuration and instantaneous collective-variable
 * state (bias factor gamma > 1, hill height 0 < w0 <= 2.5, Gaussian width 0 < sigma <= 3.0,
 * monotonic grid bounds, and finite q / gradient) prior to hill deposition.
 */
export function validateMetaDSpec(
  gamma,
  w0,
  sigma,
  sMin = -3.0,
  sMax = 3.0,
  nGrid = 151,
  q = 0.0,
  grad = 0.0
) {
  if (!Number.isFinite(gamma) || gamma <= 1.0 + 1e-6 || gamma > 100.0) return false;
  if (!Number.isFinite(w0) || w0 <= 1e-6 || w0 > 2.5) return false;
  if (!Number.isFinite(sigma) || sigma <= 1e-4 || sigma > 3.0) return false;
  if (!Number.isFinite(sMin) || !Number.isFinite(sMax) || sMin >= sMax) return false;
  if (!Number.isInteger(nGrid) || nGrid < 16 || nGrid > 1024) return false;
  if (!Number.isFinite(q) || !Number.isFinite(grad)) return false;
  return true;
}

export function logSumExpArrMetaD(arr, n, offset = 0, stride = 1) {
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

export function differentialEntropy1DMetaD(samples, count, lo = -6.0, hi = 6.0, bins = 48, histScratch = null) {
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

class DeterministicRNGMetaD {
  constructor(seed = 2026729) {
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
 * Zero-allocation typed slab solver for Well-Tempered Metadynamics,
 * Tiwary-Parrinello c(t) reweighting, and Wang-Landau flat-histogram verification.
 */
export class FlatWellTemperedMetaDSolver {
  constructor(maxGrid = 256, maxSamples = 4096, maxWLBins = 32) {
    this.maxGrid = maxGrid;
    this.maxSamples = maxSamples;
    this.maxWLBins = maxWLBins;

    this.sGrid = new Float64Array(maxGrid);
    this.V = new Float64Array(maxGrid);
    this.dV = new Float64Array(maxGrid);
    this.fesWT = new Float64Array(maxGrid);
    this.fesAcc = new Float64Array(maxGrid);
    this.tmpA = new Float64Array(maxGrid);
    this.tmpB = new Float64Array(maxGrid);
    this.logL = new Float64Array(maxGrid);
    this.logR = new Float64Array(maxGrid);

    this.keptS = new Float64Array(maxSamples);
    this.keptLogW = new Float64Array(maxSamples);
    this.wNorm = new Float64Array(maxSamples);
    this.resampled = new Float64Array(maxSamples);

    this.wlCounts = new Int32Array(maxWLBins);
    this.histScratch = new Int32Array(64);
    // [crossings, accCount, vetoCount, totalSteps]
    this.metaInts = new Int32Array(4);
    this.ugScratch = new Float64Array(2);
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

  runTrajectory(rng, opts) {
    const sMin = opts.sMin ?? -3.0;
    const sMax = opts.sMax ?? 3.0;
    const nGrid = Math.min(this.maxGrid, opts.nGrid ?? 151);
    const ds = (sMax - sMin) / (nGrid - 1);
    const invDs = 1.0 / ds;
    const sigma = opts.sigma ?? 0.16;
    const invSigma = 1.0 / sigma;
    const gamma = opts.gamma ?? 18.0;
    const deltaT = gamma - 1.0;
    const dTInv = 1.0 / deltaT;
    const wellTempered = opts.wellTempered !== false;
    const biased = opts.biased !== false;
    const gScale = wellTempered ? gamma / deltaT : 1.0;
    const w0 = opts.w0 ?? 0.16;
    const stride = opts.stride ?? 25;
    const nSteps = opts.nSteps ?? 260000;
    const dt = opts.dt ?? 0.012;
    const isDoubleWell = opts.isDoubleWell !== false;
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;

    this.V.fill(0.0, 0, nGrid);
    this.dV.fill(0.0, 0, nGrid);
    this.fesAcc.fill(0.0, 0, nGrid);
    for (let i = 0; i < nGrid; i++) this.sGrid[i] = sMin + i * ds;

    const activeHalf = isDoubleWell ? 2.35 : 1.85;
    const loActiveIdx = Math.ceil((-activeHalf - sMin) * invDs);
    const hiActiveIdx = Math.floor((activeHalf - sMin) * invDs);
    const activeN = Math.max(1, hiActiveIdx - loActiveIdx + 1);

    const wlBins = Math.min(this.maxWLBins, isDoubleWell ? 22 : 18);
    const wlLo = isDoubleWell ? -2.2 : -1.6;
    const wlHi = isDoubleWell ? 2.2 : 1.6;
    const wlSpan = wlHi - wlLo;
    this.wlCounts.fill(0, 0, wlBins);

    const burnStep = Math.floor(nSteps * 0.5);
    const sampleCap = this.maxSamples;
    const recordStride = Math.max(1, Math.floor((nSteps - burnStep) / sampleCap));
    let keptCount = 0;

    let q = isDoubleWell ? -w : -1.2;
    let lastSign = -1;
    let crossings = 0;
    let lastHillH = w0;
    let fesAccCount = 0;
    let ct = 0.0;
    const sqrt2Dt = Math.sqrt(2.0 * dt);
    const cutCells = Math.ceil(5.0 * sigma * invDs);
    const ug = this.ugScratch;

    for (let step = 1; step <= nSteps; step++) {
      if (isDoubleWell) this.evalDoubleWellU0(q, w, hB, alpha, ug);
      else this.evalHarmonicU0(q, 1.6, alpha, ug);
      const g0 = ug[1];

      let dvCurr = 0.0;
      if (biased) {
        const fIdx = Math.max(0.0, Math.min(nGrid - 1.000001, (q - sMin) * invDs));
        const idx0 = fIdx | 0;
        const frac = fIdx - idx0;
        dvCurr = this.dV[idx0] + frac * (this.dV[idx0 + 1] - this.dV[idx0]);
      }

      q = q - dt * (g0 + dvCurr) + sqrt2Dt * rng.nextGaussian();
      if (q < sMin + 0.05) q = sMin + 0.05 + (sMin + 0.05 - q);
      if (q > sMax - 0.05) q = sMax - 0.05 - (q - (sMax - 0.05));

      if (lastSign < 0 && q > 0.35) {
        crossings++;
        lastSign = 1;
      } else if (lastSign > 0 && q < -0.35) {
        crossings++;
        lastSign = -1;
      }

      if (step > burnStep && q >= wlLo && q < wlHi) {
        const wb = Math.min(wlBins - 1, Math.floor(((q - wlLo) / wlSpan) * wlBins));
        this.wlCounts[wb]++;
      }

      if (biased && step % stride === 0) {
        const fIdx = Math.max(0.0, Math.min(nGrid - 1.000001, (q - sMin) * invDs));
        const idx0 = fIdx | 0;
        const frac = fIdx - idx0;
        const vAtQ = this.V[idx0] + frac * (this.V[idx0 + 1] - this.V[idx0]);
        const h = wellTempered ? w0 * Math.exp(-vAtQ * dTInv) : w0;
        lastHillH = h;

        const cIdx = Math.round((q - sMin) * invDs);
        const iStart = Math.max(0, cIdx - cutCells);
        const iEnd = Math.min(nGrid - 1, cIdx + cutCells);
        for (let i = iStart; i <= iEnd; i++) {
          const delta = (this.sGrid[i] - q) * invSigma;
          const gVal = h * Math.exp(-0.5 * delta * delta);
          this.V[i] += gVal;
          this.dV[i] += -gVal * delta * invSigma;
        }

        if (step >= burnStep - 1000 && step % (stride * 10) === 0) {
          let mV = 0.0;
          for (let i = loActiveIdx; i <= hiActiveIdx; i++) mV += this.V[i];
          mV /= activeN;
          if (step >= burnStep) {
            for (let i = 0; i < nGrid; i++) this.fesAcc[i] += -gScale * (this.V[i] - mV);
            fesAccCount++;
          }
          if (wellTempered) {
            for (let i = 0; i < nGrid; i++) {
              this.tmpA[i] = gScale * this.V[i];
              this.tmpB[i] = dTInv * this.V[i];
            }
            ct = logSumExpArrMetaD(this.tmpA, nGrid) - logSumExpArrMetaD(this.tmpB, nGrid);
          }
        }
      }

      if (step > burnStep && step % recordStride === 0 && keptCount < sampleCap) {
        const fIdx = Math.max(0.0, Math.min(nGrid - 1.000001, (q - sMin) * invDs));
        const idx0 = fIdx | 0;
        const frac = fIdx - idx0;
        const vAtQ = biased ? this.V[idx0] + frac * (this.V[idx0 + 1] - this.V[idx0]) : 0.0;
        this.keptS[keptCount] = q;
        this.keptLogW[keptCount] = wellTempered ? vAtQ - ct : vAtQ;
        keptCount++;
      }
    }

    this.metaInts[0] += crossings;
    this.metaInts[1] += fesAccCount;
    this.metaInts[3] += nSteps;

    // Wang-Landau flatness = min(H) / mean(H)
    let wlSum = 0;
    let wlMin = Infinity;
    for (let b = 0; b < wlBins; b++) {
      wlSum += this.wlCounts[b];
      if (this.wlCounts[b] < wlMin) wlMin = this.wlCounts[b];
    }
    const wlMean = wlSum / wlBins;
    const wlFlatness = wlMean > 0 ? wlMin / wlMean : 0.0;

    if (fesAccCount > 0 && wellTempered) {
      for (let i = 0; i < nGrid; i++) this.fesWT[i] = this.fesAcc[i] / fesAccCount;
    } else {
      for (let i = 0; i < nGrid; i++) this.fesWT[i] = -gScale * this.V[i];
    }

    let actCount = 0;
    let sumF = 0.0;
    let sumU = 0.0;
    for (let i = loActiveIdx; i <= hiActiveIdx; i++) {
      const u0 = isDoubleWell ? this.evalDoubleWellU0(this.sGrid[i], w, hB, alpha) : this.evalHarmonicU0(this.sGrid[i], 1.6, alpha);
      sumF += this.fesWT[i];
      sumU += u0;
      actCount++;
    }
    const shiftF = sumF / actCount;
    const shiftU = sumU / actCount;
    let sqProfile = 0.0;
    for (let i = loActiveIdx; i <= hiActiveIdx; i++) {
      const u0 = isDoubleWell ? this.evalDoubleWellU0(this.sGrid[i], w, hB, alpha) : this.evalHarmonicU0(this.sGrid[i], 1.6, alpha);
      const diff = (this.fesWT[i] - shiftF) - (u0 - shiftU);
      sqProfile += diff * diff;
    }
    const profileRMSE = Math.sqrt(sqProfile / actCount);

    const evalBound = 2.55;
    let iL = 0;
    let iR = 0;
    for (let i = 0; i < nGrid; i++) {
      if (Math.abs(this.sGrid[i]) <= evalBound) {
        if (this.sGrid[i] < 0) this.logL[iL++] = -this.fesWT[i];
        else if (this.sGrid[i] > 0) this.logR[iR++] = -this.fesWT[i];
      }
    }
    const deltaFLR = -(logSumExpArrMetaD(this.logR, iR) - logSumExpArrMetaD(this.logL, iL));

    let priorEntropyBits = 0.0;
    let posteriorEntropyBits = 0.0;
    let deltaEntropyBits = 0.0;
    if (keptCount > 50) {
      const lseW = logSumExpArrMetaD(this.keptLogW, keptCount);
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
      priorEntropyBits = differentialEntropy1DMetaD(this.keptS, keptCount, -3.0, 3.0, 48, this.histScratch);
      posteriorEntropyBits = differentialEntropy1DMetaD(this.resampled, keptCount, -3.0, 3.0, 48, this.histScratch);
      deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;
    }

    return {
      profileRMSE,
      deltaFLR,
      wlFlatness,
      crossings,
      finalHillHeight: lastHillH,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits
    };
  }

  zeroFill() {
    this.sGrid.fill(0.0);
    this.V.fill(0.0);
    this.dV.fill(0.0);
    this.fesWT.fill(0.0);
    this.fesAcc.fill(0.0);
    this.tmpA.fill(0.0);
    this.tmpB.fill(0.0);
    this.logL.fill(0.0);
    this.logR.fill(0.0);
    this.keptS.fill(0.0);
    this.keptLogW.fill(0.0);
    this.wNorm.fill(0.0);
    this.resampled.fill(0.0);
    this.wlCounts.fill(0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.ugScratch.fill(0.0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    for (let i = 0; i < this.maxGrid; i++) {
      sum += Math.abs(this.sGrid[i]) + Math.abs(this.V[i]) + Math.abs(this.dV[i]) +
             Math.abs(this.fesWT[i]) + Math.abs(this.fesAcc[i]) +
             Math.abs(this.tmpA[i]) + Math.abs(this.tmpB[i]) +
             Math.abs(this.logL[i]) + Math.abs(this.logR[i]);
    }
    for (let i = 0; i < this.maxSamples; i++) {
      sum += Math.abs(this.keptS[i]) + Math.abs(this.keptLogW[i]) +
             Math.abs(this.wNorm[i]) + Math.abs(this.resampled[i]);
    }
    for (let i = 0; i < this.maxWLBins; i++) sum += Math.abs(this.wlCounts[i]);
    for (let i = 0; i < 64; i++) sum += Math.abs(this.histScratch[i]);
    for (let i = 0; i < 4; i++) sum += Math.abs(this.metaInts[i]);
    sum += Math.abs(this.ugScratch[0]) + Math.abs(this.ugScratch[1]);
    return sum;
  }
}

export class WellTemperedMetadynamicsEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGMetaD(2026729);
    this.solver = new FlatWellTemperedMetaDSolver(256, 4096, 32);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastProfileRMSE = 0.0;
    this.lastDeltaFLR = 0.0;
    this.lastDeltaFErr = 0.0;
    this.lastWLFlatness = 0.0;
    this.lastCrossings = 0;
    this.lastFinalHillHeight = 0.0;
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

  verifyFESAndWangLandau(opts = {}) {
    const gamma = opts.gamma ?? 18.0;
    const w0 = opts.w0 ?? 0.16;
    const sigma = opts.sigma ?? 0.16;
    const sMin = opts.sMin ?? -3.0;
    const sMax = opts.sMax ?? 3.0;
    const nGrid = opts.nGrid ?? 151;
    const stride = opts.stride ?? 25;
    const nSteps = opts.nSteps ?? 260000;
    const dt = opts.dt ?? 0.012;
    const isDoubleWell = opts.scenario !== "harmonic";
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;
    const seed = opts.seed ?? 72901;

    if (!validateMetaDSpec(gamma, w0, sigma, sMin, sMax, nGrid, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, vetoed: true, reason: "Invalid Well-Tempered Metadynamics specification", syncStallMs: 0.0 };
    }

    this.rng.reset(seed);
    const res = this.solver.runTrajectory(this.rng, {
      wellTempered: opts.wellTempered !== false,
      biased: opts.biased !== false,
      gamma,
      w0,
      sigma,
      sMin,
      sMax,
      nGrid,
      stride,
      nSteps,
      dt,
      isDoubleWell,
      w,
      hB,
      alpha
    });

    const exactDeltaFLR = this._computeExactDeltaFLR(isDoubleWell, w, hB, alpha);
    const deltaFErr = Math.abs(res.deltaFLR - exactDeltaFLR);
    const normPosterior = Math.max(
      0.05,
      Math.min(0.95, 0.30 + Math.max(-0.20, Math.min(0.35, (res.posteriorEntropyBits - 0.8) * 0.14)))
    );

    this.totalEvaluations++;
    this.lastNormalizedEntropy = normPosterior;
    this.lastDeltaEntropyBits = res.deltaEntropyBits;
    this.lastProfileRMSE = Number(res.profileRMSE.toFixed(4));
    this.lastDeltaFLR = Number(res.deltaFLR.toFixed(4));
    this.lastDeltaFErr = Number(deltaFErr.toFixed(4));
    this.lastWLFlatness = Number(res.wlFlatness.toFixed(4));
    this.lastCrossings = res.crossings;
    this.lastFinalHillHeight = Number(res.finalHillHeight.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("METAD_FES_UPDATE", {
        profileRMSE: this.lastProfileRMSE,
        deltaFLR: this.lastDeltaFLR,
        deltaFErr: this.lastDeltaFErr,
        wlFlatness: this.lastWLFlatness,
        crossings: this.lastCrossings,
        finalHillHeight: this.lastFinalHillHeight,
        deltaEntropyBits: Number(res.deltaEntropyBits.toFixed(4)),
        syncStallMs: 0.0
      });
    }

    return {
      valid: true,
      vetoed: false,
      scenario: isDoubleWell ? "double_well" : "harmonic",
      gamma,
      w0,
      sigma,
      profileRMSE: this.lastProfileRMSE,
      deltaFLR: this.lastDeltaFLR,
      exactDeltaFLR: Number(exactDeltaFLR.toFixed(4)),
      deltaFErr: this.lastDeltaFErr,
      wlFlatness: this.lastWLFlatness,
      wlFlatnessPct: Number((res.wlFlatness * 100.0).toFixed(1)),
      crossings: this.lastCrossings,
      initialHillHeight: w0,
      finalHillHeight: this.lastFinalHillHeight,
      priorEntropyBits: Number(res.priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(res.posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: Number(res.deltaEntropyBits.toFixed(4)),
      normalizedEntropy: Number(normPosterior.toFixed(4)),
      syncStallMs: 0.0
    };
  }

  evaluateBarrierEscapeAndFES(opts = {}) {
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 3));
    const nSteps = opts.nSteps ?? 240000;
    const isDoubleWell = opts.scenario !== "harmonic";
    const w = opts.w ?? 2.0;
    const hB = opts.hB ?? 9.0;
    const alpha = opts.alpha ?? 0.20;
    const exactDeltaFLR = this._computeExactDeltaFLR(isDoubleWell, w, hB, alpha);

    let wtSqErr = 0.0;
    let constSqErr = 0.0;
    let unbSqErr = 0.0;
    let wtCrossings = 0;
    let unbCrossings = 0;
    let lastDeltaH = 0.0;

    for (let s = 0; s < nSeeds; s++) {
      const seed = 72901 + s * 23;
      this.rng.reset(seed);
      const rWT = this.solver.runTrajectory(this.rng, {
        wellTempered: true,
        biased: true,
        gamma: 18.0,
        w0: 0.16,
        sigma: 0.16,
        stride: 25,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha
      });
      this.rng.reset(seed);
      const rConst = this.solver.runTrajectory(this.rng, {
        wellTempered: false,
        biased: true,
        gamma: 18.0,
        w0: 0.24,
        sigma: 0.16,
        stride: 25,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha
      });
      this.rng.reset(seed);
      const rUnb = this.solver.runTrajectory(this.rng, {
        wellTempered: false,
        biased: false,
        gamma: 18.0,
        w0: 0.16,
        sigma: 0.16,
        stride: 25,
        nSteps,
        dt: 0.012,
        isDoubleWell,
        w,
        hB,
        alpha
      });

      wtCrossings += rWT.crossings;
      unbCrossings += rUnb.crossings;
      wtSqErr += (rWT.deltaFLR - exactDeltaFLR) ** 2;
      constSqErr += Math.min(8.0, Math.abs(rConst.deltaFLR - exactDeltaFLR)) ** 2;
      const unbErr = rUnb.crossings === 0 ? 6.0 : Math.min(6.0, Math.abs(rUnb.deltaFLR - exactDeltaFLR));
      unbSqErr += unbErr * unbErr;
      if (s === 0) lastDeltaH = rWT.deltaEntropyBits;
    }

    const wtRmse = Math.sqrt(wtSqErr / nSeeds);
    const constRmse = Math.sqrt(constSqErr / nSeeds);
    const unbRmse = Math.sqrt(unbSqErr / nSeeds);
    this.totalEvaluations++;

    return {
      valid: true,
      seeds: nSeeds,
      wtRmse: Number(wtRmse.toFixed(4)),
      constRmse: Number(constRmse.toFixed(4)),
      unbRmse: Number(unbRmse.toFixed(4)),
      wtCrossings,
      unbCrossings,
      crossingUplift: Number((wtCrossings / Math.max(1, unbCrossings)).toFixed(1)),
      deltaEntropyBits: Number(lastDeltaH.toFixed(4)),
      syncStallMs: 0.0
    };
  }

  quarantineFlare(opts = {}) {
    const gamma = opts.gamma ?? 0.9;
    const w0 = opts.w0 ?? 8.5;
    const sigma = opts.sigma ?? 0.16;
    const sMin = opts.sMin ?? -3.0;
    const sMax = opts.sMax ?? 3.0;
    const nGrid = opts.nGrid ?? 151;
    const q = opts.q ?? 0.0;
    const grad = opts.grad ?? Number.NaN;

    const ok = validateMetaDSpec(gamma, w0, sigma, sMin, sMax, nGrid, q, grad);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Non-tempering bias factor (gamma<=1), runaway/negative hill w0, invalid width sigma<=0, or NaN/Inf gradient",
        syncStallMs: 0.0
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
    this.lastProfileRMSE = 0.0;
    this.lastDeltaFLR = 0.0;
    this.lastDeltaFErr = 0.0;
    this.lastWLFlatness = 0.0;
    this.lastCrossings = 0;
    this.lastFinalHillHeight = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const wellTemperedMetadynamicsEngine = new WellTemperedMetadynamicsEngine();
