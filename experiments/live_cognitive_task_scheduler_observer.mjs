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
    affectUpdates: [],
    metricRefreshes: [],
    driveTransitions: [],
    taskActionRuns: [],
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
    totalAffectUpdates: 0,
    totalMetricRefreshes: 0,
    totalDriveTransitions: 0,
    totalTaskActionRuns: 0,
    droppedEvents: {
      decisions: 0, metaCycles: 0, taskRuns: 0, taskCompletions: 0,
      affectUpdates: 0, metricRefreshes: 0, driveTransitions: 0, taskActionRuns: 0,
    },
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
  let activeTask = null;
  let lastCompletedTask = null;
  let taskActionSequence = 0;
  const operationalDriveController = app.operationalDriveController || null;
  const readOperationalDrives = controller => ({
    curiosity: number(typeof controller?.get === "function" ? controller.get("curiosity") : app.curiosity),
    boredom: number(typeof controller?.get === "function" ? controller.get("boredom") : app.boredom),
  });
  const readEmotionalDrives = model => ({
    curiosity: number(model?.curiosity),
    boredom: number(model?.boredom),
    stress: number(model?.stress),
  });
  const taskContext = () => {
    if (activeTask) {
      return {
        phase: "ACTIVE_TASK_ACTION",
        taskActionId: activeTask.id,
        taskType: activeTask.type,
        decisionId: activeTask.decisionId,
      };
    }
    if (lastCompletedTask) {
      return {
        phase: "LAST_COMPLETED_TASK_ACTION",
        taskActionId: lastCompletedTask.id,
        taskType: lastCompletedTask.type,
        decisionId: lastCompletedTask.decisionId,
        ageMs: number(Math.max(0, now() - lastCompletedTask.completedAt)),
      };
    }
    return null;
  };
  const safeTaskOutcome = value => {
    if (value === null || value === undefined) return { kind: value === null ? "null" : "undefined" };
    if (typeof value !== "object") return { kind: typeof value };
    return {
      kind: "object",
      executed: value.executed === true,
      deferred: value.deferred === true,
      homeostatic: value.homeostatic === true,
      hasProducedOutput: value.hasProducedOutput === true,
      tool: typeof value.tool === "string" ? safe(value.tool, 80) : null,
      reason: typeof value.reason === "string" ? safe(value.reason, 100) : null,
    };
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
  const emotions = app.emotions || app.emotionalModel || null;
  const metaprocess = app.metaprocess || null;
  const schedulerMetaReasoningTask = Array.isArray(app.scheduler?.tasks)
    ? app.scheduler.tasks.find(task => task && task.name === "metaReasoning" && typeof task.executeFn === "function")
    : null;
  const metaSourceStack = [];
  let latestNoveltyRefresh = null;
  let latestGraphNoveltyRefreshAt = null;
  let latestContextNoveltyRefreshAt = null;
  const activeMetaSource = () => metaSourceStack.length
    ? metaSourceStack[metaSourceStack.length - 1]
    : "OTHER_META_REASONING";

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
    cognitionTick: typeof cognition.tick === "function",
    scheduledMetaReasoning: Boolean(schedulerMetaReasoningTask),
    affectiveModelUpdate: Boolean(emotions && typeof emotions.update === "function"),
    metaprocessMetrics: Boolean(metaprocess && typeof metaprocess.evaluateMetrics === "function"),
    operationalDriveApply: Boolean(operationalDriveController && typeof operationalDriveController.apply === "function"),
    syncAffectiveSnapshot: Boolean(operationalDriveController && typeof operationalDriveController.syncAffectiveSnapshot === "function"),
    taskActionWrapper: false,
  };

  if (trace.hookAvailability.operationalDriveApply) {
    const originalApply = operationalDriveController.apply;
    operationalDriveController.apply = function(reason, ...args) {
      const startedAt = now();
      const operationalBefore = readOperationalDrives(this);
      const emotionalBefore = readEmotionalDrives(emotions);
      let result;
      let thrown = null;
      try {
        result = originalApply.call(this, reason, ...args);
        return result;
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        try {
          const endedAt = now();
          trace.totalDriveTransitions++;
          push("driveTransitions", {
            id: trace.totalDriveTransitions,
            t: Math.round(endedAt - (capture.startedAt || 0)),
            kind: "OPERATIONAL_DRIVE_APPLY",
            reason: safe(reason, 120),
            requestedValue: Number.isFinite(args[0]) ? number(args[0]) : null,
            operationalBefore,
            operationalAfter: readOperationalDrives(this),
            emotionalBefore,
            emotionalAfter: readEmotionalDrives(emotions),
            taskContext: taskContext(),
            durationMs: number(endedAt - startedAt),
            threw: Boolean(thrown),
            error: thrown ? safe(thrown.message || thrown, 240) : null,
          });
        } catch (error) { recordError(error); }
      }
    };
  }

  if (trace.hookAvailability.syncAffectiveSnapshot) {
    const originalSyncAffectiveSnapshot = operationalDriveController.syncAffectiveSnapshot;
    operationalDriveController.syncAffectiveSnapshot = function(snapshot, ...args) {
      const startedAt = now();
      const operationalBefore = readOperationalDrives(this);
      const emotionalBefore = readEmotionalDrives(emotions);
      let result;
      let thrown = null;
      try {
        result = originalSyncAffectiveSnapshot.call(this, snapshot, ...args);
        return result;
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        try {
          const endedAt = now();
          trace.totalDriveTransitions++;
          push("driveTransitions", {
            id: trace.totalDriveTransitions,
            t: Math.round(endedAt - (capture.startedAt || 0)),
            kind: "AFFECTIVE_SNAPSHOT_SYNC",
            requestedSnapshot: {
              curiosity: number(snapshot?.curiosity),
              boredom: number(snapshot?.boredom),
            },
            operationalBefore,
            operationalAfter: readOperationalDrives(this),
            emotionalBefore,
            emotionalAfter: readEmotionalDrives(emotions),
            taskContext: taskContext(),
            durationMs: number(endedAt - startedAt),
            threw: Boolean(thrown),
            error: thrown ? safe(thrown.message || thrown, 240) : null,
          });
        } catch (error) { recordError(error); }
      }
    };
  }

  // Attribute the two production paths that can invoke metaReasoning():
  // the metabolic CognitionManager.tick() heartbeat and the scheduled task.
  if (trace.hookAvailability.cognitionTick) {
    const originalTick = cognition.tick;
    cognition.tick = function(...args) {
      metaSourceStack.push("COGNITION_MANAGER_TICK");
      try {
        return originalTick.apply(this, args);
      } finally {
        metaSourceStack.pop();
      }
    };
  }

  if (trace.hookAvailability.scheduledMetaReasoning) {
    const originalScheduledMetaReasoning = schedulerMetaReasoningTask.executeFn;
    schedulerMetaReasoningTask.executeFn = function(...args) {
      metaSourceStack.push("SCHEDULED_META_REASONING_TASK");
      try {
        return originalScheduledMetaReasoning.apply(this, args);
      } finally {
        metaSourceStack.pop();
      }
    };
  }

  if (trace.hookAvailability.metaprocessMetrics) {
    const originalEvaluateMetrics = metaprocess.evaluateMetrics;
    metaprocess.evaluateMetrics = function(options = {}, ...args) {
      const startedAt = now();
      const nextTick = ((Number(this._metricTick) || 0) + 1);
      const phase = nextTick % 4;
      const graphVersionBefore = Number.isFinite(app.graph?.version) ? app.graph.version : null;
      const lastGraphVersionBefore = Number.isFinite(this._lastGraphVersion) ? this._lastGraphVersion : null;
      const nodeCountBefore = Number.isSafeInteger(app.graph?.nodes?.size) ? app.graph.nodes.size : null;
      const lastNodeCountBefore = Number.isSafeInteger(this.lastNodeCount) ? this.lastNodeCount : null;
      const noveltyBefore = number(this.metrics?.novelty);
      const contextBaselineReady = Boolean(this._prevCtxSDR?.b && app.ctxSDR?.b);
      const expectsContextNoveltyRefresh = phase === 0 && contextBaselineReady;
      const contextBaselinePrimedExpected = phase === 0 && !contextBaselineReady && Boolean(app.ctxSDR?.b);
      const expectsGraphNoveltyRefresh = phase === 2 &&
        graphVersionBefore !== null && lastGraphVersionBefore !== graphVersionBefore;

      let result;
      let thrown = null;
      try {
        result = originalEvaluateMetrics.call(this, options, ...args);
        return result;
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        try {
          const endedAt = now();
          const actualPhase = Number.isFinite(this._metricTick) ? this._metricTick % 4 : phase;
          const graphVersionAfter = Number.isFinite(app.graph?.version) ? app.graph.version : null;
          const nodeCountAfter = Number.isSafeInteger(app.graph?.nodes?.size) ? app.graph.nodes.size : null;
          const contextNoveltyUpdated = !thrown && expectsContextNoveltyRefresh;
          const contextBaselinePrimed = !thrown && contextBaselinePrimedExpected && Boolean(this._prevCtxSDR?.b);
          const graphNoveltyUpdated = !thrown && expectsGraphNoveltyRefresh;
          if (contextNoveltyUpdated) latestContextNoveltyRefreshAt = endedAt;
          if (graphNoveltyUpdated) latestGraphNoveltyRefreshAt = endedAt;
          if (contextNoveltyUpdated || graphNoveltyUpdated) {
            latestNoveltyRefresh = {
              at: endedAt,
              kind: contextNoveltyUpdated && graphNoveltyUpdated
                ? "CONTEXT_AND_GRAPH"
                : (contextNoveltyUpdated ? "CONTEXT_SDR_DELTA" : "GRAPH_NODE_DELTA"),
            };
          }
          trace.totalMetricRefreshes++;
          push("metricRefreshes", {
            id: trace.totalMetricRefreshes,
            t: Math.round(endedAt - (capture.startedAt || 0)),
            durationMs: number(endedAt - startedAt),
            refreshOnly: options?.refreshOnly === true,
            metricTick: Number.isFinite(this._metricTick) ? this._metricTick : null,
            phase: actualPhase,
            graphVersionBefore,
            graphVersionAfter,
            lastGraphVersionBefore,
            lastGraphVersionAfter: Number.isFinite(this._lastGraphVersion) ? this._lastGraphVersion : null,
            nodeCountBefore,
            nodeCountAfter,
            activeNodeCount: Number.isSafeInteger(app.graph?.activeNodeSet?.size) ? app.graph.activeNodeSet.size : null,
            newNodeCountBeforeRefresh: nodeCountBefore !== null && lastNodeCountBefore !== null
              ? nodeCountBefore - lastNodeCountBefore
              : null,
            noveltyBefore,
            noveltyAfter: number(this.metrics?.novelty),
            contextBaselineReadyBefore: contextBaselineReady,
            contextBaselinePrimedExpected: contextBaselinePrimedExpected,
            contextBaselinePrimed,
            contextNoveltyRefreshExpected: expectsContextNoveltyRefresh,
            graphNoveltyRefreshExpected: expectsGraphNoveltyRefresh,
            contextNoveltyUpdated,
            graphNoveltyUpdated,
            threw: Boolean(thrown),
            error: thrown ? safe(thrown.message || thrown, 240) : null,
          });
        } catch (error) { recordError(error); }
      }
    };
  }

  if (trace.hookAvailability.affectiveModelUpdate) {
    const originalAffectiveUpdate = emotions.update;
    emotions.update = function(input = {}, ...args) {
      const startedAt = now();
      const updateTimeBefore = Number.isFinite(this.lastTime) ? this.lastTime : null;
      const modelBefore = {
        curiosity: number(this.curiosity),
        boredom: number(this.boredom),
        stress: number(this.stress),
        coherence: number(this.coherence),
        lastTime: updateTimeBefore,
      };
      const operationalBefore = {
        curiosity: number(app.curiosity),
        boredom: number(app.boredom),
      };
      const cycle = activeCycle();
      let result;
      let thrown = null;
      try {
        result = originalAffectiveUpdate.call(this, input, ...args);
        return result;
      } catch (error) {
        thrown = error;
        throw error;
      } finally {
        try {
          const endedAt = now();
          trace.totalAffectUpdates++;
          const metric = metaprocess?.metrics || null;
          push("affectUpdates", {
            id: trace.totalAffectUpdates,
            t: Math.round(endedAt - (capture.startedAt || 0)),
            source: cycle?.source || activeMetaSource(),
            metaCycleId: cycle?.id || null,
            elapsedSincePreviousUpdateMs: updateTimeBefore === null
              ? null
              : Math.max(0, Date.now() - updateTimeBefore),
            input: {
              novelty: number(input?.novelty),
              predictionError: number(input?.predictionError),
              vmStress: number(input?.vmStress),
              coherence: number(input?.coherence),
              success: number(input?.success),
              energy: number(input?.energy),
            },
            metricSnapshot: {
              novelty: number(metric?.novelty),
              surprise: number(metric?.surprise),
              coherence: number(metric?.coherence),
              metricTick: Number.isFinite(metaprocess?._metricTick) ? metaprocess._metricTick : null,
              metricPhase: Number.isFinite(metaprocess?._metricTick) ? metaprocess._metricTick % 4 : null,
              noveltyRefreshKind: latestNoveltyRefresh?.kind || null,
              noveltyAgeMs: latestNoveltyRefresh
                ? Math.max(0, Number((endedAt - latestNoveltyRefresh.at).toFixed(2)))
                : null,
              graphNoveltyAgeMs: latestGraphNoveltyRefreshAt === null
                ? null
                : Math.max(0, Number((endedAt - latestGraphNoveltyRefreshAt).toFixed(2))),
              contextNoveltyAgeMs: latestContextNoveltyRefreshAt === null
                ? null
                : Math.max(0, Number((endedAt - latestContextNoveltyRefreshAt).toFixed(2))),
            },
            graph: {
              nodeCount: Number.isSafeInteger(app.graph?.nodes?.size) ? app.graph.nodes.size : null,
              activeNodeCount: Number.isSafeInteger(app.graph?.activeNodeSet?.size) ? app.graph.activeNodeSet.size : null,
              version: Number.isFinite(app.graph?.version) ? app.graph.version : null,
            },
            modelBefore,
            modelAfter: {
              curiosity: number(this.curiosity),
              boredom: number(this.boredom),
              stress: number(this.stress),
              coherence: number(this.coherence),
              lastTime: Number.isFinite(this.lastTime) ? this.lastTime : null,
            },
            operationalBefore,
            operationalAfter: {
              curiosity: number(app.curiosity),
              boredom: number(app.boredom),
            },
            taskContext: taskContext(),
            durationMs: number(endedAt - startedAt),
            threw: Boolean(thrown),
            error: thrown ? safe(thrown.message || thrown, 240) : null,
          });
        } catch (error) { recordError(error); }
      }
    };
  }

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
      const associatedDecisionId = decisionSequence + 1;
      for (const task of Array.isArray(tasks) ? tasks : []) {
        if (!task || typeof task.action !== "function" || task.action.__loOperationalDriveObserved === true) continue;
        const originalAction = task.action;
        const taskType = safe(task.type, 100);
        const wrappedAction = function(...taskArgs) {
          const previousTask = activeTask;
          const taskActionId = ++taskActionSequence;
          const actionStartedAt = now();
          const operationalBefore = readOperationalDrives(operationalDriveController);
          const emotionalBefore = readEmotionalDrives(emotions);
          const transitionStart = trace.totalDriveTransitions + 1;
          const context = {
            id: taskActionId,
            type: taskType,
            decisionId: associatedDecisionId,
            startedAt: actionStartedAt,
          };
          activeTask = context;
          const finish = (value, error) => {
            try {
              const completedAt = now();
              trace.totalTaskActionRuns++;
              lastCompletedTask = {
                id: taskActionId,
                type: taskType,
                decisionId: associatedDecisionId,
                completedAt,
              };
              push("taskActionRuns", {
                id: trace.totalTaskActionRuns,
                taskActionId,
                decisionId: associatedDecisionId,
                taskType,
                startedAt: Math.round(actionStartedAt - (capture.startedAt || 0)),
                completedAt: Math.round(completedAt - (capture.startedAt || 0)),
                durationMs: number(completedAt - actionStartedAt),
                driveTransitionStartId: transitionStart,
                driveTransitionEndId: trace.totalDriveTransitions,
                driveTransitionCount: Math.max(0, trace.totalDriveTransitions - transitionStart + 1),
                operationalBefore,
                operationalAfter: readOperationalDrives(operationalDriveController),
                emotionalBefore,
                emotionalAfter: readEmotionalDrives(emotions),
                outcome: safeTaskOutcome(value),
                threw: Boolean(error),
                error: error ? safe(error.message || error, 240) : null,
              });
            } catch (captureError) { recordError(captureError); }
          };
          let result;
          try {
            result = originalAction.apply(this, taskArgs);
          } catch (error) {
            finish(null, error);
            activeTask = previousTask;
            throw error;
          }
          if (result && typeof result.then === "function") {
            return Promise.resolve(result).then(
              value => { finish(value, null); return value; },
              error => { finish(null, error); throw error; },
            ).finally(() => { activeTask = previousTask; });
          }
          finish(result, null);
          activeTask = previousTask;
          return result;
        };
        Object.defineProperty(wrappedAction, "__loOperationalDriveObserved", { value: true });
        task.action = wrappedAction;
        trace.hookAvailability.taskActionWrapper = true;
      }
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
      const affectUpdateCountAtEntry = trace.totalAffectUpdates;
      const executing = this._isExecutingTask === true;
      const lastExecution = Number.isFinite(this._lastTaskExecutionTime) ? this._lastTaskExecutionTime : 0;
      const cooldownRemainingMs = 2500 - (startedAt - lastExecution);
      const predictedGate = executing
        ? "IN_FLIGHT_TASK"
        : (cooldownRemainingMs > 0 ? "EXECUTION_COOLDOWN" : null);
      const cycle = {
        id: ++trace.totalMetaCycles,
        t: Math.round(startedAt - (capture.startedAt || 0)),
        source: activeMetaSource(),
        affectUpdateCountAtEntry,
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
          cycle.affectUpdateCount = trace.totalAffectUpdates - affectUpdateCountAtEntry;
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
