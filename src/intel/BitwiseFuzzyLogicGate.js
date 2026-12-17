import { Sys, Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Belnap-Dunn 4-Valued Logic States
 */
export const BelnapState = Object.freeze({
  TRUE: "TRUE",       // High positive evidence, low negative evidence
  FALSE: "FALSE",     // Low positive evidence, high negative evidence
  BOTH: "BOTH",       // Contradictory / Over-determined (high positive + high negative)
  NEITHER: "NEITHER"  // Unknown / Under-determined / Open (low positive + low negative)
});

/**
 * BitwiseFuzzyLogicGate
 * High-performance multi-state fuzzy reasoning engine operating on hyperdimensional SDRs
 * and continuous truth degrees in [0.0, 1.0].
 * 
 * Enables the BitIntel Engine to process multi-state truth values, continuous t-norms/t-conorms,
 * Belnap-Dunn 4-valued bilattices, and perform fuzzy constraint masking over a "Cloud of Options".
 */
export class BitwiseFuzzyLogicGate {
  /**
   * Encodes a continuous fuzzy truth degree in [0.0, 1.0] into a 256-bit Graded Truth SDR.
   * Thermometric / Stochastic bit mapping ensures popcount(SDR) / 256 == truthDegree.
   * @param {number} truthDegree Float in [0.0, 1.0]
   * @param {"thermometer"|"stochastic"} mode Encoding mode
   * @returns {SDR} Acquired 256-bit SDR
   */
  static truthToSDR(truthDegree = 0.5, mode = "thermometer") {
    const sdr = SDR.acquire();
    const deg = Math.max(0.0, Math.min(1.0, truthDegree));
    const activeBits = Math.round(deg * 256);

    if (activeBits === 0) {
      sdr.b.fill(0);
      return sdr;
    }
    if (activeBits >= 256) {
      sdr.b.fill(0xFFFFFFFF);
      return sdr;
    }

    if (mode === "thermometer") {
      // Contiguous thermometric fill: first activeBits bits are set to 1
      const fullWords = activeBits >>> 5; // activeBits / 32
      const remBits = activeBits & 31;    // activeBits % 32

      for (let w = 0; w < fullWords; w++) {
        sdr.b[w] = 0xFFFFFFFF;
      }
      if (remBits > 0 && fullWords < 8) {
        sdr.b[fullWords] = ((1 << remBits) - 1) >>> 0;
      }
      for (let w = fullWords + (remBits > 0 ? 1 : 0); w < 8; w++) {
        sdr.b[w] = 0;
      }
    } else {
      // Stochastic bit sampling with deterministic seed
      const sampleMask = Sys.bitwiseSample(activeBits * 104729, deg);
      for (let w = 0; w < 8; w++) {
        sdr.b[w] = Sys.bitwiseSample((activeBits + w) * 7919, deg);
      }
    }

    return sdr;
  }

  /**
   * Decodes a 256-bit SDR into its continuous fuzzy truth degree in [0.0, 1.0].
   * @param {SDR} sdr
   * @returns {number}
   */
  static sdrToTruth(sdr) {
    if (!sdr) return 0.0;
    return sdr.popcount() / 256.0;
  }

  /**
   * Classifies evidence into Belnap-Dunn 4-Valued Bilattice state.
   * @param {number} positiveEvidence Credibility / supporting evidence in [0, 1]
   * @param {number} negativeEvidence Refutation / contradicting evidence in [0, 1]
   * @param {number} threshold Threshold boundary (default 0.5)
   * @returns {{ state: string, degreeOfTruth: number, degreeOfFalsity: number, informationDegree: number, inconsistencyDegree: number }}
   */
  static classifyBelnapState(positiveEvidence = 0.5, negativeEvidence = 0.0, threshold = 0.5) {
    const pos = Math.max(0.0, Math.min(1.0, positiveEvidence));
    const neg = Math.max(0.0, Math.min(1.0, negativeEvidence));

    let state;
    if (pos >= threshold && neg < threshold) {
      state = BelnapState.TRUE;
    } else if (pos < threshold && neg >= threshold) {
      state = BelnapState.FALSE;
    } else if (pos >= threshold && neg >= threshold) {
      state = BelnapState.BOTH; // Inconsistent / Contradiction
    } else {
      state = BelnapState.NEITHER; // Unknown / Open hypothesis
    }

    return {
      state,
      degreeOfTruth: pos,
      degreeOfFalsity: neg,
      informationDegree: (pos + neg) / 2.0,       // Knowledge ordering
      inconsistencyDegree: Math.max(0.0, pos + neg - 1.0) // Conflicting belief
    };
  }

  /**
   * Computes Fuzzy T-Norm (Fuzzy AND / Conjunction)
   * @param {number} a Truth degree in [0, 1]
   * @param {number} b Truth degree in [0, 1]
   * @param {"godel"|"lukasiewicz"|"product"|"nilpotent"} family
   */
  static tNorm(a, b, family = "godel") {
    const va = Math.max(0.0, Math.min(1.0, a));
    const vb = Math.max(0.0, Math.min(1.0, b));

    switch (family) {
      case "lukasiewicz":
        return Math.max(0.0, va + vb - 1.0);
      case "product":
        return va * vb;
      case "nilpotent":
        return (va + vb > 1.0) ? Math.min(va, vb) : 0.0;
      case "godel":
      default:
        return Math.min(va, vb);
    }
  }

  /**
   * Computes Fuzzy T-Conorm (Fuzzy OR / Disjunction / S-Norm)
   * @param {number} a Truth degree in [0, 1]
   * @param {number} b Truth degree in [0, 1]
   * @param {"godel"|"lukasiewicz"|"product"|"nilpotent"} family
   */
  static tConorm(a, b, family = "godel") {
    const va = Math.max(0.0, Math.min(1.0, a));
    const vb = Math.max(0.0, Math.min(1.0, b));

    switch (family) {
      case "lukasiewicz":
        return Math.min(1.0, va + vb);
      case "product":
        return va + vb - (va * vb);
      case "nilpotent":
        return (va + vb < 1.0) ? Math.max(va, vb) : 1.0;
      case "godel":
      default:
        return Math.max(va, vb);
    }
  }

  /**
   * Computes Fuzzy Negation (Fuzzy NOT)
   * @param {number} a Truth degree in [0, 1]
   * @param {number} lambda Sugeno parameter (lambda = 0 gives standard 1 - a)
   */
  static fuzzyNot(a, lambda = 0.0) {
    const va = Math.max(0.0, Math.min(1.0, a));
    if (lambda === 0.0) {
      return 1.0 - va;
    }
    return (1.0 - va) / (1.0 + lambda * va);
  }

  /**
   * Computes Fuzzy Implication (IF a THEN b)
   * @param {number} a Antecedent truth degree in [0, 1]
   * @param {number} b Consequent truth degree in [0, 1]
   * @param {"godel"|"lukasiewicz"|"reichenbach"|"kleene_dienes"|"mamdani"} family
   */
  static fuzzyImplication(a, b, family = "godel") {
    const va = Math.max(0.0, Math.min(1.0, a));
    const vb = Math.max(0.0, Math.min(1.0, b));

    switch (family) {
      case "lukasiewicz":
        return Math.min(1.0, 1.0 - va + vb);
      case "reichenbach":
        return 1.0 - va + (va * vb);
      case "kleene_dienes":
        return Math.max(1.0 - va, vb);
      case "mamdani":
        return Math.min(va, vb);
      case "godel":
      default:
        return va <= vb ? 1.0 : vb;
    }
  }

  /**
   * Bitwise Vectorized Fuzzy AND (T-Norm) across two Graded SDRs.
   * Modifies outputSDR in-place with zero heap allocations.
   * @param {SDR} sdrA
   * @param {SDR} sdrB
   * @param {SDR} outputSDR
   */
  static bitwiseFuzzyAND(sdrA, sdrB, outputSDR) {
    for (let w = 0; w < 8; w++) {
      outputSDR.b[w] = (sdrA.b[w] & sdrB.b[w]) >>> 0;
    }
    return outputSDR;
  }

  /**
   * Bitwise Vectorized Fuzzy OR (T-Conorm) across two Graded SDRs.
   * Modifies outputSDR in-place with zero heap allocations.
   * @param {SDR} sdrA
   * @param {SDR} sdrB
   * @param {SDR} outputSDR
   */
  static bitwiseFuzzyOR(sdrA, sdrB, outputSDR) {
    for (let w = 0; w < 8; w++) {
      outputSDR.b[w] = (sdrA.b[w] | sdrB.b[w]) >>> 0;
    }
    return outputSDR;
  }

  /**
   * Bitwise Vectorized Fuzzy NOT (Involutive Negation) on an SDR.
   * @param {SDR} sdrA
   * @param {SDR} outputSDR
   */
  static bitwiseFuzzyNOT(sdrA, outputSDR) {
    for (let w = 0; w < 8; w++) {
      outputSDR.b[w] = (~sdrA.b[w]) >>> 0;
    }
    return outputSDR;
  }

  /**
   * Multi-Criteria Evaluation over a Cloud of Options under Uncertainty.
   * Processes an array of candidate options/hypotheses using multi-channel fuzzy membership,
   * Belnap bilattice valuation, alpha-cut thresholding, and defuzzification.
   * 
   * @param {Array<{id: string, sdr?: SDR, label?: string, plausibility?: number, coherence?: number, ethicalScore?: number, positiveEvidence?: number, negativeEvidence?: number}>} optionsCloud
   * @param {Object} [criteria]
   * @param {number} [criteria.alphaCut=0.5] Minimum composite fuzzy truth threshold
   * @param {number[]} [criteria.weights=[0.35, 0.35, 0.30]] Weights for [plausibility, coherence, ethicalScore]
   * @param {"godel"|"lukasiewicz"|"product"|"owa"} [criteria.aggregationMode="owa"]
   * @returns {Object} Evaluation summary, ranked options, alpha-cut valid set, defuzzified consensus centroid, and fuzzy entropy.
   */
  static evaluateCloudOfOptions(optionsCloud = [], criteria = {}) {
    if (!Array.isArray(optionsCloud) || optionsCloud.length === 0) {
      return {
        optimalOption: null,
        rankedOptions: [],
        alphaCutPassedOptions: [],
        fuzzyEntropy: 0,
        defuzzifiedScore: 0,
        summary: "Cloud of Options is empty."
      };
    }

    const alphaCut = criteria.alphaCut !== undefined ? criteria.alphaCut : 0.5;
    const weights = criteria.weights || [0.4, 0.35, 0.25]; // Plausibility, Coherence, Ethical
    const aggMode = criteria.aggregationMode || "owa";

    const evaluated = [];
    let sumDefuzz = 0;
    let sumWeights = 0;
    let totalFuzzyEntropy = 0;

    for (let i = 0; i < optionsCloud.length; i++) {
      const opt = optionsCloud[i];
      const plaus = opt.plausibility !== undefined ? Math.max(0, Math.min(1, opt.plausibility)) : 0.5;
      const coher = opt.coherence !== undefined ? Math.max(0, Math.min(1, opt.coherence)) : 0.5;
      const ethical = opt.ethicalScore !== undefined ? Math.max(0, Math.min(1, opt.ethicalScore)) : 0.8;

      let compositeTruth;
      if (aggMode === "godel") {
        compositeTruth = Math.min(plaus, coher, ethical);
      } else if (aggMode === "lukasiewicz") {
        compositeTruth = Math.max(0.0, plaus + coher + ethical - 2.0);
      } else if (aggMode === "product") {
        compositeTruth = plaus * coher * ethical;
      } else {
        // Ordered Weighted Averaging (OWA)
        const sortedScores = [plaus, coher, ethical].sort((a, b) => b - a);
        compositeTruth = sortedScores[0] * weights[0] + sortedScores[1] * weights[1] + sortedScores[2] * weights[2];
      }

      // Belnap classification
      const posEv = opt.positiveEvidence !== undefined ? opt.positiveEvidence : compositeTruth;
      const negEv = opt.negativeEvidence !== undefined ? opt.negativeEvidence : (1.0 - compositeTruth);
      const belnap = BitwiseFuzzyLogicGate.classifyBelnapState(posEv, negEv, 0.5);

      // Shannon fuzzy entropy contribution: h(p) = -p log2(p) - (1-p) log2(1-p)
      const p = Math.max(1e-6, Math.min(1.0 - 1e-6, compositeTruth));
      const ent = -(p * Math.log2(p) + (1.0 - p) * Math.log2(1.0 - p));
      totalFuzzyEntropy += ent;

      const passesAlphaCut = compositeTruth >= alphaCut;

      sumDefuzz += compositeTruth * (i + 1);
      sumWeights += compositeTruth;

      evaluated.push({
        id: opt.id || `opt_${i}`,
        label: opt.label || opt.id || `Option ${i + 1}`,
        compositeTruth,
        belnapState: belnap.state,
        plausibility: plaus,
        coherence: coher,
        ethicalScore: ethical,
        passesAlphaCut,
        fuzzyEntropy: ent,
        sdr: opt.sdr || null
      });
    }

    // Rank by composite truth descending
    evaluated.sort((a, b) => b.compositeTruth - a.compositeTruth);
    const optimalOption = evaluated[0] || null;
    const alphaCutPassedOptions = evaluated.filter(o => o.passesAlphaCut);
    const avgFuzzyEntropy = totalFuzzyEntropy / evaluated.length;
    const defuzzifiedScore = sumWeights > 0 ? (sumDefuzz / sumWeights) : 0;

    const fuzzySentence = optimalOption
      ? `Fuzzy Cloud Optimization: Selected "${optimalOption.label}" with composite truth ${(optimalOption.compositeTruth * 100).toFixed(1)}% [Belnap: ${optimalOption.belnapState}, Coherence: ${optimalOption.coherence.toFixed(2)}, Ethics: ${optimalOption.ethicalScore.toFixed(2)}].`
      : "Fuzzy Cloud Optimization: No valid candidate option found.";

    if (criteria.graph && optimalOption) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        fuzzySentence,
        criteria.graph,
        { blf: optimalOption.compositeTruth, fuzzyLogic: true }
      );
    }

    return {
      optimalOption,
      rankedOptions: evaluated,
      alphaCutPassedOptions,
      alphaCutThreshold: alphaCut,
      fuzzyEntropy: avgFuzzyEntropy,
      defuzzifiedScore,
      fuzzySentence,
      summary: optimalOption
        ? `Cloud of Options: Optimal option '${optimalOption.id}' selected with Fuzzy Truth = ${(optimalOption.compositeTruth * 100).toFixed(1)}% [Belnap: ${optimalOption.belnapState}]. ${alphaCutPassedOptions.length}/${evaluated.length} candidates pass alpha-cut (>= ${alphaCut}).`
        : "No valid option found."
    };
  }

  /**
   * Generalized Modus Ponens (GMP) Fuzzy Inference:
   * Rule: IF A THEN B
   * Premise: A' (approximate match to A)
   * Conclusion: B' where membership degree is scaled by firing strength.
   * 
   * @param {SDR} ruleAntecedent A
   * @param {SDR} ruleConsequent B
   * @param {SDR} observedPremise A'
   * @param {"mamdani"|"godel"|"lukasiewicz"} [implicationType="mamdani"]
   * @returns {{ conclusionSDR: SDR, firingStrength: number, conclusionTruth: number }}
   */
  static generalizedModusPonens(ruleAntecedent, ruleConsequent, observedPremise, implicationType = "mamdani") {
    // 1. Compute firing strength alpha = Sim(A', A)
    const firingStrength = observedPremise.hybridSimilarity(ruleAntecedent);

    // 2. Modulate consequent SDR B by firing strength
    const conclusionSDR = SDR.acquire();
    const maskSDR = BitwiseFuzzyLogicGate.truthToSDR(firingStrength, "thermometer");

    if (implicationType === "godel" || implicationType === "mamdani") {
      BitwiseFuzzyLogicGate.bitwiseFuzzyAND(ruleConsequent, maskSDR, conclusionSDR);
    } else {
      // Lukasiewicz: min(1, 1 - alpha + B)
      const notAlpha = BitwiseFuzzyLogicGate.truthToSDR(1.0 - firingStrength, "thermometer");
      BitwiseFuzzyLogicGate.bitwiseFuzzyOR(ruleConsequent, notAlpha, conclusionSDR);
      SDR.release(notAlpha);
    }

    SDR.release(maskSDR);

    return {
      conclusionSDR,
      firingStrength,
      conclusionTruth: BitwiseFuzzyLogicGate.sdrToTruth(conclusionSDR)
    };
  }

  /**
   * Verifies fuzzy truth consistency for a concept or state.
   * If the concept is determined to be both 'highly likely' (positive evidence >= 0.65) AND 'logically impossible / refuted' (negative evidence >= 0.65) - i.e., Belnap state BOTH (contradiction) -
   * triggers an automatic re-computation and recalibration of the bitwise mask for that concept.
   * 
   * @param {string|number} concept Concept name or ID
   * @param {Object} graphManager Knowledge graph manager or memory orchestrator
   * @param {Object} [options] Options (posOverride, negOverride)
   * @returns {Object} Verification and recalibration report
   */
  static verifyFuzzyConsistencyAndRecalibrate(concept, graphManager, options = {}) {
    const conceptStr = typeof concept === "string" ? concept.toLowerCase().trim() : String(concept);
    const conceptHash = typeof concept === "string" ? Sys.hash(conceptStr) : concept;

    let node = (graphManager && graphManager.nodes) ? graphManager.nodes.get(conceptHash) : null;

    let posEv = options.posOverride !== undefined ? options.posOverride : (node ? (node.blf ?? 0.5) : 0.5);
    let negEv = options.negOverride !== undefined ? options.negOverride : (node ? (node.refutationScore ?? 0.0) : 0.0);

    const initialBelnap = BitwiseFuzzyLogicGate.classifyBelnapState(posEv, negEv, 0.5);

    if (initialBelnap.state !== BelnapState.BOTH) {
      return {
        concept: conceptStr,
        isContradictory: false,
        initialBelnapState: initialBelnap.state,
        posEv,
        negEv,
        recalibratedBelief: posEv,
        newBelnapState: initialBelnap.state,
        summary: `Fuzzy Logic Verifier: Concept '${conceptStr}' is consistent [Belnap: ${initialBelnap.state}]. No mask re-computation required.`
      };
    }

    // --- CONTRADICTION DETECTED (State is BOTH highly likely AND logically impossible) ---
    // Perform bitwise mask re-computation & belief recalibration
    const recalibratedBelief = (posEv + negEv > 0) ? (posEv / (posEv + negEv)) : 0.5;
    const newNegEv = Math.max(0.0, negEv * 0.25); // Suppress resolved refutation shadow

    const newBelnap = BitwiseFuzzyLogicGate.classifyBelnapState(recalibratedBelief, newNegEv, 0.5);

    // Re-compute and update bitwise mask in node if available
    if (node) {
      node.blf = recalibratedBelief;
      node.refutationScore = newNegEv;

      // Re-synthesize 256-bit SDR using recalibrated thermometric truth mask
      const newTruthSDR = BitwiseFuzzyLogicGate.truthToSDR(recalibratedBelief, "thermometer");
      if (node.sdr) {
        for (let w = 0; w < 8; w++) {
          node.sdr.b[w] = newTruthSDR.b[w];
        }
      } else {
        node.sdr = newTruthSDR.clone();
      }
      if (typeof graphManager?.refreshNodeECC === "function") {
        graphManager.refreshNodeECC(node);
      } else if (node.sdr?.getECCParity) {
        node.ecc = node.sdr.getECCParity();
        node.eccVersion = 2;
      }
      SDR.release(newTruthSDR);
    }

    return {
      concept: conceptStr,
      isContradictory: true,
      initialBelnapState: initialBelnap.state,
      posEv,
      negEv,
      recalibratedBelief,
      newNegEv,
      newBelnapState: newBelnap.state,
      summary: `Fuzzy Logic Verifier: CONTRADICTION RESOLVED for '${conceptStr}'. Detected state [BOTH] (Pos=${(posEv*100).toFixed(0)}%, Neg=${(negEv*100).toFixed(0)}%). Re-computed bitwise mask and recalibrated belief from ${(posEv*100).toFixed(0)}% -> ${(recalibratedBelief*100).toFixed(1)}% [New Belnap: ${newBelnap.state}].`
    };
  }

  /**
   * Evaluates a Triangular Fuzzy Membership Function.
   * @param {number} x Value in R
   * @param {number} a Left feet (lower bound where mu = 0)
   * @param {number} b Peak (center where mu = 1)
   * @param {number} c Right feet (upper bound where mu = 0)
   * @returns {number} Fuzzy membership degree in [0.0, 1.0]
   */
  static evalTriangularMembership(x, a, b, c) {
    if (x <= a || x >= c) return 0.0;
    if (x === b) return 1.0;
    if (x < b) return (x - a) / (b - a);
    return (c - x) / (c - b);
  }

  /**
   * Evaluates a Trapezoidal Fuzzy Membership Function.
   * @param {number} x Value in R
   * @param {number} a Lower bound where mu starts rising from 0
   * @param {number} b Lower flat plateau start where mu = 1
   * @param {number} c Upper flat plateau end where mu = 1
   * @param {number} d Upper bound where mu falls back to 0
   * @returns {number} Fuzzy membership degree in [0.0, 1.0]
   */
  static evalTrapezoidalMembership(x, a, b, c, d) {
    if (x <= a || x >= d) return 0.0;
    if (x >= b && x <= c) return 1.0;
    if (x < b) return (x - a) / (b - a);
    return (d - x) / (d - c);
  }

  /**
   * Evaluates continuous fuzzy membership scores for cognitive state decisions,
   * replacing hard step-function threshold checks in decision making.
   * 
   * @param {Object} metrics System cognitive metrics
   * @param {number} metrics.stress Stress degree in [0, 1]
   * @param {number} metrics.curiosity Curiosity degree in [0, 1]
   * @param {number} metrics.entropy Entropy degree in [0, 1]
   * @param {number} metrics.coherence Coherence degree in [0, 1]
   * @returns {Object} Continuous fuzzy membership scores for [EXPLORE, EXPLOIT, REFLECT, SLEEP, STABILIZE]
   */
  static evalFuzzyDecision(metrics = {}) {
    const stress = Math.max(0, Math.min(1, metrics.stress ?? 0.2));
    const curiosity = Math.max(0, Math.min(1, metrics.curiosity ?? 0.5));
    const entropy = Math.max(0, Math.min(1, metrics.entropy ?? 0.3));
    const coherence = Math.max(0, Math.min(1, metrics.coherence ?? 0.7));

    // Membership functions
    const highStress = BitwiseFuzzyLogicGate.evalTrapezoidalMembership(stress, 0.6, 0.75, 1.0, 1.0);
    const highCuriosity = BitwiseFuzzyLogicGate.evalTrapezoidalMembership(curiosity, 0.5, 0.7, 1.0, 1.0);
    const highEntropy = BitwiseFuzzyLogicGate.evalTrapezoidalMembership(entropy, 0.6, 0.8, 1.0, 1.0);
    const lowCoherence = BitwiseFuzzyLogicGate.evalTrapezoidalMembership(coherence, 0.0, 0.0, 0.3, 0.5);

    // Fuzzy rule evaluations (Mamdani T-Norm)
    const muStabilize = highStress;
    const muSleep = BitwiseFuzzyLogicGate.tNorm(highEntropy, lowCoherence, "godel");
    const muExplore = BitwiseFuzzyLogicGate.tNorm(highCuriosity, 1.0 - highStress, "godel");
    const muReflect = BitwiseFuzzyLogicGate.tNorm(lowCoherence, 1.0 - highStress, "godel");
    const muExploit = BitwiseFuzzyLogicGate.tNorm(coherence, 1.0 - highCuriosity, "godel");

    const scores = {
      STABILIZE: Number(muStabilize.toFixed(3)),
      SLEEP: Number(muSleep.toFixed(3)),
      EXPLORE: Number(muExplore.toFixed(3)),
      REFLECT: Number(muReflect.toFixed(3)),
      EXPLOIT: Number(muExploit.toFixed(3)),
    };

    let bestState = "EXPLOIT";
    let maxScore = -1;
    for (const [state, val] of Object.entries(scores)) {
      if (val > maxScore) {
        maxScore = val;
        bestState = state;
      }
    }

    return {
      bestState,
      maxScore,
      scores
    };
  }
}

