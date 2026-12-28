/**
 * Read-only observer for CognitionManager task scheduling and Actor-Critic attribution.
 * This function is serializable by Playwright page.evaluate(); it captures no SDRs,
 * action arguments, RNG draws, or additional cognition/tool executions.
 */
export function installLiveCognitiveTaskSchedulerObserver(config = {}) {
  const root = typeof window !== "undefined" ? window : null;
  const app = root && root.Octopus;
  const capture = root && root.__liveCognitiveOutputTest;
  const cognition = app && app.cognition;
  if (!app || !capture || !cognition) {
    return { installed: false, reason: "APP_CAPTURE_OR_COGNITION_UNAVAILABLE" };
  }

  const policy = capture.cognitivePolicy || (capture.cognitivePolicy = {});
  if (root.__liveCognitiveTaskSchedulerObserverInstalled) {
    const previous = policy.schedulerTrace;
    return { installed: Boolean(previous && previous.installed), alreadyInstalled: true };
  }

  const maxEvents = Math.max(1, Math.min(5000, Number(config.maxEvents) || 1500));
  const maxTasks = Math.max(1, Math.min(32, Number(config.maxTasksPerDecision) || 16));
  const maxGoals = Math.max(1, Math.min(32, Number(config.maxGoalsPerDecision) || 16));
  const trace = {
    installed: false,
    limits: { maxEvents, maxTasksPerDecision: maxTasks, maxGoalsPerDecision: maxGoals },
    decisions: [],
    metaCycles: [],
    taskRuns: [],
    taskCompletions: [],
    hookAvailability: {},
    gateSkipCounts: {
      IN_FLIGHT_TASK: 0,
      EXECUTION_COOLDOWN: 0,
      OTHER_NO_POLICY_EVALUATION: 0,
    },
    totalMetaCycles: 0,
    totalPolicyDecisions: 0,
    totalTaskRuns: 0,
    totalTaskCompletions: 0,
    droppedEvents: { decisions: 0, metaCycles: 0, taskRuns: 0, taskCompletions: 0 },
    instrumentationErrors: [],
  };
  policy.schedulerTrace = trace;

  const safe = (value, limit = 180) => String(value == null ? "" : value)
    .replace(/\u0000/g, "").slice(0, limit);
  const number = value => Number.isFinite(value) ? Number(Number(value).toFixed(5)) : null;
  const now = () => {
    try { return performance.now(); } catch { return 0; }
  };
  const push = (key, item) => {
    if (trace[key].length >= maxEvents) {
      trace.droppedEvents[key]++;
      return false;
    }
    trace[key].push(item);
    return true;
  };
  const recordError = error => {
    if (trace.instrumentationErrors.length < 20) {
      trace.instrumentationErrors.push(safe(error && error.message || error, 300));
    }
  };
  const compactGoal = goal => {
    if (!goal) return null;
    return {
      id: safe(goal.id, 100),
      description: safe(goal.desc || goal.text, 180),
      priority: number(goal.priority),
      drive: safe(goal.drive, 80),
      explicitUserTask: goal.isExplicitUserTask === true,
      suspended: goal.suspended === true,
      dependsOn: goal.dependsOn == null ? null : safe(goal.dependsOn, 100),
      attempts: Number.isFinite(goal.attempts) ? goal.attempts : null,
      created: Number.isFinite(goal.created) ? goal.created : null,
      lastProgressVal: number(goal.lastProgressVal),
      lastProgressTime: Number.isFinite(goal.lastProgressTime) ? goal.lastProgressTime : null,
      delegated: Boolean(goal.delegatorId || goal.reqId || /^\[DELEGATED to /i.test(String(goal.desc || ""))),
      commitment: safe(goal.commitment, 60),
    };
  };
  const goalState = () => {
    const manager = app.goalManager || null;
    const goals = manager && Array.isArray(manager.goals) ? manager.goals : [];
    const ids = new Set(goals.map(goal => goal && goal.id).filter(Boolean));
    const suspended = goals.filter(goal => goal && goal.suspended === true);
    const dependencyBlocked = goals.filter(goal =>
      goal && goal.suspended !== true && goal.dependsOn && ids.has(goal.dependsOn)
    );
    const ready = goals.filter(goal =>
      goal && goal.suspended !== true && (!goal.dependsOn || !ids.has(goal.dependsOn))
    );
    return {
      managerAvailable: Boolean(manager),
      totalStoredGoalCount: goals.length,
      readyGoalCount: ready.length,
      suspendedGoalCount: suspended.length,
      dependencyBlockedGoalCount: dependencyBlocked.length,
      fallbackMayBeUsed: goals.length > 0 && ready.length === 0,
      explicitUserTaskGoalCount: goals.filter(goal => goal && goal.isExplicitUserTask === true && !goal.suspended).length,
      goals: goals.slice(0, maxGoals).map(compactGoal),
      omittedGoalCount: Math.max(0, goals.length - maxGoals),
    };
  };
  const currentCycleStack = [];
  let decisionSequence = 0;
  let taskRunSequence = 0;
  let taskCompletionSequence = 0;
  const activeCycle = () => currentCycleStack.length
    ? currentCycleStack[currentCycleStack.length - 1]
    : null;

  const goalManager = app.goalManager || null;
  const rl = cognition.rl || null;
  const metrics = cognition.metrics || null;

  trace.hookAvailability = {
    cognition: true,
    metaReasoning: typeof cognition.metaReasoning === "function",
    evaluatePolicy: Boolean(rl && typeof rl.evaluatePolicy === "function"),
    goalManager: Boolean(goalManager),
    currentGoal: Boolean(goalManager && typeof goalManager.getCurrentGoal === "function"),
    executeCognitiveTask: typeof cognition._executeCognitiveTask === "function",
    completeCognitiveTask: typeof cognition._completeCognitiveTask === "function",
    performanceHistory: Boolean(metrics && metrics.taskPerformance instanceof Map),
    actorProbabilities: Boolean(rl && rl._probs && typeof rl._probs.length === "number"),
    actorEntropy: Boolean(rl && Number.isFinite(rl.lastEntropy)),
  };

  if (trace.hookAvailability.currentGoal) {
    const originalGetCurrentGoal = goalManager.getCurrentGoal;
    goalManager.getCurrentGoal = function(...args) {
      const result = originalGetCurrentGoal.apply(this, args);
      try {
        const cycle = activeCycle();
        if (cycle) {
          if (cycle.goalSelections.length < 8) {
            cycle.goalSelections.push(compactGoal(result));
          } else {
            cycle.goalReadOverflow++;
          }
        }
      } catch (error) { recordError(error); }
      return result;
    };
  }

  const decomposeHeuristic = (taskType, state, agent, currentGoal, syntaxReady) => {
    const s = state || {};
    const finite = value => Number.isFinite(value);
    const c = s.curiosity;
    const b = s.boredom;
    const stress = s.stress;
    const entropy = s.entropy;
    const energy = s.energy;
    const coherence = agent && agent.coherence;
    if (![c, b, stress, entropy, energy].every(finite)) {
      return { available: false, reason: "NON_FINITE_SCHEDULER_STATE", components: {}, total: null };
    }
    let components = {};
    let total = null;
    switch (taskType) {
      case "GOAL_EXECUTION":
        components = {
          curiosityDrive: c * 1.5,
          inverseBoredomDrive: (1 - b) * 0.5,
          baseActionDrive: 1.2,
        };
        if (currentGoal) {
          const priority = finite(currentGoal.priority) ? currentGoal.priority : 0.5;
          components.goalPriority = priority * 2.5;
          components.energyAvailabilityBonus = energy > 0.3 ? 0.5 : 0;
          components.stressHomeostasisBonus = (1 - stress) * 0.4;
        } else if (currentGoal === null) {
          components.goalPriority = 0;
          components.energyAvailabilityBonus = 0;
          components.stressHomeostasisBonus = 0;
        } else {
          return { available: false, reason: "CURRENT_GOAL_NOT_OBSERVED", components: {}, total: null };
        }
        total = Object.values(components).reduce((sum, value) => sum + value, 0);
        break;
      case "SLEEP":
        components = {
          energyNeed: (1 - energy) * 2,
          entropyRelief: entropy > 0.85 ? 0.5 : 0,
        };
        total = components.energyNeed + components.entropyRelief;
        break;
      case "MEDITATE":
        components = entropy > 0.85 || stress > 0.85
          ? { entropyRelief: entropy * 1.5, stressRelief: stress * 0.5 }
          : { inactiveFloor: 0.1 };
        total = Object.values(components).reduce((sum, value) => sum + value, 0);
        break;
      case "LEARN_SYNTAX": {
        if (syntaxReady == null) {
          return { available: false, reason: "SYNTAX_READINESS_NOT_OBSERVED", components: {}, total: null };
        }
        const readinessFactor = syntaxReady ? 1 : 0.1;
        components = {
          boredomDrive: b * 1.5 * readinessFactor,
          curiosityDrive: c * readinessFactor,
          stressPenalty: -stress * readinessFactor,
          readinessFactor,
        };
        total = components.boredomDrive + components.curiosityDrive + components.stressPenalty;
        break;
      }
      case "EXPLORE_AUTONOMIC":
        components = {
          boredomDrive: b * 1.2,
          curiosityDrive: c * 0.5,
          lowEnergyDrive: (1 - energy) * 0.3,
        };
        total = components.boredomDrive + components.curiosityDrive + components.lowEnergyDrive;
        break;
      case "WEAVE":
        if (!finite(coherence)) {
          return { available: false, reason: "COHERENCE_NOT_OBSERVED", components: {}, total: null };
        }
        components = stress > 0.85 && coherence < 0.3
          ? { stressDrive: stress * 1.3, lowCoherenceDrive: (1 - coherence) * 0.7 }
          : { inactiveFloor: 0.1 };
        total = Object.values(components).reduce((sum, value) => sum + value, 0);
        break;
      case "REASON_PONDER":
        components = {
          curiosityDrive: c * 0.6,
          energyAvailabilityBonus: energy > 0.5 ? 0.2 : 0,
        };
        total = components.curiosityDrive + components.energyAvailabilityBonus;
        break;
      case "ACTIVE_INFERENCE":
        if (!finite(s.coherence)) {
          return { available: false, reason: "COHERENCE_NOT_OBSERVED", components: {}, total: null };
        }
        components = {
          curiosityDrive: c * 1.4,
          entropyDrive: entropy * 0.9,
          lowCoherenceDrive: (1 - s.coherence) * 0.5,
        };
        total = components.curiosityDrive + components.entropyDrive + components.lowCoherenceDrive;
        break;
      case "OCTET_PATH_SPHERE":
        components = {
          curiosityDrive: c * 1.6,
          entropyDrive: entropy * 0.8,
          energyAvailabilityBonus: energy > 0.4 ? 0.3 : 0,
        };
        total = components.curiosityDrive + components.entropyDrive + components.energyAvailabilityBonus;
        break;
      default:
        return { available: false, reason: "UNKNOWN_TASK_FORMULA", components: {}, total: null };
    }
    return { available: true, reason: null, components, total };
  };

  if (trace.hookAvailability.evaluatePolicy) {
    const originalEvaluatePolicy = rl.evaluatePolicy;
    rl.evaluatePolicy = function(state, tasks, ...args) {
      const startedAt = now();
      const cycle = activeCycle();
      const goalForGoalExecution = cycle && cycle.goalSelections.length
        ? cycle.goalSelections[0]
        : (!goalManager ? null : undefined);
      const goalStateBefore = goalState();
      const taskInputs = (Array.isArray(tasks) ? tasks : []).slice(0, maxTasks).map(task => {
        let performance = null;
        let multiplier = 1;
        try {
          const item = metrics && metrics.taskPerformance instanceof Map
            ? metrics.taskPerformance.get(task && task.type)
            : null;
          if (item && Number.isFinite(item.avgROI)) {
            performance = { avgROI: number(item.avgROI), count: Number.isFinite(item.count) ? item.count : null };
            multiplier = Math.sqrt(item.avgROI + 0.5);
          }
        } catch (error) { recordError(error); }
        const scoreBeforeLearning = task && Number.isFinite(task.score) ? task.score : null;
        const rawHeuristicScore = Number.isFinite(scoreBeforeLearning) && Number.isFinite(multiplier) && multiplier > 0
          ? scoreBeforeLearning / multiplier
          : null;
        const syntaxFlywheel = app.syntaxFlywheel || null;
        let syntaxReady = null;
        if (!syntaxFlywheel || !syntaxFlywheel._lastCycleTime) {
          syntaxReady = true;
        } else {
          const elapsedSinceSyntaxCycle = startedAt - syntaxFlywheel._lastCycleTime;
          // The production score is computed a few instructions before this observer
          // runs. Mark the 15ms boundary as unmodelled rather than misclassifying a
          // legitimate readiness transition as a score-reconstruction defect.
          syntaxReady = Math.abs(elapsedSinceSyntaxCycle - 3000) <= 15
            ? null
            : elapsedSinceSyntaxCycle >= 3000;
        }
        const formula = decomposeHeuristic(
          task && task.type, state, app,
          task && task.type === "GOAL_EXECUTION" ? goalForGoalExecution : null,
          syntaxReady,
        );
        const reconstructedScore = formula.available && Number.isFinite(multiplier)
          ? formula.total * multiplier
          : null;
        return {
          type: safe(task && task.type, 100),
          heuristicScoreAfterHistory: number(scoreBeforeLearning),
          rawHeuristicScoreAfterDividingHistory: number(rawHeuristicScore),
          performance,
          performanceMultiplier: number(multiplier),
          formulaModelled: formula.available,
          formulaModelledReason: formula.reason,
          heuristicComponents: formula.components,
          reconstructedHeuristicScore: number(reconstructedScore),
          reconstructionResidual: Number.isFinite(scoreBeforeLearning) && Number.isFinite(reconstructedScore)
            ? number(scoreBeforeLearning - reconstructedScore)
            : null,
          syntaxReadinessMarginMs: task && task.type === "LEARN_SYNTAX" && app.syntaxFlywheel && app.syntaxFlywheel._lastCycleTime
            ? number((startedAt - app.syntaxFlywheel._lastCycleTime) - 3000)
            : null,
        };
      });

      let selected;
      try {
        selected = originalEvaluatePolicy.call(this, state, tasks, ...args);
      } catch (error) {
        recordError(error);
        throw error;
      }

      try {
        decisionSequence++;
        trace.totalPolicyDecisions++;
        const count = Math.min(Array.isArray(tasks) ? tasks.length : 0, maxTasks);
        const probabilityRows = [];
        let probabilitySum = 0;
        for (let i = 0; i < count; i++) {
          const task = tasks[i];
          const input = taskInputs[i] || {};
          const probability = rl._probs && Number.isFinite(rl._probs[i]) ? rl._probs[i] : null;
          if (Number.isFinite(probability)) probabilitySum += probability;
          const learnedScore = task && Number.isFinite(task.learnedScore) ? task.learnedScore : null;
          const qValueDerived = Number.isFinite(learnedScore) && Number.isFinite(input.heuristicScoreAfterHistory)
            ? (learnedScore - input.heuristicScoreAfterHistory * 0.4) / 0.6
            : null;
          probabilityRows.push({
            ...input,
            learnedScore: number(learnedScore),
            actorQContributionDerived: number(qValueDerived),
            actionProbability: number(probability),
          });
        }
        const heuristicRanking = probabilityRows
          .filter(item => Number.isFinite(item.heuristicScoreAfterHistory))
          .slice().sort((a, b) => b.heuristicScoreAfterHistory - a.heuristicScoreAfterHistory);
        const learnedRanking = probabilityRows
          .filter(item => Number.isFinite(item.learnedScore))
          .slice().sort((a, b) => b.learnedScore - a.learnedScore);
        const probabilityRanking = probabilityRows
          .filter(item => Number.isFinite(item.actionProbability))
          .slice().sort((a, b) => b.actionProbability - a.actionProbability);
        const rankOf = (ranking, type) => {
          const index = ranking.findIndex(item => item.type === type);
          return index >= 0 ? index + 1 : null;
        };
        const boredom = state && state.boredom;
        const curiosity = state && state.curiosity;
        const stress = state && state.stress;
        const curiosityFactor = (curiosity || 0.5);
        const boredomFactor = (boredom || 0.3) * 0.5;
        const stressFactor = (stress || 0.2);
        const baseTemperature = Number.isFinite(rl.baseTemperature) ? rl.baseTemperature : 0.4;
        const dynamicTemperature = Math.max(0.1, baseTemperature * (1 + curiosityFactor + boredomFactor - 0.6 * stressFactor));
        const entropyFromProbabilities = probabilityRows.reduce((sum, row) => {
          const p = row.actionProbability;
          return Number.isFinite(p) && p > 1e-9 ? sum - p * Math.log(p) : sum;
        }, 0);
        const selectedRow = probabilityRows.find(row => row.type === selected) || null;
        const selectedHeuristicRank = rankOf(heuristicRanking, selected);
        const selectedLearnedRank = rankOf(learnedRanking, selected);
        const selectedProbabilityRank = rankOf(probabilityRanking, selected);
        const goalReads = cycle ? cycle.goalSelections.slice() : [];
        const record = {
          decisionId: decisionSequence,
          metaCycleId: cycle ? cycle.id : null,
          t: Math.round(startedAt - (capture.startedAt || 0)),
          selectedType: safe(selected, 100),
          selectionMechanism: "BOLTZMANN_SOFTMAX_SAMPLE",
          state: {
            curiosity: number(state && state.curiosity),
            boredom: number(state && state.boredom),
            energy: number(state && state.energy),
            stress: number(state && state.stress),
            coherence: number(state && state.coherence),
            entropy: number(state && state.entropy),
            preservation: number(state && state.preservation),
          },
          goalState: goalStateBefore,
          goalSelectionsDuringCycle: goalReads,
          goalReadCount: cycle ? cycle.goalReadOverflow + cycle.goalSelections.length : 0,
          goalExecutionCurrentGoal: goalForGoalExecution,
          candidates: probabilityRows,
          selectedRanks: {
            heuristicScore: selectedHeuristicRank,
            actorCriticLearnedScore: selectedLearnedRank,
            sampledProbability: selectedProbabilityRank,
          },
          selectedProbability: selectedRow ? selectedRow.actionProbability : null,
          probabilitySum: number(probabilitySum),
          actorPolicyEntropy: number(rl.lastEntropy),
          reconstructedPolicyEntropy: number(entropyFromProbabilities),
          temperature: {
            base: number(baseTemperature),
            curiosityFactor,
            boredomFactor,
            stressFactor,
            boredomContributionBeforeStressAndClamp: number(baseTemperature * boredomFactor),
            dynamicTau: number(dynamicTemperature),
          },
          probabilityMassComplete: probabilityRows.length === (Array.isArray(tasks) ? tasks.length : 0) &&
            Math.abs(probabilitySum - 1) <= 0.01,
        };
        push("decisions", record);
        if (cycle) cycle.decisionId = decisionSequence;
      } catch (error) { recordError(error); }
      return selected;
    };
  }

  if (trace.hookAvailability.metaReasoning) {
    const originalMetaReasoning = cognition.metaReasoning;
    cognition.metaReasoning = function(...args) {
      const startedAt = now();
      const beforeDecisionCount = decisionSequence;
      const executing = this._isExecutingTask === true;
      const lastExecution = Number.isFinite(this._lastTaskExecutionTime) ? this._lastTaskExecutionTime : 0;
      const cooldownRemainingMs = 2500 - (startedAt - lastExecution);
      const predictedGate = executing
        ? "IN_FLIGHT_TASK"
        : (cooldownRemainingMs > 0 ? "EXECUTION_COOLDOWN" : null);
      const cycle = {
        id: ++trace.totalMetaCycles,
        t: Math.round(startedAt - (capture.startedAt || 0)),
        executingTaskAtEntry: executing,
        cooldownRemainingMs: number(Math.max(0, cooldownRemainingMs)),
        goalSelections: [],
        goalReadOverflow: 0,
        decisionId: null,
      };
      currentCycleStack.push(cycle);
      let result;
      let thrown = null;
      try {
        result = originalMetaReasoning.apply(this, args);
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        currentCycleStack.pop();
        try {
          const madeDecision = decisionSequence > beforeDecisionCount;
          let skipReason = null;
          if (!madeDecision) {
            skipReason = predictedGate || "OTHER_NO_POLICY_EVALUATION";
            trace.gateSkipCounts[skipReason]++;
          }
          cycle.decisionMade = madeDecision;
          cycle.skipReason = skipReason;
          cycle.durationMs = number(now() - startedAt);
          cycle.threw = Boolean(thrown);
          if (trace.decisions.length && madeDecision) {
            cycle.decisionId = trace.decisions[trace.decisions.length - 1].decisionId;
          }
          push("metaCycles", cycle);
        } catch (error) { recordError(error); }
      }
      return result;
    };
  }

  if (trace.hookAvailability.executeCognitiveTask) {
    const originalExecute = cognition._executeCognitiveTask;
    cognition._executeCognitiveTask = function(task, ...args) {
      try {
        taskRunSequence++;
        trace.totalTaskRuns++;
        push("taskRuns", {
          taskRunId: taskRunSequence,
          t: Math.round(now() - (capture.startedAt || 0)),
          type: safe(task && task.type, 100),
          decisionId: decisionSequence || null,
          heuristicScore: number(task && task.score),
          learnedScore: number(task && task.learnedScore),
          state: {
            curiosity: number(app.curiosity),
            boredom: number(app.boredom),
            energy: number(app.energy),
            stress: number(app.stress),
          },
          goalState: goalState(),
        });
      } catch (error) { recordError(error); }
      return originalExecute.call(this, task, ...args);
    };
  }

  if (trace.hookAvailability.completeCognitiveTask) {
    const originalComplete = cognition._completeCognitiveTask;
    cognition._completeCognitiveTask = function(taskRecord, ...args) {
      const result = originalComplete.call(this, taskRecord, ...args);
      try {
        taskCompletionSequence++;
        trace.totalTaskCompletions++;
        push("taskCompletions", {
          taskCompletionId: taskCompletionSequence,
          t: Math.round(now() - (capture.startedAt || 0)),
          type: safe(taskRecord && taskRecord.type, 100),
          expectedScore: number(taskRecord && taskRecord.expectedScore),
          durationMs: number(taskRecord && taskRecord.startTime != null ? now() - taskRecord.startTime : null),
          actualROI: number(this.roi),
          startNodeCount: Number.isFinite(taskRecord && taskRecord.startNodeCount) ? taskRecord.startNodeCount : null,
          endNodeCount: app.graph && app.graph.nodes ? app.graph.nodes.size : null,
          goalState: goalState(),
        });
      } catch (error) { recordError(error); }
      return result;
    };
  }

  trace.installed = true;
  root.__liveCognitiveTaskSchedulerObserverInstalled = true;
  return { installed: true, hookAvailability: { ...trace.hookAvailability }, limits: trace.limits };
}
