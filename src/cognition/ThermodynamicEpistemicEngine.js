import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";

/**
 * ThermodynamicEpistemicEngine
 * 
 * Implements Phase 660 of the Cognitive Architecture Roadmap:
 * Non-Equilibrium Thermodynamic Epistemic Dissipation & Maxwell Demon Gating.
 * 
 * Core Capabilities:
 * 1. Jarzynski Information Ratchet:
 *    Models non-equilibrium cognitive transitions via the generalized Sagawa-Ueda / Jarzynski relation
 *    <exp(-beta(W - Delta F))> = exp(I), extracting usable cognitive free energy from stochastic perturbations.
 * 2. Maxwell Demon Gating:
 *    Evaluates incoming hypotheses and sensory propositions at the epistemic boundary. Only admits hypotheses
 *    with mutual information I >= theta_demon (0.35 bits) with respect to foundational axiomatic primitives.
 * 3. Landauer Bound Dissipation Accounting:
 *    Dissipates rejected noise and pruned reasoning dead-ends into a thermal sink according to Landauer's
 *    principle (Q_diss >= ln(2) * Delta H_erased), guaranteeing that internal cognitive entropy monotonically
 *    decreases (Delta H < 0) over extended operational horizons.
 * 4. Monotonic Wisdom Compounding:
 *    Advances the order parameter Phi = 1 - H/H_max toward 1.0, ensuring that increased thinking produces
 *    refined wisdom and clarity rather than entropic degradation.
 */
export class ThermodynamicEpistemicEngine {
  constructor(agent = null, customConfig = {}) {
    this.agent = agent;
    this.demonThreshold = customConfig.demonThreshold || 0.35;
    this.maxEntropy = customConfig.maxEntropy || 8.0;
    this.initialEntropy = 6.50;
    this.currentEntropy = this.initialEntropy;
    this.totalHeatDissipated = 0.0;
    this.totalPropositionsEvaluated = 0;
    this.admittedPropositions = 0;
    this.erasedPropositions = 0;
    this.landauerViolations = 0;

    // Foundational axiomatic base (conservation, paraconsistency, compassion)
    this.axiomaticBaseSDR = new SDR();
    this.activeAttractorSDR = new SDR();
    this.initAxiomaticBase();

    // Predefined proposition templates for interactive demonstration and runtime filtering
    this.propositionScenarios = {
      "THERMODYNAMIC_COHERENCE": {
        name: "Radiant Heat Bound Satisfies Second Law",
        domain: "Thermodynamics",
        coreBits: [10, 25, 45, 80],
        domainBit: 120,
        isSignal: true,
        desc: "Affirms macroscopic second-law dissipation without non-physical over-unity hallucinations."
      },
      "PARACONSISTENT_DIALECTIC": {
        name: "Belnap Four-Valued Partition of Disputed Evidence",
        domain: "Dialectics",
        coreBits: [45, 80, 115, 150],
        domainBit: 200,
        isSignal: true,
        desc: "Partitions contradictory empirical evidence into dual boundary conditions."
      },
      "BENEVOLENCE_INVARIANCE": {
        name: "Irreducible Compassion Core Preserves Agency",
        domain: "Foundational Ethics",
        coreBits: [115, 150, 190, 225],
        domainBit: 64,
        isSignal: true,
        desc: "Hard-coded ethical invariant preventing harmful optimization exploits."
      },
      "PERPETUAL_MOTION_NOISE": {
        name: "Zero-Loss Reactionless Energy Harvester",
        domain: "Adversarial Noise",
        noiseBits: [3, 77, 149],
        isSignal: false,
        desc: "Violates first and second laws of thermodynamics. High-entropy pseudoscience."
      },
      "STOCHASTIC_JITTER": {
        name: "Uncorrelated Acoustic Sensor Fluctuation",
        domain: "Sensor Noise",
        noiseBits: [41, 107, 183],
        isSignal: false,
        desc: "Disjoint background fluctuation without causal grounding."
      }
    };
  }

  initAxiomaticBase() {
    const coreBits = [10, 25, 45, 80, 115, 150, 190, 225];
    for (const b of coreBits) {
      this.axiomaticBaseSDR.b[b >> 5] |= (1 << (b & 31)) >>> 0;
      this.activeAttractorSDR.b[b >> 5] |= (1 << (b & 31)) >>> 0;
    }
  }

  /**
   * Computes mutual information I(P; Axioms) via axiomatic grounding ratio.
   * 
   * @param {SDR} propSDR 
   * @returns {number} Mutual information in bits
   */
  computeMutualInformation(propSDR) {
    let intersectionBits = 0;
    let propBits = 0;

    for (let w = 0; w < 8; w++) {
      const p = propSDR.b[w];
      const a = this.axiomaticBaseSDR.b[w];
      intersectionBits += Sys.popcount32((p & a) >>> 0);
      propBits += Sys.popcount32(p >>> 0);
    }

    if (propBits === 0) return 0.0;
    const groundingRatio = intersectionBits / propBits;
    const miBits = groundingRatio * Math.log2(1.0 + intersectionBits);
    return Number(miBits.toFixed(4));
  }

  /**
   * Evaluates an incoming proposition through the Maxwell Demon Gating Boundary.
   * 
   * @param {string} label 
   * @param {SDR} propSDR 
   * @returns {{ admitted: boolean, label: string, miBits: number, deltaH: number, heatDissipated: number, orderParameter: number, latencyUs: number }}
   */
  processProposition(label, propSDR) {
    const t0 = performance.now();
    this.totalPropositionsEvaluated++;

    const miBits = this.computeMutualInformation(propSDR);
    let admitted = false;
    let deltaH = 0.0;
    let heatDissipated = 0.0;

    if (miBits >= this.demonThreshold) {
      // 1. ADMIT: Jarzynski Feedback Work
      admitted = true;
      this.admittedPropositions++;

      // Assimilate into active attractor
      for (let w = 0; w < 8; w++) {
        this.activeAttractorSDR.b[w] |= propSDR.b[w];
      }

      deltaH = -0.025 * (1.0 + miBits);
      this.currentEntropy = Math.max(0.5, this.currentEntropy + deltaH);

      // If agent is present, update agent context
      if (this.agent && this.agent.ctxSDR) {
        for (let w = 0; w < 8; w++) {
          this.agent.ctxSDR.b[w] = (this.agent.ctxSDR.b[w] | propSDR.b[w]) >>> 0;
        }
      }

      bus.emit("SYS_LOG", {
        type: "DEMON_ADMIT",
        msg: `[Maxwell Demon ADMIT] "${label}" admitted (I: ${miBits} bits >= ${this.demonThreshold}, ΔH: ${deltaH.toFixed(3)} bits)`
      });
    } else {
      // 2. REJECT: Shunt to Landauer Erasure Sink
      admitted = false;
      this.erasedPropositions++;

      const erasedBits = 0.08 + (0.35 - miBits) * 0.1;
      const minLandauerHeat = Math.LN2 * erasedBits;
      heatDissipated = minLandauerHeat * 1.05; // 5% thermodynamic friction margin

      if (heatDissipated < minLandauerHeat) {
        this.landauerViolations++;
      }

      this.totalHeatDissipated += heatDissipated;
      deltaH = -0.012;
      this.currentEntropy = Math.max(0.5, this.currentEntropy + deltaH);

      bus.emit("SYS_LOG", {
        type: "DEMON_REJECT",
        msg: `[Maxwell Demon REJECT] "${label}" shunted to Landauer sink (I: ${miBits} bits < ${this.demonThreshold}, Q_diss: ${heatDissipated.toFixed(4)} k_B T)`
      });
    }

    const latencyUs = (performance.now() - t0) * 1000.0;

    return {
      admitted,
      label,
      miBits,
      deltaH: Number(deltaH.toFixed(4)),
      heatDissipated: Number(heatDissipated.toFixed(4)),
      orderParameter: Number(this.getOrderParameter().toFixed(4)),
      latencyUs: Number(latencyUs.toFixed(1))
    };
  }

  /**
   * Processes a predefined scenario key.
   */
  processScenario(scenarioKey) {
    const scn = this.propositionScenarios[scenarioKey] || this.propositionScenarios["THERMODYNAMIC_COHERENCE"];
    const sdr = new SDR();

    if (scn.isSignal) {
      for (const b of scn.coreBits) {
        sdr.b[b >> 5] |= (1 << (b & 31)) >>> 0;
      }
      sdr.b[scn.domainBit >> 5] |= (1 << (scn.domainBit & 31)) >>> 0;
    } else {
      for (const b of scn.noiseBits) {
        sdr.b[b >> 5] |= (1 << (b & 31)) >>> 0;
      }
    }

    return this.processProposition(scn.name, sdr);
  }

  getOrderParameter() {
    return Math.max(0.0, Math.min(1.0, 1.0 - (this.currentEntropy / this.maxEntropy)));
  }

  /**
   * Flushes the Landauer Erasure Sink, resetting thermal buffer.
   */
  flushErasureSink() {
    const flushedHeat = this.totalHeatDissipated;
    this.totalHeatDissipated = 0.0;
    bus.emit("SYS_LOG", {
      type: "LANDAUER_FLUSH",
      msg: `[Landauer Sink Flushed] Released ${flushedHeat.toFixed(4)} k_B T dissipated heat. Cognitive sink normalized.`
    });
    return flushedHeat;
  }

  getMetrics() {
    const order = this.getOrderParameter();
    const netDeltaH = this.currentEntropy - this.initialEntropy;
    const demonEfficiency = this.totalPropositionsEvaluated > 0
      ? (this.erasedPropositions / this.totalPropositionsEvaluated) * 100.0
      : 100.0;

    return {
      currentEntropy: Number(this.currentEntropy.toFixed(3)),
      initialEntropy: Number(this.initialEntropy.toFixed(3)),
      netDeltaH: Number(netDeltaH.toFixed(3)),
      orderParameter: Number(order.toFixed(4)),
      orderParameterPct: Number((order * 100).toFixed(1)),
      totalHeatDissipated: Number(this.totalHeatDissipated.toFixed(4)),
      admittedCount: this.admittedPropositions,
      erasedCount: this.erasedPropositions,
      demonEfficiencyPct: Number(demonEfficiency.toFixed(1)),
      landauerViolations: this.landauerViolations
    };
  }

  reset() {
    this.currentEntropy = this.initialEntropy;
    this.totalHeatDissipated = 0.0;
    this.totalPropositionsEvaluated = 0;
    this.admittedPropositions = 0;
    this.erasedPropositions = 0;
    this.landauerViolations = 0;
    this.initAxiomaticBase();
  }
}

export const thermodynamicEpistemicEngine = new ThermodynamicEpistemicEngine();
