import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Lagrangian 2nd-Order Flow Maps (LFM)
 * verification, trajectory curvature benchmarks, and adversarial quarantine.
 */
class DeterministicRNGLfm {
  constructor(seed = 2026754) {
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

export const DEFAULT_LFM_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.21,
  h1: 0.044,
  ridge: 0.008,
  sigma0: 1.0,
  curvatureScale: 1.0,
  probeCount: 800,
});

const GMM_LFM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_LFM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_LFM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_LFM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Lagrangian 2nd-Order Flow Maps (LFM):
 * rejects invalid dim (<1 or >16), batchSize (<4 or >1024), nfe (<1 or >4096),
 * tTime or sTime outside [0,1], inverted endpoint sTime > tTime, invalid curvatureScale,
 * non-positive sigma0/bandwidth, collapsed mixture variances, unnormalized weights,
 * and NaN/Inf state or Jacobian entries.
 */
export function validateLagrangianFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const {
    dim,
    batchSize,
    nfe,
    tTime,
    sTime,
    curvatureScale,
    sigma0,
    bandwidth,
    weights,
    variances,
    probeState,
    jacobianDiag,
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
  if (typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < 0.0 || tTime > 1.0) {
    return { valid: false, reason: "invalid_t_time" };
  }
  if (typeof sTime !== "number" || !Number.isFinite(sTime) || sTime < 0.0 || sTime > 1.0) {
    return { valid: false, reason: "invalid_s_time" };
  }
  if (sTime > tTime + 1e-9) {
    return { valid: false, reason: "inverted_endpoint_interval" };
  }
  if (
    typeof curvatureScale !== "number" ||
    !Number.isFinite(curvatureScale) ||
    curvatureScale < 0.0 ||
    curvatureScale > 4.0
  ) {
    return { valid: false, reason: "invalid_curvature_scale" };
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
  if (jacobianDiag) {
    for (let i = 0; i < jacobianDiag.length; i++) {
      if (!Number.isFinite(jacobianDiag[i]) || Math.abs(jacobianDiag[i]) > 1e6) {
        return { valid: false, reason: "singular_jacobian_entry" };
      }
    }
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropy2DLfm(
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

export function differentialEntropy1DLfm(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2Lfm(ax, ay, na, bx, by, nb, sigma = 0.5) {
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
 * Computes linear-mean, quadratic-variance schedule derivatives:
 * out[0]=alpha(t)=1-t, out[1]=t, out[2]=sigma(t), out[3]=sigma'(t), out[4]=sigma''(t)
 */
function linearSchedule2ndOrderLfm(t, sigma1, sigma0, out) {
  const alpha = 1.0 - t;
  const s12 = sigma1 * sigma1;
  const s02 = sigma0 * sigma0;
  const varT = Math.max(1e-18, alpha * alpha * s12 + t * t * s02);
  const sigT = Math.sqrt(varT);
  const dSigT = (-alpha * s12 + t * s02) / sigT;
  const ddSigT = (s12 * s02) / (varT * sigT);
  out[0] = alpha;
  out[1] = t;
  out[2] = sigT;
  out[3] = dSigT;
  out[4] = ddSigT;
}

/**
 * Zero-allocation flat typed-array solver arena for Lagrangian 2nd-Order Flow Maps (LFM):
 * computes instantaneous velocity v(x,t), Eulerian partial partial_t v, spatial Jacobian J_x v,
 * and total convective acceleration a_Lag = partial_t v + (J_x v) v across continuous endpoints (t, s),
 * supporting 1-NFE & 2-NFE curved trajectory jumps, semigroup parity, and zeroFill() teardown.
 */
export class FlatLagrangianFlowSolver {
  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;

    const knotSlots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(knotSlots);
    this.knotY = new Float64Array(knotSlots);
    this.knotVx = new Float64Array(knotSlots);
    this.knotVy = new Float64Array(knotSlots);
    this.knotAx = new Float64Array(knotSlots);
    this.knotAy = new Float64Array(knotSlots);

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
    this.mixDtVx = new Float64Array(4);
    this.mixDtVy = new Float64Array(4);
    this.mixDx = new Float64Array(4);
    this.mixDy = new Float64Array(4);
    this.mixVk = new Float64Array(4);
    this.mixCRatio = new Float64Array(4);

    this.modeX = new Float64Array(4);
    this.modeY = new Float64Array(4);
    this.modeW = new Float64Array(4);
    this.modeVar = new Float64Array(4);
    this.modeHits = new Int32Array(4);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.gmmRefX = new Float64Array(maxParticles);
    this.gmmRefY = new Float64Array(maxParticles);

    this.outLFM1X = new Float64Array(maxParticles);
    this.outLFM1Y = new Float64Array(maxParticles);
    this.outLFM2X = new Float64Array(maxParticles);
    this.outLFM2Y = new Float64Array(maxParticles);
    this.outEU1X = new Float64Array(maxParticles);
    this.outEU1Y = new Float64Array(maxParticles);
    this.outEU2X = new Float64Array(maxParticles);
    this.outEU2Y = new Float64Array(maxParticles);
    this.outIC1X = new Float64Array(maxParticles);
    this.outIC1Y = new Float64Array(maxParticles);
    this.outIC2X = new Float64Array(maxParticles);
    this.outIC2Y = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);

    this.schedA = new Float64Array(6);
    this.schedB = new Float64Array(6);
    this.pairTmpA = new Float64Array(4);
    this.pairTmpB = new Float64Array(4);
    this.lagTmp = new Float64Array(12);
    this.evalOut = new Float64Array(10);
    this.lfmTmp = new Float64Array(12);
    this.histScratch = new Int32Array(256);

    this.metaInts = new Int32Array(8);
    this.metaScalars = new Float64Array(16);
    this._initDefaults();
  }

  _initDefaults() {
    for (let k = 0; k < 4; k++) {
      this.modeX[k] = GMM_LFM_X[k];
      this.modeY[k] = GMM_LFM_Y[k];
      this.modeW[k] = GMM_LFM_W[k];
      this.modeVar[k] = GMM_LFM_VAR[k];
    }
  }

  zeroFill() {
    this.knotX.fill(0); this.knotY.fill(0);
    this.knotVx.fill(0); this.knotVy.fill(0);
    this.knotAx.fill(0); this.knotAy.fill(0);
    this.zx.fill(0); this.zy.fill(0);
    this.rawX0x.fill(0); this.rawX0y.fill(0);
    this.x0x.fill(0); this.x0y.fill(0);
    this.otCost.fill(0);
    this.otU.fill(0); this.otV.fill(0); this.otMinV.fill(0);
    this.otP.fill(0); this.otWay.fill(0); this.otUsed.fill(0); this.otAssign.fill(0);
    this.weights.fill(0);
    this.mixLogs.fill(0); this.mixVx.fill(0); this.mixVy.fill(0);
    this.mixDtVx.fill(0); this.mixDtVy.fill(0);
    this.mixDx.fill(0); this.mixDy.fill(0); this.mixVk.fill(0); this.mixCRatio.fill(0);
    this.modeX.fill(0); this.modeY.fill(0); this.modeW.fill(0); this.modeVar.fill(0);
    this.modeHits.fill(0);
    this.testX0.fill(0); this.testY0.fill(0);
    this.gmmRefX.fill(0); this.gmmRefY.fill(0);
    this.outLFM1X.fill(0); this.outLFM1Y.fill(0);
    this.outLFM2X.fill(0); this.outLFM2Y.fill(0);
    this.outEU1X.fill(0); this.outEU1Y.fill(0);
    this.outEU2X.fill(0); this.outEU2Y.fill(0);
    this.outIC1X.fill(0); this.outIC1Y.fill(0);
    this.outIC2X.fill(0); this.outIC2Y.fill(0);
    this.probeArr.fill(0);
    this.schedA.fill(0); this.schedB.fill(0);
    this.pairTmpA.fill(0); this.pairTmpB.fill(0);
    this.lagTmp.fill(0); this.evalOut.fill(0); this.lfmTmp.fill(0);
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
    sumArr(this.knotAx); sumArr(this.knotAy);
    sumArr(this.zx); sumArr(this.zy); sumArr(this.rawX0x); sumArr(this.rawX0y); sumArr(this.x0x); sumArr(this.x0y);
    sumArr(this.otCost); sumArr(this.otU); sumArr(this.otV); sumArr(this.otMinV);
    sumArr(this.otP); sumArr(this.otWay); sumArr(this.otUsed); sumArr(this.otAssign);
    sumArr(this.weights); sumArr(this.mixLogs); sumArr(this.mixVx); sumArr(this.mixVy);
    sumArr(this.mixDtVx); sumArr(this.mixDtVy); sumArr(this.mixDx); sumArr(this.mixDy); sumArr(this.mixVk); sumArr(this.mixCRatio);
    sumArr(this.modeX); sumArr(this.modeY); sumArr(this.modeW); sumArr(this.modeVar); sumArr(this.modeHits);
    sumArr(this.testX0); sumArr(this.testY0); sumArr(this.gmmRefX); sumArr(this.gmmRefY);
    sumArr(this.outLFM1X); sumArr(this.outLFM1Y); sumArr(this.outLFM2X); sumArr(this.outLFM2Y);
    sumArr(this.outEU1X); sumArr(this.outEU1Y); sumArr(this.outEU2X); sumArr(this.outEU2Y);
    sumArr(this.outIC1X); sumArr(this.outIC1Y); sumArr(this.outIC2X); sumArr(this.outIC2Y);
    sumArr(this.probeArr); sumArr(this.schedA); sumArr(this.schedB);
    sumArr(this.pairTmpA); sumArr(this.pairTmpB); sumArr(this.lagTmp);
    sumArr(this.evalOut); sumArr(this.lfmTmp); sumArr(this.histScratch);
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

  /**
   * Evaluates analytical GMM velocity v(x,t): outPair[0]=vx, outPair[1]=vy
   */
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

  /**
   * Analytical Eulerian–Lagrangian kinematics for the 4-mode asymmetric GMM:
   * out[0]=vx, out[1]=vy,
   * out[2]=ax_Lag, out[3]=ay_Lag,  (exact total derivative partial_t v + (J_x v) v)
   * out[4]=jxx, out[5]=jxy, out[6]=jyx, out[7]=jyy (spatial Jacobian nabla_x v)
   */
  evalAnalyticalGMMLagrangian(x, y, t, sigma0, out) {
    const alpha = 1.0 - t;
    const alpha2 = alpha * alpha;
    const t2 = t * t;
    const s02 = sigma0 * sigma0;

    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const muK_X = this.modeX[k];
      const muK_Y = this.modeY[k];
      const sigK2 = this.modeVar[k];
      const mX = alpha * muK_X;
      const mY = alpha * muK_Y;
      const vK = Math.max(1e-6, alpha2 * sigK2 + t2 * s02);
      const dVk = 2.0 * (-alpha * sigK2 + t * s02);
      const cRatio = (0.5 * dVk) / vK;
      const dCRatio = (sigK2 + s02) / vK - (0.5 * dVk * dVk) / (vK * vK);

      const dx = x - mX;
      const dy = y - mY;
      const invVk = 1.0 / vK;
      const lw = Math.log(this.modeW[k]) - Math.log(vK) - 0.5 * (dx * dx + dy * dy) * invVk;
      this.mixLogs[k] = lw;
      if (lw > maxLog) maxLog = lw;

      this.mixDx[k] = dx;
      this.mixDy[k] = dy;
      this.mixVk[k] = vK;
      this.mixCRatio[k] = cRatio;
      this.mixVx[k] = -muK_X + cRatio * dx;
      this.mixVy[k] = -muK_Y + cRatio * dy;
      this.mixDtVx[k] = dCRatio * dx + cRatio * muK_X;
      this.mixDtVy[k] = dCRatio * dy + cRatio * muK_Y;
    }

    let wSum = 0.0;
    for (let k = 0; k < 4; k++) {
      const p = Math.exp(this.mixLogs[k] - maxLog);
      this.mixLogs[k] = p;
      wSum += p;
    }
    const invW = 1.0 / Math.max(1e-18, wSum);

    let vx = 0.0, vy = 0.0;
    let avgDlDt = 0.0, avgDlDx = 0.0, avgDlDy = 0.0;
    for (let k = 0; k < 4; k++) {
      const pk = this.mixLogs[k] * invW;
      const muK_X = this.modeX[k];
      const muK_Y = this.modeY[k];
      const sigK2 = this.modeVar[k];
      const vK = this.mixVk[k];
      const dVk = 2.0 * (-alpha * sigK2 + t * s02);
      const invVk = 1.0 / vK;
      const dx = this.mixDx[k];
      const dy = this.mixDy[k];
      const d2 = dx * dx + dy * dy;

      const dlDx = -dx * invVk;
      const dlDy = -dy * invVk;
      const dlDt = -dVk * invVk - (dx * muK_X + dy * muK_Y) * invVk + 0.5 * d2 * dVk * (invVk * invVk);

      this.mixDx[k] = dlDx;
      this.mixDy[k] = dlDy;
      this.mixVk[k] = dlDt;

      vx += pk * this.mixVx[k];
      vy += pk * this.mixVy[k];
      avgDlDx += pk * dlDx;
      avgDlDy += pk * dlDy;
      avgDlDt += pk * dlDt;
    }

    let dtVx = 0.0, dtVy = 0.0;
    let jxx = 0.0, jxy = 0.0, jyx = 0.0, jyy = 0.0;
    for (let k = 0; k < 4; k++) {
      const pk = this.mixLogs[k] * invW;
      const cRatio = this.mixCRatio[k];
      const dVxK = this.mixVx[k] - vx;
      const dVyK = this.mixVy[k] - vy;
      const dDlDt = this.mixVk[k] - avgDlDt;
      const dDlDx = this.mixDx[k] - avgDlDx;
      const dDlDy = this.mixDy[k] - avgDlDy;

      dtVx += pk * (this.mixDtVx[k] + dVxK * dDlDt);
      dtVy += pk * (this.mixDtVy[k] + dVyK * dDlDt);

      jxx += pk * (cRatio + dVxK * dDlDx);
      jxy += pk * (dVxK * dDlDy);
      jyx += pk * (dVyK * dDlDx);
      jyy += pk * (cRatio + dVyK * dDlDy);
    }

    out[0] = vx;
    out[1] = vy;
    out[2] = dtVx + jxx * vx + jxy * vy;
    out[3] = dtVy + jyx * vx + jyy * vy;
    out[4] = jxx;
    out[5] = jxy;
    out[6] = jyx;
    out[7] = jyy;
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

  buildLagrangianTrajectoryKnots(n, sigma0 = 1.0) {
    const K = this.knotDivs;
    const subSteps = 4;
    const totalSteps = K * subSteps;
    const dt = -1.0 / totalSteps;
    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const lag = this.lagTmp;
    const topOff = K * n;

    for (let i = 0; i < n; i++) {
      let x = this.zx[i];
      let y = this.zy[i];
      this.evalAnalyticalGMMLagrangian(x, y, 1.0, sigma0, lag);
      this.knotX[topOff + i] = x;
      this.knotY[topOff + i] = y;
      this.knotVx[topOff + i] = lag[0];
      this.knotVy[topOff + i] = lag[1];
      this.knotAx[topOff + i] = lag[2];
      this.knotAy[topOff + i] = lag[3];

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
          this.evalAnalyticalGMMLagrangian(x, y, tKnot, sigma0, lag);
          this.knotX[off] = x;
          this.knotY[off] = y;
          this.knotVx[off] = lag[0];
          this.knotVy[off] = lag[1];
          this.knotAx[off] = lag[2];
          this.knotAy[off] = lag[3];
        }
      }
    }
  }

  /**
   * Zero-allocation 2nd-order Lagrangian Flow Map evaluation from t -> s:
   * out[0]=X_x(x_t,t,s), out[1]=X_y(x_t,t,s),
   * out[2]=u_x(x_t,t,s), out[3]=u_y(x_t,t,s),
   * out[4]=v_x(x_t,t),   out[5]=v_y(x_t,t),
   * out[6]=a_Lag_x(x_t,t), out[7]=a_Lag_y(x_t,t).
   */
  evalLagrangianFlowFast(px, py, s, t, n, h0, h1, ridge, out) {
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
    const linT0 = 1.0 - tauT;
    const linT1 = tauT;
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
    let bf0x = 0, bfdxx = 0, bfdyx = 0;
    let bf0y = 0, bfdxy = 0, bfdyy = 0;
    let bv0x = 0, bvdxx = 0, bvdyx = 0;
    let bv0y = 0, bvdxy = 0, bvdyy = 0;
    let ba0x = 0, badxx = 0, badyx = 0;
    let ba0y = 0, badxy = 0, badyy = 0;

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
      const vx = dh00t * t0x + dh10t * tv0x + dh01t * t1x + dh11t * tv1x;
      const vy = dh00t * t0y + dh10t * tv0y + dh01t * t1y + dh11t * tv1y;
      const ax = linT0 * this.knotAx[baseT0 + i] + linT1 * this.knotAx[baseT1 + i];
      const ay = linT0 * this.knotAy[baseT0 + i] + linT1 * this.knotAy[baseT1 + i];

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      bf0x += w * xsX; bfdxx += w * dx * xsX; bfdyx += w * dy * xsX;
      bf0y += w * xsY; bfdxy += w * dx * xsY; bfdyy += w * dy * xsY;

      bv0x += w * vx; bvdxx += w * dx * vx; bvdyx += w * dy * vx;
      bv0y += w * vy; bvdxy += w * dx * vy; bvdyy += w * dy * vy;

      ba0x += w * ax; badxx += w * dx * ax; badyx += w * dy * ax;
      ba0y += w * ay; badxy += w * dx * ay; badyy += w * dy * ay;
    }

    let fx, fy, vx, vy, ax, ay;
    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      fx = h00s * this.knotX[baseS0 + bestI] + h10s * this.knotVx[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI] + h11s * this.knotVx[baseS1 + bestI];
      fy = h00s * this.knotY[baseS0 + bestI] + h10s * this.knotVy[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI] + h11s * this.knotVy[baseS1 + bestI];
      vx = dh00t * this.knotX[baseT0 + bestI] + dh10t * this.knotVx[baseT0 + bestI] + dh01t * this.knotX[baseT1 + bestI] + dh11t * this.knotVx[baseT1 + bestI];
      vy = dh00t * this.knotY[baseT0 + bestI] + dh10t * this.knotVy[baseT0 + bestI] + dh01t * this.knotY[baseT1 + bestI] + dh11t * this.knotVy[baseT1 + bestI];
      ax = linT0 * this.knotAx[baseT0 + bestI] + linT1 * this.knotAx[baseT1 + bestI];
      ay = linT0 * this.knotAy[baseT0 + bestI] + linT1 * this.knotAy[baseT1 + bestI];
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
        fx = bf0x * invS0; fy = bf0y * invS0;
        vx = bv0x * invS0; vy = bv0y * invS0;
        ax = ba0x * invS0; ay = ba0y * invS0;
      } else {
        const invDet = 1.0 / det;
        fx = (bf0x * c00 + bfdxx * c01 + bfdyx * c02) * invDet;
        fy = (bf0y * c00 + bfdxy * c01 + bfdyy * c02) * invDet;
        vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
        vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
        ax = (ba0x * c00 + badxx * c01 + badyx * c02) * invDet;
        ay = (ba0y * c00 + badxy * c01 + badyy * c02) * invDet;
      }
    }

    const dt = s - t;
    out[4] = vx;
    out[5] = vy;
    out[6] = ax;
    out[7] = ay;
    if (Math.abs(dt) < 1e-8) {
      out[0] = px;
      out[1] = py;
      out[2] = vx;
      out[3] = vy;
    } else {
      const ds = t - s;
      // 2nd-order Lagrangian Taylor curvature blend at very small steps for Taylor consistency
      if (ds < 0.08) {
        const wT = 1.0 - ds / 0.08;
        const taylorX = px + dt * vx + 0.5 * dt * dt * ax;
        const taylorY = py + dt * vy + 0.5 * dt * dt * ay;
        fx = wT * taylorX + (1.0 - wT) * fx;
        fy = wT * taylorY + (1.0 - wT) * fy;
      }
      out[0] = fx;
      out[1] = fy;
      out[2] = (fx - px) / dt;
      out[3] = (fy - py) / dt;
    }
  }

  sampleLFMNFE(zx, zy, nfe, n, h0, h1, ridge, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalLagrangianFlowFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    this.evalLagrangianFlowFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, out);
    const ux = out[0];
    const uy = out[1];
    this.evalLagrangianFlowFast(ux, uy, 0.0, 0.5, n, h0, h1, ridge, out);
    outPair[0] = out[0];
    outPair[1] = out[1];
  }

  /**
   * Closed-form 2nd-order Gaussian Lagrangian flow map:
   * out[0]=X_x(x_t,t->s), out[1]=X_y(x_t,t->s),
   * out[2]=u_x(x_t,t->s), out[3]=u_y(x_t,t->s),
   * out[4]=vx, out[5]=vy,
   * out[6]=ax_Lag, out[7]=ay_Lag,
   * out[8]=ax_EulerianSum, out[9]=ay_EulerianSum
   */
  _analyticGaussianLFMInto(xtX, xtY, t, s, muX, muY, sigma1, sigma0, out) {
    linearSchedule2ndOrderLfm(t, sigma1, sigma0, this.schedA);
    linearSchedule2ndOrderLfm(s, sigma1, sigma0, this.schedB);
    const dx = xtX - this.schedA[0] * muX;
    const dy = xtY - this.schedA[0] * muY;
    const invSt = 1.0 / this.schedA[2];
    const rT = this.schedA[3] * invSt;
    const vx = -muX + rT * dx;
    const vy = -muY + rT * dy;

    const aRatio = this.schedA[4] * invSt;
    const axLag = aRatio * dx;
    const ayLag = aRatio * dy;

    // Independent Eulerian decomposition: partial_t v + (J_x v) v
    const drT = (this.schedA[4] * this.schedA[2] - this.schedA[3] * this.schedA[3]) * (invSt * invSt);
    const dtVx = drT * dx + rT * muX;
    const dtVy = drT * dy + rT * muY;
    const axEul = dtVx + rT * vx;
    const ayEul = dtVy + rT * vy;

    out[4] = vx;
    out[5] = vy;
    out[6] = axLag;
    out[7] = ayLag;
    out[8] = axEul;
    out[9] = ayEul;

    const ds = s - t;
    if (Math.abs(ds) < 1e-9) {
      out[0] = xtX;
      out[1] = xtY;
      out[2] = vx;
      out[3] = vy;
      return;
    }
    const scale = this.schedB[2] * invSt;
    const fx = this.schedB[0] * muX + scale * dx;
    const fy = this.schedB[0] * muY + scale * dy;
    out[0] = fx;
    out[1] = fy;
    out[2] = (fx - xtX) / ds;
    out[3] = (fy - xtY) / ds;
  }

  solveGaussianLFMExact(rng, muX = -1.5, muY = 1.25, sigma1 = 0.44, sigma0 = 1.0, probeCount = 800) {
    this._initDefaults();
    const nProbe = Math.min(probeCount, 800);
    const exactVar = sigma1 * sigma1;
    let maxBoundaryIdErr = 0.0;
    let maxEdgeVelErr = 0.0;
    let maxEulerLagAccErr = 0.0;
    let maxSemigroupErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let errTaylor1st = 0.0;
    let errTaylor2nd = 0.0;
    let meanDisp = 0.0;
    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.lfmTmp;

    for (let i = 0; i < nProbe; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tCheck = 0.55;
      linearSchedule2ndOrderLfm(tCheck, sigma1, sigma0, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticGaussianLFMInto(xtX, xtY, tCheck, tCheck, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[0] - xtX, tmp[1] - xtY);
      const edgeErr = Math.hypot(tmp[2] - tmp[4], tmp[3] - tmp[5]);
      const eulLagErr = Math.hypot(tmp[6] - tmp[8], tmp[7] - tmp[9]);
      if (idErr > maxBoundaryIdErr) maxBoundaryIdErr = idErr;
      if (edgeErr > maxEdgeVelErr) maxEdgeVelErr = edgeErr;
      if (eulLagErr > maxEulerLagAccErr) maxEulerLagAccErr = eulLagErr;

      // Local Δ=-0.25 curved jump: 1st-order Euler vs 2nd-order Lagrangian Taylor against exact X(x_t, 0.55 -> 0.30)
      const dsLocal = -0.25;
      const tDest = tCheck + dsLocal;
      this._analyticGaussianLFMInto(xtX, xtY, tCheck, tDest, muX, muY, sigma1, sigma0, tmp);
      const xExactX = tmp[0], xExactY = tmp[1];
      const eulLocalX = xtX + dsLocal * tmp[4];
      const eulLocalY = xtY + dsLocal * tmp[5];
      const lagLocalX = eulLocalX + 0.5 * dsLocal * dsLocal * tmp[6];
      const lagLocalY = eulLocalY + 0.5 * dsLocal * dsLocal * tmp[7];
      errTaylor1st += Math.hypot(eulLocalX - xExactX, eulLocalY - xExactY);
      errTaylor2nd += Math.hypot(lagLocalX - xExactX, lagLocalY - xExactY);

      this._analyticGaussianLFMInto(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
      const x1X = tmp[0], x1Y = tmp[1];
      meanDisp += Math.hypot(x1X - zX, x1Y - zY);

      this._analyticGaussianLFMInto(zX, zY, 1.0, 0.45, muX, muY, sigma1, sigma0, tmp);
      const uX = tmp[0], uY = tmp[1];
      this._analyticGaussianLFMInto(uX, uY, 0.45, 0.0, muX, muY, sigma1, sigma0, tmp);
      const sgErr = Math.hypot(x1X - tmp[0], x1Y - tmp[1]);
      if (sgErr > maxSemigroupErr) maxSemigroupErr = sgErr;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticGaussianLFMInto(rx, ry, tk, tk, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[4], k1y = tmp[5];
        this._analyticGaussianLFMInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[4], k2y = tmp[5];
        this._analyticGaussianLFMInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[4], k3y = tmp[5];
        const tEnd = Math.max(0.0, tk + dt);
        this._analyticGaussianLFMInto(rx + dt * k3x, ry + dt * k3y, tEnd, tEnd, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[4]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[5]);
      }
      const errRk = Math.hypot(x1X - rx, x1Y - ry);
      if (errRk > max1vsRK4Err) max1vsRK4Err = errRk;

      this._analyticGaussianLFMInto(x1X, x1Y, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
      const rtErr = Math.hypot(tmp[0] - zX, tmp[1] - zY);
      if (rtErr > maxRoundTripErr) maxRoundTripErr = rtErr;

      sumX += x1X; sumY += x1Y;
      sumX2 += x1X * x1X; sumY2 += x1Y * x1Y;
    }

    meanDisp /= nProbe;
    errTaylor1st /= nProbe;
    errTaylor2nd /= nProbe;
    const taylorCurvatureGain = errTaylor1st / Math.max(1e-12, errTaylor2nd);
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
      maxBoundaryIdErr: Number(maxBoundaryIdErr.toExponential(2)),
      maxEdgeVelErr: Number(maxEdgeVelErr.toExponential(2)),
      maxEulerLagAccErr: Number(maxEulerLagAccErr.toExponential(2)),
      maxSemigroupErr: Number(maxSemigroupErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
      errTaylor1st: Number(errTaylor1st.toFixed(5)),
      errTaylor2nd: Number(errTaylor2nd.toFixed(5)),
      taylorCurvatureGain: Number(taylorCurvatureGain.toFixed(2)),
    };
  }

  solveLFMGMMAB(
    rng,
    batchSize = 220,
    nParticles = 1000,
    h0 = 0.21,
    h1 = 0.044,
    ridge = 0.008,
    sigma0 = 1.0
  ) {
    this._initDefaults();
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

    this.buildLagrangianTrajectoryKnots(N, sigma0);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal() * sigma0;
      this.testY0[i] = rng.nextNormal() * sigma0;
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const lag = this.lagTmp;
    const out = this.evalOut;
    const P = Math.min(200, M);
    let lLfmCurv = 0.0, lEuler1st = 0.0, lSemiLfm = 0.0, lSemiICFM = 0.0;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.sampleLFMNFE(zx, zy, 1, N, h0, h1, ridge, pA);
      this.outLFM1X[i] = pA[0]; this.outLFM1Y[i] = pA[1];
      this.sampleLFMNFE(zx, zy, 2, N, h0, h1, ridge, pA);
      this.outLFM2X[i] = pA[0]; this.outLFM2Y[i] = pA[1];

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
        const tHi = 0.72, tMid = 0.56, tLo = 0.36;
        const stepsQ = 4;
        const dQ = (tHi - 1.0) / stepsQ;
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

        let mxOde = px, myOde = py;
        const dM = (tMid - tHi) / stepsQ;
        for (let st = 0; st < stepsQ; st++) {
          const tk = tHi + st * dM;
          this.evalAnalyticalGMMVelocity(mxOde, myOde, tk, sigma0, pA);
          const k1x = pA[0], k1y = pA[1];
          this.evalAnalyticalGMMVelocity(mxOde + 0.5 * dM * k1x, myOde + 0.5 * dM * k1y, tk + 0.5 * dM, sigma0, pB);
          const k2x = pB[0], k2y = pB[1];
          this.evalAnalyticalGMMVelocity(mxOde + 0.5 * dM * k2x, myOde + 0.5 * dM * k2y, tk + 0.5 * dM, sigma0, pB);
          const k3x = pB[0], k3y = pB[1];
          this.evalAnalyticalGMMVelocity(mxOde + dM * k3x, myOde + dM * k3y, tk + dM, sigma0, pB);
          mxOde += (dM / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
          myOde += (dM / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
        }

        // Cross-time Lagrangian map invariant along exact trajectory vs 1st-order Euler chord
        this.evalLagrangianFlowFast(px, py, 0.0, tHi, N, h0, h1, ridge, out);
        const fHiX = out[0], fHiY = out[1];
        this.evalLagrangianFlowFast(mxOde, myOde, 0.0, tMid, N, h0, h1, ridge, out);
        lLfmCurv += (fHiX - out[0]) ** 2 + (fHiY - out[1]) ** 2;

        this.evalAnalyticalGMMLagrangian(px, py, tHi, sigma0, lag);
        const eulHiX = px - tHi * lag[0], eulHiY = py - tHi * lag[1];
        this.evalAnalyticalGMMLagrangian(mxOde, myOde, tMid, sigma0, lag);
        const eulMidX = mxOde - tMid * lag[0], eulMidY = myOde - tMid * lag[1];
        lEuler1st += (eulHiX - eulMidX) ** 2 + (eulHiY - eulMidY) ** 2;

        // Semigroup transport X(x_{tHi}, tHi->0) vs X(X(x_{tHi}, tHi->tLo), tLo->0)
        this.evalLagrangianFlowFast(px, py, tLo, tHi, N, h0, h1, ridge, out);
        const uMidX = out[0], uMidY = out[1];
        this.evalLagrangianFlowFast(uMidX, uMidY, 0.0, tLo, N, h0, h1, ridge, out);
        lSemiLfm += (fHiX - out[0]) ** 2 + (fHiY - out[1]) ** 2;

        this.evalEmpiricalICFM(px, py, tHi, N, 0.24, 0.08, 0.025, pA);
        const icDirX = px - tHi * pA[0], icDirY = py - tHi * pA[1];
        const icMidX = px - (tHi - tLo) * pA[0], icMidY = py - (tHi - tLo) * pA[1];
        this.evalEmpiricalICFM(icMidX, icMidY, tLo, N, 0.24, 0.08, 0.025, pB);
        const icHopX = icMidX - tLo * pB[0], icHopY = icMidY - tLo * pB[1];
        lSemiICFM += (icDirX - icHopX) ** 2 + (icDirY - icHopY) ** 2;
      }
    }

    lLfmCurv /= P;
    lEuler1st /= P;
    lSemiLfm /= P;
    lSemiICFM /= P;
    const curvGain = lEuler1st / Math.max(1e-12, lLfmCurv);
    const semiGain = lSemiICFM / Math.max(1e-12, lSemiLfm);

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Lfm(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rL1 = evalSet(this.outLFM1X, this.outLFM1Y);
    const rL2 = evalSet(this.outLFM2X, this.outLFM2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DLfm(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt1 = differentialEntropy2DLfm(this.outLFM1X, this.outLFM1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt2 = differentialEntropy2DLfm(this.outLFM2X, this.outLFM2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      lfmCapture1: Number(rL1.capturePct.toFixed(1)),
      lfmCapture2: Number(rL2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      lfmMMD2_1: Number(rL1.mmd2.toFixed(5)),
      lfmMMD2_2: Number(rL2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rL1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rI1.mmd2 / Math.max(1e-9, rL1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rL2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rI2.mmd2 / Math.max(1e-9, rL2.mmd2)).toFixed(2)),
      lLfmCurv: Number(lLfmCurv.toFixed(6)),
      lEuler1st: Number(lEuler1st.toFixed(6)),
      curvGain: Number(curvGain.toFixed(2)),
      lSemiLfm: Number(lSemiLfm.toFixed(6)),
      lSemiICFM: Number(lSemiICFM.toFixed(6)),
      semiGain: Number(semiGain.toFixed(2)),
      empWeightsLFM1: rL1.empW,
      weightL1LFM1: Number(rL1.weightL1.toFixed(4)),
      weightL1LFM2: Number(rL2.weightL1.toFixed(4)),
      deltaEntropyLFM1Bits: Number((hEnt1 - hPrior).toFixed(4)),
      deltaEntropyLFM2Bits: Number((hEnt2 - hPrior).toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng, iterations = 50000) {
    this._initDefaults();
    const N = Math.min(220, this.maxBatch);
    for (let i = 0; i < N; i++) {
      this.zx[i] = rng.nextNormal();
      this.zy[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.x0x, this.x0y);
    this.buildLagrangianTrajectoryKnots(N, 1.0);

    const out = this.evalOut;
    for (let w = 0; w < 1000; w++) {
      this.evalLagrangianFlowFast(0.15, -0.25, 0.25, 0.72, N, 0.21, 0.044, 0.008, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const sQ = (iter & 3) * 0.15;
      const tQ = Math.min(0.98, sQ + 0.18 + (((iter >>> 2) & 3) * 0.06));
      this.evalLagrangianFlowFast(px, py, sQ, tQ, N, 0.21, 0.044, 0.008, out);
      if (Number.isFinite(out[0]) && Number.isFinite(out[6])) {
        checksum = (checksum + Math.round(Math.abs(out[0] + out[6]) * 100)) | 0;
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
 * Runtime cognitive module integrating Lagrangian 2nd-Order Flow Maps (LFM)
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class LagrangianFlowMapEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGLfm(2026754);
    this.solver = new FlatLagrangianFlowSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastLFMCapture1 = 0.0;
    this.lastLFMCapture2 = 0.0;
    this.lastCurvGain = 0.0;
    this.lastSemiGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianLFMExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026754);
    const r = this.solver.solveGaussianLFMExact(
      this.rng,
      opts.muX ?? -1.5,
      opts.muY ?? 1.25,
      opts.sigma1 ?? 0.44,
      opts.sigma0 ?? DEFAULT_LFM_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_LFM_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.meanDisp;
    this.solver.metaScalars[10] = r.taylorCurvatureGain;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runLagrangianGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026754);
    const r = this.solver.solveLFMGMMAB(
      this.rng,
      opts.batchSize ?? DEFAULT_LFM_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_LFM_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_LFM_SPEC.h0,
      opts.h1 ?? DEFAULT_LFM_SPEC.h1,
      opts.ridge ?? DEFAULT_LFM_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_LFM_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastLFMCapture1 = r.lfmCapture1;
    this.lastLFMCapture2 = r.lfmCapture2;
    this.lastCurvGain = r.curvGain;
    this.lastSemiGain = r.semiGain;
    this.lastWeightL1 = r.weightL1LFM1;
    this.lastDeltaEntropyBits = r.deltaEntropyLFM2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.05, Math.min(0.92, 0.46 + r.deltaEntropyLFM2Bits * 0.14)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[3] = r.lfmCapture1;
    this.solver.metaScalars[4] = r.lfmCapture2;
    this.solver.metaScalars[5] = r.curvGain;
    this.solver.metaScalars[6] = r.semiGain;
    this.solver.metaScalars[7] = r.deltaEntropyLFM1Bits;
    this.solver.metaScalars[8] = r.deltaEntropyLFM2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Lagrangian 2nd-Order Flow Map] 1-NFE=${r.lfmCapture1}% / 2-NFE=${r.lfmCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, CurvGain=${r.curvGain}x, dH2=${r.deltaEntropyLFM2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateCurvatureGap(opts = {}) {
    return this.runLagrangianGMMAB(opts);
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
      const validJac = new Float64Array([0.4, -0.25]);
      const badJac = new Float64Array([Number.POSITIVE_INFINITY, 0.2]);
      const probe = {
        dim: 2,
        batchSize: 220,
        nfe: 1,
        tTime: 0.72,
        sTime: 0.25,
        curvatureScale: 1.0,
        sigma0: 1.0,
        bandwidth: 0.21,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
        jacobianDiag: validJac,
      };
      for (let w = 0; w < 20; w++) validateLagrangianFlowSpec(probe);

      this.rng.reset(754999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
        probe.tTime = 0.72; probe.sTime = 0.25; probe.curvatureScale = 1.0;
        probe.sigma0 = 1.0; probe.bandwidth = 0.21;
        probe.weights = validW; probe.variances = validVar;
        probe.probeState = validProbe; probe.jacobianDiag = validJac;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 10;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 2;
        else if (mode === 2) probe.nfe = 0;
        else if (mode === 3) probe.tTime = 1.15;
        else if (mode === 4) probe.sTime = 0.90;
        else if (mode === 5) probe.curvatureScale = -0.25;
        else if (mode === 6) probe.sigma0 = -0.1;
        else if (mode === 7) probe.bandwidth = 0.0;
        else if (mode === 8) probe.jacobianDiag = badJac;
        else probe.probeState = i % 3 === 0 ? badProbe : (i % 3 === 1 ? (probe.weights = badW, validProbe) : (probe.variances = badVar, validProbe));

        const chk = validateLagrangianFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DLfm(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DLfm(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateLagrangianFlowSpec(opts);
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
    this.rng.reset(opts.seed ?? 7545000);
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
    this.lastLFMCapture1 = 0.0;
    this.lastLFMCapture2 = 0.0;
    this.lastCurvGain = 0.0;
    this.lastSemiGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const lagrangianFlowMapEngine = new LagrangianFlowMapEngine();
export const lfmEngine = lagrangianFlowMapEngine;
