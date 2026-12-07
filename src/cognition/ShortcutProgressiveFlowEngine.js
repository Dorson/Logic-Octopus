import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Shortcut Models (Frans et al.)
 * & Dyadic Step-Size Self-Consistency (1-NFE, 2-NFE, 4-NFE) verification.
 */
class DeterministicRNGSC {
  constructor(seed = 2026745) {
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

export const DEFAULT_SHORTCUT_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  h0: 0.22,
  h1: 0.05,
  ridge: 0.008,
  probeCount: 400,
});

const GMM_SC_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_SC_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_SC_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_SC_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);
const SC_KNOT_TIMES = new Float64Array([0.0, 0.25, 0.5, 0.75, 1.0]);

/**
 * Pre-solve structural invariant validator for Shortcut Models & Dyadic Step-Size Self-Consistency:
 * rejects invalid dimension (<1 or >16), batchSize (<8 or >1024), invalid NFE (<1 or >4096),
 * interpolation time tEval outside [0,1], invalid stepSizeD (<0, >1, or tEval + stepSizeD > 1),
 * non-positive bandwidth, collapsed priorStd, invalid mixture weights/variances, and NaN/Inf states.
 */
export function validateShortcutSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, tEval, stepSizeD, bandwidth, priorStd, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (typeof tEval !== "number" || !Number.isFinite(tEval) || tEval < 0.0 || tEval > 1.0) {
    return { valid: false, reason: "t_out_of_unit_interval" };
  }
  if (
    typeof stepSizeD !== "number" ||
    !Number.isFinite(stepSizeD) ||
    stepSizeD < 0.0 ||
    stepSizeD > 1.0 ||
    tEval + stepSizeD > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "invalid_shortcut_step_size" };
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

export function differentialEntropy2DSC(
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

export function differentialEntropy1DSC(vals, count, vMin = -1.0, vMax = 1.0, bins = 16, scratch = null) {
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

function computeRBFMMD2SC(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

/**
 * Zero-allocation flat typed-array solver arena for Shortcut Models
 * & Dyadic Step-Size Self-Consistency (1-NFE, 2-NFE, and 4-NFE progressive transport),
 * with deterministic zeroFill() teardown.
 */
export class FlatShortcutConsistencySolver {
  constructor(maxBatch = 220, maxParticles = 1024) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotCount = 5;

    this.trajX = new Float64Array(this.knotCount * maxBatch);
    this.trajY = new Float64Array(this.knotCount * maxBatch);
    this.knotTimes = new Float64Array(SC_KNOT_TIMES);

    this.indZ0X = new Float64Array(maxBatch);
    this.indZ0Y = new Float64Array(maxBatch);
    this.indZ1X = new Float64Array(maxBatch);
    this.indZ1Y = new Float64Array(maxBatch);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.outSC1X = new Float64Array(maxParticles);
    this.outSC1Y = new Float64Array(maxParticles);
    this.outSC2X = new Float64Array(maxParticles);
    this.outSC2Y = new Float64Array(maxParticles);
    this.outSC4X = new Float64Array(maxParticles);
    this.outSC4Y = new Float64Array(maxParticles);
    this.outEuler1X = new Float64Array(maxParticles);
    this.outEuler1Y = new Float64Array(maxParticles);
    this.outEuler2X = new Float64Array(maxParticles);
    this.outEuler2Y = new Float64Array(maxParticles);
    this.outInd1X = new Float64Array(maxParticles);
    this.outInd1Y = new Float64Array(maxParticles);
    this.outInd2X = new Float64Array(maxParticles);
    this.outInd2Y = new Float64Array(maxParticles);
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
    this.outPair = new Float64Array(2);
    this.tmpPairA = new Float64Array(2);
    this.tmpPairB = new Float64Array(2);
    this.tmpPairC = new Float64Array(2);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_SC_X);
    this.modeY.set(GMM_SC_Y);
    this.modeW.set(GMM_SC_W);
    this.modeVar.set(GMM_SC_VAR);
    this.knotTimes.set(SC_KNOT_TIMES);
  }

  zeroFill() {
    this.trajX.fill(0.0);
    this.trajY.fill(0.0);
    this.knotTimes.fill(0.0);
    this.indZ0X.fill(0.0);
    this.indZ0Y.fill(0.0);
    this.indZ1X.fill(0.0);
    this.indZ1Y.fill(0.0);
    this.testX0.fill(0.0);
    this.testY0.fill(0.0);
    this.outSC1X.fill(0.0);
    this.outSC1Y.fill(0.0);
    this.outSC2X.fill(0.0);
    this.outSC2Y.fill(0.0);
    this.outSC4X.fill(0.0);
    this.outSC4Y.fill(0.0);
    this.outEuler1X.fill(0.0);
    this.outEuler1Y.fill(0.0);
    this.outEuler2X.fill(0.0);
    this.outEuler2Y.fill(0.0);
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
    this.modeHits.fill(0);
    this.histScratch.fill(0);
    this.outPair.fill(0.0);
    this.tmpPairA.fill(0.0);
    this.tmpPairB.fill(0.0);
    this.tmpPairC.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.trajX); addArr(this.trajY); addArr(this.knotTimes);
    addArr(this.indZ0X); addArr(this.indZ0Y); addArr(this.indZ1X); addArr(this.indZ1Y);
    addArr(this.testX0); addArr(this.testY0);
    addArr(this.outSC1X); addArr(this.outSC1Y);
    addArr(this.outSC2X); addArr(this.outSC2Y);
    addArr(this.outSC4X); addArr(this.outSC4Y);
    addArr(this.outEuler1X); addArr(this.outEuler1Y);
    addArr(this.outEuler2X); addArr(this.outEuler2Y);
    addArr(this.outInd1X); addArr(this.outInd1Y);
    addArr(this.outInd2X); addArr(this.outInd2Y);
    addArr(this.outMeanX); addArr(this.outMeanY);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.outPair); addArr(this.tmpPairA); addArr(this.tmpPairB); addArr(this.tmpPairC);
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

  evalShortcutVelocity(qx, qy, t, d, batchN, h0 = 0.22, h1 = 0.05, ridge = 0.008, out) {
    const tClamped = Math.max(0.0, Math.min(1.0, t));
    const tau = Math.max(tClamped + 1e-4, Math.min(1.0, tClamped + Math.max(1e-4, d)));
    const effD = Math.max(1e-4, tau - tClamped);
    const invEffD = 1.0 / effD;

    const sT = tClamped * 4.0;
    const kT0 = Math.min(3, Math.floor(sT));
    const fT = sT - kT0;
    const bT0 = kT0 * batchN;
    const bT1 = (kT0 + 1) * batchN;

    const sTau = tau * 4.0;
    const kTau0 = Math.min(3, Math.floor(sTau));
    const fTau = sTau - kTau0;
    const bTau0 = kTau0 * batchN;
    const bTau1 = (kTau0 + 1) * batchN;

    const h = h0 * (1.0 - tClamped) + h1 * tClamped;
    const inv2h2 = 1.0 / (2.0 * h * h);

    let wSum = 0.0;
    let mx = 0.0, my = 0.0, mvx = 0.0, mvy = 0.0;
    let xx = 0.0, xy = 0.0, yy = 0.0;
    let xvx = 0.0, yvx = 0.0, xvy = 0.0, yvy = 0.0;

    for (let i = 0; i < batchN; i++) {
      const px = (1.0 - fT) * this.trajX[bT0 + i] + fT * this.trajX[bT1 + i];
      const py = (1.0 - fT) * this.trajY[bT0 + i] + fT * this.trajY[bT1 + i];
      const qEndX = (1.0 - fTau) * this.trajX[bTau0 + i] + fTau * this.trajX[bTau1 + i];
      const qEndY = (1.0 - fTau) * this.trajY[bTau0 + i] + fTau * this.trajY[bTau1 + i];
      const vx = (qEndX - px) * invEffD;
      const vy = (qEndY - py) * invEffD;
      const dx = px - qx;
      const dy = py - qy;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2);
      wSum += w;
      mx += w * dx;
      my += w * dy;
      mvx += w * vx;
      mvy += w * vy;
      xx += w * dx * dx;
      xy += w * dx * dy;
      yy += w * dy * dy;
      xvx += w * dx * vx;
      yvx += w * dy * vx;
      xvy += w * dx * vy;
      yvy += w * dy * vy;
    }

    if (wSum < 1e-18) {
      let bestIdx = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < batchN; i++) {
        const px = (1.0 - fT) * this.trajX[bT0 + i] + fT * this.trajX[bT1 + i];
        const py = (1.0 - fT) * this.trajY[bT0 + i] + fT * this.trajY[bT1 + i];
        const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      const px = (1.0 - fT) * this.trajX[bT0 + bestIdx] + fT * this.trajX[bT1 + bestIdx];
      const py = (1.0 - fT) * this.trajY[bT0 + bestIdx] + fT * this.trajY[bT1 + bestIdx];
      const qEndX = (1.0 - fTau) * this.trajX[bTau0 + bestIdx] + fTau * this.trajX[bTau1 + bestIdx];
      const qEndY = (1.0 - fTau) * this.trajY[bTau0 + bestIdx] + fTau * this.trajY[bTau1 + bestIdx];
      out[0] = (qEndX - px) * invEffD;
      out[1] = (qEndY - py) * invEffD;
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
    const g0x = (c11 * rhs0x - c01 * rhs0y) * invDet;
    const g0y = (-c01 * rhs0x + c00 * rhs0y) * invDet;
    const g1x = (c11 * rhs1x - c01 * rhs1y) * invDet;
    const g1y = (-c01 * rhs1x + c00 * rhs1y) * invDet;

    out[0] = v0x - (g0x * dmx + g0y * dmy);
    out[1] = v0y - (g1x * dmx + g1y * dmy);
  }

  evalEmpiricalICFM(qx, qy, t, batchN, h0 = 0.24, h1 = 0.08, ridge = 0.025, out) {
    const h = h0 * (1.0 - t) + h1 * t;
    const inv2h2 = 1.0 / (2.0 * h * h);
    let wSum = 0.0;
    let mx = 0.0, my = 0.0, mvx = 0.0, mvy = 0.0;
    let xx = 0.0, xy = 0.0, yy = 0.0;
    let xvx = 0.0, yvx = 0.0, xvy = 0.0, yvy = 0.0;

    for (let i = 0; i < batchN; i++) {
      const z0x = this.indZ0X[i], z0y = this.indZ0Y[i];
      const z1x = this.indZ1X[i], z1y = this.indZ1Y[i];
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

  solveGaussianParity(rng, mu1X = 1.6, mu1Y = -1.1, sig1 = 0.42, probeCount = 400) {
    this._initDefaultMixture();
    const sig1Sq = sig1 * sig1;
    const varT = (t) => (1.0 - t) * (1.0 - t) + t * t * sig1Sq;
    const dVarT = (t) => -2.0 * (1.0 - t) + 2.0 * t * sig1Sq;

    const exactVelocity = (px, py, t) => {
      const vt = varT(t);
      const dv = dVarT(t);
      const coeff = dv / (2.0 * vt);
      const mx = t * mu1X;
      const my = t * mu1Y;
      return [mu1X + coeff * (px - mx), mu1Y + coeff * (py - my)];
    };

    const exactShortcut = (px, py, t, d) => {
      if (d <= 1e-8) return exactVelocity(px, py, t);
      const tau = Math.min(1.0, t + d);
      const effD = tau - t;
      if (effD <= 1e-12) return exactVelocity(px, py, t);
      const svT = Math.sqrt(varT(t));
      const svTau = Math.sqrt(varT(tau));
      const ratio = svTau / svT;
      const phiX = tau * mu1X + ratio * (px - t * mu1X);
      const phiY = tau * mu1Y + ratio * (py - t * mu1Y);
      return [(phiX - px) / effD, (phiY - py) / effD];
    };

    let maxContinuityErr = 0.0;
    let maxDyadicHalfErr = 0.0;
    let maxDyadicQuarterErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vs4NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    const rkSteps = 24;
    const rkDt = 1.0 / rkSteps;

    for (let i = 0; i < probeCount; i++) {
      const x0 = rng.nextNormal();
      const y0 = rng.nextNormal();

      const tProbe = 0.35;
      const svProbe = Math.sqrt(varT(tProbe));
      const xProbe = tProbe * mu1X + svProbe * x0;
      const yProbe = tProbe * mu1Y + svProbe * y0;
      const vCont = exactVelocity(xProbe, yProbe, tProbe);
      const sSmall = exactShortcut(xProbe, yProbe, tProbe, 1e-7);
      const contErr = Math.hypot(sSmall[0] - vCont[0], sSmall[1] - vCont[1]);
      if (contErr > maxContinuityErr) maxContinuityErr = contErr;

      const sFull = exactShortcut(x0, y0, 0.0, 1.0);
      const sHalf1 = exactShortcut(x0, y0, 0.0, 0.5);
      const xMid = x0 + 0.5 * sHalf1[0];
      const yMid = y0 + 0.5 * sHalf1[1];
      const sHalf2 = exactShortcut(xMid, yMid, 0.5, 0.5);
      const dyadicHalfErr = Math.hypot(
        sFull[0] - 0.5 * (sHalf1[0] + sHalf2[0]),
        sFull[1] - 0.5 * (sHalf1[1] + sHalf2[1])
      );
      if (dyadicHalfErr > maxDyadicHalfErr) maxDyadicHalfErr = dyadicHalfErr;

      const sQ0 = exactShortcut(x0, y0, 0.0, 0.25);
      const x25 = x0 + 0.25 * sQ0[0];
      const y25 = y0 + 0.25 * sQ0[1];
      const s25Half = exactShortcut(x25, y25, 0.25, 0.5);
      const sQ1 = exactShortcut(x25, y25, 0.25, 0.25);
      const x50 = x25 + 0.25 * sQ1[0];
      const y50 = y25 + 0.25 * sQ1[1];
      const sQ2 = exactShortcut(x50, y50, 0.5, 0.25);
      const dyadicQuarterErr = Math.hypot(
        s25Half[0] - 0.5 * (sQ1[0] + sQ2[0]),
        s25Half[1] - 0.5 * (sQ1[1] + sQ2[1])
      );
      if (dyadicQuarterErr > maxDyadicQuarterErr) maxDyadicQuarterErr = dyadicQuarterErr;

      const x1_1nfe = x0 + sFull[0];
      const y1_1nfe = y0 + sFull[1];
      sumX += x1_1nfe;
      sumY += y1_1nfe;
      sumX2 += x1_1nfe * x1_1nfe;
      sumY2 += y1_1nfe * y1_1nfe;

      const x1_2nfe = xMid + 0.5 * sHalf2[0];
      const y1_2nfe = yMid + 0.5 * sHalf2[1];
      const e12 = Math.hypot(x1_1nfe - x1_2nfe, y1_1nfe - y1_2nfe);
      if (e12 > max1vs2NfeErr) max1vs2NfeErr = e12;

      const x75 = x50 + 0.25 * sQ2[0];
      const y75 = y50 + 0.25 * sQ2[1];
      const sQ3 = exactShortcut(x75, y75, 0.75, 0.25);
      const x1_4nfe = x75 + 0.25 * sQ3[0];
      const y1_4nfe = y75 + 0.25 * sQ3[1];
      const e14 = Math.hypot(x1_1nfe - x1_4nfe, y1_1nfe - y1_4nfe);
      if (e14 > max1vs4NfeErr) max1vs4NfeErr = e14;

      let rx = x0, ry = y0;
      for (let s = 0; s < rkSteps; s++) {
        const t = s * rkDt;
        const k1 = exactVelocity(rx, ry, t);
        const k2 = exactVelocity(rx + 0.5 * rkDt * k1[0], ry + 0.5 * rkDt * k1[1], t + 0.5 * rkDt);
        const k3 = exactVelocity(rx + 0.5 * rkDt * k2[0], ry + 0.5 * rkDt * k2[1], t + 0.5 * rkDt);
        const k4 = exactVelocity(rx + rkDt * k3[0], ry + rkDt * k3[1], t + rkDt);
        rx += (rkDt / 6.0) * (k1[0] + 2.0 * k2[0] + 2.0 * k3[0] + k4[0]);
        ry += (rkDt / 6.0) * (k1[1] + 2.0 * k2[1] + 2.0 * k3[1] + k4[1]);
      }
      const eRk = Math.hypot(x1_1nfe - rx, y1_1nfe - ry);
      if (eRk > max1vsRK4Err) max1vsRK4Err = eRk;

      const x0Back = (x1_1nfe - mu1X) / sig1;
      const y0Back = (y1_1nfe - mu1Y) / sig1;
      const rt = Math.hypot(x0Back - x0, y0Back - y0);
      if (rt > maxRoundTripErr) maxRoundTripErr = rt;
    }

    const estMeanX = sumX / probeCount;
    const estMeanY = sumY / probeCount;
    const estVarPerAxis = 0.5 * ((sumX2 / probeCount - estMeanX * estMeanX) + (sumY2 / probeCount - estMeanY * estMeanY));
    const exactVarPerAxis = sig1Sq;
    const meanErr = Math.hypot(estMeanX - mu1X, estMeanY - mu1Y);
    const varErr = Math.abs(estVarPerAxis - exactVarPerAxis);

    return {
      probeCount,
      estMeanX: Number(estMeanX.toFixed(4)),
      estMeanY: Number(estMeanY.toFixed(4)),
      meanErr: Number(meanErr.toFixed(4)),
      estVarPerAxis: Number(estVarPerAxis.toFixed(5)),
      exactVarPerAxis: Number(exactVarPerAxis.toFixed(5)),
      varErr: Number(varErr.toFixed(5)),
      maxContinuityErr: Number(maxContinuityErr.toExponential(2)),
      maxDyadicHalfErr: Number(maxDyadicHalfErr.toExponential(2)),
      maxDyadicQuarterErr: Number(maxDyadicQuarterErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vs4NfeErr: Number(max1vs4NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFEShortcutAB(rng, batchSize = 220, nParticles = 1000, h0 = 0.22, h1 = 0.05, ridge = 0.008) {
    this._initDefaultMixture();
    const N = Math.min(batchSize, this.maxBatch);
    const M = Math.min(nParticles, this.maxParticles);
    const odeSteps = 32;
    const dt = 1.0 / odeSteps;
    const d1 = this.tmpPairA;
    const d2 = this.tmpPairB;
    const tmpS = this.tmpPairC;
    const outV = this.outPair;

    for (let i = 0; i < N; i++) {
      let x = rng.nextNormal();
      let y = rng.nextNormal();
      this.trajX[i] = x;
      this.trajY[i] = y;
      for (let s = 0; s < odeSteps; s++) {
        const t = s * dt;
        this.evalAnalyticalGMMVelocity(x, y, t, d1);
        this.evalAnalyticalGMMVelocity(x + dt * d1[0], y + dt * d1[1], t + dt, d2);
        x += 0.5 * dt * (d1[0] + d2[0]);
        y += 0.5 * dt * (d1[1] + d2[1]);
        const ns = s + 1;
        if (ns === 8) { this.trajX[N + i] = x; this.trajY[N + i] = y; }
        else if (ns === 16) { this.trajX[2 * N + i] = x; this.trajY[2 * N + i] = y; }
        else if (ns === 24) { this.trajX[3 * N + i] = x; this.trajY[3 * N + i] = y; }
        else if (ns === 32) { this.trajX[4 * N + i] = x; this.trajY[4 * N + i] = y; }
      }
    }

    for (let i = 0; i < N; i++) {
      this.indZ0X[i] = rng.nextNormal();
      this.indZ0Y[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.indZ1X, this.indZ1Y);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal();
      this.testY0[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    let meanX = 0.0, meanY = 0.0;
    for (let i = 0; i < N; i++) {
      meanX += this.indZ1X[i];
      meanY += this.indZ1Y[i];
    }
    meanX /= N;
    meanY /= N;
    for (let i = 0; i < M; i++) {
      this.outMeanX[i] = meanX;
      this.outMeanY[i] = meanY;
    }

    let lscShortcutHalf = 0.0;
    let lscShortcutQuarter = 0.0;
    let lscEulerHalf = 0.0;

    for (let i = 0; i < M; i++) {
      const x0 = this.testX0[i];
      const y0 = this.testY0[i];

      this.evalShortcutVelocity(x0, y0, 0.0, 1.0, N, h0, h1, ridge, outV);
      const sFullX = outV[0], sFullY = outV[1];
      this.outSC1X[i] = x0 + sFullX;
      this.outSC1Y[i] = y0 + sFullY;

      this.evalShortcutVelocity(x0, y0, 0.0, 0.5, N, h0, h1, ridge, d1);
      const sH1x = d1[0], sH1y = d1[1];
      const xMid = x0 + 0.5 * sH1x;
      const yMid = y0 + 0.5 * sH1y;
      this.evalShortcutVelocity(xMid, yMid, 0.5, 0.5, N, h0, h1, ridge, d2);
      const sH2x = d2[0], sH2y = d2[1];
      this.outSC2X[i] = xMid + 0.5 * sH2x;
      this.outSC2Y[i] = yMid + 0.5 * sH2y;

      lscShortcutHalf += Math.hypot(sFullX - 0.5 * (sH1x + sH2x), sFullY - 0.5 * (sH1y + sH2y));

      this.evalShortcutVelocity(x0, y0, 0.0, 0.25, N, h0, h1, ridge, d1);
      const sQ0x = d1[0], sQ0y = d1[1];
      const x25 = x0 + 0.25 * sQ0x, y25 = y0 + 0.25 * sQ0y;
      this.evalShortcutVelocity(x25, y25, 0.25, 0.25, N, h0, h1, ridge, d2);
      const sQ1x = d2[0], sQ1y = d2[1];
      const x50 = x25 + 0.25 * sQ1x, y50 = y25 + 0.25 * sQ1y;
      lscShortcutQuarter += Math.hypot(sH1x - 0.5 * (sQ0x + sQ1x), sH1y - 0.5 * (sQ0y + sQ1y));

      this.evalShortcutVelocity(x50, y50, 0.5, 0.25, N, h0, h1, ridge, d1);
      const x75 = x50 + 0.25 * d1[0], y75 = y50 + 0.25 * d1[1];
      this.evalShortcutVelocity(x75, y75, 0.75, 0.25, N, h0, h1, ridge, d2);
      this.outSC4X[i] = x75 + 0.25 * d2[0];
      this.outSC4Y[i] = y75 + 0.25 * d2[1];

      this.evalAnalyticalGMMVelocity(x0, y0, 0.0, d1);
      const v0x = d1[0], v0y = d1[1];
      this.outEuler1X[i] = x0 + v0x;
      this.outEuler1Y[i] = y0 + v0y;

      const eMidX = x0 + 0.5 * v0x, eMidY = y0 + 0.5 * v0y;
      this.evalAnalyticalGMMVelocity(eMidX, eMidY, 0.5, d2);
      this.outEuler2X[i] = eMidX + 0.5 * d2[0];
      this.outEuler2Y[i] = eMidY + 0.5 * d2[1];
      lscEulerHalf += Math.hypot(v0x - 0.5 * (v0x + d2[0]), v0y - 0.5 * (v0y + d2[1]));

      this.evalEmpiricalICFM(x0, y0, 0.0, N, 0.24, 0.08, 0.025, tmpS);
      this.outInd1X[i] = x0 + tmpS[0];
      this.outInd1Y[i] = y0 + tmpS[1];

      const iMidX = x0 + 0.5 * tmpS[0], iMidY = y0 + 0.5 * tmpS[1];
      this.evalEmpiricalICFM(iMidX, iMidY, 0.5, N, 0.24, 0.08, 0.025, d2);
      this.outInd2X[i] = iMidX + 0.5 * d2[0];
      this.outInd2Y[i] = iMidY + 0.5 * d2[1];
    }

    lscShortcutHalf /= M;
    lscShortcutQuarter /= M;
    lscEulerHalf /= M;

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2SC(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rSC1 = evalSet(this.outSC1X, this.outSC1Y);
    const rSC2 = evalSet(this.outSC2X, this.outSC2Y);
    const rSC4 = evalSet(this.outSC4X, this.outSC4Y);
    const rE1 = evalSet(this.outEuler1X, this.outEuler1Y);
    const rE2 = evalSet(this.outEuler2X, this.outEuler2Y);
    const rI1 = evalSet(this.outInd1X, this.outInd1Y);
    const rI2 = evalSet(this.outInd2X, this.outInd2Y);
    const rMean = evalSet(this.outMeanX, this.outMeanY);

    const hPrior = differentialEntropy2DSC(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hSC1 = differentialEntropy2DSC(this.outSC1X, this.outSC1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hSC2 = differentialEntropy2DSC(this.outSC2X, this.outSC2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hSC4 = differentialEntropy2DSC(this.outSC4X, this.outSC4Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rSC1.mmd2);
    const mmdGain1VsInd = rI1.mmd2 / Math.max(1e-9, rSC1.mmd2);
    const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rSC2.mmd2);
    const mmdGain2VsInd = rI2.mmd2 / Math.max(1e-9, rSC2.mmd2);
    const lscReduction = lscEulerHalf / Math.max(1e-9, lscShortcutHalf);

    return {
      batchSize: N,
      nParticles: M,
      scCapture1: Number(rSC1.capturePct.toFixed(1)),
      scCapture2: Number(rSC2.capturePct.toFixed(1)),
      scCapture4: Number(rSC4.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      meanCapture1: Number(rMean.capturePct.toFixed(1)),
      scMMD2_1: Number(rSC1.mmd2.toFixed(5)),
      scMMD2_2: Number(rSC2.mmd2.toFixed(5)),
      scMMD2_4: Number(rSC4.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      indMMD2_2: Number(rI2.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number(mmdGain1VsEuler.toFixed(2)),
      mmdGain1VsInd: Number(mmdGain1VsInd.toFixed(2)),
      mmdGain2VsEuler: Number(mmdGain2VsEuler.toFixed(2)),
      mmdGain2VsInd: Number(mmdGain2VsInd.toFixed(2)),
      lscShortcutHalf: Number(lscShortcutHalf.toFixed(4)),
      lscShortcutQuarter: Number(lscShortcutQuarter.toFixed(4)),
      lscEulerHalf: Number(lscEulerHalf.toFixed(4)),
      lscReduction: Number(lscReduction.toFixed(2)),
      empWeightsSC1: rSC1.empW,
      weightL1SC1: Number(rSC1.weightL1.toFixed(4)),
      deltaEntropySC1Bits: Number((hSC1 - hPrior).toFixed(4)),
      deltaEntropySC2Bits: Number((hSC2 - hPrior).toFixed(4)),
      deltaEntropySC4Bits: Number((hSC4 - hPrior).toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng) {
    this._initDefaultMixture();
    const N = 220;
    const odeSteps = 16;
    const dt = 1.0 / odeSteps;
    const d1 = this.tmpPairA;
    const d2 = this.tmpPairB;

    for (let i = 0; i < N; i++) {
      let x = rng.nextNormal();
      let y = rng.nextNormal();
      this.trajX[i] = x;
      this.trajY[i] = y;
      for (let s = 0; s < odeSteps; s++) {
        const t = s * dt;
        this.evalAnalyticalGMMVelocity(x, y, t, d1);
        this.evalAnalyticalGMMVelocity(x + dt * d1[0], y + dt * d1[1], t + dt, d2);
        x += 0.5 * dt * (d1[0] + d2[0]);
        y += 0.5 * dt * (d1[1] + d2[1]);
        const ns = s + 1;
        if (ns === 4) { this.trajX[N + i] = x; this.trajY[N + i] = y; }
        else if (ns === 8) { this.trajX[2 * N + i] = x; this.trajY[2 * N + i] = y; }
        else if (ns === 12) { this.trajX[3 * N + i] = x; this.trajY[3 * N + i] = y; }
        else if (ns === 16) { this.trajX[4 * N + i] = x; this.trajY[4 * N + i] = y; }
      }
    }

    const out = this.outPair;
    for (let w = 0; w < 1000; w++) {
      this.evalShortcutVelocity(0.15, -0.25, 0.25, 0.5, N, 0.22, 0.05, 0.008, out);
    }

    const ITERS = 50000;
    const stepSizes = [0.25, 0.5, 1.0];
    let checksum = 0;
    const t0 = performance.now();
    for (let k = 0; k < ITERS; k++) {
      const qx = ((k % 97) - 48) * 0.03;
      const qy = (((k * 7) % 97) - 48) * 0.03;
      const d = stepSizes[k % 3];
      const t = d === 1.0 ? 0.0 : d === 0.5 ? (k % 2) * 0.5 : (k % 4) * 0.25;
      this.evalShortcutVelocity(qx, qy, t, d, N, 0.22, 0.05, 0.008, out);
      checksum = (checksum + ((Math.abs(out[0] + out[1]) * 100.0) | 0)) | 0;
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
 * Runtime cognitive module integrating Shortcut Models & Dyadic Step-Size
 * Self-Consistency (1-NFE, 2-NFE, and 4-NFE progressive step-conditioned transport)
 * into Logic-Octopus with zero-allocation flat typed-array slabs and deterministic zero-fill teardown.
 */
export class ShortcutProgressiveFlowEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGSC(2026745);
    this.solver = new FlatShortcutConsistencySolver(220, 1024);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastSCCapture1 = 0.0;
    this.lastSCCapture2 = 0.0;
    this.lastSCCapture4 = 0.0;
    this.lastLSCReduction = 0.0;
    this.lastWeightL1 = 0.0;
  }

  evaluateGaussianParity(opts = {}) {
    this.rng.reset(opts.seed ?? 2026745);
    const r = this.solver.solveGaussianParity(
      this.rng,
      opts.mu1X ?? 1.6,
      opts.mu1Y ?? -1.1,
      opts.sig1 ?? 0.42,
      opts.probeCount ?? DEFAULT_SHORTCUT_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.maxContinuityErr;
    this.solver.metaScalars[3] = r.maxDyadicHalfErr;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateMultiNFEShortcutAB(opts = {}) {
    this.rng.reset(opts.seed ?? 7452026);
    const r = this.solver.solveMultiNFEShortcutAB(
      this.rng,
      opts.batchSize ?? DEFAULT_SHORTCUT_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_SHORTCUT_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_SHORTCUT_SPEC.h0,
      opts.h1 ?? DEFAULT_SHORTCUT_SPEC.h1,
      opts.ridge ?? DEFAULT_SHORTCUT_SPEC.ridge
    );
    this.totalEvaluations++;
    this.lastSCCapture1 = r.scCapture1;
    this.lastSCCapture2 = r.scCapture2;
    this.lastSCCapture4 = r.scCapture4;
    this.lastLSCReduction = r.lscReduction;
    this.lastWeightL1 = r.weightL1SC1;
    this.lastDeltaEntropyBits = r.deltaEntropySC4Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropySC4Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.scCapture1;
    this.solver.metaScalars[5] = r.scCapture2;
    this.solver.metaScalars[6] = r.scCapture4;
    this.solver.metaScalars[7] = r.lscReduction;
    this.solver.metaScalars[8] = r.deltaEntropySC4Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Shortcut Flow] 1-NFE=${r.scCapture1}% / 2-NFE=${r.scCapture2}% / 4-NFE=${r.scCapture4}% vs Euler1=${r.eulerCapture1}% & Ind1=${r.indCapture1}%, L_SC=${r.lscReduction}x tighter, dH4=${r.deltaEntropySC4Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateDyadicCompositionGap(opts = {}) {
    return this.evaluateMultiNFEShortcutAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const badW = new Float64Array([0.85, 0.25, 0.25, 0.15]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const badVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.2, -0.4]);
      const nanProbe = new Float64Array([0.2, Number.NaN]);
      const infProbe = new Float64Array([Number.POSITIVE_INFINITY, 0.0]);
      const probe = {
        dim: 2,
        batchSize: 220,
        nfe: 1,
        tEval: 0.25,
        stepSizeD: 0.5,
        bandwidth: 0.12,
        priorStd: 1.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validateShortcutSpec(probe);

      this.rng.reset(745999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.batchSize = 220;
        probe.nfe = 1;
        probe.tEval = 0.25;
        probe.stepSizeD = 0.5;
        probe.bandwidth = 0.12;
        probe.priorStd = 1.0;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;
        this.solver.testX0[i] = (i % 5) * 0.4 - 0.8;

        const mode = i % 7;
        if (mode === 0) probe.stepSizeD = i % 2 === 0 ? -0.1 : 1.5;
        else if (mode === 1) { probe.tEval = 0.75; probe.stepSizeD = 0.5; }
        else if (mode === 2) probe.batchSize = i % 2 === 0 ? 4 : 0;
        else if (mode === 3) probe.variances = badVar;
        else if (mode === 4) probe.probeState = i % 2 === 0 ? nanProbe : infProbe;
        else if (mode === 5) probe.weights = badW;
        else probe.bandwidth = 0.0;

        const chk = validateShortcutSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.probeArr[i] = this.solver.testX0[i];
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DSC(this.solver.probeArr, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropy1DSC(this.solver.testX0, N, -1.0, 1.0, 16, this.solver.histScratch);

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

    const chk = validateShortcutSpec(opts);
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

  benchmarkSpeed50k() {
    this.rng.reset(7455000);
    return this.solver.benchmarkSpeed50k(this.rng);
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
    this.lastSCCapture1 = 0.0;
    this.lastSCCapture2 = 0.0;
    this.lastSCCapture4 = 0.0;
    this.lastLSCReduction = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const shortcutProgressiveFlowEngine = new ShortcutProgressiveFlowEngine();
export const shortcutEngine = shortcutProgressiveFlowEngine;
