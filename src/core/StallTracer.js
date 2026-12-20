import { freezeDetector } from "./FreezeDetector.js";
import { getMemStats } from "./utils.js";
import { bus } from "./bus.js";

/**
 * Automated Stall Tracer
 * Captures a comprehensive snapshot of the current call stack, active milestone checkmarks,
 * and system state variables whenever a task exceeds a specific duration threshold (e.g. 1000ms).
 * Stores snapshots in a bounded ring buffer for review in the 'Recent Executions' UI section.
 */
export class StallTracerEngine {
  constructor(thresholdMs = 1000, maxSnapshots = 50) {
    this.thresholdMs = thresholdMs;
    this.maxSnapshots = maxSnapshots;
    this.snapshots = []; // Bounded ring buffer of stall snapshots

    this._bindEvents();
  }

  _bindEvents() {
    bus.on("PROC_STALL", (data) => {
      if (!data) return;
      this.captureSnapshot(
        `PID[${data.pid}]: ${data.name}`,
        data.elapsed || data.slice || 1000,
        data.detail || "Exceeded execution budget"
      );
    });
  }

  /**
   * Captures a stall snapshot containing call stack and system state variables.
   * @param {string} label Process or function label
   * @param {number} durationMs Measured execution / stall duration in ms
   * @param {Object|string} [extraDetail] Additional milestone context or parameters
   * @returns {Object} Captured stall snapshot
   */
  captureSnapshot(label, durationMs, extraDetail = null) {
    const now = Date.now();

    // 1. Capture stack trace
    let stackTrace = "";
    try {
      const err = new Error(`StallTracer Snapshot [${label}]`);
      if (err.stack) {
        const lines = err.stack.split("\n");
        stackTrace = lines.slice(2, 8).map(l => l.trim()).join("\n");
      } else {
        stackTrace = "Call stack unavailable";
      }
    } catch (e) {
      stackTrace = "Stack capture error: " + e.message;
    }

    // 2. Capture active milestone checkpoint and duration
    const activeCheckpoint = freezeDetector?.currentCheckpoint || "MAIN_LOOP";
    const checkpointTimeMs = freezeDetector?.checkpointStartTime ? Math.max(0, now - freezeDetector.checkpointStartTime) : 0;

    // 3. Capture system state variables
    const memory = getMemStats();
    let activeGoal = "None";
    let activeNodes = 0;
    let vmStress = 0;

    try {
      if (typeof window !== "undefined") {
        const oct = window.Octopus || null;
        const goalManager = oct?.metaprocess?.goalManager || oct?.goalManager || null;
        if (typeof goalManager?.getCurrentGoal === "function") {
          activeGoal = goalManager.getCurrentGoal()?.desc || "None";
        }
        if (oct?.graph?.nodes) {
          activeNodes = oct.graph.nodes.size;
        }
        if (window.VM) {
          vmStress = Number(((window.VM.stress || 0) * 100).toFixed(1));
        }
      }
    } catch (e) {
      // Ignore
    }

    const detailStr = (typeof extraDetail === "object" && extraDetail !== null)
      ? (extraDetail.detail || extraDetail.msg || extraDetail.info || JSON.stringify(extraDetail))
      : String(extraDetail || "");

    const snapshot = {
      id: `stall_${now}_${Math.floor(Math.random() * 1000)}`,
      label,
      durationMs: Number(durationMs.toFixed(1)),
      durationSec: Number((durationMs / 1000).toFixed(2)),
      timestamp: now,
      timeString: new Date(now).toLocaleTimeString(),
      callStack: stackTrace,
      activeCheckpoint,
      checkpointDurationMs: checkpointTimeMs,
      detail: detailStr,
      systemState: {
        usedHeapMB: memory?.usedJSHeapMB || "N/A",
        totalHeapMB: memory?.totalJSHeapMB || "N/A",
        activeGoal,
        activeNodes,
        vmStress: `${vmStress}%`,
      }
    };

    // Save into bounded ring buffer
    this.snapshots.unshift(snapshot);
    if (this.snapshots.length > this.maxSnapshots) {
      this.snapshots.pop();
    }

    bus.emit("STALL_SNAPSHOT_CAPTURED", snapshot);

    return snapshot;
  }

  /**
   * Returns all stored stall snapshots.
   */
  getSnapshots() {
    return this.snapshots;
  }

  /**
   * Clears stored stall snapshots.
   */
  clear() {
    this.snapshots = [];
  }
}

export const StallTracer = new StallTracerEngine();
