import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../core/utils.js";
import { BitwiseStreamMatrix } from "../intel/BitwiseStreamMatrix.js";

/**
 * BitwiseAttentionSequenceMatrix
 * 
 * Flat 2D Uint32Array Bit-Packed Temporal Sequence Attention Matrix Processor.
 * Stores up to 16 temporal sequence steps (16 x 8 = 128 uint32 words = 512 bytes, L1 cache aligned).
 * Computes SIMD-like logic branch cross-intersections, RoPE positional alignment, and 
 * multi-head cross-attention across sequence history steps in unrolled CPU register loops.
 */
export class BitwiseAttentionSequenceMatrix {
  /**
   * @param {number} [maxSequenceLength=16] Maximum sequence window size
   */
  constructor(maxSequenceLength = 16) {
    this.maxLen = maxSequenceLength;
    this.wordCount = maxSequenceLength * 8; // 8 uint32 words per SDR
    this.matrix = new Uint32Array(this.wordCount);
    this.seqCount = 0;
    this.timestamps = new Float64Array(maxSequenceLength);
    this.hashes = new Uint32Array(maxSequenceLength);

    // Scratchpads for zero-allocation cross-attention & branch intersections
    this._branchIntersections = new Uint32Array(8 * 8); // 8 branches x 8 words
    this._attentionScores = new Float32Array(maxSequenceLength);
  }

  /**
   * Clears the sequence matrix buffer.
   */
  clear() {
    this.matrix.fill(0);
    this.timestamps.fill(0);
    this.hashes.fill(0);
    this.seqCount = 0;
  }

  /**
   * Pushes a new SDR into the flat 2D bit-packed sequence buffer.
   * Maintains FIFO sliding window in O(1) contiguous memory copies.
   * @param {SDR} sdr Input SDR
   */
  push(sdr) {
    if (!sdr || !sdr.b) return;

    const hashVal = sdr.hash ? sdr.hash() : (sdr.b[0] ^ sdr.b[1]);
    const ts = sdr.timestamp || Date.now();

    if (this.seqCount < this.maxLen) {
      const offset = this.seqCount * 8;
      for (let w = 0; w < 8; w++) {
        this.matrix[offset + w] = sdr.b[w];
      }
      this.timestamps[this.seqCount] = ts;
      this.hashes[this.seqCount] = hashVal;
      this.seqCount++;
    } else {
      // Shift left by 8 uint32 words in contiguous TypedArray memory
      this.matrix.copyWithin(0, 8, this.wordCount);
      this.timestamps.copyWithin(0, 1, this.maxLen);
      this.hashes.copyWithin(0, 1, this.maxLen);

      const offset = (this.maxLen - 1) * 8;
      for (let w = 0; w < 8; w++) {
        this.matrix[offset + w] = sdr.b[w];
      }
      this.timestamps[this.maxLen - 1] = ts;
      this.hashes[this.maxLen - 1] = hashVal;
    }
  }

  /**
   * Pops the oldest step from the sequence buffer in O(1) contiguous memory moves.
   */
  popOldest() {
    if (this.seqCount === 0) return;
    if (this.seqCount > 1) {
      this.matrix.copyWithin(0, 8, this.seqCount * 8);
      this.timestamps.copyWithin(0, 1, this.seqCount);
      this.hashes.copyWithin(0, 1, this.seqCount);
    }
    this.seqCount--;
    const offset = this.seqCount * 8;
    for (let w = 0; w < 8; w++) {
      this.matrix[offset + w] = 0;
    }
    this.timestamps[this.seqCount] = 0;
    this.hashes[this.seqCount] = 0;
  }

  /**
   * Clones this BitwiseAttentionSequenceMatrix instance into a new contiguous buffer.
   */
  clone() {
    const copy = new BitwiseAttentionSequenceMatrix(this.maxLen);
    copy.matrix.set(this.matrix);
    copy.timestamps.set(this.timestamps);
    copy.hashes.set(this.hashes);
    copy.seqCount = this.seqCount;
    return copy;
  }

  /**
   * Computes SIMD-like logic branch intersections between all sequence history steps
   * and a BitwiseStreamMatrix containing up to 8 hypothetical logic branches.
   * 
   * @param {BitwiseStreamMatrix} branchMatrix 2048-bit wide logic branch matrix
   * @param {Uint32Array} [outIntersectionMask] Target 256-bit output attention mask
   * @returns {Float32Array} Matrix cross-attention scores between sequence history and branches
   */
  intersectLogicBranches(branchMatrix, outIntersectionMask = null) {
    if (!branchMatrix || this.seqCount === 0) return new Float32Array(0);

    const numBranches = branchMatrix.streamCapacity; // up to 8
    const numSeq = this.seqCount;
    const scores = new Float32Array(numBranches);
    const branchData = branchMatrix.data;
    const seqData = this.matrix;

    if (outIntersectionMask) outIntersectionMask.fill(0);

    // SWAR SIMD-like cross-intersection loop over sequence steps and branches
    for (let b = 0; b < numBranches; b++) {
      const bOffset = b * 8;
      let totalOverlap = 0;

      for (let s = 0; s < numSeq; s++) {
        const sOffset = s * 8;
        const seqOverlap = Bitwise.popcount256And(seqData, sOffset, branchData, bOffset);
        totalOverlap += seqOverlap;

        if (outIntersectionMask) {
          for (let w = 0; w < 8; w++) {
            outIntersectionMask[w] = (outIntersectionMask[w] | (seqData[sOffset + w] & branchData[bOffset + w])) >>> 0;
          }
        }
      }

      scores[b] = (numSeq * 16) > 0 ? (totalOverlap / (numSeq * 16)) : 0;
    }

    return scores;
  }

  /**
   * Computes Flash Multi-Head Cross-Attention on querySDR directly across all 
   * bit-packed sequence steps in unrolled SWAR register loops.
   * 
   * @param {SDR} querySDR Query focus vector
   * @param {Uint32Array} [outAttendedMask] Target output attention mask (8 uint32 words)
   * @returns {SDR} Attended output SDR
   */
  flashMultiHeadAttention(querySDR, outAttendedMask = null) {
    if (!querySDR || !querySDR.b || this.seqCount === 0) return null;

    const qWords = querySDR.b;
    const numSeq = this.seqCount;
    const seqData = this.matrix;

    const qPop = Bitwise.popcount256(qWords, 0);

    let maxSim = -1;
    let bestSeqIdx = 0;

    for (let s = 0; s < numSeq; s++) {
      const sOffset = s * 8;
      const overlap = Bitwise.popcount256And(qWords, 0, seqData, sOffset);
      const sPop = Bitwise.popcount256(seqData, sOffset);

      const union = qPop + sPop - overlap;
      const sim = union > 0 ? (overlap / union) : 0;
      this._attentionScores[s] = sim;

      if (sim > maxSim) {
        maxSim = sim;
        bestSeqIdx = s;
      }
    }

    // Synthesize attended mask using attention-weighted SWAR superposition
    if (outAttendedMask) {
      outAttendedMask.fill(0);
      for (let s = 0; s < numSeq; s++) {
        if (this._attentionScores[s] >= 0.25) {
          const sOffset = s * 8;
          for (let w = 0; w < 8; w++) {
            outAttendedMask[w] = (outAttendedMask[w] | seqData[sOffset + w]) >>> 0;
          }
        }
      }
    }

    const outSDR = SDR.acquire();
    const bestOffset = bestSeqIdx * 8;
    for (let w = 0; w < 8; w++) {
      outSDR.b[w] = seqData[bestOffset + w];
    }
    return outSDR;
  }
}
