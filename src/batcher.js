import { VM } from "./core/VM.js";
import { RingQueue } from "./core/utils.js";

export class AsyncFrameBatcher {
  constructor(budgetMs = 10) {
    this.baseBudget = budgetMs;
    this.budget = budgetMs;
    this.q = new RingQueue(65536);
    this.asyncWaitQueue = new RingQueue(65536);
    this.bitOpQueue = new RingQueue(65536);
    this.running = false;
    this.isProcessing = false;
    this.stats = { frames: 0, ops: 0, totalMs: 0, hist: [] };
    
    // Fallback for environments without MessageChannel
    if (typeof MessageChannel !== "undefined") {
      this.ch = new MessageChannel();
      this.ch.port1.onmessage = () => this._process();
    }
    
    this.tickCount = 0;
    this.lastProcessTime = performance.now();
    this.keyedTasks = new Set();
    this.activeAsyncCount = 0;
    this.maxConcurrentAsync = 8;

    // Safety watchdog timer: ensure batcher is never permanently stuck
    if (typeof setInterval !== "undefined") {
      setInterval(() => {
        if (this.queueDepth > 0 && performance.now() - this.lastProcessTime > 400 && !this.isProcessing) {
          this.running = false;
          this._trigger();
        }
      }, 500);
    }

    if (typeof window !== "undefined" && window.Profiler && typeof window.Profiler.registerEscapeHandler === "function") {
      window.Profiler.registerEscapeHandler((reason) => {
        const prevDepth = this.queueDepth;
        if (prevDepth > 0) {
          this.clear();
          console.warn(
            `[BATCHER ESCAPE] Cleared ${prevDepth} micro-task(s) from AsyncFrameBatcher due to stall escape (${reason})`,
            { prevQueueDepth: prevDepth, reason }
          );
        }
      });
    }

    // Mobile optimization: detect low-end devices
    const isMobile = typeof navigator !== "undefined" && /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
    if (isMobile || cores <= 4) {
      this.baseBudget = Math.max(4, Math.floor(budgetMs / 2));
      this.budget = this.baseBudget;
    }
  }

  get queueDepth() {
    return this.q.length + this.bitOpQueue.length + this.asyncWaitQueue.length;
  }

  // Only work that the processor can dequeue now. asyncWaitQueue tasks are
  // intentionally excluded because they are blocked by activeAsyncCount.
  get runnableQueueDepth() {
    return this.q.length + this.bitOpQueue.length;
  }

  get avgOps() {
    return this.stats.frames ? Math.round(this.stats.ops / this.stats.frames) : 0;
  }

  clear() {
    this.q.clear();
    this.bitOpQueue.clear();
    this.asyncWaitQueue.clear();
    this.keyedTasks.clear();
    this.activeAsyncCount = 0;
    this.running = false;
    this.isProcessing = false;
  }

  push(fn) {
    this.q.push(fn);
    this._trigger();
  }

  pushAll(fns) {
    if (!fns || !fns.length) return;
    for (let i = 0; i < fns.length; i++) this.q.push(fns[i]);
    this._trigger();
  }

  pushKeyed(key, fn) {
    if (this.keyedTasks.has(key)) return false;
    this.keyedTasks.add(key);
    
    // Preserve async indication if possible
    const isAsync = fn.isAsync || fn.constructor?.name === "AsyncFunction";
    
    const wrappedFn = () => {
      try {
        const res = fn();
        if (res instanceof Promise || (res && typeof res.then === "function")) {
          // It's a Promise/Thenable - wait for it to settle before allowing key again
          Promise.resolve(res)
            .finally(() => this.keyedTasks.delete(key))
            .catch(() => {});
          return res;
        } else {
          // Sync function, delete key immediately
          this.keyedTasks.delete(key);
          return res;
        }
      } catch (e) {
        this.keyedTasks.delete(key);
        throw e;
      }
    };
    wrappedFn.isAsync = isAsync;
    
    this.q.push(wrappedFn);
    this._trigger();
    return true;
  }

  pushBitOp(op, a, b, out, len) {
    this.bitOpQueue.push({ op, a, b, out, len });
    this._trigger();
  }

  _trigger() {
    if (!this.running && !this.isProcessing) {
      this.running = true;
      this._schedule();
    }
  }

  _schedule() {
    if (this.queueDepth === 0) {
      this.running = false;
      return;
    }
    
    this.tickCount++;
    const vmStress = typeof VM !== "undefined" && VM ? VM.stress : 0;
    
    // Scale budget down during high VM stress to yield to render/UI
    const delay = vmStress > 0.4 ? Math.floor(vmStress * 15) : 0;

    const fire = () => {
      if (this.ch) {
        this.ch.port2.postMessage(null);
      } else {
        setTimeout(() => this._process(), 0);
      }
    };

    if (delay > 0) {
      setTimeout(fire, delay);
      return;
    }

    // High queue depth drains immediately via microtask/channel
    if (this.queueDepth > 50) {
      fire();
      return;
    }

    // Every 4th tick, try to align with requestAnimationFrame to yield cleanly to the browser
    if (this.tickCount % 4 === 0 && typeof requestAnimationFrame !== "undefined") {
      let fired = false;
      const fallbackTimer = setTimeout(() => {
        if (!fired) {
          fired = true;
          fire();
        }
      }, 25);
      requestAnimationFrame(() => {
        if (!fired) {
          fired = true;
          clearTimeout(fallbackTimer);
          fire();
        }
      });
      return;
    }

    fire();
  }

  _processBitOps(maxOps = 100) {
    if (this.bitOpQueue.length === 0) return 0;
    let ops = 0;
    const limit = Math.min(maxOps, this.bitOpQueue.length);
    for (let i = 0; i < limit; i++) {
      const item = this.bitOpQueue.shift();
      if (!item) continue;
      const { op, a, b, out, len } = item;
      try {
        if (op === 0) {
          for (let j = 0; j < len; j++) out[j] = a[j] & b[j];
        } else if (op === 1) {
          for (let j = 0; j < len; j++) out[j] = a[j] | b[j];
        } else if (op === 2) {
          for (let j = 0; j < len; j++) out[j] = a[j] ^ b[j];
        } else if (op === 3) {
          for (let j = 0; j < len; j++) out[j] = a[j] & ~b[j];
        }
      } catch(e) {}
      ops++;
    }
    return ops;
  }

  _drainAsyncWaitQueue() {
    while (this.asyncWaitQueue.length > 0 && this.activeAsyncCount < this.maxConcurrentAsync) {
      const fn = this.asyncWaitQueue.shift();
      if (fn) this.q.push(fn);
    }
  }

  _process() {
    if (this.isProcessing) return;
    this.isProcessing = true;
    this.lastProcessTime = performance.now();
    const start = this.lastProcessTime;

    let ops = 0;
    try {
      this._drainAsyncWaitQueue();

      // Dynamic budget scaling
      const vmStress = typeof VM !== "undefined" && VM ? VM.stress : 0;
      
      if (this.queueDepth > 1000 || this.bitOpQueue.length > 2000) {
        this.baseBudget = Math.min(14, this.baseBudget + 0.5);
      } else if (this.queueDepth > 200 || this.bitOpQueue.length > 500) {
        this.baseBudget = Math.min(12, this.baseBudget + 0.5);
      } else if (this.queueDepth < 20 && this.bitOpQueue.length < 50) {
        this.baseBudget = Math.max(8, this.baseBudget - 0.5);
      }

      let currentBudget = this.baseBudget * (1 - vmStress * 0.3);
      if (this.queueDepth > 100) currentBudget = Math.min(14, Math.max(currentBudget, 10));

      ops += this._processBitOps(100);
      
      let taskCount = 0;
      const maxTaskLimit = this.queueDepth > 500 ? 1500 : 500;
      let scanned = 0;

      while (
        this.q.length > 0 &&
        scanned < 10000 &&
        performance.now() - start < currentBudget &&
        taskCount < maxTaskLimit
      ) {
        const fn = this.q.shift();
        if (!fn) continue;
        scanned++;

        const isAsync = fn.isAsync || fn.constructor?.name === "AsyncFunction";
        if (isAsync && this.activeAsyncCount >= this.maxConcurrentAsync) {
          this.asyncWaitQueue.push(fn);
          continue; // Defer async tasks, look for sync tasks
        }

        taskCount++;
        ops++;

        try {
          const res = fn();
          if (res instanceof Promise || (res && typeof res.then === "function")) {
            fn.isAsync = true;
            this.activeAsyncCount++;
            let settled = false;

            const releaseSlot = () => {
              if (settled) return;
              settled = true;
              this.activeAsyncCount = Math.max(0, this.activeAsyncCount - 1);
              this._drainAsyncWaitQueue();
              if (this.queueDepth > 0 && !this.running && !this.isProcessing) {
                this.running = true;
                this._schedule();
              }
            };

            const watchdog = setTimeout(() => {
              console.warn("[BATCHER WATCHDOG] Async task timed out after 15s; released concurrency slot.");
              releaseSlot();
            }, 15000);

            Promise.resolve(res)
              .catch(e => console.error("Async Error in batcher:", e?.stack || e))
              .finally(() => {
                clearTimeout(watchdog);
                releaseSlot();
              });

            if (this.activeAsyncCount >= this.maxConcurrentAsync) {
              // We've hit concurrency limit, but we can continue the while-loop 
              // to process purely synchronous tasks from this.q!
            }
          }
        } catch (e) {
          console.error("Error executing task in AsyncFrameBatcher:", e?.stack || e);
        }
      }

      const elapsed = Math.max(0.1, performance.now() - start);
      
      this.stats.frames++;
      this.stats.ops += ops;
      this.stats.totalMs += elapsed;
      this.stats.hist.push(ops);
      if (this.stats.hist.length > 30) this.stats.hist.shift();
      
    } catch (err) {
      console.error("Error in AsyncFrameBatcher._process:", err);
    } finally {
      this.isProcessing = false;
      this._drainAsyncWaitQueue();

      if (this.queueDepth > 0) {
        if (this.activeAsyncCount >= this.maxConcurrentAsync && this.q.length === 0 && this.bitOpQueue.length === 0) {
          // Pause scheduling microtasks if concurrency limit is maxed and NO sync tasks or bitops remain
          this.running = false;
          // When a Promise settles, it will call releaseSlot() -> this._schedule()
        } else {
          this._schedule();
        }
      } else {
        this.running = false;
      }
    }
  }

  async flush() {
    this._processBitOps(Infinity);
    let count = 0;
    this._drainAsyncWaitQueue();
    while ((this.q.length || this.asyncWaitQueue.length) && count++ < 500) {
      try {
        this._drainAsyncWaitQueue();
        const fn = this.q.shift();
        if (!fn) continue;
        const res = fn();
        if (res instanceof Promise || (res && typeof res.then === "function")) {
          await Promise.resolve(res).catch(() => {});
        }
      } catch (e) {}
    }
  }

  getTelemetry() {
    return {
      queueLength: this.q.length,
      bitOpQueueLength: this.bitOpQueue.length,
      budgetMs: Number(this.budget.toFixed(1)),
      baseBudgetMs: Number(this.baseBudget.toFixed(1)),
      running: this.running,
      avgOpsPerFrame: this.avgOps,
      totalProcessedOps: this.stats.ops
    };
  }
}
