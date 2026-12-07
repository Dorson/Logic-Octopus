import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Eulerian-Lagrangian Dual Flow Maps (AYF)
 * verification, multi-NFE transport benchmarks, and adversarial quarantine.
 */
class DeterministicRNGAyf {
  constructor(seed = 2026748) {
    this.baseSeed = seed;
    this.reset(seed);
  }

  reset(seed = this.baseSeed) {
    this.s = (seed >>> 0) || 1;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.max(1e-12, Math.min(1.0 - 1e-12, ((t ^ (t >>> 14)) >>> 0) / 0x100000000));
  }

  nextNormal() {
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

export const DEFAULT_DUAL_FLOW_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.215,
  h1: 0.045,
  ridge: 0.008,
  sigma0: 1.0,
  lambdaEuler: 1.0,
  lambdaLag: 1.0,
  probeCount: 800,
});

const GMM_AYF_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_AYF_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_AYF_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_AYF_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Eulerian-Lagrangian Dual Flow Maps (AYF):
 * rejects invalid dim (<1 or >16), batchSize (<8 or >1024), nfe (<1 or >4096),
 * dual time coordinates tTime / sTime outside [0, 1], non-positive sigma0 / bandwidth,
 * non-positive Eulerian/Lagrangian dual penalty weights, collapsed variances,
 * unnormalized mixture weights, and non-finite (NaN/Inf) states.
 */
export function validateDualFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, tTime, sTime, sigma0, bandwidth, lambdaEuler, lambdaLag, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < 0.0 || tTime > 1.0 + 1e-9) {
    return { valid: false, reason: "t_time_out_of_bounds" };
  }
  if (typeof sTime !== "number" || !Number.isFinite(sTime) || sTime < 0.0 || sTime > 1.0 + 1e-9) {
    return { valid: false, reason: "s_time_out_of_bounds" };
  }
  if (typeof sigma0 !== "number" || !Number.isFinite(sigma0) || sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (typeof lambdaEuler !== "number" || !Number.isFinite(lambdaEuler) || lambdaEuler <= 0.0) {
    return { valid: false, reason: "non_positive_lambda_euler" };
  }
  if (typeof lambdaLag !== "number" || !Number.isFinite(lambdaLag) || lambdaLag <= 0.0) {
    return { valid: false, reason: "non_positive_lambda_lag" };
  }
  if (!weights || !variances || weights.length === 0 || weights.length !== variances.length) {
    return { valid: false, reason: "mixture_shape_mismatch" };
  }
  let wSum = 0.0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    const v = variances[i];
    if (!Number.isFinite(w) || w < 0.0) {
      return { valid: false, reason: "invalid_weight" };
    }
    if (!Number.isFinite(v) || v <= 1e-8) {
      return { valid: false, reason: "collapsed_variance" };
    }
    wSum += w;
  }
  if (Math.abs(wSum - 1.0) > 1e-4) {
    return { valid: false, reason: "unnormalized_weights" };
  }
  if (probeState) {
    for (let i = 0; i < probeState.length; i++) {
      if (!Number.isFinite(probeState[i])) {
        return { valid: false, reason: "non_finite_state" };
      }
    }
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropy2DAyf(
  xs,
  ys,
  count,
  xMin = -2.8,
  xMax = 2.8,
  yMin = -2.8,
  yMax = 2.8,
  binsPerAxis = 14,
  scratch = null
) {
  const n = Math.max(1, count | 0);
  const totalBins = binsPerAxis * binsPerAxis;
  const counts = scratch && scratch.length >= totalBins ? scratch : new Int32Array(totalBins);
  counts.fill(0, 0, totalBins);
  const invX = binsPerAxis / Math.max(1e-12, xMax - xMin);
  const invY = binsPerAxis / Math.max(1e-12, yMax - yMin);
  for (let i = 0; i < n; i++) {
    const ix = Math.max(0, Math.min(binsPerAxis - 1, Math.floor((xs[i] - xMin) * invX)));
    const iy = Math.max(0, Math.min(binsPerAxis - 1, Math.floor((ys[i] - yMin) * invY)));
    counts[ix * binsPerAxis + iy]++;
  }
  let h = 0.0;
  for (let b = 0; b < totalBins; b++) {
    const c = counts[b];
    if (c > 0) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

export function differentialEntropy1DAyf(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
  const n = Math.max(1, count | 0);
  const counts = scratch && scratch.length >= bins ? scratch : new Int32Array(bins);
  counts.fill(0, 0, bins);
  const invV = bins / Math.max(1e-12, vMax - vMin);
  for (let i = 0; i < n; i++) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((vals[i] - vMin) * invV)));
    counts[idx]++;
  }
  let h = 0.0;
  for (let b = 0; b < bins; b++) {
    const c = counts[b];
    if (c > 0) {
      const p = c / n;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

function computeRBFMMD2Ayf(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function linearScheduleAyf(t, sigma1, sigma0, out) {
  const alpha = 1.0 - t;
  const varT = alpha * alpha * sigma1 * sigma1 + t * t * sigma0 * sigma0;
  const sigT = Math.sqrt(Math.max(1e-18, varT));
  const dSigT = (-alpha * sigma1 * sigma1 + t * sigma0 * sigma0) / sigT;
  out[0] = alpha;
  out[1] = t;
  out[2] = sigT;
  out[3] = dSigT;
}

/**
 * Zero-allocation flat typed-array solver arena for Eulerian-Lagrangian Dual Flow Maps (AYF),
 * C1 cubic Hermite marginal PF-ODE knots on t in [0, 1], dual PDE+ODE consistency residuals,
 * 1-NFE & 2-NFE transport, and deterministic zeroFill() teardown.
 */
export class FlatDualFlowAYFSolver {
  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;

    const knotSlots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(knotSlots);
    this.knotY = new Float64Array(knotSlots);
    this.knotVx = new Float64Array(knotSlots);
    this.knotVy = new Float64Array(knotSlots);

    this.x0x = new Float64Array(maxBatch);
    this.x0y = new Float64Array(maxBatch);
    this.rawX0x = new Float64Array(maxBatch);
    this.rawX0y = new Float64Array(maxBatch);
    this.zx = new Float64Array(maxBatch);
    this.zy = new Float64Array(maxBatch);
    this.weights = new Float64Array(maxBatch);

    this.otCost = new Float64Array(maxBatch * maxBatch);
    this.otU = new Float64Array(maxBatch + 1);
    this.otV = new Float64Array(maxBatch + 1);
    this.otP = new Int32Array(maxBatch + 1);
    this.otWay = new Int32Array(maxBatch + 1);
    this.otMinv = new Float64Array(maxBatch + 1);
    this.otUsed = new Uint8Array(maxBatch + 1);
    this.otAssign = new Int32Array(maxBatch);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.outAYF1X = new Float64Array(maxParticles);
    this.outAYF1Y = new Float64Array(maxParticles);
    this.outAYF2X = new Float64Array(maxParticles);
    this.outAYF2Y = new Float64Array(maxParticles);
    this.outEU1X = new Float64Array(maxParticles);
    this.outEU1Y = new Float64Array(maxParticles);
    this.outEU2X = new Float64Array(maxParticles);
    this.outEU2Y = new Float64Array(maxParticles);
    this.outIC1X = new Float64Array(maxParticles);
    this.outIC1Y = new Float64Array(maxParticles);
    this.outIC2X = new Float64Array(maxParticles);
    this.outIC2Y = new Float64Array(maxParticles);
    this.gmmRefX = new Float64Array(maxParticles);
    this.gmmRefY = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);

    this.modeX = new Float64Array(4);
    this.modeY = new Float64Array(4);
    this.modeW = new Float64Array(4);
    this.modeVar = new Float64Array(4);
    this.mixLogs = new Float64Array(4);
    this.mixVx = new Float64Array(4);
    this.mixVy = new Float64Array(4);
    this.modeHits = new Int32Array(4);
    this.histScratch = new Int32Array(256);

    this.evalOut = new Float64Array(10);
    this.schedA = new Float64Array(4);
    this.schedB = new Float64Array(4);
    this.ayfTmp = new Float64Array(10);
    this.pairTmpA = new Float64Array(3);
    this.pairTmpB = new Float64Array(3);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_AYF_X);
    this.modeY.set(GMM_AYF_Y);
    this.modeW.set(GMM_AYF_W);
    this.modeVar.set(GMM_AYF_VAR);
  }

  zeroFill() {
    this.knotX.fill(0.0); this.knotY.fill(0.0); this.knotVx.fill(0.0); this.knotVy.fill(0.0);
    this.x0x.fill(0.0); this.x0y.fill(0.0); this.rawX0x.fill(0.0); this.rawX0y.fill(0.0);
    this.zx.fill(0.0); this.zy.fill(0.0);
    this.weights.fill(0.0);
    this.otCost.fill(0.0); this.otU.fill(0.0); this.otV.fill(0.0);
    this.otP.fill(0); this.otWay.fill(0); this.otMinv.fill(0.0);
    this.otUsed.fill(0); this.otAssign.fill(0);
    this.testX0.fill(0.0); this.testY0.fill(0.0);
    this.outAYF1X.fill(0.0); this.outAYF1Y.fill(0.0);
    this.outAYF2X.fill(0.0); this.outAYF2Y.fill(0.0);
    this.outEU1X.fill(0.0); this.outEU1Y.fill(0.0);
    this.outEU2X.fill(0.0); this.outEU2Y.fill(0.0);
    this.outIC1X.fill(0.0); this.outIC1Y.fill(0.0);
    this.outIC2X.fill(0.0); this.outIC2Y.fill(0.0);
    this.gmmRefX.fill(0.0); this.gmmRefY.fill(0.0);
    this.probeArr.fill(0.0);
    this.modeX.fill(0.0); this.modeY.fill(0.0); this.modeW.fill(0.0); this.modeVar.fill(0.0);
    this.mixLogs.fill(0.0); this.mixVx.fill(0.0); this.mixVy.fill(0.0);
    this.modeHits.fill(0); this.histScratch.fill(0);
    this.evalOut.fill(0.0); this.schedA.fill(0.0); this.schedB.fill(0.0); this.ayfTmp.fill(0.0);
    this.pairTmpA.fill(0.0); this.pairTmpB.fill(0.0);
    this.metaScalars.fill(0.0); this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.knotX); addArr(this.knotY); addArr(this.knotVx); addArr(this.knotVy);
    addArr(this.x0x); addArr(this.x0y); addArr(this.rawX0x); addArr(this.rawX0y);
    addArr(this.zx); addArr(this.zy);
    addArr(this.weights);
    addArr(this.otCost); addArr(this.otU); addArr(this.otV); addArr(this.otP);
    addArr(this.otWay); addArr(this.otMinv); addArr(this.otUsed); addArr(this.otAssign);
    addArr(this.testX0); addArr(this.testY0);
    addArr(this.outAYF1X); addArr(this.outAYF1Y);
    addArr(this.outAYF2X); addArr(this.outAYF2Y);
    addArr(this.outEU1X); addArr(this.outEU1Y);
    addArr(this.outEU2X); addArr(this.outEU2Y);
    addArr(this.outIC1X); addArr(this.outIC1Y);
    addArr(this.outIC2X); addArr(this.outIC2Y);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.evalOut); addArr(this.schedA); addArr(this.schedB); addArr(this.ayfTmp);
    addArr(this.pairTmpA); addArr(this.pairTmpB);
    addArr(this.metaScalars); addArr(this.metaInts);
    return sum;
  }

  _solveHungarianInPlace(n) {
    const cost = this.otCost;
    const u = this.otU;
    const v = this.otV;
    const p = this.otP;
    const way = this.otWay;
    const minv = this.otMinv;
    const used = this.otUsed;
    const assign = this.otAssign;

    u.fill(0.0, 0, n + 1);
    v.fill(0.0, 0, n + 1);
    p.fill(0, 0, n + 1);
    way.fill(0, 0, n + 1);
    assign.fill(0, 0, n);

    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      minv.fill(1e30, 0, n + 1);
      used.fill(0, 0, n + 1);
      do {
        used[j0] = 1;
        const i0 = p[j0];
        let delta = 1e30;
        let j1 = 0;
        const rowOff = (i0 - 1) * n;
        for (let j = 1; j <= n; j++) {
          if (!used[j]) {
            const cur = cost[rowOff + (j - 1)] - u[i0] - v[j];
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

    for (let j = 1; j <= n; j++) {
      if (p[j] > 0) assign[p[j] - 1] = j - 1;
    }
  }

  sampleTargetGMM(rng, n, outX, outY) {
    for (let i = 0; i < n; i++) {
      const u = rng.nextUniform();
      let acc = 0.0;
      let chosen = 3;
      for (let k = 0; k < 4; k++) {
        acc += this.modeW[k];
        if (u <= acc) {
          chosen = k;
          break;
        }
      }
      const std = Math.sqrt(this.modeVar[chosen]);
      outX[i] = this.modeX[chosen] + std * rng.nextNormal();
      outY[i] = this.modeY[chosen] + std * rng.nextNormal();
    }
  }

  evalAnalyticalGMMVelocity(x, y, t, sigma0, outPair) {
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

    let wSum = 0.0, vx = 0.0, vy = 0.0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLogs[k] - maxLog);
      wSum += p;
      vx += p * this.mixVx[k];
      vy += p * this.mixVy[k];
    }
    const invW = 1.0 / Math.max(1e-18, wSum);
    outPair[0] = vx * invW;
    outPair[1] = vy * invW;
  }

  evalEmpiricalICFM(px, py, t, n, h0, h1, ridge, out) {
    const h = (1.0 - t) * h1 + t * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const alpha = 1.0 - t;

    let maxLogW = -1e30;
    for (let i = 0; i < n; i++) {
      const mx = alpha * this.rawX0x[i] + t * this.zx[i];
      const my = alpha * this.rawX0y[i] + t * this.zy[i];
      const dx = px - mx;
      const dy = py - my;
      const lw = -(dx * dx + dy * dy) * inv2H2;
      this.weights[i] = lw;
      if (lw > maxLogW) maxLogW = lw;
    }

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let b0x = 0, bdx = 0, bdy = 0;
    let b0y = 0, b2dx = 0, b2dy = 0;

    for (let i = 0; i < n; i++) {
      const w = Math.exp(this.weights[i] - maxLogW);
      if (w < 1e-12) continue;
      const mx = alpha * this.rawX0x[i] + t * this.zx[i];
      const my = alpha * this.rawX0y[i] + t * this.zy[i];
      const dx = mx - px;
      const dy = my - py;
      const vx = this.zx[i] - this.rawX0x[i];
      const vy = this.zy[i] - this.rawX0y[i];

      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
      b0x += w * vx; bdx += w * dx * vx; bdy += w * dy * vx;
      b0y += w * vy; b2dx += w * dx * vy; b2dy += w * dy * vy;
    }

    if (s0 < 1e-12) {
      out[0] = 0.0;
      out[1] = 0.0;
      return;
    }
    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;
    if (Math.abs(det) < 1e-12) {
      out[0] = b0x / s0;
      out[1] = b0y / s0;
      return;
    }
    const invDet = 1.0 / det;
    out[0] = (b0x * c00 + bdx * c01 + bdy * c02) * invDet;
    out[1] = (b0y * c00 + b2dx * c01 + b2dy * c02) * invDet;
  }

  buildDualFlowKnots(n, sigma0 = 1.0) {
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dt = -1.0 / totalSteps;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      this.evalAnalyticalGMMVelocity(x, y, 1.0, sigma0, pA);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = pA[0];
      this.knotVy[topOff + i] = pA[1];

      for (let step = 0; step < totalSteps; step++) {
        const t = 1.0 + step * dt;
        this.evalAnalyticalGMMVelocity(x, y, t, sigma0, pA);
        const k1x = pA[0], k1y = pA[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, t + 0.5 * dt, sigma0, pB);
        const k2x = pB[0], k2y = pB[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, t + 0.5 * dt, sigma0, pB);
        const k3x = pB[0], k3y = pB[1];
        this.evalAnalyticalGMMVelocity(x + dt * k3x, y + dt * k3y, Math.max(0.0, t + dt), sigma0, pB);
        x += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);

        const rem = totalSteps - (step + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const tKnot = kIdx / K;
          this.evalAnalyticalGMMVelocity(x, y, tKnot, sigma0, pA);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = pA[0];
          this.knotVy[off] = pA[1];
        }
      }
    }
  }

  /**
   * Zero-allocation Dual Flow Map Phi_{t->s}(px, py) + simultaneous Eulerian & Lagrangian residuals:
   *   out[0]=phiX, out[1]=phiY, out[2]=vx, out[3]=vy,
   *   out[4]=eulerResSq, out[5]=lagResSq, out[6]=ayfDualSq
   */
  evalDualFlowAYFFast(px, py, t, s, n, h0, h1, ridge, lambdaEuler, lambdaLag, sigma0, out) {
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
    const baseS0 = ks0 * n;
    const baseS1 = ks1 * n;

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

      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;

      bp0x += w * xS; bpdxx += w * dx * xS; bpdyx += w * dy * xS;
      bp0y += w * yS; bpdxy += w * dx * yS; bpdyy += w * dy * yS;

      bds0x += w * dsX; bdsdxx += w * dx * dsX; bdsdyx += w * dy * dsX;
      bds0y += w * dsY; bdsdxy += w * dx * dsY; bdsdyy += w * dy * dsY;

      bv0x += w * vX; bvdxx += w * dx * vX; bvdyx += w * dy * vX;
      bv0y += w * vY; bvdxy += w * dx * vY; bvdyy += w * dy * vY;

      sp0 += wp; spdx += wp * dxp; spdy += wp * dyp;
      spdxx += wp * dxp * dxp; spdxy += wp * dxp * dyp; spdyy += wp * dyp * dyp;

      pp0x += wp * xS; ppdxx += wp * dxp * xS; ppdyx += wp * dyp * xS;
      pp0y += wp * yS; ppdxy += wp * dxp * yS; ppdyy += wp * dyp * yS;
    }

    if (s0 < 1e-18) {
      let bestI = 0, bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const idxT0 = baseT0 + i;
        const idxT1 = baseT1 + i;
        const xT = h00t * this.knotX[idxT0] + h10t * this.knotVx[idxT0] + h01t * this.knotX[idxT1] + h11t * this.knotVx[idxT1];
        const yT = h00t * this.knotY[idxT0] + h10t * this.knotVy[idxT0] + h01t * this.knotY[idxT1] + h11t * this.knotVy[idxT1];
        const d2 = (xT - px) ** 2 + (yT - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      out[0] = h00s * this.knotX[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI];
      out[1] = h00s * this.knotY[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI];
      out[2] = 0.0; out[3] = 0.0; out[4] = 0.0; out[5] = 0.0; out[6] = 0.0;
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

    let phiX, phiY, dsPhiX, dsPhiY, vx, vy;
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

    const rEx = dtPhiX + dpxdx * vx + dpxdy * vy;
    const rEy = dtPhiY + dpydx * vx + dpydy * vy;
    const eulerResSq = rEx * rEx + rEy * rEy;

    this.evalAnalyticalGMMVelocity(phiX, phiY, s, sigma0, this.pairTmpA);
    const rLx = dsPhiX - this.pairTmpA[0];
    const rLy = dsPhiY - this.pairTmpA[1];
    const lagResSq = rLx * rLx + rLy * rLy;

    out[0] = phiX;
    out[1] = phiY;
    out[2] = vx;
    out[3] = vy;
    out[4] = eulerResSq;
    out[5] = lagResSq;
    out[6] = lambdaEuler * eulerResSq + lambdaLag * lagResSq;
  }

  sampleDualFlowNFE(zx, zy, nfe, n, h0, h1, ridge, sigma0, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalDualFlowAYFFast(zx, zy, 1.0, 0.0, n, h0, h1, ridge, 1.0, 1.0, sigma0, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    this.evalDualFlowAYFFast(zx, zy, 1.0, 0.5, n, h0, h1, ridge, 1.0, 1.0, sigma0, out);
    const mx = out[0], my = out[1];
    this.evalDualFlowAYFFast(mx, my, 0.5, 0.0, n, h0, h1, ridge, 1.0, 1.0, sigma0, out);
    outPair[0] = out[0];
    outPair[1] = out[1];
  }

  _analyticDualFlowInto(xtX, xtY, t, s, muX, muY, sigma1, sigma0, out) {
    linearScheduleAyf(t, sigma1, sigma0, this.schedA);
    linearScheduleAyf(s, sigma1, sigma0, this.schedB);
    const alphaT = this.schedA[0], sigT = this.schedA[2], dSigT = this.schedA[3];
    const alphaS = this.schedB[0], sigS = this.schedB[2], dSigS = this.schedB[3];

    const dx = xtX - alphaT * muX;
    const dy = xtY - alphaT * muY;
    const ratioT = dSigT / sigT;

    const vx = -muX + ratioT * dx;
    const vy = -muY + ratioT * dy;

    const scaleTS = sigS / sigT;
    const phiX = alphaS * muX + scaleTS * dx;
    const phiY = alphaS * muY + scaleTS * dy;

    const dPhiX = phiX - alphaS * muX;
    const dPhiY = phiY - alphaS * muY;
    const ratioS = dSigS / sigS;
    const vsX = -muX + ratioS * dPhiX;
    const vsY = -muY + ratioS * dPhiY;

    const dtPhiX = scaleTS * muX - (scaleTS * ratioT) * dx;
    const dtPhiY = scaleTS * muY - (scaleTS * ratioT) * dy;
    const resEulerX = dtPhiX + scaleTS * vx;
    const resEulerY = dtPhiY + scaleTS * vy;

    const dsPhiX = -muX + (dSigS / sigT) * dx;
    const dsPhiY = -muY + (dSigS / sigT) * dy;
    const resLagX = dsPhiX - vsX;
    const resLagY = dsPhiY - vsY;

    out[0] = vx; out[1] = vy;
    out[2] = phiX; out[3] = phiY;
    out[4] = resEulerX; out[5] = resEulerY;
    out[6] = resLagX; out[7] = resLagY;
  }

  solveGaussianDualFlowExact(rng, muX = 1.6, muY = -1.1, sigma1 = 0.42, sigma0 = 1.0, probeCount = 800) {
    this._initDefaultMixture();
    const exactVar = sigma1 * sigma1;
    let maxIdentityErr = 0.0;
    let maxEulerResidual = 0.0;
    let maxLagResidual = 0.0;
    let maxSemigroupErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanVelocityNorm = 0.0;

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.ayfTmp;

    for (let i = 0; i < probeCount; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tId = 0.61;
      linearScheduleAyf(tId, sigma1, sigma0, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticDualFlowInto(xtX, xtY, tId, tId, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[2] - xtX, tmp[3] - xtY);
      if (idErr > maxIdentityErr) maxIdentityErr = idErr;

      const tTest = 0.73, sTest = 0.29;
      linearScheduleAyf(tTest, sigma1, sigma0, this.schedA);
      const qX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const qY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticDualFlowInto(qX, qY, tTest, sTest, muX, muY, sigma1, sigma0, tmp);
      meanVelocityNorm += Math.hypot(tmp[0], tmp[1]);
      const eErr = Math.hypot(tmp[4], tmp[5]);
      const lErr = Math.hypot(tmp[6], tmp[7]);
      if (eErr > maxEulerResidual) maxEulerResidual = eErr;
      if (lErr > maxLagResidual) maxLagResidual = lErr;

      const tSG = 0.87, uSG = 0.53, sSG = 0.19;
      linearScheduleAyf(tSG, sigma1, sigma0, this.schedA);
      const xSGx = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xSGy = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticDualFlowInto(xSGx, xSGy, tSG, uSG, muX, muY, sigma1, sigma0, tmp);
      const pTUx = tmp[2], pTUy = tmp[3];
      this._analyticDualFlowInto(pTUx, pTUy, uSG, sSG, muX, muY, sigma1, sigma0, tmp);
      const pUSx = tmp[2], pUSy = tmp[3];
      this._analyticDualFlowInto(xSGx, xSGy, tSG, sSG, muX, muY, sigma1, sigma0, tmp);
      const sgErr = Math.hypot(pUSx - tmp[2], pUSy - tmp[3]);
      if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

      this._analyticDualFlowInto(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
      const x1NfeX = tmp[2], x1NfeY = tmp[3];
      this._analyticDualFlowInto(zX, zY, 1.0, 0.5, muX, muY, sigma1, sigma0, tmp);
      const mx2 = tmp[2], my2 = tmp[3];
      this._analyticDualFlowInto(mx2, my2, 0.5, 0.0, muX, muY, sigma1, sigma0, tmp);
      const err12 = Math.hypot(x1NfeX - tmp[2], x1NfeY - tmp[3]);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticDualFlowInto(rx, ry, tk, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[0], k1y = tmp[1];
        this._analyticDualFlowInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[0], k2y = tmp[1];
        this._analyticDualFlowInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[0], k3y = tmp[1];
        this._analyticDualFlowInto(rx + dt * k3x, ry + dt * k3y, tk + dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[0]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[1]);
      }
      const err1Rk4 = Math.hypot(x1NfeX - rx, x1NfeY - ry);
      if (err1Rk4 > max1vsRK4Err) max1vsRK4Err = err1Rk4;

      this._analyticDualFlowInto(x1NfeX, x1NfeY, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
      const rtErr = Math.hypot(tmp[2] - zX, tmp[3] - zY);
      if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

      sumX += x1NfeX; sumY += x1NfeY;
      sumX2 += x1NfeX * x1NfeX; sumY2 += x1NfeY * x1NfeY;
    }

    meanVelocityNorm /= probeCount;
    const estMeanX = sumX / probeCount;
    const estMeanY = sumY / probeCount;
    const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
    const estVarPerAxis = 0.5 * ((sumX2 / probeCount - estMeanX * estMeanX) + (sumY2 / probeCount - estMeanY * estMeanY));
    const varErr = Math.abs(estVarPerAxis - exactVar);

    return {
      probeCount,
      estMeanX: Number(estMeanX.toFixed(4)),
      estMeanY: Number(estMeanY.toFixed(4)),
      meanErr: Number(meanErr.toFixed(4)),
      estVarPerAxis: Number(estVarPerAxis.toFixed(5)),
      exactVarPerAxis: Number(exactVar.toFixed(5)),
      varErr: Number(varErr.toFixed(5)),
      meanVelocityNorm: Number(meanVelocityNorm.toFixed(3)),
      maxIdentityErr: Number(maxIdentityErr.toExponential(2)),
      maxEulerResidual: Number(maxEulerResidual.toExponential(2)),
      maxLagResidual: Number(maxLagResidual.toExponential(2)),
      maxSemigroupErr: Number(maxSemigroupErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFEDualFlowAB(
    rng,
    batchSize = 220,
    nParticles = 1000,
    h0 = 0.215,
    h1 = 0.045,
    ridge = 0.008,
    sigma0 = 1.0
  ) {
    this._initDefaultMixture();
    const N = Math.min(batchSize, this.maxBatch);
    const M = Math.min(nParticles, this.maxParticles);

    for (let i = 0; i < N; i++) {
      this.zx[i] = rng.nextNormal() * sigma0;
      this.zy[i] = rng.nextNormal() * sigma0;
    }
    this.sampleTargetGMM(rng, N, this.rawX0x, this.rawX0y);
    for (let i = 0; i < N; i++) {
      this.x0x[i] = this.rawX0x[i];
      this.x0y[i] = this.rawX0y[i];
    }

    for (let i = 0; i < N; i++) {
      const rowOff = i * N;
      for (let j = 0; j < N; j++) {
        const dx = this.zx[i] - this.rawX0x[j];
        const dy = this.zy[i] - this.rawX0y[j];
        this.otCost[rowOff + j] = dx * dx + dy * dy;
      }
    }
    this._solveHungarianInPlace(N);
    for (let i = 0; i < N; i++) {
      const targetIdx = this.otAssign[i];
      this.x0x[i] = this.rawX0x[targetIdx];
      this.x0y[i] = this.rawX0y[targetIdx];
    }

    this.buildDualFlowKnots(N, sigma0);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal() * sigma0;
      this.testY0[i] = rng.nextNormal() * sigma0;
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    let lEulerAyf = 0.0, lLagAyf = 0.0, lDualAyf = 0.0;
    let lEulerBase = 0.0, lLagBase = 0.0, lDualBase = 0.0;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const out = this.evalOut;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.sampleDualFlowNFE(zx, zy, 1, N, h0, h1, ridge, sigma0, pA);
      this.outAYF1X[i] = pA[0]; this.outAYF1Y[i] = pA[1];
      this.sampleDualFlowNFE(zx, zy, 2, N, h0, h1, ridge, sigma0, pA);
      this.outAYF2X[i] = pA[0]; this.outAYF2Y[i] = pA[1];

      this.evalAnalyticalGMMVelocity(zx, zy, 1.0, sigma0, pA);
      this.outEU1X[i] = zx - pA[0]; this.outEU1Y[i] = zy - pA[1];
      const eMidX = zx - 0.5 * pA[0], eMidY = zy - 0.5 * pA[1];
      this.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, sigma0, pB);
      this.outEU2X[i] = eMidX - 0.5 * pB[0]; this.outEU2Y[i] = eMidY - 0.5 * pB[1];

      this.evalEmpiricalICFM(zx, zy, 1.0, N, 0.24, 0.08, 0.025, pA);
      this.outIC1X[i] = zx - pA[0]; this.outIC1Y[i] = zy - pA[1];
      const iMidX = zx - 0.5 * pA[0], iMidY = zy - 0.5 * pA[1];
      this.evalEmpiricalICFM(iMidX, iMidY, 0.5, N, 0.24, 0.08, 0.025, pB);
      this.outIC2X[i] = iMidX - 0.5 * pB[0]; this.outIC2Y[i] = iMidY - 0.5 * pB[1];

      if (i < 200) {
        let px = zx, py = zy;
        const tStart = 1.0, tProbe = 0.73, sProbe = 0.29;
        const dT = (tProbe - tStart) / 8.0;
        for (let st = 0; st < 8; st++) {
          const tk = tStart + st * dT;
          this.evalAnalyticalGMMVelocity(px, py, tk, sigma0, pA);
          const k1x = pA[0], k1y = pA[1];
          this.evalAnalyticalGMMVelocity(px + 0.5 * dT * k1x, py + 0.5 * dT * k1y, tk + 0.5 * dT, sigma0, pB);
          const k2x = pB[0], k2y = pB[1];
          this.evalAnalyticalGMMVelocity(px + 0.5 * dT * k2x, py + 0.5 * dT * k2y, tk + 0.5 * dT, sigma0, pB);
          const k3x = pB[0], k3y = pB[1];
          this.evalAnalyticalGMMVelocity(px + dT * k3x, py + dT * k3y, tk + dT, sigma0, pB);
          px += (dT / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
          py += (dT / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
        }

        this.evalDualFlowAYFFast(px, py, tProbe, sProbe, N, h0, h1, ridge, 1.0, 1.0, sigma0, out);
        lEulerAyf += out[4];
        lLagAyf += out[5];
        lDualAyf += out[6];

        const eps = 1e-4;
        this.evalAnalyticalGMMVelocity(px, py, tProbe, sigma0, pA);
        const vx1 = pA[0], vy1 = pA[1];
        const phiEuX = px + (sProbe - tProbe) * vx1;
        const phiEuY = py + (sProbe - tProbe) * vy1;
        const px2 = px + eps * vx1, py2 = py + eps * vy1;
        this.evalAnalyticalGMMVelocity(px2, py2, tProbe + eps, sigma0, pB);
        const phiEu2X = px2 + (sProbe - (tProbe + eps)) * pB[0];
        const phiEu2Y = py2 + (sProbe - (tProbe + eps)) * pB[1];
        const dEuX = (phiEu2X - phiEuX) / eps;
        const dEuY = (phiEu2Y - phiEuY) / eps;
        const euEulerSq = dEuX * dEuX + dEuY * dEuY;

        this.evalAnalyticalGMMVelocity(phiEuX, phiEuY, sProbe, sigma0, pB);
        const dLagX = vx1 - pB[0];
        const dLagY = vy1 - pB[1];
        const euLagSq = dLagX * dLagX + dLagY * dLagY;

        lEulerBase += euEulerSq;
        lLagBase += euLagSq;
        lDualBase += euEulerSq + euLagSq;
      }
    }

    lEulerAyf /= 200.0; lLagAyf /= 200.0; lDualAyf /= 200.0;
    lEulerBase /= 200.0; lLagBase /= 200.0; lDualBase /= 200.0;

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Ayf(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
      this.modeHits.fill(0);
      let captured = 0;
      for (let i = 0; i < M; i++) {
        let bestK = 0, bestD2 = Infinity;
        for (let k = 0; k < 4; k++) {
          const dx = xs[i] - this.modeX[k];
          const dy = ys[i] - this.modeY[k];
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) { bestD2 = d2; bestK = k; }
        }
        if (bestD2 <= 0.45) { captured++; this.modeHits[bestK]++; }
      }
      const capturePct = (captured / M) * 100.0;
      let weightL1 = 0.0;
      const empW = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const w = captured > 0 ? this.modeHits[k] / captured : 0.0;
        empW[k] = Number(w.toFixed(3));
        weightL1 += Math.abs(w - this.modeW[k]);
      }
      return { mmd2, capturePct, weightL1, empW };
    };

    const rA1 = evalSet(this.outAYF1X, this.outAYF1Y);
    const rA2 = evalSet(this.outAYF2X, this.outAYF2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DAyf(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hA1 = differentialEntropy2DAyf(this.outAYF1X, this.outAYF1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hA2 = differentialEntropy2DAyf(this.outAYF2X, this.outAYF2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      ayfCapture1: Number(rA1.capturePct.toFixed(1)),
      ayfCapture2: Number(rA2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      ayfMMD2_1: Number(rA1.mmd2.toFixed(5)),
      ayfMMD2_2: Number(rA2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rA1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rI1.mmd2 / Math.max(1e-9, rA1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rA2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rI2.mmd2 / Math.max(1e-9, rA2.mmd2)).toFixed(2)),
      lEuler: Number(lEulerAyf.toFixed(5)),
      lEulerBase: Number(lEulerBase.toFixed(5)),
      eulerGain: Number((lEulerBase / Math.max(1e-12, lEulerAyf)).toFixed(2)),
      lLag: Number(lLagAyf.toFixed(5)),
      lLagBase: Number(lLagBase.toFixed(5)),
      lagGain: Number((lLagBase / Math.max(1e-12, lLagAyf)).toFixed(2)),
      lAyf: Number(lDualAyf.toFixed(5)),
      lAyfBase: Number(lDualBase.toFixed(5)),
      dualGain: Number((lDualBase / Math.max(1e-12, lDualAyf)).toFixed(2)),
      empWeightsAYF1: rA1.empW,
      weightL1AYF1: Number(rA1.weightL1.toFixed(4)),
      weightL1AYF2: Number(rA2.weightL1.toFixed(4)),
      deltaEntropyAYF1Bits: Number((hA1 - hPrior).toFixed(4)),
      deltaEntropyAYF2Bits: Number((hA2 - hPrior).toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng, iterations = 50000) {
    this._initDefaultMixture();
    const N = Math.min(220, this.maxBatch);
    for (let i = 0; i < N; i++) {
      this.zx[i] = rng.nextNormal();
      this.zy[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.x0x, this.x0y);
    this.buildDualFlowKnots(N, 1.0);

    const out = this.evalOut;
    for (let w = 0; w < 1000; w++) {
      this.evalDualFlowAYFFast(0.15, -0.25, 0.73, 0.29, N, 0.215, 0.045, 0.008, 1.0, 1.0, 1.0, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const tQ = 0.2 + ((iter & 7) * 0.1);
      const sQ = 0.05 + ((iter & 3) * 0.05);
      this.evalDualFlowAYFFast(px, py, tQ, sQ, N, 0.215, 0.045, 0.008, 1.0, 1.0, 1.0, out);
      if (Number.isFinite(out[0]) && Number.isFinite(out[1])) {
        checksum = (checksum + Math.round(Math.abs(out[0] + out[1]) * 100)) | 0;
      }
    }
    const elapsedMs = Math.max(0.05, performance.now() - t0);
    const meanUs = (elapsedMs / iterations) * 1000.0;
    return {
      iterations,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(meanUs.toFixed(4)),
      checksum,
    };
  }
}

/**
 * Runtime cognitive module integrating Eulerian-Lagrangian Dual Flow Maps (AYF)
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class DualFlowMapEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGAyf(2026748);
    this.solver = new FlatDualFlowAYFSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastAYFCapture1 = 0.0;
    this.lastAYFCapture2 = 0.0;
    this.lastDualGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianDualFlowExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026748);
    const r = this.solver.solveGaussianDualFlowExact(
      this.rng,
      opts.muX ?? 1.6,
      opts.muY ?? -1.1,
      opts.sigma1 ?? 0.42,
      opts.sigma0 ?? DEFAULT_DUAL_FLOW_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_DUAL_FLOW_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.maxEulerResidual;
    this.solver.metaScalars[3] = r.maxLagResidual;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiNfeGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026748);
    const r = this.solver.solveMultiNFEDualFlowAB(
      this.rng,
      opts.batchSize ?? DEFAULT_DUAL_FLOW_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_DUAL_FLOW_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_DUAL_FLOW_SPEC.h0,
      opts.h1 ?? DEFAULT_DUAL_FLOW_SPEC.h1,
      opts.ridge ?? DEFAULT_DUAL_FLOW_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_DUAL_FLOW_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastAYFCapture1 = r.ayfCapture1;
    this.lastAYFCapture2 = r.ayfCapture2;
    this.lastDualGain = r.dualGain;
    this.lastWeightL1 = r.weightL1AYF1;
    this.lastDeltaEntropyBits = r.deltaEntropyAYF2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropyAYF2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.ayfCapture1;
    this.solver.metaScalars[5] = r.ayfCapture2;
    this.solver.metaScalars[6] = r.dualGain;
    this.solver.metaScalars[7] = r.deltaEntropyAYF1Bits;
    this.solver.metaScalars[8] = r.deltaEntropyAYF2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[AYF Dual Flow] 1-NFE=${r.ayfCapture1}% / 2-NFE=${r.ayfCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, Dual residual ${r.dualGain}x tighter, dH2=${r.deltaEntropyAYF2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateDualResiduals(opts = {}) {
    return this.runMultiNfeGMMAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const badW = new Float64Array([0.4, 0.4, 0.4, 0.4]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.2, -0.3]);
      const badProbe = new Float64Array([Number.NaN, 0.1]);
      const probe = {
        dim: 2,
        batchSize: 220,
        nfe: 1,
        tTime: 0.73,
        sTime: 0.29,
        sigma0: 1.0,
        bandwidth: 0.215,
        lambdaEuler: 1.0,
        lambdaLag: 1.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 20; w++) validateDualFlowSpec(probe);

      this.rng.reset(748999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
        probe.tTime = 0.73; probe.sTime = 0.29; probe.sigma0 = 1.0; probe.bandwidth = 0.215;
        probe.lambdaEuler = 1.0; probe.lambdaLag = 1.0;
        probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 9;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 4;
        else if (mode === 2) probe.tTime = -0.08;
        else if (mode === 3) probe.sTime = 1.25;
        else if (mode === 4) probe.sigma0 = 0.0;
        else if (mode === 5) probe.bandwidth = -0.1;
        else if (mode === 6) probe.lambdaEuler = 0.0;
        else if (mode === 7) probe.lambdaLag = -0.5;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.weights = badW, probe.variances = badVar, validProbe);

        const chk = validateDualFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DAyf(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DAyf(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

      this.totalVetoes += vetoes;
      this.solver.metaInts[3] += vetoes;

      return {
        quarantined: vetoes === N,
        valid: false,
        trials: N,
        vetoes,
        deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
        elapsedMs: Number(elapsedMs.toFixed(3)),
        syncStallMs: 0.0,
      };
    }

    const chk = validateDualFlowSpec(opts);
    if (!chk.valid) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: chk.reason,
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  benchmarkStepSpeed(opts = {}) {
    this.rng.reset(opts.seed ?? 7485000);
    return this.solver.benchmarkSpeed50k(this.rng, opts.iterations ?? 50000);
  }

  benchmarkSpeed50k() {
    return this.benchmarkStepSpeed({ iterations: 50000 });
  }

  getNormalizedEntropy() {
    return this.lastNormalizedEntropy;
  }

  getSlabAbsSum() {
    return this.solver.getSlabAbsSum();
  }

  reset() {
    this.rng.reset();
    this.solver.zeroFill();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastAYFCapture1 = 0.0;
    this.lastAYFCapture2 = 0.0;
    this.lastDualGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const dualFlowMapEngine = new DualFlowMapEngine();
export const ayfEngine = dualFlowMapEngine;
