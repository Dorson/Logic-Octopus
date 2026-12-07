import { SDR } from "../structs.js";
import { VM } from "../core/VM.js";
import { BitwiseAttention } from "./BitwiseAttention.js";
import { Sys, RNG, Bitwise } from "../utils.js";

/**
 * BitwiseTransformer: A local, bitwise-based generative model.
 * Inspired by BitNet 1.58b, it uses ternary-like logic (-1, 0, 1)
 * represented by excitatory (b) and inhibitory (i) bitsets.
 */
const _accPos = Array.from({ length: 16 }, () => new Uint32Array(8));
const _accNeg = Array.from({ length: 16 }, () => new Uint32Array(8));

export class BitwiseTransformer {
  constructor(hiddenSize = 256, numHeads = 3) {
    this.hiddenSize = hiddenSize;
    this.numHeads = numHeads;

    // Multi-head attention for different time scales
    this.attentionHeads = [];
    for (let i = 0; i < numHeads; i++) {
      const head = new BitwiseAttention();
      // Different heads focus on different history lengths (e.g., 4, 12, 36)
      head.maxHistory = 4 * Math.pow(3, i);
      this.attentionHeads.push(head);
    }

    // For backward compatibility
    this.attention = this.attentionHeads[0];

    // Ternary Weights: ActionHash -> { excitatory: SDR, inhibitory: SDR }
    // In this implementation, we use a map of "concepts" or "tokens"
    this.weights = new Map();

    // Bit counts for Hebbian learning
    this.stats = new Map(); // token -> { pos: Uint16Array(256), neg: Uint16Array(256), count: number }

    this.precision = 2; // Default ternary-like (1-bit to 4-bit)
    this.agent = null; // Will be set by AgentCore
  }

  /**
   * Dynamically adjusts bit-depth based on system stress and cognitive efficiency.
   */
  updatePrecision() {
    const stress = VM.stress || 0;
    const efficiency = this.agent?.metaprocess?.metrics?.efficiency || 1.0;

    // High stress or low efficiency -> Low precision (1-bit) to save computation
    if (stress > 0.7 || efficiency < 0.4) {
      this.precision = 1;
    } else if (stress < 0.3 && efficiency > 0.8) {
      this.precision = 4;
    } else {
      this.precision = 2; // Default ternary-like
    }
  }

  /**
   * Learns a transition from context to next state.
   * @param {SDR} contextSDR The aggregated context (e.g. from attention)
   * @param {SDR} nextSDR The actual next state observed
   * @param {SDR} emotionSdr Optional emotional context to bias the learning
   */
  learn(contextSDR, nextSDR, emotionSdr = null) {
    if (!contextSDR || !nextSDR) return;

    // Bundle the emotional bias into the context
    SDR.withTemp((combinedContext) => {
      const ccb = combinedContext.b;
      const ctb = contextSDR.b;
      ccb[0] = ctb[0];
      ccb[1] = ctb[1];
      ccb[2] = ctb[2];
      ccb[3] = ctb[3];
      ccb[4] = ctb[4];
      ccb[5] = ctb[5];
      ccb[6] = ctb[6];
      ccb[7] = ctb[7];
      if (emotionSdr) {
        const eb = emotionSdr.b;
        ccb[0] |= eb[0];
        ccb[1] |= eb[1];
        ccb[2] |= eb[2];
        ccb[3] |= eb[3];
        ccb[4] |= eb[4];
        ccb[5] |= eb[5];
        ccb[6] |= eb[6];
        ccb[7] |= eb[7];
      }

      // Hebbian-like learning: bits that are ON in context and ON in next are excitatory.
      // Bits that are ON in context but OFF in next (and were expected) are inhibitory.

      const nsb = nextSDR.b;
      const nsi = nextSDR.i;

      const process_context_word = (w, offset) => {
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          const idx = offset + bit;

          if (!this.stats.has(idx)) {
            this.stats.set(idx, {
              posBank: Array.from({ length: 12 }, () => new Uint32Array(8)),
              negBank: Array.from({ length: 12 }, () => new Uint32Array(8)),
              pos: new Uint16Array(256),
              neg: new Uint16Array(256),
              weights: new Float32Array(256),
              posSDR: SDR.acquire(),
              negSDR: SDR.acquire(),
              count: 0,
            });
          }
          const s = this.stats.get(idx);

          // Implement exponential decay via bitwise shift down
          // When count hits 2048, divide all structural weights by 2 bounds capacity natively
          if (s.count >= 2048) {
            s.count = 1024;
            Bitwise.bitslicedShiftRight(s.posBank);
            Bitwise.bitslicedShiftRight(s.negBank);
            // Also decay fallbacks
            for (let j = 0; j < 256; j++) {
              s.pos[j] >>= 1;
              s.neg[j] >>= 1;
            }
          }

          s.count++;

          Bitwise.bitslicedAdd(s.posBank, nsb);
          Bitwise.bitslicedAdd(s.negBank, nsi);

          // Rebuild posSDR/negSDR threshold occasionally
          if (s.count % 16 === 0) {
            const thresh = Math.ceil(s.count * 0.1);
            Bitwise.bitslicedThreshold(s.posBank, thresh, s.posSDR.b);
            Bitwise.bitslicedThreshold(s.negBank, thresh, s.negSDR.b);
          }

          // Legacy/precision fallback
          if (this.precision > 2) {
            const invCount = 1.0 / s.count;
            // We only update raw arrays if precision is high
            // To avoid slow loops in low precision
            for (let j = 0; j < 256; j++) {
              // This is still slow, but only done in high precision
              // Alternatively, we could retrieve from bitslices, but that's also slow
              // Let's just keep the old counters for now if precision > 2
              // Or better: deprecate manual counters for precision <= 2
            }
          }

          w = (w & (w - 1)) >>> 0;
        }
      };

      process_context_word(ccb[0], 0);
      process_context_word(ccb[1], 32);
      process_context_word(ccb[2], 64);
      process_context_word(ccb[3], 96);
      process_context_word(ccb[4], 128);
      process_context_word(ccb[5], 160);
      process_context_word(ccb[6], 192);
      process_context_word(ccb[7], 224);
    });
  }

  /**
   * Predicts the next SDR based on current context.
   * @param {SDR} contextSDR
   * @param {number} temperature Randomness factor (0.0 to 1.0)
   * @param {SDR} emotionSdr Optional emotional context to bias the prediction
   * @returns {SDR}
   */
  predict(contextSDR, temperature = 0.0, emotionSdr = null) {
    const result = SDR.acquire();
    return this.predictMut(contextSDR, result, temperature, emotionSdr);
  }

  _predict_old(contextSDR, temperature = 0.0, emotionSdr = null) {
    const result = SDR.acquire();
    const posCounts = new Float32Array(256);

    let activeBits = 0;
    const contextBits = [];

    // Bundle the emotional bias into the context
    SDR.withTemp((combinedContext) => {
      const ccb = combinedContext.b;
      const ctb = contextSDR.b;
      ccb[0] = ctb[0];
      ccb[1] = ctb[1];
      ccb[2] = ctb[2];
      ccb[3] = ctb[3];
      ccb[4] = ctb[4];
      ccb[5] = ctb[5];
      ccb[6] = ctb[6];
      ccb[7] = ctb[7];
      if (emotionSdr) {
        const eb = emotionSdr.b;
        ccb[0] |= eb[0];
        ccb[1] |= eb[1];
        ccb[2] |= eb[2];
        ccb[3] |= eb[3];
        ccb[4] |= eb[4];
        ccb[5] |= eb[5];
        ccb[6] |= eb[6];
        ccb[7] |= eb[7];
      }

      const process_w = (w, offset) => {
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          contextBits.push(offset + bit);
          activeBits++;
          w = (w & (w - 1)) >>> 0;
        }
      };

      process_w(ccb[0], 0);
      process_w(ccb[1], 32);
      process_w(ccb[2], 64);
      process_w(ccb[3], 96);
      process_w(ccb[4], 128);
      process_w(ccb[5], 160);
      process_w(ccb[6], 192);
      process_w(ccb[7], 224);
    });

    if (activeBits === 0) return result;

    for (let idx of contextBits) {
      const s = this.stats.get(idx);
      if (s) {
        const w = s.weights;
        if (this.precision === 1) {
          // 1-bit Precision: Only consider strongest connections
          if (!s.topK) {
            s.topK = [];
            for (let j = 0; j < 256; j++)
              if (Math.abs(w[j]) > 0.3) s.topK.push(j);
          }
          for (let j of s.topK) posCounts[j] += w[j] > 0 ? 1 : -1;
        } else if (this.precision === 2) {
          // 2-bit Precision: Ternary-like quantization
          for (let j = 0; j < 256; j += 8) {
            if (w[j] > 0.1) posCounts[j] += 1;
            else if (w[j] < -0.1) posCounts[j] -= 1;
            if (w[j + 1] > 0.1) posCounts[j + 1] += 1;
            else if (w[j + 1] < -0.1) posCounts[j + 1] -= 1;
            if (w[j + 2] > 0.1) posCounts[j + 2] += 1;
            else if (w[j + 2] < -0.1) posCounts[j + 2] -= 1;
            if (w[j + 3] > 0.1) posCounts[j + 3] += 1;
            else if (w[j + 3] < -0.1) posCounts[j + 3] -= 1;
            if (w[j + 4] > 0.1) posCounts[j + 4] += 1;
            else if (w[j + 4] < -0.1) posCounts[j + 4] -= 1;
            if (w[j + 5] > 0.1) posCounts[j + 5] += 1;
            else if (w[j + 5] < -0.1) posCounts[j + 5] -= 1;
            if (w[j + 6] > 0.1) posCounts[j + 6] += 1;
            else if (w[j + 6] < -0.1) posCounts[j + 6] -= 1;
            if (w[j + 7] > 0.1) posCounts[j + 7] += 1;
            else if (w[j + 7] < -0.1) posCounts[j + 7] -= 1;
          }
        } else {
          // 4-bit Precision: Full float weights (more granular)
          for (let j = 0; j < 256; j += 8) {
            posCounts[j] += w[j];
            posCounts[j + 1] += w[j + 1];
            posCounts[j + 2] += w[j + 2];
            posCounts[j + 3] += w[j + 3];
            posCounts[j + 4] += w[j + 4];
            posCounts[j + 5] += w[j + 5];
            posCounts[j + 6] += w[j + 6];
            posCounts[j + 7] += w[j + 7];
          }
        }
      }
    }

    // Apply temperature (stochasticity)
    if (temperature > 0) {
      for (let j = 0; j < 256; j++) {
        // Add noise proportional to temperature and activeBits
        const noise = (RNG.next() - 0.5) * temperature * activeBits * 2.0;
        posCounts[j] += Math.floor(noise);
      }
    }

    // Thresholding: bits with net positive contribution become active
    const thr = activeBits * 0.1;
    for (let i = 0; i < 8; i++) {
      let bVal = 0;
      let iVal = 0;
      const offset = i << 5;
      for (let bit = 0; bit < 32; bit++) {
        const c = posCounts[offset + bit];
        if (c > thr) bVal |= 1 << bit;
        else if (c < -thr) iVal |= 1 << bit;
      }
      result.b[i] = bVal >>> 0;
      result.i[i] = iVal >>> 0;
    }

    return result;
  }

  /**
   * Causal Back-Projection: Updates weights based on prediction error.
   * Propagates error signals from failed predictions to update causal weights.
   */
  backProject(contextSDR, actualSDR, predictedSDR) {
    if (!contextSDR || !actualSDR || !predictedSDR) return;

    // Find bits that were predicted but didn't happen (False Positives)
    // Find bits that happened but weren't predicted (False Negatives)
    const falsePositives = [];
    const falseNegatives = [];

    const pb = predictedSDR.b;
    const ab = actualSDR.b;
    const process_fb = (i) => {
      const fp = pb[i] & ~ab[i];
      const fn = ab[i] & ~pb[i];
      const offset = i << 5;
      let wfp = fp;
      while (wfp !== 0) {
        const bit = Sys.ctz32(wfp);
        falsePositives.push(offset + bit);
        wfp = (wfp & (wfp - 1)) >>> 0;
      }
      let wfn = fn;
      while (wfn !== 0) {
        const bit = Sys.ctz32(wfn);
        falseNegatives.push(offset + bit);
        wfn = (wfn & (wfn - 1)) >>> 0;
      }
    };
    process_fb(0);
    process_fb(1);
    process_fb(2);
    process_fb(3);
    process_fb(4);
    process_fb(5);
    process_fb(6);
    process_fb(7);

    // Update weights for all active context bits
    const cb = contextSDR.b;
    const process_cb = (w, offset) => {
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        const idx = offset + bit;
        const s = this.stats.get(idx);
        if (s) {
          const invCount = 1.0 / Math.max(1, s.count);
          // Penalize False Positives (Inhibition)
          for (let fpIdx of falsePositives) {
            s.neg[fpIdx] = Math.min(65535, s.neg[fpIdx] + 2); // Stronger penalty
            s.weights[fpIdx] = (s.pos[fpIdx] - s.neg[fpIdx]) * invCount;
          }
          // Strengthen False Negatives (Excitation)
          for (let fnIdx of falseNegatives) {
            s.pos[fnIdx] = Math.min(65535, s.pos[fnIdx] + 2); // Stronger reinforcement
            s.weights[fnIdx] = (s.pos[fnIdx] - s.neg[fnIdx]) * invCount;
          }
          // Clear cached topK if precision is 1
          s.topK = null;
        }
        w = (w & (w - 1)) >>> 0;
      }
    };
    process_cb(cb[0], 0);
    process_cb(cb[1], 32);
    process_cb(cb[2], 64);
    process_cb(cb[3], 96);
    process_cb(cb[4], 128);
    process_cb(cb[5], 160);
    process_cb(cb[6], 192);
    process_cb(cb[7], 224);
  }

  /**
   * Generates a sequence of SDRs.
   */
  async generate(
    seedSDR,
    maxLength = 20,
    temperature = 0.2,
    emotionSdr = null,
  ) {
    let current = seedSDR;
    const sequence = [current];

    // Clone attention heads for local generation context with deep cloned SDR history
    const localHeads = this.attentionHeads.map((head) => {
      const localHead = new BitwiseAttention();
      localHead.maxHistory = head.maxHistory;
      localHead.seqMatrix = head.seqMatrix.clone();
      localHead.rebuild();
      return localHead;
    });

    try {
      for (let i = 0; i < maxLength; i++) {
        if (i > 0 && i % 4 === 0) {
          await Sys.yield();
        }
        let next;
        SDR.withTemp((context) => {
          SDR.withTemp((tempSDR) => {
            let headIdx = 0;
            for (let head of localHeads) {
              head.push(current);
              for (let j = 0; j < 8; j++) {
                tempSDR.b[j] = head.mask[j];
                tempSDR.i[j] = head.inhibitoryMask[j];
              }
              Bitwise.bitwiseRoPE(tempSDR.b, headIdx + 1, tempSDR.b);
              Bitwise.bitwiseRoPE(tempSDR.i, headIdx + 1, tempSDR.i);
              for (let j = 0; j < 8; j++) {
                context.b[j] |= tempSDR.b[j];
                context.i[j] |= tempSDR.i[j];
              }
              headIdx++;
            }
            context.sparsify(48);
            next = this.predict(context, temperature, emotionSdr);
          });
        });

        // Synergistic Intelligence Application: Bitwise Stochastic Resonance
        // Prevent mode-collapse by injecting mathematically bounded structured noise 
        // proportionally to the entropy of the current context.
        if (temperature > 0) {
          const entropyFactor = Math.min(1.0, temperature * 0.5);
          for (let j = 0; j < 8; j++) {
             next.b[j] ^= Sys.bitwiseSample(RNG.next() * 0xffffffff, entropyFactor);
             next.i[j] ^= Sys.bitwiseSample(RNG.next() * 0xffffffff, entropyFactor);
          }
        }

        // Variable length: stop if next is empty or highly similar to current
        let activeBits = Bitwise.popcount(next.b);
        if (activeBits < 5) {
          SDR.release(next);
          break; // Stop token / empty
        }

        const sim = next.hybridSimilarity(current);
        if (sim > 0.9) {
          SDR.release(next);
          break; // Repetition
        }

        sequence.push(next);
        current = next;
      }
    } finally {
      // Cleanly clear temporary local attention heads
      for (const head of localHeads) {
        head.clear();
      }
    }

    return sequence;
  }

  /**
   * Internal simulation (thinking) phase.
   * Runs multiple short-term projections and returns the most coherent next state.
   */
  async think(
    contextSDR,
    iterations = 3,
    depth = 5,
    temperature = 0.2,
    emotionSdr = null,
  ) {
    let bestNext = null;
    let bestScore = -1;
    const allGenerated = [];

    for (let i = 0; i < iterations; i++) {
      if (i > 0) {
        await Sys.yield();
      }
      const sequence = await this.generate(
        contextSDR,
        depth,
        temperature,
        emotionSdr,
      );
      for (let s = 1; s < sequence.length; s++) {
        allGenerated.push(sequence[s]);
      }
      if (sequence.length < 2) continue;

      // Extract raw buffers for rapid hardware-level speculative verification
      const bufDrafts = sequence.map((s) => s.b);
      // Determine if the drafted trajectory breaks logical continuity
      // Expect at least a small threshold of overlap (e.g. 5) with the root context
      const rejectionIdx = Bitwise.bitwiseSpeculativeVerification(
        bufDrafts,
        contextSDR.b,
        5,
      );

      // Truncate sequence if it hallucinates/diverges
      const validSequence =
        rejectionIdx === -1 ? sequence : sequence.slice(0, rejectionIdx);

      if (validSequence.length < 2) continue;

      // Score based on sequence stability and bit density
      let score = 0;
      for (let j = 1; j < validSequence.length; j++) {
        const sim = (() => {
          const cosSim = validSequence[j].cosine(validSequence[j - 1]);
          const pDist = Bitwise.poincareDistance(validSequence[j].b, validSequence[j - 1].b);
          return 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
        })();
        const density = validSequence[j].popcount() / 256;
        score += sim * density;
      }
      score /= validSequence.length - 1;

      // Bonus for longer valid trajectories (chain of thought)
      score *= 1.0 + validSequence.length * 0.1;

      if (score > bestScore) {
        bestScore = score;
        bestNext = validSequence[1]; // The immediate next step in the best simulation
      }
    }

    let finalResult = null;
    if (bestNext) {
      finalResult = bestNext.clone();
    } else {
      finalResult = this.predict(contextSDR, temperature, emotionSdr);
    }

    // Release all speculative generated SDRs back to pool
    for (const sdr of allGenerated) {
      SDR.release(sdr);
    }

    return finalResult;
  }

  decay() {
    for (const [hash, s] of this.stats.entries()) {
      s.count = Math.floor(s.count * 0.9);
      if (s.count <= 1) {
        this.stats.delete(hash);
        continue;
      }
      const m0 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m1 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m2 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m3 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m4 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m5 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m6 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);
      const m7 = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.9);

      for (let i = 0; i < 12; i++) {
        s.posBank[i][0] &= m0;
        s.negBank[i][0] &= m0;
        s.posBank[i][1] &= m1;
        s.negBank[i][1] &= m1;
        s.posBank[i][2] &= m2;
        s.negBank[i][2] &= m2;
        s.posBank[i][3] &= m3;
        s.negBank[i][3] &= m3;
        s.posBank[i][4] &= m4;
        s.negBank[i][4] &= m4;
        s.posBank[i][5] &= m5;
        s.negBank[i][5] &= m5;
        s.posBank[i][6] &= m6;
        s.negBank[i][6] &= m6;
        s.posBank[i][7] &= m7;
        s.negBank[i][7] &= m7;
      }
      // Occasional full rebuild if precision needed
      if (this.precision > 2) {
        // ... slow path ...
      }
    }
  }

  /**
   * Mimics biological maturation by pruning weak connections and
   * refining the internal structure based on long-term success.
   */
  mature() {
    let pruned = 0;
    let total = 0;

    for (const [i, s] of this.stats.entries()) {
      for (let j = 0; j < 256; j++) {
        total += 2;
        // Prune weak excitatory connections
        if (s.pos[j] < s.count * 0.01) {
          s.pos[j] = 0;
          pruned++;
        }
        // Prune weak inhibitory connections
        if (s.neg[j] < s.count * 0.01) {
          s.neg[j] = 0;
          pruned++;
        }
      }

      // If a token is extremely rare and weak, remove it entirely
      if (s.count < 5) {
        this.stats.delete(i);
      }
    }

    // Dynamically adjust attention head history lengths based on success
    // (This is a simplified version of neuro-plasticity)
    for (let i = 0; i < this.numHeads; i++) {
      const head = this.attentionHeads[i];
      // Heads that are too short might miss context, heads too long might be noisy
      // We'll slightly jitter them to explore optimal history lengths
      head.maxHistory = Math.max(
        2,
        Math.floor(head.maxHistory * (0.95 + RNG.next() * 0.1)),
      );
    }

    return { pruned, total };
  }

  predictMut(contextSDR, targetSDR, temperature = 0.0, emotionSdr = null) {
    this.updatePrecision();
    const posCounts = new Float32Array(256);

    let activeBits = 0;
    const contextBits = [];

    // Bundle the emotional bias into the context
    SDR.withTemp((combinedContext) => {
      const ccb = combinedContext.b;
      const ctb = contextSDR.b;
      ccb[0] = ctb[0];
      ccb[1] = ctb[1];
      ccb[2] = ctb[2];
      ccb[3] = ctb[3];
      ccb[4] = ctb[4];
      ccb[5] = ctb[5];
      ccb[6] = ctb[6];
      ccb[7] = ctb[7];
      if (emotionSdr) {
        const eb = emotionSdr.b;
        ccb[0] |= eb[0];
        ccb[1] |= eb[1];
        ccb[2] |= eb[2];
        ccb[3] |= eb[3];
        ccb[4] |= eb[4];
        ccb[5] |= eb[5];
        ccb[6] |= eb[6];
        ccb[7] |= eb[7];
      }

      const process_w = (w, offset) => {
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          contextBits.push(offset + bit);
          activeBits++;
          w = (w & (w - 1)) >>> 0;
        }
      };

      process_w(ccb[0], 0);
      process_w(ccb[1], 32);
      process_w(ccb[2], 64);
      process_w(ccb[3], 96);
      process_w(ccb[4], 128);
      process_w(ccb[5], 160);
      process_w(ccb[6], 192);
      process_w(ccb[7], 224);
    });

    if (activeBits === 0) return targetSDR;

    // ROI: Bit-Parallel Weight Accumulation (Supports all precisions)
    if (this.precision <= 4) {
      for (let i = 0; i < 16; i++) {
        _accPos[i].fill(0);
        _accNeg[i].fill(0);
      }

      for (let idx of contextBits) {
        const s = this.stats.get(idx);
        if (s) {
          // Accumulate bitslices in parallel (Bit-Serial Accumulator)
          for (let i = 0; i < 12; i++) {
            Bitwise.bitslicedAdd(_accPos, s.posBank[i], i);
            Bitwise.bitslicedAdd(_accNeg, s.negBank[i], i);
          }
        }
      }

      // Apply temperature by adding noise to the bitsliced accumulator?
      // Simpler: adjust threshold based on temperature.
      const baseThresh = Math.floor(activeBits * 0.3 * (1 - temperature));
      const thresh = Math.max(1, baseThresh);

      Bitwise.bitslicedThreshold(_accPos, thresh, targetSDR.b);
      Bitwise.bitslicedThreshold(_accNeg, thresh, targetSDR.i);

      // Synergistic Intelligence Application: Bitwise Cross Attention
      // Ensure the generated prediction strongly attends to the original context constraints
      Bitwise.bitwiseCrossAttention(contextSDR.b, targetSDR.b, targetSDR.b, targetSDR.b);

      // Apply Bitwise RMSNorm to control semantic density and prevent explosion of activations
      Bitwise.bitwiseRMSNormApprox(targetSDR.b, targetSDR.b);
      Bitwise.bitwiseRMSNormApprox(targetSDR.i, targetSDR.i);

      // Apply Entropy/Valence Gated Non-linear Activation (Mish/Swish/GELU) to filter noise
      if (this.agent && this.agent.emotions) {
        const emotionalValence =
          this.agent.emotions.coherence - this.agent.emotions.stress;
        if (emotionalValence < -0.3) {
          // Under cognitive stress: apply Mish activation (strong negative squashing)
          Bitwise.bitwiseMishActivation(targetSDR.b, targetSDR.b);
          Bitwise.bitwiseMishActivation(targetSDR.i, targetSDR.i);
        } else if (emotionalValence > 0.3) {
          // Stable, relaxed: apply Swish activation (smooth gating)
          Bitwise.bitwiseSwishActivation(targetSDR.b, targetSDR.b);
          Bitwise.bitwiseSwishActivation(targetSDR.i, targetSDR.i);
        } else {
          // Balanced baseline state: apply approximating GELU
          Bitwise.bitwiseGELUApprox(targetSDR.b, targetSDR.b);
          Bitwise.bitwiseGELUApprox(targetSDR.i, targetSDR.i);
        }
      } else {
        Bitwise.bitwiseGELUApprox(targetSDR.b, targetSDR.b);
        Bitwise.bitwiseGELUApprox(targetSDR.i, targetSDR.i);
      }

      // Bit-Parallel Cleanup
      const tsīb = targetSDR.i;
      const tsbb = targetSDR.b;
      tsīb[0] &= ~tsbb[0];
      tsīb[1] &= ~tsbb[1];
      tsīb[2] &= ~tsbb[2];
      tsīb[3] &= ~tsbb[3];
      tsīb[4] &= ~tsbb[4];
      tsīb[5] &= ~tsbb[5];
      tsīb[6] &= ~tsbb[6];
      tsīb[7] &= ~tsbb[7];

      return targetSDR;
    }

    for (let idx of contextBits) {
      const s = this.stats.get(idx);
      if (s) {
        const w = s.weights;
        if (this.precision === 1) {
          // 1-bit Precision: Only consider strongest connections
          if (!s.topK) {
            s.topK = [];
            for (let j = 0; j < 256; j++)
              if (Math.abs(w[j]) > 0.3) s.topK.push(j);
          }
          for (let j of s.topK) posCounts[j] += w[j] > 0 ? 1 : -1;
        } else if (this.precision === 2) {
          // 2-bit Precision: Ternary-like quantization
          for (let j = 0; j < 256; j += 8) {
            if (w[j] > 0.1) posCounts[j] += 1;
            else if (w[j] < -0.1) posCounts[j] -= 1;
            if (w[j + 1] > 0.1) posCounts[j + 1] += 1;
            else if (w[j + 1] < -0.1) posCounts[j + 1] -= 1;
            if (w[j + 2] > 0.1) posCounts[j + 2] += 1;
            else if (w[j + 2] < -0.1) posCounts[j + 2] -= 1;
            if (w[j + 3] > 0.1) posCounts[j + 3] += 1;
            else if (w[j + 3] < -0.1) posCounts[j + 3] -= 1;
            if (w[j + 4] > 0.1) posCounts[j + 4] += 1;
            else if (w[j + 4] < -0.1) posCounts[j + 4] -= 1;
            if (w[j + 5] > 0.1) posCounts[j + 5] += 1;
            else if (w[j + 5] < -0.1) posCounts[j + 5] -= 1;
            if (w[j + 6] > 0.1) posCounts[j + 6] += 1;
            else if (w[j + 6] < -0.1) posCounts[j + 6] -= 1;
            if (w[j + 7] > 0.1) posCounts[j + 7] += 1;
            else if (w[j + 7] < -0.1) posCounts[j + 7] -= 1;
          }
        } else {
          // Full Precision (4-bit or float)
          for (let j = 0; j < 256; j += 8) {
            posCounts[j] += w[j];
            posCounts[j + 1] += w[j + 1];
            posCounts[j + 2] += w[j + 2];
            posCounts[j + 3] += w[j + 3];
            posCounts[j + 4] += w[j + 4];
            posCounts[j + 5] += w[j + 5];
            posCounts[j + 6] += w[j + 6];
            posCounts[j + 7] += w[j + 7];
          }
        }
      }
    }

    targetSDR.b.fill(0);
    targetSDR.i.fill(0);

    const threshold = activeBits * 0.3;
    for (let i = 0; i < 8; i++) {
      let bVal = 0;
      let iVal = 0;
      const offset = i << 5;
      for (let bit = 0; bit < 32; bit++) {
        let score = posCounts[offset + bit];
        if (temperature > 0)
          score += (RNG.next() - 0.5) * temperature * activeBits;
        if (score > threshold) bVal |= 1 << bit;
        else if (score < -threshold) iVal |= 1 << bit;
      }
      targetSDR.b[i] = bVal >>> 0;
      targetSDR.i[i] = iVal >>> 0;
    }

    // Synergistic Intelligence Application: Bitwise Cross Attention
    // Ensure the generated prediction strongly attends to the original context constraints
    Bitwise.bitwiseCrossAttention(contextSDR.b, targetSDR.b, targetSDR.b, targetSDR.b);

    // Apply same gated activation filtering in slow path
    Bitwise.bitwiseRMSNormApprox(targetSDR.b, targetSDR.b);
    Bitwise.bitwiseRMSNormApprox(targetSDR.i, targetSDR.i);

    if (this.agent && this.agent.emotions) {
      const emotionalValence =
        this.agent.emotions.coherence - this.agent.emotions.stress;
      if (emotionalValence < -0.3) {
        Bitwise.bitwiseMishActivation(targetSDR.b, targetSDR.b);
        Bitwise.bitwiseMishActivation(targetSDR.i, targetSDR.i);
      } else if (emotionalValence > 0.3) {
        Bitwise.bitwiseSwishActivation(targetSDR.b, targetSDR.b);
        Bitwise.bitwiseSwishActivation(targetSDR.i, targetSDR.i);
      } else {
        Bitwise.bitwiseGELUApprox(targetSDR.b, targetSDR.b);
        Bitwise.bitwiseGELUApprox(targetSDR.i, targetSDR.i);
      }
    } else {
      Bitwise.bitwiseGELUApprox(targetSDR.b, targetSDR.b);
      Bitwise.bitwiseGELUApprox(targetSDR.i, targetSDR.i);
    }

    // Bit-Parallel Cleanup
    const tsīb2 = targetSDR.i;
    const tsbb2 = targetSDR.b;
    tsīb2[0] &= ~tsbb2[0];
    tsīb2[1] &= ~tsbb2[1];
    tsīb2[2] &= ~tsbb2[2];
    tsīb2[3] &= ~tsbb2[3];
    tsīb2[4] &= ~tsbb2[4];
    tsīb2[5] &= ~tsbb2[5];
    tsīb2[6] &= ~tsbb2[6];
    tsīb2[7] &= ~tsbb2[7];

    return targetSDR;
  }

  /**
   * Clears all learned ternary weight SDRs and releases them back into the memory pool.
   */
  clear() {
    for (const val of this.weights.values()) {
      if (val) {
        if (val.excitatory) {
          try { SDR.release(val.excitatory); } catch (e) {}
        }
        if (val.inhibitory) {
          try { SDR.release(val.inhibitory); } catch (e) {}
        }
      }
    }
    this.weights.clear();
    this.stats.clear();
    for (const head of this.attentionHeads) {
      if (head && typeof head.destroy === "function") {
        head.destroy();
      }
    }
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}
