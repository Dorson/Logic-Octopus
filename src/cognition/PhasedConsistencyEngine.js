import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Phased Consistency Models (PCM)
 * verification, multi-phase transport benchmarks, and adversarial quarantine.
 */
class DeterministicRNGPcm {
  constructor(seed = 2026753) {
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

export const DEFAULT_PCM_SPEC = Object.freeze({
  dim: 2,
  batchSize: 220,
  nParticlesAB: 1000,
  knotDivs: 8,
  numPhases: 4,
  h0: 0.21,
  h1: 0.044,
  ridge: 0.008,
  sigma0: 1.0,
  probeCount: 800,
});

const GMM_PCM_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_PCM_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_PCM_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_PCM_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Phased Consistency Models (PCM):
 * rejects invalid dim (<1 or >16), batchSize (<4 or >1024), nfe (<1 or >4096),
 * numPhases (<2 or >16), out-of-range phaseIndex, non-monotonic or non-[0,1] phase schedules,
 * tTime outside [t_{k-1}, t_k], non-positive sigma0/bandwidth, collapsed mixture variances,
 * unnormalized weights, and NaN/Inf states.
 */
export function validatePhasedConsistencySpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const {
    dim,
    batchSize,
    nfe,
    numPhases,
    phaseIndex,
    phaseSchedule,
    tTime,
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
  if (!Number.isInteger(numPhases) || numPhases < 2 || numPhases > 16) {
    return { valid: false, reason: "invalid_num_phases" };
  }
  if (!Number.isInteger(phaseIndex) || phaseIndex < 1 || phaseIndex > numPhases) {
    return { valid: false, reason: "invalid_phase_index" };
  }
  if (!phaseSchedule || phaseSchedule.length !== numPhases + 1) {
    return { valid: false, reason: "phase_schedule_length_mismatch" };
  }
  if (
    typeof phaseSchedule[0] !== "number" || !Number.isFinite(phaseSchedule[0]) || Math.abs(phaseSchedule[0] - 0.0) > 1e-6 ||
    typeof phaseSchedule[numPhases] !== "number" || !Number.isFinite(phaseSchedule[numPhases]) || Math.abs(phaseSchedule[numPhases] - 1.0) > 1e-6
  ) {
    return { valid: false, reason: "phase_schedule_endpoint_mismatch" };
  }
  for (let k = 0; k < numPhases; k++) {
    const tLo = phaseSchedule[k];
    const tHi = phaseSchedule[k + 1];
    if (typeof tLo !== "number" || !Number.isFinite(tLo) || typeof tHi !== "number" || !Number.isFinite(tHi) || tHi <= tLo + 1e-6) {
      return { valid: false, reason: "non_monotonic_phase_schedule" };
    }
  }
  const tPhaseLo = phaseSchedule[phaseIndex - 1];
  const tPhaseHi = phaseSchedule[phaseIndex];
  if (typeof tTime !== "number" || !Number.isFinite(tTime) || tTime < tPhaseLo - 1e-9 || tTime > tPhaseHi + 1e-9) {
    return { valid: false, reason: "time_outside_active_phase" };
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

export function differentialEntropy2DPcm(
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

export function differentialEntropy1DPcm(vals, count, vMin = -2.5, vMax = 2.5, bins = 20, scratch = null) {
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

function computeRBFMMD2Pcm(ax, ay, na, bx, by, nb, sigma = 0.5) {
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

function linearSchedulePcm(t, sigma1, sigma0, out) {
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
 * Zero-allocation flat typed-array solver arena for Phased Consistency Models (PCM):
 * piecewise multi-phase sub-trajectory boundary maps f^(k)(x_t, t) -> x_{t_{k-1}},
 * exact lower-edge boundary identity f^(k)(x_{t_{k-1}}, t_{k-1}) = x_{t_{k-1}},
 * phase-edge tangent parity u^(k)(x_{t_{k-1}}, t_{k-1}) = v(x_{t_{k-1}}, t_{k-1}),
 * intra-phase boundary consistency, multi-phase junction composition,
 * and deterministic zeroFill() teardown.
 */
export class FlatPhasedConsistencySolver {
  constructor(maxBatch = 220, maxParticles = 1024, knotDivs = 8, numPhases = 4) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    this.knotDivs = knotDivs;
    this.numPhases = numPhases;

    const knotSlots = (knotDivs + 1) * maxBatch;
    this.knotX = new Float64Array(knotSlots);
    this.knotY = new Float64Array(knotSlots);
    this.knotVx = new Float64Array(knotSlots);
    this.knotVy = new Float64Array(knotSlots);
    this.phaseKnots = new Float64Array(numPhases + 1);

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

    this.outPCM1X = new Float64Array(maxParticles);
    this.outPCM1Y = new Float64Array(maxParticles);
    this.outPCM2X = new Float64Array(maxParticles);
    this.outPCM2Y = new Float64Array(maxParticles);
    this.outPCM4X = new Float64Array(maxParticles);
    this.outPCM4Y = new Float64Array(maxParticles);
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
    this.evalOut = new Float64Array(8);
    this.pcmTmp = new Float64Array(8);
    this.histScratch = new Int32Array(256);

    this.metaInts = new Int32Array(8);
    this.metaScalars = new Float64Array(16);
    this._initDefaults();
  }

  _initDefaults() {
    for (let k = 0; k < 4; k++) {
      this.modeX[k] = GMM_PCM_X[k];
      this.modeY[k] = GMM_PCM_Y[k];
      this.modeW[k] = GMM_PCM_W[k];
      this.modeVar[k] = GMM_PCM_VAR[k];
    }
    for (let p = 0; p <= this.numPhases; p++) {
      this.phaseKnots[p] = p / this.numPhases;
    }
  }

  zeroFill() {
    this.knotX.fill(0); this.knotY.fill(0);
    this.knotVx.fill(0); this.knotVy.fill(0);
    this.phaseKnots.fill(0);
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
    this.outPCM1X.fill(0); this.outPCM1Y.fill(0);
    this.outPCM2X.fill(0); this.outPCM2Y.fill(0);
    this.outPCM4X.fill(0); this.outPCM4Y.fill(0);
    this.outEU1X.fill(0); this.outEU1Y.fill(0);
    this.outEU2X.fill(0); this.outEU2Y.fill(0);
    this.outIC1X.fill(0); this.outIC1Y.fill(0);
    this.outIC2X.fill(0); this.outIC2Y.fill(0);
    this.probeArr.fill(0);
    this.schedA.fill(0); this.schedB.fill(0);
    this.pairTmpA.fill(0); this.pairTmpB.fill(0);
    this.evalOut.fill(0); this.pcmTmp.fill(0);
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
    sumArr(this.phaseKnots);
    sumArr(this.zx); sumArr(this.zy); sumArr(this.rawX0x); sumArr(this.rawX0y); sumArr(this.x0x); sumArr(this.x0y);
    sumArr(this.otCost); sumArr(this.otU); sumArr(this.otV); sumArr(this.otMinV);
    sumArr(this.otP); sumArr(this.otWay); sumArr(this.otUsed); sumArr(this.otAssign);
    sumArr(this.weights); sumArr(this.mixLogs); sumArr(this.mixVx); sumArr(this.mixVy);
    sumArr(this.modeX); sumArr(this.modeY); sumArr(this.modeW); sumArr(this.modeVar); sumArr(this.modeHits);
    sumArr(this.testX0); sumArr(this.testY0); sumArr(this.gmmRefX); sumArr(this.gmmRefY);
    sumArr(this.outPCM1X); sumArr(this.outPCM1Y); sumArr(this.outPCM2X); sumArr(this.outPCM2Y);
    sumArr(this.outPCM4X); sumArr(this.outPCM4Y);
    sumArr(this.outEU1X); sumArr(this.outEU1Y); sumArr(this.outEU2X); sumArr(this.outEU2Y);
    sumArr(this.outIC1X); sumArr(this.outIC1Y); sumArr(this.outIC2X); sumArr(this.outIC2Y);
    sumArr(this.probeArr); sumArr(this.schedA); sumArr(this.schedB);
    sumArr(this.pairTmpA); sumArr(this.pairTmpB);
    sumArr(this.evalOut); sumArr(this.pcmTmp); sumArr(this.histScratch);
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

  buildPhaseTrajectoryKnots(n, sigma0 = 1.0) {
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
   * Zero-allocation PCM piecewise boundary evaluation from t -> tEdge:
   * out[0]=f_x(x_t, t -> tEdge), out[1]=f_y(x_t, t -> tEdge),
   * out[2]=u_x(x_t, t -> tEdge), out[3]=u_y(x_t, t -> tEdge),
   * out[4]=vx, out[5]=vy.
   */
  evalPhasedConsistencyFast(px, py, tEdge, t, n, h0, h1, ridge, out) {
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

    const uE = Math.max(0.0, Math.min(1.0 - 1e-9, tEdge));
    const keF = uE * K;
    const ke0 = Math.floor(keF);
    const ke1 = Math.min(K, ke0 + 1);
    const tauE = keF - ke0;
    const tauE2 = tauE * tauE;
    const tauE3 = tauE2 * tauE;
    const h00e = 2.0 * tauE3 - 3.0 * tauE2 + 1.0;
    const h10e = (tauE3 - 2.0 * tauE2 + tauE) * dK;
    const h01e = -2.0 * tauE3 + 3.0 * tauE2;
    const h11e = (tauE3 - tauE2) * dK;
    const baseE0 = ke0 * n;
    const baseE1 = ke1 * n;

    const h = (1.0 - uT) * h1 + uT * h0;
    const inv2H2 = 1.0 / (2.0 * h * h);
    const inv2H2Tight = 1.0 / (2.0 * (0.64 * h) * (0.64 * h));
    const cutoffD2 = 36.0 * h * h;

    let s0 = 0, sdx = 0, sdy = 0, sdxx = 0, sdxy = 0, sdyy = 0;
    let bf0x = 0, bfdxx = 0, bfdyx = 0;
    let bf0y = 0, bfdxy = 0, bfdyy = 0;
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

      const xeX = h00e * this.knotX[baseE0 + i] + h10e * this.knotVx[baseE0 + i] + h01e * this.knotX[baseE1 + i] + h11e * this.knotVx[baseE1 + i];
      const xeY = h00e * this.knotY[baseE0 + i] + h10e * this.knotVy[baseE0 + i] + h01e * this.knotY[baseE1 + i] + h11e * this.knotVy[baseE1 + i];
      const vx = dh00t * t0x + dh10t * tv0x + dh01t * t1x + dh11t * tv1x;
      const vy = dh00t * t0y + dh10t * tv0y + dh01t * t1y + dh11t * tv1y;

      s0 += w;
      sdx += w * dx;
      sdy += w * dy;
      sdxx += w * dx * dx;
      sdxy += w * dx * dy;
      sdyy += w * dy * dy;

      bf0x += w * xeX; bfdxx += w * dx * xeX; bfdyx += w * dy * xeX;
      bf0y += w * xeY; bfdxy += w * dx * xeY; bfdyy += w * dy * xeY;

      bv0x += w * vx; bvdxx += w * dx * vx; bvdyx += w * dy * vx;
      bv0y += w * vy; bvdxy += w * dx * vy; bvdyy += w * dy * vy;
    }

    let fx, fy, vx, vy;
    if (s0 < 1e-12) {
      let bestI = 0;
      let bestD2 = 1e30;
      for (let i = 0; i < n; i++) {
        const xtX = h00t * this.knotX[baseT0 + i] + h10t * this.knotVx[baseT0 + i] + h01t * this.knotX[baseT1 + i] + h11t * this.knotVx[baseT1 + i];
        const xtY = h00t * this.knotY[baseT0 + i] + h10t * this.knotVy[baseT0 + i] + h01t * this.knotY[baseT1 + i] + h11t * this.knotVy[baseT1 + i];
        const d2 = (xtX - px) ** 2 + (xtY - py) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      fx = h00e * this.knotX[baseE0 + bestI] + h10e * this.knotVx[baseE0 + bestI] + h01e * this.knotX[baseE1 + bestI] + h11e * this.knotVx[baseE1 + bestI];
      fy = h00e * this.knotY[baseE0 + bestI] + h10e * this.knotVy[baseE0 + bestI] + h01e * this.knotY[baseE1 + bestI] + h11e * this.knotVy[baseE1 + bestI];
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
        fx = bf0x * invS0; fy = bf0y * invS0;
        vx = bv0x * invS0; vy = bv0y * invS0;
      } else {
        const invDet = 1.0 / det;
        fx = (bf0x * c00 + bfdxx * c01 + bfdyx * c02) * invDet;
        fy = (bf0y * c00 + bfdxy * c01 + bfdyy * c02) * invDet;
        vx = (bv0x * c00 + bvdxx * c01 + bvdyx * c02) * invDet;
        vy = (bv0y * c00 + bvdxy * c01 + bvdyy * c02) * invDet;
      }
    }

    const dt = t - tEdge;
    out[4] = vx;
    out[5] = vy;
    if (Math.abs(dt) < 1e-8) {
      out[0] = px;
      out[1] = py;
      out[2] = vx;
      out[3] = vy;
    } else {
      out[0] = fx;
      out[1] = fy;
      out[2] = (px - fx) / dt;
      out[3] = (py - fy) / dt;
    }
  }

  samplePCMNFE(zx, zy, nfe, n, h0, h1, ridge, outPair) {
    const out = this.evalOut;
    if (nfe <= 1) {
      this.evalPhasedConsistencyFast(zx, zy, 0.0, 1.0, n, h0, h1, ridge, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    if (nfe === 2) {
      this.evalPhasedConsistencyFast(zx, zy, 0.5, 1.0, n, h0, h1, ridge, out);
      const ux = out[0];
      const uy = out[1];
      this.evalPhasedConsistencyFast(ux, uy, 0.0, 0.5, n, h0, h1, ridge, out);
      outPair[0] = out[0];
      outPair[1] = out[1];
      return;
    }
    let cx = zx;
    let cy = zy;
    for (let k = this.numPhases; k >= 1; k--) {
      const tHi = this.phaseKnots[k];
      const tLo = this.phaseKnots[k - 1];
      this.evalPhasedConsistencyFast(cx, cy, tLo, tHi, n, h0, h1, ridge, out);
      cx = out[0];
      cy = out[1];
    }
    outPair[0] = cx;
    outPair[1] = cy;
  }

  _analyticPCMPhaseFlowInto(xtX, xtY, t, tEdge, muX, muY, sigma1, sigma0, out) {
    linearSchedulePcm(t, sigma1, sigma0, this.schedA);
    linearSchedulePcm(tEdge, sigma1, sigma0, this.schedB);
    const dx = xtX - this.schedA[0] * muX;
    const dy = xtY - this.schedA[0] * muY;
    const invSt = 1.0 / this.schedA[2];
    const ratioT = this.schedA[3] * invSt;
    const vx = -muX + ratioT * dx;
    const vy = -muY + ratioT * dy;

    out[4] = vx;
    out[5] = vy;
    const dt = t - tEdge;
    if (Math.abs(dt) < 1e-9) {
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
    out[2] = (xtX - fx) / dt;
    out[3] = (xtY - fy) / dt;
  }

  solveGaussianPCMExact(rng, muX = -1.5, muY = 1.25, sigma1 = 0.44, sigma0 = 1.0, probeCount = 800) {
    this._initDefaults();
    const nProbe = Math.min(probeCount, 800);
    const exactVar = sigma1 * sigma1;
    let maxIdentityErr = 0.0;
    let maxBoundaryTangentErr = 0.0;
    let maxPhaseConsErr = 0.0;
    let max1vs2NfeErr = 0.0;
    let max1vs4PhaseErr = 0.0;
    let max1vsRK4Err = 0.0;
    let maxRoundTripErr = 0.0;
    let meanDisp = 0.0;
    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;

    const rkSteps = 32;
    const dt = -1.0 / rkSteps;
    const tmp = this.pcmTmp;

    for (let i = 0; i < nProbe; i++) {
      const epsX = rng.nextNormal();
      const epsY = rng.nextNormal();
      const zX = sigma0 * epsX;
      const zY = sigma0 * epsY;

      const tEdge = 0.50;
      linearSchedulePcm(tEdge, sigma1, sigma0, this.schedA);
      const xeX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xeY = this.schedA[0] * muY + this.schedA[2] * epsY;
      this._analyticPCMPhaseFlowInto(xeX, xeY, tEdge, tEdge, muX, muY, sigma1, sigma0, tmp);
      const idErr = Math.hypot(tmp[0] - xeX, tmp[1] - xeY);
      const tanErr = Math.hypot(tmp[2] - tmp[4], tmp[3] - tmp[5]);
      if (idErr > maxIdentityErr) maxIdentityErr = idErr;
      if (tanErr > maxBoundaryTangentErr) maxBoundaryTangentErr = tanErr;

      const tHi = 0.70, tMid = 0.58;
      linearSchedulePcm(tHi, sigma1, sigma0, this.schedA);
      const xHiX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xHiY = this.schedA[0] * muY + this.schedA[2] * epsY;
      linearSchedulePcm(tMid, sigma1, sigma0, this.schedA);
      const xMidX = this.schedA[0] * muX + this.schedA[2] * epsX;
      const xMidY = this.schedA[0] * muY + this.schedA[2] * epsY;

      this._analyticPCMPhaseFlowInto(xHiX, xHiY, tHi, tEdge, muX, muY, sigma1, sigma0, tmp);
      const fHiX = tmp[0], fHiY = tmp[1];
      this._analyticPCMPhaseFlowInto(xMidX, xMidY, tMid, tEdge, muX, muY, sigma1, sigma0, tmp);
      const pcErr = Math.hypot(fHiX - tmp[0], fHiY - tmp[1]);
      if (pcErr > maxPhaseConsErr) maxPhaseConsErr = pcErr;

      this._analyticPCMPhaseFlowInto(zX, zY, 1.0, 0.0, muX, muY, sigma1, sigma0, tmp);
      const x1X = tmp[0], x1Y = tmp[1];
      meanDisp += Math.hypot(x1X - zX, x1Y - zY);

      this._analyticPCMPhaseFlowInto(zX, zY, 1.0, 0.5, muX, muY, sigma1, sigma0, tmp);
      const ux2 = tmp[0], uy2 = tmp[1];
      this._analyticPCMPhaseFlowInto(ux2, uy2, 0.5, 0.0, muX, muY, sigma1, sigma0, tmp);
      const err12 = Math.hypot(x1X - tmp[0], x1Y - tmp[1]);
      if (err12 > max1vs2NfeErr) max1vs2NfeErr = err12;

      let px = zX, py = zY;
      for (let k = 4; k >= 1; k--) {
        this._analyticPCMPhaseFlowInto(px, py, k / 4, (k - 1) / 4, muX, muY, sigma1, sigma0, tmp);
        px = tmp[0];
        py = tmp[1];
      }
      const err14 = Math.hypot(x1X - px, x1Y - py);
      if (err14 > max1vs4PhaseErr) max1vs4PhaseErr = err14;

      let rx = zX, ry = zY;
      for (let k = 0; k < rkSteps; k++) {
        const tk = 1.0 + k * dt;
        this._analyticPCMPhaseFlowInto(rx, ry, tk, tk, muX, muY, sigma1, sigma0, tmp);
        const k1x = tmp[4], k1y = tmp[5];
        this._analyticPCMPhaseFlowInto(rx + 0.5 * dt * k1x, ry + 0.5 * dt * k1y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k2x = tmp[4], k2y = tmp[5];
        this._analyticPCMPhaseFlowInto(rx + 0.5 * dt * k2x, ry + 0.5 * dt * k2y, tk + 0.5 * dt, tk + 0.5 * dt, muX, muY, sigma1, sigma0, tmp);
        const k3x = tmp[4], k3y = tmp[5];
        const tEnd = Math.max(0.0, tk + dt);
        this._analyticPCMPhaseFlowInto(rx + dt * k3x, ry + dt * k3y, tEnd, tEnd, muX, muY, sigma1, sigma0, tmp);
        rx += (dt / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + tmp[4]);
        ry += (dt / 6.0) * (k1y + 2.0 * k2y + 2.0 * k3y + tmp[5]);
      }
      const errRk = Math.hypot(x1X - rx, x1Y - ry);
      if (errRk > max1vsRK4Err) max1vsRK4Err = errRk;

      this._analyticPCMPhaseFlowInto(x1X, x1Y, 0.0, 1.0, muX, muY, sigma1, sigma0, tmp);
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
      maxBoundaryTangentErr: Number(maxBoundaryTangentErr.toExponential(2)),
      maxPhaseConsErr: Number(maxPhaseConsErr.toExponential(2)),
      max1vs2NfeErr: Number(max1vs2NfeErr.toExponential(2)),
      max1vs4PhaseErr: Number(max1vs4PhaseErr.toExponential(2)),
      max1vsRK4Err: Number(max1vsRK4Err.toExponential(2)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(2)),
    };
  }

  solveMultiPhaseGMMAB(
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

    this.buildPhaseTrajectoryKnots(N, sigma0);

    for (let i = 0; i < M; i++) {
      this.testX0[i] = rng.nextNormal() * sigma0;
      this.testY0[i] = rng.nextNormal() * sigma0;
    }
    this.sampleTargetGMM(rng, M, this.gmmRefX, this.gmmRefY);

    const pA = this.pairTmpA;
    const pB = this.pairTmpB;
    const out = this.evalOut;
    const P = Math.min(200, M);
    let lPcmIntra = 0.0, lPcmEuler = 0.0, lPhaseCompPcm = 0.0, lPhaseCompICFM = 0.0;

    for (let i = 0; i < M; i++) {
      const zx = this.testX0[i], zy = this.testY0[i];
      this.samplePCMNFE(zx, zy, 1, N, h0, h1, ridge, pA);
      this.outPCM1X[i] = pA[0]; this.outPCM1Y[i] = pA[1];
      this.samplePCMNFE(zx, zy, 2, N, h0, h1, ridge, pA);
      this.outPCM2X[i] = pA[0]; this.outPCM2Y[i] = pA[1];
      this.samplePCMNFE(zx, zy, 4, N, h0, h1, ridge, pA);
      this.outPCM4X[i] = pA[0]; this.outPCM4Y[i] = pA[1];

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
        const tHi = 0.70, tMid = 0.58, tEdge = 0.50;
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

        this.evalPhasedConsistencyFast(px, py, tEdge, tHi, N, h0, h1, ridge, out);
        const b1x = out[0], b1y = out[1];
        this.evalPhasedConsistencyFast(mxOde, myOde, tEdge, tMid, N, h0, h1, ridge, out);
        lPcmIntra += (b1x - out[0]) ** 2 + (b1y - out[1]) ** 2;

        this.evalAnalyticalGMMVelocity(px, py, tHi, sigma0, pA);
        const eu1x = px - (tHi - tEdge) * pA[0], eu1y = py - (tHi - tEdge) * pA[1];
        this.evalAnalyticalGMMVelocity(mxOde, myOde, tMid, sigma0, pB);
        const eu2x = mxOde - (tMid - tEdge) * pB[0], eu2y = myOde - (tMid - tEdge) * pB[1];
        lPcmEuler += (eu1x - eu2x) ** 2 + (eu1y - eu2y) ** 2;

        this.evalPhasedConsistencyFast(px, py, 0.0, tHi, N, h0, h1, ridge, out);
        const dir0x = out[0], dir0y = out[1];
        this.evalPhasedConsistencyFast(px, py, 0.50, tHi, N, h0, h1, ridge, out);
        const e2x = out[0], e2y = out[1];
        this.evalPhasedConsistencyFast(e2x, e2y, 0.25, 0.50, N, h0, h1, ridge, out);
        const e1x = out[0], e1y = out[1];
        this.evalPhasedConsistencyFast(e1x, e1y, 0.0, 0.25, N, h0, h1, ridge, out);
        lPhaseCompPcm += (dir0x - out[0]) ** 2 + (dir0y - out[1]) ** 2;

        this.evalEmpiricalICFM(px, py, tHi, N, 0.24, 0.08, 0.025, pA);
        const icDir0x = px - tHi * pA[0], icDir0y = py - tHi * pA[1];
        const icE2x = px - (tHi - 0.50) * pA[0], icE2y = py - (tHi - 0.50) * pA[1];
        this.evalEmpiricalICFM(icE2x, icE2y, 0.50, N, 0.24, 0.08, 0.025, pB);
        const icE1x = icE2x - 0.25 * pB[0], icE1y = icE2y - 0.25 * pB[1];
        this.evalEmpiricalICFM(icE1x, icE1y, 0.25, N, 0.24, 0.08, 0.025, pB);
        const icHop0x = icE1x - 0.25 * pB[0], icHop0y = icE1y - 0.25 * pB[1];
        lPhaseCompICFM += (icDir0x - icHop0x) ** 2 + (icDir0y - icHop0y) ** 2;
      }
    }

    lPcmIntra /= P;
    lPcmEuler /= P;
    lPhaseCompPcm /= P;
    lPhaseCompICFM /= P;
    const intraGain = lPcmEuler / Math.max(1e-12, lPcmIntra);
    const phaseCompGain = lPhaseCompICFM / Math.max(1e-12, lPhaseCompPcm);

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2Pcm(xs, ys, M, this.gmmRefX, this.gmmRefY, M, 0.5);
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

    const rP1 = evalSet(this.outPCM1X, this.outPCM1Y);
    const rP2 = evalSet(this.outPCM2X, this.outPCM2Y);
    const rP4 = evalSet(this.outPCM4X, this.outPCM4Y);
    const rE1 = evalSet(this.outEU1X, this.outEU1Y);
    const rE2 = evalSet(this.outEU2X, this.outEU2Y);
    const rI1 = evalSet(this.outIC1X, this.outIC1Y);
    const rI2 = evalSet(this.outIC2X, this.outIC2Y);

    const hPrior = differentialEntropy2DPcm(this.testX0, this.testY0, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt1 = differentialEntropy2DPcm(this.outPCM1X, this.outPCM1Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt2 = differentialEntropy2DPcm(this.outPCM2X, this.outPCM2Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hEnt4 = differentialEntropy2DPcm(this.outPCM4X, this.outPCM4Y, M, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      batchSize: N,
      nParticles: M,
      pcmCapture1: Number(rP1.capturePct.toFixed(1)),
      pcmCapture2: Number(rP2.capturePct.toFixed(1)),
      pcmCapture4: Number(rP4.capturePct.toFixed(1)),
      eulerCapture1: Number(rE1.capturePct.toFixed(1)),
      eulerCapture2: Number(rE2.capturePct.toFixed(1)),
      indCapture1: Number(rI1.capturePct.toFixed(1)),
      indCapture2: Number(rI2.capturePct.toFixed(1)),
      pcmMMD2_1: Number(rP1.mmd2.toFixed(5)),
      pcmMMD2_2: Number(rP2.mmd2.toFixed(5)),
      pcmMMD2_4: Number(rP4.mmd2.toFixed(5)),
      eulerMMD2_1: Number(rE1.mmd2.toFixed(5)),
      indMMD2_1: Number(rI1.mmd2.toFixed(5)),
      mmdGain1VsEuler: Number((rE1.mmd2 / Math.max(1e-9, rP1.mmd2)).toFixed(2)),
      mmdGain1VsInd: Number((rI1.mmd2 / Math.max(1e-9, rP1.mmd2)).toFixed(2)),
      mmdGain2VsEuler: Number((rE2.mmd2 / Math.max(1e-9, rP2.mmd2)).toFixed(2)),
      mmdGain2VsInd: Number((rI2.mmd2 / Math.max(1e-9, rP2.mmd2)).toFixed(2)),
      lPcmIntra: Number(lPcmIntra.toFixed(6)),
      lPcmEuler: Number(lPcmEuler.toFixed(6)),
      intraGain: Number(intraGain.toFixed(2)),
      lPhaseCompPcm: Number(lPhaseCompPcm.toFixed(6)),
      lPhaseCompICFM: Number(lPhaseCompICFM.toFixed(6)),
      phaseCompGain: Number(phaseCompGain.toFixed(2)),
      empWeightsPCM1: rP1.empW,
      weightL1PCM1: Number(rP1.weightL1.toFixed(4)),
      weightL1PCM2: Number(rP2.weightL1.toFixed(4)),
      weightL1PCM4: Number(rP4.weightL1.toFixed(4)),
      deltaEntropyPCM1Bits: Number((hEnt1 - hPrior).toFixed(4)),
      deltaEntropyPCM2Bits: Number((hEnt2 - hPrior).toFixed(4)),
      deltaEntropyPCM4Bits: Number((hEnt4 - hPrior).toFixed(4)),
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
    this.buildPhaseTrajectoryKnots(N, 1.0);

    const out = this.evalOut;
    for (let w = 0; w < 1000; w++) {
      this.evalPhasedConsistencyFast(0.15, -0.25, 0.50, 0.70, N, 0.21, 0.044, 0.008, out);
    }

    let checksum = 0;
    const t0 = performance.now();
    for (let iter = 0; iter < iterations; iter++) {
      const px = ((iter & 63) - 32) * 0.04;
      const py = (((iter >>> 6) & 63) - 32) * 0.04;
      const ph = (iter & 3) + 1;
      const tEdge = (ph - 1) * 0.25;
      const tQ = tEdge + 0.05 + (((iter >>> 2) & 3) * 0.05);
      this.evalPhasedConsistencyFast(px, py, tEdge, tQ, N, 0.21, 0.044, 0.008, out);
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
 * Runtime cognitive module integrating Phased Consistency Models (PCM)
 * into Logic-Octopus with zero-allocation typed-array slabs and deterministic zero-fill teardown.
 */
export class PhasedConsistencyEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGPcm(2026753);
    this.solver = new FlatPhasedConsistencySolver(220, 1024, 8, 4);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastPCMCapture1 = 0.0;
    this.lastPCMCapture2 = 0.0;
    this.lastPCMCapture4 = 0.0;
    this.lastIntraGain = 0.0;
    this.lastPhaseCompGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  verifyGaussianPCMExact(opts = {}) {
    this.rng.reset(opts.seed ?? 2026753);
    const r = this.solver.solveGaussianPCMExact(
      this.rng,
      opts.muX ?? -1.5,
      opts.muY ?? 1.25,
      opts.sigma1 ?? 0.44,
      opts.sigma0 ?? DEFAULT_PCM_SPEC.sigma0,
      opts.probeCount ?? DEFAULT_PCM_SPEC.probeCount
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.probeCount;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.meanDisp;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  runMultiPhaseGMMAB(opts = {}) {
    this.rng.reset(opts.seed ?? 2026753);
    const r = this.solver.solveMultiPhaseGMMAB(
      this.rng,
      opts.batchSize ?? DEFAULT_PCM_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_PCM_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_PCM_SPEC.h0,
      opts.h1 ?? DEFAULT_PCM_SPEC.h1,
      opts.ridge ?? DEFAULT_PCM_SPEC.ridge,
      opts.sigma0 ?? DEFAULT_PCM_SPEC.sigma0
    );
    this.totalEvaluations++;
    this.lastPCMCapture1 = r.pcmCapture1;
    this.lastPCMCapture2 = r.pcmCapture2;
    this.lastPCMCapture4 = r.pcmCapture4;
    this.lastIntraGain = r.intraGain;
    this.lastPhaseCompGain = r.phaseCompGain;
    this.lastWeightL1 = r.weightL1PCM1;
    this.lastDeltaEntropyBits = r.deltaEntropyPCM4Bits;
    this.lastNormalizedEntropy = Number(
      Math.max(0.05, Math.min(0.92, 0.46 + r.deltaEntropyPCM4Bits * 0.14)).toFixed(4)
    );

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[3] = r.pcmCapture1;
    this.solver.metaScalars[4] = r.pcmCapture2;
    this.solver.metaScalars[5] = r.pcmCapture4;
    this.solver.metaScalars[6] = r.intraGain;
    this.solver.metaScalars[7] = r.phaseCompGain;
    this.solver.metaScalars[8] = r.deltaEntropyPCM2Bits;
    this.solver.metaScalars[9] = r.deltaEntropyPCM4Bits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Phased Consistency Model] 1-NFE=${r.pcmCapture1}% / 2-NFE=${r.pcmCapture2}% / 4-Phase=${r.pcmCapture4}% vs Euler1=${r.eulerCapture1}% & I-CFM1=${r.indCapture1}%, L_PCM=${r.lPcmIntra} vs ${r.lPcmEuler}, dH4=${r.deltaEntropyPCM4Bits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluatePhaseBoundaryGap(opts = {}) {
    return this.runMultiPhaseGMMAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validSched = new Float64Array([0.0, 0.25, 0.50, 0.75, 1.0]);
      const badOrderSched = new Float64Array([0.0, 0.60, 0.45, 0.75, 1.0]);
      const badEndSched = new Float64Array([0.0, 0.25, 0.50, 0.75, 1.15]);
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
        numPhases: 4,
        phaseIndex: 3,
        phaseSchedule: validSched,
        tTime: 0.70,
        sigma0: 1.0,
        bandwidth: 0.21,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 20; w++) validatePhasedConsistencySpec(probe);

      this.rng.reset(753999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2; probe.batchSize = 220; probe.nfe = 1;
        probe.numPhases = 4; probe.phaseIndex = 3;
        probe.phaseSchedule = validSched; probe.tTime = 0.70;
        probe.sigma0 = 1.0; probe.bandwidth = 0.21;
        probe.weights = validW; probe.variances = validVar; probe.probeState = validProbe;

        const rawVal = (this.rng.nextUniform() - 0.5) * 4.0;
        this.solver.testX0[i] = rawVal;

        const mode = i % 10;
        if (mode === 0) probe.dim = 0;
        else if (mode === 1) probe.batchSize = 2;
        else if (mode === 2) probe.numPhases = 1;
        else if (mode === 3) probe.phaseIndex = 5;
        else if (mode === 4) probe.phaseSchedule = badOrderSched;
        else if (mode === 5) probe.phaseSchedule = badEndSched;
        else if (mode === 6) probe.tTime = 0.92;
        else if (mode === 7) probe.sigma0 = -0.1;
        else if (mode === 8) probe.bandwidth = 0.0;
        else probe.probeState = i % 3 === 0 ? badProbe : (i % 3 === 1 ? (probe.weights = badW, validProbe) : (probe.variances = badVar, validProbe));

        const chk = validatePhasedConsistencySpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.0;
        } else {
          this.solver.probeArr[i] = rawVal;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DPcm(this.solver.probeArr, N, -2.5, 2.5, 20, this.solver.histScratch) -
        differentialEntropy1DPcm(this.solver.testX0, N, -2.5, 2.5, 20, this.solver.histScratch);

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

    const chk = validatePhasedConsistencySpec(opts);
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
    this.rng.reset(opts.seed ?? 7535000);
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
    this.lastPCMCapture1 = 0.0;
    this.lastPCMCapture2 = 0.0;
    this.lastPCMCapture4 = 0.0;
    this.lastIntraGain = 0.0;
    this.lastPhaseCompGain = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const phasedConsistencyEngine = new PhasedConsistencyEngine();
export const pcmEngine = phasedConsistencyEngine;
