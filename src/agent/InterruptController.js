import { bus } from "../bus.js";
import { Sys } from "../utils.js";
import { SDR } from "../core/structs.js";

// These channels represent completed or substantive internal cognitive work.
// Heartbeat/telemetry channels (for example DRIVE and SYS) are deliberately
// excluded so a periodic status log cannot mask a genuinely stalled reasoner.
const COGNITIVE_PROGRESS_LOG_TYPES = new Set([
  "ACT", "OBS", "GOAL", "HIV", "INTERPLAY",
  "THK", "THK_CHAIN", "THK_SELECT",
  "LOGIC", "META", "EPISTEMIC", "EXPERIENCE",
  "FLYWHEEL", "THEORY_REVISED", "ABDUCTION", "DEBATE",
  "REFLECTION", "CURRICULUM_PROBE", "INTERNAL_SUPPORT",
  "INTERNAL_REFUTATION", "TDA", "SWM", "COG",
]);

/**
 * Interrupt Vectors
 */
export const InterruptVector = Object.freeze({
  IV_NONE: 0,
  IV_FORCE_YIELD: 1,        // Yield current reasoning coroutine to event loop
  IV_STATE_PREEMPTION: 2,   // Preempt stuck reasoning state and force state transition
  IV_WATCHDOG_TRIP: 3,      // Reset stalled iterators and dispatch emergency action
  IV_MANUAL_INTERRUPT: 4,   // External / manual stimulus interruption
});

/**
 * InterruptController
 * 
 * Manages cognitive cycle budgets and enforces non-blocking, autonomous execution.
 * Forces the digital entity to yield its current reasoning state and transition to
 * active operational execution if no output or state transition has been achieved
 * within a specific cycle budget.
 */
export class InterruptController {
  /**
   * @param {object} agent AgentCore instance
   * @param {object} [options] Configuration overrides
   */
  constructor(agent, options = {}) {
    this.agent = agent;
    
    // Configurable Cycle Budgets
    this.cycleBudget = options.cycleBudget || 4;             // Max cycles in single state without transition
    this.outputCycleBudget = options.outputCycleBudget || 6; // Max cycles without any emitted output
    this.stagnationBudget = options.stagnationBudget || 4;   // Max cycles with identical bitwise context
    this.timeBudgetMs = options.timeBudgetMs || 4000;         // Max continuous phase duration before yield
    
    // Cycle Tracking
    this.currentCycle = 0;
    this.currentState = "IDLE";
    this.cyclesInCurrentState = 0;
    this.cyclesSinceLastOutput = 0;
    this.cyclesSinceLastTransition = 0;
    this.consecutiveStagnantCycles = 0;
    
    // Timestamps
    this.lastOutputTimestamp = Date.now();
    this.lastTransitionTimestamp = Date.now();
    this.phaseStartTimestamp = Date.now();
    
    // Snapshot for bitwise context stagnation detection
    this._lastContextSDR = null;
    
    // Telemetry & Statistics
    this.totalInterruptsFired = 0;
    this.totalYieldsForced = 0;
    this.totalPreemptions = 0;
    this.interruptHistory = []; // Ring buffer of last 32 interrupts
    this.maxHistory = 32;
    this._handlingInterrupt = false;
    this.totalProgressEvents = 0;
    this.lastOutputType = null;
    
    this._bindEventListeners();
  }

  /**
   * Subscribes to system bus events to automatically track outputs and state transitions.
   */
  _bindEventListeners() {
    this._unsubLog = bus.on("SYS_LOG", (data) => {
      const type = String(data?.type || "").toUpperCase();
      if (COGNITIVE_PROGRESS_LOG_TYPES.has(type)) {
        this.notifyOutputEmitted(type, data?.msg);
      }
    });

    this._unsubDlg = bus.on("SYS_DLG", (data) => {
      if (data && data.src === "AGENT") {
        this.notifyOutputEmitted("DLG", data.msg);
      }
    });

    this._unsubProc = bus.on("PROC_SPAWNED", (data) => {
      this.notifyOutputEmitted("PROC", data?.name);
    });
  }

  /**
   * Notifies the controller that an output was produced by the agent.
   * Resets the output starvation counter.
   * @param {string} type
   * @param {any} [payload]
   */
  notifyOutputEmitted(type, payload = null) {
    this.cyclesSinceLastOutput = 0;
    this.lastOutputTimestamp = Date.now();
    this.lastOutputType = String(type || "UNKNOWN").toUpperCase();
    this.totalProgressEvents++;
  }

  /**
   * Notifies the controller that a state transition occurred.
   * @param {string} oldState
   * @param {string} newState
   */
  notifyStateTransition(oldState, newState) {
    if (oldState !== newState) {
      this.cyclesInCurrentState = 0;
      this.cyclesSinceLastTransition = 0;
      this.lastTransitionTimestamp = Date.now();
      this.currentState = newState;
      this.phaseStartTimestamp = Date.now();
    }
  }

  /**
   * Evaluates the current cognitive cycle against configured budgets.
   * @param {string} state Current reasoning state (e.g. "PONDER", "REFLECT", "PLAN", "EXPLOIT")
   * @param {SDR|null} [contextSDR] Current semantic context SDR for stagnation check
   * @returns {{ interruptTriggered: boolean, vector: number, reason: string, forcedYield: boolean, suggestedState: string|null }}
   */
  checkInterrupt(state, contextSDR = null) {
    this.currentCycle++;
    
    // Check state continuity
    if (this.currentState !== state) {
      this.notifyStateTransition(this.currentState, state);
    } else {
      this.cyclesInCurrentState++;
      this.cyclesSinceLastTransition++;
    }
    
    this.cyclesSinceLastOutput++;
    
    // Check Context Stagnation (zero bitwise entropy change)
    if (contextSDR && this._lastContextSDR) {
      const sim = contextSDR.hybridSimilarity(this._lastContextSDR);
      if (sim > 0.98) {
        this.consecutiveStagnantCycles++;
      } else {
        this.consecutiveStagnantCycles = 0;
      }
      this._lastContextSDR.copyFrom(contextSDR);
    } else if (contextSDR) {
      this._lastContextSDR = contextSDR.clone();
      this.consecutiveStagnantCycles = 0;
    }

    const elapsedInPhase = Date.now() - this.phaseStartTimestamp;
    const isOverTimeBudget = elapsedInPhase > this.timeBudgetMs;

    // 1. Check State Stagnation Budget (Stuck in reflective/pondering state without transition)
    const isReflectiveOrPonder = (state === "REFLECT" || state === "PLAN" || state === "PONDER" || state === "REASONING" || state === "MEDITATING");
    
    if (isReflectiveOrPonder && (this.cyclesInCurrentState >= this.cycleBudget || this.consecutiveStagnantCycles >= this.stagnationBudget)) {
      const reason = `Exceeded state cycle budget (${this.cyclesInCurrentState}/${this.cycleBudget} cycles in [${state}]) without transition or novelty`;
      return {
        interruptTriggered: true,
        vector: InterruptVector.IV_STATE_PREEMPTION,
        reason,
        forcedYield: true,
        suggestedState: "EXPLOIT"
      };
    }

    // 2. Check Output Starvation Budget (No output produced in N cycles)
    if (this.cyclesSinceLastOutput >= this.outputCycleBudget) {
      const reason = `Output starvation: No cognitive output emitted in ${this.cyclesSinceLastOutput} consecutive cycles (Budget: ${this.outputCycleBudget})`;
      return {
        interruptTriggered: true,
        vector: InterruptVector.IV_WATCHDOG_TRIP,
        reason,
        forcedYield: true,
        suggestedState: "EXPLOIT"
      };
    }

    // 3. Check Phase Duration Time Budget
    if (isOverTimeBudget && isReflectiveOrPonder) {
      const reason = `Continuous reasoning phase duration exceeded budget (${(elapsedInPhase / 1000).toFixed(1)}s > ${(this.timeBudgetMs / 1000).toFixed(1)}s)`;
      return {
        interruptTriggered: true,
        vector: InterruptVector.IV_FORCE_YIELD,
        reason,
        forcedYield: true,
        suggestedState: null
      };
    }

    return {
      interruptTriggered: false,
      vector: InterruptVector.IV_NONE,
      reason: "Nominal",
      forcedYield: false,
      suggestedState: null
    };
  }

  /**
   * Executes an interrupt vector, forcing state yields, coroutine resets, and operational actions.
   * @param {{ interruptTriggered: boolean, vector: number, reason: string, forcedYield: boolean, suggestedState: string|null }} interrupt
   * @returns {Promise<boolean>} True if interrupt was handled and yielded
   */
  async handleInterrupt(interrupt) {
    if (!interrupt || !interrupt.interruptTriggered || this._handlingInterrupt) return false;
    this._handlingInterrupt = true;

    try {
    this.totalInterruptsFired++;
    const timestamp = Date.now();
    
    const record = {
      cycle: this.currentCycle,
      vector: interrupt.vector,
      reason: interrupt.reason,
      state: this.currentState,
      timestamp
    };
    
    this.interruptHistory.push(record);
    if (this.interruptHistory.length > this.maxHistory) {
      this.interruptHistory.shift();
    }

    bus.emit("SYS_INTERRUPT", record);
    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `[Interrupt Controller] Vector ${interrupt.vector} Triggered: ${interrupt.reason}. Forcing yield and state intervention!`
    });

    switch (interrupt.vector) {
      case InterruptVector.IV_FORCE_YIELD:
        this.totalYieldsForced++;
        await Sys.yield();
        this.phaseStartTimestamp = Date.now();
        break;

      case InterruptVector.IV_STATE_PREEMPTION:
        this.totalPreemptions++;
        this.cyclesInCurrentState = 0;
        this.consecutiveStagnantCycles = 0;
        
        // Force Metaprocess & Cognition state transition to active operational exploitation
        if (this.agent?.metaprocess) {
          this.agent.metaprocess.currentState = interrupt.suggestedState || "EXPLOIT";
        }
        if (this.agent?.cognition) {
          this.agent.cognition._isExecutingTask = false;
        }

        // Enforce anti-rumination operational action
        if (this.agent?.actionStream && typeof this.agent.actionStream.breakRuminationLoop === "function") {
          this.agent.actionStream.breakRuminationLoop();
        }

        await Sys.yield();
        this.phaseStartTimestamp = Date.now();
        break;

      case InterruptVector.IV_WATCHDOG_TRIP:
        this.totalPreemptions++;
        this.cyclesSinceLastOutput = 0;
        this.cyclesInCurrentState = 0;
        this.consecutiveStagnantCycles = 0;

        // Reset stuck generator iterators in CognitionManager
        if (this.agent?.cognition && typeof this.agent.cognition.escapeStall === "function") {
          this.agent.cognition.escapeStall(`Interrupt Controller Watchdog: ${interrupt.reason}`);
        }

        // Transition Metaprocess to EXPLOIT
        if (this.agent?.metaprocess) {
          this.agent.metaprocess.currentState = "EXPLOIT";
        }

        // Proactively step the action stream to produce an empirical result immediately
        if (this.agent?.actionStream && typeof this.agent.actionStream.stepActionStreamCycle === "function") {
          await this.agent.actionStream.stepActionStreamCycle();
        }

        await Sys.yield();
        this.phaseStartTimestamp = Date.now();
        break;

      case InterruptVector.IV_MANUAL_INTERRUPT:
        this.cyclesInCurrentState = 0;
        this.cyclesSinceLastOutput = 0;
        await Sys.yield();
        break;
    }

    return true;
    } finally {
      this._handlingInterrupt = false;
    }
  }

  /**
   * Combined check and handle helper for direct inline invocation in cognitive loops.
   * @param {string} state
   * @param {SDR|null} [contextSDR]
   * @returns {Promise<boolean>} True if interrupt fired
   */
  async checkAndEnforce(state, contextSDR = null) {
    // Cognition and metaprocess schedulers can reach this controller from
    // separate async loops. Do not accumulate more watchdog cycles or start a
    // second recovery while the first intervention is still executing.
    if (this._handlingInterrupt) return false;

    const check = this.checkInterrupt(state, contextSDR);
    if (!check.interruptTriggered) return false;
    return this.handleInterrupt(check);
  }

  /**
   * Returns a snapshot of controller metrics for diagnostics and UI telemetry.
   */
  getStatus() {
    return {
      currentCycle: this.currentCycle,
      currentState: this.currentState,
      cyclesInCurrentState: this.cyclesInCurrentState,
      cycleBudget: this.cycleBudget,
      cyclesSinceLastOutput: this.cyclesSinceLastOutput,
      outputCycleBudget: this.outputCycleBudget,
      consecutiveStagnantCycles: this.consecutiveStagnantCycles,
      stagnationBudget: this.stagnationBudget,
      totalInterruptsFired: this.totalInterruptsFired,
      totalYieldsForced: this.totalYieldsForced,
      totalPreemptions: this.totalPreemptions,
      handlingInterrupt: this._handlingInterrupt,
      totalProgressEvents: this.totalProgressEvents,
      lastOutputType: this.lastOutputType,
      lastOutputAgeMs: Math.max(0, Date.now() - this.lastOutputTimestamp),
      recentInterrupts: [...this.interruptHistory]
    };
  }

  /**
   * Clean teardown and memory release.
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
    if (this._lastContextSDR) {
      try { SDR.release(this._lastContextSDR); } catch (e) {}
      this._lastContextSDR = null;
    }
    this.interruptHistory = [];
    this.agent = null;
  }
}
