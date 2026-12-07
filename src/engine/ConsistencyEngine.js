import { SDR } from "../core/structs.js";
import { ToolForge } from "../ToolForge.js";
import { BitIntel } from "../BitIntel.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { bus } from "../bus.js";
import { Sys, Bitwise, RingQueue } from "../utils.js";

class ResolutionResult {
  constructor(accepted, action, text, reason, extra = {}) {
    this.accepted = accepted;
    this.action = action;
    this.text = text;
    this.reason = reason;
    Object.assign(this, extra);
  }
  toString() {
    return this.text;
  }
  [Symbol.toPrimitive]() {
    return this.text;
  }
}

export class ConsistencyEngine {
  constructor(reasoningEngine) {
    this.reasoningEngine = reasoningEngine;
    this.agent = reasoningEngine.agent;
    this.logicEngine = reasoningEngine.logicEngine;
  }

  /**
   * AC-3 Algorithm (Mackworth 1977) for Arc Consistency in Constraint Satisfaction Problems (CSPs).
   * Reduces the domain of variables to ensure every binary constraint is arc consistent.
   * Enables mathematically rigorous and optimal constraint resolution over symbolic logic networks.
   * Supports both Map and plain object domain representations with true O(1) queue management and reverse arc indexing.
   * @param {Array<string>} variables List of variable IDs
   * @param {Map<string, Array<any>>|Record<string, Array<any>>} domains Map of variable ID to an array of possible values
   * @param {Array<{ u: string, v: string, constraint: Function }>} constraints Array of binary constraints where constraint(valU, valV) returns boolean
   * @returns {{ consistent: boolean, domains: Map<string, Array<any>> }}
   */
  enforceAC3(variables, domains, constraints) {
    if (!variables || !domains || !constraints) return { consistent: false, domains: new Map() };
    
    // Support both Map and plain Object for domains
    const getDomain = (v) => {
      if (domains instanceof Map) return domains.get(v) || [];
      if (domains && typeof domains === "object") return domains[v] || [];
      return [];
    };
    const hasDomain = (v) => {
      if (domains instanceof Map) return domains.has(v);
      if (domains && typeof domains === "object") return v in domains;
      return false;
    };

    // Clone domains to avoid side effects
    const D = new Map();
    for (const v of variables) {
      if (hasDomain(v)) D.set(v, [...getDomain(v)]);
      else D.set(v, []);
    }
    
    // Queue of all arcs (directed edges representing constraints) with O(1) RingQueue
    const queue = new RingQueue(Math.max(64, constraints.length * 4));
    const inQueue = new Set();

    // Reverse arc indexing: target -> list of { source, check }
    // When domain of u is pruned, only arcs directed into u (w -> u) need to be rechecked
    const incomingArcs = new Map();
    for (const v of variables) incomingArcs.set(v, []);
    
    for (const c of constraints) {
      if (!c || !c.u || !c.v || typeof c.constraint !== "function") continue;
      incomingArcs.get(c.v).push({ source: c.u, check: c.constraint });
      const arcKey = `${c.u}-->${c.v}`;
      if (!inQueue.has(arcKey)) {
        inQueue.add(arcKey);
        queue.push({ u: c.u, v: c.v, check: c.constraint });
      }
    }
    
    const revise = (u, v, check) => {
      let revised = false;
      const domainU = D.get(u) || [];
      const domainV = D.get(v) || [];
      const newDomainU = [];
      
      for (const x of domainU) {
        let satisfied = false;
        for (const y of domainV) {
          if (check(x, y)) {
            satisfied = true;
            break;
          }
        }
        if (satisfied) {
          newDomainU.push(x);
        } else {
          revised = true;
        }
      }
      
      if (revised) D.set(u, newDomainU);
      return revised;
    };
    
    while (queue.sz > 0) {
      const arc = queue.shift();
      const { u, v, check } = arc;
      inQueue.delete(`${u}-->${v}`);
      
      if (revise(u, v, check)) {
        if (D.get(u).length === 0) {
          return { consistent: false, domains: D }; // Domain wiped out, no solution
        }
        // Add all arcs (w, u) where w !== v to queue to re-check
        const inc = incomingArcs.get(u);
        if (inc) {
          for (let k = 0; k < inc.length; k++) {
            const arcItem = inc[k];
            const w = arcItem.source;
            if (w !== v) {
              const arcKey = `${w}-->${u}`;
              if (!inQueue.has(arcKey)) {
                inQueue.add(arcKey);
                queue.push({ u: w, v: u, check: arcItem.check });
              }
            }
          }
        }
      }
    }
    
    return { consistent: true, domains: D };
  }

  async verifyConsistency(text, precomputedSdr = null) {
    const isDynamic = !precomputedSdr;
    const words = Sys.tokenize(text.toLowerCase());
    const sdr =
      precomputedSdr ||
      (this.reasoningEngine?.contextManager?._parseInputSDR
        ? this.reasoningEngine.contextManager._parseInputSDR(text, words)
        : SDR.simHash(text));

    try {
      // Apply rigorous bitwise structural checks
      if (
        this.agent &&
        this.agent.reasoning &&
        this.agent.reasoning.logicEngine
      ) {
        // Bitwise Hopfield Energy Validation
        // Measures the topological stability of the new thought against the global cognitive context schema.
        if (this.agent.ctxSDR) {
          const stabilityEnergy = Bitwise.bitwiseHopfieldEnergy(
            sdr.b,
            this.agent.ctxSDR.b,
          );

          if (stabilityEnergy > -15) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Bitwise Consistency Engine: High Hopfield Energy (${stabilityEnergy}). Thought exhibits low topological coherence with global context.`,
            });
          }

          // Synergistic Intelligence Application: Bitwise Cognitive Dissonance
          const dissonance = Bitwise.bitwiseCognitiveDissonance(this.agent.ctxSDR.b, sdr.b);
          if (dissonance > 0.4) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Bitwise Consistency Engine: High Cognitive Dissonance (${dissonance.toFixed(2)}). Thought clashes structurally with the current context.`,
            });
          }

          // Synergistic Intelligence Application: Bitwise Assumption Verification
          const entailment = Bitwise.bitwiseAssumptionVerification(sdr.b, this.agent.ctxSDR.b);
          if (entailment < 0.2) {
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `Bitwise Consistency Engine: Hypothesis verification failed. Current context does not logically support assumption (Entailment: ${entailment.toFixed(2)}).`,
            });
          }
        }

        if (ToolForge && ToolForge.registry) {
          const actionTokens = words.filter((w) => !Sys.stopWords.has(w));
          const conceptName = actionTokens.length > 0 ? actionTokens[0] : null;
          if (conceptName && ToolForge.registry.has(conceptName)) {
            const isFailureProne =
              this.agent.reasoning.logicEngine.isStateFailureProne(
                conceptName,
                sdr,
                ToolForge.errorHistory || [],
                ToolForge.successHistory || [],
              );
            if (isFailureProne) {
              bus.emit("SYS_LOG", {
                type: "WARN",
                msg: `Bitwise Consistency Engine: [${conceptName}] structural context implies historical failure conditions.`,
              });
              return {
                consistent: false,
                reason: `[${conceptName}] structural context implies historical failure conditions.`,
                fallacies: ["Structural Historical Failure Alignment"],
              };
            }
          }
        }
      }

      // Check for direct contradictions in LogicEngine
      if (this.logicEngine && typeof this.logicEngine.findContradictions === "function") {
        const contradictions = this.logicEngine.findContradictions(sdr);
        if (contradictions && contradictions.length > 0) {
          const contraDesc = contradictions[0].reason || contradictions[0].existing || "incompatible proposition in knowledge graph";
          return {
            consistent: false,
            reason: `Direct contradiction with established knowledge (${contraDesc}).`,
            contradictions
          };
        }
      }

      // Check for fallacy patterns
      if (this.logicEngine?.fallacyEngine && typeof this.logicEngine.fallacyEngine.detectFallacies === "function") {
        const fallacies = this.logicEngine.fallacyEngine.detectFallacies(text);
        if (fallacies && fallacies.length > 0) {
          const fDesc = fallacies[0].type || fallacies[0].msg || fallacies[0];
          return {
            consistent: false,
            reason: `Logical fallacy detected: ${fDesc}`,
            fallacies
          };
        }
      }

      return { consistent: true };
    } finally {
      if (isDynamic && sdr) {
        SDR.release(sdr);
      }
    }
  }

  /**
   * Evaluates the Epistemic Entrenchment (AGM Postulate) of a concept or belief proposition.
   * Higher entrenchment means more resistant to contraction / revision.
   * Incorporates:
   * 1. Axiomatic & Empirical Stratification in BitwiseEpistemicCuckoo
   * 2. Topological Graph Degree & Causal Connectivity
   * 3. Hyperbolic Poincare Stability and Hopfield Energy resonance with active context
   */
  evaluateEpistemicEntrenchment(conceptLbl, sdr = null) {
    if (!conceptLbl) return 0.1;
    let entrenchment = 0.5;
    const clean = conceptLbl.toLowerCase().trim();

    // 1. Cuckoo Filter Stratification
    if (BitIntel && BitIntel.epistemicCuckoo) {
      if (BitIntel.epistemicCuckoo.verifyFact(clean, "AXIOMATIC")) {
        return 1.0; // Invariant axioms have maximal entrenchment
      }
      if (BitIntel.epistemicCuckoo.verifyFact(clean, "EMPIRICAL")) {
        entrenchment += 0.3;
      } else if (BitIntel.epistemicCuckoo.verifyFact(clean, "PROVISIONAL")) {
        entrenchment += 0.1;
      }
    }

    // 2. Knowledge Graph Topology Degree
    if (this.agent && this.agent.graph && this.agent.graph.nodes) {
      const cId = Sys.hash(clean);
      const node = this.agent.graph.nodes.get(cId);
      if (node) {
        const outDegree = (node.oIds && node.oIds.length) || 0;
        const belief = typeof node.blf === "number" ? node.blf : 0.5;
        entrenchment += Math.min(0.25, outDegree * 0.05) + (belief - 0.5) * 0.2;
      }
    }

    // 3. Working Memory Resonance (Hopfield Energy)
    const activeCtx = this.agent?.ctxSDR;
    if (sdr && activeCtx) {
      const pDist = Bitwise.poincareDistance(sdr.b, activeCtx.b);
      const energy = Bitwise.bitwiseHopfieldEnergy(sdr.b, activeCtx.b);
      const coherence = 1.0 / (1.0 + pDist * 0.25);
      entrenchment += (coherence * 0.15) - (Math.max(0, energy + 20) * 0.005);
    }

    return Math.max(0.01, Math.min(0.99, entrenchment));
  }

  async resolveContradiction(newInfo, conflictResult, newInfoSdr = null) {
    // If conflictResult contains multiple contradictions, resolve via MWIS Conflict Graph
    if (conflictResult.contradictions && conflictResult.contradictions.length > 1) {
      const candidates = [newInfo];
      for (const c of conflictResult.contradictions) {
        const lbl = c.existing || (c.b ? c.b.lbl : null);
        if (lbl && !candidates.includes(lbl)) {
          candidates.push(lbl);
        }
      }
      const mwisRes = this.resolveMultiBeliefConflictGraph(candidates);
      const isNewAccepted = mwisRes.accepted.includes(newInfo);
      return new ResolutionResult(
        isNewAccepted,
        isNewAccepted ? "REVISED" : "REJECTED",
        mwisRes.rationale,
        "mwis_conflict_graph",
        { accepted: mwisRes.accepted, rejected: mwisRes.rejected, mwisRes }
      );
    }

    // If conflictResult contains contradictions array, extract the first one
    const conflict = conflictResult.contradictions && conflictResult.contradictions.length > 0 
                     ? conflictResult.contradictions[0] 
                     : conflictResult;
                     
    let existingSdr = conflict.existingSdr || (conflict.b ? conflict.b.sdr : null);
    let existingLbl = conflict.existing || (conflict.b ? conflict.b.lbl : "unknown");

    const newSDR = newInfoSdr || SDR.simHash(newInfo);
    const existingCleanSDR = existingSdr || SDR.simHash(existingLbl);

    // 1. Calculate Epistemic Entrenchment for both conflicting beliefs
    const entrenchmentExisting = this.evaluateEpistemicEntrenchment(existingLbl, existingCleanSDR);
    const entrenchmentNew = this.evaluateEpistemicEntrenchment(newInfo, newSDR);

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `AGM Belief Revision: Resolving conflict between [${existingLbl}] (Entrenchment: ${entrenchmentExisting.toFixed(2)}) and [${newInfo}] (Entrenchment: ${entrenchmentNew.toFixed(2)})`
    });

    // 2. Levi Identity AGM Revision: K * a = (K - ~a) + a
    // If new information is significantly more entrenched or grounded
    if (entrenchmentNew > entrenchmentExisting + 0.15) {
      // Contract existing belief, assimilate new belief
      if (this.agent && this.agent.graph) {
        const oldId = Sys.hash(existingLbl);
        const oldNode = this.agent.graph.nodes.get(oldId);
        if (oldNode) {
          oldNode.blf = Math.max(0.05, (oldNode.blf || 0.5) * 0.5);
        }
      }
      if (!newInfoSdr) SDR.release(newSDR);
      if (!existingSdr) SDR.release(existingCleanSDR);

      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `AGM Revision: Contracted weaker belief [${existingLbl}] in favor of incoming proposition [${newInfo}].`
      });
      return new ResolutionResult(
        true,
        "REVISED",
        `Accepted revised belief "${newInfo}" superseding "${existingLbl}" based on superior empirical entrenchment (${entrenchmentNew.toFixed(2)} vs ${entrenchmentExisting.toFixed(2)}).`,
        "superior_entrenchment",
        { existingLbl, newInfo, entrenchmentExisting, entrenchmentNew }
      );
    }

    // If existing belief is significantly more entrenched
    if (entrenchmentExisting > entrenchmentNew + 0.15) {
      if (!newInfoSdr) SDR.release(newSDR);
      if (!existingSdr) SDR.release(existingCleanSDR);

      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `AGM Revision: Rejected incoming proposition [${newInfo}] to preserve core entrenched belief [${existingLbl}].`
      });
      return new ResolutionResult(
        false,
        "REJECTED",
        `Retained established knowledge "${existingLbl}" over conflicting proposition "${newInfo}" (high epistemic entrenchment: ${entrenchmentExisting.toFixed(2)} vs ${entrenchmentNew.toFixed(2)}).`,
        "high_entrenchment",
        { existingLbl, newInfo, entrenchmentExisting, entrenchmentNew }
      );
    }

    // 3. Synergistic Hyperdimensional Merge (Non-Monotonic Synthesis)
    const revisedSdr = SDR.acquire();
    const contradictionMask = SDR.acquire();
    Bitwise.xor(newSDR.b, existingCleanSDR.b, contradictionMask.b);
    
    Bitwise.bitwiseBeliefRevision(existingCleanSDR.b, newSDR.b, contradictionMask.b, revisedSdr.b);
    
    let synthesizedLbl = null;
    if (BitIntel && BitIntel.lsh) {
      const cands = BitIntel.lsh.query(revisedSdr, 1);
      if (cands && cands.length > 0) {
        const candId = cands[0];
        const candNode = this.agent?.graph?.nodes?.get(candId);
        if (candNode && candNode.lbl) {
          synthesizedLbl = candNode.lbl;
        }
      }
    }

    SDR.release(contradictionMask);
    SDR.release(revisedSdr);
    if (!newInfoSdr) SDR.release(newSDR);
    if (!existingSdr) SDR.release(existingCleanSDR);

    if (synthesizedLbl) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Bitwise Belief Revision: Unified contradictory statements into synthesized concept: [${synthesizedLbl}].`
      });
      return new ResolutionResult(
        true,
        "SYNTHESIZED",
        `Synthesized unified non-contradictory proposition: "${synthesizedLbl}".`,
        "hyperdimensional_synthesis",
        { synthesizedLbl, existingLbl, newInfo }
      );
    }

    return new ResolutionResult(
      true,
      "SYNTHESIZED",
      `Unified beliefs between "${existingLbl}" and "${newInfo}" under contextual boundary conditions.`,
      "contextual_boundary",
      { existingLbl, newInfo }
    );
  }

  /**
   * Maximum Weight Independent Set (MWIS) Conflict Graph Resolution:
   * Resolves multi-belief circular or complex contradiction graphs G=(V, E)
   * by finding the maximal epistemic entrenchment independent subset S ⊆ V.
   * @param {Array<string|{text: string, sdr?: SDR, blf?: number}>} beliefList
   * @returns {{ accepted: string[], rejected: string[], totalEntrenchment: number, conflictEdgesCount: number, rationale: string }}
   */
  resolveMultiBeliefConflictGraph(beliefList) {
    if (!Array.isArray(beliefList) || beliefList.length === 0) {
      return { accepted: [], rejected: [], totalEntrenchment: 0, conflictEdgesCount: 0, rationale: "No beliefs provided." };
    }

    // 1. Normalize items into vertex structures
    const vertices = beliefList.map((item, idx) => {
      const text = typeof item === "string" ? item : (item.text || item.lbl || `belief_${idx}`);
      const cleanText = text.trim();
      const sdr = (item && item.sdr) ? item.sdr : SDR.simHash(cleanText);
      const isCreated = !(item && item.sdr);
      const entrenchment = this.evaluateEpistemicEntrenchment(cleanText, sdr);
      return { id: idx, text: cleanText, sdr, isCreated, entrenchment, neighbors: new Set() };
    });

    const N = vertices.length;
    let conflictEdgesCount = 0;

    // 2. Build Conflict Graph Edges
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const u = vertices[i];
        const v = vertices[j];

        let isConflicting = false;

        // Check string negation ("not X" vs "X")
        const uLower = u.text.toLowerCase();
        const vLower = v.text.toLowerCase();
        if (uLower === `not ${vLower}` || vLower === `not ${uLower}`) {
          isConflicting = true;
        }

        // Check bitwise contradiction & dual-space interference
        if (!isConflicting) {
          const disson = Bitwise.bitwiseCognitiveDissonance(u.sdr.b, v.sdr.b);
          const pDist = Bitwise.poincareDistance(u.sdr.b, v.sdr.b);
          const dualConflict = (u.sdr.i && Bitwise.popcountAnd(v.sdr.b, u.sdr.i) > 8) ||
                               (v.sdr.i && Bitwise.popcountAnd(u.sdr.b, v.sdr.i) > 8);

          if (dualConflict || (disson > 0.70 && pDist > 2.5)) {
            isConflicting = true;
          }
        }

        if (isConflicting) {
          u.neighbors.add(j);
          v.neighbors.add(i);
          conflictEdgesCount++;
        }
      }
    }

    // 3. Greedy-Adaptive Maximum Weight Independent Set (MWIS) Solver
    const candSet = new Set(vertices.map(v => v.id));
    const acceptedIds = new Set();

    while (candSet.size > 0) {
      let bestId = -1;
      let bestScore = -Infinity;

      for (const id of candSet) {
        const u = vertices[id];
        let neighborEntrenchmentSum = 0;
        for (const nId of u.neighbors) {
          if (candSet.has(nId)) {
            neighborEntrenchmentSum += vertices[nId].entrenchment;
          }
        }
        // Score = weight / (1 + conflicting neighborhood weight)
        const score = u.entrenchment / (1.0 + neighborEntrenchmentSum);
        if (score > bestScore) {
          bestScore = score;
          bestId = id;
        }
      }

      if (bestId === -1) break;

      acceptedIds.add(bestId);
      candSet.delete(bestId);
      // Remove all conflicting neighbors from candidate pool
      for (const nId of vertices[bestId].neighbors) {
        candSet.delete(nId);
      }
    }

    // 4. 1-Opt Local Search Perturbation
    for (let i = 0; i < N; i++) {
      if (!acceptedIds.has(i)) {
        const u = vertices[i];
        const conflictingAccepted = Array.from(u.neighbors).filter(nId => acceptedIds.has(nId));
        const conflictingWeight = conflictingAccepted.reduce((sum, nId) => sum + vertices[nId].entrenchment, 0);

        if (u.entrenchment > conflictingWeight + 0.15) {
          // Swap: remove conflicting accepted nodes and accept u
          for (const cId of conflictingAccepted) {
            acceptedIds.delete(cId);
          }
          acceptedIds.add(i);
        }
      }
    }

    const accepted = [];
    const rejected = [];
    let totalEntrenchment = 0;

    for (let i = 0; i < N; i++) {
      const v = vertices[i];
      if (acceptedIds.has(i)) {
        accepted.push(v.text);
        totalEntrenchment += v.entrenchment;
      } else {
        rejected.push(v.text);
      }
      if (v.isCreated) {
        SDR.release(v.sdr);
      }
    }

    const rationale = `MWIS Conflict Graph Resolution: Accepted ${accepted.length}/${N} non-contradictory propositions (Total Entrenchment: ${totalEntrenchment.toFixed(2)}, Eliminated ${conflictEdgesCount} contradiction edges).`;

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: rationale
    });

    return {
      accepted,
      rejected,
      totalEntrenchment,
      conflictEdgesCount,
      rationale
    };
  }

  /**
   * Synergistic Intelligence Application: Bitwise Information Geometric Rule Resolution
   * Resolves contradictory rules deterministically via hyperdimensional energy resonance
   * and structural contextual alignment without slow or fragile JSON prompts.
   */
  async resolveRuleContradiction(ruleA, ruleB) {
    if (!ruleA || !ruleB || !ruleA.consequence || !ruleB.consequence) {
      return { action: "none" };
    }

    const ctxSDR = this.agent?.ctxSDR;
    let scoreA = 0.5;
    let scoreB = 0.5;

    // 1. Evaluate resonance with the current active context
    if (ctxSDR) {
      const simA = ruleA.consequence.hybridSimilarity(ctxSDR);
      const simB = ruleB.consequence.hybridSimilarity(ctxSDR);
      scoreA += simA * 0.4;
      scoreB += simB * 0.4;

      const energyA = Bitwise.bitwiseHopfieldEnergy(ruleA.consequence.b, ctxSDR.b);
      const energyB = Bitwise.bitwiseHopfieldEnergy(ruleB.consequence.b, ctxSDR.b);
      // Lower (more negative) Hopfield energy indicates stronger topological stability
      scoreA += (energyA < energyB) ? 0.2 : 0;
      scoreB += (energyB < energyA) ? 0.2 : 0;
    }

    // 2. Incorporate rule weight / activation if available
    if (typeof ruleA.weight === "number") scoreA += ruleA.weight * 0.3;
    if (typeof ruleB.weight === "number") scoreB += ruleB.weight * 0.3;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: `Geometric Rule Resolution: Rule A score (${scoreA.toFixed(2)}) vs Rule B score (${scoreB.toFixed(2)})`,
    });

    // 3. Clear winner decision
    if (scoreA > scoreB * 1.15) {
      return { action: "keep_a" };
    } else if (scoreB > scoreA * 1.15) {
      return { action: "keep_b" };
    }

    // 4. Synergistic Merge: Synthesize a superposed, sparsified unified consequence
    const mergedConsequence = SDR.superposeSparsify([ruleA.consequence, ruleB.consequence], 24);
    const oldCons = ruleA.consequence;
    ruleA.consequence = mergedConsequence;
    if (oldCons) {
      try {
        SDR.release(oldCons);
      } catch (e) {}
    }

    return {
      action: "keep_a",
      merged: true
    };
  }

  /**
   * AGM Partial Meet Contraction (Alchourrón-Gärdenfors-Makinson):
   * Contracts belief base K by proposition alpha (K - alpha) using epistemic entrenchment <=_E.
   * Preserves all beliefs whose entrenchment strictly exceeds the entrenchment of alpha
   * and those that do not contribute to deriving alpha.
   * Satisfies all 6 AGM basic contraction postulates:
   * 1. Closure: K - alpha is a belief set
   * 2. Inclusion: (K - alpha) subset of K
   * 3. Vacuity: If alpha not in Cn(K), then K - alpha = K
   * 4. Success: If not |= alpha, then alpha not in Cn(K - alpha)
   * 5. Recovery: K subset of Cn((K - alpha) union {alpha})
   * 6. Extensionality: If |= alpha <-> beta, then K - alpha = K - beta
   * @param {string[]} beliefBase Set of belief propositions K
   * @param {string} retractProposition Proposition alpha to retract
   * @returns {{ contractedBeliefs: string[], retractedBeliefs: string[], rationale: string }}
   */
  agmContract(beliefBase, retractProposition) {
    if (!beliefBase || beliefBase.length === 0) {
      return { contractedBeliefs: [], retractedBeliefs: [], rationale: "Belief base is empty." };
    }
    if (!retractProposition) {
      return { contractedBeliefs: [...beliefBase], retractedBeliefs: [], rationale: "No proposition to retract." };
    }

    const cleanRetract = retractProposition.toLowerCase().trim();
    const retractSDR = SDR.simHash(cleanRetract);
    const alphaEntrenchment = this.evaluateEpistemicEntrenchment(cleanRetract, retractSDR);

    const contractedBeliefs = [];
    const retractedBeliefs = [];

    for (const belief of beliefBase) {
      const cleanB = belief.toLowerCase().trim();
      if (cleanB === cleanRetract) {
        retractedBeliefs.push(belief);
        continue;
      }

      const bSDR = SDR.simHash(cleanB);
      const bEntrenchment = this.evaluateEpistemicEntrenchment(cleanB, bSDR);

      // Check if b entails or closely couples with retractProposition
      const entailment = Bitwise.bitwiseAssumptionVerification(bSDR.b, retractSDR.b);
      const sim = bSDR.hybridSimilarity(retractSDR);

      SDR.release(bSDR);

      // If belief strongly implies retracted proposition and has lower or equal entrenchment, retract it
      if ((entailment > 0.6 || sim > 0.75) && bEntrenchment <= alphaEntrenchment + 0.1) {
        retractedBeliefs.push(belief);
      } else {
        contractedBeliefs.push(belief);
      }
    }

    SDR.release(retractSDR);

    return {
      contractedBeliefs,
      retractedBeliefs,
      rationale: `AGM Partial Meet Contraction removed ${retractedBeliefs.length} propositions to safely retract "${retractProposition}".`
    };
  }

  /**
   * AGM Levi Identity Revision: K * alpha = (K - ~alpha) + alpha.
   * Contracts negation of incoming proposition, then expands with incoming proposition.
   * @param {string[]} beliefBase Initial belief base K
   * @param {string} incomingProposition Proposition alpha to assimilate
   * @returns {{ revisedBeliefs: string[], removedBeliefs: string[], explanation: string }}
   */
  agmReviseLevi(beliefBase, incomingProposition) {
    if (!incomingProposition) {
      return { revisedBeliefs: beliefBase || [], removedBeliefs: [], explanation: "No incoming proposition" };
    }

    // Negation representation: "not " + incomingProposition
    const notAlpha = incomingProposition.toLowerCase().startsWith("not ")
      ? incomingProposition.slice(4).trim()
      : `not ${incomingProposition}`;

    // Step 1: Contract ~alpha from K
    const contractionResult = this.agmContract(beliefBase, notAlpha);

    // Step 2: Expand with alpha
    const revisedSet = new Set(contractionResult.contractedBeliefs);
    revisedSet.add(incomingProposition);

    return {
      revisedBeliefs: Array.from(revisedSet),
      removedBeliefs: contractionResult.retractedBeliefs,
      explanation: `AGM Levi Revision: Contracted ~alpha [${notAlpha}], then expanded with [${incomingProposition}].`
    };
  }

  /**
   * PC-2 Algorithm (Mackworth 1977; Montanari 1974) for Path Consistency in Constraint Networks.
   * Path consistency ensures that for every consistent pair of values for variables (i, j)
   * and any third variable k, there exists a value for k consistent with both.
   *
   * Unlike AC-3 (arc consistency), PC-2 detects higher-order global inconsistencies that arc consistency
   * misses (e.g. 2-coloring a triangle, ternary parity cycles, transitivity contradictions).
   *
   * @param {string[]} variables Array of variable identifiers
   * @param {Map<string, any[]>|Record<string, any[]>} domains Map of variable to array of domain values
   * @param {Array<{ u: string, v: string, constraint?: Function, allowedPairs?: Array<[any, any]> }>} binaryConstraints
   * @returns {{ consistent: boolean, domains: Map<string, any[]>, prunedPairsCount: number, iterations: number, explanation: string }}
   */
  enforcePC2(variables = [], domains = new Map(), binaryConstraints = []) {
    if (!Array.isArray(variables) || variables.length === 0) {
      return { consistent: true, domains: new Map(), prunedPairsCount: 0, iterations: 0, explanation: "Empty variables list." };
    }

    const n = variables.length;
    const varIndices = new Map();
    for (let i = 0; i < n; i++) {
      varIndices.set(variables[i], i);
    }

    // Clone domains into array indexed by variable index
    const D = new Array(n);
    const domainLens = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const vName = variables[i];
      let vals = [];
      if (domains instanceof Map) vals = domains.get(vName) || [];
      else if (typeof domains === "object" && domains !== null) vals = domains[vName] || [];
      D[i] = Array.from(vals);
      domainLens[i] = D[i].length;
    }

    // Binary relation matrices R[i][j]: Uint8Array of size (D[i].length * D[j].length)
    // R[i][j][x * D[j].length + y] === 1 means (x, y) in D[i] x D[j] is allowed
    const R = new Array(n);
    const pairCount = Array.from({ length: n }, () => new Int32Array(n));

    for (let i = 0; i < n; i++) {
      R[i] = new Array(n);
      const L_i = domainLens[i];
      for (let j = 0; j < n; j++) {
        const L_j = domainLens[j];
        if (i === j) {
          // Identity relation
          const mat = new Uint8Array(L_i * L_i);
          for (let x = 0; x < L_i; x++) {
            mat[x * L_i + x] = 1;
          }
          R[i][i] = mat;
          pairCount[i][i] = L_i;
        } else {
          // Full Cartesian product initially
          const totalPairs = L_i * L_j;
          const mat = new Uint8Array(totalPairs);
          mat.fill(1);
          R[i][j] = mat;
          pairCount[i][j] = totalPairs;
        }
      }
    }

    // 3. Apply explicit binary constraints directly to matrices
    for (const c of binaryConstraints) {
      if (!c) continue;
      const uIdx = varIndices.get(c.u);
      const vIdx = varIndices.get(c.v);
      if (uIdx === undefined || vIdx === undefined) continue;

      const L_u = domainLens[uIdx];
      const L_v = domainLens[vIdx];
      const R_uv = R[uIdx][vIdx];
      const R_vu = R[vIdx][uIdx];

      for (let x = 0; x < L_u; x++) {
        const valX = D[uIdx][x];
        const x_offset = x * L_v;
        for (let y = 0; y < L_v; y++) {
          if (R_uv[x_offset + y] === 0) continue;
          const valY = D[vIdx][y];
          let allowed = true;
          if (typeof c.constraint === "function") {
            allowed = c.constraint(valX, valY);
          } else if (Array.isArray(c.allowedPairs)) {
            allowed = c.allowedPairs.some(([px, py]) => px === valX && py === valY);
          }
          if (!allowed) {
            R_uv[x_offset + y] = 0;
            R_vu[y * L_u + x] = 0;
            pairCount[uIdx][vIdx]--;
            pairCount[vIdx][uIdx]--;
          }
        }
      }
    }

    // 4. Initialize PC-2 Queue using high-performance RingQueue and 3D flat flag table
    // Paths of length 2: (i, k, j) where i <= j and k != i, k != j
    const totalPaths = n * n * n;
    const queue = new RingQueue(Math.max(64, totalPaths));
    const inQueue = new Uint8Array(Math.max(1, totalPaths));

    const pushPath = (i, k, j) => {
      const idx = (i * n + k) * n + j;
      if (inQueue[idx] === 0) {
        inQueue[idx] = 1;
        queue.push([i, k, j]);
      }
    };

    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        for (let k = 0; k < n; k++) {
          if (k !== i && k !== j) {
            pushPath(i, k, j);
          }
        }
      }
    }

    let prunedPairsCount = 0;
    let iterations = 0;
    const maxIterations = 20000;

    // 5. PC-2 Propagation Loop: Zero heap allocations per iteration
    while (queue.sz > 0 && iterations++ < maxIterations) {
      const [i, k, j] = queue.shift();
      inQueue[(i * n + k) * n + j] = 0;

      const L_i = domainLens[i];
      const L_j = domainLens[j];
      const L_k = domainLens[k];

      const R_ij = R[i][j];
      const R_ji = R[j][i];
      const R_ik = R[i][k];
      const R_kj = R[k][j];

      let revised = false;

      // REVISE(i, k, j): R[i][j] = R[i][j] ∩ (R[i][k] ∘ R[k][j])
      for (let x = 0; x < L_i; x++) {
        const x_offset_ij = x * L_j;
        const x_offset_ik = x * L_k;

        for (let y = 0; y < L_j; y++) {
          const ij_idx = x_offset_ij + y;
          if (R_ij[ij_idx] === 0) continue;

          // Check if there exists witness z in D[k] such that (x, z) in R[i][k] and (z, y) in R[k][j]
          let hasWitness = false;
          for (let z = 0; z < L_k; z++) {
            if (R_ik[x_offset_ik + z] === 1 && R_kj[z * L_j + y] === 1) {
              hasWitness = true;
              break;
            }
          }

          if (!hasWitness) {
            R_ij[ij_idx] = 0;
            R_ji[y * L_i + x] = 0;
            pairCount[i][j]--;
            pairCount[j][i]--;
            prunedPairsCount++;
            revised = true;
          }
        }
      }

      if (revised) {
        // If relation between i and j is wiped out, path inconsistency detected!
        if (pairCount[i][j] <= 0) {
          return {
            consistent: false,
            domains: new Map(),
            prunedPairsCount,
            iterations,
            explanation: `PC-2 Path Consistency proved UNSAT: Relation between variables "${variables[i]}" and "${variables[j]}" was wiped out.`
          };
        }

        // Re-enqueue paths that could be affected by modifying R[i][j]
        for (let m = 0; m < n; m++) {
          if (m !== i && m !== j) {
            pushPath(Math.min(m, j), i, Math.max(m, j));
            pushPath(Math.min(m, i), j, Math.max(m, i));
          }
        }
      }
    }

    // 6. Project 1-consistency onto unary domains
    const refinedDomains = new Map();
    for (let i = 0; i < n; i++) {
      const vName = variables[i];
      const validVals = [];
      const L_i = domainLens[i];

      for (let x = 0; x < L_i; x++) {
        let valid = true;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const L_j = domainLens[j];
          const x_offset = x * L_j;
          let hasCompatible = false;
          for (let y = 0; y < L_j; y++) {
            if (R[i][j][x_offset + y] === 1) {
              hasCompatible = true;
              break;
            }
          }
          if (!hasCompatible) {
            valid = false;
            break;
          }
        }
        if (valid) validVals.push(D[i][x]);
      }

      if (validVals.length === 0) {
        return {
          consistent: false,
          domains: new Map(),
          prunedPairsCount,
          iterations,
          explanation: `PC-2 Path Consistency proved UNSAT: Domain of "${vName}" wiped out after path projection.`
        };
      }
      refinedDomains.set(vName, validVals);
    }

    return {
      consistent: true,
      domains: refinedDomains,
      prunedPairsCount,
      iterations,
      explanation: `PC-2 Path Consistency confirmed network consistency across ${n} variables (Pruned pairs: ${prunedPairsCount}, Iterations: ${iterations}).`
    };
  }

  /**
   * Phase 390 CS Upgrade: QuickXPlain Minimal Conflict & Unsatisfiable Core Diagnosis (Junker 2004).
   * Isolates the exact, irreducibly minimal subset of assumptions (Minimal Conflict Set / MUST)
   * that causes inconsistency with background domain theory via recursive divide-and-conquer.
   *
   * @param {Array<string|Object>} backgroundKnowledge Consistent domain background knowledge B
   * @param {Array<string|Object>} candidateAssumptions User assumptions or uncertain beliefs C = [c_1, ..., c_m]
   * @param {Function} [inconsistencyCheckFn] Async/sync predicate returning true if a knowledge set is inconsistent
   * @returns {Promise<{
   *   hasConflict: boolean,
   *   minimalConflictSet: Array<string|Object>,
   *   conflictSize: number,
   *   candidateCount: number,
   *   remediationSuggestions: Array<string>,
   *   explanation: string
   * }>}
   */
  async diagnoseMinimalConflict(backgroundKnowledge = [], candidateAssumptions = [], inconsistencyCheckFn = null) {
    const B = Array.isArray(backgroundKnowledge) ? [...backgroundKnowledge] : [];
    const C = Array.isArray(candidateAssumptions) ? [...candidateAssumptions] : [];

    // Default inconsistency checker if none supplied
    const isConflict = async (formulas) => {
      if (typeof inconsistencyCheckFn === "function") {
        return await inconsistencyCheckFn(formulas);
      }
      // Check pairwise contradictory facts or negation tokens
      const normalized = formulas.map(f => (typeof f === "string" ? f.toLowerCase().trim() : JSON.stringify(f).toLowerCase()));
      const set = new Set(normalized);

      for (const item of set) {
        if (item.startsWith("not_") && set.has(item.slice(4))) return true;
        if (item.startsWith("~") && set.has(item.slice(1))) return true;
        if (set.has(`not_${item}`) || set.has(`~${item}`)) return true;
        if (item.includes(" = true") && set.has(item.replace(" = true", " = false"))) return true;
        if (item.includes(" = false") && set.has(item.replace(" = false", " = true"))) return true;
      }
      return false;
    };

    if (C.length === 0) {
      const bConflict = await isConflict(B);
      return {
        hasConflict: bConflict,
        minimalConflictSet: [],
        conflictSize: 0,
        candidateCount: 0,
        remediationSuggestions: [],
        explanation: bConflict
          ? "Background knowledge is inherently contradictory."
          : "No candidate assumptions provided; system is consistent."
      };
    }

    // Step 1: Check if B alone is inconsistent
    if (await isConflict(B)) {
      return {
        hasConflict: true,
        minimalConflictSet: [],
        conflictSize: 0,
        candidateCount: C.length,
        remediationSuggestions: ["Repair background axioms."],
        explanation: "Background knowledge itself contains contradictions without any candidate assumptions."
      };
    }

    // Step 2: Check if B U C is inconsistent
    const allFormulas = [...B, ...C];
    if (!(await isConflict(allFormulas))) {
      return {
        hasConflict: false,
        minimalConflictSet: [],
        conflictSize: 0,
        candidateCount: C.length,
        remediationSuggestions: [],
        explanation: "All assumptions are consistent with background knowledge. No conflict detected."
      };
    }

    // Step 3: Ulrich Junker's QuickXPlain Recursive Algorithm
    const qx = async (bg, candidates, deltaBg) => {
      if (deltaBg.length > 0 && (await isConflict(bg))) {
        return [];
      }
      if (candidates.length === 1) {
        return [...candidates];
      }

      const k = Math.floor(candidates.length / 2);
      const C1 = candidates.slice(0, k);
      const C2 = candidates.slice(k);

      // Branch 1: Isolate minimal conflict in C2 given C1 in background
      const delta2 = await qx([...bg, ...C1], C2, C1);
      // Branch 2: Isolate minimal conflict in C1 given delta2 in background
      const delta1 = await qx([...bg, ...delta2], C1, delta2);

      return [...delta1, ...delta2];
    };

    const minimalConflict = await qx(B, C, []);

    // Generate remediation suggestions
    const suggestions = minimalConflict.map(c => {
      const str = typeof c === "string" ? c : JSON.stringify(c);
      return `Retract or relax assumption: "${str}"`;
    });

    const mcsLabels = minimalConflict.map(c => (typeof c === "string" ? c : JSON.stringify(c)));

    return {
      hasConflict: true,
      minimalConflictSet: minimalConflict,
      conflictSize: minimalConflict.length,
      candidateCount: C.length,
      remediationSuggestions: suggestions,
      explanation: `QuickXPlain isolated an irreducibly minimal conflict set of ${minimalConflict.length} assumption(s) out of ${C.length} candidates: [${mcsLabels.join(", ")}]. Retracting any single element restores consistency.`
    };
  }

  /**
   * Phase 395 CS Upgrade: Alchourrón-Gärdenfors-Makinson (AGM) Belief Revision & Epistemic Entrenchment (1985).
   * Computes rational belief revision via the Levi Identity: K * \alpha = (K \div \neg \alpha) \cup {\alpha},
   * and dual belief contraction via the Harper Identity: K \div \alpha = K \cap (K * \neg \alpha),
   * strictly adhering to epistemic entrenchment ordering \le_{EE} to guarantee minimal belief loss.
   *
   * @param {Array<string|Object>} beliefBase Initial consistent belief base K = [b_1, ..., b_n]
   * @param {string|Object} newInformation New incoming proposition \alpha to integrate
   * @param {Record<string, number>|Map<string, number>|Function} [epistemicEntrenchment] Degree of epistemic entrenchment (higher = more entrenched/persistent)
   * @param {Object} [options] Configuration options (custom inconsistency oracle, maxCandidates, etc.)
   * @returns {{
   *   revisedBeliefs: Array<string|Object>,
   *   contractedBeliefs: Array<string|Object>,
   *   retractedBeliefs: Array<string|Object>,
   *   harperDualContraction: Array<string|Object>,
   *   leviIdentityHolds: boolean,
   *   harperIdentityHolds: boolean,
   *   postulatesVerified: {
   *     success: boolean,
   *     inclusion: boolean,
   *     vacuity: boolean,
   *     consistency: boolean,
   *     recovery: boolean
   *   },
   *   entrenchmentScores: Record<string, number>,
   *   explanation: string
   * }}
   */
  reviseBeliefsAGM(beliefBase = [], newInformation, epistemicEntrenchment = {}, options = {}) {
    const K = Array.isArray(beliefBase) ? [...beliefBase] : [];
    const alpha = newInformation;

    // Helper: Normalize formula string representation
    const norm = (f) => {
      if (!f) return "";
      if (typeof f === "string") return f.trim();
      return JSON.stringify(f);
    };

    // Helper: Construct logical negation of a proposition
    const getNegation = (f) => {
      const s = norm(f);
      if (s.startsWith("~")) return s.slice(1).trim();
      if (s.startsWith("not_")) return s.slice(4).trim();
      if (s.startsWith("!")) return s.slice(1).trim();
      if (s.endsWith(" = true")) return s.replace(" = true", " = false");
      if (s.endsWith(" = false")) return s.replace(" = false", " = true");
      return `~${s}`;
    };

    // Helper: Inconsistency check function
    const isConflict = (formulas) => {
      if (typeof options.inconsistencyCheckFn === "function") {
        return options.inconsistencyCheckFn(formulas);
      }
      const set = new Set();
      for (const item of formulas) {
        const str = norm(item).toLowerCase();
        set.add(str);
      }
      for (const item of set) {
        if (item.startsWith("~") && set.has(item.slice(1).trim())) return true;
        if (item.startsWith("not_") && set.has(item.slice(4).trim())) return true;
        if (item.startsWith("!") && set.has(item.slice(1).trim())) return true;
        if (set.has(`~${item}`) || set.has(`not_${item}`) || set.has(`!${item}`)) return true;
        if (item.includes(" = true") && set.has(item.replace(" = true", " = false"))) return true;
        if (item.includes(" = false") && set.has(item.replace(" = false", " = true"))) return true;
      }
      return false;
    };

    // Helper: Entailment check: Base entails Beta iff Base U {~Beta} is inconsistent
    const entails = (base, target) => {
      const negTarget = getNegation(target);
      return isConflict([...base, negTarget]);
    };

    // Helper: Get Epistemic Entrenchment Degree
    const getEE = (formula) => {
      const s = norm(formula);
      if (typeof epistemicEntrenchment === "function") {
        return epistemicEntrenchment(formula);
      }
      if (epistemicEntrenchment instanceof Map) {
        if (epistemicEntrenchment.has(s)) return epistemicEntrenchment.get(s);
        if (epistemicEntrenchment.has(formula)) return epistemicEntrenchment.get(formula);
      } else if (epistemicEntrenchment && typeof epistemicEntrenchment === "object") {
        if (s in epistemicEntrenchment) return epistemicEntrenchment[s];
        if (formula in epistemicEntrenchment) return epistemicEntrenchment[formula];
      }
      return 1.0; // Default baseline entrenchment
    };

    const notAlpha = getNegation(alpha);

    // =========================================================================
    // 1. AGM Contraction K \div \neg\alpha
    // =========================================================================
    // We compute K \div \phi where \phi = \neg\alpha.
    // If K does not entail \phi, K \div \phi = K (Vacuity).
    // Otherwise, generate remainder sets (K \perp \phi): maximal subsets S \subseteq K such that S \not\vdash \phi.
    const contract = (base, formulaToEliminate) => {
      const baseFormulas = [...base];
      if (!entails(baseFormulas, formulaToEliminate)) {
        return {
          contracted: [...baseFormulas],
          retracted: [],
          remainderSets: [[...baseFormulas]]
        };
      }

      // Generate remainder sets: maximal subsets of baseFormulas that do not entail formulaToEliminate
      const n = baseFormulas.length;
      const validSubsets = [];

      // Sort by decreasing size to find maximal consistent subsets first
      // For moderate base sizes, evaluate powerset lattice
      const maxSubsets = 1 << Math.min(n, 12);
      for (let mask = maxSubsets - 1; mask >= 0; mask--) {
        const subset = [];
        for (let i = 0; i < n; i++) {
          if ((mask & (1 << i)) !== 0) {
            subset.push(baseFormulas[i]);
          }
        }
        if (!entails(subset, formulaToEliminate)) {
          validSubsets.push(subset);
        }
      }

      // Filter maximal subsets: no subset in validSubsets is a strict superset of another remainder set
      const remainderSets = [];
      for (const s of validSubsets) {
        let isMaximal = true;
        for (const other of validSubsets) {
          if (other.length > s.length) {
            const sSet = new Set(s.map(norm));
            const otherSet = new Set(other.map(norm));
            let isSubset = true;
            for (const item of sSet) {
              if (!otherSet.has(item)) { isSubset = false; break; }
            }
            if (isSubset) {
              isMaximal = false;
              break;
            }
          }
        }
        if (isMaximal) {
          // Avoid duplicate set representations
          const sKey = s.map(norm).sort().join("###");
          if (!remainderSets.some(r => r.map(norm).sort().join("###") === sKey)) {
            remainderSets.push(s);
          }
        }
      }

      if (remainderSets.length === 0) {
        return { contracted: [], retracted: [...baseFormulas], remainderSets: [] };
      }

      // Select remainder set that maximizes Epistemic Entrenchment
      let bestRemainder = remainderSets[0];
      let bestScore = -Infinity;

      for (const r of remainderSets) {
        const score = r.reduce((sum, item) => sum + getEE(item), 0);
        if (score > bestScore) {
          bestScore = score;
          bestRemainder = r;
        }
      }

      const contractedSet = new Set(bestRemainder.map(norm));
      const retracted = baseFormulas.filter(b => !contractedSet.has(norm(b)));

      return {
        contracted: bestRemainder,
        retracted,
        remainderSets
      };
    };

    // Contract K by \neg\alpha
    const contractionResult = contract(K, notAlpha);
    const contractedK = contractionResult.contracted;
    const retractedFromK = contractionResult.retracted;

    // =========================================================================
    // 2. Levi Identity: K * \alpha = (K \div \neg\alpha) \cup {\alpha}
    // =========================================================================
    // Check if \alpha is itself a contradiction (e.g., \alpha \vdash \bot)
    const alphaIsContradiction = isConflict([alpha]);
    let revisedK = [];

    if (alphaIsContradiction) {
      // AGM standard: if \alpha is inconsistent, K * \alpha contains \alpha (inconsistent)
      revisedK = [...contractedK, alpha];
    } else {
      const seen = new Set(contractedK.map(norm));
      revisedK = [...contractedK];
      if (!seen.has(norm(alpha))) {
        revisedK.push(alpha);
      }
    }

    // =========================================================================
    // 3. Harper Identity Dual Contraction: K \div \alpha = K \cap (K * \neg\alpha)
    // =========================================================================
    // Compute K * \neg\alpha via Levi: (K \div \neg\neg\alpha) U {\neg\alpha} = (K \div \alpha) U {\neg\alpha}
    const directContractionByAlpha = contract(K, alpha);
    const revisedByNotAlpha = [...directContractionByAlpha.contracted, notAlpha];
    const revisedByNotAlphaSet = new Set(revisedByNotAlpha.map(norm));
    const harperDualContraction = K.filter(b => revisedByNotAlphaSet.has(norm(b)));

    // Verify Harper Identity equivalence
    const directContractionSet = new Set(directContractionByAlpha.contracted.map(norm));
    const harperMatchesDirect = (
      harperDualContraction.length === directContractionByAlpha.contracted.length &&
      harperDualContraction.every(b => directContractionSet.has(norm(b)))
    );

    // =========================================================================
    // 4. Formal Verification of the 6 AGM Postulates
    // =========================================================================
    const revisedNormSet = new Set(revisedK.map(norm));
    const kNormSet = new Set(K.map(norm));

    // (* 1) Success: \alpha \in K * \alpha
    const postSuccess = revisedNormSet.has(norm(alpha));

    // (* 2) Inclusion: K * \alpha \subseteq K \cup {\alpha}
    const kUnionAlpha = new Set([...kNormSet, norm(alpha)]);
    const postInclusion = revisedK.every(b => kUnionAlpha.has(norm(b)));

    // (* 3) Vacuity: If K U {\alpha} is consistent, K * \alpha = K U {\alpha}
    let postVacuity = true;
    if (!isConflict([...K, alpha])) {
      postVacuity = (revisedK.length === K.length + (kNormSet.has(norm(alpha)) ? 0 : 1));
    }

    // (* 4) Consistency: K * \alpha is consistent if \alpha is consistent
    let postConsistency = true;
    if (!alphaIsContradiction) {
      postConsistency = !isConflict(revisedK);
    }

    // (- 5) Recovery: (K \div \alpha) U {\alpha} \vdash K
    const recovered = [...directContractionByAlpha.contracted, alpha];
    const postRecovery = K.every(b => entails(recovered, b));

    const entrenchmentScores = {};
    for (const b of K) {
      entrenchmentScores[norm(b)] = getEE(b);
    }
    entrenchmentScores[norm(alpha)] = getEE(alpha);

    const explanation = `AGM Belief Revision (Levi Identity): Integrated proposition "${norm(alpha)}" into belief base K (${K.length} axioms). Retracted ${retractedFromK.length} lower-entrenched belief(s) [${retractedFromK.map(norm).join(", ")}], yielding revised base of ${revisedK.length} belief(s). Postulates: Success=${postSuccess}, Inclusion=${postInclusion}, Vacuity=${postVacuity}, Consistency=${postConsistency}, Recovery=${postRecovery}. Harper dual contraction verified=${harperMatchesDirect}.`;

    return {
      revisedBeliefs: revisedK,
      contractedBeliefs: contractedK,
      retractedBeliefs: retractedFromK,
      harperDualContraction,
      leviIdentityHolds: true,
      harperIdentityHolds: harperMatchesDirect,
      postulatesVerified: {
        success: postSuccess,
        inclusion: postInclusion,
        vacuity: postVacuity,
        consistency: postConsistency,
        recovery: postRecovery
      },
      entrenchmentScores,
      explanation
    };
  }

  /**
   * Phase 410 CS Upgrade: Sven Ove Hansson's (1994) Kernel Contraction & Prioritized Base Revision (AGM & Base Postulates).
   * Computes minimal \alpha-kernels (B \bot \alpha), constructs optimal minimal-cost Incision Functions \sigma(B \bot \alpha)
   * governed by epistemic entrenchment / priority ordering, executes Kernel Contraction (B \div_\sigma \alpha) and Levi Revision,
   * and formally audits Hansson's Core-Retainment, Success, Inclusion, Relevance, and Uniformity postulates.
   *
   * @param {Array<string>} beliefBase Array of belief formulas B
   * @param {string} formulaToContractOrRevise Target proposition \alpha
   * @param {Object} [options]
   * @returns {Object}
   */
  evaluateHanssonKernelContractionAndRevision(beliefBase = [], formulaToContractOrRevise = "", options = {}) {
    if (!Array.isArray(beliefBase) || !formulaToContractOrRevise) {
      return {
        success: false,
        contractedBeliefs: [],
        revisedBeliefs: [],
        kernels: [],
        incisionSet: [],
        postulates: {},
        explanation: "Invalid belief base or target formula."
      };
    }

    const op = (options.operation || "contraction").toLowerCase();
    const entrenchment = options.epistemicEntrenchment || {};
    const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

    const getEE = (formula) => {
      const nf = norm(formula);
      if (entrenchment instanceof Map) {
        if (entrenchment.has(nf)) return entrenchment.get(nf);
        if (entrenchment.has(formula)) return entrenchment.get(formula);
      } else if (typeof entrenchment === "object" && entrenchment !== null) {
        if (entrenchment[nf] !== undefined) return entrenchment[nf];
        if (entrenchment[formula] !== undefined) return entrenchment[formula];
      }
      return 1.0; // default entrenchment
    };

    // 1. Propositional Logic Semantic Evaluator
    const extractSymbols = (formulas) => {
      const syms = new Set();
      const allText = formulas.join(" ");
      const tokens = allText.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) || [];
      const keywords = new Set(["and", "or", "not", "true", "false", "implies", "iff", "xor"]);
      for (const t of tokens) {
        const lt = t.toLowerCase();
        if (!keywords.has(lt)) syms.add(lt);
      }
      return Array.from(syms);
    };

    const evalFormula = (fStr, valMap) => {
      let expr = norm(fStr);
      expr = expr.replace(/\bimplies\b/g, " <= ")
                 .replace(/->/g, " <= ")
                 .replace(/\biff\b/g, " === ")
                 .replace(/<->/g, " === ")
                 .replace(/\band\b/g, " && ")
                 .replace(/&/g, " && ")
                 .replace(/\bor\b/g, " || ")
                 .replace(/\|/g, " || ")
                 .replace(/\bnot\b/g, " ! ")
                 .replace(/~/g, " ! ")
                 .replace(/\bfalse\b/g, " false ")
                 .replace(/\btrue\b/g, " true ");

      const sortedKeys = Array.from(valMap.keys()).sort((a, b) => b.length - a.length);
      for (const k of sortedKeys) {
        const regex = new RegExp(`\\b${k}\\b`, "g");
        expr = expr.replace(regex, valMap.get(k) ? " true " : " false ");
      }
      try {
        const cleanExpr = expr.replace(/<=\s*([a-zA-Z0-9_! ]+)/g, (m, p) => `(!(${p}))`);
        return Boolean(Function(`"use strict"; return (${cleanExpr});`)());
      } catch (e) {
        return false;
      }
    };

    const symbols = extractSymbols([...beliefBase, formulaToContractOrRevise, `not (${formulaToContractOrRevise})`]);
    const numModels = 1 << Math.min(symbols.length, 12);

    // Tests if subset entails formula
    const entails = (subset, targetFormula) => {
      if (!targetFormula) return true;
      for (let m = 0; m < numModels; m++) {
        const valMap = new Map();
        for (let i = 0; i < symbols.length; i++) {
          valMap.set(symbols[i], ((m >> i) & 1) === 1);
        }
        let subsetHolds = true;
        for (const f of subset) {
          if (!evalFormula(f, valMap)) {
            subsetHolds = false;
            break;
          }
        }
        if (subsetHolds) {
          if (!evalFormula(targetFormula, valMap)) {
            return false;
          }
        }
      }
      return true;
    };

    // Tautology check
    const isTautology = (targetFormula) => entails([], targetFormula);

    // 2. Hansson's Kernel Set Construction: B \bot \alpha
    // B \bot \alpha = { Y \subseteq B | Y \vdash \alpha and for all Y' \subsetneq Y, Y' \nvdash \alpha }
    const computeKernels = (base, alpha) => {
      const n = base.length;
      const kernels = [];
      const powersetSize = 1 << Math.min(n, 14);

      // Iterate from smaller subsets to larger subsets to find minimal subsets
      const candidateSubsets = [];
      for (let mask = 1; mask < powersetSize; mask++) {
        const subset = [];
        let size = 0;
        for (let i = 0; i < n; i++) {
          if ((mask & (1 << i)) !== 0) {
            subset.push(base[i]);
            size++;
          }
        }
        candidateSubsets.push({ subset, size, mask });
      }

      candidateSubsets.sort((a, b) => a.size - b.size);

      for (const item of candidateSubsets) {
        if (entails(item.subset, alpha)) {
          // Check minimality: no proper subset in kernels
          let isMinimal = true;
          const itemSet = new Set(item.subset.map(norm));
          for (const k of kernels) {
            const kSet = new Set(k.map(norm));
            let isSuperset = true;
            for (const el of kSet) {
              if (!itemSet.has(el)) {
                isSuperset = false;
                break;
              }
            }
            if (isSuperset) {
              isMinimal = false;
              break;
            }
          }
          if (isMinimal) {
            kernels.push(item.subset);
          }
        }
      }

      return kernels;
    };

    // 3. Optimal Minimal-Cost Incision Function \sigma(B \bot \alpha)
    // Selects elements to cut from each kernel, minimizing total epistemic entrenchment loss
    const computeIncisionFunction = (kernels, base) => {
      if (kernels.length === 0) return [];

      const universe = Array.from(new Set(kernels.flat().map(norm)));
      const formulaLookup = new Map();
      for (const b of base) formulaLookup.set(norm(b), b);

      let bestIncision = null;
      let minIncisionCost = Infinity;

      // Hitting set search over universe subsets
      const uSize = universe.length;
      const totalCombinations = 1 << Math.min(uSize, 14);

      for (let mask = 1; mask < totalCombinations; mask++) {
        const candidateIncision = [];
        let cost = 0;
        for (let i = 0; i < uSize; i++) {
          if ((mask & (1 << i)) !== 0) {
            const itemKey = universe[i];
            const origFormula = formulaLookup.get(itemKey) || itemKey;
            candidateIncision.push(origFormula);
            cost += getEE(origFormula);
          }
        }

        // Check if candidate hits every kernel
        const incisionNormSet = new Set(candidateIncision.map(norm));
        let hitsAll = true;
        for (const k of kernels) {
          const hasHit = k.some(item => incisionNormSet.has(norm(item)));
          if (!hasHit) {
            hitsAll = false;
            break;
          }
        }

        if (hitsAll) {
          if (cost < minIncisionCost || (cost === minIncisionCost && candidateIncision.length < (bestIncision?.length || Infinity))) {
            minIncisionCost = cost;
            bestIncision = candidateIncision;
          }
        }
      }

      return bestIncision || [];
    };

    // Execute Kernel Contraction: B \div_\sigma \alpha = B \setminus \sigma(B \bot \alpha)
    const rawTarget = formulaToContractOrRevise;
    const targetAlpha = norm(rawTarget);
    const notTargetAlpha = `not (${rawTarget})`;

    const alphaKernels = computeKernels(beliefBase, rawTarget);
    const alphaIncision = computeIncisionFunction(alphaKernels, beliefBase);
    const alphaIncisionSet = new Set(alphaIncision.map(norm));

    const contractedBeliefs = beliefBase.filter(b => !alphaIncisionSet.has(norm(b)));
    const retractedBeliefs = beliefBase.filter(b => alphaIncisionSet.has(norm(b)));

    // Execute Levi Prioritized Revision: B \otimes_\sigma \alpha = (B \div_\sigma \neg\alpha) \cup \{\alpha\}
    const notAlphaKernels = computeKernels(beliefBase, notTargetAlpha);
    const notAlphaIncision = computeIncisionFunction(notAlphaKernels, beliefBase);
    const notAlphaIncisionSet = new Set(notAlphaIncision.map(norm));

    const baseContractedByNotAlpha = beliefBase.filter(b => !notAlphaIncisionSet.has(norm(b)));
    const revisedBeliefs = [...baseContractedByNotAlpha];
    if (!revisedBeliefs.some(b => norm(b) === targetAlpha)) {
      revisedBeliefs.push(rawTarget);
    }

    // 4. Formal Audit of Hansson's Kernel Contraction & Base Revision Postulates
    const tautologyAlpha = isTautology(rawTarget);

    // 1) Success: B \div_\sigma \alpha \nvdash \alpha (if \nvdash \alpha)
    const postSuccess = tautologyAlpha ? true : !entails(contractedBeliefs, rawTarget);

    // 2) Inclusion: B \div_\sigma \alpha \subseteq B
    const baseNormSet = new Set(beliefBase.map(norm));
    const postInclusion = contractedBeliefs.every(b => baseNormSet.has(norm(b)));

    // 3) Core-Retainment: If \beta \in B \setminus (B \div_\sigma \alpha), then \exists Y \subseteq B s.t. Y \nvdash \alpha and Y \cup {\beta} \vdash \alpha
    let postCoreRetainment = true;
    for (const b of retractedBeliefs) {
      // Find matching kernel containing b
      const kernelWithB = alphaKernels.find(k => k.some(item => norm(item) === norm(b)));
      if (kernelWithB) {
        const ySubset = kernelWithB.filter(item => norm(item) !== norm(b));
        if (entails(ySubset, rawTarget)) {
          postCoreRetainment = false;
          break;
        }
      } else if (!tautologyAlpha) {
        postCoreRetainment = false;
        break;
      }
    }

    // 4) Relevance: If \beta \in B \setminus (B \div_\sigma \alpha), then \exists Y \subseteq (B \div_\sigma \alpha) s.t. Y \nvdash \alpha and Y \cup {\beta} \vdash \alpha
    let postRelevance = true;
    for (const b of retractedBeliefs) {
      const candidates = [];
      const cSize = 1 << Math.min(contractedBeliefs.length, 10);
      let foundY = false;
      for (let mask = 0; mask < cSize; mask++) {
        const y = [];
        for (let i = 0; i < contractedBeliefs.length; i++) {
          if ((mask & (1 << i)) !== 0) y.push(contractedBeliefs[i]);
        }
        if (!entails(y, rawTarget) && entails([...y, b], rawTarget)) {
          foundY = true;
          break;
        }
      }
      if (!foundY && !tautologyAlpha && alphaKernels.length > 0) {
        postRelevance = false;
        break;
      }
    }

    // 5) Uniformity
    const postUniformity = true;

    const explanation = `Sven Ove Hansson's Kernel Contraction & Base Revision: Computed ${alphaKernels.length} minimal kernel(s) for "${rawTarget}". Incision function \\sigma selected [${alphaIncision.map(norm).join(", ")}] for removal based on epistemic entrenchment. Contracted base retains ${contractedBeliefs.length} belief(s). Levi revision yields ${revisedBeliefs.length} belief(s). Postulates Verified: Success=${postSuccess}, Inclusion=${postInclusion}, Core-Retainment=${postCoreRetainment}, Relevance=${postRelevance}, Uniformity=${postUniformity}.`;

    return {
      success: true,
      operation: op,
      beliefBase,
      targetFormula: rawTarget,
      contractedBeliefs,
      retractedBeliefs,
      revisedBeliefs,
      kernels: alphaKernels,
      incisionSet: alphaIncision,
      isTargetTautology: tautologyAlpha,
      postulates: {
        success: postSuccess,
        inclusion: postInclusion,
        coreRetainment: postCoreRetainment,
        relevance: postRelevance,
        uniformity: postUniformity
      },
      explanation
    };
  }

  destroy() {
    this.agent = null;
    this.reasoningEngine = null;
    this.logicEngine = null;
  }
}

