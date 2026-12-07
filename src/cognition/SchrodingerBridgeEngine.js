import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Schrödinger Bridge Doob-h diffusion
 * sampling and weak/finite-noise ensemble verification.
 */
class DeterministicRNGSB {
  constructor(seed = 2026741) {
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

export const DEFAULT_SB_OU_SPEC = Object.freeze({
  nGrid: 96,
  gamma: 0.6,
  epsilon: 0.5,
  horizonT: 1.0,
  mA: -0.8,
  sigA: 0.32,
  mB: 0.85,
  sigB: 0.28,
});

export const DEFAULT_SB_CURL_SPEC = Object.freeze({
  barrierH: 1.8,
  ky: 2.5,
  omegaX: 2.2,
  omegaRot: 2.4,
  gammaAsym: 0.75,
  epsilon: 0.55,
  horizonT: 1.6,
});

/**
 * Pre-solve structural invariant gate for Dynamic Schrödinger Bridge:
 * rejects coarse/oversized grids (nGrid < 8 or > 1024), non-positive diffusion/horizon,
 * non-finite drift, negative or unnormalized marginals.
 */
export function validateSBSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const nGrid = spec.nGrid;
  const epsilon = spec.epsilon;
  const horizonT = spec.horizonT;
  const muA = spec.muA;
  const nuB = spec.nuB;
  const omegaX = spec.omegaX;
  if (!Number.isInteger(nGrid) || nGrid < 8 || nGrid > 1024) {
    return { valid: false, reason: "invalid_nGrid" };
  }
  if (typeof epsilon !== "number" || !Number.isFinite(epsilon) || epsilon <= 1e-9) {
    return { valid: false, reason: "non_positive_diffusion" };
  }
  if (typeof horizonT !== "number" || !Number.isFinite(horizonT) || horizonT <= 1e-6) {
    return { valid: false, reason: "non_positive_horizon" };
  }
  if (omegaX !== undefined && (typeof omegaX !== "number" || !Number.isFinite(omegaX))) {
    return { valid: false, reason: "non_finite_drift" };
  }
  if (!muA || !nuB || muA.length !== nGrid || nuB.length !== nGrid) {
    return { valid: false, reason: "marginal_dimension_mismatch" };
  }
  let sumA = 0.0;
  let sumB = 0.0;
  for (let i = 0; i < nGrid; i++) {
    const a = muA[i];
    const b = nuB[i];
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0.0 || b < 0.0) {
      return { valid: false, reason: "invalid_marginal_density" };
    }
    sumA += a;
    sumB += b;
  }
  if (Math.abs(sumA - 1.0) > 1e-4 || Math.abs(sumB - 1.0) > 1e-4) {
    return { valid: false, reason: "unnormalized_marginals" };
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropyHistSB(values, count, minV = -1.2, maxV = 1.2, bins = 24, scratch = null) {
  const n = Math.max(1, count | 0);
  const span = Math.max(1e-12, maxV - minV);
  const counts = scratch && scratch.length >= bins ? scratch : new Int32Array(bins);
  counts.fill(0, 0, bins);
  const invSpan = bins / span;
  for (let i = 0; i < n; i++) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((values[i] - minV) * invSpan)));
    counts[idx]++;
  }
  let h = 0.0;
  for (let b = 0; b < bins; b++) {
    if (counts[b] > 0) {
      const p = counts[b] / n;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function logSumExpArr(arr, start, len) {
  let maxV = -Infinity;
  for (let i = 0; i < len; i++) {
    const v = arr[start + i];
    if (v > maxV) maxV = v;
  }
  if (!Number.isFinite(maxV)) return -Infinity;
  let sum = 0.0;
  for (let i = 0; i < len; i++) {
    sum += Math.exp(arr[start + i] - maxV);
  }
  return maxV + Math.log(sum);
}

function evalDrivenDrift2DSB(x, y, spec, out) {
  const xm1 = x * x - 1.0;
  const omx1 = 1.0 - x * x;
  out[0] = -4.0 * spec.barrierH * x * xm1 + spec.omegaX * y;
  out[1] = -spec.ky * y + (spec.gammaAsym - spec.omegaRot * x) * omx1;
}

/**
 * Zero-allocation flat typed-array Schrödinger Bridge solver arena
 * with log-Sinkhorn-Fortet scaling, Chapman-Kolmogorov semigroup composition,
 * Doob-h feedback drift fields, and deterministic zero-fill teardown.
 */
export class FlatSchrodingerBridgeSolver {
  constructor(max1D = 128, nx = 19, ny = 13, nSteps = 16) {
    this.maxNodes = max1D;
    this.nx = nx;
    this.ny = ny;
    this.nNodes2D = nx * ny;
    this.nSteps = nSteps;

    // 1D OU parity buffers
    this.x1D = new Float64Array(max1D);
    this.mu1D = new Float64Array(max1D);
    this.nu1D = new Float64Array(max1D);
    this.alpha1D = new Float64Array(max1D);
    this.beta1D = new Float64Array(max1D);
    this.logK1D_T = new Float64Array(max1D * max1D);
    this.logK1D_h1 = new Float64Array(max1D * max1D);
    this.logK1D_h2 = new Float64Array(max1D * max1D);
    this.phiMid1D = new Float64Array(max1D);
    this.psiMid1D = new Float64Array(max1D);
    this.rhoMid1D = new Float64Array(max1D);
    this.lseBuf1D = new Float64Array(max1D);

    // 2D driven bridge buffers
    const N = this.nNodes2D;
    this.gx = new Float64Array(nx);
    this.gy = new Float64Array(ny);
    this.nodeX = new Float64Array(N);
    this.nodeY = new Float64Array(N);
    this.mu2D = new Float64Array(N);
    this.nu2D = new Float64Array(N);
    this.probSubA = new Float64Array(N * N);
    this.probSubB = new Float64Array(N * N);
    this.probSlice = new Float64Array(N * N);
    this.probAcc = new Float64Array(N * N);
    this.probTmp = new Float64Array(N * N);
    this.logK_steps = [];
    this.psiSlices = [];
    this.rhoSlices = [];
    this.driftX = [];
    this.driftY = [];
    for (let s = 0; s <= nSteps; s++) {
      this.logK_steps.push(new Float64Array(N * N));
      this.psiSlices.push(new Float64Array(N));
      this.rhoSlices.push(new Float64Array(N));
      this.driftX.push(new Float64Array(N));
      this.driftY.push(new Float64Array(N));
    }
    this.logAlpha = new Float64Array(N);
    this.logBeta = new Float64Array(N);
    this.lseScratch = new Float64Array(N);
    this.driftTmp = new Float64Array(2);
    this.driftTmp2 = new Float64Array(2);
    this.outDrift = new Float64Array(2);
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.histScratch = new Int32Array(64);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
    this._semigroupReady = false;
    this._bridgeReady = false;
  }

  zeroFill() {
    this.x1D.fill(0.0);
    this.mu1D.fill(0.0);
    this.nu1D.fill(0.0);
    this.alpha1D.fill(0.0);
    this.beta1D.fill(0.0);
    this.logK1D_T.fill(0.0);
    this.logK1D_h1.fill(0.0);
    this.logK1D_h2.fill(0.0);
    this.phiMid1D.fill(0.0);
    this.psiMid1D.fill(0.0);
    this.rhoMid1D.fill(0.0);
    this.lseBuf1D.fill(0.0);

    this.gx.fill(0.0);
    this.gy.fill(0.0);
    this.nodeX.fill(0.0);
    this.nodeY.fill(0.0);
    this.mu2D.fill(0.0);
    this.nu2D.fill(0.0);
    this.probSubA.fill(0.0);
    this.probSubB.fill(0.0);
    this.probSlice.fill(0.0);
    this.probAcc.fill(0.0);
    this.probTmp.fill(0.0);
    for (let s = 0; s <= this.nSteps; s++) {
      this.logK_steps[s].fill(0.0);
      this.psiSlices[s].fill(0.0);
      this.rhoSlices[s].fill(0.0);
      this.driftX[s].fill(0.0);
      this.driftY[s].fill(0.0);
    }
    this.logAlpha.fill(0.0);
    this.logBeta.fill(0.0);
    this.lseScratch.fill(0.0);
    this.driftTmp.fill(0.0);
    this.driftTmp2.fill(0.0);
    this.outDrift.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.histScratch.fill(0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
    this._semigroupReady = false;
    this._bridgeReady = false;
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.x1D);
    addArr(this.mu1D);
    addArr(this.nu1D);
    addArr(this.alpha1D);
    addArr(this.beta1D);
    addArr(this.logK1D_T);
    addArr(this.logK1D_h1);
    addArr(this.logK1D_h2);
    addArr(this.phiMid1D);
    addArr(this.psiMid1D);
    addArr(this.rhoMid1D);
    addArr(this.lseBuf1D);
    addArr(this.gx);
    addArr(this.gy);
    addArr(this.nodeX);
    addArr(this.nodeY);
    addArr(this.mu2D);
    addArr(this.nu2D);
    addArr(this.probSubA);
    addArr(this.probSubB);
    addArr(this.probSlice);
    addArr(this.probAcc);
    addArr(this.probTmp);
    for (let s = 0; s <= this.nSteps; s++) {
      addArr(this.logK_steps[s]);
      addArr(this.psiSlices[s]);
      addArr(this.rhoSlices[s]);
      addArr(this.driftX[s]);
      addArr(this.driftY[s]);
    }
    addArr(this.logAlpha);
    addArr(this.logBeta);
    addArr(this.lseScratch);
    addArr(this.driftTmp);
    addArr(this.driftTmp2);
    addArr(this.outDrift);
    addArr(this.priorSamples);
    addArr(this.postSamples);
    addArr(this.histScratch);
    addArr(this.metaScalars);
    addArr(this.metaInts);
    return sum;
  }

  solve1DOUGaussianBridge(
    N = 96,
    gamma = 0.6,
    epsilon = 0.5,
    horizonT = 1.0,
    mA = -0.8,
    sigA = 0.32,
    mB = 0.85,
    sigB = 0.28,
    sinkhornIters = 120
  ) {
    const xMin = -3.2;
    const xMax = 3.2;
    const dx = (xMax - xMin) / (N - 1);
    const logDx = Math.log(dx);

    let sumA = 0.0;
    let sumB = 0.0;
    for (let i = 0; i < N; i++) {
      const x = xMin + i * dx;
      this.x1D[i] = x;
      const ga = Math.exp(-0.5 * ((x - mA) / sigA) ** 2);
      const gb = Math.exp(-0.5 * ((x - mB) / sigB) ** 2);
      this.mu1D[i] = ga;
      this.nu1D[i] = gb;
      sumA += ga;
      sumB += gb;
    }
    for (let i = 0; i < N; i++) {
      this.mu1D[i] = Math.max(1e-300, this.mu1D[i] / sumA);
      this.nu1D[i] = Math.max(1e-300, this.nu1D[i] / sumB);
    }

    const tHalf = 0.5 * horizonT;
    const aT = Math.exp(-gamma * horizonT);
    const vT = (epsilon / (2.0 * gamma)) * (1.0 - Math.exp(-2.0 * gamma * horizonT));
    const a1 = Math.exp(-gamma * tHalf);
    const v1 = (epsilon / (2.0 * gamma)) * (1.0 - Math.exp(-2.0 * gamma * tHalf));
    const a2 = Math.exp(-gamma * (horizonT - tHalf));
    const v2 = (epsilon / (2.0 * gamma)) * (1.0 - Math.exp(-2.0 * gamma * (horizonT - tHalf)));

    for (let i = 0; i < N; i++) {
      const xi = this.x1D[i];
      for (let j = 0; j < N; j++) {
        const xj = this.x1D[j];
        const idx = i * N + j;
        this.logK1D_T[idx] = logDx - 0.5 * Math.log(2.0 * Math.PI * vT) - 0.5 * ((xj - aT * xi) ** 2) / vT;
        this.logK1D_h1[idx] = logDx - 0.5 * Math.log(2.0 * Math.PI * v1) - 0.5 * ((xj - a1 * xi) ** 2) / v1;
        this.logK1D_h2[idx] = logDx - 0.5 * Math.log(2.0 * Math.PI * v2) - 0.5 * ((xj - a2 * xi) ** 2) / v2;
      }
    }

    this.alpha1D.fill(0.0, 0, N);
    this.beta1D.fill(0.0, 0, N);

    for (let it = 0; it < sinkhornIters; it++) {
      for (let i = 0; i < N; i++) {
        const base = i * N;
        for (let j = 0; j < N; j++) {
          this.lseBuf1D[j] = this.logK1D_T[base + j] + this.beta1D[j];
        }
        this.alpha1D[i] = Math.log(this.mu1D[i]) - logSumExpArr(this.lseBuf1D, 0, N);
      }
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          this.lseBuf1D[i] = this.logK1D_T[i * N + j] + this.alpha1D[i];
        }
        this.beta1D[j] = Math.log(this.nu1D[j]) - logSumExpArr(this.lseBuf1D, 0, N);
      }
    }

    let defectA = 0.0;
    let defectB = 0.0;
    let klBridge = 0.0;
    let covNum = 0.0;
    for (let i = 0; i < N; i++) {
      let rowSum = 0.0;
      const ai = this.alpha1D[i];
      const xi = this.x1D[i];
      const logMuI = Math.log(this.mu1D[i]);
      for (let j = 0; j < N; j++) {
        const logKT = this.logK1D_T[i * N + j];
        const pij = Math.exp(ai + logKT + this.beta1D[j]);
        rowSum += pij;
        if (pij > 1e-300) {
          klBridge += pij * (ai + this.beta1D[j] - logMuI);
        }
        covNum += pij * (xi - mA) * (this.x1D[j] - mB);
      }
      defectA += Math.abs(rowSum - this.mu1D[i]);
    }
    for (let j = 0; j < N; j++) {
      let colSum = 0.0;
      for (let i = 0; i < N; i++) {
        colSum += Math.exp(this.alpha1D[i] + this.logK1D_T[i * N + j] + this.beta1D[j]);
      }
      defectB += Math.abs(colSum - this.nu1D[j]);
    }

    for (let k = 0; k < N; k++) {
      for (let i = 0; i < N; i++) {
        this.lseBuf1D[i] = this.alpha1D[i] + this.logK1D_h1[i * N + k];
      }
      this.phiMid1D[k] = logSumExpArr(this.lseBuf1D, 0, N);
      for (let j = 0; j < N; j++) {
        this.lseBuf1D[j] = this.logK1D_h2[k * N + j] + this.beta1D[j];
      }
      this.psiMid1D[k] = logSumExpArr(this.lseBuf1D, 0, N);
    }
    let maxLogRho = -Infinity;
    for (let k = 0; k < N; k++) {
      const v = this.phiMid1D[k] + this.psiMid1D[k];
      this.rhoMid1D[k] = v;
      if (v > maxLogRho) maxLogRho = v;
    }
    let sumRho = 0.0;
    for (let k = 0; k < N; k++) {
      const p = Math.exp(this.rhoMid1D[k] - maxLogRho);
      this.rhoMid1D[k] = p;
      sumRho += p;
    }
    let numMeanMid = 0.0;
    for (let k = 0; k < N; k++) {
      this.rhoMid1D[k] /= sumRho;
      numMeanMid += this.rhoMid1D[k] * this.x1D[k];
    }
    let numVarMid = 0.0;
    for (let k = 0; k < N; k++) {
      numVarMid += this.rhoMid1D[k] * (this.x1D[k] - numMeanMid) ** 2;
    }
    const numStdMid = Math.sqrt(numVarMid);

    const sA2 = sigA * sigA;
    const sB2 = sigB * sigB;
    const exactCov = (2.0 * aT * sA2 * sB2) / (vT + Math.sqrt(vT * vT + 4.0 * aT * aT * sA2 * sB2));
    const qMid = (v1 * v2) / vT;
    const lamMid = (a1 * v2) / vT;
    const muMid = (a2 * v1) / vT;
    const exactMeanMid = lamMid * mA + muMid * mB;
    const exactStdMid = Math.sqrt(qMid + lamMid * lamMid * sA2 + muMid * muMid * sB2 + 2.0 * lamMid * muMid * exactCov);
    const exactKL =
      0.5 * Math.log(vT / (sB2 - (exactCov * exactCov) / sA2)) -
      0.5 +
      ((mB - aT * mA) ** 2 + sB2 + aT * aT * sA2 - 2.0 * aT * exactCov) / (2.0 * vT);

    const klRelErrPct = (Math.abs(klBridge - exactKL) / exactKL) * 100.0;
    const covRelErrPct = (Math.abs(covNum - exactCov) / exactCov) * 100.0;
    const midStdRelErrPct = (Math.abs(numStdMid - exactStdMid) / exactStdMid) * 100.0;
    const midMeanAbsErr = Math.abs(numMeanMid - exactMeanMid);

    return {
      nGrid: N,
      marginalDefect: Math.max(defectA, defectB),
      exactKL: Number(exactKL.toFixed(5)),
      numKL: Number(klBridge.toFixed(5)),
      klRelErrPct: Number(klRelErrPct.toFixed(4)),
      exactCov: Number(exactCov.toFixed(5)),
      numCov: Number(covNum.toFixed(5)),
      covRelErrPct: Number(covRelErrPct.toFixed(4)),
      exactMeanMid: Number(exactMeanMid.toFixed(4)),
      numMeanMid: Number(numMeanMid.toFixed(4)),
      midMeanAbsErr: Number(midMeanAbsErr.toFixed(6)),
      exactStdMid: Number(exactStdMid.toFixed(4)),
      numStdMid: Number(numStdMid.toFixed(4)),
      midStdRelErrPct: Number(midStdRelErrPct.toFixed(4)),
    };
  }

  _matMulStochastic(A, B, out) {
    const N = this.nNodes2D;
    for (let i = 0; i < N; i++) {
      const baseI = i * N;
      for (let j = 0; j < N; j++) {
        let sum = 0.0;
        for (let k = 0; k < N; k++) {
          sum += A[baseI + k] * B[k * N + j];
        }
        out[baseI + j] = sum;
      }
    }
  }

  build2DSemigroup(spec, epsilon, horizonT) {
    const xMin = -1.6;
    const xMax = 1.6;
    const yMin = -1.2;
    const yMax = 1.2;
    const dx = (xMax - xMin) / (this.nx - 1);
    const dy = (yMax - yMin) / (this.ny - 1);
    const dt = horizonT / this.nSteps;
    const subDt = dt / 4.0;

    for (let ix = 0; ix < this.nx; ix++) this.gx[ix] = xMin + ix * dx;
    for (let iy = 0; iy < this.ny; iy++) this.gy[iy] = yMin + iy * dy;
    for (let ix = 0; ix < this.nx; ix++) {
      for (let iy = 0; iy < this.ny; iy++) {
        const idx = ix * this.ny + iy;
        this.nodeX[idx] = this.gx[ix];
        this.nodeY[idx] = this.gy[iy];
      }
    }

    const N = this.nNodes2D;
    const inv2Var = 1.0 / (2.0 * epsilon * subDt);
    const logSlice = this.logK_steps[1];

    for (let i = 0; i < N; i++) {
      const xi = this.nodeX[i];
      const yi = this.nodeY[i];
      evalDrivenDrift2DSB(xi, yi, spec, this.driftTmp);
      const px = Math.max(-1.8, Math.min(1.8, xi + this.driftTmp[0] * subDt));
      const py = Math.max(-1.4, Math.min(1.4, yi + this.driftTmp[1] * subDt));
      evalDrivenDrift2DSB(px, py, spec, this.driftTmp2);
      const mx = xi + 0.5 * (this.driftTmp[0] + this.driftTmp2[0]) * subDt;
      const my = yi + 0.5 * (this.driftTmp[1] + this.driftTmp2[1]) * subDt;

      const base = i * N;
      for (let j = 0; j < N; j++) {
        const ddx = this.nodeX[j] - mx;
        const ddy = this.nodeY[j] - my;
        this.lseScratch[j] = -(ddx * ddx + ddy * ddy) * inv2Var;
      }
      const rowLSE = logSumExpArr(this.lseScratch, 0, N);
      for (let j = 0; j < N; j++) {
        this.probSubA[base + j] = Math.exp(this.lseScratch[j] - rowLSE);
      }
    }

    this._matMulStochastic(this.probSubA, this.probSubA, this.probSubB);
    this._matMulStochastic(this.probSubB, this.probSubB, this.probSlice);

    for (let i = 0; i < N * N; i++) {
      logSlice[i] = Math.log(Math.max(1e-300, this.probSlice[i]));
    }

    this.probAcc.set(this.probSlice);
    for (let s = 2; s <= this.nSteps; s++) {
      this._matMulStochastic(this.probAcc, this.probSlice, this.probTmp);
      this.probAcc.set(this.probTmp);
      const curLog = this.logK_steps[s];
      for (let i = 0; i < N * N; i++) {
        curLog[i] = Math.log(Math.max(1e-300, this.probAcc[i]));
      }
    }

    this._semigroupReady = true;
    return { dx, dy, dt };
  }

  solve2DBridge(
    spec,
    epsilon = 0.55,
    horizonT = 1.6,
    muCenterX = -1.0,
    muCenterY = 0.0,
    nuCenterX = 1.0,
    nuCenterY = 0.0,
    sigM = 0.20,
    sinkhornIters = 70,
    rebuildSemigroup = true
  ) {
    const { dx, dy, dt } = (rebuildSemigroup || !this._semigroupReady)
      ? this.build2DSemigroup(spec, epsilon, horizonT)
      : {
          dx: (1.6 - -1.6) / (this.nx - 1),
          dy: (1.2 - -1.2) / (this.ny - 1),
          dt: horizonT / this.nSteps,
        };

    const N = this.nNodes2D;
    let sumA = 0.0;
    let sumB = 0.0;
    for (let i = 0; i < N; i++) {
      const x = this.nodeX[i];
      const y = this.nodeY[i];
      const va = Math.exp(-0.5 * (((x - muCenterX) ** 2 + (y - muCenterY) ** 2) / (sigM * sigM)));
      const vb = Math.exp(-0.5 * (((x - nuCenterX) ** 2 + (y - nuCenterY) ** 2) / (sigM * sigM)));
      this.mu2D[i] = va;
      this.nu2D[i] = vb;
      sumA += va;
      sumB += vb;
    }
    for (let i = 0; i < N; i++) {
      this.mu2D[i] = Math.max(1e-300, this.mu2D[i] / sumA);
      this.nu2D[i] = Math.max(1e-300, this.nu2D[i] / sumB);
    }

    const logKT = this.logK_steps[this.nSteps];
    this.logAlpha.fill(0.0);
    this.logBeta.fill(0.0);

    for (let it = 0; it < sinkhornIters; it++) {
      for (let i = 0; i < N; i++) {
        const base = i * N;
        for (let j = 0; j < N; j++) {
          this.lseScratch[j] = logKT[base + j] + this.logBeta[j];
        }
        this.logAlpha[i] = Math.log(this.mu2D[i]) - logSumExpArr(this.lseScratch, 0, N);
      }
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          this.lseScratch[i] = logKT[i * N + j] + this.logAlpha[i];
        }
        this.logBeta[j] = Math.log(this.nu2D[j]) - logSumExpArr(this.lseScratch, 0, N);
      }
    }

    let defectA = 0.0;
    let defectB = 0.0;
    let klAction = 0.0;
    for (let i = 0; i < N; i++) {
      let rowSum = 0.0;
      const ai = this.logAlpha[i];
      const logMu = Math.log(this.mu2D[i]);
      for (let j = 0; j < N; j++) {
        const pij = Math.exp(ai + logKT[i * N + j] + this.logBeta[j]);
        rowSum += pij;
        if (pij > 1e-300) {
          klAction += pij * (ai + this.logBeta[j] - logMu);
        }
      }
      defectA += Math.abs(rowSum - this.mu2D[i]);
    }
    for (let j = 0; j < N; j++) {
      let colSum = 0.0;
      for (let i = 0; i < N; i++) {
        colSum += Math.exp(this.logAlpha[i] + logKT[i * N + j] + this.logBeta[j]);
      }
      defectB += Math.abs(colSum - this.nu2D[j]);
    }

    for (let s = 0; s <= this.nSteps; s++) {
      const rem = this.nSteps - s;
      const psiS = this.psiSlices[s];
      const rhoS = this.rhoSlices[s];
      if (rem === 0) {
        psiS.set(this.logBeta);
      } else {
        const logKrem = this.logK_steps[rem];
        for (let i = 0; i < N; i++) {
          const base = i * N;
          for (let j = 0; j < N; j++) {
            this.lseScratch[j] = logKrem[base + j] + this.logBeta[j];
          }
          psiS[i] = logSumExpArr(this.lseScratch, 0, N);
        }
      }

      if (s === 0) {
        for (let i = 0; i < N; i++) rhoS[i] = this.mu2D[i];
      } else if (s === this.nSteps) {
        for (let i = 0; i < N; i++) rhoS[i] = this.nu2D[i];
      } else {
        const logKs = this.logK_steps[s];
        let maxR = -Infinity;
        for (let k = 0; k < N; k++) {
          for (let i = 0; i < N; i++) {
            this.lseScratch[i] = this.logAlpha[i] + logKs[i * N + k];
          }
          const logPhiK = logSumExpArr(this.lseScratch, 0, N);
          const v = logPhiK + psiS[k];
          rhoS[k] = v;
          if (v > maxR) maxR = v;
        }
        let sumR = 0.0;
        for (let k = 0; k < N; k++) {
          rhoS[k] = Math.exp(rhoS[k] - maxR);
          sumR += rhoS[k];
        }
        for (let k = 0; k < N; k++) rhoS[k] /= sumR;
      }

      const dX = this.driftX[s];
      const dY = this.driftY[s];
      for (let ix = 0; ix < this.nx; ix++) {
        const ixM = Math.max(0, ix - 1);
        const ixP = Math.min(this.nx - 1, ix + 1);
        const denomX = (ixP - ixM) * dx;
        for (let iy = 0; iy < this.ny; iy++) {
          const iyM = Math.max(0, iy - 1);
          const iyP = Math.min(this.ny - 1, iy + 1);
          const denomY = (iyP - iyM) * dy;
          const idx = ix * this.ny + iy;
          evalDrivenDrift2DSB(this.nodeX[idx], this.nodeY[idx], spec, this.driftTmp);
          const gxLog = (psiS[ixP * this.ny + iy] - psiS[ixM * this.ny + iy]) / denomX;
          const gyLog = (psiS[ix * this.ny + iyP] - psiS[ix * this.ny + iyM]) / denomY;
          dX[idx] = this.driftTmp[0] + epsilon * gxLog;
          dY[idx] = this.driftTmp[1] + epsilon * gyLog;
        }
      }
    }

    const midS = this.nSteps >> 1;
    const rhoMid = this.rhoSlices[midS];
    let yMidMean = 0.0;
    for (let i = 0; i < N; i++) {
      yMidMean += rhoMid[i] * this.nodeY[i];
    }

    this._bridgeReady = true;
    return {
      marginalDefect: Math.max(defectA, defectB),
      klAction,
      yMidMean,
      dt,
    };
  }

  sampleDoobDrift(tNorm, x, y, out) {
    const sf = Math.max(0.0, Math.min(this.nSteps - 1e-6, tNorm * this.nSteps));
    const s0 = Math.min(this.nSteps - 1, sf | 0);
    const s1 = s0 + 1;
    const wt = sf - s0;

    const xMin = this.gx[0];
    const yMin = this.gy[0];
    const dx = (this.gx[1] - xMin) || (3.2 / (this.nx - 1));
    const dy = (this.gy[1] - yMin) || (2.4 / (this.ny - 1));

    const fx = Math.max(0.0, Math.min(this.nx - 1.0001, (x - xMin) / dx));
    const fy = Math.max(0.0, Math.min(this.ny - 1.0001, (y - yMin) / dy));
    const ix0 = fx | 0;
    const iy0 = fy | 0;
    const wx = fx - ix0;
    const wy = fy - iy0;
    const ix1 = ix0 + 1;
    const iy1 = iy0 + 1;

    const i00 = ix0 * this.ny + iy0;
    const i10 = ix1 * this.ny + iy0;
    const i01 = ix0 * this.ny + iy1;
    const i11 = ix1 * this.ny + iy1;

    const w00 = (1.0 - wx) * (1.0 - wy);
    const w10 = wx * (1.0 - wy);
    const w01 = (1.0 - wx) * wy;
    const w11 = wx * wy;

    const dX0 = this.driftX[s0];
    const dY0 = this.driftY[s0];
    const dX1 = this.driftX[s1];
    const dY1 = this.driftY[s1];

    const vx0 = w00 * dX0[i00] + w10 * dX0[i10] + w01 * dX0[i01] + w11 * dX0[i11];
    const vy0 = w00 * dY0[i00] + w10 * dY0[i10] + w01 * dY0[i01] + w11 * dY0[i11];
    const vx1 = w00 * dX1[i00] + w10 * dX1[i10] + w01 * dX1[i01] + w11 * dX1[i11];
    const vy1 = w00 * dY1[i00] + w10 * dY1[i10] + w01 * dY1[i01] + w11 * dY1[i11];

    out[0] = (1.0 - wt) * vx0 + wt * vx1;
    out[1] = (1.0 - wt) * vy0 + wt * vy1;
  }

  simulateEnsembleAB(rng, spec, epsilon = 0.55, horizonT = 1.6, nTraj = 800, subStepsPerSlice = 4) {
    const dt = horizonT / (this.nSteps * subStepsPerSlice);
    const sigma = Math.sqrt(epsilon * dt);
    const totalSub = this.nSteps * subStepsPerSlice;
    const tmp = this.outDrift;

    let sbHits = 0;
    let uncHits = 0;
    let linHits = 0;
    let sbSqErr = 0.0;
    let uncSqErr = 0.0;
    let linSqErr = 0.0;
    let sbYMids = 0.0;
    let sbWork = 0.0;
    let linWork = 0.0;

    for (let k = 0; k < nTraj; k++) {
      const x0 = -1.0 + 0.20 * rng.nextNormal();
      const y0 = 0.0 + 0.20 * rng.nextNormal();

      let xs = x0, ys = y0;
      let xu = x0, yu = y0;
      let xl = x0, yl = y0;
      let yMidK = 0.0;

      for (let step = 0; step < totalSub; step++) {
        const tNorm = step / totalSub;
        const z1 = rng.nextNormal();
        const z2 = rng.nextNormal();

        this.sampleDoobDrift(tNorm, xs, ys, tmp);
        evalDrivenDrift2DSB(xs, ys, spec, this.driftTmp);
        const ux = tmp[0] - this.driftTmp[0];
        const uy = tmp[1] - this.driftTmp[1];
        sbWork += (0.5 * (ux * ux + uy * uy) * dt) / epsilon;
        xs = Math.max(-1.6, Math.min(1.6, xs + tmp[0] * dt + sigma * z1));
        ys = Math.max(-1.2, Math.min(1.2, ys + tmp[1] * dt + sigma * z2));
        if (step === (totalSub >> 1)) yMidK = ys;

        evalDrivenDrift2DSB(xu, yu, spec, this.driftTmp);
        xu = Math.max(-1.6, Math.min(1.6, xu + this.driftTmp[0] * dt + sigma * z1));
        yu = Math.max(-1.2, Math.min(1.2, yu + this.driftTmp[1] * dt + sigma * z2));

        const linVx = 2.0 / horizonT;
        const linVy = -2.0 * yl;
        evalDrivenDrift2DSB(xl, yl, spec, this.driftTmp);
        const ulx = linVx - this.driftTmp[0];
        const uly = linVy - this.driftTmp[1];
        linWork += (0.5 * (ulx * ulx + uly * uly) * dt) / epsilon;
        xl = Math.max(-1.6, Math.min(1.6, xl + linVx * dt + sigma * z1));
        yl = Math.max(-1.2, Math.min(1.2, yl + linVy * dt + sigma * z2));
      }

      if (Math.hypot(xs - 1.0, ys) < 0.55) sbHits++;
      if (Math.hypot(xu - 1.0, yu) < 0.55) uncHits++;
      if (Math.hypot(xl - 1.0, yl) < 0.55) linHits++;

      sbSqErr += (xs - 1.0) ** 2 + ys ** 2;
      uncSqErr += (xu - 1.0) ** 2 + yu ** 2;
      linSqErr += (xl - 1.0) ** 2 + yl ** 2;
      sbYMids += yMidK;
    }

    const sbTargetRMSE = Math.sqrt(sbSqErr / nTraj);
    const uncTargetRMSE = Math.sqrt(uncSqErr / nTraj);
    const linTargetRMSE = Math.sqrt(linSqErr / nTraj);
    const sbControlWork = sbWork / nTraj;
    const linControlWork = linWork / nTraj;

    return {
      nTraj,
      sbCapturePct: Number(((sbHits / nTraj) * 100.0).toFixed(1)),
      uncCapturePct: Number(((uncHits / nTraj) * 100.0).toFixed(1)),
      linCapturePct: Number(((linHits / nTraj) * 100.0).toFixed(1)),
      sbTargetRMSE: Number(sbTargetRMSE.toFixed(3)),
      uncTargetRMSE: Number(uncTargetRMSE.toFixed(3)),
      linTargetRMSE: Number(linTargetRMSE.toFixed(3)),
      rmseGainUnc: Number((uncTargetRMSE / Math.max(1e-6, sbTargetRMSE)).toFixed(2)),
      sbControlWork: Number(sbControlWork.toFixed(3)),
      linControlWork: Number(linControlWork.toFixed(3)),
      workGain: Number((linControlWork / Math.max(1e-6, sbControlWork)).toFixed(2)),
      sbYMidsMean: Number((sbYMids / nTraj).toFixed(3)),
    };
  }

  benchmarkSpeed50k() {
    if (!this._bridgeReady) {
      this.solve2DBridge(DEFAULT_SB_CURL_SPEC, 0.55, 1.6, -1.0, 0.0, 1.0, 0.0, 0.20, 40, true);
    }
    const out = this.outDrift;
    for (let w = 0; w < 200; w++) {
      this.sampleDoobDrift((w % 100) / 100.0, -0.5, 0.2, out);
    }
    const ITERS = 50000;
    let checksum = 0;
    const t0 = performance.now();
    for (let cyc = 0; cyc < ITERS; cyc++) {
      const tNorm = (cyc % 100) / 100.0;
      const x = -1.2 + ((cyc * 37) % 240) / 100.0;
      const y = -0.9 + ((cyc * 53) % 180) / 100.0;
      this.sampleDoobDrift(tNorm, x, y, out);
      checksum = (checksum + ((Math.abs(out[0]) * 100.0) | 0)) | 0;
    }
    const elapsedMs = Math.max(performance.now() - t0, 0.05);
    const meanUs = (elapsedMs / ITERS) * 1000.0;
    return {
      iterations: ITERS,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(meanUs.toFixed(4)),
      checksum,
    };
  }
}

/**
 * Runtime cognitive module integrating Dynamic Schrödinger Bridge
 * Entropic Diffusion Matching into Logic-Octopus with zero-allocation slabs
 * and deterministic zero-fill teardown.
 */
export class SchrodingerBridgeEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGSB(2026741);
    this.solver = new FlatSchrodingerBridgeSolver(128, 19, 13, 16);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKLFwd = 0.0;
    this.lastKLRev = 0.0;
    this.lastKLGap = 0.0;
    this.lastLobeSplit = 0.0;
    this.lastSBCapturePct = 0.0;
    this.lastWorkGain = 0.0;
  }

  evaluateGaussianOUParity(opts = {}) {
    const r = this.solver.solve1DOUGaussianBridge(
      opts.nGrid ?? DEFAULT_SB_OU_SPEC.nGrid,
      opts.gamma ?? DEFAULT_SB_OU_SPEC.gamma,
      opts.epsilon ?? DEFAULT_SB_OU_SPEC.epsilon,
      opts.horizonT ?? DEFAULT_SB_OU_SPEC.horizonT,
      opts.mA ?? DEFAULT_SB_OU_SPEC.mA,
      opts.sigA ?? DEFAULT_SB_OU_SPEC.sigA,
      opts.mB ?? DEFAULT_SB_OU_SPEC.mB,
      opts.sigB ?? DEFAULT_SB_OU_SPEC.sigB,
      opts.sinkhornIters ?? 120
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.nGrid;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[6] = r.klRelErrPct;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateDrivenCurlBridge(opts = {}) {
    const spec = {
      barrierH: opts.barrierH ?? DEFAULT_SB_CURL_SPEC.barrierH,
      ky: opts.ky ?? DEFAULT_SB_CURL_SPEC.ky,
      omegaX: opts.omegaX ?? DEFAULT_SB_CURL_SPEC.omegaX,
      omegaRot: opts.omegaRot ?? DEFAULT_SB_CURL_SPEC.omegaRot,
      gammaAsym: opts.gammaAsym ?? DEFAULT_SB_CURL_SPEC.gammaAsym,
    };
    const epsilon = opts.epsilon ?? DEFAULT_SB_CURL_SPEC.epsilon;
    const horizonT = opts.horizonT ?? DEFAULT_SB_CURL_SPEC.horizonT;
    const sinkhornIters = opts.sinkhornIters ?? 70;

    const fwd = this.solver.solve2DBridge(spec, epsilon, horizonT, -1.0, 0.0, 1.0, 0.0, 0.20, sinkhornIters, true);

    this.rng.reset(opts.seed ?? 741001);
    const rhoMidFwd = this.solver.rhoSlices[this.solver.nSteps >> 1];
    const cdfMid = this.solver.lseScratch;
    let accCdf = 0.0;
    for (let i = 0; i < this.solver.nNodes2D; i++) {
      accCdf += rhoMidFwd[i];
      cdfMid[i] = accCdf;
    }
    for (let s = 0; s < 1024; s++) {
      this.solver.priorSamples[s] = (this.rng.nextUniform() - 0.5) * 2.2;
      const u = this.rng.nextUniform();
      let idx = 0;
      while (idx < this.solver.nNodes2D - 1 && cdfMid[idx] < u) idx++;
      this.solver.postSamples[s] = this.solver.nodeY[idx] + (this.rng.nextUniform() - 0.5) * 0.04;
    }
    const hPrior = differentialEntropyHistSB(this.solver.priorSamples, 1024, -1.2, 1.2, 24, this.solver.histScratch);
    const hPost = differentialEntropyHistSB(this.solver.postSamples, 1024, -1.2, 1.2, 24, this.solver.histScratch);
    const deltaEntropyBits = hPost - hPrior;

    const rev = this.solver.solve2DBridge(spec, epsilon, horizonT, 1.0, 0.0, -1.0, 0.0, 0.20, sinkhornIters, false);
    this.solver.solve2DBridge(spec, epsilon, horizonT, -1.0, 0.0, 1.0, 0.0, 0.20, sinkhornIters, false);

    const klGap = rev.klAction - fwd.klAction;
    const lobeSplit = fwd.yMidMean - rev.yMidMean;

    this.totalEvaluations++;
    this.lastKLFwd = Number(fwd.klAction.toFixed(4));
    this.lastKLRev = Number(rev.klAction.toFixed(4));
    this.lastKLGap = Number(klGap.toFixed(4));
    this.lastLobeSplit = Number(lobeSplit.toFixed(3));
    this.lastDeltaEntropyBits = Number(deltaEntropyBits.toFixed(4));
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + deltaEntropyBits * 0.16)).toFixed(4));

    this.solver.metaInts[1] = this.solver.nNodes2D;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = fwd.klAction;
    this.solver.metaScalars[1] = rev.klAction;
    this.solver.metaScalars[2] = klGap;
    this.solver.metaScalars[3] = lobeSplit;
    this.solver.metaScalars[4] = deltaEntropyBits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Schrodinger Bridge] KL_AB=${this.lastKLFwd}, KL_BA=${this.lastKLRev}, LobeSplit=${this.lastLobeSplit}, dH=${this.lastDeltaEntropyBits}b`,
      });
    }

    return {
      valid: true,
      nNodes2D: this.solver.nNodes2D,
      marginalDefectFwd: fwd.marginalDefect,
      marginalDefectRev: rev.marginalDefect,
      klFwd: this.lastKLFwd,
      klRev: this.lastKLRev,
      klGap: this.lastKLGap,
      yMeanFwd: Number(fwd.yMidMean.toFixed(3)),
      yMeanRev: Number(rev.yMidMean.toFixed(3)),
      lobeSplit: this.lastLobeSplit,
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  benchmarkDoobControlAB(opts = {}) {
    const spec = {
      barrierH: opts.barrierH ?? DEFAULT_SB_CURL_SPEC.barrierH,
      ky: opts.ky ?? DEFAULT_SB_CURL_SPEC.ky,
      omegaX: opts.omegaX ?? DEFAULT_SB_CURL_SPEC.omegaX,
      omegaRot: opts.omegaRot ?? DEFAULT_SB_CURL_SPEC.omegaRot,
      gammaAsym: opts.gammaAsym ?? DEFAULT_SB_CURL_SPEC.gammaAsym,
    };
    const epsilon = opts.epsilon ?? DEFAULT_SB_CURL_SPEC.epsilon;
    const horizonT = opts.horizonT ?? DEFAULT_SB_CURL_SPEC.horizonT;
    if (!this.solver._bridgeReady) {
      this.solver.solve2DBridge(spec, epsilon, horizonT, -1.0, 0.0, 1.0, 0.0, 0.20, 70, true);
    }
    const abRng = new DeterministicRNGSB(opts.seed ?? 7412026);
    const res = this.solver.simulateEnsembleAB(
      abRng,
      spec,
      epsilon,
      horizonT,
      opts.nTraj ?? 600,
      opts.subStepsPerSlice ?? 4
    );
    this.totalEvaluations++;
    this.lastSBCapturePct = res.sbCapturePct;
    this.lastWorkGain = res.workGain;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[7] = res.sbCapturePct;
    this.solver.metaScalars[8] = res.workGain;
    return { valid: true, ...res, syncStallMs: 0.0 };
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validMu = new Float64Array(24).fill(1.0 / 24);
      const badNegMu = new Float64Array(24).fill(1.0 / 24);
      badNegMu[3] = -0.1;
      const unnormNu = new Float64Array(24).fill(0.08);
      const nanMu = new Float64Array(24).fill(1.0 / 24);
      nanMu[5] = Number.NaN;
      const probe = { nGrid: 24, epsilon: 0.55, horizonT: 1.6, muA: validMu, nuB: validMu, omegaX: 2.2 };
      for (let w = 0; w < 25; w++) validateSBSpec(probe);

      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.nGrid = 24;
        probe.epsilon = 0.55;
        probe.horizonT = 1.6;
        probe.muA = validMu;
        probe.nuB = validMu;
        probe.omegaX = 2.2;
        this.solver.priorSamples[i] = (i % 5) * 0.4 - 0.8;

        if (i % 5 === 0) probe.nGrid = 4;
        else if (i % 5 === 1) probe.epsilon = i % 10 === 1 ? 0.0 : -0.3;
        else if (i % 5 === 2) probe.horizonT = -0.5;
        else if (i % 5 === 3) probe.muA = badNegMu;
        else probe.nuB = i % 10 === 4 ? unnormNu : nanMu;

        const check = validateSBSpec(probe);
        if (!check.valid) {
          vetoes++;
          this.solver.postSamples[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropyHistSB(this.solver.postSamples, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropyHistSB(this.solver.priorSamples, N, -1.0, 1.0, 16, this.solver.histScratch);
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

    const check = validateSBSpec(opts);
    if (!check.valid) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: check.reason,
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  benchmarkSpeed50k() {
    return this.solver.benchmarkSpeed50k();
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
    this.lastKLFwd = 0.0;
    this.lastKLRev = 0.0;
    this.lastKLGap = 0.0;
    this.lastLobeSplit = 0.0;
    this.lastSBCapturePct = 0.0;
    this.lastWorkGain = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const schrodingerBridgeEngine = new SchrodingerBridgeEngine();
export const sbEngine = schrodingerBridgeEngine;
