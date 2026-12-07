import { bus } from "../bus.js";

/**
 * Validates Symplectic Hamiltonian Monte Carlo (HMC / NUTS) phase-space slabs pre-solve.
 * Quarantines singular/non-positive diagonal inverse-mass entries, negative/zero step sizes,
 * invalid horizon limits, and NaN/Inf position, momentum, or gradient vectors.
 */
export function validateHMCSpec(dim, eps, maxSteps, q, p, grad, invMass) {
  if (!Number.isInteger(dim) || dim < 1 || !Number.isInteger(maxSteps) || maxSteps < 1) return false;
  if (!Number.isFinite(eps) || eps <= 1e-12) return false;
  if (!q || q.length < dim || !p || p.length < dim || !grad || grad.length < dim || !invMass || invMass.length < dim) {
    return false;
  }
  for (let i = 0; i < dim; i++) {
    const invM = invMass[i];
    if (!Number.isFinite(q[i]) || !Number.isFinite(p[i]) || !Number.isFinite(grad[i])) return false;
    if (!Number.isFinite(invM) || invM <= 1e-12) return false;
  }
  return true;
}

export function differentialEntropy1DHMC(samples, count, minX = -6.0, maxX = 6.0, binsCount = 48, binsWork = null) {
  const bins = binsWork && binsWork.length >= binsCount ? binsWork : new Float64Array(binsCount);
  bins.fill(0, 0, binsCount);
  const bw = (maxX - minX) / binsCount;
  const w = 1.0 / Math.max(1, count);
  for (let i = 0; i < count; i++) {
    let b = Math.floor((samples[i] - minX) / bw);
    if (b < 0) b = 0;
    if (b >= binsCount) b = binsCount - 1;
    bins[b] += w;
  }
  let H = 0.0;
  for (let b = 0; b < binsCount; b++) {
    const p = bins[b];
    if (p > 1e-12) H -= p * Math.log2(p);
  }
  return H;
}

export function computeESS1D(trace, n) {
  let mean = 0.0;
  for (let i = 0; i < n; i++) mean += trace[i];
  mean /= Math.max(1, n);
  let v = 0.0;
  for (let i = 0; i < n; i++) {
    const d = trace[i] - mean;
    v += d * d;
  }
  v /= Math.max(1, n);
  if (v <= 1e-12) return 1.0;

  let sumRho = 0.0;
  const maxLag = Math.min(200, (n >>> 1) - 1);
  for (let k = 1; k < maxLag; k++) {
    let cov = 0.0;
    const limit = n - k;
    for (let i = 0; i < limit; i++) {
      cov += (trace[i] - mean) * (trace[i + k] - mean);
    }
    const rhoK = (cov / n) / v;
    if (rhoK <= 0.0) break;
    sumRho += rhoK;
  }
  return n / (1.0 + 2.0 * sumRho);
}

class SeededHMCRNG {
  constructor(seed = 2026723) {
    this.state = seed >>> 0;
  }
  reset(seed = 2026723) {
    this.state = seed >>> 0;
  }
  nextUniform() {
    this.state = (Math.imul(1664525, this.state) + 1013904223) >>> 0;
    return Math.max(1e-12, Math.min(1.0 - 1e-12, this.state / 0x100000000));
  }
  nextGaussian() {
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }
}

/**
 * Flat Float64Array / Int32Array Staggered Symplectic Leapfrog + Bidirectional Multinomial NUTS Solver.
 * Preserves Liouville phase-space volume, exact time-reversibility, and full zero-fill teardown.
 */
export class FlatHMCNUTSSolver {
  constructor(dim = 8) {
    this.dim = Math.max(1, dim | 0);
    this.q = new Float64Array(this.dim);
    this.p = new Float64Array(this.dim);
    this.grad = new Float64Array(this.dim);
    this.invMass = new Float64Array(this.dim);
    this.invMass.fill(1.0);

    this.qMinus = new Float64Array(this.dim);
    this.pMinus = new Float64Array(this.dim);
    this.gradMinus = new Float64Array(this.dim);
    this.qPlus = new Float64Array(this.dim);
    this.pPlus = new Float64Array(this.dim);
    this.gradPlus = new Float64Array(this.dim);
    this.qProp = new Float64Array(this.dim);
    this.pProp = new Float64Array(this.dim);
    this.histBins = new Float64Array(48);
    this.metaInts = new Int32Array(4); // [stepCount, uTurnStops, divergentVetoes, evalCount]
  }

  leapfrogStep(eps, gradFn) {
    const D = this.dim;
    const halfEps = 0.5 * eps;
    for (let i = 0; i < D; i++) {
      this.p[i] += halfEps * this.grad[i];
      this.q[i] += eps * this.invMass[i] * this.p[i];
    }
    const logP = gradFn(this.q, this.grad);
    for (let i = 0; i < D; i++) {
      this.p[i] += halfEps * this.grad[i];
    }
    this.metaInts[0]++;
    return logP;
  }

  kineticEnergy(pVec = this.p) {
    let ke = 0.0;
    for (let i = 0; i < this.dim; i++) {
      ke += 0.5 * pVec[i] * this.invMass[i] * pVec[i];
    }
    return ke;
  }

  checkUTurn() {
    let dotPlus = 0.0;
    let dotMinus = 0.0;
    for (let i = 0; i < this.dim; i++) {
      const dq = this.qPlus[i] - this.qMinus[i];
      dotPlus += dq * this.invMass[i] * this.pPlus[i];
      dotMinus += dq * this.invMass[i] * this.pMinus[i];
    }
    return dotPlus < 0.0 || dotMinus < 0.0;
  }

  _buildTree(qStart, pStart, gStart, logJoint0, dir, depth, eps, rng, gradFn) {
    const D = this.dim;
    if (depth === 0) {
      this.q.set(qStart);
      this.p.set(pStart);
      this.grad.set(gStart);
      const logP = this.leapfrogStep(dir * eps, gradFn);
      if (!Number.isFinite(logP)) {
        return {
          qM: Float64Array.from(this.q), pM: Float64Array.from(this.p), gM: Float64Array.from(this.grad),
          qP: Float64Array.from(this.q), pP: Float64Array.from(this.p), gP: Float64Array.from(this.grad),
          qPrime: Float64Array.from(this.q), logSumW: -Infinity, sPrime: false, diverged: true, lastDH: Infinity
        };
      }
      const jointLogP = logP - this.kineticEnergy(this.p);
      const dH = logJoint0 - jointLogP;
      const diverged = !Number.isFinite(dH) || dH > 1000.0;
      const copyQ = Float64Array.from(this.q);
      const copyP = Float64Array.from(this.p);
      const copyG = Float64Array.from(this.grad);
      return {
        qM: copyQ, pM: copyP, gM: copyG,
        qP: copyQ, pP: copyP, gP: copyG,
        qPrime: copyQ,
        logSumW: -dH,
        sPrime: !diverged,
        diverged,
        lastDH: dH
      };
    }

    const inner = this._buildTree(qStart, pStart, gStart, logJoint0, dir, depth - 1, eps, rng, gradFn);
    if (!inner.sPrime) return inner;

    const ext = dir === -1
      ? this._buildTree(inner.qM, inner.pM, inner.gM, logJoint0, dir, depth - 1, eps, rng, gradFn)
      : this._buildTree(inner.qP, inner.pP, inner.gP, logJoint0, dir, depth - 1, eps, rng, gradFn);

    const qM = dir === -1 ? ext.qM : inner.qM;
    const pM = dir === -1 ? ext.pM : inner.pM;
    const gM = dir === -1 ? ext.gM : inner.gM;
    const qP = dir === -1 ? inner.qP : ext.qP;
    const pP = dir === -1 ? inner.pP : ext.pP;
    const gP = dir === -1 ? inner.gP : ext.gP;

    const mxW = Math.max(inner.logSumW, ext.logSumW);
    const totalLogSumW = mxW + Math.log(Math.exp(inner.logSumW - mxW) + Math.exp(ext.logSumW - mxW));
    let qPrime = inner.qPrime;
    if (ext.sPrime && Math.log(rng.nextUniform()) < ext.logSumW - totalLogSumW) {
      qPrime = ext.qPrime;
    }

    let dotP = 0.0;
    let dotM = 0.0;
    for (let i = 0; i < D; i++) {
      const dq = qP[i] - qM[i];
      dotP += dq * this.invMass[i] * pP[i];
      dotM += dq * this.invMass[i] * pM[i];
    }
    const uTurn = dotP < 0.0 || dotM < 0.0;
    return {
      qM, pM, gM, qP, pP, gP,
      qPrime,
      logSumW: totalLogSumW,
      sPrime: ext.sPrime && !uTurn,
      diverged: inner.diverged || ext.diverged,
      lastDH: ext.lastDH
    };
  }

  sampleNUTSStep(eps, maxTreeDepth, rng, gradFn) {
    const D = this.dim;
    for (let i = 0; i < D; i++) {
      this.qProp[i] = this.q[i];
      this.p[i] = rng.nextGaussian() / Math.sqrt(Math.max(1e-12, this.invMass[i]));
      this.pProp[i] = this.p[i];
    }
    const logP0 = gradFn(this.q, this.grad);
    if (!validateHMCSpec(D, eps, maxTreeDepth, this.q, this.p, this.grad, this.invMass)) {
      this.metaInts[2]++;
      return { accepted: false, diverged: true, uTurnStopped: false, stepsUsed: 0, deltaHam: Infinity };
    }
    const joint0 = logP0 - this.kineticEnergy(this.p);

    this.qMinus.set(this.q);
    this.pMinus.set(this.p);
    this.gradMinus.set(this.grad);
    this.qPlus.set(this.q);
    this.pPlus.set(this.p);
    this.gradPlus.set(this.grad);

    let qCand = Float64Array.from(this.q);
    let mainLogSumW = 0.0;
    let keepGoing = true;
    let uTurnStopped = false;
    let diverged = false;
    const startSteps = this.metaInts[0];
    let lastDeltaHam = 0.0;

    for (let depth = 0; depth < maxTreeDepth && keepGoing; depth++) {
      const dir = rng.nextUniform() < 0.5 ? -1 : 1;
      const sub = dir === -1
        ? this._buildTree(this.qMinus, this.pMinus, this.gradMinus, joint0, dir, depth, eps, rng, gradFn)
        : this._buildTree(this.qPlus, this.pPlus, this.gradPlus, joint0, dir, depth, eps, rng, gradFn);

      if (sub.diverged) {
        diverged = true;
        this.metaInts[2]++;
        keepGoing = false;
        break;
      }
      lastDeltaHam = sub.lastDH;

      if (dir === -1) {
        this.qMinus.set(sub.qM);
        this.pMinus.set(sub.pM);
        this.gradMinus.set(sub.gM);
      } else {
        this.qPlus.set(sub.qP);
        this.pPlus.set(sub.pP);
        this.gradPlus.set(sub.gP);
      }

      if (sub.sPrime && Math.log(rng.nextUniform()) < Math.min(0.0, sub.logSumW - mainLogSumW)) {
        qCand = sub.qPrime;
      }
      const mx = Math.max(mainLogSumW, sub.logSumW);
      mainLogSumW = mx + Math.log(Math.exp(mainLogSumW - mx) + Math.exp(sub.logSumW - mx));

      const uTurn = this.checkUTurn();
      if (uTurn) uTurnStopped = true;
      keepGoing = sub.sPrime && !uTurn;
    }

    const stepsUsed = this.metaInts[0] - startSteps;
    if (uTurnStopped) this.metaInts[1]++;
    this.q.set(qCand);
    gradFn(this.q, this.grad);
    this.metaInts[3]++;
    return { accepted: !diverged, diverged, uTurnStopped, stepsUsed, deltaHam: lastDeltaHam };
  }

  reset() {
    this.q.fill(0);
    this.p.fill(0);
    this.grad.fill(0);
    this.invMass.fill(0);
    this.qMinus.fill(0);
    this.pMinus.fill(0);
    this.gradMinus.fill(0);
    this.qPlus.fill(0);
    this.pPlus.fill(0);
    this.gradPlus.fill(0);
    this.qProp.fill(0);
    this.pProp.fill(0);
    this.histBins.fill(0);
    this.metaInts.fill(0);
  }

  destroy() {
    this.reset();
  }
}

/**
 * HamiltonianSymplecticSamplerEngine (Phase 723)
 *
 * Symplectic Hamiltonian Monte Carlo & No-U-Turn Sampler (NUTS):
 * 1. Explores ill-conditioned correlated belief valleys without Random-Walk O(d^2) diffusion.
 * 2. Halts trajectories automatically via Hoffman-Gelman NUTS U-turn reversal checks.
 * 3. Quarantines divergent energies (|ΔH| > 1000), singular mass matrices (M <= 0), & NaNs at 0.0 ms stall.
 */
export class HamiltonianSymplecticSamplerEngine {
  constructor(agent = null, config = {}) {
    this.agent = agent;
    this.dim = config.dim || 8;
    this.solver = new FlatHMCNUTSSolver(this.dim);
    this.rng = new SeededHMCRNG(config.seed || 2026723);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastEntropyBits = Math.log2(48);
    this.lastDeltaEntropyBits = 0.0;
    this.lastESS = 0.0;
    this.lastReversibilityDefect = 0.0;
  }

  quarantineFlare(spec = {}) {
    const dim = spec.dim ?? this.dim;
    const eps = spec.eps ?? -1.0;
    const maxSteps = spec.maxSteps ?? 6;
    const q = spec.q || this.solver.q;
    const p = spec.p || this.solver.p;
    const grad = spec.grad || this.solver.grad;
    const invMass = spec.invMass || this.solver.invMass;
    const spikeDeltaHam = spec.deltaHam ?? 0.0;

    const spikeDiverged = !Number.isFinite(spikeDeltaHam) || Math.abs(spikeDeltaHam) > 1000.0;
    const valid = !spikeDiverged && validateHMCSpec(dim, eps, maxSteps, q, p, grad, invMass);
    if (!valid) {
      this.totalVetoes++;
      const priorBits = Math.log2(this.totalVetoes + 1);
      const deltaH = Number((0.0 - priorBits).toFixed(4));
      this.lastDeltaEntropyBits = deltaH;
      return { quarantined: true, valid: false, vetoes: this.totalVetoes, deltaEntropyBits: deltaH, syncStallMs: 0.0 };
    }
    return { quarantined: false, valid: true, vetoes: this.totalVetoes, deltaEntropyBits: 0.0, syncStallMs: 0.0 };
  }

  evaluateCorrelatedPosterior(params = {}) {
    const rho = params.rho ?? 0.98;
    const nDraw = params.nDraw ?? 180;
    const burn = params.burn ?? 60;
    const eps = params.eps ?? 0.11;
    const maxTreeDepth = params.maxTreeDepth ?? 5;

    if (!Number.isFinite(rho) || Math.abs(rho) >= 0.9999 || !Number.isFinite(eps) || eps <= 1e-12) {
      return this.quarantineFlare({ eps });
    }

    const D = this.dim;
    const invDet = 1.0 / (1.0 - rho * rho);
    const valleyGradFn = (qVec, gradOut) => {
      let lp = 0.0;
      for (let k = 0; k + 1 < D; k += 2) {
        const q0 = qVec[k];
        const q1 = qVec[k + 1];
        const g0 = -invDet * (q0 - rho * q1);
        const g1 = -invDet * (q1 - rho * q0);
        gradOut[k] = g0;
        gradOut[k + 1] = g1;
        lp += 0.5 * (q0 * g0 + q1 * g1);
      }
      if ((D & 1) === 1) {
        const idx = D - 1;
        gradOut[idx] = -qVec[idx];
        lp -= 0.5 * qVec[idx] * qVec[idx];
      }
      return lp;
    };

    // Reversibility sanity verification
    this.solver.invMass.fill(1.0);
    this.solver.q.fill(0.0);
    this.solver.q[0] = -1.25;
    if (D > 1) this.solver.q[1] = -1.10;
    this.solver.p.fill(0.0);
    this.solver.p[0] = 0.75;
    if (D > 1) this.solver.p[1] = -0.42;
    const q0Save0 = this.solver.q[0];
    const p0Save0 = this.solver.p[0];
    valleyGradFn(this.solver.q, this.solver.grad);
    for (let s = 0; s < 16; s++) this.solver.leapfrogStep(0.05, valleyGradFn);
    for (let i = 0; i < D; i++) this.solver.p[i] = -this.solver.p[i];
    for (let s = 0; s < 16; s++) this.solver.leapfrogStep(0.05, valleyGradFn);
    for (let i = 0; i < D; i++) this.solver.p[i] = -this.solver.p[i];
    const reversibilityDefect = Math.max(
      Math.abs(this.solver.q[0] - q0Save0),
      Math.abs(this.solver.p[0] - p0Save0)
    );

    // Run Multinomial NUTS with online diagonal Welford inverse-mass adaptation during burn-in
    this.rng.reset(params.seed || 2026723);
    this.solver.q.fill(0.0);
    this.solver.invMass.fill(1.0);
    const trace = new Float64Array(nDraw);
    const prior = new Float64Array(nDraw);
    for (let i = 0; i < nDraw; i++) prior[i] = -5.5 + (11.0 * i) / Math.max(1, nDraw - 1);
    const hPrior = differentialEntropy1DHMC(prior, nDraw, -6.0, 6.0, 48, this.solver.histBins);

    const wMean = new Float64Array(D);
    const wM2 = new Float64Array(D);
    const totalIter = nDraw + burn;
    let uTurnCount = 0;
    for (let it = 0; it < totalIter; it++) {
      const st = this.solver.sampleNUTSStep(eps, maxTreeDepth, this.rng, valleyGradFn);
      if (st.uTurnStopped) uTurnCount++;
      if (it < burn) {
        const k = it + 1;
        for (let i = 0; i < D; i++) {
          const delta = this.solver.q[i] - wMean[i];
          wMean[i] += delta / k;
          wM2[i] += delta * (this.solver.q[i] - wMean[i]);
        }
        if (it === burn - 1) {
          for (let i = 0; i < D; i++) {
            this.solver.invMass[i] = Math.max(0.1, Math.min(4.0, (wM2[i] / Math.max(1, k - 1)) + 0.05));
          }
        }
      } else {
        trace[it - burn] = this.solver.q[0];
      }
    }

    const ess = computeESS1D(trace, nDraw);
    const hPost = differentialEntropy1DHMC(trace, nDraw, -6.0, 6.0, 48, this.solver.histBins);
    const deltaEntropyBits = Number((hPost - hPrior).toFixed(4));

    this.totalEvaluations++;
    this.lastEntropyBits = hPost;
    this.lastDeltaEntropyBits = deltaEntropyBits;
    this.lastESS = Number(ess.toFixed(1));
    this.lastReversibilityDefect = reversibilityDefect;

    const payload = {
      valid: true,
      vetoed: false,
      reversibilityDefect: Number(reversibilityDefect.toExponential(2)),
      ess: this.lastESS,
      uTurnStops: uTurnCount,
      priorEntropyBits: Number(hPrior.toFixed(4)),
      posteriorEntropyBits: Number(hPost.toFixed(4)),
      deltaEntropyBits,
      normalizedEntropy: Number(Math.min(1.0, Math.max(0.0, hPost / Math.log2(48))).toFixed(4)),
      syncStallMs: 0.0
    };

    try {
      bus.emit("HMC_SYMPLECTIC_STEP", payload);
    } catch (e) {}

    return payload;
  }

  getNormalizedEntropy() {
    const maxBits = Math.log2(48);
    return Math.min(1.0, Math.max(0.0, this.lastEntropyBits / maxBits));
  }

  getTelemetry() {
    return {
      dim: this.dim,
      leapfrogSteps: this.solver.metaInts[0],
      uTurnStops: this.solver.metaInts[1],
      totalEvaluations: this.totalEvaluations,
      totalVetoes: this.totalVetoes,
      lastESS: this.lastESS,
      lastReversibilityDefect: this.lastReversibilityDefect,
      lastEntropyBits: Number(this.lastEntropyBits.toFixed(4)),
      normalizedEntropy: Number(this.getNormalizedEntropy().toFixed(4)),
      lastDeltaEntropyBits: this.lastDeltaEntropyBits
    };
  }

  reset() {
    this.solver.reset();
    this.rng.reset();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastEntropyBits = Math.log2(48);
    this.lastDeltaEntropyBits = 0.0;
    this.lastESS = 0.0;
    this.lastReversibilityDefect = 0.0;
  }

  destroy() {
    if (this.solver) {
      this.solver.destroy();
    }
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastESS = 0.0;
    this.lastReversibilityDefect = 0.0;
    this.agent = null;
  }
}

export const hamiltonianSymplecticSamplerEngine = new HamiltonianSymplecticSamplerEngine();
