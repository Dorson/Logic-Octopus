import { Sys, Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseTemporalCausalLattice
 * 
 * Implements a high-performance temporal causal inference layer utilizing bit-shifting
 * over discrete firing pattern registers (64-bit integer bitmasks) in the semantic lattice.
 * 
 * Rather than relying on raw edge frequency or static co-occurrence (which confounds
 * symmetric correlation with causation), this engine measures:
 *   1. Directed Temporal Lag Coincidence via bit-shifting: popcount((H_u << \tau) & H_v)
 *   2. Multi-Lag Exponential Discounted Causal Strength: C(u -> v) = \sum_\tau \gamma^\tau Coinc(u -> v, \tau)
 *   3. Asymmetric Net Causal Flow Index: \Delta(u -> v) = [C(u -> v) - C(v -> u)] / [C(u -> v) + C(v -> u) + \epsilon]
 *   4. Optimal Temporal Delay \tau^*(u -> v)
 *   5. Bitwise Transfer Entropy (TE) via exact joint bit distributions (Schreiber 2000)
 *   6. Dynamic edge gating & lattice pruning (distinguishing true causes from confounded correlations).
 */
export class BitwiseTemporalCausalLattice {
  constructor(orchestrator = null, options = {}) {
    this.orchestrator = orchestrator;
    this.maxLag = options.maxLag || 8;
    this.discountFactor = options.discountFactor || 0.75;
    this.flowThreshold = options.flowThreshold || 0.25;
    this.historyBitWidth = options.historyBitWidth || 64; // up to 64 discrete temporal ticks
    this.firingRegisters = new Map(); // nodeId -> BigInt bitmask (64-bit)
    this.currentTick = 0;
    this.totalObservations = 0;
  }

  /**
   * Helper: Calculates Hamming weight (popcount) of a 64-bit BigInt mask.
   * Leverages hardware popcount Sys.pc32 for low and high 32-bit words.
   */
  popcount64(mask) {
    if (!mask || mask === 0n) return 0;
    const low = Number(mask & 0xffffffffn);
    const high = Number((mask >> 32n) & 0xffffffffn);
    return Sys.pc32(low) + Sys.pc32(high);
  }

  /**
   * Records a firing event for a node at a specific tick (or the current tick).
   * @param {string|number} nodeId Node identifier in the semantic lattice
   * @param {number} [tick] Time tick (0..63). Defaults to this.currentTick
   */
  recordFiring(nodeId, tick = null) {
    const t = tick !== null ? tick : this.currentTick;
    const bitPos = BigInt(t % this.historyBitWidth);
    const prev = this.firingRegisters.get(nodeId) || 0n;
    this.firingRegisters.set(nodeId, prev | (1n << bitPos));
    this.totalObservations++;
  }

  /**
   * Batch records firing events from an array of activations.
   * @param {Array<{ node: string|number, tick: number }>} events
   */
  recordFiringBatch(events = []) {
    for (const ev of events) {
      if (ev && ev.node !== undefined && ev.tick !== undefined) {
        this.recordFiring(ev.node, ev.tick);
      }
    }
  }

  /**
   * Advances the global temporal clock by 1 tick, optionally sliding histories.
   */
  advanceTick() {
    this.currentTick = (this.currentTick + 1) % this.historyBitWidth;
  }

  /**
   * Resets all firing registers.
   */
  clear() {
    this.firingRegisters.clear();
    this.currentTick = 0;
    this.totalObservations = 0;
  }

  /**
   * Computes the temporal lag coincidence: how many times node V fired exactly \tau ticks after node U.
   * Achieved in O(1) bitwise operations: popcount((H_u << \tau) & H_v).
   * @param {BigInt} maskU Firing history bitmask of node U
   * @param {BigInt} maskV Firing history bitmask of node V
   * @param {number} tau Temporal delay / lag in ticks (\tau >= 1)
   * @returns {number} Coincidence count
   */
  computeLagCoincidence(maskU, maskV, tau) {
    if (!maskU || !maskV || tau < 0) return 0;
    if (tau === 0) return this.popcount64(maskU & maskV);
    const shifted = (maskU << BigInt(tau)) & 0xffffffffffffffffn;
    return this.popcount64(shifted & maskV);
  }

  /**
   * Computes exact Schreiber Transfer Entropy TE(U -> V) from bitwise firing distributions.
   * Uses bitwise popcounts to compute p(V_t, V_{t-1}, U_{t-\tau}) across the temporal history.
   * @param {BigInt} maskU
   * @param {BigInt} maskV
   * @param {number} tau
   * @returns {number} Transfer entropy in bits
   */
  computeBitwiseTransferEntropy(maskU, maskV, tau = 1) {
    if (!maskU || !maskV || tau <= 0) return 0;
    const N = 64 - Math.max(1, tau);
    if (N <= 0) return 0;

    const shiftedU = (maskU << BigInt(tau)) & 0xffffffffffffffffn;
    const shiftedV1 = (maskV << 1n) & 0xffffffffffffffffn; // V at t-1
    const validMask = ((1n << BigInt(N)) - 1n) << BigInt(Math.max(1, tau));

    // Evaluate 8 configurations for (v_t, v_{t-1}, u_{t-\tau})
    const jointCounts = new Float64Array(8); // [u << 2 | v_prev << 1 | v_curr]
    let totalSamples = 0;

    for (let uBit = 0; uBit <= 1; uBit++) {
      const uFilter = uBit === 1 ? shiftedU : (~shiftedU & 0xffffffffffffffffn);
      for (let vpBit = 0; vpBit <= 1; vpBit++) {
        const vpFilter = vpBit === 1 ? shiftedV1 : (~shiftedV1 & 0xffffffffffffffffn);
        for (let vcBit = 0; vcBit <= 1; vcBit++) {
          const vcFilter = vcBit === 1 ? maskV : (~maskV & 0xffffffffffffffffn);
          const combined = uFilter & vpFilter & vcFilter & validMask;
          const count = this.popcount64(combined);
          const idx = (uBit << 2) | (vpBit << 1) | vcBit;
          jointCounts[idx] = count;
          totalSamples += count;
        }
      }
    }

    if (totalSamples === 0) return 0;

    // Marginal counts
    const p_v_vp_u = new Float64Array(8);
    const p_vp_u = new Float64Array(4); // [u << 1 | vp]
    const p_v_vp = new Float64Array(4); // [vp << 1 | v]
    const p_vp = new Float64Array(2);   // [vp]

    for (let i = 0; i < 8; i++) {
      p_v_vp_u[i] = jointCounts[i] / totalSamples;
      const u = (i >> 2) & 1;
      const vp = (i >> 1) & 1;
      const v = i & 1;

      p_vp_u[(u << 1) | vp] += p_v_vp_u[i];
      p_v_vp[(vp << 1) | v] += p_v_vp_u[i];
      p_vp[vp] += p_v_vp_u[i];
    }

    let te = 0;
    const eps = 1e-12;
    for (let i = 0; i < 8; i++) {
      const pJoint = p_v_vp_u[i];
      if (pJoint < eps) continue;

      const u = (i >> 2) & 1;
      const vp = (i >> 1) & 1;
      const v = i & 1;

      const pCondNum = p_vp_u[(u << 1) | vp] > eps ? pJoint / p_vp_u[(u << 1) | vp] : 0;
      const pCondDenom = p_vp[vp] > eps ? p_v_vp[(vp << 1) | v] / p_vp[vp] : 0;

      if (pCondNum > eps && pCondDenom > eps) {
        te += pJoint * Math.log2(pCondNum / pCondDenom);
      }
    }

    return Math.max(0, te);
  }

  /**
   * Solves temporal firing causal inference between two nodes or across a candidate graph.
   * Computes directional causal strength, reverse feedback, synchronous confounding,
   * net causal flow, optimal delay, and bitwise transfer entropy.
   * 
   * @param {string|number} nodeU Source node
   * @param {string|number} nodeV Target node
   * @param {Object} [options]
   * @returns {Object} Detailed causal analysis
   */
  analyzePairCausality(nodeU, nodeV, options = {}) {
    const maskU = options.maskU !== undefined ? options.maskU : (this.firingRegisters.get(nodeU) || 0n);
    const maskV = options.maskV !== undefined ? options.maskV : (this.firingRegisters.get(nodeV) || 0n);
    const maxLag = options.maxLag || this.maxLag;
    const gamma = options.discountFactor || this.discountFactor;

    const popU = this.popcount64(maskU);
    const popV = this.popcount64(maskV);

    // Synchronous co-firing at lag = 0 (symmetric co-occurrence / potential common confounder)
    const syncCount = this.computeLagCoincidence(maskU, maskV, 0);

    let forwardCausalSum = 0;
    let reverseCausalSum = 0;
    let bestForwardLag = 1;
    let maxForwardCoinc = -1;
    let bestReverseLag = 1;
    let maxReverseCoinc = -1;

    const forwardLagProfile = [];
    const reverseLagProfile = [];

    for (let tau = 1; tau <= maxLag; tau++) {
      const discount = Math.pow(gamma, tau);
      
      const fCoinc = this.computeLagCoincidence(maskU, maskV, tau);
      forwardCausalSum += fCoinc * discount;
      forwardLagProfile.push({ lag: tau, coincidence: fCoinc, weightedScore: fCoinc * discount });
      if (fCoinc > maxForwardCoinc) {
        maxForwardCoinc = fCoinc;
        bestForwardLag = tau;
      }

      const rCoinc = this.computeLagCoincidence(maskV, maskU, tau);
      reverseCausalSum += rCoinc * discount;
      reverseLagProfile.push({ lag: tau, coincidence: rCoinc, weightedScore: rCoinc * discount });
      if (rCoinc > maxReverseCoinc) {
        maxReverseCoinc = rCoinc;
        bestReverseLag = tau;
      }
    }

    // Net Causal Flow Index \Delta(U -> V) \in [-1, 1]
    const totalActivity = forwardCausalSum + reverseCausalSum;
    const netFlow = totalActivity > 0 ? (forwardCausalSum - reverseCausalSum) / (totalActivity + 1.0) : 0.0;

    // Bitwise Transfer Entropy (Schreiber 2000)
    const transferEntropy = this.computeBitwiseTransferEntropy(maskU, maskV, bestForwardLag);
    const reverseTransferEntropy = this.computeBitwiseTransferEntropy(maskV, maskU, bestReverseLag);

    // Confounding Ratio: high synchronous overlap vs directed asymmetric flow
    const confoundingRatio = (forwardCausalSum + reverseCausalSum > 0)
      ? syncCount / (forwardCausalSum + reverseCausalSum + syncCount)
      : (syncCount > 0 ? 1.0 : 0.0);

    const isCausalDirected = netFlow >= this.flowThreshold && transferEntropy > 0.01;
    const isReverseCausal = netFlow <= -this.flowThreshold && reverseTransferEntropy > 0.01;
    const isSymmetricConfounded = !isCausalDirected && !isReverseCausal && syncCount > 0 && confoundingRatio > 0.5;

    return {
      nodeU,
      nodeV,
      popU,
      popV,
      synchronousCoincidence: syncCount,
      confoundingRatio: parseFloat(confoundingRatio.toFixed(4)),
      forwardCausalStrength: parseFloat(forwardCausalSum.toFixed(4)),
      reverseCausalStrength: parseFloat(reverseCausalSum.toFixed(4)),
      netCausalFlow: parseFloat(netFlow.toFixed(4)),
      optimalDelay: bestForwardLag,
      peakForwardCoincidence: maxForwardCoinc,
      optimalReverseDelay: bestReverseLag,
      peakReverseCoincidence: maxReverseCoinc,
      transferEntropy: parseFloat(transferEntropy.toFixed(5)),
      reverseTransferEntropy: parseFloat(reverseTransferEntropy.toFixed(5)),
      isCausalDirected,
      isReverseCausal,
      isSymmetricConfounded,
      relationshipType: isCausalDirected ? "DIRECTED_CAUSE" : (isReverseCausal ? "REVERSE_CAUSE" : (isSymmetricConfounded ? "CONFOUNDED_COOCCURRENCE" : "INDEPENDENT")),
      forwardLagProfile,
      reverseLagProfile
    };
  }

  /**
   * Evaluates directional causal relationship between two nodes or action operators.
   * Alias for analyzePairCausality matching GoalManager expectations.
   * @param {string|number} nodeU
   * @param {string|number} nodeV
   * @param {Object} [options]
   * @returns {Object}
   */
  evaluateCausalRelationship(nodeU, nodeV, options = {}) {
    return this.analyzePairCausality(nodeU, nodeV, options);
  }

  /**
   * Verifies causal directionality and transfer entropy preconditions between consecutive steps.
   * @param {string|number} causeNode
   * @param {string|number} effectNode
   * @returns {{ valid: boolean, netFlow: number, transferEntropy: number, isReverse: boolean, confoundingRatio: number }}
   */
  verifyPreconditionDirectionality(causeNode, effectNode) {
    const analysis = this.analyzePairCausality(causeNode, effectNode);
    return {
      valid: !analysis.isReverseCausal,
      netFlow: analysis.netCausalFlow,
      transferEntropy: analysis.transferEntropy,
      isReverse: analysis.isReverseCausal,
      confoundingRatio: analysis.confoundingRatio
    };
  }

  /**
   * Evaluates the entire semantic lattice or node set, identifying causal relationships
   * and pruning spurious frequency-only edges.
   * 
   * @param {Array<string|number>} nodes List of node identifiers
   * @param {Array<{ node: string|number, tick: number }>} [firingEvents] Optional raw firing logs
   * @param {Object} [options]
   * @returns {Object} Lattice causal inference result
   */
  solveTemporalFiringCausalInference(nodes = [], firingEvents = [], options = {}) {
    const startTime = performance.now();

    // If firing events provided, ingest them
    if (Array.isArray(firingEvents) && firingEvents.length > 0) {
      for (const ev of firingEvents) {
        if (ev && ev.node !== undefined && ev.tick !== undefined) {
          this.recordFiring(ev.node, ev.tick);
        }
      }
    }

    const targetNodes = (nodes && nodes.length > 0) ? nodes : Array.from(this.firingRegisters.keys());
    const n = targetNodes.length;

    const directedCausalEdges = [];
    const confoundedEdges = [];
    const prunedSpuriousEdges = [];

    // Analyze all unique pairs
    for (let i = 0; i < n; i++) {
      const u = targetNodes[i];
      const maskU = this.firingRegisters.get(u) || 0n;
      if (maskU === 0n) continue;

      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const v = targetNodes[j];
        const maskV = this.firingRegisters.get(v) || 0n;
        if (maskV === 0n) continue;

        const analysis = this.analyzePairCausality(u, v, { maskU, maskV, ...options });

        if (analysis.isCausalDirected) {
          directedCausalEdges.push({
            from: u,
            to: v,
            strength: analysis.forwardCausalStrength,
            netFlow: analysis.netCausalFlow,
            delay: analysis.optimalDelay,
            transferEntropy: analysis.transferEntropy
          });
        } else if (analysis.isSymmetricConfounded && i < j) {
          confoundedEdges.push({
            nodeA: u,
            nodeB: v,
            syncCount: analysis.synchronousCoincidence,
            confoundingRatio: analysis.confoundingRatio
          });
          prunedSpuriousEdges.push({
            nodeA: u,
            nodeB: v,
            reason: `High synchronous co-occurrence (${analysis.synchronousCoincidence}) with near-zero directed causal flow (${analysis.netCausalFlow}). Confounded or symmetric association.`
          });
        }
      }
    }

    // Sort directed causal edges by strength descending
    directedCausalEdges.sort((a, b) => b.strength - a.strength);

    const graph = this.orchestrator?.agent?.graph || this.orchestrator?.graph;
    for (let i = 0; i < Math.min(directedCausalEdges.length, 5); i++) {
      const edge = directedCausalEdges[i];
      edge.naturalLanguage = `Temporal causal invariant: "${edge.from}" temporally leads and causes "${edge.to}" with optimal delay \u03c4=${edge.delay} ticks (Transfer Entropy: ${edge.transferEntropy.toFixed(3)}, Net Flow: ${edge.netFlow.toFixed(2)}).`;
      if (graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          edge.naturalLanguage,
          graph,
          { blf: 0.92, temporalCausality: true }
        );
      }
    }

    // Optionally update the underlying BitwiseAdjacencyMatrix
    let adjMatrixUpdated = false;
    if (options.updateAdjacencyMatrix && this.orchestrator && this.orchestrator.adjMatrix) {
      const adj = this.orchestrator.adjMatrix;
      for (const edge of directedCausalEdges) {
        if (typeof adj.addDirectedEdge === "function") {
          adj.addDirectedEdge(edge.from, edge.to);
          adjMatrixUpdated = true;
        }
      }
      for (const pruned of prunedSpuriousEdges) {
        if (typeof adj.removeDirectedEdge === "function") {
          adj.removeDirectedEdge(pruned.nodeA, pruned.nodeB);
          adj.removeDirectedEdge(pruned.nodeB, pruned.nodeA);
        }
      }
    }

    const execTime = performance.now() - startTime;

    return {
      success: true,
      totalNodesEvaluated: n,
      directedCausalEdgesCount: directedCausalEdges.length,
      confoundedEdgesCount: confoundedEdges.length,
      prunedSpuriousEdgesCount: prunedSpuriousEdges.length,
      directedCausalEdges,
      confoundedEdges,
      prunedSpuriousEdges,
      adjMatrixUpdated,
      executionTimeMs: parseFloat(execTime.toFixed(3)),
      explanation: `Bitwise Temporal Firing Causal Lattice: Evaluated ${n} nodes in ${execTime.toFixed(2)}ms. Identified ${directedCausalEdges.length} directed causal edges (mean delay \u03C4\u2248${directedCausalEdges.length > 0 ? (directedCausalEdges.reduce((s, e) => s + e.delay, 0) / directedCausalEdges.length).toFixed(1) : 0} ticks) and pruned ${prunedSpuriousEdges.length} confounded/spurious symmetric edges via bit-shifting lag coincidence and Transfer Entropy.`
    };
  }

  /**
   * Computes the Minimum Feedback Vertex Set (MFVS) across the extracted causal network.
   * Resolves circular causal feedback loops (e.g. A causes B causes C causes A) into a sound DAG.
   * @param {Array<{ from: string|number, to: string|number, strength?: number }>} causalEdges
   * @returns {{ fvs: Set<string|number>, dagEdges: Array<{ from: string|number, to: string|number }>, cyclesBroken: number }}
   */
  computeFeedbackVertexSet(causalEdges = []) {
    const nodes = new Set();
    const adj = new Map();
    const reverseAdj = new Map();

    for (const edge of causalEdges) {
      nodes.add(edge.from);
      nodes.add(edge.to);
      if (!adj.has(edge.from)) adj.set(edge.from, new Set());
      if (!adj.has(edge.to)) adj.set(edge.to, new Set());
      if (!reverseAdj.has(edge.from)) reverseAdj.set(edge.from, new Set());
      if (!reverseAdj.has(edge.to)) reverseAdj.set(edge.to, new Set());

      adj.get(edge.from).add(edge.to);
      reverseAdj.get(edge.to).add(edge.from);
    }

    const nodeList = Array.from(nodes);
    let bestFVS = new Set(nodeList);
    let cyclesBroken = 0;

    const findShortestCycle = (currentNodes) => {
      const visited = new Map();
      for (const u of currentNodes) visited.set(u, 0);

      const dfs = (u, path) => {
        visited.set(u, 1);
        path.push(u);
        const neighbors = adj.get(u) || new Set();
        for (const v of neighbors) {
          if (!visited.has(v)) continue;
          if (visited.get(v) === 1) {
            const cycleStartIdx = path.indexOf(v);
            return path.slice(cycleStartIdx);
          } else if (visited.get(v) === 0) {
            const res = dfs(v, path);
            if (res) return res;
          }
        }
        path.pop();
        visited.set(u, 2);
        return null;
      };

      for (const u of currentNodes) {
        if (visited.get(u) === 0) {
          const c = dfs(u, []);
          if (c) return c;
        }
      }
      return null;
    };

    const branch = (activeNodes, currentFVS) => {
      if (currentFVS.size >= bestFVS.size) return;

      const cycle = findShortestCycle(activeNodes);
      if (!cycle) {
        if (currentFVS.size < bestFVS.size) {
          bestFVS = new Set(currentFVS);
        }
        return;
      }
      cyclesBroken++;

      // Sort by degree descending
      cycle.sort((a, b) => (adj.get(b)?.size || 0) - (adj.get(a)?.size || 0));

      for (const v of cycle) {
        currentFVS.add(v);
        const nextActive = activeNodes.filter((n) => n !== v);
        branch(nextActive, currentFVS);
        currentFVS.delete(v);
      }
    };

    branch(nodeList, new Set());

    const dagEdges = causalEdges.filter(
      (e) => !bestFVS.has(e.from) && !bestFVS.has(e.to)
    );

    return {
      fvs: bestFVS,
      dagEdges,
      cyclesBroken
    };
  }

  /**
   * Decouples the learned temporal causal network into an acyclic Directed Acyclic Graph (DAG).
   * @param {Object} [options]
   * @returns {{ fvs: Set<string|number>, dagEdges: Array<{ from: string|number, to: string|number }> }}
   */
  decoupleToCausalDAG(options = {}) {
    const analysis = this.extractTemporalCausalLattice(options);
    const fvsResult = this.computeFeedbackVertexSet(analysis.directedCausalEdges);
    return {
      fvs: fvsResult.fvs,
      dagEdges: fvsResult.dagEdges,
      rawEdges: analysis.directedCausalEdges,
      cyclesBroken: fvsResult.cyclesBroken
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.firingRegisters.clear();
    this.orchestrator = null;
  }
}
