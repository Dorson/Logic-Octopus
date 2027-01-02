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
const MIN_NO_PROGRESS_CYCLES_BEFORE_BACKOFF = 2;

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
    this.baseRestorativeQuiescenceDurationMs = 10_000;
    this.maxRestorativeQuiescenceDurationMs = 80_000;
    this.restorativeQuiescenceDurationMs = this.baseRestorativeQuiescenceDurationMs;
    // Operational scheduling state only. It never changes evidence, wisdom or truth labels.
    this.consecutiveNoProgressCycles = 0;
    this.unproductiveRestPeriods = 0;
    this.restorativeQuiescenceStartedAt = null;
    this.restorativeQuiescenceUntil = null;
  }

  /**
   * Advances one cycle of affective homeostasis following a thought step or sensory update.
   * 
   * @param {object} params
   * @param {number} [params.informationGain=0.3] Observed empirical evidence gain
   * @param {number} [params.expectedGain=0.3] Pre-thought predicted information gain
   * @param {boolean} [params.contradictionDetected=false] Whether an authenticated contradiction was detected
   * @param {boolean} [params.evidenceValidated] Whether the selector accepted a ledger-authenticated evidence receipt
   * @param {boolean} [params.noProgress] Whether this was both low-relevance and repetitive without validated evidence
   * @param {boolean} [params.trustedWake] Whether a ledger-backed user task is explicitly waking the agent
   * @param {number} [params.stepComplexity=0.5] Complexity/depth of the reasoning step
   * @returns {{ dopamine: number, noradrenaline: number, serotonin: number, metabolicEnergy: number, mode: string, searchRadiusMultiplier: number }}
   */
  stepCycle(params = {}) {
    const now = Number.isFinite(params.now) ? params.now : Date.now();
    const trustedWake = params.trustedWake === true;
    const evidenceValidated = params.evidenceValidated === true;
    if (this.mode === "RESTORATIVE_QUIESCENCE") {
      const completed = this.completeRestorativeQuiescence(now, {
        force: trustedWake,
        wakeReason: trustedWake ? "TRUSTED_USER_TASK" : null,
      });
      if (!completed) return this.getTelemetry();
    }

    if (trustedWake || evidenceValidated || params.noProgress === false) {
      this.resetNoProgressBackoff();
    } else if (params.noProgress === true) {
      this.consecutiveNoProgressCycles++;
    }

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
      this.triggerRestorativeQuiescence(now);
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
      consecutiveNoProgressCycles: this.consecutiveNoProgressCycles,
      unproductiveRestPeriods: this.unproductiveRestPeriods,
      restorativeQuiescenceDurationMs: this.restorativeQuiescenceDurationMs,
      latencyMs
    };

    bus.emit("HOMEOSTASIS_STEP_UPDATED", telemetry);

    return telemetry;
  }

  /**
   * Begins a bounded restorative interval. Energy and mode remain depleted after
   * this method returns so the selector can observe and honor the pause.
   */
  triggerRestorativeQuiescence(now = Date.now()) {
    if (this.mode === "RESTORATIVE_QUIESCENCE" &&
        Number.isFinite(this.restorativeQuiescenceUntil) &&
        now < this.restorativeQuiescenceUntil) {
      return {
        recharged: false,
        resting: true,
        energy: this.metabolicEnergy,
        remainingMs: this.restorativeQuiescenceUntil - now,
      };
    }

    this.quiescenceCyclesCount++;
    const priorEnergy = this.metabolicEnergy;
    if (this.consecutiveNoProgressCycles >= MIN_NO_PROGRESS_CYCLES_BEFORE_BACKOFF) {
      this.unproductiveRestPeriods++;
    } else {
      this.unproductiveRestPeriods = 0;
    }
    const backoffExponent = Math.max(0, this.unproductiveRestPeriods - 1);
    this.restorativeQuiescenceDurationMs = Math.min(
      this.maxRestorativeQuiescenceDurationMs,
      this.baseRestorativeQuiescenceDurationMs * (2 ** backoffExponent)
    );
    this.mode = "RESTORATIVE_QUIESCENCE";
    this.restorativeQuiescenceStartedAt = now;
    this.restorativeQuiescenceUntil = now + this.restorativeQuiescenceDurationMs;

    ThoughtLogger.log(
      "REST_QUIESCENCE",
      `[Restorative Quiescence] Metabolic budget depleted to ${priorEnergy.toFixed(1)}%. Autonomous inquiry selection paused for ${this.restorativeQuiescenceDurationMs}ms.`,
      "wisdom"
    );

    bus.emit("HOMEOSTASIS_QUIESCENCE_TRIGGERED", {
      priorEnergy,
      restorativeQuiescenceStartedAt: this.restorativeQuiescenceStartedAt,
      restorativeQuiescenceUntil: this.restorativeQuiescenceUntil,
      restorativeQuiescenceDurationMs: this.restorativeQuiescenceDurationMs,
      quiescenceCyclesCount: this.quiescenceCyclesCount,
    });

    return {
      recharged: false,
      resting: true,
      energy: this.metabolicEnergy,
      remainingMs: this.restorativeQuiescenceDurationMs,
    };
  }

  /**
   * Completes an elapsed restorative interval. A trusted active user task may
   * explicitly wake the agent before the cooldown expires.
   */
  completeRestorativeQuiescence(now = Date.now(), { force = false, wakeReason = null } = {}) {
    if (this.mode !== "RESTORATIVE_QUIESCENCE") return false;
    if (!force && (!Number.isFinite(this.restorativeQuiescenceUntil) || now < this.restorativeQuiescenceUntil)) {
      return false;
    }
    if (force && wakeReason === "TRUSTED_USER_TASK") this.resetNoProgressBackoff();

    const priorEnergy = this.metabolicEnergy;
    this.metabolicEnergy = 100.0;
    this.noradrenaline = 0.20;
    this.serotonin = Math.min(1.0, this.serotonin + 0.15);
    this.dopamine = 0.55;
    this.mode = "ACTIVE_EXPLORATION";
    this.restorativeQuiescenceUntil = null;
    this.restorativeQuiescenceStartedAt = null;

    ThoughtLogger.log(
      "REST_QUIESCENCE",
      `[Restorative Quiescence Complete] Energy restored from ${priorEnergy.toFixed(1)}% to 100%. Serotonin stabilized to ${this.serotonin.toFixed(2)}.`,
      "wisdom"
    );

    bus.emit("HOMEOSTASIS_QUIESCENCE_COMPLETED", {
      priorEnergy,
      restoredEnergy: 100.0,
      wakeReason: force ? (wakeReason || "EXPLICIT_WAKE") : "COOLDOWN_ELAPSED",
      quiescenceCyclesCount: this.quiescenceCyclesCount,
    });

    return true;
  }

  /**
   * Clears only operational no-progress scheduling state after authenticated evidence
   * or a ledger-backed user-task wake. This never changes epistemic counters.
   */
  resetNoProgressBackoff() {
    this.consecutiveNoProgressCycles = 0;
    this.unproductiveRestPeriods = 0;
    this.restorativeQuiescenceDurationMs = this.baseRestorativeQuiescenceDurationMs;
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
      stepCount: this.stepCount,
      restorativeQuiescenceStartedAt: this.restorativeQuiescenceStartedAt,
      restorativeQuiescenceUntil: this.restorativeQuiescenceUntil,
      restorativeQuiescenceDurationMs: this.restorativeQuiescenceDurationMs,
      consecutiveNoProgressCycles: this.consecutiveNoProgressCycles,
      unproductiveRestPeriods: this.unproductiveRestPeriods,
      restorativeQuiescenceRemainingMs: this.mode === "RESTORATIVE_QUIESCENCE" &&
        Number.isFinite(this.restorativeQuiescenceUntil)
        ? Math.max(0, this.restorativeQuiescenceUntil - Date.now())
        : 0
    };
  }
}

export const affectiveHomeostasisEngine = new AffectiveHomeostasisEngine();
