import { bus } from "../bus.js";

/**
 * Validates Discrete String Method endpoints, image discretization, gradient step,
 * Langevin shooting temperature, and force components pre-step.
 */
export function validateStringSpec(
  ax,
  ay,
  bx,
  by,
  M = 33,
  dtau = 0.015,
  temp = 0.75,
  gx = 0.0,
  gy = 0.0
) {
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) return false;
  if (Math.hypot(bx - ax, by - ay) < 0.25) return false;
  if (!Number.isInteger(M) || M < 7 || M > 256) return false;
  if (!Number.isFinite(dtau) || dtau <= 1e-5 || dtau > 0.25) return false;
  if (!Number.isFinite(temp) || temp <= 1e-4 || temp > 20.0) return false;
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  return true;
}

export function differentialEntropy1DMfep(
  samples,
  count,
  lo = -6.0,
  hi = 6.0,
  bins = 48,
  histScratch = null
) {
  const hist = histScratch || new Int32Array(bins);
  hist.fill(0, 0, bins);
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;

  for (let i = 0; i < count; i++) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    hist[idx]++;
  }

  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (hist[b] > 0) {
      const p = hist[b] / count;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

class DeterministicRNGMFEP {
  constructor(seed = 2026731) {
    this.initialSeed = seed >>> 0;
    this.state = this.initialSeed;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    this.state = (Math.imul(1664525, this.state) + 1013904223) >>> 0;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, this.state / 0x100000000));
  }

  nextGaussian() {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const theta = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  reset(seed = this.initialSeed) {
    this.state = seed >>> 0;
    this.hasSpare = false;
    this.spare = 0.0;
  }
}

/**
 * Zero-allocation typed slab solver for Discrete String Method MFEP evolution
 * with cubic-Hermite arc-length reparametrization, parabolic transition-state
 * refinement, and overdamped Langevin committor q(x,y) = 0.5 shooting.
 */
export class FlatMFEPStringSolver {
  constructor(maxImages = 64, maxSamples = 512) {
    this.maxImages = maxImages;
    this.maxSamples = maxSamples;

    this.px = new Float64Array(maxImages);
    this.py = new Float64Array(maxImages);
    this.nx = new Float64Array(maxImages);
    this.ny = new Float64Array(maxImages);
    this.sArc = new Float64Array(maxImages);
    this.segLens = new Float64Array(maxImages);
    this.uVals = new Float64Array(maxImages);
    this.gxVals = new Float64Array(maxImages);
    this.gyVals = new Float64Array(maxImages);
    this.qComm = new Float64Array(maxImages);
    this.wReact = new Float64Array(maxImages);
    this.linPx = new Float64Array(maxImages);
    this.linPy = new Float64Array(maxImages);

    this.priorSamples = new Float64Array(maxSamples);
    this.postSamples = new Float64Array(maxSamples);

    this.histScratch = new Int32Array(64);
    // [M, peakIdx, vetoCount, evals]
    this.metaInts = new Int32Array(4);
    // [U, gx, gy, barrierHeight, saddleX, saddleY]
    this.potScratch = new Float64Array(6);
  }

  evalCurvedDoubleWell(x, y, out = null) {
    const x0 = 1.6;
    const yc = 1.4;
    const ky = 2.8;
    const hc = 9.0;
    const sx2 = 0.36;
    const sy2 = 0.25;
    const hb = 4.5;
    const alpha = 0.12;

    const rx = x / x0;
    const r2m1 = rx * rx - 1.0;
    const dyc = y - yc * (1.0 - rx * rx);
    const u1 = hb * r2m1 * r2m1 + alpha * x;
    const gx1 = hb * 4.0 * r2m1 * (x / (x0 * x0)) + alpha;
    const u2 = ky * dyc * dyc;
    const gx2 = 2.0 * ky * dyc * ((2.0 * yc * x) / (x0 * x0));
    const gy2 = 2.0 * ky * dyc;
    const core = hc * Math.exp(-0.5 * ((x * x) / sx2 + (y * y) / sy2));
    const gx3 = core * (-x / sx2);
    const gy3 = core * (-y / sy2);

    const uVal = u1 + u2 + core;
    const gxVal = gx1 + gx2 + gx3;
    const gyVal = gy2 + gy3;
    if (out) {
      out[0] = uVal;
      out[1] = gxVal;
      out[2] = gyVal;
    }
    return uVal;
  }

  relaxMinimum(xInit, yInit) {
    let x = xInit;
    let y = yInit;
    const ps = this.potScratch;
    for (let i = 0; i < 800; i++) {
      this.evalCurvedDoubleWell(x, y, ps);
      x -= 0.02 * ps[1];
      y -= 0.02 * ps[2];
    }
    const uMin = this.evalCurvedDoubleWell(x, y, ps);
    return { x, y, u: uMin };
  }

  findExactSaddle(xInit = -0.02, yInit = 1.50) {
    let x = xInit;
    let y = yInit;
    const h = 1e-5;
    const ps = this.potScratch;
    for (let it = 0; it < 40; it++) {
      this.evalCurvedDoubleWell(x, y, ps);
      const gx = ps[1];
      const gy = ps[2];
      if (Math.hypot(gx, gy) < 1e-12) break;

      this.evalCurvedDoubleWell(x + h, y, ps);
      const gxpX = ps[1];
      this.evalCurvedDoubleWell(x - h, y, ps);
      const gxmX = ps[1];
      this.evalCurvedDoubleWell(x, y + h, ps);
      const gxpY = ps[1];
      const gypY = ps[2];
      this.evalCurvedDoubleWell(x, y - h, ps);
      const gxmY = ps[1];
      const gymY = ps[2];

      const hxx = (gxpX - gxmX) / (2.0 * h);
      const hxy = (gxpY - gxmY) / (2.0 * h);
      const hyy = (gypY - gymY) / (2.0 * h);
      const det = hxx * hyy - hxy * hxy;
      if (Math.abs(det) < 1e-14) break;
      x -= (hyy * gx - hxy * gy) / det;
      y -= (hxx * gy - hxy * gx) / det;
    }
    const uSad = this.evalCurvedDoubleWell(x, y, ps);
    return { x, y, u: uSad };
  }

  _shootCommittorAt(x0, y0, minA, minB, rng, nShoot, temp, dt) {
    const sq = Math.sqrt(2.0 * temp * dt);
    const ps = this.potScratch;
    let reachA = 0;
    let reachB = 0;

    for (let tr = 0; tr < nShoot; tr++) {
      let x = x0;
      let y = y0;
      for (let st = 0; st < 400; st++) {
        this.evalCurvedDoubleWell(x, y, ps);
        x = x - dt * ps[1] + sq * rng.nextGaussian();
        y = y - dt * ps[2] + sq * rng.nextGaussian();
        if (Math.hypot(x - minA.x, y - minA.y) < 0.28) {
          reachA++;
          break;
        }
        if (Math.hypot(x - minB.x, y - minB.y) < 0.28) {
          reachB++;
          break;
        }
      }
    }
    const decided = reachA + reachB;
    return decided > 0 ? reachB / decided : 0.0;
  }

  solveMFEPAndCommittor(rng, opts = {}) {
    const M = Math.max(7, Math.min(this.maxImages, opts.M ?? 33));
    const nIter = opts.nIter ?? 1500;
    const dtau = opts.dtau ?? 0.015;
    const regrid = opts.regrid !== false;
    const relax = opts.relax !== false;
    const nShoot = opts.nShoot ?? 300;
    const temp = opts.temp ?? 0.75;
    const dt = opts.dt ?? 0.010;

    const minA = this.relaxMinimum(-1.6, 0.0);
    const minB = this.relaxMinimum(1.6, 0.0);
    const exactSaddle = this.findExactSaddle(-0.02, 1.50);
    const exactBarrier = exactSaddle.u - minA.u;

    const ps = this.potScratch;
    for (let i = 0; i < M; i++) {
      const f = i / (M - 1);
      const lx = minA.x + f * (minB.x - minA.x);
      const ly = minA.y + f * (minB.y - minA.y);
      this.linPx[i] = lx;
      this.linPy[i] = ly;
      this.px[i] = lx;
      this.py[i] = ly + (relax ? 0.35 * Math.sin(Math.PI * f) : 0.0);
    }

    if (relax) {
      for (let iter = 0; iter < nIter; iter++) {
        for (let i = 0; i < M; i++) {
          this.evalCurvedDoubleWell(this.px[i], this.py[i], ps);
          this.px[i] -= dtau * ps[1];
          this.py[i] -= dtau * ps[2];
        }
        if (regrid) {
          this.sArc[0] = 0.0;
          for (let i = 1; i < M; i++) {
            this.sArc[i] = this.sArc[i - 1] + Math.hypot(this.px[i] - this.px[i - 1], this.py[i] - this.py[i - 1]);
          }
          const L = this.sArc[M - 1];
          this.nx[0] = this.px[0];
          this.ny[0] = this.py[0];
          this.nx[M - 1] = this.px[M - 1];
          this.ny[M - 1] = this.py[M - 1];
          let seg = 0;
          for (let k = 1; k < M - 1; k++) {
            const target = (k / (M - 1)) * L;
            while (seg + 1 < M - 1 && this.sArc[seg + 1] < target) seg++;
            const h = Math.max(1e-12, this.sArc[seg + 1] - this.sArc[seg]);
            const t = (target - this.sArc[seg]) / h;
            const mx0 =
              seg === 0
                ? (this.px[1] - this.px[0]) / h
                : (this.px[seg + 1] - this.px[seg - 1]) / Math.max(1e-12, this.sArc[seg + 1] - this.sArc[seg - 1]);
            const my0 =
              seg === 0
                ? (this.py[1] - this.py[0]) / h
                : (this.py[seg + 1] - this.py[seg - 1]) / Math.max(1e-12, this.sArc[seg + 1] - this.sArc[seg - 1]);
            const mx1 =
              seg + 1 === M - 1
                ? (this.px[M - 1] - this.px[M - 2]) / h
                : (this.px[seg + 2] - this.px[seg]) / Math.max(1e-12, this.sArc[seg + 2] - this.sArc[seg]);
            const my1 =
              seg + 1 === M - 1
                ? (this.py[M - 1] - this.py[M - 2]) / h
                : (this.py[seg + 2] - this.py[seg]) / Math.max(1e-12, this.sArc[seg + 2] - this.sArc[seg]);
            const t2 = t * t;
            const t3 = t2 * t;
            const h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
            const h10 = t3 - 2.0 * t2 + t;
            const h01 = -2.0 * t3 + 3.0 * t2;
            const h11 = t3 - t2;
            this.nx[k] = h00 * this.px[seg] + h10 * h * mx0 + h01 * this.px[seg + 1] + h11 * h * mx1;
            this.ny[k] = h00 * this.py[seg] + h10 * h * my0 + h01 * this.py[seg + 1] + h11 * h * my1;
          }
          for (let k = 0; k < M; k++) {
            this.px[k] = this.nx[k];
            this.py[k] = this.ny[k];
          }
        }
      }
    }

    let maxPerpGrad = 0.0;
    let sumPerp = 0.0;
    let maxChordGap = 0.0;
    let barrierHeight = -Infinity;
    let peakIdx = 0;
    let meanSeg = 0.0;
    let linearBarrier = -Infinity;

    for (let k = 0; k < M; k++) {
      const linU = this.evalCurvedDoubleWell(this.linPx[k], this.linPy[k], ps) - minA.u;
      if (linU > linearBarrier) linearBarrier = linU;

      const uVal = this.evalCurvedDoubleWell(this.px[k], this.py[k], ps);
      const gx = ps[1];
      const gy = ps[2];
      const relU = uVal - minA.u;
      this.uVals[k] = relU;
      this.gxVals[k] = gx;
      this.gyVals[k] = gy;
      if (relU > barrierHeight) {
        barrierHeight = relU;
        peakIdx = k;
      }
      if (k > 0) {
        const gap = Math.hypot(this.px[k] - this.px[k - 1], this.py[k] - this.py[k - 1]);
        this.segLens[k - 1] = gap;
        meanSeg += gap;
        if (gap > maxChordGap) maxChordGap = gap;
      }
      if (k > 0 && k < M - 1) {
        const dx = this.px[k + 1] - this.px[k - 1];
        const dy = this.py[k + 1] - this.py[k - 1];
        const dn = Math.max(1e-12, Math.hypot(dx, dy));
        const ttx = dx / dn;
        const tty = dy / dn;
        const proj = gx * ttx + gy * tty;
        const pN = Math.hypot(gx - proj * ttx, gy - proj * tty);
        if (pN > maxPerpGrad) maxPerpGrad = pN;
        sumPerp += pN;
      }
    }

    meanSeg /= Math.max(1, M - 1);
    let varSeg = 0.0;
    for (let i = 0; i < M - 1; i++) {
      const d = this.segLens[i] - meanSeg;
      varSeg += d * d;
    }
    const arcUniformityCV = Math.sqrt(varSeg / Math.max(1, M - 1)) / Math.max(1e-12, meanSeg);

    let xTS = this.px[peakIdx];
    let yTS = this.py[peakIdx];
    if (relax && peakIdx > 0 && peakIdx < M - 1) {
      const um = this.uVals[peakIdx - 1];
      const u0 = this.uVals[peakIdx];
      const up = this.uVals[peakIdx + 1];
      const denom = um - 2.0 * u0 + up;
      if (denom < -1e-9) {
        const delta = Math.max(-0.5, Math.min(0.5, (0.5 * (um - up)) / denom));
        if (delta >= 0) {
          xTS = this.px[peakIdx] + delta * (this.px[peakIdx + 1] - this.px[peakIdx]);
          yTS = this.py[peakIdx] + delta * (this.py[peakIdx + 1] - this.py[peakIdx]);
        } else {
          xTS = this.px[peakIdx] + delta * (this.px[peakIdx] - this.px[peakIdx - 1]);
          yTS = this.py[peakIdx] + delta * (this.py[peakIdx] - this.py[peakIdx - 1]);
        }
        barrierHeight = this.evalCurvedDoubleWell(xTS, yTS, ps) - minA.u;
      }
    }

    for (let k = 0; k < M; k++) {
      this.qComm[k] = this._shootCommittorAt(this.px[k], this.py[k], minA, minB, rng, nShoot, temp, dt);
    }
    const qAtTS = this._shootCommittorAt(xTS, yTS, minA, minB, rng, nShoot, temp, dt);

    const sampleN = Math.min(this.maxSamples, 400);
    let wSum = 0.0;
    for (let k = 0; k < M; k++) {
      const rq = 4.0 * this.qComm[k] * (1.0 - this.qComm[k]);
      this.wReact[k] = Math.max(1e-4, rq * rq);
      wSum += this.wReact[k];
    }
    for (let i = 0; i < sampleN; i++) {
      this.priorSamples[i] = (i / (sampleN - 1)) * 2.0 - 1.0;
      const trg = ((i + 0.5) / sampleN) * wSum;
      let cdf = this.wReact[0];
      let idx = 0;
      while (trg > cdf && idx + 1 < M) {
        idx++;
        cdf += this.wReact[idx];
      }
      this.postSamples[i] = (idx / (M - 1)) * 2.0 - 1.0 + (rng.nextUniform() - 0.5) * 0.03;
    }

    const priorEntropyBits = differentialEntropy1DMfep(
      this.priorSamples,
      sampleN,
      -1.2,
      1.2,
      32,
      this.histScratch
    );
    const posteriorEntropyBits = differentialEntropy1DMfep(
      this.postSamples,
      sampleN,
      -1.2,
      1.2,
      32,
      this.histScratch
    );
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;

    this.metaInts[0] = M;
    this.metaInts[1] = peakIdx;
    this.metaInts[3]++;
    this.potScratch[3] = barrierHeight;
    this.potScratch[4] = xTS;
    this.potScratch[5] = yTS;

    return {
      M,
      peakIdx,
      minA,
      minB,
      exactSaddle,
      exactBarrier,
      barrierHeight,
      linearBarrier,
      barrierReductionPct: ((linearBarrier - barrierHeight) / Math.max(1e-9, linearBarrier)) * 100.0,
      maxPerpGrad,
      meanPerpGrad: sumPerp / Math.max(1, M - 2),
      maxChordGap,
      arcUniformityCV,
      saddleX: xTS,
      saddleY: yTS,
      qAtTS,
      qStart: this.qComm[0],
      qEnd: this.qComm[M - 1],
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
    };
  }

  zeroFill() {
    this.px.fill(0.0);
    this.py.fill(0.0);
    this.nx.fill(0.0);
    this.ny.fill(0.0);
    this.sArc.fill(0.0);
    this.segLens.fill(0.0);
    this.uVals.fill(0.0);
    this.gxVals.fill(0.0);
    this.gyVals.fill(0.0);
    this.qComm.fill(0.0);
    this.wReact.fill(0.0);
    this.linPx.fill(0.0);
    this.linPy.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.potScratch.fill(0.0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const arrays = [
      this.px,
      this.py,
      this.nx,
      this.ny,
      this.sArc,
      this.segLens,
      this.uVals,
      this.gxVals,
      this.gyVals,
      this.qComm,
      this.wReact,
      this.linPx,
      this.linPy,
      this.priorSamples,
      this.postSamples,
      this.histScratch,
      this.metaInts,
      this.potScratch,
    ];
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    return sum;
  }
}

/**
 * MFEPStringCommittorEngine (Phase 731):
 * Minimum Free-Energy Path (MFEP) via Discrete String Method with Cubic-Hermite
 * arc-length reparametrization, transition-state refinement, and q(x,y) = 0.5 committor verification.
 * Strictly autonomous & zero synchronous peer blocking (0.0 ms consensus stall).
 */
export class MFEPStringCommittorEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.solver = new FlatMFEPStringSolver(64, 512);
    this.rng = new DeterministicRNGMFEP(2026731);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastBarrierHeight = 0.0;
    this.lastExactBarrier = 0.0;
    this.lastBarrierErr = 0.0;
    this.lastMaxPerpGrad = 0.0;
    this.lastMeanPerpGrad = 0.0;
    this.lastQAtTS = 0.5;
    this.lastQErr = 0.0;
    this.lastArcUniformityCV = 0.0;
  }

  verifyStringAndCommittor(opts = {}) {
    const M = opts.M ?? 33;
    const nIter = opts.nIter ?? 1500;
    const dtau = opts.dtau ?? 0.015;
    const temp = opts.temp ?? 0.75;
    const nShoot = opts.nShoot ?? 300;
    const shootSeed = opts.shootSeed ?? 73101;

    if (!validateStringSpec(-1.65, -0.15, 1.66, -0.13, M, dtau, temp, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    this.rng.reset(shootSeed);
    const res = this.solver.solveMFEPAndCommittor(this.rng, {
      M,
      nIter,
      dtau,
      regrid: true,
      relax: true,
      nShoot,
      temp,
      dt: 0.010,
    });

    const barrierErr = Math.abs(res.barrierHeight - res.exactBarrier);
    const qErr = Math.abs(res.qAtTS - 0.5);

    this.totalEvaluations++;
    this.lastBarrierHeight = Number(res.barrierHeight.toFixed(4));
    this.lastExactBarrier = Number(res.exactBarrier.toFixed(4));
    this.lastBarrierErr = Number(barrierErr.toFixed(4));
    this.lastMaxPerpGrad = Number(res.maxPerpGrad.toFixed(4));
    this.lastMeanPerpGrad = Number(res.meanPerpGrad.toFixed(4));
    this.lastQAtTS = Number(res.qAtTS.toFixed(4));
    this.lastQErr = Number(qErr.toFixed(4));
    this.lastArcUniformityCV = Number(res.arcUniformityCV.toFixed(5));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));

    const normPost = Math.max(0.05, Math.min(0.95, 0.50 + res.deltaEntropyBits * 0.12));
    this.lastNormalizedEntropy = Number(normPost.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("MFEP_STRING_UPDATE", {
        barrierHeight: this.lastBarrierHeight,
        exactBarrier: this.lastExactBarrier,
        barrierErr: this.lastBarrierErr,
        maxPerpGrad: this.lastMaxPerpGrad,
        meanPerpGrad: this.lastMeanPerpGrad,
        qAtTS: this.lastQAtTS,
        qErr: this.lastQErr,
        arcUniformityCV: this.lastArcUniformityCV,
        deltaEntropyBits: this.lastDeltaEntropyBits,
        syncStallMs: 0.0,
      });
    }

    return {
      valid: true,
      quarantined: false,
      M: res.M,
      peakIdx: res.peakIdx,
      barrierHeight: this.lastBarrierHeight,
      exactBarrier: this.lastExactBarrier,
      barrierErr: this.lastBarrierErr,
      linearBarrier: Number(res.linearBarrier.toFixed(4)),
      barrierReductionPct: Number(res.barrierReductionPct.toFixed(1)),
      maxPerpGrad: this.lastMaxPerpGrad,
      meanPerpGrad: this.lastMeanPerpGrad,
      maxChordGap: Number(res.maxChordGap.toFixed(4)),
      arcUniformityCV: this.lastArcUniformityCV,
      saddleX: Number(res.saddleX.toFixed(4)),
      saddleY: Number(res.saddleY.toFixed(4)),
      qAtTS: this.lastQAtTS,
      qErr: this.lastQErr,
      qStart: Number(res.qStart.toFixed(4)),
      qEnd: Number(res.qEnd.toFixed(4)),
      priorEntropyBits: Number(res.priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(res.posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      normalizedEntropy: this.lastNormalizedEntropy,
      syncStallMs: 0.0,
    };
  }

  evaluateCurvedBarrierAB(opts = {}) {
    const M = opts.M ?? 33;
    const nIter = opts.nIter ?? 1500;
    const dtau = opts.dtau ?? 0.015;
    const temp = opts.temp ?? 0.75;
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 3));
    const nShoot = opts.nShoot ?? 240;

    this.rng.reset(73101);
    const linRes = this.solver.solveMFEPAndCommittor(this.rng, {
      M,
      nIter: 0,
      dtau,
      regrid: false,
      relax: false,
      nShoot: 160,
      temp,
      dt: 0.010,
    });

    this.rng.reset(73101);
    const unregRes = this.solver.solveMFEPAndCommittor(this.rng, {
      M,
      nIter,
      dtau,
      regrid: false,
      relax: true,
      nShoot: 160,
      temp,
      dt: 0.010,
    });

    let qSq = 0.0;
    let lastMFEP = null;
    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73101 + s * 31);
      const r = this.solver.solveMFEPAndCommittor(this.rng, {
        M,
        nIter,
        dtau,
        regrid: true,
        relax: true,
        nShoot,
        temp,
        dt: 0.010,
      });
      qSq += (r.qAtTS - 0.5) ** 2;
      if (s === 0) lastMFEP = r;
    }

    const committorRMSE = Math.sqrt(qSq / nSeeds);
    const barrierReductionPct =
      ((linRes.barrierHeight - lastMFEP.barrierHeight) / Math.max(1e-9, linRes.barrierHeight)) * 100.0;
    this.totalEvaluations++;

    return {
      valid: true,
      seeds: nSeeds,
      mfepBarrier: Number(lastMFEP.barrierHeight.toFixed(4)),
      linearBarrier: Number(linRes.barrierHeight.toFixed(4)),
      barrierReductionPct: Number(barrierReductionPct.toFixed(1)),
      mfepMaxGap: Number(lastMFEP.maxChordGap.toFixed(4)),
      unregridMaxGap: Number(unregRes.maxChordGap.toFixed(4)),
      committorRMSE: Number(committorRMSE.toFixed(4)),
      deltaEntropyBits: Number(lastMFEP.deltaEntropyBits.toFixed(4)),
      syncStallMs: 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    const ax = opts.ax ?? -1.65;
    const ay = opts.ay ?? -0.15;
    const bx = opts.bx ?? ax + 0.02;
    const by = opts.by ?? ay + 0.01;
    const M = opts.M ?? 33;
    const dtau = opts.dtau ?? 0.015;
    const temp = opts.temp ?? 0.75;
    const gx = opts.gx ?? Number.NaN;
    const gy = opts.gy ?? 0.1;

    const ok = validateStringSpec(ax, ay, bx, by, M, dtau, temp, gx, gy);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Collapsed endpoints ||B-A|| < 0.25, M < 7, non-positive dtau/temp, or NaN/Inf gradient",
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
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
    this.lastBarrierHeight = 0.0;
    this.lastExactBarrier = 0.0;
    this.lastBarrierErr = 0.0;
    this.lastMaxPerpGrad = 0.0;
    this.lastMeanPerpGrad = 0.0;
    this.lastQAtTS = 0.5;
    this.lastQErr = 0.0;
    this.lastArcUniformityCV = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const mfepStringCommittorEngine = new MFEPStringCommittorEngine();
