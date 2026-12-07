/**
 * SwarmView.js
 * 
 * Manages the Hive Swarm view, rendering single-column debounced telemetry counters
 * for peers, messages, synergy syncs, consensus, and learned knowledge.
 */

import { Sys } from "../utils.js";

export const SwarmView = {
  consensusCount: 0,
  lastRenderedCount: 0,
  _debounceTimer: null,

  init() {
    const oldContainer = document.getElementById("swarm-consensus-viz");
    if (oldContainer) oldContainer.remove();

    window.addEventListener("hive_consensus_end", () => {
      this.consensusCount++;
      this.scheduleRender();
    });

    // Debounced periodic sync every 1000ms
    setInterval(() => this.scheduleRender(), 1000);
  },

  scheduleRender() {
    if (this._debounceTimer) clearTimeout(this._debounceTimer);
    this._debounceTimer = setTimeout(() => {
      this.render();
    }, 250);
  },

  render() {
    if (!document.getElementById("view-swarm")?.classList.contains("active"))
      return;

    const consensusEl = document.getElementById("s-consensus");
    if (consensusEl) {
      consensusEl.textContent = this.consensusCount;
    }

    // Update peer & message counts if available globally
    if (typeof window !== "undefined" && window.agent && window.agent.swarm) {
      const swarm = window.agent.swarm;
      const peerCountEl = document.getElementById("swarm-peer-count");
      const msgCountEl = document.getElementById("swarm-msg-count");
      const syncsEl = document.getElementById("s-syncs");
      const learnedEl = document.getElementById("s-learned");

      if (peerCountEl && swarm.peers) {
        peerCountEl.textContent = swarm.peers.size || 0;
      }
      if (msgCountEl && swarm.messageCount) {
        msgCountEl.textContent = swarm.messageCount || 0;
      }
      if (syncsEl && swarm.syncCount) {
        syncsEl.textContent = swarm.syncCount || 0;
      }
      if (learnedEl && swarm.learnedCount) {
        learnedEl.textContent = swarm.learnedCount || 0;
      }
    }
  },
};
