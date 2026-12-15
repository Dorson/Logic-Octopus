import { Sys, RNG, Profiler, Bitwise } from "../utils.js";
import { SDR, LSHIndex, HierarchicalLSHIndex, MinHeap } from "../structs.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { vocabularyManager } from "../cognition/VocabularyManager.js";
import { VM } from "../VM.js";
import { UI } from "../UI.js";
import { bus } from "../bus.js";
import { MEMORY_CONFIG } from "../constants.js";
import { CascadingBeliefPropagator } from "../intel/CascadingBeliefPropagator.js";
import { CognitiveChunkPartition } from "./CognitiveChunkPartition.js";
import { BitwiseMDLCompressor } from "./BitwiseMDLCompressor.js";
import { MAX_GRAPH_NODE_DEGREE, projectMergeTargetDegree } from "./MergeCapacity.js";

const DIRECTIONAL_RELS = new Set([
  "is_all",
  "is_singular",
  "causes",
  "prevents",
  "greater than",
  "part of",
  "associated_cause",
]);

export class GraphManager {
  constructor(bitIntel) {
    this.bitIntel = bitIntel;
    this.nodes = new Map();
    this.nodeIds = [];
    this.nodeIdToIndex = new Map();
    this.dirtySet = new Set();
    this.persistenceDirtySet = new Set();
    this.persistenceDeleteSet = new Set();
    this.conflictDirtyNodeIds = new Set();
    this._initialStructuredScanDone = false;
    this.dirtyLSH = false;
    this._isRebuildingLSH = false;
    this.activeNodeSet = new Set();
    this.version = 0;
    this.lshBuckets = (bitIntel && bitIntel.lsh) ? bitIntel.lsh : new LSHIndex(8, 8);
    this.edgeBloom = new Uint32Array(2048);
    this._levelStatsCache = null;
    this._levelStatsTime = 0;
    this.chunkManager = new CognitiveChunkPartition(this);
    this.totalMdlBitsSaved = 0;
    this.lastMdlBitsSaved = 0;
    this.totalCompactedNodes = 0;
    this.structuralCompactionRatio = 0;

    if (typeof Profiler !== "undefined" && typeof Profiler.registerEscapeHandler === "function") {
      Profiler.registerEscapeHandler((reason) => {
        this._isUpdatingIncremental = false;
        this._isRebuildingLSH = false;
        if (this.dirtySet.size > 200) {
          this.dirtySet.clear();
        }
      });
    }
  }

  /**
   * Quiesces background graph work and clears all graph-owned indexes before a
   * binary state import. The caller must invoke finishStateImport() in a finally
   * path after rebuilding nodes and importing the adjacency payload.
   */
  async resetForStateImport() {
    this._isStateImporting = true;

    if (this._currentRebuildPromise) {
      try { await this._currentRebuildPromise; } catch (_) {}
    }
    while (this._isUpdatingIncremental) {
      await Sys.yield();
    }

    for (const node of this.nodes.values()) {
      if (node?.sdr) {
        SDR.release(node.sdr);
        node.sdr = null;
      }
    }
    this.nodes.clear();
    this.nodeIds.length = 0;
    this.nodeIdToIndex.clear();
    this.dirtySet.clear();
    this.persistenceDirtySet.clear();
    this.persistenceDeleteSet.clear();
    this.conflictDirtyNodeIds.clear();
    this.activeNodeSet.clear();
    this.edgeBloom.fill(0);

    if (this.chunkManager) this.chunkManager.clear();
    const indexes = new Set([this.lshBuckets, this.bitIntel?.lsh]);
    for (const index of indexes) {
      if (index && typeof index.clear === "function") index.clear();
    }
    if (this.bitIntel?.adjMatrix && typeof this.bitIntel.adjMatrix.clear === "function") {
      this.bitIntel.adjMatrix.clear();
    }
    if (this.bitIntel && typeof this.bitIntel.clearCache === "function") {
      this.bitIntel.clearCache();
    }

    if (this._rebuildTimeout) clearTimeout(this._rebuildTimeout);
    this._rebuildTimeout = null;
    this._currentRebuildPromise = null;
    this._isRebuildingLSH = false;
    this._isCompressing = false;
    this._compressCursor = 0;
    this._levelStatsCache = null;
    this._levelStatsTime = 0;
    this.totalMdlBitsSaved = 0;
    this.lastMdlBitsSaved = 0;
    this.totalCompactedNodes = 0;
    this.structuralCompactionRatio = 0;
    this.dirtyLSH = false;
    this.version++;
    return this.nodes.size;
  }

  finishStateImport() {
    this._isStateImporting = false;
    this.dirtyLSH = true;
  }


  findId(labelOrId) {
    if (!labelOrId) return null;
    if (this.nodes.has(labelOrId)) return labelOrId;
    const target = String(labelOrId).toLowerCase().trim();
    for (const [id, node] of this.nodes) {
      if (node.lbl && node.lbl.toLowerCase() === target) {
        return id;
      }
    }
    for (const [id, node] of this.nodes) {
      if (node.lbl && (node.lbl.toLowerCase().includes(target) || target.includes(node.lbl.toLowerCase()))) {
        return id;
      }
    }
    return null;
  }

  getActiveSection(limit = 100) {
    const result = [];
    const seen = new Set();

    if (this.activeNodeSet && this.activeNodeSet.size > 0) {
      for (const id of this.activeNodeSet) {
        const node = this.nodes.get(id);
        if (node && !seen.has(id)) {
          seen.add(id);
          result.push(node);
          if (result.length >= limit) return result;
        }
      }
    }

    if (this.nodeIds && this.nodeIds.length > 0) {
      const len = this.nodeIds.length;
      const start = Math.max(0, len - limit * 2);
      for (let i = len - 1; i >= start; i--) {
        const id = this.nodeIds[i];
        const node = this.nodes.get(id);
        if (node && !seen.has(id)) {
          seen.add(id);
          result.push(node);
          if (result.length >= limit) return result;
        }
      }
    }

    for (const [id, node] of this.nodes) {
      if (!seen.has(id)) {
        seen.add(id);
        result.push(node);
        if (result.length >= limit) break;
      }
    }

    return result;
  }

  getOctetLevelStats() {
    const now = Date.now();
    if (this._levelStatsCache && (now - (this._levelStatsTime || 0) < 5000)) {
      return this._levelStatsCache;
    }

    let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
    const total = this.nodes.size;
    if (total === 0) {
      this._levelStatsCache = { l0: 0, l1: 0, l2: 0, l3: 0 };
      this._levelStatsTime = now;
      return this._levelStatsCache;
    }

    if (total <= 1000) {
      for (const n of this.nodes.values()) {
        const lvl = n.level !== undefined ? n.level : (n.lbl?.startsWith("octet_forest:") ? 2 : (n.oIds && n.oIds.length >= 4 ? 1 : 0));
        if (lvl === 0) l0++;
        else if (lvl === 1) l1++;
        else if (lvl === 2) l2++;
        else l3++;
      }
    } else {
      let count = 0;
      for (const n of this.nodes.values()) {
        const lvl = n.level !== undefined ? n.level : (n.lbl?.startsWith("octet_forest:") ? 2 : (n.oIds && n.oIds.length >= 4 ? 1 : 0));
        if (lvl === 0) l0++;
        else if (lvl === 1) l1++;
        else if (lvl === 2) l2++;
        else l3++;
        count++;
        if (count >= 500) break;
      }
      const scale = total / count;
      l0 = Math.round(l0 * scale);
      l1 = Math.round(l1 * scale);
      l2 = Math.round(l2 * scale);
      l3 = Math.round(l3 * scale);
    }

    this._levelStatsCache = { l0, l1, l2, l3 };
    this._levelStatsTime = now;
    return this._levelStatsCache;
  }

  _batchPush(fn) {
    if (this.bitIntel && this.bitIntel.batcher && typeof this.bitIntel.batcher.push === "function") {
      this.bitIntel.batcher.push(fn);
    } else if (typeof window !== "undefined" && window.VM && typeof window.VM.schedule === "function") {
      window.VM.schedule(fn, "GraphManager_Fallback_Tick");
    } else if (typeof requestAnimationFrame !== "undefined") {
      requestAnimationFrame(fn);
    } else {
      setTimeout(fn, 0);
    }
  }

  _batchPushAll(ops) {
    if (this.bitIntel && this.bitIntel.batcher && typeof this.bitIntel.batcher.pushAll === "function") {
      this.bitIntel.batcher.pushAll(ops);
    } else {
      ops.forEach(op => this._batchPush(op));
    }
  }

  _bloomSet(idA, idB) {
    const numA = parseInt(idA, 36) || 0;
    const numB = parseInt(idB, 36) || 0;
    const h1 =
      (Sys.pc32(numA) ^
        Sys.pc32(numB) ^
        Math.imul(numA, 0x1b873593) ^
        Math.imul(numB, 0x85ebca6b)) &
      0xffff;
    const h2 =
      (Sys.pc32(numB) ^
        Math.imul(numB, 0xcc9e2d51) ^
        Math.imul(numA, 0x1b873593) ^
        0x5bd1e995) &
      0xffff;
    this.edgeBloom[h1 >>> 5] |= 1 << (h1 & 31);
    this.edgeBloom[h2 >>> 5] |= 1 << (h2 & 31);
  }

  _bloomCheck(idA, idB) {
    const numA = parseInt(idA, 36) || 0;
    const numB = parseInt(idB, 36) || 0;
    const h1 =
      (Sys.pc32(numA) ^
        Sys.pc32(numB) ^
        Math.imul(numA, 0x1b873593) ^
        Math.imul(numB, 0x85ebca6b)) &
      0xffff;
    if ((this.edgeBloom[h1 >>> 5] & (1 << (h1 & 31))) === 0) return false;
    const h2 =
      (Sys.pc32(numB) ^
        Math.imul(numB, 0xcc9e2d51) ^
        Math.imul(numA, 0x1b873593) ^
        0x5bd1e995) &
      0xffff;
    return (this.edgeBloom[h2 >>> 5] & (1 << (h2 & 31))) !== 0;
  }

  markDirty(id) {
    if (!id) return;
    this.dirtySet.add(id);
    this.persistenceDirtySet.add(id);
  }

  markConflictDirty(id) {
    if (!id || !this._initialStructuredScanDone) return;
    this.conflictDirtyNodeIds.add(id);
  }

  setNode(id, node) {
    const isNew = !this.nodes.has(id);
    if (isNew) {
      this.nodeIdToIndex.set(id, this.nodeIds.length);
      this.nodeIds.push(id);
      this.version++;
    }

    this.nodes.set(id, node);
    if (this.chunkManager) {
      this.chunkManager.assignNode(node);
    }
    this.markDirty(id);
    this.markConflictDirty(id);
    if (this.bitIntel && this.bitIntel.adjMatrix) {
      const idx = this.bitIntel.adjMatrix.getIndex(id);
      if (idx !== -1) {
        this.bitIntel.adjMatrix.updateSDR(idx, node.sdr);
      }
    }

    if (node && node.flags & 32) {
      bus.emit("SYS_AXIOM_DIRTY");
    }

    if (isNew) {
      if (this.nodes.size > 40000) {
        this._enforceSafetyCap();
      }
      const sharedLsh = this.bitIntel && this.bitIntel.lsh ? this.bitIntel.lsh : null;
      if (sharedLsh) sharedLsh.insert(id, node.sdr);
      if (this.lshBuckets && this.lshBuckets !== sharedLsh) this.lshBuckets.insert(id, node.sdr);

      if (!node.oIds) {
        if (this.nodes.size < 50) {
          const neighbors = (this.bitIntel && this.bitIntel.findReciprocalNeighbors)
            ? this.bitIntel.findReciprocalNeighbors(node, this.nodes, 7)
            : ((this.bitIntel && this.bitIntel.findNeighbors) ? this.bitIntel.findNeighbors(node, this.nodes, 7) : []);
          if (neighbors.length > 0) {
            node.oIds = neighbors.map((x) => x.id);
            node.oNames = neighbors.map((x) => x.lbl);
            node.oRels = neighbors.map(() => "assoc");
            for (let nId of node.oIds) {
              if (this.bitIntel && this.bitIntel.adjMatrix) this.bitIntel.adjMatrix.addEdge(id, nId);
              this._bloomSet(id, nId);
            }
            this.updateTopKMask(node);
          } else {
            node.oIds = [];
            node.oNames = [];
            node.oRels = [];
          }
        } else {
          // Modular Localized Neighbor Resolution:
          // Immediately resolve nearest neighbors within local cognitive chunk (O(1) candidates)
          // without flooding the batcher with heavy full-graph scans.
          if (!node.oIds || node.oIds.length === 0) {
            const candidates = this.chunkManager && node.sdr
              ? this.chunkManager.getLocalizedCandidates(node.sdr, 12)
              : [];
            const localNeighbors = [];
            for (let i = 0; i < candidates.length; i++) {
              const c = candidates[i];
              if (c.id !== id && c.sdr && node.sdr) {
                const sim = node.sdr.hybridSimilarity(c.sdr);
                if (sim > 0.38) {
                  localNeighbors.push({ id: c.id, lbl: c.lbl, sim });
                }
              }
            }
            if (localNeighbors.length > 0) {
              localNeighbors.sort((a, b) => b.sim - a.sim);
              const topN = localNeighbors.slice(0, 4);
              node.oIds = topN.map((x) => x.id);
              node.oNames = topN.map((x) => x.lbl);
              node.oRels = topN.map(() => "assoc");
              for (let nId of node.oIds) {
                if (this.bitIntel && this.bitIntel.adjMatrix) this.bitIntel.adjMatrix.addEdge(id, nId);
                this._bloomSet(id, nId);
              }
              this.updateTopKMask(node);
            } else {
              node.oIds = [];
              node.oNames = [];
              node.oRels = [];
            }
          }
        }
      } else if (node.oIds && node.oIds.length > 0) {
        for (let nId of node.oIds) {
          if (this.bitIntel && this.bitIntel.adjMatrix) this.bitIntel.adjMatrix.addEdge(id, nId);
          this._bloomSet(id, nId);
        }
        this.updateTopKMask(node);
      }
    }
  }

  updateNodeSDR(id, newSdr) {
    const node = this.nodes.get(id);
    if (node) {
      const sharedLsh = this.bitIntel && this.bitIntel.lsh ? this.bitIntel.lsh : null;
      const oldSdr = node.sdr;
      if (oldSdr) {
        if (this.lshBuckets && this.lshBuckets !== sharedLsh) this.lshBuckets.remove(id, oldSdr);
        if (sharedLsh) sharedLsh.remove(id, oldSdr);
      }

      node.sdr = newSdr;
      this.markDirty(id);
      this.updateMicroFeatures(node);
      if (this.bitIntel && this.bitIntel.adjMatrix) {
        const idx = this.bitIntel.adjMatrix.getIndex(id);
        if (idx !== -1) {
          this.bitIntel.adjMatrix.updateSDR(idx, node.sdr);
        }
      }

      if (sharedLsh) sharedLsh.insert(id, node.sdr);
      if (this.lshBuckets && this.lshBuckets !== sharedLsh) this.lshBuckets.insert(id, node.sdr);
      if (oldSdr) {
        SDR.release(oldSdr);
      }
      return true;
    }
    return false;
  }

  updateNodeBelief(id, newBlf, triggerCascade = true) {
    const node = this.nodes.get(id);
    if (!node) return false;
    const oldBlf = node.blf || 0.5;
    const clampedBlf = Math.max(0.0, Math.min(1.0, newBlf));
    const delta = clampedBlf - oldBlf;
    node.blf = clampedBlf;
    this.markDirty(id);
    this.updateMicroFeatures(node);
    if (triggerCascade && Math.abs(delta) > 0.005) {
      CascadingBeliefPropagator.propagateCascade(this, id, delta);
    }
    return true;
  }

  propagateCascade(rootId, deltaBlf, options = {}) {
    return CascadingBeliefPropagator.propagateCascade(this, rootId, deltaBlf, options);
  }

  getRandomNode() {
    if (this.nodeIds.length === 0) return null;
    const id = this.nodeIds[Math.floor(RNG.next() * this.nodeIds.length)];
    return this.nodes.get(id);
  }

  addEdge(src, dst, relation = "assoc") {
    let uNode = typeof src === "string" || typeof src === "number" ? this.nodes.get(src) : src;
    let vNode = typeof dst === "string" || typeof dst === "number" ? this.nodes.get(dst) : dst;
    if (!uNode && (typeof src === "string" || typeof src === "number")) uNode = this.add(String(src));
    if (!vNode && (typeof dst === "string" || typeof dst === "number")) vNode = this.add(String(dst));
    if (!uNode || !vNode) return false;
    return this.addNeighbor(uNode, vNode.id, vNode.lbl, relation);
  }

  addNeighbor(node, targetId, targetLbl, relation = "assoc") {
    if (!node || !targetId || node.id === targetId) return false;
    if (!node.oIds) node.oIds = [];
    if (!node.oNames) node.oNames = [];
    if (!node.oRels) node.oRels = [];
    const existingIdx = node.oIds.indexOf(targetId);
    if (existingIdx !== -1) {
      const existingRelation = node.oRels[existingIdx] || "assoc";
      const isWeak = existingRelation === "assoc" || existingRelation === "semantic_prototype" || existingRelation === "synonymous_octet";
      const isFormalUpgrade = relation && relation !== "assoc" && (isWeak || (relation.startsWith("is_") && !existingRelation.startsWith("is_")));
      if (isFormalUpgrade) {
        node.oRels[existingIdx] = relation;
        this.markDirty(node.id);
        this.markConflictDirty(node.id);
        this.version++;
        return true;
      }
      return false;
    }

    if (node.oIds.length >= MAX_GRAPH_NODE_DEGREE) return false;
    node.oIds.push(targetId);
    node.oNames.push(targetLbl);
    node.oRels.push(relation);
    this.markDirty(node.id);
    this.markConflictDirty(node.id);
    this._bloomSet(node.id, targetId);
    this.version++;
    if (this.bitIntel && this.bitIntel.adjMatrix) {
      if (DIRECTIONAL_RELS.has(relation)) {
        this.bitIntel.adjMatrix.addDirectedEdge(node.id, targetId);
      } else {
        this.bitIntel.adjMatrix.addEdge(node.id, targetId);
      }
    }
    this.updateTopKMask(node);
    return true;
  }

  /**
   * Updates the 32-bit Dynamic Top-K Synaptic Bitmask for a node.
   * Only the top 20% most salient/resonant synaptic connections are activated.
   * Bypasses 80% of inactive connections in high-frequency graph reasoning.
   * @param {Object} node 
   * @returns {number} 32-bit integer mask
   */
  updateTopKMask(node) {
    if (!node || !node.oIds || node.oIds.length === 0) {
      if (node) node.topKMask = 0;
      return 0;
    }
    const len = Math.min(node.oIds.length, 32);
    if (len <= 2) {
      node.topKMask = (1 << len) - 1;
      return node.topKMask;
    }
    const scored = [];
    for (let i = 0; i < len; i++) {
      const target = this.nodes.get(node.oIds[i]);
      const blf = target ? target.blf || 0.5 : 0.5;
      const rel = node.oRels ? node.oRels[i] : "assoc";
      const relBonus = (rel && rel.startsWith("is_")) ? 0.3 : (rel === "causes" ? 0.25 : 0.0);
      scored.push({ idx: i, score: blf + relBonus });
    }
    scored.sort((a, b) => b.score - a.score);
    const kCount = Math.max(1, Math.round(len * 0.20)); // Top 20% active
    let mask = 0;
    for (let k = 0; k < kCount; k++) {
      mask |= (1 << scored[k].idx);
    }
    node.topKMask = mask;
    return mask;
  }

  /**
   * Retrieves the active top-K synaptic neighbors using fast bitwise SWAR manipulation.
   * @param {Object} node 
   * @returns {Array<Object>} List of top-K active neighbor nodes
   */
  getTopKNeighbors(node) {
    if (!node || !node.oIds || node.oIds.length === 0) return [];
    if (!node.topKMask || node.oIds.length <= 2) {
      return node.oIds.map(id => this.nodes.get(id)).filter(Boolean);
    }
    const result = [];
    let mask = node.topKMask;
    while (mask !== 0) {
      const lsb = mask & -mask;
      const idx = 31 - Math.clz32(lsb);
      if (idx < node.oIds.length) {
        const target = this.nodes.get(node.oIds[idx]);
        if (target) result.push(target);
      }
      mask &= mask - 1;
    }
    return result.length > 0 ? result : node.oIds.map(id => this.nodes.get(id)).filter(Boolean);
  }

  removeNeighbor(node, targetId) {
    if (!node || !targetId || !node.oIds) return false;
    const idx = node.oIds.indexOf(targetId);
    if (idx !== -1) {
      const lastIdx = node.oIds.length - 1;
      if (idx !== lastIdx) {
        node.oIds[idx] = node.oIds[lastIdx];
        if (node.oNames) node.oNames[idx] = node.oNames[lastIdx];
        if (node.oRels) node.oRels[idx] = node.oRels[lastIdx];
      }
      node.oIds.pop();
      if (node.oNames) node.oNames.pop();
      if (node.oRels) node.oRels.pop();
      this.markDirty(node.id);
      this.markConflictDirty(node.id);
      this.updateTopKMask(node);
      this.version++;
      if (this.bitIntel && this.bitIntel.adjMatrix && this.bitIntel.adjMatrix.removeEdge) {
        this.bitIntel.adjMatrix.removeEdge(node.id, targetId);
      }
      return true;
    }
    return false;
  }

  hasNeighbor(node, targetId) {
    if (!node || !node.oIds) return false;
    if (this.bitIntel && this.bitIntel.adjMatrix) {
      // O(1) lookup via SparseRowMatrix
      return this.bitIntel.adjMatrix.hasEdge(node.id, targetId);
    }
    if (!this._bloomCheck(node.id, targetId)) return false;
    return node.oIds.includes(targetId);
  }

  /**
   * Tarjan's Strongly Connected Components (SCC) Algorithm.
   * Finds all maximal sets of mutually reachable nodes (cycles/loops).
   * Runs in O(|V| + |E|) time. Useful for detecting circular logic or feedback loops.
   * @returns {Array<Array<string>>} An array of strongly connected components (each is an array of node IDs).
   */
  /**
   * VF2 Algorithm (Cordella et al. 2004) for Exact Subgraph Isomorphism:
   * Finds all subgraph isomorphisms between a given pattern graph and the main knowledge graph.
   * Enables mathematically exact structural pattern matching for logical deduction and abduction.
   * @param {Array<{ id: string, sdr?: SDR, lbl?: string }>} patternNodes
   * @param {Array<{ u: string, v: string, relation: string }>} patternEdges
   * @returns {Array<Map<string, string>>} Array of matching mappings (patternId -> graphNodeId)
   */
  findSubgraphIsomorphisms(patternNodes, patternEdges) {
    if (!patternNodes || patternNodes.length === 0) return [];
    
    // 1. Build adjacency lists for pattern
    const patAdj = new Map();
    for (const n of patternNodes) patAdj.set(n.id, []);
    for (const e of patternEdges) {
      patAdj.get(e.u).push({ target: e.v, rel: e.relation });
      // Assume directed for now, could be undirected based on rel
    }
    
    // 2. State structures for VF2
    const mappings = [];
    const core_1 = new Map(); // pattern node -> target node
    const core_2 = new Map(); // target node -> pattern node
    
    // Terminal sets (nodes connected to currently mapped nodes but not yet mapped)
    const in_1 = new Map();
    const out_1 = new Map();
    const in_2 = new Map();
    const out_2 = new Map();
    
    // 3. Feasibility and Semantic compatibility check
    const isFeasible = (n1, n2) => {
      // Semantic check
      const pNode = patternNodes.find(n => n.id === n1);
      const tNode = this.nodes.get(n2);
      if (!tNode) return false;
      
      // If pattern specifies exact label
      if (pNode.lbl && pNode.lbl !== tNode.lbl) {
        // Fallback to SDR similarity if label mismatch but SDR exists
        if (pNode.sdr && tNode.sdr) {
          if (pNode.sdr.hybridSimilarity(tNode.sdr) < 0.8) return false;
        } else {
          return false;
        }
      } else if (pNode.sdr && tNode.sdr) {
        if (pNode.sdr.hybridSimilarity(tNode.sdr) < 0.8) return false;
      }
      
      // Structural checks (Degrees)
      let outD1 = patAdj.get(n1).length;
      let inD1 = 0;
      for (const e of patternEdges) if (e.v === n1) inD1++;
      
      let outD2 = 0;
      let inD2 = 0;
      for (const edge of tNode.edges) outD2++;
      // Incoming degree estimation (can be expensive, simplify for now by checking backwards if needed, or assume target graph is larger)
      // For subgraph isomorphism, target degree must be >= pattern degree
      if (tNode.edges.length < outD1) return false;
      
      // Look-ahead edge compatibility
      for (const pEdge of patAdj.get(n1)) {
        if (core_1.has(pEdge.target)) {
          // Backward edge to mapped node must exist in target
          const tTarget = core_1.get(pEdge.target);
          const hasEdge = tNode.edges.some(e => e.targetId === tTarget && e.relation === pEdge.rel);
          if (!hasEdge) return false;
        }
      }
      for (const e of patternEdges) {
        if (e.v === n1 && core_1.has(e.u)) {
          // Forward edge from mapped node must exist in target
          const tSource = core_1.get(e.u);
          const sNode = this.nodes.get(tSource);
          if (!sNode) return false;
          const hasEdge = sNode.edges.some(edge => edge.targetId === n2 && edge.relation === e.relation);
          if (!hasEdge) return false;
        }
      }
      
      return true;
    };
    
    // 4. Recursive search
    const match = (depth) => {
      if (depth === patternNodes.length) {
        mappings.push(new Map(core_1));
        return;
      }
      
      // Select next pattern node (Candidate selection)
      let pCand = null;
      // Prefer nodes in out_1 or in_1
      for (const n of patternNodes) {
        if (!core_1.has(n.id)) {
          pCand = n.id;
          break; // Simplistic selection, VF2 usually selects from T1_in or T1_out
        }
      }
      if (!pCand) return;
      
      // Candidate targets
      let targets = [];
      // To optimize, if pNode has SDR, use LSH to find semantic candidates instead of iterating all nodes
      const pNode = patternNodes.find(n => n.id === pCand);
      if (pNode.sdr && this.lshBuckets) {
        const cands = this.lshBuckets.query(pNode.sdr, 20);
        targets = Array.from(cands).filter(t => this.nodes.has(t) && !core_2.has(t));
      } else {
        targets = this.nodeIds.filter(t => !core_2.has(t));
      }
      
      for (const tCand of targets) {
        if (isFeasible(pCand, tCand)) {
          // Add to state
          core_1.set(pCand, tCand);
          core_2.set(tCand, pCand);
          
          match(depth + 1);
          
          // Backtrack
          core_1.delete(pCand);
          core_2.delete(tCand);
        }
      }
    };
    
    match(0);
    return mappings;
  }

  findStronglyConnectedComponents() {
    let index = 0;
    const stack = [];
    const indices = new Map();
    const lowlinks = new Map();
    const onStack = new Set();
    const sccs = [];

    const strongConnect = (v) => {
      indices.set(v, index);
      lowlinks.set(v, index);
      index++;
      stack.push(v);
      onStack.add(v);

      const node = this.nodes.get(v);
      if (node && node.oIds) {
        for (const w of node.oIds) {
          if (!indices.has(w)) {
            strongConnect(w);
            lowlinks.set(v, Math.min(lowlinks.get(v), lowlinks.get(w)));
          } else if (onStack.has(w)) {
            lowlinks.set(v, Math.min(lowlinks.get(v), indices.get(w)));
          }
        }
      }

      if (lowlinks.get(v) === indices.get(v)) {
        const scc = [];
        let w = null;
        do {
          w = stack.pop();
          onStack.delete(w);
          scc.push(w);
        } while (w !== v);
        
        // Return non-trivial SCCs (cycles > 1) and self-loops
        if (scc.length > 1 || (node && node.oIds && node.oIds.includes(v))) {
          sccs.push(scc);
        }
      }
    };

    for (const v of this.nodeIds) {
      if (!indices.has(v)) {
        strongConnect(v);
      }
    }

    return sccs;
  }

  /**
   * A* Search Algorithm (Heuristic-Guided Semantic Pathfinding)
   * Finds the optimal path between two concepts using SDR cosine distance as an admissible heuristic.
   * Significantly outperforms naive BFS (which explores exponentially) by focusing on the semantic target.
   * Runs in O(|E| + |V| log |V|) using a priority queue.
   * @param {string} startId
   * @param {string} endId
   * @returns {string[]|null} Array of node IDs forming the shortest semantic path
   */
  findHeuristicPathAStar(startId, endId) {
    const startNode = this.nodes.get(startId);
    const endNode = this.nodes.get(endId);
    if (!startNode || !endNode) return null;

    const fScore = new Map();
    fScore.set(startId, this._heuristicCostEstimate(startNode, endNode));

    // True Priority Queue (MinHeap) implementation for O(V log V) pathfinding
    const openSet = new MinHeap((a, b) => (fScore.get(a) || Infinity) - (fScore.get(b) || Infinity));
    openSet.push(startId);
    
    const openSetContains = new Set([startId]);
    const cameFrom = new Map();
    
    const gScore = new Map();
    gScore.set(startId, 0);

    let steps = 0;
    const maxSteps = 2000;

    while (!openSet.isEmpty() && steps++ < maxSteps) {
      // Get node in openSet with lowest fScore (O(log V) instead of O(V log V))
      const currentId = openSet.pop();
      openSetContains.delete(currentId);

      if (currentId === endId) {
        const path = [currentId];
        let curr = currentId;
        while (cameFrom.has(curr)) {
          curr = cameFrom.get(curr);
          path.unshift(curr);
        }
        return path;
      }

      const currentNode = this.nodes.get(currentId);
      if (!currentNode) continue;

      let neighbors = this.getNeighbors(currentId, true);
      if (neighbors.length === 0) {
        neighbors = this.getNeighbors(currentId, false);
      }
      for (const neighborId of neighbors) {
        const neighborNode = this.nodes.get(neighborId);
        if (!neighborNode) continue;

        // Weight = 1.0 for each edge, but we penalize low-confidence beliefs
        const edgeWeight = 1.0 + (1.0 - (neighborNode.blf || 0.5));
        const tentativeGScore = (gScore.get(currentId) || Infinity) + edgeWeight;

        if (tentativeGScore < (gScore.get(neighborId) || Infinity)) {
          cameFrom.set(neighborId, currentId);
          gScore.set(neighborId, tentativeGScore);
          fScore.set(neighborId, tentativeGScore + this._heuristicCostEstimate(neighborNode, endNode));
          
          if (!openSetContains.has(neighborId)) {
            openSet.push(neighborId);
            openSetContains.add(neighborId);
          }
        }
      }
    }

    return null; // No path found
  }

  _heuristicCostEstimate(nodeA, nodeB) {
    if (!nodeA.sdr || !nodeB.sdr) return 1.0;
    // Euclidean/Cosine heuristic equivalent in bitspace: 1.0 - Cosine Similarity
    // Max similarity = 1.0 (distance 0), Min = 0.0 (distance 1.0)
    const sim = nodeA.sdr.cosine(nodeB.sdr);
    return Math.max(0.0, 1.0 - sim);
  }

  _isProtectedOrStructured(node) {
    if (!node || !node.sdr) return true;
    // Only nodes created or restored with an explicit, validated metadata marker
    // may participate in lossy semantic contraction. Missing is not equivalent to true.
    if (node.mergeMetadataComplete !== true) return true;
    const flags = node.flags;
    if (typeof flags !== "number" || !Number.isInteger(flags) ||
        flags < 0 || flags > 0xffffffff ||
        typeof node.isCore !== "boolean" ||
        !Array.isArray(node.structuredVerbs) ||
        !node.structuredVerbs.every(verb => typeof verb === "string")) return true;
    const lbl = typeof node.lbl === "string" ? node.lbl : "";
    // 32 = protected/core. Bit 64 is overloaded: GraphManager.add() uses it
    // both for sentence scaffolds and unresolved vocabulary placeholders.
    // Protect actual placeholders by semantic identity, not the shared bit alone;
    // sentence scaffolds remain eligible for the normal relation/MDL safety gates.
    if ((flags & 32) !== 0 || node.isCore === true) return true;
    if ((flags & 64) !== 0 &&
        (lbl === String(node.id) || semanticSpace.isPlaceholderHash(lbl))) return true;
    if (node.structuredVerbs.length > 0) return true;
    if (
      lbl.startsWith("fact_negation:") ||
      lbl.startsWith("fact_locator:") ||
      lbl.startsWith("octet_forest:") ||
      lbl.startsWith("meta:") ||
      lbl.startsWith("axiom:") ||
      lbl.startsWith("goal:")
    ) {
      return true;
    }
    if (Array.isArray(node.oRels)) {
      for (let i = 0; i < node.oRels.length; i++) {
        const rel = node.oRels[i];
        if (rel && (rel.startsWith("not_") || rel.includes("_in:"))) return true;
      }
    }
    return false;
  }

  _canMergeNodes(target, source) {
    if (!target || !source || target.id === source.id) return false;
    if (this._isProtectedOrStructured(target) || this._isProtectedOrStructured(source)) return false;

    // SDR.hybridSimilarity intentionally operates on bit arrays only. Modality
    // is separate node metadata, so bitwise proximity cannot authorize cross-modal
    // contraction. Also reject internally inconsistent persisted modality metadata.
    const modalityOf = (node) => {
      const nodeModality = node.modality;
      const sdrModality = node.sdr?.modality;
      if (nodeModality !== undefined && nodeModality !== null &&
          sdrModality !== undefined && sdrModality !== null &&
          nodeModality !== sdrModality) return null;
      const modality = nodeModality ?? sdrModality ?? 0;
      if (typeof modality !== "number" || !Number.isInteger(modality) ||
          modality < 0 || modality > 0xffffffff) return null;
      return modality;
    };
    const targetModality = modalityOf(target);
    const sourceModality = modalityOf(source);
    return targetModality !== null && sourceModality !== null &&
      targetModality === sourceModality;
  }

  /**
   * LSH-Indexed Priority-Queue Two-Part Minimum Description Length (MDL) Graph Compaction.
   * Evaluates candidate pairs via O(1) LSH + chunk neighbors and merges only when
   * L(Model) + L(Data|Model) strictly decreases under a bounded wall-clock budget.
   */
  compactGraphMDL(options = {}) {
    const t0 = performance.now();
    const budgetMs = Math.max(0.5, Number(options.budgetMs) || 2.5);
    const sampleSize = Math.max(8, Number(options.sampleSize) || 48);
    const maxMerges = Math.max(1, Number(options.maxMerges) || 24);
    const emptyResult = {
      mergedCount: 0,
      evaluatedPairs: 0,
      mdlBitsSaved: 0,
      structuralCompactionRatio: this.structuralCompactionRatio || 0,
      elapsedMs: 0,
    };

    if (this._isStateImporting || this._isCompressing || this.nodeIds.length < 20) return emptyResult;
    this._isCompressing = true;
    Profiler.start("GraphManager.compactGraphMDL");

    let mergedCount = 0;
    let evaluatedPairs = 0;
    let mdlBitsSaved = 0;
    const diagnostics = this.collectMdlDiagnostics === true ? {
      anchorCount: 0,
      eligibleAnchorCount: 0,
      candidateIdsGenerated: 0,
      uniqueCandidatePairs: 0,
      duplicateCandidatePairs: 0,
      compatibilityRejectedPairs: 0,
      evaluatedPairs: 0,
      popcountRejectedPairs: 0,
      similarityRejectedPairs: 0,
      neighborhoodRejectedPairs: 0,
      nonPositiveGainPairs: 0,
      queuedPairs: 0,
      capacityRejectedPairs: 0,
      capacityPromotedPairs: 0,
      capacityScoreRecheckedPairs: 0,
      capacityQueueConflictPairs: 0,
      capacityDeferredRemaining: 0,
      staleQueuedPairs: 0,
      applyEligibilityRejectedPairs: 0,
      attemptedMerges: 0,
      mergePreflightRejected: 0,
      mergePreflightRejectReasons: {},
      mergePreflightRejectDetails: {},
      successfulMerges: 0,
    } : null;
    const bumpDiagnostic = (key) => {
      if (diagnostics) diagnostics[key]++;
    };
    const deferredCapacityPairs = [];

    try {
      const totalNodes = this.nodeIds.length;
      const actualSampleSize = Math.min(sampleSize, totalNodes);

      // 1. Assemble priority anchors (recent dirty tail FIRST so fresh duplicates compact immediately + explicit priority + active + rotating cursor)
      const anchorIds = [];
      const anchorSeen = new Set();
      const pushAnchor = (id) => {
        if (!id || anchorSeen.has(id) || anchorIds.length >= actualSampleSize) return;
        anchorSeen.add(id);
        anchorIds.push(id);
      };

      const tailCap = Math.min(actualSampleSize, Math.max(12, Math.floor(actualSampleSize * 0.45)));
      for (let i = totalNodes - 1; i >= 0 && anchorIds.length < tailCap; i--) {
        pushAnchor(this.nodeIds[i]);
      }

      const priorityCap = Math.min(actualSampleSize, anchorIds.length + Math.max(4, Math.floor(actualSampleSize * 0.20)));
      if (Array.isArray(options.priorityIds)) {
        for (let i = 0; i < options.priorityIds.length && anchorIds.length < priorityCap; i++) {
          pushAnchor(options.priorityIds[i]);
        }
      }
      const activeCap = Math.min(actualSampleSize, anchorIds.length + Math.max(4, Math.floor(actualSampleSize * 0.15)));
      if (this.activeNodeSet && this.activeNodeSet.size > 0) {
        for (const id of this.activeNodeSet) {
          if (anchorIds.length >= activeCap) break;
          pushAnchor(id);
        }
      }

      const startIndex = (this._compressCursor || 0) % totalNodes;
      let cursorStep = 0;
      for (let i = 0; i < totalNodes && anchorIds.length < actualSampleSize; i++) {
        cursorStep = i + 1;
        const idx = (startIndex + i) % totalNodes;
        pushAnchor(this.nodeIds[idx]);
      }
      this._compressCursor = (startIndex + Math.max(1, cursorStep)) % Math.max(1, this.nodeIds.length);

      // 2. Build O(sampleSize) pigeonhole index on 4 non-microfeature words [1, 3, 5, 7]
      const PIGEON_WORDS = [1, 3, 5, 7];
      const wordMaps = [new Map(), new Map(), new Map(), new Map()];
      const anchorNodes = [];
      if (diagnostics) diagnostics.anchorCount = anchorIds.length;
      for (let i = 0; i < anchorIds.length; i++) {
        const node = this.nodes.get(anchorIds[i]);
        if (this._isProtectedOrStructured(node)) continue;
        anchorNodes.push(node);
        bumpDiagnostic("eligibleAnchorCount");
        const sb = node.sdr.b;
        for (let wi = 0; wi < 4; wi++) {
          const val = sb[PIGEON_WORDS[wi]];
          if (val === 0) continue;
          let list = wordMaps[wi].get(val);
          if (!list) {
            list = [node.id];
            wordMaps[wi].set(val, list);
          } else if (list.length < 48) {
            list.push(node.id);
          }
        }
      }

      // 3. Score selective LSH + O(1) word-pigeonhole + same-chunk pairs using Two-Part MDL with Union-Find source tracking
      const pairHeap = new MinHeap((a, b) => b.bitsSaved - a.bitsSaved);
      const seenPairs = new Set();
      const queuedSource = new Set();
      const targetMergeCount = new Map();
      // Capacity-rejected pairs are retained without reserving their source.
      // A successful merge can deduplicate an inbound edge and free capacity.
      const scanDeadline = t0 + budgetMs * 0.45;
      const lshDirect = (this.lshBuckets && this.lshBuckets.levels && this.lshBuckets.levels[0])
        ? this.lshBuckets.levels[0]
        : this.lshBuckets;
      const hashBuf = lshDirect ? lshDirect._hashBuf : null;
      const MAX_CANDS_PER_ANCHOR = 8;

      // Deferred pairs can outlive graph mutations. Recompute their canonical
      // direction, similarity/neighborhood eligibility, and MDL gain before
      // promoting them back into the heap; never reuse an old score blindly.
      const refreshDeferredPair = (pair) => {
        const nodeA = this.nodes.get(pair.targetId);
        const nodeB = this.nodes.get(pair.sourceId);
        if (!this._canMergeNodes(nodeA, nodeB)) return null;

        const scoreA = (nodeA.blf || 0.5) + (nodeA.oIds?.length || 0) * 0.05;
        const scoreB = (nodeB.blf || 0.5) + (nodeB.oIds?.length || 0) * 0.05;
        const target = scoreA >= scoreB ? nodeA : nodeB;
        const source = scoreA >= scoreB ? nodeB : nodeA;

        const sbTarget = target.sdr.b;
        const sbSource = source.sdr.b;
        const vP = Bitwise.vectorPopcounts256(sbTarget, 0, sbSource, 0);
        if (Math.abs(vP.popA - vP.popB) > 16) return null;
        const jaccard = vP.union > 0 ? vP.intersect / vP.union : 0;
        const denom = Math.sqrt(vP.popA * vP.popB);
        const sim = 0.5 * jaccard + 0.5 * (denom > 0 ? vP.intersect / denom : 0);
        if (sim < 0.90) return null;

        const neighborsA = target.oIds || [];
        const neighborsB = source.oIds || [];
        const minDeg = Math.min(neighborsA.length, neighborsB.length);
        let intersection = 0;
        if (minDeg === 1 && neighborsA.length === 1 && neighborsB.length === 1) {
          if (neighborsA[0] === neighborsB[0]) intersection = 1;
        } else if (minDeg > 0) {
          if (neighborsA.length * neighborsB.length <= 24) {
            for (let k = 0; k < neighborsA.length; k++) {
              if (neighborsB.indexOf(neighborsA[k]) !== -1) intersection++;
            }
          } else {
            const setB = new Set(neighborsB);
            for (let k = 0; k < neighborsA.length; k++) {
              if (setB.has(neighborsA[k])) intersection++;
            }
          }
        }
        const overlap = minDeg === 0 ? 1 : intersection / minDeg;
        if (minDeg === 0 && sim < 0.96) return null;
        if (minDeg > 0 && overlap < 0.65 && !(sim >= 0.985 && intersection >= 1)) return null;

        const srcB0 = sbSource[0];
        let kSource = source._mdlKVer === srcB0 ? source._mdlK : -1;
        if (kSource < 0) {
          kSource = BitwiseMDLCompressor.estimateKolmogorovComplexity(source.sdr);
          source._mdlK = kSource;
          source._mdlKVer = srcB0;
        }
        const residualBits = Math.max(0, vP.popA + vP.popB - (vP.intersect << 1));
        const nonOverlapEdges = Math.max(0, (source.oIds?.length || 0) - intersection);
        const edgeTransferCost = nonOverlapEdges * 8;
        const bitsSaved = kSource + 32 - (residualBits + edgeTransferCost);
        if (bitsSaved <= 0) return null;

        return { targetId: target.id, sourceId: source.id, bitsSaved };
      };

      for (let aIdx = 0; aIdx < anchorNodes.length; aIdx++) {
        if (queuedSource.size >= maxMerges || (aIdx >= 16 && performance.now() >= scanDeadline) || (performance.now() - t0 >= budgetMs * 0.85)) break;
        const nodeA = anchorNodes[aIdx];
        const idA = nodeA.id;
        if (queuedSource.has(idA)) continue;

        const sbA = nodeA.sdr.b;
        const popA = nodeA._mdlPopVer === sbA[0] ? nodeA._mdlPop : (nodeA._mdlPop = nodeA.sdr.popcount(), nodeA._mdlPopVer = sbA[0], nodeA._mdlPop);

        const candidateIds = new Set();

        // 3a. O(1) Pigeonhole exact/near-duplicate hits across [1, 3, 5, 7]
        for (let wi = 0; wi < 4 && candidateIds.size < MAX_CANDS_PER_ANCHOR; wi++) {
          const val = sbA[PIGEON_WORDS[wi]];
          if (val === 0) continue;
          const matches = wordMaps[wi].get(val);
          if (matches && matches.length > 1) {
            for (let m = 0; m < matches.length && candidateIds.size < MAX_CANDS_PER_ANCHOR; m++) {
              const cid = matches[m];
              if (cid !== idA && !queuedSource.has(cid)) candidateIds.add(cid);
            }
          }
        }

        // 3b. Multi-band LSH selective buckets across all bands (avoids h===0 bucket starvation)
        if (candidateIds.size < MAX_CANDS_PER_ANCHOR && lshDirect && lshDirect.tables && typeof lshDirect._hashAll === "function") {
          const hashes = lshDirect._hashAll(nodeA.sdr, hashBuf);
          const numBands = lshDirect.bands;
          for (let b = 0; b < numBands && candidateIds.size < MAX_CANDS_PER_ANCHOR; b++) {
            const h = hashes[b];
            const bucket = lshDirect.tables[b].get(h);
            if (!bucket || bucket.length < 2) continue;
            if (h === 0 && bucket.length > 32) continue;
            const step = bucket.length > 16 ? Math.ceil(bucket.length / 16) : 1;
            let addedFromBand = 0;
            for (let j = bucket.length - 1; j >= 0 && addedFromBand < 8 && candidateIds.size < MAX_CANDS_PER_ANCHOR; j -= step) {
              const item = bucket[j];
              const cid = item && item.id !== undefined ? item.id : item;
              if (cid && cid !== idA && !queuedSource.has(cid)) {
                if (item && item.pop !== undefined && Math.abs(item.pop - popA) > 16) continue;
                candidateIds.add(cid);
                addedFromBand++;
              }
            }
          }
        }

        // 3c. O(1) local cognitive chunk tail check (only when sparse LSH/word hits < 6)
        if (candidateIds.size < 6 && this.chunkManager && typeof this.chunkManager.getChunkForNode === "function") {
          const chunk = this.chunkManager.getChunkForNode(idA);
          if (chunk && chunk.nodeIds && chunk.nodeIds.size > 1) {
            let chunkCount = 0;
            for (const cid of chunk.nodeIds) {
              if (cid !== idA && !queuedSource.has(cid)) {
                candidateIds.add(cid);
                if (++chunkCount >= 6 || candidateIds.size >= MAX_CANDS_PER_ANCHOR) break;
              }
            }
          }
        }

        if (diagnostics) diagnostics.candidateIdsGenerated += candidateIds.size;
        for (const idB of candidateIds) {
          if ((evaluatedPairs & 7) === 7 && performance.now() >= scanDeadline) break;
          if (idB === idA || queuedSource.has(idB) || queuedSource.has(idA)) continue;
          const pairKey = idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
          if (seenPairs.has(pairKey)) {
            bumpDiagnostic("duplicateCandidatePairs");
            continue;
          }
          seenPairs.add(pairKey);
          bumpDiagnostic("uniqueCandidatePairs");

          const nodeB = this.nodes.get(idB);
          if (!this._canMergeNodes(nodeA, nodeB)) {
            bumpDiagnostic("compatibilityRejectedPairs");
            continue;
          }

          evaluatedPairs++;
          bumpDiagnostic("evaluatedPairs");
          const sbB = nodeB.sdr.b;
          const vP = Bitwise.vectorPopcounts256(sbA, 0, sbB, 0);
          if (Math.abs(vP.popA - vP.popB) > 16) {
            bumpDiagnostic("popcountRejectedPairs");
            continue;
          }
          const jaccard = vP.union > 0 ? vP.intersect / vP.union : 0;
          const denom = Math.sqrt(vP.popA * vP.popB);
          const sim = 0.5 * jaccard + 0.5 * (denom > 0 ? vP.intersect / denom : 0);
          if (sim < 0.90) {
            bumpDiagnostic("similarityRejectedPairs");
            continue;
          }

          const neighborsA = nodeA.oIds || [];
          const neighborsB = nodeB.oIds || [];
          const minDeg = Math.min(neighborsA.length, neighborsB.length);
          let intersection = 0;
          if (minDeg === 1 && neighborsA.length === 1 && neighborsB.length === 1) {
            if (neighborsA[0] === neighborsB[0]) intersection = 1;
          } else if (minDeg > 0) {
            if (neighborsA.length * neighborsB.length <= 24) {
              for (let k = 0; k < neighborsA.length; k++) {
                if (neighborsB.indexOf(neighborsA[k]) !== -1) intersection++;
              }
            } else {
              const setB = new Set(neighborsB);
              for (let k = 0; k < neighborsA.length; k++) {
                if (setB.has(neighborsA[k])) intersection++;
              }
            }
          }
          const overlap = minDeg === 0 ? 1 : intersection / minDeg;
          if (minDeg === 0 && sim < 0.96) {
            bumpDiagnostic("neighborhoodRejectedPairs");
            continue;
          }
          if (minDeg > 0 && overlap < 0.65 && !(sim >= 0.985 && intersection >= 1)) {
            bumpDiagnostic("neighborhoodRejectedPairs");
            continue;
          }

          // Canonical target keeps higher belief/connectivity (and never picks an already-queued source)
          const scoreA = (nodeA.blf || 0.5) + neighborsA.length * 0.05;
          const scoreB = (nodeB.blf || 0.5) + neighborsB.length * 0.05;
          const target = scoreA >= scoreB ? nodeA : nodeB;
          const source = scoreA >= scoreB ? nodeB : nodeA;
          if (queuedSource.has(target.id) || queuedSource.has(source.id)) continue;

          // Snapshot capacity before deciding whether this pair can reserve its source.
          // An over-capacity pair is deferred, not discarded: another merge may
          // deduplicate one of its inbound edges and make it feasible later.
          const capacityProjection = projectMergeTargetDegree(target, source);

          const srcB0 = source.sdr.b[0];
          let kSource = source._mdlKVer === srcB0 ? source._mdlK : -1;
          if (kSource < 0) {
            kSource = BitwiseMDLCompressor.estimateKolmogorovComplexity(source.sdr);
            source._mdlK = kSource;
            source._mdlKVer = srcB0;
          }
          const residualBits = Math.max(0, vP.popA + vP.popB - (vP.intersect << 1));
          const nonOverlapEdges = Math.max(0, (source.oIds?.length || 0) - intersection);
          const edgeTransferCost = nonOverlapEdges * 8;
          const bitsSaved = kSource + 32 - (residualBits + edgeTransferCost);

          if (bitsSaved > 0) {
            const pair = {
              targetId: target.id,
              sourceId: source.id,
              bitsSaved,
            };
            if (!capacityProjection.fits) {
              bumpDiagnostic("capacityRejectedPairs");
              deferredCapacityPairs.push(pair);
              continue;
            }
            bumpDiagnostic("queuedPairs");
            pairHeap.push(pair);
            queuedSource.add(source.id);
            const tCount = (targetMergeCount.get(target.id) || 0) + 1;
            targetMergeCount.set(target.id, tCount);
            if (source.id === idA || tCount >= 4) break;
          } else {
            bumpDiagnostic("nonPositiveGainPairs");
          }
        }
      }

      // 4. Apply highest-MDL-gain merges greedily within remaining time budget
      const mergedIds = new Set();
      while (!pairHeap.isEmpty() && mergedCount < maxMerges && (mergedCount === 0 || performance.now() - t0 < budgetMs)) {
        const best = pairHeap.pop();
        if (!best || mergedIds.has(best.targetId) || mergedIds.has(best.sourceId)) {
          bumpDiagnostic("staleQueuedPairs");
          continue;
        }
        const target = this.nodes.get(best.targetId);
        const source = this.nodes.get(best.sourceId);
        if (!this._canMergeNodes(target, source)) {
          bumpDiagnostic("applyEligibilityRejectedPairs");
          continue;
        }

        bumpDiagnostic("attemptedMerges");
        const didMerge = this._mergeNodes(best.targetId, best.sourceId);
        if (!didMerge) {
          bumpDiagnostic("mergePreflightRejected");
          const reason = this._lastMdlMergeRejectReason || "unspecified";
          if (reason === "target-degree-cap") {
            // Release the reservation so the pair can be reconsidered after a
            // later successful contraction changes the graph's capacity.
            queuedSource.delete(best.sourceId);
            deferredCapacityPairs.push(best);
            bumpDiagnostic("capacityRejectedPairs");
          }
          if (diagnostics) {
            diagnostics.mergePreflightRejectReasons[reason] =
              (diagnostics.mergePreflightRejectReasons[reason] || 0) + 1;
            const details = this._lastMdlMergeRejectDetails;
            if (details) {
              const samples = diagnostics.mergePreflightRejectDetails[reason] ||
                (diagnostics.mergePreflightRejectDetails[reason] = []);
              if (samples.length < 64) samples.push({ ...details });
            }
          }
          continue;
        }
        bumpDiagnostic("successfulMerges");
        mergedIds.add(best.sourceId);
        mergedCount++;
        mdlBitsSaved += best.bitsSaved;

        // Reconsider deferred pairs only after a successful graph mutation.
        // This preserves options whose target degree may have fallen through
        // inbound-edge deduplication, without paying a failed full preflight
        // on every compaction call.
        for (let i = deferredCapacityPairs.length - 1; i >= 0; i--) {
          const deferred = deferredCapacityPairs[i];
          if (mergedIds.has(deferred.targetId) || mergedIds.has(deferred.sourceId)) {
            deferredCapacityPairs.splice(i, 1);
            continue;
          }
          const refreshed = refreshDeferredPair(deferred);
          bumpDiagnostic("capacityScoreRecheckedPairs");
          if (!refreshed) {
            deferredCapacityPairs.splice(i, 1);
            continue;
          }
          deferredCapacityPairs[i] = refreshed;
          const deferredTarget = this.nodes.get(refreshed.targetId);
          const deferredSource = this.nodes.get(refreshed.sourceId);
          if (queuedSource.has(refreshed.targetId) || queuedSource.has(refreshed.sourceId)) {
            // Do not place competing contractions for the same source/target
            // into the heap; wait until the competing reservation is resolved.
            bumpDiagnostic("capacityQueueConflictPairs");
            continue;
          }
          if (projectMergeTargetDegree(deferredTarget, deferredSource).fits) {
            deferredCapacityPairs.splice(i, 1);
            pairHeap.push(refreshed);
            queuedSource.add(refreshed.sourceId);
            bumpDiagnostic("queuedPairs");
            bumpDiagnostic("capacityPromotedPairs");
          }
        }
      }

      if (mergedCount > 0) {
        this.version++;
        this.totalMdlBitsSaved = (this.totalMdlBitsSaved || 0) + mdlBitsSaved;
        this.lastMdlBitsSaved = mdlBitsSaved;
        this.totalCompactedNodes = (this.totalCompactedNodes || 0) + mergedCount;
        this.structuralCompactionRatio = Number(
          (this.totalMdlBitsSaved / Math.max(1, this.nodes.size * 64)).toFixed(4)
        );
        bus.emit("SYS_LOG", {
          type: "GRAPH",
          msg: `MDL Graph Compaction: merged ${mergedCount} redundant nodes (saved ${mdlBitsSaved} MDL bits).`,
        });
      }
    } finally {
      this._isCompressing = false;
      Profiler.end("GraphManager.compactGraphMDL");
    }

    const elapsedMs = Number((performance.now() - t0).toFixed(3));
    if (diagnostics) {
      diagnostics.capacityDeferredRemaining = deferredCapacityPairs.length;
      diagnostics.mergedCount = mergedCount;
      diagnostics.evaluatedPairs = evaluatedPairs;
      diagnostics.mdlBitsSaved = mdlBitsSaved;
      diagnostics.elapsedMs = elapsedMs;
      this.lastMdlCompactionDiagnostics = diagnostics;
      if (!Array.isArray(this.mdlCompactionDiagnosticHistory)) {
        this.mdlCompactionDiagnosticHistory = [];
      }
      this.mdlCompactionDiagnosticHistory.push({
        ...diagnostics,
        mergePreflightRejectReasons: { ...diagnostics.mergePreflightRejectReasons },
      });
      if (this.mdlCompactionDiagnosticHistory.length > 128) {
        this.mdlCompactionDiagnosticHistory.shift();
      }
    }

    return {
      mergedCount,
      evaluatedPairs,
      mdlBitsSaved,
      structuralCompactionRatio: this.structuralCompactionRatio || 0,
      elapsedMs,
      ...(diagnostics ? { diagnostics } : {}),
    };
  }

  compressGraph(sampleSize = 30, options = {}) {
    if (this._isCompressing) return null;
    if (this.nodeIds.length < 20) return null;
    if (!options.force && this.bitIntel && this.bitIntel.batcher && this.bitIntel.batcher.queueDepth > 120) return null;
    try {
      return this.compactGraphMDL({
        sampleSize,
        budgetMs: options.budgetMs ?? 2.2,
        maxMerges: options.maxMerges ?? 16,
        priorityIds: options.priorityIds,
      });
    } catch (e) {
      this._isCompressing = false;
      console.error("Compression error:", e);
      return null;
    }
  }

  _mergeNodes(targetId, sourceId) {
    const reject = (reason, details = null) => {
      this._lastMdlMergeRejectReason = reason;
      this._lastMdlMergeRejectDetails = this.collectMdlDiagnostics === true ? details : null;
      return false;
    };
    this._lastMdlMergeRejectReason = null;
    this._lastMdlMergeRejectDetails = null;
    if (targetId === sourceId) return reject("same-node");
    const target = this.nodes.get(targetId);
    const source = this.nodes.get(sourceId);
    if (!target || !source) return reject("missing-node");
    if (!this._canMergeNodes(target, source)) return reject("eligibility");

    const weakRelations = new Set(["assoc", "semantic_prototype", "synonymous_octet"]);
    const relationAt = (node, index) => node.oRels?.[index] || "assoc";
    const incompatibleRelations = (a, b) =>
      a !== b && !weakRelations.has(a) && !weakRelations.has(b);

    // Preflight both directions before changing anything. A single-edge adjacency
    // list cannot represent two different formal relations to the same endpoint.
    const sourceOutgoing = [];
    const sourceOutgoingSeen = new Set();
    for (let i = 0; i < (source.oIds || []).length; i++) {
      const neighborId = source.oIds[i];
      if (neighborId === targetId || neighborId === sourceId || sourceOutgoingSeen.has(neighborId)) continue;
      sourceOutgoingSeen.add(neighborId);
      const sourceRel = relationAt(source, i);
      const targetIdx = target.oIds ? target.oIds.indexOf(neighborId) : -1;
      if (targetIdx !== -1 && incompatibleRelations(relationAt(target, targetIdx), sourceRel)) return reject("outgoing-relation-conflict");
      sourceOutgoing.push({
        neighborId,
        name: source.oNames ? source.oNames[i] : null,
        relation: sourceRel,
      });
    }
    // Share the exact projection with candidate selection and addNeighbor's cap.
    // This remains a preflight: all relation and incoming-edge checks still run.
    const capacityProjection = projectMergeTargetDegree(target, source);
    if (!capacityProjection.fits) {
      return reject("target-degree-cap", {
        targetDegreeBefore: capacityProjection.targetDegreeBefore,
        targetHasSourceBacklink: capacityProjection.targetHasSourceBacklink,
        additionalOutgoing: capacityProjection.additionalOutgoing,
        projectedTargetDegree: capacityProjection.projectedTargetDegree,
        maxDegree: capacityProjection.maxDegree,
      });
    }

    // Incoming edges are indexed in two separate structures: directed relations
    // live in revDirMatrix; associative/undirected relations live in matrix.
    // Inspect both indexes, then confirm the source node's actual adjacency list.
    const adjacency = this.bitIntel && this.bitIntel.adjMatrix ? this.bitIntel.adjMatrix : null;
    const removeUndirectedIndex = (fromId, toId) => {
      if (!adjacency || !adjacency.matrix || !adjacency.matrix.clearBit || !adjacency.idMap) return;
      const fromIndex = adjacency.idMap.get(fromId);
      const toIndex = adjacency.idMap.get(toId);
      if (fromIndex === undefined || toIndex === undefined) return;
      if (adjacency.matrix.clearBit(fromIndex, toIndex)) {
        if (adjacency.degrees) adjacency.degrees[fromIndex] = Math.max(0, adjacency.degrees[fromIndex] - 1);
        adjacency.dirtyNodes?.add(fromIndex);
      }
      if (adjacency.matrix.clearBit(toIndex, fromIndex)) {
        if (adjacency.degrees) adjacency.degrees[toIndex] = Math.max(0, adjacency.degrees[toIndex] - 1);
        adjacency.dirtyNodes?.add(toIndex);
      }
      if (adjacency.pmaCache) {
        const cacheKey = fromId < toId ? (fromId + "_" + toId) : (toId + "_" + fromId);
        adjacency.pmaCache.delete(cacheKey);
      }
    };
    const incomingIds = new Set();
    if (adjacency && adjacency.idMap && adjacency.idMap.has(sourceId)) {
      const sourceIndex = adjacency.idMap.get(sourceId);
      const collectRow = (sparseMatrix) => {
        const row = sparseMatrix && sparseMatrix.rows ? sparseMatrix.rows.get(sourceIndex) : null;
        if (!row) return;
        for (let k = 0; k < row.wordIdxs.length; k++) {
          const wordIdx = row.wordIdxs[k];
          let word = row.words[k] >>> 0;
          while (word !== 0) {
            const bit = Sys.ctz32(word);
            const neighborId = adjacency.reverseMap[(wordIdx << 5) + bit];
            if (neighborId !== undefined && neighborId !== sourceId && neighborId !== targetId) {
              incomingIds.add(neighborId);
            }
            word = (word & (word - 1)) >>> 0;
          }
        }
      };
      collectRow(adjacency.revDirMatrix);
      collectRow(adjacency.matrix);
    } else {
      // No reverse index is available: correctness requires a graph scan.
      for (const [id, node] of this.nodes) {
        if (id !== sourceId && id !== targetId && node.oIds?.includes(sourceId)) incomingIds.add(id);
      }
    }

    const incoming = [];
    for (const incomingId of incomingIds) {
      const node = this.nodes.get(incomingId);
      if (!node || !Array.isArray(node.oIds)) continue;
      const sourceIndex = node.oIds.indexOf(sourceId);
      if (sourceIndex === -1) continue;
      const sourceRel = relationAt(node, sourceIndex);
      const targetIndex = node.oIds.indexOf(targetId);
      if (targetIndex !== -1 && incompatibleRelations(relationAt(node, targetIndex), sourceRel)) {
        return reject("incoming-relation-conflict");
      }
      incoming.push({ id: incomingId, node, sourceIndex, targetIndex, sourceRel });
    }

    // All rejection conditions have now been checked; mutation can begin.
    target.blf = Math.max(target.blf || 0.5, source.blf || 0.5);
    target.act = Math.min(1.0, (target.act || 0.5) + (source.act || 0) * 0.5);

    // Remove the target -> source backlink first. It becomes a self-loop after
    // contraction and its slot is needed before addNeighbor transfers source
    // edges; removing it later would make the 28-edge cap reject a valid merge.
    if (target.oIds?.includes(sourceId)) {
      this.removeNeighbor(target, sourceId);
    }

    // Transfer outgoing relationships with their original relation types.
    // addNeighbor can upgrade the edge record in place; keep the matrix index in sync too.
    for (const edge of sourceOutgoing) {
      const existingIndex = target.oIds ? target.oIds.indexOf(edge.neighborId) : -1;
      const existingRelation = existingIndex === -1 ? null : relationAt(target, existingIndex);
      this.addNeighbor(target, edge.neighborId, edge.name, edge.relation);
      const retainedIndex = target.oIds ? target.oIds.indexOf(edge.neighborId) : -1;
      const retainedRelation = relationAt(target, retainedIndex);
      if (adjacency) {
        if (DIRECTIONAL_RELS.has(retainedRelation)) {
          if (existingIndex !== -1 && weakRelations.has(existingRelation) &&
              !DIRECTIONAL_RELS.has(existingRelation)) {
            removeUndirectedIndex(targetId, edge.neighborId);
          }
          adjacency.addDirectedEdge(targetId, edge.neighborId);
        } else {
          adjacency.addEdge(targetId, edge.neighborId);
        }
      }
    }

    // Repoint every indexed incoming edge and preserve directionality.
    for (const edge of incoming) {
      const { id, node, sourceIndex, targetIndex, sourceRel } = edge;
      let upgradedExisting = false;
      if (targetIndex === -1) {
        node.oIds[sourceIndex] = targetId;
        if (node.oNames) node.oNames[sourceIndex] = target.lbl;
      } else {
        const existingRel = relationAt(node, targetIndex);
        upgradedExisting = sourceRel !== "assoc" && weakRelations.has(existingRel);
        if (upgradedExisting && node.oRels) node.oRels[targetIndex] = sourceRel;
        if (node.oNames) node.oNames[targetIndex] = target.lbl;

        // Collapse the duplicate endpoint without breaking parallel metadata arrays.
        const lastIndex = node.oIds.length - 1;
        if (sourceIndex !== lastIndex) {
          node.oIds[sourceIndex] = node.oIds[lastIndex];
          if (node.oNames) node.oNames[sourceIndex] = node.oNames[lastIndex];
          if (node.oRels) node.oRels[sourceIndex] = node.oRels[lastIndex];
        }
        node.oIds.pop();
        if (node.oNames) node.oNames.pop();
        if (node.oRels) node.oRels.pop();
      }

      const finalIndex = node.oIds.indexOf(targetId);
      const retainedRelation = relationAt(node, finalIndex);
      if (adjacency) {
        if (DIRECTIONAL_RELS.has(retainedRelation)) {
          if (upgradedExisting) removeUndirectedIndex(id, targetId);
          adjacency.addDirectedEdge(id, targetId);
        } else {
          adjacency.addEdge(id, targetId);
        }
      }
      this._bloomSet(id, targetId);
      this.markDirty(id);
      this.markConflictDirty(id);
      this.updateTopKMask(node);
    }

    // Remove source using the centralized cleanup path after all edges are redirected.
    this.removeNode(sourceId, true);
    this.markDirty(targetId);
    return true;
  }

  getNeighbors(id, topKOnly = false) {
    const node = this.nodes.get(id);
    if (!node || !Array.isArray(node.oIds)) return [];
    if (!topKOnly || !node.topKMask || node.oIds.length <= 2) {
      return node.oIds;
    }
    const result = [];
    let mask = node.topKMask;
    while (mask !== 0) {
      const lsb = mask & -mask;
      const idx = 31 - Math.clz32(lsb);
      if (idx < node.oIds.length) {
        result.push(node.oIds[idx]);
      }
      mask &= mask - 1;
    }
    return result.length > 0 ? result : node.oIds;
  }

  /**
   * Calculates real-time synaptic bitmask sparsity across the knowledge graph.
   * @returns {Object} Sparsity ratio and counts
   */
  getTopKMaskSparsity() {
    let totalEdges = 0;
    let activeEdges = 0;
    let nodeCount = 0;
    for (const node of this.nodes.values()) {
      if (node.oIds && node.oIds.length > 0) {
        totalEdges += node.oIds.length;
        activeEdges += Bitwise.popcount32(node.topKMask || 0);
        nodeCount++;
      }
    }
    const ratio = totalEdges > 0 ? activeEdges / totalEdges : 0.20;
    return {
      nodeCount,
      totalEdges,
      activeEdges,
      activeRatio: ratio,
      sparsityPercent: (1.0 - ratio) * 100,
      activePercent: ratio * 100
    };
  }

  getEdge(uId, vId) {
    const uNode = this.nodes.get(uId);
    if (!uNode || !uNode.oIds) return null;
    const idx = uNode.oIds.indexOf(vId);
    if (idx === -1) return null;
    return {
      type: uNode.oRels ? uNode.oRels[idx] : "assoc",
      confidence: uNode.ft || 128,
    };
  }

  removeEdge(uId, vId) {
    const uNode = this.nodes.get(uId);
    if (uNode) return this.removeNeighbor(uNode, vId);
    return false;
  }

  get adjMatrix() {
    return this.bitIntel ? this.bitIntel.adjMatrix : null;
  }

  deleteNode(id, suppressCacheClear = false) {
    return this.removeNode(id, suppressCacheClear);
  }

  removeNode(id, suppressCacheClear = false) {
    if (!this.nodes.has(id)) return false;
    this.version++;
    const nodeToRemove = this.nodes.get(id);
    if (nodeToRemove) {
      if (nodeToRemove.flags & 32) bus.emit("SYS_AXIOM_DIRTY");
      const sharedLsh = this.bitIntel && this.bitIntel.lsh ? this.bitIntel.lsh : null;
      if (sharedLsh) sharedLsh.remove(id, nodeToRemove.sdr);
      if (this.lshBuckets && this.lshBuckets !== sharedLsh) {
        this.lshBuckets.remove(id, nodeToRemove.sdr);
      }
      if (nodeToRemove.sdr) {
        SDR.release(nodeToRemove.sdr);
        nodeToRemove.sdr = null;
      }
    }

    if (this.bitIntel && this.bitIntel.adjMatrix && this.bitIntel.adjMatrix.idMap.has(id)) {
      const vIdx = this.bitIntel.adjMatrix.idMap.get(id);
      const revRow = this.bitIntel.adjMatrix.revDirMatrix ? this.bitIntel.adjMatrix.revDirMatrix.rows.get(vIdx) : null;
      if (revRow) {
        const rIdxs = revRow.wordIdxs;
        const rWords = revRow.words;
        for (let k = 0; k < rIdxs.length; k++) {
          const wordIdx = rIdxs[k];
          let w = rWords[k];
          while (w !== 0) {
            let bit = Sys.ctz32(w);
            let uIdx = (wordIdx << 5) + bit;
            let uId = this.bitIntel.adjMatrix.reverseMap[uIdx];
            if (uId) {
              let uNode = this.nodes.get(uId);
              if (uNode && uNode.oIds) {
                const idx = uNode.oIds.indexOf(id);
                if (idx !== -1) {
                  const lastIdx = uNode.oIds.length - 1; if (idx !== lastIdx) { uNode.oIds[idx] = uNode.oIds[lastIdx]; if (uNode.oNames) uNode.oNames[idx] = uNode.oNames[lastIdx]; if (uNode.oRels) uNode.oRels[idx] = uNode.oRels[lastIdx]; } uNode.oIds.pop(); if (uNode.oNames) uNode.oNames.pop(); if (uNode.oRels) uNode.oRels.pop();
                  this.markDirty(uNode.id);
                }
              }
            }
            w = (w & (w - 1)) >>> 0;
          }
        }
      }
      const undirRow = this.bitIntel.adjMatrix.matrix ? this.bitIntel.adjMatrix.matrix.rows.get(vIdx) : null;
      if (undirRow) {
        const rIdxs = undirRow.wordIdxs;
        const rWords = undirRow.words;
        for (let k = 0; k < rIdxs.length; k++) {
          const wordIdx = rIdxs[k];
          let w = rWords[k];
          while (w !== 0) {
            let bit = Sys.ctz32(w);
            let uIdx = (wordIdx << 5) + bit;
            let uId = this.bitIntel.adjMatrix.reverseMap[uIdx];
            if (uId && uId !== id) {
              let uNode = this.nodes.get(uId);
              if (uNode && uNode.oIds) {
                const idx = uNode.oIds.indexOf(id);
                if (idx !== -1) {
                  const lastIdx = uNode.oIds.length - 1; if (idx !== lastIdx) { uNode.oIds[idx] = uNode.oIds[lastIdx]; if (uNode.oNames) uNode.oNames[idx] = uNode.oNames[lastIdx]; if (uNode.oRels) uNode.oRels[idx] = uNode.oRels[lastIdx]; } uNode.oIds.pop(); if (uNode.oNames) uNode.oNames.pop(); if (uNode.oRels) uNode.oRels.pop();
                  this.markDirty(uNode.id);
                  this.markConflictDirty(uNode.id);
                }
              }
            }
            w = (w & (w - 1)) >>> 0;
          }
        }
      }
    } else if (nodeToRemove && nodeToRemove.oIds) {
      for (const nId of nodeToRemove.oIds) {
        const uNode = this.nodes.get(nId);
        if (uNode && uNode.oIds) {
          const idx = uNode.oIds.indexOf(id);
          if (idx !== -1) {
            const lastIdx = uNode.oIds.length - 1;
            if (idx !== lastIdx) {
              uNode.oIds[idx] = uNode.oIds[lastIdx];
              if (uNode.oNames) uNode.oNames[idx] = uNode.oNames[lastIdx];
              if (uNode.oRels) uNode.oRels[idx] = uNode.oRels[lastIdx];
            }
            uNode.oIds.pop();
            if (uNode.oNames) uNode.oNames.pop();
            if (uNode.oRels) uNode.oRels.pop();
            this.markDirty(uNode.id);
            this.markConflictDirty(uNode.id);
          }
        }
      }
    }

    const nd = this.nodes.get(id);
    if (nd && nd.sdr) SDR.release(nd.sdr);
    this.nodes.delete(id);
    this.activeNodeSet.delete(id);
    if (!suppressCacheClear && this.bitIntel && this.bitIntel.clearCache) {
      this.bitIntel.clearCache();
    }
    const idx = this.nodeIdToIndex.get(id);
    if (idx !== undefined) {
      const lastId = this.nodeIds.pop();
      this.nodeIdToIndex.delete(id);
      if (idx < this.nodeIds.length) {
        this.nodeIds[idx] = lastId;
        this.nodeIdToIndex.set(lastId, idx);
      }
    }
    this.dirtySet.delete(id);
    this.persistenceDirtySet.delete(id);
    this.persistenceDeleteSet.add(id);
    this.markConflictDirty(id);
    if (this.chunkManager) {
      this.chunkManager.removeNode(id);
    }
    if (this.bitIntel && this.bitIntel.adjMatrix && this.bitIntel.adjMatrix.removeNode) {
      this.bitIntel.adjMatrix.removeNode(id);
    }
    return true;
  }

  updateMicroFeatures(n, skipGNN = false) {
    if (!n || !n.sdr) return;
    n.sdr.setMicroFeature(0, n.blf > 0.8);
    n.sdr.setMicroFeature(1, n.act > 0.8);
    if (n.cmsH1 === undefined) {
      n.cmsH1 = Sys.murmur32(n.lbl, 0x1337);
      n.cmsH2 = Sys.murmur32(n.lbl, 0xbabe);
    }
    n.sdr.setMicroFeature(
      2,
      (this.bitIntel && this.bitIntel.cms ? this.bitIntel.cms.queryHashes(n.cmsH1, n.cmsH2) : 0) > 5
    );
    n.sdr.setMicroFeature(3, (this.bitIntel && this.bitIntel.isNovel ? this.bitIntel.isNovel(n.lbl) : false));
    n.sdr.setMicroFeature(4, (n.flags & 7) === 7);
    n.sdr.setMicroFeature(5, n.lbl.startsWith("hive_syn_"));

    if (!n._microKwDone) {
      n._microKwDone = true;
      n._microKwMasks = [];
      const lbl = n.lbl ? n.lbl.toLowerCase() : "";
      for (const dim of GraphManager.MICRO_DIMENSIONS) {
        let matches = 0;
        for (const kw of dim.keywords) {
          if (lbl.includes(kw)) {
            matches++;
          }
        }
        if (matches > 0) {
          const bitsToSet = Math.min(24, 8 + matches * 4);
          let mask = 0;
          for (let i = 0; i < bitsToSet; i++) {
            mask |= 1 << i;
          }
          n._microKwMasks.push({ idx: dim.idx, mask: mask >>> 0 });
        }
      }
    }
    if (n._microKwMasks) {
      for (let i = 0; i < n._microKwMasks.length; i++) {
        const m = n._microKwMasks[i];
        n.sdr.b[m.idx] = (n.sdr.b[m.idx] | m.mask) >>> 0;
      }
    }
    if (!skipGNN && this.bitIntel && this.bitIntel.gnn) {
      this.bitIntel.gnn.applyMessagePassing(this, n.id);
    }
  }

  cleanupPollution(maxNodesToScan = 256) {
    let removedCount = 0;
    const candidates = [];

    // Prioritize candidate nodes from the oldest / least active chunk
    if (this.chunkManager && this.chunkManager.chunks.size > 0) {
      let targetChunk = null;
      let oldestTime = Infinity;
      for (const chunk of this.chunkManager.chunks.values()) {
        if (chunk.nodeIds.size > 0 && chunk.lastUpdated < oldestTime) {
          oldestTime = chunk.lastUpdated;
          targetChunk = chunk;
        }
      }
      if (targetChunk) {
        for (const id of targetChunk.nodeIds) {
          const node = this.nodes.get(id);
          if (node) candidates.push([id, node]);
          if (candidates.length >= maxNodesToScan) break;
        }
      }
    }

    if (candidates.length === 0) {
      const nodeIds = this.nodeIds || [];
      const startIdx = Math.max(0, nodeIds.length - maxNodesToScan);
      for (let i = startIdx; i < nodeIds.length; i++) {
        const id = nodeIds[i];
        const node = this.nodes.get(id);
        if (node) candidates.push([id, node]);
      }
    }

    for (const [id, node] of candidates) {
      if (
        node.act < 0.01 &&
        !node.isCore &&
        node.lbl.length > 30 &&
        node.lbl.includes(" ")
      ) {
        this.removeNode(id);
        removedCount++;
      }
    }
    return removedCount;
  }

  async healTopology() {
    if (!this.bitIntel || this.nodes.size < 10) return 0;
    let healedCount = 0;
    
    // Find topological hubs within the active cognitive chunk or active section
    const candidateNodes = this.chunkManager?.getActiveChunk() 
      ? this.chunkManager.getChunkNodes(this.chunkManager.getActiveChunk().id)
      : this.getActiveSection(64);

    const hubs = Sys.findTopK(
      candidateNodes.length > 0 ? candidateNodes : Array.from(this.nodes.values()).slice(0, 64),
      8,
      n => (n && n.sdr && n.oIds && n.oIds.length > 0) ? ((n.oIds.length * 2) + (n.act || 0) + (n.blf || 0)) : -Infinity
    );

    let hubIdx = 0;
    for (const n1 of hubs) {
      hubIdx++;
      if (hubIdx > 1 && hubIdx % 3 === 0) {
        await Sys.yield();
      }

      let neighbors = [];
      if (this.lshBuckets) {
        const cands = this.lshBuckets.query(n1.sdr, 4);
        neighbors = cands.map(id => this.nodes.get(id)).filter(Boolean);
      }
      if (neighbors.length === 0 && this.bitIntel.findNeighbors) {
        neighbors = this.bitIntel.findNeighbors(n1.sdr, this.nodes, 3);
      }

      for (const n2 of neighbors) {
        if (n1.id !== n2.id && !this.hasNeighbor(n1, n2.id)) {
          this.addNeighbor(n1, n2.id, n2.lbl, "assoc");
          healedCount++;
        }
      }
    }
    return healedCount;
  }

  getSupportArray() {
    if (!this.bitIntel || !this.bitIntel.adjMatrix) return new Float32Array(0);
    const size = this.bitIntel.adjMatrix.nextId;
    const support = new Float32Array(size);
    const idMap = this.bitIntel.adjMatrix.idMap;
    for (const [id, idx] of idMap.entries()) {
      const node = this.nodes.get(id);
      if (node) {
        support[idx] = node.act * (node.ft / 255) * ((node.fp / 255) || 1);
      }
    }
    return support;
  }

  addNode(lbl, sdr) {
    let targetSDR = sdr;
    if (typeof lbl === "object" && lbl !== null) {
      if (lbl.sdr && !targetSDR) targetSDR = lbl.sdr;
    }
    const node = this.add(lbl);
    if (targetSDR && node) {
      if (node.sdr && node.sdr !== targetSDR) {
        SDR.release(node.sdr);
      }
      node.sdr = targetSDR;
      this.lshBuckets.insert(node.id, targetSDR);
      this.markDirty(node.id);
    }
    return node ? node.id : null;
  }

  add(lbl, blf = 0.5, isCore = false, modality = 0) {
    if (typeof lbl === "object" && lbl !== null) {
      if (lbl.blf !== undefined) blf = lbl.blf;
      if (lbl.isCore !== undefined) isCore = lbl.isCore;
      if (lbl.modality !== undefined) modality = lbl.modality;
      lbl = lbl.lbl || (lbl.name ? String(lbl.name) : "concept");
    }
    if (typeof lbl !== "string") {
      lbl = String(lbl || "concept");
    }
    lbl = lbl.toLowerCase().trim();
    const isConcatenatedSentence =
      !isCore &&
      !lbl.startsWith("macro_") &&
      !lbl.startsWith("syn_") &&
      !lbl.startsWith("bit_") &&
      !lbl.startsWith("oct_") &&
      !lbl.startsWith("swarm_") &&
      !lbl.startsWith("hive_") &&
      !lbl.startsWith("rel_") &&
      !lbl.startsWith("prop_") &&
      !lbl.startsWith("fact_") &&
      !lbl.startsWith("test_") &&
      !lbl.startsWith("file:") &&
      !lbl.startsWith("[abstract") &&
      !lbl.startsWith("[axiom") &&
      (lbl.split("_").length > 3 || (lbl.length > 50 && lbl.includes(" ")));
    if (isConcatenatedSentence) {
      const id = Sys.hash(lbl);
      if (this.nodes.has(id)) {
        const n = this.nodes.get(id);
        n.blf = Math.min(1, n.blf + 0.05);
        n.act = 1;
        this.activeNodeSet.add(id);
        n.lastAct = Date.now();
        return n;
      }
      const sdr = semanticSpace.getContextVector(lbl);
      sdr.modality = modality;
      const ft = Math.round(blf * 255);
      const n = {
        id,
        lbl,
        sdr,
        blf,
        act: 1,
        lastAct: Date.now(),
        ft,
        fp: 255,
        oIds: [],
        oNames: [],
        oRels: [],
        structuredVerbs: [],
        flags: 64,
        born: Date.now(),
        isCore: false,
        modality,
        mergeMetadataComplete: true,
      };
      this.activeNodeSet.add(id);
      this.updateMicroFeatures(n);
      this.setNode(id, n);
      return n;
    }

    const id = Sys.hash(lbl);
    if (this.nodes.has(id)) {
      const n = this.nodes.get(id);
      n.blf = Math.min(1, n.blf + 0.08);
      n.ft = Math.round(n.blf * 255);
      n.act = 1;
      this.activeNodeSet.add(id);
      n.lastAct = Date.now();
      n.modality = modality;
      if (n.sdr) n.sdr.modality = modality;
      this.updateMicroFeatures(n);
      this.markDirty(id);
      return n;
    }

    const sdr = semanticSpace.getContextVector(lbl);
    sdr.modality = modality;
    const ft = Math.round(blf * 255);
    const isPlaceholder = semanticSpace.isPlaceholderHash(lbl);
    const isNatural = Sys.isNaturalLanguageToken(lbl);
    let initialFlags = 0;
    if (isPlaceholder) initialFlags |= 64;
    else if (!isNatural) initialFlags |= 128;

    const resolvedWord = isPlaceholder ? semanticSpace.resolvePlaceholder(lbl) : null;
    if (isPlaceholder) {
      semanticSpace.registerPlaceholder(id, sdr, { label: lbl });
    }

    const n = {
      id,
      lbl,
      wordEquivalent: resolvedWord,
      sdr,
      blf,
      act: 1,
      lastAct: Date.now(),
      ft,
      fp: 255,
      rep: 0.5,
      utility: 0.5,
      oIds: [],
      oNames: [],
      oRels: [],
      structuredVerbs: [],
      flags: initialFlags,
      born: Date.now(),
      isCore,
      cmsH1: Sys.murmur32(lbl, 0x1337),
      cmsH2: Sys.murmur32(lbl, 0xbabe),
      modality,
      mergeMetadataComplete: true,
    };

    this.activeNodeSet.add(id);
    this.updateMicroFeatures(n);
    this.setNode(id, n);
    return n;
  }

  /**
   * Correlates placeholder and transitory nodes with the true natural language vocabulary.
   * Periodically translates hypothetical concept hashes into their natural language word equivalents.
   * @param {SemanticSpace} [semSpace] Optional semanticSpace reference
   * @returns {number} Number of resolved placeholders
   */
  correlatePlaceholdersWithVocabulary(semSpace = null) {
    if (typeof vocabularyManager !== "undefined" && vocabularyManager.reconcileGraphPlaceholders) {
      const summary = vocabularyManager.reconcileGraphPlaceholders(this);
      return summary.resolved;
    }
    const ss = semSpace || semanticSpace;
    if (!ss) return 0;
    let correlatedCount = 0;

    for (const [id, node] of this.nodes.entries()) {
      const isPlaceholder = (node.flags & 64) !== 0 || ss.isPlaceholderHash(node.lbl);
      if (!isPlaceholder) continue;

      const neighborWords = [];
      if (Array.isArray(node.oIds)) {
        for (const targetId of node.oIds) {
          const targetNode = this.nodes.get(targetId);
          if (targetNode && targetNode.lbl && Sys.isNaturalLanguageToken(targetNode.lbl)) {
            neighborWords.push(targetNode.lbl);
          }
        }
      }

      const res = ss.correlatePlaceholder(id, node.sdr, neighborWords);
      if (res && res.resolvedWord) {
        node.wordEquivalent = res.resolvedWord;
        correlatedCount++;
        if (res.confidence >= 0.7 && (!node.lbl || ss.isPlaceholderHash(node.lbl))) {
          node.lbl = res.resolvedWord;
          node.flags = (node.flags & ~64) >>> 0;
        }
      }
    }
    return correlatedCount;
  }

  prune() {
    const now = Date.now();
    const idsToRemove = [];
    const ids = [...this.nodes.keys()];
    for (let i = 0; i < ids.length; i += 4) {
      const limit = Math.min(ids.length, i + 4);
      const count = limit - i;
      if (count === 4) {
        const n0 = this.nodes.get(ids[i]);
        const n1 = this.nodes.get(ids[i + 1]);
        const n2 = this.nodes.get(ids[i + 2]);
        const n3 = this.nodes.get(ids[i + 3]);
        if (n0 && n1 && n2 && n3) {
          let reg = (Math.round(n3.act * 255) << 24) |
                    (Math.round(n2.act * 255) << 16) |
                    (Math.round(n1.act * 255) << 8) |
                    Math.round(n0.act * 255);
          const odd = ((reg >>> 8) & 0x00FF00FF) * 230;
          const even = (reg & 0x00FF00FF) * 230;
          reg = ((odd & 0xFF00FF00) | ((even >>> 8) & 0x00FF00FF)) >>> 0;
          n0.act = (reg & 0xFF) / 255;
          n1.act = ((reg >>> 8) & 0xFF) / 255;
          n2.act = ((reg >>> 16) & 0xFF) / 255;
          n3.act = ((reg >>> 24) & 0xFF) / 255;
          if (n0.act <= 0.5) this.activeNodeSet.delete(n0.id);
          if (n1.act <= 0.5) this.activeNodeSet.delete(n1.id);
          if (n2.act <= 0.5) this.activeNodeSet.delete(n2.id);
          if (n3.act <= 0.5) this.activeNodeSet.delete(n3.id);
        }
      } else {
        for (let j = 0; j < count; j++) {
          const node = this.nodes.get(ids[i + j]);
          if (node) {
            node.act *= 0.9;
            if (node.act <= 0.5) this.activeNodeSet.delete(node.id);
          }
        }
      }
    }

    for (const [id, node] of this.nodes.entries()) {
      if (node.isCore) continue;
      const age = now - (node.lastAct || node.born);
      const days = age / (1000 * 60 * 60 * 24);
      const decayFactor = node.flags & 128 ? 2.0 : 1.0;
      if (days > 1) {
        const retention = Math.exp(
          -days / ((node.blf * 10) / decayFactor || 1)
        );
        node.blf *= retention;
      }
      const isStructurallyImportant = node.pageRank && node.pageRank > (1.0 / this.nodeIds.length) * 2;
      if (!isStructurallyImportant && node.blf < 0.1 && node.act < 0.1 && (node.oIds?.length || 0) < 2) {
        // Sampled weak node update: Queue convergence towards nearby active concepts in batcher
        if (RNG.next() < 0.05) {
          this._batchPush(() => {
            if (this.bitIntel && this.bitIntel.findNeighbors) {
              const neighbors = this.bitIntel.findNeighbors(node, this.nodes, 3);
              if (neighbors.length > 0) {
                const targetNode = this.nodes.get(neighbors[0].id);
                if (targetNode && targetNode.sdr && node.sdr) {
                  node.sdr.moveTowards(targetNode.sdr, 0.1);
                  node.act = Math.min(1.0, node.act + 0.1);
                  node.blf = Math.max(0.1, node.blf * 1.05);
                }
              }
            }
          });
        }
      } else if (
        !isStructurallyImportant &&
        node.act < 0.01 &&
        node.lbl.length > 30 &&
        node.lbl.includes(" ")
      ) {
        idsToRemove.push(id);
      }
    }

    for (const id of idsToRemove) {
      this.removeNode(id);
    }

    const maxNodes = Math.min(45000, UI.memoryLimit || 25000);
    let overflowRemoved = 0;
    if (this.nodes.size > maxNodes) {
      let removeCount = this.nodes.size - maxNodes;
      const candidates = [];
      let checked = 0;
      for (const node of this.nodes.values()) {
        if (!node.isCore && !(node.flags & 32)) {
          candidates.push(node);
        }
        if (++checked >= removeCount * 3) break;
      }
      candidates.sort((a, b) => (a.blf || 0.5) - (b.blf || 0.5));
      for (let i = 0; i < removeCount && i < candidates.length; i++) {
        this.removeNode(candidates[i].id, true);
        overflowRemoved++;
      }
    }

    this.correlatePlaceholdersWithVocabulary(semanticSpace);
    const pollutedRemoved = this.cleanupPollution();
    this.clampActiveWorkingSet();
    return idsToRemove.length + pollutedRemoved + overflowRemoved;
  }

  /**
   * Bounded Working Memory Gating:
   * Dynamically clamps activeNodeSet to K ∈ [16, 32] based on activation entropy
   * using Thompson Sampling over node belief priors.
   */
  clampActiveWorkingSet() {
    if (!this.activeNodeSet || this.activeNodeSet.size <= 32) return;

    const candidates = [];
    for (const id of this.activeNodeSet) {
      const n = this.nodes.get(id);
      if (n) {
        candidates.push({ id, act: n.act || 0.5, blf: n.blf || 0.5 });
      }
    }

    if (candidates.length <= 32) return;

    let totalAct = 0;
    for (let i = 0; i < candidates.length; i++) totalAct += candidates[i].act;

    let entropy = 0;
    if (totalAct > 1e-9) {
      for (let i = 0; i < candidates.length; i++) {
        const p = candidates[i].act / totalAct;
        if (p > 1e-9) entropy -= p * Math.log2(p);
      }
    }

    const maxH = Math.log2(candidates.length);
    const normH = maxH > 0 ? Math.min(1.0, Math.max(0.0, entropy / maxH)) : 0.5;
    const dynamicK = Math.max(16, Math.min(32, Math.round(16 + 16 * normH)));

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const a = Math.max(0.5, c.blf * 5);
      const b = Math.max(0.5, (1.0 - c.blf) * 5);
      const u = Math.random();
      const sample = Math.pow(1.0 - Math.pow(1.0 - Math.min(0.999, Math.max(0.001, u)), 1.0 / b), 1.0 / a);
      c.score = c.act * 0.6 + sample * 0.4;
    }

    candidates.sort((a, b) => b.score - a.score);
    const topKIds = new Set(candidates.slice(0, dynamicK).map(c => c.id));

    for (const id of this.activeNodeSet) {
      if (!topKIds.has(id)) {
        this.activeNodeSet.delete(id);
      }
    }
  }

  _enforceSafetyCap() {
    const hardCap = Math.min(45000, UI.memoryLimit || 25000);
    if (this.nodes.size > hardCap) {
      const targetSize = Math.floor(hardCap * 0.8);
      const removeCount = this.nodes.size - targetSize;

      // 1. Modular Chunk Pruning (prunes from least active / oldest chunks first)
      if (this.chunkManager && this.chunkManager.chunks.size > 0) {
        const sortedChunks = Array.from(this.chunkManager.chunks.values())
          .filter(c => c.nodeIds.size > 8)
          .sort((a, b) => a.lastUpdated - b.lastUpdated);

        let chunkRemoved = 0;
        for (const chunk of sortedChunks) {
          chunkRemoved += this.chunkManager.pruneChunk(chunk.id, 16);
          if (this.nodes.size <= targetSize || chunkRemoved >= removeCount) break;
        }
      }

      // 2. If still over safety cap, do bounded candidate removal
      if (this.nodes.size > targetSize) {
        const needed = this.nodes.size - targetSize;
        const candidates = [];
        let checked = 0;
        for (const [id, node] of this.nodes.entries()) {
          if (!node.isCore && !(node.flags & 32)) {
            const score = (node.blf || 0.5) * 0.5 + (node.act || 0) * 0.3 + (node.oIds ? node.oIds.length : 0) * 0.2;
            candidates.push({ id, score });
          }
          if (++checked >= needed * 3) break; // Bounded search instead of full map iteration
        }
        candidates.sort((a, b) => a.score - b.score);
        const toRemove = candidates.slice(0, needed);
        for (const item of toRemove) {
          this.removeNode(item.id, true);
        }
      }

      if (this.bitIntel && typeof this.bitIntel.clearCache === "function") {
        this.bitIntel.clearCache();
      }
    }
  }

  async asyncPrune() {
    const now = Date.now();
    let totalRemoved = 0;
    const idsToRemove = [];
    let processed = 0;

    for (const [id, node] of this.nodes.entries()) {
      if (node) {
        node.act *= 0.9;
        if (node.act <= 0.5) this.activeNodeSet.delete(node.id);
      }

      if (!node.isCore && typeof node.lbl === "string") {
        const lbl = node.lbl.toLowerCase();
        const isNestedAbstract =
          (lbl.split("[abstract:").length - 1) > 1 ||
          (lbl.split("[axiom:").length - 1) > 1 ||
          lbl.includes("abstract_abstract") ||
          lbl.includes("axiom_axiom");
        const isMultiConcat =
          lbl.includes("_") &&
          lbl.split("_").length >= 3 &&
          !lbl.startsWith("macro_") &&
          !lbl.startsWith("syn_") &&
          !lbl.startsWith("bit_") &&
          !lbl.startsWith("oct_") &&
          !lbl.startsWith("swarm_") &&
          !lbl.startsWith("hive_");

        if (isNestedAbstract || isMultiConcat) {
          idsToRemove.push(id);
        } else {
          const age = now - (node.lastAct || node.born);
          const days = age / (1000 * 60 * 60 * 24);
          const decayFactor = node.flags & 128 ? 2.0 : 1.0;
          if (days > 1) {
            const retention = Math.exp(-days / ((node.blf * 10) / decayFactor || 1));
            node.blf *= retention;
          }
          
          const oCount = node.oIds ? node.oIds.length : 0;
          let isStructurallyImportant = false;
          
          if (this.bitIntel && this.bitIntel.adjMatrix) {
            const u = this.bitIntel.adjMatrix.idMap.get(id);
            if (u !== undefined) {
              const pr = this.bitIntel.adjMatrix.prScores[u];
              if (pr > 500) isStructurallyImportant = true;
            }
          } else {
            isStructurallyImportant = (node.pageRank || 0) > (1.0 / this.nodeIds.length) * 2;
          }

          if (!isStructurallyImportant && node.blf < 0.1 && node.act < 0.1 && oCount < 2) {
            idsToRemove.push(id);
          } else if (
            !isStructurallyImportant &&
            node.act < 0.01 &&
            node.lbl.length > 30 &&
            node.lbl.includes(" ")
          ) {
            idsToRemove.push(id);
          }
        }
      }

      processed++;
      if (processed % 256 === 0) {
        await Sys.yield();
      }
    }

    for (let i = 0; i < idsToRemove.length; i++) {
      this.removeNode(idsToRemove[i], true);
      if (i % 64 === 0) await Sys.yield();
    }
    totalRemoved += idsToRemove.length;

    if (totalRemoved > 0 && this.bitIntel && typeof this.bitIntel.clearCache === "function") {
      this.bitIntel.clearCache();
    }
  }

  async incrementalUpdate() {
    if (this._isStateImporting) return;
    const hasDirtyChunks = this.chunkManager ? this.chunkManager.hasDirtyChunks() : false;
    if (this.dirtySet.size === 0 && !this.dirtyLSH && !hasDirtyChunks) return;
    if (this._isUpdatingIncremental) return;
    this._isUpdatingIncremental = true;

    try {
      // Sub-millisecond localized chunk update (centroid & micro-features)
      if (this.chunkManager && hasDirtyChunks) {
        this.chunkManager.updateDirtyChunks(4);
      }

      let batchesProcessed = 0;
      const MAX_BATCHES = 2; // Process at most 128 nodes per incrementalUpdate cycle to guarantee responsiveness
      while (this.dirtySet.size > 0 && batchesProcessed < MAX_BATCHES && !this._isStateImporting) {
        batchesProcessed++;
        // Collect up to a reasonably large chunk
        const MAX_PER_BATCH = 64;
        const ids = [];
        let count = 0;
        for (const id of this.dirtySet) {
          ids.push(id);
          count++;
          if (count >= MAX_PER_BATCH) break;
        }
        for (const id of ids) {
          this.dirtySet.delete(id);
        }

        let index = 0;
        while (index < ids.length) {
          const chunkStart = performance.now();
          Profiler.start("GraphManager.incrementalUpdate");

          try {
            let processed = 0;
            const maxChunkNodes = VM && VM.stress > 0.6 ? 5 : 15;
            while (index < ids.length && processed < maxChunkNodes && !this._isStateImporting) {
              // Allocate max 3.0ms per chunk to preserve 60fps frame budget, but always process at least 1 node
              if (processed > 0 && performance.now() - chunkStart >= 3.0) break;

              const id = ids[index++];
              processed++;
              const node = this.nodes.get(id);

              if (!node) continue;

              try {
                this.updateMicroFeatures(node);

                // Only update individual LSH if a full rebuild is not already pending
                if (!this.dirtyLSH && this.bitIntel && this.bitIntel.lsh && node.sdr) {
                  this.bitIntel.lsh.remove(id, node.sdr);
                  this.bitIntel.lsh.insert(id, node.sdr);
                }

                // Localized modular neighbor discovery: search within local chunk candidates
                if ((!node.oIds || node.oIds.length === 0) && !node._neighborsSearched) {
                  node._neighborsSearched = true;
                  const candidates = this.chunkManager && node.sdr
                    ? this.chunkManager.getLocalizedCandidates(node.sdr, 12)
                    : [];
                  const localNeighbors = [];
                  for (let i = 0; i < candidates.length; i++) {
                    const c = candidates[i];
                    if (c.id !== id && c.sdr && node.sdr) {
                      const sim = node.sdr.hybridSimilarity(c.sdr);
                      if (sim > 0.35) {
                        localNeighbors.push({ id: c.id, lbl: c.lbl, sim });
                      }
                    }
                  }

                  if (localNeighbors.length > 0) {
                    localNeighbors.sort((a, b) => b.sim - a.sim);
                    const topN = localNeighbors.slice(0, 4);
                    node.oIds = topN.map((x) => x.id);
                    node.oNames = topN.map((x) => x.lbl);
                    node.oRels = topN.map(() => "assoc");
                    if (this.bitIntel && this.bitIntel.adjMatrix) {
                      for (let nId of node.oIds) {
                        this.bitIntel.adjMatrix.addEdge(id, nId);
                        this._bloomSet(id, nId);
                      }
                    }
                  } else {
                    node.oIds = [];
                    node.oNames = [];
                    node.oRels = [];
                  }
                }
              } catch (innerErr) {
                console.error(`Error processing node ${id} in incrementalUpdate:`, innerErr);
              }
            }
          } finally {
            Profiler.end("GraphManager.incrementalUpdate");
          }

          // Yield execution cleanly to prevent freezing
          if (typeof Sys !== "undefined" && typeof Sys.yield === "function") {
            await Sys.yield();
          } else {
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        }
      }

      if (this.dirtyLSH) {
        this.rebuildLSH().catch((err) => {
          console.error("Error rebuilding LSH in incrementalUpdate:", err);
        });
      }
    } finally {
      this._isUpdatingIncremental = false;
    }
  }

  rebuildLSH() {
    if (this._isStateImporting) return Promise.resolve();
    if (!this.dirtyLSH) return Promise.resolve();
    if (this._isRebuildingLSH) return this._currentRebuildPromise || Promise.resolve();
    if (VM.stress > 0.8 && this.bitIntel && this.bitIntel.lsh && this.bitIntel.lsh.totalBuckets > 0) return Promise.resolve();
    this._isRebuildingLSH = true;
    this.dirtyLSH = false;
    const totalNodes = this.nodes.size;
    if (totalNodes < 3) {
      this._isRebuildingLSH = false;
      return Promise.resolve();
    }

    const nodeIds = [...this.nodes.keys()];

    const runRebuildPipeline = async () => {
      try {
        // Step 1: Update micro features in time-budgeted slices for nodes lacking them
        Profiler.start("GraphManager.rebuildLSH_MicroFeatures", "Async Micro-Features Update", true);
        try {
          let stepIndex = 0;
          while (stepIndex < nodeIds.length) {
            const chunkStart = performance.now();
            while (stepIndex < nodeIds.length && (performance.now() - chunkStart < 3.0)) {
              const n = this.nodes.get(nodeIds[stepIndex++]);
              if (n && (!n.microVec || !n.sdr)) {
                this.updateMicroFeatures(n, true);
              }
            }
            if (stepIndex < nodeIds.length) {
              await Sys.yield();
            }
          }
        } finally {
          Profiler.end("GraphManager.rebuildLSH_MicroFeatures");
        }

        // Step 2: Trigger bitIntel LSH rebuild and await it
        if (this.bitIntel && typeof this.bitIntel.rebuildLSH === "function") {
          await this.bitIntel.rebuildLSH(this.nodes);
          if (this.bitIntel.lsh) {
            this.lshBuckets = this.bitIntel.lsh;
          }
        } else if (this.lshBuckets) {
          // Fallback Step 3: Insert into local LSH buckets ONLY if BitIntel was not available
          Profiler.start("GraphManager.rebuildLSH_Insert", "Async LSH Buckets Insertion", true);
          try {
            this.lshBuckets.prepareRebuild();
            let stepIndex = 0;
            while (stepIndex < nodeIds.length) {
              const chunkStart = performance.now();
              while (stepIndex < nodeIds.length && (performance.now() - chunkStart < 3.0)) {
                const n = this.nodes.get(nodeIds[stepIndex++]);
                if (n && n.sdr) this.lshBuckets.insertShadow(n.id, n.sdr);
              }
              if (stepIndex < nodeIds.length) {
                await Sys.yield();
              }
            }
            this.lshBuckets.commitRebuild();
          } finally {
            Profiler.end("GraphManager.rebuildLSH_Insert");
          }
        }
      } catch (err) {
        console.error("Error in GraphManager.rebuildLSH:", err);
      } finally {
        this._isRebuildingLSH = false;
        this._currentRebuildPromise = null;
        if (this.dirtyLSH) {
          // Debounce re-trigger to at least 250ms to allow bulk operations to settle
          if (this._rebuildTimeout) clearTimeout(this._rebuildTimeout);
          this._rebuildTimeout = setTimeout(() => {
            this._rebuildTimeout = null;
            this.rebuildLSH();
          }, 250);
        }
      }
    };

    this._currentRebuildPromise = runRebuildPipeline();
    return this._currentRebuildPromise;
  }

  suggestLatentLinks(maxSuggestions = 5) {
    if (this.nodes.size < 2) return [];
    const suggestions = [];
    const seenPairs = new Set();

    // Prioritize active nodes followed by general node pool
    const targetUIds = [];
    if (this.activeNodeSet && this.activeNodeSet.size > 0) {
      for (const actId of this.activeNodeSet) {
        targetUIds.push(actId);
        if (targetUIds.length >= 20) break;
      }
    }
    if (targetUIds.length < 20 && this.nodeIds) {
      for (let i = 0; i < Math.min(40, this.nodeIds.length); i++) {
        const id = this.nodeIds[i];
        if (!targetUIds.includes(id)) targetUIds.push(id);
        if (targetUIds.length >= 30) break;
      }
    }

    for (const uId of targetUIds) {
      const nodeU = this.nodes.get(uId);
      if (!nodeU || !nodeU.sdr) continue;

      const candidates = this.lshBuckets.query(nodeU.sdr, 6);
      for (const vId of candidates) {
        if (uId === vId) continue;
        const pairKey = uId < vId ? `${uId}:${vId}` : `${vId}:${uId}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        const nodeV = this.nodes.get(vId);
        if (!nodeV || !nodeV.sdr) continue;
        if (this.hasNeighbor(nodeU, vId)) continue;
        if (this.hasNeighbor(nodeV, uId)) continue;

        const structSim = (this.bitIntel && this.bitIntel.adjMatrix)
          ? this.bitIntel.adjMatrix.getStructuralSimilarity(uId, vId)
          : 0;
        const hybridSim = nodeU.sdr.hybridSimilarity(nodeV.sdr);
        const combinedScore = 0.5 * structSim + 0.5 * hybridSim;

        if (combinedScore > 0.45) {
          suggestions.push({
            u: uId,
            v: vId,
            uName: nodeU.lbl,
            vName: nodeV.lbl,
            score: combinedScore,
            type: structSim > hybridSim ? "structural" : "semantic_resonance",
          });
        }
      }
    }

    return Sys.findTopK(suggestions, maxSuggestions, s => s.score);
  }

  verifyAndRepairECC() {
    let repairCount = 0;
    let generateCount = 0;
    for (const [id, node] of this.nodes.entries()) {
      if (!node.sdr) continue;
      if (!node.ecc) {
        node.ecc = node.sdr.getECCParity();
        generateCount++;
      } else {
        const beforeHash = node.sdr.hash();
        node.sdr.repairWithParity(node.ecc);
        const afterHash = node.sdr.hash();
        if (beforeHash !== afterHash) {
          repairCount++;
        }
      }
    }
    return { generateCount, repairCount };
  }

  computePageRank(iterations = 10, damping = 0.85) {
    const N = this.nodeIds.length;
    if (N === 0) return;
    const initialPR = 1.0 / N;
    for (let i = 0; i < N; i++) {
      const node = this.nodes.get(this.nodeIds[i]);
      if (node) {
        node.pageRank = initialPR;
        node._prNext = 0;
      }
    }
    for (let iter = 0; iter < iterations; iter++) {
      for (let i = 0; i < N; i++) {
        const u = this.nodes.get(this.nodeIds[i]);
        if (!u) continue;
        let outDegree = u.oIds ? u.oIds.length : 0;
        if (outDegree > 0) {
          const share = u.pageRank / outDegree;
          for (let j = 0; j < outDegree; j++) {
            const v = this.nodes.get(u.oIds[j]);
            if (v) {
              v._prNext += share;
            }
          }
        }
      }
      const basePR = (1.0 - damping) / N;
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const u = this.nodes.get(this.nodeIds[i]);
        if (u) {
          u.pageRank = basePR + (damping * u._prNext);
          u._prNext = 0;
          sum += u.pageRank;
        }
      }
      if (sum > 0) {
        const invSum = 1.0 / sum;
        for (let i = 0; i < N; i++) {
          const u = this.nodes.get(this.nodeIds[i]);
          if (u) u.pageRank *= invSum;
        }
      }
    }
  }

  cloneSubNetwork(rootId, maxDepth = 2) {
    const boundaryIds = new Set();
    const queue = [{ id: rootId, depth: 0 }];
    let head = 0;
    let iters = 0;
    boundaryIds.add(rootId);
    while (head < queue.length && iters++ < 5000) {
      const { id, depth } = queue[head++];
      if (depth >= maxDepth) continue;
      const node = this.nodes.get(id);
      if (!node || !node.oIds) continue;
      for (let i = 0; i < node.oIds.length; i++) {
        const neighborId = node.oIds[i];
        if (!boundaryIds.has(neighborId)) {
          boundaryIds.add(neighborId);
          queue.push({ id: neighborId, depth: depth + 1 });
        }
      }
    }
    return new ZeroCopySubNetwork(this.nodes, Array.from(boundaryIds));
  }

  search(query, topK = 5) {
    if (!query) return [];
    let querySDR = null;
    let needRelease = false;
    if (query instanceof SDR || (query && query.b && typeof query.popcount === "function")) {
      querySDR = query;
    } else if (typeof query === "string") {
      querySDR = semanticSpace.getContextVector(query.toLowerCase().trim());
      needRelease = true;
    }
    if (!querySDR) return [];
    let candidateIds = [];
    if (this.lshBuckets && typeof this.lshBuckets.query === "function") {
      candidateIds = this.lshBuckets.query(querySDR, Math.max(30, topK * 10));
    } else if (this.bitIntel && this.bitIntel.lsh && typeof this.bitIntel.lsh.query === "function") {
      candidateIds = this.bitIntel.lsh.query(querySDR, Math.max(30, topK * 10));
    }
    if (!candidateIds || candidateIds.length === 0) {
      candidateIds = [];
      let count = 0;
      for (const id of this.nodes.keys()) {
        candidateIds.push(id);
        count++;
        if (count > 2000) break;
      }
    }
    const scored = [];
    const seen = new Set();
    for (const id of candidateIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const node = this.nodes.get(id);
      if (!node) continue;
      const score = node.sdr ? querySDR.hybridSimilarity(node.sdr) : 0;
      scored.push({ node, score });
    }
    const results = Sys.findTopK(scored, topK, x => x.score).map((x) => x.node);
    if (needRelease) {
      SDR.release(querySDR);
    }
    return results;
  }

  findNearest(sdr, minSim = 0.4) {
    if (!sdr) return null;
    const matches = this.search(sdr, 1);
    if (matches && matches.length > 0) {
      const best = matches[0];
      if (best && best.sdr) {
        const sim = typeof best.sdr.hybridSimilarity === "function" 
          ? best.sdr.hybridSimilarity(sdr) 
          : (sdr.intersectionCount ? sdr.intersectionCount(best.sdr) / 32 : 0);
        if (sim >= minSim) return best.id;
      }
    }
    return null;
  }

  findNearestNode(sdr, minSim = 0.3) {
    if (!sdr) return null;
    const matches = this.search(sdr, 1);
    if (matches && matches.length > 0) {
      const best = matches[0];
      if (best && best.sdr) {
        const sim = typeof best.sdr.hybridSimilarity === "function" 
          ? best.sdr.hybridSimilarity(sdr) 
          : (sdr.intersectionCount ? sdr.intersectionCount(best.sdr) / 32 : 0);
        if (sim >= minSim) return best;
      }
    }
    return null;
  }
}

export class ZeroCopySubNetwork {
  constructor(originalNodes, boundaryIds) {
    this.originalNodes = originalNodes;
    this.boundaryIds = new Set(boundaryIds);
    this.overrides = new Map();
  }

  has(id) {
    return this.boundaryIds.has(id);
  }

  get(id) {
    if (!this.boundaryIds.has(id)) return null;
    if (this.overrides.has(id)) {
      return this.overrides.get(id);
    }
    return this.originalNodes.get(id);
  }

  overrideNode(id, patch) {
    if (!this.boundaryIds.has(id)) return;
    const original = this.originalNodes.get(id);
    if (!original) return;
    if (!this.overrides.has(id)) {
      this.overrides.set(id, {
        ...original,
        sdr: original.sdr ? original.sdr.clone() : null,
      });
    }
    const overridden = this.overrides.get(id);
    Object.assign(overridden, patch);
  }

  release() {
    for (const [id, node] of this.overrides.entries()) {
      if (node.sdr) {
        SDR.release(node.sdr);
      }
    }
    this.overrides.clear();
    this.boundaryIds.clear();
  }
}

GraphManager.MICRO_DIMENSIONS = [
      {
        idx: 0,
        keywords: [
          "explore",
          "discover",
          "learn",
          "investi",
          "analy",
          "science",
          "theory",
          "insight",
          "question",
          "wonder",
          "curios",
          "search",
          "research",
          "cognit",
        ],
      },
      {
        idx: 1,
        keywords: [
          "error",
          "bug",
          "conflict",
          "fail",
          "issue",
          "stress",
          "problem",
          "contradict",
          "hazard",
          "danger",
          "warn",
          "disaster",
          "fix",
          "resolve",
          "critical",
        ],
      },
      {
        idx: 2,
        keywords: [
          "logic",
          "coheren",
          "consistent",
          "reason",
          "prove",
          "truth",
          "proof",
          "rule",
          "axi",
          "deduct",
          "valid",
          "sound",
        ],
      },
      {
        idx: 3,
        keywords: [
          "clean",
          "config",
          "stat",
          "archive",
          "org",
          "compress",
          "struct",
          "system",
          "redund",
          "index",
          "scale",
          "measur",
        ],
      },
      {
        idx: 4,
        keywords: [
          "play",
          "talk",
          "chat",
          "social",
          "dialog",
          "discuss",
          "interact",
          "bored",
          "idle",
          "game",
          "entertain",
          "creative",
        ],
      },
      {
        idx: 5,
        keywords: [
          "cliqu",
          "graph",
          "network",
          "dens",
          "cluster",
          "neighbor",
          "connect",
          "topo",
          "matrix",
          "space",
          "lattice",
        ],
      },
      {
        idx: 6,
        keywords: [
          "novel",
          "new",
          "surprise",
          "unexpect",
          "creative",
          "unique",
          "fresh",
          "pioneer",
        ],
      },
      {
        idx: 7,
        keywords: [
          "surviv",
          "preserv",
          "fit",
          "durab",
          "persist",
          "save",
          "vfs",
          "db",
          "file",
          "backsp",
          "write",
          "stor",
          "read",
          "hardware",
        ],
      },
    ];

    ;
