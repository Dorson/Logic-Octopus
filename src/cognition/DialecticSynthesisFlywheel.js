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
    this.partitionSignatures = new Map();
    // Legacy alias retained for callers that inspect the old signature cache.
    this.resolvedSignatures = this.partitionSignatures;
    this.maxAxiomHistory = 64;
    this.maxSignatureHistory = 256;
    this.totalParadoxesResolved = 0; // Reserved for independently verified resolutions.
    this.totalContextPartitions = 0;
    this.duplicateBlockedCount = 0;
    this.wisdomScore = agent?.thoughtSelector?.wisdomScore ?? 0.0;
    this.currentEntropy = 0.850;
    this.currentLyapunov = 1.150;
    this.currentPacBound = 0.480;
  }

  /**
   * Partitions two competing propositions by their supplied contexts.
   *
   * Context separation is a useful representation operation, but by itself it
   * does not prove either proposition, resolve the factual conflict, or justify
   * wisdom / global entropy changes.
   */
  synthesizeContradiction(thesis, antithesis, domain = "General", options = {}) {
    const t0 = performance.now();
    const stmt1 = String(thesis?.statement || "").trim();
    const stmt2 = String(antithesis?.statement || "").trim();
    const ctx1 = String(thesis?.context || "Standard Boundary").trim();
    const ctx2 = String(antithesis?.context || "Constrained Boundary").trim();

    const c1 = Number.isFinite(thesis?.confidence) ? Math.min(1, Math.max(0.1, thesis.confidence)) : 0.7;
    const c2 = Number.isFinite(antithesis?.confidence) ? Math.min(1, Math.max(0.1, antithesis.confidence)) : 0.7;
    const pairA = `${stmt1.toLowerCase()}@${ctx1.toLowerCase()}`;
    const pairB = `${stmt2.toLowerCase()}@${ctx2.toLowerCase()}`;
    const sig = pairA <= pairB
      ? `${String(domain).toLowerCase()}::${pairA}||${pairB}`
      : `${String(domain).toLowerCase()}::${pairB}||${pairA}`;

    // A confidence-only edit is not new evidence and must not reopen the same partition.
    const existing = this.partitionSignatures.get(sig);
    if (existing) {
      this.duplicateBlockedCount++;
      return {
        metaAxiom: existing.metaAxiom,
        priorEntropy: this.currentEntropy,
        posteriorEntropy: this.currentEntropy,
        entropyDelta: 0,
        candidateHypothesisEntropy: existing.candidateHypothesisEntropy ?? null,
        newWisdom: this.agent?.thoughtSelector?.wisdomScore ?? this.wisdomScore,
        duplicateBlocked: true,
        resolutionStatus: "CONTEXT_PARTITIONED",
        epistemicallyResolved: false,
        evidenceGrounded: false,
        latencyMs: Number((performance.now() - t0).toFixed(3))
      };
    }

    if (this.partitionSignatures.size >= this.maxSignatureHistory) {
      const oldestKey = this.partitionSignatures.keys().next().value;
      if (oldestKey !== undefined) this.partitionSignatures.delete(oldestKey);
    }

    // Measure context separation, but do not treat caller-supplied confidence as evidence.
    const sdr1 = SDR.simHash(ctx1);
    const sdr2 = SDR.simHash(ctx2);
    const disparity = Sys.popcount256Xor(sdr1.b, 0, sdr2.b, 0);
    SDR.release(sdr1);
    SDR.release(sdr2);

    // SMC may estimate the shape of the supplied competing-mode representation.
    // Its result remains a diagnostic only; it is not accumulated as factual learning.
    const smc = this.agent?.smc || particleFilterSMCEngine;
    const obsA = 2.5 + 2.0 * c1;
    const obsB = 2.5 + 2.0 * c2;
    const smcEval = smc && typeof smc.evaluateContradictoryModes === "function"
      ? smc.evaluateContradictoryModes([obsA, obsB, 0.5 * (obsA + obsB)], 0.25)
      : null;
    const candidateHypothesisEntropy = smcEval && Number.isFinite(smcEval.normalizedEntropy)
      ? Number(Math.max(0.06, Math.min(0.82, smcEval.normalizedEntropy)).toFixed(4))
      : null;

    const metaAxiom = `${domain}: Context-partitioned "${stmt1.slice(0, 48)}${stmt1.length > 48 ? "..." : ""}" under [${ctx1}] from "${stmt2.slice(0, 48)}${stmt2.length > 48 ? "..." : ""}" under [${ctx2}]. No factual resolution is claimed (context disparity: ${disparity}/256).`;
    const latencyMs = Number((performance.now() - t0).toFixed(3));
    const entry = {
      signature: sig,
      domain,
      metaAxiom,
      thesis,
      antithesis,
      disparity,
      bimodal: smcEval?.bimodal || null,
      candidateHypothesisEntropy,
      resolutionStatus: "CONTEXT_PARTITIONED",
      epistemicallyResolved: false,
      evidenceGrounded: false,
      latencyMs,
      timestamp: Date.now()
    };

    this.partitionSignatures.set(sig, entry);
    this.totalContextPartitions++;
    this.wisdomScore = this.agent?.thoughtSelector?.wisdomScore ?? this.wisdomScore;
    this.reconciledMetaAxioms.push(entry);
    if (this.reconciledMetaAxioms.length > this.maxAxiomHistory) {
      this.reconciledMetaAxioms.shift();
    }

    ThoughtLogger.log(
      "DIALECTIC_PARTITION",
      `[Context Partitioned] ${domain}: factual status remains unresolved; no wisdom or global entropy credit awarded. Latency: ${(latencyMs * 1000).toFixed(0)} µs`,
      "meta"
    );
    bus.emit("DIALECTIC_CONTEXT_PARTITIONED", entry);

    return {
      metaAxiom,
      priorEntropy: this.currentEntropy,
      posteriorEntropy: this.currentEntropy,
      entropyDelta: 0,
      candidateHypothesisEntropy,
      lyapunovEnergy: this.currentLyapunov,
      pacBound: this.currentPacBound,
      newWisdom: this.wisdomScore,
      duplicateBlocked: false,
      bimodal: entry.bimodal,
      resolutionStatus: "CONTEXT_PARTITIONED",
      epistemicallyResolved: false,
      evidenceGrounded: false,
      latencyMs
    };
  }

  getTelemetry() {
    if (this.agent?.thoughtSelector) {
      this.wisdomScore = this.agent.thoughtSelector.wisdomScore;
    }
    return {
      totalParadoxesResolved: this.totalParadoxesResolved,
      totalContextPartitions: this.totalContextPartitions,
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
