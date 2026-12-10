import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { particleFilterSMCEngine } from "./ParticleFilterSMCEngine.js";
import { mirrorDescentLyapunovFlowEngine } from "./MirrorDescentLyapunovFlowEngine.js";

/**
 * DialecticSynthesisFlywheel
 * 
 * Implements the Adversarial Anti-Drift Dialectic Flywheel:
 * Prevents catastrophic belief drift, duplicate-paradox certainty inflation,
 * and unimodal collapse under contradictory evidence streams.
 * 
 * Key Principles:
 * 1. Signature & Evidence-Delta Deduplication: Blocks identical paradox spam (+0 synthetic wisdom),
 *    while re-synthesizing via Mirror-Descent Lyapunov Flow when underlying evidence confidences materially shift.
 * 2. Bitwise SDR Context Separation: Measures orthogonal boundary conditions C1 vs C2.
 * 3. Bimodal Particle Preservation & PAC-Bayes Lyapunov Contraction: Couples SMC multimodal
 *    preservation with Phase 757 MDLF KL-proximal entropy contraction (ΔV <= 0, ΔH <= 0)
 *    and unified wisdom synchronization across AgentCore and AutonomousThoughtSelector.
 */
export class DialecticSynthesisFlywheel {
  constructor(agent = null) {
    this.agent = agent;
    this.reconciledMetaAxioms = [];
    this.resolvedSignatures = new Map();
    this.maxAxiomHistory = 64;
    this.maxSignatureHistory = 256;
    this.totalParadoxesResolved = 0;
    this.duplicateBlockedCount = 0;
    this.wisdomScore = agent?.thoughtSelector?.wisdomScore ?? 0.0;
    this.currentEntropy = 0.850;
    this.currentLyapunov = 1.150;
    this.currentPacBound = 0.480;
  }

  /**
   * Reconciles two contradictory propositions by isolating their respective domain contexts,
   * preserving bimodal particle hypotheses, and contracting PAC-Bayes Lyapunov entropy.
   */
  synthesizeContradiction(thesis, antithesis, domain = "General", options = {}) {
    const t0 = performance.now();

    const stmt1 = (thesis?.statement || "").trim();
    const stmt2 = (antithesis?.statement || "").trim();
    const ctx1 = (thesis?.context || "Standard Boundary").trim();
    const ctx2 = (antithesis?.context || "Constrained Boundary").trim();

    const c1 = Number.isFinite(thesis?.confidence) ? Math.min(1, Math.max(0.1, thesis.confidence)) : 0.7;
    const c2 = Number.isFinite(antithesis?.confidence) ? Math.min(1, Math.max(0.1, antithesis.confidence)) : 0.7;

    const pairA = `${stmt1.toLowerCase()}@${ctx1.toLowerCase()}`;
    const pairB = `${stmt2.toLowerCase()}@${ctx2.toLowerCase()}`;
    const sig = pairA <= pairB ? `${domain.toLowerCase()}::${pairA}||${pairB}` : `${domain.toLowerCase()}::${pairB}||${pairA}`;

    const prevSig = this.resolvedSignatures.get(sig);
    if (prevSig && Math.abs(prevSig.c1 - c1) < 0.08 && Math.abs(prevSig.c2 - c2) < 0.08) {
      this.duplicateBlockedCount++;
      const latencyMs = Number((performance.now() - t0).toFixed(3));
      const existing = this.reconciledMetaAxioms.find(e => e.signature === sig);
      if (this.agent?.thoughtSelector) {
        this.wisdomScore = this.agent.thoughtSelector.wisdomScore;
      }
      return {
        metaAxiom: existing ? existing.metaAxiom : `${domain}: Already reconciled [${ctx1}] vs [${ctx2}].`,
        priorEntropy: this.currentEntropy,
        posteriorEntropy: this.currentEntropy,
        entropyDelta: 0,
        newWisdom: this.wisdomScore,
        lyapunovEnergy: this.currentLyapunov,
        pacBound: this.currentPacBound,
        duplicateBlocked: true,
        latencyMs
      };
    }

    if (this.resolvedSignatures.size >= this.maxSignatureHistory) {
      const oldestKey = this.resolvedSignatures.keys().next().value;
      if (oldestKey !== undefined) this.resolvedSignatures.delete(oldestKey);
    }
    this.resolvedSignatures.set(sig, { c1, c2, updatedAt: Date.now() });
    this.totalParadoxesResolved++;

    // 1. Bitwise SDR Context Separation
    const sdr1 = SDR.simHash(ctx1);
    const sdr2 = SDR.simHash(ctx2);
    const disparity = Sys.popcount256Xor(sdr1.b, 0, sdr2.b, 0);
    SDR.release(sdr1);
    SDR.release(sdr2);

    // 2. Bimodal SMC Posterior Preservation across conflicting hypotheses (y = x^2 + eps)
    const smc = this.agent?.smc || particleFilterSMCEngine;
    const obsA = 2.5 + 2.0 * c1;
    const obsB = 2.5 + 2.0 * c2;
    const smcEval = smc && typeof smc.evaluateContradictoryModes === "function"
      ? smc.evaluateContradictoryModes([obsA, obsB, 0.5 * (obsA + obsB)], 0.25)
      : null;

    // 3. Mirror-Descent Lyapunov Flow (MDLF) PAC-Bayes Entropy & Wisdom Contraction
    const mdlf = this.agent?.mdlfEngine || mirrorDescentLyapunovFlowEngine;
    const mdlfStep = mdlf && typeof mdlf.stepWisdomLyapunov === "function"
      ? mdlf.stepWisdomLyapunov({
          evidenceGain: Math.max(c1, c2),
          disparity,
          contradictionResolved: true,
          bimodalPreserved: Boolean(smcEval?.bimodal?.isBimodal),
          noiseLevel: Math.abs(c1 - c2) * 0.25
        })
      : null;

    const priorEntropy = this.currentEntropy;
    const targetSMCEntropy = smcEval && Number.isFinite(smcEval.normalizedEntropy)
      ? Math.max(0.06, Math.min(0.82, smcEval.normalizedEntropy))
      : Math.max(0.08, priorEntropy * (0.86 - Math.min(0.12, (disparity / 256) * 0.15)));
    const mdlfTarget = mdlfStep ? mdlfStep.posteriorEntropy : targetSMCEntropy;
    const nextEntropy = Math.max(
      0.04,
      Math.min(priorEntropy, Number((0.40 * targetSMCEntropy + 0.60 * mdlfTarget).toFixed(4)))
    );
    this.currentEntropy = nextEntropy;
    const entropyDelta = Number((this.currentEntropy - priorEntropy).toFixed(4));
    if (mdlfStep) {
      this.currentLyapunov = Math.min(this.currentLyapunov, mdlfStep.posteriorLyapunov);
      this.currentPacBound = mdlfStep.pacBound;
    }

    // 4. Grounded Wisdom Increment synchronized cleanly across DialecticFlywheel & ThoughtSelector
    const bimodalBonus = smcEval?.bimodal?.isBimodal ? 2.5 : 0.0;
    const compactionGain = Math.max(0.0, priorEntropy - this.currentEntropy);
    const mdlfGain = mdlfStep ? mdlfStep.wisdomGain * 0.35 : 0.0;
    const wisdomIncrement = Number(Math.min(12.0, 2.0 + compactionGain * 18.0 + (disparity / 256) * 3.0 + bimodalBonus + mdlfGain).toFixed(1));

    if (this.agent?.thoughtSelector) {
      const ts = this.agent.thoughtSelector;
      const incPts = Math.max(1, Math.round(wisdomIncrement * 0.5));
      ts.wisdomScore += incPts;
      const progress = ts.wisdomScore / 150.0;
      ts.epistemicMaturity = Math.min(1.0, Number((0.05 + 0.95 * (progress / (1.0 + progress))).toFixed(3)));
      ts.wisdomTitle = typeof ts.getMaturityTitle === "function" ? ts.getMaturityTitle() : (ts.wisdomTitle || "Initiate");
      this.agent.epistemicMaturity = ts.epistemicMaturity;
      this.agent.wisdomScore = ts.wisdomScore;
      this.agent.wisdomTitle = ts.wisdomTitle;
      this.wisdomScore = ts.wisdomScore;
    } else {
      this.wisdomScore = Number((this.wisdomScore + wisdomIncrement).toFixed(1));
    }

    if (!options.skipEntropySync && this.agent?.cognition && typeof this.agent.cognition.updateConflictEntropy === "function") {
      try {
        this.agent.cognition.updateConflictEntropy({ contradictionResolved: true, stepMdlf: false });
      } catch (_) {}
    }

    const modeSummary = smcEval?.bimodal?.isBimodal
      ? ` · Bimodal SMC [${smcEval.bimodal.negModeMean.toFixed(2)}, +${smcEval.bimodal.posModeMean.toFixed(2)}]`
      : "";
    const metaAxiom = `${domain}: Reconciled "${stmt1.slice(0, 48)}${stmt1.length > 48 ? "..." : ""}" under [${ctx1}] with "${stmt2.slice(0, 48)}${stmt2.length > 48 ? "..." : ""}" under [${ctx2}] (Disparity: ${disparity}/256${modeSummary})`;

    const latencyMs = Number((performance.now() - t0).toFixed(3));

    const entry = {
      signature: sig,
      domain,
      metaAxiom,
      thesis,
      antithesis,
      disparity,
      bimodal: smcEval?.bimodal || null,
      entropyDelta,
      posteriorEntropy: this.currentEntropy,
      lyapunovEnergy: this.currentLyapunov,
      pacBound: this.currentPacBound,
      wisdomScore: this.wisdomScore,
      latencyMs,
      timestamp: Date.now()
    };

    this.reconciledMetaAxioms.push(entry);
    if (this.reconciledMetaAxioms.length > this.maxAxiomHistory) {
      this.reconciledMetaAxioms.shift();
    }

    ThoughtLogger.log(
      "DIALECTIC_FLYWHEEL",
      `[Dialectic Synthesis Resolved] ${domain}: Entropy ΔH: ${entropyDelta} | PAC: ${this.currentPacBound.toFixed(3)} | Wisdom: ${this.wisdomScore} (+${wisdomIncrement}) | Latency: ${(latencyMs * 1000).toFixed(0)} µs`,
      "wisdom"
    );

    bus.emit("DIALECTIC_PARADOX_RESOLVED", entry);

    return {
      metaAxiom,
      priorEntropy,
      posteriorEntropy: this.currentEntropy,
      entropyDelta,
      lyapunovEnergy: this.currentLyapunov,
      pacBound: this.currentPacBound,
      newWisdom: this.wisdomScore,
      duplicateBlocked: false,
      bimodal: entry.bimodal,
      latencyMs
    };
  }

  getTelemetry() {
    if (this.agent?.thoughtSelector) {
      this.wisdomScore = this.agent.thoughtSelector.wisdomScore;
    }
    return {
      totalParadoxesResolved: this.totalParadoxesResolved,
      duplicateBlockedCount: this.duplicateBlockedCount,
      currentWisdomScore: this.wisdomScore,
      currentEntropy: this.currentEntropy,
      currentLyapunov: this.currentLyapunov,
      currentPacBound: this.currentPacBound,
      recentAxiomCount: this.reconciledMetaAxioms.length,
      lastAxiom: this.reconciledMetaAxioms[this.reconciledMetaAxioms.length - 1] || null
    };
  }
}

export const dialecticSynthesisFlywheel = new DialecticSynthesisFlywheel();
