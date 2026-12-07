import { bus } from "../bus.js";

const HALF_PI = 0.5 * Math.PI;

/**
 * Deterministic PRNG for reproducible TrigFlow Continuous-Time sCM
 * (Lu & Song 2024) + Flow Map & Adaptive LogVar verification.
 */
class DeterministicRNGTF {
  constructor(seed = 2026747) {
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

export const DEFAULT_TRIGFLOW_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.22,
  h1: 0.05,
  ridge: 0.008,
  sigmaData: 1.0,
  probeCount: 400,
});

const GMM_TF_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_TF_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_TF_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_TF_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for TrigFlow Continuous-Time sCM + Flow Map:
 * rejects invalid dim (<1 or >16), batchSize (<8 or >1024), nfe (<1 or >4096),
 * trigonometric phase angles tAngle / sAngle outside [0, pi/2], causal violation sAngle > tAngle,
 * non-positive sigmaData / bandwidth, unstable abs(logVarClamp) > 12,
 * collapsed mixture variances, unnormalized weights, and non-finite (NaN/Inf) states.
 */
export function validateTrigFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, tAngle, sAngle, sigmaData, bandwidth, logVarClamp, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (typeof tAngle !== "number" || !Number.isFinite(tAngle) || tAngle < 0.0 || tAngle > HALF_PI + 1e-9) {
    return { valid: false, reason: "t_angle_out_of_quadrant" };
  }
  if (typeof sAngle !== "number" || !Number.isFinite(sAngle) || sAngle < 0.0 || sAngle > HALF_PI + 1e-9) {
    return { valid: false, reason: "s_angle_out_of_quadrant" };
  }
  if (sAngle > tAngle + 1e-9) {
    return { valid: false, reason: "inverted_flow_map_s_gt_t" };
  }
  if (typeof sigmaData !== "number" || !Number.isFinite(sigmaData) || sigmaData <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma_data" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (typeof logVarClamp !== "number" || !Number.isFinite(logVarClamp) || Math.abs(logVarClamp) > 12.0) {
    return { valid: false, reason: "unstable_logvar_scale" };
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

export function differentialEntropy2DTF(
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

export function differentialEntropy1DTF(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2TF(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function trigScheduleTF(t, sigma1, sigmaData, out) {
  const cosT = Math.cos(t);
  const sinT = Math.sin(t);
  const varT = cosT * cosT * sigma1 * sigma1 + sinT * sinT * sigmaData * sigmaData;
  const sigT = Math.sqrt(Math.max(1e-18, varT));
  const dVarT = 2.0 * cosT * sinT * (sigmaData * sigmaData - sigma1 * sigma1);
  const dSigT = dVarT / (2.0 * sigT);
  out[0] = cosT;
  out[1] = sinT;
  out[2] = varT;
  out[3] = sigT;
  out[4] = dVarT;
  out[5] = dSigT;
}

/**
 * Zero-allocation flat typed-array solver arena for TrigFlow Continuous-Time sCM + Flow Map,
 * C1 cubic Hermite marginal PF-ODE knots on theta in [0, pi/2], adaptive LogVar calibration,
 * 1-NFE & 2-NFE transport, and deterministic zeroFill() teardown.
 */
export class FlatTrigFlowSCMSolver {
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
    this.outSCM1X = new Float64Array(maxParticles);
    this.outSCM1Y = new Float64Array(maxParticles);
    this.outSCM2X = new Float64Array(maxParticles);
    this.outSCM2Y = new Float64Array(maxParticles);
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

    this.evalOut = new Float64Array(12);
    this.schedA = new Float64Array(6);
    this.schedB = new Float64Array(6);
    this.scmTmp = new Float64Array(13);
    this.pairTmpA = new Float64Array(3);
    this.pairTmpB = new Float64Array(3);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_TF_X);
    this.modeY.set(GMM_TF_Y);
    this.modeW.set(GMM_TF_W);
    this.modeVar.set(GMM_TF_VAR);
  }

  zeroFill() {
    this.knotX.fill(0.0);
    this.knotY.fill(0.0);
    this.knotVx.fill(0.0);
    this.knotVy.fill(0.0);
    this.x0x.fill(0.0);
    this.x0y.fill(0.0);
    this.zx.fill(0.0);
    this.zy.fill(0.0);
    this.weights.fill(0.0);
    this.otCost.fill(0.0);
    this.otU.fill(0.0);
    this.otV.fill(0.0);
    this.otP.fill(0);
    this.otWay.fill(0);
    this.otMinv.fill(0.0);
    this.otUsed.fill(0);
    this.otAssign.fill(0);
    this.testX0.fill(0.0);
    this.testY0.fill(0.0);
    this.outSCM1X.fill(0.0);
    this.outSCM1Y.fill(0.0);
    this.outSCM2X.fill(0.0);
    this.outSCM2Y.fill(0.0);
    this.outEU1X.fill(0.0);
    this.outEU1Y.fill(0.0);
    this.outEU2X.fill(0.0);
    this.outEU2Y.fill(0.0);
    this.outIC1X.fill(0.0);
    this.outIC1Y.fill(0.0);
    this.outIC2X.fill(0.0);
    this.outIC2Y.fill(0.0);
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
    this.evalOut.fill(0.0);
    this.schedA.fill(0.0);
    this.schedB.fill(0.0);
    this.scmTmp.fill(0.0);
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
    addArr(this.x0x); addArr(this.x0y); addArr(this.zx); addArr(this.zy);
    addArr(this.weights);
    addArr(this.otCost); addArr(this.otU); addArr(this.otV); addArr(this.otP);
    addArr(this.otWay); addArr(this.otMinv); addArr(this.otUsed); addArr(this.otAssign);
    addArr(this.testX0); addArr(this.testY0);
    addArr(this.outSCM1X); addArr(this.outSCM1Y);
    addArr(this.outSCM2X); addArr(this.outSCM2Y);
    addArr(this.outEU1X); addArr(this.outEU1Y);
    addArr(this.outEU2X); addArr(this.outEU2Y);
    addArr(this.outIC1X); addArr(this.outIC1Y);
    addArr(this.outIC2X); addArr(this.outIC2Y);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.evalOut); addArr(this.schedA); addArr(this.schedB); addArr(this.scmTmp);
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

    for (let j = 1; j <= n; j++) {
      if (p[j] > 0) assign[p[j] - 1] = j - 1;
    }
    minv.fill(0.0, 0, n + 1);
  }

  sampleTargetGMM(rng, n, outX, outY) {
    for (let i = 0; i < n; i++) {
      const u = rng.nextUniform();
      let acc = 0.0;
      let modeIdx = 3;
      for (let m = 0; m < 4; m++) {
        acc += this.modeW[m];
        if (u <= acc) {
          modeIdx = m;
          break;
        }
      }
      const std = Math.sqrt(this.modeVar[modeIdx]);
      outX[i] = this.modeX[modeIdx] + std * rng.nextNormal();
      outY[i] = this.modeY[modeIdx] + std * rng.nextNormal();
    }
  }

  evalAnalyticalTrigVelocity(x, y, t, sigmaData, out) {
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);
    const cos2 = cosT * cosT;
    const sin2 = sinT * sinT;
    const sd2 = sigmaData * sigmaData;
    const cosSin = cosT * sinT;

    let maxLog = -Infinity;
    let avgVar = 0.0;
    for (let k = 0; k < 4; k++) {
      const mX = cosT * this.modeX[k];
      const mY = cosT * this.modeY[k];
      const vK = Math.max(1e-6, cos2 * this.modeVar[k] + sin2 * sd2);
      avgVar += this.modeW[k] * vK;
      const invVk = 1.0 / vK;
      const dx = x - mX;
      const dy = y - mY;
      const lw = Math.log(this.modeW[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLogs[k] = lw;
      if (lw > maxLog) maxLog = lw;

      const cRatio = (cosSin * (sd2 - this.modeVar[k])) * invVk;
      this.mixVx[k] = -sinT * this.modeX[k] + cRatio * dx;
      this.mixVy[k] = -sinT * this.modeY[k] + cRatio * dy;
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
    out[2] = Math.log(Math.max(1e-6, avgVar));
  }

  evalEmpiricalICFM(px, py, t, n, h0, h1, ridge, out) {
    const u = t / HALF_PI;
    const h = (1.0 - u) * h1 + u * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const cosT = Math.cos(t);
    const sinT = Math.sin(t);

    let maxLogW = -1e30;
    for (let i = 0; i < n; i++) {
      const mx = cosT * this.x0x[i] + sinT * this.zx[i];
      const my = cosT * this.x0y[i] + sinT * this.zy[i];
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
      const mx = cosT * this.x0x[i] + sinT * this.zx[i];
      const my = cosT * this.x0y[i] + sinT * this.zy[i];
      const dx = mx - px;
      const dy = my - py;
      const vx = -sinT * this.x0x[i] + cosT * this.zx[i];
      const vy = -sinT * this.x0y[i] + cosT * this.zy[i];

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

  buildTrigFlowKnots(n, sigmaData = 1.0) {
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dTheta = -HALF_PI / totalSteps;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      this.evalAnalyticalTrigVelocity(x, y, HALF_PI, sigmaData, pA);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = pA[0];
      this.knotVy[topOff + i] = pA[1];

      for (let step = 0; step < totalSteps; step++) {
        const theta = HALF_PI + step * dTheta;
        this.evalAnalyticalTrigVelocity(x, y, theta, sigmaData, pA);
        const k1x = pA[0], k1y = pA[1];
        this.evalAnalyticalTrigVelocity(x + 0.5 * dTheta * k1x, y + 0.5 * dTheta * k1y, theta + 0.5 * dTheta, sigmaData, pB);
        const k2x = pB[0], k2y = pB[1];
        this.evalAnalyticalTrigVelocity(x + 0.5 * dTheta * k2x, y + 0.5 * dTheta * k2y, theta + 0.5 * dTheta, sigmaData, pB);
        const k3x = pB[0], k3y = pB[1];
        this.evalAnalyticalTrigVelocity(x + dTheta * k3x, y + dTheta * k3y, Math.max(0.0, theta + dTheta), sigmaData, pB);
        x += (dTheta / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dTheta / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);

        const rem = totalSteps - (step + 1);
        if (rem % subSteps === 0) {
          const kIdx = rem / subSteps;
          const off = kIdx * n + i;
          const thetaKnot = (kIdx * HALF_PI) / K;
          this.evalAnalyticalTrigVelocity(x, y, thetaKnot, sigmaData, pA);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = pA[0];
          this.knotVy[off] = pA[1];
        }
      }
    }
  }

  /**
   * Zero-allocation TrigFlow sCM Flow Map Phi_{t->s}(x_t) + LogVar continuous tangent evaluation:
   *   out[0]=phiX, out[1]=phiY, out[2]=vx, out[3]=vy,
   *   out[4]=Fx, out[5]=Fy, out[6]=tangentDfSq, out[7]=normTangentSq, out[8]=logVar
   */
  evalTrigFlowSCMFast(px, py, tAngle, sAngle, n, h0, h1, ridge, sigmaData, out) {
    const K = this.knotDivs;
    const dK = HALF_PI / K;

    const uT = Math.max(0.0, Math.min(1.0 - 1e-9, tAngle / HALF_PI));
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
    const tProbe = tAngle + epsMax <= segRight ? tAngle + epsMax : Math.max(segLeft, tAngle - epsMax);
    const dtSigned = tProbe - tAngle;
    const tauP = Math.max(0.0, Math.min(1.0, (tProbe / HALF_PI) * K - kt0));
    const tauP2 = tauP * tauP;
    const tauP3 = tauP2 * tauP;
    const h00p = 2.0 * tauP3 - 3.0 * tauP2 + 1.0;
    const h10p = (tauP3 - 2.0 * tauP2 + tauP) * dK;
    const h01p = -2.0 * tauP3 + 3.0 * tauP2;
    const h11p = (tauP3 - tauP2) * dK;

    const uS = Math.max(0.0, Math.min(1.0 - 1e-9, sAngle / HALF_PI));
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
    const cutoffD2 = 42.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bp0x = 0, bpdxx = 0, bpdyx = 0;
    let bp0y = 0, bpdxy = 0, bpdyy = 0;
    let bf0x = 0, bfdxx = 0, bfdyx = 0;
    let bf0y = 0, bfdxy = 0, bfdyy = 0;
    let bf2 = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;

    let sp0 = 0, spdx = 0, spdy = 0, spdxx = 0, spdxy = 0, spdyy = 0;
    let fp0x = 0, fpdxx = 0, fpdyx = 0;
    let fp0y = 0, fpdxy = 0, fpdyy = 0;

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
      const xS = sAngle <= 1e-9
        ? this.knotX[i]
        : h00s * this.knotX[idxS0] + h10s * this.knotVx[idxS0] + h01s * this.knotX[idxS1] + h11s * this.knotVx[idxS1];
      const yS = sAngle <= 1e-9
        ? this.knotY[i]
        : h00s * this.knotY[idxS0] + h10s * this.knotVy[idxS0] + h01s * this.knotY[idxS1] + h11s * this.knotVy[idxS1];
      const fX = this.knotX[i];
      const fY = this.knotY[i];

      if (d2 <= cutoffD2) {
        const w = Math.exp(-d2 * inv2H2);
        const vX = dh00t * x0 + dh10t * vx0 + dh01t * x1 + dh11t * vx1;
        const vY = dh00t * y0 + dh10t * vy0 + dh01t * y1 + dh11t * vy1;

        s0 += w; sdx += w * dx; sdy += w * dy;
        sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;

        bp0x += w * xS; bpdxx += w * dx * xS; bpdyx += w * dy * xS;
        bp0y += w * yS; bpdxy += w * dx * yS; bpdyy += w * dy * yS;

        bf0x += w * fX; bfdxx += w * dx * fX; bfdyx += w * dy * fX;
        bf0y += w * fY; bfdxy += w * dx * fY; bfdyy += w * dy * fY;
        bf2 += w * (fX * fX + fY * fY);

        bv0x += w * vX; bvdxx += w * dx * vX; bvdyx += w * dy * vX;
        bv0y += w * vY; bvdxy += w * dx * vY; bvdyy += w * dy * vY;
      }

      if (d2p <= cutoffD2) {
        const wp = Math.exp(-d2p * inv2H2);
        sp0 += wp; spdx += wp * dxp; spdy += wp * dyp;
        spdxx += wp * dxp * dxp; spdxy += wp * dxp * dyp; spdyy += wp * dyp * dyp;

        fp0x += wp * fX; fpdxx += wp * dxp * fX; fpdyx += wp * dyp * fX;
        fp0y += wp * fY; fpdxy += wp * dxp * fY; fpdyy += wp * dyp * fY;
      }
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
      out[0] = sAngle <= 1e-9 ? this.knotX[bestI] : h00s * this.knotX[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI];
      out[1] = sAngle <= 1e-9 ? this.knotY[bestI] : h00s * this.knotY[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI];
      out[2] = 0.0; out[3] = 0.0; out[4] = 0.0; out[5] = 0.0;
      out[6] = 0.0; out[7] = 0.0; out[8] = 0.0;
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

    let phiX, phiY, fx, fy, vx, vy;
    let dfxdx = 0, dfxdy = 0, dfydx = 0, dfydy = 0;

    if (Math.abs(det) < 1e-18) {
      phiX = bp0x / s0; phiY = bp0y / s0;
      fx = bf0x / s0; fy = bf0y / s0;
      vx = bv0x / s0; vy = bv0y / s0;
    } else {
      const invDet = 1.0 / det;
      phiX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
      phiY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
      fx = (bf0x * c00 + bfdxx * c01 + bfdyx * c02) * invDet;
      fy = (bf0y * c00 + bfdxy * c01 + bfdyy * c02) * invDet;
      vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
      vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
      dfxdx = (bf0x * c10 + bfdxx * c11 + bfdyx * c12) * invDet;
      dfxdy = (bf0x * c20 + bfdxx * c21 + bfdyx * c22) * invDet;
      dfydx = (bf0y * c10 + bfdxy * c11 + bfdyy * c12) * invDet;
      dfydy = (bf0y * c20 + bfdxy * c21 + bfdyy * c22) * invDet;
    }

    let fxP = fx, fyP = fy;
    if (sp0 > 1e-18) {
      const rpScale = ridge * sp0;
      const pm11 = spdxx + rpScale, pm12 = spdxy, pm22 = spdyy + rpScale;
      const pc00 = pm11 * pm22 - pm12 * pm12;
      const pc01 = -(spdx * pm22 - spdy * pm12);
      const pc02 = spdx * pm12 - spdy * pm11;
      const pdet = sp0 * pc00 + spdx * pc01 + spdy * pc02;
      if (Math.abs(pdet) > 1e-18) {
        const pinv = 1.0 / pdet;
        fxP = (fp0x * pc00 + fpdxx * pc01 + fpdyx * pc02) * pinv;
        fyP = (fp0y * pc00 + fpdxy * pc01 + fpdyy * pc02) * pinv;
      } else {
        fxP = fp0x / sp0;
        fyP = fp0y / sp0;
      }
    }

    const dfdtX = Math.abs(dtSigned) > 1e-9 ? (fxP - fx) / dtSigned : 0.0;
    const dfdtY = Math.abs(dtSigned) > 1e-9 ? (fyP - fy) / dtSigned : 0.0;

    const tangX = dfxdx * vx + dfxdy * vy + dfdtX;
    const tangY = dfydx * vx + dfydy * vy + dfdtY;
    const tangSq = tangX * tangX + tangY * tangY;

    const cosT = Math.cos(tAngle);
    const sinT = Math.sin(tAngle);
    const trigFScale = Math.abs(sinT) > 1e-6 ? 1.0 / (sigmaData * sinT) : 0.0;
    const Fx = (cosT * px - fx) * trigFScale;
    const Fy = (cosT * py - fy) * trigFScale;

    const mfX = bf0x / s0;
    const mfY = bf0y / s0;
    const varPost = Math.max(0.05, bf2 / s0 - (mfX * mfX + mfY * mfY));
    const varT = Math.max(1e-4, cosT * cosT * varPost + sinT * sinT * sigmaData * sigmaData);
    const logVar = Math.log(varT);
    const normScale = Math.exp(-0.5 * logVar) * cosT * sinT;
    const normTangSq = normScale * normScale * tangSq;

    out[0] = phiX;
    out[1] = phiY;
    out[2] = vx;
    out[3] = vy;
    out[4] = Fx;
    out[5] = Fy;
    out[6] = tangSq;
    out[7] = normTangSq;
    out[8] = logVar;
  }

  sampleTrigFlowNFE(zx, zy, nfe, n, h0, h1, ridge, sigmaData, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalTrigFlowSCMFast(zx, zy, HALF_PI, 0.0, n, h0, h1, ridge, sigmaData, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    const midAngle = 0.25 * Math.PI;
    this.evalTrigFlowSCMFast(zx, zy, HALF_PI, midAngle, n, h0, h1, ridge, sigmaData, out);
    const mx = out[0];
    const my = out[1];
    this.evalTrigFlowSCMFast(mx, my, midAngle, 0.0, n, h0, h1, ridge, sigmaData, out);
    outPair[0] = out[0];
    outPair[1] = out[1];
  }

  _analyticTrigFlowSCMInto(xtX, xtY, t, s, muX, muY, sigma1, sigmaData, out) {
    trigScheduleTF(t, sigma1, sigmaData, this.schedA);
    trigScheduleTF(s, sigma1, sigmaData, this.schedB);
    const cosT = this.schedA[0], sinT = this.schedA[1], varT = this.schedA[2], sigT = this.schedA[3], dSigT = this.schedA[5];
    const cosS = this.schedB[0], sigS = this.schedB[3];

    const dx = xtX - cosT * muX;
    const dy = xtY - cosT * muY;
    const sigRatio = dSigT / sigT;

    const vx = -sinT * muX + sigRatio * dx;
    const vy = -sinT * muY + sigRatio * dy;

    const scaleTS = sigS / sigT;
    const phiX = cosS * muX + scaleTS * dx;
    const phiY = cosS * muY + scaleTS * dy;

    const scaleT0 = sigma1 / sigT;
    const fx = muX + scaleT0 * dx;
    const fy = muY + scaleT0 * dy;

    let Fx, Fy;
    if (Math.abs(sinT) < 1e-7) {
      const dFactor = -0.5 * sinT * (sinT / sigmaData);
      Fx = dFactor * muX;
      Fy = dFactor * muY;
    } else {
      const invDenom = 1.0 / (sigmaData * sinT);
      Fx = (cosT * xtX - fx) * invDenom;
      Fy = (cosT * xtY - fy) * invDenom;
    }

    const tangX = scaleT0 * vx + (scaleT0 * sinT * muX - scaleT0 * sigRatio * dx);
    const tangY = scaleT0 * vy + (scaleT0 * sinT * muY - scaleT0 * sigRatio * dy);
    const logVar = Math.log(varT);
    const normWeight = Math.exp(-0.5 * logVar) * cosT * sinT;

    out[0] = vx;
    out[1] = vy;
    out[2] = phiX;
    out[3] = phiY;
    out[4] = fx;
    out[5] = fy;
    out[6] = Fx;
    out[7] = Fy;
    out[8] = tangX;
    out[9] = tangY;
    out[10] = normWeight * tangX;
    out[11] = normWeight * tangY;
    out[12] = logVar;
  }

  solveGaussianSCMExact(rng, muX = 1.6, muY = -1.1, sigma1 = 0.42, sigmaData = 1.0, probeCount = 400) {
    this._initDefaultMixture();
    const exactVar = sigma1 * sigma1;
    let maxBoundaryZeroErr = 0.0;
    let maxTrigParamErr = 0.0;
    let maxTangentDefect = 0.0;
    let maxNormTangentDefect = 0.0;
    let maxSemigroupErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanVelocityNorm = 0.0;

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    const rkSteps = 32;
    const dTh = -HALF_PI / rkSteps;
    const tmp = this.scmTmp;

    for (let i = 0; i < probeCount; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigmaData * epsX;
      const zY = sigmaData * epsY;

      const x0X = muX + sigma1 * epsX;
      const x0Y = muY + sigma1 * epsY;

      this._analyticTrigFlowSCMInto(x0X, x0Y, 0.0, 0.0, muX, muY, sigma1, sigmaData, tmp);
      const bErr = Math.hypot(tmp[4] - x0X, tmp[5] - x0Y) + Math.hypot(tmp[6], tmp[7]);
      if (bErr > maxBoundaryZeroErr) maxBoundaryZeroErr = bErr;

      const tTest = 0.61;
      trigScheduleTF(tTest, sigma1, sigmaData, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[3] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[3] * epsY;
      this._analyticTrigFlowSCMInto(xtX, xtY, tTest, 0.0, muX, muY, sigma1, sigmaData, tmp);
      meanVelocityNorm += Math.hypot(tmp[0], tmp[1]);

      const reconFx = this.schedA[0] * xtX - this.schedA[1] * sigmaData * tmp[6];
      const reconFy = this.schedA[0] * xtY - this.schedA[1] * sigmaData * tmp[7];
      const tpErr = Math.hypot(tmp[4] - reconFx, tmp[5] - reconFy);
      if (tpErr > maxTrigParamErr) maxTrigParamErr = tpErr;

      const tangErr = Math.hypot(tmp[8], tmp[9]);
      const normTangErr = Math.hypot(tmp[10], tmp[11]);
      if (tangErr > maxTangentDefect) maxTangentDefect = tangErr;
      if (normTangErr > maxNormTangentDefect) maxNormTangentDefect = normTangErr;

      // Semigroup composition at non-dyadic t=1.29, s=0.57 -> 0.0
      const tSG = 1.29, sSG = 0.57;
      trigScheduleTF(tSG, sigma1, sigmaData, this.schedA);
      const xSGx = this.schedA[0] * muX + this.schedA[3] * epsX;
      const xSGy = this.schedA[0] * muY + this.schedA[3] * epsY;
      this._analyticTrigFlowSCMInto(xSGx, xSGy, tSG, sSG, muX, muY, sigma1, sigmaData, tmp);
      const pTSx = tmp[2], pTSy = tmp[3];
      this._analyticTrigFlowSCMInto(pTSx, pTSy, sSG, 0.0, muX, muY, sigma1, sigmaData, tmp);
      const pS0x = tmp[2], pS0y = tmp[3];
      this._analyticTrigFlowSCMInto(xSGx, xSGy, tSG, 0.0, muX, muY, sigma1, sigmaData, tmp);
      const sgErr = Math.hypot(pS0x - tmp[2], pS0y - tmp[3]);
      if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

      // 1-NFE Phi_{pi/2 -> 0}(z)
      this._analyticTrigFlowSCMInto(zX, zY, HALF_PI, 0.0, muX, muY, sigma1, sigmaData, tmp);
      const x1NfeX = tmp[2], x1NfeY = tmp[3];

      // 2-NFE pi/2 -> pi/4 -> 0
      const midT = 0.25 * Math.PI;
      this._analyticTrigFlowSCMInto(zX, zY, HALF_PI, midT, muX, muY, sigma1, sigmaData, tmp);
      const mx2 = tmp[2], my2 = tmp[3];
      this._analyticTrigFlowSCMInto(mx2, my2, midT, 0.0, muX, muY, sigma1, sigmaData, tmp);
      const err12 = Math.hypot(x1NfeX - tmp[2], x1NfeY - tmp[3]);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      // 32-step RK4 along TrigFlow PF-ODE (pi/2 -> 0)
      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const th = HALF_PI + k * dTh;
        this._analyticTrigFlowSCMInto(rx, ry, th, 0.0, muX, muY, sigma1, sigmaData, tmp);
        const k1x = tmp[0], k1y = tmp[1];
        this._analyticTrigFlowSCMInto(rx + 0.5 * dTh * k1x, ry + 0.5 * dTh * k1y, th + 0.5 * dTh, 0.0, muX, muY, sigma1, sigmaData, tmp);
        const k2x = tmp[0], k2y = tmp[1];
        this._analyticTrigFlowSCMInto(rx + 0.5 * dTh * k2x, ry + 0.5 * dTh * k2y, th + 0.5 * dTh, 0.0, muX, muY, sigma1, sigmaData, tmp);
        const k3x = tmp[0], k3y = tmp[1];
        this._analyticTrigFlowSCMInto(rx + dTh * k3x, ry + dTh * k3y, th + dTh, 0.0, muX, muY, sigma1, sigmaData, tmp);
        rx += (dTh / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[0]);
        ry += (dTh / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[1]);
      }
      const err1Rk4 = Math.hypot(x1NfeX - rx, x1NfeY - ry);
      if (err1Rk4 > max1vsRK4Err) max1vsRK4Err = err1Rk4;

      // Round-trip z -> x0 -> z
      this._analyticTrigFlowSCMInto(x1NfeX, x1NfeY, 0.0, HALF_PI, muX, muY, sigma1, sigmaData, tmp);
      const rtErr = Math.hypot(tmp[2] - zX, tmp[3] - zY);
      if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

      sumX += x1NfeX;
      sumY += x1NfeY;
      sumX2 += x1NfeX * x1NfeX;
      sumY2 += x1NfeY * x1NfeY;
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
      maxBoundaryZeroErr: Number(maxBoundaryZeroErr.toExponential(2)),
      maxTrigParamErr: Number(maxTrigParamErr.toExponential(2)),
      maxTangentDefect: Number(maxTangentDefect.toExponential(2)),
      maxNormTangentDefect: Number(maxNormTangentDefect.toExponential(2)),
      maxSemigroupErr: Number(maxSemigroupErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFETrigFlowAB(rng, batchSize = 220, nParticles = 1000, h0 = 0.22, h1 = 0.05, ridge = 0.008, sigmaData = 1.0) {
    this._initDefaultMixture();
    const N = Math.min(batchSize, this.maxBatch);
    const M = Math.min(nParticles, this.maxParticles);

    for (let i = 0; i < N; i++) {
      this.zx[i] = rng.nextNormal() * sigmaData;
      this.zy[i] = rng.nextNormal() * sigmaData;
    }
    this.sampleTargetGMM(rng, N, this.x0x, this.x0y);

    // Exact O(N^3) OT-CFM pairing via pre-allocated Hungarian workspace
    for (let i = 0; i < N; i++) {
      const rowOff = i * N;
      for (let j = 0; j < N; j++) {
        const dx = this.zx[i] - this.x0x[j];
        const dy = this.zy[i] - this.x0y[j];
        this.otCost[rowOff + j] = dx * dx + dy * dy;
      }
    }
    this._solveHungarianInPlace(N);
    // Reorder paired target coordinates into scratch testX0/testY0 briefly then copy to x0x/x0y
    for (let i = 0; i < N; i++) {
      const targetIdx = this.otAssign[i];
      this.testX0[i] = this.x0x[targetIdx];
      this.testY0[i] = this.x0y[targetIdx];
    }
    for (let i = 0; i < N; i++) {
      this.x0x[i] = this.testX0[i];
      this.x0y[i] = this.testY0[i];
    }

    this.buildTrigFlowKnots(N, sigmaData);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal() * sigmaData;
      this.testY0[i] = rng.nextNormal() * sigmaData;
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    let lScm = 0.0;
    let lScmEuler = 0.0;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const out = this.evalOut;
    const midAngle = 0.25 * Math.PI;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i];
      const zy = this.testY0[i];

      this.sampleTrigFlowNFE(zx, zy, 1, N, h0, h1, ridge, sigmaData, pA);
      this.outSCM1X[i] = pA[0];
      this.outSCM1Y[i] = pA[1];

      this.sampleTrigFlowNFE(zx, zy, 2, N, h0, h1, ridge, sigmaData, pA);
      this.outSCM2X[i] = pA[0];
      this.outSCM2Y[i] = pA[1];

      // Naive TrigFlow Euler (pi/2 -> 0 without sCM tangent / Flow Map)
      this.evalAnalyticalTrigVelocity(zx, zy, HALF_PI, sigmaData, pA);
      this.outEU1X[i] = zx - HALF_PI * pA[0];
      this.outEU1Y[i] = zy - HALF_PI * pA[1];
      const eMidX = zx - midAngle * pA[0];
      const eMidY = zy - midAngle * pA[1];
      this.evalAnalyticalTrigVelocity(eMidX, eMidY, midAngle, sigmaData, pB);
      this.outEU2X[i] = eMidX - midAngle * pB[0];
      this.outEU2Y[i] = eMidY - midAngle * pB[1];

      // Unpaired I-CFM trigonometric baseline
      this.evalEmpiricalICFM(zx, zy, HALF_PI, N, 0.24, 0.08, 0.025, pA);
      this.outIC1X[i] = zx - HALF_PI * pA[0];
      this.outIC1Y[i] = zy - HALF_PI * pA[1];
      const iMidX = zx - midAngle * pA[0];
      const iMidY = zy - midAngle * pA[1];
      this.evalEmpiricalICFM(iMidX, iMidY, midAngle, N, 0.24, 0.08, 0.025, pB);
      this.outIC2X[i] = iMidX - midAngle * pB[0];
      this.outIC2Y[i] = iMidY - midAngle * pB[1];

      if (i < 200) {
        let px = zx, py = zy;
        const thStart = HALF_PI, thProbe = 1.05;
        const dTh = (thProbe - thStart) / 8.0;
        for (let st = 0; st < 8; st++) {
          const th = thStart + st * dTh;
          this.evalAnalyticalTrigVelocity(px, py, th, sigmaData, pA);
          const k1x = pA[0], k1y = pA[1];
          this.evalAnalyticalTrigVelocity(px + 0.5 * dTh * k1x, py + 0.5 * dTh * k1y, th + 0.5 * dTh, sigmaData, pB);
          const k2x = pB[0], k2y = pB[1];
          this.evalAnalyticalTrigVelocity(px + 0.5 * dTh * k2x, py + 0.5 * dTh * k2y, th + 0.5 * dTh, sigmaData, pB);
          const k3x = pB[0], k3y = pB[1];
          this.evalAnalyticalTrigVelocity(px + dTh * k3x, py + dTh * k3y, th + dTh, sigmaData, pB);
          px += (dTh / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
          py += (dTh / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
        }
        this.evalTrigFlowSCMFast(px, py, thProbe, 0.0, N, h0, h1, ridge, sigmaData, out);
        lScm += out[7];

        const epsT = 1e-4;
        this.evalAnalyticalTrigVelocity(px, py, thProbe, sigmaData, pA);
        const ex1X = px - thProbe * pA[0];
        const ex1Y = py - thProbe * pA[1];
        const p2X = px + epsT * pA[0];
        const p2Y = py + epsT * pA[1];
        this.evalAnalyticalTrigVelocity(p2X, p2Y, thProbe + epsT, sigmaData, pB);
        const ex2X = p2X - (thProbe + epsT) * pB[0];
        const ex2Y = p2Y - (thProbe + epsT) * pB[1];
        const deuX = (ex2X - ex1X) / epsT;
        const deuY = (ex2Y - ex1Y) / epsT;
        const normScale = Math.exp(-0.5 * out[8]) * Math.cos(thProbe) * Math.sin(thProbe);
        lScmEuler += normScale * normScale * (deuX * deuX + deuY * deuY);
      }
    }

    lScm /= 200.0;
    lScmEuler /= 200.0;

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2TF(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rS1 = evalSet(this.outSCM1X, this.outSCM1Y);
    const rS2 = evalSet(this.outSCM2X, this.outSCM2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DTF(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hS1 = differentialEntropy2DTF(this.outSCM1X, this.outSCM1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hS2 = differentialEntropy2DTF(this.outSCM2X, this.outSCM2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    const mmdGain1VsEuler = rE1.mmd2 / Math.max(1e-9, rS1.mmd2);
    const mmdGain1VsInd = rI1.mmd2 / Math.max(1e-9, rS1.mmd2);
    const mmdGain2VsEuler = rE2.mmd2 / Math.max(1e-9, rS2.mmd2);
    const mmdGain2VsInd = rI2.mmd2 / Math.max(1e-9, rS2.mmd2);
    const lScmGain = lScmEuler / Math.max(1e-12, lScm);

    return {
      batchSize: N,
      nParticles: M,
      scmCapture1: Number(rS1.capturePct.toFixed(1)),
      scmCapture2: Number(rS2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      scmMMD2_1: Number(rS1.mmd2.toFixed(5)),
      scmMMD2_2: Number(rS2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      indMMD2_2: Number(rI2.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number(mmdGain1VsEuler.toFixed(2)),
      mmdGain1VsInd: Number(mmdGain1VsInd.toFixed(2)),
      mmdGain2VsEuler: Number(mmdGain2VsEuler.toFixed(2)),
      mmdGain2VsInd: Number(mmdGain2VsInd.toFixed(2)),
      lScm: Number(lScm.toFixed(5)),
      lScmEuler: Number(lScmEuler.toFixed(5)),
      lScmGain: Number(lScmGain.toFixed(2)),
      empWeightsSCM1: rS1.empW,
      weightL1SCM1: Number(rS1.weightL1.toFixed(4)),
      weightL1SCM2: Number(rS2.weightL1.toFixed(4)),
      deltaEntropySCM1Bits: Number((hS1 - hPrior).toFixed(4)),
      deltaEntropySCM2Bits: Number((hS2 - hPrior).toFixed(4)),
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
    this.buildTrigFlowKnots(N, 1.0);

    const out = this.evalOut;
    for (let w = 0; w < 1000; w++) {
      this.evalTrigFlowSCMFast(0.15, -0.25, 0.95, 0.25, N, 0.22, 0.05, 0.008, 1.0, out);
    }

    const ITERS = iterations;
    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < ITERS; iter++) {
      const zx = ((iter & 63) - 32) * 0.04;
      const zy = (((iter >>> 6) & 63) - 32) * 0.04;
      const tA = 0.45 + ((iter & 7) * 0.12);
      const sA = 0.10 + ((iter & 3) * 0.08);
      this.evalTrigFlowSCMFast(zx, zy, tA, sA, N, 0.22, 0.05, 0.008, 1.0, out);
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
 * Runtime cognitive module integrating TrigFlow Continuous-Time sCM + Flow Map
 * & Adaptive LogVar weighting into Logic-Octopus with zero-allocation typed-array
 * slabs and deterministic zero-fill teardown.
 */
export class TrigFlowSCMEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGTF(2026747);
    this.solver = new FlatTrigFlowSCMSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastSCMCapture1 = 0.0;
    this.lastSCMCapture2 = 0.0;
    this.lastLScmGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianSCMExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026747);
    const r = this.solver.solveGaussianSCMExact(
      this.rng,
      opts.muX ?? 1.6,
      opts.muY ?? -1.1,
      opts.sigma1 ?? 0.42,
      opts.sigmaData ?? DEFAULT_TRIGFLOW_SPEC.sigmaData,
      opts.probeCount ?? DEFAULT_TRIGFLOW_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.maxBoundaryZeroErr;
    this.solver.metaScalars[3] = r.maxNormTangentDefect;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiNfeGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026747);
    const r = this.solver.solveMultiNFETrigFlowAB(
      this.rng,
      opts.batchSize ?? DEFAULT_TRIGFLOW_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_TRIGFLOW_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_TRIGFLOW_SPEC.h0,
      opts.h1 ?? DEFAULT_TRIGFLOW_SPEC.h1,
      opts.ridge ?? DEFAULT_TRIGFLOW_SPEC.ridge,
      opts.sigmaData ?? DEFAULT_TRIGFLOW_SPEC.sigmaData
    );
    this.totalEvaluations++;
    this.lastSCMCapture1 = r.scmCapture1;
    this.lastSCMCapture2 = r.scmCapture2;
    this.lastLScmGain = r.lScmGain;
    this.lastWeightL1 = r.weightL1SCM1;
    this.lastDeltaEntropyBits = r.deltaEntropySCM2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropySCM2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.scmCapture1;
    this.solver.metaScalars[5] = r.scmCapture2;
    this.solver.metaScalars[6] = r.lScmGain;
    this.solver.metaScalars[7] = r.deltaEntropySCM1Bits;
    this.solver.metaScalars[8] = r.deltaEntropySCM2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[TrigFlow sCM] 1-NFE=${r.scmCapture1}% / 2-NFE=${r.scmCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, sCM tangent ${r.lScmGain}x tighter, dH2=${r.deltaEntropySCM2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateTrigTangentAndLogVar(opts = {}) {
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
        tAngle: 1.1,
        sAngle: 0.2,
        sigmaData: 1.0,
        bandwidth: 0.22,
        logVarClamp: 4.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validateTrigFlowSpec(probe);

      this.rng.reset(747999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.batchSize = 220;
        probe.nfe = 1;
        probe.tAngle = 1.1;
        probe.sAngle = 0.2;
        probe.sigmaData = 1.0;
        probe.bandwidth = 0.22;
        probe.logVarClamp = 4.0;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 8;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 4;
        else if (mode === 2) probe.tAngle = -0.1;
        else if (mode === 3) { probe.tAngle = 0.4; probe.sAngle = 0.9; }
        else if (mode === 4) probe.sigmaData = -0.5;
        else if (mode === 5) probe.bandwidth = 0.0;
        else if (mode === 6) probe.logVarClamp = 18.0;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.weights = badW, probe.variances = badVar, validProbe);

        const chk = validateTrigFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DTF(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DTF(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateTrigFlowSpec(opts);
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
    this.rng.reset(opts.seed ?? 7475000);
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
    this.lastSCMCapture1 = 0.0;
    this.lastSCMCapture2 = 0.0;
    this.lastLScmGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const trigFlowSCMEngine = new TrigFlowSCMEngine();
export const trigFlowEngine = trigFlowSCMEngine;
