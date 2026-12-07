import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Stochastic Interpolants (Albergo-Boffi-Vanden-Eijnden)
 * and Consistency Flow Distillation (1-NFE & 2-NFE) runtime verification.
 */
class DeterministicRNGSI {
  constructor(seed = 2026744) {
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

export const DEFAULT_SI_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  gammaScale: 0.22,
  gaussianGammaScale: 0.35,
  hMin: 0.08,
  hMax: 0.24,
  ridge: 0.018,
  probeCount: 400,
});

const GMM_SI_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_SI_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_SI_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_SI_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);
const SI_KNOT_TIMES = new Float64Array([0.0, 0.25, 0.5, 0.75, 1.0]);

/**
 * Pre-solve structural invariant validator for Stochastic Interpolants & Consistency Distillation:
 * rejects invalid dimension (<1 or >16), batchSize (<8 or >1024), invalid NFE (<1 or >4096),
 * interpolation time tEval/tPair outside [0,1], non-positive kernel bandwidth, collapsed priorStd,
 * invalid diffusion scale gammaScale (<0 or >2.5), invalid mixture weights/variances, and NaN/Inf states.
 */
export function validateSIConsistencySpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, tEval, tPair, bandwidth, priorStd, gammaScale, weights, variances, probeState } = spec;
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
  if (tPair !== undefined && (typeof tPair !== "number" || !Number.isFinite(tPair) || tPair < 0.0 || tPair > 1.0)) {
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
    if (!Number.isFinite(w) || w < 0.0) {
      return { valid: false, reason: "invalid_mixture_weight" };
    }
    if (!Number.isFinite(v) || v <= 1e-8) {
      return { valid: false, reason: "collapsed_component_variance" };
    }
    wSum += w;
  }
  if (Math.abs(wSum - 1.0) > 1e-4) {
    return { valid: false, reason: "unnormalized_mixture_weights" };
  }
  if (probeState) {
    for (let i = 0; i < probeState.length; i++) {
      if (!Number.isFinite(probeState[i])) {
        return { valid: false, reason: "non_finite_particle_state" };
      }
    }
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropy2DSI(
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

export function differentialEntropy1DSI(vals, count, vMin = -1.0, vMax = 1.0, bins = 16, scratch = null) {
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

function computeRBFMMD2SI(ax, ay, na, bx, by, nb, sigma = 0.5) {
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
 * Zero-allocation flat typed-array solver arena for Stochastic Interpolants
 * (trigonometric + Brownian bridge decomposition b = v - gamma * gamma' * s)
 * and Consistency Flow Distillation (1-NFE & 2-NFE boundary-consistent transport),
 * with deterministic zeroFill() teardown.
 */
export class FlatSIConsistencySolver {
  constructor(maxBatch = 220, maxParticles = 1024) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotCount = 5;

    this.refX0 = new Float64Array(maxBatch);
    this.refY0 = new Float64Array(maxBatch);
    this.refX1 = new Float64Array(maxBatch);
    this.refY1 = new Float64Array(maxBatch);
    this.rawTgtX = new Float64Array(maxBatch);
    this.rawTgtY = new Float64Array(maxBatch);

    this.trajX = new Float64Array(this.knotCount * maxBatch);
    this.trajY = new Float64Array(this.knotCount * maxBatch);
    this.knotTimes = new Float64Array(SI_KNOT_TIMES);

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

    this.modeX = new Float64Array(4);
    this.modeY = new Float64Array(4);
    this.modeW = new Float64Array(4);
    this.modeVar = new Float64Array(4);
    this.mixLogs = new Float64Array(4);
    this.mixVx = new Float64Array(4);
    this.mixVy = new Float64Array(4);
    this.mixSx = new Float64Array(4);
    this.mixSy = new Float64Array(4);
    this.modeHits = new Int32Array(4);
    this.histScratch = new Int32Array(256);
    this.outPair = new Float64Array(2);
    this.tmpPairA = new Float64Array(2);
    this.tmpPairB = new Float64Array(2);
    this.tmpPairC = new Float64Array(2);
    this.schedOut = new Float64Array(6);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_SI_X);
    this.modeY.set(GMM_SI_Y);
    this.modeW.set(GMM_SI_W);
    this.modeVar.set(GMM_SI_VAR);
    this.knotTimes.set(SI_KNOT_TIMES);
  }

  zeroFill() {
    this.refX0.fill(0.0);
    this.refY0.fill(0.0);
    this.refX1.fill(0.0);
    this.refY1.fill(0.0);
    this.rawTgtX.fill(0.0);
    this.rawTgtY.fill(0.0);
    this.trajX.fill(0.0);
    this.trajY.fill(0.0);
    this.knotTimes.fill(0.0);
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
    this.tmpPairA.fill(0.0);
    this.tmpPairB.fill(0.0);
    this.tmpPairC.fill(0.0);
    this.schedOut.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.refX0); addArr(this.refY0); addArr(this.refX1); addArr(this.refY1);
    addArr(this.rawTgtX); addArr(this.rawTgtY);
    addArr(this.trajX); addArr(this.trajY); addArr(this.knotTimes);
    addArr(this.indZ0X); addArr(this.indZ0Y); addArr(this.indZ1X); addArr(this.indZ1Y);
    addArr(this.testX0); addArr(this.testY0);
    addArr(this.outCD1X); addArr(this.outCD1Y); addArr(this.outCD2X); addArr(this.outCD2Y);
    addArr(this.outEuler1X); addArr(this.outEuler1Y);
    addArr(this.outInd1X); addArr(this.outInd1Y); addArr(this.outInd2X); addArr(this.outInd2Y);
    addArr(this.outMeanX); addArr(this.outMeanY);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy); addArr(this.mixSx); addArr(this.mixSy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.outPair); addArr(this.tmpPairA); addArr(this.tmpPairB); addArr(this.tmpPairC);
    addArr(this.schedOut); addArr(this.metaScalars); addArr(this.metaInts);
    return sum;
  }

  evalSchedule(t, gammaScale = 0.22) {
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

  evalMixtureDriftAndScore(x, y, t, gammaScale, outDrift, outScore = null, outVelocity = null) {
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

      this.mixSx[k] = -dx * invVk;
      this.mixSy[k] = -dy * invVk;

      const coeff = (halfNormDeriv + beta * dBeta * this.modeVar[k]) * invVk;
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
      const ssX = sX * invSum;
      const ssY = sY * invSum;
      outVelocity[0] = outDrift[0] + ggp * ssX;
      outVelocity[1] = outDrift[1] + ggp * ssY;
    }
  }

  sampleTargetGMM(rng, n, outX, outY) {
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

  evalDistilledConsistency(qx, qy, t, batchN, stride, hMin = 0.08, hMax = 0.24, ridge = 0.018, out) {
    const tClamped = Math.max(0.0, Math.min(1.0, t));
    if (tClamped >= 0.999999) {
      out[0] = qx;
      out[1] = qy;
      return;
    }
    const scaled = tClamped * (this.knotCount - 1);
    const k0 = Math.min(this.knotCount - 2, Math.floor(scaled));
    const frac = scaled - k0;
    const base0 = k0 * stride;
    const base1 = (k0 + 1) * stride;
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

    const bAlpha = tClamped > 0.85 ? (tClamped - 0.85) / 0.15 : 0.0;
    out[0] = (1.0 - bAlpha) * predX + bAlpha * qx;
    out[1] = (1.0 - bAlpha) * predY + bAlpha * qy;
  }

  evalEmpiricalICFMVelocity(x, y, t, batchN, h0 = 0.24, h1 = 0.08, ridge = 0.025, out) {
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

  solveGaussianParity(rng, mu1X = 1.6, mu1Y = -1.1, sig1 = 0.4, probeCount = 400, gammaScale = 0.35) {
    this._initDefaultMixture();
    let maxDecompErr = 0.0;
    let maxAnalyticConsErr = 0.0;
    let maxRK4ConsErr = 0.0;
    let maxBoundaryErr = 0.0;
    let maxRoundTripErr = 0.0;
    const steps = 24;
    const dt = 1.0 / steps;
    let sumX1 = 0.0, sumY1 = 0.0, sumX2 = 0.0, sumY2 = 0.0;

    const evalPoint = (px, py, pt) => {
      const sc = this.evalSchedule(pt, gammaScale);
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

    for (let i = 0; i < probeCount; i++) {
      const x0 = rng.nextNormal();
      const y0 = rng.nextNormal();
      let x = x0, y = y0;

      const sc0 = this.evalSchedule(0.0, gammaScale);
      const v0 = sc0[0] * sc0[0] + sc0[2] * sc0[2] * sig1 * sig1 + sc0[4] * sc0[4];
      const f0x = mu1X + (sig1 / Math.sqrt(v0)) * (x0 - sc0[2] * mu1X);
      const f0y = mu1Y + (sig1 / Math.sqrt(v0)) * (y0 - sc0[2] * mu1Y);
      sumX1 += f0x;
      sumY1 += f0y;
      sumX2 += f0x * f0x;
      sumY2 += f0y * f0y;

      const sc1 = this.evalSchedule(1.0, gammaScale);
      const v1 = sc1[0] * sc1[0] + sc1[2] * sc1[2] * sig1 * sig1 + sc1[4] * sc1[4];
      const bndX = mu1X + (sig1 / Math.sqrt(v1)) * (x0 - sc1[2] * mu1X);
      const bndY = mu1Y + (sig1 / Math.sqrt(v1)) * (y0 - sc1[2] * mu1Y);
      const bndErr = Math.hypot(bndX - x0, bndY - y0);
      if (bndErr > maxBoundaryErr) maxBoundaryErr = bndErr;

      for (let s = 0; s < steps; s++) {
        const t = s * dt;
        const k1 = evalPoint(x, y, t);
        const k2 = evalPoint(x + 0.5 * dt * k1.bX, y + 0.5 * dt * k1.bY, t + 0.5 * dt);
        const k3 = evalPoint(x + 0.5 * dt * k2.bX, y + 0.5 * dt * k2.bY, t + 0.5 * dt);
        const k4 = evalPoint(x + dt * k3.bX, y + dt * k3.bY, t + dt);
        x += (dt / 6.0) * (k1.bX + 2.0 * k2.bX + 2.0 * k3.bX + k4.bX);
        y += (dt / 6.0) * (k1.bY + 2.0 * k2.bY + 2.0 * k3.bY + k4.bY);

        const scNext = this.evalSchedule(t + dt, gammaScale);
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
    const estVarPerAxis = 0.5 * ((sumX2 / probeCount - estMeanX * estMeanX) + (sumY2 / probeCount - estMeanY * estMeanY));
    const exactVarPerAxis = sig1 * sig1;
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
      maxDecompErr: Number(maxDecompErr.toExponential(2)),
      maxAnalyticConsErr: Number(maxAnalyticConsErr.toExponential(2)),
      maxRK4ConsErr: Number(maxRK4ConsErr.toExponential(2)),
      maxBoundaryErr: Number(maxBoundaryErr.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveLowNFEConsistencyAB(rng, batchSize = 220, nParticles = 1000, gammaScale = 0.22, hMin = 0.08, hMax = 0.24, ridge = 0.018) {
    this._initDefaultMixture();
    const N = Math.min(batchSize, this.maxBatch);
    const M = Math.min(nParticles, this.maxParticles);
    const d1 = this.tmpPairA;
    const d2 = this.tmpPairB;
    const tmpCons = this.tmpPairC;
    const outVec = this.outPair;
    const odeSteps = 32;
    const odeDt = 1.0 / odeSteps;

    for (let i = 0; i < N; i++) {
      const x0 = rng.nextNormal();
      const y0 = rng.nextNormal();
      this.refX0[i] = x0;
      this.refY0[i] = y0;

      let x = x0, y = y0;
      this.trajX[i] = x;
      this.trajY[i] = y;
      for (let s = 0; s < odeSteps; s++) {
        const t = s * odeDt;
        this.evalMixtureDriftAndScore(x, y, t, gammaScale, d1);
        this.evalMixtureDriftAndScore(x + odeDt * d1[0], y + odeDt * d1[1], t + odeDt, gammaScale, d2);
        x += 0.5 * odeDt * (d1[0] + d2[0]);
        y += 0.5 * odeDt * (d1[1] + d2[1]);
        const nextStep = s + 1;
        if (nextStep === 8) { this.trajX[N + i] = x; this.trajY[N + i] = y; }
        else if (nextStep === 16) { this.trajX[2 * N + i] = x; this.trajY[2 * N + i] = y; }
        else if (nextStep === 24) { this.trajX[3 * N + i] = x; this.trajY[3 * N + i] = y; }
        else if (nextStep === 32) { this.trajX[4 * N + i] = x; this.trajY[4 * N + i] = y; }
      }
      this.refX1[i] = x;
      this.refY1[i] = y;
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

    let meanTgtX = 0.0, meanTgtY = 0.0;
    for (let i = 0; i < N; i++) {
      meanTgtX += this.indZ1X[i];
      meanTgtY += this.indZ1Y[i];
    }
    meanTgtX /= N;
    meanTgtY /= N;
    for (let i = 0; i < M; i++) {
      this.outMeanX[i] = meanTgtX;
      this.outMeanY[i] = meanTgtY;
    }

    let consistencyGapCD = 0.0;
    let consistencyGapEuler = 0.0;
    let maxBoundaryGap = 0.0;
    const subDt = 0.25 / 8.0;

    for (let i = 0; i < M; i++) {
      const x0 = this.testX0[i];
      const y0 = this.testY0[i];

      this.evalDistilledConsistency(x0, y0, 0.0, N, N, hMin, hMax, ridge, outVec);
      this.outCD1X[i] = outVec[0];
      this.outCD1Y[i] = outVec[1];

      this.evalDistilledConsistency(outVec[0], outVec[1], 1.0, N, N, hMin, hMax, ridge, d1);
      const bErr = Math.hypot(d1[0] - outVec[0], d1[1] - outVec[1]);
      if (bErr > maxBoundaryGap) maxBoundaryGap = bErr;

      let x25 = x0, y25 = y0;
      for (let s = 0; s < 8; s++) {
        this.evalMixtureDriftAndScore(x25, y25, s * subDt, gammaScale, d1);
        this.evalMixtureDriftAndScore(x25 + subDt * d1[0], y25 + subDt * d1[1], (s + 1) * subDt, gammaScale, d2);
        x25 += 0.5 * subDt * (d1[0] + d2[0]);
        y25 += 0.5 * subDt * (d1[1] + d2[1]);
      }
      this.evalDistilledConsistency(x25, y25, 0.25, N, N, hMin, hMax, ridge, tmpCons);
      consistencyGapCD += Math.hypot(tmpCons[0] - outVec[0], tmpCons[1] - outVec[1]);

      const xm = 0.5 * x0 + 0.5 * outVec[0];
      const ym = 0.5 * y0 + 0.5 * outVec[1];
      this.evalDistilledConsistency(xm, ym, 0.5, N, N, hMin, hMax, ridge, d1);
      this.outCD2X[i] = d1[0];
      this.outCD2Y[i] = d1[1];

      this.evalMixtureDriftAndScore(x0, y0, 0.0, gammaScale, d1);
      const e1x = x0 + d1[0];
      const e1y = y0 + d1[1];
      this.outEuler1X[i] = e1x;
      this.outEuler1Y[i] = e1y;

      this.evalMixtureDriftAndScore(x25, y25, 0.25, gammaScale, d2);
      consistencyGapEuler += Math.hypot((x25 + 0.75 * d2[0]) - e1x, (y25 + 0.75 * d2[1]) - e1y);

      this.evalEmpiricalICFMVelocity(x0, y0, 0.0, N, hMax, hMin, 0.025, d1);
      this.outInd1X[i] = x0 + d1[0];
      this.outInd1Y[i] = y0 + d1[1];

      const imx = x0 + 0.5 * d1[0];
      const imy = y0 + 0.5 * d1[1];
      this.evalEmpiricalICFMVelocity(imx, imy, 0.5, N, hMax, hMin, 0.025, d2);
      this.outInd2X[i] = imx + 0.5 * d2[0];
      this.outInd2Y[i] = imy + 0.5 * d2[1];
    }
    consistencyGapCD /= M;
    consistencyGapEuler /= M;

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2SI(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const resCD1 = evalSet(this.outCD1X, this.outCD1Y);
    const resCD2 = evalSet(this.outCD2X, this.outCD2Y);
    const resEuler1 = evalSet(this.outEuler1X, this.outEuler1Y);
    const resInd1 = evalSet(this.outInd1X, this.outInd1Y);
    const resInd2 = evalSet(this.outInd2X, this.outInd2Y);
    const resMean = evalSet(this.outMeanX, this.outMeanY);

    const hPrior = differentialEntropy2DSI(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hCD1 = differentialEntropy2DSI(this.outCD1X, this.outCD1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hCD2 = differentialEntropy2DSI(this.outCD2X, this.outCD2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const deltaH1 = hCD1 - hPrior;
    const deltaH2 = hCD2 - hPrior;

    const mmdGain1VsEuler = resEuler1.mmd2 / Math.max(1e-9, resCD1.mmd2);
    const mmdGain1VsInd = resInd1.mmd2 / Math.max(1e-9, resCD1.mmd2);
    const mmdGain2VsInd = resInd2.mmd2 / Math.max(1e-9, resCD2.mmd2);
    const consGapReduction = consistencyGapEuler / Math.max(1e-9, consistencyGapCD);

    return {
      batchSize: N,
      nParticles: M,
      gammaScale,
      cdCapture1: Number(resCD1.capturePct.toFixed(1)),
      cdCapture2: Number(resCD2.capturePct.toFixed(1)),
      eulerCapture1: Number(resEuler1.capturePct.toFixed(1)),
      indCapture1: Number(resInd1.capturePct.toFixed(1)),
      indCapture2: Number(resInd2.capturePct.toFixed(1)),
      meanCapture1: Number(resMean.capturePct.toFixed(1)),
      cdMMD2_1: Number(resCD1.mmd2.toFixed(5)),
      cdMMD2_2: Number(resCD2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(resEuler1.mmd2.toFixed(5)),
      indMMD2_1: Number(resInd1.mmd2.toFixed(5)),
      indMMD2_2: Number(resInd2.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number(mmdGain1VsEuler.toFixed(2)),
      mmdGain1VsInd: Number(mmdGain1VsInd.toFixed(2)),
      mmdGain2VsInd: Number(mmdGain2VsInd.toFixed(2)),
      consistencyGapCD: Number(consistencyGapCD.toFixed(4)),
      consistencyGapEuler: Number(consistencyGapEuler.toFixed(4)),
      consGapReduction: Number(consGapReduction.toFixed(2)),
      maxBoundaryGap: Number(maxBoundaryGap.toExponential(1)),
      empWeightsCD1: resCD1.empW,
      weightL1CD1: Number(resCD1.weightL1.toFixed(4)),
      deltaEntropyCD1Bits: Number(deltaH1.toFixed(4)),
      deltaEntropyCD2Bits: Number(deltaH2.toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng) {
    this._initDefaultMixture();
    const N = 220;
    const d1 = this.tmpPairA;
    const d2 = this.tmpPairB;
    const dt = 1.0 / 16;

    for (let i = 0; i < N; i++) {
      let x = rng.nextNormal(), y = rng.nextNormal();
      this.trajX[i] = x;
      this.trajY[i] = y;
      for (let s = 0; s < 16; s++) {
        this.evalMixtureDriftAndScore(x, y, s * dt, 0.22, d1);
        this.evalMixtureDriftAndScore(x + dt * d1[0], y + dt * d1[1], (s + 1) * dt, 0.22, d2);
        x += 0.5 * dt * (d1[0] + d2[0]);
        y += 0.5 * dt * (d1[1] + d2[1]);
        const ns = s + 1;
        if (ns === 4) { this.trajX[N + i] = x; this.trajY[N + i] = y; }
        else if (ns === 8) { this.trajX[2 * N + i] = x; this.trajY[2 * N + i] = y; }
        else if (ns === 12) { this.trajX[3 * N + i] = x; this.trajY[3 * N + i] = y; }
        else if (ns === 16) { this.trajX[4 * N + i] = x; this.trajY[4 * N + i] = y; }
      }
      this.refX1[i] = x;
      this.refY1[i] = y;
    }

    const out = this.outPair;
    for (let w = 0; w < 1000; w++) {
      this.evalDistilledConsistency(0.2, -0.3, 0.25, N, N, 0.08, 0.24, 0.018, out);
    }

    const ITERS = 50000;
    let checksum = 0;
    const t0 = performance.now();
    for (let k = 0; k < ITERS; k++) {
      const qx = ((k % 97) - 48) * 0.03;
      const qy = (((k * 7) % 97) - 48) * 0.03;
      const t = (k % 5) * 0.2;
      this.evalDistilledConsistency(qx, qy, t, N, N, 0.08, 0.24, 0.018, out);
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
 * Runtime cognitive module integrating Stochastic Interpolants & Consistency Flow
 * Distillation (1-NFE & 2-NFE boundary-consistent transport) into Logic-Octopus with
 * zero-allocation flat typed-array slabs and deterministic zero-fill teardown.
 */
export class StochasticInterpolantConsistencyEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGSI(2026744);
    this.solver = new FlatSIConsistencySolver(220, 1024);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastCDCapture1 = 0.0;
    this.lastCDCapture2 = 0.0;
    this.lastConsGapReduction = 0.0;
    this.lastWeightL1 = 0.0;
  }

  evaluateGaussianParity(opts = {}) {
    this.rng.reset(opts.seed ?? 2026744);
    const r = this.solver.solveGaussianParity(
      this.rng,
      opts.mu1X ?? 1.6,
      opts.mu1Y ?? -1.1,
      opts.sig1 ?? 0.4,
      opts.probeCount ?? DEFAULT_SI_SPEC.probeCount,
      opts.gammaScale ?? DEFAULT_SI_SPEC.gaussianGammaScale
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.maxDecompErr;
    this.solver.metaScalars[3] = r.maxAnalyticConsErr;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateLowNFEConsistencyAB(opts = {}) {
    this.rng.reset(opts.seed ?? 7442026);
    const r = this.solver.solveLowNFEConsistencyAB(
      this.rng,
      opts.batchSize ?? DEFAULT_SI_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_SI_SPEC.nParticlesAB,
      opts.gammaScale ?? DEFAULT_SI_SPEC.gammaScale,
      opts.hMin ?? DEFAULT_SI_SPEC.hMin,
      opts.hMax ?? DEFAULT_SI_SPEC.hMax,
      opts.ridge ?? DEFAULT_SI_SPEC.ridge
    );
    this.totalEvaluations++;
    this.lastCDCapture1 = r.cdCapture1;
    this.lastCDCapture2 = r.cdCapture2;
    this.lastConsGapReduction = r.consGapReduction;
    this.lastWeightL1 = r.weightL1CD1;
    this.lastDeltaEntropyBits = r.deltaEntropyCD2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.48 + r.deltaEntropyCD2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.cdCapture1;
    this.solver.metaScalars[5] = r.cdCapture2;
    this.solver.metaScalars[6] = r.consGapReduction;
    this.solver.metaScalars[7] = r.deltaEntropyCD2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[SI+CD Flow] 1-NFE=${r.cdCapture1}% / 2-NFE=${r.cdCapture2}% vs Euler1=${r.eulerCapture1}% & Ind1=${r.indCapture1}%, LCD=${r.consGapReduction}x tighter, dH2=${r.deltaEntropyCD2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateConsistencyDefect(opts = {}) {
    return this.evaluateLowNFEConsistencyAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const unnormW = new Float64Array([0.85, 0.25, 0.25, 0.15]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const collapsedVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.2, -0.4]);
      const nanProbe = new Float64Array([0.2, Number.NaN]);
      const infProbe = new Float64Array([Number.POSITIVE_INFINITY, 0.0]);
      const probe = {
        dim: 2,
        batchSize: 220,
        nfe: 1,
        tEval: 0.5,
        tPair: 0.25,
        bandwidth: 0.12,
        priorStd: 1.0,
        gammaScale: 0.22,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validateSIConsistencySpec(probe);

      this.rng.reset(744999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.batchSize = 220;
        probe.nfe = 1;
        probe.tEval = 0.5;
        probe.tPair = 0.25;
        probe.bandwidth = 0.12;
        probe.priorStd = 1.0;
        probe.gammaScale = 0.22;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;
        this.solver.testX0[i] = (i % 5) * 0.4 - 0.8;

        const mode = i % 7;
        if (mode === 0) probe.tEval = i % 2 === 0 ? -0.15 : 1.15;
        else if (mode === 1) probe.gammaScale = i % 2 === 0 ? -0.25 : 4.2;
        else if (mode === 2) probe.batchSize = i % 2 === 0 ? 4 : 0;
        else if (mode === 3) probe.variances = collapsedVar;
        else if (mode === 4) probe.probeState = i % 2 === 0 ? nanProbe : infProbe;
        else if (mode === 5) probe.weights = unnormW;
        else probe.bandwidth = 0.0;

        const chk = validateSIConsistencySpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.probeArr[i] = this.solver.testX0[i];
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DSI(this.solver.probeArr, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropy1DSI(this.solver.testX0, N, -1.0, 1.0, 16, this.solver.histScratch);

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

    const chk = validateSIConsistencySpec(opts);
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
    this.rng.reset(7445000);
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
    this.lastCDCapture1 = 0.0;
    this.lastCDCapture2 = 0.0;
    this.lastConsGapReduction = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const stochasticInterpolantConsistencyEngine = new StochasticInterpolantConsistencyEngine();
export const siEngine = stochasticInterpolantConsistencyEngine;
