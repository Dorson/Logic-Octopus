if (typeof window === "undefined" && typeof globalThis !== "undefined") { globalThis.window = globalThis; globalThis.window.addEventListener = function() {}; globalThis.window.caches = null; }
import { VM } from "./core/VM.js";
export let Octopus = null;
import { Sys, RNG, Profiler } from "./utils.js";
import { UI, Voice } from "./UI.js";
import { AgentCore } from "./agent.js";
import { QuineEngine } from "./engine.js";
import { BitIntel } from "./BitIntel.js";
import { ToolForge } from "./ToolForge.js";
import { DataIngestor } from "./DataIngestor.js";
import { VFS } from "./vfs.js";
import { FileExplorer } from "./FileExplorer.js";
import { BitwiseTestSuite } from "./core/BitwiseTestSuite.js";
import { AutonomousUpgradeEngine } from "./core/AutonomousUpgradeEngine.js";
import { SDR } from "./structs.js";

// Expose to window for inline HTML handlers & Profiler queue telemetry
window.VM = VM;
window.UI = UI;
window.BitIntel = BitIntel;
window.Profiler = Profiler;
window.AutonomousUpgradeEngine = AutonomousUpgradeEngine;

window.switchBenchTab = function (tab) {
  const panelAb = document.getElementById("panel-bench-ab");
  const panelDiag = document.getElementById("panel-bench-diag");
  const tabAb = document.getElementById("tab-bench-ab");
  const tabDiag = document.getElementById("tab-bench-diag");

  if (tab === "ab") {
    if (panelAb) panelAb.style.display = "flex";
    if (panelDiag) panelDiag.style.display = "none";
    if (tabAb) {
      tabAb.className = "flex-1 p-sm text-center cursor-pointer text-xs font-bold uppercase tracking-wide bg-blue text-bg border-none transition-all";
    }
    if (tabDiag) {
      tabDiag.className = "flex-1 p-sm text-center cursor-pointer text-xs font-bold uppercase tracking-wide bg-surface text-fg2 border-none transition-all hover:bg-surface2";
    }
  } else {
    if (panelAb) panelAb.style.display = "none";
    if (panelDiag) panelDiag.style.display = "flex";
    if (tabAb) {
      tabAb.className = "flex-1 p-sm text-center cursor-pointer text-xs font-bold uppercase tracking-wide bg-surface text-fg2 border-none transition-all hover:bg-surface2";
    }
    if (tabDiag) {
      tabDiag.className = "flex-1 p-sm text-center cursor-pointer text-xs font-bold uppercase tracking-wide bg-blue text-bg border-none transition-all";
    }
  }
};

window.isPaused = false;
window.togglePause = function () {
  window.isPaused = !window.isPaused;
  const btn = document.getElementById("btn-pause-resume");
  if (btn) {
    if (window.isPaused) {
      btn.textContent = "▶️ Resume";
      btn.classList.remove("btn-orange");
      btn.classList.add("btn-green");
      if (window.Octopus && window.Octopus.workerBridge) {
        window.Octopus.workerBridge.pause();
      }
      UI.log("SYS", "Agent operations paused.");
    } else {
      btn.textContent = "⏸️ Pause";
      btn.classList.remove("btn-green");
      btn.classList.add("btn-orange");
      if (window.Octopus && window.Octopus.workerBridge) {
        window.Octopus.workerBridge.resume();
      }
      UI.log("SYS", "Agent operations resumed.");
    }
  }
};

export function showForgeTab(name, btn) {
  ["registry", "cdn", "synth"].forEach((t) => {
    const el = document.getElementById("forge-" + t);
    if (el) el.style.display = t === name ? "flex" : "none";
  });
  document.querySelectorAll(".forge-tab").forEach((b) => {
    b.style.backgroundColor = "var(--surface)";
    b.style.color = "var(--fg2)";
  });
  btn.style.backgroundColor = "var(--blue)";
  btn.style.color = "var(--bg)";
}
window.showForgeTab = showForgeTab;

// Global error and rejection handlers for browser debugging
window.addEventListener("error", (event) => {
  const mem = window.Profiler && window.Profiler.getMemStats ? window.Profiler.getMemStats() : null;
  const activeProcesses = window.Profiler ? window.Profiler.getActiveProcesses() : [];
  console.error(
    `[UNCAUGHT ERROR] ${event.message} at ${event.filename}:${event.lineno}:${event.colno}`,
    {
      error: event.error,
      stack: event.error?.stack,
      memory: mem,
      activeProcesses,
      eventLoopLagMs: window.Profiler ? window.Profiler.eventLoopLagMs : "N/A",
    }
  );
});

// Suppress benign Vite HMR WebSocket errors in this environment while logging other rejections
window.addEventListener("unhandledrejection", (event) => {
  if (
    event.reason &&
    event.reason.message &&
    event.reason.message.includes("WebSocket closed without opened")
  ) {
    event.preventDefault();
    return;
  }
  const mem = window.Profiler && window.Profiler.getMemStats ? window.Profiler.getMemStats() : null;
  const activeProcesses = window.Profiler ? window.Profiler.getActiveProcesses() : [];
  console.error(
    `[UNHANDLED PROMISE REJECTION] ${event.reason?.message || event.reason}`,
    {
      reason: event.reason,
      stack: event.reason?.stack,
      memory: mem,
      activeProcesses,
      eventLoopLagMs: window.Profiler ? window.Profiler.eventLoopLagMs : "N/A",
    }
  );
});

window.onload = async () => {
  if (window._profilerInterval) clearInterval(window._profilerInterval);
  if (window._bitIntelInterval) clearInterval(window._bitIntelInterval);

  UI.init();
  Voice.init();
  await FileExplorer.init();

  // Profiler UI Update Loop
  window._profilerInterval = setInterval(() => {
    const profilerView = document.getElementById("view-profiler");
    if (profilerView && profilerView.classList.contains("active")) {
      // 1. Update Stalling Ranking Table
      const stallingBody = document.getElementById("stalling-table-body");
      const stallsBadge = document.getElementById("stalls-badge-count");
      if (stallingBody) {
        const sortByEl = document.getElementById("stall-sort-by");
        const limitEl = document.getElementById("stall-limit-select");
        const sortBy = sortByEl ? sortByEl.value : "totalStallTime";
        const limit = limitEl ? parseInt(limitEl.value, 10) : 20;

        const { rankings, totalTrackedCount } = Profiler.getStallRankings(sortBy, limit);

        if (stallsBadge) {
          stallsBadge.textContent = `${totalTrackedCount} Tracked Culprits`;
          stallsBadge.className = totalTrackedCount > 0
            ? "badge bg-red/20 text-red text-[10px] font-mono px-xs py-0.5 rounded animate-pulse font-bold"
            : "badge bg-teal/20 text-teal text-[10px] font-mono px-xs py-0.5 rounded";
        }

        if (rankings.length === 0) {
          stallingBody.innerHTML = `
            <tr>
              <td colspan="8" class="py-md text-center text-fg3 font-sans text-xs">
                No execution stalls (&gt; 5.0s) or thread freezes detected. All internal processes running within efficiency bounds.
              </td>
            </tr>`;
        } else {
          stallingBody.innerHTML = rankings
            .map((s, idx) => {
              const rank = idx + 1;
              let rankBadge = `<span class="text-fg3">#${rank}</span>`;
              if (rank === 1) rankBadge = `<span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-bold">🥇 #1</span>`;
              else if (rank === 2) rankBadge = `<span class="px-1.5 py-0.5 rounded bg-slate-300/20 text-slate-300 font-bold">🥈 #2</span>`;
              else if (rank === 3) rankBadge = `<span class="px-1.5 py-0.5 rounded bg-orange-500/20 text-orange-400 font-bold">🥉 #3</span>`;

              const statusBadge = s.isCurrentlyStalling
                ? `<span class="badge bg-red text-white text-[9px] px-1.5 py-0.5 rounded uppercase font-bold animate-pulse">STALLING NOW (${(s.currentElapsed / 1000).toFixed(1)}s)</span>`
                : `<span class="badge bg-orange/20 text-orange text-[9px] px-1.5 py-0.5 rounded uppercase">STALLED RECORDED</span>`;

              const pctVal = s.pctTotal || 0;
              const pctBarWidth = Math.min(100, Math.max(3, Math.round(pctVal)));

              return `
                <tr class="border-b border-border2/50 hover:bg-surface2 transition-colors">
                  <td class="py-sm text-center font-bold font-mono text-xs">${rankBadge}</td>
                  <td class="py-sm text-cyan font-bold font-mono text-xs">${s.label}</td>
                  <td class="py-sm text-center">${statusBadge}</td>
                  <td class="py-sm text-right font-bold text-orange">${s.count}</td>
                  <td class="py-sm text-right text-red font-bold">${(s.maxStallTime / 1000).toFixed(2)}s</td>
                  <td class="py-sm text-right text-orange font-bold">${(s.totalStallTime / 1000).toFixed(2)}s</td>
                  <td class="py-sm text-right">
                    <div class="flex items-center justify-end gap-1.5">
                      <div class="w-14 bg-border/40 rounded-full h-1.5 overflow-hidden hidden sm:block">
                        <div class="bg-red h-full rounded-full" style="width: ${pctBarWidth}%"></div>
                      </div>
                      <span class="text-fg font-semibold text-[11px]">${pctVal.toFixed(1)}%</span>
                    </div>
                  </td>
                  <td class="py-sm text-right text-teal">${(s.lastStallTime / 1000).toFixed(2)}s</td>
                </tr>
              `;
            })
            .join("");
        }
      }

      // 2. Update Process Execution Metrics Table
      const tbody = document.getElementById("profiler-table-body");
      if (tbody) {
        const report = Profiler.getReport();
        let html = report
          .map(
            (r) => `
              <tr class="border-b border-border2/50 hover:bg-surface2 transition-colors ${r.hasStalled ? 'bg-red/5' : ''}">
                <td class="py-sm text-cyan font-mono text-xs flex items-center gap-xs">
                  ${r.label}
                  ${r.hasStalled ? '<span class="text-[9px] text-red font-bold uppercase border border-red/40 px-1 rounded">[STALL &gt;5s]</span>' : ''}
                </td>
                <td class="py-sm text-right">${r.count.toLocaleString()}</td>
                <td class="py-sm text-right">${(r.avgTime || 0).toFixed(3)}</td>
                <td class="py-sm text-right ${r.maxTime >= 5000 ? 'text-red font-bold' : 'text-orange'}">${(r.maxTime || 0).toFixed(3)}</td>
                <td class="py-sm text-right text-teal">${(r.totalTime || 0).toFixed(1)}</td>
                <td class="py-sm text-right ${r.stallCount > 0 ? 'text-red font-bold' : 'text-fg3'}">${r.stallCount}</td>
              </tr>
            `,
          )
          .join("");

        if (VM) {
          html += `
            <tr class="border-b border-border2/50 hover:bg-surface2 transition-colors">
              <td class="py-sm text-red font-mono text-xs">VM Errors</td>
              <td class="py-sm text-right text-red">${VM.errorCount}</td>
              <td class="py-sm text-right">-</td>
              <td class="py-sm text-right">-</td>
              <td class="py-sm text-right">-</td>
              <td class="py-sm text-right">-</td>
            </tr>`;
        }
        tbody.innerHTML = html;
      }
    }
  }, 1000);

  // Unregister Service Workers to prevent caching issues in dev environment
  if ("serviceWorker" in navigator) {
    const isDev =
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1" ||
      window.location.hostname.includes("run.app") ||
      window.location.hostname.includes("ais-dev") ||
      window.location.hostname.includes("ais-pre") ||
      // Vite injects import.meta.env; raw GitHub Pages ESM modules do not.
      (typeof import.meta.env !== "undefined" && import.meta.env.DEV === true);

    if (isDev) {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (let r of regs) {
          r.unregister().then(() => {
            console.log("Dev/Preview Service Worker unregistered successfully.");
          });
        }
      });
      if (window.caches) {
        caches.keys().then((keys) => {
          for (let key of keys) {
            caches.delete(key).then(() => {
              console.log("Dev cache cleared:", key);
            });
          }
        });
      }
    } else {
      navigator.serviceWorker
        .register("./sw.js")
        .catch((err) => console.error("SW Reg failed:", err));
    }
  }

  // DOM Event Listeners
  const btnEscapeStalls = document.getElementById("btn-escape-stalls");
  if (btnEscapeStalls) {
    btnEscapeStalls.onclick = () => {
      const res = Profiler.triggerStallEscape("MANUAL_USER_BUTTON");
      const btnText = btnEscapeStalls.innerHTML;
      btnEscapeStalls.innerHTML = `✓ Recovery Executed (${res?.executedCount || 0})`;
      btnEscapeStalls.classList.add("bg-teal/20", "text-teal");
      setTimeout(() => {
        btnEscapeStalls.innerHTML = btnText;
        btnEscapeStalls.classList.remove("bg-teal/20", "text-teal");
      }, 2500);
    };
  }

  const btnClearProfiler = document.getElementById("btn-clear-profiler");
  if (btnClearProfiler)
    btnClearProfiler.onclick = () => {
      Profiler.clear();
      const tbody = document.getElementById("profiler-table-body");
      if (tbody) tbody.innerHTML = "";
      const stallingBody = document.getElementById("stalling-table-body");
      if (stallingBody) stallingBody.innerHTML = "";
      const stallsBadge = document.getElementById("stalls-badge-count");
      if (stallsBadge) {
        stallsBadge.textContent = "0 Stalls";
        stallsBadge.className = "badge bg-teal/20 text-teal text-[10px] font-mono px-xs py-0.5 rounded";
      }
    };

  const btnRunAB = document.getElementById("btn-run-ab-benchmarks");
  if (btnRunAB) {
    btnRunAB.onclick = async () => {
      const container = document.getElementById("ab-bench-live-cards");
      const statusPill = document.getElementById("benchmark-status-pill");
      const iterSelect = document.getElementById("bench-iter-select");
      const iterations = iterSelect ? parseInt(iterSelect.value, 10) : 1500;

      if (statusPill) {
        statusPill.textContent = "BENCHMARKING...";
        statusPill.className = "badge badge-gold";
      }
      btnRunAB.disabled = true;
      btnRunAB.textContent = "Benchmarking...";

      if (container) {
        container.innerHTML = `
          <div class="text-sm text-cyan flex items-center justify-center p-lg font-mono">
            Executing empirical A/B split benchmarks across 23 cognitive subsystems...
          </div>
        `;
      }

      const wasPaused = Boolean(window.isPaused);
      window.isPaused = true;
      if (!wasPaused && window.Octopus && window.Octopus.workerBridge) {
        try { window.Octopus.workerBridge.pause(); } catch (_) {}
      }

      try {
        const engine = new AutonomousUpgradeEngine();
        const reports = [];

        // Subsystem 1: Neural Container LRU
        reports.push(await engine.benchmarkNeuralContainerLRU(iterations));

        // Subsystem 2: Contiguous SIMD Buffer
        reports.push(await engine.benchmarkContiguousSimdProjection(iterations));

        // Subsystem 3: SDR Cosine Similarity
        reports.push(await engine.benchmarkSdrCosineSimilarity(iterations));

        // Subsystem 4: Epistemic Concept Distillation
        reports.push(await engine.benchmarkEpistemicConceptDistillation(iterations));

        // Subsystem 5: Head-Particle Phrasal Verb Conjugation
        reports.push(await engine.benchmarkHeadParticleConjugation(iterations));

        // Subsystem 6: Octet Forest Ontological Relation Realization
        reports.push(await engine.benchmarkOctetRelationRealization(iterations));

        // Subsystem 7: Clausal & Action Goal Subject Agreement
        reports.push(await engine.benchmarkClausalActionGoalAgreement(iterations));

        // Subsystem 8: Clause-Bounded Punctuation Reasoner
        reports.push(await engine.benchmarkClauseBoundedPunctuation(iterations));

        // Subsystem 9: Alphanumeric Hash vs Semantic Token Disambiguator
        reports.push(await engine.benchmarkAlphanumericTokenDisambiguation(iterations));

        // Subsystem 10: Salient Phrase Cloud Distillation
        reports.push(await engine.benchmarkSalientPhraseCloudDistillation(iterations));

        // Subsystem 11: Thematic Role Adjective Classifier
        reports.push(await engine.benchmarkThematicRoleAdjectiveClassifier(iterations));

        // Subsystem 12: Dynamic Top-K Synaptic Bitmask Routing
        reports.push(await engine.benchmarkDynamicTopKSynapticRouting(iterations));

        // Subsystem 13: Web Worker Non-Blocking Cognition & Binary Serialization
        reports.push(await engine.benchmarkWorkerCognitionPartitioning(iterations));

        // Subsystem 14: Quantum-Inspired SDR Phase Gating & Superposition
        reports.push(await engine.benchmarkQuantumSdrPhaseGating(iterations));

        // Subsystem 15: Holographic Sequence Recurrence & Temporal Memory Convolution
        reports.push(await engine.benchmarkHolographicSequenceRecurrence(iterations));

        // Subsystem 16: Bethe Free Energy Attention Gating
        reports.push(await engine.benchmarkBetheFreeEnergyAttention(iterations));

        // Subsystem 17: Autonomous Tool Forge Code Synthesis & Sandbox Execution
        reports.push(await engine.benchmarkAutonomousToolSynthesisSandbox(iterations));

        // Subsystem 18: Compositional Construction Grammar Sentence Synthesis
        reports.push(await engine.benchmarkCompositionalConstructionGrammar(iterations));

        // Subsystem 19: Byzantine Fault Tolerant (BFT) Quantum-Phase Consensus Debate
        reports.push(await engine.benchmarkBftSemanticDebate(iterations));

        // Subsystem 20: Simplicial Homology Knowledge Void Detection & Topological Hole Patching
        reports.push(await engine.benchmarkSimplicialHomologyVoidDetection(Math.min(300, iterations)));

        // Subsystem 21: Pearl Structural Causal Model & Counterfactual Do-Calculus
        reports.push(await engine.benchmarkPearlCounterfactuals(iterations));

        // Subsystem 22: Karl Friston Active Inference Expected Free Energy (EFE) Policy Selection
        reports.push(await engine.benchmarkActiveInferenceEFEPolicySelection(iterations));

        // Subsystem 23: Epistemic UCB-Bayes Autonomous Thought Inquiry Selection
        reports.push(await engine.benchmarkEpistemicUCBThoughtSelection(iterations));

        // Aggregate harness telemetry dynamically
        const totalSuites = reports.length;
        const provenCount = reports.filter((r) => r.winnerStatus === "PROVEN_UPGRADE" && r.isSpeedupProven).length;
        const preservedCount = reports.filter((r) => r.winner === "CurrentBaseline").length;
        const rejectedCount = reports.reduce((acc, r) => acc + (r.rejectedDegradationCount || 0), 0);
        const checksumFailureSuites = reports.filter((r) => r.hasChecksumFailures).length;

        const summaryHtml = `
          <div id="ab-bench-summary" class="ab-summary-grid">
            <div class="ab-summary-cell">
              <span class="ab-summary-label">Suites Evaluated</span>
              <span class="ab-summary-val text-fg">${totalSuites}</span>
            </div>
            <div class="ab-summary-cell">
              <span class="ab-summary-label">Proven Upgrades (&gt;1.02x)</span>
              <span class="ab-summary-val text-green">${provenCount} / ${totalSuites}</span>
            </div>
            <div class="ab-summary-cell">
              <span class="ab-summary-label">Rejected (&lt;0.98x)</span>
              <span class="ab-summary-val text-gold">${rejectedCount}</span>
            </div>
            <div class="ab-summary-cell">
              <span class="ab-summary-label">Checksum Failures</span>
              <span class="ab-summary-val ${checksumFailureSuites > 0 ? "text-red" : "text-green"}">${checksumFailureSuites}</span>
            </div>
          </div>
        `;

        // Render visual cards
        let html = summaryHtml;
        for (const rep of reports) {
          const isWinnerUpgrade = rep.winnerStatus === "PROVEN_UPGRADE" && rep.speedup > 1.02;
          const speedupText = rep.speedup > 1.0
            ? ` (+${((rep.speedup - 1) * 100).toFixed(1)}% / ${rep.speedup.toFixed(2)}x)`
            : ` (${Math.round(rep.opsPerSec).toLocaleString()} ops/s)`;
          const winnerBadge = isWinnerUpgrade
            ? `<span class="badge badge-green">WINNER: ${rep.winner}${speedupText}</span>`
            : `<span class="badge badge-gold">PRESERVED BASELINE: ${rep.winner}</span>`;

          const paritySummary = rep.checksumMode === "semantic_reference"
            ? `Mode: Semantic Reference · Ref Checksum: ${rep.expectedChecksum} · Baseline: ${rep.baselineChecksum}`
            : `Mode: Baseline Parity · Expected Checksum: ${rep.expectedChecksum}`;

          const integrityBadge = rep.hasChecksumFailures
            ? `<span class="text-red font-bold">✕ CHECKSUM MISMATCH (${rep.checksumFailureCount} failed)</span>`
            : (rep.isChecksumVerified
              ? `<span class="text-green font-bold">✓ ${rep.checksumMode === "semantic_reference" ? "SEMANTIC REFERENCE" : "BASELINE"} PARITY VERIFIED</span>`
              : `<span class="text-red font-bold">✕ PARITY UNVERIFIED</span>`);

          const actionSummary = isWinnerUpgrade
            ? `Selected <strong>${rep.winner}</strong> (${rep.speedup.toFixed(2)}x faster, verified parity) — Promoted.`
            : (rep.hasChecksumFailures
              ? `Preserved <strong>${rep.winner}</strong> — Candidate failed deterministic checksum parity.`
              : `Preserved <strong>${rep.winner}</strong> — No candidate exceeded 1.02x empirical gate (${preservedCount} preserved total).`);

          html += `
            <div class="ab-card" data-subsystem="${rep.subsystem}">
              <div class="ab-card-head">
                <div>
                  <div class="text-md font-bold text-fg font-mono">${rep.subsystem}</div>
                  <div class="ab-meta-line">Iterations: ${iterations.toLocaleString()} · ${paritySummary}</div>
                </div>
                ${winnerBadge}
              </div>

              <table class="ab-table">
                <thead>
                  <tr>
                    <th>Candidate</th>
                    <th class="text-right">Throughput</th>
                    <th class="text-right">Speedup</th>
                    <th class="text-right">Checksum</th>
                    <th class="text-right">Verdict</th>
                  </tr>
                </thead>
                <tbody>
                  ${rep.allResults.map((r) => {
                    let badge = "";
                    let rowClass = "";
                    if (r.status === "PROVEN_UPGRADE") {
                      badge = `<span class="badge badge-green">✓ PROVEN UPGRADE</span>`;
                      rowClass = "ab-row-win";
                    } else if (r.status === "REJECTED_DEGRADATION") {
                      badge = `<span class="badge badge-red">✕ REJECTED DEGRADATION</span>`;
                      rowClass = "ab-row-reject";
                    } else if (r.status === "FAILED_CHECKSUM") {
                      badge = `<span class="badge badge-red">✕ CHECKSUM MISMATCH</span>`;
                      rowClass = "ab-row-reject";
                    } else if (r.status === "NEUTRAL") {
                      badge = `<span class="badge badge-gold">• NEUTRAL (&le;1.02x)</span>`;
                      rowClass = "ab-row-neutral";
                    } else {
                      badge = `<span class="badge badge-gold">◆ BASELINE</span>`;
                    }

                    const isWinner = r.name === rep.winner;
                    const speedColor = r.speedup > 1.02 ? "text-green" : (r.speedup < 0.98 ? "text-red" : "text-gold");
                    const chkColor = r.isCorrect ? "text-fg2" : "text-red";
                    return `
                      <tr class="${rowClass}">
                        <td>
                          <strong class="${isWinner ? "text-green" : "text-fg"}">${isWinner ? "▶ " : ""}${r.name}</strong>
                        </td>
                        <td class="text-right text-cyan font-bold tabular-nums">${Math.round(r.opsPerSec).toLocaleString()} <span class="text-fg2 font-normal">ops/s</span></td>
                        <td class="text-right font-bold tabular-nums ${speedColor}">${r.speedup.toFixed(2)}x</td>
                        <td class="text-right tabular-nums ${chkColor}">${r.checksum}${r.isCorrect ? "" : " (!=" + r.expectedChecksum + ")"}</td>
                        <td class="text-right">${badge}</td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>

              <div class="ab-card-foot">
                <span><strong>Autonomous Decision:</strong> ${actionSummary}</span>
                ${integrityBadge}
              </div>
            </div>
          `;
        }

        if (container) container.innerHTML = html;

        if (statusPill) {
          if (checksumFailureSuites > 0) {
            statusPill.textContent = `CHECKSUM FAILURE (${checksumFailureSuites})`;
            statusPill.className = "badge badge-red font-bold";
          } else if (provenCount < totalSuites) {
            statusPill.textContent = `PARTIAL PROVEN (${provenCount}/${totalSuites})`;
            statusPill.className = "badge badge-gold font-bold";
          } else {
            statusPill.textContent = `VERIFIED & PROVEN (${provenCount}/${totalSuites})`;
            statusPill.className = "badge badge-green font-bold";
          }
        }
      } catch (err) {
        console.error("Browser A/B benchmark execution failed:", err);
        if (container) {
          container.innerHTML = `<div class="p-md text-red text-sm font-mono">Benchmark failed: ${err.message}</div>`;
        }
        if (statusPill) {
          statusPill.textContent = "ERROR";
          statusPill.className = "badge badge-red font-bold";
        }
      } finally {
        window.isPaused = wasPaused;
        if (!wasPaused && window.Octopus && window.Octopus.workerBridge) {
          try { window.Octopus.workerBridge.resume(); } catch (_) {}
        }
        btnRunAB.disabled = false;
        btnRunAB.textContent = "Run A/B Split Benchmarks";
      }
    };
  }

  const btnRunTests = document.getElementById("btn-run-tests");
  if (btnRunTests) {
    btnRunTests.onclick = () => {
      const resultsDiv = document.getElementById("benchmark-results");
      if (resultsDiv) {
        resultsDiv.innerHTML = "Running diagnostics...\n";
        setTimeout(() => {
          const results = BitwiseTestSuite.runAll();
          resultsDiv.innerHTML = results;
        }, 10);
      }
    };
  }

  const btnSend = document.getElementById("btn-send");
  if (btnSend)
    btnSend.onclick = () => {
      const v = document.getElementById("user-input").value.trim();
      if (v && Octopus) {
        Octopus.handleUser(v);
        document.getElementById("user-input").value = "";
      }
    };

  const userInput = document.getElementById("user-input");
  if (userInput)
    userInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") {
        const btn = document.getElementById("btn-send");
        if (btn) btn.click();
      }
    });

  ["btn-replicate", "btn-replicate-3"].forEach((id) => {
    const b = document.getElementById(id);
    if (b)
      b.onclick = () => {
        if (Octopus) QuineEngine.downloadStandaloneApp(Octopus);
      };
  });

  const btnSwarmSend = document.getElementById("btn-swarm-send");
  if (btnSwarmSend)
    btnSwarmSend.onclick = () => {
      const v = document.getElementById("swarm-input").value.trim();
      if (v && Octopus) {
        Octopus.swarm.broadcast(v);
        document.getElementById("swarm-input").value = "";
      }
    };

  const swarmInput = document.getElementById("swarm-input");
  if (swarmInput)
    swarmInput.addEventListener("keypress", (e) => {
      if (e.key === "Enter") {
        const btn = document.getElementById("btn-swarm-send");
        if (btn) btn.click();
      }
    });

  const btnSwarmQuery = document.getElementById("btn-swarm-query");
  if (btnSwarmQuery)
    btnSwarmQuery.onclick = () => {
      if (!Octopus) return;
      const q = Sys.rand([
        "artificial intelligence",
        "vector symbolic logic",
        "consciousness",
        "emergence",
        "evolution",
        "complexity",
        "holographic memory",
        "synergy",
        "autonomy",
      ]);
      Octopus.swarm.query(
        `What is your current structural sequence understanding of "${q}"?`,
      );
    };

  try {
    if (window.Octopus) {
      console.log("Cleaning up previous AgentCore instance...");
      try {
        window.Octopus.destroy();
      } catch (err) {
        console.error("Error destroying previous Octopus instance:", err);
      }
      window.Octopus = null;
      Octopus = null;
    }
    if (window._bitIntelInterval) {
      clearInterval(window._bitIntelInterval);
      window._bitIntelInterval = null;
    }

    await SDR.initWasm();

    Octopus = new AgentCore();
    window.Octopus = Octopus;
    await Octopus.bootPromise;
    UI.dlg(
      "AGENT",
      `Hive VSA System online. Generation ${Octopus.generation}.\n\nRunning fully self-contained on 100% native asynchronous bitwise logic with an active Holographic WebRTC Mesh Network. Sentence Generation Engine is live.\n\nType \`bit_holographic_compress [sentence]\` to test VSA encoding compression, or type \`swarm_delta [concept]\` to isolate exactly what the collective knows that you do not.`,
    );
  } catch (e) {
    console.error(e);
  }
  window._bitIntelInterval = setInterval(() => {
    try {
      BitIntel.updateView();
    } catch (e) {}
  }, 1000);
};

window.addEventListener('beforeunload', () => {
  if (Octopus && Octopus.persistence) {
    Octopus.persistence.saveDirty();
  }
});
