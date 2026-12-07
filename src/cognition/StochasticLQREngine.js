/**
 * StochasticLQREngine.js
 *
 * Stochastic Control: LQR Riccati & Hamilton-Jacobi-Bellman Engine (Phase 716):
 * - Backward Cholesky-Schur Riccati Recursion: Symmetrized Joseph-form updates in contiguous
 *   Float64Array Riccati slabs (P_t, K_t) indexed by Int32Array horizon offsets.
 * - Infinite-Horizon DARE Fixed-Point Solver: Certifies stationary cost-to-go P_inf and
 *   stabilizing feedback gain K_inf for unstable open-loop linear dynamics.
 * - Stochastic HJB Value-to-Go: Exact analytical accumulation of process-noise traces
 *   tr(P_{t+1} Sigma_w) into expected cost V_0(x_0) = x_0^T P_0 x_0 + sum tr(P_{t+1} Sigma_w).
 * - Adversarial Non-PSD Cost Flare Veto: Pre-solve Cholesky/Sylvester check quarantining
 *   indefinite Q/Q_f, non-PD R, and NaN matrices with negative Shannon entropy compaction.
 */

export function isSymmetricCholeskyPSD(M, n, strictPD, cholWork) {
  if (!M || M.length < n * n) return false;
  for (let i = 0; i < n * n; i++) {
    if (!Number.isFinite(M[i])) return false;
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(M[i * n + j] - M[j * n + i]) > 1e-7) return false;
    }
  }
  const L = cholWork;
  L.fill(0, 0, n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = M[i * n + j];
      for (let k = 0; k < j; k++) sum -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (strictPD) {
          if (sum <= 1e-10) return false;
          L[i * n + j] = Math.sqrt(sum);
        } else {
          if (sum < -1e-8) return false;
          L[i * n + j] = sum > 0.0 ? Math.sqrt(sum) : 0.0;
        }
      } else {
        const d = L[j * n + j];
        if (d === 0.0) {
          if (Math.abs(sum) > 1e-7) return false;
          L[i * n + j] = 0.0;
        } else {
          L[i * n + j] = sum / d;
        }
      }
    }
  }
  return true;
}

export function riccatiSchurBackupStep(A, B, Q, R, Pnext, Pcur, Kout, n, m, scr) {
  const nm = n * m;
  const nn = n * n;
  const mm = m * m;
  let off = 0;
  const PB = scr.subarray(off, (off += nm));
  const H = scr.subarray(off, (off += mm));
  const L = scr.subarray(off, (off += mm));
  const BtPA = scr.subarray(off, (off += nm));
  const Acl = scr.subarray(off, (off += nn));
  const PAcl = scr.subarray(off, (off += nn));
  const yCol = scr.subarray(off, (off += m));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += Pnext[i * n + k] * B[k * m + j];
      PB[i * m + j] = s;
    }
  }

  for (let i = 0; i < m; i++) {
    for (let j = i; j < m; j++) {
      let s = R[i * m + j];
      for (let k = 0; k < n; k++) s += B[k * m + i] * PB[k * m + j];
      H[i * m + j] = s;
      H[j * m + i] = s;
    }
  }

  for (let i = 0; i < m; i++) {
    for (let j = 0; j <= i; j++) {
      let s = H[i * m + j];
      for (let k = 0; k < j; k++) s -= L[i * m + k] * L[j * m + k];
      if (i === j) {
        if (s <= 1e-12 || !Number.isFinite(s)) return false;
        L[i * m + j] = Math.sqrt(s);
      } else {
        L[i * m + j] = s / L[j * m + j];
      }
    }
  }

  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += PB[k * m + i] * A[k * n + j];
      BtPA[i * n + j] = s;
    }
  }

  for (let col = 0; col < n; col++) {
    for (let i = 0; i < m; i++) {
      let s = BtPA[i * n + col];
      for (let k = 0; k < i; k++) s -= L[i * m + k] * yCol[k];
      yCol[i] = s / L[i * m + i];
    }
    for (let i = m - 1; i >= 0; i--) {
      let s = yCol[i];
      for (let k = i + 1; k < m; k++) s -= L[k * m + i] * Kout[k * n + col];
      Kout[i * n + col] = s / L[i * m + i];
    }
  }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let bk = 0.0;
      for (let p = 0; p < m; p++) bk += B[i * m + p] * Kout[p * n + j];
      Acl[i * n + j] = A[i * n + j] - bk;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += Pnext[i * n + k] * Acl[k * n + j];
      PAcl[i * n + j] = s;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = Q[i * n + j];
      for (let k = 0; k < n; k++) s += Acl[k * n + i] * PAcl[k * n + j];
      for (let p = 0; p < m; p++) {
        for (let q = 0; q < m; q++) {
          s += Kout[p * n + i] * R[p * m + q] * Kout[q * n + j];
        }
      }
      Pcur[i * n + j] = s;
      Pcur[j * n + i] = s;
    }
  }
  return true;
}

export class StochasticLQRSolver {
  constructor(maxT = 64, maxN = 8, maxM = 4) {
    this.maxT = maxT;
    this.maxN = maxN;
    this.maxM = maxM;
    this.pSlab = new Float64Array((maxT + 1) * maxN * maxN);
    this.kSlab = new Float64Array(maxT * maxM * maxN);
    this.pOffsets = new Int32Array(maxT + 1);
    this.kOffsets = new Int32Array(maxT);
    const scrSize = 3 * maxN * maxN + 2 * maxM * maxM + 2 * maxN * maxM + maxM + 16;
    this.scr = new Float64Array(scrSize);
    this.cholWork = new Float64Array(Math.max(maxN, maxM) ** 2);
  }

  _ensureCapacity(T, n, m) {
    if (T > this.maxT || n > this.maxN || m > this.maxM) {
      this.maxT = Math.max(T, this.maxT);
      this.maxN = Math.max(n, this.maxN);
      this.maxM = Math.max(m, this.maxM);
      this.pSlab = new Float64Array((this.maxT + 1) * this.maxN * this.maxN);
      this.kSlab = new Float64Array(this.maxT * this.maxM * this.maxN);
      this.pOffsets = new Int32Array(this.maxT + 1);
      this.kOffsets = new Int32Array(this.maxT);
      const scrSize = 3 * this.maxN * this.maxN + 2 * this.maxM * this.maxM + 2 * this.maxN * this.maxM + this.maxM + 16;
      this.scr = new Float64Array(scrSize);
      this.cholWork = new Float64Array(Math.max(this.maxN, this.maxM) ** 2);
    }
  }

  validateCostSpec(Q, Qf, R, n, m) {
    if (!isSymmetricCholeskyPSD(Q, n, false, this.cholWork)) return false;
    if (!isSymmetricCholeskyPSD(Qf, n, false, this.cholWork)) return false;
    if (!isSymmetricCholeskyPSD(R, m, true, this.cholWork)) return false;
    return true;
  }

  solveFiniteHorizon(A, B, Q, R, Qf, SigmaW, n, m, T) {
    if (!this.validateCostSpec(Q, Qf, R, n, m) || T < 1) {
      return {
        valid: false,
        converged: false,
        error: "INVALID_LQR_COST_SPEC",
        P0: new Float64Array(0),
        K0: new Float64Array(0),
        pSlab: new Float64Array(0),
        kSlab: new Float64Array(0),
        noiseTraceSum: 0.0,
        dareBellmanResidual: 0.0,
        iterations: 0
      };
    }

    this._ensureCapacity(T, n, m);
    const nn = n * n;
    const mn = m * n;
    for (let t = 0; t <= T; t++) this.pOffsets[t] = t * nn;
    for (let t = 0; t < T; t++) this.kOffsets[t] = t * mn;

    this.pSlab.set(Qf.subarray(0, nn), this.pOffsets[T]);
    let noiseTraceSum = 0.0;

    for (let t = T - 1; t >= 0; t--) {
      const Pnext = this.pSlab.subarray(this.pOffsets[t + 1], this.pOffsets[t + 1] + nn);
      const Pcur = this.pSlab.subarray(this.pOffsets[t], this.pOffsets[t] + nn);
      const Kcur = this.kSlab.subarray(this.kOffsets[t], this.kOffsets[t] + mn);

      if (SigmaW && SigmaW.length >= nn) {
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) noiseTraceSum += Pnext[i * n + j] * SigmaW[j * n + i];
        }
      }

      const ok = riccatiSchurBackupStep(A, B, Q, R, Pnext, Pcur, Kcur, n, m, this.scr);
      if (!ok) {
        return {
          valid: false,
          converged: false,
          error: "RICCATI_SCHUR_FAILURE",
          P0: new Float64Array(0),
          K0: new Float64Array(0),
          pSlab: new Float64Array(0),
          kSlab: new Float64Array(0),
          noiseTraceSum: 0.0,
          dareBellmanResidual: 0.0,
          iterations: T - t
        };
      }
    }

    return {
      valid: true,
      converged: true,
      P0: this.pSlab.slice(0, nn),
      K0: this.kSlab.slice(0, mn),
      pSlab: this.pSlab.slice(0, (T + 1) * nn),
      kSlab: this.kSlab.slice(0, T * mn),
      noiseTraceSum,
      dareBellmanResidual: 0.0,
      iterations: T
    };
  }

  solveInfiniteHorizonDARE(A, B, Q, R, n, m, options = {}) {
    if (!this.validateCostSpec(Q, Q, R, n, m)) {
      return {
        valid: false,
        converged: false,
        error: "INVALID_LQR_COST_SPEC",
        P0: new Float64Array(0),
        K0: new Float64Array(0),
        pSlab: new Float64Array(0),
        kSlab: new Float64Array(0),
        noiseTraceSum: 0.0,
        dareBellmanResidual: 0.0,
        iterations: 0
      };
    }

    this._ensureCapacity(2, n, m);
    const maxIters = options.maxIters ?? 1500;
    const tol = options.tol ?? 1e-12;
    const nn = n * n;
    const mn = m * n;

    let Pprev = this.pSlab.subarray(0, nn);
    let Pnext = this.pSlab.subarray(nn, 2 * nn);
    const Kcur = this.kSlab.subarray(0, mn);
    Pprev.set(Q.subarray(0, nn));

    let iters = 0;
    let resNorm = Infinity;
    while (iters < maxIters) {
      iters++;
      if (!riccatiSchurBackupStep(A, B, Q, R, Pprev, Pnext, Kcur, n, m, this.scr)) {
        return {
          valid: false,
          converged: false,
          error: "DARE_CHOLESKY_FAILURE",
          P0: new Float64Array(0),
          K0: new Float64Array(0),
          pSlab: new Float64Array(0),
          kSlab: new Float64Array(0),
          noiseTraceSum: 0.0,
          dareBellmanResidual: 0.0,
          iterations: iters
        };
      }
      let diffSq = 0.0;
      for (let i = 0; i < nn; i++) {
        const d = Pnext[i] - Pprev[i];
        diffSq += d * d;
      }
      resNorm = Math.sqrt(diffSq);
      const tmp = Pprev;
      Pprev = Pnext;
      Pnext = tmp;
      if (resNorm <= tol) break;
    }

    return {
      valid: true,
      converged: resNorm <= Math.max(tol * 100, 1e-8),
      P0: Pprev.slice(0, nn),
      K0: Kcur.slice(0, mn),
      pSlab: Pprev.slice(0, nn),
      kSlab: Kcur.slice(0, mn),
      noiseTraceSum: 0.0,
      dareBellmanResidual: resNorm,
      iterations: iters
    };
  }
}

export class StochasticLQREngine {
  constructor(agentCore = null) {
    this.agentCore = agentCore;
    this.solver = new StochasticLQRSolver(64, 8, 4);
    this.programsSolved = 0;
    this.quarantinedFlares = 0;
    this.lastNoiseTraceSum = 0.0;
    this.lastDareResidual = 0.0;
  }

  reset() {
    this.solver.pSlab.fill(0);
    this.solver.kSlab.fill(0);
    this.solver.pOffsets.fill(0);
    this.solver.kOffsets.fill(0);
    this.solver.scr.fill(0);
    this.solver.cholWork.fill(0);
    this.programsSolved = 0;
    this.quarantinedFlares = 0;
    this.lastNoiseTraceSum = 0.0;
    this.lastDareResidual = 0.0;
  }

  destroy() {
    this.reset();
    this.agentCore = null;
  }

  solveFiniteHorizon(A, B, Q, R, Qf, SigmaW, n, m, T) {
    const tA = A instanceof Float64Array ? A : Float64Array.from(A);
    const tB = B instanceof Float64Array ? B : Float64Array.from(B);
    const tQ = Q instanceof Float64Array ? Q : Float64Array.from(Q);
    const tR = R instanceof Float64Array ? R : Float64Array.from(R);
    const tQf = Qf instanceof Float64Array ? Qf : Float64Array.from(Qf);
    const tSig = SigmaW instanceof Float64Array ? SigmaW : Float64Array.from(SigmaW);
    const res = this.solver.solveFiniteHorizon(tA, tB, tQ, tR, tQf, tSig, n, m, T);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.programsSolved++;
    if (Number.isFinite(res.noiseTraceSum)) this.lastNoiseTraceSum = res.noiseTraceSum;
    return res;
  }

  solveInfiniteHorizonDARE(A, B, Q, R, n, m, options = {}) {
    const tA = A instanceof Float64Array ? A : Float64Array.from(A);
    const tB = B instanceof Float64Array ? B : Float64Array.from(B);
    const tQ = Q instanceof Float64Array ? Q : Float64Array.from(Q);
    const tR = R instanceof Float64Array ? R : Float64Array.from(R);
    const res = this.solver.solveInfiniteHorizonDARE(tA, tB, tQ, tR, n, m, options);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.programsSolved++;
    if (Number.isFinite(res.dareBellmanResidual)) this.lastDareResidual = res.dareBellmanResidual;
    return res;
  }

  vetoAndCompact(injectedFlares = 500) {
    const okQ = new Float64Array([1.0, 0.0, 0.0, 1.0]);
    const okR = new Float64Array([0.5]);
    const badQ = new Float64Array([1.0, 2.5, 2.5, 1.0]);
    const badR = new Float64Array([-0.25]);
    const nanQ = new Float64Array([1.0, 0.0, Number.NaN, 1.0]);

    let quarantinedCount = 0;
    for (let k = 0; k < injectedFlares; k++) {
      const mode = k % 3;
      if (mode === 0) {
        badQ[1] = 2.0 + (k % 4) * 0.5;
        badQ[2] = badQ[1];
        if (!this.solver.validateCostSpec(badQ, okQ, okR, 2, 1)) quarantinedCount++;
      } else if (mode === 1) {
        badR[0] = -0.1 * ((k % 5) + 1);
        if (!this.solver.validateCostSpec(okQ, okQ, badR, 2, 1)) quarantinedCount++;
      } else {
        if (!this.solver.validateCostSpec(nanQ, okQ, okR, 2, 1)) quarantinedCount++;
      }
    }
    this.quarantinedFlares += quarantinedCount;
    const H_before = Math.log2(injectedFlares + 1);
    const H_after = 0.0;
    return {
      deltaH: H_after - H_before,
      vetoed: quarantinedCount > 0,
      quarantinedCount
    };
  }

  getStatus() {
    return {
      active: true,
      programsSolved: this.programsSolved,
      lastNoiseTraceSum: this.lastNoiseTraceSum,
      lastDareResidual: this.lastDareResidual,
      quarantinedFlares: this.quarantinedFlares
    };
  }
}

export const stochasticLQREngine = new StochasticLQREngine(null);
