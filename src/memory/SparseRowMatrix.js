import { Sys } from "../utils.js";

class Row {
  constructor() {
    this.wordIdxs = [];
    this.words = [];
  }

  _binarySearch(wordIdx) {
    let low = 0;
    let high = this.wordIdxs.length - 1;
    while (low <= high) {
      const mid = (low + high) >>> 1;
      const midVal = this.wordIdxs[mid];
      if (midVal === wordIdx) return mid;
      if (midVal < wordIdx) low = mid + 1;
      else high = mid - 1;
    }
    return ~low; // Returns bitwise NOT of insertion point if not found
  }

  set(wordIdx, word) {
    const idx = this._binarySearch(wordIdx);
    if (idx < 0) {
      const insertPos = ~idx;
      // Manual shift for performance
      this.wordIdxs.push(0);
      this.words.push(0);
      for (let i = this.wordIdxs.length - 1; i > insertPos; i--) {
        this.wordIdxs[i] = this.wordIdxs[i - 1];
        this.words[i] = this.words[i - 1];
      }
      this.wordIdxs[insertPos] = wordIdx;
      this.words[insertPos] = word >>> 0;
    } else {
      this.words[idx] = word >>> 0;
    }
  }
  delete(wordIdx) {
    const idx = this._binarySearch(wordIdx);
    if (idx >= 0) {
      // Manual shift for performance
      for (let i = idx; i < this.wordIdxs.length - 1; i++) {
        this.wordIdxs[i] = this.wordIdxs[i + 1];
        this.words[i] = this.words[i + 1];
      }
      this.wordIdxs.pop();
      this.words.pop();
    }
  }
  get(wordIdx) {
    const idx = this._binarySearch(wordIdx);
    return idx >= 0 ? this.words[idx] : 0;
  }
  get size() {
    return this.wordIdxs.length;
  }
  *entries() {
    for (let i = 0; i < this.wordIdxs.length; i++) {
      yield [this.wordIdxs[i], this.words[i]];
    }
  }
  *keys() {
    for (let i = 0; i < this.wordIdxs.length; i++) {
      yield this.wordIdxs[i];
    }
  }
  *values() {
    for (let i = 0; i < this.words.length; i++) {
      yield this.words[i];
    }
  }
}

export class SparseRowMatrix {
  constructor() {
    this.rows = new Map(); // rowIdx -> Row
    this._edgeCount = 0;
  }
  setWord(u, wordIdx, word) {
    if (word === 0) {
      const row = this.rows.get(u);
      if (row) {
        const oldWord = row.get(wordIdx);
        this._edgeCount -= Sys.pc32(oldWord);
        row.delete(wordIdx);
        if (row.size === 0) this.rows.delete(u);
      }
    } else {
      let row = this.rows.get(u);
      if (!row) {
        row = new Row();
        this.rows.set(u, row);
      }
      const oldWord = row.get(wordIdx);
      this._edgeCount -= Sys.pc32(oldWord);
      row.set(wordIdx, word);
      this._edgeCount += Sys.pc32(word);
    }
  }
  getWord(u, wordIdx) {
    const row = this.rows.get(u);
    return row ? row.get(wordIdx) : 0;
  }
  setBit(u, v) {
    const wordIdx = v >> 5;
    const bit = 1 << (v & 31);
    let row = this.rows.get(u);
    if (!row) {
      row = new Row();
      this.rows.set(u, row);
    }
    const oldWord = row.get(wordIdx);
    if (!(oldWord & bit)) {
      row.set(wordIdx, oldWord | bit);
      this._edgeCount++;
      return true;
    }
    return false;
  }
  clearBit(u, v) {
    const wordIdx = v >> 5;
    const bit = 1 << (v & 31);
    const row = this.rows.get(u);
    if (row) {
      const oldWord = row.get(wordIdx);
      if (oldWord & bit) {
        const val = (oldWord & ~bit) >>> 0;
        if (val === 0) {
          row.delete(wordIdx);
          if (row.size === 0) this.rows.delete(u);
        } else {
          row.set(wordIdx, val);
        }
        this._edgeCount--;
        return true;
      }
    }
    return false;
  }
  clear() {
    this.rows.clear();
    this._edgeCount = 0;
  }
  get edgeCount() {
    return this._edgeCount;
  }
  exportBinary(packer) {
    packer.writeUint32(this.rows.size);
    for (const [u, row] of this.rows.entries()) {
      packer.writeUint32(u);
      packer.writeUint32(row.wordIdxs.length);
      for (let i = 0; i < row.wordIdxs.length; i++) {
        packer.writeUint32(row.wordIdxs[i]);
        packer.writeUint32(row.words[i]);
      }
    }
  }

  importBinary(unpacker) {
    this.clear();
    const size = unpacker.readUint32();
    for (let i = 0; i < size; i++) {
      const u = unpacker.readUint32();
      const rowLen = unpacker.readUint32();
      for (let j = 0; j < rowLen; j++) {
        const wIdx = unpacker.readUint32();
        const w = unpacker.readUint32();
        this.setWord(u, wIdx, w);
      }
    }
  }

  export() {
    return Array.from(this.rows.entries()).map(([u, row]) => {
      const rowData = [];
      for (let i = 0; i < row.wordIdxs.length; i++) {
        rowData.push([row.wordIdxs[i], row.words[i]]);
      }
      return [u, rowData];
    });
  }

  /**
   * ROI: Bit-Parallel Row Union (Merge-style).
   */
  unionMut(u, otherMatrix, otherU) {
    const otherRow = otherMatrix.rows.get(otherU);
    if (!otherRow) return;
    const oIdxs = otherRow.wordIdxs;
    const oWords = otherRow.words;
    for (let i = 0; i < oIdxs.length; i++) {
      const wIdx = oIdxs[i];
      const current = this.getWord(u, wIdx);
      this.setWord(u, wIdx, (current | oWords[i]) >>> 0);
    }
  }

  /**
   * ROI: Bitwise Row Convolution.
   * Shifts entire row by `bits` and stores in `targetU`.
   */
  convolveRowMut(u, targetU, bits) {
    const row = this.rows.get(u);
    if (!row) return;
    const ws = bits >> 5;
    const bs = bits & 31;

    // Use a Map to combine parts at the same word index efficiently
    const results = new Map();
    const rIdxs = row.wordIdxs;
    const rWords = row.words;

    for (let i = 0; i < rIdxs.length; i++) {
      const wIdx = rIdxs[i];
      const w = rWords[i];
      if (w === 0) continue;

      const pos = wIdx + ws;
      const shifted = (w << bs) >>> 0;
      const carry = bs === 0 ? 0 : w >>> (32 - bs);

      if (shifted !== 0) {
        results.set(pos, (results.get(pos) || 0) | shifted);
      }
      if (carry !== 0) {
        const nextPos = pos + 1;
        results.set(nextPos, (results.get(nextPos) || 0) | carry);
      }
    }

    // Apply results to target row
    for (const [wIdx, word] of results.entries()) {
      this.setWord(targetU, wIdx, word >>> 0);
    }
  }
  import(data) {
    this.rows.clear();
    this._edgeCount = 0;
    for (const [u, rowData] of data) {
      const row = new Row();
      for (const [wordIdx, word] of rowData) {
        row.set(wordIdx, word);
        this._edgeCount += Sys.pc32(word);
      }
      this.rows.set(u, row);
    }
  }
}
