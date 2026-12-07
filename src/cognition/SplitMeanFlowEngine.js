import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Split MeanFlow Boundary Distillation (SMF)
 * verification, multi-NFE transport benchmarks, and adversarial quarantine.
 */
class DeterministicRNGSmf {
  constructor(seed = 2026750) {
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

export const DEFAULT_SMF_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.21,
  h1: 0.044,
  ridge: 0.008,
  sigma0: 1.0,
  probeCount: 800,
});

const GMM_SMF_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_SMF_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_SMF_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_SMF_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Split MeanFlow Boundary Distillation (SMF):
 * rejects invalid dim (<1 or >16), batchSize (<4 or >1024), nfe (<1 or >4096),
 * unordered or out-of-range split times (0 <= rTime <= mTime <= tTime <= 1),
 * splitLambda outside (0, 1), non-positive sigma0/bandwidth,
 * collapsed mixture variances, unnormalized weights, and NaN/Inf states.
 */
export function validateSplitMeanFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const {
    dim,
    batchSize,
    nfe,
    rTime,
    mTime = null,
    tTime,
    splitLambda = 0.5,
    sigma0,
    bandwidth,
    weights,
    variances,
    probeState,
  } = spec;

  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 4 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(nfe) || nfe < 1 || nfe > 4096) {
    return { valid: false, reason: "invalid_nfe_budget" };
  }
  if (typeof rTime !== "number" || !Number.isFinite(rTime) || rTime < 0.0 || rTime > 1.0 + 1e-9) {
    return { valid: false, reason: "r_time_out_of_bounds" };
  }
  if (typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < 0.0 || tTime > 1.0 + 1e-9) {
    return { valid: false, reason: "t_time_out_of_bounds" };
  }
  if (mTime !== null) {
    if (
      typeof mTime !== "number" ||
      !Number.isFinite(mTime) ||
      mTime < rTime - 1e-9 ||
      mTime > tTime + 1e-9
    ) {
      return { valid: false, reason: "split_time_ordering_violation" };
    }
  } else if (rTime > tTime + 1e-9) {
    return { valid: false, reason: "split_time_ordering_violation" };
  }
  if (typeof splitLambda !== "number" || !Number.isFinite(splitLambda) || splitLambda <= 1e-6 || splitLambda >= 1.0 - 1e-6) {
    return { valid: false, reason: "split_lambda_out_of_open_unit_interval" };
  }
  if (typeof sigma0 !== "number" || !Number.isFinite(sigma0) || sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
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

export function differentialEntropy2DSmf(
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

export function differentialEntropy1DSmf(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2Smf(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function linearScheduleSmf(t, sigma1, sigma0, out) {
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
 * Zero-allocation flat typed-array solver arena for Split MeanFlow Boundary Distillation (SMF):
 * diagonal boundary condition u(x_t, t, t) = v(x_t, t), midpoint split conservation
 * u(x_t, r, t) = lambda * u(x_t, m, t) + (1 - lambda) * u(Psi_{t->m}(x_t), r, m),
 * 1-NFE & 2-NFE multimodal transport, and deterministic zeroFill() teardown.
 */
export class FlatSplitMeanFlowSolver {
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
    this.outSMF1X = new Float64Array(maxParticles);
    this.outSMF1Y = new Float64Array(maxParticles);
    this.outSMF2X = new Float64Array(maxParticles);
    this.outSMF2Y = new Float64Array(maxParticles);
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

    this.evalOut = new Float64Array(6);
    this.schedA = new Float64Array(4);
    this.schedB = new Float64Array(4);
    this.smfTmp = new Float64Array(6);
    this.pairTmpA = new Float64Array(3);
    this.pairTmpB = new Float64Array(3);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_SMF_X);
    this.modeY.set(GMM_SMF_Y);
    this.modeW.set(GMM_SMF_W);
    this.modeVar.set(GMM_SMF_VAR);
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
    this.outSMF1X.fill(0.0); this.outSMF1Y.fill(0.0);
    this.outSMF2X.fill(0.0); this.outSMF2Y.fill(0.0);
    this.outEU1X.fill(0.0); this.outEU1Y.fill(0.0);
    this.outEU2X.fill(0.0); this.outEU2Y.fill(0.0);
    this.outIC1X.fill(0.0); this.outIC1Y.fill(0.0);
    this.outIC2X.fill(0.0); this.outIC2Y.fill(0.0);
    this.gmmRefX.fill(0.0); this.gmmRefY.fill(0.0);
    this.probeArr.fill(0.0);
    this.modeX.fill(0.0); this.modeY.fill(0.0); this.modeW.fill(0.0); this.modeVar.fill(0.0);
    this.mixLogs.fill(0.0); this.mixVx.fill(0.0); this.mixVy.fill(0.0);
    this.modeHits.fill(0); this.histScratch.fill(0);
    this.evalOut.fill(0.0); this.schedA.fill(0.0); this.schedB.fill(0.0); this.smfTmp.fill(0.0);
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
    addArr(this.outSMF1X); addArr(this.outSMF1Y);
    addArr(this.outSMF2X); addArr(this.outSMF2Y);
    addArr(this.outEU1X); addArr(this.outEU1Y);
    addArr(this.outEU2X); addArr(this.outEU2Y);
    addArr(this.outIC1X); addArr(this.outIC1Y);
    addArr(this.outIC2X); addArr(this.outIC2Y);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.evalOut); addArr(this.schedA); addArr(this.schedB); addArr(this.smfTmp);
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

  buildMarginalTrajectoryKnots(n, sigma0 = 1.0) {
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
   * Zero-allocation Split MeanFlow Boundary Distillation evaluation:
   * out[0]=psiX, out[1]=psiY, out[2]=ux, out[3]=uy, out[4]=vx, out[5]=vy.
   */
  evalSplitMeanFlowFast(px, py, r, t, n, h0, h1, ridge, out) {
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

    let psiX, psiY, vx, vy;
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

  sampleSMFNFE(zx, zy, nfe, n, h0, h1, ridge, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalSplitMeanFlowFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, out);
      outPair[0] = zx - out[2];
      outPair[1] = zy - out[3];
      return;
    }
    this.evalSplitMeanFlowFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, out);
    const mx = zx - 0.5 * out[2];
    const my = zy - 0.5 * out[3];
    this.evalSplitMeanFlowFast(mx, my, 0.0, 0.5, n, h0, h1, ridge, out);
    outPair[0] = mx - 0.5 * out[2];
    outPair[1] = my - 0.5 * out[3];
  }

  _analyticSMFFlowInto(xtX, xtY, r, t, muX, muY, sigma1, sigma0, out) {
    linearScheduleSmf(t, sigma1, sigma0, this.schedA);
    linearScheduleSmf(r, sigma1, sigma0, this.schedB);
    const dx = xtX - this.schedA[0] * muX;
    const dy = xtY - this.schedA[0] * muY;
    const invSt = 1.0 / this.schedA[2];
    const ratioT = this.schedA[3] * invSt;
    const vx = -muX + ratioT * dx;
    const vy = -muY + ratioT * dy;

    const scale = this.schedB[2] * invSt;
    const psiX = this.schedB[0] * muX + scale * dx;
    const psiY = this.schedB[0] * muY + scale * dy;
    const dt = t - r;
    out[4] = vx;
    out[5] = vy;
    if (Math.abs(dt) < 1e-8) {
      out[0] = xtX; out[1] = xtY; out[2] = vx; out[3] = vy;
    } else {
      out[0] = psiX; out[1] = psiY; out[2] = (xtX - psiX) / dt; out[3] = (xtY - psiY) / dt;
    }
  }

  solveGaussianSMFExact(rng, muX = -1.5, muY = 1.25, sigma1 = 0.44, sigma0 = 1.0, probeCount = 800) {
    this._initDefaultMixture();
    const nProbe = Math.min(probeCount, 800);
    const exactVar = sigma1 * sigma1;
    let maxIdentityErr = 0.0;
    let maxBoundaryErr = 0.0;
    let maxSplitResid = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanDisp = 0.0;
    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.smfTmp;

    for (let i = 0; i < nProbe; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tB = 0.64;
      linearScheduleSmf(tB, sigma1, sigma0, this.schedA);
      const xbX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xbY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticSMFFlowInto(xbX, xbY, tB, tB, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[0] - xbX, tmp[1] - xbY);
      const bErr = Math.hypot(tmp[2] - tmp[4], tmp[3] - tmp[5]);
      if (idErr > maxIdentityErr) maxIdentityErr = idErr;
      if (bErr > maxBoundaryErr) maxBoundaryErr = bErr;

      const tQ = 0.87, mQ = 0.51, rQ = 0.14;
      const lambda = (tQ - mQ) / (tQ - rQ);
      linearScheduleSmf(tQ, sigma1, sigma0, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[2] * epsY;

      this._analyticSMFFlowInto(xtX, xtY, rQ, tQ, muX, muY, sigma1, sigma0, tmp);
      const dirUx = tmp[2], dirUy = tmp[3];
      this._analyticSMFFlowInto(xtX, xtY, mQ, tQ, muX, muY, sigma1, sigma0, tmp);
      const topUx = tmp[2], topUy = tmp[3];
      const xmX = xtX - (tQ - mQ) * topUx;
      const xmY = xtY - (tQ - mQ) * topUy;
      this._analyticSMFFlowInto(xmX, xmY, rQ, mQ, muX, muY, sigma1, sigma0, tmp);
      const splitUx = lambda * topUx + (1.0 - lambda) * tmp[2];
      const splitUy = lambda * topUy + (1.0 - lambda) * tmp[3];
      const splitErr = Math.hypot(dirUx - splitUx, dirUy - splitUy);
      if (splitErr > maxSplitResid) maxSplitResid = splitErr;

      this._analyticSMFFlowInto(zX, zY, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
      const x1X = zX - tmp[2], x1Y = zY - tmp[3];
      meanDisp += Math.hypot(x1X - zX, x1Y - zY);

      this._analyticSMFFlowInto(zX, zY, 0.5, 1.0, muX, muY, sigma1, sigma0, tmp);
      const mxHalf = zX - 0.5 * tmp[2], myHalf = zY - 0.5 * tmp[3];
      this._analyticSMFFlowInto(mxHalf, myHalf, 0.0, 0.5, muX, muY, sigma1, sigma0, tmp);
      const err12 = Math.hypot(x1X - (mxHalf - 0.5 * tmp[2]), x1Y - (myHalf - 0.5 * tmp[3]));
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticSMFFlowInto(rx, ry, tk, tk, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[4], k1y = tmp[5];
        this._analyticSMFFlowInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[4], k2y = tmp[5];
        this._analyticSMFFlowInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[4], k3y = tmp[5];
        const tEnd = Math.max(0.0, tk + dt);
        this._analyticSMFFlowInto(rx + dt * k3x, ry + dt * k3y, tEnd, tEnd, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[4]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[5]);
      }
      const errRk = Math.hypot(x1X - rx, x1Y - ry);
      if (errRk > max1vsRK4Err) max1vsRK4Err = errRk;

      this._analyticSMFFlowInto(x1X, x1Y, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
      const rtErr = Math.hypot(tmp[0] - zX, tmp[1] - zY);
      if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

      sumX += x1X; sumY += x1Y;
      sumX2 += x1X * x1X; sumY2 += x1Y * x1Y;
    }

    meanDisp /= nProbe;
    const estMeanX = sumX / nProbe;
    const estMeanY = sumY / nProbe;
    const meanErr = Math.hypot(estMeanX - muX, estMeanY - muY);
    const estVarPerAxis = 0.5 * ((sumX2 / nProbe - estMeanX * estMeanX) + (sumY2 / nProbe - estMeanY * estMeanY));
    const varErr = Math.abs(estVarPerAxis - exactVar);

    return {
      probeCount: nProbe,
      estMeanX: Number(estMeanX.toFixed(4)),
      estMeanY: Number(estMeanY.toFixed(4)),
      meanErr: Number(meanErr.toFixed(4)),
      estVarPerAxis: Number(estVarPerAxis.toFixed(5)),
      exactVarPerAxis: Number(exactVar.toFixed(5)),
      varErr: Number(varErr.toFixed(5)),
      meanDisp: Number(meanDisp.toFixed(3)),
      maxIdentityErr: Number(maxIdentityErr.toExponential(2)),
      maxBoundaryErr: Number(maxBoundaryErr.toExponential(2)),
      maxSplitResid: Number(maxSplitResid.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFESMFAB(
    rng,
    batchSize = 220,
    nParticles = 1000,
    h0 = 0.21,
    h1 = 0.044,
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

    this.buildMarginalTrajectoryKnots(N, sigma0);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal() * sigma0;
      this.testY0[i] = rng.nextNormal() * sigma0;
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const out = this.evalOut;
    const P = Math.min(200, M);
    let smfSplitMSE = 0.0, euSplitMSE = 0.0, smfBndMSE = 0.0, icBndMSE = 0.0;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.sampleSMFNFE(zx, zy, 1, N, h0, h1, ridge, pA);
      this.outSMF1X[i] = pA[0]; this.outSMF1Y[i] = pA[1];
      this.sampleSMFNFE(zx, zy, 2, N, h0, h1, ridge, pA);
      this.outSMF2X[i] = pA[0]; this.outSMF2Y[i] = pA[1];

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

      if (i < P) {
        let px = zx, py = zy;
        const tQ = 0.88, mQ = 0.52, rQ = 0.12;
        const stepsQ = 4;
        const dQ = (tQ - 1.0) / stepsQ;
        for (let st = 0; st < stepsQ; st++) {
          const tk = 1.0 + st * dQ;
          this.evalAnalyticalGMMVelocity(px, py, tk, sigma0, pA);
          const k1x = pA[0], k1y = pA[1];
          this.evalAnalyticalGMMVelocity(px + 0.5 * dQ * k1x, py + 0.5 * dQ * k1y, tk + 0.5 * dQ, sigma0, pB);
          const k2x = pB[0], k2y = pB[1];
          this.evalAnalyticalGMMVelocity(px + 0.5 * dQ * k2x, py + 0.5 * dQ * k2y, tk + 0.5 * dQ, sigma0, pB);
          const k3x = pB[0], k3y = pB[1];
          this.evalAnalyticalGMMVelocity(px + dQ * k3x, py + dQ * k3y, tk + dQ, sigma0, pB);
          px += (dQ / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
          py += (dQ / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
        }

        const lambda = (tQ - mQ) / (tQ - rQ);
        this.evalSplitMeanFlowFast(px, py, rQ, tQ, N, h0, h1, ridge, out);
        const dirUx = out[2], dirUy = out[3];
        this.evalSplitMeanFlowFast(px, py, mQ, tQ, N, h0, h1, ridge, out);
        const topUx = out[2], topUy = out[3];
        const xmX = px - (tQ - mQ) * topUx;
        const xmY = py - (tQ - mQ) * topUy;
        this.evalSplitMeanFlowFast(xmX, xmY, rQ, mQ, N, h0, h1, ridge, out);
        const splUx = lambda * topUx + (1.0 - lambda) * out[2];
        const splUy = lambda * topUy + (1.0 - lambda) * out[3];
        smfSplitMSE += (dirUx - splUx) ** 2 + (dirUy - splUy) ** 2;

        this.evalAnalyticalGMMVelocity(px, py, tQ, sigma0, pA);
        const exmX = px - (tQ - mQ) * pA[0];
        const exmY = py - (tQ - mQ) * pA[1];
        this.evalAnalyticalGMMVelocity(exmX, exmY, mQ, sigma0, pB);
        const eSplUx = lambda * pA[0] + (1.0 - lambda) * pB[0];
        const eSplUy = lambda * pA[1] + (1.0 - lambda) * pB[1];
        euSplitMSE += (pA[0] - eSplUx) ** 2 + (pA[1] - eSplUy) ** 2;

        this.evalSplitMeanFlowFast(px, py, tQ, tQ, N, h0, h1, ridge, out);
        smfBndMSE += (out[2] - pA[0]) ** 2 + (out[3] - pA[1]) ** 2;

        this.evalEmpiricalICFM(px, py, tQ, N, 0.24, 0.08, 0.025, pB);
        icBndMSE += (pB[0] - pA[0]) ** 2 + (pB[1] - pA[1]) ** 2;
      }
    }

    smfSplitMSE /= P;
    euSplitMSE /= P;
    smfBndMSE /= P;
    icBndMSE /= P;
    const splitGapGain = euSplitMSE / Math.max(1e-12, smfSplitMSE);
    const bndGain = icBndMSE / Math.max(1e-12, smfBndMSE);

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Smf(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rS1 = evalSet(this.outSMF1X, this.outSMF1Y);
    const rS2 = evalSet(this.outSMF2X, this.outSMF2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rC1 = evalSet(this.outIC1X, this.outIC1Y);
    const rC2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DSmf(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hM1 = differentialEntropy2DSmf(this.outSMF1X, this.outSMF1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hM2 = differentialEntropy2DSmf(this.outSMF2X, this.outSMF2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      smfCapture1: Number(rS1.capturePct.toFixed(1)),
      smfCapture2: Number(rS2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rC1.capturePct.toFixed(1)),
      indCapture2: Number(rC2.capturePct.toFixed(1)),
      smfMMD2_1: Number(rS1.mmd2.toFixed(5)),
      smfMMD2_2: Number(rS2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rC1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rS1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rC1.mmd2 / Math.max(1e-9, rS1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rS2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rC2.mmd2 / Math.max(1e-9, rS2.mmd2)).toFixed(2)),
      lSplitSMF: Number(smfSplitMSE.toFixed(6)),
      lSplitEuler: Number(euSplitMSE.toFixed(6)),
      splitGapGain: Number(splitGapGain.toFixed(2)),
      lBndSMF: Number(smfBndMSE.toFixed(5)),
      lBndICFM: Number(icBndMSE.toFixed(5)),
      bndGain: Number(bndGain.toFixed(2)),
      empWeightsSMF1: rS1.empW,
      weightL1SMF1: Number(rS1.weightL1.toFixed(4)),
      weightL1SMF2: Number(rS2.weightL1.toFixed(4)),
      deltaEntropySMF1Bits: Number((hM1 - hPrior).toFixed(4)),
      deltaEntropySMF2Bits: Number((hM2 - hPrior).toFixed(4)),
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
    this.buildMarginalTrajectoryKnots(N, 1.0);

    const out = this.evalOut;
    for (let w = 0; w < 1000; w++) {
      this.evalSplitMeanFlowFast(0.15, -0.25, 0.12, 0.88, N, 0.21, 0.044, 0.008, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const tQ = 0.35 + ((iter & 7) * 0.08);
      const rQ = 0.05 + ((iter & 3) * 0.05);
      this.evalSplitMeanFlowFast(px, py, rQ, tQ, N, 0.21, 0.044, 0.008, out);
      if (Number.isFinite(out[0]) && Number.isFinite(out[2])) {
        checksum = (checksum + Math.round(Math.abs(out[2] + out[3]) * 100)) | 0;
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
 * Runtime cognitive module integrating Split MeanFlow Boundary Distillation (SMF)
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class SplitMeanFlowEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGSmf(2026750);
    this.solver = new FlatSplitMeanFlowSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastSMFCapture1 = 0.0;
    this.lastSMFCapture2 = 0.0;
    this.lastSplitGapGain = 0.0;
    this.lastBndGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianSMFExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026750);
    const r = this.solver.solveGaussianSMFExact(
      this.rng,
      opts.muX ?? -1.5,
      opts.muY ?? 1.25,
      opts.sigma1 ?? 0.44,
      opts.sigma0 ?? DEFAULT_SMF_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_SMF_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.meanDisp;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiNfeGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026750);
    const r = this.solver.solveMultiNFESMFAB(
      this.rng,
      opts.batchSize ?? DEFAULT_SMF_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_SMF_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_SMF_SPEC.h0,
      opts.h1 ?? DEFAULT_SMF_SPEC.h1,
      opts.ridge ?? DEFAULT_SMF_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_SMF_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastSMFCapture1 = r.smfCapture1;
    this.lastSMFCapture2 = r.smfCapture2;
    this.lastSplitGapGain = r.splitGapGain;
    this.lastBndGain = r.bndGain;
    this.lastWeightL1 = r.weightL1SMF1;
    this.lastDeltaEntropyBits = r.deltaEntropySMF2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropySMF2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[3] = r.smfCapture1;
    this.solver.metaScalars[4] = r.smfCapture2;
    this.solver.metaScalars[5] = r.splitGapGain;
    this.solver.metaScalars[6] = r.bndGain;
    this.solver.metaScalars[7] = r.deltaEntropySMF1Bits;
    this.solver.metaScalars[8] = r.deltaEntropySMF2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Split MeanFlow] 1-NFE=${r.smfCapture1}% / 2-NFE=${r.smfCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, L_split=${r.lSplitSMF} vs ${r.lSplitEuler}, dH2=${r.deltaEntropySMF2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateSplitResidual(opts = {}) {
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
      for (let w = 0; w < 20; w++) validateSplitMeanFlowSpec(probe);

      this.rng.reset(750999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
        probe.rTime = 0.12; probe.mTime = 0.52; probe.tTime = 0.88;
        probe.splitLambda = 0.473684; probe.sigma0 = 1.0; probe.bandwidth = 0.21;
        probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 10;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 2;
        else if (mode === 2) probe.tTime = 1.15;
        else if (mode === 3) { probe.rTime = 0.65; probe.mTime = 0.40; }
        else if (mode === 4) { probe.mTime = 0.92; probe.tTime = 0.80; }
        else if (mode === 5) probe.splitLambda = 1.05;
        else if (mode === 6) probe.sigma0 = -0.1;
        else if (mode === 7) probe.bandwidth = 0.0;
        else if (mode === 8) probe.weights = badW;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

        const chk = validateSplitMeanFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DSmf(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DSmf(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateSplitMeanFlowSpec(opts);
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
    this.rng.reset(opts.seed ?? 7505000);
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
    this.lastSMFCapture1 = 0.0;
    this.lastSMFCapture2 = 0.0;
    this.lastSplitGapGain = 0.0;
    this.lastBndGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const splitMeanFlowEngine = new SplitMeanFlowEngine();
export const smfEngine = splitMeanFlowEngine;
