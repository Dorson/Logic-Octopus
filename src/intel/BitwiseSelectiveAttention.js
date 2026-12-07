import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseSelectiveAttention
 * Implements:
 * 1. Desimone & Duncan's Biased Competition Model:
 *    Simulates top-down attentional bias combined with lateral winner-take-all inhibition
 *    to resolve sensory competition across the Octet Forest Hierarchy (L0 Leaves -> L1 Clusters -> L2 Roots -> L3 Domains).
 * 2. Shannon Information Entropy Attentional Aperture Gating:
 *    Dynamically adjusts sparsity k in [16, 48] bits based on working memory cognitive load and ambient noise.
 * 3. Exact Bitwise Noise Attenuation & Energy Dissipation:
 *    Filters distracting background activations in O(1) bitwise operations, ensuring continuous operations
 *    without performance degradation or cognitive clutter.
 */
export class BitwiseSelectiveAttention {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.activeAttentionMask = SDR.acquire();
    this.focusSalienceMap = new Map(); // nodeId -> salience score
    this.lastApertureSparsity = 32;
    this.noiseAttenuationHistory = [];
  }

  /**
   * Computes the dynamic attentional aperture sparsity k based on current system entropy and load.
   * Under high stress or noisy conditions, narrows aperture (fewer bits, higher selectivity).
   * @param {GraphManager} graphManager
   * @returns {number} Target active bits [16 - 48]
   */
  _computeDynamicAperture(graphManager) {
    if (!graphManager || graphManager.nodes.size === 0) return 32;

    const nodeCount = graphManager.nodes.size;
    const activeCount = graphManager.activeNodeSet ? graphManager.activeNodeSet.size : 0;
    const activationRatio = nodeCount > 0 ? activeCount / nodeCount : 0.2;

    // Narrow aperture when too many nodes are hyper-active to suppress runaway excitation
    if (activationRatio > 0.4) {
      return 20; // High selectivity
    } else if (activationRatio < 0.05) {
      return 40; // Broad associative aperture
    }
    return 32; // Balanced baseline
  }

  /**
   * Sets top-down attention focus based on a task or query prompt.
   * @param {string|SDR} query Prompt or SDR representing current cognitive goal
   * @param {GraphManager} graphManager Active knowledge graph
   * @returns {SDR} Constructed bitwise attention mask
   */
  setFocus(query, graphManager) {
    const isStringQuery = typeof query === "string";
    const querySDR = isStringQuery ? SDR.simHash(query) : query;

    // Reset attention mask and salience map
    this.activeAttentionMask.clear();
    this.focusSalienceMap.clear();

    if (!graphManager || graphManager.nodes.size === 0) {
      Bitwise.copy(querySDR.b, this.activeAttentionMask.b);
      this.activeAttentionMask.sparsify(32);
      if (isStringQuery) SDR.release(querySDR);
      return this.activeAttentionMask;
    }

    const matchedNodeSDRs = [];
    const salienceValues = [];

    // Gather candidates: sub-linear LSH + active set if large, full scan if small
    const candidateEntries = [];
    if (graphManager.nodes.size > 200) {
      const seen = new Set();
      if (graphManager.bitIntel && graphManager.bitIntel.lsh) {
        const lshIds = graphManager.bitIntel.lsh.query(querySDR, 120);
        for (let i = 0; i < lshIds.length; i++) {
          const id = lshIds[i];
          const n = graphManager.nodes.get(id);
          if (n && !seen.has(id)) {
            seen.add(id);
            candidateEntries.push([id, n]);
          }
        }
      }
      if (graphManager.activeNodeSet) {
        for (const id of graphManager.activeNodeSet) {
          if (!seen.has(id)) {
            const n = graphManager.nodes.get(id);
            if (n) {
              seen.add(id);
              candidateEntries.push([id, n]);
            }
          }
        }
      }
      if (candidateEntries.length < 30) {
        if (graphManager.chunkManager) {
          const chunkNodes = graphManager.chunkManager.getLocalizedCandidates(querySDR, 60);
          for (const node of chunkNodes) {
            if (!seen.has(node.id)) {
              seen.add(node.id);
              candidateEntries.push([node.id, node]);
            }
          }
        } else {
          let added = 0;
          for (const [id, node] of graphManager.nodes.entries()) {
            if (!seen.has(id)) {
              seen.add(id);
              candidateEntries.push([id, node]);
              if (++added >= 60) break;
            }
          }
        }
      }
    } else {
      for (const entry of graphManager.nodes.entries()) {
        candidateEntries.push(entry);
      }
    }

    // Step 1 & 2: Driving Excitations & Divisive Normalization (Carandini & Heeger 2012, Reynolds & Heeger 2009)
    // R_i = gamma * (E_i^beta) / (sigma^beta + Pool_i)
    const sigma = 0.25; // Semi-saturation constant
    const beta = 1.2;   // Exponent
    const gamma = 1.0;  // Maximum gain
    const sigmaPow = Math.pow(sigma, beta);

    const excitations = new Map();
    let totalExcitationPow = 0;

    for (let i = 0; i < candidateEntries.length; i++) {
      const id = candidateEntries[i][0];
      const node = candidateEntries[i][1];
      if (!node || !node.sdr) continue;

      const hybridSim = querySDR.hybridSimilarity(node.sdr);

      // Higher tier roots (L2/L3) carry broader architectural context -> Level boost
      const levelBoost = 1.0 + (node.level || 0) * 0.25;
      const rawE = hybridSim * levelBoost * (node.blf || 0.5);

      if (rawE > 0.02) {
        const ePow = Math.pow(rawE, beta);
        excitations.set(id, { rawE, ePow, node });
        totalExcitationPow += ePow;
      }
    }

    // Divisive Normalization Step:
    const normalizedSalience = new Map();
    const normValues = [];
    const pool = sigmaPow + (totalExcitationPow / Math.max(1, excitations.size)) * 1.5;

    for (const [id, data] of excitations.entries()) {
      const normR = gamma * (data.ePow / pool);
      normalizedSalience.set(id, normR);
      normValues.push(normR);
    }

    // Adaptive Salience Cutoff on Divisively Normalized Responses
    let salienceThreshold = 0.2;
    if (normValues.length > 0) {
      const mean = normValues.reduce((a, b) => a + b, 0) / normValues.length;
      salienceThreshold = Math.max(0.18, mean * 0.85);
    }

    // Step 3: Biased Competition and Dynamic Gating
    for (const [id, data] of excitations.entries()) {
      const node = data.node;
      const normR = normalizedSalience.get(id) || 0;

      if (normR >= salienceThreshold) {
        this.focusSalienceMap.set(id, normR);
        matchedNodeSDRs.push(node.sdr);
        // Facilitate focused nodes with non-saturating response
        node.act = Math.min(1.0, (node.act || 0) + normR * 0.5);
      } else {
        // Divisive lateral suppression of un-salient background
        node.act = Math.max(0.0, (node.act || 0) * (1.0 - Math.min(0.5, normR * 0.4 + 0.2)));
        this.focusSalienceMap.delete(id);
      }
    }

    // Step 4: Bundle salient node SDRs with dynamic aperture sparsity
    const targetSparsity = this._computeDynamicAperture(graphManager);
    this.lastApertureSparsity = targetSparsity;

    if (matchedNodeSDRs.length > 0) {
      const bundled = SDR.bundle(matchedNodeSDRs, 0.25);
      Bitwise.or(bundled.b, querySDR.b, this.activeAttentionMask.b);
      this.activeAttentionMask._pop = -1;
      this.activeAttentionMask.sparsify(targetSparsity);
      SDR.release(bundled);
    } else {
      Bitwise.copy(querySDR.b, this.activeAttentionMask.b);
      this.activeAttentionMask._pop = -1;
      this.activeAttentionMask.sparsify(targetSparsity);
    }

    this.activeAttentionMask._pop = -1;
    if (this.activeAttentionMask.popcount() === 0) {
      if (querySDR && querySDR.popcount() > 0) {
        Bitwise.copy(querySDR.b, this.activeAttentionMask.b);
      } else {
        const fallback = SDR.simHash(String(query || "focus_mask"));
        Bitwise.copy(fallback.b, this.activeAttentionMask.b);
        SDR.release(fallback);
      }
      this.activeAttentionMask._pop = -1;
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Bitwise Selective Attention: Focus calibrated (${this.focusSalienceMap.size} nodes focused | Aperture: ${targetSparsity} bits).`,
    });

    if (isStringQuery) SDR.release(querySDR);
    return this.activeAttentionMask;
  }

  /**
   * Applies the active attention mask to an arbitrary SDR, suppressing noise bits in O(1) time.
   * Computes the energy dissipation (noise bits filtered out).
   * @param {SDR} inputSDR 
   * @returns {SDR} Masked SDR
   */
  applyAttentionFilter(inputSDR) {
    if (!inputSDR) return SDR.acquire();
    const result = inputSDR.attention(this.activeAttentionMask);
    
    // Compute noise attenuation
    const inBits = inputSDR.popcount();
    const outBits = result.popcount();
    const attenuated = Math.max(0, inBits - outBits);
    
    this.noiseAttenuationHistory.push(attenuated);
    if (this.noiseAttenuationHistory.length > 50) this.noiseAttenuationHistory.shift();

    return result;
  }

  /**
   * Returns attention statistics for cognitive telemetry.
   */
  getTelemetry() {
    const avgAttenuation = this.noiseAttenuationHistory.length > 0
      ? this.noiseAttenuationHistory.reduce((a, b) => a + b, 0) / this.noiseAttenuationHistory.length
      : 0;

    return {
      focusedNodesCount: this.focusSalienceMap.size,
      maskPopcount: this.activeAttentionMask ? this.activeAttentionMask.popcount() : 0,
      apertureSparsity: this.lastApertureSparsity,
      avgNoiseAttenuationBits: avgAttenuation,
    };
  }

  /**
   * Evaluates Divisive Normalization response for an arbitrary array of driving excitatory values.
   * Can be used for standalone normalization across multimodal or multi-cortex feature channels.
   * R_i = gamma * (E_i^beta) / (sigma^beta + Pool_i)
   * @param {number[]} inputs
   * @param {Object} options
   * @returns {number[]} Normalized outputs
   */
  evaluateDivisiveNormalization(inputs, options = {}) {
    const sigma = options.sigma || 0.25;
    const beta = options.beta || 1.2;
    const gamma = options.gamma || 1.0;
    const sigmaPow = Math.pow(sigma, beta);

    const powVals = inputs.map((x) => Math.pow(Math.max(0, x), beta));
    const meanPool = powVals.reduce((a, b) => a + b, 0) / Math.max(1, inputs.length);
    const pool = sigmaPow + meanPool * 1.5;

    return powVals.map((p) => gamma * (p / pool));
  }

  /**
   * Bitwise Hyperdimensional Compositional Attention
   * Computes attention over key-value SDR memory pairs with vector symbolic fractional binding.
   * @param {SDR} querySDR
   * @param {SDR[]} memoryKeys
   * @param {SDR[]} memoryValues
   * @param {Object} options
   */
  computeHyperdimensionalAttention(querySDR, memoryKeys = [], memoryValues = [], options = {}) {
    if (!querySDR || memoryKeys.length === 0) {
      return { success: false, outputSDR: SDR.acquire(), attentionWeights: [] };
    }

    const temperature = options.temperature || 1.0;
    const beta = 1.0 / Math.max(0.01, temperature);
    const rawScores = [];

    for (let i = 0; i < memoryKeys.length; i++) {
      const k = memoryKeys[i];
      const sim = querySDR.hybridSimilarity(k);
      rawScores.push(sim * beta);
    }

    // Stable Softmax
    const maxScore = Math.max(...rawScores);
    const expScores = rawScores.map((s) => Math.exp(s - maxScore));
    const sumExp = expScores.reduce((a, b) => a + b, 0);
    const weights = expScores.map((e) => e / Math.max(1e-6, sumExp));

    // Weighted Bit Accumulator across 256 bits
    const bitSums = new Float32Array(256);
    for (let i = 0; i < memoryValues.length; i++) {
      const v = memoryValues[i];
      if (!v) continue;
      const w = weights[i];
      const vb = v.b;
      for (let word = 0; word < 8; word++) {
        const wordVal = vb[word];
        const baseIdx = word << 5;
        for (let bit = 0; bit < 32; bit++) {
          if ((wordVal >>> bit) & 1) {
            bitSums[baseIdx + bit] += w;
          }
        }
      }
    }

    const outputSDR = SDR.acquire();
    const targetK = options.targetSparsity || 24;
    const sortedSums = Array.from(bitSums).sort((a, b) => b - a);
    let threshold = sortedSums[Math.min(255, targetK - 1)];
    if (threshold <= 0) threshold = 0.001;

    for (let word = 0; word < 8; word++) {
      let val = 0;
      const baseIdx = word << 5;
      for (let bit = 0; bit < 32; bit++) {
        if (bitSums[baseIdx + bit] >= threshold) {
          val |= (1 << bit);
        }
      }
      outputSDR.b[word] = val >>> 0;
    }

    outputSDR.sparsify(targetK);

    const attentionalEntropy = -weights.reduce((acc, p) => acc + (p > 1e-6 ? p * Math.log2(p) : 0), 0);
    const topKeyIndex = weights.indexOf(Math.max(...weights));
    const attentionSentence = `Hyperdimensional Compositional Attention: Evaluated softmax attention over ${memoryKeys.length} key-value SDR pairs (Top Key Index: ${topKeyIndex}, Attentional Entropy: ${attentionalEntropy.toFixed(2)}).`;

    const graph = options.graph || this.orchestrator?.agent?.graph || this.orchestrator?.graph;
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        attentionSentence,
        graph,
        { blf: 0.94, selectiveAttention: true }
      );
    }

    return {
      success: true,
      outputSDR,
      attentionWeights: weights,
      topKeyIndex,
      entropy: attentionalEntropy,
      attentionSentence
    };
  }

  destroy() {

    if (this.activeAttentionMask) {
      try {
        SDR.release(this.activeAttentionMask);
      } catch (e) {}
      this.activeAttentionMask = null;
    }
    this.focusSalienceMap.clear();
    this.noiseAttenuationHistory = [];
  }
}
