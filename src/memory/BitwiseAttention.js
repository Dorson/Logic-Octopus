import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";
import { BitwiseAttentionSequenceMatrix } from "./BitwiseAttentionSequenceMatrix.js";

const _attBankScratchpad = Array.from({ length: 12 }, () => new Uint32Array(8));

export class BitwiseAttention {
  constructor() {
    this.mask = new Uint32Array(8);
    this.baseMask = new Uint32Array(8);
    this.gateMask = new Uint32Array(8).fill(0xffffffff);
    this.inhibitoryMask = new Uint32Array(8);
    this.baseInhibitoryMask = new Uint32Array(8);
    // Flat 2D Uint32Array bit-packed temporal sequence matrix processor
    this.seqMatrix = new BitwiseAttentionSequenceMatrix(16);
    // ROI: Bit-Parallel Frequency Tracker using Bitslicing (6 bits for Max History 63)
    this.bitBank = Array.from({ length: 6 }, () => new Uint32Array(8));
    this.baseHistory = 12;
    this.maxHistory = 12;
    this.goalSdr = null; // Goal-Directed Attention implemented below
    this.emotionSdr = null;
    this.heads = {
      global: new Uint32Array(8),
      detail: new Uint32Array(8),
      contrast: new Uint32Array(8),
      surprise: new Uint32Array(8),
    };
    this._decayMask = new Uint32Array(8);
    this._decayedBits = new Uint32Array(8);
  }

  push(sdr) {
    if (!sdr) return;
    this.seqMatrix.push(sdr);
    if (this.seqMatrix.seqCount > this.maxHistory) {
      this.seqMatrix.popOldest();
    }
    this.rebuild();
  }

  /**
   * Computes SIMD-like cross-intersections between temporal sequence history
   * and a wide bitwise logic branch matrix.
   */
  intersectLogicBranches(branchMatrix, outMask = null) {
    return this.seqMatrix.intersectLogicBranches(branchMatrix, outMask || this.mask);
  }

  adjustWindowSize(stress, goalComplexity = 0) {
    const factor = Math.max(0, Math.min(1, stress + goalComplexity * 0.5));
    const newMax = Math.max(4, Math.floor(this.baseHistory * (1.5 - factor)));

    if (newMax !== this.maxHistory) {
      this.maxHistory = newMax;
      while (this.seqMatrix.seqCount > this.maxHistory) {
        this.seqMatrix.popOldest();
      }
      this.rebuild();
    }
  }

  setFocus(querySdr) {
    if (this.focus) SDR.release(this.focus);
    this.focus = querySdr ? querySdr.clone() : null;
    this.rebuild();
  }

  rebuild() {
    const len = this.seqMatrix.seqCount;
    if (len === 0) {
      this.mask.fill(0);
      this.heads.global.fill(0);
      this.heads.detail.fill(0);
      this.heads.contrast.fill(0);
      return;
    }

    // Temporal Attention Routing: Automatically decay connections based on timestamp differentials natively in 256-bit space
    for (let i = 0; i < 6; i++) {
      this.bitBank[i].fill(0);
    }
    const now = Date.now();
    const matrix = this.seqMatrix.matrix;
    const timestamps = this.seqMatrix.timestamps;
    const hashes = this.seqMatrix.hashes;

    for (let i = 0; i < len; i++) {
      const offset = i * 8;
      const ts = timestamps[i] || now;
      const elapsed = (now - ts) / 1000;
      const decayMask = this._decayMask;
      const stepHash = hashes[i] || 0;

      for (let j = 0; j < 8; j++) {
        const seed = stepHash ^ j;
        const retention = Math.exp(-elapsed / 15.0); // 15-second half-life
        decayMask[j] = Sys.bitwiseSample(seed, retention);
      }
      const decayedBits = this._decayedBits;
      for (let j = 0; j < 8; j++) {
        decayedBits[j] = (matrix[offset + j] & decayMask[j]) >>> 0;
      }
      Bitwise.bitslicedAdd(this.bitBank, decayedBits);
    }

    const globalThresh = Math.max(1, Math.ceil(len * 0.3));
    const detailThresh = Math.max(1, Math.ceil(len * 0.7));

    // ROI: O(1) Bit-Parallel Thresholding instead of O(N) density check
    Bitwise.bitslicedThreshold(this.bitBank, globalThresh, this.heads.global);
    Bitwise.bitslicedThreshold(this.bitBank, detailThresh, this.heads.detail);

    const curOffset = (len - 1) * 8;
    const prevOffset = len > 1 ? (len - 2) * 8 : -1;

    if (prevOffset < 0) {
      this.heads.surprise.fill(0);
    } else {
      const curWords = matrix.subarray(curOffset, curOffset + 8);
      const prevWords = matrix.subarray(prevOffset, prevOffset + 8);
      Bitwise.abduction(curWords, prevWords, this.heads.surprise, 17);
    }

    for (let j = 0; j < 8; j++) {
      this.heads.contrast[j] = (matrix[curOffset + j] & ~this.heads.global[j]) >>> 0;
    }

    // True dynamic Self-Attention overlay based on active Focus
    let dynMask = null;
    if (this.focus) {
      dynMask = this.dynamicAttention(this.focus);
    } else {
      // Temporary SDR view of current step
      const curSDR = SDR.acquire();
      for (let w = 0; w < 8; w++) curSDR.b[w] = matrix[curOffset + w];
      dynMask = this.dynamicAttention(curSDR);
      SDR.release(curSDR);
    }

    // ROI: Bit-Parallel Entropy Calculation for Window Adjustment
    const entropy = Bitwise.entropy(this.heads.global);

    // High entropy -> smaller window. Low entropy -> larger window.
    this.maxHistory = Math.floor(this.baseHistory * (1.2 - entropy * 0.5));

    const valence = this._calculateValence(this.emotionSdr);
    const globalWeight = Sys.clamp(0.5 + valence * 0.3, 0.2, 0.8);
    const firstHash = hashes[0] || 0;
    const curHash = hashes[len - 1] || 0;

    for (let j = 0; j < 8; j++) {
      const gMask = Sys.bitwiseSample(firstHash, globalWeight);
      const surpriseBoost = this.heads.surprise[j] & Sys.bitwiseSample(curHash ^ j, 0.4);

      let m =
        ((this.heads.global[j] & gMask) |
          (this.heads.detail[j] & ~gMask) |
          this.heads.contrast[j] |
          surpriseBoost) >>>
        0;
      if (dynMask) m |= dynMask.b[j]; // Synergy of Static heads and Dynamic Attention

      this.mask[j] = m & this.gateMask[j];
    }

    if (dynMask) SDR.release(dynMask);

    if (this.goalSdr) {
      for (let j = 0; j < 8; j++) {
        const blendMask = Sys.bitwiseSample(this.goalSdr.hash() ^ j, 0.4);
        this.mask[j] =
          ((this.mask[j] & ~blendMask) | (this.goalSdr.b[j] & blendMask)) >>> 0;
      }
    }
  }
  setGate(sdr) {
    if (!sdr || !sdr.b) return;
    this.gateMask.set(sdr.b);
    this.rebuild();
  }
  setGoal(sdr) {
    this.goalSdr = sdr;
    this.rebuild();
  }
  setEmotion(sdr) {
    this.emotionSdr = sdr;
    this.rebuild();
  }
  _calculateValence(sdr) {
    if (!sdr) return 0;
    let pos = 0;
    let neg = 0;
    // SUCCESS (16-19), CURIOSITY (0-3)
    for (let i = 0; i < 4; i++) {
      if ((sdr.b[0] >>> i) & 1) pos++;
      if ((sdr.b[0] >>> (i + 16)) & 1) pos++;
      // FAILURE (20-23), STRESS (4-7)
      if ((sdr.b[0] >>> (i + 4)) & 1) neg++;
      if ((sdr.b[0] >>> (i + 20)) & 1) neg++;
    }
    return (pos - neg) / 8; // Normalized -1 to 1
  }
  clearGate() {
    this.gateMask.fill(0xffffffff);
    if (this.focus) {
      SDR.release(this.focus);
      this.focus = null;
    }
    this.rebuild();
  }
  resonance(sdr) {
    if (!sdr || !sdr.b) return 0;
    const mb = this.mask;
    const im = this.inhibitoryMask;
    const sb = sdr.b;
    const si = sdr.i;

    let score = 0;
    if (si) {
      score =
        Bitwise.popcountAnd(mb, sb) -
        Bitwise.popcountAnd(im, sb) -
        Bitwise.popcountAnd(mb, si);
    } else {
      score = Bitwise.popcountAnd(mb, sb) - Bitwise.popcountAnd(im, sb);
    }
    return Math.max(0, score);
  }
  /**
   * Hierarchical Attention Gating
   * Tier 1: Coarse modality filtering.
   * Tier 2: Fine bitwise focus.
   */
  applyGating(sdr) {
    if (!sdr || !sdr.b) return sdr;

    // Tier 1: Coarse Gating (Category/Modality check)
    // Bits 8-15 of b[0] are categories in this system.
    const attendedCategories = this.mask[0] & 0xff00;
    const sdrCategories = sdr.b[0] & 0xff00;

    if (
      attendedCategories !== 0 &&
      sdrCategories !== 0 &&
      (sdrCategories & attendedCategories) === 0
    ) {
      // If the SDR has categories but none match the attended ones, suppress it.
      const suppressed = SDR.acquire();
      suppressed.b[0] = sdr.b[0];
      return suppressed;
    }

    // Tier 2: Fine Gating (Bitwise focus)
    const gated = SDR.acquire();
    Bitwise.and(sdr.b, this.mask, gated.b);
    Bitwise.andNot(gated.b, this.inhibitoryMask, gated.b);
    return gated;
  }
  /**
   * Synergistic Intelligence Application: True Bitwise Self-Attention (Q * K^T * V)
   * Calculates similarity of querySdr to each history SDR, and weights their superposition.
   * Utilizes the highly optimized hardware-level bitwiseFlashAttention for parallel multi-key routing.
   */
  dynamicAttention(querySdr) {
    if (!querySdr || this.seqMatrix.seqCount === 0) return SDR.acquire();

    const attendedSDR = this.seqMatrix.flashMultiHeadAttention(querySdr, this.mask);
    if (!attendedSDR) return SDR.acquire();

    // Apply existing gating bounds for stability
    for (let j = 0; j < 8; j++) {
      attendedSDR.b[j] = (attendedSDR.b[j] & this.gateMask[j]) >>> 0;
    }

    return attendedSDR;
  }

  clone() {
    const c = new BitwiseAttention();
    c.mask.set(this.mask);
    c.gateMask.set(this.gateMask);
    c.inhibitoryMask.set(this.inhibitoryMask);

    for (let i = 0; i < 6; i++) {
      c.bitBank[i].set(this.bitBank[i]);
    }

    c.seqMatrix = this.seqMatrix.clone();
    c.baseHistory = this.baseHistory;
    c.maxHistory = this.maxHistory;
    return c;
  }

  clear() {
    this.mask.fill(0);
    this.inhibitoryMask.fill(0);
    for (let i = 0; i < 6; i++) {
      this.bitBank[i].fill(0);
    }
    this.seqMatrix.clear();
    if (this.focus) {
      SDR.release(this.focus);
      this.focus = null;
    }
  }

  /**
   * Phase 4: P2P Attention Distribution (Bitwise Swarm Swarm)
   * Exports the current bitBank state for gossiping to peers.
   */
  exportBitBank() {
    const exported = new Array(6);
    for (let i = 0; i < 6; i++) {
      exported[i] = Array.from(this.bitBank[i]);
    }
    return exported;
  }

  /**
   * Phase 4: P2P Attention Distribution (Bitwise Swarm Swarm)
   * Imports a peer's bitBank and merges it into our own using a bitwise max operator.
   * This effectively pools parallel bitsliced computation across the P2P swarm.
   */
  importPeerBitBank(peerBankArray) {
    if (!peerBankArray || peerBankArray.length !== 6) return;
    
    // We do a simple bitwise OR for merging, which simulates taking the max activation
    // across the swarm for each bit sliced counter without overflowing.
    for (let i = 0; i < 6; i++) {
      const pBank = peerBankArray[i];
      if (!pBank || pBank.length !== 8) continue;
      for (let j = 0; j < 8; j++) {
        this.bitBank[i][j] |= pBank[j];
      }
    }
  }

  /**
   * Applies Rotary Position Embedding (RoPE) to an SDR in 256-bit space.
   * Preserves relative position distance: <RoPE(q, m), RoPE(k, n)> = g(q, k, m - n).
   * @param {SDR} srcSDR 
   * @param {number} posIndex Temporal position index
   * @param {SDR} [outSDR] Destination SDR
   * @returns {SDR}
   */
  applyRoPE(srcSDR, posIndex, outSDR = null) {
    const dest = outSDR || SDR.acquire();
    if (!srcSDR || !srcSDR.b) return dest;

    Bitwise.bitwiseRoPE(srcSDR.b, posIndex, dest.b);
    return dest;
  }

  /**
   * Flash-Bitwise Multi-Head Softmax Attention with Entropy-Modulated Temperature.
   * Splits 256-bit representations across multiple orthogonal attention heads (e.g. 4 heads of 64 bits),
   * evaluates scaled dot-product attention scores with dynamic temperature scaling, and performs Top-k / Softmax routing.
   * @param {SDR} querySdr Query state
   * @param {Array<SDR>} keys Sequence of key SDRs
   * @param {Array<SDR>|null} values Sequence of value SDRs (defaults to keys)
   * @param {number} numHeads Number of attention heads (default 4)
   * @param {number} baseTemperature Base softmax temperature (default 1.0)
   * @returns {{ outputSDR: SDR, headWeights: Array<Float32Array>, avgEntropy: number }}
   */
  computeFlashMultiHeadAttention(querySdr, keys = [], values = null, numHeads = 4, baseTemperature = 1.0) {
    const out = SDR.acquire();
    if (!querySdr || !keys || keys.length === 0) {
      return { outputSDR: out, headWeights: [], avgEntropy: 0 };
    }

    const valList = values && values.length === keys.length ? values : keys;
    const N = keys.length;
    const wordsPerHead = Math.max(1, Math.floor(8 / numHeads));
    const headDim = wordsPerHead * 32;
    const sqrtD = Math.sqrt(headDim);

    // Compute query entropy to modulate temperature dynamically
    const qEntropy = Bitwise.entropy(querySdr.b);
    const temperature = Math.max(0.1, baseTemperature * (0.8 + 0.4 * qEntropy));

    const headWeights = [];
    let totalEntropy = 0;
    const headOutputs = [];

    for (let h = 0; h < numHeads; h++) {
      const startWord = h * wordsPerHead;
      const endWord = Math.min(8, startWord + wordsPerHead);

      // Compute raw dot products for head h
      const logits = new Float32Array(N);
      let maxLogit = -Infinity;

      for (let i = 0; i < N; i++) {
        const kb = keys[i].b;
        const qb = querySdr.b;
        let matchBits = 0;
        let mismatchBits = 0;

        for (let w = startWord; w < endWord; w++) {
          const qWord = qb[w];
          const kWord = kb[w];
          matchBits += Sys.popcount32(qWord & kWord);
          mismatchBits += Sys.popcount32(qWord & ~kWord);
        }

        const score = (matchBits - mismatchBits) / (sqrtD * temperature);
        logits[i] = score;
        if (score > maxLogit) maxLogit = score;
      }

      // Softmax over keys
      let sumExp = 0;
      const weights = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        weights[i] = Math.exp(logits[i] - maxLogit);
        sumExp += weights[i];
      }

      // Normalize & compute head entropy
      let headEnt = 0;
      for (let i = 0; i < N; i++) {
        weights[i] = sumExp > 0 ? weights[i] / sumExp : 1.0 / N;
        if (weights[i] > 1e-6) {
          headEnt -= weights[i] * Math.log2(weights[i]);
        }
      }
      headWeights.push(weights);
      totalEntropy += headEnt;

      // Weighted superposition of values for head h
      const headSDR = SDR.acquire();
      for (let i = 0; i < N; i++) {
        const w = weights[i];
        if (w > 0.05) {
          const vb = valList[i].b;
          for (let wd = startWord; wd < endWord; wd++) {
            const mask = Sys.bitwiseSample(keys[i].hash ? keys[i].hash() ^ (h * 31 + wd) : wd, Math.min(1.0, w * 2.0));
            headSDR.b[wd] |= (vb[wd] & mask) >>> 0;
          }
        }
      }
      headOutputs.push(headSDR);
    }

    // Concatenate / bundle head outputs into final output SDR
    for (let h = 0; h < numHeads; h++) {
      const startWord = h * wordsPerHead;
      const endWord = Math.min(8, startWord + wordsPerHead);
      const hb = headOutputs[h].b;
      for (let wd = startWord; wd < endWord; wd++) {
        out.b[wd] = hb[wd] >>> 0;
      }
      SDR.release(headOutputs[h]);
    }

    out.sparsify(32);

    return {
      outputSDR: out,
      headWeights,
      avgEntropy: totalEntropy / numHeads
    };
  }
}

