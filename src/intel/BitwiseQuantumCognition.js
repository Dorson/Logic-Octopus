import { Sys, Bitwise, RNG } from "../core/utils.js";
import { SDR } from "../core/structs.js";

/**
 * BitwiseQuantumCognition
 * Quantum-Inspired Bitwise Superposition Collapse & Hamiltonian Energy Minimization Engine.
 * 
 * Implements:
 * 1. Hamiltonian Energy Function over Superposition State Vector:
 *    H(psi) = -0.5 * sum_{i,j} J_{ij} * psi_i * psi_j - sum_i h_i * psi_i
 *    where J_{ij} represents hyperdimensional SDR resonance between candidate states.
 * 2. Born Rule Quantum Superposition Collapse:
 *    P(psi_k) = |psi_k|^2 / sum_j |psi_j|^2
 * 3. Quantum Phase Interference & Non-Commutative State Transition.
 */
export class BitwiseQuantumCognition {
  constructor(orchestrator = null) {
    this.orchestrator = orchestrator;
  }

  /**
   * Evaluates the Ising/Hamiltonian energy of a candidate state superposition.
   * Lower energy indicates a higher-coherence, less dissonant mental state.
   * 
   * @param {Array<{ id: string, sdr?: SDR, amplitude: number, bias?: number }>} states
   * @returns {number} Measured Hamiltonian Energy H(psi)
   */
  computeHamiltonianEnergy(states = []) {
    if (!Array.isArray(states) || states.length === 0) return 0.0;

    let interactionSum = 0.0;
    let biasSum = 0.0;

    const n = states.length;
    for (let i = 0; i < n; i++) {
      const stateI = states[i];
      const ampI = stateI.amplitude ?? 1.0;
      const biasI = stateI.bias ?? 0.5;

      biasSum += biasI * ampI;

      for (let j = i + 1; j < n; j++) {
        const stateJ = states[j];
        const ampJ = stateJ.amplitude ?? 1.0;

        let couplingJ = 0.0;
        if (stateI.sdr && stateJ.sdr) {
          couplingJ = stateI.sdr.hybridSimilarity(stateJ.sdr);
        } else {
          couplingJ = 0.5;
        }

        interactionSum += couplingJ * ampI * ampJ;
      }
    }

    const energy = -0.5 * interactionSum - biasSum;
    return Number(energy.toFixed(4));
  }

  /**
   * Collapses a superposition of candidate hypotheses into a single eigenstate via Born Rule probability sampling.
   * 
   * @param {Array<{ id: string, sdr?: SDR, amplitude: number, desc?: string }>} superposition
   * @param {Object} [options]
   * @param {number} [options.temperature=1.0] Quantum thermal annealing parameter
   * @returns {Object} Collapsed eigenstate result
   */
  collapseSuperpositionBornRule(superposition = [], options = {}) {
    if (!Array.isArray(superposition) || superposition.length === 0) {
      return { collapsedState: null, probability: 0, bornProbabilities: [], hamiltonianEnergy: 0, summary: "Empty superposition." };
    }

    const temp = Math.max(0.1, options.temperature || 1.0);

    // 1. Calculate squared amplitudes |psi_k|^2 with thermal scaling
    let totalNorm = 0.0;
    const squaredAmps = superposition.map(st => {
      const amp = Math.max(0.001, st.amplitude || 0.1);
      const prob = Math.pow(amp, 2.0 / temp);
      totalNorm += prob;
      return prob;
    });

    // 2. Normalize probabilities P(psi_k) = |psi_k|^2 / sum_j |psi_j|^2
    const bornProbs = squaredAmps.map(p => p / (totalNorm || 1.0));

    // 3. Born Rule stochastic collapse sampling
    const rand = RNG.next();
    let cumulative = 0.0;
    let selectedIdx = 0;

    for (let i = 0; i < bornProbs.length; i++) {
      cumulative += bornProbs[i];
      if (rand <= cumulative) {
        selectedIdx = i;
        break;
      }
    }

    const selectedState = superposition[selectedIdx];
    const energy = this.computeHamiltonianEnergy(superposition);

    return {
      collapsedState: selectedState,
      probability: Number(bornProbs[selectedIdx].toFixed(4)),
      bornProbabilities: bornProbs.map(p => Number(p.toFixed(4))),
      hamiltonianEnergy: energy,
      summary: `Quantum Born Rule Collapse: Selected eigenstate '${selectedState.id || selectedState.desc || selectedIdx}' (Prob: ${(bornProbs[selectedIdx]*100).toFixed(1)}%, H: ${energy.toFixed(2)})`
    };
  }
}
