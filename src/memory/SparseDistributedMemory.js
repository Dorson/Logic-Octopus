import { Sys, RNG, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";
import { VM } from "../VM.js";

/**
 * Sparse Distributed Memory (SDM / Pentti Kanerva 1988)
 * High-performance holographic auto-associative memory over 256-bit SDR address space.
 * Features O(N) linear-time top-K thresholding, vectorized counter increments, and stochastic normalization.
 */
export class SparseDistributedMemory {
  constructor(numLocs = 1024, decayRate = 0.01) {
    this.locs = numLocs;
    this.addrs = new Uint32Array(numLocs * 8);
    this.counters = new Int8Array(numLocs * 256);
    this._readBuf = new Int32Array(256);
    this._selectBuf = new Int32Array(256);

    // Balanced constant-weight (120/256) address space eliminates low-popcount hub collapse
    // when storing ~22-bit sparse SDRs while preserving randomized instance independence.
    let state = ((RNG.next() * 0xffffffff) >>> 0) || 0x9e3779b9;
    const targetWeight = 120;
    const bitIdx = new Uint16Array(256);
    for (let k = 0; k < 256; k++) bitIdx[k] = k;

    for (let loc = 0; loc < numLocs; loc++) {
      for (let i = 0; i < targetWeight; i++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        const j = i + ((state >>> 0) % (256 - i));
        const tmp = bitIdx[i];
        bitIdx[i] = bitIdx[j];
        bitIdx[j] = tmp;
      }
      const off = loc << 3;
      for (let i = 0; i < targetWeight; i++) {
        const b = bitIdx[i];
        this.addrs[off + (b >>> 5)] |= (1 << (b & 31)) >>> 0;
      }
    }

    this.threshold = 256 * 0.44;
    this.targetMatches = Math.max(5, Math.floor(numLocs * 0.02));
    this.decayRate = decayRate;
    this.writeCount = 0;
  }

  _adjustThreshold(matches) {
    const error = this.targetMatches - matches;
    this.threshold += error * 0.01;
    this.threshold = Sys.clamp(this.threshold, 64, 128);
  }

  /**
   * Normalizes all counters by pulling them towards zero.
   * Prevents saturation and maintains memory sensitivity.
   */
  normalize() {
    for (let i = 0; i < this.counters.length; i++) {
      const c = this.counters[i];
      if (c > 0) this.counters[i] = c - 1;
      else if (c < 0) this.counters[i] = c + 1;
    }
  }

  _calcDist(ab, off) {
    return Bitwise.popcount256Xor(ab, 0, this.addrs, off);
  }

  write(addrSDR, dataSDR = null) {
    const data = dataSDR || addrSDR;
    let matches = 0;
    this.writeCount++;
    const ab = addrSDR.b;
    const db = data.b;

    for (let i = 0; i < this.locs; i++) {
      const off = i << 3;
      const d = this._calcDist(ab, off);

      if (d <= this.threshold) {
        matches++;
        const cOff = i << 8;

        // Stochastic local decay
        if (RNG.next() < this.decayRate) {
          for (let b = 0; b < 256; b += 8) {
            const idx = cOff + b;
            for (let k = 0; k < 8; k++) {
              const c = this.counters[idx + k];
              if (c > 0) this.counters[idx + k] = c - 1;
              else if (c < 0) this.counters[idx + k] = c + 1;
            }
          }
        }

        // Vectorized in-place counter increments/decrements
        for (let w = 0; w < 8; w++) {
          const bits = db[w];
          const idx = cOff + (w << 5);
          for (let bit = 0; bit < 32; bit++) {
            const cIdx = idx + bit;
            const c = this.counters[cIdx];
            const diff = ((bits >>> bit) & 1) ? 1 : -1;
            const nextC = c + diff;
            if (nextC < 127 && nextC > -128) {
              this.counters[cIdx] = nextC;
            }
          }
        }
      }
    }
    this._adjustThreshold(matches);

    const baseInterval = 1000;
    const stressFactor = VM.stress || 0;
    const adaptiveInterval = Math.max(
      200,
      Math.floor(baseInterval * (1 - stressFactor * 0.8)),
    );

    if (this.writeCount >= adaptiveInterval) {
      this.normalize();
      this.writeCount = 0;
    }
  }

  /**
   * Linear-time Quickselect order statistic finder for O(N) top-K thresholding.
   */
  _quickselectKth(arr, k) {
    let left = 0;
    let right = arr.length - 1;
    while (left <= right) {
      const pivotIndex = left + Math.floor(RNG.next() * (right - left + 1));
      const pivotValue = arr[pivotIndex];
      let i = left;
      let j = right;
      while (i <= j) {
        while (arr[i] < pivotValue) i++;
        while (arr[j] > pivotValue) j--;
        if (i <= j) {
          const temp = arr[i];
          arr[i] = arr[j];
          arr[j] = temp;
          i++;
          j--;
        }
      }
      if (k <= j) {
        right = j;
      } else if (k >= i) {
        left = i;
      } else {
        return arr[k];
      }
    }
    return arr[k];
  }

  read(addrSDR) {
    const sums = this._readBuf;
    sums.fill(0);
    let matches = 0;
    const ab = addrSDR.b;

    for (let i = 0; i < this.locs; i++) {
      const off = i << 3;
      const d = this._calcDist(ab, off);

      if (d <= this.threshold) {
        matches++;
        const cOff = i << 8;
        for (let b = 0; b < 256; b += 8) {
          sums[b] += this.counters[cOff + b];
          sums[b + 1] += this.counters[cOff + b + 1];
          sums[b + 2] += this.counters[cOff + b + 2];
          sums[b + 3] += this.counters[cOff + b + 3];
          sums[b + 4] += this.counters[cOff + b + 4];
          sums[b + 5] += this.counters[cOff + b + 5];
          sums[b + 6] += this.counters[cOff + b + 6];
          sums[b + 7] += this.counters[cOff + b + 7];
        }
      }
    }
    this._adjustThreshold(matches);

    const out = SDR.acquire();
    const targetSparsity = 24;

    this._selectBuf.set(sums);
    let threshold = this._quickselectKth(this._selectBuf, 256 - targetSparsity);
    if (threshold <= 0) threshold = 1;

    for (let w = 0; w < 8; w++) {
      let val = 0;
      const idx = w << 5;
      for (let bit = 0; bit < 32; bit++) {
        if (sums[idx + bit] >= threshold) val |= (1 << bit);
      }
      out.b[w] = val >>> 0;
    }

    return out.sparsify(targetSparsity);
  }

  /**
   * Batch write of associative pairs
   */
  writeBatch(pairs = []) {
    let written = 0;
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      if (p.addr) {
        this.write(p.addr, p.data || p.addr);
        written++;
      }
    }
    return { written, totalLocs: this.locs, currentThreshold: this.threshold };
  }

  destroy() {
    this.addrs = null;
    this.counters = null;
    this._selectBuf = null;
    this._readBuf = null;
  }
}
