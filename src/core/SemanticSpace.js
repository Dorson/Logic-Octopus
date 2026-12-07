import { SDR } from "./structs.js";
import { Sys, RNG, Profiler } from "./utils.js";
import { BitwiseQuaternionRotation } from "../intel/BitwiseQuaternionRotation.js";
import { BitwiseFormalConceptAnalysis } from "../intel/BitwiseFormalConceptAnalysis.js";
import { BitwiseHypergraphTopology } from "../intel/BitwiseHypergraphTopology.js";
import { vocabularyManager } from "../cognition/VocabularyManager.js";

function quickSelectFloat32(arr, k, len = 256) {
  let left = 0, right = len - 1;
  while (left < right) {
    const pivotVal = arr[(left + right) >> 1];
    let i = left, j = right;
    while (i <= j) {
      while (arr[i] < pivotVal) i++;
      while (arr[j] > pivotVal) j--;
      if (i <= j) {
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
        i++;
        j--;
      }
    }
    if (k <= j) right = j;
    else if (k >= i) left = i;
    else break;
  }
  return arr[k];
}

/**
 * Implements a Bitwise Random Indexing (RI) / Hyperdimensional Computing (HDC) space.
 * This solves the "Synonym Problem" by allowing words that appear in similar contexts
 * to gradually develop similar SDRs over time, rather than relying purely on lexical hashing.
 */
export class SemanticSpace {
  constructor(maxWords = 16384) {
    this.maxWords = maxWords;
    this.wordToIndex = new Map();
    this.indexToWord = new Array(maxWords).fill(null);
    this.wordCount = 0;
    this.freeIndices = [];

    // Flat buffer for frequencies: maxWords * 256 floats
    this.freqBuffer = new Float32Array(maxWords * 256);

    // Flat buffer for SDRs: maxWords * 8 uint32s
    this.sdrBuffer = new Uint32Array(maxWords * 8);

    // Flat buffer for index vectors: maxWords * 8 uint32s
    this.indexVectorBuffer = new Uint32Array(maxWords * 8);

    // Experience array
    this.experienceBuffer = new Float32Array(maxWords);

    // Cached SDR objects to avoid reallocation
    this.cachedSDRs = new Array(maxWords).fill(null);
    this.cachedIndexSDRs = new Array(maxWords).fill(null);

    // Delegate placeholder concept storage to VocabularyManager singleton
    this.vocabularyManager = vocabularyManager;
    this.placeholderMap = vocabularyManager.placeholderStore;

    this.windowSize = 3; // Number of words to look at before and after
    this.learningRate = 0.1;
    this.decayRate = 0.99; // Slowly forget old contexts

    // Dynamic capacity bounds
    this.minBits = 16;
    this.maxBits = 64;

    // Zero-allocation scratch buffer for sparsification
    this._tempSparsifyBuf = new Float32Array(256);

    // Fast Bitwise K-Medoids Semantic Canopies (O(K + N/K) associative recall)
    this.canopyK = 16;
    this.canopyMedoidIndices = null;
    this.canopyMembers = null;
    this.lastCanopyWordCount = 0;
  }

  /**
   * Tests if a token is a hypothetical/transitional placeholder or technical hash
   * @param {string} token
   * @returns {boolean}
   */
  isPlaceholderHash(token) {
    return this.vocabularyManager.isPlaceholder(token);
  }

  /**
   * Registers a hypothetical/transitional placeholder hash in the dedicated placeholder store.
   * @param {string} id
   * @param {SDR|null} sdr
   * @param {Object} metadata
   * @returns {Object} Placeholder entry
   */
  registerPlaceholder(id, sdr = null, metadata = {}) {
    return this.vocabularyManager.registerPlaceholder(id, sdr, metadata);
  }

  /**
   * Correlates a hypothetical concept hash with true natural language vocabulary.
   * Uses both hyperdimensional SDR vector similarity and co-occurring natural language context words.
   * Over time, matches and replaces placeholder base hashes with their true natural language equivalents.
   * @param {string} placeholderId
   * @param {SDR|null} sdr
   * @param {string[]} contextWords
   * @param {number} boostWeight
   * @returns {Object} Placeholder entry
   */
  correlatePlaceholder(placeholderId, sdr = null, contextWords = [], boostWeight = 1.0) {
    return this.vocabularyManager.observeCooccurrence(placeholderId, contextWords, sdr, boostWeight);
  }

  /**
   * Resolves a placeholder or hash to its correlated natural language word.
   * If not yet resolved, performs immediate decode against true vocabulary.
   * @param {string} idOrLabel
   * @param {string} fallback
   * @returns {string} Natural language word
   */
  resolvePlaceholder(idOrLabel, fallback = "concept") {
    return this.vocabularyManager.resolve(idOrLabel, fallback);
  }

  _getWordIndex(word) {
    if (!word || typeof word !== "string") return -1;
    const clean = word.toLowerCase().trim();
    if (!Sys.isNaturalLanguageToken(clean)) {
      if (this.isPlaceholderHash(clean)) {
        this.registerPlaceholder(clean);
      }
      return -1;
    }

    let idx = this.wordToIndex.get(clean);
    if (idx !== undefined) return idx;

    if (this.freeIndices.length > 0) {
      idx = this.freeIndices.pop();
    } else if (this.wordCount >= this.maxWords) {
      // O(K) Stochastic Tournament Selection for eviction
      let minExp = Infinity;
      let minIdx = -1;
      
      // Tournament size: K=4. Probabilistically finds a low-experience node very fast
      for (let k = 0; k < 4; k++) {
        const candidateIdx = Math.floor(RNG.next() * this.wordCount);
        if (this.indexToWord[candidateIdx] !== null && this.experienceBuffer[candidateIdx] < minExp) {
          minExp = this.experienceBuffer[candidateIdx];
          minIdx = candidateIdx;
        }
      }
      
      // Fallback in case we hit an empty slot for all 4 (very unlikely if wordCount == maxWords)
      if (minIdx === -1) {
         for (let i = 0; i < this.wordCount; i++) {
           if (this.indexToWord[i] !== null) {
             minIdx = i;
             break;
           }
         }
      }
      
      idx = minIdx;
      const oldWord = this.indexToWord[idx];
      this.wordToIndex.delete(oldWord);

      // Clear buffers for this index
      this.freqBuffer.fill(0, idx * 256, idx * 256 + 256);
      this.sdrBuffer.fill(0, idx * 8, idx * 8 + 8);
      this.indexVectorBuffer.fill(0, idx * 8, idx * 8 + 8);
      this.experienceBuffer[idx] = 0;
      const oldSDR = this.cachedSDRs[idx];
      if (oldSDR) SDR.release(oldSDR);
      const oldIndexSDR = this.cachedIndexSDRs[idx];
      if (oldIndexSDR) SDR.release(oldIndexSDR);
      this.cachedSDRs[idx] = null;
      this.cachedIndexSDRs[idx] = null;
    } else {
      idx = this.wordCount++;
    }

    this.wordToIndex.set(clean, idx);
    this.indexToWord[idx] = clean;
    return idx;
  }

  /**
   * Gets or creates a sparse, random index vector for a word.
   * @param {string} word
   * @returns {SDR}
   */
  getIndexVector(word) {
    if (!word || typeof word !== "string") return SDR.acquire();
    const clean = word.toLowerCase().trim();

    if (!Sys.isNaturalLanguageToken(clean)) {
      if (this.isPlaceholderHash(clean)) {
        const entry = this.registerPlaceholder(clean);
        return entry.sdr;
      }
      return SDR.simHash(clean);
    }

    const idx = this._getWordIndex(clean);
    if (idx === -1) return SDR.simHash(clean);
    if (this.cachedIndexSDRs[idx]) {
      return this.cachedIndexSDRs[idx];
    }

    // Create a sparse random vector (e.g., 8 bits set out of 256)
    const sdr = SDR.acquire();
    const seed = Sys.murmur32(clean, 0xbabe);
    let currentSeed = seed;

    for (let i = 0; i < 8; i++) {
      currentSeed = Sys.murmur32(currentSeed.toString(), 0x1337);
      const bit = currentSeed & 255;
      sdr.b[bit >> 5] |= 1 << (bit & 31);
    }

    const sdrb = sdr.b;
    this.indexVectorBuffer[idx * 8 + 0] = sdrb[0];
    this.indexVectorBuffer[idx * 8 + 1] = sdrb[1];
    this.indexVectorBuffer[idx * 8 + 2] = sdrb[2];
    this.indexVectorBuffer[idx * 8 + 3] = sdrb[3];
    this.indexVectorBuffer[idx * 8 + 4] = sdrb[4];
    this.indexVectorBuffer[idx * 8 + 5] = sdrb[5];
    this.indexVectorBuffer[idx * 8 + 6] = sdrb[6];
    this.indexVectorBuffer[idx * 8 + 7] = sdrb[7];

    this.cachedIndexSDRs[idx] = sdr;
    return sdr;
  }

  /**
   * Gets or creates the context vector for a word.
   * Enforces atomic natural words: multi-word phrases, concatenated strings (with '_'),
   * or special structural tags are dynamically bundled without polluting the lexicon.
   * @param {string} word
   * @returns {SDR}
   */
  getContextVector(word) {
    if (!word || typeof word !== "string") return SDR.acquire();
    const clean = word.toLowerCase().trim();

    // Check if word contains compound separators (spaces, underscores, brackets, colons)
    const isCompound = /[\s_\[\]:]/.test(clean);
    if (isCompound) {
      // Extract clean atomic constituent natural language words
      const parts = clean.replace(/[^a-z0-9]/g, " ").split(/\s+/).filter(w => w.length > 1 && Sys.isNaturalLanguageToken(w));
      if (parts.length === 0) {
        if (this.isPlaceholderHash(clean)) {
          const entry = this.registerPlaceholder(clean);
          const copy = entry.sdr.clone();
          copy.isTemporary = true;
          return copy;
        }
        const fallback = SDR.simHash(clean);
        fallback.isTemporary = true;
        return fallback;
      }
      if (parts.length === 1) return this.getContextVector(parts[0]);

      // Compose context vector for compound terms via superposition without adding a new vocabulary entry
      const sdrs = parts.map(p => this.getContextVector(p));
      const res = SDR.bundle(sdrs, 0.5);
      res.isTemporary = true;
      return res;
    }

    // Guard: Placeholder hashes and transitory logic are registered in placeholderMap, keeping true vocabulary pristine
    if (!Sys.isNaturalLanguageToken(clean)) {
      if (this.isPlaceholderHash(clean)) {
        const entry = this.registerPlaceholder(clean);
        const copy = entry.sdr.clone();
        copy.isTemporary = true;
        return copy;
      }
      const tempSdr = SDR.simHash(clean);
      tempSdr.isTemporary = true;
      return tempSdr;
    }

    const idx = this._getWordIndex(clean);
    if (idx === -1) {
      const tempSdr = SDR.simHash(clean);
      tempSdr.isTemporary = true;
      return tempSdr;
    }
    if (this.cachedSDRs[idx]) {
      return this.cachedSDRs[idx];
    }

    // Initialize with its own simHash to retain lexical properties initially
    const sdr = SDR.simHash(clean);
    const sdrb = sdr.b;
    this.sdrBuffer[idx * 8 + 0] = sdrb[0];
    this.sdrBuffer[idx * 8 + 1] = sdrb[1];
    this.sdrBuffer[idx * 8 + 2] = sdrb[2];
    this.sdrBuffer[idx * 8 + 3] = sdrb[3];
    this.sdrBuffer[idx * 8 + 4] = sdrb[4];
    this.sdrBuffer[idx * 8 + 5] = sdrb[5];
    this.sdrBuffer[idx * 8 + 6] = sdrb[6];
    this.sdrBuffer[idx * 8 + 7] = sdrb[7];

    // Initialize frequencies based on the initial simHash
    const offset = idx * 256;
    for (let i = 0; i < 256; i++) {
      this.freqBuffer[offset + i] = 0.0;
    }
    const ctz32 = Sys.ctz32;
    let w0 = sdr.b[0];
    while (w0 !== 0) {
      const b = ctz32(w0);
      this.freqBuffer[offset + b] = 1.0;
      w0 = (w0 & (w0 - 1)) >>> 0;
    }
    let w1 = sdr.b[1];
    while (w1 !== 0) {
      const b = ctz32(w1);
      this.freqBuffer[offset + 32 + b] = 1.0;
      w1 = (w1 & (w1 - 1)) >>> 0;
    }
    let w2 = sdr.b[2];
    while (w2 !== 0) {
      const b = ctz32(w2);
      this.freqBuffer[offset + 64 + b] = 1.0;
      w2 = (w2 & (w2 - 1)) >>> 0;
    }
    let w3 = sdr.b[3];
    while (w3 !== 0) {
      const b = ctz32(w3);
      this.freqBuffer[offset + 96 + b] = 1.0;
      w3 = (w3 & (w3 - 1)) >>> 0;
    }
    let w4 = sdr.b[4];
    while (w4 !== 0) {
      const b = ctz32(w4);
      this.freqBuffer[offset + 128 + b] = 1.0;
      w4 = (w4 & (w4 - 1)) >>> 0;
    }
    let w5 = sdr.b[5];
    while (w5 !== 0) {
      const b = ctz32(w5);
      this.freqBuffer[offset + 160 + b] = 1.0;
      w5 = (w5 & (w5 - 1)) >>> 0;
    }
    let w6 = sdr.b[6];
    while (w6 !== 0) {
      const b = ctz32(w6);
      this.freqBuffer[offset + 192 + b] = 1.0;
      w6 = (w6 & (w6 - 1)) >>> 0;
    }
    let w7 = sdr.b[7];
    while (w7 !== 0) {
      const b = ctz32(w7);
      this.freqBuffer[offset + 224 + b] = 1.0;
      w7 = (w7 & (w7 - 1)) >>> 0;
    }

    this.experienceBuffer[idx] = 1;
    this.cachedSDRs[idx] = sdr;
    return sdr;
  }

  /**
   * Gets or creates the context frequencies for a word.
   * @param {string} word
   * @returns {Float32Array}
   */
  getContextFrequencies(word) {
    const lower = word.toLowerCase();
    this.getContextVector(lower); // Ensure initialization
    const idx = this.wordToIndex.get(lower);
    if (idx === undefined) return null;
    return this.freqBuffer.subarray(idx * 256, idx * 256 + 256);
  }

  /**
   * K-Means Clustering Algorithm
   * Unsupervised Learning method to group words/concepts into K semantic clusters.
   * Runs directly on the hyperdimensional float vectors (freqBuffer).
   * @param {number} k Number of clusters
   * @param {number} maxIterations Max iterations for convergence
   * @returns {Array<Array<string>>} An array of K clusters, where each cluster is an array of word strings.
   */
  clusterConceptsKMeans(k = 5, maxIterations = 20) {
    if (this.wordCount < k) return [];

    const activeIndices = [];
    for (let i = 0; i < this.wordCount; i++) {
      if (this.indexToWord[i] !== null && this.experienceBuffer[i] > 1) {
        activeIndices.push(i);
      }
    }
    if (activeIndices.length < k) return [];

    // 1. Initialize K centroids by selecting the most highly experienced (frequent) anchors
    const centroids = new Array(k);
    
    // Sort active indices by experience to pick top K seeds for K-means centroids
    const topAnchorIndices = Sys.findTopK(activeIndices, k, idx => this.experienceBuffer[idx] + (RNG.next() * 0.1));
    
    for (let i = 0; i < k; i++) {
      centroids[i] = new Float32Array(256);
      const chosenIdx = topAnchorIndices[i];
      for (let j = 0; j < 256; j++) {
        centroids[i][j] = this.freqBuffer[chosenIdx * 256 + j];
      }
    }

    let clusters = new Array(k).fill(null).map(() => []);
    
    // 2. Iterative optimization
    for (let iter = 0; iter < maxIterations; iter++) {
      const newClusters = new Array(k).fill(null).map(() => []);
      let changed = false;

      // Assign points to nearest centroid using Euclidean distance
      for (const idx of activeIndices) {
        let bestK = -1;
        let minDistance = Infinity;

        for (let c = 0; c < k; c++) {
          let distSq = 0;
          for (let j = 0; j < 256; j++) {
            const diff = this.freqBuffer[idx * 256 + j] - centroids[c][j];
            distSq += diff * diff;
          }
          if (distSq < minDistance) {
            minDistance = distSq;
            bestK = c;
          }
        }
        newClusters[bestK].push(idx);
      }

      // Check convergence
      for (let c = 0; c < k; c++) {
        if (newClusters[c].length !== clusters[c].length) {
          changed = true;
          break;
        }
      }
      if (!changed) {
        clusters = newClusters;
        break;
      }
      clusters = newClusters;

      // Recompute centroids
      for (let c = 0; c < k; c++) {
        if (clusters[c].length === 0) continue;
        const newCentroid = new Float32Array(256);
        for (const idx of clusters[c]) {
          for (let j = 0; j < 256; j++) {
            newCentroid[j] += this.freqBuffer[idx * 256 + j];
          }
        }
        for (let j = 0; j < 256; j++) {
          centroids[c][j] = newCentroid[j] / clusters[c].length;
        }
      }
    }

    // 3. Map indices back to words
    return clusters.map(cluster => cluster.map(idx => this.indexToWord[idx]));
  }

  /**
   * Processes a sequence of words (a sentence or thought) and updates their context vectors.
   * Constructs a holistic Semantic Web across all words in the sentence and surrounding global context,
   * breaking free from rigid pairwise word-pair limitations.
   * @param {string[]} words Array of tokens in the sentence/thought
   * @param {SDR|null} globalContextSdr Optional surrounding multi-sentence/paragraph/working-memory SDR
   */
  observe(words, globalContextSdr = null) {
    if (!words || words.length === 0) return;

    // Filter to clean natural language atomic words only (preventing non-words, code addresses, and hash code pollution)
    const cleanWords = [];
    const maxTokens = Math.min(24, words.length);
    for (let i = 0; i < words.length && cleanWords.length < maxTokens; i++) {
      const w = words[i];
      if (typeof w === "string") {
        const trimmed = w.toLowerCase().trim();
        if (Sys.isNaturalLanguageToken(trimmed)) {
          cleanWords.push(trimmed);
        }
      }
    }

    if (cleanWords.length === 0) return;

    Profiler.start(
      "Semantic Space Observation",
      `Observing ${cleanWords.length} tokens (${cleanWords.slice(0, 4).join(", ")})`
    );

    let sentenceWebSDR = null;
    try {
      const budget = Profiler.createBudgetGuard ? Profiler.createBudgetGuard("SemanticSpace.observe", 50) : null;

      // Step 1: Pre-compute Index SDRs for all words in the sentence web
      const indexSDRs = new Array(cleanWords.length);
      for (let i = 0; i < cleanWords.length; i++) {
        indexSDRs[i] = this.getIndexVector(cleanWords[i]);
      }

      // Step 2: Construct Sentence Web Vector (Holistic sentence representation)
      sentenceWebSDR = this.getSentenceWebVector(cleanWords);

      // Step 3: Update each word's context vector using bounded sliding window + sentence web & global context
      const maxWindowRadius = 4;
      for (let i = 0; i < cleanWords.length; i++) {
        if (budget) {
          try { budget.check(); } catch (_) { break; }
        }
        const targetWord = cleanWords[i];

        // Ensure target is initialized
        this.getContextVector(targetWord);
        const targetIdx = this._getWordIndex(targetWord);

        // Increase experience
        this.experienceBuffer[targetIdx] += 1;
        const exp = this.experienceBuffer[targetIdx];

        // Decay existing frequencies slightly to prioritize recent contexts
        const offset = targetIdx * 256;
        for (let k = 0; k < 256; k++) {
          this.freqBuffer[offset + k] *= this.decayRate;
        }

        // 3A. Bounded Radius Context Web: Integrate contributions within local syntactic window
        const startJ = Math.max(0, i - maxWindowRadius);
        const endJ = Math.min(cleanWords.length - 1, i + maxWindowRadius);

        for (let j = startJ; j <= endJ; j++) {
          if (i === j) continue;
          const indexSdr = indexSDRs[j];

          // Distance Decay Weight: nearby words have higher influence
          const relativePos = j - i;
          const dist = Math.abs(relativePos);
          const distWeight = 1.0 / (1.0 + 0.25 * dist);
          const effectiveRate = this.learningRate * distWeight;

          const shift = dist * 8;

          for (let k = 0; k < 8; k++) {
            let w;
            if (relativePos > 0) {
              w = Sys.rotateLeft(indexSdr.b[k], shift);
            } else {
              w = Sys.rotateRight(indexSdr.b[k], shift);
            }
            while (w !== 0) {
              const bitIdx = Sys.ctz32(w);
              this.freqBuffer[offset + (k << 5) + bitIdx] += effectiveRate;
              w = (w & (w - 1)) >>> 0;
            }
          }
        }

        // 3B. Whole Sentence Web Fusion: Integrate the holistic sentence vector directly
        if (sentenceWebSDR && sentenceWebSDR.b) {
          const swb = sentenceWebSDR.b;
          const sentenceRate = this.learningRate * 0.5;
          for (let k = 0; k < 8; k++) {
            let w = swb[k];
            while (w !== 0) {
              const bitIdx = Sys.ctz32(w);
              this.freqBuffer[offset + (k << 5) + bitIdx] += sentenceRate;
              w = (w & (w - 1)) >>> 0;
            }
          }
        }

        // 3C. Global Multi-Sentence / Working Memory Context Fusion
        if (globalContextSdr && globalContextSdr.b) {
          const gcb = globalContextSdr.b;
          const globalRate = this.learningRate * 0.3;
          for (let k = 0; k < 8; k++) {
            let w = gcb[k];
            while (w !== 0) {
              const bitIdx = Sys.ctz32(w);
              this.freqBuffer[offset + (k << 5) + bitIdx] += globalRate;
              w = (w & (w - 1)) >>> 0;
            }
          }
        }

        // Re-sparsify the context vector based on the updated semantic web frequencies
        this._sparsifyContext(targetIdx, exp);
      }
    } finally {
      if (sentenceWebSDR) SDR.release(sentenceWebSDR);
      Profiler.end("Semantic Space Observation");
    }
  }

  /**
   * Generates a 256-bit SDR representing the holistic semantic web of an entire sentence or sequence of words.
   * Combines positional encodings and word index vectors into a unified hyperdimensional representation.
   * @param {string[]} words Array of words in the sentence
   * @returns {SDR} Sentence Web SDR
   */
  getSentenceWebVector(words) {
    if (!words || words.length === 0) return SDR.acquire();
    const cleanWords = words
      .map((w) => (typeof w === "string" ? w.toLowerCase().replace(/[^a-z0-9]/g, "") : ""))
      .filter((w) => w.length > 1);

    if (cleanWords.length === 0) return SDR.acquire();

    const wordSDRs = [];
    for (let i = 0; i < cleanWords.length; i++) {
      const indexSdr = this.getIndexVector(cleanWords[i]);
      const rotated = indexSdr.circShift(i * 13);
      wordSDRs.push(rotated);
    }

    const sentenceWeb = SDR.superposeSparsify(wordSDRs, 24);
    for (const s of wordSDRs) SDR.release(s);
    return sentenceWeb;
  }

  /**
   * Extracts a word's SDR in the specific context of a sentence web and optional global context SDR.
   * Solves polysemy by combining the word's baseline context vector with the sentence web representation.
   * @param {string} word Target word
   * @param {string[]} sentenceWords Full sentence tokens
   * @param {SDR|null} globalContextSdr Optional surrounding context SDR
   * @returns {SDR} Contextualized Word SDR
   */
  getContextualizedWordVector(word, sentenceWords = [], globalContextSdr = null) {
    const baseSDR = this.getContextVector(word);
    if (!sentenceWords || sentenceWords.length === 0) {
      return baseSDR;
    }

    const sentenceWebSDR = this.getSentenceWebVector(sentenceWords);
    const toCombine = [baseSDR, sentenceWebSDR];
    if (globalContextSdr && globalContextSdr.popcount() > 0) {
      toCombine.push(globalContextSdr);
    }

    const contextualized = SDR.superposeSparsify(toCombine, 24);
    SDR.release(sentenceWebSDR);
    return contextualized;
  }

  /**
   * Computes contextual semantic similarity between two words in a shared sentence web.
   * @param {string} word1
   * @param {string} word2
   * @param {string[]} sentenceWords
   * @returns {number} Cosine/Jaccard similarity in sentence web context
   */
  similarityInContext(word1, word2, sentenceWords = []) {
    const c1 = this.getContextualizedWordVector(word1, sentenceWords);
    const c2 = this.getContextualizedWordVector(word2, sentenceWords);
    const sim = c1.hybridSimilarity(c2);
    SDR.release(c1);
    SDR.release(c2);
    return sim;
  }

  /**
   * Updates the binary context vector by selecting the top K bits from the frequency array.
   * Dynamically allocates bit capacity based on word experience (Neurogenesis).
   */
  _sparsifyContext(idx, experience) {
    // Dynamic capacity: more experienced words get more bits to represent complex contexts
    // Logarithmic growth from minBits to maxBits
    let targetBits = Math.floor(this.minBits + Math.log10(experience) * 10);
    targetBits = Math.max(this.minBits, Math.min(this.maxBits, targetBits));

    const offset = idx * 256;
    const tempFreqs = this._tempSparsifyBuf;
    for (let i = 0; i < 256; i++) tempFreqs[i] = this.freqBuffer[offset + i];
    
    // Fast O(N) QuickSelect instead of O(N log N) full sort
    const kIdx = 256 - targetBits;
    const threshold = quickSelectFloat32(tempFreqs, kIdx, 256);

    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0,
      b7 = 0;

    if (threshold > 0) {
      for (let i = 0; i < 32; i++) {
        if (this.freqBuffer[offset + i] >= threshold) b0 |= (1 << i);
        if (this.freqBuffer[offset + 32 + i] >= threshold) b1 |= (1 << i);
        if (this.freqBuffer[offset + 64 + i] >= threshold) b2 |= (1 << i);
        if (this.freqBuffer[offset + 96 + i] >= threshold) b3 |= (1 << i);
        if (this.freqBuffer[offset + 128 + i] >= threshold) b4 |= (1 << i);
        if (this.freqBuffer[offset + 160 + i] >= threshold) b5 |= (1 << i);
        if (this.freqBuffer[offset + 192 + i] >= threshold) b6 |= (1 << i);
        if (this.freqBuffer[offset + 224 + i] >= threshold) b7 |= (1 << i);
      }
    } else {
      for (let i = 0; i < 32; i++) {
        if (this.freqBuffer[offset + i] > 0) b0 |= (1 << i);
        if (this.freqBuffer[offset + 32 + i] > 0) b1 |= (1 << i);
        if (this.freqBuffer[offset + 64 + i] > 0) b2 |= (1 << i);
        if (this.freqBuffer[offset + 96 + i] > 0) b3 |= (1 << i);
        if (this.freqBuffer[offset + 128 + i] > 0) b4 |= (1 << i);
        if (this.freqBuffer[offset + 160 + i] > 0) b5 |= (1 << i);
        if (this.freqBuffer[offset + 192 + i] > 0) b6 |= (1 << i);
        if (this.freqBuffer[offset + 224 + i] > 0) b7 |= (1 << i);
      }
    }

    const u0 = b0 >>> 0;
    const u1 = b1 >>> 0;
    const u2 = b2 >>> 0;
    const u3 = b3 >>> 0;
    const u4 = b4 >>> 0;
    const u5 = b5 >>> 0;
    const u6 = b6 >>> 0;
    const u7 = b7 >>> 0;

    this.sdrBuffer[idx * 8 + 0] = u0;
    this.sdrBuffer[idx * 8 + 1] = u1;
    this.sdrBuffer[idx * 8 + 2] = u2;
    this.sdrBuffer[idx * 8 + 3] = u3;
    this.sdrBuffer[idx * 8 + 4] = u4;
    this.sdrBuffer[idx * 8 + 5] = u5;
    this.sdrBuffer[idx * 8 + 6] = u6;
    this.sdrBuffer[idx * 8 + 7] = u7;

    let targetSdr = this.cachedSDRs[idx];
    if (!targetSdr) {
      targetSdr = SDR.acquire();
      this.cachedSDRs[idx] = targetSdr;
    }
    targetSdr.b[0] = u0;
    targetSdr.b[1] = u1;
    targetSdr.b[2] = u2;
    targetSdr.b[3] = u3;
    targetSdr.b[4] = u4;
    targetSdr.b[5] = u5;
    targetSdr.b[6] = u6;
    targetSdr.b[7] = u7;
  }

  /**
   * Prunes unused bits from the semantic space to simulate structural brain optimization.
   * Called periodically during dreaming/consolidation.
   */
  prune() {
    let prunedCount = 0;
    let activeWords = 0;

    // Step 42: Advanced Semantic Space Pruning
    // 1. Word-level pruning based on experience/utility and compound filter
    for (let idx = 0; idx < this.wordCount; idx++) {
      if (this.indexToWord[idx] === null) continue;

      const word = this.indexToWord[idx];
      const isCompound = word && /[\s_\[\]:]/.test(word);

      let exp = this.experienceBuffer[idx];

      // Slowly decay experience for unused words
      exp *= 0.98;
      this.experienceBuffer[idx] = exp;

      // If experience drops too low OR word is a compound/concatenated junk term, purge it
      if (exp < 0.4 || isCompound) {
        if (word) this.wordToIndex.delete(word);
        this.indexToWord[idx] = null;
        this.freeIndices.push(idx);

        this.freqBuffer.fill(0, idx * 256, idx * 256 + 256);
        this.sdrBuffer.fill(0, idx * 8, idx * 8 + 8);
        this.indexVectorBuffer.fill(0, idx * 8, idx * 8 + 8);
        this.experienceBuffer[idx] = 0;
        this.cachedSDRs[idx] = null;
        this.cachedIndexSDRs[idx] = null;
        prunedCount++;
      } else {
        // Otherwise, just re-sparsify with the lower capacity
        this._sparsifyContext(idx, exp);
        activeWords++;
      }
    }

    // 2. Global Bit-Utility Pruning (Structural Plasticity)
    // Identify bits that have near-zero frequency across the entire space
    const globalBitFreqs = new Float32Array(256);
    for (let idx = 0; idx < this.wordCount; idx++) {
      if (this.indexToWord[idx] === null) continue;
      const offset = idx * 256;
      for (let i = 0; i < 256; i += 8) {
        globalBitFreqs[i] += this.freqBuffer[offset + i];
        globalBitFreqs[i + 1] += this.freqBuffer[offset + i + 1];
        globalBitFreqs[i + 2] += this.freqBuffer[offset + i + 2];
        globalBitFreqs[i + 3] += this.freqBuffer[offset + i + 3];
        globalBitFreqs[i + 4] += this.freqBuffer[offset + i + 4];
        globalBitFreqs[i + 5] += this.freqBuffer[offset + i + 5];
        globalBitFreqs[i + 6] += this.freqBuffer[offset + i + 6];
        globalBitFreqs[i + 7] += this.freqBuffer[offset + i + 7];
      }
    }

    // Normalize and find low-utility bits
    const avgGlobalFreq = globalBitFreqs.reduce((a, b) => a + b, 0) / 256;
    const lowUtilityThreshold = avgGlobalFreq * 0.05; // 5% of average

    for (let idx = 0; idx < this.wordCount; idx++) {
      if (this.indexToWord[idx] === null) continue;
      const offset = idx * 256;
      for (let i = 0; i < 256; i += 8) {
        if (globalBitFreqs[i] < lowUtilityThreshold)
          this.freqBuffer[offset + i] = 0;
        if (globalBitFreqs[i + 1] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 1] = 0;
        if (globalBitFreqs[i + 2] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 2] = 0;
        if (globalBitFreqs[i + 3] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 3] = 0;
        if (globalBitFreqs[i + 4] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 4] = 0;
        if (globalBitFreqs[i + 5] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 5] = 0;
        if (globalBitFreqs[i + 6] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 6] = 0;
        if (globalBitFreqs[i + 7] < lowUtilityThreshold)
          this.freqBuffer[offset + i + 7] = 0;
      }
    }

    return { prunedWords: prunedCount, totalRemaining: activeWords };
  }

  /**
   * Audits the semantic space for bitwise corruption and consistency anomalies.
   * Uses QJL residuals logic: if a bit is set in SDR but has low frequency, it's considered noise.
   */
  audit() {
    let correctedCount = 0;
    let totalBitsAudited = 0;

    for (let idx = 0; idx < this.wordCount; idx++) {
      if (this.indexToWord[idx] === null) continue;

      const exp = this.experienceBuffer[idx];
      if (exp < 1) continue;

      const offset = idx * 256;
      const currentSDR = this.cachedSDRs[idx];
      if (!currentSDR) continue;

      // Re-calculate expected bits using _sparsifyContext logic
      // (Inlined for performance during audit)
      let targetBits = Math.floor(this.minBits + Math.log10(exp) * 10);
      targetBits = Math.max(this.minBits, Math.min(this.maxBits, targetBits));

      const tempFreqs = new Float32Array(256);
      for (let i = 0; i < 256; i++) tempFreqs[i] = this.freqBuffer[offset + i];
      tempFreqs.sort();
      const threshold = tempFreqs[256 - targetBits];

      // Audit current bits
      let newB0 = 0,
        newB1 = 0,
        newB2 = 0,
        newB3 = 0,
        newB4 = 0,
        newB5 = 0,
        newB6 = 0,
        newB7 = 0;
      for (let i = 0; i < 32; i++) {
        if (
          this.freqBuffer[offset + i] >= threshold &&
          this.freqBuffer[offset + i] > 0
        )
          newB0 |= 1 << i;
        if (
          this.freqBuffer[offset + 32 + i] >= threshold &&
          this.freqBuffer[offset + 32 + i] > 0
        )
          newB1 |= 1 << i;
        if (
          this.freqBuffer[offset + 64 + i] >= threshold &&
          this.freqBuffer[offset + 64 + i] > 0
        )
          newB2 |= 1 << i;
        if (
          this.freqBuffer[offset + 96 + i] >= threshold &&
          this.freqBuffer[offset + 96 + i] > 0
        )
          newB3 |= 1 << i;
        if (
          this.freqBuffer[offset + 128 + i] >= threshold &&
          this.freqBuffer[offset + 128 + i] > 0
        )
          newB4 |= 1 << i;
        if (
          this.freqBuffer[offset + 160 + i] >= threshold &&
          this.freqBuffer[offset + 160 + i] > 0
        )
          newB5 |= 1 << i;
        if (
          this.freqBuffer[offset + 192 + i] >= threshold &&
          this.freqBuffer[offset + 192 + i] > 0
        )
          newB6 |= 1 << i;
        if (
          this.freqBuffer[offset + 224 + i] >= threshold &&
          this.freqBuffer[offset + 224 + i] > 0
        )
          newB7 |= 1 << i;
      }
      totalBitsAudited += 256;

      let oldB0 = this.sdrBuffer[idx * 8 + 0];
      let oldB1 = this.sdrBuffer[idx * 8 + 1];
      let oldB2 = this.sdrBuffer[idx * 8 + 2];
      let oldB3 = this.sdrBuffer[idx * 8 + 3];
      let oldB4 = this.sdrBuffer[idx * 8 + 4];
      let oldB5 = this.sdrBuffer[idx * 8 + 5];
      let oldB6 = this.sdrBuffer[idx * 8 + 6];
      let oldB7 = this.sdrBuffer[idx * 8 + 7];

      if (
        oldB0 !== newB0 >>> 0 ||
        oldB1 !== newB1 >>> 0 ||
        oldB2 !== newB2 >>> 0 ||
        oldB3 !== newB3 >>> 0 ||
        oldB4 !== newB4 >>> 0 ||
        oldB5 !== newB5 >>> 0 ||
        oldB6 !== newB6 >>> 0 ||
        oldB7 !== newB7 >>> 0
      ) {
        correctedCount++;
        this.sdrBuffer[idx * 8 + 0] = newB0 >>> 0;
        this.sdrBuffer[idx * 8 + 1] = newB1 >>> 0;
        this.sdrBuffer[idx * 8 + 2] = newB2 >>> 0;
        this.sdrBuffer[idx * 8 + 3] = newB3 >>> 0;
        this.sdrBuffer[idx * 8 + 4] = newB4 >>> 0;
        this.sdrBuffer[idx * 8 + 5] = newB5 >>> 0;
        this.sdrBuffer[idx * 8 + 6] = newB6 >>> 0;
        this.sdrBuffer[idx * 8 + 7] = newB7 >>> 0;
      }

      // Refresh cache
      if (correctedCount > 0) {
        const s = SDR.acquire();
        const sb = s.b;
        sb[0] = this.sdrBuffer[idx * 8 + 0];
        sb[1] = this.sdrBuffer[idx * 8 + 1];
        sb[2] = this.sdrBuffer[idx * 8 + 2];
        sb[3] = this.sdrBuffer[idx * 8 + 3];
        sb[4] = this.sdrBuffer[idx * 8 + 4];
        sb[5] = this.sdrBuffer[idx * 8 + 5];
        sb[6] = this.sdrBuffer[idx * 8 + 6];
        sb[7] = this.sdrBuffer[idx * 8 + 7];
        this.cachedSDRs[idx] = s;
      }
    }

    return { corrected: correctedCount, total: totalBitsAudited };
  }

  /**
   * Computes the semantic similarity between two words based on their context vectors.
   * @param {string} word1
   * @param {string} word2
   * @returns {number} Hybrid Poincaré-Cosine similarity (0.0 to 1.0)
   */
  similarity(word1, word2) {
    const c1 = this.getContextVector(word1.toLowerCase());
    const c2 = this.getContextVector(word2.toLowerCase());
    return c1.hybridSimilarity(c2);
  }

  /**
   * Fast Unsupervised Bitwise K-Medoids Canopy Partitioning.
   * Clusters active concept SDRs into K medoid canopies using SWAR bitwise Hamming distance.
   */
  buildBitwiseCanopies(k = 16, maxIters = 5) {
    if (this.wordCount < k * 2) {
      this.canopyMedoidIndices = null;
      this.canopyMembers = null;
      return;
    }

    const activeIndices = [];
    for (let i = 0; i < this.wordCount; i++) {
      if (this.indexToWord[i] !== null && Sys.isNaturalLanguageToken(this.indexToWord[i])) {
        activeIndices.push(i);
      }
    }

    const N = activeIndices.length;
    if (N < k * 2) return;

    const K = Math.min(k, Math.floor(N / 4));
    this.canopyK = K;
    const medoids = new Int32Array(K);
    const step = Math.floor(N / K);
    for (let c = 0; c < K; c++) {
      medoids[c] = activeIndices[(c * step) % N];
    }

    const assignments = new Int32Array(N);

    // Iterative bitwise medoid refinement
    for (let iter = 0; iter < maxIters; iter++) {
      let changed = false;

      for (let i = 0; i < N; i++) {
        const idx = activeIndices[i];
        const offI = idx * 8;
        let bestC = 0;
        let minD = Infinity;

        for (let c = 0; c < K; c++) {
          const mIdx = medoids[c];
          const offM = mIdx * 8;
          let diff = 0;
          for (let w = 0; w < 8; w++) {
            let x = this.sdrBuffer[offI + w] ^ this.sdrBuffer[offM + w];
            x = x - ((x >> 1) & 0x55555555);
            x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
            diff += (((x + (x >> 4)) & 0x0F0F0F0F) * 0x01010101) >> 24;
          }
          if (diff < minD) {
            minD = diff;
            bestC = c;
          }
        }

        if (assignments[i] !== bestC) {
          assignments[i] = bestC;
          changed = true;
        }
      }

      if (!changed && iter > 0) break;

      // Update medoid for each cluster
      for (let c = 0; c < K; c++) {
        const members = [];
        for (let i = 0; i < N; i++) {
          if (assignments[i] === c) members.push(activeIndices[i]);
        }
        if (members.length === 0) continue;

        let bestM = members[0];
        let minTot = Infinity;
        const sampleLimit = Math.min(members.length, 25);

        for (let m = 0; m < sampleLimit; m++) {
          const cand = members[m];
          const offC = cand * 8;
          let tot = 0;
          for (let o = 0; o < sampleLimit; o++) {
            const other = members[o];
            const offO = other * 8;
            for (let w = 0; w < 8; w++) {
              let x = this.sdrBuffer[offC + w] ^ this.sdrBuffer[offO + w];
              x = x - ((x >> 1) & 0x55555555);
              x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
              tot += (((x + (x >> 4)) & 0x0F0F0F0F) * 0x01010101) >> 24;
            }
          }
          if (tot < minTot) {
            minTot = tot;
            bestM = cand;
          }
        }
        medoids[c] = bestM;
      }
    }

    const clusterLists = Array.from({ length: K }, () => []);
    for (let i = 0; i < N; i++) {
      clusterLists[assignments[i]].push(activeIndices[i]);
    }

    this.canopyMedoidIndices = medoids;
    this.canopyMembers = clusterLists.map(list => new Int32Array(list));
    this.lastCanopyWordCount = this.wordCount;
  }

  /**
   * Semantic Reflection Loop: Translates an SDR back into natural language tokens.
   * Finds the closest contextual words matching the input SDR in the semantic space.
   * Uses Fast Bitwise K-Medoids Canopy Acceleration to prune >85% of redundant comparisons.
   * @param {SDR} sdr Input SDR
   * @param {number} maxTokens Maximum number of words to return
   * @param {number} threshold Minimum similarity threshold
   * @returns {Array<{word: string, similarity: number}>}
   */
  decodeSDR(sdr, maxTokens = 5, threshold = 0.5) {
    const results = [];
    if (!sdr || this.wordCount === 0) return results;

    // Use Fast Bitwise K-Medoids Canopy Acceleration if word count is sufficient
    if (this.wordCount >= 64) {
      if (!this.canopyMedoidIndices || Math.abs(this.wordCount - this.lastCanopyWordCount) > 32) {
        this.buildBitwiseCanopies(this.canopyK || 16);
      }
    }

    const wordSDR = SDR.acquire();

    if (this.canopyMedoidIndices && this.canopyMembers) {
      const K = this.canopyMedoidIndices.length;
      let bestC1 = 0, bestDist1 = Infinity;
      let bestC2 = 1, bestDist2 = Infinity;

      for (let c = 0; c < K; c++) {
        const mIdx = this.canopyMedoidIndices[c];
        const off = mIdx * 8;
        let diff = 0;
        for (let w = 0; w < 8; w++) {
          let x = sdr.b[w] ^ this.sdrBuffer[off + w];
          x = x - ((x >> 1) & 0x55555555);
          x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
          diff += (((x + (x >> 4)) & 0x0F0F0F0F) * 0x01010101) >> 24;
        }
        if (diff < bestDist1) {
          bestDist2 = bestDist1;
          bestC2 = bestC1;
          bestDist1 = diff;
          bestC1 = c;
        } else if (diff < bestDist2) {
          bestDist2 = diff;
          bestC2 = c;
        }
      }

      // Search only top-2 nearest canopies
      const targetCanopies = [bestC1, bestC2];
      for (const c of targetCanopies) {
        const members = this.canopyMembers[c];
        const len = members.length;
        for (let i = 0; i < len; i++) {
          const idx = members[i];
          const word = this.indexToWord[idx];
          if (word) {
            const offset = idx * 8;
            for (let w = 0; w < 8; w++) wordSDR.b[w] = this.sdrBuffer[offset + w];
            const sim = sdr.hybridSimilarity(wordSDR);
            if (sim >= threshold) {
              results.push({ word, similarity: sim });
            }
          }
        }
      }
    } else {
      // Linear scan fallback
      for (let i = 0; i < this.wordCount; i++) {
        const word = this.indexToWord[i];
        if (word && Sys.isNaturalLanguageToken(word)) {
          const offset = i * 8;
          for (let w = 0; w < 8; w++) wordSDR.b[w] = this.sdrBuffer[offset + w];
          const sim = sdr.hybridSimilarity(wordSDR);
          if (sim >= threshold) {
            results.push({ word, similarity: sim });
          }
        }
      }
    }

    SDR.release(wordSDR);
    return Sys.findTopK(results, maxTokens, r => r.similarity);
  }

  /**
   * Audits and purges any 7-character hash codes, computer addresses, or non-words from the vocabulary.
   */
  pruneNonLanguageTokens() {
    let pruned = 0;
    for (let i = 0; i < this.wordCount; i++) {
      const word = this.indexToWord[i];
      if (word && !Sys.isNaturalLanguageToken(word)) {
        this.wordToIndex.delete(word);
        this.indexToWord[i] = null;
        this.freeIndices.push(i);
        if (this.cachedSDRs[i]) {
          SDR.release(this.cachedSDRs[i]);
          this.cachedSDRs[i] = null;
        }
        if (this.cachedIndexSDRs[i]) {
          SDR.release(this.cachedIndexSDRs[i]);
          this.cachedIndexSDRs[i] = null;
        }
        this.freqBuffer.fill(0, i * 256, (i + 1) * 256);
        this.sdrBuffer.fill(0, i * 8, (i + 1) * 8);
        this.indexVectorBuffer.fill(0, i * 8, (i + 1) * 8);
        this.experienceBuffer[i] = 0;
        pruned++;
      }
    }
    return pruned;
  }

  /**
   * Phase 432 CS Upgrade: Non-commutative Dual-Quaternionic SDR Rotation.
   */
  rotateSDR(sdr, quaternion) {
    if (!this._quaternionRotation) {
      this._quaternionRotation = new BitwiseQuaternionRotation();
    }
    return this._quaternionRotation.rotateSDR(sdr, quaternion);
  }

  /**
   * Phase 432 CS Upgrade: Dual-Quaternionic Relational Inference & Composition.
   */
  solveDualQuaternionicRelationalInference(sourceSDR, relationChain = [], targetSDR = null, options = {}) {
    if (!this._quaternionRotation) {
      this._quaternionRotation = new BitwiseQuaternionRotation();
    }
    return this._quaternionRotation.solveDualQuaternionicRelationalInference(sourceSDR, relationChain, targetSDR, options);
  }

  /**
   * Phase 433 CS Upgrade: Fast Bitwise Formal Concept Analysis (FCA) & Galois Subconcept Lattice.
   */
  solveFormalConceptAnalysisFCA(formalContext = {}, options = {}) {
    if (!this._fca) {
      this._fca = new BitwiseFormalConceptAnalysis();
    }
    return this._fca.solveFormalConceptAnalysisFCA(formalContext, options);
  }

  /**
   * Phase 434 CS Upgrade: Hypergraph Persistent Homology, Betti Curves & Knowledge Voids.
   */
  solveHypergraphPersistentHomology(hypergraphContext = {}, options = {}) {
    if (!this._hypergraphTopology) {
      this._hypergraphTopology = new BitwiseHypergraphTopology();
    }
    return this._hypergraphTopology.solveHypergraphPersistentHomology(hypergraphContext, options);
  }
}

// Global singleton for the semantic space
export const semanticSpace = new SemanticSpace();

