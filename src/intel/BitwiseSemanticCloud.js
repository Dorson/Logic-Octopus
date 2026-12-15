import { Sys } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { Bitwise } from "../core/utils.js";
import { BitIntel } from "../BitIntel.js";
import { BitwiseFuzzyLogicGate } from "./BitwiseFuzzyLogicGate.js";

/**
 * BitwiseSemanticCloud
 * Generates and compares layered semantic clouds (Octets of 8 nearest neighbors)
 * for contextual word analysis during sentence reading, writing, dialectic debate, and P2P gossip.
 * 
 * Based on hyperdimensional SDR computing and cognitive distributionally-grounded semantics:
 * - Level 1: 8 nearest semantic neighbors (Octet cluster)
 * - Level 2: 8 neighbors for each Level 1 neighbor (64 nodes)
 * - Superposed macroscopic cloud SDR representing structural context expectation.
 */
export class BitwiseSemanticCloud {
  /**
   * Builds a multi-layered semantic cloud (Octet cloud) for a given word SDR.
   * @param {number} nodeId The node hash/ID to build the cloud around
   * @param {Object} graphManager The agent's knowledge graph manager
   * @param {number} maxLayers Max octet expansion depth (default 2)
   * @returns {Object} Layered cloud object with superposedSDR
   */
  /**
   * Builds an adaptive multi-layered semantic cloud for a given node.
   * Dynamically adapts depth (up to 8 levels) based on context uncertainty,
   * bounded by Top-K beam search and SDR bit saturation / entropy convergence guards.
   * @param {number} nodeId The node hash/ID to build the cloud around
   * @param {Object} graphManager The agent's knowledge graph manager
   * @param {number} requestedMaxLayers Requested maximum expansion depth (default 8)
   * @returns {Object} Layered cloud object with superposedSDR
   */
  static buildCloudForNode(nodeId, graphManager, requestedMaxLayers = 3) {
    const cloud = {
      coreId: nodeId,
      layers: [],
      superposedSDR: SDR.acquire(), // The unified semantic cloud signature
      effectiveDepth: 0
    };
    
    let coreNode = null;
    if (graphManager && graphManager.nodes) {
      coreNode = graphManager.nodes.get(nodeId);
      if (coreNode && coreNode.sdr) {
        Bitwise.or(cloud.superposedSDR.b, coreNode.sdr.b, cloud.superposedSDR.b);
      }
    }
    
    if (!graphManager || !graphManager.bitIntel || !graphManager.bitIntel.adjMatrix) {
      return cloud;
    }

    // Bound max layers strictly to at most 3 to preserve low latency
    const maxLayers = Math.min(3, Math.max(1, requestedMaxLayers));

    let currentLayerIds = [nodeId];
    const seen = new Set([nodeId]);

    for (let l = 1; l <= maxLayers; l++) {
      if (seen.size >= 36) break;
      const nextLayerIds = new Set();
      const layerSDRs = [];

      // Adaptive Beam Size: Beam width tightens with depth to bound search space O(K*D)
      const maxBeam = Math.max(2, 8 - l);

      for (const id of currentLayerIds) {
        const uIdx = graphManager.bitIntel.adjMatrix.getIndex(id);
        if (uIdx === -1) continue;
        
        // Fast reciprocal neighbor retrieval filtered by Pointwise Mutual Affinity
        const beamNeighbors = (graphManager.bitIntel.findReciprocalNeighbors)
          ? graphManager.bitIntel.findReciprocalNeighbors(id, graphManager.nodes, maxBeam, 0.12)
          : graphManager.bitIntel.adjMatrix.getNeighbors(id).slice(0, maxBeam).map(nId => ({ id: nId }));
        
        for (const n of beamNeighbors) {
          if (!seen.has(n.id)) {
            seen.add(n.id);
            nextLayerIds.add(n.id);
            
            const node = n.node || graphManager.nodes.get(n.id);
            if (node && node.sdr) {
              layerSDRs.push(node.sdr);
            }
          }
        }
      }
      
      // Superpose layer SDRs and evaluate entropy/saturation convergence
      if (layerSDRs.length > 0) {
        const layerUnified = SDR.superposeSparsify(layerSDRs, 24); // sparsify to maintain capacity
        cloud.layers.push({ level: l, nodes: Array.from(nextLayerIds), sdr: layerUnified });
        cloud.effectiveDepth = l;

        // Check Cosine & Poincaré Delta before folding: Early stop if information delta < 4%
        const prevSim = cloud.superposedSDR.hybridSimilarity(layerUnified);
        
        // Fold into the superposed macroscopic cloud SDR
        Bitwise.or(cloud.superposedSDR.b, layerUnified.b, cloud.superposedSDR.b);

        // Information Theory Guard 1: Context Convergence check
        if (prevSim > 0.96) {
          break; // Convergence reached; further expansion adds redundant noise
        }

        // Information Theory Guard 2: SDR Bit Saturation check
        // Count active bits in superposed SDR using vectorized popcount to prevent capacity overload (>18.75% saturated in 256-bit SDR)
        const activeBits = cloud.superposedSDR.popcount();
        if (activeBits > 48) {
          break; // Capacity limit reached; halt deeper expansion to preserve orthogonality
        }
      }
      
      currentLayerIds = Array.from(nextLayerIds);
      if (currentLayerIds.length === 0) break;
    }

    return cloud;
  }

  /**
   * Builds an ephemeral semantic cloud from an input sentence (context words surrounding a target).
   * Uses fallback simHash generation for unknown vocabulary to ensure zero context drops.
   * @param {string|number|null} targetWord Word to exclude (if any)
   * @param {Array<string|number>} sentenceWords Tokens or word hashes comprising the sentence
   * @param {Object} graphManager Knowledge graph manager
   * @returns {SDR} Ephemeral context cloud SDR
   */
  static buildSentenceCloud(targetWord, sentenceWords, graphManager) {
    const sdrList = [];
    const tempSDRs = [];

    const targetHash = targetWord ? (typeof targetWord === "string" ? Sys.hash(targetWord) : targetWord) : null;

    for (const w of sentenceWords) {
      const id = typeof w === "string" ? Sys.hash(w) : w;
      if (targetHash === null || id !== targetHash) {
        const node = (graphManager && graphManager.nodes) ? graphManager.nodes.get(id) : null;
        if (node && node.sdr) {
          sdrList.push(node.sdr);
        } else if (typeof w === "string") {
          // Robust fallback: compute simHash SDR for novel tokens
          const tempSdr = SDR.simHash(w);
          sdrList.push(tempSdr);
          tempSDRs.push(tempSdr);
        }
      }
    }
    
    // Superpose context words into unified 32-bit sparse context cloud
    const contextSDR = sdrList.length > 0 ? SDR.superposeSparsify(sdrList, 32) : SDR.acquire();

    // Reclaim temporary SDRs safely
    for (const sdr of tempSDRs) {
      SDR.release(sdr);
    }

    return contextSDR;
  }

  /**
   * Compares the semantic cloud of a word from Long-Term Memory (Mind Cloud) vs
   * the local context cloud of the sentence (Sentence Cloud).
   * Returns a contextual alignment score (0.0 to 1.0).
   */
  static evaluateContextualAlignment(wordId, sentenceWords, graphManager) {
    if (!graphManager || !graphManager.nodes) return 0.0;
    
    const node = graphManager.nodes.get(wordId);
    if (!node || !node.sdr) return 0.0;

    const inputCloudSDR = this.buildSentenceCloud(wordId, sentenceWords, graphManager);
    if (!inputCloudSDR) return 0.0;

    const alignmentScore = node.sdr.hybridSimilarity(inputCloudSDR);
    SDR.release(inputCloudSDR);

    return alignmentScore;
  }

  /**
   * Evaluates the macroscopic semantic cloud coherence of an entire natural language sentence.
   * Returns average contextual alignment score across constituent tokens (0.0 to 1.0).
   * @param {Array<string>} sentenceWords Tokens comprising the natural language sentence
   * @param {Object} graphManager Knowledge graph manager
   * @returns {number} Average coherence score
   */
  static evaluateSentenceCloudCoherence(sentenceWords, graphManager) {
    if (!sentenceWords || sentenceWords.length < 2) return 1.0;
    let totalAlignment = 0;
    let count = 0;

    // Optimization: Evaluate contextual alignment using a localized sliding window
    // to prevent O(N^2) lockup on massive inputs without resorting to blind striding
    const limit = Math.min(sentenceWords.length, 30);
    const windowStep = sentenceWords.length > limit ? Math.floor(sentenceWords.length / limit) : 1;
    
    for (let i = 0; i < sentenceWords.length; i += windowStep) {
      if (count >= limit) break;
      const word = sentenceWords[i];
      if (typeof word === "string" && word.length <= 1) continue;
      const wordId = typeof word === "string" ? Sys.hash(word) : word;
      // Pass a local context window (e.g., +/- 16 words) to prevent O(N^2) explosion on massive documents
      const start = Math.max(0, i - 16);
      const end = Math.min(sentenceWords.length, i + 16);
      const localContext = sentenceWords.slice(start, end);
      const align = this.evaluateContextualAlignment(wordId, localContext, graphManager);
      totalAlignment += align;
      count++;
    }

    return count > 0 ? totalAlignment / count : 0.0;
  }

  /**
   * Performs complete Bitwise Venn Set-Theoretic Decomposition between two Hyperdimensional Semantic Clouds
   * (e.g., Local Context Cloud SDR vs Global Mind Memory SDR).
   * Executes via native 64-bit SWAR / Bitwise SIMD operations in sub-nanosecond clock cycles.
   *
   * @param {SDR} sdrA Primary SDR (e.g., Local Ingested Context Cloud)
   * @param {SDR} sdrB Secondary SDR (e.g., Global Mind / Long-Term Memory Cloud)
   * @returns {Object} Complete Venn Decomposition containing bitmask SDRs and structural metrics:
   *   - intersection (A ∩ B): Grounded Shared Semantic Core
   *   - localNovelty (A \ B): Ingested Contextual Novelty / Unseen Nuance
   *   - mindExpectation (B \ A): Prior Knowledge Bias / Latent Memory Expectation
   *   - symmetricDivergence (A ⊕ B): Cognitive Entropy / Epistemic Divergence Boundary
   *   - union (A ∪ B): Unified Superposed Cognitive Space
   *   - metrics: bit counts, overlap ratios, Jaccard similarity, and information gain.
   */
  static performVennDecomposition(sdrA, sdrB) {
    const intersection = SDR.acquire();
    const localNovelty = SDR.acquire();
    const mindExpectation = SDR.acquire();
    const symmetricDivergence = SDR.acquire();
    const union = SDR.acquire();

    let countA = 0;
    let countB = 0;
    let countIntersect = 0;
    let countLocalNovelty = 0;
    let countMindExpectation = 0;
    let countSymDiff = 0;
    let countUnion = 0;

    // Execute Native 32-bit SWAR Operations across 8 Uint32 words (256 bits)
    for (let w = 0; w < 8; w++) {
      const a = sdrA.b[w];
      const b = sdrB.b[w];

      const inter = a & b;
      const aOnly = a & ~b;
      const bOnly = b & ~a;
      const symDiff = a ^ b;
      const u = a | b;

      intersection.b[w] = inter >>> 0;
      localNovelty.b[w] = aOnly >>> 0;
      mindExpectation.b[w] = bOnly >>> 0;
      symmetricDivergence.b[w] = symDiff >>> 0;
      union.b[w] = u >>> 0;
    }

    const vP = Bitwise.vectorPopcounts256(sdrA.b, 0, sdrB.b, 0);
    countA = vP.popA;
    countB = vP.popB;
    countIntersect = vP.intersect;
    countUnion = vP.union;
    countSymDiff = vP.ham;
    countLocalNovelty = Bitwise.popcount256(localNovelty.b, 0);
    countMindExpectation = Bitwise.popcount256(mindExpectation.b, 0);

    const jaccard = countUnion > 0 ? countIntersect / countUnion : 0.0;
    const noveltyRatio = countA > 0 ? countLocalNovelty / countA : 0.0;
    const groundingRatio = countA > 0 ? countIntersect / countA : 0.0;

    return {
      intersection,
      localNovelty,
      mindExpectation,
      symmetricDivergence,
      union,
      metrics: {
        countA,
        countB,
        countIntersect,
        countLocalNovelty,
        countMindExpectation,
        countSymDiff,
        countUnion,
        jaccard,
        noveltyRatio,
        groundingRatio
      }
    };
  }

  /**
   * Asynchronously builds and synthesizes a high-capacity Macro Semantic Cloud for large multi-page documents
   * (e.g., thousands of words/tokens). Uses chunked sliding-window superposition, non-blocking asynchronous yielding,
   * sparsification guards, and bitwise SWAR operations to process massive contexts without CPU stalls.
   *
   * @param {Array<string>} tokens Document word tokens
   * @param {Object} graphManager Knowledge graph manager
   * @param {Object} options Configuration parameters (chunkSize, overlap, batchTokens, onProgress)
   * @returns {Promise<Object>} Macro Document Cloud containing macroSDR, chunkSDRs, salientSDR, and metrics
   */
  static async buildLargeDocumentCloudAsync(tokens, graphManager, options = {}) {
    const chunkSize = options.chunkSize || 64;
    const overlap = options.overlap || 16;
    const batchTokens = options.batchTokens || 256;
    const onProgress = options.onProgress || null;

    const validTokens = tokens.filter(t => typeof t === "string" && t.length > 2);
    const chunkSDRs = [];
    const step = chunkSize - overlap > 0 ? chunkSize - overlap : chunkSize;

    let processedCount = 0;
    let lastYieldedCount = 0;

    for (let i = 0; i < validTokens.length; i += step) {
      const chunk = validTokens.slice(i, i + chunkSize);
      if (chunk.length === 0) continue;

      const chunkSDR = this.buildSentenceCloud(null, chunk, graphManager);
      chunkSDRs.push({
        startIndex: i,
        endIndex: i + chunk.length,
        sdr: chunkSDR
      });

      processedCount += chunk.length;

      // Yield CPU thread asynchronously to ensure 60fps UI responsiveness
      if (processedCount - lastYieldedCount >= batchTokens) {
        lastYieldedCount = processedCount;
        if (onProgress) {
          onProgress(Math.min(1.0, processedCount / validTokens.length));
        }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }

    // Extract Macro-Document SDR via superposed sparsification across all chunk SDRs
    const rawSDRs = chunkSDRs.map(c => c.sdr);
    const macroSDR = rawSDRs.length > 0 ? SDR.superposeSparsify(rawSDRs, 32) : SDR.acquire();

    // Compute Salient Core SDR via bitwise intersection (AND) across top distinct chunk SDRs
    const salientSDR = SDR.acquire();
    if (rawSDRs.length >= 2) {
      for (let w = 0; w < 8; w++) {
        let bitIntersection = rawSDRs[0].b[w];
        for (let k = 1; k < Math.min(8, rawSDRs.length); k++) {
          bitIntersection &= rawSDRs[k].b[w];
        }
        salientSDR.b[w] = bitIntersection >>> 0;
      }
    } else if (rawSDRs.length === 1) {
      for (let w = 0; w < 8; w++) {
        salientSDR.b[w] = rawSDRs[0].b[w];
      }
    }

    if (onProgress) onProgress(1.0);

    return {
      macroSDR,
      salientSDR,
      chunkSDRs,
      totalTokens: validTokens.length,
      totalChunks: chunkSDRs.length,
      
      /**
       * Safely reclaims memory resources allocated for chunk SDRs
       */
      release() {
        SDR.release(macroSDR);
        SDR.release(salientSDR);
        for (const c of chunkSDRs) {
          SDR.release(c.sdr);
        }
      }
    };
  }

  /**
   * Scans a large document semantic cloud instantly using native bitwise bitmasks (64-bit SWAR).
   * Identifies salient chunks that intersect with a query or memory SDR in microsecond CPU time.
   *
   * @param {Object} documentCloud Macro Document Cloud object from buildLargeDocumentCloudAsync
   * @param {SDR} querySDR Query or memory context SDR
   * @param {number} topK Number of top matching chunks to return (default 3)
   * @returns {Array<Object>} Top matching chunks with cosine overlap and bitwise intersection metrics
   */
  static findSalientChunksByBitmask(documentCloud, querySDR, topK = 3) {
    if (!documentCloud || !documentCloud.chunkSDRs || !querySDR) return [];

    const scoredChunks = [];

    for (let idx = 0; idx < documentCloud.chunkSDRs.length; idx++) {
      const chunkObj = documentCloud.chunkSDRs[idx];
      const chunkSDR = chunkObj.sdr;

      // Native 256-bit SWAR bitwise intersection AND bitmask
      const intersectCount = Bitwise.popcount256And(chunkSDR.b, 0, querySDR.b, 0);

      const sim = chunkSDR.hybridSimilarity(querySDR);

      scoredChunks.push({
        chunkIndex: idx,
        startIndex: chunkObj.startIndex,
        endIndex: chunkObj.endIndex,
        chunkSDR,
        cosineSimilarity: sim,
        intersectBits: intersectCount
      });
    }

    return Sys.findTopK(scoredChunks, topK, chunk => chunk.intersectBits * 0.6 + chunk.cosineSimilarity * 0.4);
  }

  /**
   * Progressive Hierarchical Narrowing:
   * Expands a wide-scope semantic cloud (hypothesis generation / lateral search across L0-L3),
   * then progressively funnels and narrows down candidate concepts using bitwise logical constraints,
   * inhibitory filters, and multi-tier convergence stages (L3 Domain -> L2 Root -> L1 Octet -> L0 Concept).
   *
   * @param {Array<string|number|SDR>} seeds Initial cue words, IDs, or SDRs
   * @param {Object} graphManager Knowledge graph manager
   * @param {Object} [constraints={}] Logical bitwise constraints and options
   * @param {SDR} [constraints.positiveSDR] Required bitwise features / goal vector
   * @param {SDR} [constraints.negativeSDR] Inhibitory / failure / taboo bitwise vector
   * @param {number} [constraints.minBelief=0.1] Minimum belief threshold for candidate retention
   * @param {number} [constraints.topK=5] Final candidate count
   * @param {number} [constraints.wideScopeLayers=2] Expansion depth for wide cloud
   * @returns {Object} Narrowing results containing convergedCandidates, macroCloudSDR, and stageMetrics
   */
  static hierarchicalNarrowing(seeds, graphManager, constraints = {}) {
    const topK = constraints.topK || 5;
    const wideScopeLayers = Math.min(3, constraints.wideScopeLayers || 2);
    const minBelief = constraints.minBelief !== undefined ? constraints.minBelief : 0.1;
    const positiveSDR = constraints.positiveSDR || null;
    const negativeSDR = constraints.negativeSDR || null;

    const stageMetrics = {
      initialSeeds: 0,
      wideCount: 0,
      constrainedCount: 0,
      funneledCount: 0,
      convergedCount: 0
    };

    if (!seeds || seeds.length === 0 || !graphManager || !graphManager.nodes) {
      return {
        convergedCandidates: [],
        macroCloudSDR: SDR.acquire(),
        stageMetrics
      };
    }

    const candidateMap = new Map();
    const seedSDRs = [];
    const tempAllocatedSDRs = [];

    // --- STAGE 1: Wide-Scope Hypothesis Cloud Expansion ---
    for (const seed of seeds) {
      stageMetrics.initialSeeds++;
      let seedId = null;
      let seedSDR = null;

      if (typeof seed === "string") {
        seedId = Sys.hash(seed.toLowerCase());
        const node = graphManager.nodes.get(seedId);
        if (node && node.sdr) {
          seedSDR = node.sdr;
          candidateMap.set(seedId, node);
        } else {
          seedSDR = SDR.simHash(seed);
          tempAllocatedSDRs.push(seedSDR);
        }
      } else if (typeof seed === "number") {
        seedId = seed;
        const node = graphManager.nodes.get(seedId);
        if (node && node.sdr) {
          seedSDR = node.sdr;
          candidateMap.set(seedId, node);
        }
      } else if (seed && seed.b) {
        seedSDR = seed;
      }

      if (seedSDR) {
        seedSDRs.push(seedSDR);
      }

      // Expand wide neighborhood if node exists
      if (seedId !== null && graphManager.nodes.has(seedId)) {
        const cloud = this.buildCloudForNode(seedId, graphManager, wideScopeLayers);
        for (const layer of cloud.layers) {
          for (const nId of layer.nodes) {
            const node = graphManager.nodes.get(nId);
            if (node && node.sdr) {
              candidateMap.set(nId, node);
            }
          }
          if (layer.sdr) SDR.release(layer.sdr);
        }
        if (cloud.superposedSDR) SDR.release(cloud.superposedSDR);
      }
    }

    // If graph is sparse, also pull reciprocal neighbors via LSH if available
    if (candidateMap.size < 16 && seedSDRs.length > 0 && graphManager.bitIntel?.lsh) {
      for (const sdr of seedSDRs) {
        const lshHits = graphManager.bitIntel.lsh.query(sdr, 12);
        for (const hitId of lshHits) {
          const node = graphManager.nodes.get(hitId);
          if (node && node.sdr) candidateMap.set(hitId, node);
        }
      }
    }

    stageMetrics.wideCount = candidateMap.size;

    // Build unified macro cloud SDR across candidates
    const allCandidateSDRs = [];
    for (const node of candidateMap.values()) {
      if (node && node.sdr) allCandidateSDRs.push(node.sdr);
    }
    const macroCloudSDR = allCandidateSDRs.length > 0 ? SDR.superposeSparsify(allCandidateSDRs, 32) : SDR.acquire();

    // --- STAGE 2: Logical & Bitwise Constraint Masking ---
    const constrainedCandidates = [];
    const negThreshold = 0.65;

    for (const [id, node] of candidateMap) {
      if ((node.blf || 0.5) < minBelief) continue;

      if (negativeSDR) {
        const negOverlap = node.sdr.hybridSimilarity(negativeSDR);
        if (negOverlap > negThreshold) continue; // Inhibit taboo/failure features
      }

      if (positiveSDR) {
        const posOverlap = node.sdr.hybridSimilarity(positiveSDR);
        if (posOverlap < 0.05) continue; // Must exhibit at least minimal goal alignment
      }

      constrainedCandidates.push(node);
    }

    stageMetrics.constrainedCount = constrainedCandidates.length;

    // --- STAGE 3: Multi-Tier Hierarchical Funneling (L3/L2 -> L1 -> L0) ---
    // Balance representation across hierarchy levels to preserve both overarching context and atomic specificity
    const tierBuckets = { l0: [], l1: [], l2: [], l3: [] };
    for (const node of constrainedCandidates) {
      const lvl = node.level !== undefined ? node.level : (node.lbl?.startsWith("octet_forest:") ? 2 : (node.oIds?.length >= 3 ? 1 : 0));
      if (lvl === 0) tierBuckets.l0.push(node);
      else if (lvl === 1) tierBuckets.l1.push(node);
      else if (lvl === 2) tierBuckets.l2.push(node);
      else tierBuckets.l3.push(node);
    }

    const funneled = [
      ...tierBuckets.l3.slice(0, 4),
      ...tierBuckets.l2.slice(0, 8),
      ...tierBuckets.l1.slice(0, 16),
      ...tierBuckets.l0.slice(0, 24)
    ];

    stageMetrics.funneledCount = funneled.length;

    // --- STAGE 4: Precision Resonance & Convergence Ranking ---
    const scoredResults = [];
    const evalTarget = positiveSDR || macroCloudSDR;

    for (const node of funneled) {
      const cosSim = node.sdr.hybridSimilarity(evalTarget);
      let resScore = 0;
      if (Bitwise.bitwiseResonance) {
        resScore = Bitwise.bitwiseResonance(node.sdr.b, evalTarget.b);
      }

      const blfWeight = node.blf || 0.5;
      const totalScore = cosSim * 0.5 + resScore * 0.3 + blfWeight * 0.2;

      scoredResults.push({
        id: node.id,
        lbl: node.lbl || "",
        node,
        score: totalScore,
        cosineSimilarity: cosSim,
        resonance: resScore,
        belief: blfWeight,
        level: node.level !== undefined ? node.level : 0
      });
    }

    scoredResults.sort((a, b) => b.score - a.score);
    const convergedCandidates = scoredResults.slice(0, topK);
    stageMetrics.convergedCount = convergedCandidates.length;

    // Safe release of temporary allocated SDRs
    for (const s of tempAllocatedSDRs) {
      SDR.release(s);
    }

    return {
      convergedCandidates,
      macroCloudSDR,
      stageMetrics
    };
  }

  /**
   * Computes the Fréchet / Karcher Mean Centroid and Manifold Dispersion across a collection of SDRs:
   * 1. Centroid: Element-wise majority bit voting across all SDR registers
   * 2. Dispersion (Angular Variance): Average geodesic / angular distance from centroid
   * 3. Information Entropy: Bit-level Shannon entropy across bit positions
   * @param {SDR[]} sdrList
   * @returns {{ centroid: SDR, dispersion: number, bitEntropy: number, sampleCount: number }}
   */
  static computeSemanticCentroidAndDispersion(sdrList) {
    if (!sdrList || sdrList.length === 0) {
      return { centroid: SDR.acquire(), dispersion: 0, bitEntropy: 0, sampleCount: 0 };
    }

    const n = sdrList.length;
    if (!this._bitCountsBuf) this._bitCountsBuf = new Uint32Array(256);
    const bitCounts = this._bitCountsBuf;
    bitCounts.fill(0);
    
    Bitwise.populationHistogram(sdrList, bitCounts);

    // Centroid construction via majority voting (threshold = n / 2)
    const centroid = SDR.acquire();
    const threshold = Math.max(1, Math.floor(n / 2));
    let totalEntropy = 0;

    for (let w = 0; w < 8; w++) {
      let wordVal = 0;
      for (let b = 0; b < 32; b++) {
        const bitIdx = w * 32 + b;
        const count = bitCounts[bitIdx];
        if (count >= threshold) {
          wordVal |= (1 << b);
        }

        // Bitwise Shannon entropy: H(p) = -p*log2(p) - (1-p)*log2(1-p)
        const p = count / n;
        if (p > 1e-5 && p < (1.0 - 1e-5)) {
          totalEntropy -= (p * Math.log2(p) + (1.0 - p) * Math.log2(1.0 - p));
        }
      }
      centroid.b[w] = wordVal >>> 0;
    }

    const avgBitEntropy = totalEntropy / 256.0;

    // Angular dispersion: mean (1.0 - cosineSimilarity) to centroid
    let totalDist = 0;
    for (const sdr of sdrList) {
      const sim = centroid.hybridSimilarity(sdr);
      totalDist += (1.0 - sim);
    }
    const dispersion = totalDist / n;

    return {
      centroid,
      dispersion,
      bitEntropy: avgBitEntropy,
      sampleCount: n
    };
  }

  /**
   * Fast K-Means Clustering natively in Hyperdimensional Bitwise Space:
   * Partitions a list of SDRs into K coherent semantic thematic clusters using
   * Cosine/Poincaré hybrid distance and majority bitwise centroid updates.
   * @param {SDR[]} sdrList
   * @param {number} k Number of clusters (default 3)
   * @param {number} maxIterations Maximum EM iterations (default 8)
   * @returns {{ clusters: Array<{ centroid: SDR, members: SDR[], size: number, dispersion: number }>, daviesBouldinIndex: number }}
   */
  static clusterSemanticClouds(sdrList, k = 3, maxIterations = 8) {
    if (!sdrList || sdrList.length === 0) {
      return { clusters: [], daviesBouldinIndex: 0 };
    }

    const effectiveK = Math.min(k, sdrList.length);
    if (effectiveK <= 1) {
      const single = this.computeSemanticCentroidAndDispersion(sdrList);
      return {
        clusters: [{ centroid: single.centroid, members: sdrList, size: sdrList.length, dispersion: single.dispersion }],
        daviesBouldinIndex: 0
      };
    }

    // Step 1: K-Means++ initialization for initial centroids
    const centroids = [sdrList[0].clone()];
    while (centroids.length < effectiveK) {
      let bestDist = -1;
      let bestCand = null;

      for (const sdr of sdrList) {
        let minDistToCentroid = Infinity;
        for (const c of centroids) {
          const d = 1.0 - c.hybridSimilarity(sdr);
          if (d < minDistToCentroid) minDistToCentroid = d;
        }
        if (minDistToCentroid > bestDist) {
          bestDist = minDistToCentroid;
          bestCand = sdr;
        }
      }

      centroids.push(bestCand ? bestCand.clone() : sdrList[centroids.length].clone());
    }

    const assignments = new Int32Array(sdrList.length).fill(-1);

    // Step 2: Lloyd's Algorithm Iterations
    for (let iter = 0; iter < maxIterations; iter++) {
      let changed = false;

      // Assignment step
      for (let i = 0; i < sdrList.length; i++) {
        const sdr = sdrList[i];
        let bestC = 0;
        let maxSim = -Infinity;

        for (let c = 0; c < effectiveK; c++) {
          const sim = centroids[c].hybridSimilarity(sdr);
          if (sim > maxSim) {
            maxSim = sim;
            bestC = c;
          }
        }

        if (assignments[i] !== bestC) {
          assignments[i] = bestC;
          changed = true;
        }
      }

      if (!changed && iter > 0) break;

      // Update step
      for (let c = 0; c < effectiveK; c++) {
        const clusterMembers = [];
        for (let i = 0; i < sdrList.length; i++) {
          if (assignments[i] === c) clusterMembers.push(sdrList[i]);
        }

        if (clusterMembers.length > 0) {
          const newStats = this.computeSemanticCentroidAndDispersion(clusterMembers);
          centroids[c].copyFrom(newStats.centroid);
          SDR.release(newStats.centroid);
        }
      }
    }

    // Step 3: Build final cluster result structures and evaluate Davies-Bouldin index
    const resultClusters = [];
    for (let c = 0; c < effectiveK; c++) {
      const members = [];
      for (let i = 0; i < sdrList.length; i++) {
        if (assignments[i] === c) members.push(sdrList[i]);
      }
      const stats = this.computeSemanticCentroidAndDispersion(members);
      resultClusters.push({
        centroid: centroids[c],
        members,
        size: members.length,
        dispersion: stats.dispersion
      });
      SDR.release(stats.centroid);
    }

    // Davies-Bouldin Index: DB = (1/k) * sum_i max_{j != i} ( (s_i + s_j) / d(c_i, c_j) )
    let dbSum = 0;
    for (let i = 0; i < effectiveK; i++) {
      let maxRatio = 0;
      for (let j = 0; j < effectiveK; j++) {
        if (i !== j) {
          const centroidDist = Math.max(1e-4, 1.0 - resultClusters[i].centroid.hybridSimilarity(resultClusters[j].centroid));
          const ratio = (resultClusters[i].dispersion + resultClusters[j].dispersion) / centroidDist;
          if (ratio > maxRatio) maxRatio = ratio;
        }
      }
      dbSum += maxRatio;
    }
    const daviesBouldinIndex = dbSum / effectiveK;

    return {
      clusters: resultClusters,
      daviesBouldinIndex
    };
  }

  static _getCandidateSDR(text) {
    if (!this._candidateSDRCache) {
      this._candidateSDRCache = new Map();
    }
    let cached = this._candidateSDRCache.get(text);
    if (!cached) {
      cached = SDR.simHash(text);
      this._candidateSDRCache.set(text, cached);
    }
    return cached;
  }

  /**
   * Distills functional grammatical clouds (verbs, adjectives, objects, prepositions, contexts, connectives)
   * around a target concept using hyperdimensional semantic expansion, graph topology, and POS mapping.
   * @param {string|number} seed Concept string or node ID
   * @param {Object} graphManager Knowledge graph manager
   * @param {Object} [options]
   * @returns {Object} { subject, adjectives, verbs, objects, prepositions, contexts, connectives, relatedConcepts }
   */
  static distillGrammaticalClouds(seed, graphManager, options = {}) {
    let subjectStr = typeof seed === "string" ? seed.trim() : "";
    let nodeId = typeof seed === "number" ? seed : Sys.hash(subjectStr.toLowerCase());
    let node = graphManager && graphManager.nodes ? graphManager.nodes.get(nodeId) : null;
    if (!node && typeof seed === "string" && subjectStr.length > 4 && subjectStr.toLowerCase().endsWith("s") && graphManager && graphManager.nodes) {
      const singularId = Sys.hash(subjectStr.toLowerCase().slice(0, -1));
      const singularNode = graphManager.nodes.get(singularId);
      if (singularNode) node = singularNode;
    }

    if (!subjectStr && node && node.lbl) {
      subjectStr = node.lbl;
    }
    if (!subjectStr) {
      subjectStr = "concept";
    }

    const seedSDR = node && node.sdr ? node.sdr : SDR.simHash(subjectStr);
    const isDynamicSDR = !(node && node.sdr);

    const result = {
      subject: subjectStr,
      adjectives: [],
      adverbs: [],
      verbs: [],
      objects: [],
      prepositions: [],
      contexts: [],
      connectives: [],
      coreNouns: [],
      relatedConcepts: []
    };

    const nonSubstantiveNeighborStop = new Set([
      "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
      "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
      "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand", "million", "billion",
      "happens", "happen", "happened", "happening", "occurs", "occur", "occurred", "exists", "exist",
      "becomes", "become", "seems", "seem", "appears", "appear",
      "slight", "minor", "major", "high", "low", "large", "small", "strong", "weak", "fast", "slow",
      "broad", "narrow", "deep", "shallow", "raw", "pure", "exact", "full", "empty", "partial", "total", "equal", "unequal",
      "immoral", "abominable", "awful", "deplorable", "evil", "miserable", "reprehensible", "vile", "wicked",
      "nefarious", "atrocious", "heinous", "despicable", "profligate", "degraded", "degenerate", "sordid", "sinister",
      "horrible", "foul", "nasty", "lousy", "obscene", "bawdy", "profane", "wishy-washy", "namby-pamby",
      "wimpy", "wimpish", "shoddy", "puny", "spineless", "nerveless", "adynamic", "asthenic", "impotent",
      "enfeeble", "debilitate", "debilitated", "sap", "enervate", "enervated", "feeble", "dastard", "dastardly",
      "craven", "poltroon", "pusillanimous",
      "paltry", "meager", "scant", "teensy", "petite", "minuscule", "microscopic", "pocket", "slender",
      "frail", "flimsy", "decrepit", "diminutive", "infinitesimal",
      "mortal", "immortal", "yolo", "fomo", "tbh", "imo",
      "express", "expresses", "expressed", "expressing", "mention", "mentions", "mentioned",
      "note", "notes", "noted", "noting", "describe", "describes", "described",
      "clarify", "clarifies", "clarified", "reflect", "reflects", "reflected", "convey", "conveys", "conveyed",
      "league", "pace", "club", "troupe", "biz", "hon", "seance", "townhall", "fellowship",
      "comradeship", "guild", "lodge", "gild", "parliamentary", "conspire",
      "substantiate", "accelerate", "decelerate", "corroborate", "expedite", "hasten", "quicken", "propel",
      "stimulate", "authenticate", "ratify", "certify", "galvanize", "promulgate", "disseminate",
      "articulate", "verbalize", "utter", "converse", "discern", "scrutinize", "amalgamate", "transact",
      "metamorphose", "transmute", "reorganize", "restructure", "transfigure", "disassemble", "dismantle",
      "dissect", "decompose", "delineate", "originate", "fabricate", "devise", "annihilate", "demolish",
      "eradicate", "obliterate", "extinguish", "raze", "nullify", "quash", "interrogate", "refute",
      "disprove", "rebut", "invalidate", "gainsay", "repudiate", "debunk", "confute", "arbitrate",
      "mediate", "retard", "curtail", "fortify", "reinforce", "buttress", "toughen", "bolster",
      "stiffen", "potentiate", "attenuate", "undermine", "subvert", "impair", "coalesce", "federate",
      "conjoin", "streamline", "maximize", "calibrate", "maneuver", "verify", "validate", "confirm",
      "endorse", "vouch", "synthesize", "integrate", "consolidate", "harmonize", "investigate",
      "evaluate", "analyze", "explore", "reconcile", "transform", "optimize", "enhance",
      "unify", "review", "examine", "mitigate", "stabilize", "compress", "refine", "recombine", "perturb", "generalize",
      "evolve", "evolves", "evolved", "evolving", "emerge", "emerges", "emerged", "emerging",
      "eliminate", "eliminates", "eliminated", "preserve", "preserves", "preserved",
      "reduce", "reduces", "reduced", "adapt", "adapts", "adapted", "confirm", "confirms", "confirmed",
      "notice", "notices", "noticed",
      "dawdling", "sluggish", "tardily", "dilatory", "laggard", "slothful", "plodding", "ho-hum", "irksome",
      "atrium", "courtyard", "motel", "woo", "solicit", "porch", "patio", "bedroom", "backyard",
      "vestibule", "foyer", "rotunda", "corridor", "hallway", "clerestory", "portico", "veranda",
      "pergola", "balustrade", "colonnade", "pilaster", "entablature", "cornice", "fenestration",
      "facade", "façade", "parapet", "gable", "dormer", "gazebo", "alcove", "mezzanine", "breezeway",
      "buckler", "breastplate", "overcoat", "masquerade", "vizard", "mascara",
      "ventricle", "auricle", "aorta", "sternum", "femur", "thorax", "cranium", "pelvis",
      "esophagus", "trachea", "duodenum", "pancreas", "clavicle", "scapula", "patella",
      "mixolydian", "dorian", "phrygian", "lydian", "ionian", "aeolian", "locrian",
      "boiling", "baking", "frying", "simmering", "roasting", "braising", "steaming", "poaching", "grilling", "broiling", "sauteing", "marinating", "kneading", "whisking",
      "arpeggio", "staccato", "legato", "pizzicato", "crescendo", "diminuendo", "rubato", "vibrato", "tremolo", "ostinato", "solfege",
      "wainscot", "transom", "lintel", "spandrel", "waistcoat", "corset", "bodice", "bonnet", "petticoat", "cravat", "doublet", "pantaloons",
      "pistil", "stamen", "sepal", "rhizome", "petiole", "stalactite", "stalagmite",
      "wiredtiger", "innodb", "rocksdb", "badgerdb",
      "minus", "plus", "equals", "versus", "vla", "academy", "conservatory", "seminary", "monastery", "convent", "abbey",
      "regarding", "concerning", "including", "excluding", "following", "according", "pending",
      "considering", "assuming", "provided", "besides", "despite", "unlike", "towards", "toward",
      "within", "without", "beyond", "among", "amongst", "against", "through", "throughout",
      "alongside", "beside", "between", "beneath", "underneath", "aboard", "amid", "amidst",
      "atop", "onto", "upon", "via", "wherein", "whereby", "thereby", "thereof", "therein",
      "thereto", "hereby", "herein", "hereof", "about", "across", "after", "before", "behind",
      "below", "around", "during", "except", "since", "until",
      "accomplish", "accomplishes", "accomplished", "establish", "establishes", "established",
      "diminish", "diminishes", "diminished", "distinguish", "distinguishes", "distinguished",
      "relinquish", "relinquishes", "abolish", "abolishes", "achieve", "achieves", "achieved",
      "attain", "attains", "attained", "acquire", "acquires", "acquired", "obtain", "obtains", "obtained",
      "maintain", "maintains", "maintained", "retain", "retains", "retained", "sustain", "sustains", "sustained",
      "implement", "implements", "implemented", "complement", "complements", "supplement", "supplements",
      "augment", "augments", "augmented", "produce", "produces", "produced", "induce", "induces", "induced",
      "deduce", "deduces", "deduced", "conduce", "introduce", "introduces", "reproduce", "reproduces",
      "transmit", "transmits", "permit", "permits", "admit", "admits", "submit", "submits", "commit", "commits",
      "invert", "inverts", "revert", "reverts", "divert", "diverts", "convert", "converts",
      "assert", "asserts", "exert", "exerts", "depend", "depends", "extend", "extends",
      "intend", "intends", "contend", "contends", "defend", "defends", "transcend", "transcends",
      "comprehend", "comprehends", "evaluate", "evaluates", "evaluated", "calculate", "calculates", "calculated",
      "formulate", "formulates", "formulated", "regulate", "regulates", "regulated",
      "modulate", "modulates", "modulated", "coordinate", "coordinates", "coordinated",
      "construct", "constructs", "constructed", "determine", "determines", "determined",
      "constrain", "constrains", "constrained", "reinforce", "reinforces", "reinforced",
      "stabilizes", "stabilized",
      "determinative", "indicative", "illustrative", "representative", "conducive",
      "contiguous", "pertinent", "contingent", "dependent", "inherent", "intrinsic",
      "extrinsic", "requisite", "mandatory", "obligatory", "arbitrary", "spurious",
      "superfluous", "tentative", "provisional", "decisive", "conclusive", "definitive",
      "prescriptive", "normative", "affirmative", "comparative", "quantitative", "qualitative",
      "ecmwf", "noaa", "ipcc", "nwp", "wmo", "ukmo", "ncep", "gfs", "hrrr", "cmip",
      "nasa", "cern", "darpa", "ieee", "ansi", "iso", "rfc", "http", "https", "json",
      "yaml", "html", "xml", "grpc", "cuda", "simd", "avx", "posix", "utf", "ascii",
      "sql", "api", "sdk", "cli", "gui", "url", "uri", "tcp", "udp", "dns", "ssh",
      "tls", "ssl", "gpu", "cpu", "tpu", "npu", "ram", "rom", "ssd", "hdd", "var", "4dvar",
      "fulfill", "fulfills", "fulfilled", "fulfilling", "fulfil", "fulfils", "unfulfilled",
      "assess", "assesses", "assessed", "assessing",
      "obey", "obeys", "obeyed", "disobey", "disobeys", "comply", "complies", "complied", "complying",
      "execute", "executes", "executed", "enact", "enacts", "enacted", "conduct", "prosecute",
      "pander", "heed", "heeds", "acquiesce", "acquiesces", "assent", "assents", "accede", "accedes",
      "adhere", "adheres", "measuring", "evaluating", "achieving", "applying", "pursuing",
      "classify", "classifies", "classified", "specify", "specifies", "specified",
      "represent", "represents", "represented", "realize", "realizes", "realized",
      "interact", "interacts", "interacted",
      "internal", "external", "reciprocal", "interconnected", "uncalibrated", "sampled",
      "biased", "unbiased", "compliant", "compatible", "observable", "controllable",
      "pitch-black", "modify", "modifies", "modified", "modifying",
      "socrates", "plato", "aristotle", "sheldon", "allah",
      "fermi", "kepler", "hubble", "chandra", "tisagenlecleucel", "axicabtagene", "scfv",
      "amoc", "aabw", "enso", "mjo", "nao", "pdo", "amo",
      "daft", "gigantic", "oversized", "regard", "regards", "talk", "talks",
      "merge", "merges", "merged", "merging", "combine", "combines", "combined", "combining",
      "split", "splits", "align", "aligns", "aligned", "couple", "couples", "coupled", "route", "routes",
      "modest", "immodest", "felicitous", "infelicitous", "benign", "apt", "keen", "lucid", "vivid",
      "anima", "animus", "blizzard", "router", "gentleness", "devsecops", "mlops", "aiops", "sysops", "finops",
      "cicd", "kubernetes", "terraform", "ansible", "jenkins", "hurricane", "tornado", "cyclone", "monsoon",
      "thunderstorm", "modem", "firewall", "subnet", "vlan", "chakra", "karma", "nirvana", "timidity", "shyness",
      "mycorrhiza", "mycorrhizal", "synteny", "syntenic", "acoustics", "acoustic",
      "xylem", "phloem", "chloroplast", "mitochondria", "mitochondrial", "ribosome", "ribosomal",
      "allele", "allelic", "operon", "intron", "exon", "codon", "plasmid", "transposon",
      "meiosis", "mitosis", "gamete", "zygote", "embryo", "placenta", "spore", "hypha", "hyphae",
      "mycelium", "lichen", "bryophyte", "fern", "angiosperm", "gymnosperm", "cotyledon", "endosperm",
      "phylogeny", "phylogenetic", "clade", "cladistics", "taxon", "speciation", "symbiont",
      "epiphyte", "saprophyte", "estuary", "tundra", "savanna", "permafrost", "moraine", "subduction",
      "magma", "basalt", "granite", "igneous", "sedimentary", "metamorphic",
      "phonon", "magnon", "polariton", "exciton", "quark", "gluon", "muon", "neutrino", "tachyon",
      "tokamak", "stellarator", "perihelion", "aphelion", "photosphere", "chromosphere",
      "sonoluminescence", "timbre", "reverberation", "echolocation", "chlorophyll", "photosynthesis",
      "cytoplasm", "flagellum", "vacuole", "lysosome", "centrosome", "histone", "haplotype",
      "sham", "pretender", "charlatan", "impostor", "imposter", "quack", "humbug", "phoney", "phony",
      "bogus", "counterfeit", "postiche", "fudge", "discharge", "wangle", "make-believe",
      "recreant", "gutless", "fainthearted", "cringing", "timorous", "skittish",
      "agree", "agrees", "agreed", "agreeing", "disagree", "disagrees", "disagreed", "disagreeing",
      "react", "reacts", "reacted", "reacting", "respond", "responds", "responded", "responding",
      "decide", "decides", "decided", "deciding", "assume", "assumes", "assumed", "assuming",
      "believe", "believes", "believed", "believing", "conclude", "concludes", "concluded", "concluding",
      "times", "bpe", "generics", "unpicturesque", "unworthy", "garda", "patrolman", "munition", "ammunition", "batten"
    ]);
    const vagueStandaloneWords = new Set([
      "core", "input", "output", "item", "items", "thing", "things", "stuff", "aspect", "aspects",
      "facet", "facets", "part", "parts", "way", "ways", "means", "concept", "concepts",
      "query", "queries", "link", "links", "node", "nodes", "token", "tokens", "word", "words",
      "idea", "ideas", "topic", "topics", "fact", "facts", "info", "detail", "details",
      "object", "objects", "entity", "entities", "element", "elements", "context", "domain",
      "schema", "schemas", "parameter", "parameters", "invariant", "invariants", "boundary", "boundaries",
      "variable", "variables", "pattern", "patterns"
    ]);
    const allowedCognitiveAcronyms = new Set(["sdr", "ctm", "tvm", "smf", "lfm", "pcm", "mmd", "ode", "lsh", "hnsw", "bft", "gmm", "rl", "ai", "kg"]);
    const isOpaqueAcronymPart = (w) => {
      if (allowedCognitiveAcronyms.has(w)) return false;
      if (/^[a-z]{3,8}$/.test(w)) {
        if (!/[aeiouy]/.test(w)) return true;
        if (/[bcdfghjklmnpqrstvwxz]{4,}/.test(w) && !/(?:ths|thms|ghts|ngths|ncts|rlds|rpts|strength)/.test(w)) {
          return true;
        }
      }
      return false;
    };
    const isCleanDomainToken = (lbl, tokenOpts = {}) => {
      if (!lbl || typeof lbl !== "string") return false;
      const tr = lbl.trim();
      if (tr.length < 3) return false;
      if (/^\d+(?:\.\d+)?$/.test(tr)) return false;
      if (/_/.test(tr)) return false;
      if (/^(?:ii|iii|iv|vi|vii|viii|ix|xi|xii)$/i.test(tr)) return false;
      if (/^(?:sentence:|flywheel_|meta_domain|invariant_l|octet_forest|macro_rl|hash_|concept\s*\(|file:|tool:|affordance:)/i.test(tr)) return false;
      const allowActionPhrase = Boolean(tokenOpts.allowActionPhrase);
      const lowTr = tr.toLowerCase();
      if (nonSubstantiveNeighborStop.has(lowTr) || vagueStandaloneWords.has(lowTr)) return false;
      if (Sys.isUnsegmentedCompoundWord && Sys.isUnsegmentedCompoundWord(lowTr)) return false;

      const parts = lowTr.split(/[\s_-]+/).filter(Boolean);
      if (parts.length === 0) return false;
      if (parts.length === 1 && vagueStandaloneWords.has(parts[0])) return false;
      if (parts.some((part) => nonSubstantiveNeighborStop.has(part) || isOpaqueAcronymPart(part))) return false;
      if (parts.some((part) => Sys.isUnsegmentedCompoundWord && Sys.isUnsegmentedCompoundWord(part))) return false;

      if (parts.length === 1) {
        return Sys.isNaturalLanguageToken(parts[0]);
      }

      // Multi-word phrases: validate parts individually instead of passing whitespace to single-token check
      return parts.every((part) => {
        if (Sys.isNaturalLanguageToken(part)) return true;
        if (allowActionPhrase && /^[a-z]{3,22}$/.test(part) && !Sys.stopWords.has(part) && !Sys.ethicalFilterSet.has(part)) {
          return true;
        }
        return false;
      });
    };

    const grammar = BitIntel?.grammar;
    const isNominalNeighborOrCurated = (lbl, isCuratedAdj = false) => {
      if (!lbl || typeof lbl !== "string") return false;
      const low = lbl.trim().toLowerCase();
      if (isCuratedAdj) return true;
      const parts = low.split(/\s+/).filter(Boolean);
      const head = parts[parts.length - 1];
      if (!head) return false;
      if (Sys.isNominalLexeme && !Sys.isNominalLexeme(head)) return false;
      if (parts.some((p) => Sys.isUnsegmentedCompoundWord && Sys.isUnsegmentedCompoundWord(p))) return false;
      if (grammar && typeof grammar.getPOS === "function") {
        const pos = grammar.getPOS(head);
        if (
          pos === "VERB" ||
          pos === "RELATION" ||
          pos === "ADJECTIVE" ||
          pos === "ADVERB" ||
          pos === "PREPOSITION" ||
          pos === "CONJUNCTION" ||
          pos === "DETERMINER" ||
          pos === "QUANTIFIER" ||
          pos === "PRONOUN" ||
          pos === "NEGATION"
        ) {
          return false;
        }
      }
      return true;
    };

    const contextGroundMap = {
      redundant: "redundant signaling",
      causal: "causal mechanisms",
      coherent: "coherent integration",
      uncalibrated: "uncalibrated sensors",
      conflicting: "conflicting signals",
      autonomous: "autonomous agency",
      dynamic: "dynamic feedback",
      reciprocal: "reciprocal coupling",
      rare: "rare transitions",
      sampled: "sampled trajectories",
      biased: "biased estimators",
      unbiased: "unbiased estimation",
      adaptive: "adaptive calibration",
      steady: "steady-state equilibrium",
      exact: "exact invariants",
      quantum: "quantum states",
      structural: "structural coupling",
      empirical: "empirical evidence",
      systemic: "systemic coupling",
      spatial: "spatial structure",
      temporal: "temporal evolution",
      stochastic: "stochastic transitions",
      probabilistic: "probabilistic inference",
      spectral: "spectral modes",
      metastable: "metastable basins",
      ergodic: "ergodic transitions",
      human: "human cognition",
      artificial: "artificial intelligence",
      bayesian: "Bayesian inference",
      markovian: "Markovian dynamics",
      gaussian: "Gaussian distributions",
      hamiltonian: "Hamiltonian dynamics",
      euclidean: "Euclidean geometry",
      riemannian: "Riemannian manifolds",
      latent: "latent representations",
      sparse: "sparse representations",
      dense: "dense embeddings",
      linear: "linear dynamics",
      nonlinear: "nonlinear dynamics",
      discrete: "discrete states",
      continuous: "continuous dynamics",
      stationary: "stationary distributions",
      finite: "finite systems",
      infinite: "infinite-dimensional spaces",
      global: "global coherence",
      local: "local structure",
      robust: "robust inference",
      active: "active inference",
      emergent: "emergent behavior",
      underlying: "underlying mechanisms",
      fundamental: "fundamental principles",
      invariant: "invariant structure",
      irl: "inverse reinforcement learning",
      gail: "generative adversarial imitation",
      mdp: "Markov decision processes",
      pomdp: "partially observable decision processes",
      ppo: "proximal policy optimization",
      trpo: "trust region policy optimization",
      dqn: "deep Q-networks",
      marl: "multi-agent reinforcement learning",
      maddpg: "multi-agent actor-critic systems",
      ucb: "upper confidence bounds",
      ddpg: "deterministic policy gradients",
      cql: "conservative Q-learning",
      her: "hindsight experience replay",
      a2c: "advantage actor-critic",
      a3c: "asynchronous actor-critic",
      td3: "twin delayed policy gradients",
      sac: "soft actor-critic",
      d4rl: "offline reinforcement learning",
      rl2: "meta-reinforcement learning",
      dhar: "distribution-shift offline learning"
    };
    const subjLow = subjectStr.toLowerCase();
    const subjGroundedLow = (contextGroundMap[subjLow] || subjLow);
    const subjectTokens = subjLow.split(/[\s_-]+/).filter((w) => w.length >= 4);
    if (Array.isArray(options.contextTokens)) {
      for (const ct of options.contextTokens) {
        if (isCleanDomainToken(ct) && ct.toLowerCase() !== subjLow) {
          const ctLow = ct.trim().toLowerCase();
          const mappedCt = contextGroundMap[ctLow];
          if (!isNominalNeighborOrCurated(ct, Boolean(mappedCt))) continue;
          const groundedCt = mappedCt || ct.trim();
          const gLow = groundedCt.toLowerCase();
          if (gLow !== subjLow && gLow !== subjGroundedLow) {
            if (!result.relatedConcepts.some(x => x.toLowerCase() === gLow)) result.relatedConcepts.push(groundedCt);
            if (!result.objects.some(x => x.toLowerCase() === gLow)) result.objects.push(groundedCt);
          }
        }
      }
    }

    // 1. Graph Topology Extraction for Real Structural Relations
    if (node && node.oIds && graphManager && graphManager.nodes) {
      for (let i = 0; i < node.oIds.length; i++) {
        const targetNode = graphManager.nodes.get(node.oIds[i]);
        if (targetNode && targetNode.lbl) {
          const targetLbl = targetNode.lbl;
          if (!isCleanDomainToken(targetLbl) || ((targetNode.flags || 0) & 64) !== 0) {
            continue;
          }
          const tLow = targetLbl.trim().toLowerCase();
          const mappedTarget = contextGroundMap[tLow];
          const rel = (node.oRels && node.oRels[i]) ? node.oRels[i].toLowerCase() : "relates_to";
          if (isNominalNeighborOrCurated(targetLbl, Boolean(mappedTarget))) {
            const groundedTarget = mappedTarget || targetLbl;
            const gtLow = groundedTarget.toLowerCase();
            if (gtLow === subjLow || gtLow === subjGroundedLow) continue;
            if (!result.relatedConcepts.some(x => x.toLowerCase() === gtLow)) result.relatedConcepts.push(groundedTarget);
            if (!result.objects.some(x => x.toLowerCase() === gtLow)) result.objects.push(groundedTarget);
          }

          if (rel === "causes" || rel === "leads_to" || rel === "triggers") {
            result.verbs.push("drives", "triggers", "induces");
          } else if (rel === "part_of" || rel === "constituent_of") {
            result.verbs.push("forms", "constitutes", "integrates into");
          } else if (rel === "regulates" || rel === "governs" || rel === "modulates") {
            result.verbs.push("regulates", "governs", "modulates");
          } else if (rel === "transforms" || rel === "converts") {
            result.verbs.push("transforms", "converts into");
          } else {
            result.verbs.push("influences", "interacts with", "connects with");
          }
        }
      }
    }

    // 1b. Salient Noun-Phrase Deconstruction for Compound Action Goals
    if (subjectStr.includes(" ")) {
      const stopWords = new Set(["for", "and", "or", "to", "in", "the", "a", "an", "between", "of", "with", "regarding", "concerning", "about"]);
      const actionLeadWords = new Set(["catalog", "survey", "explore", "investigate", "verify", "analyze", "review", "deduce", "synthesize", "compare", "explain", "describe", "summarize"]);
      const tokens = subjectStr.replace(/[\[\]]/g, "").split(/\s+/);
      const salientChunks = [];
      let currentChunk = [];

      for (let i = 0; i < tokens.length; i++) {
        const w = tokens[i].toLowerCase();
        if (i === 0 && actionLeadWords.has(w)) continue;
        if (stopWords.has(w)) {
          if (currentChunk.length > 0) {
            salientChunks.push(currentChunk.join(" "));
            currentChunk = [];
          }
        } else {
          currentChunk.push(tokens[i]);
        }
      }
      if (currentChunk.length > 0) salientChunks.push(currentChunk.join(" "));

      for (const chunk of salientChunks) {
        const allowActionPhrase = chunk.includes(" ");
        if (
          isCleanDomainToken(chunk, { allowActionPhrase }) &&
          isNominalNeighborOrCurated(chunk, Boolean(contextGroundMap[chunk.trim().toLowerCase()])) &&
          !result.objects.some((o) => o.toLowerCase() === chunk.toLowerCase()) &&
          chunk.toLowerCase() !== subjectStr.toLowerCase()
        ) {
          result.objects.push(chunk);
          result.relatedConcepts.push(chunk);
        }
      }
    }

    // 2. LSH Neighborhood Semantic Expansion with POS Gating & Topical Anchoring
    if (BitIntel && BitIntel.lsh && graphManager && graphManager.nodes) {
      const baseMinSim = 0.62;
      const isolatedMinSim = 0.90;
      const neighbors = BitIntel.findNeighbors(seedSDR, graphManager.nodes, 12);
      for (const nb of neighbors) {
        const sim = nb.sim !== undefined ? nb.sim : (nb.sdr ? seedSDR.hybridSimilarity(nb.sdr) : 0);
        if (sim < baseMinSim) continue;
        if (!nb.lbl || !isCleanDomainToken(nb.lbl)) continue;

        const nbTrim = nb.lbl.trim();
        const nbLow = nbTrim.toLowerCase();
        if (nbLow === subjLow || nbLow === subjGroundedLow) continue;

        // Reject hyphenated phrasal slang ("get-up") unless directly anchored in subject
        const sharesToken = subjectTokens.some((sw) => nbLow.includes(sw));
        if (nbLow.includes("-") && !sharesToken) continue;

        const mappedNb = contextGroundMap[nbLow];
        if (!isNominalNeighborOrCurated(nbTrim, Boolean(mappedNb))) continue;

        const nbNode = nb.node || (nb.id !== undefined ? graphManager.nodes.get(nb.id) : null);
        const degree = (nbNode?.oIds?.length || 0) + (nbNode?.iIds?.length || 0);
        const isProtected = ((nbNode?.flags || 0) & 32) !== 0;
        const famVal = nbNode?.fam !== undefined ? nbNode.fam : 128;
        const isSynonymDumpOnly =
          degree > 0 &&
          !isProtected &&
          Array.isArray(nbNode?.oRels) &&
          nbNode.oRels.length > 0 &&
          nbNode.oRels.every((r) => r === "semantic_prototype" || r === "synonymous_octet");

        // Block unlearned dictionary/synonym star-cluster noise from hijacking thought synthesis via random LSH collisions
        if (isSynonymDumpOnly && !sharesToken && !mappedNb) {
          continue;
        }
        // Prevent isolated unlinked dictionary dump nodes from entering via low SimHash variance
        if (degree === 0 && !isProtected && famVal < 64 && !sharesToken && sim < isolatedMinSim) {
          continue;
        }
        if (degree === 0 && !isProtected && !sharesToken && sim < isolatedMinSim && !mappedNb) {
          continue;
        }
        // Extra guard against 3-char dictionary fragments (e.g. "ost") lacking graph support
        if (nbLow.length <= 3 && degree === 0 && !isProtected && !sharesToken) {
          continue;
        }

        const groundedNb = mappedNb || nbTrim;
        const gNbLow = groundedNb.toLowerCase();
        if (gNbLow !== subjLow && gNbLow !== subjGroundedLow && !result.objects.some(x => x.toLowerCase() === gNbLow)) {
          result.objects.push(groundedNb);
          if (!result.relatedConcepts.some(x => x.toLowerCase() === gNbLow)) {
            result.relatedConcepts.push(groundedNb);
          }
          if (result.objects.length >= 6) break;
        }
      }
    }

    // 2b. Domain Architectural Fallback if insufficient related concepts (bypassed under strictGrounding)
    if (options.strictGrounding !== true && result.relatedConcepts.length < 2) {
      const architecturalFallbacks = ["working memory", "epistemic state", "cognitive workspace", "knowledge graph", "invariant stability"];
      for (const fb of architecturalFallbacks) {
        if (!result.relatedConcepts.includes(fb) && fb.toLowerCase() !== subjectStr.toLowerCase()) {
          result.relatedConcepts.push(fb);
          if (!result.objects.includes(fb)) result.objects.push(fb);
          if (result.relatedConcepts.length >= 2) break;
        }
      }
    }

    // 3. Domain-Aligned Linguistic Clouds (Scored via Bitwise Hyperdimensional Resonance)
    const candidateAdjectives = [
      "fundamental", "dynamic", "coherent", "underlying", "structural",
      "systemic", "emergent", "interconnected", "vital", "causal",
      "essential", "intrinsic", "adaptive", "reciprocal", "invariant"
    ];

    const candidateAdverbs = [
      "intrinsically", "systematically", "dynamically", "coherently",
      "directly", "fundamentally", "adaptively", "actively", "reciprocally"
    ];

    const candidateCoreNouns = [
      "foundation", "mechanism", "catalyst", "principle",
      "construct", "framework", "dynamic", "engine", "invariant"
    ];

    const candidateVerbs = [
      "governs", "transforms", "modulates", "drives", "synthesizes",
      "determines", "interacts with", "regulates", "generates", "structures",
      "shapes", "sustains", "reinforces", "manifests", "influences",
      "coordinates", "stabilizes", "calibrates", "integrates", "bridges", "constrains"
    ];

    const candidatePrepositions = [
      "within", "across", "through", "during", "under",
      "via", "by means of", "within the context of", "throughout", "relative to"
    ];

    const candidateContexts = [
      "the broader cognitive architecture",
      "active inferential reasoning",
      "systemic causal models",
      "epistemic verification networks",
      "active working memory",
      "empirical physical reality",
      "the interconnected system",
      "the evolving problem domain",
      "dynamic operational states"
    ];

    const candidateConnectives = [
      "consequently", "specifically", "whereby", "as a direct result",
      "furthermore", "in particular", "in doing so", "thereby"
    ];

    // Score and rank grammatical clouds via SIMD SWAR vectorPopcounts256
    result.adjectives = BitwiseSemanticCloud._scoreCandidateCloud(seedSDR, candidateAdjectives, 5);
    result.adverbs = BitwiseSemanticCloud._scoreCandidateCloud(seedSDR, candidateAdverbs, 4);
    result.coreNouns = BitwiseSemanticCloud._scoreCandidateCloud(seedSDR, candidateCoreNouns, 4);

    const verbsScored = BitwiseSemanticCloud._scoreCandidateCloud(seedSDR, candidateVerbs, 7);
    for (const v of verbsScored) {
      if (!result.verbs.includes(v)) {
        result.verbs.push(v);
      }
    }

    result.prepositions = BitwiseSemanticCloud._scoreCandidateCloud(seedSDR, candidatePrepositions, 4);

    // Context options (prepend grounded nominal/modeling contextual phrases if provided)
    const adjToNounContext = {
      redundant: "redundant signal routing",
      causal: "causal structure",
      coherent: "coherent integration",
      uncalibrated: "uncalibrated sensing",
      conflicting: "conflicting evidence streams",
      autonomous: "autonomous reasoning",
      dynamic: "dynamic state inference",
      reciprocal: "reciprocal coupling",
      rare: "rare-event analysis",
      sampled: "trajectory sampling",
      biased: "bias mitigation",
      unbiased: "unbiased sampling",
      adaptive: "adaptive variance control",
      steady: "steady-state analysis",
      exact: "exact analytical verification",
      quantum: "quantum state analysis",
      structural: "structural coupling",
      empirical: "empirical verification",
      systemic: "systemic modeling",
      spatial: "spatial state geometry",
      temporal: "temporal state transitions",
      stochastic: "stochastic transition modeling",
      probabilistic: "probabilistic state inference",
      spectral: "spectral coarse-graining",
      metastable: "metastable basin analysis",
      ergodic: "ergodic Markov analysis"
    };
    if (options && options.contextTokens && Array.isArray(options.contextTokens)) {
      const contextualPhrases = [...new Set(
        options.contextTokens
          .filter(t => typeof t === "string" && isCleanDomainToken(t) && t.toLowerCase() !== subjectStr.toLowerCase())
          .slice(0, 3)
          .map(t => {
            const low = t.toLowerCase().trim();
            if (adjToNounContext[low]) return adjToNounContext[low];
            const singularAdjunct = (low.length > 4 && low.endsWith("s") && !/(?:ss|is|us|ics)$/.test(low))
              ? low.slice(0, -1)
              : low;
            return `${singularAdjunct} modeling`;
          })
      )];
      result.contexts = [...contextualPhrases, ...candidateContexts];
    } else {
      result.contexts = candidateContexts;
    }
    result.connectives = candidateConnectives;

    if (isDynamicSDR) {
      SDR.release(seedSDR);
    }

    return result;
  }

  /**
   * Applies Multi-State Fuzzy Logic Gating across a Semantic Cloud of Options.
   * Evaluates candidate options using continuous fuzzy membership functions, Belnap-Dunn 4-valued states,
   * alpha-cut thresholding, and defuzzified consensus.
   * @param {Array<Object>} candidates Candidate nodes or SDR objects
   * @param {Object} [criteria] Evaluation criteria (alphaCut, weights, targetContextSDR)
   * @returns {Object} Ranked options, alpha-cut set, and defuzzification metrics
   */
  static fuzzyFilterCloudOptions(candidates = [], criteria = {}) {
    if (!candidates || candidates.length === 0) {
      return BitwiseFuzzyLogicGate.evaluateCloudOfOptions([], criteria);
    }

    const targetContextSDR = criteria.targetContextSDR || null;

    // Convert candidates into options cloud format with continuous fuzzy metrics
    const optionsCloud = candidates.map((cand, idx) => {
      let plaus = 0.5;
      let coher = 0.5;
      let ethical = 0.8;
      let candSDR = cand.sdr || (cand.b ? cand : null);

      if (candSDR && targetContextSDR) {
        coher = candSDR.hybridSimilarity(targetContextSDR);
      }
      if (cand.blf !== undefined) plaus = cand.blf;
      if (cand.ethicalScore !== undefined) ethical = cand.ethicalScore;

      return {
        id: cand.id ? String(cand.id) : (cand.lbl || `opt_${idx}`),
        label: cand.lbl || cand.id || `Option ${idx + 1}`,
        plausibility: plaus,
        coherence: coher,
        ethicalScore: ethical,
        sdr: candSDR
      };
    });

    return BitwiseFuzzyLogicGate.evaluateCloudOfOptions(optionsCloud, criteria);
  }

  /**
   * Fast SIMD SWAR Vector Candidate Cloud Scorer.
   * Scores candidate word/phrase lists against a seed SDR in a single unrolled pass
   * using Bitwise.vectorPopcounts256.
   */
  static _scoreCandidateCloud(seedSDR, candidateList = [], limit = 5) {
    if (!seedSDR || !seedSDR.b || !candidateList || candidateList.length === 0) {
      return candidateList.slice(0, limit);
    }
    const sb = seedSDR.b;
    const seedPop = typeof seedSDR.popcount === "function" ? seedSDR.popcount() : 0;
    const scored = [];
    const len = candidateList.length;

    for (let i = 0; i < len; i++) {
      const text = candidateList[i];
      const candSDR = BitwiseSemanticCloud._getCandidateSDR(text);
      if (candSDR && candSDR.b) {
        const vP = Bitwise.vectorPopcounts256(sb, 0, candSDR.b, 0);
        const jaccard = vP.union > 0 ? (vP.intersect / vP.union) : 0;
        const denomNorm = Math.sqrt((seedPop || vP.popA) * vP.popB);
        const cosine = denomNorm > 0 ? (vP.intersect / denomNorm) : 0;
        const sim = 0.5 * jaccard + 0.5 * cosine;
        scored.push({ text, sim });
      } else {
        scored.push({ text, sim: 0 });
      }
    }

    scored.sort((a, b) => b.sim - a.sim);
    return scored.slice(0, limit).map((s) => s.text);
  }
}


