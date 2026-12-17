import { SDR, MinHeap } from "../core/structs.js";
import { Bitwise, Profiler, Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { OctetPathSphereCondenser } from "../intel/OctetPathSphereCondenser.js";
import { BitwiseSIMDOctetBatchTraverser } from "../intel/BitwiseSIMDOctetBatchTraverser.js";

/**
 * BitwiseForestReasoner
 * Applies hierarchical bitmasks and tree-based traversal across Octet Forests (SemanticForest)
 * to conclude nearest multi-tier context, perform high-speed contextual reasoning,
 * and derive structured inference pathways over knowledge graph octets.
 */
export class BitwiseForestReasoner {
  constructor(bitIntel) {
    this.bitIntel = bitIntel;
    this.contextStack = [];
    this.maxStack = 16;
    this._cachedGraphVersion = -1;
    this._cachedL3Nodes = [];
    this._cachedL2Nodes = [];
    this._cachedL1Nodes = [];
    this._cachedL0Nodes = [];
    this.sphereCondenser = new OctetPathSphereCondenser(1024);
    this.batchTraverser = new BitwiseSIMDOctetBatchTraverser(8);
    this._lastAbstentionLog = null;
  }

  /**
   * Concludes the nearest multi-tier context from a query SDR by evaluating candidates across
   * Octet Forest hierarchy levels (Level 0 Atomic, Level 1 Octet, Level 2 Forest Root, Level 3 Domain).
   */
  concludeNearestContext(querySDR) {
    Profiler.start("ForestReasoner.conclude");
    try {
      if (!querySDR) {
        return null;
      }

      // Search in SemanticForest and LSH
      const candidateIds = this.bitIntel.semanticForest
        ? this.bitIntel.semanticForest.search(querySDR).slice(0, 8)
        : [];

      if (candidateIds.length === 0) {
        return null;
      }

      const levelBuckets = { l0: [], l1: [], l2: [], l3: [] };
      const neighborSDRs = [];

      for (const id of candidateIds) {
        let sdr = null;
        let level = 1;

        const graph = this.bitIntel?.agent?.graph || this.bitIntel?.graph || (typeof window !== "undefined" && window.Octopus ? window.Octopus.graph : null);
        if (graph && graph.nodes) {
          const node = graph.nodes.get(id);
          if (node) {
            if (node.sdr) sdr = node.sdr;
            if (node.level !== undefined) level = node.level;
          }
        }
        if (!sdr && this.bitIntel && this.bitIntel.semanticForest && this.bitIntel.semanticForest.nodes) {
          const fNode = this.bitIntel.semanticForest.nodes.get(id);
          if (fNode && fNode.sdr) {
            sdr = fNode.sdr;
            if (fNode.level !== undefined) level = fNode.level;
          }
        }

        if (sdr) {
          neighborSDRs.push(sdr);

          if (level === 0) levelBuckets.l0.push(sdr);
          else if (level === 1) levelBuckets.l1.push(sdr);
          else if (level === 2) levelBuckets.l2.push(sdr);
          else levelBuckets.l3.push(sdr);
        }
      }

      if (neighborSDRs.length > 0) {
        // Multi-tier weighted bundling: Canopy SDRs (L2/L3) provide macro-context, Leaves (L0/L1) provide precision
        const canopySDRs = [...levelBuckets.l2, ...levelBuckets.l3];
        const leafSDRs = [...levelBuckets.l0, ...levelBuckets.l1];

        let macroContext = canopySDRs.length > 0 ? SDR.bundle(canopySDRs, 0.5) : null;
        let detailContext = leafSDRs.length > 0 ? SDR.bundle(leafSDRs, 0.4) : null;

        let contextMeaning;
        if (macroContext && detailContext) {
          contextMeaning = SDR.acquire();
          Bitwise.bitwiseSemanticInterpolation(macroContext.b, detailContext.b, contextMeaning.b);
          SDR.release(macroContext);
          SDR.release(detailContext);
        } else {
          contextMeaning = macroContext || detailContext || SDR.bundle(neighborSDRs, 0.4);
        }

        const savedContext = contextMeaning.clone();
        this.contextStack.push(savedContext);
        if (this.contextStack.length > this.maxStack) {
          const old = this.contextStack.shift();
          if (old) SDR.release(old);
        }

        bus.emit("SYS_LOG", {
          type: "THK",
          msg: `Forest Reasoner: Applied multi-tier bitmasks across Octet Forest (${neighborSDRs.length} candidates: L0=${levelBuckets.l0.length}, L1=${levelBuckets.l1.length}, L2=${levelBuckets.l2.length}).`,
        });

        return contextMeaning;
      }

      return null;
    } finally {
      Profiler.end("ForestReasoner.conclude");
    }
  }

  /**
   * Traverses the 4-Level Octet Forest hierarchy (L3 Meta Domain -> L2 Canopy Root -> L1 Octet Cluster -> L0 Atomic Leaf)
   * constructing a multi-trajectory Option Cloud with dynamic step lengths, evaluated in SIMD/SWAR parallel operations.
   * Derives abductive/deductive consensus, Bayesian/Dempster-Shafer epistemic belief fields, and holographic thought SDRs.
   * 
   * @param {SDR} querySDR Seed query or prompt vector
   * @param {Map<string, Object>} graphNodes Knowledge graph node collection
   * @param {Object} [options] Traversal parameters
   * @returns {Object|null} Hierarchical reasoning result
   */
  reasonOverOctetForest(querySDR, graphNodes, options = {}) {
    if (!querySDR || !graphNodes || graphNodes.size === 0) return null;

    // 1. Gather nodes by level using graph version cache to avoid O(N) scans
    let l3Nodes, l2Nodes, l1Nodes, l0Nodes;
    const currentVersion = this.bitIntel?.agent?.graph?.version ?? this.bitIntel?.graph?.version ?? (typeof window !== "undefined" && window.Octopus?.graph?.version !== undefined ? window.Octopus.graph.version : -1);

    if (currentVersion !== -1 && currentVersion === this._cachedGraphVersion && this._cachedL3Nodes && this._cachedL2Nodes && this._cachedL1Nodes) {
      l3Nodes = this._cachedL3Nodes;
      l2Nodes = this._cachedL2Nodes;
      l1Nodes = this._cachedL1Nodes;
      l0Nodes = this._cachedL0Nodes || [];
    } else {
      l3Nodes = [];
      l2Nodes = [];
      l1Nodes = [];
      l0Nodes = [];
      for (const node of graphNodes.values()) {
        if ((node.flags & 64) !== 0) continue;
        const lvl = node.level !== undefined ? node.level : (node.lbl.startsWith("meta_domain_") ? 3 : (node.lbl.startsWith("octet_forest:") ? 2 : (node.oIds && node.oIds.length >= 4 ? 1 : 0)));
        if (lvl === 3) l3Nodes.push(node);
        else if (lvl === 2) l2Nodes.push(node);
        else if (lvl === 1) l1Nodes.push(node);
        else l0Nodes.push(node);
      }
      if (currentVersion !== -1) {
        this._cachedGraphVersion = currentVersion;
        this._cachedL3Nodes = l3Nodes;
        this._cachedL2Nodes = l2Nodes;
        this._cachedL1Nodes = l1Nodes;
        this._cachedL0Nodes = l0Nodes;
      }
    }

    const calcTreeSim = (nodeSdr, targetSdr) => {
      const cosSim = nodeSdr.cosine(targetSdr);
      const pDist = Bitwise.poincareDistance(nodeSdr.b, targetSdr.b);
      const pSim = 1.0 / (1.0 + pDist);
      return 0.5 * cosSim + 0.5 * pSim;
    };

    // 2. Multi-Branch Hierarchical Option Cloud Expansion
    // Explores parallel tree trajectories across L3 -> L2 -> L1 -> L0 with dynamic step lengths (1-6)
    const maxTrajectories = options.maxTrajectories || 32;
    const optionCloud = [];
    const openSet = new MinHeap((a, b) => a.fScore - b.fScore);
    const visitedInPath = new Set();

    const pushTrajectoryNode = (node, pathLabels, pathNodes, gCost, level, stepDepth) => {
      if (!node || !node.sdr) return;
      const hDist = Bitwise.poincareDistance(node.sdr.b, querySDR.b);
      const fScore = gCost + hDist;
      openSet.push({ node, pathLabels, pathNodes, gCost, hDist, fScore, level, stepDepth });
    };

    // Seed Open Set with Level 3 Meta Domains (or Level 2 roots if no L3)
    const seedRoots = l3Nodes.length > 0 ? l3Nodes : (l2Nodes.length > 0 ? l2Nodes : (l1Nodes.length > 0 ? l1Nodes : l0Nodes));
    for (const root of seedRoots) {
      const lvl = root.level !== undefined ? root.level : (root.lbl.startsWith("meta_domain_") ? 3 : 2);
      const cleanRootLbl = Sys.getDisplayLabel(root.lbl).replace(/^sentence:\s*/i, "").replace(/_L\d+_\d+$/i, "").trim();
      pushTrajectoryNode(root, [`L${lvl}:${cleanRootLbl}`], [root], 0, lvl, 1);
    }

    let maxExplorationSteps = Math.min(80, maxTrajectories * 3);
    let stepCount = 0;

    while (openSet.size() > 0 && stepCount < maxExplorationSteps && optionCloud.length < maxTrajectories) {
      stepCount++;
      const current = openSet.pop();
      if (!current) break;

      const pathKey = current.pathNodes.map(n => n.id).join("->");
      if (visitedInPath.has(pathKey)) continue;
      visitedInPath.add(pathKey);

      // Evaluate node similarity and SWAR bitwise popcount metrics
      const vP = Bitwise.vectorPopcounts256(current.node.sdr.b, 0, querySDR.b, 0);
      const overlap = vP.intersect;
      const nodePop = vP.popA;
      const queryPop = vP.popB;
      const union = nodePop + queryPop - overlap;
      const jaccardSim = union > 0 ? (overlap / union) : 0.0;
      const hybridSim = calcTreeSim(current.node.sdr, querySDR);
      const overallScore = 0.5 * jaccardSim + 0.5 * hybridSim;

      // Extract hierarchy constituent anchors along this trajectory
      let domainNode = null;
      let rootNode = null;
      let branchNode = null;
      let leafNode = null;

      for (const n of current.pathNodes) {
        const lvl = n.level !== undefined ? n.level : (n.lbl.startsWith("meta_domain_") ? 3 : (n.lbl.startsWith("octet_forest:") ? 2 : 1));
        if (lvl === 3 && !domainNode) domainNode = n;
        else if (lvl === 2 && !rootNode) rootNode = n;
        else if (lvl === 1 && !branchNode) branchNode = n;
        else if (lvl === 0 && !leafNode) leafNode = n;
      }

      optionCloud.push({
        path: current.pathLabels,
        pathNodes: current.pathNodes,
        node: current.node,
        score: overallScore,
        jaccard: jaccardSim,
        hDist: current.hDist,
        level: current.level,
        steps: current.stepDepth,
        domainNode,
        rootNode,
        branchNode,
        leafNode
      });

      // Dynamic Depth: Continue expanding children if depth < 6 and level > 0
      if (current.stepDepth < 6 && current.level > 0) {
        const childIds = current.node.oIds || [];
        const nextLevel = Math.max(0, current.level - 1);
        const labelPrefix = `L${nextLevel}:`;

        const childNodes = [];
        for (let i = 0; i < childIds.length; i++) {
          const cNode = graphNodes.get(childIds[i]);
          if (cNode && cNode.sdr) childNodes.push(cNode);
        }

        if (childNodes.length > 0) {
          // SIMD Batch Evaluation across all sibling octet nodes simultaneously in contiguous L1 cache buffer
          const siblingEvaluations = this.batchTraverser.batchEvaluateOctetSiblings(
            querySDR,
            childNodes,
            { temperature: 0.35, pruneThreshold: 0.04 }
          );

          for (let i = 0; i < siblingEvaluations.length; i++) {
            const evalRes = siblingEvaluations[i];
            const child = evalRes.node;
            const stepDist = evalRes.poincareDist !== undefined ? evalRes.poincareDist : Bitwise.poincareDistance(current.node.sdr.b, child.sdr.b);
            const baseGCost = (current && typeof current.gCost === 'number') ? current.gCost : 0;
            const nextG = baseGCost + Math.min(2.0, stepDist * 0.4);
            const cleanChildLbl = Sys.getDisplayLabel(child.lbl).replace(/^sentence:\s*/i, "").replace(/_L\d+_\d+$/i, "").trim();
            pushTrajectoryNode(
              child,
              [...current.pathLabels, `${labelPrefix}${cleanChildLbl}`],
              [...current.pathNodes, child],
              nextG,
              nextLevel,
              current.stepDepth + 1
            );
          }
        }
      }
    }

    if (optionCloud.length === 0) return null;

    // 3. SIMD / SWAR Parallel Cloud Ranking and Dempster-Shafer Epistemic Fusion
    optionCloud.sort((a, b) => b.score - a.score);
    const topSolution = optionCloud[0];

    // Compute Dempster-Shafer & Bayesian Epistemic Probability Distribution
    let totalMass = 0;
    let maxEvidence = 0;
    let minDistance = Infinity;

    for (const opt of optionCloud) {
      const mass = Math.max(0.01, opt.score);
      totalMass += mass;
      if (opt.score > maxEvidence) maxEvidence = opt.score;
      if (opt.hDist < minDistance) minDistance = opt.hDist;
    }

    const epistemicSupport = totalMass > 0 ? (topSolution.score / totalMass) : 1.0;
    const epistemicPlausibility = Math.min(1.0, maxEvidence * (1.0 / (1.0 + minDistance)));
    const epistemicUncertainty = Math.max(0.0, 1.0 - epistemicPlausibility);
    const epistemicConflict = optionCloud.length > 1
      ? Math.max(0.0, 1.0 - (topSolution.score - optionCloud[1].score))
      : 0.0;

    // 4. Holographic Hyperdimensional Condensation over Top Option Cloud Trajectories
    const survivingCloud = optionCloud.filter(opt => opt.score >= topSolution.score * 0.5);
    const pathSDRs = survivingCloud.map(opt => opt.node.sdr).filter(Boolean);
    let condensedThoughtSDR = pathSDRs.length > 0 ? SDR.bundle(pathSDRs, 0.4) : topSolution.node.sdr.clone();

    // 5. Natural Language Synthesized Proposition Conclusion
    const domainLbl = topSolution.domainNode?.lbl?.replace(/^meta_domain_/, "") || "";
    const rootLbl = topSolution.rootNode?.lbl?.replace(/^octet_forest:\s*/, "") || "";
    const branchLbl = topSolution.branchNode?.lbl || "";
    const leafLbl = topSolution.leafNode?.lbl || topSolution.node.lbl;
    
    let propositionStr = `Hierarchical conclusion: [${leafLbl}]`;
    if (domainLbl && rootLbl) {
      propositionStr = `Contextualized within domain [${domainLbl} -> ${rootLbl}]: deduced [${leafLbl}]`;
    } else if (rootLbl) {
      propositionStr = `Contextualized within canopy [${rootLbl}]: deduced [${leafLbl}]`;
    }

    bus.emit("SYS_LOG", {
      type: "THK",
      msg: `Octet Forest SIMD Option Cloud: [${topSolution.path.join(" -> ")}] (Confidence: ${topSolution.score.toFixed(2)}, Plausibility: ${(epistemicPlausibility * 100).toFixed(0)}%, Cloud: ${optionCloud.length} paths)`,
    });

    return {
      path: topSolution.path,
      confidence: topSolution.score,
      hDist: topSolution.hDist,
      rootNode: topSolution.rootNode || (topSolution.level >= 2 ? topSolution.node : null),
      bestDomain: topSolution.domainNode || (topSolution.level === 3 ? topSolution.node : null),
      bestBranch: topSolution.branchNode || (topSolution.level === 1 ? topSolution.node : null),
      bestLeaf: topSolution.leafNode || (topSolution.level === 0 ? topSolution.node : null),
      optionCloud,
      probabilisticField: {
        support: epistemicSupport,
        plausibility: epistemicPlausibility,
        uncertainty: epistemicUncertainty,
        conflict: epistemicConflict
      },
      condensedSDR: condensedThoughtSDR,
      logicalConclusion: propositionStr,
      survivingPaths: survivingCloud.length
    };
  }

  /**
   * Generates a 1024-path hyperdimensional working sphere over Octet Forest trajectories,
   * evaluates parallel coherence and Belnap logical consistency in L1 CPU cache,
   * and synthesizes a single condensed, pristine thought SDR.
   * 
   * @param {SDR} querySDR Seed query vector
   * @param {Object} graphManager Knowledge graph manager
   * @param {number} [pathCount=1024] Number of parallel thinking paths to expand
   * @param {number} [alphaCut=0.55] Minimum coherence cutoff for holographic superposition
   * @returns {Object} Condenser result { condensedSDR, survivingPaths, meanCoherence, summary }
   */
  reasonWith1024PathSphere(querySDR, graphManager, pathCount = 1024, alphaCut = 0.55) {
    Profiler.start("ForestReasoner.pathSphere");
    try {
      if (!querySDR) return null;
      const graph = graphManager || (this.bitIntel?.agent?.graph || this.bitIntel?.graph);

      // 1. Generate 1024 Parallel Trajectories in contiguous 32 KB L1 Cache Buffer
      this.sphereCondenser.generatePathSphere(querySDR, graph, pathCount);

      // 2. High-Throughput Parallel Evaluation with Belnap 4-valued Bilattice Filtering
      this.sphereCondenser.evaluatePaths(querySDR, { alphaCut });

      // 3. Holographic SWAR Majority Superposition Condensation
      const result = this.sphereCondenser.condenseHolographicThought(alphaCut);

      if (result) {
        let shouldEmitLog = true;
        if (result.abstained && querySDR?.b) {
          const nowLog = Date.now();
          const prev = this._lastAbstentionLog;
          const sameContextCluster =
            prev &&
            prev.reason === result.abstentionReason &&
            prev.alphaCut === alphaCut &&
            Bitwise.cosine(querySDR.b, prev.words) >= 0.75;
          if (sameContextCluster && (nowLog - prev.timestamp) < 20_000) {
            shouldEmitLog = false;
          } else {
            this._lastAbstentionLog = {
              reason: result.abstentionReason,
              alphaCut,
              words: new Uint32Array(querySDR.b),
              timestamp: nowLog,
            };
          }
        }
        if (shouldEmitLog && result.summary) {
          bus.emit("SYS_LOG", {
            type: "THK",
            msg: result.summary
          });
        }
      }

      return result;
    } finally {
      Profiler.end("ForestReasoner.pathSphere");
    }
  }

  clear() {
    if (this.sphereCondenser) {
      this.sphereCondenser.destroy();
    }
    if (this.batchTraverser) {
      this.batchTraverser.destroy();
    }
    for (const s of this.contextStack) {
      SDR.release(s);
    }
    this.contextStack = [];
    this._lastAbstentionLog = null;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.clear();
    this.bitIntel = null;
  }
}
