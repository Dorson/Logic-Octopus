import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";
import { SparseDistributedMemory } from "./SparseDistributedMemory.js";
import { BitwiseLSTM } from "./BitwiseLSTM.js";
import { BitwiseZobrist } from "./BitwiseZobrist.js";
import { BitwiseEchoStateNetwork } from "./BitwiseEchoStateNetwork.js";
import { bus } from "../bus.js";
import { OctetMentalSpace } from "../cognition/OctetMentalSpace.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

const WORKING_MEMORY_ECC_VERSION = 2;

export class WorkingMemory {
  constructor() {
    this.nodes = new Map(); // Kept for compatibility with ReasoningEngine
    this.contextWindow = []; // Kept for compatibility with DataIngestor
    this.contextSDR = SDR.acquire(); // Continuously evolving context SDR
    this.sdm = new SparseDistributedMemory(1024); // Short-term bitwise memory
    this.lstm = new BitwiseLSTM(); // High-fidelity context tracking
    this.esn = new BitwiseEchoStateNetwork(); // Reservoir computing for temporal dynamics
    this.zobrist = new BitwiseZobrist(); // Semantic state tracking
    this.octetSpace = new OctetMentalSpace(); // Global Workspace "scratchpad of words"
    this.activeStates = new Set();
    this.maxNodes = 500;
    this.consolidationCounter = 0;
    this.consolidationThreshold = 50;

    // SIMD Novelty Option Cloud & Epistemic Batch Buffer
    this.noveltyBuffer = [];
    this.lastNoveltyEvaluationTime = 0;
    this.noveltyDebounceMs = 1500;
    this._noveltyCycleIdx = 0;
  }

  add(lbl, blf = 0.5) {
    if (!this.contextSDR) this.contextSDR = SDR.acquire();
    const id = Sys.hash(lbl.toLowerCase());
    this.consolidationCounter++;

    const sdr = SDR.simHash(lbl);

    // Contextual Bitwise Novelty Detection: Buffer into Novelty Cloud for SIMD Evaluation
    if (Bitwise && this.contextSDR && this.contextSDR.popcount() > 5) {
       const novelty = Bitwise.bitwiseNoveltyDetection(sdr.b, this.contextSDR.b);
       if (novelty > 0.65) {
           blf = Math.min(1.0, blf + (novelty * 0.25)); // Salience boost
           this.noveltyBuffer.push({
             id,
             lbl,
             sdr: sdr.clone(),
             novelty,
             time: Date.now()
           });
           // Trigger debounced SIMD novelty cloud evaluation
           this.processNoveltyCloud(false);
       }
    }

    // Measure Cognitive Dissonance to dynamically route the context stream
    let dissonance = 0;
    if (this.contextSDR && typeof this.contextSDR.popcount === "function" && this.contextSDR.popcount() > 5) {
      dissonance = Bitwise.bitwiseCognitiveDissonance(sdr.b, this.contextSDR.b);
    }

    let processedSDR = sdr;
    // Dynamic Context Routing: Route through Octet Mental Space if dissonance is high
    if (dissonance > 0.6) {
      this.octetSpace.loadContext(sdr);
      const synthesized = this.octetSpace.synthesize();
      if (synthesized) {
        processedSDR = this.octetSpace.broadcast();
        bus.emit("SYS_LOG", { type: "META", msg: `Dynamic Context Routing: High dissonance (${dissonance.toFixed(2)}), routed via OctetMentalSpace.` });
      }
    }

    // ROI: Recurrent Bitwise Blending for stable context evolution using LSTM & Liquid Time Constant.
    const lstmOut = this.lstm.forward(processedSDR);
    const esnOut = this.esn.step(processedSDR);
    
    // Merge ESN liquid state with LSTM hidden state
    Bitwise.or(lstmOut.h.b, esnOut.b, lstmOut.h.b);
    const nextContext = SDR.acquire();
    Bitwise.bitwiseLiquidTimeConstant(
      lstmOut.h.b,
      this.contextSDR.b,
      nextContext.b,
    );

    // Apply bitwise Information Bottleneck to drop non-structural noise
    // We use the short-term SDM's current read-out as the semantic background mask
    const backgroundMask = this.sdm.read(this.contextSDR);
    if (backgroundMask && backgroundMask.popcount() > 5) {
      Bitwise.bitwiseInformationBottleneck(
        nextContext.b,
        backgroundMask.b,
        nextContext.b,
      );
    }
    if (backgroundMask) SDR.release(backgroundMask);

    // Sparsify to preserve stability in the Liquid Time Constant ODE approximation
    nextContext.sparsify(30);
    this.contextSDR.b.set(nextContext.b);
    SDR.release(nextContext);

    const zHash = this.zobrist.hash(this.contextSDR);
    this.activeStates.add(zHash);

    // Write to short-term SDM (associating context with current concept)
    this.sdm.write(this.contextSDR, processedSDR);

    // If routed through octet space, release the temporary SDR
    if (processedSDR !== sdr) {
      SDR.release(processedSDR);
    }

    if (this.nodes.has(id)) {
      const node = this.nodes.get(id);
      node.act = 1.0;
      node.blf = Math.min(1.0, node.blf + 0.1);
      const now = Date.now();
      node.timestamp = now;
      if (!node.accessHistory) node.accessHistory = [];
      node.accessHistory.push(now);
      if (node.accessHistory.length > 20) node.accessHistory.shift();

      SDR.release(sdr);
      SDR.release(lstmOut.h);
      SDR.release(lstmOut.c);
      if (!(node.ecc instanceof Uint32Array) || node.ecc.length !== 12) {
        node.ecc = new Uint32Array(12);
      }
      Bitwise.hdVectorECC_encode(node.sdr.b, node.ecc);
      node.eccVersion = WORKING_MEMORY_ECC_VERSION;
      return node;
    }

    if (this.nodes.size >= this.maxNodes) {
      this.evict();
    }

    const now = Date.now();
    const node = {
      id,
      lbl,
      sdr,
      ecc: new Uint32Array(12),
      eccVersion: WORKING_MEMORY_ECC_VERSION,
      act: 1.0,
      blf,
      ft: 128,
      fp: 128,
      oIds: [],
      oNames: [],
      flags: 0,
      timestamp: now,
      accessHistory: [now],
    };
    Bitwise.hdVectorECC_encode(node.sdr.b, node.ecc);

    this.nodes.set(id, node);
    SDR.release(lstmOut.h);
    SDR.release(lstmOut.c);
    return node;
  }

  addNeighbor(node, targetId, targetLbl) {
    if (!node || !targetId || node.id === targetId) return false;
    if (!node.oIds) node.oIds = [];
    if (!node.oNames) node.oNames = [];
    if (node.oIds.includes(targetId)) return false;
    node.oIds.push(targetId);
    node.oNames.push(targetLbl);
    this.consolidationCounter += 0.5;
    return true;
  }

  /**
   * Rational Analysis of Memory (Anderson & Schooler ACT-R Model):
   * Calculates base-level activation A_i and maps to retrieval/retention probability.
   * @param {Object} node
   * @param {number} [d=0.5] Decay exponent
   * @returns {number} Activation level A_i
   */
  computeRationalActivation(node, d = 0.5) {
    if (!node) return -Infinity;
    const now = Date.now();
    const accesses = node.accessHistory || [node.timestamp || now];

    let sumDecayed = 0;
    for (const t of accesses) {
      const elapsedSec = Math.max(0.05, (now - t) / 1000.0);
      sumDecayed += Math.pow(elapsedSec, -d);
    }
    const baseLevel = Math.log(Math.max(1e-6, sumDecayed));
    const priorOffset = (node.blf !== undefined ? node.blf : 0.5) * 2.0;

    let associativeSpread = 0;
    if (this.contextSDR && node.sdr && this.contextSDR.popcount() > 5) {
      const sim = this.contextSDR.hybridSimilarity(node.sdr);
      associativeSpread = sim * 1.5;
    }

    return baseLevel + priorOffset + associativeSpread;
  }

  decay() {
    const now = Date.now();
    for (const node of this.nodes.values()) {
      if (!node) continue;
      const ts = node.timestamp || now;
      const elapsedSeconds = Math.max(0, (now - ts) / 1000);

      // Compute ACT-R base-level rational activation A_i
      const actLevel = this.computeRationalActivation(node, 0.5);

      // Logistic ACT-R retrieval probability: P(retrieval) = 1 / (1 + exp(-(A_i - threshold)/s))
      const threshold = 0.0;
      const s = 1.0;
      const retention = 1.0 / (1.0 + Math.exp(-(actLevel - threshold) / s));
      node.act = Math.max(0.01, Math.min(1.0, retention));
      
      // ECC must describe the exact SDR that it protects. Correct a rare
      // single-symbol fault against the previously stored parity first, then
      // apply the intentional temporal transform, and finally refresh parity.
      // Decoding after temporal discounting would mistake intentional SDR
      // changes for corruption and could "repair" the vector toward stale data.
      const strength = Math.max(1.0, (node.blf || 0.5) * 40.0);
      if (node.sdr) {
        const hasCurrentParity =
          node.eccVersion === WORKING_MEMORY_ECC_VERSION &&
          node.ecc instanceof Uint32Array &&
          node.ecc.length === 12;
        if (hasCurrentParity) {
          const decodeResult = Bitwise.hdVectorECC_decode(node.ecc, node.sdr.b);
          if (!decodeResult?.ok) {
            // Preserve both the current vector and its old parity when one or
            // more blocks are outside the single-symbol correction capability.
            // Applying temporal decay and re-encoding here would erase the
            // corruption evidence and bless an uncorrectable vector as valid.
            node.eccDecodeFailures = Number.isSafeInteger(node.eccDecodeFailures)
              ? node.eccDecodeFailures + 1
              : 1;
            continue;
          }
          if (decodeResult.correctedSymbols > 0) {
            node.eccCorrections = (Number.isSafeInteger(node.eccCorrections) ? node.eccCorrections : 0) +
              decodeResult.correctedSymbols;
          }
        }

        Bitwise.bitwiseTemporalDiscounting(
          node.sdr.b,
          elapsedSeconds,
          strength,
          node.sdr.b,
        );

        if (!(node.ecc instanceof Uint32Array) || node.ecc.length !== 12) {
          node.ecc = new Uint32Array(12);
        }
        Bitwise.hdVectorECC_encode(node.sdr.b, node.ecc);
        node.eccVersion = WORKING_MEMORY_ECC_VERSION;
      }
    }
  }

  /**
   * Holistic Scene Bundling: Folds all active working memory into a single SDR.
   * Uses logical OR and adaptive sparsification instead of majority consensus to preserve sparse vectors.
   */
  /**
   * Holistic Scene Bundling with Top-Down Attention: 
   * Folds all active working memory into a single SDR, weighted by goal relevance.
   */
  getScene(agent = null) {
    const activeSDRs = [];
    
    let goalSDR = null;
    if (agent && agent.metaprocess && agent.metaprocess.goalManager) {
        const goal = agent.metaprocess.goalManager.getCurrentGoal();
        if (goal && goal.sdr) {
             goalSDR = goal.sdr;
        }
    }

    for (const node of this.nodes.values()) {
      if (node.act > 0.3) {
          if (goalSDR && node.sdr) {
              // Top-Down Attention: Boost activation if conceptually relevant to the current goal in non-Euclidean manifold
              const cosRel = node.sdr.cosine(goalSDR);
              const pDist = Bitwise.poincareDistance(node.sdr.b, goalSDR.b);
              const pSim = 1.0 / (1.0 + pDist);
              const relevance = 0.5 * cosRel + 0.5 * pSim;
              if (node.act + (relevance * 0.5) > 0.45) {
                  activeSDRs.push(node.sdr);
              }
          } else if (node.act > 0.4) {
              activeSDRs.push(node.sdr);
          }
      }
    }
    if (activeSDRs.length === 0) return SDR.acquire();

    // For sparse distributed representations, majority consensus strictly destroys the signal.
    // Instead, we use bit-parallel accumulator with K-Winners-Take-All to superpose and precisely sparsify.
    return SDR.superposeSparsify(activeSDRs, 24);
  }

  /**
   * RWKV Temporal Synthesis & Mamba SSM Scan: Constructs a time-mixed structural sequence using
   * bitwise time-channels and data-dependent selective scan (SSM/Mamba approximation).
   * Yields superior context retention over long reasoning chains.
   */
  getTemporalScene(decayMaskSdr) {
    let activeNodes = [];
    if (this.contextWindow && this.contextWindow.length > 0) {
      for (const n of this.contextWindow) {
        if (n && n.sdr && n.act > 0.2 && this.nodes.has(n.id)) {
          activeNodes.push(n);
        }
      }
    }
    if (activeNodes.length === 0) {
      for (const n of this.nodes.values()) {
        if (n && n.sdr && n.act > 0.2) {
          activeNodes.push(n);
          if (activeNodes.length >= 16) break;
        }
      }
      activeNodes.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    }

    if (activeNodes.length === 0) return SDR.acquire();
    if (activeNodes.length === 1) return activeNodes[0].sdr.clone();

    const result = SDR.acquire();
    result.b.set(activeNodes[0].sdr.b);

    // Default time-mix mask if none provided
    const mixMask = decayMaskSdr
      ? decayMaskSdr.b
      : new Uint32Array(8).fill(0xaaaaaaaa);
    const tempSdr = SDR.acquire();

    for (let i = 1; i < activeNodes.length; i++) {
      const currentSdr = activeNodes[i].sdr;

      // Extract high-frequency features for RWKV mixing via Haar Wavelet
      const freqSdr = SDR.acquire();
      Bitwise.bitwiseHaarWaveletTransform(currentSdr.b, freqSdr.b);

      // Synergistic Intelligence Application: Bitwise Hilbert Curve Map
      // Enhance spatial locality of semantic features prior to recurrent temporal mixing
      Bitwise.bitwiseHilbertCurveMap(freqSdr.b, freqSdr.b);

      // Combine RWKV static phase mixing with Mamba's dynamic input-dependent selective scan
      Bitwise.bitwiseRWKVTimeMixing(currentSdr.b, result.b, freqSdr.b, tempSdr.b);
      Bitwise.bitwiseSelectiveScan(currentSdr.b, tempSdr.b, tempSdr.b); // Apply Mamba update
      
      // Synergistic Intelligence Application: Bitwise Gated Linear Attention
      // Efficient recurrent context mixing mimicking GLA models
      Bitwise.bitwiseGatedLinearAttention(currentSdr.b, tempSdr.b, mixMask, tempSdr.b);

      result.b.set(tempSdr.b);
      SDR.release(freqSdr);
    }
    SDR.release(tempSdr);
    return result;
  }

  evict() {
    let toRemove = [];
    for (const [id, node] of this.nodes.entries()) {
      if (node.act < 0.2) toRemove.push(id);
    }

    if (toRemove.length === 0) {
      const now = Date.now();
      const sorted = Array.from(this.nodes.values()).filter(Boolean).sort((a, b) => {
        // Hybrid score: (Activation * 10) + (Belief * 5) - (Age penalty)
        // High score = retain. Low score = evict.
        const ageA = now - (a.timestamp || now);
        const ageB = now - (b.timestamp || now);
        const scoreA = (a.act * 10) + (a.blf * 5) - (ageA / 10000);
        const scoreB = (b.act * 10) + (b.blf * 5) - (ageB / 10000);
        return scoreA - scoreB;
      });
      toRemove = sorted
        .slice(0, Math.floor(this.maxNodes * 0.2))
        .map((n) => n.id);
    }

    const removeSet = new Set(toRemove);
    for (const id of toRemove) {
      const node = this.nodes.get(id);
      if (node && node.sdr) SDR.release(node.sdr);
      this.nodes.delete(id);
    }
    this.contextWindow = this.contextWindow.filter((n) => n && this.nodes.has(n.id));

    // Single-pass O(N * Degree) cleanup of dangling neighbor pointers across remaining nodes
    for (const remainingNode of this.nodes.values()) {
      if (remainingNode && remainingNode.oIds && remainingNode.oIds.length > 0) {
        let writeIdx = 0;
        for (let r = 0; r < remainingNode.oIds.length; r++) {
          const neighborId = remainingNode.oIds[r];
          if (!removeSet.has(neighborId)) {
            remainingNode.oIds[writeIdx] = neighborId;
            if (remainingNode.oNames) {
              remainingNode.oNames[writeIdx] = remainingNode.oNames[r];
            }
            writeIdx++;
          }
        }
        remainingNode.oIds.length = writeIdx;
        if (remainingNode.oNames) {
          remainingNode.oNames.length = writeIdx;
        }
      }
    }
  }

  promote(graph, hierarchical, episodic) {
    let promotedCount = 0;
    const toPromote = [];

    // Divisive Attentional Normalization: Modulate candidate relevance via Selective Attention
    const attention = (graph && graph.bitIntel && graph.bitIntel.selectiveAttention) || null;

    for (const [id, node] of this.nodes.entries()) {
      let relevance = node.blf * node.act;
      if (attention && attention.focusSalienceMap && attention.focusSalienceMap.size > 0) {
        const salience = attention.focusSalienceMap.get(id) || 0.15;
        relevance *= (0.5 + salience * 0.5); // Divisive attentional modulation
      }
      if (relevance > 0.55 || node.act > 0.9) {
        toPromote.push(node);
      }
    }

    for (const node of toPromote) {
      if ((node.flags & 64) !== 0 || !Sys.isNaturalLanguageToken(node.lbl)) {
        if (node.sdr) SDR.release(node.sdr);
        this.nodes.delete(node.id);
        continue;
      }

      const mainNode = graph.add(node.lbl, node.blf);
      mainNode.act = Math.max(mainNode.act, node.act);

      for (let i = 0; i < node.oIds.length; i++) {
        const rel = (node.oRels && node.oRels[i]) ? node.oRels[i] : "assoc";
        graph.addNeighbor(mainNode, node.oIds[i], node.oNames[i], rel);
      }

      if (node.act > 0.95 && episodic) {
        episodic.log(
          "CONSOLIDATION",
          `High-relevance concept consolidated: ${node.lbl}`,
        );
      }

      if (node.oIds.length > 3 && hierarchical) {
        hierarchical.ingest(node.lbl, node.sdr);
      }

      promotedCount++;
      if (node.sdr) SDR.release(node.sdr);
      this.nodes.delete(node.id);
    }
    this.contextWindow = this.contextWindow.filter((n) => n && this.nodes.has(n.id));

    this.consolidationCounter = 0;
    return promotedCount;
  }

  clear() {
    if (this._noveltyTimer) {
      clearTimeout(this._noveltyTimer);
      this._noveltyTimer = null;
    }
    for (const c of this.noveltyBuffer) {
      if (c.sdr) SDR.release(c.sdr);
    }
    this.noveltyBuffer = [];

    for (const node of this.nodes.values()) {
      if (node.sdr) SDR.release(node.sdr);
    }
    this.nodes.clear();
    this.contextWindow = [];
    if (this.contextSDR) SDR.release(this.contextSDR);
    this.contextSDR = SDR.acquire();
    this.sdm = new SparseDistributedMemory(1024);
    if (this.lstm) this.lstm.reset();
    if (this.esn) this.esn.reset();
    if (this.octetSpace) this.octetSpace.clear();
    if (this.activeStates) this.activeStates.clear();
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.clear();
    if (this.contextSDR) {
      SDR.release(this.contextSDR);
      this.contextSDR = null;
    }
    if (this.octetSpace && typeof this.octetSpace.destroy === "function") {
      this.octetSpace.destroy();
    }
  }

  /**
   * Evaluates buffered novelty candidates in a combined SIMD / SWAR pass to identify the
   * most informative contextual novelty and drive downstream epistemic learning.
   * 
   * @param {boolean} [force=false] If true, processes immediately without waiting for debounce
   */
  processNoveltyCloud(force = false) {
    if (this.noveltyBuffer.length === 0) return;

    const now = Date.now();
    if (!force && (now - this.lastNoveltyEvaluationTime < this.noveltyDebounceMs) && this.noveltyBuffer.length < 8) {
      if (!this._noveltyTimer) {
        this._noveltyTimer = setTimeout(() => {
          this._noveltyTimer = null;
          this.processNoveltyCloud(true);
        }, this.noveltyDebounceMs);
      }
      return;
    }

    if (this._noveltyTimer) {
      clearTimeout(this._noveltyTimer);
      this._noveltyTimer = null;
    }
    this.lastNoveltyEvaluationTime = now;

    const candidates = [...this.noveltyBuffer];
    this.noveltyBuffer = [];

    // Filter stopwords, goal-template scaffold nouns/verbs, generic bare action verbs, numeric fragments, and low-entropy noise
    const stopwords = new Set([
      "the", "is", "at", "which", "on", "a", "an", "and", "or", "in", "to", "for", "with", "by", "of", "from", "as", "it", "that", "this",
      "links", "link", "schemas", "schema", "invariants", "invariant", "parameters", "parameter", "boundaries", "boundary",
      "variables", "variable", "bindings", "binding", "mappings", "mapping", "dynamics", "implications", "implication", "regarding",
      "assimilate", "harmonize", "synthesize", "integrate", "investigate", "explore", "reconcile", "consolidate", "stabilize",
      "fortify", "mitigate", "verify", "analyze", "evaluate", "examine", "review", "operational", "cognitive", "semantic",
      "knowledge", "associative", "structural", "epistemic", "conceptual", "topology", "coherence", "inconsistencies",
      "increase", "increases", "increased", "increasing", "decrease", "decreases", "decreased", "decreasing",
      "reduce", "reduces", "reduced", "reducing", "split", "splits", "splitting", "lose", "loses", "losing", "lost",
      "gain", "gains", "gained", "make", "makes", "making", "made", "create", "creates", "created", "cause", "causes", "caused",
      "rise", "rises", "rising", "rose", "fall", "falls", "falling", "fell", "melt", "melts", "melting", "melted",
      "drop", "drops", "dropping", "dropped", "grow", "grows", "growing", "grew", "burn", "burns", "burning", "burned",
      "core", "inferential", "basic", "general", "various", "multiple",
      "always", "never", "should", "would", "could", "without", "however", "therefore", "consequently",
      "opposite", "uncalibrated", "conflicting", "contradictory", "between", "within", "across", "through",
      "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "hundred", "thousand",
      "slight", "minor", "major", "high", "low", "large", "small", "strong", "weak", "fast", "slow", "broad", "narrow",
      "deep", "shallow", "raw", "pure", "exact", "full", "empty", "partial", "total", "equal", "unequal",
      "happens", "happen", "happened", "occurs", "occur", "occurred", "exists", "exist", "becomes", "become", "seems", "seem", "appears", "appear",
      "immoral", "abominable", "awful", "deplorable", "evil", "miserable", "reprehensible", "vile", "wicked",
      "nefarious", "atrocious", "heinous", "despicable", "profligate", "degraded", "degenerate", "sordid", "sinister",
      "horrible", "foul", "nasty", "lousy", "obscene", "bawdy", "profane", "wishy-washy", "namby-pamby",
      "wimpy", "wimpish", "shoddy", "puny", "spineless", "nerveless", "adynamic", "asthenic", "impotent",
      "enfeeble", "debilitate", "debilitated", "sap", "enervate", "enervated", "feeble", "dastard", "dastardly",
      "craven", "poltroon", "pusillanimous",
      "paltry", "meager", "scant", "teensy", "petite", "minuscule", "microscopic", "pocket", "slender",
      "frail", "flimsy", "decrepit", "diminutive", "infinitesimal",
      "mortal", "immortal", "yolo", "fomo", "tbh", "imo",
      "express", "expresses", "expressed", "expressing", "state", "states", "stated", "stating",
      "mention", "mentions", "mentioned", "note", "notes", "noted", "noting", "describe", "describes", "described",
      "clarify", "clarifies", "clarified", "frame", "frames", "framed", "reflect", "reflects", "reflected",
      "convey", "conveys", "conveyed",
      "league", "pace", "club", "troupe", "biz", "hon", "seance", "townhall", "fellowship",
      "comradeship", "guild", "lodge", "gild", "parliamentary", "conspire",
      "human", "artificial", "latent", "sparse", "dense", "linear", "nonlinear", "discrete", "continuous", "stationary",
      "finite", "infinite", "global", "local", "robust", "emergent", "underlying", "fundamental",
      "irl", "gail", "ppo", "trpo", "ddpg", "td3", "sac", "dqn", "a2c", "a3c", "ucb", "her",
      "cql", "dhar", "rl2", "d4rl", "marl", "maddpg", "mdp", "pomdp",
      "minus", "plus", "equals", "versus", "vla", "academy", "conservatory", "seminary", "monastery", "convent", "abbey",
      "invariant", "boiling", "socrates", "plato", "aristotle", "sheldon", "allah",
      "fermi", "tisagenlecleucel", "axicabtagene", "modify", "fulfill", "fulfil", "assess", "pitch-black",
      "atrium", "courtyard", "motel", "porch", "patio", "bedroom", "backyard", "vestibule", "foyer"
    ]);
    const validCandidates = candidates.filter(c => {
      if (!c || typeof c.lbl !== "string" || ((c.flags || 0) & 64) !== 0) return false;
      const clean = c.lbl.toLowerCase().trim();
      if (clean.length <= 2 || /^\d+(?:\.\d+)?$/.test(clean) || stopwords.has(clean)) return false;
      if (clean.split(/[\s_-]+/).some(part => stopwords.has(part))) return false;
      return NaturalLanguageSynthesizer._isValidNominalConcept(clean);
    });

    if (validCandidates.length === 0) {
      for (const c of candidates) {
        if (c.sdr) SDR.release(c.sdr);
      }
      return;
    }

    // SIMD Contextual Information Gain & Orthogonality Evaluation
    const evaluated = [];
    const ctxWords = this.contextSDR ? this.contextSDR.b : null;

    for (const cand of validCandidates) {
      let jaccard = 0.0;
      if (ctxWords) {
        const vP = Bitwise.vectorPopcounts256(cand.sdr.b, 0, ctxWords, 0);
        const overlap = vP.intersect;
        const union = vP.union;
        jaccard = union > 0 ? (overlap / union) : 0.0;
      }
      
      // Information Gain = Novelty * Orthogonality to prior context
      const orthogonality = 1.0 - jaccard;
      const infoGain = cand.novelty * 0.6 + orthogonality * 0.4;

      evaluated.push({
        ...cand,
        jaccard,
        orthogonality,
        infoGain
      });
    }

    evaluated.sort((a, b) => b.infoGain - a.infoGain);
    const dominant = evaluated[0];

    // Single consolidated high-value diagnostic log
    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Contextual Novelty Cloud: [${dominant.lbl}] (Peak Novelty: ${dominant.novelty.toFixed(2)}, Info Gain: ${dominant.infoGain.toFixed(2)}, Cloud: ${evaluated.length} terms) -> Sparked Epistemic Exploration.`
    });

    // Drive Downstream Epistemic Learning:
    // 1. Submit to GlobalWorkspaceOrchestrator
    const agent = (typeof window !== "undefined" && window.Octopus) ? window.Octopus : null;
    if (agent?.globalWorkspace && typeof agent.globalWorkspace.submitCandidate === "function") {
      agent.globalWorkspace.submitCandidate("NoveltyExploration", {
        type: "NOVELTY_SPIKE",
        concept: dominant.lbl,
        infoGain: dominant.infoGain,
        novelty: dominant.novelty,
        sdr: dominant.sdr
      }, dominant.infoGain * 0.95);
    }

    // 2. Prime Curiosity in GoalManager or Agent Core
    if (agent?.goalManager && typeof agent.goalManager.addGoal === "function" && dominant.infoGain > 0.70) {
      const driveController = agent.operationalDriveController;
      if (typeof driveController?.apply === "function") {
        driveController.apply("WORKING_MEMORY_NOVELTY_CURIOSITY_PULSE");
      } else {
        // Preserve the plain-agent fallback, including its legacy falsy 0.5 base.
        agent.curiosity = Math.min(1.0, (agent.curiosity || 0.5) + 0.1);
      }
      const goalImperative = NaturalLanguageSynthesizer.synthesizeGoalImperative(
        dominant.lbl,
        agent,
        this._noveltyCycleIdx++
      );
      agent.goalManager.addGoal(goalImperative, 0.72);
    }

    // Clean up temporary candidate SDRs
    for (const c of candidates) {
      if (c.sdr) SDR.release(c.sdr);
    }
  }

  trackSequence(node) {
    this.contextWindow.push(node);
    if (this.contextWindow.length > 12) {
      this.contextWindow.shift();
    }
  }
}
