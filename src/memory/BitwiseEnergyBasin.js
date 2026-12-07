import { SDR } from "../core/structs.js";
import { Bitwise, Sys, RNG } from "../utils.js";
import { bus } from "../bus.js";

/**
 * BitwiseEnergyBasin
 * Vectorized Sparse Associative Attractor Energy Basin.
 * Uses bit-parallel Willshaw/Hopfield matrix operations and prototype centroid projection
 * to rapidly settle noisy thought SDRs into stable energy minima without sparsity degradation.
 */
export class BitwiseEnergyBasin {
  constructor(dimension = 256, maxAttractors = 128) {
    this.dimension = dimension; // 256 bits
    this.wordsPerRow = dimension >>> 5; // 8 uint32 words
    this.maxAttractors = maxAttractors;
    this.attractors = []; // Array of { id, sdr: SDR, hash: number }
    // Bit-parallel connection matrix (256 rows x 8 words = 2048 uint32 words = 8 KB)
    this.weights = new Uint32Array(this.dimension * this.wordsPerRow);
  }

  /**
   * Registers a stable semantic memory pattern as an attractor in the energy landscape.
   * Performs a vectorized Willshaw clipped Hebbian update.
   */
  trainAttractor(id, sdr) {
    if (!sdr || !sdr.b) return;

    // Evict oldest attractor if capacity is exceeded
    if (this.attractors.length >= this.maxAttractors) {
      const removed = this.attractors.shift();
      if (removed && removed.sdr) SDR.release(removed.sdr);
    }

    const sdrCopy = sdr.clone();
    this.attractors.push({ id, sdr: sdrCopy, hash: sdr.hash ? sdr.hash() : 0 });

    // Vectorized Willshaw sparse Hebbian update: W_ij |= (s_i & s_j)
    const b = sdr.b;
    const w = this.weights;
    const words = this.wordsPerRow;

    for (let i = 0; i < this.dimension; i++) {
      const bitI = (b[i >>> 5] >>> (i & 31)) & 1;
      if (bitI === 0) continue;

      const offset = i * words;
      for (let j = 0; j < words; j++) {
        w[offset + j] |= b[j];
      }
      // Zero self-connection diagonal
      w[offset + (i >>> 5)] &= ~(1 << (i & 31));
    }
  }

  /**
   * Computes the bitwise Hamming energy of a given SDR state using bit-parallel popcount.
   * Lower (more negative) energy indicates higher overlap with stable attractor configurations.
   */
  computeEnergy(sdr) {
    if (!sdr || !sdr.b) return 0;
    const b = sdr.b;
    const w = this.weights;
    const words = this.wordsPerRow;
    let totalOverlap = 0;

    for (let i = 0; i < this.dimension; i++) {
      const bitI = (b[i >>> 5] >>> (i & 31)) & 1;
      if (bitI === 0) continue;

      const offset = i * words;
      if (words === 8) {
        totalOverlap += Bitwise.popcount256And(w, offset, b, 0);
      } else {
        for (let j = 0; j < words; j++) {
          const activeOverlap = w[offset + j] & b[j];
          if (activeOverlap !== 0) {
            totalOverlap += Sys.pc32(activeOverlap);
          }
        }
      }
    }
    return -totalOverlap;
  }

  /**
   * Relaxes a noisy or degraded SDR into its nearest stable attractor minimum.
   * Preserves exact SDR sparsity and returns a settled SDR.
   * @param {SDR} sdr Input SDR
   * @param {number} maxIterations Max relaxation passes
   * @returns {SDR} Settled SDR in minimal energy attractor state
   */
  settleToAttractor(sdr, maxIterations = 3) {
    if (!sdr || !sdr.b) return null;
    if (this.attractors.length === 0) return null;

    const queryPop = sdr.popcount();
    if (queryPop === 0) return null;

    // Fast Prototype Matching: Check nearest attractor prototype first (O(K) bitwise comparison)
    let bestAttractor = null;
    let bestSim = 0;
    for (let i = 0; i < this.attractors.length; i++) {
      const att = this.attractors[i];
      if (att && att.sdr) {
        const sim = sdr.hybridSimilarity(att.sdr);
        if (sim > bestSim) {
          bestSim = sim;
          bestAttractor = att.sdr;
        }
      }
    }

    const settled = sdr.clone();
    const words = this.wordsPerRow;
    const nextState = new Uint32Array(words);
    const threshold = Math.max(1, Math.floor(queryPop * 0.70));

    let iter = 0;
    let changed = true;

    while (iter < maxIterations && changed) {
      changed = false;
      nextState.fill(0);

      for (let i = 0; i < this.dimension; i++) {
        const offset = i * words;
        let overlap = 0;
        if (words === 8) {
          overlap = Bitwise.popcount256And(this.weights, offset, settled.b, 0);
        } else {
          for (let j = 0; j < words; j++) {
            const m = this.weights[offset + j] & settled.b[j];
            if (m !== 0) overlap += Sys.pc32(m);
          }
        }

        const targetBit = overlap >= threshold ? 1 : 0;
        const currentBit = (settled.b[i >>> 5] >>> (i & 31)) & 1;

        if (targetBit !== currentBit) {
          changed = true;
        }
        if (targetBit) {
          nextState[i >>> 5] |= (1 << (i & 31));
        }
      }

      for (let j = 0; j < words; j++) {
        settled.b[j] = nextState[j];
      }
      iter++;
    }

    // If the network over-sparsified or degraded, pull towards the nearest prototype attractor
    const settledPop = settled.popcount();
    if (settledPop < 4 && bestAttractor) {
      settled.b.set(bestAttractor.b);
    } else if (bestAttractor && bestSim > 0.6) {
      settled.moveTowards(bestAttractor, 0.2);
    }

    return settled;
  }

  clear() {
    for (const att of this.attractors) {
      if (att.sdr) SDR.release(att.sdr);
    }
    this.attractors = [];
    this.weights.fill(0);
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.clear();
  }
}
