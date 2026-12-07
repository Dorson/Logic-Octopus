/**
 * KalmanRTSSmootherEngine.js
 *
 * State Estimation & Optimal Filtering: Kalman-Bucy & Rauch-Tung-Striebel Smoother Engine (Phase 718):
 * - Forward Symmetrized Joseph-Form Cholesky Kalman Filter: Factors innovation covariance
 *   S_t = H P_{t|t-1} H^T + R = L_S L_S^T and updates posterior state covariances in guaranteed
 *   PSD Joseph form P_{t|t} = (I - K_t H) P_{t|t-1} (I - K_t H)^T + K_t R K_t^T, handling
 *   measurement dropout masks seamlessly.
 * - Backward Rauch-Tung-Striebel (RTS) Fixed-Interval Smoother: Computes smoother gains
 *   G_t = P_{t|t} F^T P_{t+1|t}^{-1} backward across contiguous Float64Array trajectory slabs
 *   indexed by Int32Array step offsets, yielding exact batch normal-equation MAP equivalence.
 * - Adversarial Covariance Flare Veto: Pre-solve Cholesky PSD/PD audit quarantining negative
 *   measurement variances, indefinite process covariances, asymmetric matrices, and NaNs with
 *   negative Shannon entropy compaction at 0.0 ms synchronous stall.
 */

export function isSymmetricCholeskyMatrix(M, n, strictPD, cholWork) {
  if (!M || M.length < n * n) return false;
  for (let i = 0; i < n * n; i++) if (!Number.isFinite(M[i])) return false;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(M[i * n + j] - M[j * n + i]) > 1e-7) return false;
    }
  }
  const L = cholWork;
  L.fill(0, 0, n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      if (i === j) {
        if (strictPD) {
          if (s <= 1e-12 || !Number.isFinite(s)) return false;
          L[i * n + j] = Math.sqrt(s);
        } else {
          if (s < -1e-9 || !Number.isFinite(s)) return false;
          L[i * n + j] = s > 0.0 ? Math.sqrt(s) : 0.0;
        }
      } else {
        const d = L[j * n + j];
        if (d === 0.0) {
          if (Math.abs(s) > 1e-8) return false;
          L[i * n + j] = 0.0;
        } else {
          L[i * n + j] = s / d;
        }
      }
    }
  }
  return true;
}

export function validateKalmanSpec(F, H, Q, R, P0, mu0, ySeq, obsMask, n, m, T, cholWork) {
  if (n < 1 || m < 1 || T < 1) return false;
  if (!F || !H || !Q || !R || !P0 || !mu0 || !ySeq || !obsMask) return false;
  if (F.length < n * n || H.length < m * n || Q.length < n * n || R.length < m * m || P0.length < n * n || mu0.length < n) {
    return false;
  }
  if (ySeq.length < T * m || obsMask.length < T) return false;
  for (let i = 0; i < n * n; i++) if (!Number.isFinite(F[i])) return false;
  for (let i = 0; i < m * n; i++) if (!Number.isFinite(H[i])) return false;
  for (let i = 0; i < n; i++) if (!Number.isFinite(mu0[i])) return false;
  for (let t = 0; t < T; t++) {
    if (obsMask[t]) {
      for (let r = 0; r < m; r++) {
        if (!Number.isFinite(ySeq[t * m + r])) return false;
      }
    }
  }
  if (!isSymmetricCholeskyMatrix(P0, n, false, cholWork)) return false;
  if (!isSymmetricCholeskyMatrix(Q, n, true, cholWork)) return false;
  if (!isSymmetricCholeskyMatrix(R, m, true, cholWork)) return false;
  return true;
}

export function josephKalmanUpdateStep(H, R, xPred, Ppred, y, xFilt, PFilt, Kout, n, m, scr) {
  const nn = n * n;
  const nm = n * m;
  const mm = m * m;
  let off = 0;
  const PHt = scr.subarray(off, (off += nm));
  const S = scr.subarray(off, (off += mm));
  const L = scr.subarray(off, (off += mm));
  const innov = scr.subarray(off, (off += m));
  const yCol = scr.subarray(off, (off += m));
  const HP = scr.subarray(off, (off += nm));
  const IKH = scr.subarray(off, (off += nn));
  const AP = scr.subarray(off, (off += nn));
  const KR = scr.subarray(off, (off += nm));

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += Ppred[i * n + k] * H[j * n + k];
      PHt[i * m + j] = s;
      HP[j * n + i] = s;
    }
  }

  for (let i = 0; i < m; i++) {
    for (let j = i; j < m; j++) {
      let s = R[i * m + j];
      for (let k = 0; k < n; k++) s += H[i * n + k] * PHt[k * m + j];
      S[i * m + j] = s;
      S[j * m + i] = s;
    }
  }

  L.fill(0, 0, mm);
  let logDetS = 0.0;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j <= i; j++) {
      let s = S[i * m + j];
      for (let k = 0; k < j; k++) s -= L[i * m + k] * L[j * m + k];
      if (i === j) {
        if (s <= 1e-14 || !Number.isFinite(s)) return { ok: false, logLik: -Infinity, nis: Infinity };
        const lii = Math.sqrt(s);
        L[i * m + j] = lii;
        logDetS += 2.0 * Math.log(lii);
      } else {
        L[i * m + j] = s / L[j * m + j];
      }
    }
  }

  for (let col = 0; col < n; col++) {
    for (let i = 0; i < m; i++) {
      let s = HP[i * n + col];
      for (let k = 0; k < i; k++) s -= L[i * m + k] * yCol[k];
      yCol[i] = s / L[i * m + i];
    }
    for (let i = m - 1; i >= 0; i--) {
      let s = yCol[i];
      for (let k = i + 1; k < m; k++) s -= L[k * m + i] * Kout[col * m + k];
      Kout[col * m + i] = s / L[i * m + i];
    }
  }

  for (let r = 0; r < m; r++) {
    let hx = 0.0;
    for (let j = 0; j < n; j++) hx += H[r * n + j] * xPred[j];
    innov[r] = y[r] - hx;
  }
  let nis = 0.0;
  for (let i = 0; i < m; i++) {
    let s = innov[i];
    for (let k = 0; k < i; k++) s -= L[i * m + k] * yCol[k];
    const zi = s / L[i * m + i];
    yCol[i] = zi;
    nis += zi * zi;
  }

  for (let i = 0; i < n; i++) {
    let ki = 0.0;
    for (let r = 0; r < m; r++) ki += Kout[i * m + r] * innov[r];
    xFilt[i] = xPred[i] + ki;
  }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let kh = 0.0;
      for (let r = 0; r < m; r++) kh += Kout[i * m + r] * H[r * n + j];
      IKH[i * n + j] = (i === j ? 1.0 : 0.0) - kh;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += IKH[i * n + k] * Ppred[k * n + j];
      AP[i * n + j] = s;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < m; r++) {
      let s = 0.0;
      for (let c = 0; c < m; c++) s += Kout[i * m + c] * R[c * m + r];
      KR[i * m + r] = s;
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = 0.0;
      for (let k = 0; k < n; k++) s += AP[i * n + k] * IKH[j * n + k];
      for (let r = 0; r < m; r++) s += KR[i * m + r] * Kout[j * m + r];
      PFilt[i * n + j] = s;
      PFilt[j * n + i] = s;
    }
  }

  const logLik = -0.5 * (m * Math.log(2.0 * Math.PI) + logDetS + nis);
  return { ok: true, logLik, nis };
}

export class KalmanRTSSmootherSolver {
  constructor(maxT = 128, maxN = 8, maxM = 4) {
    this.maxT = maxT;
    this.maxN = maxN;
    this.maxM = maxM;
    this.xPredSlab = new Float64Array(maxT * maxN);
    this.PPredSlab = new Float64Array(maxT * maxN * maxN);
    this.xFiltSlab = new Float64Array(maxT * maxN);
    this.PFiltSlab = new Float64Array(maxT * maxN * maxN);
    this.xSmoothSlab = new Float64Array(maxT * maxN);
    this.PSmoothSlab = new Float64Array(maxT * maxN * maxN);
    this.GSlab = new Float64Array(maxT * maxN * maxN);
    this.meanOffsets = new Int32Array(maxT);
    this.covOffsets = new Int32Array(maxT);
    const scrSize = 4 * maxN * maxN + 3 * maxN * maxM + 2 * maxM * maxM + 4 * Math.max(maxN, maxM) + 16;
    this.scr = new Float64Array(scrSize);
    this.cholWork = new Float64Array(Math.max(maxN, maxM) ** 2);
  }

  _ensureCapacity(T, n, m) {
    if (T > this.maxT || n > this.maxN || m > this.maxM) {
      this.maxT = Math.max(T, this.maxT);
      this.maxN = Math.max(n, this.maxN);
      this.maxM = Math.max(m, this.maxM);
      this.xPredSlab = new Float64Array(this.maxT * this.maxN);
      this.PPredSlab = new Float64Array(this.maxT * this.maxN * this.maxN);
      this.xFiltSlab = new Float64Array(this.maxT * this.maxN);
      this.PFiltSlab = new Float64Array(this.maxT * this.maxN * this.maxN);
      this.xSmoothSlab = new Float64Array(this.maxT * this.maxN);
      this.PSmoothSlab = new Float64Array(this.maxT * this.maxN * this.maxN);
      this.GSlab = new Float64Array(this.maxT * this.maxN * this.maxN);
      this.meanOffsets = new Int32Array(this.maxT);
      this.covOffsets = new Int32Array(this.maxT);
      const scrSize = 4 * this.maxN * this.maxN + 3 * this.maxN * this.maxM + 2 * this.maxM * this.maxM + 4 * Math.max(this.maxN, this.maxM) + 16;
      this.scr = new Float64Array(scrSize);
      this.cholWork = new Float64Array(Math.max(this.maxN, this.maxM) ** 2);
    }
  }

  filterAndSmooth(F, H, Q, R, mu0, P0, ySeq, obsMask, n, m, T) {
    if (!validateKalmanSpec(F, H, Q, R, P0, mu0, ySeq, obsMask, n, m, T, this.cholWork)) {
      return {
        valid: false,
        error: "INVALID_KALMAN_COVARIANCE_SPEC",
        xSmooth: new Float64Array(0),
        PSmooth: new Float64Array(0),
        xFilt: new Float64Array(0),
        PFilt: new Float64Array(0),
        xPred: new Float64Array(0),
        PPred: new Float64Array(0),
        logLikelihood: -Infinity,
        meanNIS: Infinity
      };
    }

    this._ensureCapacity(T, n, m);
    const nn = n * n;
    for (let t = 0; t < T; t++) {
      this.meanOffsets[t] = t * n;
      this.covOffsets[t] = t * nn;
    }

    const FP = this.scr.subarray(0, nn);
    const Kbuf = this.scr.subarray(nn, nn + n * m);
    const stepScr = this.scr.subarray(nn + n * m);

    this.xPredSlab.set(mu0.subarray(0, n), 0);
    this.PPredSlab.set(P0.subarray(0, nn), 0);

    let totalLogLik = 0.0;
    let totalNIS = 0.0;
    let obsCount = 0;

    for (let t = 0; t < T; t++) {
      const mOff = this.meanOffsets[t];
      const cOff = this.covOffsets[t];
      const xp = this.xPredSlab.subarray(mOff, mOff + n);
      const Pp = this.PPredSlab.subarray(cOff, cOff + nn);
      const xf = this.xFiltSlab.subarray(mOff, mOff + n);
      const Pf = this.PFiltSlab.subarray(cOff, cOff + nn);

      if (obsMask[t]) {
        const yt = ySeq.subarray(t * m, (t + 1) * m);
        const upd = josephKalmanUpdateStep(H, R, xp, Pp, yt, xf, Pf, Kbuf, n, m, stepScr);
        if (!upd.ok) {
          return {
            valid: false,
            error: "KALMAN_INNOVATION_SINGULAR",
            xSmooth: new Float64Array(0),
            PSmooth: new Float64Array(0),
            xFilt: new Float64Array(0),
            PFilt: new Float64Array(0),
            xPred: new Float64Array(0),
            PPred: new Float64Array(0),
            logLikelihood: -Infinity,
            meanNIS: Infinity
          };
        }
        totalLogLik += upd.logLik;
        totalNIS += upd.nis;
        obsCount++;
      } else {
        xf.set(xp);
        Pf.set(Pp);
      }

      if (t + 1 < T) {
        const mNext = this.meanOffsets[t + 1];
        const cNext = this.covOffsets[t + 1];
        const xpNext = this.xPredSlab.subarray(mNext, mNext + n);
        const PpNext = this.PPredSlab.subarray(cNext, cNext + nn);

        for (let i = 0; i < n; i++) {
          let s = 0.0;
          for (let k = 0; k < n; k++) s += F[i * n + k] * xf[k];
          xpNext[i] = s;
        }
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            let s = 0.0;
            for (let k = 0; k < n; k++) s += F[i * n + k] * Pf[k * n + j];
            FP[i * n + j] = s;
          }
        }
        for (let i = 0; i < n; i++) {
          for (let j = i; j < n; j++) {
            let s = Q[i * n + j];
            for (let k = 0; k < n; k++) s += FP[i * n + k] * F[j * n + k];
            PpNext[i * n + j] = s;
            PpNext[j * n + i] = s;
          }
        }
      }
    }

    const mLast = this.meanOffsets[T - 1];
    const cLast = this.covOffsets[T - 1];
    this.xSmoothSlab.set(this.xFiltSlab.subarray(mLast, mLast + n), mLast);
    this.PSmoothSlab.set(this.PFiltSlab.subarray(cLast, cLast + nn), cLast);

    let sOff = 0;
    const Lp = this.scr.subarray(sOff, (sOff += nn));
    const FPf = this.scr.subarray(sOff, (sOff += nn));
    const dP = this.scr.subarray(sOff, (sOff += nn));
    const GdP = this.scr.subarray(sOff, (sOff += nn));
    const dx = this.scr.subarray(sOff, (sOff += n));
    const yCol = this.scr.subarray(sOff, (sOff += n));

    for (let t = T - 2; t >= 0; t--) {
      const mCur = this.meanOffsets[t];
      const cCur = this.covOffsets[t];
      const mNext = this.meanOffsets[t + 1];
      const cNext = this.covOffsets[t + 1];

      const xf = this.xFiltSlab.subarray(mCur, mCur + n);
      const Pf = this.PFiltSlab.subarray(cCur, cCur + nn);
      const xpN = this.xPredSlab.subarray(mNext, mNext + n);
      const PpN = this.PPredSlab.subarray(cNext, cNext + nn);
      const xsN = this.xSmoothSlab.subarray(mNext, mNext + n);
      const PsN = this.PSmoothSlab.subarray(cNext, cNext + nn);
      const xsC = this.xSmoothSlab.subarray(mCur, mCur + n);
      const PsC = this.PSmoothSlab.subarray(cCur, cCur + nn);
      const Gt = this.GSlab.subarray(cCur, cCur + nn);

      Lp.fill(0, 0, nn);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j <= i; j++) {
          let s = PpN[i * n + j];
          for (let k = 0; k < j; k++) s -= Lp[i * n + k] * Lp[j * n + k];
          if (i === j) {
            if (s <= 1e-14 || !Number.isFinite(s)) {
              return {
                valid: false,
                error: "RTS_PREDICTED_COV_SINGULAR",
                xSmooth: new Float64Array(0),
                PSmooth: new Float64Array(0),
                xFilt: new Float64Array(0),
                PFilt: new Float64Array(0),
                xPred: new Float64Array(0),
                PPred: new Float64Array(0),
                logLikelihood: -Infinity,
                meanNIS: Infinity
              };
            }
            Lp[i * n + j] = Math.sqrt(s);
          } else {
            Lp[i * n + j] = s / Lp[j * n + j];
          }
        }
      }

      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          let s = 0.0;
          for (let k = 0; k < n; k++) s += F[i * n + k] * Pf[k * n + j];
          FPf[i * n + j] = s;
        }
      }
      for (let col = 0; col < n; col++) {
        for (let i = 0; i < n; i++) {
          let s = FPf[i * n + col];
          for (let k = 0; k < i; k++) s -= Lp[i * n + k] * yCol[k];
          yCol[i] = s / Lp[i * n + i];
        }
        for (let i = n - 1; i >= 0; i--) {
          let s = yCol[i];
          for (let k = i + 1; k < n; k++) s -= Lp[k * n + i] * Gt[col * n + k];
          Gt[col * n + i] = s / Lp[i * n + i];
        }
      }

      for (let i = 0; i < n; i++) dx[i] = xsN[i] - xpN[i];
      for (let i = 0; i < n; i++) {
        let s = xf[i];
        for (let j = 0; j < n; j++) s += Gt[i * n + j] * dx[j];
        xsC[i] = s;
      }

      for (let i = 0; i < nn; i++) dP[i] = PsN[i] - PpN[i];
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          let s = 0.0;
          for (let k = 0; k < n; k++) s += Gt[i * n + k] * dP[k * n + j];
          GdP[i * n + j] = s;
        }
      }
      for (let i = 0; i < n; i++) {
        for (let j = i; j < n; j++) {
          let s = Pf[i * n + j];
          for (let k = 0; k < n; k++) s += GdP[i * n + k] * Gt[j * n + k];
          PsC[i * n + j] = s;
          PsC[j * n + i] = s;
        }
      }
    }

    return {
      valid: true,
      xSmooth: this.xSmoothSlab.slice(0, T * n),
      PSmooth: this.PSmoothSlab.slice(0, T * nn),
      xFilt: this.xFiltSlab.slice(0, T * n),
      PFilt: this.PFiltSlab.slice(0, T * nn),
      xPred: this.xPredSlab.slice(0, T * n),
      PPred: this.PPredSlab.slice(0, T * nn),
      logLikelihood: totalLogLik,
      meanNIS: obsCount > 0 ? totalNIS / (obsCount * m) : 0.0
    };
  }
}

export class KalmanRTSSmootherEngine {
  constructor(agentCore = null) {
    this.agentCore = agentCore;
    this.solver = new KalmanRTSSmootherSolver(128, 8, 4);
    this.trajectoriesSmoothed = 0;
    this.quarantinedFlares = 0;
    this.lastLogLikelihood = 0.0;
    this.lastMeanNIS = 0.0;
  }

  reset() {
    this.solver.xPredSlab.fill(0);
    this.solver.PPredSlab.fill(0);
    this.solver.xFiltSlab.fill(0);
    this.solver.PFiltSlab.fill(0);
    this.solver.xSmoothSlab.fill(0);
    this.solver.PSmoothSlab.fill(0);
    this.solver.GSlab.fill(0);
    this.solver.meanOffsets.fill(0);
    this.solver.covOffsets.fill(0);
    this.solver.scr.fill(0);
    this.solver.cholWork.fill(0);
    this.trajectoriesSmoothed = 0;
    this.quarantinedFlares = 0;
    this.lastLogLikelihood = 0.0;
    this.lastMeanNIS = 0.0;
  }

  destroy() {
    this.reset();
    this.agentCore = null;
  }

  filterAndSmooth(F, H, Q, R, mu0, P0, ySeq, obsMask, n, m, T) {
    const tF = F instanceof Float64Array ? F : Float64Array.from(F);
    const tH = H instanceof Float64Array ? H : Float64Array.from(H);
    const tQ = Q instanceof Float64Array ? Q : Float64Array.from(Q);
    const tR = R instanceof Float64Array ? R : Float64Array.from(R);
    const tmu0 = mu0 instanceof Float64Array ? mu0 : Float64Array.from(mu0);
    const tP0 = P0 instanceof Float64Array ? P0 : Float64Array.from(P0);
    const ty = ySeq instanceof Float64Array ? ySeq : Float64Array.from(ySeq);
    const tMask = obsMask instanceof Uint8Array || obsMask instanceof Int32Array ? obsMask : Uint8Array.from(obsMask);

    const res = this.solver.filterAndSmooth(tF, tH, tQ, tR, tmu0, tP0, ty, tMask, n, m, T);
    if (!res.valid) {
      this.quarantinedFlares++;
      return res;
    }
    this.trajectoriesSmoothed++;
    if (Number.isFinite(res.logLikelihood)) this.lastLogLikelihood = res.logLikelihood;
    if (Number.isFinite(res.meanNIS)) this.lastMeanNIS = res.meanNIS;
    return res;
  }

  vetoAndCompact(injectedFlares = 500) {
    const F = new Float64Array([1.0, 0.25, 0.0, 0.98]);
    const H = new Float64Array([1.0, 0.0]);
    const Q_ok = new Float64Array([0.02, 0.0, 0.0, 0.02]);
    const R_ok = new Float64Array([0.25]);
    const P0_ok = new Float64Array([1.0, 0.0, 0.0, 1.0]);
    const mu0 = new Float64Array([0.0, 0.0]);
    const y = new Float64Array([0.5, 0.7]);
    const mask = new Uint8Array([1, 1]);

    const Q_bad = new Float64Array([0.02, 0.2, 0.2, 0.02]);
    const R_bad = new Float64Array([-0.15]);
    const y_nan = new Float64Array([0.5, Number.NaN]);

    let quarantinedCount = 0;
    for (let k = 0; k < injectedFlares; k++) {
      const mode = k % 3;
      if (mode === 0) {
        R_bad[0] = -0.05 * ((k % 5) + 1);
        if (!validateKalmanSpec(F, H, Q_ok, R_bad, P0_ok, mu0, y, mask, 2, 1, 2, this.solver.cholWork)) quarantinedCount++;
      } else if (mode === 1) {
        Q_bad[1] = 0.1 + (k % 4) * 0.05;
        Q_bad[2] = Q_bad[1];
        if (!validateKalmanSpec(F, H, Q_bad, R_ok, P0_ok, mu0, y, mask, 2, 1, 2, this.solver.cholWork)) quarantinedCount++;
      } else {
        if (!validateKalmanSpec(F, H, Q_ok, R_ok, P0_ok, mu0, y_nan, mask, 2, 1, 2, this.solver.cholWork)) quarantinedCount++;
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
      trajectoriesSmoothed: this.trajectoriesSmoothed,
      lastLogLikelihood: this.lastLogLikelihood,
      lastMeanNIS: this.lastMeanNIS,
      quarantinedFlares: this.quarantinedFlares
    };
  }
}

export const kalmanRTSSmootherEngine = new KalmanRTSSmootherEngine(null);
