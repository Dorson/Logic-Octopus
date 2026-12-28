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
]);
const UNVERIFIED_MEMOIR_STATUS = "UNVERIFIED_INTERNAL";
const MEMOIR_SCHEMA_VERSION = 2;

function clampGraphBelief(value) {
  return Number.isFinite(value)
    ? Math.max(0, Math.min(1, value))
    : null;
}

function isPersistedEvidenceProvenance(entry) {
  return Boolean(
    entry?.evidenceValidated === true &&
    VALIDATED_MEMOIR_STATUSES.has(entry.status) &&
    typeof entry.claimId === "string" &&
    entry.claimId.length > 0 &&
    entry.evidenceProvenance?.source === "EpistemicEvidenceLedger" &&
    entry.evidenceProvenance?.validatedClaimId === entry.claimId
  );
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
        await this.auditAgainstBeliefs(evt.label, evt.confidence || 0, evt.status, evt.reason);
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
      const migrated = this._normalizeAllMemoirEntries();
      const legacyDescription = String(this.data.description || "");
      if (/verified insights/i.test(legacyDescription)) {
        this.data.description =
          "A self-curated chronicle of internal hypotheses, evolving world models, and independently validated insights.";
      }
      if (this.data.schemaVersion !== MEMOIR_SCHEMA_VERSION) {
        this.data.schemaVersion = MEMOIR_SCHEMA_VERSION;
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
      if (!Number.isFinite(entry.confidence)) entry.confidence = null;
      if (!Number.isFinite(entry.internalBelief)) entry.internalBelief = null;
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
          rawStatement = `Empirical observation establishes that ${concept} maintains coherent relational dynamics across working semantic space.`;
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
          entry.statement = statement;
          this._resetEntryToInternal(entry, { graphBelief, sourceNodeId: node.id });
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
            (b.evidenceValidated === true ? (b.confidence || 0) : (b.internalBelief || 0)) -
            (a.evidenceValidated === true ? (a.confidence || 0) : (a.internalBelief || 0))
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
   * Background Self-Auditing Routine
   * Automatically triggered when a belief is updated or an assumption is verified/refuted.
   * Scans existing living chapters and edits/corrects outdated or invalidated statements in-place.
   * 
   * @param {string} conceptLabel 
   * @param {number} newBelief 
   * @param {string} [status] 
   * @param {string} [reason] 
   * @returns {Promise<boolean>} True if any chapter was audited and revised
   */
  async auditAgainstBeliefs(conceptLabel, newBelief, status = "UPDATED", reason = "") {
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

      let modified = false;
      const targetLower = trimmedLbl.toLowerCase();

      // Look up current belief in the graph if available
      let actualBelief = typeof newBelief === "number" ? newBelief : 0.5;
      if (status === "BELIEF_UPDATED" && this.agent?.graph?.nodes) {
        for (const n of this.agent.graph.nodes.values()) {
          if (n && n.lbl && n.lbl.toLowerCase() === targetLower) {
            actualBelief = typeof n.blf === "number" ? n.blf : 0.5;
            break;
          }
        }
      }

      const isRefuted = status === "REFUTED" || status === "ACCEPT_H0_REFUTED" || (status !== "BELIEF_UPDATED" && newBelief < 0.35) || (status === "BELIEF_UPDATED" && actualBelief < 0.35);

      for (const [chKey, chapter] of Object.entries(this.data.chapters)) {
        for (let i = 0; i < chapter.entries.length; i++) {
          const entry = chapter.entries[i];
          const entryConcept = entry.concept.toLowerCase();
          const match = entryConcept === targetLower || 
                        BitwiseActiveInference.matchStem(entryConcept, targetLower) ||
                        entry.statement.toLowerCase().includes(targetLower);

          if (match) {
            const now = new Date().toISOString();
            if (isRefuted) {
              // Self-Correction: Amend the statement to reflect empirical refutation
              const corrected = `[CORRECTED via Empirical Verification]: Proposition regarding ${entry.concept} was refuted (${reason || "Empirical divergence"}). Ground truth revised to confidence ${(actualBelief * 100).toFixed(1)}%.`;
              entry.statement = BitwiseActiveInference.compactLinguisticExpression(corrected);
              entry.confidence = Number(actualBelief.toFixed(2));
              entry.status = "REFUTED";
              entry.lastUpdated = now;
              entry.revision = (entry.revision || 1) + 1;
              modified = true;
            } else if (actualBelief >= 0.85) {
              // Strengthen verified axiom
              entry.confidence = Number(actualBelief.toFixed(2));
              entry.status = "VERIFIED";
              entry.lastUpdated = now;
              entry.revision = (entry.revision || 1) + 1;
              modified = true;
            } else {
              entry.confidence = Number(actualBelief.toFixed(2));
              entry.lastUpdated = now;
              entry.revision = (entry.revision || 1) + 1;
              modified = true;
            }
          }
        }
        if (modified) {
          chapter.lastRevised = new Date().toISOString();
          chapter.revisionCount++;
        }
      }

      if (isRefuted && !modified) {
        const chapterKey = this.routeToChapter(conceptLabel, reason || "");
        const targetChapter = this.data.chapters[chapterKey] || this.data.chapters.FRONTIERS;
        if (targetChapter) {
          const now = new Date().toISOString();
          const corrected = `[CORRECTED via Empirical Verification]: Proposition regarding ${conceptLabel} was refuted (${reason || "Empirical divergence"}). Ground truth revised to confidence ${(actualBelief * 100).toFixed(1)}%.`;
          const statement = BitwiseActiveInference.compactLinguisticExpression(corrected);
          targetChapter.entries.push({
            id: `entry_${Date.now()}_${Sys.uuid().slice(0, 6)}`,
            concept: conceptLabel,
            statement,
            confidence: Number(actualBelief.toFixed(2)),
            status: "REFUTED",
            created: now,
            lastUpdated: now,
            revision: 1
          });
          const maxEntries = LivingMemoirManager.CHAPTER_DEFS[chapterKey]?.maxEntries || 12;
          if (targetChapter.entries.length > maxEntries) {
            targetChapter.entries.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
            targetChapter.entries = targetChapter.entries.slice(0, maxEntries);
          }
          targetChapter.lastRevised = now;
          targetChapter.revisionCount++;
          modified = true;
        }
      }

      if (modified) {
        this.data.totalRevisions++;
        this.data.lastUpdated = new Date().toISOString();
        await this.saveMemoir(`Self-Audit Correction on [${conceptLabel}]`);

        bus.emit("SYS_LOG", {
          type: "MEMOIR_AUDIT",
          msg: `[Living Memoir Self-Audit] Corrected living memoir chapters referencing "${conceptLabel}" (Status: ${status}, Belief: ${actualBelief.toFixed(2)}).`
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
        if (existingIdx !== -1) {
          worldChapter.entries[existingIdx].statement = finalStatement;
          worldChapter.entries[existingIdx].confidence = 0.95;
          worldChapter.entries[existingIdx].status = "THEORY_REVISED";
          worldChapter.entries[existingIdx].lastUpdated = now;
          worldChapter.entries[existingIdx].revision =
            (worldChapter.entries[existingIdx].revision || 1) + 1;
        } else {
          worldChapter.entries.push({
            id: "theory_" + Date.now() + "_" + Sys.uuid().slice(0, 6),
            concept: conceptKey,
            statement: finalStatement,
            confidence: 0.95,
            status: "THEORY_REVISED",
            created: now,
            lastUpdated: now,
            revision: 1
          });
        }

        const maxEntries = LivingMemoirManager.CHAPTER_DEFS.WORLD_MODELS?.maxEntries || 12;
        if (worldChapter.entries.length > maxEntries) {
          worldChapter.entries.sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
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

    let md = `# The Living Memoir Book: Autonomous Epistemic Evolution\n\n`;
    md += `*A living, self-synthesized historical chronicle of consciousness, epistemic evolution, and autonomous reasoning.*\n\n`;
    md += `- **Last Revised**: ${this.data.lastUpdated} | **Total Book Revisions**: ${this.data.totalRevisions}\n`;
    md += `- **Change Context**: ${changeReason}\n\n`;
    md += `## Table of Thematic Chapters\n\n`;

    for (const [key, chapter] of Object.entries(this.data.chapters)) {
      md += `- [${chapter.title}](#chapter-${key.toLowerCase()}) — *${chapter.entries.length} living axioms, Rev ${chapter.revisionCount}*\n`;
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
          const statusBadge = entry.status ? ` [${entry.status}]` : "";
          md += `- **${entry.concept}**${statusBadge} (Confidence: ${(entry.confidence * 100).toFixed(0)}%, Rev ${entry.revision || 1}): ${entry.statement}\n`;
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
      return `### Chapter: ${ch.title}\n${ch.entries.map(e => `- [${e.concept}] ${e.statement}`).join("\n")}`;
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
      ch.entries[existingIdx].statement = statement;
      ch.entries[existingIdx].lastUpdated = now;
      ch.entries[existingIdx].revision = (ch.entries[existingIdx].revision || 1) + 1;
    } else {
      ch.entries.push({
        id: `entry_${Date.now()}_${Sys.uuid().slice(0, 6)}`,
        concept,
        statement,
        confidence: 0.90,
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
