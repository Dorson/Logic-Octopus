import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

/**
 * AffectiveHomeostasisEngine
 * 
 * Implements Phase 652 of the Cognitive Architecture Roadmap:
 * Continuous Affective Homeostasis & Neuromodulatory Dynamics.
 * 
 * Core Capabilities:
 * 1. Three-Axis Neuromodulatory Regulation:
 *    - Dopamine (DA): Tracks unexpected information gain (Prediction Error = Gain - Expected).
 *      Modulates candidate search radius and exploratory drive.
 *    - Noradrenaline (NA): Tracks surprise, contradiction detection, and situational urgency.
 *      Modulates attention temperature and interrupt responsiveness.
 *    - Serotonin (5-HT): Tracks cumulative verified axioms and epistemic stability.
 *      Dampens impulsive branching and supports patient, deep thought synthesis.
 * 2. Metabolic Energy Budgeting & Fatigue Governance:
 *    - Energy decays dynamically per reasoning step proportional to complexity:
 *      Cost = 2.5 + complexity * 3.0 + NA * 2.0.
 *    - Prevents runaway infinite loops or cognitive burnout by transitioning to
 *      RESTORATIVE_QUIESCENCE (sleep consolidation) when metabolic energy drops below 20%.
 *    - Recharges energy to 100% and resets stress neurochemicals upon quiescence completion.
 */
export class AffectiveHomeostasisEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.dopamine = 0.50;      // 0.0 to 1.0 (Reward & Exploration Drive)
    this.noradrenaline = 0.25; // 0.0 to 1.0 (Alertness & Urgency)
    this.serotonin = 0.70;     // 0.0 to 1.0 (Epistemic Stability & Patience)
    this.metabolicEnergy = 100.0; // 0.0 to 100.0
    this.mode = "ACTIVE_EXPLORATION"; // ACTIVE_EXPLORATION | FOCUSED_REASONING | RESTORATIVE_QUIESCENCE
    this.quiescenceCyclesCount = 0;
    this.stepCount = 0;
  }

  /**
   * Advances one cycle of affective homeostasis following a thought step or sensory update.
   * 
   * @param {object} params
   * @param {number} [params.informationGain=0.3] Observed empirical evidence gain
   * @param {number} [params.expectedGain=0.3] Pre-thought predicted information gain
   * @param {boolean} [params.contradictionDetected=false] Whether an adversarial contradiction was detected
   * @param {number} [params.stepComplexity=0.5] Complexity/depth of the reasoning step
   * @returns {{ dopamine: number, noradrenaline: number, serotonin: number, metabolicEnergy: number, mode: string, searchRadiusMultiplier: number }}
   */
  stepCycle(params = {}) {
    const t0 = performance.now();
    this.stepCount++;

    const infoGain = params.informationGain !== undefined ? params.informationGain : 0.35;
    const expectedGain = params.expectedGain !== undefined ? params.expectedGain : 0.30;
    const contradictionDetected = Boolean(params.contradictionDetected);
    const stepComplexity = params.stepComplexity !== undefined ? params.stepComplexity : 0.5;

    const predictionError = infoGain - expectedGain;

    // 1. Dopamine Dynamics
    if (predictionError > 0) {
      this.dopamine = Math.min(1.0, this.dopamine + predictionError * 0.40);
    } else {
      this.dopamine = Math.max(0.10, this.dopamine - Math.abs(predictionError) * 0.20);
    }

    // 2. Noradrenaline Dynamics
    if (contradictionDetected) {
      this.noradrenaline = Math.min(1.0, this.noradrenaline + 0.45);
    } else {
      this.noradrenaline = Math.max(0.10, this.noradrenaline * 0.90);
    }

    // 3. Serotonin Dynamics
    if (infoGain > 0.40 && !contradictionDetected) {
      this.serotonin = Math.min(1.0, this.serotonin + 0.05);
    } else if (contradictionDetected) {
      this.serotonin = Math.max(0.20, this.serotonin - 0.10);
    }

    // 4. Metabolic Energy Decay
    const energyCost = 2.5 + stepComplexity * 3.0 + this.noradrenaline * 2.0;
    this.metabolicEnergy = Math.max(0.0, this.metabolicEnergy - energyCost);

    // 5. Mode Transitions & Quiescence Evaluation
    if (this.metabolicEnergy < 20.0) {
      this.mode = "RESTORATIVE_QUIESCENCE";
      this.triggerRestorativeQuiescence();
    } else if (this.noradrenaline > 0.60) {
      this.mode = "FOCUSED_REASONING";
    } else {
      this.mode = "ACTIVE_EXPLORATION";
    }

    // 6. Search Radius Modulation
    const searchRadiusMultiplier = Number(
      ((this.dopamine * 1.5 + (1.0 - this.noradrenaline) * 0.5) * (this.metabolicEnergy / 100.0)).toFixed(2)
    );

    const latencyMs = Number((performance.now() - t0).toFixed(3));

    const telemetry = {
      dopamine: Number(this.dopamine.toFixed(2)),
      noradrenaline: Number(this.noradrenaline.toFixed(2)),
      serotonin: Number(this.serotonin.toFixed(2)),
      metabolicEnergy: Number(this.metabolicEnergy.toFixed(1)),
      mode: this.mode,
      searchRadiusMultiplier,
      latencyMs
    };

    bus.emit("HOMEOSTASIS_STEP_UPDATED", telemetry);

    return telemetry;
  }

  /**
   * Triggers an autonomous restorative sleep and compaction cycle.
   */
  triggerRestorativeQuiescence() {
    this.quiescenceCyclesCount++;
    const priorEnergy = this.metabolicEnergy;
    this.metabolicEnergy = 100.0;
    this.noradrenaline = 0.20;
    this.serotonin = Math.min(1.0, this.serotonin + 0.15);
    this.dopamine = 0.55;
    this.mode = "ACTIVE_EXPLORATION";

    ThoughtLogger.log(
      "REST_QUIESCENCE",
      `[Restorative Quiescence] Metabolic exhaustion prevented. Energy recharged (+${(100.0 - priorEnergy).toFixed(1)} ➔ 100%). Serotonin stabilized to ${this.serotonin.toFixed(2)}.`,
      "wisdom"
    );

    bus.emit("HOMEOSTASIS_QUIESCENCE_TRIGGERED", {
      rechargedEnergy: 100.0,
      priorEnergy,
      quiescenceCyclesCount: this.quiescenceCyclesCount
    });

    return {
      recharged: true,
      energy: 100.0
    };
  }

  /**
   * Returns current exploration search multiplier for AutonomousThoughtSelector.
   */
  getSearchRadiusMultiplier() {
    return Math.max(0.2, (this.dopamine * 1.5 + (1.0 - this.noradrenaline) * 0.5) * (this.metabolicEnergy / 100.0));
  }

  getTelemetry() {
    return {
      dopamine: Number(this.dopamine.toFixed(2)),
      noradrenaline: Number(this.noradrenaline.toFixed(2)),
      serotonin: Number(this.serotonin.toFixed(2)),
      metabolicEnergy: Number(this.metabolicEnergy.toFixed(1)),
      mode: this.mode,
      searchRadiusMultiplier: Number(this.getSearchRadiusMultiplier().toFixed(2)),
      quiescenceCyclesCount: this.quiescenceCyclesCount,
      stepCount: this.stepCount
    };
  }
}

export const affectiveHomeostasisEngine = new AffectiveHomeostasisEngine();
