import { SDR } from "../core/structs.js";
import { Sys, Bitwise, RNG } from "../utils.js";
import { bus } from "../bus.js";

/**
 * BitwiseHebbianWeightRefinement
 * 
 * Implements a dynamic, self-strengthening semantic network topology using
 * bitwise AND/OR logic gates and Bienenstock-Cooper-Munro (BCM) homeostatic
 * Hebbian plasticity over Sparse Distributed Representations (SDRs).
 * 
 * Capabilities:
 * 1. Bitwise Co-Activation Analysis via AND/OR Gates:
 *    - AND Gate (S_u & S_v): Quantifies instantaneous feature co-occurrence / synaptic potentiation.
 *    - OR Gate (S_u | S_v): Quantifies total receptive semantic scope.
 *    - Jaccard Coincidence: Popcount(S_u & S_v) / Popcount(S_u | S_v).
 * 2. Dynamic Synaptic Plasticity (LTP/LTD):
 *    - Long-Term Potentiation (LTP): Asymmetric reinforcement modulated by context resonance.
 *    - Long-Term Depression (LTD): Homosynaptic and heterosynaptic activity-dependent decay.
 * 3. Dynamic Structural Plasticity (Synaptogenesis & Pruning):
 *    - Synaptogenesis: Automatically creates semantic highways when unlinked pairs show persistent co-activation.
 *    - Pruning: Automatically purges weak, depressed synaptic links to maintain high topology efficiency.
 * 4. BCM Homeostatic Thresholding:
 *    - Sliding modification threshold prevents runaway excitation and keeps synaptic weights bounded.
 */
export class BitwiseHebbianWeightRefinement {
  constructor(orchestrator = null) {
    this.orchestrator = orchestrator;
    
    // Synapse table: edgeKey (string 'uId:vId') -> SynapseRecord
    this.synapses = new Map();
    
    // Configuration Parameters
    this.learningRateLTP = 0.18;      // Learning rate for potentiation
    this.decayRateLTD = 0.04;         // Learning rate for depression
    this.synaptogenesisThreshold = 0.52; // Overlap threshold to create new edges
    this.pruneThreshold = 0.08;       // Weight below which inactive edges are pruned
    this.maxWeight = 1.0;
    this.minWeight = 0.01;
    this.bcmSlidingThreshold = 0.45;  // BCM modification threshold
    
    // Performance metrics
    this.totalPotentiations = 0;
    this.totalDepressions = 0;
    this.totalSynaptogeneses = 0;
    this.totalPrunings = 0;
    this._lastRefineTime = Date.now();
  }

  /**
   * Generates a deterministic canonical edge key.
   * @param {number|string} uId Source node ID
   * @param {number|string} vId Target node ID
   * @returns {string}
   */
  _edgeKey(uId, vId) {
    return `${uId}:${vId}`;
  }

  /**
   * Retrieves the current synaptic weight between two nodes.
   * @param {number|string} uId
   * @param {number|string} vId
   * @returns {number}
   */
  getSynapticWeight(uId, vId) {
    const key = this._edgeKey(uId, vId);
    const syn = this.synapses.get(key);
    return syn ? syn.weight : 0.0;
  }

  /**
   * Sets or initializes synaptic weight between two nodes.
   * @param {number|string} uId
   * @param {number|string} vId
   * @param {number} weight
   * @param {string} [relation="associates_with"]
   */
  setSynapticWeight(uId, vId, weight, relation = "associates_with") {
    const key = this._edgeKey(uId, vId);
    const clamped = Math.max(this.minWeight, Math.min(this.maxWeight, weight));
    let syn = this.synapses.get(key);
    if (!syn) {
      syn = {
        uId,
        vId,
        weight: clamped,
        coactivations: 1,
        lastFired: Date.now(),
        ltpAccumulator: 0,
        relation
      };
      this.synapses.set(key, syn);
    } else {
      syn.weight = clamped;
      syn.lastFired = Date.now();
      if (relation) syn.relation = relation;
    }
    return syn.weight;
  }

  /**
   * Evaluates bitwise AND/OR co-activation metrics between two SDRs.
   * Uses 256-bit word-level parallel logic operations.
   * @param {SDR} sdrU Pre-synaptic SDR
   * @param {SDR} sdrV Post-synaptic SDR
   * @param {SDR} [contextSDR] Optional active context SDR
   * @returns {{ andCount: number, orCount: number, jaccard: number, contextResonance: number }}
   */
  evaluateBitwiseCoactivation(sdrU, sdrV, contextSDR = null) {
    if (!sdrU || !sdrV || !sdrU.b || !sdrV.b) {
      return { andCount: 0, orCount: 1, jaccard: 0, contextResonance: 0 };
    }

    let andCount = 0;
    let orCount = 0;
    let ctxCoactivation = 0;
    const hasCtx = contextSDR && contextSDR.b;

    for (let w = 0; w < 8; w++) {
      const uWord = sdrU.b[w];
      const vWord = sdrV.b[w];
      
      // Bitwise AND Gate (instantaneous feature concurrence)
      const andWord = (uWord & vWord) >>> 0;
      // Bitwise OR Gate (union semantic scope)
      const orWord = (uWord | vWord) >>> 0;

      andCount += Sys.pc32(andWord);
      orCount += Sys.pc32(orWord);

      if (hasCtx && andWord !== 0) {
        const ctxWord = contextSDR.b[w];
        ctxCoactivation += Sys.pc32((andWord & ctxWord) >>> 0);
      }
    }

    const safeOr = Math.max(1, orCount);
    const jaccard = andCount / safeOr;
    const contextResonance = andCount > 0 ? (ctxCoactivation / andCount) : 0;

    return { andCount, orCount, jaccard, contextResonance };
  }

  /**
   * Reinforces or updates a single synaptic link based on bitwise Hebbian rules.
   * W(t+1) = W(t) + eta * [Jaccard(u,v) * (1 + 0.5 * ContextResonance) - BCM_Threshold] * (1 - W(t))
   * @param {Object} nodeU Source/pre-synaptic node
   * @param {Object} nodeV Target/post-synaptic node
   * @param {SDR} [contextSDR]
   * @param {Object} [options]
   * @returns {{ weight: number, delta: number, jaccard: number, potentiated: boolean }}
   */
  reinforceSemanticLink(nodeU, nodeV, contextSDR = null, options = {}) {
    if (!nodeU || !nodeV || !nodeU.sdr || !nodeV.sdr) {
      return { weight: 0, delta: 0, jaccard: 0, potentiated: false };
    }

    const uId = nodeU.id;
    const vId = nodeV.id;
    const key = this._edgeKey(uId, vId);
    
    let syn = this.synapses.get(key);
    if (!syn) {
      syn = {
        uId,
        vId,
        weight: options.initialWeight || 0.35,
        coactivations: 0,
        lastFired: Date.now(),
        ltpAccumulator: 0,
        relation: options.relation || "associates_with"
      };
      this.synapses.set(key, syn);
    }

    const { andCount, orCount, jaccard, contextResonance } = this.evaluateBitwiseCoactivation(
      nodeU.sdr,
      nodeV.sdr,
      contextSDR
    );

    // Activity modulation based on firing rates
    const actU = typeof nodeU.act === "number" ? nodeU.act : 0.5;
    const actV = typeof nodeV.act === "number" ? nodeV.act : 0.5;
    const jointActivation = Math.sqrt(Math.max(0.01, actU * actV));

    // Dynamic BCM sliding threshold: higher average weights require stronger alignment to potentiate
    const effectiveDrive = (jaccard * (1.0 + 0.4 * contextResonance) * jointActivation) - (this.bcmSlidingThreshold * 0.2);

    let delta = 0;
    let potentiated = false;

    if (effectiveDrive > 0) {
      // Long-Term Potentiation (LTP) with soft ceiling saturation
      delta = this.learningRateLTP * effectiveDrive * (this.maxWeight - syn.weight);
      syn.weight = Math.min(this.maxWeight, syn.weight + delta);
      syn.coactivations++;
      syn.ltpAccumulator += delta;
      syn.lastFired = Date.now();
      this.totalPotentiations++;
      potentiated = true;
    } else {
      // Homosynaptic Depression (LTD) when co-activation fails or is incongruent
      delta = -this.decayRateLTD * Math.abs(effectiveDrive) * (syn.weight - this.minWeight);
      syn.weight = Math.max(this.minWeight, syn.weight + delta);
      this.totalDepressions++;
    }

    // Adaptive BCM threshold update: track running average activation
    this.bcmSlidingThreshold = (this.bcmSlidingThreshold * 0.95) + (syn.weight * 0.05);

    return {
      weight: syn.weight,
      delta,
      jaccard,
      potentiated
    };
  }

  /**
   * Refines the active semantic network topology across a set of active firing nodes.
   * Performs:
   * 1. Hebbian reinforcement of existing semantic edges.
   * 2. Structural Synaptogenesis for unlinked nodes with strong bitwise coincidence.
   * 3. Homeostatic weight updates across the adjacency matrix.
   * @param {Array<Object>} activeNodes Active concept nodes in current cognitive frame
   * @param {SDR} [contextSDR] Current working memory or context SDR
   * @param {Object} [graph] GraphManager instance
   * @param {Object} [options]
   * @returns {{ reinforcedEdges: number, newSynapses: number, avgWeight: number }}
   */
  refineActiveTopology(activeNodes = [], contextSDR = null, graph = null, options = {}) {
    if (!activeNodes || activeNodes.length < 2) {
      return { reinforcedEdges: 0, newSynapses: 0, avgWeight: 0 };
    }

    const g = graph || this.orchestrator?.agent?.graph || (typeof window !== "undefined" ? window.agent?.graph : null);
    const adjMatrix = this.orchestrator?.adjMatrix || g?.bitIntel?.adjMatrix || null;
    
    let reinforcedEdges = 0;
    let newSynapses = 0;
    let totalWeight = 0;
    let count = 0;

    const maxPairs = Math.min(options.maxPairs || 32, activeNodes.length);
    const nodesSlice = activeNodes.slice(0, maxPairs);

    for (let i = 0; i < nodesSlice.length; i++) {
      const nodeU = nodesSlice[i];
      if (!nodeU || !nodeU.sdr) continue;

      for (let j = i + 1; j < nodesSlice.length; j++) {
        const nodeV = nodesSlice[j];
        if (!nodeV || !nodeV.sdr || nodeU.id === nodeV.id) continue;

        // Check if edge already exists in graph
        const hasExistingEdge = g ? (nodeU.oIds && nodeU.oIds.includes(nodeV.id)) : false;

        const res = this.reinforceSemanticLink(nodeU, nodeV, contextSDR, options);
        totalWeight += res.weight;
        count++;

        if (hasExistingEdge) {
          reinforcedEdges++;
          // Update weight in adjacency matrix if supported
          if (adjMatrix && adjMatrix.updateEdgeWeight) {
            adjMatrix.updateEdgeWeight(nodeU.id, nodeV.id, res.weight);
          }
        } else if (res.jaccard >= this.synaptogenesisThreshold && res.weight >= 0.48) {
          // Dynamic Structural Synaptogenesis: Create semantic highway between strongly correlated concepts
          if (g && typeof g.addNeighbor === "function") {
            const rel = res.jaccard > 0.75 ? "strongly_associates_with" : "co_occurs_with";
            const added = g.addNeighbor(nodeU, nodeV.id, nodeV.lbl, rel);
            if (added) {
              this.setSynapticWeight(nodeU.id, nodeV.id, res.weight, rel);
              this.totalSynaptogeneses++;
              newSynapses++;
              if (adjMatrix && typeof adjMatrix.addEdge === "function") {
                adjMatrix.addEdge(nodeU.id, nodeV.id);
              }
              bus.emit("SYS_LOG", {
                type: "META",
                msg: `Hebbian Synaptogenesis: Dynamic semantic link formed between [${nodeU.lbl}] and [${nodeV.lbl}] (Jaccard: ${(res.jaccard * 100).toFixed(1)}%, Weight: ${res.weight.toFixed(2)}).`
              });
            }
          }
        }
      }
    }

    this._lastRefineTime = Date.now();
    const avgWeight = count > 0 ? (totalWeight / count) : 0;

    return {
      reinforcedEdges,
      newSynapses,
      avgWeight
    };
  }

  /**
   * Homeostatic Synaptic Pruning & LTD Decay.
   * Gradually decays dormant synapses and removes dead or sub-threshold links
   * from the knowledge graph and adjacency matrix.
   * @param {Object} [graph] GraphManager instance
   * @param {number} [decayFactor=0.05]
   * @returns {{ prunedCount: number, activeSynapses: number }}
   */
  pruneDepressedSynapses(graph = null, decayFactor = 0.05) {
    const g = graph || this.orchestrator?.agent?.graph || (typeof window !== "undefined" ? window.agent?.graph : null);
    const adjMatrix = this.orchestrator?.adjMatrix || g?.bitIntel?.adjMatrix || null;
    const now = Date.now();
    let prunedCount = 0;

    for (const [key, syn] of this.synapses.entries()) {
      const elapsed = now - syn.lastFired;
      // Inactive decay after 15 seconds of non-firing
      if (elapsed > 15000) {
        syn.weight = Math.max(this.minWeight, syn.weight * (1.0 - decayFactor));
        this.totalDepressions++;
      }

      // Check if synapse is below pruning threshold and has been inactive
      if (syn.weight < this.pruneThreshold && elapsed > 45000) {
        this.synapses.delete(key);
        prunedCount++;
        this.totalPrunings++;

        // Prune from GraphManager and AdjacencyMatrix
        if (g && typeof g.removeNeighbor === "function") {
          const uNode = g.nodes.get(syn.uId);
          if (uNode) {
            g.removeNeighbor(uNode, syn.vId);
          }
        }
        if (adjMatrix && typeof adjMatrix.removeEdge === "function") {
          adjMatrix.removeEdge(syn.uId, syn.vId);
        }
      }
    }

    return {
      prunedCount,
      activeSynapses: this.synapses.size
    };
  }

  /**
   * Synthesizes an articulate natural language report of the Hebbian synaptic topology state.
   * @returns {string}
   */
  synthesizeRefinementReport() {
    let potentCount = 0;
    let moderateCount = 0;
    let weakCount = 0;
    let totalWeight = 0;

    for (const syn of this.synapses.values()) {
      totalWeight += syn.weight;
      if (syn.weight >= 0.7) potentCount++;
      else if (syn.weight >= 0.3) moderateCount++;
      else weakCount++;
    }

    const total = this.synapses.size;
    const avgWeight = total > 0 ? (totalWeight / total) : 0;

    return `Hebbian Synaptic Topology Summary: ${total} tracked semantic links (Avg Weight: ${avgWeight.toFixed(2)}). ` +
      `Distribution: [Potent: ${potentCount}, Moderate: ${moderateCount}, Weak: ${weakCount}]. ` +
      `Lifecycle stats: ${this.totalPotentiations} potentiations (LTP), ${this.totalDepressions} depressions (LTD), ` +
      `${this.totalSynaptogeneses} dynamic synaptogeneses, ${this.totalPrunings} pruned links.`;
  }

  /**
   * Destroys and cleans up memory buffers.
   */
  destroy() {
    this.synapses.clear();
  }
}
