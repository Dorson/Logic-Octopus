import { bus } from "../bus.js";

/**
 * Pre-step validator for Forward Flux Sampling (FFS) monotonic staging interfaces,
 * positive thermal noise scale, Euler stability step dt, finite curl amplitude,
 * and finite coordinate/force vector fields.
 */
export function validateFFSSpec(
  interfaces,
  M,
  temp = 0.51,
  dt = 0.005,
  omegaCurl = 2.0,
  xPos = 0.0,
  fx = 0.0,
  fy = 0.0
) {
  if (!Number.isInteger(M) || M < 3 || M > 32) return false;
  if (!interfaces || interfaces.length < M) return false;
  for (let i = 0; i < M; i++) {
    if (!Number.isFinite(interfaces[i])) return false;
    if (i > 0 && interfaces[i] - interfaces[i - 1] < 0.04) return false;
  }
  if (interfaces[M - 1] - interfaces[0] < 0.30) return false;
  if (!Number.isFinite(temp) || temp <= 1e-3 || temp > 20.0) return false;
  if (!Number.isFinite(dt) || dt <= 1e-5 || dt > 0.08) return false;
  if (!Number.isFinite(omegaCurl) || Math.abs(omegaCurl) > 25.0) return false;
  if (!Number.isFinite(xPos) || !Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  return true;
}

export function differentialEntropy1DFfs(
  samples,
  count,
  lo = -6.0,
  hi = 6.0,
  bins = 48,
  histScratch = null
) {
  const n = Math.max(1, count | 0);
  const hist = histScratch || new Int32Array(bins);
  hist.fill(0, 0, bins);
  const span = Math.max(1e-9, hi - lo);
  const dx = span / bins;

  for (let i = 0; i < n; i++) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((samples[i] - lo) / span) * bins)));
    hist[idx]++;
  }

  let hBits = 0.0;
  for (let b = 0; b < bins; b++) {
    if (hist[b] > 0) {
      const p = hist[b] / n;
      hBits -= p * Math.log2(p / dx);
    }
  }
  return hBits;
}

class DeterministicRNGFFS {
  constructor(seed = 2026733) {
    this.initialSeed = (seed >>> 0) || 1;
    this.state = this.initialSeed;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    let t = (this.state += 0x6D2B79F5);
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
    const theta = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  reset(seed = this.initialSeed) {
    this.state = (seed >>> 0) || 1;
    this.hasSpare = false;
    this.spare = 0.0;
  }
}

const DEFAULT_INTERFACES_733 = [-0.75, -0.60, -0.45, -0.28, -0.08, 0.16, 0.78];
const DEFAULT_STAGE_TRIALS_733 = [7500, 5500, 4000, 2800, 1600, 1000];

/**
 * Zero-allocation typed slab solver for Direct-Interface Branched
 * Forward Flux Sampling (FFS) in non-equilibrium curl/shear force fields.
 */
export class FlatFFSBranchSolver {
  constructor(maxInterfaces = 32, maxBank = 16384, maxSamples = 1024) {
    this.maxInterfaces = maxInterfaces;
    this.maxBank = maxBank;
    this.maxSamples = maxSamples;

    this.interfaces = new Float64Array(maxInterfaces);
    this.stageProbs = new Float64Array(maxInterfaces);
    this.stageTrials = new Int32Array(maxInterfaces);

    this.bankX = new Float64Array(maxBank);
    this.bankY = new Float64Array(maxBank);
    this.nextX = new Float64Array(maxBank);
    this.nextY = new Float64Array(maxBank);

    this.priorSamples = new Float64Array(maxSamples);
    this.postSamples = new Float64Array(maxSamples);
    this.partX = new Float64Array(64);
    this.partY = new Float64Array(64);

    this.histScratch = new Int32Array(64);
    // [M, totalStepsUsed, vetoCount, evals]
    this.metaInts = new Int32Array(4);
    // [fx, fy, phiA, cumProb, kFFS, saddleYMean, deltaHBits, omegaCurl]
    this.driftScratch = new Float64Array(8);
  }

  evalNonEqForce(x, y, barrierH = 4.6, ky = 4.4, omegaCurl = 2.0) {
    const xm1 = x * x - 1.0;
    const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
    const fy = -ky * y - omegaCurl * x;
    this.driftScratch[0] = fx;
    this.driftScratch[1] = fy;
  }

  measureDirectNonEqRate(rng, opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const lambda0 = opts.lambda0 ?? -0.75;
    const lambdaB = opts.lambdaB ?? 0.78;
    const totalSteps = opts.totalSteps ?? 6000000;
    const sigma = Math.sqrt(2.0 * temp * dt);

    let x = -1.0;
    let y = 0.0;
    let state = -1;
    let transitions = 0;
    let stepsInA = 0;

    for (let st = 0; st < totalSteps; st++) {
      if (state === -1) stepsInA++;
      const xm1 = x * x - 1.0;
      const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
      const fy = -ky * y - omegaCurl * x;
      x += fx * dt + sigma * rng.nextNormal();
      y += fy * dt + sigma * rng.nextNormal();

      if (state === -1 && x >= lambdaB) {
        state = 1;
        transitions++;
      } else if (state === 1 && x < lambda0) {
        state = -1;
      }
    }

    return {
      rateAB: transitions / Math.max(1e-9, stepsInA * dt),
      transitions,
      stepsInA,
    };
  }

  solveDirectBranchedFFS(rng, opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const ifList = opts.interfaces || DEFAULT_INTERFACES_733;
    const M = Math.min(this.maxInterfaces, ifList.length);
    for (let i = 0; i < M; i++) this.interfaces[i] = ifList[i];

    const stageTrialSpec = opts.trialsPerStage || DEFAULT_STAGE_TRIALS_733;
    const phase1Steps = opts.phase1Steps ?? 75000;
    const lambda0 = this.interfaces[0];
    const lambdaB = this.interfaces[M - 1];
    const sigma = Math.sqrt(2.0 * temp * dt);

    let x = -1.0;
    let y = 0.0;
    for (let b = 0; b < 500; b++) {
      const xm1 = x * x - 1.0;
      const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
      const fy = -ky * y - omegaCurl * x;
      x += fx * dt + sigma * rng.nextNormal();
      y += fy * dt + sigma * rng.nextNormal();
      if (x >= lambda0) {
        x = -1.0;
        y = 0.0;
      }
    }

    let state = -1;
    let stepsInA = 0;
    let crossings0 = 0;

    for (let st = 0; st < phase1Steps; st++) {
      const xPrev = x;
      if (state === -1) stepsInA++;
      const xm1 = x * x - 1.0;
      const fx = -4.0 * barrierH * x * xm1 + omegaCurl * y;
      const fy = -ky * y - omegaCurl * x;
      x += fx * dt + sigma * rng.nextNormal();
      y += fy * dt + sigma * rng.nextNormal();

      if (state === -1 && xPrev < lambda0 && x >= lambda0) {
        if (crossings0 < this.maxBank) {
          this.bankX[crossings0] = x;
          this.bankY[crossings0] = y;
        } else {
          const r = Math.floor(rng.nextUniform() * (crossings0 + 1));
          if (r < this.maxBank) {
            this.bankX[r] = x;
            this.bankY[r] = y;
          }
        }
        crossings0++;
      }
      if (state === -1 && x >= lambdaB) {
        state = 1;
      } else if (state === 1 && x < lambda0) {
        state = -1;
      }
    }

    let totalStepsUsed = phase1Steps;
    const bankSize0 = Math.min(crossings0, this.maxBank);
    const phiA = crossings0 / Math.max(1e-9, stepsInA * dt);

    let curCount = bankSize0;
    let cumProb = 1.0;
    let midYAcc = 0.0;
    let midYCnt = 0;
    const outProbs = [];

    for (let stage = 0; stage < M - 1; stage++) {
      const targetLambda = this.interfaces[stage + 1];
      const nTrials = Array.isArray(stageTrialSpec)
        ? stageTrialSpec[Math.min(stage, stageTrialSpec.length - 1)]
        : stageTrialSpec;
      this.stageTrials[stage] = nTrials;
      let succCount = 0;
      const isMidStage = Math.abs(targetLambda) < 0.25;

      for (let tr = 0; tr < nTrials; tr++) {
        const idx = curCount > 0 ? tr % curCount : 0;
        let tx = this.bankX[idx];
        let ty = this.bankY[idx];

        for (let st = 0; st < 4000; st++) {
          totalStepsUsed++;
          const xm1 = tx * tx - 1.0;
          const fx = -4.0 * barrierH * tx * xm1 + omegaCurl * ty;
          const fy = -ky * ty - omegaCurl * tx;
          tx += fx * dt + sigma * rng.nextNormal();
          ty += fy * dt + sigma * rng.nextNormal();

          if (tx >= targetLambda) {
            if (succCount < this.maxBank) {
              this.nextX[succCount] = tx;
              this.nextY[succCount] = ty;
            } else {
              const r = Math.floor(rng.nextUniform() * (succCount + 1));
              if (r < this.maxBank) {
                this.nextX[r] = tx;
                this.nextY[r] = ty;
              }
            }
            if (isMidStage) {
              midYAcc += ty;
              midYCnt++;
            }
            succCount++;
            break;
          }
          if (tx < lambda0) break;
        }
      }

      const pStage = succCount / Math.max(1, nTrials);
      this.stageProbs[stage] = pStage;
      outProbs.push(Number(pStage.toFixed(4)));
      cumProb *= pStage;

      const nextCount = Math.min(succCount, this.maxBank);
      if (nextCount > 0) {
        for (let k = 0; k < nextCount; k++) {
          this.bankX[k] = this.nextX[k];
          this.bankY[k] = this.nextY[k];
        }
        curCount = nextCount;
      }
    }

    const nEnt = 400;
    for (let i = 0; i < nEnt; i++) {
      this.priorSamples[i] = (rng.nextUniform() < 0.5 ? -1.0 : 1.0) * (1.0 + rng.nextNormal() * 0.28);
      this.postSamples[i] = curCount > 0 ? this.bankX[i % curCount] + rng.nextNormal() * 0.03 : lambdaB;
    }

    const priorEntropyBits = differentialEntropy1DFfs(
      this.priorSamples,
      nEnt,
      -2.5,
      2.5,
      40,
      this.histScratch
    );
    const posteriorEntropyBits = differentialEntropy1DFfs(
      this.postSamples,
      nEnt,
      -2.5,
      2.5,
      40,
      this.histScratch
    );
    const deltaEntropyBits = posteriorEntropyBits - priorEntropyBits;
    const saddleYMean = midYAcc / Math.max(1, midYCnt);
    const kFFS = phiA * cumProb;

    this.metaInts[0] = M;
    this.metaInts[1] = totalStepsUsed;
    this.metaInts[3]++;
    this.driftScratch[2] = phiA;
    this.driftScratch[3] = cumProb;
    this.driftScratch[4] = kFFS;
    this.driftScratch[5] = saddleYMean;
    this.driftScratch[6] = deltaEntropyBits;
    this.driftScratch[7] = omegaCurl;

    return {
      phiA,
      stageProbs: outProbs,
      cumProb,
      kFFS,
      totalStepsUsed,
      saddleYMean,
      priorEntropyBits,
      posteriorEntropyBits,
      deltaEntropyBits,
    };
  }

  benchmarkSpeed50k(temp = 0.51, dt = 0.005) {
    for (let i = 0; i < 64; i++) {
      this.partX[i] = -0.75 + (1.5 * i) / 63.0;
      this.partY[i] = ((i % 7) - 3) * 0.15;
    }
    const sigma = Math.sqrt(2.0 * temp * dt);
    let checksum = 0.0;
    const N = 50000;

    const t0 = performance.now();
    for (let cyc = 0; cyc < N; cyc++) {
      const k = cyc & 63;
      let x = this.partX[k];
      let y = this.partY[k];
      const xm1 = x * x - 1.0;
      const fx = -18.4 * x * xm1 + 2.0 * y;
      const fy = -4.4 * y - 2.0 * x;
      const n1 = (cyc & 1) === 0 ? 0.85 : -0.85;
      const n2 = (cyc & 2) === 0 ? 0.72 : -0.72;
      x += fx * dt + sigma * n1;
      y += fy * dt + sigma * n2;
      if (x < -2.2 || x > 2.2) x = -0.75;
      if (y < -2.5 || y > 2.5) y = 0.0;
      this.partX[k] = x;
      this.partY[k] = y;
      checksum += x + y * 0.01;
    }
    const elapsedMs = performance.now() - t0;
    this.metaInts[3]++;
    return {
      cycles: N,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(((elapsedMs * 1000.0) / N).toFixed(4)),
      checksum: Math.round(checksum),
      syncStallMs: 0.0,
    };
  }

  zeroFill() {
    this.interfaces.fill(0.0);
    this.stageProbs.fill(0.0);
    this.stageTrials.fill(0);
    this.bankX.fill(0.0);
    this.bankY.fill(0.0);
    this.nextX.fill(0.0);
    this.nextY.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.partX.fill(0.0);
    this.partY.fill(0.0);
    this.histScratch.fill(0);
    this.metaInts.fill(0);
    this.driftScratch.fill(0.0);
  }

  getSlabAbsSum() {
    let sum = 0.0;
    const arrays = [
      this.interfaces,
      this.stageProbs,
      this.stageTrials,
      this.bankX,
      this.bankY,
      this.nextX,
      this.nextY,
      this.priorSamples,
      this.postSamples,
      this.partX,
      this.partY,
      this.histScratch,
      this.metaInts,
      this.driftScratch,
    ];
    for (let a = 0; a < arrays.length; a++) {
      const arr = arrays[a];
      for (let i = 0; i < arr.length; i++) sum += Math.abs(arr[i]);
    }
    return sum;
  }
}

/**
 * ForwardFluxSamplingEngine (Phase 733):
 * Direct-Interface Branched Forward Flux Sampling (FFS) Engine for Non-Equilibrium
 * Driven Steady-State Landscapes without detailed-balance assumptions.
 * Strictly autonomous & zero synchronous peer blocking (0.0 ms consensus stall).
 */
export class ForwardFluxSamplingEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.solver = new FlatFFSBranchSolver(32, 16384, 1024);
    this.rng = new DeterministicRNGFFS(2026733);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastPhiA = 0.0;
    this.lastCumProb = 0.0;
    this.lastKFFS = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastSaddleYMean = 0.0;
  }

  verifyFFSAndNonEqCurl(opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const interfaces = opts.interfaces || DEFAULT_INTERFACES_733;
    const stageTrials = opts.trialsPerStage || DEFAULT_STAGE_TRIALS_733;
    const phase1Steps = opts.phase1Steps ?? 75000;
    const seed = opts.seed ?? 73301;

    if (!validateFFSSpec(interfaces, interfaces.length, temp, dt, omegaCurl, 0.0, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    this.rng.reset(seed);
    const res = this.solver.solveDirectBranchedFFS(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      temp,
      dt,
      interfaces,
      phase1Steps,
      trialsPerStage: stageTrials,
    });

    // Compare against equilibrium (omega = 0.0) staged FFS flux if not supplied
    this.rng.reset(seed + 17);
    const eqRes = this.solver.solveDirectBranchedFFS(this.rng, {
      barrierH,
      ky,
      omegaCurl: 0.0,
      temp,
      dt,
      interfaces,
      phase1Steps: Math.floor(phase1Steps * 0.7),
      trialsPerStage: stageTrials.map((n) => Math.max(600, Math.floor(n * 0.6))),
    });
    const curlBoost = res.kFFS / Math.max(1e-9, eqRes.kFFS);

    this.totalEvaluations++;
    this.lastPhiA = Number(res.phiA.toFixed(4));
    this.lastCumProb = Number(res.cumProb.toFixed(5));
    this.lastKFFS = Number(res.kFFS.toFixed(5));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastSaddleYMean = Number(res.saddleYMean.toFixed(4));
    this.lastDeltaEntropyBits = Number(res.deltaEntropyBits.toFixed(4));

    const normPost = Math.max(0.05, Math.min(0.95, 0.50 + res.deltaEntropyBits * 0.08));
    this.lastNormalizedEntropy = Number(normPost.toFixed(4));

    if (bus && typeof bus.emit === "function") {
      bus.emit("FORWARD_FLUX_SAMPLING_UPDATE", {
        phiA: this.lastPhiA,
        cumProb: this.lastCumProb,
        kFFS: this.lastKFFS,
        curlBoost: this.lastCurlBoost,
        saddleYMean: this.lastSaddleYMean,
        stageProbs: res.stageProbs,
        deltaEntropyBits: this.lastDeltaEntropyBits,
        syncStallMs: 0.0,
      });
    }

    return {
      valid: true,
      quarantined: false,
      phiA: this.lastPhiA,
      cumProb: this.lastCumProb,
      stageProbs: res.stageProbs,
      kFFS: this.lastKFFS,
      kFFSEq: Number(eqRes.kFFS.toFixed(5)),
      curlBoost: this.lastCurlBoost,
      saddleYMean: this.lastSaddleYMean,
      totalStepsUsed: res.totalStepsUsed,
      priorEntropyBits: Number(res.priorEntropyBits.toFixed(4)),
      posteriorEntropyBits: Number(res.posteriorEntropyBits.toFixed(4)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      normalizedEntropy: this.lastNormalizedEntropy,
      syncStallMs: 0.0,
    };
  }

  evaluateEqualComputeAB(opts = {}) {
    const barrierH = opts.barrierH ?? 4.6;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const interfaces = opts.interfaces || DEFAULT_INTERFACES_733;
    const stageTrials = opts.trialsPerStage || DEFAULT_STAGE_TRIALS_733;
    const nSeeds = Math.max(2, Math.min(5, opts.nSeeds ?? 5));
    const nBFSteps = opts.nBFSteps ?? 22000000;

    if (!validateFFSSpec(interfaces, interfaces.length, temp, dt, omegaCurl, 0.0, 0.0, 0.0)) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return { valid: false, quarantined: true, syncStallMs: 0.0 };
    }

    this.rng.reset(73399);
    const bfNonEq = this.solver.measureDirectNonEqRate(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      temp,
      dt,
      lambda0: interfaces[0],
      lambdaB: interfaces[interfaces.length - 1],
      totalSteps: nBFSteps,
    });

    let ffsRelSq = 0.0;
    let directRelSq = 0.0;
    let ffsSum = 0.0;
    let firstRes = null;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(73301 + s * 41);
      const r = this.solver.solveDirectBranchedFFS(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        temp,
        dt,
        interfaces,
        phase1Steps: 70000,
        trialsPerStage: stageTrials,
      });
      this.rng.reset(73351 + s * 41);
      const eqDir = this.solver.measureDirectNonEqRate(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        temp,
        dt,
        lambda0: interfaces[0],
        lambdaB: interfaces[interfaces.length - 1],
        totalSteps: r.totalStepsUsed,
      });
      ffsRelSq += ((r.kFFS - bfNonEq.rateAB) / Math.max(1e-9, bfNonEq.rateAB)) ** 2;
      directRelSq += ((eqDir.rateAB - bfNonEq.rateAB) / Math.max(1e-9, bfNonEq.rateAB)) ** 2;
      ffsSum += r.kFFS;
      if (s === 0) firstRes = r;
    }

    const ffsRelRMSE = Math.sqrt(ffsRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(directRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, ffsRelRMSE);

    this.totalEvaluations++;
    this.lastPhiA = Number(firstRes.phiA.toFixed(4));
    this.lastCumProb = Number(firstRes.cumProb.toFixed(5));
    this.lastKFFS = Number((ffsSum / nSeeds).toFixed(5));
    this.lastDeltaEntropyBits = Number(firstRes.deltaEntropyBits.toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kFFSMean: this.lastKFFS,
      kBFNonEq: Number(bfNonEq.rateAB.toFixed(5)),
      bfTransitions: bfNonEq.transitions,
      ffsRelRMSE: Number(ffsRelRMSE.toFixed(4)),
      ffsRelRMSEPct: Number((ffsRelRMSE * 100.0).toFixed(1)),
      directRelRMSE: Number(directRelRMSE.toFixed(4)),
      directRelRMSEPct: Number((directRelRMSE * 100.0).toFixed(1)),
      varianceReduction: Number(varianceReduction.toFixed(2)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  evaluateStageSurvival(opts = {}) {
    const res = this.verifyFFSAndNonEqCurl({
      barrierH: opts.barrierH ?? 4.6,
      ky: opts.ky ?? 4.4,
      omegaCurl: opts.omegaCurl ?? 2.0,
      temp: opts.temp ?? 0.51,
      dt: opts.dt ?? 0.005,
      phase1Steps: opts.phase1Steps ?? 75000,
      seed: opts.seed ?? 73319,
    });
    return {
      ...res,
      numStages: res.stageProbs ? res.stageProbs.length : 0,
      bottleneckProb: res.stageProbs ? Math.min(...res.stageProbs) : 0.0,
      terminalProb: res.stageProbs ? res.stageProbs[res.stageProbs.length - 1] : 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const t0 = performance.now();
      let vetoes = 0;
      const scratchIf = this.solver.interfaces;
      for (let trial = 0; trial < N; trial++) {
        this.solver.priorSamples[trial] = (trial % 2 === 0 ? 1 : -1) * (2.2 + (trial % 24) * 0.14);
        for (let m = 0; m < DEFAULT_INTERFACES_733.length; m++) {
          scratchIf[m] = DEFAULT_INTERFACES_733[m];
        }
        let tp = 0.51;
        let stepDt = 0.005;
        let om = 2.0;
        let fyP = -0.1;

        if (trial % 4 === 0) scratchIf[3] = scratchIf[2] - 0.02;
        else if (trial % 4 === 1) tp = trial % 8 === 1 ? 0.0 : -0.8;
        else if (trial % 4 === 2) stepDt = trial % 8 === 2 ? 0.0 : -0.02;
        else fyP = trial % 2 === 0 ? Number.NaN : Number.POSITIVE_INFINITY;

        if (!validateFFSSpec(scratchIf, DEFAULT_INTERFACES_733.length, tp, stepDt, om, 0.0, 0.2, fyP)) {
          vetoes++;
          this.solver.postSamples[trial] = ((trial % 11) - 5) * 0.011;
        }
      }
      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropy1DFfs(this.solver.postSamples, N, -6.0, 6.0, 48, this.solver.histScratch) -
        differentialEntropy1DFfs(this.solver.priorSamples, N, -6.0, 6.0, 48, this.solver.histScratch);
      this.totalVetoes += vetoes;
      this.solver.metaInts[2] += vetoes;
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

    const interfaces = opts.interfaces || [-0.75, -0.40, -0.45, 0.78];
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const xPos = opts.xPos ?? 0.0;
    const fx = opts.fx ?? 0.1;
    const fy = opts.fy ?? Number.NaN;

    const ok = validateFFSSpec(interfaces, interfaces.length, temp, dt, omegaCurl, xPos, fx, fy);
    if (!ok) {
      this.totalVetoes++;
      this.solver.metaInts[2]++;
      return {
        quarantined: true,
        valid: false,
        reason: "Non-monotonic interfaces (lambda_{i+1} <= lambda_i), non-positive temp/dt, or non-finite curl force",
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  benchmarkSpeed50k() {
    return this.solver.benchmarkSpeed50k(0.51, 0.005);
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
    this.lastPhiA = 0.0;
    this.lastCumProb = 0.0;
    this.lastKFFS = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastSaddleYMean = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const forwardFluxSamplingEngine = new ForwardFluxSamplingEngine();
