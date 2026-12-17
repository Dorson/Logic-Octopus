import { SDR } from "../core/structs.js";
import { RNG, Sys, Bitwise } from "../utils.js";
import { VM } from "../core/VM.js";
import { bus } from "../bus.js";
import { MemoryCondenser } from "./MemoryCondenser.js";
import { autobiographicalMemory } from "../memory/AutobiographicalMemory.js";
import { BitwiseHRR } from "../memory/BitwiseHRR.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

const FLAG_PROTECTED = 32;

/**
 * SleepManager
 * Implements:
 * 1. Tononi & Cirelli's Synaptic Homeostasis Hypothesis (SHY): Selective global synaptic downscaling
 *    to restore signal-to-noise ratio and prevent 256-bit saturation.
 * 2. Two-Stage Memory Consolidation (Diekelmann & Born): Progressively transfers high-salience
 *    episodic working memory traces into Octet Forest semantic prototypes (L0 -> L1 -> L2 -> L3).
 * 3. REM Counterfactual Dream Recombination: Offline associative synthesis using cellular automata drift
 *    to discover creative pathways for unresolved cognitive bottlenecks.
 */
export class SleepManager {
  constructor(agent) {
    this.agent = agent;
    this.isSleeping = false;
    this.sleepCycles = 0;
  }

  /**
   * Triggers a comprehensive deep sleep & REM consolidation cycle.
   */
  async enterDeepSleep() {
    if (this.isSleeping) return;
    this.isSleeping = true;
    bus.emit("SYS_LOG", { type: "SLEEP", msg: "Entering Deep Sleep Mode (Synaptic Homeostasis & Episodic Consolidation)..." });
    
    try {
      // 1. Synaptic Homeostasis (SHY): Proportional synaptic downscaling
      await this.applySynapticHomeostasis();

      // 2. Semantic Deduplication
      await MemoryCondenser.deduplicate(this.agent);
      
      // 3. Two-Stage Episodic Replay (Spindle Replay)
      await this.replayEpisodicMemories();

      // 4. Neocortical Consolidation into Octet Forest Canopies
      await this.consolidateNeocorticalPrototypes();
      
      // 5. REM Counterfactual Dream Exploration
      await this.simulateREMDreams();

      // 6. Semantic Space Re-indexing & Compression
      await MemoryCondenser.compressSemanticSpace(this.agent);
      
      // 7. Consolidate tagged synapses (Synaptic Tagging and Capture - STC)
      if (BitIntel && BitIntel.ensemble) {
        BitIntel.ensemble.consolidateTags(1.0);
        BitIntel.ensemble.decayTags();
      }
      
      this.sleepCycles++;
      const consolidationSentence = `Deep Sleep memory consolidation cycle #${this.sleepCycles} completed: Restored synaptic signal-to-noise ratio via Tononi homeostatic downscaling, distilled high-salience episodic traces into neocortical prototypes, and synthesized counterfactual REM associations.`;

      bus.emit("SYS_LOG", { type: "SLEEP", msg: `Deep Sleep completed (Cycle ${this.sleepCycles}). Waking up with restored synaptic fidelity. (${consolidationSentence})` });

      if (this.agent && this.agent.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          consolidationSentence,
          this.agent.graph,
          { blf: 0.95, sleepConsolidation: true }
        );
      }

      // Synthesize high-salience learned concepts into Living Memoir Book
      if (this.agent?.livingMemoir) {
        await this.agent.livingMemoir.synthesizeSessionReflection({ trigger: "DEEP_SLEEP" });
      }
    } catch (e) {
      bus.emit("SYS_LOG", { type: "ERR", msg: `Sleep interrupted: ${e.message}` });
    } finally {
      this.isSleeping = false;
    }
  }

  /**
   * Tononi & Cirelli's Synaptic Homeostasis (SHY):
   * Proportionally downscales node activations and belief values to prune background noise
   * while preserving protected, verified, and high-salience concepts.
   * Operates modularly per cognitive chunk to eliminate event-loop freezing.
   */
  async applySynapticHomeostasis() {
    if (!this.agent || !this.agent.graph || !this.agent.graph.nodes) return;

    let downscaledCount = 0;
    let prunedNoiseCount = 0;
    const downscaleFactor = 0.85; // Multiplicative decay
    const chunkManager = this.agent.graph.chunkManager;

    // 1. Prioritize active nodes that experienced excitation during the wake cycle
    if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
      for (const id of this.agent.graph.activeNodeSet) {
        const node = this.agent.graph.nodes.get(id);
        if (!node || (node.flags & FLAG_PROTECTED) !== 0) continue;
        if (node.act !== undefined) {
          node.act *= downscaleFactor;
        }
        if (node.blf !== undefined && Math.abs(node.blf - 0.5) > 0.05) {
          node.blf = 0.5 + (node.blf - 0.5) * downscaleFactor;
          downscaledCount++;
        }
      }
    }

    if (chunkManager && chunkManager.chunks.size > 0) {
      // Chunk-based modular homeostasis
      for (const chunk of chunkManager.chunks.values()) {
        const toDeleteChunk = [];
        for (const id of chunk.nodeIds) {
          const node = this.agent.graph.nodes.get(id);
          if (!node) continue;
          if ((node.flags & FLAG_PROTECTED) !== 0) continue;

          if (node.act !== undefined) {
            node.act *= downscaleFactor;
          }

          if (node.blf !== undefined && Math.abs(node.blf - 0.5) > 0.05) {
            node.blf = 0.5 + (node.blf - 0.5) * downscaleFactor;
            downscaledCount++;
          }

          if ((node.act || 0) < 0.01 && (node.blf || 0.5) < 0.2 && (!node.oIds || node.oIds.length === 0)) {
            toDeleteChunk.push(id);
          }
        }

        for (const id of toDeleteChunk) {
          if (this.agent.graph.nodes.has(id)) {
            this.agent.graph.deleteNode(id);
            prunedNoiseCount++;
          }
        }

        chunkManager.dirtyChunks.add(chunk.id);
        chunk.dirty = true;
        await Sys.yield();
      }
    } else {
      let cnt = 0;
      let startTime = performance.now();
      const toDelete = [];

      for (const [id, node] of this.agent.graph.nodes.entries()) {
        if (!node) continue;
        // Skip protected nodes (axioms, core ethics, hard-coded ground truth)
        if ((node.flags & FLAG_PROTECTED) !== 0) continue;

        // Downscale ephemeral activation
        if (node.act !== undefined) {
          node.act *= downscaleFactor;
        }

        // Regress un-reinforced belief toward baseline uncertainty (0.5)
        if (node.blf !== undefined && Math.abs(node.blf - 0.5) > 0.05) {
          node.blf = 0.5 + (node.blf - 0.5) * downscaleFactor;
          downscaledCount++;
        }

        // Identify negligible orphaned activations for deferred pruning
        if ((node.act || 0) < 0.01 && (node.blf || 0.5) < 0.2 && (!node.oIds || node.oIds.length === 0)) {
          toDelete.push(id);
        }

        cnt++;
        if ((cnt & 255) === 0 && performance.now() - startTime > 4.0) {
          await Sys.yield();
          startTime = performance.now();
        }
      }

      // Deferred safe pruning outside iteration loop
      for (let i = 0; i < toDelete.length; i++) {
        if (i > 0 && (i & 15) === 0) {
          await Sys.yield();
        }
        if (this.agent.graph.nodes.has(toDelete[i])) {
          this.agent.graph.deleteNode(toDelete[i]);
          prunedNoiseCount++;
        }
      }
    }

    // Homeostatic reset of agent context SDR
    if (this.agent.ctxSDR) {
      this.agent.ctxSDR.sparsify(32);
    }

    // Dynamic Hebbian Synaptic Homeostasis & LTD Pruning
    if (BitIntel && BitIntel.hebbianRefinement) {
      const pruneRes = BitIntel.pruneDepressedSynapses(this.agent.graph, 0.08);
      if (pruneRes.prunedCount > 0) {
        bus.emit("SYS_LOG", {
          type: "SLEEP",
          msg: `Hebbian Synaptic Homeostasis: Pruned ${pruneRes.prunedCount} sub-threshold depressed synapses (${pruneRes.activeSynapses} active synapses preserved).`
        });
      }
    }

    bus.emit("SYS_LOG", {
      type: "SLEEP",
      msg: `Synaptic Homeostasis (SHY): Downscaled ${downscaledCount} synapses, pruned ${prunedNoiseCount} noise artifacts.`,
    });
  }

  /**
   * Replay high-value episodes through the ensemble network to generalize skills.
   * Uses chunked microtask batches with cooperative yielding to prevent event loop starvation and eliminate latency overhead.
   */
  async replayEpisodicMemories() {
    if (!autobiographicalMemory.episodes || autobiographicalMemory.episodes.length === 0) return;
    
    const episodes = autobiographicalMemory.episodes;
    const startIndex = Math.max(0, episodes.length - 60);
    const totalSample = episodes.length - startIndex;
    if (totalSample <= 0) return;

    let replayCount = 0;
    const CHUNK_SIZE = 20;

    for (let offset = 0; offset < totalSample; offset += CHUNK_SIZE) {
      const chunkEnd = Math.min(totalSample, offset + CHUNK_SIZE);
      
      for (let i = startIndex + offset; i < startIndex + chunkEnd; i++) {
        const ep = episodes[i];
        const nextEp = episodes[i + 1];
        if (!ep || !ep.sdr) continue;

        // Reconstruct unmasked semantic state from holographic trace
        const rawSDR = BitwiseHRR.unbindRight(ep.sdr, autobiographicalMemory.timeHash);
        const nextRawSDR = (nextEp && nextEp.sdr) ? BitwiseHRR.unbindRight(nextEp.sdr, autobiographicalMemory.timeHash) : null;

        if (BitIntel && BitIntel.ensemble) {
          const outSDR = BitIntel.ensemble.forward(rawSDR);
          BitIntel.ensemble.learn(rawSDR, outSDR);
          SDR.release(outSDR);
        }
        
        if (BitIntel && BitIntel.transformer && nextRawSDR) {
          const predictedSdr = BitIntel.transformer.predict(rawSDR);
          BitIntel.transformer.backProject(rawSDR, nextRawSDR, predictedSdr);
          SDR.release(predictedSdr);
        }
        
        if (this.agent && this.agent.reasoning && this.agent.reasoning.forwardModel && nextRawSDR && ep.action) {
          const actionSDR = this.agent.reasoning.forwardModel.encodeAction(ep.action, "");
          if (typeof this.agent.reasoning.forwardModel.trainTransition === "function") {
            this.agent.reasoning.forwardModel.trainTransition(rawSDR, actionSDR, nextRawSDR, ep.reward || 0.5);
          } else if (typeof this.agent.reasoning.forwardModel.learn === "function") {
            this.agent.reasoning.forwardModel.learn(rawSDR, actionSDR, nextRawSDR, ep.reward || 0.5);
          }
          SDR.release(actionSDR);
        }

        SDR.release(rawSDR);
        if (nextRawSDR) SDR.release(nextRawSDR);

        replayCount++;
      }

      await Sys.yield();
    }

    if (replayCount > 0) {
      bus.emit("SYS_LOG", { type: "SLEEP", msg: `Replayed ${replayCount} episodic memories in high-throughput generative spindle mode.` });
    }
  }

  /**
   * Two-Stage Neocortical Transfer:
   * Consolidates high-salience episodic traces into hierarchical Octet Forest prototypes (L1/L2).
   */
  async consolidateNeocorticalPrototypes() {
    if (!this.agent || !this.agent.graph || !autobiographicalMemory.episodes || autobiographicalMemory.episodes.length === 0) return;

    const salientEpisodes = autobiographicalMemory.episodes.filter(e => (e.entropy || 0) > 0.6).slice(-20);
    if (salientEpisodes.length === 0) return;

    let consolidatedClusters = 0;
    let startTime = performance.now();

    for (const ep of salientEpisodes) {
      if (!ep.sdr) continue;
      const rawSDR = BitwiseHRR.unbindRight(ep.sdr, autobiographicalMemory.timeHash);

      // Find nearest semantic centroid in graph
      const nearestId = this.agent.graph.findNearest(rawSDR, 0.4);
      if (nearestId) {
        const node = this.agent.graph.nodes.get(nearestId);
        if (node && node.sdr) {
          // Abstract into higher-level prototype
          Bitwise.or(node.sdr.b, rawSDR.b, node.sdr.b);
          node.sdr.sparsify(32);
          this.agent.graph.refreshNodeECC?.(node);
          node.blf = Math.min(0.95, (node.blf || 0.5) + 0.05);
          consolidatedClusters++;
        }
      }
      SDR.release(rawSDR);

      if (performance.now() - startTime > 4.0) {
        await Sys.yield();
        startTime = performance.now();
      }
    }

    if (consolidatedClusters > 0) {
      bus.emit("SYS_LOG", {
        type: "SLEEP",
        msg: `Neocortical Consolidation: Distilled ${consolidatedClusters} episodic traces into Octet Forest prototypes.`,
      });
    }
  }

  /**
   * REM Counterfactual Dream Recombination:
   * Offline associative synthesis using cellular automata drift to test problem solutions.
   */
  async simulateREMDreams() {
    if (!this.agent || !this.agent.dreaming) return;

    try {
      if (typeof this.agent.dreaming.startDreaming === "function") {
        await this.agent.dreaming.startDreaming();
      }
    } catch (err) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `REM Dream simulation warning: ${err.message}`,
      });
    }
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.isSleeping = false;
    this.agent = null;
  }
}

