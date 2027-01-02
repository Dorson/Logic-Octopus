import { SDR } from "../core/structs.js";
import { Bitwise, Sys, RNG } from "../core/utils.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { BitwiseActiveInference } from "../intel/BitwiseActiveInference.js";
import { MultiScaleTemporalEngine } from "./MultiScaleTemporalEngine.js";

const VALIDATED_OUTCOME_STATUSES = new Set([
  "PROVEN", "VERIFIED", "REVISED", "TENSION_RESOLVED", "DISPROVEN"
]);

const MAX_ACTIVE_USER_TASK_GOAL_ANCHORS = 32;
const MAX_RECENT_REPETITION_HISTORY = 16;
const RECENT_PRODUCER_TYPE_WINDOW = 4;
const MIN_PRIOR_PRODUCER_TYPE_MATCHES = 2;
const MIN_SEED_TOKEN_JACCARD = 0.85;
const LOW_TASK_CONTEXT_ALIGNMENT = 0.25;
const LOW_GOAL_ALIGNMENT = 0.35;

/**
 * Return only ready explicit-task goals that still have an exact, live ledger
 * association with this GoalManager snapshot. The goal flag alone is not trust.
 * @param {object} agent
 * @param {object} goalManager
 * @returns {Array<object>}
 */
function getTrustedActiveUserTaskGoals(agent, goalManager) {
  const activeGoals = Array.isArray(goalManager?.goals) ? goalManager.goals : null;
  const ledger = agent?.userTaskLedger;
  if (!activeGoals || !ledger ||
      typeof ledger.sweep !== "function" ||
      typeof ledger.getTaskProvenanceForGoal !== "function") {
    return [];
  }

  try {
    // Reconcile removed/replaced goal objects before reading any task anchor.
    ledger.sweep(activeGoals);
  } catch {
    return [];
  }

  const activeGoalIds = new Set(
    activeGoals.map(goal => goal?.id).filter(id => typeof id === "string" && id.length > 0)
  );
  const trustedGoals = [];

  for (const goal of activeGoals) {
    if (!goal || goal.isExplicitUserTask !== true || goal.suspended === true || !goal.sdr?.b) {
      continue;
    }
    // Mirror GoalManager's dependency readiness rule without mutating its goal state.
    if (goal.dependsOn && activeGoalIds.has(goal.dependsOn)) continue;

    let provenance = null;
    try {
      provenance = ledger.getTaskProvenanceForGoal(goal, activeGoals);
    } catch {
      continue;
    }
    if (Array.isArray(provenance?.taskIds) && provenance.taskIds.length > 0) {
      trustedGoals.push(goal);
    }
  }

  // This is a semantic-context set, not a priority queue. Use stable IDs only;
  // GoalManager's selected current goal remains the sole operational priority path.
  trustedGoals.sort((left, right) => String(left.id).localeCompare(String(right.id)));

  // GoalManager itself caps this list at 32 by default. Keep the selector's
  // extra context work bounded even if a custom manager raises that limit.
  return trustedGoals.slice(0, MAX_ACTIVE_USER_TASK_GOAL_ANCHORS);
}

/**
 * AutonomousThoughtSelector
 * 
 * Implements high-quality autonomous thought and inquiry selection:
 * 1. Distinguishes worthwhile new inquiries from superficial associations that merely look interesting.
 * 2. Computes Information-Theoretic Expected Evidence Gain (Shannon entropy reduction + epistemic uncertainty).
 * 3. Tracks Historical Verification Yield across inquiry types (Laplace-calibrated verification rates).
 * 4. Damps Circular Exploration / Rumination via a decaying FIFO buffer of visited semantic signatures.
 * 5. Useful Work Gating: Keeps the mind actively engaged when useful work exists, while transitioning to
 *    quiescent consolidation when no worthwhile inquiry above the evidence threshold is available.
 * 6. Step-by-Step Epistemic Maturation: Allows the entity to start as a nascent/tabula rasa entity and
 *    organically grow its wisdom, mental model, and logical core with each verified thought and conclusion.
 */
export class AutonomousThoughtSelector {
  #candidateProvenance = new WeakMap();
  #candidateBatchSequence = 0n;

  /**
   * Return trusted generator metadata for a candidate object produced by this selector.
   * Candidate text or fields cannot create or override this record.
   *
   * @param {object} candidate
   * @returns {Readonly<{candidateId:string,batchId:string,candidateIndex:number,source:string,producer:string,taskId:string|null,taskIds:readonly string[],taskGoalId:string|null}>|null}
   */
  getCandidateProvenance(candidate) {
    if (!candidate || typeof candidate !== "object") return null;
    return this.#candidateProvenance.get(candidate) || null;
  }

  /**
   * @param {object} agent AgentCore instance
   * @param {object} [config] Configuration options
   */
  constructor(agent, config = {}) {
    this.agent = agent;
    
    // Multi-Scale Temporal Hierarchy: Fast spikes vs Slow invariant attractors
    this.temporalEngine = new MultiScaleTemporalEngine();
    
    // Bounded FIFO buffer of recently visited thought semantic signatures (SDR hashes and vectors)
    // Used for anti-rumination and cycle-breaking. Max 32 entries.
    this.visitedSignatures = [];
    this.maxVisitedSignatures = 32;
    this.attractorBitmask = SDR.acquire();
    this._attractorBitCounts = new Float32Array(256);

    // Historical record of inquiries and their actual verified yields
    this.inquiryHistory = [];
    this.maxInquiryHistory = 100;

    // Verification yield begins empty. Historical rates must be earned from validated outcomes.
    // Unknown inquiry types use a neutral Laplace prior in candidate scoring.
    this.yieldByType = new Map();

    // Useful work gating threshold: minimum Q-utility required to warrant active exploration
    this.minUsefulWorkThreshold = config.minUsefulWorkThreshold !== undefined ? config.minUsefulWorkThreshold : 0.32;
    this.consecutiveQuiescentSteps = 0;
    this.hasUsefulWork = true;
    this.lastSelectedInquiry = null;

    // Persistent bounded graph cursor: do not restart every candidate scan at
    // the first 40 Map/Set entries, or later uncertain nodes can starve forever.
    this._graphScanSource = null;
    this._graphScanIterator = null;

    // Experience records completed internal inquiry cycles; wisdom is reserved for
    // outcomes authenticated by a one-time independent-evidence receipt.
    this.experienceScore = 0;
    this.validatedEvidenceCount = 0;
    this.epistemicMaturity = 0.05; // [0.0, 1.0]
    this.wisdomScore = 0;
    this.wisdomTitle = "Level 0: Tabula Rasa (Nascent Entity)";

    // Weights for composite epistemic utility evaluation
    this.weights = {
      evidenceGain: 1.45,       // High weight on actual information gain / entropy drop
      verificationYield: 1.20,  // Reward patterns that reliably yield verified truths
      goalAlignment: 0.75,      // Synergy with the currently selected operational goal
      taskContextAlignment: 0.90, // Semantic fit to ledger-verified live user-task context
      circularityPenalty: 2.40, // Strong damping against repetitive loops and rumination
      superficialPenalty: 1.80, // Heavy discount for surface associations lacking uncertainty
      complexityCost: 0.30,     // Minor penalty for over-convoluted inquiries
      curiosityDrive: 0.25      // Bounded motivational signal, never evidence
    };
  }

  /**
   * Computes the bitwise Shannon entropy of an SDR state vector (in bits).
   * @param {SDR} sdr
   * @returns {number}
   */
  calculateEntropy(sdr) {
    if (!sdr || !sdr.b) return 0;
    const pop = typeof sdr.popcount === "function" ? sdr.popcount() : Bitwise.popcount256(sdr.b, 0);
    const totalBits = 256;
    if (pop === 0 || pop === totalBits) return 0;
    const p1 = pop / totalBits;
    const p0 = 1 - p1;
    return -(p1 * Math.log2(p1) + p0 * Math.log2(p0));
  }

  /**
   * Evaluates candidate inquiries and scores them on evidence gain, verification yield, and circularity.
   * Explicitly separates worthwhile inquiries from associations that merely look interesting.
   * 
   * @param {Array<object>} candidates Raw inquiry candidate specifications
   * @param {SDR|null} [activeContextSDR] Current semantic context
   * @returns {Array<object>} Evaluated candidates sorted descending by composite utility Q
   */
  evaluateCandidateInquiries(candidates, activeContextSDR = null) {
    if (!Array.isArray(candidates) || candidates.length === 0) return [];

    const ctx = activeContextSDR || this.agent?.ctxSDR || null;
    const ctxEntropy = ctx ? this.calculateEntropy(ctx) : 0.5;
    const goalManager = this.agent?.metaprocess?.goalManager || this.agent?.goalManager || null;
    const activeGoal = goalManager?.getCurrentGoal() || null;
    const activeGoalSDR = activeGoal?.sdr || null;
    // Do not double-count the currently selected explicit task: its alignment
    // is already represented by goalAlignment below.
    // The verified live task goals are semantic context anchors, not ownership
    // credentials. Their ledger IDs never enter candidate scoring.
    const taskContextGoals = getTrustedActiveUserTaskGoals(this.agent, goalManager)
      .filter(goal => goal !== activeGoal);

    const evaluated = [];

    for (const cand of candidates) {
      if (!cand || (!cand.seed && !cand.concept && !cand.text)) continue;

      const seedText = (cand.seed || cand.concept || cand.text || "").trim();
      if (seedText.length === 0) continue;

      const candSDR = cand.sdr || SDR.simHash(seedText);
      const isCandTempSDR = !cand.sdr;

      // 1. Target Concept Uncertainty & Epistemic Gap Analysis
      const targetWord = cand.concept || cand.targetWord || seedText.split(" ")[0];
      const targetNode = cand.node || (this.agent?.graph?.nodes?.get(Sys.hash(targetWord.toLowerCase())) || null);

      let familiarity = 0.5;
      let belief = 0.5;
      let curiosity = typeof this.agent?.curiosity === "number" ? this.agent.curiosity : 0.7;

      if (targetNode) {
        familiarity = (typeof targetNode.fam === "number" ? targetNode.fam : 128) / 255;
        belief = typeof targetNode.blf === "number" ? targetNode.blf : 0.5;
        if (typeof targetNode.curiosity === "number") {
          curiosity = Math.max(curiosity, targetNode.curiosity);
        }
      } else {
        // Concept is unmapped / unknown: maximum uncertainty
        familiarity = 0.05;
        belief = 0.20;
      }

      // Epistemic uncertainty comes only from familiarity and belief.
      // Curiosity is a separate motivational signal, not evidence of uncertainty.
      const epistemicUncertainty = Math.max(0.1, (1.0 - belief) * 0.7 + (1.0 - familiarity) * 0.3);
      const curiosityDrive = Number.isFinite(curiosity)
        ? Math.max(0, Math.min(1, curiosity))
        : 0.5;

      // 2. Expected Evidence Gain (Shannon Entropy Reduction Delta)
      let entropyDelta = 0.4;
      if (ctx) {
        const jointPop = Bitwise.popcountOr(ctx.b, candSDR.b);
        const p1 = jointPop / 256;
        const p0 = 1 - p1;
        const jointEntropy = (p1 > 0 && p1 < 1) ? -(p1 * Math.log2(p1) + p0 * Math.log2(p0)) : 0;
        entropyDelta = Math.max(0.1, Math.min(1.0, Math.abs(jointEntropy - ctxEntropy) * 2.2));
      }

      const expectedEvidenceGain = Number((entropyDelta * 0.6 + epistemicUncertainty * 0.4).toFixed(3));

      // 3. Detection of "Merely Interesting Associations" (Superficial Connections)
      // A concept has high surface similarity / co-occurrence, but ZERO uncertainty and zero gap.
      // E.g. Rehashing two well-known axioms that share cosine similarity without unresolved tension.
      const isFamiliarAndCertain =
        familiarity > 0.85 &&
        belief > 0.85 &&
        epistemicUncertainty < 0.25;
      let isMerelyInterestingAssociation = false;
      let associationQualityNote = "Worthwhile new inquiry";

      if (isFamiliarAndCertain && curiosityDrive < 0.75) {
        // Diagnostic classification only; the utility penalty is attenuated smoothly below.
        isMerelyInterestingAssociation = true;
        associationQualityNote = "Superficial association: high familiarity, high belief and low curiosity drive";
      }

      // Let curiosity relax the superficial-association penalty continuously.
      // Keep the 0.75 label threshold, but avoid a large utility jump at that boundary.
      const superficialPenaltyScale = isFamiliarAndCertain
        ? 1 - curiosityDrive
        : 0;

      // 4. Historical Verification Yield (Laplace smoothed from empirical track record)
      const inqType = cand.type || cand.inquiryType || "FRONTIER_EXPLORATION";
      // Inquiry attempts are operational telemetry, not negative validation evidence.
      // Only authenticated PROVEN / VERIFIED / REVISED / TENSION_RESOLVED /
      // DISPROVEN outcomes contribute to the empirical yield denominator.
      const yieldStat = this.yieldByType.get(inqType) || {
        total: 0, verified: 0, revised: 0, disproven: 0, unverified: 0
      };
      const verifiedCount = Math.max(0, Number(yieldStat.verified) || 0);
      const revisedCount = Math.max(0, Number(yieldStat.revised) || 0);
      const disprovenCount = Math.max(0, Number(yieldStat.disproven) || 0);
      const validationSampleCount = verifiedCount + revisedCount + disprovenCount;
      const validationDenominator = validationSampleCount + 2;
      const verificationRate = (verifiedCount + 1) / validationDenominator;
      const revisionRate = revisedCount / validationDenominator;
      const compositeYieldScore = Number((verificationRate * 0.8 + revisionRate * 0.4).toFixed(3));

      // 5. Circularity / Rumination Damping (Loop Detection via visited signatures)
      let maxCircularity = 0.0;
      const now = Date.now();

      for (let i = this.visitedSignatures.length - 1; i >= 0; i--) {
        const item = this.visitedSignatures[i];
        if (!item || !item.sdr) continue;

        // Exponential time-decay on visited penalty: recent steps penalized harder
        const ageSteps = this.visitedSignatures.length - 1 - i;
        const decayFactor = Math.pow(0.88, ageSteps);

        let sim = 0;
        try {
          sim = Bitwise.cosine(candSDR.b, item.sdr.b);
        } catch (e) {
          sim = 0;
        }

        const discountedSim = sim * decayFactor;
        if (discountedSim > maxCircularity) {
          maxCircularity = discountedSim;
        }

        // Direct seed string match check
        if (item.seed && item.seed.toLowerCase() === seedText.toLowerCase()) {
          maxCircularity = Math.max(maxCircularity, 0.95 * decayFactor);
        }
      }

      const circularityPenalty = Number((maxCircularity > 0.65 ? (maxCircularity - 0.5) * 2.5 : 0.0).toFixed(3));

      // 5b. Orthogonal Novelty Repulsion against accumulated attractor bitmask
      let orthogonalOverlapPenalty = 0.0;
      if (this.attractorBitmask) {
        const maskPop = Bitwise.popcount256(this.attractorBitmask.b, 0);
        if (maskPop > 0) {
          const candPop = typeof candSDR.popcount === "function" ? candSDR.popcount() : Bitwise.popcount256(candSDR.b, 0);
          if (candPop > 0) {
            const overlapFrac = Bitwise.popcountAnd(candSDR.b, this.attractorBitmask.b) / candPop;
            if (overlapFrac > 0.28) {
              orthogonalOverlapPenalty = Number(((overlapFrac - 0.28) / 0.72).toFixed(3));
            }
          }
        }
      }

      // 6. Active Goal Alignment
      let goalAlignment = 0.2;
      if (activeGoalSDR) {
        try {
          goalAlignment = Bitwise.cosine(candSDR.b, activeGoalSDR.b);
        } catch (e) {}
      } else if (activeGoal && activeGoal.desc && seedText.toLowerCase().includes(activeGoal.desc.toLowerCase())) {
        goalAlignment = 0.85;
      }

      // 6b. Semantic relevance to verified, live user-task context.
      // Ownership metadata is attribution only: neither private task IDs nor
      // caller-supplied taskId/taskGoalId fields affect this score.
      // Any candidate can be relevant by semantic fit; task IDs confer no priority.
      let taskContextAlignment = 0;
      for (const taskGoal of taskContextGoals) {
        if (!taskGoal?.sdr?.b) continue;
        try {
          const similarity = Bitwise.cosine(candSDR.b, taskGoal.sdr.b);
          if (Number.isFinite(similarity) && similarity > taskContextAlignment) {
            taskContextAlignment = similarity;
          }
        } catch {
          // A malformed/stale anchor contributes no task-context score.
        }
      }

      // 7. Complexity / Execution Cost
      const wordCount = seedText.split(/\s+/).length;
      const complexityCost = Math.min(0.8, wordCount > 12 ? 0.35 : 0.15);

      // 8. Evidence-aware exploration bonus.
      // Unverified attempts must not shrink exploration confidence: only authenticated
      // outcomes count as observations for either the global or per-type UCB terms.
      // The +10 prior preserves the existing initial exploration scale for a new agent.
      const totalValidatedInquiries = Math.max(0, Number(this.validatedEvidenceCount) || 0);
      const explorationPopulation = Math.max(10, totalValidatedInquiries + 10);
      const explorationBonus = 0.8 * Math.sqrt(
        Math.log(explorationPopulation) / Math.max(1, validationSampleCount)
      );
      const epistemicInfoGain = Math.max(0.01, expectedEvidenceGain * (epistemicUncertainty || 1.0));

      // Active Inference Expected Free Energy (EFE) with Minimum Description Length (MDL)
      const mdlEval = BitwiseActiveInference.evaluateMDLExpression(seedText);
      const mdlPenalty = mdlEval.efe > 0 ? mdlEval.efe * 0.25 : 0.0;
      const mdlReward = mdlEval.compressionRatioPct > 20 ? (mdlEval.compressionRatioPct / 100) * 0.20 : 0.0;
      const gapBonus = cand.gapTension ? cand.gapTension * 1.6 : 0.0;

      const rawQ =
        (this.weights.verificationYield * compositeYieldScore) +
        explorationBonus +
        (epistemicInfoGain * 0.5) +
        (this.weights.goalAlignment * goalAlignment) +
        (this.weights.taskContextAlignment * taskContextAlignment) +
        (this.weights.curiosityDrive * curiosityDrive) +
        gapBonus +
        mdlReward -
        mdlPenalty -
        (this.weights.circularityPenalty * circularityPenalty) -
        (1.45 * orthogonalOverlapPenalty) -
        (this.weights.superficialPenalty * superficialPenaltyScale) -
        (this.weights.complexityCost * complexityCost);

      const compositeScore = Number(Math.max(-1.0, Math.min(3.5, rawQ)).toFixed(3));

      const scoredCandidate = {
        ...cand,
        seed: seedText,
        type: inqType,
        expectedEvidenceGain,
        epistemicUncertainty,
        curiosityDrive,
        superficialPenaltyScale,
        validationSampleCount,
        explorationBonus,
        verificationYield: compositeYieldScore,
        circularityScore: maxCircularity,
        circularityPenalty,
        orthogonalOverlapPenalty,
        goalAlignment,
        taskContextAlignment,
        mdlEval,
        isMerelyInterestingAssociation,
        associationQualityNote,
        compositeScore,
        sdr: candSDR,
        isTempSDR: isCandTempSDR
      };
      // Scoring returns a new object. Preserve only the private association from
      // the exact authenticated input object; caller-supplied task fields are
      // deliberately ignored and never become trusted through this copy.
      const candidateProvenance = this.getCandidateProvenance(cand);
      if (candidateProvenance) {
        this.#candidateProvenance.set(scoredCandidate, candidateProvenance);
      }
      evaluated.push(scoredCandidate);
    }

    // Sort descending by composite score
    evaluated.sort((a, b) => b.compositeScore - a.compositeScore);

    return evaluated;
  }

  /**
   * Sources candidate inquiries from multiple active epistemic generators in the digital entity:
   * - Frontier inquiries suggested by previous thought outputs
   * - Knowledge gap desires (/memory/learning_desires.json)
   * - Topological Betti-1 structural voids
   * - Unproven hypotheses from LogicEngine / EpistemicEngine
   * - Active goals from GoalManager
   * - High-uncertainty nodes from Graph lattice
   * @param {object} [previousOutputParams]
   * @returns {Array<object>}
   */
  gatherCandidateInquiries(previousOutputParams = null) {
    const candidates = [];
    const seenSeeds = new Set();
    const goalManager = this.agent?.metaprocess?.goalManager || this.agent?.goalManager;
    const activeGoals = Array.isArray(goalManager?.goals) ? goalManager.goals : null;
    const taskLedger = this.agent?.userTaskLedger;
    if (activeGoals) taskLedger?.sweep(activeGoals);
    this.#candidateBatchSequence += 1n;
    const batchId = `selector:${this.#candidateBatchSequence.toString(36)}`;

    // Producer/source identify the generator. Task ownership is a separate,
    // trusted association read only from the session ledger for an exact live goal.
    const addCand = (cand, source, producer, taskGoal = null) => {
      if (!cand || typeof cand !== "object") return;
      const s = (cand.seed || cand.concept || "").trim().toLowerCase();
      if (s.length > 3 && !seenSeeds.has(s)) {
        if (!["THOUGHT_CHAIN", "AUTONOMOUS", "SYSTEM"].includes(source)) {
          throw new TypeError("Invalid trusted selector candidate source");
        }
        seenSeeds.add(s);
        const candidateIndex = candidates.length;
        const candidateId = `${batchId}:${candidateIndex}`;
        const taskProvenance = taskGoal && Array.isArray(activeGoals) && taskLedger?.getTaskProvenanceForGoal
          ? taskLedger.getTaskProvenanceForGoal(taskGoal, activeGoals)
          : { taskId: null, taskIds: [] };
        const taskIds = [...taskProvenance.taskIds];
        this.#candidateProvenance.set(cand, Object.freeze({
          candidateId,
          batchId,
          candidateIndex,
          source,
          producer,
          // Task ownership comes only from the exact live GoalManager object.
          // Multiple owners remain ambiguous rather than choosing an arbitrary task.
          taskId: taskProvenance.taskId,
          taskIds: Object.freeze(taskIds),
          taskGoalId: taskGoal && typeof taskGoal.id === "string" ? taskGoal.id : null,
        }));
        candidates.push(cand);
      }
    };

    // 1. Direct suggestions from the previous thought's output parameters
    if (previousOutputParams) {
      if (Array.isArray(previousOutputParams.suggestedNextInquiries)) {
        for (const sug of previousOutputParams.suggestedNextInquiries) {
          addCand(typeof sug === "string" ? { seed: sug, type: "FRONTIER_EXPLORATION" } : sug, "THOUGHT_CHAIN", "PREVIOUS_OUTPUT_SUGGESTION");
        }
      }
      if (Array.isArray(previousOutputParams.unresolvedFrontiers)) {
        for (const f of previousOutputParams.unresolvedFrontiers) {
          const cleanF = String(f || "").trim();
          if (cleanF.length > 2 && !/^(?:could|would|should|can|does|do|did|what|how|why)\b/i.test(cleanF) && !/^(?:allow|allows|modulate|constrain|dissolve|preserve|epistemic)$/i.test(cleanF)) {
            addCand({
              seed: `Resolve empirical boundaries of frontier concept ${cleanF}`,
              concept: cleanF,
              type: "FRONTIER_EXPLORATION"
            }, "THOUGHT_CHAIN", "PREVIOUS_OUTPUT_FRONTIER");
          }
        }
      }
    }

    // 2. Learning desires from FocusedThoughtChainEngine
    const thoughtChain = this.agent?.thoughtChain || this.agent?.focusedThoughtChain;
    if (thoughtChain && Array.isArray(thoughtChain.learningDesires) && thoughtChain.learningDesires.length > 0) {
      const topDesire = thoughtChain.learningDesires[0];
      addCand({
        seed: topDesire,
        type: "EMPIRICAL_GROUNDING"
      }, "AUTONOMOUS", "LEARNING_DESIRE");
    }

    // 3. Active Goal from GoalManager
    const currentGoal = goalManager?.getCurrentGoal();
    if (currentGoal && currentGoal.desc) {
      addCand({
        seed: `Investigate core operational mechanism for goal: ${currentGoal.desc}`,
        concept: currentGoal.desc,
        type: "EMPIRICAL_GROUNDING",
        sdr: currentGoal.sdr
      }, "AUTONOMOUS", "ACTIVE_GOAL", currentGoal);
    }

    // Keep every ready, non-current explicit user task on the bounded selector
    // agenda. The ledger, not the persisted goal flag or candidate text, proves
    // that each goal still belongs to a live user-ingress ticket.
    for (const taskGoal of getTrustedActiveUserTaskGoals(this.agent, goalManager)) {
      if (taskGoal === currentGoal || !taskGoal.desc) continue;
      addCand({
        seed: `Continue explicit user task: ${taskGoal.desc}`,
        concept: taskGoal.desc,
        type: "EMPIRICAL_GROUNDING",
        sdr: taskGoal.sdr
      }, "AUTONOMOUS", "LIVE_USER_TASK", taskGoal);
    }

    // 4. Topological Betti-1 Structural Voids
    const ph = this.agent?.persistentHomology;
    if (ph && Array.isArray(ph.recentHoles) && ph.recentHoles.length > 0) {
      const topHole = ph.recentHoles[0];
      if (topHole && topHole.nodes && topHole.nodes[0]) {
        const voidNode = topHole.nodes[0];
        addCand({
          seed: `Investigate topological Betti-1 structural void surrounding ${voidNode.lbl || "concept"}`,
          concept: voidNode.lbl,
          node: voidNode,
          type: "TOPOLOGICAL_VOID",
          sdr: voidNode.sdr
        }, "AUTONOMOUS", "TOPOLOGICAL_VOID");
      }
    }

    // 5. Unproven Hypotheses from LogicEngine
    const logicEngine = this.agent?.reasoning?.logicEngine || this.agent?.logicEngine;
    if (logicEngine && Array.isArray(logicEngine.unprovenHypotheses) && logicEngine.unprovenHypotheses.length > 0) {
      const topHypo = logicEngine.unprovenHypotheses[0];
      if (topHypo) {
        addCand({
          seed: `Verify deductive certainty of hypothesis: ${topHypo.text || topHypo}`,
          type: "DEDUCTIVE_ENTAILMENT"
        }, "AUTONOMOUS", "UNPROVEN_HYPOTHESIS");
      }
    }

    // 6. High-Uncertainty / High-Curiosity nodes from Graph
    if (this.agent?.graph?.nodes && this.agent.graph.nodes.size > 0) {
      const activeNodeSet = this.agent.graph.activeNodeSet;
      const useActiveSet = Boolean(activeNodeSet && activeNodeSet.size > 0);
      const source = useActiveSet ? activeNodeSet : this.agent.graph.nodes;

      // Reuse a native Map/Set iterator across cognitive ticks. This keeps the
      // scan bounded at 40 entries per call without repeatedly starving the tail.
      if (this._graphScanSource !== source || !this._graphScanIterator) {
        this._graphScanSource = source;
        this._graphScanIterator = useActiveSet ? source.values() : source.keys();
      }

      let scanned = 0;
      const scanBudget = Math.min(40, source.size);
      while (scanned < scanBudget) {
        let next = this._graphScanIterator.next();
        if (next.done) {
          this._graphScanIterator = useActiveSet ? source.values() : source.keys();
          next = this._graphScanIterator.next();
          if (next.done) break;
        }

        const id = next.value;
        scanned++;
        const n = this.agent.graph.nodes.get(id);
        if (!n || !n.lbl || n.lbl.startsWith("tool:") || n.lbl.startsWith("file:")) continue;
        // GraphManager.add() uses 0.5 as a neutral prior. The documented
        // high-belief boundary is 0.45, so only values strictly below 0.45
        // are low-belief exploration signals. A neutral/default or high-belief
        // node must not qualify solely because it is below the old 0.65 cutoff.
        // Explicit high node curiosity and active structured hypotheses remain
        // independent admission paths; structured hypotheses remain unverified.
        const hasLowBeliefSignal = typeof n.blf === "number" && n.blf < 0.45;
        const hasExplicitHighCuriosity =
          typeof n.curiosity === "number" && n.curiosity > 0.45;
        const structuredCausalHypothesis =
          this.agent?.knowledge?.getActiveStructuredCausalHypothesisForNode?.(n) || null;

        if (structuredCausalHypothesis || hasLowBeliefSignal || hasExplicitHighCuriosity) {
          const hasLiveNeighbor = Array.isArray(n.oIds) &&
            n.oIds.some(targetId => this.agent.graph.nodes.has(targetId));
          if (structuredCausalHypothesis || hasLiveNeighbor) {
            const inquirySeed = structuredCausalHypothesis
              ? "Test the explicit, unverified structured causal hypothesis: " +
                structuredCausalHypothesis.subject + " " +
                structuredCausalHypothesis.verb + " " +
                structuredCausalHypothesis.object + "."
              : "Explore semantic neighbors of " + n.lbl + " and inspect the graph's typed links.";
            addCand({
              seed: inquirySeed,
              concept: n.lbl,
              node: n,
              type: structuredCausalHypothesis ? "CAUSAL_TEST" : "FRONTIER_EXPLORATION",
              ...(structuredCausalHypothesis ? { structuredCausalHypothesis } : {}),
              sdr: n.sdr
            }, "AUTONOMOUS", "GRAPH_FRONTIER");
          }
        }
      }
    }

    // 7. Recent User Dialogue Inquiries (Responsive Grounding)
    if (this.agent?.dialogue && Array.isArray(this.agent.dialogue.history) && this.agent.dialogue.history.length > 0) {
      const recentUserTurns = this.agent.dialogue.history.filter(t => t.role === "USER" || t.speaker === "USER").slice(-2);
      for (const turn of recentUserTurns) {
        if (turn.text && turn.text.length > 5 && !turn.text.startsWith("/")) {
          addCand({
            seed: `Investigate foundational epistemic premises of user inquiry: "${turn.text.slice(0, 60)}"`,
            concept: turn.text.slice(0, 40),
            type: "EMPIRICAL_GROUNDING"
          }, "SYSTEM", "RECENT_DIALOGUE");
        }
      }
    }

    // 8. Recent Peer Swarm Natural Language Gossip (BFT Semantic Debate & Epistemic Verification)
    if (this.agent?.swarm && Array.isArray(this.agent.swarm._gossipHistory) && this.agent.swarm._gossipHistory.length > 0) {
      const lastGossip = this.agent.swarm._gossipHistory[this.agent.swarm._gossipHistory.length - 1];
      if (lastGossip && typeof lastGossip === "string" && lastGossip.length > 10) {
        addCand({
          seed: `Subject peer swarm gossip to empirical deduction: "${lastGossip.slice(0, 60)}"`,
          concept: lastGossip.slice(0, 40),
          type: "DEDUCTIVE_ENTAILMENT"
        }, "SYSTEM", "PEER_GOSSIP");
      }
    }

    // 9. Dialectic Synthesis Candidates (Resolving Unresolved Frontiers & Epistemic Tensions)
    if (previousOutputParams && Array.isArray(previousOutputParams.unresolvedFrontiers)) {
      for (const f of previousOutputParams.unresolvedFrontiers.slice(0, 2)) {
        addCand({
          seed: `Reconcile dialectic tension between ${f} and foundational constraints via higher-order synthesis`,
          concept: f,
          type: "DIALECTIC_SYNTHESIS"
        }, "THOUGHT_CHAIN", "DIALECTIC_FRONTIER");
      }
    }

    // 10. Multi-Scale Temporal Epistemic Boundary Gaps (Frontier between fast spikes & slow attractors)
    if (this.temporalEngine) {
      const gaps = this.temporalEngine.detectEpistemicBoundaryGaps(this.agent?.graph, 3);
      for (const gap of gaps) {
        if (gap.gapTension >= 0.10 && gap.concept) {
          const capConcept = NaturalLanguageSynthesizer.capitalize(gap.concept);
          addCand({
            seed: `Resolve empirical boundaries of frontier concept ${capConcept}`,
            concept: gap.concept,
            type: "FRONTIER_EXPLORATION",
            expectedEvidenceGain: Math.min(0.95, 0.65 + gap.gapTension * 0.5),
            gapTension: gap.gapTension
          }, "AUTONOMOUS", "TEMPORAL_GAP");
        }
      }
    }

    // 11. Epistemic Meta-Curiosity & Self-Directed Curriculum Probes (Phase 650)
    const curriculum = this.agent?.curriculumEngine || this.agent?.metaCuriosityCurriculumEngine;
    if (curriculum) {
      try {
        const voids = curriculum.scanHighEntropyVoids();
        const graphNodes = this.agent?.graph?.nodes;
        // The curriculum engine keeps a standalone demonstration fallback for
        // isolated use, but only graph-backed rows may become autonomous work.
        // Preserve scanner rank while skipping fallback, stale and label-mismatched rows.
        const topVoid = Array.isArray(voids) && typeof graphNodes?.get === "function"
          ? voids.find(entry => {
              if (!entry || entry.nodeId == null || typeof entry.node !== "string") return false;
              const node = graphNodes.get(entry.nodeId);
              if (!node || typeof node.lbl !== "string") return false;
              const scannedLabel = entry.node.trim();
              const graphLabel = node.lbl.trim();
              return scannedLabel.length > 0 && graphLabel.length > 0 &&
                scannedLabel.toLowerCase() === graphLabel.toLowerCase();
            })
          : null;

        if (topVoid) {
          const graphNode = graphNodes.get(topVoid.nodeId);
          const canonicalLabel = graphNode.lbl.trim();
          const probe = curriculum.generateCuriosityProbe(canonicalLabel);
          const probeTarget = typeof probe?.targetNode === "string" ? probe.targetNode.trim() : "";
          const targetMatchesLiveNode = probeTarget.length > 0 &&
            probeTarget.toLowerCase() === canonicalLabel.toLowerCase();

          if (probe && typeof probe.query === "string" && probe.query.trim() && targetMatchesLiveNode) {
            addCand({
              seed: probe.query,
              concept: canonicalLabel,
              node: graphNode,
              type: "COUNTERFACTUAL_PROBE",
              sdr: graphNode.sdr,
              expectedEvidenceGain: probe.expectedInfoGain || 0.70,
              gapReduction: probe.projectedGapReduction
            }, "AUTONOMOUS", "CURRICULUM_PROBE");
          }
        }
      } catch (e) {}
    }

    return candidates;
  }

  /**
   * Return the live useful-work threshold used by every inquiry producer.
   * Keep DynamicMetaTuner and homeostasis adjustments in one place so
   * direct cognitive producers cannot drift from the ordinary selector.
   *
   * @returns {number}
   */
  getActiveUsefulWorkThreshold() {
    let activeThreshold =
      this.agent?.metaLearner?.dynamicMetaTuner?.params?.usefulWorkThreshold ??
      this.minUsefulWorkThreshold;
    const homeostasis = this.agent?.homeostasisEngine || this.agent?.affectiveHomeostasisEngine;
    if (homeostasis) {
      if (homeostasis.mode === "RESTORATIVE_QUIESCENCE" || homeostasis.metabolicEnergy < 15.0) {
        activeThreshold += 0.50;
      } else {
        const radiusMult = homeostasis.getSearchRadiusMultiplier();
        activeThreshold = activeThreshold / Math.max(0.4, radiusMult);
      }
    }
    return activeThreshold;
  }

  /**
   * Apply the shared useful-work and circularity admission policy to an evaluated candidate.
   * A score exactly equal to the threshold remains admissible, matching the original
   * selector's strict less-than comparison.
   *
   * @param {object} candidate Evaluated candidate from evaluateCandidateInquiries
   * @returns {{admitted:boolean,reason:string,activeThreshold:number}}
   */
  evaluateUsefulWorkAdmission(candidate) {
    const activeThreshold = this.getActiveUsefulWorkThreshold();
    if (candidate?.circularityPenalty > 0.8) {
      return {
        admitted: false,
        reason: "CIRCULAR_RUMINATION_AVOIDED",
        activeThreshold,
      };
    }
    if (candidate?.compositeScore < activeThreshold) {
      return {
        admitted: false,
        reason: "BELOW_EVIDENCE_THRESHOLD",
        activeThreshold,
      };
    }
    return {
      admitted: true,
      reason: "USEFUL_WORK",
      activeThreshold,
    };
  }

  /**
   * Primary Selection Engine: Evaluates candidate inquiries, filters out superficial associations,
   * damps circular exploration, and selects the highest-yield inquiry or declares quiescence.
   * 
   * @param {object} [options]
   * @returns {{ hasUsefulWork: boolean, inquiry: object|null, reason: string, topScore: number, wisdomStatus: object }}
   */
  selectNextInquiry(options = {}) {
    const restHomeostasis = this.agent?.homeostasisEngine || this.agent?.affectiveHomeostasisEngine;
    if (restHomeostasis?.mode === "RESTORATIVE_QUIESCENCE") {
      const goalManager = this.agent?.metaprocess?.goalManager || this.agent?.goalManager;
      const trustedUserTaskGoals = getTrustedActiveUserTaskGoals(this.agent, goalManager);
      const hasTrustedActiveUserTask = trustedUserTaskGoals.length > 0;
      const resumed = typeof restHomeostasis.completeRestorativeQuiescence === "function"
        ? restHomeostasis.completeRestorativeQuiescence(Date.now(), {
            force: hasTrustedActiveUserTask,
            wakeReason: hasTrustedActiveUserTask ? "TRUSTED_USER_TASK" : null,
          })
        : false;

      if (!resumed && restHomeostasis.mode === "RESTORATIVE_QUIESCENCE") {
        this.hasUsefulWork = false;
        this.consecutiveQuiescentSteps++;
        return {
          hasUsefulWork: false,
          inquiry: null,
          reason: "RESTORATIVE_QUIESCENCE",
          topScore: 0,
          wisdomStatus: this.getWisdomStatus(),
        };
      }
    }

    const previousOutput = options.previousOutputParams || this.agent?.thoughtChain?.lastOutputParams || null;
    const candidates = this.gatherCandidateInquiries(previousOutput);

    if (candidates.length === 0) {
      this.hasUsefulWork = false;
      this.consecutiveQuiescentSteps++;
      return {
        hasUsefulWork: false,
        inquiry: null,
        reason: "NO_CANDIDATE_INQUIRIES",
        topScore: 0,
        wisdomStatus: this.getWisdomStatus()
      };
    }

    const evaluated = this.evaluateCandidateInquiries(candidates, options.contextSDR);

    // Release any temporary candidate SDRs that won't be used
    const topCandidate = evaluated[0];
    for (let i = 1; i < evaluated.length; i++) {
      if (evaluated[i].isTempSDR && evaluated[i].sdr) {
        SDR.release(evaluated[i].sdr);
      }
    }

    if (!topCandidate) {
      this.hasUsefulWork = false;
      this.consecutiveQuiescentSteps++;
      return {
        hasUsefulWork: false,
        inquiry: null,
        reason: "EVALUATION_EMPTY",
        topScore: 0,
        wisdomStatus: this.getWisdomStatus()
      };
    }

    // Apply the shared live useful-work and circularity admission policy.
    const admission = this.evaluateUsefulWorkAdmission(topCandidate);
    if (!admission.admitted) {
      this.hasUsefulWork = false;
      this.consecutiveQuiescentSteps++;

      bus.emit("SYS_LOG", {
        type: "THK_SELECT",
        msg: `[Autonomous Thought Selector] Quiescence detected: Top candidate "${topCandidate.seed}" scored ${topCandidate.compositeScore.toFixed(2)} (below dynamic threshold ${admission.activeThreshold.toFixed(2)} or circular: ${topCandidate.circularityScore.toFixed(2)}). Preserving energy and avoiding circular rumination.`
      });

      if (topCandidate.isTempSDR && topCandidate.sdr) {
        SDR.release(topCandidate.sdr);
      }

      return {
        hasUsefulWork: false,
        inquiry: null,
        reason: admission.reason,
        topScore: topCandidate.compositeScore,
        wisdomStatus: this.getWisdomStatus()
      };
    }

    // Worthwhile Inquiry Selected!
    this.hasUsefulWork = true;
    this.consecutiveQuiescentSteps = 0;
    this.lastSelectedInquiry = topCandidate;

    // Active Inference MDL Parataxis Compaction: Produce dense, high-information-density natural language expression
    const mdlComp = BitwiseActiveInference.evaluateMDLExpression(topCandidate.seed);
    const finalizedSeed = (mdlComp.policyId === "MDL_PARATAXIS" && mdlComp.semanticFidelityPct >= 90)
      ? mdlComp.selectedText
      : topCandidate.seed;

    // Package parameter inputs for the next thought
    const inputParams = {
      source: "AUTONOMOUS_THOUGHT_SELECTOR",
      inquiryType: topCandidate.type,
      targetConcept: topCandidate.concept || finalizedSeed,
      expectedEvidenceGain: topCandidate.expectedEvidenceGain,
      taskContextAlignment: topCandidate.taskContextAlignment,
      goalAlignment: topCandidate.goalAlignment,
      verificationYield: topCandidate.verificationYield,
      epistemicUncertainty: topCandidate.epistemicUncertainty,
      activeInferenceEFE: mdlComp.efe,
      mdlCompressionRatio: mdlComp.compressionRatioPct,
      antecedentOutput: previousOutput,
      timestamp: Date.now(),
      ...(topCandidate.structuredCausalHypothesis
        ? { structuredCausalHypothesis: topCandidate.structuredCausalHypothesis }
        : {})
    };

    const finalInquiry = {
      seed: finalizedSeed,
      rawSeed: topCandidate.seed,
      type: topCandidate.type,
      concept: topCandidate.concept,
      expectedEvidenceGain: topCandidate.expectedEvidenceGain,
      taskContextAlignment: topCandidate.taskContextAlignment,
      goalAlignment: topCandidate.goalAlignment,
      compositeScore: topCandidate.compositeScore,
      inputParams,
      sdr: topCandidate.sdr,
      isTempSDR: topCandidate.isTempSDR,
      ...(topCandidate.structuredCausalHypothesis
        ? { structuredCausalHypothesis: topCandidate.structuredCausalHypothesis }
        : {})
    };
    const candidateProvenance = this.getCandidateProvenance(topCandidate);
    if (candidateProvenance) this.#candidateProvenance.set(finalInquiry, candidateProvenance);

    bus.emit("SYS_LOG", {
      type: "THK_SELECT",
      msg: `[Autonomous Thought Selector] Selected worthwhile inquiry (EFE: ${mdlComp.efe.toFixed(2)}, MDL Red: ${mdlComp.compressionRatioPct.toFixed(1)}%): "${finalizedSeed}" [${topCandidate.type}] (Goal fit: ${topCandidate.goalAlignment.toFixed(2)}, additional task-context fit: ${topCandidate.taskContextAlignment.toFixed(2)}, Expected Evidence Gain: ${topCandidate.expectedEvidenceGain.toFixed(2)}, Score: ${topCandidate.compositeScore.toFixed(2)}).`
    });

    return {
      hasUsefulWork: true,
      inquiry: finalInquiry,
      reason: "HIGH_EVIDENCE_INQUIRY_SELECTED",
      topScore: topCandidate.compositeScore,
      wisdomStatus: this.getWisdomStatus()
    };
  }

  _hasRecentInquiryRepetition(seed, producer, inquiryType) {
    const recent = this.inquiryHistory.slice(-MAX_RECENT_REPETITION_HISTORY);

    // Different seeds can still represent the same low-value inquiry family.
    // Use trusted selector producer provenance plus inquiry type to detect a
    // repeated strategy without equating a new seed with new useful progress.
    if (typeof producer === "string" && producer && typeof inquiryType === "string" && inquiryType) {
      const sameFamilyCount = recent.slice(-RECENT_PRODUCER_TYPE_WINDOW).filter(previous =>
        previous?.producer === producer && previous?.type === inquiryType
      ).length;
      if (sameFamilyCount >= MIN_PRIOR_PRODUCER_TYPE_MATCHES) return true;
    }

    // Retain a text-level fallback for direct callers with no selector provenance.
    const tokenize = value => new Set(
      (String(value || "").toLowerCase().match(/[a-z0-9]{3,}/g) || [])
    );
    const currentTokens = tokenize(seed);
    if (currentTokens.size === 0) return false;
    for (const previous of recent) {
      const previousTokens = tokenize(previous?.seed);
      if (previousTokens.size === 0) continue;
      let intersection = 0;
      for (const token of currentTokens) {
        if (previousTokens.has(token)) intersection++;
      }
      const union = currentTokens.size + previousTokens.size - intersection;
      if (union > 0 && intersection / union >= MIN_SEED_TOKEN_JACCARD) return true;
    }
    return false;
  }

  /**
   * Feedback & Verification Update:
   * Records the actual outcome of an executed thought, updates empirical yields,
   * adds to the visited anti-circularity signatures, and advances the entity's epistemic maturity.
   * 
   * @param {object} inquiry The executed inquiry object
   * @param {object} outcome The outcome report from ThoughtChainEngine
   */
  recordInquiryOutcome(inquiry, outcome = {}) {
    if (!inquiry) return null;

    const inqType = inquiry.type || "FRONTIER_EXPLORATION";
    const reportedStatus = outcome.verificationStatus || outcome.status || "FRONTIER";
    const ledger = this.agent?.epistemicEvidenceLedger;
    const validation = outcome.evidenceValidation || null;

    // Authentication alone is insufficient: accept only the closed set of
    // outcome classes that this selector knows how to score.
    const receiptAuthenticated = Boolean(
      ledger &&
      typeof ledger.isValidationRecord === "function" &&
      ledger.isValidationRecord(validation) &&
      validation?.validated === true
    );
    const evidenceValidated = receiptAuthenticated && VALIDATED_OUTCOME_STATUSES.has(validation.status);
    const status = evidenceValidated ? validation.status : "UNVERIFIED";
    const actualEvidenceGain = evidenceValidated && Number.isFinite(validation.evidenceGain)
      ? Math.max(0, Math.min(1, validation.evidenceGain))
      : 0;
    const coreUpdates = evidenceValidated ? (outcome.coreUpdatesApplied || {}) : {};

    // Homeostasis consumes operational workload for every completed inquiry,
    // but empirical gain and contradiction only come from an authenticated receipt.
    const homeostasis = this.agent?.homeostasisEngine || this.agent?.affectiveHomeostasisEngine;
    const candidateProvenance = this.getCandidateProvenance(inquiry);
    const trustedWake = outcome.trustedUserTask === true ||
      (Array.isArray(candidateProvenance?.taskIds) && candidateProvenance.taskIds.length > 0);
    const taskContextAlignment = Number.isFinite(outcome.taskContextAlignment)
      ? outcome.taskContextAlignment
      : null;
    const goalAlignment = Number.isFinite(outcome.goalAlignment)
      ? outcome.goalAlignment
      : null;
    const lowTaskRelevance = taskContextAlignment !== null && taskContextAlignment < LOW_TASK_CONTEXT_ALIGNMENT &&
      goalAlignment !== null && goalAlignment < LOW_GOAL_ALIGNMENT;
    const inquiryProducer = typeof outcome.inquiryProducer === "string"
      ? outcome.inquiryProducer
      : null;
    const repetitiveInquiry = this._hasRecentInquiryRepetition(inquiry.seed || "", inquiryProducer, inqType);
    const noProgress = !evidenceValidated && !trustedWake && lowTaskRelevance && repetitiveInquiry;
    if (typeof homeostasis?.stepCycle === "function") {
      const expectedGain = Number.isFinite(inquiry.expectedEvidenceGain)
        ? Math.max(0, Math.min(1, inquiry.expectedEvidenceGain))
        : 0.30;
      const stepComplexity = Number.isFinite(outcome.stepComplexity)
        ? Math.max(0, Math.min(1, outcome.stepComplexity))
        : 0.5;
      try {
        homeostasis.stepCycle({
          informationGain: evidenceValidated ? actualEvidenceGain : 0,
          evidenceValidated,
          noProgress,
          expectedGain,
          contradictionDetected: evidenceValidated && status === "DISPROVEN",
          stepComplexity,
          trustedWake,
        });
      } catch (error) {
        console.warn("Affective homeostasis update failed:", error);
      }
    }
    // The just-completed inquiry may itself exhaust the metabolic budget. Reflect
    // the resulting pause immediately so UI telemetry does not show active inquiry
    // while the homeostasis engine has already entered restorative quiescence.
    if (homeostasis?.mode === "RESTORATIVE_QUIESCENCE") {
      this.hasUsefulWork = false;
    }

    // This counter means only that an inquiry cycle was completed. It is not wisdom.
    this.experienceScore = Math.max(0, Number(this.experienceScore) || 0) + 1;
    if (evidenceValidated) this.validatedEvidenceCount = Math.max(0, Number(this.validatedEvidenceCount) || 0) + 1;

    // 1. Update empirical yield only from ledger-authenticated outcomes.
    let stat = this.yieldByType.get(inqType);
    if (!stat) {
      stat = { total: 0, verified: 0, revised: 0, disproven: 0, unverified: 0, meanEvidenceGain: 0.5 };
      this.yieldByType.set(inqType, stat);
    }
    stat.total++;
    if (!evidenceValidated) {
      stat.unverified = (stat.unverified || 0) + 1;
    } else {
      if (status === "PROVEN" || status === "VERIFIED") stat.verified++;
      else if (status === "REVISED" || status === "TENSION_RESOLVED") stat.revised++;
      else if (status === "DISPROVEN") stat.disproven++;
      stat.meanEvidenceGain = Number((stat.meanEvidenceGain * 0.85 + actualEvidenceGain * 0.15).toFixed(3));
    }

    // 2. Add the inquiry to the anti-circularity signatures regardless of verification.
    this.recordVisitedSignature(inquiry.seed || "", inquiry.sdr || null, inqType);

    // 3. Wisdom progression is gated by independent evidence, not internal labels.
    let wisdomDelta = 0;
    if (evidenceValidated) {
      if (status === "PROVEN" || status === "VERIFIED") wisdomDelta += 2;
      if (status === "REVISED") wisdomDelta += 3;
      if (status === "TENSION_RESOLVED") wisdomDelta += 4;
      if (Array.isArray(outcome.dialecticTriads) && outcome.dialecticTriads.length > 0) wisdomDelta += 2;
      if (coreUpdates.logicCore) wisdomDelta += 1;
      if (coreUpdates.worldModelCore) wisdomDelta += 1;
      if (coreUpdates.memoryCore) wisdomDelta += 1;
      if (coreUpdates.languageCore) wisdomDelta += 1;
      if (coreUpdates.dynamicCortices) wisdomDelta += 1;
    }
    this.wisdomScore += wisdomDelta;

    const progress = this.wisdomScore / 150.0;
    this.epistemicMaturity = Math.min(1.0, Number((0.05 + 0.95 * (progress / (1.0 + progress))).toFixed(3)));
    this.wisdomTitle = this.getMaturityTitle();

    if (this.agent) {
      this.agent.epistemicMaturity = this.epistemicMaturity;
      this.agent.wisdomScore = this.wisdomScore;
      this.agent.wisdomTitle = this.wisdomTitle;
      if (this.agent.dialecticFlywheel && typeof this.agent.dialecticFlywheel === "object") {
        this.agent.dialecticFlywheel.wisdomScore = this.wisdomScore;
      }
    }

    // 4. Preserve both the claimed label and the authenticated status for auditability.
    this.inquiryHistory.push({
      seed: inquiry.seed,
      type: inqType,
      status,
      reportedStatus,
      evidenceValidated,
      actualEvidenceGain,
      wisdomDelta,
      taskContextAlignment,
      goalAlignment,
      producer: inquiryProducer,
      repetitiveInquiry,
      operationalNoProgress: noProgress,
      timestamp: Date.now()
    });
    if (this.inquiryHistory.length > this.maxInquiryHistory) this.inquiryHistory.shift();

    // 5. Only authenticated outcomes may strengthen temporal attractors.
    if (this.temporalEngine) {
      const coreConcept = inquiry.concept || (
        typeof this.agent?.thoughtChain?.constructor?.distillCoreConcept === "function"
          ? this.agent.thoughtChain.constructor.distillCoreConcept(inquiry.seed)
          : inquiry.seed
      );
      if (coreConcept) {
        const isVerified = evidenceValidated && (status === "PROVEN" || status === "VERIFIED" || status === "TENSION_RESOLVED");
        this.temporalEngine.recordActivation(coreConcept, isVerified ? 0.9 : 0.45);
        this.temporalEngine.stepTemporalDynamics();
      }
    }

    // 6. Only authenticated evidence receipts train epistemic meta-parameters.
    // Unverified internal outcomes remain operational experience, but they are
    // not observations of evidence gain and must not change exploration policy.
    if (evidenceValidated &&
        this.agent?.metaLearner &&
        typeof this.agent.metaLearner.recordEpistemicOutcome === "function") {
      const entropyDelta = evidenceValidated
        ? (status === "PROVEN" || status === "VERIFIED") ? -0.045
          : (status === "REVISED" || status === "TENSION_RESOLVED") ? -0.055
          : (status === "DISPROVEN") ? -0.020 : 0
        : 0;
      this.agent.metaLearner.recordEpistemicOutcome(actualEvidenceGain, entropyDelta, {
        seed: inquiry.seed,
        type: inqType,
        status,
        reportedStatus
      });
    }

    bus.emit("SYS_LOG", {
      type: evidenceValidated ? "WISDOM" : "EXPERIENCE",
      msg: evidenceValidated
        ? `[Validated Learning] ${status} (+${wisdomDelta} wisdom pts, Total: ${this.wisdomScore}). Maturity: ${this.wisdomTitle} (${Math.round(this.epistemicMaturity * 100)}%).`
        : `[Inquiry Recorded] Internal outcome ${reportedStatus} is unverified; experience +1, wisdom unchanged (${this.wisdomScore}).`
    });

    return {
      status,
      reportedStatus,
      evidenceValidated,
      actualEvidenceGain,
      experienceScore: this.experienceScore,
      wisdomScore: this.wisdomScore,
      wisdomDelta
    };
  }

  /**
   * Human-readable title for current epistemic maturity level.
   * @returns {string}
   */
  getMaturityTitle() {
    const m = this.epistemicMaturity;
    if (m < 0.15) return "Level 0: Tabula Rasa (Nascent Inquirer)";
    if (m < 0.35) return "Level 1: Empirical Observer (Foundational)";
    if (m < 0.55) return "Level 2: Structured Deductive Reasoner";
    if (m < 0.75) return "Level 3: Dialectic & Causal Synthesizer";
    if (m < 0.90) return "Level 4: Adaptive World Modeler";
    return "Level 5: Integrated Epistemic Mind";
  }

  /**
   * Global status report on thought selection, wisdom, and verification yields.
   * @returns {object}
   */
  getWisdomStatus() {
    let totalInquiryAttempts = 0;
    let totalValidationSamples = 0;
    let totalVerified = 0;
    for (const stat of this.yieldByType.values()) {
      totalInquiryAttempts += stat.total;
      totalVerified += stat.verified;
      totalValidationSamples += stat.verified + stat.revised + stat.disproven;
    }
    // Report validation yield over authenticated outcome samples only. Unverified
    // attempts remain visible as operational work, not as evidence of failure.
    const globalVerifiedRate = totalValidationSamples > 0
      ? (totalVerified / totalValidationSamples)
      : 0.5;

    return {
      epistemicMaturity: this.epistemicMaturity,
      maturityPct: Math.round(this.epistemicMaturity * 100),
      wisdomScore: this.wisdomScore,
      experienceScore: this.experienceScore,
      validatedEvidenceCount: this.validatedEvidenceCount,
      totalInquiryAttempts,
      totalValidationSamples,
      wisdomTitle: this.wisdomTitle,
      hasUsefulWork: this.hasUsefulWork,
      consecutiveQuiescentSteps: this.consecutiveQuiescentSteps,
      globalVerifiedRate: Number(globalVerifiedRate.toFixed(3)),
      visitedSignaturesCount: this.visitedSignatures.length,
      historyCount: this.inquiryHistory.length
    };
  }

  /**
   * Records a visited cognitive signature and updates the decaying 256-bit orthogonal
   * attractor repulsion bitmask (bits reaching cumulative saturation >= 1.5 trigger repulsion).
   * @param {string} seed
   * @param {SDR|null} [sdr]
   * @param {string} [inqType]
   */
  recordVisitedSignature(seed, sdr = null, inqType = "FRONTIER_EXPLORATION") {
    const visitedSDR = sdr ? sdr.clone() : SDR.simHash(seed || "");
    this.visitedSignatures.push({
      seed: seed || "",
      type: inqType,
      sdr: visitedSDR,
      timestamp: Date.now()
    });

    if (this.visitedSignatures.length > this.maxVisitedSignatures) {
      const removed = this.visitedSignatures.shift();
      if (removed && removed.sdr) {
        try { SDR.release(removed.sdr); } catch (e) {}
      }
    }

    if (this._attractorBitCounts && this.attractorBitmask && visitedSDR?.b) {
      for (let w = 0; w < 8; w++) {
        const word = visitedSDR.b[w] >>> 0;
        let outWord = 0;
        const base = w << 5;
        for (let bit = 0; bit < 32; bit++) {
          const idx = base + bit;
          const decayed = this._attractorBitCounts[idx] * 0.85;
          const next = ((word >>> bit) & 1) ? decayed + 1.0 : decayed;
          this._attractorBitCounts[idx] = next;
          if (next >= 1.5) outWord |= (1 << bit);
        }
        this.attractorBitmask.b[w] = outWord >>> 0;
      }
    }
  }

  destroy() {
    for (const item of this.visitedSignatures) {
      if (item && item.sdr) {
        try { SDR.release(item.sdr); } catch (e) {}
      }
    }
    this.visitedSignatures = [];
    if (this.attractorBitmask) {
      try { SDR.release(this.attractorBitmask); } catch (e) {}
      this.attractorBitmask = null;
    }
    this._attractorBitCounts = null;
    this.inquiryHistory = [];
    this.yieldByType.clear();
    this._graphScanSource = null;
    this._graphScanIterator = null;
    this.agent = null;
  }
}
