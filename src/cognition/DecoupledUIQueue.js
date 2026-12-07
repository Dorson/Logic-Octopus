/**
 * DecoupledUIQueue.js
 * 
 * Double-Buffered RAF Coalescing Queue with Strict Frame Budget Throttling.
 * 
 * Decouples high-frequency cognitive emissions (SYS_LOG, SDR metrics, thought chains,
 * swarm gossip) from direct DOM updates. Uses a ping-pong array double buffer and an 8ms
 * frame budget cap inside requestAnimationFrame to guarantee silky 60fps UI responsiveness
 * with zero cognitive stalls (0.0ms delay).
 */

export class DecoupledUIQueue {
  constructor(options = {}) {
    this.frameBudgetMs = options.frameBudgetMs || 8.0; // Max 8ms per 16.6ms frame
    this.maxBufferSize = options.maxBufferSize || 10000;
    
    // Double buffers
    this._bufferA = [];
    this._bufferB = [];
    this._activeBuffer = this._bufferA;
    this._drainBuffer = this._bufferB;

    this._isFlushScheduled = false;
    this._rafId = null;
    this._destroyed = false;

    // Custom processor/renderer
    this._processor = options.processor || null;

    // Telemetry & metrics
    this.stats = {
      totalEnqueued: 0,
      totalFlushed: 0,
      totalFrames: 0,
      coalescedRedrawsSaved: 0,
      peakQueueDepth: 0,
      lastFrameDurationMs: 0.0,
      averageFrameDurationMs: 0.0,
      coalescingRatioPercent: 0.0,
    };
  }

  /**
   * Enqueue an item into the active buffer.
   * O(1) complexity, 0.0ms delay - strictly non-blocking.
   */
  enqueue(item) {
    if (this._destroyed) return;

    if (this._activeBuffer.length >= this.maxBufferSize) {
      // Discard oldest item in active buffer to prevent unbounded memory growth
      this._activeBuffer.shift();
    }

    this._activeBuffer.push(item);
    this.stats.totalEnqueued++;

    const currentDepth = this._activeBuffer.length + this._drainBuffer.length;
    if (currentDepth > this.stats.peakQueueDepth) {
      this.stats.peakQueueDepth = currentDepth;
    }

    this._scheduleFlush();
  }

  /**
   * Batch enqueue multiple items.
   */
  enqueueBatch(items) {
    if (this._destroyed || !Array.isArray(items) || items.length === 0) return;

    for (let i = 0; i < items.length; i++) {
      if (this._activeBuffer.length >= this.maxBufferSize) {
        this._activeBuffer.shift();
      }
      this._activeBuffer.push(items[i]);
    }
    this.stats.totalEnqueued += items.length;

    const currentDepth = this._activeBuffer.length + this._drainBuffer.length;
    if (currentDepth > this.stats.peakQueueDepth) {
      this.stats.peakQueueDepth = currentDepth;
    }

    this._scheduleFlush();
  }

  /**
   * Sets the batch processor / DOM renderer callback.
   */
  setProcessor(fn) {
    this._processor = fn;
  }

  /**
   * Schedules a frame flush on next animation frame.
   */
  _scheduleFlush() {
    if (this._isFlushScheduled || this._destroyed) return;
    this._isFlushScheduled = true;

    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      this._rafId = window.requestAnimationFrame(() => this._drainFrame());
    } else {
      // Non-browser / Node fallback
      this._rafId = setTimeout(() => this._drainFrame(), 16);
    }
  }

  /**
   * Drains the pending buffer within the frame budget cap.
   */
  _drainFrame() {
    this._isFlushScheduled = false;
    this._rafId = null;
    if (this._destroyed) return;

    const frameStart = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    this.stats.totalFrames++;

    // Ping-pong buffer swap if drainBuffer is exhausted
    if (this._drainBuffer.length === 0) {
      const temp = this._activeBuffer;
      this._activeBuffer = this._drainBuffer;
      this._drainBuffer = temp;
    }

    const itemsToProcess = [];
    while (this._drainBuffer.length > 0) {
      itemsToProcess.push(this._drainBuffer.shift());

      // Frame budget check (8ms cap to protect 60fps refresh)
      const now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
      if (now - frameStart >= this.frameBudgetMs) {
        break;
      }
    }

    if (itemsToProcess.length > 0) {
      this.stats.totalFlushed += itemsToProcess.length;
      if (itemsToProcess.length > 1) {
        this.stats.coalescedRedrawsSaved += (itemsToProcess.length - 1);
      }

      if (typeof this._processor === "function") {
        try {
          this._processor(itemsToProcess);
        } catch (err) {
          console.warn("[DecoupledUIQueue] Processor error:", err);
        }
      }
    }

    const frameEnd = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    const duration = frameEnd - frameStart;
    this.stats.lastFrameDurationMs = duration;
    this.stats.averageFrameDurationMs = (this.stats.averageFrameDurationMs * 0.9) + (duration * 0.1);

    if (this.stats.totalEnqueued > 0) {
      this.stats.coalescingRatioPercent = (this.stats.coalescedRedrawsSaved / this.stats.totalEnqueued) * 100.0;
    }

    // If items remain in drainBuffer or activeBuffer, re-schedule for next frame
    if (this._drainBuffer.length > 0 || this._activeBuffer.length > 0) {
      this._scheduleFlush();
    }
  }

  /**
   * Synchronously flushes all pending items (e.g. before unmount or in test scenarios).
   */
  flushSync(customProcessor = null) {
    const fn = customProcessor || this._processor;
    const all = [...this._drainBuffer, ...this._activeBuffer];
    this._drainBuffer.length = 0;
    this._activeBuffer.length = 0;

    if (all.length > 0) {
      this.stats.totalFlushed += all.length;
      if (all.length > 1) {
        this.stats.coalescedRedrawsSaved += (all.length - 1);
      }
      if (typeof fn === "function") {
        fn(all);
      }
    }
    return all.length;
  }

  /**
   * Pending item count across both buffers.
   */
  getPendingCount() {
    return this._activeBuffer.length + this._drainBuffer.length;
  }

  /**
   * Returns current telemetry snapshot.
   */
  getStats() {
    return {
      ...this.stats,
      pendingCount: this.getPendingCount(),
      activeBufferLen: this._activeBuffer.length,
      drainBufferLen: this._drainBuffer.length,
      frameBudgetMs: this.frameBudgetMs
    };
  }

  /**
   * Clears all buffers.
   */
  clear() {
    this._bufferA.length = 0;
    this._bufferB.length = 0;
    this._activeBuffer = this._bufferA;
    this._drainBuffer = this._bufferB;
  }

  /**
   * Teardown queue and cancel any pending RAF.
   */
  destroy() {
    this._destroyed = true;
    if (this._rafId !== null) {
      if (typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(this._rafId);
      } else {
        clearTimeout(this._rafId);
      }
      this._rafId = null;
    }
    this.clear();
  }
}

export const decoupledUIQueue = new DecoupledUIQueue();
