import { bus } from "../bus.js";
import { BitIntel } from "../BitIntel.js";
import { VFS } from "../vfs.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";
import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";
import { HolographicSequenceMemory } from "../memory/HolographicSequenceMemory.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { createCortexQuestionSignature, CortexQuestionGate } from "../cognition/CortexQuestionGate.js";

export class EpisodicMemory {
  _bindInterplay() {
    this._unsubs = [];
    this._unsubs.push(
      bus.on("SYS_THOUGHT_PROPOSAL", ({ id, sdr, origin, description }) => {
        if (origin === "Memory") return; // Don't review own proposals

        let similarity = 0.5;
        if (this.lastContextSDR) {
          const cosSim = sdr.cosine(this.lastContextSDR);
          const pDist = Bitwise.poincareDistance(sdr.b, this.lastContextSDR.b);
          const pSim = 1.0 / (1.0 + pDist);
          similarity = 0.5 * cosSim + 0.5 * pSim;
        }

        if (similarity > 0.8) {
          // High confidence - no question needed
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Memory",
            confidence: 0.9,
            message: "Strong correlation with recent episodic context."
          });
        } else if (similarity < 0.2) {
          // High confidence in unfamiliarity
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Memory",
            confidence: 0.3,
            message: "Unfamiliar context relative to recent episodes."
          });
        } else {
          // Medium confidence (unsure) - let's ask Logic Cortex!
          if (origin !== "Logic") {
            const message = "Episodic memory is faint. Logic cortex, can you verify if this is logically entailed?";
            const decision = this.questionGate.shouldAsk(createCortexQuestionSignature({
              source: "Memory",
              target: "Logic",
              questionType: "entailment",
              message,
              questionSdr: sdr,
              contextSdr: this.lastContextSDR,
            }));
            if (decision.allowed) {
              bus.emit("CORTEX_QUESTION", {
                id, sdr, source: "Memory", target: "Logic", questionType: "entailment", message
              });
            } else {
              if (decision.suppressedCount === 1 || decision.suppressedCount % 25 === 0) {
                bus.emit("SYS_LOG", {
                  type: "INTERPLAY",
                  msg: `[Memory] cortex question gate coalesced ${decision.suppressedCount} unchanged review(s) (same proposal and episodic context).`
                });
              }
              bus.emit("CORTEX_OPINION", {
                id, sdr, source: "Memory", confidence: 0.5,
                message: "Neutral episodic correlation; identical Logic review was coalesced for unchanged thought/context."
              });
            }
          } else {
            // If the thought came from Logic itself, submit normal neutral opinion
            bus.emit("CORTEX_OPINION", {
              id,
              sdr,
              source: "Memory",
              confidence: 0.5,
              message: "Neutral correlation with episodic history."
            });
          }
        }
      })
    );

    // Listen to questions from other cortexes targeting Memory
    this._unsubs.push(
      bus.on("CORTEX_QUESTION", ({ id, sdr, source, target, questionType, message }) => {
        if (target !== "Memory") return;

        let similarity = 0.5;
        if (this.lastContextSDR) {
          const cosSim = sdr.cosine(this.lastContextSDR);
          const pDist = Bitwise.poincareDistance(sdr.b, this.lastContextSDR.b);
          const pSim = 1.0 / (1.0 + pDist);
          similarity = 0.5 * cosSim + 0.5 * pSim;
        }

        let answer = "No strong episodic precedent.";
        if (similarity > 0.7) {
          answer = "Strong historical precedent found in episodic memories.";
        } else if (similarity < 0.3) {
          answer = "No historical precedent found. Unfamiliar context.";
        }

        bus.emit("CORTEX_ANSWER", {
          id,
          sdr,
          source: "Memory",
          target: source,
          score: similarity,
          answer
        });
      })
    );

    // Listen to answers from other cortexes addressing Memory's questions
    this._unsubs.push(
      bus.on("CORTEX_ANSWER", ({ id, sdr, source, target, score, answer }) => {
        if (target !== "Memory") return;

        // Update opinion based on Logic's answer
        if (source === "Logic") {
          let confidence = 0.5;
          let message = `Episodic memory is faint. Logic responded: "${answer}"`;
          
          if (score > 0.7) {
            confidence = 0.8;
            message = "Episodic memory is faint, but Logic cortex validates this thought's structure.";
          } else if (score < 0.3) {
            confidence = 0.2;
            message = "Episodic memory is faint, and Logic cortex warns of weak entailment / high entropy.";
          }

          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Memory",
            confidence,
            message
          });
        }
      })
    );
  }

  constructor(agent) {
    this.questionGate = new CortexQuestionGate({ windowMs: 15_000, maxEntries: 512 });
    this._bindInterplay();
    this.agent = agent;
    this.sequenceMemory = new HolographicSequenceMemory(2048);
    this.lastContextSDR = null;

    // Keep text logs for debugging/UI, but core logic is bitwise
    this.logs = [];
    this.maxLogs = 100;
    this.archiveInterval = 1000 * 60 * 5; // 5 minutes
    this.lastArchive = Date.now();

    if (agent.scheduler) {
      agent.scheduler.registerTask("episodicMemoryArchive", this.archiveInterval, async () => {
        await this.archive();
      });
    }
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
    if (this._archiveIntervalId) {
      clearInterval(this._archiveIntervalId);
    }
    if (this.lastContextSDR) {
      SDR.release(this.lastContextSDR);
      this.lastContextSDR = null;
    }
    if (this.sequenceMemory && typeof this.sequenceMemory.destroy === "function") {
      this.sequenceMemory.destroy();
    }
    this.agent = null;
    this.logs = [];
  }

  log(type, content) {
    const entry = {
      timestamp: new Date().toISOString(),
      type,
      content,
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs.shift();
    }

    // Bitwise encoding of the event
    const typeSDR = SDR.simHash(`type_${type}`);
    const contentSDR = SDR.simHash(content);
    const eventSDR = typeSDR.bindSpatial(contentSDR);

    this.recordEvent(eventSDR);
    SDR.release(typeSDR);
    SDR.release(contentSDR);
    SDR.release(eventSDR);
  }

  recordEpisode(stateSDR, actionSDR, rewardSDR) {
    // Bind state, action, and reward into a single event SDR
    let eventSDR = stateSDR.bindSpatial(actionSDR);
    if (rewardSDR) {
      const boundWithReward = eventSDR.bindSpatial(rewardSDR);
      SDR.release(eventSDR);
      eventSDR = boundWithReward;
    }
    this.recordEvent(eventSDR);
    SDR.release(eventSDR);
  }

  recordEvent(eventSDR) {
    if (!this.lastContextSDR) {
      this.lastContextSDR = SDR.acquire();
      this.lastContextSDR.b.set(eventSDR.b);
      return;
    }

    // Synergistic Intelligence Application: Bitwise Orthogonalization
    // Forces the new episodic memory to be mathematically orthogonal to the previous state,
    // maximizing sequence capacity and preventing catastrophic forgetting of sequential events.
    Bitwise.bitwiseOrthogonalization(this.lastContextSDR.b, eventSDR.b);

    this.sequenceMemory.learn(this.lastContextSDR, eventSDR);
    this.lastContextSDR.b.set(eventSDR.b);
  }

  recordInternalState() {
    if (!this.agent) return;

    // Enhance: We use WorkingMemory.getScene() to capture the raw holographic thought pool
    let sceneSDR = SDR.acquire();
    if (
      this.agent.workingMemory &&
      typeof this.agent.workingMemory.getScene === "function"
    ) {
      const tempScene = this.agent.workingMemory.getScene();
      sceneSDR.b.set(tempScene.b);
      SDR.release(tempScene);
    }

    // Encode emotion
    const emotionSDR = this.agent.emotion
      ? this.agent.emotion.state
      : SDR.acquire();

    // Encode current goal
    let goalSDR = SDR.simHash("NO_GOAL");
    let goalDesc = "None";
    if (this.agent.metaprocess && this.agent.metaprocess.goalManager) {
      const currentGoal = this.agent.metaprocess.goalManager.getCurrentGoal();
      if (currentGoal) {
        SDR.release(goalSDR);
        goalSDR = currentGoal.sdr.clone();
        goalDesc = currentGoal.desc;
      }
    }

    // Encode metaprocess state
    const metaState =
      this.agent.metaprocess && this.agent.metaprocess.currentState
        ? this.agent.metaprocess.currentState
        : "IDLE";
    const metaSDR = SDR.simHash(`META_${metaState}`);

    // Use Fractional Blending to combine context without exploding entropy
    // sceneSDR holds the foreground reality (0.5)
    // metaSDR holds the system state (0.3)
    // emotionSDR acts as emotional valence tint (0.2)
    // goalSDR is the active vector target bound into the matrix

    let contextBlend = sceneSDR.blend(metaSDR, 0.4);
    let affectiveBlend = contextBlend.blend(emotionSDR, 0.2);

    // The final internal state is the Affective/Context matrix BOUND to the Goal
    let internalStateSDR = affectiveBlend.bind(goalSDR);

    // Record it as an event
    this.recordEvent(internalStateSDR);

    // Clean up acquired/cloned SDRs
    SDR.release(internalStateSDR);
    SDR.release(sceneSDR);
    if (!this.agent.emotion) SDR.release(emotionSDR);
    SDR.release(goalSDR);
    SDR.release(metaSDR);
    SDR.release(contextBlend);
    SDR.release(affectiveBlend);

    // Also log it for visibility
    this.log("INTROSPECTION", `State: ${metaState}, Goal: ${goalDesc}`);
  }

  /**
   * Replays recent experiences for offline learning and consolidation.
   * Typically called during sleep cycles or low-activity periods.
   */
  async replay() {
    if (!this.agent) return;

    const RL = BitIntel.rl;
    const Logic = this.agent?.reasoning?.logicEngine;

    this.agent.bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "EpisodicMemory: Starting replay cycle...",
    });

    // Extract Bitwise LTL Temporal Invariants
    if (this.agent.reasoning && this.agent.reasoning.temporal) {
      const temporalEvents = Array.from(this.agent.reasoning.temporal.events.values());
      const invariants = this.agent.reasoning.temporal.extractTemporalInvariants(temporalEvents);
      if (invariants) {
        if (invariants.alwaysPop > 32) {
          this.agent.bus.emit("SYS_LOG", {
            type: "META",
            msg: `LTL Invariant Extracted: Found persistent background context (Density: ${invariants.alwaysPop})`,
          });
          
          // Solidify the invariant as a core belief in the agent's graph
          if (this.agent.graph) {
            const invariantId = Sys.hash("ltl_invariant_" + Date.now());
            const invariantSDR = SDR.acquire();
            invariantSDR.b.set(invariants.alwaysSDR.b);
            this.agent.graph.setNode(invariantId, {
              id: invariantId,
              lbl: "temporal_invariant_always",
              sdr: invariantSDR,
              act: 1.0,
              oIds: [],
              oNames: [],
              oRels: [],
            });
          }
        }
        
        // Release the returned SDRs from extractTemporalInvariants
        if (invariants.alwaysSDR) SDR.release(invariants.alwaysSDR);
        if (invariants.eventuallySDR) SDR.release(invariants.eventuallySDR);
      }
    }

    // 1. RL Dreaming (Model-Based RL)
    if (RL) {
      const dreamResult = RL.dream(
        BitIntel.inference,
        BitIntel.transformer,
        this.agent.emotion?.state,
      );
      this.agent.bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `EpisodicMemory: RL Replay: ${dreamResult}`,
      });
    }

    // 2. Logic Consolidation (Meta-Reasoning)
    if (Logic) {
      Logic.metaReason();
    }

    // 3. Memory Maturation
    if (BitIntel.transformer) {
      const maturation = BitIntel.transformer.mature();
      this.agent.bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `EpisodicMemory: Transformer Maturation: Pruned ${maturation.pruned}/${maturation.total} connections.`,
      });
    }

    this.agent.bus.emit("SYS_LOG", {
      type: "SYS",
      msg: "EpisodicMemory: Replay cycle complete.",
    });
  }

  archive() {
    // Scheduler/manual overlap must share one in-flight batch. New log entries
    // are not part of this snapshot and must survive its successful commit.
    if (this._archivePromise) return this._archivePromise;

    const operation = this._archivePendingBatch();
    const tracked = operation.finally(() => {
      if (this._archivePromise === tracked) this._archivePromise = null;
    });
    this._archivePromise = tracked;
    return tracked;
  }

  async _archivePendingBatch() {
    if (!this._pendingArchiveBatch) {
      const events = this.logs.slice();
      if (events.length === 0) return false;

      const date = new Date().toISOString().split("T")[0];
      const path = `/memory/logs_${date}.txt`;
      this._archiveSequence = (this._archiveSequence || 0) + 1;
      const randomId = globalThis.crypto?.randomUUID?.();
      const batchId = randomId ||
        `${Date.now().toString(36)}-${this._archiveSequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const marker = `[LOGIC_OCTOPUS_ARCHIVE_BATCH:${batchId}]`;

      // Snapshot only the entries in this batch. Entries logged during an
      // IndexedDB commit remain in this.logs for the next archive operation.
      const narrative = events
        .map((l) => {
          if (!l) return "";
          const ts = l.timestamp ? new Date(l.timestamp) : new Date();
          const time = isNaN(ts.getTime()) ? "00:00:00" : ts.toLocaleTimeString();
          let eventNarrative = typeof l.content === "string" ? l.content.trim() : JSON.stringify(l.content || "");
          if (eventNarrative && !eventNarrative.includes(" ") && this.agent?.graph) {
            const synth = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(eventNarrative, this.agent.graph);
            if (synth && synth.length > 5) eventNarrative = synth;
          }
          return `At ${time}, I experienced a ${(l.type || "event").toLowerCase()} event: ${eventNarrative}.`;
        })
        .filter(Boolean)
        .join(" ") + "\n";

      if (!narrative.trim()) return false;
      this._pendingArchiveBatch = {
        id: batchId,
        marker,
        path,
        events,
        content: `\n${marker}\n${narrative}`,
      };
    }

    const batch = this._pendingArchiveBatch;
    try {
      // If a prior commit outcome was ambiguous (for example, the transaction
      // committed but read-back verification failed), the marker prevents the
      // retry from appending the same narrative a second time.
      const current = await VFS.read(batch.path);
      const alreadyAppended = typeof current === "string" && current.includes(batch.marker);
      if (!alreadyAppended) {
        requireVfsMutationSucceeded(
          await VFS.append(batch.path, batch.content),
          "append",
          batch.path,
        );
      }

      if (typeof VFS.commitPathsToIndexedDB !== "function") {
        throw new Error("VFS strict IndexedDB commit API is unavailable");
      }
      const commit = await VFS.commitPathsToIndexedDB([batch.path]);
      if (commit?.status !== "COMMITTED" ||
          commit?.storage !== "INDEXEDDB" ||
          !Array.isArray(commit.paths) ||
          !commit.paths.includes(batch.path)) {
        throw new Error("Episodic archive did not receive a verified IndexedDB commit acknowledgement");
      }

      // Remove only the exact objects in the committed snapshot. Do not clear
      // the whole buffer: newer events may have arrived while persistence ran.
      const committedEvents = new Set(batch.events);
      this.logs = this.logs.filter((entry) => !committedEvents.has(entry));
      this._pendingArchiveBatch = null;
      this.lastArchive = Date.now();
      return true;
    } catch (error) {
      // Keep both the source entries and the pending batch descriptor. A
      // subsequent retry can finish the same commit without duplicating append.
      console.error("EpisodicMemory Archive Error:", error);
      return false;
    }
  }
}
