import { VM } from "../core/VM.js";
import { bus } from "../bus.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { ToolForge } from "../ToolForge.js";
import { SDR, LSHIndex } from "../core/structs.js";
import { Sys } from "../utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

/**
 * ReflexEngine
 * Step 43: Reflexive Self-Optimization & Rescorla-Wagner Classical Conditioning
 * Implements a "Reflex" (System 0) layer that triggers immediate, pre-computed responses
 * to critical events (e.g., system errors, high stress) while the slower
 * reasoning engine deliberates on a more complex solution.
 * 
 * Features:
 * 1. Rescorla-Wagner Classical Conditioning (CS -> US -> UR -> CR associative learning).
 * 2. Refractory Cooldown & Hysteresis to eliminate recursive event storms and freeze locks.
 * 3. Habituation (attenuation on benign stimuli) & Sensitization (stress-driven vigilance sharpening).
 * 4. Proactive Conditioned Reflex Triggering via Hyperdimensional Associative LSH matching.
 */
export class ReflexEngine {
  constructor(agent) {
    this.agent = agent;
    this.reflexes = new Map();
    this._pauseTimeoutId = null;
    this.errorTimestamps = new Map();
    this.refractoryPeriods = new Map(); // name -> timestamp of last execution
    this.habituationLevels = new Map(); // name -> habituation score (0.0 to 1.0)
    this._isEvaluating = false;

    // Rescorla-Wagner Associative Conditioning Architecture
    this.conditionedReflexes = new Map(); // crId -> { id, urName, csSDR, weight, lastTriggered, cooldownMs, action }
    this.csLSH = new LSHIndex(4, 8);
    this.alphaRW = 0.25; // CS learning rate
    this.betaRW = 0.70;  // US salience
    this.lambdaMax = 1.0; // Asymptotic conditioning strength
    this.crSimilarityThreshold = 0.70;

    this.initDefaultReflexes();

    // Listen to system events to trigger reflexes with reentrancy protection
    this._unsub = bus.on("SYS_LOG", (log) => {
      if (this._isEvaluating) return;
      this.evaluateReflexes(log);
    });
  }

  destroy() {
    if (this._unsub) {
      try {
        this._unsub();
      } catch (e) {}
      this._unsub = null;
    }
    if (this._pauseTimeoutId) {
      clearTimeout(this._pauseTimeoutId);
      this._pauseTimeoutId = null;
    }
    this.reflexes.clear();
    this.errorTimestamps.clear();
    this.refractoryPeriods.clear();
    this.habituationLevels.clear();

    // Release all allocated Conditioned Stimulus SDRs
    for (const cr of this.conditionedReflexes.values()) {
      if (cr && cr.csSDR) {
        try {
          SDR.release(cr.csSDR);
        } catch (e) {}
      }
    }
    this.conditionedReflexes.clear();
    if (this.csLSH) {
      this.csLSH.clear();
    }
  }

  initDefaultReflexes() {
    // High Stress Reflex with refractory cooldown and hysteresis
    this.addReflex(
      "high_stress",
      (log) => {
        if (!VM || VM.stress <= 0.8) return false;
        // Don't re-trigger on our own reflex log messages
        if (log.type === "META" && log.msg && log.msg.includes("REFLEX TRIGGERED")) {
          return false;
        }
        return true;
      },
      () => {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: "REFLEX TRIGGERED: High Stress. Initiating autonomic task shedding & precision downscaling (Zero-Freeze).",
        });
        if (this.agent && this.agent.metaprocess) {
          this.agent.metaprocess.currentState = "STABILIZING";
          // Relieve working memory pressure
          if (this.agent.metaprocess.memoryCondenser) {
            this.agent.metaprocess.memoryCondenser.condense();
          }
          // Reset VM stress dynamically without freezing event loop
          if (VM && typeof VM.stress === "number") {
            VM.stress = Math.max(0.2, VM.stress * 0.7);
          }
        }
      },
      { cooldownMs: 6000 }
    );

    // VFS Limit Reflex
    this.addReflex(
      "vfs_limit",
      (log) => {
        return (
          log.type === "WARN" &&
          log.msg &&
          log.msg.includes("VFS storage limit reached")
        );
      },
      () => {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: "REFLEX TRIGGERED: VFS Limit. Forcing memory condensation.",
        });
        if (
          this.agent &&
          this.agent.metaprocess &&
          this.agent.metaprocess.memoryCondenser
        ) {
          this.agent.metaprocess.memoryCondenser.condense();
        }
      },
      { cooldownMs: 5000 }
    );

    // Repeated Error Reflex (Sliding Time Window)
    this.addReflex(
      "repeated_error",
      (log) => {
        if (log.type === "ERR" && log.module) {
          const now = Date.now();
          const list = (this.errorTimestamps.get(log.module) || []).filter(
            (ts) => now - ts < 60000
          );
          list.push(now);
          this.errorTimestamps.set(log.module, list);
          return list.length >= 3;
        }
        return false;
      },
      (log) => {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `REFLEX TRIGGERED: Repeated errors in ${log.module}. Clearing task queue and applying Bitwise Truth Synthesis.`,
        });
        if (
          this.agent &&
          this.agent.metaprocess &&
          this.agent.metaprocess.goalManager
        ) {
          this.agent.metaprocess.goalManager.clearTasks();
        }

        // Apply Bitwise Method of Elimination instantly to the active cognitive context
        if (
          this.agent &&
          this.agent.ctxSDR &&
          this.agent.reasoning &&
          this.agent.reasoning.logicEngine
        ) {
          if (ToolForge) {
            this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
              this.agent.ctxSDR,
              log.module,
              ToolForge.errorHistory || [],
              ToolForge.successHistory || [],
            );
          }
        }

        this.errorTimestamps.delete(log.module); // Reset after trigger
      },
      { cooldownMs: 8000 }
    );
  }

  addReflex(name, conditionFn, actionFn, options = {}) {
    this.reflexes.set(name, {
      condition: conditionFn,
      action: actionFn,
      cooldownMs: options.cooldownMs || 4000,
      habituationDecay: options.habituationDecay || 0.05,
    });
  }

  /**
   * Rescorla-Wagner Associative Learning:
   * Associates an antecedent Conditioned Stimulus (CS) state vector with an Unconditioned Reflex (UR).
   * @param {string} urName The unconditioned reflex that fired
   * @param {SDR} csSDR Sensory/context SDR present before the reflex trigger
   */
  learnConditionedReflex(urName, csSDR) {
    if (!csSDR || csSDR.popcount() < 4) return null;

    // Check for existing similar CS association
    const candidateIds = this.csLSH.query(csSDR, 4);
    let matchedCR = null;
    let highestSim = 0;

    for (const candId of candidateIds) {
      const cr = this.conditionedReflexes.get(candId);
      if (cr && cr.urName === urName && cr.csSDR) {
        const sim = csSDR.hybridSimilarity(cr.csSDR);
        if (sim > highestSim && sim >= this.crSimilarityThreshold) {
          highestSim = sim;
          matchedCR = cr;
        }
      }
    }

    if (matchedCR) {
      // Rescorla-Wagner Update: Delta V = alpha * beta * (lambda - V)
      const deltaV = this.alphaRW * this.betaRW * (this.lambdaMax - matchedCR.weight);
      matchedCR.weight = Math.min(this.lambdaMax, matchedCR.weight + deltaV);
      matchedCR.count = (matchedCR.count || 1) + 1;
      return matchedCR;
    } else {
      // Form new conditioned reflex association
      const crId = `cr_${urName}_${String(Sys.hash(csSDR.hash() + "_" + Date.now()) >>> 0).substring(0, 6)}`;
      const newCR = {
        id: crId,
        urName,
        csSDR: csSDR.clone(),
        weight: 0.35, // Initial conditioned association
        count: 1,
        lastTriggered: 0,
        cooldownMs: 5000,
        action: this._getCompensatoryAction(urName),
      };

      this.conditionedReflexes.set(crId, newCR);
      this.csLSH.insert(crId, csSDR);

      const crSentence = `Rescorla-Wagner Conditioning: Acquired proactive reflex [${crId}] for [${urName}] (V=${newCR.weight.toFixed(2)}).`;

      bus.emit("SYS_LOG", {
        type: "META",
        msg: crSentence,
      });

      if (this.agent?.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          crSentence,
          this.agent.graph,
          { blf: newCR.weight, rescorlaWagnerConditioning: true }
        );
      }
      ThoughtLogger.appendScratchpad(crSentence).catch(() => {});

      return newCR;
    }
  }

  /**
   * Pre-emptive Compensatory Action resolution for a learned conditioned reflex.
   */
  _getCompensatoryAction(urName) {
    switch (urName) {
      case "vfs_limit":
        return () => {
          if (this.agent?.metaprocess?.memoryCondenser) {
            this.agent.metaprocess.memoryCondenser.condense();
          }
        };
      case "high_stress":
        return () => {
          if (this.agent?.metaprocess) {
            this.agent.metaprocess.currentState = "IDLE";
          }
        };
      case "repeated_error":
      default:
        return () => {
          if (this.agent?.reasoning?.logicEngine && this.agent?.ctxSDR) {
            this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
              this.agent.ctxSDR,
              "proactive_reflex",
              ToolForge?.errorHistory || [],
              ToolForge?.successHistory || []
            );
          }
        };
    }
  }

  /**
   * Proactively evaluates learned Conditioned Stimulus representations (CS -> CR)
   * to preempt failure or high stress before unconditioned threshold is reached.
   * @param {SDR} contextSDR Active cognitive context vector
   * @returns {Object|null} Triggered conditioned reflex or null
   */
  evaluateConditionedStimulus(contextSDR) {
    if (!contextSDR || this.conditionedReflexes.size === 0) return null;

    const candidateIds = this.csLSH.query(contextSDR, 4);
    if (!candidateIds || candidateIds.length === 0) return null;

    const now = Date.now();
    let bestCR = null;
    let highestSalience = 0;

    for (const candId of candidateIds) {
      const cr = this.conditionedReflexes.get(candId);
      if (!cr || !cr.csSDR) continue;

      if (now - (cr.lastTriggered || 0) < cr.cooldownMs) continue;

      const sim = contextSDR.hybridSimilarity(cr.csSDR);
      const salience = sim * cr.weight;

      if (sim >= this.crSimilarityThreshold && cr.weight >= 0.35 && salience > highestSalience) {
        highestSalience = salience;
        bestCR = cr;
      }
    }

    if (bestCR) {
      bestCR.lastTriggered = now;
      const proactiveSentence = `Proactive Conditioned Reflex: Preemptively triggered compensatory reflex for [${bestCR.urName}] with associative strength V=${bestCR.weight.toFixed(2)} (Salience: ${highestSalience.toFixed(2)}).`;
      bestCR.proactiveSentence = proactiveSentence;

      try {
        bestCR.action();
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `PROACTIVE CONDITIONED REFLEX: Preempted [${bestCR.urName}] (Salience: ${highestSalience.toFixed(2)}, Associative V: ${bestCR.weight.toFixed(2)}).`,
        });

        if (this.agent?.graph) {
          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
            proactiveSentence,
            this.agent.graph,
            { blf: bestCR.weight, proactiveReflex: true }
          );
        }
        ThoughtLogger.appendScratchpad(proactiveSentence).catch(() => {});

        if (this.agent && this.agent.globalWorkspace) {
          const crSDR = SDR.acquire();
          SDR.simHashMut(`ConditionedReflex: ${bestCR.urName}`, crSDR);
          this.agent.globalWorkspace.submitCandidate("ConditionedReflexEngine", crSDR, 1.4);
          SDR.release(crSDR);
        }
      } catch (err) {
        ErrorHandler.warn("ReflexEngine", `Conditioned reflex [${bestCR.id}] failed: ${err.message}`);
      }
      return bestCR;
    }

    return null;
  }

  evaluateReflexes(log) {
    if (this._isEvaluating) return;
    this._isEvaluating = true;

    try {
      const now = Date.now();
      const stress = (VM && typeof VM.stress === "number") ? VM.stress : 0;
      // Sensitization: high stress lowers refractory thresholds and sharpens vigilance
      const sensitizationFactor = stress > 0.7 ? 0.6 : 1.0;

      for (const [name, reflex] of this.reflexes.entries()) {
        try {
          const lastRan = this.refractoryPeriods.get(name) || 0;
          const effectiveCooldown = reflex.cooldownMs * sensitizationFactor;

          // Check refractory cooldown
          if (now - lastRan < effectiveCooldown) {
            continue;
          }

          if (reflex.condition(log)) {
            this.refractoryPeriods.set(name, now);
            reflex.action(log);

            const reflexSentence = `Homeostatic Reflex Activated [${name}]: Pre-emptive autonomic stabilization applied without cognitive stall (Stress: ${stress.toFixed(2)}).`;

            if (this.agent?.graph) {
              NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
                reflexSentence,
                this.agent.graph,
                { blf: 0.95, reflexActivated: true }
              );
            }

            // Rescorla-Wagner Learning: associate pre-reflex context SDR with this UR
            const currentContext = this.agent?.workingMemory?.contextSDR || this.agent?.ctxSDR;
            if (currentContext) {
              this.learnConditionedReflex(name, currentContext);
            }

            if (this.agent && this.agent.globalWorkspace) {
              const reflexSDR = SDR.acquire();
              SDR.simHashMut(`Reflex triggered: ${name}`, reflexSDR);
              this.agent.globalWorkspace.submitCandidate("ReflexEngine", reflexSDR, 1.5);
              SDR.release(reflexSDR);
            }
          }
        } catch (error) {
          ErrorHandler.warn(
            "ReflexEngine",
            `Reflex [${name}] failed: ${error.message}`,
          );
        }
      }
    } finally {
      this._isEvaluating = false;
    }
  }
}

