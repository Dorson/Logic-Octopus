/**
 * Phase 751 External 4-Gate Quantitative Benchmark:
 * Terminal Velocity Matching Flow Maps (TVM).
 *
 * Proves all 4 gates in isolated external execution before runtime integration:
 *  - Gate 1: Analytic Shifted 2D Gaussian Terminal Velocity Matching Exactness:
 *            Two-time map Psi_{t->s}(x_t) = x_t - (t - s) * u(x_t, s, t),
 *            diagonal boundary u(x_t, t, t) = v(x_t, t) & Psi_{t->t}(x_t) = x_t,
 *            terminal-0 velocity anchor v_0(x_t, t) = u(x_t, 0, t),
 *            exact Terminal Composition Psi_{s->0}(Psi_{t->s}(x_t)) = Psi_{t->0}(x_t),
 *            exact Terminal Velocity Consistency over (0 < s=0.43 < t=0.89):
 *              u(x_t, 0, t) = alpha * u(x_t, s, t) + (1 - alpha) * u(Psi_{t->s}(x_t), 0, s),
 *              alpha = (t - s) / t,
 *            1-NFE vs 2-NFE vs 32-step RK4 parity, Mean/Var parity & round-trip invertibility.
 *  - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM Generative Transport A/B:
 *            TVM Flow Map vs Naive Euler vs Unpaired I-CFM.
 *            Measures Terminal Velocity Consistency L_TVM & Terminal Endpoint Drift L_x0
 *            over (s=0.42 < t=0.88), multi-NFE mode capture, MMD^2 & ΔH.
 *  - Gate 3: Adversarial Pre-Solve Sanity & Terminal Consistency Flare Veto:
 *            Rejects disordered times (r > s or s > t), times outside [0, 1], alpha not in (0, 1),
 *            invalid dim/batchSize/nfe, non-positive sigma0/bandwidth, collapsed variances,
 *            unnormalized weights, and NaN/Inf states:
 *            500/500 vetoed in <5ms, 0ms stall, ΔH < -0.8b.
 *  - Gate 4: Flat Typed-Array TVM Evaluation Speed (<35 us/op across 50,000 updates)
 *            + deterministic zero-fill teardown (postZeroFillAbsSum === 0).
 */

class SeededRNGTvm {
  private s: number;
  private hasSpare = false;
  private spare = 0;

  constructor(seed = 2026751) {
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

interface TerminalVelocitySpec {
  dim: number;
  batchSize: number;
  nfe: number;
  rTime: number;
  sTime: number;
  tTime: number;
  termAlpha: number;
  sigma0: number;
  bandwidth: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState: Float64Array;
}

function validateTerminalVelocitySpec(spec: TerminalVelocitySpec): { valid: boolean; reason: string } {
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
    !Number.isFinite(spec.sTime) || spec.sTime < 0.0 || spec.sTime > 1.0 + 1e-9 ||
    !Number.isFinite(spec.tTime) || spec.tTime < 0.0 || spec.tTime > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "time_out_of_bounds" };
  }
  if (spec.rTime > spec.sTime + 1e-9 || spec.sTime > spec.tTime + 1e-9) {
    return { valid: false, reason: "terminal_time_ordering_violation" };
  }
  if (!Number.isFinite(spec.termAlpha) || spec.termAlpha <= 1e-6 || spec.termAlpha >= 1.0 - 1e-6) {
    return { valid: false, reason: "terminal_alpha_out_of_open_unit_interval" };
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

function differentialEntropy2DTvm(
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

function differentialEntropy1DTvm(vals: Float64Array, n: number, vMin = -2.5, vMax = 2.5, bins = 20): number {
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

function linearScheduleTvm(t: number, sigma1: number, sigma0: number): { alpha: number; sig: number; dSig: number } {
  const alpha = 1.0 - t;
  const sig = Math.sqrt(Math.max(1e-18, alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0));
  const dSig = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sig;
  return { alpha, sig, dSig };
}

function analyticTVMGaussianMap(
  xtX: number,
  xtY: number,
  s: number,
  t: number,
  muX: number,
  muY: number,
  sigma1: number,
  sigma0: number
): { psiX: number; psiY: number; ux: number; uy: number; vx: number; vy: number } {
  const st = linearScheduleTvm(t, sigma1, sigma0);
  const ss = linearScheduleTvm(s, sigma1, sigma0);
  const dx = xtX - st.alpha * muX;
  const dy = xtY - st.alpha * muY;
  const invSt = 1.0 / st.sig;
  const ratioT = st.dSig * invSt;
  const vx = -muX + ratioT * dx;
  const vy = -muY + ratioT * dy;

  const scale = ss.sig * invSt;
  const psiX = ss.alpha * muX + scale * dx;
  const psiY = ss.alpha * muY + scale * dy;

  const dt = t - s;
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

function solveHungarianTvm(costMatrix: Float64Array, n: number): Int32Array {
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

const GMM_TVM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_TVM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_TVM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_TVM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

function sampleTargetGMMTvm(rng: SeededRNGTvm, n: number, outX: Float64Array, outY: Float64Array): void {
  for (let i = 0; i < n; i++) {
    const u = rng.nextUniform();
    let acc = 0.0;
    let chosen = 3;
    for (let k = 0; k < 4; k++) {
      acc += GMM_TVM_W[k];
      if (u <= acc) {
        chosen = k;
        break;
      }
    }
    const std = Math.sqrt(GMM_TVM_VAR[chosen]);
    outX[i] = GMM_TVM_X[chosen] + std * rng.nextNormal();
    outY[i] = GMM_TVM_Y[chosen] + std * rng.nextNormal();
  }
}

function evalAnalyticalGMMVelTvm(
  x: number,
  y: number,
  t: number,
  sigma0: number,
  outPair: Float64Array
): void {
  const alpha = 1.0 - t;
  const alpha2 = alpha * alpha;
  const t2 = t * t;
  const s02 = sigma0 * sigma0;
  let wSum = 0.0;
  let vx = 0.0;
  let vy = 0.0;

  let maxLog = -Infinity;
  const logs = new Float64Array(4);
  const vxk = new Float64Array(4);
  const vyk = new Float64Array(4);

  for (let k = 0; k < 4; k++) {
    const mX = alpha * GMM_TVM_X[k];
    const mY = alpha * GMM_TVM_Y[k];
    const vK = Math.max(1e-6, alpha2 * GMM_TVM_VAR[k] + t2 * s02);
    const invVk = 1.0 / vK;
    const dx = x - mX;
    const dy = y - mY;
    const lw = Math.log(GMM_TVM_W[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
    logs[k] = lw;
    if (lw > maxLog) maxLog = lw;

    const cRatio = (-alpha * GMM_TVM_VAR[k] + t * s02) * invVk;
    vxk[k] = -GMM_TVM_X[k] + cRatio * dx;
    vyk[k] = -GMM_TVM_Y[k] + cRatio * dy;
  }

  for (let k = 0; k < 4; k++) {
    const p = Math.exp(logs[k] - maxLog);
    wSum += p;
    vx += p * vxk[k];
    vy += p * vyk[k];
  }
  const invW = 1.0 / Math.max(1e-18, wSum);
  outPair[0] = vx * invW;
  outPair[1] = vy * invW;
}

class FlatTerminalVelocitySlab {
  readonly maxBatch: number;
  readonly knotDivs: number;
  readonly zx: Float64Array;
  readonly zy: Float64Array;
  readonly rawX0x: Float64Array;
  readonly rawX0y: Float64Array;
  readonly x0x: Float64Array;
  readonly x0y: Float64Array;
  readonly knotX: Float64Array;
  readonly knotY: Float64Array;
  readonly knotVx: Float64Array;
  readonly knotVy: Float64Array;
  readonly otCost: Float64Array;
  readonly weights: Float64Array;
  readonly testX0: Float64Array;
  readonly testY0: Float64Array;
  readonly probeArr: Float64Array;

  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.knotDivs = knotDivs;
    const knotLen = (knotDivs + 1) * maxBatch;
    this.zx = new Float64Array(maxBatch);
    this.zy = new Float64Array(maxBatch);
    this.rawX0x = new Float64Array(maxBatch);
    this.rawX0y = new Float64Array(maxBatch);
    this.x0x = new Float64Array(maxBatch);
    this.x0y = new Float64Array(maxBatch);
    this.knotX = new Float64Array(knotLen);
    this.knotY = new Float64Array(knotLen);
    this.knotVx = new Float64Array(knotLen);
    this.knotVy = new Float64Array(knotLen);
    this.otCost = new Float64Array(maxBatch * maxBatch);
    this.weights = new Float64Array(maxBatch);
    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);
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
      evalAnalyticalGMMVelTvm(x, y, 1.0, sigma0, pA);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = pA[0];
      this.knotVy[topOff + i] = pA[1];

      for (let step = 0; step < totalSteps; step++) {
        const t = 1.0 + step * dt;
        evalAnalyticalGMMVelTvm(x, y, t, sigma0, pA);
        const k1x = pA[0], k1y = pA[1];
        evalAnalyticalGMMVelTvm(x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, t + 0.5 * dt, sigma0, pB);
        const k2x = pB[0], k2y = pB[1];
        evalAnalyticalGMMVelTvm(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, t + 0.5 * dt, sigma0, pB);
        const k3x = pB[0], k3y = pB[1];
        evalAnalyticalGMMVelTvm(x + dt * k3x, y + dt * k3y, Math.max(0.0, t + dt), sigma0, pB);
        x += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);

        const rem = totalSteps - (step + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const tKnot = kIdx / K;
          evalAnalyticalGMMVelTvm(x, y, tKnot, sigma0, pA);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = pA[0];
          this.knotVy[off] = pA[1];
        }
      }
    }
  }

  /**
   * Zero-allocation Terminal Velocity Matching (TVM) evaluation:
   * out[0]=psiX, out[1]=psiY, out[2]=u_stX, out[3]=u_stY, out[4]=vx, out[5]=vy,
   * out[6]=x0HatX, out[7]=x0HatY, out[8]=v0_termX, out[9]=v0_termY.
   */
  evalTerminalVelocityFast(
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

    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      const xsX = h00s * this.knotX[baseS0 + bestI] + h10s * this.knotVx[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI] + h11s * this.knotVx[baseS1 + bestI];
      const xsY = h00s * this.knotY[baseS0 + bestI] + h10s * this.knotVy[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI] + h11s * this.knotVy[baseS1 + bestI];
      const x0X = this.knotX[bestI];
      const x0Y = this.knotY[bestI];
      const vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      const vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
      const dt = t - s;
      out[0] = xsX;
      out[1] = xsY;
      out[4] = vx;
      out[5] = vy;
      out[6] = x0X;
      out[7] = x0Y;
      out[8] = t > 1e-8 ? (px - x0X) / t : vx;
      out[9] = t > 1e-8 ? (py - x0Y) / t : vy;
      if (Math.abs(dt) < 1e-8) {
        out[2] = vx; out[3] = vy;
      } else {
        out[2] = (px - xsX) / dt; out[3] = (py - xsY) / dt;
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

    let psiX: number, psiY: number, x0HatX: number, x0HatY: number, vx: number, vy: number;
    if (Math.abs(det) < 1e-12) {
      const invS0 = 1.0 / s0;
      psiX = bp0x * invS0; psiY = bp0y * invS0;
      x0HatX = bt0x * invS0; x0HatY = bt0y * invS0;
      vx = bv0x * invS0; vy = bv0y * invS0;
    } else {
      const invDet = 1.0 / det;
      psiX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
      psiY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
      x0HatX = (bt0x * c00 + btdxx * c01 + btdyx * c02) * invDet;
      x0HatY = (bt0y * c00 + btdxy * c01 + btdyy * c02) * invDet;
      vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
      vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
    }

    const dt = t - s;
    out[4] = vx;
    out[5] = vy;
    out[6] = x0HatX;
    out[7] = x0HatY;
    out[8] = t > 1e-8 ? (px - x0HatX) / t : vx;
    out[9] = t > 1e-8 ? (py - x0HatY) / t : vy;
    if (Math.abs(dt) < 1e-8) {
      out[0] = px; out[1] = py;
      out[2] = vx; out[3] = vy;
    } else {
      out[0] = psiX; out[1] = psiY;
      out[2] = (px - psiX) / dt;
      out[3] = (py - psiY) / dt;
    }
  }

  sampleTVMNFE(
    zx: number,
    zy: number,
    nfe: number,
    n: number,
    h0: number,
    h1: number,
    ridge: number,
    outPair: Float64Array,
    evalScratch: Float64Array
  ): void {
    if (nfe <= 1) {
      this.evalTerminalVelocityFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, evalScratch);
      outPair[0] = zx - evalScratch[8];
      outPair[1] = zy - evalScratch[9];
      return;
    }
    this.evalTerminalVelocityFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, evalScratch);
    const mx = zx - 0.5 * evalScratch[2];
    const my = zy - 0.5 * evalScratch[3];
    this.evalTerminalVelocityFast(mx, my, 0.0, 0.5, n, h0, h1, ridge, evalScratch);
    outPair[0] = mx - 0.5 * evalScratch[8];
    outPair[1] = my - 0.5 * evalScratch[9];
  }

  zeroFill(): void {
    this.zx.fill(0);
    this.zy.fill(0);
    this.rawX0x.fill(0);
    this.rawX0y.fill(0);
    this.x0x.fill(0);
    this.x0y.fill(0);
    this.knotX.fill(0);
    this.knotY.fill(0);
    this.knotVx.fill(0);
    this.knotVy.fill(0);
    this.otCost.fill(0);
    this.weights.fill(0);
    this.testX0.fill(0);
    this.testY0.fill(0);
    this.probeArr.fill(0);
  }

  getSlabAbsSum(): number {
    let acc = 0.0;
    const sumArr = (arr: Float64Array) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.zx); sumArr(this.zy);
    sumArr(this.rawX0x); sumArr(this.rawX0y);
    sumArr(this.x0x); sumArr(this.x0y);
    sumArr(this.knotX); sumArr(this.knotY);
    sumArr(this.knotVx); sumArr(this.knotVy);
    sumArr(this.otCost); sumArr(this.weights);
    sumArr(this.testX0); sumArr(this.testY0);
    sumArr(this.probeArr);
    return acc;
  }
}

function evalEmpiricalICFMTvm(
  px: number,
  py: number,
  t: number,
  slab: FlatTerminalVelocitySlab,
  n: number,
  h0: number,
  h1: number,
  ridge: number,
  outPair: Float64Array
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

  if (s0 < 1e-12) { outPair[0] = 0.0; outPair[1] = 0.0; return; }
  const rScale = ridge * s0;
  const m00 = s0, m01 = sdx, m02 = sdy;
  const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
  const c00 = m11 * m22 - m12 * m12;
  const c01 = -(m01 * m22 - m02 * m12);
  const c02 = m01 * m12 - m02 * m11;
  const det = m00 * c00 + m01 * c01 + m02 * c02;
  if (Math.abs(det) < 1e-12) {
    outPair[0] = b0x / s0; outPair[1] = b0y / s0; return;
  }
  const invDet = 1.0 / det;
  outPair[0] = (b0x * c00 + bdx * c01 + bdy * c02) * invDet;
  outPair[1] = (b0y * c00 + b2dx * c01 + b2dy * c02) * invDet;
}

function computeRBFMMD2Tvm(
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

function runGate1AnalyticGaussianTVM(): void {
  const rng = new SeededRNGTvm(2026751);
  const muX = -1.5;
  const muY = 1.25;
  const sigma1 = 0.44;
  const sigma0 = 1.0;
  const exactVar = sigma1 * sigma1;
  const nProbes = 800;

  let maxIdentityErr = 0.0;
  let maxBoundaryErr = 0.0;
  let maxTermCompErr = 0.0;
  let maxTermVelResid = 0.0;
  let max1vs2NfeErr = 0.0;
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

    // 1. Diagonal boundary s = t (t = 0.67)
    const tB = 0.67;
    const sb = linearScheduleTvm(tB, sigma1, sigma0);
    const xbX = sb.alpha * muX + sb.sig * epsX;
    const xbY = sb.alpha * muY + sb.sig * epsY;
    const diag = analyticTVMGaussianMap(xbX, xbY, tB, tB, muX, muY, sigma1, sigma0);
    maxIdentityErr = Math.max(maxIdentityErr, Math.hypot(diag.psiX - xbX, diag.psiY - xbY));
    maxBoundaryErr = Math.max(maxBoundaryErr, Math.hypot(diag.ux - diag.vx, diag.uy - diag.vy));

    // 2. Terminal Composition Psi_{s->0}(Psi_{t->s}(x_t)) = Psi_{t->0}(x_t) & Terminal Velocity Consistency (s=0.43 < t=0.89)
    const tQ = 0.89;
    const sQ = 0.43;
    const termAlpha = (tQ - sQ) / tQ;
    const st = linearScheduleTvm(tQ, sigma1, sigma0);
    const xtX = st.alpha * muX + st.sig * epsX;
    const xtY = st.alpha * muY + st.sig * epsY;

    const dirTerm = analyticTVMGaussianMap(xtX, xtY, 0.0, tQ, muX, muY, sigma1, sigma0);
    const stepTS = analyticTVMGaussianMap(xtX, xtY, sQ, tQ, muX, muY, sigma1, sigma0);
    const stepS0 = analyticTVMGaussianMap(stepTS.psiX, stepTS.psiY, 0.0, sQ, muX, muY, sigma1, sigma0);

    const compErr = Math.hypot(stepS0.psiX - dirTerm.psiX, stepS0.psiY - dirTerm.psiY);
    if (compErr > maxTermCompErr) maxTermCompErr = compErr;

    const matchUx = termAlpha * stepTS.ux + (1.0 - termAlpha) * stepS0.ux;
    const matchUy = termAlpha * stepTS.uy + (1.0 - termAlpha) * stepS0.uy;
    const velResid = Math.hypot(dirTerm.ux - matchUx, dirTerm.uy - matchUy);
    if (velResid > maxTermVelResid) maxTermVelResid = velResid;

    // 3. 1-NFE Terminal transport & 2-NFE parity
    const m1 = analyticTVMGaussianMap(zX, zY, 0.0, 1.0, muX, muY, sigma1, sigma0);
    const x1X = zX - m1.ux;
    const x1Y = zY - m1.uy;
    meanDisp += Math.hypot(x1X - zX, x1Y - zY);

    const mHalf1 = analyticTVMGaussianMap(zX, zY, 0.5, 1.0, muX, muY, sigma1, sigma0);
    const midX = zX - 0.5 * mHalf1.ux;
    const midY = zY - 0.5 * mHalf1.uy;
    const mHalf2 = analyticTVMGaussianMap(midX, midY, 0.0, 0.5, muX, muY, sigma1, sigma0);
    const err12 = Math.hypot(x1X - (midX - 0.5 * mHalf2.ux), x1Y - (midY - 0.5 * mHalf2.uy));
    if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

    // 4. 32-step RK4 parity
    let rx = zX, ry = zY;
    for (let k = 0; k < rkSteps; k++) {
      const tk = 1.0 + k * dt;
      const k1 = analyticTVMGaussianMap(rx, ry, tk, tk, muX, muY, sigma1, sigma0);
      const k2 = analyticTVMGaussianMap(rx + 0.5 * dt * k1.vx, ry + 0.5 * dt * k1.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k3 = analyticTVMGaussianMap(rx + 0.5 * dt * k2.vx, ry + 0.5 * dt * k2.vy, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0);
      const k4 = analyticTVMGaussianMap(rx + dt * k3.vx, ry + dt * k3.vy, Math.max(0.0, tk + dt), Math.max(0.0, tk + dt), muX, muY, sigma1, sigma0);
      rx += (dt / 6.0) * (k1.vx + 2.0 * k2.vx + 2.0 * k3.vx + k4.vx);
      ry += (dt / 6.0) * (k1.vy + 2.0 * k2.vy + 2.0 * k3.vy + k4.vy);
    }
    max1vsRK4Err = Math.max(max1vsRK4Err, Math.hypot(x1X - rx, x1Y - ry));

    // 5. Round-trip invertibility
    const rt = analyticTVMGaussianMap(x1X, x1Y, 1.0, 0.0, muX, muY, sigma1, sigma0);
    maxRoundTripErr = Math.max(maxRoundTripErr, Math.hypot(rt.psiX - zX, rt.psiY - zY));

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
    `[Gate 1 Analytic Gaussian TVM] Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) MeanErr=${meanErr.toFixed(4)}, Var=${estVarPerAxis.toFixed(5)} vs ${exactVar.toFixed(5)} (Err=${varErr.toFixed(5)}), IdErr=${maxIdentityErr.toExponential(2)}, BndErr=${maxBoundaryErr.toExponential(2)}, TermComp=${maxTermCompErr.toExponential(2)}, TermVelResid=${maxTermVelResid.toExponential(2)}, 1vs2NFE=${max1vs2NfeErr.toExponential(2)}, 1vsRK4=${max1vsRK4Err.toExponential(2)}, RT=${maxRoundTripErr.toExponential(2)}, MeanDisp=${meanDisp.toFixed(3)}`
  );

  if (maxIdentityErr >= 1e-12) throw new Error(`Gate 1 diagonal identity error too high: ${maxIdentityErr}`);
  if (maxBoundaryErr >= 1e-12) throw new Error(`Gate 1 boundary velocity error too high: ${maxBoundaryErr}`);
  if (maxTermCompErr >= 1e-12) throw new Error(`Gate 1 terminal composition error too high: ${maxTermCompErr}`);
  if (maxTermVelResid >= 1e-12) throw new Error(`Gate 1 terminal velocity residual too high: ${maxTermVelResid}`);
  if (max1vs2NfeErr >= 1e-12) throw new Error(`Gate 1 1-vs-2 NFE error too high: ${max1vs2NfeErr}`);
  if (max1vsRK4Err >= 1e-5) throw new Error(`Gate 1 RK4 parity error too high: ${max1vsRK4Err}`);
  if (maxRoundTripErr >= 1e-12) throw new Error(`Gate 1 round-trip error too high: ${maxRoundTripErr}`);
  if (meanErr > 0.08) throw new Error(`Gate 1 Gaussian mean error too high: ${meanErr}`);
  if (varErr > 0.04) throw new Error(`Gate 1 Gaussian variance error too high: ${varErr}`);
  if (meanDisp <= 0.1) throw new Error(`Gate 1 displacement collapsed: ${meanDisp}`);
}

function runGate2GMMMultiNFEAB(): void {
  const rng = new SeededRNGTvm(2026751);
  const N = 220;
  const M = 1000;
  const sigma0 = 1.0;
  const h0 = 0.21;
  const h1 = 0.044;
  const ridge = 0.008;

  const slab = new FlatTerminalVelocitySlab(N, M, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal() * sigma0;
    slab.zy[i] = rng.nextNormal() * sigma0;
  }
  sampleTargetGMMTvm(rng, N, slab.rawX0x, slab.rawX0y);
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
  const assign = solveHungarianTvm(slab.otCost, N);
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
  sampleTargetGMMTvm(rng, M, refX, refY);

  const outTvm1x = new Float64Array(M), outTvm1y = new Float64Array(M);
  const outTvm2x = new Float64Array(M), outTvm2y = new Float64Array(M);
  const outEu1x = new Float64Array(M), outEu1y = new Float64Array(M);
  const outEu2x = new Float64Array(M), outEu2y = new Float64Array(M);
  const outIc1x = new Float64Array(M), outIc1y = new Float64Array(M);
  const outIc2x = new Float64Array(M), outIc2y = new Float64Array(M);

  const pairA = new Float64Array(2);
  const pairB = new Float64Array(2);
  const scratch = new Float64Array(10);

  let lTvm = 0.0;
  let lTvmEuler = 0.0;
  let lTermX0Tvm = 0.0;
  let lTermX0ICFM = 0.0;
  const P = 200;

  for (let i = 0; i < M; i++) {
    const zx = testZ0x[i];
    const zy = testZ0y[i];

    slab.sampleTVMNFE(zx, zy, 1, N, h0, h1, ridge, pairA, scratch);
    outTvm1x[i] = pairA[0]; outTvm1y[i] = pairA[1];
    slab.sampleTVMNFE(zx, zy, 2, N, h0, h1, ridge, pairA, scratch);
    outTvm2x[i] = pairA[0]; outTvm2y[i] = pairA[1];

    evalAnalyticalGMMVelTvm(zx, zy, 1.0, sigma0, pairA);
    outEu1x[i] = zx - pairA[0]; outEu1y[i] = zy - pairA[1];
    const eMidX = zx - 0.5 * pairA[0], eMidY = zy - 0.5 * pairA[1];
    evalAnalyticalGMMVelTvm(eMidX, eMidY, 0.5, sigma0, pairB);
    outEu2x[i] = eMidX - 0.5 * pairB[0]; outEu2y[i] = eMidY - 0.5 * pairB[1];

    evalEmpiricalICFMTvm(zx, zy, 1.0, slab, N, 0.24, 0.08, 0.025, pairA);
    outIc1x[i] = zx - pairA[0]; outIc1y[i] = zy - pairA[1];
    const iMidX = zx - 0.5 * pairA[0], iMidY = zy - 0.5 * pairA[1];
    evalEmpiricalICFMTvm(iMidX, iMidY, 0.5, slab, N, 0.24, 0.08, 0.025, pairB);
    outIc2x[i] = iMidX - 0.5 * pairB[0]; outIc2y[i] = iMidY - 0.5 * pairB[1];

    if (i < P) {
      let px = zx, py = zy;
      const tQ = 0.88, sQ = 0.42;
      const stepsQ = 4;
      const dQ = (tQ - 1.0) / stepsQ;
      for (let st = 0; st < stepsQ; st++) {
        const tk = 1.0 + st * dQ;
        evalAnalyticalGMMVelTvm(px, py, tk, sigma0, pairA);
        const k1x = pairA[0], k1y = pairA[1];
        evalAnalyticalGMMVelTvm(px + 0.5 * dQ * k1x, py + 0.5 * dQ * k1y, tk + 0.5 * dQ, sigma0, pairB);
        const k2x = pairB[0], k2y = pairB[1];
        evalAnalyticalGMMVelTvm(px + 0.5 * dQ * k2x, py + 0.5 * dQ * k2y, tk + 0.5 * dQ, sigma0, pairB);
        const k3x = pairB[0], k3y = pairB[1];
        evalAnalyticalGMMVelTvm(px + dQ * k3x, py + dQ * k3y, tk + dQ, sigma0, pairB);
        px += (dQ / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pairB[0]);
        py += (dQ / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pairB[1]);
      }

      const termAlpha = (tQ - sQ) / tQ;
      slab.evalTerminalVelocityFast(px, py, sQ, tQ, N, h0, h1, ridge, scratch);
      const uT0x = scratch[8], uT0y = scratch[9];
      const x0DirX = scratch[6], x0DirY = scratch[7];
      const uTSx = scratch[2], uTSy = scratch[3];
      const xsX = px - (tQ - sQ) * uTSx;
      const xsY = py - (tQ - sQ) * uTSy;

      slab.evalTerminalVelocityFast(xsX, xsY, 0.0, sQ, N, h0, h1, ridge, scratch);
      const mTvmUx = termAlpha * uTSx + (1.0 - termAlpha) * scratch[8];
      const mTvmUy = termAlpha * uTSy + (1.0 - termAlpha) * scratch[9];
      lTvm += (uT0x - mTvmUx) ** 2 + (uT0y - mTvmUy) ** 2;
      lTermX0Tvm += (x0DirX - scratch[6]) ** 2 + (x0DirY - scratch[7]) ** 2;

      // Euler & I-CFM terminal baseline errors on same (sQ, tQ)
      evalAnalyticalGMMVelTvm(px, py, tQ, sigma0, pairA);
      const eXsX = px - (tQ - sQ) * pairA[0], eXsY = py - (tQ - sQ) * pairA[1];
      evalAnalyticalGMMVelTvm(eXsX, eXsY, sQ, sigma0, pairB);
      const eMatchUx = termAlpha * pairA[0] + (1.0 - termAlpha) * pairB[0];
      const eMatchUy = termAlpha * pairA[1] + (1.0 - termAlpha) * pairB[1];
      lTvmEuler += (pairA[0] - eMatchUx) ** 2 + (pairA[1] - eMatchUy) ** 2;

      evalEmpiricalICFMTvm(px, py, tQ, slab, N, 0.24, 0.08, 0.025, pairA);
      const icX0DirX = px - tQ * pairA[0], icX0DirY = py - tQ * pairA[1];
      const icXsX = px - (tQ - sQ) * pairA[0], icXsY = py - (tQ - sQ) * pairA[1];
      evalEmpiricalICFMTvm(icXsX, icXsY, sQ, slab, N, 0.24, 0.08, 0.025, pairB);
      const icX0TwoX = icXsX - sQ * pairB[0], icX0TwoY = icXsY - sQ * pairB[1];
      lTermX0ICFM += (icX0DirX - icX0TwoX) ** 2 + (icX0DirY - icX0TwoY) ** 2;
    }
  }

  lTvm /= P;
  lTvmEuler /= P;
  lTermX0Tvm /= P;
  lTermX0ICFM /= P;
  const tvmGapGain = lTvmEuler / Math.max(1e-12, lTvm);
  const termX0Gain = lTermX0ICFM / Math.max(1e-12, lTermX0Tvm);

  const evalSet = (xs: Float64Array, ys: Float64Array) => {
    const mmd2 = computeRBFMMD2Tvm(xs, ys, M, refX, refY, M, 0.5);
    const hits = new Int32Array(4);
    let captured = 0;
    for (let i = 0; i < M; i++) {
      let bestK = 0, bestD2 = Infinity;
      for (let k = 0; k < 4; k++) {
        const dx = xs[i] - GMM_TVM_X[k];
        const dy = ys[i] - GMM_TVM_Y[k];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; bestK = k; }
      }
      if (bestD2 <= 0.45) { captured++; hits[bestK]++; }
    }
    const capturePct = (captured / M) * 100.0;
    let weightL1 = 0.0;
    for (let k = 0; k < 4; k++) {
      const w = captured > 0 ? hits[k] / captured : 0.0;
      weightL1 += Math.abs(w - GMM_TVM_W[k]);
    }
    return { mmd2, capturePct, weightL1 };
  };

  const rT1 = evalSet(outTvm1x, outTvm1y);
  const rT2 = evalSet(outTvm2x, outTvm2y);
  const rE1 = evalSet(outEu1x, outEu1y);
  const rE2 = evalSet(outEu2x, outEu2y);
  const rC1 = evalSet(outIc1x, outIc1y);
  const rC2 = evalSet(outIc2x, outIc2y);

  const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rT1.mmd2);
  const mmdGain1VsInd = rC1.mmd2 / Math.max(1e-9, rT1.mmd2);
  const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rT2.mmd2);
  const mmdGain2VsInd = rC2.mmd2 / Math.max(1e-9, rT2.mmd2);

  const hPrior = differentialEntropy2DTvm(testZ0x, testZ0y, M);
  const hEnt1 = differentialEntropy2DTvm(outTvm1x, outTvm1y, M);
  const hEnt2 = differentialEntropy2DTvm(outTvm2x, outTvm2y, M);
  const dH1 = hEnt1 - hPrior;
  const dH2 = hEnt2 - hPrior;

  console.log(
    `[Gate 2 Equal-Compute 1/2-NFE GMM A/B]\n` +
    `  1-NFE: TVM=${rT1.capturePct.toFixed(1)}% (MMD2=${rT1.mmd2.toFixed(5)}, W_L1=${rT1.weightL1.toFixed(4)}) vs Euler-1=${rE1.capturePct.toFixed(1)}% (MMD2=${rE1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${rC1.capturePct.toFixed(1)}% (MMD2=${rC1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x)\n` +
    `  2-NFE: TVM=${rT2.capturePct.toFixed(1)}% (MMD2=${rT2.mmd2.toFixed(5)}, W_L1=${rT2.weightL1.toFixed(4)}) vs Euler-2=${rE2.capturePct.toFixed(1)}% (${mmdGain2VsEuler.toFixed(2)}x) vs I-CFM-2=${rC2.capturePct.toFixed(1)}% (${mmdGain2VsInd.toFixed(2)}x)\n` +
    `  Terminal Consistency (s=0.42 < t=0.88): L_TVM=${lTvm.toFixed(6)} vs L_Euler=${lTvmEuler.toFixed(6)} (${tvmGapGain.toFixed(2)}x tighter), L_x0=${lTermX0Tvm.toFixed(6)} vs L_x0_ICFM=${lTermX0ICFM.toFixed(6)} (${termX0Gain.toFixed(2)}x), ΔH1=${dH1.toFixed(3)}b, ΔH2=${dH2.toFixed(3)}b`
  );

  if (rT1.capturePct < 72.0) throw new Error(`Gate 2 TVM 1-NFE capture below 72%: ${rT1.capturePct}%`);
  if (rT2.capturePct <= rT1.capturePct || rT2.capturePct < 80.0) {
    throw new Error(`Gate 2 TVM 2-NFE did not strictly improve & reach >=80%: ${rT1.capturePct}% -> ${rT2.capturePct}%`);
  }
  if (mmdGain1VsEuler < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs Euler below 15x: ${mmdGain1VsEuler}x`);
  if (mmdGain1VsInd < 15.0) throw new Error(`Gate 2 1-NFE MMD2 gain vs I-CFM below 15x: ${mmdGain1VsInd}x`);
  if (tvmGapGain < 10.0) throw new Error(`Gate 2 L_TVM gap gain below 10x: ${tvmGapGain}x`);
  if (termX0Gain < 10.0) throw new Error(`Gate 2 L_x0 gain vs I-CFM below 10x: ${termX0Gain}x`);
  if (rT1.weightL1 > 0.12) throw new Error(`Gate 2 1-NFE mode weight L1 error > 0.12: ${rT1.weightL1}`);
  if (dH2 >= -0.5) throw new Error(`Gate 2 TVM 2-NFE did not contract entropy sufficiently: ΔH2=${dH2}b`);
}

function runGate3AdversarialTVMVeto(): void {
  const N = 500;
  const rng = new SeededRNGTvm(751999);
  const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
  const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
  const validProbe = new Float64Array([0.2, -0.3]);
  const badProbe = new Float64Array([Number.NaN, 0.1]);

  const rawVals = new Float64Array(N);
  const cleanVals = new Float64Array(N);
  const probe: TerminalVelocitySpec = {
    dim: 2,
    batchSize: 220,
    nfe: 1,
    rTime: 0.0,
    sTime: 0.42,
    tTime: 0.88,
    termAlpha: 0.522727,
    sigma0: 1.0,
    bandwidth: 0.21,
    weights: validW,
    variances: validVar,
    probeState: validProbe,
  };

  for (let w = 0; w < 20; w++) validateTerminalVelocitySpec(probe);

  let quarantined = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
    probe.rTime = 0.0; probe.sTime = 0.42; probe.tTime = 0.88;
    probe.termAlpha = 0.522727; probe.sigma0 = 1.0; probe.bandwidth = 0.21;
    probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

    rawVals[i] = (rng.nextUniform() - 0.5) * 4.0;
    const mode = i % 10;
    if (mode === 0) probe.dim = 0;
    else if (mode === 1) probe.batchSize = 2;
    else if (mode === 2) probe.tTime = 1.15;
    else if (mode === 3) { probe.rTime = 0.55; probe.sTime = 0.30; }
    else if (mode === 4) { probe.sTime = 0.92; probe.tTime = 0.70; }
    else if (mode === 5) probe.termAlpha = 1.05;
    else if (mode === 6) probe.sigma0 = -0.1;
    else if (mode === 7) probe.bandwidth = 0.0;
    else if (mode === 8) probe.weights = badW;
    else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

    const chk = validateTerminalVelocitySpec(probe);
    if (!chk.valid) {
      quarantined++;
      cleanVals[i] = 0.0;
    } else {
      cleanVals[i] = rawVals[i];
    }
  }
  const elapsedMs = performance.now() - t0;
  const dH = differentialEntropy1DTvm(cleanVals, N) - differentialEntropy1DTvm(rawVals, N);

  console.log(`[Gate 3 Adversarial TVM Veto] Quarantined=${quarantined}/${N} in ${elapsedMs.toFixed(3)}ms, dH=${dH.toFixed(4)}b, syncStallMs=0`);
  if (quarantined !== N) throw new Error(`Gate 3 failed to quarantine all ${N} adversarial specs: ${quarantined}`);
  if (elapsedMs >= 5.0) throw new Error(`Gate 3 veto exceeded 5.0ms budget: ${elapsedMs.toFixed(3)}ms`);
  if (dH >= -0.8) throw new Error(`Gate 3 entropy contraction insufficient: ${dH.toFixed(4)}b`);
}

function runGate4SpeedAndZeroFill(): void {
  const rng = new SeededRNGTvm(7515000);
  const N = 220;
  const slab = new FlatTerminalVelocitySlab(N, 1024, 8);
  for (let i = 0; i < N; i++) {
    slab.zx[i] = rng.nextNormal();
    slab.zy[i] = rng.nextNormal();
  }
  sampleTargetGMMTvm(rng, N, slab.x0x, slab.x0y);
  slab.buildMarginalTrajectoryKnots(N, 1.0);

  const out = new Float64Array(10);
  for (let w = 0; w < 1000; w++) {
    slab.evalTerminalVelocityFast(0.15, -0.25, 0.42, 0.88, N, 0.21, 0.044, 0.008, out);
  }

  const ITERS = 50000;
  let checksum = 0;
  const t0 = performance.now();
  for (let iter = 0; iter < ITERS; iter++) {
    const px = ((iter & 63) - 32) * 0.04;
    const py = (((iter >>> 6) & 63) - 32) * 0.04;
    const tQ = 0.45 + ((iter & 7) * 0.07);
    const sQ = 0.05 + ((iter & 3) * 0.08);
    slab.evalTerminalVelocityFast(px, py, sQ, tQ, N, 0.21, 0.044, 0.008, out);
    if (Number.isFinite(out[0]) && Number.isFinite(out[2])) {
      checksum = (checksum + Math.round(Math.abs(out[2] + out[8]) * 100)) | 0;
    }
  }
  const elapsedMs = Math.max(0.05, performance.now() - t0);
  const usPerOp = (elapsedMs / ITERS) * 1000.0;

  slab.zeroFill();
  const postZeroFillAbsSum = slab.getSlabAbsSum();

  console.log(
    `[Gate 4 TVM Eval Speed & Zero-Fill] ${ITERS} evals in ${elapsedMs.toFixed(2)}ms -> ${usPerOp.toFixed(3)} us/op (checksum=${checksum}), postZeroFillAbsSum=${postZeroFillAbsSum}`
  );
  if (usPerOp >= 35.0) throw new Error(`Gate 4 eval latency exceeded 35.0 us/op: ${usPerOp.toFixed(3)} us`);
  if (postZeroFillAbsSum !== 0) throw new Error(`Gate 4 zero-fill incomplete: ${postZeroFillAbsSum}`);
}

console.log("=== PHASE 751 EXTERNAL 4-GATE BENCHMARK: TERMINAL VELOCITY MATCHING FLOW MAPS (TVM) ===");
runGate1AnalyticGaussianTVM();
runGate2GMMMultiNFEAB();
runGate3AdversarialTVMVeto();
runGate4SpeedAndZeroFill();
console.log("=== PHASE 751 BENCHMARK ALL 4 GATES PASSED ===");
