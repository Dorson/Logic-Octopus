import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";

/**
 * BitwiseSemanticSorter & BitwiseXORMatrix
 * Constructs high-speed pairwise bitwise XOR semantic distance matrices and performs
 * integer-based Hamming distance sorting across concept SDRs in hyperdimensional space.
 * Eliminates floating-point vector calculations by operating purely on 32-bit bitwise integers.
 */
export class BitwiseSemanticSorter {
  /**
   * Computes a pairwise Bitwise XOR Semantic Distance Matrix across an array of SDRs or Nodes.
   * Matrix[i][j] contains the integer Hamming distance (bit differences) between item i and item j.
   * @param {Array<Object|SDR>} items Array of Graph Nodes or SDRs
   * @returns {Object} { matrix: Int32Array, labels: Array<string>, size: number }
   */
  static buildXORMatrix(items) {
    if (!items || items.length === 0) {
      return { matrix: new Int32Array(0), labels: [], size: 0 };
    }

    const n = items.length;
    const matrix = new Int32Array(n * n);
    const labels = new Array(n);
    const sdrs = new Array(n);
    const tempAcquired = [];

    for (let i = 0; i < n; i++) {
      const item = items[i];
      if (item.sdr) {
        sdrs[i] = item.sdr;
        labels[i] = item.lbl || `node_${item.id || i}`;
      } else if (item.b) {
        sdrs[i] = item;
        labels[i] = `sdr_${i}`;
      } else {
        const temp = SDR.acquire();
        sdrs[i] = temp;
        tempAcquired.push(temp);
        labels[i] = `empty_${i}`;
      }
    }

    // Compute symmetric pairwise XOR Hamming distance matrix
    for (let i = 0; i < n; i++) {
      matrix[i * n + i] = 0;
      for (let j = i + 1; j < n; j++) {
        const dist = Bitwise.popcountXor(sdrs[i].b, sdrs[j].b);
        matrix[i * n + j] = dist;
        matrix[j * n + i] = dist;
      }
    }

    for (const t of tempAcquired) {
      SDR.release(t);
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Bitwise XOR Matrix Constructed: ${n}x${n} semantic pairwise distances calculated in integer SDR space.`,
    });

    return { matrix, labels, size: n };
  }

  /**
   * Sorts concept items by semantic proximity (minimal XOR Hamming distance) relative to a reference query SDR.
   * Uses fast integer sorting over popcount XOR differences.
   * @param {string|SDR} referenceQuery Reference prompt or SDR
   * @param {Array<Object>} conceptNodes Array of concept nodes from graph
   * @param {number} topK Number of top sorted results to return
   * @returns {Array<Object>} Sorted items with hammingDistance and similarityScore
   */
  static sortByBitwiseProximity(referenceQuery, conceptNodes, topK = 10) {
    if (!referenceQuery || !conceptNodes || conceptNodes.length === 0) return [];

    const refSDR = typeof referenceQuery === "string" ? SDR.simHash(referenceQuery) : referenceQuery;
    const scored = [];

    for (let i = 0; i < conceptNodes.length; i++) {
      const node = conceptNodes[i];
      if (!node || !node.sdr) continue;

      // Compute integer XOR Hamming distance and Poincaré Hyperbolic Geodesic Distance
      const hammingDist = Bitwise.popcountXor(refSDR.b, node.sdr.b);
      const poincareDist = Bitwise.poincareDistance(refSDR.b, node.sdr.b);
      const sim = refSDR.hybridSimilarity(node.sdr);

      scored.push({
        node,
        lbl: node.lbl || `node_${node.id}`,
        hammingDistance: hammingDist,
        poincareDistance: poincareDist,
        similarityScore: sim,
      });
    }

    // Sort by hybrid geometric similarity score (descending = closest semantic match)
    const topResults = Sys.findTopK(scored, topK, x => x.similarityScore);

    if (typeof referenceQuery === "string") SDR.release(refSDR);

    return topResults;
  }


  /**
   * MinHash Locality-Sensitive Hashing (LSH) Forest Index Building:
   * Hashes SDR active bit indices across multiple random permutation signatures
   * grouped into independent LSH bands for sub-linear semantic similarity search.
   * @param {Array<Object>} items Array of Graph Nodes or items with an .sdr property
   * @param {number} [numHashes=64] Number of independent MinHash permutations
   * @param {number} [numBands=8] Number of LSH bands (controls sensitivity/recall tradeoff)
   * @returns {Object} LSH Forest Index
   */
  static buildMinHashLSHForest(items, numHashes = 64, numBands = 8) {
    if (!items || items.length === 0) return { forest: [], items: [], numHashes, numBands };

    const rowsPerBand = Math.floor(numHashes / numBands);
    
    // 1. Generate pseudo-random permutation hash functions (universal hashing)
    // h(x) = (a * x + b) % p
    const p = 2147483647; // Mersenne prime 2^31 - 1
    const hashFuncs = [];
    // Deterministic random seed for reproducible hashing
    let seed = 1337;
    const nextRand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
    for (let i = 0; i < numHashes; i++) {
      hashFuncs.push({ a: (nextRand() % (p - 1)) + 1, b: nextRand() % p });
    }

    // 2. Compute MinHash signatures for all items
    const signatures = [];
    for (const item of items) {
      if (!item.sdr) continue;
      const sdr = item.sdr;
      const sig = new Uint32Array(numHashes).fill(0xFFFFFFFF);
      
      // Fast active bit extraction via bitwise trailing-zero count (O(K) where K = active bits)
      for (let w = 0; w < sdr.b.length; w++) {
        let word = sdr.b[w];
        while (word !== 0) {
          const bitIdx = Sys.ctz32(word);
          const globalBit = (w << 5) + bitIdx;
          // Update MinHash signatures
          for (let h = 0; h < numHashes; h++) {
            const hashVal = ((hashFuncs[h].a * globalBit + hashFuncs[h].b) % p) >>> 0;
            if (hashVal < sig[h]) sig[h] = hashVal;
          }
          word = (word & (word - 1)) >>> 0;
        }
      }
      signatures.push({ item, sig });
    }

    // 3. Populate LSH Band Hash Tables (The Forest)
    const forest = Array.from({ length: numBands }, () => new Map());
    for (let i = 0; i < signatures.length; i++) {
      const sig = signatures[i].sig;
      for (let b = 0; b < numBands; b++) {
        // Compute band hash
        let bandHash = 0;
        for (let r = 0; r < rowsPerBand; r++) {
          const val = sig[b * rowsPerBand + r];
          bandHash = ((bandHash << 5) - bandHash + val) >>> 0; // DJB2-style hash
        }
        
        if (!forest[b].has(bandHash)) {
          forest[b].set(bandHash, []);
        }
        forest[b].get(bandHash).push(signatures[i].item);
      }
    }

    return { forest, hashFuncs, p, numHashes, numBands, rowsPerBand, itemsCount: signatures.length };
  }

  /**
   * MinHash LSH Forest Sub-Linear Semantic Search:
   * Hashes a query SDR and probes exactly matching LSH band buckets to retrieve ANN candidates,
   * bypassing full exhaustive matrix scans.
   * @param {Object} index LSH Forest Index from buildMinHashLSHForest
   * @param {SDR} querySDR Query hyperdimensional vector
   * @param {number} [topK=10] Max nearest neighbors to exact-distance rank
   * @returns {{ candidatesChecked: number, results: Array<Object> }} Nearest neighbor subset
   */
  static queryLSHForest(index, querySDR, topK = 10) {
    if (!index || !index.forest || index.forest.length === 0 || !querySDR) {
      return { candidatesChecked: 0, results: [] };
    }

    const { forest, hashFuncs, p, numHashes, numBands, rowsPerBand } = index;

    // 1. Compute MinHash signature for query via fast ctz32 bit jumping
    const sig = new Uint32Array(numHashes).fill(0xFFFFFFFF);
    for (let w = 0; w < querySDR.b.length; w++) {
      let word = querySDR.b[w];
      while (word !== 0) {
        const bitIdx = Sys.ctz32(word);
        const globalBit = (w << 5) + bitIdx;
        for (let h = 0; h < numHashes; h++) {
          const hashVal = ((hashFuncs[h].a * globalBit + hashFuncs[h].b) % p) >>> 0;
          if (hashVal < sig[h]) sig[h] = hashVal;
        }
        word = (word & (word - 1)) >>> 0;
      }
    }

    // 2. Probe LSH bands and collect candidate union
    const candidateSet = new Set();
    for (let b = 0; b < numBands; b++) {
      let bandHash = 0;
      for (let r = 0; r < rowsPerBand; r++) {
        const val = sig[b * rowsPerBand + r];
        bandHash = ((bandHash << 5) - bandHash + val) >>> 0;
      }
      
      const bucket = forest[b].get(bandHash);
      if (bucket) {
        for (const item of bucket) {
          candidateSet.add(item);
        }
      }
    }

    // 3. Exact re-ranking over candidate subset
    const candidates = Array.from(candidateSet);
    const scored = [];
    for (const node of candidates) {
      if (!node.sdr) continue;
      const hammingDist = Bitwise.popcountXor(querySDR.b, node.sdr.b);
      const sim = querySDR.hybridSimilarity(node.sdr);
      scored.push({
        node,
        lbl: node.lbl || `node_${node.id}`,
        hammingDistance: hammingDist,
        similarityScore: sim,
      });
    }

    const topResults = Sys.findTopK(scored, topK, x => x.similarityScore);
    return {
      candidatesChecked: candidates.length,
      results: topResults
    };
  }
}
