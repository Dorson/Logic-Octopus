import { ToolForge } from "../ToolForge.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { Sys, RNG, Bitwise, Profiler } from "../utils.js";
import { VM } from "../VM.js";
import { bus } from "../bus.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { CognitiveActorCritic } from "./CognitiveActorCritic.js";
import { CortexInterplayEngine } from "../cognition/CortexInterplayEngine.js";
import {
  createHypothesisProposalSignature,
  HypothesisProposalGate,
  settleHypothesisProposalReservation,
} from "../cognition/HypothesisProposalGate.js";
import { HierarchicalBinder } from "../HierarchicalBinder.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { BitwiseFuzzyLogicGate, BelnapState } from "../intel/BitwiseFuzzyLogicGate.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import {
  INGEST_PROVENANCE,
  extractWorldFactsFromToolResult,
} from "../cognition/ProvenanceGate.js";
import { shouldRetryPathSphere } from "../cognition/PathSphereRetryPolicy.js";

const UI = {
  memoryLimit: 25000,
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
  updMetrics: (st, cu, co, pr, bor, ent, nd, shf, bdg, state, fit, aa) =>
    bus.emit("SYS_METRICS", {
      st,
      cu,
      co,
      pr,
      bor,
      ent,
      nd,
      shf,
      bdg,
      state,
      fit,
      aa,
    }),
};

bus.on("SYS_CONFIG_UPDATE", (config) => {
  if (config.memoryLimit) UI.memoryLimit = config.memoryLimit;
});

const FLAG_BLF = 1,
  FLAG_ACT = 2,
  FLAG_CONN = 4,
  FLAG_OCTET = 8,
  FLAG_PROTECTED = 32,
  FLAG_SYN_SENTENCE = 64,
  FLAG_SYN_PARA = 128;

// An autonomous curiosity goal becomes actionable only when its own stored
// semantic representation resonates with the live context or an explicit
// user-task goal. The 0.25 floor is calibrated from the current-main browser
// trace: all 15 admitted off-task goals scored below 0.19.
const MIN_AUTONOMOUS_GAP_CONTEXT_SIMILARITY = 0.25;
const MIN_CURIOSITY_FOR_RANDOM_GAP_SCAN = 0.35;
const GAP_ALIGNMENT_LOG_INTERVAL_MS = 10_000;

export class CognitionManager {
  constructor(agent) {
    this.agent = agent;
    this._ponderIterator = null;
    this.roi = 0;
    this.lastTaskType = "NONE";
    this.expectedROI = 0;
    this.reflectionHistory = [];
    this.rl = new CognitiveActorCritic();
    this.interplayEngine = new CortexInterplayEngine(agent);
    this.hypothesisProposalGate = new HypothesisProposalGate({
      windowMs: 30_000,
      maxEntries: 512,
    });
    this.metrics = {
      lastFitness: 0,
      lastCoherence: 0,
      lastEntropy: 0,
      lastNodeCount: 0,
      lastEnergy: 1.0,
      history: [],
      taskPerformance: new Map(), // taskType -> { avgROI: number, count: number }
    };
    this._isExecutingTask = false;
    this._lastTaskExecutionTime = 0;
    this._lastGapScanTime = -Infinity;
    this._curiosityGapAdmissionPending = false;
    this._lastGapAlignmentLogTime = -Infinity;
    this._lastPlasticityTime = -Infinity;
    this._gapScanOffset = 0;
    this._preConflictEntropy = null;
    this._lastUnresolvedConflicts = 0;
    this._appliedValidationRecords = new WeakSet();
    this._lastPathSphereAbstainAt = -Infinity;
    this._lastPathSphereCtxWords = null;
    if (typeof Profiler !== "undefined" && typeof Profiler.registerEscapeHandler === "function") {
      Profiler.registerEscapeHandler((reason) => this.escapeStall(reason));
    }
  }

  _collectConflictState() {
    const a = this.agent;
    const structured = typeof a?.knowledge?.getStructuredConflictSummary === "function"
      ? a.knowledge.getStructuredConflictSummary()
      : { totalConflicts: 0, polarityConflicts: 0, objectConflicts: 0, locatorConflicts: 0 };
    const jtmsMetrics = typeof a?.truthMaintenanceEngine?.getActiveConflictMetrics === "function"
      ? a.truthMaintenanceEngine.getActiveConflictMetrics()
      : { activeNogoodCount: 0, activeExternalNogoodCount: 0, resolvedNogoodCount: 0 };
    const structuredCount = structured?.totalConflicts || 0;
    const externalJtmsCount = jtmsMetrics?.activeExternalNogoodCount || 0;
    return {
      unresolvedCount: structuredCount + externalJtmsCount,
      structuredCount,
      externalJtmsCount,
      structured,
      jtmsMetrics
    };
  }

  _computeConflictFloor(unresolvedCount, baseEntropy = 0.25) {
    if (!unresolvedCount || unresolvedCount <= 0) return 0;
    const base = Number.isFinite(baseEntropy) ? Math.max(0.01, Math.min(0.85, baseEntropy)) : 0.25;
    const pressure = 1.0 - Math.exp(-0.55 * unresolvedCount);
    const ceiling = 0.94;
    return Number((base + (ceiling - base) * pressure).toFixed(4));
  }

  /**
   * Applies one authenticated evidence event to scalar coherence / epistemic entropy.
   * Repeated or caller-forged records are ignored; unresolved conflicts block contraction.
   */
  applyValidatedEvidenceDelta(evidenceValidation) {
    const ledger = this.agent?.epistemicEvidenceLedger;
    if (
      !evidenceValidation ||
      typeof evidenceValidation !== "object" ||
      !ledger ||
      typeof ledger.isValidationRecord !== "function" ||
      !ledger.isValidationRecord(evidenceValidation) ||
      evidenceValidation.validated !== true ||
      !Number.isFinite(evidenceValidation.evidenceGain) ||
      evidenceValidation.evidenceGain <= 0 ||
      this._appliedValidationRecords.has(evidenceValidation)
    ) {
      return { applied: false, reason: "missing, untrusted, duplicate, or zero-gain evidence record" };
    }

    this._appliedValidationRecords.add(evidenceValidation);
    const a = this.agent;
    const gain = Math.max(0, Math.min(1, evidenceValidation.evidenceGain));
    const { unresolvedCount } = this._collectConflictState();
    const entropyBefore = Number.isFinite(a.entropy) ? a.entropy : 0.5;
    const coherenceBefore = Number.isFinite(a.coherence) ? a.coherence : 0.5;

    if (unresolvedCount === 0) {
      // Small, bounded response: evidence can improve calibration, not create certainty.
      const contraction = Math.min(0.06, 0.06 * gain);
      a.entropy = Number(Math.max(0.02, entropyBefore * (1.0 - contraction)).toFixed(4));
      a.coherence = Number(Math.min(0.98, coherenceBefore + 0.015 * gain).toFixed(4));
      this._preConflictEntropy = null;
      this._lastUnresolvedConflicts = 0;
    } else {
      // Evidence does not erase unrelated unresolved conflicts or lower their floor.
      if (this._preConflictEntropy === null) this._preConflictEntropy = entropyBefore;
      this._lastUnresolvedConflicts = unresolvedCount;
      const floor = this._computeConflictFloor(unresolvedCount, this._preConflictEntropy);
      a.entropy = Math.min(0.95, Math.max(entropyBefore, 0.02, floor));
    }

    const result = {
      applied: true,
      evidenceGain: gain,
      unresolvedCount,
      entropyBefore,
      entropyAfter: a.entropy,
      coherenceBefore,
      coherenceAfter: a.coherence
    };
    bus.emit("SYS_LOG", {
      type: "EVIDENCE",
      msg: `[Validated Evidence Event] Gain ${gain.toFixed(3)}; unresolved conflicts ${unresolvedCount}; entropy ${entropyBefore.toFixed(4)} -> ${a.entropy.toFixed(4)}.`
    });
    return result;
  }

  updateConflictEntropy(options = {}) {
    const a = this.agent;
    if (!a) return 0.25;
    const { unresolvedCount } = this._collectConflictState();
    const prevEntropy = Number.isFinite(a.entropy) ? a.entropy : 0.50;
    const evidenceLedger = a.epistemicEvidenceLedger;
    const evidenceValidation = options.evidenceValidation || null;
    const ledgerGain = Boolean(
      evidenceLedger &&
      typeof evidenceLedger.isValidationRecord === "function" &&
      evidenceLedger.isValidationRecord(evidenceValidation) &&
      evidenceValidation?.validated === true &&
      Number.isFinite(evidenceValidation.evidenceGain)
    ) ? Math.max(0, Math.min(1, evidenceValidation.evidenceGain)) : 0;

    // A context partition changes representation, not the truth status of either claim.
    // Preserve remaining conflict pressure, but do not grant a global certainty contraction.
    if (options.contextScopedPartition) {
      if (unresolvedCount > 0) {
        if (this._preConflictEntropy === null) this._preConflictEntropy = prevEntropy;
        this._lastUnresolvedConflicts = unresolvedCount;
        const floor = this._computeConflictFloor(unresolvedCount, this._preConflictEntropy);
        a.entropy = Math.min(0.95, Math.max(0.02, floor));
        return a.entropy;
      }
      this._preConflictEntropy = null;
      this._lastUnresolvedConflicts = 0;
      return prevEntropy;
    }

    if (unresolvedCount > 0) {
      if (this._preConflictEntropy === null) {
        this._preConflictEntropy = prevEntropy;
      }
      this._lastUnresolvedConflicts = unresolvedCount;
      const floor = this._computeConflictFloor(unresolvedCount, this._preConflictEntropy);
      a.entropy = Math.min(0.95, Math.max(0.02, floor));
      return a.entropy;
    }

    if (
      this._preConflictEntropy !== null ||
      options.conflictStateChanged ||
      (options.contradictionResolved && this._lastUnresolvedConflicts > 0)
    ) {
      const basePre = this._preConflictEntropy !== null ? this._preConflictEntropy : prevEntropy;
      if (ledgerGain > 0) {
        const mdlf = a.mdlfEngine || a.mdlf;
        if (mdlf && typeof mdlf.stepWisdomLyapunov === "function" && options.stepMdlf !== false) {
          mdlf.stepWisdomLyapunov({
            evidenceGain: Math.max(0, Math.min(1, ledgerGain)),
            contradictionResolved: true,
            noiseLevel: 0
          });
        }
        a.entropy = Math.max(0.002, Number((basePre * 0.88).toFixed(4)));
        a.coherence = Number(Math.min(0.98, Math.max(0.55, (a.coherence ?? 0.5) + 0.03)).toFixed(4));
      } else {
        // Genuine retraction / JTMS resolution removes the active contradiction surcharge
        // without granting bonus certainty below the pre-conflict baseline.
        a.entropy = Number(Math.max(0.02, Math.min(prevEntropy, basePre)).toFixed(4));
      }
      this._preConflictEntropy = null;
      this._lastUnresolvedConflicts = 0;
      return a.entropy;
    }

    this._lastUnresolvedConflicts = 0;
    return prevEntropy;
  }

  escapeStall(reason = "UNKNOWN") {
    this._ponderIterator = null;
    this._isPondering = false;
    this._ponderStartTime = null;
    this._ponderContinuationScheduled = false;
    this._isExecutingTask = false;
    if (this.agent) {
      const driveController = this.agent.operationalDriveController;
      if (typeof driveController?.apply === "function") {
        if (this.agent.curiosity > 0.8) {
          driveController.apply("COGNITIONMANAGER_ESCAPE_STALL_CURIOSITY");
        }
        if (this.agent.boredom > 0.8) {
          driveController.apply("COGNITIONMANAGER_ESCAPE_STALL_BOREDOM");
        }
      } else {
        // Preserve the plain-object fallback used by isolated manager doubles.
        if (this.agent.curiosity > 0.8) this.agent.curiosity = 0.5;
        if (this.agent.boredom > 0.8) this.agent.boredom = 0.2;
      }
    }
    const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
    console.warn(
      `[COG STALL ESCAPE] Reset ponder iterator and cognitive bounds (${reason})`,
      { reason, curiosity: this.agent?.curiosity, boredom: this.agent?.boredom, memory: mem }
    );
    bus.emit("SYS_LOG", {
      type: "COG",
      msg: `[COG ESCAPE] Reset ponder iterator and cognitive bounds (${reason}).`,
    });
  }

  destroy() {
    if (this.hypothesisProposalGate) this.hypothesisProposalGate.clear();
    if (this.interplayEngine) {
      try {
        this.interplayEngine.destroy();
      } catch (e) {}
    }
    this.reflectionHistory = [];
    if (this.metrics && this.metrics.taskPerformance) {
      this.metrics.taskPerformance.clear();
    }
    if (this.metrics && this.metrics.history) {
      this.metrics.history = [];
    }
    this.agent = null;
  }

  metaReasoning(options = {}) {
    const a = this.agent;

    // Step 119: Update Bitwise Emotional Model using real-time dynamic metaprocess metrics
    const mpMetrics = a.metaprocess ? a.metaprocess.metrics : null;
    const emotionalState = a.emotions.update({
      novelty: mpMetrics ? mpMetrics.novelty : (a.curiosity > 0.5 ? 0.2 : 0.05),
      predictionError: mpMetrics ? mpMetrics.surprise : (VM.stress > 0.5 ? 0.3 : 0.1),
      vmStress: VM.stress,
      coherence: mpMetrics ? mpMetrics.coherence : (a.coherence || 0.5),
      success: a.fitness > 0.5 ? 0.2 : 0,
      energy: a.energy,
    });

    // Explicitly bridge the affective snapshot into the separate operational
    // selector/scheduler domain. Test doubles without the controller retain
    // the legacy scalar fallback; real AgentCore instances always use the bridge.
    if (typeof a.operationalDriveController?.syncAffectiveSnapshot === "function") {
      a.operationalDriveController.syncAffectiveSnapshot({
        curiosity: emotionalState.curiosity,
        boredom: emotionalState.boredom,
      });
    } else {
      a.curiosity = emotionalState.curiosity;
      a.boredom = emotionalState.boredom;
    }
    a.energy = emotionalState.energy;

    // Adjust attention window size dynamically based on stress
    BitIntel.attention.adjustWindowSize(
      VM.stress,
      a.curiosity > 0.7 ? 0.8 : 0.2,
    );

    // Ground scalar entropy & coherence in MDLF PAC-Bayes Lyapunov flow, SVGD, SMC normalized entropy, dialectic synthesis & graph conflict pressure
    const { unresolvedCount } = this._collectConflictState();
    const evidenceLedger = a.epistemicEvidenceLedger || null;
    const evidenceValidation = options.evidenceValidation || null;
    const validatedGain = Boolean(
      evidenceLedger &&
      typeof evidenceLedger.isValidationRecord === "function" &&
      evidenceLedger.isValidationRecord(evidenceValidation) &&
      evidenceValidation?.validated === true &&
      Number.isFinite(evidenceValidation.evidenceGain) &&
      evidenceValidation.evidenceGain > 0
    ) ? Math.max(0, Math.min(1, evidenceValidation.evidenceGain)) : 0;
    // A one-time validation event is supplied to this cycle explicitly; persistent
    // ledger history must never replay the same coherence/entropy bonus while idle.
    const wisdomDeltaGain = validatedGain > 0;
    if (wisdomDeltaGain && unresolvedCount === 0) {
      a.coherence = Number(Math.min(0.98, Math.max(a.coherence ?? 0.5, (a.coherence ?? 0.5) + 0.015)).toFixed(4));
    }
    const mdlfEntropy = a.mdlf && a.mdlf.totalEvaluations > 0 ? a.mdlf.getNormalizedEntropy() : null;
    const smcEntropy = a.smc && a.smc.totalEvaluations > 0 ? a.smc.getNormalizedEntropy() : null;
    const svgdEntropy = a.svgd && a.svgd.totalEvaluations > 0 ? a.svgd.getNormalizedEntropy() : null;
    const hmcEntropy = a.hmc && a.hmc.totalEvaluations > 0 ? a.hmc.getNormalizedEntropy() : null;
    const essEntropy = a.ess && a.ess.totalEvaluations > 0 ? a.ess.getNormalizedEntropy() : null;
    const rmhmcEntropy = a.rmhmc && a.rmhmc.totalEvaluations > 0 ? a.rmhmc.getNormalizedEntropy() : null;
    const ptHmcEntropy = a.ptHmc && a.ptHmc.totalEvaluations > 0 ? a.ptHmc.getNormalizedEntropy() : null;
    const aisEntropy = a.ais && a.ais.totalEvaluations > 0 ? a.ais.getNormalizedEntropy() : null;
    const mbarEntropy = a.mbar && a.mbar.totalEvaluations > 0 ? a.mbar.getNormalizedEntropy() : null;
    const metadEntropy = a.metad && a.metad.totalEvaluations > 0 ? a.metad.getNormalizedEntropy() : null;
    const opesEntropy = a.opes && a.opes.totalEvaluations > 0 ? a.opes.getNormalizedEntropy() : null;
    const mfepEntropy = a.mfep && a.mfep.totalEvaluations > 0 ? a.mfep.getNormalizedEntropy() : null;
    const tpsEntropy = a.tps && a.tps.totalEvaluations > 0 ? a.tps.getNormalizedEntropy() : null;
    const ffsEntropy = a.ffs && a.ffs.totalEvaluations > 0 ? a.ffs.getNormalizedEntropy() : null;
    const milestoningEntropy = a.milestoning && a.milestoning.totalEvaluations > 0 ? a.milestoning.getNormalizedEntropy() : null;
    const weEntropy = a.we && a.we.totalEvaluations > 0 ? a.we.getNormalizedEntropy() : null;
    const restartEntropy = a.restart && a.restart.totalEvaluations > 0 ? a.restart.getNormalizedEntropy() : null;
    const amsEntropy = a.ams && a.ams.totalEvaluations > 0 ? a.ams.getNormalizedEntropy() : null;
    const msmEntropy = a.msm && a.msm.totalEvaluations > 0 ? a.msm.getNormalizedEntropy() : null;
    const tptEntropy = a.tpt && a.tpt.totalEvaluations > 0 ? a.tpt.getNormalizedEntropy() : null;
    const gmamEntropy = a.gmam && a.gmam.totalEvaluations > 0 ? a.gmam.getNormalizedEntropy() : null;
    const sbEntropy = a.sb && a.sb.totalEvaluations > 0 ? a.sb.getNormalizedEntropy() : null;
    const pfodeEntropy = a.pfode && a.pfode.totalEvaluations > 0 ? a.pfode.getNormalizedEntropy() : null;
    const cfmEntropy = a.cfm && a.cfm.totalEvaluations > 0 ? a.cfm.getNormalizedEntropy() : null;
    const siEntropy = a.si && a.si.totalEvaluations > 0 ? a.si.getNormalizedEntropy() : null;
    const shortcutEntropy = a.shortcut && a.shortcut.totalEvaluations > 0 ? a.shortcut.getNormalizedEntropy() : null;
    const meanFlowEntropy = a.meanFlow && a.meanFlow.totalEvaluations > 0 ? a.meanFlow.getNormalizedEntropy() : null;
    const trigFlowEntropy = a.trigFlow && a.trigFlow.totalEvaluations > 0 ? a.trigFlow.getNormalizedEntropy() : null;
    const dualFlowEntropy = a.dualFlow && a.dualFlow.totalEvaluations > 0 ? a.dualFlow.getNormalizedEntropy() : null;
    const immFlowEntropy = a.immFlow && a.immFlow.totalEvaluations > 0 ? a.immFlow.getNormalizedEntropy() : null;
    const smfEntropy = a.smf && a.smf.totalEvaluations > 0 ? a.smf.getNormalizedEntropy() : null;
    const tvmEntropy = a.tvm && a.tvm.totalEvaluations > 0 ? a.tvm.getNormalizedEntropy() : null;
    const ctmEntropy = a.ctm && a.ctm.totalEvaluations > 0 ? a.ctm.getNormalizedEntropy() : null;
    const pcmEntropy = a.pcm && a.pcm.totalEvaluations > 0 ? a.pcm.getNormalizedEntropy() : null;
    const lfmEntropy = a.lfm && a.lfm.totalEvaluations > 0 ? a.lfm.getNormalizedEntropy() : null;
    const amEntropy = a.am && a.am.totalEvaluations > 0 ? a.am.getNormalizedEntropy() : null;
    const socmEntropy = a.socm && a.socm.totalEvaluations > 0 ? a.socm.getNormalizedEntropy() : null;
    const effectiveCoherence = Math.max(0.25, Math.min(1.0, a.coherence ?? 0.5));
    const structuralDisorder = Math.min(0.85, Math.max(0.05, (1.0 - effectiveCoherence) * 0.5 + (VM.stress || 0) * 0.25));
    const activeEntropies = [mdlfEntropy, socmEntropy, amEntropy, lfmEntropy, pcmEntropy, ctmEntropy, tvmEntropy, smfEntropy, immFlowEntropy, dualFlowEntropy, trigFlowEntropy, meanFlowEntropy, shortcutEntropy, siEntropy, cfmEntropy, pfodeEntropy, sbEntropy, gmamEntropy, tptEntropy, msmEntropy, amsEntropy, restartEntropy, weEntropy, milestoningEntropy, ffsEntropy, tpsEntropy, mfepEntropy, opesEntropy, metadEntropy, mbarEntropy, aisEntropy, ptHmcEntropy, rmhmcEntropy, essEntropy, hmcEntropy, svgdEntropy, smcEntropy].filter((v) => v !== null);
    let variationalTerm = structuralDisorder;
    if (activeEntropies.length > 0) {
      variationalTerm = activeEntropies.reduce((s, v) => s + v, 0) / activeEntropies.length;
    }
    // Only the explicit validation record for this invocation can compact entropy.
    const wisdomCompaction = wisdomDeltaGain ? Math.min(0.22, validatedGain * 0.22) : 0;
    const targetEntropy = Math.max(0.04, Math.min(0.95, 0.55 * variationalTerm + 0.45 * structuralDisorder - wisdomCompaction));
    const prevEntropy = Number.isFinite(a.entropy) ? a.entropy : 0.50;
    if (unresolvedCount > 0) {
      if (this._preConflictEntropy === null) {
        this._preConflictEntropy = prevEntropy;
      }
      this._lastUnresolvedConflicts = unresolvedCount;
      const conflictFloor = this._computeConflictFloor(unresolvedCount, this._preConflictEntropy);
      a.entropy = Math.min(0.95, Math.max(0.02, conflictFloor));
    } else if (this._preConflictEntropy !== null) {
      const nextEntropy = Number(Math.min(1.0, Math.max(0.02, 0.75 * prevEntropy + 0.25 * targetEntropy)).toFixed(4));
      const basePre = this._preConflictEntropy;
      if (wisdomDeltaGain) {
        const contracted = Math.max(0.002, Number((basePre * 0.88).toFixed(4)));
        a.entropy = Math.min(contracted, nextEntropy);
        a.coherence = Number(Math.min(0.98, Math.max(0.55, (a.coherence ?? 0.5) + 0.03)).toFixed(4));
      } else {
        // Release the active-conflict surcharge back to the pre-conflict baseline.
        a.entropy = Number(Math.max(0.02, Math.min(prevEntropy, basePre)).toFixed(4));
      }
      this._preConflictEntropy = null;
      this._lastUnresolvedConflicts = 0;
    } else {
      this._lastUnresolvedConflicts = 0;
      const nextEntropy = Number(Math.min(1.0, Math.max(0.02, 0.75 * prevEntropy + 0.25 * targetEntropy)).toFixed(4));
      // When consistent (0 conflicts) and structural disorder is low, hold steady instead of dragging contracted entropy up toward solver baseline.
      const disorderAdjusted = structuralDisorder > 0.35 ? nextEntropy : prevEntropy;
      a.entropy = wisdomDeltaGain ? Math.min(prevEntropy, nextEntropy) : Math.max(prevEntropy, disorderAdjusted);
    }

    // FLYWHEEL INTEGRATION: Critical Entropy Overload -> Autonomic Sleep/Consolidation
    if (a.entropy > 0.95 && a.state !== "SLEEPING") {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `Critical Entropy Overload (${(a.entropy*100).toFixed(0)}%). Autonomously forcing deep sleep for structural consolidation.`
      });
      a.sleep();
    }

    // Bitwise Meta-Reasoning (Self-Correction)
    if (a.reasoning && a.reasoning.logicEngine) {
      // Increase frequency if stress is high or curiosity is very high
      const metaChance = 0.1 + VM.stress * 0.2 + (a.curiosity > 0.9 ? 0.2 : 0);
      if (RNG.next() < metaChance) {
        a.reasoning.logicEngine.metaReason();
      }
    }

    const now = performance.now();

    // Autonomous gap scans retain a bounded random probe when curiosity is
    // healthy, and become eager only at very high curiosity. A saturated
    // boredom value must not keep launching random gap scans after curiosity
    // has collapsed.
    const curiosityForagingEligible =
      Number.isFinite(a.curiosity) &&
      a.curiosity >= MIN_CURIOSITY_FOR_RANDOM_GAP_SCAN;
    const curiosityGapProbeRequested = curiosityForagingEligible &&
      (a.curiosity > 0.9 || RNG.next() < 0.05);
    if ((now - this._lastGapScanTime) >= 1500 && curiosityGapProbeRequested) {
      this._lastGapScanTime = now;
      this._identifyLogicalGaps();
    }

    // Phase 18: Continuous Autopoiesis
    // Throttle heavy background cognitive processes based on host system resource starvation
    const autopoiesisThrottle = a.drives ? a.drives.getThrottleFactor() : 0;
    
    // As throttle approaches 1.0, the chance of running plasticity drops to 0
    const plasticityChance = 0.01 * (1.0 - autopoiesisThrottle);

    // Bitwise Self-Modification (Neuro-Plasticity, cadence-gated to avoid multi-pass SemanticSpace stalls)
    if (plasticityChance > 0 && (now - this._lastPlasticityTime) >= 15000 && RNG.next() < plasticityChance) {
      this._lastPlasticityTime = now;
      const nsrRes = a.reasoning?.logicEngine?.nsr?.matureAsync?.();
      const transformerRes = BitIntel.transformer.mature();
      const prunedSemantic = semanticSpace.prune();
      const auditRes = semanticSpace.audit();
      UI.log(
        "SYS",
        `Neuro-Plasticity: Maturation cycle complete. Pruned ${(nsrRes?.pruned || 0) + transformerRes.pruned} weak connections, ${prunedSemantic.prunedWords} semantic concepts. Parity Audit: Corrected ${auditRes.corrected} bit-flips.`,
      );
    }

    const state = {
      stress: VM.stress,
      curiosity: a.curiosity,
      coherence: a.coherence,
      preservation: a.preservation,
      boredom: a.boredom,
      entropy: a.entropy,
      energy: a.energy,
      graphSize: a.graph.nodes.size,
    };

    // Guard against concurrent cognitive tasks to maintain epistemic determinism
    // Early exit BEFORE allocating 8 task closures and running Actor-Critic forward policy
    if (this._isExecutingTask || (now - (this._lastTaskExecutionTime || 0)) < 2500) {
      return;
    }

    // Homeostasis and ROI-based task selection: Prioritizes active operational execution
    const tasks = [
      {
        type: "GOAL_EXECUTION",
        score: (() => {
          const currentGoal = a.goalManager ? a.goalManager.getCurrentGoal() : null;
          const baseActionDrive = state.curiosity * 1.5 + (1.0 - state.boredom) * 0.5 + 1.2;
          if (!currentGoal) {
            // Proactive operational action drive: do not idle or drop to 0!
            return baseActionDrive;
          }
          const priority = typeof currentGoal.priority === "number" ? currentGoal.priority : 0.5;
          return baseActionDrive + priority * 2.5 + (state.energy > 0.3 ? 0.5 : 0) + (1.0 - state.stress) * 0.4;
        })(),
        action: async () => {
          a.state = "ACTION";
          try {
            if (a.actionStream && typeof a.actionStream.stepActionStreamCycle === "function") {
              const streamRes = await a.actionStream.stepActionStreamCycle();
              if (streamRes && streamRes.deferred) {
                return { deferred: true };
              }
              if (!streamRes || streamRes.executed !== true) {
                return { deferred: true, reason: streamRes?.reason || "action_not_executed" };
              }
              const goalProgressDelta = Number(streamRes.progressDelta);
              return {
                hasProducedOutput: true,
                progress: {
                  goalProgressDelta: Number.isFinite(goalProgressDelta)
                    ? Math.max(0, Math.min(1, goalProgressDelta))
                    : 0
                }
              };
            } else if (a.metaprocess) {
              await a.metaprocess.decideNextAction();
              return { deferred: true };
            }
            return { deferred: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "SLEEP",
        score: (1 - state.energy) * 2 + (state.entropy > 0.85 ? 0.5 : 0),
        action: async () => {
          if (state.energy < 0.2 && RNG.next() < 0.2)
            UI.log("META", "Energy critical. Restoring energy via sleep.");
          a.state = "SLEEPING";
          try {
            const sleepResult = await a.sleep();
            return {
              homeostatic: true,
              progress: sleepResult?.progress && typeof sleepResult.progress === "object"
                ? sleepResult.progress
                : {}
            };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "MEDITATE",
        score: (state.entropy > 0.85 || state.stress > 0.85) ? (state.entropy * 1.5 + state.stress * 0.5) : 0.1,
        action: async () => {
          a.state = "MEDITATING";
          try {
            const minFloor = this._computeConflictFloor(this._collectConflictState().unresolvedCount, this._preConflictEntropy ?? a.entropy);
            if (minFloor > 0) {
              a.entropy = Math.max(minFloor, a.entropy);
            } else {
              const coherenceBefore = Number.isFinite(a.coherence) ? a.coherence : 0.5;
              a.coherence = Math.min(0.98, coherenceBefore + 0.05);
              return {
                homeostatic: true,
                progress: { coherenceGain: Math.max(0, a.coherence - coherenceBefore) }
              };
            }
            return { homeostatic: true, progress: {} };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "LEARN_SYNTAX",
        score: (() => {
          const isReady =
            !a.syntaxFlywheel ||
            !a.syntaxFlywheel._lastCycleTime ||
            (performance.now() - a.syntaxFlywheel._lastCycleTime >= 3000);
          const base =
            state.boredom * 1.5 + state.curiosity * 1.0 - state.stress * 1.0;
          return isReady ? base : base * 0.1;
        })(),
        action: async () => {
          a.state = "LEARNING";
          try {
            if (
              a.syntaxFlywheel &&
              typeof a.syntaxFlywheel.runSyntaxFlywheelCycle === "function"
            ) {
              const prevSuccessful =
                a.syntaxFlywheel.successfulReconstructions || 0;
              await a.syntaxFlywheel.runSyntaxFlywheelCycle();
              if (
                (a.syntaxFlywheel.successfulReconstructions || 0) >
                prevSuccessful
              ) {
                const driveController = a.operationalDriveController;
                if (typeof driveController?.apply === "function") {
                  driveController.apply("COGNITIONMANAGER_LEARN_SYNTAX_BOREDOM_SATIATION");
                  driveController.apply("COGNITIONMANAGER_LEARN_SYNTAX_CURIOSITY_SATIATION");
                } else {
                  // Preserve the plain-agent fallback used by isolated manager doubles.
                  a.boredom = Math.max(0, a.boredom - 0.4);
                  a.curiosity = Math.max(0, a.curiosity - 0.15);
                }
                return {
                  hasProducedOutput: true,
                  progress: {
                    syntaxReconstructions: Math.max(
                      0,
                      (a.syntaxFlywheel.successfulReconstructions || 0) - prevSuccessful
                    )
                  }
                };
              }
            }
            return { homeostatic: true, deferred: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "EXPLORE_AUTONOMIC",
        score: state.boredom * 1.2 + state.curiosity * 0.5 + (1 - state.energy) * 0.3,
        action: async () => {
          const driveController = a.operationalDriveController;
          if (typeof driveController?.apply === "function") {
            driveController.apply("COGNITIONMANAGER_EXPLORE_AUTONOMIC_CURIOSITY_PULSE");
            driveController.apply("COGNITIONMANAGER_EXPLORE_AUTONOMIC_BOREDOM_SATIATION");
          } else {
            // Preserve the plain-agent fallback used by isolated manager doubles.
            a.curiosity = Math.min(1, a.curiosity + 0.3);
            a.boredom = Math.max(0, a.boredom - 0.4);
          }
          a.state = "EXPLORING";
          try {
            await a._autonomic();
            return { homeostatic: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "WEAVE",
        score: (state.stress > 0.85 && a.coherence < 0.3) ? (state.stress * 1.3 + (1 - a.coherence) * 0.7) : 0.1,
        action: async () => {
          a.state = "WEAVING";
          try {
            await a._weaveOctets();
            return { deferred: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "REASON_PONDER",
        score: state.curiosity * 0.6 + (state.energy > 0.5 ? 0.2 : 0),
        action: async () => {
          a.state = "REASONING";
          try {
            await a.ponder();
            return { deferred: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "ACTIVE_INFERENCE",
        score: state.curiosity * 1.4 + state.entropy * 0.9 + (1 - state.coherence) * 0.5,
        action: async () => {
          a.state = "REASONING";
          try {
            if (a.activeInference && a.graph && a.graph.nodes.size > 2) {
              const currentGoal = a.goalManager ? a.goalManager.getCurrentGoal() : null;
              if (currentGoal && currentGoal.sdr) {
                a.activeInference.setGoalPreference(currentGoal.sdr);
              }
              const candidateActions = [];
              const allocatedActionSDRs = [];
              let toolOutputProduced = false;
              let outputToolName = null;
              if (ToolForge && ToolForge.registry) {
                for (const [toolName, tool] of ToolForge.registry.entries()) {
                  let actionSDR = tool.sdr;
                  if (!actionSDR) {
                    actionSDR = SDR.simHash(tool.desc || toolName);
                    allocatedActionSDRs.push(actionSDR);
                  }
                  candidateActions.push({
                    id: toolName,
                    name: toolName,
                    sdr: actionSDR
                  });
                  if (candidateActions.length >= 8) break;
                }
              }
              if (candidateActions.length > 0 && a.ctxSDR) {
                const deepTrajectories = a.activeInference.evaluateDeepPolicies(
                  a.ctxSDR,
                  candidateActions,
                  2,
                  currentGoal ? currentGoal.sdr : null
                );
                if (deepTrajectories.length > 0) {
                  const bestTrajectory = deepTrajectories[0];
                  if (bestTrajectory.trajectoryNames && bestTrajectory.trajectoryNames.length > 0) {
                    UI.log("THK", `Active Inference Epistemic Policy: Selected path [${bestTrajectory.trajectoryNames.join(" -> ")}] (EFE: ${bestTrajectory.totalEFE.toFixed(3)})`);

                    // Enact top policy action autonomously to advance epistemic exploration
                    const firstActionId = bestTrajectory.trajectory[0];
                    if (firstActionId && ToolForge && ToolForge.registry.has(firstActionId)) {
                      const param = currentGoal ? (currentGoal.desc || currentGoal.text || "goal") : "epistemic";
                      try {
                        const toolResult = await ToolForge.use(firstActionId, param);
                        const normalizedResult = typeof toolResult === "string" ? toolResult.trim() : "";
                        if (
                          normalizedResult.length > 0 &&
                          !/^(?:Fault:|Error:|Usage:|Args required:)/i.test(normalizedResult)
                        ) {
                          toolOutputProduced = true;
                          outputToolName = firstActionId;
                        }
                      } catch (toolErr) {
                        // A failed tool call is not a completed epistemic action.
                      }
                    }
                  }

                  // Deterministic release of all trajectory terminal SDRs
                  for (const traj of deepTrajectories) {
                    if (traj && traj.finalStateSDR) {
                      SDR.release(traj.finalStateSDR);
                    }
                  }
                } else {
                  for (const sdr of allocatedActionSDRs) SDR.release(sdr);
                  return { deferred: true };
                }
              } else {
                for (const sdr of allocatedActionSDRs) SDR.release(sdr);
                return { deferred: true };
              }
              // Release all allocated candidate SDRs
              for (const sdr of allocatedActionSDRs) {
                SDR.release(sdr);
              }
              return toolOutputProduced
                ? { hasProducedOutput: true, toolName: outputToolName }
                : { deferred: true, reason: "No usable tool result was produced" };
            } else {
              return { deferred: true };
            }
          } finally {
            a.state = "ONLINE";
          }
        },
      },
      {
        type: "OCTET_PATH_SPHERE",
        score: state.curiosity * 1.6 + state.entropy * 0.8 + (state.energy > 0.4 ? 0.3 : 0),
        action: async () => {
          a.state = "REASONING";
          try {
            const seedSDR = a.ctxSDR;
            const contextSDR = (a.workingMemory && a.workingMemory.contextSDR) || a.ctxSDR;
            const nowMs = Date.now();
            if (!shouldRetryPathSphere({
              lastAbstainAt: this._lastPathSphereAbstainAt,
              lastContextWords: this._lastPathSphereCtxWords,
              currentContextWords: seedSDR?.b || null,
              now: nowMs,
            })) {
              return { abstained: true, deferred: true };
            }
            const res = BitIntel.condenseOctetPathSphere(seedSDR, contextSDR, { targetPaths: 1024, alphaCut: 0.55 });
            if (res && res.condensedSDR) {
              if (res.survivingPaths > 0) {
                this._lastPathSphereAbstainAt = -Infinity;
                // Blend holographic thought into active context and working memory
                a.ctxSDR.blendMut(res.condensedSDR, 0.2);
                if (a.workingMemory && a.workingMemory.contextSDR) {
                  a.workingMemory.contextSDR.blendMut(res.condensedSDR, 0.25);
                }
                const minFloor = this._computeConflictFloor(this._collectConflictState().unresolvedCount, this._preConflictEntropy ?? a.entropy);
                if (minFloor > 0) {
                  a.entropy = Math.max(minFloor, a.entropy);
                } else {
                  a.coherence = Math.min(0.98, (a.coherence ?? 0.5) + 0.02);
                }
                UI.log("THK", res.summary);
                SDR.release(res.condensedSDR);
                return { hasProducedOutput: true };
              }
              this._lastPathSphereAbstainAt = nowMs;
              if (seedSDR?.b) {
                this._lastPathSphereCtxWords = new Uint32Array(seedSDR.b);
              }
              SDR.release(res.condensedSDR);
              return { abstained: true };
            }
            return { abstained: true };
          } finally {
            a.state = "ONLINE";
          }
        },
      },
    ];

    // Apply learned performance multipliers (Reinforcement Learning)
    for (const task of tasks) {
      const perf = this.metrics.taskPerformance.get(task.type);
      if (perf) {
        // Boost tasks that have historically yielded better ROI
        task.score *= Math.sqrt(perf.avgROI + 0.5);
      }
    }

    // Bitwise Deep Reinforcement Learning (Actor-Critic) integration
    const selectedType = this.rl.evaluatePolicy(state, tasks);
    const topTask = tasks.find((t) => t.type === selectedType) || tasks[0];

    if (this.lastTaskType !== topTask.type && RNG.next() < 0.2) {
      UI.log(
        "META",
        `Strategic Shift: Selecting [${topTask.type}] via Actor-Critic Policy (Q-Value: ${topTask.learnedScore?.toFixed(2)}).`,
      );
    }

    // Dynamic Task Execution
    this.lastTaskType = topTask.type;
    this.expectedROI = topTask.score; // Using heuristic score as expected ROI baseline
    this._executeCognitiveTask(topTask);
  }

  /**
   * Dispatches and tracks cognitive task execution across asynchronous boundaries.
   * Ensures accurate measurement of computational return on investment (ROI).
   */
  _executeCognitiveTask(task) {
    this._isExecutingTask = true;
    this._lastTaskExecutionTime = performance.now();

    const a = this.agent;
    const taskRecord = {
      type: task.type,
      startTime: performance.now(),
      startEnergy: a.energy,
      startFitness: a.fitness || 0,
      startCoherence: a.coherence || 0,
      startNodeCount: a.graph ? a.graph.nodes.size : 0,
      startEntropy: a.entropy || 0,
      expectedScore: task.learnedScore || task.score || 1.0,
    };

    const onComplete = (taskOutcome, taskError) => {
      this._isExecutingTask = false;
      this._completeCognitiveTask(taskRecord, {
        outcome: taskOutcome,
        error: taskError,
      });
    };

    // Schedule wrapped task on the VM
    VM.schedule(async () => {
      const snapshotBefore = a.stateVerifier ? a.stateVerifier.captureSnapshot(a) : null;
      let taskOutcome = null;
      let taskError = null;
      try {
        const result = task.action();
        taskOutcome = result instanceof Promise ? await result : result;
      } catch (err) {
        taskError = err;
        console.warn(`[Cognitive Task ${task.type} Error]`, err);
      } finally {
        if (a.stateVerifier && snapshotBefore) {
          const outcomeDetails = taskOutcome && typeof taskOutcome === "object" ? taskOutcome : {};
          a.stateVerifier.verifyInferenceStep(snapshotBefore, `CognitionTask:${task.type}`, outcomeDetails);
        }
        onComplete(taskOutcome, taskError);
      }
    }, task.type);
  }

  /**
   * Completed task evaluation and credit assignment.
   */
  _completeCognitiveTask(taskRecord, completion = {}) {
    const a = this.agent;
    const endTime = performance.now();
    const endEnergy = a.energy;
    const dt = Math.max(1, endTime - taskRecord.startTime);
    const de = Math.max(0, taskRecord.startEnergy - endEnergy);

    this._calcFitness();

    const outcome = completion && typeof completion.outcome === "object"
      ? completion.outcome
      : null;
    const progress = outcome?.progress && typeof outcome.progress === "object"
      ? outcome.progress
      : {};
    const boundedProgress = value =>
      Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;

    // Credit is derived only from task-local typed outputs. Global coherence,
    // entropy, graph size and energy can change because other asynchronous
    // subsystems run during this task window, so they are not causal attribution.
    let gain = 0;
    if (taskRecord.type === "SLEEP") {
      gain =
        boundedProgress(progress.energyRecovered) * 1.5 +
        boundedProgress(progress.coherenceGain) * 1.5;
    } else if (taskRecord.type === "MEDITATE") {
      gain = boundedProgress(progress.coherenceGain) * 1.5;
    } else if (taskRecord.type === "LEARN_SYNTAX") {
      gain = Math.min(1, Math.max(0,
        Number.isFinite(progress.syntaxReconstructions) ? progress.syntaxReconstructions : 0
      )) * 0.1;
    } else if (taskRecord.type === "GOAL_EXECUTION") {
      gain = boundedProgress(progress.goalProgressDelta);
    }

    // Elapsed task time is local to this execution; global energy deltas are
    // not used as cost because unrelated background work can consume energy.
    const cost = Math.max(0.05, dt / 300);

    const hasExplicitSuccessDisposition = outcome?.hasProducedOutput === true ||
      outcome?.homeostatic === true;
    const taskError = completion?.error ?? null;
    const explicitlyUncompleted =
      outcome?.deferred === true ||
      outcome?.abstained === true ||
      outcome?.hasProducedOutput === false;
    // A task must return an explicit output or homeostatic disposition.
    // Missing, empty, deferred, or abstained results are not completion evidence.
    // Unrelated background graph/coherence changes must never earn their reward.
    const mayReinforce =
      hasExplicitSuccessDisposition &&
      !taskError &&
      !explicitlyUncompleted &&
      gain > 0;
    const actualROI = mayReinforce ? gain / cost : 0;
    this.roi = actualROI;

    // Smoothed ROI in history remains a measurement, not an instruction to learn.
    this.metrics.history.push(this.roi);
    if (this.metrics.history.length > 50) this.metrics.history.shift();

    this.metrics.lastFitness = a.fitness;
    this.metrics.lastCoherence = a.coherence;
    this.metrics.lastNodeCount = a.graph.nodes.size;
    this.metrics.lastEnergy = endEnergy;

    // Deferred, abstained, failed, and zero-progress tasks must not update the
    // per-task ROI prior or actor-critic. Explicit homeostatic tasks retain
    // credit when they produce a measurable state improvement (for example,
    // a real energy recovery during SLEEP).
    if (mayReinforce) {
      this._reflectOnPerformance(taskRecord, actualROI, dt);
    }
  }

  /**
   * Step 181: Calibrated Self-Reflection Loop
   * Evaluates grounded divergence between predicted ROI and actual results.
   */
  _reflectOnPerformance(taskRecord, actualROI, dt = 10) {
    if (!taskRecord || taskRecord.type === "NONE") return;

    const taskType = taskRecord.type;
    const expectedScore = taskRecord.expectedScore || 1.0;
    // Calibrated normalization: expected score maps to expected ROI baseline [0.5, 3.0]
    const calibratedExpected = Math.max(0.2, expectedScore);
    const divergence = Math.abs(actualROI - calibratedExpected);
    const predictionError = divergence / Math.max(actualROI, calibratedExpected, 0.5);

    const reflection = {
      taskType: taskType,
      expected: calibratedExpected,
      actual: actualROI,
      error: predictionError,
      timestamp: Date.now(),
    };

    this.reflectionHistory.push(reflection);
    if (this.reflectionHistory.length > 20) this.reflectionHistory.shift();

    // Strategic Re-Calibration using Exponential Moving Average (EMA, alpha=0.15)
    let perf = this.metrics.taskPerformance.get(taskType);
    if (!perf) {
      perf = { avgROI: actualROI, count: 1 };
      this.metrics.taskPerformance.set(taskType, perf);
    } else {
      perf.avgROI = perf.avgROI * 0.85 + actualROI * 0.15;
      perf.count++;
    }

    if (perf.count >= 3 && predictionError > 0.75 && RNG.next() < 0.15) {
      UI.log(
        "THK",
        `Strategy Reflect: Task [${taskType}] calibrated ROI: ${actualROI.toFixed(2)} (Expected: ${calibratedExpected.toFixed(2)}).`,
      );
    } else if (actualROI > calibratedExpected * 1.5 && RNG.next() < 0.15) {
      UI.log(
        "ACT",
        `Strategic Win: [${taskType}] performed higher than baseline. ROI: ${actualROI.toFixed(2)}.`,
      );
    }

    // IR (Intelligence Return) Evaluation based on true temporal delta
    const a = this.agent;
    const coherenceGain = Math.max(0, a.coherence - taskRecord.startCoherence);
    const structureGain = Math.max(0, (a.graph.nodes.size - taskRecord.startNodeCount) / 100);
    const entropyReduction = Math.max(0, taskRecord.startEntropy - a.entropy);
    const energyGain = Math.max(0, a.energy - taskRecord.startEnergy);
    const timeSpentSec = Math.max(0.01, dt / 1000);

    const ir = ((coherenceGain * 2.0 + structureGain * 1.5 + entropyReduction * 1.5 + energyGain * 1.0) / timeSpentSec) + (actualROI * 0.2);

    if (ir > 1.5 && RNG.next() < 0.1) {
      UI.log(
        "META",
        `High Intelligence Return (IR: ${ir.toFixed(2)}) from [${taskType}]. Crystallizing heuristic.`,
      );
    }

    // Bitwise Actor-Critic Learning Step with grounded TD target
    const nextState = {
      stress: VM.stress,
      curiosity: a.curiosity,
      coherence: a.coherence,
      preservation: a.preservation,
      boredom: a.boredom,
      entropy: a.entropy,
      energy: a.energy,
      graphSize: a.graph.nodes.size,
    };
    // Normalize IR to [0, 1] for TD target mapping
    const normalizedIR = Math.max(0, Math.min(1, ir / 4.0));
    this.rl.learn(normalizedIR, nextState);
  }

  _calculateIntelligenceReturn(reflection) {
    const a = this.agent;
    const coherenceGain = a.coherence - this.metrics.lastCoherence;
    const structureGain =
      (a.graph.nodes.size - this.metrics.lastNodeCount) / 100;
    const entropyReduction = Math.max(0, this.metrics.lastEntropy - a.entropy);

    // IR is gain in structure/coherence/order per energy unit spent
    const energySpent = Math.max(0.01, this.metrics.lastEnergy - a.energy);
    return (
      (Math.max(0, coherenceGain) +
        Math.max(0, structureGain) +
        entropyReduction * 0.5) /
      energySpent
    );
  }

  watchdog() {
    const a = this.agent;
    if (!a || !a.graph || !a.graph.nodes) return;

    if (BitIntel && BitIntel.ramGovernor) {
      BitIntel.ramGovernor.checkRAMPressure(a.graph);
    }

    // Memory Pressure Handling (Harmonized with 25000 max node capacity)
    const memLimit = Math.min(45000, UI.memoryLimit || 25000);
    const memRatio = a.graph.nodes.size / memLimit;
    const now = Date.now();
    if (memRatio > 0.90) {
      if (a.state !== "SLEEPING" && a.state !== "MEDITATING" && now - (this.lastSleepTime || 0) > 30000) {
        const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
        console.error(
          `[MEMORY PRESSURE CRITICAL] Graph node count (${a.graph.nodes.size}) reached ${(memRatio * 100).toFixed(1)}% of limit (${memLimit}). Forcing emergency sleep cycle.`,
          {
            nodeCount: a.graph.nodes.size,
            memoryLimit: memLimit,
            memRatio,
            memory: mem,
          }
        );
        bus.emit("SYS_MEMORY_PRESSURE", "CRITICAL");
        UI.log("SYS", "CRITICAL MEMORY PRESSURE. Forcing emergency sleep cycle.");
        a.sleep();
        return true;
      }
    } else if (memRatio > 0.75) {
      bus.emit("SYS_MEMORY_PRESSURE", "HIGH");
      if (a.state !== "SLEEPING" && a.state !== "MEDITATING" && now - (this.lastSleepTime || 0) > 60000) {
        const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
        console.warn(
          `[MEMORY PRESSURE HIGH] Graph node count (${a.graph.nodes.size}) reached ${(memRatio * 100).toFixed(1)}% of limit. Scheduling asymmetric GC.`,
          {
            nodeCount: a.graph.nodes.size,
            memRatio,
            memory: mem,
          }
        );
        if (RNG.next() < 0.1)
          UI.log(
            "SYS",
            "High memory pressure detected. Scheduling asymmetric garbage collection.",
          );
        a.state = "MEDITATING";
        VM.schedule(async () => a.sleep(), "Meditate");
      }
    }

    if (VM && VM.stress > 0.95) {
      if (now - (this.lastStressThrottleTime || 0) > 10000) {
        this.lastStressThrottleTime = now;
        VM.stress = Math.max(0, VM.stress - 0.4);
        UI.log("SYS", "High VM stress detected. Throttling and stabilizing scheduler load.");
      }
    }
    return false;
  }

  async cycle() {
    this.tick();
    await this.ponder();
    if (this.agent && this.agent.actionStream && typeof this.agent.actionStream.stepActionStreamCycle === "function") {
      await this.agent.actionStream.stepActionStreamCycle();
    }
    if (this.agent && this.agent.thoughtChain && typeof this.agent.thoughtChain.stepContinuousThoughtLoop === "function") {
      await this.agent.thoughtChain.stepContinuousThoughtLoop();
    }
    return {
      state: this.agent ? this.agent.state : "ONLINE",
      energy: this.agent ? this.agent.energy : 1.0,
      fitness: this.agent ? this.agent.fitness : 0,
      coherence: this.agent ? this.agent.coherence : 0.5,
    };
  }

  tick() {
    const a = this.agent;
    if (!a) return;
    if (this.watchdog()) return;

    // Interrupt Controller & Cognitive Governor checks
    if (a.interruptController) {
      a.interruptController.checkAndEnforce(a.state || "ONLINE", a.ctxSDR);
    }
    if (a.governor) {
      a.governor.recordInference("TICK");
      a.governor.checkAndGovern(a.state || "ONLINE");
    }

    const startTime = performance.now();
    const startEnergy = a.energy;

    // Metabolic consumption
    a.energy = Math.max(0, a.energy - a.metabolism);
    if (a.state === "REASONING") a.energy -= a.metabolism * 2; // Deep reasoning is expensive
    if (a.state === "EXPLORING") a.energy -= a.metabolism * 1.5;

    // WIRE-02 FIX: Update drives every tick
    if (a.drives) {
      a.drives.update();
    }

    if (a.reasoning && a.reasoning.selfAwareness) {
      a.reasoning.selfAwareness.tick();
    }

    if (a.globalWorkspace) {
      a.globalWorkspace.orchestrate();
    }

    this.metaReasoning();
    this._calcFitness();

    this.metrics.lastEntropy = a.entropy;

    a.workingMemory.decay(); // Decay short-term memory activity

    // Threshold-based consolidation
    if (
      a.workingMemory.consolidationCounter >=
      a.workingMemory.consolidationThreshold
    ) {
      const promoted = a.workingMemory.promote(
        a.graph,
        a.hierarchical,
        a.episodicMemory,
      );
      if (promoted > 0) {
        UI.log(
          "SYS",
          `Consolidation: Promoted ${promoted} concepts from Working Memory to Semantic Neighbor Network.`,
        );
        a.workingMemory.evict(); // Clean up after promotion
      }
    }

    BitIntel.batcher.push(() => BitIntel.adjMatrix.stepPageRank(128));
    UI.updMetrics(
      VM.stress,
      a.curiosity,
      a.coherence,
      a.preservation,
      a.boredom,
      a.entropy,
      a.graph.nodes.size,
      a.shifts,
      VM.baseBdg,
      a.state,
      a.fitness,
      a.autoActCount,
    );
  }

  /**
   * Computer Science Method: Epistemic Active Inference Study Cycle
   * Selects highest-uncertainty nodes in O(k) single-pass without array allocation/sort.
   */
  async autonomousStudyCycle() {
    const a = this.agent;
    bus.emit("SYS_LOG", {
      type: "META",
      msg: "Initiating autonomous epistemic study cycle.",
    });

    let topic = null;
    if (a.graph && a.graph.nodes && a.graph.nodes.size > 0) {
      let focusNode = null;
      let highestUncertainty = -Infinity;
      const sourcePool =
        a.graph.activeNodeSet && a.graph.activeNodeSet.size > 0
          ? a.graph.activeNodeSet
          : a.graph.nodes.keys();

      let scanned = 0;
      for (const id of sourcePool) {
        if (++scanned > 80) break;
        const n = a.graph.nodes.get(id);
        if (!n || !n.lbl || n.lbl.startsWith("tool:") || n.lbl.startsWith("file:")) continue;
        if (n.blf < 0.6 || (n.curiosity || 0) > 0.3) {
          const score = (n.curiosity || 0) + (1.0 - (n.blf || 0.5));
          if (score > highestUncertainty) {
            highestUncertainty = score;
            focusNode = n;
          }
        }
      }

      if (focusNode) {
        topic = `${focusNode.lbl} principles and mechanisms`;
      }
    }

    if (!topic) {
      const fallbackTopics = [
        "hyperdimensional computing",
        "sparse distributed representations",
        "neurosymbolic AI",
        "poincare hyperbolic embeddings",
        "epistemic active inference",
        "cognitive graph architectures",
      ];
      topic = fallbackTopics[Math.floor(RNG.next() * fallbackTopics.length)];
    }

    if (ToolForge.registry.has("web_search")) {
      try {
        const res = await ToolForge.use("web_search", topic);
        if (res && typeof res === "string") {
          const worldFacts = extractWorldFactsFromToolResult("web_search", res);
          if (worldFacts) {
            a.ingest(worldFacts, 0.6, 0, { provenance: INGEST_PROVENANCE.WORLD_FACT });
          }
        }
      } catch (err) {
        console.warn("AutonomousStudyCycle error:", err);
      }
    }
  }

  /**
   * Meta-learning and P2P Swarm Rule Gossip in Natural Language
   */
  metaLearnAndGossip() {
    const a = this.agent;
    BitIntel.metaLearn(a);

    const topRule = BitIntel.inference.getTopRule();
    if (topRule && topRule.successRate > 0.85) {
      const stateNodes = BitIntel.lsh.query(topRule.state, 3);
      const deltaNodes = BitIntel.lsh.query(topRule.delta, 3);

      const stateTokens = stateNodes
        .map((id) => a.graph.nodes.get(id)?.lbl)
        .filter(Boolean)
        .map((lbl) => NaturalLanguageSynthesizer.sanitizeConceptLabel(lbl))
        .filter((lbl) => lbl.length > 0 && !lbl.startsWith("tool:") && !lbl.startsWith("file:"));
      const deltaTokens = deltaNodes
        .map((id) => a.graph.nodes.get(id)?.lbl)
        .filter(Boolean)
        .map((lbl) => NaturalLanguageSynthesizer.sanitizeConceptLabel(lbl))
        .filter((lbl) => lbl.length > 0 && !lbl.startsWith("tool:") && !lbl.startsWith("file:"));

      if (stateTokens.length > 0 && deltaTokens.length > 0) {
        const stateClause = stateTokens.length > 1
          ? (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(stateTokens[0], a.graph, { contextTokens: stateTokens }) || stateTokens.join(" and "))
          : (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(stateTokens[0], a.graph) || stateTokens[0]);
        const deltaClause = deltaTokens.length > 1
          ? (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(deltaTokens[0], a.graph, { contextTokens: deltaTokens }) || deltaTokens.join(" and "))
          : (NaturalLanguageSynthesizer.synthesizeFromGrammaticalCloud(deltaTokens[0], a.graph) || deltaTokens[0]);

        const ruleText = `I have deduced a cognitive heuristic rule: whenever active context exhibits conditions where ${stateClause.toLowerCase().replace(/\.$/, "")}, it logically entails that ${deltaClause.toLowerCase().replace(/\.$/, "")}.`;
        if (a.swarm && a.swarm.gossip) {
          a.swarm.gossip(ruleText);
        }
        if (a.graph) {
          NaturalLanguageSynthesizer.crystallizeSentenceToLattice(ruleText, a.graph, { blf: 0.92, rule: true });
        }
        if (a.reasoning && a.reasoning.logicEngine) {
          a.reasoning.logicEngine.addPremise({
            quantifier: "all",
            subject: stateTokens[0],
            predicate: deltaTokens[0],
            type: "UA",
            relation: "leads_to",
            confidence: topRule.successRate
          }, "heuristic_inference");
        }
      }
    }
  }

  /**
   * Tool pruning and gossip maintenance
   */
  toolMaintenance() {
    const pruned = ToolForge.pruneTools(0.3);
    if (pruned.length > 0) {
      UI.log(
        "SYS",
        `Maintenance: Pruned ${pruned.length} underperforming tools.`,
      );
    }
    ToolForge.gossipTools();
  }

  /**
   * Graph structure and optimizer maintenance
   */
  graphOptimization() {
    const a = this.agent;
    if (a.optimizer) a.optimizer.optimize();
    if (a.graph) {
      BitIntel.compressGraph(a);
    }
  }

  _calcFitness() {
    const a = this.agent;
    const n = Math.min(1, a.graph.nodes.size / 200);
    const t = Math.min(1, (ToolForge?.registry?.size || 0) / 20);
    const c = a.coherence;
    const p = Math.min(1, a.swarm.peers.size / 5);
    const s = Math.min(1, a.shifts / 50);
    a.fitness = n * 0.3 + t * 0.2 + c * 0.25 + p * 0.1 + s * 0.15;
    if (Number.isNaN(a.fitness) || a.fitness < 0) a.fitness = 0;
  }

  _updateROI(startTime, startEnergy) {
    const a = this.agent;
    const endTime = performance.now();
    const endEnergy = a.energy;

    const dt = Math.max(0.001, endTime - startTime);
    const de = Math.max(0, startEnergy - endEnergy);

    const df = a.fitness - this.metrics.lastFitness;
    const dc = a.coherence - this.metrics.lastCoherence;
    const dn = (a.graph.nodes.size - this.metrics.lastNodeCount) / 200; // Normalize novelty delta

    // ROI = (Sum of positive improvements) / (Resources spent)
    // High quality results (big improvements in small time/energy) = high ROI
    const gain = Math.max(0, df) + Math.max(0, dc) + Math.max(0, dn);
    const cost = de * 100 + dt / 100; // Weigh energy and time

    this.roi = cost > 0 ? gain / cost : 0;

    // Learn task performance
    if (this.lastTaskType !== "NONE") {
      let perf = this.metrics.taskPerformance.get(this.lastTaskType);
      if (!perf) {
        perf = { avgROI: this.roi, count: 1 };
        this.metrics.taskPerformance.set(this.lastTaskType, perf);
      } else {
        perf.avgROI = (perf.avgROI * perf.count + this.roi) / (perf.count + 1);
        perf.count++;
      }
    }

    // Smoothed ROI in history
    this.metrics.history.push(this.roi);
    if (this.metrics.history.length > 50) this.metrics.history.shift();

    this.metrics.lastFitness = a.fitness;
    this.metrics.lastCoherence = a.coherence;
    this.metrics.lastNodeCount = a.graph.nodes.size;
    this.metrics.lastEnergy = endEnergy;

    if (this.roi > 5 && RNG.next() < 0.1) {
      UI.log(
        "METRIC",
        `High ROI detected: ${this.roi.toFixed(2)}. This action path is effective.`,
      );
    }
  }

  _subconsciousPlanning() {
    const a = this.agent;
    const tools = Array.from(ToolForge.registry.keys());
    if (tools.length < 2) return;

    let startNode = null;
    let highestSalience = -Infinity;

    if (a.graph.activeNodeSet && a.graph.activeNodeSet.size > 0) {
      for (const id of a.graph.activeNodeSet) {
        const n = a.graph.nodes.get(id);
        if (n && n.act > 0.3 && n.sdr) {
          const salience = (n.act || 0) + (1.0 - (n.blf || 0.5));
          if (salience > highestSalience) {
            highestSalience = salience;
            startNode = n;
          }
        }
      }
    } else if (a.graph.nodes) {
      let count = 0;
      for (const n of a.graph.nodes.values()) {
        if (++count > 64) break;
        if (n && n.act > 0.3 && n.sdr) {
          const salience = (n.act || 0) + (1.0 - (n.blf || 0.5));
          if (salience > highestSalience) {
            highestSalience = salience;
            startNode = n;
          }
        }
      }
    }
    if (!startNode || !startNode.sdr) return;
    const startSDR = startNode.sdr;
      if (!startSDR) return;

      // Select distinct actions strategically
      const toolIdxA = Math.floor(RNG.next() * tools.length);
      let toolIdxB = (toolIdxA + 1 + Math.floor(RNG.next() * (tools.length - 1))) % tools.length;
      const actionA = tools[toolIdxA];
      const actionB = tools[toolIdxB];
      const hashA = Sys.hash(actionA);
      const hashB = Sys.hash(actionB);

      const deltaA = BitIntel.inference.predict(hashA, startSDR).delta;
      const statePrime = SDR.acquire();
      const sb = startSDR.b;
      const dab = deltaA.b;
      const spb = statePrime.b;
      Bitwise.or(sb, dab, spb);

      const deltaB = BitIntel.inference.predict(hashB, statePrime).delta;
      const stateDoublePrime = SDR.acquire();
      const dbb = deltaB.b;
      const sdpb = stateDoublePrime.b;
      Bitwise.or(spb, dbb, sdpb);

      const totalDelta = SDR.acquire();
      const tdb = totalDelta.b;
      Bitwise.andNot(sdpb, sb, tdb);

      const novelty = totalDelta.popcount();

      if (novelty > 24) {
        if (!BitIntel.inference.temporalSequences.has(hashA)) {
          BitIntel.inference.temporalSequences.set(hashA, new Map());
        }
        const subMap = BitIntel.inference.temporalSequences.get(hashA);
        if (!subMap.has(hashB)) {
          subMap.set(hashB, { deltaSum: SDR.acquire(), count: 0 });
        }
        const entry = subMap.get(hashB);
        entry.count++;
        const edb = entry.deltaSum.b;
        Bitwise.or(edb, tdb, edb);

        if (entry.count > 20 && RNG.next() < 0.05) {
          UI.log(
            "THK",
            `Subconscious Insight: Sequence [${actionA} -> ${actionB}] discovered as high-novelty trajectory from [${startNode.lbl}].`,
          );
        }
      }

      SDR.release(deltaA);
      SDR.release(deltaB);
      SDR.release(statePrime);
      SDR.release(stateDoublePrime);
      SDR.release(totalDelta);
  }

  async _deepLatticeSynthesis() {
    const a = this.agent;
    if (!a.graph || a.graph.nodes.size < 2) return;

    // ROI-Based Lattice Synthesis
    let activeIds = a.graph.activeNodeSet ? Array.from(a.graph.activeNodeSet) : [];
    if (activeIds.length === 0) activeIds = a.graph.nodeIds || [];
    if (activeIds.length < 2) return;

    // 1. Pick a focus node from active thoughts prioritizing activation and belief
    let id1 = activeIds[0];
    let maxSalience = -1;
    for (const id of activeIds) {
      const node = a.graph.nodes.get(id);
      if (node) {
        const salience = (node.act || 0) + (node.blf || 0);
        if (salience > maxSalience) {
          maxSalience = salience;
          id1 = id;
        }
      }
    }
    const n1 = a.graph.nodes.get(id1);
    if (!n1) return;

    // 2. Use Bitwise LSH to find high-resonance candidates quickly (O(1) approx. search)
    // that are NOT already connected, aiming for high ROI synthesis.
    const lshResults = BitIntel.lsh ? BitIntel.lsh.query(n1.sdr, 15) : [];

    let n2 = null;
    let maxRes = -1;
    for (const id of lshResults) {
      if (id === id1) continue;
      // Skip if already neighbors
      if (this.agent.graph.hasNeighbor(n1, id)) continue;

      const cand = a.graph.nodes.get(id);
      if (!cand || !cand.sdr || !Sys.isValidConceptNode(cand)) continue;

      const res = Math.abs(n1.sdr.resonance(cand.sdr));
      if (res > maxRes) {
        maxRes = res;
        n2 = cand;
      }
    }

    if (!n2) {
      for (const actId of activeIds) {
        if (actId === id1) continue;
        if (this.agent.graph.hasNeighbor(n1, actId)) continue;
        const cand = a.graph.nodes.get(actId);
        if (!cand || !cand.sdr) continue;
        const res = Math.abs(n1.sdr.resonance(cand.sdr));
        if (res > maxRes) {
          maxRes = res;
          n2 = cand;
        }
      }
    }

    if (!n2 || n1.id === n2.id) return;

    bus.emit("SYS_LOG", {
      type: "THK",
      msg: `Lattice Synthesis: Evaluating potential link between [${n1.lbl}] and [${n2.lbl}]...`,
    });

    const resonance = n1.sdr.resonance(n2.sdr);

    if (Math.abs(resonance) > 10) {
      // High resonance or dissonance - both are informative
      const relation = resonance > 0 ? "SYNERGY" : "CONTRADICTION";
      const synthesisGoal = `Compare and verify ${relation} between ${n1.lbl} and ${n2.lbl}`;

      if (a.metaprocess && a.metaprocess.goalManager) {
        await a.metaprocess.goalManager.addGoal(
          synthesisGoal,
          0.6,
          null,
          null,
          null,
          "synthesis",
        );
        if (a.actionStream) {
          const grounded = a.actionStream.groundGoalToAction(synthesisGoal);
          if (grounded && grounded.tool) {
            a.metaprocess.goalManager.enqueueTask(synthesisGoal, grounded.tool, grounded.args);
          }
        }
      }

      const minFloor = this._computeConflictFloor(this._collectConflictState().unresolvedCount, this._preConflictEntropy ?? a.entropy);
      if (minFloor > 0) {
        a.entropy = Math.max(minFloor, a.entropy);
      } else {
        a.coherence = Math.min(0.98, (a.coherence ?? 0.5) + 0.005);
      }
      bus.emit("SYS_LOG", {
        type: "ACT",
        msg: `Synthesized relation [${relation}]: Emergent understanding between ${n1.lbl} and ${n2.lbl}.`,
      });
    }
  }

  _batchEvolutionSynthesis() {
    const a = this.agent;
    if (!BitIntel.lsh || !a.graph || !a.graph.nodes) return;
    const lshLevel = BitIntel.lsh.levels
      ? BitIntel.lsh.levels[0]
      : BitIntel.lsh;
    if (!lshLevel) return;
    const tables = lshLevel.tables;
    let bestBucket = [];
    if (tables && lshLevel.denseBuckets && lshLevel.denseBuckets.size > 0) {
      let offset = Math.floor(
        RNG.next() * Math.min(100, lshLevel.denseBuckets.size),
      );
      let it = lshLevel.denseBuckets.values();
      let bucketId;
      for (let i = 0; i <= offset; i++) bucketId = it.next().value;
      if (bucketId && typeof bucketId === "string") {
        const [b, h] = bucketId.split(":");
        if (tables[b]) {
          bestBucket = tables[b].get(Number(h)) || [];
        }
      }
    }
    if (bestBucket.length >= 3) {
      BitIntel.batcher.push(() => {
        const nodes = bestBucket
          .map((id) => a.graph.nodes.get(id))
          .filter(Boolean);
        if (nodes.length >= 3) {
          const cohesion = BitIntel.verifyOctetCohesion
            ? BitIntel.verifyOctetCohesion(nodes, a.graph.nodes)
            : { cohesive: true, meanPMA: 0.3 };
          if (cohesion.cohesive || cohesion.meanPMA >= 0.18) {
            const forestNode = HierarchicalBinder.bindOctetForest(a.graph, nodes.slice(0, 8));
            if (forestNode) {
              a.shifts++;
              a.preservation += 0.1;
              BitIntel.trackConcept(forestNode.lbl);
              UI.log(
                "ACT",
                `Autonomous Synthesis: Crystallized Octet Forest [${forestNode.lbl}] from LSH semantic cluster (Cohesion PMA: ${cohesion.meanPMA.toFixed(3)}).`,
              );
            }
          }
        }
      });
    }
  }

  /**
   * Scores an autonomous gap-goal description against the live dialogue
   * context and any active explicit user-task goal. Uses the same SDR.simHash
   * representation that GoalManager.addGoal stores, so the threshold is
   * directly comparable with the measured goal.contextSimilarity telemetry.
   *
   * @returns {number|null} Best cosine resonance, or null when no usable anchor exists.
   */
  _getCuriosityGapContextSimilarity(description) {
    const a = this.agent;
    if (typeof description !== "string" || !description.trim()) return null;

    const anchors = [];
    const seen = new Set();
    const addAnchor = (candidate) => {
      if (!candidate?.b || seen.has(candidate)) return;
      if (Bitwise.popcount(candidate.b) < 8) return;
      seen.add(candidate);
      anchors.push(candidate);
    };

    addAnchor(a?.ctxSDR);
    addAnchor(a?.workingMemory?.contextSDR);

    const goalManager = a?.metaprocess?.goalManager || a?.goalManager;
    const explicitTaskGoals = (goalManager?.goals || [])
      .filter((goal) =>
        goal &&
        !goal.suspended &&
        goal.isExplicitUserTask === true &&
        goal.sdr?.b
      )
      .sort((left, right) => (right.priority || 0) - (left.priority || 0));

    for (const goal of explicitTaskGoals.slice(0, 3)) {
      addAnchor(goal.sdr);
    }

    if (anchors.length === 0) return null;

    const candidateSDR = SDR.simHash(description);
    if (!candidateSDR) return null;

    let bestSimilarity = -Infinity;
    try {
      for (const anchor of anchors) {
        const similarity = candidateSDR.cosine(anchor);
        if (Number.isFinite(similarity) && similarity > bestSimilarity) {
          bestSimilarity = similarity;
        }
      }
    } finally {
      SDR.release(candidateSDR);
    }

    return Number.isFinite(bestSimilarity) ? bestSimilarity : null;
  }

  _identifyLogicalGaps() {
    const a = this.agent;
    if (!a.graph || a.graph.nodes.size === 0) return;

    const goalManager = a.metaprocess?.goalManager || a.goalManager;
    if (!goalManager || typeof goalManager.addGoal !== "function") return;

    // An unresolved synthetic curiosity goal already owns the exploration slot.
    // Count suspended goals too: suspension is not completion, and they may resume.
    const unresolvedCuriosityGapGoalExists = Array.isArray(goalManager.goals) &&
      goalManager.goals.some(goal => goal?.drive === "internal_curiosity_gap");
    if (this._curiosityGapAdmissionPending || unresolvedCuriosityGapGoalExists) return;

    // Better Computer Science Method: Vietoris-Rips Persistent Homology (Betti-1 Structural Hole Voids) & Epistemic Potential
    let candidateGaps = [];
    let pool = [];

    const curiosityStopRegex = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+(?:\.\d+)?|rise|rises|rising|rose|fall|falls|falling|fell|melt|melts|melting|melted|drop|drops|dropping|dropped|grow|grows|growing|grew|burn|burns|burning|burned|express|expresses|expressed|expressing|state|states|stated|stating|mention|mentions|mentioned|note|notes|noted|noting|describe|describes|described|clarify|clarifies|clarified|frame|frames|framed|reflect|reflects|reflected|convey|conveys|conveyed|core|inferential|basic|general|various|multiple|concept|concepts|query|queries|item|items|thing|things|link|links|node|nodes|idea|ideas|topic|topics|fact|facts|detail|details|element|elements|context|domain|pattern|patterns|slight|minor|major|high|low|large|small|strong|weak|fast|slow|broad|narrow|deep|shallow|raw|pure|exact|full|empty|partial|total|equal|unequal|happens|happen|happened|occurs|occur|occurred|exists|exist|becomes|become|seems|seem|appears|appear|immoral|abominable|awful|deplorable|evil|miserable|reprehensible|vile|wicked|nefarious|atrocious|heinous|despicable|profligate|degraded|degenerate|sordid|sinister|horrible|foul|nasty|lousy|obscene|bawdy|profane|wishy-washy|namby-pamby|wimpy|wimpish|shoddy|puny|spineless|nerveless|adynamic|asthenic|impotent|enfeeble|debilitate|debilitated|sap|enervate|enervated|feeble|dastard|dastardly|craven|poltroon|pusillanimous|paltry|meager|scant|teensy|petite|minuscule|microscopic|pocket|slender|frail|flimsy|decrepit|diminutive|infinitesimal|mortal|immortal|yolo|fomo|tbh|imo|league|pace|club|troupe|biz|hon|seance|townhall|fellowship|comradeship|guild|lodge|gild|parliamentary|conspire|human|artificial|latent|sparse|dense|linear|nonlinear|discrete|continuous|stationary|finite|infinite|global|local|robust|emergent|underlying|fundamental|invariant|irl|gail|ppo|trpo|ddpg|td3|sac|dqn|a2c|a3c|ucb|her|cql|dhar|rl2|d4rl|marl|maddpg|mdp|pomdp|minus|plus|equals|versus|vla|academy|conservatory|seminary|monastery|convent|abbey|boiling|socrates|plato|aristotle|sheldon|allah|fermi|tisagenlecleucel|axicabtagene|modify|fulfill|fulfil|assess|pitch-black|atrium|courtyard|motel|porch|patio|bedroom|backyard|vestibule|foyer|mycorrhiza|mycorrhizal|synteny|syntenic|acoustics|acoustic|xylem|phloem|chloroplast|mitochondria|ribosome|allele|operon|intron|exon|codon|plasmid|transposon|phylogeny|clade|cladistics|taxon|speciation|symbiont|estuary|tundra|permafrost|subduction|magma|phonon|magnon|polariton|exciton|quark|gluon|muon|neutrino|tachyon|tokamak|timbre|echolocation)$/i;
    const isCleanCuriosityNode = (node) => {
      if (!node || !node.lbl || ((node.flags || 0) & 64) !== 0) return false;
      const tr = node.lbl.trim();
      if (tr.startsWith("tool:") || tr.startsWith("file:") || tr.length < 3) return false;
      if (curiosityStopRegex.test(tr)) return false;
      if (tr.toLowerCase().split(/[\s_-]+/).some((p) => curiosityStopRegex.test(p))) return false;
      return NaturalLanguageSynthesizer._isValidNominalConcept(tr);
    };

    // 1. Check if BitwisePersistentHomology is available for topological Betti-1 void extraction
    const ph = a.persistentHomology || (BitIntel && BitIntel.persistentHomology) || null;
    if (ph && typeof ph.computeFiltration === "function" && a.graph.nodes.size >= 4) {
      try {
        const sampleNodes = [];
        const ids = a.graph.nodeIds;
        const count = Math.min(60, ids.length);
        for (let i = 0; i < count; i++) {
          const n = a.graph.nodes.get(ids[i]);
          if (n && n.sdr && ((n.flags || 0) & 64) === 0) sampleNodes.push(n);
        }

        if (sampleNodes.length >= 4) {
          const tda = ph.computeFiltration(sampleNodes, [30, 60, 90, 120]);
          if (tda && Array.isArray(tda.persistentHoles) && tda.persistentHoles.length > 0) {
            const topHole = tda.persistentHoles[0];
            const cycleArr = (topHole.cycleNodes || []).filter((lbl) => !curiosityStopRegex.test(String(lbl || "").trim()) && NaturalLanguageSynthesizer._isValidNominalConcept(String(lbl || "").trim()));
            const cycleStr = cycleArr.slice(0, 3).join(" <-> ") || "semantic cycle";
            UI.log("TDA", `[Dynamic Manifold Scan] β₁ topological void detected across [${cycleStr}] (Persistence: ${topHole.persistence ? topHole.persistence.toFixed(1) : "15.0"} bits). Bridging conceptual void.`);

            for (const hole of tda.persistentHoles) {
              if (hole.nodes && Array.isArray(hole.nodes)) {
                for (const hNode of hole.nodes) {
                  if (isCleanCuriosityNode(hNode)) {
                    const holeScore = (hole.persistence || 1.0) * (hNode.act || 0.5) * 1.5;
                    candidateGaps.push({ node: hNode, score: holeScore, isBetti1Void: true });
                  }
                }
              }
            }
          }
        }
      } catch (e) {
        // Fallback to graph degree heuristics
      }
    }

    if (candidateGaps.length === 0) {
      const activeSet = a.graph.activeNodeSet;
      if (activeSet && activeSet.size > 0) {
        const stride = Math.max(1, Math.floor(activeSet.size / 64));
        const offset = (this._gapScanOffset = ((this._gapScanOffset || 0) + 1) % stride);
        let idx = 0;
        for (const id of activeSet) {
          if ((idx++ % stride) !== offset) continue;
          const n = a.graph.nodes.get(id);
          if (n) {
            pool.push(n);
            if (pool.length >= 64) break;
          }
        }
      } else {
        const ids = a.graph.nodeIds;
        const count = Math.min(80, ids.length);
        for (let i = 0; i < count; i++) {
          const randId = ids[Math.floor(RNG.next() * ids.length)];
          const n = a.graph.nodes.get(randId);
          if (n) pool.push(n);
        }
      }

      for (const n of pool) {
        if (!isCleanCuriosityNode(n)) continue;
        const deg = n.oIds?.length || 0;
        const salience = (n.act || 0) * 0.6 + (1.0 - (n.blf || 0.5)) * 0.4;
        if (salience > 0.4 && deg < 3) {
          candidateGaps.push({ node: n, score: salience / Math.max(1, deg), isBetti1Void: false });
        }
      }
    }

    if (candidateGaps.length > 0) {
      candidateGaps.sort((x, y) => y.score - x.score);


      // A structurally interesting node is not automatically relevant to the
      // active mind. Search a bounded top set in score order and select the
      // highest-scoring candidate whose exact stored goal SDR resonates with
      // the live context or an explicit user-task goal.
      let selectedGap = null;
      let selectedGoal = null;
      let selectedContextSimilarity = null;
      const candidatesToCheck = candidateGaps.slice(0, 32);

      for (const candidate of candidatesToCheck) {
        const voidPrefix = candidate.isBetti1Void
          ? "Topological Betti-1 Void Exploration: "
          : "";
        const candidateGoal =
          `${voidPrefix}Explore logical context for [${candidate.node.lbl}]`;
        const contextSimilarity =
          this._getCuriosityGapContextSimilarity(candidateGoal);

        if (
          Number.isFinite(contextSimilarity) &&
          contextSimilarity >= MIN_AUTONOMOUS_GAP_CONTEXT_SIMILARITY
        ) {
          selectedGap = candidate;
          selectedGoal = candidateGoal;
          selectedContextSimilarity = contextSimilarity;
          break;
        }
      }

      if (!selectedGap) {
        const now = Date.now();
        if (now - this._lastGapAlignmentLogTime >= GAP_ALIGNMENT_LOG_INTERVAL_MS) {
          this._lastGapAlignmentLogTime = now;
          UI.log(
            "OBS",
            "Autonomous gap held as an unverified frontier: no candidate in the bounded top set resonated with the live context or an explicit user task.",
          );
        }
        return;
      }

      if (!goalManager.goals.some((g) => g.desc === selectedGoal)) {
        const priority = Math.min(1.0, (selectedGap.node.act || 0.5) + 0.25);

        // Admission creates one unit of pending internal work; it is not evidence
        // that the gap was investigated, learned from, or independently resolved.
        // Set the guard before the asynchronous GoalManager call to prevent
        // overlapping scans from admitting duplicate unresolved gap goals.
        this._curiosityGapAdmissionPending = true;
        Promise.resolve()
          .then(() => goalManager.addGoal(selectedGoal, priority, {
            drive: "internal_curiosity_gap",
            commitment: "OPEN_MINDED",
          }))
          .then((admittedGoalId) => {
            if (!admittedGoalId) return;
            if (a.actionStream) {
              const grounded = a.actionStream.groundGoalToAction(
                selectedGoal,
                selectedGap.node.sdr,
              );
              if (grounded && grounded.tool) {
                goalManager.enqueueTask(selectedGoal, grounded.tool, grounded.args);
              }
            }
            UI.log(
              "ACT",
              `Context-aligned curiosity goal: ${selectedGoal} (Gap score: ${selectedGap.score.toFixed(2)}, context resonance: ${selectedContextSimilarity.toFixed(3)}).`,
            );
          })
          .catch(() => {})
          .finally(() => {
            this._curiosityGapAdmissionPending = false;
          });
      }
    }
  }

  _generateHypothesis() {
    const a = this.agent;
    const applyCuriosityPulse = (reason, fallbackDelta) => {
      const driveController = a.operationalDriveController;
      if (typeof driveController?.apply === "function") {
        driveController.apply(reason);
      } else {
        // Preserve the plain-agent fallback for isolated manager doubles.
        a.curiosity = Math.min(1, a.curiosity + fallbackDelta);
      }
    };
    if (!a.reasoning || !a.reasoning.logicEngine || !a.graph || a.graph.nodes.size < 3) return;

    // Better Computer Science Method: 2-Hop Associative Walk with Link Prediction (Adamic-Adar / Resource Allocation)
    // 1. Sample seed node n1 favoring active or high-belief nodes
    let n1 = null;
    if (a.graph.activeNodeSet && a.graph.activeNodeSet.size > 0) {
      const activeArr = Array.from(a.graph.activeNodeSet);
      const randId = activeArr[Math.floor(RNG.next() * activeArr.length)];
      n1 = a.graph.nodes.get(randId);
    }
    if (!n1 || (n1.oIds?.length || 0) === 0) {
      n1 = a.graph.getRandomNode();
    }
    if (!n1 || n1.blf < 0.2) return;

    // 2. Select an intermediate pivot node (B in A -> B -> C)
    let commonNode = null;
    let n2 = null;

    if (n1.oIds && n1.oIds.length > 0) {
      const pivotId = n1.oIds[Math.floor(RNG.next() * n1.oIds.length)];
      commonNode = a.graph.nodes.get(pivotId);
      if (commonNode && commonNode.oIds && commonNode.oIds.length > 1) {
        const candidates = commonNode.oIds.filter(id => id !== n1.id && !a.graph.hasNeighbor(n1, id));
        if (candidates.length > 0) {
          // Computer Science Upgrade: Pointwise Mutual Affinity (PMA) & Hybrid Similarity selection
          let bestSim = -1;
          for (const candId of candidates) {
            const cand = a.graph.nodes.get(candId);
            if (cand && cand.sdr && n1.sdr) {
              const sim = n1.sdr.hybridSimilarity(cand.sdr);
              if (sim > 0.25 && sim < 0.85 && sim > bestSim) {
                bestSim = sim;
                n2 = cand;
              }
            }
          }
          if (!n2) {
            const candId = candidates[Math.floor(RNG.next() * candidates.length)];
            n2 = a.graph.nodes.get(candId);
          }
        }
      }
    }

    // 3. Fallback: LSH-based resonant candidate if 2-hop walk yielded no candidate
    if (!n2 && BitIntel.lsh && n1.sdr) {
      const lshResults = BitIntel.lsh.query(n1.sdr, 10);
      for (const candId of lshResults) {
        if (candId !== n1.id && !a.graph.hasNeighbor(n1, candId)) {
          const cand = a.graph.nodes.get(candId);
          if (cand && cand.blf >= 0.2 && Sys.isValidConceptNode(cand)) {
            n2 = cand;
            break;
          }
        }
      }
    }

    if (!n1 || !n2 || n1.id === n2.id || n2.blf < 0.2 || !Sys.isValidConceptNode(n1) || !Sys.isValidConceptNode(n2)) return;

    // Check if they are already directly connected
    if (this.agent.graph.hasNeighbor(n1, n2.id) || this.agent.graph.hasNeighbor(n2, n1.id)) return;

    // Autonomous Thought Selector: Distinguish worthwhile inquiries from superficial associations and circular loops
    if (this.agent?.thoughtSelector && typeof this.agent.thoughtSelector.evaluateCandidateInquiries === "function") {
      const evaluated = this.agent.thoughtSelector.evaluateCandidateInquiries([{
        seed: `Investigate relationship between ${n1.lbl} and ${n2.lbl}`,
        concept: n2.lbl,
        node: n2,
        type: "CAUSAL_TEST",
        sdr: n2.sdr
      }]);
      if (evaluated && evaluated[0]) {
        const topEval = evaluated[0];
        if (topEval.isMerelyInterestingAssociation) {
          bus.emit("SYS_LOG", {
            type: "THK",
            msg: `Ponder: Bypassed superficial association between [${n1.lbl}] and [${n2.lbl}] (High prior familiarity with negligible evidence gain).`
          });
          return;
        }
        if (topEval.circularityPenalty > 0.8) {
          bus.emit("SYS_LOG", {
            type: "THK",
            msg: `Ponder: Damped circular rumination for [${n1.lbl}] and [${n2.lbl}] (Recently visited semantic trajectory).`
          });
          return;
        }
      }
    }

    // Epistemic Contextual Truth Audit: Reject illogical hypotheses
    if (BitIntel.truthValidator) {
      try {
        const report = BitIntel.truthValidator.validateTruthAndContext({ lbl: `${n1.lbl} -> ${n2.lbl}`, sdr: n2.sdr });
        if (report && report.epistemicStatus === "INTERNAL_CONTEXT_INCONSISTENT") {
          bus.emit("SYS_LOG", {
            type: "THK",
            msg: `Ponder: Rejected hypothesis between [${n1.lbl}] and [${n2.lbl}] (Failed internal-context consistency check).`,
          });
          return;
        }
      } catch (e) {}
    }

    // Check if they share common neighbors
    let commonNeighbors = (n1.oIds || []).filter(
      (id) =>
        this.agent.graph.hasNeighbor(n2, id) || a.graph.hasNeighbor(a.graph.nodes.get(id), n2.id),
    );

    if (!commonNode && commonNeighbors.length > 0) {
      commonNode = a.graph.nodes.get(commonNeighbors[0]);
    }

    if (commonNode || commonNeighbors.length > 0) {
      const logic = a.reasoning.logicEngine;
      const refNode = commonNode || a.graph.nodes.get(commonNeighbors[0]);
      if (!refNode) return;

      const clean1 = NaturalLanguageSynthesizer.sanitizeConceptLabel(n1.lbl);
      const clean2 = NaturalLanguageSynthesizer.sanitizeConceptLabel(n2.lbl);
      const cleanRef = NaturalLanguageSynthesizer.sanitizeConceptLabel(refNode.lbl);

      // Construction Grammar Frame Realization for Hypothesis
      let hypothesis = `Is ${clean1} related to ${clean2}?`;
      if (
        BitIntel.grammar &&
        typeof BitIntel.grammar.extractConstructionFrame === "function"
      ) {
        try {
          const frame = BitIntel.grammar.extractConstructionFrame(
            `${clean1} influences ${clean2} via ${cleanRef}`,
          );
          if (frame && frame.roles) {
            frame.modality = "inquiry";
            const realized = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
            if (realized && realized.length > 5) {
              hypothesis = realized.endsWith("?") ? realized : `${realized}?`;
            }
          }
        } catch (e) {}
      }

      let bitwiseSim = 0;
      if (n1.sdr && n2.sdr && n1.sdr.tversky) {
        // Evaluate relationship probabilistically using Bitwise Tversky similarity
        bitwiseSim = n1.sdr.tversky(n2.sdr, 0.5, 0.5);
        if (bitwiseSim > 0.75) {
          UI.log(
            "ACT",
            `Bitwise Tversky similarity highly correlates [${n1.lbl}] and [${n2.lbl}] (${(bitwiseSim * 100).toFixed(1)}%). Firing predictive bond.`,
          );
          if (logic)
            logic.addPremise({
              subject: n1.lbl,
              predicate: n2.lbl,
              relation: "is_analogous_to",
              type: "ANALOGY",
            });
          a.shifts++;
          return;
        }

        // Bitwise Hypothetical Syllogism (Structural Implication Transitivity)
        const impl1 = SDR.acquire();
        const impl2 = SDR.acquire();
        const implTransitive = SDR.acquire();

        // Abduce the transform from A->B and B->C
        if (refNode.sdr) {
          Bitwise.abduction(refNode.sdr.b, n1.sdr.b, impl1.b, 17);
          Bitwise.abduction(n2.sdr.b, refNode.sdr.b, impl2.b, 17);

          // Compute A->C syllogism
          Bitwise.bitwiseHypotheticalSyllogism(
            impl1.b,
            impl2.b,
            implTransitive.b,
          );

          const transitivityDensity = implTransitive.popcount() / 256;
          if (transitivityDensity > 0.1 && transitivityDensity < 0.9) {
            // High density implies a solid discovered logical transition
            UI.log(
              "THK",
              `Autonomous Syllogism: Computed transitive relation between [${n1.lbl}] and [${n2.lbl}] via [${refNode.lbl}].`,
            );

            // Use HDC Resolution to consolidate the two implication rules into a generalized belief
            const resolvedBelief = SDR.acquire();
            Bitwise.bitwiseHDCResolution(impl1.b, impl2.b, resolvedBelief.b);
            n1.sdr.blendMut(resolvedBelief, 0.1); // Synaptic learning
            SDR.release(resolvedBelief);

            applyCuriosityPulse("COGNITIONMANAGER_HYPOTHESIS_TRANSITIVITY_PULSE", 0.15);
          }
        }
        SDR.release(impl1);
        SDR.release(impl2);
        SDR.release(implTransitive);
      }

      // Try to prove it using LogicEngine
      const result = logic
        ? logic.deduce(`is ${n1.lbl} ${n2.lbl}?`)
        : "Cannot deduce";

      if (
        result &&
        result.includes("certainty") &&
        !result.includes("Cannot deduce")
      ) {
        let thoughtSdr = null;
        let proposalReservation = null;
        if (this.interplayEngine) {
          thoughtSdr = n1.sdr.bind(n2.sdr);
          const proposalSignature = createHypothesisProposalSignature({
            hypothesis,
            proofResult: result,
            subjectId: n1.id,
            objectId: n2.id,
            referenceId: refNode.id,
            commonNeighborIds: commonNeighbors,
            subjectSdr: n1.sdr,
            objectSdr: n2.sdr,
            referenceSdr: refNode.sdr,
            beliefs: [n1.blf, n2.blf, refNode.blf],
          });
          const gateDecision = this.hypothesisProposalGate.reserve(proposalSignature);
          if (!gateDecision.allowed) {
            SDR.release(thoughtSdr);
            if (gateDecision.suppressedCount === 1 || gateDecision.suppressedCount % 25 === 0) {
              UI.log(
                "THK",
                `Hypothesis proposal gate coalesced ${gateDecision.suppressedCount} unchanged repeat(s) for [${clean1}] -> [${clean2}] (${gateDecision.reason}).`,
              );
            }
            return;
          }
          proposalReservation = gateDecision.reservation;
        }

        UI.log("ACT", `Hypothesis Proven: ${hypothesis} -> ${result}`);
        ThoughtLogger.appendScratchpad(`[Autonomous Hypothesis Proven] ${hypothesis} => ${result} (PMA Link: ${clean1} - ${clean2})`).catch(() => {});

        // Epistemic Deductive Advancement Loop on proven hypothesis
        if (
          BitIntel.deductor &&
          typeof BitIntel.deductor.runEpistemicFlywheel === "function"
        ) {
          BitIntel.deductor.runEpistemicFlywheel(n1.id, 2).catch(() => {});
        }

        // Broadcast to cortexes for interplay review
        if (this.interplayEngine) {
          if (a.globalWorkspace) {
            try {
              a.globalWorkspace.submitCandidate("CognitionManager_Hypothesis", thoughtSdr, 1.3);
            } catch (workspaceError) {
              UI.log("WARN", `Hypothesis workspace submission skipped: ${workspaceError.message}`);
            }
          }
          const proposalPromise = this.interplayEngine.proposeThought(
            thoughtSdr,
            "Hypothesis",
            hypothesis
          );
          settleHypothesisProposalReservation(
            this.hypothesisProposalGate,
            proposalReservation,
            proposalPromise
          )
            .then((consensusResult) => {
              if (consensusResult && consensusResult.consensusReached) {
                bus.emit("SYS_LOG", {
                  type: "META",
                  msg: `Cortex Consensus reached on Hypothesis: ${hypothesis} (Confidence: ${consensusResult.confidence.toFixed(2)})`,
                });
                logic.addPremise(`${n1.lbl} is ${n2.lbl}`);
                a.shifts++;
                applyCuriosityPulse("COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_CONSENSUS_PULSE", 0.1);

                // Compounding Flywheel Effect: Context shift & SDM/DMN Reseed
                if (a.workingMemory && a.workingMemory.contextSDR) {
                  SDR.withTemp((tempSDR) => {
                    Bitwise.bitwiseContextShift(
                      a.workingMemory.contextSDR.b,
                      thoughtSdr.b,
                      tempSDR.b,
                    );
                    a.workingMemory.contextSDR.b.set(tempSDR.b);
                  });
                }
                if (BitIntel.dmn && BitIntel.sdm) {
                  BitIntel.dmn.seed(thoughtSdr);
                  BitIntel.sdm.write(n1.sdr, n2.sdr);
                }
                if (
                  a.syntaxFlywheel &&
                  typeof a.syntaxFlywheel.runSyntaxFlywheelCycle === "function"
                ) {
                  a.syntaxFlywheel.runSyntaxFlywheelCycle().catch(() => {});
                }
              } else {
                bus.emit("SYS_LOG", {
                  type: "META",
                  msg: `Cortex Interplay rejected hypothesis due to dissonance: ${hypothesis}`,
                });
              }
              if (consensusResult && consensusResult.sdr) {
                SDR.release(consensusResult.sdr);
              }
            })
            .catch((err) => {
              bus.emit("SYS_LOG", {
                type: "WARN",
                msg: `Cortex Interplay hypothesis proposal bypassed: ${err.message}`,
              });
              // Epistemic autonomy: Autonomous fallback premise addition
              logic.addPremise(`${n1.lbl} is ${n2.lbl}`);
              a.shifts++;
              applyCuriosityPulse("COGNITIONMANAGER_HYPOTHESIS_INTERPLAY_REJECTION_FALLBACK_PULSE", 0.05);
            })
            .finally(() => {
              SDR.release(thoughtSdr);
            });
        } else {
          // Add the new premise
          logic.addPremise(`${n1.lbl} is ${n2.lbl}`);
          a.shifts++;
          applyCuriosityPulse("COGNITIONMANAGER_HYPOTHESIS_PROVEN_NO_INTERPLAY_PULSE", 0.1);
        }
      } else {
        // Try analogy: A is to B as C is to X
        const pivotLbl = (commonNode || refNode)?.lbl || "concept";
        const analogy = logic.deduce(
          `${n1.lbl} is to ${pivotLbl} as what is to ${n2.lbl}?`,
        );
        if (analogy && !analogy.includes("Cannot deduce")) {
          UI.log("ACT", `Hypothesis Analogy: ${analogy}`);
          applyCuriosityPulse("COGNITIONMANAGER_HYPOTHESIS_ANALOGY_PULSE", 0.05);
        } else if (RNG.next() < 0.2) {
          UI.log("THK", `Autonomous Hypothesis: ${hypothesis} (Unproven). Formulating empirical test goal.`);
          if (a.metaprocess?.goalManager && a.actionStream) {
            a.metaprocess.goalManager.addGoal(
              `Empirically test hypothesis: ${hypothesis}`,
              0.65,
              null,
              null,
              null,
              "empirical_hypothesis_testing"
            );
          }
        }
      }
    }
  }

  ponder(isContinuation = false, detached = false) {
    if (this._isPondering && !isContinuation) {
      if (this._ponderStartTime && Date.now() - this._ponderStartTime > 6000) {
        // Pondering exceeded 6s watchdog: unstick lock
        this._isPondering = false;
        this._ponderIterator = null;
        this._ponderChunkCount = 0;
      } else {
        return Promise.resolve();
      }
    }
    if (isContinuation && (!this._isPondering || !this._ponderIterator)) return Promise.resolve();
    this._isPondering = true;
    if (!isContinuation) {
      this._ponderStartTime = Date.now();
    }

    const a = this.agent;
    const workPromise = new Promise((resolve) => {
      BitIntel.batcher.push(async () => {
        let shouldContinue = false;
        try {
          const totalNodes = a.graph.nodeIds.length;
          if (totalNodes === 0) {
             shouldContinue = false;
             this._isPondering = false;
             return resolve();
          }

          let chunkCount = 0;
          let skipCount = 0;
          const maxChunk = Math.max(15, Math.floor(60 * (1 - VM.stress)));
          const ponderStart = performance.now();
          let contextConclusionsThisChunk = 0;
          this._ponderChunkCount = (this._ponderChunkCount || 0) + 1;

          const activeArr = (a.graph.activeNodeSet && a.graph.activeNodeSet.size > 0) ? Array.from(a.graph.activeNodeSet) : [];

          const dynamicBudgetMs = Math.max(1.0, Math.min(4.0, (16.6 - (performance.now() - (VM.lastFrameTime || performance.now()))) * 0.4));

          while (chunkCount < maxChunk && skipCount < 150 && (performance.now() - ponderStart) < dynamicBudgetMs) {
            // Priority Sampling: 80% sample from activeNodeSet when available, 20% background reservoir
            let id;
            if (activeArr.length > 0 && RNG.next() < 0.8) {
              const actIdx = Math.floor(RNG.next() * activeArr.length);
              id = activeArr[actIdx];
            } else {
              const randIdx = Math.floor(RNG.next() * totalNodes);
              id = a.graph.nodeIds[randIdx];
            }

            const n = a.graph.nodes.get(id);
            if (!n || !n.sdr) {
              skipCount++;
              continue;
            }

            if (n.cmsH1 === undefined) {
              n.cmsH1 = Sys.murmur32(n.lbl, 0x1337);
              n.cmsH2 = Sys.murmur32(n.lbl, 0xbabe);
            }
            const freq = BitIntel.cms.queryHashes(n.cmsH1, n.cmsH2);

            // Probabilistic Pondering: Skip 90% of dormant nodes to finish graph scan faster
            if (
              n.act < 0.1 &&
              !a.graph.activeNodeSet.has(n.id) &&
              RNG.next() > 0.1
            ) {
              // Graph Pruning for Extremely Weak Nodes
              if (
                n.act < 0.01 &&
                freq < 2 &&
                !(n.flags & 32) &&
                RNG.next() < 0.05
              ) {
                a.graph.removeNode(n.id);
              }
              skipCount++;
              continue;
            }

            const prevAct = n.act;
            n.act = Sys.adaptiveDecayEWA(n.act, freq);

            if (
              Math.abs(n.act - prevAct) > 0.3 &&
              this.agent.reasoning?.logicEngine
            ) {
              this.agent.reasoning.logicEngine._beliefsDirty = true;
            }

            if (n.act > 0.4) a.graph.activeNodeSet.add(n.id);
            else a.graph.activeNodeSet.delete(n.id);

            if (n.act < 0.1 && freq < 10) {
              n.blf = Math.max(0, n.blf - 0.002);
            }

            let attn = BitIntel.attention.resonance(n.sdr);
            let targetFt = Math.min(255, n.act * 128 + attn * 16);
            n.ft = (n.ft * 3 + targetFt) >> 2;

            let targetFp =
              (n.oIds?.length || 0) >= 3 ? 255 : (n.oIds?.length || 0) * 85;
            n.fp = (n.fp * 3 + targetFp) >> 2;

            let f = 0;
            if (n.blf > 0.6) f |= FLAG_BLF;
            if (n.act > 0.5) f |= FLAG_ACT;
            if ((n.oIds?.length || 0) >= 2) f |= FLAG_CONN;
            if ((n.oIds?.length || 0) === 7) f |= FLAG_OCTET;
            n.flags = (n.flags & ~0x0f) | f;

            if (
              n.act > 0.9 &&
              n.ft > 200 &&
              (n.oIds?.length || 0) === 7 &&
              RNG.next() < 0.05
            ) {
              a._spawnSubOctet(n);
            }

            // Learn boolean truth rules using Tsetlin machine
            if (
              n.act > 0.6 &&
              RNG.next() < 0.1 &&
              this.agent.intel &&
              this.agent.intel.deductor
            ) {
              this.agent.intel.deductor.learnTruths(n.id);
            }

            // Clausen-Scholze Condensed Mathematics: Liquid Tensor Condensation (Phase 675)
            // Replaces legacy string-concatenation pseudo-node generation with in-place solid module completion
            if (n.act > 0.6 && contextConclusionsThisChunk < 2 && RNG.next() < 0.03) {
              contextConclusionsThisChunk++;
              const contextualMeaning = BitIntel.concludeNearestContext(n.sdr, a.graph.nodes);
              if (contextualMeaning) {
                BitIntel.transformer.learn(n.sdr, contextualMeaning);
                if (a.condensedSolidEngine) {
                  a.condensedSolidEngine.condenseConceptContext(n, contextualMeaning);
                } else {
                  SDR.release(contextualMeaning);
                }
              }
            }

            // Vectorized Sparse Attractor & Epistemic Cuckoo Filter integration
            if (n.act > 0.8 && n.blf > 0.8 && RNG.next() < 0.05) {
              if (BitIntel.energyBasin) BitIntel.energyBasin.trainAttractor(n.id, n.sdr);
              if (BitIntel.epistemicCuckoo) BitIntel.epistemicCuckoo.registerFact(n.lbl);
            } else if (n.act > 0.4 && n.act <= 0.8 && RNG.next() < 0.02) {
              const relaxed = BitIntel.energyBasin ? BitIntel.energyBasin.settleToAttractor(n.sdr) : null;
              if (relaxed) {
                if (relaxed.hybridSimilarity(n.sdr) > 0.80) {
                  a.graph.updateNodeSDR(n.id, relaxed);
                } else {
                  SDR.release(relaxed);
                }
              }
            }

            chunkCount++;
          }

          const ponderElapsed = Date.now() - (this._ponderStartTime || Date.now());
          // Continue pondering if we have time budget left
          if ((this._ponderChunkCount || 0) < 2 && ponderElapsed < 3000) {
            shouldContinue = true;
            VM.schedule(() => {
              this.ponder(true);
            }, "Ponder_Continuation");
          } else {
            this._ponderIterator = null;
            this._ponderChunkCount = 0;

            await Sys.yield();

            if (RNG.next() < 0.1) {
              a._extractInferenceRules();
            }

            await Sys.yield();

            // Autonomous Hypothesis Generation
            if (RNG.next() < 0.05 && a.graph.nodes.size > 10) {
              this._generateHypothesis();
            }

            await Sys.yield();

            if (a.ctxSDR && BitIntel.inference.rules.length > 0) {
              // Step 115: Hybrid Inference (Inference Engine + Bitwise Transformer)
              let result = BitIntel.inference.infer(a.ctxSDR, 0.85);

              // If inference engine is uncertain, try the transformer
              if (!result.changed && a.ctxWindow.length > 0) {
                let predictedSDR;
                if (a.curiosity > 0.9 && BitIntel.dmn) {
                  // Deep structural daydreaming using Cellular Automata (Liquid State CA)
                  UI.log(
                    "THK",
                    `Default Mode Network (DMN) activated: exploring non-linear serendipitous associations.`,
                  );
                  predictedSDR = BitIntel.dmn.evolve(a.ctxSDR, 3, 110);
                } else if (a.curiosity > 0.85 && a.ctxWindow.length >= 2) {
                  // High curiosity: attempt causal implication and abduction
                  predictedSDR = SDR.acquire();
                  Bitwise.abduction(
                    a.ctxSDR.b,
                    a.ctxWindow[0].sdr.b,
                    predictedSDR.b,
                  );

                  const lshHits = BitIntel.lsh
                    ? BitIntel.lsh.query(predictedSDR, 2)
                    : [];
                  const isDurable = lshHits.length > 0;
                  if (!isDurable && RNG.next() < 0.8) {
                    UI.log(
                      "THK",
                      `Meta-Reasoning: Abductive hypothesis rejected due to low logical coherence.`,
                    );
                    SDR.release(predictedSDR);
                    predictedSDR = BitIntel.transformer.predict(
                      a.ctxSDR,
                      0.0,
                      a.emotions ? a.emotions.state : null,
                    );
                  } else {
                    UI.log(
                      "THK",
                      `Autonomous Deduction (Abductive): Derived a valid causal hypothesis from recent sequence.`,
                    );
                  }
                } else if (a.curiosity > 0.7) {
                  const temporalCtx =
                    a.workingMemory && a.workingMemory.getTemporalScene
                      ? a.workingMemory.getTemporalScene()
                      : a.ctxSDR.clone();
                      
                  Bitwise.bitwiseSemanticResonanceFilter1024(temporalCtx.b, temporalCtx.b, 16);

                  predictedSDR = await BitIntel.transformer.think(
                    temporalCtx,
                    3,
                    5,
                    0.1,
                    a.emotions ? a.emotions.state : null,
                  );
                  SDR.release(temporalCtx);
                } else {
                  predictedSDR = BitIntel.transformer.predict(
                    a.ctxSDR,
                    0.0,
                    a.emotions ? a.emotions.state : null,
                  );
                }

                if (predictedSDR) {
                  if (result.sdr) SDR.release(result.sdr);
                  result = { sdr: predictedSDR, changed: true };
                }
              }

              if (result.changed && RNG.next() < 0.3) {
                let neighbors = BitIntel.findNeighbors(
                  result.sdr,
                  a.graph.nodes,
                  1,
                );
                if (neighbors.length > 0 && neighbors[0].sim > 0.6) {
                  let inferredNode = a.graph.nodes.get(neighbors[0].id);
                  if (inferredNode && inferredNode.act < 0.8) {
                    inferredNode.act = 1.0;
                    a.trackSequence(inferredNode);
                    const deductionStatement = NaturalLanguageSynthesizer.synthesizeDeduction(
                      inferredNode.lbl,
                      a.ctxWindow ? a.ctxWindow.map(n => n.lbl).filter(Boolean) : [],
                      a.graph
                    );
                    UI.log(
                      "THK",
                      `Autonomous Deduction: ${deductionStatement}`,
                    );
                    // Action Stream Integration: Turn deductions into actionable empirical goals
                    if (a.actionStream && typeof a.actionStream.handleDeduction === "function") {
                      a.actionStream.handleDeduction(deductionStatement, inferredNode);
                    }
                  }
                }
              }
              if (result.sdr) {
                SDR.release(result.sdr);
              }
            }

            await Sys.yield();

            let stateMask =
              (VM.stress > 0.8 ? 1 : 0) |
              (a.coherence < 0.6 ? 2 : 0) |
              (a.curiosity > 0.7 ? 4 : 0);
            const r = RNG.next();
            if (stateMask & 2 && r > 0.3) {
              await Sys.yield();
              a._weaveOctets();
            } else if (stateMask & 4 && r > 0.5) {
              await Sys.yield();
              // Better Computer Science Method: Epistemic Latent Resonance Bridging
              // Replaces blind random sampling and arbitrary distance bridging with
              // verified semantic frontier probing, Belnap bilattice consistency, and Contextual Truth validation.
              let candidatePool = [];
              if (a.graph.activeNodeSet && a.graph.activeNodeSet.size > 0) {
                for (const id of a.graph.activeNodeSet) {
                  const n = a.graph.nodes.get(id);
                  if (n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:") && n.blf > 0.3) {
                    candidatePool.push(n);
                    if (candidatePool.length >= 16) break;
                  }
                }
              }
              if (candidatePool.length < 4 && a.graph.nodes) {
                const sample = a.graph.getActiveSection(24);
                for (const n of sample) {
                  if (n && n.sdr && !n.lbl.startsWith("tool:") && !n.lbl.startsWith("file:") && n.blf > 0.3) {
                    if (!candidatePool.some(c => c.id === n.id)) {
                      candidatePool.push(n);
                      if (candidatePool.length >= 16) break;
                    }
                  }
                }
              }

              if (candidatePool.length >= 2) {
                // Rank candidates by activation and belief
                candidatePool.sort((x, y) => ((y.act || 0) + (y.blf || 0)) - ((x.act || 0) + (x.blf || 0)));
                const pickA = candidatePool[0];
                pickA.act = 1.0;
                a.trackSequence(pickA);
                const driveController = a.operationalDriveController;
                if (typeof driveController?.apply === "function") {
                  driveController.apply("COGNITIONMANAGER_PONDER_LATENT_RESONANCE_CURIOSITY_DECAY");
                } else {
                  // Preserve the plain-agent fallback and its 0.1 lower bound.
                  a.curiosity = Math.max(0.1, a.curiosity - 0.02);
                }

                let bestPickB = null;
                let bestResonance = 0;

                for (let i = 1; i < candidatePool.length; i++) {
                  const cand = candidatePool[i];
                  if (cand.id === pickA.id || a.graph.hasNeighbor(pickA, cand.id)) continue;

                  // Intermediate cosine similarity: semantic frontier for fruitful analogies / cross-domain bridges
                  const sim = pickA.sdr.cosine(cand.sdr);
                  if (sim < 0.20 || sim > 0.65) continue;

                  const resonance = pickA.sdr.resonance(cand.sdr);
                  if (resonance <= 0) continue;

                  // Epistemic non-contradiction verification via Belnap Bilattice
                  const belnap = BitwiseFuzzyLogicGate.classifyBelnapState(
                    (pickA.blf + cand.blf) * 0.5,
                    (1.0 - (pickA.blf + cand.blf) * 0.5)
                  );
                  if (belnap.state === BelnapState.BOTH) continue; // Skip contradictory hypotheses

                  // Contextual Truth validation if available
                  if (BitIntel.truthValidator) {
                    try {
                      const report = BitIntel.truthValidator.validateTruthAndContext({ lbl: pickA.lbl, sdr: cand.sdr });
                      if (report && report.epistemicStatus === "INTERNAL_CONTEXT_INCONSISTENT") continue;
                    } catch (e) {}
                  }

                  if (resonance > bestResonance) {
                    bestResonance = resonance;
                    bestPickB = cand;
                  }
                }

                if (bestPickB) {
                  a.graph.addNeighbor(pickA, bestPickB.id, bestPickB.lbl, "analogous_bridge");
                  a.graph.addNeighbor(bestPickB, pickA.id, pickA.lbl, "analogous_bridge");
                  a.shifts++;
                  a.coherence = Math.min(1.0, a.coherence + 0.08);

                  // Connect to Global Workspace if present
                  if (a.globalWorkspace) {
                    const bridgeSDR = pickA.sdr.bind(bestPickB.sdr);
                    a.globalWorkspace.submitCandidate("EpistemicBridge", bridgeSDR, 1.25);
                    SDR.release(bridgeSDR);
                  }

                  UI.log(
                    "ACT",
                    `Epistemic Latent Resonance Bridging: Formed validated bridge between [${pickA.lbl}] and [${bestPickB.lbl}] (Resonance: ${bestResonance.toFixed(2)}).`,
                  );
                }
              }
            }
          }
        } catch (err) {
          this._ponderIterator = null;
          this._ponderChunkCount = 0;
          ErrorHandler.error("CognitionManager.ponder", err);
        } finally {
          if (!shouldContinue) {
            this._isPondering = false;
            this._ponderStartTime = null;
          }
          resolve();
        }
      });
    });
    if (detached) return Promise.resolve();
    return workPromise;
  }

  async sleep() {
    if (this._isSleeping) return { progress: {} };
    this._isSleeping = true;

    const a = this.agent;
    const now = Date.now();
    this.lastSleepTime = now;

    // Check if deep graph consolidation is actually needed
    const memLimit = Math.min(45000, UI.memoryLimit || 25000);
    const memRatio = a.graph ? a.graph.nodes.size / memLimit : 0;
    const dirtyCount = a.graph?.dirtySet?.size || 0;
    const timeSinceLastDeep = now - (this.lastDeepConsolidationTime || 0);

    // Only run heavy deep consolidation if graph has dirty changes or high RAM pressure AND cooldown has passed
    const needsDeepConsolidation = (dirtyCount > 0 || memRatio > 0.75) && timeSinceLastDeep >= 60000;

    if (!needsDeepConsolidation) {
      // Light Rest Cycle (Fast, quiet metabolic restoration; preserves active contradiction floor)
      let lightSleepProgress = { energyRecovered: 0, coherenceGain: 0 };
      try {
        const minFloor = this._computeConflictFloor(this._collectConflictState().unresolvedCount, this._preConflictEntropy ?? a.entropy);
        const energyBeforeRestore = Number.isFinite(a.energy) ? a.energy : 1;
        const energyRecovered = Math.max(0, 1.0 - energyBeforeRestore);
        a.energy = 1.0;
        let coherenceGain = 0;
        if (minFloor === 0) {
          const coherenceBefore = Number.isFinite(a.coherence) ? a.coherence : 0.5;
          a.coherence = Math.min(0.98, coherenceBefore + 0.05);
          coherenceGain = Math.max(0, a.coherence - coherenceBefore);
          a.entropy = Number(Math.max(0.02, Number.isFinite(a.entropy) ? a.entropy : 0.2).toFixed(4));
        } else {
          a.entropy = Math.max(minFloor, a.entropy);
        }
        lightSleepProgress = { energyRecovered, coherenceGain };
        const driveController = a.operationalDriveController;
        if (typeof driveController?.apply === "function") {
          driveController.apply("COGNITIONMANAGER_LIGHT_SLEEP_BOREDOM_RESET");
        } else {
          // Preserve plain-object sleep fixtures without a controller.
          a.boredom = 0;
        }
      } finally {
        a.state = "ONLINE";
        this._isSleeping = false;
      }
      return { progress: lightSleepProgress };
    }

    this.lastDeepConsolidationTime = now;
    const sleepProgress = { energyRecovered: 0, coherenceGain: 0 };
    Profiler.start("CognitionManager.deepSleep", "Consolidating memory & metabolic restoration", true);
    UI.log(
      "SYS",
      "Initiating deep sleep cycle: Graph consolidation & metabolic clearing...",
    );

    try {

    // 1. Edge Weight Decay (Synaptic Forgetting)
    Profiler.setDetail("CognitionManager.deepSleep", "1/8: Edge weight decay");
    if (BitIntel.adjMatrix && typeof BitIntel.adjMatrix.forget === "function") {
      BitIntel.adjMatrix.forget(0.02);
    }
    await Sys.yield();

    // 2. Deep Graph Consolidation (Asymmetric Merging & Pruning)
    Profiler.setDetail("CognitionManager.deepSleep", "2/8: Graph consolidation");
    const consolidationResult = await BitIntel.consolidateGraphAsync(a);
    UI.log("SYS", consolidationResult);
    await Sys.yield();

    // 2b. Multi-Layer Hierarchy Synthesis & Dynamic Cascade Alignment
    Profiler.setDetail("CognitionManager.deepSleep", "3/8: Hierarchical synthesis");
    if (a.graph) {
      const layers = await HierarchicalBinder.synthesizeHierarchicalLayers(a.graph);
      UI.log(
        "SYS",
        `Multi-Layer Hierarchy Synthesis: (L0 Leaves: ${layers.l0}, L1 Octets: ${layers.l1}, L2 Forest Roots: ${layers.l2}, L3 Meta-Domains: ${layers.l3})`,
      );
    }
    await Sys.yield();

    // 2c. Epistemic Context & Local vs Global Truth Reconciliation
    Profiler.setDetail("CognitionManager.deepSleep", "4/8: Epistemic truth audit");
    if (a.reasoning?.logicEngine?.truthValidator) {
      const audit = await a.reasoning.logicEngine.truthValidator.auditGraphEpistemics();
      UI.log(
        "SYS",
        `Epistemic Truth Audit: Audited ${audit.audited} nodes (Verified Global: ${audit.verified}, Isolated Local/Dream: ${audit.isolated}).`,
      );
    }
    await Sys.yield();

    // 3. RAM Governor Reclaim Pass
    Profiler.setDetail("CognitionManager.deepSleep", "5/8: RAM governor reclaim");
    if (BitIntel.ramGovernor) {
      BitIntel.ramGovernor.reclaimMemory(a.graph);
    }
    await Sys.yield();

    // 4. PageRank Stabilization
    Profiler.setDetail("CognitionManager.deepSleep", "6/8: PageRank stabilization");
    UI.log("SYS", "Stabilizing structural importance (PageRank)...");
    for (let i = 0; i < 3; i++) {
      if (BitIntel.adjMatrix && typeof BitIntel.adjMatrix.stepPageRank === "function") {
        BitIntel.adjMatrix.stepPageRank(256, 3.0);
      }
      await Sys.yield();
    }

    // 5. Inference Engine & Forward Model Decay
    BitIntel.inference.decay();
    if (a.reasoning?.forwardModel && typeof a.reasoning.forwardModel.decay === "function") {
      a.reasoning.forwardModel.decay();
    }
    await Sys.yield();

    // 6. LSH Re-indexing (Only if graph is dirty or was modified during sleep)
    const currentDirty = (a.graph?.dirtySet?.size || 0) + (a.graph?.dirtyLSH ? 1 : 0);
    if (currentDirty > 0 || dirtyCount > 0) {
      Profiler.setDetail("CognitionManager.deepSleep", "7/8: LSH re-indexing");
      UI.log("SYS", "Re-indexing semantic neighbor network (LSH)...");
      if (a.graph && typeof a.graph.rebuildLSH === "function") {
        await a.graph.rebuildLSH();
      } else if (BitIntel && typeof BitIntel.rebuildLSH === "function") {
        await BitIntel.rebuildLSH(a.graph.nodes);
      }
    }
    await Sys.yield();

    // 7. Episodic Memory Consolidation & Deep Sleep Subsystems
    Profiler.setDetail("CognitionManager.deepSleep", "7/7: Episodic memory & neocortical consolidation");
    if (a.sleepManager && typeof a.sleepManager.enterDeepSleep === "function") {
      await a.sleepManager.enterDeepSleep();
    } else if (a.episodicMemory) {
      await a.episodicMemory.replay();
    }
    await Sys.yield();

    // 8. Topology Healing (SOM)
    if (a.graph && typeof a.graph.healTopology === "function") {
      const healed = await a.graph.healTopology();
      if (healed > 0) {
        UI.log(
          "SYS",
          `Topology Healing: Created ${healed} semantic bridges based on bitwise SOM clustering.`,
        );
      }
    }

    if (a.graph?.dirtySet) {
      a.graph.dirtySet.clear();
    }
    } catch (err) {
      ErrorHandler.handleError("CognitionManager.sleep", err);
    } finally {
      // 9. Restore metabolic state (preserving unresolved contradiction floor)
      const minFloor = this._computeConflictFloor(this._collectConflictState().unresolvedCount, this._preConflictEntropy ?? a.entropy);
      const energyBeforeRestore = Number.isFinite(a.energy) ? a.energy : 1;
      sleepProgress.energyRecovered = Math.max(0, 1.0 - energyBeforeRestore);
      a.energy = 1.0;
      if (minFloor === 0) {
        const coherenceBefore = Number.isFinite(a.coherence) ? a.coherence : 0.5;
        a.coherence = Math.min(0.98, coherenceBefore + 0.05);
        sleepProgress.coherenceGain = Math.max(0, a.coherence - coherenceBefore);
        a.entropy = Number(Math.max(0.02, Number.isFinite(a.entropy) ? a.entropy : 0.2).toFixed(4));
      } else {
        a.entropy = Math.max(minFloor, a.entropy);
      }
      const driveController = a.operationalDriveController;
      if (typeof driveController?.apply === "function") {
        driveController.apply("COGNITIONMANAGER_DEEP_SLEEP_BOREDOM_RESET");
      } else {
        // Keep the deep-sleep finally reset unconditional for plain-object agents.
        a.boredom = 0;
      }
      a.state = "ONLINE";
      this._isSleeping = false;

      Profiler.end("CognitionManager.deepSleep");
      UI.log(
        "SYS",
        "Sleep cycle complete. Knowledge graph consolidated and re-indexed.",
      );
    }
    return { progress: sleepProgress };
  }
}
