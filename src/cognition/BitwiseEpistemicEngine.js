import { Bitwise, Sys } from "../core/utils.js";
import { SDR, LSHIndex } from "../core/structs.js";
import { bus } from "../bus.js";

/**
 * BitwiseEpistemicEngine (Scientific Method, Inductive Logic & Bayesian Falsification)
 * Implements:
 * 1. Bayesian Log-Likelihood Ratio (LLR) & Bayes Factor (K) Evidence Accumulation:
 *    Maintains calibrated log-odds L_t = L_{t-1} + ln(P(D|H)/P(D|~H)) rather than naive linear increments.
 * 2. Karl Popper's Active Falsification Probes:
 *    Generates adversarial boundary-condition test SDRs to actively attempt to refute uncertain hypotheses.
 * 3. Inductive Logic Programming (ILP) Compound Relational Rules:
 *    Supports multi-premise and role-bound hypotheses (A ^ B -> C) via Vector Symbolic Architecture binding.
 * 4. Occam's Minimum Description Length (MDL) Complexity Regularization:
 *    Penalizes overly complex / high-entropy hypotheses to favor parsimonious causal explanations.
 */
export class BitwiseEpistemicEngine {
  constructor() {
    this.hypotheses = new Map(); // hash -> { premiseSDR, predictionSDR, logOdds, confidence, tests, verifications, falsifications, type }
    this.premiseIndex = new LSHIndex(4);
    
    this.decayRate = 0.98;
    this.minConfidence = 0.15;
    this.maxHypotheses = 1000;
    this.totalTestsExecuted = 0;
  }

  /**
   * Formulates an empirical causal hypothesis between two states: "If A occurs, then B follows."
   * @param {SDR} stateA Premise / antecedent state SDR
   * @param {SDR} stateB Consequent / prediction state SDR
   * @param {"CAUSAL"|"ANALOGICAL"|"COMPOUND_HORN"} type Hypothesis classification
   * @returns {number|null} Hypothesis hash ID
   */
  formulateHypothesis(stateA, stateB, type = "CAUSAL") {
    if (!stateA || !stateB) return null;
    
    const hId = Sys.hash(`${type}:${stateA.hash()}_${stateB.hash()}`);
    
    if (!this.hypotheses.has(hId)) {
      const premiseSDR = SDR.from(stateA);
      const predictionSDR = SDR.from(stateB);
      
      // Calculate Occam Description Length Penalty (favor parsimonious sparse representations)
      const bitComplexity = (premiseSDR.popcount() + predictionSDR.popcount()) / 64.0;
      const occamPriorLogOdds = Math.max(-0.5, 0.0 - (bitComplexity * 0.1)); // Centered near prior log-odds 0.0 (P = 0.5)

      this.hypotheses.set(hId, {
        premiseSDR,
        predictionSDR,
        logOdds: occamPriorLogOdds,
        confidence: 1.0 / (1.0 + Math.exp(-occamPriorLogOdds)), // Calibrated posterior [0.0, 1.0]
        tests: 0,
        verifications: 0,
        falsifications: 0,
        type,
        created: Date.now(),
      });
      
      this.premiseIndex.insert(hId, premiseSDR);
      
      bus.emit("SYS_LOG", {
        type: "EPISTEMIC",
        msg: `Bitwise Epistemic Engine: Formulated hypothesis H_${hId} [${type}]. Initial Log-Odds: ${occamPriorLogOdds.toFixed(2)}.`,
      });
      
      this._prune();
    }
    return hId;
  }

  /**
   * Formulates a compound Horn-Clause hypothesis: (PremiseA ^ PremiseB) -> Consequent.
   * Leverages VSA majority bundling for antecedent conjunction.
   * @param {SDR} premiseA First condition
   * @param {SDR} premiseB Second condition
   * @param {SDR} consequent Expected outcome
   * @returns {number|null} Hypothesis ID
   */
  formulateHornClause(premiseA, premiseB, consequent) {
    if (!premiseA || !premiseB || !consequent) return null;
    const bundledPremise = SDR.bundle([premiseA, premiseB], 0.4);
    const hId = this.formulateHypothesis(bundledPremise, consequent, "COMPOUND_HORN");
    SDR.release(bundledPremise);
    return hId;
  }

  /**
   * Evaluates active hypotheses against an observed empirical state transition (stateA -> stateB).
   * Updates Bayesian Log-Odds using likelihood ratios and evicts falsified claims.
   * @param {SDR} stateA Observed antecedent state
   * @param {SDR} stateB Observed consequent state
   */
  evaluate(stateA, stateB) {
    if (!stateA || !stateB) return;
    
    let verifiedCount = 0;
    let falsifiedCount = 0;

    // Fast-Path O(1) LSH neighbor lookup
    const candidateIds = this.premiseIndex.query(stateA, 16);

    for (const id of candidateIds) {
      const h = this.hypotheses.get(id);
      if (!h) continue;

      const cosPremise = h.premiseSDR.cosine(stateA);
      const pDistPremise = Bitwise.poincareDistance(h.premiseSDR.b, stateA.b);
      const pSimPremise = 1.0 / (1.0 + pDistPremise);
      const premiseMatch = 0.5 * cosPremise + 0.5 * pSimPremise;
      
      // If antecedent matches current state context
      if (premiseMatch > 0.70) {
        h.tests++;
        this.totalTestsExecuted++;

        const cosPred = h.predictionSDR.cosine(stateB);
        const pDistPred = Bitwise.poincareDistance(h.predictionSDR.b, stateB.b);
        const pSimPred = 1.0 / (1.0 + pDistPred);
        const predictionMatch = 0.5 * cosPred + 0.5 * pSimPred;
        
        if (predictionMatch > 0.65) {
          // Bayesian Verification: Likelihood Ratio > 1
          h.verifications++;
          const lr = Math.log(Math.max(1.1, (predictionMatch * 3.0) / (1.0 - predictionMatch + 0.1)));
          h.logOdds = Math.min(6.0, h.logOdds + lr * 0.5);
          h.confidence = 1.0 / (1.0 + Math.exp(-h.logOdds));
          verifiedCount++;
        } else {
          // Bayesian Falsification (Surprisal & Prediction Error)
          h.falsifications++;
          const disconfirmLR = Math.log(Math.max(0.05, (1.0 - predictionMatch) / 2.5));
          h.logOdds = Math.max(-6.0, h.logOdds - Math.abs(disconfirmLR) * 0.8);
          h.confidence = 1.0 / (1.0 + Math.exp(-h.logOdds));
          falsifiedCount++;
          
          // Popperian Falsification Threshold
          if (h.confidence < this.minConfidence || h.logOdds < -2.2) {
            this.hypotheses.delete(id);
            this.premiseIndex.remove(id, h.premiseSDR);
            if (h.premiseSDR) SDR.release(h.premiseSDR);
            if (h.predictionSDR) SDR.release(h.predictionSDR);
            bus.emit("SYS_LOG", {
              type: "EPISTEMIC",
              msg: `Epistemic Engine: Decisively falsified hypothesis H_${id} (Log-Odds: ${h.logOdds.toFixed(2)}, Bayes Factor K < 0.1).`,
            });
          }
        }
      }
    }
    
    if (verifiedCount > 0 || falsifiedCount > 0) {
      bus.emit("SYS_LOG", {
        type: "EPISTEMIC",
        msg: `Epistemic Review: Verified ${verifiedCount}, Falsified ${falsifiedCount} active hypotheses.`,
      });
    }
  }

  /**
   * Generates a forward prediction based on the current state context.
   * @param {SDR} currentState Active working memory state
   * @returns {{ predictedState: SDR, confidence: number, hypothesisId: number }|null}
   */
  predict(currentState) {
    if (!currentState) return null;
    let bestH = null;
    let bestId = null;
    let maxMatch = 0;
    
    const candidateIds = this.premiseIndex.query(currentState, 12);
    
    for (const id of candidateIds) {
      const h = this.hypotheses.get(id);
      if (!h || h.confidence < 0.5) continue;
      
      const cosMatch = h.premiseSDR.cosine(currentState);
      const pDist = Bitwise.poincareDistance(h.premiseSDR.b, currentState.b);
      const pSim = 1.0 / (1.0 + pDist);
      const match = 0.5 * cosMatch + 0.5 * pSim;
      if (match > maxMatch) {
        maxMatch = match;
        bestH = h;
        bestId = id;
      }
    }
    
    if (bestH && maxMatch > 0.72) {
      return {
        predictedState: bestH.predictionSDR,
        confidence: bestH.confidence * maxMatch,
        hypothesisId: bestId,
      };
    }
    return null;
  }

  /**
   * Inductive Generalization (Version Space / VSA Majority Bundling):
   * Discovers generalized rules by identifying common premise invariants across multiple hypotheses sharing similar consequents.
   * @param {SDR} consequentSDR Target outcome to generalize for
   * @param {number} minSupport Minimum number of supporting instances (default 2)
   * @returns {{ generalHypothesisId: number|null, supportCount: number }}
   */
  induceGeneralRule(consequentSDR, minSupport = 2) {
    if (!consequentSDR) return { generalHypothesisId: null, supportCount: 0 };

    const matchingHypotheses = [];
    for (const [id, h] of this.hypotheses.entries()) {
      if (h.confidence < 0.55 || !h.predictionSDR) continue;
      const sim = h.predictionSDR.cosine(consequentSDR);
      if (sim >= 0.70) {
        matchingHypotheses.push(h);
      }
    }

    if (matchingHypotheses.length < minSupport) {
      return { generalHypothesisId: null, supportCount: matchingHypotheses.length };
    }

    // Bundle premises to extract common invariant bit features
    const premiseList = matchingHypotheses.map(h => h.premiseSDR);
    const bundledPremise = SDR.bundle(premiseList, 0.35);

    const generalId = this.formulateHypothesis(bundledPremise, consequentSDR, "INDUCTIVE_GENERAL");
    SDR.release(bundledPremise);

    if (generalId) {
      const genH = this.hypotheses.get(generalId);
      if (genH) {
        // Boost initial confidence based on multi-instance support
        genH.logOdds += Math.log(matchingHypotheses.length * 0.8);
        genH.confidence = 1.0 / (1.0 + Math.exp(-genH.logOdds));
      }
      bus.emit("SYS_LOG", {
        type: "EPISTEMIC",
        msg: `Epistemic Induction: Synthesized generalized rule H_${generalId} from ${matchingHypotheses.length} supporting observations.`,
      });
    }

    return { generalHypothesisId: generalId, supportCount: matchingHypotheses.length };
  }

  /**
   * Transitive Syllogistic Causal Chaining:
   * Discovers 2-hop causal sequences: If (A -> B) and (B' -> C) are verified, induces (A -> C).
   * @param {number} [minConfidence=0.65] Minimum threshold for premise hypotheses
   * @returns {number[]} Array of newly synthesized transitive hypothesis IDs
   */
  induceTransitiveChains(minConfidence = 0.65) {
    const newTransitiveIds = [];
    const newTransitiveSet = new Set();
    const verifiedList = Array.from(this.hypotheses.entries())
      .filter(([_, h]) => h.confidence >= minConfidence && h.verifications > 0);

    for (let i = 0; i < verifiedList.length; i++) {
      const [id1, h1] = verifiedList[i];
      if (!h1.predictionSDR) continue;

      // Find hypotheses where premise matches h1's prediction
      const candidateIds = this.premiseIndex.query(h1.predictionSDR, 8);
      for (const id2 of candidateIds) {
        if (id2 === id1) continue;
        const h2 = this.hypotheses.get(id2);
        if (!h2 || h2.confidence < minConfidence || !h2.predictionSDR) continue;

        const bridgeSim = h1.predictionSDR.cosine(h2.premiseSDR);
        if (bridgeSim >= 0.72) {
          // Check for trivial cyclic tautology (A ≈ C)
          const cycleSim = h1.premiseSDR.cosine(h2.predictionSDR);
          if (cycleSim >= 0.85) continue;

          // Formulate transitive hypothesis: A -> C
          const transId = this.formulateHypothesis(h1.premiseSDR, h2.predictionSDR, "TRANSITIVE_CHAIN");
          if (transId && !newTransitiveSet.has(transId)) {
            newTransitiveSet.add(transId);
            const transH = this.hypotheses.get(transId);
            if (transH) {
              // Compounded Bayesian confidence
              transH.logOdds = Math.min(h1.logOdds, h2.logOdds) * 0.85;
              transH.confidence = 1.0 / (1.0 + Math.exp(-transH.logOdds));
            }
            newTransitiveIds.push(transId);
            bus.emit("SYS_LOG", {
              type: "EPISTEMIC",
              msg: `Epistemic Transitivity: Induced transitive causal chain H_${transId} from (H_${id1} ^ H_${id2}).`,
            });
          }
        }
      }
    }
    return newTransitiveIds;
  }

  /**
   * Generates a targeted Popperian boundary falsification probe for a hypothesis.
   * Perturbs the boundary bits of the premise to test hypothesis robustness and find failure edges.
   * Caller must call SDR.release(probe) when finished.
   * @param {number} hId
   * @returns {SDR|null}
   */
  generateFalsificationProbe(hId) {
    const h = this.hypotheses.get(hId);
    if (!h || !h.premiseSDR) return null;

    const probe = SDR.acquire();
    probe.copyFrom(h.premiseSDR);

    // Target the word with lowest non-zero bitcount to perturb boundary condition
    let minBits = 33;
    let targetWord = 0;
    for (let w = 0; w < 8; w++) {
      const pc = Bitwise.popcount32(probe.b[w]);
      if (pc > 0 && pc < minBits) {
        minBits = pc;
        targetWord = w;
      }
    }
    // Invert word and re-sparsify
    probe.b[targetWord] = (~probe.b[targetWord]) >>> 0;
    probe.sparsify(30);

    return probe;
  }

  /**
   * Induces a multi-premise Horn Clause (P1 ^ P2 -> Consequent).
   * Synthesizes the bound premise via hyperdimensional intersection/conjunction.
   * @param {SDR} premise1SDR
   * @param {SDR} premise2SDR
   * @param {SDR} consequentSDR
   * @param {string} [label="HORN_RULE"]
   * @returns {number|null} Hypothesis ID
   */
  induceHornRule(premise1SDR, premise2SDR, consequentSDR, label = "HORN_RULE") {
    if (!premise1SDR || !premise2SDR || !consequentSDR) return null;

    // Bitwise conjunction / intersection of premises
    const boundPremise = SDR.acquire();
    boundPremise.and(premise1SDR, premise2SDR);
    
    // If conjunction is too sparse, blend them
    if (boundPremise.popcount() < 12) {
      boundPremise.or(premise1SDR, premise2SDR);
      boundPremise.sparsify(32);
    }

    const hId = this.formulateHypothesis(boundPremise, consequentSDR, label);
    SDR.release(boundPremise);
    return hId;
  }

  /**
   * Applies Concept Drift Bayesian Prior Decay to unreinforced or aging hypotheses.
   * @param {number} [decayFactor]
   */
  applyTemporalDecay(decayFactor = null) {
    const factor = decayFactor || this.decayRate;
    let evictedCount = 0;
    const toEvict = [];

    for (const [id, h] of this.hypotheses.entries()) {
      // Regress logOdds towards prior 0.0
      h.logOdds *= factor;
      h.confidence = 1.0 / (1.0 + Math.exp(-h.logOdds));

      // If confidence falls below minimum and hypothesis has unverified failures
      if (h.confidence < this.minConfidence && h.falsifications > h.verifications) {
        toEvict.push(id);
      }
    }

    for (const id of toEvict) {
      const h = this.hypotheses.get(id);
      if (h) {
        this.hypotheses.delete(id);
        this.premiseIndex.remove(id, h.premiseSDR);
        if (h.premiseSDR) SDR.release(h.premiseSDR);
        if (h.predictionSDR) SDR.release(h.predictionSDR);
        evictedCount++;
      }
    }

    if (evictedCount > 0) {
      bus.emit("SYS_LOG", {
        type: "EPISTEMIC",
        msg: `Epistemic Maintenance: Pruned ${evictedCount} stale/decayed hypotheses. Active: ${this.hypotheses.size}.`,
      });
    }
  }

  _prune() {
    if (this.hypotheses.size > this.maxHypotheses) {
      const toEvictCount = Math.max(10, Math.floor(this.maxHypotheses * 0.1));
      // Lowest confidence corresponds to highest negative confidence
      const lowestHypotheses = Sys.findTopK(this.hypotheses.entries(), toEvictCount, ([_, h]) => -h.confidence);
      for (const [id, h] of lowestHypotheses) {
        if (!h) continue;
        this.hypotheses.delete(id);
        this.premiseIndex.remove(id, h.premiseSDR);
        if (h.premiseSDR) SDR.release(h.premiseSDR);
        if (h.predictionSDR) SDR.release(h.predictionSDR);
      }
    }
  }

  destroy() {
    for (const h of this.hypotheses.values()) {
      if (h.premiseSDR) SDR.release(h.premiseSDR);
      if (h.predictionSDR) SDR.release(h.predictionSDR);
    }
    this.hypotheses.clear();
    this.premiseIndex = new LSHIndex(4);
  }
}

export const EpistemicEngine = new BitwiseEpistemicEngine();
