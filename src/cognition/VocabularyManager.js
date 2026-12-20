import { SDR } from "../core/structs.js";
import { Sys, RNG, Profiler } from "../core/utils.js";
import { semanticSpace } from "../core/SemanticSpace.js";

/**
 * PlaceholderConceptRecord
 * Represents a transitory base-36 hash or hypothetical reasoning placeholder.
 */
export class PlaceholderConceptRecord {
  constructor(id, sdr = null, metadata = {}) {
    this.id = String(id).toLowerCase().trim();
    this.sdr = sdr ? sdr.clone() : SDR.simHash(this.id);
    this.born = Date.now();
    this.lastSeen = Date.now();
    this.observations = 1;
    this.label = metadata.label || this.id;
    this.contextHistory = [];
    this.correlations = new Map(); // candidateWord -> cumulative weight
    this.resolvedWord = null;
    this.confidence = 0.0;
    this.status = "TRANSITORY"; // "TRANSITORY" | "CORRELATING" | "RESOLVED" | "GRADUATED"
    this.metadata = { ...metadata };
  }

  destroy() {
    if (this.sdr) {
      SDR.release(this.sdr);
      this.sdr = null;
    }
    this.correlations.clear();
    this.contextHistory = [];
  }
}

/**
 * VocabularyManager
 * Segregates raw base-36 hash placeholders from finalized natural language concepts.
 * Implements hyperdimensional mapping logic that periodically reconciles and replaces
 * placeholder hashes with resolved semantic word associations.
 */
export class VocabularyManager {
  constructor(options = {}) {
    this.placeholderStore = new Map(); // id -> PlaceholderConceptRecord
    this.resolvedAliases = new Map();  // placeholderId -> resolvedWord
    this.wordToPlaceholders = new Map(); // resolvedWord -> Set<placeholderId>
    
    // Reconciliation thresholds
    this.resolveThreshold = options.resolveThreshold || 0.65;
    this.graduateThreshold = options.graduateThreshold || 0.85;
    this.decayRate = options.decayRate || 0.98;
    this.maxContextHistory = 16;
    this.maxPlaceholders = options.maxPlaceholders || 4096;

    // Telemetry stats
    this.stats = {
      registeredCount: 0,
      reconciledCount: 0,
      graduatedCount: 0,
      prunedCount: 0
    };
  }

  /**
   * Tests if a token is a hypothetical/transitional placeholder or technical base-36 hash.
   * @param {string} token
   * @returns {boolean}
   */
  isPlaceholder(token) {
    if (!token || typeof token !== "string") return false;
    const clean = token.toLowerCase().trim();
    
    // Check known technical/transitory reasoning prefixes
    if (/^(bridge_|rule_|chr_|syn_|macro_|bit_|oct_|swarm_|hive_|rel_|prop_|fact_|test_|file:|affordance:|conflict:|ctx_|obj_|chunk_|dim_|mock_|ltl_)/i.test(clean)) {
      return true;
    }

    // Check for base-36 / hex hashes (5 to 16 alphanumeric characters containing digits or non-natural structure)
    if (/^[0-9a-z]{5,16}$/.test(clean) && !Sys.isNaturalLanguageToken(clean)) {
      return true;
    }

    if (/^0x[0-9a-f]+$/i.test(clean)) {
      return true;
    }

    return false;
  }

  /**
   * Registers or updates a placeholder hash in the segregated placeholder store.
   * Keeps the primary natural language vocabulary pristine and unpolluted.
   * @param {string} id Raw base-36 hash or synthetic ID
   * @param {SDR|null} sdr Concept SDR
   * @param {Object} metadata Optional metadata
   * @returns {PlaceholderConceptRecord}
   */
  registerPlaceholder(id, sdr = null, metadata = {}) {
    if (!id) return null;
    const key = String(id).toLowerCase().trim();

    let record = this.placeholderStore.get(key);
    if (!record) {
      if (this.placeholderStore.size >= this.maxPlaceholders) {
        this.auditAndPrune(60000);
      }
      record = new PlaceholderConceptRecord(key, sdr, metadata);
      this.placeholderStore.set(key, record);
      this.stats.registeredCount++;
    } else {
      record.lastSeen = Date.now();
      record.observations++;
      if (sdr && sdr.popcount() > 0 && record.sdr) {
        const blended = SDR.bundle([record.sdr, sdr], 0.7);
        SDR.release(record.sdr);
        record.sdr = blended;
      }
      if (metadata.label) record.label = metadata.label;
    }

    return record;
  }

  /**
   * Observes co-occurring natural language context words for a placeholder hash.
   * Incrementally builds semantic associative affinity.
   * @param {string} id Placeholder ID
   * @param {string[]} contextWords Co-occurring words
   * @param {SDR|null} observedSdr Optional observed SDR
   * @param {number} boostWeight Weight multiplier
   */
  observeCooccurrence(id, contextWords = [], observedSdr = null, boostWeight = 1.0) {
    if (!id) return null;
    const key = String(id).toLowerCase().trim();
    const record = this.registerPlaceholder(key, observedSdr);
    if (!record) return null;

    record.lastSeen = Date.now();

    // 1. Record context history window
    if (Array.isArray(contextWords)) {
      for (const w of contextWords) {
        if (typeof w === "string") {
          const cleanW = w.toLowerCase().trim();
          if (Sys.isNaturalLanguageToken(cleanW)) {
            record.contextHistory.push(cleanW);
            if (record.contextHistory.length > this.maxContextHistory) {
              record.contextHistory.shift();
            }

            // Accumulate co-occurrence frequency
            const curWeight = record.correlations.get(cleanW) || 0;
            record.correlations.set(cleanW, curWeight + 0.5 * boostWeight);
          }
        }
      }
    }

    // 2. Decode nearest true natural words from semantic space via hyperdimensional vector similarity
    const targetSdr = observedSdr || record.sdr;
    if (targetSdr && targetSdr.popcount() > 0 && typeof semanticSpace !== "undefined") {
      const nearest = semanticSpace.decodeSDR(targetSdr, 4, 0.3);
      for (const cand of nearest) {
        if (cand.word && Sys.isNaturalLanguageToken(cand.word)) {
          const curWeight = record.correlations.get(cand.word) || 0;
          record.correlations.set(cand.word, curWeight + cand.similarity * 1.5 * boostWeight);
        }
      }
    }

    // 3. Update candidate confidence and evaluate resolution
    this._evaluateResolution(record);
    return record;
  }

  /**
   * Evaluates accumulated correlation weights to resolve placeholder to a true natural word.
   * @private
   */
  _evaluateResolution(record) {
    if (!record || record.correlations.size === 0) return;

    let bestWord = null;
    let maxWeight = 0;

    for (const [word, weight] of record.correlations.entries()) {
      if (weight > maxWeight) {
        maxWeight = weight;
        bestWord = word;
      }
    }

    if (!bestWord) return;

    const normalizedConf = Math.min(1.0, maxWeight / 2.5);
    record.confidence = normalizedConf;

    if (normalizedConf >= this.resolveThreshold || maxWeight >= 0.5) {
      record.resolvedWord = bestWord;
      record.status = normalizedConf >= this.graduateThreshold ? "GRADUATED" : "RESOLVED";
      this.resolvedAliases.set(record.id, bestWord);

      if (!this.wordToPlaceholders.has(bestWord)) {
        this.wordToPlaceholders.set(bestWord, new Set());
      }
      this.wordToPlaceholders.get(bestWord).add(record.id);
      this.stats.reconciledCount++;
    } else if (maxWeight >= 0.3 && !record.resolvedWord) {
      record.resolvedWord = bestWord;
      record.status = "CORRELATING";
      this.resolvedAliases.set(record.id, bestWord);
    }
  }

  /**
   * Resolves a token or ID into its finalized natural language word equivalent.
   * If token is already a natural word, returns it immediately.
   * If token is a placeholder, looks up resolution or performs immediate hyperdimensional decode.
   * @param {string} tokenOrId
   * @param {string} fallback
   * @returns {string} Resolved natural language word
   */
  resolve(tokenOrId, fallback = "concept") {
    if (!tokenOrId) return fallback;
    const clean = String(tokenOrId).toLowerCase().trim();

    // 1. Direct pass-through if already valid natural language
    if (Sys.isNaturalLanguageToken(clean)) {
      return clean;
    }

    // 2. Lookup existing resolved alias mapping
    const aliased = this.resolvedAliases.get(clean);
    if (aliased && Sys.isNaturalLanguageToken(aliased)) {
      return aliased;
    }

    // 3. Lookup in placeholderStore
    const record = this.placeholderStore.get(clean);
    if (record) {
      if (record.resolvedWord && Sys.isNaturalLanguageToken(record.resolvedWord)) {
        return record.resolvedWord;
      }
      if (record.sdr && record.sdr.popcount() > 0 && typeof semanticSpace !== "undefined") {
        const nearest = semanticSpace.decodeSDR(record.sdr, 1, 0.25);
        if (nearest.length > 0 && nearest[0].word) {
          record.resolvedWord = nearest[0].word;
          record.confidence = nearest[0].similarity;
          this.resolvedAliases.set(clean, nearest[0].word);
          return nearest[0].word;
        }
      }
    }

    // 4. Deconstruct compound phrases or prefixed tokens if available
    if (/[\s_\[\]:]/.test(clean)) {
      const parts = clean.replace(/[^a-z0-9]/g, " ").split(/\s+/).filter(w => w.length > 1 && Sys.isNaturalLanguageToken(w));
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }

    return fallback;
  }

  /**
   * Periodically reconciles and replaces placeholder hashes across knowledge graph nodes.
   * Replaces placeholder labels with resolved natural words and promotes graduated concepts.
   * @param {Object} graph Knowledge graph manager
   * @returns {Object} Reconciliation summary { scanned, resolved, graduated }
   */
  reconcileGraphPlaceholders(graph) {
    if (!graph || !graph.nodes) return { scanned: 0, resolved: 0, graduated: 0 };

    let scanned = 0;
    let resolved = 0;
    let graduated = 0;

    for (const [id, node] of graph.nodes.entries()) {
      const isPlaceholder = (node.flags & 64) !== 0 || this.isPlaceholder(node.lbl) || (node.lbl === id);
      if (!isPlaceholder) continue;

      scanned++;

      // Collect neighbor words as contextual co-occurrences
      const neighborWords = [];
      if (Array.isArray(node.oIds)) {
        for (const targetId of node.oIds) {
          const targetNode = graph.nodes.get(targetId);
          if (targetNode && targetNode.lbl && Sys.isNaturalLanguageToken(targetNode.lbl)) {
            neighborWords.push(targetNode.lbl);
          }
        }
      }

      // Update co-occurrence mapping
      const record = this.observeCooccurrence(id, neighborWords, node.sdr);
      if (record && record.resolvedWord) {
        node.wordEquivalent = record.resolvedWord;
        resolved++;

        // If confidence is high, graduate node to true natural concept
        if (record.confidence >= this.graduateThreshold) {
          if (!node.lbl || this.isPlaceholder(node.lbl)) {
            const renamed = graph.updateNodeLabel(node, record.resolvedWord);
            if (renamed || node.lbl === record.resolvedWord) {
              node.flags = (node.flags & ~64) >>> 0;
              graduated++;
              this.stats.graduatedCount++;
            }
          }
        }
      }
    }

    return { scanned, resolved, graduated };
  }

  /**
   * Audits and prunes stale transitory placeholders that failed to form semantic associations.
   * @param {number} maxAgeMs Maximum age in milliseconds (default 5 minutes)
   * @returns {number} Pruned count
   */
  auditAndPrune(maxAgeMs = 300000) {
    const now = Date.now();
    let pruned = 0;

    for (const [id, record] of this.placeholderStore.entries()) {
      const age = now - record.lastSeen;
      // Prune unresolved, inactive transitory placeholders older than or equal to maxAgeMs
      if (record.status === "TRANSITORY" && record.confidence < 0.3 && age >= maxAgeMs) {
        record.destroy();
        this.placeholderStore.delete(id);
        this.resolvedAliases.delete(id);
        pruned++;
      }
    }

    this.stats.prunedCount += pruned;
    return pruned;
  }

  /**
   * Cleans up all buffers and maps.
   */
  destroy() {
    for (const record of this.placeholderStore.values()) {
      record.destroy();
    }
    this.placeholderStore.clear();
    this.resolvedAliases.clear();
    this.wordToPlaceholders.clear();
  }
}

// Global singleton instance
export const vocabularyManager = new VocabularyManager();
