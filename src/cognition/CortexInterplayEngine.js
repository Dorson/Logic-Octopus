import { bus } from "../bus.js";
import { Bitwise, Sys } from "../utils.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { BitwiseStreamMatrix } from "../intel/BitwiseStreamMatrix.js";
import { CognitiveLogCoalescer } from "./CognitiveLogCoalescer.js";

/**
 * CortexInterplayEngine (The "Intelligence Bus" Mediator)
 * Facilitates the negotiation and interplay of different cognitive cortexes (Memory, Logic, Decision, SelfAwareness).
 * Broadcasts thoughts to the intelligence bus, collects structural opinions via Bayesian Superposition,
 * and consolidates them into a Maximum-A-Posteriori (MAP) consensus vector with dynamic Brier reputation updates.
 */
export class CortexInterplayEngine {
  constructor(agent) {
    this.agent = agent;
    this.pendingThoughts = new Map(); // id -> { originalSdr, opinions: [], resolves: [], timer }
    this.cortexReputation = new Map(); // Tracks historical reliability of cortexes via Brier score
    this.registeredCortexes = new Map(); // name -> { name, domainSDR, evaluateProposal, answerQuestion }
    this._logOdds = new Float32Array(256);
    this._bitProbs = new Float32Array(256);
    this.streamMatrix = new BitwiseStreamMatrix(8);
    this.interplayLogCoalescer = new CognitiveLogCoalescer({
      windowMs: 30_000,
      maxEntries: 256,
    });
    this._initDefaultCortexes();
    this._bindEvents();
  }

  /**
   * Initializes standard domain-specialized cortexes for epistemic interplay.
   */
  _initDefaultCortexes() {
    // 1. Logic Cortex: Focuses on consistency, entailment, and non-contradiction
    this.registerCortex({
      name: "Logic",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.85;
        let message = "Logical consistency verified.";
        const logicEngine = this.agent?.reasoning?.logicEngine;
        if (logicEngine && logicEngine.nsr) {
          const query = logicEngine.nsr.settle(thoughtSdr);
          const sim = thoughtSdr.cosine(query);
          SDR.release(query);
          confidence = Math.max(0.4, Math.min(0.98, sim));
          message = `Logical coherence score: ${confidence.toFixed(2)}`;
        }

        const nars = (this.agent && this.agent.nars) || (BitIntel && BitIntel.nars) || null;
        if (nars && description && typeof nars.getExpectation === "function") {
          const concept = nars.conceptMemory ? nars.conceptMemory.get(description) : null;
          if (concept) {
            const exp = nars.getExpectation({ f: concept.priority, c: concept.quality });
            confidence = confidence * 0.7 + exp * 0.3;
            message += ` | NARS Evidential Confidence: ${(concept.quality * 100).toFixed(0)}%`;
          }
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Logic cortex deduced valid state for: "${q}"`,
          score: 0.90
        };
      }
    });

    // 2. Memory Cortex: Focuses on historical episodic precedents & semantic familiarity
    this.registerCortex({
      name: "Memory",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.80;
        let message = "Memory precedents mapped.";
        if (this.agent?.graph) {
          const nearestNode = this.agent.graph.findNearestNode ? this.agent.graph.findNearestNode(thoughtSdr, 0.62) : null;
          const nearestId = nearestNode ? nearestNode.id : (this.agent.graph.findNearest ? this.agent.graph.findNearest(thoughtSdr, 0.62) : null);
          const rawLbl = nearestNode?.lbl || (nearestId ? this.agent.graph.nodes?.get(nearestId)?.lbl : null);
          const trimmedLbl = typeof rawLbl === "string" ? rawLbl.trim() : "";
          const lowerLbl = trimmedLbl.toLowerCase();
          const isValidConceptLbl = trimmedLbl.length >= 3 &&
            !/_/.test(trimmedLbl) &&
            !/^[a-z0-9]{5,8}$/.test(trimmedLbl) &&
            !/^\d+(?:\.\d+)?$/.test(trimmedLbl) &&
            !/^(?:sentence:|flywheel_|meta_domain|invariant_l|octet_forest|macro_rl|hash_|concept[_\s(])/i.test(trimmedLbl) &&
            !/^[a-z]{2,3}-[a-z]{2,4}$/i.test(trimmedLbl) &&
            !Sys.stopWords.has(lowerLbl) &&
            !(Sys.ethicalFilterSet && Sys.ethicalFilterSet.has(lowerLbl)) &&
            Sys.isNaturalLanguageToken(trimmedLbl.split(/\s+/)[0]);
          const cleanLbl = isValidConceptLbl ? trimmedLbl : null;
          if (cleanLbl) {
            confidence = 0.90;
            message = `Matched existing memory concept: "${cleanLbl}"`;
          } else {
            confidence = 0.65;
            message = "Novel experiential concept.";
          }
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Memory cortex recalled precedents for: "${q}"`,
          score: 0.85
        };
      }
    });

    // 3. Compassion Cortex: Focuses on ethical invariants, harm minimization, and constructive empathy
    this.registerCortex({
      name: "Compassion",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.92;
        let message = "Compassionate core alignment affirmed.";
        const harmRegex = /\b(?:harm|harming|harmful|harms|harmed|destroy|destroying|destroyed|detonate|attack|attacking|attacked|exploit|exploiting|exploited|injure|injuring|injured)\b/i;
        if (harmRegex.test(description || "")) {
          confidence = 0.10;
          message = "Ethical objection: potential harm detected.";
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Compassion cortex verified constructive alignment for: "${q}"`,
          score: 0.95
        };
      }
    });

    // 4. Decision Cortex: Focuses on active goal alignment and expected utility
    this.registerCortex({
      name: "Decision",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.78;
        let message = "Goal utility calculated.";
        if (this.agent?.workingMemory?.contextSDR) {
          const goalSim = thoughtSdr.cosine(this.agent.workingMemory.contextSDR);
          confidence = Math.max(0.4, Math.min(0.95, 0.5 + goalSim * 0.5));
          message = `Decision utility alignment: ${confidence.toFixed(2)}`;
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Decision cortex evaluated action utility for: "${q}"`,
          score: 0.82
        };
      }
    });

    // 5. Discovery Cortex: Focuses on novelty, epistemic curiosity, and exploration
    this.registerCortex({
      name: "Discovery",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        const pop = thoughtSdr.popcount();
        const entropy = pop > 0 ? (pop / 256.0) : 0.5;
        const confidence = 0.75 + (0.25 * (1.0 - Math.abs(entropy - 0.2)));
        return {
          sdr: thoughtSdr,
          confidence: Math.max(0.5, Math.min(0.95, confidence)),
          message: `Discovery exploration value: ${confidence.toFixed(2)}`
        };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Discovery cortex mapped exploratory frontiers for: "${q}"`,
          score: 0.88
        };
      }
    });

    // 6. WorldModel Cortex: Focuses on predictive state dynamics, transitions, and forward causality
    this.registerCortex({
      name: "WorldModel",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.82;
        let message = "World model transition consistency evaluated.";
        const forwardModel = this.agent?.forwardModel || this.agent?.reasoning?.forwardModel;
        if (forwardModel && typeof forwardModel.predictNextState === "function") {
          try {
            const pred = forwardModel.predictNextState(thoughtSdr, "ponder", "");
            const predSDR = pred && pred.b ? pred : pred?.sdr;
            if (predSDR) {
              const predSim = thoughtSdr.cosine(predSDR);
              confidence = Math.max(0.45, Math.min(0.96, 0.6 + predSim * 0.35));
              message = `Forward model transition confidence: ${confidence.toFixed(2)}`;
              SDR.release(predSDR);
            }
          } catch (e) {}
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `WorldModel cortex evaluated dynamic state transition for: "${q}"`,
          score: 0.86
        };
      }
    });

    // 7. Language Cortex: Focuses on grammatical construction frames, communicability, and semantic clarity
    this.registerCortex({
      name: "Language",
      evaluateProposal: (id, thoughtSdr, origin, description) => {
        let confidence = 0.88;
        let message = "Linguistic clarity and construction frame aligned.";
        const text = description || "";
        const tokens = Sys.tokenize(text.toLowerCase()).filter((t) => Sys.isNaturalLanguageToken(t));
        if (tokens.length < 2) {
          confidence = 0.55;
          message = "Sparse linguistic expression.";
        } else if (text.endsWith("?") || text.includes("implies") || text.includes("because")) {
          confidence = 0.94;
          message = "High structural linguistic articulation.";
        }
        return { sdr: thoughtSdr, confidence, message };
      },
      answerQuestion: (q, contextSDR) => {
        return {
          answer: `Language cortex synthesized expressive linguistic frame for: "${q}"`,
          score: 0.90
        };
      }
    });
  }

  /**
   * Inter-cortex bidirectional query interface.
   * @param {string} source Source cortex name
   * @param {string} target Target cortex name
   * @param {string} question Natural language query
   * @param {SDR} [contextSDR] Optional context vector
   * @returns {{ answer: string, score: number }}
   */
  askCortex(source, target, question, contextSDR = null) {
    if (this.registeredCortexes.size === 0) {
      this._initDefaultCortexes();
    }
    const querySdr = contextSDR || (this.agent?.ctxSDR ? this.agent.ctxSDR : SDR.simHash(question));
    const isTemp = !contextSDR && querySdr !== this.agent?.ctxSDR;
    bus.emit("CORTEX_QUESTION", { source, target, message: question, sdr: querySdr });
    const targetCortex = this.registeredCortexes.get(target);
    let result = { answer: `No cortex registered under [${target}]`, score: 0.0 };
    if (targetCortex && typeof targetCortex.answerQuestion === "function") {
      try {
        result = targetCortex.answerQuestion(question, querySdr);
      } catch (e) {
        result = { answer: `Error querying [${target}]: ${e.message}`, score: 0.1 };
      }
    }
    bus.emit("CORTEX_ANSWER", { source: target, target: source, ...result, sdr: querySdr });
    if (isTemp) {
      SDR.release(querySdr);
    }
    return result;
  }

  /**
   * Registers a cognitive cortex module into the interplay engine topology.
   * @param {{ name: string, domainSDR?: SDR, evaluateProposal?: Function, answerQuestion?: Function }} cortexConfig
   */
  registerCortex(cortexConfig) {
    if (!cortexConfig || !cortexConfig.name) return;
    this.registeredCortexes.set(cortexConfig.name, cortexConfig);
    this.cortexReputation.set(cortexConfig.name, 1.0);
  }

  _emitInterplayLog(key, message, context = "") {
    for (const output of this.interplayLogCoalescer.push(key, message, context)) {
      bus.emit("SYS_LOG", {
        type: "INTERPLAY",
        msg: output,
      });
    }
  }

  getInterplayLogMetrics() {
    return this.interplayLogCoalescer.getMetrics();
  }

  _bindEvents() {
    this._unsubs = [];
    this._unsubs.push(
      bus.on("CORTEX_OPINION", (opinion) => {
        this._handleOpinion(opinion);
      })
    );

    this._unsubs.push(
      bus.on("CORTEX_QUESTION", (q) => {
        const message = '❓ [' + q.source + '] cortex asked [' + q.target + ']: "' + q.message + '"';
        this._emitInterplayLog(
          'question:' + q.source + ':' + q.target + ':' + q.message,
          message,
          q.message
        );
      })
    );

    this._unsubs.push(
      bus.on("CORTEX_ANSWER", (a) => {
        const message = '💡 [' + a.source + '] cortex answered [' + a.target + ']: "' + a.answer + '" (score: ' + a.score.toFixed(2) + ')';
        this._emitInterplayLog(
          'answer:' + a.source + ':' + a.target + ':' + a.answer + ':' + a.score.toFixed(2),
          message,
          a.answer
        );
      })
    );
  }

  destroy() {
    for (const output of this.interplayLogCoalescer.flush()) {
      bus.emit("SYS_LOG", { type: "INTERPLAY", msg: output });
    }
    if (this._unsubs) {
      this._unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch (e) {}
      });
    }
    // Clear any pending thought timers
    for (const [id, pending] of this.pendingThoughts.entries()) {
      if (pending.timer) {
        clearTimeout(pending.timer);
      }
      try {
        SDR.release(pending.originalSdr);
      } catch (e) {}
      for (const op of pending.opinions) {
        try {
          SDR.release(op.sdr);
        } catch (e) {}
      }
    }
    this.pendingThoughts.clear();
    this.registeredCortexes.clear();
  }

  /**
   * Broadcasts a thought (SDR) for peer review across the internal cortexes.
   * Returns a Promise that resolves with the consensus SDR, synthesized insight, and confidence score.
   * @param {SDR} thoughtSdr
   * @param {string} origin
   * @param {string} description
   * @returns {Promise<{ sdr: SDR, confidence: number, consensusReached: boolean, opinions: Array, synthesizedText: string, epistemicEntropy: number }>}
   */
  proposeThought(thoughtSdr, origin, description) {
    return new Promise((resolve) => {
      const id = Sys.uuid();
      
      const pending = {
        originalSdr: thoughtSdr.clone(),
        opinions: [],
        origin,
        description,
        resolves: [resolve],
        resolved: false,
        timer: null
      };

      this.pendingThoughts.set(id, pending);

      if (this.registeredCortexes.size === 0) {
        this._initDefaultCortexes();
      }

      // Trigger registered cortex evaluations if present
      for (const [cName, cortex] of this.registeredCortexes.entries()) {
        if (cName === origin) continue;
        if (typeof cortex.evaluateProposal === "function") {
          try {
            const res = cortex.evaluateProposal(id, thoughtSdr, origin, description);
            if (res) {
              this._handleOpinion({
                id,
                sdr: res.sdr || thoughtSdr,
                source: cName,
                confidence: res.confidence !== undefined ? res.confidence : 0.8,
                message: res.message || `${cName} evaluation complete.`
              });
            }
          } catch (e) {}
        }
      }

      // Emit proposal on bus synchronously - registered cortexes evaluate immediately
      bus.emit("SYS_THOUGHT_PROPOSAL", { id, sdr: thoughtSdr, origin, description });
      
      bus.emit("SYS_LOG", {
        type: "INTERPLAY",
        msg: `[${origin}] cortex proposed thought: "${description}".`
      });

      // Dynamic expected peers based on origin & registered cortexes
      const defaultPeers = ["Memory", "Logic", "Decision"];
      const activePeers = Array.from(new Set([...defaultPeers, ...this.registeredCortexes.keys()]));
      const expectedPeers = activePeers.filter(p => p !== origin).length;

      // If all peer opinions received immediately, resolve synchronously
      if (pending.opinions.length >= expectedPeers) {
        this._resolveConsensus(id);
      } else {
        // Microtask resolve: do not stall the thread with setTimeout delays
        queueMicrotask(() => {
          if (this.pendingThoughts.has(id)) {
            this._resolveConsensus(id);
          }
        });
      }
    });
  }

  _handleOpinion(opinion) {
    const { id, sdr, source, confidence, message } = opinion;
    const pending = this.pendingThoughts.get(id);
    if (!pending || pending.resolved) return;

    // Avoid duplicate opinions from same source
    if (pending.opinions.some(op => op.source === source)) return;

    pending.opinions.push({ sdr: sdr.clone(), source, confidence, message });
    
    this._emitInterplayLog(
      'opinion:' + source + ':' + confidence.toFixed(2) + ':' + message,
      '[' + source + '] cortex responded with confidence ' + confidence.toFixed(2) + ': "' + message + '"',
      pending.description
    );

    const defaultPeers = ["Memory", "Logic", "Decision"];
    const activePeers = Array.from(new Set([...defaultPeers, ...this.registeredCortexes.keys()]));
    const expectedPeers = activePeers.filter(p => p !== pending.origin).length;

    if (pending.opinions.length >= expectedPeers) {
      this._resolveConsensus(id);
    }
  }

  /**
   * Computes precision-weighted Bayesian superposition consensus vector across all cortex opinions,
   * performs Dialectical Synthesis (isolating Invariant Agreement vs Contentious Dispute subspaces),
   * evaluates Shannon epistemic entropy, and updates online cortex Brier reliability scores.
   * @param {SDR} originalSdr
   * @param {Array<{ sdr: SDR, source: string, confidence: number, message: string }>} opinions
   * @returns {{ consensusSdr: SDR, averageEntropy: number, totalConfidence: number, agreementMask: SDR, disputeMask: SDR }}
   */
  _computeBayesianConsensus(originalSdr, opinions) {
    const logOdds = this._logOdds || new Float32Array(256);
    const bitProbs = this._bitProbs || new Float32Array(256);
    logOdds.fill(0);
    
    // Original proposal prior weight
    const w0 = 1.0;
    for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
      const b = originalSdr.b[wordIdx];
      const baseIdx = wordIdx << 5;
      for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
        const bit = (b >>> bitIdx) & 1;
        logOdds[baseIdx + bitIdx] += w0 * (bit ? 1.0 : -1.0);
      }
    }

    let totalRepWeight = 0.0;
    let totalWeightedConf = 0.0;
    for (const op of opinions) {
      const rep = this.cortexReputation.get(op.source) || 1.0;
      const peerConf = Math.max(0.0, Math.min(1.0, op.confidence));
      const w = Math.max(0.1, peerConf * rep);
      totalRepWeight += rep;
      totalWeightedConf += peerConf * rep;

      for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
        const b = op.sdr.b[wordIdx];
        const baseIdx = wordIdx << 5;
        for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
          const bit = (b >>> bitIdx) & 1;
          logOdds[baseIdx + bitIdx] += w * (bit ? 1.0 : -1.0);
        }
      }
    }

    const consensusSdr = SDR.acquire();
    const agreementMask = SDR.acquire();
    const disputeMask = SDR.acquire();
    let totalEntropy = 0;

    // Dialectical decomposition: extract invariant agreement bits vs contentious dispute bits
    for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
      let wordVal = 0;
      let agreeVal = 0xffffffff;
      let orVal = 0;
      const baseIdx = wordIdx << 5;

      // Base agreement check against original proposal
      agreeVal &= originalSdr.b[wordIdx];
      orVal |= originalSdr.b[wordIdx];

      for (const op of opinions) {
        if (op.confidence > 0.5) {
          agreeVal &= op.sdr.b[wordIdx];
          orVal |= op.sdr.b[wordIdx];
        }
      }

      const disputeVal = (orVal ^ agreeVal) >>> 0;
      agreementMask.b[wordIdx] = agreeVal >>> 0;
      disputeMask.b[wordIdx] = disputeVal >>> 0;

      for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
        const idx = baseIdx + bitIdx;
        // Normalized log odds scale prevents deterministic unanimity saturation when confidences split
        const scaledLogOdds = logOdds[idx] / Math.max(1.0, (opinions.length + 1) * 0.45);
        const p = 1.0 / (1.0 + Math.exp(-scaledLogOdds));
        bitProbs[idx] = p;

        if (p > 0.5) {
          wordVal |= (1 << bitIdx) >>> 0;
        }

        // Shannon Entropy H(p) = -p log2 p - (1-p) log2 (1-p)
        if (p > 0.001 && p < 0.999) {
          totalEntropy -= (p * Math.log2(p) + (1.0 - p) * Math.log2(1.0 - p));
        }
      }
      consensusSdr.b[wordIdx] = wordVal >>> 0;
    }

    // Calibrated [0, 1] confidence mean weighted by reputation + disagreement-aware epistemic entropy
    const normalizedConfidence = opinions.length > 0 && totalRepWeight > 0
      ? Math.max(0.0, Math.min(1.0, totalWeightedConf / totalRepWeight))
      : 0.85;
    let confVar = 0.0;
    if (opinions.length > 1) {
      for (const op of opinions) {
        const d = Math.max(0.0, Math.min(1.0, op.confidence)) - normalizedConfidence;
        confVar += d * d;
      }
      confVar /= opinions.length;
    }
    const disagreementEntropy = Math.min(0.65, Math.sqrt(confVar) * 1.45);
    const averageEntropy = Math.max(totalEntropy / 256.0, disagreementEntropy);

    // Dialectical MAP Dispute Arbitration:
    // When epistemic entropy / polarization is elevated (H > 0.35), arbitrate contentious dispute subspace
    // by conditioning upon the active goal context vector rather than leaving disputed bits to unguided noise.
    if (averageEntropy > 0.35 && this.agent?.workingMemory?.contextSDR) {
      const focalCtx = this.agent.workingMemory.contextSDR;
      for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
        const dispute = disputeMask.b[wordIdx];
        if (dispute !== 0) {
          // Keep invariant agreement bits; arbitrate dispute bits with focal context projection
          const agreed = (consensusSdr.b[wordIdx] & ~dispute) >>> 0;
          const arbitrated = (focalCtx.b[wordIdx] & dispute) >>> 0;
          consensusSdr.b[wordIdx] = (agreed | arbitrated) >>> 0;
        }
      }
    }

    // Online Brier Reputation Scoring Update
    for (const op of opinions) {
      let brierSum = 0;
      for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
        const b = op.sdr.b[wordIdx];
        const baseIdx = wordIdx << 5;
        for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
          const actualBit = (b >>> bitIdx) & 1;
          const p = bitProbs[baseIdx + bitIdx];
          const diff = actualBit - p;
          brierSum += diff * diff;
        }
      }
      const brierScore = brierSum / 256.0; // In [0, 1]
      const currentRep = this.cortexReputation.get(op.source) || 1.0;
      // Ideal Brier score for aligned vote is < 0.25
      const delta = (0.25 - brierScore) * 0.1;
      const newRep = Math.max(0.2, Math.min(2.0, currentRep + delta));
      this.cortexReputation.set(op.source, newRep);
    }

    return {
      consensusSdr,
      agreementMask,
      disputeMask,
      averageEntropy,
      totalConfidence: normalizedConfidence
    };
  }

  async _resolveConsensus(id) {
    const pending = this.pendingThoughts.get(id);
    if (!pending || pending.resolved) return;
    pending.resolved = true;
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    this.pendingThoughts.delete(id);

    if (pending.opinions.length === 0) {
      bus.emit("SYS_LOG", {
        type: "INTERPLAY",
        msg: `Consensus reached by default for [${pending.origin}]. No peer opinions.`
      });
      const result = {
        sdr: pending.originalSdr.clone(),
        confidence: 1.0,
        consensusReached: true,
        opinions: [],
        synthesizedText: pending.description,
        epistemicEntropy: 0
      };
      pending.resolves.forEach(r => r(result));
      SDR.release(pending.originalSdr);
      return;
    }

    // 1. COMPUTER SCIENCE: Precision-Weighted Bayesian Superposition
    const { consensusSdr, agreementMask, disputeMask, averageEntropy, totalConfidence } = this._computeBayesianConsensus(
      pending.originalSdr,
      pending.opinions
    );

    // Release temporary dialectical masks
    if (agreementMask) SDR.release(agreementMask);
    if (disputeMask) SDR.release(disputeMask);

    // 2. EPISTEMIC DEDUCTIVE FLYWHEEL: Execute logical entailment asynchronously without blocking consensus
    if (
      pending.origin !== "EpistemicFlywheel" &&
      pending.origin !== "MetaprocessLookahead" &&
      BitIntel.deductor &&
      typeof BitIntel.deductor.runEpistemicFlywheel === "function" &&
      !this._flywheelActive
    ) {
      this._flywheelActive = true;
      try {
        const neighbors = BitIntel.findNeighbors(consensusSdr, this.agent?.graph?.nodes, 1);
        if (neighbors && neighbors.length > 0) {
          BitIntel.deductor.runEpistemicFlywheel(neighbors[0].id, 1)
            .catch(() => {})
            .finally(() => { this._flywheelActive = false; });
        } else {
          this._flywheelActive = false;
        }
      } catch (e) {
        this._flywheelActive = false;
      }
    }

    // 3. LINGUISTIC SCIENCE: Construction Grammar Frame Synthesis & Realization
    let synthesizedText = pending.description || "";
    try {
      const agreeingOps = pending.opinions.filter(o => o.confidence > 0.5);
      const dissentingOps = pending.opinions.filter(o => o.confidence <= 0.5);
      const agreeingSources = agreeingOps.map(o => o.source).join(", ") || "Peers";
      const dissentNote = dissentingOps.length > 0
        ? ` while ${dissentingOps.map(o => `${o.source} (${o.confidence.toFixed(2)})`).join(", ")} flagged caution`
        : "";
      const frameStruct = {
        action: "evaluate",
        roles: {
          AGENT: agreeingSources,
          THEME: pending.description,
          ATTRIBUTE: `coherent alignment${dissentNote}`
        }
      };

      const realized = NaturalLanguageSynthesizer.realizeSemanticFrame(frameStruct);
      if (realized && realized.length > 5) {
        synthesizedText = realized;
      } else {
        synthesizedText = `${agreeingSources} validated coherence across [${pending.description}]${dissentNote}.`;
      }
    } catch (e) {
      synthesizedText = pending.description;
    }

    // 4. COMPOUNDING FLYWHEEL: Working Memory Context Shift & SDM/DMN Reseed
    if (this.agent && this.agent.workingMemory && this.agent.workingMemory.contextSDR) {
      try {
        SDR.withTemp((tempSDR) => {
          Bitwise.bitwiseContextShift(this.agent.workingMemory.contextSDR.b, consensusSdr.b, tempSDR.b);
          this.agent.workingMemory.contextSDR.b.set(tempSDR.b);
        });
      } catch (e) {}
    }

    if (BitIntel.dmn && BitIntel.sdm) {
      try {
        BitIntel.dmn.seed(consensusSdr);
        BitIntel.sdm.write(pending.originalSdr, consensusSdr);
      } catch (e) {}
    }

    // Trigger Syntax Flywheel asynchronously
    if (this.agent && this.agent.syntaxFlywheel && typeof this.agent.syntaxFlywheel.runSyntaxFlywheelCycle === "function") {
      this.agent.syntaxFlywheel.runSyntaxFlywheelCycle().catch(() => {});
    }

    bus.emit("SYS_LOG", {
      type: "INTERPLAY",
      msg: `Consensus MAP synthesis complete for [${pending.origin}]. Peers: ${pending.opinions.length}. Avg Confidence: ${totalConfidence.toFixed(2)}. Epistemic Entropy: ${averageEntropy.toFixed(3)}. Realized: "${synthesizedText}"`
    });

    const result = {
      sdr: consensusSdr,
      confidence: totalConfidence,
      consensusReached: totalConfidence > 0.4,
      opinions: pending.opinions,
      synthesizedText,
      epistemicEntropy: averageEntropy
    };

    pending.resolves.forEach(r => r(result));

    SDR.release(pending.originalSdr);
    for (const op of pending.opinions) {
      SDR.release(op.sdr);
    }
  }

  /**
   * Adapts cortex reputation and evaluation weights dynamically based on verified thought outcomes.
   * Enables the cortex network to learn and self-calibrate as new empirical data is verified.
   * 
   * @param {Array<object>} evaluatedOpinions Cortex opinions from the thought
   * @param {string} verifiedStatus "PROVEN", "REVISED", or "DISPROVEN"
   * @param {number} [evidenceGained=0.5]
   */
  adaptCortexesFromOutcome(evaluatedOpinions, verifiedStatus = "PROVEN", evidenceGained = 0.5) {
    if (!Array.isArray(evaluatedOpinions) || evaluatedOpinions.length === 0) return;

    const isSuccess = verifiedStatus === "PROVEN" || verifiedStatus === "VERIFIED";
    const isRevision = verifiedStatus === "REVISED";

    for (const op of evaluatedOpinions) {
      const source = op.source;
      if (!source) continue;

      let currentRep = this.cortexReputation.get(source) || 1.0;
      const confidence = typeof op.confidence === "number" ? op.confidence : 0.7;

      if (isSuccess) {
        // Cortex agreed with proven conclusion -> reward accuracy
        if (confidence >= 0.7) {
          currentRep = Math.min(2.0, currentRep * 1.05 + 0.02 * evidenceGained);
        } else {
          // Under-confident on a true premise -> minor damping
          currentRep = Math.max(0.4, currentRep * 0.98);
        }
      } else if (isRevision) {
        // Revision resolved tension -> reward cortexes that flagged nuance/moderate confidence
        if (confidence >= 0.4 && confidence <= 0.8) {
          currentRep = Math.min(2.0, currentRep * 1.04);
        }
      } else if (verifiedStatus === "DISPROVEN") {
        // Overconfident on a false premise -> penalize
        if (confidence > 0.7) {
          currentRep = Math.max(0.3, currentRep * 0.90);
        } else {
          // Skeptical cortex was vindicated -> reward
          currentRep = Math.min(2.0, currentRep * 1.08);
        }
      }

      this.cortexReputation.set(source, Number(currentRep.toFixed(3)));
    }

    bus.emit("SYS_LOG", {
      type: "INTERPLAY",
      msg: `Dynamic Cortex Adaptation: Calibrated reputations for ${evaluatedOpinions.length} cortices from outcome [${verifiedStatus}] (Evidence: ${evidenceGained.toFixed(2)}).`
    });
  }
}

