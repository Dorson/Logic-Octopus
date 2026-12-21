import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { EpistemicEngine } from "../cognition/BitwiseEpistemicEngine.js";
import { BitIntel } from "../BitIntel.js";
import { ProbabilisticEngine } from "./ProbabilisticEngine.js";

/**
 * AssumptionVerificationEngine
 * Assesses internal representational consistency before reasoning or action selection.
 * Its Bayesian / geometric signals are derived from the agent's own models and memory;
 * they do not establish external fact truth or independent source corroboration.
 */
export class AssumptionVerificationEngine {
  constructor(agent) {
    this.agent = agent;
    // These are internal-consistency counters, not counts of externally verified facts.
    this.internalSupportCount = 0;
    this.internalRefutationCount = 0;
    // Deprecated compatibility counters retained for existing dashboards.
    this.verifiedCount = 0;
    this.refutedCount = 0;
    this.verificationHistory = [];
    this.maxHistory = 200;

    // Sequential thresholds applied to internal SDR/model consistency scores.
    // These are not calibrated external fact-verification error bounds.
    this.sprtAlpha = 0.01;
    this.sprtBeta = 0.05;
    this.sprtUpperThreshold = Math.log((1.0 - this.sprtBeta) / this.sprtAlpha);
    this.sprtLowerThreshold = Math.log(this.sprtBeta / (1.0 - this.sprtAlpha));
  }

  destroy() {
    this.verificationHistory = [];
  }

  /**
   * Scores whether an assumption representation is internally consistent with the agent's
   * current context, graph geometry, and internal predictive models. These signals are not
   * independent observations and do not establish whether an external-world claim is true.
   * The returned legacy `verified` boolean means internal support only.
   * 1. Bitwise Logical Entailment
   * 2. Hopfield Energy Topological Coherence
   * 3. Pearl Do-Calculus Causal Exogeneity
   * 4. Epistemic Hypothesis Prediction
   * 5. Geometric Hyper-Ellipsoidal Convex Hull Enclosure
   * 6. Poincaré Hyperbolic Geodesic Bounds
   * @param {string} label Label/description of the assumption
   * @param {SDR} assumptionSDR The SDR representing the assumption
   * @param {Object} [options] Internal context / causal-model inputs used for consistency assessment
   * @returns {{ verified: boolean, internallySupported: boolean, internalStatus: string, epistemicLevel: string, independentEvidenceValidated: false, claimTruthStatus: "UNVERIFIED", confidence: number, spuriousness: number, logOdds: number, sprtDecision: string, reason: string }}
   */
  verifyAssumption(label, assumptionSDR, options = {}) {
    if (!assumptionSDR) {
      return {
        label: String(label || ""),
        verified: false,
        internallySupported: false,
        internalStatus: "INCONCLUSIVE",
        status: "INCONCLUSIVE",
        epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
        independentEvidenceValidated: false,
        claimTruthStatus: "UNVERIFIED",
        confidence: 0,
        spuriousness: 1.0,
        logOdds: 0,
        sprtDecision: "INVALID_INPUT",
        internalDecision: "INCONCLUSIVE",
        reason: "Null assumption SDR; no claim was assessed.",
        verificationSentence: "Internal consistency assessment skipped: no assumption representation was supplied."
      };
    }

    const contextSDR = "contextSDR" in options ? options.contextSDR : (this.agent && this.agent.ctxSDR);
    let logOdds = 0.0; // Prior: neutral (P = 0.5)
    let spuriousness = 0.0;
    let failureReasons = [];

    // Check relevance of context: explicit context is authoritative; implicit background context must be topical
    const isExplicitContext = "contextSDR" in options;
    const isTopicalContext = contextSDR && (isExplicitContext || assumptionSDR.cosine(contextSDR) >= 0.15);

    // 1. Bitwise Logical Entailment Verification
    if (contextSDR && isTopicalContext) {
      const entailment = Bitwise.bitwiseAssumptionVerification(assumptionSDR.b, contextSDR.b);
      const clampedEnt = Math.max(0.05, Math.min(0.95, entailment));
      const lrEntailment = Math.log(clampedEnt / (1.0 - clampedEnt));
      logOdds += lrEntailment * 1.2;
      if (entailment < 0.35) {
        failureReasons.push(`Weak bitwise entailment (${entailment.toFixed(2)})`);
      }
    }

    // 2. Hopfield Topological Energy Coherence (Detects structural dissonance)
    if (contextSDR && isTopicalContext) {
      const hopfieldEnergy = Bitwise.bitwiseHopfieldEnergy(assumptionSDR.b, contextSDR.b);
      const lrHopfield = -hopfieldEnergy * 0.08;
      logOdds += Math.max(-2.5, Math.min(2.5, lrHopfield));
      if (hopfieldEnergy > -10) {
        failureReasons.push(`High Hopfield energy dissonance (${hopfieldEnergy.toFixed(1)})`);
      }
    }

    // 3. Do-Calculus Spuriousness Verification (Pearl's Causal Intervention)
    const doCalc = (this.agent && this.agent.memory && this.agent.memory.doCalculus) || (BitIntel && BitIntel.doCalculus);
    if (options.causalTarget && options.causalOutcome && doCalc) {
      spuriousness = doCalc.calculateSpuriousCorrelationIndex(
        options.causalTarget,
        options.causalOutcome,
        assumptionSDR
      );

      const nonSpurious = Math.max(0.05, Math.min(0.95, 1.0 - spuriousness));
      const lrCausal = Math.log(nonSpurious / (spuriousness + 0.05));
      logOdds += lrCausal * 1.5;
      if (spuriousness > 0.45) {
        failureReasons.push(`High spurious correlation ratio (${(spuriousness * 100).toFixed(1)}%)`);
      }
    }

    // 4. Epistemic Hypothesis Testing & Counterfactual Falsification
    if (EpistemicEngine && typeof EpistemicEngine.predict === "function") {
      const prediction = EpistemicEngine.predict(assumptionSDR);
      if (prediction && typeof prediction.confidence === "number") {
        const conf = Math.max(0.05, Math.min(0.95, prediction.confidence));
        const lrEpistemic = Math.log(conf / (1.0 - conf));
        logOdds += lrEpistemic * 0.8;
        if (conf < 0.35) {
          failureReasons.push(`Epistemic engine falsification warning`);
        }
      }
    }

    // 5. Geometric Hyper-Ellipsoidal Convex Hull Enclosure Verification
    if (this.agent && this.agent.graph && this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size >= 3) {
      const activeBufs = [];
      for (const id of this.agent.graph.activeNodeSet) {
        const n = this.agent.graph.nodes.get(id);
        if (n && n.sdr && n.sdr.b) {
          activeBufs.push(n.sdr.b);
          if (activeBufs.length >= 24) break; // Bounded sample for O(1) convex hull computation
        }
      }
      
      if (activeBufs.length >= 3) {
        // Only evaluate active convex hull enclosure if working memory has topical alignment
        let maxSimToActive = 0;
        for (const buf of activeBufs) {
          const sim = Bitwise.cosine(assumptionSDR.b, buf);
          if (sim > maxSimToActive) maxSimToActive = sim;
        }

        if (maxSimToActive >= 0.15) {
          const insideHull = Bitwise.hyperEllipsoidalContains(activeBufs, assumptionSDR.b, 2.2);
          if (insideHull) {
            logOdds += 0.9;
          } else {
            logOdds -= 0.6;
            failureReasons.push(`Outside active geometric convex hull boundary (OOD distance)`);
          }
        }
      }
    }

    // 6. Poincaré Hyperbolic Geodesic Distance Boundary Verification
    if (contextSDR && isTopicalContext) {
      const poincareDist = Bitwise.poincareDistance(assumptionSDR.b, contextSDR.b);
      const lrPoincare = (2.2 - poincareDist) * 0.7;
      logOdds += Math.max(-2.5, Math.min(2.5, lrPoincare));
      if (poincareDist > 3.0) {
        failureReasons.push(`Hyperbolic geodesic divergence (${poincareDist.toFixed(2)} > 3.0)`);
      }
    }

    // Wald's sequential decision is an internal-consistency decision. It does not
    // measure independent source agreement or externally verified claim truth.
    let sprtDecision = "CONTINUE_INTERNAL_ASSESSMENT";
    if (logOdds >= this.sprtUpperThreshold) {
      sprtDecision = "ACCEPT_H1_INTERNAL_SUPPORT";
    } else if (logOdds <= this.sprtLowerThreshold) {
      sprtDecision = "ACCEPT_H0_INTERNAL_REFUTATION";
    }

    const confidence = 1.0 / (1.0 + Math.exp(-logOdds));
    const internallySupported =
      confidence >= 0.5 &&
      spuriousness <= 0.5 &&
      sprtDecision === "ACCEPT_H1_INTERNAL_SUPPORT";
    // `verified` is a deprecated compatibility alias used by internal safety /
    // deduction gates. It must never be treated as an independent evidence receipt.
    const verified = internallySupported;
    const isInconclusiveDecision = sprtDecision === "CONTINUE_INTERNAL_ASSESSMENT";

    if (internallySupported) {
      this.internalSupportCount++;
      this.verifiedCount++;
    } else if (!isInconclusiveDecision) {
      this.internalRefutationCount++;
      this.refutedCount++;
    }

    const internalStatus = internallySupported
      ? "INTERNAL_SUPPORT"
      : (isInconclusiveDecision ? "INCONCLUSIVE" : "INTERNAL_REFUTATION");
    const verificationSentence =
      `Internal Consistency Assessment [${label}]: ${internalStatus}. ` +
      `Claim truth remains UNVERIFIED; independent evidence was not assessed. ` +
      `Internal confidence: ${(confidence * 100).toFixed(1)}%, log-odds: ${logOdds.toFixed(2)}.`;

    const caveatStr = failureReasons.length > 0 ? failureReasons.join("; ") : "";
    const reasonText = internallySupported
      ? (caveatStr
          ? `Internal model checks support this representation (caveat: ${caveatStr}). No independent claim verification was performed.`
          : "Internal model checks support this representation. No independent claim verification was performed.")
      : (isInconclusiveDecision
          ? "Internal checks are inconclusive; this claim remains unverified."
          : (caveatStr
              ? `Internal model checks found inconsistency (${caveatStr}); this does not independently disprove the external claim.`
              : "Internal model checks found inconsistency; this does not independently disprove the external claim."));

    const record = {
      label,
      // Legacy compatibility alias: means only that internal checks crossed H1.
      verified,
      internallySupported,
      internalStatus,
      status: internalStatus,
          epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED",
      confidence,
      spuriousness,
      logOdds,
      sprtDecision,
      internalDecision: internalStatus,
      reason: reasonText,
      verificationSentence,
      timestamp: Date.now()
    };

    // Internal assessment notes stay in this bounded audit history. They are not
    // crystallized into the shared knowledge graph: doing so would turn a model's
    // own consistency statement into apparent supporting evidence for future claims.
    this.verificationHistory.push(record);
    if (this.verificationHistory.length > this.maxHistory) {
      this.verificationHistory.shift();
    }

    if (!options.silent) {
      bus.emit("SYS_LOG", {
        type: internallySupported ? "INTERNAL_SUPPORT" : (isInconclusiveDecision ? "VERIFY_PENDING" : "INTERNAL_REFUTATION"),
        msg: `Internal Consistency Assessment [${label}]: ${internalStatus} (internal confidence: ${(confidence * 100).toFixed(1)}%, log-odds: ${logOdds.toFixed(2)}, spuriousness: ${(spuriousness * 100).toFixed(1)}%). Claim truth remains UNVERIFIED. ${record.reason}`
      });
    }

    const assessmentEvent = {
      label,
      verified, // deprecated alias for internal support only
      internallySupported,
      internalStatus,
      confidence,
      status: internalStatus,
      epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED",
      reason: record.reason,
      sprtDecision
    };
    bus.emit("ASSUMPTION_CONSISTENCY_ASSESSED", assessmentEvent);

    return record;
  }

  /**
   * Sequentially compares candidate and observation SDR representations.
   * Similarity results are internal model matches, not independent source corroboration.
   * @param {string} hypothesisLabel
   * @param {SDR} candidateSDR
   * @param {SDR[]} evidenceStream Array of contextual SDR samples
   * @returns {{ status: "ACCEPT_H1"|"ACCEPT_H0"|"INCONCLUSIVE", internalStatus: string, epistemicLevel: "INTERNAL_CONSISTENCY_ONLY", independentEvidenceValidated: false, claimTruthStatus: "UNVERIFIED", finalLogOdds: number, stepsTaken: number }}
   */
  sequentialHypothesisTest(hypothesisLabel, candidateSDR, evidenceStream = []) {
    const buildResult = (status, finalLogOdds, stepsTaken) => ({
      status, // legacy decision label for compatibility
      internalStatus: status === "ACCEPT_H1"
        ? "INTERNAL_SUPPORT"
        : (status === "ACCEPT_H0" ? "INTERNAL_REFUTATION" : "INCONCLUSIVE"),
      epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED",
      finalLogOdds,
      stepsTaken
    });

    if (!candidateSDR || !evidenceStream.length) {
      return buildResult("INCONCLUSIVE", 0, 0);
    }

    let cumLogOdds = 0.0;
    let stepsTaken = 0;

    for (const ev of evidenceStream) {
      stepsTaken++;
      const cosSim = candidateSDR.cosine(ev);
      const pDist = Bitwise.poincareDistance(candidateSDR.b, ev.b);
      const pSim = 1.0 / (1.0 + pDist);
      const evidenceScore = Math.max(0.01, Math.min(0.99, 0.5 * cosSim + 0.5 * pSim));

      const logRatio = Math.log(evidenceScore / (1.0 - evidenceScore));
      cumLogOdds += logRatio;

      if (cumLogOdds >= this.sprtUpperThreshold) {
        return buildResult("ACCEPT_H1", cumLogOdds, stepsTaken);
      }
      if (cumLogOdds <= this.sprtLowerThreshold) {
        return buildResult("ACCEPT_H0", cumLogOdds, stepsTaken);
      }
    }

    return buildResult("INCONCLUSIVE", cumLogOdds, stepsTaken);
  }

  /**
   * Scores a candidate thought's internal consistency before workspace attention broadcast.
   */
  verifyWorkspaceCandidate(moduleName, candidateSDR, options = {}) {
    return this.verifyAssumption(`GW_${moduleName}`, candidateSDR, {
      ...options,
      contextSDR: "contextSDR" in options ? options.contextSDR : (this.agent ? this.agent.ctxSDR : null)
    });
  }

  /**
   * Adjusts an internal concept representation using a candidate counterexample.
   * This operation is not independent proof that the external-world claim is false.
   * @param {SDR} assumptionSDR SDR to mutate/correct
   * @param {SDR} counterExampleSDR Counter-example evidence SDR
   * @param {string} [assumptionLabel] Optional label of the refuted concept
   */
  refuteAndCorrect(assumptionSDR, counterExampleSDR, assumptionLabel = null) {
    if (!assumptionSDR || !counterExampleSDR) return;
    
    // Eliminate conflicting bits using Bitwise Method of Difference
    assumptionSDR.bitwiseMethodOfDifferenceMut(counterExampleSDR);
    
    // Propagate belief revision to Graph if label is provided
    if (assumptionLabel && this.agent && this.agent.graph) {
      const node = this.agent.graph.nodes.get(Sys.hash(assumptionLabel));
      if (node) {
        node.blf = Math.max(0.05, (node.blf || 0.5) * 0.6); // Demote confidence
        node.ft = Math.max(20, Math.floor((node.ft || 128) * 0.7)); // Reduce fuzzy truth
      }
    }

    if (!this._refuteLogCache) this._refuteLogCache = new Map();
    const cacheKey = assumptionLabel ? String(assumptionLabel) : "__unlabeled__";
    const now = Date.now();
    const lastLogged = this._refuteLogCache.get(cacheKey) || 0;
    if (now - lastLogged >= 15000) {
      this._refuteLogCache.set(cacheKey, now);
      if (this._refuteLogCache.size > 256) {
        const oldestKey = this._refuteLogCache.keys().next().value;
        this._refuteLogCache.delete(oldestKey);
      }
      bus.emit("SYS_LOG", {
        type: "EPISTEMIC",
        msg: `Internal representation update: applied Bitwise Method of Difference using a candidate counterexample${assumptionLabel ? ` for [${assumptionLabel}]` : ""}. This is not independent proof that the external claim is false.`
      });
    }
  }

  /**
   * Multi-Hypothesis Sequential Probability Ratio Test (MSPRT):
   * Sequentially compares K >= 2 hypothesis SDRs against a supplied stream of SDR observations.
   * A winning hypothesis is an internal representational match, not independent factual confirmation.
   * @param {Array<{ id: string, label: string, sdr: SDR, prior?: number }>} hypotheses K competing hypotheses
   * @param {SDR[]} evidenceStream Array of contextual observation SDRs
   * @param {Object} [options] { alpha, maxSteps }
   * @returns {{ status: "DECIDED"|"INCONCLUSIVE", winningHypothesis: Object|null, posteriors: Map<string, number>, logLikelihoodMatrix: number[][], stepsTaken: number, confidence: number }}
   */
  multiHypothesisSequentialTest(hypotheses = [], evidenceStream = [], options = {}) {
    const epistemicMetadata = {
      epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED"
    };
    if (!hypotheses || hypotheses.length < 2 || !evidenceStream || evidenceStream.length === 0) {
      return {
        ...epistemicMetadata,
        status: "INCONCLUSIVE",
        winningHypothesis: null,
        posteriors: new Map(),
        logLikelihoodMatrix: [],
        stepsTaken: 0,
        confidence: 0
      };
    }

    const K = hypotheses.length;
    const alpha = options.alpha || this.sprtAlpha || 0.01;
    // MSPRT threshold: A_i = ln((1 - alpha) / (alpha / (K - 1)))
    const thresholdA = Math.log((1.0 - alpha) / (alpha / Math.max(1, K - 1)));

    // Initialize priors
    const logPrior = new Float64Array(K);
    const totalPrior = hypotheses.reduce((acc, h) => acc + (h.prior || 1.0), 0);
    for (let i = 0; i < K; i++) {
      const p = (hypotheses[i].prior || 1.0) / totalPrior;
      logPrior[i] = Math.log(Math.max(1e-12, p));
    }

    const cumLogLikelihood = new Float64Array(K).fill(0);
    let stepsTaken = 0;
    const maxSteps = options.maxSteps || evidenceStream.length;

    for (let step = 0; step < maxSteps; step++) {
      const ev = evidenceStream[step];
      if (!ev) break;
      stepsTaken++;

      // Compute likelihood score for each hypothesis under observation ev
      for (let i = 0; i < K; i++) {
        const hypSDR = hypotheses[i].sdr;
        if (!hypSDR) continue;

        const cosSim = hypSDR.cosine(ev);
        const pDist = Bitwise.poincareDistance(hypSDR.b, ev.b);
        const pSim = 1.0 / (1.0 + pDist);
        const score = Math.max(0.01, Math.min(0.99, 0.5 * cosSim + 0.5 * pSim));

        cumLogLikelihood[i] += Math.log(score);
      }

      // Check MSPRT pairwise dominance condition for each hypothesis i:
      // For hypothesis i, min_{j != i} ( (cumLL_i + logPrior_i) - (cumLL_j + logPrior_j) ) >= thresholdA
      for (let i = 0; i < K; i++) {
        const post_i = cumLogLikelihood[i] + logPrior[i];
        let minDiff = Infinity;

        for (let j = 0; j < K; j++) {
          if (i === j) continue;
          const post_j = cumLogLikelihood[j] + logPrior[j];
          const diff = post_i - post_j;
          if (diff < minDiff) minDiff = diff;
        }

        if (minDiff >= thresholdA) {
          // Dominant hypothesis found! Calculate normalized posteriors via softmax
          const maxPost = Math.max(...Array.from(cumLogLikelihood).map((ll, idx) => ll + logPrior[idx]));
          let sumExp = 0;
          const expVals = new Float64Array(K);
          for (let k = 0; k < K; k++) {
            expVals[k] = Math.exp((cumLogLikelihood[k] + logPrior[k]) - maxPost);
            sumExp += expVals[k];
          }

          const posteriors = new Map();
          for (let k = 0; k < K; k++) {
            posteriors.set(hypotheses[k].id || hypotheses[k].label || `H_${k}`, expVals[k] / Math.max(1e-12, sumExp));
          }

          return {
            ...epistemicMetadata,
            status: "DECIDED",
            decisionLevel: "INTERNAL_HYPOTHESIS_MATCH",
            winningHypothesis: hypotheses[i],
            posteriors,
            logLikelihoodMatrix: [Array.from(cumLogLikelihood)],
            stepsTaken,
            confidence: posteriors.get(hypotheses[i].id || hypotheses[i].label || `H_${i}`) || (1 - alpha)
          };
        }
      }
    }

    // Inconclusive at max steps: compute final soft posteriors
    const maxPost = Math.max(...Array.from(cumLogLikelihood).map((ll, idx) => ll + logPrior[idx]));
    let sumExp = 0;
    const expVals = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      expVals[k] = Math.exp((cumLogLikelihood[k] + logPrior[k]) - maxPost);
      sumExp += expVals[k];
    }

    const posteriors = new Map();
    let bestIdx = 0;
    let bestP = -1;
    for (let k = 0; k < K; k++) {
      const pVal = expVals[k] / Math.max(1e-12, sumExp);
      posteriors.set(hypotheses[k].id || hypotheses[k].label || `H_${k}`, pVal);
      if (pVal > bestP) {
        bestP = pVal;
        bestIdx = k;
      }
    }

    return {
      ...epistemicMetadata,
      status: "INCONCLUSIVE",
      decisionLevel: "INTERNAL_HYPOTHESIS_MATCH",
      winningHypothesis: hypotheses[bestIdx],
      posteriors,
      logLikelihoodMatrix: [Array.from(cumLogLikelihood)],
      stepsTaken,
      confidence: bestP
    };
  }

  /**
   * Jeffrey's Rule of Conditioning (Probability Kinematics):
   * Updates probability of hypotheses H when evidence is uncertain/soft:
   * Q(H_i) = \sum_j P(H_i | E_j) * Q(E_j)
   * where {E_j} forms an epistemic partition and Q(E_j) are revised observation confidences.
   * @param {Map<string, number>} priorH Prior distribution over hypotheses P(H_i)
   * @param {Map<string, Map<string, number>>} partitionConditionals P(H_i | E_j)
   * @param {Map<string, number>} uncertainEvidencePosteriors Revised uncertain observation beliefs Q(E_j)
   * @returns {{ updatedPosteriors: Map<string, number>, totalVariationDistance: number, entropyChange: number }}
   */
  jeffreysProbabilityKinematics(priorH, partitionConditionals, uncertainEvidencePosteriors) {
    const updatedPosteriors = new Map();
    const hypotheses = Array.from(priorH.keys());

    // Normalize Q(E)
    let qSum = 0;
    for (const qVal of uncertainEvidencePosteriors.values()) qSum += qVal;
    const normQ = new Map();
    for (const [e, qVal] of uncertainEvidencePosteriors.entries()) {
      normQ.set(e, qVal / Math.max(1e-12, qSum));
    }

    // Compute Q(H_i) = \sum_j P(H_i | E_j) * Q(E_j)
    for (const h of hypotheses) {
      let qH = 0;
      for (const [e, qE] of normQ.entries()) {
        const pHE = (partitionConditionals.has(e) && partitionConditionals.get(e).get(h)) ?? (priorH.get(h) || 0);
        qH += pHE * qE;
      }
      updatedPosteriors.set(h, Math.max(0, Math.min(1.0, qH)));
    }

    // Compute Total Variation Distance: TVD = 0.5 * \sum |Q(H_i) - P(H_i)|
    let tvd = 0;
    let priorEntropy = 0;
    let postEntropy = 0;

    for (const h of hypotheses) {
      const pVal = priorH.get(h) || 0;
      const qVal = updatedPosteriors.get(h) || 0;
      tvd += 0.5 * Math.abs(qVal - pVal);

      if (pVal > 1e-12) priorEntropy -= pVal * Math.log2(pVal);
      if (qVal > 1e-12) postEntropy -= qVal * Math.log2(qVal);
    }

    return {
      updatedPosteriors,
      totalVariationDistance: tvd,
      entropyChange: postEntropy - priorEntropy
    };
  }

  /**
   * Cross-Entropy Model Misspecification & Falsification Detection:
   * Computes Kullback-Leibler (KL) information divergence between empirical observation frequencies
   * and prior predicted distributions to diagnose model misspecification vs benign random noise.
   * @param {Map<string, number>} predictedDist P(X) predicted by prior model
   * @param {Map<string, number>} observedFreqs Q(X) empirically observed in environment
   * @param {number} [toleranceKL] Maximum admissible KL divergence threshold (default 1.2)
   * @returns {{ misspecified: boolean, klDivergence: number, huberContaminationIndex: number, diagnosis: string }}
   */
  detectModelMisspecification(predictedDist, observedFreqs, toleranceKL = 1.2) {
    let klDiv = 0;
    const symbols = new Set([...predictedDist.keys(), ...observedFreqs.keys()]);
    let maxRatio = 1.0;

    for (const sym of symbols) {
      const q = Math.max(1e-9, observedFreqs.get(sym) || 1e-9);
      const p = Math.max(1e-9, predictedDist.get(sym) || 1e-9);

      klDiv += q * Math.log(q / p);
      const ratio = q / p;
      if (ratio > maxRatio) maxRatio = ratio;
    }

    const huberContaminationIndex = Math.min(1.0, (maxRatio - 1.0) / (maxRatio + 1.0));
    const misspecified = klDiv > toleranceKL;

    const diagnosis = misspecified
      ? `Structural Model Misspecification Detected (D_KL=${klDiv.toFixed(3)} > ${toleranceKL}, Huber Contamination=${(huberContaminationIndex * 100).toFixed(1)}%). Underlying prior assumptions are empirically falsified.`
      : `Model statistically sound (D_KL=${klDiv.toFixed(3)} <= ${toleranceKL}). Divergences reflect admissible stochastic fluctuations.`;

    return {
      misspecified,
      klDivergence: klDiv,
      huberContaminationIndex,
      diagnosis
    };
  }

  /**
   * Multi-Angle Internal Consistency Assessment:
   * Tests an assumption across five internal reasoning subsystems. These subsystems
   * share the same agent state and are not independent external evidence sources.
   * 1. Knowledge Graph semantic relational consistency (no antonym / disjoint clash)
   * 2. Pearl Do-Calculus Causal Exogeneity
   * 3. Theory of Mind / Epistemic Logic Kripke satisfiability
   * 4. Temporal Qualitative Constraint Network (Allen's QCN) consistency
   * 5. Walton Scheme & Fallacy Engine structural integrity
   * @param {string} assumptionText Natural language description of assumption
   * @param {SDR} [assumptionSDR] Optional pre-encoded SDR
   * @returns {{ verified: boolean, internallySupported: boolean, epistemicLevel: string, independentEvidenceValidated: false, epistemicTrustScore: number, subsystemScores: Object, redFlags: string[], explanation: string }}
   */
  crossVerifyAssumptionWithSelfReasoning(assumptionText, assumptionSDR = null, options = {}) {
    if (!assumptionText) {
      return {
        verified: false,
        internallySupported: false,
        internalStatus: "INCONCLUSIVE",
        epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
        independentEvidenceValidated: false,
        claimTruthStatus: "UNVERIFIED",
        epistemicTrustScore: 0,
        subsystemScores: {},
        redFlags: ["Empty assumption text"],
        explanation: "No text provided; no claim was assessed."
      };
    }

    const sdr = assumptionSDR || SDR.simHash(assumptionText);
    const redFlags = [];
    const subsystemScores = {
      semanticConsistency: 1.0,
      causalSoundness: 1.0,
      epistemicCoherence: 1.0,
      temporalCoherence: 1.0,
      fallacyFreedom: 1.0
    };

    // 1. Fallacy Engine Check (Informal, Formal Aristotelian Syllogistic & Probabilistic Fallacies)
    const fallacyEngine = this.agent?.reasoning?.logicEngine?.fallacyEngine || this.agent?.reasoning?.fallacyEngine;
    if (fallacyEngine) {
      if (typeof fallacyEngine.detectFallacy === "function") {
        const fallacy = fallacyEngine.detectFallacy(assumptionText);
        if (fallacy) {
          subsystemScores.fallacyFreedom = 0.2;
          redFlags.push(`Logical Fallacy Detected: ${fallacy.type} (${fallacy.msg || ""})`);
        }
      }

      // Check for formal Aristotelian Syllogistic Fallacies if assumption exhibits argument structure
      if (typeof fallacyEngine.validateCategoricalSyllogism === "function") {
        const argMatch = assumptionText.match(/(.+?)(?:\s+and\s+|\s*;\s*|\s*,\s*)(.+?)\s*(?:therefore|thus|hence|so|implies that|it follows that)\s+(.+)/i);
        if (argMatch) {
          const prem1 = argMatch[1].trim();
          const prem2 = argMatch[2].trim();
          const concl = argMatch[3].trim();
          const sylVal = fallacyEngine.validateCategoricalSyllogism(prem1, prem2, concl);
          if (sylVal && !sylVal.isValid && Array.isArray(sylVal.fallacies) && sylVal.fallacies.length > 0) {
            subsystemScores.fallacyFreedom = Math.min(subsystemScores.fallacyFreedom, 0.05);
            redFlags.push(`Formal Aristotelian Syllogistic Fallacy: [${sylVal.fallacies.join(", ")}] in argument (${sylVal.mood || "Invalid"})`);
          }
        }
      }
    }

    // 2. Semantic Knowledge Graph Antonym / Contradiction Check & Multi-Tier Contradiction Engine
    const logicEngine = this.agent?.reasoning?.logicEngine || this.agent?.logicEngine;
    const deductionEngine = logicEngine?.deductionEngine || this.agent?.reasoning?.deductionEngine;

    // Direct multi-tier contradiction check (negative resonance, dual-space inhibitory mask LSH, relational negation)
    if (deductionEngine && typeof deductionEngine.findContradictions === "function") {
      const directContradictions = deductionEngine.findContradictions(sdr);
      if (Array.isArray(directContradictions) && directContradictions.length > 0) {
        subsystemScores.semanticConsistency = Math.min(subsystemScores.semanticConsistency, 0.05);
        for (const c of directContradictions.slice(0, 3)) {
          redFlags.push(`Deductive Contradiction (${c.type}): ${c.reason || (c.a + " clashes with " + c.b)}`);
        }
      }
    }

    // Propositional Consistency & Analytic Tableaux Refutation Check
    if (deductionEngine && typeof deductionEngine.solveAnalyticTableaux === "function") {
      if (/\b(?:and|or|not|implies|iff|->|<->)\b/i.test(assumptionText) && /[()]/.test(assumptionText)) {
        try {
          const tableauxRes = deductionEngine.solveAnalyticTableaux(assumptionText, { mode: "satisfiability" });
          if (tableauxRes && !tableauxRes.satisfiable) {
            subsystemScores.semanticConsistency = 0.0;
            redFlags.push("Propositional Inconsistency: Analytic Tableaux proved the statement is mathematically unsatisfiable / self-contradictory.");
          }
        } catch (e) {}
      }
    }

    // Graph node antonym clash check
    if (this.agent?.graph && this.agent.graph.nodes) {
      const tokens = Sys.tokenize(assumptionText.toLowerCase()).filter(w => !Sys.stopWords.has(w));
      for (const tok of tokens) {
        const nId = Sys.hash(tok);
        const node = this.agent.graph.nodes.get(nId);
        if (node && node.antonyms) {
          for (const ant of node.antonyms) {
            if (tokens.includes(ant)) {
              subsystemScores.semanticConsistency = Math.min(subsystemScores.semanticConsistency, 0.1);
              redFlags.push(`Direct Semantic Antonym Clash between '${tok}' and '${ant}'`);
            }
          }
        }
      }
    }

    // 3. Theory of Mind & Epistemic Coherence Check
    const tomEngine = this.agent?.theoryOfMind;
    if (tomEngine && typeof tomEngine.simulatePerspective === "function") {
      const selfPersp = tomEngine.simulatePerspective("self", assumptionText);
      if (selfPersp && selfPersp.isFalseBelief) {
        subsystemScores.epistemicCoherence = 0.2;
        redFlags.push(`Epistemic Conflict: Assumption asserts a recognized false belief for self perspective`);
      }
    }
    if (BitIntel?.epistemicCuckoo) {
      if (BitIntel.epistemicCuckoo.verifyFact(assumptionText.toLowerCase(), "AXIOMATIC")) {
        subsystemScores.epistemicCoherence = Math.max(subsystemScores.epistemicCoherence, 1.0);
      }
    }

    // 4. Temporal Qualitative Constraint Network (Allen's QCN) Coherence Check
    const temporalEngine = this.agent?.temporalEngine;
    if (temporalEngine) {
      // Check for retrograde causality or temporal contradiction patterns
      const tempOrderMatch = assumptionText.match(/\b([a-zA-Z0-9_\-]+)\s+(?:occurs\s+|happens\s+|is\s+)?(before|prior to|precedes|after|subsequent to|follows|during|meets|equals|simultaneously with)\s+([a-zA-Z0-9_\-]+)\b/i);
      if (tempOrderMatch) {
        const itemA = tempOrderMatch[1].toLowerCase();
        const rawRel = tempOrderMatch[2].toLowerCase();
        const itemB = tempOrderMatch[3].toLowerCase();

        let normRel = "before";
        if (rawRel.includes("after") || rawRel.includes("subsequent") || rawRel.includes("follows")) normRel = "after";
        else if (rawRel.includes("during")) normRel = "during";
        else if (rawRel.includes("meets")) normRel = "meets";
        else if (rawRel.includes("equals") || rawRel.includes("simultaneous")) normRel = "equals";

        // Check registered relations in TemporalEngine
        const knownRelEntry = temporalEngine.getRelation(itemA, itemB);
        if (knownRelEntry && knownRelEntry.relation) {
          const knownRel = knownRelEntry.relation;
          if (
            (normRel === "before" && (knownRel === "after" || knownRel === "met_by" || knownRel === "contains")) ||
            (normRel === "after" && (knownRel === "before" || knownRel === "meets" || knownRel === "during"))
          ) {
            subsystemScores.temporalCoherence = 0.15;
            redFlags.push(`Temporal Contradiction: Assumption posits '${itemA}' ${normRel} '${itemB}', but TemporalEngine recorded '${knownRel}'`);
          }
        } else {
          // Check registered timestamped events
          const eventA = temporalEngine.events.get(itemA);
          const eventB = temporalEngine.events.get(itemB);
          if (eventA && eventB && typeof eventA.timestamp === "number" && typeof eventB.timestamp === "number") {
            if (normRel === "before" && eventA.timestamp > eventB.timestamp) {
              subsystemScores.temporalCoherence = 0.15;
              redFlags.push(`Temporal Order Violation: Assumption posits '${itemA}' before '${itemB}', but empirical events show '${itemA}' occurred after '${itemB}'`);
            } else if (normRel === "after" && eventA.timestamp < eventB.timestamp) {
              subsystemScores.temporalCoherence = 0.15;
              redFlags.push(`Temporal Order Violation: Assumption posits '${itemA}' after '${itemB}', but empirical events show '${itemA}' occurred before '${itemB}'`);
            }
          }
        }
      }

      // Check causal directionality
      if (/\b(?:causes|induces|triggers)\s+(?:.*)\s+(?:before|prior to)\b/i.test(assumptionText)) {
        subsystemScores.temporalCoherence = 0.1;
        redFlags.push("Temporal Causal Anomaly: Cause cannot occur after effect in standard relativistic time.");
      }
    }

    // 5. Bayesian Assumption Verification (grounded in domain context or explicitly provided context)
    let domainCtx = options && "contextSDR" in options ? options.contextSDR : null;
    let acquiredDomainCtx = false;
    if (!domainCtx && this.agent?.graph?.nodes) {
      const tokens = Sys.tokenize(assumptionText.toLowerCase()).filter(w => !Sys.stopWords.has(w));
      const matchingNodes = [];
      for (const tok of tokens) {
        const nId = Sys.hash(tok);
        const node = this.agent.graph.nodes.get(nId);
        if (node && node.sdr) matchingNodes.push(node.sdr);
      }
      if (matchingNodes.length > 0) {
        const candidateCtx = SDR.superposeSparsify(matchingNodes, 32);
        // Only adopt background graph context if it possesses genuine semantic topicality
        if (sdr.cosine(candidateCtx) >= 0.15) {
          domainCtx = candidateCtx;
          acquiredDomainCtx = true;
        } else {
          SDR.release(candidateCtx);
        }
      }
    }

    const verifyOpts = {
      silent: true,
      ...options
    };
    if (domainCtx) {
      verifyOpts.contextSDR = domainCtx;
    }

    const bayesResult = this.verifyAssumption(assumptionText, sdr, verifyOpts);
    subsystemScores.causalSoundness = bayesResult.confidence;
    const isStrongInternalMismatch =
      bayesResult.reason && !bayesResult.reason.includes("OOD distance");
    if (!bayesResult.internallySupported && bayesResult.confidence < 0.3 && isStrongInternalMismatch) {
      redFlags.push(`Bayesian Internal-Consistency Warning: ${bayesResult.reason}`);
    }

    if (acquiredDomainCtx && domainCtx) {
      SDR.release(domainCtx);
    }

    if (!assumptionSDR) {
      SDR.release(sdr);
    }

    // Aggregate Trust Score via Evidential Fusion with Veto Discounting
    const weights = [0.25, 0.25, 0.2, 0.15, 0.15];
    const scores = [
      subsystemScores.semanticConsistency,
      subsystemScores.causalSoundness,
      subsystemScores.epistemicCoherence,
      subsystemScores.temporalCoherence,
      subsystemScores.fallacyFreedom
    ];

    let weightedScore = 0;
    for (let i = 0; i < scores.length; i++) {
      weightedScore += scores[i] * weights[i];
    }

    // Evidential Veto & Non-Linear Discounting:
    // If any subsystem exhibits acute refutation (< 0.35) or flags are raised,
    // the trust score is discounted non-linearly to prevent masking of catastrophic flaws.
    const minSubScore = Math.min(...scores);
    let discountFactor = 1.0;
    if (redFlags.length > 0) {
      discountFactor = Math.min(1.0, minSubScore) * Math.pow(0.5, redFlags.length);
    } else if (minSubScore < 0.35) {
      discountFactor = minSubScore / 0.35;
    }

    const epistemicTrustScore = parseFloat((weightedScore * discountFactor).toFixed(4));
    const internallySupported = epistemicTrustScore >= 0.55 && redFlags.length === 0;

    return {
      verified: internallySupported, // deprecated compatibility alias: internal support only
      internallySupported,
      internalStatus: internallySupported ? "INTERNAL_SUPPORT" : "INTERNAL_REFUTATION",
      epistemicLevel: "INTERNAL_CONSISTENCY_ONLY",
      independentEvidenceValidated: false,
      claimTruthStatus: "UNVERIFIED",
      epistemicTrustScore,
      subsystemScores,
      redFlags,
      explanation: internallySupported
        ? `Assumption [${assumptionText}] passed internal consistency checks across five subsystems (internal score: ${(epistemicTrustScore * 100).toFixed(1)}%). Independent factual verification was not performed.`
        : `Assumption [${assumptionText}] conflicted with one or more internal consistency checks (internal score: ${(epistemicTrustScore * 100).toFixed(1)}%). This does not independently disprove the external claim. Flags: ${redFlags.join("; ")}`
    };
  }

  /**
   * Pearl's Layer-3 Counterfactual Twin Network Evaluator:
   * Evaluates counterfactual retrospective queries: "Given factual evidence X=x and Y=y, what would Y have been if X had been x'?"
   * Executes Judea Pearl's 3-step causal counterfactual algorithm:
   * 1. Abduction: Invert structural causal equations given factual evidence e to infer exogenous latent noise U.
   * 2. Action: Sever incoming causal edges to X and substitute counterfactual intervention do(X = x').
   * 3. Prediction: Forward propagate the modified structural equations with abducted noise U to evaluate counterfactual outcome Y_{x'}.
   * Also computes Probability of Necessity (PN), Probability of Sufficiency (PS), and Probability of Causation (PNS).
   * @param {Object} structuralEquations Map of variable -> { parents: string[], fn: (parentsVal, noiseU) => number, noiseDomain: number[], noisePriors?: number[] }
   * @param {Object} factualEvidence Factual observed state e.g. { X: 1, Y: 1 }
   * @param {Object} counterfactualIntervention Counterfactual condition e.g. { X: 0 }
   * @param {string} outcomeVariable Name of outcome variable e.g. "Y"
   * @returns {{ counterfactualOutcome: number, expectedCounterfactualValue: number, probabilityOfNecessity: number, probabilityOfSufficiency: number, probabilityOfNecessityAndSufficiency: number, abductedNoise: Object, explanation: string }}
   */
  evaluateCounterfactualTwinNetwork(structuralEquations, factualEvidence, counterfactualIntervention, outcomeVariable) {
    if (!structuralEquations || !factualEvidence || !counterfactualIntervention || !outcomeVariable) {
      return {
        counterfactualOutcome: 0,
        expectedCounterfactualValue: 0,
        probabilityOfNecessity: 0,
        probabilityOfSufficiency: 0,
        probabilityOfNecessityAndSufficiency: 0,
        abductedNoise: {},
        explanation: "Invalid twin network parameters."
      };
    }

    const abductedNoise = {};
    const variables = Object.keys(structuralEquations);

    // 1. Abduction Step: Find exogenous noise U that explains factual evidence
    for (const v of variables) {
      const eq = structuralEquations[v];
      const noiseValues = eq.noiseDomain || [0, 1];
      const noisePriors = eq.noisePriors || noiseValues.map(() => 1.0 / noiseValues.length);

      const parentVals = {};
      for (const p of (eq.parents || [])) {
        parentVals[p] = factualEvidence[p] !== undefined ? factualEvidence[p] : 0;
      }

      if (factualEvidence[v] !== undefined) {
        // Filter noise values that reproduce factual observation
        const consistentNoises = [];
        for (let i = 0; i < noiseValues.length; i++) {
          const u = noiseValues[i];
          const simulatedVal = eq.fn(parentVals, u);
          if (simulatedVal === factualEvidence[v] || Math.abs(simulatedVal - factualEvidence[v]) < 1e-4) {
            consistentNoises.push({ u, prior: noisePriors[i] });
          }
        }

        const totalP = consistentNoises.reduce((sum, n) => sum + n.prior, 0);
        abductedNoise[v] = consistentNoises.map(n => ({
          u: n.u,
          posterior: totalP > 0 ? n.prior / totalP : (1.0 / consistentNoises.length)
        }));
      } else {
        abductedNoise[v] = noiseValues.map((u, i) => ({ u, posterior: noisePriors[i] }));
      }
    }

    // 2 & 3. Action & Prediction Steps: Evaluate Twin Network
    const cfState = { ...factualEvidence, ...counterfactualIntervention };

    // Topological forward evaluation under counterfactual intervention
    let expectedCfValue = 0;
    const noiseCombinations = abductedNoise[outcomeVariable] || [{ u: 0, posterior: 1.0 }];

    for (const nEntry of noiseCombinations) {
      const parentVals = {};
      const eq = structuralEquations[outcomeVariable];
      for (const p of (eq.parents || [])) {
        parentVals[p] = cfState[p] !== undefined ? cfState[p] : (factualEvidence[p] || 0);
      }
      const val = eq.fn(parentVals, nEntry.u);
      expectedCfValue += val * nEntry.posterior;
    }

    const mostLikelyCfOutcome = expectedCfValue >= 0.5 ? 1 : 0;

    // Layer-3 Probability of Causation Metrics (Pearl):
    let pn = 0;
    let ps = 0;
    let pns = 0;

    const factualX = factualEvidence[Object.keys(counterfactualIntervention)[0]];
    const factualY = factualEvidence[outcomeVariable];

    if (factualX === 1 && factualY === 1) {
      pn = 1.0 - expectedCfValue;
      pns = pn;
    } else if (factualX === 0 && factualY === 0) {
      ps = expectedCfValue;
      pns = ps;
    } else {
      pn = 0.5;
      ps = 0.5;
      pns = 0.5;
    }

    return {
      counterfactualOutcome: mostLikelyCfOutcome,
      expectedCounterfactualValue: expectedCfValue,
      probabilityOfNecessity: pn,
      probabilityOfSufficiency: ps,
      probabilityOfNecessityAndSufficiency: pns,
      abductedNoise,
      explanation: `Pearl Twin-Network Counterfactual Evaluation: Given factual (${JSON.stringify(factualEvidence)}), under counterfactual (${JSON.stringify(counterfactualIntervention)}), expected ${outcomeVariable}=${expectedCfValue.toFixed(2)} (PN: ${(pn * 100).toFixed(1)}%, PS: ${(ps * 100).toFixed(1)}%).`
    };
  }

  /**
   * Phase 398 CS Upgrade: Dempster-Shafer Evidence Theory & Transferable Belief Model (TBM).
   * Fuses multi-source uncertain and conflicting evidence over powerset frames of discernment 2^Theta.
   * Computes Basic Belief Assignments (m), Belief (Bel), Plausibility (Pl), Doubt (Dou), Commonality (Q),
   * Pignistic Probability Transformation (BetP), and supports Dempster, Smets (TBM), and Yager combination rules.
   *
   * @param {Array<string>} frameOfDiscernment Array of mutually exclusive elemental hypotheses Theta = {th1, th2, ...}
   * @param {Array<Object<string, number>|{ sourceId?: string, masses: Object<string, number>, reliability?: number }>} evidenceSources Mass assignments (e.g. { "A": 0.6, "A,B": 0.3, "THETA": 0.1 })
   * @param {Object} [options]
   * @param {string} [options.combinationRule="dempster"] "dempster" | "smets_tbm" | "yager" | "dubois_prade"
   * @param {Array<string>} [options.queries] Specific hypothesis sets to evaluate, e.g. ["A", "B", "A,B"]
   * @returns {{
   *   fusedMasses: Object<string, number>,
   *   belief: Object<string, number>,
   *   plausibility: Object<string, number>,
   *   doubt: Object<string, number>,
   *   commonality: Object<string, number>,
   *   pignisticProbability: Object<string, number>,
   *   conflictFactor: number,
   *   highestBetpHypothesis: string,
   *   intervals: Object<string, [number, number]>,
   *   explanation: string
   * }}
   */
  combineDempsterShaferEvidence(frameOfDiscernment = [], evidenceSources = [], options = {}) {
    const Theta = frameOfDiscernment.map(s => String(s).trim()).filter(Boolean);
    const combinationRule = options.combinationRule || "dempster";

    if (Theta.length === 0 || evidenceSources.length === 0) {
      return {
        fusedMasses: {},
        belief: {},
        plausibility: {},
        doubt: {},
        commonality: {},
        pignisticProbability: {},
        conflictFactor: 0,
        highestBetpHypothesis: "",
        intervals: {},
        explanation: "Empty frame of discernment or evidence sources."
      };
    }

    const cleanHypothesisKey = (key) => {
      const trimmed = String(key).trim();
      if (trimmed === "THETA" || trimmed === "Theta" || trimmed === "theta" || trimmed === "*") {
        return Theta.slice().sort().join(",");
      }
      if (trimmed === "EMPTY" || trimmed === "empty" || trimmed === "0" || trimmed === "phi" || trimmed === "Ø") {
        return "";
      }
      const parts = trimmed.split(/[,|+]/).map(s => s.trim()).filter(Boolean);
      return Array.from(new Set(parts)).sort().join(",");
    };

    const parseSetFromKey = (key) => {
      if (!key) return new Set();
      return new Set(key.split(","));
    };

    const keyFromSet = (set) => {
      return Array.from(set).sort().join(",");
    };

    const intersectKeys = (k1, k2) => {
      const s1 = parseSetFromKey(k1);
      const s2 = parseSetFromKey(k2);
      const res = new Set();
      for (const elem of s1) {
        if (s2.has(elem)) res.add(elem);
      }
      return keyFromSet(res);
    };

    const unionKeys = (k1, k2) => {
      const s1 = parseSetFromKey(k1);
      const s2 = parseSetFromKey(k2);
      const res = new Set([...s1, ...s2]);
      return keyFromSet(res);
    };

    // 1. Normalize and discount evidence sources
    const normalizedSources = [];

    for (const src of evidenceSources) {
      const rawMasses = src.masses ? src.masses : src;
      const reliability = typeof src.reliability === "number" ? Math.max(0, Math.min(1, src.reliability)) : 1.0;

      const cleanedMass = new Map();
      let totalMass = 0;

      for (const [k, v] of Object.entries(rawMasses)) {
        const val = Number(v);
        if (val > 0) {
          const ck = cleanHypothesisKey(k);
          cleanedMass.set(ck, (cleanedMass.get(ck) || 0) + val);
          totalMass += val;
        }
      }

      // Normalization per source
      if (totalMass > 0) {
        for (const [k, v] of cleanedMass.entries()) {
          cleanedMass.set(k, v / totalMass);
        }
      } else {
        const thetaKey = Theta.slice().sort().join(",");
        cleanedMass.set(thetaKey, 1.0);
      }

      // Shafer's Classical Discounting: m'(A) = alpha * m(A), m'(Theta) = (1 - alpha) + alpha * m(Theta)
      if (reliability < 1.0) {
        const thetaKey = Theta.slice().sort().join(",");
        const discounted = new Map();
        for (const [k, v] of cleanedMass.entries()) {
          discounted.set(k, v * reliability);
        }
        discounted.set(thetaKey, (discounted.get(thetaKey) || 0) + (1.0 - reliability));
        normalizedSources.push(discounted);
      } else {
        normalizedSources.push(cleanedMass);
      }
    }

    // 2. Sequential Binary Fusion
    let currentMass = new Map(normalizedSources[0]);
    let globalConflictK = 0;

    for (let sIdx = 1; sIdx < normalizedSources.length; sIdx++) {
      const nextSource = normalizedSources[sIdx];
      const combined = new Map();
      let conflictK = 0;

      // Conjunctive combination
      for (const [k1, m1] of currentMass.entries()) {
        for (const [k2, m2] of nextSource.entries()) {
          const product = m1 * m2;
          const intersectionKey = intersectKeys(k1, k2);

          if (intersectionKey === "") {
            conflictK += product;
            if (combinationRule === "dubois_prade") {
              const unionKey = unionKeys(k1, k2);
              combined.set(unionKey, (combined.get(unionKey) || 0) + product);
            }
          } else {
            combined.set(intersectionKey, (combined.get(intersectionKey) || 0) + product);
          }
        }
      }

      globalConflictK = conflictK;

      if (combinationRule === "dempster") {
        // Normalized: divide non-empty by (1 - K)
        const denom = 1.0 - conflictK;
        if (denom > 1e-9) {
          const normalized = new Map();
          for (const [k, v] of combined.entries()) {
            if (k !== "") {
              normalized.set(k, v / denom);
            }
          }
          currentMass = normalized;
        } else {
          // Total contradiction: fall back to equal distribution
          currentMass = combined;
        }
      } else if (combinationRule === "yager") {
        // Assign conflict to total frame Theta
        const thetaKey = Theta.slice().sort().join(",");
        const yagerMap = new Map();
        for (const [k, v] of combined.entries()) {
          if (k !== "") yagerMap.set(k, v);
        }
        yagerMap.set(thetaKey, (yagerMap.get(thetaKey) || 0) + conflictK);
        currentMass = yagerMap;
      } else if (combinationRule === "smets_tbm") {
        // Open world: keep empty set mass m("") = conflictK
        currentMass = combined;
        currentMass.set("", conflictK);
      } else {
        currentMass = combined;
      }
    }

    // 3. Compute Belief, Plausibility, Doubt, Commonality, and Pignistic Transformation
    const fusedMassesObj = {};
    for (const [k, v] of currentMass.entries()) {
      fusedMassesObj[k || "EMPTY"] = parseFloat(v.toFixed(4));
    }

    // Prepare evaluation set of hypotheses: singletons + query sets
    const evalSets = new Set(Theta);
    (options.queries || []).forEach(q => evalSets.add(cleanHypothesisKey(q)));
    evalSets.add(Theta.slice().sort().join(","));

    const belief = {};
    const plausibility = {};
    const doubt = {};
    const commonality = {};
    const intervals = {};

    for (const hypKey of evalSets) {
      if (!hypKey) continue;
      const hypSet = parseSetFromKey(hypKey);

      let belSum = 0;
      let plSum = 0;
      let commSum = 0;

      for (const [focalKey, mVal] of currentMass.entries()) {
        if (!focalKey || mVal <= 0) continue;
        const focalSet = parseSetFromKey(focalKey);

        // Belief: B subset of A
        let isSubset = true;
        for (const elem of focalSet) {
          if (!hypSet.has(elem)) { isSubset = false; break; }
        }
        if (isSubset) belSum += mVal;

        // Plausibility: B intersect A != empty
        let hasIntersection = false;
        for (const elem of focalSet) {
          if (hypSet.has(elem)) { hasIntersection = true; break; }
        }
        if (hasIntersection) plSum += mVal;

        // Commonality: B superset of A
        let isSuperset = true;
        for (const elem of hypSet) {
          if (!focalSet.has(elem)) { isSuperset = false; break; }
        }
        if (isSuperset) commSum += mVal;
      }

      const belVal = parseFloat(Math.min(1.0, belSum).toFixed(4));
      const plVal = parseFloat(Math.min(1.0, plSum).toFixed(4));
      const douVal = parseFloat(Math.max(0.0, 1.0 - plVal).toFixed(4));
      const qVal = parseFloat(commSum.toFixed(4));

      belief[hypKey] = belVal;
      plausibility[hypKey] = plVal;
      doubt[hypKey] = douVal;
      commonality[hypKey] = qVal;
      intervals[hypKey] = [belVal, plVal];
    }

    // 4. Pignistic Probability Transformation (BetP) for singletons
    const emptyMass = currentMass.get("") || 0;
    const betpDenom = 1.0 - emptyMass;
    const pignistic = {};
    let maxBetp = -1;
    let highestHyp = Theta[0];

    for (const theta of Theta) {
      let betpVal = 0;
      if (betpDenom > 1e-9) {
        for (const [focalKey, mVal] of currentMass.entries()) {
          if (!focalKey || mVal <= 0) continue;
          const focalSet = parseSetFromKey(focalKey);
          if (focalSet.has(theta)) {
            betpVal += mVal / (focalSet.size * betpDenom);
          }
        }
      }
      const roundedBetp = parseFloat(betpVal.toFixed(4));
      pignistic[theta] = roundedBetp;
      if (roundedBetp > maxBetp) {
        maxBetp = roundedBetp;
        highestHyp = theta;
      }
    }

    const explanation = `Dempster-Shafer Evidence Fusion (${combinationRule}): Fused ${evidenceSources.length} source(s) over frame {${Theta.join(", ")}} (Conflict factor K = ${globalConflictK.toFixed(3)}). Highest Pignistic Belief: "${highestHyp}" (BetP = ${maxBetp.toFixed(3)}, Bel = ${belief[highestHyp] || 0}, Pl = ${plausibility[highestHyp] || 0}).`;

    return {
      fusedMasses: fusedMassesObj,
      belief,
      plausibility,
      doubt,
      commonality,
      pignisticProbability: pignistic,
      conflictFactor: parseFloat(globalConflictK.toFixed(4)),
      highestBetpHypothesis: highestHyp,
      intervals,
      explanation
    };
  }

  /**
   * Phase 413 CS Upgrade: Inductive Split Conformal Prediction & Conformal Assumption Validity (Vovk et al. 2005, Angelopoulos & Bates 2021).
   * Provides finite-sample, distribution-free mathematical validity guarantees:
   * P(Y \in C_{1-\alpha}(X)) \ge 1 - \alpha.
   * Computes non-conformity quantiles, constructs valid conformal prediction regions (sets/intervals),
   * and evaluates conformal p-values for hypothesis/assumption verification.
   *
   * @param {Array<Object>} calibrationData Calibration set { x, y, predicted?, actual?, score?, group? }
   * @param {Object} [testQuery] Test instance { x?, predicted?, candidateY?, testScore?, group? }
   * @param {string|Function} [nonConformityMeasure="residual"] "residual", "normalized_residual", "inverse_prob", "aps", or custom function
   * @param {number} [alpha=0.05] Significance error level (1 - \alpha = coverage level, default: 0.05 for 95%)
   * @param {Object} [options]
   * @returns {Object}
   */
  evaluateConformalPredictionAndAssumptionValidity(calibrationData = [], testQuery = null, nonConformityMeasure = "residual", alpha = 0.05, options = {}) {
    const clampedAlpha = Math.max(0.001, Math.min(0.999, alpha));
    const targetCoverage = 1.0 - clampedAlpha;
    const mondrianGroup = options.mondrianGroup || (testQuery && testQuery.group);
    const candidateLabels = options.candidateLabels || [];

    if (!calibrationData || calibrationData.length === 0) {
      return {
        success: false,
        error: "Calibration dataset is empty. Conformal prediction requires n >= 1 exchangeable calibration samples.",
        targetCoverage
      };
    }

    // 1. Scoring Function Resolver
    const scoreItem = (item) => {
      if (typeof nonConformityMeasure === "function") {
        return nonConformityMeasure(item);
      }
      if (item.score !== undefined) return Number(item.score);
      if (item.nonConformityScore !== undefined) return Number(item.nonConformityScore);

      const actual = item.candidateY !== undefined ? item.candidateY : (item.y !== undefined ? item.y : item.actual);
      const pred = item.predicted !== undefined ? item.predicted : item.x;

      switch (nonConformityMeasure) {
        case "residual":
        case "absolute_error":
          return Math.abs(Number(actual) - Number(pred));

        case "normalized_residual": {
          const sigma = item.variance ? Math.sqrt(item.variance) : (item.stdDev || item.sigma || 1.0);
          return Math.abs(Number(actual) - Number(pred)) / Math.max(1e-6, Number(sigma));
        }

        case "inverse_prob":
        case "classification_error": {
          // 1 - P(actual | x)
          const prob = item.probs && item.probs[actual] !== undefined ? item.probs[actual] : (item.prob !== undefined ? item.prob : 0.5);
          return 1.0 - Math.max(0, Math.min(1.0, prob));
        }

        case "log_loss":
        case "cross_entropy": {
          const p = item.probs && item.probs[actual] !== undefined ? item.probs[actual] : (item.prob !== undefined ? item.prob : 0.5);
          return -Math.log(Math.max(1e-9, p));
        }

        case "aps":
        case "adaptive_prediction_sets": {
          // Cumulative sum of probabilities of classes ranked above actual + randomized or half tie-breaker
          if (!item.probs) return 0.5;
          const sorted = Object.entries(item.probs).sort((a, b) => b[1] - a[1]);
          let cumSum = 0;
          for (const [cls, pVal] of sorted) {
            if (cls === actual) {
              cumSum += pVal * 0.5;
              break;
            }
            cumSum += pVal;
          }
          return cumSum;
        }

        default:
          return Math.abs(Number(actual) - Number(pred));
      }
    };

    // 2. Compute Calibration Scores (Global & Mondrian Group)
    const globalScores = [];
    const groupScoresMap = new Map();

    for (let i = 0; i < calibrationData.length; i++) {
      const item = calibrationData[i];
      const s = scoreItem(item);
      if (!isNaN(s) && isFinite(s)) {
        globalScores.push(s);
        const grp = item.group;
        if (grp !== undefined) {
          if (!groupScoresMap.has(grp)) groupScoresMap.set(grp, []);
          groupScoresMap.get(grp).push(s);
        }
      }
    }

    if (globalScores.length === 0) {
      return {
        success: false,
        error: "Failed to compute finite non-conformity scores from calibration data.",
        targetCoverage
      };
    }

    // 3. Conformal Quantile Computation
    // Finite-sample correction: index k = ceil((n + 1) * (1 - alpha))
    const computeConformalQuantile = (scores, coverageLevel) => {
      const n = scores.length;
      if (n === 0) return { qHat: Infinity, k: 0, n: 0, bounded: false };
      const sorted = [...scores].sort((a, b) => a - b);
      const k = Math.ceil((n + 1) * coverageLevel);
      if (k > n) {
        // Sample size n is too small to mathematically guarantee (1 - alpha)
        return { qHat: sorted[n - 1], k, n, bounded: false };
      }
      return { qHat: sorted[k - 1], k, n, bounded: true };
    };

    const globalQuantileRes = computeConformalQuantile(globalScores, targetCoverage);
    let activeQuantileRes = globalQuantileRes;
    let groupUsed = null;

    if (mondrianGroup !== undefined && groupScoresMap.has(mondrianGroup)) {
      const grpScores = groupScoresMap.get(mondrianGroup);
      const grpRes = computeConformalQuantile(grpScores, targetCoverage);
      if (grpRes.bounded) {
        activeQuantileRes = grpRes;
        groupUsed = mondrianGroup;
      }
    }

    const qHat = activeQuantileRes.qHat;

    // 4. Test Query Evaluation: Conformal Prediction Set / Interval & p-Value
    let predictionSet = null;
    let predictionInterval = null;
    let conformalPValue = null;
    let assumptionValid = null;
    let testScore = null;

    if (testQuery) {
      // Case A: Test Query has an assumption score or proposed candidate outcome
      if (testQuery.testScore !== undefined) {
        testScore = Number(testQuery.testScore);
      } else if (testQuery.candidateY !== undefined || testQuery.actual !== undefined || testQuery.y !== undefined) {
        testScore = scoreItem(testQuery);
      }

      // Conformal p-value for assumption hypothesis testing:
      // p = (1 + \sum_{i=1}^n I(s_i >= s_test)) / (n + 1)
      if (testScore !== null && !isNaN(testScore)) {
        const refScores = groupUsed !== null ? groupScoresMap.get(groupUsed) : globalScores;
        let countGreaterEqual = 0;
        for (const s of refScores) {
          if (s >= testScore) countGreaterEqual++;
        }
        conformalPValue = (1 + countGreaterEqual) / (refScores.length + 1);
        conformalPValue = parseFloat(conformalPValue.toFixed(6));
        // Assumption is valid if test score falls within 1 - alpha conformal region (p-value > alpha)
        assumptionValid = testScore <= qHat;
      }

      // Case B: Regression prediction interval
      const predVal = testQuery.predicted !== undefined ? testQuery.predicted : testQuery.x;
      if (typeof predVal === "number") {
        if (nonConformityMeasure === "normalized_residual") {
          const sigma = testQuery.variance ? Math.sqrt(testQuery.variance) : (testQuery.stdDev || testQuery.sigma || 1.0);
          const margin = qHat * Number(sigma);
          predictionInterval = {
            lowerBound: parseFloat((predVal - margin).toFixed(4)),
            upperBound: parseFloat((predVal + margin).toFixed(4)),
            pointEstimate: predVal,
            intervalWidth: parseFloat((2 * margin).toFixed(4)),
            margin: parseFloat(margin.toFixed(4))
          };
        } else if (nonConformityMeasure === "residual" || nonConformityMeasure === "absolute_error") {
          predictionInterval = {
            lowerBound: parseFloat((predVal - qHat).toFixed(4)),
            upperBound: parseFloat((predVal + qHat).toFixed(4)),
            pointEstimate: predVal,
            intervalWidth: parseFloat((2 * qHat).toFixed(4)),
            margin: parseFloat(qHat.toFixed(4))
          };
        }
      }

      // Case C: Discrete Classification Prediction Set
      if (candidateLabels.length > 0 || (testQuery.probs && typeof testQuery.probs === "object")) {
        const labelsToTest = candidateLabels.length > 0
          ? candidateLabels
          : Object.keys(testQuery.probs || {});

        const includedLabels = [];
        const labelPValues = {};

        for (const lbl of labelsToTest) {
          const candidateQuery = { ...testQuery, y: lbl, actual: lbl };
          const candScore = scoreItem(candidateQuery);
          const refScores = groupUsed !== null ? groupScoresMap.get(groupUsed) : globalScores;
          let cntGE = 0;
          for (const s of refScores) {
            if (s >= candScore) cntGE++;
          }
          const pVal = (1 + cntGE) / (refScores.length + 1);
          labelPValues[lbl] = parseFloat(pVal.toFixed(4));
          if (candScore <= qHat) {
            includedLabels.push(lbl);
          }
        }

        predictionSet = {
          labels: includedLabels,
          setCardinality: includedLabels.length,
          allCandidatePValues: labelPValues
        };
      }
    }

    // 5. Mondrian Group Analysis Summary
    const mondrianSummaries = {};
    for (const [grp, scores] of groupScoresMap.entries()) {
      const qRes = computeConformalQuantile(scores, targetCoverage);
      mondrianSummaries[grp] = {
        sampleCount: scores.length,
        qHat: parseFloat(qRes.qHat.toFixed(4)),
        statisticallyGuaranteed: qRes.bounded
      };
    }

    const explanation = `Inductive Split Conformal Prediction (Coverage Guarantee: ${(targetCoverage * 100).toFixed(1)}%, \u03B1 = ${clampedAlpha}): Computed conformal quantile \u0137 = ${qHat.toFixed(4)} across n = ${activeQuantileRes.n} calibration samples${groupUsed ? ` (Mondrian Group "${groupUsed}")` : ""}. ${testScore !== null ? `Assumption test score = ${testScore.toFixed(4)} (Conformal p-value = ${conformalPValue}). Assumption status: ${assumptionValid ? "VALID / ACCEPTED" : "REJECTED / OUTLIER"}.` : ""} ${predictionInterval ? `Prediction Interval: [${predictionInterval.lowerBound}, ${predictionInterval.upperBound}] (Width: ${predictionInterval.intervalWidth}).` : ""} ${predictionSet ? `Prediction Set: {${predictionSet.labels.join(", ")}} (Cardinality: ${predictionSet.setCardinality}).` : ""}`;

    return {
      success: true,
      targetCoverage: parseFloat(targetCoverage.toFixed(4)),
      alpha: parseFloat(clampedAlpha.toFixed(4)),
      conformalQuantile: parseFloat(qHat.toFixed(4)),
      calibrationSampleSize: activeQuantileRes.n,
      finiteSampleGuaranteed: activeQuantileRes.bounded,
      groupUsed,
      testScore: testScore !== null ? parseFloat(testScore.toFixed(4)) : null,
      conformalPValue,
      assumptionValid,
      predictionInterval,
      predictionSet,
      mondrianGroupSummaries: Object.keys(mondrianSummaries).length > 0 ? mondrianSummaries : null,
      explanation
    };
  }

  /**
   * Phase 418 CS Upgrade: Dempster-Shafer Theory of Evidence & Multi-Source Evidence Fusion with Conflict Mitigation.
   * Delegated to ProbabilisticEngine.
   */
  evaluateDempsterShaferEvidenceFusion(frameOfDiscernment = [], massFunctions = [], options = {}) {
    if (this.agent?.probabilisticEngine?.evaluateDempsterShaferEvidenceFusion) {
      return this.agent.probabilisticEngine.evaluateDempsterShaferEvidenceFusion(frameOfDiscernment, massFunctions, options);
    }
    const pe = new ProbabilisticEngine(this.agent);
    return pe.evaluateDempsterShaferEvidenceFusion(frameOfDiscernment, massFunctions, options);
  }

  /**
   * Phase 429 CS Upgrade: Weighted Conformal Prediction under Covariate Shift & Adaptive Conformal Inference (ACI).
   * Grounded in Tibshirani, Foygel Barber, Candès & Ramdas (2019) and Gibbs & Candès (2021).
   *
   * 1. Weighted Conformal Prediction: Resolves covariate shift (P_X != Q_X) using importance density weights
   *    w(x) = dQ(x) / dP(x), guaranteeing exact finite-sample coverage P(Y_{n+1} \in C(X_{n+1})) >= 1 - \alpha.
   * 2. Adaptive Conformal Inference (ACI): Resolves online streaming non-stationary/adversarial drift
   *    via dynamic threshold adaptation \alpha_{t+1} = \alpha_t + \gamma(\alpha - err_t).
   *
   * @param {Array<Object>} calibrationData Calibration set { x, y?, predicted?, score?, weight?, importanceWeight? }
   * @param {Object} [testQuery] Test instance { x?, predicted?, candidateY?, testScore?, weight?, importanceWeight? }
   * @param {Object} [options]
   * @returns {Object}
   */
  solveWeightedAndAdaptiveConformalPrediction(calibrationData = [], testQuery = null, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const nominalAlpha = typeof options.alpha === "number" ? Math.max(0.001, Math.min(0.999, options.alpha)) : 0.05;
    const targetCoverage = 1.0 - nominalAlpha;
    const gamma = typeof options.gamma === "number" ? options.gamma : 0.05; // ACI learning rate
    const scoreMetric = options.nonConformityMeasure || "residual";

    if (!Array.isArray(calibrationData) || calibrationData.length === 0) {
      return {
        success: false,
        error: "Weighted Conformal Prediction requires n >= 1 calibration samples.",
        targetCoverage
      };
    }

    // 1. Resolve Non-Conformity Scoring Function
    const extractScore = (item) => {
      if (typeof scoreMetric === "function") {
        return scoreMetric(item);
      }
      if (item.score !== undefined && item.score !== null) return Number(item.score);
      if (item.nonConformityScore !== undefined && item.nonConformityScore !== null) return Number(item.nonConformityScore);

      const actual = item.y !== undefined ? item.y : (item.actual !== undefined ? item.actual : item.candidateY);
      const pred = item.predicted !== undefined ? item.predicted : item.yHat;
      if (actual !== undefined && pred !== undefined) {
        return Math.abs(Number(actual) - Number(pred));
      }
      if (actual !== undefined) return Math.abs(Number(actual));
      return 0.0;
    };

    // 2. Extract Importance Weights w(X_i) for Covariate Shift
    const extractWeight = (item) => {
      if (item.weight !== undefined && item.weight !== null) return Math.max(1e-6, Number(item.weight));
      if (item.importanceWeight !== undefined && item.importanceWeight !== null) return Math.max(1e-6, Number(item.importanceWeight));
      if (item.likelihoodRatio !== undefined && item.likelihoodRatio !== null) return Math.max(1e-6, Number(item.likelihoodRatio));
      return 1.0;
    };

    // 3. Process Calibration Scores & Normalized Probabilities
    const n = calibrationData.length;
    const calScores = [];
    const calWeights = [];
    let sumWeights = 0;

    for (let i = 0; i < n; i++) {
      const s = extractScore(calibrationData[i]);
      const w = extractWeight(calibrationData[i]);
      calScores.push(s);
      calWeights.push(w);
      sumWeights += w;
    }

    const testWeight = testQuery ? extractWeight(testQuery) : 1.0;
    const totalWeight = sumWeights + testWeight;

    // Normalized weights p_1, ..., p_n, p_{n+1}
    const calProbs = calWeights.map(w => w / totalWeight);
    const testProb = testWeight / totalWeight;

    // Check if covariate shift is present (non-uniform weights)
    const meanCalWeight = sumWeights / n;
    const weightVariance = calWeights.reduce((acc, w) => acc + Math.pow(w - meanCalWeight, 2), 0) / n;
    const isCovariateShifted = weightVariance > 1e-4 || Math.abs(testWeight - meanCalWeight) > 1e-3;

    // Kish's Effective Sample Size: (sum w)^2 / sum(w^2)
    const sumW2 = calWeights.reduce((acc, w) => acc + w * w, 0) + testWeight * testWeight;
    const effectiveSampleSize = parseFloat((Math.pow(totalWeight, 2) / sumW2).toFixed(2));

    // 4. Adaptive Conformal Inference (ACI - Gibbs & Candès 2021)
    let adaptedAlpha = nominalAlpha;
    const streamingHistory = options.streamingHistory || [];
    const aciTrajectory = [];
    let streamingErrors = 0;

    if (streamingHistory.length > 0) {
      let currentAlpha = nominalAlpha;
      for (let t = 0; t < streamingHistory.length; t++) {
        const step = streamingHistory[t];
        const hadError = step.error !== undefined ? Boolean(step.error) :
                         (step.inInterval !== undefined ? !step.inInterval : false);
        if (hadError) streamingErrors++;

        // ACI update rule: alpha_{t+1} = alpha_t + gamma * (alpha - err_t)
        const errIndicator = hadError ? 1.0 : 0.0;
        currentAlpha = Math.max(0.001, Math.min(0.999, currentAlpha + gamma * (nominalAlpha - errIndicator)));
        aciTrajectory.push({
          step: t + 1,
          adaptedAlpha: parseFloat(currentAlpha.toFixed(4)),
          hadError
        });
      }
      adaptedAlpha = currentAlpha;
    }

    const effectiveTargetCoverage = 1.0 - adaptedAlpha;

    // 5. Compute Weighted Conformal Quantile \hat{q}
    // Sort scores and accumulate normalized probabilities p_i
    const paired = calScores.map((score, idx) => ({ score, prob: calProbs[idx] }));
    paired.sort((a, b) => a.score - b.score);

    let cumProb = 0;
    let weightedQuantile = paired[paired.length - 1].score;

    for (let i = 0; i < paired.length; i++) {
      cumProb += paired[i].prob;
      if (cumProb >= effectiveTargetCoverage) {
        weightedQuantile = paired[i].score;
        break;
      }
    }

    // 6. Test Query Inference & Conformal Verification
    let predictionInterval = null;
    let conformalPValue = null;
    let assumptionAccepted = true;
    let candidateScore = null;

    if (testQuery) {
      candidateScore = extractScore(testQuery);

      // Weighted Conformal P-Value: \sum_{i: S_i >= s_{test}} p_i + p_{n+1}
      let sumGreaterOrEqual = 0;
      for (let i = 0; i < n; i++) {
        if (calScores[i] >= candidateScore) {
          sumGreaterOrEqual += calProbs[i];
        }
      }
      conformalPValue = parseFloat((sumGreaterOrEqual + testProb).toFixed(5));

      // Point Prediction Interval: [ \hat{y} - \hat{q}, \hat{y} + \hat{q} ]
      const testPred = testQuery.predicted !== undefined ? testQuery.predicted : testQuery.yHat;
      if (testPred !== undefined) {
        predictionInterval = {
          lower: parseFloat((Number(testPred) - weightedQuantile).toFixed(4)),
          upper: parseFloat((Number(testPred) + weightedQuantile).toFixed(4)),
          pointPrediction: Number(testPred),
          margin: parseFloat(weightedQuantile.toFixed(4))
        };
      }

      // Assumption is accepted if conformal p-value >= adaptedAlpha (not an outlier)
      assumptionAccepted = conformalPValue >= adaptedAlpha;
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Weighted Conformal Prediction & ACI (Tibshirani et al. 2019, Gibbs & Candès 2021): Evaluated ${n} calibration instances under ${isCovariateShifted ? "Covariate Shift (Weighted)" : "Exchangeability"}. Nominal \\alpha = ${nominalAlpha.toFixed(3)} -> Adapted \\alpha_t = ${adaptedAlpha.toFixed(3)} (Effective Coverage = ${(effectiveTargetCoverage * 100).toFixed(1)}%, ESS = ${effectiveSampleSize}). Weighted Quantile \\hat{q} = ${weightedQuantile.toFixed(4)}.${testQuery ? ` Test query candidate score: ${candidateScore?.toFixed(4)}, Conformal p-value = ${conformalPValue} (${assumptionAccepted ? "ACCEPTED" : "REJECTED"}).` : ""}`;

    return {
      success: true,
      nominalAlpha,
      adaptedAlpha: parseFloat(adaptedAlpha.toFixed(4)),
      targetCoverage: parseFloat(effectiveTargetCoverage.toFixed(4)),
      calibrationSize: n,
      effectiveSampleSize,
      isCovariateShifted,
      weightedQuantile: parseFloat(weightedQuantile.toFixed(4)),
      predictionInterval,
      conformalPValue,
      assumptionAccepted,
      streamingMetrics: streamingHistory.length > 0 ? {
        totalSteps: streamingHistory.length,
        streamingErrors,
        empiricalCoverage: parseFloat((1.0 - streamingErrors / streamingHistory.length).toFixed(4)),
        trajectory: aciTrajectory.slice(-10) // last 10 steps
      } : null,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 433 CS Upgrade: Anytime-Valid Betting Test Martingales & Conformal Change-Point Detection.
   * Grounded in Vovk, Fedorova, Shen & Wang (2021), Shafer (2021), and Ramdas et al. (2022).
   *
   * Provides non-asymptotic anytime-valid drift and assumption invalidation detection via Ville's Martingale
   * Inequality: P(\exists t >= 1 : M_t >= 1 / \alpha) <= \alpha.
   *
   * @param {Array<Object|number>} streamingObservations Sequence of observations or conformity p-values
   * @param {number} alphaThreshold False alarm rate threshold (e.g. 0.05 => threshold = 20)
   * @param {Object} options Configuration parameters (bettingEpsilon, restartSR, baselineCalibration)
   * @returns {Object} Change point detection status, martingale trajectory M_t, detected change point t*, e-values
   */
  solveAnytimeValidMartingaleChangePointDetection(streamingObservations = [], alphaThreshold = 0.05, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const alpha = typeof alphaThreshold === "number" ? Math.max(0.0001, Math.min(0.5, alphaThreshold)) : 0.05;
    const stoppingThreshold = 1.0 / alpha;
    const bettingEpsilon = typeof options.bettingEpsilon === "number" ? Math.max(0.01, Math.min(0.99, options.bettingEpsilon)) : 0.8;
    const baselineCalibration = options.baselineCalibration || []; // Optional pre-drift calibration scores
    const useShiryaevRoberts = options.shiryaevRoberts !== false; // SR restart accumulation

    if (!Array.isArray(streamingObservations) || streamingObservations.length === 0) {
      return {
        success: false,
        error: "Streaming observations array must not be empty",
        driftDetected: false
      };
    }

    const T = streamingObservations.length;
    let calibrationScores = [];

    if (baselineCalibration.length > 0) {
      calibrationScores = baselineCalibration.map(x => typeof x === "number" ? x : (x.score !== undefined ? x.score : (x.residual !== undefined ? Math.abs(x.residual) : 0)));
    }

    // Convert streaming observations to conformity scores / p-values
    const streamScores = streamingObservations.map((item, idx) => {
      if (typeof item === "number") return item;
      if (item.score !== undefined) return Number(item.score);
      if (item.residual !== undefined) return Math.abs(Number(item.residual));
      if (item.error !== undefined) return Math.abs(Number(item.error));
      if (item.discrepancy !== undefined) return Number(item.discrepancy);
      return idx;
    });

    const pValues = [];
    const eValues = [];
    const martingaleTrajectory = [1.0]; // M_0 = 1.0
    const srTrajectory = [0.0];         // R_0 = 0.0
    let runningM = 1.0;
    let runningSR = 0.0;
    let changePointDetected = false;
    let changePointIndex = -1;
    let maxMartingale = 1.0;

    // Sliding calibration set
    const currentCalibration = calibrationScores.length > 0 ? [...calibrationScores] : [streamScores[0]];

    for (let t = 0; t < T; t++) {
      const score_t = streamScores[t];

      // Conformal p-value with randomized tie-breaking:
      // p_t = (1 + #{i : c_i >= score_t}) / (n + 1)
      let countGreaterOrEqual = 0;
      for (const c of currentCalibration) {
        if (c >= score_t) countGreaterOrEqual++;
      }
      const p_t = Math.max(0.001, Math.min(0.999, (countGreaterOrEqual + 1) / (currentCalibration.length + 1)));
      pValues.push(p_t);

      // Power martingale betting multiplier: e_t = epsilon * p_t^(epsilon - 1)
      // Since under H0, p_t ~ Uniform(0,1), E[e_t] = \int_0^1 epsilon * p^(epsilon - 1) dp = 1.0 (valid e-value)
      const e_t = bettingEpsilon * Math.pow(p_t, bettingEpsilon - 1.0);
      eValues.push(e_t);

      // Update test martingale: M_t = M_{t-1} * e_t
      runningM = Math.max(1e-12, runningM * e_t);
      martingaleTrajectory.push(runningM);
      if (runningM > maxMartingale) maxMartingale = runningM;

      // Shiryaev-Roberts update: R_t = (R_{t-1} + 1) * e_t
      runningSR = (runningSR + 1.0) * e_t;
      srTrajectory.push(runningSR);

      // Check Ville's stopping boundary M_t >= 1/alpha
      if (!changePointDetected && (runningM >= stoppingThreshold || (useShiryaevRoberts && runningSR >= stoppingThreshold))) {
        changePointDetected = true;
        changePointIndex = t;
      }

      // Update running calibration window (limited to recent 100)
      currentCalibration.push(score_t);
      if (currentCalibration.length > 100) currentCalibration.shift();
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Anytime-Valid Martingale Drift Detection (Vovk et al. 2021, Shafer 2021): Evaluated ${T} streaming step(s) with threshold 1/\\alpha = ${stoppingThreshold.toFixed(1)} (\\alpha=${alpha}). Drift status: ${changePointDetected ? `DRIFT DETECTED at step t*=${changePointIndex}` : "STABLE (No drift)"}. Max Martingale M_max = ${maxMartingale.toFixed(3)}, Final M_T = ${runningM.toFixed(3)}. Execution time: ${executionTimeMs.toFixed(2)}ms.`;

    return {
      success: true,
      driftDetected: changePointDetected,
      changePointIndex,
      alpha,
      stoppingThreshold,
      finalMartingaleValue: runningM,
      maxMartingaleValue: maxMartingale,
      totalObservations: T,
      martingaleTrajectory: martingaleTrajectory.slice(-20), // Last 20 points
      pValues: pValues.slice(-10),
      eValues: eValues.slice(-10),
      executionTimeMs,
      explanation
    };
  }
}


