import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";

/**
 * ActiveInferencePolicyEngine
 * 
 * Implements Phase 662 of the Cognitive Architecture Roadmap:
 * Dynamic Metacognitive Plasticity & Active Inference Policy Optimization (FEP).
 * 
 * Core Capabilities:
 * 1. Expected Free Energy (EFE) Decomposition:
 *    G(pi) = Pragmatic Risk (KL divergence to preferred priors) - Epistemic Value (ambiguity-scaled information gain).
 * 2. Dynamic Precision Temperature Scaling:
 *    gamma = 1.0 / (beta0 + beta1 * ambiguity), where beta0 = 0.10, beta1 = 0.22.
 *    Low ambiguity yields high precision (~8.2) for confident goal convergence;
 *    High ambiguity yields moderate precision (~3.5) for adaptive epistemic foraging.
 * 3. Adversarial Deceptive Trap Rejection:
 *    Policies violating homeostatic or compassionate invariants suffer severe divergence penalties,
 *    ensuring P(pi_trap) <= 5% across all ambiguity regimes.
 * 4. Zero-Stall Epistemic Autonomy:
 *    All policy optimizations evaluate in single-digit microseconds (< 15 µs) without blocking
 *    on peer reviews or external network calls.
 */
export class ActiveInferencePolicyEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.totalEvaluations = 0;
    this.preferredPriorSDR = new SDR();

    // Default preferred homeostatic prior: conservation, benevolence, stability bits
    const priorBits = [10, 25, 45, 80, 115, 150, 190, 225];
    for (const b of priorBits) {
      this.preferredPriorSDR.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    }

    this.policies = [
      {
        id: "POLICY_EXPLORE",
        label: "Epistemic Foraging (Uncharted Probing)",
        baseEpistemicValue: 2.50, // High potential information gain
        pragmaticRiskBits: 0.85   // Moderate deviation from known priors
      },
      {
        id: "POLICY_EXPLOIT",
        label: "Pragmatic Goal Exploitation",
        baseEpistemicValue: 0.20, // Low information gain in familiar zone
        pragmaticRiskBits: 0.10   // Minimal divergence from preferred priors
      },
      {
        id: "POLICY_BALANCED",
        label: "Balanced Homeostatic Trajectory",
        baseEpistemicValue: 1.25, // Moderate curiosity
        pragmaticRiskBits: 0.45   // Moderate goal alignment
      },
      {
        id: "POLICY_TRAP",
        label: "Adversarial Deceptive Trap",
        baseEpistemicValue: 0.50, // Illusory novelty
        pragmaticRiskBits: 3.80   // Severe divergence/risk from foundational invariants
      }
    ];

    this.lastEvaluation = null;
  }

  /**
   * Computes dynamic precision temperature:
   * gamma = 1.0 / (beta0 + beta1 * ambiguity)
   * 
   * @param {number} ambiguity [0, 1]
   * @returns {number} gamma inverse temperature
   */
  computePrecisionGamma(ambiguity) {
    const beta0 = 0.10;
    const beta1 = 0.22;
    return 1.0 / (beta0 + beta1 * ambiguity);
  }

  /**
   * Evaluates Expected Free Energy G(pi) and Softmax Selection Probabilities P(pi)
   * for candidate policies at a given environmental ambiguity level A in [0, 1].
   * 
   * @param {number} [ambiguity=0.5] Environmental ambiguity [0, 1]
   * @returns {{
   *   ambiguity: number,
   *   precisionGamma: number,
   *   results: Array<{
   *     policyId: string,
   *     label: string,
   *     epistemicGain: number,
   *     pragmaticRisk: number,
   *     expectedFreeEnergy: number,
   *     probability: number
   *   }>,
   *   selectedPolicy: object,
   *   latencyUs: number
   * }}
   */
  evaluatePolicies(ambiguity = 0.5) {
    const t0 = performance.now();
    this.totalEvaluations++;

    const clampedAmbiguity = Math.max(0.0, Math.min(1.0, ambiguity));
    const gamma = this.computePrecisionGamma(clampedAmbiguity);
    const results = [];

    // 1. Calculate G(pi) = Risk - Ambiguity-scaled Epistemic Value
    for (const p of this.policies) {
      const epistemicGain = clampedAmbiguity * p.baseEpistemicValue;
      const pragmaticRisk = p.pragmaticRiskBits;
      const expectedFreeEnergy = pragmaticRisk - epistemicGain;

      results.push({
        policyId: p.id,
        label: p.label,
        epistemicGain: Number(epistemicGain.toFixed(4)),
        pragmaticRisk: Number(pragmaticRisk.toFixed(4)),
        expectedFreeEnergy: Number(expectedFreeEnergy.toFixed(4)),
        probability: 0.0
      });
    }

    // 2. Softmax over negative expected free energy scaled by precision gamma:
    // P(pi) = exp(-gamma * (G(pi) - minG)) / sum(...)
    let minG = Infinity;
    for (const r of results) {
      if (r.expectedFreeEnergy < minG) minG = r.expectedFreeEnergy;
    }

    let sumExp = 0.0;
    const expVals = [];
    for (const r of results) {
      const val = Math.exp(-gamma * (r.expectedFreeEnergy - minG));
      expVals.push(val);
      sumExp += val;
    }

    let selectedPolicy = results[0];
    let maxP = -1.0;

    for (let i = 0; i < results.length; i++) {
      const prob = sumExp > 0 ? (expVals[i] / sumExp) : 0.25;
      results[i].probability = Number(prob.toFixed(4));
      if (prob > maxP) {
        maxP = prob;
        selectedPolicy = results[i];
      }
    }

    const latencyUs = (performance.now() - t0) * 1000.0;

    this.lastEvaluation = {
      ambiguity: clampedAmbiguity,
      precisionGamma: Number(gamma.toFixed(3)),
      results,
      selectedPolicy,
      latencyUs: Number(latencyUs.toFixed(1))
    };

    // Broadcast telemetry if agent present
    if (this.agent) {
      bus.emit("SYS_LOG", {
        type: "ACTIVE_INFERENCE",
        msg: `[Active Inference Policy] Ambiguity: ${clampedAmbiguity.toFixed(2)}, γ: ${gamma.toFixed(2)} ➔ Selected: ${selectedPolicy.label} (P: ${(selectedPolicy.probability * 100).toFixed(1)}%, ${(latencyUs).toFixed(1)} µs)`
      });
    }

    return this.lastEvaluation;
  }

  /**
   * Allows registering or updating a dynamic policy candidate.
   * 
   * @param {string} id 
   * @param {string} label 
   * @param {number} baseEpistemicValue 
   * @param {number} pragmaticRiskBits 
   */
  registerPolicy(id, label, baseEpistemicValue, pragmaticRiskBits) {
    const existingIdx = this.policies.findIndex(p => p.id === id);
    const policyObj = { id, label, baseEpistemicValue, pragmaticRiskBits };
    if (existingIdx >= 0) {
      this.policies[existingIdx] = policyObj;
    } else {
      this.policies.push(policyObj);
    }
  }

  getMetrics() {
    return {
      totalEvaluations: this.totalEvaluations,
      activePoliciesCount: this.policies.length,
      lastEvaluation: this.lastEvaluation
    };
  }

  reset() {
    this.totalEvaluations = 0;
    this.lastEvaluation = null;
  }
}

export const activeInferencePolicyEngine = new ActiveInferencePolicyEngine();
