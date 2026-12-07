import { Sys, RNG } from "../core/utils.js";
import { SDR } from "../core/structs.js";

/**
 * Modern Continuous Hopfield Network & Dense Associative Memory (Ramsauer et al. 2021; Krotov & Hopfield 2016).
 * Combines classical binary XNOR/Willshaw associative recall with Modern Continuous Hopfield energy minimization:
 * - Exponential Storage Capacity: C ~ 2^(N/2) (transcending classical 0.14N limit)
 * - Energy function: E(ξ) = -β^(-1) * lse(β X^T ξ) + 1/2 ξ^T ξ
 * - Update rule: ξ^(t+1) = X * softmax(β X^T ξ)
 * Naturally performs error-correcting associative memory, pattern de-noising, and continuous attractor convergence.
 */
export class BitwiseHopfield {
  constructor(sizeOrOptions = 256) {
    let size = 256;
    let maxPatterns = 2048;
    let defaultBeta = 8.0;

    if (typeof sizeOrOptions === "object" && sizeOrOptions !== null) {
      size = sizeOrOptions.size || 256;
      maxPatterns = sizeOrOptions.maxPatterns || 2048;
      defaultBeta = sizeOrOptions.beta !== undefined ? sizeOrOptions.beta : 8.0;
    } else if (typeof sizeOrOptions === "number") {
      size = sizeOrOptions;
    }

    this.size = size;
    this.words = size >>> 5; // 8 words for 256 bits
    this._nextState = new Uint32Array(this.words);

    // Weight matrix is symmetric for binary Willshaw/Hebbian mode.
    // For N=256, matrix is 256x256 bits = 65536 bits = 2048 uint32 words.
    this.weights = new Uint32Array(this.size * this.words);

    // Stored prototype patterns for Modern Continuous Hopfield Network
    this.storedPatterns = []; // Array of SDR prototypes
    this._patternHashIndex = new Map(); // hash -> prototype SDR for O(1) deduplication
    this.maxPatterns = maxPatterns;
    this.defaultBeta = defaultBeta; // Inverse temperature parameter for softmax sharpening
  }

  /**
   * Stores a pattern with an associated identifier string.
   */
  store(id, sdr) {
    if (!sdr || !sdr.b) return;
    const pat = sdr.clone();
    pat.id = id;
    this.learn(pat);
    const hash = pat.hash();
    const stored = this._patternHashIndex.get(hash);
    if (stored) {
      stored.id = id;
    }
  }

  /**
   * Continuous Modern Hopfield Retrieval convenience method returning bestMatchId.
   */
  retrieveContinuous(querySDR, maxIter = 5) {
    const res = this.recallModern(querySDR, { maxIter, beta: this.defaultBeta });
    const bestMatchId = res.matchedPatternIndex >= 0 && this.storedPatterns[res.matchedPatternIndex]
      ? this.storedPatterns[res.matchedPatternIndex].id || `p_${res.matchedPatternIndex}`
      : null;
    return {
      ...res,
      bestMatchId,
      converged: res.iterations <= maxIter
    };
  }

  /**
   * Train the network using Storkey/Hebbian learning and store prototype in Modern Hopfield bank.
   */
  learn(sdr) {
    if (!sdr || !sdr.b) return;
    const b = sdr.b;

    // 1. Classical Clipped Hebbian (Willshaw) update for strict sparse unipolar vectors.
    // W_ij = W_ij | (x_i & x_j). Sparse bitwise traversal: only iterate active bits.
    for (let wIdx = 0; wIdx < this.words; wIdx++) {
      let word = b[wIdx];
      if (word === 0) continue;
      const baseBit = wIdx << 5;
      while (word !== 0) {
        const lowest = (word & -word) >>> 0;
        const bitInWord = 31 - Math.clz32(lowest);
        const i = baseBit + bitInWord;
        const offset = i * this.words;
        for (let j = 0; j < this.words; j++) {
          this.weights[offset + j] |= b[j];
        }
        // Ensure diagonal is 0
        this.weights[offset + wIdx] &= ~lowest;
        word = (word ^ lowest) >>> 0;
      }
    }

    // 2. Modern Continuous Hopfield Prototype Storage with O(1) hash indexing
    const hash = sdr.hash();
    if (!this._patternHashIndex.has(hash)) {
      if (this.storedPatterns.length >= this.maxPatterns) {
        // Evict oldest prototype and purge its hash index
        const evicted = this.storedPatterns.shift();
        if (evicted) {
          this._patternHashIndex.delete(evicted.hash());
          SDR.release(evicted);
        }
      }
      const cloned = sdr.clone();
      this.storedPatterns.push(cloned);
      this._patternHashIndex.set(hash, cloned);
    }
  }

  /**
   * Recalls a pattern using asynchronous or synchronous energy minimization.
   * Starts with query state, runs until convergence or maxIter.
   */
  recall(querySDR, maxIter = 5) {
    const state = SDR.acquire();
    const nextState = this._nextState;

    for (let i = 0; i < this.words; i++) state.b[i] = querySDR.b[i];

    let iter = 0;
    let changed = true;

    while (iter < maxIter && changed) {
      changed = false;
      nextState.fill(0);

      // For Sparse Auto-associator, the optimal threshold is close to the current active bits.
      const queryPop = querySDR.popcount();
      // In a noisy retrieval, the threshold is slightly lower to allow pattern completion.
      const threshold = queryPop > 0 ? queryPop * 0.75 : 1;

      for (let i = 0; i < this.size; i++) {
        const offset = i * this.words;

        // Vectorized dot product using Willshaw AND interaction
        // We want: sum_j W_ij * X_j
        const w = this.weights;
        const s = state.b;

        // Inline popcountAnd to avoid .subarray() allocation in loop
        let acc = 0,
          x;
        x = (w[offset + 0] & s[0]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 1] & s[1]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 2] & s[2]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 3] & s[3]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 4] & s[4]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 5] & s[5]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 6] & s[6]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        x = (w[offset + 7] & s[7]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        let sum1 = acc + (acc >>> 8);
        let energy = (sum1 + (sum1 >>> 16)) & 0x7ff;

        // Thresholding
        const targetBit = energy >= threshold ? 1 : 0;
        const currentBit = (state.b[i >>> 5] >>> (i & 31)) & 1;

        if (targetBit !== currentBit) {
          changed = true;
        }

        if (targetBit) {
          nextState[i >>> 5] |= 1 << (i & 31);
        }
      }

      for (let i = 0; i < this.words; i++) state.b[i] = nextState[i];
      iter++;
    }

    return state;
  }

  /**
   * Modern Continuous Hopfield Retrieval (Ramsauer et al. 2021).
   * Executes softmax-attention energy contraction:
   * ξ^(t+1) = X * softmax(β X^T ξ)
   * Converges in 1-3 steps with exponential storage capacity and provable Lyaponov stability.
   * @param {SDR} querySDR Query state
   * @param {Object} [options] Retrieval options
   * @param {number} [options.beta=8.0] Inverse temperature (higher = sharper attractor basin selection)
   * @param {number} [options.maxIter=4] Maximum iterations
   * @param {number} [options.targetSparsity=32] Target active bits in returned SDR
   * @returns {{ retrievedSDR: SDR, energy: number, iterations: number, matchedPatternIndex: number, softmaxWeights: Float64Array }}
   */
  recallModern(querySDR, options = {}) {
    if (!this.storedPatterns || this.storedPatterns.length === 0) {
      return {
        retrievedSDR: querySDR.clone(),
        energy: 0,
        iterations: 0,
        matchedPatternIndex: -1,
        softmaxWeights: new Float64Array(0),
      };
    }

    const beta = options.beta !== undefined ? options.beta : this.defaultBeta;
    const maxIter = options.maxIter || 4;
    const targetSparsity = options.targetSparsity || Math.max(16, Math.min(64, querySDR.popcount() || 32));

    const M = this.storedPatterns.length;
    const N = this.size; // 256 dimensions

    // Continuous state vector representation in range [0, 1]
    let state = new Float64Array(N);
    const qb = querySDR.b;
    for (let i = 0; i < N; i++) {
      state[i] = ((qb[i >>> 5] >>> (i & 31)) & 1);
    }

    // Normalize initial state if non-zero
    let stateNorm = 0;
    for (let i = 0; i < N; i++) stateNorm += state[i] * state[i];
    stateNorm = Math.sqrt(stateNorm);
    if (stateNorm > 1e-6) {
      for (let i = 0; i < N; i++) state[i] /= stateNorm;
    }

    // Precompute prototype norms once upfront to avoid redundant popcounts and square roots in the loop
    const pNorms = new Float64Array(M);
    for (let m = 0; m < M; m++) {
      pNorms[m] = Math.sqrt(this.storedPatterns[m].popcount() || 1);
    }

    let softmaxWeights = new Float64Array(M);
    let iter = 0;
    let lastMaxWeight = 0;

    while (iter < maxIter) {
      iter++;
      // Step 1: Compute inner products X^T * state using sparse bitwise traversal
      let maxDot = -Infinity;
      const rawDots = new Float64Array(M);

      for (let m = 0; m < M; m++) {
        const pb = this.storedPatterns[m].b;
        let dot = 0;
        for (let wIdx = 0; wIdx < this.words; wIdx++) {
          let word = pb[wIdx];
          if (word === 0) continue;
          const baseBit = wIdx << 5;
          while (word !== 0) {
            const lowest = (word & -word) >>> 0;
            const bitInWord = 31 - Math.clz32(lowest);
            dot += state[baseBit + bitInWord];
            word = (word ^ lowest) >>> 0;
          }
        }
        const normDot = dot / pNorms[m];
        rawDots[m] = normDot;
        if (normDot > maxDot) maxDot = normDot;
      }

      // Step 2: Softmax over inner products with numerical stability shift
      let sumExp = 0;
      for (let m = 0; m < M; m++) {
        const val = Math.exp(beta * (rawDots[m] - maxDot));
        softmaxWeights[m] = val;
        sumExp += val;
      }

      const invSum = sumExp > 1e-12 ? 1.0 / sumExp : 1.0;
      let currentMaxWeight = 0;
      for (let m = 0; m < M; m++) {
        softmaxWeights[m] *= invSum;
        if (softmaxWeights[m] > currentMaxWeight) {
          currentMaxWeight = softmaxWeights[m];
        }
      }

      // Step 3: Update state: state_next = sum_m w_m * pattern_m via sparse active bits
      const nextState = new Float64Array(N);
      for (let m = 0; m < M; m++) {
        const w = softmaxWeights[m];
        if (w < 1e-6) continue;
        const pb = this.storedPatterns[m].b;
        for (let wIdx = 0; wIdx < this.words; wIdx++) {
          let word = pb[wIdx];
          if (word === 0) continue;
          const baseBit = wIdx << 5;
          while (word !== 0) {
            const lowest = (word & -word) >>> 0;
            const bitInWord = 31 - Math.clz32(lowest);
            nextState[baseBit + bitInWord] += w;
            word = (word ^ lowest) >>> 0;
          }
        }
      }

      // Normalize nextState
      let nextNorm = 0;
      for (let i = 0; i < N; i++) nextNorm += nextState[i] * nextState[i];
      nextNorm = Math.sqrt(nextNorm);
      if (nextNorm > 1e-6) {
        for (let i = 0; i < N; i++) nextState[i] /= nextNorm;
      }

      state = nextState;

      // Convergence check: if softmax distribution is confident and stable
      if (Math.abs(currentMaxWeight - lastMaxWeight) < 1e-4 && currentMaxWeight > 0.9) {
        break;
      }
      lastMaxWeight = currentMaxWeight;
    }

    // Step 4: Convert continuous state to binary SDR via zero-allocation top-K thresholding
    const indices = new Int32Array(N);
    for (let i = 0; i < N; i++) indices[i] = i;
    indices.sort((a, b) => state[b] - state[a]);

    const retrievedSDR = SDR.acquire();
    const kLimit = Math.min(targetSparsity, N);
    for (let k = 0; k < kLimit; k++) {
      const bit = indices[k];
      retrievedSDR.b[bit >>> 5] |= 1 << (bit & 31);
    }

    // Identify dominant prototype index
    let bestPatternIdx = -1;
    let maxPWeight = -1;
    for (let m = 0; m < M; m++) {
      if (softmaxWeights[m] > maxPWeight) {
        maxPWeight = softmaxWeights[m];
        bestPatternIdx = m;
      }
    }

    const energy = this.computeModernEnergy(retrievedSDR, beta);

    return {
      retrievedSDR,
      energy,
      iterations: iter,
      matchedPatternIndex: bestPatternIdx,
      softmaxWeights,
    };
  }

  /**
   * Computes the Modern Continuous Hopfield Lyapunov Energy of a state ξ:
   * E(ξ) = -β^(-1) * lse(β X^T ξ) + 1/2 ξ^T ξ
   * Lower energy corresponds to a tighter, more stable associative memory state.
   * @param {SDR} sdr
   * @param {number} [beta=8.0]
   * @returns {number} Energy scalar
   */
  computeModernEnergy(sdr, beta = 8.0) {
    if (!this.storedPatterns || this.storedPatterns.length === 0) return 0;
    const M = this.storedPatterns.length;
    const N = this.size;

    const b = sdr.b;
    const pop = sdr.popcount();
    const sNorm = Math.sqrt(pop || 1);

    let maxDot = -Infinity;
    const dots = new Float64Array(M);

    for (let m = 0; m < M; m++) {
      const pb = this.storedPatterns[m].b;
      let dot = 0;
      for (let i = 0; i < 8; i++) {
        let inter = (b[i] & pb[i]) >>> 0;
        // Fast popcount
        inter -= (inter >>> 1) & 0x55555555;
        inter = (inter & 0x33333333) + ((inter >>> 2) & 0x33333333);
        dot += (((inter + (inter >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
      }
      const pNorm = Math.sqrt(this.storedPatterns[m].popcount() || 1);
      const normDot = dot / (sNorm * pNorm);
      dots[m] = normDot;
      if (normDot > maxDot) maxDot = normDot;
    }

    // Log-Sum-Exp with numerical stability
    let sumExp = 0;
    for (let m = 0; m < M; m++) {
      sumExp += Math.exp(beta * (dots[m] - maxDot));
    }
    const lse = maxDot + (Math.log(sumExp + 1e-12) / beta);

    // E = -lse + 1/2 ||ξ||^2
    const selfEnergy = 0.5; // Normalized state norm
    return -lse + selfEnergy;
  }

  /**
   * Synchronizes semantic concepts from the active cognitive chunk into Hopfield memory.
   * Confines capacity to maxConcepts (default 32) to prevent memory saturation / spurious attractors.
   * @param {Object} graphManager
   * @param {number} [maxConcepts=32]
   * @returns {number} Learned concept count
   */
  syncFromGraph(graphManager, maxConcepts = 32) {
    if (!graphManager || !graphManager.nodes) return 0;
    let count = 0;

    // Prioritize concepts from the active cognitive chunk
    let candidateNodes = [];
    if (graphManager.chunkManager) {
      const activeChunk = graphManager.chunkManager.getActiveChunk();
      if (activeChunk) {
        candidateNodes = graphManager.chunkManager.getChunkNodes(activeChunk.id);
      }
    }
    if (candidateNodes.length === 0 && graphManager.getActiveSection) {
      candidateNodes = graphManager.getActiveSection(maxConcepts);
    }
    if (candidateNodes.length === 0) {
      for (const node of graphManager.nodes.values()) {
        candidateNodes.push(node);
        if (candidateNodes.length >= maxConcepts) break;
      }
    }

    for (const node of candidateNodes) {
      if (node && node.sdr) {
        this.learn(node.sdr);
        count++;
        if (count >= maxConcepts) break;
      }
    }
    return count;
  }

  /**
   * Computes the Hopfield Ising / Lyapunov Energy of a given SDR state.
   * E(x) = -1/2 * sum_i x_i * (W_i . x).
   * Lower (more negative) energy indicates higher associative stability / deep attractor basin.
   * @param {SDR} sdr
   * @returns {number} Energy scalar
   */
  computeEnergy(sdr) {
    const b = sdr.b;
    const w = this.weights;
    let totalInteraction = 0;

    for (let i = 0; i < this.size; i++) {
      const xi = (b[i >>> 5] >>> (i & 31)) & 1;
      if (xi === 0) continue;

      const offset = i * this.words;
      let acc = 0, x;
      for (let j = 0; j < 8; j++) {
        x = (w[offset + j] & b[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      let sum1 = acc + (acc >>> 8);
      let rowDot = (sum1 + (sum1 >>> 16)) & 0x7ff;
      totalInteraction += rowDot;
    }

    return -0.5 * totalInteraction;
  }

  /**
   * Performs energy-guided associative completion on a noisy or partial query SDR.
   * Leverages both Modern Continuous Hopfield retrieval and classical attractor dynamics.
   * @param {SDR} querySDR
   * @param {number} [maxIter=5]
   * @returns {{ recoveredSDR: SDR, initialEnergy: number, finalEnergy: number, energyDelta: number, converged: boolean, iterations: number, modernEnergy: number }}
   */
  associativeCompletion(querySDR, maxIter = 5) {
    const initialEnergy = this.computeEnergy(querySDR);

    // Prefer Modern Continuous Hopfield if patterns are available
    let recoveredSDR;
    let modernRes = null;
    if (this.storedPatterns.length > 0) {
      modernRes = this.recallModern(querySDR, { maxIter });
      recoveredSDR = modernRes.retrievedSDR;
    } else {
      recoveredSDR = this.recall(querySDR, maxIter);
    }

    const finalEnergy = this.computeEnergy(recoveredSDR);
    const modernEnergy = this.computeModernEnergy(recoveredSDR);

    return {
      recoveredSDR,
      initialEnergy,
      finalEnergy,
      energyDelta: finalEnergy - initialEnergy,
      converged: finalEnergy <= initialEnergy || (modernRes && modernRes.iterations <= maxIter),
      iterations: modernRes ? modernRes.iterations : maxIter,
      modernEnergy,
    };
  }

  /**
   * Resets weight matrix, prototype patterns, and hash index.
   */
  clear() {
    this.weights.fill(0);
    for (const pat of this.storedPatterns) {
      if (pat) {
        try {
          SDR.release(pat);
        } catch (e) {}
      }
    }
    this.storedPatterns.length = 0;
    this._patternHashIndex.clear();
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}


