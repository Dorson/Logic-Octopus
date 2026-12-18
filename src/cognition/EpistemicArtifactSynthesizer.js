import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { Sys } from "../core/utils.js";
import { requireVfsMutationSucceeded } from "../tools/VfsMutationContract.js";
import { SDR } from "../core/structs.js";

export const MAX_DURABLE_ARTIFACTS = 50;

export function isDurableEpistemicArtifact(artifact) {
  return Boolean(
    artifact?.evidenceValidated === true &&
    ((Array.isArray(artifact.theorems) && artifact.theorems.length > 0) ||
      (Array.isArray(artifact.dialecticTriads) && artifact.dialecticTriads.length > 0))
  );
}

/**
 * EpistemicArtifactSynthesizer
 * 
 * Compiles high-density, citation-grounded, schema-validated Knowledge Artifacts
 * from resolved thought chains, dialectic syntheses, and completed autonomous goals.
 * Keeps ordinary reasoning artifacts ephemeral and persists only independently validated
 * knowledge as bounded structured JSON records in the Virtual File System (VFS).
 */
export class EpistemicArtifactSynthesizer {
  constructor(agent) {
    this.agent = agent;
    this.totalArtifacts = 0;
    this.lastArtifact = null;
    this.recentArtifacts = []; // In-memory bounded cache
    this.maxCache = 25;
    this._artifactIndexQueue = Promise.resolve();
    this._knowledgeSynthesisQueue = Promise.resolve();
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
    const evidenceValidation = thoughtData.evidenceValidation || options.evidenceValidation || null;
    const evidenceValidated = Boolean(
      ledger &&
      typeof ledger.isValidationRecord === "function" &&
      ledger.isValidationRecord(evidenceValidation) &&
      evidenceValidation?.validated === true
    );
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
      markdownSummary: "",
      persistenceStatus: "EPHEMERAL_UNVERIFIED",
      storagePath: null
    };

    // 6. Generate human-readable Markdown representation
    artifact.markdownSummary = this._generateMarkdownSummary(artifact);

    // Only independently validated propositions/resolutions become durable files.
    // Ordinary thought-chain output is already retained in the bounded thought log,
    // scratchpad and in-memory recentArtifacts cache.
    if (isDurableEpistemicArtifact(artifact)) {
      const jsonPath = "/artifacts/epistemic_brief_" + id + ".json";
      artifact.persistenceStatus = "DURABLE_VERIFIED";
      artifact.storagePath = jsonPath;
      let artifactWriteAccepted = false;
      let catalogueCommitted = false;

      const durableRecord = {
        schemaVersion: 1,
        id: artifact.id,
        index: artifact.index,
        timestamp: artifact.timestamp,
        premise: artifact.premise,
        conclusionSummary: artifact.conclusion,
        conclusionSummaryStatus: "INTERNAL_NOT_INDEPENDENTLY_VERIFIED",
        status: artifact.status,
        internalStatus: artifact.internalStatus,
        evidenceValidated: true,
        evidenceGain: artifact.evidenceGain,
        theorems: artifact.theorems,
        dialecticTriads: artifact.dialecticTriads,
        validationProvenance: {
          source: "EpistemicEvidenceLedger",
          validatedClaimIds: artifact.theorems.map(item => item.claimId),
          validatedDialecticCount: artifact.dialecticTriads.length
        },
        wisdom: artifact.wisdom,
        persistenceStatus: "DURABLE_VERIFIED",
        storagePath: jsonPath
      };

      try {
        requireVfsMutationSucceeded(
          await VFS.write(jsonPath, JSON.stringify(durableRecord, null, 2), {
            origin: "self",
            isScratchpad: false,
            generatedBySelf: true
          }),
          "write",
          jsonPath
        );
        artifactWriteAccepted = true;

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
          mdFile: null
        });
        catalogueCommitted = true;
      } catch (ioErr) {
        // If the catalogue did not commit, roll back the just-written record.
        // Do not remove it after catalogue success: at that point it is durable.
        if (artifactWriteAccepted && !catalogueCommitted) {
          try {
            await VFS.delete(jsonPath);
            if (typeof VFS.save === "function") await VFS.save();
          } catch (rollbackError) {
            console.warn("Epistemic artifact rollback could not complete:", rollbackError);
          }
        }
        artifact.persistenceStatus = "PERSISTENCE_FAILED";
        artifact.storagePath = null;
        console.warn("Failed to commit verified epistemic artifact to VFS:", ioErr);
      }

      if (catalogueCommitted) {
        try {
          await this._updateKnowledgeSynthesis(artifact);
        } catch (synthesisError) {
          // The verified artifact itself remains committed; report a separate
          // aggregate-update failure rather than pretending the record vanished.
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: "Verified artifact was stored, but the knowledge synthesis aggregate did not update: " +
              String(synthesisError?.message || synthesisError).slice(0, 240)
          });
        }

        try {
          requireVfsMutationSucceeded(
            await VFS.append(
              "/memory/scratchpad.txt",
              "\n[Verified Artifact] #" + artifact.index + " \"" + artifact.premise +
                "\" -> " + artifact.status + " (evidence gain: " + artifact.evidenceGain + ")\n",
              { origin: "self", isScratchpad: true, generatedBySelf: true }
            ),
            "append",
            "/memory/scratchpad.txt"
          );
        } catch (logError) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: "Verified artifact summary could not be appended to the scratchpad."
          });
        }

        bus.emit("SYS_LOG", {
          type: "ARTIFACT",
          msg: "[Epistemic Artifact #" + artifact.index + "] Committed: " +
            jsonPath + " [" + artifact.status + " | Gain: " + artifact.evidenceGain + "]"
        });
      }
    } else {
      artifact.persistenceStatus = "EPHEMERAL_UNVERIFIED";
      artifact.storagePath = null;
    }

    // Consumers can still inspect the bounded in-memory object, but a storage
    // path is exposed only when a verified artifact was actually committed.
    bus.emit("SYS_EPISTEMIC_ARTIFACT", artifact);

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
    const operation = () => this._updateArtifactsIndexSerial(entry);
    const queued = this._artifactIndexQueue.catch(() => {}).then(operation);
    this._artifactIndexQueue = queued.catch(() => {});
    return await queued;
  }

  async _updateArtifactsIndexSerial(entry) {
    const indexPath = "/artifacts/index.json";
    let index = [];
    const raw = await VFS.read(indexPath);

    if (raw) {
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        throw new Error("Artifact catalogue is invalid JSON; refusing to overwrite it: " + error.message);
      }
      if (!Array.isArray(parsed)) {
        throw new Error("Artifact catalogue must be a JSON array; refusing to overwrite it.");
      }
      index = parsed;
    }

    index.unshift(entry);
    const retained = index.slice(0, MAX_DURABLE_ARTIFACTS);
    const evicted = index.slice(MAX_DURABLE_ARTIFACTS);

    try {
      requireVfsMutationSucceeded(
        await VFS.write(indexPath, JSON.stringify(retained, null, 2), {
          origin: "self",
          isScratchpad: false,
          generatedBySelf: true
        }),
        "write",
        indexPath
      );

      // Commit the record and the index in one IndexedDB transaction. If the
      // transaction is unavailable or rejected, fail closed rather than
      // claiming that a durable artifact exists.
      if (typeof VFS.commitPathsToIndexedDB !== "function") {
        throw new Error("VFS does not expose an atomic durable commit for artifact records.");
      }
      const commit = await VFS.commitPathsToIndexedDB([entry.jsonFile, indexPath]);
      if (commit?.status !== "COMMITTED" || commit?.storage !== "INDEXEDDB") {
        throw new Error("VFS did not confirm the artifact/index IndexedDB commit.");
      }
    } catch (error) {
      // The strict transaction is atomic. Restore the in-memory catalogue to
      // the last committed version before the caller rolls back the new record.
      try {
        if (raw === null || raw === undefined) {
          await VFS.delete(indexPath);
        } else {
          requireVfsMutationSucceeded(
            await VFS.write(indexPath, raw, {
              origin: "self",
              isScratchpad: false,
              generatedBySelf: true
            }),
            "write",
            indexPath
          );
        }
        if (typeof VFS.save === "function") await VFS.save();
        if (VFS._dirtySet?.has(indexPath)) {
          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: "Artifact catalogue rollback is pending a VFS persistence retry."
          });
        }
      } catch (rollbackError) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "Artifact catalogue rollback could not complete: " +
            String(rollbackError?.message || rollbackError).slice(0, 240)
        });
      }
      throw error;
    }

    const retainedPaths = new Set(
      retained.flatMap(item => [item?.jsonFile, item?.mdFile].filter(Boolean))
    );
    const legacyArtifactPath = path =>
      typeof path === "string" &&
      /^\/artifacts\/epistemic_brief_[A-Za-z0-9_-]+\.(?:json|md)$/i.test(path);
    const deleteCandidates = new Set();

    for (const item of evicted) {
      for (const path of [item?.jsonFile, item?.mdFile]) {
        if (legacyArtifactPath(path) && !retainedPaths.has(path)) {
          deleteCandidates.add(path);
        }
      }
    }

    // The new index is already durably committed. Deletion failure can leave
    // an unindexed orphan, but cannot make a retained artifact unreachable.
    let deletedAny = false;
    for (const path of deleteCandidates) {
      if (!VFS.list("/artifacts/").includes(path)) continue;
      const deleted = await VFS.delete(path);
      if (!deleted && VFS.list("/artifacts/").includes(path)) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "Artifact retention could not delete an evicted file: " + path
        });
      } else {
        deletedAny = deletedAny || deleted;
      }
    }

    if (deletedAny && typeof VFS.save === "function") {
      await VFS.save();
      const pendingDeletes = [...deleteCandidates].filter(path => VFS._dirtySet?.has(path));
      if (pendingDeletes.length > 0) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "Artifact retention deletion remains pending for " + pendingDeletes.length + " file(s)."
        });
      }
    }

    return retained;
  }


  /**
   * Updates /memory/knowledge_synthesis.json catalog in VFS.
   * @private
   */
  async _updateKnowledgeSynthesis(artifact) {
    const operation = () => this._updateKnowledgeSynthesisSerial(artifact);
    const queued = this._knowledgeSynthesisQueue.catch(() => {}).then(operation);
    this._knowledgeSynthesisQueue = queued.catch(() => {});
    return await queued;
  }

  async _updateKnowledgeSynthesisSerial(artifact) {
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

    requireVfsMutationSucceeded(
      await VFS.write("/memory/knowledge_synthesis.json", JSON.stringify(synth, null, 2), {
        origin: "self", isScratchpad: true, generatedBySelf: true
      }),
      "write",
      "/memory/knowledge_synthesis.json"
    );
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
