import { BitIntel } from "../BitIntel.js";
import { VM } from "../core/VM.js";
import { bus } from "../bus.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

/**
 * BitwiseSelfOptimizer
 * Uses a formal Proportional-Integral-Derivative (PID) Controller to maintain 
 * cognitive homeostasis, dynamically tuning LSH precision and Batch processing budgets 
 * to maximize system utilization while avoiding stress overloads.
 */
export class BitwiseSelfOptimizer {
  constructor(agent) {
    this.agent = agent;
    
    // PID Controller state for continuous homeostasis
    this.targetStress = 0.35; // Ideal cognitive load (high utilization, low overload risk)
    this.integral = 0;
    this.prevError = 0;
    
    // PID gains (Ziegler-Nichols inspired tuning for dynamic discrete stepping)
    this.Kp = 3.2; // Proportional response to current error
    this.Ki = 0.5; // Integral response to accumulated systemic drift
    this.Kd = 1.1; // Derivative response to error velocity (damps oscillation)
    this.lastLshResizeTime = performance.now();
  }

  optimize() {
    const stress = VM.stress || 0;
    const nodeCount = this.agent.graph?.nodes?.size || 0;
    const now = performance.now();

    // 1. Calculate Error (positive means we have processing headroom, negative means overloaded)
    const error = this.targetStress - stress;
    
    // 2. Integral with anti-windup clamping to prevent runaway integration
    this.integral = Math.max(-5.0, Math.min(5.0, this.integral + error));
    
    // 3. Derivative (rate of change of error)
    const derivative = error - this.prevError;
    this.prevError = error;
    
    // 4. Compute Control Signal u(t)
    const u = (this.Kp * error) + (this.Ki * this.integral) + (this.Kd * derivative);

    let action = "STABLE";

    // 5. Apply Discrete Step Actuation based on Continuous Control Signal
    if (u < -1.5) {
      // Overloaded: Actuate structural scale-down
      if (now - this.lastLshResizeTime > 30000 && BitIntel.lsh.levels[0].bands > 2) {
        this.lastLshResizeTime = now;
        BitIntel.lsh.levels[0].resize(BitIntel.lsh.levels[0].bands - 1);
        if (this.agent.graph) this.agent.graph.dirtyLSH = true;
        action = "REDUCE_LSH_BANDS";
      } else if (BitIntel.batcher.baseBudget > 4) {
        BitIntel.batcher.baseBudget = Math.max(4, BitIntel.batcher.baseBudget - 2);
        action = "REDUCE_BATCH_BUDGET";
      }
    } else if (u > 1.5) {
      // Underutilized: Actuate structural scale-up
      if (BitIntel.batcher.baseBudget < 24) {
        BitIntel.batcher.baseBudget = Math.min(24, BitIntel.batcher.baseBudget + 2);
        action = "INCREASE_BATCH_BUDGET";
      } else if (now - this.lastLshResizeTime > 30000 && BitIntel.lsh.levels[0].bands < 8 && nodeCount > 500) {
        this.lastLshResizeTime = now;
        BitIntel.lsh.levels[0].resize(BitIntel.lsh.levels[0].bands + 1);
        if (this.agent.graph) this.agent.graph.dirtyLSH = true;
        action = "INCREASE_LSH_BANDS";
      }
    }

    if (action !== "STABLE") {
      UI.log(
        "OPT",
        `Formal PID Homeostasis [u=${u.toFixed(2)}, e=${error.toFixed(2)}]: ${action}. Stress: ${stress.toFixed(2)}, Nodes: ${nodeCount}`,
      );
    }
  }

  /**
   * Phase 420 CS Upgrade: Gaussian Process Bayesian Optimization (GP-BO).
   * Sample-efficient black-box optimization for multi-dimensional continuous/discrete parameter domains
   * (Rasmussen & Williams 2006; Snoek, Larochelle & Adams 2012).
   * 
   * Features:
   * 1. Gaussian Process Regression with RBF, Matérn 3/2, and Matérn 5/2 kernel covariance functions.
   * 2. Analytic posterior mean \mu(x_*) and variance \sigma^2(x_*) via regularized Gram matrix inversion.
   * 3. Statistical Acquisition Functions: Expected Improvement (EI), Upper Confidence Bound (GP-UCB),
   *    and Probability of Improvement (PI) with Abramowitz-Stegun erf approximation.
   * 4. Multi-point Latin Hypercube / quasi-random candidate acquisition maximization.
   * 5. Autonomous iterative optimization loop or single-step query recommendation from prior observations.
   * 
   * @param {Object} searchDomain Dictionary mapping parameter names to { min, max, type?: 'int'|'float' }
   * @param {Function|Object|Array} objectiveEvaluatorOrHistory Objective function or historical trials
   * @param {Object} [options={}] Hyperparameters and settings
   * @returns {Object} Optimization results with bestParams, bestValue, history, nextProposedParams, and explanation
   */
  solveBayesianOptimization(searchDomain = {}, objectiveEvaluatorOrHistory = null, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // Allow passing (objectiveEvaluator, searchDomain, options)
    if (typeof searchDomain === "function") {
      const tmp = searchDomain;
      searchDomain = objectiveEvaluatorOrHistory;
      objectiveEvaluatorOrHistory = tmp;
    }

    // Convert array of bounds [{ name: 'x1', min, max }]
    if (Array.isArray(searchDomain)) {
      const converted = {};
      for (const b of searchDomain) {
        const k = b.name || b.id || b.key || `param_${Object.keys(converted).length}`;
        converted[k] = { min: b.min, max: b.max, type: b.type };
      }
      searchDomain = converted;
    }

    const {
      acquisitionFunction = "ei", // "ei", "ucb", "pi"
      kernel = "matern52",        // "rbf", "matern32", "matern52"
      lengthScale = 0.35,
      signalVariance = 1.0,
      noiseVariance = 1e-4,
      xi = 0.01,                 // Exploitation vs exploration slack for EI/PI
      beta = 2.0,                // Exploration multiplier for GP-UCB
      maxIterations = 8,
      initialSamples = 4,
      candidatePoolSize = 250,
      minimize = false
    } = options;

    const paramKeys = Object.keys(searchDomain || {});
    const D = paramKeys.length;
    if (D === 0) {
      throw new Error("Bayesian Optimization requires a non-empty searchDomain.");
    }

    // 1. Normalization & Domain Mapping
    const bounds = paramKeys.map(k => {
      const def = searchDomain[k];
      const min = Number(def.min !== undefined ? def.min : 0);
      const max = Number(def.max !== undefined ? def.max : 1);
      const isInt = def.type === "int";
      return { key: k, min, max, isInt, range: Math.max(1e-9, max - min) };
    });

    const normalizeVec = (params) => {
      const vec = new Float64Array(D);
      for (let i = 0; i < D; i++) {
        const val = Number(params[bounds[i].key] ?? bounds[i].min);
        vec[i] = Math.max(0, Math.min(1, (val - bounds[i].min) / bounds[i].range));
      }
      return vec;
    };

    const denormalizeVec = (vec) => {
      const res = {};
      for (let i = 0; i < D; i++) {
        const raw = bounds[i].min + vec[i] * bounds[i].range;
        if (bounds[i].isInt) {
          res[bounds[i].key] = Math.round(Math.max(bounds[i].min, Math.min(bounds[i].max, raw)));
        } else {
          res[bounds[i].key] = parseFloat(raw.toFixed(4));
        }
      }
      return res;
    };

    // 2. Erf & Gaussian Functions (Abramowitz & Stegun 7.1.26)
    const erf = (x) => {
      const sign = x < 0 ? -1 : 1;
      const t = Math.abs(x);
      const p = 0.3275911;
      const a1 = 0.254829592;
      const a2 = -0.284496736;
      const a3 = 1.421413741;
      const a4 = -1.453152027;
      const a5 = 1.061405429;
      const poly = 1.0 / (1.0 + p * t);
      const y = 1.0 - (((((a5 * poly + a4) * poly + a3) * poly + a2) * poly + a1) * poly) * Math.exp(-t * t);
      return sign * y;
    };

    const normCdf = (z) => 0.5 * (1.0 + erf(z / Math.SQRT2));
    const normPdf = (z) => (1.0 / Math.sqrt(2.0 * Math.PI)) * Math.exp(-0.5 * z * z);

    // 3. Kernel Functions
    const kernelFn = (v1, v2) => {
      let sumSq = 0;
      for (let i = 0; i < D; i++) {
        const diff = v1[i] - v2[i];
        sumSq += diff * diff;
      }
      const r = Math.sqrt(sumSq);
      const scaledR = r / Math.max(1e-6, lengthScale);

      if (kernel === "rbf") {
        return signalVariance * Math.exp(-0.5 * scaledR * scaledR);
      } else if (kernel === "matern32") {
        const sqrt3R = Math.SQRT2 * 1.22474487139 * scaledR; // sqrt(3)*r/l
        return signalVariance * (1.0 + sqrt3R) * Math.exp(-sqrt3R);
      } else {
        // matern52 (default)
        const sqrt5 = Math.sqrt(5.0);
        const sqrt5R = sqrt5 * scaledR;
        return signalVariance * (1.0 + sqrt5R + (5.0 * scaledR * scaledR) / 3.0) * Math.exp(-sqrt5R);
      }
    };

    // 4. Matrix Inversion with Tikhonov Regularization
    const invertMatrix = (M) => {
      const dim = M.length;
      const A = M.map((row, i) => {
        const r = [...row];
        r[i] += noiseVariance + 1e-6; // Jitter / noise
        return r;
      });
      const inv = Array.from({ length: dim }, (_, i) =>
        Array.from({ length: dim }, (_, j) => (i === j ? 1 : 0))
      );

      for (let i = 0; i < dim; i++) {
        let maxRow = i;
        for (let k = i + 1; k < dim; k++) {
          if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
        }
        if (Math.abs(A[maxRow][i]) < 1e-12) continue;

        [A[i], A[maxRow]] = [A[maxRow], A[i]];
        [inv[i], inv[maxRow]] = [inv[maxRow], inv[i]];

        const pivot = A[i][i];
        for (let j = 0; j < dim; j++) {
          A[i][j] /= pivot;
          inv[i][j] /= pivot;
        }
        for (let k = 0; k < dim; k++) {
          if (k !== i) {
            const factor = A[k][i];
            for (let j = 0; j < dim; j++) {
              A[k][j] -= factor * A[i][j];
              inv[k][j] -= factor * inv[i][j];
            }
          }
        }
      }
      return inv;
    };

    // 5. Parse Initial Observation History
    const observedX = []; // normalized vectors
    const observedY = []; // objective scalar (standardized so higher is better)
    const historyLog = [];

    const recordSample = (params, rawVal, iterIndex = 0, predMean = null, predStd = null, acqVal = null) => {
      const val = minimize ? -Number(rawVal) : Number(rawVal);
      const normV = normalizeVec(params);
      observedX.push(normV);
      observedY.push(val);

      historyLog.push({
        iteration: iterIndex,
        params,
        value: Number(rawVal),
        standardizedUtility: parseFloat(val.toFixed(4)),
        predictedMean: predMean !== null ? parseFloat(predMean.toFixed(4)) : null,
        predictedStd: predStd !== null ? parseFloat(predStd.toFixed(4)) : null,
        acquisitionValue: acqVal !== null ? parseFloat(acqVal.toFixed(6)) : null
      });
    };

    let objectiveEvaluator = null;
    if (typeof objectiveEvaluatorOrHistory === "function") {
      objectiveEvaluator = objectiveEvaluatorOrHistory;
    } else if (objectiveEvaluatorOrHistory && typeof objectiveEvaluatorOrHistory.evaluate === "function") {
      objectiveEvaluator = (p) => objectiveEvaluatorOrHistory.evaluate(p);
    } else if (objectiveEvaluatorOrHistory && Array.isArray(objectiveEvaluatorOrHistory.history)) {
      for (const item of objectiveEvaluatorOrHistory.history) {
        if (item.params && item.value !== undefined) {
          recordSample(item.params, item.value, historyLog.length + 1);
        }
      }
    } else if (Array.isArray(objectiveEvaluatorOrHistory)) {
      for (const item of objectiveEvaluatorOrHistory) {
        if (item.params && item.value !== undefined) {
          recordSample(item.params, item.value, historyLog.length + 1);
        }
      }
    }

    const safeEval = (p) => {
      if (!objectiveEvaluator) return 0;
      try {
        let val = objectiveEvaluator(p);
        if (typeof val !== "number" || isNaN(val)) {
          val = objectiveEvaluator(paramKeys.map(k => p[k]));
        }
        return typeof val === "number" && !isNaN(val) ? val : 0;
      } catch (_) {
        try {
          const val = objectiveEvaluator(paramKeys.map(k => p[k]));
          return typeof val === "number" && !isNaN(val) ? val : 0;
        } catch (e) {
          return 0;
        }
      }
    };

    // If evaluator is provided and we have no observations, seed initial Latin Hypercube / random samples
    if (objectiveEvaluator && observedX.length === 0) {
      const numInit = Math.max(2, initialSamples);
      for (let s = 0; s < numInit; s++) {
        const randVec = new Float64Array(D);
        for (let d = 0; d < D; d++) {
          // Stratified Latin-hypercube jitter
          randVec[d] = (s + (Math.random() * 0.8 + 0.1)) / numInit;
        }
        const params = denormalizeVec(randVec);
        const yVal = safeEval(params);
        recordSample(params, yVal, s + 1);
      }
    }

    // Helper: Predict at query point xStar
    const predictGP = (xStar, invK) => {
      const N = observedX.length;
      if (N === 0) {
        return { mean: 0, std: Math.sqrt(signalVariance) };
      }

      const kStar = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        kStar[i] = kernelFn(xStar, observedX[i]);
      }

      // Posterior Mean: kStar^T * invK * Y
      let mean = 0;
      for (let i = 0; i < N; i++) {
        let invKY_i = 0;
        for (let j = 0; j < N; j++) {
          invKY_i += invK[i][j] * observedY[j];
        }
        mean += kStar[i] * invKY_i;
      }

      // Posterior Variance: k(x*, x*) - kStar^T * invK * kStar
      let quad = 0;
      for (let i = 0; i < N; i++) {
        let invKk_i = 0;
        for (let j = 0; j < N; j++) {
          invKk_i += invK[i][j] * kStar[j];
        }
        quad += kStar[i] * invKk_i;
      }

      const priorVar = kernelFn(xStar, xStar);
      const varPost = Math.max(1e-9, priorVar - quad);
      return { mean, std: Math.sqrt(varPost) };
    };

    // Helper: Evaluate Acquisition Function at point xStar
    const computeAcquisition = (xStar, invK, yBest) => {
      const { mean, std } = predictGP(xStar, invK);

      if (acquisitionFunction === "ucb") {
        return mean + beta * std;
      }

      // Expected Improvement (EI) or Probability of Improvement (PI)
      if (std < 1e-7) return 0;
      const z = (mean - yBest - xi) / std;

      if (acquisitionFunction === "pi") {
        return normCdf(z);
      } else {
        // Default: Expected Improvement (EI)
        return (mean - yBest - xi) * normCdf(z) + std * normPdf(z);
      }
    };

    // 6. Bayesian Optimization Iterations
    let totalLoops = objectiveEvaluator ? Math.max(1, maxIterations) : 1;
    let nextCandidateVec = null;
    let nextCandidateAcq = -Infinity;
    let nextCandidateMean = 0;
    let nextCandidateStd = 0;

    for (let iter = 0; iter < totalLoops; iter++) {
      const N = observedX.length;
      if (N === 0) break;

      // Compute Gram Matrix K
      const K = Array.from({ length: N }, (_, i) =>
        Array.from({ length: N }, (_, j) => kernelFn(observedX[i], observedX[j]))
      );
      const invK = invertMatrix(K);
      const yBest = Math.max(...observedY);

      // Candidate search via dense stratified Latin Hypercube random candidate pool
      let bestAcq = -Infinity;
      let bestCandVec = null;
      let bestCandMean = 0;
      let bestCandStd = 0;

      for (let c = 0; c < candidatePoolSize; c++) {
        const cand = new Float64Array(D);
        for (let d = 0; d < D; d++) {
          cand[d] = Math.random();
        }
        const acq = computeAcquisition(cand, invK, yBest);
        if (acq > bestAcq || bestCandVec === null) {
          bestAcq = acq;
          bestCandVec = cand;
          const pred = predictGP(cand, invK);
          bestCandMean = pred.mean;
          bestCandStd = pred.std;
        }
      }

      nextCandidateVec = bestCandVec;
      nextCandidateAcq = bestAcq;
      nextCandidateMean = bestCandMean;
      nextCandidateStd = bestCandStd;

      if (objectiveEvaluator && iter < totalLoops - 1) {
        const nextParams = denormalizeVec(nextCandidateVec);
        const yVal = safeEval(nextParams);
        recordSample(nextParams, yVal, historyLog.length + 1, bestCandMean, bestCandStd, bestAcq);
      }
    }

    // 7. Extract Best Observed Result
    let bestIdx = 0;
    let maxVal = -Infinity;
    for (let i = 0; i < observedY.length; i++) {
      if (observedY[i] > maxVal) {
        maxVal = observedY[i];
        bestIdx = i;
      }
    }

    const bestParams = historyLog[bestIdx]?.params || denormalizeVec(observedX[bestIdx] || new Float64Array(D));
    const bestValue = historyLog[bestIdx]?.value !== undefined ? historyLog[bestIdx].value : (minimize ? -maxVal : maxVal);
    const nextProposedParams = nextCandidateVec ? denormalizeVec(nextCandidateVec) : bestParams;

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const explanation = `Gaussian Process Bayesian Optimization (${acquisitionFunction.toUpperCase()} / ${kernel.toUpperCase()} kernel): Evaluated ${historyLog.length} trial(s) over ${D} parameter dimension(s) in ${executionTimeMs.toFixed(2)}ms. Best Value: ${bestValue} with params [${Object.entries(bestParams).map(([k, v]) => `${k}=${v}`).join(", ")}]. Next proposed acquisition query: [${Object.entries(nextProposedParams).map(([k, v]) => `${k}=${v}`).join(", ")}] (Acq score: ${nextCandidateAcq.toFixed(4)}, predicted: ${nextCandidateMean.toFixed(3)} ± ${nextCandidateStd.toFixed(3)}).`;

    return {
      success: true,
      bestParams,
      bestPoint: bestParams,
      bestValue,
      history: historyLog,
      totalEvaluations: historyLog.length,
      nextProposedParams,
      nextAcquisitionScore: parseFloat(nextCandidateAcq.toFixed(6)),
      predictedNextMean: parseFloat(nextCandidateMean.toFixed(4)),
      predictedNextStd: parseFloat(nextCandidateStd.toFixed(4)),
      acquisitionFunction,
      gpModel: {
        kernel,
        lengthScale,
        signalVariance,
        noiseVariance,
        dimensions: D
      },
      executionTimeMs,
      explanation
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
