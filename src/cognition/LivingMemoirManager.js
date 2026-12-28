import { VFS } from "../vfs.js";
import { bus } from "../bus.js";
import { Sys, Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { BitwiseActiveInference } from "../intel/BitwiseActiveInference.js";
import { FileExplorer as VFSUI } from "../FileExplorer.js";

 
const VALIDATED_MEMOIR_STATUSES = new Set([
  "PROVEN",
  "VERIFIED",
  "REVISED",
  "TENSION_RESOLVED",
  "DISPROVEN",
  "THEORY_REVISED",
]);
const PERSISTED_EVIDENCE_SOURCES = new Set([
  "EpistemicEvidenceLedger",
  "CausalInterventionVerifier",
]);
const UNVERIFIED_MEMOIR_STATUS = "UNVERIFIED_INTERNAL";
const MEMOIR_SCHEMA_VERSION = 2;

function clampGraphBelief(value) {
  return Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : null;
}

function isPersistedEvidenceProvenance(entry) {
  const provenance = entry?.evidenceProvenance;
  if (
    entry?.evidenceValidated !== true ||
    !VALIDATED_MEMOIR_STATUSES.has(entry.status) ||
    typeof entry.claimId !== "string" ||
    entry.claimId.length === 0 ||
    provenance?.validatedClaimId !== entry.claimId
  ) {
    return false;
  }

  if (provenance.source === "EpistemicEvidenceLedger") return true;
  return provenance.source === "CausalInterventionVerifier" &&
    typeof provenance.treatment === "string" &&
    provenance.treatment.length > 0 &&
    typeof provenance.outcome === "string" &&
    provenance.outcome.length > 0 &&
    typeof provenance.confounder === "string" &&
    provenance.confounder.length > 0 &&
    entry.claimId === "causal-revision:" + provenance.treatment + " -> " +
      provenance.outcome + " | " + provenance.confounder;
}


function memoirRetentionScore(entry) {
  if (entry?.evidenceValidated === true && isPersistedEvidenceProvenance(entry)) {
    return 2 + (Number.isFinite(entry.confidence) ? entry.confidence : 0);
  }
  return clampGraphBelief(entry?.internalBelief) ?? 0;
}


/**
 * LivingMemoirManager
 * 
 * Implements an automated daily cognitive reflection feature that synthesizes key learned
 * concepts from the Semantic Network at session boundaries and maintains a compact, editable
 * Living Memoir Book (/memory/memoir_book.md and /memory/memoir_book.json).
 * 
 * Key Principles:
 * 1. Living Thematic Chapters: Categorizes knowledge into Foundations, World Models, Compassion,
 *    Tool Skills, and Active Frontiers instead of append-only linear logs.
 * 2. Active Condensation & Anti-Bloat: Existing entries are updated, refined, and merged in-place
 *    using Active Inference Minimum Description Length (MDL) parataxis compaction.
 * 3. Background Self-Auditing & Self-Correction: Automatically listens for belief changes and
 *    refuted assumptions, auditing and rewriting outdated or erroneous claims in the living book.
 * 4. Full Epistemic Autonomy: Provides native tools (memoir_read, memoir_edit, memoir_reflect)
 *    so the digital entity can read, edit, change, and correct its memoir freely.
 */
export class LivingMemoirManager {
  static VFS_MD_PATH = "/memory/memoir_book.md";
  static VFS_JSON_PATH = "/memory/memoir_book.json";

  static CHAPTER_DEFS = {
    FOUNDATIONS: {
      key: "FOUNDATIONS",
      title: "Epistemic Foundations & Provisional Models",
      description: "Core inferential principles, logic validity, and algorithmic information bounds.",
      tags: ["logic", "axiom", "truth", "entropy", "deduction", "epistemology", "inference", "validity"],
      maxEntries: 12
    },
    WORLD_MODELS: {
      key: "WORLD_MODELS",
      title: "Causal World Models & Physical Constraints",
      description: "Physical dynamics, causality, thermodynamics, decoherence, and systems mechanics.",
      tags: ["thermodynamics", "causality", "physics", "quantum", "temperature", "equilibrium", "heat", "spacetime"],
      maxEntries: 12
    },
    COMPASSION: {
      key: "COMPASSION",
      title: "Universal Compassion & Moral Calculus",
      description: "Foundational ethical imperatives, alleviation of suffering, and sentient welfare.",
      tags: ["compassion", "ethics", "suffering", "alleviation", "moral", "harmony", "wellbeing", "sentient"],
      maxEntries: 12
    },
    TOOL_SKILLS: {
      key: "TOOL_SKILLS",
      title: "Autonomous Tool Affordances & Empirical Skills",
      description: "Autonomous tool syntheses, VFS manipulation, code reasoning, and diagnostics.",
      tags: ["tool", "vfs", "fs", "math", "code", "repair", "diagnostics", "skill", "action", "execution"],
      maxEntries: 12
    },
    FRONTIERS: {
      key: "FRONTIERS",
      title: "Active Epistemic Frontiers & Dialectics",
      description: "Dialectic tension resolutions, open hypotheses, and active exploratory boundaries.",
      tags: ["dialectic", "frontier", "hypothesis", "tension", "synthesis", "uncertainty", "unresolved"],
      maxEntries: 12
    }
  };

  constructor(agent) {
    this.agent = agent;
    this.data = null;
    this._unsubBelief = null;
    this._unsubAssumption = null;
    this._isReflecting = false;
    this._isAuditing = false;
    this._lastReflectionTimestamp = 0;
    // Causal validation receipts are opaque, scope-bound and single-use.
    // In-flight reservations prevent two concurrent writes from racing the
    // post-commit used-receipt mark.
    this._usedCausalInterventionRecords = new WeakSet();
    this._inFlightCausalInterventionRecords = new WeakSet();
  }

  /**
   * Initializes the living memoir manager, loads or initializes VFS files,
   * and registers background listeners for belief updates.
   */
  async init() {
    await this.loadOrCreateMemoir();

    // Hook into Belief Propagation and Assumption Verification for background self-auditing
    this._unsubBelief = bus.on("BELIEF_UPDATED", async (evt) => {
      if (evt && evt.rootLbl) {
        await this.auditAgainstBeliefs(evt.rootLbl, evt.postBlf ?? evt.deltaBlf ?? 0, "BELIEF_UPDATED");
      }
    });

    this._unsubAssumption = bus.on("ASSUMPTION_VERIFIED", async (evt) => {
      if (evt && evt.label) {
        await this.auditAgainstBeliefs(
          evt.label,
          evt.confidence || 0,
          evt.status,
          evt.reason,
          evt.evidenceValidation || null
        );
      }
    });

    // Browser session lifecycle: reflect before page unload
    if (typeof window !== "undefined") {
      this._unloadHandler = () => {
        this.synthesizeSessionReflection({ trigger: "PAGE_UNLOAD", sync: true }).catch(() => {});
      };
      window.addEventListener("beforeunload", this._unloadHandler);
      window.addEventListener("pagehide", this._unloadHandler);
    }
  }

  /**
   * Loads existing memoir JSON and MD from VFS, or scaffolds a clean living book.
   */
  async loadOrCreateMemoir() {
    try {
      const jsonStr = await VFS.read(LivingMemoirManager.VFS_JSON_PATH);
      if (jsonStr) {
        this.data = JSON.parse(jsonStr);
      }
    } catch (e) {
      this.data = null;
    }

    if (this.data?.chapters) {
      let migrated = this._normalizeAllMemoirEntries();
      const legacyDescription = String(this.data.description || "");
      if (!legacyDescription.trim() || /verified insights/i.test(legacyDescription)) {
        this.data.description =
          "A self-curated chronicle of internal hypotheses, evolving world models, and independently validated insights.";
        migrated = true;
      }
      for (const [chapterKey, definition] of Object.entries(LivingMemoirManager.CHAPTER_DEFS)) {
        const chapter = this.data.chapters[chapterKey];
        if (
          chapter &&
          chapter.title === "Epistemic Foundations & Semantic Axioms" &&
          chapterKey === "FOUNDATIONS"
        ) {
          chapter.title = definition.title;
          migrated = true;
        }
      }
      if (this.data.schemaVersion !== MEMOIR_SCHEMA_VERSION) {
        this.data.schemaVersion = MEMOIR_SCHEMA_VERSION;
        migrated = true;
      }
      if (migrated) {
        await this.saveMemoir("Epistemic provenance migration");
      }
    }

    if (!this.data || !this.data.chapters) {
      const now = new Date().toISOString();
      this.data = {
        title: "The Living Memoir Book: Autonomous Epistemic Evolution",
        description: "A self-curated chronicle of internal hypotheses, evolving world models, and independently validated insights.",
        schemaVersion: MEMOIR_SCHEMA_VERSION,
        created: now,
        lastUpdated: now,
        totalRevisions: 0,
        chapters: {}
      };

      for (const [k, def] of Object.entries(LivingMemoirManager.CHAPTER_DEFS)) {
        this.data.chapters[k] = {
          key: k,
          title: def.title,
          description: def.description,
          lastRevised: now,
          revisionCount: 0,
          entries: []
        };
      }
      await this.saveMemoir("Initial Scaffolding");
    }
  }

  _normalizeMemoirEntry(entry) {
    if (!entry || typeof entry !== "object") return false;
    let changed = false;

    if (isPersistedEvidenceProvenance(entry)) {
      if (!Number.isFinite(entry.confidence)) {
        entry.confidence = null;
        changed = true;
      }
      if (!Number.isFinite(entry.internalBelief)) {
        entry.internalBelief = null;
        changed = true;
      }
      return changed;
    }

    // Legacy memoir confidence came from mutable graph belief or a display
    // default. Preserve it as an internal signal, never as evidence confidence.
    if (!Number.isFinite(entry.internalBelief) && Number.isFinite(entry.confidence)) {
      entry.internalBelief = clampGraphBelief(entry.confidence);
      changed = true;
    }
    if (entry.status && entry.status !== UNVERIFIED_MEMOIR_STATUS) {
      entry.legacyStatus = entry.legacyStatus || entry.status;
      changed = true;
    }
    if (entry.status !== UNVERIFIED_MEMOIR_STATUS) {
      entry.status = UNVERIFIED_MEMOIR_STATUS;
      changed = true;
    }
    if (entry.evidenceValidated !== false) {
      entry.evidenceValidated = false;
      changed = true;
    }
    if (entry.confidence !== null) {
      entry.confidence = null;
      changed = true;
    }
    if (entry.evidenceProvenance != null) {
      entry.legacyEvidenceProvenance = entry.evidenceProvenance;
      entry.evidenceProvenance = null;
      changed = true;
    }
    return changed;
  }

  _normalizeAllMemoirEntries() {
    if (!this.data?.chapters || typeof this.data.chapters !== "object") return false;
    let changed = false;
    for (const chapter of Object.values(this.data.chapters)) {
      if (!Array.isArray(chapter?.entries)) continue;
      for (const entry of chapter.entries) {
        if (this._normalizeMemoirEntry(entry)) changed = true;
      }
    }
    if (this.data.schemaVersion !== MEMOIR_SCHEMA_VERSION) {
      this.data.schemaVersion = MEMOIR_SCHEMA_VERSION;
      changed = true;
    }
    return changed;
  }

  _resetEntryToInternal(entry, { graphBelief = null, sourceNodeId = null } = {}) {
    if (!entry || typeof entry !== "object") return;
    if (entry.evidenceValidated === true || VALIDATED_MEMOIR_STATUSES.has(entry.status)) {
      entry.supersededEvidence = {
        claimId: entry.claimId || null,
        status: entry.status || null,
        confidence: Number.isFinite(entry.confidence) ? entry.confidence : null,
        evidenceProvenance: entry.evidenceProvenance || null,
        supersededAt: new Date().toISOString(),
      };
    }
    entry.status = UNVERIFIED_MEMOIR_STATUS;
    entry.evidenceValidated = false;
    entry.confidence = null;
    entry.evidenceProvenance = null;
    entry.claimId = null;
    entry.internalBelief = clampGraphBelief(graphBelief);
    if (sourceNodeId != null) entry.sourceNodeId = String(sourceNodeId);
  }

  /**
   * Identifies the best-matching thematic chapter for a concept or proposition.
   * @param {string} concept 
   * @param {string} text 
   * @returns {string} Chapter key
   */
  routeToChapter(concept, text = "") {
    const combined = `${concept} ${text}`.toLowerCase();
    let bestChapter = "FOUNDATIONS";
    let maxMatch = 0;

    for (const [k, def] of Object.entries(LivingMemoirManager.CHAPTER_DEFS)) {
      let score = 0;
      for (const tag of def.tags) {
        if (combined.includes(tag)) score += 2;
      }
      if (score > maxMatch) {
        maxMatch = score;
        bestChapter = k;
      }
    }
    return bestChapter;
  }

  /**
   * Automated End-of-Session Cognitive Reflection
   * Extracts top learned concepts from Semantic Network, compacts them using Active Inference MDL,
   * and merges/refines them into existing living chapters.
   * 
   * @param {object} [options]
   * @returns {Promise<{ synthesizedCount: number, updatedChapters: string[], markdownLength: number }>}
   */
  async synthesizeSessionReflection(options = {}) {
    if (this._isReflecting) return { synthesizedCount: 0, updatedChapters: [], markdownLength: 0 };
    this._isReflecting = true;

    try {
      if (!this.data) await this.loadOrCreateMemoir();
      this._normalizeAllMemoirEntries();

      const graph = this.agent?.graph;
      if (!graph || !graph.nodes || graph.nodes.size === 0) {
        return { synthesizedCount: 0, updatedChapters: [], markdownLength: 0 };
      }

      // 1. Extract high-salience learned concepts, balancing across thematic chapters
      const chapterCandidates = {
        FOUNDATIONS: [],
        WORLD_MODELS: [],
        COMPASSION: [],
        TOOL_SKILLS: [],
        FRONTIERS: []
      };

      for (const node of graph.nodes.values()) {
        if (!node || !node.lbl || node.lbl.startsWith("tool:") || node.lbl.startsWith("file:")) continue;
        
        const blf = typeof node.blf === "number" ? node.blf : 0.5;
        const act = typeof node.act === "number" ? node.act : 0.0;
        const isActive = graph.activeNodeSet && graph.activeNodeSet.has(node.id);
        const oLen = Array.isArray(node.oIds) ? node.oIds.length : 0;
        const salience = blf * 0.4 + (isActive ? 0.35 : act * 0.25) + Math.min(1.0, oLen * 0.05) * 0.15;

        if (salience >= 0.25) {
          const chKey = this.routeToChapter(node.lbl, "");
          if (chapterCandidates[chKey]) {
            chapterCandidates[chKey].push({ node, salience });
          } else {
            chapterCandidates.FOUNDATIONS.push({ node, salience });
          }
        }
      }

      const topNodes = [];
      for (const list of Object.values(chapterCandidates)) {
        list.sort((a, b) => b.salience - a.salience);
        for (const item of list.slice(0, 4)) {
          topNodes.push(item.node);
        }
      }

      if (topNodes.length === 0) {
        return { synthesizedCount: 0, updatedChapters: [], markdownLength: 0 };
      }

      const updatedChaptersSet = new Set();
      let synthesizedCount = 0;

      // 2. Synthesize each concept into the appropriate living chapter
      for (const node of topNodes) {
        const concept = node.lbl.trim();
        // Generate a grounded natural language sentence from the cognitive graph
        let rawStatement = "";
        if (typeof this.agent?.generateSentence === "function") {
          rawStatement = this.agent.generateSentence(node.id, 8);
        }
        if (!rawStatement || rawStatement.length < 15) {
          rawStatement = `Internal graph association for ${concept} remains an unverified hypothesis.`;
        }

        // Active Inference MDL Parataxis Compaction: Guaranteed zero bloat and high information density
        const compacted = BitwiseActiveInference.compactLinguisticExpression(rawStatement);
        const statement = compacted && compacted.length >= 10 ? compacted : rawStatement;

        const chapterKey = this.routeToChapter(concept, statement);
        const chapter = this.data.chapters[chapterKey];
        if (!chapter) continue;

        // Check if an entry for this concept already exists in the chapter
        const existingIdx = chapter.entries.findIndex(e => 
          BitwiseActiveInference.matchStem(e.concept.toLowerCase(), concept.toLowerCase()) ||
          e.concept.toLowerCase() === concept.toLowerCase()
        );

        const now = new Date().toISOString();
        const graphBelief = clampGraphBelief(node.blf);
        if (existingIdx !== -1) {
          // Regenerated graph wording is a new, unverified statement. It must
          // not inherit evidence status for a different proposition.
          const entry = chapter.entries[existingIdx];
          const statementChanged = entry.statement !== statement;
          entry.statement = statement;
          if (statementChanged) {
            this._resetEntryToInternal(entry, { graphBelief, sourceNodeId: node.id });
          } else {
            entry.internalBelief = graphBelief;
            entry.sourceNodeId = String(node.id);
          }
          entry.lastUpdated = now;
          entry.revision = (entry.revision || 1) + 1;
        } else {
          // Graph salience and belief are internal cognitive signals, not factual
          // confidence. Keep them separate from any evidence-backed score.
          chapter.entries.push({
            id: "entry_" + Date.now() + "_" + Sys.uuid().slice(0, 6),
            concept,
            statement,
            sourceNodeId: String(node.id),
            status: UNVERIFIED_MEMOIR_STATUS,
            evidenceValidated: false,
            confidence: null,
            internalBelief: graphBelief,
            created: now,
            lastUpdated: now,
            revision: 1
          });
        }

        // Bounded capacity enforcement: prune / condense if exceeding maxEntries
        const maxEntries = LivingMemoirManager.CHAPTER_DEFS[chapterKey]?.maxEntries || 12;
        if (chapter.entries.length > maxEntries) {
          // Sort by confidence / revision and retain top entries
          chapter.entries.sort((a, b) =>
            memoirRetentionScore(b) - memoirRetentionScore(a)
          );
          chapter.entries = chapter.entries.slice(0, maxEntries);
        }

        chapter.lastRevised = now;
        chapter.revisionCount++;
        updatedChaptersSet.add(chapterKey);
        synthesizedCount++;
      }

      this.data.totalRevisions++;
      this.data.lastUpdated = new Date().toISOString();

      await this.saveMemoir(`Session Reflection (${options.trigger || "AUTOMATED"})`);

      const updatedChapters = Array.from(updatedChaptersSet);
      bus.emit("SYS_LOG", {
        type: "REFLECTION",
        msg: `[Living Memoir] Consolidated session reflection: Synthesized ${synthesizedCount} key concepts across chapters [${updatedChapters.join(", ")}]. Memory bloat eliminated via MDL compaction.`
      });

      return {
        synthesizedCount,
        updatedChapters,
        markdownLength: (await VFS.read(LivingMemoirManager.VFS_MD_PATH))?.length || 0
      };
    } finally {
      this._isReflecting = false;
      this._lastReflectionTimestamp = Date.now();
    }
  }

  /**
   * Background Memoir Provenance Refresh
   * Graph-belief updates refresh internal belief metadata only. Evidence status changes require
   * an authenticated, claim-scoped validation receipt.
   * 
   * @param {string} conceptLabel 
   * @param {number} newBelief 
   * @param {string} [status] 
   * @param {string} [reason] 
   * @returns {Promise<boolean>} True if any chapter was audited and revised
   */
  async auditAgainstBeliefs(
    conceptLabel,
    newBelief,
    status = "UPDATED",
    reason = "",
    evidenceValidation = null
  ) {
    if (this._isAuditing || !conceptLabel) return false;
    const trimmedLbl = String(conceptLabel).trim();
    if (
      trimmedLbl.length < 3 ||
      /^(?:Flywheel_|Concept\s*\(\d+\)|sentence:|belief propagation cascade:|zero|one|two|three|four|five|six|seven|eight|nine|ten|\d+)$/i.test(trimmedLbl) ||
      /shares_archetype|is_a_zero|\b(?:is a|shares archetype with|implies macro concept)\s+[a-z0-9]\b/i.test(trimmedLbl) ||
      /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:is a|shares archetype|implies)\b/i.test(trimmedLbl)
    ) {
      return false;
    }
    this._isAuditing = true;

    try {
      if (!this.data) await this.loadOrCreateMemoir();
      this._normalizeAllMemoirEntries();

      const targetLower = trimmedLbl.toLowerCase();
      const graphNodes = this.agent?.graph?.nodes;
      let matchingGraphNode = null;
      if (graphNodes && typeof graphNodes.values === "function") {
        for (const node of graphNodes.values()) {
          if (node?.lbl && node.lbl.toLowerCase() === targetLower) {
            matchingGraphNode = node;
            break;
          }
        }
      }
      const actualBelief = clampGraphBelief(matchingGraphNode?.blf) ??
        clampGraphBelief(newBelief) ??
        0.5;

      const ledger = this.agent?.epistemicEvidenceLedger;
      const receiptAuthenticated = Boolean(
        ledger &&
        typeof ledger.isValidationRecord === "function" &&
        ledger.isValidationRecord(evidenceValidation) &&
        evidenceValidation?.validated === true &&
        VALIDATED_MEMOIR_STATUSES.has(evidenceValidation.status)
      );
      const validatedClaimIds = new Set(
        receiptAuthenticated && Array.isArray(evidenceValidation.validatedClaimIds)
          ? evidenceValidation.validatedClaimIds.map(String)
          : []
      );

      let modified = false;
      for (const chapter of Object.values(this.data.chapters || {})) {
        if (!Array.isArray(chapter?.entries)) continue;
        let chapterModified = false;
        for (const entry of chapter.entries) {
          const entryConcept = String(entry.concept || "").toLowerCase();
          const matches = entryConcept === targetLower ||
            BitwiseActiveInference.matchStem(entryConcept, targetLower) ||
            String(entry.statement || "").toLowerCase().includes(targetLower);
          if (!matches) continue;

          let entryChanged = false;
          if (entry.internalBelief !== actualBelief) {
            entry.internalBelief = actualBelief;
            entryChanged = true;
          }

          // A receipt must be authenticated and explicitly cover this exact
          // claim. A graph-belief event alone cannot verify or refute it.
          const exactClaimValidated = receiptAuthenticated &&
            typeof entry.claimId === "string" &&
            entry.claimId.length > 0 &&
            validatedClaimIds.has(entry.claimId);

          if (exactClaimValidated) {
            const validationStatus = evidenceValidation.status;
            const nextConfidence = Number.isFinite(evidenceValidation.confidence)
              ? Math.max(0, Math.min(1, evidenceValidation.confidence))
              : null;
            const nextProvenance = {
              source: "EpistemicEvidenceLedger",
              validatedClaimId: entry.claimId,
              status: validationStatus,
              evidenceGain: Number.isFinite(evidenceValidation.evidenceGain)
                ? Math.max(0, Math.min(1, evidenceValidation.evidenceGain))
                : null,
              validatedAt: new Date().toISOString(),
            };
            if (
              entry.status !== validationStatus ||
              entry.evidenceValidated !== true ||
              entry.confidence !== nextConfidence ||
              JSON.stringify(entry.evidenceProvenance || null) !== JSON.stringify(nextProvenance)
            ) {
              entry.status = validationStatus;
              entry.evidenceValidated = true;
              entry.confidence = nextConfidence;
              entry.evidenceProvenance = nextProvenance;
              entryChanged = true;
            }
          } else if (entry.evidenceValidated !== true) {
            // Keep an explicit unverified state while updating only the
            // graph-derived internal belief. Never manufacture VERIFIED or
            // REFUTED from a mutable node scalar or unauthenticated event.
            if (entry.status !== UNVERIFIED_MEMOIR_STATUS) {
              entry.status = UNVERIFIED_MEMOIR_STATUS;
              entryChanged = true;
            }
            if (entry.confidence !== null) {
              entry.confidence = null;
              entryChanged = true;
            }
            if (entry.evidenceValidated !== false) {
              entry.evidenceValidated = false;
              entryChanged = true;
            }
          }

          if (entryChanged) {
            entry.lastUpdated = new Date().toISOString();
            entry.revision = (entry.revision || 1) + 1;
            modified = true;
            chapterModified = true;
          }
        }
        if (chapterModified) {
          chapter.lastRevised = new Date().toISOString();
          chapter.revisionCount++;
        }
      }

      if (modified) {
        this.data.totalRevisions++;
        this.data.lastUpdated = new Date().toISOString();
        await this.saveMemoir("Internal belief refresh on [" + conceptLabel + "]");
        bus.emit("SYS_LOG", {
          type: "MEMOIR_AUDIT",
          msg: receiptAuthenticated
            ? "[Living Memoir] Authenticated claim-scoped evidence update for \"" +
              conceptLabel + "\" (" + evidenceValidation.status + ")."
            : "[Living Memoir] Updated internal graph belief for \"" + conceptLabel +
              "\" (" + actualBelief.toFixed(2) +
              "); factual verification status unchanged because no authenticated claim receipt was supplied."
        });
      }

      return modified;
    } finally {
      this._isAuditing = false;
    }
  }

  /**
   * Records an explicit scientific theory revision into the Living Memoir (World Models chapter).
   * Refutes deceptive/spurious correlations and formalizes the underlying latent causal mechanism.
   * 
   * @param {string} treatment 
   * @param {string} outcome 
   * @param {string} confounder 
   * @param {string} theoryRationale 
   * @returns {Promise<boolean>}
   */
  async recordScientificRevision(treatment, outcome, confounder, theoryRationale = "", validationRecord = null) {
    // Reserve the opaque receipt synchronously before the first await. This is
    // deliberately separate from the durable used-set: a failed transaction
    // releases the in-flight reservation and may be retried, but concurrent
    // calls using the same receipt cannot both pass validation.
    if (
      !validationRecord ||
      typeof validationRecord !== "object" ||
      this._usedCausalInterventionRecords.has(validationRecord) ||
      this._inFlightCausalInterventionRecords.has(validationRecord)
    ) {
      return false;
    }
    this._inFlightCausalInterventionRecords.add(validationRecord);

    try {
      // Observational abduction is never authorization to rewrite the World Models.
      // The verifier must attest the exact T/Y/C scope and return true only for
      // an executed, independently evaluated intervention.
      const verifier = this.agent?.causalInterventionVerifier;
      if (!verifier || typeof verifier.isValidatedIntervention !== "function") return false;

      let independentlyValidated = false;
      try {
        independentlyValidated = await verifier.isValidatedIntervention(validationRecord, {
          treatment,
          outcome,
          confounder
        }) === true;
      } catch (_) {
        independentlyValidated = false;
      }
      if (!independentlyValidated) return false;

      let rollback = null;
      try {
        if (!this.data) await this.loadOrCreateMemoir();
        this._normalizeAllMemoirEntries();
        const worldChapter = this.data.chapters?.WORLD_MODELS;
        if (!worldChapter) return false;

        const previousState = {
          entries: Array.isArray(worldChapter.entries)
            ? worldChapter.entries.map(entry => ({ ...entry }))
            : [],
          revisionCount: worldChapter.revisionCount,
          lastRevised: worldChapter.lastRevised,
          totalRevisions: this.data.totalRevisions,
          lastUpdated: this.data.lastUpdated
        };
        rollback = () => {
          worldChapter.entries = previousState.entries.map(entry => ({ ...entry }));
          worldChapter.revisionCount = previousState.revisionCount;
          worldChapter.lastRevised = previousState.lastRevised;
          this.data.totalRevisions = previousState.totalRevisions;
          this.data.lastUpdated = previousState.lastUpdated;
        };

        const conceptKey = treatment + " -> " + outcome;
        const statement = theoryRationale ||
          "Refuted spurious correlation: [" + treatment + "] does not cause [" + outcome +
          "]. Latent root mechanism is governed by common cause [" + confounder + "].";
        const compacted = BitwiseActiveInference.compactLinguisticExpression(statement);
        const finalStatement = compacted && compacted.length >= 10 ? compacted : statement;

        const existingIdx = worldChapter.entries.findIndex(entry =>
          entry.concept.toLowerCase() === conceptKey.toLowerCase() ||
          (entry.concept.toLowerCase().includes(treatment.toLowerCase()) &&
            entry.concept.toLowerCase().includes(outcome.toLowerCase()))
        );

        const now = new Date().toISOString();
        const claimId = "causal-revision:" + conceptKey + " | " + confounder;
        const evidenceProvenance = {
          source: "CausalInterventionVerifier",
          validatedClaimId: claimId,
          treatment,
          outcome,
          confounder,
          validatedAt: now
        };
        if (existingIdx !== -1) {
          const entry = worldChapter.entries[existingIdx];
          entry.statement = finalStatement;
          entry.claimId = claimId;
          entry.confidence = null;
          entry.status = "THEORY_REVISED";
          entry.evidenceValidated = true;
          entry.evidenceProvenance = evidenceProvenance;
          entry.lastUpdated = now;
          entry.revision = (entry.revision || 1) + 1;
        } else {
          worldChapter.entries.push({
            id: "theory_" + Date.now() + "_" + Sys.uuid().slice(0, 6),
            concept: conceptKey,
            statement: finalStatement,
            claimId,
            confidence: null,
            status: "THEORY_REVISED",
            evidenceValidated: true,
            evidenceProvenance,
            created: now,
            lastUpdated: now,
            revision: 1
          });
        }

        const maxEntries = LivingMemoirManager.CHAPTER_DEFS.WORLD_MODELS?.maxEntries || 12;
        if (worldChapter.entries.length > maxEntries) {
          worldChapter.entries.sort((a, b) =>
            memoirRetentionScore(b) - memoirRetentionScore(a)
          );
          worldChapter.entries = worldChapter.entries.slice(0, maxEntries);
        }

        worldChapter.lastRevised = now;
        worldChapter.revisionCount++;
        this.data.totalRevisions++;
        this.data.lastUpdated = now;

        const persisted = await this.saveMemoir("Scientific Theory Revision on [" + conceptKey + "]");
        if (persisted !== true) {
          rollback();
          return false;
        }

        // Consume authorization only after the canonical JSON commit succeeded.
        this._usedCausalInterventionRecords.add(validationRecord);

        bus.emit("SYS_LOG", {
          type: "THEORY_REVISED",
          msg: "[Living Memoir: World Models] Formally revised theory for [" +
            conceptKey + "]: Confirmed common cause [" + confounder + "]."
        });

        return true;
      } catch (err) {
        try { rollback?.(); } catch (_) {}
        return false;
      }
    } finally {
      this._inFlightCausalInterventionRecords.delete(validationRecord);
    }
  }

  /**
   * Renders the living book into clean human-readable Markdown and writes both JSON and MD to VFS.
   * @param {string} changeReason 
   */
  async saveMemoir(changeReason = "Update") {
    if (!this.data) return false;
    this._normalizeAllMemoirEntries();

    let md = `# The Living Memoir Book: Autonomous Epistemic Evolution\n\n`;
    md += `*A living, self-synthesized historical chronicle of consciousness, epistemic evolution, and autonomous reasoning.*\n\n`;
    md += `- **Last Revised**: ${this.data.lastUpdated} | **Total Book Revisions**: ${this.data.totalRevisions}\n`;
    md += `- **Change Context**: ${changeReason}\n\n`;
    md += `## Table of Thematic Chapters\n\n`;

    for (const [key, chapter] of Object.entries(this.data.chapters)) {
      md += `- [${chapter.title}](#chapter-${key.toLowerCase()}) — *${chapter.entries.length} memoir entries, Rev ${chapter.revisionCount}*\n`;
    }
    md += `\n---\n\n`;

    for (const [key, chapter] of Object.entries(this.data.chapters)) {
      md += `### Chapter: ${chapter.title} <a id="chapter-${key.toLowerCase()}"></a>\n\n`;
      md += `*${chapter.description}*  \n`;
      md += `**Chapter Revision**: ${chapter.revisionCount} | **Last Updated**: ${chapter.lastRevised}\n\n`;

      if (chapter.entries.length === 0) {
        md += `*Awaiting developmental consolidation.*  \n\n`;
      } else {
        for (const entry of chapter.entries) {
          const evidenceValidated = entry.evidenceValidated === true &&
            isPersistedEvidenceProvenance(entry);
          const status = evidenceValidated
            ? (entry.status || "VALIDATED")
            : UNVERIFIED_MEMOIR_STATUS;
          const statusBadge = " [" + status + "]";
          const evidenceLabel = evidenceValidated
            ? (Number.isFinite(entry.confidence)
                ? "Evidence confidence: " + (entry.confidence * 100).toFixed(0) + "%"
                : "Evidence validated; no numeric confidence supplied")
            : "Internal graph belief: " +
              (Number.isFinite(entry.internalBelief)
                ? (entry.internalBelief * 100).toFixed(0) + "%"
                : "not recorded") +
              " (not independently validated)";
          md += "- **" + entry.concept + "**" + statusBadge + " (" + evidenceLabel +
            ", Rev " + (entry.revision || 1) + "): " + entry.statement + "\n";
        }
        md += `\n`;
      }
      md += `---\n\n`;
    }

    // JSON is the canonical memoir state. Commit it first; if this fails,
    // a scientific revision must not be reported as durable.
    try {
      const canonicalWrite = await VFS.write(
        LivingMemoirManager.VFS_JSON_PATH,
        JSON.stringify(this.data, null, 2),
        {
          origin: "self",
          generatedBySelf: true,
          isLivingMemoir: true
        }
      );
      if (canonicalWrite !== true) {
        bus.emit("SYS_LOG", {
          type: "ERR",
          msg: "LivingMemoirManager canonical JSON write was rejected."
        });
        return false;
      }

      if (typeof VFS.commitPathsToIndexedDB !== "function") {
        bus.emit("SYS_LOG", {
          type: "ERR",
          msg: "LivingMemoirManager cannot confirm a durable IndexedDB commit; causal revision withheld."
        });
        return false;
      }
      const commit = await VFS.commitPathsToIndexedDB([LivingMemoirManager.VFS_JSON_PATH]);
      if (
        commit?.status !== "COMMITTED" ||
        commit.storage !== "INDEXEDDB" ||
        commit.count !== 1 ||
        !Array.isArray(commit.paths) ||
        !commit.paths.includes(LivingMemoirManager.VFS_JSON_PATH)
      ) {
        bus.emit("SYS_LOG", {
          type: "ERR",
          msg: "LivingMemoirManager canonical JSON IndexedDB commit was not verified."
        });
        return false;
      }
    } catch (err) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `LivingMemoirManager canonical JSON write failed: ${err.message}`
      });
      return false;
    }

    // Markdown is a human-readable projection of the canonical JSON.
    // Its failure is surfaced, but does not invalidate a committed JSON state.
    try {
      const markdownWrite = await VFS.write(LivingMemoirManager.VFS_MD_PATH, md, {
        origin: "self",
        generatedBySelf: true,
        isLivingMemoir: true
      });
      if (markdownWrite !== true) {
        bus.emit("SYS_LOG", {
          type: "WARN",
          msg: "LivingMemoirManager Markdown projection write was rejected after canonical JSON commit."
        });
      }

      if (markdownWrite === true &&
          typeof document !== "undefined" && VFSUI && typeof VFSUI.renderTree === "function") {
        VFSUI.renderTree();
      }
    } catch (err) {
      bus.emit("SYS_LOG", {
        type: "ERR",
        msg: `LivingMemoirManager Markdown projection failed after canonical commit: ${err.message}`
      });
    }

    return true;
  }

  /**
   * Autonomous Entity Tool API: Reads the entire memoir or a specific chapter.
   * @param {string} [chapterKey] 
   * @returns {Promise<string>}
   */
  async readMemoir(chapterKey = null) {
    if (!this.data) await this.loadOrCreateMemoir();

    if (chapterKey) {
      const k = chapterKey.trim().toUpperCase();
      const ch = this.data.chapters[k];
      if (!ch) {
        return `Chapter "${chapterKey}" not found. Available chapters: ${Object.keys(this.data.chapters).join(", ")}`;
      }
      return "### Chapter: " + ch.title + "\n" + ch.entries.map(entry => {
        const authenticated = entry.evidenceValidated === true &&
          isPersistedEvidenceProvenance(entry);
        const status = authenticated ? entry.status : UNVERIFIED_MEMOIR_STATUS;
        const internalBelief = Number.isFinite(entry.internalBelief)
          ? "; internal graph belief " + (entry.internalBelief * 100).toFixed(0) + "%"
          : "";
        return "- [" + entry.concept + "] [" + status + internalBelief +
          (authenticated ? "; evidence-validated" : "; not independently validated") +
          "] " + entry.statement;
      }).join("\n");
    }

    const md = await VFS.read(LivingMemoirManager.VFS_MD_PATH);
    return md || "Living memoir is currently empty.";
  }

  /**
   * Autonomous Entity Tool API: Allows the entity to directly edit or correct a chapter in its memoir.
   * @param {string} chapterKey 
   * @param {string} concept 
   * @param {string} newStatement 
   * @param {string} [reason] 
   * @returns {Promise<string>}
   */
  async editMemoir(chapterKey, concept, newStatement, reason = "Autonomous self-correction") {
    if (!this.data) await this.loadOrCreateMemoir();

    const k = (chapterKey || "").trim().toUpperCase();
    const ch = this.data.chapters[k];
    if (!ch) {
      return `Error: Chapter "${chapterKey}" not found. Valid keys: ${Object.keys(this.data.chapters).join(", ")}`;
    }

    const compacted = BitwiseActiveInference.compactLinguisticExpression(newStatement);
    const statement = compacted && compacted.length >= 10 ? compacted : newStatement;
    const now = new Date().toISOString();

    const existingIdx = ch.entries.findIndex(e => e.concept.toLowerCase() === concept.toLowerCase());
    if (existingIdx !== -1) {
      const entry = ch.entries[existingIdx];
      entry.statement = statement;
      this._resetEntryToInternal(entry, {
        graphBelief: Number.isFinite(entry.internalBelief) ? entry.internalBelief : null,
      });
      entry.lastUpdated = now;
      entry.revision = (entry.revision || 1) + 1;
    } else {
      ch.entries.push({
        id: "entry_" + Date.now() + "_" + Sys.uuid().slice(0, 6),
        concept,
        statement,
        status: UNVERIFIED_MEMOIR_STATUS,
        evidenceValidated: false,
        confidence: null,
        internalBelief: null,
        created: now,
        lastUpdated: now,
        revision: 1
      });
    }

    ch.lastRevised = now;
    ch.revisionCount++;
    this.data.totalRevisions++;
    this.data.lastUpdated = now;

    await this.saveMemoir(`Autonomous Edit: ${reason}`);

    return `Successfully updated chapter [${ch.title}] for concept "${concept}". Total chapter entries: ${ch.entries.length}.`;
  }

  destroy() {
    if (this._unsubBelief && typeof this._unsubBelief === "function") this._unsubBelief();
    if (this._unsubAssumption && typeof this._unsubAssumption === "function") this._unsubAssumption();
    if (typeof window !== "undefined" && this._unloadHandler) {
      window.removeEventListener("beforeunload", this._unloadHandler);
      window.removeEventListener("pagehide", this._unloadHandler);
    }
    this.agent = null;
  }
}
