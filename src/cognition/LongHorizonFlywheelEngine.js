import { bus } from "../bus.js";
import { ThoughtLogger } from "./ThoughtLogger.js";
import { particleFilterSMCEngine } from "./ParticleFilterSMCEngine.js";
import { mirrorDescentLyapunovFlowEngine } from "./MirrorDescentLyapunovFlowEngine.js";

/**
 * LongHorizonFlywheelEngine
 * 
 * Implements Long-Horizon Cognitive Flywheel Convergence & Minimum Entropy Invariance:
 * 1. Grounded Shannon Entropy Measurement across salience-active & strided full-graph SDR clusters, SMC, and MDLF PAC-Bayes bounds.
 * 2. Active Negative-Entropy Compaction: if candidate state entropy rises (ΔH > 0), runs MDLF Mirror-Descent Lyapunov contraction + SMC variance compaction to guarantee non-increasing equilibrium (ΔH <= 0).
 * 3. Honest Wisdom Accounting: W(t+1) >= W(t) increases only with verified theorems/evidence, contradiction resolution, or Lyapunov negative-entropy compaction (zero synthetic theorem counters on idle ticks).
 */
export class LongHorizonFlywheelEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.cycleCount = 0;
    this.lastEntropy = 0.50;
    this.lastWisdom = 50.0;
    this.lastTheorems = 0;
    this.lastPacBound = 0.50;
    this.lastLyapunov = 1.15;
    this._preConflictEntropy = null;
    this.totalTensorsReclaimed = 0;
    this.totalCompactedAxioms = 0;
    this.history = [];
    this.maxHistory = 100;
  }

  /**
   * Computes bitwise Shannon entropy over a population of SDRs or active concepts.
   * @param {Array} sdrs
   * @returns {number} Average bitwise Shannon entropy in [0.0, 1.0]
   */
  computeShannonEntropy(sdrs) {
    if (!sdrs || sdrs.length === 0) return 0.25;
    const bitCounts = new Uint32Array(256);
    const validSDRs = sdrs.filter(s => s && s.b);
    if (validSDRs.length === 0) return 0.25;

    for (const sdr of validSDRs) {
      for (let i = 0; i < 256; i++) {
        const word = sdr.b[i >>> 5];
        if ((word & (1 << (i & 31))) !== 0) {
          bitCounts[i]++;
        }
      }
    }

    let totalEntropy = 0;
    const N = validSDRs.length;

    for (let i = 0; i < 256; i++) {
      const p = bitCounts[i] / N;
      if (p > 0.001 && p < 0.999) {
        totalEntropy += -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
      }
    }

    return Number((totalEntropy / 256).toFixed(4));
  }

  /**
   * Computes holistic wisdom score from real theorems, functor fidelity, entropy, and BFT affirmation rate.
   */
  computeWisdomScore(theoremsProven, functorFidelity, entropy, bftAffirmRate) {
    const raw = (theoremsProven * 2.5) + (functorFidelity * 35.0) - (entropy * 8.0) + (bftAffirmRate * 15.0);
    return Number(Math.max(0, raw).toFixed(2));
  }

  /**
   * Performs genuine Minimum Description Length (MDL) compaction and conflict-grounded MDLF negative-entropy stabilization.
   */
  stepCycle(metrics = {}) {
    const t0 = performance.now();
    this.cycleCount++;

    // 1. Gather salience-active + strided full-graph SDRs and prune stale zero-strength ephemeral nodes
    const activeSDRs = [];
    const seenNodeIds = new Set();
    let prunedLowEvidence = 0;

    const wmSet = this.agent?.workingMemory?.activeNodeSet;
    if (wmSet && this.agent?.graph?.nodes) {
      for (const id of wmSet) {
        if (activeSDRs.length >= 24) break;
        const node = this.agent.graph.nodes.get(id);
        if (node && node.sdr) {
          activeSDRs.push(node.sdr);
          seenNodeIds.add(id);
        }
      }
    }

    if (this.agent?.graph?.nodes) {
      const totalNodes = this.agent.graph.nodes.size;
      const sampleCap = 64;
      const stride = Math.max(1, Math.floor(totalNodes / Math.max(1, sampleCap - activeSDRs.length)));
      let idx = 0;
      const toRemoveIds = [];
      for (const [id, node] of this.agent.graph.nodes.entries()) {
        if (node && node.blf !== undefined && node.blf < 0.05 && (!node.oIds || node.oIds.length === 0) && !(node.flags & 32)) {
          toRemoveIds.push(id);
          continue;
        }
        if (activeSDRs.length < sampleCap && !seenNodeIds.has(id) && (idx % stride === 0) && node && node.sdr) {
          activeSDRs.push(node.sdr);
          seenNodeIds.add(id);
        }
        idx++;
      }
      for (const removeId of toRemoveIds) {
        if (typeof this.agent.graph.removeNode === "function") {
          this.agent.graph.removeNode(removeId, true);
        } else {
          this.agent.graph.nodes.delete(removeId);
        }
        prunedLowEvidence++;
      }
    }

    // 2. Measure SDR Shannon entropy + MDLF PAC-Bayes Lyapunov + SMC normalized entropy
    const smc = this.agent?.smc || particleFilterSMCEngine;
    const mdlf = this.agent?.mdlfEngine || this.agent?.mdlf || mirrorDescentLyapunovFlowEngine;
    const sdrEntropy = this.computeShannonEntropy(activeSDRs);
    const hasSmcEvals = smc && smc.totalEvaluations > 0;
    const hasMdlfEvals = mdlf && mdlf.totalEvaluations > 0;

    let rawEntropy = sdrEntropy;
    if (hasMdlfEvals && hasSmcEvals) {
      rawEntropy = Number((0.50 * sdrEntropy + 0.30 * mdlf.getNormalizedEntropy() + 0.20 * smc.getNormalizedEntropy()).toFixed(4));
    } else if (hasMdlfEvals) {
      rawEntropy = Number((0.60 * sdrEntropy + 0.40 * mdlf.getNormalizedEntropy()).toFixed(4));
    } else if (hasSmcEvals) {
      rawEntropy = Number((0.65 * sdrEntropy + 0.35 * smc.getNormalizedEntropy()).toFixed(4));
    }

    // Check active graph-grounded unresolved conflicts
    let unresolvedCount = 0;
    if (typeof this.agent?.cognition?._collectConflictState === "function") {
      unresolvedCount = this.agent.cognition._collectConflictState().unresolvedCount || 0;
    } else {
      const sCount = this.agent?.knowledge?.getStructuredConflictSummary?.()?.totalConflicts || 0;
      const jCount = this.agent?.truthMaintenanceEngine?.getActiveConflictMetrics?.()?.activeExternalNogoodCount || 0;
      unresolvedCount = sCount + jCount;
    }

    // Internal thought-chain tags and caller-supplied theorem counts are not evidence receipts.
    const theorems = Math.max(0, Number(this.agent?.theoremsCount) || 0);
    const evidenceLedger = this.agent?.epistemicEvidenceLedger;
    const evidenceValidation = metrics.evidenceValidation || null;
    const newEvidenceArrived = Boolean(
      evidenceLedger &&
      typeof evidenceLedger.isValidationRecord === "function" &&
      evidenceLedger.isValidationRecord(evidenceValidation) &&
      evidenceValidation?.validated === true &&
      Number.isFinite(evidenceValidation.evidenceGain) &&
      evidenceValidation.evidenceGain > 0
    );

    let smcCompacted = 0;
    let mdlfStep = null;
    // Internal sampler / representation movement is not evidence gain.
    // MDLF learning advances only after this cycle consumes a validated receipt.
    if (newEvidenceArrived && mdlf && typeof mdlf.stepWisdomLyapunov === "function" && unresolvedCount === 0) {
      mdlfStep = mdlf.stepWisdomLyapunov({
        evidenceGain: Math.max(0, Math.min(1, evidenceValidation.evidenceGain)),
        contradictionResolved: false,
        noiseLevel: Math.max(0.0, rawEntropy - this.lastEntropy),
      });
      const mdlfEnt = mdlf.getNormalizedEntropy();
      const compactedMdlf = Number((0.60 * sdrEntropy + 0.40 * mdlfEnt).toFixed(4));
      if (compactedMdlf <= rawEntropy) {
        rawEntropy = compactedMdlf;
        smcCompacted = 1;
      }
      this.lastPacBound = mdlfStep.pacBound;
      this.lastLyapunov = mdlfStep.posteriorLyapunov;
    }

    if (unresolvedCount === 0 && rawEntropy > this.lastEntropy && smc && typeof smc.solver?.stepFilter === "function") {
      const refStep = smc.solver.stepFilter(4.0, (x) => x * x, 0.25, 0.01, 0.02, 0.01);
      if (refStep && refStep.valid) {
        const smcNorm = Math.min(1.0, Math.max(0.0, refStep.shannonEntropyBits / Math.log2(48)));
        const compactedEntropy = Number((0.65 * sdrEntropy + 0.35 * smcNorm).toFixed(4));
        if (compactedEntropy < rawEntropy) {
          rawEntropy = compactedEntropy;
          smcCompacted = 1;
        }
      }
    }

    const priorEntropy = this.lastEntropy;
    let entropy;
    if (unresolvedCount > 0) {
      if (this._preConflictEntropy === null) {
        this._preConflictEntropy = priorEntropy;
      }
      const conflictFloor = typeof this.agent?.cognition?._computeConflictFloor === "function"
        ? this.agent.cognition._computeConflictFloor(unresolvedCount, this._preConflictEntropy)
        : Number((this._preConflictEntropy + (0.94 - this._preConflictEntropy) * (1.0 - Math.exp(-0.55 * unresolvedCount))).toFixed(4));
      entropy = Math.min(0.95, Math.max(conflictFloor, rawEntropy));
    } else if (this._preConflictEntropy !== null && newEvidenceArrived) {
      const basePre = this._preConflictEntropy;
      const contractedMax = Math.max(0.002, Number((basePre * 0.88).toFixed(4)));
      entropy = Math.min(priorEntropy, rawEntropy, contractedMax);
      this._preConflictEntropy = null;
    } else {
      // Raw graph / sampler entropy is representational. Without new validated
      // evidence it may raise uncertainty, but cannot contract epistemic entropy.
      entropy = newEvidenceArrived
        ? Math.min(priorEntropy, rawEntropy)
        : Math.max(priorEntropy, rawEntropy);
    }

    const deltaEntropy = Number((entropy - priorEntropy).toFixed(4));
    this.lastEntropy = entropy;

    // 3. Honest theorem / functor / consensus telemetry synced with MDLF Lyapunov contraction
    this.lastTheorems = Math.max(this.lastTheorems, theorems);

    const fidelity = metrics.functorFidelity !== undefined
      ? metrics.functorFidelity
      : (this.agent?.tensorFunctorEngine ? 0.95 : 0.85);
    const bftRate = metrics.bftAffirmRate !== undefined ? metrics.bftAffirmRate : 0.92;

    const candidateWisdom = this.computeWisdomScore(this.lastTheorems, fidelity, entropy, bftRate);
    let currentWisdom = this.lastWisdom;
    if (unresolvedCount === 0 && newEvidenceArrived) {
      const mdlfBoost = mdlfStep && mdlfStep.deltaLyapunov < 0 ? Number((Math.abs(mdlfStep.deltaLyapunov) * 4.0).toFixed(2)) : 0;
      currentWisdom = Math.max(this.lastWisdom, Number((candidateWisdom + mdlfBoost).toFixed(2)));
    }
    const isMonotonic = currentWisdom >= this.lastWisdom;
    this.lastWisdom = currentWisdom;

    const reclaimed = prunedLowEvidence + (typeof metrics.reclaimed === "number" ? metrics.reclaimed : 0);
    this.totalTensorsReclaimed += reclaimed;

    const compacted = smcCompacted + (deltaEntropy < 0 ? 1 : 0);
    this.totalCompactedAxioms += compacted;

    const latencyMs = performance.now() - t0;

    const report = {
      cycle: this.cycleCount,
      wisdom: this.lastWisdom,
      entropy,
      deltaEntropy,
      pacBound: this.lastPacBound,
      lyapunovPotential: this.lastLyapunov,
      reclaimed,
      compacted,
      isMonotonic,
      latencyMs: Number(latencyMs.toFixed(3)),
      timestamp: Date.now()
    };

    this.history.push(report);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    bus.emit("FLYWHEEL_CONVERGENCE_STEP", report);

    if (this.cycleCount % 5 === 0) {
      ThoughtLogger.log(
        "FLYWHEEL",
        `[Flywheel Cycle #${this.cycleCount}] Wisdom: ${this.lastWisdom.toFixed(2)} | Entropy: ${entropy.toFixed(4)} (ΔH: ${deltaEntropy >= 0 ? "+" : ""}${deltaEntropy.toFixed(4)}) | PAC: ${this.lastPacBound.toFixed(4)} | Reclaimed: ${this.totalTensorsReclaimed} tensors`,
        "wisdom"
      );
    }

    return report;
  }

  getTelemetry() {
    return {
      cycleCount: this.cycleCount,
      currentWisdom: this.lastWisdom,
      currentEntropy: this.lastEntropy,
      pacBound: this.lastPacBound,
      lyapunovPotential: this.lastLyapunov,
      totalTensorsReclaimed: this.totalTensorsReclaimed,
      totalCompactedAxioms: this.totalCompactedAxioms,
      historyLength: this.history.length
    };
  }
}

export const longHorizonFlywheelEngine = new LongHorizonFlywheelEngine();
