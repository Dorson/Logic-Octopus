import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Probability Flow ODE & Reverse-Time
 * Score Matching sampling and ensemble verification.
 */
class DeterministicRNGPFODE {
  constructor(seed = 2026742) {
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

export const DEFAULT_PFODE_SPEC = Object.freeze({
  dim: 2,
  betaMin: 0.1,
  betaMax: 20.0,
  betaMaxGaussian: 14.0,
  nStepsGaussian: 128,
  heunStepsAB: 8,
  nParticlesAB: 1000,
});

const GAUSS_PROBE_X = new Float64Array([1.25, 0.65, 1.85, 0.10, 2.10]);
const GAUSS_PROBE_Y = new Float64Array([-0.85, -0.25, -1.35, 0.40, -0.50]);
const GMM_DEFAULT_X = new Float64Array([-1.4, 1.4, 1.1, -1.1]);
const GMM_DEFAULT_Y = new Float64Array([-0.9, -0.8, 1.3, 1.3]);
const GMM_DEFAULT_W = new Float64Array([0.35, 0.25, 0.25, 0.15]);
const GMM_DEFAULT_VAR = new Float64Array([0.05, 0.05, 0.05, 0.05]);

/**
 * Pre-solve structural invariant gate for Probability Flow ODE & Reverse Score Matching:
 * rejects invalid dimension (<1 or >16), non-positive betaMin, inverted beta schedule
 * (betaMax < betaMin), insufficient ODE steps (<4 or >4096), negative/unnormalized
 * mixture weights, collapsed component variances (<=0), and NaN/Inf particle states.
 */
export function validatePFODESpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { dim, betaMin, betaMax, nSteps, weights, variances, probeState } = spec;
  if (!Number.isInteger(dim) || dim < 1 || dim > 16) {
    return { valid: false, reason: "invalid_dimension" };
  }
  if (typeof betaMin !== "number" || !Number.isFinite(betaMin) || betaMin <= 1e-7) {
    return { valid: false, reason: "non_positive_betaMin" };
  }
  if (typeof betaMax !== "number" || !Number.isFinite(betaMax) || betaMax < betaMin) {
    return { valid: false, reason: "inverted_beta_schedule" };
  }
  if (!Number.isInteger(nSteps) || nSteps < 4 || nSteps > 4096) {
    return { valid: false, reason: "insufficient_ode_steps" };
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
    for (let d = 0; d < probeState.length; d++) {
      if (!Number.isFinite(probeState[d])) {
        return { valid: false, reason: "non_finite_particle_state" };
      }
    }
  }
  return { valid: true, reason: "ok" };
}

export function differentialEntropy2DPFODE(
  xs,
  ys,
  count,
  xMin = -2.6,
  xMax = 2.6,
  yMin = -2.6,
  yMax = 2.6,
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

export function differentialEntropy1DPFODE(vals, count, vMin = -1.0, vMax = 1.0, bins = 16, scratch = null) {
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

/**
 * Zero-allocation flat typed-array Probability Flow ODE & Reverse-Time Score
 * Matching solver arena with exact analytical Jacobian trace divergence,
 * 2nd-order RK2-Heun integration on density-matched polynomial grid t(u)=u^1.5,
 * Tweedie denoising verification, and deterministic zero-fill teardown.
 */
export class FlatPFODEScoreSolver {
  constructor(maxModes = 8, maxParticles = 1024) {
    this.maxModes = maxModes;
    this.maxParticles = maxParticles;

    this.modeX = new Float64Array(maxModes);
    this.modeY = new Float64Array(maxModes);
    this.modeW = new Float64Array(maxModes);
    this.modeLogW = new Float64Array(maxModes);
    this.modeVar = new Float64Array(maxModes);
    this.logScratch = new Float64Array(maxModes);
    this.respScratch = new Float64Array(maxModes);

    this.priorX = new Float64Array(maxParticles);
    this.priorY = new Float64Array(maxParticles);
    this.odeX = new Float64Array(maxParticles);
    this.odeY = new Float64Array(maxParticles);
    this.sdeX = new Float64Array(maxParticles);
    this.sdeY = new Float64Array(maxParticles);
    this.twX = new Float64Array(maxParticles);
    this.twY = new Float64Array(maxParticles);
    this.refX = new Float64Array(maxParticles);
    this.refY = new Float64Array(maxParticles);
    this.probeArr = new Float64Array(maxParticles);

    this.modeHits = new Int32Array(maxModes);
    this.sdeModeHits = new Int32Array(maxModes);
    this.empWeights = new Float64Array(maxModes);
    this.histScratch = new Int32Array(256);
    this.outVec = new Float64Array(4); // [sx, sy, divS, logPt]
    this.odeResult = new Float64Array(3); // [x, y, divAccum]
    this.metaScalars = new Float64Array(16);
    this.metaInts = new Int32Array(8);
    this._mixtureReady = false;
    this._lastNModes = 0;
  }

  zeroFill() {
    this.modeX.fill(0.0);
    this.modeY.fill(0.0);
    this.modeW.fill(0.0);
    this.modeLogW.fill(0.0);
    this.modeVar.fill(0.0);
    this.logScratch.fill(0.0);
    this.respScratch.fill(0.0);

    this.priorX.fill(0.0);
    this.priorY.fill(0.0);
    this.odeX.fill(0.0);
    this.odeY.fill(0.0);
    this.sdeX.fill(0.0);
    this.sdeY.fill(0.0);
    this.twX.fill(0.0);
    this.twY.fill(0.0);
    this.refX.fill(0.0);
    this.refY.fill(0.0);
    this.probeArr.fill(0.0);

    this.modeHits.fill(0);
    this.sdeModeHits.fill(0);
    this.empWeights.fill(0.0);
    this.histScratch.fill(0);
    this.outVec.fill(0.0);
    this.odeResult.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
    this._mixtureReady = false;
    this._lastNModes = 0;
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const addArr = (arr) => {
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    };
    addArr(this.modeX);
    addArr(this.modeY);
    addArr(this.modeW);
    addArr(this.modeLogW);
    addArr(this.modeVar);
    addArr(this.logScratch);
    addArr(this.respScratch);
    addArr(this.priorX);
    addArr(this.priorY);
    addArr(this.odeX);
    addArr(this.odeY);
    addArr(this.sdeX);
    addArr(this.sdeY);
    addArr(this.twX);
    addArr(this.twY);
    addArr(this.refX);
    addArr(this.refY);
    addArr(this.probeArr);
    addArr(this.modeHits);
    addArr(this.sdeModeHits);
    addArr(this.empWeights);
    addArr(this.histScratch);
    addArr(this.outVec);
    addArr(this.odeResult);
    addArr(this.metaScalars);
    addArr(this.metaInts);
    return sum;
  }

  setMixture2D(mx, my, mw, mvar) {
    const M = Math.min(this.maxModes, mx.length);
    let wSum = 0.0;
    for (let k = 0; k < M; k++) wSum += mw[k];
    const invW = wSum > 0.0 ? 1.0 / wSum : 1.0 / Math.max(1, M);
    for (let k = 0; k < M; k++) {
      this.modeX[k] = mx[k];
      this.modeY[k] = my[k];
      const w = mw[k] * invW;
      this.modeW[k] = w;
      this.modeLogW[k] = Math.log(Math.max(1e-300, w));
      this.modeVar[k] = mvar[k];
    }
    this._mixtureReady = true;
    this._lastNModes = M;
    return M;
  }

  betaAt(t, betaMin, betaMax) {
    return betaMin + t * (betaMax - betaMin);
  }

  alphaBarAt(t, betaMin, betaMax) {
    const integ = t * betaMin + 0.5 * t * t * (betaMax - betaMin);
    return Math.exp(-integ);
  }

  evalGMMScore2D(x, y, t, nModes, betaMin, betaMax, out = this.outVec) {
    const aBar = this.alphaBarAt(t, betaMin, betaMax);
    const mt = Math.sqrt(aBar);
    const sig2 = 1.0 - aBar;
    const log2Pi = 1.8378770664093453; // ln(2*pi)

    let maxLog = -Infinity;
    for (let k = 0; k < nModes; k++) {
      const vt = aBar * this.modeVar[k] + sig2;
      const dx = x - mt * this.modeX[k];
      const dy = y - mt * this.modeY[k];
      const lk = this.modeLogW[k] - log2Pi - Math.log(vt) - (0.5 * (dx * dx + dy * dy)) / vt;
      this.logScratch[k] = lk;
      if (lk > maxLog) maxLog = lk;
    }

    let sumExp = 0.0;
    for (let k = 0; k < nModes; k++) {
      const e = Math.exp(this.logScratch[k] - maxLog);
      this.respScratch[k] = e;
      sumExp += e;
    }
    const logPt = maxLog + Math.log(sumExp);
    const invSum = 1.0 / sumExp;

    let sx = 0.0;
    let sy = 0.0;
    let secondMomentNorm = 0.0;
    for (let k = 0; k < nModes; k++) {
      const rk = this.respScratch[k] * invSum;
      const vt = aBar * this.modeVar[k] + sig2;
      const invVt = 1.0 / vt;
      const ux = -(x - mt * this.modeX[k]) * invVt;
      const uy = -(y - mt * this.modeY[k]) * invVt;
      sx += rk * ux;
      sy += rk * uy;
      secondMomentNorm += rk * (ux * ux + uy * uy - 2.0 * invVt);
    }

    const divS = secondMomentNorm - (sx * sx + sy * sy);
    out[0] = sx;
    out[1] = sy;
    out[2] = divS;
    out[3] = logPt;
  }

  integratePFODE2DInto(xInit, yInit, t0, t1, nSteps, nModes, betaMin, betaMax, resultVec = this.odeResult) {
    let x = xInit;
    let y = yInit;
    let divAccum = 0.0;
    const out = this.outVec;
    const forward = t1 >= t0;
    const usePoly = (t0 === 0.0 && t1 === 1.0) || (t0 === 1.0 && t1 === 0.0);
    const rho = 1.5;

    for (let s = 0; s < nSteps; s++) {
      const ua = forward ? s / nSteps : 1.0 - s / nSteps;
      const ub = forward ? (s + 1) / nSteps : 1.0 - (s + 1) / nSteps;
      const ta = usePoly ? Math.pow(ua, rho) : t0 + (t1 - t0) * (s / nSteps);
      const tb = usePoly ? Math.pow(ub, rho) : t0 + (t1 - t0) * ((s + 1) / nSteps);
      const dt = tb - ta;

      const ba = this.betaAt(ta, betaMin, betaMax);
      const bb = this.betaAt(tb, betaMin, betaMax);

      this.evalGMMScore2D(x, y, ta, nModes, betaMin, betaMax, out);
      const fx1 = -0.5 * ba * (x + out[0]);
      const fy1 = -0.5 * ba * (y + out[1]);
      const dl1 = 0.5 * ba * (2.0 + out[2]);

      const xp = x + fx1 * dt;
      const yp = y + fy1 * dt;
      this.evalGMMScore2D(xp, yp, tb, nModes, betaMin, betaMax, out);
      const fx2 = -0.5 * bb * (xp + out[0]);
      const fy2 = -0.5 * bb * (yp + out[1]);
      const dl2 = 0.5 * bb * (2.0 + out[2]);

      x += 0.5 * (fx1 + fx2) * dt;
      y += 0.5 * (fy1 + fy2) * dt;
      divAccum += 0.5 * (dl1 + dl2) * dt;
    }

    resultVec[0] = x;
    resultVec[1] = y;
    resultVec[2] = divAccum;
    return resultVec;
  }

  solveGaussianParity(rng, betaMin = 0.1, betaMax = 14.0, nSteps = 128, nGen = 600) {
    const muX = 1.25;
    const muY = -0.85;
    const v0 = 0.18;
    const nModes = this.setMixture2D([muX], [muY], [1.0], [v0]);

    let maxAbsLogLikErr = 0.0;
    let maxDensityRelErrPct = 0.0;
    let maxRoundTripDefect = 0.0;
    let meanLogLikExact = 0.0;
    let meanLogLikOde = 0.0;

    const aBar1 = this.alphaBarAt(1.0, betaMin, betaMax);
    const mt1 = Math.sqrt(aBar1);
    const v1 = aBar1 * v0 + (1.0 - aBar1);
    const log2Pi = 1.8378770664093453;
    const res = this.odeResult;

    for (let p = 0; p < GAUSS_PROBE_X.length; p++) {
      const x0 = GAUSS_PROBE_X[p];
      const y0 = GAUSS_PROBE_Y[p];
      const exactLogP0 = -log2Pi - Math.log(v0) - (0.5 * ((x0 - muX) ** 2 + (y0 - muY) ** 2)) / v0;

      this.integratePFODE2DInto(x0, y0, 0.0, 1.0, nSteps, nModes, betaMin, betaMax, res);
      const fx = res[0];
      const fy = res[1];
      const divAccum = res[2];
      const logP1 = -log2Pi - Math.log(v1) - (0.5 * ((fx - mt1 * muX) ** 2 + (fy - mt1 * muY) ** 2)) / v1;
      const odeLogP0 = logP1 - divAccum;
      const absErr = Math.abs(odeLogP0 - exactLogP0);
      const densityRelErrPct = (Math.exp(absErr) - 1.0) * 100.0;
      if (absErr > maxAbsLogLikErr) maxAbsLogLikErr = absErr;
      if (densityRelErrPct > maxDensityRelErrPct) maxDensityRelErrPct = densityRelErrPct;

      meanLogLikExact += exactLogP0;
      meanLogLikOde += odeLogP0;

      this.integratePFODE2DInto(fx, fy, 1.0, 0.0, nSteps, nModes, betaMin, betaMax, res);
      const rtErr = Math.hypot(res[0] - x0, res[1] - y0);
      if (rtErr > maxRoundTripDefect) maxRoundTripDefect = rtErr;
    }

    meanLogLikExact /= GAUSS_PROBE_X.length;
    meanLogLikOde /= GAUSS_PROBE_X.length;

    const clampedGen = Math.min(this.maxParticles, nGen | 0);
    const sd1 = Math.sqrt(v1);
    let sumX = 0.0;
    let sumY = 0.0;
    for (let i = 0; i < clampedGen; i++) {
      const zx = mt1 * muX + sd1 * rng.nextNormal();
      const zy = mt1 * muY + sd1 * rng.nextNormal();
      this.integratePFODE2DInto(zx, zy, 1.0, 0.0, nSteps, nModes, betaMin, betaMax, res);
      this.odeX[i] = res[0];
      this.odeY[i] = res[1];
      sumX += res[0];
      sumY += res[1];
    }
    const estMeanX = sumX / clampedGen;
    const estMeanY = sumY / clampedGen;
    let varAcc = 0.0;
    for (let i = 0; i < clampedGen; i++) {
      varAcc += (this.odeX[i] - estMeanX) ** 2 + (this.odeY[i] - estMeanY) ** 2;
    }
    const estVarPerAxis = varAcc / (2.0 * clampedGen);

    return {
      nSteps,
      nGen: clampedGen,
      maxAbsLogLikErr,
      maxDensityRelErrPct: Number(maxDensityRelErrPct.toFixed(4)),
      maxRoundTripDefect,
      meanLogLikExact: Number(meanLogLikExact.toFixed(5)),
      meanLogLikOde: Number(meanLogLikOde.toFixed(5)),
      estMeanX: Number(estMeanX.toFixed(4)),
      estMeanY: Number(estMeanY.toFixed(4)),
      estVarPerAxis: Number(estVarPerAxis.toFixed(4)),
      exactVarPerAxis: v0,
    };
  }

  solveMultimodalAB(rng, nParticles = 1000, betaMin = 0.1, betaMax = 20.0, heunSteps = 8) {
    const N = Math.min(this.maxParticles, nParticles | 0);
    const nModes = this.setMixture2D(GMM_DEFAULT_X, GMM_DEFAULT_Y, GMM_DEFAULT_W, GMM_DEFAULT_VAR);
    const eulerSteps = heunSteps * 2;
    const out = this.outVec;
    const res = this.odeResult;

    for (let i = 0; i < N; i++) {
      const u = rng.nextUniform();
      let acc = 0.0;
      let mIdx = 0;
      for (let k = 0; k < nModes; k++) {
        acc += this.modeW[k];
        if (u <= acc || k === nModes - 1) {
          mIdx = k;
          break;
        }
      }
      const sd = Math.sqrt(this.modeVar[mIdx]);
      this.refX[i] = this.modeX[mIdx] + sd * rng.nextNormal();
      this.refY[i] = this.modeY[mIdx] + sd * rng.nextNormal();
    }

    const tTw = 0.35;
    const aTw = this.alphaBarAt(tTw, betaMin, betaMax);
    const mtTw = Math.sqrt(aTw);
    const sigTw = Math.sqrt(1.0 - aTw);
    let dsmLoss = 0.0;
    for (let i = 0; i < N; i++) {
      const e1 = rng.nextNormal();
      const e2 = rng.nextNormal();
      const xt = mtTw * this.refX[i] + sigTw * e1;
      const yt = mtTw * this.refY[i] + sigTw * e2;
      this.evalGMMScore2D(xt, yt, tTw, nModes, betaMin, betaMax, out);
      const rx = sigTw * out[0] + e1;
      const ry = sigTw * out[1] + e2;
      dsmLoss += 0.5 * (rx * rx + ry * ry);
    }
    dsmLoss /= N;

    for (let i = 0; i < N; i++) {
      this.priorX[i] = rng.nextNormal();
      this.priorY[i] = rng.nextNormal();
    }

    const dtSDE = -1.0 / eulerSteps;
    let odeLogLikSum = 0.0;
    let sdeLogLikSum = 0.0;
    let twLogLikSum = 0.0;
    let refLogLikSum = 0.0;
    let odeCapture = 0;
    let sdeCapture = 0;
    let twCapture = 0;
    let odeWithinVarAcc = 0.0;
    let sdeWithinVarAcc = 0.0;
    this.modeHits.fill(0, 0, nModes);
    this.sdeModeHits.fill(0, 0, nModes);

    const aBar1 = this.alphaBarAt(1.0, betaMin, betaMax);
    const mt1 = Math.sqrt(aBar1);
    const sig2_1 = 1.0 - aBar1;

    for (let i = 0; i < N; i++) {
      const z1 = this.priorX[i];
      const z2 = this.priorY[i];

      this.integratePFODE2DInto(z1, z2, 1.0, 0.0, heunSteps, nModes, betaMin, betaMax, res);
      const ox = res[0];
      const oy = res[1];
      this.odeX[i] = ox;
      this.odeY[i] = oy;

      let xs = z1;
      let ys = z2;
      for (let s = 0; s < eulerSteps; s++) {
        const t = Math.max(0.0, 1.0 + s * dtSDE);
        const b = this.betaAt(t, betaMin, betaMax);
        this.evalGMMScore2D(xs, ys, t, nModes, betaMin, betaMax, out);
        const driftX = -0.5 * b * xs - b * out[0];
        const driftY = -0.5 * b * ys - b * out[1];
        const diff = Math.sqrt(b * Math.abs(dtSDE));
        xs += driftX * dtSDE + diff * rng.nextNormal();
        ys += driftY * dtSDE + diff * rng.nextNormal();
      }
      this.sdeX[i] = xs;
      this.sdeY[i] = ys;

      this.evalGMMScore2D(z1, z2, 1.0, nModes, betaMin, betaMax, out);
      const tx = (z1 + sig2_1 * out[0]) / mt1;
      const ty = (z2 + sig2_1 * out[1]) / mt1;
      this.twX[i] = tx;
      this.twY[i] = ty;

      this.evalGMMScore2D(this.refX[i], this.refY[i], 0.0, nModes, betaMin, betaMax, out);
      refLogLikSum += out[3];
      this.evalGMMScore2D(ox, oy, 0.0, nModes, betaMin, betaMax, out);
      odeLogLikSum += out[3];
      this.evalGMMScore2D(xs, ys, 0.0, nModes, betaMin, betaMax, out);
      sdeLogLikSum += out[3];
      this.evalGMMScore2D(tx, ty, 0.0, nModes, betaMin, betaMax, out);
      twLogLikSum += out[3];

      let bestKODE = -1;
      let bestKSDE = -1;
      let bestDistODE = Infinity;
      let bestDistSDE = Infinity;
      let bestDistTW = Infinity;
      for (let k = 0; k < nModes; k++) {
        const mxk = this.modeX[k];
        const myk = this.modeY[k];
        const dO = Math.hypot(ox - mxk, oy - myk);
        if (dO < bestDistODE) {
          bestDistODE = dO;
          bestKODE = k;
        }
        const dS = Math.hypot(xs - mxk, ys - myk);
        if (dS < bestDistSDE) {
          bestDistSDE = dS;
          bestKSDE = k;
        }
        const dT = Math.hypot(tx - mxk, ty - myk);
        if (dT < bestDistTW) bestDistTW = dT;
      }
      if (bestDistODE < 0.65) {
        odeCapture++;
        if (bestKODE >= 0) {
          this.modeHits[bestKODE]++;
          odeWithinVarAcc += 0.5 * ((ox - this.modeX[bestKODE]) ** 2 + (oy - this.modeY[bestKODE]) ** 2);
        }
      }
      if (bestDistSDE < 0.65) {
        sdeCapture++;
        if (bestKSDE >= 0) {
          this.sdeModeHits[bestKSDE]++;
          sdeWithinVarAcc += 0.5 * ((xs - this.modeX[bestKSDE]) ** 2 + (ys - this.modeY[bestKSDE]) ** 2);
        }
      }
      if (bestDistTW < 0.65) twCapture++;
    }

    let weightL1Err = 0.0;
    let sdeWeightL1Err = 0.0;
    for (let k = 0; k < nModes; k++) {
      const wHat = this.modeHits[k] / Math.max(1, odeCapture);
      const wSde = this.sdeModeHits[k] / Math.max(1, sdeCapture);
      this.empWeights[k] = wHat;
      weightL1Err += Math.abs(wHat - this.modeW[k]);
      sdeWeightL1Err += Math.abs(wSde - this.modeW[k]);
    }
    const odeCondVar = odeWithinVarAcc / Math.max(1, odeCapture);
    const sdeCondVar = sdeWithinVarAcc / Math.max(1, sdeCapture);

    const invTwoBw2 = 1.0 / (2.0 * 0.6 * 0.6);
    const computeMMD2 = (ax, ay) => {
      const M = Math.min(500, N);
      let kXX = 0.0;
      let kYY = 0.0;
      let kXY = 0.0;
      for (let i = 0; i < M; i++) {
        kXX += 1.0;
        kYY += 1.0;
        for (let j = i + 1; j < M; j++) {
          const dA = (ax[i] - ax[j]) ** 2 + (ay[i] - ay[j]) ** 2;
          const dR = (this.refX[i] - this.refX[j]) ** 2 + (this.refY[i] - this.refY[j]) ** 2;
          kXX += 2.0 * Math.exp(-dA * invTwoBw2);
          kYY += 2.0 * Math.exp(-dR * invTwoBw2);
        }
        for (let j = 0; j < M; j++) {
          const dAR = (ax[i] - this.refX[j]) ** 2 + (ay[i] - this.refY[j]) ** 2;
          kXY += Math.exp(-dAR * invTwoBw2);
        }
      }
      return Math.max(0.0, (kXX + kYY - 2.0 * kXY) / (M * M));
    };

    const odeMMD2 = computeMMD2(this.odeX, this.odeY);
    const sdeMMD2 = computeMMD2(this.sdeX, this.sdeY);
    const twMMD2 = computeMMD2(this.twX, this.twY);

    const hPrior = differentialEntropy2DPFODE(this.priorX, this.priorY, N, -2.6, 2.6, -2.6, 2.6, 14, this.histScratch);
    const hODE = differentialEntropy2DPFODE(this.odeX, this.odeY, N, -2.6, 2.6, -2.6, 2.6, 14, this.histScratch);
    const deltaEntropyBits = hODE - hPrior;

    return {
      nParticles: N,
      nfe: heunSteps * 2,
      dsmLoss: Number(dsmLoss.toFixed(4)),
      refNLL: Number((-refLogLikSum / N).toFixed(4)),
      odeNLL: Number((-odeLogLikSum / N).toFixed(4)),
      sdeNLL: Number((-sdeLogLikSum / N).toFixed(4)),
      twNLL: Number((-twLogLikSum / N).toFixed(4)),
      odeMMD2: Number(odeMMD2.toFixed(5)),
      sdeMMD2: Number(sdeMMD2.toFixed(5)),
      twMMD2: Number(twMMD2.toFixed(5)),
      mmdGainVsSDE: Number((sdeMMD2 / Math.max(1e-6, odeMMD2)).toFixed(2)),
      mmdGainVsTw: Number((twMMD2 / Math.max(1e-6, odeMMD2)).toFixed(1)),
      odeCapturePct: Number(((odeCapture / N) * 100.0).toFixed(1)),
      sdeCapturePct: Number(((sdeCapture / N) * 100.0).toFixed(1)),
      twCapturePct: Number(((twCapture / N) * 100.0).toFixed(1)),
      weightL1Err: Number(weightL1Err.toFixed(4)),
      sdeWeightL1Err: Number(sdeWeightL1Err.toFixed(4)),
      odeCondVar: Number(odeCondVar.toFixed(4)),
      sdeCondVar: Number(sdeCondVar.toFixed(4)),
      empWeights: [
        Number(this.empWeights[0].toFixed(3)),
        Number(this.empWeights[1].toFixed(3)),
        Number(this.empWeights[2].toFixed(3)),
        Number(this.empWeights[3].toFixed(3)),
      ],
      deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
    };
  }

  benchmarkSpeed50k() {
    if (!this._mixtureReady || this._lastNModes < 4) {
      this.setMixture2D(GMM_DEFAULT_X, GMM_DEFAULT_Y, GMM_DEFAULT_W, GMM_DEFAULT_VAR);
    }
    const out = this.outVec;
    for (let w = 0; w < 200; w++) {
      this.evalGMMScore2D(-0.5, 0.3, (w % 100) / 100.0, 4, 0.1, 20.0, out);
    }
    const ITERS = 50000;
    let checksum = 0;
    const t0 = performance.now();
    for (let cyc = 0; cyc < ITERS; cyc++) {
      const t = 0.02 + (cyc % 98) / 100.0;
      const x = -1.8 + ((cyc * 37) % 360) / 100.0;
      const y = -1.6 + ((cyc * 53) % 320) / 100.0;
      this.evalGMMScore2D(x, y, t, 4, 0.1, 20.0, out);
      checksum = (checksum + ((Math.abs(out[0]) * 100.0) | 0)) | 0;
    }
    const elapsedMs = Math.max(performance.now() - t0, 0.05);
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
 * Runtime cognitive module integrating Probability Flow ODE, Reverse-Time Score Matching
 * & Exact Change-of-Variables Log-Likelihood into Logic-Octopus with zero-allocation slabs
 * and deterministic zero-fill teardown.
 */
export class ProbabilityFlowScoreEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGPFODE(2026742);
    this.solver = new FlatPFODEScoreSolver(8, 1024);
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastMaxAbsLogLikErr = 0.0;
    this.lastRoundTripDefect = 0.0;
    this.lastODECapturePct = 0.0;
    this.lastMMDGainVsSDE = 0.0;
    this.lastWeightL1Err = 0.0;
  }

  evaluateGaussianLikelihoodParity(opts = {}) {
    this.rng.reset(opts.seed ?? 742101);
    const r = this.solver.solveGaussianParity(
      this.rng,
      opts.betaMin ?? DEFAULT_PFODE_SPEC.betaMin,
      opts.betaMax ?? DEFAULT_PFODE_SPEC.betaMaxGaussian,
      opts.nSteps ?? DEFAULT_PFODE_SPEC.nStepsGaussian,
      opts.nGen ?? 600
    );
    this.totalEvaluations++;
    this.lastMaxAbsLogLikErr = r.maxAbsLogLikErr;
    this.lastRoundTripDefect = r.maxRoundTripDefect;
    this.solver.metaInts[0] = r.nSteps;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[0] = r.maxAbsLogLikErr;
    this.solver.metaScalars[1] = r.maxRoundTripDefect;
    this.solver.metaScalars[2] = r.estVarPerAxis;
    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateMultimodalFlowAB(opts = {}) {
    this.rng.reset(opts.seed ?? 7422026);
    const r = this.solver.solveMultimodalAB(
      this.rng,
      opts.nParticles ?? DEFAULT_PFODE_SPEC.nParticlesAB,
      opts.betaMin ?? DEFAULT_PFODE_SPEC.betaMin,
      opts.betaMax ?? DEFAULT_PFODE_SPEC.betaMax,
      opts.heunSteps ?? DEFAULT_PFODE_SPEC.heunStepsAB
    );
    this.totalEvaluations++;
    this.lastODECapturePct = r.odeCapturePct;
    this.lastMMDGainVsSDE = r.mmdGainVsSDE;
    this.lastWeightL1Err = r.weightL1Err;
    this.lastDeltaEntropyBits = r.deltaEntropyBits;
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + r.deltaEntropyBits * 0.14)).toFixed(4));

    this.solver.metaInts[1] = r.nParticles;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.solver.metaScalars[3] = r.odeCapturePct;
    this.solver.metaScalars[4] = r.mmdGainVsSDE;
    this.solver.metaScalars[5] = r.weightL1Err;
    this.solver.metaScalars[6] = r.deltaEntropyBits;

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[PF-ODE Score] Capture=${r.odeCapturePct}% vs SDE=${r.sdeCapturePct}%, MMD^2Gain=${r.mmdGainVsSDE}x, WeightL1=${r.weightL1Err}, dH=${r.deltaEntropyBits}b`,
      });
    }

    return { valid: true, ...r, syncStallMs: 0.0 };
  }

  evaluateScoreConsistency(opts = {}) {
    return this.evaluateMultimodalFlowAB(opts);
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const validW = new Float64Array([0.35, 0.25, 0.25, 0.15]);
      const badNegW = new Float64Array([0.45, -0.10, 0.40, 0.25]);
      const unnormW = new Float64Array([0.5, 0.5, 0.5, 0.5]);
      const validVar = new Float64Array([0.05, 0.05, 0.05, 0.05]);
      const collapsedVar = new Float64Array([0.05, 0.0, 0.05, 0.05]);
      const validProbe = new Float64Array([0.5, -0.5]);
      const nanProbe = new Float64Array([0.5, Number.NaN]);
      const probe = {
        dim: 2,
        betaMin: 0.1,
        betaMax: 20.0,
        nSteps: 16,
        weights: validW,
        variances: validVar,
        probeState: validProbe,
      };
      for (let w = 0; w < 25; w++) validatePFODESpec(probe);

      this.rng.reset(742999);
      const t0 = performance.now();
      let vetoes = 0;
      for (let i = 0; i < N; i++) {
        probe.dim = 2;
        probe.betaMin = 0.1;
        probe.betaMax = 20.0;
        probe.nSteps = 16;
        probe.weights = validW;
        probe.variances = validVar;
        probe.probeState = validProbe;
        this.solver.priorX[i] = (i % 5) * 0.4 - 0.8;

        if (i % 5 === 0) probe.betaMin = i % 10 === 0 ? 0.0 : -0.2;
        else if (i % 5 === 1) probe.betaMax = 0.05;
        else if (i % 5 === 2) probe.nSteps = 2;
        else if (i % 5 === 3) probe.variances = collapsedVar;
        else {
          if (i % 15 === 4) probe.weights = badNegW;
          else if (i % 15 === 9) probe.weights = unnormW;
          else probe.probeState = nanProbe;
        }

        const chk = validatePFODESpec(probe);
        if (!chk.valid) {
          vetoes++;
          this.solver.probeArr[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.probeArr[i] = this.solver.priorX[i];
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DPFODE(this.solver.probeArr, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropy1DPFODE(this.solver.priorX, N, -1.0, 1.0, 16, this.solver.histScratch);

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

    const chk = validatePFODESpec(opts);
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
    return this.solver.benchmarkSpeed50k();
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
    this.lastMaxAbsLogLikErr = 0.0;
    this.lastRoundTripDefect = 0.0;
    this.lastODECapturePct = 0.0;
    this.lastMMDGainVsSDE = 0.0;
    this.lastWeightL1Err = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const probabilityFlowScoreEngine = new ProbabilityFlowScoreEngine();
export const pfodeEngine = probabilityFlowScoreEngine;
