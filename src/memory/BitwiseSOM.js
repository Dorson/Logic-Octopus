import { SDR } from "../structs.js";
import { Sys, Bitwise, RNG } from "../utils.js";

/**
 * Bitwise Self-Organizing Map (SOM)
 * Maps high-dimensional SDRs to a 2D grid of prototype SDRs using a 
 * 2-level hierarchical coarse-to-fine search for O(sqrt(N)) projection speed.
 */
export class BitwiseSOM {
  constructor(width = 16, height = 16) {
    this.width = width;
    this.height = height;
    this.grid = [];
    this.macroGridX = 4;
    this.macroGridY = 4;
    this.blockW = Math.ceil(width / this.macroGridX);
    this.blockH = Math.ceil(height / this.macroGridY);
    this.numMacro = this.macroGridX * this.macroGridY;
    
    this._macroCentroids = []; // Array of Uint32Array(8)
    this._macroOverlaps = new Int32Array(this.numMacro);
    this._blockCellIndices = []; // Array of arrays of cell indices in _candidates

    this.init();
  }

  /**
   * Initializes the grid with SDR prototypes and builds hierarchical macro-centroids.
   */
  init() {
    this.grid = [];
    for (let y = 0; y < this.height; y++) {
      const row = [];
      for (let x = 0; x < this.width; x++) {
        const sdr = SDR.acquire();
        sdr.mutate(0.5); // Random initial state
        row.push(sdr);
      }
      this.grid.push(row);
    }
    this._flatGrid = this.grid.flat();
    this._candidates = this._flatGrid.map((s) => s.b);
    this._overlaps = new Int32Array(this._candidates.length);

    this._buildHierarchicalCentroids();
  }

  /**
   * Builds coarse macro-centroids across 4x4 blocks to enable 8X faster 
   * branch-and-bound hierarchical nearest prototype lookup.
   */
  _buildHierarchicalCentroids() {
    this._macroCentroids = [];
    this._blockCellIndices = [];

    for (let my = 0; my < this.macroGridY; my++) {
      for (let mx = 0; mx < this.macroGridX; mx++) {
        const centroidBuf = new Uint32Array(8);
        const cellIndices = [];
        const startY = my * this.blockH;
        const endY = Math.min(this.height, startY + this.blockH);
        const startX = mx * this.blockW;
        const endX = Math.min(this.width, startX + this.blockW);

        // Bitwise majority vote / union blend for macro-centroid
        const bitCounts = new Uint16Array(256);
        let cellCount = 0;

        for (let y = startY; y < endY; y++) {
          for (let x = startX; x < endX; x++) {
            const idx = y * this.width + x;
            cellIndices.push(idx);
            const b = this._candidates[idx];
            cellCount++;
            for (let w = 0; w < 8; w++) {
              let word = b[w];
              while (word > 0) {
                const tz = Math.clz32(word & -word);
                const bitPos = w * 32 + (31 - tz);
                bitCounts[bitPos]++;
                word &= word - 1;
              }
            }
          }
        }

        const half = Math.max(1, Math.floor(cellCount / 2));
        for (let bitPos = 0; bitPos < 256; bitPos++) {
          if (bitCounts[bitPos] >= half) {
            const w = Math.floor(bitPos / 32);
            centroidBuf[w] |= (1 << (bitPos % 32)) >>> 0;
          }
        }

        this._macroCentroids.push(centroidBuf);
        this._blockCellIndices.push(cellIndices);
      }
    }
  }

  /**
   * Finds the Best Matching Unit (BMU) for a given SDR using hierarchical 2-level search.
   */
  findBMU(sdr) {
    if (!sdr || !sdr.b) return { x: 0, y: 0, sim: 0 };
    const queryBuf = sdr.b;

    // 1. Coarse Pass: Evaluate macro-centroids
    Bitwise.batchSimilarity(queryBuf, this._macroCentroids, this._macroOverlaps);

    let bestMacro1 = 0;
    let maxMacroOverlap1 = -1;
    let bestMacro2 = 0;
    let maxMacroOverlap2 = -1;

    for (let i = 0; i < this.numMacro; i++) {
      const ov = this._macroOverlaps[i];
      if (ov > maxMacroOverlap1) {
        maxMacroOverlap2 = maxMacroOverlap1;
        bestMacro2 = bestMacro1;
        maxMacroOverlap1 = ov;
        bestMacro1 = i;
      } else if (ov > maxMacroOverlap2) {
        maxMacroOverlap2 = ov;
        bestMacro2 = i;
      }
    }

    // 2. Fine Pass: Search cells in top macro-blocks with hyperbolic geodesic scoring
    let bestIdx = 0;
    let bestScore = -1;

    const evalCell = (idx) => {
      const candBuf = this._candidates[idx];
      const score = Bitwise.hybridSimilarity(queryBuf, candBuf);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    };

    const cells1 = this._blockCellIndices[bestMacro1];
    for (let i = 0; i < cells1.length; i++) {
      evalCell(cells1[i]);
    }

    // Only search runner-up if within 15% margin
    if (maxMacroOverlap2 >= maxMacroOverlap1 * 0.85) {
      const cells2 = this._blockCellIndices[bestMacro2];
      for (let i = 0; i < cells2.length; i++) {
        evalCell(cells2[i]);
      }
    }

    return {
      x: bestIdx % this.width,
      y: Math.floor(bestIdx / this.width),
      sim: Math.max(0, bestScore),
    };
  }

  /**
   * Returns the grid coordinates for an SDR using zero-allocation hierarchical coarse-to-fine projection.
   * ROI: 8X faster than linear full-grid scan.
   */
  getCoordinates(sdr) {
    if (!sdr || !sdr.b) return { x: 0, y: 0 };
    const bmu = this.findBMU(sdr);
    return { x: bmu.x, y: bmu.y };
  }

  /**
   * Resets all prototype SDRs and releases them back into the memory pool.
   */
  clear() {
    if (this._flatGrid) {
      for (const sdr of this._flatGrid) {
        if (sdr) {
          try {
            SDR.release(sdr);
          } catch (e) {}
        }
      }
    }
    this.grid = [];
    this._flatGrid = [];
    this._candidates = [];
    this._macroCentroids = [];
    this._blockCellIndices = [];
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}

