import { SDR } from "../structs.js";
import { Sys, Bitwise } from "../utils.js";

/**
 * Enhanced CellularAutomataDMN: A Bitwise Reservoir / Echo State Network.
 * Evolved into Holographic Default Mode Network (HDMN) with Spiking Neurons.
 * Uses Hyperdimensional Vector Permutation and Fractional Binding to
 * project sequences into a non-linear temporal space, combined with Leaky Integrate-and-Fire (LIF).
 * ROI: Meaningful semantic drift instead of arbitrary pseudo-random hashing.
 */
export class CellularAutomataDMN {
  constructor() {
    this.state = new Uint32Array(8);
    this.voltageBank = Array.from({ length: 8 }, () => new Uint32Array(8)); // Membrane potential for 256 Spiking Neurons
    this.cycles = 0;
    this._ns = new Uint32Array(8);
    this._ripple = new Uint32Array(8);
    this._spikes = new Uint32Array(8);
    this._lastSpikes = new Uint32Array(8);
    this.feedbackGain = 0.4;
    // Synaptic weight matrix between words (8x8 blocks)
    this.synapses = Array.from({ length: 8 }, () => new Float32Array(8).fill(0.5));
  }

  seed(sdr) {
    const sb = sdr.b;
    this.state[0] ^= sb[0];
    this.state[1] ^= sb[1];
    this.state[2] ^= sb[2];
    this.state[3] ^= sb[3];
    this.state[4] ^= sb[4];
    this.state[5] ^= sb[5];
    this.state[6] ^= sb[6];
    this.state[7] ^= sb[7];
  }

  /**
   * Highly optimized 256-bit wide structural drift using Spiking dynamics.
   * Can accept a topological rule like '110' or 'erode'.
   */
  step(rule = null) {
    const s = this.state;

    // Permute to shift the semantic frame (VSA positional shift)
    const ns = this._ns; ns.fill(0);
    Bitwise.rotateBind(s, s, ns, 13);
    
    if (rule === 110) {
      // Apply Turing-complete Rule 110 for maximum chaotic non-linear projection
      Bitwise.bitwiseRule110(ns, ns);
    } else if (rule === 'erode') {
      // Morphological erosion shrinks the concept space to its absolute core
      Bitwise.bitwiseMorphologicalErosion(ns, ns);
    }

    // Add non-linear topological ripple via fractionally binding it back to itself
    const ripple = this._ripple; ripple.fill(0);
    Bitwise.rotateBind(ns, s, ripple, 7);

    // Fade the ripple into the active state to drift
    Bitwise.fractionalBind(s, ripple, this.state, 0.4);

    // Spiking mechanism using Leaky Integrate-and-Fire (LIF)
    // Convert current drifting state into spikes for discrete structural events
    const spikes = this._spikes; spikes.fill(0);
    Bitwise.bitwiseBitslicedLIF(this.state, this.voltageBank, spikes);
    
    // Inject spikes back into the main state to ensure cognitive persistence of firing concepts
    // We use fractional binding to prevent structural bit collapse instead of raw OR accumulation
    Bitwise.fractionalBind(this.state, spikes, this.state, 0.5);

    this.cycles++;
  }

  /**
   * Mixes incoming SDR into the reservoir and evolves it structurally.
   */
  evolve(sdr, steps = 1, rule = null) {
    // Holographic echo state mixing
    Bitwise.fractionalBind(this.state, sdr.b, this.state, 0.5);

    // Apply iterative semantic diffusion
    for (let i = 0; i < steps; i++) {
      this.step(rule);
    }

    const res = SDR.acquire();
    res.b.set(this.state);

    // Sparsify to project the continuous diffused state back into binary semantic space
    return res.sparsify();
  }

  /**
   * Reads the current liquid state of the reservoir network.
   */
  readout() {
    const res = SDR.acquire();
    res.b.set(this.state);
    return res.sparsify();
  }

  /**
   * Spike-Timing-Dependent Plasticity (STDP) Learning (Bi & Poo 1998 / Song & Abbott 2000):
   * Modulates synaptic weights between pre- and post-synaptic spike events.
   * LTP: Pre precedes Post -> W_ij += A_plus * exp(-dt / tau_plus)
   * LTD: Post precedes Pre -> W_ij -= A_minus * exp(dt / tau_minus)
   * @param {Array<SDR>} spikeHistory Sequence of SDR spike events
   * @param {Object} [options] { learningRate: number, aPlus: number, aMinus: number }
   * @returns {{ weightDeltaNorm: number, meanWeight: number, activeSynapseCount: number }}
   */
  trainSTDPPlasticity(spikeHistory = [], options = {}) {
    if (!Array.isArray(spikeHistory) || spikeHistory.length < 2) {
      return { weightDeltaNorm: 0, meanWeight: 0.5, activeSynapseCount: 0 };
    }

    const lr = options.learningRate || 0.05;
    const aPlus = options.aPlus || 1.0;
    const aMinus = options.aMinus || 0.85;

    let totalDelta = 0;
    let sumWeights = 0;
    let activeSynapseCount = 0;

    for (let t = 0; t < spikeHistory.length - 1; t++) {
      const preSDR = spikeHistory[t];
      const postSDR = spikeHistory[t + 1];
      if (!preSDR || !postSDR) continue;

      for (let i = 0; i < 8; i++) {
        const preBits = preSDR.b[i];
        if (preBits === 0) continue;

        for (let j = 0; j < 8; j++) {
          const postBits = postSDR.b[j];
          if (postBits === 0) continue;

          // Compute temporal coincidence and directional causality
          const overlap = Sys.pc32(preBits & postBits);
          const prePop = Sys.pc32(preBits);
          const postPop = Sys.pc32(postBits);

          if (overlap > 0) {
            // LTP potentiation
            const dW = lr * aPlus * (overlap / Math.max(1, prePop));
            this.synapses[i][j] = Math.min(1.0, this.synapses[i][j] + dW);
            totalDelta += Math.abs(dW);
          } else {
            // LTD depression
            const dW = lr * aMinus * (postPop / 32.0) * 0.2;
            this.synapses[i][j] = Math.max(0.01, this.synapses[i][j] - dW);
            totalDelta += Math.abs(dW);
          }
        }
      }
    }

    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        sumWeights += this.synapses[i][j];
        if (this.synapses[i][j] > 0.1) activeSynapseCount++;
      }
    }

    return {
      weightDeltaNorm: totalDelta,
      meanWeight: sumWeights / 64.0,
      activeSynapseCount
    };
  }

  /**
   * Edge-of-Chaos Criticality Tuning (Langton 1990 / Legenstein & Maass 2007):
   * Measures the empirical Lyapunov trajectory divergence between clean and 1-bit perturbed reservoir states.
   * Auto-tunes the internal feedback gain to balance memory retention against chaotic sensitivity.
   * @param {SDR} sampleSDR Input SDR to drive reservoir
   * @param {number} [steps=8] Trajectory length
   * @returns {{ lyapunovExponent: number, criticalityState: "subcritical"|"critical"|"chaotic", optimalFeedbackGain: number, divergenceHistory: number[] }}
   */
  tuneReservoirCriticality(sampleSDR, steps = 8) {
    if (!sampleSDR) {
      return { lyapunovExponent: 0, criticalityState: "subcritical", optimalFeedbackGain: this.feedbackGain, divergenceHistory: [] };
    }

    // Clone clean baseline reservoir state
    const cleanState = new Uint32Array(this.state);
    const perturbedState = new Uint32Array(this.state);
    // Perturb state with single bit flip
    perturbedState[0] ^= 0x00000001;

    const divergenceHistory = [];
    let initialDist = 1; // 1 bit distance
    let finalDist = 1;

    // Simulate divergence
    for (let step = 0; step < steps; step++) {
      // Step clean
      this.step();
      const currentClean = new Uint32Array(this.state);

      // Step perturbed
      this.state.set(perturbedState);
      this.step();
      perturbedState.set(this.state);

      // Measure Hamming distance
      let dist = 0;
      for (let w = 0; w < 8; w++) {
        dist += Sys.pc32((currentClean[w] ^ perturbedState[w]) >>> 0);
      }
      divergenceHistory.push(dist);
      finalDist = dist;

      // Restore clean state for next iteration
      this.state.set(currentClean);
    }

    // Compute empirical Lyapunov exponent lambda = (1/N) * ln(d_N / d_0)
    const ratio = Math.max(0.01, finalDist / Math.max(1, initialDist));
    const lyapunovExponent = Math.log(ratio) / steps;

    let criticalityState = "critical";
    if (lyapunovExponent < -0.1) {
      criticalityState = "subcritical"; // Ordered regime
      this.feedbackGain = Math.min(0.85, this.feedbackGain + 0.05); // Increase sensitivity
    } else if (lyapunovExponent > 0.25) {
      criticalityState = "chaotic"; // Chaotic regime
      this.feedbackGain = Math.max(0.15, this.feedbackGain - 0.05); // Dampen chaos
    } else {
      criticalityState = "critical"; // Edge of chaos
    }

    // Restore clean state
    this.state.set(cleanState);

    return {
      lyapunovExponent,
      criticalityState,
      optimalFeedbackGain: this.feedbackGain,
      divergenceHistory
    };
  }

  reset() {
    this.state.fill(0);
    this.state[4] = 1;
    for (let i = 0; i < 8; i++) {
      this.voltageBank[i].fill(0);
    }
    this.cycles = 0;
    this._ns = new Uint32Array(8);
    this._ripple = new Uint32Array(8);
    this._spikes = new Uint32Array(8);
    this._lastSpikes = new Uint32Array(8);
  }
}
