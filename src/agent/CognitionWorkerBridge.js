/**
 * CognitionWorkerBridge.js
 * 
 * Adaptive Multi-Strategy Asynchronous Compute Bridge:
 * Offloads cognitive pacing, autonomic heartbeats, and intensive state-synchronization
 * across multiple compute isolation tiers:
 * - Tier 1: Blob Web Worker (Dedicated background thread via URL.createObjectURL)
 * - Tier 2: Data URI Worker (Bypasses URL.createObjectURL restrictions in sandboxed iframes)
 * - Tier 3: MessageChannel (asynchronous main-thread dispatch; not a CPU thread)
 * - Tier 4: Inline timer fallback (also executes on the main thread)
 *
 * Dedicated Workers isolate the small registered compute operations. The
 * cognitive tick itself remains on the main thread in every tier.
 */

import { bus } from "../bus.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { decoupledUIQueue } from "../cognition/DecoupledUIQueue.js";

export const IsolationTier = Object.freeze({
  BLOB_WORKER: "BLOB_WORKER",
  DATA_URI_WORKER: "DATA_URI_WORKER",
  MESSAGE_CHANNEL: "MESSAGE_CHANNEL",
  INLINE_TIMER: "INLINE_TIMER"
});

export class CognitionWorkerBridge {
  constructor(agent) {
    this.agent = agent;
    this.worker = null;
    this.workerUrl = null;
    this.messageChannel = null;
    this.activeTier = IsolationTier.INLINE_TIMER;
    this.isWorkerActive = false;
    this._fallbackTimer = null;
    this._channelTimer = null;
    this._destroyed = false;
    this._isTickInProgress = false;

    // Metrics for compute isolation
    this._taskIdCounter = 0;
    this._pendingTasks = new Map();
    this.maxPendingComputeTasks = 64;
    this.defaultComputeTimeoutMs = 10000;
    this._workerSource = null;
    this._started = false;
    this._paused = false;
    this._initialDelay = 250;
    this.stats = {
      tier: IsolationTier.INLINE_TIMER,
      pulsesDelivered: 0,
      tasksDispatched: 0,
      tasksCompleted: 0,
      tasksFailed: 0,
      tasksTimedOut: 0,
      workerErrors: 0,
      workerRestarts: 0,
      maxObservedPendingTasks: 0,
      computeIsolationAvailable: false,
      averageTaskDurationMs: 0.0,
      // A timer/worker bridge cannot guarantee that all cognitive work is stall-free:
      // AgentCore.tick() and the MESSAGE_CHANNEL/INLINE fallbacks still execute on the main thread.
      zeroStallGuaranteed: false
    };

    this.initComputeBridge();
  }

  /**
   * Probe environment capabilities across all isolation strategies.
   */
  static probeEnvironment() {
    const report = {
      hasBlob: false,
      hasCreateObjectURL: false,
      hasWorker: typeof Worker !== "undefined",
      hasDataUriSupport: false,
      hasMessageChannel: typeof MessageChannel !== "undefined",
      recommendedTier: IsolationTier.INLINE_TIMER,
      errorCount: 0
    };

    // 1. Probe Blob & ObjectURL
    try {
      if (typeof Blob !== "undefined") {
        const testBlob = new Blob(["const probe = 1;"], { type: "application/javascript" });
        report.hasBlob = testBlob.size > 0;
        if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
          const url = URL.createObjectURL(testBlob);
          report.hasCreateObjectURL = typeof url === "string" && url.startsWith("blob:");
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(url);
          }
        }
      }
    } catch (e) {
      // Expected in sandboxed iframe with restrictive CSP
    }

    // 2. Probe Data URI
    try {
      const script = "self.onmessage = () => {};";
      const uri = "data:application/javascript;charset=utf-8," + encodeURIComponent(script);
      report.hasDataUriSupport = uri.startsWith("data:application/javascript");
    } catch (e) {}

    // Selection
    if (report.hasWorker && report.hasBlob && report.hasCreateObjectURL) {
      report.recommendedTier = IsolationTier.BLOB_WORKER;
    } else if (report.hasWorker && report.hasDataUriSupport) {
      report.recommendedTier = IsolationTier.DATA_URI_WORKER;
    } else if (report.hasMessageChannel) {
      report.recommendedTier = IsolationTier.MESSAGE_CHANNEL;
    } else {
      report.recommendedTier = IsolationTier.INLINE_TIMER;
    }

    return report;
  }

  /**
   * Initializes the optimal compute isolation strategy with automatic cascading fallback.
   */
  initComputeBridge() {
    const workerSource = `
      let timerId = null;
      let isPaused = false;
      let currentLoad = 0.2;
      let currentStress = 0.0;
      let isIdle = false;

      self.onmessage = function(e) {
        const data = e.data;
        if (!data) return;

        switch (data.type) {
          case "START":
            isPaused = false;
            scheduleNextPulse(data.delay || 250);
            break;

          case "PAUSE":
            isPaused = true;
            if (timerId) clearTimeout(timerId);
            break;

          case "RESUME":
            isPaused = false;
            scheduleNextPulse(data.delay || 250);
            break;

          case "UPDATE_METRICS":
            if (typeof data.load === "number") currentLoad = data.load;
            if (typeof data.stress === "number") currentStress = data.stress;
            if (typeof data.isIdle === "boolean") isIdle = data.isIdle;
            break;

          case "TICK_ACK":
            let delay = 250 + (currentLoad * 350) + (currentStress * 1000);
            if (isIdle) {
              delay = Math.max(delay, 400);
            }
            if (!isPaused) {
              scheduleNextPulse(Math.max(50, delay));
            }
            break;

          case "OFFLOAD_COMPUTE": {
            const start = Date.now();
            let result = null;
            const payload = data.payload || {};
            try {
            if (payload.type === "BITWISE_REDUCTION") {
              const arr = payload.words || [];
              let acc = 0;
              for (let i = 0; i < arr.length; i++) {
                acc = ((acc ^ arr[i]) + (arr[i] >>> 3)) >>> 0;
              }
              result = acc;
            } else if (payload.type === "SDR_MATRIX_MULTIPLY") {
              const dim = payload.dim || 3;
              const A = payload.A || [];
              const B = payload.B || [];
              const C = new Array(dim * dim).fill(0);
              let trace = 0;
              for (let i = 0; i < dim; i++) {
                for (let k = 0; k < dim; k++) {
                  const a_ik = A[i * dim + k] || 0;
                  for (let j = 0; j < dim; j++) {
                    C[i * dim + j] += a_ik * (B[k * dim + j] || 0);
                  }
                }
                trace += C[i * dim + i];
              }
              result = { C, trace, dim };
            } else if (payload.type === "TOPOLOGICAL_REDUCTION") {
              const batches = payload.batches || [];
              let checksum = 0;
              let reducedMask = 0;
              for (let b = 0; b < batches.length; b++) {
                let m = batches[b] >>> 0;
                for (let s = 0; s < 32; s++) {
                  m = (((m << 3) ^ (m >>> 5)) + 0x9e3779b9) >>> 0;
                }
                checksum = (checksum + m) >>> 0;
                reducedMask ^= m;
              }
              result = { checksum, reducedMask, count: batches.length };
            } else if (payload.type === "BITWISE_HAMMING_DISTANCE") {
              const query = payload.query || [];
              const candidates = payload.candidates || [];
              const distances = [];
              for (let c = 0; c < candidates.length; c++) {
                const cand = candidates[c] || [];
                let dist = 0;
                const len = Math.min(query.length, cand.length);
                for (let w = 0; w < len; w++) {
                  let x = (query[w] ^ cand[w]) >>> 0;
                  x = x - ((x >>> 1) & 0x55555555);
                  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
                  dist += (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
                }
                distances.push(dist);
              }
              result = distances;
            }
            self.postMessage({
              type: "COMPUTE_COMPLETE",
              taskId: data.taskId,
              durationMs: Date.now() - start,
              result: result
            });
            } catch (error) {
              self.postMessage({
                type: "COMPUTE_FAILED",
                taskId: data.taskId,
                error: error && error.message ? error.message : String(error)
              });
            }
            break;
          }
        }
      };

      function scheduleNextPulse(delayMs) {
        if (timerId) clearTimeout(timerId);
        timerId = setTimeout(function() {
          self.postMessage({
            type: "PULSE_TICK",
            timestamp: Date.now()
          });
        }, delayMs);
      }
    `;

    this._workerSource = workerSource;

    // Attempt Tier 1: Blob Worker
    if (typeof window !== "undefined" && typeof Worker !== "undefined" && typeof Blob !== "undefined") {
      try {
        const blob = new Blob([workerSource], { type: "application/javascript" });
        this.workerUrl = URL.createObjectURL(blob);
        this.worker = new Worker(this.workerUrl);

        const ownedWorker = this.worker;
        this.worker.onmessage = (e) => {
          if (this.worker === ownedWorker) this.handleWorkerMessage(e);
        };
        this.worker.onerror = (err) => {
          if (this.worker === ownedWorker) this._handleWorkerFailure(err, workerSource);
        };
        this.worker.onmessageerror = (err) => {
          if (this.worker === ownedWorker) this._handleWorkerFailure(err, workerSource);
        };

        this.activeTier = IsolationTier.BLOB_WORKER;
        this._updateTierMetrics();

        decoupledUIQueue.enqueue({
          type: "SYS",
          msg: "Cognition Worker Bridge [Tier 1: BLOB_WORKER] online: Metronome on isolated background thread."
        });
        return;
      } catch (err) {
        console.warn("[CognitionWorkerBridge] Tier 1 Blob Worker denied by sandbox/CSP, attempting Tier 2:", err);
        this.destroyWorker();
      }
    }

    // Attempt Tier 2: Data URI Worker
    this.attemptDataUriWorker(workerSource);
  }

  _isWorkerTier() {
    return this.activeTier === IsolationTier.BLOB_WORKER || this.activeTier === IsolationTier.DATA_URI_WORKER;
  }

  _updateTierMetrics() {
    this.isWorkerActive = this._isWorkerTier();
    this.stats.tier = this.activeTier;
    this.stats.computeIsolationAvailable = this.isWorkerActive;
    // Do not claim a zero-stall guarantee: the primary cognitive tick still runs on the main thread.
    this.stats.zeroStallGuaranteed = false;
  }

  _makeTaskError(message, name = "Error") {
    const error = new Error(String(message || name));
    error.name = name;
    return error;
  }

  _settleComputeTask(taskId, error = null, result = undefined, durationMs = null) {
    const task = this._pendingTasks.get(taskId);
    if (!task) return false;

    this._pendingTasks.delete(taskId);
    if (task.timeoutId) clearTimeout(task.timeoutId);
    if (task.signal && task.abortHandler) {
      task.signal.removeEventListener?.("abort", task.abortHandler);
      task.abortHandler = null;
    }

    if (error) {
      this.stats.tasksFailed++;
      task.reject(error);
      return true;
    }

    this.stats.tasksCompleted++;
    const duration = Number.isFinite(durationMs) ? durationMs : Date.now() - task.start;
    this.stats.averageTaskDurationMs = (this.stats.averageTaskDurationMs * 0.9) + (duration * 0.1);
    task.resolve(result);
    return true;
  }

  resolveComputeTask(taskId, result, durationMs) {
    return this._settleComputeTask(taskId, null, result, durationMs);
  }

  rejectComputeTask(taskId, error) {
    return this._settleComputeTask(taskId, error instanceof Error ? error : new Error(String(error)));
  }

  _rejectPendingComputeTasks(error, primaryTaskId = null) {
    for (const taskId of Array.from(this._pendingTasks.keys())) {
      const taskError = taskId === primaryTaskId
        ? error
        : this._makeTaskError(`Worker reset while compute task ${taskId} was pending: ${error?.message || error}`);
      this._settleComputeTask(taskId, taskError);
    }
  }

  _activateInlineTier() {
    this.activeTier = IsolationTier.INLINE_TIMER;
    this._updateTierMetrics();
    decoupledUIQueue.enqueue({
      type: "SYS",
      msg: "Cognition Worker Bridge [Tier 4: INLINE_TIMER] active. Compute fallback runs on the main thread."
    });
  }

  _handleWorkerFailure(error, workerSource = this._workerSource, primaryTaskId = null) {
    if (this._destroyed) return;
    const failedTier = this.activeTier;
    const reason = this._makeTaskError(
      `Cognition worker failed in ${failedTier}: ${error?.message || error || "unknown worker error"}`,
      error?.name === "AbortError" ? "AbortError" : "Error"
    );
    this.stats.workerErrors++;
    this.stats.workerRestarts++;
    this._rejectPendingComputeTasks(reason, primaryTaskId);
    this.destroyWorker();

    if (failedTier === IsolationTier.BLOB_WORKER) {
      this.attemptDataUriWorker(workerSource || "");
    } else {
      this.attemptMessageChannel();
    }
    this._updateTierMetrics();
    this._restartHeartbeat();
  }

  _handleChannelFailure(error, primaryTaskId = null) {
    if (this._destroyed) return;
    const reason = this._makeTaskError(
      `Cognition MessageChannel failed: ${error?.message || error || "unknown channel error"}`,
      error?.name === "AbortError" ? "AbortError" : "Error"
    );
    this._rejectPendingComputeTasks(reason, primaryTaskId);
    if (this.messageChannel) {
      try {
        this.messageChannel.port1.close();
        this.messageChannel.port2.close();
      } catch (_) {}
      this.messageChannel = null;
    }
    this._activateInlineTier();
    this._restartHeartbeat();
  }

  _scheduleHeartbeat(delay = this._initialDelay) {
    if (this._destroyed || !this._started || this._paused) return;

    if (this._channelTimer) {
      clearTimeout(this._channelTimer);
      this._channelTimer = null;
    }
    if (this._fallbackTimer) {
      clearTimeout(this._fallbackTimer);
      this._fallbackTimer = null;
    }

    if (this._isWorkerTier() && this.worker) {
      try {
        this.worker.postMessage({ type: "START", delay });
      } catch (error) {
        this._handleWorkerFailure(error, this._workerSource);
      }
      return;
    }

    if (this.activeTier === IsolationTier.MESSAGE_CHANNEL && this.messageChannel) {
      this._channelTimer = setTimeout(() => {
        this._channelTimer = null;
        if (this._destroyed || this._paused || !this.messageChannel) return;
        try {
          this.messageChannel.port2.postMessage({ type: "PULSE_TICK" });
        } catch (error) {
          this._handleChannelFailure(error);
        }
      }, Math.max(0, delay));
      return;
    }

    this.startFallbackLoop(Math.max(0, delay));
  }

  _restartHeartbeat() {
    if (this._started && !this._paused && !this._destroyed) {
      this._scheduleHeartbeat(this._initialDelay);
    }
  }

  /**
   * Attempts Tier 2: Data URI Worker.
   */
  attemptDataUriWorker(workerSource) {
    if (typeof window !== "undefined" && typeof Worker !== "undefined") {
      try {
        const dataUri = "data:application/javascript;charset=utf-8," + encodeURIComponent(workerSource);
        this.worker = new Worker(dataUri);

        const ownedWorker = this.worker;
        this.worker.onmessage = (e) => {
          if (this.worker === ownedWorker) this.handleWorkerMessage(e);
        };
        this.worker.onerror = (err) => {
          if (this.worker === ownedWorker) this._handleWorkerFailure(err, workerSource);
        };
        this.worker.onmessageerror = (err) => {
          if (this.worker === ownedWorker) this._handleWorkerFailure(err, workerSource);
        };

        this.activeTier = IsolationTier.DATA_URI_WORKER;
        this._updateTierMetrics();

        decoupledUIQueue.enqueue({
          type: "SYS",
          msg: "Cognition Worker Bridge [Tier 2: DATA_URI_WORKER] online: Sandboxed worker active."
        });
        return;
      } catch (err) {
        console.warn("[CognitionWorkerBridge] Tier 2 Data URI Worker blocked, cascading to Tier 3:", err);
        this.destroyWorker();
      }
    }

    // Attempt Tier 3: MessageChannel Multiplexer
    this.attemptMessageChannel();
  }

  /**
   * Attempts Tier 3: MessageChannel Multiplexer.
   * Main-thread asynchronous message queue. This yields to the event loop but
   * does not provide additional CPU-core capacity.
   */
  attemptMessageChannel() {
    if (typeof MessageChannel !== "undefined") {
      try {
        this.messageChannel = new MessageChannel();
        this.messageChannel.port1.onmessage = (e) => this.handleChannelMessage(e);
        this.messageChannel.port1.onmessageerror = (e) => this._handleChannelFailure(e);

        this.activeTier = IsolationTier.MESSAGE_CHANNEL;
        this._updateTierMetrics();

        decoupledUIQueue.enqueue({
          type: "SYS",
          msg: "Cognition Worker Bridge [Tier 3: MESSAGE_CHANNEL] online: main-thread asynchronous fallback (no CPU isolation)."
        });
        return;
      } catch (err) {
        console.warn("[CognitionWorkerBridge] MessageChannel initialization failed, cascading to Tier 4:", err);
      }
    }

    // Tier 4: Safe inline timer fallback. This is asynchronous scheduling,
    // not background-thread execution.
    this._activateInlineTier();
  }

  /**
   * Handles messages from MessageChannel port.
   */
  handleChannelMessage(e) {
    if (this._destroyed || !this.agent) return;
    const data = e.data;
    if (!data) return;

    if (data.type === "PULSE_TICK") {
      this.executeCognitiveTick();
    } else if (data.type === "OFFLOAD_COMPUTE") {
      // Cancellation/deadline may win while this message is waiting in the
      // MessageChannel queue. Never execute a task whose owner has settled.
      if (!this._pendingTasks.has(data.taskId)) return;
      const start = Date.now();
      try {
        const result = CognitionWorkerBridge.executeTaskLocally(data.payload);
        if (result === null) throw new Error(`Unsupported compute operation: ${data.payload?.type || "unknown"}`);
        this.resolveComputeTask(data.taskId, result, Date.now() - start);
      } catch (error) {
        this.rejectComputeTask(data.taskId, error);
      }
    }
  }

  /**
   * Universal local executor for offloaded compute payloads.
   */
  static executeTaskLocally(payload) {
    if (!payload) return null;
    if (payload.type === "BITWISE_REDUCTION") {
      const arr = payload.words || [];
      let acc = 0;
      for (let i = 0; i < arr.length; i++) {
        acc = ((acc ^ arr[i]) + (arr[i] >>> 3)) >>> 0;
      }
      return acc;
    }
    if (payload.type === "SDR_MATRIX_MULTIPLY") {
      const dim = payload.dim || 3;
      const A = payload.A || [];
      const B = payload.B || [];
      const C = new Array(dim * dim).fill(0);
      let trace = 0;
      for (let i = 0; i < dim; i++) {
        for (let k = 0; k < dim; k++) {
          const a_ik = A[i * dim + k] || 0;
          for (let j = 0; j < dim; j++) {
            C[i * dim + j] += a_ik * (B[k * dim + j] || 0);
          }
        }
        trace += C[i * dim + i];
      }
      return { C, trace, dim };
    }
    if (payload.type === "TOPOLOGICAL_REDUCTION") {
      const batches = payload.batches || [];
      let checksum = 0;
      let reducedMask = 0;
      for (let b = 0; b < batches.length; b++) {
        let m = batches[b] >>> 0;
        for (let s = 0; s < 32; s++) {
          m = (((m << 3) ^ (m >>> 5)) + 0x9e3779b9) >>> 0;
        }
        checksum = (checksum + m) >>> 0;
        reducedMask ^= m;
      }
      return { checksum, reducedMask, count: batches.length };
    }
    if (payload.type === "BITWISE_HAMMING_DISTANCE") {
      const query = payload.query || [];
      const candidates = payload.candidates || [];
      const distances = [];
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c] || [];
        let dist = 0;
        const len = Math.min(query.length, cand.length);
        for (let w = 0; w < len; w++) {
          let x = (query[w] ^ cand[w]) >>> 0;
          x = x - ((x >>> 1) & 0x55555555);
          x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
          dist += (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
        }
        distances.push(dist);
      }
      return distances;
    }
    return null;
  }

  /**
   * Handles messages from Dedicated Web Worker (Tier 1 or Tier 2).
   */
  async handleWorkerMessage(e) {
    if (this._destroyed || !this.agent) return;
    const data = e.data;
    if (!data) return;

    if (data.type === "PULSE_TICK") {
      if (this._isTickInProgress) {
        if (this.worker && this.isWorkerActive) {
          this.worker.postMessage({ type: "TICK_ACK" });
        }
        return;
      }
      await this.executeCognitiveTick();
    } else if (data.type === "COMPUTE_COMPLETE") {
      this.resolveComputeTask(data.taskId, data.result, data.durationMs || 0);
    } else if (data.type === "COMPUTE_FAILED") {
      this.rejectComputeTask(data.taskId, new Error(data.error || "Worker compute operation failed"));
    }
  }

  /**
   * Executes a single cognitive tick and schedules next pulse.
   */
  async executeCognitiveTick() {
    this._isTickInProgress = true;
    this.stats.pulsesDelivered++;

    try {
      if (typeof window !== "undefined" && window.isPaused) {
        if (this.worker && this.isWorkerActive) {
          this.worker.postMessage({ type: "PAUSE" });
        }
        return;
      }

      // Execute primary agent cognitive cycle
      this.agent.tick();

      // Orchestrate autonomous priority scheduler
      if (this.agent.scheduler) {
        await this.agent.scheduler.orchestrate();
      }

      if (this.agent?.governor && typeof this.agent.governor.recordYield === "function") {
        this.agent.governor.recordYield("EVENT_LOOP_YIELD");
      }

      // Periodic graph pruning
      const currentNodeCount = this.agent.graph?.nodes?.size || 0;
      if (currentNodeCount - (this.agent._lastPruneNodeCount || 0) >= 5000) {
        this.agent.graph.asyncPrune();
        this.agent._lastPruneNodeCount = currentNodeCount;
      }

      // Metrics computation for adaptive delay
      const metrics = this.agent.metaprocess?.metrics;
      const load = metrics?.load || 0.2;
      const isIdle = this.agent.metaprocess?.goalManager?.taskQueue?.length === 0 &&
        (metrics?.novelty || 0) < 0.1 &&
        (metrics?.surprise || 0) < 0.1;
      const stress = (typeof window !== "undefined" && window.VM?.stress) || 0;

      if (this.worker && (this.activeTier === IsolationTier.BLOB_WORKER || this.activeTier === IsolationTier.DATA_URI_WORKER)) {
        this.worker.postMessage({
          type: "UPDATE_METRICS",
          load,
          stress,
          isIdle
        });
        this.worker.postMessage({ type: "TICK_ACK" });
      } else if (this.activeTier === IsolationTier.MESSAGE_CHANNEL) {
        // MessageChannel yields to the main event loop; it does not create a CPU thread.
        const delay = Math.max(50, 250 + (load * 350) + (stress * 1000));
        this._scheduleHeartbeat(delay);
      }
    } catch (err) {
      ErrorHandler.handleError("CognitionWorkerBridge", err, { action: "executeCognitiveTick" });
      if (this.worker && (this.activeTier === IsolationTier.BLOB_WORKER || this.activeTier === IsolationTier.DATA_URI_WORKER)) {
        this.worker.postMessage({ type: "TICK_ACK" });
      }
    } finally {
      this._isTickInProgress = false;
    }
  }

  /**
   * Dispatches offloaded compute task to the active isolation tier.
   * Non-blocking, returns a Promise.
   */
  dispatchCompute(payload, options = {}) {
    if (this._destroyed) {
      return Promise.reject(new Error("CognitionWorkerBridge is destroyed"));
    }

    const supportedTypes = new Set([
      "BITWISE_REDUCTION",
      "SDR_MATRIX_MULTIPLY",
      "TOPOLOGICAL_REDUCTION",
      "BITWISE_HAMMING_DISTANCE"
    ]);
    if (!payload || !supportedTypes.has(payload.type)) {
      return Promise.reject(new TypeError(`Unsupported compute operation: ${payload?.type || "unknown"}`));
    }
    if (this._pendingTasks.size >= this.maxPendingComputeTasks) {
      return Promise.reject(new Error(`Cognition compute queue is full (${this.maxPendingComputeTasks} pending tasks).`));
    }

    const signal = options?.signal || null;
    if (signal?.aborted) {
      return Promise.reject(this._makeTaskError(signal.reason || "Compute task cancelled", "AbortError"));
    }

    const taskId = ++this._taskIdCounter;
    const timeoutMs = options?.timeoutMs ?? this.defaultComputeTimeoutMs;
    this.stats.tasksDispatched++;

    return new Promise((resolve, reject) => {
      const task = {
        resolve,
        reject,
        start: Date.now(),
        signal,
        timeoutId: null,
        abortHandler: null
      };
      this._pendingTasks.set(taskId, task);
      this.stats.maxObservedPendingTasks = Math.max(
        this.stats.maxObservedPendingTasks,
        this._pendingTasks.size
      );

      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        task.timeoutId = setTimeout(() => {
          if (!this._pendingTasks.has(taskId)) return;
          this.stats.tasksTimedOut++;
          const timeoutError = new Error(`Compute task ${taskId} (${payload.type}) timed out after ${timeoutMs}ms`);
          if (this._isWorkerTier()) {
            // A synchronous worker operation cannot receive a cooperative cancel
            // message while it is running. Terminate that worker and reject every
            // outstanding task it may have already dequeued.
            this._handleWorkerFailure(timeoutError, this._workerSource, taskId);
          } else {
            this.rejectComputeTask(taskId, timeoutError);
          }
        }, timeoutMs);
      }

      if (signal) {
        task.abortHandler = () => {
          const abortError = this._makeTaskError(signal.reason || "Compute task cancelled", "AbortError");
          if (this._isWorkerTier()) {
            // The worker processes synchronous operations; terminate to guarantee
            // that a cancelled CPU-bound job cannot continue in the background.
            this._handleWorkerFailure(abortError, this._workerSource, taskId);
          } else {
            this.rejectComputeTask(taskId, abortError);
          }
        };
        signal.addEventListener?.("abort", task.abortHandler, { once: true });
      }

      try {
        if (this._isWorkerTier() && this.worker) {
          this.worker.postMessage({
            type: "OFFLOAD_COMPUTE",
            taskId,
            payload
          });
        } else if (this.activeTier === IsolationTier.MESSAGE_CHANNEL && this.messageChannel) {
          this.messageChannel.port2.postMessage({
            type: "OFFLOAD_COMPUTE",
            taskId,
            payload
          });
        } else {
          // Inline fallback is cooperative only; catch all failures so callers
          // never wait forever on a Promise whose timer callback threw.
          setTimeout(() => {
            if (!this._pendingTasks.has(taskId)) return;
            const computeStart = Date.now();
            try {
              const result = CognitionWorkerBridge.executeTaskLocally(payload);
              if (result === null) throw new Error(`Unsupported compute operation: ${payload.type}`);
              this.resolveComputeTask(taskId, result, Date.now() - computeStart);
            } catch (error) {
              this.rejectComputeTask(taskId, error);
            }
          }, 0);
        }
      } catch (error) {
        // A structured-clone error belongs to this payload, not the transport.
        if (error?.name === "DataCloneError") {
          this.rejectComputeTask(taskId, error);
        } else if (this._isWorkerTier()) {
          this._handleWorkerFailure(error, this._workerSource, taskId);
        } else if (this.activeTier === IsolationTier.MESSAGE_CHANNEL) {
          this._handleChannelFailure(error, taskId);
        } else {
          this.rejectComputeTask(taskId, error);
        }
      }
    });
  }

  /**
   * Offloads SDR matrix multiplication (2D/3D tensor contraction).
   */
  multiplySdrMatrix(A, B, dim = 3, options = {}) {
    return this.dispatchCompute({
      type: "SDR_MATRIX_MULTIPLY",
      A,
      B,
      dim
    }, options);
  }

  /**
   * Offloads simplicial topological incidence reduction.
   */
  reduceTopologicalIncidence(batches, options = {}) {
    return this.dispatchCompute({
      type: "TOPOLOGICAL_REDUCTION",
      batches
    }, options);
  }

  /**
   * Offloads batch Hamming distance calculations.
   */
  computeBatchHamming(query, candidates, options = {}) {
    return this.dispatchCompute({
      type: "BITWISE_HAMMING_DISTANCE",
      query,
      candidates
    }, options);
  }

  resolveComputeTask(taskId, result, durationMs) {
    return this._settleComputeTask(taskId, null, result, durationMs);
  }

  rejectComputeTask(taskId, error) {
    return this._settleComputeTask(taskId, error instanceof Error ? error : new Error(String(error)));
  }

  /**
   * Starts the metabolic heartbeat loop.
   */
  start(initialDelay = 250) {
    if (this._destroyed) return;
    this._started = true;
    this._paused = false;
    this._initialDelay = Math.max(0, Number(initialDelay) || 0);
    this._scheduleHeartbeat(this._initialDelay);
  }

  pause() {
    if (this._destroyed) return;
    this._paused = true;
    if (this._channelTimer) {
      clearTimeout(this._channelTimer);
      this._channelTimer = null;
    }
    if (this._fallbackTimer) {
      clearTimeout(this._fallbackTimer);
      this._fallbackTimer = null;
    }
    if (this._isWorkerTier() && this.worker) {
      try { this.worker.postMessage({ type: "PAUSE" }); }
      catch (error) { this._handleWorkerFailure(error, this._workerSource); }
    }
  }

  resume() {
    if (this._destroyed) return;
    this._started = true;
    this._paused = false;
    this._scheduleHeartbeat(250);
  }

  startFallbackLoop(delay = 250) {
    if (this._destroyed || this._paused || !this._started) return;
    if (this._fallbackTimer) clearTimeout(this._fallbackTimer);

    this._fallbackTimer = setTimeout(async () => {
      this._fallbackTimer = null;
      if (this._destroyed || this._paused || !this._started) return;
      if (typeof window !== "undefined" && window.isPaused) {
        this._fallbackTimer = setTimeout(() => this.startFallbackLoop(1000), 1000);
        return;
      }

      try {
        this.agent.tick();
        if (this.agent.scheduler) {
          await this.agent.scheduler.orchestrate();
        }
        if (this.agent?.governor && typeof this.agent.governor.recordYield === "function") {
          this.agent.governor.recordYield("EVENT_LOOP_YIELD");
        }
      } catch (e) {
        ErrorHandler.handleError("CognitionWorkerBridge", e, { action: "fallbackLoop" });
      }

      if (this._destroyed || this._paused || !this._started || !this.agent) return;
      const metrics = this.agent.metaprocess?.metrics;
      const load = metrics?.load || 0.2;
      const nextDelay = 250 + load * 350;
      this.startFallbackLoop(nextDelay);
    }, delay);
  }

  destroyWorker() {
    this.isWorkerActive = false;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch (e) {}
      this.worker = null;
    }
    if (this.workerUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(this.workerUrl);
      } catch (e) {}
      this.workerUrl = null;
    }
  }

  destroy() {
    this._destroyed = true;
    this._started = false;
    this._paused = true;
    this._rejectPendingComputeTasks(new Error("Bridge destroyed"));
    this.destroyWorker();

    if (this.messageChannel) {
      try {
        this.messageChannel.port1.close();
        this.messageChannel.port2.close();
      } catch (e) {}
      this.messageChannel = null;
    }

    if (this._channelTimer) {
      clearTimeout(this._channelTimer);
      this._channelTimer = null;
    }
    if (this._fallbackTimer) {
      clearTimeout(this._fallbackTimer);
      this._fallbackTimer = null;
    }

    this._pendingTasks.clear();
    this.agent = null;
  }
}
