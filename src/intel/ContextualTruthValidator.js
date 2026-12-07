import { Bitwise, Sys } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { COGNITIVE_THRESHOLDS } from "../constants.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

// Epistemic Context Flags
export const EPISTEMIC_FLAGS = {
  GLOBAL_REALITY: 1024,      // Verified global ground truth (universal invariant)
  LOCAL_CONTEXT: 2048,       // Valid within a restricted local context
  DREAM_CONTEXT: 4096,       // Synthesized during dream consolidation / REM
  HYPOTHETICAL_CONTEXT: 8192 // Theoretical / speculative sandbox premise
};

/**
 * ContextualTruthValidator
 * Provides self-reasoning capabilities for the digital entity to test knowledge,
 * distinguish between local context (e.g. dreams, hypothetical scenarios) and global reality,
 * and adapt to changing logic without corrupting core ground truths or requiring complete rebuilds.
 * 
 * Implements:
 * 1. Kripke Semantics for Modal Logic (Possible Worlds Frame <W, R, V>):
 *    - Box (Necessity / Global Invariant): w |= []phi iff for all w' such that w R w', w' |= phi
 *    - Diamond (Possibility): w |= <>phi iff exists w' such that w R w' and w' |= phi
 * 2. AGM (Alchourron-Gardenfors-Makinson) Belief Revision Engine:
 *    - Expansion: K + phi
 *    - Contraction: K - phi (minimal retraction via epistemic entrenchment)
 *    - Revision: K * phi = (K - ~phi) + phi (Levi Identity)
 */
export class ContextualTruthValidator {
  constructor(agent) {
    this.agent = agent;
    this.localContextRegistry = new Map(); // contextId -> { id, name, sdr, constraints, entrenchment, born }
    this.accessibilityMatrix = new Map(); // worldId -> Set<accessibleWorldId>
    
    // Register root reality world
    this.registerLocalContext("global", "Global Reality", null, ["PHYSICAL_REALITY", "GROUND_TRUTH"], 1.0);
    this.setAccessibility("global", "global");
  }

  /**
   * Registers or updates a local context/possible world in the Kripke frame.
   * @param {string} contextId 
   * @param {string} name 
   * @param {SDR} contextSDR 
   * @param {Array<string>} constraints Special local rules/axioms inside this context
   * @param {number} epistemicEntrenchment Priority [0.0 - 1.0] for AGM belief revision
   */
  registerLocalContext(contextId, name, contextSDR = null, constraints = [], epistemicEntrenchment = 0.5) {
    let sdr = contextSDR;
    if (!sdr) {
      sdr = SDR.acquire();
      if (constraints.length > 0) {
        const cSDR = SDR.sequence(constraints.map(c => c.toLowerCase()));
        sdr.copyFrom(cSDR);
        SDR.release(cSDR);
      }
    }

    this.localContextRegistry.set(contextId, {
      id: contextId,
      name: name,
      sdr,
      constraints: new Set(constraints),
      entrenchment: epistemicEntrenchment,
      born: Date.now(),
    });

    // Default: every world can access itself (reflexive Kripke frame)
    this.setAccessibility(contextId, contextId);
    // Local worlds are accessible from global reality sandbox
    if (contextId !== "global") {
      this.setAccessibility("global", contextId);
    }
  }

  /**
   * Sets accessibility relation w R w' in the Kripke frame.
   * @param {string} fromWorld 
   * @param {string} toWorld 
   */
  setAccessibility(fromWorld, toWorld) {
    if (!this.accessibilityMatrix.has(fromWorld)) {
      this.accessibilityMatrix.set(fromWorld, new Set());
    }
    this.accessibilityMatrix.get(fromWorld).add(toWorld);
  }

  /**
   * Modal Logic Necessity Operator ([]phi):
   * Tests whether proposition phi holds in ALL accessible possible worlds from originWorld.
   * @param {string|Object} proposition 
   * @param {string} originWorld 
   * @returns {{ isNecessary: boolean, satisfiedCount: number, totalAccessible: number, violatingWorlds: string[] }}
   */
  evaluateNecessity(proposition, originWorld = "global") {
    const accessible = this.accessibilityMatrix.get(originWorld) || new Set([originWorld]);
    const violatingWorlds = [];
    let satisfiedCount = 0;

    for (const wId of accessible) {
      const res = this.validateTruthAndContext(proposition, wId);
      if (res.isLocalValid || res.isGlobalValid) {
        satisfiedCount++;
      } else {
        violatingWorlds.push(wId);
      }
    }

    const isNecessary = violatingWorlds.length === 0 && accessible.size > 0;
    const propText = typeof proposition === "string" ? proposition : (proposition?.lbl || "proposition");
    const explanation = isNecessary
      ? `Proposition "${propText}" is a verified modal necessity holding across all ${accessible.size} accessible possible worlds.`
      : `Proposition "${propText}" is context-dependent, violating worlds [${violatingWorlds.join(", ")}].`;

    if (isNecessary && this.agent && this.agent.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        explanation,
        this.agent.graph,
        { blf: 0.95, modal: "NECESSITY" }
      );
    }

    return {
      isNecessary,
      satisfiedCount,
      totalAccessible: accessible.size,
      violatingWorlds,
      explanation,
    };
  }

  /**
   * Modal Logic Possibility Operator (<>phi):
   * Tests whether proposition phi holds in AT LEAST ONE accessible possible world from originWorld.
   * @param {string|Object} proposition 
   * @param {string} originWorld 
   * @returns {{ isPossible: boolean, satisfyingWorlds: string[] }}
   */
  evaluatePossibility(proposition, originWorld = "global") {
    const accessible = this.accessibilityMatrix.get(originWorld) || new Set([originWorld]);
    const satisfyingWorlds = [];

    for (const wId of accessible) {
      const res = this.validateTruthAndContext(proposition, wId);
      if (res.isLocalValid || res.isGlobalValid) {
        satisfyingWorlds.push(wId);
      }
    }

    return {
      isPossible: satisfyingWorlds.length > 0,
      satisfyingWorlds,
    };
  }

  /**
   * AGM Belief Revision: Revision via Levi Identity (K * phi = (K - ~phi) + phi)
   * Integrates a new belief into belief base, contracting contradictory assertions first.
   * @param {Map<string, Object>|Array<Object>} beliefBase 
   * @param {string} proposition 
   * @param {number} entrenchment 
   * @returns {{ revisedBase: Map<string, Object>, retractedCount: number }}
   */
  agmRevise(beliefBase, proposition, entrenchment = 0.5) {
    const baseMap = beliefBase instanceof Map ? beliefBase : new Map(beliefBase.map(b => [b.id || b.lbl, b]));
    const propSDR = SDR.simHash(proposition);

    // 1. Contraction step: Identify and remove beliefs that contradict proposition (K - ~phi)
    let retractedCount = 0;
    for (const [key, item] of baseMap.entries()) {
      if (!item || !item.sdr) continue;
      const dissonance = Bitwise.bitwiseCognitiveDissonance(propSDR.b, item.sdr.b);
      const itemEntrenchment = item.entrenchment || 0.5;

      // If contradictory and incoming proposition has higher/equal entrenchment, contract old belief
      if (dissonance > 0.80 && entrenchment >= itemEntrenchment) {
        if (item.sdr && typeof item.sdr.release === "function") {
          SDR.release(item.sdr);
        }
        baseMap.delete(key);
        retractedCount++;

        // JTMS dependency cascade: clean retraction of all downstream inferences
        if (this.agent && this.agent.truthMaintenanceEngine) {
          try {
            this.agent.truthMaintenanceEngine.retractAssumption(key);
          } catch (e) {}
        }
      }
    }

    // 2. Expansion step: Add new belief ((K - ~phi) + phi)
    const existing = baseMap.get(proposition);
    if (existing && existing.sdr && existing.sdr !== propSDR) {
      SDR.release(existing.sdr);
    }

    baseMap.set(proposition, {
      id: proposition,
      lbl: proposition,
      sdr: propSDR,
      entrenchment,
      updatedAt: Date.now()
    });

    // JTMS assumption registration
    if (this.agent && this.agent.truthMaintenanceEngine) {
      try {
        this.agent.truthMaintenanceEngine.addAssumption(proposition, entrenchment, propSDR);
      } catch (e) {}
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `AGM Belief Revision: Revised belief base with "${proposition}" (Retracted ${retractedCount} conflicting beliefs via Levi Identity).`,
    });

    if (this.agent && this.agent.graph && proposition.length > 5) {
      const revisionSentence = `Belief revised: Invariant "${proposition}" accepted after contracting ${retractedCount} contradictions.`;
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        revisionSentence,
        this.agent.graph,
        { blf: 0.9, beliefRevision: true }
      );
    }

    return { revisedBase: baseMap, retractedCount };
  }

  /**
   * Tests a proposition or concept node for truth and logical consistency across:
   * 1. Local Context Scope (is it coherent inside the active dream/simulation?)
   * 2. Global Reality Scope (is it consistent with physical/logical invariants in global context SDR?)
   * 
   * @param {string|Object} proposition Text statement or Concept Node
   * @param {string} activeContextId Current context ID (e.g. "dream", "hypothetical", or "global")
   * @returns {Object} Diagnostic report detailing local vs global validity
   */
  validateTruthAndContext(proposition, activeContextId = "global") {
    let conceptLabel = "";
    let nodeSDR = null;
    let node = null;
    let acquiredNodeSDR = false;

    if (typeof proposition === "string") {
      conceptLabel = proposition;
      const tokens = Sys.tokenize(proposition.toLowerCase());
      nodeSDR = SDR.sequence(tokens);
      acquiredNodeSDR = true;
    } else if (proposition && proposition.lbl) {
      node = proposition;
      conceptLabel = proposition.lbl;
      if (proposition.sdr) {
        nodeSDR = proposition.sdr;
      } else {
        nodeSDR = SDR.acquire();
        acquiredNodeSDR = true;
      }
    } else {
      return { isValidGlobally: false, isValidLocally: false, reasoning: "Invalid proposition input." };
    }

    const isGlobalScope = activeContextId === "global" || activeContextId === "reality";
    let globalCtxSDR = this.agent?.ctxSDR;
    let acquiredGlobalCtx = false;
    if (!globalCtxSDR) {
      globalCtxSDR = SDR.acquire();
      acquiredGlobalCtx = true;
    }

    // 1. Evaluate against Global Reality Invariants
    const ctxPop = Bitwise.popcount(globalCtxSDR.b);
    const nodePop = Bitwise.popcount(nodeSDR.b);
    const overlapPop = Bitwise.popcountAnd(nodeSDR.b, globalCtxSDR.b);
    const hammingDissonance = Bitwise.bitwiseCognitiveDissonance(globalCtxSDR.b, nodeSDR.b);
    const poincareDist = Bitwise.poincareDistance(globalCtxSDR.b, nodeSDR.b);
    const globalDissonance = 0.5 * hammingDissonance + 0.5 * (poincareDist / (1.0 + poincareDist));
    const globalEntailment = Bitwise.bitwiseAssumptionVerification(nodeSDR.b, globalCtxSDR.b);
    const hopfieldEnergy = Bitwise.bitwiseHopfieldEnergy(nodeSDR.b, globalCtxSDR.b);

    // Grounded Epistemic Ground-Truth Validation using Bayesian Log-Odds Fusion:
    let isGlobalValid = false;
    let globalLogOdds = 0.0; // Prior = 0 (P = 0.5)

    if (ctxPop === 0) {
      isGlobalValid = nodePop >= 4 && nodePop <= 128;
    } else {
      // 1. Entailment Evidence
      const clampedEnt = Math.max(0.05, Math.min(0.95, globalEntailment));
      globalLogOdds += Math.log(clampedEnt / (1.0 - clampedEnt)) * 1.2;

      // 2. Dissonance Evidence (low dissonance = high odds)
      const nonDiss = Math.max(0.05, Math.min(0.95, 1.0 - globalDissonance));
      globalLogOdds += Math.log(nonDiss / (globalDissonance + 0.05)) * 1.0;

      // 3. Hopfield Energy Coherence
      const lrHopfield = -hopfieldEnergy * 0.06;
      globalLogOdds += Math.max(-2.0, Math.min(2.0, lrHopfield));

      // 4. Overlap Ratio
      const overlapRatio = nodePop > 0 ? overlapPop / nodePop : 0;
      if (overlapRatio > 0.1) globalLogOdds += 0.8;
      else if (overlapRatio < 0.02) globalLogOdds -= 0.8;

      const globalConfidence = 1.0 / (1.0 + Math.exp(-globalLogOdds));
      isGlobalValid = globalConfidence >= 0.45 && globalDissonance < 0.70;
    }

    // 2. Evaluate against Local Context Scope
    let isLocalValid = isGlobalValid;
    let localContextName = activeContextId;
    let localDissonance = 0;

    if (!isGlobalScope) {
      const localCtx = this.localContextRegistry.get(activeContextId);
      if (localCtx && localCtx.sdr) {
        localContextName = localCtx.name;
        localDissonance = Bitwise.bitwiseCognitiveDissonance(localCtx.sdr.b, nodeSDR.b);
        const localHopfield = Bitwise.bitwiseHopfieldEnergy(nodeSDR.b, localCtx.sdr.b);
        // Inside a local dream/sandbox, tolerance for local coherence is higher
        isLocalValid = localDissonance < 0.72 || localHopfield < -10;
      } else {
        // Default local sandbox validity
        isLocalValid = true;
      }
    }

    // 3. Synthesize Self-Reasoning Decision
    let epistemicStatus = "GLOBAL_REALITY";
    let reasoning = "";

    if (isGlobalValid) {
      epistemicStatus = "GLOBAL_REALITY";
      reasoning = `[${conceptLabel}] is logically sound in Global Reality (Dissonance: ${globalDissonance.toFixed(2)}, Entailment: ${globalEntailment.toFixed(2)}).`;
    } else if (isLocalValid) {
      epistemicStatus = "LOCAL_CONTEXT_ONLY";
      reasoning = `[${conceptLabel}] is coherent within local context (${localContextName}) but contradicts Global Reality (Global Dissonance: ${globalDissonance.toFixed(2)}). Scoped to Local Context.`;
    } else {
      epistemicStatus = "ILLOGICAL_FALSE_ASSUMPTION";
      reasoning = `[${conceptLabel}] fails logical consistency in both Local Context (${localContextName}) and Global Reality. Disproven as false assumption.`;
    }

    // Apply Epistemic Flags to Node if node object was provided
    if (node) {
      if (epistemicStatus === "GLOBAL_REALITY") {
        node.flags = (node.flags || 0) | EPISTEMIC_FLAGS.GLOBAL_REALITY;
        node.flags &= ~EPISTEMIC_FLAGS.LOCAL_CONTEXT;
      } else if (epistemicStatus === "LOCAL_CONTEXT_ONLY") {
        node.flags = (node.flags || 0) | EPISTEMIC_FLAGS.LOCAL_CONTEXT;
        if (activeContextId.includes("dream")) {
          node.flags |= EPISTEMIC_FLAGS.DREAM_CONTEXT;
        } else {
          node.flags |= EPISTEMIC_FLAGS.HYPOTHETICAL_CONTEXT;
        }
        node.localConstraintNote = reasoning;
        // Restrict global belief factor of locally-isolated hallucination
        node.blf = Math.min(node.blf || 0.5, 0.3);
      } else {
        // Disproven assumption
        node.blf = Math.max(0, (node.blf || 0.5) - 0.3);
      }
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Contextual Truth Audit: [${conceptLabel}] -> ${epistemicStatus} (${reasoning})`,
    });

    const validationSentence = `Contextual Truth Validation: Verified "${conceptLabel}" -> Epistemic Status [${epistemicStatus}] (${reasoning}).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        validationSentence,
        this.agent.graph,
        { blf: isGlobalValid ? 0.98 : 0.3, truthValidation: true }
      );
    }

    if (acquiredNodeSDR && nodeSDR) {
      SDR.release(nodeSDR);
    }
    if (acquiredGlobalCtx && globalCtxSDR) {
      SDR.release(globalCtxSDR);
    }

    return {
      conceptLabel,
      epistemicStatus,
      isGlobalValid,
      isLocalValid,
      globalDissonance,
      globalEntailment,
      reasoning,
      validationSentence
    };
  }

  /**
   * Audits graph nodes to reconcile local context hallucinations against global reality,
   * isolating dream concepts safely while preserving lifelong core logic.
   */
  async auditGraphEpistemics() {
    if (!this.agent || !this.agent.graph) return { audited: 0, isolated: 0, verified: 0 };

    let audited = 0;
    let isolated = 0;
    let verified = 0;
    let startTime = performance.now();

    let candidateNodes = [];
    if (this.agent.graph.chunkManager) {
      const activeChunk = this.agent.graph.chunkManager.getActiveChunk();
      if (activeChunk) {
        candidateNodes = this.agent.graph.chunkManager.getChunkNodes(activeChunk.id);
      }
    }
    
    if (candidateNodes.length === 0 && this.agent.graph.getActiveSection) {
      candidateNodes = this.agent.graph.getActiveSection(500);
    }
    
    if (candidateNodes.length === 0) {
      let count = 0;
      for (const node of this.agent.graph.nodes.values()) {
        candidateNodes.push(node);
        if (++count >= 500) break;
      }
    }

    for (const node of candidateNodes) {
      audited++;
      const res = this.validateTruthAndContext(node, "global");
      if (res.epistemicStatus === "GLOBAL_REALITY") {
        verified++;
      } else if (res.epistemicStatus === "LOCAL_CONTEXT_ONLY") {
        isolated++;
      }

      if ((audited & 255) === 0 && performance.now() - startTime > 4.0) {
        await Sys.yield();
        startTime = performance.now();
      }
    }

    return { audited, isolated, verified };
  }

  /**
   * Resolves circular epistemic belief disputes or self-referential paradoxes
   * by building an Abstract Argumentation Framework (AAF) and computing its Minimum Feedback Vertex Set (MFVS).
   * @param {Array<{ id: string, sdr?: SDR, lbl?: string, weight?: number, attacks?: string[] }>} hypotheses
   * @returns {{ fvs: Set<string>, acyclicHypotheses: Array<string>, groundedAccepted: Array<string> }}
   */
  resolveEpistemicCyclesWithFVS(hypotheses = []) {
    const aaf = this.agent?.bitIntel?.aaf || null;
    if (!aaf) return { fvs: new Set(), acyclicHypotheses: hypotheses.map(h => h.id), groundedAccepted: [] };

    const localAAF = new aaf.constructor();
    for (const h of hypotheses) {
      localAAF.addArgument(h.id, h.lbl || h.id, h.sdr || null, h.weight !== undefined ? h.weight : 0.5);
    }
    for (const h of hypotheses) {
      if (h.attacks) {
        for (const target of h.attacks) {
          localAAF.addAttack(h.id, target);
        }
      }
    }

    // Auto-discover conflicting cognitive dissonance if attacks were not explicitly provided
    if (hypotheses.every(h => !h.attacks || h.attacks.length === 0)) {
      localAAF.discoverAttacks(0.4);
    }

    const fvsResult = localAAF.computeFeedbackVertexSet();
    const dagAAF = localAAF.decoupleToDAG(fvsResult.fvs);
    const grounded = dagAAF.computeGroundedExtension();

    return {
      fvs: fvsResult.fvs,
      acyclicHypotheses: Array.from(dagAAF.arguments.keys()),
      groundedAccepted: Array.from(grounded.IN),
      removedCyclesCount: fvsResult.removedCyclesCount
    };
  }

  destroy() {
    for (const ctx of this.localContextRegistry.values()) {
      if (ctx.sdr) {
        try {
          SDR.release(ctx.sdr);
        } catch (e) {}
      }
    }
    this.localContextRegistry.clear();
  }
}
