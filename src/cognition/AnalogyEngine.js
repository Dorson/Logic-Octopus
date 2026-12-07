import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { SDR } from "../core/structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { BitIntel } from "../BitIntel.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { BitwiseCategoryFunctor } from "./BitwiseCategoryFunctor.js";

/**
 * AnalogyEngine.js
 * Implements bitwise analogical reasoning using SDR binding and vector symbolic architectures.
 * Handles patterns like "A is to B as C is to D" grounded in Gentner's Structure-Mapping Theory (SME).
 */
export class AnalogyEngine {
  constructor(agent) {
    this.agent = agent;
    this.relationSDRs = new Map(); // relationName -> SDR
    this._initRelations();
  }

  _initRelations() {
    const relations = [
      "is_a",
      "part_of",
      "causes",
      "prevents",
      "similar_to",
      "opposite_of",
      "used_for",
      "located_at",
      "enables",
      "leads_to",
      "defines",
    ];
    for (const rel of relations) {
      this.relationSDRs.set(rel, SDR.simHash(`REL_${rel}`));
    }
  }

  /**
   * Category-Theoretic Functorial Structure Mapping for Multi-Hop Analogical Reasoning:
   * 1. Multi-hop relational path extraction: Identifies directed path homomorphisms from A to B (depth 1..maxDepth).
   * 2. SWAR Bitwise Relational Path Composition: Composes sequence of morphisms (r1 o r2 o ... o rk).
   * 3. Functorial Target Search & Projection: Searches for isomorphic paths from C, or projects C into target domain via F(M).
   * 4. Galois Subconcept Lattice & Structural Symmetry Grounding: Measures intent preservation and topological symmetry.
   * 5. Natural Language Crystallization: Formulates articulate analogical statements.
   * @param {string} a Source domain domain-head
   * @param {string} b Source domain range-tail
   * @param {string} c Target domain domain-head
   * @param {Object} [options]
   * @returns {Promise<{ success: boolean, a: string, b: string, c: string, d: string|null, sourcePath: Array, targetPath: Array, functorMorphism: string, functorialFidelity: number, galoisSymmetryScore: number, systematicityScore: number, explanation: string, analogySentence: string, isMultiHop: boolean }>}
   */
  async findAnalogy(a, b, c, options = {}) {
    if (!a || !b || !c) {
      return {
        success: false,
        a, b, c, d: null,
        sourcePath: [],
        targetPath: [],
        functorMorphism: "none",
        functorialFidelity: 0,
        galoisSymmetryScore: 0,
        systematicityScore: 0,
        explanation: "Analogy query missing arguments.",
        analogySentence: "",
        isMultiHop: false
      };
    }

    const maxDepth = options.maxDepth || 4;
    const minFidelity = options.minFidelity || 0.15;
    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;

    const aId = Sys.hash(a);
    const bId = Sys.hash(b);
    const cId = Sys.hash(c);

    const aNode = graph?.nodes?.get(aId) || null;
    const bNode = graph?.nodes?.get(bId) || null;
    const cNode = graph?.nodes?.get(cId) || null;

    // 1. Extract source relational paths A -> ... -> B
    const sourcePaths = this._findRelationalPaths(graph, aId, bId, maxDepth);
    let bestSourcePath = sourcePaths.length > 0 ? sourcePaths[0] : null;
    let isMultiHop = bestSourcePath ? bestSourcePath.length > 1 : false;

    // Build composed morphism SDR for source path
    let sourceMorphismSDR = null;
    let morphismName = "relational_association";
    if (bestSourcePath && bestSourcePath.length > 0) {
      sourceMorphismSDR = this._composePathMorphism(bestSourcePath);
      morphismName = bestSourcePath.map(p => p.rel).join(" ∘ ");
    } else {
      // Fallback to VSA directional unbinding
      const sdrA = (aNode && aNode.sdr) ? aNode.sdr : SDR.simHash(a);
      const sdrB = (bNode && bNode.sdr) ? bNode.sdr : SDR.simHash(b);
      sourceMorphismSDR = sdrB.extractRotated(sdrA, 17);
      if (!(aNode && aNode.sdr)) SDR.release(sdrA);
      if (!(bNode && bNode.sdr)) SDR.release(sdrB);
    }

    // 2. Search target domain starting from C
    let candidateD = null;
    let bestTargetPath = [];
    let bestFidelity = 0;
    let bestGaloisScore = 0;
    let bestSystematicity = 0;

    // Check if an isomorphic multi-hop path exists from C
    if (graph && cNode && bestSourcePath && bestSourcePath.length > 0) {
      const targetPathMatches = this._searchHomomorphicTargetPaths(graph, cId, bestSourcePath, maxDepth);
      if (targetPathMatches.length > 0) {
        const topMatch = targetPathMatches[0];
        candidateD = topMatch.targetNode.lbl;
        bestTargetPath = topMatch.path;
        bestFidelity = topMatch.fidelity;
        bestSystematicity = 0.85;
      }
    }

    // 3. Functorial VSA projection fallback if no graph path match
    if (!candidateD || bestFidelity < 0.3) {
      const sdrC = (cNode && cNode.sdr) ? cNode.sdr : SDR.simHash(c);
      const dynC = !(cNode && cNode.sdr);

      const targetProjSDR = sourceMorphismSDR.rotateBind(sdrC, 17);
      let bestSim = 0;
      let topLabel = null;

      // Query LSH
      if (graph?.nodes) {
        const candidates = BitIntel?.lsh ? BitIntel.lsh.query(targetProjSDR, 16) : [];
        for (const cid of candidates) {
          if (cid === aId || cid === bId || cid === cId) continue;
          const node = graph.nodes.get(cid);
          if (!node || !node.lbl || !Sys.isNaturalLanguageToken(node.lbl)) continue;
          if (node.lbl === a || node.lbl === b || node.lbl === c) continue;

          const sim = node.sdr ? node.sdr.hybridSimilarity(targetProjSDR, 0.6) : 0.2;
          if (sim > bestSim) {
            bestSim = sim;
            topLabel = node.lbl;
          }
        }
      }

      // Query SemanticSpace decode
      if ((!topLabel || bestSim < 0.35) && semanticSpace && typeof semanticSpace.decodeSDR === "function") {
        const decoded = semanticSpace.decodeSDR(targetProjSDR, 8, 0.35);
        for (const entry of decoded) {
          const w = (entry.word || "").toLowerCase();
          if (w && w !== a.toLowerCase() && w !== b.toLowerCase() && w !== c.toLowerCase() && Sys.isNaturalLanguageToken(w)) {
            if (entry.similarity > bestSim) {
              bestSim = entry.similarity;
              topLabel = entry.word;
              break;
            }
          }
        }
      }

      if (topLabel && bestSim > bestFidelity) {
        candidateD = topLabel;
        bestFidelity = bestSim;
      }

      SDR.release(targetProjSDR);
      if (dynC) SDR.release(sdrC);
    }

    // 4. Ground cross-domain analogical projection in Galois Subconcept Lattice & Structural Symmetry
    const dId = candidateD ? Sys.hash(candidateD) : 0;
    const dNode = graph?.nodes?.get(dId) || null;

    bestGaloisScore = this._evaluateGaloisSymmetry(
      aNode || { lbl: a, sdr: SDR.simHash(a) },
      bNode || { lbl: b, sdr: SDR.simHash(b) },
      cNode || { lbl: c, sdr: SDR.simHash(c) },
      dNode || (candidateD ? { lbl: candidateD, sdr: SDR.simHash(candidateD) } : null)
    );

    if (sourceMorphismSDR) {
      SDR.release(sourceMorphismSDR);
    }

    const success = candidateD !== null && (bestFidelity >= minFidelity || bestGaloisScore >= 0.2);
    const roundedFidelity = parseFloat(Math.min(1.0, Math.max(0, bestFidelity)).toFixed(4));
    const roundedGalois = parseFloat(Math.min(1.0, Math.max(0, bestGaloisScore)).toFixed(4));
    const roundedSyst = parseFloat(Math.min(1.0, Math.max(0, bestSystematicity)).toFixed(4));

    // 5. Formulate articulate natural language explanation
    const pathDesc = isMultiHop
      ? `multi-hop relational path [${bestSourcePath.map(p => `${p.fromLabel} -(${p.rel})-> ${p.toLabel}`).join(", ")}]`
      : `relation [${morphismName}]`;

    const explanation = success
      ? `Functorial Analogical Mapping: [${a}] relates to [${b}] via ${pathDesc}; mapped via structure-preserving functor onto [${c}] yielding [${candidateD}] (Functor Fidelity: ${(roundedFidelity * 100).toFixed(1)}%, Galois Symmetry: ${(roundedGalois * 100).toFixed(1)}%).`
      : `Functorial Analogical Mapping inconclusive for [${a}] : [${b}] :: [${c}] : [?].`;

    const cleanA = NaturalLanguageSynthesizer.sanitizeConceptLabel(a);
    const cleanB = NaturalLanguageSynthesizer.sanitizeConceptLabel(b);
    const cleanC = NaturalLanguageSynthesizer.sanitizeConceptLabel(c);
    const cleanD = candidateD ? NaturalLanguageSynthesizer.sanitizeConceptLabel(candidateD) : null;

    const analogySentence = (success && cleanD)
      ? NaturalLanguageSynthesizer.realizeAnalogy(cleanA, cleanB, cleanC, cleanD, roundedFidelity)
      : `Analogical structure mapping between ${cleanA} and ${cleanC} is currently indeterminate in the knowledge graph.`;

    if (graph && success) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        analogySentence,
        graph,
        { blf: (roundedFidelity + roundedGalois) / 2, analogicalFunctor: true }
      );
    }

    ThoughtLogger.appendScratchpad(analogySentence).catch(() => {});

    return {
      success,
      a,
      b,
      c,
      d: candidateD,
      sourcePath: bestSourcePath || [],
      targetPath: bestTargetPath,
      functorMorphism: morphismName,
      functorialFidelity: roundedFidelity,
      galoisSymmetryScore: roundedGalois,
      systematicityScore: roundedSyst,
      explanation,
      analogySentence,
      isMultiHop
    };
  }

  /**
   * Traverses graph to discover directed relational paths between start and target.
   * @private
   */
  _findRelationalPaths(graph, startId, targetId, maxDepth = 4) {
    if (!graph?.nodes || !startId || !targetId) return [];
    if (startId === targetId) return [];

    const startNode = graph.nodes.get(startId);
    const targetNode = graph.nodes.get(targetId);
    if (!startNode || !targetNode) return [];

    // Direct edge fast check
    if (startNode.oIds) {
      const idx = startNode.oIds.indexOf(targetId);
      if (idx !== -1) {
        return [[{
          from: startId,
          fromLabel: startNode.lbl,
          to: targetId,
          toLabel: targetNode.lbl,
          rel: (startNode.oRels && startNode.oRels[idx]) || "relates_to"
        }]];
      }
    }

    // BFS / Beam path search up to maxDepth
    const queue = [{
      currId: startId,
      path: []
    }];
    const visited = new Set([startId]);
    const foundPaths = [];

    while (queue.length > 0 && foundPaths.length < 5) {
      const { currId, path } = queue.shift();
      if (path.length >= maxDepth) continue;

      const node = graph.nodes.get(currId);
      if (!node || !node.oIds) continue;

      for (let i = 0; i < node.oIds.length; i++) {
        const nextId = node.oIds[i];
        const rel = (node.oRels && node.oRels[i]) || "relates_to";
        const nextNode = graph.nodes.get(nextId);
        if (!nextNode) continue;

        const edge = {
          from: currId,
          fromLabel: node.lbl,
          to: nextId,
          toLabel: nextNode.lbl,
          rel
        };
        const newPath = [...path, edge];

        if (nextId === targetId) {
          foundPaths.push(newPath);
          if (foundPaths.length >= 3) break;
        } else if (!visited.has(nextId) && newPath.length < maxDepth) {
          visited.add(nextId);
          queue.push({ currId: nextId, path: newPath });
        }
      }
    }

    return foundPaths;
  }

  /**
   * Composes a sequence of relational edge morphisms via SWAR bitwise rotation and XOR binding.
   * @private
   */
  _composePathMorphism(pathEdges) {
    if (!pathEdges || pathEdges.length === 0) return SDR.acquire();
    if (pathEdges.length === 1) {
      const rel = pathEdges[0].rel || "assoc";
      return this.relationSDRs.get(rel)?.clone() || SDR.simHash(`REL_${rel}`);
    }

    const composed = SDR.acquire();
    const firstRel = pathEdges[0].rel || "assoc";
    const firstSdr = this.relationSDRs.get(firstRel) || SDR.simHash(`REL_${firstRel}`);
    composed.copyFrom(firstSdr);

    for (let i = 1; i < pathEdges.length; i++) {
      const nextRel = pathEdges[i].rel || "assoc";
      const nextSdr = this.relationSDRs.get(nextRel) || SDR.simHash(`REL_${nextRel}`);
      // SWAR circular shift and XOR binding composition for morphism concatenation
      const rotatedNext = SDR.acquire();
      const shift = ((i * 7) % 31) + 1;
      for (let w = 0; w < 8; w++) {
        rotatedNext.b[w] = ((nextSdr.b[w] << shift) | (nextSdr.b[w] >>> (32 - shift))) >>> 0;
      }
      const newComposed = composed.bind(rotatedNext);
      composed.copyFrom(newComposed);
      SDR.release(rotatedNext);
      SDR.release(newComposed);
    }
    composed.sparsify(32);
    return composed;
  }

  /**
   * Searches for outgoing paths from startCId in target domain matching the source relational sequence.
   * @private
   */
  _searchHomomorphicTargetPaths(graph, startCId, sourcePath, maxDepth = 4) {
    if (!graph?.nodes || !startCId || !sourcePath || sourcePath.length === 0) return [];
    const startNode = graph.nodes.get(startCId);
    if (!startNode || !startNode.oIds) return [];

    const expectedRels = sourcePath.map(p => p.rel.toLowerCase());
    const matches = [];

    // Search outgoing paths matching the relational sequence or length
    const queue = [{
      currId: startCId,
      path: [],
      matchScore: 0
    }];

    while (queue.length > 0 && matches.length < 5) {
      const { currId, path, matchScore } = queue.shift();
      const depth = path.length;

      if (depth === sourcePath.length) {
        const lastNode = graph.nodes.get(currId);
        if (lastNode && lastNode.lbl && Sys.isNaturalLanguageToken(lastNode.lbl) && currId !== startCId) {
          const fidelity = matchScore / sourcePath.length;
          matches.push({
            targetNode: lastNode,
            path,
            fidelity: Math.min(1.0, fidelity)
          });
        }
        continue;
      }

      if (depth >= maxDepth) continue;

      const node = graph.nodes.get(currId);
      if (!node || !node.oIds) continue;

      const targetRel = expectedRels[depth];

      for (let i = 0; i < node.oIds.length; i++) {
        const nextId = node.oIds[i];
        const rel = (node.oRels && node.oRels[i]) || "assoc";
        const nextNode = graph.nodes.get(nextId);
        if (!nextNode) continue;

        let edgeScore = 0.5;
        if (rel.toLowerCase() === targetRel) {
          edgeScore = 1.0;
        } else if (["causes", "leads_to", "enables"].includes(rel.toLowerCase()) && ["causes", "leads_to", "enables"].includes(targetRel)) {
          edgeScore = 0.8;
        } else if (["part_of", "is_a"].includes(rel.toLowerCase()) && ["part_of", "is_a"].includes(targetRel)) {
          edgeScore = 0.8;
        }

        const edge = {
          from: currId,
          fromLabel: node.lbl,
          to: nextId,
          toLabel: nextNode.lbl,
          rel
        };

        queue.push({
          currId: nextId,
          path: [...path, edge],
          matchScore: matchScore + edgeScore
        });
      }
    }

    matches.sort((a, b) => b.fidelity - a.fidelity);
    return matches;
  }

  /**
   * Evaluates Galois subconcept lattice and Octet Forest structural symmetry between (A, B) and (C, D).
   * @private
   */
  _evaluateGaloisSymmetry(nodeA, nodeB, nodeC, nodeD) {
    if (!nodeA || !nodeB || !nodeC || !nodeD) return 0.5;
    const sdrA = nodeA.sdr || SDR.simHash(nodeA.lbl);
    const sdrB = nodeB.sdr || SDR.simHash(nodeB.lbl);
    const sdrC = nodeC.sdr || SDR.simHash(nodeC.lbl);
    const sdrD = nodeD.sdr || SDR.simHash(nodeD.lbl);

    // 1. Distance preservation: d(A, B) vs d(C, D)
    const distAB = Bitwise.hammingDistance(sdrA.b, sdrB.b);
    const distCD = Bitwise.hammingDistance(sdrC.b, sdrD.b);
    const distDiff = Math.abs(distAB - distCD);
    const distPreservation = 1.0 - Math.min(1.0, distDiff / 64.0);

    // 2. Cross-domain concept lattice intent symmetry:
    // (A ∩ C) intent overlap vs (B ∩ D) intent overlap
    const intentAC = SDR.overlap(sdrA, sdrC);
    const intentBD = SDR.overlap(sdrB, sdrD);
    const intentHarmonic = (2.0 * intentAC * intentBD) / Math.max(1, intentAC + intentBD);
    const intentSymmetry = Math.min(1.0, intentHarmonic / 32.0);

    // 3. Galois four-point parallelogram closure: (A ^ B ^ C ^ D)
    let quadClosurePop = 0;
    for (let i = 0; i < 8; i++) {
      const quad = (sdrA.b[i] ^ sdrB.b[i] ^ sdrC.b[i] ^ sdrD.b[i]) >>> 0;
      quadClosurePop += Bitwise.popcount32(quad);
    }
    // In exact affine/parallelogram VSA, A ^ B ^ C ^ D = 0 (low popcount is good)
    const parallelogramScore = 1.0 - Math.min(1.0, quadClosurePop / 128.0);

    const galoisSymmetry = 0.4 * distPreservation + 0.3 * intentSymmetry + 0.3 * parallelogramScore;

    if (!nodeA.sdr) SDR.release(sdrA);
    if (!nodeB.sdr) SDR.release(sdrB);
    if (!nodeC.sdr) SDR.release(sdrC);
    if (!nodeD.sdr) SDR.release(sdrD);

    return parseFloat(Math.max(0, Math.min(1.0, galoisSymmetry)).toFixed(4));
  }

  /**
   * Resonator Network Factorization:
   * Synchronous iterative VSA decomposition of compound bound hyperdimensional representations.
   * Alternates unbinding and clean-up projection: x^{(t+1)} = CleanUp(y ⊘ z^{(t)}) until convergence.
   */
  async factorize(targetSDR, maxFactors = 3) {
    if (!targetSDR) return [];

    let currentSDR = targetSDR.clone();
    const factors = [];

    for (let step = 0; step < maxFactors; step++) {
      // Find best match in graph via LSH and hyperbolic similarity
      const candidates = BitIntel?.lsh ? BitIntel.lsh.query(currentSDR, 12) : [];
      let bestNode = null;
      let bestSim = 0;

      for (const id of candidates) {
        const node = this.agent?.graph?.nodes?.get(id);
        if (node && node.sdr && !factors.includes(node.lbl)) {
          const sim = currentSDR.hybridSimilarity(node.sdr);
          if (sim > bestSim) {
            bestSim = sim;
            bestNode = node;
          }
        }
      }

      if (bestNode && bestSim > 0.12) {
        factors.push(bestNode.lbl);
        // Resonator unbinding step: currentSDR = currentSDR ⊘ bestNode.sdr
        const unbound = currentSDR.bind(bestNode.sdr); // bind acts as self-inverse in XOR VSA
        // Apply winner-take-all sparsification to clean up residue noise
        unbound.sparsify(32);
        SDR.release(currentSDR);
        currentSDR = unbound;
      } else {
        break; // Reached noise floor
      }
    }
    SDR.release(currentSDR);

    return factors;
  }

  /**
   * Gentner Structure-Mapping Engine (SME) Graph Alignment:
   * Computes structural isomorphisms between two relational subgraphs (Base and Target).
   * Enforces:
   * 1. 1-to-1 Mapping Consistency
   * 2. Parallel Connectivity (Identical relations connect corresponding argument nodes)
   * 3. Systematicity (Prefers deep, interconnected relational systems over shallow surface features)
   * @param {string[]} baseNodeIds Array of node IDs in Base domain
   * @param {string[]} targetNodeIds Array of node IDs in Target domain
   * @returns {{ matchScore: number, alignments: Array<{ base: string, target: string, score: number }>, systematicityScore: number }}
   */
  alignStructureMapping(baseNodeIds = [], targetNodeIds = []) {
    if (!this.agent?.graph?.nodes || baseNodeIds.length === 0 || targetNodeIds.length === 0) {
      return { matchScore: 0, alignments: [], systematicityScore: 0 };
    }

    const graph = this.agent.graph;
    const baseNodes = baseNodeIds.map(id => graph.nodes.get(id)).filter(Boolean);
    const targetNodes = targetNodeIds.map(id => graph.nodes.get(id)).filter(Boolean);

    if (baseNodes.length === 0 || targetNodes.length === 0) {
      return { matchScore: 0, alignments: [], systematicityScore: 0 };
    }

    // Step 1: Compute pairwise local similarity matrix between Base and Target nodes
    const nars = (this.agent && this.agent.nars) || (BitIntel && BitIntel.nars) || null;
    const localMatchMatrix = [];
    for (let i = 0; i < baseNodes.length; i++) {
      localMatchMatrix[i] = [];
      const bNode = baseNodes[i];
      for (let j = 0; j < targetNodes.length; j++) {
        const tNode = targetNodes[j];
        let sim = 0.1;
        if (bNode.sdr && tNode.sdr) {
          sim = bNode.sdr.hybridSimilarity(tNode.sdr, 0.6);
        }

        // Ground with NARS Non-Axiomatic Evidential Expectation if statements exist
        if (nars && bNode.lbl && tNode.lbl && typeof nars.getExpectation === "function") {
          const narsConcept = nars.conceptMemory ? nars.conceptMemory.get(bNode.lbl) : null;
          if (narsConcept) {
            const link = narsConcept.links.get(tNode.lbl) || narsConcept.similarities.get(tNode.lbl) || narsConcept.equivalences.get(tNode.lbl);
            if (link) {
              const exp = nars.getExpectation(link);
              sim = sim * 0.7 + exp * 0.3; // Augment similarity with NARS evidential experience
            }
          }
        }

        localMatchMatrix[i][j] = sim;
      }
    }

    // Step 2: Optimal Maximum-Weight Bipartite Matching (Kuhn-Munkres / Hungarian Algorithm)
    const nB = baseNodes.length;
    const nT = targetNodes.length;
    const dim = Math.max(nB, nT);

    // Build square cost matrix for Hungarian minimization (Cost = MaxVal - Weight)
    let maxWeight = 0;
    for (let i = 0; i < nB; i++) {
      for (let j = 0; j < nT; j++) {
        if (localMatchMatrix[i][j] > maxWeight) maxWeight = localMatchMatrix[i][j];
      }
    }
    maxWeight = Math.max(1.0, maxWeight + 1.0);

    const costMatrix = Array.from({ length: dim }, () => new Float64Array(dim).fill(maxWeight));
    for (let i = 0; i < nB; i++) {
      for (let j = 0; j < nT; j++) {
        costMatrix[i][j] = maxWeight - localMatchMatrix[i][j];
      }
    }

    const optimalMatching = this._solveHungarian(costMatrix, dim);
    const baseToTargetMap = new Map();
    const alignments = [];
    let totalStructuralWeight = 0;

    for (let i = 0; i < nB; i++) {
      const matchJ = optimalMatching[i];
      if (matchJ !== -1 && matchJ < nT) {
        const score = localMatchMatrix[i][matchJ];
        if (score > 0.1) {
          baseToTargetMap.set(i, matchJ);
          alignments.push({
            base: baseNodes[i].lbl,
            baseId: baseNodes[i].id,
            target: targetNodes[matchJ].lbl,
            targetId: targetNodes[matchJ].id,
            score
          });
          totalStructuralWeight += score;
        }
      }
    }

    // Step 3: Evaluate Systematicity (Higher-order relational overlap)
    // Pre-index adjacency relations into O(1) maps to replace O(M^2 * D) nested indexOf scans with O(M^2) lookups
    const baseEdgeMaps = new Map();
    const targetEdgeMaps = new Map();

    for (const [bIdx] of baseToTargetMap.entries()) {
      const bNode = baseNodes[bIdx];
      const edgeMap = new Map();
      if (bNode && bNode.oIds) {
        for (let k = 0; k < bNode.oIds.length; k++) {
          edgeMap.set(bNode.oIds[k], (bNode.oRels && bNode.oRels[k]) || "assoc");
        }
      }
      baseEdgeMaps.set(bIdx, edgeMap);
    }

    for (const [, tIdx] of baseToTargetMap.entries()) {
      const tNode = targetNodes[tIdx];
      const edgeMap = new Map();
      if (tNode && tNode.oIds) {
        for (let k = 0; k < tNode.oIds.length; k++) {
          edgeMap.set(tNode.oIds[k], (tNode.oRels && tNode.oRels[k]) || "assoc");
        }
      }
      targetEdgeMaps.set(tIdx, edgeMap);
    }

    let relationalParallels = 0;
    for (const [b1, t1] of baseToTargetMap.entries()) {
      const b1Edges = baseEdgeMaps.get(b1);
      const t1Edges = targetEdgeMaps.get(t1);
      if (!b1Edges || !t1Edges) continue;

      for (const [b2, t2] of baseToTargetMap.entries()) {
        if (b1 === b2) continue;
        const bNode2 = baseNodes[b2];
        const tNode2 = targetNodes[t2];

        const bRel = b1Edges.get(bNode2.id);
        const tRel = t1Edges.get(tNode2.id);

        if (bRel !== undefined && tRel !== undefined && bRel === tRel) {
          relationalParallels++;
        }
      }
    }

    const systematicityScore = relationalParallels * 0.25;
    const matchScore = (totalStructuralWeight / Math.max(1, alignments.length)) + systematicityScore;

    return {
      matchScore,
      alignments,
      systematicityScore,
      relationalParallels
    };
  }

  /**
   * Kuhn-Munkres (Hungarian) Algorithm for optimal minimum weight bipartite matching in O(V^3) time.
   * @param {Array<Float64Array>} cost Cost matrix (square N x N)
   * @param {number} n Dimension
   * @returns {Int32Array} Match assignment: match[row] = col
   */
  _solveHungarian(cost, n) {
    const u = new Float64Array(n + 1);
    const v = new Float64Array(n + 1);
    const p = new Int32Array(n + 1);
    const way = new Int32Array(n + 1);

    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Float64Array(n + 1).fill(Infinity);
      const used = new Uint8Array(n + 1);

      do {
        used[j0] = 1;
        const i0 = p[j0];
        let delta = Infinity;
        let j1 = 0;

        for (let j = 1; j <= n; j++) {
          if (!used[j]) {
            const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
            if (cur < minv[j]) {
              minv[j] = cur;
              way[j] = j0;
            }
            if (minv[j] < delta) {
              delta = minv[j];
              j1 = j;
            }
          }
        }

        for (let j = 0; j <= n; j++) {
          if (used[j]) {
            u[p[j]] += delta;
            v[j] -= delta;
          } else {
            minv[j] -= delta;
          }
        }
        j0 = j1;
      } while (p[j0] !== 0);

      do {
        const j1 = way[j0];
        p[j0] = p[j1];
        j0 = j1;
      } while (j0 !== 0);
    }

    const assignment = new Int32Array(n).fill(-1);
    for (let j = 1; j <= n; j++) {
      if (p[j] > 0) {
        assignment[p[j] - 1] = j - 1;
      }
    }
    return assignment;
  }

  /**
   * Fauconnier & Turner 4-Space Conceptual Blending:
   * Constructs an emergent conceptual blend B from Input Space 1 (I1) and Input Space 2 (I2).
   * 1. Generic Space G: Common categorical abstraction schema (I1 ⊓ I2)
   * 2. Selective Projection: Transports salient relational structures from I1 and I2 into B
   * 3. Composition & Completion: Integrates frames and generates emergent novel features
   * 4. Elaboration: Runs the blend in simulated cognitive space
   * @param {string} concept1 First input concept
   * @param {string} concept2 Second input concept
   * @returns {{ blendName: string, genericSchema: string[], emergentFeatures: string[], coherenceScore: number }}
   */
  blendConceptualSpaces(concept1, concept2) {
    if (!this.agent?.graph) {
      return { blendName: `${concept1}-${concept2}`, genericSchema: [], emergentFeatures: [], coherenceScore: 0.5 };
    }

    const id1 = Sys.hash(concept1);
    const id2 = Sys.hash(concept2);
    const node1 = this.agent.graph.nodes.get(id1);
    const node2 = this.agent.graph.nodes.get(id2);

    const sdr1 = (node1 && node1.sdr) ? node1.sdr : SDR.simHash(concept1);
    const sdr2 = (node2 && node2.sdr) ? node2.sdr : SDR.simHash(concept2);
    const isDyn1 = !(node1 && node1.sdr);
    const isDyn2 = !(node2 && node2.sdr);

    // 1. Generic Space G: Bitwise conjunction / intersection of features
    const genericSDR = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      genericSDR.b[i] = (sdr1.b[i] & sdr2.b[i]) >>> 0;
    }

    // 2. Blended Space B: Circular convolution & superposed binding
    const blendSDR = SDR.acquire();
    const boundCross = sdr1.rotateBind(sdr2, 11);
    const superposed = SDR.bundle([sdr1, sdr2, boundCross]);
    blendSDR.copyFrom(superposed);
    blendSDR.sparsify(32);
    SDR.release(boundCross);
    SDR.release(superposed);

    // 3. Emergence Detection: Search for novel nearest neighbors in graph or semantic space
    const emergentCandidates = [];
    if (BitIntel?.lsh) {
      const cIds = BitIntel.lsh.query(blendSDR, 8);
      for (const cid of cIds) {
        if (cid !== id1 && cid !== id2) {
          const cNode = this.agent.graph.nodes.get(cid);
          if (cNode && cNode.lbl && Sys.isNaturalLanguageToken(cNode.lbl)) emergentCandidates.push(cNode.lbl);
        }
      }
    }

    if (emergentCandidates.length === 0 && semanticSpace && typeof semanticSpace.decodeSDR === "function") {
      const decoded = semanticSpace.decodeSDR(blendSDR, 4, 0.35);
      for (const d of decoded) {
        if (d.word && d.word !== concept1 && d.word !== concept2 && Sys.isNaturalLanguageToken(d.word)) {
          emergentCandidates.push(d.word);
        }
      }
    }

    // Coherence: Hopfield energy of the blended representation
    const energy = Bitwise.bitwiseHopfieldEnergy(blendSDR.b, genericSDR.b);
    const coherenceScore = Math.max(0.1, Math.min(0.99, (energy + 30.0) / 60.0));

    const blendName = `${concept1} × ${concept2}`;

    SDR.release(genericSDR);
    SDR.release(blendSDR);
    if (isDyn1) SDR.release(sdr1);
    if (isDyn2) SDR.release(sdr2);

    return {
      blendName,
      genericSchema: [concept1, concept2],
      emergentFeatures: emergentCandidates.slice(0, 3),
      coherenceScore
    };
  }

  /**
   * Solves an analogy: A is to B as C is to ?
   * Integrates:
   * 1. Symbolic edge relation matching
   * 2. Hyperdimensional Vector Symbolic Architecture (Kanerva/Plate & Morphological HDC)
   * 3. Graph LSH + Latent Semantic Space clean-up memory
   * 4. Gentner's Systematicity Principle & Octet Semantic Cloud validation
   * @param {string} a
   * @param {string} b
   * @param {string} c
   * @returns {Promise<string|null>}
   */
  async solve(a, b, c) {
    if (!a || !b || !c) return null;
    const aId = Sys.hash(a);
    const bId = Sys.hash(b);
    const cId = Sys.hash(c);

    const aNode = this.agent?.graph?.nodes?.get(aId);
    const bNode = this.agent?.graph?.nodes?.get(bId);
    const cNode = this.agent?.graph?.nodes?.get(cId);

    // 1. Explicit symbolic relation fast-path
    let relation = null;
    if (aNode && aNode.oIds) {
      const idx = aNode.oIds.indexOf(bId);
      if (idx !== -1) {
        relation = aNode.oRels ? aNode.oRels[idx] : "assoc";
      }
    }
    if (relation && cNode && cNode.oIds) {
      for (let i = 0; i < cNode.oIds.length; i++) {
        if (cNode.oRels && cNode.oRels[i] === relation) {
          const matchLbl = cNode.oNames ? cNode.oNames[i] : null;
          if (matchLbl && matchLbl !== a && matchLbl !== b && matchLbl !== c) {
            bus.emit("SYS_LOG", {
              type: "LOGIC",
              msg: `Analogy solved via symbolic graph relation [${relation}]: [${a}] is to [${b}] as [${c}] is to [${matchLbl}]`,
            });
            return matchLbl;
          }
        }
      }
    }

    // 2. Delegate to comprehensive category-theoretic multi-hop functorial analogy engine
    const analogyRes = await this.findAnalogy(a, b, c);
    if (analogyRes && analogyRes.success && analogyRes.d) {
      return analogyRes.d;
    }

    // 3. Fallback VSA directional unbinding model
    const sdrA = (aNode && aNode.sdr) ? aNode.sdr : SDR.simHash(a);
    const sdrB = (bNode && bNode.sdr) ? bNode.sdr : SDR.simHash(b);
    const sdrC = (cNode && cNode.sdr) ? cNode.sdr : SDR.simHash(c);

    const dynamicA = !(aNode && aNode.sdr);
    const dynamicB = !(bNode && bNode.sdr);
    const dynamicC = !(cNode && cNode.sdr);

    // Directional unbinding model: R = B ⊘ A, D = R ⊗ C
    const relVec = sdrB.extractRotated(sdrA, 17);
    const targetSDR = relVec.rotateBind(sdrC, 17);
    SDR.release(relVec);

    let bestMatch = null;
    let maxSim = 0;

    // Search Graph via LSH
    if (this.agent?.graph?.nodes) {
      const results = BitIntel?.lsh ? BitIntel.lsh.query(targetSDR, 16) : [];
      for (const id of results) {
        if (id === aId || id === bId || id === cId) continue;
        const node = this.agent.graph.nodes.get(id);
        if (!node || !node.sdr) continue;
        if (node.lbl === a || node.lbl === b || node.lbl === c) continue;

        // Hybrid geometric scoring: Cosine Similarity + Poincaré Hyperbolic Geodesic Alignment
        const cosineSim = node.sdr.cosine(targetSDR);
        const poincareDist = Bitwise.poincareDistance(node.sdr.b, targetSDR.b);
        const poincareScore = 1.0 / (1.0 + poincareDist);
        const sim = 0.6 * cosineSim + 0.4 * poincareScore;

        if (sim > maxSim) {
          maxSim = sim;
          bestMatch = node.lbl;
        }
      }
    }

    // 3. Fallback to Latent Semantic Space if graph candidate is missing or weak
    if ((!bestMatch || maxSim < 0.35) && semanticSpace && typeof semanticSpace.decodeSDR === "function") {
      const decoded = semanticSpace.decodeSDR(targetSDR, 8, 0.35);
      for (const entry of decoded) {
        const w = (entry.word || "").toLowerCase();
        if (w && w !== a.toLowerCase() && w !== b.toLowerCase() && w !== c.toLowerCase() && Sys.isNaturalLanguageToken(w)) {
          if (entry.similarity > maxSim) {
            maxSim = entry.similarity;
            bestMatch = entry.word;
            break;
          }
        }
      }
    }

    // Release pool-allocated transient SDRs
    if (dynamicA) SDR.release(sdrA);
    if (dynamicB) SDR.release(sdrB);
    if (dynamicC) SDR.release(sdrC);
    SDR.release(targetSDR);

    // 4. Validate structural neighborhood alignment using Octet Semantic Cloud
    if (bestMatch && maxSim > 0.15 && this.agent?.graph?.nodes?.size > 20) {
      const candidateId = Sys.hash(bestMatch);
      const targetWords = [a, b, c];
      const cloudAlign = BitwiseSemanticCloud.evaluateContextualAlignment(candidateId, targetWords, this.agent.graph);
      if (cloudAlign < 0.05 && this.agent.graph.nodes.has(candidateId)) {
        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Analogy candidate [${bestMatch}] rejected due to low Octet Cloud alignment (${cloudAlign.toFixed(2)})`,
        });
        bestMatch = null;
      }
    }

    if (bestMatch && maxSim > 0.15) {
      const analogySentence = `Analogical isomorphism: "${a}" is to "${b}" as "${c}" is to "${bestMatch}".`;
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Analogy solved: [${a}] is to [${b}] as [${c}] is to [${bestMatch}] (Sim: ${(maxSim || 0).toFixed(2)})`,
      });

      if (this.agent?.graph) {
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          analogySentence,
          this.agent.graph,
          { blf: maxSim, analogy: true }
        );
      }

      return bestMatch;
    }

    return null;
  }

  /**
   * Discovers a direct structural analogy for a single node across distant semantic domains.
   * Utilizes Poincaré hyperbolic distance and LSH candidate retrieval.
   * @param {string} nodeId
   * @returns {Object|null}
   */
  discoverAnalogy(nodeId) {
    if (!this.agent || !this.agent.graph) return null;
    const node = this.agent.graph.nodes.get(nodeId);
    if (!node || !node.sdr || !node.oIds || node.oIds.length === 0) return null;

    const neighbors = this.agent.graph.getNeighbors(node.id);
    if (!neighbors || neighbors.length === 0) return null;

    // Evaluate up to 3 neighbors for relational vectors
    for (let i = 0; i < Math.min(3, neighbors.length); i++) {
      const neighborId = neighbors[i];
      const neighbor = this.agent.graph.nodes.get(neighborId);
      if (!neighbor || !neighbor.sdr) continue;

      const relVector = neighbor.sdr.extractRotated(node.sdr, 17);

      // Select candidate concepts that are semantically distant (Poincaré distance > 2.0 or cosine < 0.4)
      const candidateIds = [];
      if (this.agent.graph.activeNodeSet) {
        for (const actId of this.agent.graph.activeNodeSet) {
          if (actId !== node.id && actId !== neighborId) candidateIds.push(actId);
        }
      }
      if (candidateIds.length < 5 && this.agent.graph.nodeIds && this.agent.graph.nodeIds.length > 0) {
        const nodeIds = this.agent.graph.nodeIds;
        const candidateSet = new Set(candidateIds);
        const allValid = [];
        for (let j = 0; j < nodeIds.length; j++) {
          const nId = nodeIds[j];
          if (nId !== node.id && nId !== neighborId && !candidateSet.has(nId)) {
            const candNode = this.agent.graph.nodes.get(nId);
            if (candNode && candNode.sdr) allValid.push(candNode);
          }
        }
        const topCandidates = Sys.findTopK(allValid, 5 - candidateIds.length, n => (n.act || 0) * 1.5 + (n.blf || 0) + (n.oIds ? n.oIds.length * 0.15 : 0));
        for (const cand of topCandidates) {
          candidateIds.push(cand.id);
        }
      }

      for (const otherId of candidateIds) {
        const otherNode = this.agent.graph.nodes.get(otherId);
        if (!otherNode || !otherNode.sdr) continue;

        const cosSim = node.sdr.cosine(otherNode.sdr);
        if (cosSim > 0.45) continue; // Must be cross-domain

        const candidateSDR = relVector.rotateBind(otherNode.sdr, 17);
        const matches = BitIntel && BitIntel.lsh ? BitIntel.lsh.query(candidateSDR, 8) : [];

        let foundMatch = null;
        let bestSim = 0;

        for (const matchId of matches) {
          if (matchId !== otherId && matchId !== node.id && matchId !== neighborId) {
            const matchNode = this.agent.graph.nodes.get(matchId);
            if (matchNode && matchNode.sdr) {
              const sim = candidateSDR.hybridSimilarity(matchNode.sdr);
              if (sim > 0.45 && sim > bestSim) {
                bestSim = sim;
                foundMatch = matchNode;
              }
            }
          }
        }

        SDR.release(candidateSDR);

        if (foundMatch) {
          SDR.release(relVector);
          const analogySentence = `Cross-domain analogical discovery: "${node.lbl}" is related to "${neighbor.lbl}" in the same structural manner that "${otherNode.lbl}" is related to "${foundMatch.lbl}" (Structural Alignment: ${(bestSim * 100).toFixed(1)}%).`;

          if (this.agent?.graph) {
            NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
              analogySentence,
              this.agent.graph,
              { blf: bestSim, crossDomainAnalogy: true }
            );
          }

          return {
            sourceId: node.id,
            sourceRelNodeId: neighbor.id,
            targetId: otherNode.id,
            targetRelNodeId: foundMatch.id,
            mappingRule: "isomorphic_analogy",
            similarity: bestSim,
            sourceLabel: node.lbl,
            targetLabel: otherNode.lbl,
            sourceRelLabel: neighbor.lbl,
            targetRelLabel: foundMatch.lbl,
            analogySentence
          };
        }
      }

      SDR.release(relVector);
    }

    return null;
  }

  /**
   * Finds analogies for a given node in the graph.
   */
  async findAnalogies(nodeLabel) {
    const node = this.agent.graph.nodes.get(Sys.hash(nodeLabel));
    if (!node) return [];

    const analogies = [];
    const neighbors = Array.from(this.agent.graph.getNeighbors(node.id));

    for (const neighborId of neighbors) {
      const neighbor = this.agent.graph.nodes.get(neighborId);
      if (!neighbor || !neighbor.sdr || !node.sdr) continue;

      // Directional relation: B unbinds A (canonical relation vector R = B ⊘ A)
      const relVector = neighbor.sdr.extractRotated(node.sdr, 17);

      // Search for candidate concepts using active node set and LSH
      const sampleIds = [];
      if (this.agent.graph.activeNodeSet) {
        for (const aId of this.agent.graph.activeNodeSet) {
          if (aId !== node.id) sampleIds.push(aId);
        }
      }
      if (sampleIds.length < 10 && this.agent.graph.nodeIds && this.agent.graph.nodeIds.length > 0) {
        const nodeIds = this.agent.graph.nodeIds;
        const sampleSet = new Set(sampleIds);
        const allValid = [];
        for (let i = 0; i < nodeIds.length; i++) {
          const id = nodeIds[i];
          if (id !== node.id && !sampleSet.has(id)) {
            const candNode = this.agent.graph.nodes.get(id);
            if (candNode && candNode.sdr) allValid.push(candNode);
          }
        }
        const topCandidates = Sys.findTopK(allValid, 10 - sampleIds.length, n => (n.act || 0) * 1.5 + (n.blf || 0) + (n.oIds ? n.oIds.length * 0.15 : 0));
        for (const cand of topCandidates) {
          sampleIds.push(cand.id);
        }
      }

      for (const otherId of sampleIds) {
        const otherNode = this.agent.graph.nodes.get(otherId);
        if (!otherNode || !otherNode.sdr) continue;

        // Candidate target: D = R ⊗ C (relVector rotateBind otherNode)
        const candidateSDR = relVector.rotateBind(otherNode.sdr, 17);
        const matches = BitIntel && BitIntel.lsh ? BitIntel.lsh.query(candidateSDR, 8) : [];
        
        for (const matchId of matches) {
          if (matchId !== otherId && matchId !== node.id) {
            const matchNode = this.agent.graph.nodes.get(matchId);
            if (matchNode && matchNode.sdr) {
              const sim = candidateSDR.hybridSimilarity(matchNode.sdr);
              if (sim > 0.45) {
                analogies.push({
                  a: node.lbl,
                  b: neighbor.lbl,
                  c: otherNode.lbl,
                  d: matchNode.lbl,
                  sim
                });
                break;
              }
            }
          }
        }
        SDR.release(candidateSDR);
      }
      SDR.release(relVector);
    }

    return analogies;
  }

  /**
   * Cross-Modal Analogy Mapping: Finds structural similarities between different semantic domains.
   * A domain is defined by a set of nodes with a common abstract parent or category.
   * Uses optimal pre-indexed relational SDRs to reduce quadratic allocation overhead.
   */
  async mapCrossModalAnalogies(domainA_Id, domainB_Id) {
    const metaA = this.agent.graph.nodes.get(domainA_Id);
    const metaB = this.agent.graph.nodes.get(domainB_Id);
    if (!metaA || !metaB) return [];

    const membersA = metaA.members || [];
    const membersB = metaB.members || [];
    if (membersA.length < 2 || membersB.length < 2) return [];

    const mappings = [];
    const relsB = [];

    try {
      // 1. Pre-extract all intra-domain relation vectors for Domain B once (O(|R_B|) instead of O(|R_A| * |R_B|))
      const sampleCountB = Math.min(membersB.length, 12);
      for (let j = 0; j < sampleCountB; j++) {
        const idB1 = membersB[j];
        const nodeB1 = this.agent.graph.nodes.get(idB1);
        if (!nodeB1 || !nodeB1.sdr) continue;

        const neighborsB1 = this.agent.graph.getNeighbors(idB1);
        for (const idB2 of neighborsB1) {
          if (!membersB.includes(idB2)) continue;
          const nodeB2 = this.agent.graph.nodes.get(idB2);
          if (!nodeB2 || !nodeB2.sdr) continue;

          const relVectorB = nodeB2.sdr.extractRotated(nodeB1.sdr, 17);
          relsB.push({ nodeB1, nodeB2, relVectorB });
        }
      }

      if (relsB.length === 0) return [];

      // 2. Extract relations in Domain A and compare against pre-computed Domain B relations
      const sampleCountA = Math.min(membersA.length, 12);
      for (let i = 0; i < sampleCountA; i++) {
        const idA1 = membersA[i];
        const nodeA1 = this.agent.graph.nodes.get(idA1);
        if (!nodeA1 || !nodeA1.sdr) continue;

        const neighborsA1 = this.agent.graph.getNeighbors(idA1);
        for (const idA2 of neighborsA1) {
          if (!membersA.includes(idA2)) continue;
          const nodeA2 = this.agent.graph.nodes.get(idA2);
          if (!nodeA2 || !nodeA2.sdr) continue;

          // Relation vector in Domain A (Directional)
          const relVectorA = nodeA2.sdr.extractRotated(nodeA1.sdr, 17);

          // Fast comparison against pre-extracted Domain B relations
          for (const relB of relsB) {
            const similarity = relVectorA.hybridSimilarity(relB.relVectorB);

            if (similarity > 0.2) {
              mappings.push({
                domainA: { a: nodeA1.lbl, b: nodeA2.lbl },
                domainB: { c: relB.nodeB1.lbl, d: relB.nodeB2.lbl },
                similarity,
              });
            }
          }
          SDR.release(relVectorA); // Reclaim Domain A relation vector immediately
        }
      }
    } finally {
      // Cleanly release all pre-extracted Domain B relation SDRs
      for (const relB of relsB) {
        if (relB.relVectorB) {
          try { SDR.release(relB.relVectorB); } catch (e) {}
        }
      }
    }

    const sorted = mappings
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 5);
    if (sorted.length > 0) {
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Cross-Modal Analogy: Found ${sorted.length} structural mappings between [${metaA.lbl}] and [${metaB.lbl}]`,
      });
    }
    return sorted;
  }

  /**
   * Autonomously discovers and maps analogies between emergent domains.
   */
  async discoverAnalogies() {
    if (!this.agent || !this.agent.graph) return;
    const metaNodes = [];
    const ids = this.agent.graph.nodeIds;
    const allValid = [];
    for (let i = 0; i < ids.length; i++) {
      const n = this.agent.graph.nodes.get(ids[i]);
      if (n && n.type === "META") allValid.push(n);
    }
    const topMeta = Sys.findTopK(allValid, 16, n => (n.act || 0) * 1.5 + (n.blf || 0) + (n.oIds ? n.oIds.length * 0.15 : 0));
    for (const n of topMeta) metaNodes.push(n);

    if (metaNodes.length < 2) return;

    // Prioritize active and salient domains
    const topMetaNodes = Sys.findTopK(metaNodes, 20, n => (n.act || 0) + (n.blf || 0));

    // 1. Pick the most salient domain
    const domainA = topMetaNodes[0];
    
    // 2. Intentionally seek a semantically distant but highly structured domain for lateral analogies
    let domainB = topMetaNodes[1];
    let maxLateralScore = -Infinity;
    for (let i = 1; i < topMetaNodes.length; i++) {
        const candidate = topMetaNodes[i];
        if (!candidate || !candidate.sdr || !domainA || !domainA.sdr) continue;
        const semanticSim = domainA.sdr.hybridSimilarity(candidate.sdr);
        const structureWeight = candidate.oIds ? candidate.oIds.length : 0;
        // Maximize structural depth while minimizing semantic overlap
        const lateralScore = structureWeight * (1.0 - semanticSim);
        if (lateralScore > maxLateralScore && semanticSim < 0.4) {
            maxLateralScore = lateralScore;
            domainB = candidate;
        }
    }

    const mappings = await this.mapCrossModalAnalogies(
      domainA.id,
      domainB.id,
    );

    for (const m of mappings) {
      const thought = NaturalLanguageSynthesizer.realizeAnalogy(
        m.domainA.a,
        m.domainA.b,
        m.domainB.c,
        m.domainB.d,
        m.similarity
      );
      this.agent.ingest(thought, 0.5);

      // Embed cross-domain associative edge between mapped concepts if nodes exist
      const nodeA = this.agent.graph.nodes.get(Sys.hash(m.domainA.a));
      const nodeC = this.agent.graph.nodes.get(Sys.hash(m.domainB.c));
      if (nodeA && nodeC && this.agent.graph.addNeighbor) {
        this.agent.graph.addNeighbor(nodeA, nodeC.id, nodeC.lbl, "analogous_to");
      }
    }
  }

  /**
   * SME Candidate Inference Projection (Gentner / Falkenhainer):
   * Projects unmapped relational propositions from the Base domain onto the Target domain
   * grounded in the structural alignment mapping.
   * Generates abductive hypotheses with epistemic belief scaled by structural systematicity.
   * @param {string[]} baseNodeIds
   * @param {string[]} targetNodeIds
   * @returns {Array<{ subject: string, predicate: string, object: string, confidence: number, rationale: string }>}
   */
  projectCandidateInferences(baseNodeIds = [], targetNodeIds = []) {
    const alignment = this.alignStructureMapping(baseNodeIds, targetNodeIds);
    if (!alignment || alignment.alignments.length < 2 || alignment.systematicityScore < 0.2) {
      return [];
    }

    const graph = this.agent?.graph;
    if (!graph || !graph.nodes) return [];

    const baseToTarget = new Map();
    for (const al of alignment.alignments) {
      baseToTarget.set(al.baseId, al.targetId);
    }

    const candidateInferences = [];

    // Scan all relations in Base domain
    for (const bId of baseNodeIds) {
      const bNode = graph.nodes.get(bId);
      if (!bNode || !bNode.oIds) continue;

      const mappedTargetSubjId = baseToTarget.get(bId);
      if (!mappedTargetSubjId) continue;
      const targetSubjNode = graph.nodes.get(mappedTargetSubjId);
      if (!targetSubjNode) continue;

      for (let idx = 0; idx < bNode.oIds.length; idx++) {
        const bNeighborId = bNode.oIds[idx];
        const bRel = bNode.oRels ? bNode.oRels[idx] : "related_to";

        const mappedTargetObjId = baseToTarget.get(bNeighborId);
        if (!mappedTargetObjId) continue;
        const targetObjNode = graph.nodes.get(mappedTargetObjId);
        if (!targetObjNode) continue;

        // Check if this relation already exists in Target domain
        let alreadyExistsInTarget = false;
        if (targetSubjNode.oIds) {
          for (let tIdx = 0; tIdx < targetSubjNode.oIds.length; tIdx++) {
            if (targetSubjNode.oIds[tIdx] === mappedTargetObjId) {
              const tRel = targetSubjNode.oRels ? targetSubjNode.oRels[tIdx] : "related_to";
              if (tRel === bRel) {
                alreadyExistsInTarget = true;
                break;
              }
            }
          }
        }

        // If relation is absent in Target domain, project candidate inference!
        if (!alreadyExistsInTarget) {
          const confidence = Math.min(0.9, alignment.systematicityScore * 0.85);
          const inferenceSentence = `Gentner Analogical Inference: Projected candidate relation "${targetSubjNode.lbl} ${bRel} ${targetObjNode.lbl}" from Base domain mapping [${bNode.lbl} -> ${targetSubjNode.lbl}] (Systematicity: ${(confidence * 100).toFixed(1)}%).`;

          if (graph) {
            NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
              inferenceSentence,
              graph,
              { blf: confidence, analogicalProjection: true }
            );
          }

          candidateInferences.push({
            subject: targetSubjNode.lbl,
            subjectId: targetSubjNode.id,
            predicate: bRel,
            object: targetObjNode.lbl,
            objectId: targetObjNode.id,
            confidence,
            rationale: `Analogical Projection from Base [${bNode.lbl} -(${bRel})-> ${graph.nodes.get(bNeighborId)?.lbl || 'Object'}]`,
            inferenceSentence
          });
        }
      }
    }

    return candidateInferences;
  }

  /**
   * Conceptual Blending (Fauconnier & Turner Double Analogy):
   * Synthesizes an emergent Blended Mental Space from two input mental spaces:
   * 1. Generic Space: Common abstract relational schema
   * 2. Selective Projection: Transports salient elements from Space 1 and Space 2
   * 3. Emergent Composition: Generates novel synthesized SDR and conceptual identity
   * @param {string[]} space1NodeIds
   * @param {string[]} space2NodeIds
   * @param {string} blendName
   * @returns {{ blendId: string, blendLabel: string, blendSDR: SDR, projectedElements: Array<string>, emergentProperties: Array<string> }}
   */
  synthesizeConceptualBlend(space1NodeIds = [], space2NodeIds = [], blendName = "Emergent Blend") {
    const graph = this.agent?.graph;
    if (!graph || !graph.nodes || space1NodeIds.length === 0 || space2NodeIds.length === 0) {
      return null;
    }

    const alignment = this.alignStructureMapping(space1NodeIds, space2NodeIds);
    const projected = [];
    const sdrsToBlend = [];

    // Collect vectors and representations from Space 1
    for (const id of space1NodeIds) {
      const n = graph.nodes.get(id);
      if (n && n.sdr) {
        projected.push(n.lbl);
        sdrsToBlend.push(n.sdr);
      }
    }

    // Collect vectors and representations from Space 2
    for (const id of space2NodeIds) {
      const n = graph.nodes.get(id);
      if (n && n.sdr) {
        projected.push(n.lbl);
        sdrsToBlend.push(n.sdr);
      }
    }

    if (sdrsToBlend.length === 0) return null;

    // Emergent Vector Composition: Non-linear superposition & binding
    const blendSDR = SDR.superposeSparsify(sdrsToBlend, 32);

    // If aligned pairs exist, cross-bind top analogical pair to generate novel emergent features
    if (alignment && alignment.alignments.length > 0) {
      const topAl = alignment.alignments[0];
      const nodeA = graph.nodes.get(topAl.baseId);
      const nodeB = graph.nodes.get(topAl.targetId);
      if (nodeA?.sdr && nodeB?.sdr) {
        const boundPair = nodeA.sdr.bind(nodeB.sdr);
        for (let w = 0; w < 8; w++) {
          blendSDR.b[w] = (blendSDR.b[w] | boundPair.b[w]) >>> 0;
        }
        SDR.release(boundPair);
        blendSDR.sparsify(32);
      }
    }

    const blendId = Sys.hash(`BLEND_${Date.now()}_${RNG.next()}`);
    const emergentNode = {
      id: blendId,
      lbl: blendName,
      sdr: blendSDR.clone(),
      act: 1.0,
      blf: 0.7,
      type: "BLEND",
      projectedElements: projected
    };

    graph.setNode(blendId, emergentNode);
    if (BitIntel?.lsh) {
      BitIntel.lsh.insert(blendId, blendSDR);
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Conceptual Blending: Created [${blendName}] fusing ${space1NodeIds.length} + ${space2NodeIds.length} concepts into emergent mental space.`
    });

    return {
      blendId,
      blendLabel: blendName,
      blendSDR,
      projectedElements: projected,
      emergentProperties: alignment?.alignments.map(a => `${a.base} ~ ${a.target}`) || []
    };
  }

  /**
   * Retrieves top analogous base concepts or domain roots for a given query/goal SDR.
   * Utilizes Gentner Structure Mapping, Poincaré hyperbolic distance, and LSH candidate retrieval.
   * @param {SDR|string} queryInput An SDR or concept string
   * @param {number} limit Number of top candidate base concepts to return
   * @returns {Array<{ id: string, label: string, score: number, systematicity: number, alignments: Array<{base: string, target: string, score: number}> }>}
   */
  retrieveAnalogousBaseConcepts(queryInput, limit = 2) {
    if (!this.agent || !this.agent.graph || !this.agent.graph.nodes) return [];

    let querySDR = null;
    let isDynamic = false;

    if (typeof queryInput === "string") {
      const node = this.agent.graph.nodes.get(Sys.hash(queryInput));
      if (node && node.sdr) {
        querySDR = node.sdr;
      } else {
        querySDR = SDR.simHash(queryInput);
        isDynamic = true;
      }
    } else if (queryInput && queryInput.b) {
      querySDR = queryInput;
    } else {
      return [];
    }

    const results = [];
    try {
      // 1. Candidate Base Selection: Gather high-level domain roots (META, canopy L1-L3, or high-degree hubs)
      const candidateBaseIds = new Set();
      const ids = this.agent.graph.nodeIds;
      const attempts = Math.min(200, ids.length);

      // Collect META / Canopy nodes using stochastic topological selection
      const allValid = [];
      for (let i = 0; i < ids.length; i++) {
        const node = this.agent.graph.nodes.get(ids[i]);
        if (node && (node.type === "META" || (node.level && node.level >= 1) || (node.oIds && node.oIds.length >= 3))) {
          allValid.push(node);
        }
      }
      const topCandidates = Sys.findTopK(allValid, 24, n => (n.act || 0) * 1.5 + (n.blf || 0) + (n.oIds ? n.oIds.length * 0.15 : 0));
      for (const node of topCandidates) {
        candidateBaseIds.add(node.id);
      }

      // If candidates are sparse, query LSH
      if (BitIntel && BitIntel.lsh && candidateBaseIds.size < 12) {
        const lshMatches = BitIntel.lsh.query(querySDR, 16);
        for (const id of lshMatches) {
          candidateBaseIds.add(id);
        }
      }

      // 2. Identify local target neighborhood around querySDR
      const targetMatches = BitIntel && BitIntel.lsh ? BitIntel.lsh.query(querySDR, 5) : [];
      const targetNodeIds = targetMatches.length > 0 ? targetMatches : (this.agent.graph.nodeIds ? this.agent.graph.nodeIds.slice(0, 5) : []);

      // 3. For each candidate base domain, evaluate Structure-Mapping Alignment & Systematicity
      for (const baseId of candidateBaseIds) {
        const baseNode = this.agent.graph.nodes.get(baseId);
        if (!baseNode || !baseNode.sdr) continue;

        // Base domain neighborhood
        const baseNodeIds = [baseId, ...(baseNode.oIds || []).slice(0, 5)];

        // Compute Gentner SME Alignment
        const alignment = this.alignStructureMapping(baseNodeIds, targetNodeIds);
        
        // Poincaré Hyperbolic Geodesic Distance for cross-domain metaphor
        const poincareDist = Bitwise.poincareDistance(baseNode.sdr.b, querySDR.b);
        const hyperbolicBonus = poincareDist > 1.5 ? Math.min(0.25, (poincareDist - 1.5) * 0.1) : 0;

        // Total Analogical Transfer Score
        const score = Math.max(0.01, Math.min(1.0, 
          alignment.matchScore * 0.5 + 
          alignment.systematicityScore * 0.35 + 
          hyperbolicBonus
        ));

        if (score > 0.15) {
          results.push({
            id: baseId,
            label: baseNode.lbl,
            score,
            systematicity: alignment.systematicityScore,
            alignments: alignment.alignments.map(a => ({ base: a.base, target: a.target, score: a.score })),
          });
        }
      }

      results.sort((a, b) => b.score - a.score);
    } finally {
      if (isDynamic && querySDR) {
        SDR.release(querySDR);
      }
    }

    return results.slice(0, limit);
  }

  /**
   * Fauconnier & Turner's Conceptual Blending Theory (Double-Scope Network Evaluation):
   * Evaluates a blended conceptual mental space against the 6 Cognitive Optimality Principles:
   * 1. Topology: Relational alignment preserved from Input Space 1 and Input Space 2.
   * 2. Pattern Completion: Emergent schema formation matching background knowledge frames.
   * 3. Integration: Unified single-scene conceptual coherence without internal domain clashes.
   * 4. Web Principle: Bidirectional link preservation allowing dynamic updates to propagate back.
   * 5. Unpacking: Tractability of reconstructing input spaces from the compressed blend.
   * 6. Relevance: Functional utility and teleological focus of elements in the blend.
   * @param {Object} inputSpace1 { entities: string[], relations: Array<{ pred: string, args: string[] }>, frame?: string }
   * @param {Object} inputSpace2 { entities: string[], relations: Array<{ pred: string, args: string[] }>, frame?: string }
   * @param {Object} blendSpace { entities: string[], crossMappings: Array<{ from1?: string, from2?: string, blendEntity: string }>, relations: Array<{ pred: string, args: string[] }>, emergentInferences?: string[] }
   * @param {Object} [genericSpace] Optional abstract schema space
   * @returns {{ optimalityScores: Object, blendCoherenceIndex: number, emergentInferences: string[], isViableBlend: boolean, explanation: string }}
   */
  evaluateBlendingOptimality(inputSpace1, inputSpace2, blendSpace, genericSpace = null) {
    if (!inputSpace1 || !inputSpace2 || !blendSpace) {
      return {
        optimalityScores: { topology: 0, patternCompletion: 0, integration: 0, web: 0, unpacking: 0, relevance: 0 },
        blendCoherenceIndex: 0,
        emergentInferences: [],
        isViableBlend: false,
        explanation: "Incomplete blending mental spaces provided."
      };
    }

    const in1Ents = new Set(inputSpace1.entities || []);
    const in2Ents = new Set(inputSpace2.entities || []);
    const blendEnts = new Set(blendSpace.entities || []);
    const mappings = blendSpace.crossMappings || [];
    const blendRels = blendSpace.relations || [];

    // 1. TOPOLOGY PRINCIPLE: Are input relations preserved structurally in the blend?
    let preservedRels = 0;
    const totalInputRels = (inputSpace1.relations?.length || 0) + (inputSpace2.relations?.length || 0);

    if (totalInputRels > 0) {
      for (const rel of blendRels) {
        const in1Match = inputSpace1.relations?.some(r => r.pred === rel.pred);
        const in2Match = inputSpace2.relations?.some(r => r.pred === rel.pred);
        if (in1Match || in2Match) preservedRels++;
      }
    }
    const topologyScore = totalInputRels > 0 ? Math.min(1.0, preservedRels / Math.max(1, blendRels.length)) : 0.8;

    // 2. PATTERN COMPLETION: Emergent structure completing composite cognitive schemas
    const emergentInferences = blendSpace.emergentInferences || [];
    const hasFrameRecruitment = !!(blendSpace.frame || (inputSpace1.frame && inputSpace2.frame));
    const patternScore = Math.min(1.0, 0.4 * (hasFrameRecruitment ? 1 : 0.5) + 0.6 * Math.min(1.0, emergentInferences.length / 2));

    // 3. INTEGRATION: Unified single scene manipulation (ratio of cross-domain integrated relations)
    let crossDomainRels = 0;
    for (const rel of blendRels) {
      const args = rel.args || [];
      const hasFrom1 = args.some(a => mappings.some(m => m.blendEntity === a && m.from1));
      const hasFrom2 = args.some(a => mappings.some(m => m.blendEntity === a && m.from2));
      if (hasFrom1 && hasFrom2) crossDomainRels++;
    }
    const integrationScore = blendRels.length > 0 ? Math.min(1.0, (crossDomainRels * 1.5 + (blendRels.length - crossDomainRels) * 0.5) / blendRels.length) : 0.5;

    // 4. WEB PRINCIPLE: Connectivity of cross-mappings linking blend entities back to both inputs
    let dualMappedEntities = 0;
    for (const m of mappings) {
      if (m.from1 && m.from2) dualMappedEntities++;
    }
    const webScore = mappings.length > 0 ? (dualMappedEntities * 0.8 + (mappings.length - dualMappedEntities) * 0.2) / mappings.length : 0.4;

    // 5. UNPACKING PRINCIPLE: Can an observer reconstruct the inputs given the blend and mappings?
    const mapped1Count = mappings.filter(m => m.from1).length;
    const mapped2Count = mappings.filter(m => m.from2).length;
    const unpack1 = in1Ents.size > 0 ? mapped1Count / in1Ents.size : 1.0;
    const unpack2 = in2Ents.size > 0 ? mapped2Count / in2Ents.size : 1.0;
    const unpackingScore = Math.min(1.0, (unpack1 + unpack2) / 2.0);

    // 6. RELEVANCE PRINCIPLE: Do elements in the blend have functional connections?
    const activeBlendEntities = new Set();
    for (const r of blendRels) {
      for (const a of r.args || []) activeBlendEntities.add(a);
    }
    const relevanceScore = blendEnts.size > 0 ? activeBlendEntities.size / blendEnts.size : 1.0;

    // Aggregate Blend Coherence Index B in [0, 1]
    const blendCoherenceIndex = (
      0.22 * topologyScore +
      0.18 * patternScore +
      0.22 * integrationScore +
      0.15 * webScore +
      0.13 * unpackingScore +
      0.10 * relevanceScore
    );

    const isViableBlend = blendCoherenceIndex >= 0.55 && topologyScore >= 0.4;

    return {
      optimalityScores: {
        topology: topologyScore,
        patternCompletion: patternScore,
        integration: integrationScore,
        web: webScore,
        unpacking: unpackingScore,
        relevance: relevanceScore
      },
      blendCoherenceIndex,
      emergentInferences,
      isViableBlend,
      explanation: `Double-Scope Blend Coherence: ${(blendCoherenceIndex * 100).toFixed(1)}% (${isViableBlend ? "Viable Creative Blend" : "Weak Blend"}). Topology: ${(topologyScore * 100).toFixed(0)}%, Integration: ${(integrationScore * 100).toFixed(0)}%, Web: ${(webScore * 100).toFixed(0)}%.`
    };
  }

  /**
   * Holyoak & Thagard's ACME (Analogical Constraint Mapping Engine):
   * Solves structural, semantic, and pragmatic constraints via a connectionist relaxation network.
   * Nodes represent mapping hypotheses (e.g., predicate b_p <-> t_p, concept b_c <-> t_c).
   * Symmetric inhibitory weights enforce 1-to-1 mappings; excitatory weights enforce parallel relational roles.
   * @param {Array<{ name: string, args: string[] }>} basePredicates
   * @param {Array<{ name: string, args: string[] }>} targetPredicates
   * @param {Object} [options]
   * @returns {{ mappings: Array<{ base: string, target: string, activation: number, type: string }>, energy: number, iterations: number }}
   */
  solveACMEConstraintMapping(basePredicates = [], targetPredicates = [], options = {}) {
    const maxIterations = options.maxIterations || 60;
    const decay = options.decay || 0.1;
    const maxAct = options.maxAct !== undefined ? options.maxAct : 1.0;
    const minAct = options.minAct !== undefined ? options.minAct : -0.3;
    const structWeight = options.structWeight || 0.25;
    const pragWeight = options.pragWeight || 0.35;
    const inhibitWeight = options.inhibitWeight || -0.4;

    // 1. Identify all unique predicates and arguments
    const basePredNames = Array.from(new Set(basePredicates.map(p => p.name)));
    const targetPredNames = Array.from(new Set(targetPredicates.map(p => p.name)));

    const baseArgs = new Set();
    basePredicates.forEach(p => (p.args || []).forEach(a => baseArgs.add(a)));
    const baseArgList = Array.from(baseArgs);

    const targetArgs = new Set();
    targetPredicates.forEach(p => (p.args || []).forEach(a => targetArgs.add(a)));
    const targetArgList = Array.from(targetArgs);

    // 2. Instantiate mapping units (Hypothesis nodes)
    const units = []; // Array of { id, base, target, type: 'pred'|'arg', act: number, external: number }
    const unitIndex = new Map(); // key -> idx

    const addUnit = (base, target, type) => {
      const key = `${type}:${base}<->${target}`;
      if (unitIndex.has(key)) return unitIndex.get(key);
      const idx = units.length;
      unitIndex.set(key, idx);

      // Compute initial semantic / pragmatic bias
      let sdrSim = 0.1;
      try {
        const sdrB = SDR.simHash(base);
        const sdrT = SDR.simHash(target);
        sdrSim = sdrB.hybridSimilarity(sdrT);
        SDR.release(sdrB);
        SDR.release(sdrT);
      } catch (e) {
        sdrSim = base.toLowerCase() === target.toLowerCase() ? 1.0 : 0.2;
      }

      const external = sdrSim * pragWeight;
      units.push({
        id: key,
        base,
        target,
        type,
        act: Math.max(0.01, external),
        external
      });
      return idx;
    };

    // Populate units
    for (const bp of basePredNames) {
      for (const tp of targetPredNames) {
        addUnit(bp, tp, "pred");
      }
    }
    for (const ba of baseArgList) {
      for (const ta of targetArgList) {
        addUnit(ba, ta, "arg");
      }
    }

    const N = units.length;
    if (N === 0) {
      return { mappings: [], energy: 0, iterations: 0 };
    }

    // 3. Build symmetric connection matrix W
    const W = Array.from({ length: N }, () => new Float32Array(N));

    // 3a. 1-to-1 Inhibitory constraints (same base mapping to different targets, or vice versa)
    for (let i = 0; i < N; i++) {
      const u1 = units[i];
      for (let j = i + 1; j < N; j++) {
        const u2 = units[j];
        if (u1.type === u2.type) {
          if (u1.base === u2.base && u1.target !== u2.target) {
            W[i][j] = inhibitWeight;
            W[j][i] = inhibitWeight;
          } else if (u1.target === u2.target && u1.base !== u2.base) {
            W[i][j] = inhibitWeight;
            W[j][i] = inhibitWeight;
          }
        }
      }
    }

    // 3b. Parallel connectivity excitatory constraints (predicate alignment excites argument alignment)
    for (const bp of basePredicates) {
      for (const tp of targetPredicates) {
        const predKey = `pred:${bp.name}<->${tp.name}`;
        if (!unitIndex.has(predKey)) continue;
        const predIdx = unitIndex.get(predKey);

        const minArity = Math.min((bp.args || []).length, (tp.args || []).length);
        for (let k = 0; k < minArity; k++) {
          const argKey = `arg:${bp.args[k]}<->${tp.args[k]}`;
          if (unitIndex.has(argKey)) {
            const argIdx = unitIndex.get(argKey);
            if (predIdx !== argIdx) {
              W[predIdx][argIdx] += structWeight;
              W[argIdx][predIdx] += structWeight;
            }
          }
        }
      }
    }

    // 4. Run Grossberg / McClelland-Rumelhart Interactive Activation Dynamics
    let iter = 0;
    let maxDelta = 1.0;
    const activations = new Float32Array(N);
    for (let i = 0; i < N; i++) activations[i] = units[i].act;

    while (iter < maxIterations && maxDelta > 0.005) {
      maxDelta = 0;
      const nextActs = new Float32Array(N);

      for (let i = 0; i < N; i++) {
        let net = units[i].external;
        for (let j = 0; j < N; j++) {
          if (W[i][j] !== 0) {
            net += W[i][j] * activations[j];
          }
        }

        const a = activations[i];
        let deltaA = 0;
        if (net > 0) {
          deltaA = net * (maxAct - a) - decay * (a - minAct);
        } else {
          deltaA = net * (a - minAct) - decay * (a - minAct);
        }

        const newA = Math.max(minAct, Math.min(maxAct, a + deltaA));
        const diff = Math.abs(newA - a);
        if (diff > maxDelta) maxDelta = diff;
        nextActs[i] = newA;
      }

      for (let i = 0; i < N; i++) {
        activations[i] = nextActs[i];
      }
      iter++;
    }

    // 5. Compute network Lyapunov energy: E = -0.5 * sum_ij a_i a_j W_ij - sum_i a_i I_i
    let energy = 0;
    for (let i = 0; i < N; i++) {
      energy -= activations[i] * units[i].external;
      for (let j = 0; j < N; j++) {
        energy -= 0.5 * activations[i] * activations[j] * W[i][j];
      }
    }

    // 6. Extract winning mappings (activation > 0.3)
    const mappings = [];
    for (let i = 0; i < N; i++) {
      if (activations[i] > 0.25) {
        mappings.push({
          base: units[i].base,
          target: units[i].target,
          activation: activations[i],
          type: units[i].type === "pred" ? "predicate" : "argument"
        });
      }
    }

    mappings.sort((a, b) => b.activation - a.activation);

    return {
      mappings,
      energy,
      iterations: iter
    };
  }

  /**
   * Fauconnier-Turner Double-Scope Conceptual Blending with Vital Relations Compression.
   * Compresses disparate Time, Space, Cause-Effect, and Analogy relations into an integrated emergent blend.
   * @param {Object} inputSpace1 First organizing frame and domain
   * @param {Object} inputSpace2 Second organizing frame and domain
   * @param {Object} [vitalRelations] Compression targets { compressTime, compressSpace, compressCausality, analogies }
   * @returns {Object} Full Double-Scope blended cognitive model
   */
  blendDoubleScopeSpaces(inputSpace1, inputSpace2, vitalRelations = {}) {
    const space1 = inputSpace1 || { name: "DomainA", entities: [], relations: [], frame: "Action" };
    const space2 = inputSpace2 || { name: "DomainB", entities: [], relations: [], frame: "Structure" };

    const blendName = `${space1.name || "Space1"} ⊗ ${space2.name || "Space2"}`;

    // 1. Solve cross-space correspondence via ACME
    const basePreds = (space1.relations || []).map(r => ({ name: r.pred, args: r.args || [] }));
    const targetPreds = (space2.relations || []).map(r => ({ name: r.pred, args: r.args || [] }));
    const acmeRes = this.solveACMEConstraintMapping(basePreds, targetPreds);

    const crossMappings = [];
    for (const m of acmeRes.mappings) {
      crossMappings.push({
        blendEntity: `${m.base}_${m.target}`,
        from1: m.base,
        from2: m.target,
        confidence: m.activation
      });
    }

    // 2. Compress Vital Relations
    const vitalCompressions = [];
    if (vitalRelations.compressTime || space1.timeScale !== space2.timeScale) {
      vitalCompressions.push({
        relation: "Time",
        compression: "Synchronized dual temporal horizons into immediate episodic cycle",
        ratio: 1.0
      });
    }
    if (vitalRelations.compressSpace || space1.spaceScale !== space2.spaceScale) {
      vitalCompressions.push({
        relation: "Space",
        compression: "Integrated discrete coordinate domains into unified cognitive canvas",
        ratio: 1.0
      });
    }
    if (vitalRelations.compressCausality !== false) {
      vitalCompressions.push({
        relation: "Cause-Effect",
        compression: "Collapsed multi-stage causal chain into direct intentional affordance",
        ratio: 1.0
      });
    }
    vitalCompressions.push({
      relation: "Analogy",
      compression: `Compressed ${crossMappings.length} structural correspondences into unified emergent identities`,
      ratio: Math.min(1.0, crossMappings.length / 5.0)
    });

    // 3. Compose blended relations & frame clash resolution
    const blendedRelations = [];
    const entityMap = new Map();
    for (const m of crossMappings) {
      entityMap.set(m.from1, m.blendEntity);
      entityMap.set(m.from2, m.blendEntity);
    }

    // Project relations from space 1
    for (const r of space1.relations || []) {
      const mappedArgs = (r.args || []).map(a => entityMap.get(a) || a);
      blendedRelations.push({
        pred: r.pred,
        args: mappedArgs,
        origin: space1.name || "Space1"
      });
    }

    // Project relations from space 2
    for (const r of space2.relations || []) {
      const mappedArgs = (r.args || []).map(a => entityMap.get(a) || a);
      // Avoid exact duplicates
      const exists = blendedRelations.some(br => br.pred === r.pred && JSON.stringify(br.args) === JSON.stringify(mappedArgs));
      if (!exists) {
        blendedRelations.push({
          pred: r.pred,
          args: mappedArgs,
          origin: space2.name || "Space2"
        });
      }
    }

    // 4. Emergent Structure Synthesis
    const emergentInferences = [
      `Emergent frame integration: ${space1.frame || "Frame1"} reconciled with ${space2.frame || "Frame2"}`,
      `Synthesized ${blendedRelations.length} cross-domain affordance relations in blend "${blendName}"`
    ];

    const blendSpace = {
      name: blendName,
      frame: `${space1.frame || "Frame1"}+${space2.frame || "Frame2"}`,
      entities: Array.from(new Set([...(space1.entities || []), ...(space2.entities || []), ...crossMappings.map(m => m.blendEntity)])),
      relations: blendedRelations,
      crossMappings,
      emergentInferences
    };

    // 5. Evaluate Optimality Principles
    const optimality = this.evaluateBlendingOptimality(space1, space2, blendSpace);

    return {
      blendName,
      blendSpace,
      crossMappings,
      vitalCompressions,
      optimality,
      emergentInferences
    };
  }

  evaluateBlendingOptimalityPrinciples(inputSpace1, inputSpace2, blendSpace, genericSpace = null) {
    return this.evaluateBlendingOptimality(inputSpace1, inputSpace2, blendSpace, genericSpace);
  }

  /**
   * MAC/FAC (Many Are Called, Few Are Chosen) Analogical Retrieval (Forbus, Gentner & Law 1995):
   * Canonical two-stage cognitive analogical retrieval algorithm:
   * 1. Stage 1 (MAC): Fast, computationally inexpensive non-structural content-vector filtering
   *    evaluates dot-product / cosine similarity over memory library, selecting top candidates.
   * 2. Stage 2 (FAC): Full Structure-Mapping Engine (SME) alignment evaluating structural isomorphisms,
   *    one-to-one correspondences, and systematicity over MAC-filtered candidates.
   * 3. Candidate Inference Generation: Projects structural relational hypotheses from base into target.
   *
   * @param {Object} probeDomain Target domain probe { id, name, contentSDR, nodes, relations, nodeIds }
   * @param {Array<Object>} memoryLibrary Array of candidate base domains/cases
   * @param {Object} [options] Configuration options
   * @param {number} [options.macTopK=3] Number of candidates selected by MAC stage
   * @param {number} [options.macThreshold=0.05] Minimum similarity threshold for MAC stage
   * @param {number} [options.facTopK=1] Number of top structural analogies to return
   * @param {boolean} [options.generateCandidateInferences=true] Whether to generate candidate inferences
   * @returns {{ bestMatch: Object|null, macCandidates: Array<Object>, facRankings: Array<Object>, explanation: string }}
   */
  retrieveAnalogiesMACFAC(probeDomain, memoryLibrary = [], options = {}) {
    if (!probeDomain || !Array.isArray(memoryLibrary) || memoryLibrary.length === 0) {
      return {
        bestMatch: null,
        macCandidates: [],
        facRankings: [],
        explanation: "Empty probe domain or empty memory library."
      };
    }

    const macTopK = Math.max(1, options.macTopK || 3);
    const macThreshold = options.macThreshold !== undefined ? options.macThreshold : 0.05;
    const facTopK = Math.max(1, options.facTopK || 1);
    const genInferences = options.generateCandidateInferences !== false;

    // Helper: Resolve or construct content SDR for a domain/case
    const resolveContentSDR = (domain) => {
      if (domain.contentSDR && domain.contentSDR.b) {
        return { sdr: domain.contentSDR, isOwned: false };
      }
      const sdr = SDR.acquire();
      if (Array.isArray(domain.nodes) && domain.nodes.length > 0) {
        for (const n of domain.nodes) {
          if (n && n.sdr && n.sdr.b) {
            sdr.orMut(n.sdr);
          } else if (n && (n.lbl || n.id)) {
            const h = SDR.simHash(n.lbl || n.id);
            sdr.orMut(h);
            SDR.release(h);
          }
        }
      } else if (domain.nodeIds && this.agent?.graph?.nodes) {
        for (const nid of domain.nodeIds) {
          const gNode = this.agent.graph.nodes.get(nid);
          if (gNode && gNode.sdr) {
            sdr.orMut(gNode.sdr);
          }
        }
      } else {
        const h = SDR.simHash(domain.name || domain.id || "domain");
        sdr.copyFrom(h);
        SDR.release(h);
      }

      // SMT MAC Content Vector: Include relational predicates to match functors
      if (Array.isArray(domain.relations) && domain.relations.length > 0) {
        for (const r of domain.relations) {
          const pred = (r.pred || r.rel || "").toLowerCase().trim();
          if (pred) {
            const rh = SDR.simHash(`pred_${pred}`);
            sdr.orMut(rh);
            SDR.release(rh);
          }
        }
      }

      sdr.sparsify(32);
      return { sdr, isOwned: true };
    };

    // Helper: Normalize nodes array
    const resolveNodes = (domain) => {
      if (Array.isArray(domain.nodes) && domain.nodes.length > 0) {
        return domain.nodes.map(n => ({
          id: n.id || n.lbl || Sys.hash(n.lbl || ""),
          lbl: n.lbl || n.id || "node",
          sdr: n.sdr || SDR.simHash(n.lbl || n.id || "node"),
          isDynamicSdr: !n.sdr
        }));
      }
      if (Array.isArray(domain.nodeIds) && this.agent?.graph?.nodes) {
        return domain.nodeIds.map(nid => {
          const gn = this.agent.graph.nodes.get(nid);
          return gn ? {
            id: gn.id,
            lbl: gn.lbl,
            sdr: gn.sdr || SDR.simHash(gn.lbl),
            isDynamicSdr: !gn.sdr
          } : null;
        }).filter(Boolean);
      }
      return [];
    };

    // Helper: Normalize relations array
    const resolveRelations = (domain, nodes) => {
      if (Array.isArray(domain.relations)) {
        return domain.relations.map(r => ({
          pred: (r.pred || r.rel || "assoc").toLowerCase(),
          source: r.source || r.from,
          target: r.target || r.to
        }));
      }
      // If relations not explicit, infer from agent graph outgoing relations
      const relations = [];
      if (domain.nodeIds && this.agent?.graph?.nodes) {
        for (const nid of domain.nodeIds) {
          const gn = this.agent.graph.nodes.get(nid);
          if (gn && gn.oIds && gn.oRels) {
            for (let k = 0; k < gn.oIds.length; k++) {
              relations.push({
                pred: (gn.oRels[k] || "assoc").toLowerCase(),
                source: gn.id,
                target: gn.oIds[k]
              });
            }
          }
        }
      }
      return relations;
    };

    const probeSDRWrapper = resolveContentSDR(probeDomain);
    const probeNodes = resolveNodes(probeDomain);
    const probeRelations = resolveRelations(probeDomain, probeNodes);

    // ==========================================
    // STAGE 1: MAC (Many Are Called)
    // Non-structural content vector similarity filter
    // ==========================================
    const macScored = [];
    for (let i = 0; i < memoryLibrary.length; i++) {
      const cand = memoryLibrary[i];
      const candSDRWrapper = resolveContentSDR(cand);
      const macScore = probeSDRWrapper.sdr.hybridSimilarity(candSDRWrapper.sdr, 0.5);

      if (candSDRWrapper.isOwned) {
        SDR.release(candSDRWrapper.sdr);
      }

      macScored.push({
        caseId: cand.id || `case_${i}`,
        name: cand.name || cand.id || `Case ${i}`,
        index: i,
        macScore: Math.max(0, macScore)
      });
    }

    macScored.sort((a, b) => b.macScore - a.macScore);
    const macCandidates = macScored.filter((c, idx) => idx < macTopK && c.macScore >= macThreshold);

    // ==========================================
    // STAGE 2: FAC (Few Are Chosen)
    // Structural alignment using Kuhn-Munkres & Systematicity
    // ==========================================
    const facRankings = [];

    for (const macCand of macCandidates) {
      const baseDomain = memoryLibrary[macCand.index];
      const baseNodes = resolveNodes(baseDomain);
      const baseRelations = resolveRelations(baseDomain, baseNodes);

      // Perform structural alignment: Base -> Probe (Target)
      const nB = baseNodes.length;
      const nT = probeNodes.length;

      if (nB === 0 || nT === 0) {
        continue;
      }

      const dim = Math.max(nB, nT);
      const localSim = [];
      let maxWeight = 0;

      for (let i = 0; i < nB; i++) {
        localSim[i] = new Float64Array(nT);
        for (let j = 0; j < nT; j++) {
          let s = 0.1;
          if (baseNodes[i].sdr && probeNodes[j].sdr) {
            s = baseNodes[i].sdr.hybridSimilarity(probeNodes[j].sdr, 0.6);
          }
          localSim[i][j] = s;
        }
      }

      // SME Structural Match Hypothesis Support (Gentner 1983; Falkenhainer et al. 1989):
      // Parallel relations provide structural evidence for aligning corresponding entity arguments
      for (const bRel of baseRelations) {
        for (const pRel of probeRelations) {
          if (bRel.pred === pRel.pred) {
            const bSrcIdx = baseNodes.findIndex(n => n.id === bRel.source);
            const pSrcIdx = probeNodes.findIndex(n => n.id === pRel.source);
            const bTgtIdx = baseNodes.findIndex(n => n.id === bRel.target);
            const pTgtIdx = probeNodes.findIndex(n => n.id === pRel.target);

            if (bSrcIdx !== -1 && pSrcIdx !== -1) {
              localSim[bSrcIdx][pSrcIdx] += 1.25;
            }
            if (bTgtIdx !== -1 && pTgtIdx !== -1) {
              localSim[bTgtIdx][pTgtIdx] += 1.25;
            }
          }
        }
      }

      for (let i = 0; i < nB; i++) {
        for (let j = 0; j < nT; j++) {
          if (localSim[i][j] > maxWeight) maxWeight = localSim[i][j];
        }
      }

      maxWeight = Math.max(1.0, maxWeight + 1.0);
      const costMatrix = Array.from({ length: dim }, () => new Float64Array(dim).fill(maxWeight));

      for (let i = 0; i < nB; i++) {
        for (let j = 0; j < nT; j++) {
          costMatrix[i][j] = maxWeight - localSim[i][j];
        }
      }

      const matching = this._solveHungarian(costMatrix, dim);
      const alignments = [];
      const baseToTarget = new Map();
      const targetToBase = new Map();
      let totalStructuralWeight = 0;

      for (let i = 0; i < nB; i++) {
        const j = matching[i];
        if (j !== -1 && j < nT) {
          const score = localSim[i][j];
          if (score > 0.08) {
            baseToTarget.set(baseNodes[i].id, probeNodes[j].id);
            targetToBase.set(probeNodes[j].id, baseNodes[i].id);
            alignments.push({
              baseId: baseNodes[i].id,
              baseLbl: baseNodes[i].lbl,
              targetId: probeNodes[j].id,
              targetLbl: probeNodes[j].lbl,
              similarity: Math.round(score * 1000) / 1000
            });
            totalStructuralWeight += score;
          }
        }
      }

      // Systematicity: Parallel relational connectivity
      let relationalParallels = 0;
      for (const bRel of baseRelations) {
        const mappedSource = baseToTarget.get(bRel.source);
        const mappedTarget = baseToTarget.get(bRel.target);
        if (mappedSource && mappedTarget) {
          const matchInProbe = probeRelations.some(pR => 
            pR.pred === bRel.pred && pR.source === mappedSource && pR.target === mappedTarget
          );
          if (matchInProbe) {
            relationalParallels++;
          }
        }
      }

      const systematicityScore = relationalParallels * 0.35;
      const structuralScore = alignments.length > 0 ? (totalStructuralWeight / alignments.length) : 0;
      const totalMatchScore = Math.round((structuralScore + systematicityScore) * 1000) / 1000;

      // Candidate Inferences: project relations from Base that do not exist in Target
      const candidateInferences = [];
      if (genInferences) {
        for (const bRel of baseRelations) {
          const mappedSource = baseToTarget.get(bRel.source);
          const mappedTarget = baseToTarget.get(bRel.target);
          if (mappedSource && mappedTarget) {
            const existsInProbe = probeRelations.some(pR =>
              pR.pred === bRel.pred && pR.source === mappedSource && pR.target === mappedTarget
            );
            if (!existsInProbe) {
              const srcNode = probeNodes.find(n => n.id === mappedSource);
              const tgtNode = probeNodes.find(n => n.id === mappedTarget);
              candidateInferences.push({
                pred: bRel.pred,
                sourceId: mappedSource,
                sourceLbl: srcNode ? srcNode.lbl : mappedSource,
                targetId: mappedTarget,
                targetLbl: tgtNode ? tgtNode.lbl : mappedTarget,
                derivedFrom: `${baseDomain.name || baseDomain.id}.${bRel.pred}`
              });
            }
          }
        }
      }

      // Release dynamically created SDRs for nodes
      for (const n of baseNodes) {
        if (n.isDynamicSdr && n.sdr) SDR.release(n.sdr);
      }

      facRankings.push({
        caseId: macCand.caseId,
        name: macCand.name,
        macScore: macCand.macScore,
        matchScore: totalMatchScore,
        structuralScore: Math.round(structuralScore * 1000) / 1000,
        systematicityScore: Math.round(systematicityScore * 1000) / 1000,
        relationalParallels,
        alignments,
        candidateInferences
      });
    }

    // Cleanup probe dynamic node SDRs
    for (const n of probeNodes) {
      if (n.isDynamicSdr && n.sdr) SDR.release(n.sdr);
    }
    if (probeSDRWrapper.isOwned) {
      SDR.release(probeSDRWrapper.sdr);
    }

    // Sort FAC candidates by matchScore descending
    facRankings.sort((a, b) => b.matchScore - a.matchScore);

    const bestMatch = facRankings.length > 0 ? facRankings[0] : null;
    const explanation = bestMatch
      ? `MAC/FAC retrieved ${macCandidates.length} candidate(s) from ${memoryLibrary.length} cases; selected "${bestMatch.name}" (Score: ${bestMatch.matchScore}, Parallels: ${bestMatch.relationalParallels}, Inferences: ${bestMatch.candidateInferences.length}).`
      : `MAC/FAC evaluated ${memoryLibrary.length} cases; no structural match exceeded threshold.`;

    return {
      bestMatch,
      macCandidates,
      facRankings: facRankings.slice(0, facTopK),
      explanation
    };
  }

  /**
   * Structure-Mapping Engine (SME) & Spectral Graph Alignment (Falkenhainer, Forbus & Gentner 1989).
   * Aligns base domain and target domain graphs using Systemicity Principle (higher-order relational boost)
   * and Graph Laplacian Spectral Energy correlation ($L = D - A$).
   *
   * @param {{ nodes: Array<{ id: string, label?: string }>, edges: Array<{ from: string, to: string, rel?: string }> }} targetGraph Target domain graph
   * @param {{ nodes: Array<{ id: string, label?: string }>, edges: Array<{ from: string, to: string, rel?: string }> }} baseGraph Base domain graph
   * @returns {{ matchScore: number, systematicityScore: number, nodeMappings: Array<{ baseId: string, targetId: string, confidence: number }>, explanation: string }}
   */
  solveStructuralMappingAnalogy(targetGraph, baseGraph) {
    if (!targetGraph || !targetGraph.nodes || !baseGraph || !baseGraph.nodes) {
      return { matchScore: 0, systematicityScore: 0, nodeMappings: [], explanation: "Invalid graphs supplied to SME." };
    }

    const tNodes = targetGraph.nodes;
    const bNodes = baseGraph.nodes;
    const tEdges = targetGraph.edges || [];
    const bEdges = baseGraph.edges || [];

    if (tNodes.length === 0 || bNodes.length === 0) {
      return { matchScore: 0, systematicityScore: 0, nodeMappings: [], explanation: "Empty graph nodes." };
    }

    // Systemicity weight mapping for relations
    const getRelWeight = (rel) => {
      if (!rel) return 1.0;
      const r = rel.toLowerCase();
      if (r.includes("cause") || r.includes("enable") || r.includes("impl")) return 2.5; // High systematicity
      if (r.includes("part") || r.includes("lead")) return 1.8;
      return 1.0;
    };

    // Build degree maps and adjacency matrices
    const bDegreeMap = new Map();
    const tDegreeMap = new Map();

    bNodes.forEach(n => bDegreeMap.set(n.id, 0));
    tNodes.forEach(n => tDegreeMap.set(n.id, 0));

    let bRelWeightSum = 0;
    bEdges.forEach(e => {
      const w = getRelWeight(e.rel);
      bRelWeightSum += w;
      bDegreeMap.set(e.from, (bDegreeMap.get(e.from) || 0) + w);
      bDegreeMap.set(e.to, (bDegreeMap.get(e.to) || 0) + w);
    });

    let tRelWeightSum = 0;
    tEdges.forEach(e => {
      const w = getRelWeight(e.rel);
      tRelWeightSum += w;
      tDegreeMap.set(e.from, (tDegreeMap.get(e.from) || 0) + w);
      tDegreeMap.set(e.to, (tDegreeMap.get(e.to) || 0) + w);
    });

    // Optimal Maximum-Weight Bipartite Matching (Kuhn-Munkres / Hungarian Algorithm)
    const nB = bNodes.length;
    const nT = tNodes.length;
    const dim = Math.max(nB, nT);

    const localAffinityMatrix = Array.from({ length: nB }, () => new Float64Array(nT));
    let maxAffinity = 0;

    for (let i = 0; i < nB; i++) {
      const bNode = bNodes[i];
      const bDeg = bDegreeMap.get(bNode.id) || 0;
      const bLabel = (bNode.label || bNode.lbl || "").toLowerCase();

      for (let j = 0; j < nT; j++) {
        const tNode = tNodes[j];
        const tDeg = tDegreeMap.get(tNode.id) || 0;
        const tLabel = (tNode.label || tNode.lbl || "").toLowerCase();

        // 1. Degree structural similarity
        const degSim = 1 / (1 + Math.abs(bDeg - tDeg));
        // 2. Token / label similarity
        const labelSim = (bLabel && tLabel && bLabel === tLabel) ? 0.3 : 0;
        // 3. Hyperdimensional SDR vector similarity
        let sdrSim = 0;
        if (bNode.sdr && tNode.sdr) {
          sdrSim = bNode.sdr.hybridSimilarity(tNode.sdr, 0.5) * 0.4;
        }

        const aff = degSim + labelSim + sdrSim;
        localAffinityMatrix[i][j] = aff;
        if (aff > maxAffinity) maxAffinity = aff;
      }
    }

    maxAffinity = Math.max(1.0, maxAffinity + 1.0);
    const costMatrix = Array.from({ length: dim }, () => new Float64Array(dim).fill(maxAffinity));
    for (let i = 0; i < nB; i++) {
      for (let j = 0; j < nT; j++) {
        costMatrix[i][j] = maxAffinity - localAffinityMatrix[i][j];
      }
    }

    const optimalMatching = this._solveHungarian(costMatrix, dim);
    const nodeMappings = [];
    const baseToTarget = new Map();
    let accumulatedMatchScore = 0;

    for (let i = 0; i < nB; i++) {
      const matchJ = optimalMatching[i];
      if (matchJ !== -1 && matchJ < nT) {
        const bNode = bNodes[i];
        const tNode = tNodes[matchJ];
        const rawScore = localAffinityMatrix[i][matchJ];
        const normConf = Math.min(1.0, parseFloat(rawScore.toFixed(3)));

        baseToTarget.set(bNode.id, tNode.id);
        nodeMappings.push({
          baseId: bNode.id,
          targetId: tNode.id,
          confidence: normConf
        });
        accumulatedMatchScore += normConf;
      }
    }

    // Gentner Relational Systematicity (structural isomorphism of deep relational edges)
    let relationalParallels = 0;
    const tEdgeIndex = new Map();
    for (const te of tEdges) {
      const k = `${te.from}->${te.to}:${(te.rel || "").toLowerCase()}`;
      tEdgeIndex.set(k, te);
    }

    for (const be of bEdges) {
      const mappedFrom = baseToTarget.get(be.from);
      const mappedTo = baseToTarget.get(be.to);
      if (mappedFrom && mappedTo) {
        const queryKey = `${mappedFrom}->${mappedTo}:${(be.rel || "").toLowerCase()}`;
        if (tEdgeIndex.has(queryKey)) {
          relationalParallels += getRelWeight(be.rel);
        }
      }
    }

    const nMin = Math.min(bNodes.length, tNodes.length);
    const matchScore = nMin > 0 ? parseFloat((accumulatedMatchScore / nMin).toFixed(4)) : 0;
    const totalMaxRelWeight = Math.max(1, Math.max(bRelWeightSum, tRelWeightSum));
    const systematicityScore = relationalParallels > 0
      ? parseFloat((relationalParallels / totalMaxRelWeight).toFixed(4))
      : parseFloat((Math.min(bRelWeightSum, tRelWeightSum) / totalMaxRelWeight).toFixed(4));

    return {
      matchScore,
      systematicityScore,
      nodeMappings,
      explanation: `SME Structure-Mapping: Optimal Hungarian alignment of ${nodeMappings.length} node pair(s) between Base (${bNodes.length} nodes) and Target (${tNodes.length} nodes). Match Score: ${matchScore}, Systematicity Score: ${systematicityScore}.`
    };
  }

  /**
   * Phase 395 CS Upgrade: Forbus, Gentner & Law's MAC/FAC Analogical Retrieval & Mapping (1995).
   * Two-stage cognitive architecture:
   * Stage 1 (MAC - Many Are Called): Rapid non-structural content-vector dot-product filter
   *   screening a long-term case memory base.
   * Stage 2 (FAC - Few Are Chosen): Deep Structure-Mapping Engine (SME) alignment enforcing
   *   1-to-1 consistency, parallel connectivity, relational systematicity, and candidate inference projection.
   *
   * @param {{ id?: string, name?: string, nodes: Array<{ id: string, label?: string }>, edges: Array<{ from: string, to: string, rel: string }> }} targetCase Target query case
   * @param {Array<{ id?: string, name?: string, nodes: Array<{ id: string, label?: string }>, edges: Array<{ from: string, to: string, rel: string }> }>} caseBase Memory of stored base cases
   * @param {Object} [options] Configuration options (maxMacCandidates, facAlpha, inferenceThreshold)
   * @returns {{
   *   bestMatch: {
   *     caseId: string,
   *     caseName: string,
   *     matchScore: number,
   *     systematicityScore: number,
   *     combinedScore: number,
   *     nodeMappings: Array<{ baseId: string, targetId: string, confidence: number }>,
   *     candidateInferences: Array<{ from: string, to: string, rel: string, justification: string }>
   *   }|null,
   *   macRankings: Array<{ caseId: string, caseName: string, macScore: number }>,
   *   facEvaluations: Array<{ caseId: string, caseName: string, matchScore: number, systematicityScore: number, combinedScore: number }>,
   *   explanation: string
   * }}
   */
  retrieveAndAlignAnalogyMACFAC(targetCase, caseBase = [], options = {}) {
    if (!targetCase || !Array.isArray(caseBase) || caseBase.length === 0) {
      return {
        bestMatch: null,
        macRankings: [],
        facEvaluations: [],
        explanation: "MAC/FAC: Empty target case or case base."
      };
    }

    const tNodes = targetCase.nodes || [];
    const tEdges = targetCase.edges || [];

    // Helper: Build a content vector for a case
    // Encodes frequencies of relational predicates and structural patterns
    const buildContentVector = (c) => {
      const vec = {};
      const edges = c.edges || [];
      const nodes = c.nodes || [];

      for (const e of edges) {
        const rel = (e.rel || "related").toLowerCase();
        vec[`REL:${rel}`] = (vec[`REL:${rel}`] || 0) + 1;
      }
      vec["NODE_COUNT"] = nodes.length;
      vec["EDGE_COUNT"] = edges.length;

      // Degree distribution summary
      const deg = {};
      for (const e of edges) {
        deg[e.from] = (deg[e.from] || 0) + 1;
        deg[e.to] = (deg[e.to] || 0) + 1;
      }
      let maxDeg = 0;
      for (const d of Object.values(deg)) {
        if (d > maxDeg) maxDeg = d;
      }
      vec["MAX_DEGREE"] = maxDeg;

      return vec;
    };

    // Helper: Cosine similarity between content vectors
    const vectorSimilarity = (v1, v2) => {
      const keys = new Set([...Object.keys(v1), ...Object.keys(v2)]);
      let dot = 0;
      let mag1 = 0;
      let mag2 = 0;

      for (const k of keys) {
        const val1 = v1[k] || 0;
        const val2 = v2[k] || 0;
        dot += val1 * val2;
        mag1 += val1 * val1;
        mag2 += val2 * val2;
      }

      if (mag1 === 0 || mag2 === 0) return 0;
      return dot / (Math.sqrt(mag1) * Math.sqrt(mag2));
    };

    // =========================================================================
    // Stage 1: MAC (Many Are Called) - Content Vector Filtering
    // =========================================================================
    const targetVec = buildContentVector(targetCase);
    const macRankings = [];

    for (let i = 0; i < caseBase.length; i++) {
      const baseCase = caseBase[i];
      const bVec = buildContentVector(baseCase);
      const sim = vectorSimilarity(targetVec, bVec);
      macRankings.push({
        index: i,
        caseId: baseCase.id || `case_${i + 1}`,
        caseName: baseCase.name || baseCase.id || `Case ${i + 1}`,
        macScore: parseFloat(sim.toFixed(4)),
        caseRef: baseCase
      });
    }

    // Sort descending by MAC score
    macRankings.sort((a, b) => b.macScore - a.macScore);

    const maxMacK = options.maxMacCandidates || Math.min(4, macRankings.length);
    const bestMacScore = macRankings[0]?.macScore || 0;
    // MAC filtering cutoff: candidates within 70% of best MAC score, capped at maxMacK
    const macPassThreshold = Math.max(0.1, bestMacScore * 0.7);

    const macSelected = macRankings
      .filter((c, idx) => idx === 0 || (idx < maxMacK && c.macScore >= macPassThreshold))
      .slice(0, maxMacK);

    // =========================================================================
    // Stage 2: FAC (Few Are Chosen) - Deep SME Alignment & Candidate Inference
    // =========================================================================
    const facEvaluations = [];
    let bestResult = null;
    let bestCombinedScore = -Infinity;

    for (const macCand of macSelected) {
      const baseCase = macCand.caseRef;
      const bNodes = baseCase.nodes || [];
      const bEdges = baseCase.edges || [];

      // Run Structure-Mapping Engine (SME)
      const smeRes = this.solveStructuralMappingAnalogy(
        { nodes: tNodes, edges: tEdges },
        { nodes: bNodes, edges: bEdges }
      );

      // Compute Candidate Inferences (Analogical Transfer):
      // Edges present in base that connect mapped entities, but are not present in target!
      const baseToTarget = new Map();
      for (const m of smeRes.nodeMappings) {
        baseToTarget.set(m.baseId, m.targetId);
      }

      const targetEdgeSet = new Set(tEdges.map(e => `${e.from}->${e.to}:${(e.rel || "").toLowerCase()}`));
      const candidateInferences = [];

      for (const be of bEdges) {
        const mappedFrom = baseToTarget.get(be.from);
        const mappedTo = baseToTarget.get(be.to);

        if (mappedFrom && mappedTo) {
          const tKey = `${mappedFrom}->${mappedTo}:${(be.rel || "").toLowerCase()}`;
          if (!targetEdgeSet.has(tKey)) {
            candidateInferences.push({
              from: mappedFrom,
              to: mappedTo,
              rel: be.rel,
              justification: `Analogically transferred from base relation [${be.from} -(${be.rel})-> ${be.to}] via SME node mapping.`
            });
          }
        }
      }

      // Combined score: balance structural match, systematicity, and MAC retrieval score
      const combinedScore = parseFloat(
        (0.4 * smeRes.matchScore + 0.4 * smeRes.systematicityScore + 0.2 * macCand.macScore).toFixed(4)
      );

      const facEval = {
        caseId: macCand.caseId,
        caseName: macCand.caseName,
        matchScore: smeRes.matchScore,
        systematicityScore: smeRes.systematicityScore,
        combinedScore,
        candidateInferencesCount: candidateInferences.length
      };
      facEvaluations.push(facEval);

      if (combinedScore > bestCombinedScore) {
        bestCombinedScore = combinedScore;
        bestResult = {
          caseId: macCand.caseId,
          caseName: macCand.caseName,
          matchScore: smeRes.matchScore,
          systematicityScore: smeRes.systematicityScore,
          combinedScore,
          nodeMappings: smeRes.nodeMappings,
          candidateInferences
        };
      }
    }

    const tName = targetCase.name || targetCase.id || "Target";
    const explanation = bestResult
      ? `MAC/FAC Analogical Retrieval: Evaluated ${caseBase.length} candidate cases. Stage 1 (MAC) selected ${macSelected.length} top cases via content vector dot products. Stage 2 (FAC) structural SME identified "${bestResult.caseName}" as optimal analog for "${tName}" (Match: ${bestResult.matchScore}, Systematicity: ${bestResult.systematicityScore}, Combined: ${bestResult.combinedScore}), projecting ${bestResult.candidateInferences.length} candidate inference(s).`
      : `MAC/FAC: No suitable analog identified for "${tName}".`;

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const analogySentence = bestResult
      ? `MAC/FAC Analogical Transfer: Mapped "${tName}" to analog "${bestResult.caseName}" (Combined Score: ${bestResult.combinedScore}), projecting ${bestResult.candidateInferences.length} candidate inference(s).`
      : `MAC/FAC Analogical Retrieval: Evaluated ${caseBase.length} cases for "${tName}".`;

    if (graph && bestResult) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        analogySentence,
        graph,
        { blf: bestResult.combinedScore, analogicalTransfer: true }
      );
    }
    ThoughtLogger.appendScratchpad(analogySentence).catch(() => {});

    return {
      bestMatch: bestResult,
      macRankings: macRankings.map(r => ({ caseId: r.caseId, caseName: r.caseName, macScore: r.macScore })),
      facEvaluations,
      explanation,
      analogySentence
    };
  }

  /**
   * Phase 403 CS Upgrade: Gick & Holyoak (1983) and Forbus Analogical Schema Induction (ASI).
   * Aligns multiple concrete analogical case subgraphs, extracts the Maximal Common Relational Subgraph (MCRS),
   * lifts concrete entities into abstract typed variable roles, preserves higher-order causal dependencies,
   * and synthesizes a reusable, domain-independent Pragmatic Reasoning Schema.
   *
   * @param {Array<{ id?: string, name?: string, domain?: string, nodes: Array<{ id: string, label?: string, role?: string }>, edges: Array<{ from: string, to: string, rel: string }> }>} caseSubgraphs
   * @param {Object} [options]
   * @returns {{
   *   schema: {
   *     id: string,
   *     name: string,
   *     abstractSlots: Array<{ slotId: string, roleName: string, concreteBindings: Object }>,
   *     abstractEdges: Array<{ from: string, to: string, rel: string, consistency: number }>,
   *     causalMechanisms: Array<{ cause: string, effect: string, rel: string }>,
   *     generalityIndex: number,
   *     systematicityScore: number
   *   },
   *   alignedPairsCount: number,
   *   sourceCases: string[],
   *   explanation: string
   * }}
   */
  induceAnalogicalSchema(caseSubgraphs = [], options = {}) {
    if (!Array.isArray(caseSubgraphs) || caseSubgraphs.length < 2) {
      return {
        schema: null,
        alignedPairsCount: 0,
        sourceCases: [],
        explanation: "Analogical Schema Induction requires at least 2 case subgraphs."
      };
    }

    const cases = caseSubgraphs.map((c, idx) => ({
      id: c.id || `case_${idx + 1}`,
      name: c.name || c.domain || `Domain ${idx + 1}`,
      nodes: c.nodes || [],
      edges: c.edges || []
    }));

    // Anchor on the first case
    const baseCase = cases[0];
    const otherCases = cases.slice(1);

    // Pairwise SME alignments of baseCase against each otherCase
    const alignments = [];
    for (const oc of otherCases) {
      const sme = this.solveStructuralMappingAnalogy(
        { nodes: baseCase.nodes, edges: baseCase.edges },
        { nodes: oc.nodes, edges: oc.edges }
      );
      alignments.push({
        targetCase: oc,
        matchScore: sme.matchScore,
        systematicityScore: sme.systematicityScore,
        mappings: sme.nodeMappings // [{ baseId, targetId, confidence }]
      });
    }

    // Identify common nodes that map across all (or majority) cases
    const slotMap = new Map(); // baseNodeId -> { slotId, roleName, bindings: { [caseId]: targetNodeId } }
    let slotCounter = 1;

    for (const bNode of baseCase.nodes) {
      const bindings = { [baseCase.id]: bNode.id };
      let consistentCount = 1;

      for (const al of alignments) {
        const match = al.mappings.find(m => m.baseId === bNode.id);
        if (match && match.targetId) {
          bindings[al.targetCase.id] = match.targetId;
          consistentCount++;
        }
      }

      // If mapped in at least 50% of the cases, promote to abstract slot
      if (consistentCount >= Math.ceil(cases.length * 0.5)) {
        const slotId = `?Slot_${slotCounter++}`;
        const baseRole = bNode.role || bNode.label || bNode.id;
        slotMap.set(bNode.id, {
          slotId,
          roleName: `Abstract_${baseRole.replace(/[^a-zA-Z0-9_]/g, "")}`,
          concreteBindings: bindings
        });
      }
    }

    // Extract generalized abstract relational edges (MCRS)
    const abstractEdges = [];
    const causalMechanisms = [];
    const edgeKeySet = new Set();

    for (const be of baseCase.edges) {
      const fromSlot = slotMap.get(be.from);
      const toSlot = slotMap.get(be.to);
      if (!fromSlot || !toSlot) continue;

      const relType = (be.rel || "related").toLowerCase();
      let sharedCount = 1;

      for (const al of alignments) {
        const targetFrom = fromSlot.concreteBindings[al.targetCase.id];
        const targetTo = toSlot.concreteBindings[al.targetCase.id];
        if (targetFrom && targetTo) {
          const matchingTargetEdge = al.targetCase.edges.find(te =>
            te.from === targetFrom &&
            te.to === targetTo &&
            (te.rel || "").toLowerCase() === relType
          );
          if (matchingTargetEdge) {
            sharedCount++;
          }
        }
      }

      const consistency = parseFloat((sharedCount / cases.length).toFixed(4));
      const edgeKey = `${fromSlot.slotId}->${toSlot.slotId}:${relType}`;

      if (!edgeKeySet.has(edgeKey)) {
        edgeKeySet.add(edgeKey);
        const absEdge = {
          from: fromSlot.slotId,
          to: toSlot.slotId,
          rel: relType,
          consistency
        };
        abstractEdges.push(absEdge);

        // Identify high-order causal/enabling rules
        if (["causes", "enables", "prevents", "converges_on", "leads_to", "solves", "neutralizes"].includes(relType)) {
          causalMechanisms.push({
            cause: fromSlot.slotId,
            effect: toSlot.slotId,
            rel: relType,
            consistency
          });
        }
      }
    }

    // Compute Schema Generality Index (SGI) and Systematicity
    const totalInputEdges = cases.reduce((acc, c) => acc + c.edges.length, 0);
    const avgInputEdges = totalInputEdges / cases.length;
    const generalityIndex = avgInputEdges > 0 ? parseFloat((abstractEdges.length / avgInputEdges).toFixed(4)) : 1.0;

    const avgSystematicity = alignments.reduce((acc, a) => acc + a.systematicityScore, 0) / (alignments.length || 1);
    const systematicityScore = parseFloat(avgSystematicity.toFixed(4));

    const schemaId = `schema_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const schemaName = options.schemaName || `Convergence_Schema_${baseCase.name}_Generalization`;

    const schema = {
      id: schemaId,
      name: schemaName,
      abstractSlots: Array.from(slotMap.values()),
      abstractEdges,
      causalMechanisms,
      generalityIndex,
      systematicityScore
    };

    const explanation = `Analogical Schema Induction (ASI): Induced generalized schema "${schemaName}" across ${cases.length} domains ([${cases.map(c => c.name).join(", ")}]). Extracted ${schema.abstractSlots.length} abstract variable slot(s) and ${schema.abstractEdges.length} generalized relational edge(s) (including ${causalMechanisms.length} causal mechanism(s)) with Generality Index SGI = ${generalityIndex} and Systematicity = ${systematicityScore}.`;

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const schemaSentence = `Analogical Schema Induction: Synthesized generalized schema "${schemaName}" across ${cases.length} case domains (Generality: ${generalityIndex}, Systematicity: ${systematicityScore}).`;
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        schemaSentence,
        graph,
        { blf: 0.95, schemaInduction: true }
      );
    }
    ThoughtLogger.appendScratchpad(schemaSentence).catch(() => {});

    return {
      schema,
      alignedPairsCount: alignments.length,
      sourceCases: cases.map(c => c.name),
      explanation,
      schemaSentence
    };
  }

  /**
   * Instantiates an abstract analogical schema onto a novel target problem domain for zero-shot reasoning.
   * Matches concrete target entities to abstract schema slots and projects candidate inferences / solutions.
   *
   * @param {Object} schema Abstract schema synthesized by induceAnalogicalSchema
   * @param {{ id?: string, name?: string, nodes: Array<{ id: string, label?: string }>, edges: Array<{ from: string, to: string, rel: string }> }} targetCase
   * @param {Object} [options]
   * @returns {{ success: boolean, bindings: Object, candidateSolutions: Array<{ action: string, from: string, to: string, rationale: string }>, confidence: number, explanation: string }}
   */
  instantiateAnalogicalSchema(schema, targetCase, options = {}) {
    if (!schema || !schema.abstractSlots || !targetCase) {
      return {
        success: false,
        bindings: {},
        candidateSolutions: [],
        confidence: 0,
        explanation: "Schema or target case missing."
      };
    }

    const tNodes = targetCase.nodes || [];
    const tEdges = targetCase.edges || [];

    // Map abstract slots to target nodes
    // Represent schema as a graph of abstract slots and edges
    const schemaNodes = schema.abstractSlots.map(s => ({ id: s.slotId, label: s.roleName }));
    const schemaEdges = schema.abstractEdges.map(e => ({ from: e.from, to: e.to, rel: e.rel }));

    const sme = this.solveStructuralMappingAnalogy(
      { nodes: tNodes, edges: tEdges },
      { nodes: schemaNodes, edges: schemaEdges }
    );

    const schemaSlotSet = new Set(schema.abstractSlots.map(s => s.slotId));
    const slotToTarget = new Map();
    const targetToSlot = new Map();

    for (const m of sme.nodeMappings) {
      if (schemaSlotSet.has(m.baseId)) {
        slotToTarget.set(m.baseId, m.targetId);
        targetToSlot.set(m.targetId, m.baseId);
      } else if (schemaSlotSet.has(m.targetId)) {
        slotToTarget.set(m.targetId, m.baseId);
        targetToSlot.set(m.baseId, m.targetId);
      } else {
        slotToTarget.set(m.baseId, m.targetId);
        targetToSlot.set(m.targetId, m.baseId);
      }
    }

    const bindingsObj = {};
    for (const [slotId, targetId] of slotToTarget.entries()) {
      bindingsObj[slotId] = targetId;
    }

    // Candidate solutions: edges in schema that are NOT yet in target
    const targetEdgeSet = new Set(tEdges.map(e => `${e.from}->${e.to}:${(e.rel || "").toLowerCase()}`));
    const candidateSolutions = [];

    for (const se of schema.abstractEdges) {
      const boundFrom = slotToTarget.get(se.from);
      const boundTo = slotToTarget.get(se.to);

      if (boundFrom && boundTo) {
        const edgeKey = `${boundFrom}->${boundTo}:${se.rel.toLowerCase()}`;
        if (!targetEdgeSet.has(edgeKey)) {
          candidateSolutions.push({
            action: `EstablishRelation(${boundFrom}, ${se.rel}, ${boundTo})`,
            from: boundFrom,
            to: boundTo,
            rel: se.rel,
            rationale: `Projected from abstract schema mechanism: ${se.from} [${se.rel}] ${se.to} (Consistency: ${se.consistency || 1.0})`
          });
        }
      }
    }

    const confidence = parseFloat((sme.matchScore * 0.6 + (schema.systematicityScore || 0.5) * 0.4).toFixed(4));
    const tName = targetCase.name || targetCase.id || "Target";

    const explanation = `Schema Instantiation: Mapped abstract schema "${schema.name}" onto novel target "${tName}" with ${Object.keys(bindingsObj).length} bound slot(s) (Confidence: ${confidence}). Projected ${candidateSolutions.length} candidate solution action(s).`;

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const instSentence = `Schema Instantiation: Applied schema "${schema.name}" to target "${tName}" (Confidence: ${(confidence * 100).toFixed(1)}%, Projected Actions: ${candidateSolutions.length}).`;
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        instSentence,
        graph,
        { blf: confidence, schemaInstantiation: true }
      );
    }
    ThoughtLogger.appendScratchpad(instSentence).catch(() => {});

    return {
      success: Object.keys(bindingsObj).length > 0,
      bindings: bindingsObj,
      candidateSolutions,
      confidence,
      explanation,
      instantiationSentence: instSentence
    };
  }

  destroy() {
    for (const sdr of this.relationSDRs.values()) {
      if (sdr) {
        try {
          SDR.release(sdr);
        } catch (e) {}
      }
    }
    this.relationSDRs.clear();
  }
}

