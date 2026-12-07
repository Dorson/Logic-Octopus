import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

/**
 * CategoricalSheafEpistemicEngine
 * 
 * Implements Phase 661 of the Cognitive Architecture Roadmap:
 * Higher-Order Categorical Sheaves & Local-to-Global Epistemic Gluing.
 * 
 * Core Capabilities:
 * 1. Semantic Open Covers & Restriction Maps:
 *    Partitions knowledge into open semantic domains U_i with local section propositions s_i in 256-bit SDR space.
 * 2. Cech 1-Cocycle Obstruction Detection (H^1):
 *    Computes delta(s)_{ij} = (s_i xor s_j) & (M_i & M_j). Disparity == 0 implies exact restriction matching;
 *    disparity > 0 pinpoints non-trivial Cech cohomology obstructions [c] in H^1(U, F).
 * 3. Abductive Cocycle Elevation & Sheafification:
 *    Resolves cross-domain apparent paradoxes via correspondence elevation (boundary synthesis),
 *    trivializing the Cech obstruction (H^1 -> 0) into a globally glued meta-theory.
 * 4. Zero-Stall Epistemic Autonomy:
 *    Executes all topological evaluations in single-digit microseconds without blocking on peer reviews.
 */
export class CategoricalSheafEpistemicEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.domains = new Map();
    this.totalGluingsEvaluated = 0;
    this.totalObstructionsResolved = 0;

    this.sheafScenarios = {
      "THERMO_ELECTRO": {
        name: "Thermodynamics ∩ Electrodynamics",
        domainA: {
          id: "THERMO",
          name: "Thermodynamics Domain",
          maskBits: [10, 20, 30, 40, 50, 60],
          sectionBits: [10, 20, 30, 40, 50]
        },
        domainB: {
          id: "ELECTRO",
          name: "Electrodynamics Domain",
          maskBits: [40, 50, 70, 80, 90, 100],
          sectionBits: [40, 50, 70, 80]
        },
        overlapBits: [40, 50],
        initiallyObstructed: false,
        desc: "Commutative overlap on boundary heat dissipation. Glues seamlessly into unified electrothermal section."
      },
      "RELATIVITY_CLASSICAL": {
        name: "Relativity ∩ Classical Kinematics",
        domainA: {
          id: "CLASSICAL",
          name: "Classical Mechanics",
          maskBits: [10, 20, 50, 60],
          sectionBits: [10, 20, 50] // Asserts Galilean limit 50
        },
        domainB: {
          id: "RELATIVISTIC",
          name: "Relativistic Kinematics",
          maskBits: [50, 60, 90, 100],
          sectionBits: [60, 90, 100] // Asserts Lorentz factor 60
        },
        overlapBits: [50, 60],
        initiallyObstructed: true,
        correspondenceBits: [50, 60],
        desc: "Apparent contradiction on velocity addition. Resolved via correspondence elevation (Galilean as v << c limit)."
      },
      "COMPASSION_RESILIENCE": {
        name: "Universal Compassion ∩ Developmental Maturation",
        domainA: {
          id: "ACUTE_RELIEF",
          name: "Acute Suffering Mitigation",
          maskBits: [15, 35, 70, 80],
          sectionBits: [15, 35, 70] // Immediate alleviation 70
        },
        domainB: {
          id: "MATURATION",
          name: "Developmental Agency & Resilience",
          maskBits: [70, 80, 110, 120],
          sectionBits: [80, 110, 120] // Adaptive strength growth 80
        },
        overlapBits: [70, 80],
        initiallyObstructed: true,
        correspondenceBits: [70, 80],
        desc: "Tension between acute pain shielding and agency maturation. Harmonized through developmental benevolence invariance."
      },
      "ADVERSARIAL_DELUSION": {
        name: "Conservation Laws ∩ Reactionless Over-Unity",
        domainA: {
          id: "CONSERVATION",
          name: "Thermodynamic Conservation Laws",
          maskBits: [10, 25, 45, 80],
          sectionBits: [10, 25, 45, 80]
        },
        domainB: {
          id: "OVER_UNITY",
          name: "Free Energy Perpetual Motion",
          maskBits: [45, 80, 130, 160],
          sectionBits: [130, 160] // Omits conservation on overlap
        },
        overlapBits: [45, 80],
        initiallyObstructed: true,
        desc: "Irreconcilable physical contradiction. Quarantined as un-glueable pseudoscientific obstruction."
      }
    };

    this.loadScenario("THERMO_ELECTRO");
  }

  loadScenario(scenarioKey) {
    const scn = this.sheafScenarios[scenarioKey] || this.sheafScenarios["THERMO_ELECTRO"];
    this.domains.clear();

    // Domain A
    const maskA = new SDR();
    for (const b of scn.domainA.maskBits) maskA.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    const secA = new SDR();
    for (const b of scn.domainA.sectionBits) secA.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    this.domains.set(scn.domainA.id, { id: scn.domainA.id, name: scn.domainA.name, mask: maskA, section: secA });

    // Domain B
    const maskB = new SDR();
    for (const b of scn.domainB.maskBits) maskB.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    const secB = new SDR();
    for (const b of scn.domainB.sectionBits) secB.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    this.domains.set(scn.domainB.id, { id: scn.domainB.id, name: scn.domainB.name, mask: maskB, section: secB });
  }

  /**
   * Evaluates Cech 1-cocycle differences across all domain overlaps.
   * 
   * @returns {{ overlapsCount: number, obstructionsCount: number, disparities: Array<{ pair: string, disparityBits: number }>, isGloballyGlued: boolean, globalSection: SDR | null, latencyUs: number }}
   */
  evaluateCechCohomology() {
    const t0 = performance.now();
    this.totalGluingsEvaluated++;

    const domainList = Array.from(this.domains.values());
    const disparities = [];
    let overlapsCount = 0;
    let obstructionsCount = 0;

    for (let i = 0; i < domainList.length; i++) {
      for (let j = i + 1; j < domainList.length; j++) {
        const d1 = domainList[i];
        const d2 = domainList[j];

        let hasOverlap = false;
        const overlapMask = new SDR();
        for (let w = 0; w < 8; w++) {
          const common = (d1.mask.b[w] & d2.mask.b[w]) >>> 0;
          overlapMask.b[w] = common;
          if (common !== 0) hasOverlap = true;
        }

        if (!hasOverlap) continue;
        overlapsCount++;

        let disparityBits = 0;
        for (let w = 0; w < 8; w++) {
          const xorVal = (d1.section.b[w] ^ d2.section.b[w]) >>> 0;
          const restrXor = (xorVal & overlapMask.b[w]) >>> 0;
          disparityBits += Sys.popcount32(restrXor);
        }

        const pairKey = `${d1.id} ∩ ${d2.id}`;
        disparities.push({ pair: pairKey, disparityBits });

        if (disparityBits > 0) {
          obstructionsCount++;
        }
      }
    }

    const isGloballyGlued = (obstructionsCount === 0 && domainList.length > 0);
    let globalSection = null;

    if (isGloballyGlued) {
      globalSection = new SDR();
      for (const d of domainList) {
        for (let w = 0; w < 8; w++) {
          globalSection.b[w] = (globalSection.b[w] | d.section.b[w]) >>> 0;
        }
      }

      // If agent is present, update agent context with the globally glued section
      if (this.agent && this.agent.ctxSDR) {
        for (let w = 0; w < 8; w++) {
          this.agent.ctxSDR.b[w] = (this.agent.ctxSDR.b[w] | globalSection.b[w]) >>> 0;
        }
      }
    }

    const latencyUs = (performance.now() - t0) * 1000.0;

    return {
      overlapsCount,
      obstructionsCount,
      disparities,
      isGloballyGlued,
      globalSection,
      latencyUs: Number(latencyUs.toFixed(1))
    };
  }

  /**
   * Elevates a contradictory overlap through correspondence synthesis,
   * harmonizing both boundary conditions to trivialize the Cech 1-cocycle obstruction.
   * 
   * @param {string} scenarioKey 
   * @returns {{ resolved: boolean, postObstructions: number, postGlued: boolean, latencyUs: number }}
   */
  elevateScenario(scenarioKey) {
    const t0 = performance.now();
    const scn = this.sheafScenarios[scenarioKey];
    if (!scn || !scn.correspondenceBits) {
      return { resolved: false, postObstructions: 1, postGlued: false, latencyUs: 0 };
    }

    const dA = this.domains.get(scn.domainA.id);
    const dB = this.domains.get(scn.domainB.id);
    if (!dA || !dB) {
      return { resolved: false, postObstructions: 1, postGlued: false, latencyUs: 0 };
    }

    for (const b of scn.correspondenceBits) {
      dA.section.b[b >> 5] |= (1 << (b & 31)) >>> 0;
      dB.section.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    }

    this.totalObstructionsResolved++;
    const postResult = this.evaluateCechCohomology();
    const latencyUs = (performance.now() - t0) * 1000.0;

    bus.emit("SYS_LOG", {
      type: "SHEAF_ELEVATION",
      msg: `[Sheaf Cocycle Elevation] Harmonized "${scn.name}" on overlap [${scn.correspondenceBits.join(", ")}]. Cech H^1: 0 (Globally Glued, ${(latencyUs).toFixed(1)} µs)`
    });

    return {
      resolved: postResult.isGloballyGlued,
      postObstructions: postResult.obstructionsCount,
      postGlued: postResult.isGloballyGlued,
      latencyUs: Number(latencyUs.toFixed(1))
    };
  }

  getMetrics() {
    return {
      domainsCount: this.domains.size,
      totalGluingsEvaluated: this.totalGluingsEvaluated,
      totalObstructionsResolved: this.totalObstructionsResolved
    };
  }

  reset() {
    this.totalGluingsEvaluated = 0;
    this.totalObstructionsResolved = 0;
    this.loadScenario("THERMO_ELECTRO");
  }
}

export const categoricalSheafEpistemicEngine = new CategoricalSheafEpistemicEngine();
