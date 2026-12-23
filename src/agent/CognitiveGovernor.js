import { bus } from "../bus.js";
import { Sys } from "../utils.js";
import { VM } from "../core/VM.js";

/**
 * CognitiveGovernor
 * 
 * Acts as a hard monitor for the main cognitive loop, calculating the
 * 'Inference-to-Yield Ratio' (IYR) and automatically injecting no-op cycles
 * or state-reset commands if the ratio drops below the minimum efficiency threshold.
 * 
 * Guarantees that the autonomous entity never monopolizes CPU or spins in
 * unyielding reasoning loops.
 */
export class CognitiveGovernor {
  /**
   * @param {object} agent AgentCore instance
   * @param {object} [options]
   */
  constructor(agent, options = {}) {
    this.agent = agent;
    
    // Efficiency Thresholds
    this.minEfficiencyThreshold = options.minEfficiencyThreshold || 0.25; // Min 1 yield per 4 inferences
    this.criticalThreshold = options.criticalThreshold || 0.10;         // Critical threshold triggering state reset
    this.windowSize = options.windowSize || 32;                          // Rolling history window size
    this.maxLowRatioStreak = options.maxLowRatioStreak || 3;             // Consecutive low-ratio checks before state reset
    
    // Rolling Execution Tracking
    this.rollingEvents = []; // Ring buffer of { type: "INFERENCE" | "YIELD", timestamp }
    this.consecutiveLowRatioStreak = 0;
    
    // Monotonic Lifetime Counters
    this.totalInferences = 0;
    this.totalYields = 0;
    this.totalNoOpsInjected = 0;
    this.totalStateResetsInjected = 0;
    
    this.lastGovernorActionTimestamp = Date.now();
    this.governorHistory = []; // Ring buffer of governor interventions
    this.maxHistory = 32;

    this._bindBusListeners();
  }

  /**
   * Automatically observes system bus events.
   */
  _bindBusListeners() {
    this._unsubProc = bus.on("PROC_SPAWNED", () => {
      this.recordYield("PROCESS_SPAWN");
    });
    this._unsubStall = bus.on("PROC_STALL", (data) => {
      this.recordInference("STALL_EVENT", data?.elapsed || data?.slice || 30000);
      this.checkAndGovern("STALL_INTERVENTION");
    });
    this._unsubDynamicTune = bus.on("DYNAMIC_META_TUNED", (data) => {
      if (data?.params?.iyrEfficiencyTarget) {
        this.minEfficiencyThreshold = Number(data.params.iyrEfficiencyTarget.toFixed(3));
      }
    });
  }

  /**
   * Records an inference execution step in the rolling window.
   * @param {string} [type] Type of inference
   * @param {number} [durationMs] Duration in ms
   */
  recordInference(type = "GENERAL", durationMs = 0) {
    this.totalInferences++;
    this._pushEvent("INFERENCE", { type, durationMs });
  }

  /**
   * Records a cooperative yield event in the rolling window.
   * @param {string} [type] Type of yield
   */
  recordYield(type = "COOPERATIVE") {
    this.totalYields++;
    this._pushEvent("YIELD", { type });
  }

  /**
   * Internal ring buffer event pusher.
   */
  _pushEvent(type, metadata = {}) {
    this.rollingEvents.push({
      type,
      metadata,
      timestamp: Date.now()
    });
    if (this.rollingEvents.length > this.windowSize) {
      this.rollingEvents.shift();
    }
  }

  /**
   * Calculates the current Inference-to-Yield Ratio (IYR).
   * IYR = Yields / (Inferences + Yields) or Yields / (Inferences + epsilon)
   * A higher ratio means better cooperative multitasking and responsiveness.
   * @returns {number} Ratio in [0.0, 1.0]
   */
  calculateIYR() {
    if (this.rollingEvents.length === 0) return 1.0;

    let inferences = 0;
    let yields = 0;

    for (const ev of this.rollingEvents) {
      if (ev.type === "INFERENCE") inferences++;
      else if (ev.type === "YIELD") yields++;
    }

    if (inferences === 0) return 1.0;
    
    // Ratio of yields to total operations
    return yields / (inferences + yields);
  }

  /**
   * Evaluates the current Inference-to-Yield Ratio and injects corrective measures
   * (No-Op cycle or State-Reset command) if below minimum efficiency threshold.
   * 
   * @param {string} [currentState] Current cognitive state
   * @returns {Promise<{ governed: boolean, action: string|null, iyr: number, threshold: number }>}
   */
  async checkAndGovern(currentState = "UNKNOWN") {
    // Only evaluate once we have a minimum sample size
    if (this.rollingEvents.length < 6) {
      return { governed: false, action: null, iyr: this.calculateIYR(), threshold: this.minEfficiencyThreshold };
    }

    const currentIYR = this.calculateIYR();

    // Check if below threshold
    if (currentIYR < this.minEfficiencyThreshold) {
      this.consecutiveLowRatioStreak++;

      // Critical breach or sustained low ratio -> Inject State Reset Command
      if (currentIYR < this.criticalThreshold || this.consecutiveLowRatioStreak >= this.maxLowRatioStreak) {
        await this.injectStateReset(`Critical low Inference-to-Yield Ratio (${(currentIYR * 100).toFixed(1)}% < ${(this.minEfficiencyThreshold * 100).toFixed(0)}%) in state [${currentState}]`);
        return {
          governed: true,
          action: "STATE_RESET",
          iyr: currentIYR,
          threshold: this.minEfficiencyThreshold
        };
      }

      // Standard breach -> Inject No-Op Cycle
      await this.injectNoOp(15);
      return {
        governed: true,
        action: "NO_OP",
        iyr: currentIYR,
        threshold: this.minEfficiencyThreshold
      };
    } else {
      // Nominal ratio: clear low ratio streak
      this.consecutiveLowRatioStreak = 0;
      return {
        governed: false,
        action: null,
        iyr: currentIYR,
        threshold: this.minEfficiencyThreshold
      };
    }
  }

  /**
   * Injects a No-Op cycle, yielding control to the browser event loop and cooling VM stress.
   * @param {number} [durationMs]
   */
  async injectNoOp(durationMs = 15) {
    this.totalNoOpsInjected++;
    this.lastGovernorActionTimestamp = Date.now();

    const record = {
      action: "NO_OP",
      iyr: this.calculateIYR(),
      timestamp: Date.now(),
      reason: "Inference-to-Yield Ratio fell below threshold; injecting No-Op cycle."
    };
    this._recordHistory(record);

    bus.emit("SYS_LOG", {
      type: "SYS",
      msg: `[Cognitive Governor] Injected No-Op Cycle (IYR: ${(record.iyr * 100).toFixed(1)}% < ${(this.minEfficiencyThreshold * 100).toFixed(0)}%). Cooling scheduler load.`
    });
    bus.emit("SYS_GOVERNOR", record);

    // Cool down VM stress
    if (typeof VM !== "undefined" && VM.stress) {
      VM.stress = Math.max(0, VM.stress - 0.05);
    }

    // Force cooperative yield to event loop
    await Sys.yield();
    this.recordYield("GOVERNOR_NO_OP");
  }

  /**
   * Injects a full State-Reset command, unsticking stalled iterators, resetting locks,
   * and restoring cognitive homeostasis.
   * @param {string} reason
   */
  async injectStateReset(reason = "Low Inference-to-Yield Ratio") {
    this.totalStateResetsInjected++;
    this.consecutiveLowRatioStreak = 0;
    this.lastGovernorActionTimestamp = Date.now();

    const record = {
      action: "STATE_RESET",
      iyr: this.calculateIYR(),
      timestamp: Date.now(),
      reason
    };
    this._recordHistory(record);

    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `[Cognitive Governor] State-Reset Command Injected: ${reason}. Restoring cognitive homeostasis.`
    });
    bus.emit("SYS_GOVERNOR", record);

    const agent = this.agent;
    if (agent) {
      // 1. Reset CognitionManager locks and iterators
      if (agent.cognition) {
        if (typeof agent.cognition.escapeStall === "function") {
          agent.cognition.escapeStall(`Cognitive Governor: ${reason}`);
        } else {
          agent.cognition._isExecutingTask = false;
          agent.cognition._isPondering = false;
          agent.cognition._ponderIterator = null;
        }
      }

      // 2. Reset Metaprocess state to EXPLOIT
      if (agent.metaprocess) {
        agent.metaprocess._isExecuting = false;
        agent.metaprocess.currentState = "EXPLOIT";
      }

      // 3. Reset VM stress and clear clogged task queues
      if (typeof VM !== "undefined") {
        VM.stress = Math.max(0, VM.stress - 0.25);
        if (VM.q && typeof VM.q.clear === "function") {
          VM.q.clear();
        }
      }

      // 4. Rebalance the separate operational drives without mutating affective state.
      if (agent.emotions) {
        const driveController = agent.operationalDriveController;
        if (typeof driveController?.apply === "function") {
          driveController.apply("COGNITIVE_GOVERNOR_STATE_RESET_CURIOSITY");
          driveController.apply("COGNITIVE_GOVERNOR_STATE_RESET_BOREDOM");
        } else {
          // Preserve the plain-object fallback used by isolated governor doubles.
          agent.curiosity = Math.min(0.8, Math.max(0.3, agent.curiosity));
          agent.boredom = Math.min(0.5, agent.boredom);
        }
      }
    }

    // Yield control cleanly
    await Sys.yield();
    this.recordYield("GOVERNOR_STATE_RESET");
  }

  /**
   * Records governor intervention in history ring buffer.
   */
  _recordHistory(record) {
    this.governorHistory.push(record);
    if (this.governorHistory.length > this.maxHistory) {
      this.governorHistory.shift();
    }
  }

  /**
   * Returns complete telemetry and status metrics.
   */
  getStatus() {
    return {
      iyr: this.calculateIYR(),
      minEfficiencyThreshold: this.minEfficiencyThreshold,
      criticalThreshold: this.criticalThreshold,
      totalInferences: this.totalInferences,
      totalYields: this.totalYields,
      totalNoOpsInjected: this.totalNoOpsInjected,
      totalStateResetsInjected: this.totalStateResetsInjected,
      consecutiveLowRatioStreak: this.consecutiveLowRatioStreak,
      recentHistory: [...this.governorHistory]
    };
  }

  /**
   * Teardown and cleanup.
   */
  destroy() {
    if (this._unsubProc) {
      try { this._unsubProc(); } catch (e) {}
    }
    if (this._unsubStall) {
      try { this._unsubStall(); } catch (e) {}
    }
    if (this._unsubDynamicTune) {
      try { this._unsubDynamicTune(); } catch (e) {}
    }
    this.rollingEvents = [];
    this.governorHistory = [];
    this.agent = null;
  }
}
