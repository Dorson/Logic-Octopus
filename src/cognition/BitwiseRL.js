import { ToolForge } from "../ToolForge.js";
import { BitIntel } from "../BitIntel.js";
import { SDR } from "../structs.js";
import { LSHIndex } from "../structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { bus } from "../bus.js";

export class MacroAction {
  constructor(toolSequence, goalSDR = null, reward = 0) {
    this.toolSequence = toolSequence; // Array of { toolName, args }
    this.goalSDR = goalSDR ? SDR.from(goalSDR) : null; // The state SDR this macro-action aims to achieve
    this.reward = reward;
    this.frequency = 1;
    this.id = String(Sys.hash(toolSequence.map((a) => a.toolName).join("_")) >>> 0).substring(0, 6);
  }
}

export class BitwiseRL {
  get ToolForge() {
    try {
      return ToolForge;
    } catch (e) {
      return null;
    }
  }

  constructor() {
    this.experiences = new Map(); // Map<id, experience>
    this.actionIndex = new Map(); // Map<actionHash, LSHIndex>
    this.goalIndex = new LSHIndex(4); // Index for high-level goals
    this.macroActions = new Map(); // Map<goalHash, MacroAction[]>
    this.maxExperiences = 2000;

    // Step 41: Bitwise RL (Integer-based)
    this.alpha = 102; // 0.1 * 1024
    this.gamma = 922; // 0.9 * 1024
    this.scale = 1024;

    this.recentActions = [];
    this.macroThreshold = 1536; // 1.5 * 1024
    this.sequences = new Map();
    this._expCounter = 0;

    // Eligibility Traces (Bitwise)
    this.traces = new Map(); // Map<expId, intensity>

    this.recentExpRing = [];
    this.recentExpRingMax = 200;

    this.macroById = new Map();
    this.minQId = null;
    this.actionVisits = new Map(); // toolName -> count
    this.totalActionVisits = 0;

    this.experienceKeys = [];
    this.experienceKeyIndices = new Map();

    // Step 118: Bitwise Reflex Cache (Associative Multi-Probe Dual-Tier Architecture)
    this.reflexCache = new Map(); // contextHash -> { id, tool, args, confidence, sdr, lastUsed }
    this.reflexLSH = new LSHIndex(4, 8);
    this.qTable = new Array(64).fill(null).map(() => ({}));
  }

  _addExperienceKey(id) {
    if (!this.experienceKeyIndices.has(id)) {
      this.experienceKeyIndices.set(id, this.experienceKeys.length);
      this.experienceKeys.push(id);
    }
  }

  _removeExperienceKey(id) {
    const idx = this.experienceKeyIndices.get(id);
    if (idx !== undefined) {
      const last = this.experienceKeys.length - 1;
      if (idx !== last) {
        const lastId = this.experienceKeys[last];
        this.experienceKeys[idx] = lastId;
        this.experienceKeyIndices.set(lastId, idx);
      }
      this.experienceKeys.pop();
      this.experienceKeyIndices.delete(id);
    }
  }

  _hashAction(toolName) {
    return Sys.hash(toolName);
  }

  _hashSequence(actions) {
    return Sys.hash(actions.map((a) => a.toolName).join("_"));
  }

  update(
    stateSDR,
    toolName,
    reward,
    nextStateSDR,
    args = "",
    surprise = 0,
    effort = 1.0,
  ) {
    const actionHash = this._hashAction(toolName);

    // Track visits for UCT
    this.actionVisits.set(toolName, (this.actionVisits.get(toolName) || 0) + 1);
    this.totalActionVisits++;

    // Epistemic Integration: Evaluate existing and formulate new hypothesis
    try {
      if (BitIntel && BitIntel.epistemic) {
        BitIntel.epistemic.evaluate(stateSDR, nextStateSDR);
        if (reward > 0.8 || surprise > 0.5) {
          BitIntel.epistemic.formulateHypothesis(stateSDR, nextStateSDR);
        }
      }
    } catch (e) {
      // safe fail if circular dep
    }

    // Step 108: Intrinsic Curiosity Reward (Surprise Bonus)
    // If the outcome was surprising, we give a small intrinsic reward to encourage learning
    const curiosityWeight = 0.2;
    
    // Estimate Empowerment (Value of future choices)
    const maxNextQ = this.getMaxQ(nextStateSDR);
    const empowerment = Math.max(0, maxNextQ / this.scale) * 0.15; // 15% weight to empowerment
    
    // Compression Progress proxy: if effort was high but surprise is low, we compressed the task
    const compressionProgress = (effort > 1.2 && surprise < 0.2) ? 0.3 : 0;

    const intrinsicReward = (surprise * curiosityWeight) + empowerment + compressionProgress;
    const totalReward = reward + intrinsicReward;

    // STC Consolidation on High Reward
    if (totalReward > 0.8) {
      try { if (BitIntel && BitIntel.ensemble) { BitIntel.ensemble.consolidateTags(totalReward); } } catch(e){}
    }


    const intReward = Math.round(totalReward * this.scale);
    const cost = Math.log10(effort * 100 + 10); // Standardized logarithmic effort scaling
    const intRoi = Math.round((totalReward / cost) * this.scale);

    // Track recent actions
    this.recentActions.push({
      toolName,
      args,
      stateSDR: SDR.from(stateSDR),
      reward: intReward,
      roi: intRoi,
    });
    if (this.recentActions.length > 5) {
      const oldAct = this.recentActions.shift();
      if (oldAct && oldAct.stateSDR) SDR.release(oldAct.stateSDR);
    }

    // Track sequences
    if (this.recentActions.length >= 2) {
      const seqHash = this._hashSequence(this.recentActions);
      let seq = this.sequences.get(seqHash);
      if (!seq) {
         seq = { 
           count: 0, 
           totalReward: 0, 
           actions: this.recentActions.map(a => ({ toolName: a.toolName, args: a.args })),
           goalSDR: this.recentActions[this.recentActions.length - 1].stateSDR ? this.recentActions[this.recentActions.length - 1].stateSDR.clone() : null
         };
      }
      seq.count++;
      seq.totalReward += intReward;
      this.sequences.set(seqHash, seq);
    }

    // Evaluate if we should form a macro-action
    if (this.recentActions.length >= 3) {
      const cumulativeReward = this.recentActions.reduce(
        (sum, a) => sum + a.reward,
        0,
      );
      if (cumulativeReward > this.macroThreshold) {
        this._synthesizeMacroAction();
      }
    }

    // Optimization: Use actionIndex to only scan relevant experiences via LSH
    let lsh = this.actionIndex.get(actionHash);
    if (!lsh) {
      lsh = new LSHIndex(4);
      this.actionIndex.set(actionHash, lsh);
    }

    // Find existing experience with highest state similarity
    const cands = lsh.query(stateSDR, 10);
    let bestExp = null;
    let maxSim = 0;

    for (let id of cands) {
      const exp = this.experiences.get(id);
      if (!exp) continue;
      const cosSim = exp.stateSDR.cosine(stateSDR);
      const pDist = Bitwise.poincareDistance(exp.stateSDR.b, stateSDR.b);
      const pSim = 1.0 / (1.0 + pDist);
      let sim = 0.5 * cosSim + 0.5 * pSim;
      if (sim > maxSim) {
        maxSim = sim;
        bestExp = exp;
      }
    }

    // Estimate max Q for next state
    /* maxNextQ already computed */

    if (bestExp && maxSim > 0.8) {
      // Integer-based Q-update: Q = Q + alpha * (R + gamma * maxQ' - Q)
      const target = intReward + ((this.gamma * maxNextQ) >> 10);
      const error = target - bestExp.qValue;
      bestExp.qValue += (this.alpha * error) >> 10;
      bestExp.tdError = Math.abs(error);
      bestExp.surprise = surprise;
      bestExp.roi = intRoi;
      if (bestExp.nextStateSDR) SDR.release(bestExp.nextStateSDR);
      bestExp.nextStateSDR = SDR.from(nextStateSDR);

      // Update eligibility trace
      this.traces.set(bestExp.id, this.scale);
    } else {
      let newQ = intReward + ((this.gamma * maxNextQ) >> 10);
      const id = (this._expCounter++).toString();
      const newExp = {
        id,
        stateSDR: SDR.from(stateSDR),
        actionHash: actionHash,
        toolName: toolName,
        qValue: newQ,
        roi: intRoi,
        tdError: Math.abs(newQ),
        surprise: surprise,
        nextStateSDR: SDR.from(nextStateSDR),
      };

      this.experiences.set(id, newExp);
      this._addExperienceKey(id);
      lsh.insert(id, stateSDR);

      this.recentExpRing.push(id);
      if (this.recentExpRing.length > this.recentExpRingMax)
        this.recentExpRing.shift();

      if (
        this.minQId === null ||
        newQ < (this.experiences.get(this.minQId)?.qValue ?? Infinity)
      ) {
        this.minQId = id;
      }

      // Eligibility trace for new experience
      this.traces.set(id, this.scale);

      if (reward > 0.8 || reward < -0.1) {
        bus.emit("SWARM_BROADCAST", {
          type: "EXP",
          data: {
            state: Array.from(stateSDR.b),
            action: toolName,
            reward: reward,
            nextState: Array.from(nextStateSDR.b),
          },
        });
      }

      if (this.experiences.size > this.maxExperiences) {
        const pruneId = this.minQId || this.experiences.keys().next().value;
        const pruneExp = this.experiences.get(pruneId);
        if (pruneExp) {
          const lshToPrune = this.actionIndex.get(pruneExp.actionHash);
          if (lshToPrune) lshToPrune.remove(pruneId, pruneExp.stateSDR);
          if (pruneExp.stateSDR) SDR.release(pruneExp.stateSDR);
          if (pruneExp.nextStateSDR) SDR.release(pruneExp.nextStateSDR);
        }
        this.experiences.delete(pruneId);
        this._removeExperienceKey(pruneId);
        this.traces.delete(pruneId);
        this.minQId = null;
      }
    }

    // Step 118: Associative Multi-Probe Reflex Cache Update & Unlearning
    this._updateReflexCache(stateSDR, toolName, args, totalReward);

    // Step 41: Bitwise Eligibility Trace Propagation
    this._propagateTraces(intReward);
  }

  _updateReflexCache(stateSDR, toolName, args, totalReward) {
    if (!stateSDR) return;
    const contextHash = stateSDR.hash().toString();
    if (totalReward > 0.5) {
      const existing = this.reflexCache.get(contextHash);
      if (existing) {
        existing.confidence = Math.max(existing.confidence, totalReward);
        existing.args = args;
        existing.tool = toolName;
        existing.lastUsed = Date.now();
      } else {
        // Multi-probe associative query to check if a near-neighbor reflex already covers this
        let foundNear = null;
        if (this.reflexLSH) {
          const nearIds = this.reflexLSH.query(stateSDR, 4);
          for (const nid of nearIds) {
            const r = this.reflexCache.get(nid);
            if (r && r.sdr && r.tool === toolName) {
              const sim = stateSDR.hybridSimilarity(r.sdr);
              if (sim >= 0.85) {
                foundNear = r;
                break;
              }
            }
          }
        }
        if (foundNear) {
          foundNear.confidence = Math.min(1.0, foundNear.confidence * 0.8 + totalReward * 0.2);
          foundNear.lastUsed = Date.now();
        } else {
          const reflexEntry = {
            id: contextHash,
            tool: toolName,
            args,
            confidence: totalReward,
            sdr: stateSDR.clone(),
            lastUsed: Date.now(),
          };
          this.reflexCache.set(contextHash, reflexEntry);
          if (this.reflexLSH) {
            this.reflexLSH.insert(contextHash, stateSDR);
          }
        }
      }
    } else if (totalReward < -0.3) {
      // Failure punishment: associative unlearning across exact and near-neighbor reflexes
      let unlearnedCount = 0;
      if (this.reflexCache.has(contextHash)) {
        const exact = this.reflexCache.get(contextHash);
        if (exact && exact.sdr) {
          try { SDR.release(exact.sdr); } catch (e) {}
        }
        this.reflexCache.delete(contextHash);
        unlearnedCount++;
      }

      if (this.reflexLSH) {
        const nearIds = this.reflexLSH.query(stateSDR, 4);
        for (const nid of nearIds) {
          const r = this.reflexCache.get(nid);
          if (r && r.sdr && r.tool === toolName) {
            const sim = stateSDR.hybridSimilarity(r.sdr);
            if (sim >= 0.75) {
              r.confidence -= 0.35;
              if (r.confidence < 0.4) {
                try { SDR.release(r.sdr); } catch (e) {}
                this.reflexCache.delete(nid);
                unlearnedCount++;
              }
            }
          }
        }
      }

      if (unlearnedCount > 0) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `BitwiseRL: Associatively unlearned ${unlearnedCount} failed reflex mapping(s) due to punishment.`,
        });
      }
    }
  }

  _propagateTraces(reward) {
    const lambda = 819; // 0.8 * 1024
    for (const [id, intensity] of this.traces.entries()) {
      const exp = this.experiences.get(id);
      if (!exp) {
        this.traces.delete(id);
        continue;
      }

      // Update Q based on trace and reward
      if (reward !== 0) {
        const traceUpdate = (intensity * reward) >> 10;
        exp.qValue += (this.alpha * traceUpdate) >> 20; // Double scale reduction
      }

      // Decay trace
      const nextIntensity = (intensity * lambda) >> 10;
      if (nextIntensity < 10) {
        this.traces.delete(id);
      } else {
        this.traces.set(id, nextIntensity);
      }
    }
  }

  _synthesizeMacroAction() {
    if (!this.ToolForge) return;

    // Better Computer Science Method: Option Discovery via UCB1 Sequence Mining
    // Extracts optimal sequences based on upper confidence bounds instead of naive average reward.
    let bestSeqHash = null;
    let bestSeq = null;
    let maxUcb = this.macroThreshold;
    const totalSequences = Array.from(this.sequences.values()).reduce((sum, s) => sum + s.count, 0) || 1;

    for (const [hash, seq] of this.sequences.entries()) {
      if (seq.count < 3 || !seq.goalSDR || !seq.actions || seq.actions.length < 2) continue;
      
      const avgReward = seq.totalReward / seq.count;
      // UCB1 Exploration Term for hierarchical macro discovery
      const ucb = avgReward + Math.sqrt((2 * Math.log(totalSequences)) / seq.count);
      
      if (ucb > maxUcb) {
        maxUcb = ucb;
        bestSeqHash = hash;
        bestSeq = seq;
      }
    }

    if (!bestSeqHash || !bestSeq) return;

    // The "Goal" of this macro-action is the final state reached in the sequence
    const goalSDR = bestSeq.goalSDR;

    // Create MacroAction
    const macro = new MacroAction(
      bestSeq.actions,
      goalSDR,
      (bestSeq.totalReward / bestSeq.count) / this.scale,
    );

    if (this.ToolForge.registerMacroAction(macro)) {
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `Hierarchical Macro-Action synthesized via UCB1 Sequence Mining: [macro_rl_${macro.id}] for goal [${goalSDR.hash().toString(16)}]`,
      });

      // Store in hierarchical index
      const goalHash = goalSDR.hash();
      let macros = this.macroActions.get(goalHash) || [];
      macros.push(macro);
      this.macroActions.set(goalHash, macros);
      this.goalIndex.insert(macro.id, goalSDR);

      this.macroById.set(macro.id, macro);
      
      // Remove synthesized sequence to prevent re-bundling
      this.sequences.delete(bestSeqHash);

      // Clear recent actions to prevent duplicate macros
      for (const a of this.recentActions) {
        if (a && a.stateSDR) SDR.release(a.stateSDR);
      }
      this.recentActions = [];
    }
  }

  // Ingest high-value experiences from swarm peers
  ingestSwarmExperience(stateArr, toolName, reward, nextStateArr) {
    const actionHash = this._hashAction(toolName);
    const stateSDR = SDR.acquire();
    stateSDR.b.set(stateArr);
    const intReward = Math.round(reward * this.scale);

    let nextStateSDR = null;
    if (nextStateArr) {
      nextStateSDR = SDR.acquire();
      nextStateSDR.b.set(nextStateArr);
    }

    // Check if we already have a similar experience
    let lsh = this.actionIndex.get(actionHash);
    if (!lsh) {
      lsh = new LSHIndex(4);
      this.actionIndex.set(actionHash, lsh);
    }

    const cands = lsh.query(stateSDR, 5);
    for (let id of cands) {
      const exp = this.experiences.get(id);
      if (exp) {
        const sim = exp.stateSDR.hybridSimilarity(stateSDR);
        if (sim > 0.88) {
          // Already known - release acquired SDRs
          SDR.release(stateSDR);
          if (nextStateSDR) SDR.release(nextStateSDR);
          return;
        }
      }
    }

    // Add as new social experience
    const id = "social_" + (this._expCounter++).toString();
    const newExp = {
      id,
      stateSDR: stateSDR,
      actionHash: actionHash,
      toolName: toolName,
      qValue: intReward,
      roi: Math.round((reward || 1) * this.scale), // Default ROI for social
      social: true,
      nextStateSDR: nextStateSDR,
    };

    this.experiences.set(id, newExp);
    this._addExperienceKey(id);
    lsh.insert(id, stateSDR);

    this.recentExpRing.push(id);
    if (this.recentExpRing.length > this.recentExpRingMax)
      this.recentExpRing.shift();

    if (
      this.minQId === null ||
      intReward < (this.experiences.get(this.minQId)?.qValue ?? Infinity)
    ) {
      this.minQId = id;
    }

    // Pruning if needed
    if (this.experiences.size > this.maxExperiences) {
      const pruneId = this.minQId || this.experiences.keys().next().value;
      const pruneExp = this.experiences.get(pruneId);
      if (pruneExp) {
        const lshToPrune = this.actionIndex.get(pruneExp.actionHash);
        if (lshToPrune) lshToPrune.remove(pruneId, pruneExp.stateSDR);
        if (pruneExp.stateSDR) SDR.release(pruneExp.stateSDR);
        if (pruneExp.nextStateSDR) SDR.release(pruneExp.nextStateSDR);
      }
      this.experiences.delete(pruneId);
      this._removeExperienceKey(pruneId);
      this.minQId = null;
    }
  }

  getMaxQ(stateSDR) {
    let maxQ = -Infinity;
    // Fast O(1) evaluation of all known action spaces instead of blindly sampling 10
    const keys = Array.from(this.actionIndex.keys());
    let samples = keys;
    
    // Evaluate up to 32 actions deterministically. If more, use rigorous Fisher-Yates unbiased shuffle.
    if (keys.length > 32) {
      samples = [...keys];
      for (let i = samples.length - 1; i > 0; i--) {
        const j = Math.floor(RNG.next() * (i + 1));
        [samples[i], samples[j]] = [samples[j], samples[i]];
      }
      samples = samples.slice(0, 32);
    }

    for (let actionHash of samples) {
      const lsh = this.actionIndex.get(actionHash);
      if (!lsh) continue;

      // Find closest state in bucket via LSH
      const cands = lsh.query(stateSDR, 5);
      let bestExp = null;
      let maxSim = -1;
      for (let id of cands) {
        const exp = this.experiences.get(id);
        if (!exp) continue;
        const sim = exp.stateSDR.hybridSimilarity(stateSDR);
        if (sim > maxSim) {
          maxSim = sim;
          bestExp = exp;
        }
      }

      if (bestExp && maxSim > 0.3) {
        if (bestExp.qValue > maxQ) maxQ = bestExp.qValue;
      }
    }

    return maxQ === -Infinity ? 0 : maxQ;
  }

  // Step 122: Optimized Dream State (Model-Based RL)
  dream(inferenceEngine, transformer = null, emotionSdr = null) {
    if (this.experiences.size < 10) return "Not enough experiences to dream.";

    let dreamCount = 0;
    const samples = 10; // Increased dream batch size for richer off-policy learning

    const keys = this.experienceKeys;
    if (keys.length < 5) return "Not enough experiences to dream.";

    // Prioritized Experience Replay (PER): Select candidates based on TD error magnitude and recent ring
    const candidateIds = [];
    const seenCandIds = new Set();
    if (this.recentExpRing && this.recentExpRing.length > 0) {
      for (let j = this.recentExpRing.length - 1; j >= Math.max(0, this.recentExpRing.length - 5); j--) {
        const rId = this.recentExpRing[j];
        if (!seenCandIds.has(rId)) {
          seenCandIds.add(rId);
          candidateIds.push(rId);
        }
      }
    }

    // Fast bounded Top-10 selection by TD-error without full array sorting
    const topTdExps = [];
    for (const exp of this.experiences.values()) {
      const td = exp.tdError || 0;
      if (topTdExps.length < 10) {
        topTdExps.push(exp);
        if (topTdExps.length === 10) {
          topTdExps.sort((a, b) => (a.tdError || 0) - (b.tdError || 0));
        }
      } else if (td > (topTdExps[0].tdError || 0)) {
        topTdExps[0] = exp;
        topTdExps.sort((a, b) => (a.tdError || 0) - (b.tdError || 0));
      }
    }

    for (let j = topTdExps.length - 1; j >= 0; j--) {
      const exp = topTdExps[j];
      if (!seenCandIds.has(exp.id)) {
        seenCandIds.add(exp.id);
        candidateIds.push(exp.id);
      }
    }

    for (const id of candidateIds.slice(0, samples)) {
      const exp = this.experiences.get(id);
      if (!exp) continue;

      // 2. Predict outcome
      // Use deterministic ratio: 7 out of 10 dreams use the Transformer
      if (typeof this._dreamTransformerAcc === "undefined") this._dreamTransformerAcc = 0;
      this._dreamTransformerAcc++;
      
      if (transformer && (this._dreamTransformerAcc % 10) < 7) {
        // Use BitwiseTransformer for more realistic sequence prediction
        // We simulate the context by using the experience's state
        const simulatedNextSDR = transformer.predict(
          exp.stateSDR,
          0.0,
          emotionSdr,
        );
        const maxNextQ = this.getMaxQ(simulatedNextSDR);

        // Update Q-value (Dyna-Q style with fixed-point integer scaling)
        const oldQ = exp.qValue;
        const target = ((this.gamma * maxNextQ) >> 10);
        const error = target - oldQ;
        const simulatedUpdate = oldQ + ((this.alpha * error) >> 10);
        exp.qValue = simulatedUpdate;
        exp.tdError = Math.abs(error);
        SDR.release(simulatedNextSDR);
      } else if (inferenceEngine && typeof inferenceEngine.predict === "function") {
        // Fallback to Causal Model + Bitwise OR
        const prediction = inferenceEngine.predict(
          exp.actionHash,
          exp.stateSDR,
        );
        const predictedDelta = prediction ? prediction.delta : null;

        if (predictedDelta && predictedDelta.b && exp.stateSDR && exp.stateSDR.b) {
          SDR.withTemp((simulatedNextSDR) => {
            for (let w = 0; w < 8; w++) {
              simulatedNextSDR.b[w] =
                (exp.stateSDR.b[w] | predictedDelta.b[w]) >>> 0;
            }

            const maxNextQ = this.getMaxQ(simulatedNextSDR);
            const oldQ = exp.qValue;
            const target = ((this.gamma * maxNextQ) >> 10);
            const error = target - oldQ;
            const simulatedUpdate = oldQ + ((this.alpha * error) >> 10);
            exp.qValue = simulatedUpdate;
            exp.tdError = Math.abs(error);
          });
        }
        if (predictedDelta) SDR.release(predictedDelta);
      }

      dreamCount++;
    }

    // Q-value decay
    if (RNG.next() < 0.1) {
      // 10% of dream cycles
      // Decay sequentially in O(1) time using a cyclic pointer to guarantee every experience is uniformly decayed without double-dipping.
      const len = this.experienceKeys.length;
      const decaySamples = Math.min(100, len);
      
      if (!this._decayIdx || this._decayIdx >= len) this._decayIdx = 0;
      
      for (let i = 0; i < decaySamples; i++) {
        const id = this.experienceKeys[this._decayIdx];
        const exp = this.experiences.get(id);
        if (exp) exp.qValue *= 0.995; // half-life ~140 dream cycles
        
        this._decayIdx = (this._decayIdx + 1) % len;
      }
    }

    return `Dreamed ${dreamCount} prioritized scenarios. Refined Q-values using ${transformer ? "Transformer" : "Causal Model"}.`;
  }

  // Periodic maintenance to prevent infinite memory growth over centuries of autonomy
  decay() {
    // Prune macro actions to prevent memory bloat
    if (this.macroById.size > 2000) {
      const sortedMacros = Array.from(this.macroById.entries()).sort((a, b) => b[1].reward - a[1].reward);
      this.macroById.clear();
      this.macroActions.clear();
      // goalIndex rebuild is skipped since we don't store goalSDR, we just let it grow slowly or we can just keep the references.
      // Better: we just keep the top 1000 macros. The goalIndex will have some dangling IDs, but query() will just yield missing IDs.
      for (let i = 0; i < 1000; i++) {
        if (sortedMacros[i]) {
          const macro = sortedMacros[i][1];
          this.macroById.set(macro.id, macro);
          const macros = this.macroActions.get(macro.goalHash) || [];
          macros.push(macro);
          this.macroActions.set(macro.goalHash, macros);
        }
      }
    }

    // Decay sequences map
    if (this.sequences.size > 5000) {
      const sortedSeqs = Array.from(this.sequences.entries()).sort((a, b) => b[1].count - a[1].count);
      this.sequences.clear();
      for (let i = 0; i < 2000; i++) {
        if (sortedSeqs[i]) {
          sortedSeqs[i][1].count = Math.max(1, Math.floor(sortedSeqs[i][1].count * 0.9));
          this.sequences.set(sortedSeqs[i][0], sortedSeqs[i][1]);
        }
      }
    }

    // Decay reflex cache
    if (this.reflexCache.size > 2000) {
      const sortedReflex = Array.from(this.reflexCache.entries()).sort(
        (a, b) => (b[1].confidence || 0) - (a[1].confidence || 0)
      );
      this.reflexCache.clear();
      if (this.reflexLSH) this.reflexLSH.clear();
      for (let i = 0; i < 1000; i++) {
        const item = sortedReflex[i];
        if (item) {
          this.reflexCache.set(item[0], item[1]);
          if (item[1].sdr && this.reflexLSH) {
            this.reflexLSH.insert(item[0], item[1].sdr);
          }
        }
      }
      // Release pruned reflex SDRs
      for (let i = 1000; i < sortedReflex.length; i++) {
        const item = sortedReflex[i];
        if (item && item[1] && item[1].sdr) {
          try {
            SDR.release(item[1].sdr);
          } catch (e) {}
        }
      }
    }
  }

  /**
   * Hierarchical RL Options Framework
   * Registers a multi-step HTN plan as a single monolithic temporal Macro-Action (Option).
   */
  registerHTNOption(goalSDR, tasks, reward) {
    const macroId = (this._expCounter++).toString();
    const macro = {
      id: macroId,
      sequence: tasks,
      reward: reward * this.scale,
      goalHash: goalSDR.hash()
    };
    
    let macros = this.macroActions.get(macro.goalHash) || [];
    macros.push(macro);
    this.macroActions.set(macro.goalHash, macros);
    
    this.goalIndex.insert(macro.id, goalSDR);
    this.macroById.set(macro.id, macro);
    
    if (typeof bus !== 'undefined') {
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `RL Options Framework: HTN Plan compiled into Macro-Action [macro_rl_${macroId}] (${tasks.length} steps)`
      });
    }
  }

  recommendAction(stateSDR, availableTools, agent, currentGoalSDR = null) {
    // Optimization: Convert availableTools to a Set for O(1) lookups
    const toolSet = new Set(availableTools || []);

    // Step 118: Bitwise Reflex Cache (Associative Multi-Probe Dual-Tier Architecture)
    const contextHash = stateSDR.hash().toString();
    let reflexCandidate = null;
    let reflexSim = 1.0;

    // Fast O(1) exact hash match
    if (this.reflexCache.has(contextHash)) {
      reflexCandidate = this.reflexCache.get(contextHash);
    } else if (this.reflexLSH && this.reflexCache.size > 0) {
      // Associative near-neighbor scan via LSH and Hamming/Jaccard similarity
      const candidateIds = this.reflexLSH.query(stateSDR, 4);
      let bestSim = 0;
      for (const candId of candidateIds) {
        const candidate = this.reflexCache.get(candId);
        if (candidate && candidate.sdr) {
          const sim = stateSDR.hybridSimilarity(candidate.sdr);
          if (sim >= 0.72 && sim > bestSim) {
            bestSim = sim;
            reflexCandidate = candidate;
            reflexSim = sim;
          }
        }
      }
    }

    if (reflexCandidate && reflexCandidate.confidence > 0.85 && toolSet.has(reflexCandidate.tool)) {
      reflexCandidate.lastUsed = Date.now();
      return {
        tool: reflexCandidate.tool,
        qValue: reflexCandidate.confidence * reflexSim * 2000,
        reflex: true,
      };
    }

    // Step 121: Hierarchical Goal Selection
    // Check if there's a high-level goal we can pursue
    const potentialGoals = this.goalIndex.query(stateSDR, 3);
    let bestMacro = null;
    let bestMacroQ = -Infinity;

    for (let macroId of potentialGoals) {
      // Find the macro action associated with this goal
      const m = this.macroById.get(macroId);
      if (m && m.reward > bestMacroQ) {
        bestMacroQ = m.reward;
        bestMacro = m;
      }
    }

    // If a high-value macro-action is available, prioritize it
    if (
      bestMacro &&
      bestMacroQ > 1.0 &&
      toolSet.has(`macro_rl_${bestMacro.id}`)
    ) {
      return {
        tool: `macro_rl_${bestMacro.id}`,
        qValue: bestMacroQ,
        hierarchical: true,
      };
    }

    let bestTool = null;
    let maxQ = -Infinity;

    // Step 110: Optimization - Use Bitwise Tool Index to narrow search space
    const relevantTools =
      this.ToolForge && this.ToolForge.findRelevantTools
        ? this.ToolForge.findRelevantTools(stateSDR, 12)
        : [];
    let toolsToScan =
      relevantTools.length > 0
        ? relevantTools.filter((t) => toolSet.has(t))
        : availableTools || [];
    if (toolsToScan.length === 0) toolsToScan = availableTools || [];

    const fm = agent.reasoning?.forwardModel;
    const nsr = agent.reasoning?.logicEngine?.nsr;
    const emotionSdr = agent.emotions?.state;
    const eBias = agent.emotions?.getBias() || {
      curiosity: 0.5,
      exploration: 0.1,
    };

    let mctsBestAction = null;
    if (fm && typeof fm.planMCTS === "function" && currentGoalSDR && toolsToScan.length > 1) {
      const candidateActionObjs = toolsToScan.slice(0, 12).map((t) => ({ name: t }));
      const mctsResult = fm.planMCTS(stateSDR, currentGoalSDR, candidateActionObjs, {
        budget: 20,
        maxDepth: 3,
      });
      if (mctsResult && mctsResult.bestAction) {
        mctsBestAction = mctsResult.bestAction.name;
      }
    }

    for (let tool of toolsToScan) {
      const actionHash = this._hashAction(tool);
      let estimatedQ = 0;

      if (tool === mctsBestAction) {
        estimatedQ += Math.round(0.8 * this.scale); // MCTS forward lookahead tree prior bonus
      }

      // 1. Bitwise Action Selection (Motor Cortex)
      // Use Forward Model to predict next state
      let predictedNextState = null;
      if (fm) {
        const fmResult = fm.simulate(stateSDR, tool);
        if (fmResult && fmResult.sdr) {
          predictedNextState = fmResult.sdr;
        }
      }

      // Fallback to inference engine if FM doesn't know
      if (!predictedNextState && agent.inference) {
        const prediction = agent.inference.predict(actionHash, stateSDR);
        if (prediction && prediction.delta) {
          predictedNextState = stateSDR.bind(prediction.delta);
          SDR.release(prediction.delta);
        }
      }

      if (predictedNextState) {
        // 2. Evaluate the predicted state

        // Goal Alignment
        if (currentGoalSDR) {
          const calcRLGoalSim = (s1, s2) => {
            return s1.hybridSimilarity(s2);
          };
          const currentDist = calcRLGoalSim(stateSDR, currentGoalSDR);
          const nextDist = calcRLGoalSim(predictedNextState, currentGoalSDR);
          if (nextDist > currentDist) {
            estimatedQ += Math.round(
              (nextDist - currentDist) *
                2.0 *
                this.scale *
                (1 + eBias.curiosity),
            );
          }
        }

        // Emotional/Contextual Bias via NSR
        if (nsr) {
          SDR.withTemp((biasedState) => {
            const bsb = biasedState.b;
            const ssb = stateSDR.b;
            if (emotionSdr) {
              const esb = emotionSdr.b;
              bsb[0] = ssb[0] | esb[0];
              bsb[1] = ssb[1] | esb[1];
              bsb[2] = ssb[2] | esb[2];
              bsb[3] = ssb[3] | esb[3];
              bsb[4] = ssb[4] | esb[4];
              bsb[5] = ssb[5] | esb[5];
              bsb[6] = ssb[6] | esb[6];
              bsb[7] = ssb[7] | esb[7];
            } else {
              bsb[0] = ssb[0];
              bsb[1] = ssb[1];
              bsb[2] = ssb[2];
              bsb[3] = ssb[3];
              bsb[4] = ssb[4];
              bsb[5] = ssb[5];
              bsb[6] = ssb[6];
              bsb[7] = ssb[7];
            }

            SDR.withTemp((actionSDR) => {
              if (fm) {
                const resultActionSDR = fm.encodeAction(tool);
                if (resultActionSDR && resultActionSDR.b) {
                  actionSDR.b.set(resultActionSDR.b);
                  SDR.release(resultActionSDR);
                }
              }

              const relationSDR = nsr.getRelationVector("causes");
              const boundState = nsr.bind(biasedState, actionSDR);
              const energy = nsr.evaluateEnergy(
                boundState,
                relationSDR,
                predictedNextState,
              );
              if (boundState) SDR.release(boundState);
              const nsrReward = Math.max(0, -energy / 100.0);
              estimatedQ += Math.round(nsrReward * this.scale);
            });
          });

          if (agent && agent.reasoning && agent.reasoning.logicEngine) {
            if (ToolForge) {
              const isProne = agent.reasoning.logicEngine.isStateFailureProne(
                tool,
                predictedNextState,
                ToolForge.errorHistory || [],
                ToolForge.successHistory || [],
              );
              if (isProne) {
                estimatedQ -= 1000 * this.scale; // Heavy penalty for bitwise failure invariant
              }
            }
          }
        }

        // Curiosity (Surprise/Anomaly)
        const isAnomalous =
          BitIntel && BitIntel.detectAnomaly
            ? BitIntel.detectAnomaly(predictedNextState)
            : 0;
        const curiosityWeight = Math.min(0.9, agent.curiosity || 0.5);
        estimatedQ += Math.round(isAnomalous * curiosityWeight * this.scale);

        // Safe release after state prediction evaluation
        SDR.release(predictedNextState);
        predictedNextState = null;
      }

      // 3. Extrinsic Reward (Q-Table)
      let qTableValue = 0;
      let totalWeight = 0;
      const lsh = this.actionIndex.get(actionHash);
      if (lsh) {
        const cands = lsh.query(stateSDR, 10);
        for (let id of cands) {
          const exp = this.experiences.get(id);
          if (!exp) continue;
          const sim = exp.stateSDR.hybridSimilarity(stateSDR);
          if (sim > 0.2) {
            // ROI-Biased scoring: ROI acts as a multiplier on Q-value
            const roiBias = (exp.roi || this.scale) / this.scale;
            qTableValue += exp.qValue * sim * roiBias;
            totalWeight += sim;
          }
        }
      }
      if (totalWeight > 0) {
        estimatedQ += Math.round(qTableValue / totalWeight);
      }

      // 4. Advanced Exploration (Thompson Sampling / Uncertainty-based + UCT)
      const explorationWeight = eBias.curiosity;
      const visits = this.actionVisits.get(tool) || 1;
      const uctBonus = Math.sqrt(Math.log(this.totalActionVisits + 1) / visits);

      const uncertainty = 1.0 / (1.0 + totalWeight);
      const explorationBonus =
        (RNG.next() * 0.3 + 0.3) *
        uncertainty *
        explorationWeight *
        (1 + eBias.exploration) *
        uctBonus;
      estimatedQ += Math.round(explorationBonus * this.scale);

      if (estimatedQ > maxQ) {
        maxQ = estimatedQ;
        bestTool = tool;
      }

      // Step 142: ROI-Driven Satisficing Early-Exit
      // Instead of just pure Q, we check if the expected ROI is high enough to stop searching
      const estimatedRoi = estimatedQ / (totalWeight || 1.0) / this.scale;
      const SATISFICING_ROI = 2.5;
      if (estimatedRoi >= SATISFICING_ROI && maxQ > this.scale) {
        break; // Highly efficient action found, stop scanning to save compute
      }

      // Fallback: legacy satisficing
      const SATISFICING_Q = 4 * this.scale;
      if (maxQ >= SATISFICING_Q) {
        break; // High reward action found
      }
    }

    return { tool: bestTool, qValue: maxQ / this.scale };
  }

  /**
   * Distributional Reinforcement Learning (Categorical C51 with Bellman Projection):
   * Learns the full probability distribution over return random variable Z(s, a) instead of scalar Q(s, a).
   * @param {SDR} stateSDR
   * @param {string} toolName
   * @param {number} reward
   * @param {SDR} nextStateSDR
   * @param {number} [gamma=0.9]
   * @param {number} [lr=0.15]
   * @returns {{ mean: number, variance: number, probabilities: Float32Array, atoms: Float32Array }}
   */
  distributionalQUpdate(stateSDR, toolName, reward, nextStateSDR, gamma = 0.9, lr = 0.15) {
    if (!this._c51Distributions) {
      this._c51Distributions = new Map(); // key -> Float32Array(51)
      this._c51NumAtoms = 51;
      this._c51VMin = -10.0;
      this._c51VMax = 10.0;
      this._c51DeltaZ = (this._c51VMax - this._c51VMin) / (this._c51NumAtoms - 1);
      this._c51Atoms = new Float32Array(this._c51NumAtoms);
      for (let i = 0; i < this._c51NumAtoms; i++) {
        this._c51Atoms[i] = this._c51VMin + i * this._c51DeltaZ;
      }
    }

    const stateKey = `${Sys.hash(toolName)}_${stateSDR && stateSDR.b ? (stateSDR.hash() >>> 0) : "0"}`;
    const nextKey = `${Sys.hash(toolName)}_${nextStateSDR && nextStateSDR.b ? (nextStateSDR.hash() >>> 0) : "0"}`;

    // Initialize prior uniform distributions if not present with bounded capacity
    if (!this._c51Distributions.has(stateKey)) {
      if (this._c51Distributions.size >= 2048) {
        const firstKey = this._c51Distributions.keys().next().value;
        if (firstKey) this._c51Distributions.delete(firstKey);
      }
      const initP = new Float32Array(this._c51NumAtoms);
      initP.fill(1.0 / this._c51NumAtoms);
      this._c51Distributions.set(stateKey, initP);
    }
    if (!this._c51Distributions.has(nextKey)) {
      if (this._c51Distributions.size >= 2048) {
        const firstKey = this._c51Distributions.keys().next().value;
        if (firstKey) this._c51Distributions.delete(firstKey);
      }
      const initPNext = new Float32Array(this._c51NumAtoms);
      initPNext.fill(1.0 / this._c51NumAtoms);
      this._c51Distributions.set(nextKey, initPNext);
    }

    const currentP = this._c51Distributions.get(stateKey);
    const nextP = this._c51Distributions.get(nextKey);

    // Projected Categorical Bellman Operator: Phi * T * Z
    const targetM = new Float32Array(this._c51NumAtoms);

    for (let j = 0; j < this._c51NumAtoms; j++) {
      const pNext_j = nextP[j];
      const projectedTz = Math.max(this._c51VMin, Math.min(this._c51VMax, reward + gamma * this._c51Atoms[j]));
      const b_j = (projectedTz - this._c51VMin) / this._c51DeltaZ;
      const l = Math.floor(b_j);
      const u = Math.ceil(b_j);

      if (l === u) {
        targetM[l] += pNext_j;
      } else {
        targetM[l] += pNext_j * (u - b_j);
        targetM[u] += pNext_j * (b_j - l);
      }
    }

    // Cross-Entropy Loss Stochastic Gradient Step with KL stabilization
    let mean = 0;
    let sumP = 0;
    for (let i = 0; i < this._c51NumAtoms; i++) {
      currentP[i] = Math.max(1e-7, currentP[i] + lr * (targetM[i] - currentP[i]));
      sumP += currentP[i];
    }
    for (let i = 0; i < this._c51NumAtoms; i++) {
      currentP[i] /= sumP;
      mean += currentP[i] * this._c51Atoms[i];
    }

    let variance = 0;
    for (let i = 0; i < this._c51NumAtoms; i++) {
      const diff = this._c51Atoms[i] - mean;
      variance += currentP[i] * diff * diff;
    }

    return {
      mean,
      variance,
      probabilities: currentP,
      atoms: this._c51Atoms
    };
  }

  /**
   * Retrieves return distribution and computes risk-sensitive metrics (CVaR, VaR, Skewness).
   * @param {SDR} stateSDR
   * @param {string} toolName
   * @returns {{ mean: number, variance: number, skewness: number, cvar: Function, probabilities: Float32Array, atoms: Float32Array }}
   */
  getReturnDistribution(stateSDR, toolName) {
    if (!this._c51Distributions) {
      this._c51Distributions = new Map();
      this._c51NumAtoms = 51;
      this._c51VMin = -10.0;
      this._c51VMax = 10.0;
      this._c51DeltaZ = (this._c51VMax - this._c51VMin) / (this._c51NumAtoms - 1);
      this._c51Atoms = new Float32Array(this._c51NumAtoms);
      for (let i = 0; i < this._c51NumAtoms; i++) {
        this._c51Atoms[i] = this._c51VMin + i * this._c51DeltaZ;
      }
    }

    const stateKey = `${Sys.hash(toolName)}_${stateSDR && stateSDR.b ? (stateSDR.hash() >>> 0) : "0"}`;
    let p = this._c51Distributions.get(stateKey);
    if (!p) {
      p = new Float32Array(this._c51NumAtoms);
      p.fill(1.0 / this._c51NumAtoms);
    }

    let mean = 0;
    for (let i = 0; i < this._c51NumAtoms; i++) mean += p[i] * this._c51Atoms[i];

    let variance = 0;
    let m3 = 0;
    for (let i = 0; i < this._c51NumAtoms; i++) {
      const diff = this._c51Atoms[i] - mean;
      variance += p[i] * diff * diff;
      m3 += p[i] * diff * diff * diff;
    }
    const std = Math.sqrt(Math.max(1e-7, variance));
    const skewness = m3 / (std * std * std);

    // Conditional Value at Risk (CVaR_alpha: expected return conditioned on being in lower alpha tail)
    const cvar = (alpha = 0.1) => {
      let cumulative = 0;
      let cvarSum = 0;
      for (let i = 0; i < this._c51NumAtoms; i++) {
        const nextCum = cumulative + p[i];
        if (nextCum <= alpha) {
          cvarSum += p[i] * this._c51Atoms[i];
          cumulative = nextCum;
        } else {
          const rem = alpha - cumulative;
          if (rem > 0) cvarSum += rem * this._c51Atoms[i];
          break;
        }
      }
      return alpha > 0 ? cvarSum / alpha : mean;
    };

    return {
      mean,
      variance,
      skewness,
      cvar,
      probabilities: p,
      atoms: this._c51Atoms
    };
  }

  /**
   * Evaluates candidate actions using Distributional CVaR Risk Sensitivity.
   * @param {SDR} stateSDR
   * @param {string[]} candidateTools
   * @param {"neutral"|"risk_averse"|"risk_seeking"} [riskProfile="neutral"]
   * @param {number} [alpha=0.15] Tail quantile
   * @returns {{ bestTool: string, riskScore: number, evaluations: Array<Object> }}
   */
  evaluateRiskSensitivePolicy(stateSDR, candidateTools, riskProfile = "neutral", alpha = 0.15) {
    if (!Array.isArray(candidateTools) || candidateTools.length === 0) {
      return { bestTool: null, riskScore: 0, evaluations: [] };
    }

    const evaluations = [];
    let bestTool = candidateTools[0];
    let bestScore = -Infinity;

    for (const tool of candidateTools) {
      const dist = this.getReturnDistribution(stateSDR, tool);
      let score = dist.mean;

      if (riskProfile === "risk_averse") {
        score = dist.cvar(alpha); // Condition on worst-case tail performance
      } else if (riskProfile === "risk_seeking") {
        score = dist.mean + 1.2 * Math.sqrt(dist.variance); // Upper quantile optimism
      }

      evaluations.push({
        tool,
        score,
        mean: dist.mean,
        variance: dist.variance,
        cvar: dist.cvar(alpha),
        skewness: dist.skewness
      });

      if (score > bestScore) {
        bestScore = score;
        bestTool = tool;
      }
    }

    return {
      bestTool,
      riskScore: bestScore,
      evaluations
    };
  }

  /**
   * Exact Bellman Value Iteration for Markov Decision Processes (Bellman 1957):
   * Computes the optimal value function V*(s) and optimal policy π*(s) for a finite discrete MDP
   * <S, A, P, R, γ> using the Bellman Optimality Operator contraction mapping.
   *
   * Stopping condition: ||V_{k+1} - V_k||_∞ < ε * (1 - γ) / (2 * γ) to guarantee ε-optimality.
   *
   * @param {Object} mdp
   * @param {Array<string>} mdp.states Array of state identifiers
   * @param {Array<string>} mdp.actions Array of action identifiers
   * @param {Object|Function} mdp.transitions Map or function(s, a) => Array<{ nextState: string, prob: number }>
   * @param {Object|Function} mdp.rewards Map or function(s, a, nextState) => number
   * @param {Object} [options]
   * @param {number} [options.gamma=0.95] Discount factor in (0, 1)
   * @param {number} [options.epsilon=1e-6] Convergence tolerance
   * @param {number} [options.maxIterations=1000] Maximum value iteration steps
   * @returns {{
   *   values: Object<string, number>,
   *   policy: Object<string, string>,
   *   qValues: Object<string, Object<string, number>>,
   *   iterations: number,
   *   maxDelta: number,
   *   converged: boolean,
   *   explanation: string
   * }}
   */
  solveValueIteration(mdp, options = {}) {
    if (!mdp || !Array.isArray(mdp.states) || !Array.isArray(mdp.actions)) {
      return {
        values: {},
        policy: {},
        qValues: {},
        iterations: 0,
        maxDelta: 0,
        converged: false,
        explanation: "Invalid MDP specification. Both states and actions arrays are required."
      };
    }

    const states = mdp.states;
    const actions = mdp.actions;
    const gamma = typeof options.gamma === "number" ? Math.max(0.01, Math.min(0.999, options.gamma)) : 0.95;
    const epsilon = typeof options.epsilon === "number" ? options.epsilon : 1e-6;
    const maxIterations = options.maxIterations || 1000;

    // Convergence threshold based on contraction mapping
    const threshold = gamma < 1.0 ? (epsilon * (1.0 - gamma)) / (2.0 * gamma) : epsilon;

    const values = {};
    const qValues = {};
    const policy = {};

    for (const s of states) {
      values[s] = 0.0;
      qValues[s] = {};
      for (const a of actions) {
        qValues[s][a] = 0.0;
      }
    }

    const getTransitions = (s, a) => {
      if (typeof mdp.transitions === "function") {
        return mdp.transitions(s, a) || [];
      }
      return (mdp.transitions && mdp.transitions[s] && mdp.transitions[s][a]) || [];
    };

    const getReward = (s, a, sNext) => {
      if (typeof mdp.rewards === "function") {
        return mdp.rewards(s, a, sNext);
      }
      const sRew = mdp.rewards && mdp.rewards[s];
      if (typeof sRew === "number") return sRew;
      const aRew = sRew && sRew[a];
      if (typeof aRew === "number") return aRew;
      if (aRew && typeof aRew[sNext] === "number") return aRew[sNext];
      return 0.0;
    };

    let iterations = 0;
    let maxDelta = 0;
    let converged = false;

    for (let iter = 0; iter < maxIterations; iter++) {
      iterations++;
      maxDelta = 0;
      const nextValues = {};

      for (const s of states) {
        let bestQ = -Infinity;

        for (const a of actions) {
          const trans = getTransitions(s, a);
          let q = 0;

          if (trans.length === 0) {
            // Self-loop transition with zero reward if undefined
            q = getReward(s, a, s) + gamma * values[s];
          } else {
            for (const { nextState, prob } of trans) {
              const r = getReward(s, a, nextState);
              const vNext = typeof values[nextState] === "number" ? values[nextState] : 0.0;
              q += prob * (r + gamma * vNext);
            }
          }

          qValues[s][a] = q;
          if (q > bestQ) {
            bestQ = q;
          }
        }

        nextValues[s] = bestQ === -Infinity ? 0.0 : bestQ;
        const diff = Math.abs(nextValues[s] - values[s]);
        if (diff > maxDelta) {
          maxDelta = diff;
        }
      }

      for (const s of states) {
        values[s] = nextValues[s];
      }

      if (maxDelta < threshold) {
        converged = true;
        break;
      }
    }

    // Extract optimal policy π*(s) = argmax_a Q*(s, a)
    for (const s of states) {
      let bestA = actions[0] || null;
      let bestQ = -Infinity;
      for (const a of actions) {
        if (qValues[s][a] > bestQ) {
          bestQ = qValues[s][a];
          bestA = a;
        }
      }
      policy[s] = bestA;
    }

    const explanation = `Bellman Value Iteration ${converged ? "converged" : "terminated"} after ${iterations} iterations (Max Bellman residual Δ=${maxDelta.toExponential(4)}, Threshold: ${threshold.toExponential(4)}).`;

    return {
      values,
      policy,
      qValues,
      iterations,
      maxDelta,
      converged,
      explanation
    };
  }

  /**
   * Howard's Policy Iteration for Markov Decision Processes (Howard 1960):
   * Alternates between exact Policy Evaluation and greedy Policy Improvement.
   * Monotonically converges to the exact optimal policy in a finite number of policy steps.
   *
   * @param {Object} mdp
   * @param {Array<string>} mdp.states Array of state identifiers
   * @param {Array<string>} mdp.actions Array of action identifiers
   * @param {Object|Function} mdp.transitions Map or function(s, a) => Array<{ nextState: string, prob: number }>
   * @param {Object|Function} mdp.rewards Map or function(s, a, nextState) => number
   * @param {Object} [options]
   * @param {number} [options.gamma=0.95] Discount factor in (0, 1)
   * @param {number} [options.evalEpsilon=1e-7] Policy evaluation convergence tolerance
   * @param {number} [options.maxPolicySteps=100] Maximum policy improvement iterations
   * @returns {{
   *   values: Object<string, number>,
   *   policy: Object<string, string>,
   *   qValues: Object<string, Object<string, number>>,
   *   policyIterations: number,
   *   totalEvalSweeps: number,
   *   stable: boolean,
   *   explanation: string
   * }}
   */
  solvePolicyIteration(mdp, options = {}) {
    if (!mdp || !Array.isArray(mdp.states) || !Array.isArray(mdp.actions)) {
      return {
        values: {},
        policy: {},
        qValues: {},
        policyIterations: 0,
        totalEvalSweeps: 0,
        stable: false,
        explanation: "Invalid MDP specification."
      };
    }

    const states = mdp.states;
    const actions = mdp.actions;
    const gamma = typeof options.gamma === "number" ? Math.max(0.01, Math.min(0.999, options.gamma)) : 0.95;
    const evalEpsilon = typeof options.evalEpsilon === "number" ? options.evalEpsilon : 1e-7;
    const maxPolicySteps = options.maxPolicySteps || 100;

    const getTransitions = (s, a) => {
      if (typeof mdp.transitions === "function") {
        return mdp.transitions(s, a) || [];
      }
      return (mdp.transitions && mdp.transitions[s] && mdp.transitions[s][a]) || [];
    };

    const getReward = (s, a, sNext) => {
      if (typeof mdp.rewards === "function") {
        return mdp.rewards(s, a, sNext);
      }
      const sRew = mdp.rewards && mdp.rewards[s];
      if (typeof sRew === "number") return sRew;
      const aRew = sRew && sRew[a];
      if (typeof aRew === "number") return aRew;
      if (aRew && typeof aRew[sNext] === "number") return aRew[sNext];
      return 0.0;
    };

    // Initialize arbitrary policy π(s) and V(s) = 0
    const policy = {};
    const values = {};
    const qValues = {};

    for (const s of states) {
      policy[s] = actions[0] || "";
      values[s] = 0.0;
      qValues[s] = {};
      for (const a of actions) {
        qValues[s][a] = 0.0;
      }
    }

    let policyIterations = 0;
    let totalEvalSweeps = 0;
    let stable = false;

    for (let pStep = 0; pStep < maxPolicySteps; pStep++) {
      policyIterations++;

      // 1. Policy Evaluation: Compute V^π(s) until convergence
      let evalSweepsInStep = 0;
      while (true) {
        totalEvalSweeps++;
        evalSweepsInStep++;
        let evalDelta = 0;

        for (const s of states) {
          const a = policy[s];
          const trans = getTransitions(s, a);
          let vNew = 0;

          if (trans.length === 0) {
            vNew = getReward(s, a, s) + gamma * values[s];
          } else {
            for (const { nextState, prob } of trans) {
              const r = getReward(s, a, nextState);
              const vNext = typeof values[nextState] === "number" ? values[nextState] : 0.0;
              vNew += prob * (r + gamma * vNext);
            }
          }

          const diff = Math.abs(vNew - values[s]);
          if (diff > evalDelta) evalDelta = diff;
          values[s] = vNew;
        }

        if (evalDelta < evalEpsilon || evalSweepsInStep > 1000) break;
      }

      // 2. Policy Improvement: π_{k+1}(s) = argmax_a \sum_{s'} P(s'|s, a)[R + γ V(s')]
      let policyChanged = false;

      for (const s of states) {
        const oldAction = policy[s];
        let bestA = oldAction;
        let bestQ = -Infinity;

        for (const a of actions) {
          const trans = getTransitions(s, a);
          let q = 0;

          if (trans.length === 0) {
            q = getReward(s, a, s) + gamma * values[s];
          } else {
            for (const { nextState, prob } of trans) {
              const r = getReward(s, a, nextState);
              const vNext = typeof values[nextState] === "number" ? values[nextState] : 0.0;
              q += prob * (r + gamma * vNext);
            }
          }

          qValues[s][a] = q;

          // Numerical tie-breaking margin to avoid cyclic oscillation on equal action values
          if (q > bestQ + 1e-11) {
            bestQ = q;
            bestA = a;
          }
        }

        if (bestA !== oldAction && Math.abs(bestQ - (qValues[s][oldAction] || 0)) > 1e-11) {
          policy[s] = bestA;
          policyChanged = true;
        }
      }

      if (!policyChanged) {
        stable = true;
        break;
      }
    }

    const explanation = `Howard Policy Iteration ${stable ? "achieved global policy stability" : "completed"} in ${policyIterations} policy step(s) with ${totalEvalSweeps} total policy evaluation sweeps.`;

    return {
      values,
      policy,
      qValues,
      policyIterations,
      totalEvalSweeps,
      stable,
      explanation
    };
  }

  /**
   * Bayesian Belief State Update for Partially Observable Markov Decision Processes (POMDP):
   * Computes posterior belief b'(s') given prior belief b(s), action a, and noisy observation o.
   * b'(s') = (O(o | s', a) * sum_s T(s' | s, a) * b(s)) / P(o | b, a)
   *
   * @param {Record<string, number>} belief Prior belief distribution over states S
   * @param {string} action Action executed
   * @param {string} observation Observation perceived
   * @param {Object} pomdp { states, transitions, observationProb }
   * @returns {Record<string, number>} Normalized posterior belief distribution
   */
  pomdpBeliefUpdate(belief, action, observation, pomdp) {
    if (!belief || !action || !observation || !pomdp) return { ...belief };
    const { states, transitions, observationProb } = pomdp;
    const nextBelief = {};
    let totalProb = 0.0;

    // Transition prediction: P(s' | b, a) = sum_s T(s' | s, a) * b(s)
    for (const sPrime of states) {
      let sumTrans = 0.0;
      for (const s of states) {
        const bVal = belief[s] || 0.0;
        if (bVal <= 0.0) continue;
        const tProb = typeof transitions === "function" ? transitions(s, action, sPrime) : (transitions[s]?.[action]?.[sPrime] || 0.0);
        sumTrans += tProb * bVal;
      }

      // Observation update: P(o | s', a)
      const oProb = typeof observationProb === "function" ? observationProb(observation, sPrime, action) : (observationProb[observation]?.[sPrime]?.[action] || 0.0);
      const jointProb = oProb * sumTrans;
      nextBelief[sPrime] = jointProb;
      totalProb += jointProb;
    }

    // Normalize posterior
    if (totalProb > 1e-12) {
      for (const s of states) {
        nextBelief[s] = nextBelief[s] / totalProb;
      }
    } else {
      // Uniform fallback if observation probability was 0
      const uniform = 1.0 / states.length;
      for (const s of states) nextBelief[s] = uniform;
    }

    return nextBelief;
  }

  /**
   * Evaluates the optimal action for a belief state given a set of PWLC alpha-vectors:
   * a*(b) = argmax_{alpha in Gamma} (alpha . b)
   *
   * @param {Record<string, number>} belief Probability distribution over states
   * @param {Array<{ action: string, vector: Record<string, number> }>} alphaVectors
   * @returns {{ action: string, expectedValue: number, bestAlpha: Record<string, number> | null }}
   */
  selectPOMDPAction(belief, alphaVectors = []) {
    if (!belief || !alphaVectors || alphaVectors.length === 0) {
      return { action: null, expectedValue: 0.0, bestAlpha: null };
    }

    let bestValue = -Infinity;
    let bestAction = null;
    let bestAlpha = null;

    for (const av of alphaVectors) {
      let dotProduct = 0.0;
      for (const [s, p] of Object.entries(belief)) {
        dotProduct += p * (av.vector[s] || 0.0);
      }

      if (dotProduct > bestValue) {
        bestValue = dotProduct;
        bestAction = av.action;
        bestAlpha = av.vector;
      }
    }

    return {
      action: bestAction,
      expectedValue: Math.round(bestValue * 10000) / 10000,
      bestAlpha
    };
  }

  /**
   * Point-Based Value Iteration (PBVI) for Partially Observable Markov Decision Processes (POMDP):
   * (Pineau, Gordon & Thrun 2003; Spaan & Vlassis 2005)
   * Solves POMDPs by maintaining piecewise linear and convex (PWLC) value functions
   * represented as a set of alpha-vectors Gamma = { (alpha, action) } over representative belief points B.
   *
   * @param {Object} pomdp
   *   states: string[] (Hidden state space S)
   *   actions: string[] (Action space A)
   *   observations: string[] (Observation space Omega)
   *   transitions: (s, a, sPrime) => number or Object
   *   observationProb: (o, sPrime, a) => number or Object
   *   reward: (s, a) => number or Object
   *   beliefPoints: Array<Record<string, number>> (Set of reachable belief points B)
   *   gamma?: number (Discount factor, default 0.95)
   *   maxIterations?: number (Maximum PBVI backup sweeps, default 25)
   *   tolerance?: number (Convergence tolerance, default 1e-4)
   * @returns {{
   *   alphaVectors: Array<{ action: string, vector: Record<string, number>, bestForBeliefIndex: number }>,
   *   beliefValues: number[],
   *   beliefActions: string[],
   *   iterations: number,
   *   converged: boolean,
   *   explanation: string
   * }}
   */
  solvePointBasedValueIteration(pomdp) {
    if (!pomdp || !Array.isArray(pomdp.states) || !Array.isArray(pomdp.actions) || !Array.isArray(pomdp.observations)) {
      throw new Error("Invalid POMDP specification: states, actions, and observations must be arrays.");
    }

    const states = pomdp.states;
    const actions = pomdp.actions;
    const observations = pomdp.observations;
    const gamma = typeof pomdp.gamma === "number" ? pomdp.gamma : 0.95;
    const maxIterations = pomdp.maxIterations || 25;
    const tolerance = pomdp.tolerance || 1e-4;

    // Helper functions for transitions, observationProb, and reward
    const getT = (s, a, sPrime) => {
      if (typeof pomdp.transitions === "function") return pomdp.transitions(s, a, sPrime);
      return pomdp.transitions?.[s]?.[a]?.[sPrime] || 0.0;
    };

    const getO = (o, sPrime, a) => {
      if (typeof pomdp.observationProb === "function") return pomdp.observationProb(o, sPrime, a);
      return pomdp.observationProb?.[o]?.[sPrime]?.[a] || 0.0;
    };

    const getR = (s, a) => {
      if (typeof pomdp.reward === "function") return pomdp.reward(s, a);
      return pomdp.reward?.[s]?.[a] || 0.0;
    };

    // Ensure belief points B
    let beliefPoints = pomdp.beliefPoints;
    if (!Array.isArray(beliefPoints) || beliefPoints.length === 0) {
      // Default: generate uniform belief plus pure state corner points
      const uniform = {};
      states.forEach(s => uniform[s] = 1.0 / states.length);
      beliefPoints = [uniform];
      for (const s of states) {
        const corner = {};
        states.forEach(other => corner[other] = other === s ? 1.0 : 0.0);
        beliefPoints.push(corner);
      }
    }

    // Normalize all belief points
    const normalizedB = beliefPoints.map(b => {
      let sum = 0.0;
      for (const s of states) sum += b[s] || 0.0;
      const nb = {};
      for (const s of states) nb[s] = sum > 1e-12 ? (b[s] || 0.0) / sum : 1.0 / states.length;
      return nb;
    });

    // Initialize Gamma with one vector per action representing immediate rewards R(s, a) / (1 - gamma)
    let currentGamma = actions.map(a => {
      const vec = {};
      for (const s of states) {
        vec[s] = getR(s, a) / (1.0 - gamma > 1e-6 ? 1.0 - gamma : 1.0);
      }
      return { action: a, vector: vec };
    });

    let iterations = 0;
    let converged = false;

    for (let iter = 0; iter < maxIterations; iter++) {
      iterations++;

      // 1. For each action a, observation o, and alpha^i in Gamma:
      // Compute alpha_{a, o}^i(s) = sum_{s'} T(s' | s, a) * O(o | s', a) * alpha^i(s')
      const alphaAO = new Map(); // key: `${a}_${o}` -> Array<Record<string, number>>
      for (const a of actions) {
        for (const o of observations) {
          const key = `${a}_${o}`;
          const intermediateList = [];

          for (let i = 0; i < currentGamma.length; i++) {
            const alphaI = currentGamma[i].vector;
            const resVec = {};

            for (const s of states) {
              let sum = 0.0;
              for (const sPrime of states) {
                const tVal = getT(s, a, sPrime);
                if (tVal <= 0.0) continue;
                const oVal = getO(o, sPrime, a);
                if (oVal <= 0.0) continue;
                sum += tVal * oVal * (alphaI[sPrime] || 0.0);
              }
              resVec[s] = sum;
            }
            intermediateList.push(resVec);
          }
          alphaAO.set(key, intermediateList);
        }
      }

      // 2. For each belief point b in B and each action a:
      // alpha_{a, b}(s) = R(s, a) + gamma * sum_o argmax_{alpha_{a, o}^i} (alpha_{a, o}^i . b)
      const newGammaCandidates = [];

      for (let bIdx = 0; bIdx < normalizedB.length; bIdx++) {
        const b = normalizedB[bIdx];
        let bestBeliefVal = -Infinity;
        let bestAlphaForB = null;
        let bestActionForB = actions[0];

        for (const a of actions) {
          const alphaAB = {};
          // Initialize with immediate reward
          for (const s of states) {
            alphaAB[s] = getR(s, a);
          }

          // Add discounted sum over observations
          for (const o of observations) {
            const list = alphaAO.get(`${a}_${o}`) || [];
            let bestDotO = -Infinity;
            let bestVecO = list[0] || {};

            for (const vec of list) {
              let dot = 0.0;
              for (const s of states) {
                dot += (b[s] || 0.0) * (vec[s] || 0.0);
              }
              if (dot > bestDotO) {
                bestDotO = dot;
                bestVecO = vec;
              }
            }

            for (const s of states) {
              alphaAB[s] += gamma * (bestVecO[s] || 0.0);
            }
          }

          // Evaluate dot product (alpha_{a, b} . b)
          let dotAction = 0.0;
          for (const s of states) {
            dotAction += (b[s] || 0.0) * alphaAB[s];
          }

          if (dotAction > bestBeliefVal) {
            bestBeliefVal = dotAction;
            bestActionForB = a;
            bestAlphaForB = alphaAB;
          }
        }

        if (bestAlphaForB) {
          newGammaCandidates.push({
            action: bestActionForB,
            vector: bestAlphaForB,
            bestForBeliefIndex: bIdx
          });
        }
      }

      // 3. Prune duplicate / redundant alpha-vectors in newGamma
      const nextGamma = [];
      for (const cand of newGammaCandidates) {
        const isDuplicate = nextGamma.some(existing => {
          if (existing.action !== cand.action) return false;
          return states.every(s => Math.abs(existing.vector[s] - cand.vector[s]) < 1e-5);
        });
        if (!isDuplicate) {
          nextGamma.push(cand);
        }
      }

      // 4. Check Bellman residual convergence over all belief points B
      let maxResidual = 0.0;
      for (const b of normalizedB) {
        let vOld = -Infinity;
        for (const av of currentGamma) {
          let dot = 0.0;
          for (const s of states) dot += (b[s] || 0.0) * (av.vector[s] || 0.0);
          if (dot > vOld) vOld = dot;
        }

        let vNew = -Infinity;
        for (const av of nextGamma) {
          let dot = 0.0;
          for (const s of states) dot += (b[s] || 0.0) * (av.vector[s] || 0.0);
          if (dot > vNew) vNew = dot;
        }

        const diff = Math.abs(vNew - vOld);
        if (diff > maxResidual) maxResidual = diff;
      }

      currentGamma = nextGamma;

      if (maxResidual < tolerance) {
        converged = true;
        break;
      }
    }

    // Evaluate final value and policy for each belief point
    const beliefValues = [];
    const beliefActions = [];
    for (const b of normalizedB) {
      const { action, expectedValue } = this.selectPOMDPAction(b, currentGamma);
      beliefValues.push(expectedValue);
      beliefActions.push(action);
    }

    const explanation = `Point-Based Value Iteration (PBVI) ${converged ? "converged" : "completed"} in ${iterations} iteration(s) over ${normalizedB.length} belief points, generating ${currentGamma.length} unique alpha-vector(s).`;

    return {
      alphaVectors: currentGamma,
      beliefValues,
      beliefActions,
      iterations,
      converged,
      explanation
    };
  }

  /**
   * Monte Carlo Tree Search with Upper Confidence Bounds for Trees (MCTS-UCT) (Kocsis & Szepesvári 2006).
   * Executes four-phase iterative decision search:
   * 1. Selection: UCT formula choice UCT = Q(s,a)/N(s,a) + c * sqrt(ln(N(s)) / N(s,a))
   * 2. Expansion: Instantiate new state node for untried actions
   * 3. Simulation (Rollout): Run random/heuristic policy to terminal depth
   * 4. Backpropagation: Accumulate reward returns back up tree path
   *
   * @param {string} rootStateKey Initial state identifier or SDR hash
   * @param {Array<string>} availableActions Action names available at each state
   * @param {Function} transitionFn (stateKey, action) => nextStateKey
   * @param {Function} rewardFn (stateKey, action, nextStateKey) => number
   * @param {Object} [options] { numSimulations: number, maxDepth: number, explorationConst: number }
   * @returns {{ bestAction: string, value: number, visitCount: number, treeSize: number, actionDistribution: Object, explanation: string }}
   */
  runMCTS(rootStateKey, availableActions = [], transitionFn = null, rewardFn = null, options = {}) {
    const numSimulations = options.numSimulations || 30;
    const maxDepth = options.maxDepth || 5;
    const explorationConst = options.explorationConst || 1.414;
    const actions = availableActions.length > 0 ? availableActions : ["EXPLORE", "EXPLOIT", "REFLECT", "SLEEP"];

    // Default transition model if none supplied
    const defaultTransition = transitionFn || ((s, a) => `${s}_${a}`);
    // Default reward model using Q-table lookup
    const defaultReward = rewardFn || ((s, a, ns) => {
      const sNum = (Sys.hash(s) >>> 0) % 64;
      return (this.qTable && this.qTable[sNum] && typeof this.qTable[sNum][a] === "number") ? this.qTable[sNum][a] : 0.1;
    });

    class MCTSNode {
      constructor(state, parent = null, actionFromParent = null) {
        this.state = state;
        this.parent = parent;
        this.actionFromParent = actionFromParent;
        this.children = new Map();
        this.untriedActions = [...actions];
        this.visits = 0;
        this.totalReward = 0;
      }
      isFullyExpanded() { return this.untriedActions.length === 0; }
    }

    const root = new MCTSNode(rootStateKey);
    let totalNodesCreated = 1;

    for (let i = 0; i < numSimulations; i++) {
      let node = root;
      let depth = 0;

      // 1. Selection
      while (node.isFullyExpanded() && node.children.size > 0 && depth < maxDepth) {
        let bestScore = -Infinity;
        let bestChild = null;
        for (const [a, child] of node.children.entries()) {
          const qVal = child.totalReward / (child.visits + 1e-6);
          const uctVal = qVal + explorationConst * Math.sqrt(Math.log(node.visits + 1) / (child.visits + 1e-6));
          if (uctVal > bestScore) {
            bestScore = uctVal;
            bestChild = child;
          }
        }
        if (!bestChild) break;
        node = bestChild;
        depth++;
      }

      // 2. Expansion
      if (!node.isFullyExpanded() && depth < maxDepth) {
        const actionIdx = Math.floor(RNG.next() * node.untriedActions.length);
        const action = node.untriedActions.splice(actionIdx, 1)[0];
        const nextState = defaultTransition(node.state, action);
        const childNode = new MCTSNode(nextState, node, action);
        node.children.set(action, childNode);
        node = childNode;
        totalNodesCreated++;
      }

      // 3. Simulation (Rollout)
      let currentRolloutState = node.state;
      let accumulatedReward = 0;
      let rolloutDepth = depth;
      while (rolloutDepth < maxDepth) {
        const randomAction = actions[Math.floor(RNG.next() * actions.length)];
        const nextRolloutState = defaultTransition(currentRolloutState, randomAction);
        accumulatedReward += defaultReward(currentRolloutState, randomAction, nextRolloutState);
        currentRolloutState = nextRolloutState;
        rolloutDepth++;
      }

      // 4. Backpropagation
      let curr = node;
      while (curr !== null) {
        curr.visits++;
        curr.totalReward += accumulatedReward;
        curr = curr.parent;
      }
    }

    // Select action with highest visit count at root
    let bestAction = actions[0];
    let maxVisits = -1;
    let bestVal = 0;
    const actionDistribution = {};

    for (const [a, child] of root.children.entries()) {
      const avgReward = child.visits > 0 ? child.totalReward / child.visits : 0;
      actionDistribution[a] = { visits: child.visits, avgReward: parseFloat(avgReward.toFixed(4)) };
      if (child.visits > maxVisits) {
        maxVisits = child.visits;
        bestAction = a;
        bestVal = avgReward;
      }
    }

    return {
      bestAction,
      value: bestVal,
      visitCount: maxVisits,
      treeSize: totalNodesCreated,
      actionDistribution,
      explanation: `MCTS-UCT Search completed ${numSimulations} simulations (tree size: ${totalNodesCreated}). Recommended action [${bestAction}] with average reward ${bestVal.toFixed(4)} and ${maxVisits} visits.`
    };
  }

  /**
   * Phase 430 CS Upgrade: Maximum Entropy Inverse Reinforcement Learning (MaxEnt-IRL).
   * Delegated to ForwardModel.
   */
  solveMaximumEntropyInverseReinforcementLearning(states = [], actions = [], transitionModel = {}, demonstratedTrajectories = [], options = {}) {
    if (this.agent?.forwardModel?.solveMaximumEntropyInverseReinforcementLearning) {
      return this.agent.forwardModel.solveMaximumEntropyInverseReinforcementLearning(states, actions, transitionModel, demonstratedTrajectories, options);
    }
    return { success: false, error: "ForwardModel not available." };
  }

  destroy() {
    for (const a of this.recentActions) {
      if (a && a.stateSDR) SDR.release(a.stateSDR);
    }
    this.recentActions = [];
    for (const exp of this.experiences.values()) {
      if (exp.stateSDR) SDR.release(exp.stateSDR);
      if (exp.nextStateSDR) SDR.release(exp.nextStateSDR);
    }
    this.experiences.clear();
    this.actionIndex.clear();
    this.traces.clear();
    this.macroActions.clear();
    this.macroById.clear();
    for (const r of this.reflexCache.values()) {
      if (r && r.sdr) {
        try {
          SDR.release(r.sdr);
        } catch (e) {}
      }
    }
    this.reflexCache.clear();
    if (this.reflexLSH) {
      this.reflexLSH.clear();
    }
  }
}
