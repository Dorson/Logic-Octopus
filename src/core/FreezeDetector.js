export class FreezeDetector {
  constructor() {
    this.worker = null;
    this.currentProcess = null;
    this.currentCheckpoint = "START";
    this.activeProcesses = new Map();
    this.processTokenCounter = 0;
    this.processStartTime = 0;
    this.checkpointStartTime = 0;
    this.isDocumentHidden = false;
    this.initWorker();
    this.initVisibilityListener();
  }

  initWorker() {
    if (typeof Worker === 'undefined') return;

    // The worker runs in a separate thread and monitors main thread responsiveness
    // and milestone checkmarks.
    const workerCode = `
      let lastPingTime = Date.now();
      let currentProcess = 'IDLE';
      let currentCheckpoint = 'INITIAL';
      let checkpointStartTime = Date.now();
      let checkpointHistory = []; // Ring buffer of last 8 checkmarks
      let checkInterval = null;
      let isPaused = false;
      let isFrozen = false;
      let freezeStartTime = 0;

      function recordCheckpoint(name) {
        const now = Date.now();
        if (currentCheckpoint && currentCheckpoint !== 'INITIAL') {
          const duration = now - checkpointStartTime;
          checkpointHistory.push({ name: currentCheckpoint, duration });
          if (checkpointHistory.length > 8) checkpointHistory.shift();
        }
        currentCheckpoint = name || 'UNKNOWN';
        checkpointStartTime = now;
      }

      self.onmessage = function(e) {
        const msg = e.data;
        if (msg.type === 'PING') {
          const now = Date.now();
          if (isFrozen) {
            const totalDuration = now - (freezeStartTime || lastPingTime);
            const cpDuration = now - checkpointStartTime;
            self.postMessage({
              type: 'FREEZE_RECOVERED',
              process: currentProcess,
              checkpoint: currentCheckpoint,
              checkpointDuration: cpDuration,
              duration: totalDuration,
              history: Array.from(checkpointHistory),
            });
            isFrozen = false;
            freezeStartTime = 0;
          }
          lastPingTime = now;
          if (msg.process) currentProcess = msg.process;
          if (msg.checkpoint) {
            if (msg.checkpoint !== currentCheckpoint) {
              recordCheckpoint(msg.checkpoint);
            }
          }
        } else if (msg.type === 'CHECKPOINT') {
          if (msg.process) currentProcess = msg.process;
          recordCheckpoint(msg.checkpoint);
        } else if (msg.type === 'PAUSE') {
          isPaused = true;
          isFrozen = false;
        } else if (msg.type === 'RESUME') {
          isPaused = false;
          isFrozen = false;
          lastPingTime = Date.now();
          freezeStartTime = 0;
        } else if (msg.type === 'STOP') {
          if (checkInterval) {
            clearInterval(checkInterval);
            checkInterval = null;
          }
        } else if (msg.type === 'START') {
          lastPingTime = Date.now();
          isPaused = false;
          isFrozen = false;
          if (!checkInterval) {
            checkInterval = setInterval(() => {
              if (isPaused) return;
              const now = Date.now();
              if (now - lastPingTime > 2000 && currentProcess !== 'IDLE') {
                if (!isFrozen) {
                  isFrozen = true;
                  freezeStartTime = lastPingTime;
                  const cpStall = now - checkpointStartTime;
                  const trace = checkpointHistory.map(c => c.name + ':' + c.duration + 'ms').join(' -> ');
                  console.error(
                    '[FREEZE DETECTED] Main thread stalled (>2s) in process:', currentProcess,
                    '| Active Checkmark:', currentCheckpoint, '(' + cpStall + 'ms)',
                    '| Milestone History:', trace || 'none'
                  );
                }
              }
            }, 1000);
          }
        }
      };
    `;

    try {
      const dataUri = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(workerCode);
      this.worker = new Worker(dataUri);
      
      this.worker.onmessage = (e) => {
        if (e.data.type === 'FREEZE_RECOVERED') {
          if (!this.isDocumentHidden && e.data.duration >= 2000) {
            const historyTrace = (e.data.history || []).map(h => `${h.name} (${h.duration}ms)`).join(' -> ');
            console.warn(
              `Recovered from freeze during: ${e.data.process} @ Checkpoint '${e.data.checkpoint}' ` +
              `(Stalled at checkmark: ${e.data.checkpointDuration}ms, Total: ${e.data.duration}ms). ` +
              `Milestone Trace: [${historyTrace || 'direct'}]`
            );
          }
        }
      };
      
      this.worker.postMessage({ type: 'START' });
      
      // Setup main thread ping
      setInterval(() => {
        if (this.worker && !this.isDocumentHidden) {
          this.worker.postMessage({
            type: 'PING',
            process: this.currentProcess || 'IDLE',
            checkpoint: this.currentCheckpoint || 'MAIN_LOOP'
          });
        }
      }, 500);
      
    } catch (err) {
      console.warn("Could not initialize FreezeDetector worker:", err);
    }
  }

  initVisibilityListener() {
    if (typeof document === 'undefined') return;

    try {
      document.addEventListener('visibilitychange', () => {
        this.isDocumentHidden = document.hidden;
        if (this.worker) {
          if (document.hidden) {
            this.worker.postMessage({ type: 'PAUSE' });
          } else {
            this.worker.postMessage({ type: 'RESUME' });
            this.worker.postMessage({
              type: 'PING',
              process: this.currentProcess || 'IDLE',
              checkpoint: this.currentCheckpoint || 'MAIN_LOOP'
            });
          }
        }
      });
    } catch (e) {
      // Ignore
    }
  }

  _refreshActiveProcessState(sendPing = true) {
    const active = Array.from(this.activeProcesses.values());
    const latest = active.length ? active[active.length - 1] : null;
    const visibleLabels = active.slice(-6).map((entry) => entry.name);
    const omitted = Math.max(0, active.length - visibleLabels.length);

    this.currentProcess = active.length
      ? `${visibleLabels.join(" | ")}${omitted ? ` | +${omitted} more` : ""}`
      : null;
    this.currentCheckpoint = latest?.checkpoint || "IDLE";
    this.processStartTime = latest?.startedAt || 0;
    this.checkpointStartTime = latest?.checkpointAt || Date.now();

    if (sendPing && this.worker && !this.isDocumentHidden) {
      try {
        this.worker.postMessage({
          type: "PING",
          process: this.currentProcess || "IDLE",
          checkpoint: this.currentCheckpoint || "IDLE"
        });
      } catch (error) {
        console.warn("FreezeDetector heartbeat unavailable:", error);
      }
    }
  }

  startProcess(processName, initialCheckpoint = "INIT") {
    const token = `freeze-process-${++this.processTokenCounter}`;
    const now = Date.now();
    this.activeProcesses.set(token, {
      name: String(processName || "UNKNOWN"),
      checkpoint: initialCheckpoint || "INIT",
      startedAt: now,
      checkpointAt: now
    });
    this._refreshActiveProcessState();
    return token;
  }

  markCheckpoint(checkpointName, processToken = null) {
    let token = processToken;
    if (token == null) {
      const keys = Array.from(this.activeProcesses.keys());
      token = keys.length ? keys[keys.length - 1] : null;
    }

    if (processToken != null && !this.activeProcesses.has(processToken)) {
      // A stale task must not overwrite the checkpoint of another live task.
      return false;
    }

    const process = token == null ? null : this.activeProcesses.get(token);
    if (process) {
      process.checkpoint = checkpointName || "UNKNOWN";
      process.checkpointAt = Date.now();
      this._refreshActiveProcessState(false);
      if (this.worker && !this.isDocumentHidden) {
        this.worker.postMessage({
          type: "CHECKPOINT",
          process: this.currentProcess || "IDLE",
          checkpoint: process.checkpoint
        });
      }
      return true;
    }

    // Preserve legacy standalone checkpoint reporting when there is no active
    // process token to associate with this checkpoint.
    this.currentCheckpoint = checkpointName || "UNKNOWN";
    this.checkpointStartTime = Date.now();
    if (this.worker && !this.isDocumentHidden) {
      this.worker.postMessage({
        type: "CHECKPOINT",
        process: this.currentProcess || "IDLE",
        checkpoint: this.currentCheckpoint
      });
    }
    return false;
  }

  endProcess(processToken = null) {
    let token = processToken;
    if (token == null) {
      // Backwards-compatible LIFO behaviour for legacy callers. Concurrent
      // callers must retain and pass the token returned by startProcess().
      const keys = Array.from(this.activeProcesses.keys());
      token = keys.length ? keys[keys.length - 1] : null;
    }
    if (token == null || !this.activeProcesses.has(token)) return false;
    this.activeProcesses.delete(token);
    this._refreshActiveProcessState();
    return true;
  }

  destroy() {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'STOP' });
        this.worker.terminate();
      } catch (e) {}
      this.worker = null;
    }
    this.activeProcesses.clear();
    this.currentProcess = null;
    this.currentCheckpoint = null;
  }
}

export const GlobalFreezeDetector = new FreezeDetector();
export const freezeDetector = GlobalFreezeDetector;
