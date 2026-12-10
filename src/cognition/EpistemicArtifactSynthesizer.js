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
    const internalStatus = thoughtData.verificationStatus || options.verificationStatus || "FRONTIER";
    const ledger = this.agent?.epistemicEvidenceLedger;
    let evidenceValidation = null;
    const evidenceReceipt = thoughtData.evidenceReceipt || options.evidenceReceipt || null;
    if (ledger && typeof ledger.consumeReceipt === "function" && evidenceReceipt) {
      try {
        evidenceValidation = ledger.consumeReceipt(evidenceReceipt, premise);
      } catch (_) {
        evidenceValidation = null;
      }
    }
    const evidenceValidated = evidenceValidation?.validated === true;
    const status = evidenceValidated && typeof evidenceValidation.status === "string"
      ? evidenceValidation.status
      : "UNVERIFIED_INTERNAL";
    const evidenceGain = evidenceValidated && Number.isFinite(evidenceValidation.evidenceGain)
      ? Number(Math.max(0, Math.min(1, evidenceValidation.evidenceGain)).toFixed(3))
      : 0;
    const internalProgressScore = Number.isFinite(thoughtData.internalProgressScore)
      ? Number(Math.max(0, Math.min(1, thoughtData.internalProgressScore)).toFixed(3))
      : 0;

    const wisdomScore = this.agent?.thoughtSelector?.wisdomScore || 0;
    const wisdomStatus = this.agent?.thoughtSelector?.getWisdomStatus?.() || { wisdomTitle: "Nascent Mind", maturityPct: 0.1 };

    // Internal "[PROVEN]" tags describe model support, not externally verified theorems.
    const rawSteps = thoughtData.steps || options.steps || [];
    const provisionalPropositions = rawSteps
      .filter(s => s && (s.tag === "[PROVEN]" || s.tag === "[DISPROVEN]"))
      .map(s => ({
        claimId: String(s.claimId || s.id || ""),
        concept: s.concept || "unnamed",
        statement: s.premise || "",
        internalTag: s.tag,
        polarity: s.polarity || "[POSITIVE]",
        relation: s.relation || "candidate_entails",
        internalConfidence: typeof s.entailment === "number" ? Number(s.entailment.toFixed(2)) : null
      }));
    const validatedClaimIds = new Set(
      Array.isArray(evidenceValidation?.validatedClaimIds)
        ? evidenceValidation.validatedClaimIds.map(String)
        : []
    );
    const theorems = provisionalPropositions
      .filter(p => evidenceValidated && p.claimId && validatedClaimIds.has(p.claimId))
      .map(p => ({
        claimId: p.claimId,
        concept: p.concept,
        statement: p.statement,
        tag: p.internalTag,
        polarity: p.polarity,
        relation: p.relation,
        confidence: p.internalConfidence
      }));

    // Generated triads remain candidate syntheses unless the receipt names this conflict.
    const rawTriads = thoughtData.dialecticTriads || options.dialecticTriads || [];
    const candidateSyntheses = rawTriads.map(t => ({
      thesis: t.thesis,
      antithesis: t.antithesis,
      synthesis: t.synthesis,
      context: t.context || "",
      epistemicallyResolved: false,
      evidenceGrounded: false
    }));
    const validatedConflictIds = new Set(
      Array.isArray(evidenceValidation?.validatedConflictIds)
        ? evidenceValidation.validatedConflictIds.map(String)
        : []
    );
    const dialecticTriads = candidateSyntheses
      .filter((t, index) => {
        const raw = rawTriads[index];
        return evidenceValidated && raw?.conflictId && validatedConflictIds.has(String(raw.conflictId));
      })
      .map(t => ({ ...t, epistemicallyResolved: true, evidenceGrounded: true }));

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
      internalStatus,
      evidenceValidated,
      evidenceGain,
      internalProgressScore,
      wisdom: {
        score: wisdomScore,
        title: wisdomStatus.wisdomTitle,
        maturityPct: wisdomStatus.maturityPct
      },
      theorems,
      provisionalPropositions,
      dialecticTriads,
      candidateSyntheses,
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
        internalStatus: artifact.internalStatus,
        evidenceValidated: artifact.evidenceValidated,
        evidenceGain: artifact.evidenceGain,
        internalProgressScore: artifact.internalProgressScore,
        theoremsCount: artifact.theorems.length,
        provisionalPropositionsCount: artifact.provisionalPropositions.length,
        dialecticCount: artifact.dialecticTriads.length,
        candidateSynthesisCount: artifact.candidateSyntheses.length,
        jsonFile: jsonPath,
        mdFile: mdPath
      });

      // Update consolidated /memory/knowledge_synthesis.json
      if (artifact.evidenceValidated && (theorems.length > 0 || dialecticTriads.length > 0)) {
        await this._updateKnowledgeSynthesis(artifact);
      }

      // Append concise audit line to scratchpad
      await VFS.append(
        "/memory/scratchpad.txt",
        `\n[Artifact Committed] #${artifact.index} "${artifact.premise}" -> ${artifact.status} (Validated: ${artifact.evidenceValidated}, Evidence Gain: ${artifact.evidenceGain}, Internal Progress: ${artifact.internalProgressScore}, Provisional Propositions: ${artifact.provisionalPropositions.length}, Theorems: ${artifact.theorems.length}, Candidate Syntheses: ${artifact.candidateSyntheses.length})\n`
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
      `**Epistemic Status**: \`${artifact.status}\`  `,
      `**Independent Evidence Validated**: ${artifact.evidenceValidated}  `,
      `**Validated Evidence Gain**: ${artifact.evidenceGain}  `,
      `**Internal Progress Score**: ${artifact.internalProgressScore}  `,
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

    if (artifact.provisionalPropositions.length > 0) {
      lines.push(`## Provisional Internal Propositions`);
      for (const proposition of artifact.provisionalPropositions) {
        lines.push(`- **${proposition.internalTag}** ${proposition.concept}: ${proposition.statement} (internal confidence: ${proposition.internalConfidence ?? "unrated"})`);
      }
      lines.push(``);
    }

    if (artifact.candidateSyntheses.length > 0) {
      lines.push(`## Candidate Dialectic Syntheses (Not Factually Resolved)`);
      for (const tri of artifact.candidateSyntheses) {
        lines.push(`- **Thesis**: ${tri.thesis}`);
        lines.push(`  **Antithesis**: ${tri.antithesis}`);
        lines.push(`  **Candidate synthesis**: *${tri.synthesis}*`);
        lines.push(`  **Evidence grounded**: No`);
      }
      lines.push(``);
    }

    if (artifact.dialecticTriads.length > 0) {
      lines.push(`## Independently Validated Dialectic Resolutions`);
      for (const tri of artifact.dialecticTriads) {
        lines.push(`- **Thesis**: ${tri.thesis}`);
        lines.push(`  **Antithesis**: ${tri.antithesis}`);
        lines.push(`  **Validated synthesis**: *${tri.synthesis}*`);
      }
      lines.push(``);
    }

    if (artifact.cortexConsensus && Array.isArray(artifact.cortexConsensus.opinions) && artifact.cortexConsensus.opinions.length > 0) {
      lines.push(`## Internal Cortex Agreement (Not Independent Evidence)`);
      lines.push(`*Internal Agreement Score* (not factual confidence): ${artifact.cortexConsensus.confidence}  `);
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
        // Preserve the model's internal agreement score, but never label it factual
        // confidence or independent evidence.
        confidence: Number.isFinite(lastConsensus.confidence)
          ? Number(lastConsensus.confidence.toFixed(2))
          : 0.5,
        confidenceType: "internal_agreement_score",
        evidenceValidated: false,
        epistemicEntropy: Number.isFinite(lastConsensus.epistemicEntropy)
          ? Number(lastConsensus.epistemicEntropy.toFixed(3))
          : null,
        entropyType: "internal_representation_metric",
        synthesizedText: `Internal cortex agreement only (not independent evidence): ${lastConsensus.synthesizedText || "No synthesis text available."}`,
        opinions: lastConsensus.opinions.map(op => ({
          source: op.source || "Cortex",
          confidence: Number.isFinite(op.confidence) ? Number(op.confidence.toFixed(2)) : 0.5,
          confidenceType: "internal_opinion_score",
          evidenceValidated: false,
          message: `Internal opinion only (not independent evidence): ${op.message || "No message supplied."}`
        }))
      };
    }

    // Fallback: registered cortices are components of one system, not independent reviewers.
    const cortexList = interplay?.registeredCortexes
      ? Array.from(interplay.registeredCortexes.keys())
      : ["Logic", "Memory", "Compassion", "Decision", "Discovery", "WorldModel", "Language"];

    return {
      confidence: 0.5,
      confidenceType: "internal_agreement_score",
      evidenceValidated: false,
      epistemicEntropy: null,
      entropyType: "internal_representation_metric",
      synthesizedText: "No independent source evidence is attached; these are internal components, not external reviewers.",
      opinions: cortexList.map(name => ({
        source: name,
        confidence: 0.5,
        confidenceType: "internal_opinion_score",
        evidenceValidated: false,
        message: `${name} is an internal component; no independent source evidence is attached.`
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
