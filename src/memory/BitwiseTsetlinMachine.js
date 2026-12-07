import { Sys, RNG } from "../core/utils.js";
import { SDR } from "../core/structs.js";

/**
 * Bitwise Tsetlin Machine for Boolean Logic Synthesis.
 * Represents rules using Conjunctive Clauses.
 * Extremely efficient learning algorithm based on Tsetlin Automata.
 * ROI: Interpretable boolean logic layer for complex, explainable AI reasoning.
 */
export class BitwiseTsetlinMachine {
  constructor(numClauses = 128, numFeatures = 256) {
    this.numClauses = numClauses;
    this.numFeatures = numFeatures; // Each feature gives literal and its negation

    // Tsetlin Automata states: 1 state per literal per clause
    // 256 features -> 512 literals (positive & negative).
    // For numClauses = 128, we need 128 * 512 = 65536 states.
    this.taStates = new Int8Array(this.numClauses * this.numFeatures * 2);

    this.stateMid = 0; // -128 to 127
    this.s = 1.8; // Specify specificity (low s = more general)
    this.t = 10; // Threshold for voting

    // Output weights cache
    this.clauseOutputs = new Uint8Array(this.numClauses);

    // Vectorized bitmask caches for extreme inference speeds
    this.posClauses = new Uint32Array(this.numClauses * 8);
    this.negClauses = new Uint32Array(this.numClauses * 8);

    // Weighted Tsetlin Machine: Clause weights for high-precision symbolic inference
    this.clauseWeights = new Int16Array(this.numClauses).fill(1);
  }

  /**
   * Compute Clause outputs for the given state.
   * Evaluates all Tsetlin clauses extremely fast using bitwise vectorization.
   */
  forward(inputSDR) {
    this.clauseOutputs.fill(1); // Default to True

    let sum = 0;
    const in_b = inputSDR.b;
    for (let c = 0; c < this.numClauses; c++) {
      let clauseOutput = 1;
      const cOffset = c << 3; // c * 8

      // Vectorized Clause Evaluation:
      // A clause is false if any positive literal is expected but the input is 0 (~in & pos)
      // OR any negative literal is expected but the input is 1 (in & neg)
      for (let w = 0; w < 8; w++) {
        const in_val = in_b[w];
        const p = this.posClauses[cOffset + w];
        const n = this.negClauses[cOffset + w];

        if (((~in_val & p) | (in_val & n)) !== 0) {
          clauseOutput = 0;
          break;
        }
      }

      this.clauseOutputs[c] = clauseOutput;
      if (clauseOutput === 1) {
        const weight = this.clauseWeights[c] || 1;
        // Alternating positive/negative polarity of clauses with integer weight
        sum += (c & 1) === 0 ? weight : -weight;
      }
    }
    return sum;
  }

  /**
   * Tsetlin Machine Feedback Loop (Type I and Type II feedback).
   */
  learn(inputSDR, targetClass) {
    const sum = this.forward(inputSDR);
    const in_b = inputSDR.b;

    // Calculate update probability
    const p1 = Math.max(0.0, 1.0 - sum / this.t);
    const p2 = Math.max(0.0, 1.0 + sum / this.t);
    
    const pBoost = (this.s - 1.0) / this.s;
    const pDrop = 1.0 / this.s;

    for (let c = 0; c < this.numClauses; c++) {
      let offset = c * this.numFeatures * 2;
      const polarity = (c & 1) === 0 ? 1 : 0; // Even=1, Odd=0

      // Determine feedback type
      let actionType = 0;
      if (targetClass === 1 && polarity === 1 && RNG.next() < p1)
        actionType = 1; // Feedback Type I
      else if (targetClass === 0 && polarity === 1 && RNG.next() < p2)
        actionType = 2; // Feedback Type II
      else if (targetClass === 0 && polarity === 0 && RNG.next() < p1)
        actionType = 1; // Feedback Type I
      else if (targetClass === 1 && polarity === 0 && RNG.next() < p2)
        actionType = 2; // Feedback Type II

      if (actionType === 0) continue;
      const clauseOut = this.clauseOutputs[c];
      const cOffset = c << 3;

      // Adjust clause weight based on feedback
      if (actionType === 1 && clauseOut === 1) {
        if (this.clauseWeights[c] < 1000) this.clauseWeights[c]++;
      } else if (actionType === 2 && clauseOut === 1) {
        if (this.clauseWeights[c] > 1) this.clauseWeights[c]--;
      }

      // Word-vectorized feature updates across 8 uint32 words
      for (let w = 0; w < 8; w++) {
        const inWord = in_b[w];
        const wOffset = w << 5;
        const wPosIdx = cOffset + w;

        for (let b = 0; b < 32; b++) {
          const bitMask = (1 << b) >>> 0;
          const bitVal = (inWord & bitMask) !== 0 ? 1 : 0;
          const f = wOffset + b;
          const pIdx = offset + (f << 1);
          const nIdx = pIdx + 1;

          // Feedback Type I (Boosts true positives, drops false negatives)
          if (actionType === 1) {
            // Positive literal
            if (bitVal === 1 && clauseOut === 1) {
              if (
                RNG.next() <= pBoost &&
                this.taStates[pIdx] < 127
              ) {
                if (++this.taStates[pIdx] === 1)
                  this.posClauses[wPosIdx] |= bitMask;
              }
            } else if (RNG.next() <= pDrop && this.taStates[pIdx] > -128) {
              if (--this.taStates[pIdx] === 0)
                this.posClauses[wPosIdx] &= ~bitMask;
            }

            // Negative literal
            if (bitVal === 0 && clauseOut === 1) {
              if (
                RNG.next() <= pBoost &&
                this.taStates[nIdx] < 127
              ) {
                if (++this.taStates[nIdx] === 1)
                  this.negClauses[wPosIdx] |= bitMask;
              }
            } else if (RNG.next() <= pDrop && this.taStates[nIdx] > -128) {
              if (--this.taStates[nIdx] === 0)
                this.negClauses[wPosIdx] &= ~bitMask;
            }
          }

          // Feedback Type II (Penalizes false positives)
          else if (actionType === 2 && clauseOut === 1) {
            if (bitVal === 0 && this.taStates[pIdx] < 127) {
              if (++this.taStates[pIdx] === 1)
                this.posClauses[wPosIdx] |= bitMask;
            }
            if (bitVal === 1 && this.taStates[nIdx] < 127) {
              if (++this.taStates[nIdx] === 1)
                this.negClauses[wPosIdx] |= bitMask;
            }
          }
        }
      }
    }
  }

  /**
   * Predicts class label and returns voted confidence.
   * @param {SDR} inputSDR
   * @returns {{ predictedClass: number, voteSum: number, confidence: number, activeClauses: number }}
   */
  predict(inputSDR) {
    const sum = this.forward(inputSDR);
    let active = 0;
    for (let c = 0; c < this.numClauses; c++) {
      if (this.clauseOutputs[c] === 1) active++;
    }
    const confidence = Math.min(1.0, Math.abs(sum) / (this.t || 10));
    return {
      predictedClass: sum >= 0 ? 1 : 0,
      voteSum: sum,
      confidence,
      activeClauses: active,
    };
  }

  /**
   * Explains a specific Tsetlin conjunctive clause in symbolic boolean logic.
   * @param {number} c Clause index
   * @param {string[]} [featureNames=null] Optional array of feature name labels
   * @returns {{ clauseIndex: number, polarity: number, positiveLiterals: number[], negativeLiterals: number[], formula: string }}
   */
  explainClause(c, featureNames = null) {
    if (c < 0 || c >= this.numClauses) return null;
    const polarity = (c & 1) === 0 ? 1 : -1;
    const cOffset = c << 3;

    const positiveLiterals = [];
    const negativeLiterals = [];
    const terms = [];

    for (let f = 0; f < this.numFeatures; f++) {
      const wordIdx = f >>> 5;
      const bitMask = 1 << (f & 31);
      const isPos = (this.posClauses[cOffset + wordIdx] & bitMask) !== 0;
      const isNeg = (this.negClauses[cOffset + wordIdx] & bitMask) !== 0;

      const fName = (featureNames && featureNames[f]) || `bit_${f}`;
      if (isPos) {
        positiveLiterals.push(f);
        terms.push(fName);
      }
      if (isNeg) {
        negativeLiterals.push(f);
        terms.push(`~${fName}`);
      }
    }

    const formula = terms.length > 0 ? `(${terms.join(" ∧ ")})` : "(TRUE)";
    return {
      clauseIndex: c,
      polarity,
      positiveLiterals,
      negativeLiterals,
      literalCount: positiveLiterals.length + negativeLiterals.length,
      formula: polarity > 0 ? `+1 * ${formula}` : `-1 * ${formula}`,
    };
  }

  /**
   * Extracts the most informative active learned rules from the Tsetlin machine.
   * @param {number} [maxRules=10]
   * @param {string[]} [featureNames=null]
   * @returns {Array<{ clauseIndex: number, polarity: number, literalCount: number, formula: string }>}
   */
  extractRules(maxRules = 10, featureNames = null) {
    const rules = [];
    for (let c = 0; c < this.numClauses; c++) {
      const info = this.explainClause(c, featureNames);
      if (info && info.literalCount > 0) {
        rules.push(info);
      }
    }
    // Sort by literal specificity
    rules.sort((a, b) => b.literalCount - a.literalCount);
    return rules.slice(0, maxRules);
  }

  /**
   * Resets all internal clause states, bitmasks, and weights.
   */
  clear() {
    this.taStates.fill(0);
    this.clauseOutputs.fill(1);
    this.posClauses.fill(0);
    this.negClauses.fill(0);
    this.clauseWeights.fill(1);
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}
