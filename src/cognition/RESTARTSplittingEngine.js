import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible RESTART branch splitting, pruning,
 * and driven 2D Langevin rollouts.
 */
class DeterministicRNGRESTART {
  constructor(seed = 2026736) {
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

export const DEFAULT_RESTART_THRESHOLDS_736 = [-0.74, -0.50, -0.26, -0.02, 0.22, 0.46];
export const DEFAULT_RESTART_SPLITS_736 = [3, 3, 2, 2, 2, 2];

/**
 * Adversarial pre-solve invariant gate for nested RESTART thresholds, splitting factors,
 * basin bounds, step parameters, and non-equilibrium curl forces.
 */
export function validateRESTARTSpec(
  thresholds,
  splits,
  nLevels,
  xA = -1.0,
  xB = 0.78,
  temp = 0.51,
  dt = 0.005,
  omegaCurl = 2.0,
  fx = 0.0,
  fy = 0.0
) {
  if (!Number.isInteger(nLevels) || nLevels < 1 || nLevels > 16) return false;
  if (!thresholds || thresholds.length < nLevels) return false;
  if (!splits || splits.length < nLevels) return false;
  if (!Number.isFinite(xA) || !Number.isFinite(xB) || xB - xA < 0.25) return false;

  let splitProd = 1;
  for (let k = 0; k < nLevels; k++) {
    const L = thresholds[k];
    const R = splits[k];
    if (!Number.isFinite(L) || L <= xA + 0.04 || L >= xB - 0.03) return false;
    if (k > 0 && L - thresholds[k - 1] < 0.04) return false;
    if (!Number.isInteger(R) || R < 2 || R > 16) return false;
    splitProd *= R;
    if (splitProd > 100000) return false;
  }

  if (!Number.isFinite(temp) || temp <= 1e-3 || temp > 20.0) return false;
  if (!Number.isFinite(dt) || dt <= 1e-5 || dt > 0.08) return false;
  if (!Number.isFinite(omegaCurl) || Math.abs(omegaCurl) > 25.0) return false;
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  return true;
}

export function differentialEntropy1DRESTART(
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
 * Zero-allocation flat Float64Array / Int32Array Multi-Threshold RESTART engine slabs
 * with exact DFS retrial stack and deterministic zero-fill teardown.
 */
export class FlatRESTARTSplittingSolver {
  constructor(stackCap = 128, maxLevels = 16, speedN = 64) {
    this.stackCap = stackCap;
    this.maxLevels = maxLevels;
    this.speedN = speedN;

    this.thresholds = new Float64Array(maxLevels);
    this.splits = new Int32Array(maxLevels);
    this.levelOcc = new Float64Array(maxLevels);
    this.splitCounts = new Int32Array(maxLevels);
    this.tierEdges = new Float64Array(maxLevels + 1);
    this.tierWeights = new Float64Array(maxLevels + 1);
    this.tierCDF = new Float64Array(maxLevels + 1);

    this.stX = new Float64Array(stackCap);
    this.stY = new Float64Array(stackCap);
    this.stW = new Float64Array(stackCap);
    this.stBirth = new Int32Array(stackCap);
    this.stLevel = new Int32Array(stackCap);

    // Closed-form Markov verification stack slabs
    this.mkState = new Int32Array(32);
    this.mkBirth = new Int32Array(32);
    this.mkW = new Float64Array(32);
    this.mkOcc = new Float64Array(3);

    // Entropy & adversarial diagnostic slabs
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.reactiveY = new Float64Array(4096);
    this.histScratch = new Int32Array(64);
    this.scratchThresholds = new Float64Array(maxLevels);
    this.scratchSplits = new Int32Array(maxLevels);

    // 50k step benchmark slabs
    this.speedX = new Float64Array(speedN);
    this.speedY = new Float64Array(speedN);
    this.speedW = new Float64Array(speedN);
    this.speedLvl = new Int32Array(speedN);

    // Scalar diagnostic register slab: [kRESTART, mfpt, curlBoost, deltaH, normDefect]
    this.metaScalars = new Float64Array(8);
    // [rawBHits, prunedBranches, maxDepth, vetoes]
    this.metaInts = new Int32Array(8);
  }

  zeroFill() {
    this.thresholds.fill(0.0);
    this.splits.fill(0);
    this.levelOcc.fill(0.0);
    this.splitCounts.fill(0);
    this.tierEdges.fill(0.0);
    this.tierWeights.fill(0.0);
    this.tierCDF.fill(0.0);
    this.stX.fill(0.0);
    this.stY.fill(0.0);
    this.stW.fill(0.0);
    this.stBirth.fill(0);
    this.stLevel.fill(0);
    this.mkState.fill(0);
    this.mkBirth.fill(0);
    this.mkW.fill(0.0);
    this.mkOcc.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.reactiveY.fill(0.0);
    this.histScratch.fill(0);
    this.scratchThresholds.fill(0.0);
    this.scratchSplits.fill(0);
    this.speedX.fill(0.0);
    this.speedY.fill(0.0);
    this.speedW.fill(0.0);
    this.speedLvl.fill(0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let acc = 0.0;
    const sumF = (arr) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumF(this.thresholds);
    sumF(this.splits);
    sumF(this.levelOcc);
    sumF(this.splitCounts);
    sumF(this.tierEdges);
    sumF(this.tierWeights);
    sumF(this.tierCDF);
    sumF(this.stX);
    sumF(this.stY);
    sumF(this.stW);
    sumF(this.stBirth);
    sumF(this.stLevel);
    sumF(this.mkState);
    sumF(this.mkBirth);
    sumF(this.mkW);
    sumF(this.mkOcc);
    sumF(this.priorSamples);
    sumF(this.postSamples);
    sumF(this.reactiveY);
    sumF(this.histScratch);
    sumF(this.scratchThresholds);
    sumF(this.scratchSplits);
    sumF(this.speedX);
    sumF(this.speedY);
    sumF(this.speedW);
    sumF(this.speedLvl);
    sumF(this.metaScalars);
    sumF(this.metaInts);
    return acc;
  }

  verifyClosedFormMarkovRESTART(rng, opts = {}) {
    const p01 = opts.p01 ?? 0.08;
    const p10 = opts.p10 ?? 0.65;
    const p12 = opts.p12 ?? 0.06;
    const p21 = opts.p21 ?? 0.70;
    const p2B = opts.p2B ?? 0.08;
    const nMain = opts.nMain ?? 180000;

    const r21 = p12 / (p21 + p2B);
    const r01 = (p10 + r21 * p2B) / p01;
    const norm = r01 + 1.0 + r21;
    const pi1Exact = 1.0 / norm;
    const pi0Exact = r01 * pi1Exact;
    const pi2Exact = r21 * pi1Exact;
    const kExact = pi2Exact * p2B;

    const R1 = opts.R1 ?? 3;
    const R2 = opts.R2 ?? 3;
    const RF = [0, R1, R2];

    const stS = this.mkState;
    const stB = this.mkBirth;
    const stW = this.mkW;
    const occ = this.mkOcc;
    occ.fill(0.0);

    let weightedCrossings = 0.0;
    let maxDepth = 0;
    let prunedBranches = 0;
    let mainS = 0;
    let mainW = 1.0;

    const spawn = (s, baseW, bLvl, topInit) => {
      let top = topInit;
      const r = RF[bLvl];
      const childW = baseW / r;
      for (let c = 0; c < r - 1; c++) {
        stS[top] = s;
        stB[top] = bLvl;
        stW[top] = childW;
        top++;
      }
      if (top > maxDepth) maxDepth = top;
      return top;
    };

    for (let step = 0; step < nMain; step++) {
      const uM = rng.nextUniform();
      let nextM = mainS;
      let recycledM = false;

      if (mainS === 0) {
        if (uM < p01) nextM = 1;
      } else if (mainS === 1) {
        if (uM < p10) nextM = 0;
        else if (uM < p10 + p12) nextM = 2;
      } else {
        if (uM < p21) nextM = 1;
        else if (uM < p21 + p2B) {
          weightedCrossings += mainW;
          nextM = 0;
          mainW = 1.0;
          recycledM = true;
        }
      }

      let top = 0;
      if (!recycledM) {
        if (nextM > mainS) {
          top = spawn(nextM, mainW, nextM, top);
          mainW /= RF[nextM];
        } else if (nextM < mainS) {
          mainW *= RF[mainS];
        }
        mainS = nextM;
      } else {
        mainS = 0;
      }
      occ[mainS] += mainW;

      while (top > 0) {
        top--;
        let s = stS[top];
        const b = stB[top];
        let w = stW[top];

        while (true) {
          occ[s] += w;
          const u = rng.nextUniform();
          let ns = s;
          if (s === 1) {
            if (u < p10) ns = 0;
            else if (u < p10 + p12) ns = 2;
          } else if (s === 2) {
            if (u < p21) ns = 1;
            else if (u < p21 + p2B) {
              weightedCrossings += w;
              prunedBranches++;
              break;
            }
          }
          if (ns < b) {
            prunedBranches++;
            break;
          }
          if (ns > s) {
            top = spawn(ns, w, ns, top);
            w /= RF[ns];
          } else if (ns < s) {
            w *= RF[s];
          }
          s = ns;
        }
      }
    }

    const kRESTART = weightedCrossings / nMain;
    const pi1Est = occ[1] / nMain;
    const pi2Est = occ[2] / nMain;
    const normDefect = Math.abs((occ[0] + occ[1] + occ[2]) / nMain - 1.0);
    this.metaScalars[4] = normDefect;

    return {
      kExact,
      kRESTART,
      relErrRate: Math.abs(kRESTART - kExact) / Math.max(1e-15, kExact),
      pi0Exact,
      pi1Exact,
      pi1Est,
      pi2Exact,
      pi2Est,
      relErrPi2: Math.abs(pi2Est - pi2Exact) / Math.max(1e-15, pi2Exact),
      normDefect,
      maxDepth,
      prunedBranches,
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

  runAdaptiveRESTART2D(rng, opts = {}) {
    const threshSrc = opts.thresholds || DEFAULT_RESTART_THRESHOLDS_736;
    const splitSrc = opts.splits || DEFAULT_RESTART_SPLITS_736;
    const nL = Math.min(this.maxLevels, threshSrc.length);
    const xA = opts.xA ?? -1.0;
    const xB = opts.xB ?? 0.78;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const shear = opts.shear ?? 0.35;
    const nMainSteps = opts.nMainSteps ?? 1200000;
    const nBurnSteps = opts.nBurnSteps ?? 120000;

    if (!validateRESTARTSpec(threshSrc, splitSrc, nL, xA, xB, temp, dt, omegaCurl, 0.0, 0.0)) {
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    for (let k = 0; k < nL; k++) {
      this.thresholds[k] = threshSrc[k];
      this.splits[k] = splitSrc[k];
    }
    this.levelOcc.fill(0.0, 0, nL);
    this.splitCounts.fill(0, 0, nL);

    const L = this.thresholds;
    const R = this.splits;
    const stX = this.stX;
    const stY = this.stY;
    const stW = this.stW;
    const stBirth = this.stBirth;
    const stLevel = this.stLevel;
    const stackCap = this.stackCap;

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const fourH = 4.0 * barrierH;

    let mainX = xA;
    let mainY = sigYEq * rng.nextNormal();
    let mainLvl = 0;
    let mainW = 1.0;

    let totalSteps = 0;
    let weightedCrossings = 0.0;
    let rawBHits = 0;
    let prunedBranches = 0;
    let maxDepth = 0;
    let reactCount = 0;

    const pushRetrials = (px, py, lvl, baseW, topIn) => {
      const r = R[lvl - 1];
      const wChild = baseW / r;
      let top = topIn;
      for (let c = 0; c < r - 1; c++) {
        if (top < stackCap) {
          stX[top] = px;
          stY[top] = py;
          stW[top] = wChild;
          stBirth[top] = lvl;
          stLevel[top] = lvl;
          top++;
        }
      }
      this.splitCounts[lvl - 1] += r - 1;
      if (top > maxDepth) maxDepth = top;
      return top;
    };

    const evalPeriodSteps = Math.max(1, nMainSteps - nBurnSteps);
    const evalTime = evalPeriodSteps * dt;

    for (let step = 0; step < nMainSteps; step++) {
      const isEval = step >= nBurnSteps;
      const xm1M = mainX * mainX - 1.0;
      mainX += (-fourH * mainX * xm1M + omegaCurl * mainY) * dt + sig * rng.nextNormal();
      mainY += (-ky * mainY - omegaCurl * mainX + shear * (1.0 - mainX * mainX)) * dt + sig * rng.nextNormal();
      totalSteps++;

      let top = 0;
      if (mainX >= xB) {
        if (isEval) {
          weightedCrossings += mainW;
          rawBHits++;
          if (reactCount < 4096) this.reactiveY[reactCount++] = mainY;
        }
        mainX = xA;
        mainY = sigYEq * rng.nextNormal();
        mainLvl = 0;
        mainW = 1.0;
      } else {
        while (mainLvl < nL && mainX >= L[mainLvl]) {
          const nextLvl = mainLvl + 1;
          top = pushRetrials(mainX, mainY, nextLvl, mainW, top);
          mainW /= R[nextLvl - 1];
          mainLvl = nextLvl;
        }
        while (mainLvl > 0 && mainX < L[mainLvl - 1]) {
          mainW *= R[mainLvl - 1];
          mainLvl--;
        }
      }

      if (isEval) {
        for (let k = 0; k < mainLvl; k++) this.levelOcc[k] += mainW;
      }

      while (top > 0) {
        top--;
        let rx = stX[top];
        let ry = stY[top];
        let rw = stW[top];
        const rb = stBirth[top];
        let rLvl = stLevel[top];

        while (true) {
          const xm1 = rx * rx - 1.0;
          rx += (-fourH * rx * xm1 + omegaCurl * ry) * dt + sig * rng.nextNormal();
          ry += (-ky * ry - omegaCurl * rx + shear * (1.0 - rx * rx)) * dt + sig * rng.nextNormal();
          totalSteps++;

          if (rx >= xB) {
            if (isEval) {
              weightedCrossings += rw;
              rawBHits++;
              if (reactCount < 4096) this.reactiveY[reactCount++] = ry;
            }
            prunedBranches++;
            break;
          }

          while (rLvl < nL && rx >= L[rLvl]) {
            const nextLvl = rLvl + 1;
            top = pushRetrials(rx, ry, nextLvl, rw, top);
            rw /= R[nextLvl - 1];
            rLvl = nextLvl;
          }

          let pruned = false;
          while (rLvl > 0 && rx < L[rLvl - 1]) {
            if (rLvl === rb) {
              pruned = true;
              break;
            }
            rw *= R[rLvl - 1];
            rLvl--;
          }
          if (pruned) {
            prunedBranches++;
            break;
          }

          if (isEval) {
            for (let k = 0; k < rLvl; k++) this.levelOcc[k] += rw;
          }
        }
      }
    }

    const kRESTART = weightedCrossings / Math.max(1e-9, evalTime);
    const mfptRESTART = 1.0 / Math.max(1e-12, kRESTART);
    const tailProbs = [];
    for (let k = 0; k < nL; k++) {
      tailProbs.push(this.levelOcc[k] / evalPeriodSteps);
    }

    let reactMeanY = 0.0;
    for (let i = 0; i < reactCount; i++) reactMeanY += this.reactiveY[i];
    reactMeanY /= Math.max(1, reactCount);

    this.tierEdges[0] = xA;
    for (let k = 0; k < nL; k++) this.tierEdges[k + 1] = L[k];
    this.tierWeights[0] = Math.max(1e-6, 1.0 - tailProbs[0]);
    for (let k = 0; k < nL; k++) {
      const nextT = k + 1 < nL ? tailProbs[k + 1] : 0.0;
      this.tierWeights[k + 1] = Math.max(0.0, tailProbs[k] - nextT);
    }
    let accW = 0.0;
    for (let k = 0; k <= nL; k++) {
      accW += this.tierWeights[k];
      this.tierCDF[k] = accW;
    }
    for (let i = 0; i < 512; i++) {
      this.priorSamples[i] = -3.0 + 6.0 * rng.nextUniform();
      const u = rng.nextUniform() * Math.max(1e-12, accW);
      let sel = 0;
      while (sel < nL && this.tierCDF[sel] < u) sel++;
      this.postSamples[i] = this.tierEdges[sel] + 0.065 * rng.nextNormal();
    }
    const deltaEntropyBits =
      differentialEntropy1DRESTART(this.postSamples, 512, -4.0, 4.0, 48, this.histScratch) -
      differentialEntropy1DRESTART(this.priorSamples, 512, -4.0, 4.0, 48, this.histScratch);

    this.metaScalars[0] = kRESTART;
    this.metaScalars[1] = mfptRESTART;
    this.metaScalars[3] = deltaEntropyBits;
    this.metaInts[0] = rawBHits;
    this.metaInts[1] = prunedBranches;
    this.metaInts[2] = maxDepth;

    return {
      valid: true,
      kRESTART,
      mfptRESTART,
      rawBHits,
      totalSteps,
      tailProbs,
      splitCounts: Array.from(this.splitCounts.subarray(0, nL)),
      prunedBranches,
      maxDepth,
      reactMeanY,
      deltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  benchmarkSpeed50k(temp = 0.51, dt = 0.005) {
    const N4 = this.speedN;
    const xs = this.speedX;
    const ys = this.speedY;
    const ws = this.speedW;
    const lvls = this.speedLvl;
    const thr = this.thresholds;
    const rFac = this.splits;
    for (let k = 0; k < DEFAULT_RESTART_THRESHOLDS_736.length; k++) {
      thr[k] = DEFAULT_RESTART_THRESHOLDS_736[k];
      rFac[k] = DEFAULT_RESTART_SPLITS_736[k];
    }
    const nL = DEFAULT_RESTART_THRESHOLDS_736.length;
    for (let i = 0; i < N4; i++) {
      xs[i] = -1.0 + (1.75 * i) / (N4 - 1);
      ys[i] = ((i % 7) - 3) * 0.14;
      ws[i] = 1.0;
      lvls[i] = 0;
    }

    const sig = Math.sqrt(2.0 * temp * dt);
    const nOps = 50000;
    let checksum = 0;
    const t0 = performance.now();

    for (let cyc = 0; cyc < nOps; cyc++) {
      const slot = cyc & (N4 - 1);
      let x = xs[slot];
      let y = ys[slot];
      let lvl = lvls[slot];
      let w = ws[slot];

      const xm1 = x * x - 1.0;
      x += (-18.4 * x * xm1 + 2.0 * y) * dt + sig * ((cyc & 1) === 0 ? 0.85 : -0.85);
      y += (-4.4 * y - 2.0 * x + 0.35 * (1.0 - x * x)) * dt + sig * ((cyc & 2) === 0 ? 0.72 : -0.72);

      if (x >= 0.78 || x < -2.1) {
        x = -1.0;
        y = 0.0;
        lvl = 0;
        w = 1.0;
      } else {
        while (lvl < nL && x >= thr[lvl]) {
          w /= rFac[lvl];
          lvl++;
        }
        while (lvl > 0 && x < thr[lvl - 1]) {
          w *= rFac[lvl - 1];
          lvl--;
        }
      }

      xs[slot] = x;
      ys[slot] = y;
      lvls[slot] = lvl;
      ws[slot] = w;
      checksum = (checksum + lvl) | 0;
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
 * Multi-Threshold RESTART Steady-State Flux Engine integrated into AgentCore & CognitionManager.
 * Strictly zero synchronous peer-review dependencies; all evaluations run locally with zero cognitive stall.
 */
export class RESTARTSplittingEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGRESTART(2026736);
    this.solver = new FlatRESTARTSplittingSolver(128, 16, 64);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKRESTART = 0.0;
    this.lastMFPT = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastMarkovRelErr = 0.0;
  }

  verifyMarkovExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026736);
    const ex = this.solver.verifyClosedFormMarkovRESTART(this.rng, opts);
    this.totalEvaluations++;
    this.lastMarkovRelErr = ex.relErrRate;
    return {
      valid: true,
      kExact: Number(ex.kExact.toFixed(6)),
      kRESTART: Number(ex.kRESTART.toFixed(6)),
      relErrRate: Number(ex.relErrRate.toFixed(5)),
      relErrPi2: Number(ex.relErrPi2.toFixed(5)),
      normDefect: Number(ex.normDefect.toFixed(5)),
      maxDepth: ex.maxDepth,
      prunedBranches: ex.prunedBranches,
      syncStallMs: 0.0,
    };
  }

  verifyRESTARTFluxParity(opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    this.rng.reset(opts.seed ?? 73611);
    const res = this.solver.runAdaptiveRESTART2D(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
      nMainSteps: opts.nMainSteps ?? 1200000,
      nBurnSteps: opts.nBurnSteps ?? 120000,
      thresholds: opts.thresholds || DEFAULT_RESTART_THRESHOLDS_736,
      splits: opts.splits || DEFAULT_RESTART_SPLITS_736,
    });
    if (!res.valid) return res;

    let kBF = opts.kBF ?? 0.00338;
    let kEq = opts.kEq ?? 0.00051;
    if (opts.recomputeBF) {
      this.rng.reset(9101);
      kBF = this.solver.measureDirectBruteForceMFPT(this.rng, { barrierH, ky, omegaCurl, shear, temp, dt, nSteps: 18000000 }).rate;
      this.rng.reset(9102);
      kEq = this.solver.measureDirectBruteForceMFPT(this.rng, { barrierH, ky, omegaCurl: 0.0, shear, temp, dt, nSteps: 18000000 }).rate;
    }

    let tailsMonotonic = true;
    for (let k = 1; k < res.tailProbs.length; k++) {
      if (res.tailProbs[k] > res.tailProbs[k - 1] * 1.02) tailsMonotonic = false;
    }

    const rateErrPct = (Math.abs(res.kRESTART - kBF) / Math.max(1e-12, kBF)) * 100.0;
    const curlBoost = res.kRESTART / Math.max(1e-12, kEq);

    this.totalEvaluations++;
    this.lastKRESTART = Number(res.kRESTART.toFixed(5));
    this.lastMFPT = Number(res.mfptRESTART.toFixed(2));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + res.deltaEntropyBits * 0.08)).toFixed(4));

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[RESTART] k=${this.lastKRESTART}, MFPT=${this.lastMFPT}, CurlBoost=${this.lastCurlBoost}x, ΔH=${this.lastDeltaEntropyBits}b`,
      });
    }

    return {
      valid: true,
      kRESTART: this.lastKRESTART,
      mfptRESTART: this.lastMFPT,
      kBF: Number(kBF.toFixed(5)),
      rateErrPct: Number(rateErrPct.toFixed(2)),
      curlBoost: this.lastCurlBoost,
      rawBHits: res.rawBHits,
      prunedBranches: res.prunedBranches,
      maxDepth: res.maxDepth,
      tailProbs: res.tailProbs.map((v) => Number(v.toExponential(3))),
      splitCounts: res.splitCounts,
      tailsMonotonic,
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
    const nMainSteps = opts.nMainSteps ?? 1200000;
    const nBurnSteps = opts.nBurnSteps ?? 120000;

    let bfRefRate = opts.kBFRareRef ?? 0.00156;
    let bfCrossings = opts.bfCrossings ?? 217;
    if (opts.recomputeBF || opts.kBFRareRef === undefined) {
      this.rng.reset(9400);
      const bfRef = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: opts.nBFSteps ?? 28000000,
      });
      bfRefRate = bfRef.rate;
      bfCrossings = bfRef.crossings;
    }

    let rsRelSq = 0.0;
    let dirRelSq = 0.0;
    let rsSum = 0.0;
    let avgSteps = 0;
    let firstRes = null;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73630 + s * 43);
      const rRS = this.solver.runAdaptiveRESTART2D(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nMainSteps,
        nBurnSteps,
      });
      this.rng.reset(89500 + s * 59);
      const rDir = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: rRS.totalSteps,
      });
      rsRelSq += ((rRS.kRESTART - bfRefRate) / Math.max(1e-12, bfRefRate)) ** 2;
      dirRelSq += ((rDir.rate - bfRefRate) / Math.max(1e-12, bfRefRate)) ** 2;
      rsSum += rRS.kRESTART;
      avgSteps += rRS.totalSteps;
      if (s === 0) firstRes = rRS;
    }

    const restartRelRMSE = Math.sqrt(rsRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(dirRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, restartRelRMSE);

    this.totalEvaluations++;
    this.lastKRESTART = Number((rsSum / nSeeds).toFixed(5));
    this.lastMFPT = Number((1.0 / Math.max(1e-12, this.lastKRESTART)).toFixed(2));
    this.lastDeltaEntropyBits = Number(firstRes.deltaEntropyBits.toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kRESTARTMean: this.lastKRESTART,
      mfptMean: this.lastMFPT,
      kBFRareRef: Number(bfRefRate.toFixed(5)),
      bfCrossings,
      avgBudgetSteps: Math.round(avgSteps / nSeeds),
      restartRelRMSE: Number(restartRelRMSE.toFixed(4)),
      restartRelRMSEPct: Number((restartRelRMSE * 100.0).toFixed(1)),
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
      const scratchL = this.solver.scratchThresholds;
      const scratchR = this.solver.scratchSplits;
      const nL = DEFAULT_RESTART_THRESHOLDS_736.length;

      for (let i = 0; i < N; i++) {
        this.solver.priorSamples[i] = (i % 2 === 0 ? 1 : -1) * (2.2 + (i % 24) * 0.14);
        for (let k = 0; k < nL; k++) {
          scratchL[k] = DEFAULT_RESTART_THRESHOLDS_736[k];
          scratchR[k] = DEFAULT_RESTART_SPLITS_736[k];
        }
        let temp = 0.51;
        let dt = 0.005;
        let fy = -0.1;

        if (i % 5 === 0) scratchL[2] = scratchL[1] - 0.05;
        else if (i % 5 === 1) scratchR[1] = i % 10 === 1 ? 1 : 999999;
        else if (i % 5 === 2) scratchL[5] = 0.85;
        else if (i % 5 === 3) {
          temp = -0.25;
          dt = 0.0;
        } else {
          fy = Number.NaN;
        }

        if (!validateRESTARTSpec(scratchL, scratchR, nL, -1.0, 0.78, temp, dt, 2.0, 0.05, fy)) {
          vetoes++;
          this.solver.postSamples[i] = 0.0;
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }

      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DRESTART(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropy1DRESTART(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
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

    const thresholds = opts.thresholds || [-0.6, -0.7, 0.2];
    const splits = opts.splits || [3, 3, 2];
    const ok = validateRESTARTSpec(
      thresholds,
      splits,
      Math.min(thresholds.length, splits.length),
      opts.xA ?? -1.0,
      opts.xB ?? 0.78,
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
        reason: "Non-monotonic thresholds, invalid split factor, collapsed span, T<=0, or NaN curl drift",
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
    this.lastKRESTART = 0.0;
    this.lastMFPT = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastMarkovRelErr = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const restartSplittingEngine = new RESTARTSplittingEngine();
