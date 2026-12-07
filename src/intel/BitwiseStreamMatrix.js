import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../core/utils.js";
import { BelnapState, BitwiseFuzzyLogicGate } from "./BitwiseFuzzyLogicGate.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseStreamMatrix
 * 
 * 2048-Bit Wide SWAR Bitwise Parallel Stream Matrix Processor
 * 
 * Packs up to 8 parallel 256-bit cognitive streams into a contiguous 64-word Uint32Array
 * (256 bytes, cache-line & SIMD aligned). Enables true single-threaded parallel processing
 * of 8 cognitive paths simultaneously in unrolled CPU register loops with zero allocations.
 */
export class BitwiseStreamMatrix {
  /**
   * @param {number} [streamCapacity=8] Number of 256-bit streams (default: 8 streams = 2048 bits = 64 uint32 words)
   */
  constructor(streamCapacity = 8) {
    this.streamCapacity = streamCapacity;
    this.wordCount = streamCapacity * 8; // 8 uint32 words per 256-bit stream
    this.data = new Uint32Array(this.wordCount);
    
    // Scratchpad for zero-allocation results
    this._tempData = new Uint32Array(this.wordCount);
    this._popcounts = new Uint16Array(streamCapacity);
    this._belnapStates = new Uint8Array(streamCapacity);
    this._bitWeightScratch = new Float32Array(256);
    this._bitVoteScratch = new Uint8Array(256);
  }

  /**
   * Resets all bitstream registers to 0.
   */
  clear() {
    this.data.fill(0);
  }

  /**
   * Packs an array of up to 8 SDRs into the wide SWAR matrix.
   * @param {SDR[]} sdrs Array of SDRs
   * @returns {number} Number of streams packed
   */
  packStreams(sdrs) {
    this.clear();
    if (!sdrs || sdrs.length === 0) return 0;

    const count = Math.min(this.streamCapacity, sdrs.length);
    for (let s = 0; s < count; s++) {
      const sdr = sdrs[s];
      if (sdr && sdr.b) {
        const offset = s * 8;
        for (let w = 0; w < 8; w++) {
          this.data[offset + w] = sdr.b[w];
        }
      }
    }
    return count;
  }

  /**
   * Unpacks a specific 256-bit stream index into an output SDR.
   * @param {number} streamIndex 0..7
   * @param {SDR} outSDR Target SDR
   */
  unpackStream(streamIndex, outSDR) {
    if (streamIndex < 0 || streamIndex >= this.streamCapacity || !outSDR) return;
    const offset = streamIndex * 8;
    for (let w = 0; w < 8; w++) {
      outSDR.b[w] = this.data[offset + w];
    }
  }

  /**
   * Executes parallel bitwise AND across all 8 cognitive streams simultaneously.
   * @param {BitwiseStreamMatrix} other Matrix B
   * @param {BitwiseStreamMatrix} [outMatrix] Target output matrix
   */
  parallelAnd(other, outMatrix = this) {
    const a = this.data;
    const b = other.data;
    const out = outMatrix.data;
    const len = this.wordCount;

    // Unrolled SWAR 64-word loop
    for (let i = 0; i < len; i += 8) {
      out[i]     = a[i]     & b[i];
      out[i + 1] = a[i + 1] & b[i + 1];
      out[i + 2] = a[i + 2] & b[i + 2];
      out[i + 3] = a[i + 3] & b[i + 3];
      out[i + 4] = a[i + 4] & b[i + 4];
      out[i + 5] = a[i + 5] & b[i + 5];
      out[i + 6] = a[i + 6] & b[i + 6];
      out[i + 7] = a[i + 7] & b[i + 7];
    }
    return outMatrix;
  }

  /**
   * Executes parallel bitwise OR across all 8 cognitive streams simultaneously.
   * @param {BitwiseStreamMatrix} other Matrix B
   * @param {BitwiseStreamMatrix} [outMatrix] Target output matrix
   */
  parallelOr(other, outMatrix = this) {
    const a = this.data;
    const b = other.data;
    const out = outMatrix.data;
    const len = this.wordCount;

    for (let i = 0; i < len; i += 8) {
      out[i]     = a[i]     | b[i];
      out[i + 1] = a[i + 1] | b[i + 1];
      out[i + 2] = a[i + 2] | b[i + 2];
      out[i + 3] = a[i + 3] | b[i + 3];
      out[i + 4] = a[i + 4] | b[i + 4];
      out[i + 5] = a[i + 5] | b[i + 5];
      out[i + 6] = a[i + 6] | b[i + 6];
      out[i + 7] = a[i + 7] | b[i + 7];
    }
    return outMatrix;
  }

  /**
   * Executes parallel bitwise XOR across all 8 cognitive streams simultaneously (VSA Unbinding).
   * @param {BitwiseStreamMatrix} other Matrix B
   * @param {BitwiseStreamMatrix} [outMatrix] Target output matrix
   */
  parallelXor(other, outMatrix = this) {
    const a = this.data;
    const b = other.data;
    const out = outMatrix.data;
    const len = this.wordCount;

    for (let i = 0; i < len; i += 8) {
      out[i]     = a[i]     ^ b[i];
      out[i + 1] = a[i + 1] ^ b[i + 1];
      out[i + 2] = a[i + 2] ^ b[i + 2];
      out[i + 3] = a[i + 3] ^ b[i + 3];
      out[i + 4] = a[i + 4] ^ b[i + 4];
      out[i + 5] = a[i + 5] ^ b[i + 5];
      out[i + 6] = a[i + 6] ^ b[i + 6];
      out[i + 7] = a[i + 7] ^ b[i + 7];
    }
    return outMatrix;
  }

  /**
   * Calculates population counts for all 8 streams in SWAR time.
   * @returns {Uint16Array} Array of 8 popcounts
   */
  computePopcounts() {
    for (let s = 0; s < this.streamCapacity; s++) {
      this._popcounts[s] = Bitwise.popcount256(this.data, s * 8);
    }
    return this._popcounts;
  }

  /**
   * Audits Belnap 4-valued consistency across all 8 streams in parallel.
   * @param {BitwiseStreamMatrix} contextMatrix Target contextual expectations
   * @returns {Uint8Array} Belnap states for 8 streams (1=TRUE, 2=FALSE, 3=BOTH, 4=NEITHER)
   */
  parallelBelnapAudit(contextMatrix) {
    const ctxData = contextMatrix.data;
    for (let s = 0; s < this.streamCapacity; s++) {
      const offset = s * 8;
      const streamPop = Bitwise.popcount256(this.data, offset);
      const ctxPop = Bitwise.popcount256(ctxData, offset);
      const overlap = Bitwise.popcount256And(this.data, offset, ctxData, offset);

      const union = ctxPop + streamPop - overlap;
      const coherence = union > 0 ? (overlap / union) : 0;
      const posEv = coherence;
      const negEv = (streamPop < 10 || streamPop > 200) ? 0.75 : Math.max(0, 1.0 - (overlap / Math.max(1, ctxPop)));

      const belnap = BitwiseFuzzyLogicGate.classifyBelnapState(posEv, negEv, 0.5);
      if (belnap.state === BelnapState.BOTH) this._belnapStates[s] = 3;
      else if (belnap.state === BelnapState.FALSE) this._belnapStates[s] = 2;
      else if (belnap.state === BelnapState.TRUE) this._belnapStates[s] = 1;
      else this._belnapStates[s] = 4;
    }
    return this._belnapStates;
  }

  /**
   * Executes 1 parallel inference step across all 8 streams using relationSDR binding.
   * Performs VSA circular binding (A_i ^ R), non-linear bitwise KAN approximation, and sparsification.
   * @param {SDR} relationSDR Relation vector
   */
  parallelChainInferenceStep(relationSDR) {
    if (!relationSDR || !relationSDR.b) return;
    const relWords = relationSDR.b;

    for (let s = 0; s < this.streamCapacity; s++) {
      const offset = s * 8;
      // 1. Bitwise VSA Binding
      for (let w = 0; w < 8; w++) {
        this.data[offset + w] ^= relWords[w];
      }
      // 2. Non-linear bitwise KAN approximation in-place
      for (let w = 0; w < 8; w++) {
        const val = this.data[offset + w];
        this.data[offset + w] = ((val << 1) | (val >>> 31)) ^ (val & 0x55555555);
      }
    }
  }

  /**
   * Calculates parallel bitwise entailment scores across all 8 reasoning streams.
   * @param {BitwiseStreamMatrix} prevMatrix Previous step matrix
   * @returns {Float32Array} Entailment scores for 8 streams
   */
  parallelEntailment(prevMatrix) {
    const scores = new Float32Array(this.streamCapacity);
    const pData = prevMatrix.data;

    for (let s = 0; s < this.streamCapacity; s++) {
      const offset = s * 8;
      const overlap = Bitwise.popcount256And(pData, offset, this.data, offset);
      const prevPop = Bitwise.popcount256(pData, offset);

      scores[s] = prevPop > 0 ? (overlap / prevPop) : 1.0;
    }

    return scores;
  }

  /**
   * Computes parallel bitwise fitness scores across all 8 hypothetical logic branches in $O(1)$ SWAR time.
   * Eliminates sequential JS object allocation and loop overhead.
   * @param {SDR} ctxSDR Active working memory contextual SDR
   * @returns {Float32Array} Fitness scores for all streams
   */
  parallelEvaluateFitness(ctxSDR) {
    const scores = new Float32Array(this.streamCapacity);
    if (!ctxSDR || !ctxSDR.b) {
      for (let s = 0; s < this.streamCapacity; s++) {
        scores[s] = 1.0;
      }
      return scores;
    }

    const cWords = ctxSDR.b;
    const ctxPop = Bitwise.popcount256(cWords, 0);

    for (let s = 0; s < this.streamCapacity; s++) {
      const offset = s * 8;
      const overlap = Bitwise.popcount256And(this.data, offset, cWords, 0);
      const sPop = Bitwise.popcount256(this.data, offset);

      const union = sPop + ctxPop - overlap;
      const jaccard = union > 0 ? (overlap / union) : 0;
      scores[s] = jaccard * 0.8 + (overlap > 0 ? 0.2 : 0);
    }
    return scores;
  }

  /**
   * Condenses branches into 1 optimal consensus SDR using SWAR fitness-weighted bit superposition.
   * Ensures high-fitness reasoning paths contribute higher vote weight.
   * Utilizes zero-allocation scratchpads and sparse Kernighan bit extraction.
   * @param {Float32Array} fitnessScores Fitness scores for each stream
   * @param {SDR} outSDR Output consensus SDR
   * @returns {number} Total fitness weight merged
   */
  condenseToFitnessWeightedConsensusSDR(fitnessScores, outSDR) {
    if (!outSDR) return 0;
    outSDR.clear();

    const bitWeights = this._bitWeightScratch;
    bitWeights.fill(0);
    let totalWeight = 0;

    const maxStreams = fitnessScores ? Math.min(this.streamCapacity, fitnessScores.length) : this.streamCapacity;

    for (let s = 0; s < maxStreams; s++) {
      if (this._belnapStates[s] === 3 || this._belnapStates[s] === 2) continue; // Skip false/contradicted
      const weight = fitnessScores && fitnessScores[s] !== undefined ? fitnessScores[s] : 1.0;
      if (weight <= 0) continue;

      let streamHasBits = false;
      const offset = s * 8;
      for (let w = 0; w < 8; w++) {
        let val = this.data[offset + w];
        if (val === 0) continue;
        streamHasBits = true;

        const base = w * 32;
        // Fast sparse Kernighan bit extraction loop (runs only O(active_bits) times)
        while (val !== 0) {
          const lsb = val & -val;
          const bitPos = 31 - Math.clz32(lsb);
          bitWeights[base + bitPos] += weight;
          val &= (val - 1);
        }
      }

      if (streamHasBits) {
        totalWeight += weight;
      }
    }

    const threshold = totalWeight * 0.35;
    for (let w = 0; w < 8; w++) {
      let word = 0;
      const base = w * 32;
      for (let b = 0; b < 32; b++) {
        if (bitWeights[base + b] >= threshold) {
          word |= (1 << b);
        }
      }
      outSDR.b[w] = word >>> 0;
    }

    return totalWeight;
  }

  /**
   * Condenses the 8 parallel streams into 1 optimal 256-bit consensus SDR
   * via column-wise SWAR majority voting across uncontradicted streams.
   * Utilizes zero-allocation scratchpads and sparse Kernighan bit extraction.
   * @param {SDR} outSDR Target output SDR
   * @returns {number} Number of valid uncontradicted streams voting
   */
  condenseToConsensusSDR(outSDR, options = {}) {
    if (!outSDR) return 0;
    outSDR.clear();

    const bitVotes = this._bitVoteScratch;
    bitVotes.fill(0);
    let validStreams = 0;

    for (let s = 0; s < this.streamCapacity; s++) {
      // Exclude streams flagged as contradictory (3) or false (2)
      if (this._belnapStates[s] === 3 || this._belnapStates[s] === 2) {
        continue;
      }
      validStreams++;
      const offset = s * 8;
      for (let w = 0; w < 8; w++) {
        let val = this.data[offset + w];
        if (val === 0) continue;

        const base = w * 32;
        // Fast sparse Kernighan bit extraction loop
        while (val !== 0) {
          const lsb = val & -val;
          const bitPos = 31 - Math.clz32(lsb);
          bitVotes[base + bitPos]++;
          val &= (val - 1);
        }
      }
    }

    const voteThreshold = Math.max(1, Math.floor(validStreams * 0.40));
    for (let w = 0; w < 8; w++) {
      let word = 0;
      const base = w * 32;
      for (let b = 0; b < 32; b++) {
        if (bitVotes[base + b] >= voteThreshold) {
          word |= (1 << b);
        }
      }
      outSDR.b[w] = word >>> 0;
    }

    const streamSentence = `Bitwise Stream Matrix Consensus: Condensation of ${this.streamCapacity} parallel 256-bit streams yielded consensus SDR with ${validStreams} uncontradicted voting streams.`;

    if (options.graph && validStreams > 0) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        streamSentence,
        options.graph,
        { blf: 0.94, streamMatrixConsensus: true }
      );
    }

    outSDR.streamSentence = streamSentence;
    return validStreams;
  }
}
