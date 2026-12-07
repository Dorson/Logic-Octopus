import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../utils.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";

/**
 * BitwiseInformationBottleneck
 * Tishby's Information Bottleneck Principle: min_{p(z|x)} I(X; Z) - β * I(Y; Z)
 * Implemented for Hyperdimensional Bitwise Representations via iterative Blahut-Arimoto rate-distortion
 * self-consistent equations and exact binary Shannon Mutual Information evaluation.
 */
export class BitwiseInformationBottleneck {
  /**
   * @param {number} beta Trade-off parameter balancing compression I(X;Z) vs predictive fidelity I(Y;Z) (default 1.5)
   */
  constructor(beta = 1.5) {
    this.beta = beta;
    this.compressionStats = { compressedTotal: 0, noiseRemovedBits: 0, avgMutualInfo: 0 };
  }

  /**
   * Computes empirical binary Shannon Entropy H(S) of an SDR bit-pattern.
   * @param {Uint32Array} bitset
   * @returns {number} Entropy in bits [0.0 - 1.0]
   */
  static binaryEntropy(bitset) {
    const k = Bitwise.popcount(bitset);
    const p = k / 256.0;
    if (p <= 0 || p >= 1) return 0;
    return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  }

  /**
   * Computes empirical Mutual Information I(A; B) = H(A) + H(B) - H(A, B) between two 256-bit SDRs.
   * @param {Uint32Array} a
   * @param {Uint32Array} b
   * @returns {number} Mutual Information in bits
   */
  static mutualInformation(a, b) {
    const kA = Bitwise.popcount(a);
    const kB = Bitwise.popcount(b);
    const kAB = Bitwise.popcountAnd(a, b); // joint active bits

    const pA1 = kA / 256.0;
    const pB1 = kB / 256.0;
    const p11 = kAB / 256.0;
    const p10 = pA1 - p11;
    const p01 = pB1 - p11;
    const p00 = 1.0 - (p11 + p10 + p01);

    let mi = 0;
    const eps = 1e-9;
    const addMI = (pXY, pX, pY) => {
      if (pXY > eps && pX > eps && pY > eps) {
        mi += pXY * Math.log2(pXY / (pX * pY));
      }
    };

    addMI(p11, pA1, pB1);
    addMI(p10, pA1, 1 - pB1);
    addMI(p01, 1 - pA1, pB1);
    addMI(p00, 1 - pA1, 1 - pB1);

    return Math.max(0, mi);
  }

  /**
   * Compresses observation state X given target goal Y to produce optimal latent code Z.
   * Maximizes Mutual Info I(Y; Z) while minimizing compression cost I(X; Z)
   * using iterative Blahut-Arimoto rate-distortion self-consistent updates.
   * @param {SDR} observationX Raw high-dimensional observation SDR
   * @param {SDR} goalTargetY Target task goal or predictive target SDR
   * @param {number} maxSparsity Target active bits in latent code Z (default 32)
   * @param {Object} [graph] Optional graph for memory crystallization
   * @returns {{ latentZ: SDR, compressionRatio: number, mutualInfoScore: number, rateDistortionLoss: number, ibSentence: string }}
   */
  compressToBottleneck(observationX, goalTargetY, maxSparsity = 32, graph = null) {
    if (!observationX || !goalTargetY) {
      return { latentZ: SDR.acquire(), compressionRatio: 1.0, mutualInfoScore: 0, rateDistortionLoss: 0, ibSentence: "" };
    }

    const latentZ = SDR.acquire();
    const xb = observationX.b;
    const yb = goalTargetY.b;
    const zb = latentZ.b;

    // Collect all active candidate bits from observation X via word-level ctz32 traversal
    const candidateIndices = [];
    for (let w = 0; w < 8; w++) {
      let word = xb[w];
      const wOffset = w << 5;
      while (word !== 0) {
        const bit = Sys.ctz32(word);
        candidateIndices.push(wOffset + bit);
        word = (word & (word - 1)) >>> 0;
      }
    }

    const M = candidateIndices.length;
    if (M === 0) {
      return {
        latentZ,
        compressionRatio: 0,
        mutualInfoScore: 0,
        rateDistortionLoss: 0,
      };
    }

    // Compute baseline target density and per-bit target relevance
    const targetDensity = Bitwise.popcount(yb) / 256.0;
    const relevance = new Float32Array(M);

    for (let m = 0; m < M; m++) {
      const pos = candidateIndices[m];
      const wordIdx = pos >> 5;
      const bitIdx = pos & 31;
      const bitY = (yb[wordIdx] >>> bitIdx) & 1;

      // Local structural support from adjacent target positions in cyclic topology
      const prevPos = (pos + 255) % 256;
      const nextPos = (pos + 1) % 256;
      const prevY = (yb[prevPos >> 5] >>> (prevPos & 31)) & 1;
      const nextY = (yb[nextPos >> 5] >>> (nextPos & 31)) & 1;

      // Log-likelihood ratio / KL divergence contribution of this bit
      const localContext = (bitY * 2.2) + ((prevY + nextY) * 0.4);
      relevance[m] = localContext - (targetDensity * 0.5);
    }

    // Iterative Blahut-Arimoto Rate-Distortion Algorithm:
    // q(z|x) ∝ p(z) * exp(-β * D_KL(p(Y|x) || p(Y|z)))
    const qProb = new Float32Array(M);
    // Initialize conditional probability q(z_i = 1 | x_i = 1)
    for (let m = 0; m < M; m++) {
      const initialLogit = this.beta * relevance[m] - (1.0 / (this.beta + 0.1));
      qProb[m] = 1.0 / (1.0 + Math.exp(-initialLogit));
    }

    const numIterations = 4;
    const eps = 1e-7;

    for (let iter = 0; iter < numIterations; iter++) {
      // Step 1: Compute marginal bottleneck activation probability p(Z = 1)
      let sumQ = 0;
      for (let m = 0; m < M; m++) sumQ += qProb[m];
      const pZ = Math.max(eps, Math.min(1 - eps, sumQ / M));

      // Step 2: Update conditional target expectation p(Y = 1 | Z = 1)
      let sumTargetWeighted = 0;
      for (let m = 0; m < M; m++) {
        const pos = candidateIndices[m];
        const bitY = (yb[pos >> 5] >>> (pos & 31)) & 1;
        sumTargetWeighted += bitY * qProb[m];
      }
      const pYgivenZ = Math.max(eps, Math.min(1 - eps, sumTargetWeighted / (sumQ + eps)));

      // Step 3: Compute Kullback-Leibler rate-distortion divergence & update logits
      for (let m = 0; m < M; m++) {
        const pos = candidateIndices[m];
        const bitY = (yb[pos >> 5] >>> (pos & 31)) & 1;

        // Binary KL divergence between p(Y | x_m) and p(Y | Z)
        let dKL = 0;
        if (bitY === 1) {
          dKL = Math.log2((1.0) / pYgivenZ);
        } else {
          dKL = Math.log2((1.0) / (1.0 - pYgivenZ));
        }

        const logPrior = Math.log2(pZ / (1.0 - pZ));
        const logit = this.beta * relevance[m] - this.beta * (dKL * 0.5) + logPrior;
        // Relaxation update with damped inertia
        const newProb = 1.0 / (1.0 + Math.exp(-logit));
        qProb[m] = 0.6 * qProb[m] + 0.4 * newProb;
      }
    }

    // Top-K Selection with Minimum Redundancy Lateral Word Dispersion (Zero Allocation)
    const candOrder = new Int32Array(M);
    for (let m = 0; m < M; m++) candOrder[m] = m;
    candOrder.sort((a, b) => qProb[b] - qProb[a]);

    const maxK = Math.min(maxSparsity, M);
    const maxPerWord = Math.ceil(maxK / 4);
    const wordCounts = new Uint8Array(8);
    const chosen = new Uint8Array(M);
    let selectedCount = 0;

    // Pass 1: Select diverse bits across 32-bit words
    for (let i = 0; i < M && selectedCount < maxK; i++) {
      const m = candOrder[i];
      const pos = candidateIndices[m];
      const wordIdx = pos >> 5;

      if (wordCounts[wordIdx] < maxPerWord) {
        chosen[m] = 1;
        wordCounts[wordIdx]++;
        selectedCount++;
        const p = pos & 31;
        zb[wordIdx] = (zb[wordIdx] | ((1 << p) >>> 0)) >>> 0;
      }
    }

    // Pass 2: Fill remaining slots up to maxK from highest probability candidates
    for (let i = 0; i < M && selectedCount < maxK; i++) {
      const m = candOrder[i];
      if (chosen[m] === 0) {
        chosen[m] = 1;
        selectedCount++;
        const pos = candidateIndices[m];
        const wordIdx = pos >> 5;
        const p = pos & 31;
        zb[wordIdx] = (zb[wordIdx] | ((1 << p) >>> 0)) >>> 0;
      }
    }

    // Measure exact Shannon Mutual Information quantities
    const mi_YZ = BitwiseInformationBottleneck.mutualInformation(yb, zb);
    const mi_XZ = BitwiseInformationBottleneck.mutualInformation(xb, zb);
    const ibLoss = mi_XZ - this.beta * mi_YZ;

    const xBits = Bitwise.popcount(xb);
    const zBits = selectedCount;
    const compressionRatio = xBits > 0 ? (xBits - zBits) / xBits : 0;
    const noiseRemoved = Math.max(0, xBits - zBits);

    this.compressionStats.compressedTotal++;
    this.compressionStats.noiseRemovedBits += noiseRemoved;
    this.compressionStats.avgMutualInfo = 
      (this.compressionStats.avgMutualInfo * 0.9) + (mi_YZ * 0.1);

    const ibSentence = `Information Bottleneck (beta=${this.beta.toFixed(2)}): Compressed observation X (${xBits} bits) to latent code Z (${zBits} bits) retaining I(Y;Z)=${mi_YZ.toFixed(3)} bits predictive info with ${Math.round(compressionRatio * 100)}% noise reduction.`;

    bus.emit("SYS_LOG", {
      type: "BOTTLENECK",
      msg: ibSentence,
    });

    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        ibSentence,
        graph,
        { blf: 0.93, informationBottleneck: true }
      );
    }

    return {
      latentZ,
      compressionRatio,
      mutualInfoScore: mi_YZ,
      rateDistortionLoss: ibLoss,
      ibSentence,
    };
  }

  /**
   * Dynamic Beta Tuning:
   * Adjusts beta based on environmental cognitive stress, energy budgets, and Pareto curvature.
   * High stress/low energy -> Higher beta (stricter compression).
   * Low stress/high energy -> Lower beta (higher fidelity exploratory mode).
   */
  adaptBeta(energyLevel, stressMetric) {
    const energy = Sys.clamp(energyLevel, 0.0, 1.0);
    const stress = Sys.clamp(stressMetric, 0.0, 1.0);

    // Continuous Pareto rate-distortion trade-off response:
    const dynamicBeta = 1.5 + (1.2 * stress) - (0.9 * energy);
    this.beta = Sys.clamp(dynamicBeta, 0.6, 3.0);
  }

  /**
   * Deterministic Information Bottleneck (DIB - Strouse & Schwab 2017):
   * Enforces hard deterministic quantization (q(z|x) in {0, 1}) to minimize H(Z) - beta * I(Y; Z).
   * Eliminates stochastic cluster noise while maximizing predictive information retention.
   * @param {SDR} observationX
   * @param {SDR} goalTargetY
   * @param {number} maxSparsity Target active bit capacity
   * @returns {{ latentZ: SDR, compressionRatio: number, mutualInfoScore: number, entropyH: number, dibLoss: number }}
   */
  deterministicCompress(observationX, goalTargetY, maxSparsity = 32) {
    if (!observationX || !goalTargetY) {
      return { latentZ: SDR.acquire(), compressionRatio: 1.0, mutualInfoScore: 0, entropyH: 0, dibLoss: 0 };
    }

    const latentZ = SDR.acquire();
    const xb = observationX.b;
    const yb = goalTargetY.b;
    const zb = latentZ.b;

    // Rank observation bits by individual deterministic mutual information gain with Y
    const scoredBits = [];
    for (let i = 0; i < 256; i++) {
      const w = i >> 5;
      const p = i & 31;
      const bitActiveInX = (xb[w] >>> p) & 1;
      if (bitActiveInX) {
        const bitActiveInY = (yb[w] >>> p) & 1;
        // Deterministic relevance metric: alignment with target minus entropy penalty
        const relevance = bitActiveInY ? 1.0 : 0.05;
        scoredBits.push({ pos: i, relevance });
      }
    }

    // Hard deterministic greedy selection
    scoredBits.sort((a, b) => b.relevance - a.relevance);
    const k = Math.min(maxSparsity, scoredBits.length);

    for (let i = 0; i < k; i++) {
      const pos = scoredBits[i].pos;
      const w = pos >> 5;
      const p = pos & 31;
      zb[w] = (zb[w] | ((1 << p) >>> 0)) >>> 0;
    }

    const mi_YZ = BitwiseInformationBottleneck.mutualInformation(yb, zb);
    const entropyH = BitwiseInformationBottleneck.binaryEntropy(zb);
    const dibLoss = entropyH - this.beta * mi_YZ;

    const xBits = Bitwise.popcount(xb);
    const zBits = k;
    const compressionRatio = xBits > 0 ? (xBits - zBits) / xBits : 0;

    return {
      latentZ,
      compressionRatio,
      mutualInfoScore: mi_YZ,
      entropyH,
      dibLoss
    };
  }

  /**
   * Traces the exact Information Bottleneck (IB) Pareto Curve across varying beta parameters:
   * Maps Rate R(beta) = I(X; Z) against Information I_Y(beta) = I(Y; Z).
   * Identifies the optimal knee operating point and critical phase-transition bifurcation threshold.
   * @param {SDR} observationX
   * @param {SDR} goalTargetY
   * @param {number} [betaSteps=6]
   * @returns {{ curve: Array<{ beta: number, rateIXZ: number, infoIYZ: number, loss: number }>, optimalOperatingPoint: Object, criticalBeta: number }}
   */
  computeInformationBottleneckCurve(observationX, goalTargetY, betaSteps = 6) {
    if (!observationX || !goalTargetY) {
      return { curve: [], optimalOperatingPoint: null, criticalBeta: 1.0 };
    }

    const curve = [];
    const minBeta = 0.5;
    const maxBeta = 3.5;
    const step = (maxBeta - minBeta) / Math.max(1, betaSteps - 1);

    const originalBeta = this.beta;
    let bestEfficiency = -Infinity;
    let optimalPoint = null;
    let criticalBeta = 1.0;

    for (let s = 0; s < betaSteps; s++) {
      const b = minBeta + s * step;
      this.beta = b;

      const res = this.compressToBottleneck(observationX, goalTargetY, 32);
      const rateIXZ = BitwiseInformationBottleneck.mutualInformation(observationX.b, res.latentZ.b);
      const infoIYZ = res.mutualInfoScore;
      const loss = rateIXZ - b * infoIYZ;

      const point = {
        beta: b,
        rateIXZ,
        infoIYZ,
        loss,
        compressionRatio: res.compressionRatio
      };
      curve.push(point);

      // Efficiency: Information captured per unit compression cost
      const efficiency = infoIYZ / Math.max(1e-4, rateIXZ);
      if (efficiency > bestEfficiency) {
        bestEfficiency = efficiency;
        optimalPoint = point;
        criticalBeta = b;
      }

      SDR.release(res.latentZ);
    }

    this.beta = originalBeta;

    return {
      curve,
      optimalOperatingPoint: optimalPoint || curve[0],
      criticalBeta
    };
  }

  /**
   * Agglomerative Information Bottleneck (aIB) Clustering (Slonim & Tishby 2000):
   * Bottom-up hierarchical semantic clustering that iteratively merges clusters minimizing mutual information loss:
   * ΔL_IB(c_i, c_j) = (p(c_i) + p(c_j)) * JS_π(p(Y|c_i), p(Y|c_j))
   * Preserves maximum predictive relevance regarding target outcomes while compressing raw observation space.
   * @param {Array<{ id: string, sdr: SDR, targetSDR: SDR }>} samples Input data items
   * @param {number} [targetClusters=2] Desired number of compressed macro-clusters
   * @returns {{ clusters: Array<{ id: string, memberIds: string[], clusterSDR: SDR, pC: number, infoScore: number }>, totalMergedLoss: number, iterations: number }}
   */
  agglomerativeInformationBottleneck(samples = [], targetClusters = 2) {
    if (!Array.isArray(samples) || samples.length === 0) {
      return { clusters: [], totalMergedLoss: 0, iterations: 0 };
    }

    const N = samples.length;
    if (N <= targetClusters) {
      return {
        clusters: samples.map((s, idx) => ({
          id: `cluster_${idx}`,
          memberIds: [s.id || `item_${idx}`],
          clusterSDR: s.sdr ? s.sdr.clone() : SDR.acquire(),
          pC: 1.0 / N,
          infoScore: s.sdr && s.targetSDR ? BitwiseInformationBottleneck.mutualInformation(s.sdr.b, s.targetSDR.b) : 0
        })),
        totalMergedLoss: 0,
        iterations: 0
      };
    }

    // 1. Initialize singleton clusters
    let clusters = samples.map((s, idx) => {
      const pY = new Float32Array(256);
      if (s.targetSDR && s.targetSDR.b) {
        for (let i = 0; i < 256; i++) {
          pY[i] = ((s.targetSDR.b[i >> 5] >>> (i & 31)) & 1);
        }
      }
      return {
        id: `c_${idx}`,
        memberIds: [s.id || `item_${idx}`],
        sdr: s.sdr ? s.sdr.clone() : SDR.acquire(),
        targetSDR: s.targetSDR ? s.targetSDR.clone() : SDR.acquire(),
        pC: 1.0 / N,
        pY
      };
    });

    // Helper: Jensen-Shannon divergence JS_pi(P1, P2)
    const computeJSDivergence = (c1, c2) => {
      const pi1 = c1.pC / (c1.pC + c2.pC);
      const pi2 = c2.pC / (c1.pC + c2.pC);

      let js = 0;
      for (let i = 0; i < 256; i++) {
        const p1 = Math.max(1e-6, c1.pY[i]);
        const p2 = Math.max(1e-6, c2.pY[i]);
        const pBar = pi1 * p1 + pi2 * p2;

        const kl1 = p1 * Math.log2(p1 / pBar);
        const kl2 = p2 * Math.log2(p2 / pBar);
        js += pi1 * kl1 + pi2 * kl2;
      }
      return Math.max(0, js / 256.0);
    };

    let totalMergedLoss = 0;
    let iter = 0;

    // 2. Iterative greedy merge loop
    while (clusters.length > targetClusters) {
      let minDeltaL = Infinity;
      let bestPair = [-1, -1];

      for (let i = 0; i < clusters.length; i++) {
        for (let j = i + 1; j < clusters.length; j++) {
          const c1 = clusters[i];
          const c2 = clusters[j];
          const js = computeJSDivergence(c1, c2);
          const deltaL = (c1.pC + c2.pC) * js;

          if (deltaL < minDeltaL) {
            minDeltaL = deltaL;
            bestPair = [i, j];
          }
        }
      }

      if (bestPair[0] === -1) break;

      const [i, j] = bestPair;
      const c1 = clusters[i];
      const c2 = clusters[j];

      // Merge c1 and c2 into new cluster
      const mergedPC = c1.pC + c2.pC;
      const mergedPY = new Float32Array(256);
      for (let k = 0; k < 256; k++) {
        mergedPY[k] = (c1.pC * c1.pY[k] + c2.pC * c2.pY[k]) / mergedPC;
      }

      const mergedSDR = SDR.bundle([c1.sdr, c2.sdr]);
      const mergedTargetSDR = SDR.bundle([c1.targetSDR, c2.targetSDR]);

      const mergedCluster = {
        id: `c_merged_${iter}`,
        memberIds: [...c1.memberIds, ...c2.memberIds],
        sdr: mergedSDR,
        targetSDR: mergedTargetSDR,
        pC: mergedPC,
        pY: mergedPY
      };

      // Clean up old SDRs
      SDR.release(c1.sdr);
      SDR.release(c1.targetSDR);
      SDR.release(c2.sdr);
      SDR.release(c2.targetSDR);

      totalMergedLoss += minDeltaL;

      // Remove j first (larger index), then i
      clusters.splice(j, 1);
      clusters.splice(i, 1);
      clusters.push(mergedCluster);
      iter++;
    }

    // 3. Format result
    const resultClusters = clusters.map(c => {
      const infoScore = BitwiseInformationBottleneck.mutualInformation(c.sdr.b, c.targetSDR.b);
      return {
        id: c.id,
        memberIds: c.memberIds,
        clusterSDR: c.sdr,
        pC: c.pC,
        infoScore
      };
    });

    // Release temporary targetSDRs in remaining clusters
    for (const c of clusters) {
      if (c.targetSDR) SDR.release(c.targetSDR);
    }

    return {
      clusters: resultClusters,
      totalMergedLoss,
      iterations: iter
    };
  }

  /**
   * Deterministic Annealing Information Bottleneck (DA-IB, Rose 1998 / Tishby & Slonim 2000):
   * Discovers optimal bottleneck codebook representations T by annealing the inverse temperature beta,
   * iteratively solving the self-consistent Blahut-Arimoto equations:
   * 1. p(t|x) = (p(t) / Z(x, beta)) * exp( -beta * D_KL( p(y|x) || p(y|t) ) )
   * 2. p(t) = sum_x p(x) * p(t|x)
   * 3. p(y|t) = (1 / p(t)) * sum_x p(x) * p(t|x) * p(y|x)
   * Computes the exact rate-distortion Information Curve I(X; T) vs I(T; Y).
   * @param {Array<Object>} inputPatterns Array of { id: string, sdr: SDR, prior?: number }
   * @param {Array<SDR>} targetPatterns Array of target SDR concepts Y
   * @param {Object} [options]
   * @returns {{ codebook: Array<Object>, informationCurve: Array<Object>, finalBeta: number, converged: boolean }}
   */
  computeDeterministicAnnealingIB(inputPatterns, targetPatterns, options = {}) {
    if (!Array.isArray(inputPatterns) || inputPatterns.length === 0 || !Array.isArray(targetPatterns) || targetPatterns.length === 0) {
      return { codebook: [], informationCurve: [], finalBeta: 0, converged: false };
    }

    const N = inputPatterns.length;
    const M = targetPatterns.length;
    const K = Math.min(Math.max(2, options.numClusters || 3), N);
    const betaStart = options.betaStart || 0.5;
    const betaEnd = options.betaEnd || 8.0;
    const annealingRate = options.annealingRate || 1.35;
    const maxBAIterations = options.maxBAIterations || 25;
    const tol = options.tol || 1e-4;

    // 1. Empirical priors p(x)
    const pX = new Float64Array(N);
    let sumP = 0;
    for (let i = 0; i < N; i++) {
      pX[i] = inputPatterns[i].prior !== undefined ? Math.max(1e-4, inputPatterns[i].prior) : 1.0;
      sumP += pX[i];
    }
    for (let i = 0; i < N; i++) pX[i] /= sumP;

    // 2. Conditional distributions p(y|x) via SDR overlap
    const pYgivenX = Array.from({ length: N }, () => new Float64Array(M));
    const pY = new Float64Array(M);

    for (let i = 0; i < N; i++) {
      const xSDR = inputPatterns[i].sdr;
      let rowSum = 0;
      for (let j = 0; j < M; j++) {
        const ySDR = targetPatterns[j];
        const overlap = Bitwise.popcountAnd(xSDR.b, ySDR.b);
        const norm = Math.max(1, Bitwise.popcount(ySDR.b));
        const val = Math.max(1e-6, overlap / norm);
        pYgivenX[i][j] = val;
        rowSum += val;
      }
      for (let j = 0; j < M; j++) {
        pYgivenX[i][j] /= rowSum;
        pY[j] += pX[i] * pYgivenX[i][j];
      }
    }

    // 3. Initialize Bottleneck soft assignments p(t|x), priors p(t), and p(y|t)
    const pTgivenX = Array.from({ length: N }, () => new Float64Array(K));
    const pT = new Float64Array(K).fill(1.0 / K);
    const pYgivenT = Array.from({ length: K }, () => new Float64Array(M));

    for (let k = 0; k < K; k++) {
      for (let j = 0; j < M; j++) {
        // Perturb baseline p(y) slightly per cluster
        const perturbation = 0.05 * Math.sin((k + 1) * (j + 1));
        pYgivenT[k][j] = Math.max(1e-6, pY[j] + perturbation);
      }
      let rowSum = 0;
      for (let j = 0; j < M; j++) rowSum += pYgivenT[k][j];
      for (let j = 0; j < M; j++) pYgivenT[k][j] /= rowSum;
    }

    const informationCurve = [];
    let currentBeta = betaStart;
    let overallConverged = false;

    // 4. Deterministic Annealing Loop
    while (currentBeta <= betaEnd * 1.01) {
      let baIter = 0;
      let maxDelta = 1.0;

      while (baIter < maxBAIterations && maxDelta > tol) {
        baIter++;
        maxDelta = 0;

        // Step A: Update p(t|x) = (p(t) / Z(x, beta)) * exp( -beta * D_KL( p(y|x) || p(y|t) ) )
        for (let i = 0; i < N; i++) {
          const logTerms = new Float64Array(K);
          let maxLog = -Infinity;

          for (let k = 0; k < K; k++) {
            // Compute D_KL( p(y|x_i) || p(y|t_k) )
            let dKL = 0;
            for (let j = 0; j < M; j++) {
              const pyx = pYgivenX[i][j];
              const pyt = pYgivenT[k][j];
              if (pyx > 1e-9 && pyt > 1e-9) {
                dKL += pyx * Math.log(pyx / pyt);
              }
            }
            logTerms[k] = Math.log(Math.max(1e-8, pT[k])) - (currentBeta * dKL);
            if (logTerms[k] > maxLog) maxLog = logTerms[k];
          }

          let zSum = 0;
          for (let k = 0; k < K; k++) {
            pTgivenX[i][k] = Math.exp(logTerms[k] - maxLog);
            zSum += pTgivenX[i][k];
          }
          for (let k = 0; k < K; k++) {
            pTgivenX[i][k] /= zSum;
          }
        }

        // Step B: Update p(t) = sum_x p(x) * p(t|x)
        const nextPT = new Float64Array(K);
        for (let k = 0; k < K; k++) {
          let sum = 0;
          for (let i = 0; i < N; i++) {
            sum += pX[i] * pTgivenX[i][k];
          }
          nextPT[k] = Math.max(1e-8, sum);
        }
        let totalPT = 0;
        for (let k = 0; k < K; k++) totalPT += nextPT[k];
        for (let k = 0; k < K; k++) {
          nextPT[k] /= totalPT;
          const delta = Math.abs(nextPT[k] - pT[k]);
          if (delta > maxDelta) maxDelta = delta;
          pT[k] = nextPT[k];
        }

        // Step C: Update p(y|t) = (1 / p(t)) * sum_x p(x) * p(t|x) * p(y|x)
        for (let k = 0; k < K; k++) {
          const denom = Math.max(1e-8, pT[k]);
          for (let j = 0; j < M; j++) {
            let sum = 0;
            for (let i = 0; i < N; i++) {
              sum += pX[i] * pTgivenX[i][k] * pYgivenX[i][j];
            }
            const nextPYT = Math.max(1e-6, sum / denom);
            pYgivenT[k][j] = nextPYT;
          }
          let normJ = 0;
          for (let j = 0; j < M; j++) normJ += pYgivenT[k][j];
          for (let j = 0; j < M; j++) pYgivenT[k][j] /= normJ;
        }
      }

      // Compute I(X; T) and I(T; Y)
      let iXT = 0;
      for (let i = 0; i < N; i++) {
        for (let k = 0; k < K; k++) {
          const pxt = pX[i] * pTgivenX[i][k];
          if (pxt > 1e-9 && pT[k] > 1e-9) {
            iXT += pxt * Math.log2(pTgivenX[i][k] / pT[k]);
          }
        }
      }

      let iTY = 0;
      for (let k = 0; k < K; k++) {
        for (let j = 0; j < M; j++) {
          const pty = pT[k] * pYgivenT[k][j];
          if (pty > 1e-9 && pY[j] > 1e-9) {
            iTY += pty * Math.log2(pYgivenT[k][j] / pY[j]);
          }
        }
      }

      const lagrangian = iXT - (currentBeta * iTY);
      informationCurve.push({
        beta: currentBeta,
        iXT: Math.max(0, iXT),
        iTY: Math.max(0, iTY),
        lagrangian,
        baIterations: baIter
      });

      if (currentBeta >= betaEnd) {
        overallConverged = true;
        break;
      }

      currentBeta = Math.min(betaEnd, currentBeta * annealingRate);
    }

    // 5. Assemble Codebook with Hard Assignment & Bundled Centroid SDRs
    const codebook = [];
    for (let k = 0; k < K; k++) {
      const assignedInputs = [];
      const assignedSDRs = [];

      for (let i = 0; i < N; i++) {
        // Find argmax cluster for input i
        let bestK = 0;
        let maxProb = -1;
        for (let c = 0; c < K; c++) {
          if (pTgivenX[i][c] > maxProb) {
            maxProb = pTgivenX[i][c];
            bestK = c;
          }
        }
        if (bestK === k) {
          assignedInputs.push({ id: inputPatterns[i].id, membership: pTgivenX[i][k] });
          assignedSDRs.push(inputPatterns[i].sdr);
        }
      }

      const centroidSDR = assignedSDRs.length > 0 ? SDR.bundle(assignedSDRs, 0.35) : SDR.acquire();

      codebook.push({
        clusterId: `t_${k}`,
        pT: pT[k],
        assignedCount: assignedInputs.length,
        assignedInputs,
        centroidSDR,
        pYgivenT: Array.from(pYgivenT[k])
      });
    }

    return {
      codebook,
      informationCurve,
      finalBeta: currentBeta,
      converged: overallConverged
    };
  }
}



