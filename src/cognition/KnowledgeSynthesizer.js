import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { bus } from "../bus.js";
import { SDR } from "../core/structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, Bitwise, RNG } from "../utils.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

/**
 * KnowledgeSynthesizer
 * Implements:
 * 1. Formal Concept Analysis (FCA) & Galois Sub-Lattice Extraction:
 *    Identifies maximal closed pairs of Concept Extents (node instances) and Concept Intents (shared 256-bit invariants).
 * 2. Minimum Description Length (MDL) Principle:
 *    Validates that proposed higher-order meta-nodes genuinely compress the epistemic graph's description length.
 * 3. Hyperdimensional Fractal Centroid Folding:
 *    Synthesizes multi-scale semantic centroids using fractal folding and bidirectional relational hyper-edges.
 * 4. Priority-Budgeted Autonomous Scheduling:
 *    Integrates seamlessly into the agent's autonomous task scheduler.
 */
export class KnowledgeSynthesizerClass {
  constructor() {
    this.agent = null;
    this._synthesisInterval = null;
    this.synthesizedCount = 0;
    this.metaNodeIds = new Set();
  }

  init(agent) {
    this.agent = agent;
    if (this.agent && this.agent.scheduler) {
      this.agent.scheduler.registerTask(
        "knowledgeSynthesis",
        45000, // 45 seconds (category multiplier accelerates during idle)
        async () => {
          await this.synthesizeKnowledge();
        },
        { category: "epistemic", priority: 0.95, maxBudgetMs: 40 }
      );

      this.agent.scheduler.registerTask(
        "metaClusterSynthesis",
        120000, // 2 minutes
        async () => {
          await this.clusterKnowledge();
        },
        { category: "epistemic", priority: 0.8, maxBudgetMs: 30 }
      );
    }
  }

  /**
   * Main synthesis pipeline: finds salient concept clusters and extracts Galois meta-concepts.
   */
  async synthesizeKnowledge() {
    if (!this.agent || !this.agent.graph) return;
    if (this.agent.graph.nodes.size < 15) return;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: "KnowledgeSynthesizer: Scanning epistemic graph for Galois concept sub-lattices...",
    });

    // 1. Select seed nodes based on activation and degree centrality
    let seeds = [];
    if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
      const activeNodes = [];
      for (const id of this.agent.graph.activeNodeSet) {
        const n = this.agent.graph.nodes.get(id);
        if (n && n.sdr && !n.isAbstract) activeNodes.push(n);
      }
      seeds = Sys.findTopK(activeNodes, 6, (n) => (n.act || 0) + (n.oIds ? n.oIds.length * 0.05 : 0));
    }

    if (seeds.length === 0) {
      const ids = this.agent.graph.nodeIds;
      const allValidNodes = [];
      for (let i = 0; i < ids.length; i++) {
          const n = this.agent.graph.nodes.get(ids[i]);
          if (n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:") && !n.isAbstract) {
            allValidNodes.push(n);
          }
      }
      seeds = Sys.findTopK(
        allValidNodes,
        6,
        (n) => ((n.act || 0) * 2.0 + (n.blf || 0.5) + (n.oIds ? n.oIds.length * 0.15 : 0)) * (0.8 + RNG.next() * 0.4)
      );
    }

    let synthesizedInCycle = 0;
    for (const seed of seeds) {
      const cluster = this.getCluster(seed);
      if (cluster.length >= 3 && cluster.length <= 16) {
        const result = await this.createMetaNode(cluster, "META");
        if (result) synthesizedInCycle++;
      }
    }

    if (synthesizedInCycle > 0) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `KnowledgeSynthesizer: Synthesized ${synthesizedInCycle} Galois meta-concepts in active cycle.`,
      });
    }
  }

  /**
   * Higher-order clustering: organizes Level 1/2 META nodes into Level 3 SUPER_META domains.
   */
  async clusterKnowledge() {
    if (!this.agent || !this.agent.graph) return;

    const metaNodes = [];
    const seen = new Set();

    // 1. First gather all registered META nodes
    if (this.metaNodeIds && this.metaNodeIds.size > 0) {
      for (const id of this.metaNodeIds) {
        const n = this.agent.graph.nodes.get(id);
        if (n && n.type === "META" && n.sdr && !seen.has(id)) {
          seen.add(id);
          metaNodes.push(n);
        }
      }
    }

    // 2. If needed, supplement from graph node IDs using full-graph O(N log K) stochastic sampling
    if (metaNodes.length < 8) {
      const ids = this.agent.graph.nodeIds || [];
      const allValidMetas = [];
      for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          if (seen.has(id)) continue;
          const n = this.agent.graph.nodes.get(id);
          if (n && n.type === "META" && n.sdr) {
              allValidMetas.push(n);
          }
      }
      const topMetas = Sys.findTopK(allValidMetas, 16 - metaNodes.length, n => (n.act || 0) + (n.blf || 0) + RNG.next());
      for (const n of topMetas) {
          seen.add(n.id);
          metaNodes.push(n);
          if (this.metaNodeIds) this.metaNodeIds.add(n.id);
      }
    }

    if (metaNodes.length < 4) return;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `KnowledgeSynthesizer: Clustering ${metaNodes.length} meta-nodes into Super-Meta domains...`,
    });

    const clusters = [];
    const visited = new Set();

    for (const meta of metaNodes) {
      if (visited.has(meta.id)) continue;
      visited.add(meta.id);

      const cluster = [meta];

      // Gather candidate meta-node IDs from known metaNodes and LSH
      const candidateIdSet = new Set(metaNodes.map((m) => m.id));
      if (BitIntel && BitIntel.lsh && meta.sdr) {
        const lshCandidates = BitIntel.lsh.query(meta.sdr, 16);
        for (const cid of lshCandidates) {
          candidateIdSet.add(cid);
        }
      }

      for (const otherId of candidateIdSet) {
        if (visited.has(otherId) || otherId === meta.id) continue;
        const other = this.agent.graph.nodes.get(otherId);
        if (other && other.type === "META" && other.sdr) {
          const hybridSim = meta.sdr.hybridSimilarity(other.sdr);

          if (hybridSim > 0.38) {
            cluster.push(other);
            visited.add(other.id);
          }
        }
      }

      if (cluster.length >= 2) {
        clusters.push(cluster);
      }
    }

    for (const cluster of clusters) {
      await this.createMetaNode(cluster, "SUPER_META");
    }
  }

  /**
   * Expands a seed node into a coherent semantic cluster using 2-layer Octet Semantic Cloud traversal.
   * @param {Object|string|number} seed
   * @returns {Array<Object>} Cluster member nodes
   */
  getCluster(seed) {
    const h = typeof seed === "object" ? seed.id || Sys.hash(seed.lbl.toLowerCase()) : seed;
    if (!this.agent || !this.agent.graph) return [];

    const cloud = BitwiseSemanticCloud.buildCloudForNode(h, this.agent.graph, 2);
    const clusterIds = new Set([h]);

    for (const layer of cloud.layers) {
      if (layer.nodes) {
        for (const nId of layer.nodes) clusterIds.add(nId);
      }
    }

    if (cloud.superposedSDR) SDR.release(cloud.superposedSDR);
    for (const l of cloud.layers) {
      if (l.sdr) SDR.release(l.sdr);
    }

    return Array.from(clusterIds)
      .map((id) => this.agent.graph.nodes.get(id))
      .filter((n) => n && n.sdr);
  }

  /**
   * Computes the Formal Concept Analysis (FCA) Galois Intent:
   * Finds the common bitwise invariant features shared across cluster members using bitsliced parallel thresholding.
   * @param {Array<Object>} cluster
   * @returns {SDR} Galois Intent SDR (must be released by caller)
   */
  computeGaloisIntent(cluster) {
    const intent = SDR.acquire();
    if (!cluster || cluster.length === 0) return intent;

    const buffers = cluster.filter((n) => n && n.sdr).map((n) => n.sdr.b);
    if (buffers.length === 0) return intent;

    const threshold = Math.max(1, Math.ceil(buffers.length * 0.5));
    Bitwise.bitslicedThresholdMatrix(buffers, threshold, intent.b);
    return intent;
  }

  /**
   * Evaluates if creating a meta-node satisfies the Minimum Description Length (MDL) compression principle.
   * Grounded in Two-Part MDL (Rissanen / Grünwald): L(Model) + L(Data | Model) < L(Raw Data).
   * Calculates exact Shannon bit-length encoding for sparse 256-bit vectors:
   * - L(Raw Data) = sum_i |x_i| * log2(256)
   * - L(Model) = |mu| * log2(256) + headerBits
   * - L(Data | Model) = sum_i [ |mu \ x_i| * log2(|mu|) + |x_i \ mu| * log2(256 - |mu|) ]
   * @param {Array<Object>} cluster
   * @param {SDR} metaSDR
   * @returns {boolean}
   */
  evaluatesMDLCompression(cluster, metaSDR) {
    if (!cluster || cluster.length < 2 || !metaSDR) return false;

    const muPop = metaSDR.popcount();
    if (muPop === 0) return false;

    let rawBits = 0;
    let residualBits = 0;
    let validCount = 0;

    const log2_256 = 8.0; // log2(256)
    const log2_mu = Math.log2(Math.max(2, muPop));
    const log2_notMu = Math.log2(Math.max(2, 256 - muPop));

    for (const node of cluster) {
      if (!node.sdr) continue;
      validCount++;
      const nodePop = node.sdr.popcount();
      rawBits += nodePop * log2_256;

      // Bit deviations from Galois prototype mu:
      // Dropped bits: bits present in mu but absent in node (mu & ~node) = muPop - intersect
      // Added bits: bits present in node but absent in mu (node & ~mu) = nodePop - intersect
      const vP = Bitwise.vectorPopcounts256(metaSDR.b, 0, node.sdr.b, 0);
      const droppedBits = vP.popA - vP.intersect;
      const addedBits = vP.popB - vP.intersect;

      residualBits += (droppedBits * log2_mu) + (addedBits * log2_notMu);
    }

    if (validCount < 2) return false;

    // L(Model) = complexity of prototype SDR + 16 bits graph structural header
    const modelCost = (muPop * log2_256) + 16.0;
    const totalDescriptionLength = modelCost + residualBits;

    // Concept synthesis is justified iff compressed description length achieves meaningful Shannon compression (> 40% reduction)
    return totalDescriptionLength < rawBits * 0.60;
  }

  /**
   * Synthesizes and installs a higher-order Galois meta-concept node into the graph.
   * @param {Array<Object>} cluster
   * @param {"META"|"SUPER_META"} type
   * @returns {Promise<Object|null>} Created meta-node or null
   */
  async createMetaNode(cluster, type = "META") {
    if (!cluster) return null;
    const clusterArr = Array.isArray(cluster) ? cluster : (cluster instanceof Set ? Array.from(cluster) : [cluster]);
    if (clusterArr.length === 0) return null;

    // Check uniqueness via sorted member hashes
    const clusterLabels = clusterArr.map((n) => (n && (n.lbl || `node_${n.id}`)) || String(n)).sort();
    const clusterHash = Sys.hash(`${type}:${clusterLabels.join("|")}`);
    if (this.agent?.graph?.nodes?.has(clusterHash)) return null;

    const cuckoo = (BitIntel && BitIntel.epistemicCuckoo) || null;
    if (cuckoo && cuckoo.hasMembership(clusterHash)) return null;

    // 1. Compute Centroid SDR via Fractal Fold & Galois Intent
    const nodeSdrs = clusterArr.map((n) => n?.sdr).filter(Boolean);
    const centroidSDR = nodeSdrs.length > 0 ? SDR.fractalFold(nodeSdrs) : SDR.acquire();
    const galoisIntent = this.computeGaloisIntent(clusterArr);

    // Superpose Galois Intent invariants into Centroid
    Bitwise.or(centroidSDR.b, galoisIntent.b, centroidSDR.b);
    centroidSDR.sparsify(32);
    SDR.release(galoisIntent);

    // 2. Validate with Minimum Description Length (MDL)
    const passesMDL = this.evaluatesMDLCompression(clusterArr, centroidSDR);
    if (!passesMDL) {
      SDR.release(centroidSDR);
      return null;
    }

    // 3. Synthesize articulate ontological taxonomy label
    const top3 = [...cluster]
      .sort((a, b) => {
        const scoreA = (a.act || 0.5) * 0.6 + (a.oIds ? a.oIds.length * 0.05 : 0) * 0.4;
        const scoreB = (b.act || 0.5) * 0.6 + (b.oIds ? b.oIds.length * 0.05 : 0) * 0.4;
        return scoreB - scoreA;
      })
      .slice(0, 3)
      .map((n) => n.lbl)
      .filter(Boolean);

    const metaName = NaturalLanguageSynthesizer.synthesizeOntologicalCategory(
      top3,
      type,
      this.agent?.graph
    );

    // 4. Construct and install MetaNode
    const metaNode = {
      id: clusterHash,
      lbl: metaName,
      sdr: centroidSDR,
      act: 0.85,
      blf: 0.9,
      type: type,
      level: type === "SUPER_META" ? 3 : 2,
      isAbstract: true,
      members: cluster.map((n) => n.id),
    };

    this.agent.graph.setNode(clusterHash, metaNode);
    this.synthesizedCount++;
    if (this.metaNodeIds) this.metaNodeIds.add(clusterHash);

    // Store provisional membership hints only. MDL compression is an internal
    // structure criterion, not independent evidence about the external world.
    if (cuckoo) {
      cuckoo.registerMembership(metaName);
      cuckoo.registerMembership(clusterHash);
      if (metaNode.sdr) cuckoo.registerMembership(metaNode.sdr);
    }

    // 5. Establish Bidirectional Typed Hyper-Edges
    for (const member of cluster) {
      this.agent.graph.addNeighbor(member, clusterHash, metaName, "MEMBER_OF");
      this.agent.graph.addNeighbor(metaNode, member.id, member.lbl, "GENERALIZES");
    }

    // Evaluate Hypergraph Topological Diffusion & Spectral Persistent Homology for n-ary clusters
    if (cluster.length >= 3) {
      const hypergraphTopo = (this.agent.intel && this.agent.intel.hypergraphTopology) || (BitIntel && BitIntel.hypergraphTopology) || null;
      if (hypergraphTopo && typeof hypergraphTopo.solveHypergraphPersistentHomology === "function") {
        const hyperContext = {
          vertices: cluster.map(n => n.id || n.lbl),
          hyperedges: [{ id: clusterHash, nodes: cluster.map(n => n.id || n.lbl), weight: 1.0 }]
        };
        const topoRes = hypergraphTopo.solveHypergraphPersistentHomology(hyperContext, { voidThreshold: 0.2 });
        if (topoRes && topoRes.topologicalCavities && topoRes.topologicalCavities.length > 0) {
          bus.emit("SYS_LOG", {
            type: "META",
            msg: `KnowledgeSynthesizer Hypergraph TDA: Detected ${topoRes.topologicalCavities.length} n-ary topological cavities in cluster [${metaName}].`
          });
        }
      }
    }

    // 6. Integrate with Working Memory Context & Goal Optimization
    const wmCtx = this.agent.workingMemory?.contextSDR || this.agent.ctxSDR;
    if (wmCtx && metaNode.sdr) {
      wmCtx.blendMut(metaNode.sdr, 0.25);
    }
    if (this.agent.goalManager) {
      this.agent.goalManager._goalsDirty = true;
    }

    const synthesisSentence = `Galois Concept Synthesis: Formulated higher-order ${type} node "${metaName}" generalizing ${cluster.length} concepts [${cluster.map(c => c.lbl).join(", ")}] with Two-Part MDL description compression.`;
    metaNode.synthesisSentence = synthesisSentence;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `KnowledgeSynthesizer: Created ${type} [${metaName}] (${cluster.length} member concepts | MDL Validated).`,
    });

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        synthesisSentence,
        this.agent.graph,
        { blf: 0.95, galoisSynthesis: true }
      );
    }

    bus.emit("GRAPH_UPDATE", { type: "NODE_ADDED", node: metaNode });
    return metaNode;
  }

  destroy() {
    if (this._synthesisInterval) {
      clearInterval(this._synthesisInterval);
      this._synthesisInterval = null;
    }
    this.metaNodeIds.clear();
    this.agent = null;
  }
}

// Export singleton instance for seamless backward compatibility
export const KnowledgeSynthesizer = new KnowledgeSynthesizerClass();
