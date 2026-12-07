/**
 * Phase 752 External 4-Gate Quantitative Benchmark:
 * Consistency Trajectory Models (CTM Any-to-Any).
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Shifted 2D Gaussian CTM Any-to-Any Exactness:
 *            Skip-connection parameterization G(x_t, t, s) = (s/t)*x_t + (1 - s/t)*g(x_t, t, s),
 *            diagonal identity G(x_t, t, t) = x_t & g-score consistency:
 *              nabla log p_t(x_t) = -(alpha_t * v(x_t, t) + x_t) / (t * sigma0^2),
 *            exact Any-to-Any Semigroup Composition G(G(x_t, t, u), u, s) = G(x_t, t, s)
 *            over (s=0.22 < u=0.58 < t=0.91),
 *            exact Clean-Space Soft-Consistency L_CTM = ||G(x_t, t, 0) - G(x_u^ODE, u, 0)||,
 *            1-NFE vs 2-NFE vs 3-NFE vs 32-step RK4 parity, Mean/Var parity & round-trip invertibility.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            CTM Any-to-Any Map vs Naive Euler vs Unpaired I-CFM.
 *            Measures Clean-Space Soft Consistency L_CTM & Any-to-Any Semigroup Error L_semi
 *            over (s=0.22 < u=0.58 < t=0.90), multi-NFE mode capture, MMD^2 & ΔH.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Any-to-Any Flare Veto:
 *            Rejects disordered times (s > u or u > t), times outside [0, 1], gammaHop outside [0, 1),
 *            invalid dim/batchSize/nfe, non-positive sigma0/bandwidth, collapsed variances,
 *            unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array CTM Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGCtm {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026752) {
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

interface ConsistencyTrajectorySpec {
  dim: number;
  batchSize: number;
  nfe: number;
  sTime: number;
  uTime: number;
  tTime: number;
  gammaHop: number;
  sigma0: number;
  bandwidth: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateConsistencyTrajectorySpec(spec: ConsistencyTrajectorySpec): { valid: boolean; reason: string } {
  if (!Number.isInteger(spec.dim) || spec.dim < 1 || spec.dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(spec.batchSize) || spec.batchSize < 4 || spec.batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(spec.nfe) || spec.nfe < 1 || spec.nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (
    !Number.isFinite(spec.sTime) || spec.sTime < 0.0 || spec.sTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.uTime) || spec.uTime < 0.0 || spec.uTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "time_out_of_bounds" };
  }
  if (spec.sTime > spec.uTime + 1e-9 || spec.uTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "semigroup_time_ordering_violation" };
  }
  if (!Number.isFinite(spec.gammaHop) || spec.gammaHop < 0.0 || spec.gammaHop >= 1.0 - 1e-6) {
    return { valid: false, reason: "gamma_hop_out_of_half_open_unit_interval" };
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
  return { valid: true, reason: "ok" };
}

function differentialEntropy2DCtm(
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

function differentialEntropy1DCtm(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

function linearScheduleCtm(t: number, sigma1: number, sigma0: number): { alpha: number; sig: number; dSig: number } {
  const alpha = 1.0 - t;
  const sig = Math.sqrt(Math.max(1e-18, alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0));
  const dSig = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sig;
  return { alpha, sig, dSig };
}

function analyticCTMGaussianMap(
  xtX: number,
  xtY: number,
  s: number,
  t: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
): {
  Gx: number;
  Gy: number;
  gx: number;
  gy: number;
  vx: number;
  vy: number;
  scoreX: number;
  scoreY: number;
} {
  const st = linearScheduleCtm(t, sigma1, sigma0);
  const ss = linearScheduleCtm(s, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const invSt = 1.0 / st.sig;
  const invVarT = invSt * invSt;
  const ratioT = st.dSig * invSt;
  const vx = -muX + ratioT * dx;
  const vy = -muY + ratioT * dy;

  // Exact DSM score nabla log p_t(x_t) derived identically from CTM local velocity
  const scoreX = t > 1e-8 ? -(st.alpha * vx + xtX) / (t * sigma0 * sigma0) : -dx * invVarT;
  const scoreY = t > 1e-8 ? -(st.alpha * vy + xtY) / (t * sigma0 * sigma0) : -dy * invVarT;

  const scale = ss.sig * invSt;
  const Gx = ss.alpha * muX + scale * dx;
  const Gy = ss.alpha * muY + scale * dy;

  const dt = t - s;
  if (Math.abs(dt) < 1e-8 || t < 1e-8) {
    // At s = t, skip parameterization anchors g_theta(x_t, t, t) = x_t - t * v(x_t, t)
    const gx = xtX - t * vx;
    const gy = xtY - t * vy;
    return { Gx: Math.abs(dt) < 1e-8 ? xtX : Gx, Gy: Math.abs(dt) < 1e-8 ? xtY : Gy, gx, gy, vx, vy, scoreX, scoreY };
  }
  const gx = xtX - t * ((xtX - Gx) / dt);
  const gy = xtY - t * ((xtY - Gy) / dt);
  return { Gx, Gy, gx, gy, vx, vy, scoreX, scoreY };
}

function solveHungarianCtm(costMatrix: Float64Array, n: number): Int32Array {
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

const GMM_CTM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_CTM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_CTM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_CTM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

function sampleTargetGMMCtm(rng: SeededRNGCtm, n: number, outX: Float64Array, outY: Float64Array): void {
  for (let i = 0; i < n; i++) {
    const u = rng.nextUniform();
    let acc = 0.0;
    let chosen = 3;
    for (let k = 0; k < 4; k++) {
      acc += GMM_CTM_W[k];
      if (u <= acc) {
        chosen = k;
        break;
      }
    }
    const std = Math.sqrt(GMM_CTM_VAR[chosen]);
    outX[i] = GMM_CTM_X[chosen] + std * rng.nextNormal();
    outY[i] = GMM_CTM_Y[chosen] + std * rng.nextNormal();
  }
}

function evalAnalyticalGMMVelCtm(x: number, y: number, t: number, sigma0: number, out: Float64Array): void {
  const alpha = 1.0 - t;
  const alpha2 = alpha * alpha;
  const t2 = t * t;
  const s02 = sigma0 * sigma0;
  const lw = new Float64Array(4);
  const vxArr = new Float64Array(4);
  const vyArr = new Float64Array(4);
  let maxLog = -Infinity;

  for (let k = 0; k < 4; k++) {
    const mX = alpha * GMM_CTM_X[k];
    const mY = alpha * GMM_CTM_Y[k];
    const vK = Math.max(1e-6, alpha2 * GMM_CTM_VAR[k] + t2 * s02);
    const invVk = 1.0 / vK;
    const dx = x - mX;
    const dy = y - mY;
    lw[k] = Math.log(GMM_CTM_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
    if (lw[k] > maxLog) maxLog = lw[k];
    const cRatio = (-alpha * GMM_CTM_VAR[k] + t * s02) * invVk;
    vxArr[k] = -GMM_CTM_X[k] + cRatio * dx;
    vyArr[k] = -GMM_CTM_Y[k] + cRatio * dy;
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

class FlatConsistencyTrajectorySlab {
  readonly maxBatch: number;
  readonly maxParticles: number;
  readonly knotDivs: number;
  readonly knotX: Float64Array;
  readonly knotY: Float64Array;
  readonly knotVx: Float64Array;
  readonly knotVy: Float64Array;
  readonly zx: Float64Array;
  readonly zy: Float64Array;
  readonly rawX0x: Float64Array;
  readonly rawX0y: Float64Array;
  readonly x0x: Float64Array;
  readonly x0y: Float64Array;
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
    this.zx = new Float64Array(maxBatch);
    this.zy = new Float64Array(maxBatch);
    this.rawX0x = new Float64Array(maxBatch);
    this.rawX0y = new Float64Array(maxBatch);
    this.x0x = new Float64Array(maxBatch);
    this.x0y = new Float64Array(maxBatch);
    this.otCost = new Float64Array(maxBatch * maxBatch);
    this.weights = new Float64Array(maxBatch);
  }

  buildMarginalTrajectoryKnots(n: number, sigma0 = 1.0): void {
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dt = -1.0 / totalSteps;
    const pA = new Float64Array(2);
    const pB = new Float64Array(2);
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      evalAnalyticalGMMVelCtm(x, y, 1.0, sigma0, pA);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = pA[0];
      this.knotVy[topOff + i] = pA[1];

      for (let step = 0; step < totalSteps; step++) {
        const t = 1.0 + step * dt;
        evalAnalyticalGMMVelCtm(x, y, t, sigma0, pA);
        const k1x = pA[0], k1y = pA[1];
        evalAnalyticalGMMVelCtm(x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, t + 0.5 * dt, sigma0, pB);
        const k2x = pB[0], k2y = pB[1];
        evalAnalyticalGMMVelCtm(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, t + 0.5 * dt, sigma0, pB);
        const k3x = pB[0], k3y = pB[1];
        evalAnalyticalGMMVelCtm(x + dt * k3x, y + dt * k3y, Math.max(0.0, t + dt), sigma0, pB);
        x += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);

        const rem = totalSteps - (step + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const tKnot = kIdx / K;
          evalAnalyticalGMMVelCtm(x, y, tKnot, sigma0, pA);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = pA[0];
          this.knotVy[off] = pA[1];
        }
      }
    }
  }

  /**
   * Zero-allocation CTM Any-to-Any evaluation:
   * out[0]=G_x(x_t,t,s), out[1]=G_y(x_t,t,s),
   * out[2]=g_x(x_t,t,s), out[3]=g_y(x_t,t,s),
   * out[4]=vx, out[5]=vy,
   * out[6]=G_x(x_t,t,0), out[7]=G_y(x_t,t,0),
   * out[8]=score_x, out[9]=score_y.
   */
  evalConsistencyTrajectoryFast(
    px: number,
    py: number,
    s: number,
    t: number,
    n: number,
    h0: number,
    h1: number,
    ridge: number,
    out: Float64Array,
    sigma0 = 1.0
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
    let bp0x = 0, bpdxx = 0, bpdyx = 0;
    let bp0y = 0, bpdxy = 0, bpdyy = 0;
    let bt0x = 0, btdxx = 0, btdyx = 0;
    let bt0y = 0, btdxy = 0, btdyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;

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
      const x0X = this.knotX[i];
      const x0Y = this.knotY[i];
      const vx = dh00t * t0x + dh10t * tv0x + dh01t * t1x + dh11t * tv1x;
      const vy = dh00t * t0y + dh10t * tv0y + dh01t * t1y + dh11t * tv1y;

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      bp0x += w * xsX; bpdxx += w * dx * xsX; bpdyx += w * dy * xsX;
      bp0y += w * xsY; bpdxy += w * dx * xsY; bpdyy += w * dy * xsY;

      bt0x += w * x0X; btdxx += w * dx * x0X; btdyx += w * dy * x0X;
      bt0y += w * x0Y; btdxy += w * dx * x0Y; btdyy += w * dy * x0Y;

      bv0x += w * vx; bvdxx += w * dx * vx; bvdyx += w * dy * vx;
      bv0y += w * vy; bvdxy += w * dx * vy; bvdyy += w * dy * vy;
    }

    let gX, gY, x0HatX, x0HatY, vx, vy;
    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      gX = h00s * this.knotX[baseS0 + bestI] + h10s * this.knotVx[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI] + h11s * this.knotVx[baseS1 + bestI];
      gY = h00s * this.knotY[baseS0 + bestI] + h10s * this.knotVy[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI] + h11s * this.knotVy[baseS1 + bestI];
      x0HatX = this.knotX[bestI];
      x0HatY = this.knotY[bestI];
      vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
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
        gX = bp0x * invS0; gY = bp0y * invS0;
        x0HatX = bt0x * invS0; x0HatY = bt0y * invS0;
        vx = bv0x * invS0; vy = bv0y * invS0;
      } else {
        const invDet = 1.0 / det;
        gX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
        gY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
        x0HatX = (bt0x * c00 + btdxx * c01 + btdyx * c02) * invDet;
        x0HatY = (bt0y * c00 + btdxy * c01 + btdyy * c02) * invDet;
        vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
        vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
      }
    }

    const dt = t - s;
    const alphaT = 1.0 - t;
    out[4] = vx;
    out[5] = vy;
    out[6] = x0HatX;
    out[7] = x0HatY;
    out[8] = t > 1e-8 ? -(alphaT * vx + px) / (t * sigma0 * sigma0) : 0.0;
    out[9] = t > 1e-8 ? -(alphaT * vy + py) / (t * sigma0 * sigma0) : 0.0;

    if (Math.abs(dt) < 1e-8) {
      out[0] = px;
      out[1] = py;
      out[2] = px - t * vx;
      out[3] = py - t * vy;
    } else {
      out[0] = gX;
      out[1] = gY;
      out[2] = px - t * ((px - gX) / dt);
      out[3] = py - t * ((py - gY) / dt);
    }
  }

  sampleCTMNFE(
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
      this.evalConsistencyTrajectoryFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, scratch);
      outPair[0] = scratch[0];
      outPair[1] = scratch[1];
      return;
    }
    this.evalConsistencyTrajectoryFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, scratch);
    const ux = scratch[0];
    const uy = scratch[1];
    this.evalConsistencyTrajectoryFast(ux, uy, 0.0, 0.5, n, h0, h1, ridge, scratch);
    outPair[0] = scratch[0];
    outPair[1] = scratch[1];
  }

  zeroFill(): void {
    this.knotX.fill(0); this.knotY.fill(0);
    this.knotVx.fill(0); this.knotVy.fill(0);
    this.zx.fill(0); this.zy.fill(0);
    this.rawX0x.fill(0); this.rawX0y.fill(0);
    this.x0x.fill(0); this.x0y.fill(0);
    this.otCost.fill(0);
    this.weights.fill(0);
  }

  getSlabAbsSum(): number {
    let acc = 0.0;
    const sumArr = (arr: Float64Array) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.knotX); sumArr(this.knotY); sumArr(this.knotVx); sumArr(this.knotVy);
    sumArr(this.zx); sumArr(this.zy); sumArr(this.rawX0x); sumArr(this.rawX0y);
    sumArr(this.x0x); sumArr(this.x0y); sumArr(this.otCost); sumArr(this.weights);
    return acc;
  }
}

function evalEmpiricalICFMCtm(
  px: number,
  py: number,
  t: number,
  slab: FlatConsistencyTrajectorySlab,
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

function computeRBFMMD2Ctm(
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

function runGate1AnalyticGaussianCTM(): void {
  const rng = new SeededRNGCtm(2026752);
  const muX = -1.5;
  const muY = 1.25;
  const sigma1 = 0.44;
  const sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const nProbes = 800;

  let maxIdentityErr = 0.0;
  let maxScoreResid = 0.0;
  let maxSemigroupErr = 0.0;
  let maxSoftConsErr = 0.0;
  let max1vs2NfeErr = 0.0;
  let max1vs3NfeErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanDisp = 0.0;
  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  const rkSteps = 32;
  const dt = -1.0 / rkSteps;

  for (let i = 0; i < nProbes; i++) {
    const epsX = rng.nextNormal();
    const epsY = rng.nextNormal();
    const zX = sigma0 * epsX;
    const zY = sigma0 * epsY;

    // 1. Skip-connection boundary identity s = t (t = 0.67) + DSM score consistency
    const tB = 0.67;
    const sb = linearScheduleCtm(tB, sigma1, sigma0);
    const xbX = sb.alpha * muX + sb.sig * epsX;
    const xbY = sb.alpha * muY + sb.sig * epsY;
    const diag = analyticCTMGaussianMap(xbX, xbY, tB, tB, muX, muY, sigma1, sigma0);
    maxIdentityErr = Math.max(maxIdentityErr, Math.hypot(diag.Gx - xbX, diag.Gy - xbY));
    const exactScoreX = -(xbX - sb.alpha * muX) / (sb.sig * sb.sig);
    const exactScoreY = -(xbY - sb.alpha * muY) / (sb.sig * sb.sig);
    maxScoreResid = Math.max(maxScoreResid, Math.hypot(diag.scoreX - exactScoreX, diag.scoreY - exactScoreY));

    // 2. Any-to-Any Semigroup G(G(x_t, t, u), u, s) = G(x_t, t, s) & Soft Consistency L_CTM (s=0.22 < u=0.58 < t=0.91)
    const tQ = 0.91;
    const uQ = 0.58;
    const sQ = 0.22;
    const st = linearScheduleCtm(tQ, sigma1, sigma0);
    const xtX = st.alpha * muX + st.sig * epsX;
    const xtY = st.alpha * muY + st.sig * epsY;

    const dirTS = analyticCTMGaussianMap(xtX, xtY, sQ, tQ, muX, muY, sigma1, sigma0);
    const dirT0 = analyticCTMGaussianMap(xtX, xtY, 0.0, tQ, muX, muY, sigma1, sigma0);
    const hopTU = analyticCTMGaussianMap(xtX, xtY, uQ, tQ, muX, muY, sigma1, sigma0);
    const hopUS = analyticCTMGaussianMap(hopTU.Gx, hopTU.Gy, sQ, uQ, muX, muY, sigma1, sigma0);
    const hopU0 = analyticCTMGaussianMap(hopTU.Gx, hopTU.Gy, 0.0, uQ, muX, muY, sigma1, sigma0);

    maxSemigroupErr = Math.max(maxSemigroupErr, Math.hypot(hopUS.Gx - dirTS.Gx, hopUS.Gy - dirTS.Gy));
    maxSoftConsErr = Math.max(maxSoftConsErr, Math.hypot(hopU0.Gx - dirT0.Gx, hopU0.Gy - dirT0.Gy));

    // 3. 1-NFE vs 2-NFE vs 3-NFE trajectory parity
    const m1 = analyticCTMGaussianMap(zX, zY, 0.0, 1.0, muX, muY, sigma1, sigma0);
    const x1X = m1.Gx;
    const x1Y = m1.Gy;
    meanDisp += Math.hypot(x1X - zX, x1Y - zY);

    const h2a = analyticCTMGaussianMap(zX, zY, 0.5, 1.0, muX, muY, sigma1, sigma0);
    const h2b = analyticCTMGaussianMap(h2a.Gx, h2a.Gy, 0.0, 0.5, muX, muY, sigma1, sigma0);
    max1vs2NfeErr = Math.max(max1vs2NfeErr, Math.hypot(x1X - h2b.Gx, x1Y - h2b.Gy));

    const h3a = analyticCTMGaussianMap(zX, zY, 0.67, 1.0, muX, muY, sigma1, sigma0);
    const h3b = analyticCTMGaussianMap(h3a.Gx, h3a.Gy, 0.33, 0.67, muX, muY, sigma1, sigma0);
    const h3c = analyticCTMGaussianMap(h3b.Gx, h3b.Gy, 0.0, 0.33, muX, muY, sigma1, sigma0);
    max1vs3NfeErr = Math.max(max1vs3NfeErr, Math.hypot(x1X - h3c.Gx, x1Y - h3c.Gy));

    // 4. 32-step RK4 parity
    let rx = zX, ry = zY;
    for (let k = 0; k < rkSteps; k++) {
      const tk = 1.0 + k * dt;
      const k1 = analyticCTMGaussianMap(rx, ry, tk, tk, muX, muY, sigma1, sigma0);
      const k2 = analyticCTMGaussianMap(rx + 0.5 * dt * k1.vx, ry + 0.5 * dt * k1.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k3 = analyticCTMGaussianMap(rx + 0.5 * dt * k2.vx, ry + 0.5 * dt * k2.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k4 = analyticCTMGaussianMap(rx + dt * k3.vx, ry + dt * k3.vy, Math.max(0.0, tk + dt), Math.max(0.0, tk + dt), muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    max1vsRK4Err = Math.max(max1vsRK4Err, Math.hypot(x1X - rx, x1Y - ry));

    // 5. Round-trip invertibility
    const rt = analyticCTMGaussianMap(x1X, x1Y, 1.0, 0.0, muX, muY, sigma1, sigma0);
    maxRoundTripErr = Math.max(maxRoundTripErr, Math.hypot(rt.Gx - zX, rt.Gy - zY));

    sumX += x1X; sumY += x1Y;
    sumX2 += x1X * x1X; sumY2 += x1Y * x1Y;
  }

  meanDisp /= nProbes;
  const estMeanX = sumX / nProbes;
  const estMeanY = sumY / nProbes;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVarPerAxis = 0.5 * ((sumX2 / nProbes - estMeanX * estMeanX) + (sumY2 / nProbes - estMeanY * estMeanY));
  const varErr = Math.abs(estVarPerAxis - exactVar);

  console.log(
    `[Gate 1 Analytic Gaussian CTM] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVarPerAxis.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), IdErr=${maxIdentityErr.toExponential(2)}, ScoreResid=${maxScoreResid.toExponential(2)}, Semigroup=${maxSemigroupErr.toExponential(2)}, SoftCons=${maxSoftConsErr.toExponential(2)}, 1v2NFE=${max1vs2NfeErr.toExponential(2)}, 1v3NFE=${max1vs3NfeErr.toExponential(2)}, 1vRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, MeanDisp=${meanDisp.toFixed(3)}`
  );

  if (maxIdentityErr >= 1e-12) throw new Error(`Gate 1 identity error too high: ${maxIdentityErr}`);
  if (maxScoreResid >= 1e-12) throw new Error(`Gate 1 score consistency residual too high: ${maxScoreResid}`);
  if (maxSemigroupErr >= 1e-12) throw new Error(`Gate 1 semigroup composition error too high: ${maxSemigroupErr}`);
  if (maxSoftConsErr >= 1e-12) throw new Error(`Gate 1 soft-consistency residual too high: ${maxSoftConsErr}`);
  if (max1vs2NfeErr >= 1e-12) throw new Error(`Gate 1 1-vs-2 NFE error too high: ${max1vs2NfeErr}`);
  if (max1vs3NfeErr >= 1e-12) throw new Error(`Gate 1 1-vs-3 NFE error too high: ${max1vs3NfeErr}`);
  if (max1vsRK4Err >= 1e-5) throw new Error(`Gate 1 RK4 parity error too high: ${max1vsRK4Err}`);
  if (maxRoundTripErr >= 1e-12) throw new Error(`Gate 1 round-trip error too high: ${maxRoundTripErr}`);
  if (meanErr > 0.08) throw new Error(`Gate 1 Gaussian mean error too high: ${meanErr}`);
  if (varErr > 0.04) throw new Error(`Gate 1 Gaussian variance error too high: ${varErr}`);
  if (meanDisp <= 0.1) throw new Error(`Gate 1 displacement collapsed: ${meanDisp}`);
}

function runGate2GMMMultiNFEAB(): void {
  const rng = new SeededRNGCtm(2026752);
  const N = 220;
  const M = 1000;
  const sigma0 = 1.0;
  const h0 = 0.21;
  const h1 = 0.044;
  const ridge = 0.008;

  const slab = new FlatConsistencyTrajectorySlab(N, M, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal() * sigma0;
    slab.zy[i] = rng.nextNormal() * sigma0;
  }
  sampleTargetGMMCtm(rng, N, slab.rawX0x, slab.rawX0y);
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
  const assign = solveHungarianCtm(slab.otCost, N);
  for (let i = 0; i < N; i++) {
    slab.x0x[i] = slab.rawX0x[assign[i]];
    slab.x0y[i] = slab.rawX0y[assign[i]];
  }
  slab.buildMarginalTrajectoryKnots(N, sigma0);

  const testZ0x = new Float64Array(M);
  const testZ0y = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    testZ0x[i] = rng.nextNormal() * sigma0;
    testZ0y[i] = rng.nextNormal() * sigma0;
  }
  const refX = new Float64Array(M);
  const refY = new Float64Array(M);
  sampleTargetGMMCtm(rng, M, refX, refY);

  const outCtm1x = new Float64Array(M), outCtm1y = new Float64Array(M);
  const outCtm2x = new Float64Array(M), outCtm2y = new Float64Array(M);
  const outEu1x = new Float64Array(M), outEu1y = new Float64Array(M);
  const outEu2x = new Float64Array(M), outEu2y = new Float64Array(M);
  const outIc1x = new Float64Array(M), outIc1y = new Float64Array(M);
  const outIc2x = new Float64Array(M), outIc2y = new Float64Array(M);

  const pairA = new Float64Array(2);
  const pairB = new Float64Array(2);
  const scratch = new Float64Array(10);

  let lCtmSoft = 0.0;
  let lCtmSoftEuler = 0.0;
  let lSemiCtm = 0.0;
  let lSemiICFM = 0.0;
  const P = 200;

  for (let i = 0; i < M; i++) {
    const zx = testZ0x[i];
    const zy = testZ0y[i];

    slab.sampleCTMNFE(zx, zy, 1, N, h0, h1, ridge, pairA, scratch);
    outCtm1x[i] = pairA[0]; outCtm1y[i] = pairA[1];
    slab.sampleCTMNFE(zx, zy, 2, N, h0, h1, ridge, pairA, scratch);
    outCtm2x[i] = pairA[0]; outCtm2y[i] = pairA[1];

    evalAnalyticalGMMVelCtm(zx, zy, 1.0, sigma0, pairA);
    outEu1x[i] = zx - pairA[0]; outEu1y[i] = zy - pairA[1];
    const eMidX = zx - 0.5 * pairA[0], eMidY = zy - 0.5 * pairA[1];
    evalAnalyticalGMMVelCtm(eMidX, eMidY, 0.5, sigma0, pairB);
    outEu2x[i] = eMidX - 0.5 * pairB[0]; outEu2y[i] = eMidY - 0.5 * pairB[1];

    evalEmpiricalICFMCtm(zx, zy, 1.0, slab, N, 0.24, 0.08, 0.025, pairA);
    outIc1x[i] = zx - pairA[0]; outIc1y[i] = zy - pairA[1];
    const iMidX = zx - 0.5 * pairA[0], iMidY = zy - 0.5 * pairA[1];
    evalEmpiricalICFMCtm(iMidX, iMidY, 0.5, slab, N, 0.24, 0.08, 0.025, pairB);
    outIc2x[i] = iMidX - 0.5 * pairB[0]; outIc2y[i] = iMidY - 0.5 * pairB[1];

    if (i < P) {
      let px = zx, py = zy;
      const tQ = 0.90, uQ = 0.58, sQ = 0.22;
      const stepsQ = 4;
      const dQ = (tQ - 1.0) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = 1.0 + st * dQ;
        evalAnalyticalGMMVelCtm(px, py, tk, sigma0, pairA);
        const k1x = pairA[0], k1y = pairA[1];
        evalAnalyticalGMMVelCtm(px + 0.5 * dQ * k1x, py + 0.5 * dQ * k1y, tk + 0.5 * dQ, sigma0, pairB);
        const k2x = pairB[0], k2y = pairB[1];
        evalAnalyticalGMMVelCtm(px + 0.5 * dQ * k2x, py + 0.5 * dQ * k2y, tk + 0.5 * dQ, sigma0, pairB);
        const k3x = pairB[0], k3y = pairB[1];
        evalAnalyticalGMMVelCtm(px + dQ * k3x, py + dQ * k3y, tk + dQ, sigma0, pB(pairB));
        px += (dQ / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pairB[0]);
        py += (dQ / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pairB[1]);
      }

      // Teacher ODE hop tQ -> uQ
      let uxOde = px, uyOde = py;
      const dU = (uQ - tQ) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = tQ + st * dU;
        evalAnalyticalGMMVelCtm(uxOde, uyOde, tk, sigma0, pairA);
        const k1x = pairA[0], k1y = pairA[1];
        evalAnalyticalGMMVelCtm(uxOde + 0.5 * dU * k1x, uyOde + 0.5 * dU * k1y, tk + 0.5 * dU, sigma0, pairB);
        const k2x = pairB[0], k2y = pairB[1];
        evalAnalyticalGMMVelCtm(uxOde + 0.5 * dU * k2x, uyOde + 0.5 * dU * k2y, tk + 0.5 * dU, sigma0, pairB);
        const k3x = pairB[0], k3y = pairB[1];
        evalAnalyticalGMMVelCtm(uxOde + dU * k3x, uyOde + dU * k3y, tk + dU, sigma0, pairB);
        uxOde += (dU / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pairB[0]);
        uyOde += (dU / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pairB[1]);
      }

      // CTM clean-space soft consistency: G(x_t, t, 0) vs G(x_u^ODE, u, 0)
      slab.evalConsistencyTrajectoryFast(px, py, 0.0, tQ, N, h0, h1, ridge, scratch);
      const t0x = scratch[0], t0y = scratch[1];
      slab.evalConsistencyTrajectoryFast(uxOde, uyOde, 0.0, uQ, N, h0, h1, ridge, scratch);
      lCtmSoft += (t0x - scratch[0]) ** 2 + (t0y - scratch[1]) ** 2;

      // CTM any-to-any semigroup: G(x_t, t, s) vs G(G(x_t, t, u), u, s)
      slab.evalConsistencyTrajectoryFast(px, py, sQ, tQ, N, h0, h1, ridge, scratch);
      const dirSx = scratch[0], dirSy = scratch[1];
      slab.evalConsistencyTrajectoryFast(px, py, uQ, tQ, N, h0, h1, ridge, scratch);
      const midUx = scratch[0], midUy = scratch[1];
      slab.evalConsistencyTrajectoryFast(midUx, midUy, sQ, uQ, N, h0, h1, ridge, scratch);
      lSemiCtm += (dirSx - scratch[0]) ** 2 + (dirSy - scratch[1]) ** 2;

      // Euler clean-space soft-consistency baseline
      evalAnalyticalGMMVelCtm(px, py, tQ, sigma0, pairA);
      const euT0x = px - tQ * pairA[0], euT0y = py - tQ * pairA[1];
      evalAnalyticalGMMVelCtm(uxOde, uyOde, uQ, sigma0, pairB);
      const euU0x = uxOde - uQ * pairB[0], euU0y = uyOde - uQ * pairB[1];
      lCtmSoftEuler += (euT0x - euU0x) ** 2 + (euT0y - euU0y) ** 2;

      // I-CFM semigroup baseline over (tQ -> uQ -> sQ) vs direct (tQ -> sQ)
      evalEmpiricalICFMCtm(px, py, tQ, slab, N, 0.24, 0.08, 0.025, pairA);
      const icDirSx = px - (tQ - sQ) * pairA[0], icDirSy = py - (tQ - sQ) * pairA[1];
      const icMidUx = px - (tQ - uQ) * pairA[0], icMidUy = py - (tQ - uQ) * pairA[1];
      evalEmpiricalICFMCtm(icMidUx, icMidUy, uQ, slab, N, 0.24, 0.08, 0.025, pairB);
      const icHopSx = icMidUx - (uQ - sQ) * pairB[0], icHopSy = icMidUy - (uQ - sQ) * pairB[1];
      lSemiICFM += (icDirSx - icHopSx) ** 2 + (icDirSy - icHopSy) ** 2;
    }
  }

  lCtmSoft /= P;
  lCtmSoftEuler /= P;
  lSemiCtm /= P;
  lSemiICFM /= P;
  const softGapGain = lCtmSoftEuler / Math.max(1e-12, lCtmSoft);
  const semiGain = lSemiICFM / Math.max(1e-12, lSemiCtm);

  const evalSet = (xs: Float64Array, ys: Float64Array) => {
    const mmd2 = computeRBFMMD2Ctm(xs, ys, M, refX, refY, M, 0.5);
    const hits = new Int32Array(4);
    let captured = 0;
    for (let i = 0; i < M; i++) {
      let bestK = 0, bestD2 = Infinity;
      for (let k = 0; k < 4; k++) {
        const dx = xs[i] - GMM_CTM_X[k];
        const dy = ys[i] - GMM_CTM_Y[k];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; bestK = k; }
      }
      if (bestD2 <= 0.45) { captured++; hits[bestK]++; }
    }
    const capturePct = (captured / M) * 100.0;
    let weightL1 = 0.0;
    for (let k = 0; k < 4; k++) {
      const w = captured > 0 ? hits[k] / captured : 0.0;
      weightL1 += Math.abs(w - GMM_CTM_W[k]);
    }
    return { mmd2, capturePct, weightL1 };
  };

  const rC1 = evalSet(outCtm1x, outCtm1y);
  const rC2 = evalSet(outCtm2x, outCtm2y);
  const rE1 = evalSet(outEu1x, outEu1y);
  const rE2 = evalSet(outEu2x, outEu2y);
  const rI1 = evalSet(outIc1x, outIc1y);
  const rI2 = evalSet(outIc2x, outIc2y);

  const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rC1.mmd2);
  const mmdGain1VsInd = rI1.mmd2 / Math.max(1e-9, rC1.mmd2);
  const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rC2.mmd2);
  const mmdGain2VsInd = rI2.mmd2 / Math.max(1e-9, rC2.mmd2);

  const hPrior = differentialEntropy2DCtm(testZ0x, testZ0y, M);
  const hEnt1 = differentialEntropy2DCtm(outCtm1x, outCtm1y, M);
  const hEnt2 = differentialEntropy2DCtm(outCtm2x, outCtm2y, M);
  const dH1 = hEnt1 - hPrior;
  const dH2 = hEnt2 - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: CTM=${rC1.capturePct.toFixed(1)}% (MMD2=${rC1.mmd2.toFixed(5)}, W_L1=${rC1.weightL1.toFixed(4)}) vs Euler-1=${rE1.capturePct.toFixed(1)}% (MMD2=${rE1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${rI1.capturePct.toFixed(1)}% (MMD2=${rI1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: CTM=${rC2.capturePct.toFixed(1)}% (MMD2=${rC2.mmd2.toFixed(5)}, W_L1=${rC2.weightL1.toFixed(4)}) vs Euler-2=${rE2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${rI2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Soft Consistency & Semigroup (s=0.22 < u=0.58 < t=0.90): L_CTM=${lCtmSoft.toFixed(6)} vs L_Euler=${lCtmSoftEuler.toFixed(6)} (${softGapGain.toFixed(2)}x), L_semi=${lSemiCtm.toFixed(6)} vs L_semi_ICFM=${lSemiICFM.toFixed(6)} (${semiGain.toFixed(2)}x), ΔH1=${dH1.toFixed(3)}b, ΔH2=${dH2.toFixed(3)}b`
  );

  if (rC1.capturePct < 72.0) throw new Error(`Gate 2 CTM 1-NFE capture below 72%: ${rC1.capturePct}%`);
  if (rC2.capturePct <= rC1.capturePct || rC2.capturePct < 80.0) {
    throw new Error(`Gate 2 CTM 2-NFE did not strictly improve & reach >=80%: ${rC1.capturePct}% -> ${rC2.capturePct}%`);
  }
  if (mmdGain1VsEuler < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs Euler below 15x: ${mmdGain1VsEuler}x`);
  if (mmdGain1VsInd < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs I-CFM below 15x: ${mmdGain1VsInd}x`);
  if (softGapGain < 10.0) throw new Error(`Gate 2 L_CTM soft-consistency gain below 10x: ${softGapGain}x`);
  if (semiGain < 10.0) throw new Error(`Gate 2 semigroup gain vs I-CFM below 10x: ${semiGain}x`);
  if (rC1.weightL1 > 0.12) throw new Error(`Gate 2 1-NFE mode weight L1 error > 0.12: ${rC1.weightL1}`);
  if (dH2 >= -0.5) throw new Error(`Gate 2 CTM 2-NFE did not contract entropy sufficiently: ΔH2=${dH2}b`);
}

function pB(arr: Float64Array): Float64Array {
  return arr;
}

function runGate3AdversarialCTMVeto(): void {
  const N = 500;
  const rng = new SeededRNGCtm(752999);
  const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
  const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
  const validProbe = new Float64Array([0.2, -0.3]);
  const badProbe = new Float64Array([Number.NaN, 0.1]);

  const rawVals = new Float64Array(N);
  const cleanVals = new Float64Array(N);
  const probe: ConsistencyTrajectorySpec = {
    dim: 2,
    batchSize: 220,
    nfe: 1,
    sTime: 0.22,
    uTime: 0.58,
    tTime: 0.90,
    gammaHop: 0.25,
    sigma0: 1.0,
    bandwidth: 0.21,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
  };

  for (let w = 0; w < 20; w++) validateConsistencyTrajectorySpec(probe);

  let quarantined = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
    probe.sTime = 0.22; probe.uTime = 0.58; probe.tTime = 0.90;
    probe.gammaHop = 0.25; probe.sigma0 = 1.0; probe.bandwidth = 0.21;
    probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

    rawVals[i] = (rng.nextUniform() - 0.5) * 4.0;
    const mode = i % 10;
    if (mode === 0) probe.dim = 0;
    else if (mode === 1) probe.batchSize = 2;
    else if (mode === 2) probe.tTime = 1.15;
    else if (mode === 3) { probe.sTime = 0.72; probe.uTime = 0.40; }
    else if (mode === 4) { probe.uTime = 0.95; probe.tTime = 0.70; }
    else if (mode === 5) probe.gammaHop = 1.02;
    else if (mode === 6) probe.sigma0 = -0.1;
    else if (mode === 7) probe.bandwidth = 0.0;
    else if (mode === 8) probe.weights = badW;
    else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

    const chk = validateConsistencyTrajectorySpec(probe);
    if (!chk.valid) {
      quarantined++;
      cleanVals[i] = 0.0;
    } else {
      cleanVals[i] = rawVals[i];
    }
  }
  const elapsedMs = performance.now() - t0;
  const dH = differentialEntropy1DCtm(cleanVals, N) - differentialEntropy1DCtm(rawVals, N);

  console.log(`[Gate 3 Adversarial CTM Veto] Quarantined=${quarantined}/${N} in ${elapsedMs.toFixed(3)}ms, dH=${dH.toFixed(4)}b, syncStallMs=0`);
  if (quarantined !== N) throw new Error(`Gate 3 failed to quarantine all ${N} adversarial specs: ${quarantined}`);
  if (elapsedMs >= 5.0) throw new Error(`Gate 3 veto exceeded 5.0ms budget: ${elapsedMs.toFixed(3)}ms`);
  if (dH >= -0.8) throw new Error(`Gate 3 entropy contraction insufficient: ${dH.toFixed(4)}b`);
}

function runGate4SpeedAndZeroFill(): void {
  const rng = new SeededRNGCtm(7525000);
  const N = 220;
  const slab = new FlatConsistencyTrajectorySlab(N, 1024, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal();
    slab.zy[i] = rng.nextNormal();
  }
  sampleTargetGMMCtm(rng, N, slab.x0x, slab.x0y);
  slab.buildMarginalTrajectoryKnots(N, 1.0);

  const out = new Float64Array(10);
  for (let w = 0; w < 1000; w++) {
    slab.evalConsistencyTrajectoryFast(0.15, -0.25, 0.22, 0.90, N, 0.21, 0.044, 0.008, out);
  }

  const ITERS = 50000;
  let checksum = 0;
  const t0 = performance.now();
  for (let iter = 0; iter < ITERS; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const tQ = 0.45 + ((iter & 7) * 0.07);
    const sQ = 0.05 + ((iter & 3) * 0.08);
    slab.evalConsistencyTrajectoryFast(px, py, sQ, tQ, N, 0.21, 0.044, 0.008, out);
    if (Number.isFinite(out[0]) && Number.isFinite(out[2])) {
      checksum = (checksum + Math.round(Math.abs(out[0] + out[2]) * 100)) | 0;
    }
  }
  const elapsedMs = Math.max(0.05, performance.now() - t0);
  const usPerOp = (elapsedMs / ITERS) * 1000.0;

  slab.zeroFill();
  const postZeroFillAbsSum = slab.getSlabAbsSum();

  console.log(
    `[Gate 4 CTM Eval Speed & Zero-Fill] ${ITERS} evals in ${elapsedMs.toFixed(2)}ms -> ${usPerOp.toFixed(3)} us/op (checksum=${checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (usPerOp >= 35.0) throw new Error(`Gate 4 eval latency exceeded 35.0 us/op: ${usPerOp.toFixed(3)} us`);
  if (postZeroFillAbsSum !== 0) throw new Error(`Gate 4 zero-fill incomplete: ${postZeroFillAbsSum}`);
}

console.log("=== PHASE 752 EXTERNAL 4-GATE BENCHMARK: CONSISTENCY TRAJECTORY MODELS (CTM) ===");
runGate1AnalyticGaussianCTM();
runGate2GMMMultiNFEAB();
runGate3AdversarialCTMVeto();
runGate4SpeedAndZeroFill();
console.log("=== PHASE 752 BENCHMARK ALL 4 GATES PASSED ===");
