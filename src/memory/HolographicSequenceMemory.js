import { SDR } from "../structs.js";
import { Bitwise } from "../utils.js";
import { BitwiseHRR } from "./BitwiseHRR.js";
import { SparseDistributedMemory } from "./SparseDistributedMemory.js";

export class HolographicSequenceMemory {
  constructor(size = 1024) {
    this.sdm = new SparseDistributedMemory(size);
    this.foldingBuffer = [];
    this.maxFoldingDepth = 8;
  }

  /**
   * Learns a transition from context to next state.
   * Also folds the recent history into a holographic superposition.
   */
  learn(contextSDR, nextSDR) {
    if (!contextSDR || !nextSDR) return;

    // 1. Standard first-order learning (O(1) context)
    this.sdm.write(contextSDR, nextSDR);

    // 2. Holographic Folding (Higher-order context)
    // Maintain a sliding window of recent contexts (cloned to prevent dangling referenced memory corruptions)
    this.foldingBuffer.push(contextSDR.clone());
    if (this.foldingBuffer.length > this.maxFoldingDepth) {
      const evicted = this.foldingBuffer.shift();
      if (evicted) SDR.release(evicted);
    }

    if (this.foldingBuffer.length > 1) {
      // Fold the entire history into a single representation
      const foldedSequence = this.fold(this.foldingBuffer);
      // Store the association: FoldedHistory -> NextState
      this.sdm.write(foldedSequence, nextSDR);
      SDR.release(foldedSequence); // Release fold-acquired temporary SDR
    }
  }

  /**
   * Folds an array of SDRs into a single holographic representation.
   * ROI: Higher holographic capacity by using disruptive non-linear bit swizzling and majority gating.
   */
  fold(sdrs) {
    const n = sdrs.length;
    if (n === 0) return SDR.acquire();
    if (n === 1) return sdrs[0].clone();

    // Bind SDRs to their positions first
    const shiftedSdrs = sdrs.map((sdr, i) => {
      const pos = n - 1 - i;
      const shifted = SDR.acquire();

      // Synergistic Intelligence Application: Bitwise Rotary Position Embedding (RoPE)
      // Provides exponentially better sequential separation metrics compared to basic linear circular shifts.
      Bitwise.bitwiseRoPE(sdr.b, pos + 1, shifted.b);

      return shifted;
    });

    // Use bit-parallel addition + K-winners to perfectly preserve dimensional sparsity
    let folded = SDR.superposeSparsify(shiftedSdrs, 24);

    // Cleanup intermediate shifted SDRs
    shiftedSdrs.forEach((s) => SDR.release(s));

    return folded;
  }

  predict(contextSDR) {
    if (!contextSDR) return SDR.acquire();

    // 1. First-order prediction (Markovian)
    const p1 = this.sdm.read(contextSDR);
    const pop1 = p1.popcount();

    // 2. Higher-order prediction (Sequence-aware)
    if (this.foldingBuffer.length > 0) {
      // Construct the current history including the new context
      const currentHistory = [...this.foldingBuffer, contextSDR];
      if (currentHistory.length > this.maxFoldingDepth) currentHistory.shift();

      const foldedHistory = this.fold(currentHistory);
      const p2 = this.sdm.read(foldedHistory);
      const pop2 = p2.popcount();
      SDR.release(foldedHistory);

      // Signal-to-Noise Ratio (SNR) Precision Gating:
      // Combine Markovian (p1) and Higher-order sequence context (p2) only on strong structural resonance
      if (pop2 >= 8 && pop1 >= 8) {
        const overlap = Bitwise.popcountAnd(p1.b, p2.b);
        const minResonance = Math.max(14, Math.floor(Math.min(pop1, pop2) * 0.72));
        if (overlap >= minResonance) {
          // Higher-order history strongly confirms first-order prediction: reinforce shared signal bits
          const consensus = SDR.superposeSparsify([p1, p2], 24);
          p1.copyFrom(consensus);
          SDR.release(consensus);
        } else if (pop1 < 12 && pop2 > pop1) {
          p1.copyFrom(p2);
        }
        // Otherwise preserve clean Markovian p1 when higher-order foldingBuffer does not match current context
      } else if (pop2 > pop1) {
        // High-order history has stronger signal than Markovian context
        p1.copyFrom(p2);
      }

      SDR.release(p2);
      return p1;
    }

    return p1;
  }

  /**
   * Multi-Step Forward Beam Projection:
   * Predicts top-K candidate trajectories K steps into the future.
   * @param {SDR} contextSDR Initial starting context
   * @param {number} steps Horizon steps ahead (default 3)
   * @returns {SDR[]} Projected trajectory states
   */
  predictTrajectory(contextSDR, steps = 3) {
    if (!contextSDR || steps <= 0) return [];
    const trajectory = [];
    let currentCtx = contextSDR.clone();

    for (let s = 0; s < steps; s++) {
      const nextPred = this.predict(currentCtx);
      if (!nextPred || nextPred.popcount() < 4) {
        if (nextPred) SDR.release(nextPred);
        break;
      }
      trajectory.push(nextPred.clone());
      SDR.release(currentCtx);
      currentCtx = nextPred;
    }

    SDR.release(currentCtx);
    return trajectory;
  }

  /**
   * Anticipatory Predictive Depolarization:
   * Predicts the next anticipated SDR state given an explicit history context array.
   * @param {SDR[]} history Contextual sequence SDRs
   * @returns {SDR} Anticipated prediction SDR (caller must release)
   */
  anticipateNext(history) {
    if (!history || history.length === 0) return SDR.acquire();

    // 1. Higher-order contextual prediction if history >= 2
    if (history.length >= 2) {
      const bounded = history.slice(-this.maxFoldingDepth);
      const folded = this.fold(bounded);
      const pContext = this.sdm.read(folded);
      SDR.release(folded);
      if (pContext.popcount() >= 8) {
        return pContext;
      }
      SDR.release(pContext);
    }

    // 2. Markovian fallback from last SDR
    const last = history[history.length - 1];
    return this.sdm.read(last);
  }

  /**
   * Computes normalized SDR Jaccard surprise distance: 1 - (|A ∩ P| / |A ∪ P|).
   * @param {SDR} actual Observed SDR
   * @param {SDR} predicted Anticipated SDR
   * @returns {number} Surprise distance in [0.0, 1.0]
   */
  computeSurprise(actual, predicted) {
    if (!actual || !predicted || predicted.popcount() === 0) return 1.0;
    const overlap = Bitwise.popcountAnd(actual.b, predicted.b);
    const union = Bitwise.popcountOr(actual.b, predicted.b);
    if (union === 0) return 1.0;
    return Math.max(0.0, Math.min(1.0, 1.0 - (overlap / union)));
  }

  /**
   * Evaluates a sequence of concept SDRs using HTM predictive anticipation
   * and Bayesian log-odds gating.
   * @param {SDR[]} sequenceSDRs Sequential SDR chain
   * @returns {{ admitted: boolean, logOdds: number, meanSurprise: number, maxSurprise: number, minStepLogOdds: number, confidence: number }}
   */
  evaluateSequence(sequenceSDRs) {
    if (!sequenceSDRs || sequenceSDRs.length < 2) {
      return {
        admitted: true,
        logOdds: 0.0,
        meanSurprise: 0.5,
        maxSurprise: 0.5,
        minStepLogOdds: 0.0,
        confidence: 0.5
      };
    }

    let totalLogOdds = 0.0;
    let minStepLogOdds = Infinity;
    let maxSurprise = 0.0;
    let totalSurprise = 0.0;
    const history = [];
    const steps = sequenceSDRs.length - 1;
    const theta = 0.35;

    for (let i = 0; i < steps; i++) {
      history.push(sequenceSDRs[i]);
      const actualNext = sequenceSDRs[i + 1];

      const predicted = this.anticipateNext(history);
      let sim = 0.0;
      let surprise = 1.0;

      if (predicted && predicted.popcount() > 0) {
        const overlap = Bitwise.popcountAnd(actualNext.b, predicted.b);
        const union = Bitwise.popcountOr(actualNext.b, predicted.b);
        sim = union > 0 ? overlap / union : 0.0;
        surprise = 1.0 - sim;
        SDR.release(predicted);
      } else if (predicted) {
        SDR.release(predicted);
      }

      totalSurprise += surprise;
      maxSurprise = Math.max(maxSurprise, surprise);

      // Bayesian log-odds likelihood ratio
      let stepLogOdds = 0.0;
      if (sim > theta) {
        stepLogOdds = Math.log(sim / theta) * 4.0;
      } else {
        stepLogOdds = -Math.log(theta / Math.max(0.02, sim)) * 4.0;
      }
      totalLogOdds += stepLogOdds;
      minStepLogOdds = Math.min(minStepLogOdds, stepLogOdds);
    }

    const meanSurprise = totalSurprise / steps;
    const admitted = totalLogOdds >= 0.0 && minStepLogOdds >= -1.0 && maxSurprise < 0.50 && meanSurprise < 0.40;
    const confidence = 1.0 / (1.0 + Math.exp(-Math.max(-20, Math.min(20, totalLogOdds))));

    return {
      admitted,
      logOdds: totalLogOdds,
      meanSurprise,
      maxSurprise,
      minStepLogOdds,
      confidence
    };
  }

  decay() {
    this.sdm.normalize();
  }

  clear() {
    this.sdm.counters.fill(0);
    for (const sdr of this.foldingBuffer) {
      SDR.release(sdr);
    }
    this.foldingBuffer = [];
  }

  destroy() {
    this.clear();
    if (this.sdm && typeof this.sdm.destroy === "function") {
      this.sdm.destroy();
    }
  }
}
