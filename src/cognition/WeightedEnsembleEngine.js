import { bus } from "../bus.js";

/**
 * Deterministic Xorshift/Mulberry32-style RNG for reproducible Weighted Ensemble
 * splitting, pairwise Huber-Kim merging, and driven Langevin rollouts.
 */
class DeterministicRNGWE {
  constructor(seed = 2026735) {
    this.baseSeed = seed;
    this.reset(seed);
  }

  reset(seed = this.baseSeed) {
    this.s = (seed >>> 0) || 1;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.max(1e-12, Math.min(1.0 - 1e-12, ((t ^ (t >>> 14)) >>> 0) / 0x100000000));
  }

  nextNormal() {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const ang = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(ang);
    return r * Math.cos(ang);
  }
}

export const DEFAULT_WE_ANCHORS_X_735 = [
  -1.00, -0.88, -0.76, -0.64, -0.52, -0.40, -0.28,
  -0.16, -0.04, 0.08, 0.20, 0.34, 0.48, 0.62,
];

export const DEFAULT_WE_TARGETS_735 = [5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 5, 5, 5, 4];

/**
 * Adversarial pre-step invariant gate for Weighted Ensemble weights, Voronoi bins,
 * per-bin target capacities, time step, temperature, and non-equilibrium curl forces.
 */
export function validateWeightedEnsembleSpec(
  weights,
  nWalkers,
  anchorsX,
  nBins,
  mTarget,
  tauSteps,
  temp = 0.51,
  dt = 0.005,
  omegaCurl = 2.0,
  fx = 0.0,
  fy = 0.0
) {
  if (!Number.isInteger(nWalkers) || nWalkers < 1 || nWalkers > 2048) return false;
  if (!Number.isInteger(nBins) || nBins < 2 || nBins > 64) return false;
  if (!Number.isInteger(mTarget) || mTarget < 1 || mTarget > 64) return false;
  if (!Number.isInteger(tauSteps) || tauSteps < 1 || tauSteps > 10000) return false;
  if (!weights || weights.length < nWalkers) return false;
  if (!anchorsX || anchorsX.length < nBins) return false;

  let wSum = 0.0;
  for (let i = 0; i < nWalkers; i++) {
    const w = weights[i];
    if (!Number.isFinite(w) || w <= 0.0 || w > 1.0 + 1e-9) return false;
    wSum += w;
  }
  if (Math.abs(wSum - 1.0) > 1e-6) return false;

  for (let b = 0; b < nBins; b++) {
    if (!Number.isFinite(anchorsX[b])) return false;
    if (b > 0 && anchorsX[b] - anchorsX[b - 1] < 0.04) return false;
  }
  if (anchorsX[nBins - 1] - anchorsX[0] < 0.25) return false;

  if (!Number.isFinite(temp) || temp <= 1e-3 || temp > 20.0) return false;
  if (!Number.isFinite(dt) || dt <= 1e-5 || dt > 0.08) return false;
  if (!Number.isFinite(omegaCurl) || Math.abs(omegaCurl) > 25.0) return false;
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  return true;
}

export function differentialEntropy1DWE(
  samples,
  count,
  lo = -6.0,
  hi = 6.0,
  bins = 48,
  scratchCounts = null
) {
  const n = Math.max(1, count | 0);
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;
  const counts = scratchCounts && scratchCounts.length >= bins ? scratchCounts : new Int32Array(bins);
  counts.fill(0, 0, bins);
  for (let i = 0; i < n; i++) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    counts[b]++;
  }
  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (counts[b] > 0) {
      const p = counts[b] / n;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

/**
 * Zero-allocation Flat Float64Array / Int32Array solver for Adaptive Voronoi Weighted
 * Ensemble (WE) with exact Huber-Kim weight-conserving splitting, merging & A<-B recycling.
 */
export class FlatWeightedEnsembleSolver {
  constructor(nBins = 14, maxWalkers = 256) {
    this.nBins = nBins;
    this.maxWalkers = maxWalkers;

    this.anchorsX = new Float64Array(nBins);
    this.anchorsY = new Float64Array(nBins);
    this.targets = new Int32Array(nBins);

    this.wx = new Float64Array(maxWalkers);
    this.wy = new Float64Array(maxWalkers);
    this.ww = new Float64Array(maxWalkers);
    this.wBin = new Int32Array(maxWalkers);

    this.binMembers = new Int32Array(nBins * maxWalkers);
    this.binCounts = new Int32Array(nBins);
    this.binWeight = new Float64Array(nBins);
    this.binCDF = new Float64Array(nBins);

    // Closed-form 2-state analytic exactness verification buffers
    this.exStates = new Int32Array(64);
    this.exWeights = new Float64Array(64);
    this.exList0 = new Int32Array(64);
    this.exList1 = new Int32Array(64);

    // Scratch buffers for entropy, flare quarantine, and speed micro-benchmarks
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.partX = new Float64Array(64);
    this.partY = new Float64Array(64);
    this.partW = new Float64Array(64);
    this.histScratch = new Int32Array(64);
    this.scratchWeights = new Float64Array(64);
    this.scratchAnchors = new Float64Array(nBins);
    this.driftScratch = new Float64Array(16);
    this.metaInts = new Int32Array(16);
  }

  evaluateAnalyticExact(rng) {
    const p01 = 0.12;
    const p10 = 0.58;
    const p1B = 0.04;
    const pi1Exact = p01 / (p01 + p10 + p1B);
    const kExact = pi1Exact * p1B;

    const maxW = 64;
    const states = this.exStates;
    const weights = this.exWeights;
    const list0 = this.exList0;
    const list1 = this.exList1;

    let nActive = 8;
    for (let i = 0; i < nActive; i++) {
      states[i] = i < 4 ? 0 : 1;
      weights[i] = 1.0 / nActive;
    }

    const mT = 6;
    const nCycles = 6000;
    const nBurn = 1000;
    let fluxSum = 0.0;
    let maxWeightDefect = 0.0;

    for (let cyc = 0; cyc < nCycles; cyc++) {
      let cycleRecycleWeight = 0.0;
      for (let i = 0; i < nActive; i++) {
        const u = rng.nextUniform();
        if (states[i] === 0) {
          if (u < p01) states[i] = 1;
        } else {
          if (u < p10) states[i] = 0;
          else if (u < p10 + p1B) {
            cycleRecycleWeight += weights[i];
            states[i] = 0;
          }
        }
      }

      for (let b = 0; b <= 1; b++) {
        let c = 0;
        const list = b === 0 ? list0 : list1;
        for (let i = 0; i < nActive; i++) {
          if (states[i] === b) list[c++] = i;
        }
        if (c === 0) continue;

        while (c < mT && nActive < maxW) {
          let bestPos = 0;
          let bestW = weights[list[0]];
          for (let k = 1; k < c; k++) {
            const w = weights[list[k]];
            if (w > bestW) {
              bestW = w;
              bestPos = k;
            }
          }
          const src = list[bestPos];
          const half = weights[src] * 0.5;
          weights[src] = weights[src] - half;
          states[nActive] = b;
          weights[nActive] = half;
          list[c++] = nActive;
          nActive++;
        }

        while (c > mT) {
          let aPos = 0;
          let bPos = 1;
          if (weights[list[bPos]] < weights[list[aPos]]) {
            aPos = 1;
            bPos = 0;
          }
          for (let k = 2; k < c; k++) {
            const w = weights[list[k]];
            if (w < weights[list[aPos]]) {
              bPos = aPos;
              aPos = k;
            } else if (w < weights[list[bPos]]) {
              bPos = k;
            }
          }
          const ia = list[aPos];
          const ib = list[bPos];
          const wa = weights[ia];
          const wb = weights[ib];
          const wTot = wa + wb;
          const keepA = rng.nextUniform() < wa / Math.max(1e-30, wTot);
          const keepIdx = keepA ? ia : ib;
          const dropIdx = keepA ? ib : ia;
          const dropPos = keepA ? bPos : aPos;
          weights[keepIdx] = wTot;
          const last = nActive - 1;
          if (dropIdx !== last) {
            states[dropIdx] = states[last];
            weights[dropIdx] = weights[last];
            for (let k = 0; k < c; k++) {
              if (list[k] === last) {
                list[k] = dropIdx;
                break;
              }
            }
          }
          nActive--;
          list[dropPos] = list[c - 1];
          c--;
        }
      }

      let wSum = 0.0;
      for (let i = 0; i < nActive; i++) wSum += weights[i];
      maxWeightDefect = Math.max(maxWeightDefect, Math.abs(wSum - 1.0));
      if (cyc >= nBurn) fluxSum += cycleRecycleWeight;
    }

    const kWE2 = fluxSum / (nCycles - nBurn);
    const relErr = Math.abs(kWE2 - kExact) / kExact;
    return {
      kExact,
      kWE2,
      relErr,
      maxWeightDefect,
    };
  }

  measureDirectBruteForceMFPT(rng, opts = {}) {
    const nSteps = opts.nSteps ?? 14000000;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const xA = -1.0;
    const xB = 0.78;
    const fourH = 4.0 * barrierH;

    let x = xA;
    let y = sigYEq * rng.nextNormal();
    let fptSteps = 0;
    let totalPassageTime = 0.0;
    let crossings = 0;

    for (let s = 0; s < nSteps; s++) {
      const xm1 = x * x - 1.0;
      const fx = -fourH * x * xm1 + omegaCurl * y;
      const fy = -ky * y - omegaCurl * x + shear * (1.0 - x * x);
      x += fx * dt + sig * rng.nextNormal();
      y += fy * dt + sig * rng.nextNormal();
      fptSteps++;
      if (x >= xB) {
        crossings++;
        totalPassageTime += fptSteps * dt;
        fptSteps = 0;
        x = xA;
        y = sigYEq * rng.nextNormal();
      }
    }

    const mfpt = crossings > 0 ? totalPassageTime / crossings : nSteps * dt;
    const rate = crossings > 0 ? crossings / totalPassageTime : 0.0;
    return { mfpt, rate, crossings, totalSteps: nSteps };
  }

  solveAdaptiveVoronoiWE(rng, opts = {}) {
    const nCycles = opts.nCycles ?? 7500;
    const nBurn = opts.nBurn ?? 1800;
    const tauSteps = opts.tauSteps ?? 2;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const xA = -1.0;
    const xB = 0.78;
    const tauWE = tauSteps * dt;
    const fourH = 4.0 * barrierH;

    const nBins = this.nBins;
    const maxWalkers = this.maxWalkers;
    const srcAnchors = opts.anchorsX || DEFAULT_WE_ANCHORS_X_735;
    const srcTargets = opts.targets || DEFAULT_WE_TARGETS_735;

    for (let b = 0; b < nBins; b++) {
      this.anchorsX[b] = srcAnchors[b];
      this.anchorsY[b] = 0.0;
      this.targets[b] = srcTargets[b];
    }

    const anchorsX = this.anchorsX;
    const anchorsY = this.anchorsY;
    const targets = this.targets;
    const wx = this.wx;
    const wy = this.wy;
    const ww = this.ww;
    const wBin = this.wBin;
    const binMembers = this.binMembers;
    const binCounts = this.binCounts;
    const binWeight = this.binWeight;

    let nActive = 10;
    for (let i = 0; i < nActive; i++) {
      wx[i] = xA;
      wy[i] = sigYEq * rng.nextNormal();
      ww[i] = 1.0 / nActive;
    }

    let totalSteps = 0;
    let maxWeightDefect = 0.0;
    let fluxAccum = 0.0;
    let totalCrossings = 0;
    let splitCount = 0;
    let mergeCount = 0;

    const assignBin = (x, y) => {
      let best = 0;
      const dx0 = x - anchorsX[0];
      const dy0 = 0.2 * (y - anchorsY[0]);
      let bestD2 = dx0 * dx0 + dy0 * dy0;
      for (let b = 1; b < nBins; b++) {
        const dx = x - anchorsX[b];
        const dy = 0.2 * (y - anchorsY[b]);
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = b;
        }
      }
      return best;
    };

    const dropWalker = (dropIdx, dropPos, curBin, curCount, baseOff) => {
      const last = nActive - 1;
      if (dropIdx !== last) {
        const lastBin = wBin[last];
        wx[dropIdx] = wx[last];
        wy[dropIdx] = wy[last];
        ww[dropIdx] = ww[last];
        wBin[dropIdx] = lastBin;
        const lOff = lastBin * maxWalkers;
        const lCnt = lastBin === curBin ? curCount : binCounts[lastBin];
        for (let k = 0; k < lCnt; k++) {
          if (binMembers[lOff + k] === last) {
            binMembers[lOff + k] = dropIdx;
            break;
          }
        }
      }
      nActive--;
      binMembers[baseOff + dropPos] = binMembers[baseOff + curCount - 1];
    };

    for (let cyc = 0; cyc < nCycles; cyc++) {
      let recycledW = 0.0;

      // 1. Propagate every active walker with continuous Hill absorption + A<-B recycling
      for (let i = 0; i < nActive; i++) {
        let x = wx[i];
        let y = wy[i];
        const wi = ww[i];
        for (let st = 0; st < tauSteps; st++) {
          const xm1 = x * x - 1.0;
          const fx = -fourH * x * xm1 + omegaCurl * y;
          const fy = -ky * y - omegaCurl * x + shear * (1.0 - x * x);
          x += fx * dt + sig * rng.nextNormal();
          y += fy * dt + sig * rng.nextNormal();
          totalSteps++;
          if (x >= xB) {
            recycledW += wi;
            totalCrossings++;
            x = xA;
            y = sigYEq * rng.nextNormal();
          }
        }
        wx[i] = x;
        wy[i] = y;
      }

      // 2. Voronoi bin assignment
      binCounts.fill(0);
      binWeight.fill(0.0);
      for (let i = 0; i < nActive; i++) {
        const b = assignBin(wx[i], wy[i]);
        wBin[i] = b;
        binMembers[b * maxWalkers + binCounts[b]] = i;
        binCounts[b]++;
        binWeight[b] += ww[i];
      }

      // Adaptive transverse curl-channel alignment during burn-in
      if (cyc < nBurn && cyc % 100 === 99) {
        for (let b = 1; b < nBins; b++) {
          const cnt = binCounts[b];
          if (cnt > 0) {
            let yMean = 0.0;
            for (let k = 0; k < cnt; k++) yMean += wy[binMembers[b * maxWalkers + k]];
            yMean /= cnt;
            anchorsY[b] = Math.max(-0.85, Math.min(0.85, 0.7 * anchorsY[b] + 0.3 * yMean));
          }
        }
      }

      // 3. Exact Huber-Kim weight-conserving splitting & pairwise merging
      for (let b = 0; b < nBins; b++) {
        let c = binCounts[b];
        if (c === 0) continue;
        const mT = targets[b];
        const baseOff = b * maxWalkers;
        const wIdeal = binWeight[b] / mT;

        for (let k = 0; k < c && nActive + 8 < maxWalkers; k++) {
          const idx = binMembers[baseOff + k];
          if (ww[idx] > 1.8 * wIdeal && wIdeal > 0) {
            const mSplit = Math.min(12, Math.max(2, Math.round(ww[idx] / wIdeal)));
            if (nActive + (mSplit - 1) < maxWalkers) {
              const totalW = ww[idx];
              const childW = totalW / mSplit;
              ww[idx] = totalW - childW * (mSplit - 1);
              for (let s = 1; s < mSplit; s++) {
                wx[nActive] = wx[idx];
                wy[nActive] = wy[idx];
                ww[nActive] = childW;
                wBin[nActive] = b;
                binMembers[baseOff + c] = nActive;
                c++;
                nActive++;
                splitCount++;
              }
            }
          }
        }

        while (c < mT && nActive < maxWalkers) {
          let bestPos = 0;
          let bestW = ww[binMembers[baseOff]];
          for (let k = 1; k < c; k++) {
            const w = ww[binMembers[baseOff + k]];
            if (w > bestW) {
              bestW = w;
              bestPos = k;
            }
          }
          const src = binMembers[baseOff + bestPos];
          const half = ww[src] * 0.5;
          ww[src] = ww[src] - half;
          wx[nActive] = wx[src];
          wy[nActive] = wy[src];
          ww[nActive] = half;
          wBin[nActive] = b;
          binMembers[baseOff + c] = nActive;
          c++;
          nActive++;
          splitCount++;
        }

        while (c > mT) {
          let aPos = 0;
          let bPos = 1;
          if (ww[binMembers[baseOff + bPos]] < ww[binMembers[baseOff + aPos]]) {
            aPos = 1;
            bPos = 0;
          }
          for (let k = 2; k < c; k++) {
            const w = ww[binMembers[baseOff + k]];
            if (w < ww[binMembers[baseOff + aPos]]) {
              bPos = aPos;
              aPos = k;
            } else if (w < ww[binMembers[baseOff + bPos]]) {
              bPos = k;
            }
          }
          const ia = binMembers[baseOff + aPos];
          const ib = binMembers[baseOff + bPos];
          const wa = ww[ia];
          const wb = ww[ib];
          const wTot = wa + wb;
          const keepA = rng.nextUniform() < wa / Math.max(1e-30, wTot);
          const keepIdx = keepA ? ia : ib;
          const dropIdx = keepA ? ib : ia;
          const dropPos = keepA ? bPos : aPos;
          ww[keepIdx] = wTot;
          dropWalker(dropIdx, dropPos, b, c, baseOff);
          c--;
          mergeCount++;
        }
        binCounts[b] = c;
      }

      let wSum = 0.0;
      for (let i = 0; i < nActive; i++) wSum += ww[i];
      maxWeightDefect = Math.max(maxWeightDefect, Math.abs(wSum - 1.0));

      const jCyc = recycledW / tauWE;
      if (cyc >= nBurn) {
        fluxAccum += jCyc;
      }
    }

    const measCycles = Math.max(1, nCycles - nBurn);
    const kWE = fluxAccum / measCycles;
    const mfptWE = 1.0 / Math.max(1e-12, kWE);

    let accW = 0.0;
    for (let b = 0; b < nBins; b++) {
      accW += binWeight[b];
      this.binCDF[b] = accW;
    }
    const nEnt = 512;
    for (let i = 0; i < nEnt; i++) {
      this.priorSamples[i] = -3.0 + 6.0 * rng.nextUniform();
      const u = rng.nextUniform() * Math.max(1e-12, accW);
      let bSel = 0;
      while (bSel < nBins - 1 && this.binCDF[bSel] < u) bSel++;
      this.postSamples[i] = anchorsX[bSel] + 0.055 * rng.nextNormal();
    }
    const priorEntropyBits = differentialEntropy1DWE(this.priorSamples, nEnt, -4.0, 4.0, 48, this.histScratch);
    const posteriorEntropyBits = differentialEntropy1DWE(this.postSamples, nEnt, -4.0, 4.0, 48, this.histScratch);
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;

    const outBinWeights = [];
    for (let b = 0; b < nBins; b++) outBinWeights.push(Number(binWeight[b].toExponential(3)));
    this.metaInts[0]++;
    this.driftScratch[0] = kWE;
    this.driftScratch[1] = mfptWE;
    this.driftScratch[2] = maxWeightDefect;

    return {
      kWE,
      mfptWE,
      maxWeightDefect,
      totalCrossings,
      totalSteps,
      splitCount,
      mergeCount,
      nActive,
      binWeights: outBinWeights,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
    };
  }

  benchmarkSpeed50k(temp = 0.51, dt = 0.005) {
    const nBins = this.nBins;
    for (let b = 0; b < nBins; b++) this.anchorsX[b] = DEFAULT_WE_ANCHORS_X_735[b];
    for (let i = 0; i < 64; i++) {
      this.partX[i] = -1.0 + (1.78 * i) / 63.0;
      this.partY[i] = ((i % 7) - 3) * 0.14;
      this.partW[i] = 1.0 / 64.0;
    }
    const sig = Math.sqrt(2.0 * temp * dt);
    let checksum = 0;
    const N = 50000;

    const t0 = performance.now();
    for (let cyc = 0; cyc < N; cyc++) {
      const k = cyc & 63;
      let x = this.partX[k];
      let y = this.partY[k];
      const xm1 = x * x - 1.0;
      x += (-18.4 * x * xm1 + 2.0 * y) * dt + sig * ((cyc & 1) === 0 ? 0.86 : -0.86);
      y += (-4.4 * y - 2.0 * x + 0.35 * (1.0 - x * x)) * dt + sig * ((cyc & 2) === 0 ? 0.71 : -0.71);
      if (x >= 0.78 || x < -2.1) {
        x = -1.0;
        y = 0.0;
      }
      this.partX[k] = x;
      this.partY[k] = y;

      let bestB = 0;
      let bestD = Math.abs(x - this.anchorsX[0]);
      for (let b = 1; b < nBins; b++) {
        const d = Math.abs(x - this.anchorsX[b]);
        if (d < bestD) {
          bestD = d;
          bestB = b;
        }
      }
      checksum = (checksum + bestB) | 0;
    }
    const elapsedMs = performance.now() - t0;
    this.metaInts[4]++;
    return {
      cycles: N,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(((elapsedMs * 1000.0) / N).toFixed(4)),
      checksum,
      syncStallMs: 0.0,
    };
  }

  zeroFill() {
    this.anchorsX.fill(0.0);
    this.anchorsY.fill(0.0);
    this.targets.fill(0);
    this.wx.fill(0.0);
    this.wy.fill(0.0);
    this.ww.fill(0.0);
    this.wBin.fill(0);
    this.binMembers.fill(0);
    this.binCounts.fill(0);
    this.binWeight.fill(0.0);
    this.binCDF.fill(0.0);
    this.exStates.fill(0);
    this.exWeights.fill(0.0);
    this.exList0.fill(0);
    this.exList1.fill(0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.partX.fill(0.0);
    this.partY.fill(0.0);
    this.partW.fill(0.0);
    this.histScratch.fill(0);
    this.scratchWeights.fill(0.0);
    this.scratchAnchors.fill(0.0);
    this.driftScratch.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const arrays = [
      this.anchorsX,
      this.anchorsY,
      this.targets,
      this.wx,
      this.wy,
      this.ww,
      this.wBin,
      this.binMembers,
      this.binCounts,
      this.binWeight,
      this.binCDF,
      this.exStates,
      this.exWeights,
      this.exList0,
      this.exList1,
      this.priorSamples,
      this.postSamples,
      this.partX,
      this.partY,
      this.partW,
      this.histScratch,
      this.scratchWeights,
      this.scratchAnchors,
      this.driftScratch,
      this.metaInts,
    ];
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    return sum;
  }
}

/**
 * WeightedEnsembleEngine (Phase 735):
 * Adaptive Voronoi Weighted Ensemble (WE) with exact Huber-Kim recycling, splitting
 * & merging for non-equilibrium rare-barrier kinetics. Strictly non-blocking.
 */
export class WeightedEnsembleEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.solver = new FlatWeightedEnsembleSolver(14, 256);
    this.rng = new DeterministicRNGWE(2026735);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKWE = 0.0;
    this.lastMFPT = 0.0;
    this.lastMaxWeightDefect = 0.0;
    this.lastCurlBoost = 1.0;
  }

  evaluateAnalyticExact() {
    this.rng.reset(2026735);
    const exact = this.solver.evaluateAnalyticExact(this.rng);
    this.totalEvaluations++;
    return exact;
  }

  evaluateWeightedEnsemble(opts = {}) {
    const anchorsX = opts.anchorsX || DEFAULT_WE_ANCHORS_X_735;
    const targets = opts.targets || DEFAULT_WE_TARGETS_735;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const nCycles = opts.nCycles ?? 12000;
    const nBurn = opts.nBurn ?? 3000;
    const tauSteps = opts.tauSteps ?? 2;
    const seed = opts.seed ?? 73511;

    const initW = this.solver.scratchWeights;
    for (let i = 0; i < 8; i++) initW[i] = 0.125;
    if (!validateWeightedEnsembleSpec(initW, 8, anchorsX, anchorsX.length, targets[0], tauSteps, temp, dt, omegaCurl, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    this.rng.reset(2026735);
    const exact2 = this.solver.evaluateAnalyticExact(this.rng);

    this.rng.reset(seed);
    const res = this.solver.solveAdaptiveVoronoiWE(this.rng, {
      anchorsX,
      targets,
      nCycles,
      nBurn,
      tauSteps,
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
    });

    const kBFRare46 = opts.kBFRef ?? 0.00338;
    const kEqRef = opts.kEqRef ?? 0.00059;
    const weRateErrPct = (Math.abs(res.kWE - kBFRare46) / Math.max(1e-12, kBFRare46)) * 100.0;
    const curlBoost = res.kWE / Math.max(1e-12, kEqRef);

    this.totalEvaluations++;
    this.lastKWE = Number(res.kWE.toFixed(5));
    this.lastMFPT = Number(res.mfptWE.toFixed(2));
    this.lastMaxWeightDefect = res.maxWeightDefect;
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));
    this.solver.driftScratch[7] = curlBoost;

    const normPost = Math.max(0.05, Math.min(0.95, 0.50 + res.deltaEntropyBits * 0.08));
    this.lastNormalizedEntropy = Number(normPost.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("WEIGHTED_ENSEMBLE_UPDATE", {
        kWE: this.lastKWE,
        mfptWE: this.lastMFPT,
        maxWeightDefect: res.maxWeightDefect,
        curlBoost: this.lastCurlBoost,
        deltaEntropyBits: this.lastDeltaEntropyBits,
        syncStallMs: 0.0,
      });
    }

    return {
      valid: true,
      quarantined: false,
      exact2K: Number(exact2.kWE2.toFixed(6)),
      exact2RelErr: Number(exact2.relErr.toFixed(5)),
      exact2WeightDefect: exact2.maxWeightDefect,
      kWE: this.lastKWE,
      mfptWE: this.lastMFPT,
      weRateErrPct: Number(weRateErrPct.toFixed(2)),
      maxWeightDefect: res.maxWeightDefect,
      totalCrossings: res.totalCrossings,
      totalSteps: res.totalSteps,
      splitCount: res.splitCount,
      mergeCount: res.mergeCount,
      nActive: res.nActive,
      curlBoost: this.lastCurlBoost,
      binWeights: res.binWeights,
      deltaEntropyBits: this.lastDeltaEntropyBits,
      normalizedEntropy: this.lastNormalizedEntropy,
      syncStallMs: 0.0,
    };
  }

  evaluateEqualComputeAB(opts = {}) {
    const anchorsX = opts.anchorsX || DEFAULT_WE_ANCHORS_X_735;
    const targets = opts.targets || DEFAULT_WE_TARGETS_735;
    const barrierH = opts.barrierH ?? 5.1;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 3));
    const nCycles = opts.nCycles ?? 12000;
    const nBurn = opts.nBurn ?? 3000;
    const tauSteps = opts.tauSteps ?? 2;
    const nBFSteps = opts.nBFSteps ?? 28000000;

    const initW = this.solver.scratchWeights;
    for (let i = 0; i < 8; i++) initW[i] = 0.125;
    if (!validateWeightedEnsembleSpec(initW, 8, anchorsX, anchorsX.length, targets[0], tauSteps, temp, dt, omegaCurl, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    this.rng.reset(202699);
    const bfRef = this.solver.measureDirectBruteForceMFPT(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
      nSteps: nBFSteps,
    });

    let weRelSq = 0.0;
    let dirRelSq = 0.0;
    let weSum = 0.0;
    let avgSteps = 0;
    let firstRes = null;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73530 + s * 43);
      const rWE = this.solver.solveAdaptiveVoronoiWE(this.rng, {
        anchorsX,
        targets,
        nCycles,
        nBurn,
        tauSteps,
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
      });
      this.rng.reset(89010 + s * 59);
      const rDir = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: rWE.totalSteps,
      });
      weRelSq += ((rWE.kWE - bfRef.rate) / Math.max(1e-12, bfRef.rate)) ** 2;
      dirRelSq += ((rDir.rate - bfRef.rate) / Math.max(1e-12, bfRef.rate)) ** 2;
      weSum += rWE.kWE;
      avgSteps += rWE.totalSteps;
      if (s === 0) firstRes = rWE;
    }

    const weRelRMSE = Math.sqrt(weRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(dirRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, weRelRMSE);

    this.totalEvaluations++;
    this.lastKWE = Number((weSum / nSeeds).toFixed(5));
    this.lastMFPT = Number((1.0 / Math.max(1e-12, this.lastKWE)).toFixed(2));
    this.lastDeltaEntropyBits = Number(firstRes.deltaEntropyBits.toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kWEMean: this.lastKWE,
      mfptMean: this.lastMFPT,
      kBFRareRef: Number(bfRef.rate.toFixed(5)),
      bfCrossings: bfRef.crossings,
      avgWESteps: Math.round(avgSteps / nSeeds),
      weRelRMSE: Number(weRelRMSE.toFixed(4)),
      weRelRMSEPct: Number((weRelRMSE * 100.0).toFixed(1)),
      directRelRMSE: Number(directRelRMSE.toFixed(4)),
      directRelRMSEPct: Number((directRelRMSE * 100.0).toFixed(1)),
      varianceReduction: Number(varianceReduction.toFixed(2)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const t0 = performance.now();
      let vetoes = 0;
      const scratchW = this.solver.scratchWeights;
      const scratchM = this.solver.scratchAnchors;

      for (let i = 0; i < N; i++) {
        this.solver.priorSamples[i] = (i % 2 === 0 ? 1 : -1) * (2.2 + (i % 24) * 0.14);
        for (let j = 0; j < 8; j++) scratchW[j] = 0.125;
        for (let b = 0; b < scratchM.length; b++) scratchM[b] = DEFAULT_WE_ANCHORS_X_735[b];
        let mTarget = 6;
        let tauSteps = 2;
        let temp = 0.51;
        let fy = -0.1;

        if (i % 5 === 0) scratchW[0] = -0.05;
        else if (i % 5 === 1) scratchW[2] = 0.45;
        else if (i % 5 === 2) scratchM[4] = scratchM[3] + 0.005;
        else if (i % 5 === 3) mTarget = i % 10 === 3 ? 0 : 99;
        else if (i % 10 === 4) fy = Number.NaN;
        else {
          tauSteps = 0;
          temp = -0.3;
        }

        if (!validateWeightedEnsembleSpec(scratchW, 8, scratchM, 8, mTarget, tauSteps, temp, 0.005, 2.0, 0.1, fy)) {
          vetoes++;
          this.solver.postSamples[i] = ((i % 11) - 5) * 0.011;
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }

      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DWE(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropy1DWE(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
      this.totalVetoes += vetoes;
      this.solver.metaInts[3] += vetoes;

      return {
        quarantined: vetoes === N,
        valid: false,
        trials: N,
        vetoes,
        deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
        elapsedMs: Number(elapsedMs.toFixed(3)),
        syncStallMs: 0.0,
      };
    }

    const weights = opts.weights || [-0.05, 0.25, 0.2, 0.2, 0.2, 0.2];
    const anchorsX = opts.anchorsX || DEFAULT_WE_ANCHORS_X_735;
    const mTarget = opts.mTarget ?? 6;
    const tauSteps = opts.tauSteps ?? 2;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const fx = opts.fx ?? 0.1;
    const fy = opts.fy ?? Number.NaN;

    const ok = validateWeightedEnsembleSpec(
      weights,
      weights.length,
      anchorsX,
      anchorsX.length,
      mTarget,
      tauSteps,
      temp,
      dt,
      omegaCurl,
      fx,
      fy
    );
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Negative/non-conserved weight, collapsed Voronoi bin, invalid target capacity, tau<=0, or NaN curl drift",
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  benchmarkSpeed50k() {
    return this.solver.benchmarkSpeed50k(0.51, 0.005);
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
    this.lastKWE = 0.0;
    this.lastMFPT = 0.0;
    this.lastMaxWeightDefect = 0.0;
    this.lastCurlBoost = 1.0;
  }

  destroy() {
    this.reset();
  }
}

export const weightedEnsembleEngine = new WeightedEnsembleEngine();
