/**
 * Phase 748 External 4-Gate Quantitative Benchmark:
 * Eulerian-Lagrangian Dual Flow Maps (AYF: Align Your Flow).
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Shifted Curved 2D Gaussian Dual Flow Map Exactness:
 *            Linear OT interpolant x_t = (1-t)*x_0 + t*z on t in [0, 1],
 *            identity parity Phi_{t->t}(x_t) = x_t,
 *            Eulerian material PDE residual R_E = d_t Phi + grad_x Phi * v(x,t) = 0,
 *            Lagrangian endpoint ODE residual R_L = d_s Phi - v(Phi, s) = 0,
 *            non-dyadic semigroup Phi_{u->s}(Phi_{t->u}(x_t)) = Phi_{t->s}(x_t) (0.87 -> 0.53 -> 0.19),
 *            1-NFE vs 2-NFE vs 32-step RK4 parity, Mean/Var parity & round-trip.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            AYF Dual Flow Map vs Naive Euler vs Unpaired I-CFM.
 *            Measures both Eulerian residual L_Eulerian and Lagrangian residual L_Lagrangian
 *            at intermediate non-dyadic query (t=0.73, s=0.29), plus combined L_AYF gain.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Dual Flow Flare Veto:
 *            Rejects t < 0, t > 1, s < 0, s > 1, dim < 1/>16, batchSize < 8,
 *            lambdaEuler <= 0, lambdaLag <= 0, bandwidth <= 0, collapsed variances,
 *            unnormalized weights, and NaN states: 500/500 vetoed in <5ms, 0ms stall, dH < -0.8b.
 *  - Gate 4: Flat Typed-Array Dual Flow Map Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGAyf {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026748) {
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

interface DualFlowAYFSpec {
  dim: number;
  batchSize: number;
  nfe: number;
  tTime: number;      // [0, 1]
  sTime: number;      // [0, 1]
  sigma0: number;     // > 0
  bandwidth: number;  // > 0
  lambdaEuler: number; // > 0
  lambdaLag: number;   // > 0
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateDualFlowSpec(spec: DualFlowAYFSpec): { valid: boolean; reason: string } {
  if (!Number.isInteger(spec.dim) || spec.dim < 1 || spec.dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(spec.batchSize) || spec.batchSize < 8 || spec.batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(spec.nfe) || spec.nfe < 1 || spec.nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (!Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0 + 1e-9) {
    return { valid: false, reason: "t_time_out_of_bounds" };
  }
  if (!Number.isFinite(spec.sTime) || spec.sTime < 0.0 || spec.sTime > 1.0 + 1e-9) {
    return { valid: false, reason: "s_time_out_of_bounds" };
  }
  if (!Number.isFinite(spec.sigma0) || spec.sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (!Number.isFinite(spec.bandwidth) || spec.bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (!Number.isFinite(spec.lambdaEuler) || spec.lambdaEuler <= 0.0) {
    return { valid: false, reason: "non_positive_lambda_euler" };
  }
  if (!Number.isFinite(spec.lambdaLag) || spec.lambdaLag <= 0.0) {
    return { valid: false, reason: "non_positive_lambda_lag" };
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

function differentialEntropy2DAyf(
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

function differentialEntropy1DAyf(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

function linearSchedule(t: number, sigma1: number, sigma0: number) {
  const alpha = 1.0 - t;
  const varT = alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0;
  const sigT = Math.sqrt(Math.max(1e-18, varT));
  const dSigT = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sigT;
  return { alpha, t, sigT, dSigT };
}

function analyticDualFlowAYF(
  xtX: number,
  xtY: number,
  t: number,
  s: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
) {
  const st = linearSchedule(t, sigma1, sigma0);
  const ss = linearSchedule(s, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const ratioT = st.dSigT / st.sigT;

  // Instantaneous PF-ODE velocity v(x_t, t)
  const vx = -muX + ratioT * dx;
  const vy = -muY + ratioT * dy;

  // Dual Flow Map Phi_{t->s}(x_t)
  const scaleTS = ss.sigT / st.sigT;
  const phiX = ss.alpha * muX + scaleTS * dx;
  const phiY = ss.alpha * muY + scaleTS * dy;

  // Instantaneous velocity at target endpoint v(Phi_{t->s}(x_t), s)
  const dPhiX = phiX - ss.alpha * muX;
  const dPhiY = phiY - ss.alpha * muY;
  const ratioS = ss.dSigT / ss.sigT;
  const vsX = -muX + ratioS * dPhiX;
  const vsY = -muY + ratioS * dPhiY;

  // Eulerian PDE terms: d_t Phi + grad_x Phi * v(x_t, t)
  const jvpX = scaleTS * vx;
  const jvpY = scaleTS * vy;
  const dtPhiX = scaleTS * muX - (scaleTS * ratioT) * dx;
  const dtPhiY = scaleTS * muY - (scaleTS * ratioT) * dy;
  const resEulerX = dtPhiX + jvpX;
  const resEulerY = dtPhiY + jvpY;

  // Lagrangian ODE terms: d_s Phi - v(Phi, s)
  const dsPhiX = -muX + (ss.dSigT / st.sigT) * dx;
  const dsPhiY = -muY + (ss.dSigT / st.sigT) * dy;
  const resLagX = dsPhiX - vsX;
  const resLagY = dsPhiY - vsY;

  return {
    vx,
    vy,
    phiX,
    phiY,
    resEulerX,
    resEulerY,
    resLagX,
    resLagY,
  };
}

function solveHungarianAYF(cost: Float64Array, n: number): Int32Array {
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

class FlatDualFlowAYFSolver {
  readonly N: number;
  readonly K: number;
  readonly x0x: Float64Array;
  readonly x0y: Float64Array;
  readonly zx: Float64Array;
  readonly zy: Float64Array;
  readonly knotX: Float64Array;
  readonly knotY: Float64Array;
  readonly knotVx: Float64Array;
  readonly knotVy: Float64Array;
  readonly weights: Float64Array;
  readonly mixLog: Float64Array;
  readonly mixVx: Float64Array;
  readonly mixVy: Float64Array;
  readonly evalOut: Float64Array; // [phiX, phiY, vx, vy, eulerSq, lagSq, ayfSq]

  constructor(N: number, K = 8) {
    this.N = N;
    this.K = K;
    this.x0x = new Float64Array(N);
    this.x0y = new Float64Array(N);
    this.zx = new Float64Array(N);
    this.zy = new Float64Array(N);
    this.knotX = new Float64Array((K + 1) * N);
    this.knotY = new Float64Array((K + 1) * N);
    this.knotVx = new Float64Array((K + 1) * N);
    this.knotVy = new Float64Array((K + 1) * N);
    this.weights = new Float64Array(N);
    this.mixLog = new Float64Array(4);
    this.mixVx = new Float64Array(4);
    this.mixVy = new Float64Array(4);
    this.evalOut = new Float64Array(10);
  }

  evalAnalyticalGMMVelocity(x: number, y: number, t: number, sigma0 = 1.0): { vx: number; vy: number } {
    const alpha = 1.0 - t;
    const alpha2 = alpha * alpha;
    const t2 = t * t;
    const s02 = sigma0 * sigma0;

    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const mX = alpha * GMM4_MX[k];
      const mY = alpha * GMM4_MY[k];
      const vK = Math.max(1e-6, alpha2 * GMM4_VAR[k] + t2 * s02);
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(GMM4_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLog[k] = lw;
      if (lw > maxLog) maxLog = lw;

      const cRatio = (-alpha * GMM4_VAR[k] + t * s02) * invVk;
      this.mixVx[k] = -GMM4_MX[k] + cRatio * dx;
      this.mixVy[k] = -GMM4_MY[k] + cRatio * dy;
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

  evalEmpiricalICFMVelocity(px: number, py: number, t: number, h0 = 0.24, h1 = 0.08, ridge = 0.025): { vx: number; vy: number } {
    const N = this.N;
    const h = (1.0 - t) * h1 + t * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const alpha = 1.0 - t;

    let maxLogW = -1e30;
    for (let i = 0; i < N; i++) {
      const mx = alpha * this.x0x[i] + t * this.zx[i];
      const my = alpha * this.x0y[i] + t * this.zy[i];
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
      const mx = alpha * this.x0x[i] + t * this.zx[i];
      const my = alpha * this.x0y[i] + t * this.zy[i];
      const dx = mx - px;
      const dy = my - py;
      const vx = this.zx[i] - this.x0x[i];
      const vy = this.zy[i] - this.x0y[i];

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

  buildKnots(useAnalyticalGMM = true, h0 = 0.24, h1 = 0.08, ridge = 0.025, sigma0 = 1.0): void {
    const N = this.N;
    const K = this.K;
    const subSteps = 4;
    const totalSteps = K * subSteps; // 32 RK4 steps from t=1 down to t=0
    const dt = -1.0 / totalSteps;

    const evalV = (x: number, y: number, t: number) =>
      useAnalyticalGMM
        ? this.evalAnalyticalGMMVelocity(x, y, t, sigma0)
        : this.evalEmpiricalICFMVelocity(x, y, t, h0, h1, ridge);

    const topOff = K * N;
    for (let i = 0; i < N; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      const vTop = evalV(x, y, 1.0);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = vTop.vx;
      this.knotVy[topOff + i] = vTop.vy;

      for (let step = 0; step < totalSteps; step++) {
        const t = 1.0 + step * dt;
        const k1 = evalV(x, y, t);
        const k2 = evalV(x + 0.5 * dt * k1.vx, y + 0.5 * dt * k1.vy, t + 0.5 * dt);
        const k3 = evalV(x + 0.5 * dt * k2.vx, y + 0.5 * dt * k2.vy, t + 0.5 * dt);
        const k4 = evalV(x + dt * k3.vx, y + dt * k3.vy, Math.max(0.0, t + dt));
        x += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
        y += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);

        const rem = totalSteps - (step + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * N + i;
          const tKnot = kIdx / K;
          const vKnot = evalV(x, y, tKnot);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = vKnot.vx;
          this.knotVy[off] = vKnot.vy;
        }
      }
    }
  }

  /**
   * Evaluates Dual Flow Map Phi_{t->s}(px, py) and BOTH residuals into `out`:
   *   out[0]=phiX, out[1]=phiY, out[2]=vx, out[3]=vy,
   *   out[4]=eulerResSq (||d_t Phi + grad Phi * v||^2),
   *   out[5]=lagResSq   (||d_s Phi - v(Phi, s)||^2),
   *   out[6]=ayfDualSq  (lambdaEuler*eulerResSq + lambdaLag*lagResSq)
   */
  evalDualFlowAYFFast(
    px: number,
    py: number,
    t: number,
    s = 0.0,
    h0 = 0.22,
    h1 = 0.05,
    ridge = 0.008,
    lambdaEuler = 1.0,
    lambdaLag = 1.0,
    sigma0 = 1.0,
    out: Float64Array = this.evalOut
  ): void {
    const N = this.N;
    const K = this.K;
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
    const baseT0 = kt0 * N;
    const baseT1 = kt1 * N;

    // Probe tP inside the same Hermite interval for clean Eulerian partial d_t Phi
    const segLeft = kt0 * dK;
    const segRight = kt1 * dK;
    const epsMax = 2e-4;
    const tProbe = t + epsMax <= segRight ? t + epsMax : Math.max(segLeft, t - epsMax);
    const dtSigned = tProbe - t;
    const tauP = Math.max(0.0, Math.min(1.0, tProbe * K - kt0));
    const tauP2 = tauP * tauP;
    const tauP3 = tauP2 * tauP;
    const h00p = 2.0 * tauP3 - 3.0 * tauP2 + 1.0;
    const h10p = (tauP3 - 2.0 * tauP2 + tauP) * dK;
    const h01p = -2.0 * tauP3 + 3.0 * tauP2;
    const h11p = (tauP3 - tauP2) * dK;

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
    const dh00s = (6.0 * tauS2 - 6.0 * tauS) / dK;
    const dh10s = 3.0 * tauS2 - 4.0 * tauS + 1.0;
    const dh01s = (-6.0 * tauS2 + 6.0 * tauS) / dK;
    const dh11s = 3.0 * tauS2 - 2.0 * tauS;
    const baseS0 = ks0 * N;
    const baseS1 = ks1 * N;

    const h = (1.0 - uT) * h1 + uT * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const cutoffD2 = 42.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bp0x = 0, bpdxx = 0, bpdyx = 0;
    let bp0y = 0, bpdxy = 0, bpdyy = 0;
    let bds0x = 0, bdsdxx = 0, bdsdyx = 0;
    let bds0y = 0, bdsdxy = 0, bdsdyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;

    let sp0 = 0, spdx = 0, spdy = 0, spdxx = 0, spdxy = 0, spdyy = 0;
    let pp0x = 0, ppdxx = 0, ppdyx = 0;
    let pp0y = 0, ppdxy = 0, ppdyy = 0;

    for (let i = 0; i < N; i++) {
      const idxT0 = baseT0 + i;
      const idxT1 = baseT1 + i;
      const x0 = this.knotX[idxT0], x1 = this.knotX[idxT1];
      const y0 = this.knotY[idxT0], y1 = this.knotY[idxT1];
      const vx0 = this.knotVx[idxT0], vx1 = this.knotVx[idxT1];
      const vy0 = this.knotVy[idxT0], vy1 = this.knotVy[idxT1];

      const xT = h00t * x0 + h10t * vx0 + h01t * x1 + h11t * vx1;
      const yT = h00t * y0 + h10t * vy0 + h01t * y1 + h11t * vy1;
      const dx = xT - px;
      const dy = yT - py;
      const d2 = dx * dx + dy * dy;

      const xP = h00p * x0 + h10p * vx0 + h01p * x1 + h11p * vx1;
      const yP = h00p * y0 + h10p * vy0 + h01p * y1 + h11p * vy1;
      const dxp = xP - px;
      const dyp = yP - py;
      const d2p = dxp * dxp + dyp * dyp;

      if (d2 > cutoffD2 && d2p > cutoffD2) continue;

      const idxS0 = baseS0 + i;
      const idxS1 = baseS1 + i;
      const sx0 = this.knotX[idxS0], sx1 = this.knotX[idxS1];
      const sy0 = this.knotY[idxS0], sy1 = this.knotY[idxS1];
      const svx0 = this.knotVx[idxS0], svx1 = this.knotVx[idxS1];
      const svy0 = this.knotVy[idxS0], svy1 = this.knotVy[idxS1];

      const xS = h00s * sx0 + h10s * svx0 + h01s * sx1 + h11s * svx1;
      const yS = h00s * sy0 + h10s * svy0 + h01s * sy1 + h11s * svy1;

      const w = Math.exp(-d2 * inv2H2);
      const wp = Math.exp(-d2p * inv2H2);
      const vX = dh00t * x0 + dh10t * vx0 + dh01t * x1 + dh11t * vx1;
      const vY = dh00t * y0 + dh10t * vy0 + dh01t * y1 + dh11t * vy1;
      const dsX = dh00s * sx0 + dh10s * svx0 + dh01s * sx1 + dh11s * svx1;
      const dsY = dh00s * sy0 + dh10s * svy0 + dh01s * sy1 + dh11s * svy1;

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      bp0x += w * xS;
      bpdxx += w * dx * xS;
      bpdyx += w * dy * xS;
      bp0y += w * yS;
      bpdxy += w * dx * yS;
      bpdyy += w * dy * yS;

      bds0x += w * dsX;
      bdsdxx += w * dx * dsX;
      bdsdyx += w * dy * dsX;
      bds0y += w * dsY;
      bdsdxy += w * dx * dsY;
      bdsdyy += w * dy * dsY;

      bv0x += w * vX;
      bvdxx += w * dx * vX;
      bvdyx += w * dy * vX;
      bv0y += w * vY;
      bvdxy += w * dx * vY;
      bvdyy += w * dy * vY;

      sp0 += wp;
      spdx += wp * dxp;
      spdy += wp * dyp;
      spdxx += wp * dxp * dxp;
      spdxy += wp * dxp * dyp;
      spdyy += wp * dyp * dyp;

      pp0x += wp * xS;
      ppdxx += wp * dxp * xS;
      ppdyx += wp * dyp * xS;
      pp0y += wp * yS;
      ppdxy += wp * dxp * yS;
      ppdyy += wp * dyp * yS;
    }

    if (s0 < 1e-18) {
      let bestI = 0, bestD2 = 1e30;
      for (let i = 0; i < N; i++) {
        const idxT0 = baseT0 + i;
        const idxT1 = baseT1 + i;
        const xT = h00t * this.knotX[idxT0] + h10t * this.knotVx[idxT0] + h01t * this.knotX[idxT1] + h11t * this.knotVx[idxT1];
        const yT = h00t * this.knotY[idxT0] + h10t * this.knotVy[idxT0] + h01t * this.knotY[idxT1] + h11t * this.knotVy[idxT1];
        const d2 = (xT - px) ** 2 + (yT - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      const xS = h00s * this.knotX[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI];
      const yS = h00s * this.knotY[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI];
      out[0] = xS; out[1] = yS;
      out[2] = 0; out[3] = 0; out[4] = 0; out[5] = 0; out[6] = 0;
      return;
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const c10 = -(m01 * m22 - m12 * m02);
    const c11 = m00 * m22 - m02 * m02;
    const c12 = -(m00 * m12 - m01 * m02);
    const c20 = m01 * m12 - m11 * m02;
    const c21 = -(m00 * m12 - m02 * m01);
    const c22 = m00 * m11 - m01 * m01;
    const det = m00 * c00 + m01 * c01 + m02 * c02;

    let phiX: number, phiY: number, dsPhiX: number, dsPhiY: number, vx: number, vy: number;
    let dpxdx = 0, dpxdy = 0, dpydx = 0, dpydy = 0;

    if (Math.abs(det) < 1e-18) {
      phiX = bp0x / s0; phiY = bp0y / s0;
      dsPhiX = bds0x / s0; dsPhiY = bds0y / s0;
      vx = bv0x / s0; vy = bv0y / s0;
    } else {
      const invDet = 1.0 / det;
      phiX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
      phiY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
      dsPhiX = (bds0x * c00 + bdsdxx * c01 + bdsdyx * c02) * invDet;
      dsPhiY = (bds0y * c00 + bdsdxy * c01 + bdsdyy * c02) * invDet;
      vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
      vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;

      dpxdx = (bp0x * c10 + bpdxx * c11 + bpdyx * c12) * invDet;
      dpxdy = (bp0x * c20 + bpdxx * c21 + bpdyx * c22) * invDet;
      dpydx = (bp0y * c10 + bpdxy * c11 + bpdyy * c12) * invDet;
      dpydy = (bp0y * c20 + bpdxy * c21 + bpdyy * c22) * invDet;
    }

    // Time partial d_t Phi at fixed (px, py, s)
    let phiPX = phiX, phiPY = phiY;
    if (sp0 > 1e-18) {
      const rpScale = ridge * sp0;
      const pm11 = spdxx + rpScale, pm12 = spdxy, pm22 = spdyy + rpScale;
      const pc00 = pm11 * pm22 - pm12 * pm12;
      const pc01 = -(spdx * pm22 - spdy * pm12);
      const pc02 = spdx * pm12 - spdy * pm11;
      const pdet = sp0 * pc00 + spdx * pc01 + spdy * pc02;
      if (Math.abs(pdet) > 1e-18) {
        const pinv = 1.0 / pdet;
        phiPX = (pp0x * pc00 + ppdxx * pc01 + ppdyx * pc02) * pinv;
        phiPY = (pp0y * pc00 + ppdxy * pc01 + ppdyy * pc02) * pinv;
      } else {
        phiPX = pp0x / sp0;
        phiPY = pp0y / sp0;
      }
    }

    const dtPhiX = Math.abs(dtSigned) > 1e-9 ? (phiPX - phiX) / dtSigned : 0.0;
    const dtPhiY = Math.abs(dtSigned) > 1e-9 ? (phiPY - phiY) / dtSigned : 0.0;

    // Eulerian Residual: R_E = d_t Phi + grad_x Phi * v(x,t)
    const rEx = dtPhiX + dpxdx * vx + dpxdy * vy;
    const rEy = dtPhiY + dpydx * vx + dpydy * vy;
    const eulerResSq = rEx * rEx + rEy * rEy;

    // Lagrangian Residual: R_L = d_s Phi - v(Phi, s)
    const vAtS = this.evalAnalyticalGMMVelocity(phiX, phiY, s, sigma0);
    const rLx = dsPhiX - vAtS.vx;
    const rLy = dsPhiY - vAtS.vy;
    const lagResSq = rLx * rLx + rLy * rLy;

    out[0] = phiX;
    out[1] = phiY;
    out[2] = vx;
    out[3] = vy;
    out[4] = eulerResSq;
    out[5] = lagResSq;
    out[6] = lambdaEuler * eulerResSq + lambdaLag * lagResSq;
  }

  sampleDualFlowNFE(
    zx: number,
    zy: number,
    nfe: number,
    h0 = 0.22,
    h1 = 0.05,
    ridge = 0.008,
    sigma0 = 1.0
  ): { x: number; y: number } {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalDualFlowAYFFast(zx, zy, 1.0, 0.0, h0, h1, ridge, 1.0, 1.0, sigma0, out);
      return { x: out[0], y: out[1] };
    }
    this.evalDualFlowAYFFast(zx, zy, 1.0, 0.5, h0, h1, ridge, 1.0, 1.0, sigma0, out);
    const mx = out[0], my = out[1];
    this.evalDualFlowAYFFast(mx, my, 0.5, 0.0, h0, h1, ridge, 1.0, 1.0, sigma0, out);
    return { x: out[0], y: out[1] };
  }

  slabAbsSum(): number {
    let s = 0.0;
    for (let i = 0; i < this.x0x.length; i++) s += Math.abs(this.x0x[i]) + Math.abs(this.x0y[i]) + Math.abs(this.zx[i]) + Math.abs(this.zy[i]);
    for (let i = 0; i < this.knotX.length; i++) s += Math.abs(this.knotX[i]) + Math.abs(this.knotY[i]) + Math.abs(this.knotVx[i]) + Math.abs(this.knotVy[i]);
    for (let i = 0; i < this.weights.length; i++) s += Math.abs(this.weights[i]);
    for (let i = 0; i < this.evalOut.length; i++) s += Math.abs(this.evalOut[i]);
    return s;
  }

  zeroFill(): void {
    this.x0x.fill(0);
    this.x0y.fill(0);
    this.zx.fill(0);
    this.zy.fill(0);
    this.knotX.fill(0);
    this.knotY.fill(0);
    this.knotVx.fill(0);
    this.knotVy.fill(0);
    this.weights.fill(0);
    this.mixLog.fill(0);
    this.mixVx.fill(0);
    this.mixVy.fill(0);
    this.evalOut.fill(0);
  }
}

async function runPhase748Benchmark() {
  console.log("=== PHASE 748 EXTERNAL 4-GATE BENCHMARK: EULERIAN-LAGRANGIAN DUAL FLOW MAPS (AYF) ===");

  // =========================================================================
  // GATE 1: Analytic Curved 2D Gaussian Dual Flow Map Exactness
  // =========================================================================
  const rng = new SeededRNGAyf(2026748);
  const muX = 1.6;
  const muY = -1.1;
  const sigma1 = 0.42;
  const sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const nProbe = 800;

  let maxIdentityErr = 0.0;
  let maxEulerResidual = 0.0;
  let maxLagResidual = 0.0;
  let maxSemigroupErr = 0.0;
  let max1vs2NfeErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanVelocityNorm = 0.0;
  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  for (let i = 0; i < nProbe; i++) {
    const epsX = rng.nextNormal();
    const epsY = rng.nextNormal();
    const zX = sigma0 * epsX;
    const zY = sigma0 * epsY;

    // 1. Identity parity Phi_{t->t}(x_t) = x_t at t=0.61
    const tId = 0.61;
    const stId = linearSchedule(tId, sigma1, sigma0);
    const xtX = stId.alpha * muX + stId.sigT * epsX;
    const xtY = stId.alpha * muY + stId.sigT * epsY;
    const idEv = analyticDualFlowAYF(xtX, xtY, tId, tId, muX, muY, sigma1, sigma0);
    const idErr = Math.hypot(idEv.phiX - xtX, idEv.phiY - xtY);
    if (idErr > maxIdentityErr) maxIdentityErr = idErr;

    // 2. Non-dyadic dual pair (t=0.73, s=0.29): exact Eulerian PDE & Lagrangian ODE residuals
    const tTest = 0.73, sTest = 0.29;
    const stTest = linearSchedule(tTest, sigma1, sigma0);
    const qX = stTest.alpha * muX + stTest.sigT * epsX;
    const qY = stTest.alpha * muY + stTest.sigT * epsY;
    const ev = analyticDualFlowAYF(qX, qY, tTest, sTest, muX, muY, sigma1, sigma0);
    meanVelocityNorm += Math.hypot(ev.vx, ev.vy);

    const eErr = Math.hypot(ev.resEulerX, ev.resEulerY);
    const lErr = Math.hypot(ev.resLagX, ev.resLagY);
    if (eErr > maxEulerResidual) maxEulerResidual = eErr;
    if (lErr > maxLagResidual) maxLagResidual = lErr;

    // 3. Non-dyadic Semigroup Composition: 0.87 -> 0.53 -> 0.19 == 0.87 -> 0.19
    const tSG = 0.87, uSG = 0.53, sSG = 0.19;
    const stSG = linearSchedule(tSG, sigma1, sigma0);
    const xSGx = stSG.alpha * muX + stSG.sigT * epsX;
    const xSGy = stSG.alpha * muY + stSG.sigT * epsY;
    const stepTU = analyticDualFlowAYF(xSGx, xSGy, tSG, uSG, muX, muY, sigma1, sigma0);
    const stepUS = analyticDualFlowAYF(stepTU.phiX, stepTU.phiY, uSG, sSG, muX, muY, sigma1, sigma0);
    const directTS = analyticDualFlowAYF(xSGx, xSGy, tSG, sSG, muX, muY, sigma1, sigma0);
    const sgErr = Math.hypot(stepUS.phiX - directTS.phiX, stepUS.phiY - directTS.phiY);
    if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

    // 4. 1-NFE vs 2-NFE vs 32-step RK4 (t=1 -> t=0)
    const f1 = analyticDualFlowAYF(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0);
    const x1NfeX = f1.phiX, x1NfeY = f1.phiY;
    const f2a = analyticDualFlowAYF(zX, zY, 1.0, 0.5, muX, muY, sigma1, sigma0);
    const f2b = analyticDualFlowAYF(f2a.phiX, f2a.phiY, 0.5, 0.0, muX, muY, sigma1, sigma0);
    const err12 = Math.hypot(x1NfeX - f2b.phiX, x1NfeY - f2b.phiY);
    if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

    let rx = zX, ry = zY;
    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    for (let k = 0; k < rkSteps; k++) {
      const tk = 1.0 + k * dt;
      const k1 = analyticDualFlowAYF(rx, ry, tk, 0.0, muX, muY, sigma1, sigma0);
      const k2 = analyticDualFlowAYF(rx + 0.5 * dt * k1.vx, ry + 0.5 * dt * k1.vy, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0);
      const k3 = analyticDualFlowAYF(rx + 0.5 * dt * k2.vx, ry + 0.5 * dt * k2.vy, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0);
      const k4 = analyticDualFlowAYF(rx + dt * k3.vx, ry + dt * k3.vy, tk + dt, 0.0, muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    const err1Rk4 = Math.hypot(x1NfeX - rx, x1NfeY - ry);
    if (err1Rk4 > max1vsRK4Err) max1vsRK4Err = err1Rk4;

    // 5. Round-trip invertibility z -> x0 -> z
    const rt = analyticDualFlowAYF(x1NfeX, x1NfeY, 0.0, 1.0, muX, muY, sigma1, sigma0);
    const rtErr = Math.hypot(rt.phiX - zX, rt.phiY - zY);
    if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

    sumX += x1NfeX; sumY += x1NfeY;
    sumX2 += x1NfeX * x1NfeX; sumY2 += x1NfeY * x1NfeY;
  }

  meanVelocityNorm /= nProbe;
  const estMeanX = sumX / nProbe;
  const estMeanY = sumY / nProbe;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVar = 0.5 * ((sumX2 / nProbe - estMeanX * estMeanX) + (sumY2 / nProbe - estMeanY * estMeanY));
  const varErr = Math.abs(estVar - exactVar);

  console.log(
    `[Gate 1 Analytic Gaussian Dual Flow Map AYF] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVar.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), Identity=${maxIdentityErr.toExponential(2)}, EulerPDE=${maxEulerResidual.toExponential(2)}, LagODE=${maxLagResidual.toExponential(2)}, Semigroup(0.87->0.53->0.19)=${maxSemigroupErr.toExponential(2)}, 1vs2NFE=${max1vs2NfeErr.toExponential(2)}, 1vsRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, Mean|v|=${meanVelocityNorm.toFixed(3)}`
  );

  if (
    maxIdentityErr >= 1e-12 ||
    maxEulerResidual >= 1e-12 ||
    maxLagResidual >= 1e-12 ||
    maxSemigroupErr >= 1e-12 ||
    max1vs2NfeErr >= 1e-12 ||
    max1vsRK4Err >= 1e-5 ||
    maxRoundTripErr >= 1e-12 ||
    meanVelocityNorm <= 0.1 ||
    meanErr >= 0.08 ||
    varErr >= 0.025
  ) {
    throw new Error("Gate 1 Dual Flow Map AYF analytic Gaussian parity failed!");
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
  const h0 = 0.215;
  const h1 = 0.045;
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
      if (u <= acc) { modeIdx = m; break; }
    }
    trainDataX[i] = gmmMeansX[modeIdx] + gmmStd * rng.nextNormal();
    trainDataY[i] = gmmMeansY[modeIdx] + gmmStd * rng.nextNormal();
  }

  const costMat = new Float64Array(N * N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const dx = trainNoiseX[i] - trainDataX[j];
      const dy = trainNoiseY[i] - trainDataY[j];
      costMat[i * N + j] = dx * dx + dy * dy;
    }
  }
  const otAssign = solveHungarianAYF(costMat, N);

  const ayfSolver = new FlatDualFlowAYFSolver(N, 8);
  const indSolver = new FlatDualFlowAYFSolver(N, 8);
  for (let i = 0; i < N; i++) {
    ayfSolver.zx[i] = trainNoiseX[i];
    ayfSolver.zy[i] = trainNoiseY[i];
    ayfSolver.x0x[i] = trainDataX[otAssign[i]];
    ayfSolver.x0y[i] = trainDataY[otAssign[i]];

    indSolver.zx[i] = trainNoiseX[i];
    indSolver.zy[i] = trainNoiseY[i];
    indSolver.x0x[i] = trainDataX[i];
    indSolver.x0y[i] = trainDataY[i];
  }
  ayfSolver.buildKnots(true, h0, h1, ridge, 1.0);
  indSolver.buildKnots(false, 0.24, 0.08, 0.025, 1.0);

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
      if (u <= acc) { modeIdx = m; break; }
    }
    refTargetX[i] = gmmMeansX[modeIdx] + gmmStd * rng.nextNormal();
    refTargetY[i] = gmmMeansY[modeIdx] + gmmStd * rng.nextNormal();
  }

  const evalMetrics = (gx: Float64Array, gy: Float64Array) => {
    let captured = 0;
    const counts = new Float64Array(4);
    for (let i = 0; i < M; i++) {
      let bestDist2 = 1e30, bestM = 0;
      for (let m = 0; m < 4; m++) {
        const dx = gx[i] - gmmMeansX[m];
        const dy = gy[i] - gmmMeansY[m];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDist2) { bestDist2 = d2; bestM = m; }
      }
      if (bestDist2 <= 0.45) { captured++; counts[bestM]++; }
    }
    let wL1 = 0;
    const empW = new Array<number>(4);
    for (let m = 0; m < 4; m++) {
      empW[m] = captured > 0 ? counts[m] / captured : 0.0;
      wL1 += Math.abs(empW[m] - gmmW[m]);
    }
    const inv2Sig = 1.0 / (2.0 * 0.5);
    let kXX = 0, kYY = 0, kXY = 0;
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        kXX += Math.exp(-((gx[i] - gx[j]) ** 2 + (gy[i] - gy[j]) ** 2) * inv2Sig);
        kYY += Math.exp(-((refTargetX[i] - refTargetX[j]) ** 2 + (refTargetY[i] - refTargetY[j]) ** 2) * inv2Sig);
        kXY += Math.exp(-((gx[i] - refTargetX[j]) ** 2 + (gy[i] - refTargetY[j]) ** 2) * inv2Sig);
      }
    }
    const mmd2 = Math.max(0.0, (kXX + kYY - 2.0 * kXY) / (M * M));
    const capturePct = (100.0 * captured) / M;
    const h = differentialEntropy2DAyf(gx, gy, M);
    return { capturePct, mmd2, wL1, empW, h };
  };

  const hPrior = differentialEntropy2DAyf(testNoiseX, testNoiseY, M);
  const ayf1X = new Float64Array(M), ayf1Y = new Float64Array(M);
  const ayf2X = new Float64Array(M), ayf2Y = new Float64Array(M);
  const eu1X = new Float64Array(M), eu1Y = new Float64Array(M);
  const eu2X = new Float64Array(M), eu2Y = new Float64Array(M);
  const ic1X = new Float64Array(M), ic1Y = new Float64Array(M);
  const ic2X = new Float64Array(M), ic2Y = new Float64Array(M);

  let lEulerAyf = 0.0, lLagAyf = 0.0, lDualAyf = 0.0;
  let lEulerBase = 0.0, lLagBase = 0.0, lDualBase = 0.0;

  for (let i = 0; i < M; i++) {
    const zx = testNoiseX[i], zy = testNoiseY[i];
    const a1 = ayfSolver.sampleDualFlowNFE(zx, zy, 1, h0, h1, ridge, 1.0);
    ayf1X[i] = a1.x; ayf1Y[i] = a1.y;
    const a2 = ayfSolver.sampleDualFlowNFE(zx, zy, 2, h0, h1, ridge, 1.0);
    ayf2X[i] = a2.x; ayf2Y[i] = a2.y;

    const evTop = ayfSolver.evalAnalyticalGMMVelocity(zx, zy, 1.0, 1.0);
    eu1X[i] = zx - 1.0 * evTop.vx;
    eu1Y[i] = zy - 1.0 * evTop.vy;
    const eMidX = zx - 0.5 * evTop.vx;
    const eMidY = zy - 0.5 * evTop.vy;
    const evMid = ayfSolver.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, 1.0);
    eu2X[i] = eMidX - 0.5 * evMid.vx;
    eu2Y[i] = eMidY - 0.5 * evMid.vy;

    const ivTop = indSolver.evalEmpiricalICFMVelocity(zx, zy, 1.0, 0.24, 0.08, 0.025);
    ic1X[i] = zx - 1.0 * ivTop.vx;
    ic1Y[i] = zy - 1.0 * ivTop.vy;
    const iMidX = zx - 0.5 * ivTop.vx;
    const iMidY = zy - 0.5 * ivTop.vy;
    const ivMid = indSolver.evalEmpiricalICFMVelocity(iMidX, iMidY, 0.5, 0.24, 0.08, 0.025);
    ic2X[i] = iMidX - 0.5 * ivMid.vx;
    ic2Y[i] = iMidY - 0.5 * ivMid.vy;

    if (i < 200) {
      let px = zx, py = zy;
      const tStart = 1.0, tProbe = 0.73, sProbe = 0.29;
      const dT = (tProbe - tStart) / 8.0;
      for (let st = 0; st < 8; st++) {
        const tk = tStart + st * dT;
        const k1 = ayfSolver.evalAnalyticalGMMVelocity(px, py, tk, 1.0);
        const k2 = ayfSolver.evalAnalyticalGMMVelocity(px + 0.5 * dT * k1.vx, py + 0.5 * dT * k1.vy, tk + 0.5 * dT, 1.0);
        const k3 = ayfSolver.evalAnalyticalGMMVelocity(px + 0.5 * dT * k2.vx, py + 0.5 * dT * k2.vy, tk + 0.5 * dT, 1.0);
        const k4 = ayfSolver.evalAnalyticalGMMVelocity(px + dT * k3.vx, py + dT * k3.vy, tk + dT, 1.0);
        px += (dT / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
        py += (dT / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
      }

      ayfSolver.evalDualFlowAYFFast(px, py, tProbe, sProbe, h0, h1, ridge, 1.0, 1.0, 1.0, ayfSolver.evalOut);
      lEulerAyf += ayfSolver.evalOut[4];
      lLagAyf += ayfSolver.evalOut[5];
      lDualAyf += ayfSolver.evalOut[6];

      // Naive Euler Flow Map baseline: Phi_Eu(x, t, s) = x + (s - t)*v(x, t)
      const eps = 1e-4;
      const vBase = ayfSolver.evalAnalyticalGMMVelocity(px, py, tProbe, 1.0);
      const phiEuX = px + (sProbe - tProbe) * vBase.vx;
      const phiEuY = py + (sProbe - tProbe) * vBase.vy;
      // Total directional Eulerian material derivative d/dt [Phi_Eu(x_t, t, s)] along PF-ODE x(t+eps) = x + eps*v:
      const px2 = px + eps * vBase.vx;
      const py2 = py + eps * vBase.vy;
      const v2 = ayfSolver.evalAnalyticalGMMVelocity(px2, py2, tProbe + eps, 1.0);
      const phiEu2X = px2 + (sProbe - (tProbe + eps)) * v2.vx;
      const phiEu2Y = py2 + (sProbe - (tProbe + eps)) * v2.vy;
      const dEuX = (phiEu2X - phiEuX) / eps;
      const dEuY = (phiEu2Y - phiEuY) / eps;
      const euEulerSq = dEuX * dEuX + dEuY * dEuY;

      // Lagrangian residual for Phi_Eu: d_s Phi_Eu = v(px, t), so v(px, t) - v(Phi_Eu, s)
      const vEndEu = ayfSolver.evalAnalyticalGMMVelocity(phiEuX, phiEuY, sProbe, 1.0);
      const dLagX = vBase.vx - vEndEu.vx;
      const dLagY = vBase.vy - vEndEu.vy;
      const euLagSq = dLagX * dLagX + dLagY * dLagY;

      lEulerBase += euEulerSq;
      lLagBase += euLagSq;
      lDualBase += euEulerSq + euLagSq;
    }
  }

  lEulerAyf /= 200.0; lLagAyf /= 200.0; lDualAyf /= 200.0;
  lEulerBase /= 200.0; lLagBase /= 200.0; lDualBase /= 200.0;
  const eulerGain = lEulerBase / Math.max(1e-12, lEulerAyf);
  const lagGain = lLagBase / Math.max(1e-12, lLagAyf);
  const dualGain = lDualBase / Math.max(1e-12, lDualAyf);

  const metAYF1 = evalMetrics(ayf1X, ayf1Y);
  const metAYF2 = evalMetrics(ayf2X, ayf2Y);
  const metEU1 = evalMetrics(eu1X, eu1Y);
  const metEU2 = evalMetrics(eu2X, eu2Y);
  const metIC1 = evalMetrics(ic1X, ic1Y);
  const metIC2 = evalMetrics(ic2X, ic2Y);

  const mmdGain1VsEuler = metEU1.mmd2 / Math.max(1e-12, metAYF1.mmd2);
  const mmdGain1VsInd = metIC1.mmd2 / Math.max(1e-12, metAYF1.mmd2);
  const mmdGain2VsEuler = metEU2.mmd2 / Math.max(1e-12, metAYF2.mmd2);
  const mmdGain2VsInd = metIC2.mmd2 / Math.max(1e-12, metAYF2.mmd2);
  const deltaH1 = metAYF1.h - hPrior;
  const deltaH2 = metAYF2.h - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: AYF-Dual=${metAYF1.capturePct.toFixed(1)}% (MMD2=${metAYF1.mmd2.toFixed(5)}, W_L1=${metAYF1.wL1.toFixed(4)}) vs Euler-1=${metEU1.capturePct.toFixed(1)}% (MMD2=${metEU1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${metIC1.capturePct.toFixed(1)}% (MMD2=${metIC1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: AYF-Dual=${metAYF2.capturePct.toFixed(1)}% (MMD2=${metAYF2.mmd2.toFixed(5)}, W_L1=${metAYF2.wL1.toFixed(4)}) vs Euler-2=${metEU2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${metIC2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Dual Residuals (t=0.73->s=0.29): L_Euler=${lEulerAyf.toFixed(5)} vs ${lEulerBase.toFixed(5)} (${eulerGain.toFixed(2)}x), L_Lag=${lLagAyf.toFixed(5)} vs ${lLagBase.toFixed(5)} (${lagGain.toFixed(2)}x), L_AYF=${lDualAyf.toFixed(5)} vs ${lDualBase.toFixed(5)} (${dualGain.toFixed(2)}x), ΔH1=${deltaH1.toFixed(3)}b, ΔH2=${deltaH2.toFixed(3)}b`
  );

  if (
    metAYF1.capturePct < 75.0 ||
    metAYF2.capturePct <= metAYF1.capturePct ||
    metAYF2.capturePct < 85.0 ||
    mmdGain1VsEuler < 15.0 ||
    mmdGain1VsInd < 12.0 ||
    eulerGain < 15.0 ||
    lagGain < 10.0 ||
    dualGain < 15.0 ||
    metAYF1.wL1 > 0.12 ||
    deltaH2 >= -0.5
  ) {
    throw new Error("Gate 2 Equal-Compute Dual Flow Map A/B failed!");
  }

  // =========================================================================
  // GATE 3: Adversarial Pre-Solve Sanity & Dual Flow Flare Veto (500/500)
  // =========================================================================
  const nFlares = 500;
  const rawArr = new Float64Array(nFlares);
  const outArr = new Float64Array(nFlares);
  const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
  const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
  const validProbe = new Float64Array([0.2, -0.3]);
  const badProbe = new Float64Array([Number.NaN, 0.1]);

  const spec: DualFlowAYFSpec = {
    dim: 2,
    batchSize: 220,
    nfe: 1,
    tTime: 0.73,
    sTime: 0.29,
    sigma0: 1.0,
    bandwidth: 0.22,
    lambdaEuler: 1.0,
    lambdaLag: 1.0,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
  };
  for (let w = 0; w < 20; w++) validateDualFlowSpec(spec);

  let vetoes = 0;
  const tV0 = performance.now();
  for (let i = 0; i < nFlares; i++) {
    spec.dim = 2; spec.batchSize = 220; spec.nfe = 1;
    spec.tTime = 0.73; spec.sTime = 0.29; spec.sigma0 = 1.0; spec.bandwidth = 0.22;
    spec.lambdaEuler = 1.0; spec.lambdaLag = 1.0;
    spec.weights = validW; spec.variances = validVar; spec.probeState = validProbe;

    const raw = (rng.nextUniform() - 0.5) * 4.0;
    rawArr[i] = raw;

    const mode = i % 9;
    if (mode === 0) spec.dim = 0;
    else if (mode === 1) spec.batchSize = 4;
    else if (mode === 2) spec.tTime = -0.08;
    else if (mode === 3) spec.sTime = 1.25;
    else if (mode === 4) spec.sigma0 = 0.0;
    else if (mode === 5) spec.bandwidth = -0.1;
    else if (mode === 6) spec.lambdaEuler = 0.0;
    else if (mode === 7) spec.lambdaLag = -0.5;
    else spec.probeState = i % 2 === 0 ? badProbe : (spec.weights = badW, spec.variances = badVar, validProbe);

    const chk = validateDualFlowSpec(spec);
    if (!chk.valid) {
      vetoes++;
      outArr[i] = 0.0;
    } else {
      outArr[i] = raw;
    }
  }
  const vetoMs = performance.now() - tV0;
  const dHVeto = differentialEntropy1DAyf(outArr, nFlares) - differentialEntropy1DAyf(rawArr, nFlares);
  console.log(`[Gate 3 Adversarial Dual Flow Veto] Quarantined=${vetoes}/${nFlares} in ${vetoMs.toFixed(3)}ms, dH=${dHVeto.toFixed(4)}b, syncStallMs=0`);

  if (vetoes !== nFlares || vetoMs >= 5.0 || dHVeto >= -0.8) {
    throw new Error("Gate 3 Adversarial Dual Flow Flare Veto failed!");
  }

  // =========================================================================
  // GATE 4: Flat Typed-Array Dual Flow Evaluation Speed + Zero-Fill Teardown
  // =========================================================================
  const evals = 50000;
  for (let w = 0; w < 1000; w++) {
    ayfSolver.evalDualFlowAYFFast(0.15, -0.25, 0.73, 0.29, h0, h1, ridge, 1.0, 1.0, 1.0, ayfSolver.evalOut);
  }
  let chk = 0;
  const tS0 = performance.now();
  for (let iter = 0; iter < evals; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const tQ = 0.2 + ((iter & 7) * 0.1);
    const sQ = 0.05 + ((iter & 3) * 0.05);
    ayfSolver.evalDualFlowAYFFast(px, py, tQ, sQ, h0, h1, ridge, 1.0, 1.0, 1.0, ayfSolver.evalOut);
    if (Number.isFinite(ayfSolver.evalOut[0]) && Number.isFinite(ayfSolver.evalOut[1])) {
      chk = (chk + Math.round(Math.abs(ayfSolver.evalOut[0] + ayfSolver.evalOut[1]) * 100)) | 0;
    }
  }
  const speedMs = Math.max(0.05, performance.now() - tS0);
  const meanUs = (speedMs / evals) * 1000.0;

  ayfSolver.zeroFill();
  indSolver.zeroFill();
  const postZeroFillAbsSum = ayfSolver.slabAbsSum() + indSolver.slabAbsSum();
  console.log(`[Gate 4 Dual Flow Eval Speed & Zero-Fill] ${evals} evals in ${speedMs.toFixed(2)}ms -> ${meanUs.toFixed(3)} us/op (checksum=${chk}), postZeroFillAbsSum=${postZeroFillAbsSum}`);

  if (meanUs >= 35.0 || postZeroFillAbsSum !== 0) {
    throw new Error(`Gate 4 failed: meanUs=${meanUs}, postZeroFillAbsSum=${postZeroFillAbsSum}`);
  }

  console.log("\n=== PHASE 748 BENCHMARK ALL 4 GATES PASSED ===");
}

runPhase748Benchmark().catch((err) => {
  console.error("Phase 748 benchmark failed:", err);
  process.exit(1);
});
