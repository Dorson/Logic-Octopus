/**
 * SwarmView.js
 * 
 * Manages the Hive Swarm view, rendering single-column debounced telemetry counters
 * for peers, messages, synergy syncs, consensus, and learned knowledge.
 */

const getOctopus = () => (typeof window !== "undefined" ? window.Octopus : null);

function writeCounter(id, value) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = Number.isFinite(value) && value >= 0
    ? String(Math.trunc(value))
    : "Unavailable";
}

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

    // The deployed app publishes its single runtime as window.Octopus.
    // Keep authoritative transport counters separate from UI-rendered gossip rows.
    const swarm = getOctopus()?.swarm;
    const peerCount = swarm?.peers instanceof Map ? swarm.peers.size : null;
    const openPeerLinkCount = swarm?.conns instanceof Map
      ? [...swarm.conns.values()].filter(connection => connection?.open === true).length
      : null;

    writeCounter("swarm-peer-count", peerCount);
    writeCounter("swarm-open-connection-count", openPeerLinkCount);
    writeCounter("s-transport-msg-count", swarm?.msgCount);
    writeCounter("s-syncs", swarm?.syncCount);
    writeCounter("s-learned", swarm?.learnCount);
  },
};
