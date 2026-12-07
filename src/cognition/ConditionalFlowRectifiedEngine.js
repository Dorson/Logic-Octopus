import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Optimal-Transport Conditional Flow Matching
 * (OT-CFM) and Iterative 2-Rectified Flow (ReFlow) trajectory verification.
 */
class DeterministicRNGCFM {
  constructor(seed = 2026743) {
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

export const DEFAULT_CFM_SPEC = Object.freeze({
  dim: 2,
  batchSize: 200,
  nfeLow: 2,
  nfeMid: 4,
  nParticlesAB: 1000,
  h0: 0.24,
  h1: 0.08,
  ridge: 0.025,
  gaussianBatch: 160,
});

const GMM_DEFAULT_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_DEFAULT_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_DEFAULT_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_DEFAULT_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant validator for Conditional Flow Matching & Rectified Flow:
 * rejects invalid dimension (<1 or >16), degenerate batchSize (<8 or >1024), invalid NFE (<1 or >4096),
 * interpolation time tEval outside [0,1], non-positive kernel bandwidth, collapsed priorStd,
 * negative/unnormalized mixture weights, collapsed target component variance (<=0), and NaN/Inf particle states.
 */
export function validateCFMSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, batchSize, nfe, tEval, bandwidth, priorStd, weights, variances, probeState } = spec;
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
  if (typeof bandwidth !== "number" || !Number.isFinite(bandwidth) || bandwidth <= 1e-6) {
    return { valid: false, reason: "non_positive_kernel_bandwidth" };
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

export function differentialEntropy2DCFM(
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

export function differentialEntropy1DCFM(vals, count, vMin = -1.0, vMax = 1.0, bins = 16, scratch = null) {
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

function computeRBFMMD2CFM(ax, ay, na, bx, by, nb, sigma = 0.5) {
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
 * Zero-allocation flat typed-array solver arena for Optimal-Transport Conditional Flow
 * Matching (OT-CFM) and 2-Rectified Flow (ReFlow) path straightening, featuring exact
 * O(N^3) bipartite 2-Wasserstein Hungarian matching, regularized 2D local-linear
 * conditional velocity regression, straightness defect evaluation, and deterministic zeroFill().
 */
export class FlatCFMRectifiedSolver {
  constructor(maxBatch = 200, maxParticles = 1024) {
    this.maxBatch = maxBatch;
    this.maxParticles = maxParticles;
    const n1 = maxBatch + 1;

    this.costMat = new Float64Array(maxBatch * maxBatch);
    this.hungU = new Float64Array(n1);
    this.hungV = new Float64Array(n1);
    this.hungMinV = new Float64Array(n1);
    this.hungP = new Int32Array(n1);
    this.hungWay = new Int32Array(n1);
    this.hungUsed = new Uint8Array(n1);
    this.assignRowToCol = new Int32Array(maxBatch);

    this.srcX = new Float64Array(maxBatch);
    this.srcY = new Float64Array(maxBatch);
    this.tgtX = new Float64Array(maxBatch);
    this.tgtY = new Float64Array(maxBatch);

    this.indZ0X = new Float64Array(maxBatch);
    this.indZ0Y = new Float64Array(maxBatch);
    this.indZ1X = new Float64Array(maxBatch);
    this.indZ1Y = new Float64Array(maxBatch);

    this.otZ0X = new Float64Array(maxBatch);
    this.otZ0Y = new Float64Array(maxBatch);
    this.otZ1X = new Float64Array(maxBatch);
    this.otZ1Y = new Float64Array(maxBatch);

    this.rfZ0X = new Float64Array(maxBatch);
    this.rfZ0Y = new Float64Array(maxBatch);
    this.rfZ1X = new Float64Array(maxBatch);
    this.rfZ1Y = new Float64Array(maxBatch);

    this.testX0 = new Float64Array(maxParticles);
    this.testY0 = new Float64Array(maxParticles);
    this.outIndX = new Float64Array(maxParticles);
    this.outIndY = new Float64Array(maxParticles);
    this.outOTX = new Float64Array(maxParticles);
    this.outOTY = new Float64Array(maxParticles);
    this.outRFX = new Float64Array(maxParticles);
    this.outRFY = new Float64Array(maxParticles);
    this.outMeanX = new Float64Array(maxParticles);
    this.outMeanY = new Float64Array(maxParticles);
    this.refX = new Float64Array(maxParticles);
    this.refY = new Float64Array(maxParticles);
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
    this.outVel = new Float64Array(2);
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
  }

  _initDefaultMixture() {
    this.modeX.set(GMM_DEFAULT_X);
    this.modeY.set(GMM_DEFAULT_Y);
    this.modeW.set(GMM_DEFAULT_W);
    this.modeVar.set(GMM_DEFAULT_VAR);
  }

  zeroFill() {
    this.costMat.fill(0.0);
    this.hungU.fill(0.0);
    this.hungV.fill(0.0);
    this.hungMinV.fill(0.0);
    this.hungP.fill(0);
    this.hungWay.fill(0);
    this.hungUsed.fill(0);
    this.assignRowToCol.fill(0);

    this.srcX.fill(0.0);
    this.srcY.fill(0.0);
    this.tgtX.fill(0.0);
    this.tgtY.fill(0.0);

    this.indZ0X.fill(0.0);
    this.indZ0Y.fill(0.0);
    this.indZ1X.fill(0.0);
    this.indZ1Y.fill(0.0);

    this.otZ0X.fill(0.0);
    this.otZ0Y.fill(0.0);
    this.otZ1X.fill(0.0);
    this.otZ1Y.fill(0.0);

    this.rfZ0X.fill(0.0);
    this.rfZ0Y.fill(0.0);
    this.rfZ1X.fill(0.0);
    this.rfZ1Y.fill(0.0);

    this.testX0.fill(0.0);
    this.testY0.fill(0.0);
    this.outIndX.fill(0.0);
    this.outIndY.fill(0.0);
    this.outOTX.fill(0.0);
    this.outOTY.fill(0.0);
    this.outRFX.fill(0.0);
    this.outRFY.fill(0.0);
    this.outMeanX.fill(0.0);
    this.outMeanY.fill(0.0);
    this.refX.fill(0.0);
    this.refY.fill(0.0);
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
    this.outVel.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.costMat);
    addArr(this.hungU);
    addArr(this.hungV);
    addArr(this.hungMinV);
    addArr(this.hungP);
    addArr(this.hungWay);
    addArr(this.hungUsed);
    addArr(this.assignRowToCol);
    addArr(this.srcX);
    addArr(this.srcY);
    addArr(this.tgtX);
    addArr(this.tgtY);
    addArr(this.indZ0X);
    addArr(this.indZ0Y);
    addArr(this.indZ1X);
    addArr(this.indZ1Y);
    addArr(this.otZ0X);
    addArr(this.otZ0Y);
    addArr(this.otZ1X);
    addArr(this.otZ1Y);
    addArr(this.rfZ0X);
    addArr(this.rfZ0Y);
    addArr(this.rfZ1X);
    addArr(this.rfZ1Y);
    addArr(this.testX0);
    addArr(this.testY0);
    addArr(this.outIndX);
    addArr(this.outIndY);
    addArr(this.outOTX);
    addArr(this.outOTY);
    addArr(this.outRFX);
    addArr(this.outRFY);
    addArr(this.outMeanX);
    addArr(this.outMeanY);
    addArr(this.refX);
    addArr(this.refY);
    addArr(this.probeArr);
    addArr(this.modeX);
    addArr(this.modeY);
    addArr(this.modeW);
    addArr(this.modeVar);
    addArr(this.mixLogs);
    addArr(this.mixVx);
    addArr(this.mixVy);
    addArr(this.modeHits);
    addArr(this.histScratch);
    addArr(this.outVel);
    addArr(this.metaScalars);
    addArr(this.metaInts);
    return sum;
  }

  /**
   * Exact O(N^3) bipartite 2-Wasserstein Hungarian matching in flat typed arrays.
   */
  solveExactOTAssignment(N) {
    for (let i = 0; i < N; i++) {
      const sx = this.srcX[i], sy = this.srcY[i];
      const base = i * N;
      for (let j = 0; j < N; j++) {
        const dx = sx - this.tgtX[j];
        const dy = sy - this.tgtY[j];
        this.costMat[base + j] = dx * dx + dy * dy;
      }
    }

    this.hungU.fill(0.0, 0, N + 1);
    this.hungV.fill(0.0, 0, N + 1);
    this.hungP.fill(0, 0, N + 1);
    this.hungWay.fill(0, 0, N + 1);

    for (let i = 1; i <= N; i++) {
      this.hungP[0] = i;
      let j0 = 0;
      this.hungMinV.fill(1e30, 0, N + 1);
      this.hungUsed.fill(0, 0, N + 1);
      do {
        this.hungUsed[j0] = 1;
        const i0 = this.hungP[j0];
        let delta = 1e30;
        let j1 = 0;
        const i0Base = (i0 - 1) * N;
        for (let j = 1; j <= N; j++) {
          if (this.hungUsed[j] === 0) {
            const cur = this.costMat[i0Base + (j - 1)] - this.hungU[i0] - this.hungV[j];
            if (cur < this.hungMinV[j]) {
              this.hungMinV[j] = cur;
              this.hungWay[j] = j0;
            }
            if (this.hungMinV[j] < delta) {
              delta = this.hungMinV[j];
              j1 = j;
            }
          }
        }
        for (let j = 0; j <= N; j++) {
          if (this.hungUsed[j] === 1) {
            this.hungU[this.hungP[j]] += delta;
            this.hungV[j] -= delta;
          } else {
            this.hungMinV[j] -= delta;
          }
        }
        j0 = j1;
      } while (this.hungP[j0] !== 0);

      do {
        const j1 = this.hungWay[j0];
        this.hungP[j0] = this.hungP[j1];
        j0 = j1;
      } while (j0 !== 0);
    }

    let totalCost = 0.0;
    for (let j = 1; j <= N; j++) {
      const row = this.hungP[j] - 1;
      const col = j - 1;
      this.assignRowToCol[row] = col;
      totalCost += this.costMat[row * N + col];
    }
    return totalCost / N;
  }

  sampleTargetGMM(rng, count, xs, ys) {
    this._initDefaultMixture();
    for (let i = 0; i < count; i++) {
      const u = rng.nextUniform();
      let cdf = 0.0;
      let m = 0;
      for (let k = 0; k < 4; k++) {
        cdf += this.modeW[k];
        if (u <= cdf || k === 3) {
          m = k;
          break;
        }
      }
      const std = Math.sqrt(this.modeVar[m]);
      xs[i] = this.modeX[m] + std * rng.nextNormal();
      ys[i] = this.modeY[m] + std * rng.nextNormal();
    }
  }

  evalConditionalVelocity(z0x, z0y, z1x, z1y, N, x, y, t, h0 = 0.24, h1 = 0.08, out = this.outVel) {
    const omt = 1.0 - t;
    const ht = Math.max(0.06, omt * h0 + t * h1);
    const inv2h2 = 1.0 / (2.0 * ht * ht);
    let maxLog = -Infinity;
    for (let j = 0; j < N; j++) {
      const ztx = omt * z0x[j] + t * z1x[j];
      const zty = omt * z0y[j] + t * z1y[j];
      const dx = x - ztx;
      const dy = y - zty;
      const lw = -(dx * dx + dy * dy) * inv2h2;
      if (lw > maxLog) maxLog = lw;
    }

    let wSum = 0.0;
    let mx = 0.0, my = 0.0, mux = 0.0, muy = 0.0;
    for (let j = 0; j < N; j++) {
      const ztx = omt * z0x[j] + t * z1x[j];
      const zty = omt * z0y[j] + t * z1y[j];
      const dx = x - ztx;
      const dy = y - zty;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2 - maxLog);
      wSum += w;
      mx += w * ztx;
      my += w * zty;
      mux += w * (z1x[j] - z0x[j]);
      muy += w * (z1y[j] - z0y[j]);
    }
    if (wSum <= 1e-30) {
      out[0] = 0.0;
      out[1] = 0.0;
      return;
    }
    const invW = 1.0 / wSum;
    mx *= invW;
    my *= invW;
    mux *= invW;
    muy *= invW;

    let cxx = 0.0, cxy = 0.0, cyy = 0.0;
    let rxx = 0.0, rxy = 0.0, ryx = 0.0, ryy = 0.0;
    for (let j = 0; j < N; j++) {
      const ztx = omt * z0x[j] + t * z1x[j];
      const zty = omt * z0y[j] + t * z1y[j];
      const dx = x - ztx;
      const dy = y - zty;
      const w = Math.exp(-(dx * dx + dy * dy) * inv2h2 - maxLog) * invW;
      const dzx = ztx - mx;
      const dzy = zty - my;
      const dux = (z1x[j] - z0x[j]) - mux;
      const duy = (z1y[j] - z0y[j]) - muy;
      cxx += w * dzx * dzx;
      cxy += w * dzx * dzy;
      cyy += w * dzy * dzy;
      rxx += w * dux * dzx;
      rxy += w * dux * dzy;
      ryx += w * duy * dzx;
      ryy += w * duy * dzy;
    }

    const ridge = DEFAULT_CFM_SPEC.ridge;
    cxx += ridge;
    cyy += ridge;
    const det = cxx * cyy - cxy * cxy;
    if (Math.abs(det) <= 1e-18) {
      out[0] = mux;
      out[1] = muy;
      return;
    }
    const invDet = 1.0 / det;
    const ixx = cyy * invDet;
    const ixy = -cxy * invDet;
    const iyy = cxx * invDet;

    const jxx = rxx * ixx + rxy * ixy;
    const jxy = rxx * ixy + rxy * iyy;
    const jyx = ryx * ixx + ryy * ixy;
    const jyy = ryx * ixy + ryy * iyy;

    const ex = x - mx;
    const ey = y - my;
    out[0] = mux + jxx * ex + jxy * ey;
    out[1] = muy + jyx * ex + jyy * ey;
  }

  evalMixtureConditionalVelocity(x, y, t, modeOT, out = this.outVel) {
    const omt = 1.0 - t;
    let maxLog = -Infinity;
    for (let k = 0; k < 4; k++) {
      const mx = t * this.modeX[k];
      const my = t * this.modeY[k];
      const sig1 = Math.sqrt(this.modeVar[k]);
      let varT, coeff;
      if (modeOT) {
        const st = Math.max(1e-4, omt + t * sig1);
        varT = st * st;
        coeff = (sig1 - 1.0) / st;
      } else {
        varT = Math.max(1e-6, omt * omt + t * t * this.modeVar[k]);
        coeff = (t * this.modeVar[k] - omt) / varT;
      }
      const dx = x - mx;
      const dy = y - my;
      const lk = Math.log(this.modeW[k]) - Math.log(varT) - 0.5 * (dx * dx + dy * dy) / varT;
      this.mixLogs[k] = lk;
      if (lk > maxLog) maxLog = lk;
      this.mixVx[k] = coeff * dx + this.modeX[k];
      this.mixVy[k] = coeff * dy + this.modeY[k];
    }
    let wSum = 0.0, vx = 0.0, vy = 0.0;
    for (let k = 0; k < 4; k++) {
      const w = Math.exp(this.mixLogs[k] - maxLog);
      wSum += w;
      vx += w * this.mixVx[k];
      vy += w * this.mixVy[k];
    }
    out[0] = vx / wSum;
    out[1] = vy / wSum;
  }

  integrateEuler(z0x, z0y, z1x, z1y, N, x0, y0, outX, outY, M, nfe, h0, h1) {
    const dt = 1.0 / nfe;
    const vel = this.outVel;
    for (let i = 0; i < M; i++) {
      let x = x0[i];
      let y = y0[i];
      for (let s = 0; s < nfe; s++) {
        const t = s * dt;
        this.evalConditionalVelocity(z0x, z0y, z1x, z1y, N, x, y, t, h0, h1, vel);
        x += dt * vel[0];
        y += dt * vel[1];
      }
      outX[i] = x;
      outY[i] = y;
    }
  }

  measureStraightnessDefect(z0x, z0y, z1x, z1y, N, h0, h1) {
    const K = 10;
    const vel = this.outVel;
    let totalSq = 0.0;
    for (let k = 0; k < K; k++) {
      const t = (k + 0.5) / K;
      const omt = 1.0 - t;
      for (let i = 0; i < N; i++) {
        const ztx = omt * z0x[i] + t * z1x[i];
        const zty = omt * z0y[i] + t * z1y[i];
        this.evalConditionalVelocity(z0x, z0y, z1x, z1y, N, ztx, zty, t, h0, h1, vel);
        const rx = (z1x[i] - z0x[i]) - vel[0];
        const ry = (z1y[i] - z0y[i]) - vel[1];
        totalSq += rx * rx + ry * ry;
      }
    }
    return totalSq / (K * N);
  }

  solveGaussianBridgeParity(rng, mu1X = 1.6, mu1Y = -1.1, sig1 = 0.4, N = DEFAULT_CFM_SPEC.gaussianBatch, nGen = 800) {
    const batch = Math.min(this.maxBatch, N | 0);
    for (let i = 0; i < batch; i++) {
      this.srcX[i] = rng.nextNormal();
      this.srcY[i] = rng.nextNormal();
      this.tgtX[i] = mu1X + sig1 * rng.nextNormal();
      this.tgtY[i] = mu1Y + sig1 * rng.nextNormal();
    }

    let indCost = 0.0;
    for (let i = 0; i < batch; i++) {
      const dx = this.srcX[i] - this.tgtX[i];
      const dy = this.srcY[i] - this.tgtY[i];
      indCost += dx * dx + dy * dy;
    }
    indCost /= batch;

    const otCost = this.solveExactOTAssignment(batch);
    for (let i = 0; i < batch; i++) {
      const c = this.assignRowToCol[i];
      this.indZ0X[i] = this.srcX[i];
      this.indZ0Y[i] = this.srcY[i];
      this.indZ1X[i] = this.tgtX[i];
      this.indZ1Y[i] = this.tgtY[i];

      this.otZ0X[i] = this.srcX[i];
      this.otZ0Y[i] = this.srcY[i];
      this.otZ1X[i] = this.tgtX[c];
      this.otZ1Y[i] = this.tgtY[c];
    }

    let sumX = 0.0, sumY = 0.0, sumX2 = 0.0, sumY2 = 0.0;
    let maxRoundTripErr = 0.0;
    let sumVelMSE = 0.0;
    const K = 8;
    const dt = 1.0 / K;
    for (let i = 0; i < nGen; i++) {
      const x0 = rng.nextNormal();
      const y0 = rng.nextNormal();
      let x = x0, y = y0;
      for (let s = 0; s < K; s++) {
        const t = s * dt;
        const denom = (1.0 - t) + t * sig1;
        const vx = (mu1X + (sig1 - 1.0) * x) / denom;
        const vy = (mu1Y + (sig1 - 1.0) * y) / denom;
        const exactVelX = mu1X + (sig1 - 1.0) * x0;
        const exactVelY = mu1Y + (sig1 - 1.0) * y0;
        sumVelMSE += (vx - exactVelX) ** 2 + (vy - exactVelY) ** 2;
        x += dt * vx;
        y += dt * vy;
      }
      sumX += x;
      sumY += y;
      sumX2 += x * x;
      sumY2 += y * y;

      let bx = x, by = y;
      for (let s = K - 1; s >= 0; s--) {
        const t = (s + 1) * dt;
        const denom = (1.0 - t) + t * sig1;
        const vx = (mu1X + (sig1 - 1.0) * bx) / denom;
        const vy = (mu1Y + (sig1 - 1.0) * by) / denom;
        bx -= dt * vx;
        by -= dt * vy;
      }
      const rt = Math.hypot(bx - x0, by - y0);
      if (rt > maxRoundTripErr) maxRoundTripErr = rt;
    }

    const estMeanX = sumX / nGen;
    const estMeanY = sumY / nGen;
    const estVarPerAxis = 0.5 * ((sumX2 / nGen - estMeanX * estMeanX) + (sumY2 / nGen - estMeanY * estMeanY));
    const exactVarPerAxis = sig1 * sig1;
    const meanErr = Math.hypot(estMeanX - mu1X, estMeanY - mu1Y);
    const varErr = Math.abs(estVarPerAxis - exactVarPerAxis);

    const straightInd = this.measureStraightnessDefect(this.indZ0X, this.indZ0Y, this.indZ1X, this.indZ1Y, batch, 0.24, 0.08);
    const straightOT = this.measureStraightnessDefect(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, batch, 0.24, 0.08);
    const muSq = mu1X * mu1X + mu1Y * mu1Y;
    const centeredGain = (indCost - muSq) / Math.max(1e-9, otCost - muSq);

    return {
      batchSize: batch,
      nGen,
      estMeanX: Number(estMeanX.toFixed(4)),
      estMeanY: Number(estMeanY.toFixed(4)),
      meanErr: Number(meanErr.toFixed(4)),
      estVarPerAxis: Number(estVarPerAxis.toFixed(5)),
      exactVarPerAxis: Number(exactVarPerAxis.toFixed(5)),
      varErr: Number(varErr.toFixed(5)),
      velMSE: Number((sumVelMSE / (nGen * K)).toExponential(3)),
      maxRoundTripErr: Number(maxRoundTripErr.toExponential(3)),
      indW2: Number(indCost.toFixed(4)),
      otW2: Number(otCost.toFixed(4)),
      w2Gain: Number((indCost / Math.max(1e-12, otCost)).toFixed(2)),
      centeredGain: Number(centeredGain.toFixed(2)),
      straightInd: Number(straightInd.toFixed(4)),
      straightOT: Number(straightOT.toFixed(4)),
      straightGain: Number((straightInd / Math.max(1e-9, straightOT)).toFixed(2)),
    };
  }

  solveLowNFEFlowAB(rng, N = DEFAULT_CFM_SPEC.batchSize, M = DEFAULT_CFM_SPEC.nParticlesAB, h0 = DEFAULT_CFM_SPEC.h0, h1 = DEFAULT_CFM_SPEC.h1) {
    const batch = Math.min(this.maxBatch, N | 0);
    const mCount = Math.min(this.maxParticles, M | 0);
    this._initDefaultMixture();

    for (let i = 0; i < batch; i++) {
      this.srcX[i] = rng.nextNormal();
      this.srcY[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, batch, this.tgtX, this.tgtY);

    let indW2 = 0.0;
    for (let i = 0; i < batch; i++) {
      this.indZ0X[i] = this.srcX[i];
      this.indZ0Y[i] = this.srcY[i];
      this.indZ1X[i] = this.tgtX[i];
      this.indZ1Y[i] = this.tgtY[i];
      const dx = this.srcX[i] - this.tgtX[i];
      const dy = this.srcY[i] - this.tgtY[i];
      indW2 += dx * dx + dy * dy;
    }
    indW2 /= batch;

    const otW2 = this.solveExactOTAssignment(batch);
    for (let i = 0; i < batch; i++) {
      const c = this.assignRowToCol[i];
      this.otZ0X[i] = this.srcX[i];
      this.otZ0Y[i] = this.srcY[i];
      this.otZ1X[i] = this.tgtX[c];
      this.otZ1Y[i] = this.tgtY[c];
    }

    // 2-Rectified Flow causal distillation via 32-step Heun on exact marginal I-CFM
    for (let i = 0; i < batch; i++) {
      this.rfZ0X[i] = rng.nextNormal();
      this.rfZ0Y[i] = rng.nextNormal();
      let x = this.rfZ0X[i], y = this.rfZ0Y[i];
      const steps = 32;
      const dt = 1.0 / steps;
      for (let s = 0; s < steps; s++) {
        this.evalMixtureConditionalVelocity(x, y, s * dt, false, this.outVel);
        const vx1 = this.outVel[0], vy1 = this.outVel[1];
        this.evalMixtureConditionalVelocity(x + dt * vx1, y + dt * vy1, (s + 1) * dt, false, this.outVel);
        x += 0.5 * dt * (vx1 + this.outVel[0]);
        y += 0.5 * dt * (vy1 + this.outVel[1]);
      }
      this.rfZ1X[i] = x;
      this.rfZ1Y[i] = y;
    }

    const straightInd = this.measureStraightnessDefect(this.indZ0X, this.indZ0Y, this.indZ1X, this.indZ1Y, batch, h0, h1);
    const straightOT = this.measureStraightnessDefect(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, batch, h0, h1);
    const straightReFlow = this.measureStraightnessDefect(this.rfZ0X, this.rfZ0Y, this.rfZ1X, this.rfZ1Y, batch, h0, h1);

    for (let i = 0; i < mCount; i++) {
      this.testX0[i] = rng.nextNormal();
      this.testY0[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, mCount, this.refX, this.refY);

    let meanTgtX = 0.0, meanTgtY = 0.0;
    for (let i = 0; i < batch; i++) {
      meanTgtX += this.tgtX[i];
      meanTgtY += this.tgtY[i];
    }
    meanTgtX /= batch;
    meanTgtY /= batch;
    for (let i = 0; i < mCount; i++) {
      this.outMeanX[i] = meanTgtX;
      this.outMeanY[i] = meanTgtY;
    }

    const evalSet = (xs, ys) => {
      const mmd2 = computeRBFMMD2CFM(xs, ys, mCount, this.refX, this.refY, mCount, 0.5);
      this.modeHits.fill(0);
      let captured = 0;
      for (let i = 0; i < mCount; i++) {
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
      const capturePct = (captured / mCount) * 100.0;
      let weightL1 = 0.0;
      const empW = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const w = captured > 0 ? this.modeHits[k] / captured : 0.0;
        empW[k] = Number(w.toFixed(3));
        weightL1 += Math.abs(w - this.modeW[k]);
      }
      return { mmd2, capturePct, weightL1, empW };
    };

    // Equal-compute 2-NFE (2 Euler steps)
    this.integrateEuler(this.indZ0X, this.indZ0Y, this.indZ1X, this.indZ1Y, batch, this.testX0, this.testY0, this.outIndX, this.outIndY, mCount, 2, h0, h1);
    this.integrateEuler(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, batch, this.testX0, this.testY0, this.outOTX, this.outOTY, mCount, 2, h0, h1);
    this.integrateEuler(this.rfZ0X, this.rfZ0Y, this.rfZ1X, this.rfZ1Y, batch, this.testX0, this.testY0, this.outRFX, this.outRFY, mCount, 2, h0, h1);
    const resInd2 = evalSet(this.outIndX, this.outIndY);
    const resOT2 = evalSet(this.outOTX, this.outOTY);
    const resRF2 = evalSet(this.outRFX, this.outRFY);
    const resMean = evalSet(this.outMeanX, this.outMeanY);

    // 4-NFE A/B + entropy contraction
    this.integrateEuler(this.indZ0X, this.indZ0Y, this.indZ1X, this.indZ1Y, batch, this.testX0, this.testY0, this.outIndX, this.outIndY, mCount, 4, h0, h1);
    this.integrateEuler(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, batch, this.testX0, this.testY0, this.outOTX, this.outOTY, mCount, 4, h0, h1);
    this.integrateEuler(this.rfZ0X, this.rfZ0Y, this.rfZ1X, this.rfZ1Y, batch, this.testX0, this.testY0, this.outRFX, this.outRFY, mCount, 4, h0, h1);
    const resInd4 = evalSet(this.outIndX, this.outIndY);
    const resOT4 = evalSet(this.outOTX, this.outOTY);
    const resRF4 = evalSet(this.outRFX, this.outRFY);

    const hPrior = differentialEntropy2DCFM(this.testX0, this.testY0, mCount, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hOT4 = differentialEntropy2DCFM(this.outOTX, this.outOTY, mCount, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);
    const hRF4 = differentialEntropy2DCFM(this.outRFX, this.outRFY, mCount, -2.8, 2.8, -2.8, 2.8, 14, this.histScratch);

    return {
      nfe: 2,
      nParticles: mCount,
      batchSize: batch,
      indW2: Number(indW2.toFixed(4)),
      otW2: Number(otW2.toFixed(4)),
      w2CostGain: Number((indW2 / Math.max(1e-9, otW2)).toFixed(2)),
      straightInd: Number(straightInd.toFixed(4)),
      straightOT: Number(straightOT.toFixed(4)),
      straightReFlow: Number(straightReFlow.toFixed(4)),
      straightGainOT: Number((straightInd / Math.max(1e-9, straightOT)).toFixed(2)),
      straightGainRF: Number((straightInd / Math.max(1e-9, straightReFlow)).toFixed(2)),
      rfCapture2: Number(resRF2.capturePct.toFixed(1)),
      otCapture2: Number(resOT2.capturePct.toFixed(1)),
      indCapture2: Number(resInd2.capturePct.toFixed(1)),
      meanCapture1: Number(resMean.capturePct.toFixed(1)),
      rfMMD2: Number(resRF2.mmd2.toFixed(5)),
      otMMD2: Number(resOT2.mmd2.toFixed(5)),
      indMMD2: Number(resInd2.mmd2.toFixed(5)),
      mmdGain2RFvsInd: Number((resInd2.mmd2 / Math.max(1e-9, resRF2.mmd2)).toFixed(2)),
      mmdGain2OTvsInd: Number((resInd2.mmd2 / Math.max(1e-9, resOT2.mmd2)).toFixed(2)),
      weightL1RF2: Number(resRF2.weightL1.toFixed(4)),
      empWeightsRF2: resRF2.empW,
      rfCapture4: Number(resRF4.capturePct.toFixed(1)),
      otCapture4: Number(resOT4.capturePct.toFixed(1)),
      indCapture4: Number(resInd4.capturePct.toFixed(1)),
      rfMMD4: Number(resRF4.mmd2.toFixed(5)),
      otMMD4: Number(resOT4.mmd2.toFixed(5)),
      indMMD4: Number(resInd4.mmd2.toFixed(5)),
      deltaEntropyOTBits: Number((hOT4 - hPrior).toFixed(4)),
      deltaEntropyRFBits: Number((hRF4 - hPrior).toFixed(4)),
    };
  }

  benchmarkSpeed50k(rng) {
    const N = 160;
    for (let i = 0; i < N; i++) {
      this.srcX[i] = rng.nextNormal();
      this.srcY[i] = rng.nextNormal();
    }
    this.sampleTargetGMM(rng, N, this.tgtX, this.tgtY);
    this.solveExactOTAssignment(N);
    for (let i = 0; i < N; i++) {
      const c = this.assignRowToCol[i];
      this.otZ0X[i] = this.srcX[i];
      this.otZ0Y[i] = this.srcY[i];
      this.otZ1X[i] = this.tgtX[c];
      this.otZ1Y[i] = this.tgtY[c];
    }

    const vel = this.outVel;
    const h0 = DEFAULT_CFM_SPEC.h0;
    const h1 = DEFAULT_CFM_SPEC.h1;
    for (let w = 0; w < 2000; w++) {
      this.evalConditionalVelocity(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, 48, 0.2, -0.3, 0.5, h0, h1, vel);
    }

    const ITERS = 50000;
    let checksum = 0;
    const t0 = performance.now();
    for (let k = 0; k < ITERS; k++) {
      const t = 0.05 + (k % 90) / 100.0;
      const x = -1.6 + ((k * 37) % 320) / 100.0;
      const y = -1.5 + ((k * 53) % 300) / 100.0;
      this.evalConditionalVelocity(this.otZ0X, this.otZ0Y, this.otZ1X, this.otZ1Y, 32, x, y, t, h0, h1, vel);
      checksum = (checksum + ((Math.abs(vel[0] + vel[1]) * 100.0) | 0)) | 0;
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
 * Runtime cognitive module integrating Optimal-Transport Conditional Flow Matching (OT-CFM)
 * & 2-Rectified Flow (ReFlow) path straightening into Logic-Octopus with zero-allocation slabs
 * and deterministic zero-fill teardown.
 */
export class ConditionalFlowRectifiedEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGCFM(2026743);
    this.solver = new FlatCFMRectifiedSolver(200, 1024);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastStraightnessGain = 0.0;
    this.lastRFCapture2 = 0.0;
    this.lastMMDGain2 = 0.0;
    this.lastWeightL1 = 0.0;
  }

  evaluateGaussianBridgeParity(opts = {}) {
    this.rng.reset(opts.seed ?? 743101);
    const r = this.solver.solveGaussianBridgeParity(
      this.rng,
      opts.mu1X ?? 1.6,
      opts.mu1Y ?? -1.1,
      opts.sig1 ?? 0.4,
      opts.batchSize ?? DEFAULT_CFM_SPEC.gaussianBatch,
      opts.nGen ?? 800
    );
    this.totalEvaluations++;
    this.solver.metaInts[0] = r.batchSize;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.meanErr;
    this.solver.metaScalars[1] = r.varErr;
    this.solver.metaScalars[2] = r.otW2;
    this.solver.metaScalars[3] = r.w2Gain;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateLowNFEFlowAB(opts = {}) {
    this.rng.reset(opts.seed ?? 7432026);
    const r = this.solver.solveLowNFEFlowAB(
      this.rng,
      opts.batchSize ?? DEFAULT_CFM_SPEC.batchSize,
      opts.nParticles ?? DEFAULT_CFM_SPEC.nParticlesAB,
      opts.h0 ?? DEFAULT_CFM_SPEC.h0,
      opts.h1 ?? DEFAULT_CFM_SPEC.h1
    );
    this.totalEvaluations++;
    this.lastStraightnessGain = r.straightGainRF;
    this.lastRFCapture2 = r.rfCapture2;
    this.lastMMDGain2 = r.mmdGain2RFvsInd;
    this.lastWeightL1 = r.weightL1RF2;
    this.lastDeltaEntropyBits = r.deltaEntropyRFBits;
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + r.deltaEntropyRFBits * 0.22)).toFixed(4));

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[4] = r.rfCapture2;
    this.solver.metaScalars[5] = r.mmdGain2RFvsInd;
    this.solver.metaScalars[6] = r.straightGainRF;
    this.solver.metaScalars[7] = r.deltaEntropyRFBits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[OT-CFM ReFlow] 2-NFE Capture: ReFlow=${r.rfCapture2}% / OT=${r.otCapture2}% vs Ind=${r.indCapture2}%, MMD2Gain=${r.mmdGain2RFvsInd}x, Straight=${r.straightGainRF}x, dH=${r.deltaEntropyRFBits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateStraightnessReflow(opts = {}) {
    return this.evaluateLowNFEFlowAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const badNegW = new Float64Array([0.45, -0.1, 0.4, 0.25]);
      const unnormW = new Float64Array([0.5, 0.5, 0.5, 0.5]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const collapsedVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.2, -0.4]);
      const nanProbe = new Float64Array([0.2, Number.NaN]);
      const probe = {
        dim: 2,
        batchSize: 200,
        nfe: 2,
        tEval: 0.5,
        bandwidth: 0.24,
        priorStd: 1.0,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validateCFMSpec(probe);

      this.rng.reset(743999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.batchSize = 200;
        probe.nfe = 2;
        probe.tEval = 0.5;
        probe.bandwidth = 0.24;
        probe.priorStd = 1.0;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;
        this.solver.srcX[i % 200] = (i % 5) * 0.4 - 0.8;
        this.solver.testX0[i] = (i % 5) * 0.4 - 0.8;

        if (i % 5 === 0) probe.tEval = i % 10 === 0 ? -0.05 : 1.25;
        else if (i % 5 === 1) probe.bandwidth = 0.0;
        else if (i % 5 === 2) probe.batchSize = 4;
        else if (i % 5 === 3) probe.variances = collapsedVar;
        else {
          if (i % 15 === 4) probe.weights = badNegW;
          else if (i % 15 === 9) probe.weights = unnormW;
          else probe.probeState = nanProbe;
        }

        const chk = validateCFMSpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.probeArr[i] = this.solver.testX0[i];
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DCFM(this.solver.probeArr, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropy1DCFM(this.solver.testX0, N, -1.0, 1.0, 16, this.solver.histScratch);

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

    const chk = validateCFMSpec(opts);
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
    this.rng.reset(7435000);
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
    this.lastStraightnessGain = 0.0;
    this.lastRFCapture2 = 0.0;
    this.lastMMDGain2 = 0.0;
    this.lastWeightL1 = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const conditionalFlowRectifiedEngine = new ConditionalFlowRectifiedEngine();
export const cfmEngine = conditionalFlowRectifiedEngine;
