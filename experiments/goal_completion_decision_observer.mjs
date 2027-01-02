/**
 * Shadow-only observer for GoalManager.completeGoal() decisions.
 *
 * It records the completion state immediately before the original method runs,
 * calls the original method with identical arguments/this, and records the
 * outcome. It never blocks, approves, rejects, or changes a completion.
 */
export function installGoalCompletionDecisionObserver(options = {}) {
  const agent = window.Octopus;
  const manager = agent?.metaprocess?.goalManager || agent?.goalManager;
  const maxRecords = Math.max(100, Math.min(20_000, Number(options.maxRecords) || 10_000));
  if (!agent || !manager || typeof manager.completeGoal !== "function") {
    return { installed: false, reason: "goal-manager-or-complete-method-unavailable" };
  }
  if (window.__goalCompletionDecisionAudit?.installed === true) {
    return { installed: true, alreadyInstalled: true };
  }

  const original = manager.completeGoal;
  const ownDescriptor = Object.getOwnPropertyDescriptor(manager, "completeGoal");
  const audit = {
    installed: false,
    reason: null,
    maxRecords,
    overflow: 0,
    records: [],
    originalWasOwnProperty: Boolean(ownDescriptor),
  };

  const safeGoal = (goal) => {
    if (!goal || typeof goal !== "object") return null;
    const subGoals = Array.isArray(goal.subGoals) ? goal.subGoals : [];
    const activeSubGoals = subGoals.filter(id =>
      Array.isArray(manager.goals) && manager.goals.some(item => item?.id === id)
    );
    return {
      id: typeof goal.id === "string" ? goal.id.slice(0, 128) : null,
      description: String(goal.desc || goal.text || "").slice(0, 300),
      priority: Number.isFinite(goal.priority) ? goal.priority : null,
      lastProgressVal: Number.isFinite(goal.lastProgressVal) ? goal.lastProgressVal : null,
      attempts: Number.isSafeInteger(goal.attempts) ? goal.attempts : null,
      actionHistoryLength: Array.isArray(goal.actionHistory) ? goal.actionHistory.length : null,
      subGoalCount: subGoals.length,
      activeSubGoalCount: activeSubGoals.length,
      requiredPostconditionsPresent:
        Array.isArray(goal.requiredPostconditions) && goal.requiredPostconditions.length > 0,
      completionSpecPresent: Boolean(goal.completionSpec),
      postconditionsPresent: Array.isArray(goal.postconditions) && goal.postconditions.length > 0,
      proofReceiptPresent: Boolean(goal.completionProof || goal.proofReceipt),
    };
  };

  const wrapped = async function(...args) {
    const events = window.__productionCognitiveAudit?.events || [];
    const lastActionEvent = [...events].reverse().find(event =>
      event?.type === "ACT" && /\[Action Stream\] Executing:/i.test(String(event.msg || ""))
    ) || null;
    const lastObservationEvent = [...events].reverse().find(event =>
      event?.type === "OBS" && /\[Action Result /i.test(String(event.msg || ""))
    ) || null;
    const actionText = String(lastActionEvent?.msg || "");
    const toolMatch = actionText.match(/Executing:\s*([A-Za-z0-9_]+)\((.*?)\)\s+for goal:\s*"([^"]*)"/s);
    const allGoals = Array.isArray(this.goals) ? this.goals : [];
    const target = args[0];
    const matchedGoal = allGoals.find(goal =>
      (target && typeof target === "object" && typeof target.id === "string" && goal?.id === target.id) ||
      (target && typeof target === "object" && target === goal?.sdr) ||
      (typeof target === "string" && (goal?.id === target || goal?.desc === target))
    ) || this.getCurrentGoal?.() || null;
    const queue = Array.isArray(this.taskQueue) ? this.taskQueue : null;
    let hasTasks = null;
    try {
      hasTasks = typeof this.hasTasks === "function" ? Boolean(this.hasTasks()) : (queue ? queue.length > 0 : null);
    } catch {
      hasTasks = null;
    }
    const beforeCoherence = Number.isFinite(agent.coherence) ? agent.coherence : null;
    const record = {
      t: Number.isFinite(performance.now()) ? Number(performance.now().toFixed(2)) : null,
      callIndex: audit.records.length + audit.overflow,
      callerStack: String(new Error().stack || "").split("\n").slice(2, 12).join("\n").slice(0, 3000),
      targetArgument: typeof target === "string"
        ? target.slice(0, 180)
        : target && typeof target === "object"
          ? { id: typeof target.id === "string" ? target.id : null, isGoalSdr: allGoals.some(goal => target === goal?.sdr) }
          : target ?? null,
      forceCompleteCurrent: args[1] === true,
      matchedGoal: safeGoal(matchedGoal),
      taskQueueLength: queue ? queue.length : null,
      hasTasks,
      progressThresholdMet: Number.isFinite(matchedGoal?.lastProgressVal)
        ? matchedGoal.lastProgressVal >= 0.85
        : null,
      emptyQueueCompletionBranch: hasTasks === false,
      actionContext: {
        tool: toolMatch?.[1] || null,
        args: toolMatch?.[2]?.slice(0, 500) || null,
        actionGoalDescription: toolMatch?.[3]?.slice(0, 300) || null,
        latestActionEvent: actionText.slice(0, 800),
        latestObservationEvent: String(lastObservationEvent?.msg || "").slice(0, 2400),
      },
      proofContext: {
        agentGatePresent: Boolean(agent.goalCompletionProofGate),
        managerGatePresent: Boolean(this.completionProofGate || this.goalCompletionProofGate),
        registeredGoalSpecPresent: Boolean(
          matchedGoal?.completionSpec ||
          matchedGoal?.requiredPostconditions?.length ||
          matchedGoal?.postconditions?.length
        ),
        proofReceiptPresent: Boolean(matchedGoal?.completionProof || matchedGoal?.proofReceipt),
      },
      coherenceBefore: beforeCoherence,
      coherenceAfter: null,
      goalStillActiveAfter: null,
      originalReturn: null,
      thrown: null,
    };

    try {
      const result = await original.apply(this, args);
      record.originalReturn = result === undefined ? "undefined" : result === null ? "null" : String(result).slice(0, 180);
      record.coherenceAfter = Number.isFinite(agent.coherence) ? agent.coherence : null;
      record.coherenceDelta = Number.isFinite(record.coherenceBefore) && Number.isFinite(record.coherenceAfter)
        ? Number((record.coherenceAfter - record.coherenceBefore).toFixed(6))
        : null;
      record.goalStillActiveAfter = record.matchedGoal?.id
        ? this.goals.some(goal => goal?.id === record.matchedGoal.id)
        : null;
      return result;
    } catch (error) {
      record.thrown = String(error?.message || error).slice(0, 500);
      record.coherenceAfter = Number.isFinite(agent.coherence) ? agent.coherence : null;
      throw error;
    } finally {
      if (audit.records.length < maxRecords) {
        audit.records.push(record);
      } else {
        audit.overflow += 1;
      }
    }
  };

  try {
    manager.completeGoal = wrapped;
    if (manager.completeGoal !== wrapped) {
      audit.reason = "goal-completion-method-assignment-did-not-stick";
      return { installed: false, reason: audit.reason };
    }
    audit.installed = true;
    window.__goalCompletionDecisionAudit = audit;
    return {
      installed: true,
      maxRecords,
      originalWasOwnProperty: audit.originalWasOwnProperty,
    };
  } catch (error) {
    audit.reason = String(error?.message || error).slice(0, 240);
    window.__goalCompletionDecisionAudit = audit;
    return { installed: false, reason: audit.reason };
  }
}
