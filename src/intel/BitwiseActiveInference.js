import { Sys, Bitwise, RNG } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseActiveInference
 * Implements Karl Friston's Active Inference and the Free Energy Principle
 * for hyperdimensional Bitwise logic spaces.
 * 
 * Capabilities:
 * 1. Full Friston Expected Free Energy (EFE) decomposition:
 *    - Pragmatic Risk (Bernoulli KL divergence + Poincaré hyperbolic geodesic to goal attractor)
 *    - State Epistemic Value (Shannon Mutual Information via 4-quadrant joint entropy)
 *    - Parameter Epistemic Value / Novelty (Model transition uncertainty resolution)
 * 2. Deep Active Inference Policy Tree Search:
 *    - Multi-step temporal horizon search (H >= 3) with discounted free energy accumulation
 * 3. Sophisticated Active Inference:
 *    - Counterfactual belief propagation and beliefs over future beliefs Q(s_tau | pi)
 * 4. Dynamic Variational Precision Optimization (gamma):
 *    - Action conviction sharpening and exploratory relaxation based on Free Energy curvature
 */
export class BitwiseActiveInference {
  // Discursive prefix and rhetorical phrase regular expressions for MDL sentence compaction
  static RE_PREFIX = /^(?:Cycle\s+\d+:\s*|Phase\s+\d+:\s*)/i;

  static RE_DISCURSIVE_PHRASES = new RegExp(
    [
      "\\b(?:empirical observation demonstrates that|it is systematically observed that|axiomatic deduction proves that|information theory establishes that|it has been formally established that|furthermore it should be noted that|given that|whenever|when|although external|because)\\s*",
      "|\\b(?:in accordance with formal principles,?|under standard conditions,?|in relation to the broader systemic context,?|along with all associated structural characteristics,?|along with all associated characteristics,?|as a direct physical consequence of this,?|hard-coded at the foundational layer,?)\\s*",
      "|\\b(?:which consequently leads to the subsequent emergence of|which consequently results in observable|which consequently results in|which consequently leads to|which consequently facilitates accurate|which consequently facilitates|which serves to actively facilitate|which serves to optimize|thereby inducing the state of|participates in the ongoing dynamics of|inevitably and irreversibly|inevitably drives|in order to restore|following high-frequency axonal stimulation|in peripheral sensory channels|hidden within high-dimensional vector spaces|across hyperdimensional semantic space|across high-dimensional vector spaces|deep hierarchical)\\s*",
      "|\\b(?:local|propagating|celestial|spontaneous)\\s+"
    ].join(""),
    "gi"
  );

  static PADDING_SET = new Set([
    "empirical", "observation", "demonstrates", "that", "whenever", "inevitably", "drives",
    "accordance", "formal", "principles", "systematically", "observed", "direct", "physical",
    "consequence", "serves", "actively", "facilitate", "relation", "broader", "context",
    "systemic", "associated", "structural", "characteristics", "characteristic", "participates",
    "ongoing", "dynamics", "along", "established", "subsequent", "emergence", "thereby",
    "inducing", "state", "under", "standard", "conditions", "furthermore", "should", "noted",
    "consequently", "results", "irreversibly", "axiomatic", "deduction", "proves", "order",
    "restore", "hidden", "spaces", "hard", "coded", "given", "although", "external",
    "within", "high", "dimensional", "across", "information", "theory", "establishes",
    "leads", "formally", "hyperdimensional", "semantic", "space", "optimize", "vector",
    "foundational", "layer", "frequency", "axonal", "stimulation", "deep", "hierarchical",
    "peripheral", "channels", "noise", "cycle", "phase", "local", "propagating", "celestial",
    "spontaneous", "when", "while", "sensory", "accurate", "observable", "following", "facilitates"
  ]);

  static STOP_WORDS = new Set([
    "a", "an", "the", "and", "or", "in", "on", "at", "to", "for", "with", "by", "of",
    "this", "is", "was", "are", "were", "be", "been", "being", "have", "has", "had", "as",
    "from", "into", "through", "during", "before", "after", "which", "it", "all", "toward",
    "while", "because"
  ]);

  /**
   * Fast zero-allocation tokenization
   * @param {string} text 
   * @param {string[]} [out] 
   * @returns {string[]}
   */
  static fastTokenize(text, out = []) {
    out.length = 0;
    let start = -1;
    const len = text.length;
    for (let i = 0; i < len; i++) {
      const code = text.charCodeAt(i);
      const isAlnum = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
      if (isAlnum) {
        if (start === -1) start = i;
      } else {
        if (start !== -1) {
          out.push(text.slice(start, i).toLowerCase());
          start = -1;
        }
      }
    }
    if (start !== -1) out.push(text.slice(start, len).toLowerCase());
    return out;
  }

  /**
   * Fast 5-character root prefix matching
   */
  static matchStem(tokA, tokB) {
    if (tokA === tokB) return true;
    const lenA = tokA.length;
    const lenB = tokB.length;
    if (lenA >= 4 && lenB >= 4) {
      const minLen = Math.min(5, Math.min(lenA, lenB));
      for (let k = 0; k < minLen; k++) {
        if (tokA.charCodeAt(k) !== tokB.charCodeAt(k)) return false;
      }
      return true;
    }
    return false;
  }

  /**
   * Extracts essential semantic domain concept tokens, filtering stop words and discursive filler.
   * @param {string|string[]} input 
   * @param {string[]} [out]
   * @returns {string[]}
   */
  static extractCoreConcepts(input, out = []) {
    const tokens = Array.isArray(input) ? input : BitwiseActiveInference.fastTokenize(input);
    out.length = 0;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const firstChar = tok.charCodeAt(0);
      if (firstChar >= 48 && firstChar <= 57) continue; // Skip numeric counts and cycle IDs
      if (
        tok.length > 2 &&
        !BitwiseActiveInference.STOP_WORDS.has(tok) &&
        !BitwiseActiveInference.PADDING_SET.has(tok)
      ) {
        let isNew = true;
        for (let j = 0; j < out.length; j++) {
          if (out[j] === tok) { isNew = false; break; }
        }
        if (isNew) out.push(tok);
      }
    }
    return out;
  }

  /**
   * High-efficiency linguistic parataxis compaction routine
   * Removes verbose preamble, boilerplate connectors, and rhetorical padding.
   * @param {string} text 
   * @returns {string}
   */
  static compactLinguisticExpression(text) {
    if (!text || typeof text !== "string") return text || "";
    let res = text.replace(BitwiseActiveInference.RE_PREFIX, "");
    res = res.replace(BitwiseActiveInference.RE_DISCURSIVE_PHRASES, " ");
    res = res.replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
    if (res.length === 0) return text.trim();
    return res.charAt(0).toUpperCase() + res.slice(1);
  }

  /**
   * Evaluates candidate linguistic sentence policies using Active Inference Expected Free Energy (EFE)
   * unified with Minimum Description Length (MDL).
   * G(pi) = PragmaticRisk(pi) - EpistemicValue(pi) + lambda * (MDL(pi) / 500.0)
   * 
   * @param {string} rawSentence 
   * @param {object} [options]
   * @returns {{ selectedText: string, policyId: string, efe: number, compressionRatioPct: number, semanticFidelityPct: number }}
   */
  static evaluateMDLExpression(rawSentence, options = {}) {
    if (!rawSentence || typeof rawSentence !== "string") {
      return { selectedText: "", policyId: "EMPTY", efe: 0, compressionRatioPct: 0, semanticFidelityPct: 100 };
    }

    const lambdaMDL = options.lambdaMDL !== undefined ? options.lambdaMDL : 0.85;
    const precision = options.precision !== undefined ? options.precision : 1.0;
    const rawLen = rawSentence.length;

    const rawTokens = BitwiseActiveInference.fastTokenize(rawSentence);
    const core = BitwiseActiveInference.extractCoreConcepts(rawTokens);
    const coreCount = core.length;

    // Policy 1: Verbatim
    const modelBitsVerbatim = 128 + rawTokens.length * 8;
    const efeVerbatim = -1.5 + lambdaMDL * (modelBitsVerbatim / 500.0);

    // Policy 2: MDL Parataxis Compaction
    const compText = BitwiseActiveInference.compactLinguisticExpression(rawSentence);
    const compTokens = BitwiseActiveInference.fastTokenize(compText);
    const compCount = compTokens.length;

    let compMissing = 0;
    for (let i = 0; i < coreCount; i++) {
      const c = core[i];
      let found = false;
      for (let j = 0; j < compCount; j++) {
        if (BitwiseActiveInference.matchStem(c, compTokens[j])) {
          found = true;
          break;
        }
      }
      if (!found) compMissing++;
    }

    const modelBitsComp = 128 + compCount * 8;
    const residualBitsComp = compMissing * 150;
    const totalMDLComp = modelBitsComp + residualBitsComp;

    const riskComp = coreCount > 0 ? (compMissing / coreCount) : 0.0;
    const covComp = coreCount > 0 ? (coreCount - compMissing) / coreCount : 1.0;
    const epistemicComp = covComp * 1.5;
    const efeComp = (precision * riskComp) - epistemicComp + lambdaMDL * (totalMDLComp / 500.0);

    // Policy 3: Greedy Lexical Truncation
    const cutCount = Math.max(4, Math.floor(rawTokens.length * 0.4));
    let truncMissing = 0;
    for (let i = 0; i < coreCount; i++) {
      const c = core[i];
      let found = false;
      for (let j = 0; j < cutCount; j++) {
        if (BitwiseActiveInference.matchStem(c, rawTokens[j])) {
          found = true;
          break;
        }
      }
      if (!found) truncMissing++;
    }
    const riskTrunc = coreCount > 0 ? (truncMissing / coreCount) : 1.0;
    const covTrunc = coreCount > 0 ? (coreCount - truncMissing) / coreCount : 0.0;
    const truncMDL = 120 + cutCount * 4 + truncMissing * 150;
    const efeTrunc = (precision * riskTrunc) - (covTrunc * 1.5) + lambdaMDL * (truncMDL / 500.0);

    // Minimize EFE with Occam tie-break
    let selectedText = compText;
    let selectedPolicy = "MDL_PARATAXIS";
    let selectedEFE = efeComp;
    let selectedCov = covComp;

    if (efeVerbatim < efeComp && efeVerbatim < efeTrunc) {
      selectedText = rawSentence;
      selectedPolicy = "VERBATIM";
      selectedEFE = efeVerbatim;
      selectedCov = 1.0;
    } else if (efeTrunc < efeComp) {
      selectedText = rawTokens.slice(0, cutCount).join(" ") + "...";
      selectedPolicy = "GREEDY_TRUNCATE";
      selectedEFE = efeTrunc;
      selectedCov = covTrunc;
    }

    const compRatioPct = Math.max(0, ((rawLen - selectedText.length) / rawLen) * 100);
    const fidelityPct = selectedCov * 100;

    return {
      selectedText,
      policyId: selectedPolicy,
      efe: selectedEFE,
      compressionRatioPct: compRatioPct,
      semanticFidelityPct: fidelityPct
    };
  }

  constructor(agent) {
    this.agent = agent;
    this.statePriors = new Map(); // State Hash -> SDR
    this.preferences = null; // Target state SDR (Goal)
    this.precision = 1.0; // Dynamic sensory/action precision (gamma)
    this.minPrecision = 0.1;
    this.maxPrecision = 10.0;
    this.precisionLearningRate = 0.15;
    this.transitionHistory = new Map(); // hash(state^action) -> count
  }

  /**
   * Sets the preferred target state (Goal attractor).
   * @param {SDR} sdr
   */
  setGoalPreference(sdr) {
    this.preferences = sdr;
  }

  /**
   * Updates variational policy precision (gamma) based on the curvature / variance of Expected Free Energy.
   * Higher certainty between policies sharpens precision (higher conviction);
   * high ambiguity softens precision (encouraging exploration).
   * @param {number[]} efeValues Array of EFE values for candidate policies
   */
  updatePrecision(efeValues) {
    if (!efeValues || efeValues.length <= 1) return this.precision;

    let mean = 0;
    for (let i = 0; i < efeValues.length; i++) mean += efeValues[i];
    mean /= efeValues.length;

    let variance = 0;
    for (let i = 0; i < efeValues.length; i++) {
      const diff = efeValues[i] - mean;
      variance += diff * diff;
    }
    variance /= efeValues.length;

    // Variational gradient update: dF/dgamma = (1/gamma) - Expected_Variance
    const grad = (1.0 / Math.max(0.01, this.precision)) - Math.min(5.0, variance);
    this.precision = Math.max(
      this.minPrecision,
      Math.min(this.maxPrecision, this.precision - this.precisionLearningRate * grad)
    );

    return this.precision;
  }

  /**
   * Simulates a single-step causal transition: S' = T(S, a)
   * @param {SDR} state Current state SDR
   * @param {Object} policy Action/Policy object
   * @param {SDR} outSdr Output state SDR buffer
   */
  simulateTransition(state, policy, outSdr) {
    const policySdr = policy.sdr || policy.relationSDR || policy.addSDR;
    if (policy.addSDR && policy.delSDR && policy.addSDR.b && policy.delSDR.b) {
      // STRIPS-style bitwise causal transition: (State & ~Del) | Add
      for (let i = 0; i < 8; i++) {
        outSdr.b[i] = ((state.b[i] & ~policy.delSDR.b[i]) | policy.addSDR.b[i]) >>> 0;
      }
    } else if (policySdr && policySdr.b) {
      // Hyperdimensional causal XOR state transition
      for (let i = 0; i < 8; i++) {
        outSdr.b[i] = (state.b[i] ^ policySdr.b[i]) >>> 0;
      }
    } else {
      outSdr.copyFrom(state);
    }
  }

  /**
   * Computes the single-step Expected Free Energy (EFE) decomposition for a predicted state:
   * G(s', a) = (gamma * Pragmatic Risk) - State Epistemic Value - Parameter Novelty
   * @param {SDR} predictedSDR 
   * @param {SDR} policySDR 
   * @param {SDR} goalSDR 
   * @returns {{ efe: number, pragmaticRisk: number, epistemicValue: number, novelty: number }}
   */
  computeStepEFE(predictedSDR, policySDR, goalSDR) {
    // 1. Pragmatic Risk: Information-Theoretic KL Divergence to Goal + Hyperbolic Geodesic Attractor
    const klDivergence = this._computeKLDivergence(predictedSDR, goalSDR);
    const pDist = Bitwise.poincareDistance(predictedSDR.b, goalSDR.b);
    const pragmaticRisk = klDivergence + 0.3 * Math.min(4.0, pDist);

    // 2. State Epistemic Value (Mutual Information / Ambiguity Reduction)
    const epistemicValue = this._approximateMutualInformation(predictedSDR, policySDR);

    // 3. Model Parameter Epistemic Value / Novelty (Curiosity from state transition counts)
    const novelty = this._computeModelNovelty(predictedSDR, policySDR);

    // 4. Expected Free Energy (EFE)
    const efe = (this.precision * pragmaticRisk) - epistemicValue - novelty;

    return { efe, pragmaticRisk, epistemicValue, novelty };
  }

  /**
   * Evaluates single-step policies using Friston's Expected Free Energy (EFE).
   * EFE(pi) = Pragmatic Risk (KL Divergence to goal) - Epistemic Value (Mutual Information) - Novelty
   * We want to MINIMIZE EFE.
   * @param {SDR} currentState 
   * @param {Array<{id: string, sdr?: SDR, addSDR?: SDR, delSDR?: SDR, relationSDR?: SDR, name?: string}>} policies Available actions
   * @returns {Array<{policy: string, name: string, efe: number, pragmaticRisk: number, epistemicValue: number, novelty: number, probability: number}>}
   */
  evaluatePolicies(currentState, policies) {
    const results = [];
    if (!currentState || !currentState.b || !Array.isArray(policies)) return results;
    
    // Fallback goal if none set
    const goalSDR = (this.preferences && this.preferences.b) ? this.preferences : currentState;

    for (const policy of policies) {
      if (!policy) continue;
      const policySdr = policy.sdr || policy.relationSDR || policy.addSDR;
      if (!policySdr || !policySdr.b) continue;

      // 1. Simulate forward state transition
      const predictedSDR = SDR.acquire();
      this.simulateTransition(currentState, policy, predictedSDR);

      // 2. Compute decomposed EFE
      const { efe, pragmaticRisk, epistemicValue, novelty } = this.computeStepEFE(
        predictedSDR,
        policySdr,
        goalSDR
      );

      results.push({
        policy: policy.id,
        name: policy.name || policy.id,
        efe: efe,
        pragmaticRisk: pragmaticRisk,
        epistemicValue: epistemicValue,
        novelty: novelty,
        probability: 0 // Computed post-softmax
      });

      SDR.release(predictedSDR);
    }

    // Sort ascending by EFE (lowest EFE is the optimal policy)
    results.sort((a, b) => a.efe - b.efe);

    // Dynamic Precision Calibration
    if (results.length > 0) {
      this.updatePrecision(results.map(r => r.efe));

      // Compute Softmax probability distribution over policies: P(pi) = exp(-precision * (EFE - minEFE)) / Z
      const minEfe = results[0].efe;
      let expSum = 0;
      const exps = new Float32Array(results.length);
      for (let i = 0; i < results.length; i++) {
        const e = Math.exp(-Math.max(-20, Math.min(20, (results[i].efe - minEfe) * this.precision)));
        exps[i] = e;
        expSum += e;
      }
      for (let i = 0; i < results.length; i++) {
        results[i].probability = expSum > 0 ? exps[i] / expSum : 1.0 / results.length;
      }
    }

    return results;
  }

  /**
   * Deep Active Inference Policy Tree Search
   * Evaluates multi-step policy trajectories pi = (a_1, a_2, ..., a_H) over a temporal horizon H >= 3.
   * Computes discounted cumulative Expected Free Energy:
   * G(pi) = sum_{tau=1}^H beta^(tau-1) * G(s_tau, a_tau)
   * 
   * @param {SDR} currentState Starting belief state
   * @param {Array<Object>} availableActions Set of candidate actions/affordances
   * @param {number} horizon Search depth (default 3)
   * @param {SDR|null} goalPreference Target attractor state (optional)
   * @param {number} discount Temporal discount factor beta (default 0.9)
   * @param {number} beamWidth Maximum policy trajectories to retain per horizon level (default 8)
   * @returns {Array<{ trajectory: Array<string>, trajectoryNames: Array<string>, totalEFE: number, stepEFEs: Array<number>, finalStateSDR: SDR, probability: number }>}
   */
  evaluateDeepPolicies(
    currentState,
    availableActions,
    horizon = 3,
    goalPreference = null,
    discount = 0.9,
    beamWidth = 8
  ) {
    if (!currentState || !currentState.b || !Array.isArray(availableActions) || availableActions.length === 0) {
      return [];
    }

    const goalSDR = (goalPreference && goalPreference.b)
      ? goalPreference
      : ((this.preferences && this.preferences.b) ? this.preferences : currentState);

    // Initial frontier containing the root trajectory (empty action sequence at t=0)
    let frontier = [{
      trajectory: [],
      trajectoryNames: [],
      stateSDR: currentState.clone(),
      totalEFE: 0,
      stepEFEs: [],
      cumulativeDiscount: 1.0
    }];

    for (let depth = 0; depth < horizon; depth++) {
      const nextFrontier = [];

      for (const node of frontier) {
        for (const action of availableActions) {
          if (!action) continue;
          const actionSdr = action.sdr || action.relationSDR || action.addSDR;
          if (!actionSdr || !actionSdr.b) continue;

          // 1. Forward belief propagation: S_{tau} = T(S_{tau-1}, a_tau)
          const nextState = SDR.acquire();
          this.simulateTransition(node.stateSDR, action, nextState);

          // 2. Step EFE calculation
          const { efe } = this.computeStepEFE(nextState, actionSdr, goalSDR);
          const discountedStepEFE = efe * node.cumulativeDiscount;
          const totalEFE = node.totalEFE + discountedStepEFE;

          nextFrontier.push({
            trajectory: [...node.trajectory, action.id],
            trajectoryNames: [...node.trajectoryNames, action.name || action.id],
            stateSDR: nextState,
            totalEFE: totalEFE,
            stepEFEs: [...node.stepEFEs, efe],
            cumulativeDiscount: node.cumulativeDiscount * discount
          });
        }
      }

      // Cleanup previous frontier state SDRs (except for the initial root if needed)
      for (const oldNode of frontier) {
        if (oldNode.stateSDR) SDR.release(oldNode.stateSDR);
      }

      if (nextFrontier.length === 0) break;

      // Sort ascending by totalEFE and prune to beamWidth to avoid combinatorial explosion
      nextFrontier.sort((a, b) => a.totalEFE - b.totalEFE);
      frontier = nextFrontier.slice(0, beamWidth);
      // Release SDRs of pruned nodes
      for (let p = beamWidth; p < nextFrontier.length; p++) {
        if (nextFrontier[p].stateSDR) SDR.release(nextFrontier[p].stateSDR);
      }
    }

    if (frontier.length === 0) return [];

    // Compute softmax probability distribution across policy trajectories
    const minEfe = frontier[0].totalEFE;
    let expSum = 0;
    const exps = new Float32Array(frontier.length);
    for (let i = 0; i < frontier.length; i++) {
      const e = Math.exp(-Math.max(-20, Math.min(20, (frontier[i].totalEFE - minEfe) * this.precision)));
      exps[i] = e;
      expSum += e;
    }

    const results = frontier.map((item, idx) => ({
      trajectory: item.trajectory,
      trajectoryNames: item.trajectoryNames,
      totalEFE: item.totalEFE,
      stepEFEs: item.stepEFEs,
      finalStateSDR: item.stateSDR, // Caller takes ownership of cloned/acquired SDR
      probability: expSum > 0 ? exps[idx] / expSum : 1.0 / frontier.length
    }));

    return results;
  }

  /**
   * Sophisticated Active Inference Lookahead
   * Simulates how prospective actions resolve future epistemic ambiguity,
   * evaluating beliefs over future beliefs Q(s_tau | pi).
   * @param {SDR} currentState Current state SDR
   * @param {Array<Object>} policies Available actions
   * @param {SDR|null} goalPreference Preferred state
   * @returns {{ bestAction: string, expectedInformationGain: number, bestTrajectory: Array<string>, confidence: number }}
   */
  evaluateSophisticatedInference(currentState, policies, goalPreference = null) {
    const deepPlans = this.evaluateDeepPolicies(currentState, policies, 3, goalPreference);
    if (!deepPlans || deepPlans.length === 0) {
      return { bestAction: null, expectedInformationGain: 0, bestTrajectory: [], confidence: 0 };
    }

    const bestPlan = deepPlans[0];
    const bestAction = bestPlan.trajectory[0] || null;

    // Calculate integrated information gain along the optimal trajectory
    let integratedEpistemicGain = 0;
    for (let i = 0; i < bestPlan.stepEFEs.length; i++) {
      // Step EFE is (gamma * Pragmatic) - Epistemic - Novelty
      // Negative contribution reflects epistemic value
      integratedEpistemicGain += Math.max(0, -bestPlan.stepEFEs[i]);
    }

    // Release SDRs from unreturned plans
    for (let i = 1; i < deepPlans.length; i++) {
      if (deepPlans[i].finalStateSDR) SDR.release(deepPlans[i].finalStateSDR);
    }

    const trajStr = (bestPlan.trajectoryNames && bestPlan.trajectoryNames.length > 0)
      ? bestPlan.trajectoryNames.join(" -> ")
      : bestPlan.trajectory.join(" -> ");
    const policySentence = `Active Inference Policy: Selected action "${bestAction}" along trajectory [${trajStr}] minimizing Expected Free Energy (Confidence: ${(bestPlan.probability * 100).toFixed(1)}%, Epistemic Gain: ${integratedEpistemicGain.toFixed(2)}).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        policySentence,
        this.agent.graph,
        { blf: bestPlan.probability, activeInference: true }
      );
    }

    return {
      bestAction,
      expectedInformationGain: integratedEpistemicGain,
      bestTrajectory: bestPlan.trajectory,
      confidence: bestPlan.probability,
      finalStateSDR: bestPlan.finalStateSDR,
      policySentence,
    };
  }

  /**
   * Computes the Bernoulli Kullback-Leibler Divergence D_KL(Q || P) between two hyperdimensional SDRs
   * over 256 bits with Dirichlet-smoothed probabilities.
   */
  _computeKLDivergence(sdrQ, sdrP) {
    let kl = 0;
    const eps = 0.01;
    const q1 = 1.0 - eps, q0 = eps;
    const p1 = 1.0 - eps, p0 = eps;

    // Bitwise mismatch counting: Hamming distance gives number of differing bits
    const hamming = Bitwise.hamming(sdrQ.b, sdrP.b);

    // Matching bits: D_KL(q || q) = 0
    // Differing bits (q=1, p=0 or q=0, p=1):
    const diffKL = (q1 * Math.log(q1 / p0)) + (q0 * Math.log(q0 / p1));
    kl = (hamming * diffKL) / 256.0;

    return Math.max(0, kl);
  }

  /**
   * Computes the Shannon Mutual Information I(A; B) between two SDR bit-vectors
   * using exact 4-quadrant joint entropy decomposition.
   */
  _approximateMutualInformation(sdrA, sdrB) {
    const pA = Bitwise.popcount(sdrA.b) / 256.0;
    const pB = Bitwise.popcount(sdrB.b) / 256.0;
    const pAB = Bitwise.popcountAnd(sdrA.b, sdrB.b) / 256.0;

    const p10 = Math.max(0, pA - pAB);
    const p01 = Math.max(0, pB - pAB);
    const p00 = Math.max(0, 1.0 - (pAB + p10 + p01));
    
    let mi = 0;
    const eps = 1e-9;
    const add = (pxy, px, py) => {
      if (pxy > eps && px > eps && py > eps) {
        mi += pxy * Math.log2(pxy / (px * py));
      }
    };
    add(pAB, pA, pB);
    add(p10, pA, 1.0 - pB);
    add(p01, 1.0 - pA, pB);
    add(p00, 1.0 - pA, 1.0 - pB);
    
    return Math.max(0, mi);
  }

  /**
   * Computes model parameter novelty / epistemic curiosity for a candidate state transition.
   */
  _computeModelNovelty(predictedSDR, policySDR) {
    const hash = (predictedSDR.hash() ^ policySDR.hash()) >>> 0;
    const count = this.transitionHistory.get(hash) || 0;
    this.transitionHistory.set(hash, count + 1);

    // Epistemic novelty decays logarithmically with experience count (Dirichlet info gain)
    return 1.0 / (1.0 + Math.log1p(count));
  }

  /**
   * Evaluates Expected Free Energy (EFE) for discrete action policies or SDR policies.
   * G(a) = - PragmaticValue - EpistemicValue = D_KL(Q(s'|a) || C(s'))
   * @param {Array<{ id: string, prob: number }> | Object} initialStates
   * @param {Array<{ action: string, transitionProbs: Array<{ nextState: string, prob: number }> }>} candidateActions
   * @param {Object | Array<{ state: string, prob: number }>} priorPreferences
   * @param {Object} [options]
   * @returns {{ evaluatedActions: Array<Object>, bestAction: Object, minEFE: number, explanation: string }}
   */
  evaluateExpectedFreeEnergy(initialStates, candidateActions, priorPreferences, options = {}) {
    if (!Array.isArray(candidateActions) || candidateActions.length === 0) {
      return { evaluatedActions: [], bestAction: null, minEFE: 0, explanation: "No actions to evaluate." };
    }

    // Standardize initial states map
    const priorStateMap = new Map();
    if (Array.isArray(initialStates)) {
      for (const s of initialStates) {
        if (s && s.id !== undefined) {
          priorStateMap.set(s.id, s.prob !== undefined ? s.prob : 1.0);
        }
      }
    } else if (initialStates && typeof initialStates === "object") {
      for (const [k, v] of Object.entries(initialStates)) {
        priorStateMap.set(k, Number(v) || 0);
      }
    }

    // Standardize prior preferences C(s)
    const prefMap = new Map();
    if (priorPreferences && typeof priorPreferences === "object" && !Array.isArray(priorPreferences)) {
      for (const [k, v] of Object.entries(priorPreferences)) {
        prefMap.set(k, Math.max(1e-12, Number(v) || 0));
      }
    } else if (Array.isArray(priorPreferences)) {
      for (const p of priorPreferences) {
        if (p && p.state !== undefined) {
          prefMap.set(p.state, Math.max(1e-12, Number(p.prob) || 0));
        }
      }
    }

    // Normalize preferences
    let sumPref = 0;
    for (const v of prefMap.values()) sumPref += v;
    if (sumPref > 0) {
      for (const [k, v] of prefMap.entries()) {
        prefMap.set(k, v / sumPref);
      }
    }

    const evaluated = candidateActions.map(candidate => {
      const actionName = candidate.action || candidate.name || "unknown";
      const trans = candidate.transitionProbs || [];

      // Compute predicted next state distribution Q(s' | a)
      const nextDist = new Map();
      let totalProb = 0;

      for (const tp of trans) {
        const nextState = tp.nextState || tp.state || tp.id;
        const prob = Math.max(0, Number(tp.prob) || 0);
        nextDist.set(nextState, (nextDist.get(nextState) || 0) + prob);
        totalProb += prob;
      }

      // Normalize next distribution
      if (totalProb > 0) {
        for (const [s, p] of nextDist.entries()) {
          nextDist.set(s, p / totalProb);
        }
      }

      // 1. Pragmatic Value: E_Q[ln C(s')]
      let pragmaticValue = 0;
      // 2. Epistemic Value (State Entropy / Information Value): -E_Q[ln Q(s')]
      let epistemicValue = 0;
      // 3. Direct KL divergence D_KL(Q(s'|a) || C(s'))
      let klDivergence = 0;

      for (const [s, q_s] of nextDist.entries()) {
        if (q_s <= 0) continue;
        const c_s = prefMap.get(s) || 1e-6;
        
        pragmaticValue += q_s * Math.log(c_s);
        epistemicValue -= q_s * Math.log(q_s);
        klDivergence += q_s * Math.log(q_s / c_s);
      }

      // Expected Free Energy G(a) = - EpistemicValue - PragmaticValue = KL(Q||C)
      const efe = klDivergence;

      const predObj = {};
      for (const [s, p] of nextDist.entries()) {
        predObj[s] = p;
      }

      return {
        action: actionName,
        EFE: efe,
        expectedFreeEnergy: efe,
        pragmaticValue,
        epistemicValue,
        predictedDistribution: predObj
      };
    });

    evaluated.sort((a, b) => a.EFE - b.EFE);
    const best = evaluated[0] || null;

    return {
      evaluatedActions: evaluated,
      bestAction: best,
      minEFE: best ? best.EFE : 0,
      explanation: best ? `Active Inference EFE: Selected action '${best.action}' with minimal Expected Free Energy G=${best.EFE.toFixed(3)}.` : "No best action found."
    };
  }

  solvePOMDPActiveInference(generativeModel, options = {}) {
    if (this.agent?.reasoning?.activeInference?.solvePOMDPActiveInference) {
      return this.agent.reasoning.activeInference.solvePOMDPActiveInference(generativeModel, options);
    }
    throw new Error("ActiveInference solvePOMDPActiveInference not available.");
  }

  inferHierarchicalGeneralizedFreeEnergy(generativeModel, observations, options = {}) {
    if (this.agent?.reasoning?.activeInference?.inferHierarchicalGeneralizedFreeEnergy) {
      return this.agent.reasoning.activeInference.inferHierarchicalGeneralizedFreeEnergy(generativeModel, observations, options);
    }
    throw new Error("ActiveInference inferHierarchicalGeneralizedFreeEnergy not available.");
  }

  solveHierarchicalDeepTemporalActiveInference(levelsSpec = [], initialObservations = null, options = {}) {
    if (this.agent?.reasoning?.activeInference?.solveHierarchicalDeepTemporalActiveInference) {
      return this.agent.reasoning.activeInference.solveHierarchicalDeepTemporalActiveInference(levelsSpec, initialObservations, options);
    }
    if (this.agent?.activeInferenceEngine?.solveHierarchicalDeepTemporalActiveInference) {
      return this.agent.activeInferenceEngine.solveHierarchicalDeepTemporalActiveInference(levelsSpec, initialObservations, options);
    }
    throw new Error("ActiveInference solveHierarchicalDeepTemporalActiveInference not available.");
  }

  solveGeneralizedFilteringContinuousActiveInference(generativeModel = {}, sensoryObservations = [], options = {}) {
    if (this.agent?.reasoning?.activeInference?.solveGeneralizedFilteringContinuousActiveInference) {
      return this.agent.reasoning.activeInference.solveGeneralizedFilteringContinuousActiveInference(generativeModel, sensoryObservations, options);
    }
    if (this.agent?.activeInferenceEngine?.solveGeneralizedFilteringContinuousActiveInference) {
      return this.agent.activeInferenceEngine.solveGeneralizedFilteringContinuousActiveInference(generativeModel, sensoryObservations, options);
    }
    if (this.agent?.forwardModel?.solveGeneralizedFilteringContinuousActiveInference) {
      return this.agent.forwardModel.solveGeneralizedFilteringContinuousActiveInference(generativeModel, sensoryObservations, options);
    }
    throw new Error("ActiveInference solveGeneralizedFilteringContinuousActiveInference not available.");
  }

  solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options = {}) {
    if (this.agent?.reasoning?.activeInference?.solveSophisticatedActiveInferenceTreeSearch) {
      return this.agent.reasoning.activeInference.solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options);
    }
    if (this.agent?.activeInferenceEngine?.solveSophisticatedActiveInferenceTreeSearch) {
      return this.agent.activeInferenceEngine.solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options);
    }
    if (this.agent?.forwardModel?.solveSophisticatedActiveInferenceTreeSearch) {
      return this.agent.forwardModel.solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options);
    }
    throw new Error("ActiveInference solveSophisticatedActiveInferenceTreeSearch not available.");
  }

  solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings = [], options = {}) {
    if (this.agent?.reasoning?.activeInference?.solveBayesianModelReductionActiveInference) {
      return this.agent.reasoning.activeInference.solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings, options);
    }
    if (this.agent?.activeInferenceEngine?.solveBayesianModelReductionActiveInference) {
      return this.agent.activeInferenceEngine.solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings, options);
    }
    if (this.agent?.forwardModel?.solveBayesianModelReductionActiveInference) {
      return this.agent.forwardModel.solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings, options);
    }
    throw new Error("ActiveInference solveBayesianModelReductionActiveInference not available.");
  }

  solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel = {}, currentBelief = [], horizon = 2, options = {}) {
    if (this.agent?.reasoning?.activeInference?.solveInformationTheoreticEmpowermentAndTransferEntropy) {
      return this.agent.reasoning.activeInference.solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel, currentBelief, horizon, options);
    }
    if (this.agent?.activeInferenceEngine?.solveInformationTheoreticEmpowermentAndTransferEntropy) {
      return this.agent.activeInferenceEngine.solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel, currentBelief, horizon, options);
    }
    if (this.agent?.abductiveEngine?.solveInformationTheoreticEmpowermentAndTransferEntropy) {
      return this.agent.abductiveEngine.solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel, currentBelief, horizon, options);
    }
    throw new Error("ActiveInference solveInformationTheoreticEmpowermentAndTransferEntropy not available.");
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
