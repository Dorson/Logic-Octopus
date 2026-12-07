import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible MeanFlows (Geng et al.)
 * & Exact Jacobian-Vector Product (JVP) Average Velocity verification.
 */
class DeterministicRNGMF {
  constructor(seed = 2026746) {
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

export const DEFAULT_MEANFLOW_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.22,
  h1: 0.05,
  ridge: 0.008,
  probeCount: 400,
});

const GMM_MF_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_MF_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_MF_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_MF_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Dual-Time MeanFlow (r, t) & JVP evaluation:
 * rejects invalid dim (<1 or >16), batchSize (<8 or >1024), nfe (<1 or >4096),
 * rTime or tTime outside [0, 1], causal violation rTime > tTime, non-positive bandwidth/priorStd,
 * collapsed mixture variances, unnormalized weights, and non-finite (NaN/Inf) probe states.
 */
export function validateMeanFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, rTime, tTime, bandwidth, priorStd, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (typeof rTime !== "number" || !Number.isFinite(rTime) || rTime < 0.0 || rTime > 1.0) {
    return { valid: false, reason: "r_out_of_unit_interval" };
  }
  if (typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < 0.0 || tTime > 1.0) {
    return { valid: false, reason: "t_out_of_unit_interval" };
  }
  if (rTime > tTime + 1e-9) {
    return { valid: false, reason: "inverted_time_interval_r_gt_t" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (typeof priorStd !== "number" || !Number.isFinite(priorStd) || priorStd <= 1e-6) {
    return { valid: false, reason: "collapsed_prior_std" };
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

export function differentialEntropy2DMF(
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

export function differentialEntropy1DMF(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2MF(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function curvedScheduleMF(t, sigma1, out) {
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
  out[0] = alpha;
  out[1] = dAlpha;
  out[2] = d2Alpha;
  out[3] = sigma;
  out[4] = dSigma;
  out[5] = d2Sigma;
}

/**
 * Zero-allocation flat typed-array solver arena for MeanFlows + JVP Average Velocity,
 * C1 cubic Hermite marginal PF-ODE knots, 1-NFE & 2-NFE transport, and deterministic zeroFill() teardown.
 */
export class FlatMeanFlowJVPSolver {
  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;

    const knotSlots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(knotSlots);
    this.knotY = new Float64Array(knotSlots);
    this.knotVx = new Float64Array(knotSlots);
    this.knotVy = new Float64Array(knotSlots);

    this.z0x = new Float64Array(maxBatch);
    this.z0y = new Float64Array(maxBatch);
    this.z1x = new Float64Array(maxBatch);
    this.z1y = new Float64Array(maxBatch);
    this.weights = new Float64Array(maxBatch);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.outMF1X = new Float64Array(maxParticles);
    this.outMF1Y = new Float64Array(maxParticles);
    this.outMF2X = new Float64Array(maxParticles);
    this.outMF2Y = new Float64Array(maxParticles);
    this.outEU1X = new Float64Array(maxParticles);
    this.outEU1Y = new Float64Array(maxParticles);
    this.outEU2X = new Float64Array(maxParticles);
    this.outEU2Y = new Float64Array(maxParticles);
    this.outIC1X = new Float64Array(maxParticles);
    this.outIC1Y = new Float64Array(maxParticles);
    this.outIC2X = new Float64Array(maxParticles);
    this.outIC2Y = new Float64Array(maxParticles);
    this.outMeanX = new Float64Array(maxParticles);
    this.outMeanY = new Float64Array(maxParticles);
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

    this.gradOut = new Float64Array(12);
    this.schedA = new Float64Array(6);
    this.schedB = new Float64Array(6);
    this.jvpTmp = new Float64Array(6);
    this.pairTmpA = new Float64Array(2);
    this.pairTmpB = new Float64Array(2);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_MF_X);
    this.modeY.set(GMM_MF_Y);
    this.modeW.set(GMM_MF_W);
    this.modeVar.set(GMM_MF_VAR);
  }

  zeroFill() {
    this.knotX.fill(0.0);
    this.knotY.fill(0.0);
    this.knotVx.fill(0.0);
    this.knotVy.fill(0.0);
    this.z0x.fill(0.0);
    this.z0y.fill(0.0);
    this.z1x.fill(0.0);
    this.z1y.fill(0.0);
    this.weights.fill(0.0);
    this.testX0.fill(0.0);
    this.testY0.fill(0.0);
    this.outMF1X.fill(0.0);
    this.outMF1Y.fill(0.0);
    this.outMF2X.fill(0.0);
    this.outMF2Y.fill(0.0);
    this.outEU1X.fill(0.0);
    this.outEU1Y.fill(0.0);
    this.outEU2X.fill(0.0);
    this.outEU2Y.fill(0.0);
    this.outIC1X.fill(0.0);
    this.outIC1Y.fill(0.0);
    this.outIC2X.fill(0.0);
    this.outIC2Y.fill(0.0);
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
    this.modeHits.fill(0);
    this.histScratch.fill(0);
    this.gradOut.fill(0.0);
    this.schedA.fill(0.0);
    this.schedB.fill(0.0);
    this.jvpTmp.fill(0.0);
    this.pairTmpA.fill(0.0);
    this.pairTmpB.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.knotX); addArr(this.knotY); addArr(this.knotVx); addArr(this.knotVy);
    addArr(this.z0x); addArr(this.z0y); addArr(this.z1x); addArr(this.z1y);
    addArr(this.weights);
    addArr(this.testX0); addArr(this.testY0);
    addArr(this.outMF1X); addArr(this.outMF1Y);
    addArr(this.outMF2X); addArr(this.outMF2Y);
    addArr(this.outEU1X); addArr(this.outEU1Y);
    addArr(this.outEU2X); addArr(this.outEU2Y);
    addArr(this.outIC1X); addArr(this.outIC1Y);
    addArr(this.outIC2X); addArr(this.outIC2Y);
    addArr(this.outMeanX); addArr(this.outMeanY);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.gradOut); addArr(this.schedA); addArr(this.schedB); addArr(this.jvpTmp);
    addArr(this.pairTmpA); addArr(this.pairTmpB);
    addArr(this.metaScalars); addArr(this.metaInts);
    return sum;
  }

  evalAnalyticalGMMVelocity(x, y, t, out) {
    const omT = 1.0 - t;
    const vBase = omT * omT;
    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const mX = t * this.modeX[k];
      const mY = t * this.modeY[k];
      const vK = Math.max(1e-6, vBase + t * t * this.modeVar[k]);
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(this.modeW[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLogs[k] = lw;
      if (lw > maxLog) maxLog = lw;

      const cRatio = (-omT + t * this.modeVar[k]) * invVk;
      this.mixVx[k] = this.modeX[k] + cRatio * dx;
      this.mixVy[k] = this.modeY[k] + cRatio * dy;
    }
    let wSum = 0.0, vx = 0.0, vy = 0.0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLogs[k] - maxLog);
      wSum += p;
      vx += p * this.mixVx[k];
      vy += p * this.mixVy[k];
    }
    const invW = 1.0 / Math.max(1e-18, wSum);
    out[0] = vx * invW;
    out[1] = vy * invW;
  }

  sampleTargetGMM(rng, n, outX, outY) {
    const cum0 = this.modeW[0];
    const cum1 = cum0 + this.modeW[1];
    const cum2 = cum1 + this.modeW[2];
    for (let i = 0; i < n; i++) {
      const u = rng.nextUniform();
      const k = u < cum0 ? 0 : u < cum1 ? 1 : u < cum2 ? 2 : 3;
      const sd = Math.sqrt(this.modeVar[k]);
      outX[i] = this.modeX[k] + sd * rng.nextNormal();
      outY[i] = this.modeY[k] + sd * rng.nextNormal();
    }
  }

  evalEmpiricalICFM(qx, qy, t, batchN, h0 = 0.24, h1 = 0.08, ridge = 0.025, out) {
    const h = h0 * (1.0 - t) + h1 * t;
    const inv2h2 = 1.0 / (2.0 * h * h);
    let wSum = 0.0;
    let mx = 0.0, my = 0.0, mvx = 0.0, mvy = 0.0;
    let xx = 0.0, xy = 0.0, yy = 0.0;
    let xvx = 0.0, yvx = 0.0, xvy = 0.0, yvy = 0.0;

    for (let i = 0; i < batchN; i++) {
      const z0x = this.z0x[i], z0y = this.z0y[i];
      const z1x = this.z1x[i], z1y = this.z1y[i];
      const px = (1.0 - t) * z0x + t * z1x;
      const py = (1.0 - t) * z0y + t * z1y;
      const vx = z1x - z0x, vy = z1y - z0y;
      const dx = px - qx, dy = py - qy;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2);
      wSum += w;
      mx += w * dx; my += w * dy;
      mvx += w * vx; mvy += w * vy;
      xx += w * dx * dx; xy += w * dx * dy; yy += w * dy * dy;
      xvx += w * dx * vx; yvx += w * dy * vx;
      xvy += w * dx * vy; yvy += w * dy * vy;
    }
    if (wSum < 1e-18) {
      out[0] = 0.0;
      out[1] = 0.0;
      return;
    }
    const invW = 1.0 / wSum;
    const dmx = mx * invW, dmy = my * invW;
    const v0x = mvx * invW, v0y = mvy * invW;
    const c00 = xx * invW - dmx * dmx + ridge;
    const c01 = xy * invW - dmx * dmy;
    const c11 = yy * invW - dmy * dmy + ridge;
    const rhs0x = xvx * invW - dmx * v0x;
    const rhs0y = yvx * invW - dmy * v0x;
    const rhs1x = xvy * invW - dmx * v0y;
    const rhs1y = yvy * invW - dmy * v0y;
    const det = c00 * c11 - c01 * c01;
    const invDet = Math.abs(det) > 1e-12 ? 1.0 / det : 0.0;
    out[0] = v0x - (((c11 * rhs0x - c01 * rhs0y) * invDet) * dmx + ((-c01 * rhs0x + c00 * rhs0y) * invDet) * dmy);
    out[1] = v0y - (((c11 * rhs1x - c01 * rhs1y) * invDet) * dmx + ((-c01 * rhs1x + c00 * rhs1y) * invDet) * dmy);
  }

  buildMarginalFlowKnots(batchN) {
    const N = Math.min(batchN, this.maxBatch);
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dt = 1.0 / totalSteps;
    const k1 = this.pairTmpA;
    const k2 = this.pairTmpB;

    for (let i = 0; i < N; i++) {
      let x = this.z0x[i];
      let y = this.z0y[i];
      this.evalAnalyticalGMMVelocity(x, y, 0.0, k1);
      this.knotX[i] = x;
      this.knotY[i] = y;
      this.knotVx[i] = k1[0];
      this.knotVy[i] = k1[1];

      for (let s = 0; s < totalSteps; s++) {
        const tau = s * dt;
        this.evalAnalyticalGMMVelocity(x, y, tau, k1);
        const k1x = k1[0], k1y = k1[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, tau + 0.5 * dt, k2);
        const k2x = k2[0], k2y = k2[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, tau + 0.5 * dt, k2);
        const k3x = k2[0], k3y = k2[1];
        this.evalAnalyticalGMMVelocity(x + dt * k3x, y + dt * k3y, Math.min(1.0, tau + dt), k2);
        const k4x = k2[0], k4y = k2[1];

        x += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
        y += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + k4y);

        if ((s + 1) % subSteps === 0) {
          const kIdx = (s + 1) / subSteps;
          const off = kIdx * N + i;
          this.evalAnalyticalGMMVelocity(x, y, kIdx / K, k1);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = k1[0];
          this.knotVy[off] = k1[1];
        }
      }
    }
  }

  evalMeanFlowRawInto(px, py, r, t, batchN, h0 = 0.22, h1 = 0.05, ridge = 0.008, out = this.gradOut, outOff = 6) {
    const N = batchN;
    const K = this.knotDivs;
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

    let s0 = 0.0, sdx = 0.0, sdy = 0.0, sdxx = 0.0, sdxy = 0.0, sdyy = 0.0;
    let b0x = 0.0, bdx = 0.0, bdy = 0.0, b0y = 0.0, b2dx = 0.0, b2dy = 0.0;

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

      let uxa, uya;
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

      s0 += w; sdx += w * dx; sdy += w * dy; sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;
      b0x += w * uxa; bdx += w * dx * uxa; bdy += w * dy * uxa;
      b0y += w * uya; b2dx += w * dx * uya; b2dy += w * dy * uya;
    }

    if (s0 < 1e-18) {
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
      s0 = 0.0; sdx = 0.0; sdy = 0.0; sdxx = 0.0; sdxy = 0.0; sdyy = 0.0;
      b0x = 0.0; bdx = 0.0; bdy = 0.0; b0y = 0.0; b2dx = 0.0; b2dy = 0.0;
      for (let i = 0; i < N; i++) {
        const w = Math.exp(this.weights[i] - maxLogW);
        if (w < 1e-12) continue;
        const iR0 = baseR0 + i, iR1 = baseR1 + i;
        const x0k = this.knotX[iR0], y0k = this.knotY[iR0], vx0k = this.knotVx[iR0], vy0k = this.knotVy[iR0];
        const x1k = this.knotX[iR1], y1k = this.knotY[iR1], vx1k = this.knotVx[iR1], vy1k = this.knotVy[iR1];
        const rx = h00r * x0k + h10r * vx0k + h01r * x1k + h11r * vx1k;
        const ry = h00r * y0k + h10r * vy0k + h01r * y1k + h11r * vy1k;
        let uxa, uya;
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
      if (s0 < 1e-18) {
        out[outOff] = 0.0;
        out[outOff + 1] = 0.0;
        return;
      }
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

  evalMeanFlowForwardJVPFast(px, py, r, t, batchN, h0 = 0.22, h1 = 0.05, ridge = 0.008, out = this.gradOut) {
    const N = batchN;
    const K = this.knotDivs;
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

    let s0 = 0.0, sdx = 0.0, sdy = 0.0, sdxx = 0.0, sdxy = 0.0, sdyy = 0.0;
    let bu0x = 0.0, budxx = 0.0, budyx = 0.0;
    let bu0y = 0.0, budxy = 0.0, budyy = 0.0;
    let bv0x = 0.0, bvdxx = 0.0, bvdyx = 0.0;
    let bv0y = 0.0, bvdxy = 0.0, bvdyy = 0.0;

    let ps0 = 0.0, psdx = 0.0, psdy = 0.0, psdxx = 0.0, psdxy = 0.0, psdyy = 0.0;
    let pb0x = 0.0, pbdx = 0.0, pbdy = 0.0, pb0y = 0.0, pb2dx = 0.0, pb2dy = 0.0;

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
        tx = h00t * this.knotX[iT0] + h10t * this.knotVx[iT0] + h01t * this.knotX[iT1] + h11t * this.knotVx[iT1];
        ty = h00t * this.knotY[iT0] + h10t * this.knotVy[iT0] + h01t * this.knotY[iT1] + h11t * this.knotVy[iT1];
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
      this.evalMeanFlowRawInto(px, py, r, t, batchN, h0, h1, ridge, out, 6);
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

  sampleMeanFlowNFE(z0x, z0y, nfe, batchN, h0 = 0.22, h1 = 0.05, ridge = 0.008, out = this.pairTmpA) {
    let x = z0x, y = z0y;
    const dt = 1.0 / nfe;
    for (let s = 0; s < nfe; s++) {
      const r = s * dt;
      const t = (s + 1) * dt;
      this.evalMeanFlowRawInto(x, y, r, t, batchN, h0, h1, ridge, this.gradOut, 6);
      x += dt * this.gradOut[6];
      y += dt * this.gradOut[7];
    }
    out[0] = x;
    out[1] = y;
  }

  _analyticBackward(zx, zy, r, t, muX, muY, sigma1, out) {
    curvedScheduleMF(t, sigma1, this.schedA);
    const alphaT = this.schedA[0], dAlphaT = this.schedA[1], d2AlphaT = this.schedA[2];
    const sigT = this.schedA[3], dSigT = this.schedA[4], d2SigT = this.schedA[5];
    const dx = zx - alphaT * muX;
    const dy = zy - alphaT * muY;
    const sigRatio = dSigT / sigT;
    const vx = dAlphaT * muX + sigRatio * dx;
    const vy = dAlphaT * muY + sigRatio * dy;

    const dt = t - r;
    if (Math.abs(dt) < 1e-7) {
      const A = dAlphaT - 0.5 * dt * d2AlphaT;
      const B = sigRatio - 0.5 * dt * (d2SigT / sigT);
      const dAt = 0.5 * d2AlphaT;
      const dBt = 0.5 * (d2SigT / sigT) - sigRatio * sigRatio;
      out[0] = A * muX + B * dx;
      out[1] = A * muY + B * dy;
      out[2] = vx;
      out[3] = vy;
      out[4] = dAt * muX + (dBt + B * sigRatio) * dx;
      out[5] = dAt * muY + (dBt + B * sigRatio) * dy;
      return;
    }

    curvedScheduleMF(r, sigma1, this.schedB);
    const alphaR = this.schedB[0], sigR = this.schedB[3];
    const A = (alphaT - alphaR) / dt;
    const B = (sigT - sigR) / (dt * sigT);
    const ux = A * muX + B * dx;
    const uy = A * muY + B * dy;
    const dAt = (dAlphaT - A) / dt;
    const dBt = (dSigT / (dt * sigT)) - (B / dt) - B * sigRatio;
    const coeffDx = dBt + B * sigRatio;
    out[0] = ux;
    out[1] = uy;
    out[2] = vx;
    out[3] = vy;
    out[4] = dAt * muX + coeffDx * dx;
    out[5] = dAt * muY + coeffDx * dy;
  }

  _analyticForward(zx, zy, r, t, muX, muY, sigma1, out) {
    curvedScheduleMF(r, sigma1, this.schedB);
    const alphaR = this.schedB[0], dAlphaR = this.schedB[1], d2AlphaR = this.schedB[2];
    const sigR = this.schedB[3], dSigR = this.schedB[4], d2SigR = this.schedB[5];
    const dx = zx - alphaR * muX;
    const dy = zy - alphaR * muY;
    const sigRatioR = dSigR / sigR;
    const vx = dAlphaR * muX + sigRatioR * dx;
    const vy = dAlphaR * muY + sigRatioR * dy;

    const dt = t - r;
    if (Math.abs(dt) < 1e-7) {
      const A = dAlphaR + 0.5 * dt * d2AlphaR;
      const B = sigRatioR + 0.5 * dt * (d2SigR / sigR);
      const dAr = 0.5 * d2AlphaR;
      const dBr = 0.5 * (d2SigR / sigR) - sigRatioR * sigRatioR;
      out[0] = A * muX + B * dx;
      out[1] = A * muY + B * dy;
      out[2] = vx;
      out[3] = vy;
      out[4] = dAr * muX + (dBr + B * sigRatioR) * dx;
      out[5] = dAr * muY + (dBr + B * sigRatioR) * dy;
      return;
    }

    curvedScheduleMF(t, sigma1, this.schedA);
    const alphaT = this.schedA[0], sigT = this.schedA[3];
    const A = (alphaT - alphaR) / dt;
    const B = (sigT - sigR) / (dt * sigR);
    const ux = A * muX + B * dx;
    const uy = A * muY + B * dy;
    const dAr = (-dAlphaR + A) / dt;
    const dBr = (-dSigR / (dt * sigR)) + (B / dt) - B * sigRatioR;
    const coeffDx = dBr + B * sigRatioR;
    out[0] = ux;
    out[1] = uy;
    out[2] = vx;
    out[3] = vy;
    out[4] = dAr * muX + coeffDx * dx;
    out[5] = dAr * muY + coeffDx * dy;
  }

  solveGaussianJVPExact(rng, muX = 1.6, muY = -1.1, sigma1 = 0.42, probeCount = 400) {
    this._initDefaultMixture();
    const exactVar = sigma1 * sigma1;
    let maxContinuityErr = 0.0;
    let maxBwdJvpErr = 0.0;
    let maxFwdJvpErr = 0.0;
    let maxSemigroupErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanJvpMag = 0.0;

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    const rkSteps = 32;
    const hRk = 1.0 / rkSteps;

    for (let i = 0; i < probeCount; i++) {
      const z0x = rng.nextNormal();
      const z0y = rng.nextNormal();

      const tLim = 0.63;
      curvedScheduleMF(tLim, sigma1, this.schedA);
      const ztxLim = this.schedA[0] * muX + this.schedA[3] * z0x;
      const ztyLim = this.schedA[0] * muY + this.schedA[3] * z0y;
      this._analyticBackward(ztxLim, ztyLim, tLim - 1e-8, tLim, muX, muY, sigma1, this.jvpTmp);
      const nearUx = this.jvpTmp[0], nearUy = this.jvpTmp[1];
      this._analyticBackward(ztxLim, ztyLim, tLim, tLim, muX, muY, sigma1, this.jvpTmp);
      const contErr = Math.hypot(nearUx - this.jvpTmp[2], nearUy - this.jvpTmp[3]);
      if (contErr > maxContinuityErr) maxContinuityErr = contErr;

      const rTest = 0.19, tTest = 0.78;
      curvedScheduleMF(tTest, sigma1, this.schedA);
      const ztx = this.schedA[0] * muX + this.schedA[3] * z0x;
      const zty = this.schedA[0] * muY + this.schedA[3] * z0y;
      this._analyticBackward(ztx, zty, rTest, tTest, muX, muY, sigma1, this.jvpTmp);
      const bwdErr = Math.hypot(
        this.jvpTmp[0] - (this.jvpTmp[2] - (tTest - rTest) * this.jvpTmp[4]),
        this.jvpTmp[1] - (this.jvpTmp[3] - (tTest - rTest) * this.jvpTmp[5])
      );
      if (bwdErr > maxBwdJvpErr) maxBwdJvpErr = bwdErr;
      meanJvpMag += Math.hypot(this.jvpTmp[4], this.jvpTmp[5]);

      curvedScheduleMF(rTest, sigma1, this.schedB);
      const zrx = this.schedB[0] * muX + this.schedB[3] * z0x;
      const zry = this.schedB[0] * muY + this.schedB[3] * z0y;
      this._analyticForward(zrx, zry, rTest, tTest, muX, muY, sigma1, this.jvpTmp);
      const fwdErr = Math.hypot(
        this.jvpTmp[0] - (this.jvpTmp[2] + (tTest - rTest) * this.jvpTmp[4]),
        this.jvpTmp[1] - (this.jvpTmp[3] + (tTest - rTest) * this.jvpTmp[5])
      );
      if (fwdErr > maxFwdJvpErr) maxFwdJvpErr = fwdErr;

      // Non-dyadic semigroup additivity (r=0.10, s=0.37, t=0.83)
      const rSG = 0.10, sSG = 0.37, tSG = 0.83;
      curvedScheduleMF(tSG, sigma1, this.schedA);
      const zSGx = this.schedA[0] * muX + this.schedA[3] * z0x;
      const zSGy = this.schedA[0] * muY + this.schedA[3] * z0y;
      this._analyticBackward(zSGx, zSGy, rSG, tSG, muX, muY, sigma1, this.jvpTmp);
      const uRTx = this.jvpTmp[0], uRTy = this.jvpTmp[1];
      this._analyticBackward(zSGx, zSGy, sSG, tSG, muX, muY, sigma1, this.jvpTmp);
      const uSTx = this.jvpTmp[0], uSTy = this.jvpTmp[1];
      const zsX = zSGx - (tSG - sSG) * uSTx;
      const zsY = zSGy - (tSG - sSG) * uSTy;
      this._analyticBackward(zsX, zsY, rSG, sSG, muX, muY, sigma1, this.jvpTmp);
      const sgErr = Math.hypot(
        (tSG - rSG) * uRTx - ((tSG - sSG) * uSTx + (sSG - rSG) * this.jvpTmp[0]),
        (tSG - rSG) * uRTy - ((tSG - sSG) * uSTy + (sSG - rSG) * this.jvpTmp[1])
      );
      if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

      // 1-NFE Forward [0 -> 1]
      this._analyticForward(z0x, z0y, 0.0, 1.0, muX, muY, sigma1, this.jvpTmp);
      const x1Nfe = z0x + this.jvpTmp[0];
      const y1Nfe = z0y + this.jvpTmp[1];

      // 2-NFE Forward [0 -> 0.5 -> 1]
      this._analyticForward(z0x, z0y, 0.0, 0.5, muX, muY, sigma1, this.jvpTmp);
      const mx2 = z0x + 0.5 * this.jvpTmp[0];
      const my2 = z0y + 0.5 * this.jvpTmp[1];
      this._analyticForward(mx2, my2, 0.5, 1.0, muX, muY, sigma1, this.jvpTmp);
      const x2Nfe = mx2 + 0.5 * this.jvpTmp[0];
      const y2Nfe = my2 + 0.5 * this.jvpTmp[1];
      const err12 = Math.hypot(x1Nfe - x2Nfe, y1Nfe - y2Nfe);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      // 32-step RK4 ground-truth rollout
      let rx = z0x, ry = z0y;
      for (let k = 0; k < rkSteps; k++) {
        const tk = k * hRk;
        this._analyticForward(rx, ry, tk, tk, muX, muY, sigma1, this.jvpTmp);
        const k1x = this.jvpTmp[2], k1y = this.jvpTmp[3];
        this._analyticForward(rx + 0.5 * hRk * k1x, ry + 0.5 * hRk * k1y, tk + 0.5 * hRk, tk + 0.5 * hRk, muX, muY, sigma1, this.jvpTmp);
        const k2x = this.jvpTmp[2], k2y = this.jvpTmp[3];
        this._analyticForward(rx + 0.5 * hRk * k2x, ry + 0.5 * hRk * k2y, tk + 0.5 * hRk, tk + 0.5 * hRk, muX, muY, sigma1, this.jvpTmp);
        const k3x = this.jvpTmp[2], k3y = this.jvpTmp[3];
        this._analyticForward(rx + hRk * k3x, ry + hRk * k3y, tk + hRk, tk + hRk, muX, muY, sigma1, this.jvpTmp);
        rx += (hRk / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + this.jvpTmp[2]);
        ry += (hRk / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + this.jvpTmp[3]);
      }
      const err1Rk = Math.hypot(x1Nfe - rx, y1Nfe - ry);
      if (err1Rk > max1vsRK4Err) max1vsRK4Err = err1Rk;

      // Forward-Backward exact round-trip
      this._analyticBackward(x1Nfe, y1Nfe, 0.0, 1.0, muX, muY, sigma1, this.jvpTmp);
      const rtErr = Math.hypot((x1Nfe - this.jvpTmp[0]) - z0x, (y1Nfe - this.jvpTmp[1]) - z0y);
      if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

      sumX += x1Nfe;
      sumY += y1Nfe;
      sumX2 += x1Nfe * x1Nfe;
      sumY2 += y1Nfe * y1Nfe;
    }

    meanJvpMag /= probeCount;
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
      meanJvpMagnitude: Number(meanJvpMag.toFixed(3)),
      maxContinuityErr: Number(maxContinuityErr.toExponential(2)),
      maxBwdJvpErr: Number(maxBwdJvpErr.toExponential(2)),
      maxFwdJvpErr: Number(maxFwdJvpErr.toExponential(2)),
      maxSemigroupErr: Number(maxSemigroupErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFEMeanFlowAB(rng, batchSize = 220, nParticles = 1000, h0 = 0.22, h1 = 0.05, ridge = 0.008) {
    this._initDefaultMixture();
    const N = Math.min(batchSize, this.maxBatch);
    const M = Math.min(nParticles, this.maxParticles);

    for (let i = 0; i < N; i++) {
      this.z0x[i] = rng.nextNormal();
      this.z0y[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.z1x, this.z1y);
    this.buildMarginalFlowKnots(N);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal();
      this.testY0[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    let meanX = 0.0, meanY = 0.0;
    for (let i = 0; i < N; i++) {
      meanX += this.z1x[i];
      meanY += this.z1y[i];
    }
    meanX /= N;
    meanY /= N;
    for (let i = 0; i < M; i++) {
      this.outMeanX[i] = meanX;
      this.outMeanY[i] = meanY;
    }

    let lmfMeanFlow = 0.0;
    let lmfEuler = 0.0;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const jOut = this.gradOut;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i];
      const zy = this.testY0[i];

      this.sampleMeanFlowNFE(zx, zy, 1, N, h0, h1, ridge, pA);
      this.outMF1X[i] = pA[0];
      this.outMF1Y[i] = pA[1];

      this.sampleMeanFlowNFE(zx, zy, 2, N, h0, h1, ridge, pA);
      this.outMF2X[i] = pA[0];
      this.outMF2Y[i] = pA[1];

      // Naive Flow Euler baseline (instantaneous v(z,t) ignoring two-time JVP average curvature)
      this.evalAnalyticalGMMVelocity(zx, zy, 0.0, pA);
      const v0x = pA[0], v0y = pA[1];
      this.outEU1X[i] = zx + v0x;
      this.outEU1Y[i] = zy + v0y;
      const eMidX = zx + 0.5 * v0x, eMidY = zy + 0.5 * v0y;
      this.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, pB);
      this.outEU2X[i] = eMidX + 0.5 * pB[0];
      this.outEU2Y[i] = eMidY + 0.5 * pB[1];

      // Independent coupling CFM baseline
      this.evalEmpiricalICFM(zx, zy, 0.0, N, 0.24, 0.08, 0.025, pA);
      this.outIC1X[i] = zx + pA[0];
      this.outIC1Y[i] = zy + pA[1];
      const iMidX = zx + 0.5 * pA[0], iMidY = zy + 0.5 * pA[1];
      this.evalEmpiricalICFM(iMidX, iMidY, 0.5, N, 0.24, 0.08, 0.025, pB);
      this.outIC2X[i] = iMidX + 0.5 * pB[0];
      this.outIC2Y[i] = iMidY + 0.5 * pB[1];

      if (i < 200) {
        this.evalAnalyticalGMMVelocity(zx, zy, 0.0, pA);
        this.evalAnalyticalGMMVelocity(zx + 0.075 * pA[0], zy + 0.075 * pA[1], 0.075, pB);
        const px = zx + 0.15 * pB[0];
        const py = zy + 0.15 * pB[1];
        this.evalMeanFlowForwardJVPFast(px, py, 0.15, 0.72, N, h0, h1, ridge, jOut);
        lmfMeanFlow += jOut[4];
        const dxE = jOut[0] - jOut[2];
        const dyE = jOut[1] - jOut[3];
        lmfEuler += dxE * dxE + dyE * dyE;
      }
    }

    lmfMeanFlow /= 200.0;
    lmfEuler /= 200.0;

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2MF(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
      this.modeHits.fill(0);
      let captured = 0;
      for (let i = 0; i < M; i++) {
        let bestK = 0;
        let bestD2 = Infinity;
        for (let k = 0; k < 4; k++) {
          const dx = xs[i] - this.modeX[k];
          const dy = ys[i] - this.modeY[k];
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestK = k;
          }
        }
        if (bestD2 <= 0.45) {
          captured++;
          this.modeHits[bestK]++;
        }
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

    const rMF1 = evalSet(this.outMF1X, this.outMF1Y);
    const rMF2 = evalSet(this.outMF2X, this.outMF2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);
    const rMean = evalSet(this.outMeanX, this.outMeanY);

    const hPrior = differentialEntropy2DMF(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hMF1 = differentialEntropy2DMF(this.outMF1X, this.outMF1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hMF2 = differentialEntropy2DMF(this.outMF2X, this.outMF2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rMF1.mmd2);
    const mmdGain1VsInd = rI1.mmd2 / Math.max(1e-9, rMF1.mmd2);
    const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rMF2.mmd2);
    const mmdGain2VsInd = rI2.mmd2 / Math.max(1e-9, rMF2.mmd2);
    const lmfGain = lmfEuler / Math.max(1e-12, lmfMeanFlow);

    return {
      batchSize: N,
      nParticles: M,
      mfCapture1: Number(rMF1.capturePct.toFixed(1)),
      mfCapture2: Number(rMF2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      meanCapture1: Number(rMean.capturePct.toFixed(1)),
      mfMMD2_1: Number(rMF1.mmd2.toFixed(5)),
      mfMMD2_2: Number(rMF2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      indMMD2_2: Number(rI2.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number(mmdGain1VsEuler.toFixed(2)),
      mmdGain1VsInd: Number(mmdGain1VsInd.toFixed(2)),
      mmdGain2VsEuler: Number(mmdGain2VsEuler.toFixed(2)),
      mmdGain2VsInd: Number(mmdGain2VsInd.toFixed(2)),
      lmfMeanFlow: Number(lmfMeanFlow.toFixed(5)),
      lmfEuler: Number(lmfEuler.toFixed(5)),
      lmfGain: Number(lmfGain.toFixed(2)),
      empWeightsMF1: rMF1.empW,
      weightL1MF1: Number(rMF1.weightL1.toFixed(4)),
      weightL1MF2: Number(rMF2.weightL1.toFixed(4)),
      deltaEntropyMF1Bits: Number((hMF1 - hPrior).toFixed(4)),
      deltaEntropyMF2Bits: Number((hMF2 - hPrior).toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng, iterations = 50000) {
    this._initDefaultMixture();
    const N = Math.min(220, this.maxBatch);
    for (let i = 0; i < N; i++) {
      this.z0x[i] = rng.nextNormal();
      this.z0y[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.z1x, this.z1y);
    this.buildMarginalFlowKnots(N);

    const out = this.gradOut;
    for (let w = 0; w < 1000; w++) {
      this.evalMeanFlowForwardJVPFast(0.15, -0.25, 0.15, 0.72, N, 0.22, 0.05, 0.008, out);
    }

    const ITERS = iterations;
    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < ITERS; iter++) {
      const zx = ((iter & 63) - 32) * 0.04;
      const zy = (((iter >>> 6) & 63) - 32) * 0.04;
      const r = 0.05 + ((iter & 7) * 0.05);
      const t = Math.min(1.0, r + 0.35);
      this.evalMeanFlowForwardJVPFast(zx, zy, r, t, N, 0.22, 0.05, 0.008, out);
      if (Number.isFinite(out[0]) && Number.isFinite(out[1])) {
        checksum = (checksum + Math.round(Math.abs(out[0] + out[1]) * 100)) | 0;
      }
    }
    const elapsedMs = Math.max(0.05, performance.now() - t0);
    const meanUs = (elapsedMs / ITERS) * 1000.0;
    return {
      iterations: ITERS,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(meanUs.toFixed(4)),
      checksum,
    };
  }
}

/**
 * Runtime cognitive module integrating MeanFlows + Exact JVP Average Velocity
 * into Logic-Octopus with zero-allocation flat typed-array slabs and deterministic zero-fill teardown.
 */
export class MeanFlowJVPEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGMF(2026746);
    this.solver = new FlatMeanFlowJVPSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastMFCapture1 = 0.0;
    this.lastMFCapture2 = 0.0;
    this.lastLMFGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianJVPExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026746);
    const r = this.solver.solveGaussianJVPExact(
      this.rng,
      opts.muX ?? 1.6,
      opts.muY ?? -1.1,
      opts.sigma1 ?? 0.42,
      opts.probeCount ?? DEFAULT_MEANFLOW_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.maxContinuityErr;
    this.solver.metaScalars[3] = r.maxFwdJvpErr;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiNfeGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026746);
    const r = this.solver.solveMultiNFEMeanFlowAB(
      this.rng,
      opts.batchSize ?? DEFAULT_MEANFLOW_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_MEANFLOW_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_MEANFLOW_SPEC.h0,
      opts.h1 ?? DEFAULT_MEANFLOW_SPEC.h1,
      opts.ridge ?? DEFAULT_MEANFLOW_SPEC.ridge
    );
    this.totalEvaluations++;
    this.lastMFCapture1 = r.mfCapture1;
    this.lastMFCapture2 = r.mfCapture2;
    this.lastLMFGain = r.lmfGain;
    this.lastWeightL1 = r.weightL1MF1;
    this.lastDeltaEntropyBits = r.deltaEntropyMF2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropyMF2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.mfCapture1;
    this.solver.metaScalars[5] = r.mfCapture2;
    this.solver.metaScalars[6] = r.lmfGain;
    this.solver.metaScalars[7] = r.deltaEntropyMF1Bits;
    this.solver.metaScalars[8] = r.deltaEntropyMF2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[MeanFlow JVP] 1-NFE=${r.mfCapture1}% / 2-NFE=${r.mfCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, JVP defect ${r.lmfGain}x tighter, dH2=${r.deltaEntropyMF2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateContinuousJvpGapAndEntropy(opts = {}) {
    return this.runMultiNfeGMMAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const badW = new Float64Array([0.5, 0.5, 0.5, 0.5]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.2, -0.4]);
      const badProbe = new Float64Array([Number.NaN, 0.0]);
      const probe = {
        dim: 2,
        batchSize: 220,
        nfe: 1,
        rTime: 0.2,
        tTime: 0.9,
        bandwidth: 0.22,
        priorStd: 1.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validateMeanFlowSpec(probe);

      this.rng.reset(746999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.batchSize = 220;
        probe.nfe = 1;
        probe.rTime = 0.2;
        probe.tTime = 0.9;
        probe.bandwidth = 0.22;
        probe.priorStd = 1.0;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 7;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 4;
        else if (mode === 2) probe.rTime = -0.15;
        else if (mode === 3) { probe.rTime = 0.8; probe.tTime = 0.3; }
        else if (mode === 4) probe.bandwidth = -0.05;
        else if (mode === 5) probe.weights = badW;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

        const chk = validateMeanFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DMF(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DMF(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateMeanFlowSpec(opts);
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
    this.rng.reset(opts.seed ?? 7465000);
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
    this.lastMFCapture1 = 0.0;
    this.lastMFCapture2 = 0.0;
    this.lastLMFGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const meanFlowJVPEngine = new MeanFlowJVPEngine();
export const meanFlowEngine = meanFlowJVPEngine;
