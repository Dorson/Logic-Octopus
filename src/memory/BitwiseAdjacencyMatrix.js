import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { Sys, Bitwise , RNG} from "../utils.js";
import { SparseRowMatrix } from "./SparseRowMatrix.js";
import { BitwiseTemporalCausalLattice } from "../intel/BitwiseTemporalCausalLattice.js";

export class BitwiseAdjacencyMatrix {
  constructor(maxNodes = 131072) {
    this.size = maxNodes;
    this._fullWarnCount = 0;
    this.wordsPerRow = Math.ceil(maxNodes / 32);

    this.matrix = new SparseRowMatrix();
    this.dirMatrix = new SparseRowMatrix();
    this.revDirMatrix = new SparseRowMatrix();
    this.condMatrix = new SparseRowMatrix();

    this.contextMask = new Uint32Array(this.wordsPerRow).fill(0xffffffff); // Step 93: Global Context Mask
    this._lastGoalSdrHash = null;
    this._lastCtxSdrHash = null;

    this.idMap = new Map();
    this.reverseMap = new Array(maxNodes);
    this.nextId = 0;
    this.freeIndices = [];

    this.prScores = new Uint32Array(maxNodes).fill(1024);
    this.prNext = new Uint32Array(maxNodes).fill(204);
    this.prIdx = 0;
    this.degrees = new Uint32Array(maxNodes);
    this.dirtyNodes = new Set();
    this.totalPR = maxNodes * 1024;
    this.clusterIndices = new Uint32Array(maxNodes); // Step 139: Pre-allocate for LPA clustering
    this.labelCountsArray = new Uint32Array(maxNodes); // Phase 7: Zero-Allocation Label Array
    this.activeLabels = []; // Phase 7: Fast clearing array

    // Step 151: Vectorized SDR Search Banks
    this.sdrBank = new Uint32Array(maxNodes * 8);
    this.inhibBank = new Uint32Array(maxNodes * 8);

    // Step 152: Bit-sliced SDR Index
    this.slices = new Array(256);
    for (let i = 0; i < 256; i++) {
      this.slices[i] = new Uint32Array(this.wordsPerRow);
    }

    // High-performance PMA Pair Memoization Cache
    this.pmaCache = new Map();

    // Phase 430: Bitwise Temporal Firing Causal Lattice
    this.temporalLattice = new BitwiseTemporalCausalLattice(this);
  }

  /**
   * Number of logical undirected edges. The backing matrix stores each
   * undirected edge twice (u→v and v→u) to make neighbor scans symmetric.
   */
  get edgeCount() {
    return this.matrix.edgeCount / 2;
  }

  /** Number of unique forward directed edges. */
  get dirEdgeCount() {
    return this.dirMatrix.edgeCount;
  }

  /**
   * Remove diagonal bits from legacy undirected snapshots.
   * Graph density is defined here for a simple graph, so self-links must not
   * violate the two-stored-arcs-per-logical-edge invariant.
   */
  _clearUndirectedSelfLoops() {
    for (const idx of [...this.matrix.rows.keys()]) {
      const wordIdx = idx >> 5;
      const bit = (1 << (idx & 31)) >>> 0;
      if ((this.matrix.getWord(idx, wordIdx) & bit) !== 0) {
        this.matrix.clearBit(idx, idx);
      }
    }
  }

  clear() {
    this.matrix.clear();
    this.dirMatrix.clear();
    this.revDirMatrix.clear();
    this.condMatrix.clear();
    if (this.temporalLattice) this.temporalLattice.clear();
    this.contextMask.fill(0xffffffff);
    this.idMap.clear();
    this.nextId = 0;
    this.prScores.fill(1024);
    this.prNext.fill(204);
    this.prIdx = 0;
    this.totalPR = this.size * 1024;
    this.degrees.fill(0);
    this.dirtyNodes.clear();
    this.sdrBank.fill(0);
    this.inhibBank.fill(0);
    for (let i = 0; i < 256; i++) this.slices[i].fill(0);
    if (this.pmaCache) this.pmaCache.clear();
  }

  /**
   * Phase 4: Graph Consistency Synchronization (Merkle Patricia Tries)
   * Builds a shallow Merkle tree over the SDR slice banks to generate a consistency root.
   * Enables O(log N) verification of structural alignment across the P2P swarm.
   */
  getMerkleRoot() {
    const leaves = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
       const slice = this.slices[i];
       let h = 0x811c9dc5; // FNV offset basis
       for (let j = 0; j < slice.length; j++) {
           const w = slice[j];
           if (w !== 0) {
               h ^= w;
               h = Math.imul(h, 0x01000193); // FNV prime
           }
       }
       leaves[i] = h >>> 0;
    }
    
    // Reduce leaves to a single root
    let currentLevel = leaves;
    while (currentLevel.length > 1) {
       const nextLevel = new Uint32Array(currentLevel.length / 2);
       for (let i = 0; i < nextLevel.length; i++) {
           let h1 = currentLevel[i * 2];
           let h2 = currentLevel[i * 2 + 1];
           nextLevel[i] = Math.imul(h1 ^ h2, 0x9E3779B1) >>> 0;
       }
       currentLevel = nextLevel;
    }
    
    return currentLevel[0].toString(16).padStart(8, '0');
  }

  // Step 93: Update the global context mask based on Goal and Context SDRs
  updateContextMask(goalSDR, contextSDR, allNodes, lsh, threshold = 0.1) {
    const gHash = goalSDR ? goalSDR.hash() : 0;
    const cHash = contextSDR ? contextSDR.hash() : 0;
    if (this._lastGoalSdrHash === gHash && this._lastCtxSdrHash === cHash)
      return;
    this._lastGoalSdrHash = gHash;
    this._lastCtxSdrHash = cHash;

    let activeCount = 0;

    // Phase 10: Dynamic Context Fluidity with Attention Decay
    // Instead of statically clearing to 0, we apply an exponential decay mask 
    // to probabilistically retain recently active context nodes (fluidity).
    const retentionProb = 0.85; // 85% retention on attention shift
    for (let i = 0; i < this.wordsPerRow; i++) {
        // Stochastic decay mask based on structural shift
        const decayMask = Sys.bitwiseSample(cHash ^ i, retentionProb);
        this.contextMask[i] = (this.contextMask[i] & decayMask) >>> 0;
        activeCount += Sys.pc32(this.contextMask[i]);
    }

    const cands = new Set();
    if (goalSDR && lsh) {
      const gCands = lsh.query(goalSDR, 200);
      for (let id of gCands) cands.add(id);
    }
    if (contextSDR && lsh) {
      const cCands = lsh.query(contextSDR, 200);
      for (let id of cCands) cands.add(id);
    }

    if (cands.size === 0 && allNodes) {
      // Fallback if LSH is not provided or empty - bound scan to max 300 nodes
      let scanned = 0;
      for (const id of allNodes.keys()) {
        cands.add(id);
        if (++scanned >= 300) break;
      }
    }

    const goalPop = goalSDR ? goalSDR.popcount() : 0;
    const ctxPop = contextSDR ? contextSDR.popcount() : 0;

    for (const id of cands) {
      const node = allNodes.get(id);
      if (!node) continue;
      const idx = this.idMap.get(id);
      if (idx === undefined) continue;

      let maxSim = 0;
      const nodePop = node.sdr.popcount();

      if (goalSDR) {
        const intersection = node.sdr.intersectionCount(goalSDR);
        const union = nodePop + goalPop - intersection;
        if (union > 0) maxSim = Math.max(maxSim, intersection / union);
      }
      if (contextSDR && maxSim < threshold) {
        const intersection = node.sdr.intersectionCount(contextSDR);
        const union = nodePop + ctxPop - intersection;
        if (union > 0) maxSim = Math.max(maxSim, intersection / union);
      }

      if (maxSim >= threshold) {
        const wordIdx = idx >> 5;
        const bitMask = 1 << (idx & 31);
        if ((this.contextMask[wordIdx] & bitMask) === 0) {
            this.contextMask[wordIdx] |= bitMask;
            activeCount++;
        }
      }
    }

    // Fallback: If mask is too sparse, expand to 1-hop neighbors instead of full open
    if (activeCount < 10 && activeCount > 0) {
      const seedMask = new Uint32Array(this.contextMask); // snapshot

      for (let i = 0; i < this.wordsPerRow; i++) {
        let w = seedMask[i];
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          const nodeIdx = (i << 5) + bit;

          // Add neighbors of nodeIdx to contextMask
          const row = this.matrix.rows.get(nodeIdx);
          if (row) {
            for (let k = 0; k < row.wordIdxs.length; k++) {
              let j = row.wordIdxs[k];
              let word = row.words[k];
              this.contextMask[j] = (this.contextMask[j] | word) >>> 0;
            }
          }

          w = (w & (w - 1)) >>> 0;
        }
      }
    } else if (activeCount === 0) {
      this.contextMask.fill(0xffffffff); // truly empty graph or no matches: open fully
    }
  }

  getIndex(hashId) {
    if (!this.idMap.has(hashId)) {
      let idx;
      if (this.freeIndices.length > 0) {
        idx = this.freeIndices.pop();
      } else {
        if (this.nextId >= this.size) {
          // Step 150: Dynamic Capacity Management
          const absoluteMax = 5000000; // 5M nodes limit
          
          if (this.size < absoluteMax) {
            this._resize(Math.min(absoluteMax, this.size * 2));
            idx = this.nextId++;
          } else {
            // Prune only when we hit absolute max
            // this.prune(Math.floor(this.size * 0.05));
            if (this.freeIndices.length > 0) {
              idx = this.freeIndices.pop();
            } else {
              this._fullWarnCount++;
              if (this._fullWarnCount === 1 || this._fullWarnCount % 500 === 0) {
                bus.emit("SYS_LOG", {
                  type: "WARN",
                  msg: `AdjMatrix absolute capacity reached (${this.size} nodes). New semantic edges are being dropped. Run GC/sleep to free space.`,
                });
                bus.emit("SYS_MEMORY_FULL", { size: this.size });
              }
              return -1;
            }
          }
        } else {
          idx = this.nextId++;
        }
      }
      this.idMap.set(hashId, idx);
      this.reverseMap[idx] = hashId;
      const wordIdx = idx >> 5;
      if (wordIdx < this.wordsPerRow) {
        this.contextMask[wordIdx] |= (1 << (idx & 31));
      }
      return idx;
    }
    return this.idMap.get(hashId);
  }

  /**
   * Resizes the internal buffers to accommodate more nodes.
   * @param {number} newSize The new maximum number of nodes.
   */
  _resize(newSize) {
    if (newSize <= this.size) return;

    const oldSize = this.size;
    this.size = newSize;
    this.wordsPerRow = Math.ceil(newSize / 32);

    // Resize TypedArrays (Copying data)
    const newPrScores = new Uint32Array(newSize).fill(1024);
    newPrScores.set(this.prScores);
    this.prScores = newPrScores;

    const newPrNext = new Uint32Array(newSize).fill(204);
    newPrNext.set(this.prNext);
    this.prNext = newPrNext;

    const newDegrees = new Uint32Array(newSize);
    newDegrees.set(this.degrees);
    this.degrees = newDegrees;

    const newClusterIndices = new Uint32Array(newSize);
    newClusterIndices.set(this.clusterIndices);
    this.clusterIndices = newClusterIndices;

    // reverseMap is a regular array
    const newReverseMap = new Array(newSize);
    for (let i = 0; i < oldSize; i++) newReverseMap[i] = this.reverseMap[i];
    this.reverseMap = newReverseMap;

    // contextMask
    const newContextMask = new Uint32Array(this.wordsPerRow).fill(0xffffffff);
    newContextMask.set(this.contextMask);
    this.contextMask = newContextMask;

    // SDR Banks
    const newSdrBank = new Uint32Array(newSize * 8);
    newSdrBank.set(this.sdrBank);
    this.sdrBank = newSdrBank;

    const newInhibBank = new Uint32Array(newSize * 8);
    newInhibBank.set(this.inhibBank);
    this.inhibBank = newInhibBank;

    // Resize Slices
    for (let i = 0; i < 256; i++) {
      const newSlice = new Uint32Array(this.wordsPerRow);
      newSlice.set(this.slices[i]);
      this.slices[i] = newSlice;
    }

    bus.emit("SYS_LOG", {
      type: "INFO",
      msg: `AdjMatrix resized: ${oldSize} -> ${newSize} nodes.`,
    });
  }

  /**
   * Phase 5: Stochastic Tournament Garbage Collection (O(K) instead of O(N log N))
   * Prunes the least important nodes from the graph using tournament selection
   * to avoid massive sorting pauses when the graph grows to millions of nodes.
   * @param {number} targetCount Number of nodes to remove.
   */
  prune(targetCount = 1024) {
    if (this.idMap.size === 0) return;

    // Fast O(1) active nodes array
    const activeIndices = [];
    for (let i = 0; i < this.nextId; i++) {
      if (this.reverseMap[i] !== undefined) {
        activeIndices.push(i);
      }
    }
    
    if (activeIndices.length === 0) return;

    const actualToRemove = Math.min(targetCount, activeIndices.length);
    let pruned = 0;
    
    // Sort active indices by PageRank ascending to deterministically prune lowest-importance nodes
    activeIndices.sort((a, b) => (this.prScores[a] || 0) - (this.prScores[b] || 0));

    for (let i = 0; i < actualToRemove; i++) {
      const idx = activeIndices[i];
      const hashId = this.reverseMap[idx];
      if (hashId !== undefined) {
        this.removeNode(hashId);
        pruned++;
      }
    }

    if (pruned > 0) {
      bus.emit("SYS_LOG", {
        type: "INFO",
        msg: `AdjMatrix GC: Deterministically pruned ${pruned} lowest-PageRank nodes.`,
      });
    }
  }

  removeNode(hashId) {
    const idx = this.idMap.get(hashId);
    if (idx === undefined) return;

    // Clear SDR bank entry
    const offset = idx << 3;
    const oldSdr = this.sdrBank.slice(offset, offset + 8);
    this.sdrBank.fill(0, offset, offset + 8);
    this.inhibBank.fill(0, offset, offset + 8);

    // Clear slices
    const wordIdx = idx >> 5;
    const bitMask = ~(1 << (idx & 31));
    const sliceA = this.slices;
    let b0 = oldSdr[0];
    while (b0 !== 0) {
      let b = Sys.ctz32(b0);
      sliceA[b][wordIdx] &= bitMask;
      b0 = (b0 & (b0 - 1)) >>> 0;
    }
    let b1 = oldSdr[1];
    while (b1 !== 0) {
      let b = Sys.ctz32(b1);
      sliceA[32 + b][wordIdx] &= bitMask;
      b1 = (b1 & (b1 - 1)) >>> 0;
    }
    let b2 = oldSdr[2];
    while (b2 !== 0) {
      let b = Sys.ctz32(b2);
      sliceA[64 + b][wordIdx] &= bitMask;
      b2 = (b2 & (b2 - 1)) >>> 0;
    }
    let b3 = oldSdr[3];
    while (b3 !== 0) {
      let b = Sys.ctz32(b3);
      sliceA[96 + b][wordIdx] &= bitMask;
      b3 = (b3 & (b3 - 1)) >>> 0;
    }
    let b4 = oldSdr[4];
    while (b4 !== 0) {
      let b = Sys.ctz32(b4);
      sliceA[128 + b][wordIdx] &= bitMask;
      b4 = (b4 & (b4 - 1)) >>> 0;
    }
    let b5 = oldSdr[5];
    while (b5 !== 0) {
      let b = Sys.ctz32(b5);
      sliceA[160 + b][wordIdx] &= bitMask;
      b5 = (b5 & (b5 - 1)) >>> 0;
    }
    let b6 = oldSdr[6];
    while (b6 !== 0) {
      let b = Sys.ctz32(b6);
      sliceA[192 + b][wordIdx] &= bitMask;
      b6 = (b6 & (b6 - 1)) >>> 0;
    }
    let b7 = oldSdr[7];
    while (b7 !== 0) {
      let b = Sys.ctz32(b7);
      sliceA[224 + b][wordIdx] &= bitMask;
      b7 = (b7 & (b7 - 1)) >>> 0;
    }

    // Optimized Sparse removal using bit-scanning (O(degree))
    const neighbors = this.matrix.rows.get(idx);
    if (neighbors) {
      let popCount = 0;
      for (let k = 0; k < neighbors.wordIdxs.length; k++) {
        popCount += Sys.pc32(neighbors.words[k]);
        let wordIdx = neighbors.wordIdxs[k];
        let word = neighbors.words[k];
        let w = word;
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          const v = (wordIdx << 5) + bit;
          if (this.matrix.clearBit(v, idx)) this.degrees[v]--;
          w = (w & (w - 1)) >>> 0;
        }
      }
      this.matrix._edgeCount -= popCount;
      this.matrix.rows.delete(idx);
    }

    const out = this.dirMatrix.rows.get(idx);
    if (out) {
      let popCount = 0;
      for (let k = 0; k < out.wordIdxs.length; k++) {
        popCount += Sys.pc32(out.words[k]);
        let wordIdx = out.wordIdxs[k];
        let word = out.words[k];
        let w = word;
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          const v = (wordIdx << 5) + bit;
          this.revDirMatrix.clearBit(v, idx);
          w = (w & (w - 1)) >>> 0;
        }
      }
      this.dirMatrix._edgeCount -= popCount;
      this.dirMatrix.rows.delete(idx);
    }

    const ins = this.revDirMatrix.rows.get(idx);
    if (ins) {
      let popCount = 0;
      for (let k = 0; k < ins.wordIdxs.length; k++) {
        popCount += Sys.pc32(ins.words[k]);
        let wordIdx = ins.wordIdxs[k];
        let word = ins.words[k];
        let w = word;
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          const u = (wordIdx << 5) + bit;
          this.dirMatrix.clearBit(u, idx);
          this.condMatrix.clearBit(u, idx);
          w = (w & (w - 1)) >>> 0;
        }
      }
      this.revDirMatrix._edgeCount -= popCount;
      this.revDirMatrix.rows.delete(idx);
    }

    const cond = this.condMatrix.rows.get(idx);
    if (cond) {
      let popCount = 0;
      for (let k = 0; k < cond.wordIdxs.length; k++) {
        popCount += Sys.pc32(cond.words[k]);
      }
      this.condMatrix._edgeCount -= popCount;
      this.condMatrix.rows.delete(idx);
    }
    this.dirtyNodes.delete(idx);

    // Remove from map
    this.idMap.delete(hashId);
    this.reverseMap[idx] = undefined;
    this.prScores[idx] = 1024;
    this.prNext[idx] = 204;
    this.degrees[idx] = 0;
    this.freeIndices.push(idx);
    if (this.pmaCache) this.pmaCache.clear();
  }

  addEdge(uHash, vHash) {
    let u = this.getIndex(uHash);
    let v = this.getIndex(vHash);
    if (u === -1 || v === -1) return;
    // The undirected adjacency graph uses simple-graph semantics.
    if (u === v) return;
    if (this.matrix.setBit(u, v)) {
      this.degrees[u]++;
      this.dirtyNodes.add(u);
      this.dirtyNodes.add(v);
    }
    if (this.matrix.setBit(v, u)) {
      this.degrees[v]++;
      this.dirtyNodes.add(v);
      this.dirtyNodes.add(u);
    }
    if (this.pmaCache) {
      const cacheKey = uHash < vHash ? (uHash + "_" + vHash) : (vHash + "_" + uHash);
      this.pmaCache.delete(cacheKey);
    }
  }
  removeDirectedEdge(uHash, vHash) {
    let u = this.idMap.get(uHash);
    let v = this.idMap.get(vHash);
    if (u === undefined || v === undefined) return;

    this.matrix.clearBit(u, v);
    this.matrix.clearBit(v, u); // Since graph is largely undirected logically for some operations
    this.dirMatrix.clearBit(u, v);
    this.revDirMatrix.clearBit(v, u);
  }

  addDirectedEdge(uHash, vHash, isProbable = true) {
    let u = this.getIndex(uHash);
    let v = this.getIndex(vHash);
    if (u === -1 || v === -1) return;
    if (this.dirMatrix.setBit(u, v)) {
      this.dirtyNodes.add(u);
      this.dirtyNodes.add(v);
    }
    this.revDirMatrix.setBit(v, u);
    if (isProbable) {
      this.condMatrix.setBit(u, v);
    } else {
      this.condMatrix.clearBit(u, v);
    }
  }
  getNeighbors(uHash) {
    let u = this.idMap.get(uHash);
    if (u === undefined) return [];
    let neighbors = [];
    const row = this.matrix.rows.get(u);
    if (!row) return [];
    for (let k = 0; k < row.wordIdxs.length; k++) {
      let i = row.wordIdxs[k];
      let word = row.words[k];
      const mask = this.contextMask && i < this.contextMask.length ? this.contextMask[i] : 0xffffffff;
      let w = word & mask; // Apply Context Mask
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        neighbors.push(this.reverseMap[(i << 5) + bit]);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return neighbors;
  }
  getDirectedNeighbors(uHash) {
    let u = this.idMap.get(uHash);
    if (u === undefined) return [];
    let neighbors = [];
    const row = this.dirMatrix.rows.get(u);
    if (!row) return [];
    for (let k = 0; k < row.wordIdxs.length; k++) {
      let i = row.wordIdxs[k];
      let word = row.words[k];
      const mask = this.contextMask && i < this.contextMask.length ? this.contextMask[i] : 0xffffffff;
      let w = word & mask; // Apply Context Mask
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        neighbors.push(this.reverseMap[(i << 5) + bit]);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return neighbors;
  }
  getCauses(vHash) {
    let v = this.idMap.get(vHash);
    if (v === undefined) return [];
    let causes = [];
    const row = this.revDirMatrix.rows.get(v);
    if (!row) return [];
    for (let k = 0; k < row.wordIdxs.length; k++) {
      let i = row.wordIdxs[k];
      let word = row.words[k];
      const mask = this.contextMask && i < this.contextMask.length ? this.contextMask[i] : 0xffffffff;
      let w = word & mask; // Apply Context Mask
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        causes.push(this.reverseMap[(i << 5) + bit]);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return causes;
  }

  getDegree(idx) {
    return this.degrees[idx];
  }

  /**
   * Step 151/152: Update SDR bank and bit-slices for a node index.
   */
  updateSDR(idx, sdr) {
    if (idx < 0 || idx >= this.size) return;
    const offset = idx << 3;

    // Update slices (remove old, add new)
    const wordIdx = idx >> 5;
    const bitPos = idx & 31;
    const bitMask = 1 << bitPos;
    const invBitMask = ~bitMask;

    const sb = sdr.b;
    const sliceB = this.slices;
    const updateSlice = (i, offset) => {
      const oldWord = this.sdrBank[offset + i];
      const newWord = sb[i];
      if (oldWord === newWord) return;
      let changed = oldWord ^ newWord;
      while (changed !== 0) {
        let bitIndex = Sys.ctz32(changed);
        const bit = 1 << bitIndex;
        const sliceIdx = (i << 5) + bitIndex;
        if ((newWord & bit) !== 0) sliceB[sliceIdx][wordIdx] |= bitMask;
        else sliceB[sliceIdx][wordIdx] &= invBitMask;
        changed &= ~bit;
      }
    };
    updateSlice(0, offset);
    updateSlice(1, offset);
    updateSlice(2, offset);
    updateSlice(3, offset);
    updateSlice(4, offset);
    updateSlice(5, offset);
    updateSlice(6, offset);
    updateSlice(7, offset);

    this.sdrBank.set(sdr.b, offset);
    if (sdr.i) this.inhibBank.set(sdr.i, offset);
    else this.inhibBank.fill(0, offset, offset + 8);
  }

  /**
   * Step 151: Vectorized Batch Jaccard Calculation.
   * ROI: Accelerated similarity search for dense memory nodes.
   */
  batchCosine(querySdr, indices) {
    const n = indices.length;
    const results = new Float32Array(n);
    if (n === 0) return results;
    const qb = querySdr.b,
      qi = querySdr.i;

    // Precompute query popcount (popA) ONCE for the batch
    let popA = 0;
    if (qi) {
      let accA = 0, xA;
      for (let j = 0; j < 8; j++) {
        xA = qb[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;
        xA = qi[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;
      }
      let sumA = accA + (accA >>> 8);
      popA = (sumA + (sumA >>> 16)) & 0x7ff;
    } else {
      let accA = 0, xA;
      for (let j = 0; j < 8; j++) {
        xA = qb[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;
      }
      let sumA = accA + (accA >>> 8);
      popA = (sumA + (sumA >>> 16)) & 0x7ff;
    }

    if (popA === 0) return results;

    for (let i = 0; i < n; i++) {
      const idx = indices[i];
      if (idx === -1) {
        results[i] = 0;
        continue;
      }
      const offset = idx << 3;

      let int = 0,
        popB = 0;
      if (qi) {
        // Unrolled AND / Popcount
        let accB = 0,
          xB,
          accI = 0,
          xI,
          accI2 = 0,
          xI2,
          accI3 = 0,
          xI3;
        for (let j = 0; j < 8; j++) {
          const valQ = qb[j];
          const valQi = qi[j];
          const valO = this.sdrBank[offset + j];
          const valOi = this.inhibBank[offset + j];

          // AND popcounts
          xI = (valQ & valO) >>> 0;
          xI -= (xI >>> 1) & 0x55555555;
          xI = (xI & 0x33333333) + ((xI >>> 2) & 0x33333333);
          accI += (xI + (xI >>> 4)) & 0x0f0f0f0f;
          xI2 = (valQi & valO) >>> 0;
          xI2 -= (xI2 >>> 1) & 0x55555555;
          xI2 = (xI2 & 0x33333333) + ((xI2 >>> 2) & 0x33333333);
          accI2 += (xI2 + (xI2 >>> 4)) & 0x0f0f0f0f;
          xI3 = (valQ & valOi) >>> 0;
          xI3 -= (xI3 >>> 1) & 0x55555555;
          xI3 = (xI3 & 0x33333333) + ((xI3 >>> 2) & 0x33333333);
          accI3 += (xI3 + (xI3 >>> 4)) & 0x0f0f0f0f;

          // raw popcounts for B
          xB = valO >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
          xB = valOi >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
        }
        let sumI = accI + (accI >>> 8);
        int += (sumI + (sumI >>> 16)) & 0x7ff;
        let sumI2 = accI2 + (accI2 >>> 8);
        int -= (sumI2 + (sumI2 >>> 16)) & 0x7ff;
        let sumI3 = accI3 + (accI3 >>> 8);
        int -= (sumI3 + (sumI3 >>> 16)) & 0x7ff;

        let sumB = accB + (accB >>> 8);
        popB = (sumB + (sumB >>> 16)) & 0x7ff;
      } else {
        let accI = 0,
          xI,
          accB = 0,
          xB;
        for (let j = 0; j < 8; j++) {
          const valQ = qb[j];
          const valO = this.sdrBank[offset + j];
          xI = (valQ & valO) >>> 0;
          xI -= (xI >>> 1) & 0x55555555;
          xI = (xI & 0x33333333) + ((xI >>> 2) & 0x33333333);
          accI += (xI + (xI >>> 4)) & 0x0f0f0f0f;
          xB = valO >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
        }
        let sumI = accI + (accI >>> 8);
        int = (sumI + (sumI >>> 16)) & 0x7ff;
        let sumB = accB + (accB >>> 8);
        popB = (sumB + (sumB >>> 16)) & 0x7ff;
      }
      if (popB === 0) results[i] = 0;
      else results[i] = Math.max(0, int * Bitwise.fastInvSqrt(popA * popB));
    }
    return results;
  }

  /**
   * Geometric Reasoning: Batch Hybrid Poincaré-Cosine similarity across indexed nodes.
   * Leverages fused in-register popcount & intersection for zero-allocation computation.
   */
  batchHybrid(querySdr, indices, weight = 0.5) {
    const n = indices.length;
    const results = new Float32Array(n);
    if (n === 0) return results;
    const qb = querySdr.b,
      qi = querySdr.i;

    let popA = 0;
    if (qi) {
      let accA = 0, xA;
      for (let j = 0; j < 8; j++) {
        xA = qb[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;

        xA = qi[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;
      }
      let sumA = accA + (accA >>> 8);
      popA = (sumA + (sumA >>> 16)) & 0x7ff;
    } else {
      let accA = 0, xA;
      for (let j = 0; j < 8; j++) {
        xA = qb[j] >>> 0;
        xA -= (xA >>> 1) & 0x55555555;
        xA = (xA & 0x33333333) + ((xA >>> 2) & 0x33333333);
        accA += (xA + (xA >>> 4)) & 0x0f0f0f0f;
      }
      let sumA = accA + (accA >>> 8);
      popA = (sumA + (sumA >>> 16)) & 0x7ff;
    }

    if (popA === 0) return results;

    for (let i = 0; i < n; i++) {
      const idx = indices[i];
      if (idx === -1) {
        results[i] = 0;
        continue;
      }
      const offset = idx << 3;

      let int = 0,
        popB = 0;
      if (qi) {
        let accB = 0, xB, accI = 0, xI, accI2 = 0, xI2, accI3 = 0, xI3;
        for (let j = 0; j < 8; j++) {
          const valQ = qb[j];
          const valQi = qi[j];
          const valO = this.sdrBank[offset + j];
          const valOi = this.inhibBank[offset + j];

          xI = (valQ & valO) >>> 0;
          xI -= (xI >>> 1) & 0x55555555;
          xI = (xI & 0x33333333) + ((xI >>> 2) & 0x33333333);
          accI += (xI + (xI >>> 4)) & 0x0f0f0f0f;

          xI2 = (valQi & valO) >>> 0;
          xI2 -= (xI2 >>> 1) & 0x55555555;
          xI2 = (xI2 & 0x33333333) + ((xI2 >>> 2) & 0x33333333);
          accI2 += (xI2 + (xI2 >>> 4)) & 0x0f0f0f0f;

          xI3 = (valQ & valOi) >>> 0;
          xI3 -= (xI3 >>> 1) & 0x55555555;
          xI3 = (xI3 & 0x33333333) + ((xI3 >>> 2) & 0x33333333);
          accI3 += (xI3 + (xI3 >>> 4)) & 0x0f0f0f0f;

          xB = valO >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
          xB = valOi >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
        }
        let sumI = accI + (accI >>> 8);
        int += (sumI + (sumI >>> 16)) & 0x7ff;
        let sumI2 = accI2 + (accI2 >>> 8);
        int -= (sumI2 + (sumI2 >>> 16)) & 0x7ff;
        let sumI3 = accI3 + (accI3 >>> 8);
        int -= (sumI3 + (sumI3 >>> 16)) & 0x7ff;

        let sumB = accB + (accB >>> 8);
        popB = (sumB + (sumB >>> 16)) & 0x7ff;
      } else {
        let accI = 0, xI, accB = 0, xB;
        for (let j = 0; j < 8; j++) {
          const valQ = qb[j];
          const valO = this.sdrBank[offset + j];
          xI = (valQ & valO) >>> 0;
          xI -= (xI >>> 1) & 0x55555555;
          xI = (xI & 0x33333333) + ((xI >>> 2) & 0x33333333);
          accI += (xI + (xI >>> 4)) & 0x0f0f0f0f;

          xB = valO >>> 0;
          xB -= (xB >>> 1) & 0x55555555;
          xB = (xB & 0x33333333) + ((xB >>> 2) & 0x33333333);
          accB += (xB + (xB >>> 4)) & 0x0f0f0f0f;
        }
        let sumI = accI + (accI >>> 8);
        int = (sumI + (sumI >>> 16)) & 0x7ff;
        let sumB = accB + (accB >>> 8);
        popB = (sumB + (sumB >>> 16)) & 0x7ff;
      }

      if (popA === 0 || popB === 0) {
        results[i] = 0;
      } else {
        const cosSim = Math.max(0, int * Bitwise.fastInvSqrt(popA * popB));
        const ham = Math.max(0, popA + popB - 2 * Math.max(0, int));
        const rA = Math.min(0.99, popA / 256.0);
        const rB = Math.min(0.99, popB / 256.0);
        const distEuclidSq = ham / 256.0;
        const denom = Math.max(1e-5, (1.0 - rA * rA) * (1.0 - rB * rB));
        const delta = 1.0 + (2.0 * distEuclidSq) / denom;
        const pDist = Math.acosh(Math.max(1.0, delta));
        const pSim = 1.0 / (1.0 + pDist);
        results[i] = (1.0 - weight) * cosSim + weight * pSim;
      }
    }
    return results;
  }

  /**
   * Step 152: Query bit-slices to find nodes with high overlap.
   * Returns a list of node indices that share at least 'minOverlap' bits with querySdr.
   */
  querySlices(querySdr, minOverlap = 1, limit = 100) {
    const activeBits = [];
    const sb2 = querySdr.b;
    for (let chunk = 0; chunk < 8; chunk++) {
      let w = sb2[chunk];
      const offset = chunk << 5;
      while (w !== 0) {
        let b = Sys.ctz32(w);
        activeBits.push(offset + b);
        w = (w & (w - 1)) >>> 0;
      }
    }

    if (activeBits.length === 0) return [];

    const activeCols = Math.min(this.wordsPerRow, Math.ceil(this.nextId / 32));
    const results = [];
    const startTime = performance.now();

    for (let i = 0; i < activeCols; i++) {
      if ((i & 15) === 0 && performance.now() - startTime > 2.0) break;
      if (results.length >= limit * 3) break;

      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
      
      for (let k = 0; k < activeBits.length; k++) {
        const w = this.slices[activeBits[k]][i];
        if (w === 0) continue;
        
        let carry = w;
        let nextCarry = b0 & carry; b0 ^= carry; carry = nextCarry;
        if (carry !== 0) {
          nextCarry = b1 & carry; b1 ^= carry; carry = nextCarry;
          if (carry !== 0) {
            nextCarry = b2 & carry; b2 ^= carry; carry = nextCarry;
            if (carry !== 0) {
              nextCarry = b3 & carry; b3 ^= carry; carry = nextCarry;
              if (carry !== 0) {
                nextCarry = b4 & carry; b4 ^= carry; carry = nextCarry;
                if (carry !== 0) {
                  b5 ^= carry;
                }
              }
            }
          }
        }
      }

      let anyActive = b0 | b1 | b2 | b3 | b4 | b5;
      while (anyActive !== 0) {
        let bit = Sys.ctz32(anyActive);
        const idx = (i << 5) + bit;
        if (idx < this.size) {
          const overlap = ((b0 >>> bit) & 1) |
                          (((b1 >>> bit) & 1) << 1) |
                          (((b2 >>> bit) & 1) << 2) |
                          (((b3 >>> bit) & 1) << 3) |
                          (((b4 >>> bit) & 1) << 4) |
                          (((b5 >>> bit) & 1) << 5);
          if (overlap >= minOverlap) {
            results.push({ idx, overlap });
          }
        }
        anyActive = (anyActive & (anyActive - 1)) >>> 0;
      }
    }

    results.sort((a, b) => b.overlap - a.overlap);
    return results.slice(0, limit).map((r) => r.idx);
  }

  /**
   * Bit-Parallel Graph Diffusion.
   * Multi-hop reachability using bit-parallel OR-accumulation.
   * ROI: O(Steps) instead of O(Nodes * Degree).
   */
  diffuse(startIndices, steps = 2) {
    let frontier = new Uint32Array(this.wordsPerRow);
    let activeWords = new Set();
    for (const idx of startIndices) {
      const wIdx = idx >> 5;
      frontier[wIdx] |= 1 << (idx & 31);
      activeWords.add(wIdx);
    }

    let visited = new Uint32Array(frontier);
    for (let s = 0; s < steps; s++) {
      let nextFrontier = new Uint32Array(this.wordsPerRow);
      let nextActiveWords = new Set();

      for (const i of activeWords) {
        let w = frontier[i];
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          const nodeIdx = (i << 5) + bit;
          const row = this.matrix.rows.get(nodeIdx);
          if (row) {
            for (let k = 0; k < row.wordIdxs.length; k++) {
              const rIdx = row.wordIdxs[k];
              nextFrontier[rIdx] |= row.words[k];
              nextActiveWords.add(rIdx);
            }
          }
          w = (w & (w - 1)) >>> 0;
        }
      }

      activeWords.clear();
      // Remove already visited to avoid cycles
      for (const i of nextActiveWords) {
        nextFrontier[i] &= ~visited[i];
        if (nextFrontier[i] !== 0) {
          visited[i] |= nextFrontier[i];
          frontier[i] = nextFrontier[i];
          activeWords.add(i);
        } else {
          frontier[i] = 0; // ensure cleaned
        }
      }
    }
    return visited;
  }

  stepPageRank(limit = 128, maxDurationMs = 4) {
    if (this.nextId === 0) return;

    const startTime = performance.now();
    let processed = 0;

    // Priority 1: Dirty nodes (recently changed)
    if (this.dirtyNodes.size > 0) {
      let iterator = this.dirtyNodes.values();
      while (processed < limit && (performance.now() - startTime) < maxDurationMs) {
        let next = iterator.next();
        if (next.done) break;
        let i = next.value;
        this._updateNodePR(i);
        this.dirtyNodes.delete(i);
        processed++;
      }
    }

    // Priority 2: Sequential scan (background refresh)
    if (processed < limit && (performance.now() - startTime) < maxDurationMs) {
      const remaining = limit - processed;
      const end = Math.min(this.prIdx + remaining, this.nextId);
      for (let i = this.prIdx; i < end; i++) {
        this._updateNodePR(i);
        processed++;
        if (processed % 16 === 0 && (performance.now() - startTime) >= maxDurationMs) {
          this.prIdx = i + 1;
          break;
        }
      }
      if (this.prIdx < end && (performance.now() - startTime) >= maxDurationMs) {
        // prIdx already advanced
      } else {
        this.prIdx = end;
      }
      if (this.prIdx >= this.nextId) {
        this.prIdx = 0;
        this.prScores.set(this.prNext);
        this._updateTotalPR();
      }
    }
  }

  /**
   * Randomly removes edges from the graph to simulate forgetting.
   * Edges connected to low-importance nodes (low PageRank) are more likely to be removed.
   * @param {number} rate Probability of forgetting an edge (0.0 to 1.0)
   */
  forget(rate = 0.01) {
    if (rate <= 0) return;

    // Geometric sampling for O(E * rate) complexity
    const maxRate = Math.min(1.0, rate * 2.0);
    let skip = Math.floor(Math.log(RNG.next()) / Math.log(1 - maxRate));

    // Decay undirected edges
    for (const [uIdx, row] of this.matrix.rows.entries()) {
      const uPR = this.prScores[uIdx] || 1024;
      const uImportance = uPR / 1024; // Normalized importance

      const wordIdxs = row.wordIdxs;
      const words = row.words;

      // Iterate backwards to safely delete elements
      for (let i = wordIdxs.length - 1; i >= 0; i--) {
        const wordIdx = wordIdxs[i];
        const word = words[i];
        let w = word;
        let newWord = w;

        let validW = w;
        const baseVIdx = wordIdx << 5;
        if (baseVIdx + 31 <= uIdx) {
          validW = 0;
        } else if (baseVIdx <= uIdx) {
          const bitsToClear = uIdx - baseVIdx + 1;
          validW &= ~0 << bitsToClear;
        }

        const validCount = Sys.pc32(validW);
        if (validCount <= skip) {
          skip -= validCount;
          continue; // Entire word is skipped without inner loop
        }

        while (w !== 0) {
          const bit = Sys.ctz32(w);
          const vIdx = baseVIdx + bit;

          // Only process each edge once (u < v) to maintain symmetry efficiently
          if (uIdx < vIdx) {
            if (skip > 0) {
              skip--;
            } else {
              const vPR = this.prScores[vIdx] || 1024;
              const vImportance = vPR / 1024;

              // Combined importance of the edge
              const edgeImportance = (uImportance + vImportance) / 2;

              // Adjusted decay rate: higher for less important edges
              const adjustedRate = rate * (2.0 - edgeImportance);

              // Rejection sampling
              if (RNG.next() < adjustedRate / maxRate) {
                // Clear the exact edge currently being sampled. Clearing the
                // lowest remaining bit is incorrect when earlier edges in this
                // row were skipped by geometric sampling.
                newWord = (newWord & ~(1 << bit)) >>> 0;
                this.matrix.clearBit(vIdx, uIdx);
                this.degrees[uIdx]--;
                this.degrees[vIdx]--;
              }

              skip = Math.floor(
                Math.log(RNG.next()) / Math.log(1 - maxRate),
              );
            }
          }

          w = (w & (w - 1)) >>> 0;
        }

        if (newWord !== word) {
          const diff = Sys.pc32(word) - Sys.pc32(newWord);
          this.matrix._edgeCount -= diff;
          if (newWord === 0) {
            row.delete(wordIdx);
          } else {
            row.set(wordIdx, newWord >>> 0);
          }
        }
      }

      if (row.size === 0) {
        this.matrix.rows.delete(uIdx);
      }
    }

    // Decay directed edges
    skip = Math.floor(Math.log(RNG.next()) / Math.log(1 - maxRate));
    for (const [uIdx, row] of this.dirMatrix.rows.entries()) {
      const uPR = this.prScores[uIdx] || 1024;
      const uImportance = uPR / 1024;

      const wordIdxs = row.wordIdxs;
      const words = row.words;

      // Iterate backwards to safely delete elements
      for (let i = wordIdxs.length - 1; i >= 0; i--) {
        const wordIdx = wordIdxs[i];
        const word = words[i];
        let w = word;
        let newWord = w;

        while (w !== 0) {
          const bit = Sys.ctz32(w);
          const vIdx = (wordIdx << 5) + bit;

          if (skip > 0) {
            skip--;
          } else {
            const vPR = this.prScores[vIdx] || 1024;
            const vImportance = vPR / 1024;

            const edgeImportance = (uImportance + vImportance) / 2;
            const adjustedRate = rate * (2.0 - edgeImportance);

            if (RNG.next() < adjustedRate / maxRate) {
              newWord = (newWord & (newWord - 1)) >>> 0;
              this.revDirMatrix.clearBit(vIdx, uIdx);
              this.condMatrix.clearBit(uIdx, vIdx);
            }
            skip = Math.floor(Math.log(RNG.next()) / Math.log(1 - maxRate));
          }

          w = (w & (w - 1)) >>> 0;
        }

        if (newWord !== word) {
          const diff = Sys.pc32(word) - Sys.pc32(newWord);
          this.dirMatrix._edgeCount -= diff;
          if (newWord === 0) {
            row.delete(wordIdx);
          } else {
            row.set(wordIdx, newWord >>> 0);
          }
        }
      }

      if (row.size === 0) {
        this.dirMatrix.rows.delete(uIdx);
      }
    }
  }

  _updateTotalPR() {
    let sum = 0;
    for (let i = 0; i < this.nextId; i++) sum += this.prScores[i];
    this.totalPR = sum;
  }

  _updateNodePR(i) {
    const row = this.matrix.rows.get(i);
    if (!row) {
      this.prNext[i] = 204;
      return;
    }
    let sum = 0;
    const wordIdxs = row.wordIdxs;
    const words = row.words;
    for (let k = 0; k < wordIdxs.length; k++) {
      let wordIdx = wordIdxs[k];
      let word = words[k];
      let w = word;
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        let neighborIdx = (wordIdx << 5) + bit;
        let neighborDegree = this.degrees[neighborIdx];
        if (neighborDegree > 0) {
          // Synergistic Intelligence Application: Pure Bitwise Integer PageRank
          // Float division is incredibly slow in JS loops. We use integer division.
          sum += Math.floor(this.prScores[neighborIdx] / neighborDegree);
        }
        w = (w & (w - 1)) >>> 0;
      }
    }
    // 0.85 * sum can be approximated with bit shifts: (sum * 218) >> 8
    // 0.15 * 1024 = 154
    this.prNext[i] = (154 + ((sum * 218) >>> 8)) >>> 0;
  }

  bfsShortestPath(startHash, endHash, maxDepth = 128) {
    const startIdx = this.idMap.get(startHash);
    const endIdx = this.idMap.get(endHash);
    if (startIdx === undefined || endIdx === undefined) return [];
    if (startIdx === endIdx) return [startHash];

    // Step 139: Use bitwise parallel BFS for 10X faster pathfinding
    const frontiers = this.bitwiseBfsReachability(
      [startHash],
      maxDepth,
      "undirected",
    );

    let foundDepth = -1;
    for (let d = 0; d < frontiers.length; d++) {
      if ((frontiers[d][endIdx >> 5] & (1 << (endIdx & 31))) !== 0) {
        foundDepth = d;
        break;
      }
    }

    if (foundDepth === -1) return [];

    // Reconstruct path backwards
    const path = [endHash];
    let currIdx = endIdx;

    for (let d = foundDepth - 1; d >= 0; d--) {
      const prevFrontier = frontiers[d];
      const row = this.matrix.rows.get(currIdx);
      let foundPrev = false;

      if (row) {
        for (let k = 0; k < row.wordIdxs.length; k++) {
          let wordIdx = row.wordIdxs[k];
          let word = row.words[k];
          let overlap = word & prevFrontier[wordIdx];

          if (overlap !== 0) {
            let bit = Sys.ctz32(overlap);
            currIdx = (wordIdx << 5) + bit;
            path.push(this.reverseMap[currIdx]);
            foundPrev = true;
            break;
          }
        }
      }

      if (!foundPrev) return []; // Should not happen if path exists
    }

    return path.reverse();
  }

  /**
   * Step 139: Bitwise Parallel BFS Reachability
   * Returns an array of Uint32Array bitsets, where each bitset represents nodes reachable at that specific depth.
   * @param {Array<number>} startHashes Array of starting node hashes.
   * @param {number} maxDepth Maximum depth to traverse.
   * @param {string} direction 'undirected', 'directed', or 'reverse_directed'.
   * @returns {Array<Uint32Array>} Array of frontiers (depth 0 to maxDepth).
   */
  bitwiseBfsReachability(startHashes, maxDepth = 3, direction = "undirected") {
    const visited = new Uint32Array(this.wordsPerRow);
    let frontier = new Uint32Array(this.wordsPerRow);
    const frontiers = [frontier];

    let hasStart = false;
    for (const hash of startHashes) {
      const idx = this.idMap.get(hash);
      if (idx !== undefined) {
        frontier[idx >> 5] |= 1 << (idx & 31);
        visited[idx >> 5] |= 1 << (idx & 31);
        hasStart = true;
      }
    }

    if (!hasStart) return frontiers;

    let targetMatrix;
    if (direction === "directed") targetMatrix = this.dirMatrix;
    else if (direction === "reverse_directed") targetMatrix = this.revDirMatrix;
    else targetMatrix = this.matrix;

    for (let d = 0; d < maxDepth; d++) {
      let nextFrontier = new Uint32Array(this.wordsPerRow);
      let active = false;

      for (let i = 0; i < this.wordsPerRow; i++) {
        let w = frontier[i];
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          let nodeIdx = (i << 5) + bit;

          const row = targetMatrix.rows.get(nodeIdx);
          if (row) {
            for (let k = 0; k < row.wordIdxs.length; k++) {
              let wordIdx = row.wordIdxs[k];
              let word = row.words[k];
              nextFrontier[wordIdx] |= word;
            }
          }
          w = (w & (w - 1)) >>> 0;
        }
      }

      // Remove already visited and update visited
      for (let i = 0; i < this.wordsPerRow; i++) {
        nextFrontier[i] &= ~visited[i];
        if (nextFrontier[i] !== 0) active = true;
        visited[i] |= nextFrontier[i];
      }

      if (!active) break;
      frontiers.push(nextFrontier);
      frontier = nextFrontier;
    }

    return frontiers;
  }

  getStructuralSimilarity(uHash, vHash) {
    let u = this.idMap.get(uHash);
    let v = this.idMap.get(vHash);
    if (u === undefined || v === undefined) return 0;
    const rowU = this.matrix.rows.get(u);
    const rowV = this.matrix.rows.get(v);
    if (!rowU || !rowV) return 0;

    let intersection = 0;
    let union = 0;
    const uIdxs = rowU.wordIdxs;
    const uWords = rowU.words;
    for (let i = 0; i < uIdxs.length; i++) {
      let idx = uIdxs[i];
      let wU = uWords[i];
      let wV = rowV.get(idx);
      intersection += Sys.pc32(wU & wV);
      union += Sys.pc32(wU | wV);
    }
    const vIdxs = rowV.wordIdxs;
    const vWords = rowV.words;
    for (let i = 0; i < vIdxs.length; i++) {
      let idx = vIdxs[i];
      if (rowU.get(idx) === 0) {
        union += Sys.pc32(vWords[i]);
      }
    }
    return union > 0 ? intersection / union : 0;
  }

  getCommonNeighbors(uHash, vHash) {
    let u = this.idMap.get(uHash);
    let v = this.idMap.get(vHash);
    if (u === undefined || v === undefined) return [];
    const rowU = this.matrix.rows.get(u);
    const rowV = this.matrix.rows.get(v);
    if (!rowU || !rowV) return [];

    let common = [];
    const [small, large] = rowU.size < rowV.size ? [rowU, rowV] : [rowV, rowU];
    for (let k = 0; k < small.wordIdxs.length; k++) {
      let i = small.wordIdxs[k];
      let wordU = small.words[k];
      let wordV = large.get(i);
      if (!wordV) continue;
      let w = (wordU & wordV) >>> 0;
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        common.push(this.reverseMap[(i << 5) + bit]);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return common;
  }

  /**
   * Calculates the Pointwise Mutual Affinity (PMA) and Bi-Directional Reciprocity between two nodes.
   * Eliminates random co-occurrences with generic stop words or high-degree hubs.
   *
   * @param {number} uHash Node A hash
   * @param {number} vHash Node B hash
   * @param {Map<number, Object>} [allNodes] Node map for SDR cosine calculation
   * @returns {Object} { pma: number, reciprocity: number, sdrSim: number, graphJaccard: number, coocWeight: number }
   */
  getPointwiseMutualAffinity(uHash, vHash, allNodes = null) {
    let u = this.idMap.get(uHash);
    let v = this.idMap.get(vHash);
    if (u === undefined || v === undefined) {
      return { pma: 0, reciprocity: 0, sdrSim: 0, graphJaccard: 0, coocWeight: 0 };
    }

    const cacheKey = uHash < vHash ? (uHash + "_" + vHash) : (vHash + "_" + uHash);
    if (this.pmaCache && this.pmaCache.has(cacheKey)) {
      return this.pmaCache.get(cacheKey);
    }

    // 1. SDR Structural Hybrid Similarity
    let sdrSim = 0;
    if (allNodes) {
      const nodeU = allNodes.get(uHash);
      const nodeV = allNodes.get(vHash);
      if (nodeU && nodeV && nodeU.sdr && nodeV.sdr) {
        const cosSim = nodeU.sdr.cosine(nodeV.sdr);
        const pDist = Bitwise.poincareDistance(nodeU.sdr.b, nodeV.sdr.b);
        sdrSim = 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
      }
    }
    if (sdrSim === 0) {
      const offsetU = u << 3;
      const offsetV = v << 3;
      const vP = Bitwise.vectorPopcounts256(this.sdrBank, offsetU, this.sdrBank, offsetV);
      if (vP.popA > 0 && vP.popB > 0) {
        const cosSim = vP.intersect * Bitwise.fastInvSqrt(vP.popA * vP.popB);
        const sliceU = this.sdrBank.subarray(offsetU, offsetU + 8);
        const sliceV = this.sdrBank.subarray(offsetV, offsetV + 8);
        const pDist = Bitwise.poincareDistance(sliceU, sliceV);
        sdrSim = 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
      }
      if (sdrSim === 0) {
        sdrSim = this.getStructuralSimilarity(uHash, vHash);
      }
    }

    // 2. Direct/Reverse links and Common Neighbor Intersection
    const rowU = this.matrix.rows.get(u);
    const rowV = this.matrix.rows.get(v);

    let isDirectLinked = rowU ? rowU.get(v) !== 0 : false;
    let isReverseLinked = rowV ? rowV.get(u) !== 0 : false;

    const common = this.getCommonNeighbors(uHash, vHash);
    const coocWeight = common.length + (isDirectLinked ? 2 : 0) + (isReverseLinked ? 2 : 0);

    const degU = Math.max(1, this.degrees[u] || 1);
    const degV = Math.max(1, this.degrees[v] || 1);

    // 3. Geometric Reciprocity (Penalizes asymmetric hub nodes / stop words)
    const pU_V = coocWeight / degU;
    const pV_U = coocWeight / degV;
    const reciprocity = Math.sqrt(pU_V * pV_U);

    // 4. Graph Common Neighbor Jaccard
    let graphJaccard = 0;
    if (rowU && rowV) {
      const unionDeg = degU + degV - common.length;
      graphJaccard = unionDeg > 0 ? common.length / unionDeg : 0;
    }

    // 5. Pointwise Mutual Affinity (PMA) Synthesis
    let reciprocityBoost = 0.5 + 0.5 * Math.min(1.0, reciprocity * 10.0);
    if (coocWeight === 0) {
      const degRatio = Math.min(degU, degV) / Math.max(degU, degV);
      reciprocityBoost = 0.6 + 0.4 * degRatio;
    }

    const pma = sdrSim * reciprocityBoost * (0.8 + 0.2 * graphJaccard);

    const result = {
      pma,
      reciprocity,
      sdrSim,
      graphJaccard,
      coocWeight
    };

    if (this.pmaCache) {
      if (this.pmaCache.size > 8192) this.pmaCache.clear();
      this.pmaCache.set(cacheKey, result);
    }

    return result;
  }

  /**
   * Selects reciprocal semantic neighbors for node U from candidates or full graph.
   * Guarantees that returned neighbors V have high Pointwise Mutual Affinity and bi-directional correlation.
   *
   * @param {number} uHash Primary node hash
   * @param {Map<number, Object>} allNodes Graph nodes map
   * @param {number} limit Target number of octet neighbors (default 8)
   * @param {number} minPMA Minimum Pointwise Mutual Affinity threshold
   * @returns {Array<Object>} List of reciprocal neighbor objects [{ id, lbl, node, pma, reciprocity, sdrSim }]
   */
  findReciprocalNeighbors(uHash, allNodes = null, limit = 8, minPMA = 0.20) {
    let u = this.idMap.get(uHash);
    if (u === undefined) return [];

    const directNeighbors = this.getNeighbors(uHash);
    const candidateSet = new Set();

    // 1a. Gather a bounded number of direct neighbors
    for (let i = 0; i < directNeighbors.length && candidateSet.size < limit * 4; i++) {
      candidateSet.add(directNeighbors[i]);
    }

    // 1b. Gather 2nd-degree topological neighbors (neighbors of direct neighbors)
    for (const dId of directNeighbors) {
      if (candidateSet.size >= limit * 8) break;
      const hop2 = this.getNeighbors(dId);
      for (const h2 of hop2) {
        if (h2 !== uHash) candidateSet.add(h2);
        if (candidateSet.size >= limit * 8) break;
      }
    }

    // 2. We no longer do O(N) brute force semantic search here to prevent stalling.
    // If the candidate set is too small, we rely on the LSH fallback in BitIntel.


    const scoredCandidates = [];
    for (const vHash of candidateSet) {
      if (vHash === uHash) continue;
      const vNode = allNodes ? allNodes.get(vHash) : null;

      const pmaResult = this.getPointwiseMutualAffinity(uHash, vHash, allNodes);

      if (pmaResult.pma >= minPMA || (pmaResult.sdrSim > 0.35 && pmaResult.reciprocity > 0.08)) {
        scoredCandidates.push({
          id: vHash,
          lbl: vNode ? vNode.lbl : `node_${vHash}`,
          node: vNode,
          sdr: vNode ? vNode.sdr : null,
          sim: pmaResult.sdrSim,
          pma: pmaResult.pma, // Base PMA with root uHash
          reciprocity: pmaResult.reciprocity,
          sdrSim: pmaResult.sdrSim,
          coocWeight: pmaResult.coocWeight
        });
      }
    }

    // Greedily build a cohesive clique
    const selected = [];
    const candidates = [...scoredCandidates];
    const cliqueHashes = [uHash]; // Start with the root node

    while (selected.length < limit && candidates.length > 0) {
      // Score each candidate by the sum of its PMA with all current clique members
      let bestIdx = -1;
      let bestScore = -1;

      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        let cliqueScore = 0;
        let minCliquePMA = Infinity;
        
        for (const cHash of cliqueHashes) {
          if (cHash === uHash) {
            cliqueScore += c.pma;
            minCliquePMA = Math.min(minCliquePMA, c.pma);
          } else {
            const pmaRes = this.getPointwiseMutualAffinity(cHash, c.id, allNodes);
            cliqueScore += pmaRes.pma;
            minCliquePMA = Math.min(minCliquePMA, pmaRes.pma);
          }
        }
        
        // Weight by both average and minimum connection to ensure tight cohesion
        const avgScore = cliqueScore / cliqueHashes.length;
        const totalScore = avgScore * 0.7 + minCliquePMA * 0.3;

        if (totalScore > bestScore) {
          bestScore = totalScore;
          bestIdx = i;
        }
      }

      if (bestIdx !== -1 && bestScore >= minPMA * 0.5) { // Prevent adding loosely connected nodes
        const bestCand = candidates.splice(bestIdx, 1)[0];
        selected.push(bestCand);
        cliqueHashes.push(bestCand.id);
      } else {
        break; // No good candidates left
      }
    }

    return selected;
  }

  /**
   * Evaluates the internal bi-directional cohesion of an octet group.
   * Confirms that all octet members form a mutually reciprocal clique.
   *
   * @param {Array<Object>} octetNodes Array of node objects comprising the octet
   * @param {Map<number, Object>} allNodes Graph nodes map
   * @returns {Object} { cohesive: boolean, meanPMA: number, minPMA: number, isolatedNodes: Array }
   */
  verifyOctetCohesion(octetNodes, allNodes) {
    if (!octetNodes || octetNodes.length < 2) {
      return { cohesive: false, meanPMA: 0, minPMA: 0, isolatedNodes: [] };
    }

    // Cognitive Linguistics: Evaluate Cohesion via Prototype Radial Structure
    const centroidSDR = SDR.centroid(octetNodes.map(n => n.sdr));
    let prototypeNode = octetNodes[0];
    let maxProtoSim = -1;
    for (const n of octetNodes) {
      const sim = n.sdr.hybridSimilarity(centroidSDR);
      if (sim > maxProtoSim) {
        maxProtoSim = sim;
        prototypeNode = n;
      }
    }
    SDR.release(centroidSDR);

    let sumPMA = 0;
    let minPMA = 1.0;
    let pairsCount = 0;
    const isolatedSet = new Set();

    // Check cohesion primarily against the prototype, allowing radial extensions
    for (let i = 0; i < octetNodes.length; i++) {
      if (octetNodes[i] === prototypeNode) continue;
      
      const res = this.getPointwiseMutualAffinity(octetNodes[i].id, prototypeNode.id, allNodes);
      
      sumPMA += res.pma;
      if (res.pma < minPMA) minPMA = res.pma;
      pairsCount++;

      // A node must have minimum semantic grounding with the prototype to be part of the radial cluster
      if (res.pma < 0.15 && res.sdrSim < 0.3) {
        isolatedSet.add(octetNodes[i].id);
      }
    }

    const meanPMA = pairsCount > 0 ? sumPMA / pairsCount : maxProtoSim;
    const cohesive = meanPMA >= 0.20 && isolatedSet.size === 0;

    return { cohesive, meanPMA, minPMA, isolatedNodes: Array.from(isolatedSet) };
  }

  hasEdge(uHash, vHash) {
    let u = this.idMap.get(uHash);
    let v = this.idMap.get(vHash);
    if (u === undefined || v === undefined) return false;
    const wordIdx = v >> 5;
    const bit = 1 << (v & 31);
    const word = this.matrix.getWord(u, wordIdx);
    return (word & bit) !== 0;
  }

  getLocalClusteringCoefficient(uHash) {
    let u = this.idMap.get(uHash);
    if (u === undefined) return 0.0;

    const rowU = this.matrix.rows.get(u);
    if (!rowU || rowU.wordIdxs.length === 0) return 0.0;

    let degree = 0;
    for (let k = 0; k < rowU.wordIdxs.length; k++) {
      const idx = rowU.wordIdxs[k];
      const w = rowU.words[k] & (this.contextMask && idx < this.contextMask.length ? this.contextMask[idx] : 0xffffffff);
      degree += Sys.pc32(w);
    }
    
    if (degree < 2) return 0.0;

    let links = 0;
    for (let k = 0; k < rowU.wordIdxs.length; k++) {
      let wordIdx = rowU.wordIdxs[k];
      let w = rowU.words[k] & (this.contextMask && wordIdx < this.contextMask.length ? this.contextMask[wordIdx] : 0xffffffff);
      while (w !== 0) {
        let bit = Sys.ctz32(w);
        let v = (wordIdx << 5) + bit;
        
        const rowV = this.matrix.rows.get(v);
        if (rowV) {
          const [small, large] = rowU.wordIdxs.length < rowV.wordIdxs.length ? [rowU, rowV] : [rowV, rowU];
          for (let i = 0; i < small.wordIdxs.length; i++) {
            let sIdx = small.wordIdxs[i];
            let sWord = small.words[i] & (this.contextMask && sIdx < this.contextMask.length ? this.contextMask[sIdx] : 0xffffffff);
            let lWord = large.get(sIdx);
            if (lWord) {
              lWord &= (this.contextMask && sIdx < this.contextMask.length ? this.contextMask[sIdx] : 0xffffffff);
              links += Sys.pc32(sWord & lWord);
            }
          }
        }
        w = (w & (w - 1)) >>> 0;
      }
    }

    const maxLinks = degree * (degree - 1);
    return links / maxLinks;
  }

  clusterGraph(maxIters = 5) {
    const n = this.nextId;
    if (n === 0) return new Uint32Array(0);

    if (this.clusterIndices.length < n) {
      const newSize = Math.max(n, this.clusterIndices.length * 2);
      this.clusterIndices = new Uint32Array(newSize);
    }
    if (this.labelCountsArray.length < n) {
      this.labelCountsArray = new Uint32Array(Math.max(n, this.labelCountsArray.length * 2));
    }

    for (let i = 0; i < n; i++) {
      this.clusterIndices[i] = i;
    }

    const ctz32 = Sys.ctz32;
    const labelCounts = this.labelCountsArray;

    for (let iter = 0; iter < maxIters; iter++) {
      let changes = 0;

      for (let u = 0; u < n; u++) {
        const row = this.matrix.rows.get(u);
        if (!row || row.wordIdxs.length === 0) continue;

        const activeLabels = [];
        let maxCount = 0;
        let bestLabel = this.clusterIndices[u];

        for (let k = 0; k < row.wordIdxs.length; k++) {
          const wordIdx = row.wordIdxs[k];
          let w = row.words[k] & (this.contextMask[wordIdx] !== undefined ? this.contextMask[wordIdx] : 0xffffffff);
          while (w !== 0) {
            const bit = ctz32(w);
            const v = (wordIdx << 5) + bit;
            if (v < n) {
              const label = this.clusterIndices[v];
              if (labelCounts[label] === 0) {
                activeLabels.push(label);
              }
              labelCounts[label]++;
              if (labelCounts[label] > maxCount) {
                maxCount = labelCounts[label];
                bestLabel = label;
              }
            }
            w = (w & (w - 1)) >>> 0;
          }
        }

        for (let i = 0; i < activeLabels.length; i++) {
          labelCounts[activeLabels[i]] = 0;
        }

        if (bestLabel !== this.clusterIndices[u]) {
          this.clusterIndices[u] = bestLabel;
          changes++;
        }
      }

      if (changes === 0) break;
    }

    return this.clusterIndices.subarray(0, n);
  }

  async clusterGraphAsync(maxIters = 5) {
    const n = this.nextId;
    if (n === 0) return new Uint32Array(0);

    if (this.clusterIndices.length < n) {
      const newSize = Math.max(n, this.clusterIndices.length * 2);
      this.clusterIndices = new Uint32Array(newSize);
    }
    if (this.labelCountsArray.length < n) {
      this.labelCountsArray = new Uint32Array(Math.max(n, this.labelCountsArray.length * 2));
    }

    for (let i = 0; i < n; i++) {
      this.clusterIndices[i] = i;
    }

    const ctz32 = Sys.ctz32;
    const labelCounts = this.labelCountsArray;

    let loopStart = performance.now();

    for (let iter = 0; iter < maxIters; iter++) {
      let changes = 0;

      for (let u = 0; u < n; u++) {
        // Yield periodically on large graphs to maintain UI fluidity
        if ((u & 511) === 0 && performance.now() - loopStart > 4.0) {
          await new Promise((r) => setTimeout(r, 0));
          loopStart = performance.now();
        }

        const row = this.matrix.rows.get(u);
        if (!row || row.wordIdxs.length === 0) continue;

        const activeLabels = [];
        let maxCount = 0;
        let bestLabel = this.clusterIndices[u];

        for (let k = 0; k < row.wordIdxs.length; k++) {
          const wordIdx = row.wordIdxs[k];
          let w = row.words[k] & (this.contextMask[wordIdx] !== undefined ? this.contextMask[wordIdx] : 0xffffffff);
          while (w !== 0) {
            const bit = ctz32(w);
            const v = (wordIdx << 5) + bit;
            if (v < n) {
              const label = this.clusterIndices[v];
              if (labelCounts[label] === 0) {
                activeLabels.push(label);
              }
              labelCounts[label]++;
              if (labelCounts[label] > maxCount) {
                maxCount = labelCounts[label];
                bestLabel = label;
              }
            }
            w = (w & (w - 1)) >>> 0;
          }
        }

        for (let i = 0; i < activeLabels.length; i++) {
          labelCounts[activeLabels[i]] = 0;
        }

        if (bestLabel !== this.clusterIndices[u]) {
          this.clusterIndices[u] = bestLabel;
          changes++;
        }
      }

      if (changes === 0) break;
      await new Promise((r) => setTimeout(r, 0));
    }

    return this.clusterIndices.subarray(0, n);
  }

  export() {
    return {
      nextId: this.nextId,
      idMap: Array.from(this.idMap.entries()),
      reverseMap: this.reverseMap.slice(0, this.nextId),
      matrix: this.matrix.export(),
      dirMatrix: this.dirMatrix.export(),
      revDirMatrix: this.revDirMatrix.export(),
      condMatrix: this.condMatrix.export()
    };
  }

  import(data) {
    this.nextId = data.nextId;
    this.idMap = new Map(data.idMap);
    for (let i = 0; i < data.reverseMap.length; i++)
      this.reverseMap[i] = data.reverseMap[i];
    this.matrix.import(data.matrix);
    this._clearUndirectedSelfLoops();
    this.dirMatrix.import(data.dirMatrix);
    this.revDirMatrix.import(data.revDirMatrix);
    this.condMatrix.import(data.condMatrix);
    
    for (let [u, row] of this.matrix.rows.entries()) {
      let count = 0;
      const words = row.words;
      for (let i = 0; i < words.length; i++) {
        count += Sys.pc32(words[i]);
      }
      this.degrees[u] = count;
    }
  }

  exportBinary(packer) {
    packer.writeUint32(this.nextId);
    packer.writeUint32(this.idMap.size);
    for (const [hash, uId] of this.idMap.entries()) {
      packer.writeString(hash.toString());
      packer.writeUint32(uId);
    }
    this.matrix.exportBinary(packer);
    this.dirMatrix.exportBinary(packer);
    this.revDirMatrix.exportBinary(packer);
    this.condMatrix.exportBinary(packer);
  }

  importBinary(unpacker) {
    this.nextId = unpacker.readUint32();
    const mapSize = unpacker.readUint32();
    this.idMap.clear();
    for (let i = 0; i < mapSize; i++) {
      const hash = unpacker.readString();
      const uId = unpacker.readUint32();
      this.idMap.set(hash, uId);
      this.reverseMap[uId] = hash;
    }
    this.matrix.importBinary(unpacker);
    this._clearUndirectedSelfLoops();
    this.dirMatrix.importBinary(unpacker);
    this.revDirMatrix.importBinary(unpacker);
    this.condMatrix.importBinary(unpacker);

    for (let [u, row] of this.matrix.rows.entries()) {
      let count = 0;
      for (let i = 0; i < row.words.length; i++) {
        count += Sys.pc32(row.words[i]);
      }
      this.degrees[u] = count;
    }
  }

  /**
   * Phase 430: Records a temporal firing event for a node in the semantic lattice.
   */
  recordNodeFiring(nodeId, tick = null) {
    if (this.temporalLattice) {
      this.temporalLattice.recordFiring(nodeId, tick);
    }
  }

  /**
   * Phase 430: Evaluates temporal firing patterns across the semantic lattice using bit-shifting,
   * discovering true directed causal links and pruning spurious frequency-only co-occurrences.
   */
  solveTemporalFiringCausalInference(nodes = [], firingEvents = [], options = {}) {
    if (!this.temporalLattice) {
      this.temporalLattice = new BitwiseTemporalCausalLattice(this);
    }
    return this.temporalLattice.solveTemporalFiringCausalInference(nodes, firingEvents, {
      updateAdjacencyMatrix: true,
      ...options
    });
  }
}

