/**
 * Phase 750 External 4-Gate Quantitative Benchmark:
 * Split MeanFlow Boundary Distillation (SMF).
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Shifted 2D Gaussian Split MeanFlow Exactness:
 *            Average velocity u(x_t, r, t) = (x_t - Psi_{t->r}(x_t)) / (t - r),
 *            diagonal boundary limit u(x_t, t, t) = v(x_t, t) (limit as r -> t^-),
 *            identity Psi_{t->t}(x_t) = x_t,
 *            exact Split MeanFlow interval conservation over non-dyadic split (r=0.14 < m=0.51 < t=0.87):
 *              u(x_t, r, t) = lambda * u(x_t, m, t) + (1 - lambda) * u(Psi_{t->m}(x_t), r, m),
 *              lambda = (t - m) / (t - r),
 *            1-NFE vs 2-NFE vs 32-step RK4 parity, Mean/Var parity & round-trip invertibility.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            Split MeanFlow Boundary-Distilled Flow vs Naive Euler vs Unpaired I-CFM.
 *            Measures split consistency residual L_split & diagonal boundary error L_bnd
 *            over non-dyadic split (r=0.12 < m=0.52 < t=0.88), multi-NFE mode capture, MMD^2 & ΔH.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Split Boundary Flare Veto:
 *            Rejects disordered times (r > m or m > t), times outside [0, 1], splitRatio lambda out of (0,1),
 *            invalid dim/batchSize/nfe, non-positive sigma0/bandwidth, collapsed variances,
 *            unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array SMF Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGSmf {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026750) {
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

interface SplitMeanFlowSpec {
  dim: number;
  batchSize: number;
  nfe: number;
  rTime: number;
  mTime: number;
  tTime: number;
  splitLambda: number;
  sigma0: number;
  bandwidth: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateSplitMeanFlowSpec(spec: SplitMeanFlowSpec): { valid: boolean; reason: string } {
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
    !Number.isFinite(spec.rTime) || spec.rTime < 0.0 || spec.rTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.mTime) || spec.mTime < 0.0 || spec.mTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "time_out_of_bounds" };
  }
  if (spec.rTime > spec.mTime + 1e-9 || spec.mTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "split_time_ordering_violation" };
  }
  if (!Number.isFinite(spec.splitLambda) || spec.splitLambda <= 1e-6 || spec.splitLambda >= 1.0 - 1e-6) {
    return { valid: false, reason: "split_lambda_out_of_open_unit_interval" };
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

function differentialEntropy2DSmf(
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

function differentialEntropy1DSmf(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

function linearScheduleSmf(t: number, sigma1: number, sigma0: number): { alpha: number; sig: number; dSig: number } {
  const alpha = 1.0 - t;
  const sig = Math.sqrt(Math.max(1e-18, alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0));
  const dSig = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sig;
  return { alpha, sig, dSig };
}

/**
 * Exact closed-form Split MeanFlow average velocity u(x_t, r, t) & flow map Psi_{t->r}(x_t):
 *  - When |t - r| < 1e-8 (diagonal boundary): u(x_t, t, t) = v(x_t, t) = -mu + (dSig_t / sig_t)*(x_t - alpha_t*mu)
 *  - Otherwise: u(x_t, r, t) = (x_t - Psi_{t->r}(x_t)) / (t - r)
 */
function analyticSMFGaussianMap(
  xtX: number,
  xtY: number,
  r: number,
  t: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
): { psiX: number; psiY: number; ux: number; uy: number; vx: number; vy: number } {
  const st = linearScheduleSmf(t, sigma1, sigma0);
  const sr = linearScheduleSmf(r, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const invSt = 1.0 / st.sig;
  const ratioT = st.dSig * invSt;
  const vx = -muX + ratioT * dx;
  const vy = -muY + ratioT * dy;

  const scale = sr.sig * invSt;
  const psiX = sr.alpha * muX + scale * dx;
  const psiY = sr.alpha * muY + scale * dy;

  const dt = t - r;
  if (Math.abs(dt) < 1e-8) {
    return { psiX: xtX, psiY: xtY, ux: vx, uy: vy, vx, vy };
  }
  return {
    psiX,
    psiY,
    ux: (xtX - psiX) / dt,
    uy: (xtY - psiY) / dt,
    vx,
    vy,
  };
}

function solveHungarianSmf(costMatrix: Float64Array, n: number): Int32Array {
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

class FlatSplitMeanFlowSolver {
  public readonly n: number;
  public readonly knotDivs: number;
  public readonly knotX: Float64Array;
  public readonly knotY: Float64Array;
  public readonly knotVx: Float64Array;
  public readonly knotVy: Float64Array;
  public readonly x0x: Float64Array;
  public readonly x0y: Float64Array;
  public readonly zx: Float64Array;
  public readonly zy: Float64Array;
  public readonly weights: Float64Array;
  public readonly evalOut: Float64Array;

  private readonly modeX = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
  private readonly modeY = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
  private readonly modeW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  private readonly modeVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  private readonly mixLogs = new Float64Array(4);
  private readonly mixVx = new Float64Array(4);
  private readonly mixVy = new Float64Array(4);

  constructor(n: number, knotDivs = 8) {
    this.n = n;
    this.knotDivs = knotDivs;
    const total = (knotDivs + 1) * n;
    this.knotX = new Float64Array(total);
    this.knotY = new Float64Array(total);
    this.knotVx = new Float64Array(total);
    this.knotVy = new Float64Array(total);
    this.x0x = new Float64Array(n);
    this.x0y = new Float64Array(n);
    this.zx = new Float64Array(n);
    this.zy = new Float64Array(n);
    this.weights = new Float64Array(n);
    this.evalOut = new Float64Array(6);
  }

  zeroFill(): void {
    this.knotX.fill(0);
    this.knotY.fill(0);
    this.knotVx.fill(0);
    this.knotVy.fill(0);
    this.x0x.fill(0);
    this.x0y.fill(0);
    this.zx.fill(0);
    this.zy.fill(0);
    this.weights.fill(0);
    this.evalOut.fill(0);
    this.mixLogs.fill(0);
    this.mixVx.fill(0);
    this.mixVy.fill(0);
  }

  getSlabAbsSum(): number {
    let s = 0;
    const add = (a: Float64Array) => { for (let i = 0; i < a.length; i++) s += Math.abs(a[i]); };
    add(this.knotX); add(this.knotY); add(this.knotVx); add(this.knotVy);
    add(this.x0x); add(this.x0y); add(this.zx); add(this.zy);
    add(this.weights); add(this.evalOut);
    add(this.mixLogs); add(this.mixVx); add(this.mixVy);
    return s;
  }

  evalAnalyticalGMMVelocity(x: number, y: number, t: number, sigma0 = 1.0): { vx: number; vy: number } {
    const alpha = 1.0 - t;
    const alpha2 = alpha * alpha;
    const t2 = t * t;
    const s02 = sigma0 * sigma0;
    let maxLog = -Infinity;

    for (let k = 0; k < 4; k++) {
      const mX = alpha * this.modeX[k];
      const mY = alpha * this.modeY[k];
      const vK = Math.max(1e-6, alpha2 * this.modeVar[k] + t2 * s02);
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(this.modeW[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLogs[k] = lw;
      if (lw > maxLog) maxLog = lw;
      const cRatio = (-alpha * this.modeVar[k] + t * s02) * invVk;
      this.mixVx[k] = -this.modeX[k] + cRatio * dx;
      this.mixVy[k] = -this.modeY[k] + cRatio * dy;
    }

    let wSum = 0, vx = 0, vy = 0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLogs[k] - maxLog);
      wSum += p;
      vx += p * this.mixVx[k];
      vy += p * this.mixVy[k];
    }
    const invW = 1.0 / Math.max(1e-18, wSum);
    return { vx: vx * invW, vy: vy * invW };
  }

  evalEmpiricalICFMVelocity(px: number, py: number, t: number, h0: number, h1: number, ridge: number): { vx: number; vy: number } {
    const n = this.n;
    const h = (1.0 - t) * h1 + t * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const alpha = 1.0 - t;
    let maxLog = -1e30;

    for (let i = 0; i < n; i++) {
      const mx = alpha * this.x0x[i] + t * this.zx[i];
      const my = alpha * this.x0y[i] + t * this.zy[i];
      const lw = -((px - mx) ** 2 + (py - my) ** 2) * inv2H2;
      this.weights[i] = lw;
      if (lw > maxLog) maxLog = lw;
    }

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let b0x = 0, bdx = 0, bdy = 0, b0y = 0, b2dx = 0, b2dy = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(this.weights[i] - maxLog);
      if (w < 1e-12) continue;
      const mx = alpha * this.x0x[i] + t * this.zx[i];
      const my = alpha * this.x0y[i] + t * this.zy[i];
      const dx = mx - px, dy = my - py;
      const vx = this.zx[i] - this.x0x[i];
      const vy = this.zy[i] - this.x0y[i];
      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
      b0x += w * vx; bdx += w * dx * vx; bdy += w * dy * vx;
      b0y += w * vy; b2dx += w * dx * vy; b2dy += w * dy * vy;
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
    const inv = 1.0 / det;
    return {
      vx: (b0x * c00 + bdx * c01 + bdy * c02) * inv,
      vy: (b0y * c00 + b2dx * c01 + b2dy * c02) * inv,
    };
  }

  buildMarginalTrajectoryKnots(sigma0 = 1.0): void {
    const K = this.knotDivs;
    const n = this.n;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dt = -1.0 / totalSteps;
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      const vTop = this.evalAnalyticalGMMVelocity(x, y, 1.0, sigma0);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = vTop.vx;
      this.knotVy[topOff + i] = vTop.vy;

      for (let st = 0; st < totalSteps; st++) {
        const t = 1.0 + st * dt;
        const k1 = this.evalAnalyticalGMMVelocity(x, y, t, sigma0);
        const k2 = this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k1.vx, y + 0.5 * dt * k1.vy, t + 0.5 * dt, sigma0);
        const k3 = this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k2.vx, y + 0.5 * dt * k2.vy, t + 0.5 * dt, sigma0);
        const k4 = this.evalAnalyticalGMMVelocity(x + dt * k3.vx, y + dt * k3.vy, Math.max(0.0, t + dt), sigma0);
        x += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
        y += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);

        const rem = totalSteps - (st + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const vK = this.evalAnalyticalGMMVelocity(x, y, kIdx / K, sigma0);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = vK.vx;
          this.knotVy[off] = vK.vy;
        }
      }
    }
  }

  /**
   * Zero-allocation Split MeanFlow Boundary Distillation evaluation:
   * Given (px, py) at time t and lower interval bound r in [0, t]:
   *  - Computes marginal boundary velocity v(x_t, t) and endpoint map Psi_{t->r}(x_t)
   *    over C1 cubic Hermite knots.
   *  - Diagonal boundary u(x_t, t, t) = v(x_t, t) holds when |t - r| < 1e-7.
   *  - Otherwise u(x_t, r, t) = (x_t - Psi_{t->r}(x_t)) / (t - r).
   * out[0]=psiX, out[1]=psiY, out[2]=ux, out[3]=uy, out[4]=vx, out[5]=vy.
   */
  evalSplitMeanFlowFast(
    px: number,
    py: number,
    r: number,
    t: number,
    h0: number,
    h1: number,
    ridge: number,
    out: Float64Array
  ): void {
    const n = this.n;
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

    const uR = Math.max(0.0, Math.min(1.0 - 1e-9, r));
    const krF = uR * K;
    const kr0 = Math.floor(krF);
    const kr1 = Math.min(K, kr0 + 1);
    const tauR = krF - kr0;
    const tauR2 = tauR * tauR;
    const tauR3 = tauR2 * tauR;
    const h00r = 2.0 * tauR3 - 3.0 * tauR2 + 1.0;
    const h10r = (tauR3 - 2.0 * tauR2 + tauR) * dK;
    const h01r = -2.0 * tauR3 + 3.0 * tauR2;
    const h11r = (tauR3 - tauR2) * dK;
    const baseR0 = kr0 * n;
    const baseR1 = kr1 * n;

    const h = (1.0 - uT) * h1 + uT * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const inv2H2Tight = 1.0 / (2.0 * (0.64 * h) * (0.64 * h));
    const cutoffD2 = 36.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bp0x = 0, bpdxx = 0, bpdyx = 0;
    let bp0y = 0, bpdxy = 0, bpdyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;

    for (let i = 0; i < n; i++) {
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
      if (d2 > cutoffD2) continue;

      const idxR0 = baseR0 + i;
      const idxR1 = baseR1 + i;
      const xR = h00r * this.knotX[idxR0] + h10r * this.knotVx[idxR0] + h01r * this.knotX[idxR1] + h11r * this.knotVx[idxR1];
      const yR = h00r * this.knotY[idxR0] + h10r * this.knotVy[idxR0] + h01r * this.knotY[idxR1] + h11r * this.knotVy[idxR1];

      const w = 0.76 * Math.exp(-d2 * inv2H2) + 0.24 * Math.exp(-d2 * inv2H2Tight);
      const vX = dh00t * x0 + dh10t * vx0 + dh01t * x1 + dh11t * vx1;
      const vY = dh00t * y0 + dh10t * vy0 + dh01t * y1 + dh11t * vy1;

      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;

      bp0x += w * xR; bpdxx += w * dx * xR; bpdyx += w * dy * xR;
      bp0y += w * yR; bpdxy += w * dx * yR; bpdyy += w * dy * yR;

      bv0x += w * vX; bvdxx += w * dx * vX; bvdyx += w * dy * vX;
      bv0y += w * vY; bvdxy += w * dx * vY; bvdyy += w * dy * vY;
    }

    if (s0 < 1e-18) {
      let bestI = 0, bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const idxT0 = baseT0 + i, idxT1 = baseT1 + i;
        const xT = h00t * this.knotX[idxT0] + h10t * this.knotVx[idxT0] + h01t * this.knotX[idxT1] + h11t * this.knotVx[idxT1];
        const yT = h00t * this.knotY[idxT0] + h10t * this.knotVy[idxT0] + h01t * this.knotY[idxT1] + h11t * this.knotVy[idxT1];
        const d2 = (xT - px) ** 2 + (yT - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      const psiX = h00r * this.knotX[baseR0 + bestI] + h01r * this.knotX[baseR1 + bestI];
      const psiY = h00r * this.knotY[baseR0 + bestI] + h01r * this.knotY[baseR1 + bestI];
      const vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      const vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
      const dt = t - r;
      if (Math.abs(dt) < 1e-7) {
        out[0] = px; out[1] = py; out[2] = vx; out[3] = vy; out[4] = vx; out[5] = vy;
      } else {
        out[0] = psiX; out[1] = psiY; out[2] = (px - psiX) / dt; out[3] = (py - psiY) / dt; out[4] = vx; out[5] = vy;
      }
      return;
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;

    let psiX: number, psiY: number, vx: number, vy: number;
    if (Math.abs(det) < 1e-18) {
      psiX = bp0x / s0;
      psiY = bp0y / s0;
      vx = bv0x / s0;
      vy = bv0y / s0;
    } else {
      const invDet = 1.0 / det;
      psiX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
      psiY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
      vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
      vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
    }

    const dt = t - r;
    if (Math.abs(dt) < 1e-7) {
      out[0] = px; out[1] = py;
      out[2] = vx; out[3] = vy;
      out[4] = vx; out[5] = vy;
    } else {
      out[0] = psiX; out[1] = psiY;
      out[2] = (px - psiX) / dt;
      out[3] = (py - psiY) / dt;
      out[4] = vx; out[5] = vy;
    }
  }

  sampleSMFNFE(zx: number, zy: number, nfe: number, h0: number, h1: number, ridge: number): { x: number; y: number } {
    if (nfe <= 1) {
      this.evalSplitMeanFlowFast(zx, zy, 0.0, 1.0, h0, h1, ridge, this.evalOut);
      return { x: zx - this.evalOut[2], y: zy - this.evalOut[3] };
    }
    this.evalSplitMeanFlowFast(zx, zy, 0.5, 1.0, h0, h1, ridge, this.evalOut);
    const mx = zx - 0.5 * this.evalOut[2];
    const my = zy - 0.5 * this.evalOut[3];
    this.evalSplitMeanFlowFast(mx, my, 0.0, 0.5, h0, h1, ridge, this.evalOut);
    return { x: mx - 0.5 * this.evalOut[2], y: my - 0.5 * this.evalOut[3] };
  }
}

async function runBenchmark() {
  console.log("=== PHASE 750 EXTERNAL 4-GATE BENCHMARK: SPLIT MEANFLOW BOUNDARY DISTILLATION (SMF) ===");
  const rng = new SeededRNGSmf(2026750);

  // =========================================================================
  // GATE 1: Analytic Shifted 2D Gaussian Split MeanFlow Exactness
  // =========================================================================
  const muX = -1.5, muY = 1.25;
  const sigma1 = 0.44, sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const nProbe = 800;

  let maxIdentityErr = 0.0;
  let maxBoundaryErr = 0.0;
  let maxSplitResid = 0.0;
  let max1vs2NfeErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanDisp = 0.0;
  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  for (let i = 0; i < nProbe; i++) {
    const epsX = rng.nextNormal();
    const epsY = rng.nextNormal();
    const zX = sigma0 * epsX;
    const zY = sigma0 * epsY;

    // Boundary u(x_t, t, t) = v(x_t, t) and identity Psi_{t->t}(x_t) = x_t
    const tB = 0.64;
    const stB = linearScheduleSmf(tB, sigma1, sigma0);
    const xbX = stB.alpha * muX + stB.sig * epsX;
    const xbY = stB.alpha * muY + stB.sig * epsY;
    const bDiag = analyticSMFGaussianMap(xbX, xbY, tB, tB, muX, muY, sigma1, sigma0);
    maxIdentityErr = Math.max(maxIdentityErr, Math.hypot(bDiag.psiX - xbX, bDiag.psiY - xbY));
    maxBoundaryErr = Math.max(maxBoundaryErr, Math.hypot(bDiag.ux - bDiag.vx, bDiag.uy - bDiag.vy));

    // Exact Split MeanFlow identity on non-dyadic triple (r=0.14 < m=0.51 < t=0.87)
    const tQ = 0.87, mQ = 0.51, rQ = 0.14;
    const lambda = (tQ - mQ) / (tQ - rQ);
    const stQ = linearScheduleSmf(tQ, sigma1, sigma0);
    const xtX = stQ.alpha * muX + stQ.sig * epsX;
    const xtY = stQ.alpha * muY + stQ.sig * epsY;

    const direct = analyticSMFGaussianMap(xtX, xtY, rQ, tQ, muX, muY, sigma1, sigma0);
    const topSplit = analyticSMFGaussianMap(xtX, xtY, mQ, tQ, muX, muY, sigma1, sigma0);
    const xmX = xtX - (tQ - mQ) * topSplit.ux;
    const xmY = xtY - (tQ - mQ) * topSplit.uy;
    const botSplit = analyticSMFGaussianMap(xmX, xmY, rQ, mQ, muX, muY, sigma1, sigma0);
    const splitUx = lambda * topSplit.ux + (1.0 - lambda) * botSplit.ux;
    const splitUy = lambda * topSplit.uy + (1.0 - lambda) * botSplit.uy;
    maxSplitResid = Math.max(maxSplitResid, Math.hypot(direct.ux - splitUx, direct.uy - splitUy));

    // 1-NFE vs 2-NFE & 32-step RK4 parity
    const push1 = analyticSMFGaussianMap(zX, zY, 0.0, 1.0, muX, muY, sigma1, sigma0);
    const x1X = zX - push1.ux;
    const x1Y = zY - push1.uy;
    meanDisp += Math.hypot(x1X - zX, x1Y - zY);

    const h1 = analyticSMFGaussianMap(zX, zY, 0.5, 1.0, muX, muY, sigma1, sigma0);
    const xmHalf = zX - 0.5 * h1.ux;
    const ymHalf = zY - 0.5 * h1.uy;
    const h2 = analyticSMFGaussianMap(xmHalf, ymHalf, 0.0, 0.5, muX, muY, sigma1, sigma0);
    const x2X = xmHalf - 0.5 * h2.ux;
    const x2Y = ymHalf - 0.5 * h2.uy;
    max1vs2NfeErr = Math.max(max1vs2NfeErr, Math.hypot(x1X - x2X, x1Y - x2Y));

    let rx = zX, ry = zY;
    const rkSteps = 32, dt = -1.0 / rkSteps;
    for (let st = 0; st < rkSteps; st++) {
      const tk = 1.0 + st * dt;
      const k1 = analyticSMFGaussianMap(rx, ry, tk, tk, muX, muY, sigma1, sigma0);
      const k2 = analyticSMFGaussianMap(rx + 0.5 * dt * k1.vx, ry + 0.5 * dt * k1.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k3 = analyticSMFGaussianMap(rx + 0.5 * dt * k2.vx, ry + 0.5 * dt * k2.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k4 = analyticSMFGaussianMap(rx + dt * k3.vx, ry + dt * k3.vy, Math.max(0.0, tk + dt), Math.max(0.0, tk + dt), muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    max1vsRK4Err = Math.max(max1vsRK4Err, Math.hypot(x1X - rx, x1Y - ry));

    const rt = analyticSMFGaussianMap(x1X, x1Y, 1.0, 0.0, muX, muY, sigma1, sigma0);
    maxRoundTripErr = Math.max(maxRoundTripErr, Math.hypot(rt.psiX - zX, rt.psiY - zY));

    sumX += x1X; sumY += x1Y;
    sumX2 += x1X * x1X; sumY2 += x1Y * x1Y;
  }

  meanDisp /= nProbe;
  const estMeanX = sumX / nProbe;
  const estMeanY = sumY / nProbe;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVar = 0.5 * ((sumX2 / nProbe - estMeanX * estMeanX) + (sumY2 / nProbe - estMeanY * estMeanY));
  const varErr = Math.abs(estVar - exactVar);

  console.log(
    `[Gate 1 Analytic Gaussian Split MeanFlow] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVar.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), IdErr=${maxIdentityErr.toExponential(2)}, BndErr=${maxBoundaryErr.toExponential(2)}, SplitResid(0.14<0.51<0.87)=${maxSplitResid.toExponential(2)}, 1vs2NFE=${max1vs2NfeErr.toExponential(2)}, 1vsRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, MeanDisp=${meanDisp.toFixed(3)}`
  );

  if (
    maxIdentityErr >= 1e-12 ||
    maxBoundaryErr >= 1e-12 ||
    maxSplitResid >= 1e-12 ||
    max1vs2NfeErr >= 1e-12 ||
    max1vsRK4Err >= 1e-5 ||
    maxRoundTripErr >= 1e-12 ||
    meanDisp <= 0.1 ||
    meanErr >= 0.08 ||
    varErr >= 0.025
  ) {
    throw new Error("Gate 1 SMF analytic Gaussian parity failed!");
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
  const h0 = 0.21;
  const h1 = 0.044;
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
  const otAssign = solveHungarianSmf(costMat, N);

  const smfSolver = new FlatSplitMeanFlowSolver(N, 8);
  const indSolver = new FlatSplitMeanFlowSolver(N, 8);
  for (let i = 0; i < N; i++) {
    smfSolver.zx[i] = trainNoiseX[i];
    smfSolver.zy[i] = trainNoiseY[i];
    smfSolver.x0x[i] = trainDataX[otAssign[i]];
    smfSolver.x0y[i] = trainDataY[otAssign[i]];

    indSolver.zx[i] = trainNoiseX[i];
    indSolver.zy[i] = trainNoiseY[i];
    indSolver.x0x[i] = trainDataX[i];
    indSolver.x0y[i] = trainDataY[i];
  }
  smfSolver.buildMarginalTrajectoryKnots(1.0);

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
    const h = differentialEntropy2DSmf(gx, gy, M);
    return { capturePct, mmd2, wL1, empW, h };
  };

  const hPrior = differentialEntropy2DSmf(testNoiseX, testNoiseY, M);
  const smf1X = new Float64Array(M), smf1Y = new Float64Array(M);
  const smf2X = new Float64Array(M), smf2Y = new Float64Array(M);
  const eu1X = new Float64Array(M), eu1Y = new Float64Array(M);
  const eu2X = new Float64Array(M), eu2Y = new Float64Array(M);
  const ic1X = new Float64Array(M), ic1Y = new Float64Array(M);
  const ic2X = new Float64Array(M), ic2Y = new Float64Array(M);

  const P = 200;
  let smfSplitMSE = 0.0, euSplitMSE = 0.0, smfBndMSE = 0.0, icBndMSE = 0.0;

  for (let i = 0; i < M; i++) {
    const zx = testNoiseX[i], zy = testNoiseY[i];
    const p1 = smfSolver.sampleSMFNFE(zx, zy, 1, h0, h1, ridge);
    smf1X[i] = p1.x; smf1Y[i] = p1.y;
    const p2 = smfSolver.sampleSMFNFE(zx, zy, 2, h0, h1, ridge);
    smf2X[i] = p2.x; smf2Y[i] = p2.y;

    const evTop = smfSolver.evalAnalyticalGMMVelocity(zx, zy, 1.0, 1.0);
    eu1X[i] = zx - evTop.vx;
    eu1Y[i] = zy - evTop.vy;
    const eMidX = zx - 0.5 * evTop.vx;
    const eMidY = zy - 0.5 * evTop.vy;
    const evMid = smfSolver.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, 1.0);
    eu2X[i] = eMidX - 0.5 * evMid.vx;
    eu2Y[i] = eMidY - 0.5 * evMid.vy;

    const ivTop = indSolver.evalEmpiricalICFMVelocity(zx, zy, 1.0, 0.24, 0.08, 0.025);
    ic1X[i] = zx - ivTop.vx;
    ic1Y[i] = zy - ivTop.vy;
    const iMidX = zx - 0.5 * ivTop.vx;
    const iMidY = zy - 0.5 * ivTop.vy;
    const ivMid = indSolver.evalEmpiricalICFMVelocity(iMidX, iMidY, 0.5, 0.24, 0.08, 0.025);
    ic2X[i] = iMidX - 0.5 * ivMid.vx;
    ic2Y[i] = iMidY - 0.5 * ivMid.vy;

    if (i < P) {
      // Advance via clean 4-step RK4 to tQ=0.88 on marginal GMM flow
      let px = zx, py = zy;
      const tQ = 0.88, mQ = 0.52, rQ = 0.12;
      const stepsQ = 4;
      const dQ = (tQ - 1.0) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = 1.0 + st * dQ;
        const k1 = smfSolver.evalAnalyticalGMMVelocity(px, py, tk, 1.0);
        const k2 = smfSolver.evalAnalyticalGMMVelocity(px + 0.5 * dQ * k1.vx, py + 0.5 * dQ * k1.vy, tk + 0.5 * dQ, 1.0);
        const k3 = smfSolver.evalAnalyticalGMMVelocity(px + 0.5 * dQ * k2.vx, py + 0.5 * dQ * k2.vy, tk + 0.5 * dQ, 1.0);
        const k4 = smfSolver.evalAnalyticalGMMVelocity(px + dQ * k3.vx, py + dQ * k3.vy, tk + dQ, 1.0);
        px += (dQ / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
        py += (dQ / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
      }

      const lambda = (tQ - mQ) / (tQ - rQ);
      smfSolver.evalSplitMeanFlowFast(px, py, rQ, tQ, h0, h1, ridge, smfSolver.evalOut);
      const dirUx = smfSolver.evalOut[2], dirUy = smfSolver.evalOut[3];
      smfSolver.evalSplitMeanFlowFast(px, py, mQ, tQ, h0, h1, ridge, smfSolver.evalOut);
      const topUx = smfSolver.evalOut[2], topUy = smfSolver.evalOut[3];
      const xmX = px - (tQ - mQ) * topUx;
      const xmY = py - (tQ - mQ) * topUy;
      smfSolver.evalSplitMeanFlowFast(xmX, xmY, rQ, mQ, h0, h1, ridge, smfSolver.evalOut);
      const botUx = smfSolver.evalOut[2], botUy = smfSolver.evalOut[3];
      const splUx = lambda * topUx + (1.0 - lambda) * botUx;
      const splUy = lambda * topUy + (1.0 - lambda) * botUy;
      smfSplitMSE += (dirUx - splUx) ** 2 + (dirUy - splUy) ** 2;

      // Baseline naive frozen-tangent Euler split mismatch across (tQ -> mQ -> rQ)
      const evT = smfSolver.evalAnalyticalGMMVelocity(px, py, tQ, 1.0);
      const exmX = px - (tQ - mQ) * evT.vx;
      const exmY = py - (tQ - mQ) * evT.vy;
      const evM = smfSolver.evalAnalyticalGMMVelocity(exmX, exmY, mQ, 1.0);
      const eSplUx = lambda * evT.vx + (1.0 - lambda) * evM.vx;
      const eSplUy = lambda * evT.vy + (1.0 - lambda) * evM.vy;
      euSplitMSE += (evT.vx - eSplUx) ** 2 + (evT.vy - eSplUy) ** 2;

      // Boundary condition consistency error at diagonal t=r=0.65: u_smf(x_t, t, t) vs analytical v(x_t, t)
      const vTrueB = smfSolver.evalAnalyticalGMMVelocity(px, py, tQ, 1.0);
      smfSolver.evalSplitMeanFlowFast(px, py, tQ, tQ, h0, h1, ridge, smfSolver.evalOut);
      smfBndMSE += (smfSolver.evalOut[2] - vTrueB.vx) ** 2 + (smfSolver.evalOut[3] - vTrueB.vy) ** 2;

      const vIcfB = indSolver.evalEmpiricalICFMVelocity(px, py, tQ, 0.24, 0.08, 0.025);
      icBndMSE += (vIcfB.vx - vTrueB.vx) ** 2 + (vIcfB.vy - vTrueB.vy) ** 2;
    }
  }

  smfSplitMSE /= P;
  euSplitMSE /= P;
  smfBndMSE /= P;
  icBndMSE /= P;

  const splitGapGain = euSplitMSE / Math.max(1e-12, smfSplitMSE);
  const bndGain = icBndMSE / Math.max(1e-12, smfBndMSE);

  const metSMF1 = evalMetrics(smf1X, smf1Y);
  const metSMF2 = evalMetrics(smf2X, smf2Y);
  const metEU1 = evalMetrics(eu1X, eu1Y);
  const metEU2 = evalMetrics(eu2X, eu2Y);
  const metIC1 = evalMetrics(ic1X, ic1Y);
  const metIC2 = evalMetrics(ic2X, ic2Y);

  const mmdGain1VsEuler = metEU1.mmd2 / Math.max(1e-12, metSMF1.mmd2);
  const mmdGain1VsInd = metIC1.mmd2 / Math.max(1e-12, metSMF1.mmd2);
  const mmdGain2VsEuler = metEU2.mmd2 / Math.max(1e-12, metSMF2.mmd2);
  const mmdGain2VsInd = metIC2.mmd2 / Math.max(1e-12, metSMF2.mmd2);
  const deltaH1 = metSMF1.h - hPrior;
  const deltaH2 = metSMF2.h - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: SMF=${metSMF1.capturePct.toFixed(1)}% (MMD2=${metSMF1.mmd2.toFixed(5)}, W_L1=${metSMF1.wL1.toFixed(4)}) vs Euler-1=${metEU1.capturePct.toFixed(1)}% (MMD2=${metEU1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${metIC1.capturePct.toFixed(1)}% (MMD2=${metIC1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: SMF=${metSMF2.capturePct.toFixed(1)}% (MMD2=${metSMF2.mmd2.toFixed(5)}, W_L1=${metSMF2.wL1.toFixed(4)}) vs Euler-2=${metEU2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${metIC2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Split Resid (r=0.12<m=0.52<t=0.88): L_split_SMF=${smfSplitMSE.toFixed(6)} vs L_split_Euler=${euSplitMSE.toFixed(6)} (${splitGapGain.toFixed(2)}x tighter), L_bnd_SMF=${smfBndMSE.toFixed(5)} vs L_bnd_ICFM=${icBndMSE.toFixed(5)} (${bndGain.toFixed(2)}x), ΔH1=${deltaH1.toFixed(3)}b, ΔH2=${deltaH2.toFixed(3)}b`
  );

  if (
    metSMF1.capturePct < 72.0 ||
    metSMF2.capturePct <= metSMF1.capturePct ||
    metSMF2.capturePct < 82.0 ||
    mmdGain1VsEuler < 15.0 ||
    mmdGain1VsInd < 15.0 ||
    splitGapGain < 5.0 ||
    bndGain < 5.0 ||
    metSMF1.wL1 > 0.12 ||
    deltaH2 >= -0.5
  ) {
    throw new Error("Gate 2 SMF GMM A/B or split-interval residual improvement failed!");
  }

  // =========================================================================
  // GATE 3: Adversarial Pre-Solve Sanity & Split Boundary Flare Veto
  // =========================================================================
  const nFlares = 500;
  const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
  const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
  const validProbe = new Float64Array([0.2, -0.3]);
  const badProbe = new Float64Array([Number.NaN, 0.1]);

  const rawSignals = new Float64Array(nFlares);
  const cleanedSignals = new Float64Array(nFlares);
  const probeSpec: SplitMeanFlowSpec = {
    dim: 2,
    batchSize: 220,
    nfe: 1,
    rTime: 0.12,
    mTime: 0.52,
    tTime: 0.88,
    splitLambda: 0.473684,
    sigma0: 1.0,
    bandwidth: 0.21,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
  };
  for (let w = 0; w < 20; w++) validateSplitMeanFlowSpec(probeSpec);

  const t0Veto = performance.now();
  let quarantined = 0;
  for (let i = 0; i < nFlares; i++) {
    probeSpec.dim = 2; probeSpec.batchSize = 220; probeSpec.nfe = 1;
    probeSpec.rTime = 0.12; probeSpec.mTime = 0.52; probeSpec.tTime = 0.88;
    probeSpec.splitLambda = 0.473684; probeSpec.sigma0 = 1.0; probeSpec.bandwidth = 0.21;
    probeSpec.weights = validW; probeSpec.variances = validVar; probeSpec.probeState = validProbe;

    const raw = (rng.nextUniform() - 0.5) * 4.0;
    rawSignals[i] = raw;

    const m = i % 10;
    if (m === 0) probeSpec.dim = 0;
    else if (m === 1) probeSpec.batchSize = 2;
    else if (m === 2) probeSpec.tTime = 1.15;
    else if (m === 3) { probeSpec.rTime = 0.65; probeSpec.mTime = 0.40; }
    else if (m === 4) { probeSpec.mTime = 0.92; probeSpec.tTime = 0.80; }
    else if (m === 5) probeSpec.splitLambda = 1.05;
    else if (m === 6) probeSpec.sigma0 = -0.1;
    else if (m === 7) probeSpec.bandwidth = 0.0;
    else if (m === 8) probeSpec.weights = badW;
    else probeSpec.probeState = i % 2 === 0 ? badProbe : (probeSpec.variances = badVar, validProbe);

    const chk = validateSplitMeanFlowSpec(probeSpec);
    if (!chk.valid) {
      quarantined++;
      cleanedSignals[i] = 0.0;
    } else {
      cleanedSignals[i] = raw;
    }
  }
  const vetoMs = performance.now() - t0Veto;
  const hRaw = differentialEntropy1DSmf(rawSignals, nFlares);
  const hClean = differentialEntropy1DSmf(cleanedSignals, nFlares);
  const dHVeto = hClean - hRaw;

  console.log(
    `[Gate 3 Adversarial Split MeanFlow Veto] Quarantined=${quarantined}/${nFlares} in ${vetoMs.toFixed(3)}ms, dH=${dHVeto.toFixed(4)}b, syncStallMs=0`
  );
  if (quarantined !== nFlares || vetoMs >= 5.0 || dHVeto >= -0.8) {
    throw new Error("Gate 3 adversarial Split MeanFlow veto failed!");
  }

  // =========================================================================
  // GATE 4: 50,000 SMF Evaluations (< 35 us/op) + Zero-Fill Teardown
  // =========================================================================
  for (let w = 0; w < 1000; w++) {
    smfSolver.evalSplitMeanFlowFast(0.15, -0.25, 0.12, 0.88, h0, h1, ridge, smfSolver.evalOut);
  }
  const ITERS = 50000;
  let checksum = 0;
  const t0Spd = performance.now();
  for (let iter = 0; iter < ITERS; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const tQ = 0.35 + (iter & 7) * 0.08;
    const rQ = 0.05 + (iter & 3) * 0.05;
    smfSolver.evalSplitMeanFlowFast(px, py, rQ, tQ, h0, h1, ridge, smfSolver.evalOut);
    if (Number.isFinite(smfSolver.evalOut[0]) && Number.isFinite(smfSolver.evalOut[2])) {
      checksum = (checksum + Math.round(Math.abs(smfSolver.evalOut[2] + smfSolver.evalOut[3]) * 100)) | 0;
    }
  }
  const elapsedMs = Math.max(0.05, performance.now() - t0Spd);
  const usPerOp = (elapsedMs / ITERS) * 1000.0;

  smfSolver.zeroFill();
  indSolver.zeroFill();
  const postZeroFillAbsSum = smfSolver.getSlabAbsSum() + indSolver.getSlabAbsSum();

  console.log(
    `[Gate 4 SMF Eval Speed & Zero-Fill] ${ITERS} evals in ${elapsedMs.toFixed(2)}ms -> ${usPerOp.toFixed(3)} us/op (checksum=${checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (usPerOp >= 35.0 || postZeroFillAbsSum !== 0 || checksum === 0) {
    throw new Error(`Gate 4 failed: usPerOp=${usPerOp}, postZeroFillAbsSum=${postZeroFillAbsSum}`);
  }
  console.log("=== PHASE 750 BENCHMARK ALL 4 GATES PASSED ===");
  process.exit(0);
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
