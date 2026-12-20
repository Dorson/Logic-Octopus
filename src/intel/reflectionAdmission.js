/**
 * Admission checks for graph-derived internal reflection candidates.
 *
 * A candidate is relevant only when it resonates with the live dialogue
 * context or an active explicit user task BEFORE it changes working memory.
 * workingMemory.contextSDR is intentionally not an admission anchor because
 * it may already contain the candidate's earlier influence.
 */
export const MIN_INTERNAL_REFLECTION_CONTEXT_SIMILARITY = 0.25;

function isUsableSdr(sdr, popcount) {
  if (!sdr?.b || typeof sdr.b.length !== "number" || sdr.b.length === 0) {
    return false;
  }
  if (typeof popcount === "function") {
    try {
      return popcount(sdr.b) >= 8;
    } catch {
      return false;
    }
  }
  return true;
}

function defaultNominalValidator(value) {
  const clean = String(value ?? "").trim();
  if (clean.length < 2) return false;
  if (/^\d+(?:\.\d+)?$/.test(clean)) return false;
  if (/^[A-Za-z]$/.test(clean)) return false;
  if (/_/.test(clean)) return false;
  return true;
}

/**
 * Score an analogy against only pre-injection anchors.
 *
 * @param {object} options
 * @param {string} options.insight
 * @param {string} options.sourceLabel
 * @param {string} options.targetLabel
 * @param {object} options.insightSDR Candidate semantic representation.
 * @param {object} options.agent Active cognitive agent.
 * @param {(value: string) => boolean} [options.isValidNominalConcept]
 * @param {(bits: Uint32Array) => number} [options.popcount]
 * @param {number} [options.minimumSimilarity]
 * @returns {{
 *   admitted: boolean,
 *   reason: string|null,
 *   minimumSimilarity: number,
 *   preInjectionBest: number|null,
 *   anchorCount: number,
 *   liveContextSimilarity: number|null,
 *   explicitGoalSimilarities: Array<{description:string, similarity:number|null}>
 * }}
 */
export function assessInternalReflectionCandidate({
  insight,
  sourceLabel,
  targetLabel,
  insightSDR,
  agent,
  isValidNominalConcept = defaultNominalValidator,
  popcount = null,
  minimumSimilarity = MIN_INTERNAL_REFLECTION_CONTEXT_SIMILARITY,
} = {}) {
  const source = String(sourceLabel ?? "").trim();
  const target = String(targetLabel ?? "").trim();
  const candidateText = String(insight ?? "").trim();
  const validate = typeof isValidNominalConcept === "function"
    ? isValidNominalConcept
    : defaultNominalValidator;

  let sourceValid = false;
  let targetValid = false;
  try {
    sourceValid = validate(source) === true;
    targetValid = validate(target) === true;
  } catch {
    sourceValid = false;
    targetValid = false;
  }

  const anchors = [];
  const seen = new Set();
  const addAnchor = (sdr, kind, description = "") => {
    if (!isUsableSdr(sdr, popcount) || seen.has(sdr)) return;
    seen.add(sdr);
    anchors.push({ sdr, kind, description: String(description).slice(0, 220) });
  };

  // The live context is the primary pre-injection anchor.
  addAnchor(agent?.ctxSDR, "live_context", "Live dialogue context");

  // Only active explicit user-task goals are eligible additional anchors.
  const goalManager = agent?.metaprocess?.goalManager || agent?.goalManager;
  const explicitTaskGoals = (goalManager?.goals || [])
    .filter(goal =>
      goal &&
      !goal.suspended &&
      (goal.isExplicitUserTask === true || Boolean(goal.userTaskTicket)) &&
      goal.sdr?.b
    )
    .sort((left, right) => (right.priority || 0) - (left.priority || 0));

  for (const goal of explicitTaskGoals.slice(0, 5)) {
    addAnchor(goal.sdr, "explicit_user_task", goal.desc || "Active explicit user task");
  }

  const scoredAnchors = [];
  if (insightSDR && typeof insightSDR.cosine === "function") {
    for (const anchor of anchors) {
      let similarity = null;
      try {
        const score = insightSDR.cosine(anchor.sdr);
        similarity = Number.isFinite(score) ? score : null;
      } catch {
        similarity = null;
      }
      scoredAnchors.push({ ...anchor, similarity });
    }
  }

  const finiteScores = scoredAnchors
    .map(anchor => anchor.similarity)
    .filter(Number.isFinite);
  const preInjectionBest = finiteScores.length
    ? Math.max(...finiteScores)
    : null;
  const liveContextSimilarity = scoredAnchors.find(
    anchor => anchor.kind === "live_context"
  )?.similarity ?? null;
  const explicitGoalSimilarities = scoredAnchors
    .filter(anchor => anchor.kind === "explicit_user_task")
    .map(anchor => ({
      description: anchor.description,
      similarity: anchor.similarity,
    }));

  let reason = null;
  if (!candidateText) reason = "empty_insight";
  else if (!sourceValid) reason = "invalid_source_concept";
  else if (!targetValid) reason = "invalid_target_concept";
  else if (anchors.length === 0 || preInjectionBest === null) {
    reason = "no_preinjection_anchor";
  } else if (preInjectionBest < minimumSimilarity) {
    reason = "below_minimum_context_similarity";
  }

  return {
    admitted: reason === null,
    reason,
    minimumSimilarity,
    preInjectionBest,
    anchorCount: anchors.length,
    liveContextSimilarity,
    explicitGoalSimilarities,
  };
}


/**
 * Apply an already-computed reflection admission decision.
 *
 * The production MemoryOrchestrator and controlled regression tests use this
 * same effect path. A rejected candidate cannot mutate working memory or add
 * an actionable goal. An admitted candidate may shift the supplied context
 * and request a goal only after the admission decision has passed.
 */
export function applyInternalReflectionAdmission({
  decision,
  contextSDR = null,
  insightSDR = null,
  shiftContext = null,
  goalManager = null,
  goalDescription = "",
  goalPriority = 0.55,
  goalDrive = "internal_reflection",
} = {}) {
  const result = {
    admitted: decision?.admitted === true,
    contextShiftAttempted: false,
    goalInsertionAttempted: false,
    duplicateGoal: false,
  };
  if (!result.admitted) return result;

  if (
    contextSDR?.b &&
    insightSDR?.b &&
    typeof shiftContext === "function"
  ) {
    shiftContext(contextSDR, insightSDR);
    result.contextShiftAttempted = true;
  }

  if (
    goalManager &&
    typeof goalManager.addGoal === "function" &&
    typeof goalDescription === "string" &&
    goalDescription.trim()
  ) {
    const goals = Array.isArray(goalManager.goals) ? goalManager.goals : [];
    if (goals.some(goal => goal?.desc === goalDescription)) {
      result.duplicateGoal = true;
    } else {
      goalManager.addGoal(
        goalDescription,
        goalPriority,
        null,
        null,
        null,
        goalDrive
      );
      result.goalInsertionAttempted = true;
    }
  }

  return result;
}
