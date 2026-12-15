import { RNG, Sys } from "../core/utils.js";
import { VM } from "../core/VM.js";
import { UI } from "../UI.js";
import { processManager, ProcessState, ProcessSubsystem } from "../core/ProcessManager.js";

/**
 * Computer Science Method: Hierarchical Multi-Level Feedback Queue (MLFQ) Cognitive Scheduler.
 * 
 * Implements Corbató CTSS / OSTEP 3-Tier Priority Queueing for Cognitive Processes:
 * Level 0 (L0 Interactive/Reflex): High-priority, short quantum (12ms), interactive cognition.
 * Level 1 (L1 Epistemic/Deliberation): Medium quantum (35ms), causal discovery & active inference.
 * Level 2 (L2 Background/Maintenance): Long quantum (90ms), batch clustering, LSH rebuild, sleep.
 * 
 * Rules:
 * - Rule 1 (Strict Level Priority): Tasks in Level N execute before Level N+1.
 * - Rule 2 (Urgency Aging within Level): Starvation-free selection within each queue level.
 * - Rule 3 (Time Allotment & Demotion): Tasks consuming their quantum allotment demote (L0 -> L1 -> L2).
 * - Rule 4 (Fast-Yield & I/O Promotion): Swiftly completing tasks are promoted back to higher queues.
 * - Rule 5 (Periodic Global Priority Boost): Every 25s, all tasks are boosted to prevent starvation.
 * - Real-Time PCB Integration: Every task is bound to a live Process Control Block in ProcessManager.
 */
export const MLFQ_LEVELS = Object.freeze({
  L0_INTERACTIVE: 0,
  L1_DELIBERATION: 1,
  L2_BACKGROUND: 2,
});

export const MLFQ_CONFIG = Object.freeze({
  [MLFQ_LEVELS.L0_INTERACTIVE]: {
    name: "L0-Interactive",
    baseQuantumMs: 12,
    allotmentMs: 25,
    intervalMultiplier: 1.0,
    nice: -5,
  },
  [MLFQ_LEVELS.L1_DELIBERATION]: {
    name: "L1-Deliberation",
    baseQuantumMs: 35,
    allotmentMs: 70,
    intervalMultiplier: 1.25,
    nice: 0,
  },
  [MLFQ_LEVELS.L2_BACKGROUND]: {
    name: "L2-Background",
    baseQuantumMs: 90,
    allotmentMs: Infinity,
    intervalMultiplier: 1.8,
    nice: 5,
  },
});

export class AutonomousScheduler {
  constructor(agent) {
    this.agent = agent;
    this.tasks = [];
    this.totalExecuted = 0;
    this.totalExecutionTimeMs = 0;
    this.lastPriorityBoost = performance.now();
    this.boostIntervalMs = 25000; // 25 seconds
    this.totalBoosts = 0;
    this.totalDemotions = 0;
    this.totalPromotions = 0;
    this.executionCounter = 0;
  }

  /**
   * Determine initial MLFQ queue level based on task category and base priority.
   */
  _inferInitialLevel(category, priority) {
    if (priority >= 1.25 || category === "cognition" || category === "ui") {
      return MLFQ_LEVELS.L0_INTERACTIVE;
    }
    if (priority < 0.8 || category === "maintenance" || category === "evolution") {
      return MLFQ_LEVELS.L2_BACKGROUND;
    }
    return MLFQ_LEVELS.L1_DELIBERATION;
  }

  /**
   * Register a background cognitive task
   * @param {string} name Task name
   * @param {number} intervalMs Target interval in milliseconds
   * @param {function} executeFn The async function to execute
   * @param {function|Object} options Condition function or options object
   */
  registerTask(name, intervalMs, executeFn, options = null) {
    let conditionFn = null;
    let priority = 1.0;
    let category = "general"; // "cognition", "maintenance", "epistemic", "ui", "evolution"
    let maxBudgetMs = 25;
    let maxTimeoutMs = null;

    if (typeof options === "function") {
      conditionFn = options;
    } else if (options && typeof options === "object") {
      conditionFn = options.conditionFn || null;
      priority = options.priority !== undefined ? options.priority : 1.0;
      category = options.category || "general";
      maxBudgetMs = options.maxBudgetMs || 25;
      maxTimeoutMs = options.maxTimeoutMs || null;
    }

    const initialLevel = this._inferInitialLevel(category, priority);
    const existingIdx = this.tasks.findIndex((t) => t.name === name);

    // Re-registration updates the existing task instead of creating an orphan PCB.
    let pcb = null;
    if (existingIdx >= 0) {
      const existing = this.tasks[existingIdx];
      pcb = existing.pcb || null;
      if (pcb && !existing.activeExecution && pcb.state === ProcessState.TASK_KILLED) {
        pcb.resetCancellation();
        pcb.state = ProcessState.TASK_READY;
        pcb.detail = "Re-registered";
      }
    } else if (typeof processManager !== "undefined") {
      pcb = processManager.registerPcb({
        name: `SchedTask:${name}`,
        subsystem: category === "cognition" ? ProcessSubsystem.AUTONOMY : category === "epistemic" ? ProcessSubsystem.REASONING : category === "maintenance" ? ProcessSubsystem.MEMORY : ProcessSubsystem.KERNEL,
        nice: MLFQ_CONFIG[initialLevel].nice,
        quantumMs: MLFQ_CONFIG[initialLevel].baseQuantumMs,
        maxBudgetMs: maxBudgetMs * 10,
        mlfqLevel: initialLevel,
      });
    }

    const taskObj = {
      name,
      baseIntervalMs: intervalMs,
      executeFn,
      conditionFn,
      priority,
      category,
      maxBudgetMs,
      maxTimeoutMs,
      initialLevel,
      mlfqLevel: initialLevel,
      timeSpentAtLevel: 0,
      fastStreak: 0,
      demotions: 0,
      promotions: 0,
      pid: pcb ? pcb.pid : null,
      pcb,
      disabled: false,
      lastRun: performance.now() - RNG.next() * intervalMs, // Stagger initial starts
      urgency: 0,
      backoff: 0,
      runCount: 0,
      errorCount: 0,
      avgDurationMs: 0,
      activeExecution: existingIdx >= 0 ? this.tasks[existingIdx].activeExecution || null : null,
    };

    if (existingIdx >= 0) {
      Object.assign(this.tasks[existingIdx], taskObj);
    } else {
      this.tasks.push(taskObj);
    }
  }

  /**
   * Alias method for task registration matching register(name, category, intervalMs, executeFn, conditionFn, budget)
   */
  register(name, categoryOrInterval, intervalOrFn, executeFnOrCond, condFnOrBudget, budgetMs) {
    if (typeof categoryOrInterval === "string" && typeof intervalOrFn === "number") {
      return this.registerTask(name, intervalOrFn, executeFnOrCond, {
        category: categoryOrInterval,
        conditionFn: condFnOrBudget,
        maxBudgetMs: budgetMs
      });
    }
    return this.registerTask(name, categoryOrInterval, intervalOrFn, executeFnOrCond);
  }

  /**
   * Unregister a task by name
   */
  unregisterTask(name) {
    const task = this.tasks.find((t) => t.name === name);
    if (task?.activeExecution) {
      const execution = task.activeExecution;
      const reason = "Task unregistered";
      execution.cancelRequested = true;
      execution.controller.abort(reason);
      if (task.pid && typeof processManager !== "undefined") {
        processManager.updatePcb(task.pid, {
          state: ProcessState.TASK_CANCELLING,
          detail: `Cancellation requested: ${reason}`,
        });
      }
      execution.promise.then(
        () => {
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_KILLED,
              detail: `Cancelled after settlement: ${reason}`,
            });
          }
        },
        () => {
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_KILLED,
              detail: `Cancelled after settlement: ${reason}`,
            });
          }
        }
      );
    } else if (task?.pid && typeof processManager !== "undefined") {
      processManager.kill(task.pid, "Task unregistered");
    }
    this.tasks = this.tasks.filter((t) => t.name !== name);
  }

  /**
   * Rule 5: Periodic Global Priority Boost to prevent starvation.
   */
  boostAllTasks(reason = "PERIODIC_ANTI_STARVATION") {
    for (const task of this.tasks) {
      task.mlfqLevel = task.initialLevel;
      task.timeSpentAtLevel = 0;
      task.fastStreak = 0;
      task.backoff = Math.max(0, task.backoff - 0.2);
      if (task.pid && typeof processManager !== "undefined") {
        processManager.updatePcb(task.pid, {
          mlfqLevel: task.mlfqLevel,
          nice: MLFQ_CONFIG[task.mlfqLevel].nice,
          detail: `MLFQ Boosted (${reason})`,
        });
      }
    }
    this.lastPriorityBoost = performance.now();
    this.totalBoosts++;
  }

  /**
   * Determine cognitive mode multiplier for task intervals based on agent state
   */
  _getCategoryMultiplier(category) {
    const state = this.agent?.state || "ONLINE";
    const curiosity = this.agent?.curiosity || 0.5;
    const boredom = this.agent?.boredom || 0.0;
    const isReasoning = state === "REASONING";
    const isExploring = state === "EXPLORING";
    const isIdle =
      !isReasoning &&
      !isExploring &&
      (this.agent?.metaprocess?.goalManager?.taskQueue?.length === 0 || false);

    switch (category) {
      case "cognition":
        if (isReasoning) return 0.6; // Accelerate cognition during reasoning
        if (isExploring) return 0.8;
        if (isIdle) return 1.2;
        return 1.0;

      case "epistemic":
        if (curiosity > 0.7 || boredom > 0.6) return 0.5; // Accelerate knowledge gathering
        if (isReasoning) return 1.5; // De-prioritize during deep active reasoning
        return 1.0;

      case "maintenance":
        if (isReasoning) return 2.5; // Defer heavy maintenance during reasoning
        if (isIdle) return 0.7; // Take advantage of idle cycles
        return 1.0;

      case "ui":
        if (isReasoning) return 1.8; // Reduce UI render pressure during heavy reasoning
        return 1.0;

      case "evolution":
        if (isIdle) return 0.8;
        if (isReasoning) return 2.0;
        return 1.0;

      default:
        return 1.0;
    }
  }

  async orchestrate() {
    const now = performance.now();
    const stress = (typeof VM !== "undefined" && VM.stress) || 0;

    // Check Rule 5: Periodic Global Priority Boost
    if (now - this.lastPriorityBoost >= this.boostIntervalMs) {
      this.boostAllTasks("PERIODIC_BOOST");
    }

    // Dynamic execution budget per orchestration tick (e.g. 4ms - 15ms)
    const tickBudgetMs = Math.max(4, Math.floor((1.0 - stress) * 14));
    const tickStart = performance.now();

    // 1. Calculate Urgency with MLFQ Level Scaling, Category Multipliers, and Priority Aging
    for (const task of this.tasks) {
      // A timed-out Promise still owns the task until it truly settles.
      if (task.disabled || task.pcb?.state === ProcessState.TASK_KILLED) {
        task.disabled = true;
        task.urgency = 0;
        continue;
      }
      if (task.activeExecution) {
        task.urgency = 0;
        continue;
      }
      if (task.conditionFn) {
        try {
          if (!task.conditionFn()) {
            task.urgency = 0;
            continue;
          }
        } catch {
          task.urgency = 0;
          continue;
        }
      }

      const elapsed = now - task.lastRun;
      const catMultiplier = this._getCategoryMultiplier(task.category);
      const levelMultiplier = MLFQ_CONFIG[task.mlfqLevel].intervalMultiplier;
      const stressMultiplier = 1.0 + stress * 1.5;
      const effectiveInterval =
        task.baseIntervalMs *
        catMultiplier *
        levelMultiplier *
        stressMultiplier *
        (1.0 + task.backoff);

      const baseUrgency = elapsed / Math.max(10, effectiveInterval);

      // Priority Aging within level to eliminate starvation
      const overdueRatio = Math.max(0, (elapsed - effectiveInterval) / effectiveInterval);
      task.urgency = (baseUrgency + overdueRatio * 0.4) * task.priority;
    }

    // 2. Multi-Level Queue Selection (Rule 1 & Rule 2)
    // First partition tasks into L0, L1, L2 queues
    const l0Tasks = this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L0_INTERACTIVE && t.urgency >= 1.0);
    const l1Tasks = this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L1_DELIBERATION && t.urgency >= 1.0);
    const l2Tasks = this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L2_BACKGROUND && t.urgency >= 1.0);

    const candidateTasks = [];
    const MAX_TASKS_PER_TICK = stress > 0.4 ? 1 : 2;

    if (l0Tasks.length > 0) {
      const topL0 = Sys.findTopK(l0Tasks, MAX_TASKS_PER_TICK, (t) => t.urgency);
      candidateTasks.push(...topL0);
    }
    if (candidateTasks.length < MAX_TASKS_PER_TICK && l1Tasks.length > 0) {
      const remaining = MAX_TASKS_PER_TICK - candidateTasks.length;
      const topL1 = Sys.findTopK(l1Tasks, remaining, (t) => t.urgency);
      candidateTasks.push(...topL1);
    }
    if (candidateTasks.length < MAX_TASKS_PER_TICK && l2Tasks.length > 0) {
      const remaining = MAX_TASKS_PER_TICK - candidateTasks.length;
      const topL2 = Sys.findTopK(l2Tasks, remaining, (t) => t.urgency);
      candidateTasks.push(...topL2);
    }

    if (candidateTasks.length === 0) return;

    let executedInTick = 0;

    for (const task of candidateTasks) {
      if (executedInTick >= MAX_TASKS_PER_TICK) break;
      if (performance.now() - tickStart >= tickBudgetMs) break;

      const tStart = performance.now();
      const currentLevelCfg = MLFQ_CONFIG[task.mlfqLevel];

      // Update PCB state to RUNNING and reuse its cancellation controller.
      const runningPcb = task.pid && typeof processManager !== "undefined"
        ? processManager.updatePcb(task.pid, {
            state: ProcessState.TASK_RUNNING,
            burstStartTime: Date.now(),
            mlfqLevel: task.mlfqLevel,
            detail: `Running in MLFQ [${currentLevelCfg.name}]`,
          })
        : null;

      let execution = null;
      let executionPromise = null;
      let taskTimer = null;
      try {
        // Each attempt owns one AbortController and one Promise identity.
        // Timeout requests cooperative cancellation but does not release the task
        // for retry until the original Promise has actually settled.
        const maxTaskTimeoutMs = task.maxTimeoutMs || (task.category === "cognition" ? 30000 : Math.max(5000, Math.min(60000, task.maxBudgetMs * 200)));
        const controller = runningPcb?.abortController || new AbortController();
        execution = {
          id: ++this.executionCounter,
          controller,
          startedAt: tStart,
          timeoutMs: maxTaskTimeoutMs,
          timedOut: false,
          cancelRequested: false,
          settled: false,
        };
        task.activeExecution = execution;
        executionPromise = Promise.resolve().then(() => task.executeFn(controller.signal));
        execution.promise = executionPromise;

        const timeoutPromise = new Promise((_, reject) => {
          taskTimer = setTimeout(() => {
            execution.timedOut = true;
            execution.timedOutAt = performance.now();
            const reason = `Scheduler task [${task.name}] timed out after ${maxTaskTimeoutMs}ms`;
            controller.abort(reason);
            reject(new Error(reason));
          }, maxTaskTimeoutMs);
        });
        timeoutPromise.catch(() => {});

        await Promise.race([executionPromise, timeoutPromise]);
        execution.settled = true;
        if (task.activeExecution === execution) task.activeExecution = null;

        if (
          execution.cancelRequested ||
          (execution.controller.signal?.aborted && !execution.timedOut) ||
          !this.tasks.includes(task)
        ) {
          if (execution.controller.signal?.aborted && !execution.timedOut && this.tasks.includes(task)) {
            task.disabled = true;
          }
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_KILLED,
              detail: "Cancelled after execution settlement; result not credited.",
            });
          }
          continue;
        }

        const duration = performance.now() - tStart;

        task.lastRun = performance.now();
        task.runCount++;
        task.avgDurationMs =
          task.avgDurationMs === 0
            ? duration
            : task.avgDurationMs * 0.8 + duration * 0.2;

        this.totalExecuted++;
        this.totalExecutionTimeMs += duration;

        // Rule 3: Quantum Accounting & Demotion
        task.timeSpentAtLevel += duration;
        if (task.mlfqLevel < MLFQ_LEVELS.L2_BACKGROUND && task.timeSpentAtLevel >= currentLevelCfg.allotmentMs) {
          task.mlfqLevel++;
          task.demotions++;
          this.totalDemotions++;
          task.timeSpentAtLevel = 0;
          task.fastStreak = 0;
        }
        // Rule 4: Fast-Yield & I/O Promotion
        else if (duration < currentLevelCfg.baseQuantumMs * 0.35) {
          task.fastStreak++;
          if (task.fastStreak >= 3 && task.mlfqLevel > task.initialLevel) {
            task.mlfqLevel--;
            task.promotions++;
            this.totalPromotions++;
            task.fastStreak = 0;
            task.timeSpentAtLevel = 0;
          }
        } else {
          task.fastStreak = Math.max(0, task.fastStreak - 1);
        }

        // Adaptive Backoff
        if (duration > task.maxBudgetMs) {
          task.backoff = Math.min(2.0, task.backoff + 0.25);
        } else if (task.backoff > 0) {
          task.backoff = Math.max(0, task.backoff - 0.05);
        }

        // Update PCB state to READY
        if (task.pid && typeof processManager !== "undefined") {
          processManager.updatePcb(task.pid, {
            state: ProcessState.TASK_READY,
            mlfqLevel: task.mlfqLevel,
            nice: MLFQ_CONFIG[task.mlfqLevel].nice,
            cpuTimeMs: Number((task.avgDurationMs * task.runCount).toFixed(1)),
            sliceCpuTimeMs: Number(duration.toFixed(1)),
            detail: `MLFQ ${currentLevelCfg.name} | Avg ${task.avgDurationMs.toFixed(1)}ms | Runs: ${task.runCount}`,
          });
        }

        executedInTick++;
      } catch (e) {
        task.lastRun = performance.now();
        task.errorCount++;
        task.backoff = Math.min(3.0, task.backoff + 0.5);

        if (
          (execution?.cancelRequested || execution?.controller.signal?.aborted) &&
          !execution?.timedOut
        ) {
          if (task.activeExecution === execution) task.activeExecution = null;
          task.disabled = this.tasks.includes(task);
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_KILLED,
              error: String(e),
              detail: "Cancelled after execution settlement; result not credited.",
            });
          }
        } else if (execution?.timedOut && executionPromise) {
          // Keep the execution attached to the task. Repeated orchestration
          // ticks skip it until this exact Promise settles, even if it ignores
          // the AbortSignal.
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_CANCELLING,
              error: String(e),
              detail: `Timed out; awaiting original execution settlement (${execution.id})`,
            });
          }
          // Make the watchdog transition visible in the actual cognitive terminal.
          // The task remains in-flight; this is not a completed cancellation.
          if (typeof UI.log === "function") {
            UI.log("WARN", `Scheduler task [${task.name}] timed out after ${execution.timeoutMs}ms; original execution remains in-flight (${execution.id}).`);
          }
          executionPromise.then(
            () => this._settleTimedOutExecution(task, execution, null),
            (lateError) => this._settleTimedOutExecution(task, execution, lateError)
          );
        } else {
          if (task.activeExecution === execution) task.activeExecution = null;
          console.error(`AutonomousScheduler: Error in task [${task.name}]`, e);
          if (task.pid && typeof processManager !== "undefined") {
            processManager.updatePcb(task.pid, {
              state: ProcessState.TASK_READY,
              error: String(e),
              detail: `Error: ${e.message || String(e)}`,
            });
          }
        }
      } finally {
        if (taskTimer) clearTimeout(taskTimer);
      }
    }

    if (executedInTick > 0 && this.agent?.governor && typeof this.agent.governor.recordYield === "function") {
      this.agent.governor.recordYield("SCHEDULER_COOP");
    }
  }

  _settleTimedOutExecution(task, execution, lateError = null) {
    if (task.activeExecution !== execution) return;
    execution.settled = true;
    execution.settledAt = performance.now();
    execution.lateError = lateError ? String(lateError?.message || lateError) : null;
    task.activeExecution = null;

    // Surface late settlement in the live cognitive feed without crediting its result.
    if (this.tasks.includes(task) && typeof UI.log === "function") {
      const outcome = lateError ? "rejected" : "settled";
      UI.log("SYS", `Scheduler task [${task.name}] execution #${execution.id} ${outcome} after timeout; result not credited.`);
    }

    // Late settlement is not retroactively credited as a successful scheduled run.
    if (this.tasks.includes(task) && task.pid && typeof processManager !== "undefined") {
      processManager.updatePcb(task.pid, {
        state: ProcessState.TASK_READY,
        ...(lateError ? { error: execution.lateError } : {}),
        detail: lateError
          ? `Timed-out execution ${execution.id} settled late with an error; retry remains eligible.`
          : `Timed-out execution ${execution.id} settled late; result was not credited.`,
      });
    }
  }

  /**
   * Telemetry metrics for metaprocess auditing & self-reflection
   */
  getMetrics() {
    return {
      taskCount: this.tasks.length,
      totalExecuted: this.totalExecuted,
      totalExecutionTimeMs: Number(this.totalExecutionTimeMs.toFixed(1)),
      mlfq: {
        totalBoosts: this.totalBoosts,
        totalDemotions: this.totalDemotions,
        totalPromotions: this.totalPromotions,
        l0Count: this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L0_INTERACTIVE).length,
        l1Count: this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L1_DELIBERATION).length,
        l2Count: this.tasks.filter((t) => t.mlfqLevel === MLFQ_LEVELS.L2_BACKGROUND).length,
      },
      tasks: this.tasks.map((t) => ({
        name: t.name,
        category: t.category,
        mlfqLevel: t.mlfqLevel,
        mlfqLevelName: MLFQ_CONFIG[t.mlfqLevel].name,
        urgency: Number(t.urgency.toFixed(2)),
        runCount: t.runCount,
        inFlight: Boolean(t.activeExecution),
        executionId: t.activeExecution?.id ?? null,
        avgDurationMs: Number(t.avgDurationMs.toFixed(1)),
        backoff: Number(t.backoff.toFixed(2)),
        demotions: t.demotions,
        promotions: t.promotions,
      })),
    };
  }

  getMLFQMetrics() {
    return this.getMetrics().mlfq;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    for (const task of this.tasks) {
      const execution = task.activeExecution;
      if (!execution) continue;
      const reason = "Scheduler destroyed";
      execution.cancelRequested = true;
      execution.controller.abort(reason);
      if (task.pid && typeof processManager !== "undefined") {
        processManager.updatePcb(task.pid, {
          state: ProcessState.TASK_CANCELLING,
          detail: `Cancellation requested: ${reason}`,
        });
      }
      execution.promise.then(
        () => processManager.updatePcb(task.pid, { state: ProcessState.TASK_KILLED, detail: `Cancelled after settlement: ${reason}` }),
        () => processManager.updatePcb(task.pid, { state: ProcessState.TASK_KILLED, detail: `Cancelled after settlement: ${reason}` })
      );
    }
    this.tasks = [];
    this.agent = null;
  }
}

