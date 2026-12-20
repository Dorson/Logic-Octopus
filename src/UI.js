const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);
import { Sys, UIUtils } from "./utils.js";
import { BitIntel } from "./BitIntel.js";
import { ToolForge } from "./ToolForge.js";
import { DB } from "./memory.js";
import { ViewManager } from "./ui/ViewManager.js";
import { SidebarView } from "./ui/SidebarView.js";
import { TerminalView } from "./ui/TerminalView.js";
import { BackupView } from "./ui/BackupView.js";
import { SettingsView } from "./ui/SettingsView.js";
import { LatticeView } from "./ui/LatticeView.js";
import { ToolsView } from "./ui/ToolsView.js";
import { ChatView } from "./ui/ChatView.js";
import { SwarmView } from "./ui/SwarmView.js";

import { bus } from "./bus.js";
import { decoupledUIQueue } from "./cognition/DecoupledUIQueue.js";
import { FeedDedupeTracker } from "./ui/FeedDedupeTracker.js";
import {
  appendQAAssessment,
  summarizeQAAssessments,
  getGoalContextResonance,
  getAuthenticatedInquirySummary,
  incrementQASkippedSummaryCount,
} from "./ui/EpistemicDashboardMetrics.js";

export const UI = {
  _fitHist: [],
  _pendingBatches: null,
  memoryLimit: 25000,
  viewManager: null,
  init() {
    this._pendingBatches = new Map();
    if (!Array.isArray(this._qaEvidenceWindow)) this._qaEvidenceWindow = [];
    if (!Number.isSafeInteger(this._qaSkippedSummaryCount)) this._qaSkippedSummaryCount = 0;
    if (!this._qaSkippedSummaryEventsBound) {
      bus.on("AUTONOMOUS_QA_SKIPPED", (event) => {
        const nextCount = incrementQASkippedSummaryCount(this._qaSkippedSummaryCount, event);
        if (nextCount === this._qaSkippedSummaryCount) return;
        this._qaSkippedSummaryCount = nextCount;
        this._scheduleEpistemicDashboardRender();
      });
      this._qaSkippedSummaryEventsBound = true;
    }
    if (!this._qaEvidenceEventsBound) {
      bus.on("AUTONOMOUS_QA_ASSESSED", (event) => {
        this._qaEvidenceWindow = appendQAAssessment(this._qaEvidenceWindow, event);
        this._scheduleEpistemicDashboardRender();
      });
      this._qaEvidenceEventsBound = true;
    }
    this._feedDedupeTracker = new FeedDedupeTracker({
      windowMs: 15_000,
      maxEntries: 1_024,
    });
    decoupledUIQueue.setProcessor(() => this._flushPendingBatches());

    this.viewManager = new ViewManager();
    this.viewManager.register("sidebar", SidebarView);
    this.viewManager.register("terminal", TerminalView);
    this.viewManager.register("profiler", TerminalView);
    this.viewManager.register("backup", BackupView);
    this.viewManager.register("settings", SettingsView);
    this.viewManager.register("lattice", LatticeView);
    this.viewManager.register("tools", ToolsView);
    this.viewManager.register("dialogue", ChatView);
    this.viewManager.register("swarm", SwarmView);
    this.viewManager.register("ingestion", {
      init: () => {
        if (window.DataIngestor) window.DataIngestor.init();
      },
      onActivate: () => {
        if (window.DataIngestor) {
          window.DataIngestor._isDirty = true;
          window.DataIngestor.updateUI();
        }
      },
    });

    // Event Bus Listeners
    bus.on("SYS_LOG", ({ type, msg }) => this._log(type, msg));
    bus.on("SYS_DLG", ({ src, msg, tag }) => this._dlg(src, msg, tag));
    bus.on("SYS_METRICS", (metrics) => this._updMetrics(metrics));
    bus.on("SYS_ACTION_COUNTER", ({ count }) => this._updActionCount(count));
    bus.on("SYS_LATTICE", (nodes) => this.viewManager.update("lattice", nodes));
    bus.on("SYS_TOOLS_UPDATED", () => this.viewManager.update("tools"));
    bus.on("SYS_PEERS", (peers) => this.updPeers(peers));
    bus.on("SYS_GOSSIP", ({ src, type, body, mine }) =>
      this.gossip(src, type, body, mine),
    );
    bus.on("PROC_STALL", (data) => {
      if (data) {
        this._log("WARN", `Process PID #${data.pid} [${data.name}] STALLED after ${data.elapsed || data.slice || 0}ms. Circuit breaker activated.`);
      }
    });
    bus.on("PROC_KILLED", (data) => {
      if (data) {
        this._log("WARN", `Process PID #${data.pid} [${data.name}] KILLED: ${data.reason}`);
      }
    });
  },
  _scheduleEpistemicDashboardRender() {
    if (!window.requestAnimationFrame || this._epistemicDashboardFramePending) return;
    this._epistemicDashboardFramePending = true;
    requestAnimationFrame(() => {
      this._epistemicDashboardFramePending = false;
      this._renderEpistemicDashboard(getOctopus());
    });
  },
  _renderEpistemicDashboard(oct = getOctopus()) {
    const $ = (id) => document.getElementById(id);
    const summary = summarizeQAAssessments(this._qaEvidenceWindow || []);
    const sampleEl = $("ui-qa-sample-count");
    const skippedEl = $("ui-qa-skipped-count");
    const evidenceEl = $("ui-qa-evidence-backed");
    if (skippedEl) skippedEl.textContent = String(this._qaSkippedSummaryCount || 0);
    const independentEl = $("ui-qa-independent-evidence");
    const verifiedEl = $("ui-qa-verified-count");
    const statusEl = $("ui-qa-status-mix");

    if (!summary.hasSamples) {
      if (sampleEl) sampleEl.textContent = "Awaiting QA assessments";
      if (evidenceEl) evidenceEl.textContent = "Unavailable";
      if (independentEl) independentEl.textContent = "—";
      if (verifiedEl) verifiedEl.textContent = "—";
      if (statusEl) statusEl.textContent = "No QA assessment samples yet.";
    } else {
      const rate = Math.round((summary.evidenceBackedRate || 0) * 100);
      if (sampleEl) {
        sampleEl.textContent = `${summary.sampleCount} / ${summary.sampleCapacity} (rolling)`;
      }
      if (evidenceEl) {
        evidenceEl.textContent = `${summary.evidenceBackedCount} / ${summary.sampleCount} (${rate}%)`;
      }
      if (independentEl) {
        independentEl.textContent = `${summary.independentEvidenceCount} / ${summary.sampleCount}`;
      }
      if (verifiedEl) {
        verifiedEl.textContent = `${summary.verifiedCount} / ${summary.sampleCount}`;
      }
      if (statusEl) {
        const counts = summary.counts;
        statusEl.textContent = [
          `Ineligible parse: ${counts.ineligibleParse}`,
          `Retrieval mismatch: ${counts.retrievalMismatch}`,
          `Internal consistency only: ${counts.internalConsistencyOnly}`,
          `Pending: ${counts.pending}`,
          `Other: ${counts.other}`,
        ].join(" · ");
      }
    }

    const inquiry = getAuthenticatedInquirySummary(
      oct?.thoughtSelector || oct?.inquirySelector
    );
    const inquiryEl = $("ui-validated-inquiries");
    if (inquiryEl) {
      if (!inquiry) inquiryEl.textContent = "Unavailable";
      else if (inquiry.totalAttempts === 0) inquiryEl.textContent = "No inquiry outcomes yet";
      else {
        inquiryEl.textContent =
          `${inquiry.validatedOutcomes} / ${inquiry.totalAttempts} authenticated`;
      }
    }

    const goal = this._lastDashboardGoal || null;
    const goalContextEl = $("ui-goal-context-resonance");
    const goalOriginEl = $("ui-goal-origin");
    if (!goal) {
      if (goalContextEl) goalContextEl.textContent = "No active goal";
      if (goalOriginEl) goalOriginEl.textContent = "None";
    } else {
      const resonance = getGoalContextResonance(goal, oct?.ctxSDR);
      if (goalContextEl) {
        goalContextEl.textContent = resonance === null
          ? "Unavailable"
          : `${Math.round(resonance * 100)}%`;
      }
      if (goalOriginEl) {
        const drive = String(goal.drive || "").toLowerCase();
        const isAutonomous = goal.isSyntheticGoal === true ||
          drive.startsWith("internal") ||
          drive === "proactive_operational_action" ||
          drive === "logic_consistency" ||
          drive === "synthesis";
        goalOriginEl.textContent = goal.isExplicitUserTask === true
          ? "User-requested"
          : isAutonomous ? "Autonomous/internal" : "Other / unspecified";
      }
    }
  },
  _push(id, el, limit = 100) {
    if (!this._pendingBatches) {
      this._pendingBatches = new Map();
    }
    if (!this._pendingBatches.has(id)) {
      this._pendingBatches.set(id, { elements: [], limit });
    }
    const entry = this._pendingBatches.get(id);
    entry.elements.push(el);
    entry.limit = limit;

    decoupledUIQueue.enqueue({
      type: "DOM_BATCH",
      containerId: id
    });
  },
  _flushPendingBatches() {
    if (!this._pendingBatches || this._pendingBatches.size === 0) return;
    if (typeof document === "undefined") return;

    for (const [id, entry] of this._pendingBatches.entries()) {
      const container = document.getElementById(id);
      if (!container) continue;

      const els = entry.elements;
      if (!els || els.length === 0) continue;

      const fragment = document.createDocumentFragment();
      for (let i = 0; i < els.length; i++) {
        fragment.appendChild(els[i]);
      }
      container.appendChild(fragment);

      while (container.childElementCount > entry.limit) {
        container.removeChild(container.firstElementChild);
      }
      container.scrollTop = container.scrollHeight;
    }
    this._pendingBatches.clear();
  },
  log(type, msg) {
    bus.emit("SYS_LOG", { type, msg });
  },
  _log(type, msg) {
    if (
      type === "ERR" ||
      type === "WARN" ||
      (typeof msg === "string" &&
        (msg.includes("STALL") ||
          msg.includes("FREEZE") ||
          msg.includes("CRITICAL") ||
          msg.includes("OVERLOAD")))
    ) {
      if (type === "ERR") {
        console.error(`[SYS_LOG ERR] ${msg}`);
      } else {
        console.warn(`[SYS_LOG WARN] ${msg}`);
      }
    }

    if (!this._feedDedupeTracker) {
      this._feedDedupeTracker = new FeedDedupeTracker({
        windowMs: 15_000,
        maxEntries: 1_024,
      });
    }
    const result = this._feedDedupeTracker.process(type, msg);
    for (const summary of result.summaries) {
      this._renderLogRow(summary.type, summary.message);
    }
    if (!result.emit) return;
    this._renderLogRow(type, msg);
  },
  getFeedDedupeMetrics() {
    return this._feedDedupeTracker?.getMetrics?.() || null;
  },
  _renderLogRow(type, msg) {
    const el = UIUtils.clone("tpl-term-row");
    UIUtils.setText(el, ".t-ts", Sys.time());
    const msgEl = el.querySelector(".t-msg");
    msgEl.textContent = `[${type}] ${msg}`;
    const colors = {
      SYS: "var(--fg3)",
      THK: "var(--purple)",
      THK_CHAIN: "var(--purple)",
      ACT: "var(--cyan)",
      LRN: "var(--green)",
      ERR: "var(--red)",
      SWM: "var(--gold)",
      EVO: "var(--orange)",
      NET: "var(--blue)",
      CDN: "var(--pink)",
      BIT: "var(--teal)",
      VFS: "var(--pink)",
      HIV: "var(--pink)",
      ARTIFACT: "var(--teal)",
    };
    msgEl.style.color = colors[type] || "var(--fg3)";
    this._push("terminal-log", el, 150);
  },
  dlg(src, msg, tag = "") {
    bus.emit("SYS_DLG", { src, msg, tag });
  },
  _dlg(src, msg, tag = "") {
    const el = UIUtils.clone("tpl-msg");
    const isUsr = src === "USER",
      isSys = src === "SYSTEM";
    el.style.borderLeft = `3px solid ${isUsr ? "var(--gold)" : isSys ? "var(--purple)" : "var(--blue)"}`;
    if (isSys) el.style.backgroundColor = "rgba(155,106,245,.03)";
    const senderEl = el.querySelector(".msg-sender");
    senderEl.textContent = src;
    senderEl.style.color = isUsr
      ? "var(--gold)"
      : isSys
        ? "var(--purple)"
        : "var(--blue)";
    if (tag) {
      const tEl = el.querySelector(".msg-tag");
      tEl.style.display = "inline-flex";
      tEl.textContent = tag;
      const tcol =
        tag === "WIKI" || tag === "WEATHER"
          ? "var(--cyan)"
          : tag === "TOOL"
            ? "var(--gold)"
            : tag === "HIVE"
              ? "var(--pink)"
              : "var(--purple)";
      tEl.style.color = tcol;
      tEl.style.borderColor = tcol;
      tEl.style.backgroundColor = `${tcol}1a`;
    }
    UIUtils.setText(el, ".msg-time", Sys.time());
    let body = Sys.esc(msg);
    try {
      body = this._safeMarkdown(msg);
    } catch {
      body = Sys.esc(msg).replace(/\n/g, "<br>");
    }
    el.querySelector(".msg-body").innerHTML = body;
    this._push("dialogue-log", el, 50);
    if (
      !document.getElementById("view-dialogue")?.classList.contains("active") &&
      !isUsr
    ) {
      const b = document.getElementById("badge-dialogue");
      if (b) b.style.display = "inline-flex";
    }
  },
  _safeMarkdown(text) {
    let html = Sys.esc(text);
    html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*(.*?)\*/g, "<em>$1</em>");
    html = html.replace(
      /`(.*?)`/g,
      '<code class="bg-bg2 px-xs rounded">$1</code>',
    );
    html = html.replace(/\[(.*?)\]\((.*?)\)/g, (match, label, url) => {
      if (url.startsWith("http://") || url.startsWith("https://")) {
        return `<a href="${url}" target="_blank" class="text-cyan underline">${label}</a>`;
      }
      return label;
    });
    return html.replace(/\n/g, "<br>");
  },
  updMetrics(st, cu, co, pr, bor, ent, nd, shf, bdg, state, fit, aa) {
    bus.emit("SYS_METRICS", {
      st,
      cu,
      co,
      pr,
      bor,
      ent,
      nd,
      shf,
      bdg,
      state,
      fit,
      aa,
    });
  },
  _updActionCount(count) {
    if (!Number.isSafeInteger(count) || count < 0 || !window.requestAnimationFrame) return;
    // Coalesce bursts from ActionStream, reasoning, and command dispatch into
    // one pending paint. The latest monotonic count wins; no intermediate count
    // needs its own animation-frame callback.
    this._pendingActionCount = count;
    if (this._actionCountFramePending) return;
    this._actionCountFramePending = true;
    requestAnimationFrame(() => {
      this._actionCountFramePending = false;
      const value = String(this._pendingActionCount);
      const compact = document.getElementById("ui-auto-acts");
      const detailed = document.getElementById("ui-auto-acts-mind");
      if (compact) compact.textContent = value;
      if (detailed) detailed.textContent = value;
    });
  },
  _updMetrics({ st, cu, co, pr, bor, ent, nd, shf, bdg, state, fit, aa }) {
    if (!window.requestAnimationFrame) return;
    requestAnimationFrame(() => {
      try {
        const pct = (v) => `${Math.round(v * 100)}%`;
        const $ = (id) => document.getElementById(id);
        const sc = st > 0.8 ? "var(--red)" : "var(--blue)";
        if ($("ui-stress")) $("ui-stress").textContent = pct(st);
        if ($("ui-stress-bar"))
          $("ui-stress-bar").style.cssText =
            `width:${pct(st)};background:${sc}`;
        if ($("sys-dot"))
          $("sys-dot").style.cssText =
            `background:${st > 0.8 ? "var(--red)" : "var(--green)"};box-shadow:0 0 6px ${st > 0.8 ? "var(--red)" : "var(--green)"}`;
        if ($("ui-sys-text")) $("ui-sys-text").textContent = state;
        if ($("ui-cur")) $("ui-cur").textContent = pct(cu);
        if ($("ui-cur-bar")) $("ui-cur-bar").style.width = pct(cu);
        if ($("ui-coh")) $("ui-coh").textContent = pct(co);
        if ($("ui-coh-bar")) $("ui-coh-bar").style.width = pct(co);
        if ($("ui-pres")) $("ui-pres").textContent = pct(pr);
        if ($("ui-pres-bar")) $("ui-pres-bar").style.width = pct(pr);
        if ($("ui-bor")) $("ui-bor").textContent = pct(bor);
        if ($("ui-bor-bar")) $("ui-bor-bar").style.width = pct(bor);
        if ($("ui-ent")) $("ui-ent").textContent = pct(ent);
        if ($("ui-ent-bar")) $("ui-ent-bar").style.width = pct(ent);
        if ($("ui-budget"))
          $("ui-budget").textContent = `${(bdg || 0).toFixed(1)}ms`;
        if ($("ui-nodes")) $("ui-nodes").textContent = nd;
        if ($("ui-nodes-mind")) $("ui-nodes-mind").textContent = nd;
        if ($("ui-lattice-count")) $("ui-lattice-count").textContent = nd;
        if ($("ui-shifts")) $("ui-shifts").textContent = shf;
        if ($("ui-fitness-mind")) {
          const fv =
            fit === undefined || fit === null || Number.isNaN(fit) ? 0 : fit;
          $("ui-fitness-mind").textContent = fv.toFixed(3);
          $("ui-fitness-bar").style.width = pct(Math.min(1, Math.max(0, fv)));
        }
        if ($("ui-auto-acts")) $("ui-auto-acts").textContent = aa || 0;
        if ($("ui-auto-acts-mind"))
          $("ui-auto-acts-mind").textContent = aa || 0;
        if ($("badge-nodes")) $("badge-nodes").textContent = nd;
        const oct = getOctopus();
        if ($("topbar-gen-val") && oct)
          $("topbar-gen-val").textContent = oct.generation;
        const tierText = $("compute-tier-text");
        const budgetText = $("compute-budget-text");
        if (tierText && oct && oct.workerBridge) {
          const tier = oct.workerBridge.activeTier || "AUTO";
          tierText.textContent = `TIER: ${tier.replace("_WORKER", "")}`;
        }
        if (budgetText) {
          const stats = decoupledUIQueue.getStats();
          budgetText.textContent = `RAF: ${(stats.lastFrameDurationMs || 0.1).toFixed(1)}ms`;
        }
        if (!Number.isNaN(fit)) {
          this._fitHist.push(fit);
          if (this._fitHist.length > 20) this._fitHist.shift();
        }
        const ring = $("state-ring");
        if (ring)
          ring.style.borderColor = st > 0.8 ? "var(--red)" : "var(--border2)";
        const rv = $("state-ring-val");
        if (rv) {
          rv.textContent = state.slice(0, 4);
          rv.style.color =
            st > 0.8 ? "var(--red)" : co > 0.7 ? "var(--green)" : "var(--fg)";
        }

        if ($("ui-gen"))
          $("ui-gen").textContent = oct
            ? oct.generation
            : 1;
        if ($("ui-mutations"))
          $("ui-mutations").textContent = oct
            ? oct.mutations
            : 0;

        this._lastDashboardGoal = null;
        if (
          oct &&
          oct.metaprocess &&
          oct.metaprocess.goalManager
        ) {
          const cg = oct.metaprocess.goalManager.getCurrentGoal();
          this._lastDashboardGoal = cg || null;
          if ($("ui-current-goal")) $("ui-current-goal").textContent = cg ? cg.desc : "None";
        }
        this._renderEpistemicDashboard(oct);
        if ($("ui-active-tool") && ToolForge) {
          const at = ToolForge.activeTool;
          $("ui-active-tool").textContent = at ? at : "None";
        }
        if ($("ui-interplay-consensus") && oct) {
          const ic = oct.lastInterplayConsensus;
          if (ic && ic.synthesizedText) {
            $("ui-interplay-consensus").textContent = `${ic.synthesizedText} (${Math.round((ic.confidence || 0) * 100)}%)`;
          }
        }
        if ($("ui-thought-flow") && oct) {
          const tc = oct.thoughtChain || oct.focusedThoughtChain;
          if (tc && tc.lastConclusion) {
            const next = tc.lastConclusion.nextThoughtSeed || tc.lastConclusion.nextSeed || "Continuous stream";
            $("ui-thought-flow").textContent = `${tc.lastConclusion.premise.slice(0, 28)} -> ${next.slice(0, 28)}...`;
          }
        }
        if ($("ui-wisdom-level") && oct) {
          const ts = oct.thoughtSelector || oct.inquirySelector;
          if (ts && ts.wisdomTitle) {
            $("ui-wisdom-level").textContent = `${ts.wisdomTitle} (${ts.wisdomScore || 0} pts)`;
          } else if (oct.epistemicMaturity !== undefined) {
            $("ui-wisdom-level").textContent = `Maturity: ${Math.round((oct.epistemicMaturity || 0.05) * 100)}%`;
          }
        }
        if ($("ui-thought-selection-mode") && oct) {
          const ts = oct.thoughtSelector || oct.inquirySelector;
          if (ts) {
            if (ts.hasUsefulWork) {
              $("ui-thought-selection-mode").textContent = "Active Inquiry (Evidence-Seeking)";
              $("ui-thought-selection-mode").style.color = "var(--green)";
            } else {
              $("ui-thought-selection-mode").textContent = "Quiescent Consolidation (Resting)";
              $("ui-thought-selection-mode").style.color = "var(--gold)";
            }
          }
        }
        if ($("ui-latest-artifact") && oct) {
          const art = oct.artifactSynthesizer?.lastArtifact;
          if (art) {
            $("ui-latest-artifact").textContent = `#${art.index} ${art.premise.slice(0, 22)}... [${art.status}]`;
          }
        }
      } catch (e) {}
    });
  },

  updLattice(nodes) {
    bus.emit("SYS_LATTICE", nodes);
  },
  gossip(src, type, body, mine = false) {
    const el = UIUtils.clone("tpl-gossip");
    const color = Sys.colorOf(src);
    el.style.borderLeft = `3px solid ${mine ? "var(--gold)" : type === "SYS" ? "var(--purple)" : "var(--cyan)"}`;
    if (type === "SYS") el.style.backgroundColor = "rgba(155,106,245,.03)";
    const fEl = el.querySelector(".g-from");
    fEl.textContent = mine ? "YOU" : `PEER_${Sys.shortId(src)}`;
    fEl.style.color = color;
    UIUtils.setText(el, ".g-type", type);
    UIUtils.setText(el, ".g-ts", Sys.time());
    UIUtils.setText(el, ".g-body", body);
    this._push("gossip-col", el, 50);
    if (!document.getElementById("view-swarm")?.classList.contains("active")) {
      const b = document.getElementById("badge-swarm");
      if (b) {
        b.style.display = "inline-flex";
        b.textContent = (parseInt(b.textContent) || 0) + 1;
      }
    }
    const mc = document.getElementById("swarm-msg-count");
    if (mc) mc.textContent = (parseInt(mc.textContent) || 0) + 1;
  },

  updPeers(peers) {
    const el = document.getElementById("peer-list");
    if (!el) return;
    if (!peers.size) {
      el.innerHTML = '<div class="text-xs text-fg3">No peers</div>';
    } else {
      el.innerHTML = [...peers.entries()]
        .map(([id, info]) => {
          const c = Sys.colorOf(id);
          const oct = getOctopus();
          const rep =
            oct && oct.swarm
              ? oct.swarm.reputation.get(id) || 0.5
              : 0.5;
          const repPct = Math.round(rep * 100);
          const repColor =
            rep > 0.7
              ? "var(--green)"
              : rep < 0.3
                ? "var(--red)"
                : "var(--gold)";
          return `<div class="flex items-center justify-between py-[4px] border-b border-border2"><div class="flex items-center gap-sm"><div class="w-[6px] h-[6px] rounded-full shrink-0" style="background:${c};box-shadow:0 0 4px ${c}"></div><div class="text-xs font-bold" style="color:${c}">GEN_${Sys.esc(String(info.gen || "?"))}</div><div class="text-xs text-fg3">${Sys.esc(Sys.shortId(id))}</div></div><div class="text-[8px] uppercase tracking-widest font-bold" style="color:${repColor}">TRUST ${repPct}%</div></div>`;
        })
        .join("");
    }
    if (document.getElementById("swarm-peer-count"))
      document.getElementById("swarm-peer-count").textContent = peers.size;
  },
  confirm(msg, onConfirm) {
    const el = UIUtils.clone("tpl-modal");
    UIUtils.setText(el, ".modal-body", msg);
    const overlay = el;
    overlay.querySelector(".modal-cancel").onclick = () => overlay.remove();
    overlay.querySelector(".modal-confirm").onclick = () => {
      onConfirm();
      overlay.remove();
    };
    document.body.appendChild(overlay);
  },
};

if (typeof window !== "undefined") {
  window.UI = UI;
}

export const Voice = {
  synth: typeof window !== "undefined" ? window.speechSynthesis : null,
  enabled: false,
  init() {
    document.getElementById("btn-mute").onclick = () => {
      this.enabled = !this.enabled;
      document.getElementById("btn-mute").textContent = this.enabled
        ? "🔊 Voice"
        : "🔇 Voice";
      if (!this.enabled && this.synth) this.synth.cancel();
    };
  },
  speak(text, stress = 0) {
    if (!this.enabled || !this.synth) return;
    try {
      this.synth.cancel();
      const u = new SpeechSynthesisUtterance(text.slice(0, 200));
      u.rate = Sys.clamp(0.9 + stress * 0.4, 0.6, 1.4);
      u.pitch = Sys.clamp(1 - stress * 0.2, 0.7, 1.2);
      this.synth.speak(u);
    } catch (e) {}
  },
};
