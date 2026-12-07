import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Consistency Trajectory Models (CTM Any-to-Any)
 * verification, multi-NFE transport benchmarks, and adversarial quarantine.
 */
class DeterministicRNGCtm {
  constructor(seed = 2026752) {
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

export const DEFAULT_CTM_SPEC = Object.freeze({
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

const GMM_CTM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_CTM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_CTM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_CTM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Consistency Trajectory Models (CTM Any-to-Any):
 * rejects invalid dim (<1 or >16), batchSize (<4 or >1024), nfe (<1 or >4096),
 * unordered or out-of-range semigroup times (0 <= sTime <= uTime <= tTime <= 1),
 * gammaHop outside [0, 1), non-positive sigma0/bandwidth,
 * collapsed mixture variances, unnormalized weights, and NaN/Inf states.
 */
export function validateConsistencyTrajectorySpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const {
    dim,
    batchSize,
    nfe,
    sTime,
    uTime,
    tTime,
    gammaHop = 0.25,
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
  if (
    typeof sTime !== "number" || !Number.isFinite(sTime) || sTime < 0.0 || sTime > 1.0 + 1e-9 ||
    typeof uTime !== "number" || !Number.isFinite(uTime) || uTime < 0.0 || uTime > 1.0 + 1e-9 ||
    typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < 0.0 || tTime > 1.0 + 1e-9
  ) {
    return { valid: false, reason: "time_out_of_bounds" };
  }
  if (sTime > uTime + 1e-9 || uTime > tTime + 1e-9) {
    return { valid: false, reason: "semigroup_time_ordering_violation" };
  }
  if (typeof gammaHop !== "number" || !Number.isFinite(gammaHop) || gammaHop < 0.0 || gammaHop >= 1.0 - 1e-6) {
    return { valid: false, reason: "gamma_hop_out_of_half_open_unit_interval" };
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

export function differentialEntropy2DCtm(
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

export function differentialEntropy1DCtm(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2Ctm(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function linearScheduleCtm(t, sigma1, sigma0, out) {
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
 * Zero-allocation flat typed-array solver arena for Consistency Trajectory Models (CTM Any-to-Any):
 * skip-connection parameterization G(x_t,t,s) = (s/t)*x_t + (1 - s/t)*g(x_t,t,s),
 * boundary identity G(x_t,t,t) = x_t, DSM score consistency nabla log p_t(x_t),
 * semigroup composition G(G(x_t,t,u),u,s) = G(x_t,t,s), clean-space soft-consistency distillation
 * L_CTM = ||G(x_t,t,0) - G(x_u^ODE,u,0)||^2, and deterministic zeroFill() teardown.
 */
export class FlatConsistencyTrajectorySolver {
  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;

    const knotSlots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(knotSlots);
    this.knotY = new Float64Array(knotSlots);
    this.knotVx = new Float64Array(knotSlots);
    this.knotVy = new Float64Array(knotSlots);

    this.zx = new Float64Array(maxBatch);
    this.zy = new Float64Array(maxBatch);
    this.rawX0x = new Float64Array(maxBatch);
    this.rawX0y = new Float64Array(maxBatch);
    this.x0x = new Float64Array(maxBatch);
    this.x0y = new Float64Array(maxBatch);

    this.otCost = new Float64Array(maxBatch * maxBatch);
    this.otU = new Float64Array(maxBatch + 1);
    this.otV = new Float64Array(maxBatch + 1);
    this.otMinV = new Float64Array(maxBatch + 1);
    this.otP = new Int32Array(maxBatch + 1);
    this.otWay = new Int32Array(maxBatch + 1);
    this.otUsed = new Uint8Array(maxBatch + 1);
    this.otAssign = new Int32Array(maxBatch);

    this.weights = new Float64Array(maxBatch);
    this.mixLogs = new Float64Array(4);
    this.mixVx = new Float64Array(4);
    this.mixVy = new Float64Array(4);
    this.modeX = new Float64Array(4);
    this.modeY = new Float64Array(4);
    this.modeW = new Float64Array(4);
    this.modeVar = new Float64Array(4);
    this.modeHits = new Int32Array(4);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.gmmRefX = new Float64Array(maxParticles);
    this.gmmRefY = new Float64Array(maxParticles);

    this.outCTM1X = new Float64Array(maxParticles);
    this.outCTM1Y = new Float64Array(maxParticles);
    this.outCTM2X = new Float64Array(maxParticles);
    this.outCTM2Y = new Float64Array(maxParticles);
    this.outEU1X = new Float64Array(maxParticles);
    this.outEU1Y = new Float64Array(maxParticles);
    this.outEU2X = new Float64Array(maxParticles);
    this.outEU2Y = new Float64Array(maxParticles);
    this.outIC1X = new Float64Array(maxParticles);
    this.outIC1Y = new Float64Array(maxParticles);
    this.outIC2X = new Float64Array(maxParticles);
    this.outIC2Y = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);

    this.schedA = new Float64Array(4);
    this.schedB = new Float64Array(4);
    this.pairTmpA = new Float64Array(2);
    this.pairTmpB = new Float64Array(2);
    this.evalOut = new Float64Array(10);
    this.ctmTmp = new Float64Array(10);
    this.histScratch = new Int32Array(256);

    this.metaInts = new Int32Array(8);
    this.metaScalars = new Float64Array(16);
    this._initDefaultMixture();
  }

  _initDefaultMixture() {
    for (let k = 0; k < 4; k++) {
      this.modeX[k] = GMM_CTM_X[k];
      this.modeY[k] = GMM_CTM_Y[k];
      this.modeW[k] = GMM_CTM_W[k];
      this.modeVar[k] = GMM_CTM_VAR[k];
    }
  }

  zeroFill() {
    this.knotX.fill(0); this.knotY.fill(0);
    this.knotVx.fill(0); this.knotVy.fill(0);
    this.zx.fill(0); this.zy.fill(0);
    this.rawX0x.fill(0); this.rawX0y.fill(0);
    this.x0x.fill(0); this.x0y.fill(0);
    this.otCost.fill(0);
    this.otU.fill(0); this.otV.fill(0); this.otMinV.fill(0);
    this.otP.fill(0); this.otWay.fill(0); this.otUsed.fill(0); this.otAssign.fill(0);
    this.weights.fill(0);
    this.mixLogs.fill(0); this.mixVx.fill(0); this.mixVy.fill(0);
    this.modeX.fill(0); this.modeY.fill(0); this.modeW.fill(0); this.modeVar.fill(0);
    this.modeHits.fill(0);
    this.testX0.fill(0); this.testY0.fill(0);
    this.gmmRefX.fill(0); this.gmmRefY.fill(0);
    this.outCTM1X.fill(0); this.outCTM1Y.fill(0);
    this.outCTM2X.fill(0); this.outCTM2Y.fill(0);
    this.outEU1X.fill(0); this.outEU1Y.fill(0);
    this.outEU2X.fill(0); this.outEU2Y.fill(0);
    this.outIC1X.fill(0); this.outIC1Y.fill(0);
    this.outIC2X.fill(0); this.outIC2Y.fill(0);
    this.probeArr.fill(0);
    this.schedA.fill(0); this.schedB.fill(0);
    this.pairTmpA.fill(0); this.pairTmpB.fill(0);
    this.evalOut.fill(0); this.ctmTmp.fill(0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.metaScalars.fill(0);
  }

  getSlabAbsSum() {
    let acc = 0.0;
    const sumArr = (arr) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.knotX); sumArr(this.knotY); sumArr(this.knotVx); sumArr(this.knotVy);
    sumArr(this.zx); sumArr(this.zy); sumArr(this.rawX0x); sumArr(this.rawX0y); sumArr(this.x0x); sumArr(this.x0y);
    sumArr(this.otCost); sumArr(this.otU); sumArr(this.otV); sumArr(this.otMinV);
    sumArr(this.otP); sumArr(this.otWay); sumArr(this.otUsed); sumArr(this.otAssign);
    sumArr(this.weights); sumArr(this.mixLogs); sumArr(this.mixVx); sumArr(this.mixVy);
    sumArr(this.modeX); sumArr(this.modeY); sumArr(this.modeW); sumArr(this.modeVar); sumArr(this.modeHits);
    sumArr(this.testX0); sumArr(this.testY0); sumArr(this.gmmRefX); sumArr(this.gmmRefY);
    sumArr(this.outCTM1X); sumArr(this.outCTM1Y); sumArr(this.outCTM2X); sumArr(this.outCTM2Y);
    sumArr(this.outEU1X); sumArr(this.outEU1Y); sumArr(this.outEU2X); sumArr(this.outEU2Y);
    sumArr(this.outIC1X); sumArr(this.outIC1Y); sumArr(this.outIC2X); sumArr(this.outIC2Y);
    sumArr(this.probeArr); sumArr(this.schedA); sumArr(this.schedB);
    sumArr(this.pairTmpA); sumArr(this.pairTmpB);
    sumArr(this.evalOut); sumArr(this.ctmTmp); sumArr(this.histScratch);
    sumArr(this.metaInts); sumArr(this.metaScalars);
    return acc;
  }

  _solveHungarianInPlace(n) {
    const u = this.otU;
    const v = this.otV;
    const p = this.otP;
    const way = this.otWay;
    const minv = this.otMinV;
    const used = this.otUsed;
    const cost = this.otCost;
    const assign = this.otAssign;

    u.fill(0, 0, n + 1);
    v.fill(0, 0, n + 1);
    p.fill(0, 0, n + 1);
    way.fill(0, 0, n + 1);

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
   * Zero-allocation CTM Any-to-Any evaluation:
   * out[0]=G_x(x_t,t,s), out[1]=G_y(x_t,t,s),
   * out[2]=g_x(x_t,t,s), out[3]=g_y(x_t,t,s),
   * out[4]=vx, out[5]=vy,
   * out[6]=G_x(x_t,t,0), out[7]=G_y(x_t,t,0),
   * out[8]=score_x, out[9]=score_y.
   */
  evalConsistencyTrajectoryFast(px, py, s, t, n, h0, h1, ridge, out, sigma0 = 1.0) {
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

    let gX, gY, x0HatX, x0HatY, vx, vy;
    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      gX = h00s * this.knotX[baseS0 + bestI] + h10s * this.knotVx[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI] + h11s * this.knotVx[baseS1 + bestI];
      gY = h00s * this.knotY[baseS0 + bestI] + h10s * this.knotVy[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI] + h11s * this.knotVy[baseS1 + bestI];
      x0HatX = this.knotX[bestI];
      x0HatY = this.knotY[bestI];
      vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
    } else {
      const rScale = ridge * s0;
      const m00 = s0, m01 = sdx, m02 = sdy;
      const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
      const c00 = m11 * m22 - m12 * m12;
      const c01 = -(m01 * m22 - m02 * m12);
      const c02 = m01 * m12 - m02 * m11;
      const det = m00 * c00 + m01 * c01 + m02 * c02;

      if (Math.abs(det) < 1e-12) {
        const invS0 = 1.0 / s0;
        gX = bp0x * invS0; gY = bp0y * invS0;
        x0HatX = bt0x * invS0; x0HatY = bt0y * invS0;
        vx = bv0x * invS0; vy = bv0y * invS0;
      } else {
        const invDet = 1.0 / det;
        gX = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
        gY = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
        x0HatX = (bt0x * c00 + btdxx * c01 + btdyx * c02) * invDet;
        x0HatY = (bt0y * c00 + btdxy * c01 + btdyy * c02) * invDet;
        vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
        vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
      }
    }

    const dt = t - s;
    const alphaT = 1.0 - t;
    out[4] = vx;
    out[5] = vy;
    out[6] = x0HatX;
    out[7] = x0HatY;
    out[8] = t > 1e-8 ? -(alphaT * vx + px) / (t * sigma0 * sigma0) : 0.0;
    out[9] = t > 1e-8 ? -(alphaT * vy + py) / (t * sigma0 * sigma0) : 0.0;

    if (Math.abs(dt) < 1e-8) {
      out[0] = px;
      out[1] = py;
      out[2] = px - t * vx;
      out[3] = py - t * vy;
    } else {
      out[0] = gX;
      out[1] = gY;
      out[2] = px - t * ((px - gX) / dt);
      out[3] = py - t * ((py - gY) / dt);
    }
  }

  sampleCTMNFE(zx, zy, nfe, n, h0, h1, ridge, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalConsistencyTrajectoryFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    this.evalConsistencyTrajectoryFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, out);
    const ux = out[0];
    const uy = out[1];
    this.evalConsistencyTrajectoryFast(ux, uy, 0.0, 0.5, n, h0, h1, ridge, out);
    outPair[0] = out[0];
    outPair[1] = out[1];
  }

  _analyticCTMFlowInto(xtX, xtY, s, t, muX, muY, sigma1, sigma0, out) {
    linearScheduleCtm(t, sigma1, sigma0, this.schedA);
    linearScheduleCtm(s, sigma1, sigma0, this.schedB);
    const dx = xtX - this.schedA[0] * muX;
    const dy = xtY - this.schedA[0] * muY;
    const invSt = 1.0 / this.schedA[2];
    const invVarT = invSt * invSt;
    const ratioT = this.schedA[3] * invSt;
    const vx = -muX + ratioT * dx;
    const vy = -muY + ratioT * dy;

    const scoreX = t > 1e-8 ? -(this.schedA[0] * vx + xtX) / (t * sigma0 * sigma0) : -dx * invVarT;
    const scoreY = t > 1e-8 ? -(this.schedA[0] * vy + xtY) / (t * sigma0 * sigma0) : -dy * invVarT;

    const scale = this.schedB[2] * invSt;
    const Gx = this.schedB[0] * muX + scale * dx;
    const Gy = this.schedB[0] * muY + scale * dy;
    const dt = t - s;
    out[4] = vx;
    out[5] = vy;
    out[6] = scoreX;
    out[7] = scoreY;

    if (Math.abs(dt) < 1e-8 || t < 1e-8) {
      out[0] = Math.abs(dt) < 1e-8 ? xtX : Gx;
      out[1] = Math.abs(dt) < 1e-8 ? xtY : Gy;
      out[2] = xtX - t * vx;
      out[3] = xtY - t * vy;
    } else {
      out[0] = Gx;
      out[1] = Gy;
      out[2] = xtX - t * ((xtX - Gx) / dt);
      out[3] = xtY - t * ((xtY - Gy) / dt);
    }
  }

  solveGaussianCTMExact(rng, muX = -1.5, muY = 1.25, sigma1 = 0.44, sigma0 = 1.0, probeCount = 800) {
    this._initDefaultMixture();
    const nProbe = Math.min(probeCount, 800);
    const exactVar = sigma1 * sigma1;
    let maxIdentityErr = 0.0;
    let maxScoreResid = 0.0;
    let maxSemigroupErr = 0.0;
    let maxSoftConsErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vs3NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanDisp = 0.0;
    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.ctmTmp;

    for (let i = 0; i < nProbe; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tB = 0.67;
      linearScheduleCtm(tB, sigma1, sigma0, this.schedA);
      const xbX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xbY = this.schedA[0] * muY + this.schedA[2] * epsY;
      const exactScoreX = -(xbX - this.schedA[0] * muX) / (this.schedA[2] * this.schedA[2]);
      const exactScoreY = -(xbY - this.schedA[0] * muY) / (this.schedA[2] * this.schedA[2]);
      this._analyticCTMFlowInto(xbX, xbY, tB, tB, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[0] - xbX, tmp[1] - xbY);
      const scResid = Math.hypot(tmp[6] - exactScoreX, tmp[7] - exactScoreY);
      if (idErr > maxIdentityErr) maxIdentityErr = idErr;
      if (scResid > maxScoreResid) maxScoreResid = scResid;

      const tQ = 0.91, uQ = 0.58, sQ = 0.22;
      linearScheduleCtm(tQ, sigma1, sigma0, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[2] * epsY;

      this._analyticCTMFlowInto(xtX, xtY, sQ, tQ, muX, muY, sigma1, sigma0, tmp);
      const dirTSx = tmp[0], dirTSy = tmp[1];

      this._analyticCTMFlowInto(xtX, xtY, 0.0, tQ, muX, muY, sigma1, sigma0, tmp);
      const dirT0x = tmp[0], dirT0y = tmp[1];

      this._analyticCTMFlowInto(xtX, xtY, uQ, tQ, muX, muY, sigma1, sigma0, tmp);
      const hopTUx = tmp[0], hopTUy = tmp[1];

      this._analyticCTMFlowInto(hopTUx, hopTUy, sQ, uQ, muX, muY, sigma1, sigma0, tmp);
      const sgErr = Math.hypot(tmp[0] - dirTSx, tmp[1] - dirTSy);
      if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

      this._analyticCTMFlowInto(hopTUx, hopTUy, 0.0, uQ, muX, muY, sigma1, sigma0, tmp);
      const scErr = Math.hypot(tmp[0] - dirT0x, tmp[1] - dirT0y);
      if (scErr > maxSoftConsErr) maxSoftConsErr = scErr;

      this._analyticCTMFlowInto(zX, zY, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
      const x1X = tmp[0], x1Y = tmp[1];
      meanDisp += Math.hypot(x1X - zX, x1Y - zY);

      this._analyticCTMFlowInto(zX, zY, 0.5, 1.0, muX, muY, sigma1, sigma0, tmp);
      const ux2 = tmp[0], uy2 = tmp[1];
      this._analyticCTMFlowInto(ux2, uy2, 0.0, 0.5, muX, muY, sigma1, sigma0, tmp);
      const err12 = Math.hypot(x1X - tmp[0], x1Y - tmp[1]);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      this._analyticCTMFlowInto(zX, zY, 0.67, 1.0, muX, muY, sigma1, sigma0, tmp);
      const u3aX = tmp[0], u3aY = tmp[1];
      this._analyticCTMFlowInto(u3aX, u3aY, 0.33, 0.67, muX, muY, sigma1, sigma0, tmp);
      const u3bX = tmp[0], u3bY = tmp[1];
      this._analyticCTMFlowInto(u3bX, u3bY, 0.0, 0.33, muX, muY, sigma1, sigma0, tmp);
      const err13 = Math.hypot(x1X - tmp[0], x1Y - tmp[1]);
      if (err13 > max1vs3NfeErr) max1vs3NfeErr = err13;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticCTMFlowInto(rx, ry, tk, tk, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[4], k1y = tmp[5];
        this._analyticCTMFlowInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[4], k2y = tmp[5];
        this._analyticCTMFlowInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[4], k3y = tmp[5];
        const tEnd = Math.max(0.0, tk + dt);
        this._analyticCTMFlowInto(rx + dt * k3x, ry + dt * k3y, tEnd, tEnd, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[4]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[5]);
      }
      const errRk = Math.hypot(x1X - rx, x1Y - ry);
      if (errRk > max1vsRK4Err) max1vsRK4Err = errRk;

      this._analyticCTMFlowInto(x1X, x1Y, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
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
      maxScoreResid: Number(maxScoreResid.toExponential(2)),
      maxSemigroupErr: Number(maxSemigroupErr.toExponential(2)),
      maxSoftConsErr: Number(maxSoftConsErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vs3NfeErr: Number(max1vs3NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFEGMMAB(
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
    let lCtmSoft = 0.0, lCtmSoftEuler = 0.0, lSemiCtm = 0.0, lSemiICFM = 0.0;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.sampleCTMNFE(zx, zy, 1, N, h0, h1, ridge, pA);
      this.outCTM1X[i] = pA[0]; this.outCTM1Y[i] = pA[1];
      this.sampleCTMNFE(zx, zy, 2, N, h0, h1, ridge, pA);
      this.outCTM2X[i] = pA[0]; this.outCTM2Y[i] = pA[1];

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
        const tQ = 0.90, uQ = 0.58, sQ = 0.22;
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

        let uxOde = px, uyOde = py;
        const dU = (uQ - tQ) / stepsQ;
        for (let st = 0; st < stepsQ; st++) {
          const tk = tQ + st * dU;
          this.evalAnalyticalGMMVelocity(uxOde, uyOde, tk, sigma0, pA);
          const k1x = pA[0], k1y = pA[1];
          this.evalAnalyticalGMMVelocity(uxOde + 0.5 * dU * k1x, uyOde + 0.5 * dU * k1y, tk + 0.5 * dU, sigma0, pB);
          const k2x = pB[0], k2y = pB[1];
          this.evalAnalyticalGMMVelocity(uxOde + 0.5 * dU * k2x, uyOde + 0.5 * dU * k2y, tk + 0.5 * dU, sigma0, pB);
          const k3x = pB[0], k3y = pB[1];
          this.evalAnalyticalGMMVelocity(uxOde + dU * k3x, uyOde + dU * k3y, tk + dU, sigma0, pB);
          uxOde += (dU / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
          uyOde += (dU / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
        }

        this.evalConsistencyTrajectoryFast(px, py, 0.0, tQ, N, h0, h1, ridge, out);
        const t0x = out[0], t0y = out[1];
        this.evalConsistencyTrajectoryFast(uxOde, uyOde, 0.0, uQ, N, h0, h1, ridge, out);
        lCtmSoft += (t0x - out[0]) ** 2 + (t0y - out[1]) ** 2;

        this.evalConsistencyTrajectoryFast(px, py, sQ, tQ, N, h0, h1, ridge, out);
        const dirSx = out[0], dirSy = out[1];
        this.evalConsistencyTrajectoryFast(px, py, uQ, tQ, N, h0, h1, ridge, out);
        const midUx = out[0], midUy = out[1];
        this.evalConsistencyTrajectoryFast(midUx, midUy, sQ, uQ, N, h0, h1, ridge, out);
        lSemiCtm += (dirSx - out[0]) ** 2 + (dirSy - out[1]) ** 2;

        this.evalAnalyticalGMMVelocity(px, py, tQ, sigma0, pA);
        const euT0x = px - tQ * pA[0], euT0y = py - tQ * pA[1];
        this.evalAnalyticalGMMVelocity(uxOde, uyOde, uQ, sigma0, pB);
        const euU0x = uxOde - uQ * pB[0], euU0y = uyOde - uQ * pB[1];
        lCtmSoftEuler += (euT0x - euU0x) ** 2 + (euT0y - euU0y) ** 2;

        this.evalEmpiricalICFM(px, py, tQ, N, 0.24, 0.08, 0.025, pA);
        const icDirSx = px - (tQ - sQ) * pA[0], icDirSy = py - (tQ - sQ) * pA[1];
        const icMidUx = px - (tQ - uQ) * pA[0], icMidUy = py - (tQ - uQ) * pA[1];
        this.evalEmpiricalICFM(icMidUx, icMidUy, uQ, N, 0.24, 0.08, 0.025, pB);
        const icHopSx = icMidUx - (uQ - sQ) * pB[0], icHopSy = icMidUy - (uQ - sQ) * pB[1];
        lSemiICFM += (icDirSx - icHopSx) ** 2 + (icDirSy - icHopSy) ** 2;
      }
    }

    lCtmSoft /= P;
    lCtmSoftEuler /= P;
    lSemiCtm /= P;
    lSemiICFM /= P;
    const softGapGain = lCtmSoftEuler / Math.max(1e-12, lCtmSoft);
    const semiGain = lSemiICFM / Math.max(1e-12, lSemiCtm);

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Ctm(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rC1 = evalSet(this.outCTM1X, this.outCTM1Y);
    const rC2 = evalSet(this.outCTM2X, this.outCTM2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DCtm(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt1 = differentialEntropy2DCtm(this.outCTM1X, this.outCTM1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt2 = differentialEntropy2DCtm(this.outCTM2X, this.outCTM2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      ctmCapture1: Number(rC1.capturePct.toFixed(1)),
      ctmCapture2: Number(rC2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      ctmMMD2_1: Number(rC1.mmd2.toFixed(5)),
      ctmMMD2_2: Number(rC2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rC1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rI1.mmd2 / Math.max(1e-9, rC1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rC2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rI2.mmd2 / Math.max(1e-9, rC2.mmd2)).toFixed(2)),
      lCtmSoft: Number(lCtmSoft.toFixed(6)),
      lCtmSoftEuler: Number(lCtmSoftEuler.toFixed(6)),
      softGapGain: Number(softGapGain.toFixed(2)),
      lSemiCtm: Number(lSemiCtm.toFixed(6)),
      lSemiICFM: Number(lSemiICFM.toFixed(6)),
      semiGain: Number(semiGain.toFixed(2)),
      empWeightsCTM1: rC1.empW,
      weightL1CTM1: Number(rC1.weightL1.toFixed(4)),
      weightL1CTM2: Number(rC2.weightL1.toFixed(4)),
      deltaEntropyCTM1Bits: Number((hEnt1 - hPrior).toFixed(4)),
      deltaEntropyCTM2Bits: Number((hEnt2 - hPrior).toFixed(4)),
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
      this.evalConsistencyTrajectoryFast(0.15, -0.25, 0.22, 0.90, N, 0.21, 0.044, 0.008, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const tQ = 0.45 + ((iter & 7) * 0.07);
      const sQ = 0.05 + ((iter & 3) * 0.08);
      this.evalConsistencyTrajectoryFast(px, py, sQ, tQ, N, 0.21, 0.044, 0.008, out);
      if (Number.isFinite(out[0]) && Number.isFinite(out[2])) {
        checksum = (checksum + Math.round(Math.abs(out[0] + out[2]) * 100)) | 0;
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
 * Runtime cognitive module integrating Consistency Trajectory Models (CTM Any-to-Any)
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class ConsistencyTrajectoryEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGCtm(2026752);
    this.solver = new FlatConsistencyTrajectorySolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastCTMCapture1 = 0.0;
    this.lastCTMCapture2 = 0.0;
    this.lastSoftGapGain = 0.0;
    this.lastSemiGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianCTMExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026752);
    const r = this.solver.solveGaussianCTMExact(
      this.rng,
      opts.muX ?? -1.5,
      opts.muY ?? 1.25,
      opts.sigma1 ?? 0.44,
      opts.sigma0 ?? DEFAULT_CTM_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_CTM_SPEC.probeCount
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
    this.rng.reset(opts.seed ?? 2026752);
    const r = this.solver.solveMultiNFEGMMAB(
      this.rng,
      opts.batchSize ?? DEFAULT_CTM_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_CTM_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_CTM_SPEC.h0,
      opts.h1 ?? DEFAULT_CTM_SPEC.h1,
      opts.ridge ?? DEFAULT_CTM_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_CTM_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastCTMCapture1 = r.ctmCapture1;
    this.lastCTMCapture2 = r.ctmCapture2;
    this.lastSoftGapGain = r.softGapGain;
    this.lastSemiGain = r.semiGain;
    this.lastWeightL1 = r.weightL1CTM1;
    this.lastDeltaEntropyBits = r.deltaEntropyCTM2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropyCTM2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[3] = r.ctmCapture1;
    this.solver.metaScalars[4] = r.ctmCapture2;
    this.solver.metaScalars[5] = r.softGapGain;
    this.solver.metaScalars[6] = r.semiGain;
    this.solver.metaScalars[7] = r.deltaEntropyCTM1Bits;
    this.solver.metaScalars[8] = r.deltaEntropyCTM2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Consistency Trajectory Model] 1-NFE=${r.ctmCapture1}% / 2-NFE=${r.ctmCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, L_CTM=${r.lCtmSoft} vs ${r.lCtmSoftEuler}, L_semi=${r.lSemiCtm} vs ${r.lSemiICFM}, dH2=${r.deltaEntropyCTM2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateSoftConsistency(opts = {}) {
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
        sTime: 0.22,
        uTime: 0.58,
        tTime: 0.90,
        gammaHop: 0.25,
        sigma0: 1.0,
        bandwidth: 0.21,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 20; w++) validateConsistencyTrajectorySpec(probe);

      this.rng.reset(752999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
        probe.sTime = 0.22; probe.uTime = 0.58; probe.tTime = 0.90;
        probe.gammaHop = 0.25; probe.sigma0 = 1.0; probe.bandwidth = 0.21;
        probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 10;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 2;
        else if (mode === 2) probe.tTime = 1.15;
        else if (mode === 3) { probe.sTime = 0.72; probe.uTime = 0.40; }
        else if (mode === 4) { probe.uTime = 0.95; probe.tTime = 0.70; }
        else if (mode === 5) probe.gammaHop = 1.02;
        else if (mode === 6) probe.sigma0 = -0.1;
        else if (mode === 7) probe.bandwidth = 0.0;
        else if (mode === 8) probe.weights = badW;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

        const chk = validateConsistencyTrajectorySpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DCtm(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DCtm(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateConsistencyTrajectorySpec(opts);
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
    this.rng.reset(opts.seed ?? 7525000);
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
    this.lastCTMCapture1 = 0.0;
    this.lastCTMCapture2 = 0.0;
    this.lastSoftGapGain = 0.0;
    this.lastSemiGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const consistencyTrajectoryEngine = new ConsistencyTrajectoryEngine();
export const ctmEngine = consistencyTrajectoryEngine;
