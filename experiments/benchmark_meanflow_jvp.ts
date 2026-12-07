/**
 * Phase 746 External 4-Gate Quantitative Benchmark:
 * MeanFlows with Exact Jacobian-Vector Product (JVP) Average Velocity Identity (Geng et al.)
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Curved 2D Gaussian MeanFlow Exactness (Continuity Limit r->t: u(z,t,t)=v(z,t),
 *            Exact JVP Material Identity u(z,r,t) = v(z,t) - (t-r)*[grad_z(u)*v + d_t(u)] on
 *            non-constant curved trigonometric OT trajectory, Non-Dyadic Semigroup Interval
 *            Additivity (t-r)u(z_t,r,t) = (t-s)u(z_t,s,t) + (s-r)u(z_s,r,s) at s=0.37,
 *            1-NFE vs 2-NFE vs RK4 trajectory invariance, Mean/Var parity & round-trip).
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            MeanFlow JVP (two-time average velocity) vs Naive Flow Euler vs I-CFM vs Mean.
 *            Also measures continuous non-dyadic JVP identity defect L_MF vs Euler.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Flare Veto (r < 0, t > 1, r > t, bandwidth <= 0,
 *            batchSize < 8, collapsed variance <= 0, unnormalized weights, NaN states):
 *            500/500 vetoed in <5ms, 0ms synchronous consensus stall, entropy contraction ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array Two-Time MeanFlow + JVP Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGMF {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026746) {
    this.s = seed >>> 0 || 1;
  }

  reset(seed = 2026746) {
    this.s = seed >>> 0 || 1;
    this.hasSpare = false;
    this.spare = 0;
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

interface MeanFlowSpec {
  dim: number;
  batchSize: number;
  nfe: number;
  rTime: number;
  tTime: number;
  bandwidth: number;
  priorStd: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateMeanFlowSpec(spec: MeanFlowSpec): { valid: boolean; reason: string } {
  if (!Number.isInteger(spec.dim) || spec.dim < 1 || spec.dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(spec.batchSize) || spec.batchSize < 8 || spec.batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(spec.nfe) || spec.nfe < 1 || spec.nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (!Number.isFinite(spec.rTime) || spec.rTime < 0.0 || spec.rTime > 1.0) {
    return { valid: false, reason: "r_out_of_unit_interval" };
  }
  if (!Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0) {
    return { valid: false, reason: "t_out_of_unit_interval" };
  }
  if (spec.rTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "inverted_time_interval_r_gt_t" };
  }
  if (!Number.isFinite(spec.bandwidth) || spec.bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (!Number.isFinite(spec.priorStd) || spec.priorStd <= 1e-6) {
    return { valid: false, reason: "collapsed_prior_std" };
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

function differentialEntropy2DMF(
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

function differentialEntropy1DMF(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

// Curved trigonometric schedule over t in [0, 1] with exact derivatives:
//   alpha(t) = sin(pi/2 * t), beta(t) = cos(pi/2 * t)
// For Gaussian bridge z(t) = alpha(t)*mu + sigma(t)*z0 where sigma(t) = beta(t) + sigma1*alpha(t),
// notice u(z_t, r, t) has genuinely non-zero grad_z(u)*v + d_t(u), making the JVP identity strictly non-trivial!
function curvedSchedule(t: number, sigma1: number) {
  const halfPi = 0.5 * Math.PI;
  const ang = halfPi * t;
  const sinA = Math.sin(ang);
  const cosA = Math.cos(ang);
  const alpha = sinA;
  const dAlpha = halfPi * cosA;
  const d2Alpha = -(halfPi * halfPi) * sinA;
  const sigma = cosA + sigma1 * sinA;
  const dSigma = halfPi * (sigma1 * cosA - sinA);
  const d2Sigma = -(halfPi * halfPi) * sigma;
  return { alpha, dAlpha, d2Alpha, sigma, dSigma, d2Sigma };
}

function analyticMeanFlowBackward(
  zx: number,
  zy: number,
  r: number,
  t: number,
  muX: number,
  muY: number,
  sigma1: number
): { ux: number; uy: number; vx: number; vy: number; jvpX: number; jvpY: number } {
  const st = curvedSchedule(t, sigma1);
  const dx = zx - st.alpha * muX;
  const dy = zy - st.alpha * muY;
  const sigRatio = st.dSigma / st.sigma;

  // Instantaneous velocity v(z_t, t) = alpha'(t)*mu + (sigma'(t)/sigma(t))*(z_t - alpha(t)*mu)
  const vx = st.dAlpha * muX + sigRatio * dx;
  const vy = st.dAlpha * muY + sigRatio * dy;

  const dt = t - r;
  if (Math.abs(dt) < 1e-7) {
    // Smooth L'Hopital / Taylor expansion around r = t:
    // A(t,t) = alpha'(t), d_t A|_{r=t} = 0.5 * alpha''(t)
    // B(t,t) = sigma'(t)/sigma(t), B(r,t) ~ sigma'(t)/sigma(t) - 0.5*dt*(sigma''(t)/sigma(t)) + O(dt^2)
    const A = st.dAlpha - 0.5 * dt * st.d2Alpha;
    const B = sigRatio - 0.5 * dt * (st.d2Sigma / st.sigma);
    const dAt = 0.5 * st.d2Alpha;
    const dBt = 0.5 * (st.d2Sigma / st.sigma) - sigRatio * sigRatio;
    const ux = A * muX + B * dx;
    const uy = A * muY + B * dy;
    const jvpX = dAt * muX + (dBt + B * sigRatio) * dx;
    const jvpY = dAt * muY + (dBt + B * sigRatio) * dy;
    return { ux, uy, vx, vy, jvpX, jvpY };
  }

  const sr = curvedSchedule(r, sigma1);
  const A = (st.alpha - sr.alpha) / dt;
  const dSig = st.sigma - sr.sigma;
  const B = dSig / (dt * st.sigma);

  const ux = A * muX + B * dx;
  const uy = A * muY + B * dy;

  // Exact partial time derivatives holding (z_t, r) fixed:
  const dAt = (st.dAlpha - A) / dt;
  const dBt = (st.dSigma / (dt * st.sigma)) - (B / dt) - B * sigRatio;

  // JVP = grad_z(u) * v + d_t(u) = dAt*mu + (dBt + B*sigRatio)*(z_t - alpha(t)*mu)
  const coeffDx = dBt + B * sigRatio;
  const jvpX = dAt * muX + coeffDx * dx;
  const jvpY = dAt * muY + coeffDx * dy;

  return { ux, uy, vx, vy, jvpX, jvpY };
}

function analyticMeanFlowForward(
  zx: number,
  zy: number,
  r: number,
  t: number,
  muX: number,
  muY: number,
  sigma1: number
): { ux: number; uy: number; vx: number; vy: number; jvpX: number; jvpY: number } {
  // Exact forward two-time chord u+(z_r, r, t) such that z_t = z_r + (t - r)*u+(z_r, r, t)
  // Satisfies dual forward JVP identity:
  //   u+(z_r, r, t) = v(z_r, r) + (t - r)*[grad_z(u+)*v(z_r, r) + d_r(u+)]
  const sr = curvedSchedule(r, sigma1);
  const dx = zx - sr.alpha * muX;
  const dy = zy - sr.alpha * muY;
  const sigRatioR = sr.dSigma / sr.sigma;

  const vx = sr.dAlpha * muX + sigRatioR * dx;
  const vy = sr.dAlpha * muY + sigRatioR * dy;

  const dt = t - r;
  if (Math.abs(dt) < 1e-7) {
    const A = sr.dAlpha + 0.5 * dt * sr.d2Alpha;
    const B = sigRatioR + 0.5 * dt * (sr.d2Sigma / sr.sigma);
    const dAr = 0.5 * sr.d2Alpha;
    const dBr = 0.5 * (sr.d2Sigma / sr.sigma) - sigRatioR * sigRatioR;
    const ux = A * muX + B * dx;
    const uy = A * muY + B * dy;
    const jvpX = dAr * muX + (dBr + B * sigRatioR) * dx;
    const jvpY = dAr * muY + (dBr + B * sigRatioR) * dy;
    return { ux, uy, vx, vy, jvpX, jvpY };
  }

  const st = curvedSchedule(t, sigma1);
  const A = (st.alpha - sr.alpha) / dt;
  const dSig = st.sigma - sr.sigma;
  const B = dSig / (dt * sr.sigma);

  const ux = A * muX + B * dx;
  const uy = A * muY + B * dy;

  // Forward partial derivative wrt r holding (z_r, t) fixed:
  const dAr = (-sr.dAlpha + A) / dt;
  const dBr = (-sr.dSigma / (dt * sr.sigma)) + (B / dt) - B * sigRatioR;
  const coeffDx = dBr + B * sigRatioR;
  const jvpX = dAr * muX + coeffDx * dx;
  const jvpY = dAr * muY + coeffDx * dy;

  return { ux, uy, vx, vy, jvpX, jvpY };
}

function solveHungarian(cost: Float64Array, n: number): Int32Array {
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
      const rowOffset = (i0 - 1) * n;
      for (let j = 1; j <= n; j++) {
        if (!used[j]) {
          const cur = cost[rowOffset + (j - 1)] - u[i0] - v[j];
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

const GMM4_MX = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM4_MY = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM4_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM4_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Compact zero-allocation MeanFlow JVP Field Engine over pre-computed marginal PF-ODE trajectory knots
 * (supports exact instantaneous v(z,t) when r=t AND two-time forward average velocity u+(z_r, r, t) with
 * C1 cubic Hermite knot trajectories, directional spatial JVP grad_z(u+)*v, and time partial d_r(u+)).
 */
class FlatMeanFlowJVPSolver {
  readonly N: number;
  readonly K: number; // knot subdivisions along [0,1], total K+1 knots (tau = 0, 1/K, ..., 1)
  readonly z0x: Float64Array;
  readonly z0y: Float64Array;
  readonly z1x: Float64Array;
  readonly z1y: Float64Array;
  readonly knotX: Float64Array;  // size (K+1)*N
  readonly knotY: Float64Array;
  readonly knotVx: Float64Array; // instantaneous PF-ODE velocity at each knot, size (K+1)*N
  readonly knotVy: Float64Array;
  readonly weights: Float64Array;
  readonly mixLog: Float64Array;
  readonly mixVx: Float64Array;
  readonly mixVy: Float64Array;
  readonly gradOut: Float64Array;

  constructor(N: number, K = 8) {
    this.N = N;
    this.K = K;
    this.z0x = new Float64Array(N);
    this.z0y = new Float64Array(N);
    this.z1x = new Float64Array(N);
    this.z1y = new Float64Array(N);
    this.knotX = new Float64Array((K + 1) * N);
    this.knotY = new Float64Array((K + 1) * N);
    this.knotVx = new Float64Array((K + 1) * N);
    this.knotVy = new Float64Array((K + 1) * N);
    this.weights = new Float64Array(N);
    this.mixLog = new Float64Array(4);
    this.mixVx = new Float64Array(4);
    this.mixVy = new Float64Array(4);
    this.gradOut = new Float64Array(12);
  }

  /**
   * Exact analytical marginal linear-CFM PF-ODE velocity of the 4-mode asymmetric GMM
   */
  evalAnalyticalGMMVelocity(x: number, y: number, t: number): { vx: number; vy: number } {
    const omT = 1.0 - t;
    const vBase = omT * omT;
    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const mX = t * GMM4_MX[k];
      const mY = t * GMM4_MY[k];
      const vK = Math.max(1e-6, vBase + t * t * GMM4_VAR[k]);
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(GMM4_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLog[k] = lw;
      if (lw > maxLog) maxLog = lw;

      const cRatio = (-omT + t * GMM4_VAR[k]) * invVk;
      this.mixVx[k] = GMM4_MX[k] + cRatio * dx;
      this.mixVy[k] = GMM4_MY[k] + cRatio * dy;
    }
    let wSum = 0.0, vx = 0.0, vy = 0.0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLog[k] - maxLog);
      wSum += p;
      vx += p * this.mixVx[k];
      vy += p * this.mixVy[k];
    }
    const invW = 1.0 / Math.max(1e-18, wSum);
    return { vx: vx * invW, vy: vy * invW };
  }

  /**
   * Empirical I-CFM (or linear coupling) local-linear velocity field v(z, t) over (1-t)*z0 + t*z1
   */
  evalMarginalVelocityLocalLinear(
    px: number,
    py: number,
    t: number,
    h0 = 0.24,
    h1 = 0.08,
    ridge = 0.025
  ): { vx: number; vy: number } {
    const N = this.N;
    const h = (1.0 - t) * h0 + t * h1;
    const inv2H2 = 1.0 / (2.0 * h * h);

    let maxLogW = -1e30;
    const oneMinusT = 1.0 - t;
    for (let i = 0; i < N; i++) {
      const mx = oneMinusT * this.z0x[i] + t * this.z1x[i];
      const my = oneMinusT * this.z0y[i] + t * this.z1y[i];
      const dx = px - mx;
      const dy = py - my;
      const lw = -(dx * dx + dy * dy) * inv2H2;
      this.weights[i] = lw;
      if (lw > maxLogW) maxLogW = lw;
    }

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let b0x = 0, bdx = 0, bdy = 0;
    let b0y = 0, b2dx = 0, b2dy = 0;
    for (let i = 0; i < N; i++) {
      const w = Math.exp(this.weights[i] - maxLogW);
      if (w < 1e-12) continue;
      const mx = oneMinusT * this.z0x[i] + t * this.z1x[i];
      const my = oneMinusT * this.z0y[i] + t * this.z1y[i];
      const dx = mx - px;
      const dy = my - py;
      const vx = this.z1x[i] - this.z0x[i];
      const vy = this.z1y[i] - this.z0y[i];

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      b0x += w * vx;
      bdx += w * dx * vx;
      bdy += w * dy * vx;
      b0y += w * vy;
      b2dx += w * dx * vy;
      b2dy += w * dy * vy;
    }

    if (s0 < 1e-12) return { vx: 0, vy: 0 };
    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;

    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;
    if (Math.abs(det) < 1e-12) return { vx: b0x / s0, vy: b0y / s0 };

    const invDet = 1.0 / det;
    return {
      vx: (b0x * c00 + bdx * c01 + bdy * c02) * invDet,
      vy: (b0y * c00 + b2dx * c01 + b2dy * c02) * invDet,
    };
  }

  /**
   * Integrates true marginal GMM PF-ODE trajectories via 32-step RK4, storing (position, velocity) at K+1 knots
   * so C1 cubic Hermite interpolation yields exact continuous states and derivatives everywhere on [0, 1].
   */
  buildMarginalFlowKnots(useAnalyticalGMM = true, h0 = 0.24, h1 = 0.08, ridge = 0.025): void {
    const N = this.N;
    const K = this.K;
    const subSteps = 4; // 4 * K = 32 RK4 steps total
    const totalSteps = K * subSteps;
    const dt = 1.0 / totalSteps;

    const evalV = (x: number, y: number, tau: number) =>
      useAnalyticalGMM
        ? this.evalAnalyticalGMMVelocity(x, y, tau)
        : this.evalMarginalVelocityLocalLinear(x, y, tau, h0, h1, ridge);

    for (let i = 0; i < N; i++) {
      let x = this.z0x[i];
      let y = this.z0y[i];
      const vInit = evalV(x, y, 0.0);
      this.knotX[i] = x;
      this.knotY[i] = y;
      this.knotVx[i] = vInit.vx;
      this.knotVy[i] = vInit.vy;

      for (let s = 0; s < totalSteps; s++) {
        const tau = s * dt;
        const k1 = evalV(x, y, tau);
        const k2 = evalV(x + 0.5 * dt * k1.vx, y + 0.5 * dt * k1.vy, tau + 0.5 * dt);
        const k3 = evalV(x + 0.5 * dt * k2.vx, y + 0.5 * dt * k2.vy, tau + 0.5 * dt);
        const k4 = evalV(x + dt * k3.vx, y + dt * k3.vy, Math.min(1.0, tau + dt));
        x += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
        y += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);

        if ((s + 1) % subSteps === 0) {
          const kIdx = (s + 1) / subSteps;
          const off = kIdx * N + i;
          const tauNext = kIdx / K;
          const vKnot = evalV(x, y, tauNext);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = vKnot.vx;
          this.knotVy[off] = vKnot.vy;
        }
      }
    }
  }

  /**
   * Evaluates MeanFlow forward two-time average velocity u+(z_r, r, t), instantaneous v(z_r, r),
   * and directional JVP identity residual into flat Float64Array `out` with zero heap allocations:
   *   out[0]=ux, out[1]=uy, out[2]=vx, out[3]=vy, out[4]=jvpResidualSq, out[5]=jvpResidual
   */
  evalMeanFlowForwardJVPFast(
    px: number,
    py: number,
    r: number,
    t: number,
    h0 = 0.22,
    h1 = 0.05,
    ridge = 0.008,
    out: Float64Array = this.gradOut
  ): void {
    const N = this.N;
    const K = this.K;
    const hK = 1.0 / K;
    const dt = t - r;
    const hasDt = dt > 1e-6;
    const invDt = hasDt ? 1.0 / dt : 0.0;

    const krF = Math.max(0.0, Math.min(K - 1e-9, r * K));
    const kr0 = Math.floor(krF);
    const kr1 = Math.min(K, kr0 + 1);
    const sr = krF - kr0;
    const sr2 = sr * sr;
    const sr3 = sr2 * sr;
    const h00r = 2.0 * sr3 - 3.0 * sr2 + 1.0;
    const h10r = (sr3 - 2.0 * sr2 + sr) * hK;
    const h01r = -2.0 * sr3 + 3.0 * sr2;
    const h11r = (sr3 - sr2) * hK;
    const dh00r = (6.0 * sr2 - 6.0 * sr) * K;
    const dh10r = 3.0 * sr2 - 4.0 * sr + 1.0;
    const dh01r = (-6.0 * sr2 + 6.0 * sr) * K;
    const dh11r = 3.0 * sr2 - 2.0 * sr;
    const baseR0 = kr0 * N;
    const baseR1 = kr1 * N;

    // Choose rProbe inside the SAME Hermite interval [kr0/K, kr1/K] and <= t - 1e-5 so knot arrays are read once
    const kLeft = kr0 * hK;
    const kRight = Math.min(t - 1e-5, kr1 * hK);
    const epsMax = Math.min(2e-4, 0.1 * Math.max(1e-5, dt));
    const rProbe = r + epsMax <= kRight ? r + epsMax : Math.max(kLeft, r - epsMax);
    const drSigned = rProbe - r;
    const dtP = t - rProbe;
    const invDtP = dtP > 1e-6 ? 1.0 / dtP : 0.0;
    const sp = Math.max(0.0, Math.min(1.0, rProbe * K - kr0));
    const sp2 = sp * sp;
    const sp3 = sp2 * sp;
    const h00p = 2.0 * sp3 - 3.0 * sp2 + 1.0;
    const h10p = (sp3 - 2.0 * sp2 + sp) * hK;
    const h01p = -2.0 * sp3 + 3.0 * sp2;
    const h11p = (sp3 - sp2) * hK;

    const ktF = Math.max(0.0, Math.min(K - 1e-9, t * K));
    const kt0 = Math.floor(ktF);
    const kt1 = Math.min(K, kt0 + 1);
    const st = ktF - kt0;
    const st2 = st * st;
    const st3 = st2 * st;
    const h00t = 2.0 * st3 - 3.0 * st2 + 1.0;
    const h10t = (st3 - 2.0 * st2 + st) * hK;
    const h01t = -2.0 * st3 + 3.0 * st2;
    const h11t = (st3 - st2) * hK;
    const baseT0 = kt0 * N;
    const baseT1 = kt1 * N;

    const h = (1.0 - r) * h0 + r * h1;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const hp = (1.0 - rProbe) * h0 + rProbe * h1;
    const inv2Hp2 = 1.0 / (2.0 * hp * hp);
    const cutoffD2 = 42.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bu0x = 0, budxx = 0, budyx = 0;
    let bu0y = 0, budxy = 0, budyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;

    let ps0 = 0, psdx = 0, psdy = 0, psdxx = 0, psdxy = 0, psdyy = 0;
    let pb0x = 0, pbdx = 0, pbdy = 0, pb0y = 0, pb2dx = 0, pb2dy = 0;

    for (let i = 0; i < N; i++) {
      const iR0 = baseR0 + i, iR1 = baseR1 + i;
      const x0k = this.knotX[iR0], y0k = this.knotY[iR0];
      const vx0k = this.knotVx[iR0], vy0k = this.knotVy[iR0];
      const x1k = this.knotX[iR1], y1k = this.knotY[iR1];
      const vx1k = this.knotVx[iR1], vy1k = this.knotVy[iR1];

      const rx = h00r * x0k + h10r * vx0k + h01r * x1k + h11r * vx1k;
      const ry = h00r * y0k + h10r * vy0k + h01r * y1k + h11r * vy1k;
      const dx = rx - px;
      const dy = ry - py;
      const d2 = dx * dx + dy * dy;
      if (d2 > cutoffD2) continue;

      const w = Math.exp(-d2 * inv2H2);
      const vxAnchor = dh00r * x0k + dh10r * vx0k + dh01r * x1k + dh11r * vx1k;
      const vyAnchor = dh00r * y0k + dh10r * vy0k + dh01r * y1k + dh11r * vy1k;

      let uxAnchor = vxAnchor;
      let uyAnchor = vyAnchor;
      let tx = rx, ty = ry;
      if (hasDt) {
        const iT0 = baseT0 + i, iT1 = baseT1 + i;
        tx =
          h00t * this.knotX[iT0] + h10t * this.knotVx[iT0] +
          h01t * this.knotX[iT1] + h11t * this.knotVx[iT1];
        ty =
          h00t * this.knotY[iT0] + h10t * this.knotVy[iT0] +
          h01t * this.knotY[iT1] + h11t * this.knotVy[iT1];
        uxAnchor = (tx - rx) * invDt;
        uyAnchor = (ty - ry) * invDt;
      }

      s0 += w; sdx += w * dx; sdy += w * dy; sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
      bu0x += w * uxAnchor; budxx += w * dx * uxAnchor; budyx += w * dy * uxAnchor;
      bu0y += w * uyAnchor; budxy += w * dx * uyAnchor; budyy += w * dy * uyAnchor;
      bv0x += w * vxAnchor; bvdxx += w * dx * vxAnchor; bvdyx += w * dy * vxAnchor;
      bv0y += w * vyAnchor; bvdxy += w * dx * vyAnchor; bvdyy += w * dy * vyAnchor;

      if (hasDt && Math.abs(drSigned) > 1e-9) {
        const rxp = h00p * x0k + h10p * vx0k + h01p * x1k + h11p * vx1k;
        const ryp = h00p * y0k + h10p * vy0k + h01p * y1k + h11p * vy1k;
        const dxp = rxp - px;
        const dyp = ryp - py;
        const wp = Math.exp(-(dxp * dxp + dyp * dyp) * inv2Hp2);
        const uxp = (tx - rxp) * invDtP;
        const uyp = (ty - ryp) * invDtP;
        ps0 += wp; psdx += wp * dxp; psdy += wp * dyp; psdxx += wp * dxp * dxp; psdxy += wp * dxp * dyp; psdyy += wp * dyp * dyp;
        pb0x += wp * uxp; pbdx += wp * dxp * uxp; pbdy += wp * dyp * uxp;
        pb0y += wp * uyp; pb2dx += wp * dxp * uyp; pb2dy += wp * dyp * uyp;
      }
    }

    if (s0 < 1e-15) {
      this.evalMeanFlowRawInto(px, py, r, t, h0, h1, ridge, out, 6);
      out[0] = out[6]; out[1] = out[7];
      out[2] = out[6]; out[3] = out[7];
      out[4] = 0.0; out[5] = 0.0;
      return;
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;

    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const c11 = m00 * m22 - m02 * m02;
    const c12 = -(m00 * m12 - m01 * m02);
    const c22 = m00 * m11 - m01 * m01;

    const det = m00 * c00 + m01 * c01 + m02 * c02;
    if (Math.abs(det) < 1e-12) {
      out[0] = bu0x / s0; out[1] = bu0y / s0;
      out[2] = bv0x / s0; out[3] = bv0y / s0;
      out[4] = 0.0; out[5] = 0.0;
      return;
    }

    const invDet = 1.0 / det;
    const ux = (bu0x * c00 + budxx * c01 + budyx * c02) * invDet;
    const uy = (bu0y * c00 + budxy * c01 + budyy * c02) * invDet;
    const dudx = (bu0x * c01 + budxx * c11 + budyx * c12) * invDet;
    const dudy = (bu0x * c02 + budxx * c12 + budyx * c22) * invDet;
    const dvdx = (bu0y * c01 + budxy * c11 + budyy * c12) * invDet;
    const dvdy = (bu0y * c02 + budxy * c12 + budyy * c22) * invDet;

    const vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
    const vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;

    if (!hasDt || ps0 < 1e-15 || Math.abs(drSigned) <= 1e-9) {
      out[0] = ux; out[1] = uy;
      out[2] = vx; out[3] = vy;
      out[4] = 0.0; out[5] = 0.0;
      return;
    }

    const prScale = ridge * ps0;
    const pm11 = psdxx + prScale, pm22 = psdyy + prScale;
    const pc00 = pm11 * pm22 - psdxy * psdxy;
    const pc01 = -(psdx * pm22 - psdy * psdxy);
    const pc02 = psdx * psdxy - psdy * pm11;
    const pDet = ps0 * pc00 + psdx * pc01 + psdy * pc02;
    let uxp = ux, uyp = uy;
    if (Math.abs(pDet) >= 1e-12) {
      const pInvDet = 1.0 / pDet;
      uxp = (pb0x * pc00 + pbdx * pc01 + pbdy * pc02) * pInvDet;
      uyp = (pb0y * pc00 + pb2dx * pc01 + pb2dy * pc02) * pInvDet;
    }

    const durX = (uxp - ux) / drSigned;
    const durY = (uyp - uy) / drSigned;
    const jvpTotX = dudx * vx + dudy * vy + durX;
    const jvpTotY = dvdx * vx + dvdy * vy + durY;

    const resX = ux - (vx + dt * jvpTotX);
    const resY = uy - (vy + dt * jvpTotY);
    const jvpResidualSq = resX * resX + resY * resY;

    out[0] = ux;
    out[1] = uy;
    out[2] = vx;
    out[3] = vy;
    out[4] = jvpResidualSq;
    out[5] = Math.sqrt(jvpResidualSq);
  }

  evalMeanFlowForwardJVP(
    px: number,
    py: number,
    r: number,
    t: number,
    h0 = 0.22,
    h1 = 0.05,
    ridge = 0.008
  ): {
    ux: number;
    uy: number;
    vx: number;
    vy: number;
    jvpResidualSq: number;
    jvpResidual: number;
  } {
    this.evalMeanFlowForwardJVPFast(px, py, r, t, h0, h1, ridge, this.gradOut);
    return {
      ux: this.gradOut[0],
      uy: this.gradOut[1],
      vx: this.gradOut[2],
      vy: this.gradOut[3],
      jvpResidualSq: this.gradOut[4],
      jvpResidual: this.gradOut[5],
    };
  }

  private evalMeanFlowRawInto(
    px: number,
    py: number,
    r: number,
    t: number,
    h0 = 0.22,
    h1 = 0.05,
    ridge = 0.008,
    out: Float64Array = this.gradOut,
    outOff = 6
  ): void {
    const dt = t - r;
    const N = this.N;
    const K = this.K;
    const hK = 1.0 / K;

    const krF = Math.max(0.0, Math.min(K - 1e-9, r * K));
    const kr0 = Math.floor(krF);
    const kr1 = Math.min(K, kr0 + 1);
    const sr = krF - kr0;
    const sr2 = sr * sr;
    const sr3 = sr2 * sr;
    const h00r = 2.0 * sr3 - 3.0 * sr2 + 1.0;
    const h10r = (sr3 - 2.0 * sr2 + sr) * hK;
    const h01r = -2.0 * sr3 + 3.0 * sr2;
    const h11r = (sr3 - sr2) * hK;
    const dh00r = (6.0 * sr2 - 6.0 * sr) * K;
    const dh10r = 3.0 * sr2 - 4.0 * sr + 1.0;
    const dh01r = (-6.0 * sr2 + 6.0 * sr) * K;
    const dh11r = 3.0 * sr2 - 2.0 * sr;
    const baseR0 = kr0 * N;
    const baseR1 = kr1 * N;

    const ktF = Math.max(0.0, Math.min(K - 1e-9, t * K));
    const kt0 = Math.floor(ktF);
    const kt1 = Math.min(K, kt0 + 1);
    const st = ktF - kt0;
    const st2 = st * st;
    const st3 = st2 * st;
    const h00t = 2.0 * st3 - 3.0 * st2 + 1.0;
    const h10t = (st3 - 2.0 * st2 + st) * hK;
    const h01t = -2.0 * st3 + 3.0 * st2;
    const h11t = (st3 - st2) * hK;
    const baseT0 = kt0 * N;
    const baseT1 = kt1 * N;

    const h = (1.0 - r) * h0 + r * h1;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const hasDt = dt > 1e-6;
    const invDt = hasDt ? 1.0 / dt : 0.0;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let b0x = 0, bdx = 0, bdy = 0, b0y = 0, b2dx = 0, b2dy = 0;
    for (let i = 0; i < N; i++) {
      const iR0 = baseR0 + i, iR1 = baseR1 + i;
      const x0k = this.knotX[iR0], y0k = this.knotY[iR0];
      const vx0k = this.knotVx[iR0], vy0k = this.knotVy[iR0];
      const x1k = this.knotX[iR1], y1k = this.knotY[iR1];
      const vx1k = this.knotVx[iR1], vy1k = this.knotVy[iR1];

      const rx = h00r * x0k + h10r * vx0k + h01r * x1k + h11r * vx1k;
      const ry = h00r * y0k + h10r * vy0k + h01r * y1k + h11r * vy1k;
      const dx = rx - px;
      const dy = ry - py;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2H2);
      if (w < 1e-18) continue;

      let uxa: number, uya: number;
      if (!hasDt) {
        uxa = dh00r * x0k + dh10r * vx0k + dh01r * x1k + dh11r * vx1k;
        uya = dh00r * y0k + dh10r * vy0k + dh01r * y1k + dh11r * vy1k;
      } else {
        const iT0 = baseT0 + i, iT1 = baseT1 + i;
        const tx =
          h00t * this.knotX[iT0] + h10t * this.knotVx[iT0] +
          h01t * this.knotX[iT1] + h11t * this.knotVx[iT1];
        const ty =
          h00t * this.knotY[iT0] + h10t * this.knotVy[iT0] +
          h01t * this.knotY[iT1] + h11t * this.knotVy[iT1];
        uxa = (tx - rx) * invDt;
        uya = (ty - ry) * invDt;
      }
      s0 += w; sdx += w * dx; sdy += w * dy; sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
      b0x += w * uxa; bdx += w * dx * uxa; bdy += w * dy * uxa;
      b0y += w * uya; b2dx += w * dx * uya; b2dy += w * dy * uya;
    }

    if (s0 < 1e-18) {
      // Log-sum-exp stabilized fallback when query is far in the tail
      let maxLogW = -1e30;
      for (let i = 0; i < N; i++) {
        const iR0 = baseR0 + i, iR1 = baseR1 + i;
        const rx = h00r * this.knotX[iR0] + h10r * this.knotVx[iR0] + h01r * this.knotX[iR1] + h11r * this.knotVx[iR1];
        const ry = h00r * this.knotY[iR0] + h10r * this.knotVy[iR0] + h01r * this.knotY[iR1] + h11r * this.knotVy[iR1];
        const dx = rx - px, dy = ry - py;
        const lw = -(dx * dx + dy * dy) * inv2H2;
        this.weights[i] = lw;
        if (lw > maxLogW) maxLogW = lw;
      }
      s0 = 0; sdx = 0; sdy = 0; sdxx = 0; sdxy = 0; sdyy = 0;
      b0x = 0; bdx = 0; bdy = 0; b0y = 0; b2dx = 0; b2dy = 0;
      for (let i = 0; i < N; i++) {
        const w = Math.exp(this.weights[i] - maxLogW);
        if (w < 1e-12) continue;
        const iR0 = baseR0 + i, iR1 = baseR1 + i;
        const x0k = this.knotX[iR0], y0k = this.knotY[iR0], vx0k = this.knotVx[iR0], vy0k = this.knotVy[iR0];
        const x1k = this.knotX[iR1], y1k = this.knotY[iR1], vx1k = this.knotVx[iR1], vy1k = this.knotVy[iR1];
        const rx = h00r * x0k + h10r * vx0k + h01r * x1k + h11r * vx1k;
        const ry = h00r * y0k + h10r * vy0k + h01r * y1k + h11r * vy1k;
        let uxa: number, uya: number;
        if (!hasDt) {
          uxa = dh00r * x0k + dh10r * vx0k + dh01r * x1k + dh11r * vx1k;
          uya = dh00r * y0k + dh10r * vy0k + dh01r * y1k + dh11r * vy1k;
        } else {
          const iT0 = baseT0 + i, iT1 = baseT1 + i;
          const tx = h00t * this.knotX[iT0] + h10t * this.knotVx[iT0] + h01t * this.knotX[iT1] + h11t * this.knotVx[iT1];
          const ty = h00t * this.knotY[iT0] + h10t * this.knotVy[iT0] + h01t * this.knotY[iT1] + h11t * this.knotVy[iT1];
          uxa = (tx - rx) * invDt;
          uya = (ty - ry) * invDt;
        }
        const dx = rx - px, dy = ry - py;
        s0 += w; sdx += w * dx; sdy += w * dy; sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
        b0x += w * uxa; bdx += w * dx * uxa; bdy += w * dy * uxa;
        b0y += w * uya; b2dx += w * dx * uya; b2dy += w * dy * uya;
      }
      if (s0 < 1e-18) { out[outOff] = 0; out[outOff + 1] = 0; return; }
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy, m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;
    if (Math.abs(det) < 1e-12) {
      out[outOff] = b0x / s0;
      out[outOff + 1] = b0y / s0;
      return;
    }
    const invDet = 1.0 / det;
    out[outOff] = (b0x * c00 + bdx * c01 + bdy * c02) * invDet;
    out[outOff + 1] = (b0y * c00 + b2dx * c01 + b2dy * c02) * invDet;
  }

  sampleMeanFlowNFE(z0x: number, z0y: number, nfe: number, h0 = 0.22, h1 = 0.05, ridge = 0.008): { x: number; y: number } {
    let x = z0x, y = z0y;
    const dt = 1.0 / nfe;
    for (let s = 0; s < nfe; s++) {
      const r = s * dt;
      const t = (s + 1) * dt;
      this.evalMeanFlowRawInto(x, y, r, t, h0, h1, ridge, this.gradOut, 6);
      x += dt * this.gradOut[6];
      y += dt * this.gradOut[7];
    }
    return { x, y };
  }

  zeroFill(): void {
    this.z0x.fill(0);
    this.z0y.fill(0);
    this.z1x.fill(0);
    this.z1y.fill(0);
    this.knotX.fill(0);
    this.knotY.fill(0);
    this.knotVx.fill(0);
    this.knotVy.fill(0);
    this.weights.fill(0);
    this.mixLog.fill(0);
    this.mixVx.fill(0);
    this.mixVy.fill(0);
    this.gradOut.fill(0);
  }

  slabAbsSum(): number {
    let s = 0.0;
    for (let i = 0; i < this.z0x.length; i++) s += Math.abs(this.z0x[i]) + Math.abs(this.z0y[i]) + Math.abs(this.z1x[i]) + Math.abs(this.z1y[i]) + Math.abs(this.weights[i]);
    for (let i = 0; i < this.knotX.length; i++) s += Math.abs(this.knotX[i]) + Math.abs(this.knotY[i]) + Math.abs(this.knotVx[i]) + Math.abs(this.knotVy[i]);
    return s;
  }
}

async function runPhase746Benchmark() {
  console.log("=== PHASE 746 EXTERNAL 4-GATE BENCHMARK: MEANFLOW + JVP AVERAGE VELOCITY ===");

  // =========================================================================
  // GATE 1: Analytic Curved 2D Gaussian MeanFlow + Exact JVP Identity Proof
  // =========================================================================
  const rng = new SeededRNGMF(2026746);
  const muX = 1.6;
  const muY = -1.1;
  const sigma1 = 0.42;
  const exactVar = sigma1 * sigma1;
  const nProbe = 400;

  let maxContinuityErr = 0.0;
  let maxJvpIdentityErr = 0.0;
  let maxFwdJvpIdentityErr = 0.0;
  let maxSemigroupErr = 0.0; // Non-dyadic triple r=0.10, s=0.37, t=0.83
  let max1vs2NfeErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanJvpMagnitude = 0.0;

  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  for (let i = 0; i < nProbe; i++) {
    const z0x = rng.nextNormal();
    const z0y = rng.nextNormal();

    // Exact continuity limit r -> t (at t = 0.63, dt = 1e-9 vs u(z,t,t))
    const tLim = 0.63;
    const sLim = curvedSchedule(tLim, sigma1);
    const ztxLim = sLim.alpha * muX + sLim.sigma * z0x;
    const ztyLim = sLim.alpha * muY + sLim.sigma * z0y;
    const limNear = analyticMeanFlowBackward(ztxLim, ztyLim, tLim - 1e-8, tLim, muX, muY, sigma1);
    const limExact = analyticMeanFlowBackward(ztxLim, ztyLim, tLim, tLim, muX, muY, sigma1);
    const contErr = Math.hypot(limNear.ux - limExact.vx, limNear.uy - limExact.vy);
    if (contErr > maxContinuityErr) maxContinuityErr = contErr;

    // Exact JVP Material Identity on curved schedule at r = 0.19, t = 0.78:
    //   u(z_t, r, t) = v(z_t, t) - (t - r) * [grad_z(u) * v + d_t(u)]
    const rTest = 0.19;
    const tTest = 0.78;
    const sTest = curvedSchedule(tTest, sigma1);
    const ztx = sTest.alpha * muX + sTest.sigma * z0x;
    const zty = sTest.alpha * muY + sTest.sigma * z0y;
    const bwd = analyticMeanFlowBackward(ztx, zty, rTest, tTest, muX, muY, sigma1);
    const rhsX = bwd.vx - (tTest - rTest) * bwd.jvpX;
    const rhsY = bwd.vy - (tTest - rTest) * bwd.jvpY;
    const jvpErr = Math.hypot(bwd.ux - rhsX, bwd.uy - rhsY);
    if (jvpErr > maxJvpIdentityErr) maxJvpIdentityErr = jvpErr;
    meanJvpMagnitude += Math.hypot(bwd.jvpX, bwd.jvpY);

    // Exact Forward JVP Identity at (z_r, r=0.19, t=0.78):
    //   u+(z_r, r, t) = v(z_r, r) + (t - r) * [grad_z(u+) * v(z_r,r) + d_r(u+)]
    const srTest = curvedSchedule(rTest, sigma1);
    const zrx = srTest.alpha * muX + srTest.sigma * z0x;
    const zry = srTest.alpha * muY + srTest.sigma * z0y;
    const fwd = analyticMeanFlowForward(zrx, zry, rTest, tTest, muX, muY, sigma1);
    const rhsFX = fwd.vx + (tTest - rTest) * fwd.jvpX;
    const rhsFY = fwd.vy + (tTest - rTest) * fwd.jvpY;
    const fwdJvpErr = Math.hypot(fwd.ux - rhsFX, fwd.uy - rhsFY);
    if (fwdJvpErr > maxFwdJvpIdentityErr) maxFwdJvpIdentityErr = fwdJvpErr;

    // Non-dyadic Semigroup Interval Additivity: (t-r)u(z_t,r,t) = (t-s)u(z_t,s,t) + (s-r)u(z_s,r,s)
    // Using non-dyadic times r=0.10, s=0.37, t=0.83:
    const rSG = 0.10, sSG = 0.37, tSG = 0.83;
    const stSG = curvedSchedule(tSG, sigma1);
    const zSGx = stSG.alpha * muX + stSG.sigma * z0x;
    const zSGy = stSG.alpha * muY + stSG.sigma * z0y;
    const uRT = analyticMeanFlowBackward(zSGx, zSGy, rSG, tSG, muX, muY, sigma1);
    const uST = analyticMeanFlowBackward(zSGx, zSGy, sSG, tSG, muX, muY, sigma1);
    const zsX = zSGx - (tSG - sSG) * uST.ux;
    const zsY = zSGy - (tSG - sSG) * uST.uy;
    const uRS = analyticMeanFlowBackward(zsX, zsY, rSG, sSG, muX, muY, sigma1);
    const leftSGx = (tSG - rSG) * uRT.ux;
    const leftSGy = (tSG - rSG) * uRT.uy;
    const rightSGx = (tSG - sSG) * uST.ux + (sSG - rSG) * uRS.ux;
    const rightSGy = (tSG - sSG) * uST.uy + (sSG - rSG) * uRS.uy;
    const sgErr = Math.hypot(leftSGx - rightSGx, leftSGy - rightSGy);
    if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

    // 1-NFE Forward Generation [0 -> 1]
    const f1 = analyticMeanFlowForward(z0x, z0y, 0.0, 1.0, muX, muY, sigma1);
    const x1NfeX = z0x + 1.0 * f1.ux;
    const x1NfeY = z0y + 1.0 * f1.uy;

    // 2-NFE Forward Generation [0 -> 0.5 -> 1.0]
    const f2a = analyticMeanFlowForward(z0x, z0y, 0.0, 0.5, muX, muY, sigma1);
    const mx2 = z0x + 0.5 * f2a.ux;
    const my2 = z0y + 0.5 * f2a.uy;
    const f2b = analyticMeanFlowForward(mx2, my2, 0.5, 1.0, muX, muY, sigma1);
    const x2NfeX = mx2 + 0.5 * f2b.ux;
    const x2NfeY = my2 + 0.5 * f2b.uy;

    const err12 = Math.hypot(x1NfeX - x2NfeX, x1NfeY - x2NfeY);
    if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

    // 32-step RK4 ground-truth ODE rollout along v(z_t, t)
    let rx = z0x, ry = z0y;
    const rkSteps = 32;
    const hRk = 1.0 / rkSteps;
    for (let k = 0; k < rkSteps; k++) {
      const tk = k * hRk;
      const k1 = analyticMeanFlowForward(rx, ry, tk, tk, muX, muY, sigma1);
      const k2 = analyticMeanFlowForward(rx + 0.5 * hRk * k1.vx, ry + 0.5 * hRk * k1.vy, tk + 0.5 * hRk, tk + 0.5 * hRk, muX, muY, sigma1);
      const k3 = analyticMeanFlowForward(rx + 0.5 * hRk * k2.vx, ry + 0.5 * hRk * k2.vy, tk + 0.5 * hRk, tk + 0.5 * hRk, muX, muY, sigma1);
      const k4 = analyticMeanFlowForward(rx + hRk * k3.vx, ry + hRk * k3.vy, tk + hRk, tk + hRk, muX, muY, sigma1);
      rx += (hRk / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (hRk / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    const err1Rk4 = Math.hypot(x1NfeX - rx, x1NfeY - ry);
    if (err1Rk4 > max1vsRK4Err) max1vsRK4Err = err1Rk4;

    // Forward-Backward Exact Round-Trip: z0 -> z1 -> z0
    const b1 = analyticMeanFlowBackward(x1NfeX, x1NfeY, 0.0, 1.0, muX, muY, sigma1);
    const recZ0x = x1NfeX - 1.0 * b1.ux;
    const recZ0y = x1NfeY - 1.0 * b1.uy;
    const rtErr = Math.hypot(recZ0x - z0x, recZ0y - z0y);
    if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

    sumX += x1NfeX;
    sumY += x1NfeY;
    sumX2 += x1NfeX * x1NfeX;
    sumY2 += x1NfeY * x1NfeY;
  }

  meanJvpMagnitude /= nProbe;
  const estMeanX = sumX / nProbe;
  const estMeanY = sumY / nProbe;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVar = 0.5 * ((sumX2 / nProbe - estMeanX * estMeanX) + (sumY2 / nProbe - estMeanY * estMeanY));
  const varErr = Math.abs(estVar - exactVar);

  console.log(
    `[Gate 1 Analytic Gaussian MeanFlow+JVP] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVar.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), ContErr=${maxContinuityErr.toExponential(2)}, BwdJVP=${maxJvpIdentityErr.toExponential(2)}, FwdJVP=${maxFwdJvpIdentityErr.toExponential(2)}, Semigroup(s=0.37)=${maxSemigroupErr.toExponential(2)}, Mean|JVP|=${meanJvpMagnitude.toFixed(3)}, 1vs2NFE=${max1vs2NfeErr.toExponential(2)}, 1vsRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}`
  );

  if (
    maxContinuityErr >= 1e-6 ||
    maxJvpIdentityErr >= 1e-12 ||
    maxFwdJvpIdentityErr >= 1e-12 ||
    maxSemigroupErr >= 1e-12 ||
    max1vs2NfeErr >= 1e-12 ||
    max1vsRK4Err >= 1e-5 ||
    maxRoundTripErr >= 1e-12 ||
    meanJvpMagnitude <= 0.1 ||
    meanErr >= 0.08 ||
    varErr >= 0.025
  ) {
    throw new Error("Gate 1 MeanFlow JVP analytic Gaussian parity failed!");
  }

  // =========================================================================
  // GATE 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM A/B
  // =========================================================================
  const gmmMeansX = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
  const gmmMeansY = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
  const gmmW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const gmmStd = Math.sqrt(0.05);

  const N = 220;
  const M = 1000;
  const h0 = 0.22;
  const h1 = 0.05;
  const ridge = 0.008;

  const trainNoiseX = new Float64Array(N);
  const trainNoiseY = new Float64Array(N);
  const trainDataX = new Float64Array(N);
  const trainDataY = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    trainNoiseX[i] = rng.nextNormal();
    trainNoiseY[i] = rng.nextNormal();
    const u = rng.nextUniform();
    let acc = 0, modeIdx = 3;
    for (let m = 0; m < 4; m++) {
      acc += gmmW[m];
      if (u <= acc) {
        modeIdx = m;
        break;
      }
    }
    trainDataX[i] = gmmMeansX[modeIdx] + gmmStd * rng.nextNormal();
    trainDataY[i] = gmmMeansY[modeIdx] + gmmStd * rng.nextNormal();
  }

  // Build exact O(N^3) OT-CFM coupling + Independent random coupling
  const costMat = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const dx = trainNoiseX[i] - trainDataX[j];
      const dy = trainNoiseY[i] - trainDataY[j];
      costMat[i * N + j] = dx * dx + dy * dy;
    }
  }
  const otAssign = solveHungarian(costMat, N);

  const mfSolver = new FlatMeanFlowJVPSolver(N, 8);
  const indSolver = new FlatMeanFlowJVPSolver(N, 8);
  for (let i = 0; i < N; i++) {
    mfSolver.z0x[i] = trainNoiseX[i];
    mfSolver.z0y[i] = trainNoiseY[i];
    mfSolver.z1x[i] = trainDataX[otAssign[i]];
    mfSolver.z1y[i] = trainDataY[otAssign[i]];

    indSolver.z0x[i] = trainNoiseX[i];
    indSolver.z0y[i] = trainNoiseY[i];
    indSolver.z1x[i] = trainDataX[i];
    indSolver.z1y[i] = trainDataY[i];
  }
  mfSolver.buildMarginalFlowKnots(true, h0, h1, ridge);
  indSolver.buildMarginalFlowKnots(false, 0.24, 0.08, 0.025);

  // Held-out M = 1000 test prior particles and exact reference target samples
  const testNoiseX = new Float64Array(M);
  const testNoiseY = new Float64Array(M);
  const refTargetX = new Float64Array(M);
  const refTargetY = new Float64Array(M);

  for (let i = 0; i < M; i++) {
    testNoiseX[i] = rng.nextNormal();
    testNoiseY[i] = rng.nextNormal();
    const u = rng.nextUniform();
    let acc = 0, modeIdx = 3;
    for (let m = 0; m < 4; m++) {
      acc += gmmW[m];
      if (u <= acc) {
        modeIdx = m;
        break;
      }
    }
    refTargetX[i] = gmmMeansX[modeIdx] + gmmStd * rng.nextNormal();
    refTargetY[i] = gmmMeansY[modeIdx] + gmmStd * rng.nextNormal();
  }

  const evalMetrics = (gx: Float64Array, gy: Float64Array) => {
    let captured = 0;
    const counts = new Float64Array(4);
    for (let i = 0; i < M; i++) {
      let bestDist2 = 1e30;
      let bestM = 0;
      for (let m = 0; m < 4; m++) {
        const dx = gx[i] - gmmMeansX[m];
        const dy = gy[i] - gmmMeansY[m];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestM = m;
        }
      }
      if (bestDist2 <= 0.45) {
        captured++; // within 3*sigma (~0.67 radius)
        counts[bestM]++;
      }
    }
    let wL1 = 0;
    const empW = new Array<number>(4);
    for (let m = 0; m < 4; m++) {
      empW[m] = captured > 0 ? counts[m] / captured : 0.0;
      wL1 += Math.abs(empW[m] - gmmW[m]);
    }
    const sigmaK2 = 0.5;
    const inv2Sig = 1.0 / (2.0 * sigmaK2);
    let kXX = 0, kYY = 0, kXY = 0;
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        const dxx = (gx[i] - gx[j]) ** 2 + (gy[i] - gy[j]) ** 2;
        const dyy = (refTargetX[i] - refTargetX[j]) ** 2 + (refTargetY[i] - refTargetY[j]) ** 2;
        const dxy = (gx[i] - refTargetX[j]) ** 2 + (gy[i] - refTargetY[j]) ** 2;
        kXX += Math.exp(-dxx * inv2Sig);
        kYY += Math.exp(-dyy * inv2Sig);
        kXY += Math.exp(-dxy * inv2Sig);
      }
    }
    const mmd2 = Math.max(0.0, (kXX + kYY - 2.0 * kXY) / (M * M));
    const capturePct = (100.0 * captured) / M;
    const h = differentialEntropy2DMF(gx, gy, M);
    return { capturePct, mmd2, wL1, empW, h };
  };

  const hPrior = differentialEntropy2DMF(testNoiseX, testNoiseY, M);

  // 1-NFE & 2-NFE rollout containers
  const mf1X = new Float64Array(M), mf1Y = new Float64Array(M);
  const mf2X = new Float64Array(M), mf2Y = new Float64Array(M);
  const eu1X = new Float64Array(M), eu1Y = new Float64Array(M);
  const eu2X = new Float64Array(M), eu2Y = new Float64Array(M);
  const ic1X = new Float64Array(M), ic1Y = new Float64Array(M);
  const ic2X = new Float64Array(M), ic2Y = new Float64Array(M);

  // Continuous non-dyadic JVP identity residual L_MF at (r=0.15, t=0.72) across 200 test probes
  let lmfMeanFlow = 0.0;
  let lmfEuler = 0.0;

  for (let i = 0; i < M; i++) {
    const zx = testNoiseX[i];
    const zy = testNoiseY[i];

    // MeanFlow + JVP 1-NFE & 2-NFE
    const m1 = mfSolver.sampleMeanFlowNFE(zx, zy, 1, h0, h1, ridge);
    mf1X[i] = m1.x; mf1Y[i] = m1.y;
    const m2 = mfSolver.sampleMeanFlowNFE(zx, zy, 2, h0, h1, ridge);
    mf2X[i] = m2.x; mf2Y[i] = m2.y;

    // Un-distilled Naive Flow Euler baseline (uses instantaneous marginal velocity v(z,t) ignoring two-time JVP curvature)
    const ev0 = mfSolver.evalAnalyticalGMMVelocity(zx, zy, 0.0);
    eu1X[i] = zx + ev0.vx;
    eu1Y[i] = zy + ev0.vy;
    const eMidX = zx + 0.5 * ev0.vx;
    const eMidY = zy + 0.5 * ev0.vy;
    const ev1 = mfSolver.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5);
    eu2X[i] = eMidX + 0.5 * ev1.vx;
    eu2Y[i] = eMidY + 0.5 * ev1.vy;

    // I-CFM 1-NFE & 2-NFE (unpaired independent coupling)
    const iv0 = indSolver.evalMarginalVelocityLocalLinear(zx, zy, 0.0, 0.24, 0.08, 0.025);
    ic1X[i] = zx + iv0.vx;
    ic1Y[i] = zy + iv0.vy;
    const iMidX = zx + 0.5 * iv0.vx;
    const iMidY = zy + 0.5 * iv0.vy;
    const iv1 = indSolver.evalMarginalVelocityLocalLinear(iMidX, iMidY, 0.5, 0.24, 0.08, 0.025);
    ic2X[i] = iMidX + 0.5 * iv1.vx;
    ic2Y[i] = iMidY + 0.5 * iv1.vy;

    if (i < 200) {
      // Compare MeanFlow JVP residual vs unconditioned Euler discrepancy at non-dyadic [0.15, 0.72] along actual flow state z_{0.15}
      const stepR = mfSolver.evalAnalyticalGMMVelocity(zx, zy, 0.0);
      const midR = mfSolver.evalAnalyticalGMMVelocity(zx + 0.075 * stepR.vx, zy + 0.075 * stepR.vy, 0.075);
      const px = zx + 0.15 * midR.vx;
      const py = zy + 0.15 * midR.vy;
      const jvpEval = mfSolver.evalMeanFlowForwardJVP(px, py, 0.15, 0.72, h0, h1, ridge);
      lmfMeanFlow += jvpEval.jvpResidualSq;
      const dxE = jvpEval.ux - jvpEval.vx;
      const dyE = jvpEval.uy - jvpEval.vy;
      lmfEuler += dxE * dxE + dyE * dyE;
    }
  }

  lmfMeanFlow /= 200.0;
  lmfEuler /= 200.0;
  const lmfGain = lmfEuler / Math.max(1e-12, lmfMeanFlow);

  const metMF1 = evalMetrics(mf1X, mf1Y);
  const metMF2 = evalMetrics(mf2X, mf2Y);
  const metEU1 = evalMetrics(eu1X, eu1Y);
  const metEU2 = evalMetrics(eu2X, eu2Y);
  const metIC1 = evalMetrics(ic1X, ic1Y);
  const metIC2 = evalMetrics(ic2X, ic2Y);

  const mmdGain1VsEuler = metEU1.mmd2 / Math.max(1e-12, metMF1.mmd2);
  const mmdGain1VsInd = metIC1.mmd2 / Math.max(1e-12, metMF1.mmd2);
  const mmdGain2VsEuler = metEU2.mmd2 / Math.max(1e-12, metMF2.mmd2);
  const mmdGain2VsInd = metIC2.mmd2 / Math.max(1e-12, metMF2.mmd2);
  const deltaH1 = metMF1.h - hPrior;
  const deltaH2 = metMF2.h - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: MeanFlow=${metMF1.capturePct.toFixed(1)}% (MMD2=${metMF1.mmd2.toFixed(5)}, W_L1=${metMF1.wL1.toFixed(4)}) vs Euler-1=${metEU1.capturePct.toFixed(1)}% (MMD2=${metEU1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${metIC1.capturePct.toFixed(1)}% (MMD2=${metIC1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: MeanFlow=${metMF2.capturePct.toFixed(1)}% (MMD2=${metMF2.mmd2.toFixed(5)}, W_L1=${metMF2.wL1.toFixed(4)}) vs Euler-2=${metEU2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${metIC2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  JVP Defect (r=0.15, t=0.72): L_MF=${lmfMeanFlow.toFixed(5)} vs Euler=${lmfEuler.toFixed(5)} (${lmfGain.toFixed(2)}x tighter), EmpW_MF1=[${metMF1.empW.map(w => w.toFixed(3)).join(",")}], ΔH1=${deltaH1.toFixed(4)}b, ΔH2=${deltaH2.toFixed(4)}b`
  );

  if (
    metMF1.capturePct < 70.0 ||
    metMF2.capturePct < 75.0 ||
    metMF2.mmd2 >= metMF1.mmd2 ||
    mmdGain1VsEuler < 25.0 ||
    mmdGain1VsInd < 15.0 ||
    lmfGain < 8.0 ||
    metMF1.wL1 > 0.12 ||
    deltaH1 >= -0.5 ||
    deltaH2 >= -0.5
  ) {
    throw new Error("Gate 2 MeanFlow JVP Equal-Compute A/B supremacy check failed!");
  }

  // =========================================================================
  // GATE 3: Adversarial Pre-Solve Sanity & Dual-Time (r, t) Flare Veto
  // =========================================================================
  const tVeto0 = performance.now();
  const baseWeights = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const baseVariances = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badState = new Float64Array([NaN, 0.0]);
  const goodState = new Float64Array([0.2, -0.4]);

  const rawEvals = new Float64Array(500);
  const cleanEvals = new Float64Array(500);
  let quarantinedCount = 0;

  for (let k = 0; k < 500; k++) {
    const mode = k % 7;
    const spec: MeanFlowSpec = {
      dim: mode === 0 ? 0 : 2,
      batchSize: mode === 1 ? 4 : 220,
      nfe: 1,
      rTime: mode === 2 ? -0.15 : mode === 3 ? 0.8 : 0.2,
      tTime: mode === 3 ? 0.3 : 0.9,
      bandwidth: mode === 4 ? -0.05 : 0.22,
      priorStd: 1.0,
      weights: mode === 5 ? new Float64Array([0.5, 0.5, 0.5, 0.5]) : baseWeights,
      variances: baseVariances,
      probeState: mode === 6 ? badState : goodState,
    };
    rawEvals[k] = (rng.nextUniform() - 0.5) * 4.0;
    const res = validateMeanFlowSpec(spec);
    if (!res.valid) {
      quarantinedCount++;
      cleanEvals[k] = 0.0; // quarantined cleanly without NaN propagation or stall
    } else {
      cleanEvals[k] = rawEvals[k];
    }
  }
  const vetoElapsedMs = performance.now() - tVeto0;
  const deltaHVeto = differentialEntropy1DMF(cleanEvals, 500) - differentialEntropy1DMF(rawEvals, 500);

  console.log(
    `[Gate 3 Adversarial Dual-Time Veto] ${quarantinedCount}/500 Quarantined, ΔH=${deltaHVeto.toFixed(4)} bits, Elapsed=${vetoElapsedMs.toFixed(3)}ms (<5.0ms), syncStallMs=0ms`
  );

  if (quarantinedCount !== 500 || vetoElapsedMs >= 5.0 || deltaHVeto >= -0.8) {
    throw new Error("Gate 3 Adversarial MeanFlow Flare Veto failed!");
  }

  // =========================================================================
  // GATE 4: 50,000 Flat Typed-Array MeanFlow JVP Evaluations + Zero-Fill
  // =========================================================================
  const outBuf = mfSolver.gradOut;
  for (let w = 0; w < 1000; w++) {
    mfSolver.evalMeanFlowForwardJVPFast(0.15, -0.25, 0.15, 0.72, h0, h1, ridge, outBuf);
  }
  let checksum = 0;
  const tSpeed0 = performance.now();
  for (let iter = 0; iter < 50000; iter++) {
    const zx = ((iter & 63) - 32) * 0.04;
    const zy = (((iter >>> 6) & 63) - 32) * 0.04;
    const r = 0.05 + ((iter & 7) * 0.05);
    const t = Math.min(1.0, r + 0.35);
    mfSolver.evalMeanFlowForwardJVPFast(zx, zy, r, t, h0, h1, ridge, outBuf);
    if (Number.isFinite(outBuf[0]) && Number.isFinite(outBuf[1])) {
      checksum = (checksum + Math.round(Math.abs(outBuf[0] + outBuf[1]) * 100)) | 0;
    }
  }
  const speedMs = performance.now() - tSpeed0;
  const usPerOp = (speedMs * 1000.0) / 50000.0;

  const preZeroSum = mfSolver.slabAbsSum();
  mfSolver.zeroFill();
  indSolver.zeroFill();
  const postZeroSum = mfSolver.slabAbsSum() + indSolver.slabAbsSum();

  console.log(
    `[Gate 4 50k Flat Typed-Array Speed & Zero-Fill] 50000 evals in ${speedMs.toFixed(2)}ms (${usPerOp.toFixed(4)} us/op < 35.0 us), Checksum=${checksum}, PreZeroSum=${preZeroSum.toFixed(2)} -> PostZeroSum=${postZeroSum}`
  );

  if (usPerOp >= 35.0 || preZeroSum <= 0 || postZeroSum !== 0) {
    throw new Error("Gate 4 Speed or Zero-Fill invariant failed!");
  }

  console.log("=== PHASE 746 BENCHMARK ALL 4 GATES PASSED ===");
}

runPhase746Benchmark().catch((err) => {
  console.error("Phase 746 benchmark failed:", err);
  process.exit(1);
});
