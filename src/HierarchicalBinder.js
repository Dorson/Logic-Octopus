import { SDR } from "./structs.js";
import { Sys, Bitwise } from "./utils.js";
import { BitIntel } from "./BitIntel.js";

export class HierarchicalBinder {
  
  /**
   * Neuro-Symbolic Integration (AST + SDR)
   * Recursively compiles an Abstract Syntax Tree (AST) of a logical rule into a single Holographic Reduced Representation (HRR).
   * @param {Object} ast - Logical AST (e.g., { op: 'AND', left: { type: 'Var', name: 'A' }, right: { type: 'Var', name: 'B' } })
   * @returns {SDR} Compiled HRR
   */
  static bindAST(ast) {
    if (!ast) return SDR.acquire();
    
    if (ast.type === 'Var' || ast.type === 'Const') {
      return SDR.simHash(ast.name || ast.value);
    }
    
    const leftSDR = ast.left ? HierarchicalBinder.bindAST(ast.left) : SDR.acquire();
    const rightSDR = ast.right ? HierarchicalBinder.bindAST(ast.right) : SDR.acquire();
    
    const opSDR = SDR.simHash(ast.op || "UNKNOWN_OP");
    
    // Bind operation with left (rotate 11)
    const opLeft = opSDR.rotateBind(leftSDR, 11);
    
    // Bind result with right (rotate 17)
    const finalSDR = opLeft.rotateBind(rightSDR, 17);
    
    SDR.release(leftSDR);
    SDR.release(rightSDR);
    SDR.release(opSDR);
    SDR.release(opLeft);
    
    return finalSDR;
  }

  static bindConcepts(graphManager, nodeA, nodeB) {
    if (!nodeA || !nodeB) return null;

    // Prevent recursive sentence/phrase concatenation (e.g. A_B_C_D_E)
    // If either concept is already a compound term or is long, link them via directed adjacency edge instead of string concatenation.
    if (
      nodeA.lbl.includes("_") ||
      nodeB.lbl.includes("_") ||
      nodeA.lbl.length > 20 ||
      nodeB.lbl.length > 20
    ) {
      BitIntel.adjMatrix.addDirectedEdge(nodeA.id, nodeB.id, true);
      return nodeB;
    }

    // Generate a new label for the bound concept (at most two atomic words)
    const newLabel = `${nodeA.lbl}_${nodeB.lbl}`;
    const newId = Sys.hash(newLabel);

    // Check if it already exists
    if (graphManager.nodes.has(newId)) {
      const existing = graphManager.nodes.get(newId);
      existing.act = 1;
      existing.blf = Math.min(1, existing.blf + 0.1);
      graphManager.dirtySet.add(newId);
      return existing;
    }

    // Use rotation to bind the two concept SDRs (makes A_B different from B_A)
    const boundSDR = nodeA.sdr.rotateBind(nodeB.sdr, 17);

    // Create new bound concept node
    const blf = (nodeA.blf + nodeB.blf) / 2;
    const n = {
      id: newId,
      lbl: newLabel,
      sdr: boundSDR,
      blf: blf,
      act: 1,
      ft: 128,
      fp: 255,
      oIds: [nodeA.id, nodeB.id],
      oNames: [nodeA.lbl, nodeB.lbl],
      flags: 0,
      born: Date.now(),
      cmsH1: Sys.murmur32(newLabel, 0x1337),
      cmsH2: Sys.murmur32(newLabel, 0xbabe),
    };

    graphManager.updateMicroFeatures(n);
    graphManager.setNode(newId, n);

    // Add edges to adjacency matrix
    BitIntel.adjMatrix.addEdge(newId, nodeA.id);
    BitIntel.adjMatrix.addEdge(newId, nodeB.id);

    return n;
  }

  static processSequence(graphManager, sequence) {
    if (!sequence || sequence.length < 2) return [];
    const boundNodes = [];
    for (let i = 0; i < sequence.length - 1; i++) {
      const bound = this.bindConcepts(
        graphManager,
        sequence[i],
        sequence[i + 1],
      );
      if (bound) boundNodes.push(bound);
    }
    return boundNodes;
  }

  static encodeSentenceSDR(sentence) {
    if (!sentence) return SDR.acquire();
    const tokens = Sys.tokenize(sentence.toLowerCase());
    return SDR.sequence(tokens);
  }

  /**
   * Binds a clique of concept octets into a Level 2 Octet Forest Root hyper-node.
   * Uses position-rotated fractal folding to preserve order and sub-octet structural relationships.
   * @param {GraphManager} graphManager
   * @param {Array} octetNodes - Array of 3-8 nodes comprising the octet
   * @param {string} forestLabel - Optional label for the forest root
   * @returns {Object} The created or updated Octet Forest Root node
   */
  static bindOctetForest(graphManager, octetNodes, forestLabel = null) {
    if (!octetNodes || octetNodes.length === 0) return null;

    // Determine highest level among child nodes
    let maxChildLevel = 0;
    for (const node of octetNodes) {
      if (node.level !== undefined) {
        maxChildLevel = Math.max(maxChildLevel, node.level);
      } else {
        node.level = node.lbl.startsWith("oct_") ? 1 : 0;
        maxChildLevel = Math.max(maxChildLevel, node.level);
      }
    }
    const forestLevel = maxChildLevel + 1;

    // Cognitive Linguistics: Identify the Semantic Prototype (Hyperbolic Fréchet Mean) within the Octet Forest
    let bestCentroidScore = -Infinity;
    let prototypeNode = octetNodes[0];
    for (const cand of octetNodes) {
      let score = 0;
      for (const other of octetNodes) {
        if (cand === other) continue;
        const pDist = Bitwise.poincareDistance(cand.sdr.b, other.sdr.b);
        score += (1.0 / (1.0 + pDist));
      }
      if (score > bestCentroidScore) {
        bestCentroidScore = score;
        prototypeNode = cand;
      }
    }

    let rootName = Sys.cleanConceptLabel(prototypeNode.lbl) || "octet";
    const label = forestLabel || `octet_forest: ${rootName} (L${forestLevel})`;
    const forestId = Sys.hash(label);

    if (graphManager.nodes.has(forestId)) {
      const existing = graphManager.nodes.get(forestId);
      existing.act = 1.0;
      existing.blf = Math.min(1.0, existing.blf + 0.1);
      graphManager.dirtySet.add(forestId);
      return existing;
    }

    // Cognitive linguistic structure: Prototype anchors the center of hyperbolic disc,
    // periphery rotates based on Poincaré geodesic distance from prototype
    const rotatedSDRs = octetNodes.map((n) => {
      if (n === prototypeNode) return n.sdr.clone();
      const pDist = Bitwise.poincareDistance(prototypeNode.sdr.b, n.sdr.b);
      const rotShift = Math.floor(pDist * 32) % 256;
      return n.sdr.circShift(rotShift);
    });

    const forestSDR = SDR.fractalFold(rotatedSDRs);
    for (const rSdr of rotatedSDRs) SDR.release(rSdr);

    const avgBlf = octetNodes.reduce((acc, n) => acc + n.blf, 0) / octetNodes.length;

    const forestNode = {
      id: forestId,
      lbl: label,
      sdr: forestSDR,
      blf: Math.min(1.0, avgBlf + 0.1),
      act: 1.0,
      level: forestLevel,
      ft: 128,
      fp: 255,
      oIds: octetNodes.map((n) => n.id),
      oNames: octetNodes.map((n) => n.lbl),
      oRels: octetNodes.map((n) => n === prototypeNode ? "semantic_prototype" : "forest_branch"),
      flags: 3, // Flag as Forest Root
      born: Date.now(),
      cmsH1: Sys.murmur32(label, 0x1337),
      cmsH2: Sys.murmur32(label, 0xbabe),
    };
    graphManager.updateMicroFeatures(forestNode);
    graphManager.setNode(forestId, forestNode);

    // Link forest root with octet child nodes
    for (const child of octetNodes) {
      BitIntel.adjMatrix.addDirectedEdge(forestId, child.id, true);
      BitIntel.adjMatrix.addDirectedEdge(child.id, forestId, true);

      if (!child.oIds) child.oIds = [];
      if (!child.oRels) child.oRels = [];
      if (!child.oIds.includes(forestId)) {
        child.oIds.push(forestId);
        child.oRels.push("part_of");
      }
      child.parentForestId = forestId;
    }

    // Register into SemanticForest LSH
    if (BitIntel.semanticForest) {
      BitIntel.semanticForest.insert(forestId, forestSDR);
    }
    if (BitIntel.lsh) {
      BitIntel.lsh.insert(forestId, forestSDR);
    }

    return forestNode;
  }

  /**
   * Binds multiple Level 2 Octet Forest Roots into a Level 3 Meta Domain abstraction.
   * @param {GraphManager} graphManager
   * @param {Array} forestRoots - Level 2 forest root nodes
   * @param {string} domainLabel - Optional custom domain label
   * @returns {Object} Level 3 Meta Domain node
   */
  static bindMetaDomain(graphManager, forestRoots, domainLabel = null) {
    if (!forestRoots || forestRoots.length === 0) return null;

    let rootName = Sys.cleanConceptLabel(forestRoots[0].lbl) || "domain";
    const label = domainLabel || `meta_domain_${rootName}_L3_${forestRoots.length}`;
    const domainId = Sys.hash(label);

    if (graphManager.nodes.has(domainId)) {
      const existing = graphManager.nodes.get(domainId);
      existing.act = 1.0;
      existing.blf = Math.min(1.0, existing.blf + 0.1);
      graphManager.dirtySet.add(domainId);
      return existing;
    }

    // Fold SDRs of Forest Roots and project to Level 3 space
    const rootSdrs = forestRoots.map((n) => n.sdr);
    const foldedSdr = SDR.fractalFold(rootSdrs);
    const domainSDR = HierarchicalBinder.projectLevel(foldedSdr, 3);
    SDR.release(foldedSdr);

    const avgBlf = forestRoots.reduce((acc, n) => acc + n.blf, 0) / forestRoots.length;

    const domainNode = {
      id: domainId,
      lbl: label,
      sdr: domainSDR,
      blf: Math.min(1.0, avgBlf + 0.1),
      act: 1.0,
      level: 3,
      ft: 128,
      fp: 255,
      oIds: forestRoots.map((n) => n.id),
      oNames: forestRoots.map((n) => n.lbl),
      oRels: forestRoots.map(() => "domain_canopy"),
      flags: 7, // Flag as Meta Domain Canopy Root
      born: Date.now(),
      cmsH1: Sys.murmur32(label, 0x1337),
      cmsH2: Sys.murmur32(label, 0xbabe),
    };

    graphManager.updateMicroFeatures(domainNode);
    graphManager.setNode(domainId, domainNode);

    // Link Meta Domain root with Level 2 forest roots
    for (const forestRoot of forestRoots) {
      BitIntel.adjMatrix.addDirectedEdge(domainId, forestRoot.id, true);
      BitIntel.adjMatrix.addDirectedEdge(forestRoot.id, domainId, true);

      if (!forestRoot.oIds) forestRoot.oIds = [];
      if (!forestRoot.oRels) forestRoot.oRels = [];
      if (!forestRoot.oIds.includes(domainId)) {
        forestRoot.oIds.push(domainId);
        forestRoot.oRels.push("part_of");
      }
      forestRoot.parentMetaDomainId = domainId;
    }

    if (BitIntel.semanticForest) {
      BitIntel.semanticForest.insert(domainId, domainSDR);
    }
    if (BitIntel.lsh) {
      BitIntel.lsh.insert(domainId, domainSDR);
    }

    return domainNode;
  }

  /**
   * Scans and synthesizes the graph into multi-tier hierarchical layers:
   * Level 0: Atomic leaf concepts
   * Level 1: Octet concept clusters
   * Level 2: Octet Forest roots
   * Level 3: Meta-Domain abstractions
   */
  static async synthesizeHierarchicalLayers(graphManager) {
    if (!graphManager || graphManager.nodes.size === 0) return { l0: 0, l1: 0, l2: 0, l3: 0 };

    let l0Count = 0, l1Count = 0, l2Count = 0, l3Count = 0;
    const unassignedOctets = [];
    const unassignedForests = [];

    // Yield periodically during large graph node analysis
    let iterCount = 0;
    let loopStart = performance.now();
    
    // Process active chunk nodes instead of the entire 45k graph to avoid scaling O(N) penalties
    let candidateNodes = [];
    if (graphManager.chunkManager) {
      const activeChunk = graphManager.chunkManager.getActiveChunk();
      if (activeChunk) candidateNodes = graphManager.chunkManager.getChunkNodes(activeChunk.id);
    }
    
    if (candidateNodes.length === 0 && graphManager.getActiveSection) {
      candidateNodes = graphManager.getActiveSection(2000);
    }

    if (candidateNodes.length === 0) {
      // Bounded fallback iterator
      let c = 0;
      for (const node of graphManager.nodes.values()) {
        candidateNodes.push(node);
        if (++c > 2000) break;
      }
    }

    for (const node of candidateNodes) {
      iterCount++;
      if ((iterCount & 511) === 0 && performance.now() - loopStart > 4.0) {
        await new Promise(r => setTimeout(r, 0));
        loopStart = performance.now();
      }

      if (node.level === undefined) {
        if (node.lbl.startsWith("meta_domain_") || node.flags === 7) {
          node.level = 3;
        } else if (node.lbl.startsWith("octet_forest:") || node.flags === 3) {
          node.level = 2;
        } else if (node.lbl.startsWith("oct_") || (node.oIds && node.oIds.length >= 3)) {
          node.level = 1;
        } else {
          node.level = 0;
        }
      }

      switch (node.level) {
        case 0: l0Count++; break;
        case 1:
          l1Count++;
          if (!node.parentForestId) unassignedOctets.push(node);
          break;
        case 2:
          l2Count++;
          if (!node.parentMetaDomainId) unassignedForests.push(node);
          break;
        case 3: l3Count++; break;
      }
    }

    const calcSim = (nA, nB) => {
      if (!nA || !nB || !nA.sdr || !nB.sdr) return 0;
      let sim = 0;
      if (typeof nA.sdr.hybridSimilarity === "function") sim = nA.sdr.hybridSimilarity(nB.sdr);
      else if (typeof nA.sdr.cosineSimilarity === "function") sim = nA.sdr.cosineSimilarity(nB.sdr);
      else if (typeof nA.sdr.cosine === "function") sim = nA.sdr.cosine(nB.sdr);
      
      if (graphManager && graphManager.bitIntel && graphManager.bitIntel.adjMatrix) {
        const pmaResult = graphManager.bitIntel.adjMatrix.getPointwiseMutualAffinity(nA.id, nB.id, graphManager.nodes);
        if (pmaResult && pmaResult.pma) {
           sim = sim * 0.4 + pmaResult.pma * 0.6;
        }
      }
      return sim;
    };

    // Auto-weave unassigned Level 1 Octets into Level 2 Octet Forests by semantic proximity
    if (unassignedOctets.length >= 3) {
      const remaining = [...unassignedOctets];
      const maxPasses = Math.min(30, Math.floor(remaining.length / 3));
      loopStart = performance.now();
      for (let p = 0; p < maxPasses && remaining.length >= 3; p++) {
        if (performance.now() - loopStart > 4.0) {
          await new Promise(r => setTimeout(r, 0));
          loopStart = performance.now();
        }
        const seed = remaining.shift();
        const candidatePool = remaining.slice(0, 16);
        let bestIdx1 = -1, bestSim1 = -1;
        let bestIdx2 = -1, bestSim2 = -1;
        for (let i = 0; i < candidatePool.length; i++) {
          const sim = calcSim(seed, candidatePool[i]);
          if (sim > bestSim1) {
            bestSim2 = bestSim1;
            bestIdx2 = bestIdx1;
            bestSim1 = sim;
            bestIdx1 = i;
          } else if (sim > bestSim2) {
            bestSim2 = sim;
            bestIdx2 = i;
          }
        }
        if (bestIdx1 !== -1 && bestIdx2 !== -1) {
          const highIdx = Math.max(bestIdx1, bestIdx2);
          const lowIdx = Math.min(bestIdx1, bestIdx2);
          const n1 = remaining.splice(highIdx, 1)[0];
          const n2 = remaining.splice(lowIdx, 1)[0];
          const cluster = [seed, n1, n2];
          HierarchicalBinder.bindOctetForest(graphManager, cluster);
          l2Count++;
        }
      }
    }

    // Auto-weave unassigned Level 2 Octet Forests into Level 3 Meta Domains by semantic proximity
    if (unassignedForests.length >= 2) {
      const remaining = [...unassignedForests];
      const maxPasses = Math.min(20, Math.floor(remaining.length / 2));
      loopStart = performance.now();
      for (let p = 0; p < maxPasses && remaining.length >= 2; p++) {
        if (performance.now() - loopStart > 4.0) {
          await new Promise(r => setTimeout(r, 0));
          loopStart = performance.now();
        }
        const seed = remaining.shift();
        const candidatePool = remaining.slice(0, 12);
        let bestIdx = -1, bestSim = -1;
        for (let i = 0; i < candidatePool.length; i++) {
          const sim = calcSim(seed, candidatePool[i]);
          if (sim > bestSim) {
            bestSim = sim;
            bestIdx = i;
          }
        }
        if (bestIdx !== -1) {
          const n1 = remaining.splice(bestIdx, 1)[0];
          const cluster = [seed, n1];
          HierarchicalBinder.bindMetaDomain(graphManager, cluster);
          l3Count++;
        }
      }
    }

    return { l0: l0Count, l1: l1Count, l2: l2Count, l3: l3Count };
  }

  /**
   * Bitwise Level Projection: Projects an SDR into a specific hierarchical level representation
   * by applying circular bitwise rotations keyed by level.
   */
  static projectLevel(sdr, targetLevel) {
    if (!sdr) return SDR.acquire();
    const shift = (targetLevel * 19) % 256;
    return sdr.circShift(shift);
  }

  /**
   * Inverse Level Projection: Unprojects an SDR from a level back to base space.
   */
  static unprojectLevel(sdr, sourceLevel) {
    if (!sdr) return SDR.acquire();
    const shift = (256 - ((sourceLevel * 19) % 256)) % 256;
    return sdr.circShift(shift);
  }

  /**
   * Creates a higher-order logical concept by abstracting over a set of nodes.
   * @param {GraphManager} graphManager
   * @param {Array} nodes
   * @param {string} label
   * @returns {Object} The new abstract node.
   */
  static abstract(graphManager, nodes, label = null) {
    if (!nodes || nodes.length === 0) return null;

    // 1. Generate a label if not provided
    let cleanRoot = Sys.cleanConceptLabel(nodes[0].lbl);
    if (!cleanRoot) cleanRoot = "concept";

    const newLabel = label || `abstract_${cleanRoot}_${nodes.length}`;
    const newId = Sys.hash(newLabel);

    // 2. Check if it already exists
    if (graphManager.nodes.has(newId)) {
      const existing = graphManager.nodes.get(newId);
      existing.act = 1;
      existing.blf = Math.min(1, existing.blf + 0.05);
      graphManager.dirtySet.add(newId);
      return existing;
    }

    // 3. Calculate the aggregate SDR using Fractal Knowledge Compression
    const nodeSdrs = nodes.map((n) => n.sdr);
    const aggregateSdr = SDR.fractalFold(nodeSdrs);

    // 4. Create the abstract node
    const avgBlf = nodes.reduce((acc, n) => acc + n.blf, 0) / nodes.length;
    const n = {
      id: newId,
      lbl: newLabel,
      sdr: aggregateSdr,
      blf: avgBlf,
      act: 1,
      ft: 128,
      fp: 255,
      oIds: nodes.map((node) => node.id),
      oNames: nodes.map((node) => node.lbl),
      oRels: nodes.map(() => "is_singular"), // Abstract node "is_singular" each instance
      flags: 1, // Flag as abstract/category
      born: Date.now(),
      cmsH1: Sys.murmur32(newLabel, 0x1337),
      cmsH2: Sys.murmur32(newLabel, 0xbabe),
    };

    graphManager.updateMicroFeatures(n);
    graphManager.setNode(newId, n);

    // 5. Add hierarchical edges (Abstract -> Instances)
    for (const instance of nodes) {
      // Abstract node "is_singular" the instance
      BitIntel.adjMatrix.addDirectedEdge(newId, instance.id, true);
      // Instance "part_of" the abstract node
      BitIntel.adjMatrix.addDirectedEdge(instance.id, newId, true);

      // Update instance node to point back to the abstraction
      if (!instance.oIds) instance.oIds = [];
      if (!instance.oRels) instance.oRels = [];
      if (!instance.oIds.includes(newId)) {
        instance.oIds.push(newId);
        instance.oRels.push("part_of");
      }
    }

    return n;
  }
}
