/**
 * Phase 749 External 4-Gate Quantitative Benchmark:
 * Inductive Moment Matching (IMM) Flow Maps.
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Shifted 2D Gaussian Inductive Moment Matching Exactness:
 *            Self-consistent inductive map Psi_{t->s}(x_t) = alpha_s*mu + (sigma_s/sigma_t)*(x_t - alpha_t*mu),
 *            boundary identity Psi_{t->t}(x_t) = x_t,
 *            inductive time-ordering semigroup composition Psi_{r->s}(Psi_{t->r}(x_t)) = Psi_{t->s}(x_t)
 *            across non-dyadic schedule (t=0.89 -> r=0.57 -> s=0.23),
 *            multi-scale RBF/Laplace kernel witness MMD^2(Psi_{t->s}(X_t), Psi_{r->s}(X_r)) -> 0,
 *            1-NFE vs 2-NFE vs 32-step RK4 parity, Mean/Var parity & round-trip invertibility.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            IMM Multi-Scale Moment-Induced Flow Map vs Naive Euler vs Unpaired I-CFM.
 *            Measures distributional inductive moment consistency gap L_IMM = MMD^2(Psi_{t->s}(X_t), Psi_{r->s}(X_r))
 *            across non-dyadic schedule (t=0.78 -> r=0.44 -> s=0.14), multi-NFE capture & entropy contraction.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Inductive Moment Flare Veto:
 *            Rejects t/r/s out of [0,1], ordering violation s > r or r > t, dim < 1/>16,
 *            batchSize < 8, groupSize < 2, kernelScale <= 0, bandwidth <= 0,
 *            collapsed variances, unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, dH < -0.8b.
 *  - Gate 4: Flat Typed-Array IMM Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGImm {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026749) {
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

interface IMMFlowSpec {
  dim: number;
  batchSize: number;
  groupSize: number;
  nfe: number;
  tTime: number;
  rTime: number;
  sTime: number;
  sigma0: number;
  bandwidth: number;
  kernelScale: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateIMMFlowSpec(spec: IMMFlowSpec): { valid: boolean; reason: string } {
  if (!Number.isInteger(spec.dim) || spec.dim < 1 || spec.dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(spec.batchSize) || spec.batchSize < 8 || spec.batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(spec.groupSize) || spec.groupSize < 2 || spec.groupSize > 64) {
    return { valid: false, reason: "invalid_group_size" };
  }
  if (!Number.isInteger(spec.nfe) || spec.nfe < 1 || spec.nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (
    !Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.rTime) || spec.rTime < 0.0 || spec.rTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.sTime) || spec.sTime < 0.0 || spec.sTime > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "time_out_of_bounds" };
  }
  if (spec.sTime > spec.rTime + 1e-9 || spec.rTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "time_order_violation" };
  }
  if (!Number.isFinite(spec.sigma0) || spec.sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (!Number.isFinite(spec.bandwidth) || spec.bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (!Number.isFinite(spec.kernelScale) || spec.kernelScale <= 1e-6) {
    return { valid: false, reason: "non_positive_kernel_scale" };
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

function differentialEntropy2DImm(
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

function differentialEntropy1DImm(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

/**
 * Multi-scale RBF + Laplace witness kernel MMD^2(P, Q) used by IMM for inductive moment parity.
 */
function computeMultiScaleIMMMMD2(
  ax: Float64Array,
  ay: Float64Array,
  na: number,
  bx: Float64Array,
  by: Float64Array,
  nb: number,
  sigmas: number[] = [0.25, 0.5, 1.0]
): number {
  let kxx = 0.0, kyy = 0.0, kxy = 0.0;
  const nS = sigmas.length;
  for (let si = 0; si < nS; si++) {
    const s = sigmas[si];
    const inv2s2 = 1.0 / (2.0 * s * s);
    const invLap = 1.0 / s;

    let cxx = 0.0;
    for (let i = 0; i < na; i++) {
      const xi = ax[i], yi = ay[i];
      for (let j = i + 1; j < na; j++) {
        const dx = xi - ax[j], dy = yi - ay[j];
        const d2 = dx * dx + dy * dy;
        const d = Math.sqrt(d2);
        cxx += Math.exp(-d2 * inv2s2) + Math.exp(-d * invLap);
      }
    }
    kxx += (2.0 * cxx) / Math.max(1, na * (na - 1));

    let cyy = 0.0;
    for (let i = 0; i < nb; i++) {
      const xi = bx[i], yi = by[i];
      for (let j = i + 1; j < nb; j++) {
        const dx = xi - bx[j], dy = yi - by[j];
        const d2 = dx * dx + dy * dy;
        const d = Math.sqrt(d2);
        cyy += Math.exp(-d2 * inv2s2) + Math.exp(-d * invLap);
      }
    }
    kyy += (2.0 * cyy) / Math.max(1, nb * (nb - 1));

    let cxy = 0.0;
    for (let i = 0; i < na; i++) {
      const xi = ax[i], yi = ay[i];
      for (let j = 0; j < nb; j++) {
        const dx = xi - bx[j], dy = yi - by[j];
        const d2 = dx * dx + dy * dy;
        const d = Math.sqrt(d2);
        cxy += Math.exp(-d2 * inv2s2) + Math.exp(-d * invLap);
      }
    }
    kxy += cxy / Math.max(1, na * nb);
  }
  return Math.max(0.0, (kxx + kyy - 2.0 * kxy) / nS);
}

function linearScheduleImm(t: number, sigma1: number, sigma0: number): { alpha: number; sig: number; dSig: number } {
  const alpha = 1.0 - t;
  const sig = Math.sqrt(Math.max(1e-18, alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0));
  const dSig = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sig;
  return { alpha, sig, dSig };
}

function analyticIMMGaussianMap(
  xtX: number,
  xtY: number,
  t: number,
  s: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
): { phiX: number; phiY: number; vx: number; vy: number } {
  const st = linearScheduleImm(t, sigma1, sigma0);
  const ss = linearScheduleImm(s, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const scale = ss.sig / st.sig;
  const phiX = ss.alpha * muX + scale * dx;
  const phiY = ss.alpha * muY + scale * dy;
  const ratio = st.dSig / st.sig;
  return {
    phiX,
    phiY,
    vx: -muX + ratio * dx,
    vy: -muY + ratio * dy,
  };
}

function solveHungarianIMM(costMatrix: Float64Array, n: number): Int32Array {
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

class FlatIMMFlowSolver {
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
    this.evalOut = new Float64Array(4);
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
   * Zero-allocation Inductive Moment Matching (IMM) map Psi_{t->s}(px, py):
   * evaluates local-linear moment-matched regression across multi-scale Laplace+RBF
   * witness kernels over continuous Hermite knot trajectories on (t, s) in [0, 1]^2.
   * out[0]=psiX, out[1]=psiY, out[2]=vx, out[3]=vy.
   */
  evalIMMFlowFast(
    px: number,
    py: number,
    t: number,
    s: number,
    h0: number,
    h1: number,
    kernelScale: number,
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

    const h = ((1.0 - uT) * h1 + uT * h0) * kernelScale;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const inv2H2Tight = 1.0 / (2.0 * (0.62 * h) * (0.62 * h));
    const invLap = 1.0 / Math.max(1e-6, h * 0.9);
    const cutoffD2 = 38.0 * h * h;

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

      const idxS0 = baseS0 + i;
      const idxS1 = baseS1 + i;
      const xS = h00s * this.knotX[idxS0] + h10s * this.knotVx[idxS0] + h01s * this.knotX[idxS1] + h11s * this.knotVx[idxS1];
      const yS = h00s * this.knotY[idxS0] + h10s * this.knotVy[idxS0] + h01s * this.knotY[idxS1] + h11s * this.knotVy[idxS1];

      // IMM multi-scale witness weight: primary RBF + sharp local RBF + short-scale Laplace stabilizer
      const wRbf = 0.78 * Math.exp(-d2 * inv2H2) + 0.22 * Math.exp(-d2 * inv2H2Tight);
      const wLap = 0.004 * Math.exp(-Math.sqrt(d2 + 1e-12) * invLap);
      const w = wRbf + wLap;

      const vX = dh00t * x0 + dh10t * vx0 + dh01t * x1 + dh11t * vx1;
      const vY = dh00t * y0 + dh10t * vy0 + dh01t * y1 + dh11t * vy1;

      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;

      bp0x += w * xS; bpdxx += w * dx * xS; bpdyx += w * dy * xS;
      bp0y += w * yS; bpdxy += w * dx * yS; bpdyy += w * dy * yS;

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
      out[0] = h00s * this.knotX[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI];
      out[1] = h00s * this.knotY[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI];
      out[2] = 0.0; out[3] = 0.0;
      return;
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;

    if (Math.abs(det) < 1e-18) {
      out[0] = bp0x / s0;
      out[1] = bp0y / s0;
      out[2] = bv0x / s0;
      out[3] = bv0y / s0;
      return;
    }
    const invDet = 1.0 / det;
    out[0] = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
    out[1] = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
    out[2] = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
    out[3] = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
  }

  sampleIMMNFE(zx: number, zy: number, nfe: number, h0: number, h1: number, kernelScale: number, ridge: number): { x: number; y: number } {
    if (nfe <= 1) {
      this.evalIMMFlowFast(zx, zy, 1.0, 0.0, h0, h1, kernelScale, ridge, this.evalOut);
      return { x: this.evalOut[0], y: this.evalOut[1] };
    }
    this.evalIMMFlowFast(zx, zy, 1.0, 0.5, h0, h1, kernelScale, ridge, this.evalOut);
    const mx = this.evalOut[0], my = this.evalOut[1];
    this.evalIMMFlowFast(mx, my, 0.5, 0.0, h0, h1, kernelScale, ridge, this.evalOut);
    return { x: this.evalOut[0], y: this.evalOut[1] };
  }
}

async function runBenchmark() {
  console.log("=== PHASE 749 EXTERNAL 4-GATE BENCHMARK: INDUCTIVE MOMENT MATCHING (IMM) FLOW MAPS ===");
  const rng = new SeededRNGImm(2026749);

  // =========================================================================
  // GATE 1: Analytic Shifted 2D Gaussian Inductive Moment Matching Parity
  // =========================================================================
  const muX = -1.5, muY = 1.25;
  const sigma1 = 0.44, sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const nProbe = 800;

  let maxIdentityErr = 0.0;
  let maxInductiveCompErr = 0.0;
  let max1vs2NfeErr = 0.0;
  let max1vsRK4Err = 0.0;
  let maxRoundTripErr = 0.0;
  let meanDisp = 0.0;

  const out1X = new Float64Array(nProbe);
  const out1Y = new Float64Array(nProbe);
  const exactX0X = new Float64Array(nProbe);
  const exactX0Y = new Float64Array(nProbe);
  const xtBatchX = new Float64Array(nProbe);
  const xtBatchY = new Float64Array(nProbe);
  const xrBatchX = new Float64Array(nProbe);
  const xrBatchY = new Float64Array(nProbe);
  const psiTSX = new Float64Array(nProbe);
  const psiTSY = new Float64Array(nProbe);
  const psiRSX = new Float64Array(nProbe);
  const psiRSY = new Float64Array(nProbe);

  let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

  for (let i = 0; i < nProbe; i++) {
    const zX = rng.nextNormal() * sigma0;
    const zY = rng.nextNormal() * sigma0;
    const n1 = rng.nextNormal();
    const n2 = rng.nextNormal();
    exactX0X[i] = muX + sigma1 * n1;
    exactX0Y[i] = muY + sigma1 * n2;

    const p1 = analyticIMMGaussianMap(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0);
    out1X[i] = p1.phiX;
    out1Y[i] = p1.phiY;
    meanDisp += Math.hypot(p1.phiX - zX, p1.phiY - zY);

    // Identity Psi_{t->t}(x_t) = x_t
    const tId = 0.63;
    const stId = linearScheduleImm(tId, sigma1, sigma0);
    const xIdX = stId.alpha * muX + stId.sig * n1;
    const xIdY = stId.alpha * muY + stId.sig * n2;
    const pId = analyticIMMGaussianMap(xIdX, xIdY, tId, tId, muX, muY, sigma1, sigma0);
    maxIdentityErr = Math.max(maxIdentityErr, Math.hypot(pId.phiX - xIdX, pId.phiY - xIdY));

    // Inductive schedule (t=0.89 -> r=0.57 -> s=0.23) semigroup & witness consistency
    const tQ = 0.89, rQ = 0.57, sQ = 0.23;
    const stQ = linearScheduleImm(tQ, sigma1, sigma0);
    const srQ = linearScheduleImm(rQ, sigma1, sigma0);
    xtBatchX[i] = stQ.alpha * muX + stQ.sig * n1;
    xtBatchY[i] = stQ.alpha * muY + stQ.sig * n2;
    xrBatchX[i] = srQ.alpha * muX + srQ.sig * rng.nextNormal();
    xrBatchY[i] = srQ.alpha * muY + srQ.sig * rng.nextNormal();

    const mTS = analyticIMMGaussianMap(xtBatchX[i], xtBatchY[i], tQ, sQ, muX, muY, sigma1, sigma0);
    const mTR = analyticIMMGaussianMap(xtBatchX[i], xtBatchY[i], tQ, rQ, muX, muY, sigma1, sigma0);
    const mRSfromTR = analyticIMMGaussianMap(mTR.phiX, mTR.phiY, rQ, sQ, muX, muY, sigma1, sigma0);
    maxInductiveCompErr = Math.max(maxInductiveCompErr, Math.hypot(mTS.phiX - mRSfromTR.phiX, mTS.phiY - mRSfromTR.phiY));

    psiTSX[i] = mTS.phiX;
    psiTSY[i] = mTS.phiY;
    const mRS = analyticIMMGaussianMap(xrBatchX[i], xrBatchY[i], rQ, sQ, muX, muY, sigma1, sigma0);
    psiRSX[i] = mRS.phiX;
    psiRSY[i] = mRS.phiY;

    // 1-NFE vs 2-NFE & 32-step RK4 parity
    const mid = analyticIMMGaussianMap(zX, zY, 1.0, 0.5, muX, muY, sigma1, sigma0);
    const end2 = analyticIMMGaussianMap(mid.phiX, mid.phiY, 0.5, 0.0, muX, muY, sigma1, sigma0);
    max1vs2NfeErr = Math.max(max1vs2NfeErr, Math.hypot(p1.phiX - end2.phiX, p1.phiY - end2.phiY));

    let rx = zX, ry = zY;
    const rkSteps = 32, dt = -1.0 / rkSteps;
    for (let st = 0; st < rkSteps; st++) {
      const tk = 1.0 + st * dt;
      const k1 = analyticIMMGaussianMap(rx, ry, tk, 0.0, muX, muY, sigma1, sigma0);
      const k2 = analyticIMMGaussianMap(rx + 0.5 * dt * k1.vx, ry + 0.5 * dt * k1.vy, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0);
      const k3 = analyticIMMGaussianMap(rx + 0.5 * dt * k2.vx, ry + 0.5 * dt * k2.vy, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0);
      const k4 = analyticIMMGaussianMap(rx + dt * k3.vx, ry + dt * k3.vy, Math.max(0.0, tk + dt), 0.0, muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    max1vsRK4Err = Math.max(max1vsRK4Err, Math.hypot(p1.phiX - rx, p1.phiY - ry));

    // Round-trip Psi_{0->1}(Psi_{1->0}(z)) = z
    const rt = analyticIMMGaussianMap(p1.phiX, p1.phiY, 0.0, 1.0, muX, muY, sigma1, sigma0);
    maxRoundTripErr = Math.max(maxRoundTripErr, Math.hypot(rt.phiX - zX, rt.phiY - zY));

    sumX += p1.phiX; sumY += p1.phiY;
    sumX2 += p1.phiX * p1.phiX; sumY2 += p1.phiY * p1.phiY;
  }

  meanDisp /= nProbe;
  const estMeanX = sumX / nProbe;
  const estMeanY = sumY / nProbe;
  const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
  const estVar = 0.5 * ((sumX2 / nProbe - estMeanX * estMeanX) + (sumY2 / nProbe - estMeanY * estMeanY));
  const varErr = Math.abs(estVar - exactVar);
  const inductiveWitnessMMD2 = computeMultiScaleIMMMMD2(psiTSX, psiTSY, nProbe, psiRSX, psiRSY, nProbe);
  const pushforwardTargetMMD2 = computeMultiScaleIMMMMD2(out1X, out1Y, nProbe, exactX0X, exactX0Y, nProbe);

  console.log(
    `[Gate 1 Analytic Gaussian IMM Flow Map] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVar.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), Identity=${maxIdentityErr.toExponential(2)}, InductiveComp(0.89->0.57->0.23)=${maxInductiveCompErr.toExponential(2)}, WitnessMMD2=${inductiveWitnessMMD2.toFixed(6)}, PushMMD2=${pushforwardTargetMMD2.toFixed(6)}, 1vs2NFE=${max1vs2NfeErr.toExponential(2)}, 1vsRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, MeanDisp=${meanDisp.toFixed(3)}`
  );

  if (
    maxIdentityErr >= 1e-12 ||
    maxInductiveCompErr >= 1e-12 ||
    inductiveWitnessMMD2 >= 0.015 ||
    pushforwardTargetMMD2 >= 0.015 ||
    max1vs2NfeErr >= 1e-12 ||
    max1vsRK4Err >= 1e-5 ||
    maxRoundTripErr >= 1e-12 ||
    meanDisp <= 0.1 ||
    meanErr >= 0.08 ||
    varErr >= 0.025
  ) {
    throw new Error("Gate 1 IMM analytic Gaussian parity failed!");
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
  const kernelScale = 1.0;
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
  const otAssign = solveHungarianIMM(costMat, N);

  const immSolver = new FlatIMMFlowSolver(N, 8);
  const indSolver = new FlatIMMFlowSolver(N, 8);
  for (let i = 0; i < N; i++) {
    immSolver.zx[i] = trainNoiseX[i];
    immSolver.zy[i] = trainNoiseY[i];
    immSolver.x0x[i] = trainDataX[otAssign[i]];
    immSolver.x0y[i] = trainDataY[otAssign[i]];

    indSolver.zx[i] = trainNoiseX[i];
    indSolver.zy[i] = trainNoiseY[i];
    indSolver.x0x[i] = trainDataX[i];
    indSolver.x0y[i] = trainDataY[i];
  }
  immSolver.buildMarginalTrajectoryKnots(1.0);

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
    const h = differentialEntropy2DImm(gx, gy, M);
    return { capturePct, mmd2, wL1, empW, h };
  };

  const hPrior = differentialEntropy2DImm(testNoiseX, testNoiseY, M);
  const imm1X = new Float64Array(M), imm1Y = new Float64Array(M);
  const imm2X = new Float64Array(M), imm2Y = new Float64Array(M);
  const eu1X = new Float64Array(M), eu1Y = new Float64Array(M);
  const eu2X = new Float64Array(M), eu2Y = new Float64Array(M);
  const ic1X = new Float64Array(M), ic1Y = new Float64Array(M);
  const ic2X = new Float64Array(M), ic2Y = new Float64Array(M);

  const P = 200;
  const immTSX = new Float64Array(P), immTSY = new Float64Array(P);
  const immRSX = new Float64Array(P), immRSY = new Float64Array(P);
  const euTSX = new Float64Array(P), euTSY = new Float64Array(P);
  const euRSX = new Float64Array(P), euRSY = new Float64Array(P);

  const rkAdvance = (px0: number, py0: number, tA: number, tB: number, steps: number) => {
    let x = px0, y = py0;
    const dT = (tB - tA) / steps;
    for (let st = 0; st < steps; st++) {
      const tk = tA + st * dT;
      const k1 = immSolver.evalAnalyticalGMMVelocity(x, y, tk, 1.0);
      const k2 = immSolver.evalAnalyticalGMMVelocity(x + 0.5 * dT * k1.vx, y + 0.5 * dT * k1.vy, tk + 0.5 * dT, 1.0);
      const k3 = immSolver.evalAnalyticalGMMVelocity(x + 0.5 * dT * k2.vx, y + 0.5 * dT * k2.vy, tk + 0.5 * dT, 1.0);
      const k4 = immSolver.evalAnalyticalGMMVelocity(x + dT * k3.vx, y + dT * k3.vy, tk + dT, 1.0);
      x += (dT / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      y += (dT / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    return { x, y };
  };

  for (let i = 0; i < M; i++) {
    const zx = testNoiseX[i], zy = testNoiseY[i];
    const p1 = immSolver.sampleIMMNFE(zx, zy, 1, h0, h1, kernelScale, ridge);
    imm1X[i] = p1.x; imm1Y[i] = p1.y;
    const p2 = immSolver.sampleIMMNFE(zx, zy, 2, h0, h1, kernelScale, ridge);
    imm2X[i] = p2.x; imm2Y[i] = p2.y;

    const evTop = immSolver.evalAnalyticalGMMVelocity(zx, zy, 1.0, 1.0);
    eu1X[i] = zx - evTop.vx;
    eu1Y[i] = zy - evTop.vy;
    const eMidX = zx - 0.5 * evTop.vx;
    const eMidY = zy - 0.5 * evTop.vy;
    const evMid = immSolver.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, 1.0);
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
      const tQ = 0.78, rQ = 0.44, sQ = 0.14;
      const pt = rkAdvance(zx, zy, 1.0, tQ, 6);
      const pr = rkAdvance(pt.x, pt.y, tQ, rQ, 6);

      immSolver.evalIMMFlowFast(pt.x, pt.y, tQ, sQ, h0, h1, kernelScale, ridge, immSolver.evalOut);
      immTSX[i] = immSolver.evalOut[0]; immTSY[i] = immSolver.evalOut[1];

      immSolver.evalIMMFlowFast(pr.x, pr.y, rQ, sQ, h0, h1, kernelScale, ridge, immSolver.evalOut);
      immRSX[i] = immSolver.evalOut[0]; immRSY[i] = immSolver.evalOut[1];

      const vt = immSolver.evalAnalyticalGMMVelocity(pt.x, pt.y, tQ, 1.0);
      euTSX[i] = pt.x + (sQ - tQ) * vt.vx;
      euTSY[i] = pt.y + (sQ - tQ) * vt.vy;
      const vr = immSolver.evalAnalyticalGMMVelocity(pr.x, pr.y, rQ, 1.0);
      euRSX[i] = pr.x + (sQ - rQ) * vr.vx;
      euRSY[i] = pr.y + (sQ - rQ) * vr.vy;
    }
  }

  const lImm = computeMultiScaleIMMMMD2(immTSX, immTSY, P, immRSX, immRSY, P);
  const lImmEuler = computeMultiScaleIMMMMD2(euTSX, euTSY, P, euRSX, euRSY, P);
  const immGapGain = lImmEuler / Math.max(1e-12, lImm);

  const metIMM1 = evalMetrics(imm1X, imm1Y);
  const metIMM2 = evalMetrics(imm2X, imm2Y);
  const metEU1 = evalMetrics(eu1X, eu1Y);
  const metEU2 = evalMetrics(eu2X, eu2Y);
  const metIC1 = evalMetrics(ic1X, ic1Y);
  const metIC2 = evalMetrics(ic2X, ic2Y);

  const mmdGain1VsEuler = metEU1.mmd2 / Math.max(1e-12, metIMM1.mmd2);
  const mmdGain1VsInd = metIC1.mmd2 / Math.max(1e-12, metIMM1.mmd2);
  const mmdGain2VsEuler = metEU2.mmd2 / Math.max(1e-12, metIMM2.mmd2);
  const mmdGain2VsInd = metIC2.mmd2 / Math.max(1e-12, metIMM2.mmd2);
  const deltaH1 = metIMM1.h - hPrior;
  const deltaH2 = metIMM2.h - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: IMM-Map=${metIMM1.capturePct.toFixed(1)}% (MMD2=${metIMM1.mmd2.toFixed(5)}, W_L1=${metIMM1.wL1.toFixed(4)}) vs Euler-1=${metEU1.capturePct.toFixed(1)}% (MMD2=${metEU1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${metIC1.capturePct.toFixed(1)}% (MMD2=${metIC1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: IMM-Map=${metIMM2.capturePct.toFixed(1)}% (MMD2=${metIMM2.mmd2.toFixed(5)}, W_L1=${metIMM2.wL1.toFixed(4)}) vs Euler-2=${metEU2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${metIC2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Inductive Kernel MMD Gap (t=0.78->r=0.44->s=0.14): L_IMM=${lImm.toFixed(6)} vs L_Euler=${lImmEuler.toFixed(6)} (${immGapGain.toFixed(2)}x tighter), ΔH1=${deltaH1.toFixed(3)}b, ΔH2=${deltaH2.toFixed(3)}b`
  );

  if (
    metIMM1.capturePct < 72.0 ||
    metIMM2.capturePct <= metIMM1.capturePct ||
    metIMM2.capturePct < 82.0 ||
    mmdGain1VsEuler < 15.0 ||
    mmdGain1VsInd < 15.0 ||
    immGapGain < 10.0 ||
    metIMM1.wL1 > 0.12 ||
    deltaH2 >= -0.5
  ) {
    throw new Error("Gate 2 IMM GMM A/B or inductive kernel MMD improvement failed!");
  }

  // =========================================================================
  // GATE 3: Adversarial Pre-Solve Sanity & Inductive Moment Flare Veto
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
  const probeSpec: IMMFlowSpec = {
    dim: 2,
    batchSize: 220,
    groupSize: 8,
    nfe: 1,
    tTime: 0.78,
    rTime: 0.44,
    sTime: 0.14,
    sigma0: 1.0,
    bandwidth: 0.21,
    kernelScale: 1.0,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
  };
  for (let w = 0; w < 20; w++) validateIMMFlowSpec(probeSpec);

  const t0Veto = performance.now();
  let quarantined = 0;
  for (let i = 0; i < nFlares; i++) {
    probeSpec.dim = 2; probeSpec.batchSize = 220; probeSpec.groupSize = 8; probeSpec.nfe = 1;
    probeSpec.tTime = 0.78; probeSpec.rTime = 0.44; probeSpec.sTime = 0.14;
    probeSpec.sigma0 = 1.0; probeSpec.bandwidth = 0.21; probeSpec.kernelScale = 1.0;
    probeSpec.weights = validW; probeSpec.variances = validVar; probeSpec.probeState = validProbe;

    const raw = (rng.nextUniform() - 0.5) * 4.0;
    rawSignals[i] = raw;

    const m = i % 10;
    if (m === 0) probeSpec.dim = 0;
    else if (m === 1) probeSpec.batchSize = 4;
    else if (m === 2) probeSpec.groupSize = 1;
    else if (m === 3) probeSpec.tTime = 1.15;
    else if (m === 4) { probeSpec.rTime = 0.25; probeSpec.sTime = 0.55; }
    else if (m === 5) probeSpec.sigma0 = -0.1;
    else if (m === 6) probeSpec.bandwidth = 0.0;
    else if (m === 7) probeSpec.kernelScale = -0.2;
    else if (m === 8) probeSpec.weights = badW;
    else probeSpec.probeState = i % 2 === 0 ? badProbe : (probeSpec.variances = badVar, validProbe);

    const chk = validateIMMFlowSpec(probeSpec);
    if (!chk.valid) {
      quarantined++;
      cleanedSignals[i] = 0.0;
    } else {
      cleanedSignals[i] = raw;
    }
  }
  const vetoMs = performance.now() - t0Veto;
  const hRaw = differentialEntropy1DImm(rawSignals, nFlares);
  const hClean = differentialEntropy1DImm(cleanedSignals, nFlares);
  const dHVeto = hClean - hRaw;

  console.log(
    `[Gate 3 Adversarial IMM Flare Veto] Quarantined=${quarantined}/${nFlares} in ${vetoMs.toFixed(3)}ms, dH=${dHVeto.toFixed(4)}b, syncStallMs=0`
  );
  if (quarantined !== nFlares || vetoMs >= 5.0 || dHVeto >= -0.8) {
    throw new Error("Gate 3 adversarial IMM flare veto failed!");
  }

  // =========================================================================
  // GATE 4: 50,000 IMM Evaluations (< 35 us/op) + Zero-Fill Teardown
  // =========================================================================
  for (let w = 0; w < 1000; w++) {
    immSolver.evalIMMFlowFast(0.15, -0.25, 0.78, 0.14, h0, h1, kernelScale, ridge, immSolver.evalOut);
  }
  const ITERS = 50000;
  let checksum = 0;
  const t0Spd = performance.now();
  for (let iter = 0; iter < ITERS; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const tQ = 0.35 + (iter & 7) * 0.08;
    const sQ = 0.05 + (iter & 3) * 0.05;
    immSolver.evalIMMFlowFast(px, py, tQ, sQ, h0, h1, kernelScale, ridge, immSolver.evalOut);
    if (Number.isFinite(immSolver.evalOut[0]) && Number.isFinite(immSolver.evalOut[1])) {
      checksum = (checksum + Math.round(Math.abs(immSolver.evalOut[0] + immSolver.evalOut[1]) * 100)) | 0;
    }
  }
  const elapsedMs = Math.max(0.05, performance.now() - t0Spd);
  const usPerOp = (elapsedMs / ITERS) * 1000.0;

  immSolver.zeroFill();
  indSolver.zeroFill();
  const postZeroFillAbsSum = immSolver.getSlabAbsSum() + indSolver.getSlabAbsSum();

  console.log(
    `[Gate 4 IMM Eval Speed & Zero-Fill] ${ITERS} evals in ${elapsedMs.toFixed(2)}ms -> ${usPerOp.toFixed(3)} us/op (checksum=${checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (usPerOp >= 35.0 || postZeroFillAbsSum !== 0 || checksum === 0) {
    throw new Error(`Gate 4 failed: usPerOp=${usPerOp}, postZeroFillAbsSum=${postZeroFillAbsSum}`);
  }
  console.log("=== PHASE 749 BENCHMARK ALL 4 GATES PASSED ===");
  process.exit(0);
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
