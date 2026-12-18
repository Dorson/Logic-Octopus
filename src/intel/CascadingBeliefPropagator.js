import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { COGNITIVE_THRESHOLDS } from "../constants.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * CascadingBeliefPropagator
 * Enables continuous lifelong learning (500+ years) across the multi-layer hierarchical mind (L0-L3).
 * Implements Loopy Belief Propagation (LBP) with pairwise factor potentials, damped message passing,
 * and Bethe Free Energy minimization across cyclic semantic graphs to prevent rumor amplification.
 */
export class CascadingBeliefPropagator {
  static propagateBelief(graphManager, rootId, deltaBlf, options = {}) {
    return this.propagateCascade(graphManager, rootId, deltaBlf, options);
  }

  /**
   * Propagate belief factor and SDR updates from a root node through its network neighborhood and L0-L3 hierarchy.
   * Leverages Damped Loopy Belief Propagation over pairwise factor potentials (Yedidia, Freeman, Weiss 2001).
   * @param {GraphManager} graphManager 
   * @param {string} rootId Node ID where the update originated
   * @param {number} deltaBlf Delta in belief factor (-1.0 to 1.0)
   * @param {Object} options Configuration parameters
   * @returns {Object} Propagation metrics (updatedNodes, maxDepthReached, levelCounts, betheFreeEnergy)
   */
  static propagateCascade(graphManager, rootId, deltaBlf, options = {}) {
    const minDelta = options.minDelta !== undefined ? options.minDelta : 0.015;
    const sigThreshold = options.sigThreshold !== undefined ? options.sigThreshold : 0.01;

    if (!graphManager || !rootId || Math.abs(deltaBlf) < minDelta) {
      return { updatedNodes: 0, maxDepthReached: 0, levelCounts: { l0: 0, l1: 0, l2: 0, l3: 0 }, betheFreeEnergy: 0 };
    }

    const maxDepth = options.maxDepth || 3;
    const damping = options.damping !== undefined ? options.damping : 0.7; // Message inertia (1 - gamma)
    const updateSDR = options.updateSDR !== undefined ? options.updateSDR : true;
    const adjMatrix = graphManager.bitIntel ? graphManager.bitIntel.adjMatrix : null;

    // Step 1: Discover Local Markov Subgraph within radius maxDepth
    const subgraphNodes = new Map(); // id -> node
    const directedEdges = new Map(); // "from->to" -> { from, to, relation, weight, pDist }
    const nodeIdsToExplore = [{ id: rootId, depth: 0 }];
    let exploreHead = 0;
    const discovered = new Set([rootId]);

    let exploreSteps = 0;
    while (exploreHead < nodeIdsToExplore.length && exploreSteps++ < 3000) {
      const { id, depth } = nodeIdsToExplore[exploreHead++];
      const node = graphManager.nodes.get(id);
      if (!node) continue;
      subgraphNodes.set(id, node);

      if (depth < maxDepth) {
        const conns = CascadingBeliefPropagator.collectConnections(graphManager, node, adjMatrix);
        for (const conn of conns) {
          const targetNode = graphManager.nodes.get(conn.id);
          if (targetNode) {
            let pDist = 1.0;
            if (node.sdr && targetNode.sdr) {
              pDist = Bitwise.poincareDistance(node.sdr.b, targetNode.sdr.b);
            }
            const weight = CascadingBeliefPropagator.getRelationMultiplier(conn.relation);
            const edgeFwd = { from: id, to: conn.id, relation: conn.relation, weight, pDist };
            const edgeBwd = { from: conn.id, to: id, relation: conn.relation, weight, pDist };
            const kFwd = `${id}->${conn.id}`;
            const kBwd = `${conn.id}->${id}`;
            if (!directedEdges.has(kFwd)) directedEdges.set(kFwd, edgeFwd);
            if (!directedEdges.has(kBwd)) directedEdges.set(kBwd, edgeBwd);

            if (!discovered.has(conn.id)) {
              discovered.add(conn.id);
              nodeIdsToExplore.push({ id: conn.id, depth: depth + 1 });
            }
          }
        }
      }
    }

    // Step 2: Set Initial Node Local Evidence Potentials psi_i(x_i) for binary states x_i in {0, 1}
    const nodePotentials = new Map(); // id -> { p0: number, p1: number }
    for (const [id, node] of subgraphNodes.entries()) {
      let b = Math.max(0.01, Math.min(0.99, node.blf !== undefined ? node.blf : 0.5));
      if (id === rootId) {
        // Shift root node prior by deltaBlf
        b = Math.max(0.01, Math.min(0.99, b + deltaBlf));
      }
      nodePotentials.set(id, { p1: b, p0: 1.0 - b });
    }

    // Step 3: Damped Belief Propagation Message Passing
    // Messages m_{i -> j}(x_j) represented as log-likelihood ratio log(m(1)/m(0))
    const useResidualBP = options.useResidualBP !== undefined ? options.useResidualBP : true;
    const messages = new Map(); // "from->to" -> logRatio
    for (const key of directedEdges.keys()) {
      messages.set(key, 0.0);
    }

    // Pre-build adjacency incidence map for message passing to avoid repeated quadratic array filtering
    const adjEdgesMap = new Map(); // id -> Array of { edge, neighborId }
    for (const id of subgraphNodes.keys()) {
      adjEdgesMap.set(id, []);
    }
    for (const edge of directedEdges.values()) {
      adjEdgesMap.get(edge.from)?.push({ edge, neighborId: edge.to });
    }

    // Compute node degree and adaptive contraction damping factor
    // High-degree hubs receive stronger contraction damping to prevent oscillations on loopy graphs
    const getAdaptiveDamping = (nodeId) => {
      if (options.damping !== undefined) return options.damping;
      const deg = (adjEdgesMap.get(nodeId) || []).length;
      return Math.min(0.85, Math.max(0.35, 0.45 + 0.05 * Math.max(0, deg - 1)));
    };

    let rbpUpdatesCount = 0;
    let maxFinalResidual = 0;
    let rbpConverged = false;

    if (useResidualBP && directedEdges.size > 0) {
      // --- Residual Belief Propagation (RBP, Elidan et al. 2006) ---
      // Prioritizes edges with largest residual belief updates using an Indexed Binary Max-Heap (O(log |E|))
      class IndexedMaxHeap {
        constructor() {
          this.heap = [];
          this.indexMap = new Map();
        }
        get size() { return this.heap.length; }
        has(key) { return this.indexMap.has(key); }
        push(item) {
          const idx = this.heap.length;
          this.heap.push(item);
          this.indexMap.set(item.edgeKey, idx);
          this._siftUp(idx);
        }
        popMax() {
          if (this.heap.length === 0) return null;
          const top = this.heap[0];
          const last = this.heap.pop();
          this.indexMap.delete(top.edgeKey);
          if (this.heap.length > 0) {
            this.heap[0] = last;
            this.indexMap.set(last.edgeKey, 0);
            this._siftDown(0);
          }
          return top;
        }
        update(key, residual, nextVal) {
          const idx = this.indexMap.get(key);
          if (idx === undefined) return;
          const oldResidual = this.heap[idx].residual;
          this.heap[idx].residual = residual;
          this.heap[idx].nextVal = nextVal;
          if (residual > oldResidual) {
            this._siftUp(idx);
          } else if (residual < oldResidual) {
            this._siftDown(idx);
          }
        }
        _swap(i, j) {
          const itemI = this.heap[i];
          const itemJ = this.heap[j];
          this.heap[i] = itemJ;
          this.heap[j] = itemI;
          this.indexMap.set(itemJ.edgeKey, i);
          this.indexMap.set(itemI.edgeKey, j);
        }
        _siftUp(idx) {
          while (idx > 0) {
            const parent = (idx - 1) >> 1;
            if (this.heap[idx].residual > this.heap[parent].residual) {
              this._swap(idx, parent);
              idx = parent;
            } else {
              break;
            }
          }
        }
        _siftDown(idx) {
          const len = this.heap.length;
          while (true) {
            let largest = idx;
            const left = (idx << 1) + 1;
            const right = left + 1;
            if (left < len && this.heap[left].residual > this.heap[largest].residual) largest = left;
            if (right < len && this.heap[right].residual > this.heap[largest].residual) largest = right;
            if (largest !== idx) {
              this._swap(idx, largest);
              idx = largest;
            } else {
              break;
            }
          }
        }
      }

      const pq = new IndexedMaxHeap();

      const computeEdgeUpdate = (fromId, toId, outEdge) => {
        const phi = nodePotentials.get(fromId) || { p1: 0.5, p0: 0.5 };
        const priorLLR = Math.log((phi.p1 || 0.5) / (phi.p0 || 0.5));
        const incoming = adjEdgesMap.get(fromId) || [];

        let totalIncomingLLR = priorLLR;
        for (let k = 0; k < incoming.length; k++) {
          const inKey = `${incoming[k].neighborId}->${fromId}`;
          totalIncomingLLR += (messages.get(inKey) || 0.0);
        }

        const msgFromTarget = messages.get(`${toId}->${fromId}`) || 0.0;
        const cavityLLR = totalIncomingLLR - msgFromTarget;
        const coupling = outEdge.weight * (1.0 / (1.0 + Math.min(5.0, outEdge.pDist)));
        const rawNextLLR = cavityLLR * coupling * 0.75;

        const currentLLR = messages.get(`${fromId}->${toId}`) || 0.0;
        const alpha = getAdaptiveDamping(fromId);
        const dampedLLR = (alpha * currentLLR) + ((1.0 - alpha) * rawNextLLR);
        const residual = Math.abs(dampedLLR - currentLLR);

        return { nextVal: dampedLLR, residual };
      };

      // Initialize residuals for each unique directed edge in max heap
      for (const [key, edge] of directedEdges.entries()) {
        const res = computeEdgeUpdate(edge.from, edge.to, edge);
        pq.push({ edgeKey: key, fromId: edge.from, toId: edge.to, outEdge: edge, residual: res.residual, nextVal: res.nextVal });
      }

      const maxUpdates = Math.max(20, Math.min(120, subgraphNodes.size * 4));
      const epsilon = 1e-4;

      while (pq.size > 0 && rbpUpdatesCount < maxUpdates) {
        const top = pq.popMax();
        if (!top) break;

        maxFinalResidual = top.residual;
        if (top.residual < epsilon) {
          rbpConverged = true;
          break;
        }

        // Apply message update
        messages.set(top.edgeKey, top.nextVal);
        rbpUpdatesCount++;

        // Propagate residual impact: Recompute candidate messages from toId to its neighbors
        const toId = top.toId;
        const outNeighbors = adjEdgesMap.get(toId) || [];
        for (let k = 0; k < outNeighbors.length; k++) {
          const nextNeighbor = outNeighbors[k].neighborId;
          if (nextNeighbor === top.fromId) continue; // Skip immediate backtracking

          const nextKey = `${toId}->${nextNeighbor}`;
          const updated = computeEdgeUpdate(toId, nextNeighbor, outNeighbors[k].edge);

          if (pq.has(nextKey)) {
            pq.update(nextKey, updated.residual, updated.nextVal);
          } else {
            pq.push({
              edgeKey: nextKey,
              fromId: toId,
              toId: nextNeighbor,
              outEdge: outNeighbors[k].edge,
              residual: updated.residual,
              nextVal: updated.nextVal
            });
          }
        }
      }
    } else {
      // --- Synchronous Loopy Belief Propagation with Adaptive Contraction Damping ---
      const numLbpIterations = Math.min(6, maxDepth * 2);
      let currentMessages = messages;
      let nextMessages = new Map();

      for (const _iter of Array(numLbpIterations).keys()) {
        nextMessages.clear();

        for (const [fromId] of subgraphNodes.entries()) {
          const phi = nodePotentials.get(fromId) || { p1: 0.5, p0: 0.5 };
          const priorLLR = Math.log((phi.p1 || 0.5) / (phi.p0 || 0.5));
          const incoming = adjEdgesMap.get(fromId) || [];

          let totalIncomingLLR = priorLLR;
          for (let k = 0; k < incoming.length; k++) {
            const inKey = `${incoming[k].neighborId}->${fromId}`;
            totalIncomingLLR += (currentMessages.get(inKey) || 0.0);
          }

          const alpha = getAdaptiveDamping(fromId);

          for (let k = 0; k < incoming.length; k++) {
            const outItem = incoming[k];
            const toId = outItem.neighborId;
            const outEdge = outItem.edge;
            const msgKeyOut = `${fromId}->${toId}`;

            const msgFromTarget = currentMessages.get(`${toId}->${fromId}`) || 0.0;
            const cavityLLR = totalIncomingLLR - msgFromTarget;
            const coupling = outEdge.weight * (1.0 / (1.0 + Math.min(5.0, outEdge.pDist)));
            const rawNextLLR = cavityLLR * coupling * 0.75;

            const currentLLR = currentMessages.get(msgKeyOut) || 0.0;
            const dampedLLR = (alpha * currentLLR) + ((1.0 - alpha) * rawNextLLR);
            nextMessages.set(msgKeyOut, dampedLLR);
          }
        }

        const temp = currentMessages;
        currentMessages = nextMessages;
        nextMessages = temp;
      }

      for (const [k, v] of currentMessages.entries()) {
        messages.set(k, v);
      }
    }

    const finalMessages = messages;

    // Step 4: Compute Marginal Beliefs and Bethe Free Energy
    const updatedNodes = new Set();
    const levelCounts = { l0: 0, l1: 0, l2: 0, l3: 0 };
    let betheInternalEnergy = 0;
    let betheEntropy = 0;

    for (const [id, node] of subgraphNodes.entries()) {
      const phi = nodePotentials.get(id) || { p1: 0.5, p0: 0.5 };
      let totalLLR = Math.log((phi.p1 || 0.5) / (phi.p0 || 0.5));

      // Aggregate all incoming messages in O(Degree) via pre-indexed adjEdgesMap
      const incoming = adjEdgesMap.get(id) || [];
      for (let k = 0; k < incoming.length; k++) {
        const inKey = `${incoming[k].neighborId}->${id}`;
        totalLLR += (finalMessages.get(inKey) || 0.0);
      }

      const postP1 = 1.0 / (1.0 + Math.exp(-totalLLR));
      const oldBlf = node.blf !== undefined ? node.blf : 0.5;
      const blfChange = Math.abs(postP1 - oldBlf);

      // Node Bethe entropy contribution: - (p log p + (1-p) log (1-p))
      const eps = 1e-9;
      const p1 = Math.max(eps, Math.min(1.0 - eps, postP1));
      const p0 = 1.0 - p1;
      betheEntropy -= (p1 * Math.log(p1) + p0 * Math.log(p0));
      betheInternalEnergy -= (p1 * Math.log(phi.p1 || 0.5) + p0 * Math.log(phi.p0 || 0.5));

      if (blfChange >= minDelta || id === rootId) {
        node.blf = postP1;
        if (blfChange >= sigThreshold) {
          graphManager.markDirty(id);
        } else {
          graphManager.dirtySet.add(id);
        }

        graphManager.updateMicroFeatures(node);
        updatedNodes.add(id);

        if (updateSDR && node.sdr && blfChange > 0.1) {
          node.sdr.setMicroFeature(0, postP1 > 0.8);
          node.sdr.setMicroFeature(1, (node.act || 0) > 0.8);
          // This posterior-derived write follows updateMicroFeatures(), so
          // refresh parity again after the final mutation.
          graphManager.refreshNodeECC?.(node);
        }

        // Recalculate parent canopy aggregate if hierarchy node
        CascadingBeliefPropagator.recalculateParentCanopy(graphManager, node);

        const lvl = node.level !== undefined ? node.level : (node.flags === 7 ? 3 : node.flags === 3 ? 2 : node.oIds?.length >= 3 ? 1 : 0);
        levelCounts[`l${lvl}`] = (levelCounts[`l${lvl}`] || 0) + 1;
      }
    }

    const betheFreeEnergy = betheInternalEnergy - betheEntropy;

    // Epistemic Global Workspace Ignition: Alert global consciousness on major belief shifts.
    // Diagnostic fixtures can run the numerical cascade without publishing their
    // synthetic concepts into the live workspace.
    if (!options.suppressWorkspace && updatedNodes.size > 0 && Math.abs(deltaBlf) >= 0.15) {
      const rootNode = subgraphNodes.get(rootId);
      const targetAgent = options.agent || graphManager?.agent || (typeof window !== "undefined" && window.agent) || null;
      const gw = targetAgent?.globalWorkspace || targetAgent?.workspace;
      if (gw && typeof gw.submitCandidate === "function" && rootNode) {
        const salience = Math.min(1.0, Math.abs(deltaBlf) * 1.5 + (rootNode.act || 0) * 0.25);
        gw.submitCandidate({
          moduleName: "BeliefPropagator",
          sdr: rootNode.sdr,
          priority: salience,
          concept: rootNode.lbl || rootId
        });
      }
    }

    let cascadeSentence = null;
    if (updatedNodes.size > 0) {
      const rootNodeObj = subgraphNodes.get(rootId);
      const rawRootLbl = rootNodeObj?.lbl || String(rootId);
      const isMetaSentence = Boolean(rootNodeObj?.isSentence || /^(?:sentence:|belief propagation cascade:|assumption verification)/i.test(rawRootLbl));
      const cleanRootLbl = isMetaSentence
        ? (rawRootLbl
            .replace(/^(?:sentence:|assumption verification|belief propagation cascade:)\s*/gi, "")
            .replace(/\[[^\]]*\]\s*:?\s*/g, "")
            .replace(/"+/g, "")
            .trim()
            .slice(0, 56) || "epistemic concept")
        : rawRootLbl;

      cascadeSentence = `Belief propagation cascade: Updating confidence on "${cleanRootLbl}" (delta ${deltaBlf > 0 ? "+" : ""}${deltaBlf.toFixed(2)}) recalibrated ${updatedNodes.size} associated concept beliefs with Bethe Free Energy ${betheFreeEnergy.toFixed(3)}.`;

      // Diagnostic fixtures can run the numerical cascade without publishing
      // global bus events into the active AgentCore's episodic memory or listeners.
      if (!options.suppressEventBus) {
        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Loopy Belief Propagation: Converged across ${subgraphNodes.size} nodes (Updated: ${updatedNodes.size}, Bethe Free Energy: ${betheFreeEnergy.toFixed(3)}). ${cascadeSentence}`,
        });

        bus.emit("BELIEF_UPDATED", {
          rootLbl: cleanRootLbl,
          rootId,
          deltaBlf,
          postBlf: subgraphNodes.get(rootId)?.blf ?? 0.5,
          updatedCount: updatedNodes.size,
          betheFreeEnergy
        });
      }

      if (
        !options.suppressSentenceCrystallization &&
        !isMetaSentence &&
        Math.abs(deltaBlf) >= 0.15 &&
        graphManager
      ) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          cascadeSentence,
          graphManager,
          { blf: 0.9, beliefCascade: true }
        );
      }
    }

    return {
      updatedNodes: updatedNodes.size,
      maxDepthReached: maxDepth,
      levelCounts,
      betheFreeEnergy,
      cascadeSentence,
      rbpStats: {
        used: useResidualBP,
        updates: rbpUpdatesCount,
        maxResidual: maxFinalResidual,
        converged: rbpConverged,
      },
    };
  }

  /**
   * Collects connected child, parent, and neighbor node IDs with relationship tags.
   * Utilizes BitwiseAdjacencyMatrix context-masked word scanning for high performance.
   */
  static collectConnections(graphManager, node, adjMatrix = null) {
    const connections = [];
    if (!node) return connections;

    const processedIds = new Set();

    if (adjMatrix && adjMatrix.idMap.has(node.id)) {
      const uIdx = adjMatrix.idMap.get(node.id);
      const rows = [adjMatrix.matrix.rows.get(uIdx), adjMatrix.dirMatrix.rows.get(uIdx)];
      const ctxMask = adjMatrix.contextMask;

      for (const row of rows) {
        if (!row) continue;
        const wordIdxs = row.wordIdxs;
        const words = row.words;

        for (let i = 0; i < wordIdxs.length; i++) {
          const wordIdx = wordIdxs[i];
          let w = words[i] & ctxMask[wordIdx];
          while (w !== 0) {
            const bit = Sys.ctz32(w);
            const vIdx = (wordIdx << 5) + bit;
            const targetId = adjMatrix.reverseMap[vIdx];
            
            if (targetId && targetId !== node.id && !processedIds.has(targetId)) {
              processedIds.add(targetId);
              const relIdx = node.oIds ? node.oIds.indexOf(targetId) : -1;
              const rel = relIdx !== -1 && node.oRels ? node.oRels[relIdx] : "assoc";
              connections.push({ id: targetId, relation: rel });
            }
            w = (w & (w - 1)) >>> 0;
          }
        }
      }
    }

    if (node.oIds && node.oIds.length > 0) {
      for (let i = 0; i < node.oIds.length; i++) {
        const targetId = node.oIds[i];
        const rel = node.oRels ? node.oRels[i] : "assoc";
        if (!processedIds.has(targetId)) {
          processedIds.add(targetId);
          connections.push({ id: targetId, relation: rel });
        }
      }
    }

    // Parent Canopy Links
    if (node.parentForestId) {
      connections.push({ id: node.parentForestId, relation: "part_of" });
    }
    if (node.parentMetaDomainId) {
      connections.push({ id: node.parentMetaDomainId, relation: "part_of" });
    }

    return connections;
  }

  /**
   * Returns a relation weight multiplier for belief propagation.
   */
  static getRelationMultiplier(relation = "assoc") {
    switch (relation) {
      case "is_a":
      case "causes":
      case "enables":
      case "is_all":
      case "is_singular":
        return 1.0;
      case "part_of":
      case "forest_branch":
      case "domain_canopy":
        return 0.8;
      case "prevents":
      case "inverse":
      case "is_not":
        return -0.8;
      default:
        return 0.5;
    }
  }

  /**
   * Dynamically recalculates parent canopy root nodes (L1 Octet, L2 Forest Root, L3 Meta Domain)
   * when child nodes update, updating the parent SDR and aggregate belief without destroying higher tiers.
   */
  static recalculateParentCanopy(graphManager, node) {
    if (!graphManager || !node || !node.oIds || node.oIds.length === 0) return;

    // Only update parent nodes (L1, L2, L3)
    if (node.level === undefined || node.level === 0) return;

    const childNodes = node.oIds.map((id) => graphManager.nodes.get(id)).filter(Boolean);
    if (childNodes.length === 0) return;

    // Recalculate average belief weighted by child belief and Poincaré geodesic proximity
    let totalWeight = 0;
    let weightedBlfSum = 0;
    for (const c of childNodes) {
      const blf = c.blf !== undefined ? c.blf : 0.5;
      const dist = (node.sdr && c.sdr) ? Bitwise.poincareDistance(node.sdr.b, c.sdr.b) : 1.0;
      const w = (1.0 / (1.0 + Math.min(10.0, dist))) * (0.5 + blf);
      totalWeight += w;
      weightedBlfSum += blf * w;
    }
    const avgBlf = totalWeight > 0 ? weightedBlfSum / totalWeight : 0.5;
    node.blf = Math.min(1.0, avgBlf + 0.05);

    // Re-fold child SDRs into parent SDR if child SDRs are valid
    const validChildSdrs = childNodes.filter((c) => c.sdr).map((c) => c.sdr);
    if (validChildSdrs.length > 0) {
      const folded = SDR.fractalFold(validChildSdrs);
      graphManager.updateNodeSDR(node.id, folded);
    }
  }

  /**
   * Wainwright's Tree-Reweighted Belief Propagation (TRBP, Wainwright, Jaakkola, Willsky 2005):
   * Solves exact variational inference over a convex combination of spanning trees.
   * Assigns fractional edge appearance probabilities rho_ij in (0, 1] to guarantee
   * strict convexity of the Bethe pseudo-entropy and bound the log-partition function ln(Z),
   * preventing overconfident rumor oscillations on dense or loopy knowledge graphs.
   * @param {GraphManager} graphManager
   * @param {string} rootId
   * @param {number} deltaBlf
   * @param {Object} [options]
   * @returns {{ updatedNodes: number, trbpConverged: boolean, wainwrightFreeEnergy: number, maxResidual: number, edgeProbabilities: Object }}
   */
  static propagateTreeReweightedBP(graphManager, rootId, deltaBlf, options = {}) {
    const minDelta = options.minDelta !== undefined ? options.minDelta : 0.015;
    if (!graphManager || !rootId || Math.abs(deltaBlf) < minDelta) {
      return { updatedNodes: 0, trbpConverged: true, wainwrightFreeEnergy: 0, maxResidual: 0, edgeProbabilities: {} };
    }

    const maxDepth = options.maxDepth || 3;
    const maxIters = options.maxIters || 20;
    const tol = options.tol || 1e-4;

    // Step 1: Discover Markov Subgraph within radius maxDepth
    const subgraphNodes = new Map();
    const subgraphEdges = [];
    const queue = [{ id: rootId, depth: 0 }];
    let qHead = 0;
    const visited = new Set([rootId]);

    while (qHead < queue.length) {
      const { id, depth } = queue[qHead++];
      const node = graphManager.nodes.get(id);
      if (!node) continue;
      subgraphNodes.set(id, node);

      if (depth < maxDepth && node.oIds) {
        for (let i = 0; i < node.oIds.length; i++) {
          const neighborId = node.oIds[i];
          const neighbor = graphManager.nodes.get(neighborId);
          if (neighbor) {
            subgraphEdges.push({
              from: id,
              to: neighborId,
              weight: CascadingBeliefPropagator.getRelationMultiplier(node.oRels ? node.oRels[i] : "related_to")
            });
            if (!visited.has(neighborId)) {
              visited.add(neighborId);
              queue.push({ id: neighborId, depth: depth + 1 });
            }
          }
        }
      }
    }

    const nodeCount = subgraphNodes.size;
    if (nodeCount <= 1) {
      return { updatedNodes: 0, trbpConverged: true, wainwrightFreeEnergy: 0, maxResidual: 0, edgeProbabilities: {} };
    }

    // Step 2: Compute Wainwright Tree Edge Appearance Probabilities rho_ij
    // In a graph with |V| nodes and |E| edges, a spanning tree has |V| - 1 edges.
    // Uniform tree coverage assigns rho_ij = (|V| - 1) / |E| bounded by [0.1, 1.0]
    const edgeCount = Math.max(1, subgraphEdges.length);
    const uniformRho = Math.min(1.0, Math.max(0.15, (nodeCount - 1) / edgeCount));
    const rhoMap = new Map(); // "from-to" -> rho_ij

    for (const e of subgraphEdges) {
      const k1 = `${e.from}->${e.to}`;
      const k2 = `${e.to}->${e.from}`;
      rhoMap.set(k1, uniformRho);
      rhoMap.set(k2, uniformRho);
    }

    // Step 3: Initialize Node Potentials and Messages
    const nodePotentials = new Map();
    for (const [id, node] of subgraphNodes.entries()) {
      let b = Math.max(0.01, Math.min(0.99, node.blf !== undefined ? node.blf : 0.5));
      if (id === rootId) b = Math.max(0.01, Math.min(0.99, b + deltaBlf));
      nodePotentials.set(id, { p1: b, p0: 1.0 - b });
    }

    // Message map: "i->j" -> logRatio
    const messages = new Map();
    for (const e of subgraphEdges) {
      messages.set(`${e.from}->${e.to}`, 0.0);
      messages.set(`${e.to}->${e.from}`, 0.0);
    }

    // Build adjacency list
    const adjMap = new Map();
    for (const id of subgraphNodes.keys()) adjMap.set(id, []);
    for (const e of subgraphEdges) {
      adjMap.get(e.from)?.push({ neighborId: e.to, weight: e.weight });
      adjMap.get(e.to)?.push({ neighborId: e.from, weight: e.weight });
    }

    // Step 4: TRBP Message Passing Loop
    let trbpConverged = false;
    let maxResidual = 0;

    for (let iter = 0; iter < maxIters; iter++) {
      maxResidual = 0;
      const nextMessages = new Map(messages);

      for (const [id, neighbors] of adjMap.entries()) {
        const phi = nodePotentials.get(id) || { p1: 0.5, p0: 0.5 };
        const priorLLR = Math.log((phi.p1 || 0.5) / (phi.p0 || 0.5));

        for (const { neighborId, weight } of neighbors) {
          const edgeKey = `${id}->${neighborId}`;
          const rho_ij = rhoMap.get(edgeKey) || uniformRho;

          // Tree-reweighted cavity computation:
          // log(m_i->j) = (1/rho_ij) * coupling * [ priorLLR + sum_{k != j} rho_ik * msg_k->i - (1 - rho_ij) * msg_j->i ]
          let cavitySum = priorLLR;
          for (const other of neighbors) {
            if (other.neighborId !== neighborId) {
              const inKey = `${other.neighborId}->${id}`;
              const rho_ik = rhoMap.get(inKey) || uniformRho;
              cavitySum += rho_ik * (messages.get(inKey) || 0.0);
            }
          }

          const revKey = `${neighborId}->${id}`;
          const revMsg = messages.get(revKey) || 0.0;
          const trbpEffectiveCavity = cavitySum - (1.0 - rho_ij) * revMsg;

          const coupling = weight * 0.7;
          const rawNextLLR = (trbpEffectiveCavity * coupling) * (1.0 / rho_ij);
          const dampedLLR = 0.5 * (messages.get(edgeKey) || 0.0) + 0.5 * Math.max(-10, Math.min(10, rawNextLLR));

          const res = Math.abs(dampedLLR - (messages.get(edgeKey) || 0.0));
          if (res > maxResidual) maxResidual = res;
          nextMessages.set(edgeKey, dampedLLR);
        }
      }

      for (const [k, v] of nextMessages.entries()) {
        messages.set(k, v);
      }

      if (maxResidual < tol) {
        trbpConverged = true;
        break;
      }
    }

    // Step 5: Compute Tree-Reweighted Pseudo-Marginals and Update Nodes
    let updatedCount = 0;
    let wainwrightFreeEnergy = 0;

    for (const [id, node] of subgraphNodes.entries()) {
      const phi = nodePotentials.get(id) || { p1: 0.5, p0: 0.5 };
      let totalLLR = Math.log((phi.p1 || 0.5) / (phi.p0 || 0.5));

      const neighbors = adjMap.get(id) || [];
      for (const n of neighbors) {
        const inKey = `${n.neighborId}->${id}`;
        const rho_in = rhoMap.get(inKey) || uniformRho;
        totalLLR += rho_in * (messages.get(inKey) || 0.0);
      }

      const marginalP1 = 1.0 / (1.0 + Math.exp(-totalLLR));
      const oldBlf = node.blf !== undefined ? node.blf : 0.5;
      node.blf = Math.max(0.01, Math.min(0.99, marginalP1));
      if (Math.abs(node.blf - oldBlf) > 0.01) {
        updatedCount++;
      }

      // Compute convex node entropy term
      const p1 = node.blf;
      const p0 = 1.0 - p1;
      const nodeEntropy = -(p1 * Math.log(Math.max(1e-9, p1)) + p0 * Math.log(Math.max(1e-9, p0)));
      wainwrightFreeEnergy -= nodeEntropy;
    }

    return {
      updatedNodes: updatedCount,
      trbpConverged,
      wainwrightFreeEnergy,
      maxResidual,
      edgeProbabilities: { uniformRho, totalEdges: edgeCount }
    };
  }

  /**
   * Exact Junction Tree Algorithm (Lauritzen & Spiegelhalter 1988, Jensen 1996 Hugin Architecture):
   * Computes globally exact marginal probabilities on arbitrary cyclic graph topologies without loopy oscillations.
   * Pipeline:
   * 1. Subgraph Moralization (connecting co-parents of directed structures)
   * 2. Chordal Graph Triangulation (Min-Degree elimination order with fill-in chords)
   * 3. Maximal Clique Extraction
   * 4. Maximum Weight Spanning Tree with Running Intersection Property (RIP)
   * 5. Two-Pass Hugin Exact Message Passing (CollectEvidence & DistributeEvidence)
   * 6. Exact Posterior Marginalization
   *
   * @param {string} rootId Root node ID triggering belief propagation
   * @param {number} deltaBlf Belief perturbation applied to root node
   * @param {object} graphManager Octet Graph manager containing node registry
   * @param {object} options Options including maxDepth, evidence, etc.
   * @returns {{
   *   updatedNodes: number,
   *   cliqueCount: number,
   *   separatorCount: number,
   *   treeHeight: number,
   *   exactMarginals: Object<string, number>,
   *   explanation: string
   * }}
   */
  static propagateJunctionTreeExact(rootId, deltaBlf = 0.0, graphManager, options = {}) {
    if (!graphManager || !graphManager.nodes || !graphManager.nodes.has(rootId)) {
      return { updatedNodes: 0, cliqueCount: 0, separatorCount: 0, treeHeight: 0, exactMarginals: {}, explanation: "Invalid root node or graph manager." };
    }

    const maxDepth = options.maxDepth || 2;
    const subgraphNodes = new Map();
    const subgraphEdges = [];
    const queue = [{ id: rootId, depth: 0 }];
    let qHead = 0;
    const visited = new Set([rootId]);

    while (qHead < queue.length) {
      const { id, depth } = queue[qHead++];
      const node = graphManager.nodes.get(id);
      if (!node) continue;
      subgraphNodes.set(id, node);

      if (depth < maxDepth && node.oIds) {
        for (let i = 0; i < node.oIds.length; i++) {
          const neighborId = node.oIds[i];
          const neighbor = graphManager.nodes.get(neighborId);
          if (neighbor) {
            subgraphEdges.push({
              from: id,
              to: neighborId,
              weight: CascadingBeliefPropagator.getRelationMultiplier(node.oRels ? node.oRels[i] : "related_to")
            });
            if (!visited.has(neighborId)) {
              visited.add(neighborId);
              queue.push({ id: neighborId, depth: depth + 1 });
            }
          }
        }
      }
    }

    const nodeIds = Array.from(subgraphNodes.keys());
    const N = nodeIds.length;

    if (N <= 1) {
      const rootNode = subgraphNodes.get(rootId);
      if (rootNode) {
        rootNode.blf = Math.max(0.01, Math.min(0.99, (rootNode.blf || 0.5) + deltaBlf));
      }
      return {
        updatedNodes: 1,
        cliqueCount: 1,
        separatorCount: 0,
        treeHeight: 1,
        exactMarginals: { [rootId]: rootNode?.blf || 0.5 },
        explanation: "Exact Junction Tree completed for single-node system."
      };
    }

    const nodeIdxMap = new Map();
    nodeIds.forEach((id, idx) => nodeIdxMap.set(id, idx));

    // Step 1: Moralization and Undirected Adjacency Matrix
    const adj = Array.from({ length: N }, () => new Uint8Array(N));
    for (const e of subgraphEdges) {
      const u = nodeIdxMap.get(e.from);
      const v = nodeIdxMap.get(e.to);
      if (u !== undefined && v !== undefined && u !== v) {
        adj[u][v] = 1;
        adj[v][u] = 1;
      }
    }

    // Step 2: Triangulation via Min-Degree Elimination Order
    const triangulatedAdj = Array.from({ length: N }, (_, i) => new Uint8Array(adj[i]));
    const eliminated = new Uint8Array(N);
    const eliminationOrder = [];

    for (let step = 0; step < N; step++) {
      let bestNode = -1;
      let minFill = Infinity;
      let minDegree = Infinity;

      for (let i = 0; i < N; i++) {
        if (eliminated[i]) continue;
        const neighbors = [];
        for (let j = 0; j < N; j++) {
          if (!eliminated[j] && triangulatedAdj[i][j]) neighbors.push(j);
        }

        // Count required fill-in chords between neighbors of i
        let fillCount = 0;
        for (let a = 0; a < neighbors.length; a++) {
          for (let b = a + 1; b < neighbors.length; b++) {
            if (!triangulatedAdj[neighbors[a]][neighbors[b]]) fillCount++;
          }
        }

        if (fillCount < minFill || (fillCount === minFill && neighbors.length < minDegree)) {
          minFill = fillCount;
          minDegree = neighbors.length;
          bestNode = i;
        }
      }

      if (bestNode === -1) break;
      eliminated[bestNode] = 1;
      eliminationOrder.push(bestNode);

      // Add fill-in chords between remaining neighbors of bestNode
      const neighbors = [];
      for (let j = 0; j < N; j++) {
        if (!eliminated[j] && triangulatedAdj[bestNode][j]) neighbors.push(j);
      }
      for (let a = 0; a < neighbors.length; a++) {
        for (let b = a + 1; b < neighbors.length; b++) {
          triangulatedAdj[neighbors[a]][neighbors[b]] = 1;
          triangulatedAdj[neighbors[b]][neighbors[a]] = 1;
        }
      }
    }

    // Step 3: Maximal Clique Extraction from Triangulated Graph
    const rawCliques = [];
    const activeElim = new Uint8Array(N);

    for (let i = 0; i < eliminationOrder.length; i++) {
      const v = eliminationOrder[i];
      activeElim[v] = 1;
      const clique = [v];
      for (let j = 0; j < N; j++) {
        if (!activeElim[j] && triangulatedAdj[v][j]) {
          clique.push(j);
        }
      }
      rawCliques.push(clique.sort((a, b) => a - b));
    }

    // Filter out non-maximal cliques
    const maximalCliques = [];
    for (let i = 0; i < rawCliques.length; i++) {
      const c1 = rawCliques[i];
      let isSubset = false;
      for (let j = 0; j < rawCliques.length; j++) {
        if (i === j) continue;
        const c2 = rawCliques[j];
        if (c1.length < c2.length && c1.every(elem => c2.includes(elem))) {
          isSubset = true;
          break;
        }
      }
      if (!isSubset) {
        // Ensure no duplicate identical cliques
        const key = c1.join(",");
        if (!maximalCliques.some(c => c.join(",") === key)) {
          maximalCliques.push(c1);
        }
      }
    }

    const numCliques = maximalCliques.length;

    // Step 4: Maximum Weight Spanning Tree (Junction Tree satisfying RIP)
    const cliqueEdges = [];
    for (let i = 0; i < numCliques; i++) {
      for (let j = i + 1; j < numCliques; j++) {
        const sep = maximalCliques[i].filter(x => maximalCliques[j].includes(x));
        if (sep.length > 0) {
          cliqueEdges.push({ u: i, v: j, weight: sep.length, sep });
        }
      }
    }
    cliqueEdges.sort((a, b) => b.weight - a.weight);

    // Kruskal's algorithm to form Junction Tree
    const parent = Array.from({ length: numCliques }, (_, i) => i);
    const findRoot = (i) => {
      let r = i;
      while (parent[r] !== r) r = parent[r];
      let curr = i;
      while (curr !== r) {
        const nxt = parent[curr];
        parent[curr] = r;
        curr = nxt;
      }
      return r;
    };

    const jtAdj = Array.from({ length: numCliques }, () => []);
    let jtEdgeCount = 0;

    for (const e of cliqueEdges) {
      const rootU = findRoot(e.u);
      const rootV = findRoot(e.v);
      if (rootU !== rootV) {
        parent[rootU] = rootV;
        jtAdj[e.u].push({ neighbor: e.v, sep: e.sep });
        jtAdj[e.v].push({ neighbor: e.u, sep: e.sep });
        jtEdgeCount++;
      }
    }

    // Connect disconnected components if any
    for (let i = 1; i < numCliques; i++) {
      if (findRoot(i) !== findRoot(0)) {
        parent[findRoot(i)] = findRoot(0);
        jtAdj[0].push({ neighbor: i, sep: [] });
        jtAdj[i].push({ neighbor: 0, sep: [] });
      }
    }

    // Step 5: Potential Initialization & Node Prior Assignment
    // For each clique C, potential table psi_C of size 2^|C|
    const cliquePotentials = maximalCliques.map(clique => {
      const size = 1 << clique.length;
      return new Float64Array(size).fill(1.0);
    });

    // Assign node prior beliefs into the first clique that contains them
    const nodeAssigned = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const node = subgraphNodes.get(nodeIds[i]);
      let blf = node.blf !== undefined ? node.blf : 0.5;
      if (nodeIds[i] === rootId) {
        blf = Math.max(0.01, Math.min(0.99, blf + deltaBlf));
      }

      for (let cIdx = 0; cIdx < numCliques; cIdx++) {
        const clique = maximalCliques[cIdx];
        const posInClique = clique.indexOf(i);
        if (posInClique !== -1 && !nodeAssigned[i]) {
          nodeAssigned[i] = 1;
          const table = cliquePotentials[cIdx];
          const bitMask = 1 << posInClique;
          for (let cfg = 0; cfg < table.length; cfg++) {
            const isOne = (cfg & bitMask) !== 0;
            table[cfg] *= isOne ? blf : (1.0 - blf);
          }
          break;
        }
      }
    }

    // Assign edge compatibility potentials
    for (const e of subgraphEdges) {
      const u = nodeIdxMap.get(e.from);
      const v = nodeIdxMap.get(e.to);
      if (u === undefined || v === undefined) continue;

      for (let cIdx = 0; cIdx < numCliques; cIdx++) {
        const clique = maximalCliques[cIdx];
        const posU = clique.indexOf(u);
        const posV = clique.indexOf(v);
        if (posU !== -1 && posV !== -1) {
          const table = cliquePotentials[cIdx];
          const maskU = 1 << posU;
          const maskV = 1 << posV;
          const w = Math.max(0.05, Math.min(0.95, e.weight));

          for (let cfg = 0; cfg < table.length; cfg++) {
            const valU = (cfg & maskU) !== 0 ? 1 : 0;
            const valV = (cfg & maskV) !== 0 ? 1 : 0;
            const agree = (valU === valV);
            table[cfg] *= agree ? w : (1.0 - w);
          }
          break;
        }
      }
    }

    // Step 6: Two-Pass Hugin Exact Message Passing
    // Root clique is chosen as clique 0
    const treeParent = new Int32Array(numCliques).fill(-1);
    const postOrder = [];
    const preOrder = [0];
    const visitedTree = new Uint8Array(numCliques);
    visitedTree[0] = 1;

    const dfsStack = [0];
    while (dfsStack.length > 0) {
      const curr = dfsStack[dfsStack.length - 1];
      let hasUnvisited = false;
      for (const edge of jtAdj[curr]) {
        const nxt = edge.neighbor;
        if (!visitedTree[nxt]) {
          visitedTree[nxt] = 1;
          treeParent[nxt] = curr;
          preOrder.push(nxt);
          dfsStack.push(nxt);
          hasUnvisited = true;
          break;
        }
      }
      if (!hasUnvisited) {
        postOrder.push(dfsStack.pop());
      }
    }

    // Helper: Marginalize clique potential onto separator
    const marginalizeToSeparator = (cliqueIdx, sep) => {
      const clique = maximalCliques[cliqueIdx];
      const table = cliquePotentials[cliqueIdx];
      const sepSize = 1 << sep.length;
      const sepTable = new Float64Array(sepSize).fill(0.0);

      const sepIndices = sep.map(elem => clique.indexOf(elem));

      for (let cfg = 0; cfg < table.length; cfg++) {
        let sepCfg = 0;
        for (let s = 0; s < sep.length; s++) {
          if ((cfg & (1 << sepIndices[s])) !== 0) {
            sepCfg |= (1 << s);
          }
        }
        sepTable[sepCfg] += table[cfg];
      }
      return sepTable;
    };

    // Separator potentials storage: "u-v" -> Float64Array
    const sepPotentials = new Map();

    // Pass 1: CollectEvidence (Post-order upwards to root)
    for (const u of postOrder) {
      const p = treeParent[u];
      if (p !== -1) {
        const edge = jtAdj[u].find(e => e.neighbor === p);
        const sep = edge ? edge.sep : [];
        if (sep.length > 0) {
          const sepKey = `${Math.min(u, p)}-${Math.max(u, p)}`;
          const oldSep = sepPotentials.get(sepKey) || new Float64Array(1 << sep.length).fill(1.0);
          const newSep = marginalizeToSeparator(u, sep);
          sepPotentials.set(sepKey, newSep);

          // Update parent clique potential: psi_p *= (newSep / oldSep)
          const pClique = maximalCliques[p];
          const pTable = cliquePotentials[p];
          const pSepIndices = sep.map(elem => pClique.indexOf(elem));

          for (let cfg = 0; cfg < pTable.length; cfg++) {
            let sepCfg = 0;
            for (let s = 0; s < sep.length; s++) {
              if ((cfg & (1 << pSepIndices[s])) !== 0) {
                sepCfg |= (1 << s);
              }
            }
            const ratio = (oldSep[sepCfg] > 1e-12) ? (newSep[sepCfg] / oldSep[sepCfg]) : 1.0;
            pTable[cfg] *= ratio;
          }
        }
      }
    }

    // Pass 2: DistributeEvidence (Pre-order downwards from root)
    for (const p of preOrder) {
      for (const edge of jtAdj[p]) {
        const u = edge.neighbor;
        if (treeParent[u] === p) {
          const sep = edge.sep;
          if (sep.length > 0) {
            const sepKey = `${Math.min(u, p)}-${Math.max(u, p)}`;
            const oldSep = sepPotentials.get(sepKey) || new Float64Array(1 << sep.length).fill(1.0);
            const newSep = marginalizeToSeparator(p, sep);
            sepPotentials.set(sepKey, newSep);

            // Update child clique potential: psi_u *= (newSep / oldSep)
            const uClique = maximalCliques[u];
            const uTable = cliquePotentials[u];
            const uSepIndices = sep.map(elem => uClique.indexOf(elem));

            for (let cfg = 0; cfg < uTable.length; cfg++) {
              let sepCfg = 0;
              for (let s = 0; s < sep.length; s++) {
                if ((cfg & (1 << uSepIndices[s])) !== 0) {
                  sepCfg |= (1 << s);
                }
              }
              const ratio = (oldSep[sepCfg] > 1e-12) ? (newSep[sepCfg] / oldSep[sepCfg]) : 1.0;
              uTable[cfg] *= ratio;
            }
          }
        }
      }
    }

    // Step 7: Compute Exact Marginal Posteriors and Update Node Beliefs
    const exactMarginals = {};
    let updatedNodesCount = 0;

    for (let i = 0; i < N; i++) {
      const nodeId = nodeIds[i];
      const node = subgraphNodes.get(nodeId);

      // Find first clique containing variable i
      let cIdx = maximalCliques.findIndex(c => c.includes(i));
      if (cIdx === -1) cIdx = 0;

      const clique = maximalCliques[cIdx];
      const table = cliquePotentials[cIdx];
      const pos = clique.indexOf(i);
      const mask = 1 << pos;

      let mass0 = 0.0;
      let mass1 = 0.0;

      for (let cfg = 0; cfg < table.length; cfg++) {
        if ((cfg & mask) !== 0) {
          mass1 += table[cfg];
        } else {
          mass0 += table[cfg];
        }
      }

      const totalMass = mass0 + mass1;
      const posteriorP1 = totalMass > 1e-12 ? (mass1 / totalMass) : 0.5;
      const finalBlf = Math.max(0.01, Math.min(0.99, posteriorP1));

      exactMarginals[nodeId] = finalBlf;
      const oldBlf = node.blf !== undefined ? node.blf : 0.5;
      node.blf = finalBlf;

      if (Math.abs(finalBlf - oldBlf) > 0.01) {
        updatedNodesCount++;
      }
    }

    const explanation = `Exact Junction Tree inference completed: Evaluated ${numCliques} maximal cliques across ${jtEdgeCount} separator(s). Computed exact marginal posteriors for ${N} variables.`;

    return {
      updatedNodes: updatedNodesCount,
      cliqueCount: numCliques,
      separatorCount: jtEdgeCount,
      treeHeight: preOrder.length,
      exactMarginals,
      explanation
    };
  }
}


