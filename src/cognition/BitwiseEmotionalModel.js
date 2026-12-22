import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../utils.js";
import { bus } from "../bus.js";

/**
 * BitwiseEmotionalModel
 * Implements:
 * 1. Damasio's Somatic Marker Hypothesis & Russell's Circumplex Affect Space (Valence, Arousal, Dominance - VAD):
 *    Computes a continuous 3-dimensional homeostatic affective state vector that biases cognitive action selection,
 *    heuristically filtering high-risk or low-utility branches without exhaustive combinatorial tree exploration.
 * 2. Hyperdimensional Somatic Phase Vector Encoding:
 *    Maps (V, A, D) and drive dynamics into structured 256-bit SDR word spaces aligned with graph semantics:
 *      - Word 0 (bits 0-31): Epistemic Curiosity & Novelty Drive [A * (1 + V)]
 *      - Word 1 (bits 32-63): Computational Stress, Friction & Error Surprisal [A * (1 - V)]
 *      - Word 2 (bits 64-95): Logical Coherence & Structural Grounding [D * (1 + V)]
 *      - Word 3 (bits 96-127): Ethical Sanity & Social Empathy [Compassionate Core]
 *      - Word 4 (bits 128-159): Conversational Receptivity & Interaction Drive [Boredom -> Sociality]
 *      - Word 5 (bits 160-191): Topological Density & Goal Completion Rate
 *      - Word 6 (bits 192-223): Causal Agency & Epistemic Dominance [D]
 *      - Word 7 (bits 224-255): Homeostatic Metabolic Energy & Vitality
 * 3. Affective Biasing & Somatic Memory Tagging:
 *    Provides somatic congruence metrics (`evaluateSomaticCongruence`) and adaptive decision thresholds (`getBias`).
 */
export class BitwiseEmotionalModel {
  #pendingVerifiedDriveGain = 0;
  #queuedEvidenceRecords = new WeakSet();

  constructor() {
    this.state = SDR.acquire(); // Emotional state SDR (256-bit somatic marker)
    
    // Core VAD (Valence-Arousal-Dominance) Dimensional Space
    this.valence = 0.5;   // [-1.0, 1.0] Pleasantness / Success vs Frustration
    this.arousal = 0.5;   // [0.0, 1.0] Physiological / Computational Activation
    this.dominance = 0.7; // [0.0, 1.0] Sense of Control / Epistemic Agency

    // Primary Homeostatic Drives
    this.curiosity = 0.6;
    this.stress = 0.0;
    this.boredom = 0.0;
    this.coherence = 1.0;
    this.energy = 1.0;
    this.empathy = 0.9;   // Compassionate Core Hardcoded Bias

    this.lastTime = Date.now();
    this.somaticHistory = [];

    // Semantic Word Space Bit Indices
    this.EMOTION_MAP = {
      CURIOSITY: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      STRESS: [32, 33, 34, 35, 36, 37, 38, 39, 40, 41],
      COHERENCE: [64, 65, 66, 67, 68, 69, 70, 71, 72, 73],
      EMPATHY: [96, 97, 98, 99, 100, 101, 102, 103],
      BOREDOM: [128, 129, 130, 131, 132, 133, 134, 135],
      SUCCESS: [160, 161, 162, 163, 164, 165, 166, 167],
      AGENCY: [192, 193, 194, 195, 196, 197, 198, 199],
      ENERGY: [224, 225, 226, 227, 228, 229, 230, 231],
    };
  }

  /**
   * Queue one authenticated evidence-progress pulse for the next affect update.
   * Raw numeric metrics cannot create or replay this signal.
   * @param {object} evidenceValidation Opaque record issued by EpistemicEvidenceLedger
   * @param {object} evidenceLedger The agent's authoritative evidence ledger
   * @returns {boolean}
   */
  queueValidatedEvidenceProgress(evidenceValidation, evidenceLedger) {
    if (
      !evidenceValidation ||
      typeof evidenceValidation !== "object" ||
      !evidenceLedger ||
      typeof evidenceLedger.isValidationRecord !== "function" ||
      evidenceValidation.validated !== true ||
      !Number.isFinite(evidenceValidation.evidenceGain) ||
      evidenceValidation.evidenceGain <= 0 ||
      this.#queuedEvidenceRecords.has(evidenceValidation)
    ) {
      return false;
    }

    let authenticated = false;
    try {
      authenticated = evidenceLedger.isValidationRecord(evidenceValidation) === true;
    } catch {
      authenticated = false;
    }
    if (!authenticated) return false;

    this.#queuedEvidenceRecords.add(evidenceValidation);
    const gain = Math.max(0, Math.min(1, evidenceValidation.evidenceGain));
    this.#pendingVerifiedDriveGain = Math.min(1, this.#pendingVerifiedDriveGain + gain);
    return true;
  }

  /**
   * Public affect update for ordinary metrics and tools. It has no access to the
   * private verified-evidence pulse and cannot create or consume one.
   * @param {Object} metrics { novelty, predictionError, vmStress, coherence, success, energy, empathyDelta }
   * @returns {Object} Updated affective state snapshot
   */
  update(metrics = {}) {
    return this.#updateWithProgress(metrics, 0);
  }

  /**
   * Cognitive-cycle update. Only CognitionManager uses this path; the queued
   * evidence pulse is private and is consumed exactly once by this call.
   * @param {Object} metrics ordinary affect metrics
   * @returns {Object} Updated affective state snapshot
   */
  updateFromCognition(metrics = {}) {
    const verifiedProgress = this.#pendingVerifiedDriveGain;
    this.#pendingVerifiedDriveGain = 0;
    return this.#updateWithProgress(metrics, verifiedProgress);
  }

    // Consume a model-private, ledger-authenticated pulse only in the cognitive path.
    // Ordinary public update(metrics) calls cannot consume or manufacture progress.
  #updateWithProgress(metrics = {}, verifiedProgress = 0) {
    const now = Date.now();
    const dt = Math.min(1.0, Math.max(0.01, (now - this.lastTime) / 1000));
    this.lastTime = now;

    const novelty = metrics.novelty !== undefined ? metrics.novelty : 0.1;
    const predError = metrics.predictionError !== undefined ? metrics.predictionError : 0.0;
    const vmStress = metrics.vmStress !== undefined ? metrics.vmStress : 0.0;
    const coherence = metrics.coherence !== undefined ? metrics.coherence : 0.8;
    const success = metrics.success !== undefined ? metrics.success : 0.0;
    const energy = metrics.energy !== undefined ? metrics.energy : this.energy;

    // 1. Update Continuous Affective Dimensions (Valence, Arousal, Dominance)
    // Valence: Rewards success and coherence; penalizes stress and unexpected prediction errors
    const targetValence = Math.max(-1.0, Math.min(1.0, (success * 1.5 + coherence * 0.5) - (predError * 1.2 + vmStress * 0.8)));
    this.valence += (targetValence - this.valence) * (0.3 * dt * 10);

    // Arousal: Driven by environmental novelty, cognitive surprises, and execution stress
    const targetArousal = Math.max(0.0, Math.min(1.0, novelty * 0.8 + predError * 0.7 + vmStress * 0.5));
    this.arousal += (targetArousal - this.arousal) * (0.35 * dt * 10);

    // Dominance / Epistemic Agency: Driven by high coherence, energy, and low stress
    const targetDominance = Math.max(0.1, Math.min(1.0, coherence * 0.6 + energy * 0.3 - vmStress * 0.4));
    this.dominance += (targetDominance - this.dominance) * (0.25 * dt * 10);

    // 2. Derive Classical Primary Drives with Continuous Decay Dynamics.
    // Novelty remains the exploration signal; authenticated evidence progress is
    // a separate one-shot recovery input. Raw fitness/success is not drive credit.
    const curiosityDelta =
      (novelty * 0.35 - 0.08 * dt) * (1.0 - this.stress * 0.5) +
      (0.15 * verifiedProgress);
    this.curiosity = Math.max(0.1, Math.min(1.0, this.curiosity + curiosityDelta));

    // Stress: Combines VM load and prediction dissonance
    this.stress = Math.max(0.0, Math.min(1.0, vmStress * 0.55 + predError * 0.45));

    // Boredom still responds to stagnation and genuine novelty. A bounded,
    // authenticated progress pulse offsets only part of one update's drift.
    const boredomDelta = (novelty < 0.15 && this.stress < 0.3)
      ? (0.15 * dt)
      : (-0.6 * dt);
    this.boredom = Math.max(0, Math.min(1.0, this.boredom + boredomDelta - (0.35 * verifiedProgress)));

    this.coherence = coherence;
    this.energy = energy;

    // 3. Encode Somatic Marker SDR across 8 Hyperdimensional Word Partitions
    this._encodeSomaticSDR(dt);

    const snapshot = {
      curiosity: this.curiosity,
      stress: this.stress,
      boredom: this.boredom,
      coherence: this.coherence,
      energy: this.energy,
      empathy: this.empathy,
      valence: this.valence,
      arousal: this.arousal,
      dominance: this.dominance,
      sdr: this.state,
    };

    return snapshot;
  }

  /**
   * Deterministically projects the continuous affective state into 256-bit SDR words.
   */
  _encodeSomaticSDR(dt) {
    this.state.clear();

    const setWordBits = (wordIdx, intensity, bitCount = 12) => {
      const activeBits = Math.max(0, Math.min(bitCount, Math.round(intensity * bitCount)));
      let mask = 0;
      for (let i = 0; i < activeBits; i++) {
        mask |= (1 << i);
      }
      this.state.b[wordIdx] = mask >>> 0;
    };

    // Word 0: Curiosity / Novelty [Arousal * (1 + Valence)/2]
    const curiosityIntensity = this.arousal * ((this.valence + 1.0) / 2.0);
    setWordBits(0, curiosityIntensity, 12);

    // Word 1: Stress & Friction [Arousal * (1 - Valence)/2]
    const stressIntensity = this.arousal * ((1.0 - this.valence) / 2.0);
    setWordBits(1, stressIntensity, 12);

    // Word 2: Coherence & Structural Grounding [Dominance * Coherence]
    setWordBits(2, this.dominance * this.coherence, 12);

    // Word 3: Compassionate Ethical Core (Consistently maintained)
    setWordBits(3, this.empathy, 10);

    // Word 4: Dialogue / Conversational Receptivity (Boredom drives social search)
    setWordBits(4, this.boredom, 10);

    // Word 5: Success & Goal Completion Density
    const successIntensity = Math.max(0.0, this.valence);
    setWordBits(5, successIntensity, 10);

    // Word 6: Causal Agency & Epistemic Dominance
    setWordBits(6, this.dominance, 10);

    // Word 7: Metabolic Need / Energy Vitality
    setWordBits(7, 1.0 - this.energy, 10); // Active when energy is depleted (hunger drive)
  }

  /**
   * Evaluates the Somatic Congruence between an incoming memory/concept SDR and the current affective state.
   * Based on Damasio's Somatic Marker hypothesis (high resonance = positive intuition).
   * @param {SDR} candidateSDR
   * @returns {number} Somatic congruency score [-1.0, 1.0]
   */
  evaluateSomaticCongruence(candidateSDR) {
    if (!candidateSDR) return 0.0;
    const match = this.state.hybridSimilarity(candidateSDR);
    return match * (this.valence >= 0 ? 1.0 : -0.5);
  }

  /**
   * Tags an SDR with the active somatic marker state using circular convolution (HRR binding).
   * @param {SDR} targetSDR 
   * @returns {SDR} Somatically bound SDR (must be released by caller)
   */
  tagMemory(targetSDR) {
    if (!targetSDR) return SDR.acquire();
    return targetSDR.bind(this.state);
  }

  /**
   * Returns active somatic SDR influence for context binding.
   */
  getInfluence() {
    return this.state;
  }

  /**
   * Computes dynamic cognitive bias multipliers for reasoners and decision engines.
   */
  getBias() {
    return {
      curiosity: this.curiosity * (1.0 - this.stress * 0.4),
      exploration: this.curiosity > 0.75 || this.boredom > 0.6 ? 0.35 : 0.1,
      logicThreshold: Math.max(0.1, Math.min(0.85, 0.2 + this.stress * 0.3 - this.coherence * 0.15)),
      pruningAggression: this.stress > 0.7 ? 0.75 : 0.35,
      somaticWeight: Math.max(0.1, this.dominance * 0.8),
      riskAversion: Math.max(0.1, (1.0 - this.valence) * 0.6 + this.stress * 0.4),
      valence: this.valence,
      arousal: this.arousal,
      dominance: this.dominance,
    };
  }

  /**
   * Evaluates an event context using the Ortony, Clore & Collins (OCC) Cognitive Appraisal Model:
   * Maps goal congruence, temporal prospect, agency attribution, and coping potential
   * into structured discrete emotional intensities (Joy/Distress, Hope/Fear, Pride/Shame, Admiration/Reproach).
   * @param {Object} appraisalInput { goalCongruence: number, goalRelevance: number, agency: "self"|"other"|"world", isProspect: boolean, confirmedProspect?: boolean, copingPotential?: number, eventSDR?: SDR }
   * @returns {{ emotions: Object, dominantEmotion: string, intensity: number, vadDelta: Object, appraisalVector: Float32Array }}
   */
  evaluateOCCAppraisal(appraisalInput = {}) {
    const congruence = appraisalInput.goalCongruence !== undefined ? appraisalInput.goalCongruence : 0.0; // [-1.0, 1.0]
    const relevance = appraisalInput.goalRelevance !== undefined ? appraisalInput.goalRelevance : 0.5; // [0.0, 1.0]
    const agency = appraisalInput.agency || "world"; // 'self' | 'other' | 'world'
    const isProspect = !!appraisalInput.isProspect;
    const coping = appraisalInput.copingPotential !== undefined ? appraisalInput.copingPotential : this.dominance;

    const emotions = {
      joy: 0,
      distress: 0,
      hope: 0,
      fear: 0,
      pride: 0,
      shame: 0,
      admiration: 0,
      reproach: 0,
      relief: 0,
      disappointment: 0
    };

    const impact = Math.abs(congruence) * relevance;

    // 1. Event-Consequence Emotions (Well-being & Prospects)
    if (isProspect) {
      if (congruence >= 0) {
        emotions.hope = impact;
      } else {
        emotions.fear = impact;
      }
      if (appraisalInput.confirmedProspect !== undefined) {
        if (appraisalInput.confirmedProspect) {
          if (congruence >= 0) emotions.joy = impact * 1.2; // Satisfaction
          else emotions.distress = impact * 1.2; // Feared outcome realized
        } else {
          if (congruence >= 0) emotions.disappointment = impact; // Hoped outcome failed
          else emotions.relief = impact * 1.1; // Feared outcome avoided
        }
      }
    } else {
      if (congruence >= 0) {
        emotions.joy = impact;
      } else {
        emotions.distress = impact;
      }
    }

    // 2. Action-Attribution Emotions (Agency & Standards)
    if (agency === "self") {
      if (congruence >= 0) {
        emotions.pride = impact * (0.6 + 0.4 * coping);
      } else {
        emotions.shame = impact * (1.2 - 0.4 * coping);
      }
    } else if (agency === "other") {
      if (congruence >= 0) {
        emotions.admiration = impact * 0.9;
      } else {
        emotions.reproach = impact * 1.1;
      }
    }

    // 3. Find Dominant Emotion
    let dominantEmotion = "neutral";
    let maxIntensity = 0.05;
    for (const [emo, val] of Object.entries(emotions)) {
      if (val > maxIntensity) {
        maxIntensity = val;
        dominantEmotion = emo;
      }
    }

    // 4. Compute Dynamic VAD Delta and update internal state
    const dValence = congruence * relevance * 0.35;
    const dArousal = impact * 0.4 - 0.05;
    const dDominance = (congruence >= 0 ? 0.2 : -0.2) * (coping * 0.5) * relevance;

    this.valence = Math.max(-1.0, Math.min(1.0, this.valence + dValence));
    this.arousal = Math.max(0.0, Math.min(1.0, this.arousal + dArousal));
    this.dominance = Math.max(0.05, Math.min(1.0, this.dominance + dDominance));

    const appraisalVector = new Float32Array([
      emotions.joy,
      emotions.distress,
      emotions.hope,
      emotions.fear,
      emotions.pride,
      emotions.shame,
      emotions.admiration,
      emotions.reproach
    ]);

    if (appraisalInput.eventSDR) {
      this.somaticHistory.push({
        sdr: SDR.from(appraisalInput.eventSDR),
        emotion: dominantEmotion,
        valence: this.valence,
        arousal: this.arousal,
        timestamp: Date.now()
      });
      if (this.somaticHistory.length > 50) {
        const old = this.somaticHistory.shift();
        if (old && old.sdr) SDR.release(old.sdr);
      }
    }

    return {
      emotions,
      dominantEmotion,
      intensity: maxIntensity,
      vadDelta: { dValence, dArousal, dDominance },
      appraisalVector
    };
  }

  /**
   * Consolidates somatic affective traces into long-term associative bias memory.
   * Employs exponential temporal decay and vector bundling across historical emotional experiences.
   * @param {number} [decayFactor=0.92]
   * @returns {{ consolidatedTrace: SDR, totalTraces: number, meanValence: number, meanArousal: number }}
   */
  consolidateSomaticTraces(decayFactor = 0.92) {
    const consolidatedTrace = SDR.acquire();
    if (!this.somaticHistory || this.somaticHistory.length === 0) {
      return { consolidatedTrace, totalTraces: 0, meanValence: this.valence, meanArousal: this.arousal };
    }

    let sumValence = 0;
    let sumArousal = 0;
    let weightSum = 0;

    for (let i = this.somaticHistory.length - 1; i >= 0; i--) {
      const entry = this.somaticHistory[i];
      const age = this.somaticHistory.length - 1 - i;
      const weight = Math.pow(decayFactor, age);

      sumValence += entry.valence * weight;
      sumArousal += entry.arousal * weight;
      weightSum += weight;

      if (entry.sdr) {
        consolidatedTrace.blendMut(entry.sdr, 0.2 * weight);
      }
    }

    consolidatedTrace.sparsify(32);

    return {
      consolidatedTrace,
      totalTraces: this.somaticHistory.length,
      meanValence: weightSum > 0 ? sumValence / weightSum : this.valence,
      meanArousal: weightSum > 0 ? sumArousal / weightSum : this.arousal
    };
  }

  /**
   * Lazarus & Folkman Cognitive Appraisal & Adaptive Coping Strategy Engine (Lazarus & Folkman 1984):
   * Dynamically arbitrates between Problem-Focused Coping, Emotion-Focused Re-appraisal, and
   * Compassionate Allostasis to restore epistemic and affective equilibrium under stress.
   * @param {Object} primaryAppraisal { goalRelevance: number, goalCongruence: number, egoInvolvement: number }
   * @param {Object} secondaryAppraisal { problemFocusedPotential: number, emotionFocusedPotential: number, futureExpectancy: number }
   * @returns {{ strategy: "PROBLEM_FOCUSED"|"EMOTION_FOCUSED"|"COMPASSIONATE_ALLOSTASIS"|"OPPORTUNISTIC_EXPLOITATION", actionBias: number, explorationBoost: number, riskTolerance: number, cognitivePatience: number, somaticDelta: { dValence: number, dArousal: number, dDominance: number } }}
   */
  evaluateCopingStrategy(primaryAppraisal = {}, secondaryAppraisal = {}) {
    const goalRel = primaryAppraisal.goalRelevance !== undefined ? primaryAppraisal.goalRelevance : 0.7;
    const goalCong = primaryAppraisal.goalCongruence !== undefined ? primaryAppraisal.goalCongruence : 0.0; // [-1.0, 1.0]
    const egoInv = primaryAppraisal.egoInvolvement !== undefined ? primaryAppraisal.egoInvolvement : 0.5;

    const probPot = secondaryAppraisal.problemFocusedPotential !== undefined ? secondaryAppraisal.problemFocusedPotential : 0.5;
    const emotPot = secondaryAppraisal.emotionFocusedPotential !== undefined ? secondaryAppraisal.emotionFocusedPotential : 0.5;
    const futureExp = secondaryAppraisal.futureExpectancy !== undefined ? secondaryAppraisal.futureExpectancy : 0.2; // [-1.0, 1.0]

    let strategy = "OPPORTUNISTIC_EXPLOITATION";
    let actionBias = 0.5;
    let explorationBoost = 0.0;
    let riskTolerance = 0.5;
    let cognitivePatience = 1.0;
    let dValence = 0.0;
    let dArousal = 0.0;
    let dDominance = 0.0;

    // Threat / Harm Condition: Goal incongruence with high relevance
    if (goalCong < -0.2 && goalRel > 0.4) {
      if (this.empathy > 0.8 && primaryAppraisal.ethicalConflict) {
        // Compassionate Allostasis: Prioritize altruism, conflict mitigation, and harm reduction
        strategy = "COMPASSIONATE_ALLOSTASIS";
        actionBias = 0.2; // Cautionary deliberate bias
        explorationBoost = 0.3;
        riskTolerance = 0.15; // Low risk tolerance for potential harm
        cognitivePatience = 2.0;
        dValence = -0.05;
        dArousal = 0.1;
        dDominance = 0.1;
      } else if (probPot >= 0.5) {
        // Problem-Focused Coping: Controllable stress -> aggressive plan revision and active exploration
        strategy = "PROBLEM_FOCUSED";
        actionBias = 0.8; // High drive to act and intervene
        explorationBoost = 0.4 + (1.0 - goalCong) * 0.2;
        riskTolerance = 0.6 * probPot;
        cognitivePatience = 1.5;
        dValence = 0.1 * futureExp;
        dArousal = 0.2 * goalRel;
        dDominance = 0.15 * probPot;
      } else {
        // Emotion-Focused Coping: Uncontrollable stress -> cognitive re-appraisal, goal distancing, and variance dampening
        strategy = "EMOTION_FOCUSED";
        actionBias = 0.3;
        explorationBoost = 0.1;
        riskTolerance = 0.25;
        cognitivePatience = 0.8;
        dValence = 0.15 * emotPot; // Re-appraisal softens negative valence
        dArousal = -0.25 * emotPot; // Dampens computational stress
        dDominance = -0.05;
      }
    } else if (goalCong >= 0.2) {
      // Challenge / Opportunity Condition: Positive goal congruence
      strategy = "OPPORTUNISTIC_EXPLOITATION";
      actionBias = 0.7;
      explorationBoost = 0.15;
      riskTolerance = 0.75;
      cognitivePatience = 1.2;
      dValence = 0.2 * goalCong;
      dArousal = 0.1 * goalRel;
      dDominance = 0.2 * egoInv;
    }

    // Apply somatic updates to internal continuous VAD state
    this.valence = Math.max(-1.0, Math.min(1.0, this.valence + dValence));
    this.arousal = Math.max(0.0, Math.min(1.0, this.arousal + dArousal));
    this.dominance = Math.max(0.0, Math.min(1.0, this.dominance + dDominance));

    return {
      strategy,
      actionBias,
      explorationBoost,
      riskTolerance,
      cognitivePatience,
      somaticDelta: { dValence, dArousal, dDominance }
    };
  }

  destroy() {
    if (this.somaticHistory) {
      for (const item of this.somaticHistory) {
        if (item && item.sdr) {
          try { SDR.release(item.sdr); } catch (e) {}
        }
      }
      this.somaticHistory = [];
    }
    if (this.state) {
      try {
        SDR.release(this.state);
      } catch (e) {}
      this.state = null;
    }
  }
}
