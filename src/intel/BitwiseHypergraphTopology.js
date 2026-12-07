/**
 * BitwiseHypergraphTopology.js
 *
 * Fast Bitwise Hypergraph Representation, Spectral Laplacian Analysis,
 * and Persistent Homology on Simplicial Complexes for Cognitive Knowledge Manifolds.
 * Grounded in:
 * - Zhou, Huang & Schölkopf (2006): "Learning with Hypergraphs: Clustering and Embedding"
 * - Edelsbrunner & Harer (2010): "Computational Topology: An Introduction"
 * - Feng et al. (2019): "Hypergraph Neural Networks"
 *
 * Provides exact topological void detection ($H_0, H_1$ Betti numbers and persistence barcodes)
 * and n-ary relation diffusion across high-dimensional semantic spaces.
 */

import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

export class BitwiseHypergraphTopology {
  constructor(agent = null) {
    this.agent = agent;
  }

  /**
   * Evaluates Hypergraph Persistent Homology, Betti Numbers, and Spectral Diffusion.
   *
   * @param {Object} hypergraphContext Definition containing:
   *   - vertices: string[] (node identifiers)
   *   - hyperedges: Array<{ id?: string, nodes: string[], weight?: number }>
   *   - pairwiseDistances?: Object | Map (optional custom metric d(u, v))
   * @param {Object} options Configuration parameters:
   *   - maxFiltrationRadius: number (max epsilon for Vietoris-Rips filtration, default 1.0)
   *   - filtrationSteps: number (number of filtration increments, default 20)
   *   - voidThreshold: number (persistence lifespan threshold to flag significant knowledge voids)
   * @returns {Object} Persistence barcodes, Betti curves, topological cavities, and hypergraph spectral metrics
   */
  solveHypergraphPersistentHomology(hypergraphContext = {}, options = {}) {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const {
      maxFiltrationRadius = 1.0,
      filtrationSteps = 20,
      voidThreshold = 0.25,
      diffusionAlpha = 0.85
    } = options;

    const vertices = Array.isArray(hypergraphContext.vertices) ? hypergraphContext.vertices : [];
    const hyperedges = Array.isArray(hypergraphContext.hyperedges) ? hypergraphContext.hyperedges : [];

    const numVertices = vertices.length;
    if (numVertices === 0) {
      return {
        success: false,
        error: "Hypergraph must contain at least 1 vertex."
      };
    }

    const vertexToIndex = new Map();
    vertices.forEach((v, idx) => vertexToIndex.set(v, idx));

    // 1. Hypergraph Incidence and Degree Matrices
    // Incidence matrix H of size |V| x |E|
    const numHyperedges = hyperedges.length;
    const vertexDegrees = new Float64Array(numVertices);
    const edgeDegrees = new Float64Array(numHyperedges);
    const edgeWeights = new Float64Array(numHyperedges);

    const incidence = Array.from({ length: numVertices }, () => new Uint8Array(numHyperedges));

    hyperedges.forEach((he, eIdx) => {
      const nodes = Array.isArray(he.nodes) ? he.nodes : [];
      const weight = typeof he.weight === "number" && he.weight > 0 ? he.weight : 1.0;
      edgeWeights[eIdx] = weight;
      edgeDegrees[eIdx] = nodes.length;

      for (const node of nodes) {
        const vIdx = vertexToIndex.get(node);
        if (vIdx !== undefined) {
          incidence[vIdx][eIdx] = 1;
          vertexDegrees[vIdx] += weight;
        }
      }
    });

    // 2. Pairwise Metric Distance Matrix D(u, v) derived from hyperedge overlap (Jaccard / Cosine)
    // If not explicitly provided in hypergraphContext
    const distMatrix = Array.from({ length: numVertices }, () => new Float64Array(numVertices));

    for (let i = 0; i < numVertices; i++) {
      for (let j = i + 1; j < numVertices; j++) {
        let d = 1.0;

        if (hypergraphContext.pairwiseDistances) {
          const key1 = `${vertices[i]}||${vertices[j]}`;
          const key2 = `${vertices[j]}||${vertices[i]}`;
          if (hypergraphContext.pairwiseDistances[key1] !== undefined) {
            d = Number(hypergraphContext.pairwiseDistances[key1]);
          } else if (hypergraphContext.pairwiseDistances[key2] !== undefined) {
            d = Number(hypergraphContext.pairwiseDistances[key2]);
          }
        } else {
          // Compute hypergraph Jaccard co-membership distance:
          // d(u, v) = 1 - (sum_{e in E} H_ue * H_ve * w(e)) / (d(u) + d(v) - intersection)
          let sharedWeight = 0;
          for (let e = 0; e < numHyperedges; e++) {
            if (incidence[i][e] && incidence[j][e]) {
              sharedWeight += edgeWeights[e];
            }
          }
          const unionWeight = vertexDegrees[i] + vertexDegrees[j] - sharedWeight;
          const similarity = unionWeight > 0 ? sharedWeight / unionWeight : 0;
          d = 1.0 - similarity;
        }

        distMatrix[i][j] = Math.max(0, Math.min(1.0, d));
        distMatrix[j][i] = distMatrix[i][j];
      }
    }

    // 3. Build Simplicial Complex Filtration (0-simplices, 1-simplices, 2-simplices)
    // 0-simplices: vertices with birth = 0
    const simplices = [];
    for (let i = 0; i < numVertices; i++) {
      simplices.push({ dim: 0, vertices: [i], birth: 0.0 });
    }

    // 1-simplices: pairs (i, j) with birth = distMatrix[i][j]
    for (let i = 0; i < numVertices; i++) {
      for (let j = i + 1; j < numVertices; j++) {
        const d = distMatrix[i][j];
        if (d <= maxFiltrationRadius) {
          simplices.push({ dim: 1, vertices: [i, j], birth: d });
        }
      }
    }

    // 2-simplices: triangles (i, j, k) with birth = max(d_ij, d_jk, d_ik)
    for (let i = 0; i < numVertices; i++) {
      for (let j = i + 1; j < numVertices; j++) {
        for (let k = j + 1; k < numVertices; k++) {
          const maxD = Math.max(distMatrix[i][j], distMatrix[j][k], distMatrix[i][k]);
          if (maxD <= maxFiltrationRadius) {
            simplices.push({ dim: 2, vertices: [i, j, k], birth: maxD });
          }
        }
      }
    }

    // Sort simplices in ascending order of birth, breaking ties by dimension
    simplices.sort((a, b) => {
      if (Math.abs(a.birth - b.birth) > 1e-9) return a.birth - b.birth;
      return a.dim - b.dim;
    });

    const totalSimplices = simplices.length;
    const simplexToIndex = new Map();
    simplices.forEach((s, idx) => {
      simplexToIndex.set(s.vertices.join("-"), idx);
    });

    // 4. Construct Boundary Matrix over Z_2 and perform Gaussian Column Reduction
    // boundaryMatrix[col] = Set of row indices
    const boundaryMatrix = Array.from({ length: totalSimplices }, () => new Set());

    for (let col = 0; col < totalSimplices; col++) {
      const s = simplices[col];
      if (s.dim === 1) {
        // Boundary of edge [u, v] is [v] - [u] -> rows for vertex u and vertex v
        const uIdx = simplexToIndex.get(`${s.vertices[0]}`);
        const vIdx = simplexToIndex.get(`${s.vertices[1]}`);
        if (uIdx !== undefined) boundaryMatrix[col].add(uIdx);
        if (vIdx !== undefined) boundaryMatrix[col].add(vIdx);
      } else if (s.dim === 2) {
        // Boundary of triangle [u, v, k] is [v, k], [u, k], [u, v]
        const e1 = simplexToIndex.get(`${s.vertices[0]}-${s.vertices[1]}`);
        const e2 = simplexToIndex.get(`${s.vertices[1]}-${s.vertices[2]}`);
        const e3 = simplexToIndex.get(`${s.vertices[0]}-${s.vertices[2]}`);
        if (e1 !== undefined) boundaryMatrix[col].add(e1);
        if (e2 !== undefined) boundaryMatrix[col].add(e2);
        if (e3 !== undefined) boundaryMatrix[col].add(e3);
      }
    }

    // Helper: get lowest 1 in column (max row index in set)
    const getLow = (colSet) => {
      if (colSet.size === 0) return -1;
      let maxRow = -1;
      for (const r of colSet) {
        if (r > maxRow) maxRow = r;
      }
      return maxRow;
    };

    // Symmetric difference (addition over Z_2)
    const xorSets = (targetSet, sourceSet) => {
      for (const r of sourceSet) {
        if (targetSet.has(r)) {
          targetSet.delete(r);
        } else {
          targetSet.add(r);
        }
      }
    };

    const lowToCol = new Map(); // low(j) -> j
    const persistencePairs = []; // { dim, birth, death, lifespan, generator, killedBy }

    for (let j = 0; j < totalSimplices; j++) {
      let low = getLow(boundaryMatrix[j]);

      while (low !== -1 && lowToCol.has(low)) {
        const prevCol = lowToCol.get(low);
        xorSets(boundaryMatrix[j], boundaryMatrix[prevCol]);
        low = getLow(boundaryMatrix[j]);
      }

      if (low !== -1) {
        lowToCol.set(low, j);
        const birthSimplex = simplices[low];
        const deathSimplex = simplices[j];
        const lifespan = deathSimplex.birth - birthSimplex.birth;

        persistencePairs.push({
          dim: birthSimplex.dim,
          birth: parseFloat(birthSimplex.birth.toFixed(4)),
          death: parseFloat(deathSimplex.birth.toFixed(4)),
          lifespan: parseFloat(lifespan.toFixed(4)),
          birthNodes: birthSimplex.vertices.map(v => vertices[v]),
          deathNodes: deathSimplex.vertices.map(v => vertices[v]),
          isEssential: false
        });
      }
    }

    // Essential classes that never die (death = Infinity)
    for (let i = 0; i < totalSimplices; i++) {
      if (!lowToCol.has(i) && boundaryMatrix[i].size === 0) {
        const s = simplices[i];
        persistencePairs.push({
          dim: s.dim,
          birth: parseFloat(s.birth.toFixed(4)),
          death: Infinity,
          lifespan: Infinity,
          birthNodes: s.vertices.map(v => vertices[v]),
          deathNodes: null,
          isEssential: true
        });
      }
    }

    // 5. Compute Betti Numbers (beta_0, beta_1) across filtration radius increments
    const bettiCurve = [];
    const stepSize = maxFiltrationRadius / filtrationSteps;

    for (let step = 0; step <= filtrationSteps; step++) {
      const radius = parseFloat((step * stepSize).toFixed(4));
      let beta0 = 0;
      let beta1 = 0;

      for (const pair of persistencePairs) {
        if (pair.birth <= radius && (pair.death > radius || pair.death === Infinity)) {
          if (pair.dim === 0) beta0++;
          if (pair.dim === 1) beta1++;
        }
      }

      bettiCurve.push({ radius, beta0, beta1 });
    }

    // 6. Identify Significant Topological Knowledge Cavities / Voids (Persistent H1 cycles)
    const topologicalVoids = persistencePairs.filter(p => p.dim === 1 && (p.lifespan >= voidThreshold || p.isEssential));

    // 7. Hypergraph Random Walk Transition & Spectral Centrality
    // P_uv = sum_{e in E} (w(e)/d(u)) * (H_ue * H_ve / delta(e))
    const transitionMatrix = Array.from({ length: numVertices }, () => new Float64Array(numVertices));

    for (let u = 0; u < numVertices; u++) {
      const du = vertexDegrees[u];
      if (du <= 1e-12) continue;

      for (let e = 0; e < numHyperedges; e++) {
        if (incidence[u][e]) {
          const we = edgeWeights[e];
          const deltaE = edgeDegrees[e];
          if (deltaE <= 0) continue;
          const factor = we / (du * deltaE);

          for (let v = 0; v < numVertices; v++) {
            if (incidence[v][e]) {
              transitionMatrix[u][v] += factor;
            }
          }
        }
      }
    }

    // Stationary distribution / PageRank on Hypergraph
    let stationaryDist = new Float64Array(numVertices).fill(1.0 / numVertices);
    for (let iter = 0; iter < 40; iter++) {
      const nextDist = new Float64Array(numVertices);
      for (let u = 0; u < numVertices; u++) {
        for (let v = 0; v < numVertices; v++) {
          nextDist[v] += stationaryDist[u] * transitionMatrix[u][v];
        }
      }
      for (let v = 0; v < numVertices; v++) {
        nextDist[v] = (1 - diffusionAlpha) / numVertices + diffusionAlpha * nextDist[v];
      }
      stationaryDist = nextDist;
    }

    const vertexCentralities = {};
    vertices.forEach((v, idx) => {
      vertexCentralities[v] = parseFloat(stationaryDist[idx].toFixed(4));
    });

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const hypergraphSentence = `Hypergraph Topology & Persistent Homology: Analyzed ${numVertices} vertices across ${numHyperedges} hyperedges, extracting ${persistencePairs.length} barcode pairs and ${topologicalVoids.length} persistent topological voids (Lifespan >= ${voidThreshold}).`;

    if (options.graph || this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        hypergraphSentence,
        options.graph || this.agent.graph,
        { blf: 0.94, hypergraphTopology: true }
      );
    }

    const explanation = `Hypergraph Persistent Homology (Zhou 2006, Edelsbrunner 2010): Analyzed ${numVertices} vertices and ${numHyperedges} hyperedges in ${executionTimeMs.toFixed(2)}ms. Extracted ${persistencePairs.length} persistent homology barcode pairs. Detected ${topologicalVoids.length} persistent 1-dimensional topological cavity/knowledge void(s) with lifespan >= ${voidThreshold}. Current beta_0=${bettiCurve[0]?.beta0} -> ${bettiCurve[bettiCurve.length - 1]?.beta0}, beta_1=${bettiCurve[bettiCurve.length - 1]?.beta1}.`;

    return {
      success: true,
      numVertices,
      numHyperedges,
      persistencePairs,
      bettiCurve,
      topologicalVoids,
      hasTopologicalVoids: topologicalVoids.length > 0,
      vertexCentralities,
      executionTimeMs,
      explanation,
      hypergraphSentence
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
