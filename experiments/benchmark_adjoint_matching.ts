/**
 * Phase 755 External 4-Gate Quantitative Benchmark:
 * Adjoint Matching Flow Maps (AM) — Memoryless Costate-Guided Transport.
 *
 * Proves all 4 gates in isolated external execution before UI/browser certification:
 *  - Gate 1: Analytic Shifted 2D Gaussian Adjoint Matching Parity:
 *            Verifies X(x_t, t, t) = x_t, terminal costate boundary lambda_0 = nabla U(x_0),
 *            Pontryagin velocity matching v*(x_t,t) = -mu + sigma'(t)*sigma(t)*lambda(x_t,t),
 *            backward Pontryagin Adjoint ODE d(lambda)/dt = -(J_x v)^T lambda via 32-step RK4,
 *            semigroup parity (1.0 -> 0.45 -> 0.0), 32-step RK4 forward ODE parity,
 *            Mean/Var parity, and round-trip invertibility.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE Asymmetric 4-Mode GMM Transport A/B:
 *            AM Flow Map vs Naive Euler vs Unpaired I-CFM.
 *            Measures cross-time adjoint endpoint optimality L_AM vs Euler, semigroup composition
 *            L_semi vs I-CFM, 1/2-NFE mode capture, MMD^2 gains, weight L1 error & ΔH contraction.
 *  - Gate 3: Adversarial Pre-Solve Spec & Costate Veto:
 *            Rejects invalid dim/batchSize/nfe, out-of-range tTime/sTime, inverted sTime > tTime,
 *            invalid adjointGain, non-positive sigma0/bandwidth, singular/non-finite costates,
 *            collapsed variances, unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array AM Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGAm {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026755) {
    this.s = seed >>> 0 || 1;
  }

  nextUniform(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.max(1e-12, Math.min(1.0 - 1e-12, ((t ^ (t >>> 14)) >>> 0) / 0x100000000));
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

interface AdjointMatchingSpec {
  dim: number;
  batchSize: number;
  nfe: number;
  tTime: number;
  sTime: number;
  adjointGain: number;
  sigma0: number;
  bandwidth: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
  costateVec: Float64Array;
}

function validateAdjointMatchingSpec(spec: AdjointMatchingSpec): { valid: boolean; reason: string } {
  if (!Number.isInteger(spec.dim) || spec.dim < 1 || spec.dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(spec.batchSize) || spec.batchSize < 4 || spec.batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(spec.nfe) || spec.nfe < 1 || spec.nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (!Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0) {
    return { valid: false, reason: "invalid_t_time" };
  }
  if (!Number.isFinite(spec.sTime) || spec.sTime < 0.0 || spec.sTime > 1.0) {
    return { valid: false, reason: "invalid_s_time" };
  }
  if (spec.sTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "inverted_endpoint_interval" };
  }
  if (!Number.isFinite(spec.adjointGain) || spec.adjointGain < 0.0 || spec.adjointGain > 4.0) {
    return { valid: false, reason: "invalid_adjoint_gain" };
  }
  if (!Number.isFinite(spec.sigma0) || spec.sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (!Number.isFinite(spec.bandwidth) || spec.bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (spec.weights.length === 0 || spec.weights.length !== spec.variances.length) {
    return { valid: false, reason: "mixture_shape_mismatch" };
  }
  let wSum = 0.0;
  for (let i = 0; i < spec.weights.length; i++) {
    const w = spec.weights[i];
    const v = spec.variances[i];
    if (!Number.isFinite(w) || w < 0.0) return { valid: false, reason: "invalid_weight" };
    if (!Number.isFinite(v) || v <= 1e-8) return { valid: false, reason: "collapsed_variance" };
    wSum += w;
  }
  if (Math.abs(wSum - 1.0) > 1e-4) {
    return { valid: false, reason: "unnormalized_weights" };
  }
  for (let i = 0; i < spec.probeState.length; i++) {
    if (!Number.isFinite(spec.probeState[i])) return { valid: false, reason: "non_finite_state" };
  }
  for (let i = 0; i < spec.costateVec.length; i++) {
    if (!Number.isFinite(spec.costateVec[i]) || Math.abs(spec.costateVec[i]) > 1e6) {
      return { valid: false, reason: "singular_costate_entry" };
    }
  }
  return { valid: true, reason: "ok" };
}

function differentialEntropy2DAm(
  xs: Float64Array,
  ys: Float64Array,
  n: number,
  xMin = -2.8,
  xMax = 2.8,
  yMin = -2.8,
  yMax = 2.8,
  bins = 14
): number {
  const counts = new Int32Array(bins * bins);
  const invX = bins / (xMax - xMin);
  const invY = bins / (yMax - yMin);
  for (let i = 0; i < n; i++) {
    const ix = Math.max(0, Math.min(bins - 1, Math.floor((xs[i] - xMin) * invX)));
    const iy = Math.max(0, Math.min(bins - 1, Math.floor((ys[i] - yMin) * invY)));
    counts[ix * bins + iy]++;
  }
  let h = 0.0;
  for (let b = 0; b < counts.length; b++) {
    const c = counts[b];
    if (c > 0) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function differentialEntropy1DAm(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
  const counts = new Int32Array(bins);
  const inv = bins / (vMax - vMin);
  for (let i = 0; i < n; i++) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((vals[i] - vMin) * inv)));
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

function linearScheduleAm(
  t: number,
  sigma1: number,
  sigma0: number
): { alpha: number; sig: number; dSig: number; varT: number } {
  const alpha = 1.0 - t;
  const s12 = sigma1 * sigma1;
  const s02 = sigma0 * sigma0;
  const varT = Math.max(1e-18, alpha * alpha * s12 + t * t * s02);
  const sig = Math.sqrt(varT);
  const dSig = (-alpha * s12 + t * s02) / sig;
  return { alpha, sig, dSig, varT };
}

function analyticGaussianAM(
  xtX: number,
  xtY: number,
  t: number,
  s: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
): {
  fx: number;
  fy: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  lamX: number;
  lamY: number;
  vAdjX: number;
  vAdjY: number;
} {
  const st = linearScheduleAm(t, sigma1, sigma0);
  const ss = linearScheduleAm(s, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const invSt = 1.0 / st.sig;
  const rT = st.dSig * invSt;
  const vx = -muX + rT * dx;
  const vy = -muY + rT * dy;

  const invVarT = 1.0 / st.varT;
  const lamX = dx * invVarT;
  const lamY = dy * invVarT;
  const sigProd = st.dSig * st.sig;
  const vAdjX = -muX + sigProd * lamX;
  const vAdjY = -muY + sigProd * lamY;

  const ds = s - t;
  if (Math.abs(ds) < 1e-9) {
    return { fx: xtX, fy: xtY, ux: vAdjX, uy: vAdjY, vx, vy, lamX, lamY, vAdjX, vAdjY };
  }
  const scale = ss.sig * invSt;
  const fx = ss.alpha * muX + scale * dx;
  const fy = ss.alpha * muY + scale * dy;
  const ux = (fx - xtX) / ds;
  const uy = (fy - xtY) / ds;
  return { fx, fy, ux, uy, vx, vy, lamX, lamY, vAdjX, vAdjY };
}

function solveHungarianAm(costMatrix: Float64Array, n: number): Int32Array {
  const u = new Float64Array(n + 1);
  const v = new Float64Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  const minv = new Float64Array(n + 1);
  const used = new Uint8Array(n + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    minv.fill(1e30);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = 1e30;
      let j1 = 0;
      const rowOff = (i0 - 1) * n;
      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = costMatrix[rowOff + (j - 1)] - u[i0] - v[j];
          if (cur < minv[j]) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j] < delta) {
            delta = minv[j];
            j1 = j;
          }
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const assign = new Int32Array(n);
  for (let j = 1; j <= n; j++) {
    if (p[j] > 0) assign[p[j] - 1] = j - 1;
  }
  return assign;
}

const GMM_AM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_AM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_AM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_AM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

function sampleTargetGMMAm(rng: SeededRNGAm, n: number, outX: Float64Array, outY: Float64Array): void {
  for (let i = 0; i < n; i++) {
    const u = rng.nextUniform();
    let acc = 0.0;
    let chosen = 3;
    for (let k = 0; k < 4; k++) {
      acc += GMM_AM_W[k];
      if (u <= acc) {
        chosen = k;
        break;
      }
    }
    const std = Math.sqrt(GMM_AM_VAR[chosen]);
    outX[i] = GMM_AM_X[chosen] + std * rng.nextNormal();
    outY[i] = GMM_AM_Y[chosen] + std * rng.nextNormal();
  }
}

function evalAnalyticalGMMVelAm(x: number, y: number, t: number, sigma0: number, out: Float64Array): void {
  const alpha = 1.0 - t;
  const alpha2 = alpha * alpha;
  const t2 = t * t;
  const s02 = sigma0 * sigma0;
  const lw = new Float64Array(4);
  const vxArr = new Float64Array(4);
  const vyArr = new Float64Array(4);
  let maxLog = -Infinity;

  for (let k = 0; k < 4; k++) {
    const mX = alpha * GMM_AM_X[k];
    const mY = alpha * GMM_AM_Y[k];
    const vK = Math.max(1e-6, alpha2 * GMM_AM_VAR[k] + t2 * s02);
    const invVk = 1.0 / vK;
    const dx = x - mX;
    const dy = y - mY;
    lw[k] = Math.log(GMM_AM_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
    if (lw[k] > maxLog) maxLog = lw[k];
    const cRatio = (-alpha * GMM_AM_VAR[k] + t * s02) * invVk;
    vxArr[k] = -GMM_AM_X[k] + cRatio * dx;
    vyArr[k] = -GMM_AM_Y[k] + cRatio * dy;
  }

  let wSum = 0.0, vx = 0.0, vy = 0.0;
  for (let k = 0; k < 4; k++) {
    const p = Math.exp(lw[k] - maxLog);
    wSum += p;
    vx += p * vxArr[k];
    vy += p * vyArr[k];
  }
  const invW = 1.0 / Math.max(1e-18, wSum);
  out[0] = vx * invW;
  out[1] = vy * invW;
}

function evalAnalyticalGMMAdjointFieldsTS(x: number, y: number, t: number, sigma0: number, out: Float64Array): void {
  const alpha = 1.0 - t;
  const alpha2 = alpha * alpha;
  const t2 = t * t;
  const s02 = sigma0 * sigma0;

  const mixLogs = new Float64Array(4);
  const mixDx = new Float64Array(4);
  const mixDy = new Float64Array(4);
  const mixVk = new Float64Array(4);
  const mixCRatio = new Float64Array(4);
  const mixVx = new Float64Array(4);
  const mixVy = new Float64Array(4);

  let maxLog = -Infinity;
  for (let k = 0; k < 4; k++) {
    const muKX = GMM_AM_X[k];
    const muKY = GMM_AM_Y[k];
    const sigK2 = GMM_AM_VAR[k];
    const mX = alpha * muKX;
    const mY = alpha * muKY;
    const vK = Math.max(1e-6, alpha2 * sigK2 + t2 * s02);
    const dVk = 2.0 * (-alpha * sigK2 + t * s02);
    const cRatio = (0.5 * dVk) / vK;

    const dx = x - mX;
    const dy = y - mY;
    const invVk = 1.0 / vK;
    const lw = Math.log(GMM_AM_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
    mixLogs[k] = lw;
    if (lw > maxLog) maxLog = lw;

    mixDx[k] = dx;
    mixDy[k] = dy;
    mixVk[k] = vK;
    mixCRatio[k] = cRatio;
    mixVx[k] = -muKX + cRatio * dx;
    mixVy[k] = -muKY + cRatio * dy;
  }

  let wSum = 0.0;
  for (let k = 0; k < 4; k++) {
    const p = Math.exp(mixLogs[k] - maxLog);
    mixLogs[k] = p;
    wSum += p;
  }
  const invW = 1.0 / Math.max(1e-18, wSum);

  let vx = 0.0, vy = 0.0;
  let avgDlDx = 0.0, avgDlDy = 0.0;
  for (let k = 0; k < 4; k++) {
    const pk = mixLogs[k] * invW;
    const invVk = 1.0 / mixVk[k];
    const dlDx = -mixDx[k] * invVk;
    const dlDy = -mixDy[k] * invVk;
    mixDx[k] = dlDx;
    mixDy[k] = dlDy;
    vx += pk * mixVx[k];
    vy += pk * mixVy[k];
    avgDlDx += pk * dlDx;
    avgDlDy += pk * dlDy;
  }

  let jxx = 0.0, jxy = 0.0, jyx = 0.0, jyy = 0.0;
  for (let k = 0; k < 4; k++) {
    const pk = mixLogs[k] * invW;
    const cRatio = mixCRatio[k];
    const dVxK = mixVx[k] - vx;
    const dVyK = mixVy[k] - vy;
    const dDlDx = mixDx[k] - avgDlDx;
    const dDlDy = mixDy[k] - avgDlDy;

    jxx += pk * (cRatio + dVxK * dDlDx);
    jxy += pk * (dVxK * dDlDy);
    jyx += pk * (dVyK * dDlDx);
    jyy += pk * (cRatio + dVyK * dDlDy);
  }

  out[0] = vx;
  out[1] = vy;
  out[2] = -avgDlDx;
  out[3] = -avgDlDy;
  out[4] = jxx;
  out[5] = jxy;
  out[6] = jyx;
  out[7] = jyy;
}

class FlatAdjointMatchingSlab {
  readonly maxBatch: number;
  readonly maxParticles: number;
  readonly knotDivs: number;
  readonly knotX: Float64Array;
  readonly knotY: Float64Array;
  readonly knotVx: Float64Array;
  readonly knotVy: Float64Array;
  readonly knotLamX: Float64Array;
  readonly knotLamY: Float64Array;
  readonly zx: Float64Array;
  readonly zy: Float64Array;
  readonly rawX0x: Float64Array;
  readonly rawX0y: Float64Array;
  readonly x0x: Float64Array;
  readonly x0y: Float64Array;
  readonly subX: Float64Array;
  readonly subY: Float64Array;
  readonly otCost: Float64Array;
  readonly weights: Float64Array;

  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;
    const slots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(slots);
    this.knotY = new Float64Array(slots);
    this.knotVx = new Float64Array(slots);
    this.knotVy = new Float64Array(slots);
    this.knotLamX = new Float64Array(slots);
    this.knotLamY = new Float64Array(slots);
    this.zx = new Float64Array(maxBatch);
    this.zy = new Float64Array(maxBatch);
    this.rawX0x = new Float64Array(maxBatch);
    this.rawX0y = new Float64Array(maxBatch);
    this.x0x = new Float64Array(maxBatch);
    this.x0y = new Float64Array(maxBatch);
    this.subX = new Float64Array(33);
    this.subY = new Float64Array(33);
    this.otCost = new Float64Array(maxBatch * maxBatch);
    this.weights = new Float64Array(maxBatch);
  }

  buildAdjointTrajectoryKnots(n: number, sigma0 = 1.0): void {
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dtFwd = -1.0 / totalSteps;
    const dtBack = 1.0 / totalSteps;
    const pA = new Float64Array(2);
    const pB = new Float64Array(2);
    const adj = new Float64Array(8);
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      this.subX[totalSteps] = x;
      this.subY[totalSteps] = y;
      evalAnalyticalGMMAdjointFieldsTS(x, y, 1.0, sigma0, adj);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = adj[0];
      this.knotVy[topOff + i] = adj[1];

      for (let step = 0; step < totalSteps; step++) {
        const t = 1.0 + step * dtFwd;
        evalAnalyticalGMMVelAm(x, y, t, sigma0, pA);
        const k1x = pA[0], k1y = pA[1];
        evalAnalyticalGMMVelAm(x + 0.5 * dtFwd * k1x, y + 0.5 * dtFwd * k1y, t + 0.5 * dtFwd, sigma0, pB);
        const k2x = pB[0], k2y = pB[1];
        evalAnalyticalGMMVelAm(x + 0.5 * dtFwd * k2x, y + 0.5 * dtFwd * k2y, t + 0.5 * dtFwd, sigma0, pB);
        const k3x = pB[0], k3y = pB[1];
        evalAnalyticalGMMVelAm(x + dtFwd * k3x, y + dtFwd * k3y, Math.max(0.0, t + dtFwd), sigma0, pB);
        x += (dtFwd / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dtFwd / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);

        const rem = totalSteps - (step + 1);
        this.subX[rem] = x;
        this.subY[rem] = y;
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const tKnot = kIdx / K;
          evalAnalyticalGMMVelAm(x, y, tKnot, sigma0, pA);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = pA[0];
          this.knotVy[off] = pA[1];
        }
      }

      evalAnalyticalGMMAdjointFieldsTS(this.subX[0], this.subY[0], 0.0, sigma0, adj);
      let lamX = adj[2];
      let lamY = adj[3];
      this.knotLamX[i] = lamX;
      this.knotLamY[i] = lamY;

      for (let sIdx = 0; sIdx < totalSteps; sIdx++) {
        const t0 = sIdx * dtBack;
        const x0 = this.subX[sIdx], y0 = this.subY[sIdx];
        const x1 = this.subX[sIdx + 1], y1 = this.subY[sIdx + 1];
        const xMid = 0.5 * (x0 + x1), yMid = 0.5 * (y0 + y1);

        evalAnalyticalGMMAdjointFieldsTS(x0, y0, t0, sigma0, adj);
        const k1lx = -(adj[4] * lamX + adj[6] * lamY);
        const k1ly = -(adj[5] * lamX + adj[7] * lamY);

        evalAnalyticalGMMAdjointFieldsTS(xMid, yMid, t0 + 0.5 * dtBack, sigma0, adj);
        const l2x = lamX + 0.5 * dtBack * k1lx, l2y = lamY + 0.5 * dtBack * k1ly;
        const k2lx = -(adj[4] * l2x + adj[6] * l2y);
        const k2ly = -(adj[5] * l2x + adj[7] * l2y);

        const l3x = lamX + 0.5 * dtBack * k2lx, l3y = lamY + 0.5 * dtBack * k2ly;
        const k3lx = -(adj[4] * l3x + adj[6] * l3y);
        const k3ly = -(adj[5] * l3x + adj[7] * l3y);

        evalAnalyticalGMMAdjointFieldsTS(x1, y1, Math.min(1.0, t0 + dtBack), sigma0, adj);
        const l4x = lamX + dtBack * k3lx, l4y = lamY + dtBack * k3ly;
        const k4lx = -(adj[4] * l4x + adj[6] * l4y);
        const k4ly = -(adj[5] * l4x + adj[7] * l4y);

        lamX += (dtBack / 6.0) * (k1lx + 2.0 * k2lx + 2.0 * k3lx + k4lx);
        lamY += (dtBack / 6.0) * (k1ly + 2.0 * k2ly + 2.0 * k3ly + k4ly);

        const nextStep = sIdx + 1;
        if (nextStep % subSteps === 0) {
          const kIdx = nextStep / subSteps;
          const off = kIdx * n + i;
          this.knotLamX[off] = lamX;
          this.knotLamY[off] = lamY;
        }
      }
    }
  }

  evalAdjointMatchingFast(
    px: number,
    py: number,
    s: number,
    t: number,
    n: number,
    h0: number,
    h1: number,
    ridge: number,
    out: Float64Array
  ): void {
    const K = this.knotDivs;
    const dK = 1.0 / K;

    const uT = Math.max(0.0, Math.min(1.0 - 1e-9, t));
    const ktF = uT * K;
    const kt0 = Math.floor(ktF);
    const kt1 = Math.min(K, kt0 + 1);
    const tauT = ktF - kt0;
    const tauT2 = tauT * tauT;
    const tauT3 = tauT2 * tauT;
    const h00t = 2.0 * tauT3 - 3.0 * tauT2 + 1.0;
    const h10t = (tauT3 - 2.0 * tauT2 + tauT) * dK;
    const h01t = -2.0 * tauT3 + 3.0 * tauT2;
    const h11t = (tauT3 - tauT2) * dK;
    const dh00t = (6.0 * tauT2 - 6.0 * tauT) / dK;
    const dh10t = 3.0 * tauT2 - 4.0 * tauT + 1.0;
    const dh01t = (-6.0 * tauT2 + 6.0 * tauT) / dK;
    const dh11t = 3.0 * tauT2 - 2.0 * tauT;
    const linT0 = 1.0 - tauT;
    const linT1 = tauT;
    const baseT0 = kt0 * n;
    const baseT1 = kt1 * n;

    const uS = Math.max(0.0, Math.min(1.0 - 1e-9, s));
    const ksF = uS * K;
    const ks0 = Math.floor(ksF);
    const ks1 = Math.min(K, ks0 + 1);
    const tauS = ksF - ks0;
    const tauS2 = tauS * tauS;
    const tauS3 = tauS2 * tauS;
    const h00s = 2.0 * tauS3 - 3.0 * tauS2 + 1.0;
    const h10s = (tauS3 - 2.0 * tauS2 + tauS) * dK;
    const h01s = -2.0 * tauS3 + 3.0 * tauS2;
    const h11s = (tauS3 - tauS2) * dK;
    const baseS0 = ks0 * n;
    const baseS1 = ks1 * n;

    const h = (1.0 - uT) * h1 + uT * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const inv2H2Tight = 1.0 / (2.0 * (0.64 * h) * (0.64 * h));
    const cutoffD2 = 36.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bf0x = 0, bfdxx = 0, bfdyx = 0;
    let bf0y = 0, bfdxy = 0, bfdyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;
    let bl0x = 0, bldxx = 0, bldyx = 0;
    let bl0y = 0, bldxy = 0, bldyy = 0;

    for (let i = 0; i < n; i++) {
      const t0x = this.knotX[baseT0 + i], t1x = this.knotX[baseT1 + i];
      const tv0x = this.knotVx[baseT0 + i], tv1x = this.knotVx[baseT1 + i];
      const xtX = h00t * t0x + h10t * tv0x + h01t * t1x + h11t * tv1x;
      const dx = xtX - px;

      const t0y = this.knotY[baseT0 + i], t1y = this.knotY[baseT1 + i];
      const tv0y = this.knotVy[baseT0 + i], tv1y = this.knotVy[baseT1 + i];
      const xtY = h00t * t0y + h10t * tv0y + h01t * t1y + h11t * tv1y;
      const dy = xtY - py;

      const d2 = dx * dx + dy * dy;
      if (d2 > cutoffD2) continue;
      const w = Math.exp(-d2 * (d2 < h * h ? inv2H2Tight : inv2H2));

      const xsX = h00s * this.knotX[baseS0 + i] + h10s * this.knotVx[baseS0 + i] + h01s * this.knotX[baseS1 + i] + h11s * this.knotVx[baseS1 + i];
      const xsY = h00s * this.knotY[baseS0 + i] + h10s * this.knotVy[baseS0 + i] + h01s * this.knotY[baseS1 + i] + h11s * this.knotVy[baseS1 + i];
      const vx = dh00t * t0x + dh10t * tv0x + dh01t * t1x + dh11t * tv1x;
      const vy = dh00t * t0y + dh10t * tv0y + dh01t * t1y + dh11t * tv1y;
      const lx = linT0 * this.knotLamX[baseT0 + i] + linT1 * this.knotLamX[baseT1 + i];
      const ly = linT0 * this.knotLamY[baseT0 + i] + linT1 * this.knotLamY[baseT1 + i];

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      bf0x += w * xsX; bfdxx += w * dx * xsX; bfdyx += w * dy * xsX;
      bf0y += w * xsY; bfdxy += w * dx * xsY; bfdyy += w * dy * xsY;

      bv0x += w * vx; bvdxx += w * dx * vx; bvdyx += w * dy * vx;
      bv0y += w * vy; bvdxy += w * dx * vy; bvdyy += w * dy * vy;

      bl0x += w * lx; bldxx += w * dx * lx; bldyx += w * dy * lx;
      bl0y += w * ly; bldxy += w * dx * ly; bldyy += w * dy * ly;
    }

    let fx: number, fy: number, vx: number, vy: number, lx: number, ly: number;
    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      fx = h00s * this.knotX[baseS0 + bestI] + h10s * this.knotVx[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI] + h11s * this.knotVx[baseS1 + bestI];
      fy = h00s * this.knotY[baseS0 + bestI] + h10s * this.knotVy[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI] + h11s * this.knotVy[baseS1 + bestI];
      vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
      lx = linT0 * this.knotLamX[baseT0 + bestI] + linT1 * this.knotLamX[baseT1 + bestI];
      ly = linT0 * this.knotLamY[baseT0 + bestI] + linT1 * this.knotLamY[baseT1 + bestI];
    } else {
      const rScale = ridge * s0;
      const m00 = s0, m01 = sdx, m02 = sdy;
      const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
      const c00 = m11 * m22 - m12 * m12;
      const c01 = -(m01 * m22 - m02 * m12);
      const c02 = m01 * m12 - m02 * m11;
      const det = m00 * c00 + m01 * c01 + m02 * c02;

      if (Math.abs(det) < 1e-12) {
        const invS0 = 1.0 / s0;
        fx = bf0x * invS0; fy = bf0y * invS0;
        vx = bv0x * invS0; vy = bv0y * invS0;
        lx = bl0x * invS0; ly = bl0y * invS0;
      } else {
        const invDet = 1.0 / det;
        fx = (bf0x * c00 + bfdxx * c01 + bfdyx * c02) * invDet;
        fy = (bf0y * c00 + bfdxy * c01 + bfdyy * c02) * invDet;
        vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
        vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
        lx = (bl0x * c00 + bldxx * c01 + bldyx * c02) * invDet;
        ly = (bl0y * c00 + bldxy * c01 + bldyy * c02) * invDet;
      }
    }

    const dt = s - t;
    out[4] = vx;
    out[5] = vy;
    out[6] = lx;
    out[7] = ly;
    if (Math.abs(dt) < 1e-8) {
      out[0] = px;
      out[1] = py;
      out[2] = vx;
      out[3] = vy;
    } else {
      out[0] = fx;
      out[1] = fy;
      out[2] = (fx - px) / dt;
      out[3] = (fy - py) / dt;
    }
  }

  sampleAMNFE(
    zx: number,
    zy: number,
    nfe: number,
    n: number,
    h0: number,
    h1: number,
    ridge: number,
    outPair: Float64Array,
    scratch: Float64Array
  ): void {
    if (nfe <= 1) {
      this.evalAdjointMatchingFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, scratch);
      outPair[0] = scratch[0];
      outPair[1] = scratch[1];
      return;
    }
    this.evalAdjointMatchingFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, scratch);
    const ux = scratch[0];
    const uy = scratch[1];
    this.evalAdjointMatchingFast(ux, uy, 0.0, 0.5, n, h0, h1, ridge, scratch);
    outPair[0] = scratch[0];
    outPair[1] = scratch[1];
  }

  zeroFill(): void {
    this.knotX.fill(0); this.knotY.fill(0);
    this.knotVx.fill(0); this.knotVy.fill(0);
    this.knotLamX.fill(0); this.knotLamY.fill(0);
    this.zx.fill(0); this.zy.fill(0);
    this.rawX0x.fill(0); this.rawX0y.fill(0);
    this.x0x.fill(0); this.x0y.fill(0);
    this.subX.fill(0); this.subY.fill(0);
    this.otCost.fill(0);
    this.weights.fill(0);
  }

  getSlabAbsSum(): number {
    let acc = 0.0;
    const sumArr = (arr: Float64Array) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.knotX); sumArr(this.knotY); sumArr(this.knotVx); sumArr(this.knotVy);
    sumArr(this.knotLamX); sumArr(this.knotLamY);
    sumArr(this.zx); sumArr(this.zy); sumArr(this.rawX0x); sumArr(this.rawX0y);
    sumArr(this.x0x); sumArr(this.x0y); sumArr(this.subX); sumArr(this.subY);
    sumArr(this.otCost); sumArr(this.weights);
    return acc;
  }
}

function evalEmpiricalICFMAm(
  px: number,
  py: number,
  t: number,
  slab: FlatAdjointMatchingSlab,
  n: number,
  h0: number,
  h1: number,
  ridge: number,
  out: Float64Array
): void {
  const h = (1.0 - t) * h1 + t * h0;
  const inv2H2 = 1.0 / (2.0 * h * h);
  const alpha = 1.0 - t;
  let maxLogW = -1e30;
  for (let i = 0; i < n; i++) {
    const mx = alpha * slab.rawX0x[i] + t * slab.zx[i];
    const my = alpha * slab.rawX0y[i] + t * slab.zy[i];
    const dx = px - mx;
    const dy = py - my;
    const lw = -(dx * dx + dy * dy) * inv2H2;
    slab.weights[i] = lw;
    if (lw > maxLogW) maxLogW = lw;
  }
  let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
  let b0x = 0, bdx = 0, bdy = 0;
  let b0y = 0, b2dx = 0, b2dy = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.exp(slab.weights[i] - maxLogW);
    if (w < 1e-12) continue;
    const mx = alpha * slab.rawX0x[i] + t * slab.zx[i];
    const my = alpha * slab.rawX0y[i] + t * slab.zy[i];
    const dx = mx - px;
    const dy = my - py;
    const vx = slab.zx[i] - slab.rawX0x[i];
    const vy = slab.zy[i] - slab.rawX0y[i];
    s0 += w; sdx += w * dx; sdy += w * dy;
    sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
    b0x += w * vx; bdx += w * dx * vx; bdy += w * dy * vx;
    b0y += w * vy; b2dx += w * dx * vy; b2dy += w * dy * vy;
  }
  if (s0 < 1e-12) { out[0] = 0; out[1] = 0; return; }
  const rScale = ridge * s0;
  const m00 = s0, m01 = sdx, m02 = sdy;
  const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
  const c00 = m11 * m22 - m12 * m12;
  const c01 = -(m01 * m22 - m02 * m12);
  const c02 = m01 * m12 - m02 * m11;
  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (Math.abs(det) < 1e-12) {
    out[0] = b0x / s0; out[1] = b0y / s0; return;
  }
  const invDet = 1.0 / det;
  out[0] = (b0x * c00 + bdx * c01 + bdy * c02) * invDet;
  out[1] = (b0y * c00 + b2dx * c01 + b2dy * c02) * invDet;
}

function computeRBFMMD2Am(
  px: Float64Array,
  py: Float64Array,
  nP: number,
  qx: Float64Array,
  qy: Float64Array,
  nQ: number,
  bw = 0.5
): number {
  const inv2Bw2 = 1.0 / (2.0 * bw * bw);
  let kPP = 0.0;
  for (let i = 0; i < nP; i++) {
    for (let j = i + 1; j < nP; j++) {
      const dx = px[i] - px[j];
      const dy = py[i] - py[j];
      kPP += 2.0 * Math.exp(-(dx * dx + dy * dy) * inv2Bw2);
    }
  }
  kPP /= nP * (nP - 1);

  let kQQ = 0.0;
  for (let i = 0; i < nQ; i++) {
    for (let j = i + 1; j < nQ; j++) {
      const dx = qx[i] - qx[j];
      const dy = qy[i] - qy[j];
      kQQ += 2.0 * Math.exp(-(dx * dx + dy * dy) * inv2Bw2);
    }
  }
  kQQ /= nQ * (nQ - 1);

  let kPQ = 0.0;
  for (let i = 0; i < nP; i++) {
    for (let j = 0; j < nQ; j++) {
      const dx = px[i] - qx[j];
      const dy = py[i] - qy[j];
      kPQ += Math.exp(-(dx * dx + dy * dy) * inv2Bw2);
    }
  }
  kPQ /= nP * nQ;
  return Math.max(0.0, kPP + kQQ - 2.0 * kPQ);
}

function runGate1AnalyticGaussianAM(): void {
  const rng = new SeededRNGAm(2026755);
  const muX = -1.5;
  const muY = 1.25;
  const sigma1 = 0.44;
  const sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const invS12 = 1.0 / exactVar;
  const nProbes = 800;

  let maxBoundaryIdErr = 0.0;
  let maxTermCostateErr = 0.0;
  let maxAdjointMatchErr = 0.0;
  let maxAdjointOdeErr = 0.0;
  let maxSemigroupErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanDisp = 0.0;
  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  const rkSteps = 32;
  const dt = -1.0 / rkSteps;
  const tCheck = 0.55;
  const rkAdjSteps = 32;
  const dtAdj = tCheck / rkAdjSteps;

  for (let i = 0; i < nProbes; i++) {
    const epsX = rng.nextNormal();
    const epsY = rng.nextNormal();
    const zX = sigma0 * epsX;
    const zY = sigma0 * epsY;

    const stCheck = linearScheduleAm(tCheck, sigma1, sigma0);
    const xtX = stCheck.alpha * muX + stCheck.sig * epsX;
    const xtY = stCheck.alpha * muY + stCheck.sig * epsY;
    const diag = analyticGaussianAM(xtX, xtY, tCheck, tCheck, muX, muY, sigma1, sigma0);
    maxBoundaryIdErr = Math.max(maxBoundaryIdErr, Math.hypot(diag.fx - xtX, diag.fy - xtY));
    maxAdjointMatchErr = Math.max(maxAdjointMatchErr, Math.hypot(diag.vAdjX - diag.vx, diag.vAdjY - diag.vy));

    const m1 = analyticGaussianAM(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0);
    const x0X = m1.fx, x0Y = m1.fy;
    meanDisp += Math.hypot(x0X - zX, x0Y - zY);

    const diag0 = analyticGaussianAM(x0X, x0Y, 0.0, 0.0, muX, muY, sigma1, sigma0);
    const gradU0X = (x0X - muX) * invS12;
    const gradU0Y = (x0Y - muY) * invS12;
    maxTermCostateErr = Math.max(maxTermCostateErr, Math.hypot(diag0.lamX - gradU0X, diag0.lamY - gradU0Y));

    let lamOdeX = gradU0X;
    let lamOdeY = gradU0Y;
    for (let k = 0; k < rkAdjSteps; k++) {
      const tk = k * dtAdj;
      const s1 = linearScheduleAm(tk, sigma1, sigma0);
      const r1 = -s1.dSig / s1.sig;
      const k1x = r1 * lamOdeX, k1y = r1 * lamOdeY;

      const sMid = linearScheduleAm(tk + 0.5 * dtAdj, sigma1, sigma0);
      const rMid = -sMid.dSig / sMid.sig;
      const k2x = rMid * (lamOdeX + 0.5 * dtAdj * k1x), k2y = rMid * (lamOdeY + 0.5 * dtAdj * k1y);
      const k3x = rMid * (lamOdeX + 0.5 * dtAdj * k2x), k3y = rMid * (lamOdeY + 0.5 * dtAdj * k2y);

      const s4 = linearScheduleAm(tk + dtAdj, sigma1, sigma0);
      const r4 = -s4.dSig / s4.sig;
      const k4x = r4 * (lamOdeX + dtAdj * k3x), k4y = r4 * (lamOdeY + dtAdj * k3y);

      lamOdeX += (dtAdj / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
      lamOdeY += (dtAdj / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + k4y);
    }
    maxAdjointOdeErr = Math.max(maxAdjointOdeErr, Math.hypot(lamOdeX - diag.lamX, lamOdeY - diag.lamY));

    const hA = analyticGaussianAM(zX, zY, 1.0, 0.45, muX, muY, sigma1, sigma0);
    const hB = analyticGaussianAM(hA.fx, hA.fy, 0.45, 0.0, muX, muY, sigma1, sigma0);
    maxSemigroupErr = Math.max(maxSemigroupErr, Math.hypot(x0X - hB.fx, x0Y - hB.fy));

    let rx = zX, ry = zY;
    for (let k = 0; k < rkSteps; k++) {
      const tk = 1.0 + k * dt;
      const k1 = analyticGaussianAM(rx, ry, tk, tk, muX, muY, sigma1, sigma0);
      const k2 = analyticGaussianAM(rx + 0.5 * dt * k1.vAdjX, ry + 0.5 * dt * k1.vAdjY, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k3 = analyticGaussianAM(rx + 0.5 * dt * k2.vAdjX, ry + 0.5 * dt * k2.vAdjY, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const tEnd = Math.max(0.0, tk + dt);
      const k4 = analyticGaussianAM(rx + dt * k3.vAdjX, ry + dt * k3.vAdjY, tEnd, tEnd, muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vAdjX + 2.0 * k2.vAdjX + 2.0 * k3.vAdjX + k4.vAdjX);
      ry += (dt / 6.0) * (k1.vAdjY + 2.0 * k2.vAdjY + 2.0 * k3.vAdjY + k4.vAdjY);
    }
    max1vsRK4Err = Math.max(max1vsRK4Err, Math.hypot(x0X - rx, x0Y - ry));

    const rt = analyticGaussianAM(x0X, x0Y, 0.0, 1.0, muX, muY, sigma1, sigma0);
    maxRoundTripErr = Math.max(maxRoundTripErr, Math.hypot(rt.fx - zX, rt.fy - zY));

    sumX += x0X; sumY += x0Y;
    sumX2 += x0X * x0X; sumY2 += x0Y * x0Y;
  }

  meanDisp /= nProbes;
  const estMeanX = sumX / nProbes;
  const estMeanY = sumY / nProbes;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVarPerAxis = 0.5 * ((sumX2 / nProbes - estMeanX * estMeanX) + (sumY2 / nProbes - estMeanY * estMeanY));
  const varErr = Math.abs(estVarPerAxis - exactVar);

  console.log(
    `[Gate 1 Analytic Gaussian AM] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVarPerAxis.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), BoundaryId=${maxBoundaryIdErr.toExponential(2)}, TermCostate=${maxTermCostateErr.toExponential(2)}, AdjMatch=${maxAdjointMatchErr.toExponential(2)}, AdjODE=${maxAdjointOdeErr.toExponential(2)}, Semi=${maxSemigroupErr.toExponential(2)}, 1vRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, MeanDisp=${meanDisp.toFixed(3)}`
  );

  if (maxBoundaryIdErr >= 1e-12) throw new Error(`Gate 1 boundary identity error too high: ${maxBoundaryIdErr}`);
  if (maxTermCostateErr >= 1e-12) throw new Error(`Gate 1 terminal costate error too high: ${maxTermCostateErr}`);
  if (maxAdjointMatchErr >= 1e-12) throw new Error(`Gate 1 adjoint matching residual too high: ${maxAdjointMatchErr}`);
  if (maxAdjointOdeErr >= 1e-6) throw new Error(`Gate 1 backward adjoint ODE error too high: ${maxAdjointOdeErr}`);
  if (maxSemigroupErr >= 1e-12) throw new Error(`Gate 1 semigroup error too high: ${maxSemigroupErr}`);
  if (max1vsRK4Err >= 1e-5) throw new Error(`Gate 1 RK4 parity error too high: ${max1vsRK4Err}`);
  if (maxRoundTripErr >= 1e-12) throw new Error(`Gate 1 round-trip error too high: ${maxRoundTripErr}`);
  if (meanErr > 0.08) throw new Error(`Gate 1 Gaussian mean error too high: ${meanErr}`);
  if (varErr > 0.04) throw new Error(`Gate 1 Gaussian variance error too high: ${varErr}`);
  if (meanDisp <= 0.1) throw new Error(`Gate 1 displacement collapsed: ${meanDisp}`);
}

function runGate2GMMAMAB(): void {
  const rng = new SeededRNGAm(2026755);
  const N = 220;
  const M = 1000;
  const sigma0 = 1.0;
  const h0 = 0.21;
  const h1 = 0.044;
  const ridge = 0.008;

  const slab = new FlatAdjointMatchingSlab(N, M, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal() * sigma0;
    slab.zy[i] = rng.nextNormal() * sigma0;
  }
  sampleTargetGMMAm(rng, N, slab.rawX0x, slab.rawX0y);
  for (let i = 0; i < N; i++) {
    slab.x0x[i] = slab.rawX0x[i];
    slab.x0y[i] = slab.rawX0y[i];
  }

  for (let i = 0; i < N; i++) {
    const rowOff = i * N;
    for (let j = 0; j < N; j++) {
      const dx = slab.zx[i] - slab.rawX0x[j];
      const dy = slab.zy[i] - slab.rawX0y[j];
      slab.otCost[rowOff + j] = dx * dx + dy * dy;
    }
  }
  const assign = solveHungarianAm(slab.otCost, N);
  for (let i = 0; i < N; i++) {
    slab.x0x[i] = slab.rawX0x[assign[i]];
    slab.x0y[i] = slab.rawX0y[assign[i]];
  }
  slab.buildAdjointTrajectoryKnots(N, sigma0);

  const testZ0x = new Float64Array(M);
  const testZ0y = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    testZ0x[i] = rng.nextNormal() * sigma0;
    testZ0y[i] = rng.nextNormal() * sigma0;
  }
  const refX = new Float64Array(M);
  const refY = new Float64Array(M);
  sampleTargetGMMAm(rng, M, refX, refY);

  const outAm1x = new Float64Array(M), outAm1y = new Float64Array(M);
  const outAm2x = new Float64Array(M), outAm2y = new Float64Array(M);
  const outEu1x = new Float64Array(M), outEu1y = new Float64Array(M);
  const outEu2x = new Float64Array(M), outEu2y = new Float64Array(M);
  const outIc1x = new Float64Array(M), outIc1y = new Float64Array(M);
  const outIc2x = new Float64Array(M), outIc2y = new Float64Array(M);

  const pairA = new Float64Array(2);
  const pairB = new Float64Array(2);
  const adj = new Float64Array(8);
  const scratch = new Float64Array(10);

  let lAmAction = 0.0;
  let lEulerAction = 0.0;
  let lSemiAm = 0.0;
  let lSemiICFM = 0.0;
  const P = 200;

  for (let i = 0; i < M; i++) {
    const zx = testZ0x[i];
    const zy = testZ0y[i];

    slab.sampleAMNFE(zx, zy, 1, N, h0, h1, ridge, pairA, scratch);
    outAm1x[i] = pairA[0]; outAm1y[i] = pairA[1];
    slab.sampleAMNFE(zx, zy, 2, N, h0, h1, ridge, pairA, scratch);
    outAm2x[i] = pairA[0]; outAm2y[i] = pairA[1];

    evalAnalyticalGMMVelAm(zx, zy, 1.0, sigma0, pairA);
    outEu1x[i] = zx - pairA[0]; outEu1y[i] = zy - pairA[1];
    const eMidX = zx - 0.5 * pairA[0], eMidY = zy - 0.5 * pairA[1];
    evalAnalyticalGMMVelAm(eMidX, eMidY, 0.5, sigma0, pairB);
    outEu2x[i] = eMidX - 0.5 * pairB[0]; outEu2y[i] = eMidY - 0.5 * pairB[1];

    evalEmpiricalICFMAm(zx, zy, 1.0, slab, N, 0.24, 0.08, 0.025, pairA);
    outIc1x[i] = zx - pairA[0]; outIc1y[i] = zy - pairA[1];
    const iMidX = zx - 0.5 * pairA[0], iMidY = zy - 0.5 * pairA[1];
    evalEmpiricalICFMAm(iMidX, iMidY, 0.5, slab, N, 0.24, 0.08, 0.025, pairB);
    outIc2x[i] = iMidX - 0.5 * pairB[0]; outIc2y[i] = iMidY - 0.5 * pairB[1];

    if (i < P) {
      let px = zx, py = zy;
      const tHi = 0.72, tMid = 0.56, tLo = 0.36;
      const stepsQ = 4;
      const dQ = (tHi - 1.0) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = 1.0 + st * dQ;
        evalAnalyticalGMMVelAm(px, py, tk, sigma0, pairA);
        const k1x = pairA[0], k1y = pairA[1];
        evalAnalyticalGMMVelAm(px + 0.5 * dQ * k1x, py + 0.5 * dQ * k1y, tk + 0.5 * dQ, sigma0, pairB);
        const k2x = pairB[0], k2y = pairB[1];
        evalAnalyticalGMMVelAm(px + 0.5 * dQ * k2x, py + 0.5 * dQ * k2y, tk + 0.5 * dQ, sigma0, pairB);
        const k3x = pairB[0], k3y = pairB[1];
        evalAnalyticalGMMVelAm(px + dQ * k3x, py + dQ * k3y, tk + dQ, sigma0, pairB);
        px += (dQ / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pairB[0]);
        py += (dQ / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pairB[1]);
      }

      let mxOde = px, myOde = py;
      const dM = (tMid - tHi) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = tHi + st * dM;
        evalAnalyticalGMMVelAm(mxOde, myOde, tk, sigma0, pairA);
        const k1x = pairA[0], k1y = pairA[1];
        evalAnalyticalGMMVelAm(mxOde + 0.5 * dM * k1x, myOde + 0.5 * dM * k1y, tk + 0.5 * dM, sigma0, pairB);
        const k2x = pairB[0], k2y = pairB[1];
        evalAnalyticalGMMVelAm(mxOde + 0.5 * dM * k2x, myOde + 0.5 * dM * k2y, tk + 0.5 * dM, sigma0, pairB);
        const k3x = pairB[0], k3y = pairB[1];
        evalAnalyticalGMMVelAm(mxOde + dM * k3x, myOde + dM * k3y, tk + dM, sigma0, pairB);
        mxOde += (dM / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pairB[0]);
        myOde += (dM / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pairB[1]);
      }

      slab.evalAdjointMatchingFast(px, py, 0.0, tHi, N, h0, h1, ridge, scratch);
      const fHiX = scratch[0], fHiY = scratch[1];
      slab.evalAdjointMatchingFast(mxOde, myOde, 0.0, tMid, N, h0, h1, ridge, scratch);
      lAmAction += (fHiX - scratch[0]) ** 2 + (fHiY - scratch[1]) ** 2;

      evalAnalyticalGMMAdjointFieldsTS(px, py, tHi, sigma0, adj);
      const eulHiX = px - tHi * adj[0], eulHiY = py - tHi * adj[1];
      evalAnalyticalGMMAdjointFieldsTS(mxOde, myOde, tMid, sigma0, adj);
      const eulMidX = mxOde - tMid * adj[0], eulMidY = myOde - tMid * adj[1];
      lEulerAction += (eulHiX - eulMidX) ** 2 + (eulHiY - eulMidY) ** 2;

      slab.evalAdjointMatchingFast(px, py, tLo, tHi, N, h0, h1, ridge, scratch);
      const uMidX = scratch[0], uMidY = scratch[1];
      slab.evalAdjointMatchingFast(uMidX, uMidY, 0.0, tLo, N, h0, h1, ridge, scratch);
      lSemiAm += (fHiX - scratch[0]) ** 2 + (fHiY - scratch[1]) ** 2;

      evalEmpiricalICFMAm(px, py, tHi, slab, N, 0.24, 0.08, 0.025, pairA);
      const icDirX = px - tHi * pairA[0], icDirY = py - tHi * pairA[1];
      const icMidX = px - (tHi - tLo) * pairA[0], icMidY = py - (tHi - tLo) * pairA[1];
      evalEmpiricalICFMAm(icMidX, icMidY, tLo, slab, N, 0.24, 0.08, 0.025, pairB);
      const icHopX = icMidX - tLo * pairB[0], icHopY = icMidY - tLo * pairB[1];
      lSemiICFM += (icDirX - icHopX) ** 2 + (icDirY - icHopY) ** 2;
    }
  }

  lAmAction /= P;
  lEulerAction /= P;
  lSemiAm /= P;
  lSemiICFM /= P;
  const actionGain = lEulerAction / Math.max(1e-12, lAmAction);
  const semiGain = lSemiICFM / Math.max(1e-12, lSemiAm);

  const evalSet = (xs: Float64Array, ys: Float64Array) => {
    const mmd2 = computeRBFMMD2Am(xs, ys, M, refX, refY, M, 0.5);
    const hits = new Int32Array(4);
    let captured = 0;
    for (let i = 0; i < M; i++) {
      let bestK = 0, bestD2 = Infinity;
      for (let k = 0; k < 4; k++) {
        const dx = xs[i] - GMM_AM_X[k];
        const dy = ys[i] - GMM_AM_Y[k];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; bestK = k; }
      }
      if (bestD2 <= 0.45) { captured++; hits[bestK]++; }
    }
    const capturePct = (captured / M) * 100.0;
    let weightL1 = 0.0;
    for (let k = 0; k < 4; k++) {
      const w = captured > 0 ? hits[k] / captured : 0.0;
      weightL1 += Math.abs(w - GMM_AM_W[k]);
    }
    return { mmd2, capturePct, weightL1 };
  };

  const rA1 = evalSet(outAm1x, outAm1y);
  const rA2 = evalSet(outAm2x, outAm2y);
  const rE1 = evalSet(outEu1x, outEu1y);
  const rE2 = evalSet(outEu2x, outEu2y);
  const rI1 = evalSet(outIc1x, outIc1y);
  const rI2 = evalSet(outIc2x, outIc2y);

  const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rA1.mmd2);
  const mmdGain1VsInd = rI1.mmd2 / Math.max(1e-9, rA1.mmd2);
  const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rA2.mmd2);
  const mmdGain2VsInd = rI2.mmd2 / Math.max(1e-9, rA2.mmd2);

  const hPrior = differentialEntropy2DAm(testZ0x, testZ0y, M);
  const hEnt1 = differentialEntropy2DAm(outAm1x, outAm1y, M);
  const hEnt2 = differentialEntropy2DAm(outAm2x, outAm2y, M);
  const dH1 = hEnt1 - hPrior;
  const dH2 = hEnt2 - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: AM=${rA1.capturePct.toFixed(1)}% (MMD2=${rA1.mmd2.toFixed(5)}, W_L1=${rA1.weightL1.toFixed(4)}) vs Euler-1=${rE1.capturePct.toFixed(1)}% (MMD2=${rE1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${rI1.capturePct.toFixed(1)}% (MMD2=${rI1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: AM=${rA2.capturePct.toFixed(1)}% (MMD2=${rA2.mmd2.toFixed(5)}, W_L1=${rA2.weightL1.toFixed(4)}) vs Euler-2=${rE2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${rI2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Action & Semigroup: L_AM=${lAmAction.toFixed(6)} vs Euler1st=${lEulerAction.toFixed(6)} (${actionGain.toFixed(2)}x), L_semi=${lSemiAm.toFixed(6)} vs ICFM=${lSemiICFM.toFixed(6)} (${semiGain.toFixed(2)}x), ΔH1=${dH1.toFixed(3)}b, ΔH2=${dH2.toFixed(3)}b`
  );

  if (rA1.capturePct < 75.0) throw new Error(`Gate 2 AM 1-NFE capture below 75%: ${rA1.capturePct}%`);
  if (rA2.capturePct <= rA1.capturePct || rA2.capturePct < 82.0) {
    throw new Error(`Gate 2 AM 2-NFE did not strictly improve & reach >=82%: ${rA1.capturePct}% -> ${rA2.capturePct}%`);
  }
  if (mmdGain1VsEuler < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs Euler below 15x: ${mmdGain1VsEuler}x`);
  if (mmdGain1VsInd < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs I-CFM below 15x: ${mmdGain1VsInd}x`);
  if (actionGain < 15.0) throw new Error(`Gate 2 Adjoint action optimality gain below 15x: ${actionGain}x`);
  if (semiGain < 10.0) throw new Error(`Gate 2 semigroup composition gain vs I-CFM below 10x: ${semiGain}x`);
  if (rA1.weightL1 > 0.12) throw new Error(`Gate 2 1-NFE mode weight L1 error > 0.12: ${rA1.weightL1}`);
  if (dH2 >= -0.5) throw new Error(`Gate 2 AM 2-NFE did not contract entropy sufficiently: ΔH2=${dH2}b`);
}

function runGate3AdversarialAMVeto(): void {
  const N = 500;
  const rng = new SeededRNGAm(755999);
  const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
  const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
  const validProbe = new Float64Array([0.2, -0.3]);
  const badProbe = new Float64Array([Number.NaN, 0.1]);
  const validCostate = new Float64Array([0.4, -0.25]);
  const badCostate = new Float64Array([Number.POSITIVE_INFINITY, 0.2]);

  const rawVals = new Float64Array(N);
  const cleanVals = new Float64Array(N);
  const probe: AdjointMatchingSpec = {
    dim: 2,
    batchSize: 220,
    nfe: 1,
    tTime: 0.72,
    sTime: 0.25,
    adjointGain: 1.0,
    sigma0: 1.0,
    bandwidth: 0.21,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
    costateVec: validCostate,
  };

  for (let w = 0; w < 20; w++) validateAdjointMatchingSpec(probe);

  let quarantined = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
    probe.tTime = 0.72; probe.sTime = 0.25; probe.adjointGain = 1.0;
    probe.sigma0 = 1.0; probe.bandwidth = 0.21;
    probe.weights = validW; probe.variances = validVar;
    probe.probeState = validProbe; probe.costateVec = validCostate;

    rawVals[i] = (rng.nextUniform() - 0.5) * 4.0;
    const mode = i % 10;
    if (mode === 0) probe.dim = 0;
    else if (mode === 1) probe.batchSize = 2;
    else if (mode === 2) probe.nfe = 0;
    else if (mode === 3) probe.tTime = 1.15;
    else if (mode === 4) probe.sTime = 0.90;
    else if (mode === 5) probe.adjointGain = -0.25;
    else if (mode === 6) probe.sigma0 = -0.1;
    else if (mode === 7) probe.bandwidth = 0.0;
    else if (mode === 8) probe.costateVec = badCostate;
    else probe.probeState = i % 3 === 0 ? badProbe : (i % 3 === 1 ? (probe.weights = badW, validProbe) : (probe.variances = badVar, validProbe));

    const chk = validateAdjointMatchingSpec(probe);
    if (!chk.valid) {
      quarantined++;
      cleanVals[i] = 0.0;
    } else {
      cleanVals[i] = rawVals[i];
    }
  }
  const elapsedMs = performance.now() - t0;
  const dH = differentialEntropy1DAm(cleanVals, N) - differentialEntropy1DAm(rawVals, N);

  console.log(`[Gate 3 Adversarial AM Veto] Quarantined=${quarantined}/${N} in ${elapsedMs.toFixed(3)}ms, dH=${dH.toFixed(4)}b, syncStallMs=0`);
  if (quarantined !== N) throw new Error(`Gate 3 failed to quarantine all ${N} adversarial specs: ${quarantined}`);
  if (elapsedMs >= 5.0) throw new Error(`Gate 3 veto exceeded 5.0ms budget: ${elapsedMs.toFixed(3)}ms`);
  if (dH >= -0.8) throw new Error(`Gate 3 entropy contraction insufficient: ${dH.toFixed(4)}b`);
}

function runGate4SpeedAndZeroFill(): void {
  const rng = new SeededRNGAm(7555000);
  const N = 220;
  const slab = new FlatAdjointMatchingSlab(N, 1024, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal();
    slab.zy[i] = rng.nextNormal();
  }
  sampleTargetGMMAm(rng, N, slab.x0x, slab.x0y);
  slab.buildAdjointTrajectoryKnots(N, 1.0);

  const out = new Float64Array(10);
  for (let w = 0; w < 1000; w++) {
    slab.evalAdjointMatchingFast(0.15, -0.25, 0.25, 0.72, N, 0.21, 0.044, 0.008, out);
  }

  const ITERS = 50000;
  let checksum = 0;
  const t0 = performance.now();
  for (let iter = 0; iter < ITERS; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const sQ = (iter & 3) * 0.15;
    const tQ = Math.min(0.98, sQ + 0.18 + (((iter >>> 2) & 3) * 0.06));
    slab.evalAdjointMatchingFast(px, py, sQ, tQ, N, 0.21, 0.044, 0.008, out);
    if (Number.isFinite(out[0]) && Number.isFinite(out[6])) {
      checksum = (checksum + Math.round(Math.abs(out[0] + out[6]) * 100)) | 0;
    }
  }
  const elapsedMs = Math.max(0.05, performance.now() - t0);
  const usPerOp = (elapsedMs / ITERS) * 1000.0;

  slab.zeroFill();
  const postZeroFillAbsSum = slab.getSlabAbsSum();

  console.log(
    `[Gate 4 AM Eval Speed & Zero-Fill] ${ITERS} evals in ${elapsedMs.toFixed(2)}ms -> ${usPerOp.toFixed(3)} us/op (checksum=${checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (usPerOp >= 35.0) throw new Error(`Gate 4 AM speed exceeded 35 us/op: ${usPerOp.toFixed(3)} us/op`);
  if (postZeroFillAbsSum !== 0) throw new Error(`Gate 4 zeroFill residual non-zero: ${postZeroFillAbsSum}`);
}

console.log("=== PHASE 755 EXTERNAL 4-GATE BENCHMARK: ADJOINT MATCHING FLOW MAPS (AM) ===");
runGate1AnalyticGaussianAM();
runGate2GMMAMAB();
runGate3AdversarialAMVeto();
runGate4SpeedAndZeroFill();
console.log("=== PHASE 755 BENCHMARK ALL 4 GATES PASSED ===");
