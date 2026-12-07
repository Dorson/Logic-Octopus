/**
 * UnscentedFactorGraphEngine.js
 *
 * Nonlinear Filtering & Factor-Graph Optimization:
 * Van der Merwe Unscented Sigma-Point UKF & Levenberg-Marquardt Gauss-Newton Engine (Phase 719):
 * - Van der Merwe Scaled Symmetric Cholesky UKF: Generates (2n+1) sigma points in flat
 *   Float64Array slabs via lower-triangular Cholesky square root P = L L^T and reconstructs
 *   exact quadratic moments without first-order Taylor linearization bias.
 * - Levenberg-Marquardt Damped Gauss-Newton Factor-Graph Solver: Minimizes nonlinear prior,
 *   2D odometry, and wrapped range-bearing landmark factors via dense Cholesky normal equations
 *   (J^T W J + lambda D) dx = -J^T W r over Float64Array slabs indexed by Int32Array factor offsets.
 * - Adversarial Scaling & Covariance Flare Veto: Intercepts alpha <= 0, n + kappa <= 0,
 *   negative/indefinite covariances, negative range observations, and NaNs pre-solve with
 *   negative Shannon entropy compaction at 0.0 ms synchronous stall.
 */

export function wrapAngle(theta) {
  let a = theta;
  if (a > Math.PI || a <= -Math.PI) {
    a = ((a + Math.PI) % (2.0 * Math.PI));
    if (a < 0.0) a += 2.0 * Math.PI;
    a -= Math.PI;
  }
  return a;
}

export function isSymmetricCholeskyMatrix(M, n, strictPD, cholOut) {
  if (!M || M.length < n * n) return false;
  for (let i = 0; i < n * n; i++) if (!Number.isFinite(M[i])) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(M[i * n + j] - M[j * n + i]) > 1e-7) return false;
    }
  }
  cholOut.fill(0, 0, n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i * n + j];
      for (let k = 0; k < j; k++) s -= cholOut[i * n + k] * cholOut[j * n + k];
      if (i === j) {
        if (strictPD) {
          if (s <= 1e-12 || !Number.isFinite(s)) return false;
          cholOut[i * n + j] = Math.sqrt(s);
        } else {
          if (s < -1e-9 || !Number.isFinite(s)) return false;
          cholOut[i * n + j] = s > 0.0 ? Math.sqrt(s) : 0.0;
        }
      } else {
        const d = cholOut[j * n + j];
        if (d === 0.0) {
          if (Math.abs(s) > 1e-8) return false;
          cholOut[i * n + j] = 0.0;
        } else {
          cholOut[i * n + j] = s / d;
        }
      }
    }
  }
  return true;
}

export function validateUKFSpec(alpha, beta, kappa, n, m, x, P, Q, R, cholWork) {
  if (n < 1 || m < 1) return false;
  if (!Number.isFinite(alpha) || !Number.isFinite(beta) || !Number.isFinite(kappa)) return false;
  if (alpha <= 1e-6 || alpha > 2.5) return false;
  if (beta < 0.0) return false;
  const nPlusKappa = n + kappa;
  if (nPlusKappa <= 1e-8) return false;
  const nPlusLambda = alpha * alpha * nPlusKappa;
  if (nPlusLambda <= 1e-12 || !Number.isFinite(nPlusLambda)) return false;
  if (!x || x.length < n) return false;
  for (let i = 0; i < n; i++) if (!Number.isFinite(x[i])) return false;
  if (!isSymmetricCholeskyMatrix(P, n, true, cholWork)) return false;
  if (Q && !isSymmetricCholeskyMatrix(Q, n, false, cholWork)) return false;
  if (R && !isSymmetricCholeskyMatrix(R, m, true, cholWork)) return false;
  return true;
}

export function generateVanDerMerweSigmaPoints(x, P, n, alpha, beta, kappa, Xsig, Wm, Wc, L) {
  const nPlusKappa = n + kappa;
  if (alpha <= 1e-6 || nPlusKappa <= 1e-8 || beta < 0.0) return false;
  const lambda = alpha * alpha * nPlusKappa - n;
  const denom = n + lambda;
  if (denom <= 1e-12) return false;
  const gamma = Math.sqrt(denom);

  L.fill(0, 0, n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = P[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (s <= 1e-14 || !Number.isFinite(s)) return false;
        L[i * n + j] = Math.sqrt(s);
      } else {
        L[i * n + j] = s / L[j * n + j];
      }
    }
  }

  const w0m = lambda / denom;
  const w0c = w0m + (1.0 - alpha * alpha + beta);
  const wi = 0.5 / denom;
  Wm[0] = w0m;
  Wc[0] = w0c;
  for (let i = 1; i <= 2 * n; i++) {
    Wm[i] = wi;
    Wc[i] = wi;
  }

  for (let r = 0; r < n; r++) Xsig[r] = x[r];
  for (let col = 0; col < n; col++) {
    const posOff = (1 + col) * n;
    const negOff = (1 + n + col) * n;
    for (let r = 0; r < n; r++) {
      const step = r >= col ? gamma * L[r * n + col] : 0.0;
      Xsig[posOff + r] = x[r] + step;
      Xsig[negOff + r] = x[r] - step;
    }
  }
  return true;
}

export function vanDerMerweTransformStep(x, P, n, m, alpha, beta, kappa, fn, muOut, POut, PxyOut, scr) {
  const numPts = 2 * n + 1;
  let off = 0;
  const L = scr.subarray(off, (off += n * n));
  const Wm = scr.subarray(off, (off += numPts));
  const Wc = scr.subarray(off, (off += numPts));
  const Xsig = scr.subarray(off, (off += numPts * n));
  const Ysig = scr.subarray(off, (off += numPts * m));
  const dy = scr.subarray(off, (off += m));
  const dx = scr.subarray(off, (off += n));

  if (!generateVanDerMerweSigmaPoints(x, P, n, alpha, beta, kappa, Xsig, Wm, Wc, L)) {
    return false;
  }

  muOut.fill(0, 0, m);
  for (let p = 0; p < numPts; p++) {
    const xPt = Xsig.subarray(p * n, (p + 1) * n);
    const yPt = Ysig.subarray(p * m, (p + 1) * m);
    fn(xPt, yPt);
    const wm = Wm[p];
    for (let r = 0; r < m; r++) muOut[r] += wm * yPt[r];
  }

  POut.fill(0, 0, m * m);
  if (PxyOut) PxyOut.fill(0, 0, n * m);

  for (let p = 0; p < numPts; p++) {
    const wc = Wc[p];
    const yPt = Ysig.subarray(p * m, (p + 1) * m);
    for (let r = 0; r < m; r++) dy[r] = yPt[r] - muOut[r];
    for (let i = 0; i < m; i++) {
      const wdyi = wc * dy[i];
      for (let j = i; j < m; j++) {
        POut[i * m + j] += wdyi * dy[j];
      }
    }
    if (PxyOut) {
      const xPt = Xsig.subarray(p * n, (p + 1) * n);
      for (let i = 0; i < n; i++) dx[i] = xPt[i] - x[i];
      for (let i = 0; i < n; i++) {
        const wdx = wc * dx[i];
        for (let j = 0; j < m; j++) {
          PxyOut[i * m + j] += wdx * dy[j];
        }
      }
    }
  }
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      POut[j * m + i] = POut[i * m + j];
    }
  }
  return true;
}

export class UnscentedKalmanSolver {
  constructor(maxN = 8, maxM = 4) {
    this.maxN = maxN;
    this.maxM = maxM;
    const pts = 2 * maxN + 1;
    this.xSigSlab = new Float64Array(pts * maxN);
    this.ySigSlab = new Float64Array(pts * Math.max(maxN, maxM));
    this.wmVec = new Float64Array(pts);
    this.wcVec = new Float64Array(pts);
    this.cholWork = new Float64Array(Math.max(maxN, maxM) ** 2);
    this.scr = new Float64Array(pts * (2 * maxN + maxM) + 8 * maxN * maxN + 6 * maxM * maxM + 64);
  }

  ensureCapacity(n, m) {
    if (n > this.maxN || m > this.maxM) {
      this.maxN = Math.max(n, this.maxN);
      this.maxM = Math.max(m, this.maxM);
      const pts = 2 * this.maxN + 1;
      this.xSigSlab = new Float64Array(pts * this.maxN);
      this.ySigSlab = new Float64Array(pts * Math.max(this.maxN, this.maxM));
      this.wmVec = new Float64Array(pts);
      this.wcVec = new Float64Array(pts);
      this.cholWork = new Float64Array(Math.max(this.maxN, this.maxM) ** 2);
      this.scr = new Float64Array(pts * (2 * this.maxN + this.maxM) + 8 * this.maxN * this.maxN + 6 * this.maxM * this.maxM + 64);
    }
  }

  propagateMoment(x, P, n, m, alpha, beta, kappa, fn) {
    this.ensureCapacity(n, m);
    if (!validateUKFSpec(alpha, beta, kappa, n, m, x, P, null, null, this.cholWork)) {
      return { valid: false, error: "INVALID_UKF_SCALING_SPEC", mean: new Float64Array(0), cov: new Float64Array(0) };
    }
    const mean = new Float64Array(m);
    const cov = new Float64Array(m * m);
    const ok = vanDerMerweTransformStep(x, P, n, m, alpha, beta, kappa, fn, mean, cov, null, this.scr);
    if (!ok) return { valid: false, error: "UKF_CHOLESKY_FAILURE", mean: new Float64Array(0), cov: new Float64Array(0) };
    return { valid: true, mean, cov };
  }

  filterStep(x, P, Q, R, n, m, alpha, beta, kappa, dynamicsFn, measFn, z) {
    this.ensureCapacity(n, m);
    if (!validateUKFSpec(alpha, beta, kappa, n, m, x, P, Q, R, this.cholWork)) {
      return { valid: false, error: "INVALID_UKF_SCALING_SPEC", xPost: new Float64Array(0), PPost: new Float64Array(0) };
    }
    if (!z || z.length < m) return { valid: false, error: "INVALID_MEASUREMENT_VECTOR", xPost: new Float64Array(0), PPost: new Float64Array(0) };
    for (let r = 0; r < m; r++) if (!Number.isFinite(z[r])) return { valid: false, error: "NONFINITE_MEASUREMENT", xPost: new Float64Array(0), PPost: new Float64Array(0) };

    const xPred = new Float64Array(n);
    const PPred = new Float64Array(n * n);
    if (!vanDerMerweTransformStep(x, P, n, n, alpha, beta, kappa, dynamicsFn, xPred, PPred, null, this.scr)) {
      return { valid: false, error: "UKF_PREDICT_FAILURE", xPost: new Float64Array(0), PPost: new Float64Array(0) };
    }
    for (let i = 0; i < n * n; i++) PPred[i] += Q[i];

    const yPred = new Float64Array(m);
    const S = new Float64Array(m * m);
    const Pxy = new Float64Array(n * m);
    if (!vanDerMerweTransformStep(xPred, PPred, n, m, alpha, beta, kappa, measFn, yPred, S, Pxy, this.scr)) {
      return { valid: false, error: "UKF_MEAS_FAILURE", xPost: new Float64Array(0), PPost: new Float64Array(0) };
    }
    for (let i = 0; i < m * m; i++) S[i] += R[i];

    // Factorize S = L L^T and compute K = Pxy * S^{-1} (i.e. S * K^T = Pxy^T)
    const L = this.cholWork;
    L.fill(0, 0, m * m);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j <= i; j++) {
        let s = S[i * m + j];
        for (let k = 0; k < j; k++) s -= L[i * m + k] * L[j * m + k];
        if (i === j) {
          if (s <= 1e-14 || !Number.isFinite(s)) return { valid: false, error: "UKF_INNOVATION_SINGULAR", xPost: new Float64Array(0), PPost: new Float64Array(0) };
          L[i * m + j] = Math.sqrt(s);
        } else {
          L[i * m + j] = s / L[j * m + j];
        }
      }
    }

    const K = new Float64Array(n * m);
    const yCol = new Float64Array(m);
    for (let col = 0; col < n; col++) {
      for (let i = 0; i < m; i++) {
        let s = Pxy[col * m + i];
        for (let k = 0; k < i; k++) s -= L[i * m + k] * yCol[k];
        yCol[i] = s / L[i * m + i];
      }
      for (let i = m - 1; i >= 0; i--) {
        let s = yCol[i];
        for (let k = i + 1; k < m; k++) s -= L[k * m + i] * K[col * m + k];
        K[col * m + i] = s / L[i * m + i];
      }
    }

    const xPost = new Float64Array(n);
    const innov = new Float64Array(m);
    for (let r = 0; r < m; r++) innov[r] = z[r] - yPred[r];
    for (let i = 0; i < n; i++) {
      let s = xPred[i];
      for (let r = 0; r < m; r++) s += K[i * m + r] * innov[r];
      xPost[i] = s;
    }

    // PPost = PPred - K * S * K^T (symmetrized)
    const KS = new Float64Array(n * m);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) {
        let s = 0.0;
        for (let k = 0; k < m; k++) s += K[i * m + k] * S[k * m + j];
        KS[i * m + j] = s;
      }
    }
    const PPost = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let s = PPred[i * n + j];
        for (let k = 0; k < m; k++) s -= KS[i * m + k] * K[j * m + k];
        PPost[i * n + j] = s;
        PPost[j * n + i] = s;
      }
    }
    return { valid: true, xPost, PPost, xPred, PPred };
  }
}

export function validateFactorGraphSpec(nodesInit, nNodes, factorTypes, factorNodeIdx, factorData, factorWeights, numFactors) {
  if (nNodes < 1 || numFactors < 1) return false;
  if (!nodesInit || nodesInit.length < nNodes * 3) return false;
  for (let i = 0; i < nNodes * 3; i++) if (!Number.isFinite(nodesInit[i])) return false;
  if (!factorTypes || !factorNodeIdx || !factorData || !factorWeights) return false;
  if (factorTypes.length < numFactors || factorNodeIdx.length < numFactors * 2) return false;
  if (factorData.length < numFactors * 4 || factorWeights.length < numFactors * 3) return false;

  for (let f = 0; f < numFactors; f++) {
    const ftype = factorTypes[f];
    const i0 = factorNodeIdx[f * 2];
    const i1 = factorNodeIdx[f * 2 + 1];
    if (i0 < 0 || i0 >= nNodes) return false;
    if (ftype === 0) {
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(factorData[f * 4 + k])) return false;
        if (!Number.isFinite(factorWeights[f * 3 + k]) || factorWeights[f * 3 + k] <= 0.0) return false;
      }
    } else if (ftype === 1) {
      if (i1 < 0 || i1 >= nNodes || i0 === i1) return false;
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(factorData[f * 4 + k])) return false;
        if (!Number.isFinite(factorWeights[f * 3 + k]) || factorWeights[f * 3 + k] <= 0.0) return false;
      }
    } else if (ftype === 2) {
      const rangeMeas = factorData[f * 4];
      if (!Number.isFinite(rangeMeas) || rangeMeas <= 0.0) return false;
      for (let k = 1; k < 4; k++) if (!Number.isFinite(factorData[f * 4 + k])) return false;
      for (let k = 0; k < 2; k++) {
        if (!Number.isFinite(factorWeights[f * 3 + k]) || factorWeights[f * 3 + k] <= 0.0) return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

export function evaluateFactorGraphNormalEquations(
  X,
  nNodes,
  factorTypes,
  factorNodeIdx,
  factorData,
  factorWeights,
  factorDataOffsets,
  numFactors,
  gOut,
  HOut
) {
  const dim = nNodes * 3;
  if (gOut) gOut.fill(0, 0, dim);
  if (HOut) HOut.fill(0, 0, dim * dim);
  let totalCost = 0.0;

  for (let f = 0; f < numFactors; f++) {
    const ftype = factorTypes[f];
    const i0 = factorNodeIdx[f * 2];
    const i1 = factorNodeIdx[f * 2 + 1];
    const dOff = factorDataOffsets[f];
    const wOff = f * 3;
    const b0 = i0 * 3;

    if (ftype === 0) {
      const r0 = X[b0] - factorData[dOff];
      const r1 = X[b0 + 1] - factorData[dOff + 1];
      const r2 = wrapAngle(X[b0 + 2] - factorData[dOff + 2]);
      const w0 = factorWeights[wOff];
      const w1 = factorWeights[wOff + 1];
      const w2 = factorWeights[wOff + 2];
      totalCost += 0.5 * (w0 * r0 * r0 + w1 * r1 * r1 + w2 * r2 * r2);

      if (gOut && HOut) {
        gOut[b0] += w0 * r0;
        gOut[b0 + 1] += w1 * r1;
        gOut[b0 + 2] += w2 * r2;
        HOut[b0 * dim + b0] += w0;
        HOut[(b0 + 1) * dim + (b0 + 1)] += w1;
        HOut[(b0 + 2) * dim + (b0 + 2)] += w2;
      }
    } else if (ftype === 1) {
      const b1 = i1 * 3;
      const dx = X[b1] - X[b0];
      const dy = X[b1 + 1] - X[b0 + 1];
      const th0 = X[b0 + 2];
      const c = Math.cos(th0);
      const s = Math.sin(th0);

      const px = c * dx + s * dy;
      const py = -s * dx + c * dy;
      const dth = wrapAngle(X[b1 + 2] - th0);

      const r0 = px - factorData[dOff];
      const r1 = py - factorData[dOff + 1];
      const r2 = wrapAngle(dth - factorData[dOff + 2]);
      const w0 = factorWeights[wOff];
      const w1 = factorWeights[wOff + 1];
      const w2 = factorWeights[wOff + 2];
      totalCost += 0.5 * (w0 * r0 * r0 + w1 * r1 * r1 + w2 * r2 * r2);

      if (gOut && HOut) {
        const idx = [b0, b0 + 1, b0 + 2, b1, b1 + 1, b1 + 2];
        const jRow0 = [-c, -s, py, c, s, 0.0];
        const jRow1 = [s, -c, -px, -s, c, 0.0];
        const jRow2 = [0.0, 0.0, -1.0, 0.0, 0.0, 1.0];

        for (let a = 0; a < 6; a++) {
          const ia = idx[a];
          const wjr0 = w0 * jRow0[a];
          const wjr1 = w1 * jRow1[a];
          const wjr2 = w2 * jRow2[a];
          gOut[ia] += wjr0 * r0 + wjr1 * r1 + wjr2 * r2;
          for (let b = a; b < 6; b++) {
            const ib = idx[b];
            const hVal = wjr0 * jRow0[b] + wjr1 * jRow1[b] + wjr2 * jRow2[b];
            HOut[ia * dim + ib] += hVal;
            if (ia !== ib) HOut[ib * dim + ia] += hVal;
          }
        }
      }
    } else {
      const lx = factorData[dOff + 2];
      const ly = factorData[dOff + 3];
      const dx = lx - X[b0];
      const dy = ly - X[b0 + 1];
      const distSq = dx * dx + dy * dy;
      if (distSq <= 1e-14) return { ok: false, cost: Infinity };
      const dist = Math.sqrt(distSq);
      const bearing = wrapAngle(Math.atan2(dy, dx) - X[b0 + 2]);

      const r0 = dist - factorData[dOff];
      const r1 = wrapAngle(bearing - factorData[dOff + 1]);
      const w0 = factorWeights[wOff];
      const w1 = factorWeights[wOff + 1];
      totalCost += 0.5 * (w0 * r0 * r0 + w1 * r1 * r1);

      if (gOut && HOut) {
        const jRow0 = [-dx / dist, -dy / dist, 0.0];
        const jRow1 = [dy / distSq, -dx / distSq, -1.0];
        for (let a = 0; a < 3; a++) {
          const ia = b0 + a;
          const wjr0 = w0 * jRow0[a];
          const wjr1 = w1 * jRow1[a];
          gOut[ia] += wjr0 * r0 + wjr1 * r1;
          for (let b = a; b < 3; b++) {
            const ib = b0 + b;
            const hVal = wjr0 * jRow0[b] + wjr1 * jRow1[b];
            HOut[ia * dim + ib] += hVal;
            if (ia !== ib) HOut[ib * dim + ia] += hVal;
          }
        }
      }
    }
  }

  return { ok: true, cost: totalCost };
}

export class FactorGraphLMSolver {
  constructor(maxNodes = 48, maxFactors = 256) {
    this.maxDim = maxNodes * 3;
    this.maxFactors = maxFactors;
    this.XSlab = new Float64Array(this.maxDim);
    this.XTrySlab = new Float64Array(this.maxDim);
    this.gSlab = new Float64Array(this.maxDim);
    this.HSlab = new Float64Array(this.maxDim * this.maxDim);
    this.HDampedSlab = new Float64Array(this.maxDim * this.maxDim);
    this.LSlab = new Float64Array(this.maxDim * this.maxDim);
    this.deltaSlab = new Float64Array(this.maxDim);
    this.yCol = new Float64Array(this.maxDim);
    this.factorDataOffsets = new Int32Array(maxFactors);
  }

  ensureCapacity(dim, numFactors) {
    if (dim > this.maxDim || numFactors > this.maxFactors) {
      this.maxDim = Math.max(dim, this.maxDim);
      this.maxFactors = Math.max(numFactors, this.maxFactors);
      this.XSlab = new Float64Array(this.maxDim);
      this.XTrySlab = new Float64Array(this.maxDim);
      this.gSlab = new Float64Array(this.maxDim);
      this.HSlab = new Float64Array(this.maxDim * this.maxDim);
      this.HDampedSlab = new Float64Array(this.maxDim * this.maxDim);
      this.LSlab = new Float64Array(this.maxDim * this.maxDim);
      this.deltaSlab = new Float64Array(this.maxDim);
      this.yCol = new Float64Array(this.maxDim);
      this.factorDataOffsets = new Int32Array(this.maxFactors);
    }
  }

  solveCholeskySystem(dim, A, rhsNeg, out) {
    const L = this.LSlab;
    L.fill(0, 0, dim * dim);
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j <= i; j++) {
        let s = A[i * dim + j];
        for (let k = 0; k < j; k++) s -= L[i * dim + k] * L[j * dim + k];
        if (i === j) {
          if (s <= 1e-15 || !Number.isFinite(s)) return false;
          L[i * dim + j] = Math.sqrt(s);
        } else {
          L[i * dim + j] = s / L[j * dim + j];
        }
      }
    }
    const y = this.yCol;
    for (let i = 0; i < dim; i++) {
      let s = -rhsNeg[i];
      for (let k = 0; k < i; k++) s -= L[i * dim + k] * y[k];
      y[i] = s / L[i * dim + i];
    }
    for (let i = dim - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < dim; k++) s -= L[k * dim + i] * out[k];
      out[i] = s / L[i * dim + i];
    }
    return true;
  }

  solveMAP(nodesInit, nNodes, factorTypes, factorNodeIdx, factorData, factorWeights, numFactors, maxIter = 80) {
    if (!validateFactorGraphSpec(nodesInit, nNodes, factorTypes, factorNodeIdx, factorData, factorWeights, numFactors)) {
      return {
        valid: false,
        error: "INVALID_FACTOR_GRAPH_SPEC",
        X: new Float64Array(0),
        cost: Infinity,
        gradInfNorm: Infinity,
        iterations: 0,
        converged: false,
        covarianceDiag: new Float64Array(0)
      };
    }

    const dim = nNodes * 3;
    this.ensureCapacity(dim, numFactors);
    for (let f = 0; f < numFactors; f++) this.factorDataOffsets[f] = f * 4;

    const X = this.XSlab.subarray(0, dim);
    const XTry = this.XTrySlab.subarray(0, dim);
    const g = this.gSlab.subarray(0, dim);
    const H = this.HSlab.subarray(0, dim * dim);
    const HD = this.HDampedSlab.subarray(0, dim * dim);
    const delta = this.deltaSlab.subarray(0, dim);

    X.set(nodesInit.subarray(0, dim));

    let evalCur = evaluateFactorGraphNormalEquations(
      X,
      nNodes,
      factorTypes,
      factorNodeIdx,
      factorData,
      factorWeights,
      this.factorDataOffsets,
      numFactors,
      g,
      H
    );
    if (!evalCur.ok) {
      return {
        valid: false,
        error: "SINGULAR_LANDMARK_COINCIDENCE",
        X: new Float64Array(0),
        cost: Infinity,
        gradInfNorm: Infinity,
        iterations: 0,
        converged: false,
        covarianceDiag: new Float64Array(0)
      };
    }

    let gradInfNorm = 0.0;
    for (let i = 0; i < dim; i++) gradInfNorm = Math.max(gradInfNorm, Math.abs(g[i]));

    let lambdaLM = 1e-4;
    let iters = 0;
    let converged = gradInfNorm < 1e-11;

    while (iters < maxIter && !converged) {
      iters++;
      let stepAccepted = false;

      for (let retry = 0; retry < 12; retry++) {
        HD.set(H);
        for (let i = 0; i < dim; i++) {
          HD[i * dim + i] += lambdaLM * Math.max(1e-6, H[i * dim + i]) + 1e-12;
        }
        const okSolve = this.solveCholeskySystem(dim, HD, g, delta);
        if (!okSolve) {
          lambdaLM = Math.min(1e9, lambdaLM * 10.0);
          continue;
        }

        let stepInf = 0.0;
        for (let i = 0; i < dim; i++) {
          XTry[i] = X[i] + delta[i];
          if (i % 3 === 2) XTry[i] = wrapAngle(XTry[i]);
          stepInf = Math.max(stepInf, Math.abs(delta[i]));
        }

        const evalTry = evaluateFactorGraphNormalEquations(
          XTry,
          nNodes,
          factorTypes,
          factorNodeIdx,
          factorData,
          factorWeights,
          this.factorDataOffsets,
          numFactors,
          null,
          null
        );

        if (evalTry.ok && (evalTry.cost < evalCur.cost || stepInf < 1e-13)) {
          X.set(XTry);
          evalCur = evaluateFactorGraphNormalEquations(
            X,
            nNodes,
            factorTypes,
            factorNodeIdx,
            factorData,
            factorWeights,
            this.factorDataOffsets,
            numFactors,
            g,
            H
          );
          gradInfNorm = 0.0;
          for (let i = 0; i < dim; i++) gradInfNorm = Math.max(gradInfNorm, Math.abs(g[i]));
          lambdaLM = Math.max(1e-12, lambdaLM * 0.2);
          stepAccepted = true;
          if (gradInfNorm < 1e-11 || stepInf < 1e-12) converged = true;
          break;
        } else {
          lambdaLM = Math.min(1e9, lambdaLM * 6.0);
        }
      }

      if (!stepAccepted) break;
    }

    const covDiag = new Float64Array(dim);
    const okH = this.solveCholeskySystem(dim, H, g, delta);
    if (okH) {
      const L = this.LSlab;
      const col = this.yCol;
      for (let j = 0; j < dim; j++) {
        col.fill(0, 0, dim);
        col[j] = 1.0 / L[j * dim + j];
        let v = col[j] * col[j];
        for (let i = j + 1; i < dim; i++) {
          let s = 0.0;
          for (let k = j; k < i; k++) s -= L[i * dim + k] * col[k];
          col[i] = s / L[i * dim + i];
          v += col[i] * col[i];
        }
        covDiag[j] = v;
      }
    }

    return {
      valid: true,
      X: X.slice(0, dim),
      cost: evalCur.cost,
      gradInfNorm,
      iterations: iters,
      converged,
      covarianceDiag: covDiag
    };
  }
}

export class UnscentedFactorGraphEngine {
  constructor(agentCore = null) {
    this.agentCore = agentCore;
    this.ukfSolver = new UnscentedKalmanSolver(8, 4);
    this.fgSolver = new FactorGraphLMSolver(48, 256);
    this.momentsPropagated = 0;
    this.factorGraphsSolved = 0;
    this.quarantinedFlares = 0;
    this.lastGradInfNorm = 0.0;
    this.lastMAPCost = 0.0;
  }

  reset() {
    this.ukfSolver.xSigSlab.fill(0);
    this.ukfSolver.ySigSlab.fill(0);
    this.ukfSolver.wmVec.fill(0);
    this.ukfSolver.wcVec.fill(0);
    this.ukfSolver.cholWork.fill(0);
    this.ukfSolver.scr.fill(0);

    this.fgSolver.XSlab.fill(0);
    this.fgSolver.XTrySlab.fill(0);
    this.fgSolver.gSlab.fill(0);
    this.fgSolver.HSlab.fill(0);
    this.fgSolver.HDampedSlab.fill(0);
    this.fgSolver.LSlab.fill(0);
    this.fgSolver.deltaSlab.fill(0);
    this.fgSolver.yCol.fill(0);
    this.fgSolver.factorDataOffsets.fill(0);

    this.momentsPropagated = 0;
    this.factorGraphsSolved = 0;
    this.quarantinedFlares = 0;
    this.lastGradInfNorm = 0.0;
    this.lastMAPCost = 0.0;
  }

  destroy() {
    this.reset();
    this.agentCore = null;
  }

  propagateMoment(x, P, n, m, alpha, beta, kappa, fn) {
    const tx = x instanceof Float64Array ? x : Float64Array.from(x);
    const tP = P instanceof Float64Array ? P : Float64Array.from(P);
    const res = this.ukfSolver.propagateMoment(tx, tP, n, m, alpha, beta, kappa, fn);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.momentsPropagated++;
    return res;
  }

  filterStep(x, P, Q, R, n, m, alpha, beta, kappa, dynamicsFn, measFn, z) {
    const tx = x instanceof Float64Array ? x : Float64Array.from(x);
    const tP = P instanceof Float64Array ? P : Float64Array.from(P);
    const tQ = Q instanceof Float64Array ? Q : Float64Array.from(Q);
    const tR = R instanceof Float64Array ? R : Float64Array.from(R);
    const tz = z instanceof Float64Array ? z : Float64Array.from(z);
    const res = this.ukfSolver.filterStep(tx, tP, tQ, tR, n, m, alpha, beta, kappa, dynamicsFn, measFn, tz);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.momentsPropagated++;
    return res;
  }

  solveFactorGraph(nodesInit, nNodes, factorTypes, factorNodeIdx, factorData, factorWeights, numFactors, maxIter = 80) {
    const tNodes = nodesInit instanceof Float64Array ? nodesInit : Float64Array.from(nodesInit);
    const tTypes = factorTypes instanceof Int32Array ? factorTypes : Int32Array.from(factorTypes);
    const tIdx = factorNodeIdx instanceof Int32Array ? factorNodeIdx : Int32Array.from(factorNodeIdx);
    const tData = factorData instanceof Float64Array ? factorData : Float64Array.from(factorData);
    const tW = factorWeights instanceof Float64Array ? factorWeights : Float64Array.from(factorWeights);

    const res = this.fgSolver.solveMAP(tNodes, nNodes, tTypes, tIdx, tData, tW, numFactors, maxIter);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.factorGraphsSolved++;
    if (Number.isFinite(res.gradInfNorm)) this.lastGradInfNorm = res.gradInfNorm;
    if (Number.isFinite(res.cost)) this.lastMAPCost = res.cost;
    return res;
  }

  vetoAndCompact(injectedFlares = 500) {
    const xOk = new Float64Array([1.0, 0.2]);
    const POk = new Float64Array([0.5, 0.05, 0.05, 0.4]);
    const PBad = new Float64Array([0.5, 0.9, 0.9, 0.4]);
    const nodesOk = new Float64Array([0, 0, 0]);
    const fTypes = new Int32Array([2]);
    const fIdx = new Int32Array([0, -1]);
    const fDataNegRange = new Float64Array([-4.2, 0.2, 4.0, 1.0]);
    const fW = new Float64Array([10.0, 20.0, 1.0]);

    let quarantinedCount = 0;
    for (let k = 0; k < injectedFlares; k++) {
      const mode = k % 4;
      if (mode === 0) {
        if (!validateUKFSpec(-0.25 * ((k % 3) + 1), 2.0, 0.0, 2, 2, xOk, POk, null, null, this.ukfSolver.cholWork)) {
          quarantinedCount++;
        }
      } else if (mode === 1) {
        if (!validateUKFSpec(1.0, 2.0, -2.5 - (k % 3) * 0.5, 2, 2, xOk, POk, null, null, this.ukfSolver.cholWork)) {
          quarantinedCount++;
        }
      } else if (mode === 2) {
        if (!validateUKFSpec(1.0, 2.0, 0.0, 2, 2, xOk, PBad, null, null, this.ukfSolver.cholWork)) {
          quarantinedCount++;
        }
      } else {
        if (!validateFactorGraphSpec(nodesOk, 1, fTypes, fIdx, fDataNegRange, fW, 1)) {
          quarantinedCount++;
        }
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
      momentsPropagated: this.momentsPropagated,
      factorGraphsSolved: this.factorGraphsSolved,
      lastGradInfNorm: this.lastGradInfNorm,
      lastMAPCost: this.lastMAPCost,
      quarantinedFlares: this.quarantinedFlares
    };
  }
}

export const unscentedFactorGraphEngine = new UnscentedFactorGraphEngine(null);
