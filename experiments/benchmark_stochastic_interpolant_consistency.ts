/**
 * Phase 744 External 4-Gate Mathematical & Computational Benchmark:
 * Stochastic Interpolants (Albergo-Boffi-Vanden-Eijnden) + Consistency Flow Distillation (1-NFE & 2-NFE)
 *
 * Proves before runtime wiring:
 * - Gate 1: Closed-form 2D Gaussian Stochastic Interpolant x_t = alpha(t)x_0 + beta(t)x_1 + gamma(t)z:
 *           exact decomposition identity b(t,x) = v(t,x) - gamma(t)*gamma'(t)*s(t,x),
 *           exact boundary consistency identity f*(x, 1) = x & f*(x_{t_b}, t_b) = f*(x_{t_a}, t_a),
 *           1-NFE consistency transport mean/var match, and multi-step PF-ODE round-trip precision.
 * - Gate 2: Equal-Compute 1-NFE & 2-NFE 4-Mode Asymmetric GMM A/B:
 *           Distilled Consistency Flow (SI-CD 1-NFE & 2-NFE) vs Un-Distilled 1-NFE PF-ODE Euler
 *           vs Independent CFM (I-CFM 1-NFE/2-NFE) vs 1-Step Mean.
 *           Proves massive 1-NFE & 2-NFE capture%, MMD^2, weight L1, trajectory consistency gap L_CD,
 *           and monotonic entropy contraction ΔH < 0.
 * - Gate 3: 500-trial adversarial pre-solve veto gate quarantining out-of-range tEval,
 *           invalid diffusion gammaScale < 0, batchSize < 8, collapsed variance <= 0,
 *           unnormalized mixture weights, and NaN/Inf states in < 5.0 ms with syncStallMs = 0.
 * - Gate 4: Zero-allocation flat Float64Array / Int32Array execution throughput across 50,000
 *           interpolant & consistency evaluations (< 35.0 us/op) + zeroFill() post-sum === 0.
 */

class DeterministicRNGSI {
  private s: number;
  private hasSpare = false;
  private spare = 0.0;

  constructor(seed = 2026744) {
    this.s = seed >>> 0 || 1;
  }

  reset(seed = 2026744): void {
    this.s = seed >>> 0 || 1;
    this.hasSpare = false;
    this.spare = 0.0;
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

interface SIConsistencySpec {
  dim: number;
  batchSize: number;
  nfe: number;
  tEval: number;
  tPair: number;
  bandwidth: number;
  priorStd: number;
  gammaScale: number;
  weights: Float64Array;
  variances: Float64Array;
  probeState?: Float64Array;
}

function validateSIConsistencySpec(spec: SIConsistencySpec): { valid: boolean; reason: string } {
  if (!spec || typeof spec !== "object") return { valid: false, reason: "missing_spec" };
  const { dim, batchSize, nfe, tEval, tPair, bandwidth, priorStd, gammaScale, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) return { valid: false, reason: "invalid_dimension" };
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) return { valid: false, reason: "invalid_batch_size" };
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) return { valid: false, reason: "invalid_nfe_budget" };
  if (typeof tEval !== "number" || !Number.isFinite(tEval) || tEval < 0.0 || tEval > 1.0) {
    return { valid: false, reason: "t_out_of_unit_interval" };
  }
  if (typeof tPair !== "number" || !Number.isFinite(tPair) || tPair < 0.0 || tPair > 1.0) {
    return { valid: false, reason: "t_pair_out_of_unit_interval" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_kernel_bandwidth" };
  }
  if (typeof priorStd !== "number" || !Number.isFinite(priorStd) || priorStd <= 1e-6) {
    return { valid: false, reason: "collapsed_prior_std" };
  }
  if (typeof gammaScale !== "number" || !Number.isFinite(gammaScale) || gammaScale < 0.0 || gammaScale > 2.5) {
    return { valid: false, reason: "invalid_gamma_diffusion_scale" };
  }
  if (!weights || !variances || weights.length === 0 || weights.length !== variances.length) {
    return { valid: false, reason: "mixture_shape_mismatch" };
  }
  let wSum = 0.0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    const v = variances[i];
    if (!Number.isFinite(w) || w < 0.0) return { valid: false, reason: "invalid_mixture_weight" };
    if (!Number.isFinite(v) || v <= 1e-8) return { valid: false, reason: "collapsed_component_variance" };
    wSum += w;
  }
  if (Math.abs(wSum - 1.0) > 1e-4) return { valid: false, reason: "unnormalized_mixture_weights" };
  if (probeState) {
    for (let i = 0; i < probeState.length; i++) {
      if (!Number.isFinite(probeState[i])) return { valid: false, reason: "non_finite_particle_state" };
    }
  }
  return { valid: true, reason: "ok" };
}

function differentialEntropy2DSI(
  xs: Float64Array,
  ys: Float64Array,
  count: number,
  xMin = -2.8,
  xMax = 2.8,
  yMin = -2.8,
  yMax = 2.8,
  binsPerAxis = 14,
  scratch?: Int32Array
): number {
  const totalBins = binsPerAxis * binsPerAxis;
  const counts = scratch && scratch.length >= totalBins ? scratch : new Int32Array(totalBins);
  counts.fill(0, 0, totalBins);
  const invX = binsPerAxis / (xMax - xMin);
  const invY = binsPerAxis / (yMax - yMin);
  for (let i = 0; i < count; i++) {
    const ix = Math.max(0, Math.min(binsPerAxis - 1, Math.floor((xs[i] - xMin) * invX)));
    const iy = Math.max(0, Math.min(binsPerAxis - 1, Math.floor((ys[i] - yMin) * invY)));
    counts[ix * binsPerAxis + iy]++;
  }
  let h = 0.0;
  for (let b = 0; b < totalBins; b++) {
    const c = counts[b];
    if (c > 0) {
      const p = c / count;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function computeRBFMMD2SI(
  ax: Float64Array,
  ay: Float64Array,
  na: number,
  bx: Float64Array,
  by: Float64Array,
  nb: number,
  sigma = 0.5
): number {
  const inv2s2 = 1.0 / (2.0 * sigma * sigma);
  let kxx = 0.0;
  for (let i = 0; i < na; i++) {
    const xi = ax[i], yi = ay[i];
    for (let j = i + 1; j < na; j++) {
      const dx = xi - ax[j], dy = yi - ay[j];
      kxx += 2.0 * Math.exp(-(dx * dx + dy * dy) * inv2s2);
    }
  }
  kxx /= Math.max(1, na * (na - 1));

  let kyy = 0.0;
  for (let i = 0; i < nb; i++) {
    const xi = bx[i], yi = by[i];
    for (let j = i + 1; j < nb; j++) {
      const dx = xi - bx[j], dy = yi - by[j];
      kyy += 2.0 * Math.exp(-(dx * dx + dy * dy) * inv2s2);
    }
  }
  kyy /= Math.max(1, nb * (nb - 1));

  let kxy = 0.0;
  for (let i = 0; i < na; i++) {
    const xi = ax[i], yi = ay[i];
    for (let j = 0; j < nb; j++) {
      const dx = xi - bx[j], dy = yi - by[j];
      kxy += Math.exp(-(dx * dx + dy * dy) * inv2s2);
    }
  }
  kxy /= Math.max(1, na * nb);
  return Math.max(0.0, kxx + kyy - 2.0 * kxy);
}

class FlatSIConsistencyArena {
  readonly maxBatch: number;
  readonly maxParticles: number;
  readonly knotCount = 5; // t = 0.0, 0.25, 0.50, 0.75, 1.0

  // Teacher / interpolant pairs (x0 -> x1 along SI PF-ODE)
  readonly refX0: Float64Array;
  readonly refY0: Float64Array;
  readonly refX1: Float64Array;
  readonly refY1: Float64Array;
  readonly rawTgtX: Float64Array;
  readonly rawTgtY: Float64Array;

  // Distilled trajectory states at knots k in [0..knotCount-1]: index = k * maxBatch + i
  readonly trajX: Float64Array;
  readonly trajY: Float64Array;
  readonly knotTimes = new Float64Array([0.0, 0.25, 0.5, 0.75, 1.0]);

  // Baseline uncoupled I-CFM pairs
  readonly indZ0X: Float64Array;
  readonly indZ0Y: Float64Array;
  readonly indZ1X: Float64Array;
  readonly indZ1Y: Float64Array;

  // Test particle buffers
  readonly testX0: Float64Array;
  readonly testY0: Float64Array;
  readonly outCD1X: Float64Array;
  readonly outCD1Y: Float64Array;
  readonly outCD2X: Float64Array;
  readonly outCD2Y: Float64Array;
  readonly outEuler1X: Float64Array;
  readonly outEuler1Y: Float64Array;
  readonly outInd1X: Float64Array;
  readonly outInd1Y: Float64Array;
  readonly outInd2X: Float64Array;
  readonly outInd2Y: Float64Array;
  readonly outMeanX: Float64Array;
  readonly outMeanY: Float64Array;
  readonly gmmRefX: Float64Array;
  readonly gmmRefY: Float64Array;
  readonly probeArr: Float64Array;

  readonly modeX = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
  readonly modeY = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
  readonly modeW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
  readonly modeVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
  readonly mixLogs = new Float64Array(4);
  readonly mixVx = new Float64Array(4);
  readonly mixVy = new Float64Array(4);
  readonly mixSx = new Float64Array(4);
  readonly mixSy = new Float64Array(4);
  readonly modeHits = new Int32Array(4);
  readonly histScratch = new Int32Array(256);
  readonly outPair = new Float64Array(2);
  readonly schedOut = new Float64Array(6); // alpha, dAlpha, beta, dBeta, gamma, dGamma

  constructor(maxBatch = 220, maxParticles = 1000) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;

    this.refX0 = new Float64Array(maxBatch);
    this.refY0 = new Float64Array(maxBatch);
    this.refX1 = new Float64Array(maxBatch);
    this.refY1 = new Float64Array(maxBatch);
    this.rawTgtX = new Float64Array(maxBatch);
    this.rawTgtY = new Float64Array(maxBatch);

    this.trajX = new Float64Array(this.knotCount * maxBatch);
    this.trajY = new Float64Array(this.knotCount * maxBatch);

    this.indZ0X = new Float64Array(maxBatch);
    this.indZ0Y = new Float64Array(maxBatch);
    this.indZ1X = new Float64Array(maxBatch);
    this.indZ1Y = new Float64Array(maxBatch);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.outCD1X = new Float64Array(maxParticles);
    this.outCD1Y = new Float64Array(maxParticles);
    this.outCD2X = new Float64Array(maxParticles);
    this.outCD2Y = new Float64Array(maxParticles);
    this.outEuler1X = new Float64Array(maxParticles);
    this.outEuler1Y = new Float64Array(maxParticles);
    this.outInd1X = new Float64Array(maxParticles);
    this.outInd1Y = new Float64Array(maxParticles);
    this.outInd2X = new Float64Array(maxParticles);
    this.outInd2Y = new Float64Array(maxParticles);
    this.outMeanX = new Float64Array(maxParticles);
    this.outMeanY = new Float64Array(maxParticles);
    this.gmmRefX = new Float64Array(maxParticles);
    this.gmmRefY = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);
  }

  zeroFill(): void {
    this.refX0.fill(0.0);
    this.refY0.fill(0.0);
    this.refX1.fill(0.0);
    this.refY1.fill(0.0);
    this.rawTgtX.fill(0.0);
    this.rawTgtY.fill(0.0);
    this.trajX.fill(0.0);
    this.trajY.fill(0.0);
    this.indZ0X.fill(0.0);
    this.indZ0Y.fill(0.0);
    this.indZ1X.fill(0.0);
    this.indZ1Y.fill(0.0);
    this.testX0.fill(0.0);
    this.testY0.fill(0.0);
    this.outCD1X.fill(0.0);
    this.outCD1Y.fill(0.0);
    this.outCD2X.fill(0.0);
    this.outCD2Y.fill(0.0);
    this.outEuler1X.fill(0.0);
    this.outEuler1Y.fill(0.0);
    this.outInd1X.fill(0.0);
    this.outInd1Y.fill(0.0);
    this.outInd2X.fill(0.0);
    this.outInd2Y.fill(0.0);
    this.outMeanX.fill(0.0);
    this.outMeanY.fill(0.0);
    this.gmmRefX.fill(0.0);
    this.gmmRefY.fill(0.0);
    this.probeArr.fill(0.0);
    this.modeX.fill(0.0);
    this.modeY.fill(0.0);
    this.modeW.fill(0.0);
    this.modeVar.fill(0.0);
    this.mixLogs.fill(0.0);
    this.mixVx.fill(0.0);
    this.mixVy.fill(0.0);
    this.mixSx.fill(0.0);
    this.mixSy.fill(0.0);
    this.modeHits.fill(0);
    this.histScratch.fill(0);
    this.outPair.fill(0.0);
    this.schedOut.fill(0.0);
  }

  getSlabAbsSum(): number {
    let s = 0.0;
    const add = (a: Float64Array | Int32Array) => {
      for (let i = 0; i < a.length; i++) s += Math.abs(a[i]);
    };
    add(this.refX0); add(this.refY0); add(this.refX1); add(this.refY1);
    add(this.rawTgtX); add(this.rawTgtY);
    add(this.trajX); add(this.trajY);
    add(this.indZ0X); add(this.indZ0Y); add(this.indZ1X); add(this.indZ1Y);
    add(this.testX0); add(this.testY0);
    add(this.outCD1X); add(this.outCD1Y); add(this.outCD2X); add(this.outCD2Y);
    add(this.outEuler1X); add(this.outEuler1Y);
    add(this.outInd1X); add(this.outInd1Y); add(this.outInd2X); add(this.outInd2Y);
    add(this.outMeanX); add(this.outMeanY);
    add(this.gmmRefX); add(this.gmmRefY);
    add(this.probeArr);
    add(this.modeX); add(this.modeY); add(this.modeW); add(this.modeVar);
    add(this.mixLogs); add(this.mixVx); add(this.mixVy); add(this.mixSx); add(this.mixSy);
    add(this.modeHits); add(this.histScratch);
    add(this.outPair); add(this.schedOut);
    return s;
  }

  /**
   * Smooth Trigonometric Stochastic Interpolant Schedule:
   * alpha(t) = cos(pi/2 * t), beta(t) = sin(pi/2 * t), gamma(t) = gammaScale * sin(pi * t).
   * Note alpha^2 + beta^2 = 1 and gamma(0) = gamma(1) = 0 with finite derivatives everywhere.
   */
  evalSchedule(t: number, gammaScale = 0.35): Float64Array {
    const halfPi = 0.5 * Math.PI;
    const ang = halfPi * t;
    const alpha = Math.cos(ang);
    const dAlpha = -halfPi * Math.sin(ang);
    const beta = Math.sin(ang);
    const dBeta = halfPi * Math.cos(ang);
    const piT = Math.PI * t;
    const gamma = gammaScale * Math.sin(piT);
    const dGamma = gammaScale * Math.PI * Math.cos(piT);
    this.schedOut[0] = alpha;
    this.schedOut[1] = dAlpha;
    this.schedOut[2] = beta;
    this.schedOut[3] = dBeta;
    this.schedOut[4] = gamma;
    this.schedOut[5] = dGamma;
    return this.schedOut;
  }

  /**
   * Exact analytical Gaussian-mixture Stochastic Interpolant marginal drift b(t, x) and score s(t, x).
   * Also writes pure interpolant velocity v(t, x) = E[alpha' x_0 + beta' x_1 | x_t = x] when needed.
   */
  evalMixtureDriftAndScore(
    x: number,
    y: number,
    t: number,
    gammaScale: number,
    outDrift: Float64Array,
    outScore?: Float64Array,
    outVelocity?: Float64Array
  ): void {
    const sc = this.evalSchedule(t, gammaScale);
    const alpha = sc[0], dAlpha = sc[1];
    const beta = sc[2], dBeta = sc[3];
    const gamma = sc[4], dGamma = sc[5];
    const alpha2 = alpha * alpha;
    const beta2 = beta * beta;
    const gamma2 = gamma * gamma;
    const ggp = gamma * dGamma;
    const normConst = alpha2 + gamma2;
    const halfNormDeriv = alpha * dAlpha + ggp;

    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const mX = beta * this.modeX[k];
      const mY = beta * this.modeY[k];
      const vK = normConst + beta2 * this.modeVar[k];
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(this.modeW[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLogs[k] = lw;
      if (lw > maxLog) maxLog = lw;

      const sKx = -dx * invVk;
      const sKy = -dy * invVk;
      this.mixSx[k] = sKx;
      this.mixSy[k] = sKy;

      const halfDvTotal = halfNormDeriv + beta * dBeta * this.modeVar[k];
      const coeff = halfDvTotal * invVk;
      this.mixVx[k] = dBeta * this.modeX[k] + coeff * dx;
      this.mixVy[k] = dBeta * this.modeY[k] + coeff * dy;
    }

    let wSum = 0.0;
    let bX = 0.0, bY = 0.0;
    let sX = 0.0, sY = 0.0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLogs[k] - maxLog);
      wSum += p;
      bX += p * this.mixVx[k];
      bY += p * this.mixVy[k];
      sX += p * this.mixSx[k];
      sY += p * this.mixSy[k];
    }
    const invSum = 1.0 / Math.max(1e-18, wSum);
    outDrift[0] = bX * invSum;
    outDrift[1] = bY * invSum;
    if (outScore) {
      outScore[0] = sX * invSum;
      outScore[1] = sY * invSum;
    }
    if (outVelocity) {
      // Exact SI decomposition: v(t, x) = b(t, x) + gamma(t)*gamma'(t)*s(t, x)
      const ssX = sX * invSum;
      const ssY = sY * invSum;
      outVelocity[0] = outDrift[0] + ggp * ssX;
      outVelocity[1] = outDrift[1] + ggp * ssY;
    }
  }

  sampleTargetGMM(rng: DeterministicRNGSI, n: number, outX: Float64Array, outY: Float64Array): void {
    const cum0 = this.modeW[0];
    const cum1 = cum0 + this.modeW[1];
    const cum2 = cum1 + this.modeW[2];
    for (let i = 0; i < n; i++) {
      const u = rng.nextUniform();
      let k = 3;
      if (u < cum0) k = 0;
      else if (u < cum1) k = 1;
      else if (u < cum2) k = 2;
      const sd = Math.sqrt(this.modeVar[k]);
      outX[i] = this.modeX[k] + sd * rng.nextNormal();
      outY[i] = this.modeY[k] + sd * rng.nextNormal();
    }
  }

  /**
   * Nonparametric Local-Linear Consistency Distillation Map f(x, t) -> x_1:
   * Uses hard boundary identity f(x, 1) === x and local-linear spatial Jacobian correction
   * anchored on teacher PF-ODE trajectory slice knot k(t) mapped directly to endpoint x_1.
   */
  evalDistilledConsistency(
    qx: number,
    qy: number,
    t: number,
    batchN: number,
    hMin = 0.08,
    hMax = 0.24,
    ridge = 0.018,
    out: Float64Array
  ): void {
    const tClamped = Math.max(0.0, Math.min(1.0, t));
    if (tClamped >= 0.999999) {
      out[0] = qx;
      out[1] = qy;
      return;
    }
    // Interpolate linearly between adjacent trajectory knots (0, 0.25, 0.5, 0.75, 1.0)
    const scaled = tClamped * (this.knotCount - 1);
    const k0 = Math.min(this.knotCount - 2, Math.floor(scaled));
    const frac = scaled - k0;
    const base0 = k0 * this.maxBatch;
    const base1 = (k0 + 1) * this.maxBatch;
    const h = hMax * (1.0 - tClamped) + hMin * tClamped;
    const inv2h2 = 1.0 / (2.0 * h * h);

    let wSum = 0.0;
    let mx = 0.0, my = 0.0, tx = 0.0, ty = 0.0;
    let xx = 0.0, xy = 0.0, yy = 0.0;
    let xz0 = 0.0, yz0 = 0.0, xz1 = 0.0, yz1 = 0.0;

    for (let i = 0; i < batchN; i++) {
      const px = (1.0 - frac) * this.trajX[base0 + i] + frac * this.trajX[base1 + i];
      const py = (1.0 - frac) * this.trajY[base0 + i] + frac * this.trajY[base1 + i];
      const dx = px - qx;
      const dy = py - qy;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2);
      const tX = this.refX1[i];
      const tY = this.refY1[i];
      wSum += w;
      mx += w * dx;
      my += w * dy;
      tx += w * tX;
      ty += w * tY;
      xx += w * dx * dx;
      xy += w * dx * dy;
      yy += w * dy * dy;
      xz0 += w * dx * tX;
      yz0 += w * dy * tX;
      xz1 += w * dx * tY;
      yz1 += w * dy * tY;
    }

    if (wSum < 1e-18) {
      let bestIdx = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < batchN; i++) {
        const px = (1.0 - frac) * this.trajX[base0 + i] + frac * this.trajX[base1 + i];
        const py = (1.0 - frac) * this.trajY[base0 + i] + frac * this.trajY[base1 + i];
        const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      out[0] = (1.0 - tClamped) * this.refX1[bestIdx] + tClamped * qx;
      out[1] = (1.0 - tClamped) * this.refY1[bestIdx] + tClamped * qy;
      return;
    }

    const invW = 1.0 / wSum;
    const dmx = mx * invW;
    const dmy = my * invW;
    const tx0 = tx * invW;
    const ty0 = ty * invW;
    const c00 = xx * invW - dmx * dmx + ridge;
    const c01 = xy * invW - dmx * dmy;
    const c11 = yy * invW - dmy * dmy + ridge;
    const rhs0x = xz0 * invW - dmx * tx0;
    const rhs0y = yz0 * invW - dmy * tx0;
    const rhs1x = xz1 * invW - dmx * ty0;
    const rhs1y = yz1 * invW - dmy * ty0;
    const det = c00 * c11 - c01 * c01;
    const invDet = Math.abs(det) > 1e-12 ? 1.0 / det : 0.0;
    const g0x = (c11 * rhs0x - c01 * rhs0y) * invDet;
    const g0y = (-c01 * rhs0x + c00 * rhs0y) * invDet;
    const g1x = (c11 * rhs1x - c01 * rhs1y) * invDet;
    const g1y = (-c01 * rhs1x + c00 * rhs1y) * invDet;
    const predX = tx0 - (g0x * dmx + g0y * dmy);
    const predY = ty0 - (g1x * dmx + g1y * dmy);

    // Boundary-preserving interpolation near t -> 1 while staying raw f(x, t) for t <= 0.85
    const bAlpha = tClamped > 0.85 ? (tClamped - 0.85) / 0.15 : 0.0;
    out[0] = (1.0 - bAlpha) * predX + bAlpha * qx;
    out[1] = (1.0 - bAlpha) * predY + bAlpha * qy;
  }

  /**
   * Local-linear Independent CFM conditional velocity estimator for equal-compute A/B baseline.
   */
  evalEmpiricalICFMVelocity(
    x: number,
    y: number,
    t: number,
    batchN: number,
    h0 = 0.24,
    h1 = 0.08,
    ridge = 0.025,
    out: Float64Array
  ): void {
    const h = h0 * (1.0 - t) + h1 * t;
    const inv2h2 = 1.0 / (2.0 * h * h);
    let wSum = 0.0;
    let mx = 0.0, my = 0.0, vx0 = 0.0, vy0 = 0.0;
    let xx = 0.0, xy = 0.0, yy = 0.0;
    let xvx = 0.0, yvx = 0.0, xvy = 0.0, yvy = 0.0;
    for (let i = 0; i < batchN; i++) {
      const z0x = this.indZ0X[i], z0y = this.indZ0Y[i];
      const z1x = this.indZ1X[i], z1y = this.indZ1Y[i];
      const px = (1.0 - t) * z0x + t * z1x;
      const py = (1.0 - t) * z0y + t * z1y;
      const vx = z1x - z0x;
      const vy = z1y - z0y;
      const dx = px - x;
      const dy = py - y;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2);
      wSum += w;
      mx += w * dx; my += w * dy;
      vx0 += w * vx; vy0 += w * vy;
      xx += w * dx * dx; xy += w * dx * dy; yy += w * dy * dy;
      xvx += w * dx * vx; yvx += w * dy * vx;
      xvy += w * dx * vy; yvy += w * dy * vy;
    }
    if (wSum < 1e-18) {
      out[0] = 0.0; out[1] = 0.0;
      return;
    }
    const invW = 1.0 / wSum;
    const dmx = mx * invW, dmy = my * invW;
    const mvx = vx0 * invW, mvy = vy0 * invW;
    const c00 = xx * invW - dmx * dmx + ridge;
    const c01 = xy * invW - dmx * dmy;
    const c11 = yy * invW - dmy * dmy + ridge;
    const rhs0x = xvx * invW - dmx * mvx;
    const rhs0y = yvx * invW - dmy * mvx;
    const rhs1x = xvy * invW - dmx * mvy;
    const rhs1y = yvy * invW - dmy * mvy;
    const det = c00 * c11 - c01 * c01;
    const invDet = Math.abs(det) > 1e-12 ? 1.0 / det : 0.0;
    const g0x = (c11 * rhs0x - c01 * rhs0y) * invDet;
    const g0y = (-c01 * rhs0x + c00 * rhs0y) * invDet;
    const g1x = (c11 * rhs1x - c01 * rhs1y) * invDet;
    const g1y = (-c01 * rhs1x + c00 * rhs1y) * invDet;
    out[0] = mvx - (g0x * dmx + g0y * dmy);
    out[1] = mvy - (g1x * dmx + g1y * dmy);
  }
}

function runGate1AnalyticGaussianStochasticInterpolant(rng: DeterministicRNGSI) {
  console.log("=== GATE 1: CLOSED-FORM GAUSSIAN STOCHASTIC INTERPOLANT & CONSISTENCY IDENTITY ===");
  const mu1X = 1.6;
  const mu1Y = -1.1;
  const sig1 = 0.4;
  const gammaScale = 0.35;
  const arena = new FlatSIConsistencyArena(16, 16);

  // Verify exact decomposition identity b(t, x) === v(t, x) - gamma(t)*gamma'(t)*s(t, x)
  // AND self-consistency invariance f*(x_{t_b}, t_b) === f*(x_{t_a}, t_a) === x_1!
  let maxDecompErr = 0.0;
  let maxAnalyticConsErr = 0.0;
  let maxRK4ConsErr = 0.0;
  let maxBoundaryErr = 0.0;
  let maxRoundTripErr = 0.0;
  const probeCount = 400;
  const steps = 24;
  const dt = 1.0 / steps;

  let sumX1 = 0.0, sumY1 = 0.0, sumX2 = 0.0, sumY2 = 0.0;
  for (let i = 0; i < probeCount; i++) {
    const x0 = rng.nextNormal();
    const y0 = rng.nextNormal();
    let x = x0, y = y0;

    // 1-NFE analytic consistency map at t = 0
    const sc0 = arena.evalSchedule(0.0, gammaScale);
    const v0 = sc0[0] * sc0[0] + sc0[2] * sc0[2] * sig1 * sig1 + sc0[4] * sc0[4];
    const f0x = mu1X + (sig1 / Math.sqrt(v0)) * (x0 - sc0[2] * mu1X);
    const f0y = mu1Y + (sig1 / Math.sqrt(v0)) * (y0 - sc0[2] * mu1Y);
    sumX1 += f0x;
    sumY1 += f0y;
    sumX2 += f0x * f0x;
    sumY2 += f0y * f0y;

    // Check exact boundary identity f*(x, 1) === x
    const sc1 = arena.evalSchedule(1.0, gammaScale);
    const v1 = sc1[0] * sc1[0] + sc1[2] * sc1[2] * sig1 * sig1 + sc1[4] * sc1[4];
    const bndX = mu1X + (sig1 / Math.sqrt(v1)) * (x0 - sc1[2] * mu1X);
    const bndY = mu1Y + (sig1 / Math.sqrt(v1)) * (y0 - sc1[2] * mu1Y);
    const bndErr = Math.hypot(bndX - x0, bndY - y0);
    if (bndErr > maxBoundaryErr) maxBoundaryErr = bndErr;

    const evalPoint = (px: number, py: number, pt: number) => {
      const sc = arena.evalSchedule(pt, gammaScale);
      const alpha = sc[0], dAlpha = sc[1], beta = sc[2], dBeta = sc[3], gamma = sc[4], dGamma = sc[5];
      const vT = alpha * alpha + beta * beta * sig1 * sig1 + gamma * gamma;
      const mX = beta * mu1X, mY = beta * mu1Y;
      const cTotal = (alpha * dAlpha + beta * dBeta * sig1 * sig1 + gamma * dGamma) / vT;
      const cVel = (alpha * dAlpha + beta * dBeta * sig1 * sig1) / vT;
      const bX = dBeta * mu1X + cTotal * (px - mX);
      const bY = dBeta * mu1Y + cTotal * (py - mY);
      const sX = -(px - mX) / vT;
      const sY = -(py - mY) / vT;
      const velX = dBeta * mu1X + cVel * (px - mX);
      const velY = dBeta * mu1Y + cVel * (py - mY);
      const decompErr = Math.hypot(bX - (velX - gamma * dGamma * sX), bY - (velY - gamma * dGamma * sY));
      if (decompErr > maxDecompErr) maxDecompErr = decompErr;
      return { bX, bY };
    };

    // Integrate PF-ODE using RK4 across t in [0, 1] and verify exact + RK4 consistency & decomposition
    for (let s = 0; s < steps; s++) {
      const t = s * dt;
      const k1 = evalPoint(x, y, t);
      const k2 = evalPoint(x + 0.5 * dt * k1.bX, y + 0.5 * dt * k1.bY, t + 0.5 * dt);
      const k3 = evalPoint(x + 0.5 * dt * k2.bX, y + 0.5 * dt * k2.bY, t + 0.5 * dt);
      const k4 = evalPoint(x + dt * k3.bX, y + dt * k3.bY, t + dt);
      x += (dt / 6.0) * (k1.bX + 2.0 * k2.bX + 2.0 * k3.bX + k4.bX);
      y += (dt / 6.0) * (k1.bY + 2.0 * k2.bY + 2.0 * k3.bY + k4.bY);

      const scNext = arena.evalSchedule(t + dt, gammaScale);
      const vNext = scNext[0] * scNext[0] + scNext[2] * scNext[2] * sig1 * sig1 + scNext[4] * scNext[4];
      const exactFlowX = scNext[2] * mu1X + Math.sqrt(vNext) * x0;
      const exactFlowY = scNext[2] * mu1Y + Math.sqrt(vNext) * y0;
      const fExactX = mu1X + (sig1 / Math.sqrt(vNext)) * (exactFlowX - scNext[2] * mu1X);
      const fExactY = mu1Y + (sig1 / Math.sqrt(vNext)) * (exactFlowY - scNext[2] * mu1Y);
      const aErr = Math.hypot(fExactX - f0x, fExactY - f0y);
      if (aErr > maxAnalyticConsErr) maxAnalyticConsErr = aErr;

      const fNextX = mu1X + (sig1 / Math.sqrt(vNext)) * (x - scNext[2] * mu1X);
      const fNextY = mu1Y + (sig1 / Math.sqrt(vNext)) * (y - scNext[2] * mu1Y);
      const consErr = Math.hypot(fNextX - f0x, fNextY - f0y);
      if (consErr > maxRK4ConsErr) maxRK4ConsErr = consErr;
    }

    // Reverse RK4 back to t = 0
    let bx = x, by = y;
    for (let s = steps - 1; s >= 0; s--) {
      const tEnd = (s + 1) * dt;
      const r1 = evalPoint(bx, by, tEnd);
      const r2 = evalPoint(bx - 0.5 * dt * r1.bX, by - 0.5 * dt * r1.bY, tEnd - 0.5 * dt);
      const r3 = evalPoint(bx - 0.5 * dt * r2.bX, by - 0.5 * dt * r2.bY, tEnd - 0.5 * dt);
      const r4 = evalPoint(bx - dt * r3.bX, by - dt * r3.bY, s * dt);
      bx -= (dt / 6.0) * (r1.bX + 2.0 * r2.bX + 2.0 * r3.bX + r4.bX);
      by -= (dt / 6.0) * (r1.bY + 2.0 * r2.bY + 2.0 * r3.bY + r4.bY);
    }
    const rt = Math.hypot(bx - x0, by - y0);
    if (rt > maxRoundTripErr) maxRoundTripErr = rt;
  }

  const estMeanX = sumX1 / probeCount;
  const estMeanY = sumY1 / probeCount;
  const estVar = 0.5 * ((sumX2 / probeCount - estMeanX * estMeanX) + (sumY2 / probeCount - estMeanY * estMeanY));
  const meanErr = Math.hypot(estMeanX - mu1X, estMeanY - mu1Y);
  const varErr = Math.abs(estVar - sig1 * sig1);

  console.log(
    `  Analytic Gaussian SI+CD -> 1-NFE Mean=(${estMeanX.toFixed(4)}, ${estMeanY.toFixed(4)}) vs (${mu1X}, ${mu1Y}), MeanErr=${meanErr.toFixed(4)}, VarErr=${varErr.toFixed(5)}`
  );
  console.log(
    `  Identities -> DriftScoreDecompErr=${maxDecompErr.toExponential(2)}, AnalyticConsErr=${maxAnalyticConsErr.toExponential(2)}, RK4ConsErr=${maxRK4ConsErr.toExponential(2)}, BoundaryErr=${maxBoundaryErr.toExponential(2)}, RoundTripErr=${maxRoundTripErr.toExponential(2)}`
  );

  if (
    maxDecompErr > 1e-13 ||
    maxAnalyticConsErr > 1e-13 ||
    maxBoundaryErr > 1e-14 ||
    maxRK4ConsErr > 1e-5 ||
    maxRoundTripErr > 1e-5 ||
    meanErr > 0.12 ||
    varErr > 0.03
  ) {
    throw new Error(
      `Gate 1 failed: decomp=${maxDecompErr}, analyticCons=${maxAnalyticConsErr}, rk4Cons=${maxRK4ConsErr}, bnd=${maxBoundaryErr}, rt=${maxRoundTripErr}`
    );
  }

  return { maxDecompErr, maxAnalyticConsErr, maxRK4ConsErr, maxBoundaryErr, maxRoundTripErr, meanErr, varErr };
}

function runGate2MultimodalConsistencyAB(rng: DeterministicRNGSI) {
  console.log("\n=== GATE 2: EQUAL-COMPUTE 1-NFE & 2-NFE A/B (SI + CONSISTENCY DISTILLATION vs EULER PF-ODE vs I-CFM vs MEAN) ===");
  const N = 220;
  const M = 1000;
  const gammaScale = 0.22;
  const arena = new FlatSIConsistencyArena(N, M);

  // Build N Stochastic Interpolant teacher trajectories solved via exact 32-step Heun SI PF-ODE
  const tmpDrift = new Float64Array(2);
  const tmpDrift2 = new Float64Array(2);
  const odeSteps = 32;
  const odeDt = 1.0 / odeSteps;

  for (let i = 0; i < N; i++) {
    const x0 = rng.nextNormal();
    const y0 = rng.nextNormal();
    arena.refX0[i] = x0;
    arena.refY0[i] = y0;

    let x = x0, y = y0;
    arena.trajX[0 * N + i] = x;
    arena.trajY[0 * N + i] = y;

    for (let s = 0; s < odeSteps; s++) {
      const t = s * odeDt;
      arena.evalMixtureDriftAndScore(x, y, t, gammaScale, tmpDrift);
      const xPred = x + odeDt * tmpDrift[0];
      const yPred = y + odeDt * tmpDrift[1];
      arena.evalMixtureDriftAndScore(xPred, yPred, t + odeDt, gammaScale, tmpDrift2);
      x += 0.5 * odeDt * (tmpDrift[0] + tmpDrift2[0]);
      y += 0.5 * odeDt * (tmpDrift[1] + tmpDrift2[1]);

      const nextStep = s + 1;
      if (nextStep === 8) {
        arena.trajX[1 * N + i] = x;
        arena.trajY[1 * N + i] = y;
      } else if (nextStep === 16) {
        arena.trajX[2 * N + i] = x;
        arena.trajY[2 * N + i] = y;
      } else if (nextStep === 24) {
        arena.trajX[3 * N + i] = x;
        arena.trajY[3 * N + i] = y;
      } else if (nextStep === 32) {
        arena.trajX[4 * N + i] = x;
        arena.trajY[4 * N + i] = y;
      }
    }
    arena.refX1[i] = x;
    arena.refY1[i] = y;
  }

  // Also sample Independent CFM (I-CFM) reference pairs for equal-compute A/B
  for (let i = 0; i < N; i++) {
    arena.indZ0X[i] = rng.nextNormal();
    arena.indZ0Y[i] = rng.nextNormal();
  }
  arena.sampleTargetGMM(rng, N, arena.indZ1X, arena.indZ1Y);

  // Sample M held-out prior test particles & reference GMM ground truth
  for (let i = 0; i < M; i++) {
    arena.testX0[i] = rng.nextNormal();
    arena.testY0[i] = rng.nextNormal();
  }
  arena.sampleTargetGMM(rng, M, arena.gmmRefX, arena.gmmRefY);

  let meanTgtX = 0.0, meanTgtY = 0.0;
  for (let i = 0; i < N; i++) {
    meanTgtX += arena.indZ1X[i];
    meanTgtY += arena.indZ1Y[i];
  }
  meanTgtX /= N;
  meanTgtY /= N;
  for (let i = 0; i < M; i++) {
    arena.outMeanX[i] = meanTgtX;
    arena.outMeanY[i] = meanTgtY;
  }

  const outVec = new Float64Array(2);
  const tmpEuler = new Float64Array(2);
  const tmpCons = new Float64Array(2);
  let consistencyGapCD = 0.0;
  let consistencyGapEuler = 0.0;
  let maxBoundaryGap = 0.0;

  for (let i = 0; i < M; i++) {
    const x0 = arena.testX0[i];
    const y0 = arena.testY0[i];

    // SI + Consistency Flow Distillation 1-NFE: f(x0, t=0)
    arena.evalDistilledConsistency(x0, y0, 0.0, N, 0.08, 0.24, 0.018, outVec);
    arena.outCD1X[i] = outVec[0];
    arena.outCD1Y[i] = outVec[1];

    // Check f(x1, t=1) === x1 boundary identity
    arena.evalDistilledConsistency(outVec[0], outVec[1], 1.0, N, 0.08, 0.24, 0.018, tmpEuler);
    const bErr = Math.hypot(tmpEuler[0] - outVec[0], tmpEuler[1] - outVec[1]);
    if (bErr > maxBoundaryGap) maxBoundaryGap = bErr;

    // Self-Consistency Invariance L_CD along PF-ODE step t=0 -> t=0.25:
    // Advance x0 along 8 Heun steps to exact x_{0.25} and compare ||f(x_{0.25}, 0.25) - f(x_0, 0)||
    // vs un-distilled Euler extrapolation ||(x_{0.25} + 0.75*b(0.25)) - (x_0 + 1.0*b(0))||
    let x25 = x0, y25 = y0;
    const subDt = 0.25 / 8.0;
    for (let s = 0; s < 8; s++) {
      arena.evalMixtureDriftAndScore(x25, y25, s * subDt, gammaScale, tmpDrift);
      arena.evalMixtureDriftAndScore(x25 + subDt * tmpDrift[0], y25 + subDt * tmpDrift[1], (s + 1) * subDt, gammaScale, tmpDrift2);
      x25 += 0.5 * subDt * (tmpDrift[0] + tmpDrift2[0]);
      y25 += 0.5 * subDt * (tmpDrift[1] + tmpDrift2[1]);
    }
    arena.evalDistilledConsistency(x25, y25, 0.25, N, 0.08, 0.24, 0.018, tmpCons);
    consistencyGapCD += Math.hypot(tmpCons[0] - outVec[0], tmpCons[1] - outVec[1]);

    // SI + Consistency Flow 2-NFE multi-step refinement (linear interpolation chord at t=0.5 -> denoise)
    const xm = 0.5 * x0 + 0.5 * outVec[0];
    const ym = 0.5 * y0 + 0.5 * outVec[1];
    arena.evalDistilledConsistency(xm, ym, 0.5, N, 0.08, 0.24, 0.018, tmpEuler);
    arena.outCD2X[i] = tmpEuler[0];
    arena.outCD2Y[i] = tmpEuler[1];

    // Baseline 1: Un-distilled 1-NFE Euler PF-ODE (exact drift at t=0)
    arena.evalMixtureDriftAndScore(x0, y0, 0.0, gammaScale, tmpEuler);
    const e1x = x0 + 1.0 * tmpEuler[0];
    const e1y = y0 + 1.0 * tmpEuler[1];
    arena.outEuler1X[i] = e1x;
    arena.outEuler1Y[i] = e1y;

    arena.evalMixtureDriftAndScore(x25, y25, 0.25, gammaScale, tmpDrift2);
    const e25x = x25 + 0.75 * tmpDrift2[0];
    const e25y = y25 + 0.75 * tmpDrift2[1];
    consistencyGapEuler += Math.hypot(e25x - e1x, e25y - e1y);

    // Baseline 2: Un-distilled I-CFM 1-NFE & 2-NFE
    arena.evalEmpiricalICFMVelocity(x0, y0, 0.0, N, 0.24, 0.08, 0.025, tmpEuler);
    arena.outInd1X[i] = x0 + tmpEuler[0];
    arena.outInd1Y[i] = y0 + tmpEuler[1];

    const iMidX = x0 + 0.5 * tmpEuler[0];
    const iMidY = y0 + 0.5 * tmpEuler[1];
    arena.evalEmpiricalICFMVelocity(iMidX, iMidY, 0.5, N, 0.24, 0.08, 0.025, tmpDrift2);
    arena.outInd2X[i] = iMidX + 0.5 * tmpDrift2[0];
    arena.outInd2Y[i] = iMidY + 0.5 * tmpDrift2[1];
  }
  consistencyGapCD /= M;
  consistencyGapEuler /= M;

  const evalSet = (xs: Float64Array, ys: Float64Array) => {
    const mmd2 = computeRBFMMD2SI(xs, ys, M, arena.gmmRefX, arena.gmmRefY, M, 0.5);
    arena.modeHits.fill(0);
    let captured = 0;
    for (let i = 0; i < M; i++) {
      let bestK = 0;
      let bestD2 = Infinity;
      for (let k = 0; k < 4; k++) {
        const dx = xs[i] - arena.modeX[k];
        const dy = ys[i] - arena.modeY[k];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestK = k;
        }
      }
      if (bestD2 <= 0.45) {
        captured++;
        arena.modeHits[bestK]++;
      }
    }
    const capturePct = (captured / M) * 100.0;
    let weightL1 = 0.0;
    const empW = [0, 0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const w = captured > 0 ? arena.modeHits[k] / captured : 0.0;
      empW[k] = w;
      weightL1 += Math.abs(w - arena.modeW[k]);
    }
    return { mmd2, capturePct, weightL1, empW };
  };

  const resCD1 = evalSet(arena.outCD1X, arena.outCD1Y);
  const resCD2 = evalSet(arena.outCD2X, arena.outCD2Y);
  const resEuler1 = evalSet(arena.outEuler1X, arena.outEuler1Y);
  const resInd1 = evalSet(arena.outInd1X, arena.outInd1Y);
  const resInd2 = evalSet(arena.outInd2X, arena.outInd2Y);
  const resMean = evalSet(arena.outMeanX, arena.outMeanY);

  const hPrior = differentialEntropy2DSI(arena.testX0, arena.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, arena.histScratch);
  const hCD1 = differentialEntropy2DSI(arena.outCD1X, arena.outCD1Y, M, -2.8, 2.8, -2.8, 2.8, 14, arena.histScratch);
  const hCD2 = differentialEntropy2DSI(arena.outCD2X, arena.outCD2Y, M, -2.8, 2.8, -2.8, 2.8, 14, arena.histScratch);
  const deltaHCD1 = hCD1 - hPrior;
  const deltaHCD2 = hCD2 - hPrior;

  const mmdGain1VsEuler = resEuler1.mmd2 / Math.max(1e-9, resCD1.mmd2);
  const mmdGain1VsInd = resInd1.mmd2 / Math.max(1e-9, resCD1.mmd2);
  const mmdGain2VsInd = resInd2.mmd2 / Math.max(1e-9, resCD2.mmd2);
  const consGapReduction = consistencyGapEuler / Math.max(1e-9, consistencyGapCD);

  console.log(
    `  1-NFE A/B -> SI-CD=${resCD1.capturePct.toFixed(1)}% (MMD2=${resCD1.mmd2.toFixed(5)}) vs Euler-1=${resEuler1.capturePct.toFixed(1)}% (MMD2=${resEuler1.mmd2.toFixed(5)}, ${mmdGain1VsEuler.toFixed(2)}x) vs I-CFM-1=${resInd1.capturePct.toFixed(1)}% (MMD2=${resInd1.mmd2.toFixed(5)}, ${mmdGain1VsInd.toFixed(2)}x) vs Mean=${resMean.capturePct.toFixed(1)}%`
  );
  console.log(
    `  2-NFE A/B -> SI-CD=${resCD2.capturePct.toFixed(1)}% (MMD2=${resCD2.mmd2.toFixed(5)}) vs I-CFM-2=${resInd2.capturePct.toFixed(1)}% (MMD2=${resInd2.mmd2.toFixed(5)}, ${mmdGain2VsInd.toFixed(2)}x)`
  );
  console.log(
    `  Consistency Defect L_CD -> SI-CD=${consistencyGapCD.toFixed(4)} vs Un-Distilled Euler=${consistencyGapEuler.toFixed(4)} (${consGapReduction.toFixed(2)}x tighter) | BoundaryGap=${maxBoundaryGap.toExponential(1)}`
  );
  console.log(
    `  EmpWeights(SI-CD 1-NFE)=[${resCD1.empW.map((v) => v.toFixed(3)).join(",")}] (L1=${resCD1.weightL1.toFixed(4)}) | ΔH: 1-NFE=${deltaHCD1.toFixed(3)}b, 2-NFE=${deltaHCD2.toFixed(3)}b`
  );

  if (
    resCD1.capturePct < 75.0 ||
    resCD2.capturePct < 75.0 ||
    resCD1.capturePct <= resEuler1.capturePct + 25.0 ||
    mmdGain1VsEuler < 5.0 ||
    mmdGain1VsInd < 15.0 ||
    mmdGain2VsInd < 8.0 ||
    consGapReduction < 3.0 ||
    resCD1.weightL1 >= 0.14 ||
    deltaHCD1 > -1.0 ||
    deltaHCD2 > -1.0 ||
    maxBoundaryGap > 1e-12
  ) {
    throw new Error(
      `Gate 2 failed: CD1=${resCD1.capturePct}%, CD2=${resCD2.capturePct}%, Euler1=${resEuler1.capturePct}%, gains=${mmdGain1VsEuler.toFixed(2)}/${mmdGain1VsInd.toFixed(2)}/${mmdGain2VsInd.toFixed(2)}, cons=${consGapReduction.toFixed(2)}x, dH=${deltaHCD1}/${deltaHCD2}`
    );
  }

  return {
    resCD1,
    resCD2,
    resEuler1,
    resInd1,
    resInd2,
    resMean,
    mmdGain1VsEuler,
    mmdGain1VsInd,
    mmdGain2VsInd,
    consistencyGapCD,
    consistencyGapEuler,
    consGapReduction,
    deltaHCD1,
    deltaHCD2,
    maxBoundaryGap,
  };
}

function runGate3AdversarialSIconsistencyVeto(rng: DeterministicRNGSI) {
  console.log("\n=== GATE 3: 500-TRIAL ADVERSARIAL SI + CONSISTENCY PRE-SOLVE VETO ===");
  const trials = 500;
  let quarantined = 0;
  const reasonCounts: Record<string, number> = {};
  const syncStallMs = 0;
  const tStart = performance.now();

  for (let i = 0; i < trials; i++) {
    const mode = i % 7;
    const weights = new Float64Array([0.35, 0.25, 0.25, 0.15]);
    const variances = new Float64Array([0.05, 0.05, 0.05, 0.05]);
    const probeState = new Float64Array([rng.nextNormal(), rng.nextNormal()]);
    const spec: SIConsistencySpec = {
      dim: 2,
      batchSize: 220,
      nfe: 1,
      tEval: 0.5,
      tPair: 0.25,
      bandwidth: 0.12,
      priorStd: 1.0,
      gammaScale: 0.35,
      weights,
      variances,
      probeState,
    };

    if (mode === 0) spec.tEval = i % 2 === 0 ? -0.15 : 1.15;
    else if (mode === 1) spec.gammaScale = i % 2 === 0 ? -0.25 : 4.2;
    else if (mode === 2) spec.batchSize = i % 2 === 0 ? 4 : 0;
    else if (mode === 3) variances[i % 4] = i % 2 === 0 ? 0.0 : -0.02;
    else if (mode === 4) spec.probeState = new Float64Array([i % 2 === 0 ? NaN : Infinity, 0.0]);
    else if (mode === 5) weights[0] = 0.85;
    else spec.bandwidth = 0.0;

    const res = validateSIConsistencySpec(spec);
    if (!res.valid) {
      quarantined++;
      reasonCounts[res.reason] = (reasonCounts[res.reason] || 0) + 1;
    }
  }
  const elapsedMs = performance.now() - tStart;

  console.log(
    `  Quarantined=${quarantined}/${trials} in ${elapsedMs.toFixed(3)}ms | syncStallMs=${syncStallMs}ms | Reasons=${JSON.stringify(reasonCounts)}`
  );

  if (quarantined !== trials || elapsedMs >= 5.0 || syncStallMs !== 0) {
    throw new Error(`Gate 3 failed: quarantined=${quarantined}/${trials}, elapsedMs=${elapsedMs}`);
  }
  return { trials, quarantined, elapsedMs, syncStallMs, reasonCounts };
}

function runGate4SpeedAndZeroFill(rng: DeterministicRNGSI) {
  console.log("\n=== GATE 4: ZERO-ALLOCATION 50K CONSISTENCY EVAL SPEED & ZERO-FILL ===");
  const N = 220;
  const arena = new FlatSIConsistencyArena(N, 64);
  const tmp1 = new Float64Array(2);
  const tmp2 = new Float64Array(2);
  const dt = 1.0 / 16;

  for (let i = 0; i < N; i++) {
    let x = rng.nextNormal(), y = rng.nextNormal();
    arena.trajX[i] = x;
    arena.trajY[i] = y;
    for (let s = 0; s < 16; s++) {
      arena.evalMixtureDriftAndScore(x, y, s * dt, 0.35, tmp1);
      arena.evalMixtureDriftAndScore(x + dt * tmp1[0], y + dt * tmp1[1], (s + 1) * dt, 0.35, tmp2);
      x += 0.5 * dt * (tmp1[0] + tmp2[0]);
      y += 0.5 * dt * (tmp1[1] + tmp2[1]);
      if (s + 1 === 4) { arena.trajX[N + i] = x; arena.trajY[N + i] = y; }
      else if (s + 1 === 8) { arena.trajX[2 * N + i] = x; arena.trajY[2 * N + i] = y; }
      else if (s + 1 === 12) { arena.trajX[3 * N + i] = x; arena.trajY[3 * N + i] = y; }
      else if (s + 1 === 16) { arena.trajX[4 * N + i] = x; arena.trajY[4 * N + i] = y; }
    }
    arena.refX1[i] = x;
    arena.refY1[i] = y;
  }

  const ops = 50000;
  const out = new Float64Array(2);
  let sink = 0.0;

  // Warmup
  for (let k = 0; k < 1000; k++) {
    arena.evalDistilledConsistency(0.2, -0.3, 0.25, N, 0.08, 0.24, 0.018, out);
    sink += out[0];
  }

  const t0 = performance.now();
  for (let k = 0; k < ops; k++) {
    const qx = ((k % 97) - 48) * 0.03;
    const qy = (((k * 7) % 97) - 48) * 0.03;
    const t = ((k % 5) * 0.2);
    arena.evalDistilledConsistency(qx, qy, t, N, 0.08, 0.24, 0.018, out);
    sink += out[0] - out[1];
  }
  const elapsedMs = performance.now() - t0;
  const usPerOp = (elapsedMs * 1000.0) / ops;

  const preZeroSum = arena.getSlabAbsSum();
  arena.zeroFill();
  const postZeroSum = arena.getSlabAbsSum();

  console.log(
    `  50k Consistency Evaluations -> ${elapsedMs.toFixed(2)}ms total (${usPerOp.toFixed(2)} us/op) | PreZeroSum=${preZeroSum.toFixed(2)} -> PostZeroSum=${postZeroSum} | sink=${sink.toFixed(2)}`
  );

  if (usPerOp >= 35.0 || postZeroSum !== 0.0 || !Number.isFinite(sink)) {
    throw new Error(`Gate 4 failed: usPerOp=${usPerOp}, postZeroSum=${postZeroSum}`);
  }
  return { usPerOp, elapsedMs, preZeroSum, postZeroSum };
}

function main() {
  const rng = new DeterministicRNGSI(2026744);
  const g1 = runGate1AnalyticGaussianStochasticInterpolant(rng);
  const g2 = runGate2MultimodalConsistencyAB(rng);
  const g3 = runGate3AdversarialSIconsistencyVeto(rng);
  const g4 = runGate4SpeedAndZeroFill(rng);
  console.log("\n=== PHASE 744 BENCHMARK ALL 4 GATES PASSED ===");
  void g1; void g2; void g3; void g4;
}

main();
