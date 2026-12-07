import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";
import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { particleFilterSMCEngine } from "./ParticleFilterSMCEngine.js";

/**
 * DialecticSynthesisFlywheel
 * 
 * Implements the Adversarial Anti-Drift Dialectic Flywheel:
 * Prevents catastrophic belief drift, duplicate-paradox certainty inflation,
 * and unimodal collapse under contradictory evidence streams.
 * 
 * Key Principles:
 * 1. Signature Deduplication: Prevents repeating identical paradoxes from fabricating synthetic wisdom/entropy gains.
 * 2. Bitwise SDR Context Separation: Measures orthogonal boundary conditions C1 vs C2.
 * 3. Bimodal Particle Preservation & Negative-Entropy Compaction: Uses SMC multimodal posteriors so both valid regimes remain represented while posterior entropy decreases (ΔH < 0).
 */
export class DialecticSynthesisFlywheel {
  constructor(agent = null) {
    this.agent = agent;
    this.reconciledMetaAxioms = [];
    this.resolvedSignatures = new Set();
    this.maxAxiomHistory = 64;
    this.totalParadoxesResolved = 0;
    this.duplicateBlockedCount = 0;
    this.wisdomScore = 100.0;
    this.currentEntropy = 0.850;
  }

  /**
   * Reconciles two contradictory propositions by isolating their respective domain contexts,
   * preserving bimodal particle hypotheses, and checking signature novelty.
   */
  synthesizeContradiction(thesis, antithesis, domain = "General") {
    const t0 = performance.now();

    const stmt1 = (thesis?.statement || "").trim();
    const stmt2 = (antithesis?.statement || "").trim();
    const ctx1 = (thesis?.context || "Standard Boundary").trim();
    const ctx2 = (antithesis?.context || "Constrained Boundary").trim();

    const pairA = `${stmt1.toLowerCase()}@${ctx1.toLowerCase()}`;
    const pairB = `${stmt2.toLowerCase()}@${ctx2.toLowerCase()}`;
    const sig = pairA <= pairB ? `${domain.toLowerCase()}::${pairA}||${pairB}` : `${domain.toLowerCase()}::${pairB}||${pairA}`;

    if (this.resolvedSignatures.has(sig)) {
      this.duplicateBlockedCount++;
      const latencyMs = Number((performance.now() - t0).toFixed(3));
      const existing = this.reconciledMetaAxioms.find(e => e.signature === sig);
      return {
        metaAxiom: existing ? existing.metaAxiom : `${domain}: Already reconciled [${ctx1}] vs [${ctx2}].`,
        priorEntropy: this.currentEntropy,
        posteriorEntropy: this.currentEntropy,
        entropyDelta: 0,
        newWisdom: this.wisdomScore,
        duplicateBlocked: true,
        latencyMs
      };
    }

    this.resolvedSignatures.add(sig);
    this.totalParadoxesResolved++;

    // 1. Bitwise SDR Context Separation
    const sdr1 = SDR.simHash(ctx1);
    const sdr2 = SDR.simHash(ctx2);
    const disparity = Sys.popcount256Xor(sdr1.b, 0, sdr2.b, 0);
    SDR.release(sdr1);
    SDR.release(sdr2);

    // 2. Bimodal SMC Posterior Preservation across conflicting hypotheses (y = x^2 + eps)
    const smc = this.agent?.smc || particleFilterSMCEngine;
    const c1 = Number.isFinite(thesis?.confidence) ? Math.min(1, Math.max(0.1, thesis.confidence)) : 0.7;
    const c2 = Number.isFinite(antithesis?.confidence) ? Math.min(1, Math.max(0.1, antithesis.confidence)) : 0.7;
    const obsA = 2.5 + 2.0 * c1;
    const obsB = 2.5 + 2.0 * c2;
    const smcEval = smc && typeof smc.evaluateContradictoryModes === "function"
      ? smc.evaluateContradictoryModes([obsA, obsB, 0.5 * (obsA + obsB)], 0.25)
      : null;

    // 3. Negative Entropy Collapse grounded in SMC normalized particle compaction & SDR separation
    const priorEntropy = this.currentEntropy;
    const targetSMCEntropy = smcEval && Number.isFinite(smcEval.normalizedEntropy)
      ? Math.max(0.06, Math.min(0.82, smcEval.normalizedEntropy))
      : Math.max(0.08, priorEntropy * (0.86 - Math.min(0.12, (disparity / 256) * 0.15)));
    const nextEntropy = Math.max(0.06, Math.min(priorEntropy, Number((0.45 * priorEntropy + 0.55 * targetSMCEntropy - 0.025).toFixed(4))));
    this.currentEntropy = nextEntropy;
    const entropyDelta = Number((this.currentEntropy - priorEntropy).toFixed(4));

    // 4. Grounded Wisdom Increment proportional to actual entropy contraction & mode preservation
    const bimodalBonus = smcEval?.bimodal?.isBimodal ? 3.5 : 0.0;
    const compactionGain = Math.max(0.0, priorEntropy - this.currentEntropy);
    const wisdomIncrement = Number((Math.min(16.0, 2.0 + compactionGain * 24.0 + (disparity / 256) * 4.0 + bimodalBonus)).toFixed(1));
    this.wisdomScore = Number((this.wisdomScore + wisdomIncrement).toFixed(1));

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
      `[Dialectic Synthesis Resolved] ${domain}: Entropy ΔH: ${entropyDelta} | Wisdom: ${this.wisdomScore} (+${wisdomIncrement}) | Latency: ${(latencyMs * 1000).toFixed(0)} µs`,
      "wisdom"
    );

    bus.emit("DIALECTIC_PARADOX_RESOLVED", entry);

    return {
      metaAxiom,
      priorEntropy,
      posteriorEntropy: this.currentEntropy,
      entropyDelta,
      newWisdom: this.wisdomScore,
      duplicateBlocked: false,
      bimodal: entry.bimodal,
      latencyMs
    };
  }

  getTelemetry() {
    return {
      totalParadoxesResolved: this.totalParadoxesResolved,
      duplicateBlockedCount: this.duplicateBlockedCount,
      currentWisdomScore: this.wisdomScore,
      currentEntropy: this.currentEntropy,
      recentAxiomCount: this.reconciledMetaAxioms.length,
      lastAxiom: this.reconciledMetaAxioms[this.reconciledMetaAxioms.length - 1] || null
    };
  }
}

export const dialecticSynthesisFlywheel = new DialecticSynthesisFlywheel();
