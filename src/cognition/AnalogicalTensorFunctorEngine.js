import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";
import { semanticTensorPathEngine, SemanticTensorPathEngine } from "./SemanticTensorPathEngine.js";
import { dialecticAntiHallucinationEngine } from "./DialecticAntiHallucinationEngine.js";

/**
 * AnalogicalTensorFunctorEngine
 * 
 * Implements Phase 646 of the Cognitive Architecture Roadmap:
 * Cross-Domain Conceptual Metaphor & Analogical Tensor Functors.
 * 
 * Category Theory Grounding:
 * - A Functor F: C_source -> C_target preserves:
 *   1. Objects: S_s |-> S_t, O_s |-> O_t
 *   2. Morphisms: V_s |-> V_t
 *   3. Tensor Composition: F(rol(S,1) ⊕ rol(V,2) ⊕ rol(O,3)) = rol(F(S),1) ⊕ rol(F(V),2) ⊕ rol(F(O),3)
 * - Enables zero-observation synthetic hypothesis projection into novel target domains.
 * - Anti-hallucination verified via Belnap 4-valued bilattice checks.
 */
export class AnalogicalTensorFunctorEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.functors = new Map();
    this.transferHistory = [];
    this.maxHistory = 64;
    this.totalTransfers = 0;

    this._registerCanonicalFunctors();
  }

  _registerCanonicalFunctors() {
    // 1. Electromagnetism -> Hydraulics
    this.registerDomainFunctor({
      id: "EM_TO_HYDRAULICS",
      sourceDomain: "Electromagnetism",
      targetDomain: "Hydraulics",
      objectMap: {
        "voltage": "water pressure",
        "electrical current": "water flow rate",
        "wire": "pipe",
        "resistor": "pipe constriction",
        "capacitor": "water reservoir",
        "battery": "water pump"
      },
      morphismMap: {
        "drives": "drives",
        "restricts": "constricts",
        "transports": "channels",
        "charges": "fills"
      }
    });

    // 2. Physical Thermodynamics -> Information Theory
    this.registerDomainFunctor({
      id: "THERMO_TO_INFO",
      sourceDomain: "Thermodynamics",
      targetDomain: "Information Theory",
      objectMap: {
        "thermodynamic entropy": "shannon entropy",
        "molecular disorder": "informational uncertainty",
        "heat dissipation": "signal noise",
        "physical boundary": "channel capacity",
        "temperature gradient": "information flux"
      },
      morphismMap: {
        "measures": "measures",
        "dissipates": "attenuates",
        "governs": "bounds",
        "increases": "expands"
      }
    });

    // 3. Biological Immunology -> Software Cyber-Security
    this.registerDomainFunctor({
      id: "IMMUNO_TO_CYBER",
      sourceDomain: "Immunology",
      targetDomain: "Cyber-Security",
      objectMap: {
        "pathogen": "exploit payload",
        "antibody response": "signature detection",
        "cellular host": "system network",
        "lymphocyte memory": "threat intelligence rule",
        "phagocyte": "quarantine cleaner"
      },
      morphismMap: {
        "triggers": "triggers",
        "neutralizes": "quarantines",
        "infiltrates": "penetrates",
        "remembers": "indexes"
      }
    });

    // 4. Classical Mechanics -> Financial Dynamics
    this.registerDomainFunctor({
      id: "MECHANICS_TO_FINANCE",
      sourceDomain: "Classical Mechanics",
      targetDomain: "Financial Dynamics",
      objectMap: {
        "momentum": "market trend",
        "kinetic energy": "trading volume",
        "friction": "transaction costs",
        "gravitational mass": "capital capitalization",
        "velocity": "price drift"
      },
      morphismMap: {
        "accelerates": "amplifies",
        "resists": "dampens",
        "stabilizes": "equilibrates",
        "drives": "drives"
      }
    });
  }

  registerDomainFunctor(functor) {
    if (functor && functor.id) {
      this.functors.set(functor.id, functor);
    }
  }

  /**
   * Discovers matching functor between source and target domains or concepts.
   * @param {string} sourceStr
   * @param {string} targetStr
   * @returns {object|null}
   */
  findFunctor(sourceStr, targetStr) {
    const s = (sourceStr || "").toLowerCase();
    const t = (targetStr || "").toLowerCase();

    for (const functor of this.functors.values()) {
      const matchSource = s.includes(functor.sourceDomain.toLowerCase()) ||
        Object.keys(functor.objectMap).some(k => s.includes(k));
      const matchTarget = t.includes(functor.targetDomain.toLowerCase()) ||
        Object.values(functor.objectMap).some(v => t.includes(v));

      if (matchSource && matchTarget) {
        return functor;
      }
    }

    // Default to first matching source domain functor
    for (const functor of this.functors.values()) {
      if (Object.keys(functor.objectMap).some(k => s.includes(k))) {
        return functor;
      }
    }

    return this.functors.get("EM_TO_HYDRAULICS") || null;
  }

  /**
   * Projects a source assertion into a target domain through categorical functor F.
   * @param {string|object} sourceAssertion String sentence or { subject, verb, object }
   * @param {string} [functorIdOrTargetDomain]
   * @returns {{ success: boolean, sourceDomain: string, targetDomain: string, metaphor: string, projectedSentence: string, functorFidelity: number, antiHallucination: object, latencyMs: number }}
   */
  projectAnalogicalTensor(sourceAssertion, functorIdOrTargetDomain = null) {
    const t0 = performance.now();
    this.totalTransfers++;

    // 1. Parse source triple
    let s = "";
    let v = "";
    let o = "";

    if (typeof sourceAssertion === "string") {
      const parsed = bitwiseGrammarClassifier.classifySentence(sourceAssertion);
      s = parsed.subject;
      v = parsed.verb;
      o = parsed.object;
    } else if (sourceAssertion && typeof sourceAssertion === "object") {
      s = sourceAssertion.subject || "";
      v = sourceAssertion.verb || "";
      o = sourceAssertion.object || "";
    }

    // 2. Resolve Functor
    let functor = null;
    if (functorIdOrTargetDomain && this.functors.has(functorIdOrTargetDomain)) {
      functor = this.functors.get(functorIdOrTargetDomain);
    } else {
      functor = this.findFunctor(s || sourceAssertion, functorIdOrTargetDomain || "Hydraulics");
    }

    if (!functor) {
      return {
        success: false,
        sourceDomain: "Unknown",
        targetDomain: "Unknown",
        metaphor: "",
        projectedSentence: "",
        functorFidelity: 0,
        antiHallucination: null,
        latencyMs: performance.now() - t0
      };
    }

    // 3. Map objects and morphisms through functor F
    const mappedS = functor.objectMap[s.toLowerCase()] || s;
    const mappedV = functor.morphismMap[v.toLowerCase()] || v;
    const mappedO = functor.objectMap[o.toLowerCase()] || o;

    // 4. Compute structural fidelity via Vector Symbolic Architecture tensors
    const sSDR = SDR.simHash(s);
    const vSDR = SDR.simHash(v);
    const oSDR = SDR.simHash(o);
    const sourceTensor = SemanticTensorPathEngine.bindTriple(sSDR, vSDR, oSDR);

    const targetSSDR = SDR.simHash(mappedS);
    const targetVSDR = SDR.simHash(mappedV);
    const targetOSDR = SDR.simHash(mappedO);
    const projectedTargetTensor = SemanticTensorPathEngine.bindTriple(targetSSDR, targetVSDR, targetOSDR);

    // Structural preservation: test exact unbinding of target object from projected tensor
    const unbindCheck = SemanticTensorPathEngine.unbindObject(projectedTargetTensor, targetSSDR, targetVSDR);
    const unbindSimilarity = unbindCheck.hybridSimilarity(targetOSDR);

    // 5. Synthesize articulate conceptual metaphor & projected target sentence
    const metaphor = `${s} is to ${o} as ${mappedS} is to ${mappedO}.`;
    const projectedSentence = `${mappedS} ${mappedV} ${mappedO}.`;

    // 6. Anti-Hallucination verification of the projected hypothesis in the target domain
    const antiHallucination = dialecticAntiHallucinationEngine.evaluateProposition(projectedSentence);

    // Release allocated SDRs
    SDR.release(sSDR);
    SDR.release(vSDR);
    SDR.release(oSDR);
    SDR.release(sourceTensor);
    SDR.release(targetSSDR);
    SDR.release(targetVSDR);
    SDR.release(targetOSDR);
    SDR.release(projectedTargetTensor);
    SDR.release(unbindCheck);

    const latencyMs = performance.now() - t0;
    const result = {
      success: true,
      sourceDomain: functor.sourceDomain,
      targetDomain: functor.targetDomain,
      metaphor,
      projectedSentence,
      functorFidelity: Number(unbindSimilarity.toFixed(4)),
      antiHallucination,
      latencyMs: Number(latencyMs.toFixed(3)),
      timestamp: Date.now()
    };

    this.transferHistory.push(result);
    if (this.transferHistory.length > this.maxHistory) {
      this.transferHistory.shift();
    }

    bus.emit("ANALOGICAL_FUNCTOR_MAPPED", result);
    return result;
  }
}

export const analogicalTensorFunctorEngine = new AnalogicalTensorFunctorEngine();
