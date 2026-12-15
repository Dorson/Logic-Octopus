import { bus } from "./bus.js";
import { freezeDetector } from "./FreezeDetector.js";

/**
 * Linux-Inspired Cognitive Process Manager & CFS Cooperative Scheduler
 * 
 * Provides Process Control Blocks (PCBs), priority scheduling (CFS), cooperative
 * preemption, execution budgets, live process state tracking, and stall mitigation.
 */

export const ProcessState = Object.freeze({
  TASK_READY: "READY",
  TASK_RUNNING: "RUNNING",
  TASK_CANCELLING: "CANCELLING",
  TASK_SLEEPING: "SLEEPING",
  TASK_STALLED: "STALLED",
  TASK_TERMINATED: "TERMINATED",
  TASK_DEAD: "DEAD",
  TASK_ZOMBIE: "ZOMBIE",
  TASK_KILLED: "KILLED",
});

export const ProcessSubsystem = Object.freeze({
  KERNEL: "KERNEL",
  AUTONOMY: "AUTONOMY",
  REASONING: "REASONING",
  MEMORY: "MEMORY",
  LANGUAGE: "LANGUAGE",
  SWARM: "SWARM",
  IO: "IO",
});

class ProcessControlBlock {
  constructor({
    pid,
    ppid = 0,
    name,
    subsystem = ProcessSubsystem.KERNEL,
    nice = 0,
    quantumMs = 12,
    maxBudgetMs = 30000,
    async = false,
    mlfqLevel = 0,
  }) {
    this.pid = pid;
    this.ppid = ppid;
    this.name = name;
    this.subsystem = subsystem;
    this.state = ProcessState.TASK_READY;
    this.nice = Math.max(-20, Math.min(19, nice)); // Linux nice scale (-20 to 19)
    // Weight derived from nice (nice 0 = weight 1024, lower nice = higher weight)
    this.weight = Math.max(15, Math.floor(1024 / Math.pow(1.25, this.nice)));
    this.virtualRuntime = 0; // CFS vruntime for fair scheduling
    this.quantumMs = quantumMs;
    this.maxBudgetMs = maxBudgetMs;
    this.isAsync = async;
    this.mlfqLevel = Math.max(0, Math.min(2, mlfqLevel));

    this.startTime = Date.now();
    this.burstStartTime = 0;
    this.cpuTimeMs = 0;
    this.sliceCpuTimeMs = 0;
    this.yieldCount = 0;
    this.exitCode = null;
    this.error = null;
    this.detail = "Initialized";

    this.cancellationToken = { isCancelled: false, reason: null };
    this.abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.signal = this.abortController
      ? this.abortController.signal
      : { aborted: false, reason: null };
    this._killCounted = false;
  }

  resetCancellation() {
    this.cancellationToken = { isCancelled: false, reason: null };
    this.abortController = typeof AbortController !== "undefined" ? new AbortController() : null;
    this.signal = this.abortController
      ? this.abortController.signal
      : { aborted: false, reason: null };
  }

  cancel(reason = "Process killed") {
    if (this.cancellationToken.isCancelled) return;
    this.cancellationToken.isCancelled = true;
    this.cancellationToken.reason = reason;
    if (this.abortController) {
      this.abortController.abort(reason);
    } else {
      this.signal.aborted = true;
      this.signal.reason = reason;
    }
  }
}

class ProcessManagerEngine {
  constructor() {
    this._destroyed = false;
    this._nextPid = 1;
    this._processTable = new Map(); // pid -> PCB
    this._runQueue = []; // Priority sorted array of PIDs
    this._currentRunningPid = null;
    // In-flight async process identities. A single mutable "current PID" is
    // telemetry only; it must never be used to infer async parent ownership.
    this._activePids = new Set();
    this._recentHistory = []; // FIFO ring of last 50 completed/killed processes
    this._maxHistory = 50;

    // Statistics
    this._totalSpawned = 0;
    this._totalCompleted = 0;
    this._totalKilled = 0;
    this._totalStalled = 0;

    // Periodic watchdog timer for background stall detection
    this._watchdogInterval = setInterval(() => this._watchdogCheck(), 1000);
  }

  /**
   * Spawns a new managed cognitive process.
   * @param {string} name Descriptive process name
   * @param {Function} fn Function to execute: fn(pcb, yieldCheck, abortSignal)
   * @param {Object} [options]
   * @param {number} [options.ppid] Parent PID
   * @param {string} [options.subsystem] Subsystem tag
   * @param {number} [options.nice] Priority (-20 to 19)
   * @param {number} [options.quantumMs] Time slice in ms before yield check
   * @param {number} [options.maxBudgetMs] Hard timeout in ms
   * @returns {Promise<any>}
   */
  async spawn(name, fn, options = {}) {
    if (this._destroyed) throw new Error("ProcessManager is destroyed");
    const pid = this._nextPid++;
    const subsystem = options.subsystem || this._inferSubsystem(name);
    const defaultBudget = (subsystem === ProcessSubsystem.AUTONOMY || subsystem === ProcessSubsystem.REASONING || subsystem === ProcessSubsystem.MEMORY || subsystem === "COGNITION") ? 60000 : 30000;
    
    const pcb = new ProcessControlBlock({
      pid,
      ppid: Number.isInteger(options.ppid) ? options.ppid : 0,
      name,
      subsystem,
      nice: options.nice !== undefined ? options.nice : 0,
      quantumMs: options.quantumMs || 12,
      maxBudgetMs: options.maxBudgetMs || defaultBudget,
      async: true,
    });

    this._processTable.set(pid, pcb);
    this._totalSpawned++;

    bus.emit("PROC_SPAWNED", { pid: pcb.pid, name: pcb.name, subsystem: pcb.subsystem });

    // Helper yield checker passed to the process
    const yieldCheck = async (detail = null) => {
      if (detail) {
        pcb.detail = detail;
        freezeDetector.markCheckpoint(detail, pcb.freezeProcessToken);
      }
      return this.yieldIfNeed(pid);
    };

    return this._executeProcess(pcb, fn, yieldCheck);
  }

  /**
   * Infer subsystem from process name.
   */
  _inferSubsystem(name) {
    const lower = name.toLowerCase();
    if (lower.includes("metaprocess") || lower.includes("autonomy") || lower.includes("goal") || lower.includes("curiosity")) {
      return ProcessSubsystem.AUTONOMY;
    }
    if (lower.includes("logic") || lower.includes("deduc") || lower.includes("reason") || lower.includes("sat") || lower.includes("htn") || lower.includes("mcts")) {
      return ProcessSubsystem.REASONING;
    }
    if (lower.includes("memory") || lower.includes("fca") || lower.includes("vector") || lower.includes("bnn") || lower.includes("cluster")) {
      return ProcessSubsystem.MEMORY;
    }
    if (lower.includes("lang") || lower.includes("synth") || lower.includes("nl") || lower.includes("parse")) {
      return ProcessSubsystem.LANGUAGE;
    }
    if (lower.includes("swarm") || lower.includes("gossip") || lower.includes("peer") || lower.includes("p2p")) {
      return ProcessSubsystem.SWARM;
    }
    if (lower.includes("fs") || lower.includes("file") || lower.includes("tool") || lower.includes("eval")) {
      return ProcessSubsystem.IO;
    }
    return ProcessSubsystem.KERNEL;
  }

  /**
   * Executes a process with state transitions and freeze detector pings.
   */
  async _executeProcess(pcb, fn, yieldCheck) {
    this._activePids.add(pcb.pid);
    this._currentRunningPid = pcb.pid;
    pcb.state = ProcessState.TASK_RUNNING;
    pcb.burstStartTime = Date.now();
    pcb.sliceCpuTimeMs = 0;

    // Keep monitoring identity tied to this process's full asynchronous lifetime.
    try {
      pcb.freezeProcessToken = freezeDetector.startProcess(`PID[${pcb.pid}]: ${pcb.name}`);
      if (pcb.cancellationToken.isCancelled) {
        throw new Error(`Process cancelled before start: ${pcb.cancellationToken.reason}`);
      }

      // The signal is cooperative: async work must observe it before committing
      // side effects. The manager still waits for the actual promise to settle.
      const result = await fn(pcb, yieldCheck, pcb.signal);
      if (pcb.cancellationToken.isCancelled) {
        throw new Error(`Process cancelled: ${pcb.cancellationToken.reason}`);
      }

      pcb.state = ProcessState.TASK_TERMINATED;
      pcb.exitCode = 0;
      pcb.detail = "Completed";
      this._totalCompleted++;
      return result;
    } catch (err) {
      if (pcb.cancellationToken.isCancelled) {
        pcb.state = ProcessState.TASK_KILLED;
        pcb.error = pcb.cancellationToken.reason || err.message || "Cancelled";
        if (!pcb._killCounted) {
          this._totalKilled++;
          pcb._killCounted = true;
        }
        bus.emit("PROC_KILLED", { pid: pcb.pid, name: pcb.name, reason: pcb.error });
      } else {
        pcb.state = ProcessState.TASK_TERMINATED;
        pcb.exitCode = 1;
        pcb.error = err.message || String(err);
      }
      throw err;
    } finally {
      const now = Date.now();
      const slice = now - pcb.burstStartTime;
      pcb.cpuTimeMs += slice;

      this._activePids.delete(pcb.pid);
      if (this._currentRunningPid === pcb.pid) {
        const remaining = Array.from(this._activePids);
        this._currentRunningPid = remaining.length ? remaining[remaining.length - 1] : null;
      }
      if (pcb.freezeProcessToken != null) {
        freezeDetector.endProcess(pcb.freezeProcessToken);
      }

      this._archiveProcess(pcb);
      bus.emit("PROC_EXIT", { pid: pcb.pid, name: pcb.name, state: pcb.state, cpuTimeMs: pcb.cpuTimeMs });
    }
  }

  /**
   * Cooperative yield check: if current slice exceeded quantumMs, yield to event loop.
   * @param {number} pid
   * @returns {Promise<boolean>} True if a yield occurred
   */
  async yieldIfNeed(pid) {
    const pcb = this._processTable.get(pid);
    if (!pcb) return false;

    if (pcb.cancellationToken.isCancelled) {
      throw new Error(`Process ${pid} [${pcb.name}] cancelled: ${pcb.cancellationToken.reason}`);
    }

    const now = Date.now();
    const elapsedSlice = now - pcb.burstStartTime;

    // Check hard budget
    const totalElapsed = now - pcb.startTime;
    if (totalElapsed > pcb.maxBudgetMs) {
      pcb.state = ProcessState.TASK_STALLED;
      this._totalStalled++;
      bus.emit("PROC_STALL", {
        pid: pcb.pid,
        name: pcb.name,
        elapsed: totalElapsed,
        maxBudget: pcb.maxBudgetMs,
        detail: pcb.detail,
      });
      console.warn(`[ProcessManager] Process ${pid} [${pcb.name}] exceeded budget (${totalElapsed}ms > ${pcb.maxBudgetMs}ms). Stalled.`);
      throw new Error(`Process ${pid} [${pcb.name}] exceeded hard budget of ${pcb.maxBudgetMs}ms.`);
    }

    if (elapsedSlice >= pcb.quantumMs) {
      // CFS vruntime accounting: virtual runtime increases inversely to weight
      pcb.cpuTimeMs += elapsedSlice;
      pcb.virtualRuntime += (elapsedSlice * 1024) / pcb.weight;
      pcb.yieldCount++;

      // Transition to SLEEPING/READY during yield
      pcb.state = ProcessState.TASK_READY;

      // Real micro-delay yield to allow UI rendering and microtasks
      await new Promise((resolve) => setTimeout(resolve, 0));

      if (pcb.cancellationToken.isCancelled) {
        throw new Error(`Process ${pid} [${pcb.name}] cancelled: ${pcb.cancellationToken.reason}`);
      }
      pcb.state = ProcessState.TASK_RUNNING;
      pcb.burstStartTime = Date.now();
      return true;
    }

    return false;
  }

  /**
   * Sets the live progress detail string of a process.
   */
  setProcessDetail(pid, detail) {
    const pcb = this._processTable.get(pid);
    if (pcb) {
      pcb.detail = String(detail);
    }
  }

  /**
   * Force kills a process by PID.
   */
  kill(pid, reason = "SIGKILL by user/watchdog") {
    const pcb = this._processTable.get(pid);
    if (!pcb) return false;
    if (pcb.cancellationToken.isCancelled) return true;

    pcb.cancel(reason);
    if (this._activePids.has(pid)) {
      // A request is not a completed kill. Keep the process visible until its
      // promise settles, and let its AbortSignal-aware work stop cooperatively.
      pcb.state = ProcessState.TASK_CANCELLING;
      pcb.detail = `Cancellation requested: ${reason}`;
      bus.emit("PROC_CANCELLATION_REQUESTED", { pid: pcb.pid, name: pcb.name, reason });
      return true;
    }

    // Scheduler-registered PCBs may not be executing through spawn().
    pcb.state = ProcessState.TASK_KILLED;
    pcb.detail = `Killed: ${reason}`;
    if (!pcb._killCounted) {
      this._totalKilled++;
      pcb._killCounted = true;
    }
    bus.emit("PROC_KILLED", { pid: pcb.pid, name: pcb.name, reason });
    return true;
  }

  /**
   * Archive completed process into history buffer and clean active table.
   */
  _archiveProcess(pcb) {
    this._processTable.delete(pcb.pid);
    this._recentHistory.unshift({
      pid: pcb.pid,
      ppid: pcb.ppid,
      name: pcb.name,
      subsystem: pcb.subsystem,
      state: pcb.state,
      nice: pcb.nice,
      cpuTimeMs: pcb.cpuTimeMs,
      yieldCount: pcb.yieldCount,
      detail: pcb.detail,
      exitCode: pcb.exitCode,
      error: pcb.error,
      completedAt: Date.now(),
    });

    if (this._recentHistory.length > this._maxHistory) {
      this._recentHistory.pop();
    }
  }

  /**
   * Periodic watchdog check on running processes.
   */
  _watchdogCheck() {
    const now = Date.now();
    for (const [pid, pcb] of this._processTable.entries()) {
      if (pcb.state === ProcessState.TASK_RUNNING) {
        const runningSlice = now - pcb.burstStartTime;
        if (runningSlice > pcb.maxBudgetMs && pcb.state !== ProcessState.TASK_STALLED) {
          pcb.state = ProcessState.TASK_STALLED;
          this._totalStalled++;
          bus.emit("PROC_STALL", {
            pid: pcb.pid,
            name: pcb.name,
            slice: runningSlice,
            detail: pcb.detail,
          });
          console.warn(`[ProcessManager Watchdog] STALL DETECTED in PID ${pid} [${pcb.name}] running slice ${runningSlice}ms without yield!`);
        }
      }
    }
  }

  /**
   * Registers a managed Process Control Block directly (e.g. for AutonomousScheduler tasks).
   * @param {Object} options
   * @returns {ProcessControlBlock}
   */
  registerPcb(options = {}) {
    if (this._destroyed) throw new Error("ProcessManager is destroyed");
    const pid = options.pid || this._nextPid++;
    const subsystem = options.subsystem || this._inferSubsystem(options.name || "Task");
    const pcb = new ProcessControlBlock({
      pid,
      ppid: options.ppid || 0,
      name: options.name || `Task_${pid}`,
      subsystem,
      nice: options.nice !== undefined ? options.nice : 0,
      quantumMs: options.quantumMs || 12,
      maxBudgetMs: options.maxBudgetMs || 30000,
      async: options.async !== undefined ? options.async : true,
      mlfqLevel: options.mlfqLevel !== undefined ? options.mlfqLevel : 0,
    });
    this._processTable.set(pid, pcb);
    return pcb;
  }

  /**
   * Dynamically updates live PCB state and execution detail.
   * @param {number} pid
   * @param {Object} updates
   */
  updatePcb(pid, updates = {}) {
    const pcb = this._processTable.get(pid);
    if (!pcb) return null;

    if (updates.state) {
      pcb.state = updates.state;
      if (updates.state === ProcessState.TASK_RUNNING) {
        // Registered scheduler tasks enter the same active-process registry as
        // spawned tasks. A new attempt gets a fresh cooperative cancellation signal.
        if (!this._activePids.has(pid)) {
          pcb.resetCancellation();
          this._activePids.add(pid);
        }
        this._currentRunningPid = pid;
      } else if (
        updates.state === ProcessState.TASK_READY ||
        updates.state === ProcessState.TASK_TERMINATED ||
        updates.state === ProcessState.TASK_DEAD ||
        updates.state === ProcessState.TASK_ZOMBIE ||
        updates.state === ProcessState.TASK_KILLED
      ) {
        this._activePids.delete(pid);
        if (this._currentRunningPid === pid) {
          const remaining = Array.from(this._activePids);
          this._currentRunningPid = remaining.length ? remaining[remaining.length - 1] : null;
        }
      }
      // CANCELLING and STALLED remain active until execution really settles.
    }

    if (updates.detail !== undefined) pcb.detail = String(updates.detail);
    if (updates.mlfqLevel !== undefined) pcb.mlfqLevel = Math.max(0, Math.min(2, updates.mlfqLevel));
    if (updates.cpuTimeMs !== undefined) pcb.cpuTimeMs = updates.cpuTimeMs;
    if (updates.sliceCpuTimeMs !== undefined) pcb.sliceCpuTimeMs = updates.sliceCpuTimeMs;
    if (updates.burstStartTime !== undefined) pcb.burstStartTime = updates.burstStartTime;
    if (updates.yieldCount !== undefined) pcb.yieldCount = updates.yieldCount;
    if (updates.error !== undefined) pcb.error = updates.error;
    if (updates.nice !== undefined) {
      pcb.nice = Math.max(-20, Math.min(19, updates.nice));
      pcb.weight = Math.max(15, Math.floor(1024 / Math.pow(1.25, pcb.nice)));
    }
    return pcb;
  }

  /**
   * Returns active processes table for UI and Profiler.
   */
  getActiveProcesses() {
    const now = Date.now();
    const list = [];
    for (const pcb of this._processTable.values()) {
      const activeBurst = pcb.state === ProcessState.TASK_RUNNING ? (now - pcb.burstStartTime) : 0;
      list.push({
        pid: pcb.pid,
        ppid: pcb.ppid,
        name: pcb.name,
        subsystem: pcb.subsystem,
        state: pcb.state,
        nice: pcb.nice,
        mlfqLevel: pcb.mlfqLevel,
        cpuTimeMs: pcb.cpuTimeMs + activeBurst,
        sliceMs: activeBurst,
        yieldCount: pcb.yieldCount,
        detail: pcb.detail,
        elapsedMs: now - pcb.startTime,
        maxBudgetMs: pcb.maxBudgetMs,
      });
    }
    // Sort by state (RUNNING first, then STALLED, then READY) and cpuTime
    list.sort((a, b) => {
      if (a.state === ProcessState.TASK_RUNNING && b.state !== ProcessState.TASK_RUNNING) return -1;
      if (b.state === ProcessState.TASK_RUNNING && a.state !== ProcessState.TASK_RUNNING) return 1;
      if (a.state === ProcessState.TASK_STALLED && b.state !== ProcessState.TASK_STALLED) return -1;
      if (b.state === ProcessState.TASK_STALLED && a.state !== ProcessState.TASK_STALLED) return 1;
      return b.cpuTimeMs - a.cpuTimeMs;
    });
    return list;
  }

  /**
   * Returns recent terminated/completed processes.
   */
  getRecentProcesses() {
    return [...this._recentHistory];
  }

  /**
   * Returns a snapshot of all active and recent processes for UI tables and telemetry.
   */
  getProcessSnapshot() {
    const active = this.getActiveProcesses().map((p) => ({
      ...p,
      lastDetail: p.detail || "",
    }));
    const recent = this._recentHistory.map((p) => ({
      ...p,
      lastDetail: p.detail || "",
      mlfqLevel: p.mlfqLevel || 0,
      sliceMs: 0,
      elapsedMs: Date.now() - (p.completedAt || Date.now()),
      maxBudgetMs: 12000,
    }));
    return [...active, ...recent];
  }

  /**
   * Returns system execution telemetry summary.
   */
  getTelemetry() {
    return {
      activeCount: this._processTable.size,
      totalSpawned: this._totalSpawned,
      totalCompleted: this._totalCompleted,
      totalKilled: this._totalKilled,
      totalStalled: this._totalStalled,
      currentRunningPid: this._currentRunningPid,
      activePids: Array.from(this._activePids),
    };
  }

  destroy(reason = "ProcessManager destroyed") {
    if (this._destroyed) return;
    this._destroyed = true;

    if (this._watchdogInterval) {
      clearInterval(this._watchdogInterval);
      this._watchdogInterval = null;
    }

    // Destruction is not permission to forget live JavaScript promises.
    // Ask active processes to stop and retain their PCBs until their actual
    // execution paths settle and _archiveProcess removes them.
    const activePids = new Set(this._activePids);
    for (const pid of activePids) {
      this.kill(pid, reason);
    }

    // Idle/ready PCBs have no in-flight execution and can be discarded safely.
    for (const pid of Array.from(this._processTable.keys())) {
      if (!activePids.has(pid)) this._processTable.delete(pid);
    }
    this._runQueue.length = 0;
    this._recentHistory = [];

    const remaining = Array.from(this._activePids);
    if (!remaining.includes(this._currentRunningPid)) {
      this._currentRunningPid = remaining.length ? remaining[remaining.length - 1] : null;
    }
  }
}

export const processManager = new ProcessManagerEngine();
