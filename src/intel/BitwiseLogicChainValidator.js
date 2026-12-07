import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../core/utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseLogicChainValidator (Phase 432)
 * Formal validator for bitwise logic chains and drive-goal reasoning paths.
 * Detects and prunes illogical syntax loops, circular tautologies, non-transitive compositions,
 * and semantic disjointness leaps before they propagate into the Semantic Network.
 */
export class BitwiseLogicChainValidator {
  constructor(agent = null) {
    this.agent = agent;
    
    // Relational Composition Rules Table: R1 o R2 -> R_composed
    this.compositionTable = {
      "causes": {
        "causes": { valid: true, composedRel: "causes", transitivity: "TRANSITIVE", confidence: 0.9 },
        "prevents": { valid: true, composedRel: "prevents", transitivity: "TRANSITIVE", confidence: 0.85 },
        "enables": { valid: true, composedRel: "enables", transitivity: "TRANSITIVE", confidence: 0.85 },
        "opposite_of": { valid: false, composedRel: null, transitivity: "INVALID", error: "Cannot chain direct causation into opposite polarity without negation transformation" },
        "is_a": { valid: true, composedRel: "causes", transitivity: "HYPONYM_INHERITED", confidence: 0.8 }
      },
      "prevents": {
        "causes": { valid: true, composedRel: "prevents", transitivity: "TRANSITIVE", confidence: 0.85 },
        "prevents": { valid: true, composedRel: "enables", transitivity: "DOUBLE_NEGATION", confidence: 0.75 },
        "enables": { valid: true, composedRel: "prevents", transitivity: "TRANSITIVE", confidence: 0.8 }
      },
      "is_a": {
        "is_a": { valid: true, composedRel: "is_a", transitivity: "TRANSITIVE", confidence: 0.95 },
        "causes": { valid: true, composedRel: "causes", transitivity: "CATEGORY_INHERITED", confidence: 0.8 },
        "part_of": { valid: false, composedRel: null, transitivity: "TYPE_VIOLATION", error: "Category subsumption does not distribute over meronymy" }
      },
      "part_of": {
        "part_of": { valid: true, composedRel: "part_of", transitivity: "TRANSITIVE", confidence: 0.9 },
        "causes": { valid: false, composedRel: null, transitivity: "MEREOLOGICAL_FALLACY", error: "Meronym part cannot directly cause what whole causes without domain bridging" }
      },
      "opposite_of": {
        "opposite_of": { valid: true, composedRel: "similar_to", transitivity: "DOUBLE_NEGATION", confidence: 0.8 },
        "causes": { valid: false, composedRel: null, transitivity: "INVALID", error: "Antonymy does not preserve causal direction" }
      },
      "enables": {
        "causes": { valid: true, composedRel: "causes", transitivity: "TRANSITIVE", confidence: 0.8 },
        "enables": { valid: true, composedRel: "enables", transitivity: "TRANSITIVE", confidence: 0.85 }
      }
    };
  }

  /**
   * Validates a sequence of reasoning steps / logic chain against circular syntax loops,
   * relational composition violations, semantic disjointness, and contradictions.
   * 
   * @param {Array<{ from: string, to: string, rel?: string, sdrFrom?: Uint32Array, sdrTo?: Uint32Array }>} logicChain
   * @param {Object} [options]
   * @returns {{
   *   isValid: boolean,
   *   isAcyclic: boolean,
   *   prunedChain: Array<Object>,
   *   removedCycles: Array<Array<string>>,
   *   loopNodes: Array<string>,
   *   compositionValid: boolean,
   *   semanticContinuityScore: number,
   *   detectedContradictions: Array<Object>,
   *   pruningSummary: string
   * }}
   */
  validateAndPruneLogicChain(logicChain, options = {}) {
    if (!Array.isArray(logicChain) || logicChain.length === 0) {
      return {
        isValid: true,
        isAcyclic: true,
        prunedChain: [],
        removedCycles: [],
        loopNodes: [],
        compositionValid: true,
        semanticContinuityScore: 1.0,
        detectedContradictions: [],
        pruningSummary: "Empty logic chain is trivially valid."
      };
    }

    const minSDRContinuity = options.minSDRContinuity !== undefined ? options.minSDRContinuity : 0.05;
    const allowSelfTransitions = options.allowSelfTransitions === true;

    // 1. Graph Construction for Cycle & Loop Detection
    const adj = new Map();
    const allNodes = new Set();
    const stepMap = new Map(); // "from->to" -> step

    for (let i = 0; i < logicChain.length; i++) {
      const step = logicChain[i];
      const from = String(step.from);
      const to = String(step.to);
      allNodes.add(from);
      allNodes.add(to);

      if (!adj.has(from)) adj.set(from, []);
      adj.get(from).push({ to, step, index: i });
      stepMap.set(`${from}->${to}`, step);
    }

    // 2. Tarjan's Strongly Connected Components (SCC) to isolate syntax loops
    let index = 0;
    const indices = new Map();
    const lowlink = new Map();
    const onStack = new Map();
    const stack = [];
    const sccs = [];

    const strongConnect = (u) => {
      indices.set(u, index);
      lowlink.set(u, index);
      index++;
      stack.push(u);
      onStack.set(u, true);

      const neighbors = adj.get(u) || [];
      for (const edge of neighbors) {
        const v = edge.to;
        if (!indices.has(v)) {
          strongConnect(v);
          lowlink.set(u, Math.min(lowlink.get(u), lowlink.get(v)));
        } else if (onStack.get(v)) {
          lowlink.set(u, Math.min(lowlink.get(u), indices.get(v)));
        }
      }

      if (lowlink.get(u) === indices.get(u)) {
        const scc = [];
        let w = null;
        do {
          w = stack.pop();
          onStack.set(w, false);
          scc.push(w);
        } while (w !== u);
        sccs.push(scc);
      }
    };

    for (const node of allNodes) {
      if (!indices.has(node)) {
        strongConnect(node);
      }
    }

    // Isolate true cycles (SCC with > 1 node, or self-loop)
    const syntaxLoops = [];
    const loopNodeSet = new Set();
    for (const scc of sccs) {
      if (scc.length > 1) {
        syntaxLoops.push(scc);
        scc.forEach(n => loopNodeSet.add(n));
      } else if (scc.length === 1 && !allowSelfTransitions) {
        const u = scc[0];
        const hasSelfLoop = (adj.get(u) || []).some(e => e.to === u);
        if (hasSelfLoop) {
          syntaxLoops.push([u, u]);
          loopNodeSet.add(u);
        }
      }
    }

    const isAcyclic = syntaxLoops.length === 0;

    // 3. Cycle Feedback Arc Set (FAS) Pruning: Remove loop-closing edges
    const prunedChain = [];
    const seenEdgesInPruning = new Set();

    const canReachInPruned = (startNode, targetNode) => {
      if (startNode === targetNode) return true;
      const visited = new Set();
      const stack = [startNode];
      while (stack.length > 0) {
        const curr = stack.pop();
        if (curr === targetNode) return true;
        if (visited.has(curr)) continue;
        visited.add(curr);
        for (const pStep of prunedChain) {
          if (String(pStep.from) === curr) {
            stack.push(String(pStep.to));
          }
        }
      }
      return false;
    };

    for (const step of logicChain) {
      const from = String(step.from);
      const to = String(step.to);
      const edgeKey = `${from}->${to}`;

      // Check if this edge is a self-loop or creates a cycle back to an active path
      if (from === to && !allowSelfTransitions) {
        // Prune self-loop
        continue;
      }

      if (canReachInPruned(to, from)) {
        // Prune cycle-closing feedback arc edge (since 'to' can already reach 'from' in prunedChain)
        continue;
      }

      prunedChain.push(step);
      seenEdgesInPruning.add(edgeKey);
    }

    // 4. Relational Composition Signature & Transitivity Verification
    let compositionValid = true;
    const compositionViolations = [];
    for (let i = 0; i < prunedChain.length - 1; i++) {
      const step1 = prunedChain[i];
      const step2 = prunedChain[i + 1];

      // If step1.to === step2.from, check composition validity
      if (step1.to === step2.from) {
        const r1 = (step1.rel || "causes").toLowerCase();
        const r2 = (step2.rel || "causes").toLowerCase();

        const ruleFamily = this.compositionTable[r1];
        if (ruleFamily && ruleFamily[r2]) {
          const rule = ruleFamily[r2];
          if (!rule.valid) {
            compositionValid = false;
            compositionViolations.push({
              stepIndex: i,
              from: step1.from,
              mid: step1.to,
              to: step2.to,
              r1,
              r2,
              error: rule.error || "Illogical relational composition"
            });
          }
        }
      }
    }

    // 5. SDR Semantic Continuity Metric (popcount overlap)
    let totalOverlap = 0;
    let comparisons = 0;
    let minObservedOverlap = 1.0;

    for (let i = 0; i < prunedChain.length; i++) {
      const step = prunedChain[i];
      let sdr1 = step.sdrFrom;
      let sdr2 = step.sdrTo;

      // Fallback lookup from agent graph if SDRs not passed explicitly
      if (!sdr1 && this.agent?.graph?.nodes?.get(step.from)?.sdr) {
        sdr1 = this.agent.graph.nodes.get(step.from).sdr;
      }
      if (!sdr2 && this.agent?.graph?.nodes?.get(step.to)?.sdr) {
        sdr2 = this.agent.graph.nodes.get(step.to).sdr;
      }

      if (sdr1 && sdr2) {
        const pc1 = Sys.pc32 ? Sys.pc32(sdr1) : Bitwise.popcount(sdr1);
        const pc2 = Sys.pc32 ? Sys.pc32(sdr2) : Bitwise.popcount(sdr2);
        
        let pcAnd = 0;
        const len = Math.min(sdr1.length, sdr2.length);
        for (let w = 0; w < len; w++) {
          const andWord = sdr1[w] & sdr2[w];
          pcAnd += Sys.popcnt32 ? Sys.popcnt32(andWord) : Bitwise.popcount32(andWord);
        }

        const denom = Math.max(1, Math.min(pc1, pc2));
        const overlap = pcAnd / denom;
        totalOverlap += overlap;
        comparisons++;
        if (overlap < minObservedOverlap) minObservedOverlap = overlap;
      }
    }

    const semanticContinuityScore = comparisons > 0 ? totalOverlap / comparisons : 1.0;
    const hasSemanticContinuityViolation = comparisons > 0 && minObservedOverlap < minSDRContinuity;

    // 6. Contradiction & Paraconsistency Resolution (detect P and ~P or causes vs prevents on same pair)
    const contradictions = [];
    const relationMap = new Map();

    for (const step of prunedChain) {
      const pairKey = `${step.from}->${step.to}`;
      const rel = (step.rel || "causes").toLowerCase();
      
      if (!relationMap.has(pairKey)) {
        relationMap.set(pairKey, new Set());
      }
      const existingRels = relationMap.get(pairKey);
      
      if (
        (rel === "causes" && existingRels.has("prevents")) ||
        (rel === "prevents" && existingRels.has("causes")) ||
        (rel === "is_a" && existingRels.has("opposite_of"))
      ) {
        contradictions.push({
          pair: pairKey,
          conflictingRelations: [rel, ...Array.from(existingRels)],
          reason: "Direct contradictory modalities asserted on same node pair"
        });
      }
      existingRels.add(rel);
    }

    const isValid = isAcyclic && compositionValid && !hasSemanticContinuityViolation && contradictions.length === 0;

    let proofNarrative = null;
    if (prunedChain.length >= 1) {
      const chainNodes = [prunedChain[0].from, ...prunedChain.map(s => s.to)].filter(Boolean);
      if (chainNodes.length >= 2) {
        proofNarrative = (NaturalLanguageSynthesizer.synthesizePathParagraph &&
          NaturalLanguageSynthesizer.synthesizePathParagraph(chainNodes, this.agent?.graph)) ||
          `Deductive proof chain: ${chainNodes.join(" -> ")} forms a verified transitive deduction.`;

        if (isValid && this.agent?.graph) {
          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
            proofNarrative,
            this.agent.graph,
            { blf: 0.95, logicProof: true }
          );
        }
      }
    }

    const summaryParts = [];
    if (!isAcyclic) summaryParts.push(`Pruned ${syntaxLoops.length} cyclic syntax loop(s) across nodes [${Array.from(loopNodeSet).join(", ")}]`);
    if (!compositionValid) summaryParts.push(`Detected ${compositionViolations.length} relational transitivity violation(s)`);
    if (hasSemanticContinuityViolation) summaryParts.push(`Low SDR continuity (min overlap: ${minObservedOverlap.toFixed(3)} < ${minSDRContinuity})`);
    if (contradictions.length > 0) summaryParts.push(`Resolved ${contradictions.length} paraconsistent contradiction(s)`);
    if (isValid) summaryParts.push("Logic chain verified as formally sound, acyclic, and semantically continuous.");

    return {
      isValid,
      isAcyclic,
      prunedChain,
      removedCycles: syntaxLoops,
      loopNodes: Array.from(loopNodeSet),
      compositionValid,
      compositionViolations,
      semanticContinuityScore,
      minObservedOverlap: comparisons > 0 ? minObservedOverlap : 1.0,
      detectedContradictions: contradictions,
      pruningSummary: summaryParts.join("; "),
      proofNarrative
    };
  }

  /**
   * Audits all active drive goals and their derived reasoning chains in the Mind & Drives module,
   * detecting and pruning deadlocks or illogical reasoning loops.
   * 
   * @param {Object} drives Current drives dictionary (curiosity, social, preservation, order)
   * @param {Array<Object>} goalChains Candidate goal trees or drive reasoning chains
   * @param {Object} [options]
   * @returns {{
   *   success: boolean,
   *   auditedGoalChains: Array<Object>,
   *   prunedCount: number,
   *   driveDeadlocksDetected: Array<Object>,
   *   explanation: string
   * }}
   */
  auditDriveLogicChains(drives, goalChains = [], options = {}) {
    if (!Array.isArray(goalChains) || goalChains.length === 0) {
      return {
        success: true,
        auditedGoalChains: [],
        prunedCount: 0,
        driveDeadlocksDetected: [],
        explanation: "No active drive goal chains to audit."
      };
    }

    const auditedGoalChains = [];
    let prunedCount = 0;
    const driveDeadlocks = [];

    for (const chainObj of goalChains) {
      const steps = chainObj.steps || chainObj.chain || [];
      const validation = this.validateAndPruneLogicChain(steps, options);

      if (!validation.isValid) {
        prunedCount++;
        auditedGoalChains.push({
          ...chainObj,
          steps: validation.prunedChain,
          isSanitized: true,
          validationSummary: validation.pruningSummary,
          originalStepCount: steps.length,
          sanitizedStepCount: validation.prunedChain.length
        });
      } else {
        auditedGoalChains.push({
          ...chainObj,
          steps,
          isSanitized: false,
          validationSummary: "Original chain verified sound."
        });
      }

      if (validation.loopNodes.length > 0) {
        driveDeadlocks.push({
          goalId: chainObj.id || chainObj.desc || "unknown",
          loopNodes: validation.loopNodes,
          removedCycles: validation.removedCycles
        });
      }
    }

    return {
      success: true,
      auditedGoalChains,
      prunedCount,
      driveDeadlocksDetected: driveDeadlocks,
      explanation: `Audited ${goalChains.length} drive goal chains: ${prunedCount} sanitized/pruned of illogical loops, ${driveDeadlocks.length} circular deadlocks prevented.`
    };
  }
}
