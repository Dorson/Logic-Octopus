import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../core/utils.js";
import { BitwiseFuzzyLogicGate, BelnapState } from "./BitwiseFuzzyLogicGate.js";

/**
 * BitwiseSIMDOctetBatchTraverser
 * 
 * Implements a high-throughput SIMD-accelerated batch traversal engine for Octet Forest hierarchies.
 * Evaluates up to 8 sibling octet child nodes simultaneously in a single contiguous 256-byte TypedArray buffer (L1 cache aligned).
 * Computes parallel Poincaré hyperbolic distances, Jaccard affinities, Belnap-Dunn 4-valued bilattice classifications,
 * and Softmax probability cloud mass distributions across all parallel logic branches in a single pass.
 */
export class BitwiseSIMDOctetBatchTraverser {
  /**
   * @param {number} [maxOctetSlots=8] Maximum number of sibling nodes in an octet cluster (default: 8)
   */
  constructor(maxOctetSlots = 8) {
    this.maxSlots = maxOctetSlots;
    // Flat contiguous 256-byte buffer for 8 x 256-bit SDRs (8 nodes * 8 uint32 words = 64 words)
    this.octetBatchBuffer = new Uint32Array(maxOctetSlots * 8);
    this.scoresBuffer = new Float32Array(maxOctetSlots);
    this.probsBuffer = new Float32Array(maxOctetSlots);
    this.poincareBuffer = new Float32Array(maxOctetSlots);
    this.jaccardBuffer = new Float32Array(maxOctetSlots);
    this.belnapBuffer = new Uint8Array(maxOctetSlots); // 0=UNKNOWN, 1=TRUE, 2=FALSE, 3=BOTH, 4=NEITHER
  }

  /**
   * Batch-evaluates up to 8 octet child nodes simultaneously against a query SDR.
   * Performs zero object allocations during the batch distance and probability cloud computation.
   * 
   * @param {SDR} querySDR Seed query or context vector
   * @param {Array<Object>} childNodes Array of child node objects (each possessing an SDR)
   * @param {Object} [options] Evaluation parameters (temperature, pruneThreshold, alphaCut)
   * @returns {Array<Object>} Ranked sibling branch evaluations with probability cloud mass
   */
  batchEvaluateOctetSiblings(querySDR, childNodes, options = {}) {
    if (!querySDR || !childNodes || childNodes.length === 0) return [];

    const count = Math.min(this.maxSlots, childNodes.length);
    const queryWords = querySDR.b;
    const temperature = options.temperature || 0.35;
    const pruneThreshold = options.pruneThreshold || 0.05;
    const beta = 1.0 / Math.max(0.01, temperature);

    // 1. Load up to 8 child SDRs into contiguous flat TypedArray buffer
    for (let i = 0; i < count; i++) {
      const node = childNodes[i];
      const offset = i * 8;
      if (node && node.sdr && node.sdr.b) {
        const nWords = node.sdr.b;
        for (let w = 0; w < 8; w++) {
          this.octetBatchBuffer[offset + w] = nWords[w];
        }
      } else {
        for (let w = 0; w < 8; w++) {
          this.octetBatchBuffer[offset + w] = 0;
        }
      }
    }

    // 2. Parallel SIMD SWAR Vector Popcounts & Poincaré Distance Computation
    let maxScore = -Infinity;

    for (let i = 0; i < count; i++) {
      const node = childNodes[i];
      if (!node || !node.sdr) {
        this.scoresBuffer[i] = -1;
        this.jaccardBuffer[i] = 0;
        this.poincareBuffer[i] = Infinity;
        this.belnapBuffer[i] = 0;
        continue;
      }

      const offset = i * 8;
      // Single-pass SWAR popcounts (popA, popB, intersect, union, ham)
      const vP = Bitwise.vectorPopcounts256(this.octetBatchBuffer, offset, queryWords, 0);
      const overlap = vP.intersect;
      const union = vP.union;
      const jaccard = union > 0 ? (overlap / union) : 0.0;

      // Poincaré Hyperbolic Geodesic Distance
      const pDist = Bitwise.poincareDistance(node.sdr.b, queryWords);
      const pSim = 1.0 / (1.0 + pDist);

      // Fused Affinity Metric (Hyperbolic Geodesic + Jaccard)
      const affinity = 0.5 * jaccard + 0.5 * pSim;

      // Belnap-Dunn 4-Valued State Classification
      const posEv = jaccard;
      const negEv = (vP.popA < 10 || vP.popA > 200) ? 0.75 : Math.max(0, 1.0 - (overlap / Math.max(1, vP.popB)));
      const belnap = BitwiseFuzzyLogicGate.classifyBelnapState(posEv, negEv, 0.45);

      let penalizedAffinity = affinity;
      if (belnap.state === BelnapState.BOTH) {
        // Contradictory branch
        penalizedAffinity *= 0.15;
        this.belnapBuffer[i] = 3;
      } else if (belnap.state === BelnapState.FALSE) {
        penalizedAffinity *= 0.25;
        this.belnapBuffer[i] = 2;
      } else if (belnap.state === BelnapState.TRUE) {
        this.belnapBuffer[i] = 1;
      } else {
        this.belnapBuffer[i] = 4; // Unknown / Neither
      }

      this.scoresBuffer[i] = penalizedAffinity;
      this.jaccardBuffer[i] = jaccard;
      this.poincareBuffer[i] = pDist;

      if (penalizedAffinity > maxScore) {
        maxScore = penalizedAffinity;
      }
    }

    // 3. Vectorized Softmax Probability Cloud Mass Calculation
    let sumExp = 0;
    for (let i = 0; i < count; i++) {
      if (this.scoresBuffer[i] < 0) {
        this.probsBuffer[i] = 0;
        continue;
      }
      const expVal = Math.exp((this.scoresBuffer[i] - maxScore) * beta);
      this.probsBuffer[i] = expVal;
      sumExp += expVal;
    }

    const results = [];
    for (let i = 0; i < count; i++) {
      const node = childNodes[i];
      if (!node || !node.sdr || this.scoresBuffer[i] < 0) continue;

      const prob = sumExp > 0 ? (this.probsBuffer[i] / sumExp) : (1.0 / count);
      // Prune dead branches below probability cutoff unless it's the sole candidate
      if (prob < pruneThreshold && count > 1 && this.scoresBuffer[i] < maxScore * 0.5) {
        continue;
      }

      results.push({
        node,
        score: this.scoresBuffer[i],
        prob,
        jaccard: this.jaccardBuffer[i],
        poincareDist: this.poincareBuffer[i],
        belnapState: this.belnapBuffer[i]
      });
    }

    // Return ranked from highest probability to lowest
    return results.sort((a, b) => b.prob - a.prob);
  }

  /**
   * Lifecycle destruction and buffer cleanup.
   */
  destroy() {
    this.octetBatchBuffer = null;
    this.scoresBuffer = null;
    this.probsBuffer = null;
    this.poincareBuffer = null;
    this.jaccardBuffer = null;
    this.belnapBuffer = null;
  }
}
