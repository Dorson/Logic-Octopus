import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Inductive Moment Matching (IMM) Flow Maps
 * verification, multi-NFE transport benchmarks, and adversarial quarantine.
 */
class DeterministicRNGImmFlow {
  constructor(seed = 2026749) {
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

export const DEFAULT_IMM_FLOW_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  groupSize: 8,
  nParticlesAB: 1000,
  knotDivs: 8,
  h0: 0.21,
  h1: 0.044,
  kernelScale: 1.0,
  ridge: 0.008,
  sigma0: 1.0,
  probeCount: 800,
});

const GMM_IMM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_IMM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_IMM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_IMM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Inductive Moment Matching (IMM) Flow Maps:
 * rejects invalid dim (<1 or >16), batchSize (<8 or >1024), groupSize (<2 or >64),
 * nfe (<1 or >4096), unordered or out-of-range inductive times (0 <= s <= r <= t <= 1),
 * non-positive sigma0 / bandwidth / kernelScale, collapsed variances,
 * unnormalized mixture weights, and non-finite (NaN/Inf) states.
 */
export function validateIMMFlowSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const {
    dim,
    batchSize,
    groupSize = 8,
    nfe,
    tTime,
    rTime = null,
    sTime,
    sigma0,
    bandwidth,
    kernelScale = 1.0,
    weights,
    variances,
    probeState,
  } = spec;

  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (!Number.isInteger(batchSize) || batchSize < 8 || batchSize > 1024) {
    return { valid: false, reason: "invalid_batch_size" };
  }
  if (!Number.isInteger(groupSize) || groupSize < 2 || groupSize > 64) {
    return { valid: false, reason: "invalid_group_size" };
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
  if (rTime !== null) {
    if (
      typeof rTime !== "number" ||
      !Number.isFinite(rTime) ||
      rTime < sTime - 1e-9 ||
      rTime > tTime + 1e-9
    ) {
      return { valid: false, reason: "inductive_time_ordering_violation" };
    }
  }
  if (typeof sigma0 !== "number" || !Number.isFinite(sigma0) || sigma0 <= 1e-6) {
    return { valid: false, reason: "non_positive_sigma0" };
  }
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_bandwidth" };
  }
  if (typeof kernelScale !== "number" || !Number.isFinite(kernelScale) || kernelScale <= 1e-6) {
    return { valid: false, reason: "non_positive_kernel_scale" };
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

export function differentialEntropy2DImm(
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

export function differentialEntropy1DImm(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

export function computeMultiScaleIMMMMD2(ax, ay, na, bx, by, nb) {
  const bands = [0.35, 0.7, 1.4];
  let total = 0.0;
  const evalPairKernel = (dx, dy) => {
    const r2 = dx * dx + dy * dy;
    const r = Math.sqrt(r2 + 1e-12);
    let k = 0.0;
    for (let b = 0; b < bands.length; b++) {
      const s = bands[b];
      k += 0.65 * Math.exp(-r2 / (2.0 * s * s)) + 0.35 * Math.exp(-r / s);
    }
    return k / bands.length;
  };

  let kxx = 0.0;
  for (let i = 0; i < na; i++) {
    const xi = ax[i], yi = ay[i];
    for (let j = 0; j < na; j++) {
      kxx += evalPairKernel(xi - ax[j], yi - ay[j]);
    }
  }
  kxx /= Math.max(1, na * na);

  let kyy = 0.0;
  for (let i = 0; i < nb; i++) {
    const xi = bx[i], yi = by[i];
    for (let j = 0; j < nb; j++) {
      kyy += evalPairKernel(xi - bx[j], yi - by[j]);
    }
  }
  kyy /= Math.max(1, nb * nb);

  let kxy = 0.0;
  for (let i = 0; i < na; i++) {
    const xi = ax[i], yi = ay[i];
    for (let j = 0; j < nb; j++) {
      kxy += evalPairKernel(xi - bx[j], yi - by[j]);
    }
  }
  kxy /= Math.max(1, na * nb);

  total = Math.max(0.0, kxx + kyy - 2.0 * kxy);
  return total;
}

function computeRBFMMD2Imm(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function linearScheduleImm(t, sigma1, sigma0, out) {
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
 * Zero-allocation flat typed-array solver arena for Inductive Moment Matching (IMM) Flow Maps:
 * inductive self-consistency Psi_{r->s}(Psi_{t->r}(x_t)) = Psi_{t->s}(x_t), multi-scale
 * RBF+Laplace witness MMD kernel evaluation, 1-NFE & 2-NFE transport, and deterministic zeroFill().
 */
export class FlatIMMFlowSolver {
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
    this.outIMM1X = new Float64Array(maxParticles);
    this.outIMM1Y = new Float64Array(maxParticles);
    this.outIMM2X = new Float64Array(maxParticles);
    this.outIMM2Y = new Float64Array(maxParticles);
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

    const witnessBatch = 256;
    this.witnessTSX = new Float64Array(witnessBatch);
    this.witnessTSY = new Float64Array(witnessBatch);
    this.witnessRSX = new Float64Array(witnessBatch);
    this.witnessRSY = new Float64Array(witnessBatch);
    this.euTSX = new Float64Array(witnessBatch);
    this.euTSY = new Float64Array(witnessBatch);
    this.euRSX = new Float64Array(witnessBatch);
    this.euRSY = new Float64Array(witnessBatch);

    const gaussBatch = 800;
    this.gOut1X = new Float64Array(gaussBatch);
    this.gOut1Y = new Float64Array(gaussBatch);
    this.gExactX = new Float64Array(gaussBatch);
    this.gExactY = new Float64Array(gaussBatch);
    this.gPsiTSX = new Float64Array(gaussBatch);
    this.gPsiTSY = new Float64Array(gaussBatch);
    this.gPsiRSX = new Float64Array(gaussBatch);
    this.gPsiRSY = new Float64Array(gaussBatch);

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
    this.immTmp = new Float64Array(6);
    this.pairTmpA = new Float64Array(3);
    this.pairTmpB = new Float64Array(3);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_IMM_X);
    this.modeY.set(GMM_IMM_Y);
    this.modeW.set(GMM_IMM_W);
    this.modeVar.set(GMM_IMM_VAR);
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
    this.outIMM1X.fill(0.0); this.outIMM1Y.fill(0.0);
    this.outIMM2X.fill(0.0); this.outIMM2Y.fill(0.0);
    this.outEU1X.fill(0.0); this.outEU1Y.fill(0.0);
    this.outEU2X.fill(0.0); this.outEU2Y.fill(0.0);
    this.outIC1X.fill(0.0); this.outIC1Y.fill(0.0);
    this.outIC2X.fill(0.0); this.outIC2Y.fill(0.0);
    this.gmmRefX.fill(0.0); this.gmmRefY.fill(0.0);
    this.probeArr.fill(0.0);
    this.witnessTSX.fill(0.0); this.witnessTSY.fill(0.0);
    this.witnessRSX.fill(0.0); this.witnessRSY.fill(0.0);
    this.euTSX.fill(0.0); this.euTSY.fill(0.0);
    this.euRSX.fill(0.0); this.euRSY.fill(0.0);
    this.gOut1X.fill(0.0); this.gOut1Y.fill(0.0);
    this.gExactX.fill(0.0); this.gExactY.fill(0.0);
    this.gPsiTSX.fill(0.0); this.gPsiTSY.fill(0.0);
    this.gPsiRSX.fill(0.0); this.gPsiRSY.fill(0.0);
    this.modeX.fill(0.0); this.modeY.fill(0.0); this.modeW.fill(0.0); this.modeVar.fill(0.0);
    this.mixLogs.fill(0.0); this.mixVx.fill(0.0); this.mixVy.fill(0.0);
    this.modeHits.fill(0); this.histScratch.fill(0);
    this.evalOut.fill(0.0); this.schedA.fill(0.0); this.schedB.fill(0.0); this.immTmp.fill(0.0);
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
    addArr(this.outIMM1X); addArr(this.outIMM1Y);
    addArr(this.outIMM2X); addArr(this.outIMM2Y);
    addArr(this.outEU1X); addArr(this.outEU1Y);
    addArr(this.outEU2X); addArr(this.outEU2Y);
    addArr(this.outIC1X); addArr(this.outIC1Y);
    addArr(this.outIC2X); addArr(this.outIC2Y);
    addArr(this.gmmRefX); addArr(this.gmmRefY);
    addArr(this.probeArr);
    addArr(this.witnessTSX); addArr(this.witnessTSY);
    addArr(this.witnessRSX); addArr(this.witnessRSY);
    addArr(this.euTSX); addArr(this.euTSY);
    addArr(this.euRSX); addArr(this.euRSY);
    addArr(this.gOut1X); addArr(this.gOut1Y);
    addArr(this.gExactX); addArr(this.gExactY);
    addArr(this.gPsiTSX); addArr(this.gPsiTSY);
    addArr(this.gPsiRSX); addArr(this.gPsiRSY);
    addArr(this.modeX); addArr(this.modeY); addArr(this.modeW); addArr(this.modeVar);
    addArr(this.mixLogs); addArr(this.mixVx); addArr(this.mixVy);
    addArr(this.modeHits); addArr(this.histScratch);
    addArr(this.evalOut); addArr(this.schedA); addArr(this.schedB); addArr(this.immTmp);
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

  /**
   * Baseline unpaired I-CFM regression using rawX0x/rawX0y (distinct from OT-paired x0x/x0y).
   */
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
   * Zero-allocation Inductive Moment Matching (IMM) map Psi_{t->s}(px, py):
   * evaluates local-linear moment-matched regression across multi-scale RBF + short Laplace
   * witness kernels over continuous Hermite knot trajectories on (t, s) in [0, 1]^2.
   * out[0]=psiX, out[1]=psiY, out[2]=vx, out[3]=vy.
   */
  evalIMMFlowFast(px, py, t, s, n, h0, h1, kernelScale, ridge, out) {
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

    const h = ((1.0 - uT) * h1 + uT * h0) * kernelScale;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const inv2H2Tight = 1.0 / (2.0 * (0.62 * h) * (0.62 * h));
    const invLap = 1.0 / Math.max(1e-6, h * 0.9);
    const cutoffD2 = 38.0 * h * h;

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

      const idxS0 = baseS0 + i;
      const idxS1 = baseS1 + i;
      const xS = h00s * this.knotX[idxS0] + h10s * this.knotVx[idxS0] + h01s * this.knotX[idxS1] + h11s * this.knotVx[idxS1];
      const yS = h00s * this.knotY[idxS0] + h10s * this.knotVy[idxS0] + h01s * this.knotY[idxS1] + h11s * this.knotVy[idxS1];

      const wRbf = 0.78 * Math.exp(-d2 * inv2H2) + 0.22 * Math.exp(-d2 * inv2H2Tight);
      const wLap = 0.004 * Math.exp(-Math.sqrt(d2 + 1e-12) * invLap);
      const w = wRbf + wLap;

      const vX = dh00t * x0 + dh10t * vx0 + dh01t * x1 + dh11t * vx1;
      const vY = dh00t * y0 + dh10t * vy0 + dh01t * y1 + dh11t * vy1;

      s0 += w; sdx += w * dx; sdy += w * dy;
      sdxx += w * dx * dx; sdxy += w * dx * dy; sdyy += w * dy * dy;

      bp0x += w * xS; bpdxx += w * dx * xS; bpdyx += w * dy * xS;
      bp0y += w * yS; bpdxy += w * dx * yS; bpdyy += w * dy * yS;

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
      out[0] = h00s * this.knotX[baseS0 + bestI] + h01s * this.knotX[baseS1 + bestI];
      out[1] = h00s * this.knotY[baseS0 + bestI] + h01s * this.knotY[baseS1 + bestI];
      out[2] = 0.0; out[3] = 0.0;
      return;
    }

    const rScale = ridge * s0;
    const m00 = s0, m01 = sdx, m02 = sdy;
    const m11 = sdxx + rScale, m12 = sdxy, m22 = sdyy + rScale;
    const c00 = m11 * m22 - m12 * m12;
    const c01 = -(m01 * m22 - m02 * m12);
    const c02 = m01 * m12 - m02 * m11;
    const det = m00 * c00 + m01 * c01 + m02 * c02;

    if (Math.abs(det) < 1e-18) {
      out[0] = bp0x / s0;
      out[1] = bp0y / s0;
      out[2] = bv0x / s0;
      out[3] = bv0y / s0;
      return;
    }
    const invDet = 1.0 / det;
    out[0] = (bp0x * c00 + bpdxx * c01 + bpdyx * c02) * invDet;
    out[1] = (bp0y * c00 + bpdxy * c01 + bpdyy * c02) * invDet;
    out[2] = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
    out[3] = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
  }

  sampleIMMNFE(zx, zy, nfe, n, h0, h1, kernelScale, ridge, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalIMMFlowFast(zx, zy, 1.0, 0.0, n, h0, h1, kernelScale, ridge, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    this.evalIMMFlowFast(zx, zy, 1.0, 0.5, n, h0, h1, kernelScale, ridge, out);
    const mx = out[0], my = out[1];
    this.evalIMMFlowFast(mx, my, 0.5, 0.0, n, h0, h1, kernelScale, ridge, out);
    outPair[0] = out[0];
    outPair[1] = out[1];
  }

  _analyticIMMFlowInto(xtX, xtY, t, s, muX, muY, sigma1, sigma0, out) {
    linearScheduleImm(t, sigma1, sigma0, this.schedA);
    linearScheduleImm(s, sigma1, sigma0, this.schedB);
    const dx = xtX - this.schedA[0] * muX;
    const dy = xtY - this.schedA[0] * muY;
    const scale = this.schedB[2] / this.schedA[2];
    const ratio = this.schedA[3] / this.schedA[2];
    out[0] = this.schedB[0] * muX + scale * dx;
    out[1] = this.schedB[0] * muY + scale * dy;
    out[2] = -muX + ratio * dx;
    out[3] = -muY + ratio * dy;
  }

  solveGaussianIMMExact(rng, muX = -1.5, muY = 1.25, sigma1 = 0.44, sigma0 = 1.0, probeCount = 800) {
    this._initDefaultMixture();
    const nProbe = Math.min(probeCount, 800);
    const exactVar = sigma1 * sigma1;
    let maxIdentityErr = 0.0;
    let maxInductiveCompErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanDisp = 0.0;

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.immTmp;

    for (let i = 0; i < nProbe; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tId = 0.61;
      linearScheduleImm(tId, sigma1, sigma0, this.schedA);
      const xtIdX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtIdY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticIMMFlowInto(xtIdX, xtIdY, tId, tId, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[0] - xtIdX, tmp[1] - xtIdY);
      if (idErr > maxIdentityErr) maxIdentityErr = idErr;

      const tInd = 0.89, rInd = 0.57, sInd = 0.23;
      linearScheduleImm(tInd, sigma1, sigma0, this.schedA);
      const xtX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xtY = this.schedA[0] * muY + this.schedA[2] * epsY;

      linearScheduleImm(rInd, sigma1, sigma0, this.schedB);
      const xrDirectX = this.schedB[0] * muX + this.schedB[2] * rng.nextNormal();
      const xrDirectY = this.schedB[0] * muY + this.schedB[2] * rng.nextNormal();

      this._analyticIMMFlowInto(xtX, xtY, tInd, rInd, muX, muY, sigma1, sigma0, tmp);
      const psiTRx = tmp[0], psiTRy = tmp[1];
      this._analyticIMMFlowInto(psiTRx, psiTRy, rInd, sInd, muX, muY, sigma1, sigma0, tmp);
      const psiCompX = tmp[0], psiCompY = tmp[1];
      this._analyticIMMFlowInto(xtX, xtY, tInd, sInd, muX, muY, sigma1, sigma0, tmp);
      const compErr = Math.hypot(psiCompX - tmp[0], psiCompY - tmp[1]);
      if (compErr > maxInductiveCompErr) maxInductiveCompErr = compErr;

      this.gPsiTSX[i] = tmp[0];
      this.gPsiTSY[i] = tmp[1];
      this._analyticIMMFlowInto(xrDirectX, xrDirectY, rInd, sInd, muX, muY, sigma1, sigma0, tmp);
      this.gPsiRSX[i] = tmp[0];
      this.gPsiRSY[i] = tmp[1];

      this._analyticIMMFlowInto(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
      const x1X = tmp[0], x1Y = tmp[1];
      this.gOut1X[i] = x1X;
      this.gOut1Y[i] = x1Y;
      this.gExactX[i] = muX + sigma1 * epsX;
      this.gExactY[i] = muY + sigma1 * epsY;
      meanDisp += Math.hypot(x1X - zX, x1Y - zY);

      this._analyticIMMFlowInto(zX, zY, 1.0, 0.5, muX, muY, sigma1, sigma0, tmp);
      const mx = tmp[0], my = tmp[1];
      this._analyticIMMFlowInto(mx, my, 0.5, 0.0, muX, muY, sigma1, sigma0, tmp);
      const err12 = Math.hypot(x1X - tmp[0], x1Y - tmp[1]);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticIMMFlowInto(rx, ry, tk, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[2], k1y = tmp[3];
        this._analyticIMMFlowInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[2], k2y = tmp[3];
        this._analyticIMMFlowInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[2], k3y = tmp[3];
        this._analyticIMMFlowInto(rx + dt * k3x, ry + dt * k3y, tk + dt, 0.0, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[2]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[3]);
      }
      const errRk = Math.hypot(x1X - rx, x1Y - ry);
      if (errRk > max1vsRK4Err) max1vsRK4Err = errRk;

      this._analyticIMMFlowInto(x1X, x1Y, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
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
    const witnessMMD2 = computeMultiScaleIMMMMD2(this.gPsiTSX, this.gPsiTSY, nProbe, this.gPsiRSX, this.gPsiRSY, nProbe);
    const pushMMD2 = computeMultiScaleIMMMMD2(this.gOut1X, this.gOut1Y, nProbe, this.gExactX, this.gExactY, nProbe);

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
      maxInductiveCompErr: Number(maxInductiveCompErr.toExponential(2)),
      witnessMMD2: Number(witnessMMD2.toFixed(6)),
      pushMMD2: Number(pushMMD2.toFixed(6)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiNFEIMMAB(
    rng,
    batchSize = 220,
    nParticles = 1000,
    h0 = 0.21,
    h1 = 0.044,
    kernelScale = 1.0,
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

    const rkAdvance = (px0, py0, tA, tB, steps) => {
      let x = px0, y = py0;
      const dT = (tB - tA) / steps;
      for (let st = 0; st < steps; st++) {
        const tk = tA + st * dT;
        this.evalAnalyticalGMMVelocity(x, y, tk, sigma0, pA);
        const k1x = pA[0], k1y = pA[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dT * k1x, y + 0.5 * dT * k1y, tk + 0.5 * dT, sigma0, pB);
        const k2x = pB[0], k2y = pB[1];
        this.evalAnalyticalGMMVelocity(x + 0.5 * dT * k2x, y + 0.5 * dT * k2y, tk + 0.5 * dT, sigma0, pB);
        const k3x = pB[0], k3y = pB[1];
        this.evalAnalyticalGMMVelocity(x + dT * k3x, y + dT * k3y, tk + dT, sigma0, pB);
        x += (dT / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + pB[0]);
        y += (dT / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + pB[1]);
      }
      this.pairTmpA[0] = x;
      this.pairTmpA[1] = y;
    };

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.sampleIMMNFE(zx, zy, 1, N, h0, h1, kernelScale, ridge, pA);
      this.outIMM1X[i] = pA[0]; this.outIMM1Y[i] = pA[1];
      this.sampleIMMNFE(zx, zy, 2, N, h0, h1, kernelScale, ridge, pA);
      this.outIMM2X[i] = pA[0]; this.outIMM2Y[i] = pA[1];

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
        const tQ = 0.78, rQ = 0.44, sQ = 0.14;
        rkAdvance(zx, zy, 1.0, tQ, 6);
        const ptX = this.pairTmpA[0], ptY = this.pairTmpA[1];
        rkAdvance(ptX, ptY, tQ, rQ, 6);
        const prX = this.pairTmpA[0], prY = this.pairTmpA[1];

        this.evalIMMFlowFast(ptX, ptY, tQ, sQ, N, h0, h1, kernelScale, ridge, out);
        this.witnessTSX[i] = out[0]; this.witnessTSY[i] = out[1];

        this.evalIMMFlowFast(prX, prY, rQ, sQ, N, h0, h1, kernelScale, ridge, out);
        this.witnessRSX[i] = out[0]; this.witnessRSY[i] = out[1];

        this.evalAnalyticalGMMVelocity(ptX, ptY, tQ, sigma0, pA);
        this.euTSX[i] = ptX + (sQ - tQ) * pA[0];
        this.euTSY[i] = ptY + (sQ - tQ) * pA[1];
        this.evalAnalyticalGMMVelocity(prX, prY, rQ, sigma0, pB);
        this.euRSX[i] = prX + (sQ - rQ) * pB[0];
        this.euRSY[i] = prY + (sQ - rQ) * pB[1];
      }
    }

    const lImm = computeMultiScaleIMMMMD2(this.witnessTSX, this.witnessTSY, P, this.witnessRSX, this.witnessRSY, P);
    const lImmBase = computeMultiScaleIMMMMD2(this.euTSX, this.euTSY, P, this.euRSX, this.euRSY, P);
    const immGapGain = lImmBase / Math.max(1e-12, lImm);

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Imm(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rI1 = evalSet(this.outIMM1X, this.outIMM1Y);
    const rI2 = evalSet(this.outIMM2X, this.outIMM2Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rC1 = evalSet(this.outIC1X, this.outIC1Y);
    const rC2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DImm(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hM1 = differentialEntropy2DImm(this.outIMM1X, this.outIMM1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hM2 = differentialEntropy2DImm(this.outIMM2X, this.outIMM2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      immCapture1: Number(rI1.capturePct.toFixed(1)),
      immCapture2: Number(rI2.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rC1.capturePct.toFixed(1)),
      indCapture2: Number(rC2.capturePct.toFixed(1)),
      immMMD2_1: Number(rI1.mmd2.toFixed(5)),
      immMMD2_2: Number(rI2.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rC1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rI1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rC1.mmd2 / Math.max(1e-9, rI1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rI2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rC2.mmd2 / Math.max(1e-9, rI2.mmd2)).toFixed(2)),
      lImm: Number(lImm.toFixed(6)),
      lImmBase: Number(lImmBase.toFixed(6)),
      immGapGain: Number(immGapGain.toFixed(2)),
      empWeightsIMM1: rI1.empW,
      weightL1IMM1: Number(rI1.weightL1.toFixed(4)),
      weightL1IMM2: Number(rI2.weightL1.toFixed(4)),
      deltaEntropyIMM1Bits: Number((hM1 - hPrior).toFixed(4)),
      deltaEntropyIMM2Bits: Number((hM2 - hPrior).toFixed(4)),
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
      this.evalIMMFlowFast(0.15, -0.25, 0.78, 0.14, N, 0.21, 0.044, 1.0, 0.008, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const tQ = 0.2 + ((iter & 7) * 0.1);
      const sQ = 0.05 + ((iter & 3) * 0.05);
      this.evalIMMFlowFast(px, py, tQ, sQ, N, 0.21, 0.044, 1.0, 0.008, out);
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
 * Runtime cognitive module integrating Inductive Moment Matching (IMM) Flow Maps
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class InductiveMomentFlowEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGImmFlow(2026749);
    this.solver = new FlatIMMFlowSolver(220, 1024, 8);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastIMMCapture1 = 0.0;
    this.lastIMMCapture2 = 0.0;
    this.lastGapGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianIMMExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026749);
    const r = this.solver.solveGaussianIMMExact(
      this.rng,
      opts.muX ?? -1.5,
      opts.muY ?? 1.25,
      opts.sigma1 ?? 0.44,
      opts.sigma0 ?? DEFAULT_IMM_FLOW_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_IMM_FLOW_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.witnessMMD2;
    this.solver.metaScalars[3] = r.pushMMD2;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiNfeGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026749);
    const r = this.solver.solveMultiNFEIMMAB(
      this.rng,
      opts.batchSize ?? DEFAULT_IMM_FLOW_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_IMM_FLOW_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_IMM_FLOW_SPEC.h0,
      opts.h1 ?? DEFAULT_IMM_FLOW_SPEC.h1,
      opts.kernelScale ?? DEFAULT_IMM_FLOW_SPEC.kernelScale,
      opts.ridge ?? DEFAULT_IMM_FLOW_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_IMM_FLOW_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastIMMCapture1 = r.immCapture1;
    this.lastIMMCapture2 = r.immCapture2;
    this.lastGapGain = r.immGapGain;
    this.lastWeightL1 = r.weightL1IMM1;
    this.lastDeltaEntropyBits = r.deltaEntropyIMM2Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.06, Math.min(0.92, 0.46 + r.deltaEntropyIMM2Bits * 0.16)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.immCapture1;
    this.solver.metaScalars[5] = r.immCapture2;
    this.solver.metaScalars[6] = r.immGapGain;
    this.solver.metaScalars[7] = r.deltaEntropyIMM1Bits;
    this.solver.metaScalars[8] = r.deltaEntropyIMM2Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[IMM Flow] 1-NFE=${r.immCapture1}% / 2-NFE=${r.immCapture2}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, L_IMM=${r.lImm} vs L_Euler=${r.lImmBase}, dH2=${r.deltaEntropyIMM2Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateInductiveMomentGap(opts = {}) {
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
        groupSize: 8,
        nfe: 1,
        tTime: 0.78,
        rTime: 0.44,
        sTime: 0.14,
        sigma0: 1.0,
        bandwidth: 0.21,
        kernelScale: 1.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 20; w++) validateIMMFlowSpec(probe);

      this.rng.reset(749999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.groupSize = 8; probe.nfe = 1;
        probe.tTime = 0.78; probe.rTime = 0.44; probe.sTime = 0.14;
        probe.sigma0 = 1.0; probe.bandwidth = 0.21; probe.kernelScale = 1.0;
        probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 10;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 4;
        else if (mode === 2) probe.groupSize = 1;
        else if (mode === 3) probe.tTime = 1.15;
        else if (mode === 4) { probe.rTime = 0.25; probe.sTime = 0.55; }
        else if (mode === 5) probe.sigma0 = -0.1;
        else if (mode === 6) probe.bandwidth = 0.0;
        else if (mode === 7) probe.kernelScale = -0.2;
        else if (mode === 8) probe.weights = badW;
        else probe.probeState = i % 2 === 0 ? badProbe : (probe.variances = badVar, validProbe);

        const chk = validateIMMFlowSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DImm(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DImm(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validateIMMFlowSpec(opts);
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
    this.rng.reset(opts.seed ?? 7495000);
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
    this.lastIMMCapture1 = 0.0;
    this.lastIMMCapture2 = 0.0;
    this.lastGapGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const inductiveMomentFlowEngine = new InductiveMomentFlowEngine();
export const immFlowEngine = inductiveMomentFlowEngine;
