import { SDR } from "../structs.js";
import { Bitwise, Sys, RNG } from "../utils.js";

/**
 * CognitiveChunkPartition
 * 
 * Partitions the digital mind into localized, modular semantic chunks (64-128 concepts each).
 * Enables divide-and-conquer bitwise access:
 * - Searches evaluate chunk centroid SDRs first (reducing O(N) full-mind scans to O(numChunks + chunkSize)).
 * - Updates and sorts are confined strictly to dirty chunks (<0.2ms execution).
 * - Pruning occurs modularly on idle chunks without freezing the entire graph.
 */
export class CognitiveChunkPartition {
  constructor(graphManager, maxChunkSize = 128) {
    this.graphManager = graphManager;
    this.maxChunkSize = Math.max(32, Math.min(maxChunkSize, 256));
    
    // Map of chunkId -> ChunkData
    this.chunks = new Map();
    
    // Reverse index: nodeId -> chunkId
    this.nodeToChunk = new Map();
    
    // Dirty chunks tracking for localized sub-millisecond updates
    this.dirtyChunks = new Set();
    
    // Active / focal chunk IDs
    this.activeChunkIds = new Set();
    
    this._nextChunkCounter = 0;
    this._centroidScratch = SDR.acquire();
  }

  get totalChunks() {
    return this.chunks.size;
  }

  hasDirtyChunks() {
    return this.dirtyChunks.size > 0;
  }

  /**
   * Registers a node into a localized cognitive chunk.
   * Uses bitwise centroid affinity to locate an existing compatible chunk, or spawns a new chunk.
   */
  assignNode(node) {
    if (!node || !node.id) return null;
    
    const existingChunkId = this.nodeToChunk.get(node.id);
    if (existingChunkId && this.chunks.has(existingChunkId)) {
      return this.chunks.get(existingChunkId);
    }

    let targetChunk = null;

    // 1. Try to place in an active chunk if capacity allows and has affinity
    if (node.sdr) {
      let bestSim = 0.45;
      for (const chunkId of this.activeChunkIds) {
        const chunk = this.chunks.get(chunkId);
        if (chunk && chunk.nodeIds.size < this.maxChunkSize && chunk.centroidSDR) {
          const sim = node.sdr.hybridSimilarity(chunk.centroidSDR);
          if (sim > bestSim) {
            bestSim = sim;
            targetChunk = chunk;
          }
        }
      }

      // 2. If no active chunk has affinity, evaluate bounded sample of all chunks
      if (!targetChunk && this.chunks.size > 0) {
        const sampleLimit = Math.min(24, this.chunks.size);
        const chunkEntries = Array.from(this.chunks.entries());
        const startIdx = Math.floor(RNG.next() * Math.max(1, chunkEntries.length - sampleLimit));
        
        for (let i = 0; i < sampleLimit; i++) {
          const [id, chunk] = chunkEntries[(startIdx + i) % chunkEntries.length];
          if (chunk.nodeIds.size < this.maxChunkSize && chunk.centroidSDR) {
            const sim = node.sdr.hybridSimilarity(chunk.centroidSDR);
            if (sim > bestSim) {
              bestSim = sim;
              targetChunk = chunk;
            }
          }
        }
      }
    }

    // 3. Fall back to any open chunk with capacity
    if (!targetChunk) {
      for (const chunk of this.chunks.values()) {
        if (chunk.nodeIds.size < this.maxChunkSize) {
          targetChunk = chunk;
          break;
        }
      }
    }

    // 4. Create a new modular chunk if all are full
    if (!targetChunk) {
      const newChunkId = `chunk_${this._nextChunkCounter++}`;
      targetChunk = {
        id: newChunkId,
        nodeIds: new Set(),
        centroidSDR: node.sdr ? SDR.from(node.sdr) : SDR.acquire(),
        dirty: true,
        lastUpdated: Date.now(),
        domain: node.lbl ? (node.lbl.split("_")[0] || "general") : "general",
      };
      this.chunks.set(newChunkId, targetChunk);
      this.activeChunkIds.add(newChunkId);
      if (this.activeChunkIds.size > 8) {
        const firstActive = this.activeChunkIds.values().next().value;
        this.activeChunkIds.delete(firstActive);
      }
    }

    targetChunk.nodeIds.add(node.id);
    this.nodeToChunk.set(node.id, targetChunk.id);
    this.dirtyChunks.add(targetChunk.id);
    targetChunk.dirty = true;

    return targetChunk;
  }

  /**
   * Unregisters a node from its cognitive chunk.
   */
  removeNode(nodeId) {
    const chunkId = this.nodeToChunk.get(nodeId);
    if (!chunkId) return;

    this.nodeToChunk.delete(nodeId);
    const chunk = this.chunks.get(chunkId);
    if (chunk) {
      chunk.nodeIds.delete(nodeId);
      this.dirtyChunks.add(chunkId);
      chunk.dirty = true;
      
      // If chunk is empty and not the only one, reclaim it
      if (chunk.nodeIds.size === 0 && this.chunks.size > 1) {
        if (chunk.centroidSDR) SDR.release(chunk.centroidSDR);
        this.chunks.delete(chunkId);
        this.dirtyChunks.delete(chunkId);
        this.activeChunkIds.delete(chunkId);
      }
    }
  }

  /**
   * Retrieves candidate chunks via bitwise centroid similarity (Divide-and-Conquer).
   * Runs in O(numChunks) which is ~50-200 bitwise comparisons vs 25,000 node comparisons.
   */
  findCandidateChunks(querySdr, topK = 2) {
    if (!querySdr || this.chunks.size === 0) return [];
    const scored = [];

    for (const chunk of this.chunks.values()) {
      if (!chunk.centroidSDR || chunk.nodeIds.size === 0) continue;
      const sim = querySdr.hybridSimilarity(chunk.centroidSDR);
      scored.push({ chunk, sim });
    }

    scored.sort((a, b) => b.sim - a.sim);
    return scored.slice(0, topK).map(s => s.chunk);
  }

  /**
   * Retrieves nodes in a localized, bounded candidate set for a query SDR.
   * Avoids scanning the entire graph!
   */
  getLocalizedCandidates(querySdr, limit = 64) {
    if (!querySdr || this.chunks.size === 0) return [];
    
    const candidateChunks = this.findCandidateChunks(querySdr, 2);
    const candidates = [];
    const seen = new Set();

    for (const chunk of candidateChunks) {
      for (const id of chunk.nodeIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        const node = this.graphManager.nodes.get(id);
        if (node && node.sdr) {
          candidates.push(node);
          if (candidates.length >= limit) return candidates;
        }
      }
    }

    // Include active context nodes
    if (this.graphManager.activeNodeSet) {
      for (const id of this.graphManager.activeNodeSet) {
        if (seen.has(id)) continue;
        seen.add(id);
        const node = this.graphManager.nodes.get(id);
        if (node && node.sdr) {
          candidates.push(node);
          if (candidates.length >= limit) break;
        }
      }
    }

    return candidates;
  }

  /**
   * Sub-millisecond localized chunk maintenance.
   * Updates only dirty chunks (recomputing bitwise centroid and syncing micro-features).
   */
  updateDirtyChunks(maxChunks = 4) {
    if (this.dirtyChunks.size === 0) return 0;
    
    let updated = 0;
    const toProcess = [];
    for (const chunkId of this.dirtyChunks) {
      toProcess.push(chunkId);
      if (toProcess.length >= maxChunks) break;
    }

    for (const chunkId of toProcess) {
      this.dirtyChunks.delete(chunkId);
      const chunk = this.chunks.get(chunkId);
      if (!chunk || chunk.nodeIds.size === 0) continue;

      // Recompute chunk centroid SDR from its member nodes (max 128 nodes)
      const memberSDRs = [];
      for (const nId of chunk.nodeIds) {
        const node = this.graphManager.nodes.get(nId);
        if (node && node.sdr) {
          memberSDRs.push(node.sdr);
        }
      }

      if (memberSDRs.length > 0) {
        if (chunk.centroidSDR) {
          SDR.release(chunk.centroidSDR);
        }
        chunk.centroidSDR = SDR.centroid(memberSDRs);
      }
      chunk.dirty = false;
      chunk.lastUpdated = Date.now();
      updated++;
    }

    return updated;
  }

  /**
   * Returns the chunk containing the specified node ID.
   */
  getChunkForNode(nodeId) {
    if (!nodeId) return null;
    const chunkId = this.nodeToChunk.get(nodeId);
    return chunkId ? this.chunks.get(chunkId) || null : null;
  }

  /**
   * Retrieves the current active / focal cognitive chunk.
   * Prioritizes chunks containing nodes currently in working memory or active focus.
   */
  getActiveChunk() {
    if (this.chunks.size === 0) return null;

    // 1. Check if any node in activeNodeSet maps to a chunk
    if (this.graphManager?.activeNodeSet?.size > 0) {
      const chunkCounts = new Map();
      for (const id of this.graphManager.activeNodeSet) {
        const chunkId = this.nodeToChunk.get(id);
        if (chunkId && this.chunks.has(chunkId)) {
          chunkCounts.set(chunkId, (chunkCounts.get(chunkId) || 0) + 1);
        }
      }
      if (chunkCounts.size > 0) {
        let bestChunkId = null;
        let bestCount = -1;
        for (const [cId, count] of chunkCounts.entries()) {
          if (count > bestCount) {
            bestCount = count;
            bestChunkId = cId;
          }
        }
        if (bestChunkId) return this.chunks.get(bestChunkId);
      }
    }

    // 2. Fall back to the most recently active chunk
    if (this.activeChunkIds.size > 0) {
      for (const cId of this.activeChunkIds) {
        const chunk = this.chunks.get(cId);
        if (chunk && chunk.nodeIds.size > 0) return chunk;
      }
    }

    // 3. Fall back to the first non-empty chunk
    for (const chunk of this.chunks.values()) {
      if (chunk.nodeIds.size > 0) return chunk;
    }

    return null;
  }

  /**
   * Returns node objects for all member IDs in a given chunk.
   */
  getChunkNodes(chunkId) {
    const chunk = typeof chunkId === "string" ? this.chunks.get(chunkId) : chunkId;
    if (!chunk || !chunk.nodeIds) return [];

    const nodes = [];
    for (const id of chunk.nodeIds) {
      const node = this.graphManager.nodes.get(id);
      if (node) nodes.push(node);
    }
    return nodes;
  }

  /**
   * Prunes weak, low-belief, non-core concepts strictly inside a single chunk.
   * Runs in O(chunkSize) <= 0.1ms without freezing or scanning the entire digital mind.
   */
  pruneChunk(chunkId, maxToRemove = 16) {
    const chunk = typeof chunkId === "string" ? this.chunks.get(chunkId) : chunkId;
    if (!chunk || chunk.nodeIds.size <= 8) return 0;

    const candidates = [];
    const now = Date.now();

    for (const id of chunk.nodeIds) {
      const node = this.graphManager.nodes.get(id);
      if (!node || node.isCore || (node.flags & 32)) continue;
      // Protected or young nodes
      if (node.born && now - node.born < 120000) continue;

      const importance = (node.blf || 0.5) * 0.4 + (node.act || 0) * 0.3 + ((node.oIds ? node.oIds.length : 0) / 8) * 0.3;
      if (importance < 0.25) {
        candidates.push({ id, importance });
      }
    }

    if (candidates.length === 0) return 0;
    candidates.sort((a, b) => a.importance - b.importance);

    const toRemove = candidates.slice(0, maxToRemove);
    let removed = 0;
    for (const item of toRemove) {
      this.graphManager.removeNode(item.id, true);
      removed++;
    }

    this.dirtyChunks.add(chunk.id);
    chunk.dirty = true;
    return removed;
  }

  /**
   * Fast bitwise micro-clustering within a single chunk (max 128 nodes).
   * Generates micro-clusters based on hybrid similarity in <0.2ms.
   */
  clusterChunk(chunkId, similarityThreshold = 0.42) {
    const nodes = this.getChunkNodes(chunkId);
    if (nodes.length < 2) return [];

    const clusters = [];
    const visited = new Set();

    for (let i = 0; i < nodes.length; i++) {
      const nodeA = nodes[i];
      if (!nodeA || !nodeA.sdr || visited.has(nodeA.id)) continue;

      const cluster = [nodeA];
      visited.add(nodeA.id);

      const bufA = nodeA.sdr.b;

      for (let j = i + 1; j < nodes.length; j++) {
        const nodeB = nodes[j];
        if (!nodeB || !nodeB.sdr || visited.has(nodeB.id)) continue;

        // Fused SIMD SWAR Vector Pairwise Evaluation
        const vP = Bitwise.vectorPopcounts256(bufA, 0, nodeB.sdr.b, 0);
        const jaccard = vP.union > 0 ? (vP.intersect / vP.union) : 0;
        const denomNorm = Math.sqrt(vP.popA * vP.popB);
        const cosine = denomNorm > 0 ? (vP.intersect / denomNorm) : 0;
        const sim = 0.5 * jaccard + 0.5 * cosine;

        if (sim >= similarityThreshold) {
          cluster.push(nodeB);
          visited.add(nodeB.id);
        }
      }

      if (cluster.length >= 2) {
        clusters.push(cluster);
      }
    }

    return clusters;
  }

  /**
   * Reclaims resources upon destruction or graph reset.
   */
  clear() {
    for (const chunk of this.chunks.values()) {
      if (chunk.centroidSDR) SDR.release(chunk.centroidSDR);
    }
    this.chunks.clear();
    this.nodeToChunk.clear();
    this.dirtyChunks.clear();
    this.activeChunkIds.clear();
  }
}
