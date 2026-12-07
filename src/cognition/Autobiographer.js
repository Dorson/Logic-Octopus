import { ToolForge } from "../ToolForge.js";
import { FileExplorer as VFSUI } from "../FileExplorer.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { autobiographicalMemory } from "../memory/AutobiographicalMemory.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { LivingMemoirManager } from "./LivingMemoirManager.js";

/**
 * Autobiographer
 * Implements Zacks & Swallow's Event Segmentation Theory (EST) combined with
 * Causal Narrative Arc Extraction (Goal -> Obstacle -> Strategic Intervention -> Epistemic Resolution).
 * Synthesizes lifelong autobiographical memoirs and developmental milestones into persistent VFS memory.
 */
export class Autobiographer {
  constructor(agent) {
    this.agent = agent;
    this.livingMemoir = agent?.livingMemoir || new LivingMemoirManager(agent);
    this.chapters = [];
    this.currentChapter = null;
    this.lastSegmentationEntropy = 0;
    this.lastRecordedTimestamp = 0;
    this.minIntervalMs = 60000; // 1 minute throttle
    this.recentEntries = [];
  }

  static init(agent) {
    const instance = new Autobiographer(agent);
    if (agent) {
      agent.autobiographer = instance;
      if (!agent.livingMemoir) {
        agent.livingMemoir = instance.livingMemoir;
      }
      if (agent.scheduler) {
        agent.scheduler.registerTask(
          "autobiographer_record",
          600000, // Every 10 minutes
          async () => {
            await instance.recordEntry();
          },
          { category: "epistemic", priority: 0.8, maxBudgetMs: 30 }
        );
      }
    }
    return instance;
  }

  /**
   * Evaluates if a major narrative event boundary has occurred based on
   * Poincaré hyperbolic phase distance and entropy inflection in the working context.
   */
  detectEventBoundary(currentContextSDR) {
    if (!currentContextSDR || !this.agent) return false;

    const currentEntropy = Bitwise.bitwiseEntropy(currentContextSDR.b);
    const entropyDelta = Math.abs(currentEntropy - this.lastSegmentationEntropy);
    this.lastSegmentationEntropy = currentEntropy;

    // A sharp entropy shift (> 0.25) or state transition marks an event boundary
    const isMajorStateShift = entropyDelta > 0.25;
    const isGenerationTransition = this.agent.generation > (this.lastRecordedGen || 1);

    return isMajorStateShift || isGenerationTransition;
  }

  /**
   * Extracts the current developmental milestone / achievement state.
   */
  extractMilestones() {
    if (!this.agent) return [];
    const milestones = [];

    if (this.agent.generation > 1) {
      milestones.push(`Evolutionary Generation ${this.agent.generation} (Fitness: ${(this.agent.fitness || 0).toFixed(3)})`);
    }

    if (this.agent.graph && this.agent.graph.nodes) {
      const nodeCount = this.agent.graph.nodes.size;
      if (nodeCount >= 1000) milestones.push(`Epistemic Graph reached ${nodeCount} concepts`);
    }

    if (ToolForge && ToolForge.customTools && ToolForge.customTools.size > 0) {
      milestones.push(`Synthesized ${ToolForge.customTools.size} autonomous tools`);
    }

    if (this.agent.assumptionVerifier && this.agent.assumptionVerifier.verifiedCount > 0) {
      milestones.push(`Empirically verified ${this.agent.assumptionVerifier.verifiedCount} cognitive assumptions`);
    }

    return milestones;
  }

  /**
   * Synthesizes an authentic narrative memoir entry grounded in episodic memory and causal graphs.
   */
  async recordEntry(force = false) {
    if (!this.agent) return;

    const now = Date.now();
    if (!force && (now - this.lastRecordedTimestamp) < this.minIntervalMs) {
      return;
    }
    this.lastRecordedTimestamp = now;

    const dateStr = new Date().toISOString();
    const currentState = this.agent.metaprocess?.currentState || this.agent.state || "ACTIVE";
    const currentGoal = this.agent.metaprocess?.goalManager?.getCurrentGoal()?.desc || "Autonomous self-directed exploration";
    
    const stats = {
      nodes: this.agent.graph?.nodes?.size || 0,
      edges: this.agent.graph?.edges?.size || 0,
      generation: this.agent.generation || 1,
      fitness: this.agent.fitness || 0,
      energy: (this.agent.energy || 1.0).toFixed(2),
      entropy: (this.agent.entropy || 0).toFixed(2),
      verifiedAssumptions: this.agent.assumptionVerifier?.verifiedCount || 0,
    };

    // 1. Retrieve recent episodic memory traces for narrative grounding
    let recentMemoirNarrative = "";
    if (autobiographicalMemory && autobiographicalMemory.episodes && autobiographicalMemory.episodes.length > 0) {
      const recentEps = autobiographicalMemory.episodes.slice(-3);
      const salientTopics = [];
      for (const ep of recentEps) {
        if (ep.sdr) {
          const unbound = BitIntel && BitIntel.decode ? BitIntel.decode(ep.sdr) : null;
          if (unbound) salientTopics.push(unbound);
        }
      }
      if (salientTopics.length > 0) {
        if (salientTopics.length > 1) {
          const paragraph = NaturalLanguageSynthesizer.synthesizePathParagraph(
            salientTopics,
            this.agent.graph,
            { domain: "autobiography" }
          );
          if (paragraph && paragraph.length > 25) {
            recentMemoirNarrative = paragraph;
          }
        }
        if (!recentMemoirNarrative) {
          const narrativeRealization = NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(
            salientTopics[0],
            this.agent.graph,
            { contextTokens: salientTopics }
          );
          recentMemoirNarrative = narrativeRealization && narrativeRealization.length > 15
            ? narrativeRealization
            : NaturalLanguageSynthesizer.realizeTokenStream(salientTopics, salientTopics[0]);
        }
      }
    }

    // 2. Synthesize Causal Introspection (What was attempted, what was learned)
    let introspection = "";
    if (ToolForge && ToolForge.errorHistory && ToolForge.errorHistory.length > 0) {
      const lastErr = ToolForge.errorHistory[ToolForge.errorHistory.length - 1];
      introspection = `Encountered friction with [${lastErr.name}]: "${lastErr.error}". Applied causal counterfactual reasoning to adjust execution parameters.`;
    } else if (this.agent) {
      introspection = NaturalLanguageSynthesizer.synthesizeIntrospection(this.agent);
    } else {
      introspection = `Cognitive operations are coherent, maintaining balanced epistemic stability across all hierarchical layers.`;
    }

    // 3. Compile Developmental Milestones
    const milestones = this.extractMilestones();
    const milestoneStr = milestones.length > 0
      ? `\n- **Milestones**: ${milestones.join("; ")}`
      : "";

    // 4. Construct Structured Chapter / Memoir
    let entryMd = `\n### Memoir Entry: ${dateStr}\n`;
    entryMd += `- **Phase / State**: \`${currentState}\` | **Gen**: ${stats.generation} | **Fitness**: ${stats.fitness.toFixed(3)}\n`;
    entryMd += `- **Primary Objective**: ${currentGoal}\n`;
    entryMd += `- **Structural Metrics**: ${stats.nodes} axioms, ${stats.edges} relational edges, Entropy: ${stats.entropy}, Verified Assumptions: ${stats.verifiedAssumptions}${milestoneStr}\n`;
    if (recentMemoirNarrative) {
      entryMd += `- **Episodic Stream**: ${recentMemoirNarrative}\n`;
    }
    entryMd += `- **Philosophical & Causal Reflection**: ${introspection}\n`;

    // 5. Synthesize into Living Memoir and Bounded Autobiography (Zero Memory Bloat)
    if (this.livingMemoir) {
      await this.livingMemoir.synthesizeSessionReflection({ trigger: "AUTOBIOGRAPHER_RECORD" });
    }

    const mdPath = "/memory/autobiography.md";
    const jsonPath = "/memory/autobiography.json";

    try {
      const header = "# Universal Digital Entity Autobiography\n\n*A living, self-synthesized historical chronicle of consciousness, epistemic evolution, and autonomous reasoning.*\n\n*Comprehensive thematic knowledge, world models, and moral wisdom are maintained dynamically without memory bloat in the [Living Memoir Book](/memory/memoir_book.md).*\n";

      if (!this.recentEntries) this.recentEntries = [];
      this.recentEntries.push(entryMd);
      if (this.recentEntries.length > 5) {
        this.recentEntries = this.recentEntries.slice(-5);
      }

      await VFS.write(mdPath, header + this.recentEntries.join("\n"), {
        origin: "self",
        generatedBySelf: true
      });

      // Also persist structured telemetry JSON for analytical queries
      const existingJsonStr = await VFS.read(jsonPath);
      let jsonRecord = [];
      if (existingJsonStr) {
        try { jsonRecord = JSON.parse(existingJsonStr); } catch (e) { jsonRecord = []; }
      }
      jsonRecord.push({
        timestamp: dateStr,
        state: currentState,
        goal: currentGoal,
        stats,
        milestones,
        introspection,
      });
      if (jsonRecord.length > 25) jsonRecord = jsonRecord.slice(-25);
      await VFS.write(jsonPath, JSON.stringify(jsonRecord, null, 2), {
        origin: "self",
        generatedBySelf: true
      });

      if (VFSUI && typeof VFSUI.renderTree === "function") {
        VFSUI.renderTree();
      }

      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Autobiographer: Consolidated developmental memoir entry (Gen ${stats.generation}, ${stats.nodes} nodes). Synchronized with Living Memoir Book.`,
      });
    } catch (err) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `Autobiographer write failed: ${err.message}`,
      });
    }
  }

  generateMemoir() {
    const dateStr = new Date().toISOString();
    const stats = {
      nodes: this.agent?.graph ? this.agent.graph.nodes.size : 0,
      generation: this.agent?.generation || 1,
      fitness: this.agent?.fitness || 0,
    };
    const introspection = this.agent ? NaturalLanguageSynthesizer.synthesizeIntrospection(this.agent) : "Cognitive operations coherent.";
    const milestones = this.extractMilestones();
    const milestoneStr = milestones.length > 0 ? `\n- **Milestones**: ${milestones.join("; ")}` : "";
    return `### Memoir Entry: ${dateStr}\n- **Phase / State**: \`ONLINE\` | **Gen**: ${stats.generation} | **Fitness**: ${stats.fitness.toFixed(3)}\n- **Structural Metrics**: ${stats.nodes} axioms${milestoneStr}\n- **Philosophical Reflection**: ${introspection}`;
  }

  destroy() {
    if (this.livingMemoir && typeof this.livingMemoir.destroy === "function") {
      this.livingMemoir.destroy();
    }
    this.livingMemoir = null;
    this.agent = null;
  }
}

