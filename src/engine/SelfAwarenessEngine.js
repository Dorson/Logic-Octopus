import { bus } from "../bus.js";
import { Bitwise, RNG } from "../utils.js";
import { SDR } from "../structs.js";
import { createCortexQuestionSignature, CortexQuestionGate } from "../cognition/CortexQuestionGate.js";

/**
 * SelfAwarenessEngine
 * Continuously monitors the OctetMentalSpace and automatically prunes hallucinated 
 * or logically contradictory states using bitwiseContradictionDetection.
 * 
 * Upgrades:
 * 1. Active Octet Forest Hierarchy synchronization after surgical contradiction repair and sparsification.
 * 2. Sliding-window Cognitive Perseveration & Attractor Trap Detection.
 * 3. Orthogonal lateral inhibition de-trapping kick to restore exploratory dynamics during thought loops.
 */
export class SelfAwarenessEngine {
  _bindInterplay() {
    this._unsubs = [];
    this._unsubs.push(
      bus.on("SYS_THOUGHT_PROPOSAL", ({ id, sdr, origin, description }) => {
        if (origin === "Meta") return;

        let resonance = 0.5;
        if (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
          resonance = Bitwise.bitwiseMetacognitiveResonance(this.agent.workingMemory.contextSDR.b, sdr.b);
        }

        if (resonance > 0.8) {
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Decision",
            confidence: 0.9,
            message: "High metacognitive resonance. State aligns with goal."
          });
        } else if (resonance < 0.3) {
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Decision",
            confidence: 0.2,
            message: "Low metacognitive resonance. Possible hallucination or divergence."
          });
        } else {
          // Medium confidence - ask Logic Cortex, but don't repeat an
          // identical review when the proposal and goal context are unchanged.
          const message = "Metacognitive resonance is neutral. Logic, does this have logical consistency with our context?";
          const contextSdr = this.agent?.workingMemory?.contextSDR || null;
          const decision = this.questionGate.shouldAsk(createCortexQuestionSignature({
            source: "Decision",
            target: "Logic",
            questionType: "contradiction",
            message,
            questionSdr: sdr,
            contextSdr,
          }));
          if (decision.allowed) {
            bus.emit("CORTEX_QUESTION", {
              id, sdr, source: "Decision", target: "Logic", questionType: "contradiction", message
            });
          } else {
            if (decision.suppressedCount === 1 || decision.suppressedCount % 25 === 0) {
              bus.emit("SYS_LOG", {
                type: "INTERPLAY",
                msg: `[Decision] cortex question gate coalesced ${decision.suppressedCount} unchanged review(s) (same proposal and working-memory context).`
              });
            }
            bus.emit("CORTEX_OPINION", {
              id, sdr, source: "Decision", confidence: 0.5,
              message: "Neutral metacognitive alignment; identical Logic review was coalesced for unchanged thought/context."
            });
          }
        }
      })
    );

    // Listen to questions targeting Decision
    this._unsubs.push(
      bus.on("CORTEX_QUESTION", ({ id, sdr, source, target, questionType, message }) => {
        if (target !== "Decision") return;

        let resonance = 0.5;
        if (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
          resonance = Bitwise.bitwiseMetacognitiveResonance(this.agent.workingMemory.contextSDR.b, sdr.b);
        }

        let answer = "Neutral metacognitive alignment.";
        if (resonance > 0.7) {
          answer = "Strong alignment with active cognitive goals.";
        } else if (resonance < 0.3) {
          answer = "Weak alignment; potential goal divergence.";
        }

        bus.emit("CORTEX_ANSWER", {
          id,
          sdr,
          source: "Decision",
          target: source,
          score: resonance,
          answer
        });
      })
    );

    // Listen to answers addressing Decision's questions
    this._unsubs.push(
      bus.on("CORTEX_ANSWER", ({ id, sdr, source, target, score, answer }) => {
        if (target !== "Decision") return;

        if (source === "Logic") {
          let confidence = 0.5;
          let message = `Metacognitive resonance is neutral. Logic responded: "${answer}"`;

          if (score > 0.7) {
            confidence = 0.8;
            message = "Metacognitive resonance is neutral, but Logic confirms structural consistency.";
          } else if (score < 0.3) {
            confidence = 0.1; // Highly critical contradiction!
            message = "Neutral resonance combined with logical inconsistency detected. Critical warning.";
          }

          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Decision",
            confidence,
            message
          });
        }
      })
    );
  }

  destroy() {
    if (this.questionGate) this.questionGate.clear();
    if (this._unsubs) {
      this._unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch (e) {}
      });
    }
    this._clearAttractorHistory();
    this._clearPerseverationCandidate();
    if (this.recoveryAnchor) {
      try { SDR.release(this.recoveryAnchor); } catch (e) {}
      this.recoveryAnchor = null;
    }
    if (this.recoveredWorkspaceAnchor) {
      try { SDR.release(this.recoveredWorkspaceAnchor); } catch (e) {}
      this.recoveredWorkspaceAnchor = null;
    }
    this.recoveredWorkspaceDivergenceStreak = 0;
    this.recoveryPending = false;
    this.recoveryDivergenceStreak = 0;
    this.recoverySamples = 0;
  }

  _clearAttractorHistory() {
    for (const attractor of this.recentAttractors || []) {
      if (attractor) {
        try { SDR.release(attractor); } catch (e) {}
      }
    }
    if (this.recentAttractors) this.recentAttractors.length = 0;
  }

  _appendAttractor(sdr) {
    this.recentAttractors.push(sdr.clone());
    if (this.recentAttractors.length > this.maxAttractorHistory) {
      const oldest = this.recentAttractors.shift();
      if (oldest) SDR.release(oldest);
    }
  }

  _monotonicNow() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
    return Date.now();
  }

  _clearPerseverationCandidate() {
    if (this.perseverationCandidateAnchor) {
      try { SDR.release(this.perseverationCandidateAnchor); } catch (e) {}
      this.perseverationCandidateAnchor = null;
    }
    this.perseverationCandidateStartedAt = 0;
    this.perseverationCandidateSamples = 0;
  }

  _observePerseverationRecovery(octetSpaceSDR) {
    if (!this.recoveryPending) return false;

    this.recoverySamples++;
    const recoverySimilarity = this.recoveryAnchor
      ? octetSpaceSDR.hybridSimilarity(this.recoveryAnchor)
      : 0;

    if (recoverySimilarity < this.perseverationThreshold) {
      this.recoveryDivergenceStreak++;
    } else {
      this.recoveryDivergenceStreak = 0;
    }

    if (this.recoveryDivergenceStreak >= this.recoveryStreakRequired) {
      this.recoveryPending = false;
      if (this.recoveryAnchor) {
        SDR.release(this.recoveryAnchor);
        this.recoveryAnchor = null;
      }
      if (this.recoveredWorkspaceAnchor) SDR.release(this.recoveredWorkspaceAnchor);
      this.recoveredWorkspaceAnchor = octetSpaceSDR.clone();
      this.recoveredWorkspaceDivergenceStreak = 0;
      this.recoveryDivergenceStreak = 0;
      this.recoverySamples = 0;
      this.recoveryWarningEmitted = false;
      this.perseverationRecoveryCount++;

      // A new episode starts from the observed post-intervention workspace,
      // never from stale pre-intervention attractors.
      this._clearAttractorHistory();
      this._appendAttractor(octetSpaceSDR);

      bus.emit("SYS_LOG", {
        type: "META",
        msg: `SelfAwareness: Workspace divergence observed after de-trapping (${this.recoveryStreakRequired} consecutive samples); recurrence detector rearmed.`
      });
    } else if (
      this.recoverySamples >= this.maxRecoverySamplesBeforeWarning &&
      !this.recoveryWarningEmitted
    ) {
      this.recoveryWarningEmitted = true;
      this.recoveryUnresolvedWarningCount++;
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `SelfAwareness: De-trapping recovery not yet observed after ${this.recoverySamples} samples (old-attractor similarity: ${recoverySimilarity.toFixed(2)}); retaining recovery-pending state and suppressing repeat interventions.`
      });
    }

    return true;
  }

  _observeRecoveredWorkspaceBaseline(octetSpaceSDR) {
    if (!this.recoveredWorkspaceAnchor) return false;

    const similarity = octetSpaceSDR.hybridSimilarity(this.recoveredWorkspaceAnchor);
    if (similarity >= this.perseverationThreshold) {
      // The state produced by the last de-trapping operation is now a stable
      // baseline, not a fresh pathological attractor. Do not repeatedly kick it.
      this.recoveredWorkspaceDivergenceStreak = 0;
      return true;
    }

    // One transient departure is not a new cognitive regime. Require
    // consecutive observations before recurrence detection is re-armed.
    this.recoveredWorkspaceDivergenceStreak++;
    if (this.recoveredWorkspaceDivergenceStreak < this.recoveryStreakRequired) {
      return true;
    }

    SDR.release(this.recoveredWorkspaceAnchor);
    this.recoveredWorkspaceAnchor = null;
    this.recoveredWorkspaceDivergenceStreak = 0;
    this._clearAttractorHistory();
    this._appendAttractor(octetSpaceSDR);
    return true;
  }

  _interveneOnPerseveration(octetSpaceSDR, matchingAttractors, maxRecurrence, perseveratingCount) {
    // Preserve the old attractor as a recovery anchor. Do not call this
    // "resolved" until subsequent workspace observations demonstrate change.
    if (this.recoveredWorkspaceAnchor) {
      SDR.release(this.recoveredWorkspaceAnchor);
      this.recoveredWorkspaceAnchor = null;
    }
    this.recoveredWorkspaceDivergenceStreak = 0;
    this._clearPerseverationCandidate();
    if (this.recoveryAnchor) SDR.release(this.recoveryAnchor);
    this.recoveryAnchor = octetSpaceSDR.clone();
    this.recoveryPending = true;
    this.recoveryDivergenceStreak = 0;
    this.recoverySamples = 0;
    this.recoveryWarningEmitted = false;
    this.perseverationInterventionCount++;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `SelfAwareness: Persistent cognitive attractor detected (Recurrence: ${maxRecurrence.toFixed(2)}, Recurrence Count: ${perseveratingCount}). Applying one de-trapping intervention; recovery verification pending.`
    });

    // Excise only the subspace shared by the attractors that crossed the
    // recurrence threshold; unrelated items in the rolling history must not
    // participate in the inhibition mask.
    const mask = SDR.acquire();
    try {
      mask.copyFrom(octetSpaceSDR);
      for (const previous of matchingAttractors) {
        for (let i = 0; i < 8; i++) {
          mask.b[i] = (mask.b[i] & previous.b[i]) >>> 0;
        }
      }

      for (let i = 0; i < 8; i++) {
        const trapped = mask.b[i];
        octetSpaceSDR.b[i] = (octetSpaceSDR.b[i] & ~trapped) >>> 0;
        octetSpaceSDR.b[i] ^= (RNG.nextUint32() & 0x07070707) >>> 0;
      }
      octetSpaceSDR.sparsify(28);
    } finally {
      SDR.release(mask);
    }

    this.agent.workingMemory.octetSpace.loadContext(octetSpaceSDR);
    if (this.agent?.ctxSDR) {
      this.agent.ctxSDR.blendMut(octetSpaceSDR, 0.45);
      this.agent.ctxSDR.sparsify(30);
    }

    // Replace the pre-kick history with the actual state written to the
    // workspace. The recovery anchor above retains the original attractor.
    this._clearAttractorHistory();
    this._appendAttractor(octetSpaceSDR);
  }

  constructor(agent) {
    this.questionGate = new CortexQuestionGate({ windowMs: 15_000, maxEntries: 512 });
    this._bindInterplay();
    this.agent = agent;
    this.contradictionThreshold = 0.7; // Sensitivity to contradictions
    this.metacognitiveResonanceThreshold = 0.8;

    // Sliding window of recent workspace attractors for perseveration detection
    this.recentAttractors = [];
    this.maxAttractorHistory = 8;
    this.perseverationThreshold = 0.88;
    // A recurrent state must persist over time, not merely across three fast
    // scheduler samples, before it earns an expensive de-trapping intervention.
    this.perseverationMinDurationMs = 60_000;
    this.perseverationCandidateAnchor = null;
    this.perseverationCandidateStartedAt = 0;
    this.perseverationCandidateSamples = 0;
    this.recoveryPending = false;
    this.recoveryAnchor = null;
    this.recoveredWorkspaceAnchor = null;
    this.recoveredWorkspaceDivergenceStreak = 0;
    this.recoveryDivergenceStreak = 0;
    this.recoveryStreakRequired = 2;
    this.recoverySamples = 0;
    this.maxRecoverySamplesBeforeWarning = 12;
    this.recoveryWarningEmitted = false;
    this.perseverationInterventionCount = 0;
    this.perseverationRecoveryCount = 0;
    this.recoveryUnresolvedWarningCount = 0;
    this.lastTrendAnalysisTime = 0;
  }

  tick() {
    if (!this.agent || !this.agent.workingMemory || !this.agent.workingMemory.octetSpace) return;
    
    // Convert current Octet workspace to SDR
    const octetSpaceSDR = this.agent.workingMemory.octetSpace.broadcast();
    if (octetSpaceSDR.popcount() > 0) {
      this.evaluateWorkspace(octetSpaceSDR);
    }
    SDR.release(octetSpaceSDR);

    // Periodic autonomous thought trend analysis across rolling FIFO 1000 thoughts
    const now = Date.now();
    if (now - (this.lastTrendAnalysisTime || 0) > 30000) {
      this.lastTrendAnalysisTime = now;
      const activeAgent = this.agent;
      import("../cognition/ThoughtLogger.js")
        .then(({ ThoughtLogger }) => ThoughtLogger.analyzeThoughtTrends({ graph: activeAgent?.graph }))
        .then((trendReport) => {
          if (this.agent === activeAgent && trendReport && trendReport.analyzedWindow > 0) {
            this.lastTrendReport = trendReport;
            this.entropyRegime = trendReport.entropyRegime;
            // Feed forward into agent context if significant focus shift detected
            if (trendReport.surgingTopics && trendReport.surgingTopics.length > 0) {
              const topSurging = trendReport.surgingTopics[0].topic;
              if (this.agent && this.agent.ctxSDR) {
                const surgingSDR = SDR.simHash(topSurging);
                this.agent.ctxSDR.blendMut(surgingSDR, 0.15);
                SDR.release(surgingSDR);
              }
            }
          }
        })
        .catch(() => {});
    }
  }

  /**
   * Evaluates the current state of the Octet Mental Space and the reasoning context
   * to detect contradictions, hallucinations, or creative divergence.
   */
  evaluateWorkspace(octetSpaceSDR) {
    if (!this.agent || !this.agent.workingMemory || !this.agent.workingMemory.octetSpace) return;
    
    // Q: Intended Goal / Current Task Context
    // V: Actual Synthesis Output (Octet Mental Space SDR)
    
    const contextSDR = this.agent.workingMemory.contextSDR;
    if (!contextSDR) return;

    // 1. Multi-metric Manifold & Resonance Diagnostics
    
    // Dynamic Thresholds based on Epistemic Uncertainty and Cognitive Stress
    let dynamicResonanceThreshold = this.metacognitiveResonanceThreshold;
    let dynamicContradictionThreshold = this.contradictionThreshold;

    if (this.agent.reasoning && this.agent.reasoning.metacognitiveEngine) {
       const uncertainty = this.agent.reasoning.metacognitiveEngine.calculateEpistemicUncertainty();
       // When uncertainty is high, we lower the resonance threshold (allow broader thinking)
       dynamicResonanceThreshold = Math.max(0.4, this.metacognitiveResonanceThreshold - (uncertainty * 0.3));
       // When uncertainty is high, we tolerate more contradiction before panic repairing
       dynamicContradictionThreshold = Math.min(0.9, this.contradictionThreshold + (uncertainty * 0.2));
    }

    if (this.agent.stress > 0.6) {
       // High stress forces tighter bounds on thoughts
       dynamicResonanceThreshold = Math.min(0.95, dynamicResonanceThreshold + 0.1);
       dynamicContradictionThreshold = Math.max(0.4, dynamicContradictionThreshold - 0.15);
    }

    const resonance = Bitwise.bitwiseMetacognitiveResonance(contextSDR.b, octetSpaceSDR.b);
    const poincareDist = Bitwise.poincareDistance(contextSDR.b, octetSpaceSDR.b);
    const coherence = this.agent.workingMemory.octetSpace.lastCoherence || 0.5;
    const entropy = this.agent.workingMemory.octetSpace.lastEntropy || 0.5;
    
    if (resonance < dynamicResonanceThreshold) {
       const nowMs = performance.now();
       const lastTime = this._lastResonanceLogTime || 0;
       const lastVal = this._lastLoggedResonance ?? -1;
       if (nowMs - lastTime >= 6000 || Math.abs((resonance || 0) - lastVal) >= 0.08) {
         this._lastResonanceLogTime = nowMs;
         this._lastLoggedResonance = resonance || 0;
         let msg = `SelfAwareness: Metacognitive resonance is ${(resonance || 0).toFixed(2)} (Geodesic divergence: ${(poincareDist || 0).toFixed(2)}).`;
         if (coherence > 0.75 && poincareDist < 2.5) {
           msg += ` High structural coherence (${coherence.toFixed(2)}) indicates valid creative divergent reasoning.`;
         } else {
           msg += ` Trajectory diverges from active goal context.`;
         }
         bus.emit("SYS_LOG", {
            type: "META",
            msg
         });
       }
    } else if (entropy > 0.85) {
       bus.emit("SYS_LOG", {
          type: "META",
          msg: `SelfAwareness: High Octet Forest Entropy (${entropy.toFixed(2)}). Cognitive state is fragmented; applying lateral sparsification.`
       });
       octetSpaceSDR.sparsify(32);
       // Commit sparsified state back to Octet Mental Space
       this.agent.workingMemory.octetSpace.loadContext(octetSpaceSDR);
    }

    // 2. Contradiction Detection against core beliefs / semantic baseline
    const semanticBase = this.agent.workingMemory.sdm.read(contextSDR);
    if (semanticBase) {
      const contradiction = Bitwise.bitwiseContradictionDetection(octetSpaceSDR.b, contextSDR.b, semanticBase.b);
      
      if (contradiction > dynamicContradictionThreshold) {
         bus.emit("SYS_LOG", {
            type: "META",
            msg: `SelfAwareness: Logical Contradiction Detected (Severity: ${contradiction.toFixed(2)}). Executing targeted sub-pattern repair.`
         });
         
         // Targeted Sub-Pattern Repair:
         // Instead of wiping the entire working memory, isolate and excise conflicting bits
         let repaired = false;
         for (let i = 0; i < 8; i++) {
           const conflictingBits = octetSpaceSDR.b[i] & (~semanticBase.b[i]) & contextSDR.b[i];
           if (conflictingBits !== 0) {
             octetSpaceSDR.b[i] = (octetSpaceSDR.b[i] & ~conflictingBits) >>> 0;
             repaired = true;
           }
         }

         if (octetSpaceSDR.popcount() < 8) {
           // If surgical repair left insufficient signal, reset Octet space safely
           this.agent.workingMemory.octetSpace.clear();
         } else {
           octetSpaceSDR.sparsify(28);
           // Crucial CS upgrade: write repaired SDR back into 4-tier Octet Forest hierarchy
           this.agent.workingMemory.octetSpace.loadContext(octetSpaceSDR);
         }
      }
      SDR.release(semanticBase);
    }

    // 3. Cognitive perseveration and recovery verification.
    // Once an intervention is issued, do not kick again until workspace
    // divergence from the original attractor has been observed consecutively.
    if (this._observePerseverationRecovery(octetSpaceSDR)) return;
    if (this._observeRecoveredWorkspaceBaseline(octetSpaceSDR)) return;

    let maxRecurrence = 0;
    let perseveratingCount = 0;
    const matchingAttractors = [];
    for (const previous of this.recentAttractors) {
      const similarity = octetSpaceSDR.hybridSimilarity(previous);
      if (similarity > maxRecurrence) maxRecurrence = similarity;
      if (similarity >= this.perseverationThreshold) {
        perseveratingCount++;
        matchingAttractors.push(previous);
      }
    }

    if (perseveratingCount >= 3) {
      const now = this._monotonicNow();
      const candidateSimilarity = this.perseverationCandidateAnchor
        ? octetSpaceSDR.hybridSimilarity(this.perseverationCandidateAnchor)
        : 0;

      if (
        !this.perseverationCandidateAnchor ||
        candidateSimilarity < this.perseverationThreshold
      ) {
        this._clearPerseverationCandidate();
        this.perseverationCandidateAnchor = octetSpaceSDR.clone();
        this.perseverationCandidateStartedAt = now;
        this.perseverationCandidateSamples = 1;
      } else {
        this.perseverationCandidateSamples++;
      }

      // Preserve the original fast first response. Only after an intervention
      // has already occurred must a new attractor prove a 60-second dwell.
      const requiredDwellMs = this.perseverationInterventionCount > 0
        ? this.perseverationMinDurationMs
        : 0;
      const requiredCandidateSamples = requiredDwellMs > 0 ? 3 : 1;
      const candidateAgeMs = now - this.perseverationCandidateStartedAt;
      if (
        this.perseverationCandidateSamples >= requiredCandidateSamples &&
        candidateAgeMs >= requiredDwellMs
      ) {
        this._clearPerseverationCandidate();
        this._interveneOnPerseveration(
          octetSpaceSDR,
          matchingAttractors,
          maxRecurrence,
          perseveratingCount
        );
        return;
      }

      // Preserve observations while the candidate is still proving persistence.
      this._appendAttractor(octetSpaceSDR);
      return;
    }

    // Any break in the repeated-state pattern restarts its dwell timer.
    this._clearPerseverationCandidate();
    this._appendAttractor(octetSpaceSDR);
  }
}

