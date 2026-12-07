import { SDR } from "./structs.js";
import { bus } from "../bus.js";
import { UI } from "../UI.js";
import { VM } from "./VM.js";

/**
 * BitwiseRAMGovernor
 * Autonomous, non-blocking RAM and memory limits governor.
 * Dynamically enforces memory limits, performs asymmetric batch pruning,
 * recycles SDR memory pools, and prevents heap bloat.
 */
export class BitwiseRAMGovernor {
  constructor(bitIntel) {
    this.bitIntel = bitIntel;
    this.lastCheck = Date.now();
    this.checkInterval = 8000; // Check every 8 seconds
    this.highPressure = false;
    this.isReclaiming = false;
  }

  getUsedHeapMB() {
    if (typeof performance !== "undefined" && performance.memory && performance.memory.usedJSHeapSize) {
      return (performance.memory.usedJSHeapSize / 1048576).toFixed(1);
    }
    return null;
  }

  getHeapLimitMB() {
    if (typeof performance !== "undefined" && performance.memory && performance.memory.jsHeapSizeLimit) {
      return (performance.memory.jsHeapSizeLimit / 1048576).toFixed(1);
    }
    return null;
  }

  checkRAMPressure(graph) {
    const now = Date.now();
    if (now - this.lastCheck < this.checkInterval || this.isReclaiming) return this.highPressure;
    this.lastCheck = now;

    const nodeCount = graph ? graph.nodes.size : 0;
    const memLimit = Math.min(45000, UI.memoryLimit || 25000);
    const capacityRatio = nodeCount / memLimit;

    let heapRatio = 0;
    if (typeof performance !== "undefined" && performance.memory && performance.memory.jsHeapSizeLimit) {
      heapRatio = performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit;
    }

    // Trigger GC on real memory pressure (>80% capacity or >75% heap limit or node count > 40000)
    const isHigh = capacityRatio > 0.80 || heapRatio > 0.75 || nodeCount > 40000;
    this.highPressure = isHigh;

    if (isHigh) {
      const heapText = this.getUsedHeapMB() ? `${this.getUsedHeapMB()} MB` : "N/A";
      bus.emit("SYS_LOG", {
        type: "SYS",
        msg: `[RAM Governor] High memory pressure detected (Graph: ${nodeCount}/${memLimit} nodes, Heap: ${heapText}). Triggering asymmetric GC & batch pruning.`,
      });
      this.reclaimMemory(graph);
    }

    return isHigh;
  }

  reclaimMemory(graph) {
    if (!graph || this.isReclaiming) return;
    this.isReclaiming = true;

    const now = Date.now();
    const toRemove = [];
    const memLimit = Math.min(45000, UI.memoryLimit || 25000);
    const nodeCount = graph.nodes.size;
    const isUrgent = nodeCount > 40000 || nodeCount > memLimit;

    // 1. Collect low-value L0 nodes for asymmetric batch pruning
    if (!isUrgent) {
      for (const [id, node] of graph.nodes.entries()) {
        if (node.isCore || (node.flags & 32) || now - node.born < 120000) continue;
        if (node.blf < 0.20 && node.act < 0.10 && (!node.oIds || node.oIds.length < 2)) {
          toRemove.push(id);
        }
      }
    } else {
      // Hard capacity pressure: Rank all non-core nodes by importance score and reclaim down to 75% capacity
      const targetCount = Math.min(35000, Math.floor(memLimit * 0.75));
      const candidates = [];
      for (const [id, node] of graph.nodes.entries()) {
        if (!node.isCore && !(node.flags & 32)) {
          const score = (node.blf || 0.5) * 0.4 + (node.act || 0) * 0.3 + ((node.oIds ? node.oIds.length : 0) / 10) * 0.3;
          candidates.push({ id, score });
        }
      }
      candidates.sort((a, b) => a.score - b.score);
      const needed = Math.max(0, nodeCount - targetCount);
      const chunk = candidates.slice(0, needed);
      for (const item of chunk) {
        toRemove.push(item.id);
      }
    }

    // 2. Asymmetric frame-budgeted removal in smooth small batches
    if (toRemove.length > 0) {
      let idx = 0;
      const batchSize = 16; // Smooth 16-node slices per tick to avoid UI hitching
      const processBatch = () => {
        const chunk = toRemove.slice(idx, idx + batchSize);
        for (const id of chunk) {
          graph.removeNode(id, true); // suppress per-node cache clear
        }
        idx += batchSize;
        if (idx < toRemove.length) {
          if (this.bitIntel && this.bitIntel.batcher) {
            this.bitIntel.batcher.push(processBatch);
          } else {
            setTimeout(processBatch, 4);
          }
        } else {
          // Finalize cleanup once all chunks are processed
          if (this.bitIntel && typeof this.bitIntel.clearCache === "function") {
            this.bitIntel.clearCache();
          }
          if (graph.dirtyLSH) {
            graph.dirtyLSH = false;
          }
          this.isReclaiming = false;
          bus.emit("SYS_LOG", {
            type: "SYS",
            msg: `[RAM Governor] Asymmetric GC reclaimed ${toRemove.length} stale nodes. Optimized heap footprint.`,
          });
        }
      };

      if (this.bitIntel && this.bitIntel.batcher) {
        this.bitIntel.batcher.push(processBatch);
      } else {
        setTimeout(processBatch, 4);
      }
    } else {
      this.isReclaiming = false;
    }

    // 3. Trim SDR pool to prevent unbounded buffer accumulation
    if (SDR._pool.length > 256) {
      SDR._pool.length = 256;
    }
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.bitIntel = null;
    this.isReclaiming = false;
  }
}
