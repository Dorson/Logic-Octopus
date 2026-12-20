import { BitIntel } from "../BitIntel.js";
import { Sys, Bitwise } from "../utils.js";
import { selectTopKNodeSample } from "./topKNodeSelection.js";

export const LatticeView = {
  visibleNodes: [],
  itemHeight: 48, // px

  onUpdate(type, nodes) {
    if (type !== "lattice") return;
    if (!document.getElementById("view-lattice")?.classList.contains("active"))
      return;

    const refreshLatticeView = () => {
      if (!document.getElementById("view-lattice")?.classList.contains("active")) return;
      const tb = document.getElementById("lattice-body");
      if (!tb) return;
      const container = tb.parentElement.parentElement; // The scrollable container

      // 1. Select the globally highest-ranked eligible nodes with O(K) retained memory.
      const currentNodes = typeof window !== "undefined" &&
        window.Octopus?.graph?.nodes instanceof Map
          ? window.Octopus.graph.nodes
          : nodes;
      const graph = typeof window !== "undefined" ? window.Octopus?.graph : null;
      const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      const sample = selectTopKNodeSample(currentNodes, {
        limit: 150,
        activeNodeIds: graph?.activeNodeSet,
      });
      const endedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
      this.visibleNodes = sample.nodes;
      this.selectionStats = {
        scannedNodes: sample.scannedNodes,
        eligibleNodes: sample.eligibleNodes,
        selectedNodes: sample.selectedNodes,
        retainedCandidates: sample.retainedCandidates,
        peakHeapSize: sample.peakHeapSize,
        limit: sample.limit,
        durationMs: Math.max(0, endedAt - startedAt),
      };
      const sampleStatus = document.getElementById("lattice-sample-status");
      if (sampleStatus) {
        sampleStatus.textContent =
          `Top ${sample.selectedNodes}/${sample.eligibleNodes} eligible · scanned ${sample.scannedNodes} · ${this.selectionStats.durationMs.toFixed(1)} ms`;
      }

      // 2. Setup container for virtualization
      if (container) {
        container.style.position = "relative";
        container.style.overflowY = "auto";

        if (!this._scrollHandler) {
          this._scrollHandler = () => this._updateVirtualList();
          container.addEventListener("scroll", this._scrollHandler);
        }
      }

      // 3. Update metrics using cached/O(1) lookups
      const $ = (id) => document.getElementById(id);
      const numNodes = BitIntel.adjMatrix.nextId || 1;
      const totalE = BitIntel.adjMatrix.edgeCount;
      const maxE = (numNodes * (numNodes - 1)) / 2;
      const density = maxE > 0 ? (totalE / maxE) * 100 : 0;

      const totalPR = BitIntel.adjMatrix.totalPR || (numNodes * 1024);
      const avgPR = Math.round(totalPR / numNodes);

      if ($("metric-density"))
        $("metric-density").textContent = (density || 0).toFixed(2) + "%";
      if ($("metric-edges")) $("metric-edges").textContent = totalE;
      if ($("metric-fluidity")) {
         const fluidity = BitIntel.attention ? Bitwise.entropy(BitIntel.attention.heads.global).toFixed(2) : "0.00";
         $("metric-fluidity").textContent = fluidity;
      }
      if ($("metric-centrality")) $("metric-centrality").textContent = avgPR;
      if ($("metric-syntax"))
        $("metric-syntax").textContent = BitIntel.adjMatrix.dirEdgeCount;

      let l0 = 0, l1 = 0, l2 = 0, l3 = 0;
      if (typeof window !== "undefined" && window.Octopus && window.Octopus.graph) {
        if (typeof window.Octopus.graph.getOctetLevelStats === "function") {
          const stats = window.Octopus.graph.getOctetLevelStats();
          l0 = stats.l0;
          l1 = stats.l1;
          l2 = stats.l2;
          l3 = stats.l3;
        } else {
          let count = 0;
          for (const n of window.Octopus.graph.nodes.values()) {
            const lvl = n.level !== undefined ? n.level : (n.lbl?.startsWith("octet_forest:") ? 2 : (n.oIds && n.oIds.length >= 4 ? 1 : 0));
            if (lvl === 0) l0++;
            else if (lvl === 1) l1++;
            else if (lvl === 2) l2++;
            else l3++;
            count++;
            if (count >= 500) break;
          }
        }
      }
      if ($("metric-l0-leaves")) $("metric-l0-leaves").textContent = l0;
      if ($("metric-l1-octets")) $("metric-l1-octets").textContent = l1;
      if ($("metric-l2-roots")) $("metric-l2-roots").textContent = l2;
      if ($("metric-l3-domains")) $("metric-l3-domains").textContent = l3;
      if ($("metric-forest-coherence")) {
        const coh = (typeof window !== "undefined" && window.Octopus && window.Octopus.workingMemory?.octetSpace?.lastCoherence) || 1.0;
        $("metric-forest-coherence").textContent = coh.toFixed(2);
      }

      this._updateVirtualList();
    };

    // Multiple graph notifications may arrive in one batcher window. Coalesce
    // them so the expensive selection runs once against the latest live Map.
    if (typeof BitIntel.batcher?.pushKeyed === "function") {
      BitIntel.batcher.pushKeyed("lattice-view-refresh", refreshLatticeView);
    } else {
      BitIntel.batcher.push(refreshLatticeView);
    }
  },

  _updateVirtualList() {
    const tb = document.getElementById("lattice-body");
    if (!tb) return;
    const container = tb.parentElement.parentElement;
    if (!container) return;

    const scrollTop = container.scrollTop;
    const viewportHeight = container.clientHeight || 600;

    const buffer = 5;
    const startIndex = Math.max(
      0,
      Math.floor(scrollTop / this.itemHeight) - buffer,
    );
    const endIndex = Math.min(
      this.visibleNodes.length,
      Math.ceil((scrollTop + viewportHeight) / this.itemHeight) + buffer,
    );

    const padTop = startIndex * this.itemHeight;
    const padBottom = (this.visibleNodes.length - endIndex) * this.itemHeight;

    const frag = document.createDocumentFragment();

    if (padTop > 0) {
      const trTop = document.createElement("tr");
      trTop.style.height = `${padTop}px`;
      trTop.innerHTML = `<td colspan="4" style="padding: 0; border: none; height: ${padTop}px;"></td>`;
      frag.appendChild(trTop);
    }

    for (let i = startIndex; i < endIndex; i++) {
      const n = this.visibleNodes[i];
      const row = this._createRow(n);
      row.style.height = `${this.itemHeight}px`;
      frag.appendChild(row);
    }

    if (padBottom > 0) {
      const trBottom = document.createElement("tr");
      trBottom.style.height = `${padBottom}px`;
      trBottom.innerHTML = `<td colspan="4" style="padding: 0; border: none; height: ${padBottom}px;"></td>`;
      frag.appendChild(trBottom);
    }

    tb.innerHTML = "";
    tb.appendChild(frag);
  },

  _createRow(n) {
    if (!n) return document.createElement("tr");
    if (n.cmsH1 === undefined) {
      n.cmsH1 = Sys.murmur32(n.lbl || "", 0x1337);
      n.cmsH2 = Sys.murmur32(n.lbl || "", 0xbabe);
    }
    const freq = BitIntel.cms.queryHashes(n.cmsH1, n.cmsH2);
    const isOctet = n.oIds && n.oIds.length >= 4;
    const level = n.level !== undefined ? n.level : (n.lbl.startsWith("octet_forest:") ? 2 : (isOctet ? 1 : 0));
    const levelBadgeClass = level === 3 ? "badge-red" : level === 2 ? "badge-purple" : level === 1 ? "badge-blue" : "badge-gray";
    let idx = BitIntel.adjMatrix.idMap.get(n.id);
    const prScore = idx !== undefined ? BitIntel.adjMatrix.prScores[idx] : 1024;
    let deg = 0;
    if (idx !== undefined) {
      deg = BitIntel.adjMatrix.getDegree(idx);
    }

    const tr = document.createElement("tr");
    tr.className = "border-b border-border2 hover:bg-surface transition-colors";
    const oNames = n.oNames || [];
    tr.innerHTML = `
            <td class="text-gold font-bold py-xs truncate" style="width: 28%;">${Sys.esc(n.lbl || "")} <span class="badge ${levelBadgeClass} text-xs ml-xs">L${level}</span> ${isOctet ? '<span class="text-cyan text-xs">※</span>' : ""}</td>
            <td class="py-xs font-mono text-xs text-purple truncate" style="width: 22%;">A:${(n.act || 0).toFixed(2)} | PR:${prScore} | D:${deg}</td>
            <td class="text-teal py-xs font-bold truncate" style="width: 10%;">${freq}</td>
            <td class="py-xs truncate" style="width: 40%;">${
              oNames
                .slice(0, 5)
                .map(
                  (x) =>
                    `<span class="badge badge-blue mr-xs mb-xs">${Sys.esc(x)}</span>`,
                )
                .join("") || '<span class="text-fg3">Isolated</span>'
            }</td>
        `;
    return tr;
  },
};
