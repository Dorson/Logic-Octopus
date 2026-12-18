import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys } from "../utils.js";
import { bus } from "../bus.js";

/**
 * KnowledgeAbstraction handles the creation of hierarchical representations
 * by clustering the knowledge graph and generating super-nodes.
 */
export class KnowledgeAbstraction {
  constructor(agent) {
    this.agent = agent;
    this.superNodes = new Map(); // clusterLabel -> superNodeId
    this.stability = new Map(); // nodeId -> { clusterId, count }
  }

  /**
   * Performs modular chunk-based abstraction:
   * 1. Focuses strictly on an active or focal cognitive chunk (64-128 nodes)
   * 2. Clusters nodes in the chunk via bitwise centroid & hybrid similarity
   * 3. Generates super-nodes / axiom nodes for dense clusters
   * 4. Links super-nodes to member nodes and semantically close super-nodes
   * Runs in <0.5ms instead of freezing the entire graph with global LPA.
   */
  abstract(targetChunkId = null) {
    if (!this.agent || !this.agent.graph || this.agent.graph.nodes.size < 10) return;

    const chunkManager = this.agent.graph.chunkManager;
    let targetChunk = null;

    if (chunkManager) {
      if (targetChunkId) {
        targetChunk = chunkManager.chunks.get(targetChunkId);
      } else {
        targetChunk = chunkManager.getActiveChunk();
      }
    }

    if (targetChunk && chunkManager) {
      this._abstractChunk(targetChunk, chunkManager);
    } else {
      // Fallback for non-chunked small graphs
      this._abstractSmallGraph();
    }
  }

  _abstractChunk(chunk, chunkManager) {
    const microClusters = chunkManager.clusterChunk(chunk.id, 0.42);
    if (!microClusters || microClusters.length === 0) return;

    let superNodesCreated = 0;

    for (const clusterNodes of microClusters) {
      if (clusterNodes.length < 3) continue; // Ignore trivial pairs

      const nodeIds = clusterNodes.map(n => n.id);
      const sdrs = clusterNodes.map(n => n.sdr).filter(Boolean);
      if (sdrs.length === 0) continue;

      // Update stability for constituent nodes
      for (const id of nodeIds) {
        const current = this.stability.get(id);
        if (current && current.clusterId === chunk.id) {
          current.count++;
        } else {
          this.stability.set(id, { clusterId: chunk.id, count: 1 });
        }
      }

      const stableCount = nodeIds.filter(
        (id) => (this.stability.get(id)?.count || 0) > 3,
      ).length;
      const isAxiomCandidate = stableCount > nodeIds.length * 0.6;

      const superSdr = SDR.bundle(sdrs, isAxiomCandidate ? 0.7 : 0.5);

      // Find the most central node (highest activation/belief)
      let bestNode = clusterNodes[0];
      let bestScore = -1;
      for (const node of clusterNodes) {
        const score = (node.blf || 0.5) * 0.5 + (node.act || 0) * 0.3 + ((node.oIds?.length || 0) / 8) * 0.2;
        if (score > bestScore) {
          bestScore = score;
          bestNode = node;
        }
      }

      let rootLbl = (bestNode.lbl || "CONCEPT")
        .replace(/\[(ABSTRACT|AXIOM):\s*/gi, "")
        .replace(/\]/g, "")
        .replace(/abstract_/gi, "")
        .replace(/axiom_/gi, "")
        .trim();

      if (!rootLbl) rootLbl = "CONCEPT";

      const superLabel = isAxiomCandidate
        ? `[AXIOM: ${rootLbl.toUpperCase()}]`
        : `[ABSTRACT: ${rootLbl.toUpperCase()}]`;

      const superNode = this.agent.graph.add(superLabel, 0.9, true);
      superNode.sdr = superSdr;
      this.agent.graph.refreshNodeECC?.(superNode);
      superNode.isAbstract = true;
      superNode.clusterId = chunk.id;
      superNode.constituentCount = nodeIds.length;

      if (isAxiomCandidate) {
        superNode.flags |= 32; // FLAG_AXIOM
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Knowledge Distillation: Promoted chunk cluster [${bestNode.lbl}] to AXIOM node.`,
        });
      }

      // Link constituents to super-node
      for (const node of clusterNodes) {
        this.agent.graph.addNeighbor(node, superNode.id, superNode.lbl, "part_of");
        this.agent.graph.addNeighbor(superNode, node.id, node.lbl, "contains");
        if (isAxiomCandidate) {
          node.flags |= 128; // FLAG_DISTILLED
        }
      }

      this.superNodes.set(chunk.id, superNode.id);
      superNodesCreated++;

      // Connect super-node to existing super-nodes if semantically affine (bounded to 3 links)
      let peerLinks = 0;
      for (const [otherChunkId, otherSuperId] of this.superNodes.entries()) {
        if (otherChunkId === chunk.id) continue;
        const otherSuper = this.agent.graph.nodes.get(otherSuperId);
        if (otherSuper && otherSuper.sdr) {
          const sim = superSdr.hybridSimilarity(otherSuper.sdr);
          if (sim > 0.45) {
            this.agent.graph.addNeighbor(superNode, otherSuper.id, otherSuper.lbl, "relates_to");
            peerLinks++;
            if (peerLinks >= 3) break;
          }
        }
      }
    }

    if (superNodesCreated > 0) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Knowledge Abstraction: Modularly abstracted chunk [${chunk.id}] (${superNodesCreated} super-nodes created).`,
      });
    }
  }

  _abstractSmallGraph() {
    if (this.agent.graph.nodes.size < 15) return;
    const sampleNodes = [];
    let count = 0;
    for (const node of this.agent.graph.nodes.values()) {
      if (node && node.sdr && !node.isAbstract && !node.lbl.startsWith("tool:") && !node.lbl.startsWith("file:")) {
        sampleNodes.push(node);
      }
      if (++count >= 40) break;
    }
    if (sampleNodes.length < 3) return;

    // Coherent semantic seed-expansion micro-clustering
    sampleNodes.sort((a, b) => ((b.act || 0) + (b.blf || 0)) - ((a.act || 0) + (a.blf || 0)));
    const seed = sampleNodes[0];
    const cluster = [seed];

    for (let i = 1; i < sampleNodes.length; i++) {
      const candidate = sampleNodes[i];
      const sim = seed.sdr.hybridSimilarity(candidate.sdr);
      if (sim > 0.38) {
        cluster.push(candidate);
        if (cluster.length >= 5) break;
      }
    }

    if (cluster.length < 3) return; // Only abstract if genuine semantic affinity exists

    const sdrs = cluster.map(n => n.sdr);
    const superSdr = SDR.bundle(sdrs, 0.5);
    const superLabel = `[ABSTRACT: ${(seed.lbl || 'CONCEPT').toUpperCase()}]`;
    const superNode = this.agent.graph.add(superLabel, 0.85, true);
    superNode.sdr = superSdr;
      this.agent.graph.refreshNodeECC?.(superNode);
    superNode.isAbstract = true;

    for (const node of cluster) {
      this.agent.graph.addNeighbor(node, superNode.id, superNode.lbl, "part_of");
      this.agent.graph.addNeighbor(superNode, node.id, node.lbl, "contains");
    }
  }

  /**
   * Tracks how long nodes stay in the same cluster.
   */
  _updateStability(labels) {
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      const nodeId = BitIntel.adjMatrix.reverseMap[i];
      if (nodeId === undefined) continue;

      const current = this.stability.get(nodeId);
      if (current && current.clusterId === label) {
        current.count++;
      } else {
        this.stability.set(nodeId, { clusterId: label, count: 1 });
      }
    }
  }

  /**
   * Creates a super-node for each unique cluster label.
   * A super-node's SDR is the bundle of all constituent node SDRs.
   */
  _generateSuperNodes(labels) {
    const clusters = new Map(); // label -> [nodeIds]
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      const hashId = BitIntel.adjMatrix.reverseMap[i];
      if (hashId === undefined) continue;

      if (!clusters.has(label)) clusters.set(label, []);
      clusters.get(label).push(hashId);
    }

    for (const [label, nodeIds] of clusters.entries()) {
      if (nodeIds.length < 3) continue; // Ignore tiny clusters

      const sdrs = nodeIds
        .map((id) => this.agent.graph.nodes.get(id)?.sdr)
        .filter(Boolean);
      if (sdrs.length === 0) continue;

      // Step 113: Distillation - Use higher threshold for Axiom Nodes
      const stableCount = nodeIds.filter(
        (id) => (this.stability.get(id)?.count || 0) > 3,
      ).length;
      const isAxiomCandidate = stableCount > nodeIds.length * 0.6;

      const superSdr = SDR.bundle(sdrs, isAxiomCandidate ? 0.7 : 0.5);

      // Generate a label for the super-node based on the most central node in the cluster
      let bestNode = null;
      let maxPr = -1;
      for (const id of nodeIds) {
        const idx = BitIntel.adjMatrix.idMap.get(id);
        const pr =
          idx !== undefined ? BitIntel.adjMatrix.prScores[idx] || 0 : 0;
        if (pr > maxPr) {
          maxPr = pr;
          bestNode = this.agent.graph.nodes.get(id);
        }
      }

      if (!bestNode) continue;

      // Sanitize root label to prevent nested [ABSTRACT: [ABSTRACT: ...]] and abstract_abstract_
      let rootLbl = bestNode.lbl
        .replace(/\[(ABSTRACT|AXIOM):\s*/gi, "")
        .replace(/\]/g, "")
        .replace(/abstract_/gi, "")
        .replace(/axiom_/gi, "")
        .trim();

      if (!rootLbl) rootLbl = "CONCEPT";

      const superLabel = isAxiomCandidate
        ? `[AXIOM: ${rootLbl.toUpperCase()}]`
        : `[ABSTRACT: ${rootLbl.toUpperCase()}]`;
      const superNode = this.agent.graph.add(superLabel, 0.9, true);
      superNode.sdr = superSdr;
      this.agent.graph.refreshNodeECC?.(superNode);
      superNode.isAbstract = true;
      superNode.clusterId = label;
      superNode.constituentCount = nodeIds.length;

      if (isAxiomCandidate) {
        superNode.flags |= 32; // FLAG_AXIOM
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Knowledge Distillation: Promoted cluster [${bestNode.lbl}] to AXIOM node.`,
        });
      }

      // Link constituents to super-node
      for (const id of nodeIds) {
        const node = this.agent.graph.nodes.get(id);
        if (node) {
          this.agent.graph.addNeighbor(
            node,
            superNode.id,
            superNode.lbl,
            "part_of",
          );
          this.agent.graph.addNeighbor(
            superNode,
            node.id,
            node.lbl,
            "contains",
          );

          if (isAxiomCandidate) {
            node.flags |= 128; // FLAG_DISTILLED
          }
        }
      }

      this.superNodes.set(label, superNode.id);
    }
  }

  /**
   * Links super-nodes based on edges between their constituent nodes.
   */
  _linkSuperNodes(labels) {
    for (let uIdx = 0; uIdx < BitIntel.adjMatrix.nextId; uIdx++) {
      const uLabel = labels[uIdx];
      const uSuperId = this.superNodes.get(uLabel);
      if (!uSuperId) continue;

      const row = BitIntel.adjMatrix.matrix.rows.get(uIdx);
      if (!row) continue;

      for (let [wordIdx, word] of row.entries()) {
        let w = word;
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          let vIdx = (wordIdx << 5) + bit;
          let vLabel = labels[vIdx];

          if (uLabel !== vLabel) {
            const vSuperId = this.superNodes.get(vLabel);
            if (vSuperId) {
              const uSuper = this.agent.graph.nodes.get(uSuperId);
              const vSuper = this.agent.graph.nodes.get(vSuperId);
              if (uSuper && vSuper) {
                this.agent.graph.addNeighbor(
                  uSuper,
                  vSuper.id,
                  vSuper.lbl,
                  "relates_to",
                );
              }
            }
          }
          w = (w & (w - 1)) >>> 0;
        }
      }
    }
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.superNodes.clear();
    this.stability.clear();
    this.agent = null;
  }
}
