import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../core/utils.js";

/**
 * Bitwise Graph Neural Network (BGNN) / Graph Attention Network (GAT)
 * Implements high-performance bitwise message passing and Multi-Head Graph Attention on the Octet Forest topology.
 * 1. Multi-Head Attention coefficients: alpha_{ij}^{(k)} = Softmax_j( LeakyReLU( Sim( W_Q^{(k)} h_i, W_K^{(k)} h_j ⊕ e_{ij} ) ) )
 * 2. Edge-Featured Message Routing incorporating relation semantic SDRs.
 * 3. Multi-Hop Recursive Message Passing with residual skip connections and Divisive Normalization.
 * 4. Global Graph Readout / Pooling (mean-threshold, max, hyperdimensional bundle).
 */
export class BitwiseGNN {
  constructor(iterations = 2, numHeads = 4) {
    this.iterations = iterations;
    this.numHeads = numHeads;
  }

  /**
   * Applies message passing over a specific subgraph or node neighborhood.
   * Modifies node.sdr directly to inject topological semantic context.
   */
  applyMessagePassing(graphManager, startNodeId) {
    if (!graphManager || !graphManager.nodes || !graphManager.bitIntel) return;
    const startNode = graphManager.nodes.get(startNodeId);
    if (!startNode || !startNode.sdr) return;

    // Collect neighborhood
    const adjMatrix = graphManager.bitIntel.adjMatrix;
    const neighborIds = [];
    
    if (adjMatrix && adjMatrix.idMap.has(startNodeId)) {
        const uIdx = adjMatrix.idMap.get(startNodeId);
        const rows = [adjMatrix.matrix.rows.get(uIdx), adjMatrix.dirMatrix.rows.get(uIdx)];
        const ctxMask = adjMatrix.contextMask;

        for (const row of rows) {
            if (!row) continue;
            const wordIdxs = row.wordIdxs;
            const words = row.words;
            for (let i = 0; i < wordIdxs.length; i++) {
                const wordIdx = wordIdxs[i];
                let w = words[i] & (ctxMask ? ctxMask[wordIdx] : 0xFFFFFFFF);
                while (w !== 0) {
                    const bit = Sys.ctz32(w);
                    const vIdx = (wordIdx << 5) + bit;
                    const targetId = adjMatrix.reverseMap[vIdx];
                    if (targetId && targetId !== startNodeId) {
                        neighborIds.push(targetId);
                    }
                    w = (w & (w - 1)) >>> 0;
                }
            }
        }
    }

    if (neighborIds.length === 0 && startNode.oIds) {
        for (const id of startNode.oIds) {
            if (id !== startNodeId) neighborIds.push(id);
        }
    }

    if (neighborIds.length === 0) return;

    // Aggregate neighbor SDRs using Bitwise Majority Vote (Message Passing)
    const bufMatrix = [];
    const hebbian = graphManager.bitIntel?.hebbianRefinement || graphManager.hebbianRefinement;
    for (const id of neighborIds) {
        const n = graphManager.nodes.get(id);
        if (n && n.sdr) {
          bufMatrix.push(n.sdr.b);
          if (hebbian) {
            const w = hebbian.getSynapticWeight(startNodeId, id);
            if (w > 0.65) {
              bufMatrix.push(n.sdr.b); // Double-weight strongly potentiated Hebbian connections
            }
          }
        }
    }
    
    if (bufMatrix.length === 0) return;

    // Output structural embedding
    const msgSDR = SDR.acquire();
    const threshold = Math.max(1, Math.floor(bufMatrix.length * 0.3)); // 30% consensus
    
    Bitwise.bitslicedThresholdMatrix(bufMatrix, threshold, msgSDR.b);

    // Update node's SDR with the aggregated message (Flywheel reintegration)
    // We blend the structural message with the node's original semantic state
    // Top 50% structural, 50% original semantics
    for (let i = 0; i < 8; i++) {
       const mixMask = Sys.bitwiseSample(String(startNode.id).charCodeAt(0) + i, 0.25);
       startNode.sdr.b[i] = (startNode.sdr.b[i] & ~mixMask) | (msgSDR.b[i] & mixMask);
    }

    graphManager.refreshNodeECC?.(startNode);
    SDR.release(msgSDR);
  }

  /**
   * Bitwise Multi-Head Graph Attention (GAT) Message Passing (Velickovic et al. / Vaswani):
   * Computes dynamic edge-featured attention weights across neighbor nodes:
   * alpha_{ij}^{(k)} = Softmax_j( LeakyReLU( Sim( W_Q^{(k)} h_i, W_K^{(k)} h_j ⊕ e_{ij} ) ) )
   * Aggregates multi-hop structural context with residual skip connection and divisive normalization.
   * @param {Object} graphManager
   * @param {string} targetNodeId
   * @param {Object} [options] { hops?: number, heads?: number, alphaLeaky?: number, residualWeight?: number }
   * @returns {{ updatedSDR: SDR, attentionEntropy: number, neighborCount: number, headAttentions: Array<{ head: number, topNeighbor: string, maxWeight: number }> }}
   */
  applyGraphAttentionMessagePassing(graphManager, targetNodeId, options = {}) {
    if (!graphManager || !graphManager.nodes) {
      return { updatedSDR: SDR.acquire(), attentionEntropy: 0, neighborCount: 0, headAttentions: [] };
    }

    const targetNode = graphManager.nodes.get(targetNodeId);
    if (!targetNode || !targetNode.sdr) {
      return { updatedSDR: SDR.acquire(), attentionEntropy: 0, neighborCount: 0, headAttentions: [] };
    }

    const hops = options.hops || this.iterations || 2;
    const numHeads = options.heads || this.numHeads || 4;
    const leakySlope = options.alphaLeaky || 0.2;
    const residualWeight = options.residualWeight !== undefined ? options.residualWeight : 0.4;

    // 1. Gather multi-hop neighborhood
    const visited = new Set([targetNodeId]);
    let currentFrontier = [targetNodeId];
    const neighborEdges = []; // Array<{ source: string, target: string, edgeSDR: SDR }>

    for (let h = 0; h < hops; h++) {
      const nextFrontier = [];
      for (const uId of currentFrontier) {
        const uNode = graphManager.nodes.get(uId);
        if (!uNode || !uNode.oIds) continue;

        for (let idx = 0; idx < uNode.oIds.length; idx++) {
          const vId = uNode.oIds[idx];
          const rel = (uNode.oRels && uNode.oRels[idx]) || "rel";
          const vNode = graphManager.nodes.get(vId);
          if (vNode && vNode.sdr) {
            neighborEdges.push({
              source: uId,
              target: vId,
              targetNode: vNode,
              edgeSDR: SDR.simHash(`EDGE_${rel}`)
            });
            if (!visited.has(vId)) {
              visited.add(vId);
              nextFrontier.push(vId);
            }
          }
        }
      }
      currentFrontier = nextFrontier;
    }

    const distinctNeighbors = Array.from(visited).filter(id => id !== targetNodeId);
    if (distinctNeighbors.length === 0) {
      return {
        updatedSDR: targetNode.sdr.clone(),
        attentionEntropy: 0,
        neighborCount: 0,
        headAttentions: []
      };
    }

    // 2. Multi-Head Attention computation
    const headResults = [];
    const headAttentions = [];
    let totalEntropy = 0;

    for (let head = 0; head < numHeads; head++) {
      const headShiftQ = (head * 5) % 32;
      const headShiftK = (head * 7 + 3) % 32;

      // Project target node query h_i
      const querySDR = SDR.acquire();
      for (let w = 0; w < 8; w++) {
        querySDR.b[w] = ((targetNode.sdr.b[w] << headShiftQ) | (targetNode.sdr.b[w] >>> (32 - headShiftQ))) >>> 0;
      }

      // Compute attention logits for all neighbors: e_j = LeakyReLU( Sim( Q, K_j ⊕ E_j ) )
      const rawLogits = new Float32Array(distinctNeighbors.length);
      let maxLogit = -Infinity;

      for (let nIdx = 0; nIdx < distinctNeighbors.length; nIdx++) {
        const nId = distinctNeighbors[nIdx];
        const nNode = graphManager.nodes.get(nId);
        const edgeData = neighborEdges.find(e => e.target === nId) || { edgeSDR: null };

        // Key projection
        const keySDR = SDR.acquire();
        for (let w = 0; w < 8; w++) {
          const shiftedK = ((nNode.sdr.b[w] << headShiftK) | (nNode.sdr.b[w] >>> (32 - headShiftK))) >>> 0;
          keySDR.b[w] = edgeData.edgeSDR ? (shiftedK ^ edgeData.edgeSDR.b[w]) >>> 0 : shiftedK;
        }

        const sim = querySDR.hybridSimilarity(keySDR);
        // LeakyReLU activation modulated by Hebbian synaptic weight
        const logit = sim >= 0 ? sim : sim * leakySlope;
        const synWeight = graphManager.bitIntel?.hebbianRefinement
          ? graphManager.bitIntel.hebbianRefinement.getSynapticWeight(targetNodeId, nId)
          : (graphManager.hebbianRefinement ? graphManager.hebbianRefinement.getSynapticWeight(targetNodeId, nId) : 0.0);
        const weightMod = synWeight > 0 ? (0.7 + synWeight * 0.6) : 1.0;
        rawLogits[nIdx] = logit * 3.5 * weightMod; // Temperature & synaptic scaling
        if (rawLogits[nIdx] > maxLogit) maxLogit = rawLogits[nIdx];

        SDR.release(keySDR);
      }

      // Softmax normalization
      let sumExp = 0;
      const alphaWeights = new Float32Array(distinctNeighbors.length);
      for (let nIdx = 0; nIdx < distinctNeighbors.length; nIdx++) {
        const expVal = Math.exp(rawLogits[nIdx] - maxLogit);
        alphaWeights[nIdx] = expVal;
        sumExp += expVal;
      }

      let headEntropy = 0;
      let maxWeight = -1;
      let topNeighbor = distinctNeighbors[0];

      for (let nIdx = 0; nIdx < distinctNeighbors.length; nIdx++) {
        alphaWeights[nIdx] /= (sumExp + 1e-7);
        const p = alphaWeights[nIdx];
        if (p > 1e-6) headEntropy -= p * Math.log2(p);
        if (p > maxWeight) {
          maxWeight = p;
          topNeighbor = distinctNeighbors[nIdx];
        }
      }

      totalEntropy += headEntropy;
      headAttentions.push({ head, topNeighbor, maxWeight });

      // Weighted message aggregation for this head
      const headMsg = SDR.acquire();
      for (let nIdx = 0; nIdx < distinctNeighbors.length; nIdx++) {
        const nNode = graphManager.nodes.get(distinctNeighbors[nIdx]);
        if (alphaWeights[nIdx] > 0.1) {
          headMsg.blendMut(nNode.sdr, alphaWeights[nIdx]);
        }
      }
      headMsg.sparsify(32);
      headResults.push(headMsg);

      SDR.release(querySDR);
    }

    // 3. Multi-Head Bundle Fusion & Residual Skip Connection
    const fusedAttentionMsg = SDR.bundle(headResults);
    for (const hMsg of headResults) SDR.release(hMsg);

    // Residual skip connection: h_i^{(l+1)} = (1 - gamma) * h_i + gamma * fusedAttentionMsg
    const updatedSDR = targetNode.sdr.clone();
    updatedSDR.blendMut(fusedAttentionMsg, 1.0 - residualWeight);
    updatedSDR.sparsify(32);

    SDR.release(fusedAttentionMsg);
    for (const edge of neighborEdges) {
      if (edge.edgeSDR) SDR.release(edge.edgeSDR);
    }

    return {
      updatedSDR,
      attentionEntropy: totalEntropy / numHeads,
      neighborCount: distinctNeighbors.length,
      headAttentions
    };
  }

  /**
   * Global Graph Readout / Pooling (Gilmer et al. MPNN / Xu et al. GIN):
   * Computes a permutation-invariant holistic graph-level embedding over a collection of nodes.
   * @param {Object} graphManager
   * @param {string[]} nodeIds Array of node IDs to pool
   * @param {"bundle"|"mean"|"max"} [poolingMethod="bundle"]
   * @returns {{ graphSDR: SDR, nodeCount: number, sparsity: number }}
   */
  computeGraphEmbedding(graphManager, nodeIds = [], poolingMethod = "bundle") {
    if (!graphManager || !graphManager.nodes || !Array.isArray(nodeIds) || nodeIds.length === 0) {
      return { graphSDR: SDR.acquire(), nodeCount: 0, sparsity: 0 };
    }

    const nodeSDRs = [];
    for (const id of nodeIds) {
      const n = graphManager.nodes.get(id);
      if (n && n.sdr) nodeSDRs.push(n.sdr);
    }

    if (nodeSDRs.length === 0) {
      return { graphSDR: SDR.acquire(), nodeCount: 0, sparsity: 0 };
    }

    const graphSDR = SDR.acquire();

    if (poolingMethod === "bundle") {
      const bundled = SDR.bundle(nodeSDRs);
      graphSDR.copyFrom(bundled);
      SDR.release(bundled);
    } else if (poolingMethod === "max") {
      // Bitwise OR across all nodes
      for (const sdr of nodeSDRs) {
        for (let w = 0; w < 8; w++) {
          graphSDR.b[w] = (graphSDR.b[w] | sdr.b[w]) >>> 0;
        }
      }
      graphSDR.sparsify(32);
    } else {
      // Bitwise bitsliced threshold matrix (majority vote)
      const bufMatrix = nodeSDRs.map(s => s.b);
      const threshold = Math.max(1, Math.floor(nodeSDRs.length * 0.4));
      Bitwise.bitslicedThresholdMatrix(bufMatrix, threshold, graphSDR.b);
      graphSDR.sparsify(32);
    }

    return {
      graphSDR,
      nodeCount: nodeSDRs.length,
      sparsity: graphSDR.popcount()
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {}
}

