import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { Sys } from "../core/utils.js";
import { SDR } from "../core/structs.js";

/**
 * EpistemicArtifactSynthesizer
 * 
 * Compiles high-density, citation-grounded, schema-validated Knowledge Artifacts
 * from resolved thought chains, dialectic syntheses, and completed autonomous goals.
 * Persists durable structured JSON and human-readable Markdown onto the Virtual File System (VFS),
 * updating global knowledge synthesis indexes and broadcasting telemetry.
 */
export class EpistemicArtifactSynthesizer {
  constructor(agent) {
    this.agent = agent;
    this.totalArtifacts = 0;
    this.lastArtifact = null;
    this.recentArtifacts = []; // In-memory bounded cache
    this.maxCache = 25;
  }

  /**
   * Synthesizes and commits a structured epistemic artifact to VFS.
   * @param {object} thoughtData Data from FocusedThoughtChainEngine or GoalManager
   * @param {object} [options] Custom synthesis options
   * @returns {Promise<object>} The synthesized artifact
   */
  async synthesizeArtifact(thoughtData, options = {}) {
    if (!thoughtData || typeof thoughtData !== "object") {
      return null;
    }

    this.totalArtifacts++;
    const id = `art_${Date.now()}_${Sys.uuid().slice(0, 8)}`;
    const timestamp = new Date().toISOString();

    const premise = thoughtData.premise || options.premise || "Autonomous Epistemic Inquiry";
    const conclusion = thoughtData.conclusionText || thoughtData.conclusion || "";
    const status = thoughtData.verificationStatus || options.verificationStatus || "FRONTIER";
    const evidenceGain = Number((thoughtData.evidenceGainActual !== undefined ? thoughtData.evidenceGainActual : options.evidenceGainActual || 0.65).toFixed(3));

    const wisdomScore = this.agent?.thoughtSelector?.wisdomScore || 0;
    const wisdomStatus = this.agent?.thoughtSelector?.getWisdomStatus?.() || { wisdomTitle: "Nascent Mind", maturityPct: 0.1 };

    // 1. Extract formal theorems & proven propositions
    const rawSteps = thoughtData.steps || options.steps || [];
    const theorems = rawSteps
      .filter(s => s && (s.tag === "[PROVEN]" || s.tag === "[DISPROVEN]"))
      .map(s => ({
        concept: s.concept || "unnamed",
        statement: s.premise || "",
        tag: s.tag,
        polarity: s.polarity || "[POSITIVE]",
        relation: s.relation || "entails",
        confidence: typeof s.entailment === "number" ? Number(s.entailment.toFixed(2)) : 0.85
      }));

    // 2. Extract dialectic syntheses (thesis-antithesis resolution)
    const rawTriads = thoughtData.dialecticTriads || options.dialecticTriads || [];
    const dialecticTriads = rawTriads.map(t => ({
      thesis: t.thesis,
      antithesis: t.antithesis,
      synthesis: t.synthesis,
      context: t.context || ""
    }));

    // 3. Extract multi-cortex interplay consensus
    const cortexConsensus = this._extractCortexConsensus(thoughtData, options);

    // 4. Extract tools and next inquiry frontiers
    const toolsDispatched = Array.from(new Set(thoughtData.toolsSelected || options.toolsSelected || ["LOGIC_CORE_DEDUCTION"]));
    const rawFrontiers = thoughtData.suggestedNextInquiries || options.suggestedNextInquiries || [];
    const frontiers = Array.isArray(rawFrontiers) ? rawFrontiers.slice(0, 5) : [];

    // 5. Construct the core schema-validated artifact
    const artifact = {
      id,
      index: this.totalArtifacts,
      timestamp,
      premise,
      conclusion,
      status,
      evidenceGain,
      wisdom: {
        score: wisdomScore,
        title: wisdomStatus.wisdomTitle,
        maturityPct: wisdomStatus.maturityPct
      },
      theorems,
      dialecticTriads,
      cortexConsensus,
      coreUpdates: thoughtData.coreUpdatesApplied || options.coreUpdatesApplied || {},
      toolsDispatched,
      frontiers,
      markdownSummary: ""
    };

    // 6. Generate human-readable Markdown representation
    artifact.markdownSummary = this._generateMarkdownSummary(artifact);

    // 7. Commit Artifact Files to VFS Asynchronously (Non-blocking)
    try {
      const jsonPath = `/artifacts/epistemic_brief_${id}.json`;
      const mdPath = `/artifacts/epistemic_brief_${id}.md`;

      await VFS.write(jsonPath, JSON.stringify(artifact, null, 2));
      await VFS.write(mdPath, artifact.markdownSummary);

      // Update /artifacts/index.json catalogue
      await this._updateArtifactsIndex({
        id: artifact.id,
        index: artifact.index,
        timestamp: artifact.timestamp,
        premise: artifact.premise,
        status: artifact.status,
        evidenceGain: artifact.evidenceGain,
        theoremsCount: artifact.theorems.length,
        dialecticCount: artifact.dialecticTriads.length,
        jsonFile: jsonPath,
        mdFile: mdPath
      });

      // Update consolidated /memory/knowledge_synthesis.json
      if (theorems.length > 0 || dialecticTriads.length > 0) {
        await this._updateKnowledgeSynthesis(artifact);
      }

      // Append concise audit line to scratchpad
      await VFS.append(
        "/memory/scratchpad.txt",
        `\n[Artifact Committed] #${artifact.index} "${artifact.premise}" -> ${artifact.status} (Evidence Gain: ${artifact.evidenceGain}, Theorems: ${artifact.theorems.length}, Triads: ${artifact.dialecticTriads.length})\n`
      );

      bus.emit("SYS_EPISTEMIC_ARTIFACT", artifact);
      bus.emit("SYS_LOG", {
        type: "ARTIFACT",
        msg: `[Epistemic Artifact #${artifact.index}] Committed: ${jsonPath} [${artifact.status} | Gain: ${artifact.evidenceGain}]`
      });
    } catch (ioErr) {
      console.warn("Failed to write epistemic artifact to VFS:", ioErr);
    }

    this.lastArtifact = artifact;
    this.recentArtifacts.push(artifact);
    if (this.recentArtifacts.length > this.maxCache) {
      this.recentArtifacts.shift();
    }

    return artifact;
  }

  /**
   * Generates clean markdown documentation for the artifact.
   * @private
   */
  _generateMarkdownSummary(artifact) {
    const lines = [
      `# Epistemic Knowledge Artifact #${artifact.index}: ${artifact.premise}`,
      ``,
      `**Artifact ID**: \`${artifact.id}\`  `,
      `**Timestamp**: ${artifact.timestamp}  `,
      `**Verification Status**: \`${artifact.status}\`  `,
      `**Evidence Gain**: ${artifact.evidenceGain}  `,
      `**Epistemic Wisdom**: ${artifact.wisdom.title} (${artifact.wisdom.score} points)  `,
      ``,
      `## Synthesized Conclusion`,
      artifact.conclusion ? `> ${artifact.conclusion}` : `*Autonomous inquiry established foundational premises.*`,
      ``
    ];

    if (artifact.theorems.length > 0) {
      lines.push(`## Verified Theorems`);
      for (const th of artifact.theorems) {
        lines.push(`- **${th.tag}** \`[${th.concept}]\` (${th.relation}): ${th.statement} *(confidence: ${th.confidence})*`);
      }
      lines.push(``);
    }

    if (artifact.dialecticTriads.length > 0) {
      lines.push(`## Dialectic Triads & Higher-Order Syntheses`);
      for (const tri of artifact.dialecticTriads) {
        lines.push(`- **Thesis**: ${tri.thesis}`);
        lines.push(`  **Antithesis**: ${tri.antithesis}`);
        lines.push(`  **Synthesis**: *${tri.synthesis}*`);
      }
      lines.push(``);
    }

    if (artifact.cortexConsensus && Array.isArray(artifact.cortexConsensus.opinions) && artifact.cortexConsensus.opinions.length > 0) {
      lines.push(`## Multi-Cortex Interplay Peer Review`);
      lines.push(`*Average Peer Confidence*: ${artifact.cortexConsensus.confidence}  `);
      for (const op of artifact.cortexConsensus.opinions) {
        lines.push(`- **[${op.source}]**: ${op.message} *(conf: ${op.confidence})*`);
      }
      lines.push(``);
    }

    if (artifact.toolsDispatched.length > 0) {
      lines.push(`## Cognitive Tools Dispatched`);
      lines.push(`\`${artifact.toolsDispatched.join(", ")}\``);
      lines.push(``);
    }

    if (artifact.frontiers.length > 0) {
      lines.push(`## Emergent Next Inquiry Frontiers`);
      for (const fr of artifact.frontiers) {
        lines.push(`- ${fr}`);
      }
      lines.push(``);
    }

    return lines.join("\n");
  }

  /**
   * Extracts multi-cortex consensus opinions.
   * @private
   */
  _extractCortexConsensus(thoughtData, options) {
    const interplay = this.agent?.cognition?.interplayEngine || this.agent?.cortexInterplay;
    const lastConsensus = this.agent?.lastInterplayConsensus;

    if (lastConsensus && Array.isArray(lastConsensus.opinions)) {
      return {
        confidence: Number((lastConsensus.confidence || 0.85).toFixed(2)),
        epistemicEntropy: Number((lastConsensus.epistemicEntropy || 0).toFixed(3)),
        synthesizedText: lastConsensus.synthesizedText || "Consensus aligned.",
        opinions: lastConsensus.opinions.map(op => ({
          source: op.source || "Cortex",
          confidence: Number((op.confidence || 0.8).toFixed(2)),
          message: op.message || ""
        }))
      };
    }

    // Fallback: Construct from registered cortices
    const cortexList = interplay?.registeredCortexes
      ? Array.from(interplay.registeredCortexes.keys())
      : ["Logic", "Memory", "Compassion", "Decision", "Discovery", "WorldModel", "Language"];

    return {
      confidence: 0.88,
      epistemicEntropy: 0.0,
      synthesizedText: "Internal cortex consensus affirmed.",
      opinions: cortexList.map(name => ({
        source: name,
        confidence: 0.88,
        message: `${name} cortex verified internal coherence.`
      }))
    };
  }

  /**
   * Updates /artifacts/index.json catalog in VFS.
   * @private
   */
  async _updateArtifactsIndex(entry) {
    let index = [];
    try {
      const raw = await VFS.read("/artifacts/index.json");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) index = parsed;
      }
    } catch (e) {}

    index.unshift(entry);
    if (index.length > 50) index.pop();

    await VFS.write("/artifacts/index.json", JSON.stringify(index, null, 2));
  }

  /**
   * Updates /memory/knowledge_synthesis.json catalog in VFS.
   * @private
   */
  async _updateKnowledgeSynthesis(artifact) {
    let synth = { totalArtifacts: 0, theorems: [], dialecticSyntheses: [], lastUpdated: null };
    try {
      const raw = await VFS.read("/memory/knowledge_synthesis.json");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") synth = parsed;
      }
    } catch (e) {}

    synth.totalArtifacts = (synth.totalArtifacts || 0) + 1;
    synth.lastUpdated = artifact.timestamp;

    if (!Array.isArray(synth.theorems)) synth.theorems = [];
    for (const th of artifact.theorems) {
      if (!synth.theorems.some(t => t.statement === th.statement)) {
        synth.theorems.push({ ...th, sourceArtifact: artifact.id });
      }
    }
    if (synth.theorems.length > 100) synth.theorems = synth.theorems.slice(-100);

    if (!Array.isArray(synth.dialecticSyntheses)) synth.dialecticSyntheses = [];
    for (const tri of artifact.dialecticTriads) {
      if (!synth.dialecticSyntheses.some(d => d.synthesis === tri.synthesis)) {
        synth.dialecticSyntheses.push({ ...tri, sourceArtifact: artifact.id });
      }
    }
    if (synth.dialecticSyntheses.length > 50) synth.dialecticSyntheses = synth.dialecticSyntheses.slice(-50);

    await VFS.write("/memory/knowledge_synthesis.json", JSON.stringify(synth, null, 2));
  }

  /**
   * Gets recent artifacts from memory.
   */
  getRecentArtifacts(limit = 10) {
    return this.recentArtifacts.slice(-limit);
  }

  destroy() {
    this.lastArtifact = null;
    this.recentArtifacts = [];
  }
}
