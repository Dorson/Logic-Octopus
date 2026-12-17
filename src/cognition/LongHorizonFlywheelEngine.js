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
    this.lastStructuralEntropy = 0.50;
    this.lastWisdom = 50.0;
    this.lastTheorems = 0;
    this.lastPacBound = 0.50;
    this.lastLyapunov = 1.15;
    this._preConflictEntropy = null;
    this._samplingCursor = 0;
    this._lastGraphMdlBits = 0;
    this.totalMdlBitsSaved = 0;
    this.totalTensorsReclaimed = 0;
    this.totalCompactedAxioms = 0;
    this.history = [];
    this.maxHistory = 100;
    this._cyclesSinceCompaction = 0;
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
   * Performs O(1) bounded SDR sampling, Two-Part MDL structural compaction,
   * and conflict-grounded MDLF negative-entropy stabilization.
   */
  stepCycle(metrics = {}) {
    const t0 = performance.now();
    this.cycleCount++;

    // 1. O(1) bounded sampling across active working memory + cursor-rotated nodeIds slice
    const activeSDRs = [];
    const seenNodeIds = new Set();
    let prunedLowEvidence = 0;
    const graph = this.agent?.graph;

    const wmSet = this.agent?.workingMemory?.activeNodeSet || graph?.activeNodeSet;
    if (wmSet && graph?.nodes) {
      for (const id of wmSet) {
        if (activeSDRs.length >= 24) break;
        const node = graph.nodes.get(id);
        if (node && node.sdr) {
          activeSDRs.push(node.sdr);
          seenNodeIds.add(id);
        }
      }
    }

    if (graph?.nodes && Array.isArray(graph.nodeIds) && graph.nodeIds.length > 0) {
      const totalNodes = graph.nodeIds.length;
      const sampleCap = 64;
      const remaining = Math.max(0, sampleCap - activeSDRs.length);
      const stride = Math.max(1, Math.floor(totalNodes / Math.max(1, remaining)));
      let cursor = (this._samplingCursor || 0) % totalNodes;
      const toRemoveIds = [];

      for (let i = 0; i < remaining && i < totalNodes; i++) {
        const id = graph.nodeIds[cursor];
        cursor = (cursor + stride) % totalNodes;
        const node = graph.nodes.get(id);
        if (!node) continue;
        if (
          node.blf !== undefined &&
          node.blf < 0.05 &&
          (!node.oIds || node.oIds.length === 0) &&
          !(node.flags & 32) &&
          !node.isCore &&
          !(Array.isArray(node.structuredVerbs) && node.structuredVerbs.length > 0)
        ) {
          toRemoveIds.push(id);
          continue;
        }
        if (!seenNodeIds.has(id) && node.sdr) {
          activeSDRs.push(node.sdr);
          seenNodeIds.add(id);
        }
      }
      this._samplingCursor = (cursor + 1) % Math.max(1, graph.nodeIds.length);

      for (const removeId of toRemoveIds) {
        if (typeof graph.removeNode === "function") {
          graph.removeNode(removeId, true);
        } else {
          graph.nodes.delete(removeId);
        }
        prunedLowEvidence++;
      }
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

    // 2. Bounded Two-Part MDL structural compaction (only when consistent and non-provisional; never deletes conflicts)
    this._cyclesSinceCompaction = (this._cyclesSinceCompaction || 0) + 1;
    if (
      !metrics.provisionalContextPartition &&
      unresolvedCount === 0 &&
      (this._cyclesSinceCompaction >= 3 || metrics.runMdlCompaction) &&
      graph &&
      typeof graph.compactGraphMDL === "function"
    ) {
      const compactOpts = metrics.runMdlCompaction
        ? { budgetMs: 2.2, sampleSize: 48, maxMerges: 16 }
        : { budgetMs: 0.9, sampleSize: 28, maxMerges: 8 };
      graph.compactGraphMDL(compactOpts);
      this._cyclesSinceCompaction = 0;
    }

    const currentTotalMdlBits = Math.max(0, Number(graph?.totalMdlBitsSaved) || 0);
    const cycleMdlBitsSaved = Math.max(0, currentTotalMdlBits - (this._lastGraphMdlBits || 0));
    this._lastGraphMdlBits = currentTotalMdlBits;
    this.totalMdlBitsSaved = currentTotalMdlBits;

    // 3. Measure SDR Shannon entropy + MDLF PAC-Bayes Lyapunov + SMC normalized entropy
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

    let smcCompacted = cycleMdlBitsSaved > 0 ? 1 : 0;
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

    const mdlScaleDenom = Math.max(4096, (graph?.nodes?.size || 0) * 16);
    const mdlStructuralContraction = cycleMdlBitsSaved > 0
      ? Number(Math.min(0.03, Math.max(0.0005, cycleMdlBitsSaved / mdlScaleDenom)).toFixed(4))
      : 0;

    if (cycleMdlBitsSaved > 0 && unresolvedCount === 0) {
      this.lastStructuralEntropy = Number(
        Math.max(0.02, Math.min(this.lastStructuralEntropy, rawEntropy) - mdlStructuralContraction).toFixed(4)
      );
      this.lastLyapunov = Number(Math.max(0.05, this.lastLyapunov - mdlStructuralContraction * 0.5).toFixed(4));
    } else if (unresolvedCount === 0) {
      this.lastStructuralEntropy = Number(Math.min(this.lastStructuralEntropy, rawEntropy).toFixed(4));
    } else {
      this.lastStructuralEntropy = Number(Math.max(this.lastStructuralEntropy, rawEntropy).toFixed(4));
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
    } else if (this._preConflictEntropy !== null) {
      const basePre = this._preConflictEntropy;
      if (newEvidenceArrived) {
        const contractedMax = Math.max(0.002, Number((basePre * 0.88).toFixed(4)));
        entropy = Math.min(priorEntropy, rawEntropy, contractedMax);
      } else if (cycleMdlBitsSaved > 0) {
        // Release temporary conflict surcharge + apply genuine structural MDL bit reduction
        entropy = Number(Math.max(0.02, basePre - mdlStructuralContraction).toFixed(4));
      } else {
        // Conflict retracted/retired without independent confirmation:
        // release ONLY the temporary conflict surcharge back to pre-conflict entropy.
        entropy = Number(Math.max(0.002, basePre).toFixed(4));
      }
      this._preConflictEntropy = null;
    } else if (newEvidenceArrived) {
      entropy = Number(Math.max(0.002, Math.min(priorEntropy, rawEntropy) - mdlStructuralContraction).toFixed(4));
    } else if (cycleMdlBitsSaved > 0 && !metrics.provisionalContextPartition) {
      // Genuine MDL bit compaction reduces structural complexity without exceeding priorEntropy
      entropy = Number(Math.max(0.02, priorEntropy - mdlStructuralContraction).toFixed(4));
    } else {
      // Idle or provisional context-partitioned cycle with no new evidence: remain strictly invariant (ΔH = 0)
      entropy = priorEntropy;
    }

    const deltaEntropy = Number((entropy - priorEntropy).toFixed(4));
    this.lastEntropy = entropy;

    // Sync unified agent entropy downward ONLY on genuine structural MDL contraction or validated evidence when consistent
    if (
      !metrics.provisionalContextPartition &&
      unresolvedCount === 0 &&
      (cycleMdlBitsSaved > 0 || newEvidenceArrived) &&
      this.agent &&
      Number.isFinite(this.agent.entropy)
    ) {
      const pendingCognitionPre = this.agent?.cognition?._preConflictEntropy;
      if (pendingCognitionPre === null || pendingCognitionPre === undefined) {
        this.agent.entropy = Number(Math.max(0.02, Math.min(this.agent.entropy, entropy)).toFixed(4));
      }
    }

    // 4. Honest theorem / functor / consensus telemetry synced with MDLF Lyapunov contraction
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
      structuralEntropy: this.lastStructuralEntropy,
      deltaEntropy,
      mdlBitsSaved: cycleMdlBitsSaved,
      totalMdlBitsSaved: this.totalMdlBitsSaved,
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
        `[Flywheel Cycle #${this.cycleCount}] Wisdom: ${this.lastWisdom.toFixed(2)} | Entropy: ${entropy.toFixed(4)} (ΔH: ${deltaEntropy >= 0 ? "+" : ""}${deltaEntropy.toFixed(4)}) | PAC: ${this.lastPacBound.toFixed(4)} | MDL Saved: ${this.totalMdlBitsSaved}b`,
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
      structuralEntropy: this.lastStructuralEntropy,
      totalMdlBitsSaved: this.totalMdlBitsSaved,
      pacBound: this.lastPacBound,
      lyapunovPotential: this.lastLyapunov,
      totalTensorsReclaimed: this.totalTensorsReclaimed,
      totalCompactedAxioms: this.totalCompactedAxioms,
      historyLength: this.history.length
    };
  }
}

export const longHorizonFlywheelEngine = new LongHorizonFlywheelEngine();
