import { RingQueue, Profiler, Sys } from "./utils.js";
import { bus } from "./bus.js";
import { GlobalFreezeDetector } from "./FreezeDetector.js";
import { processManager, ProcessState } from "./ProcessManager.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};


class ComputroniumVM {
  constructor() {
    this.q = new RingQueue(8192);
    this.asyncWaitQueue = new RingQueue(8192);
    this.stress = 0;
    this.running = false;
    
    // Hardware-adaptive base budget (4ms on low-end/mobile, up to 10ms on desktop)
    const isMobile =
      typeof navigator !== "undefined" &&
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
        navigator.userAgent || ""
      );
    const cores =
      (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
    this.baseBdg = isMobile || cores <= 4 ? 6 : 10;
    this.errorCount = 0;
    this.activeAsyncCount = 0;
    this.maxAsyncConcurrency = isMobile ? 4 : 8; // Prevent async promise flooding
    this.tickCounter = 0;
    this.taskIdCounter = 0;
    this.workerTaskId = 0;
    this.workerPool = null;
    this.workerCallbacks = null;
    this.workerQueue = [];
    this.workerQueueLimit = 128;
    this.workerTaskTimeoutMs = 30000;
    this.workerPoolSize = 0;
    this.workerScriptUrl = null;

    this.hasWorkers = typeof Worker !== "undefined";
    this.hasIdleCallback = typeof requestIdleCallback !== "undefined";
    this.hasMessageChannel = typeof MessageChannel !== "undefined";

    this.lastLoopTimestamp = performance.now();

    if (this.hasMessageChannel) {
      this.ch = new MessageChannel();
      this.ch.port1.onmessage = () => this.loop();
    }

    if (typeof Profiler !== "undefined" && typeof Profiler.registerEscapeHandler === "function") {
      Profiler.registerEscapeHandler((reason) => this.escapeStall(reason));
    }

    // Safety Heartbeat Watchdog: ensure queue is never stuck if items exist
    if (typeof setInterval !== "undefined") {
      setInterval(() => {
        if (this.q.length > 0) {
          const now = performance.now();
          if (!this.running || (now - this.lastLoopTimestamp) > 400) {
            this.running = true;
            this._scheduleNext();
          }
        }
      }, 800);
    }
  }

  escapeStall(reason = "UNKNOWN") {
    const droppedTasks = this.q.length + this.asyncWaitQueue.length;
    // Only purge excessive backlog if queue is huge, otherwise just reset stress and activeAsyncCount
    if (droppedTasks > 100) {
      this.q.clear();
      this.asyncWaitQueue.clear();
      UI.log("SYS", `[VM ESCAPE] Purged ${droppedTasks} task(s) from VM queue (${reason}).`);
    } else if (droppedTasks > 0) {
      UI.log("SYS", `[VM ESCAPE] Throttling VM to recover from stall (${reason}).`);
    }

    const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
    console.warn(
      `%c[VM SCHEDULER ESCAPE] ${droppedTasks > 100 ? `Purged ${droppedTasks} task(s) from VM queue` : "Throttling VM scheduler"} (${reason})`,
      "color: #ff9900; font-weight: bold; font-size: 12px;",
      {
        reason,
        droppedTasks,
        remainingQueueLength: this.q.length + this.asyncWaitQueue.length,
        stress: this.stress,
        activeAsyncCount: this.activeAsyncCount,
        memory: mem,
      }
    );

    this.stress = 0;
    // In-flight promises cannot be forcibly cancelled here. Keep their slots
    // accounted until they actually settle.
    this.running = false;
    
    // Automatically attempt a delayed recovery if tasks remain
    this._drainAsyncWaitQueue();
    if (this.q.length > 0) {
      this.running = true;
      this._scheduleDelayed(50);
    }
  }

  _drainAsyncWaitQueue() {
    while (
      this.asyncWaitQueue.length > 0 &&
      this.activeAsyncCount < this.maxAsyncConcurrency
    ) {
      const t = this.asyncWaitQueue.shift();
      if (t) {
        this.q.push(t);
      }
    }
  }

  _scheduleNext() {
    this.tickCounter++;
    // Frequently yield to requestAnimationFrame to guarantee smooth 60fps frame rendering
    if (this.tickCounter % 4 === 0 && typeof requestAnimationFrame !== "undefined") {
      let fired = false;
      const fallbackTimer = setTimeout(() => {
        if (!fired) {
          fired = true;
          this.loop();
        }
      }, 25);
      requestAnimationFrame(() => {
        if (!fired) {
          fired = true;
          clearTimeout(fallbackTimer);
          this.loop();
        }
      });
      return;
    }

    if (this.hasMessageChannel && this.stress < 0.4) {
      this.ch.port2.postMessage(null);
    } else {
      const delay = this.stress > 0.1 ? Math.floor(this.stress * 30) : 4;
      setTimeout(() => this.loop(), delay);
    }
  }

  _scheduleDelayed(delay) {
    setTimeout(() => this.loop(), delay);
  }

  schedule(fn, name = "Task", options = {}) {
    const pid = options.pid || ++this.taskIdCounter;
    this.q.push({ fn, name, id: pid, options });
    const now = performance.now();
    // Watchdog: If VM thinks it is running, but hasn't ticked in over 300ms, recover automatically
    if (this.running && (now - this.lastLoopTimestamp) > 300) {
      this.running = false;
    }
    if (!this.running) {
      this.running = true;
      this._scheduleNext();
    }
    return pid;
  }

  initWorkerPool() {
    if (!this.hasWorkers || this.workerPool) return;
    this.workerPool = [];
    this.workerCallbacks = new Map();
    this.workerQueue = this.workerQueue || [];
    this.workerTaskId = this.workerTaskId || 0;

    // Workers receive pure-function jobs with immutable payload snapshots.
    // One active job per worker bounds internal message queues and makes
    // timeout/termination ownership unambiguous.
    const workerScript = `
      self.onmessage = async function(e) {
        const { id, fnStr, payload } = e.data;
        try {
          const fn = new Function('return ' + fnStr)();
          const result = await fn(payload);
          self.postMessage({ id, result, success: true });
        } catch (err) {
          self.postMessage({
            id,
            error: err && err.message ? err.message : String(err),
            success: false
          });
        }
      };
    `;

    try {
      const blob = new Blob([workerScript], { type: "application/javascript" });
      this.workerScriptUrl = URL.createObjectURL(blob);
      const cores =
        (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 2;
      this.workerPoolSize = Math.min(2, Math.max(1, cores - 1));

      for (let i = 0; i < this.workerPoolSize; i++) {
        try {
          this._createWorkerRecord();
        } catch (error) {
          console.warn("Worker creation failed:", error);
          break;
        }
      }
      this.hasWorkers = this.workerPool.length > 0;
    } catch (error) {
      console.warn("Web Worker pool initialization failed, using single-thread fallback:", error);
      this.hasWorkers = false;
    }
  }

  _createWorkerRecord() {
    if (!this.workerScriptUrl || typeof Worker === "undefined") {
      throw new Error("Worker runtime is unavailable");
    }

    const record = {
      worker: new Worker(this.workerScriptUrl),
      busy: false,
      activeJob: null,
      failed: false,
    };

    record.worker.onmessage = (event) => {
      const job = record.activeJob;
      const data = event?.data || {};
      if (!job || data.id !== job.id) {
        // A stale or foreign message must never settle a different task.
        console.warn("[VM WORKER] Ignoring stale worker result:", data.id);
        return;
      }

      if (data.success) {
        this._completeWorkerJob(record, job, null, data.result);
      } else {
        this._completeWorkerJob(
          record,
          job,
          new Error(data.error || `Worker task ${job.id} failed`)
        );
      }
    };

    record.worker.onerror = (event) => {
      const message = event?.message || "Worker execution error";
      this._failWorkerRecord(record, new Error(message));
    };

    record.worker.onmessageerror = () => {
      this._failWorkerRecord(record, new Error("Worker message deserialization failed"));
    };

    this.workerPool.push(record);
    return record;
  }

  _makeWorkerAbortError(reason = "Worker task aborted") {
    const error = new Error(String(reason));
    error.name = "AbortError";
    return error;
  }

  _removeWorkerAbortListener(job) {
    if (job?.signal && job.abortHandler) {
      job.signal.removeEventListener("abort", job.abortHandler);
      job.abortHandler = null;
    }
  }

  _completeWorkerJob(record, job, error = null, result = undefined) {
    if (!record || record.activeJob !== job) return false;

    if (job.timeoutId !== null) {
      clearTimeout(job.timeoutId);
      job.timeoutId = null;
    }
    if (this.workerCallbacks) this.workerCallbacks.delete(job.id);
    this._removeWorkerAbortListener(job);

    record.activeJob = null;
    record.busy = false;

    if (error) job.reject(error);
    else job.resolve(result);

    this._dispatchWorkerQueue();
    return true;
  }

  _failWorkerRecord(record, error) {
    if (!record || record.failed) return;
    record.failed = true;

    const job = record.activeJob;
    if (job) {
      if (job.timeoutId !== null) {
        clearTimeout(job.timeoutId);
        job.timeoutId = null;
      }
      if (this.workerCallbacks) this.workerCallbacks.delete(job.id);
      this._removeWorkerAbortListener(job);
    }

    try {
      record.worker?.terminate();
    } catch (_) {}

    this.workerPool = (this.workerPool || []).filter((item) => item !== record);
    record.activeJob = null;
    record.busy = false;

    if (job) job.reject(error);

    // Replace a failed/terminated worker when possible. A job that failed in a
    // worker is rejected, not silently replayed: generic jobs are not assumed
    // to be idempotent.
    if (this.hasWorkers && this.workerPool.length < this.workerPoolSize) {
      try {
        this._createWorkerRecord();
      } catch (replacementError) {
        console.warn("Could not replace failed worker:", replacementError);
      }
    }

    if (this.workerPool.length === 0) {
      this.hasWorkers = false;
      const pending = this.workerQueue.splice(0);
      for (const queuedJob of pending) {
        this._removeWorkerAbortListener(queuedJob);
        this._runHeavyTaskFallback(queuedJob);
      }
    } else {
      this._dispatchWorkerQueue();
    }
  }

  _dispatchWorkerQueue() {
    if (!this.workerPool || this.workerPool.length === 0) {
      const pending = this.workerQueue.splice(0);
      for (const job of pending) {
        this._removeWorkerAbortListener(job);
        this._runHeavyTaskFallback(job);
      }
      return;
    }

    for (const record of this.workerPool) {
      if (this.workerQueue.length === 0) break;
      if (record.failed || record.busy) continue;

      const job = this.workerQueue.shift();
      if (job.signal?.aborted) {
        this._removeWorkerAbortListener(job);
        job.reject(this._makeWorkerAbortError(job.signal.reason));
        continue;
      }

      record.busy = true;
      record.activeJob = job;
      job.record = record;
      this.workerCallbacks.set(job.id, job);

      try {
        record.worker.postMessage({
          id: job.id,
          fnStr: job.fallbackFn.toString(),
          payload: job.payload,
        });
      } catch (error) {
        // Structured-clone errors can be recoverable on the local fallback.
        record.activeJob = null;
        record.busy = false;
        this.workerCallbacks.delete(job.id);
        this._removeWorkerAbortListener(job);
        this._runHeavyTaskFallback(job);
        continue;
      }

      const timeoutMs = job.timeoutMs;
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        job.timeoutId = setTimeout(() => {
          this._failWorkerRecord(
            record,
            new Error(`Worker task [${job.taskName}] timed out after ${timeoutMs}ms and its worker was terminated.`)
          );
        }, timeoutMs);
      }
    }
  }

  _runHeavyTaskFallback(job) {
    this._removeWorkerAbortListener(job);
    if (job.signal?.aborted) {
      job.reject(this._makeWorkerAbortError(job.signal.reason));
      return;
    }

    this.schedule(async () => {
      try {
        const result = await job.fallbackFn(job.payload, job.signal || null);
        if (job.signal?.aborted) {
          throw this._makeWorkerAbortError(job.signal.reason);
        }
        job.resolve(result);
      } catch (error) {
        job.reject(error);
      }
    }, job.taskName);
  }

  runHeavyTask(taskName, payload, fallbackFn, options = {}) {
    return new Promise((resolve, reject) => {
      if (typeof fallbackFn !== "function") {
        reject(new TypeError("runHeavyTask requires a fallback function"));
        return;
      }

      const job = {
        id: ++this.workerTaskId,
        taskName: String(taskName || "HeavyTask"),
        payload,
        fallbackFn,
        resolve,
        reject,
        signal: options?.signal || null,
        timeoutMs: options?.timeoutMs ?? this.workerTaskTimeoutMs,
        timeoutId: null,
        abortHandler: null,
        record: null,
      };

      if (job.signal?.aborted) {
        reject(this._makeWorkerAbortError(job.signal.reason));
        return;
      }

      if (this.hasWorkers) {
        if (!this.workerPool) this.initWorkerPool();
        if (this.workerPool && this.workerPool.length > 0) {
          if (this.workerQueue.length >= this.workerQueueLimit) {
            reject(new Error(`Worker queue is full (${this.workerQueueLimit} pending jobs).`));
            return;
          }

          if (job.signal) {
            job.abortHandler = () => {
              const queuedIndex = this.workerQueue.indexOf(job);
              if (queuedIndex >= 0) {
                this.workerQueue.splice(queuedIndex, 1);
                this._removeWorkerAbortListener(job);
                job.reject(this._makeWorkerAbortError(job.signal.reason));
                this._dispatchWorkerQueue();
                return;
              }
              const record = this.workerPool?.find((item) => item.activeJob === job);
              if (record) {
                this._failWorkerRecord(record, this._makeWorkerAbortError(job.signal.reason));
              }
            };
            job.signal.addEventListener("abort", job.abortHandler, { once: true });
          }

          this.workerQueue.push(job);
          this._dispatchWorkerQueue();
          return;
        }
      }

      // Single-thread fallback is cooperative only. Its task is not reported
      // complete until fallbackFn itself settles and observes any abort signal.
      this._runHeavyTaskFallback(job);
    });
  }

  async loop() {
    this.lastLoopTimestamp = performance.now();
    Profiler.start("VM.loop");
    const start = performance.now();

    // Drain any pending async tasks if concurrency slots are available
    this._drainAsyncWaitQueue();

    // Strictly bounded tick duration (max 8-10ms) to guarantee frame responsiveness
    const lim = Math.min(10, Sys.clamp(this.baseBdg * (1 - this.stress * 0.6), 2, 10));
    let tasksProcessedThisTick = 0;
    const maxTasksPerTick = 10;
    const maxScan = Math.min(this.q.length, 30);
    let scanned = 0;

    while (
      this.q.length && 
      scanned < maxScan &&
      performance.now() - start < lim && 
      tasksProcessedThisTick < maxTasksPerTick
    ) {
      const t = this.q.shift();
      if (!t) continue;
      scanned++;

      const isAsyncCandidate = t.isAsync || t.fn.constructor.name === "AsyncFunction";
      // A regular function can return a Promise or thenable. Since its return
      // type is unknown until invocation, conservatively apply async admission
      // control to every task when all async slots are occupied.
      if (this.activeAsyncCount >= this.maxAsyncConcurrency) {
        this.asyncWaitQueue.push(t);
        continue;
      }

      tasksProcessedThisTick++;
      const taskLabel = `VMTask:${t.name || "Anonymous"}`;
      const tStart = performance.now();
      let freezeProcessToken = null;

      try {
        Profiler.start(taskLabel, "", isAsyncCandidate);
        freezeProcessToken = GlobalFreezeDetector.startProcess(taskLabel);
        const r = t.fn();

        if (r && typeof r.then === "function") {
          t.isAsync = true; // Mark for future re-enqueues
          this.activeAsyncCount++;
          if (Profiler && typeof Profiler.setAsync === "function") {
            Profiler.setAsync(taskLabel);
          }
          const isIntentionalLongTask = /sleep|consolidat|flywheel|hypothesis|forag|goal|benchmark|debate|explor|reflect|autonom|reason|ponder|meditat|weave|dream/i.test(t.name || taskLabel);
          const watchdogTimeout = isIntentionalLongTask ? 45000 : 15000;
          let resolved = false;
          let watchdogExpired = false;
          const asyncTimer = setTimeout(() => {
            if (!resolved) {
              watchdogExpired = true;
              GlobalFreezeDetector.markCheckpoint("WATCHDOG_TIMEOUT_STILL_RUNNING", freezeProcessToken);
              console.warn(`[VM WATCHDOG] Async task '${taskLabel}' exceeded ${(watchdogTimeout / 1000).toFixed(0)}s. It remains active; retaining its concurrency slot until the promise settles.`);
            }
          }, watchdogTimeout);

          Promise.resolve(r).then(() => {
            if (!resolved) {
              resolved = true;
              clearTimeout(asyncTimer);
              this.activeAsyncCount = Math.max(0, this.activeAsyncCount - 1);
              this._drainAsyncWaitQueue();
              GlobalFreezeDetector.endProcess(freezeProcessToken);
              Profiler.end(taskLabel, true);
              if (watchdogExpired) {
                console.warn(`[VM WATCHDOG] Async task '${taskLabel}' settled after its watchdog deadline; concurrency slot safely released now.`);
              }
              const dur = performance.now() - tStart;
              const warnThreshold = isIntentionalLongTask ? 45000 : 15000;
              if (dur > warnThreshold) {
                const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
                console.warn(
                  `[VM SCHEDULER] Long asynchronous task '${taskLabel}' completed in ${dur.toFixed(1)}ms`,
                  {
                    taskName: t.name,
                    durationMs: Number(dur.toFixed(1)),
                    vmQueueLength: this.q.length + this.asyncWaitQueue.length,
                    vmStress: this.stress,
                    memory: mem,
                  }
                );
                bus.emit("SYS_LOG", {
                  type: "WARN",
                  msg: `[LONG ASYNC TASK] ${taskLabel} completed in ${dur.toFixed(1)}ms`,
                });
              }
              if ((this.q.length > 0 || this.asyncWaitQueue.length > 0) && !this.running) {
                this.running = true;
                this._scheduleNext();
              }
            }
          }).catch((err) => {
            if (!resolved) {
              resolved = true;
              clearTimeout(asyncTimer);
              this.activeAsyncCount = Math.max(0, this.activeAsyncCount - 1);
              this._drainAsyncWaitQueue();
              GlobalFreezeDetector.endProcess(freezeProcessToken);
              Profiler.end(taskLabel, true);
              UI.log("ERR", `Async Task [${t.name}] Rejected: ${err?.message || err}`);
              this.errorCount++;
              if ((this.q.length > 0 || this.asyncWaitQueue.length > 0) && !this.running) {
                this.running = true;
                this._scheduleNext();
              }
            }
          });
        } else {
          GlobalFreezeDetector.endProcess(freezeProcessToken);
          Profiler.end(taskLabel, true);
          const dur = performance.now() - tStart;
          if (dur > 80) {
            const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
            console.warn(
              `[VM SCHEDULER] Long synchronous task '${taskLabel}' took ${dur.toFixed(1)}ms on main thread`,
              {
                taskName: t.name,
                durationMs: Number(dur.toFixed(1)),
                vmQueueLength: this.q.length + this.asyncWaitQueue.length,
                vmStress: this.stress,
                memory: mem,
              }
            );
            bus.emit("SYS_LOG", {
              type: "WARN",
              msg: `[LONG TASK] ${taskLabel} took ${dur.toFixed(1)}ms on main thread`,
            });
          }
        }
      } catch (e) {
        if (freezeProcessToken != null) {
          GlobalFreezeDetector.endProcess(freezeProcessToken);
        }
        Profiler.end(taskLabel, true);
        UI.log("ERR", `VM Task [${t.name}] threw: ${e?.message}`);
        this.errorCount++;
      }
    }

    // Periodic check for active process stalls (> 5.0s)
    Profiler.checkActiveStalls();

    const e = performance.now() - start;
    this.stress = e > this.baseBdg ? Math.min(1, this.stress + 0.03) : Math.max(0, this.stress - 0.01);
    if (this.stress > 0.95) {
      const now = performance.now();
      if (!this._lastStressWarn || now - this._lastStressWarn > 3000) {
        this._lastStressWarn = now;
        const mem = typeof Profiler !== "undefined" && Profiler.getMemStats ? Profiler.getMemStats() : null;
        console.warn(
          `[VM SCHEDULER OVERLOAD] Critical VM Stress: ${(this.stress * 100).toFixed(0)}%. Queue depth: ${this.q.length + this.asyncWaitQueue.length}, active async: ${this.activeAsyncCount}`,
          {
            stress: this.stress,
            queueLength: this.q.length + this.asyncWaitQueue.length,
            activeAsyncCount: this.activeAsyncCount,
            memory: mem,
          }
        );
      }
    }
    Profiler.end("VM.loop");

    this._drainAsyncWaitQueue();

    if (this.q.length || this.asyncWaitQueue.length) {
      // If all async slots are occupied and every remaining task is waiting
      // for admission, park the VM instead of polling. Promise settlement
      // drains the wait queue and restarts the loop.
      if (this.activeAsyncCount >= this.maxAsyncConcurrency && this.q.length === 0) {
        this.running = false;
      } else {
        const delay = this.stress > 0.1 ? Math.floor(this.stress * 30) : 0;
        if (delay > 0) {
          this._scheduleDelayed(delay);
        } else {
          this._scheduleNext();
        }
      }
    } else {
      this.running = false;
    }
  }
}

export const VM = new ComputroniumVM();
