import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Markov State Model (MSM) trajectory swarms,
 * PCCA+ fuzzy coarse-graining, and driven 2D Langevin dynamics.
 */
class DeterministicRNGMSM {
  constructor(seed = 2026738) {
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

export const DEFAULT_MSM_CONFIG_738 = Object.freeze({
  nX: 15,
  nY: 2,
  nMicro: 30,
  nMacro: 2,
  xMin: -1.17,
  dxBin: 0.15,
  lagSteps: 18,
  trajLen: 46,
  skipSteps: 3,
  kUmb: 80.0,
  barrierH: 4.6,
  ky: 4.4,
  omegaCurl: 2.0,
  shear: 0.35,
  temp: 0.51,
  dt: 0.005,
});

const DEFAULT_TR_G1 = [800, 3200, 3200, 3200, 3200, 3200, 3200, 3200, 1400, 900, 500, 400, 400, 400, 400];
const DEFAULT_TR_G2 = [600, 2600, 2600, 2600, 2600, 2600, 2600, 2400, 900, 600, 300, 200, 200, 200, 200];

/**
 * Pre-solve structural invariant gate for MSM microstate/macrostate dimensions,
 * lag-time positivity, integration step size, row stochasticity, sink absence, and ergodicity.
 */
export function validateMSMSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { nMicro, nMacro, lagSteps, dt, T } = spec;
  if (!Number.isInteger(nMicro) || nMicro < 2 || nMicro > 512) {
    return { valid: false, reason: "invalid_nMicro" };
  }
  if (!Number.isInteger(nMacro) || nMacro < 2 || nMacro > nMicro) {
    return { valid: false, reason: "invalid_nMacro" };
  }
  if (!Number.isInteger(lagSteps) || lagSteps < 1 || lagSteps > 10000) {
    return { valid: false, reason: "invalid_lagSteps" };
  }
  if (!Number.isFinite(dt) || dt <= 1e-6 || dt > 5.0) {
    return { valid: false, reason: "invalid_dt" };
  }
  if (T) {
    if (T.length !== nMicro * nMicro) {
      return { valid: false, reason: "matrix_dim_mismatch" };
    }
    for (let i = 0; i < nMicro; i++) {
      let rowSum = 0.0;
      let colOut = 0.0;
      for (let j = 0; j < nMicro; j++) {
        const v = T[i * nMicro + j];
        if (!Number.isFinite(v) || v < -1e-12 || v > 1.0 + 1e-12) {
          return { valid: false, reason: "non_finite_or_negative_entry" };
        }
        rowSum += v;
        if (i !== j) colOut += v;
      }
      if (Math.abs(rowSum - 1.0) > 1e-4) {
        return { valid: false, reason: "non_stochastic_row" };
      }
      if (colOut < 1e-9) {
        return { valid: false, reason: "absorbing_reducible_sink" };
      }
    }
    const visited = new Uint8Array(nMicro);
    const q = new Int32Array(nMicro);
    let qHead = 0;
    let qTail = 0;
    visited[0] = 1;
    q[qTail++] = 0;
    while (qHead < qTail) {
      const u = q[qHead++];
      for (let v = 0; v < nMicro; v++) {
        if (visited[v] === 0 && T[u * nMicro + v] > 1e-10) {
          visited[v] = 1;
          q[qTail++] = v;
        }
      }
    }
    if (qTail < nMicro) {
      return { valid: false, reason: "disconnected_non_ergodic" };
    }
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropyHistMSM(values, count, minV = -1.5, maxV = 1.5, bins = 24, scratch = null) {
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

/**
 * Zero-allocation flat typed-array Markov State Model (MSM) & PCCA+ metastable
 * coarse-graining arena with deterministic zero-fill teardown.
 */
export class FlatMarkovStatePCCASolver {
  constructor(maxMicro = 36, maxMacro = 4, recCap = 64) {
    this.maxMicro = maxMicro;
    this.maxMacro = maxMacro;
    this.recCap = recCap;

    // Transition count & stochastic matrix slabs
    this.closedFormT = new Float64Array(6 * 6);
    this.counts = new Float64Array(maxMicro * maxMicro);
    this.counts2 = new Float64Array(maxMicro * maxMicro);
    this.countsTau1 = new Float64Array(maxMicro * maxMicro);
    this.T = new Float64Array(maxMicro * maxMicro);
    this.T2Emp = new Float64Array(maxMicro * maxMicro);
    this.T2Pred = new Float64Array(maxMicro * maxMicro);
    this.TTau1 = new Float64Array(maxMicro * maxMicro);

    // Stationary, spectral eigenvector, PCCA+ simplex, and MFPT slabs
    this.pi = new Float64Array(maxMicro);
    this.piTau1 = new Float64Array(maxMicro);
    this.evals = new Float64Array(maxMacro);
    this.evals2 = new Float64Array(maxMacro);
    this.vecs = new Float64Array(maxMicro * maxMacro);
    this.vecs2 = new Float64Array(maxMicro * maxMacro);
    this.chi = new Float64Array(maxMicro * maxMacro);
    this.A = new Float64Array(maxMacro * maxMacro);
    this.mfpt = new Float64Array(maxMicro);

    // Microstate geometry & trajectory binning slabs
    this.cx = new Float64Array(maxMicro);
    this.cy = new Float64Array(maxMicro);
    this.targetMask = new Uint8Array(maxMicro);
    this.binHist = new Int32Array(recCap);
    this.activeIdx = new Int32Array(maxMicro);

    // Linear solver & PCCA+ scratch slabs
    this.linearMat = new Float64Array(maxMicro * maxMicro);
    this.linearRhs = new Float64Array(maxMicro);
    this.eigW = new Float64Array(maxMicro);
    this.eigTmp = new Float64Array(maxMicro);
    this.pccaX = new Float64Array(maxMicro * maxMacro);
    this.pccaOrtho = new Float64Array(maxMicro * maxMacro);
    this.pccaXVert = new Float64Array(maxMacro * maxMacro);
    this.pccaColRhs = new Float64Array(maxMacro);
    this.pccaVertices = new Int32Array(maxMacro);

    // Shannon entropy & adversarial test slabs
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.histScratch = new Int32Array(64);

    // 50,000-step flat microstate binning + count benchmark slabs
    this.speedCountMat = new Int32Array(36 * 36);
    this.speedProbRow = new Float64Array(36);

    // Diagnostic scalar & int registers:
    // metaScalars: [kMSM, mfptA, lambda2, t2Lag1, t2Lag2, ckFrobDiff, simplexDefect, deltaH]
    // metaInts: [nMicro, lagSteps, totalEvaluations, totalVetoes, nMacro, ckSamples, speedChecksum, reserved]
    this.metaScalars = new Float64Array(8);
    this.metaInts = new Int32Array(8);
  }

  zeroFill() {
    this.closedFormT.fill(0.0);
    this.counts.fill(0.0);
    this.counts2.fill(0.0);
    this.countsTau1.fill(0.0);
    this.T.fill(0.0);
    this.T2Emp.fill(0.0);
    this.T2Pred.fill(0.0);
    this.TTau1.fill(0.0);
    this.pi.fill(0.0);
    this.piTau1.fill(0.0);
    this.evals.fill(0.0);
    this.evals2.fill(0.0);
    this.vecs.fill(0.0);
    this.vecs2.fill(0.0);
    this.chi.fill(0.0);
    this.A.fill(0.0);
    this.mfpt.fill(0.0);
    this.cx.fill(0.0);
    this.cy.fill(0.0);
    this.targetMask.fill(0);
    this.binHist.fill(0);
    this.activeIdx.fill(0);
    this.linearMat.fill(0.0);
    this.linearRhs.fill(0.0);
    this.eigW.fill(0.0);
    this.eigTmp.fill(0.0);
    this.pccaX.fill(0.0);
    this.pccaOrtho.fill(0.0);
    this.pccaXVert.fill(0.0);
    this.pccaColRhs.fill(0.0);
    this.pccaVertices.fill(0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.histScratch.fill(0);
    this.speedCountMat.fill(0);
    this.speedProbRow.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let acc = 0.0;
    const sumArr = (arr) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.closedFormT);
    sumArr(this.counts);
    sumArr(this.counts2);
    sumArr(this.countsTau1);
    sumArr(this.T);
    sumArr(this.T2Emp);
    sumArr(this.T2Pred);
    sumArr(this.TTau1);
    sumArr(this.pi);
    sumArr(this.piTau1);
    sumArr(this.evals);
    sumArr(this.evals2);
    sumArr(this.vecs);
    sumArr(this.vecs2);
    sumArr(this.chi);
    sumArr(this.A);
    sumArr(this.mfpt);
    sumArr(this.cx);
    sumArr(this.cy);
    sumArr(this.targetMask);
    sumArr(this.binHist);
    sumArr(this.activeIdx);
    sumArr(this.linearMat);
    sumArr(this.linearRhs);
    sumArr(this.eigW);
    sumArr(this.eigTmp);
    sumArr(this.pccaX);
    sumArr(this.pccaOrtho);
    sumArr(this.pccaXVert);
    sumArr(this.pccaColRhs);
    sumArr(this.pccaVertices);
    sumArr(this.priorSamples);
    sumArr(this.postSamples);
    sumArr(this.histScratch);
    sumArr(this.speedCountMat);
    sumArr(this.speedProbRow);
    sumArr(this.metaScalars);
    sumArr(this.metaInts);
    return acc;
  }

  solveLinearInPlace(mat, rhs, n, outSol) {
    for (let col = 0; col < n; col++) {
      let piv = col;
      let maxV = Math.abs(mat[col * n + col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(mat[r * n + col]);
        if (v > maxV) {
          maxV = v;
          piv = r;
        }
      }
      if (maxV < 1e-14) {
        throw new Error(`Singular matrix at col ${col}`);
      }
      if (piv !== col) {
        for (let c = col; c < n; c++) {
          const tmp = mat[col * n + c];
          mat[col * n + c] = mat[piv * n + c];
          mat[piv * n + c] = tmp;
        }
        const tb = rhs[col];
        rhs[col] = rhs[piv];
        rhs[piv] = tb;
      }
      const diag = mat[col * n + col];
      for (let c = col; c < n; c++) mat[col * n + c] /= diag;
      rhs[col] /= diag;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = mat[r * n + col];
        if (Math.abs(factor) < 1e-16) continue;
        for (let c = col; c < n; c++) mat[r * n + c] -= factor * mat[col * n + c];
        rhs[r] -= factor * rhs[col];
      }
    }
    for (let i = 0; i < n; i++) outSol[i] = rhs[i];
    return outSol;
  }

  matMulInto(A, B, outC, n) {
    outC.fill(0.0, 0, n * n);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) {
        const aik = A[i * n + k];
        if (aik === 0.0) continue;
        for (let j = 0; j < n; j++) {
          outC[i * n + j] += aik * B[k * n + j];
        }
      }
    }
  }

  computeStationaryInto(T, n, outPi) {
    const M = this.linearMat;
    const rhs = this.linearRhs;
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n; c++) {
        M[r * n + c] = (r === c ? 1.0 : 0.0) - T[c * n + r];
      }
      rhs[r] = 0.0;
    }
    for (let c = 0; c < n; c++) M[(n - 1) * n + c] = 1.0;
    rhs[n - 1] = 1.0;

    this.solveLinearInPlace(M, rhs, n, outPi);
    let sum = 0.0;
    for (let i = 0; i < n; i++) {
      outPi[i] = Math.max(1e-15, outPi[i]);
      sum += outPi[i];
    }
    for (let i = 0; i < n; i++) outPi[i] /= sum;
  }

  extractDominantRightEigenvectorsInto(T, pi, n, M, outEvals, outVecs) {
    outEvals[0] = 1.0;
    for (let i = 0; i < n; i++) outVecs[i] = 1.0;

    const w = this.eigW;
    const tmp = this.eigTmp;

    for (let k = 1; k < M; k++) {
      for (let i = 0; i < n; i++) {
        w[i] = (i - (n - 1) * 0.5) / Math.max(1.0, n) + 0.13 * Math.sin((k + 1) * (i + 0.5));
      }
      for (let it = 0; it < 2000; it++) {
        for (let prev = 0; prev < k; prev++) {
          let dot = 0.0;
          for (let i = 0; i < n; i++) dot += pi[i] * w[i] * outVecs[prev * n + i];
          for (let i = 0; i < n; i++) w[i] -= dot * outVecs[prev * n + i];
        }
        let nrm = 0.0;
        for (let i = 0; i < n; i++) nrm += pi[i] * w[i] * w[i];
        nrm = Math.sqrt(Math.max(1e-18, nrm));
        for (let i = 0; i < n; i++) w[i] /= nrm;

        for (let i = 0; i < n; i++) {
          let acc = 0.0;
          for (let j = 0; j < n; j++) acc += T[i * n + j] * w[j];
          tmp[i] = acc;
        }

        let rq = 0.0;
        for (let i = 0; i < n; i++) rq += pi[i] * w[i] * tmp[i];

        for (let prev = 0; prev < k; prev++) {
          let dot = 0.0;
          for (let i = 0; i < n; i++) dot += pi[i] * tmp[i] * outVecs[prev * n + i];
          for (let i = 0; i < n; i++) tmp[i] -= dot * outVecs[prev * n + i];
        }
        let nextNorm = 0.0;
        for (let i = 0; i < n; i++) nextNorm += pi[i] * tmp[i] * tmp[i];
        nextNorm = Math.sqrt(Math.max(1e-18, nextNorm));
        let diff = 0.0;
        for (let i = 0; i < n; i++) {
          const nv = tmp[i] / nextNorm;
          diff += Math.abs(nv - w[i]);
          w[i] = nv;
        }
        outEvals[k] = rq;
        if (diff < 1e-13 && it > 20) break;
      }
      let finalNorm = 0.0;
      for (let i = 0; i < n; i++) finalNorm += pi[i] * w[i] * w[i];
      finalNorm = Math.sqrt(Math.max(1e-18, finalNorm));
      for (let i = 0; i < n; i++) outVecs[k * n + i] = w[i] / finalNorm;
    }
  }

  solvePCCAPlusInto(vecs, n, M, outChi, outA) {
    const X = this.pccaX;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < M; k++) {
        X[i * M + k] = vecs[k * n + i];
      }
    }

    const vertices = this.pccaVertices;
    let v0 = 0;
    let maxDistSq = -1.0;
    for (let i = 0; i < n; i++) {
      let dSq = 0.0;
      for (let k = 1; k < M; k++) dSq += X[i * M + k] * X[i * M + k];
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        v0 = i;
      }
    }
    vertices[0] = v0;

    if (M === 2) {
      let v1 = 0;
      let bestD = -1.0;
      for (let i = 0; i < n; i++) {
        const d = Math.abs(X[i * M + 1] - X[v0 * M + 1]);
        if (d > bestD) {
          bestD = d;
          v1 = i;
        }
      }
      vertices[1] = v1;
    } else {
      const ortho = this.pccaOrtho;
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < M; k++) ortho[i * M + k] = X[i * M + k] - X[v0 * M + k];
      }
      for (let m = 1; m < M; m++) {
        let bestI = 0;
        let bestNorm = -1.0;
        for (let i = 0; i < n; i++) {
          let seen = false;
          for (let p = 0; p < m; p++) {
            if (vertices[p] === i) {
              seen = true;
              break;
            }
          }
          if (seen) continue;
          let ns = 0.0;
          for (let k = 1; k < M; k++) ns += ortho[i * M + k] * ortho[i * M + k];
          if (ns > bestNorm) {
            bestNorm = ns;
            bestI = i;
          }
        }
        vertices[m] = bestI;
        let denom = 0.0;
        for (let k = 1; k < M; k++) denom += ortho[bestI * M + k] * ortho[bestI * M + k];
        if (denom > 1e-14) {
          for (let i = 0; i < n; i++) {
            let dot = 0.0;
            for (let k = 1; k < M; k++) dot += ortho[i * M + k] * ortho[bestI * M + k];
            const sc = dot / denom;
            for (let k = 1; k < M; k++) ortho[i * M + k] -= sc * ortho[bestI * M + k];
          }
        }
      }
    }

    const Xvert = this.pccaXVert;
    const rhs = this.pccaColRhs;
    const colSol = this.eigTmp;
    for (let c = 0; c < M; c++) {
      for (let r = 0; r < M; r++) {
        const vi = vertices[r];
        for (let k = 0; k < M; k++) Xvert[r * M + k] = X[vi * M + k];
      }
      rhs.fill(0.0, 0, M);
      rhs[c] = 1.0;
      this.solveLinearInPlace(Xvert, rhs, M, colSol);
      for (let r = 0; r < M; r++) outA[r * M + c] = colSol[r];
    }

    let maxSimplexDefect = 0.0;
    for (let i = 0; i < n; i++) {
      let rowSum = 0.0;
      for (let c = 0; c < M; c++) {
        let val = 0.0;
        for (let r = 0; r < M; r++) val += X[i * M + r] * outA[r * M + c];
        if (val < 0.0) {
          maxSimplexDefect = Math.max(maxSimplexDefect, -val);
          val = 0.0;
        }
        outChi[i * M + c] = val;
        rowSum += val;
      }
      if (rowSum > 1e-14) {
        for (let c = 0; c < M; c++) outChi[i * M + c] /= rowSum;
      }
      let postSum = 0.0;
      for (let c = 0; c < M; c++) postSum += outChi[i * M + c];
      maxSimplexDefect = Math.max(maxSimplexDefect, Math.abs(postSum - 1.0));
    }

    return { simplexDefect: maxSimplexDefect };
  }

  solveExactMFPTInto(T, n, targetMask, lagDt, outMfpt) {
    let m = 0;
    for (let i = 0; i < n; i++) {
      outMfpt[i] = 0.0;
      if (targetMask[i] === 0) this.activeIdx[m++] = i;
    }
    if (m === 0) return;

    const mat = this.linearMat;
    const rhs = this.linearRhs;
    const sol = this.eigTmp;
    for (let r = 0; r < m; r++) {
      const i = this.activeIdx[r];
      rhs[r] = lagDt;
      for (let c = 0; c < m; c++) {
        const j = this.activeIdx[c];
        mat[r * m + c] = (r === c ? 1.0 : 0.0) - T[i * n + j];
      }
    }
    this.solveLinearInPlace(mat, rhs, m, sol);
    for (let r = 0; r < m; r++) {
      outMfpt[this.activeIdx[r]] = sol[r];
    }
  }

  verifyClosedFormMSM() {
    const n = 6;
    const T = this.closedFormT;
    T.set([
      0.550, 0.350, 0.100, 0.000, 0.000, 0.000,
      0.350, 0.350, 0.300, 0.000, 0.000, 0.000,
      0.100, 0.300, 0.590, 0.010, 0.000, 0.000,
      0.000, 0.000, 0.010, 0.590, 0.300, 0.100,
      0.000, 0.000, 0.000, 0.300, 0.350, 0.350,
      0.000, 0.000, 0.000, 0.100, 0.350, 0.550,
    ]);
    const specCheck = validateMSMSpec({ nMicro: n, nMacro: 2, lagSteps: 1, dt: 1.0, T });
    if (!specCheck.valid) return { valid: false, reason: specCheck.reason, syncStallMs: 0.0 };

    this.computeStationaryInto(T, n, this.pi);
    let piDefect = 0.0;
    for (let i = 0; i < n; i++) piDefect = Math.max(piDefect, Math.abs(this.pi[i] - 1.0 / 6.0));

    this.extractDominantRightEigenvectorsInto(T, this.pi, n, 2, this.evals, this.vecs);
    const { simplexDefect } = this.solvePCCAPlusInto(this.vecs, n, 2, this.chi, this.A);

    this.matMulInto(T, T, this.T2Pred, n);
    this.extractDominantRightEigenvectorsInto(this.T2Pred, this.pi, n, 2, this.evals2, this.vecs2);
    const impliedT1 = -1.0 / Math.log(this.evals[1]);
    const impliedT2 = -2.0 / Math.log(this.evals2[1]);
    const ckTimescaleErr = Math.abs(impliedT2 - impliedT1) / Math.max(1e-12, impliedT1);

    this.targetMask.fill(0, 0, n);
    this.targetMask[3] = 1;
    this.targetMask[4] = 1;
    this.targetMask[5] = 1;
    this.solveExactMFPTInto(T, n, this.targetMask, 1.0, this.mfpt);

    let maxMfptResidual = 0.0;
    for (let i = 0; i < 3; i++) {
      let sumT = 0.0;
      for (let j = 0; j < 3; j++) sumT += T[i * n + j] * this.mfpt[j];
      maxMfptResidual = Math.max(maxMfptResidual, Math.abs(this.mfpt[i] - (1.0 + sumT)));
    }

    const sideA = this.chi[0 * 2 + 0] > this.chi[0 * 2 + 1] ? 0 : 1;
    const sideB = 1 - sideA;
    let clusterClean = true;
    for (let i = 0; i < 3; i++) {
      if (this.chi[i * 2 + sideA] <= 0.85) clusterClean = false;
    }
    for (let i = 3; i < 6; i++) {
      if (this.chi[i * 2 + sideB] <= 0.85) clusterClean = false;
    }

    return {
      valid: true,
      piDefect,
      lambda2: this.evals[1],
      impliedT1,
      impliedT2,
      ckTimescaleErr,
      simplexDefect,
      maxMfptResidual,
      mfpt0: this.mfpt[0],
      clusterClean,
      syncStallMs: 0.0,
    };
  }

  runContinuous2DMSM(rng, opts = {}) {
    const nX = DEFAULT_MSM_CONFIG_738.nX;
    const nY = DEFAULT_MSM_CONFIG_738.nY;
    const nMicro = nX * nY;
    const xMin = DEFAULT_MSM_CONFIG_738.xMin;
    const dxBin = DEFAULT_MSM_CONFIG_738.dxBin;

    const barrierH = opts.barrierH ?? DEFAULT_MSM_CONFIG_738.barrierH;
    const ky = opts.ky ?? DEFAULT_MSM_CONFIG_738.ky;
    const omegaCurl = opts.omegaCurl ?? DEFAULT_MSM_CONFIG_738.omegaCurl;
    const shear = opts.shear ?? DEFAULT_MSM_CONFIG_738.shear;
    const temp = opts.temp ?? DEFAULT_MSM_CONFIG_738.temp;
    const dt = opts.dt ?? DEFAULT_MSM_CONFIG_738.dt;
    const lagSteps = opts.lagSteps ?? DEFAULT_MSM_CONFIG_738.lagSteps;
    const trajLen = Math.min(this.recCap, opts.trajLen ?? DEFAULT_MSM_CONFIG_738.trajLen);
    const skipSteps = opts.skipSteps ?? DEFAULT_MSM_CONFIG_738.skipSteps;
    const trajArr = opts.trajArr ?? DEFAULT_TR_G1;
    const alsoComputeTau1 = Boolean(opts.alsoComputeTau1);

    const specCheck = validateMSMSpec({ nMicro, nMacro: 2, lagSteps, dt });
    if (!specCheck.valid) return { valid: false, quarantined: true, reason: specCheck.reason, syncStallMs: 0.0 };

    const yMid = (x) =>
      omegaCurl !== 0.0 || shear !== 0.0
        ? (-omegaCurl * x + shear * (1.0 - x * x)) / ky
        : 0.0;

    for (let ix = 0; ix < nX; ix++) {
      const xC = xMin + (ix + 0.5) * dxBin;
      const ym = yMid(xC);
      this.cx[ix * 2 + 0] = xC;
      this.cy[ix * 2 + 0] = ym - 0.25;
      this.cx[ix * 2 + 1] = xC;
      this.cy[ix * 2 + 1] = ym + 0.25;
    }

    const assignBin = (x, y) => {
      const ix = Math.max(0, Math.min(nX - 1, Math.floor((x - xMin) / dxBin)));
      const iy = y >= yMid(x) ? 1 : 0;
      return ix * 2 + iy;
    };

    const fourH = 4.0 * barrierH;
    const sig = Math.sqrt(2.0 * temp * dt);
    const kUmb = DEFAULT_MSM_CONFIG_738.kUmb;
    const mm = nMicro * nMicro;
    this.counts.fill(0.0, 0, mm);
    this.counts2.fill(0.0, 0, mm);
    if (alsoComputeTau1) this.countsTau1.fill(0.0, 0, mm);

    let totalSteps = 0;
    for (let ix = 0; ix < nX; ix++) {
      const xAnc = xMin + (ix + 0.5) * dxBin;
      let ux = xAnc;
      let uy = yMid(xAnc);
      const stepUmb = () => {
        const xm1 = ux * ux - 1.0;
        const fx = -fourH * ux * xm1 + omegaCurl * uy - kUmb * (ux - xAnc);
        const fy = -ky * uy - omegaCurl * ux + shear * (1.0 - ux * ux);
        ux += fx * dt + sig * rng.nextNormal();
        uy += fy * dt + sig * rng.nextNormal();
        totalSteps++;
      };
      for (let w = 0; w < 60; w++) stepUmb();

      const nTr = trajArr[ix] ?? 400;
      for (let tr = 0; tr < nTr; tr++) {
        for (let r = 0; r < 5; r++) stepUmb();
        let x = ux;
        let y = uy;
        for (let t = 0; t < trajLen; t++) {
          this.binHist[t] = assignBin(x, y);
          const xm1 = x * x - 1.0;
          const fx = -fourH * x * xm1 + omegaCurl * y;
          const fy = -ky * y - omegaCurl * x + shear * (1.0 - x * x);
          x += fx * dt + sig * rng.nextNormal();
          y += fy * dt + sig * rng.nextNormal();
          totalSteps++;
        }
        for (let t = skipSteps; t + lagSteps < trajLen; t++) {
          this.counts[this.binHist[t] * nMicro + this.binHist[t + lagSteps]] += 1.0;
        }
        for (let t = skipSteps; t + 2 * lagSteps < trajLen; t++) {
          this.counts2[this.binHist[t] * nMicro + this.binHist[t + 2 * lagSteps]] += 1.0;
        }
        if (alsoComputeTau1) {
          for (let t = skipSteps; t + 1 < trajLen; t++) {
            this.countsTau1[this.binHist[t] * nMicro + this.binHist[t + 1]] += 1.0;
          }
        }
      }
    }

    for (let i = 0; i < nMicro; i++) {
      let rs1 = 0.0;
      let rs2 = 0.0;
      for (let j = 0; j < nMicro; j++) {
        rs1 += this.counts[i * nMicro + j];
        rs2 += this.counts2[i * nMicro + j];
      }
      if (rs1 < 1.0) {
        for (let j = 0; j < nMicro; j++) this.T[i * nMicro + j] = i === j ? 1.0 : 0.0;
      } else {
        for (let j = 0; j < nMicro; j++) this.T[i * nMicro + j] = this.counts[i * nMicro + j] / rs1;
      }
      if (rs2 < 1.0) {
        for (let j = 0; j < nMicro; j++) this.T2Emp[i * nMicro + j] = i === j ? 1.0 : 0.0;
      } else {
        for (let j = 0; j < nMicro; j++) this.T2Emp[i * nMicro + j] = this.counts2[i * nMicro + j] / rs2;
      }
    }

    this.computeStationaryInto(this.T, nMicro, this.pi);
    this.extractDominantRightEigenvectorsInto(this.T, this.pi, nMicro, 2, this.evals, this.vecs);
    const { simplexDefect } = this.solvePCCAPlusInto(this.vecs, nMicro, 2, this.chi, this.A);

    let sumA0 = 0.0;
    let sumB0 = 0.0;
    for (let i = 0; i < nMicro; i++) {
      if (this.cx[i] < -0.5) sumA0 += this.chi[i * 2 + 0];
      if (this.cx[i] > 0.5) sumB0 += this.chi[i * 2 + 0];
    }
    const colA = sumA0 >= sumB0 ? 0 : 1;
    const colB = 1 - colA;

    for (let i = 0; i < nMicro; i++) {
      this.targetMask[i] = this.cx[i] >= 0.78 ? 1 : 0;
    }
    const lagDt = lagSteps * dt;
    this.solveExactMFPTInto(this.T, nMicro, this.targetMask, lagDt, this.mfpt);

    let wSum = 0.0;
    let mfptA = 0.0;
    for (let i = 0; i < nMicro; i++) {
      if (this.cx[i] <= -0.78) {
        wSum += this.pi[i];
        mfptA += this.pi[i] * this.mfpt[i];
      }
    }
    mfptA /= Math.max(1e-14, wSum);
    const kMSM = 1.0 / Math.max(1e-9, mfptA);

    this.matMulInto(this.T, this.T, this.T2Pred, nMicro);
    let ckFrobDiff = 0.0;
    for (let idx = 0; idx < mm; idx++) {
      const d = this.T2Emp[idx] - this.T2Pred[idx];
      ckFrobDiff += d * d;
    }
    ckFrobDiff = Math.sqrt(ckFrobDiff) / nMicro;

    this.extractDominantRightEigenvectorsInto(this.T2Emp, this.pi, nMicro, 2, this.evals2, this.vecs2);
    const t2Lag1 = -lagDt / Math.log(Math.min(0.999999, Math.max(1e-6, this.evals[1])));
    const t2Lag2 = -(2.0 * lagDt) / Math.log(Math.min(0.999999, Math.max(1e-6, this.evals2[1])));
    const ckTimescaleDiffPct = (Math.abs(t2Lag2 - t2Lag1) / Math.max(1e-9, t2Lag1)) * 100.0;

    let kTau1 = kMSM;
    if (alsoComputeTau1) {
      for (let i = 0; i < nMicro; i++) {
        let rs = 0.0;
        for (let j = 0; j < nMicro; j++) rs += this.countsTau1[i * nMicro + j];
        if (rs < 1.0) {
          for (let j = 0; j < nMicro; j++) this.TTau1[i * nMicro + j] = i === j ? 1.0 : 0.0;
        } else {
          for (let j = 0; j < nMicro; j++) this.TTau1[i * nMicro + j] = this.countsTau1[i * nMicro + j] / rs;
        }
      }
      this.computeStationaryInto(this.TTau1, nMicro, this.piTau1);
      this.solveExactMFPTInto(this.TTau1, nMicro, this.targetMask, 1.0 * dt, this.mfpt);
      let ws1 = 0.0;
      let m1 = 0.0;
      for (let i = 0; i < nMicro; i++) {
        if (this.cx[i] <= -0.78) {
          ws1 += this.piTau1[i];
          m1 += this.piTau1[i] * this.mfpt[i];
        }
      }
      kTau1 = 1.0 / Math.max(1e-9, m1 / Math.max(1e-14, ws1));
    }

    let saddleChiB = 0.0;
    let saddleCnt = 0;
    let coreAChiA = 0.0;
    let coreACnt = 0;
    let coreBChiB = 0.0;
    let coreBCnt = 0;
    for (let i = 0; i < nMicro; i++) {
      if (Math.abs(this.cx[i]) < 0.25) {
        saddleChiB += this.chi[i * 2 + colB];
        saddleCnt++;
      } else if (this.cx[i] < -0.8) {
        coreAChiA += this.chi[i * 2 + colA];
        coreACnt++;
      } else if (this.cx[i] > 0.8) {
        coreBChiB += this.chi[i * 2 + colB];
        coreBCnt++;
      }
    }

    for (let k = 0; k < 1000; k++) {
      this.priorSamples[k] = -1.45 + (2.9 * k) / 999.0;
      const target = (k + 0.5) / 1000.0;
      let cdf = 0.0;
      let chosen = 0;
      for (let i = 0; i < nMicro; i++) {
        cdf += this.pi[i];
        if (cdf >= target) {
          chosen = i;
          break;
        }
      }
      this.postSamples[k] = this.cx[chosen];
    }
    const hBefore = differentialEntropyHistMSM(this.priorSamples, 1000, -1.5, 1.5, 24, this.histScratch);
    const hAfter = differentialEntropyHistMSM(this.postSamples, 1000, -1.5, 1.5, 24, this.histScratch);
    const deltaEntropyBits = hAfter - hBefore;

    this.metaScalars[0] = kMSM;
    this.metaScalars[1] = mfptA;
    this.metaScalars[2] = this.evals[1];
    this.metaScalars[3] = t2Lag1;
    this.metaScalars[4] = t2Lag2;
    this.metaScalars[5] = ckFrobDiff;
    this.metaScalars[6] = simplexDefect;
    this.metaScalars[7] = deltaEntropyBits;
    this.metaInts[0] = nMicro;
    this.metaInts[1] = lagSteps;

    return {
      valid: true,
      nMicro,
      nMacro: 2,
      lagSteps,
      totalSteps,
      lambda2: this.evals[1],
      t2Lag1,
      t2Lag2,
      ckTimescaleDiffPct,
      ckFrobDiff,
      simplexDefect,
      mfptA,
      kMSM,
      kTau1,
      coreAChiA: coreAChiA / Math.max(1, coreACnt),
      saddleChiB: saddleChiB / Math.max(1, saddleCnt),
      coreBChiB: coreBChiB / Math.max(1, coreBCnt),
      deltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  measureDirectRareBarrier(rng, nSteps, spec = DEFAULT_MSM_CONFIG_738) {
    const fourH = 4.0 * spec.barrierH;
    const sig = Math.sqrt(2.0 * spec.temp * spec.dt);
    let x = -1.0;
    let y = 0.0;
    let crossCount = 0;
    for (let s = 0; s < nSteps; s++) {
      const xm1 = x * x - 1.0;
      x += (-fourH * x * xm1 + spec.omegaCurl * y) * spec.dt + sig * rng.nextNormal();
      y += (-spec.ky * y - spec.omegaCurl * x + spec.shear * (1.0 - x * x)) * spec.dt + sig * rng.nextNormal();
      if (x >= 0.78) {
        crossCount++;
        x = -1.0;
        y = 0.0;
      }
    }
    return crossCount / (nSteps * spec.dt);
  }

  benchmarkSpeed50k() {
    const nX4 = 12;
    const nY4 = 3;
    const nMicro4 = nX4 * nY4;
    const countMat = this.speedCountMat;
    const probRow = this.speedProbRow;
    countMat.fill(0);
    probRow.fill(0.0);

    let x4 = -0.9;
    let y4 = 0.1;
    let prevBin = 5;
    let checksum = 0;
    const nOps = 50000;
    const sig4 = Math.sqrt(2.0 * 0.51 * 0.005);
    const invDx = nX4 / 2.9;
    const invDy = nY4 / 2.3;
    const t0 = performance.now();

    for (let cyc = 0; cyc < nOps; cyc++) {
      const xm1 = x4 * x4 - 1.0;
      x4 += (-18.4 * x4 * xm1 + 2.0 * y4) * 0.005 + sig4 * ((cyc & 1) === 0 ? 0.88 : -0.88);
      y4 += (-4.4 * y4 - 2.0 * x4 + 0.35 * (1.0 - x4 * x4)) * 0.005 + sig4 * ((cyc & 2) === 0 ? 0.74 : -0.74);
      if (x4 < -1.45 || x4 > 1.45 || y4 < -1.15 || y4 > 1.15) {
        x4 = -0.95;
        y4 = 0.0;
      }
      const ix = Math.max(0, Math.min(nX4 - 1, Math.floor((x4 + 1.45) * invDx)));
      const iy = Math.max(0, Math.min(nY4 - 1, Math.floor((y4 + 1.15) * invDy)));
      const bin = ix * nY4 + iy;
      countMat[prevBin * nMicro4 + bin]++;
      probRow[bin] += 1.0;
      prevBin = bin;
      checksum = (checksum + bin) | 0;
    }

    const elapsedMs = Math.max(performance.now() - t0, 0.01);
    const meanUs = (elapsedMs / nOps) * 1000.0;
    this.metaInts[6] = checksum;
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
 * Lag-Time Markov State Model (MSM) + PCCA+ Metastable Coarse-Graining Engine
 * integrated into AgentCore, MemoryOrchestrator & CognitionManager.
 * Operates strictly with zero synchronous peer-review stalls.
 */
export class MarkovStatePCCAEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGMSM(2026738);
    this.solver = new FlatMarkovStatePCCASolver(36, 4, 64);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKMSM = 0.0;
    this.lastMFPT = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastRateErrPct = 0.0;
    this.lastSimplexDefect = 0.0;
    this.lastCKDiffPct = 0.0;
  }

  verifyClosedFormMSM() {
    const res = this.solver.verifyClosedFormMSM();
    if (!res.valid) return res;
    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastSimplexDefect = res.simplexDefect;
    return {
      valid: true,
      piDefect: res.piDefect,
      lambda2: Number(res.lambda2.toFixed(5)),
      impliedT1: Number(res.impliedT1.toFixed(2)),
      impliedT2: Number(res.impliedT2.toFixed(2)),
      ckTimescaleErrPct: Number((res.ckTimescaleErr * 100.0).toFixed(4)),
      simplexDefect: res.simplexDefect,
      maxMfptResidual: res.maxMfptResidual,
      mfpt0: Number(res.mfpt0.toFixed(2)),
      clusterClean: res.clusterClean,
      syncStallMs: 0.0,
    };
  }

  verifyContinuous2DMSM(opts = {}) {
    const barrierH = opts.barrierH ?? DEFAULT_MSM_CONFIG_738.barrierH;
    const ky = opts.ky ?? DEFAULT_MSM_CONFIG_738.ky;
    const omegaCurl = opts.omegaCurl ?? DEFAULT_MSM_CONFIG_738.omegaCurl;
    const shear = opts.shear ?? DEFAULT_MSM_CONFIG_738.shear;
    const temp = opts.temp ?? DEFAULT_MSM_CONFIG_738.temp;
    const dt = opts.dt ?? DEFAULT_MSM_CONFIG_738.dt;
    const lagSteps = opts.lagSteps ?? DEFAULT_MSM_CONFIG_738.lagSteps;
    const trajArr = opts.trajArr ?? DEFAULT_TR_G1;

    this.rng.reset(opts.seed ?? 73811);
    const driven = this.solver.runContinuous2DMSM(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
      lagSteps,
      trajArr,
    });
    if (!driven.valid) return driven;

    let kEq = opts.kEqRef ?? 0.00051;
    if (opts.computeEq !== false) {
      this.rng.reset((opts.seed ?? 73811) + 1);
      const eqRes = this.solver.runContinuous2DMSM(this.rng, {
        barrierH,
        ky,
        omegaCurl: 0.0,
        shear: 0.0,
        temp,
        dt,
        lagSteps,
        trajArr: opts.eqTrajArr ?? trajArr,
      });
      if (eqRes.valid) kEq = eqRes.kMSM;
      // Re-restore driven slabs into solver
      this.rng.reset(opts.seed ?? 73811);
      this.solver.runContinuous2DMSM(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        lagSteps,
        trajArr,
      });
    }

    const kBF = opts.kBF ?? 0.00329;
    const rateErrPct = (Math.abs(driven.kMSM - kBF) / Math.max(1e-12, kBF)) * 100.0;
    const curlBoost = driven.kMSM / Math.max(1e-12, kEq);

    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastKMSM = Number(driven.kMSM.toFixed(5));
    this.lastMFPT = Number(driven.mfptA.toFixed(2));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastRateErrPct = Number(rateErrPct.toFixed(1));
    this.lastSimplexDefect = driven.simplexDefect;
    this.lastCKDiffPct = Number(driven.ckTimescaleDiffPct.toFixed(1));
    this.lastDeltaEntropyBits = Number(driven.deltaEntropyBits.toFixed(4));
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + driven.deltaEntropyBits * 0.08)).toFixed(4));

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[MSM+PCCA+] k=${this.lastKMSM}, MFPT=${this.lastMFPT}, CurlBoost=${this.lastCurlBoost}x, CK=${this.lastCKDiffPct}%, ΔH=${this.lastDeltaEntropyBits}b`,
      });
    }

    return {
      valid: true,
      nMicro: driven.nMicro,
      nMacro: driven.nMacro,
      lagSteps: driven.lagSteps,
      totalSteps: driven.totalSteps,
      lambda2: Number(driven.lambda2.toFixed(5)),
      t2Lag1: Number(driven.t2Lag1.toFixed(2)),
      t2Lag2: Number(driven.t2Lag2.toFixed(2)),
      ckTimescaleDiffPct: this.lastCKDiffPct,
      ckFrobDiff: Number(driven.ckFrobDiff.toFixed(4)),
      simplexDefect: driven.simplexDefect,
      kMSM: this.lastKMSM,
      mfptA: this.lastMFPT,
      kBF: Number(kBF.toFixed(5)),
      kEq: Number(kEq.toFixed(5)),
      rateErrPct: this.lastRateErrPct,
      curlBoost: this.lastCurlBoost,
      coreAChiA: Number(driven.coreAChiA.toFixed(3)),
      saddleChiB: Number(driven.saddleChiB.toFixed(3)),
      coreBChiB: Number(driven.coreBChiB.toFixed(3)),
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
    const trajArr = opts.trajArr ?? DEFAULT_TR_G2;
    const kTruthRare = opts.kBFRareRef ?? 0.00149;

    let msmRelSq = 0.0;
    let tau1RelSq = 0.0;
    let msmSum = 0.0;
    let dHSum = 0.0;
    let stepsPerSeed = 0;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73830 + s * 409);
      const res = this.solver.runContinuous2DMSM(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        lagSteps: 14,
        trajLen: 34,
        skipSteps: 2,
        trajArr,
        alsoComputeTau1: true,
      });
      msmRelSq += ((res.kMSM - kTruthRare) / kTruthRare) ** 2;
      tau1RelSq += ((res.kTau1 - kTruthRare) / kTruthRare) ** 2;
      msmSum += res.kMSM;
      dHSum += res.deltaEntropyBits;
      stepsPerSeed = res.totalSteps;
    }

    let dirRelSq = 0.0;
    let dirSum = 0.0;
    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(89800 + s * 73);
      const kDir = this.solver.measureDirectRareBarrier(this.rng, stepsPerSeed, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
      });
      dirRelSq += ((kDir - kTruthRare) / kTruthRare) ** 2;
      dirSum += kDir;
    }

    const msmRelRMSE = Math.sqrt(msmRelSq / nSeeds);
    const tau1RelRMSE = Math.sqrt(tau1RelSq / nSeeds);
    const directRelRMSE = Math.sqrt(dirRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, msmRelRMSE);

    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastKMSM = Number((msmSum / nSeeds).toFixed(5));
    this.lastMFPT = Number((1.0 / Math.max(1e-12, this.lastKMSM)).toFixed(2));
    this.lastDeltaEntropyBits = Number((dHSum / nSeeds).toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kMSMMean: this.lastKMSM,
      kDirectMean: Number((dirSum / nSeeds).toFixed(5)),
      mfptMean: this.lastMFPT,
      kBFRareRef: Number(kTruthRare.toFixed(5)),
      stepsPerSeed,
      msmRelRMSE: Number(msmRelRMSE.toFixed(4)),
      msmRelRMSEPct: Number((msmRelRMSE * 100.0).toFixed(1)),
      tau1RelRMSEPct: Number((tau1RelRMSE * 100.0).toFixed(1)),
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
        let nMicro = 4;
        let nMacro = 2;
        let lagSteps = 40;
        let dt = 0.005;
        const T = this.solver.linearMat.subarray(0, 16);
        T.set([
          0.7, 0.3, 0.0, 0.0,
          0.2, 0.6, 0.2, 0.0,
          0.0, 0.2, 0.6, 0.2,
          0.0, 0.0, 0.3, 0.7,
        ]);
        if (i % 5 === 0) {
          T[12] = 0.0; T[13] = 0.0; T[14] = 0.0; T[15] = 1.0;
          this.solver.priorSamples[i] = 4.2;
        } else if (i % 5 === 1) {
          T[0] = i % 10 === 1 ? -0.15 : 0.95;
          this.solver.priorSamples[i] = -3.4;
        } else if (i % 5 === 2) {
          T[6] = 0.0; T[9] = 0.0;
          T[5] = 0.8; T[10] = 0.7;
          this.solver.priorSamples[i] = 2.6;
        } else if (i % 5 === 3) {
          lagSteps = 0;
          nMacro = i % 10 === 3 ? 1 : 6;
          this.solver.priorSamples[i] = -2.1;
        } else {
          T[3] = Number.NaN;
          dt = -0.005;
          this.solver.priorSamples[i] = 5.1;
        }
        const check = validateMSMSpec({ nMicro, nMacro, lagSteps, dt, T });
        if (!check.valid) {
          vetoes++;
          this.solver.postSamples[i] = 0.0;
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }

      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropyHistMSM(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropyHistMSM(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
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

    const check = validateMSMSpec({
      nMicro: opts.nMicro ?? 4,
      nMacro: opts.nMacro ?? 6,
      lagSteps: opts.lagSteps ?? 0,
      dt: opts.dt ?? -0.005,
      T: opts.T,
    });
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
    this.lastKMSM = 0.0;
    this.lastMFPT = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastRateErrPct = 0.0;
    this.lastSimplexDefect = 0.0;
    this.lastCKDiffPct = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const msmEngine = new MarkovStatePCCAEngine();
export const markovStatePccaEngine = msmEngine;
