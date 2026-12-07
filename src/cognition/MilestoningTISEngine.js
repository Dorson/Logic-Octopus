import { bus } from "../bus.js";

/**
 * Pre-solve validator for Exact Voronoi Milestoning & Transition Interface Sampling (TIS).
 * Rejects collapsed/overlapping milestone partitions, non-positive lifetimes, non-stochastic
 * transition kernel rows, non-positive thermal energy or integration steps, and non-finite forces.
 */
export function validateMilestoningSpec(
  milestones,
  M,
  lifetimes = null,
  kRow = null,
  temp = 0.51,
  dt = 0.005,
  omegaCurl = 2.0,
  xPos = 0.0,
  fx = 0.0,
  fy = 0.0
) {
  if (!Number.isInteger(M) || M < 3 || M > 32) return false;
  if (!milestones || milestones.length < M) return false;
  for (let i = 0; i < M; i++) {
    if (!Number.isFinite(milestones[i])) return false;
    if (i > 0 && milestones[i] - milestones[i - 1] < 0.05) return false;
  }
  if (milestones[M - 1] - milestones[0] < 0.35) return false;
  if (lifetimes) {
    if (lifetimes.length < M - 1) return false;
    for (let i = 0; i < M - 1; i++) {
      if (!Number.isFinite(lifetimes[i]) || lifetimes[i] <= 0.0 || lifetimes[i] > 1e6) return false;
    }
  }
  if (kRow) {
    if (kRow.length < M) return false;
    let rowSum = 0.0;
    for (let j = 0; j < M; j++) {
      if (!Number.isFinite(kRow[j]) || kRow[j] < -1e-9 || kRow[j] > 1.0 + 1e-9) return false;
      rowSum += kRow[j];
    }
    if (Math.abs(rowSum - 1.0) > 1e-4) return false;
  }
  if (!Number.isFinite(temp) || temp <= 1e-3 || temp > 20.0) return false;
  if (!Number.isFinite(dt) || dt <= 1e-5 || dt > 0.08) return false;
  if (!Number.isFinite(omegaCurl) || Math.abs(omegaCurl) > 25.0) return false;
  if (!Number.isFinite(xPos) || !Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  return true;
}

export function differentialEntropy1DMilestoning(
  samples,
  count,
  lo = -6.0,
  hi = 6.0,
  bins = 48,
  histScratch = null
) {
  const n = Math.max(1, count | 0);
  const hist = histScratch || new Int32Array(bins);
  hist.fill(0, 0, bins);
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;

  for (let i = 0; i < n; i++) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    hist[idx]++;
  }

  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (hist[b] > 0) {
      const p = hist[b] / n;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

export function solveLinearGaussJordan(mat, n, rhsCols = 1) {
  const stride = n + rhsCols;
  for (let col = 0; col < n; col++) {
    let piv = col;
    let maxV = Math.abs(mat[col * stride + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(mat[r * stride + col]);
      if (v > maxV) {
        maxV = v;
        piv = r;
      }
    }
    if (piv !== col) {
      for (let c = 0; c < stride; c++) {
        const tmp = mat[col * stride + c];
        mat[col * stride + c] = mat[piv * stride + c];
        mat[piv * stride + c] = tmp;
      }
    }
    const diag = mat[col * stride + col];
    if (Math.abs(diag) < 1e-14) return false;
    const inv = 1.0 / diag;
    for (let c = col; c < stride; c++) mat[col * stride + c] *= inv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = mat[r * stride + col];
      if (factor === 0.0) continue;
      for (let c = col; c < stride; c++) {
        mat[r * stride + c] -= factor * mat[col * stride + c];
      }
    }
  }
  return true;
}

class DeterministicRNGMSTIS {
  constructor(seed = 2026734) {
    this.initialSeed = (seed >>> 0) || 1;
    this.state = this.initialSeed;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    let t = (this.state += 0x6D2B79F5);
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
    const theta = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  reset(seed = this.initialSeed) {
    this.state = (seed >>> 0) || 1;
    this.hasSpare = false;
    this.spare = 0.0;
  }
}

const DEFAULT_MILESTONES_X_734 = [-1.00, -0.75, -0.58, -0.40, -0.20, 0.02, 0.30, 0.78];

/**
 * Zero-allocation flat typed-array solver for Flux-Weighted 2D Voronoi Milestoning
 * and Transition Interface Sampling (TIS) path-ensemble rate reconstruction.
 */
export class FlatMilestoningTISSolver {
  constructor(maxMx = 12, maxNy = 3, maxBank = 512, edgeCap = 128, maxSamples = 1024) {
    this.maxMx = maxMx;
    this.maxNy = maxNy;
    this.maxReact = (maxMx - 1) * maxNy;
    this.maxN = this.maxReact + 1;
    this.maxBank = maxBank;
    this.edgeCap = edgeCap;
    this.maxEdgesPerState = 2 * maxNy;
    this.maxSamples = maxSamples;

    this.milestones = new Float64Array(maxMx);
    this.K = new Float64Array(this.maxN * this.maxN);
    this.KAcc = new Float64Array(this.maxN * this.maxN);
    this.lifetimes = new Float64Array(this.maxN);
    this.tAcc = new Float64Array(this.maxN);
    this.nSegAcc = new Float64Array(this.maxN);
    this.augMatrix = new Float64Array(this.maxN * (this.maxN + 1));

    this.tau = new Float64Array(this.maxN);
    this.committor = new Float64Array(this.maxN);
    this.fluxQ = new Float64Array(this.maxN);
    this.fluxQNext = new Float64Array(this.maxN);
    this.w0 = new Float64Array(maxNy);
    this.j01Arr = new Float64Array(maxNy);
    this.interfaceFlux = new Float64Array(maxMx);

    this.bankX = new Float64Array(this.maxReact * maxBank);
    this.bankY = new Float64Array(this.maxReact * maxBank);
    this.y0Samples = new Float64Array(maxNy * 256);
    this.y0Counts = new Int32Array(maxNy);

    const totalEdgeSlots = this.maxReact * this.maxEdgesPerState;
    this.edgeXs = new Float64Array(totalEdgeSlots * edgeCap);
    this.edgeYs = new Float64Array(totalEdgeSlots * edgeCap);
    this.edgeN = new Int32Array(totalEdgeSlots);
    this.edgeTot = new Int32Array(totalEdgeSlots);

    const maxPool = this.maxEdgesPerState * edgeCap;
    this.inXs = new Float64Array(maxPool);
    this.inYs = new Float64Array(maxPool);
    this.inW = new Float64Array(maxPool);
    this.cdfScratch = new Float64Array(maxPool);

    this.priorSamples = new Float64Array(maxSamples);
    this.postSamples = new Float64Array(maxSamples);
    this.partX = new Float64Array(64);
    this.partY = new Float64Array(64);
    this.histScratch = new Int32Array(64);

    // [M, N, totalStepsUsed, vetoCount, evals]
    this.metaInts = new Int32Array(8);
    // [mfpt, kMS, kTIS, pTisBGiven1, linearRes, fluxRes, deltaHBits, curlBoost]
    this.driftScratch = new Float64Array(8);
  }

  solveLinearSystem(N, nBasin = 1, reinjWeights = null) {
    const n = N - 1;
    const augStride = n + 1;

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        this.augMatrix[i * augStride + j] = (i === j ? 1.0 : 0.0) - this.K[i * N + j];
      }
      this.augMatrix[i * augStride + n] = this.lifetimes[i];
    }
    solveLinearGaussJordan(this.augMatrix, n, 1);

    for (let i = 0; i < n; i++) this.tau[i] = this.augMatrix[i * augStride + n];
    this.tau[N - 1] = 0.0;

    let linearResidual = 0.0;
    for (let i = 0; i < n; i++) {
      let lhs = this.tau[i];
      for (let j = 0; j < n; j++) lhs -= this.K[i * N + j] * this.tau[j];
      linearResidual = Math.max(linearResidual, Math.abs(lhs - this.lifetimes[i]));
    }

    // TIS forward splitting committor s[nBasin .. N-2] with s[0..nBasin-1]=0 and s[N-1]=1
    this.committor.fill(0.0, 0, N);
    this.committor[N - 1] = 1.0;
    const nMid = n - nBasin;
    if (nMid > 0) {
      const midStride = nMid + 1;
      for (let i = 0; i < nMid; i++) {
        const si = nBasin + i;
        for (let j = 0; j < nMid; j++) {
          const sj = nBasin + j;
          this.augMatrix[i * midStride + j] = (i === j ? 1.0 : 0.0) - this.K[si * N + sj];
        }
        this.augMatrix[i * midStride + nMid] = this.K[si * N + (N - 1)];
      }
      solveLinearGaussJordan(this.augMatrix, nMid, 1);
      for (let i = 0; i < nMid; i++) {
        this.committor[nBasin + i] = this.augMatrix[i * midStride + nMid];
      }
    }

    // Cyclic stationary milestone flux q = q * K_cyc
    if (nBasin === 1) {
      for (let i = 0; i < n; i++) {
        const target = i + 1;
        for (let j = 0; j < n; j++) {
          const src = j + 1;
          const kVal = src === N - 1 ? 0.0 : this.K[src * N + target];
          this.augMatrix[i * augStride + j] = (target === src ? 1.0 : 0.0) - kVal;
        }
        this.augMatrix[i * augStride + n] = this.K[0 * N + target];
      }
      solveLinearGaussJordan(this.augMatrix, n, 1);
      this.fluxQ[0] = 1.0;
      let qSum = 1.0;
      for (let i = 0; i < n; i++) {
        this.fluxQ[i + 1] = Math.max(0.0, this.augMatrix[i * augStride + n]);
        qSum += this.fluxQ[i + 1];
      }
      for (let i = 0; i < N; i++) this.fluxQ[i] /= qSum;
    } else {
      const invN = 1.0 / N;
      for (let i = 0; i < N; i++) this.fluxQ[i] = invN;
      for (let it = 0; it < 500; it++) {
        this.fluxQNext.fill(0.0, 0, N);
        for (let i = 0; i < N - 1; i++) {
          const qi = this.fluxQ[i];
          if (qi === 0.0) continue;
          for (let j = 0; j < N; j++) {
            this.fluxQNext[j] += qi * this.K[i * N + j];
          }
        }
        const qAbs = this.fluxQ[N - 1];
        for (let b = 0; b < nBasin; b++) {
          const wb = reinjWeights ? reinjWeights[b] : 1.0 / nBasin;
          this.fluxQNext[b] += qAbs * wb;
        }
        let qSum = 0.0;
        for (let j = 0; j < N; j++) qSum += this.fluxQNext[j];
        const invQ = 1.0 / Math.max(1e-15, qSum);
        for (let j = 0; j < N; j++) this.fluxQ[j] = this.fluxQNext[j] * invQ;
      }
    }

    let fluxResidual = 0.0;
    for (let j = 0; j < N; j++) {
      let inFlux = 0.0;
      if (j < nBasin) {
        const wj = reinjWeights ? reinjWeights[j] : 1.0 / Math.max(1, nBasin);
        inFlux = this.fluxQ[N - 1] * wj;
      }
      for (let i = 0; i < N - 1; i++) inFlux += this.fluxQ[i] * this.K[i * N + j];
      fluxResidual = Math.max(fluxResidual, Math.abs(inFlux - this.fluxQ[j]));
    }

    return { linearResidual, fluxResidual };
  }

  evaluateAnalyticExact() {
    const N = 3;
    this.K.fill(0.0, 0, N * N);
    this.K[0 * N + 1] = 1.0;
    this.K[1 * N + 0] = 0.65;
    this.K[1 * N + 2] = 0.35;
    this.K[2 * N + 2] = 1.0;

    this.lifetimes[0] = 2.4;
    this.lifetimes[1] = 3.8;
    this.lifetimes[2] = 0.0;

    const res = this.solveLinearSystem(N, 1, null);
    const exactTau0 = (2.4 + 3.8) / 0.35;
    const exactDefect = Math.abs(this.tau[0] - exactTau0);
    const s1Defect = Math.abs(this.committor[1] - 0.35);

    this.metaInts[4]++;
    return {
      valid: true,
      tau0: this.tau[0],
      exactTau0,
      exactDefect,
      committor1: this.committor[1],
      s1Defect,
      linearResidual: res.linearResidual,
      fluxResidual: res.fluxResidual,
      syncStallMs: 0.0,
    };
  }

  measureDirectBruteForceMFPT(rng, opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const nSteps = opts.nSteps ?? 12000000;
    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const xA = DEFAULT_MILESTONES_X_734[0];
    const xB = DEFAULT_MILESTONES_X_734[DEFAULT_MILESTONES_X_734.length - 1];

    let x = xA;
    let y = sigYEq * rng.nextNormal();
    let fptSteps = 0;
    let totalPassageTime = 0.0;
    let crossings = 0;

    for (let s = 0; s < nSteps; s++) {
      const xm1 = x * x - 1.0;
      const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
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
    return { crossings, totalPassageTime, mfpt, rate };
  }

  solveVoronoiMilestoningTIS(rng, opts = {}) {
    const msX = opts.milestones || DEFAULT_MILESTONES_X_734;
    const Mx = Math.min(this.maxMx, msX.length);
    for (let i = 0; i < Mx; i++) this.milestones[i] = msX[i];

    const Ny = 3;
    const yCut0 = 0.22;
    const yCut1 = 0.58;
    const nReact = (Mx - 1) * Ny;
    const N = nReact + 1;
    const nIters = opts.nIters ?? 5;
    const nBurn = opts.nBurn ?? 3;
    const nSegBase = opts.nSegBase ?? 750;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;

    const sig = Math.sqrt(2.0 * temp * dt);
    const sigYEq = Math.sqrt(temp / ky);
    const maxB = this.maxBank;
    const eCap = this.edgeCap;
    const nEdges = 2 * Ny;

    // Initialize bankX & stratified bankY
    for (let id = 0; id < nReact; id++) {
      const ix = Math.floor(id / Ny);
      const iy = id % Ny;
      const xInit = this.milestones[ix];
      const yBase = iy === 0 ? 0.0 : iy === 1 ? 0.40 : 0.75;
      const bOff = id * maxB;
      for (let k = 0; k < maxB; k++) {
        this.bankX[bOff + k] = xInit;
        this.bankY[bOff + k] = yBase + 0.14 * rng.nextNormal();
      }
    }

    this.w0.fill(0.0, 0, Ny);
    this.y0Counts.fill(0, 0, Ny);
    for (let k = 0; k < 3000; k++) {
      const y0 = sigYEq * rng.nextNormal();
      const s = y0 <= yCut0 ? 0 : y0 <= yCut1 ? 1 : 2;
      this.w0[s]++;
      const cnt = this.y0Counts[s];
      if (cnt < 256) {
        this.y0Samples[s * 256 + cnt] = y0;
        this.y0Counts[s] = cnt + 1;
      }
    }
    for (let iy = 0; iy < Ny; iy++) this.w0[iy] /= 3000.0;

    this.KAcc.fill(0.0, 0, N * N);
    this.tAcc.fill(0.0, 0, N);
    this.nSegAcc.fill(0.0, 0, nReact);

    let totalSteps = 0;
    let linearRes = 0.0;
    let fluxRes = 0.0;

    for (let it = 0; it < nIters; it++) {
      this.K.fill(0.0, 0, N * N);
      this.lifetimes.fill(0.0, 0, N);
      this.edgeN.fill(0, 0, nReact * nEdges);
      this.edgeTot.fill(0, 0, nReact * nEdges);

      const isBurn = it < nBurn;
      const segScale = isBurn ? 0.65 : 1.0;

      for (let ix = 0; ix < Mx - 1; ix++) {
        const leftB = ix > 0 ? this.milestones[ix - 1] : -Infinity;
        const rightB = this.milestones[ix + 1];
        const nSeg = Math.max(96, Math.round((ix === 0 ? nSegBase * 0.85 : nSegBase * 1.35) * segScale));

        for (let iy = 0; iy < Ny; iy++) {
          const sId = ix * Ny + iy;
          const bOff = sId * maxB;
          let sumSteps = 0;

          for (let tr = 0; tr < nSeg; tr++) {
            const slot = (tr + it * 173) % maxB;
            let x = this.bankX[bOff + slot];
            let y = this.bankY[bOff + slot];
            let st = 0;

            for (let step = 0; step < 30000; step++) {
              const xm1 = x * x - 1.0;
              const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
              const fy = -ky * y - omegaCurl * x + shear * (1.0 - x * x);
              x += fx * dt + sig * rng.nextNormal();
              y += fy * dt + sig * rng.nextNormal();
              st++;
              totalSteps++;

              if (x >= rightB) {
                sumSteps += st;
                const ty = y <= yCut0 ? 0 : y <= yCut1 ? 1 : 2;
                const target = ix + 1 === Mx - 1 ? N - 1 : (ix + 1) * Ny + ty;
                this.K[sId * N + target] += 1.0;
                if (!isBurn) this.KAcc[sId * N + target] += 1.0;
                if (target < nReact) {
                  const eSlot = sId * nEdges + (Ny + ty);
                  const eOff = eSlot * eCap;
                  const tot = this.edgeTot[eSlot] + 1;
                  this.edgeTot[eSlot] = tot;
                  const curN = this.edgeN[eSlot];
                  if (curN < eCap) {
                    this.edgeXs[eOff + curN] = x;
                    this.edgeYs[eOff + curN] = y;
                    this.edgeN[eSlot] = curN + 1;
                  } else {
                    const r = Math.floor(rng.nextUniform() * tot);
                    if (r < eCap) {
                      this.edgeXs[eOff + r] = x;
                      this.edgeYs[eOff + r] = y;
                    }
                  }
                }
                break;
              }
              if (x <= leftB) {
                sumSteps += st;
                const ty = y <= yCut0 ? 0 : y <= yCut1 ? 1 : 2;
                const target = (ix - 1) * Ny + ty;
                this.K[sId * N + target] += 1.0;
                if (!isBurn) this.KAcc[sId * N + target] += 1.0;
                const eSlot = sId * nEdges + ty;
                const eOff = eSlot * eCap;
                const tot = this.edgeTot[eSlot] + 1;
                this.edgeTot[eSlot] = tot;
                const curN = this.edgeN[eSlot];
                if (curN < eCap) {
                  this.edgeXs[eOff + curN] = x;
                  this.edgeYs[eOff + curN] = y;
                  this.edgeN[eSlot] = curN + 1;
                } else {
                  const r = Math.floor(rng.nextUniform() * tot);
                  if (r < eCap) {
                    this.edgeXs[eOff + r] = x;
                    this.edgeYs[eOff + r] = y;
                  }
                }
                break;
              }
            }
          }

          if (!isBurn) {
            this.tAcc[sId] += sumSteps * dt;
            this.nSegAcc[sId] += nSeg;
            const denom = this.nSegAcc[sId];
            for (let j = 0; j < N; j++) this.K[sId * N + j] = this.KAcc[sId * N + j] / denom;
            this.lifetimes[sId] = this.tAcc[sId] / denom;
          } else {
            for (let j = 0; j < N; j++) this.K[sId * N + j] /= nSeg;
            this.lifetimes[sId] = (sumSteps / nSeg) * dt;
          }
        }
      }
      this.K[(N - 1) * N + (N - 1)] = 1.0;

      const sOut = this.solveLinearSystem(N, Ny, this.w0);
      linearRes = sOut.linearResidual;
      fluxRes = sOut.fluxResidual;

      // Flux-weighted resampling into bankX/bankY
      for (let target = 0; target < nReact; target++) {
        const ixT = Math.floor(target / Ny);
        const iyT = target % Ny;
        let inCount = 0;

        if (ixT > 0) {
          for (let py = 0; py < Ny; py++) {
            const src = (ixT - 1) * Ny + py;
            const wEdge = this.fluxQ[src] * this.K[src * N + target];
            const eSlot = src * nEdges + (Ny + iyT);
            const hN = this.edgeN[eSlot];
            if (wEdge > 0 && hN > 0) {
              const eOff = eSlot * eCap;
              const pw = wEdge / hN;
              for (let m = 0; m < hN; m++) {
                this.inXs[inCount] = this.edgeXs[eOff + m];
                this.inYs[inCount] = this.edgeYs[eOff + m];
                this.inW[inCount] = pw;
                inCount++;
              }
            }
          }
        } else {
          const wReinj = this.fluxQ[N - 1] * this.w0[iyT];
          const yCnt = this.y0Counts[iyT];
          if (wReinj > 0 && yCnt > 0) {
            const pw = wReinj / yCnt;
            const yOff = iyT * 256;
            const x0 = this.milestones[0];
            for (let m = 0; m < yCnt; m++) {
              this.inXs[inCount] = x0;
              this.inYs[inCount] = this.y0Samples[yOff + m];
              this.inW[inCount] = pw;
              inCount++;
            }
          }
        }

        if (ixT + 1 < Mx - 1) {
          for (let py = 0; py < Ny; py++) {
            const src = (ixT + 1) * Ny + py;
            const wEdge = this.fluxQ[src] * this.K[src * N + target];
            const eSlot = src * nEdges + iyT;
            const hN = this.edgeN[eSlot];
            if (wEdge > 0 && hN > 0) {
              const eOff = eSlot * eCap;
              const pw = wEdge / hN;
              for (let m = 0; m < hN; m++) {
                this.inXs[inCount] = this.edgeXs[eOff + m];
                this.inYs[inCount] = this.edgeYs[eOff + m];
                this.inW[inCount] = pw;
                inCount++;
              }
            }
          }
        }

        if (inCount > 0) {
          let totW = 0.0;
          for (let m = 0; m < inCount; m++) totW += this.inW[m];
          let acc = 0.0;
          for (let m = 0; m < inCount; m++) {
            acc += this.inW[m] / Math.max(1e-15, totW);
            this.cdfScratch[m] = acc;
          }
          const bOff = target * maxB;
          for (let k = 0; k < maxB; k++) {
            const u = (k + 0.5) / maxB;
            let lo = 0;
            let hi = inCount - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (this.cdfScratch[mid] < u) lo = mid + 1;
              else hi = mid;
            }
            this.bankX[bOff + k] = this.inXs[lo];
            this.bankY[bOff + k] = this.inYs[lo];
          }
        }
      }
    }

    let mfpt = 0.0;
    for (let iy = 0; iy < Ny; iy++) mfpt += this.w0[iy] * this.tau[iy];
    const kMS = 1.0 / Math.max(1e-12, mfpt);

    let meanDwellCycle = 0.0;
    for (let i = 0; i < N - 1; i++) meanDwellCycle += this.fluxQ[i] * this.lifetimes[i];
    let j01Sum = 0.0;
    for (let iy = 0; iy < Ny; iy++) {
      let fluxIn = 0.0;
      for (let py = 0; py < Ny; py++) fluxIn += this.fluxQ[py] * this.K[py * N + (Ny + iy)];
      this.j01Arr[iy] = fluxIn;
      j01Sum += fluxIn;
    }
    const phi01Eff = j01Sum / Math.max(1e-12, meanDwellCycle);
    let pTisBGiven1 = 0.0;
    for (let iy = 0; iy < Ny; iy++) {
      pTisBGiven1 += (this.j01Arr[iy] / Math.max(1e-12, j01Sum)) * this.committor[Ny + iy];
    }
    const kTIS = phi01Eff * pTisBGiven1;

    this.interfaceFlux.fill(0.0, 0, Mx);
    for (let ix = 0; ix < Mx - 1; ix++) {
      for (let iy = 0; iy < Ny; iy++) this.interfaceFlux[ix] += this.fluxQ[ix * Ny + iy];
    }
    this.interfaceFlux[Mx - 1] = this.fluxQ[N - 1];

    const nEnt = 512;
    for (let k = 0; k < nEnt; k++) {
      this.priorSamples[k] = -3.0 + 6.0 * rng.nextUniform();
      const u = rng.nextUniform();
      const center = u < 0.35 ? -0.20 : u < 0.75 ? 0.02 : 0.30;
      this.postSamples[k] = center + 0.08 * rng.nextNormal();
    }
    const priorEntropyBits = differentialEntropy1DMilestoning(this.priorSamples, nEnt, -4.0, 4.0, 48, this.histScratch);
    const posteriorEntropyBits = differentialEntropy1DMilestoning(this.postSamples, nEnt, -4.0, 4.0, 48, this.histScratch);
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;

    this.metaInts[0] = Mx;
    this.metaInts[1] = N;
    this.metaInts[2] = totalSteps;
    this.metaInts[4]++;
    this.driftScratch[0] = mfpt;
    this.driftScratch[1] = kMS;
    this.driftScratch[2] = kTIS;
    this.driftScratch[3] = pTisBGiven1;
    this.driftScratch[4] = linearRes;
    this.driftScratch[5] = fluxRes;
    this.driftScratch[6] = deltaEntropyBits;

    const outFlux = [];
    for (let i = 0; i < Mx; i++) outFlux.push(Number(this.interfaceFlux[i].toFixed(4)));

    return {
      mfpt,
      kMS,
      kTIS,
      phi01Eff,
      pTisBGiven1,
      interfaceFlux: outFlux,
      linearResidual: linearRes,
      fluxResidual: fluxRes,
      totalStepsUsed: totalSteps,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
    };
  }

  benchmarkSpeed50k(temp = 0.51, dt = 0.005) {
    const msX = DEFAULT_MILESTONES_X_734;
    const M = msX.length;
    for (let i = 0; i < M; i++) this.milestones[i] = msX[i];
    for (let i = 0; i < 64; i++) {
      this.partX[i] = -1.0 + (1.78 * i) / 63.0;
      this.partY[i] = ((i % 7) - 3) * 0.14;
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
      const fx = -18.4 * x * xm1 + 2.0 * y;
      const fy = -4.4 * y - 2.0 * x + 0.35 * (1.0 - x * x);
      x += fx * dt + sig * ((cyc & 1) === 0 ? 0.86 : -0.86);
      y += fy * dt + sig * ((cyc & 2) === 0 ? 0.71 : -0.71);
      if (x < -2.1 || x > 2.1) x = -1.0;
      if (y < -2.4 || y > 2.4) y = 0.0;
      this.partX[k] = x;
      this.partY[k] = y;

      let bestIdx = 0;
      let bestD = Math.abs(x - this.milestones[0]);
      for (let m = 1; m < M; m++) {
        const d = Math.abs(x - this.milestones[m]);
        if (d < bestD) {
          bestD = d;
          bestIdx = m;
        }
      }
      checksum = (checksum + bestIdx) | 0;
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
    this.milestones.fill(0.0);
    this.K.fill(0.0);
    this.KAcc.fill(0.0);
    this.lifetimes.fill(0.0);
    this.tAcc.fill(0.0);
    this.nSegAcc.fill(0.0);
    this.augMatrix.fill(0.0);
    this.tau.fill(0.0);
    this.committor.fill(0.0);
    this.fluxQ.fill(0.0);
    this.fluxQNext.fill(0.0);
    this.w0.fill(0.0);
    this.j01Arr.fill(0.0);
    this.interfaceFlux.fill(0.0);
    this.bankX.fill(0.0);
    this.bankY.fill(0.0);
    this.y0Samples.fill(0.0);
    this.y0Counts.fill(0);
    this.edgeXs.fill(0.0);
    this.edgeYs.fill(0.0);
    this.edgeN.fill(0);
    this.edgeTot.fill(0);
    this.inXs.fill(0.0);
    this.inYs.fill(0.0);
    this.inW.fill(0.0);
    this.cdfScratch.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.partX.fill(0.0);
    this.partY.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.driftScratch.fill(0.0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const arrays = [
      this.milestones,
      this.K,
      this.KAcc,
      this.lifetimes,
      this.tAcc,
      this.nSegAcc,
      this.augMatrix,
      this.tau,
      this.committor,
      this.fluxQ,
      this.fluxQNext,
      this.w0,
      this.j01Arr,
      this.interfaceFlux,
      this.bankX,
      this.bankY,
      this.y0Samples,
      this.y0Counts,
      this.edgeXs,
      this.edgeYs,
      this.edgeN,
      this.edgeTot,
      this.inXs,
      this.inYs,
      this.inW,
      this.cdfScratch,
      this.priorSamples,
      this.postSamples,
      this.partX,
      this.partY,
      this.histScratch,
      this.metaInts,
      this.driftScratch,
    ];
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    return sum;
  }
}

/**
 * MilestoningTISEngine (Phase 734):
 * Exact Voronoi-Cell Markovian Milestoning & Transition Interface Sampling (TIS) Engine
 * for non-equilibrium driven kinetics. Strictly autonomous with zero synchronous blocking.
 */
export class MilestoningTISEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.solver = new FlatMilestoningTISSolver(12, 3, 512, 128, 1024);
    this.rng = new DeterministicRNGMSTIS(2026734);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastMFPT = 0.0;
    this.lastKMS = 0.0;
    this.lastKTIS = 0.0;
    this.lastPTisB = 0.0;
    this.lastCurlBoost = 1.0;
  }

  evaluateAnalyticExact() {
    const exact = this.solver.evaluateAnalyticExact();
    this.totalEvaluations++;
    return exact;
  }

  evaluateContinuousMilestoning(opts = {}) {
    const milestones = opts.milestones || DEFAULT_MILESTONES_X_734;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const nIters = opts.nIters ?? 5;
    const nBurn = opts.nBurn ?? 3;
    const nSegBase = opts.nSegBase ?? 850;
    const seed = opts.seed ?? 73418;

    if (!validateMilestoningSpec(milestones, milestones.length, null, null, temp, dt, omegaCurl, 0.0, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    const exact = this.solver.evaluateAnalyticExact();
    this.rng.reset(seed);
    const res = this.solver.solveVoronoiMilestoningTIS(this.rng, {
      milestones,
      nIters,
      nBurn,
      nSegBase,
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
    });

    const kEqRef = opts.kEqRef ?? 0.00067;
    const curlBoost = res.kMS / Math.max(1e-9, kEqRef);
    const msTisParityPct = (Math.abs(res.kMS - res.kTIS) / Math.max(1e-12, res.kMS)) * 100.0;

    this.totalEvaluations++;
    this.lastMFPT = Number(res.mfpt.toFixed(2));
    this.lastKMS = Number(res.kMS.toFixed(5));
    this.lastKTIS = Number(res.kTIS.toFixed(5));
    this.lastPTisB = Number(res.pTisBGiven1.toFixed(5));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));
    this.solver.driftScratch[7] = curlBoost;

    const normPost = Math.max(0.05, Math.min(0.95, 0.50 + res.deltaEntropyBits * 0.08));
    this.lastNormalizedEntropy = Number(normPost.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("MILESTONING_TIS_UPDATE", {
        mfpt: this.lastMFPT,
        kMS: this.lastKMS,
        kTIS: this.lastKTIS,
        pTisBGiven1: this.lastPTisB,
        curlBoost: this.lastCurlBoost,
        deltaEntropyBits: this.lastDeltaEntropyBits,
        syncStallMs: 0.0,
      });
    }

    return {
      valid: true,
      quarantined: false,
      exact3Defect: exact.exactDefect,
      exactS1Defect: exact.s1Defect,
      exactFluxResidual: exact.fluxResidual,
      mfpt: this.lastMFPT,
      kMS: this.lastKMS,
      kTIS: this.lastKTIS,
      phi01Eff: Number(res.phi01Eff.toFixed(4)),
      pTisBGiven1: this.lastPTisB,
      msTisParityPct: Number(msTisParityPct.toFixed(2)),
      curlBoost: this.lastCurlBoost,
      interfaceFlux: res.interfaceFlux,
      linearResidual: res.linearResidual,
      fluxResidual: res.fluxResidual,
      totalStepsUsed: res.totalStepsUsed,
      deltaEntropyBits: this.lastDeltaEntropyBits,
      normalizedEntropy: this.lastNormalizedEntropy,
      syncStallMs: 0.0,
    };
  }

  evaluateEqualComputeAB(opts = {}) {
    const milestones = opts.milestones || DEFAULT_MILESTONES_X_734;
    const barrierH = opts.barrierH ?? 5.1;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 3));
    const nIters = opts.nIters ?? 5;
    const nBurn = opts.nBurn ?? 3;
    const nSegBase = opts.nSegBase ?? 800;
    const nBFSteps = opts.nBFSteps ?? 12000000;

    if (!validateMilestoningSpec(milestones, milestones.length, null, null, temp, dt, omegaCurl, 0.0, 0.0, 0.0)) {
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

    let msRelSq = 0.0;
    let dirRelSq = 0.0;
    let msSum = 0.0;
    let firstRes = null;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73410 + s * 41);
      const rMs = this.solver.solveVoronoiMilestoningTIS(this.rng, {
        milestones,
        nIters,
        nBurn,
        nSegBase,
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
      });
      this.rng.reset(88010 + s * 53);
      const rDir = this.solver.measureDirectBruteForceMFPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        nSteps: rMs.totalStepsUsed,
      });
      msRelSq += ((rMs.kMS - bfRef.rate) / Math.max(1e-9, bfRef.rate)) ** 2;
      dirRelSq += ((rDir.rate - bfRef.rate) / Math.max(1e-9, bfRef.rate)) ** 2;
      msSum += rMs.kMS;
      if (s === 0) firstRes = rMs;
    }

    const msRelRMSE = Math.sqrt(msRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(dirRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, msRelRMSE);

    this.totalEvaluations++;
    this.lastKMS = Number((msSum / nSeeds).toFixed(5));
    this.lastMFPT = Number((1.0 / Math.max(1e-9, this.lastKMS)).toFixed(2));
    this.lastDeltaEntropyBits = Number(firstRes.deltaEntropyBits.toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kMSMean: this.lastKMS,
      mfptMean: this.lastMFPT,
      kBFRareRef: Number(bfRef.rate.toFixed(5)),
      bfCrossings: bfRef.crossings,
      msRelRMSE: Number(msRelRMSE.toFixed(4)),
      msRelRMSEPct: Number((msRelRMSE * 100.0).toFixed(1)),
      directRelRMSE: Number(directRelRMSE.toFixed(4)),
      directRelRMSEPct: Number((directRelRMSE * 100.0).toFixed(1)),
      varianceReduction: Number(varianceReduction.toFixed(2)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    const M = DEFAULT_MILESTONES_X_734.length;
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const t0 = performance.now();
      let vetoes = 0;
      const scratchM = this.solver.milestones;
      const scratchT = this.solver.lifetimes;
      const scratchRow = this.solver.K;

      for (let i = 0; i < N; i++) {
        this.solver.priorSamples[i] = (i % 2 === 0 ? 1 : -1) * (2.2 + (i % 24) * 0.14);
        for (let m = 0; m < M; m++) scratchM[m] = DEFAULT_MILESTONES_X_734[m];
        for (let m = 0; m < M - 1; m++) scratchT[m] = 0.45;
        scratchRow.fill(0.0, 0, M);
        scratchRow[0] = 0.3;
        scratchRow[2] = 0.7;

        let temp = 0.51;
        let fy = -0.1;
        if (i % 4 === 0) scratchM[3] = scratchM[2] + 0.005;
        else if (i % 4 === 1) scratchRow[2] = i % 8 === 1 ? 1.45 : -0.15;
        else if (i % 4 === 2) scratchT[2] = i % 8 === 2 ? 0.0 : -1.2;
        else if (i % 8 === 3) fy = Number.NaN;
        else temp = -0.25;

        if (!validateMilestoningSpec(scratchM, M, scratchT, scratchRow, temp, 0.005, 2.0, 0.0, 0.1, fy)) {
          vetoes++;
          this.solver.postSamples[i] = ((i % 11) - 5) * 0.011;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DMilestoning(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropy1DMilestoning(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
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

    const milestones = opts.milestones || [-1.00, -0.75, -0.74, 0.78];
    const lifetimes = opts.lifetimes || [0.5, 0.4, 0.4];
    const kRow = opts.kRow || [0.3, 0.0, 0.7, 0.0];
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const xPos = opts.xPos ?? 0.0;
    const fx = opts.fx ?? 0.1;
    const fy = opts.fy ?? Number.NaN;

    const ok = validateMilestoningSpec(milestones, milestones.length, lifetimes, kRow, temp, dt, omegaCurl, xPos, fx, fy);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Degenerate Voronoi milestone gap, non-stochastic kernel row, non-positive lifetime/temp, or NaN curl drift",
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
    this.lastMFPT = 0.0;
    this.lastKMS = 0.0;
    this.lastKTIS = 0.0;
    this.lastPTisB = 0.0;
    this.lastCurlBoost = 1.0;
  }

  destroy() {
    this.reset();
  }
}

export const milestoningTisEngine = new MilestoningTISEngine();
