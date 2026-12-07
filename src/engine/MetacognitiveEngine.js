import { SDR } from "../structs.js";
import { bus } from "../bus.js";
import { BitIntel } from "../BitIntel.js";
import { Bitwise, Sys } from "../utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { QuantumCognitionEngine } from "./QuantumCognitionEngine.js";
import { BitwiseSelfOptimizer } from "./BitwiseSelfOptimizer.js";
import { ProbabilisticEngine } from "./ProbabilisticEngine.js";
import { EvolutionaryEngine } from "./EvolutionaryEngine.js";
import { AssumptionVerificationEngine } from "./AssumptionVerificationEngine.js";

/**
 * Phase 16 & Phase 60: Deep Metacognition & Introspective Error-Correction
 * Calculates Epistemic Uncertainty by measuring sparsity, topological graph voids,
 * Expected Information Gain (EIG), and conflict in the NeuroSymbolicReasoner and ForwardModel.
 */
export class MetacognitiveEngine {
  constructor(agent) {
    this.agent = agent;
    this.uncertaintyThreshold = 0.75;
    this.temperature = 1.2; // Platt scaling calibration temperature
    this.calibrationHistory = []; // Array<{ confidence: number, outcome: number, timestamp: number }>
    this.maxCalibrationSamples = 500;
  }

  /**
   * Platt-scaled, temperature-calibrated subjective confidence estimation:
   * Maps raw similarity/activation logits to calibrated posterior belief probabilities.
   */
  calibrateConfidence(rawScore, bias = 0.5) {
    const logit = (rawScore - bias) / this.temperature;
    return 1.0 / (1.0 + Math.exp(-logit * 4.0));
  }

  /**
   * Expected Information Gain (EIG) in Shannon bits:
   * Evaluates the epistemic value of an active investigation/forage action:
   * EIG = H(Prior) - E[H(Posterior)]
   */
  calculateExpectedInformationGain(priorDistribution, likelihoodMatrix) {
    // priorDistribution: Array of probabilities summing to 1.0
    // likelihoodMatrix: Array of outcome likelihood distributions
    let priorEntropy = 0;
    for (const p of priorDistribution) {
      if (p > 1e-9) priorEntropy -= p * Math.log2(p);
    }

    let expectedPosteriorEntropy = 0;
    for (let outcome = 0; outcome < likelihoodMatrix.length; outcome++) {
      const outcomeLikelihoods = likelihoodMatrix[outcome];
      let pOutcome = 0;
      for (let i = 0; i < priorDistribution.length; i++) {
        pOutcome += priorDistribution[i] * (outcomeLikelihoods[i] || 1e-6);
      }

      if (pOutcome > 1e-9) {
        let postEntropy = 0;
        for (let i = 0; i < priorDistribution.length; i++) {
          const post = (priorDistribution[i] * (outcomeLikelihoods[i] || 1e-6)) / pOutcome;
          if (post > 1e-9) postEntropy -= post * Math.log2(post);
        }
        expectedPosteriorEntropy += pOutcome * postEntropy;
      }
    }

    return Math.max(0, priorEntropy - expectedPosteriorEntropy);
  }

  /**
   * Calculates the current epistemic uncertainty for a given goal or concept.
   * Epistemic uncertainty arises from missing knowledge (sparsity), topological graph voids,
   * or conflicting knowledge (high prediction error in active inference).
   * 
   * @param {string} goalText The target goal
   * @param {SDR|null} contextSDR The semantic context (optional)
   * @returns {number} Uncertainty score [0.0, 1.0]
   */
  calculateEpistemicUncertainty(goalText, contextSDR) {
    let sparsityPenalty = 0.0;
    let conflictPenalty = 0.0;
    
    let localSDR = contextSDR;
    let shouldRelease = false;
    if (!localSDR) {
       localSDR = SDR.simHash(goalText);
       shouldRelease = true;
    }
    
    // 1. Measure sparsity in the NeuroSymbolicReasoner
    if (this.agent && this.agent.reasoning && this.agent.reasoning.logicEngine) {
      const nsr = this.agent.reasoning.logicEngine.nsr;
      if (nsr && nsr.weights) {
        let activeConnections = 0;
        let totalConnections = 0;
        const activeBits = localSDR.getActiveBits();
        
        for (let i = 0; i < Math.min(activeBits.length, 50); i++) {
          const bitIndex = activeBits[i];
          const rowOffset = bitIndex * 256;
          for (let j = 0; j < 256; j++) {
            const wIdx = rowOffset + j;
            if (wIdx < nsr.weights.length) {
              const weight = nsr.weights[wIdx];
              if (Math.abs(weight) > 0.1) activeConnections++;
              totalConnections++;
            }
          }
        }
        
        if (totalConnections > 0) {
          const density = activeConnections / totalConnections;
          sparsityPenalty = Math.max(0, 1.0 - (density * 5));
        }
      }
    }

    // 2. Measure prediction conflict (Free Energy) from Active Inference
    if (this.agent && this.agent.reasoning && this.agent.reasoning.activeInference) {
      const surprise = this.agent.reasoning.activeInference.lastSurprise || 0;
      conflictPenalty = Math.min(1.0, surprise);
    }

    // 3. Measure 4-Level Octet Forest Grounding Penalty
    let forestPenalty = 0.0;
    const forestReasoner = this.agent?.forestReasoner || this.agent?.memory?.forestReasoner || (typeof window !== "undefined" && window.Octopus?.memory?.forestReasoner);
    const graphNodes = this.agent?.graph?.nodes || (typeof window !== "undefined" && window.Octopus?.memory?.graph?.nodes);
    
    if (forestReasoner && graphNodes && graphNodes.size > 0) {
      const forestRes = forestReasoner.reasonOverOctetForest(localSDR, graphNodes);
      if (!forestRes || forestRes.confidence < 0.15) {
        forestPenalty = 0.5;
      } else {
        if (forestRes.bestDomain) forestPenalty = 0.0;
        else if (forestRes.rootNode) forestPenalty = 0.15;
        else forestPenalty = 0.3;
      }
    }

    // 4. Topological Graph Void Detection (Isolated concept penalty)
    let topologicalVoidPenalty = 0.0;
    if (this.agent && this.agent.graph && this.agent.graph.nodes) {
      const conceptId = Sys.hash(goalText);
      const targetNode = this.agent.graph.nodes.get(conceptId);
      if (!targetNode || !targetNode.oIds || targetNode.oIds.length === 0) {
        topologicalVoidPenalty = 0.35; // Isolated vertex without relational edges
      } else {
        // Evaluate neighbor connectivity degree
        const degree = targetNode.oIds.length;
        topologicalVoidPenalty = Math.max(0, 0.35 - degree * 0.07);
      }
    }

    // 5. Computer Science Upgrade: Dirichlet Hypothesis Dispersion & Poincaré Hyperbolic Grounding
    let dispersionPenalty = 0.0;
    if (this.agent && this.agent.globalWorkspace && this.agent.globalWorkspace.candidates) {
      const candidates = this.agent.globalWorkspace.candidates;
      if (candidates.length > 1) {
        // Compute Shannon entropy over candidate activation distribution
        let totalAct = 0;
        for (const c of candidates) totalAct += (c.priority || 1.0);
        if (totalAct > 0) {
          let entropy = 0;
          for (const c of candidates) {
            const p = (c.priority || 1.0) / totalAct;
            if (p > 1e-6) entropy -= p * Math.log2(p);
          }
          const maxEntropy = Math.log2(candidates.length);
          dispersionPenalty = maxEntropy > 0 ? (entropy / maxEntropy) * 0.3 : 0;
        }
      }
    }

    if (shouldRelease) {
       SDR.release(localSDR);
    }
    
    // Combine penalties (0.0 to 1.0) with normalized Bayesian weights
    const rawUncertainty = (sparsityPenalty * 0.25) + 
                           (conflictPenalty * 0.25) + 
                           (forestPenalty * 0.2) + 
                           (topologicalVoidPenalty * 0.15) +
                           (dispersionPenalty * 0.15);

    let primaryCause = "general_uncertainty";
    const weightedCauses = [
      { cause: "sparse_connections", val: sparsityPenalty * 0.25 },
      { cause: "prediction_conflict", val: conflictPenalty * 0.25 },
      { cause: "ungrounded_forest", val: forestPenalty * 0.2 },
      { cause: "topological_void", val: topologicalVoidPenalty * 0.15 },
      { cause: "hypothesis_dispersion", val: dispersionPenalty * 0.15 }
    ];
    weightedCauses.sort((a, b) => b.val - a.val);
    if (weightedCauses[0].val > 0.04) {
      primaryCause = weightedCauses[0].cause;
    }

    this.lastUncertaintyBreakdown = {
      rawUncertainty,
      sparsityPenalty,
      conflictPenalty,
      forestPenalty,
      topologicalVoidPenalty,
      dispersionPenalty,
      primaryCause
    };
    
    return Math.min(1.0, Math.max(0.0, rawUncertainty));
  }

  /**
   * Returns the detailed epistemic uncertainty breakdown and primary cause.
   * @param {string} goalText 
   * @param {SDR|null} contextSDR 
   * @returns {Object}
   */
  getEpistemicUncertaintyBreakdown(goalText, contextSDR = null) {
    this.calculateEpistemicUncertainty(goalText, contextSDR);
    return this.lastUncertaintyBreakdown || { primaryCause: "general_uncertainty", rawUncertainty: 0 };
  }

  /**
   * Evaluates if the agent should ask a clarifying question instead of acting.
   */
  shouldForageForInfo(goalText, contextSDR) {
    const uncertainty = this.calculateEpistemicUncertainty(goalText, contextSDR);
    
    // Adaptive Dynamic Thresholding using Brier Score and ECE Calibration
    let dynamicThreshold = this.uncertaintyThreshold;
    const calibration = this.computeExpectedCalibrationError();
    
    if (calibration.sampleCount > 10) {
      // If Brier Score is high (poor calibration) or ECE is high, the model is overconfident.
      // We lower the threshold to force more foraging.
      const calibrationPenalty = (calibration.brierScore * 1.5) + (calibration.ece * 0.5);
      dynamicThreshold = Math.max(0.3, this.uncertaintyThreshold - calibrationPenalty);
    }

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Epistemic Uncertainty: ${uncertainty.toFixed(2)} (Dynamic Threshold: ${dynamicThreshold.toFixed(2)}, ECE: ${calibration.ece.toFixed(3)})`
    });
    
    return uncertainty > dynamicThreshold;
  }

  /**
   * Records an empirical prediction-outcome pair to monitor calibration drift:
   * @param {number} confidence Predicted subjective probability [0.0, 1.0]
   * @param {boolean|number} outcome Actual empirical ground truth (true/false or 1/0)
   */
  recordCalibrationOutcome(confidence, outcome) {
    const conf = Math.max(0.0, Math.min(1.0, confidence));
    const out = outcome ? 1 : 0;
    this.calibrationHistory.push({
      confidence: conf,
      outcome: out,
      timestamp: Date.now()
    });

    if (this.calibrationHistory.length > this.maxCalibrationSamples) {
      this.calibrationHistory.shift();
    }
  }

  /**
   * Computes the Brier Score and Expected Calibration Error (ECE):
   * - Brier Score = (1/N) * sum((f_i - o_i)^2) (Strictly proper scoring rule, lower is better)
   * - ECE = sum_m (|B_m| / N) * |acc(B_m) - conf(B_m)| across equal-width confidence bins.
   * @param {number} numBins Number of calibration bins (default 10)
   * @returns {{ brierScore: number, ece: number, sampleCount: number, bins: Array<Object> }}
   */
  computeExpectedCalibrationError(numBins = 10) {
    const N = this.calibrationHistory.length;
    if (N === 0) {
      return { brierScore: 0, ece: 0, sampleCount: 0, bins: [] };
    }

    let sumSquaredError = 0;
    const bins = Array.from({ length: numBins }, () => ({
      count: 0,
      confidenceSum: 0,
      outcomeSum: 0
    }));

    for (const entry of this.calibrationHistory) {
      const err = entry.confidence - entry.outcome;
      sumSquaredError += err * err;

      // Assign to bin index in [0, numBins - 1]
      let bIdx = Math.floor(entry.confidence * numBins);
      if (bIdx >= numBins) bIdx = numBins - 1;
      bins[bIdx].count++;
      bins[bIdx].confidenceSum += entry.confidence;
      bins[bIdx].outcomeSum += entry.outcome;
    }

    const brierScore = sumSquaredError / N;
    let ece = 0;

    const binSummaries = bins.map((b, idx) => {
      if (b.count === 0) {
        return { bin: idx, count: 0, avgConfidence: 0, accuracy: 0, calibrationGap: 0 };
      }
      const avgConf = b.confidenceSum / b.count;
      const acc = b.outcomeSum / b.count;
      const gap = Math.abs(acc - avgConf);
      ece += (b.count / N) * gap;

      return {
        bin: idx,
        count: b.count,
        avgConfidence: avgConf,
        accuracy: acc,
        calibrationGap: gap
      };
    });

    return {
      brierScore,
      ece,
      sampleCount: N,
      bins: binSummaries
    };
  }

  /**
   * Metacognitive Dual-Process Strategy Selector (Kahneman System 1 vs. System 2 vs. Exploration):
   * Dynamically routes cognitive effort based on epistemic uncertainty, task complexity,
   * domain entrenchment, and computational resource constraints.
   * @param {string} goalText
   * @param {SDR|null} contextSDR
   * @param {Object} options
   * @returns {{ strategy: "SYSTEM_1_HEURISTIC"|"SYSTEM_2_DELIBERATIVE"|"ANALOGICAL_TRANSFER"|"ACTIVE_EPISTEMIC_FORAGING", confidence: number, reasoning: string }}
   */
  selectCognitiveStrategy(goalText, contextSDR = null, options = {}) {
    const uncertainty = this.calculateEpistemicUncertainty(goalText, contextSDR);
    const words = Sys.tokenize(goalText.toLowerCase());
    const complexity = Math.min(1.0, words.length / 15 + (options.constraintsCount || 0) * 0.15);

    // Adaptive Dynamic Thresholding
    let dynamicThreshold = this.uncertaintyThreshold;
    const calibration = this.computeExpectedCalibrationError();
    if (calibration.sampleCount > 10) {
      const calibrationPenalty = (calibration.brierScore * 1.5) + (calibration.ece * 0.5);
      dynamicThreshold = Math.max(0.3, this.uncertaintyThreshold - calibrationPenalty);
    }

    // Check if analogy candidate exists in forest
    let analogicalSalience = 0;
    const analogyEng = this.agent?.analogyEngine || this.agent?.analogy;
    if (analogyEng && typeof analogyEng.retrieveAnalogousBaseConcepts === "function") {
      let qSDR = contextSDR;
      let dynSDR = false;
      if (!qSDR) {
        qSDR = SDR.simHash(goalText);
        dynSDR = true;
      }
      try {
        const candidates = analogyEng.retrieveAnalogousBaseConcepts(qSDR, 2);
        if (candidates && candidates.length > 0 && candidates[0].score > 0.4) {
          analogicalSalience = candidates[0].score;
        }
      } finally {
        if (dynSDR && qSDR) {
          SDR.release(qSDR);
        }
      }
    }

    let strategy = "SYSTEM_1_HEURISTIC";
    let reasoning = "";

    if (uncertainty > dynamicThreshold) {
      strategy = "ACTIVE_EPISTEMIC_FORAGING";
      reasoning = `High epistemic uncertainty (${uncertainty.toFixed(2)} > ${dynamicThreshold.toFixed(2)}). Knowledge voids require targeted information gathering.`;
    } else if (complexity > 0.6 || uncertainty > (dynamicThreshold * 0.6)) {
      strategy = "SYSTEM_2_DELIBERATIVE";
      reasoning = `High task complexity (${complexity.toFixed(2)}) / moderate uncertainty (${uncertainty.toFixed(2)}). Demands formal HTN/LTL deliberative planning.`;
    } else if (analogicalSalience > 0.5) {
      strategy = "ANALOGICAL_TRANSFER";
      reasoning = `Strong analogical match detected in memory canopy (${analogicalSalience.toFixed(2)}). Prior solved relational schemas can be projected.`;
    } else {
      strategy = "SYSTEM_1_HEURISTIC";
      reasoning = `Low uncertainty (${uncertainty.toFixed(2)}) and familiar domain. Fast intuitive associative execution is sufficient.`;
    }

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Metacognitive Strategy Selection: Selected [${strategy}] - ${reasoning}`
    });

    return {
      strategy,
      confidence: 1.0 - uncertainty,
      reasoning
    };
  }

  /**
   * Value of Computation (VOC) Engine (Computational Rationality):
   * Evaluates whether investing CPU compute cycles into deep deliberation (e.g. MCTS lookahead,
   * formal SAT verification, or HTN decomposition) yields positive expected decision quality gain
   * over immediate intuitive action execution.
   * VOC(alpha) = E[ max_a Q'(s, a) - Q'(s, a_0) ] - Cost(alpha)
   * @param {Array<{ name: string, baseUtility: number, uncertaintyVariance?: number }>} candidateActions
   * @param {number} computeCostPerUnit Cost coefficient per deliberation step (default 0.02)
   * @param {number} urgency Temporal urgency / opportunity cost of delay [0.0, 1.0] (default 0.1)
   * @returns {{ shouldDeliberate: boolean, voc: number, optimalAction: string, expectedGain: number, totalCost: number, recommendedDepth: number, explanation: string }}
   */
  evaluateValueOfComputation(candidateActions, computeCostPerUnit = 0.02, urgency = 0.1) {
    if (!Array.isArray(candidateActions) || candidateActions.length === 0) {
      return { shouldDeliberate: false, voc: 0, optimalAction: "", expectedGain: 0, totalCost: 0, recommendedDepth: 0, explanation: "No actions to evaluate." };
    }

    if (candidateActions.length === 1) {
      return {
        shouldDeliberate: false,
        voc: 0,
        optimalAction: candidateActions[0].name,
        expectedGain: 0,
        totalCost: 0,
        recommendedDepth: 0,
        explanation: "Single action available; deliberation yields zero marginal information gain."
      };
    }

    // Sort by base utility (descending) to find current default choice a_0
    const sorted = [...candidateActions].sort((a, b) => (b.baseUtility || 0) - (a.baseUtility || 0));
    const a0 = sorted[0];
    const a1 = sorted[1];
    const deltaU = (a0.baseUtility || 0) - (a1.baseUtility || 0);

    // Compute variance in action values (uncertainty gap)
    let maxVariance = 0;
    for (const act of sorted) {
      const v = typeof act.uncertaintyVariance === "number" ? act.uncertaintyVariance : 0.35;
      if (v > maxVariance) maxVariance = v;
    }

    // Expected Information Gain: Higher when the leading actions have close utilities (small deltaU) and high uncertainty variance
    // G(alpha) = sigma * (phi(deltaU/sigma) + (deltaU/sigma) * Phi(-deltaU/sigma))
    const sigma = Math.max(0.01, Math.sqrt(maxVariance));
    const normalizedGap = deltaU / sigma;
    // Standard normal PDF and CDF approximations
    const pdf = Math.exp(-0.5 * normalizedGap * normalizedGap) / Math.sqrt(2 * Math.PI);
    const cdf = 1.0 / (1.0 + Math.exp(-1.702 * (-normalizedGap)));
    const expectedImprovement = sigma * (pdf + normalizedGap * cdf);

    // Computational Cost: Compute budget + urgency cost
    const baseIterations = 10;
    const computeCost = baseIterations * computeCostPerUnit;
    const delayCost = urgency * 0.15;
    const totalCost = computeCost + delayCost;

    const voc = expectedImprovement - totalCost;
    const shouldDeliberate = voc > 0.01;

    // Scale recommended search depth proportionally to VOC and uncertainty
    const recommendedDepth = shouldDeliberate
      ? Math.max(2, Math.min(8, Math.round(2 + voc * 10 + maxVariance * 5)))
      : 1;

    return {
      shouldDeliberate,
      voc,
      optimalAction: a0.name,
      expectedGain: expectedImprovement,
      totalCost,
      recommendedDepth,
      explanation: shouldDeliberate
        ? `VOC Positive (${voc.toFixed(3)} > 0): Expected decision gain (${expectedImprovement.toFixed(3)}) exceeds computation cost (${totalCost.toFixed(3)}). Recommended deliberation depth: ${recommendedDepth}.`
        : `VOC Negative (${voc.toFixed(3)} <= 0): Immediate action '${a0.name}' is computationally optimal under current urgency.`
    };
  }

  /**
   * Nelson & Narens Meta-Memory Monitoring Framework (Nelson & Narens 1990 / Koriat 1997):
   * Monitors epistemic memory access across four introspective cognitive indicators:
   * 1. Ease-of-Learning (EOL): Prospective judgment of encoding difficulty.
   * 2. Judgments-of-Learning (JOL): Post-encoding prediction of future retrieval probability.
   * 3. Feeling-of-Knowing (FOK): Memory accessibility prediction during retrieval failure.
   * 4. Retrospective Confidence (RC): Calibrated certainty in retrieved candidate accuracy.
   * @param {string} queryText Target retrieval query
   * @param {Array<{ id: string, label: string, score: number, sdr?: SDR }>} retrievedCandidates Retrieved memory items
   * @param {SDR} [cueSDR] Hyperdimensional query cue
   * @returns {{ eol: number, jol: number, fok: number, retrospectiveConfidence: number, cueFamiliarity: number, recommendation: "ACCEPT_RETRIEVAL"|"DEEPEN_ASSOCIATIVE_SEARCH"|"EXPLORE_NOVELTY", explanation: string }}
   */
  evaluateMetaMemory(queryText, retrievedCandidates = [], cueSDR = null) {
    let localCue = cueSDR;
    let dynCue = false;
    if (!localCue) {
      localCue = SDR.simHash(queryText || "query");
      dynCue = true;
    }

    // 1. Cue Familiarity & Target Accessibility
    let maxSim = 0.0;
    let avgSim = 0.0;
    let sumScore = 0.0;

    for (const item of retrievedCandidates) {
      const s = typeof item.score === "number" ? item.score : 0.5;
      sumScore += s;
      if (s > maxSim) maxSim = s;
      if (item.sdr && localCue) {
        const sim = localCue.hybridSimilarity(item.sdr);
        if (sim > maxSim) maxSim = sim;
      }
    }

    const candidateCount = retrievedCandidates.length;
    avgSim = candidateCount > 0 ? sumScore / candidateCount : 0.0;

    // Accessibility score based on match volume and activation strength
    const accessibility = Math.min(1.0, (maxSim * 0.7) + (candidateCount > 0 ? 0.3 : 0.0));
    const cueFamiliarity = Math.min(1.0, maxSim);

    // 2. Ease-of-Learning (EOL)
    // Low semantic collision/entropy implies easier encoding
    const eol = Math.max(0.1, Math.min(1.0, 1.0 - (maxSim > 0.8 ? 0.1 : 0.4)));

    // 3. Judgments-of-Learning (JOL)
    // Predictive retention grounded in similarity and coherence
    const jol = Math.max(0.0, Math.min(1.0, (cueFamiliarity * 0.6) + (avgSim * 0.4)));

    // 4. Feeling-of-Knowing (FOK)
    // High cue familiarity + moderate accessibility = strong feeling of knowing despite partial recall
    const fok = Math.max(0.0, Math.min(1.0, (cueFamiliarity * 0.65) + (accessibility * 0.35)));

    // 5. Calibrated Retrospective Confidence (RC)
    // Calibrate top candidate score via Platt scaling
    const topScore = retrievedCandidates.length > 0 ? (retrievedCandidates[0].score || maxSim) : 0.0;
    const retrospectiveConfidence = this.calibrateConfidence(topScore, 0.4);

    // 6. Strategic Meta-Memory Recommendation
    let recommendation = "ACCEPT_RETRIEVAL";
    let explanation = "";

    if (retrospectiveConfidence >= 0.75 && topScore >= 0.6) {
      recommendation = "ACCEPT_RETRIEVAL";
      explanation = `Retrospective confidence high (${(retrospectiveConfidence * 100).toFixed(1)}%). Memory retrieval accepted without extra search.`;
    } else if (fok >= 0.45 || (candidateCount > 0 && retrospectiveConfidence >= 0.35)) {
      recommendation = "DEEPEN_ASSOCIATIVE_SEARCH";
      explanation = `FOK is significant (${(fok * 100).toFixed(1)}%) despite sub-threshold immediate confidence (${(retrospectiveConfidence * 100).toFixed(1)}%). Triggering deep associative memory expansion.`;
    } else {
      recommendation = "EXPLORE_NOVELTY";
      explanation = `Low FOK (${(fok * 100).toFixed(1)}%) and low retrieval confidence. Information is genuinely novel or unencoded; initiating epistemic learning.`;
    }

    if (dynCue && localCue) {
      SDR.release(localCue);
    }

    return {
      eol,
      jol,
      fok,
      retrospectiveConfidence,
      cueFamiliarity,
      recommendation,
      explanation
    };
  }

  /**
   * Split Conformal Prediction & Conformal Risk Control (Vovk, Gammerman, & Shafer 2005; Angelopoulos & Bates 2021):
   * Provides finite-sample, distribution-free statistical coverage guarantees:
   *   P(Y \in C(X)) >= 1 - alpha
   * Evaluates calibration nonconformity scores, derives the empirical quantile cutoff, and constructs
   * conformal prediction sets with rigorous conformal p-values for decision boundaries and hypothesis testing.
   *
   * @param {Array<number|{score: number}>} calibrationScores Calibration set nonconformity scores (e.g. 1 - p(y))
   * @param {Array<{label: string, score: number, prob?: number}>} candidateScores Candidates to evaluate
   * @param {number} [alpha=0.1] Significance error level (1 - alpha = target coverage, e.g. 0.1 for 90% coverage)
   * @param {Object} [options]
   * @param {boolean} [options.allowEmpty=false] Whether to allow empty prediction sets
   * @returns {{
   *   predictionSet: Array<{ label: string, nonconformityScore: number, pValue: number, inSet: boolean }>,
   *   allCandidates: Array<{ label: string, nonconformityScore: number, pValue: number, inSet: boolean }>,
   *   quantileCutoff: number,
   *   targetCoverage: number,
   *   sampleSize: number,
   *   setCardinality: number,
   *   isSingleton: boolean,
   *   isEmpty: boolean,
   *   explanation: string
   * }}
   */
  predictConformalSet(calibrationScores = [], candidateScores = [], alpha = 0.1, options = {}) {
    const safeAlpha = Math.max(0.001, Math.min(0.5, alpha));
    const targetCoverage = 1.0 - safeAlpha;
    const allowEmpty = options.allowEmpty || false;

    // Extract numerical scores
    const calScores = (calibrationScores || [])
      .map(item => (typeof item === "number" ? item : item?.score))
      .filter(s => typeof s === "number" && !isNaN(s))
      .sort((a, b) => a - b);

    const n = calScores.length;

    // Normalizing candidates
    const candidates = (candidateScores || []).map(item => {
      const label = item.label || item.name || item.id || "unknown";
      const nonconf = typeof item.score === "number" ? item.score : (typeof item.prob === "number" ? 1.0 - item.prob : 0.5);
      return {
        label,
        nonconformityScore: nonconf
      };
    });

    if (n === 0) {
      // Fallback: no calibration data, include all candidates
      const fallbackSet = candidates.map(c => ({
        label: c.label,
        nonconformityScore: c.nonconformityScore,
        pValue: 1.0,
        inSet: true
      }));
      return {
        predictionSet: fallbackSet,
        allCandidates: fallbackSet,
        quantileCutoff: 1.0,
        targetCoverage,
        sampleSize: 0,
        setCardinality: fallbackSet.length,
        isSingleton: fallbackSet.length === 1,
        isEmpty: fallbackSet.length === 0,
        explanation: "No calibration data available. Conformal set uncalibrated (retained all candidates)."
      };
    }

    // Compute conformal quantile:
    // q_val = calScores[ceil((n + 1)(1 - alpha)) - 1]
    const quantileIndex = Math.ceil((n + 1) * targetCoverage) - 1;
    let quantileCutoff;
    if (quantileIndex >= n) {
      quantileCutoff = Infinity; // Infinite cutoff guarantees coverage
    } else {
      const idx = Math.max(0, quantileIndex);
      quantileCutoff = calScores[idx];
    }

    // Evaluate conformal p-values for all candidate hypotheses
    // p-value(c) = (1 + count(s_i >= s_c)) / (n + 1)
    const evaluated = candidates.map(c => {
      let countGreaterOrEqual = 0;
      for (let i = 0; i < n; i++) {
        if (calScores[i] >= c.nonconformityScore) {
          countGreaterOrEqual++;
        }
      }
      const pValue = (1 + countGreaterOrEqual) / (n + 1);
      const inSet = c.nonconformityScore <= quantileCutoff;
      return {
        label: c.label,
        nonconformityScore: Math.round(c.nonconformityScore * 10000) / 10000,
        pValue: Math.round(pValue * 10000) / 10000,
        inSet
      };
    });

    let predictionSet = evaluated.filter(c => c.inSet);

    // If set is empty and !allowEmpty, include candidate with lowest nonconformity score
    if (predictionSet.length === 0 && !allowEmpty && evaluated.length > 0) {
      const best = evaluated.slice().sort((a, b) => a.nonconformityScore - b.nonconformityScore)[0];
      best.inSet = true;
      predictionSet = [best];
    }

    const isSingleton = predictionSet.length === 1;
    const isEmpty = predictionSet.length === 0;

    const explanation = `Conformal Prediction Set derived at ${(targetCoverage * 100).toFixed(1)}% guaranteed coverage (Quantile Cutoff q̂=${quantileCutoff === Infinity ? "∞" : quantileCutoff.toFixed(4)}, N=${n} calibration samples, Set Size: ${predictionSet.length}/${evaluated.length}).`;

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const conformalSentence = `Conformal Prediction Set: Derived set of size ${predictionSet.length}/${evaluated.length} with ${(targetCoverage * 100).toFixed(1)}% coverage guarantee (Cutoff q̂=${quantileCutoff === Infinity ? "∞" : quantileCutoff.toFixed(4)}).`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        conformalSentence,
        graphInstance,
        { blf: targetCoverage, conformalPrediction: true }
      );
    }
    ThoughtLogger.appendScratchpad(conformalSentence).catch(() => {});

    return {
      predictionSet,
      allCandidates: evaluated,
      quantileCutoff,
      targetCoverage,
      sampleSize: n,
      setCardinality: predictionSet.length,
      isSingleton,
      isEmpty,
      explanation,
      conformalSentence
    };
  }

  /**
   * Phase 390 CS Upgrade: Information-Theoretic Epistemic vs. Aleatoric Uncertainty Decomposition.
   * Formally decomposes Total Predictive Uncertainty (Shannon Entropy) into:
   * 1. Aleatoric Uncertainty: Expected entropy across individual model beliefs E_M[H(p^(m))] (data noise / irreducible stochasticity).
   * 2. Epistemic Uncertainty: Mutual Information I(Y; \theta | x) = H(\bar{p}) - E_M[H(p^(m))] (model parameter ambiguity / reducible knowledge gap).
   * 3. Epistemic Ratio & Action Recommendation: Gating between active epistemic foraging vs. risk hedging.
   *
   * @param {Array<Array<number>|Object>} ensembleDistributions Array of M probability distributions over K categories
   * @param {Object} [options] Options for calculation and category labels
   * @param {string[]} [options.labels] Outcome category labels
   * @param {number} [options.epistemicThreshold=0.4] Threshold to trigger epistemic foraging
   * @returns {{
   *   totalUncertainty: number,
   *   aleatoricUncertainty: number,
   *   epistemicUncertainty: number,
   *   epistemicRatio: number,
   *   meanDistribution: Array<{ label: string, prob: number, variance: number }>,
   *   recommendedAction: "ACTION_FORAGE_INFORMATION"|"ACTION_HEDGE_RISK"|"ACTION_CONFIDENT_EXECUTE",
   *   explanation: string
   * }}
   */
  decomposeUncertainty(ensembleDistributions = [], options = {}) {
    if (!Array.isArray(ensembleDistributions) || ensembleDistributions.length === 0) {
      return {
        totalUncertainty: 0,
        aleatoricUncertainty: 0,
        epistemicUncertainty: 0,
        epistemicRatio: 0,
        meanDistribution: [],
        recommendedAction: "ACTION_CONFIDENT_EXECUTE",
        explanation: "Empty predictive ensemble provided."
      };
    }

    const M = ensembleDistributions.length;
    // Normalize format to numeric arrays
    const normalizedEnsemble = [];
    let numClasses = 0;

    for (const dist of ensembleDistributions) {
      let probs = [];
      if (Array.isArray(dist)) {
        probs = dist.map(v => (typeof v === "number" ? Math.max(0, v) : 0));
      } else if (dist && typeof dist === "object") {
        probs = Object.values(dist).map(v => (typeof v === "number" ? Math.max(0, v) : 0));
      }
      const sum = probs.reduce((a, b) => a + b, 0);
      if (sum > 0) {
        probs = probs.map(p => p / sum);
      } else if (probs.length > 0) {
        probs = probs.map(() => 1 / probs.length);
      }
      if (probs.length > numClasses) numClasses = probs.length;
      normalizedEnsemble.push(probs);
    }

    if (numClasses === 0) {
      return {
        totalUncertainty: 0,
        aleatoricUncertainty: 0,
        epistemicUncertainty: 0,
        epistemicRatio: 0,
        meanDistribution: [],
        recommendedAction: "ACTION_CONFIDENT_EXECUTE",
        explanation: "Zero outcome classes in ensemble."
      };
    }

    // Pad distributions if lengths differ
    for (let m = 0; m < M; m++) {
      while (normalizedEnsemble[m].length < numClasses) {
        normalizedEnsemble[m].push(0);
      }
    }

    const eps = 1e-12;
    const labels = options.labels || Array.from({ length: numClasses }, (_, i) => `Class_${i}`);

    // 1. Mean Predictive Distribution: \bar{p}_k = (1/M) \sum_{m=1}^M p_k^{(m)}
    const meanProbs = new Float64Array(numClasses);
    for (let k = 0; k < numClasses; k++) {
      let sumK = 0;
      for (let m = 0; m < M; m++) {
        sumK += normalizedEnsemble[m][k];
      }
      meanProbs[k] = sumK / M;
    }

    // 2. Total Uncertainty: H(\bar{p}) = -\sum_k \bar{p}_k \log_2(\bar{p}_k)
    let totalUncertainty = 0;
    for (let k = 0; k < numClasses; k++) {
      const p = meanProbs[k];
      if (p > eps) {
        totalUncertainty -= p * Math.log2(p);
      }
    }

    // 3. Expected Aleatoric Uncertainty: E_M[H(p^(m))] = (1/M) \sum_{m=1}^M [ -\sum_k p_k^{(m)} \log_2(p_k^{(m)}) ]
    let sumSampleEntropies = 0;
    for (let m = 0; m < M; m++) {
      let entM = 0;
      for (let k = 0; k < numClasses; k++) {
        const p = normalizedEnsemble[m][k];
        if (p > eps) {
          entM -= p * Math.log2(p);
        }
      }
      sumSampleEntropies += entM;
    }
    const aleatoricUncertainty = sumSampleEntropies / M;

    // 4. Epistemic Uncertainty (Mutual Information): I(Y; \theta | x) = H(\bar{p}) - E_M[H(p^(m))]
    const epistemicUncertainty = Math.max(0, totalUncertainty - aleatoricUncertainty);
    const epistemicRatio = totalUncertainty > eps ? epistemicUncertainty / totalUncertainty : 0;

    // 5. Prediction Variances per class
    const meanDistribution = [];
    for (let k = 0; k < numClasses; k++) {
      let varSum = 0;
      for (let m = 0; m < M; m++) {
        const diff = normalizedEnsemble[m][k] - meanProbs[k];
        varSum += diff * diff;
      }
      meanDistribution.push({
        label: labels[k] || `Class_${k}`,
        prob: Math.round(meanProbs[k] * 10000) / 10000,
        variance: Math.round((varSum / M) * 10000) / 10000
      });
    }

    // 6. Action Guidance
    const epistemicThreshold = options.epistemicThreshold || 0.40;
    let recommendedAction = "ACTION_CONFIDENT_EXECUTE";
    let explanation = "";

    if (totalUncertainty <= 0.35) {
      recommendedAction = "ACTION_CONFIDENT_EXECUTE";
      explanation = `Low total predictive uncertainty (${totalUncertainty.toFixed(3)} bits). Proceeding with confident execution.`;
    } else if (epistemicRatio >= epistemicThreshold) {
      recommendedAction = "ACTION_FORAGE_INFORMATION";
      explanation = `High epistemic uncertainty (${epistemicUncertainty.toFixed(3)} bits, ${(epistemicRatio * 100).toFixed(1)}% of total). Ambiguity is reducible via targeted knowledge acquisition / epistemic testing.`;
    } else {
      recommendedAction = "ACTION_HEDGE_RISK";
      explanation = `High aleatoric uncertainty (${aleatoricUncertainty.toFixed(3)} bits, ${((1 - epistemicRatio) * 100).toFixed(1)}% of total). Domain is inherently stochastic; hedging policy is required.`;
    }

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const uncertaintySentence = `Metacognitive Uncertainty Decomposition: Total H=${totalUncertainty.toFixed(3)} bits (Epistemic: ${epistemicUncertainty.toFixed(3)} bits [${(epistemicRatio * 100).toFixed(1)}%], Aleatoric: ${aleatoricUncertainty.toFixed(3)} bits). Action: ${recommendedAction}.`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        uncertaintySentence,
        graphInstance,
        { blf: 0.92, uncertaintyDecomposition: true }
      );
    }
    ThoughtLogger.appendScratchpad(uncertaintySentence).catch(() => {});

    return {
      totalUncertainty: Math.round(totalUncertainty * 10000) / 10000,
      aleatoricUncertainty: Math.round(aleatoricUncertainty * 10000) / 10000,
      epistemicUncertainty: Math.round(epistemicUncertainty * 10000) / 10000,
      epistemicRatio: Math.round(epistemicRatio * 10000) / 10000,
      meanDistribution,
      recommendedAction,
      explanation,
      uncertaintySentence
    };
  }

  /**
   * Phase 413 CS Upgrade: Bayesian Decision Analysis & Value of Information (EVPI & EVSI) (Howard 1966, Raiffa & Schlaifer 1961).
   * Evaluates decision making under uncertainty by computing:
   * 1. Prior optimal action and baseline expected utility U0 = max_a E[u(a, \theta)].
   * 2. Expected Value of Perfect Information (EVPI) = E_\theta[max_a u(a, \theta)] - U0.
   * 3. Expected Value of Sample Information (EVSI) = E_y[max_a E_{\theta|y}[u(a, \theta)]] - U0.
   * 4. Expected Net Gain of Sampling (ENGS) = EVSI - Cost, providing optimal information-acquisition stopping policies.
   *
   * @param {Object|Array<number>} priorDistribution State prior distribution { [stateName]: probability }
   * @param {Object} utilityMatrix Action payoffs { [actionName]: { [stateName]: utility } }
   * @param {Array<Object>} [candidateExperiments] Array of noisy tests { id, cost, outcomes, likelihoodMatrix: { [outcome]: { [state]: P(y|state) } } }
   * @param {Object} [options]
   * @returns {Object}
   */
  evaluateExpectedValueOfInformationEVPI_EVSI(priorDistribution, utilityMatrix = {}, candidateExperiments = [], options = {}) {
    // 1. Normalize State Space & Prior Distribution
    const states = [];
    const priorProbs = {};
    let priorSum = 0;

    if (Array.isArray(priorDistribution)) {
      const stateLabels = options.stateLabels || priorDistribution.map((_, i) => `State_${i}`);
      priorDistribution.forEach((p, idx) => {
        const sName = stateLabels[idx] || `State_${idx}`;
        states.push(sName);
        priorProbs[sName] = Math.max(0, Number(p));
        priorSum += priorProbs[sName];
      });
    } else if (priorDistribution && typeof priorDistribution === "object") {
      for (const [k, v] of Object.entries(priorDistribution)) {
        const sName = String(k).trim();
        states.push(sName);
        priorProbs[sName] = Math.max(0, Number(v));
        priorSum += priorProbs[sName];
      }
    }

    if (states.length === 0 || priorSum <= 0) {
      return {
        success: false,
        error: "Invalid state prior distribution: must contain at least 1 non-zero probability state."
      };
    }

    // Normalize prior to sum to 1.0
    for (const s of states) {
      priorProbs[s] /= priorSum;
    }

    // 2. Normalize Action Space & Utility Matrix
    const actions = Object.keys(utilityMatrix);
    if (actions.length === 0) {
      return {
        success: false,
        error: "Utility matrix must contain at least 1 candidate action."
      };
    }

    const getUtility = (act, state) => {
      if (utilityMatrix[act] && utilityMatrix[act][state] !== undefined) {
        return Number(utilityMatrix[act][state]);
      }
      return 0;
    };

    // 3. Prior Decision Analysis
    const priorExpectedUtilities = {};
    let priorBestUtility = -Infinity;
    let priorBestAction = actions[0];

    for (const a of actions) {
      let eu = 0;
      for (const s of states) {
        eu += getUtility(a, s) * priorProbs[s];
      }
      priorExpectedUtilities[a] = parseFloat(eu.toFixed(4));
      if (eu > priorBestUtility) {
        priorBestUtility = eu;
        priorBestAction = a;
      }
    }

    const U0 = priorBestUtility;

    // 4. Expected Value of Perfect Information (EVPI)
    // Under perfect information: U_perfect = \sum_s P(s) * \max_a U(a, s)
    let expectedPerfectUtility = 0;
    const bestActionPerState = {};

    for (const s of states) {
      let maxUtilForState = -Infinity;
      let bestActForState = actions[0];
      for (const a of actions) {
        const u = getUtility(a, s);
        if (u > maxUtilForState) {
          maxUtilForState = u;
          bestActForState = a;
        }
      }
      bestActionPerState[s] = { action: bestActForState, utility: maxUtilForState };
      expectedPerfectUtility += maxUtilForState * priorProbs[s];
    }

    const evpi = Math.max(0, expectedPerfectUtility - U0);

    // 5. Candidate Experiments Analysis (EVSI & ENGS)
    const analyzedExperiments = [];
    let topENGS = -Infinity;
    let bestExperiment = null;

    for (const exp of candidateExperiments) {
      const expId = exp.id || exp.name || "experiment";
      const cost = Number(exp.cost || 0);
      const outcomes = Array.isArray(exp.outcomes) ? exp.outcomes : Object.keys(exp.likelihoodMatrix || {});
      const likelihood = exp.likelihoodMatrix || {};

      let expTotalExpectedUtility = 0;
      const outcomeAnalyses = [];

      for (const y of outcomes) {
        // Marginal predictive probability: P(y) = \sum_s P(y|s) * P(s)
        let pY = 0;
        for (const s of states) {
          const lk = (likelihood[y] && likelihood[y][s] !== undefined) ? Number(likelihood[y][s]) : (1.0 / outcomes.length);
          pY += lk * priorProbs[s];
        }

        if (pY < 1e-12) continue; // Impossible outcome

        // Posterior distribution: P(s|y) = P(y|s) * P(s) / P(y)
        const postProbs = {};
        for (const s of states) {
          const lk = (likelihood[y] && likelihood[y][s] !== undefined) ? Number(likelihood[y][s]) : (1.0 / outcomes.length);
          postProbs[s] = (lk * priorProbs[s]) / pY;
        }

        // Expected utility of actions under posterior
        let maxCondEU = -Infinity;
        let bestCondAction = actions[0];
        const condActionEUs = {};

        for (const a of actions) {
          let condEU = 0;
          for (const s of states) {
            condEU += getUtility(a, s) * postProbs[s];
          }
          condActionEUs[a] = parseFloat(condEU.toFixed(4));
          if (condEU > maxCondEU) {
            maxCondEU = condEU;
            bestCondAction = a;
          }
        }

        expTotalExpectedUtility += pY * maxCondEU;

        outcomeAnalyses.push({
          outcome: y,
          marginalProbability: parseFloat(pY.toFixed(4)),
          posteriorStateBeliefs: Object.fromEntries(
            Object.entries(postProbs).map(([st, pb]) => [st, parseFloat(pb.toFixed(4))])
          ),
          conditionalExpectedUtilities: condActionEUs,
          optimalConditionalAction: bestCondAction,
          maxConditionalExpectedUtility: parseFloat(maxCondEU.toFixed(4))
        });
      }

      const evsi = Math.max(0, expTotalExpectedUtility - U0);
      const engs = evsi - cost;
      const efficiency = evpi > 1e-9 ? (evsi / evpi) : 0;

      const expRes = {
        id: expId,
        cost: parseFloat(cost.toFixed(4)),
        expectedUtilityWithSampling: parseFloat(expTotalExpectedUtility.toFixed(4)),
        evsi: parseFloat(evsi.toFixed(4)),
        engs: parseFloat(engs.toFixed(4)),
        informationEfficiency: parseFloat(efficiency.toFixed(4)),
        outcomes: outcomeAnalyses
      };

      analyzedExperiments.push(expRes);

      if (engs > topENGS) {
        topENGS = engs;
        bestExperiment = expRes;
      }
    }

    // 6. Optimal Policy Recommendation
    let recommendedAction = "ACTION_COMMIT_OPTIMAL";
    let explanation = "";

    if (bestExperiment && bestExperiment.engs > 0) {
      recommendedAction = "ACTION_SAMPLE_INFORMATION";
      explanation = `Bayesian Decision Analysis (EVPI = ${evpi.toFixed(3)}): Optimal action without sampling is "${priorBestAction}" (Prior Expected Utility U0 = ${U0.toFixed(3)}). Candidate experiment "${bestExperiment.id}" has positive Expected Net Gain of Sampling (ENGS = ${bestExperiment.engs.toFixed(3)}, EVSI = ${bestExperiment.evsi.toFixed(3)}, Cost = ${bestExperiment.cost.toFixed(3)}). Recommendation: Perform experiment "${bestExperiment.id}" prior to action commitment.`;
    } else {
      recommendedAction = "ACTION_COMMIT_OPTIMAL";
      explanation = `Bayesian Decision Analysis (EVPI = ${evpi.toFixed(3)}): Optimal action without sampling is "${priorBestAction}" (Prior Expected Utility U0 = ${U0.toFixed(3)}). All candidate experiments have non-positive ENGS (sampling cost outweighs value of uncertainty reduction). Recommendation: Commit immediately to action "${priorBestAction}" without sampling.`;
    }

    return {
      success: true,
      priorBaseline: {
        optimalAction: priorBestAction,
        priorExpectedUtility: parseFloat(U0.toFixed(4)),
        actionExpectedUtilities: priorExpectedUtilities
      },
      perfectInformation: {
        expectedUtility: parseFloat(expectedPerfectUtility.toFixed(4)),
        evpi: parseFloat(evpi.toFixed(4)),
        stateContingentOptimalActions: bestActionPerState
      },
      candidateExperiments: analyzedExperiments,
      bestExperiment: bestExperiment && bestExperiment.engs > 0 ? bestExperiment : null,
      recommendedAction,
      explanation
    };
  }

  /**
   * Phase 416 CS Upgrade: Metacognitive Uncertainty Decomposition (Kendall & Gal 2017; Angelopoulos & Bates 2021).
   * Decomposes total prediction variance and entropy into irreducible Aleatoric Uncertainty \sigma^2_{aleatoric}
   * and reducible Epistemic Uncertainty \sigma^2_{epistemic} via Bayesian ensemble variance and Mutual Information I(Y; \theta | x).
   * Dynamically allocates an Epistemic Exploration Budget and arbitrates between active epistemic foraging and robust risk-averse execution.
   *
   * @param {Array<Object|Array<number>>|Object} predictionsEnsemble Ensemble of predictions or candidate hypotheses
   * @param {Array<Object|string>} [candidateActions=[]] Optional candidate actions with expected payoffs/predictions
   * @param {Object} [options={}] Options { epistemicThreshold, explorationBonusMultiplier, riskAversionFactor }
   * @returns {Object}
   */
  evaluateUncertaintyDecompositionAndEpistemicBudget(predictionsEnsemble, candidateActions = [], options = {}) {
    const {
      epistemicThreshold = 0.35,
      explorationBonusMultiplier = 1.96, // Upper Confidence Bound (95% confidence)
      riskAversionFactor = 0.5,
      confidenceLevel = 0.95
    } = options;

    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());

    // 1. Standardize Ensemble Inputs
    let ensembleSamples = []; // Array<{ mean: number, variance: number, probs?: number[] }>

    if (Array.isArray(predictionsEnsemble)) {
      predictionsEnsemble.forEach((item, idx) => {
        if (typeof item === "number") {
          ensembleSamples.push({ id: `model_${idx + 1}`, mean: item, variance: 0 });
        } else if (Array.isArray(item)) {
          // Array of discrete probabilities
          const sum = item.reduce((a, b) => a + b, 0) || 1.0;
          const probs = item.map(v => v / sum);
          ensembleSamples.push({ id: `model_${idx + 1}`, mean: probs[0] || 0, variance: 0, probs });
        } else if (item && typeof item === "object") {
          const mean = item.mean !== undefined ? Number(item.mean) : (item.y !== undefined ? Number(item.y) : (item.value !== undefined ? Number(item.value) : 0));
          const variance = item.variance !== undefined ? Number(item.variance) : (item.aleatoricVariance !== undefined ? Number(item.aleatoricVariance) : (item.noise !== undefined ? Math.pow(Number(item.noise), 2) : 0.05));
          const probs = Array.isArray(item.probabilities) ? item.probabilities : (Array.isArray(item.probs) ? item.probs : null);
          ensembleSamples.push({
            id: item.id || `model_${idx + 1}`,
            mean,
            variance: Math.max(0, variance),
            probs
          });
        }
      });
    } else if (predictionsEnsemble && typeof predictionsEnsemble === "object") {
      // Object format: { models: [...], samples: [...] }
      const list = predictionsEnsemble.models || predictionsEnsemble.samples || Object.values(predictionsEnsemble);
      return this.evaluateUncertaintyDecompositionAndEpistemicBudget(list, candidateActions, options);
    }

    if (ensembleSamples.length === 0) {
      ensembleSamples = [
        { id: "default_1", mean: 0.5, variance: 0.05 },
        { id: "default_2", mean: 0.5, variance: 0.05 }
      ];
    }

    const M = ensembleSamples.length;

    // 2. Continuous Variance Decomposition
    // \bar{y} = 1/M \sum \hat{y}_m
    const meanPrediction = ensembleSamples.reduce((acc, s) => acc + s.mean, 0) / M;

    // Epistemic Uncertainty (Between-model variance: Var_theta(E[Y|theta]))
    const epistemicVariance = ensembleSamples.reduce((acc, s) => acc + Math.pow(s.mean - meanPrediction, 2), 0) / (M > 1 ? (M - 1) : 1);

    // Aleatoric Uncertainty (Within-model expected variance: E_theta[Var(Y|theta)])
    const aleatoricVariance = ensembleSamples.reduce((acc, s) => acc + s.variance, 0) / M;

    // Total Predictive Variance
    const totalVariance = epistemicVariance + aleatoricVariance;
    const totalStdDev = Math.sqrt(Math.max(1e-12, totalVariance));
    const epistemicStdDev = Math.sqrt(Math.max(0, epistemicVariance));
    const aleatoricStdDev = Math.sqrt(Math.max(0, aleatoricVariance));

    // Epistemic Uncertainty Ratio (EUR)
    const epistemicRatio = totalVariance > 1e-9 ? Math.min(1.0, epistemicVariance / totalVariance) : 0;
    const aleatoricRatio = 1.0 - epistemicRatio;

    // 3. Information-Theoretic Entropy Decomposition (if discrete probability distributions provided)
    let entropyDecomposition = null;
    const hasDistributions = ensembleSamples.every(s => Array.isArray(s.probs) && s.probs.length > 0);

    if (hasDistributions) {
      const K = ensembleSamples[0].probs.length;
      const meanProbs = new Array(K).fill(0);

      for (let k = 0; k < K; k++) {
        for (let m = 0; m < M; m++) {
          meanProbs[k] += ensembleSamples[m].probs[k] / M;
        }
      }

      // Total Predictive Entropy: H(Y | x)
      let totalEntropy = 0;
      for (let k = 0; k < K; k++) {
        if (meanProbs[k] > 1e-12) {
          totalEntropy -= meanProbs[k] * Math.log2(meanProbs[k]);
        }
      }

      // Expected Conditional Entropy (Aleatoric): E_theta[H(Y | x, theta)]
      let expectedAleatoricEntropy = 0;
      for (let m = 0; m < M; m++) {
        let modelEnt = 0;
        for (let k = 0; k < K; k++) {
          const p = ensembleSamples[m].probs[k];
          if (p > 1e-12) modelEnt -= p * Math.log2(p);
        }
        expectedAleatoricEntropy += modelEnt / M;
      }

      // Mutual Information (Epistemic): I(Y; \theta | x) = H(Y|x) - E[H(Y|x, \theta)]
      const mutualInformation = Math.max(0, totalEntropy - expectedAleatoricEntropy);

      entropyDecomposition = {
        totalEntropyBits: parseFloat(totalEntropy.toFixed(4)),
        aleatoricEntropyBits: parseFloat(expectedAleatoricEntropy.toFixed(4)),
        epistemicMutualInfoBits: parseFloat(mutualInformation.toFixed(4)),
        epistemicEntropyRatio: totalEntropy > 1e-9 ? parseFloat((mutualInformation / totalEntropy).toFixed(4)) : 0
      };
    }

    // 4. Candidate Action Arbitration with Epistemic Exploration Bonus
    const actionsList = Array.isArray(candidateActions) ? [...candidateActions] : [];
    const analyzedActions = [];
    let bestAction = null;
    let highestArbitratedScore = -Infinity;

    for (const act of actionsList) {
      const id = typeof act === "string" ? act : (act.id || act.name || "action");
      const basePayoff = typeof act === "object" && act.expectedReward !== undefined ? Number(act.expectedReward) : (typeof act === "object" && act.mean !== undefined ? Number(act.mean) : meanPrediction);
      const actEpistemicVar = typeof act === "object" && act.epistemicVariance !== undefined ? Number(act.epistemicVariance) : epistemicVariance;
      const actAleatoricVar = typeof act === "object" && act.aleatoricVariance !== undefined ? Number(act.aleatoricVariance) : aleatoricVariance;

      const actEpistemicStd = Math.sqrt(Math.max(0, actEpistemicVar));
      const actAleatoricStd = Math.sqrt(Math.max(0, actAleatoricVar));

      // Active Exploration Bonus (Upper Confidence Bound on Epistemic uncertainty)
      const explorationBonus = explorationBonusMultiplier * actEpistemicStd;

      // Risk Penalty on Aleatoric Noise (cannot be reduced by exploration)
      const riskPenalty = riskAversionFactor * actAleatoricStd;

      // Arbitrated Acquisition Value: Q(a) + \beta \sigma_epistemic - \lambda \sigma_aleatoric
      const arbitratedValue = basePayoff + explorationBonus - riskPenalty;

      const actResult = {
        id,
        baseExpectedPayoff: parseFloat(basePayoff.toFixed(4)),
        epistemicStdDev: parseFloat(actEpistemicStd.toFixed(4)),
        aleatoricStdDev: parseFloat(actAleatoricStd.toFixed(4)),
        explorationBonus: parseFloat(explorationBonus.toFixed(4)),
        riskPenalty: parseFloat(riskPenalty.toFixed(4)),
        arbitratedScore: parseFloat(arbitratedValue.toFixed(4))
      };

      analyzedActions.push(actResult);

      if (arbitratedValue > highestArbitratedScore) {
        highestArbitratedScore = arbitratedValue;
        bestAction = actResult;
      }
    }

    // 5. Dynamic Epistemic Budget Allocation & Strategic Recommendation
    // If Epistemic Uncertainty is high -> allocate high exploration budget
    // If Aleatoric Uncertainty dominates -> avoid wasteful search, commit to robust execution
    const epistemicExplorationBudget = parseFloat(Math.min(1.0, Math.max(0.05, epistemicRatio * 1.25)).toFixed(4));

    let strategicRegime = "ROBUST_EXPLOITATION";
    let recommendation = "";

    if (epistemicVariance > epistemicThreshold && epistemicRatio >= 0.4) {
      strategicRegime = "ACTIVE_EPISTEMIC_FORAGING";
      recommendation = `EPISTEMIC FORAGING: High reducible model uncertainty detected (\u03C3_epistemic = ${epistemicStdDev.toFixed(3)}, EUR = ${(epistemicRatio * 100).toFixed(1)}%). Allocate exploration budget ${epistemicExplorationBudget} to targeted hypothesis validation before full commitment.`;
    } else if (aleatoricVariance > epistemicVariance * 1.5 && aleatoricVariance > 0.1) {
      strategicRegime = "NOISE_AWARE_RISK_HEDGING";
      recommendation = `RISK HEDGING: Environment has high irreducible aleatoric noise (\u03C3_aleatoric = ${aleatoricStdDev.toFixed(3)}, ${(aleatoricRatio * 100).toFixed(1)}% of variance). Suppress exploratory foraging; commit to robust risk-hedged policy.`;
    } else {
      strategicRegime = "CONFIDENT_EXPLOITATION";
      recommendation = `CONFIDENT EXPLOITATION: Low epistemic uncertainty (\u03C3_epistemic = ${epistemicStdDev.toFixed(3)}). High confidence in mean prediction ${meanPrediction.toFixed(3)}. Commit directly to optimal policy.`;
    }

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = `Uncertainty Decomposition: Total variance = ${totalVariance.toFixed(4)} (\u03C3_total = ${totalStdDev.toFixed(4)}). Epistemic variance = ${epistemicVariance.toFixed(4)} (${(epistemicRatio * 100).toFixed(1)}%), Aleatoric variance = ${aleatoricVariance.toFixed(4)} (${(aleatoricRatio * 100).toFixed(1)}%). Strategic regime: ${strategicRegime}. Recommended exploration budget: ${epistemicExplorationBudget}. Execution time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      success: true,
      ensembleSize: M,
      meanPrediction: parseFloat(meanPrediction.toFixed(4)),
      decomposition: {
        totalVariance: parseFloat(totalVariance.toFixed(4)),
        totalStdDev: parseFloat(totalStdDev.toFixed(4)),
        epistemicVariance: parseFloat(epistemicVariance.toFixed(4)),
        epistemicStdDev: parseFloat(epistemicStdDev.toFixed(4)),
        aleatoricVariance: parseFloat(aleatoricVariance.toFixed(4)),
        aleatoricStdDev: parseFloat(aleatoricStdDev.toFixed(4)),
        epistemicRatio: parseFloat(epistemicRatio.toFixed(4)),
        aleatoricRatio: parseFloat(aleatoricRatio.toFixed(4))
      },
      entropyDecomposition,
      epistemicExplorationBudget,
      strategicRegime,
      recommendation,
      candidateActions: analyzedActions,
      selectedAction: bestAction,
      executionTimeMs: now - startTime,
      explanation
    };
  }

  /**
   * Phase 418 CS Upgrade: Quantum Decision Theory (QDT) & Non-Commutative Quantum Cognition.
   * Delegated to QuantumCognitionEngine.
   */
  evaluateQuantumDecisionTheoryAndOrderEffects(hilbertDimension = 4, stateVectorPsi = null, observableQuestions = {}, options = {}) {
    if (this.agent?.quantumCognition?.evaluateQuantumDecisionTheoryAndOrderEffects) {
      return this.agent.quantumCognition.evaluateQuantumDecisionTheoryAndOrderEffects(hilbertDimension, stateVectorPsi, observableQuestions, options);
    }
    const qce = new QuantumCognitionEngine(this.agent);
    return qce.evaluateQuantumDecisionTheoryAndOrderEffects(hilbertDimension, stateVectorPsi, observableQuestions, options);
  }

  /**
   * Phase 420 CS Upgrade: Gaussian Process Bayesian Optimization (GP-BO).
   * Sample-efficient black-box optimization for cognitive meta-parameters and search domains.
   * Delegated to BitwiseSelfOptimizer.
   */
  solveBayesianOptimization(searchDomain = {}, objectiveEvaluatorOrHistory = null, options = {}) {
    if (this.agent?.optimizer?.solveBayesianOptimization) {
      return this.agent.optimizer.solveBayesianOptimization(searchDomain, objectiveEvaluatorOrHistory, options);
    }
    const opt = new BitwiseSelfOptimizer(this.agent);
    return opt.solveBayesianOptimization(searchDomain, objectiveEvaluatorOrHistory, options);
  }

  /**
   * Phase 424 CS Upgrade: Tree-structured Parzen Estimators (TPE) for Bayesian Hyperparameter Optimization.
   * Non-parametric density ratio estimation l(x)/g(x) over arbitrary structured parameter spaces.
   * Delegated to ProbabilisticEngine.
   */
  solveTreeStructuredParzenEstimatorTPE(parameterSpace = {}, evaluationHistory = [], objectiveFunction = null, options = {}) {
    if (this.agent?.probabilistic?.solveTreeStructuredParzenEstimatorTPE) {
      return this.agent.probabilistic.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
    }
    if (this.agent?.probabilisticEngine?.solveTreeStructuredParzenEstimatorTPE) {
      return this.agent.probabilisticEngine.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
    }
    const pe = new ProbabilisticEngine(this.agent);
    return pe.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
  }

  /**
   * Phase 425 CS Upgrade: Covariance Matrix Adaptation Evolution Strategy (CMA-ES).
   * Delegated to EvolutionaryEngine.
   */
  solveCovarianceMatrixAdaptationCMAES(objectiveFunctionOrSamples, dimension, initialMean = null, initialSigma = 0.5, options = {}) {
    if (this.agent?.evolutionary?.solveCovarianceMatrixAdaptationCMAES) {
      return this.agent.evolutionary.solveCovarianceMatrixAdaptationCMAES(objectiveFunctionOrSamples, dimension, initialMean, initialSigma, options);
    }
    if (this.agent?.evolutionaryEngine?.solveCovarianceMatrixAdaptationCMAES) {
      return this.agent.evolutionaryEngine.solveCovarianceMatrixAdaptationCMAES(objectiveFunctionOrSamples, dimension, initialMean, initialSigma, options);
    }
    const ee = new EvolutionaryEngine(this.agent);
    return ee.solveCovarianceMatrixAdaptationCMAES(objectiveFunctionOrSamples, dimension, initialMean, initialSigma, options);
  }

  /**
   * Phase 429 CS Upgrade: Weighted Conformal Prediction under Covariate Shift & Adaptive Conformal Inference (ACI).
   * Delegated to AssumptionVerificationEngine.
   */
  solveWeightedAndAdaptiveConformalPrediction(calibrationData = [], testQuery = null, options = {}) {
    if (this.agent?.assumptionVerificationEngine?.solveWeightedAndAdaptiveConformalPrediction) {
      return this.agent.assumptionVerificationEngine.solveWeightedAndAdaptiveConformalPrediction(calibrationData, testQuery, options);
    }
    if (this.agent?.assumptionVerification?.solveWeightedAndAdaptiveConformalPrediction) {
      return this.agent.assumptionVerification.solveWeightedAndAdaptiveConformalPrediction(calibrationData, testQuery, options);
    }
    const ave = new AssumptionVerificationEngine(this.agent);
    return ave.solveWeightedAndAdaptiveConformalPrediction(calibrationData, testQuery, options);
  }

  /**
   * Phase 433 CS Upgrade: Anytime-Valid Betting Test Martingales & Conformal Change-Point Detection.
   * Delegated to AssumptionVerificationEngine.
   */
  solveAnytimeValidMartingaleChangePointDetection(streamingObservations = [], alphaThreshold = 0.05, options = {}) {
    if (this.agent?.assumptionVerificationEngine?.solveAnytimeValidMartingaleChangePointDetection) {
      return this.agent.assumptionVerificationEngine.solveAnytimeValidMartingaleChangePointDetection(streamingObservations, alphaThreshold, options);
    }
    if (this.agent?.assumptionVerification?.solveAnytimeValidMartingaleChangePointDetection) {
      return this.agent.assumptionVerification.solveAnytimeValidMartingaleChangePointDetection(streamingObservations, alphaThreshold, options);
    }
    const ave = new AssumptionVerificationEngine(this.agent);
    return ave.solveAnytimeValidMartingaleChangePointDetection(streamingObservations, alphaThreshold, options);
  }

  destroy() {
    this.calibrationHistory = [];
  }
}

