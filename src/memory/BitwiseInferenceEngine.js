import { Sys, RNG, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";

export class BitwiseInferenceEngine {
  constructor() {
    this.rules = []; // Legacy: Array of { condition: SDR, consequence: SDR, weight: number }
    this.causalMatrix = new Map(); // ActionHash -> { deltaSum: SDR, count: number, argsHistory: [] }
    this.actionCounts = new Map(); // ActionHash -> number
    this.contextualRules = new Map(); // ActionHash -> Array of { context: SDR, delta: SDR, weight: number, uses: number, successes: number }

    // Step 38: Temporal Causal Inference
    this.temporalSequences = new Map(); // hash1 -> Map(hash2 -> { deltaSum: SDR, count: number })
    this.actionHistory = []; // Store last N actions

    // ROI: Bit-Parallel Rule Gating (Massive inference performance)
    this.ruleBank = Array.from({ length: 256 }, () => new Uint32Array(32)); // Initially 1024 rules
    this.ruleBankCapacity = 1024;
    this._mismatchMask = new Uint32Array(this.ruleBankCapacity >>> 5);
    this._resolvedBuf = new Uint32Array(8);
  }

  
  /**
   * Theory of Mind: Encode 'Self' perspective into the SDR.
   * Allocates bits 240-247 for Self context.
   */
  encodeSelfPerspective(sdr) {
    const s = sdr.clone();
    s.b[7] |= 0x00FF0000; // Bits 240-247 (byte 2 of word 7)
    s.b[7] &= ~0xFF000000; // Clear 'Other'
    return s;
  }

  /**
   * Theory of Mind: Encode 'Other' (User) perspective into the SDR.
   * Allocates bits 248-255 for Other context.
   */
  encodeOtherPerspective(sdr) {
    const s = sdr.clone();
    s.b[7] |= 0xFF000000; // Bits 248-255 (byte 3 of word 7)
    s.b[7] &= ~0x00FF0000; // Clear 'Self'
    return s;
  }

  /**
   * Simulates a counterfactual belief state.
   * "I believe X, but I model that the User believes Y"
   */
  simulateUserBelief(contextSDR) {
    const userSdr = this.encodeOtherPerspective(contextSDR);
    return this.predict(0, userSdr); // predict without action
  }

  _ensureRuleBankCapacity(index) {
    if (index < this.ruleBankCapacity) return;

    const newCapacity = Math.max(this.ruleBankCapacity * 2, (index + 32) & ~31);
    const newWordCount = newCapacity >>> 5;

    for (let i = 0; i < 256; i++) {
      const old = this.ruleBank[i];
      const updated = new Uint32Array(newWordCount);
      updated.set(old);
      this.ruleBank[i] = updated;
    }
    this.ruleBankCapacity = newCapacity;
  }

  _updateRuleBank(ruleIdx, conditionSDR) {
    this._ensureRuleBankCapacity(ruleIdx);
    const wordIdx = ruleIdx >>> 5;
    const bitMask = 1 << (ruleIdx & 31);
    const rb = this.ruleBank;
    
    const setBits = new Uint16Array(256);
    const count = Bitwise.getSetBits(conditionSDR.b, setBits);
    for (let i = 0; i < count; i++) {
      rb[setBits[i]][wordIdx] |= bitMask;
    }
  }

  // Step 16: Apply exponential decay to causal model observations during sleep
  decay() {
    // 1. Decay and Prune Causal Matrix
    for (const [hash, entry] of this.causalMatrix.entries()) {
      entry.count = Math.ceil(entry.count * 0.95);
      if (entry.count <= 1) {
        this.causalMatrix.delete(hash);
        this.actionCounts.delete(hash);
        continue;
      }

      // Stochastic Decay of bitslices
      const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.95);
      for (let i = 0; i < 12; i++) {
        for (let j = 0; j < 8; j++) {
          entry.bitBank[i][j] &= mask;
        }
      }

      // Rebuild deltaSum based on decayed bit frequencies
      this._rebuildCausalDelta(hash);

      // Prune argsHistory to keep memory usage stable
      if (entry.argsHistory && entry.argsHistory.length > 20) {
        entry.argsHistory = entry.argsHistory.slice(-20);
      }
    }

    // 2. Decay and Prune Temporal Sequences
    for (const [hash1, subMap] of this.temporalSequences.entries()) {
      if (!(subMap instanceof Map)) {
        this.temporalSequences.delete(hash1); // Self-healing: remove corrupted entries
        continue;
      }
      for (const [hash2, seqEntry] of subMap.entries()) {
        seqEntry.count = Math.ceil(seqEntry.count * 0.9);
        if (seqEntry.count <= 1) {
          subMap.delete(hash2);
        }
      }
      if (subMap.size === 0) {
        this.temporalSequences.delete(hash1);
      }
    }

    // 3. Decay and Prune Contextual Rules
    for (const [hash, rules] of this.contextualRules.entries()) {
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        r.weight *= 0.95;
        // If rule is very weak and hasn't been successful recently, prune it
        if (r.weight < 0.2 && r.successes / (r.uses || 1) < 0.3) {
          rules.splice(i, 1);
          i--;
        }
      }
      if (rules.length === 0) {
        this.contextualRules.delete(hash);
      }
    }
  }

  // Legacy method
  addRule(conditionSDR, consequenceSDR, weight = 1.0) {
    const csb = conditionSDR.b;
    let condBits = Bitwise.popcount(csb);
    const ruleIdx = this.rules.length;
    this.rules.push({
      condition: conditionSDR,
      consequence: consequenceSDR,
      weight,
      condBits,
    });
    this._updateRuleBank(ruleIdx, conditionSDR);
  }

  /**
   * Fast bit-filtered rule lookup to determine if a condition->consequence rule already exists.
   * Uses bitwise overlap pre-filtering to eliminate non-matching candidate rules in O(1) SWAR time.
   */
  hasMatchingRule(conditionSDR, consequenceSDR, simThreshold = 0.85) {
    if (!conditionSDR || !consequenceSDR || this.rules.length === 0) return null;
    const condWords = conditionSDR.b;
    const ruleCount = this.rules.length;
    for (let i = 0; i < ruleCount; i++) {
      const r = this.rules[i];
      if (!r || !r.condition || !r.consequence) continue;
      // SWAR bitwise overlap pre-filter
      const overlap = Bitwise.popcount256And(r.condition.b, 0, condWords, 0);
      if (overlap < 3) continue; // Skip rules with low bit overlap

      if (r.condition.hybridSimilarity(conditionSDR) >= simThreshold &&
          r.consequence.hybridSimilarity(consequenceSDR) >= simThreshold) {
        return r;
      }
    }
    return null;
  }

  // Causal Learning: Observe the effect of an action
  observe(actionHash, preSDR, postSDR, args = null) {
    if (!preSDR || !postSDR) return;

    // Step 38: Temporal Causal Inference
    this.actionHistory.push({ hash: actionHash, pre: preSDR, post: postSDR });
    if (this.actionHistory.length > 3) this.actionHistory.shift();

    if (this.actionHistory.length >= 2) {
      const prevAction = this.actionHistory[this.actionHistory.length - 2];

      // Calculate delta from prevAction.pre to current postSDR
      const seqDelta = prevAction.pre.delta(postSDR);

      if (!this.temporalSequences.has(prevAction.hash)) {
        this.temporalSequences.set(prevAction.hash, new Map());
      }
      const firstMap = this.temporalSequences.get(prevAction.hash);
      if (!firstMap.has(actionHash)) {
        firstMap.set(actionHash, { deltaSum: SDR.acquire(), count: 0 });
      }
      const seqEntry = firstMap.get(actionHash);
      seqEntry.count++;

      // Synergistic Intelligence Application: Temporal Trace Decay
      // Instead of an unbound OR union which hits 50% capacity density and becomes noise,
      // we blend the new sequence delta with an alpha decay. This tracks the most
      // statistically probable structural changes.
      seqEntry.deltaSum.blendMut(seqDelta, 0.3);
      SDR.release(seqDelta);
    }

    // Calculate Delta: Bits that turned ON (0 -> 1)
    // We focus on "New Information" generated by the action
    const delta = preSDR.delta(postSDR);
    let hasChange = delta.popcount() > 0;

    if (!hasChange) {
      SDR.release(delta);
      return; // No causal effect observed
    }

    // 1. Predict outcome
    const prediction = this.predict(actionHash, preSDR);
    const predictedDelta = prediction.delta;

    // 2. Compare prediction with actual delta
    const sim = predictedDelta.hybridSimilarity(delta);

    // Step 118: Meta-Learning - Reward/Punish rules based on prediction accuracy
    if (prediction.source === "contextual" && prediction.rule) {
      prediction.rule.uses++;
      if (sim > 0.8) {
        prediction.rule.successes = (prediction.rule.successes || 0) + 1;
        prediction.rule.weight = Math.min(2.0, prediction.rule.weight + 0.05);
      } else if (sim < 0.3) {
        prediction.rule.weight = Math.max(0.1, prediction.rule.weight - 0.1);
      }
    }

    // 3. If error is high (similarity low), learn a contextual rule
    if (sim < 0.5) {
      if (!this.contextualRules.has(actionHash)) {
        this.contextualRules.set(actionHash, []);
      }
      const rules = this.contextualRules.get(actionHash);

      // Check if we already have a similar context rule
      let found = false;
      for (let rule of rules) {
        // Determine if the current preSDR satisfies the rule's context definition
        const ctxSim = rule.context.hybridSimilarity(preSDR);

        if (
          ctxSim > 0.8 ||
          rule.context.implication(preSDR) > 0.9
        ) {
          // Update existing rule's delta (blend them)
          rule.delta.blendMut(delta, 0.5);
          rule.weight += 0.1;
          rule.uses++;
          found = true;
          break;
        }
      }

      if (!found) {
        rules.push({
          context: preSDR.clone(),
          delta: delta.clone(),
          weight: 1.0,
          uses: 1,
          successes: 0,
        });
        // Prune if too many rules
        if (rules.length > 20) {
          rules.sort((a, b) => b.weight - a.weight);
          const pruned = rules.pop();
          if (pruned) {
            if (pruned.context) SDR.release(pruned.context);
            if (pruned.delta) SDR.release(pruned.delta);
          }
        }
      }
    }

    if (predictedDelta) {
      SDR.release(predictedDelta);
    }

    if (!this.causalMatrix.has(actionHash)) {
      this.causalMatrix.set(actionHash, {
        deltaSum: SDR.acquire(),
        bitBank: Array.from({ length: 12 }, () => new Uint32Array(8)),
        bitCounts: new Uint16Array(256),
        count: 0,
        argsHistory: [], // Step 105: Track args and their resulting deltas
      });
      this.actionCounts.set(actionHash, 0);
    }

    const entry = this.causalMatrix.get(actionHash);
    const total = this.actionCounts.get(actionHash) || 0;

    entry.count++;
    this.actionCounts.set(actionHash, total + 1);

    // ROI: Parallel Causal Tracking
    // Critical 100-year autonomy fix: The bitBank only has 12 bits of precision (Array of 12 Uint32Array(8)).
    // Without normalization, it wraps around after 4095 increments, destroying the learned causal model.
    if (entry.count > 4000) {
      // Apply a global right-shift (divide by 2) to the bitsliced counter bank to prevent overflow
      // while preserving the proportional weights of all semantic observations.
      for (let i = 0; i < 11; i++) {
        for (let j = 0; j < 8; j++) {
          entry.bitBank[i][j] = entry.bitBank[i + 1][j];
        }
      }
      entry.bitBank[11].fill(0);
      entry.count = Math.floor(entry.count / 2); // Scale down the total count estimator proportionally
      this.actionCounts.set(actionHash, Math.floor((total + 1) / 2));
    }

    Bitwise.bitslicedAdd(entry.bitBank, delta.b);

    // Step 105: Contextual Tool Parameter Tuning
    if (args !== null && args !== undefined && args !== "") {
      entry.argsHistory.push({ args, delta: delta.clone() });
      if (entry.argsHistory.length > 50) {
        const removed = entry.argsHistory.shift();
        if (removed && removed.delta) SDR.release(removed.delta);
      }
    }

    // Periodic rebuild of deltaSum (every 10 observations)
    if (entry.count % 10 === 0) {
      this._rebuildCausalDelta(actionHash);
    }

    SDR.release(delta);
  }

  _rebuildCausalDelta(actionHash) {
    const entry = this.causalMatrix.get(actionHash);
    if (!entry) return;
    const threshold = Math.ceil(entry.count * 0.1);
    Bitwise.bitslicedThreshold(entry.bitBank, threshold, entry.deltaSum.b);
  }

  // Predict the effect of an action
  predict(actionHash, stateSDR = null) {
    let predictedDelta = SDR.acquire();
    let source = "base";
    let sourceRule = null;

    // Base prediction (state-independent)
    if (this.causalMatrix.has(actionHash)) {
      predictedDelta.b.set(this.causalMatrix.get(actionHash).deltaSum.b);
    }

    // Contextual prediction (state-dependent)
    if (stateSDR && this.contextualRules.has(actionHash)) {
      const rules = this.contextualRules.get(actionHash);
      let bestRule = null;
      let bestSim = -1;

      for (let rule of rules) {
        const sim = rule.context.hybridSimilarity(stateSDR);
        const logicalMatch = rule.context.implication(stateSDR);
        const score = Math.max(sim, logicalMatch);

        if (score > bestSim) {
          bestSim = score;
          bestRule = rule;
        }
      }

      // If we have a strong context match, override or augment the base prediction
      if (bestRule && bestSim > 0.6) {
        // We'll use the contextual delta as it's more specific
        predictedDelta.b.set(bestRule.delta.b);
        source = "contextual";
        sourceRule = bestRule;
      }
    }

    return { delta: predictedDelta, source, rule: sourceRule };
  }

  // Step 38: Temporal Causal Inference
  predictSequence(actionHashes) {
    if (!actionHashes || actionHashes.length < 2) return SDR.acquire();
    const firstMap = this.temporalSequences.get(actionHashes[0]);
    if (firstMap instanceof Map && firstMap.has(actionHashes[1])) {
      const seqEntry = firstMap.get(actionHashes[1]);
      return seqEntry.deltaSum.clone();
    }

    // Fallback: Combine individual predictions into a Holographic Sequence Prediction
    // Synergistic Intelligence Application: Instead of a flat, noisy OR union, we apply Rotary Position Embeddings (RoPE)
    // to preserve temporal causality across the predicted sequence.
    const posVectors = [];
    for (let i = 0; i < actionHashes.length; i++) {
      const hash = actionHashes[i];
      const p = this.predict(hash);
      const tempSDR = SDR.acquire();
      Bitwise.bitwiseRoPE(p.delta.b, i + 1, tempSDR.b);
      posVectors.push(tempSDR);
      SDR.release(p.delta);
    }
    
    // Sparsify to maintain dimensionality and avoid noise collapse
    const res = SDR.superposeSparsify(posVectors, 24);
    
    for (const temp of posVectors) {
       SDR.release(temp);
    }
    
    return res;
  }

  // Step 105: Contextual Tool Parameter Tuning
  suggestArgs(actionHash, targetDeltaSDR) {
    if (!this.causalMatrix.has(actionHash)) return null;
    const entry = this.causalMatrix.get(actionHash);
    if (!entry.argsHistory || entry.argsHistory.length === 0) return null;

    let bestArgs = null;
    let bestSim = -1;

    for (const record of entry.argsHistory) {
      const sim = record.delta.hybridSimilarity(targetDeltaSDR);
      if (sim > bestSim) {
        bestSim = sim;
        bestArgs = record.args;
      }
    }

    // Only return if we have a reasonable match
    if (bestSim > 0.3) {
      return bestArgs;
    }
    return null;
  }

  // Step 206: Vectorized Probabilistic Inference
  infer(contextSDR, threshold = 0.8, noise = 0.0) {
    const inferred = contextSDR.clone();

    // ROI: Stochastic Resonance using deterministic bitwise noise
    if (noise > 0) {
      const ib = inferred.b;
      const hash = contextSDR.hash();
      const smp = Sys.bitwiseSample;
      ib[0] ^= smp(hash ^ 0, noise * 0.15);
      ib[1] ^= smp(hash ^ 1, noise * 0.15);
      ib[2] ^= smp(hash ^ 2, noise * 0.15);
      ib[3] ^= smp(hash ^ 3, noise * 0.15);
      ib[4] ^= smp(hash ^ 4, noise * 0.15);
      ib[5] ^= smp(hash ^ 5, noise * 0.15);
      ib[6] ^= smp(hash ^ 6, noise * 0.15);
      ib[7] ^= smp(hash ^ 7, noise * 0.15);
    }

    // ROI: Bit-Parallel Candidate Gating
    // Identifies all rules whose required bits are present in the context.
    // Complexity: O(Absent_Bits) instead of O(Rules).
    const wordCount = this.ruleBankCapacity >>> 5;
    const mismatchMask = this._mismatchMask;
    mismatchMask.fill(0);
    const csb = contextSDR.b;
    const process_word = (w, offset) => {
      let word = ~w >>> 0;
      while (word !== 0) {
        const bit = Sys.ctz32(word);
        const bitIdx = offset + bit;
        const relevantRules = this.ruleBank[bitIdx];
        for (let j = 0; j < wordCount; j++) mismatchMask[j] |= relevantRules[j];
        word = (word & (word - 1)) >>> 0;
      }
    };
    process_word(csb[0], 0);
    process_word(csb[1], 32);
    process_word(csb[2], 64);
    process_word(csb[3], 96);
    process_word(csb[4], 128);
    process_word(csb[5], 160);
    process_word(csb[6], 192);
    process_word(csb[7], 224);

    const candidateRuleIndices = [];
    for (let j = 0; j < wordCount; j++) {
      let matches = ~mismatchMask[j] >>> 0;
      // Cap at actual rules length
      const baseIdx = j << 5;
      while (matches !== 0) {
        const bit = Sys.ctz32(matches);
        const ruleIdx = baseIdx + bit;
        if (ruleIdx < this.rules.length) {
          candidateRuleIndices.push(ruleIdx);
        }
        matches = (matches & (matches - 1)) >>> 0;
      }
    }

    const candidates = candidateRuleIndices.map((idx) => this.rules[idx]);
    if (candidates.length === 0) return { sdr: inferred, changed: false };

    // ROI: Fast Batch Similarity Scan without allocation overhead
    // Phase 5: Dendritic Segment Non-Linear Integration
    const overlaps = new Float32Array(candidates.length);
    const cb = contextSDR.b;
    for (let i = 0; i < candidates.length; i++) {
      const cond = candidates[i].condition.b;
      
      // Instead of flat global popcount, evaluate 8 distinct dendritic segments (one per 32-bit word).
      // A segment fires non-linearly if its local overlap > 50% of its local active bits.
      let activeSegments = 0;
      let totalSegments = 0;
      for (let w = 0; w < 8; w++) {
         const localBits = Sys.pc32(cond[w]);
         if (localBits > 0) {
             totalSegments++;
             const overlapBits = Sys.pc32(cb[w] & cond[w]);
             // Non-linear step function: dendrite segment fires
             if (overlapBits / localBits >= 0.5) {
                 activeSegments++;
             }
         }
      }
      
      // The overall structural match is the proportion of active dendritic segments
      overlaps[i] = totalSegments > 0 ? activeSegments / totalSegments : 0;
    }

    let changed = false;
    const effectiveThreshold = threshold - noise * 0.2;

    const firingRules = [];
    for (let i = 0; i < candidates.length; i++) {
      const rule = candidates[i];
      const matchRatio = overlaps[i]; // Dendritic activation ratio
      if (matchRatio >= effectiveThreshold) {
        const sampledCons = SDR.acquire();
        const prob = Sys.clamp(matchRatio * rule.weight, 0, 1);
        for (let j = 0; j < 8; j++) {
          sampledCons.b[j] =
            rule.consequence.b[j] &
            Sys.bitwiseSample(RNG.next() * 0xffffffff, prob);
        }
        firingRules.push(sampledCons);
      }
    }

    if (firingRules.length > 0) {
      const beforePop = inferred.popcount();

      // ROI: Bit-Parallel Conflict Resolution
      // If multiple rules fire, we use a majority consensus to decide the state of each bit.
      // This prevents "flickering" or contradictory bit-states in the inference chain.
      const consensusThreshold =
        firingRules.length > 1 ? Math.ceil(firingRules.length * 0.5) : 1;
      const bundle = SDR.acquire();

      // Use specialized majorityConsensus if many rules fire, otherwise simpler population count
      if (firingRules.length > 5) {
        Bitwise.majorityConsensus(
          firingRules.map((f) => f.b),
          bundle.b,
        );
      } else {
        Bitwise.populationDensity(
          firingRules.map((f) => f.b),
          consensusThreshold,
          bundle.b,
        );
      }

      // Apply resolution logic to ensure consistency with prior context
      // Resolution: (Context | Bundle) & (~Context | Result) -> ensures we don't drop important context bits
      const resolvedBuf = this._resolvedBuf;
      Bitwise.resolution(contextSDR.b, bundle.b, bundle.b, resolvedBuf);
      bundle.b.set(resolvedBuf);

      inferred.orMut(bundle);
      
      // Synergistic Intelligence Application: Sparsify the resulting inference state to prevent saturation
      // and cognitive collapse during deep forward chaining loops.
      inferred.sparsify(32);

      if (inferred.popcount() > beforePop) changed = true;

      for (const f of firingRules) SDR.release(f);
      SDR.release(bundle);
    }
    return { sdr: inferred, changed };
  }

  forwardChain(contextSDR, threshold = 0.8, maxSteps = 10) {
    let currentSDR = contextSDR.clone();
    let steps = 0;
    let changed = true;
    while (changed && steps < maxSteps) {
      let result = this.infer(currentSDR, threshold);
      currentSDR = result.sdr;
      changed = result.changed;
      steps++;
    }
    return currentSDR;
  }

  // Step 108: Rule Chunking (Logical Compression)
  chunkRules() {
    const newRules = [];
    const existingHashes = new Set(
      this.rules.map((r) => r.condition.hash() ^ r.consequence.hash()),
    );

    for (let i = 0; i < this.rules.length; i++) {
      for (let j = 0; j < this.rules.length; j++) {
        if (i === j) continue;
        const r1 = this.rules[i];
        const r2 = this.rules[j];

        // If r1.consequence is a strong match for r2.condition
        const sim = r1.consequence.hybridSimilarity(r2.condition);
        if (sim > 0.85) {
          const combinedHash = r1.condition.hash() ^ r2.consequence.hash();
          if (existingHashes.has(combinedHash)) continue;

          newRules.push({
            cond: r1.condition,
            cons: r2.consequence,
            weight: r1.weight * r2.weight * 0.7,
          });
          existingHashes.add(combinedHash);
        }
      }
    }

    for (let r of newRules) {
      this.addRule(r.cond, r.cons, r.weight);
    }
    return newRules.length;
  }

  // Step 118: Meta-Learning - Rule Optimization
  metaOptimize() {
    let pruned = 0;
    let boosted = 0;
    let merged = 0;

    for (const [actionHash, rules] of this.contextualRules.entries()) {
      if (rules.length === 0) continue;

      const baseDelta = this.causalMatrix.get(actionHash)?.deltaSum;

      // 1. Prune rules with very low weight or poor success rate
      // 2. Prune redundant rules (similar to base delta)
      const filtered = rules.filter((r) => {
        if (r.uses > 10) {
          const successRate = (r.successes || 0) / r.uses;
          if (successRate < 0.2 || r.weight < 0.3) {
            pruned++;
            return false;
          }
          // Redundancy check
          if (baseDelta) {
            const sim = r.delta.hybridSimilarity(baseDelta);
            if (sim > 0.95) {
              pruned++;
              return false;
            }
          }
        }
        return true;
      });

      // 3. Rule Merging (Generalization)
      for (let i = 0; i < filtered.length; i++) {
        for (let j = i + 1; j < filtered.length; j++) {
          const r1 = filtered[i];
          const r2 = filtered[j];
          const sim = r1.delta.hybridSimilarity(r2.delta);
          if (sim > 0.9) {
            // Merge r2 into r1
            r1.context = SDR.bundle([r1.context, r2.context]);
            r1.uses += r2.uses;
            r1.successes += r2.successes;
            r1.weight = (r1.weight + r2.weight) / 2;
            filtered.splice(j, 1);
            j--;
            merged++;
          }
        }
      }

      if (filtered.length !== rules.length) {
        this.contextualRules.set(actionHash, filtered);
      }

      // 4. Boost rules that are highly successful
      for (let r of filtered) {
        if (r.uses > 20 && r.successes / r.uses > 0.9) {
          r.weight = Math.min(2.0, r.weight * 1.1);
          boosted++;
        }
      }
    }

    // Also rebuild all causal deltas
    for (const hash of this.causalMatrix.keys()) {
      this._rebuildCausalDelta(hash);
    }

    const { pruned: legacyPruned } = this.compactRules();

    return { pruned: pruned + legacyPruned, boosted, merged };
  }

  compactRules() {
    if (this.rules.length < 500) return { pruned: 0 };

    const initialLength = this.rules.length;
    
    // Sort rules by weight descending, keeping the strongest rules
    this.rules.sort((a, b) => b.weight - a.weight);
    
    // Hard cap at 400 to ensure constant O(1) inference speed and prevent memory bloat over centuries
    this.rules = this.rules.slice(0, 400);

    // Clear and rebuild ruleBank
    for (let i = 0; i < 256; i++) {
      this.ruleBank[i].fill(0);
    }

    for (let i = 0; i < this.rules.length; i++) {
      this._updateRuleBank(i, this.rules[i].condition);
    }

    return { pruned: initialLength - this.rules.length };
  }

  getTopRule() {
    let bestRule = null;
    let maxScore = -1;

    for (const [actionHash, rules] of this.contextualRules.entries()) {
      for (let r of rules) {
        if (r.uses > 5) {
          const successRate = (r.successes || 0) / r.uses;
          const score = successRate * Math.log(r.uses);
          if (score > maxScore) {
            maxScore = score;
            bestRule = {
              actionHash,
              state: r.context,
              delta: r.delta,
              successRate,
            };
          }
        }
      }
    }
    return bestRule;
  }

  // Step 120: Unified Learning Interface
  learn(stateSDR, deltaSDR, weight = 0.1, actionHash = null) {
    if (actionHash) {
      if (!this.contextualRules.has(actionHash)) {
        this.contextualRules.set(actionHash, []);
      }
      const rules = this.contextualRules.get(actionHash);
      rules.push({
        context: stateSDR.clone(),
        delta: deltaSDR.clone(),
        weight,
        uses: 1,
        successes: 0,
      });
    } else {
      this.addRule(stateSDR, deltaSDR, weight);
    }
  }

  export() {
    const causal = [];
    for (const [hash, data] of this.causalMatrix.entries()) {
      causal.push({
        h: hash,
        c: data.count,
        s: Array.from(data.deltaSum.b),
        b: Array.from(data.bitCounts),
      });
    }

    const temporal = [];
    for (const [hash1, subMap] of this.temporalSequences.entries()) {
      if (!(subMap instanceof Map)) continue;
      for (const [hash2, data] of subMap.entries()) {
        temporal.push({
          h1: hash1,
          h2: hash2,
          c: data.count,
          s: Array.from(data.deltaSum.b),
        });
      }
    }

    const contextual = [];
    for (const [hash, rules] of this.contextualRules.entries()) {
      contextual.push({
        h: hash,
        r: rules.map((r) => ({
          c: Array.from(r.context.b),
          d: Array.from(r.delta.b),
          w: r.weight,
          u: r.uses,
          s: r.successes,
        })),
      });
    }

    return JSON.stringify({ causal, temporal, contextual });
  }

  import(jsonStr) {
    try {
      const data = JSON.parse(jsonStr);

      // Handle legacy format (array of causal entries)
      const causalEntries = Array.isArray(data) ? data : data.causal || [];

      this.causalMatrix.clear();
      this.actionCounts.clear();
      for (const e of causalEntries) {
        const sdr = SDR.acquire();
        const sb = sdr.b;
        const arr = e.s;
        sb[0] = arr[0];
        sb[1] = arr[1];
        sb[2] = arr[2];
        sb[3] = arr[3];
        sb[4] = arr[4];
        sb[5] = arr[5];
        sb[6] = arr[6];
        sb[7] = arr[7];

        let bitCounts = new Uint16Array(256);
        if (e.b) {
          bitCounts.set(e.b);
        } else {
          const ctz32 = Sys.ctz32;
          let w0 = sdr.b[0];
          while (w0 !== 0) {
            const b = ctz32(w0);
            bitCounts[b] = e.c;
            w0 = (w0 & (w0 - 1)) >>> 0;
          }
          let w1 = sdr.b[1];
          while (w1 !== 0) {
            const b = ctz32(w1);
            bitCounts[32 + b] = e.c;
            w1 = (w1 & (w1 - 1)) >>> 0;
          }
          let w2 = sdr.b[2];
          while (w2 !== 0) {
            const b = ctz32(w2);
            bitCounts[64 + b] = e.c;
            w2 = (w2 & (w2 - 1)) >>> 0;
          }
          let w3 = sdr.b[3];
          while (w3 !== 0) {
            const b = ctz32(w3);
            bitCounts[96 + b] = e.c;
            w3 = (w3 & (w3 - 1)) >>> 0;
          }
          let w4 = sdr.b[4];
          while (w4 !== 0) {
            const b = ctz32(w4);
            bitCounts[128 + b] = e.c;
            w4 = (w4 & (w4 - 1)) >>> 0;
          }
          let w5 = sdr.b[5];
          while (w5 !== 0) {
            const b = ctz32(w5);
            bitCounts[160 + b] = e.c;
            w5 = (w5 & (w5 - 1)) >>> 0;
          }
          let w6 = sdr.b[6];
          while (w6 !== 0) {
            const b = ctz32(w6);
            bitCounts[192 + b] = e.c;
            w6 = (w6 & (w6 - 1)) >>> 0;
          }
          let w7 = sdr.b[7];
          while (w7 !== 0) {
            const b = ctz32(w7);
            bitCounts[224 + b] = e.c;
            w7 = (w7 & (w7 - 1)) >>> 0;
          }
        }

        // Reconstruct bitBank from bitCounts
        let bitBank = Array.from({ length: 12 }, () => new Uint32Array(8));
        for (let idx = 0; idx < 256; idx++) {
          const cnt = bitCounts[idx];
          if (cnt > 0) {
            const wordIdx = idx >> 5;
            const bitMask = 1 << (idx & 31);
            if (cnt & 1) bitBank[0][wordIdx] |= bitMask;
            if (cnt & 2) bitBank[1][wordIdx] |= bitMask;
            if (cnt & 4) bitBank[2][wordIdx] |= bitMask;
            if (cnt & 8) bitBank[3][wordIdx] |= bitMask;
            if (cnt & 16) bitBank[4][wordIdx] |= bitMask;
            if (cnt & 32) bitBank[5][wordIdx] |= bitMask;
            if (cnt & 64) bitBank[6][wordIdx] |= bitMask;
            if (cnt & 128) bitBank[7][wordIdx] |= bitMask;
            if (cnt & 256) bitBank[8][wordIdx] |= bitMask;
            if (cnt & 512) bitBank[9][wordIdx] |= bitMask;
            if (cnt & 1024) bitBank[10][wordIdx] |= bitMask;
            if (cnt & 2048) bitBank[11][wordIdx] |= bitMask;
          }
        }

        this.causalMatrix.set(e.h, {
          deltaSum: sdr,
          bitCounts: bitCounts,
          count: e.c,
          bitBank: bitBank,
          argsHistory: [],
        });
        this.actionCounts.set(e.h, e.c);
      }

      // Import Temporal Sequences
      if (data.temporal) {
        this.temporalSequences.clear();
        for (const e of data.temporal) {
          if (!this.temporalSequences.has(e.h1)) {
            this.temporalSequences.set(e.h1, new Map());
          }
          const sdr = SDR.acquire();
          const sb = sdr.b;
          const arr = e.s;
          sb[0] = arr[0];
          sb[1] = arr[1];
          sb[2] = arr[2];
          sb[3] = arr[3];
          sb[4] = arr[4];
          sb[5] = arr[5];
          sb[6] = arr[6];
          sb[7] = arr[7];
          this.temporalSequences
            .get(e.h1)
            .set(e.h2, { deltaSum: sdr, count: e.c });
        }
      }

      // Import Contextual Rules
      if (data.contextual) {
        this.contextualRules.clear();
        for (const entry of data.contextual) {
          const rules = entry.r.map((r) => {
            const context = SDR.acquire();
            const delta = SDR.acquire();
            const cb = context.b;
            const db = delta.b;
            const rc = r.c;
            const rd = r.d;
            cb[0] = rc[0];
            db[0] = rd[0];
            cb[1] = rc[1];
            db[1] = rd[1];
            cb[2] = rc[2];
            db[2] = rd[2];
            cb[3] = rc[3];
            db[3] = rd[3];
            cb[4] = rc[4];
            db[4] = rd[4];
            cb[5] = rc[5];
            db[5] = rd[5];
            cb[6] = rc[6];
            db[6] = rd[6];
            cb[7] = rc[7];
            db[7] = rd[7];
            return { context, delta, weight: r.w, uses: r.u, successes: r.s };
          });
          this.contextualRules.set(entry.h, rules);
        }
      }
    } catch (e) {
      console.error("Failed to import Inference Engine State", e);
    }
  }

  clear() {
    for (const entry of this.causalMatrix.values()) {
      if (entry && entry.deltaSum) {
        try { SDR.release(entry.deltaSum); } catch (e) {}
      }
    }
    this.causalMatrix.clear();
    this.actionCounts.clear();

    for (const map of this.temporalSequences.values()) {
      for (const entry of map.values()) {
        if (entry && entry.deltaSum) {
          try { SDR.release(entry.deltaSum); } catch (e) {}
        }
      }
      map.clear();
    }
    this.temporalSequences.clear();

    for (const rules of this.contextualRules.values()) {
      for (const r of rules) {
        if (r.context) try { SDR.release(r.context); } catch (e) {}
        if (r.delta) try { SDR.release(r.delta); } catch (e) {}
      }
    }
    this.contextualRules.clear();
    this.rules = [];
    this.actionHistory = [];
  }

  destroy() {
    this.clear();
  }
}

