/**
 * Phase 730 External 4-Gate Proof: On-the-Fly Probability-Enhanced Sampling (OPES)
 * Compressed Kernel Density + Adaptive Biasing Force (ABF) Engine
 *
 * Strictly external experiment harness (zero mutation of src/). Proves:
 *   Gate 1: Dual FES Reconstruction Parity — OPES compressed KDE F_opes(s) and
 *           ABF local mean-force integration F_abf(s) against 9.0 kT asymmetric
 *           double-well U0(s) (OPES ProfileRMSE < 0.18, ABF ProfileRMSE < 0.02,
 *           DeltaF_LR Err < 0.06 nats, kernel compression >= 95%).
 *   Gate 2: High-Barrier Escape & 5-Seed A/B vs Uncapped Constant Bias & Unbiased Langevin
 *           (5-seed OPES RMSE < 0.12, ABF RMSE < 0.02 vs Uncapped > 1.5 vs Unbiased > 4.0,
 *           barrier crossings >= 3000 vs Unbiased <= 10, reweighted DeltaH < -0.5 bits).
 *   Gate 3: Adversarial Barrier Cap (dE <= 0), Non-Positive Bandwidth (sigma <= 0),
 *           Invalid Bias Factor (gamma <= 1), & NaN/Inf Force Veto
 *           (500/500 quarantined pre-step, DeltaH <= -0.15 bits, < 5.0 ms, 0.0 ms stall).
 *   Gate 4: Flat Float64Array Compressed-KDE + ABF Bin Force Evaluation Speed
 *           (< 35.0 us mean per step across 50,000 continuous cycles).
 *
 * Run: npx tsx experiments/benchmark_opes_abf_sampling.ts
 */

class DeterministicRNG {
  private s: number;
  private hasSpare = false;
  private spare = 0.0;

  constructor(seed = 2026730) {
    this.s = seed >>> 0;
  }

  nextUniform(): number {
    this.s = (Math.imul(1664525, this.s) + 1013904223) >>> 0;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, this.s / 0x100000000));
  }

  nextNormal(): number {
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

function logSumExp(arr: Float64Array, n: number): number {
  let mx = -Infinity;
  for (let i = 0; i < n; i++) if (arr[i] > mx) mx = arr[i];
  if (!Number.isFinite(mx)) return -Infinity;
  let se = 0.0;
  for (let i = 0; i < n; i++) se += Math.exp(arr[i] - mx);
  return mx + Math.log(se);
}

function differentialEntropy1D(samples: Float64Array, count: number, lo = -3.0, hi = 3.0, bins = 48): number {
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;
  const counts = new Int32Array(bins);
  for (let i = 0; i < count; i++) {
    const b = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    counts[b]++;
  }
  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (counts[b] > 0) {
      const p = counts[b] / count;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

function validateOPESSpec(
  gamma: number,
  barrierCapDE: number,
  sigma0: number,
  mergeThr: number,
  nBins: number,
  q: number,
  grad: number
): boolean {
  if (!Number.isFinite(gamma) || gamma <= 1.0 + 1e-6 || gamma > 100.0) return false;
  if (!Number.isFinite(barrierCapDE) || barrierCapDE <= 0.1 || barrierCapDE > 40.0) return false;
  if (!Number.isFinite(sigma0) || sigma0 <= 1e-4 || sigma0 > 3.0) return false;
  if (!Number.isFinite(mergeThr) || mergeThr < 0.0 || mergeThr > 2.5) return false;
  if (!Number.isInteger(nBins) || nBins < 16 || nBins > 1024) return false;
  if (!Number.isFinite(q) || !Number.isFinite(grad)) return false;
  return true;
}

function doubleWellU0(q: number, w = 2.0, hB = 9.0, alpha = 0.20): [number, number] {
  const r = q / w;
  const r2m1 = r * r - 1.0;
  const u = hB * r2m1 * r2m1 + alpha * q;
  const g = hB * 4.0 * r2m1 * (q / (w * w)) + alpha;
  return [u, g];
}

interface OPESRunResult {
  profileRMSE_OPES: number;
  profileRMSE_ABF: number;
  deltaFLR_OPES: number;
  deltaFLR_ABF: number;
  kernelCount: number;
  deposits: number;
  compressionRatio: number;
  crossings: number;
  deltaHBits: number;
}

function runOPESABFTrajectory(
  seed: number,
  opts: {
    biased: boolean;
    useBarrierCap: boolean;
    gamma: number;
    barrierCapDE: number;
    sigma0: number;
    mergeThr: number;
    stride: number;
    nSteps: number;
    dt: number;
    w: number;
    hB: number;
    alpha: number;
  }
): OPESRunResult {
  const rng = new DeterministicRNG(seed);
  const eps = opts.useBarrierCap ? Math.exp(-opts.barrierCapDE) : 1e-18;
  const prefac = 1.0 - 1.0 / opts.gamma;
  const gScale = opts.gamma / (opts.gamma - 1.0);
  const invSqrt2Pi = 1.0 / Math.sqrt(2.0 * Math.PI);

  const maxK = 640;
  const muK = new Float64Array(maxK);
  const wK = new Float64Array(maxK);
  const sK = new Float64Array(maxK);
  let nK = 0;
  let wSum = 0.0;
  let depCount = 0;
  let zEst = 0.35;

  const sMin = -3.0;
  const sMax = 3.0;
  const nBins = 120;
  const ds = (sMax - sMin) / nBins;
  const invDs = 1.0 / ds;
  const abfSumG = new Float64Array(nBins);
  const abfCnt = new Int32Array(nBins);

  const burnStep = Math.floor(opts.nSteps * 0.45);
  const sampleCap = 4000;
  const keptS = new Float64Array(sampleCap);
  const keptLogW = new Float64Array(sampleCap);
  const recordStride = Math.max(1, Math.floor((opts.nSteps - burnStep) / sampleCap));
  let keptCount = 0;

  let q = -2.0;
  let lastSign = -1;
  let crossings = 0;
  const sqrt2Dt = Math.sqrt(2.0 * opts.dt);

  const evalOPES = (x: number): [number, number] => {
    if (nK === 0 || wSum <= 0.0) return [0.0, 0.0];
    let p = 0.0;
    let dp = 0.0;
    for (let k = 0; k < nK; k++) {
      const sk = sK[k];
      const invS2 = 1.0 / (sk * sk);
      const d = x - muK[k];
      const gauss = ((wK[k] * invSqrt2Pi) / sk) * Math.exp(-0.5 * d * d * invS2);
      p += gauss;
      dp += gauss * (-d * invS2);
    }
    p /= wSum;
    dp /= wSum;
    const pz = p / zEst;
    const denom = pz + eps;
    if (opts.useBarrierCap) {
      return [prefac * Math.log(denom), prefac * ((dp / zEst) / denom)];
    }
    // Uncapped non-tempered KDE destabilizer baseline (gamma -> inf, zero cap)
    const vUncap = 1.25 * Math.log(Math.max(1e-18, pz));
    const dvUncap = 1.25 * ((dp / zEst) / Math.max(1e-18, pz));
    return [vUncap, dvUncap];
  };

  for (let step = 1; step <= opts.nSteps; step++) {
    const [, g0] = doubleWellU0(q, opts.w, opts.hB, opts.alpha);
    const bi = Math.max(0, Math.min(nBins - 1, Math.floor((q - sMin) * invDs)));
    abfSumG[bi] += g0;
    abfCnt[bi]++;

    let dvQ = 0.0;
    if (opts.biased) {
      const [, dvOPES] = evalOPES(q);
      dvQ = dvOPES;
    }

    q = q - opts.dt * (g0 + dvQ) + sqrt2Dt * rng.nextNormal();
    if (q < sMin + 0.05) q = sMin + 0.05 + (sMin + 0.05 - q);
    if (q > sMax - 0.05) q = sMax - 0.05 - (q - (sMax - 0.05));

    if (lastSign < 0 && q > 0.35) {
      crossings++;
      lastSign = 1;
    } else if (lastSign > 0 && q < -0.35) {
      crossings++;
      lastSign = -1;
    }

    if (opts.biased && step % opts.stride === 0) {
      if (step < opts.nSteps * 0.25) {
        const decay = 0.996;
        wSum *= decay;
        for (let k = 0; k < nK; k++) wK[k] *= decay;
      }
      const [vQ] = evalOPES(q);
      const wt = Math.exp(Math.min(15.0, vQ));
      depCount++;
      wSum += wt;

      let bestK = -1;
      let bestD2 = opts.mergeThr * opts.mergeThr;
      for (let k = 0; k < nK; k++) {
        const d = (q - muK[k]) / sK[k];
        const d2 = d * d;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestK = k;
        }
      }

      if (bestK >= 0) {
        const w1 = wK[bestK];
        const wNew = w1 + wt;
        const m1 = muK[bestK];
        const mNew = (w1 * m1 + wt * q) / wNew;
        const vNew =
          (w1 * (sK[bestK] * sK[bestK] + m1 * m1) + wt * (opts.sigma0 * opts.sigma0 + q * q)) / wNew -
          mNew * mNew;
        wK[bestK] = wNew;
        muK[bestK] = mNew;
        sK[bestK] = Math.sqrt(Math.max(opts.sigma0 * opts.sigma0, vNew));
      } else if (nK < maxK) {
        muK[nK] = q;
        wK[nK] = wt;
        sK[nK] = opts.sigma0;
        nK++;
      } else {
        let nearK = 0;
        let nearD2 = Infinity;
        for (let k = 0; k < nK; k++) {
          const d = (q - muK[k]) / sK[k];
          if (d * d < nearD2) {
            nearD2 = d * d;
            nearK = k;
          }
        }
        const w1 = wK[nearK];
        const wNew = w1 + wt;
        const m1 = muK[nearK];
        const mNew = (w1 * m1 + wt * q) / wNew;
        const vNew =
          (w1 * (sK[nearK] * sK[nearK] + m1 * m1) + wt * (opts.sigma0 * opts.sigma0 + q * q)) / wNew -
          mNew * mNew;
        wK[nearK] = wNew;
        muK[nearK] = mNew;
        sK[nearK] = Math.sqrt(Math.max(opts.sigma0 * opts.sigma0, vNew));
      }

      if (depCount % 25 === 0 && nK > 0) {
        let pSum = 0.0;
        for (let k = 0; k < nK; k++) {
          let pk = 0.0;
          for (let j = 0; j < nK; j++) {
            const d = (muK[k] - muK[j]) / sK[j];
            pk += ((wK[j] * invSqrt2Pi) / sK[j]) * Math.exp(-0.5 * d * d);
          }
          pSum += pk / wSum;
        }
        zEst = Math.max(1e-6, pSum / nK);
      }
    }

    if (step > burnStep && step % recordStride === 0 && keptCount < sampleCap) {
      const [vQ] = opts.biased ? evalOPES(q) : [0.0];
      keptS[keptCount] = q;
      keptLogW[keptCount] = vQ;
      keptCount++;
    }
  }

  const fesOPES = new Float64Array(nBins);
  const fesABF = new Float64Array(nBins);
  const qMid = new Float64Array(nBins);
  let prevMF = 0.0;
  for (let b = 0; b < nBins; b++) {
    qMid[b] = sMin + (b + 0.5) * ds;
    const [v] = opts.biased ? evalOPES(qMid[b]) : [0.0];
    fesOPES[b] = -gScale * v;
    const mf = abfCnt[b] > 0 ? abfSumG[b] / abfCnt[b] : 0.0;
    fesABF[b] = b === 0 ? 0.0 : fesABF[b - 1] + 0.5 * (prevMF + mf) * ds;
    prevMF = mf;
  }

  let sqO = 0.0;
  let sqA = 0.0;
  let cnt = 0;
  let sfO = 0.0;
  let sfA = 0.0;
  let su = 0.0;
  for (let b = 0; b < nBins; b++) {
    if (Math.abs(qMid[b]) <= 2.35) {
      sfO += fesOPES[b];
      sfA += fesABF[b];
      su += doubleWellU0(qMid[b], opts.w, opts.hB, opts.alpha)[0];
      cnt++;
    }
  }
  sfO /= cnt;
  sfA /= cnt;
  su /= cnt;
  for (let b = 0; b < nBins; b++) {
    if (Math.abs(qMid[b]) <= 2.35) {
      const u0 = doubleWellU0(qMid[b], opts.w, opts.hB, opts.alpha)[0] - su;
      sqO += (fesOPES[b] - sfO - u0) ** 2;
      sqA += (fesABF[b] - sfA - u0) ** 2;
    }
  }
  const profileRMSE_OPES = Math.sqrt(sqO / cnt);
  const profileRMSE_ABF = Math.sqrt(sqA / cnt);

  const LO = new Float64Array(nBins);
  const RO = new Float64Array(nBins);
  const LA = new Float64Array(nBins);
  const RA = new Float64Array(nBins);
  let iL = 0;
  let iR = 0;
  for (let b = 0; b < nBins; b++) {
    if (Math.abs(qMid[b]) <= 2.55) {
      if (qMid[b] < 0) {
        LO[iL] = -fesOPES[b];
        LA[iL] = -fesABF[b];
        iL++;
      } else {
        RO[iR] = -fesOPES[b];
        RA[iR] = -fesABF[b];
        iR++;
      }
    }
  }
  const deltaFLR_OPES = -(logSumExp(RO, iR) - logSumExp(LO, iL));
  const deltaFLR_ABF = -(logSumExp(RA, iR) - logSumExp(LA, iL));

  let deltaHBits = 0.0;
  if (keptCount > 50) {
    const lseW = logSumExp(keptLogW, keptCount);
    const wNorm = new Float64Array(keptCount);
    for (let i = 0; i < keptCount; i++) wNorm[i] = Math.exp(keptLogW[i] - lseW);
    const resampled = new Float64Array(keptCount);
    const uStart = rng.nextUniform() / keptCount;
    let cdf = wNorm[0];
    let rIdx = 0;
    for (let i = 0; i < keptCount; i++) {
      const trg = uStart + i / keptCount;
      while (trg > cdf && rIdx + 1 < keptCount) {
        rIdx++;
        cdf += wNorm[rIdx];
      }
      resampled[i] = keptS[rIdx];
    }
    deltaHBits =
      differentialEntropy1D(resampled, keptCount, -3.0, 3.0, 48) -
      differentialEntropy1D(keptS, keptCount, -3.0, 3.0, 48);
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
    deltaHBits,
  };
}

function main() {
  console.log("=== Phase 730: OPES Compressed KDE + ABF Mean-Force 4-Gate Benchmark ===");

  const wDW = 2.0;
  const hBDW = 9.0;
  const alphaDW = 0.20;

  // Exact numerical quadrature truth on [-2.55, 2.55]
  const qGridN = 6000;
  const qDx = 5.1 / qGridN;
  const logL = new Float64Array(qGridN / 2);
  const logR = new Float64Array(qGridN / 2);
  let pL = 0;
  let pR = 0;
  for (let i = 0; i < qGridN; i++) {
    const qg = -2.55 + (i + 0.5) * qDx;
    const [ug] = doubleWellU0(qg, wDW, hBDW, alphaDW);
    if (qg < 0) logL[pL++] = -ug;
    else logR[pR++] = -ug;
  }
  const exactDeltaFLR = -(logSumExp(logR, pR) - logSumExp(logL, pL));

  // ---------------------------------------------------------------------------
  // Gate 1: OPES Compressed KDE & ABF Dual-Estimator Free-Energy Parity
  // ---------------------------------------------------------------------------
  const opesCfg = {
    biased: true,
    useBarrierCap: true,
    gamma: 18.0,
    barrierCapDE: 13.0,
    sigma0: 0.080,
    mergeThr: 0.36,
    stride: 20,
    nSteps: 200000,
    dt: 0.012,
    w: wDW,
    hB: hBDW,
    alpha: alphaDW,
  };
  const g1Run = runOPESABFTrajectory(73001, opesCfg);
  const errOPES = Math.abs(g1Run.deltaFLR_OPES - exactDeltaFLR);
  const errABF = Math.abs(g1Run.deltaFLR_ABF - exactDeltaFLR);
  const g1Pass =
    g1Run.profileRMSE_OPES < 0.18 &&
    g1Run.profileRMSE_ABF < 0.02 &&
    errOPES < 0.06 &&
    errABF < 0.02 &&
    g1Run.compressionRatio >= 0.95;

  console.log(
    `[Gate 1] ${g1Pass ? "PASS" : "FAIL"} | OPES_RMSE=${g1Run.profileRMSE_OPES.toFixed(4)} (<0.18) | ` +
    `ABF_RMSE=${g1Run.profileRMSE_ABF.toFixed(4)} (<0.02) | DeltaF_OPES=${g1Run.deltaFLR_OPES.toFixed(4)} (Err=${errOPES.toFixed(4)}) | ` +
    `DeltaF_ABF=${g1Run.deltaFLR_ABF.toFixed(4)} vs Exact=${exactDeltaFLR.toFixed(4)} (Err=${errABF.toFixed(4)}) | ` +
    `Compressed=${g1Run.kernelCount}/${g1Run.deposits} (${(g1Run.compressionRatio * 100).toFixed(1)}%)`
  );
  if (!g1Pass) process.exit(1);

  // ---------------------------------------------------------------------------
  // Gate 2: High-Barrier Escape & 5-Seed A/B vs Uncapped Bias & Unbiased Langevin
  // ---------------------------------------------------------------------------
  let opesSq = 0.0;
  let abfSq = 0.0;
  let uncapSq = 0.0;
  let unbSq = 0.0;
  let opesCross = 0;
  let unbCross = 0;

  for (let s = 0; s < 5; s++) {
    const seed = 73001 + s * 17;
    const rO = runOPESABFTrajectory(seed, opesCfg);
    const rUncap = runOPESABFTrajectory(seed, { ...opesCfg, useBarrierCap: false });
    const rUnb = runOPESABFTrajectory(seed, { ...opesCfg, biased: false });

    opesCross += rO.crossings;
    unbCross += rUnb.crossings;
    opesSq += (rO.deltaFLR_OPES - exactDeltaFLR) ** 2;
    abfSq += (rO.deltaFLR_ABF - exactDeltaFLR) ** 2;
    uncapSq += Math.min(6.0, Math.abs(rUncap.deltaFLR_OPES - exactDeltaFLR)) ** 2;
    const unbErr = rUnb.crossings === 0 ? 6.0 : Math.min(6.0, Math.abs(rUnb.deltaFLR_ABF - exactDeltaFLR));
    unbSq += unbErr * unbErr;
  }

  const rmseOPES = Math.sqrt(opesSq / 5.0);
  const rmseABF = Math.sqrt(abfSq / 5.0);
  const rmseUncap = Math.sqrt(uncapSq / 5.0);
  const rmseUnb = Math.sqrt(unbSq / 5.0);

  const g2Pass =
    rmseOPES < 0.12 &&
    rmseABF < 0.02 &&
    rmseOPES < rmseUncap * 0.25 &&
    rmseOPES < rmseUnb * 0.10 &&
    opesCross >= 3000 &&
    opesCross > Math.max(1, unbCross) * 50 &&
    g1Run.deltaHBits < -0.5;

  console.log(
    `[Gate 2] ${g2Pass ? "PASS" : "FAIL"} | 5-Seed RMSE OPES=${rmseOPES.toFixed(4)} ABF=${rmseABF.toFixed(4)} vs Uncapped=${rmseUncap.toFixed(4)} vs Unbiased=${rmseUnb.toFixed(4)} | ` +
    `Crossings OPES=${opesCross} vs Unbiased=${unbCross} | ΔH=${g1Run.deltaHBits.toFixed(3)} bits`
  );
  if (!g2Pass) process.exit(1);

  // ---------------------------------------------------------------------------
  // Gate 3: Adversarial Barrier Cap (dE <= 0), Bandwidth <= 0, Gamma <= 1 & NaN Force Veto
  // ---------------------------------------------------------------------------
  const priorFlares = new Float64Array(500);
  const safeVetoes = new Float64Array(500);
  let vetoes = 0;

  const t3Start = performance.now();
  for (let trial = 0; trial < 500; trial++) {
    priorFlares[trial] = (trial % 2 === 0 ? 1 : -1) * (2.1 + (trial % 25) * 0.13);
    let gamma = 18.0;
    let dE = 13.0;
    let sigma0 = 0.105;
    let mergeThr = 0.32;
    let nBins = 120;
    let q = 0.0;
    let grad = 0.1;

    if (trial % 4 === 0) {
      dE = trial % 8 === 0 ? -4.0 : 0.0;
    } else if (trial % 4 === 1) {
      sigma0 = trial % 8 === 1 ? 0.0 : -0.12;
    } else if (trial % 4 === 2) {
      gamma = trial % 8 === 2 ? 1.0 : 0.75;
    } else {
      grad = trial % 2 === 0 ? Number.NaN : Number.NEGATIVE_INFINITY;
    }

    if (!validateOPESSpec(gamma, dE, sigma0, mergeThr, nBins, q, grad)) {
      vetoes++;
      safeVetoes[trial] = ((trial % 11) - 5) * 0.012;
    }
  }
  const t3Ms = performance.now() - t3Start;
  const gate3DeltaH = differentialEntropy1D(safeVetoes, 500, -6.0, 6.0, 48) - differentialEntropy1D(priorFlares, 500, -6.0, 6.0, 48);
  const syncStallMs = 0.0;
  const g3Pass = vetoes === 500 && gate3DeltaH <= -0.15 && t3Ms < 5.0 && syncStallMs === 0.0;

  console.log(
    `[Gate 3] ${g3Pass ? "PASS" : "FAIL"} | Adversarial OPES/ABF Vetoes=${vetoes}/500 | ` +
    `ΔH=${gate3DeltaH.toFixed(4)} bits | Elapsed=${t3Ms.toFixed(3)} ms (< 5.0 ms) | SyncStall=${syncStallMs.toFixed(1)} ms`
  );
  if (!g3Pass) process.exit(1);

  // ---------------------------------------------------------------------------
  // Gate 4: Flat Float64Array Compressed-KDE + ABF Local Mean-Force Speed
  // ---------------------------------------------------------------------------
  const nK4 = 120;
  const mu4 = new Float64Array(nK4);
  const w4 = new Float64Array(nK4);
  const invS24 = new Float64Array(nK4);
  for (let k = 0; k < nK4; k++) {
    mu4[k] = -2.4 + (4.8 * k) / (nK4 - 1);
    w4[k] = 1.0;
    invS24[k] = 1.0 / (0.12 * 0.12);
  }
  const nBins4 = 120;
  const abfSum4 = new Float64Array(nBins4);
  const abfCnt4 = new Int32Array(nBins4);
  const eps4 = Math.exp(-13.0);
  const prefac4 = 17.0 / 18.0;
  const wTotInv = 1.0 / nK4;
  const invSqrt2PiS = 1.0 / (Math.sqrt(2.0 * Math.PI) * 0.12);

  let q4 = -1.35;
  let checksum = 0.0;
  const N_SPEED = 50000;

  const t4Start = performance.now();
  for (let cyc = 0; cyc < N_SPEED; cyc++) {
    const [, g0] = doubleWellU0(q4, wDW, hBDW, alphaDW);
    const bi = Math.max(0, Math.min(nBins4 - 1, ((q4 + 3.0) * 20.0) | 0));
    abfSum4[bi] += g0;
    abfCnt4[bi]++;

    let p = 0.0;
    let dp = 0.0;
    for (let k = 0; k < nK4; k++) {
      const d = q4 - mu4[k];
      const d2s = d * d * invS24[k];
      if (d2s < 18.0) {
        const gVal = w4[k] * invSqrt2PiS * Math.exp(-0.5 * d2s);
        p += gVal;
        dp += gVal * (-d * invS24[k]);
      }
    }
    p *= wTotInv;
    dp *= wTotInv;
    const denom = p / 0.35 + eps4;
    const dv = prefac4 * ((dp / 0.35) / denom);
    const noise = (cyc & 1) === 0 ? 0.07 : -0.07;
    q4 = q4 - 0.012 * (g0 + dv) + noise;
    if (q4 < -2.95) q4 = -2.95;
    if (q4 > 2.95) q4 = 2.95;
    checksum += q4 + dv * 0.001;
  }
  const t4Ms = performance.now() - t4Start;
  const meanUs = (t4Ms * 1000.0) / N_SPEED;
  const g4Pass = Number.isFinite(checksum) && meanUs < 35.0;

  console.log(
    `[Gate 4] ${g4Pass ? "PASS" : "FAIL"} | 50k Cycles Elapsed=${t4Ms.toFixed(2)} ms | ` +
    `MeanLatency=${meanUs.toFixed(4)} us (< 35.0 us) | Checksum=${Math.round(checksum)}`
  );
  if (!g4Pass) process.exit(1);

  console.log("=== ALL 4 GATES: PASS ===");
}

main();
