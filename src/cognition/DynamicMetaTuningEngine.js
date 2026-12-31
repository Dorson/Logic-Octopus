import { bus } from "../bus.js";
import { SDR } from "../core/structs.js";

/**
 * DynamicMetaTuningEngine
 * 
 * Implements hybrid self-adjusting dynamic meta-parameter optimization across:
 * 1. Learning Rate (η ∈ [0.02, 0.35]): Accelerates consolidation during deep compaction;
 *    clamps to 0.02 under adversarial noise / entropy inflation.
 * 2. Temperature (T ∈ [0.25, 1.25]): Anneals to cool exploitation (T ~ 0.40) during crystallization;
 *    heats to broad thermal exploration (T ~ 0.90) when encountering unexplored epistemic frontiers.
 * 3. Useful Work Threshold (θ ∈ [0.18, 0.52]): Relaxes during exploratory phases to admit novel
 *    hypotheses; tightens under noise to strictly reject spurious claims.
 * 4. Consolidation Sensitivity (γ ∈ [0.35, 0.75]): Tunes multi-scale temporal attractor clustering.
 * 5. Governor IYR Efficiency Target (μ ∈ [0.18, 0.35]): Informs CognitiveGovernor of acceptable yield ratios.
 * 
 * Primary Objective Function:
 * Maximize Epistemic Evidence Gain (ΔE) while maintaining Long-Horizon Shannon Entropy Reduction (ΔH < 0).
 */
export class DynamicMetaTuningEngine {
  constructor(options = {}) {
    this.params = {
      learningRate: options.learningRate !== undefined ? options.learningRate : 0.20,
      temperature: options.temperature !== undefined ? options.temperature : 0.50,
      usefulWorkThreshold: options.usefulWorkThreshold !== undefined ? options.usefulWorkThreshold : 0.25,
      consolidationSensitivity: options.consolidationSensitivity !== undefined ? options.consolidationSensitivity : 0.55,
      iyrEfficiencyTarget: options.iyrEfficiencyTarget !== undefined ? options.iyrEfficiencyTarget : 0.25,
    };

    // Rolling History Window (max 32 entries)
    this.history = [];
    this.maxHistory = 32;

    // Active Cognitive Regime
    this.currentRegime = "INITIALIZING"; // "STRUCTURED_CRYSTALLIZATION" | "NOVEL_FRONTIER" | "ADVERSARIAL_NOISE"
    this.totalAdjustments = 0;
    this.lastAdjustmentTime = Date.now();
  }

  /**
   * Computes the bitwise Shannon entropy of an SDR state vector (in bits).
   * @param {SDR} sdr
   * @returns {number} Entropy in [0.0, 1.0] bits
   */
  static computeSDREntropy(sdr) {
    if (!sdr) return 0.0;
    const ones = sdr.popcount();
    const total = 256;
    if (ones === 0 || ones === total) return 0.0;
    const p1 = ones / total;
    const p0 = 1.0 - p1;
    return -(p1 * Math.log2(p1) + p0 * Math.log2(p0));
  }

  /**
   * Records an epistemic outcome and updates meta-parameters according to the
   * dual evidence gain (ΔE) and entropy reduction (ΔH) objective gradient.
   * 
   * @param {number} evidenceGain In [0.0, 1.0]
   * @param {number} entropyDelta In bits (negative = compaction, positive = inflation)
   * @param {object} [metadata]
   * @returns {object} Updated parameters and regime
   */
  recordStep(evidenceGain, entropyDelta, metadata = {}) {
    // Zero is a valid measured evidence gain. Use the neutral prior only for
    // missing or non-numeric inputs, never for a genuine numeric zero.
    const validGain = Number.isFinite(evidenceGain)
      ? Math.max(0.0, Math.min(1.0, evidenceGain))
      : 0.5;
    const validDelta = Number(entropyDelta) || 0.0;

    this.history.push({
      evidenceGain: validGain,
      entropyDelta: validDelta,
      metadata,
      timestamp: Date.now()
    });

    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    // Compute rolling window statistics (last 5 steps for nimble adaptation)
    const recent = this.history.slice(-5);
    const meanE = recent.reduce((sum, item) => sum + item.evidenceGain, 0) / recent.length;
    const meanH = recent.reduce((sum, item) => sum + item.entropyDelta, 0) / recent.length;

    let targetT = 0.50;
    let targetEta = 0.20;
    let targetTheta = 0.25;
    let targetGamma = 0.55;
    let targetIYR = 0.25;
    let newRegime = this.currentRegime;

    // 1. ADVERSARIAL NOISE / ENTROPY DEGRADATION (meanH > 0.001 bits):
    // Spurious input, contradiction, or noise is inflating entropy.
    // Cognitive immune defense: clamp learning rate to 0.02, elevate work threshold to 0.50,
    // and stabilize temperature.
    if (meanH > 0.001) {
      targetT = 0.50;
      targetEta = 0.02;
      targetTheta = 0.50;
      targetGamma = 0.70;
      targetIYR = 0.32;
      newRegime = "ADVERSARIAL_NOISE";
    }
    // 2. NOVEL FRONTIER / SCHEMA EXHAUSTION (meanE < 0.72):
    // Current schema is yielding diminishing evidence.
    // Thermal excitation: heat temperature toward 0.90 to explore novel analogies,
    // relax useful work threshold to 0.20 to discover new pathways.
    else if (meanE < 0.72 || (this.params.temperature > 0.70 && meanE < 0.88)) {
      targetT = 0.90;
      targetEta = 0.28;
      targetTheta = 0.20;
      targetGamma = 0.45;
      targetIYR = 0.22;
      newRegime = "NOVEL_FRONTIER";
    }
    // 3. STRUCTURED CRYSTALLIZATION (meanE >= 0.72 and meanH <= -0.03 bits):
    // Strong consistent evidence and steep entropy reduction indicate deep structure formation.
    // Simulated annealing: cool temperature to 0.40, boost learning rate to 0.35 to solidify attractors.
    else {
      targetT = 0.40;
      targetEta = 0.35;
      targetTheta = 0.20;
      targetGamma = 0.60;
      targetIYR = 0.26;
      newRegime = "STRUCTURED_CRYSTALLIZATION";
    }

    // Proportional gradient updates with homeostatic bounds
    const alpha = 0.40; // Proportional responsiveness factor
    this.params.temperature = Math.max(0.25, Math.min(1.25, this.params.temperature + (targetT - this.params.temperature) * alpha));
    this.params.learningRate = Math.max(0.02, Math.min(0.35, this.params.learningRate + (targetEta - this.params.learningRate) * alpha));
    this.params.usefulWorkThreshold = Math.max(0.18, Math.min(0.52, this.params.usefulWorkThreshold + (targetTheta - this.params.usefulWorkThreshold) * alpha));
    this.params.consolidationSensitivity = Math.max(0.35, Math.min(0.75, this.params.consolidationSensitivity + (targetGamma - this.params.consolidationSensitivity) * alpha));
    this.params.iyrEfficiencyTarget = Math.max(0.18, Math.min(0.35, this.params.iyrEfficiencyTarget + (targetIYR - this.params.iyrEfficiencyTarget) * alpha));

    const regimeChanged = newRegime !== this.currentRegime;
    this.currentRegime = newRegime;
    this.totalAdjustments++;
    this.lastAdjustmentTime = Date.now();

    // Broadcast adjustment event for reactive telemetry
    bus.emit("DYNAMIC_META_TUNED", {
      regime: this.currentRegime,
      regimeChanged,
      params: { ...this.params },
      metrics: {
        meanEvidenceGain: Number(meanE.toFixed(3)),
        meanEntropyDelta: Number(meanH.toFixed(4)),
        adjustments: this.totalAdjustments
      }
    });

    if (regimeChanged) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[Dynamic Meta-Tuner] Transitioned to regime [${this.currentRegime}]: Temperature=${this.params.temperature.toFixed(2)}, LearningRate=${this.params.learningRate.toFixed(3)}, WorkThreshold=${this.params.usefulWorkThreshold.toFixed(2)}`
      });
    }

    return {
      regime: this.currentRegime,
      params: { ...this.params }
    };
  }

  /**
   * Returns current calibrated meta-parameters.
   */
  getParams() {
    return { ...this.params };
  }

  /**
   * Diagnostic telemetry snapshot.
   */
  getTelemetry() {
    return {
      regime: this.currentRegime,
      params: { ...this.params },
      adjustments: this.totalAdjustments,
      historyLength: this.history.length,
      lastAdjustmentTime: this.lastAdjustmentTime
    };
  }
}
