import { Sys, RNG, Bitwise } from "../utils.js";
import { FastBitSet, SDR } from "../core/structs.js";

export class BitwiseZobrist {
  constructor() {
    this.table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      this.table[i] = RNG.next() * 0xffffffff;
    }
  }

  /**
   * Compute a Zobrist hash for a given semantic state (SDR).
   * ROI: Rapid detection of identical cognitive states without scanning full 256 bits.
   * Useful for loop detection in neuro-symbolic reasoning.
   */
  hash(sdr) {
    let h = 0;
    const sb = sdr.b;
    let b0 = sb[0];
    while (b0 !== 0) {
      const bit = Sys.ctz32(b0);
      h ^= this.table[bit];
      b0 = (b0 & (b0 - 1)) >>> 0;
    }
    let b1 = sb[1];
    while (b1 !== 0) {
      const bit = Sys.ctz32(b1);
      h ^= this.table[32 | bit];
      b1 = (b1 & (b1 - 1)) >>> 0;
    }
    let b2 = sb[2];
    while (b2 !== 0) {
      const bit = Sys.ctz32(b2);
      h ^= this.table[64 | bit];
      b2 = (b2 & (b2 - 1)) >>> 0;
    }
    let b3 = sb[3];
    while (b3 !== 0) {
      const bit = Sys.ctz32(b3);
      h ^= this.table[96 | bit];
      b3 = (b3 & (b3 - 1)) >>> 0;
    }
    let b4 = sb[4];
    while (b4 !== 0) {
      const bit = Sys.ctz32(b4);
      h ^= this.table[128 | bit];
      b4 = (b4 & (b4 - 1)) >>> 0;
    }
    let b5 = sb[5];
    while (b5 !== 0) {
      const bit = Sys.ctz32(b5);
      h ^= this.table[160 | bit];
      b5 = (b5 & (b5 - 1)) >>> 0;
    }
    let b6 = sb[6];
    while (b6 !== 0) {
      const bit = Sys.ctz32(b6);
      h ^= this.table[192 | bit];
      b6 = (b6 & (b6 - 1)) >>> 0;
    }
    let b7 = sb[7];
    while (b7 !== 0) {
      const bit = Sys.ctz32(b7);
      h ^= this.table[224 | bit];
      b7 = (b7 & (b7 - 1)) >>> 0;
    }
    return h >>> 0;
  }
}
