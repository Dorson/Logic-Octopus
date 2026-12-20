// Dynamic access avoids circular ESM module initialization loops
const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);
import { UI } from "../UI.js";
import { Profiler } from "../core/utils.js";
import { VM } from "../core/VM.js";
import { BitIntel } from "../BitIntel.js";
import { processManager, ProcessState } from "../core/ProcessManager.js";
import { BitwisePersistentHomology } from "../intel/BitwisePersistentHomology.js";

export const TerminalView = {
  _monitorInterval: null,
  _lastLiveHtml: "",
  _lastSchedHtml: "",
  _lastRecentHtml: "",
  _lastProcTableHtml: "",

  init() {
    const clearDlgBtn = document.getElementById("btn-clear-dlg");
    if (clearDlgBtn) {
      clearDlgBtn.onclick = () => {
        const dlg = document.getElementById("dialogue-log");
        if (dlg) dlg.innerHTML = "";
      };
    }

    const clearTermBtn = document.getElementById("btn-clear-term");
    if (clearTermBtn) {
      clearTermBtn.onclick = () => {
        const term = document.getElementById("terminal-log");
        if (term) term.innerHTML = "";
      };
    }

    const rebuildBtn = document.getElementById("btn-rebuild");
    if (rebuildBtn) {
      rebuildBtn.onclick = () => {
        const oct = getOctopus();
        if (oct && oct.graph) {
          oct.graph.dirtyLSH = true;
          oct.graph.rebuildLSH();
          UI.log("BIT", "Manual LSH graph rebuild & neighbor re-indexing triggered.");
        }
      };
    }

    const tdaScanBtn = document.getElementById("btn-tda-scan");
    if (tdaScanBtn) {
      tdaScanBtn.onclick = () => {
        this.runTdaVoidScan();
      };
    }

    const stallEscapeBtn = document.getElementById("btn-stall-escape");
    if (stallEscapeBtn) {
      stallEscapeBtn.onclick = () => {
        const res = Profiler.triggerStallEscape("MANUAL_USER_ACTION");
        UI.log("WARN", `Manual Stall Escape triggered. Cleaned ${res?.executedCount || 0} active operations.`);
      };
    }

    const btnEscapeStalls = document.getElementById("btn-escape-stalls");
    if (btnEscapeStalls) {
      btnEscapeStalls.onclick = () => {
        const res = Profiler.triggerStallEscape("MANUAL_USER_BUTTON");
        const origText = btnEscapeStalls.innerHTML;
        btnEscapeStalls.innerHTML = `✓ Recovery Executed (${res?.executedCount || 0})`;
        btnEscapeStalls.classList.add("bg-teal/20", "text-teal");
        setTimeout(() => {
          btnEscapeStalls.innerHTML = origText;
          btnEscapeStalls.classList.remove("bg-teal/20", "text-teal");
        }, 2500);
      };
    }

    this._startMonitorLoop();
  },

  onActivate() {
    this.updateActiveMonitor();
  },

  _startMonitorLoop() {
    if (this._monitorInterval) clearInterval(this._monitorInterval);

    this._monitorInterval = setInterval(() => {
      this.updateActiveMonitor();
    }, 250);
  },

  updateActiveMonitor() {
    if (Profiler && typeof Profiler.updateTick === "function") {
      Profiler.updateTick();
    }

    const isProfilerActive = document.getElementById("view-profiler")?.classList.contains("active");
    const isTerminalActive = document.getElementById("view-terminal")?.classList.contains("active");

    const badgeEl = document.getElementById("term-status-badge");
    const countEl = document.getElementById("active-process-count");
    const liveListEl = document.getElementById("active-process-live-list");
    const queueEl = document.getElementById("batcher-queue-stat");
    const budgetEl = document.getElementById("batcher-budget-stat");
    const stressEl = document.getElementById("vm-stress-stat");
    const healthEl = document.getElementById("event-loop-health-stat");
    const workerEl = document.getElementById("worker-bridge-stat");
    const sparsityEl = document.getElementById("synaptic-sparsity-stat");

    const schedListEl = document.getElementById("scheduled-process-list");
    const schedCountEl = document.getElementById("scheduled-queue-count");
    const recentListEl = document.getElementById("recent-process-history-list");
    const recentCountEl = document.getElementById("recent-history-count");

    const activeList = Profiler.getActiveProcesses();
    const batcherTelemetry = BitIntel?.batcher?.getTelemetry?.() || {
      queueLength: 0,
      budgetMs: 10.0,
      running: false,
    };
    const vmStress = typeof VM !== "undefined" ? VM.stress : 0;
    const oct = getOctopus();

    // Update Status Badge globally
    if (badgeEl) {
      if (activeList.some((p) => p.isStalling)) {
        const staller = activeList.find((p) => p.isStalling);
        badgeEl.className = "text-xs px-2 py-0.5 rounded border border-red/40 bg-red/10 text-red font-mono flex items-center gap-1.5 animate-pulse font-bold";
        badgeEl.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-red"></span> ⚠️ STALL: ${staller.label} (${staller.elapsedSeconds}s)`;
      } else if (activeList.length > 0) {
        const primary = activeList[0];
        badgeEl.className = "text-xs px-2 py-0.5 rounded border border-orange/40 bg-orange/10 text-orange font-mono flex items-center gap-1.5";
        badgeEl.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-orange animate-pulse"></span> ⏳ RUNNING: ${primary.label} (${primary.elapsedSeconds}s)`;
      } else if (batcherTelemetry.running || batcherTelemetry.queueLength > 0) {
        badgeEl.className = "text-xs px-2 py-0.5 rounded border border-blue/40 bg-blue/10 text-blue font-mono flex items-center gap-1.5";
        badgeEl.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-blue animate-pulse"></span> 🔄 BATCH PROCESSING (${batcherTelemetry.queueLength} tasks)`;
      } else {
        badgeEl.className = "text-xs px-2 py-0.5 rounded border border-green/30 bg-green/10 text-green font-mono flex items-center gap-1.5";
        badgeEl.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-green animate-pulse"></span> OPERATIONAL / IDLE`;
      }
    }

    if (!isProfilerActive && !isTerminalActive) return;

    // Render Event Loop Health
    if (healthEl) {
      const now = Date.now();
      if (Profiler.lastFreezeInfo && now - Profiler.lastFreezeInfo.timestamp < 6000) {
        healthEl.textContent = `⚠️ Thread Freeze (+${(Profiler.lastFreezeInfo.lagMs / 1000).toFixed(1)}s)`;
        healthEl.className = "text-red font-bold animate-pulse";
      } else if (Profiler.eventLoopLagMs > 300) {
        healthEl.textContent = `🟡 Thread Lag: ${Math.round(Profiler.eventLoopLagMs)}ms`;
        healthEl.className = "text-orange font-bold";
      } else {
        healthEl.textContent = "🟢 Main Thread: Responsive";
        healthEl.className = "text-green font-bold";
      }
    }

    if (queueEl) {
      queueEl.textContent = `Batch Queue: ${batcherTelemetry.queueLength}`;
    }
    if (budgetEl) {
      budgetEl.textContent = `Budget: ${batcherTelemetry.budgetMs}ms`;
    }
    if (stressEl) {
      stressEl.textContent = `Stress: ${Math.round(vmStress * 100)}%`;
      stressEl.className = vmStress > 0.7 ? "text-red font-bold" : vmStress > 0.4 ? "text-orange" : "text-fg3";
    }

    if (workerEl) {
      const workerBridge = oct?.workerBridge;
      if (!workerBridge) {
        workerEl.textContent = "Worker: Unavailable";
        workerEl.className = "text-fg3";
      } else {
        const isWorker = Boolean(workerBridge.isWorkerActive);
        workerEl.textContent = isWorker ? "Worker: Blob Active" : "Worker: Standby";
        workerEl.className = isWorker ? "text-teal font-bold" : "text-fg3";
      }
    }

    if (sparsityEl) {
      let sparsity = null;
      try {
        sparsity = oct?.graph?.getTopKMaskSparsity?.() || null;
      } catch {
        sparsity = null;
      }
      if (
        sparsity &&
        Number.isFinite(sparsity.totalEdges) &&
        sparsity.totalEdges > 0 &&
        Number.isFinite(sparsity.sparsityPercent) &&
        Number.isFinite(sparsity.activeEdges)
      ) {
        sparsityEl.textContent = `Sparsity: ${sparsity.sparsityPercent.toFixed(0)}% Pruned (${sparsity.activeEdges}/${sparsity.totalEdges})`;
      } else if (sparsity && Number.isFinite(sparsity.totalEdges) && sparsity.totalEdges === 0) {
        sparsityEl.textContent = "Sparsity: No graph edges";
      } else {
        sparsityEl.textContent = "Sparsity: Unavailable";
      }
    }

    if (countEl) {
      countEl.textContent = activeList.length > 0 ? `(${activeList.length} active)` : "(0 active)";
    }

    if (!liveListEl) return;

    // Render Active Process List Cards
    if (activeList.length === 0 && batcherTelemetry.queueLength === 0) {
      const emptyHtml = `
        <div class="text-xs text-fg3 italic flex items-center gap-1.5 py-0.5">
          <span class="w-1.5 h-1.5 rounded-full bg-teal opacity-60"></span>
          Engine Idle — Standing by for cognitive triggers or natural language prompts
        </div>
      `;
      if (this._lastLiveHtml !== emptyHtml) {
        this._lastLiveHtml = emptyHtml;
        liveListEl.innerHTML = emptyHtml;
      }
    } else {
      let html = "";
      for (const item of activeList.slice(0, 4)) {
        const isStall = item.isStalling;
        const isWarn = item.isWarning;
        const borderColor = isStall ? "border-red/60 bg-red/10" : isWarn ? "border-orange/40 bg-orange/5" : "border-teal/30 bg-teal/5";
        const textColor = isStall ? "text-red" : isWarn ? "text-orange" : "text-teal";
        const timerColor = isStall ? "text-red font-bold animate-pulse" : isWarn ? "text-orange font-bold" : "text-fg";

        html += `
          <div class="flex items-center justify-between gap-sm p-1.5 rounded border ${borderColor} text-xs">
            <div class="flex flex-col gap-0.5 overflow-hidden">
              <div class="flex items-center gap-1.5">
                <span class="w-2 h-2 rounded-full ${isStall ? "bg-red animate-pulse" : isWarn ? "bg-orange animate-pulse" : "bg-teal animate-pulse"} shrink-0"></span>
                <span class="font-bold ${textColor} truncate">${item.label}</span>
              </div>
              ${item.detail ? `<span class="text-[11px] text-fg3 truncate pl-3.5">${typeof item.detail === "object" ? (item.detail.detail || JSON.stringify(item.detail)) : item.detail}</span>` : ""}
            </div>
            <div class="flex items-center gap-sm shrink-0 font-mono">
              <span class="${timerColor} text-xs">⏱️ ${item.elapsedSeconds}s</span>
            </div>
          </div>
        `;
      }

      if (batcherTelemetry.queueLength > 0 && activeList.length < 4) {
        html += `
          <div class="flex items-center justify-between gap-sm p-1 rounded border border-blue/30 bg-blue/5 text-[11px] text-fg3">
            <div class="flex items-center gap-1.5">
              <span class="w-1.5 h-1.5 rounded-full bg-blue animate-pulse"></span>
              <span>Async Frame Batcher running ${batcherTelemetry.queueLength} background micro-tasks</span>
            </div>
            <span class="text-blue font-mono">~${batcherTelemetry.avgOpsPerFrame} ops/frame</span>
          </div>
        `;
      }

      if (this._lastLiveHtml !== html) {
        this._lastLiveHtml = html;
        liveListEl.innerHTML = html;
      }
    }

    // Render Process Schedule Queue
    if (schedListEl) {
      const scheduled = Profiler.getScheduledQueue ? Profiler.getScheduledQueue() : [];
      if (schedCountEl) {
        schedCountEl.textContent = `${scheduled.length} Queued`;
      }
      if (scheduled.length === 0) {
        const emptySched = `<div class="text-xs text-fg3 italic py-0.5">No tasks currently queued in process schedule.</div>`;
        if (this._lastSchedHtml !== emptySched) {
          this._lastSchedHtml = emptySched;
          schedListEl.innerHTML = emptySched;
        }
      } else {
        let sHtml = "";
        for (const task of scheduled.slice(0, 6)) {
          sHtml += `
            <div class="flex items-center justify-between gap-sm p-1 rounded border border-blue/20 bg-blue/5 text-xs">
              <div class="flex items-center gap-1.5 overflow-hidden">
                <span class="w-1.5 h-1.5 rounded-full bg-blue shrink-0"></span>
                <span class="font-bold text-blue truncate">${task.label}</span>
                <span class="text-[10px] text-fg3 truncate">(${task.source})</span>
              </div>
              <span class="text-[10px] text-fg3 shrink-0">${task.detail}</span>
            </div>
          `;
        }
        if (this._lastSchedHtml !== sHtml) {
          this._lastSchedHtml = sHtml;
          schedListEl.innerHTML = sHtml;
        }
      }
    }

    // Render Recent Execution History Log
    if (recentListEl) {
      const recent = Profiler.getRecentHistory ? Profiler.getRecentHistory() : [];
      if (recentCountEl) {
        recentCountEl.textContent = `${recent.length} Recorded`;
      }
      if (recent.length === 0) {
        const emptyRecent = `<div class="text-xs text-fg3 italic py-0.5">No recent execution history logged yet.</div>`;
        if (this._lastRecentHtml !== emptyRecent) {
          this._lastRecentHtml = emptyRecent;
          recentListEl.innerHTML = emptyRecent;
        }
      } else {
        const now = Date.now();
        let rHtml = "";
        for (const item of recent.slice(0, 8)) {
          const agoSec = Math.max(0, Math.round((now - item.endedAt) / 1000));
          const isHeavy = item.duration >= 1000;
          const isSevere = item.duration >= 5000;
          const colorClass = isSevere ? "border-red/50 bg-red/10 text-red" : isHeavy ? "border-orange/40 bg-orange/5 text-orange" : "border-border bg-surface text-fg2";
          const durSec = (item.duration / 1000).toFixed(2);

          const snap = item.stallSnapshot;
          let snapDetails = "";
          if (snap) {
            snapDetails = `
              <details class="mt-1 text-[10px] text-fg3 font-mono border-t border-border/40 pt-1 pl-3">
                <summary class="cursor-pointer text-orange hover:underline font-bold">🔍 Stall Snapshot (${snap.activeCheckpoint})</summary>
                <div class="mt-1 space-y-1 bg-surface2/60 p-1.5 rounded">
                  <div><span class="text-fg2 font-bold">Active Checkmark:</span> ${snap.activeCheckpoint} (${snap.checkpointDurationMs}ms)</div>
                  <div><span class="text-fg2 font-bold">System State:</span> Heap: ${snap.systemState?.usedHeapMB}MB / ${snap.systemState?.totalHeapMB}MB | Goal: "${snap.systemState?.activeGoal}" | Stress: ${snap.systemState?.vmStress}</div>
                  <div><span class="text-fg2 font-bold">Captured Call Stack:</span></div>
                  <pre class="text-[9px] leading-tight text-fg3 whitespace-pre-wrap overflow-x-auto bg-bg p-1 rounded border border-border/30">${snap.callStack || "N/A"}</pre>
                </div>
              </details>
            `;
          }

          rHtml += `
            <div class="flex flex-col gap-0.5 p-1.5 rounded border ${colorClass} text-xs">
              <div class="flex items-center justify-between gap-sm">
                <div class="flex flex-col gap-0.5 overflow-hidden">
                  <div class="flex items-center gap-1.5">
                    <span class="w-1.5 h-1.5 rounded-full ${isSevere ? "bg-red" : isHeavy ? "bg-orange" : "bg-teal"} shrink-0"></span>
                    <span class="font-bold truncate">${item.label}</span>
                    ${isSevere ? `<span class="px-1 py-0.2 text-[9px] rounded bg-red text-white font-bold">THREAD STALL</span>` : ""}
                    ${snap ? `<span class="px-1 py-0.2 text-[9px] rounded bg-orange/20 text-orange font-bold border border-orange/40">SNAPSHOT CAPTURED</span>` : ""}
                  </div>
                  ${item.detail ? `<span class="text-[10px] text-fg3 truncate pl-3">${typeof item.detail === "object" ? (item.detail.detail || JSON.stringify(item.detail)) : item.detail}</span>` : ""}
                </div>
                <div class="flex items-center gap-xs shrink-0 font-mono text-[11px]">
                  <span class="font-bold">${durSec}s</span>
                  <span class="text-fg3 text-[10px]">(${agoSec}s ago)</span>
                </div>
              </div>
              ${snapDetails}
            </div>
          `;
        }
        if (this._lastRecentHtml !== rHtml) {
          this._lastRecentHtml = rHtml;
          recentListEl.innerHTML = rHtml;
        }
      }
    }

    // Render Linux-Style Cognitive Process Table (ProcessManager PCBs)
    const procTableBody = document.getElementById("process-table-body");
    const procTableCount = document.getElementById("proc-table-count");
    if (procTableBody) {
      const pcbs = processManager.getProcessSnapshot();
      if (procTableCount) {
        const activePcbCount = pcbs.filter(p => p.state === ProcessState.TASK_RUNNING || p.state === ProcessState.TASK_READY || p.state === ProcessState.TASK_STALLED).length;
        procTableCount.textContent = `${activePcbCount} Active / ${pcbs.length} Total`;
      }

      if (pcbs.length === 0) {
        const emptyProcHtml = `<tr><td colspan="9" class="text-fg3 italic py-2 text-center">No active or cached process control blocks (PCBs).</td></tr>`;
        if (this._lastProcTableHtml !== emptyProcHtml) {
          this._lastProcTableHtml = emptyProcHtml;
          procTableBody.innerHTML = emptyProcHtml;
        }
      } else {
        let pTableHtml = "";
        for (const p of pcbs.slice(0, 15)) {
          const isStalled = p.state === ProcessState.TASK_STALLED;
          const isRunning = p.state === ProcessState.TASK_RUNNING;
          const isDead = p.state === ProcessState.TASK_DEAD || p.state === ProcessState.TASK_TERMINATED || p.state === ProcessState.TASK_KILLED;
          const isZombie = p.state === ProcessState.TASK_ZOMBIE;

          let stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-fg3/10 text-fg3">${p.state}</span>`;
          if (isStalled) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red/20 text-red animate-pulse">STALLED</span>`;
          } else if (isRunning) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-orange/20 text-orange animate-pulse">RUNNING</span>`;
          } else if (p.state === ProcessState.TASK_READY) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue/20 text-blue">READY</span>`;
          } else if (p.state === ProcessState.TASK_KILLED) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red/30 text-red">KILLED</span>`;
          } else if (isDead) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-green/20 text-green">COMPLETED</span>`;
          } else if (isZombie) {
            stateBadge = `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red/30 text-red">ZOMBIE</span>`;
          }

          const mlfqLevel = p.mlfqLevel !== undefined ? p.mlfqLevel : 0;
          const mlfqBadge = mlfqLevel === 0 
            ? `<span class="px-1 py-0.2 rounded text-[9px] font-bold bg-gold/20 text-gold border border-gold/30">L0-REFLX</span>`
            : mlfqLevel === 1 
              ? `<span class="px-1 py-0.2 rounded text-[9px] font-bold bg-blue/20 text-blue border border-blue/30">L1-DELIB</span>`
              : `<span class="px-1 py-0.2 rounded text-[9px] font-bold bg-purple/20 text-purple border border-purple/30">L2-BG</span>`;

          pTableHtml += `
            <tr class="border-b border-border2 hover:bg-surface2/50 transition-colors">
              <td class="py-1 text-center font-bold text-fg3">${p.pid}</td>
              <td class="py-1 font-semibold text-fg">
                <div class="truncate max-w-[140px]" title="${p.name}">${p.name}</div>
              </td>
              <td class="py-1 text-center">
                <div class="flex items-center justify-center gap-1">
                  <span class="text-[10px] font-mono px-1 py-0.5 rounded bg-surface2 text-teal">${p.subsystem}</span>
                  ${mlfqBadge}
                </div>
              </td>
              <td class="py-1 text-center">${stateBadge}</td>
              <td class="py-1 text-center text-fg3">${p.nice}</td>
              <td class="py-1 text-right font-mono text-fg">${p.cpuTimeMs}ms</td>
              <td class="py-1 text-right font-mono text-fg3">${p.yieldCount}</td>
              <td class="py-1">
                <div class="text-[11px] text-fg3 truncate max-w-[200px]" title="${p.lastDetail || ''}">${p.lastDetail || '—'}</div>
              </td>
              <td class="py-1 text-center">
                ${!isDead ? `
                  <button class="btn-proc-kill px-1.5 py-0.5 rounded text-[10px] font-bold bg-red/10 text-red hover:bg-red hover:text-white border border-red/30 transition" data-pid="${p.pid}">
                    KILL
                  </button>
                ` : `
                  <span class="text-fg3 text-[10px]">—</span>
                `}
              </td>
            </tr>
          `;
        }

        if (this._lastProcTableHtml !== pTableHtml) {
          this._lastProcTableHtml = pTableHtml;
          procTableBody.innerHTML = pTableHtml;

          // Wire up dynamic SIGKILL buttons
          const killButtons = procTableBody.querySelectorAll(".btn-proc-kill");
          killButtons.forEach((btn) => {
            btn.onclick = (e) => {
              const pid = parseInt(btn.getAttribute("data-pid"), 10);
              if (pid) {
                processManager.kill(pid, "SIGKILL");
                UI.log("WARN", `ProcessManager: Process PID #${pid} terminated by user signal SIGKILL.`);
              }
            };
          });
        }
      }
    }
  },

  /**
   * Runs Simplicial Homology Knowledge Void Detection and streams formatted ASCII telemetry
   * directly to the Terminal Feed.
   */
  runTdaVoidScan() {
    const oct = getOctopus();
    if (!oct || !oct.graph || oct.graph.nodes.size < 4) {
      UI.log("TDA", "Insufficient knowledge graph nodes for simplicial homology analysis (minimum 4 nodes required).");
      return;
    }

    const tda = (oct.agent && oct.agent.persistentHomology) || new BitwisePersistentHomology(oct.agent || oct);
    
    // Sample active or prominent nodes
    const sampleNodes = [];
    if (oct.graph.activeNodeSet && oct.graph.activeNodeSet.size >= 4) {
      for (const id of oct.graph.activeNodeSet) {
        const n = oct.graph.nodes.get(id);
        if (n && n.sdr) sampleNodes.push(n);
        if (sampleNodes.length >= 24) break;
      }
    }
    if (sampleNodes.length < 8) {
      const ids = oct.graph.nodeIds || Array.from(oct.graph.nodes.keys());
      for (let i = 0; i < ids.length && sampleNodes.length < 24; i++) {
        const n = oct.graph.nodes.get(ids[i]);
        if (n && n.sdr && !sampleNodes.includes(n)) sampleNodes.push(n);
      }
    }

    const epsilons = [20, 40, 60, 80, 100];
    const res = tda.computeFiltration(sampleNodes, epsilons);
    const b0 = res.filtration[0]?.betti0 || 1;
    const b1 = res.filtration[0]?.betti1 || 0;
    const holes = res.persistentHoles || [];

    UI.log("TDA", "╔═══════════════════════════════════════════════════════════════════╗");
    UI.log("TDA", `║ SIMPLICIAL HOMOLOGY & MANIFOLD VOID ANALYSIS (TDA)               ║`);
    UI.log("TDA", `║ Evaluated Concepts: ${String(sampleNodes.length).padEnd(4)} | ε-Scales: [${epsilons.join(", ")}]                   ║`);
    UI.log("TDA", `║ Betti Numbers: β₀ = ${String(b0).padEnd(2)} (Components) | β₁ = ${String(b1).padEnd(2)} (Topological Holes) ║`);
    if (holes.length > 0) {
      const topHole = holes[0];
      const cycleStr = (topHole.cycleNodes || []).slice(0, 3).join(" <-> ");
      UI.log("TDA", `║ Top Void: [${cycleStr.slice(0, 36).padEnd(36)}] ║`);
      UI.log("TDA", `║ Persistence: ${topHole.persistence.toFixed(1)} bits | Birth: ${topHole.birth} | Death: ${topHole.death}          ║`);
      UI.log("TDA", `║ Autonomous Manifold Healing: Triangulating void via semantic bridge║`);
      
      // Auto-heal void if graph is active
      if (oct.graph && typeof oct.graph.link === "function" && topHole.cycleNodes.length >= 3) {
        oct.graph.link(topHole.cycleNodes[0], topHole.cycleNodes[2], "bridges_void", 0.85);
      }
    } else {
      UI.log("TDA", `║ Topological Status: Manifold is compact and fully connected.      ║`);
    }
    UI.log("TDA", "╚═══════════════════════════════════════════════════════════════════╝");
  },
};
