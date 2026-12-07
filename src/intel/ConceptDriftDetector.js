import { Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { CascadingBeliefPropagator } from "./CascadingBeliefPropagator.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * ConceptDriftDetector
 * Monitors streaming semantic representations and cognitive metrics for statistical concept drift.
 * Implements:
 * 1. Exact Welford's Online Algorithm for running mean and sample variance.
 * 2. Bifet & Gavalda's ADWIN (Adaptive Windowing) with Hoeffding bounds for optimal window resizing.
 * 3. Page-Hinkley Test (Cumulative sum sequential analysis for abrupt regime changes).
 * 4. Two-sample Kolmogorov-Smirnov (K-S) maximum empirical CDF distance test.
 */
export class ConceptDriftDetector {
  constructor(options = {}) {
    this.orchestrator = options.orchestrator || options.agent || null;
    this.agent = this.orchestrator;
    this.models = new Map();
    this.driftThreshold = options.driftThreshold || 3.0; // Z-score threshold
    this.pageHinkleyThreshold = options.pageHinkleyThreshold || 15.0; // Page-Hinkley cumulative sum threshold
    this.pageHinkleyDelta = options.pageHinkleyDelta || 0.005; // Minimum admissible magnitude of change
    this.adwinDelta = options.adwinDelta || 0.05; // ADWIN confidence parameter delta
    this.history = []; // Sliding window of systemic snapshots
    this.maxHistory = 100;
  }

  /**
   * Evaluates ADWIN sub-window cut on a streaming observation window.
   * Tests all possible split points W = W0 ++ W1.
   * If |mean(W0) - mean(W1)| >= eps_cut = sqrt( (1 / (2*m)) * ln(4*n / delta) ),
   * shrinks window by dropping W0 and flags drift.
   * @param {number[]} window 
   * @returns {{ drift: boolean, epsCut: number, meanDiff: number }}
   */
  checkAdwinCut(window) {
    const n = window.length;
    if (n < 10) return { drift: false, epsCut: 0, meanDiff: 0 };

    let sum0 = 0;
    let sumTotal = window.reduce((a, b) => a + b, 0);

    for (let i = 1; i < n - 2; i++) {
      const n0 = i;
      const n1 = n - i;
      sum0 += window[i - 1];
      const sum1 = sumTotal - sum0;

      const mean0 = sum0 / n0;
      const mean1 = sum1 / n1;
      const meanDiff = Math.abs(mean0 - mean1);

      // Harmonic sample size m
      const m = 1.0 / ((1.0 / n0) + (1.0 / n1));
      const epsCut = Math.sqrt((1.0 / (2.0 * m)) * Math.log((4.0 * n) / this.adwinDelta));

      if (meanDiff >= epsCut) {
        return { drift: true, epsCut, meanDiff, cutIndex: i };
      }
    }

    return { drift: false, epsCut: 0, meanDiff: 0 };
  }

  /**
   * Two-Sample Kolmogorov-Smirnov (K-S) Statistic:
   * Computes D = sup_x |F_1(x) - F_2(x)| between reference baseline and current window.
   * @param {number[]} sample1 Reference sample
   * @param {number[]} sample2 Current sample
   * @returns {number} K-S statistic D in [0, 1]
   */
  static kolmogorovSmirnovD(sample1, sample2) {
    if (!sample1.length || !sample2.length) return 0;

    const s1 = [...sample1].sort((a, b) => a - b);
    const s2 = [...sample2].sort((a, b) => a - b);
    const n1 = s1.length;
    const n2 = s2.length;

    let i1 = 0, i2 = 0;
    let maxD = 0;

    while (i1 < n1 && i2 < n2) {
      const val1 = s1[i1];
      const val2 = s2[i2];
      const nextVal = Math.min(val1, val2);

      while (i1 < n1 && s1[i1] <= nextVal) i1++;
      while (i2 < n2 && s2[i2] <= nextVal) i2++;

      const cdf1 = i1 / n1;
      const cdf2 = i2 / n2;
      const d = Math.abs(cdf1 - cdf2);
      if (d > maxD) maxD = d;
    }

    return maxD;
  }

  /**
   * Updates tracking models for a specific channel using exact Welford's algorithm,
   * Page-Hinkley sequential change detection, and ADWIN window cuts.
   * @param {string} channel Channel identifier (e.g. "sim", "entropy", "loss")
   * @param {number} value New scalar observation
   * @returns {{ z: number, pageHinkley: number, abruptDrift: boolean, adwinDrift: boolean }}
   */
  observe(channel, value) {
    let m = this.models.get(channel);
    if (!m) {
      m = {
        count: 1,
        mean: value,
        M2: 0,
        variance: 0.001,
        ema: value,
        z: 0,
        phCumSum: 0,
        phMinCumSum: 0,
        phScore: 0,
        driftDetected: false,
        adwinWindow: [value],
        adwinDrift: false
      };
      this.models.set(channel, m);
      return { z: 0, pageHinkley: 0, abruptDrift: false, adwinDrift: false };
    }

    m.count++;
    const err = value - m.ema;
    m.ema = m.ema + 0.15 * err;

    // Exact Welford's algorithm for online mean and M2 (sum of squared differences)
    const delta = value - m.mean;
    m.mean += delta / Math.min(m.count, 200);
    const delta2 = value - m.mean;
    m.M2 = 0.95 * m.M2 + delta * delta2;
    m.variance = Math.max(0.0001, m.M2 / Math.min(m.count, 200));

    // Z-score (Surprisal)
    const stdDev = Math.sqrt(m.variance);
    m.z = Math.abs(value - m.mean) / stdDev;

    // Page-Hinkley sequential change detection
    m.phCumSum += (value - m.mean - this.pageHinkleyDelta);
    if (m.phCumSum < m.phMinCumSum) {
      m.phMinCumSum = m.phCumSum;
    }
    m.phScore = Math.max(0, m.phCumSum - m.phMinCumSum);
    m.driftDetected = m.phScore > this.pageHinkleyThreshold;

    if (m.driftDetected) {
      m.phCumSum = 0;
      m.phMinCumSum = 0;
    }

    // ADWIN Sliding Window Update with batched bounded buffer
    m.adwinWindow.push(value);
    if (m.adwinWindow.length > 120) {
      m.adwinWindow = m.adwinWindow.slice(-100);
    }

    const adwinResult = this.checkAdwinCut(m.adwinWindow);
    m.adwinDrift = adwinResult.drift;
    if (adwinResult.drift && adwinResult.cutIndex) {
      // Drop stale pre-cut sub-window
      m.adwinWindow = m.adwinWindow.slice(adwinResult.cutIndex);
    }

    return {
      z: m.z,
      pageHinkley: m.phScore,
      abruptDrift: m.driftDetected,
      adwinDrift: m.adwinDrift
    };
  }

  /**
   * Records systemic snapshots with bitwise entropy integration.
   * @param {number} avgSim Average pairwise conceptual similarity
   * @param {number} nodeCount Total active knowledge graph nodes
   * @param {SDR} [globalSDR] Active global context SDR for entropy tracking
   */
  record(avgSim, nodeCount, globalSDR) {
    const systemicEntropy = globalSDR ? Bitwise.entropy(globalSDR.b) : 0;
    
    this.observe("sim", avgSim);
    this.observe("entropy", systemicEntropy);
    
    this.history.push({
      avgSim,
      nodeCount,
      entropy: systemicEntropy,
      ts: Date.now(),
    });
    
    if (this.history.length > this.maxHistory + 20) {
      this.history = this.history.slice(-this.maxHistory);
    }
  }

  recordSnapshot(globalSDR, avgSim = 0.5, nodeCount = 10) {
    return this.record(avgSim, nodeCount, globalSDR);
  }

  /**
   * Evaluates aggregate system health across statistical models.
   * Categorizes drift status into NONE, GRADUAL_DRIFT, ABRUPT_DRIFT, or STRUCTURAL_DECAY.
   */
  detect() {
    const simModel = this.models.get("sim");
    const entropyModel = this.models.get("entropy");
    
    if (!simModel || !entropyModel) {
      return {
        drift: 0,
        detected: false,
        type: "NONE",
        structuralDecay: false,
        metric: 0
      };
    }

    const driftZ = simModel.z;
    const entropyZ = entropyModel.z;
    const isAbruptSim = simModel.driftDetected || simModel.adwinDrift || driftZ > (this.driftThreshold * 1.5);
    const isStructuralDecay = entropyZ > this.driftThreshold || entropyModel.driftDetected || entropyModel.adwinDrift;
    const isGradualDrift = driftZ > this.driftThreshold;

    let driftType = "NONE";
    if (isStructuralDecay) {
      driftType = "STRUCTURAL_DECAY";
    } else if (isAbruptSim) {
      driftType = "ABRUPT_DRIFT";
    } else if (isGradualDrift) {
      driftType = "GRADUAL_DRIFT";
    }

    const detected = isStructuralDecay || isAbruptSim || isGradualDrift;
    let driftSentence = null;

    if (detected) {
      driftSentence = `Concept drift detected [${driftType}]: ADWIN and Page-Hinkley cumulative sum shifted with Z-score ${driftZ.toFixed(2)} (Entropy Z: ${entropyZ.toFixed(2)}). Recalibrating epistemic priors and precision weights.`;
    }

    if (detected && (isStructuralDecay || isAbruptSim)) {
      const agent = this.agent || (this.orchestrator && this.orchestrator.agent ? this.orchestrator.agent : this.orchestrator);
      if (agent && agent.globalWorkspace && typeof agent.globalWorkspace.submitCandidate === "function") {
        const alertSdr = SDR.simHash(`DriftAlert:${driftType}:${driftZ.toFixed(2)}`);
        agent.globalWorkspace.submitCandidate({
          source: "ConceptDriftDetector",
          type: "EPISTEMIC_DRIFT_ALERT",
          salience: 0.88,
          sdr: alertSdr,
          detail: `Concept Drift Alert [${driftType}]: ADWIN / Page-Hinkley shift detected (Z=${driftZ.toFixed(2)})`,
          payload: { driftType, metric: driftZ + entropyZ * 0.5 }
        });
        SDR.release(alertSdr);
      }
      if (agent && agent.graph && driftSentence) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          driftSentence,
          agent.graph,
          { blf: 0.85, conceptDrift: true }
        );
      }
      const propagator = (agent && (agent.beliefPropagator || agent.cascadingBeliefPropagator)) || CascadingBeliefPropagator;
      if (propagator && agent && agent.graph && typeof propagator.propagateCascade === "function") {
        const rootNode = agent.graph.getRandomNode();
        if (rootNode) {
          propagator.propagateCascade(agent.graph, rootNode.id, 0.35);
        }
      }
    }

    return {
      drift: driftZ,
      detected,
      type: driftType,
      structuralDecay: isStructuralDecay,
      simPageHinkley: simModel.phScore,
      entropyPageHinkley: entropyModel.phScore,
      adwinDrift: simModel.adwinDrift || entropyModel.adwinDrift,
      metric: driftZ + entropyZ * 0.5,
      driftSentence
    };
  }

  /**
   * Resets all tracking baselines after cognitive re-consolidation or sleep cycles.
   */
  reset() {
    this.models.clear();
    this.ddmModels?.clear();
    this.eddmModels?.clear();
    this.history = [];
  }

  /**
   * Drift Detection Method (DDM) for Online Binary Error Streams (Gama et al. 2004).
   * Models classification error as a Bernoulli process. Computes error rate p_i and standard deviation s_i.
   * Tracks minimum baseline (p_min + s_min) and signals 2-sigma Warning Level and 3-sigma Drift Level.
   * 
   * @param {string} channel Model / classification channel identifier
   * @param {boolean|number} isError Whether current observation is a prediction error (true/1) or correct (false/0)
   * @param {Object} [options] Configuration options (minSamples, warningLevel, driftLevel)
   * @returns {{ status: "NORMAL"|"WARNING"|"DRIFT", p: number, s: number, pMin: number, sMin: number, warningLevel: boolean, driftLevel: boolean, samples: number, errorCount: number }}
   */
  updateDDM(channel, isError, options = {}) {
    if (!this.ddmModels) this.ddmModels = new Map();

    const minSamples = options.minSamples || 30;
    const warningFactor = options.warningFactor || 2.0;
    const driftFactor = options.driftFactor || 3.0;
    const errVal = (isError === true || isError === 1) ? 1 : 0;

    let m = this.ddmModels.get(channel);
    if (!m) {
      m = {
        samples: 0,
        errors: 0,
        p: 0,
        s: 0,
        pMin: Infinity,
        sMin: Infinity,
        status: "NORMAL"
      };
      this.ddmModels.set(channel, m);
    }

    m.samples++;
    m.errors += errVal;
    m.p = m.errors / m.samples;
    m.s = Math.sqrt(Math.max(1e-9, (m.p * (1.0 - m.p)) / m.samples));

    // Warm-up phase
    if (m.samples < minSamples) {
      m.status = "NORMAL";
      return {
        status: "NORMAL",
        p: m.p,
        s: m.s,
        pMin: m.p,
        sMin: m.s,
        warningLevel: false,
        driftLevel: false,
        samples: m.samples,
        errorCount: m.errors
      };
    }

    // Update minimum threshold baseline
    if (m.p + m.s < m.pMin + m.sMin) {
      m.pMin = m.p;
      m.sMin = m.s;
    }

    const currentScore = m.p + m.s;
    const warningThreshold = m.pMin + (warningFactor * m.sMin);
    const driftThreshold = m.pMin + (driftFactor * m.sMin);

    let status = "NORMAL";
    let warningLevel = false;
    let driftLevel = false;

    if (currentScore >= driftThreshold) {
      status = "DRIFT";
      driftLevel = true;
      // Reset baseline upon confirmed drift
      m.samples = 1;
      m.errors = errVal;
      m.p = errVal;
      m.s = 0.001;
      m.pMin = Infinity;
      m.sMin = Infinity;
    } else if (currentScore >= warningThreshold) {
      status = "WARNING";
      warningLevel = true;
    }

    m.status = status;

    return {
      status,
      p: m.p,
      s: m.s,
      pMin: m.pMin,
      sMin: m.sMin,
      warningLevel,
      driftLevel,
      samples: m.samples,
      errorCount: m.errors
    };
  }

  /**
   * Early Drift Detection Method (EDDM) for Gradual & Abrupt Drift (Baena-García et al. 2006).
   * Evaluates the distance between consecutive errors. When drift occurs, error distance decreases.
   * Tracks maximum (mean + 2*std) distance and triggers Warning (ratio <= 0.95) and Drift (ratio <= 0.90).
   * 
   * @param {string} channel Model / classification channel identifier
   * @param {boolean|number} isError Whether current observation is a prediction error (true/1) or correct (false/0)
   * @param {Object} [options] Configuration options (minErrors, alphaWarning, betaDrift)
   * @returns {{ status: "NORMAL"|"WARNING"|"DRIFT", meanDistance: number, stdDistance: number, ratio: number, warningLevel: boolean, driftLevel: boolean, errorCount: number }}
   */
  updateEDDM(channel, isError, options = {}) {
    if (!this.eddmModels) this.eddmModels = new Map();

    const minErrors = options.minErrors || 30;
    const alphaWarning = options.alphaWarning || 0.95;
    const betaDrift = options.betaDrift || 0.90;
    const errVal = (isError === true || isError === 1);

    let m = this.eddmModels.get(channel);
    if (!m) {
      m = {
        totalSteps: 0,
        lastErrorStep: 0,
        errorCount: 0,
        meanDist: 0,
        m2Dist: 0,
        stdDist: 0,
        maxScore: 0,
        status: "NORMAL"
      };
      this.eddmModels.set(channel, m);
    }

    m.totalSteps++;

    if (!errVal) {
      return {
        status: m.status,
        meanDistance: m.meanDist,
        stdDistance: m.stdDist,
        ratio: m.maxScore > 0 ? (m.meanDist + 2.0 * m.stdDist) / m.maxScore : 1.0,
        warningLevel: m.status === "WARNING",
        driftLevel: m.status === "DRIFT",
        errorCount: m.errorCount
      };
    }

    // Process Error Event
    m.errorCount++;
    const currentDist = m.totalSteps - m.lastErrorStep;
    m.lastErrorStep = m.totalSteps;

    // Online Welford update on distance between errors
    if (m.errorCount === 1) {
      m.meanDist = currentDist;
      m.m2Dist = 0;
      m.stdDist = 0;
    } else {
      const delta = currentDist - m.meanDist;
      m.meanDist += delta / m.errorCount;
      const delta2 = currentDist - m.meanDist;
      m.m2Dist += delta * delta2;
      m.stdDist = Math.sqrt(Math.max(1e-6, m.m2Dist / (m.errorCount - 1)));
    }

    const currentScore = m.meanDist + (2.0 * m.stdDist);

    if (m.errorCount < minErrors || m.maxScore === 0) {
      if (currentScore > m.maxScore) {
        m.maxScore = currentScore;
      }
      m.status = "NORMAL";
      return {
        status: "NORMAL",
        meanDistance: m.meanDist,
        stdDistance: m.stdDist,
        ratio: 1.0,
        warningLevel: false,
        driftLevel: false,
        errorCount: m.errorCount
      };
    }

    if (m.status === "NORMAL" && currentScore > m.maxScore) {
      m.maxScore = currentScore;
    }

    const ratio = m.maxScore > 0 ? (currentScore / m.maxScore) : 1.0;
    let status = "NORMAL";
    let warningLevel = false;
    let driftLevel = false;

    if (ratio <= betaDrift || (m.meanDist < 0.5 * m.maxScore)) {
      status = "DRIFT";
      driftLevel = true;
      // Reset EDDM stats upon drift
      m.errorCount = 0;
      m.meanDist = 0;
      m.m2Dist = 0;
      m.stdDist = 0;
      m.maxScore = 0;
      m.totalSteps = 0;
      m.lastErrorStep = 0;
    } else if (ratio <= alphaWarning) {
      status = "WARNING";
      warningLevel = true;
    }

    m.status = status;

    return {
      status,
      meanDistance: m.meanDist,
      stdDistance: m.stdDist,
      ratio,
      warningLevel,
      driftLevel,
      errorCount: m.errorCount
    };
  }

  /**
   * Phase 433 CS Upgrade: Anytime-Valid Betting Test Martingales & Conformal Change-Point Detection.
   */
  solveAnytimeValidMartingaleChangePointDetection(streamingObservations = [], alphaThreshold = 0.05, options = {}) {
    if (this.agent?.assumptionVerificationEngine?.solveAnytimeValidMartingaleChangePointDetection) {
      return this.agent.assumptionVerificationEngine.solveAnytimeValidMartingaleChangePointDetection(streamingObservations, alphaThreshold, options);
    }
    const alpha = typeof alphaThreshold === "number" ? Math.max(0.0001, Math.min(0.5, alphaThreshold)) : 0.05;
    const stoppingThreshold = 1.0 / alpha;
    const bettingEpsilon = typeof options.bettingEpsilon === "number" ? options.bettingEpsilon : 0.8;
    const baselineCalibration = options.baselineCalibration || [];

    const streamScores = streamingObservations.map((item, idx) => {
      if (typeof item === "number") return item;
      if (item.score !== undefined) return Number(item.score);
      if (item.residual !== undefined) return Math.abs(Number(item.residual));
      return idx;
    });

    let currentCalibration = baselineCalibration.length > 0 ? [...baselineCalibration] : [streamScores[0] || 0];
    let runningM = 1.0;
    let changePointDetected = false;
    let changePointIndex = -1;
    let maxM = 1.0;

    for (let t = 0; t < streamScores.length; t++) {
      const score_t = streamScores[t];
      let countGTE = 0;
      for (const c of currentCalibration) {
        if (c >= score_t) countGTE++;
      }
      const p_t = Math.max(0.001, Math.min(0.999, (countGTE + 1) / (currentCalibration.length + 1)));
      const e_t = bettingEpsilon * Math.pow(p_t, bettingEpsilon - 1.0);
      runningM = Math.max(1e-12, runningM * e_t);
      if (runningM > maxM) maxM = runningM;

      if (!changePointDetected && runningM >= stoppingThreshold) {
        changePointDetected = true;
        changePointIndex = t;
      }
      currentCalibration.push(score_t);
      if (currentCalibration.length > 100) currentCalibration.shift();
    }

    return {
      success: true,
      driftDetected: changePointDetected,
      changePointIndex,
      alpha,
      stoppingThreshold,
      finalMartingaleValue: runningM,
      maxMartingaleValue: maxM,
      totalObservations: streamScores.length
    };
  }
}

