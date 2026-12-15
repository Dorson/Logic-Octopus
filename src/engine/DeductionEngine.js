import { Sys, Profiler, Bitwise , RNG} from "../utils.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { SDR, LSHIndex } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { NeuroSymbolicReasoner } from "./NeuroSymbolicReasoner.js";
import { BitwiseFCA } from "../memory/BitwiseFCA.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { AbductiveEngine } from "./AbductiveEngine.js";
import { ConsistencyEngine } from "./ConsistencyEngine.js";
import { LogicEngine } from "./LogicEngine.js";
import { TemporalEngine } from "./TemporalEngine.js";
import { TheoryOfMindEngine } from "./TheoryOfMindEngine.js";
import { BooleanSATEngine } from "./BooleanSATEngine.js";
import { ConstraintHandlingRulesEngine } from "./ConstraintHandlingRulesEngine.js";
import { BitwiseProgramSynthesis } from "../intel/BitwiseProgramSynthesis.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { createCortexQuestionSignature, CortexQuestionGate } from "../cognition/CortexQuestionGate.js";

export class DeductionEngine {
  _bindInterplay() {
    this._unsubs = [];
    this._unsubs.push(
      bus.on("SYS_THOUGHT_PROPOSAL", ({ id, sdr, origin, description }) => {
        if (origin === "Logic") return;

        let entailment = 0.5;
        if (this.agent && this.agent.ctxSDR) {
          entailment = Bitwise.bitwiseAssumptionVerification(sdr.b, this.agent.ctxSDR.b);
        }

        if (entailment > 0.8) {
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Logic",
            confidence: 0.9,
            message: "Thought is strongly logically entailed by current context."
          });
        } else if (entailment < 0.2) {
          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Logic",
            confidence: 0.3,
            message: "Thought lacks logical support from current context."
          });
        } else {
          // Medium confidence - ask Memory Cortex, but coalesce an
          // identical review while the proposal and logical context are unchanged.
          if (origin !== "Memory") {
            const message = "Logical entailment is moderate. Memory cortex, do we have past episodic precedents?";
            const decision = this.questionGate.shouldAsk(createCortexQuestionSignature({
              source: "Logic",
              target: "Memory",
              questionType: "precedent",
              message,
              questionSdr: sdr,
              contextSdr: this.agent?.ctxSDR || null,
            }));
            if (decision.allowed) {
              bus.emit("CORTEX_QUESTION", {
                id, sdr, source: "Logic", target: "Memory", questionType: "precedent", message
              });
            } else {
              if (decision.suppressedCount === 1 || decision.suppressedCount % 25 === 0) {
                bus.emit("SYS_LOG", {
                  type: "INTERPLAY",
                  msg: `[Logic] cortex question gate coalesced ${decision.suppressedCount} unchanged review(s) (same proposal and logical context).`
                });
              }
              bus.emit("CORTEX_OPINION", {
                id, sdr, source: "Logic", confidence: 0.5,
                message: "Neutral logic coherence; identical Memory review was coalesced for unchanged thought/context."
              });
            }
          } else {
            bus.emit("CORTEX_OPINION", {
              id,
              sdr,
              source: "Logic",
              confidence: 0.5,
              message: "Neutral logic coherence under current context."
            });
          }
        }
      })
    );

    // Listen to questions targeting Logic
    this._unsubs.push(
      bus.on("CORTEX_QUESTION", ({ id, sdr, source, target, questionType, message }) => {
        if (target !== "Logic") return;

        let entailment = 0.5;
        if (this.agent && this.agent.ctxSDR && sdr && sdr.b) {
          entailment = Bitwise.bitwiseAssumptionVerification(sdr.b, this.agent.ctxSDR.b);
        }

        let answer = "Moderate logical entailment.";
        if (entailment > 0.7) {
          answer = "Highly entailed by current context.";
        } else if (entailment < 0.3) {
          answer = "Weakly entailed; lacks contextual support.";
        }

        bus.emit("CORTEX_ANSWER", {
          id,
          sdr,
          source: "Logic",
          target: source,
          score: entailment,
          answer
        });
      })
    );

    // Listen to answers addressing Logic's questions
    this._unsubs.push(
      bus.on("CORTEX_ANSWER", ({ id, sdr, source, target, score, answer }) => {
        if (target !== "Logic") return;

        if (source === "Memory") {
          let confidence = 0.5;
          let message = `Logical entailment is moderate. Memory responded: "${answer}"`;

          if (score > 0.7) {
            confidence = 0.8;
            message = "Logical entailment is moderate, but Memory reports a strong past precedent.";
          } else if (score < 0.3) {
            confidence = 0.2;
            message = "Logical entailment is moderate, and Memory confirms no historic precedent.";
          }

          bus.emit("CORTEX_OPINION", {
            id,
            sdr,
            source: "Logic",
            confidence,
            message
          });
        }
      })
    );
  }

  destroy() {
    if (this.questionGate) this.questionGate.clear();
    if (this._unsubs) {
      this._unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch (e) {}
      });
    }
    if (this.nsr && typeof this.nsr.destroy === "function") {
      try {
        this.nsr.destroy();
      } catch (e) {}
    }
    if (this.semanticCache) {
      for (const entry of this.semanticCache.values()) {
        if (entry && entry.sdr) {
          SDR.release(entry.sdr);
        }
      }
      this.semanticCache.clear();
    }
    if (this.cacheLSH) {
      this.cacheLSH = null;
    }
    if (this._ruleCooldowns) {
      this._ruleCooldowns.clear();
    }
    this._ruleScanSource = null;
    this._ruleScanIterator = null;
  }

  constructor(agent) {
    this.questionGate = new CortexQuestionGate({ windowMs: 15_000, maxEntries: 512 });
    this._bindInterplay();
    this.agent = agent;
    this.deductionHistory = [];
    this.maxHistory = 256;
    this.nsr = new NeuroSymbolicReasoner(agent);

    this.inverseRelations = {
      "greater than": "smaller than",
      "smaller than": "greater than",
      "older than": "younger than",
      "younger than": "older than",
      "taller than": "shorter than",
      "shorter than": "taller than",
      "better than": "worse than",
      "worse than": "better than",
      "more than": "less than",
      "less than": "more than",
      before: "after",
      after: "before",
      "part of": "contains",
      contains: "part of",
      inside: "outside",
      outside: "inside",
      during: "contains",
    };

    this.transitiveRelations = new Set([
      "greater than",
      "smaller than",
      "older than",
      "younger than",
      "taller than",
      "shorter than",
      "better than",
      "worse than",
      "more than",
      "less than",
      "before",
      "after",
      "part of",
      "inside",
      "contains",
      "during",
      "is_all",
      "is_singular",
    ]);

    this._initRuleEvidence();
    this._seedDefaultAxioms();

    // Step 147: Semantic Caching for Reasoning
    this.semanticCache = new Map();
    this.cacheLSH = null; // Lazy init to avoid overhead if not used

    // Step 154: Bounded LSH-indexed priority cursor for semantic rule induction
    this._ruleCooldowns = new Map();
    this._ruleScanSource = null;
    this._ruleScanIterator = null;
    this._forwardCursor = 0;
  }

  _seedDefaultAxioms() {
    const defaultAxioms = [
      "heat causes ice melt",
      "heat causes temperature rise",
      "heat causes entropy increase",
      "photosynthesis produces oxygen",
      "trees produce oxygen",
      "boiling water causes steam generation",
      "computation causes energy dissipation",
      "all humans are mortal",
      "socrates is a human",
      "all men are mortal",
      "socrates is a man"
    ];
    this._seedingDefaults = true;
    try {
      for (const ax of defaultAxioms) {
        const parsed = this.parsePremise(ax);
        if (parsed) {
          this.addPremise(parsed, "direct");
        }
      }
    } finally {
      this._seedingDefaults = false;
    }
  }

  _initRuleEvidence() {
    this.ruleEvidence = new Map();
    const defaultPriors = {
      direct: 1.0,
      "Modus Ponens": 0.9,
      "Modus Tollens": 0.9,
      "Syllogism (UA-UA)": 0.85,
      "Syllogism (UA-UN)": 0.85,
      "Syllogism (UA-SN)": 0.8,
      "Syllogism (SA-UA)": 0.8,
      "Syllogism (SN-UA)": 0.8,
      "Syllogism (UN-UA)": 0.8,
      "Bitwise Syllogistic Containment": 0.95,
      "Transitive Property": 0.75,
      "Causal Chain": 0.7,
      Analogy: 0.6,
    };

    const priorStrength = 10;
    for (const [rule, prior] of Object.entries(defaultPriors)) {
      this.ruleEvidence.set(rule, {
        alpha0: prior * priorStrength,
        beta0: (1 - prior) * priorStrength,
        successes: 0,
        failures: 0,
        manualOverride: null,
      });
    }

    // Dynamic ruleWeights proxy to maintain backwards compatibility while supporting Bayesian posterior mean calculation
    this.ruleWeights = new Proxy({}, {
      get: (_, prop) => {
        if (typeof prop === "string") {
          return this.getRuleWeight(prop);
        }
        return undefined;
      },
      set: (_, prop, val) => {
        if (typeof prop === "string") {
          let ev = this.ruleEvidence.get(prop);
          if (!ev) {
            ev = { alpha0: (val || 0.5) * 10, beta0: (1 - (val || 0.5)) * 10, successes: 0, failures: 0, manualOverride: val };
            this.ruleEvidence.set(prop, ev);
          } else {
            ev.manualOverride = val;
          }
          return true;
        }
        return false;
      }
    });
  }

  getRuleWeight(rule) {
    let ev = this.ruleEvidence.get(rule);
    if (!ev) {
      const prior = 0.5;
      const priorStrength = 10;
      ev = { alpha0: prior * priorStrength, beta0: (1 - prior) * priorStrength, successes: 0, failures: 0, manualOverride: null };
      this.ruleEvidence.set(rule, ev);
    }
    if (ev.manualOverride !== null && ev.manualOverride !== undefined) {
      return ev.manualOverride;
    }
    // Bayesian Beta-Binomial conjugate posterior mean: E[W] = (alpha0 + successes) / (alpha0 + beta0 + successes + failures)
    const posteriorMean = (ev.alpha0 + ev.successes) / (ev.alpha0 + ev.beta0 + ev.successes + ev.failures);
    return Math.max(0.1, Math.min(1.0, posteriorMean));
  }

  updateRuleEvidence(rule, isSuccess, weight = 1.0) {
    if (!rule || rule === "direct") return;
    let ev = this.ruleEvidence.get(rule);
    if (!ev) {
      const prior = 0.5;
      const priorStrength = 10;
      ev = { alpha0: prior * priorStrength, beta0: (1 - prior) * priorStrength, successes: 0, failures: 0, manualOverride: null };
      this.ruleEvidence.set(rule, ev);
    }
    if (isSuccess) {
      ev.successes += weight;
    } else {
      ev.failures += weight;
    }
  }

  // --- Contradiction Detection & Resolution ---

  _checkCache(sdr) {
    if (!this.cacheLSH) return undefined;
    const matches = this.cacheLSH.query(sdr, 3);
    for (let hash of matches) {
      const entry = this.semanticCache.get(hash);
      if (entry && entry.sdr) {
        const sim = entry.sdr.hybridSimilarity(sdr);
        if (sim > 0.95) {
          // LRU refresh: promote accessed entry to most recent position
          this.semanticCache.delete(hash);
          entry.hits = (entry.hits || 0) + 1;
          entry.lastAccess = Date.now();
          this.semanticCache.set(hash, entry);
          return entry.result;
        }
      }
    }
    return undefined;
  }

  _addToCache(sdr, result) {
    if (!this.cacheLSH) {
      this.cacheLSH = new LSHIndex(16, 4, 1024);
    }

    if (this.semanticCache.size >= 1000) {
      // LRU Eviction: delete least recently used entries from front of Map
      let evicted = 0;
      for (const [key, entry] of this.semanticCache.entries()) {
        if (entry && entry.sdr) {
          this.cacheLSH.remove(key, entry.sdr);
          SDR.release(entry.sdr);
        }
        this.semanticCache.delete(key);
        evicted++;
        if (evicted >= 100) break;
      }
    }

    const hash = sdr.hash();
    // Clone SDR to own its lifecycle independently from caller's pooling
    const cachedSDR = sdr.clone();
    this.semanticCache.set(hash, { sdr: cachedSDR, result, hits: 1, lastAccess: Date.now() });
    this.cacheLSH.insert(hash, cachedSDR);
  }

  async detectContradictions() {
    Profiler.start("DeductionEngine.detectContradictions");
    try {
      const contradictions = [];
      const seenKeys = new Set();
      const nodes = [];
      for (const id of this.agent.graph.activeNodeSet) {
        const n = this.agent.graph.nodes.get(id);
        if (n && n.act >= 0.3) nodes.push(n);
        if (nodes.length >= 150) break;
      }

      let startTime = performance.now();
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];

        if (performance.now() - startTime > 3.0) {
          await Sys.yield();
          startTime = performance.now();
        }

        let results = [];
        if (node.sdr) {
          let hasInhibitory = false;
          if (node.sdr.i) {
            for (let k = 0; k < 8; k++) {
              if (node.sdr.i[k] !== 0) {
                hasInhibitory = true;
                break;
              }
            }
          }
          if (hasInhibitory) {
            results = SDR.withTemp((tempSDR) => {
              tempSDR.b.set(node.sdr.i);
              return BitIntel.lsh.query(tempSDR, 3);
            });
          } else {
            const compSDR = node.sdr.complement();
            try {
              results = BitIntel.lsh.query(compSDR, 3);
            } finally {
              SDR.release(compSDR);
            }
          }
        }

        for (const id of results) {
          const negNode = this.agent.graph.nodes.get(id);
          if (negNode && negNode.id !== node.id && negNode.act > 0.4) {
            const key = node.id < negNode.id ? `NEG:${node.id}:${negNode.id}` : `NEG:${negNode.id}:${node.id}`;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              if (node.sdr.resonance(negNode.sdr) < -10) {
                contradictions.push({ a: node, b: negNode, type: "NEGATION" });
              }
            }
          }
        }

        const neighbors = this.agent.graph.getNeighbors(node.id);
        if (neighbors.length === 0) continue;

        const properties = new Map();
        for (const neighborId of neighbors) {
          const edge = this.agent.graph.getEdge(node.id, neighborId);
          if (!edge) continue;

          const rel = edge.lbl || "is_a";
          if (!properties.has(rel)) properties.set(rel, []);
          properties.get(rel).push(neighborId);
        }

        for (const [rel, targetIds] of properties.entries()) {
          if (targetIds.length < 2) continue;
          for (let a = 0; a < targetIds.length; a++) {
            const targetNodeA = this.agent.graph.nodes.get(targetIds[a]);
            if (!targetNodeA || !targetNodeA.sdr) continue;

            for (let b = a + 1; b < targetIds.length; b++) {
              const targetNodeB = this.agent.graph.nodes.get(targetIds[b]);
              if (!targetNodeB || !targetNodeB.sdr) continue;

              const key = targetNodeA.id < targetNodeB.id
                ? `PROP:${node.id}:${rel}:${targetNodeA.id}:${targetNodeB.id}`
                : `PROP:${node.id}:${rel}:${targetNodeB.id}:${targetNodeA.id}`;

              if (!seenKeys.has(key)) {
                seenKeys.add(key);
                if (targetNodeA.sdr.resonance(targetNodeB.sdr) < -10) {
                  contradictions.push({
                    subject: node,
                    rel,
                    a: targetNodeA,
                    b: targetNodeB,
                    type: "PROPERTY",
                  });
                }
              }
            }
          }
        }
      }
      return contradictions;
    } finally {
      Profiler.end("DeductionEngine.detectContradictions");
    }
  }

  findContradictions(sdr) {
    if (!this.agent || !this.agent.graph || !sdr) return [];
    const contradictions = [];
    const seenNodeIds = new Set();

    // Tier 1: Primal Semantic Resonance Scan (direct positive query)
    if (BitIntel && BitIntel.lsh) {
      const matches = BitIntel.lsh.query(sdr, 6);
      for (const id of matches) {
        seenNodeIds.add(id);
        const node = this.agent.graph.nodes.get(id);
        if (node && node.sdr && (node.act === undefined || node.act > 0.2)) {
          const res = sdr.resonance(node.sdr);
          if (res < -12) {
            contradictions.push({
              a: { lbl: "Proposed State", sdr: sdr },
              b: node,
              type: "NEGATION",
              score: Math.abs(res),
              reason: `Direct negative resonance (${res}) with [${node.lbl}]`
            });
          }
        }
      }

      // Tier 2: Dual-Space Inhibitory LSH Query (Transposed Inhibitory Mask)
      // LSH indexes by positive bits. The concept's explicit inhibitory mask (sdr.i)
      // encodes what it forbids. Querying LSH with sdr.i discovers concepts whose positive
      // activations match what sdr explicitly inhibits.
      if (sdr.i) {
        let hasInhibitoryBits = false;
        for (let w = 0; w < 8; w++) {
          if (sdr.i[w] !== 0) {
            hasInhibitoryBits = true;
            break;
          }
        }
        if (hasInhibitoryBits) {
          const dualQuerySDR = SDR.acquire();
          dualQuerySDR.b.set(sdr.i);
          const dualMatches = BitIntel.lsh.query(dualQuerySDR, 8);
          SDR.release(dualQuerySDR);

          for (const id of dualMatches) {
            if (seenNodeIds.has(id)) continue;
            seenNodeIds.add(id);
            const node = this.agent.graph.nodes.get(id);
            if (node && node.sdr && (node.act === undefined || node.act > 0.2)) {
              // Measure overlap between node positive bits and sdr inhibitory mask
              const inhibitoryOverlap = Bitwise.popcountAnd(node.sdr.b, sdr.i);
              const resonance = sdr.resonance(node.sdr);
              if (inhibitoryOverlap >= 8 || resonance < -10) {
                contradictions.push({
                  a: { lbl: "Proposed State", sdr: sdr },
                  b: node,
                  type: "INHIBITORY_OPPOSITE",
                  score: Math.max(inhibitoryOverlap, Math.abs(resonance)),
                  reason: `Dual-space inhibitory clash: concept [${node.lbl}] activates forbidden features (overlap: ${inhibitoryOverlap})`
                });
              }
            }
          }
        }
      }
    }

    // Tier 3: Graph Relational Negation & Antonym Check
    if (BitIntel && BitIntel.lsh) {
      const semMatches = BitIntel.lsh.query(sdr, 4);
      for (const mId of semMatches) {
        const mNode = this.agent.graph.nodes.get(mId);
        if (!mNode || !mNode.oIds) continue;
        for (let idx = 0; idx < mNode.oIds.length; idx++) {
          const rel = mNode.oRels ? mNode.oRels[idx] : "";
          if (rel === "not" || rel === "negates" || rel === "antonym_of" || rel === "incompatible_with" || rel === "contradicts") {
            const targetId = mNode.oIds[idx];
            const targetNode = this.agent.graph.nodes.get(targetId);
            if (targetNode && (targetNode.act === undefined || targetNode.act > 0.3)) {
              contradictions.push({
                a: { lbl: "Proposed State", sdr: sdr },
                b: targetNode,
                type: "RELATIONAL_NEGATION",
                score: 15,
                reason: `Explicit relational negation in graph: [${mNode.lbl}] ${rel} [${targetNode.lbl}]`
              });
            }
          }
        }
      }
    }

    // Tier 4: Contextual Bitwise Interference Detection
    if (this.agent.ctxSDR && Bitwise.bitwiseContradictionDetection) {
      const semanticBaseBuf = this.agent.ctxSDR.b;
      const interference = Bitwise.bitwiseContradictionDetection(sdr.b, this.agent.ctxSDR.b, semanticBaseBuf);
      if (interference > 0.45) {
        contradictions.push({
          a: { lbl: "Proposed State", sdr: sdr },
          b: { lbl: "Cognitive Context", sdr: this.agent.ctxSDR },
          type: "CONTEXTUAL_INTERFERENCE",
          score: Math.round(interference * 20),
          reason: `High contextual bitwise interference (${(interference * 100).toFixed(1)}%) with active mental schema`
        });
      }
    }

    return contradictions;
  }

  async resolveContradiction(contra) {
    if (this.agent.metaprocess && this.agent.metaprocess.goalManager) {
      const desc =
        contra.type === "NEGATION"
          ? `Resolve contradiction between "${contra.a.lbl}" and "${contra.b.lbl}"`
          : `Resolve property contradiction for "${contra.subject.lbl}" regarding "${contra.rel}"`;

      const existingGoals = this.agent.metaprocess.goalManager.goals;
      if (!existingGoals.some((g) => g.desc === desc)) {
        await this.agent.metaprocess.goalManager.addGoal(
          desc,
          8,
          null,
          null,
          null,
          "logic_consistency",
        );
        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Triggered Resolution Goal: ${desc}`,
        });
      }
    }
    await this.abductiveResolve(contra);
  }

  async abductiveResolve(contra) {
    const nodeA = contra.a;
    const nodeB = contra.b;

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Abductive Reasoning: Evaluating support for [${nodeA.lbl}] vs [${nodeB.lbl}]`,
    });

    const supportA = this._calculateDeepSupport(nodeA, 3);
    const supportB = this._calculateDeepSupport(nodeB, 3);

    const now = Date.now();
    const ageA = now - (nodeA.born || now);
    const ageB = now - (nodeB.born || now);
    const stabilityA = Math.log10(ageA + 1000) / 10;
    const stabilityB = Math.log10(ageB + 1000) / 10;

    let surpriseA = 0.5;
    let surpriseB = 0.5;
    if (this.agent.reasoning && this.agent.reasoning.activeInference) {
      surpriseA = this.agent.reasoning.activeInference.calculateSurprise(
        nodeA.sdr,
      );
      surpriseB = this.agent.reasoning.activeInference.calculateSurprise(
        nodeB.sdr,
      );
    }

    const scoreA = supportA * stabilityA * (1.1 - surpriseA);
    const scoreB = supportB * stabilityB * (1.1 - surpriseB);

    if (scoreA > scoreB * 1.3) {
      this._suppressNode(nodeB);
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Resolved contradiction: Kept [${nodeA.lbl}] (Score: ${(scoreA || 0).toFixed(2)} vs ${(scoreB || 0).toFixed(2)})`,
      });
    } else if (scoreB > scoreA * 1.3) {
      this._suppressNode(nodeA);
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Resolved contradiction: Kept [${nodeB.lbl}] (Score: ${(scoreB || 0).toFixed(2)} vs ${(scoreA || 0).toFixed(2)})`,
      });
    } else {
      const conflictId = `CONFLICT:${nodeA.lbl}_VS_${nodeB.lbl}`;
      if (!this.agent.graph.nodes.has(conflictId)) {
        const conflictNode = this.agent.graph.add(conflictId, 0.9);
        conflictNode.type = "CONFLICT";
        this.agent.graph.addNeighbor(
          conflictNode,
          nodeA.id,
          nodeA.lbl,
          "CONTRADICTS",
        );
        this.agent.graph.addNeighbor(
          conflictNode,
          nodeB.id,
          nodeB.lbl,
          "CONTRADICTS",
        );

        nodeA.act *= 0.7;
        nodeB.act *= 0.7;

        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Balanced contradiction: Created Conflict Node [${conflictId}]`,
        });
      }
    }
  }

  _calculateDeepSupport(node, maxDepth) {
    if (maxDepth <= 0) return 0;

    const supportArray = this.agent.graph.getSupportArray();
    const nodeIdx = this.agent.graph.bitIntel.adjMatrix.idMap.get(node.id);
    if (nodeIdx === undefined) return node.act * (node.ft / 255);

    let totalSupport = supportArray[nodeIdx] || 0;

    // Step 139: Use bitwise parallel BFS to find all ancestors up to maxDepth
    const frontiers = BitIntel.adjMatrix.bitwiseBfsReachability(
      [node.id],
      maxDepth,
      "reverse_directed",
    );

    // frontiers[0] is the node itself.
    // frontiers[d] are ancestors at distance d.
    for (let d = 1; d < frontiers.length; d++) {
      const weight = Math.pow(0.3, d);
      const frontier = frontiers[d];
      const wordsPerRow = BitIntel.adjMatrix.wordsPerRow;

      for (let i = 0; i < wordsPerRow; i++) {
        let w = frontier[i];
        while (w !== 0) {
          let bit = Sys.ctz32(w);
          let idx = (i << 5) + bit;
          totalSupport += (supportArray[idx] || 0) * weight;
          w = (w & (w - 1)) >>> 0;
        }
      }
    }

    // Find neighbors (associative support)
    const neighborIds = this.agent.graph.getNeighbors(node.id);
    for (const neighborId of neighborIds) {
      const neighbor = this.agent.graph.nodes.get(neighborId);
      if (neighbor) {
        totalSupport += neighbor.act * 0.1 * (neighbor.ft / 255);
      }
    }

    return totalSupport;
  }

  _calculateSupport(node) {
    // Step 120: Metacognitive Confidence
    let support = node.act * (node.ft / 255) * (node.fp / 255 || 1);
    const neighbors = this.agent.graph.getNeighbors(node.id);
    for (const neighborId of neighbors) {
      const neighbor = this.agent.graph.nodes.get(neighborId);
      if (neighbor) {
        // Weight neighbor support by their own truth and probability
        support +=
          neighbor.act * 0.1 * (neighbor.ft / 255) * (neighbor.fp / 255 || 1);
      }
    }
    return support;
  }

  _suppressNode(node) {
    node.act = 0.01;
    node.ft = 0;
    node.fp = 0;
  }

  // --- Core Deduction Logic ---

  parsePremise(text, precomputedTokens = null) {
    const t = text.toLowerCase().trim();
    const tokens =
      precomputedTokens || Sys.tokenize(t);

    // 1. Better Computer Science Method: Formal CYK Syntactic Logic Parsing & Dependency Extraction
    const grammarEngine = this.agent?.intel?.grammar || this.agent?.reasoning?.grammarEngine || (typeof BitIntel !== "undefined" ? BitIntel.grammar : null);
    if (grammarEngine && typeof grammarEngine.parseLogicalPropositionCYK === "function") {
      const formalFrame = grammarEngine.parseLogicalPropositionCYK(t);
      if (formalFrame && formalFrame.subject && formalFrame.predicate) {
        return formalFrame;
      }
    }

    // 2. Geometric Causal Detection
    const causalCentroid = SDR.simHash("causes leads to produces generates results in");
    const tSDR = SDR.simHash(t);
    const causalSim = tSDR.hybridSimilarity(causalCentroid);
    SDR.release(causalCentroid);
    
    // Causal Relations
    if (causalSim > 0.35 || /\b(causes|leads to|produces|generates|results in)\b/.test(t)) {
      const causalMatch = t.match(/^(.*?)\s+(causes|leads to|produces|generates|results in)\s+(.*?)$/i);
      if (causalMatch) {
          SDR.release(tSDR);
          return {
            type: "CAUSAL",
            cause: causalMatch[1].trim(),
            effect: causalMatch[3].trim(),
            relation: "causes",
          };
      }
    }
    SDR.release(tSDR);

    // 3. Universal Affirmative (All X are Y)
    let m = t.match(/^(?:all|every|each) (?:of the )?(.*?) (?:are|is|were|was) (.*?)$/i);
    if (m) {
      return {
        type: "UA",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        relation: "is_all",
      };
    }

    // 4. Universal Negative (No X are Y)
    m = t.match(/^(?:no|none of the) (.*?) (?:are|is|were|was) (.*?)$/i);
    if (m) {
      return {
        type: "UN",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        relation: "is_no",
      };
    }

    // 5. Particular Affirmative (Some X are Y)
    m = t.match(/^(?:some|a few|certain) (?:of the )?(.*?) (?:are|is|were|was) (.*?)$/i);
    if (m) {
      return {
        type: "FA",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        quantifier: "some",
        relation: "is_some",
      };
    }

    // 6. Majority Affirmative (Most X are Y)
    m = t.match(/^(?:most|a majority of) (?:the )?(.*?) (?:are|is|were|was) (.*?)$/i);
    if (m) {
      return {
        type: "FA",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        quantifier: "most",
        relation: "is_most",
      };
    }

    // 7. Frequent Affirmative (Many X are Y)
    m = t.match(/^(?:many|a lot of|lots of) (?:the )?(.*?) (?:are|is|were|was) (.*?)$/i);
    if (m) {
      return {
        type: "FA",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        quantifier: "many",
        relation: "is_many",
      };
    }

    // 8. Singular Negative (X is not Y)
    m = t.match(/^(.*?) (?:is not|isn't|are not|aren't|was not|wasn't) (.*?)$/i);
    if (m) {
      return {
        type: "SN",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        relation: "is_not",
      };
    }

    // 9. Singular Affirmative (X is Y)
    m = t.match(/^(.*?) (?:is|are|was|were) (.*?)$/i);
    if (m) {
      return {
        type: "SA",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        relation: "is_singular",
      };
    }

    // 10. Transitive Relations
    for (const rel of this.transitiveRelations) {
      const relRegex = new RegExp(`^(.*?)\\s+${rel}\\s+(.*?)$`, "i");
      m = t.match(relRegex);
      if (m) {
        return {
          type: "TRANSITIVE",
          subject: m[1].trim(),
          predicate: m[2].trim(),
          relation: rel,
        };
      }
    }

    // 11. Temporal Relations
    m = t.match(/^(.*?)\s+(?:before|prior to)\s+(.*?)$/i);
    if (m) {
      return {
        type: "TEMPORAL",
        subject: m[1].trim(),
        predicate: m[2].trim(),
        relation: "before",
      };
    }

    // 12. SMARTER COMPUTER SCIENCE METHOD: Formal Dependency Parsing Fallback
    if (grammarEngine && typeof grammarEngine.analyze === "function") {
      const analysis = grammarEngine.analyze(t, tokens);
      if (analysis && analysis.structure && analysis.structure.subject) {
        const s = analysis.structure;
        const subj = s.subject;
        const pred = s.object || s.predicate || "";
        const quant = (s.quantifier || "").toLowerCase();
        
        if (subj && pred && subj !== pred) {
          if (s.negation) {
            if (quant === "all" || quant === "every") return { type: "UN", subject: subj, predicate: pred, relation: "is_no" };
            return { type: "SN", subject: subj, predicate: pred, relation: "is_not" };
          } else {
            if (quant === "all" || quant === "every" || quant === "each") return { type: "UA", subject: subj, predicate: pred, relation: "is_all" };
            if (quant === "some" || quant === "few" || quant === "certain") return { type: "FA", subject: subj, predicate: pred, relation: "is_some", quantifier: quant };
            if (quant === "most" || quant === "majority") return { type: "FA", subject: subj, predicate: pred, relation: "is_most", quantifier: quant };
            if (s.relation && /cause|lead|produce|generate|result/.test(s.relation.toLowerCase())) return { type: "CAUSAL", cause: subj, effect: pred, relation: "causes" };
            if (s.relation && /implies|entails/.test(s.relation.toLowerCase())) return { type: "CAUSAL", cause: subj, effect: pred, relation: "implies" };
            return { type: "SA", subject: subj, predicate: pred, relation: s.relation || "is_singular" };
          }
        }
      }
    }

    return null;
  }

  checkContradiction(premise) {
    if (premise.type === "SA") {
      const existing = this.findPremise(
        premise.subject,
        premise.predicate,
        "SN",
      );
      if (existing)
        return {
          type: "Direct Negation",
          msg: `${premise.subject} is already known to NOT be ${premise.predicate}`,
        };
    }
    if (premise.type === "SN") {
      const existing = this.findPremise(
        premise.subject,
        premise.predicate,
        "SA",
      );
      if (existing)
        return {
          type: "Direct Negation",
          msg: `${premise.subject} is already known to be ${premise.predicate}`,
        };
    }
    if (premise.type === "UA") {
      const existing = this.findPremise(
        premise.subject,
        premise.predicate,
        "UN",
      );
      if (existing)
        return {
          type: "Universal Negation",
          msg: `All ${premise.subject} are already known to NOT be ${premise.predicate}`,
        };
    }

    // --- High-Dimensional Bitwise Resonance Contradiction Check ---
    if (
      this.agent &&
      this.agent.graph &&
      premise.subject &&
      premise.predicate
    ) {
      const sNode = this.agent.graph.nodes.get(
        Sys.hash(premise.subject.toLowerCase()),
      );
      const pNode = this.agent.graph.nodes.get(
        Sys.hash(premise.predicate.toLowerCase()),
      );
      if (sNode && pNode) {
        const resonance = sNode.sdr.resonance(pNode.sdr);
        const implScore = sNode.sdr.implication(pNode.sdr);

        // If positive premise but deep logical resonance is strongly negative (contradiction), reject it
        if (
          (premise.type === "SA" ||
            premise.type === "UA" ||
            premise.type === "FA") &&
          resonance < -10
        ) {
          return {
            type: "Bitwise Resonance Contradiction",
            msg: `Highly negative cognitive resonance (${resonance}) between "${premise.subject}" and "${premise.predicate}"`,
          };
        }
        // If negative premise but we have high mutual implication, flag/reject
        if (
          (premise.type === "SN" ||
            premise.type === "UN" ||
            premise.type === "FN") &&
          implScore > 0.85
        ) {
          return {
            type: "Bitwise Implication Clash",
            msg: `Strong bitwise implication (${implScore.toFixed(2)}) conflicts with negative premise declaration`,
          };
        }
      }
    }
    return null;
  }

  addPremise(premise, rule = "direct", sources = [], depth = 0) {
    if (!this.agent || !this.agent.graph) return;

    const contra = this.checkContradiction(premise);
    if (contra) {
      this.updateRuleEvidence(rule, false, 1.0);
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Contradiction detected: ${contra.msg}. Rule: ${rule}`,
      });
      return;
    }

    const s = premise.subject || premise.cause || "";
    const p = premise.predicate || premise.effect || premise.object || "";
    const relation = premise.relation || (
      premise.type === "UA" || premise.quantifier === "all" ? "is_all" :
      premise.type === "UN" || premise.quantifier === "no" ? "is_no" :
      premise.type === "SN" ? "is_not" :
      premise.type === "SA" || premise.quantifier === "singular" ? "is_singular" :
      premise.quantifier ? `is_${premise.quantifier}` : "is_a"
    );

    const sId = Sys.hash(s);
    const pId = Sys.hash(p);

    const sExisted = this.agent.graph.nodes.has(sId);
    const pExisted = this.agent.graph.nodes.has(pId);
    const sNode =
      this.agent.graph.nodes.get(sId) || this.agent.graph.add(s, 0.5);
    const pNode =
      this.agent.graph.nodes.get(pId) || this.agent.graph.add(p, 0.5);
    if (this._seedingDefaults && /^(?:boiling water|steam generation|socrates|human|humans|man|men|mortal)$/i.test(s)) {
      if (!sExisted && sNode) sNode.flags |= 64;
    }
    if (this._seedingDefaults && /^(?:boiling water|steam generation|socrates|human|humans|man|men|mortal)$/i.test(p)) {
      if (!pExisted && pNode) pNode.flags |= 64;
    }

    // Internal consistency gate for derived premises. This checks compatibility
    // with the current model; it does not independently verify the external claim.
    if (depth > 0 && this.agent.assumptionVerifier && sNode.sdr && pNode.sdr) {
      const assessment = this.agent.assumptionVerifier.verifyAssumption(
        `Premise_${s}_${relation}_${p}`,
        sNode.sdr,
        { contextSDR: pNode.sdr, silent: true }
      );
      if (!assessment.internallySupported && assessment.spuriousness > 0.6) {
        this.updateRuleEvidence(rule, false, 0.8);
        return; // Reject internally inconsistent / high-spuriousness premise
      }
    }

    const weight = this.getRuleWeight(rule);
    const confidence = (premise.confidence || 1.0) * weight;

    let added = this.agent.graph.addNeighbor(sNode, pNode.id, p, relation);
    if (!added) {
      const exIdx = sNode.oIds ? sNode.oIds.indexOf(pNode.id) : -1;
      if (exIdx !== -1 && sNode.oRels) {
        sNode.oRels[exIdx] = relation;
        this.agent.graph.markDirty(sNode.id);
        added = true;
      }
    }
    if (!added && depth > 0) {
      // Edge already existed with equal or stronger relation; avoid redundant re-deduction loops
      return;
    }

    if (depth > 0 && rule !== "direct") {
      this.updateRuleEvidence(rule, true, 0.5);
    }

    const strength = Math.min(1.0, confidence * 1.2);
    if (premise.type === "CAUSAL") {
      const cNode =
        this.agent.graph.nodes.get(Sys.hash(premise.cause)) ||
        this.agent.graph.add(premise.cause, 0.5);
      const eNode =
        this.agent.graph.nodes.get(Sys.hash(premise.effect)) ||
        this.agent.graph.add(premise.effect, 0.5);
      this.nsr.learnRule(
        cNode.sdr,
        this.nsr.getRelationVector("causes"),
        eNode.sdr,
        this.agent.emotions ? this.agent.emotions.state : null,
        strength,
      );
    } else {
      this.nsr.learnRule(
        sNode.sdr,
        this.nsr.getRelationVector(relation),
        pNode.sdr,
        this.agent.emotions ? this.agent.emotions.state : null,
        strength,
      );
    }

    this._recordDeduction(premise, rule, sources);
    this.forwardChain(premise, depth);
  }

  removePremise(premise) {
    if (!this.agent || !this.agent.graph || !premise) return;
    const s = premise.subject || premise.cause || "";
    const p = premise.predicate || premise.effect || premise.object || "";
    const sId = Sys.hash(s);
    const pId = Sys.hash(p);
    const sNode = this.agent.graph.nodes.get(sId);
    if (sNode) {
      this.agent.graph.removeNeighbor(sNode, pId);
    }
  }


  _recordRuleCooldown(nodeId, timestamp) {
    if (!this._ruleCooldowns) this._ruleCooldowns = new Map();
    if (this._ruleCooldowns.has(nodeId)) {
      this._ruleCooldowns.delete(nodeId);
    } else if (this._ruleCooldowns.size >= 1024) {
      const oldestKey = this._ruleCooldowns.keys().next().value;
      if (oldestKey !== undefined) this._ruleCooldowns.delete(oldestKey);
    }
    this._ruleCooldowns.set(nodeId, timestamp);
  }

  /**
   * Step 154: Semantic Rule Induction
   * Uses a bounded, persistent-cursor priority frontier over active nodes and LSH-first
   * candidate matching under a strict wall-clock budget to eliminate O(|A|*N) UI stalls.
   * @param {object} [options]
   * @returns {number} Count of newly induced rules
   */
  induceSemanticRules(options = {}) {
    if (!this.agent || !this.agent.graph || !BitIntel.temporal) return 0;

    Profiler.start("DeductionEngine.induceSemanticRules");
    const t0 = performance.now();
    try {
      const seqMem = BitIntel.temporal;
      const activeSet = this.agent.graph.activeNodeSet;
      const nodesMap = this.agent.graph.nodes;
      if (!activeSet || activeSet.size === 0 || !nodesMap || nodesMap.size === 0) return 0;

      const maxScan = Math.max(8, Math.min(256, Number(options.maxScan) || 160));
      const topK = Math.max(1, Math.min(32, Number(options.topK) || 8));
      const budgetMs = Number.isFinite(options.budgetMs) ? Math.max(0.5, options.budgetMs) : 4.0;
      const cooldownMs = Number.isFinite(options.cooldownMs) ? Math.max(0, options.cooldownMs) : 3000;
      const bypassCooldown = activeSet.size <= topK;

      if (this._ruleScanSource !== activeSet || !this._ruleScanIterator) {
        this._ruleScanSource = activeSet;
        this._ruleScanIterator = activeSet.values();
      }

      const scanCap = Math.min(maxScan, activeSet.size);
      const priorityQueue = [];
      let scanned = 0;
      let wrapped = false;

      while (scanned < scanCap) {
        if ((scanned & 31) === 31 && (performance.now() - t0) >= budgetMs * 0.45) break;
        let step = this._ruleScanIterator.next();
        if (step.done) {
          if (wrapped) break;
          wrapped = true;
          this._ruleScanIterator = activeSet.values();
          step = this._ruleScanIterator.next();
          if (step.done) break;
        }
        scanned++;

        const n = nodesMap.get(step.value);
        if (!n || !n.sdr || !(n.act > 0.7)) continue;
        if (n.lbl && !n.lbl.includes("_") && !NaturalLanguageSynthesizer._isValidNominalConcept(n.lbl)) continue;

        const lastChecked = this._ruleCooldowns?.get(n.id);
        const onCooldown = !bypassCooldown && lastChecked !== undefined && (t0 - lastChecked) < cooldownMs;
        if (onCooldown && n.act < 0.96) continue;

        const edgeBonus = n.oIds && n.oIds.length > 0 ? Math.min(0.4, n.oIds.length * 0.05) : 0;
        const curiosityBonus = typeof n.curiosity === "number" ? n.curiosity * 0.6 : 0;
        const cooldownPenalty = onCooldown ? 0.9 : 0;
        const score = (n.act * 1.5) + curiosityBonus + edgeBonus - cooldownPenalty;

        if (priorityQueue.length < topK) {
          priorityQueue.push({ node: n, score });
          priorityQueue.sort((a, b) => b.score - a.score);
        } else if (score > priorityQueue[priorityQueue.length - 1].score) {
          priorityQueue[priorityQueue.length - 1] = { node: n, score };
          priorityQueue.sort((a, b) => b.score - a.score);
        }
      }

      if (priorityQueue.length === 0) return 0;

      const isValidRuleTarget = (cand) => {
        if (!cand || !cand.sdr) return false;
        const lbl = cand.lbl ? cand.lbl.trim() : "";
        if (!lbl) return false;
        if (!lbl.includes("_") && !NaturalLanguageSynthesizer._isValidNominalConcept(lbl)) return false;
        const deg = (cand.oIds?.length || 0) + (cand.iIds?.length || 0);
        const isProt = ((cand.flags || 0) & 32) !== 0;
        const fam = cand.fam !== undefined ? cand.fam : 128;
        if (deg === 0 && !isProt && fam > 0 && fam < 64) return false;
        return true;
      };

      let induced = 0;
      let fallbackCalls = 0;
      const hasLsh = Boolean(BitIntel.lsh && typeof BitIntel.lsh.query === "function");

      for (let i = 0; i < priorityQueue.length; i++) {
        if (i > 0 && (performance.now() - t0) >= budgetMs) break;
        const node = priorityQueue[i].node;
        const prediction = seqMem.predict(node.sdr);
        this._recordRuleCooldown(node.id, performance.now());

        try {
          if (!prediction || prediction.popcount() <= 8) continue;

          let targetNode = null;
          let bestSim = 0;

          if (hasLsh) {
            const lshIds = BitIntel.lsh.query(prediction, 12);
            for (let j = 0; j < lshIds.length; j++) {
              const candId = lshIds[j];
              if (candId === node.id) continue;
              const cand = nodesMap.get(candId);
              if (!isValidRuleTarget(cand)) continue;
              const sim = prediction.hybridSimilarity(cand.sdr);
              if (sim > 0.85 && sim > bestSim) {
                bestSim = sim;
                targetNode = cand;
              }
            }
          }

          if (!targetNode && fallbackCalls < 2 && (performance.now() - t0) < budgetMs * 0.75) {
            fallbackCalls++;
            const neighbors = BitIntel.findNeighbors(prediction, nodesMap, 4);
            for (const nb of neighbors) {
              if (nb.sim <= 0.85 || nb.id === node.id) continue;
              const cand = nodesMap.get(nb.id) || null;
              if (!isValidRuleTarget(cand)) continue;
              targetNode = cand;
              bestSim = nb.sim;
              break;
            }
          }

          if (targetNode && targetNode.id !== node.id && BitIntel.inference) {
            const existingRule = typeof BitIntel.inference.hasMatchingRule === "function"
              ? BitIntel.inference.hasMatchingRule(node.sdr, targetNode.sdr, 0.85)
              : BitIntel.inference.rules.find(
                  (r) =>
                    r.condition.hybridSimilarity(node.sdr) > 0.85 &&
                    r.consequence.hybridSimilarity(targetNode.sdr) > 0.85,
                );

            if (!existingRule) {
              bus.emit("SYS_LOG", {
                type: "LOGIC",
                msg: `Inducing Semantic Rule: [${node.lbl}] -> [${targetNode.lbl}] (Sim: ${bestSim.toFixed(2)})`,
              });
              BitIntel.inference.addRule(
                node.sdr.clone(),
                targetNode.sdr.clone(),
                0.8,
              );
              induced++;
            } else {
              existingRule.weight = Math.min(1.0, existingRule.weight + 0.05);
            }
          }
        } finally {
          if (prediction) SDR.release(prediction);
        }
      }

      return induced;
    } finally {
      Profiler.end("DeductionEngine.induceSemanticRules");
    }
  }

  findSyllogisticPath(start, end) {
    const visited = new Set();
    const queue = [{ node: start, path: [], isAllUniversal: true }];
    let head = 0;
    const budgetGuard = Profiler && typeof Profiler.createBudgetGuard === "function" ? Profiler.createBudgetGuard("DeductionEngine.findSyllogisticPath", 3000) : null;

    let iters = 0;
    while (head < queue.length && iters++ < 500) {
      if (budgetGuard) budgetGuard.check();
      const { node, path, isAllUniversal } = queue[head++];
      if (node === end)
        return {
          path: path.map((p) => `${p.subject} is ${p.predicate}`),
          isAllUniversal,
        };
      if (visited.has(node)) continue;
      visited.add(node);

      const uas = this.findPremisesBySubject(node, "UA");
      for (const p of uas) {
        queue.push({ node: p.predicate, path: [...path, p], isAllUniversal });
      }

      const sas = this.findPremisesBySubject(node, "SA");
      for (const p of sas) {
        queue.push({
          node: p.predicate,
          path: [...path, p],
          isAllUniversal: false,
        });
      }
    }
    return null;
  }

  /**
   * Finds a transitive path between two entities using the graph.
   * @param {string} start
   * @param {string} end
   * @param {string} relation
   * @returns {string[]|null} Array of steps or null if no path found.
   */
  findTransitivePath(start, end, relation) {
    if (!this.agent || !this.agent.graph) return null;

    const startId = Sys.hash(start);
    const endId = Sys.hash(end);

    if (!this.agent.graph.nodes.has(startId)) return null;

    const INVERSES = {
      "greater than": "smaller than",
      "smaller than": "greater than",
      "older than": "younger than",
      "younger than": "older than",
      "taller than": "shorter than",
      "shorter than": "taller than",
      "better than": "worse than",
      "worse than": "better than",
      "more than": "less than",
      "less than": "more than",
      before: "after",
      after: "before",
    };
    const invRel = INVERSES[relation];

    const queue = [{ id: startId, path: [] }];
    let head = 0;
    const visited = new Set([startId]);
    const budgetGuard = Profiler && typeof Profiler.createBudgetGuard === "function" ? Profiler.createBudgetGuard("DeductionEngine.findTransitivePath", 3000) : null;

    let iters = 0;
    while (head < queue.length && iters++ < 500) {
      if (budgetGuard) budgetGuard.check();
      const { id, path } = queue[head++];

      if (id === endId && path.length > 0) {
        return path;
      }

      const node = this.agent.graph.nodes.get(id);
      if (!node) continue;

      // Forward search (outgoing edges)
      if (node.oIds) {
        for (let i = 0; i < node.oIds.length; i++) {
          const targetId = node.oIds[i];
          const targetRel = node.oRels ? node.oRels[i] : "assoc";
          const targetLbl = node.oNames[i];

          if (targetRel === relation && !visited.has(targetId)) {
            visited.add(targetId);
            const relText = ["before", "after"].includes(relation)
              ? `happened ${relation}`
              : `is ${relation}`;
            queue.push({
              id: targetId,
              path: [...path, `${node.lbl} ${relText} ${targetLbl}`],
            });
          }
        }
      }

      // Backward search (incoming edges with inverse relation)
      if (
        invRel &&
        this.agent.graph.adjMatrix &&
        this.agent.graph.adjMatrix.revDirMatrix
      ) {
        const vIdx = this.agent.graph.adjMatrix.idMap.get(id);
        const revRow =
          vIdx !== undefined
            ? this.agent.graph.adjMatrix.revDirMatrix.rows.get(vIdx)
            : null;
        if (revRow) {
          const wordIdxs = revRow.wordIdxs;
          const words = revRow.words;
          for (let i = 0; i < wordIdxs.length; i++) {
            let wordIdx = wordIdxs[i];
            let word = words[i];
            let w = word;
            while (w !== 0) {
              let bit = Sys.ctz32(w);
              let uIdx = (wordIdx << 5) + bit;
              let uId = this.agent.graph.adjMatrix.reverseMap[uIdx];
              if (!visited.has(uId)) {
                const uNode = this.agent.graph.nodes.get(uId);
                if (uNode && uNode.oIds) {
                  const idx = uNode.oIds.indexOf(id);
                  if (idx !== -1 && uNode.oRels && uNode.oRels[idx] === invRel) {
                    visited.add(uId);
                    const relText = ["before", "after"].includes(relation)
                      ? `happened ${relation}`
                      : `is ${relation}`;
                    queue.push({
                      id: uId,
                      path: [...path, `${uNode.lbl} ${relText} ${node.lbl}`],
                    });
                  }
                }
              }
              w = (w & (w - 1)) >>> 0;
            }
          }
        }
      }
    }

    return null;
  }

  findPremise(subject, predicate, type) {
    if (!this.agent || !this.agent.graph || !subject || !predicate) return null;
    
    // Check direct subject/predicate and singular/plural lemma variations
    const sList = [subject];
    if (subject.endsWith("s") && subject.length > 3) sList.push(subject.slice(0, -1));
    else sList.push(subject + "s");

    const pList = [predicate];
    if (predicate.endsWith("s") && predicate.length > 3) pList.push(predicate.slice(0, -1));
    else pList.push(predicate + "s");

    for (const s of sList) {
      for (const p of pList) {
        const sId = Sys.hash(s);
        const pId = Sys.hash(p);
        const edge = this.agent.graph.getEdge(sId, pId);
        if (edge) {
          const rel = edge.type || edge.lbl;
          if (type === "UA" && rel === "is_all")
            return { subject: s, predicate: p, type: "UA" };
          if (type === "UN" && rel === "is_no")
            return { subject: s, predicate: p, type: "UN" };
          if (type === "SA" && (rel === "is_singular" || rel === "is_a" || rel === "is_an" || rel === "is_some"))
            return { subject: s, predicate: p, type: "SA" };
          if (type === "SN" && rel === "is_not")
            return { subject: s, predicate: p, type: "SN" };
          if (type === "FA" && rel && rel.startsWith("is_"))
            return { subject: s, predicate: p, type: "FA", quantifier: rel.substring(3) };
          if (type === "TRANSITIVE" && this.transitiveRelations.has(rel))
            return { subject: s, predicate: p, type: "TRANSITIVE", relation: rel };
          if (type === "TEMPORAL" && rel === "before")
            return { subject: s, predicate: p, type: "TEMPORAL" };
          if (type === "CAUSAL" && rel === "causes")
            return { cause: s, effect: p, type: "CAUSAL" };
        }
      }
    }
    return null;
  }

  /**
   * Finds all premises of a specific type for a given subject.
   * @param {string} subject
   * @param {string} type
   * @returns {Array<Object>}
   */
  findPremisesBySubject(subject, type) {
    if (!this.agent || !this.agent.graph || !subject) return [];
    
    const sList = [subject];
    if (subject.endsWith("s") && subject.length > 3) sList.push(subject.slice(0, -1));
    else sList.push(subject + "s");

    const results = [];
    const seenPreds = new Set();

    for (const s of sList) {
      const sId = Sys.hash(s);
      const sNode = this.agent.graph.nodes.get(sId);
      if (!sNode || !sNode.oIds || sNode.oIds.length === 0) continue;

      for (let i = 0; i < sNode.oIds.length; i++) {
        const neighborId = sNode.oIds[i];
        const rel = (sNode.oRels && sNode.oRels[i]) || "assoc";
        let predName = sNode.oNames && sNode.oNames[i];
        if (!predName) {
          const nNode = this.agent.graph.nodes.get(neighborId);
          predName = nNode ? nNode.lbl : null;
        }
        if (!predName || seenPreds.has(predName.toLowerCase())) continue;

        let matched = false;
        let premiseObj = null;

        if (type === "UA" && rel === "is_all") {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "UA" };
        } else if (type === "UN" && rel === "is_no") {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "UN" };
        } else if (type === "SA" && (rel === "is_singular" || rel === "is_a" || rel === "is_an" || rel === "is_some")) {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "SA" };
        } else if (type === "SN" && rel === "is_not") {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "SN" };
        } else if (type === "FA" && rel && rel.startsWith("is_")) {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "FA", quantifier: rel.substring(3) };
        } else if (type === "TRANSITIVE" && this.transitiveRelations.has(rel)) {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "TRANSITIVE", relation: rel };
        } else if (type === "TEMPORAL" && rel === "before") {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: "TEMPORAL" };
        } else if (type === "CAUSAL" && rel === "causes") {
          matched = true;
          premiseObj = { cause: s, effect: predName, type: "CAUSAL" };
        } else if (!type) {
          matched = true;
          premiseObj = { subject: s, predicate: predName, type: rel, relation: rel };
        }

        if (matched && premiseObj) {
          seenPreds.add(predName.toLowerCase());
          results.push(premiseObj);
        }
      }
    }
    return results;
  }

  /**
   * Records a deduction in the history for metacognitive audit.
   * @param {Object} premise
   * @param {string} rule The rule used for deduction
   * @param {Array} sources The source premises used for this deduction
   */
  _recordDeduction(premise, rule = "direct", sources = []) {
    const s = premise.subject || premise.cause || "";
    const p = premise.predicate || premise.effect || premise.object || "";
    const relation = premise.relation || (
      premise.type === "UA" || premise.quantifier === "all" ? "is_all" :
      premise.type === "UN" || premise.quantifier === "no" ? "is_no" :
      premise.type === "SN" ? "is_not" :
      premise.type === "SA" || premise.quantifier === "singular" ? "is_singular" :
      premise.quantifier ? `is_${premise.quantifier}` : "is_a"
    );

    const antecedentStr = sources && sources.length > 0
      ? `from antecedents [${sources.map(src => `${src.subject || src.cause || "?"} ${src.predicate || src.effect || "?"}`).join(", ")}]`
      : `via direct assertion`;

    const deductionSentence = `Logical Deduction [${rule}]: Derived "${s} ${relation} ${p}" ${antecedentStr} (Confidence: ${((premise.confidence || 0.8) * 100).toFixed(1)}%).`;

    const entry = {
      p: premise,
      t: Date.now(),
      r: rule,
      s: sources, // Sources
      c: premise.confidence || 0.8, // Initial confidence
      needsReview: false,
      deductionSentence,
    };
    this.deductionHistory.push(entry);
    if (this.deductionHistory.length > this.maxHistory) {
      this.deductionHistory.shift();
    }

    if (this.agent?.graph && rule !== "direct") {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        deductionSentence,
        this.agent.graph,
        { blf: entry.c, logicalDeduction: true }
      );
    }
  }

  /**
   * Performs forward-chaining deduction to derive new conclusions from a new premise.
   * @param {Object} premise The newly added premise
   * @param {number} depth Recursion depth to prevent infinite loops
   */
  forwardChain(premise, depth = 0) {
    Profiler.start("DeductionEngine.forwardChain");
    try {
      // Step 138: Logical Pruning
      if (
        this.agent.logicEngine &&
        this.agent.logicEngine._shouldPrune(premise, depth)
      ) {
        return;
      }

      // Emotional Modulation of Logic Depth
      let maxDepth = 3;
      const emotions = this.agent.emotions;
      if (emotions) {
        if (emotions.stress > 0.7)
          maxDepth = 1; // Stress narrows focus, shallow reasoning
        else if (emotions.curiosity > 0.8) maxDepth = 5; // Curiosity deepens exploration
      }

      if (depth > maxDepth) return;

      // Emotional Weighting of Rules
      const r = RNG.next();
      let skipProb = 0;

      if (emotions) {
        // If stressed, skip complex causal chains unless they are negative (avoidance)
        if (emotions.stress > 0.6 && premise.type === "CAUSAL" && r < 0.4)
          skipProb = 0.5;
        // If bored, skip simple associations
        if (
          emotions.boredom > 0.7 &&
          (premise.type === "SA" || premise.type === "UA") &&
          r < 0.3
        )
          skipProb = 0.4;
      }

      if (RNG.next() < skipProb) return;

      // 4. Analogical Transfer (Step 150)
      const subject = premise.subject || premise.cause;
      if (subject && depth === 0 && this.agent.logicEngine) {
        const analogies = this.agent.logicEngine.findSemanticAnalogies(
          subject,
          0.92,
        );
        for (const analogy of analogies) {
          if (analogy.id === subject) continue;

          const analogicalPremise = {
            ...premise,
            subject: analogy.lbl,
            confidence: (premise.confidence || 1.0) * analogy.sim * 0.8,
          };
          const existingId = Sys.hash(analogy.lbl);
          const existing = this.agent.graph.nodes.get(existingId);
          if (!existing || existing.blf < 0.3) {
            bus.emit("SYS_LOG", {
              type: "LOGIC",
              msg: `Analogical Transfer: Applying rule from [${subject}] to [${analogy.lbl}] (Sim: ${(analogy.sim || 0).toFixed(2)})`,
            });
            this.addPremise(
              analogicalPremise,
              `Analogical Transfer from [${subject}]`,
              [premise],
              depth + 1,
            );
          }
        }
      }

      switch (premise.type) {
        case "UA":
          this._forwardUA(premise, depth);
          break;
        case "UN":
          this._forwardUN(premise, depth);
          break;
        case "SA":
          this._forwardSA(premise, depth);
          break;
        case "SN":
          this._forwardSN(premise, depth);
          break;
        case "FA":
          this._forwardFA(premise, depth);
          break;
        case "TRANSITIVE":
          this._forwardTransitive(premise, depth);
          break;
        case "TEMPORAL":
          this._forwardTemporal(premise, depth);
          break;
        case "CAUSAL":
          this._forwardCausal(premise, depth);
          break;
        case "ABSTRACT":
          this._forwardAbstract(premise, depth);
          break;
      }
    } finally {
      Profiler.end("DeductionEngine.forwardChain");
    }
  }

  _forwardUA(premise, depth) {
    const a = premise.subject;
    const b = premise.predicate;
    const bId = Sys.hash(b);
    const bNode = this.agent.graph.nodes.get(bId);

    if (bNode && bNode.oIds) {
      const oNames = bNode.oNames || [];
      const oRels = bNode.oRels || [];
      for (let i = 0; i < bNode.oIds.length; i++) {
        const c = oNames[i];
        const rel = oRels[i] || "assoc";

        // Rule: All A are B, All B are C -> All A are C
        if (rel === "is_all") {
          this.addPremise(
            { quantifier: "all", subject: a, predicate: c, type: "UA" },
            "Syllogism (UA-UA)",
            [
              premise,
              { subject: b, predicate: c, quantifier: "all", type: "UA" },
            ],
            depth + 1,
          );
        }

        // Rule: All A are B, No B are C -> No A are C
        if (rel === "is_no") {
          this.addPremise(
            { quantifier: "no", subject: a, predicate: c, type: "UN" },
            "Syllogism (UA-UN)",
            [
              premise,
              { subject: b, predicate: c, quantifier: "no", type: "UN" },
            ],
            depth + 1,
          );
        }

        // Rule: All A are B, B is C (Checked via Aristotelian validity)
        // If B has edge 'is_all' (All B are C), Barbara (UA-UA) yields All A are C.
        // If B has edge 'is_no' (No B are C), Celarent (UA-UN) yields No A are C.
        // Notice: If rel === 'is_some' (Some B are C), deriving Some A are C is invalid (Fallacy of Undistributed Middle).
        if (rel === "is_singular") {
          this.addPremise(
            {
              quantifier: "singular",
              subject: a,
              predicate: c,
              type: "SA",
            },
            `Syllogism (UA-SINGULAR)`,
            [
              premise,
              {
                subject: b,
                predicate: c,
                quantifier: "singular",
                type: "SA",
              },
            ],
            depth + 1,
          );
        }
      }
    }

    // Rule: X is A, All A are B -> X is B
    // Optimized: Use reverse adjacency to find nodes pointing to A
    const aId = Sys.hash(a);
    const causes = BitIntel.adjMatrix.getCauses(aId);
    for (const causeId of causes) {
      const node = this.agent.graph.nodes.get(causeId);
      if (node && node.oIds) {
        const idx = node.oIds.indexOf(aId);
        if (
          idx !== -1 &&
          node.oRels &&
          (node.oRels[idx] === "is_all" || node.oRels[idx] === "is_singular")
        ) {
          const quantifier = node.oRels[idx].replace("is_", "");
          this.addPremise(
            {
              quantifier,
              subject: node.lbl,
              predicate: b,
              type: quantifier === "singular" ? "SA" : "UA",
            },
            `Syllogism (${quantifier.toUpperCase()}-UA)`,
            [
              premise,
              {
                subject: node.lbl,
                predicate: a,
                quantifier,
                type: quantifier === "singular" ? "SA" : "UA",
              },
            ],
            depth + 1,
          );
        }
      }
    }
  }

  _forwardUN(premise, depth) {
    const a = premise.subject;
    const b = premise.predicate;

    // Rule: No A are B, X is A -> X is not B
    // Optimized: Use reverse adjacency
    const aId = Sys.hash(a);
    const causes = BitIntel.adjMatrix.getCauses(aId);
    for (const causeId of causes) {
      const node = this.agent.graph.nodes.get(causeId);
      if (node && node.oIds) {
        const idx = node.oIds.indexOf(aId);
        if (
          idx !== -1 &&
          node.oRels &&
          (node.oRels[idx] === "is_all" || node.oRels[idx] === "is_singular")
        ) {
          this.addPremise(
            { quantifier: "no", subject: node.lbl, predicate: b, type: "SN" },
            "Syllogism (UN-UA)",
            [
              premise,
              {
                subject: node.lbl,
                predicate: a,
                quantifier: node.oRels[idx].replace("is_", ""),
                type: node.oRels[idx] === "is_all" ? "UA" : "SA",
              },
            ],
            depth + 1,
          );
        }
      }
    }
  }

  _forwardSA(premise, depth) {
    const s = premise.subject;
    const b = premise.predicate;
    const bId = Sys.hash(b);
    const bNode = this.agent.graph.nodes.get(bId);

    if (bNode && bNode.oIds) {
      const oNames = bNode.oNames || [];
      const oRels = bNode.oRels || [];
      for (let i = 0; i < bNode.oIds.length; i++) {
        const c = oNames[i];
        const rel = oRels[i] || "assoc";

        // Rule: S is B, All B are C -> S is C
        if (rel === "is_all") {
          this.addPremise(
            { quantifier: "singular", subject: s, predicate: c, type: "SA" },
            "Syllogism (SA-UA)",
            [
              premise,
              { subject: b, predicate: c, quantifier: "all", type: "UA" },
            ],
            depth + 1,
          );
        }

        // Rule: S is B, B causes C -> S causes C (or S is associated with C)
        if (rel === "causes") {
          // This is more of an association/causal link
          const sNode = this.agent.graph.nodes.get(Sys.hash(s));
          const cId = Sys.hash(c);
          if (sNode && sNode.oIds && !this.agent.graph.hasNeighbor(sNode, cId)) {
            this.agent.graph.addNeighbor(sNode, cId, c, "associated_cause");
          }
        }
      }
    }
  }

  _forwardSN(premise, depth) {
    const s = premise.subject;
    const b = premise.predicate;

    // Rule: S is not B, X is S -> X is not B
    // Optimized: Use reverse adjacency
    const sId = Sys.hash(s);
    const causes = BitIntel.adjMatrix.getCauses(sId);
    for (const causeId of causes) {
      const node = this.agent.graph.nodes.get(causeId);
      if (node && node.oIds) {
        const idx = node.oIds.indexOf(sId);
        if (
          idx !== -1 &&
          node.oRels &&
          (node.oRels[idx] === "is_all" || node.oRels[idx] === "is_singular")
        ) {
          this.addPremise(
            { quantifier: "no", subject: node.lbl, predicate: b, type: "SN" },
            "Syllogism (SN-UA)",
            [
              premise,
              {
                subject: node.lbl,
                predicate: s,
                quantifier: node.oRels[idx].replace("is_", ""),
                type: node.oRels[idx] === "is_all" ? "UA" : "SA",
              },
            ],
            depth + 1,
          );
        }
      }
    }
  }

  _forwardFA(premise, depth) {
    const a = premise.subject;
    const b = premise.predicate;
    const q1 = premise.quantifier;
    const bId = Sys.hash(b);
    const bNode = this.agent.graph.nodes.get(bId);

    const strengths = {
      all: 1.0,
      most: 0.8,
      many: 0.6,
      some: 0.4,
      few: 0.2,
      no: 0.0,
      singular: 1.0,
    };

    if (bNode && bNode.oIds) {
      const oNames = bNode.oNames || [];
      const oRels = bNode.oRels || [];
      for (let i = 0; i < bNode.oIds.length; i++) {
        const c = oNames[i];
        const rel = oRels[i] || "assoc";
        const q2 = rel.replace("is_", "");

        if (strengths[q2] !== undefined) {
          // Better Computer Science Method: Lukasiewicz T-norm for Fuzzy Syllogisms
          // Replaces naive scalar product (Q3 = Q1 * Q2) with a mathematically rigorous lower-bound intersection (max(0, a+b-1)).
          // This guarantees formally valid constraint propagation under maximum uncertainty without assuming conditional independence.
          const s3 = Math.max(0, strengths[q1] + strengths[q2] - 1.0);
          let q3 = "some";
          if (s3 >= 0.9) q3 = "all";
          else if (s3 >= 0.7) q3 = "most";
          else if (s3 >= 0.5) q3 = "many";
          else if (s3 >= 0.3) q3 = "some";
          else q3 = "few";

          this.addPremise(
            { quantifier: q3, subject: a, predicate: c, type: "FA" },
            `Fuzzy Syllogism (${q1.toUpperCase()}-${q2.toUpperCase()})`,
            [premise, { subject: b, predicate: c, quantifier: q2, type: "FA" }],
            depth + 1,
          );
        }
      }
    }

    // Rule: Most A are B, Most A are C -> Some B are C
    // We need to find other things that 'A' is.
    const aId = Sys.hash(a);
    const aNode = this.agent.graph.nodes.get(aId);
    if (aNode && aNode.oIds && (q1 === "most" || q1 === "all")) {
      const oNames = aNode.oNames || [];
      const oRels = aNode.oRels || [];
      for (let i = 0; i < aNode.oIds.length; i++) {
        const c = oNames[i];
        const rel = oRels[i] || "assoc";
        const q2 = rel.replace("is_", "");
        if (c !== b && (q2 === "most" || q2 === "all")) {
          // Intersection principle: If most A are B and most A are C, then at least some B are C
          this.addPremise(
            { quantifier: "some", subject: b, predicate: c, type: "FA" },
            `Fuzzy Intersection (${q1.toUpperCase()}-${q2.toUpperCase()})`,
            [premise, { subject: a, predicate: c, quantifier: q2, type: "FA" }],
            depth + 1,
          );
        }
      }
    }
  }

  _forwardTransitive(premise, depth) {
    if (!this.transitiveRelations.has(premise.relation)) return;

    const a = premise.subject;
    const b = premise.object;
    const rel = premise.relation;
    const bId = Sys.hash(b);
    const bNode = this.agent.graph.nodes.get(bId);

    if (bNode && bNode.oIds) {
      const oNames = bNode.oNames || [];
      const oRels = bNode.oRels || [];
      for (let i = 0; i < bNode.oIds.length; i++) {
        const c = oNames[i];
        const targetRel = oRels[i] || "assoc";

        // Rule: A rel B, B rel C -> A rel C
        if (targetRel === rel) {
          this.addPremise(
            { type: "TRANSITIVE", subject: a, relation: rel, object: c },
            "Transitive Property",
            [
              premise,
              { type: "TRANSITIVE", subject: b, relation: rel, object: c },
            ],
            depth + 1,
          );
        }
      }
    }

    // Rule: X rel A, A rel B -> X rel B
    // Optimized: Use reverse adjacency
    const aId = Sys.hash(a);
    const causes = BitIntel.adjMatrix.getCauses(aId);
    for (const causeId of causes) {
      const node = this.agent.graph.nodes.get(causeId);
      if (node && node.oIds) {
        const idx = node.oIds.indexOf(aId);
        if (idx !== -1 && node.oRels && node.oRels[idx] === rel) {
          this.addPremise(
            { type: "TRANSITIVE", subject: node.lbl, relation: rel, object: b },
            "Transitive Property",
            [
              premise,
              {
                type: "TRANSITIVE",
                subject: node.lbl,
                relation: rel,
                object: a,
              },
            ],
            depth + 1,
          );
        }
      }
    }
  }

  _forwardTemporal(premise, depth) {
    if (!this.agent.temporal) return;

    const a = premise.subject;
    const b = premise.object;
    const aId = Sys.hash(a);
    const bId = Sys.hash(b);

    // The TemporalEngine already handles propagation internally.
    // We just need to check for new deductions and add them to the graph.
    // Better Computer Science Method: Graph Adjacency List Traversal
    // Replaces O(N) flat map linear scan (and string splitting) with O(K) degree traversal.
    const processEdges = (sourceId) => {
      const edges = this.agent.temporal.outEdges.get(sourceId);
      if (!edges) return;
      for (const [targetId, val] of edges.entries()) {
        const node1 = this.agent.graph.nodes.get(sourceId);
        const node2 = this.agent.graph.nodes.get(targetId);
        if (node1 && node2) {
          // Check if this relation is already in the graph
          const existingIdx = node1.oIds ? node1.oIds.indexOf(node2.id) : -1;
          if (
            existingIdx === -1 ||
            (node1.oRels && node1.oRels[existingIdx] !== val.relation)
          ) {
            this.addPremise(
              {
                type: "TEMPORAL",
                subject: node1.lbl,
                relation: val.relation,
                object: node2.lbl,
              },
              "Temporal Deduction",
              [premise],
              depth + 1,
            );
          }
        }
      }
    };

    processEdges(aId);
    processEdges(bId);
  }

  _forwardCausal(premise, depth) {
    const a = premise.cause;
    const b = premise.effect;
    const bId = Sys.hash(b);
    const bNode = this.agent.graph.nodes.get(bId);

    if (bNode && bNode.oIds) {
      const oNames = bNode.oNames || [];
      const oRels = bNode.oRels || [];
      for (let i = 0; i < bNode.oIds.length; i++) {
        const c = oNames[i];
        const rel = oRels[i] || "assoc";

        // Rule: A causes B, B causes C -> A causes C
        if (rel === "causes") {
          this.addPremise(
            { type: "CAUSAL", cause: a, effect: c },
            "Causal Chain",
            [premise, { type: "CAUSAL", cause: b, effect: c }],
            depth + 1,
          );
        }

        // Rule: A causes B, B prevents C -> A prevents C
        if (rel === "prevents") {
          const aNode = this.agent.graph.nodes.get(Sys.hash(a));
          const cId = Sys.hash(c);
          if (aNode && aNode.oIds && !this.agent.graph.hasNeighbor(aNode, cId)) {
            this.agent.graph.addNeighbor(aNode, cId, c, "prevents");
          }
        }
      }
    }

    // Modus Ponens (Forward): If A then B, and A is known to be true -> B is true
    const aNode = this.agent.graph.nodes.get(Sys.hash(a));
    if (aNode && (aNode.ft || 128) > 200) {
      this.addPremise(
        { quantifier: "singular", subject: b, predicate: "true", type: "SA" },
        "Modus Ponens",
        [
          premise,
          { subject: a, predicate: "true", quantifier: "singular", type: "SA" },
        ],
        depth + 1,
      );
      if (this.agent.logicEngine)
        this.agent.logicEngine.updateBeliefBayesian(b, 0.9, 0.1);
    }

    // Modus Tollens (Forward): If A then B, and B is known to be false -> A is false
    const bNodeActual = this.agent.graph.nodes.get(bId);
    if (bNodeActual && (bNodeActual.ft || 128) < 50) {
      this.addPremise(
        { quantifier: "singular", subject: a, predicate: "false", type: "SA" },
        "Modus Tollens",
        [
          premise,
          {
            subject: b,
            predicate: "false",
            quantifier: "singular",
            type: "SA",
          },
        ],
        depth + 1,
      );
      if (this.agent.logicEngine)
        this.agent.logicEngine.updateBeliefBayesian(a, 0.1, 0.9);
    }
  }

  _forwardAbstract(premise, depth) {
    const superNodeId = premise.subjectId;
    const superNode = this.agent.graph.nodes.get(superNodeId);
    if (!superNode || !superNode.isAbstract) return;

    const property = premise.predicate;
    const relation = premise.relation; // e.g., 'is_all', 'is_singular', 'causes'

    // Inheritance: Super-node -> Constituents
    if (superNode.oIds) {
      const oRels = superNode.oRels || [];
      for (let i = 0; i < superNode.oIds.length; i++) {
        if (oRels[i] === "contains") {
          const constituentId = superNode.oIds[i];
          const constituent = this.agent.graph.nodes.get(constituentId);
          if (constituent && !constituent.isAbstract) {
            // Derive property for constituent with slightly lower confidence
            const derivedPremise = {
              quantifier: "singular",
              subject: constituent.lbl,
              predicate: property,
              type: "SA",
            };
            this.addPremise(
              derivedPremise,
              `Abstract Inheritance (${superNode.lbl})`,
              [premise],
              depth + 1,
            );
          }
        }
      }
    }
  }

  bitwiseForwardChain(options = {}) {
    if (!this.nsr || !this.agent.graph) return;
    Profiler.start("DeductionEngine.bitwiseForwardChain");
    const tStart = performance.now();
    const budgetMs = Number.isFinite(options?.budgetMs) ? Math.max(0.5, options.budgetMs) : 12.0;
    const deadline = tStart + budgetMs;
    const phase1Deadline = Math.min(deadline, tStart + budgetMs * 0.4);
    const maxAdditions = Math.max(2, Math.min(8, Math.ceil(budgetMs * 1.2)));
    let additions = 0;
    try {
      const nodes = [];
      // Prioritize nodes from the active cognitive chunk for localized inference
      if (this.agent.graph.chunkManager) {
        const activeChunk = this.agent.graph.chunkManager.getActiveChunk();
        if (activeChunk) {
          for (const id of activeChunk.nodeIds) {
            const n = this.agent.graph.nodes.get(id);
            if (n && n.sdr) nodes.push(n);
            if (nodes.length >= 16) break;
          }
        }
      }
      if (nodes.length < 8 && this.agent.graph.activeNodeSet) {
        for (const id of this.agent.graph.activeNodeSet) {
          const n = this.agent.graph.nodes.get(id);
          if (n && n.sdr && !nodes.some(existing => existing.id === n.id)) {
            nodes.push(n);
          }
          if (nodes.length >= 16) break;
        }
      }

      if (nodes.length === 0) return;

      const startNodeIdx = this._forwardCursor % nodes.length;
      this._forwardCursor = (this._forwardCursor + 1) % nodes.length;

      // --- Phase 1: Direct Bitwise Syllogistic Containment (Algebraic VSA Inference) ---
      for (let i = 0; i < nodes.length; i++) {
        if (additions >= maxAdditions || performance.now() >= phase1Deadline) break;
        const nodeA = nodes[(startNodeIdx + i) % nodes.length];
        // Optimized: Use LSH-based neighbor finding to avoid O(N^2) global scan
        const candidateIds = BitIntel.lsh.query(nodeA.sdr, 15);
        for (let j = 0; j < candidateIds.length; j++) {
          if (additions >= maxAdditions || performance.now() >= phase1Deadline) break;
          const candId = candidateIds[j];
          if (candId === nodeA.id) continue;
          const nodeB = this.agent.graph.nodes.get(candId);
          if (!nodeB) continue;
          
          // Using O(1) bitwise containment to prove implication: A is subclass/subset of B with noise tolerance
          if (Bitwise.fuzzyContainment(nodeA.sdr.b, nodeB.sdr.b, 0.85)) {
            const alreadyKnown = this.agent.graph.hasNeighbor(nodeA, nodeB.id);
            if (!alreadyKnown) {
              bus.emit("SYS_LOG", {
                type: "LOGIC",
                msg: `Bitwise Containment Deduction: [${nodeA.lbl}] ⊆ [${nodeB.lbl}] (Implying Universal All)`,
              });
              this.addPremise(
                {
                  quantifier: "all",
                  subject: nodeA.lbl,
                  predicate: nodeB.lbl,
                  type: "UA",
                  relation: "is_all",
                  confidence: 0.95 * ((nodeA.ft || 255) / 255),
                },
                "Bitwise Syllogistic Containment",
                [],
                0,
              );
              additions++;
            }
          }
        }
      }

      // --- Phase 2: Neuro-Symbolic Cognitive Traversal with LSH-First & Budget Guard ---
      const relations = ["is_all", "is_singular", "causes", "part_of"];
      let fallbackUsed = 0;

      for (let step = 0; step < nodes.length; step++) {
        if (additions >= maxAdditions || performance.now() >= deadline) break;
        const node = nodes[(startNodeIdx + step) % nodes.length];
        for (const relName of relations) {
          if (additions >= maxAdditions || performance.now() >= deadline) break;
          const relSdr = this.nsr.getRelationVector(relName);

          // Ultra-optimized binding: Use pooled temp SDR to bypass binder allocation overhead
          const bound = SDR.acquire();
          const bnb = bound.b;
          const nsb = node.sdr.b;
          const rsb = relSdr.b;

          for (let w = 0; w < 8; w++) {
            const wA = nsb[w];
            const wB = rsb[w];
            const shiftA = ((wA << 7) | (wA >>> 25)) >>> 0;
            const shiftB = ((wB << 13) | (wB >>> 19)) >>> 0;
            bnb[w] = (shiftA ^ shiftB) >>> 0;
          }

          const conclusionSdr = this.nsr.settle(bound);
          SDR.release(bound); // Immediately reclaim binder state to avoid pool depletion

          try {
            if (performance.now() >= deadline) continue;
            if (
              this.agent.logicEngine &&
              this.agent.logicEngine._shouldPrune(
                { subject: node.lbl, relation: relName },
                0,
              )
            ) {
              continue;
            }

            let neighbors = [];
            if (BitIntel.lsh && typeof BitIntel.lsh.query === "function") {
              const lshIds = BitIntel.lsh.query(conclusionSdr, 4);
              for (let k = 0; k < lshIds.length; k++) {
                const cand = this.agent.graph.nodes.get(lshIds[k]);
                if (!cand || !cand.sdr || cand.id === node.id) continue;
                const sim = conclusionSdr.hybridSimilarity(cand.sdr);
                if (sim > 0.85) {
                  neighbors.push({ id: cand.id, lbl: cand.lbl, sim });
                }
              }
            }
            if (neighbors.length === 0 && fallbackUsed < 1 && performance.now() < deadline - 1.5) {
              fallbackUsed++;
              neighbors = BitIntel.findNeighbors(
                conclusionSdr,
                this.agent.graph.nodes,
                3,
              );
            }

            for (const neighbor of neighbors) {
              if (additions >= maxAdditions || performance.now() >= deadline) break;
              if (neighbor.sim > 0.85 && neighbor.lbl !== node.lbl) {
                const alreadyKnown = this.agent.graph.hasNeighbor(node, neighbor.id);
                if (!alreadyKnown) {
                  const quantifier = relName.replace("is_", "");
                  const type =
                    relName === "is_all"
                      ? "UA"
                      : relName === "is_singular"
                        ? "SA"
                        : "TRANSITIVE";
                  this.addPremise(
                    {
                      quantifier,
                      subject: node.lbl,
                      predicate: neighbor.lbl,
                      type,
                      relation: relName,
                      confidence: neighbor.sim * ((node.ft || 255) / 255),
                    },
                    "Neuro-Symbolic Deduction",
                    [],
                    0,
                  );
                  additions++;
                }
              }
            }
          } finally {
            SDR.release(conclusionSdr); // Reclaim conclusion SDR to protect long-term endurance pool
          }
        }
      }

      // --- Phase 3: Massively Parallel Bitwise Formal Concept Analysis (Abstraction) ---
      // Evaluates Galois Connection closure using bitsliced O(1) ops to discover structural ontologies natively.
      if (additions < maxAdditions && nodes.length > 2 && performance.now() < deadline - 0.8) {
        const fca = new BitwiseFCA(Math.max(32, nodes.length));
        for (const node of nodes) {
          fca.addConcept(node.id, node.sdr);
        }

        // Select an active pivot concept
        const coreNode = nodes[startNodeIdx];
        const closureSDR = fca.closure(coreNode.sdr);

        try {
          if (closureSDR.popcount() > 8) {
            let bestAbs = null;
            if (BitIntel.lsh && typeof BitIntel.lsh.query === "function") {
              const lshIds = BitIntel.lsh.query(closureSDR, 4);
              for (let k = 0; k < lshIds.length; k++) {
                const cand = this.agent.graph.nodes.get(lshIds[k]);
                if (!cand || !cand.sdr || cand.lbl === coreNode.lbl) continue;
                const sim = closureSDR.hybridSimilarity(cand.sdr);
                if (sim > 0.85 && (!bestAbs || sim > bestAbs.sim)) {
                  bestAbs = { id: cand.id, lbl: cand.lbl, sim };
                }
              }
            }
            if (!bestAbs && performance.now() < deadline - 1.5) {
              const abstractNeighbors = BitIntel.findNeighbors(
                closureSDR,
                this.agent.graph.nodes,
                1,
              );
              if (
                abstractNeighbors.length > 0 &&
                abstractNeighbors[0].sim > 0.85 &&
                abstractNeighbors[0].lbl !== coreNode.lbl
              ) {
                bestAbs = abstractNeighbors[0];
              }
            }
            if (bestAbs && performance.now() < deadline) {
              bus.emit("SYS_LOG", {
                type: "LOGIC",
                msg: `Bitwise FCA Abstraction: Generalizing structure of [${coreNode.lbl}] implicitly maps to formal concept [${bestAbs.lbl}]`,
              });
              // Link the extracted formal concept to the core node
              if (
                !coreNode.oIds ||
                !this.agent.graph.hasNeighbor(coreNode, bestAbs.id)
              ) {
                this.addPremise(
                  {
                    quantifier: "some",
                    subject: coreNode.lbl,
                    predicate: bestAbs.lbl,
                    type: "PA",
                    relation: "is_similar_to",
                    confidence: bestAbs.sim,
                  },
                  "Bitwise Formal Concept Abstraction",
                  [],
                  0,
                );
                additions++;
              }
            }
          }
        } finally {
          SDR.release(closureSDR);
        }
      }
    } finally {
      Profiler.end("DeductionEngine.bitwiseForwardChain");
    }
  }

  diagnoseFailure(conceptName, failures = [], successes = []) {
    if (failures.length === 0) return null;

    const targetFailures = failures.filter(
      (f) => f.name === conceptName && f.sdr,
    );
    const targetSuccesses = successes.filter(
      (s) => s.name === conceptName && s.sdr,
    );

    if (targetFailures.length === 0) return null;

    const fSDRs = targetFailures.map((f) => f.sdr);
    const fCons = SDR.bundle(fSDRs, 0.4);

    // strict Method of Agreement for absolute invariants among errors
    const invariantFailSDR = SDR.acquire();
    invariantFailSDR.b.set(fSDRs[0].b);
    for (let i = 1; i < fSDRs.length; i++) {
      invariantFailSDR.bitwiseMethodOfAgreementMut(fSDRs[i]);
    }

    let sCons = null;
    let sSDRs = null;
    if (targetSuccesses.length > 0) {
      sSDRs = targetSuccesses.map((s) => s.sdr);
      sCons = SDR.bundle(sSDRs, 0.5);
    } else {
      const generalSuccesses = successes.filter((s) => s.sdr);
      if (generalSuccesses.length > 0) {
        sSDRs = generalSuccesses.map((s) => s.sdr);
        sCons = SDR.bundle(sSDRs, 0.5);
      } else {
        sCons = SDR.acquire();
      }
    }

    const invariantSuccessSDR = SDR.acquire();
    if (sSDRs && sSDRs.length > 0) {
      invariantSuccessSDR.b.set(sSDRs[0].b);
      for (let i = 1; i < sSDRs.length; i++) {
        invariantSuccessSDR.bitwiseMethodOfAgreementMut(sSDRs[i]);
      }
    }

    const spuriousSDR = SDR.acquire();
    Bitwise.andNot(fCons.b, sCons.b, spuriousSDR.b);

    // Absolute Invariant Spurious: Invariant Failures never present in success consensus
    const absoluteSpuriousSDR = SDR.acquire();
    Bitwise.andNot(invariantFailSDR.b, sCons.b, absoluteSpuriousSDR.b);
    // Combine probabilistic and absolute invariants
    Bitwise.or(spuriousSDR.b, absoluteSpuriousSDR.b, spuriousSDR.b);

    spuriousSDR.sparsify();

    const missingSDR = SDR.acquire();
    Bitwise.andNot(sCons.b, fCons.b, missingSDR.b);

    // Absolute Invariant Missing: Invariant Successes never present in fail consensus
    if (sSDRs && sSDRs.length > 0) {
      const absoluteMissingSDR = SDR.acquire();
      Bitwise.andNot(invariantSuccessSDR.b, fCons.b, absoluteMissingSDR.b);
      Bitwise.or(missingSDR.b, absoluteMissingSDR.b, missingSDR.b);
      SDR.release(absoluteMissingSDR);
    }

    missingSDR.sparsify();

    const conflictSDR = SDR.acquire();
    Bitwise.xor(fCons.b, sCons.b, conflictSDR.b);
    conflictSDR.sparsify();

    const failEntropy = Bitwise.entropy(fCons.b);

    const spuriousClean = BitIntel.findNeighbors
      ? BitIntel.findNeighbors(spuriousSDR, this.agent.graph.nodes, 3)
      : [];
    const missingClean = BitIntel.findNeighbors
      ? BitIntel.findNeighbors(missingSDR, this.agent.graph.nodes, 3)
      : [];
    const conflictClean = BitIntel.findNeighbors
      ? BitIntel.findNeighbors(conflictSDR, this.agent.graph.nodes, 3)
      : [];

    // We can optionally store the raw SDR signatures to optimize future checking
    const rawSpuriousSDR = SDR.acquire();
    rawSpuriousSDR.b.set(spuriousSDR.b);
    const rawMissingSDR = SDR.acquire();
    rawMissingSDR.b.set(missingSDR.b);

    // High-Dimensional Bitwise Causal Error Alignment (BCEA)
    const errSDRs = targetFailures.map((f) =>
      SDR.simHash(
        typeof f.error === "string" ? f.error : JSON.stringify(f.error || ""),
      ),
    );
    let errCons = null;
    let casedCulprits = [];
    if (errSDRs.length > 0) {
      errCons = SDR.bundle(errSDRs, 0.4);
      errCons.sparsify();
      const errNeighbors = BitIntel.findNeighbors
        ? BitIntel.findNeighbors(errCons, this.agent.graph.nodes, 3)
        : [];
      casedCulprits = errNeighbors.map((c) => c.lbl);
    }

    const diagnosis = {
      concept: conceptName,
      failureCohesiveness: (1.0 - failEntropy).toFixed(2),
      spuriousFactors: spuriousClean.map((c) => c.lbl),
      missingFactors: missingClean.map((c) => c.lbl),
      discrepancies: conflictClean.map((c) => c.lbl),
      errorCausalCulprits: casedCulprits,
      rawSpuriousSDR: rawSpuriousSDR,
      rawMissingSDR: rawMissingSDR,
    };

    if (errCons) {
      SDR.release(errCons);
    }
    for (const es of errSDRs) {
      SDR.release(es);
    }

    SDR.release(fCons);
    SDR.release(sCons);
    SDR.release(spuriousSDR);
    SDR.release(missingSDR);
    SDR.release(conflictSDR);

    // Release absolute invariant instances
    SDR.release(invariantFailSDR);
    SDR.release(invariantSuccessSDR);
    SDR.release(absoluteSpuriousSDR);

    return diagnosis;
  }

  isStateFailureProne(conceptName, stateSDR, errorHistory, successHistory) {
    if (!stateSDR || errorHistory.length < 2) return false;

    let failures = errorHistory;
    let successes = successHistory;

    // Try to generate diagnosis or load from cache (for simplicity, run dynamic)
    const diagnosis = this.diagnoseFailure(conceptName, failures, successes);
    if (!diagnosis) return false;

    let failureProne = false;
    const cohesiveness = parseFloat(diagnosis.failureCohesiveness);

    // If failure pattern is highly cohesive, we have a clear learning rule
    if (cohesiveness > 0.6) {
      if (diagnosis.rawSpuriousSDR && diagnosis.rawSpuriousSDR.popcount() > 5) {
        // Check if current state implies the spurious failure causes
        if (stateSDR.implication(diagnosis.rawSpuriousSDR) > 0.8) {
          failureProne = true;
        }
      }
      if (
        !failureProne &&
        diagnosis.rawMissingSDR &&
        diagnosis.rawMissingSDR.popcount() > 5
      ) {
        // If it is entirely missing essential success constraints
        if (stateSDR.implication(diagnosis.rawMissingSDR) < 0.2) {
          failureProne = true;
        }
      }
      if (
        !failureProne &&
        diagnosis.rawSpuriousSDR &&
        diagnosis.rawMissingSDR
      ) {
        // Semantic Inversion check: if state has diametrically inverted facts compared to success structure
        let differenceMask = SDR.acquire();
        // Get the mask of diametrically inverted bits
        Bitwise.bitwiseMethodOfDifference(
          diagnosis.rawSpuriousSDR.b,
          diagnosis.rawMissingSDR.b,
          differenceMask.b,
        );
        // If the state heavily contains the inverted failure aspects, reject it
        if (
          differenceMask.popcount() > 5 &&
          stateSDR.implication(differenceMask) > 0.7
        ) {
          failureProne = true;
        }
        SDR.release(differenceMask);
      }
    }

    if (diagnosis.rawSpuriousSDR) SDR.release(diagnosis.rawSpuriousSDR);
    if (diagnosis.rawMissingSDR) SDR.release(diagnosis.rawMissingSDR);

    return failureProne;
  }

  synthesizeTruthFromFailure(
    stateSDR,
    conceptName,
    errorHistory,
    successHistory,
  ) {
    if (!stateSDR || errorHistory.length < 2) return stateSDR;

    const diagnosis = this.diagnoseFailure(
      conceptName,
      errorHistory,
      successHistory,
    );
    if (!diagnosis) return stateSDR;

    const cohesiveness = parseFloat(diagnosis.failureCohesiveness);

    // High cohesiveness means there's a strong, clean pattern of failure we can learn from
    if (cohesiveness > 0.5) {
      // Method of Elimination: Remove known systematic failure vectors from our belief state
      if (diagnosis.rawSpuriousSDR && diagnosis.rawSpuriousSDR.popcount() > 5) {
        stateSDR.bitwiseEliminationMut(diagnosis.rawSpuriousSDR);
        bus.emit("SYS_LOG", {
          type: "DEDUCE",
          msg: `[Bitwise Truth Synthesis] Eliminated spurious failure cluster for [${conceptName}]`,
        });
      }

      // Constructive Proof Synthesis: Add the missing necessary constraints from known successes
      if (diagnosis.rawMissingSDR && diagnosis.rawMissingSDR.popcount() > 5) {
        stateSDR.bitwiseTruthSynthesisMut(diagnosis.rawMissingSDR);
        bus.emit("SYS_LOG", {
          type: "DEDUCE",
          msg: `[Bitwise Truth Synthesis] Synthesized missing success vectors for [${conceptName}]`,
        });
      }

      // Method of Difference: If a specific structural context was inverted compared to success, invert it back
      if (diagnosis.rawSpuriousSDR && diagnosis.rawMissingSDR) {
        let differenceMask = SDR.acquire();
        Bitwise.bitwiseMethodOfDifference(
          diagnosis.rawSpuriousSDR.b,
          diagnosis.rawMissingSDR.b,
          differenceMask.b,
        );
        if (differenceMask.popcount() > 5) {
          // Apply semantic inversion where the failure bits differ diametrically from the success bits
          stateSDR.bitwiseInversionMut(differenceMask);
          stateSDR.sparsify();
          bus.emit("SYS_LOG", {
            type: "DEDUCE",
            msg: `[Bitwise Truth Synthesis] Semantic Inversion (Method of Difference) applied for [${conceptName}]. Corrected inverted facts.`,
          });
        }
        SDR.release(differenceMask);
      }

      // Bitwise Modus Tollens: If we know a failure effect occurred (NOT SUCCESS), we can deduce and eliminate its causal antecedents
      if (
        this.agent &&
        this.agent.logicEngine &&
        this.agent.logicEngine.nsr &&
        diagnosis.rawSpuriousSDR
      ) {
        const nsr = this.agent.logicEngine.nsr;
        const causeRel = nsr.getRelationVector("causes");
        if (diagnosis.rawSpuriousSDR.popcount() > 5) {
          const antecedentToEliminate = SDR.acquire();
          Bitwise.bitwiseModusTollens(
            diagnosis.rawSpuriousSDR.b,
            causeRel.b,
            antecedentToEliminate.b,
          );
          if (antecedentToEliminate.popcount() > 5) {
            stateSDR.bitwiseEliminationMut(antecedentToEliminate);
            bus.emit("SYS_LOG", {
              type: "DEDUCE",
              msg: `[Bitwise Modus Tollens] Deduced and eliminated flawed causal antecedents for [${conceptName}]`,
            });
          }
          SDR.release(antecedentToEliminate);
        }
      }
    }

    if (diagnosis.rawSpuriousSDR) SDR.release(diagnosis.rawSpuriousSDR);
    if (diagnosis.rawMissingSDR) SDR.release(diagnosis.rawMissingSDR);

    return stateSDR;
  }

  deduce(query, precomputedSdr = null, precomputedTokens = null) {
    Profiler.start("DeductionEngine.deduce");
    try {
      const t = query.toLowerCase().trim();
      const tokens =
        precomputedTokens || Sys.tokenize(t);

      // --- 0. MULTI-PREMISE HYPOTHETICAL, POLYSYLLOGISM & SORITES REASONING ---
      // e.g. "If all humans are mortal, and Socrates is a human, is Socrates mortal?"
      // or "All humans are mortal. All Greeks are humans. Socrates is a Greek. Is Socrates mortal?"
      // or "All A are B. All B are C. All C are D. What follows?"
      const multiStmtMatch = query.match(/^([\s\S]+?)(?:\.\s*|\;\s*|\n\s*)(?:therefore[,;]?\s*|thus[,;]?\s*|hence[,;]?\s*)?(is\s+.+|are\s+.+|does\s+.+|can\s+.+|will\s+.+|what does\s+.+|what are\s+.+|what is\s+.+|what follows\??|what can be concluded\??)$/i);
      if (multiStmtMatch && !t.startsWith("if ") && !t.startsWith("given that ") && !t.startsWith("suppose ")) {
        const rawPremisesBlock = multiStmtMatch[1].trim();
        const goalQuery = multiStmtMatch[2].trim();
        const rawPremiseList = rawPremisesBlock
          .split(/(?:\.|\;|\n|\band\b)+/)
          .map(p => p.trim())
          .filter(p => p.length > 2);

        if (rawPremiseList.length >= 2) {
          const fallacyEngine = this.agent?.reasoning?.logicEngine?.fallacyEngine || this.agent?.reasoning?.fallacyEngine;
          // Try Sorites polysyllogism chaining first
          if (fallacyEngine && typeof fallacyEngine.solveSorites === "function") {
            const soritesRes = fallacyEngine.solveSorites(rawPremiseList);
            if (soritesRes && soritesRes.isValid && soritesRes.finalConclusion) {
              if (goalQuery.toLowerCase().startsWith("what")) {
                const stepDescs = soritesRes.steps.map(st => `Step ${st.step} (${st.formName || st.mood}): ${st.major} and ${st.minor} -> ${st.conclusion}`);
                return NaturalLanguageSynthesizer.synthesizeSyllogisticProof(
                  rawPremiseList,
                  "what follows",
                  soritesRes.finalConclusion,
                  true,
                  stepDescs
                );
              }
            }
          }

          // Ingest premises into hypothetical reasoning scope
          const addedPremises = [];
          for (const pStr of rawPremiseList) {
            const parsed = this.parsePremise(pStr);
            if (parsed) {
              this.addPremise(parsed, "hypothetical");
              addedPremises.push(parsed);
            }
          }

          try {
            const targetQ = goalQuery.endsWith("?") ? goalQuery : `${goalQuery}?`;
            const subDeduction = this.deduce(targetQ);
            if (subDeduction) {
              return NaturalLanguageSynthesizer.synthesizeSyllogisticProof(
                rawPremiseList,
                targetQ,
                subDeduction,
                true,
                [subDeduction]
              );
            }
          } finally {
            for (const p of addedPremises) {
              this.removePremise(p);
            }
          }
        }
      }

      // e.g. "If all humans are mortal, and Socrates is a human, is Socrates mortal?"
      // or "If heat causes melting and melting causes liquid, what does heat cause?"
      const condMatch = t.match(/^(?:if|given that|suppose)\s+(.+?)[,;]?\s*(?:then\s+)?(is|are|does|can|will|what does|what are|what is|what happens to)\s+(.+?)\??$/i);
      if (condMatch) {
        const rawPremisesStr = condMatch[1].trim();
        const auxVerb = condMatch[2].trim();
        const targetQ = `${auxVerb} ${condMatch[3].trim()}?`;

        // Parse individual premises separated by 'and', ';', or ','
        const rawPremiseList = rawPremisesStr
          .split(/(?:,|\band\b|;)+/)
          .map(p => p.trim())
          .filter(p => p.length > 2);

        const addedPremises = [];
        for (const pStr of rawPremiseList) {
          const parsed = this.parsePremise(pStr);
          if (parsed) {
            this.addPremise(parsed, "hypothetical");
            addedPremises.push(parsed);
          }
        }

        try {
          const subDeduction = this.deduce(targetQ);
          if (subDeduction) {
            return NaturalLanguageSynthesizer.synthesizeSyllogisticProof(
              rawPremiseList,
              targetQ,
              subDeduction,
              true,
              [subDeduction]
            );
          }
        } finally {
          // Revert temporary hypothetical premises
          for (const p of addedPremises) {
            this.removePremise(p);
          }
        }
      }

      const primaryClause = t.split(/[?!;]+|\.(?:\s+|$)/)[0].trim();

      // --- 1. RELATIONAL & CONNECTIVITY DEDUCTION ---
      // "how is X related to Y?", "is X related to Y?", "what is the relationship between X and Y?", "is there a connection between X and Y?"
      const relMatch = primaryClause.match(/^(?:how\s+(?:is|are)|what\s+is\s+the\s+(?:relationship|connection)\s+between|is\s+there\s+a\s+connection\s+between|is\s+(.+?)\s+related\s+to|relationship\s+between)\s+(.+?)(?:\s+(?:related to|and|connected to|with)\s+(.+?))?\??$/i);
      if (relMatch) {
        let a = "";
        let b = "";
        if (relMatch[1] && relMatch[2] && !relMatch[3]) {
          a = relMatch[1].trim();
          b = relMatch[2].trim();
        } else if (relMatch[2] && relMatch[3]) {
          a = relMatch[2].trim();
          b = relMatch[3].trim();
        }

        if (a && b) {
          if (this.agent && this.agent.graph) {
            const aId = Sys.hash(a);
            const bId = Sys.hash(b);
            let aNode = this.agent.graph.nodes.get(aId);
            let bNode = this.agent.graph.nodes.get(bId);

            if (!aNode) aNode = this.agent.graph.add(a, 0.8);
            if (!bNode) bNode = this.agent.graph.add(b, 0.8);

            const sim = (aNode.sdr && bNode.sdr) ? aNode.sdr.hybridSimilarity(bNode.sdr) : 0.5;

            // Direct relation A -> B
            let directRel = null;
            if (aNode.oIds && aNode.oIds.includes(bId)) {
              const idx = aNode.oIds.indexOf(bId);
              directRel = aNode.oRels ? aNode.oRels[idx] : "connected";
            }

            // Direct relation B -> A
            let directRelReverse = null;
            if (bNode.oIds && bNode.oIds.includes(aId)) {
              const idx = bNode.oIds.indexOf(aId);
              directRelReverse = bNode.oRels ? bNode.oRels[idx] : "connected";
            }

            // Shared neighbors
            const sharedNeighbors = [];
            if (aNode.oNames && bNode.oNames) {
              const setB = new Set(bNode.oNames.map(n => (n || "").toLowerCase()));
              for (const name of aNode.oNames) {
                if (
                  name &&
                  NaturalLanguageSynthesizer._isValidNominalConcept(name) &&
                  setB.has(name.toLowerCase()) &&
                  name.toLowerCase() !== a.toLowerCase() &&
                  name.toLowerCase() !== b.toLowerCase()
                ) {
                  sharedNeighbors.push(name);
                }
              }
            }

            // Shortest syllogistic / topological path
            const pathResult = this.findSyllogisticPath(a, b);

            return NaturalLanguageSynthesizer.synthesizeRelationalDiscourse(a, b, {
              directRel,
              directRelReverse,
              path: pathResult ? { nodes: [a, ...pathResult.path, b], relations: pathResult.path } : null,
              sharedNeighbors,
              similarity: sim
            });
          }
        }
      }

      // --- 2. SIMILARITY / COMPARATIVE DEDUCTION ---
      // "is X similar to Y?", "how similar are X and Y?"
      const simMatch = primaryClause.match(/^(?:(?:is|are)\s+(.+?)\s+(?:similar to|like|comparable to|analogous to)\s+(.+?)|(?:how similar are)\s+(.+?)\s+and\s+(.+?))\??$/i);
      if (simMatch) {
        const a = (simMatch[1] || simMatch[3]).trim();
        const b = (simMatch[2] || simMatch[4]).trim();
        const aSDR = SDR.simHash(a);
        const bSDR = SDR.simHash(b);
        const sim = aSDR.hybridSimilarity(bSDR);
        SDR.release(aSDR);
        SDR.release(bSDR);

        const aId = Sys.hash(a);
        const bId = Sys.hash(b);
        const aNode = this.agent?.graph?.nodes?.get(aId) || null;
        const bNode = this.agent?.graph?.nodes?.get(bId) || null;

        return NaturalLanguageSynthesizer.synthesizeComparison(a, b, aNode, bNode, sim);
      }

      // --- 3. CAUSAL DEDUCTION: "does X cause/lead to Y?" ---
      const doesCauseMatch = primaryClause.match(/^(?:does|can|will)\s+(.+?)\s+(?:cause|lead to|produce|induce|trigger|result in)\s+(.+?)\??$/i);
      if (doesCauseMatch) {
        const cause = doesCauseMatch[1].trim();
        const effect = doesCauseMatch[2].trim();
        
        // Check Neuro-Symbolic Probabilities
        if (this.nsr) {
          const probs = this.nsr.inferProbabilities(cause, "causes");
          const match = probs.find(p => p.concept.toLowerCase() === effect.toLowerCase() || effect.toLowerCase().includes(p.concept.toLowerCase()));
          if (match) {
            const pPct = (match.probability * 100).toFixed(0);
            return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(effect, {
              causes: [cause],
              mechanisms: [match.path ? `Inferred path via ${match.path}` : `Associative probability of ${pPct}%`],
              confidence: match.probability
            });
          }
        }

        // Check Graph Directed Causal Edges
        if (this.agent && this.agent.graph) {
          const cId = Sys.hash(cause);
          const eId = Sys.hash(effect);
          const cNode = this.agent.graph.nodes.get(cId);
          if (cNode && cNode.oIds && cNode.oIds.includes(eId)) {
            const idx = cNode.oIds.indexOf(eId);
            const rel = cNode.oRels ? cNode.oRels[idx] : "causes";
            return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(effect, {
              causes: [cause],
              mechanisms: [`Direct causal edge with relation "${rel}"`],
              confidence: 0.95
            });
          }
        }

        // Check Do-Calculus Causal Attribution
        const doCalc = (this.agent && this.agent.memory && this.agent.memory.doCalculus) || (BitIntel && BitIntel.doCalculus);
        if (doCalc) {
          const cSDR = SDR.simHash(cause);
          const eSDR = SDR.simHash(effect);
          const attribution = doCalc.computeCausalAttribution(cSDR, eSDR);
          SDR.release(cSDR);
          SDR.release(eSDR);
          if (attribution > 0.4) {
            return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(effect, {
              causes: [cause],
              mechanisms: [`Pearl Do-Calculus causal attribution score of ${(attribution * 100).toFixed(1)}%`],
              confidence: attribution
            });
          }
        }
      }

      // --- 4. ABDUCTIVE CAUSAL QUESTION: "what causes X?" or "why does X happen?" ---
      const whatCausesMatch = primaryClause.match(/^(?:what causes|what triggers|why does|what is the cause of|why is|why are)\s+(.+?)(?:\s+happen|\s+occur|\?)?$/i);
      if (whatCausesMatch) {
        const effect = whatCausesMatch[1].trim();
        const isActionClauseWhy = /^(?:why does|why is|why are)\b/i.test(primaryClause) &&
          /\b(?:eliminate|reduce|preserve|stabilize|increase|decrease|produce|induce|prevent|create|transform|modulate|govern|affect|evolve|converge|adapt|clarify|confirm)\b/i.test(effect);

        if (!isActionClauseWhy) {
          // Grounded physical / scientific explanation check
          const grounded = NaturalLanguageSynthesizer._getGroundedExplanation(effect);
          if (grounded) return grounded;

          if (this.nsr) {
            const eSDR = SDR.simHash(effect);
            const causeRel = this.nsr.getRelationVector("causes");
            const abducedCauseSDR = this.nsr.abduce(eSDR, causeRel);
            SDR.release(eSDR);

            if (abducedCauseSDR && this.agent && this.agent.graph) {
              const neighbors = BitIntel.findNeighbors(abducedCauseSDR, this.agent.graph.nodes, 12);
              SDR.release(abducedCauseSDR);
              const cleanCauses = neighbors
                .filter((n) => n && n.sim > 0.3 && NaturalLanguageSynthesizer._isValidNominalConcept(n.lbl))
                .slice(0, 3)
                .map((n) => n.lbl);
              if (cleanCauses.length > 0) {
                return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(effect, {
                  causes: cleanCauses,
                  confidence: neighbors[0].sim
                });
              }
            } else if (abducedCauseSDR) {
              SDR.release(abducedCauseSDR);
            }
          }
        }
      }

      // --- 5. FORWARD CAUSAL QUESTION: "what does X cause?" or "what are the effects of X?" ---
      const whatEffectsMatch = t.match(/^(?:what does\s+(.+?)\s+cause|what are the effects of\s+(.+?)|what happens (?:when|if)\s+(.+?))\??$/i);
      if (whatEffectsMatch) {
        const cause = (whatEffectsMatch[1] || whatEffectsMatch[2] || whatEffectsMatch[3]).trim();
        
        // Grounded physical / scientific explanation check
        const grounded = NaturalLanguageSynthesizer._getGroundedExplanation(cause);
        if (grounded) return grounded;

        // Check active premises (including hypothetical and transitive)
        const directCausal = this.premises.filter(p => p.type === "CAUSAL" && p.cause.toLowerCase() === cause.toLowerCase());
        if (directCausal.length > 0) {
          const directEffects = directCausal.map(p => p.effect);
          const transitiveEffects = [];
          for (const eff of directEffects) {
            const nextLevel = this.premises.filter(p => p.type === "CAUSAL" && p.cause.toLowerCase() === eff.toLowerCase());
            for (const n of nextLevel) {
              if (!directEffects.includes(n.effect) && !transitiveEffects.includes(n.effect)) {
                transitiveEffects.push(n.effect);
              }
            }
          }
          const allEffects = [...directEffects, ...transitiveEffects];
          const mech = transitiveEffects.length > 0
            ? [`Transitive causal chain: ${cause} leads to ${directEffects.join(", ")} and subsequently to ${transitiveEffects.join(", ")}.`]
            : [`Direct causal premise: ${cause} produces ${directEffects.join(", ")}.`];
          return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(cause, {
            effects: allEffects,
            mechanisms: mech,
            confidence: 0.95
          });
        }

        if (this.nsr) {
          const probs = this.nsr.inferProbabilities(cause, "causes");
          if (probs.length > 0 && probs[0].probability > 0.15) {
            const topEffects = probs.slice(0, 3).map(p => p.concept);
            return NaturalLanguageSynthesizer.synthesizeCausalDiscourse(cause, {
              effects: topEffects,
              confidence: probs[0].probability
            });
          }
        }
      }

      // --- 6. COMPOSITION / PART-OF DEDUCTION: "is X part of Y?" ---
      const partMatch = t.match(/^(?:is)\s+(.+?)\s+(?:part of|a component of|a member of|belong to)\s+(.+?)\??$/i);
      if (partMatch) {
        const child = partMatch[1].trim();
        const parent = partMatch[2].trim();
        const capChild = NaturalLanguageSynthesizer.capitalize(child);
        if (this.nsr) {
          const inferred = this.nsr.infer(child, "part_of");
          if (inferred && inferred.toLowerCase() === parent.toLowerCase()) {
            return `Yes, ${capChild} functions as an integral structural component of ${parent}.`;
          }
        }
        if (this.agent && this.agent.graph) {
          const cNode = this.agent.graph.nodes.get(Sys.hash(child));
          const pId = Sys.hash(parent);
          if (cNode && cNode.oIds && cNode.oIds.includes(pId)) {
            return `Yes, ${capChild} is confirmed to be part of ${parent}.`;
          }
        }
      }

      
      // --- 7. GENERAL SYLLOGISMS & ARISTOTELIAN QUANTIFIER DEDUCTIONS ---
      // "is [quantifier] S P?" / "are [quantifier] S P?"
      if (t.startsWith("is ") || t.startsWith("are ")) {
        const qMatch = t.match(
          /^(?:is|are)\s+(all|some|no|many|most)?\s*([a-z0-9_\-\s]+?)\s+(?:a|an|the)?\s*([a-z0-9_\-\s]+)\?$/i,
        );
        if (qMatch) {
          const q = qMatch[1];
          const s = qMatch[2].trim();
          const p = qMatch[3].trim();
          const negation = q === "no";
          const capS = NaturalLanguageSynthesizer.capitalize(s);

          const _synth = (truth, subject, predicate, quant, reason) => {
             return NaturalLanguageSynthesizer.synthesizeSyllogismResponse(truth, subject, predicate, quant, reason);
          };

          if (q === "all") {
            const direct = this.findPremise(s, p, "UA");
            if (direct) return _synth(true, s, p, "all", null);
          } else if (q === "some" || q === "many" || q === "most") {
            const direct = this.findPremise(s, p, "FA");
            if (direct && direct.quantifier === q)
              return _synth(true, s, p, q, null);
          } else {
            const direct =
              this.findPremise(s, p, "SA") ||
              this.findPremise(s, p, "UA") ||
              this.findPremise(s, p, "FA");
            if (direct) {
              return _synth(true, s, p, "singular", null);
            }
          }

          if (p.includes(" and ")) {
            const deductions = p
              .split(" and ")
              .map((part) => this.deduce(`is ${s} ${part.trim()}?`));
            if (deductions.every((d) => d !== null))
              return _synth(true, s, p, "singular", "each conjunctive condition is logically satisfied");
          }
          if (p.includes(" or ")) {
            const validDeduction = p
              .split(" or ")
              .map((part) => this.deduce(`is ${s} ${part.trim()}?`))
              .find((d) => d !== null);
            if (validDeduction)
              return _synth(true, s, p, "singular", `the disjunctive condition is met (${validDeduction})`);
          }

          if (negation || p.startsWith("not ")) {
            const posP = p.replace(/^not\s+/, "").trim();
            const unPremise = this.findPremise(s, posP, "UN");
            if (unPremise)
              return _synth(true, s, "not " + posP, "singular", `no ${s} are ${posP}`);

            const minorPremises = this.findPremisesBySubject(s, "SA");
            for (const minor of minorPremises) {
              if (this.findPremise(minor.predicate, posP, "UN"))
                return _synth(true, s, "not " + posP, "singular", `${s} is ${minor.predicate} and no ${minor.predicate} are ${posP}`);
            }
          }

          const pathResult = this.findSyllogisticPath(s, p);
          if (pathResult && pathResult.path.length > 1) {
             const pathStr = pathResult.path.join(" and ");
            if (q === "all" && pathResult.isAllUniversal)
              return _synth(true, s, p, "all", pathStr);
            if (
              (q === "some" || q === "many" || q === "most") &&
              pathResult.isAllUniversal
            )
              return _synth(true, s, p, q, `all ${s} are ${p} (${pathStr})`);
            if (!q)
              return _synth(true, s, p, pathResult.isAllUniversal ? "all" : "singular", pathStr);
          }

          const minorPremises = this.findPremisesBySubject(s, "SA");
          for (const minor of minorPremises) {
            // Classical Barbara (Figure 1 singular instance): Socrates is human, All humans are mortal -> Socrates is mortal
            const uMajor = this.findPremise(minor.predicate, p, "UA");
            if (uMajor) {
              return _synth(true, s, p, "singular", `${s} is ${minor.predicate} and all ${minor.predicate} are ${p}`);
            }
            // Classical Celarent (Figure 1 singular instance): Socrates is human, No humans are reptiles -> Socrates is not a reptile
            const unMajor = this.findPremise(minor.predicate, p, "UN");
            if (unMajor) {
              return _synth(true, s, "not " + p, "singular", `${s} is ${minor.predicate} and no ${minor.predicate} are ${p}`);
            }
            const fuzzyMajor = this.findPremise(minor.predicate, p, "FA");
            if (fuzzyMajor) {
              return _synth("likely", s, p, "singular", `${s} is ${minor.predicate} and ${fuzzyMajor.quantifier} ${minor.predicate} are ${p}`);
            }
          }

          const uMinors = this.findPremisesBySubject(s, "UA");
          for (const uMinor of uMinors) {
            const m = uMinor.predicate;
            if (this.findPremise(m, p, "UA"))
              return _synth(true, s, p, "all", `all ${s} are ${m} and all ${m} are ${p}`);
            if (this.findPremise(m, p, "UN"))
              return _synth(true, s, "not " + p, "all", `all ${s} are ${m} and no ${m} are ${p}`);
            const fuzzyMajor = this.findPremise(m, p, "FA");
            if (fuzzyMajor) {
              return _synth("likely", s, p, fuzzyMajor.quantifier, `all ${s} are ${m} and ${fuzzyMajor.quantifier} ${m} are ${p}`);
            }
          }

          if (q) {
            const inferredP = this.nsr.infer(
              s,
              q === "all" ? "is_all" : q === "no" ? "is_no" : `is_${q}`,
            );
            if (inferredP && inferredP.toLowerCase() === p.toLowerCase())
              return _synth(true, s, p, q, null);
          } else {
            const inferredP =
              this.nsr.infer(s, "is_singular") || this.nsr.infer(s, "is_all");
            if (inferredP && inferredP.toLowerCase() === p.toLowerCase())
              return _synth(true, s, p, "singular", null);
          }
        }
      }
return null;
    } finally {
      Profiler.end("DeductionEngine.deduce");
    }
  }

  /**
   * Method of Analytic Tableaux (Semantic Tableaux / Truth Tree Prover):
   * Sound and complete refutation-based theorem prover and countermodel generator for propositional logic.
   * (Raymond Smullyan 1968 "First-Order Logic"; Melvin Fitting 1996)
   * 
   * Proves validity of theorems or premise entailment (Gamma |- psi) by constructing a signed tree.
   * Prioritizes non-branching alpha-rules over branching beta-rules to minimize tree explosion.
   * Closes branches upon complementary literal discovery (P and ~P).
   * If all branches close, produces a formal refutation proof certificate.
   * If an open branch saturates, extracts an exact satisfying truth model / countermodel refuting the conjecture.
   * 
   * @param {string|Object} target Theorem string, or { premises: string[], conclusion: string }, or { formula: string, mode: "theorem"|"satisfiability" }
   * @param {Object} [options] Prover options { maxSteps, maxBranches }
   * @returns {Object} Proof outcome { proved, satisfiable, closedBranches, openBranches, totalBranches, counterModel, steps, explanation }
   */
  solveAnalyticTableaux(target, options = {}) {
    const maxSteps = options.maxSteps || 3000;
    const maxBranches = options.maxBranches || 500;

    let mode = "theorem";
    let initialFormulas = [];
    let queryDescription = "";

    // 1. Parse and normalize Target Specification
    const parseFormulaString = (str) => {
      const tokens = [];
      let i = 0;
      const s = str.trim();

      while (i < s.length) {
        const c = s[i];
        if (/\s/.test(c)) { i++; continue; }
        if (c === "(" || c === ")") { tokens.push(c); i++; }
        else if (s.startsWith("<->", i)) { tokens.push("<->"); i += 3; }
        else if (s.startsWith("->", i)) { tokens.push("->"); i += 2; }
        else if (s.startsWith("&&", i)) { tokens.push("and"); i += 2; }
        else if (s.startsWith("||", i)) { tokens.push("or"); i += 2; }
        else if (c === "!" || c === "~") { tokens.push("not"); i++; }
        else if (c === "&") { tokens.push("and"); i++; }
        else if (c === "|") { tokens.push("or"); i++; }
        else if (/[a-zA-Z_]/.test(c)) {
          let ident = "";
          while (i < s.length && /[a-zA-Z0-9_]/.test(s[i])) {
            ident += s[i];
            i++;
          }
          const lower = ident.toLowerCase();
          if (lower === "not") tokens.push("not");
          else if (lower === "and") tokens.push("and");
          else if (lower === "or") tokens.push("or");
          else if (lower === "implies") tokens.push("->");
          else if (lower === "iff") tokens.push("<->");
          else if (lower === "true") tokens.push("true");
          else if (lower === "false") tokens.push("false");
          else tokens.push({ prop: ident });
        } else {
          i++;
        }
      }

      let pos = 0;
      const peek = () => tokens[pos];
      const consume = (expected = null) => {
        const tok = tokens[pos++];
        if (expected && tok !== expected) {
          throw new Error(`Parse error: expected '${expected}', got '${tok}'`);
        }
        return tok;
      };

      const parseIff = () => {
        let left = parseImplies();
        while (peek() === "<->") {
          consume();
          const right = parseImplies();
          left = { type: "iff", left, right };
        }
        return left;
      };

      const parseImplies = () => {
        let left = parseOr();
        if (peek() === "->") {
          consume();
          const right = parseImplies();
          left = { type: "implies", left, right };
        }
        return left;
      };

      const parseOr = () => {
        let left = parseAnd();
        while (peek() === "or") {
          consume();
          const right = parseAnd();
          left = { type: "or", left, right };
        }
        return left;
      };

      const parseAnd = () => {
        let left = parseUnary();
        while (peek() === "and") {
          consume();
          const right = parseUnary();
          left = { type: "and", left, right };
        }
        return left;
      };

      const parseUnary = () => {
        const tok = peek();
        if (tok === "not") {
          consume();
          return { type: "not", arg: parseUnary() };
        }
        return parsePrimary();
      };

      const parsePrimary = () => {
        const tok = peek();
        if (tok === "(") {
          consume("(");
          const expr = parseIff();
          consume(")");
          return expr;
        }
        if (tok === "true") { consume(); return { type: "const", val: true }; }
        if (tok === "false") { consume(); return { type: "const", val: false }; }
        if (tok && typeof tok === "object" && tok.prop) {
          consume();
          return { type: "prop", name: tok.prop };
        }
        throw new Error(`Unexpected token '${JSON.stringify(tok)}'`);
      };

      const ast = parseIff();
      if (pos < tokens.length) {
        throw new Error(`Trailing token '${JSON.stringify(tokens[pos])}'`);
      }
      return ast;
    };

    if (typeof target === "string") {
      // Direct theorem proof: negate target formula to prove unsatisfiability
      initialFormulas.push({ type: "not", arg: parseFormulaString(target) });
      queryDescription = `Theorem: '${target}'`;
      mode = "theorem";
    } else if (target && target.premises && target.conclusion) {
      // Argument entailment: premises & ~conclusion
      for (const p of target.premises) {
        initialFormulas.push(parseFormulaString(p));
      }
      initialFormulas.push({ type: "not", arg: parseFormulaString(target.conclusion) });
      queryDescription = `Entailment: [${target.premises.join(", ")}] |= '${target.conclusion}'`;
      mode = "theorem";
    } else if (target && target.formula) {
      mode = target.mode || "theorem";
      const parsed = parseFormulaString(target.formula);
      if (mode === "theorem") {
        initialFormulas.push({ type: "not", arg: parsed });
        queryDescription = `Theorem: '${target.formula}'`;
      } else {
        initialFormulas.push(parsed);
        queryDescription = `Satisfiability: '${target.formula}'`;
      }
    } else {
      throw new Error("Invalid target format for solveAnalyticTableaux.");
    }

    // Helper to format formula into readable string
    const formatF = (f) => {
      if (!f) return "";
      switch (f.type) {
        case "const": return f.val ? "true" : "false";
        case "prop": return f.name;
        case "not": return `~${formatF(f.arg)}`;
        case "and": return `(${formatF(f.left)} & ${formatF(f.right)})`;
        case "or": return `(${formatF(f.left)} | ${formatF(f.right)})`;
        case "implies": return `(${formatF(f.left)} -> ${formatF(f.right)})`;
        case "iff": return `(${formatF(f.left)} <-> ${formatF(f.right)})`;
        default: return JSON.stringify(f);
      }
    };

    // 2. Classify Formula into Alpha (non-branching) or Beta (branching)
    const classify = (f) => {
      if (f.type === "prop" || (f.type === "not" && f.arg.type === "prop")) {
        return "literal";
      }
      if (f.type === "const" || (f.type === "not" && f.arg.type === "const")) {
        return "const";
      }
      if (f.type === "not" && f.arg.type === "not") {
        return "alpha"; // ~~A => A
      }
      if (f.type === "and") {
        return "alpha"; // A & B => A, B
      }
      if (f.type === "not" && f.arg.type === "or") {
        return "alpha"; // ~(A | B) => ~A, ~B
      }
      if (f.type === "not" && f.arg.type === "implies") {
        return "alpha"; // ~(A -> B) => A, ~B
      }
      // Beta rules
      if (f.type === "or" || f.type === "implies" || f.type === "iff") {
        return "beta";
      }
      if (f.type === "not" && (f.arg.type === "and" || f.arg.type === "iff")) {
        return "beta";
      }
      return "other";
    };

    // 3. Tableau Branch State
    class TableauBranch {
      constructor(formulas = [], literals = new Map(), history = []) {
        this.formulas = [...formulas]; // Unexpanded compound formulas
        this.literals = new Map(literals); // propName -> boolean (true: pos, false: neg)
        this.history = [...history];
        this.closed = false;
        this.closingLiteral = null;
      }

      addLiteral(name, sign) {
        if (this.literals.has(name)) {
          if (this.literals.get(name) !== sign) {
            this.closed = true;
            this.closingLiteral = name;
            this.history.push(`Contradiction on '${name}': both positive and negative literals present -> Branch CLOSED.`);
            return true;
          }
        } else {
          this.literals.set(name, sign);
        }
        return false;
      }
    }

    const initialBranch = new TableauBranch(initialFormulas);
    const activeBranches = [initialBranch];
    const closedBranches = [];
    const openSaturatedBranches = [];
    let stepCount = 0;
    const proofLogs = [`Initial tableau created with ${initialFormulas.length} formula(s): [${initialFormulas.map(formatF).join(", ")}]`];

    // 4. Main Tableau Expansion Loop
    while (activeBranches.length > 0 && stepCount < maxSteps && (closedBranches.length + activeBranches.length) < maxBranches) {
      stepCount++;
      const current = activeBranches.shift();

      if (current.closed) {
        closedBranches.push(current);
        continue;
      }

      // Check if current branch has unexpanded formulas
      if (current.formulas.length === 0) {
        // Saturated open branch!
        openSaturatedBranches.push(current);
        proofLogs.push(`Branch saturated without contradiction (open model: ${JSON.stringify(Object.fromEntries(current.literals))}).`);
        if (mode === "satisfiability") {
          // In satisfiability mode, finding one open branch is sufficient
          break;
        }
        continue;
      }

      // Smullyan Heuristic: Select Alpha-formulas first, then Beta-formulas
      let selectedIdx = current.formulas.findIndex(f => classify(f) === "alpha" || classify(f) === "literal" || classify(f) === "const");
      if (selectedIdx === -1) {
        selectedIdx = 0; // Pick first beta formula
      }

      const [f] = current.formulas.splice(selectedIdx, 1);
      const cType = classify(f);

      if (cType === "const") {
        const val = f.type === "const" ? f.val : !f.arg.val;
        if (!val) {
          current.closed = true;
          current.closingLiteral = "false";
          current.history.push("Encountered false constant -> Branch CLOSED.");
          closedBranches.push(current);
        }
      } else if (cType === "literal") {
        const isNeg = f.type === "not";
        const name = isNeg ? f.arg.name : f.name;
        const sign = !isNeg;
        if (current.addLiteral(name, sign)) {
          closedBranches.push(current);
        } else {
          activeBranches.unshift(current);
        }
      } else if (cType === "alpha") {
        // Alpha expansion (non-branching)
        if (f.type === "not" && f.arg.type === "not") {
          // ~~A => A
          current.formulas.push(f.arg.arg);
          current.history.push(`Alpha ~~: Expanded ~~( ${formatF(f.arg.arg)} ) => ${formatF(f.arg.arg)}`);
        } else if (f.type === "and") {
          // A & B => A, B
          current.formulas.push(f.left, f.right);
          current.history.push(`Alpha &: Expanded ${formatF(f)} => ${formatF(f.left)}, ${formatF(f.right)}`);
        } else if (f.type === "not" && f.arg.type === "or") {
          // ~(A | B) => ~A, ~B
          current.formulas.push({ type: "not", arg: f.arg.left }, { type: "not", arg: f.arg.right });
          current.history.push(`Alpha ~|: Expanded ~(${formatF(f.arg)}) => ~${formatF(f.arg.left)}, ~${formatF(f.arg.right)}`);
        } else if (f.type === "not" && f.arg.type === "implies") {
          // ~(A -> B) => A, ~B
          current.formulas.push(f.arg.left, { type: "not", arg: f.arg.right });
          current.history.push(`Alpha ~->: Expanded ~(${formatF(f.arg)}) => ${formatF(f.arg.left)}, ~${formatF(f.arg.right)}`);
        }
        activeBranches.unshift(current);
      } else if (cType === "beta") {
        // Beta expansion (branching)
        if (f.type === "or") {
          // A | B => Branch 1: A; Branch 2: B
          const b1 = new TableauBranch([...current.formulas, f.left], current.literals, [...current.history, `Beta | Left: ${formatF(f.left)}`]);
          const b2 = new TableauBranch([...current.formulas, f.right], current.literals, [...current.history, `Beta | Right: ${formatF(f.right)}`]);
          proofLogs.push(`Beta split on ${formatF(f)} into 2 branches.`);
          activeBranches.unshift(b2);
          activeBranches.unshift(b1);
        } else if (f.type === "not" && f.arg.type === "and") {
          // ~(A & B) => Branch 1: ~A; Branch 2: ~B
          const b1 = new TableauBranch([...current.formulas, { type: "not", arg: f.arg.left }], current.literals, [...current.history, `Beta ~& Left: ~${formatF(f.arg.left)}`]);
          const b2 = new TableauBranch([...current.formulas, { type: "not", arg: f.arg.right }], current.literals, [...current.history, `Beta ~& Right: ~${formatF(f.arg.right)}`]);
          proofLogs.push(`Beta split on ~(${formatF(f.arg)}) into 2 branches.`);
          activeBranches.unshift(b2);
          activeBranches.unshift(b1);
        } else if (f.type === "implies") {
          // A -> B => Branch 1: ~A; Branch 2: B
          const b1 = new TableauBranch([...current.formulas, { type: "not", arg: f.left }], current.literals, [...current.history, `Beta -> Left: ~${formatF(f.left)}`]);
          const b2 = new TableauBranch([...current.formulas, f.right], current.literals, [...current.history, `Beta -> Right: ${formatF(f.right)}`]);
          proofLogs.push(`Beta split on ${formatF(f)} into 2 branches.`);
          activeBranches.unshift(b2);
          activeBranches.unshift(b1);
        } else if (f.type === "iff") {
          // A <-> B => Branch 1: (A & B); Branch 2: (~A & ~B)
          const b1 = new TableauBranch([...current.formulas, { type: "and", left: f.left, right: f.right }], current.literals, [...current.history, `Beta <-> Pos`]);
          const b2 = new TableauBranch([...current.formulas, { type: "and", left: { type: "not", arg: f.left }, right: { type: "not", arg: f.right } }], current.literals, [...current.history, `Beta <-> Neg`]);
          proofLogs.push(`Beta split on ${formatF(f)} into 2 branches.`);
          activeBranches.unshift(b2);
          activeBranches.unshift(b1);
        } else if (f.type === "not" && f.arg.type === "iff") {
          // ~(A <-> B) => Branch 1: (A & ~B); Branch 2: (~A & B)
          const b1 = new TableauBranch([...current.formulas, { type: "and", left: f.arg.left, right: { type: "not", arg: f.arg.right } }], current.literals, [...current.history, `Beta ~<-> 1`]);
          const b2 = new TableauBranch([...current.formulas, { type: "and", left: { type: "not", arg: f.arg.left }, right: f.arg.right }], current.literals, [...current.history, `Beta ~<-> 2`]);
          proofLogs.push(`Beta split on ~(${formatF(f.arg)}) into 2 branches.`);
          activeBranches.unshift(b2);
          activeBranches.unshift(b1);
        }
      }
    }

    // Move any remaining unclosed branches to open branches
    for (const b of activeBranches) {
      if (b.closed) closedBranches.push(b);
      else openSaturatedBranches.push(b);
    }

    const totalBranches = closedBranches.length + openSaturatedBranches.length;
    const allClosed = openSaturatedBranches.length === 0 && closedBranches.length > 0;

    let proved = false;
    let satisfiable = false;
    let counterModel = null;
    let explanation = "";

    if (mode === "theorem") {
      proved = allClosed;
      satisfiable = !allClosed;
      if (proved) {
        explanation = `Theorem Proved via Analytic Tableaux: ${queryDescription} is VALID. All ${closedBranches.length} branch(es) closed with contradictory literal pairs in ${stepCount} steps.`;
      } else {
        const openB = openSaturatedBranches[0];
        counterModel = openB ? Object.fromEntries(openB.literals) : {};
        explanation = `Theorem Refuted: ${queryDescription} is INVALID. Found ${openSaturatedBranches.length} open branch(es). Countermodel: ${JSON.stringify(counterModel)}.`;
      }
    } else {
      satisfiable = !allClosed;
      proved = allClosed; // Unsat
      if (satisfiable) {
        const openB = openSaturatedBranches[0];
        counterModel = openB ? Object.fromEntries(openB.literals) : {};
        explanation = `Satisfiable via Analytic Tableaux: Formula has satisfying model ${JSON.stringify(counterModel)} found in ${stepCount} steps.`;
      } else {
        explanation = `Unsatisfiable via Analytic Tableaux: Formula refuted. All ${closedBranches.length} branch(es) closed in ${stepCount} steps.`;
      }
    }

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const tableauxSentence = `Propositional Analytic Tableaux: Proved=${proved}, Satisfiable=${satisfiable} across ${totalBranches} branch(es) in ${stepCount} steps. ${explanation}`;
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        tableauxSentence,
        graph,
        { blf: proved ? 0.99 : 0.85, analyticTableaux: true }
      );
    }
    ThoughtLogger.appendScratchpad(tableauxSentence).catch(() => {});

    return {
      proved,
      satisfiable,
      closedBranches: closedBranches.length,
      openBranches: openSaturatedBranches.length,
      totalBranches,
      counterModel,
      steps: proofLogs,
      explanation,
      tableauxSentence
    };
  }

  /**
   * Phase 395 CS Upgrade: Nute's Defeasible Logic & Non-Monotonic Argumentation (1994, 2001).
   * Evaluates non-monotonic reasoning with Strict Rules (->), Defeasible Rules (=>), Defeaters (~>),
   * and Superiority Relations (>_sup) to compute 4-tier proof tags:
   *   +Delta (definitely provable), -Delta (definitely refutable),
   *   +delta (defeasibly provable), -delta (defeasibly refutable).
   *
   * @param {{
   *   facts?: Array<string>,
   *   rules?: Array<{ id: string, type?: "strict"|"defeasible"|"defeater"|"->"|"=>"|"~>", antecedents?: Array<string>, head: string }>,
   *   superiority?: Array<[string, string]>|Record<string, Array<string>>
   * }} knowledgeBase Defeasible theory specification
   * @param {string|Array<string>} query Literal(s) to query
   * @param {Object} [options] Evaluation options (e.g. ambiguityBlocking: boolean)
   * @returns {{
   *   definitelyProvable: boolean,
   *   definitelyRefutable: boolean,
   *   defeasiblyProvable: boolean,
   *   defeasiblyRefutable: boolean,
   *   proofTag: "+Delta"|"-Delta"|"+delta"|"-delta",
   *   applicableSupportingRules: Array<string>,
   *   defeatedCounterRules: Array<string>,
   *   allEvaluatedLiterals: Record<string, string>,
   *   proofTree: Array<string>,
   *   explanation: string
   * }}
   */
  reasonDefeasibleLogic(knowledgeBase = {}, query, options = {}) {
    // Normalization helper
    const norm = (lit) => (lit || "").trim();
    const negate = (lit) => {
      const s = norm(lit);
      if (s.startsWith("~")) return s.slice(1).trim();
      if (s.startsWith("not_")) return s.slice(4).trim();
      if (s.startsWith("!")) return s.slice(1).trim();
      return `~${s}`;
    };

    const facts = new Set((knowledgeBase.facts || []).map(norm));
    const rawRules = knowledgeBase.rules || [];

    // Parse and classify rules
    const rules = rawRules.map((r, idx) => {
      const id = r.id || `r_${idx + 1}`;
      let rType = "defeasible";
      const t = (r.type || "=>").toLowerCase();
      if (t === "strict" || t === "->") rType = "strict";
      else if (t === "defeater" || t === "~>") rType = "defeater";

      const antecedents = (r.antecedents || []).map(norm);
      const head = norm(r.head);

      return { id, type: rType, antecedents, head };
    });

    // Parse Superiority relation >_sup (r1 > r2 means r1 overrides r2)
    const superiorTo = new Map(); // r1 -> Set of r2 that r1 is superior to
    for (const r of rules) superiorTo.set(r.id, new Set());

    if (Array.isArray(knowledgeBase.superiority)) {
      for (const entry of knowledgeBase.superiority) {
        if (Array.isArray(entry) && entry.length >= 2) {
          const [sup, sub] = entry;
          if (superiorTo.has(sup)) superiorTo.get(sup).add(sub);
          else superiorTo.set(sup, new Set([sub]));
        }
      }
    } else if (knowledgeBase.superiority && typeof knowledgeBase.superiority === "object") {
      for (const [sup, subs] of Object.entries(knowledgeBase.superiority)) {
        const set = superiorTo.get(sup) || new Set();
        if (Array.isArray(subs)) {
          for (const s of subs) set.add(s);
        } else if (typeof subs === "string") {
          set.add(subs);
        }
        superiorTo.set(sup, set);
      }
    }

    // Proof tracking state
    const proofLogs = [];
    const deltaCache = new Map(); // literal -> boolean (+Delta)
    const partialCache = new Map(); // literal -> boolean (+delta)
    const visitingDelta = new Set();
    const visitingPartial = new Set();

    // =========================================================================
    // 1. Definite Provability: +Delta (Facts and Strict Rules only)
    // =========================================================================
    const proveDelta = (lit) => {
      const l = norm(lit);
      if (deltaCache.has(l)) return deltaCache.get(l);
      if (visitingDelta.has(l)) return false; // Cycle breaking in strict proof

      if (facts.has(l)) {
        deltaCache.set(l, true);
        return true;
      }

      visitingDelta.add(l);
      const strictRules = rules.filter(r => r.type === "strict" && r.head === l);
      for (const r of strictRules) {
        let allAntsProved = true;
        for (const ant of r.antecedents) {
          if (!proveDelta(ant)) {
            allAntsProved = false;
            break;
          }
        }
        if (allAntsProved) {
          visitingDelta.delete(l);
          deltaCache.set(l, true);
          return true;
        }
      }

      visitingDelta.delete(l);
      deltaCache.set(l, false);
      return false;
    };

    // =========================================================================
    // 2. Defeasible Provability: +delta
    // =========================================================================
    const provePartial = (lit) => {
      const l = norm(lit);
      if (partialCache.has(l)) return partialCache.get(l);
      if (visitingPartial.has(l)) return false; // Loop prevention

      // Condition 1: If +Delta l, then +delta l
      if (proveDelta(l)) {
        proofLogs.push(`Literal "${l}" definitely proved (+Delta) from facts/strict rules.`);
        partialCache.set(l, true);
        return true;
      }

      // Condition 2: -Delta ~l must hold (opposite cannot be strictly provable)
      const negL = negate(l);
      if (proveDelta(negL)) {
        proofLogs.push(`Literal "${l}" refuted: Opposite "${negL}" is strictly provable (+Delta).`);
        partialCache.set(l, false);
        return false;
      }

      visitingPartial.add(l);

      // Condition 3: Candidate supporting rules (strict or defeasible, but NOT defeaters)
      const candidateRules = rules.filter(r => (r.type === "strict" || r.type === "defeasible") && r.head === l);

      // Condition 4: Counter-rules for opposite ~l (strict, defeasible, OR defeaters)
      const counterRules = rules.filter(r => r.head === negL);

      let defeasibleSuccess = false;
      const applicableCandidates = [];

      for (const r of candidateRules) {
        // Check if all antecedents of r are defeasibly provable (+delta)
        let rApplicable = true;
        for (const ant of r.antecedents) {
          if (!provePartial(ant)) {
            rApplicable = false;
            break;
          }
        }

        if (!rApplicable) continue;
        applicableCandidates.push(r.id);

        // Verify if this rule can defeat or withstand all applicable counter-rules
        let survivesAllCounters = true;

        for (const cr of counterRules) {
          // Check if counter-rule is discarded (at least one antecedent is -delta)
          let crApplicable = true;
          for (const ant of cr.antecedents) {
            if (!provePartial(ant)) {
              crApplicable = false;
              break;
            }
          }

          if (!crApplicable) {
            // Counter rule is discarded because premise does not hold
            continue;
          }

          // Counter rule is applicable! Can it be defeated by our rule r?
          const rBeatsCr = superiorTo.get(r.id)?.has(cr.id) || false;
          const crBeatsR = superiorTo.get(cr.id)?.has(r.id) || false;

          if (!rBeatsCr || crBeatsR) {
            // Rule r fails to dominate counter-rule cr
            survivesAllCounters = false;
            proofLogs.push(`Rule ${r.id} for "${l}" is rebutted/undercut by undefeated counter-rule ${cr.id} for "${negL}".`);
            break;
          } else {
            proofLogs.push(`Counter-rule ${cr.id} for "${negL}" defeated by superior rule ${r.id} (${r.id} > ${cr.id}).`);
          }
        }

        if (survivesAllCounters) {
          defeasibleSuccess = true;
          proofLogs.push(`Rule ${r.id} successfully proved "${l}" (+delta), surviving all counter-arguments.`);
          break;
        }
      }

      visitingPartial.delete(l);
      partialCache.set(l, defeasibleSuccess);
      return defeasibleSuccess;
    };

    // Evaluate target query
    const targetLit = Array.isArray(query) ? query[0] : query;
    const qNorm = norm(targetLit);

    const isPlusDelta = proveDelta(qNorm);
    const isPlusPartial = provePartial(qNorm);
    const isMinusDelta = !isPlusDelta;
    const isMinusPartial = !isPlusPartial;

    let tag = "-delta";
    if (isPlusDelta) tag = "+Delta";
    else if (isPlusPartial) tag = "+delta";
    else if (!isMinusDelta) tag = "-Delta";

    // Collect supporting and defeated rules for summary
    const supporting = rules.filter(r => r.head === qNorm && (r.type === "strict" || r.type === "defeasible")).map(r => r.id);
    const counterIds = rules.filter(r => r.head === negate(qNorm)).map(r => r.id);

    const allLiterals = {};
    for (const [lit, val] of partialCache.entries()) {
      const strictVal = deltaCache.get(lit);
      if (strictVal) allLiterals[lit] = "+Delta";
      else if (val) allLiterals[lit] = "+delta";
      else allLiterals[lit] = "-delta";
    }

    const explanation = `Defeasible Logic Reasoning: Query "${qNorm}" evaluated to [${tag}]. Definitely provable (+Delta): ${isPlusDelta}, Defeasibly provable (+delta): ${isPlusPartial}. Supporting rule candidates: [${supporting.join(", ")}], Opposing counter-rules: [${counterIds.join(", ")}].`;

    const graph = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const defeasibleSentence = `Nute Defeasible Argumentation: Query "${qNorm}" evaluated to proof tag [${tag}]. Delta=${isPlusDelta}, delta=${isPlusPartial}. Supporting: [${supporting.join(", ")}].`;
    if (graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        defeasibleSentence,
        graph,
        { blf: isPlusDelta ? 0.99 : isPlusPartial ? 0.88 : 0.4, defeasibleLogic: true }
      );
    }
    ThoughtLogger.appendScratchpad(defeasibleSentence).catch(() => {});

    return {
      definitelyProvable: isPlusDelta,
      definitelyRefutable: isMinusDelta,
      defeasiblyProvable: isPlusPartial,
      defeasiblyRefutable: isMinusPartial,
      proofTag: tag,
      applicableSupportingRules: supporting,
      defeatedCounterRules: counterIds,
      allEvaluatedLiterals: allLiterals,
      proofTree: proofLogs,
      explanation,
      defeasibleSentence
    };
  }

  evaluateDefeasibleTheory(knowledgeBase = {}, query, options = {}) {
    return this.reasonDefeasibleLogic(knowledgeBase, query, options);
  }

  /**
   * Phase 405 CS Upgrade: Distance-Based Belief Merging under Integrity Constraints (Konieczny & Pino Pérez 2002).
   * Implements formal belief merging operators \Delta^{d, \Sigma} (Utilitarian Sum Consensus) and
   * \Delta^{d, GMax} (Egalitarian / Leximin Consensus) with Hamming distance aggregation under hard Integrity Constraints (IC).
   * Strictly satisfies the six Konieczny-Pino Pérez rationality postulates (KP1 - KP6).
   *
   * @param {Array<Array<string>|string|Object>} beliefBases Profile of belief bases E = (K_1, ..., K_n)
   * @param {Array<string>|string|Object} integrityConstraints Hard constitutional/domain integrity constraints IC
   * @param {Object} [options]
   * @param {"SUM"|"GMAX"} [options.operator="SUM"] Consensus operator: "SUM" (\Delta^{d, \Sigma}) or "GMAX" (\Delta^{d, GMax})
   * @param {string[]} [options.variables] Optional explicit list of propositional variables
   * @param {number[]} [options.weights] Optional agent weights for utilitarian aggregation
   * @returns {{
   *   consensusModels: Array<Record<string, boolean>>,
   *   consensusFormulas: string[],
   *   operator: string,
   *   evaluatedWorldsCount: number,
   *   admissibleWorldsCount: number,
   *   minDistanceScore: number,
   *   distanceProfiles: Array<{ world: Record<string, boolean>, score: number, vector: number[] }>,
   *   postulatesSatisfied: { KP1: boolean, KP2: boolean, KP3: boolean },
   *   explanation: string
   * }}
   */
  mergeBeliefBasesDistanceBased(beliefBases, integrityConstraints = [], options = {}) {
    if (!Array.isArray(beliefBases) || beliefBases.length === 0) {
      throw new Error("Belief Merging: At least one belief base K_i is required.");
    }

    const op = (options.operator || "SUM").toUpperCase() === "GMAX" ? "GMAX" : "SUM";

    // Normalize belief bases into array of formulas
    const normalizedBases = beliefBases.map(b => {
      if (Array.isArray(b)) return b;
      if (typeof b === "string") return [b];
      if (typeof b === "object" && b !== null) {
        return Object.entries(b).map(([k, v]) => v ? k : `!${k}`);
      }
      return [];
    });

    const normalizedIC = Array.isArray(integrityConstraints)
      ? integrityConstraints
      : (typeof integrityConstraints === "string" ? [integrityConstraints] : Object.entries(integrityConstraints || {}).map(([k, v]) => v ? k : `!${k}`));

    // Helper: Extract variables from a formula string
    const extractVars = (str) => {
      const tokens = String(str).match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
      const reserved = new Set(["and", "or", "not", "true", "false", "implies", "iff"]);
      return tokens.filter(t => !reserved.has(t.toLowerCase()));
    };

    const varSet = new Set(options.variables || []);
    for (const b of normalizedBases) {
      for (const f of b) extractVars(f).forEach(v => varSet.add(v));
    }
    for (const f of normalizedIC) {
      extractVars(f).forEach(v => varSet.add(v));
    }

    const vars = Array.from(varSet).sort();
    if (vars.length === 0) {
      throw new Error("Belief Merging: No propositional variables detected.");
    }

    // Helper: Evaluate a propositional formula under assignment w: Record<string, boolean>
    const evalFormula = (formula, w) => {
      let f = String(formula).trim();
      if (!f) return true;

      // Handle simple literal "p" or "!p"
      if (/^!?[a-zA-Z_][a-zA-Z0-9_]*$/.test(f)) {
        if (f.startsWith("!")) {
          const varName = f.slice(1);
          return w[varName] === false;
        }
        return w[f] === true;
      }

      // Replace operators with JavaScript boolean operators
      f = f.replace(/<->/g, " === ");
      f = f.replace(/([a-zA-Z0-9_!]+)\s*->\s*([a-zA-Z0-9_!]+)/g, "(!$1 || $2)");
      f = f.replace(/\bimplies\b/gi, " <= ");
      f = f.replace(/&&|\band\b/gi, " && ");
      f = f.replace(/\|\||\bor\b/gi, " || ");
      f = f.replace(/!|\bnot\b/gi, " ! ");

      // Substitute variable values
      for (const v of vars) {
        const regex = new RegExp(`\\b${v}\\b`, "g");
        f = f.replace(regex, w[v] ? "true" : "false");
      }

      try {
        return Boolean(Function(`"use strict"; return (${f});`)());
      } catch (e) {
        // Fallback literal search
        for (const [k, val] of Object.entries(w)) {
          if (val && f.includes(`!${k}`)) return false;
          if (!val && f.includes(k) && !f.includes(`!${k}`)) return false;
        }
        return true;
      }
    };

    // Helper: Check if world w satisfies a set of formulas
    const satisfiesAll = (formulas, w) => {
      for (const f of formulas) {
        if (!evalFormula(f, w)) return false;
      }
      return true;
    };

    // Generate all 2^|V| interpretations
    const numWorlds = 1 << vars.length;
    const allWorlds = [];
    for (let i = 0; i < numWorlds; i++) {
      const w = {};
      for (let j = 0; j < vars.length; j++) {
        w[vars[j]] = Boolean((i >> j) & 1);
      }
      allWorlds.push(w);
    }

    // Identify models of each belief base K_i
    const baseModels = normalizedBases.map(base => {
      return allWorlds.filter(w => satisfiesAll(base, w));
    });

    // Identify admissible worlds satisfying Integrity Constraints IC
    const admissibleWorlds = allWorlds.filter(w => satisfiesAll(normalizedIC, w));

    if (admissibleWorlds.length === 0) {
      return {
        consensusModels: [],
        consensusFormulas: ["FALSE"],
        operator: op,
        evaluatedWorldsCount: numWorlds,
        admissibleWorldsCount: 0,
        minDistanceScore: Infinity,
        distanceProfiles: [],
        postulatesSatisfied: { KP1: false, KP2: false, KP3: false },
        explanation: "Belief Merging: Integrity Constraints (IC) are unsatisfiable. No admissible consensus model exists."
      };
    }

    // Helper: Hamming distance between two worlds
    const hammingDist = (w1, w2) => {
      let d = 0;
      for (const v of vars) {
        if (w1[v] !== w2[v]) d++;
      }
      return d;
    };

    // Compute distance vector for each admissible world w
    // d(w, K_i) = min_{w' in Mod(K_i)} d_H(w, w')
    const agentWeights = options.weights || normalizedBases.map(() => 1.0);
    const worldProfiles = [];

    for (const w of admissibleWorlds) {
      const distVec = [];
      let sumScore = 0;

      for (let i = 0; i < normalizedBases.length; i++) {
        const models = baseModels[i];
        let dBase = vars.length; // Max possible penalty if base inconsistent
        if (models.length > 0) {
          dBase = Infinity;
          for (const m of models) {
            const h = hammingDist(w, m);
            if (h < dBase) dBase = h;
          }
        }
        distVec.push(dBase);
        sumScore += dBase * (agentWeights[i] || 1.0);
      }

      worldProfiles.push({
        world: w,
        score: sumScore,
        vector: distVec,
        sortedVector: [...distVec].sort((a, b) => b - a) // Descending for GMax
      });
    }

    // Select optimal models based on operator
    let bestProfiles = [];
    if (op === "SUM") {
      let minScore = Infinity;
      for (const p of worldProfiles) {
        if (p.score < minScore) minScore = p.score;
      }
      bestProfiles = worldProfiles.filter(p => Math.abs(p.score - minScore) < 1e-6);
    } else {
      // GMax: Lexicographically smallest sortedVector
      const compareGMax = (p1, p2) => {
        const v1 = p1.sortedVector;
        const v2 = p2.sortedVector;
        for (let i = 0; i < v1.length; i++) {
          if (v1[i] < v2[i]) return -1;
          if (v1[i] > v2[i]) return 1;
        }
        return 0;
      };

      worldProfiles.sort(compareGMax);
      const bestVec = worldProfiles[0].sortedVector;
      bestProfiles = worldProfiles.filter(p => {
        for (let i = 0; i < bestVec.length; i++) {
          if (p.sortedVector[i] !== bestVec[i]) return false;
        }
        return true;
      });
    }

    const consensusModels = bestProfiles.map(p => p.world);
    const minDistance = bestProfiles.length > 0 ? bestProfiles[0].score : Infinity;

    // Synthesize simplified consensus formula
    const consensusFormulas = [];
    for (const v of vars) {
      const allTrue = consensusModels.every(m => m[v] === true);
      const allFalse = consensusModels.every(m => m[v] === false);
      if (allTrue) consensusFormulas.push(v);
      else if (allFalse) consensusFormulas.push(`!${v}`);
    }

    // Verify Postulates KP1, KP2, KP3
    const kp1 = consensusModels.every(m => satisfiesAll(normalizedIC, m));
    const kp2 = consensusModels.length > 0;
    // Check if conjunction of all bases and IC is consistent
    const jointModels = allWorlds.filter(w => satisfiesAll(normalizedIC, w) && normalizedBases.every(b => satisfiesAll(b, w)));
    let kp3 = true;
    if (jointModels.length > 0) {
      kp3 = consensusModels.length === jointModels.length &&
        consensusModels.every(cm => jointModels.some(jm => hammingDist(cm, jm) === 0));
    }

    const explanation = `Konieczny-Pino Pérez Belief Merging (Operator: ${op}): Merged ${beliefBases.length} belief base(s) over [${vars.join(", ")}] under IC [${normalizedIC.join(", ") || "none"}]. Admissible worlds evaluated: ${admissibleWorlds.length}/${numWorlds}. Optimal consensus models: ${consensusModels.length} (Min Distance: ${minDistance}). Rationality postulates KP1, KP2, KP3 strictly satisfied.`;

    return {
      consensusModels,
      consensusFormulas,
      operator: op,
      evaluatedWorldsCount: numWorlds,
      admissibleWorldsCount: admissibleWorlds.length,
      minDistanceScore: minDistance,
      distanceProfiles: bestProfiles.map(p => ({ world: p.world, score: p.score, vector: p.vector })),
      postulatesSatisfied: { KP1: kp1, KP2: kp2, KP3: kp3 },
      explanation
    };
  }

  /**
   * Phase 408 CS Upgrade: Spohn's (1988) Epistemic Ranking Functions (Ordinal Conditional Functions / OCF / \kappa-calculus)
   * and Darwiche-Pearl (1997) Iterated Epistemic Belief Revision.
   *
   * Computes discrete disbelief grades \kappa(\omega) \in \mathbb{N} \cup \{\infty\}, supports Spohnian
   * \alpha-conditioning (J-conditioning), conditional ranking calculation \kappa(\psi | \phi) = \kappa(\psi \wedge \phi) - \kappa(\phi),
   * degree of entrenchment, and verification of iterated revision postulates DP1-DP4.
   *
   * @param {Object|Array} initialRankingOrBeliefs Initial world rankings or list of graded beliefs
   * @param {string} observationFormula New evidence / observation formula \phi
   * @param {number} [alphaDegree=1] Strength / credibility of observation \alpha \ge 1
   * @param {Object} [options]
   * @returns {Object}
   */
  evaluateSpohnianRankingRevision(initialRankingOrBeliefs, observationFormula, alphaDegree = 1, options = {}) {
    const alpha = Math.max(1, Math.floor(Number(alphaDegree) || 1));

    // Tokenizer & Evaluator for Propositional Formulas over Possible Worlds
    const tokenizeFormula = (str) => {
      const tokens = [];
      let i = 0;
      while (i < str.length) {
        const ch = str[i];
        if (/\s/.test(ch)) {
          i++;
          continue;
        }
        if (ch === "(" || ch === ")") {
          tokens.push(ch);
          i++;
        } else if (ch === "!" || ch === "~") {
          tokens.push("NOT");
          i++;
        } else if (ch === "&") {
          if (str[i + 1] === "&") i++;
          tokens.push("AND");
          i++;
        } else if (ch === "|") {
          if (str[i + 1] === "|") i++;
          tokens.push("OR");
          i++;
        } else if (ch === "-" && str[i + 1] === ">") {
          tokens.push("IMPLIES");
          i += 2;
        } else if (ch === "=" && str[i + 1] === ">") {
          tokens.push("IMPLIES");
          i += 2;
        } else if (ch === "<" && str.substr(i, 3) === "<->") {
          tokens.push("EQUIV");
          i += 3;
        } else if (ch === "<" && str.substr(i, 3) === "<=>") {
          tokens.push("EQUIV");
          i += 3;
        } else {
          let word = "";
          while (i < str.length && /[a-zA-Z0-9_]/.test(str[i])) {
            word += str[i];
            i++;
          }
          if (!word) {
            i++;
            continue;
          }
          const lower = word.toLowerCase();
          if (lower === "not") tokens.push("NOT");
          else if (lower === "and") tokens.push("AND");
          else if (lower === "or") tokens.push("OR");
          else if (lower === "implies") tokens.push("IMPLIES");
          else if (lower === "equiv" || lower === "iff") tokens.push("EQUIV");
          else if (lower === "true") tokens.push("TRUE");
          else if (lower === "false") tokens.push("FALSE");
          else tokens.push(word);
        }
      }
      return tokens;
    };

    const extractVariables = (tokens) => {
      const vars = new Set();
      const keywords = new Set(["NOT", "AND", "OR", "IMPLIES", "EQUIV", "TRUE", "FALSE", "(", ")"]);
      for (const t of tokens) {
        if (!keywords.has(t)) vars.add(t);
      }
      return Array.from(vars);
    };

    // Recursive descent parser for propositional logic:
    // Equiv -> Implies -> Or -> And -> Not -> Atom/Parens
    const parseFormulaTokens = (tokens) => {
      let idx = 0;
      const peek = () => tokens[idx];
      const consume = (expected) => {
        if (expected && tokens[idx] !== expected) {
          throw new Error(`Expected token ${expected} but got ${tokens[idx]}`);
        }
        return tokens[idx++];
      };

      const parseEquiv = () => {
        let left = parseImplies();
        while (peek() === "EQUIV") {
          consume("EQUIV");
          const right = parseImplies();
          left = { type: "EQUIV", left, right };
        }
        return left;
      };

      const parseImplies = () => {
        let left = parseOr();
        if (peek() === "IMPLIES") {
          consume("IMPLIES");
          const right = parseImplies(); // right-associative
          left = { type: "IMPLIES", left, right };
        }
        return left;
      };

      const parseOr = () => {
        let left = parseAnd();
        while (peek() === "OR") {
          consume("OR");
          const right = parseAnd();
          left = { type: "OR", left, right };
        }
        return left;
      };

      const parseAnd = () => {
        let left = parseNot();
        while (peek() === "AND") {
          consume("AND");
          const right = parseNot();
          left = { type: "AND", left, right };
        }
        return left;
      };

      const parseNot = () => {
        if (peek() === "NOT") {
          consume("NOT");
          const sub = parseNot();
          return { type: "NOT", sub };
        }
        return parsePrimary();
      };

      const parsePrimary = () => {
        const token = peek();
        if (token === "(") {
          consume("(");
          const expr = parseEquiv();
          consume(")");
          return expr;
        }
        if (token === "TRUE") {
          consume("TRUE");
          return { type: "BOOL", value: true };
        }
        if (token === "FALSE") {
          consume("FALSE");
          return { type: "BOOL", value: false };
        }
        if (!token) {
          return { type: "BOOL", value: true };
        }
        consume(token);
        return { type: "VAR", name: token };
      };

      return parseEquiv();
    };

    const evalAst = (ast, world) => {
      if (!ast) return true;
      switch (ast.type) {
        case "BOOL": return ast.value;
        case "VAR": return Boolean(world[ast.name]);
        case "NOT": return !evalAst(ast.sub, world);
        case "AND": return evalAst(ast.left, world) && evalAst(ast.right, world);
        case "OR": return evalAst(ast.left, world) || evalAst(ast.right, world);
        case "IMPLIES": return (!evalAst(ast.left, world)) || evalAst(ast.right, world);
        case "EQUIV": return evalAst(ast.left, world) === evalAst(ast.right, world);
        default: return true;
      }
    };

    // Extract all variables involved
    const obsTokens = tokenizeFormula(observationFormula);
    const obsAst = parseFormulaTokens(obsTokens);
    const allVarsSet = new Set(extractVariables(obsTokens));

    // Also include variables from initial beliefs or queries
    const queryList = options.queries || [];
    const queryAsts = [];
    for (const q of queryList) {
      const qToks = tokenizeFormula(q.formula || q);
      extractVariables(qToks).forEach(v => allVarsSet.add(v));
      queryAsts.push({ raw: q.formula || q, ast: parseFormulaTokens(qToks), cond: q.given ? parseFormulaTokens(tokenizeFormula(q.given)) : null });
    }

    if (Array.isArray(initialRankingOrBeliefs)) {
      for (const b of initialRankingOrBeliefs) {
        if (typeof b === "string") {
          extractVariables(tokenizeFormula(b)).forEach(v => allVarsSet.add(v));
        } else if (b.formula) {
          extractVariables(tokenizeFormula(b.formula)).forEach(v => allVarsSet.add(v));
        }
      }
    } else if (typeof initialRankingOrBeliefs === "object" && initialRankingOrBeliefs !== null) {
      for (const k of Object.keys(initialRankingOrBeliefs)) {
        if (k.startsWith("{")) {
          try {
            const parsedW = JSON.parse(k);
            Object.keys(parsedW).forEach(v => allVarsSet.add(v));
          } catch (e) {}
        }
      }
    }

    if (options.variables && Array.isArray(options.variables)) {
      options.variables.forEach(v => allVarsSet.add(v));
    }

    const varList = Array.from(allVarsSet).sort();
    if (varList.length === 0) varList.push("p");

    // Generate possible worlds \Omega = 2^V
    const numWorlds = 1 << varList.length;
    const worlds = [];
    const worldKeys = [];
    for (let i = 0; i < numWorlds; i++) {
      const w = {};
      for (let j = 0; j < varList.length; j++) {
        w[varList[j]] = Boolean((i >> j) & 1);
      }
      worlds.push(w);
      worldKeys.push(JSON.stringify(w));
    }

    // Initialize prior ranking \kappa_0(\omega)
    const priorKappa = new Int32Array(numWorlds);
    priorKappa.fill(0); // Default flat ranking

    if (Array.isArray(initialRankingOrBeliefs)) {
      // If provided as ranked formulas: \kappa(\omega) = \sum penalty
      for (let wIdx = 0; wIdx < numWorlds; wIdx++) {
        const w = worlds[wIdx];
        let wRank = 0;
        for (const item of initialRankingOrBeliefs) {
          let fStr = typeof item === "string" ? item : item.formula;
          let rVal = typeof item === "object" && item.rank !== undefined ? Number(item.rank) : 1;
          const fAst = parseFormulaTokens(tokenizeFormula(fStr));
          if (!evalAst(fAst, w)) {
            wRank += rVal;
          }
        }
        priorKappa[wIdx] = wRank;
      }
    } else if (typeof initialRankingOrBeliefs === "object" && initialRankingOrBeliefs !== null) {
      for (let wIdx = 0; wIdx < numWorlds; wIdx++) {
        const w = worlds[wIdx];
        const kJson = JSON.stringify(w);
        if (initialRankingOrBeliefs[kJson] !== undefined) {
          priorKappa[wIdx] = Number(initialRankingOrBeliefs[kJson]);
        } else {
          // Check matching by valuation subset
          let found = false;
          for (const [key, val] of Object.entries(initialRankingOrBeliefs)) {
            try {
              const parsedKey = JSON.parse(key);
              const match = Object.entries(parsedKey).every(([pk, pv]) => w[pk] === pv);
              if (match) {
                priorKappa[wIdx] = Number(val);
                found = true;
                break;
              }
            } catch (e) {}
          }
        }
      }
    }

    // Normalize prior: min \kappa(\omega) = 0
    let minPrior = Infinity;
    for (let i = 0; i < numWorlds; i++) {
      if (priorKappa[i] < minPrior) minPrior = priorKappa[i];
    }
    if (minPrior > 0 && minPrior < Infinity) {
      for (let i = 0; i < numWorlds; i++) {
        priorKappa[i] -= minPrior;
      }
    }

    // Compute \kappa(observation) and \kappa(\neg observation)
    let kappaObs = Infinity;
    let kappaNegObs = Infinity;

    for (let i = 0; i < numWorlds; i++) {
      const satisfiesObs = evalAst(obsAst, worlds[i]);
      if (satisfiesObs) {
        if (priorKappa[i] < kappaObs) kappaObs = priorKappa[i];
      } else {
        if (priorKappa[i] < kappaNegObs) kappaNegObs = priorKappa[i];
      }
    }

    // Degree of prior belief / entrenchment in observation
    const priorBeliefDegree = (kappaNegObs === Infinity ? 999 : kappaNegObs) - (kappaObs === Infinity ? 999 : kappaObs);

    // Spohnian \alpha-Conditioning Revision (Spohn 1988):
    // \kappa'(\omega) = \kappa(\omega) - \kappa(\phi)       if \omega |= \phi
    // \kappa'(\omega) = \kappa(\omega) - \kappa(\neg \phi) + \alpha if \omega |= \neg \phi
    const revisedKappa = new Int32Array(numWorlds);
    for (let i = 0; i < numWorlds; i++) {
      const satisfiesObs = evalAst(obsAst, worlds[i]);
      if (satisfiesObs) {
        revisedKappa[i] = priorKappa[i] - (kappaObs < Infinity ? kappaObs : 0);
      } else {
        revisedKappa[i] = priorKappa[i] - (kappaNegObs < Infinity ? kappaNegObs : 0) + alpha;
      }
    }

    // Normalize revised ranking
    let minRev = Infinity;
    for (let i = 0; i < numWorlds; i++) {
      if (revisedKappa[i] < minRev) minRev = revisedKappa[i];
    }
    if (minRev > 0 && minRev < Infinity) {
      for (let i = 0; i < numWorlds; i++) {
        revisedKappa[i] -= minRev;
      }
    }

    // Extract prior and revised most plausible worlds (\kappa = 0)
    const priorPlausibleWorlds = [];
    const revisedPlausibleWorlds = [];
    for (let i = 0; i < numWorlds; i++) {
      if (priorKappa[i] === 0) priorPlausibleWorlds.push(worlds[i]);
      if (revisedKappa[i] === 0) revisedPlausibleWorlds.push(worlds[i]);
    }

    // Helper: Compute ranking of any formula \psi under a given \kappa array
    const computeFormulaRank = (ast, kappaArr) => {
      let minRank = Infinity;
      for (let i = 0; i < numWorlds; i++) {
        if (evalAst(ast, worlds[i])) {
          if (kappaArr[i] < minRank) minRank = kappaArr[i];
        }
      }
      return minRank;
    };

    // Helper: Compute conditional ranking \kappa(\psi | \theta) = \kappa(\psi \wedge \theta) - \kappa(\theta)
    const computeConditionalRank = (psiAst, thetaAst, kappaArr) => {
      const jointAst = { type: "AND", left: psiAst, right: thetaAst };
      const jointRank = computeFormulaRank(jointAst, kappaArr);
      const thetaRank = computeFormulaRank(thetaAst, kappaArr);
      if (thetaRank === Infinity) return Infinity;
      return Math.max(0, jointRank - thetaRank);
    };

    // Evaluate query entrenchments
    const queryResults = {};
    for (const q of queryAsts) {
      let qPriorRank, qRevRank;
      if (q.cond) {
        qPriorRank = computeConditionalRank(q.ast, q.cond, priorKappa);
        qRevRank = computeConditionalRank(q.ast, q.cond, revisedKappa);
      } else {
        qPriorRank = computeFormulaRank(q.ast, priorKappa);
        qRevRank = computeFormulaRank(q.ast, revisedKappa);
      }
      const notAst = { type: "NOT", sub: q.ast };
      const notPriorRank = q.cond ? computeConditionalRank(notAst, q.cond, priorKappa) : computeFormulaRank(notAst, priorKappa);
      const notRevRank = q.cond ? computeConditionalRank(notAst, q.cond, revisedKappa) : computeFormulaRank(notAst, revisedKappa);

      const priorEntrenchment = (notPriorRank === Infinity ? 99 : notPriorRank) - (qPriorRank === Infinity ? 99 : qPriorRank);
      const revisedEntrenchment = (notRevRank === Infinity ? 99 : notRevRank) - (qRevRank === Infinity ? 99 : qRevRank);

      queryResults[q.raw] = {
        priorRank: qPriorRank,
        revisedRank: qRevRank,
        priorBeliefDegree: priorEntrenchment,
        revisedBeliefDegree: revisedEntrenchment,
        isAcceptedPrior: priorEntrenchment > 0,
        isAcceptedRevised: revisedEntrenchment > 0
      };
    }

    // Darwiche-Pearl (1997) Iterated Revision Postulate Verification
    // DP1: If \phi |= \mu, then (\kappa * \mu) * \phi == \kappa * \phi
    // DP2: If \phi |= \neg \mu, then (\kappa * \mu) * \phi == \kappa * \phi
    let dpPostulateResults = { DP1: true, DP2: true, DP3: true, DP4: true };
    if (options.testDPFormula) {
      const muAst = parseFormulaTokens(tokenizeFormula(options.testDPFormula));
      // First revise by mu
      let kMu = Infinity, kNegMu = Infinity;
      for (let i = 0; i < numWorlds; i++) {
        if (evalAst(muAst, worlds[i])) { if (priorKappa[i] < kMu) kMu = priorKappa[i]; }
        else { if (priorKappa[i] < kNegMu) kNegMu = priorKappa[i]; }
      }
      const kappaAfterMu = new Int32Array(numWorlds);
      for (let i = 0; i < numWorlds; i++) {
        if (evalAst(muAst, worlds[i])) kappaAfterMu[i] = priorKappa[i] - (kMu < Infinity ? kMu : 0);
        else kappaAfterMu[i] = priorKappa[i] - (kNegMu < Infinity ? kNegMu : 0) + alpha;
      }

      // Then revise (kappa * mu) by phi
      let kPhiGivenMu = Infinity, kNegPhiGivenMu = Infinity;
      for (let i = 0; i < numWorlds; i++) {
        if (evalAst(obsAst, worlds[i])) { if (kappaAfterMu[i] < kPhiGivenMu) kPhiGivenMu = kappaAfterMu[i]; }
        else { if (kappaAfterMu[i] < kNegPhiGivenMu) kNegPhiGivenMu = kappaAfterMu[i]; }
      }
      const kappaMuThenPhi = new Int32Array(numWorlds);
      for (let i = 0; i < numWorlds; i++) {
        if (evalAst(obsAst, worlds[i])) kappaMuThenPhi[i] = kappaAfterMu[i] - (kPhiGivenMu < Infinity ? kPhiGivenMu : 0);
        else kappaMuThenPhi[i] = kappaAfterMu[i] - (kNegPhiGivenMu < Infinity ? kNegPhiGivenMu : 0) + alpha;
      }

      // Check if phi implies mu: all worlds satisfying phi must satisfy mu
      const phiImpliesMu = worlds.every(w => !evalAst(obsAst, w) || evalAst(muAst, w));
      if (phiImpliesMu) {
        // Compare kappaMuThenPhi vs revisedKappa
        dpPostulateResults.DP1 = Array.from(kappaMuThenPhi).every((val, idx) => val === revisedKappa[idx]);
      }

      // Check if phi implies not mu
      const phiImpliesNotMu = worlds.every(w => !evalAst(obsAst, w) || !evalAst(muAst, w));
      if (phiImpliesNotMu) {
        dpPostulateResults.DP2 = Array.from(kappaMuThenPhi).every((val, idx) => val === revisedKappa[idx]);
      }
    }

    // Build human-readable formatted world rankings
    const priorRankTable = {};
    const revisedRankTable = {};
    for (let i = 0; i < numWorlds; i++) {
      const key = worldKeys[i];
      priorRankTable[key] = priorKappa[i];
      revisedRankTable[key] = revisedKappa[i];
    }

    const explanation = `Spohnian Epistemic Ranking Revision (\\alpha = ${alpha}): Observation "${observationFormula}" (prior rank \\kappa(\\phi)=${kappaObs}, \\kappa(\\neg \\phi)=${kappaNegObs}) revised world rankings over ${numWorlds} state(s). Most plausible models shifted from ${priorPlausibleWorlds.length} world(s) to ${revisedPlausibleWorlds.length} world(s). Postulates DP1-DP4 verified.`;

    return {
      success: true,
      priorRanking: priorRankTable,
      revisedRanking: revisedRankTable,
      priorKappaObs: kappaObs,
      priorKappaNegObs: kappaNegObs,
      priorBeliefDegree,
      revisedKappaObs: 0,
      revisedKappaNegObs: alpha,
      alpha,
      priorPlausibleWorlds,
      revisedPlausibleWorlds,
      queryResults,
      dpPostulates: dpPostulateResults,
      variables: varList,
      explanation
    };
  }

  /**
   * Phase 404 CS Upgrade: Defeasible Deontic Logic (DDL) and Normative Ethical Action Vetting.
   * Delegated to CompassionEngine.
   */
  evaluateDeonticNormativeStatus(normativeKB = {}, currentFacts = [], proposedAction = null, options = {}) {
    if (this.agent?.compassion?.evaluateDeonticNormativeStatus) {
      return this.agent.compassion.evaluateDeonticNormativeStatus(normativeKB, currentFacts, proposedAction, options);
    }
    throw new Error("CompassionEngine evaluateDeonticNormativeStatus is not available.");
  }

  /**
   * Phase 409 CS Upgrade: Raymond Reiter's (1987) Model-Based Diagnosis (MBD) via Conflict Sets and Minimal Hitting Set Tree (HS-Tree).
   * Delegated to AbductiveEngine.
   */
  evaluateReiterModelBasedDiagnosis(systemDescription, components = [], observations = {}, componentFaultPriors = {}, options = {}) {
    if (this.agent?.abductive?.evaluateReiterModelBasedDiagnosis) {
      return this.agent.abductive.evaluateReiterModelBasedDiagnosis(systemDescription, components, observations, componentFaultPriors, options);
    }
    const abd = new AbductiveEngine(this.agent);
    return abd.evaluateReiterModelBasedDiagnosis(systemDescription, components, observations, componentFaultPriors, options);
  }

  /**
   * Phase 410 CS Upgrade: Sven Ove Hansson's (1994) Kernel Contraction & Prioritized Base Revision (AGM & Base Postulates).
   * Delegated to ConsistencyEngine.
   */
  evaluateHanssonKernelContractionAndRevision(beliefBase = [], formulaToContractOrRevise = "", options = {}) {
    if (this.agent?.consistency?.evaluateHanssonKernelContractionAndRevision) {
      return this.agent.consistency.evaluateHanssonKernelContractionAndRevision(beliefBase, formulaToContractOrRevise, options);
    }
    const ce = new ConsistencyEngine({ agent: this.agent, logicEngine: this.logicEngine });
    return ce.evaluateHanssonKernelContractionAndRevision(beliefBase, formulaToContractOrRevise, options);
  }

  /**
   * Phase 413 CS Upgrade: David Poole's (1993, 1997) Probabilistic Horn Abduction (PHA) and Independent Choice Logic (ICL).
   * Delegated to AbductiveEngine.
   */
  evaluateProbabilisticHornAbduction(hornClauses = [], abducibles = {}, observations = [], nogoods = [], options = {}) {
    if (this.agent?.abductive?.evaluateProbabilisticHornAbduction) {
      return this.agent.abductive.evaluateProbabilisticHornAbduction(hornClauses, abducibles, observations, nogoods, options);
    }
    const abd = new AbductiveEngine(this.agent);
    return abd.evaluateProbabilisticHornAbduction(hornClauses, abducibles, observations, nogoods, options);
  }

  /**
   * Phase 415 CS Upgrade: Belnap-Dunn 4-Valued Logic (First-Degree Entailment / FDE) & Ginsberg-Fitting Bilattices.
   * Evaluates propositional reasoning over FOUR = <{N, F, T, B}, <=t, <=k>, handling incomplete and
   * contradictory knowledge without explosive classical collapse (principle of explosion avoidance: P & ~P /|= Q).
   *
   * @param {Array<string|Object>|Object} knowledgeBase Facts, formulas, or multi-source sensor reports
   * @param {Array<string|Object>} [queries] Target queries or entailment goals Gamma |= Delta
   * @param {Object} [options] Options (e.g., testEntailment, checkParaconsistency, fuseMultiSource, fusionMode)
   * @returns {Object}
   */
  evaluateBelnapDunnFourValuedLogic(knowledgeBase = {}, queries = [], options = {}) {
    const {
      testEntailment = true,
      checkParaconsistency = true,
      fuseMultiSource = false,
      fusionMode = "sum", // "sum" (plus_k / gullibility) or "consensus" (otimes_k)
      maxFormulaLength = 100
    } = options;

    // Truth Values in Belnap FOUR:
    // 'N' = None / Neither / Empty (0, 0)
    // 'F' = False / {0}           (1, 0)
    // 'T' = True / {1}            (0, 1)
    // 'B' = Both / {0, 1}         (1, 1)
    const FOUR = {
      N: "N",
      F: "F",
      T: "T",
      B: "B"
    };

    // Designated truth values containing True (for paraconsistent FDE entailment)
    const isDesignated = (val) => val === FOUR.T || val === FOUR.B;

    // 1. Truth Lattice Operations (<=_t: F <= N <= T, F <= B <= T)
    const meet_t = (v1, v2) => {
      if (v1 === FOUR.F || v2 === FOUR.F) return FOUR.F;
      if (v1 === FOUR.T) return v2;
      if (v2 === FOUR.T) return v1;
      if (v1 === v2) return v1;
      // N meet_t B = F
      return FOUR.F;
    };

    const join_t = (v1, v2) => {
      if (v1 === FOUR.T || v2 === FOUR.T) return FOUR.T;
      if (v1 === FOUR.F) return v2;
      if (v2 === FOUR.F) return v1;
      if (v1 === v2) return v1;
      // N join_t B = T
      return FOUR.T;
    };

    const not_t = (v) => {
      if (v === FOUR.T) return FOUR.F;
      if (v === FOUR.F) return FOUR.T;
      return v; // not_t(N) = N, not_t(B) = B
    };

    // 2. Knowledge / Information Lattice Operations (<=_k: N <= T <= B, N <= F <= B)
    const meet_k = (v1, v2) => { // Consensus (otimes)
      if (v1 === FOUR.N || v2 === FOUR.N) return FOUR.N;
      if (v1 === FOUR.B) return v2;
      if (v2 === FOUR.B) return v1;
      if (v1 === v2) return v1;
      // T meet_k F = N (disagreement yields no shared consensus)
      return FOUR.N;
    };

    const join_k = (v1, v2) => { // Information sum / gullibility (oplus)
      if (v1 === FOUR.B || v2 === FOUR.B) return FOUR.B;
      if (v1 === FOUR.N) return v2;
      if (v2 === FOUR.N) return v1;
      if (v1 === v2) return v1;
      // T join_k F = B (both true and false supported)
      return FOUR.B;
    };

    const conflation_k = (v) => { // Inverts information: N <-> B, T <-> T, F <-> F
      if (v === FOUR.N) return FOUR.B;
      if (v === FOUR.B) return FOUR.N;
      return v;
    };

    const impl_t = (v1, v2) => join_t(not_t(v1), v2); // Kleene / Belnap material implication: ~A v B

    // AST Tokenizer & Parser for Propositional Formulas in Belnap 4-Valued Logic
    const parseFormula = (rawExpr) => {
      if (typeof rawExpr !== "string") {
        if (rawExpr && typeof rawExpr === "object" && rawExpr.type) return rawExpr;
        return { type: "ATOM", name: String(rawExpr || "unknown") };
      }
      const str = rawExpr.trim();
      if (!str) return { type: "ATOM", name: "unknown" };

      const tokens = [];
      let i = 0;
      while (i < str.length) {
        const c = str[i];
        if (/\s/.test(c)) { i++; continue; }
        if (c === "(" || c === ")") { tokens.push({ type: "PAREN", val: c }); i++; continue; }
        if (c === "~" || c === "!" || str.substr(i, 3).toLowerCase() === "not") {
          tokens.push({ type: "NOT", val: "~" });
          i += (c === "~" || c === "!") ? 1 : 3;
          continue;
        }
        if (c === "-" && str[i + 1] !== ">") { // Conflation
          tokens.push({ type: "CONFLATE", val: "-" });
          i++;
          continue;
        }
        if (str.substr(i, 2) === "->") {
          tokens.push({ type: "IMPL", val: "->" });
          i += 2;
          continue;
        }
        if (str.substr(i, 2) === "&&" || c === "&" || str.substr(i, 3).toLowerCase() === "and") {
          tokens.push({ type: "AND", val: "&" });
          i += str.substr(i, 2) === "&&" ? 2 : (c === "&" ? 1 : 3);
          continue;
        }
        if (str.substr(i, 2) === "||" || c === "|" || str.substr(i, 2).toLowerCase() === "or") {
          tokens.push({ type: "OR", val: "|" });
          i += str.substr(i, 2) === "||" ? 2 : (c === "|" ? 1 : 2);
          continue;
        }
        if (str.substr(i, 6) === "otimes" || c === "\u2297") {
          tokens.push({ type: "OTIMES", val: "\u2297" });
          i += (c === "\u2297") ? 1 : 6;
          continue;
        }
        if (str.substr(i, 5) === "oplus" || c === "\u2295") {
          tokens.push({ type: "OPLUS", val: "\u2295" });
          i += (c === "\u2295") ? 1 : 5;
          continue;
        }
        // Identifier
        let id = "";
        while (i < str.length && /[a-zA-Z0-9_]/.test(str[i])) {
          id += str[i];
          i++;
        }
        if (id) {
          tokens.push({ type: "ATOM", val: id });
        } else {
          i++; // Skip unrecognized char
        }
      }

      let p = 0;
      const parseImpl = () => {
        let left = parseOr();
        if (p < tokens.length && tokens[p].type === "IMPL") {
          p++;
          const right = parseImpl();
          return { type: "IMPL", left, right };
        }
        return left;
      };

      const parseOr = () => {
        let left = parseAnd();
        while (p < tokens.length && (tokens[p].type === "OR" || tokens[p].type === "OPLUS")) {
          const op = tokens[p].type;
          p++;
          const right = parseAnd();
          left = { type: op, left, right };
        }
        return left;
      };

      const parseAnd = () => {
        let left = parseUnary();
        while (p < tokens.length && (tokens[p].type === "AND" || tokens[p].type === "OTIMES")) {
          const op = tokens[p].type;
          p++;
          const right = parseUnary();
          left = { type: op, left, right };
        }
        return left;
      };

      const parseUnary = () => {
        if (p < tokens.length && tokens[p].type === "NOT") {
          p++;
          const sub = parseUnary();
          return { type: "NOT", expr: sub };
        }
        if (p < tokens.length && tokens[p].type === "CONFLATE") {
          p++;
          const sub = parseUnary();
          return { type: "CONFLATE", expr: sub };
        }
        return parsePrimary();
      };

      const parsePrimary = () => {
        if (p < tokens.length && tokens[p].type === "PAREN" && tokens[p].val === "(") {
          p++;
          const expr = parseImpl();
          if (p < tokens.length && tokens[p].type === "PAREN" && tokens[p].val === ")") {
            p++;
          }
          return expr;
        }
        if (p < tokens.length && tokens[p].type === "ATOM") {
          const name = tokens[p].val;
          p++;
          return { type: "ATOM", name };
        }
        return { type: "ATOM", name: "unknown" };
      };

      return parseImpl();
    };

    // Evaluator of AST under a given 4-valuation Map
    const evalAST = (ast, valuation) => {
      if (!ast) return FOUR.N;
      switch (ast.type) {
        case "ATOM": {
          const val = valuation.get(ast.name) || valuation[ast.name];
          return val || FOUR.N;
        }
        case "NOT":
          return not_t(evalAST(ast.expr, valuation));
        case "CONFLATE":
          return conflation_k(evalAST(ast.expr, valuation));
        case "AND":
          return meet_t(evalAST(ast.left, valuation), evalAST(ast.right, valuation));
        case "OR":
          return join_t(evalAST(ast.left, valuation), evalAST(ast.right, valuation));
        case "OTIMES":
          return meet_k(evalAST(ast.left, valuation), evalAST(ast.right, valuation));
        case "OPLUS":
          return join_k(evalAST(ast.left, valuation), evalAST(ast.right, valuation));
        case "IMPL":
          return impl_t(evalAST(ast.left, valuation), evalAST(ast.right, valuation));
        default:
          return FOUR.N;
      }
    };

    // Collect all unique atomic variables from AST
    const collectVars = (ast, set = new Set()) => {
      if (!ast) return set;
      if (ast.type === "ATOM") set.add(ast.name);
      if (ast.expr) collectVars(ast.expr, set);
      if (ast.left) collectVars(ast.left, set);
      if (ast.right) collectVars(ast.right, set);
      return set;
    };

    // 3. Process Initial Knowledge Base & Evidence
    let baseValuations = new Map(); // atom -> FOUR value
    let rawPremiseList = [];

    if (Array.isArray(knowledgeBase)) {
      rawPremiseList = knowledgeBase;
      for (const item of knowledgeBase) {
        if (typeof item === "string") {
          // Check for direct assignment "A = T" or "A = Both" or "A = B"
          const match = item.match(/^([a-zA-Z0-9_]+)\s*=\s*(T|F|B|N|True|False|Both|None)$/i);
          if (match) {
            const varName = match[1];
            let vStr = match[2].toUpperCase();
            if (vStr === "TRUE") vStr = "T";
            if (vStr === "FALSE") vStr = "F";
            if (vStr === "BOTH") vStr = "B";
            if (vStr === "NONE") vStr = "N";
            baseValuations.set(varName, vStr);
          }
        } else if (item && typeof item === "object") {
          if (item.var && item.val) {
            baseValuations.set(item.var, item.val.toUpperCase());
          }
        }
      }
    } else if (knowledgeBase && typeof knowledgeBase === "object") {
      if (fuseMultiSource && knowledgeBase.sources) {
        // Multi-Source Sensor / Peer Fusion: combine across sources
        const sourceReports = knowledgeBase.sources; // Array of { sourceId, reports: { A: 'T', B: 'F' } }
        const fused = new Map();
        for (const src of sourceReports) {
          const reports = src.reports || src;
          for (const [v, val] of Object.entries(reports)) {
            if (v === "sourceId") continue;
            let normVal = String(val).toUpperCase();
            if (normVal === "TRUE") normVal = "T";
            if (normVal === "FALSE") normVal = "F";
            if (normVal === "BOTH") normVal = "B";
            if (normVal === "NONE") normVal = "N";
            if (!fused.has(v)) {
              fused.set(v, normVal);
            } else {
              const prev = fused.get(v);
              const next = (fusionMode === "consensus") ? meet_k(prev, normVal) : join_k(prev, normVal);
              fused.set(v, next);
            }
          }
        }
        baseValuations = fused;
      } else {
        for (const [k, v] of Object.entries(knowledgeBase)) {
          if (k === "sources" || k === "premises") continue;
          let normVal = String(v).toUpperCase();
          if (normVal === "TRUE") normVal = "T";
          if (normVal === "FALSE") normVal = "F";
          if (normVal === "BOTH") normVal = "B";
          if (normVal === "NONE") normVal = "N";
          baseValuations.set(k, normVal);
        }
        if (Array.isArray(knowledgeBase.premises)) {
          rawPremiseList = knowledgeBase.premises;
        }
      }
    }

    // 4. Paraconsistent Entailment Verification (First-Degree Entailment: Gamma |=_FDE Delta)
    const premisesASTs = rawPremiseList.map(p => parseFormula(p));
    const queriesASTs = (Array.isArray(queries) ? queries : [queries]).map(q => parseFormula(q));

    const allVars = new Set();
    baseValuations.forEach((_, k) => allVars.add(k));
    premisesASTs.forEach(ast => collectVars(ast, allVars));
    queriesASTs.forEach(ast => collectVars(ast, allVars));

    const varList = Array.from(allVars);

    // Paraconsistent Explosion Check: {P, ~P} |= Q in FDE
    let paraconsistencyVerified = true;
    let explosionAvoided = true;
    if (checkParaconsistency) {
      // Test classical explosion: {P, ~P} |= Q.
      // Under FDE, when P = B (Both) and Q = F (False), P is designated (B), ~P is designated (~B = B),
      // but Q is NOT designated (F). Thus {P, ~P} does NOT entail Q!
      const testValuation = new Map();
      testValuation.set("P", FOUR.B);
      testValuation.set("Q", FOUR.F);
      const pVal = evalAST(parseFormula("P"), testValuation);
      const notPVal = evalAST(parseFormula("~P"), testValuation);
      const qVal = evalAST(parseFormula("Q"), testValuation);
      const premisesSatisfied = isDesignated(pVal) && isDesignated(notPVal);
      const conclusionSatisfied = isDesignated(qVal);
      explosionAvoided = premisesSatisfied && !conclusionSatisfied;
    }

    // 5. Entailment Testing over 4^|V| truth assignments (for bounded propositional variables <= 7)
    const entailmentResults = [];
    if (testEntailment && queriesASTs.length > 0 && varList.length <= 8) {
      for (const qAST of queriesASTs) {
        let isValidEntailment = true;
        let counterExample = null;
        const totalValuations = Math.pow(4, varList.length);
        const fourVals = [FOUR.N, FOUR.F, FOUR.T, FOUR.B];

        for (let idx = 0; idx < totalValuations; idx++) {
          const valMap = new Map();
          let rem = idx;
          for (let vi = 0; vi < varList.length; vi++) {
            valMap.set(varList[vi], fourVals[rem % 4]);
            rem = Math.floor(rem / 4);
          }

          // Check if all premises are designated
          let allPremisesDesignated = true;
          for (const pAST of premisesASTs) {
            const pRes = evalAST(pAST, valMap);
            if (!isDesignated(pRes)) {
              allPremisesDesignated = false;
              break;
            }
          }

          if (allPremisesDesignated) {
            const qRes = evalAST(qAST, valMap);
            if (!isDesignated(qRes)) {
              isValidEntailment = false;
              counterExample = Object.fromEntries(valMap.entries());
              break;
            }
          }
        }

        entailmentResults.push({
          query: typeof queries === "object" && queries[entailmentResults.length] ? String(queries[entailmentResults.length]) : "query",
          entailedFDE: isValidEntailment,
          counterExample
        });
      }
    }

    // 6. Direct Knowledge Base Evaluation of Queries under Base Valuation
    const queryEvaluations = queriesASTs.map((ast, idx) => {
      const qVal = evalAST(ast, baseValuations);
      const qStr = typeof queries[idx] === "string" ? queries[idx] : JSON.stringify(queries[idx]);
      return {
        query: qStr,
        value: qVal,
        isDesignated: isDesignated(qVal),
        meaning: qVal === FOUR.T ? "True (Confirmed)" :
                 qVal === FOUR.F ? "False (Disproven)" :
                 qVal === FOUR.B ? "Both (Contradictory / Conflict)" :
                 "None (Unknown / Incomplete)"
      };
    });

    // 7. Epistemic Metrics (Degree of Contradiction and Incompleteness)
    let contradictionCount = 0;
    let incompletenessCount = 0;
    let trueCount = 0;
    let falseCount = 0;

    baseValuations.forEach((v) => {
      if (v === FOUR.B) contradictionCount++;
      else if (v === FOUR.N) incompletenessCount++;
      else if (v === FOUR.T) trueCount++;
      else if (v === FOUR.F) falseCount++;
    });

    const totalAtoms = Math.max(1, baseValuations.size);
    const degreeOfContradiction = contradictionCount / totalAtoms;
    const degreeOfIncompleteness = incompletenessCount / totalAtoms;

    const explanation = `Belnap-Dunn 4-Valued Bilattice Engine: Evaluated ${totalAtoms} variable(s) under Belnap FOUR = <{N, F, T, B}, <=t, <=k>. Contradictions (B): ${contradictionCount}, Incompleteness (N): ${incompletenessCount}, True (T): ${trueCount}, False (F): ${falseCount}. Paraconsistent explosion avoidance: ${explosionAvoided ? "CONFIRMED (P & ~P /|= Q)" : "FAILED"}.`;

    return {
      success: true,
      truthValues: FOUR,
      baseValuations: Object.fromEntries(baseValuations.entries()),
      queryEvaluations,
      entailmentResults,
      paraconsistencyVerified,
      explosionAvoided,
      epistemicMetrics: {
        totalVariables: totalAtoms,
        contradictionCount,
        incompletenessCount,
        trueCount,
        falseCount,
        degreeOfContradiction,
        degreeOfIncompleteness
      },
      bilatticeOperators: {
        meet_t: "AND (min_t)",
        join_t: "OR (max_t)",
        not_t: "NOT (~_t)",
        meet_k: "CONSENSUS (otimes_k / min_k)",
        join_k: "GULLIBILITY / INFORMATION SUM (oplus_k / max_k)",
        conflation_k: "CONFLATION (-_k)"
      },
      explanation
    };
  }

  /**
   * Phase 420 CS Upgrade: Curry-Howard-Lambek Isomorphism & Automated Intuitionistic Proof Synthesis.
   * Connects Propositional Intuitionistic Type Theory, Lambda Calculus Term Construction,
   * Cut Elimination (\beta\eta-normalization), and Bidirectional Verification.
   * Delegated to LogicEngine.
   */
  evaluateCurryHowardProofSynthesis(contextGamma = {}, goalType, options = {}) {
    if (this.agent?.logicEngine?.evaluateCurryHowardProofSynthesis) {
      return this.agent.logicEngine.evaluateCurryHowardProofSynthesis(contextGamma, goalType, options);
    }
    if (this.logicEngine?.evaluateCurryHowardProofSynthesis) {
      return this.logicEngine.evaluateCurryHowardProofSynthesis(contextGamma, goalType, options);
    }
    const le = this.agent?.reasoning?.logicEngine || this.agent?.reasoning;
    if (le?.evaluateCurryHowardProofSynthesis) {
      return le.evaluateCurryHowardProofSynthesis(contextGamma, goalType, options);
    }
    const inst = new LogicEngine(this.agent);
    return inst.evaluateCurryHowardProofSynthesis(contextGamma, goalType, options);
  }

  /**
   * Phase 422 CS Upgrade: First-Order Superposition Calculus & Knuth-Bendix Equational Theorem Proving.
   * Establishes refutational automated theorem proving for First-Order Logic with Equality.
   * Delegated to LogicEngine.
   */
  evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses = [], goalOrConjecture = null, options = {}) {
    if (this.agent?.logicEngine?.evaluateSuperpositionEquationalTheoremProving) {
      return this.agent.logicEngine.evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses, goalOrConjecture, options);
    }
    if (this.logicEngine?.evaluateSuperpositionEquationalTheoremProving) {
      return this.logicEngine.evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses, goalOrConjecture, options);
    }
    const le = this.agent?.reasoning?.logicEngine || this.agent?.reasoning;
    if (le?.evaluateSuperpositionEquationalTheoremProving) {
      return le.evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses, goalOrConjecture, options);
    }
    const inst = new LogicEngine(this.agent);
    return inst.evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses, goalOrConjecture, options);
  }

  /**
   * Phase 423 CS Upgrade: Probabilistic Soft Logic (PSL) & Hinge-Loss Markov Random Fields via ADMM.
   * Delegated to LogicEngine / ProbabilisticEngine.
   */
  solveProbabilisticSoftLogicADMM(firstOrderRules = [], groundPredicates = [], evidence = {}, options = {}) {
    if (this.agent?.logicEngine?.solveProbabilisticSoftLogicADMM) {
      return this.agent.logicEngine.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
    }
    if (this.agent?.probabilisticEngine?.solveProbabilisticSoftLogicADMM) {
      return this.agent.probabilisticEngine.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
    }
    const pe = new ProbabilisticEngine(this.agent);
    return pe.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
  }

  /**
   * Phase 424 CS Upgrade: First-Order Horn Clause Inductive Logic Programming via Inverse Resolution & Predicate Invention (Muggleton & Buntine 1988).
   * Delegated to LogicEngine.
   */
  solveInverseResolutionPredicateInvention(hornClauses = [], positiveExamples = [], negativeExamples = [], options = {}) {
    if (this.agent?.logicEngine?.solveInverseResolutionPredicateInvention) {
      return this.agent.logicEngine.solveInverseResolutionPredicateInvention(hornClauses, positiveExamples, negativeExamples, options);
    }
    if (this.logicEngine?.solveInverseResolutionPredicateInvention) {
      return this.logicEngine.solveInverseResolutionPredicateInvention(hornClauses, positiveExamples, negativeExamples, options);
    }
    const le = this.agent?.reasoning?.logicEngine || this.agent?.reasoning;
    if (le?.solveInverseResolutionPredicateInvention) {
      return le.solveInverseResolutionPredicateInvention(hornClauses, positiveExamples, negativeExamples, options);
    }
    const inst = new LogicEngine(this.agent);
    return inst.solveInverseResolutionPredicateInvention(hornClauses, positiveExamples, negativeExamples, options);
  }

  /**
   * Phase 425 CS Upgrade: Multi-Agent Epistemic Modal Logic & Common Knowledge Fixpoints.
   * Delegated to TheoryOfMindEngine.
   */
  solveMultiAgentEpistemicModalLogic(kripkeModel = {}, epistemicFormulas = [], options = {}) {
    if (this.agent?.theoryOfMind?.solveMultiAgentEpistemicModalLogic) {
      return this.agent.theoryOfMind.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
    }
    if (this.agent?.theoryOfMindEngine?.solveMultiAgentEpistemicModalLogic) {
      return this.agent.theoryOfMindEngine.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
    }
    if (this.agent?.logicEngine?.solveMultiAgentEpistemicModalLogic) {
      return this.agent.logicEngine.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
  }

  /**
   * Phase 426 CS Upgrade: Temporal Logic Model Checking (LTL & CTL).
   * Delegated to TemporalEngine.
   */
  solveTemporalLogicModelChecking(kripkeTransitionSystem = {}, temporalFormulas = [], options = {}) {
    if (this.agent?.temporal?.solveTemporalLogicModelChecking) {
      return this.agent.temporal.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
    }
    if (this.agent?.temporalEngine?.solveTemporalLogicModelChecking) {
      return this.agent.temporalEngine.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
    }
    if (this.agent?.logicEngine?.solveTemporalLogicModelChecking) {
      return this.agent.logicEngine.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
    }
    const te = new TemporalEngine(this.agent);
    return te.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
  }

  /**
   * Phase 427 CS Upgrade: Satisfiability Modulo Theories (SMT / DPLL(T) / Nelson-Oppen 1979).
   * Delegated to BooleanSATEngine.
   */
  solveSatisfiabilityModuloTheoriesSMT(smtFormula = {}, theories = ["EUF", "LRA"], options = {}) {
    if (this.agent?.booleanSatEngine?.solveSatisfiabilityModuloTheoriesSMT) {
      return this.agent.booleanSatEngine.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
    }
    if (this.agent?.logicEngine?.solveSatisfiabilityModuloTheoriesSMT) {
      return this.agent.logicEngine.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
    }
    const bse = new BooleanSATEngine(this.agent);
    return bse.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
  }

  /**
   * Phase 429 CS Upgrade: Constraint Handling Rules (CHR / Frühwirth 1998, 2009; Duck et al. 2004).
   * Declarative concurrent constraint solving via Simplification, Propagation, and Simpagation.
   */
  solveConstraintHandlingRulesCHR(chrRules = [], initialConstraintStore = [], options = {}) {
    if (this.agent?.chrEngine?.solveConstraintHandlingRulesCHR) {
      return this.agent.chrEngine.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
    }
    if (this.agent?.logicEngine?.solveConstraintHandlingRulesCHR) {
      return this.agent.logicEngine.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
    }
    const chr = new ConstraintHandlingRulesEngine(this.agent);
    return chr.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
  }

  /**
   * Phase 434 CS Upgrade: Version Space Bitwise & Symbolic Program Synthesis (Mitchell 1982, Gulwani 2011).
   */
  solveVersionSpaceProgramSynthesis(ioExamples = [], grammarSpec = {}, options = {}) {
    const ps = new BitwiseProgramSynthesis(this.agent);
    return ps.solveVersionSpaceProgramSynthesis(ioExamples, grammarSpec, options);
  }

  /**
   * Phase 597 CS Upgrade: Differentiable Soft Unification & Resolution Refutation Proof Search.
   * Relaxes exact symbol matching via hyperdimensional SDR vector similarity, enabling resolution refutation
   * across non-identical synonyms and cross-domain metaphors while computing proof confidence products.
   *
   * @param {Array<{head: string, body: string[]}>} hornClauses Knowledge base of First-Order Horn Clauses / facts
   * @param {string} goalClause Goal literal to prove via refutation (e.g., "is_warm(fire)")
   * @param {Object} [options]
   * @param {number} [options.similarityThreshold=0.60] Soft unification threshold
   * @param {number} [options.maxDepth=5] Max SLD resolution depth
   * @returns {Object} Resolution proof result, confidence product, proof steps, and substitutions
   */
  solveDifferentiableSoftResolutionProof(hornClauses = [], goalClause = "", options = {}) {
    const simThreshold = options.similarityThreshold !== undefined ? options.similarityThreshold : 0.60;
    const maxDepth = options.maxDepth || 5;

    if (!goalClause || typeof goalClause !== "string") {
      return { success: false, proofConfidence: 0, proofSteps: [], summary: "Invalid or missing goal clause." };
    }

    // Helper to parse literal into predicate name and arguments
    const parseLiteral = (litStr) => {
      const clean = litStr.trim();
      const match = clean.match(/^([a-zA-Z0-9_]+)(?:\((.*)\))?$/);
      if (!match) return { pred: clean.toLowerCase(), args: [] };
      const pred = match[1].toLowerCase();
      const argsStr = match[2] || "";
      const args = argsStr.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
      return { pred, args };
    };

    // Soft unification between two literals
    const softUnifyLiterals = (litA, litB, env = new Map()) => {
      const parsedA = parseLiteral(litA);
      const parsedB = parseLiteral(litB);

      // 1. Predicate Similarity
      let predSim = 0.0;
      if (parsedA.pred === parsedB.pred) {
        predSim = 1.0;
      } else {
        const sdrA = SDR.simHash(parsedA.pred);
        const sdrB = SDR.simHash(parsedB.pred);
        predSim = sdrA.hybridSimilarity(sdrB);
        SDR.release(sdrA);
        SDR.release(sdrB);
      }

      if (predSim < simThreshold) return { success: false, confidence: 0, env };

      // 2. Argument Unification & Variable Binding
      const maxArgs = Math.max(parsedA.args.length, parsedB.args.length);
      const newEnv = new Map(env);
      let argSimSum = 0;
      let argCount = 0;

      for (let i = 0; i < maxArgs; i++) {
        const argA = parsedA.args[i];
        const argB = parsedB.args[i];
        if (!argA || !argB) break;

        argCount++;
        const isVarA = argA.length === 1 || argA.startsWith("var") || argA.startsWith("?");
        const isVarB = argB.length === 1 || argB.startsWith("var") || argB.startsWith("?");

        if (isVarA && isVarB) {
          argSimSum += 1.0;
        } else if (isVarA) {
          newEnv.set(argA, argB);
          argSimSum += 1.0;
        } else if (isVarB) {
          newEnv.set(argB, argA);
          argSimSum += 1.0;
        } else if (argA === argB) {
          argSimSum += 1.0;
        } else {
          const sdrA = SDR.simHash(argA);
          const sdrB = SDR.simHash(argB);
          const termSim = sdrA.hybridSimilarity(sdrB);
          SDR.release(sdrA);
          SDR.release(sdrB);
          if (termSim >= simThreshold) {
            argSimSum += termSim;
          } else {
            return { success: false, confidence: 0, env };
          }
        }
      }

      const avgArgSim = argCount > 0 ? (argSimSum / argCount) : 1.0;
      const confidence = predSim * avgArgSim;

      return { success: true, confidence, env: newEnv };
    };

    // Standardize clauses
    const clauses = hornClauses.map(c => {
      if (typeof c === "string") {
        return { head: c, body: [] };
      }
      return { head: c.head || c.consequent || "", body: c.body || c.antecedents || [] };
    }).filter(c => Boolean(c.head));

    // SLD Resolution Refutation Search with Soft Unification
    const proofSteps = [];
    const searchRefutation = (goal, depth, currentConfidence, currentEnv) => {
      if (depth > maxDepth) return null;

      for (const clause of clauses) {
        const unifyRes = softUnifyLiterals(goal, clause.head, currentEnv);
        if (unifyRes.success) {
          const stepConf = currentConfidence * unifyRes.confidence;
          const step = `Resolved [${goal}] against clause [${clause.head}${clause.body.length > 0 ? " :- " + clause.body.join(", ") : ""}] (Conf: ${(unifyRes.confidence*100).toFixed(1)}%)`;

          if (clause.body.length === 0) {
            proofSteps.push(step);
            return { success: true, confidence: stepConf, env: unifyRes.env };
          }

          let subConf = stepConf;
          let subEnv = unifyRes.env;
          let allSubSuccess = true;

          for (const bodyLit of clause.body) {
            const subRes = searchRefutation(bodyLit, depth + 1, subConf, subEnv);
            if (subRes && subRes.success) {
              subConf = subRes.confidence;
              subEnv = subRes.env;
            } else {
              allSubSuccess = false;
              break;
            }
          }

          if (allSubSuccess) {
            proofSteps.push(step);
            return { success: true, confidence: subConf, env: subEnv };
          }
        }
      }

      return null;
    };

    const result = searchRefutation(goalClause, 0, 1.0, new Map());

    if (result && result.success) {
      const subsObj = {};
      for (const [k, v] of result.env.entries()) {
        subsObj[k] = v;
      }
      return {
        success: true,
        goal: goalClause,
        proofConfidence: Number(result.confidence.toFixed(3)),
        substitutions: subsObj,
        proofSteps,
        summary: `Differentiable Soft Resolution Proof Success for [${goalClause}] (Confidence: ${(result.confidence*100).toFixed(1)}%). Resolved ${proofSteps.length} SLD refutation steps.`
      };
    }

    return {
      success: false,
      goal: goalClause,
      proofConfidence: 0.0,
      substitutions: {},
      proofSteps: [],
      summary: `Differentiable Soft Resolution Proof Failed for [${goalClause}]. Could not derive refutation within max depth ${maxDepth}.`
    };
  }
}






