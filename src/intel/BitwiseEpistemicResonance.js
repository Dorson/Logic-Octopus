import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseEpistemicResonance
 * Computes high-speed spectral phase entropy and semantic resonance across SDR hyperdimensional bit arrays.
 * Measures constructive bitwise interference between cognitive context and incoming propositions in O(1) time.
 * Detects semantic phase shifts and cognitive dissonance spikes without floating-point matrix operations.
 */
export class BitwiseEpistemicResonance {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.resonanceHistory = [];
  }

  /**
   * Evaluates bitwise epistemic resonance between a context SDR and a target proposition SDR.
   * @param {SDR} contextSDR Active cognitive context SDR
   * @param {SDR} propositionSDR Target input proposition SDR
   * @param {Object} [options] Optional labels and graph
   * @returns {Object} { resonanceScore, phaseEntropy, dissonanceRatio, isResonant, resonanceSentence }
   */
  evaluateResonance(contextSDR, propositionSDR, options = {}) {
    if (!contextSDR || !propositionSDR) {
      return { resonanceScore: 0, phaseEntropy: 1.0, dissonanceRatio: 0, isResonant: false, resonanceSentence: null };
    }

    const bufC = contextSDR.b;
    const bufP = propositionSDR.b;

    // 1-3. Fused SWAR Parallel Evaluation (AND, XOR, OR popcounts in a single pass)
    const vP = Bitwise.vectorPopcounts256(bufC, 0, bufP, 0);
    const intersectPop = vP.intersect;
    const xorPop = vP.ham;
    const unionPop = vP.union;

    // Resonance score: Constructive bits divided by total active bit union
    const resonanceScore = unionPop > 0 ? intersectPop / unionPop : 0;
    const dissonanceRatio = unionPop > 0 ? xorPop / unionPop : 0;

    // 4. Calculate Phase Entropy across 8 32-bit word popcounts
    let totalBits = 0;
    const wordPops = new Uint8Array(8);
    for (let w = 0; w < 8; w++) {
      let x = (bufC[w] & bufP[w]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      const wp = (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
      wordPops[w] = wp;
      totalBits += wp;
    }

    let phaseEntropy = 0;
    if (totalBits > 0) {
      for (let w = 0; w < 8; w++) {
        if (wordPops[w] > 0) {
          const p = wordPops[w] / totalBits;
          phaseEntropy -= p * Math.log2(p);
        }
      }
      phaseEntropy /= 3.0; // Normalize by max 8-bin entropy log2(8)=3
    } else {
      phaseEntropy = 1.0;
    }

    const isResonant = resonanceScore > 0.25 && dissonanceRatio < 0.75;
    const propLbl = options.propositionLabel || "proposition";
    const ctxLbl = options.contextLabel || "context";

    const resonanceSentence = isResonant
      ? `Epistemic resonance verified: Proposition "${propLbl}" exhibits strong constructive interference with active context "${ctxLbl}" (Resonance: ${(resonanceScore * 100).toFixed(1)}%, Phase Entropy: ${phaseEntropy.toFixed(2)}).`
      : `Epistemic dissonance detected: Proposition "${propLbl}" conflicts with active context "${ctxLbl}" (Dissonance Ratio: ${(dissonanceRatio * 100).toFixed(1)}%).`;

    const graph = options.graph || this.orchestrator?.agent?.graph || this.orchestrator?.graph;
    if (isResonant && graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        resonanceSentence,
        graph,
        { blf: resonanceScore, epistemicResonance: true }
      );
    }

    const report = {
      resonanceScore,
      phaseEntropy,
      dissonanceRatio,
      isResonant,
      intersectBits: intersectPop,
      xorBits: xorPop,
      resonanceSentence,
    };

    this.resonanceHistory.push(report);
    if (this.resonanceHistory.length > 50) this.resonanceHistory.shift();

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Bitwise Epistemic Resonance Evaluated: Score=${resonanceScore.toFixed(3)}, Entropy=${phaseEntropy.toFixed(3)}, Resonant=${isResonant}`,
    });

    return report;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.resonanceHistory = [];
    this.orchestrator = null;
  }
}
