import { SDR } from "../core/structs.js";
import { Bitwise } from "../utils.js";
import { bus } from "../bus.js";

/**
 * BitwiseMDLCompressor
 * Algorithmic Information Theory & Minimum Description Length (MDL) Principle.
 * Estimates Kolmogorov Complexity K(x) of bitwise memory traces and episodic paths
 * using fast bit-level run-length and Shannon entropy estimates.
 * Identifies over-parameterization, guide memory consolidation, and prunes redundant graph nodes
 * by selecting models/paths that minimize: L(Model) + L(Data | Model).
 */
export class BitwiseMDLCompressor {
  /**
   * Estimates Kolmogorov Complexity K(SDR) via Vectorized Bitwise Run-Length and Transition Entropy.
   * Uses word-level XOR shift popcounts to calculate exact bit transitions in O(1) clock cycles.
   * @param {SDR} sdr
   * @returns {number} Estimated complexity in bits (0 to 256)
   */
  static estimateKolmogorovComplexity(sdr) {
    if (!sdr || !sdr.b) return 0;
    const b = sdr.b;

    let transitions = 0;
    for (let w = 0; w < 8; w++) {
      const val = b[w];
      // Internal transitions between adjacent bits within word w
      transitions += Bitwise.popcount32((val ^ (val >>> 1)) & 0x7FFFFFFF);
      // Boundary transition between word w and word w+1
      if (w < 7) {
        transitions += ((val >>> 31) ^ (b[w + 1] & 1));
      }
    }

    const totalOnBits = Bitwise.popcount(b);

    // Shannon Entropy Estimation: H = -p*log2(p) - (1-p)*log2(1-p)
    const p = totalOnBits / 256;
    let entropy = 0;
    if (p > 0 && p < 1) {
      entropy = -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
    }

    // K(x) ≈ (Transitions * 1.5) + (256 * H)
    const estimatedBits = Math.min(256, Math.round(transitions * 1.5 + 256 * entropy));
    return estimatedBits;
  }

  /**
   * Evaluates Minimum Description Length (MDL) for a set of hypothesis SDRs explaining a dataset.
   * MDL = L(Model) + L(Data | Model)
   * @param {SDR} hypothesisModelSDR
   * @param {SDR[]} datasetSDRs
   * @returns {{ modelCodeLength: number, dataCodeLength: number, totalMDL: number }}
   */
  static evaluateMDL(hypothesisModelSDR, datasetSDRs) {
    if (!hypothesisModelSDR || !datasetSDRs || datasetSDRs.length === 0) {
      return { modelCodeLength: 0, dataCodeLength: 0, totalMDL: 0 };
    }

    // L(Model) = Kolmogorov Complexity of Model
    const modelCodeLength = BitwiseMDLCompressor.estimateKolmogorovComplexity(hypothesisModelSDR);

    // L(Data | Model) = Sum of Residual Distances (Hamming error bits)
    let dataCodeLength = 0;
    for (const dataSDR of datasetSDRs) {
      const residualDistance = Bitwise.hammingDistance(hypothesisModelSDR.b, dataSDR.b);
      dataCodeLength += residualDistance;
    }

    const totalMDL = modelCodeLength + dataCodeLength;

    return {
      modelCodeLength,
      dataCodeLength,
      totalMDL,
    };
  }

  /**
   * Prunes and consolidates a pool of candidate hypotheses to the optimal Occam's Razor model
   * minimizing Description Length.
   * @param {SDR[]} candidateModels
   * @param {SDR[]} dataset
   * @returns {{ bestModel: SDR, minMDL: number, index: number }}
   */
  static selectOccamModel(candidateModels, dataset) {
    if (!candidateModels || candidateModels.length === 0) {
      return { bestModel: SDR.acquire(), minMDL: Infinity, index: -1 };
    }

    let minMDL = Infinity;
    let bestIndex = 0;

    for (let i = 0; i < candidateModels.length; i++) {
      const { totalMDL } = BitwiseMDLCompressor.evaluateMDL(candidateModels[i], dataset);
      if (totalMDL < minMDL) {
        minMDL = totalMDL;
        bestIndex = i;
      }
    }

    bus.emit("SYS_LOG", {
      type: "MDL",
      msg: `MDL Occam Selection: Evaluated ${candidateModels.length} hypotheses on ${dataset.length} samples. Selected candidate #${bestIndex} (Min MDL: ${minMDL} bits).`,
    });

    return {
      bestModel: candidateModels[bestIndex],
      minMDL,
      index: bestIndex,
    };
  }
}
