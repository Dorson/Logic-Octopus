import { bus } from "../bus.js";
import { Sys, Bitwise } from "../utils.js";
import { VFS } from "../vfs.js";

/**
 * StateTransitionVerifier
 * 
 * Enforces rigorous state transition verification after each cognitive inference step.
 * Requires the digital entity to produce either:
 * 1. A measurable output (thought, log, dialog, action observation, artifact), or
 * 2. A concrete state change (semantic context shift, graph delta, belief update, goal progress, task enqueue).
 * 
 * If an inference step yields zero measurable output and zero state change, it flags
 * the cycle as 'stuck' and triggers immediate corrective intervention.
 */
export class StateTransitionVerifier {
  /**
   * @param {object} agent AgentCore instance
   * @param {object} [options]
   */
  constructor(agent, options = {}) {
    this.agent = agent;
    this.stuckThreshold = options.stuckThreshold || 2; // Consecutive unproductive steps before intervention
    this.consecutiveStuckSteps = 0;
    this.totalStepsVerified = 0;
    this.totalStuckStepsFlagged = 0;
    this.totalInterventionsTriggered = 0;
    this.outputEventCount = 0;
    
    this.verificationHistory = []; // Ring buffer of last 32 verification events
    this.maxHistory = 32;
    this._lastBreakthroughEnqueueAt = -Infinity;
    this.breakthroughCooldownMs = options.breakthroughCooldownMs || 30_000;

    this._bindOutputTracking();
  }

  /**
   * Tracks all concrete outputs emitted on the system bus.
   */
  _bindOutputTracking() {
    this._unsubLog = bus.on("SYS_LOG", (data) => {
      if (data && (data.type === "ACT" || data.type === "THK" || data.type === "OBS" || data.type === "GOAL" || data.type === "HIV" || data.type === "INTERPLAY")) {
        this.outputEventCount++;
      }
    });

    this._unsubDlg = bus.on("SYS_DLG", (data) => {
      if (data && data.src === "AGENT") {
        this.outputEventCount++;
      }
    });

    this._unsubProc = bus.on("PROC_SPAWNED", () => {
      this.outputEventCount++;
    });
  }

  /**
   * Captures an immutable state snapshot prior to executing an inference step.
   * @param {object} agent
   * @returns {object} Snapshot data structure
   */
  captureSnapshot(agent = this.agent) {
    if (!agent) return null;

    const ctxWords = new Uint32Array(8);
    const ctx = agent.ctxSDR || (agent.workingMemory && agent.workingMemory.contextSDR);
    if (ctx && ctx.b) {
      ctxWords.set(ctx.b);
    }

    let beliefSum = 0;
    const activeSet = agent.graph?.activeNodeSet;
    if (activeSet && agent.graph?.nodes) {
      for (const id of activeSet) {
        const n = agent.graph.nodes.get(id);
        if (n) beliefSum += (n.blf || 0) + (n.act || 0);
      }
    }

    const currentGoal = agent.goalManager?.getCurrentGoal();

    return {
      timestamp: performance.now(),
      ctxWords,
      nodeCount: agent.graph?.nodes?.size || 0,
      activeNodeCount: activeSet?.size || 0,
      beliefSum,
      goalCount: agent.goalManager?.goals?.length || 0,
      goalProgress: currentGoal?.lastProgressVal || 0,
      taskQueueLength: agent.goalManager?.taskQueue?.length || 0,
      vfsFilesCount: VFS.files ? VFS.files.size : 0,
      outputEventCount: this.outputEventCount,
    };
  }

  /**
   * Verifies that the completed inference step resulted in measurable progress or output.
   * Flags stuck cycles and triggers immediate intervention if required.
   * 
   * @param {object} snapshotBefore Snapshot captured via captureSnapshot()
   * @param {string} stepType Description of the inference step (e.g. "Deduction", "Metaprocess:PLAN", "ActiveInference")
   * @param {object} [details] Additional context or metadata
   * @returns {{ verified: boolean, stuck: boolean, consecutiveStuckSteps: number, metrics: object, interventionTriggered: boolean }}
   */
  verifyInferenceStep(snapshotBefore, stepType = "InferenceStep", details = {}) {
    this.totalStepsVerified++;
    const agent = this.agent;
    if (!snapshotBefore || !agent) {
      return { verified: true, stuck: false, consecutiveStuckSteps: 0, metrics: {}, interventionTriggered: false };
    }

    const snapshotAfter = this.captureSnapshot(agent);

    // 1. Semantic Context Delta (Hamming distance)
    let hammingDistance = 0;
    for (let i = 0; i < 8; i++) {
      const diff = (snapshotBefore.ctxWords[i] ^ snapshotAfter.ctxWords[i]) >>> 0;
      hammingDistance += Sys.pc32(diff);
    }

    // 2. Knowledge Graph Delta
    const nodeDelta = Math.abs(snapshotAfter.nodeCount - snapshotBefore.nodeCount);
    const activeNodeDelta = Math.abs(snapshotAfter.activeNodeCount - snapshotBefore.activeNodeCount);
    const beliefDelta = Math.abs(snapshotAfter.beliefSum - snapshotBefore.beliefSum);

    // 3. Goal & Task Delta
    const goalCountDelta = Math.abs(snapshotAfter.goalCount - snapshotBefore.goalCount);
    const goalProgressDelta = Math.abs(snapshotAfter.goalProgress - snapshotBefore.goalProgress);
    const taskDelta = Math.abs(snapshotAfter.taskQueueLength - snapshotBefore.taskQueueLength);

    // 4. Output & VFS Delta
    const outputDelta = snapshotAfter.outputEventCount - snapshotBefore.outputEventCount;
    const vfsDelta = Math.abs(snapshotAfter.vfsFilesCount - snapshotBefore.vfsFilesCount);

    // Determine state changes
    const hasContextShift = hammingDistance > 0;
    const hasGraphChange = nodeDelta > 0 || activeNodeDelta > 0 || beliefDelta > 0.005;
    const hasGoalProgress = goalCountDelta > 0 || goalProgressDelta > 0.005 || taskDelta > 0;
    const hasVFSChange = vfsDelta > 0;
    const hasStateChange = hasContextShift || hasGraphChange || hasGoalProgress || hasVFSChange;
    const hasOutput = outputDelta > 0 || details.hasProducedOutput === true;

    const intentionalRestraint = Boolean(
      details &&
      (details.abstained === true ||
       details.deferred === true ||
       details.homeostatic === true ||
       details.intentionalNoOp === true)
    );
    const isProductive = hasStateChange || hasOutput;
    let interventionTriggered = false;

    const metrics = {
      stepType,
      durationMs: Math.round(snapshotAfter.timestamp - snapshotBefore.timestamp),
      hammingDistance,
      nodeDelta,
      activeNodeDelta,
      beliefDelta: Number(beliefDelta.toFixed(3)),
      goalProgressDelta: Number(goalProgressDelta.toFixed(3)),
      taskDelta,
      outputDelta,
      vfsDelta,
      isProductive,
      intentionalRestraint,
    };

    if (!isProductive && intentionalRestraint) {
      // Honest epistemic abstention, async deferral, or cooldown-bounded homeostasis
      // is expected behavior and must never be penalized as a stuck inference loop.
      this.consecutiveStuckSteps = 0;
    } else if (!isProductive) {
      this.consecutiveStuckSteps++;
      this.totalStuckStepsFlagged++;

      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `[State Verification Warning] Flagged stuck inference cycle in [${stepType}] (Consecutive stuck: ${this.consecutiveStuckSteps}/${this.stuckThreshold}). Zero output and zero state change.`,
      });

      bus.emit("SYS_STUCK_INFERENCE", {
        stepType,
        consecutiveStuckSteps: this.consecutiveStuckSteps,
        metrics,
        details,
      });

      // If threshold reached, trigger immediate intervention!
      if (this.consecutiveStuckSteps >= this.stuckThreshold) {
        this.triggerImmediateIntervention(stepType, metrics);
        interventionTriggered = true;
      }
    } else {
      // Nominal verified step: reset stuck counter
      this.consecutiveStuckSteps = 0;
    }

    const effectiveVerified = isProductive || intentionalRestraint;
    const verificationRecord = {
      stepType,
      verified: effectiveVerified,
      stuck: !effectiveVerified,
      abstained: Boolean(details?.abstained),
      deferred: Boolean(details?.deferred),
      homeostatic: Boolean(details?.homeostatic),
      metrics,
      timestamp: Date.now(),
    };

    this.verificationHistory.push(verificationRecord);
    if (this.verificationHistory.length > this.maxHistory) {
      this.verificationHistory.shift();
    }

    return {
      verified: effectiveVerified,
      stuck: !effectiveVerified,
      abstained: Boolean(details?.abstained),
      deferred: Boolean(details?.deferred),
      homeostatic: Boolean(details?.homeostatic),
      consecutiveStuckSteps: this.consecutiveStuckSteps,
      metrics,
      interventionTriggered,
    };
  }

  /**
   * Executes immediate corrective intervention on flagged stuck cycles.
   * @param {string} stepType
   * @param {object} metrics
   */
  triggerImmediateIntervention(stepType, metrics) {
    this.totalInterventionsTriggered++;
    this.consecutiveStuckSteps = 0; // Reset counter after intervention

    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `[State Verification Intervention] Initiating automatic breakthrough intervention for stuck process [${stepType}].`,
    });

    const agent = this.agent;
    if (!agent) return;

    // 1. Epistemic Perturbation: Rotate / perturb context SDR to escape local attractor basin
    if (agent.ctxSDR) {
      agent.ctxSDR.rotate(7);
      agent.ctxSDR.sparsify();
      agent.shifts = (agent.shifts || 0) + 1;
    }

    // 2. Interrupt Controller Escalation
    if (agent.interruptController && typeof agent.interruptController.handleInterrupt === "function") {
      agent.interruptController.handleInterrupt({
        interruptTriggered: true,
        vector: 2, // IV_STATE_PREEMPTION
        reason: `State Transition Verifier intervention: Stuck inference in [${stepType}]`,
        forcedYield: true,
        suggestedState: "EXPLOIT",
      }).catch(() => {});
    }

    // 3. Proactive Operational Task Injection (throttled & non-stacking when queue already has work)
    if (agent.metaprocess?.goalManager && agent.actionStream) {
      const gm = agent.metaprocess.goalManager;
      const now = Date.now();
      const hasPendingWork = typeof gm.hasTasks === "function" ? gm.hasTasks() : ((gm.taskQueue?.length || 0) > 0);
      const cooldownElapsed = (now - (this._lastBreakthroughEnqueueAt || -Infinity)) >= this.breakthroughCooldownMs;
      if (!hasPendingWork && cooldownElapsed) {
        const proactiveAction = agent.actionStream.proposeNextAction(null, agent.ctxSDR);
        if (proactiveAction && proactiveAction.tool) {
          this._lastBreakthroughEnqueueAt = now;
          if (typeof gm.enqueueTaskPriority === "function") {
            gm.enqueueTaskPriority(
              `[Verification Breakthrough] ${proactiveAction.desc}`,
              proactiveAction.tool,
              proactiveAction.args
            );
          } else {
            gm.enqueueTask(
              `[Verification Breakthrough] ${proactiveAction.desc}`,
              proactiveAction.tool,
              proactiveAction.args
            );
          }
        }
      }
    }
  }

  /**
   * Returns verification diagnostics and metrics.
   */
  getStatus() {
    return {
      totalStepsVerified: this.totalStepsVerified,
      totalStuckStepsFlagged: this.totalStuckStepsFlagged,
      totalInterventionsTriggered: this.totalInterventionsTriggered,
      consecutiveStuckSteps: this.consecutiveStuckSteps,
      stuckThreshold: this.stuckThreshold,
      recentHistory: [...this.verificationHistory],
    };
  }

  /**
   * Teardown and cleanup.
   */
  destroy() {
    if (this._unsubLog) {
      try { this._unsubLog(); } catch (e) {}
    }
    if (this._unsubDlg) {
      try { this._unsubDlg(); } catch (e) {}
    }
    if (this._unsubProc) {
      try { this._unsubProc(); } catch (e) {}
    }
    this.verificationHistory = [];
    this.agent = null;
  }
}
