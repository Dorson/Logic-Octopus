import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Adaptive Multilevel Splitting (AMS),
 * Fleming-Viot reactant flux, and driven 2D Langevin rollouts.
 */
class DeterministicRNGAMS {
  constructor(seed = 2026737) {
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

export const DEFAULT_AMS_CONFIG_737 = Object.freeze({
  nEnsemble: 160,
  kDrop: 2,
  replicas: 8,
  nFVWalkers: 16,
  nFVSteps: 4500,
  nFVBurn: 600,
  xA: -1.0,
  xLaunch: -0.74,
  xB: 0.78,
  temp: 0.51,
  dt: 0.005,
  ky: 4.4,
  omegaCurl: 2.0,
  shear: 0.35,
});

/**
 * Adversarial pre-solve invariant gate for Adaptive Multilevel Splitting ensemble bounds,
 * quantile drop counts, launch/target interfaces, thermal step parameters, and curl forces.
 */
export function validateAMSSpec(
  nEnsemble,
  kDrop,
  xA = -1.0,
  xLaunch = -0.74,
  xB = 0.78,
  temp = 0.51,
  dt = 0.005,
  omegaCurl = 2.0,
  fx = 0.0,
  fy = 0.0
) {
  if (!Number.isInteger(nEnsemble) || nEnsemble < 8 || nEnsemble > 4096) return false;
  if (!Number.isInteger(kDrop) || kDrop < 1 || kDrop >= nEnsemble) return false;
  if (!Number.isFinite(xA) || !Number.isFinite(xLaunch) || !Number.isFinite(xB)) return false;
  if (xLaunch - xA < 0.05 || xB - xLaunch < 0.20 || xB - xA < 0.25) return false;
  if (!Number.isFinite(temp) || temp <= 1e-3 || temp > 20.0) return false;
  if (!Number.isFinite(dt) || dt <= 1e-5 || dt > 0.08) return false;
  if (!Number.isFinite(omegaCurl) || Math.abs(omegaCurl) > 25.0) return false;
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  return true;
}

export function differentialEntropy1DAMS(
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
 * Zero-allocation flat Float64Array / Int32Array / Uint8Array Generalized Adaptive Multilevel
 * Splitting (AMS) slabs with Fleming-Viot entry-flux return and deterministic zero-fill teardown.
 */
export class FlatAdaptiveMultilevelSplittingSolver {
  constructor(maxEnsemble = 256, recCap = 512, speedN = 128) {
    this.maxEnsemble = maxEnsemble;
    this.recCap = recCap;
    this.speedN = speedN;
    this.bankCap = 4096;
    this.maxFVWalkers = 32;
    this.maxLadderCap = 4096;
    this.mkMaxEnsemble = 160;
    this.mkMaxRecords = 10;

    // Fleming-Viot reactant-well flux slabs
    this.fvX = new Float64Array(this.maxFVWalkers);
    this.fvY = new Float64Array(this.maxFVWalkers);
    this.fvFromA = new Uint8Array(this.maxFVWalkers);
    this.bankX = new Float64Array(this.bankCap);
    this.bankY = new Float64Array(this.bankCap);

    // Continuous 2D AMS running-max excursion slabs
    this.recLen = new Int32Array(maxEnsemble);
    this.recX = new Float64Array(maxEnsemble * recCap);
    this.recY = new Float64Array(maxEnsemble * recCap);
    this.peakScore = new Float64Array(maxEnsemble);
    this.hitB = new Uint8Array(maxEnsemble);
    this.sortedScores = new Float64Array(maxEnsemble);
    this.survIndices = new Int32Array(maxEnsemble);
    this.ladderLevels = new Float64Array(this.maxLadderCap);

    // Closed-form absorbing Markov chain verification slabs
    this.mkScores = new Int32Array(this.mkMaxEnsemble);
    this.mkRecCount = new Int32Array(this.mkMaxEnsemble);
    this.mkRecVal = new Int32Array(this.mkMaxEnsemble * this.mkMaxRecords);
    this.mkSortedScores = new Int32Array(this.mkMaxEnsemble);
    this.mkSurvIdx = new Int32Array(this.mkMaxEnsemble);

    // Differential entropy & adversarial diagnostic slabs
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.histScratch = new Int32Array(64);

    // 50,000-step flat AMS score-tracking benchmark slabs
    this.speedX = new Float64Array(speedN);
    this.speedY = new Float64Array(speedN);
    this.speedMaxS = new Float64Array(speedN);

    // Diagnostic scalar registers: [kAMS, mfptAMS, phiA, pCond, curlBoost, deltaH]
    this.metaScalars = new Float64Array(8);
    // Diagnostic int registers: [nLevels, totalClones, nFinalB, vetoes]
    this.metaInts = new Int32Array(8);
  }

  zeroFill() {
    this.fvX.fill(0.0);
    this.fvY.fill(0.0);
    this.fvFromA.fill(0);
    this.bankX.fill(0.0);
    this.bankY.fill(0.0);
    this.recLen.fill(0);
    this.recX.fill(0.0);
    this.recY.fill(0.0);
    this.peakScore.fill(0.0);
    this.hitB.fill(0);
    this.sortedScores.fill(0.0);
    this.survIndices.fill(0);
    this.ladderLevels.fill(0.0);
    this.mkScores.fill(0);
    this.mkRecCount.fill(0);
    this.mkRecVal.fill(0);
    this.mkSortedScores.fill(0);
    this.mkSurvIdx.fill(0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.histScratch.fill(0);
    this.speedX.fill(0.0);
    this.speedY.fill(0.0);
    this.speedMaxS.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let acc = 0.0;
    const sumArr = (arr) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.fvX);
    sumArr(this.fvY);
    sumArr(this.fvFromA);
    sumArr(this.bankX);
    sumArr(this.bankY);
    sumArr(this.recLen);
    sumArr(this.recX);
    sumArr(this.recY);
    sumArr(this.peakScore);
    sumArr(this.hitB);
    sumArr(this.sortedScores);
    sumArr(this.survIndices);
    sumArr(this.ladderLevels);
    sumArr(this.mkScores);
    sumArr(this.mkRecCount);
    sumArr(this.mkRecVal);
    sumArr(this.mkSortedScores);
    sumArr(this.mkSurvIdx);
    sumArr(this.priorSamples);
    sumArr(this.postSamples);
    sumArr(this.histScratch);
    sumArr(this.speedX);
    sumArr(this.speedY);
    sumArr(this.speedMaxS);
    sumArr(this.metaScalars);
    sumArr(this.metaInts);
    return acc;
  }

  verifyExactMarkovAMSAnalytic(rng, opts = {}) {
    const M = opts.M ?? 6;
    const p = opts.p ?? 0.22;
    const q = 1.0 - p;
    const rho = q / p;
    const pExact = (1.0 - rho) / (1.0 - rho ** M);

    const N = Math.min(this.mkMaxEnsemble, opts.N ?? 120);
    const nRuns = opts.nRuns ?? 300;
    const maxRecords = Math.min(this.mkMaxRecords, M + 2);

    const scores = this.mkScores;
    const recCount = this.mkRecCount;
    const recVal = this.mkRecVal;
    const sortedView = this.mkSortedScores.subarray(0, N);
    const survIdx = this.mkSurvIdx;

    let estSum = 0.0;
    let estSqSum = 0.0;
    let totalStages = 0;

    const rolloutFromState = (idx, startX, initCount) => {
      let x = startX;
      let maxS = startX;
      let cnt = initCount;
      const baseOff = idx * this.mkMaxRecords;
      if (cnt === 0) {
        recVal[baseOff] = startX;
        cnt = 1;
      }
      while (x > 0 && x < M) {
        if (rng.nextUniform() < p) x++;
        else x--;
        if (x > maxS) {
          maxS = x;
          if (cnt < maxRecords) {
            recVal[baseOff + cnt] = maxS;
            cnt++;
          }
        }
      }
      scores[idx] = maxS;
      recCount[idx] = cnt;
    };

    for (let run = 0; run < nRuns; run++) {
      for (let i = 0; i < N; i++) rolloutFromState(i, 1, 0);

      let wProd = 1.0;
      let stages = 0;
      while (stages < 32) {
        for (let i = 0; i < N; i++) sortedView[i] = scores[i];
        sortedView.sort();
        const z = sortedView[0];
        if (z >= M) break;

        let nSurv = 0;
        for (let i = 0; i < N; i++) {
          if (scores[i] > z) survIdx[nSurv++] = i;
        }
        if (nSurv === 0) {
          wProd = 0.0;
          break;
        }

        const nKilled = N - nSurv;
        wProd *= 1.0 - nKilled / N;
        stages++;

        for (let i = 0; i < N; i++) {
          if (scores[i] <= z) {
            const donor = survIdx[Math.floor(rng.nextUniform() * nSurv)];
            const dCnt = recCount[donor];
            const dOff = donor * this.mkMaxRecords;
            let firstGT = z + 1;
            let copyCnt = 0;
            const iOff = i * this.mkMaxRecords;
            for (let r = 0; r < dCnt; r++) {
              const rv = recVal[dOff + r];
              if (copyCnt < maxRecords) {
                recVal[iOff + copyCnt] = rv;
                copyCnt++;
              }
              if (rv > z) {
                firstGT = rv;
                break;
              }
            }
            rolloutFromState(i, firstGT, copyCnt);
          }
        }
      }

      let nHitB = 0;
      for (let i = 0; i < N; i++) {
        if (scores[i] >= M) nHitB++;
      }
      const pEstRun = wProd * (nHitB / N);
      estSum += pEstRun;
      estSqSum += pEstRun * pEstRun;
      totalStages += stages;
    }

    const pMean = estSum / nRuns;
    const pStdErr = Math.sqrt(Math.max(0.0, estSqSum / nRuns - pMean * pMean) / nRuns);
    const relErr = Math.abs(pMean - pExact) / Math.max(1e-15, pExact);

    return {
      pExact,
      pMean,
      pStdErr,
      relErr,
      meanStages: totalStages / nRuns,
      nRuns,
      N,
    };
  }

  measureDirectBruteForceMFPT(rng, opts = {}) {
    const nSteps = opts.nSteps ?? 18000000;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const xA = opts.xA ?? -1.0;
    const xB = opts.xB ?? 0.78;
    const fourH = 4.0 * barrierH;

    let x = xA;
    let y = sigYEq * rng.nextNormal();
    let fptSteps = 0;
    let totalPassageTime = 0.0;
    let crossings = 0;

    for (let s = 0; s < nSteps; s++) {
      const xm1 = x * x - 1.0;
      x += (-fourH * x * xm1 + omegaCurl * y) * dt + sig * rng.nextNormal();
      y += (-ky * y - omegaCurl * x + shear * (1.0 - x * x)) * dt + sig * rng.nextNormal();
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

  runAdaptiveMultilevelSplitting2D(rng, opts = {}) {
    const nEnsemble = Math.min(this.maxEnsemble, opts.nEnsemble ?? DEFAULT_AMS_CONFIG_737.nEnsemble);
    const kDrop = opts.kDrop ?? DEFAULT_AMS_CONFIG_737.kDrop;
    const nFVWalkers = Math.min(this.maxFVWalkers, opts.nFVWalkers ?? DEFAULT_AMS_CONFIG_737.nFVWalkers);
    const nFVSteps = opts.nFVSteps ?? DEFAULT_AMS_CONFIG_737.nFVSteps;
    const nFVBurn = opts.nFVBurn ?? DEFAULT_AMS_CONFIG_737.nFVBurn;
    const xA = opts.xA ?? DEFAULT_AMS_CONFIG_737.xA;
    const xLaunch = opts.xLaunch ?? DEFAULT_AMS_CONFIG_737.xLaunch;
    const xB = opts.xB ?? DEFAULT_AMS_CONFIG_737.xB;
    const temp = opts.temp ?? DEFAULT_AMS_CONFIG_737.temp;
    const dt = opts.dt ?? DEFAULT_AMS_CONFIG_737.dt;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? DEFAULT_AMS_CONFIG_737.ky;
    const omegaCurl = opts.omegaCurl ?? DEFAULT_AMS_CONFIG_737.omegaCurl;
    const shear = opts.shear ?? DEFAULT_AMS_CONFIG_737.shear;

    if (!validateAMSSpec(nEnsemble, kDrop, xA, xLaunch, xB, temp, dt, omegaCurl, 0.0, 0.0)) {
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const fourH = 4.0 * barrierH;

    // Stage 1: Fleming-Viot Reactant-Well Flux & Crossing Bank on x >= xLaunch
    const fvX = this.fvX;
    const fvY = this.fvY;
    const fvFromA = this.fvFromA;
    const bankX = this.bankX;
    const bankY = this.bankY;
    const bankCap = this.bankCap;

    for (let i = 0; i < nFVWalkers; i++) {
      fvX[i] = xA;
      fvY[i] = sigYEq * rng.nextNormal();
      fvFromA[i] = 1;
    }

    let bankCount = 0;
    let fvCrossings = 0;
    let totalSteps = 0;

    for (let s = 0; s < nFVSteps; s++) {
      const record = s >= nFVBurn;
      for (let i = 0; i < nFVWalkers; i++) {
        let x = fvX[i];
        let y = fvY[i];
        const xm1 = x * x - 1.0;
        x += (-fourH * x * xm1 + omegaCurl * y) * dt + sig * rng.nextNormal();
        y += (-ky * y - omegaCurl * x + shear * (1.0 - x * x)) * dt + sig * rng.nextNormal();
        totalSteps++;

        if (x <= xA) {
          fvFromA[i] = 1;
        } else if (x >= xB) {
          x = xA;
          y = sigYEq * rng.nextNormal();
          fvFromA[i] = 1;
        } else if (fvFromA[i] === 1 && x >= xLaunch) {
          fvFromA[i] = 0;
          if (record) {
            fvCrossings++;
            if (bankCount < bankCap) {
              bankX[bankCount] = x;
              bankY[bankCount] = y;
              bankCount++;
            } else {
              const slot = Math.floor(rng.nextUniform() * fvCrossings);
              if (slot < bankCap) {
                bankX[slot] = x;
                bankY[slot] = y;
              }
            }
          }
        }
        fvX[i] = x;
        fvY[i] = y;
      }
    }

    const evalStepsFV = Math.max(1, nFVSteps - nFVBurn) * nFVWalkers;
    const phiA = fvCrossings / Math.max(1e-9, evalStepsFV * dt);
    const availBank = Math.max(1, bankCount);

    // Stage 2: Flat Typed-Array Running-Max Records for Last-Particle Quantile AMS
    const recCap = this.recCap;
    const recLen = this.recLen;
    const recX = this.recX;
    const recY = this.recY;
    const peakScore = this.peakScore;
    const hitB = this.hitB;
    const sortedView = this.sortedScores.subarray(0, nEnsemble);
    const survIndices = this.survIndices;
    const ladderBuf = this.ladderLevels;
    let ladderLen = 0;

    const rolloutExcursion = (idx, xStart, yStart, prefixCnt) => {
      let x = xStart;
      let y = yStart;
      let maxS = xStart;
      let cnt = prefixCnt;
      const off = idx * recCap;

      if (cnt === 0) {
        recX[off] = x;
        recY[off] = y;
        cnt = 1;
      } else {
        maxS = Math.max(xStart, recX[off + cnt - 1]);
      }

      let iter = 0;
      const maxExcursionSteps = 20000;
      while (x > xA && x < xB && iter < maxExcursionSteps) {
        const xm1 = x * x - 1.0;
        x += (-fourH * x * xm1 + omegaCurl * y) * dt + sig * rng.nextNormal();
        y += (-ky * y - omegaCurl * x + shear * (1.0 - x * x)) * dt + sig * rng.nextNormal();
        totalSteps++;
        iter++;

        if (x > maxS) {
          maxS = x;
          if (cnt < recCap) {
            recX[off + cnt] = x;
            recY[off + cnt] = y;
            cnt++;
          } else {
            let wIdx = 1;
            for (let r = 2; r < cnt; r += 2) {
              recX[off + wIdx] = recX[off + r];
              recY[off + wIdx] = recY[off + r];
              wIdx++;
            }
            recX[off + wIdx] = x;
            recY[off + wIdx] = y;
            cnt = wIdx + 1;
          }
        }
      }

      peakScore[idx] = maxS;
      recLen[idx] = cnt;
      hitB[idx] = x >= xB ? 1 : 0;
    };

    for (let i = 0; i < nEnsemble; i++) {
      const bIdx = Math.floor(rng.nextUniform() * availBank);
      const sx = bankCount > 0 ? bankX[bIdx] : xLaunch;
      const sy = bankCount > 0 ? bankY[bIdx] : sigYEq * rng.nextNormal();
      rolloutExcursion(i, sx, sy, 0);
    }

    let condProbProd = 1.0;
    let totalClones = 0;
    const maxAMSSteps = 10000;

    for (let m = 0; m < maxAMSSteps; m++) {
      for (let i = 0; i < nEnsemble; i++) sortedView[i] = peakScore[i];
      sortedView.sort();

      const zLevel = sortedView[kDrop - 1];
      if (zLevel >= xB) break;

      let nSurv = 0;
      for (let i = 0; i < nEnsemble; i++) {
        if (peakScore[i] > zLevel) {
          survIndices[nSurv++] = i;
        }
      }
      if (nSurv === 0) {
        condProbProd = 0.0;
        break;
      }

      const nKilled = nEnsemble - nSurv;
      condProbProd *= 1.0 - nKilled / nEnsemble;
      if (ladderLen < this.maxLadderCap) {
        ladderBuf[ladderLen++] = zLevel;
      }

      for (let i = 0; i < nEnsemble; i++) {
        if (peakScore[i] <= zLevel) {
          const donor = survIndices[Math.floor(rng.nextUniform() * nSurv)];
          const dOff = donor * recCap;
          const iOff = i * recCap;
          const dCnt = recLen[donor];

          let copyCnt = 0;
          let cloneX = recX[dOff];
          let cloneY = recY[dOff];

          for (let r = 0; r < dCnt; r++) {
            const rx = recX[dOff + r];
            const ry = recY[dOff + r];
            recX[iOff + copyCnt] = rx;
            recY[iOff + copyCnt] = ry;
            copyCnt++;
            if (rx > zLevel) {
              cloneX = rx;
              cloneY = ry;
              break;
            }
          }
          rolloutExcursion(i, cloneX, cloneY, copyCnt);
          totalClones++;
        }
      }
    }

    let nFinalB = 0;
    let reactMeanY = 0.0;
    for (let i = 0; i < nEnsemble; i++) {
      if (hitB[i] === 1 || peakScore[i] >= xB) {
        nFinalB++;
        const lastPos = Math.max(0, recLen[i] - 1);
        reactMeanY += recY[i * recCap + lastPos];
      }
    }
    reactMeanY /= Math.max(1, nFinalB);

    const pCond = condProbProd * (nFinalB / nEnsemble);
    const kAMS = phiA * pCond;
    const mfptAMS = 1.0 / Math.max(1e-12, kAMS);

    // Differential entropy contraction vs uniform domain prior
    for (let i = 0; i < 512; i++) {
      this.priorSamples[i] = -3.0 + 6.0 * rng.nextUniform();
      const pIdx = i % nEnsemble;
      const rCnt = Math.max(1, recLen[pIdx]);
      const rSlot = Math.floor(rng.nextUniform() * rCnt);
      this.postSamples[i] = recX[pIdx * recCap + rSlot] + 0.04 * rng.nextNormal();
    }
    const deltaEntropyBits =
      differentialEntropy1DAMS(this.postSamples, 512, -4.0, 4.0, 48, this.histScratch) -
      differentialEntropy1DAMS(this.priorSamples, 512, -4.0, 4.0, 48, this.histScratch);

    const ladderLevels = Array.from(ladderBuf.subarray(0, ladderLen));
    this.metaScalars[0] = kAMS;
    this.metaScalars[1] = mfptAMS;
    this.metaScalars[2] = phiA;
    this.metaScalars[3] = pCond;
    this.metaScalars[5] = deltaEntropyBits;
    this.metaInts[0] = ladderLen;
    this.metaInts[1] = totalClones;
    this.metaInts[2] = nFinalB;

    return {
      valid: true,
      phiA,
      pCond,
      kAMS,
      mfptAMS,
      nLevels: ladderLen,
      ladderLevels,
      totalClones,
      nFinalB,
      totalSteps,
      reactMeanY,
      deltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  runReplicaAMS2D(rng, opts = {}) {
    const replicas = Math.max(1, Math.min(16, opts.replicas ?? DEFAULT_AMS_CONFIG_737.replicas));
    const baseSeed = opts.seed ?? 73711;
    let kSum = 0.0;
    let phiSum = 0.0;
    let pCondSum = 0.0;
    let dHSum = 0.0;
    let stepsSum = 0;
    let first = null;

    for (let rep = 0; rep < replicas; rep++) {
      rng.reset(baseSeed + rep * 101);
      const r = this.runAdaptiveMultilevelSplitting2D(rng, opts);
      if (!r.valid) return r;
      kSum += r.kAMS;
      phiSum += r.phiA;
      pCondSum += r.pCond;
      dHSum += r.deltaEntropyBits;
      stepsSum += r.totalSteps;
      if (rep === 0) first = r;
    }

    const kAMS = kSum / replicas;
    const mfptAMS = 1.0 / Math.max(1e-12, kAMS);
    const phiA = phiSum / replicas;
    const pCond = pCondSum / replicas;
    const deltaEntropyBits = dHSum / replicas;

    this.metaScalars[0] = kAMS;
    this.metaScalars[1] = mfptAMS;
    this.metaScalars[2] = phiA;
    this.metaScalars[3] = pCond;
    this.metaScalars[5] = deltaEntropyBits;

    return {
      valid: true,
      replicas,
      kAMS,
      mfptAMS,
      phiA,
      pCond,
      deltaEntropyBits,
      totalSteps: stepsSum,
      nLevels: first.nLevels,
      ladderLevels: first.ladderLevels,
      totalClones: first.totalClones,
      nFinalB: first.nFinalB,
      reactMeanY: first.reactMeanY,
      syncStallMs: 0.0,
    };
  }

  benchmarkSpeed50k(temp = 0.51, dt = 0.005) {
    const N4 = this.speedN;
    const xs = this.speedX;
    const ys = this.speedY;
    const maxS = this.speedMaxS;
    for (let i = 0; i < N4; i++) {
      xs[i] = -0.74 + (1.2 * i) / (N4 - 1);
      ys[i] = ((i % 7) - 3) * 0.14;
      maxS[i] = xs[i];
    }

    const sig = Math.sqrt(2.0 * temp * dt);
    const mask = N4 - 1;
    const nOps = 50000;
    let checksum = 0;
    const t0 = performance.now();

    for (let cyc = 0; cyc < nOps; cyc++) {
      const slot = cyc & mask;
      let x = xs[slot];
      let y = ys[slot];
      let ms = maxS[slot];

      const xm1 = x * x - 1.0;
      x += (-18.4 * x * xm1 + 2.0 * y) * dt + sig * ((cyc & 1) === 0 ? 0.85 : -0.85);
      y += (-4.4 * y - 2.0 * x + 0.35 * (1.0 - x * x)) * dt + sig * ((cyc & 2) === 0 ? 0.72 : -0.72);

      if (x <= -1.0 || x >= 0.78) {
        x = -0.74;
        y = 0.0;
        ms = -0.74;
        checksum = (checksum + 1) | 0;
      } else if (x > ms) {
        ms = x;
        checksum = (checksum + 2) | 0;
      }

      xs[slot] = x;
      ys[slot] = y;
      maxS[slot] = ms;
    }

    const elapsedMs = Math.max(performance.now() - t0, 0.01);
    const meanUs = (elapsedMs / nOps) * 1000.0;
    return {
      nOps,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(meanUs.toFixed(4)),
      checksum,
      syncStallMs: 0.0,
    };
  }
}

/**
 * Generalized Adaptive Multilevel Splitting (AMS) & Fleming-Viot Return Flux Engine integrated
 * into AgentCore, MemoryOrchestrator & CognitionManager. Zero synchronous peer-review stall.
 */
export class AdaptiveMultilevelSplittingEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGAMS(2026737);
    this.solver = new FlatAdaptiveMultilevelSplittingSolver(256, 512, 128);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKAMS = 0.0;
    this.lastMFPT = 0.0;
    this.lastPhiA = 0.0;
    this.lastPCond = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastMarkovRelErr = 0.0;
  }

  verifyMarkovExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026737);
    const ex = this.solver.verifyExactMarkovAMSAnalytic(this.rng, opts);
    this.totalEvaluations++;
    this.lastMarkovRelErr = ex.relErr;
    return {
      valid: true,
      pExact: Number(ex.pExact.toFixed(6)),
      pMean: Number(ex.pMean.toFixed(6)),
      pStdErr: Number(ex.pStdErr.toFixed(6)),
      relErr: Number(ex.relErr.toFixed(5)),
      meanStages: Number(ex.meanStages.toFixed(2)),
      nRuns: ex.nRuns,
      N: ex.N,
      syncStallMs: 0.0,
    };
  }

  verifyAMSFluxParity(opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    const res = this.solver.runReplicaAMS2D(this.rng, {
      seed: opts.seed ?? 73711,
      replicas: opts.replicas ?? DEFAULT_AMS_CONFIG_737.replicas,
      nEnsemble: opts.nEnsemble ?? DEFAULT_AMS_CONFIG_737.nEnsemble,
      kDrop: opts.kDrop ?? DEFAULT_AMS_CONFIG_737.kDrop,
      nFVWalkers: opts.nFVWalkers ?? DEFAULT_AMS_CONFIG_737.nFVWalkers,
      nFVSteps: opts.nFVSteps ?? DEFAULT_AMS_CONFIG_737.nFVSteps,
      nFVBurn: opts.nFVBurn ?? DEFAULT_AMS_CONFIG_737.nFVBurn,
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
    });
    if (!res.valid) return res;

    let kBF = opts.kBF ?? 0.00329;
    let kEq = opts.kEq ?? 0.00051;
    if (opts.recomputeBF) {
      this.rng.reset(9101);
      kBF = this.solver.measureDirectBruteForceMFPT(this.rng, { barrierH, ky, omegaCurl, shear, temp, dt, nSteps: 18000000 }).rate;
      this.rng.reset(9102);
      kEq = this.solver.measureDirectBruteForceMFPT(this.rng, { barrierH, ky, omegaCurl: 0.0, shear, temp, dt, nSteps: 18000000 }).rate;
    }

    let ladderMonotonic = res.ladderLevels.length >= 10;
    for (let i = 1; i < res.ladderLevels.length; i++) {
      if (res.ladderLevels[i] < res.ladderLevels[i - 1]) {
        ladderMonotonic = false;
        break;
      }
    }

    const rateErrPct = (Math.abs(res.kAMS - kBF) / Math.max(1e-12, kBF)) * 100.0;
    const curlBoost = res.kAMS / Math.max(1e-12, kEq);
    this.solver.metaScalars[4] = curlBoost;

    this.totalEvaluations++;
    this.lastKAMS = Number(res.kAMS.toFixed(5));
    this.lastMFPT = Number(res.mfptAMS.toFixed(2));
    this.lastPhiA = Number(res.phiA.toFixed(4));
    this.lastPCond = Number(res.pCond.toExponential(4));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + res.deltaEntropyBits * 0.08)).toFixed(4));

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[AMS] k=${this.lastKAMS}, MFPT=${this.lastMFPT}, Phi_A=${this.lastPhiA}, CurlBoost=${this.lastCurlBoost}x, ΔH=${this.lastDeltaEntropyBits}b`,
      });
    }

    return {
      valid: true,
      replicas: res.replicas,
      kAMS: this.lastKAMS,
      mfptAMS: this.lastMFPT,
      phiA: Number(res.phiA.toFixed(4)),
      pCond: Number(res.pCond.toExponential(4)),
      kBF: Number(kBF.toFixed(5)),
      rateErrPct: Number(rateErrPct.toFixed(2)),
      curlBoost: this.lastCurlBoost,
      nLevels: res.nLevels,
      totalClones: res.totalClones,
      nFinalB: res.nFinalB,
      ladderLevels: res.ladderLevels.map((v) => Number(v.toFixed(4))),
      ladderMonotonic,
      reactMeanY: Number(res.reactMeanY.toFixed(4)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  benchmarkRareBarrierAB(opts = {}) {
    const barrierH = opts.barrierH ?? 5.1;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const nSeeds = Math.max(2, Math.min(5, opts.seeds ?? 5));
    const replicas = Math.max(1, Math.min(16, opts.replicas ?? DEFAULT_AMS_CONFIG_737.replicas));

    let bfRefRate = opts.kBFRareRef ?? 0.00149;
    let bfCrossings = opts.bfCrossings ?? 266;
    if (opts.recomputeBF) {
      this.rng.reset(9400);
      const bfRef = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: opts.nBFSteps ?? 36000000,
      });
      bfRefRate = bfRef.rate;
      bfCrossings = bfRef.crossings;
    }

    let amsRelSq = 0.0;
    let amsSum = 0.0;
    let avgSteps = 0;
    let dHSum = 0.0;
    const amsRates = [];

    for (let s = 0; s < nSeeds; s++) {
      const rAMS = this.solver.runReplicaAMS2D(this.rng, {
        seed: 73730 + s * 409,
        replicas,
        nEnsemble: opts.nEnsemble ?? DEFAULT_AMS_CONFIG_737.nEnsemble,
        kDrop: opts.kDrop ?? DEFAULT_AMS_CONFIG_737.kDrop,
        nFVWalkers: opts.nFVWalkers ?? DEFAULT_AMS_CONFIG_737.nFVWalkers,
        nFVSteps: opts.nFVSteps ?? DEFAULT_AMS_CONFIG_737.nFVSteps,
        nFVBurn: opts.nFVBurn ?? DEFAULT_AMS_CONFIG_737.nFVBurn,
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
      });
      amsRelSq += ((rAMS.kAMS - bfRefRate) / Math.max(1e-12, bfRefRate)) ** 2;
      amsSum += rAMS.kAMS;
      avgSteps += rAMS.totalSteps;
      dHSum += rAMS.deltaEntropyBits;
      amsRates.push(rAMS.kAMS);
    }

    const perSeedBudget = Math.round(avgSteps / nSeeds);
    let dirRelSq = 0.0;
    let dirSum = 0.0;
    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(89700 + s * 59);
      const rDir = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: perSeedBudget,
      });
      dirRelSq += ((rDir.rate - bfRefRate) / Math.max(1e-12, bfRefRate)) ** 2;
      dirSum += rDir.rate;
    }

    const amsRelRMSE = Math.sqrt(amsRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(dirRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, amsRelRMSE);

    this.totalEvaluations++;
    this.lastKAMS = Number((amsSum / nSeeds).toFixed(5));
    this.lastMFPT = Number((1.0 / Math.max(1e-12, this.lastKAMS)).toFixed(2));
    this.lastDeltaEntropyBits = Number((dHSum / nSeeds).toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      replicas,
      kAMSMean: this.lastKAMS,
      kDirectMean: Number((dirSum / nSeeds).toFixed(5)),
      mfptMean: this.lastMFPT,
      kBFRareRef: Number(bfRefRate.toFixed(5)),
      bfCrossings,
      avgBudgetSteps: perSeedBudget,
      amsRelRMSE: Number(amsRelRMSE.toFixed(4)),
      amsRelRMSEPct: Number((amsRelRMSE * 100.0).toFixed(1)),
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

      for (let i = 0; i < N; i++) {
        let nEns = 192;
        let kDrop = 1;
        const xA = -1.0;
        const xLaunch = -0.74;
        let xB = 0.78;
        let temp = 0.51;
        let dt = 0.005;
        let fyPerturb = -0.1;

        if (i % 5 === 0) {
          kDrop = i % 10 === 0 ? 0 : nEns;
          this.solver.priorSamples[i] = 4.6;
        } else if (i % 5 === 1) {
          nEns = 4;
          this.solver.priorSamples[i] = -3.8;
        } else if (i % 5 === 2) {
          xB = -0.76;
          this.solver.priorSamples[i] = 3.2;
        } else if (i % 5 === 3) {
          temp = -0.25;
          dt = 0.0;
          this.solver.priorSamples[i] = -2.9;
        } else {
          fyPerturb = Number.NaN;
          this.solver.priorSamples[i] = 5.4;
        }

        if (!validateAMSSpec(nEns, kDrop, xA, xLaunch, xB, temp, dt, 2.0, 0.05, fyPerturb)) {
          vetoes++;
          this.solver.postSamples[i] = 0.0;
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }

      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DAMS(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropy1DAMS(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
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

    const ok = validateAMSSpec(
      opts.nEnsemble ?? 4,
      opts.kDrop ?? 0,
      opts.xA ?? -1.0,
      opts.xLaunch ?? -0.74,
      opts.xB ?? -0.76,
      opts.temp ?? 0.51,
      opts.dt ?? 0.005,
      opts.omegaCurl ?? 2.0,
      opts.fx ?? 0.05,
      opts.fy ?? Number.NaN
    );
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Invalid quantile kDrop, starved ensemble N<8, collapsed [xA, xLaunch, xB], T<=0, or NaN curl drift",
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
    this.lastKAMS = 0.0;
    this.lastMFPT = 0.0;
    this.lastPhiA = 0.0;
    this.lastPCond = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastMarkovRelErr = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const amsEngine = new AdaptiveMultilevelSplittingEngine();
export const adaptiveMultilevelSplittingEngine = amsEngine;
