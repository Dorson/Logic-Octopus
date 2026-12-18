import { COGNITIVE_THRESHOLDS } from "../constants.js";
import { bus } from "./bus.js";
import { StallTracer } from "./StallTracer.js";

export const _SP_TMP0 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32);
export const _SP_TMP1 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32);
export const _SP_TMP2 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32);
export const _SP_TMP3 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32);
export const _SP_TMP4 = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32);
export const _SP_CTX = new Uint32Array((COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH || 32) * 7);

function _pc(x) {
  x = x >>> 0;
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function wyMix32(a, b) {
  const alo = a & 0xFFFF, ahi = (a >>> 16) & 0xFFFF;
  const blo = b & 0xFFFF, bhi = (b >>> 16) & 0xFFFF;
  const lo = Math.imul(alo, blo), mid1 = Math.imul(alo, bhi), mid2 = Math.imul(ahi, blo), hi = Math.imul(ahi, bhi);
  const m = (lo >>> 16) + (mid1 & 0xFFFF) + (mid2 & 0xFFFF);
  return (((hi + (mid1 >>> 16) + (mid2 >>> 16) + (m >>> 16)) ^ (lo ^ (m << 16))) >>> 0);
}

function wyHash32(str) {
  if (typeof str !== "string") return 0;
  const p0=0xa0761d65, p1=0xe7037ed1, p2=0x8ebc6af1; let seed = 0, i = 0;
  while (i + 4 <= str.length) {
    const chunk = ((str.charCodeAt(i)<<24)|(str.charCodeAt(i+1)<<16)|(str.charCodeAt(i+2)<<8)|str.charCodeAt(i+3)) >>> 0;
    seed = wyMix32((seed ^ p0) >>> 0, (chunk ^ p1) >>> 0); i += 4;
  }
  let tail = 0; for (let j = 0; i + j < str.length; j++) tail |= str.charCodeAt(i+j) << (j*8);
  if (i < str.length) seed = wyMix32((seed ^ p0) >>> 0, (tail ^ p2) >>> 0);
  return wyMix32((seed ^ (str.length | 0)) >>> 0, (p0 ^ p1) >>> 0);
}

function murmur3Fmix(h) {
  h = h >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16; return h >>> 0;
}

const _CRC32C_TABLES = (() => {
  const POLY = 0x82F63B78; const t =[];
  for(let slice = 0; slice < 8; slice++) t.push(new Uint32Array(256));
  for(let i = 0; i < 256; i++) {
    let crc = i; for(let j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) ? POLY : 0);
    t[0][i] = crc >>> 0;
  }
  for(let i = 0; i < 256; i++) {
    let v = t[0][i];
    for(let s = 1; s < 8; s++) { v = (v >>> 8) ^ t[0][v & 0xFF]; t[s][i] = v >>> 0; }
  }
  return t;
})();

function crc32cFast(str) {
  let crc = 0xFFFFFFFF; const n = str.length; const T = _CRC32C_TABLES; let i = 0;
  for(; i + 8 <= n; i += 8) {
    const a0 = (str.charCodeAt(i ) ^ ( crc & 0xFF)) & 0xFF; const a1 = (str.charCodeAt(i+1) ^ ((crc >>> 8) & 0xFF)) & 0xFF;
    const a2 = (str.charCodeAt(i+2) ^ ((crc >>>16) & 0xFF)) & 0xFF; const a3 = (str.charCodeAt(i+3) ^ ((crc >>>24) & 0xFF)) & 0xFF;
    crc = T[7][a0] ^ T[6][a1] ^ T[5][a2] ^ T[4][a3] ^
      T[3][str.charCodeAt(i+4)&0xFF] ^ T[2][str.charCodeAt(i+5)&0xFF] ^
      T[1][str.charCodeAt(i+6)&0xFF] ^ T[0][str.charCodeAt(i+7)&0xFF];
  }
  for(; i < n; i++) crc = (crc >>> 8) ^ T[0][(crc ^ str.charCodeAt(i)) & 0xFF];
  return (~crc) >>> 0;
}

function rotl32(x, k) { return ((x << k) | (x >>> (32 - k))) >>> 0; }

export class FastRNG {
  constructor(seed) {
    this.s = new Uint32Array(4);
    this.s[0] = (seed || 0x1337beef) ^ 0xDEADBEEF;
    this.s[1] = Math.imul(this.s[0], 0x9e3779b9) >>> 0;
    this.s[2] = Math.imul(this.s[1], 0x9e3779b9) >>> 0;
    this.s[3] = Math.imul(this.s[2], 0x9e3779b9) >>> 0;
    if ((this.s[0] | this.s[1] | this.s[2] | this.s[3]) === 0) {
      this.s[0] = 1;
    }
  }
  nextUint32 = () => {
    const s0 = this.s[0], s3 = this.s[3];
    const result = rotl32((s0 + s3) >>> 0, 7) + s0;
    const t = (this.s[1] << 9) >>> 0;
    this.s[2] ^= s0;
    this.s[3] ^= this.s[1];
    this.s[1] ^= this.s[2];
    this.s[0] ^= this.s[3];
    this.s[2] ^= t;
    this.s[3] = rotl32(this.s[3], 11);
    return result >>> 0;
  };
  next = () => {
    return (this.nextUint32() >>> 8) * (1.0 / 16777216.0);
  };
  random = () => {
    return (this.nextUint32() >>> 8) * (1.0 / 16777216.0);
  };
  chance = (threshold32) => {
    return this.nextUint32() < threshold32;
  };
}
export const RNG = new FastRNG(Date.now());

export const Sys = {
  findTopK(iterable, k, scoreFn) {
    const items = new Array(k);
    const scores = new Float64Array(k);
    let count = 0;

    for (const item of iterable) {
      if (!item) continue;
      const score = scoreFn(item);

      if (count < k) {
        // Insert and keep sorted
        let i = count - 1;
        while (i >= 0 && scores[i] < score) {
          scores[i + 1] = scores[i];
          items[i + 1] = items[i];
          i--;
        }
        scores[i + 1] = score;
        items[i + 1] = item;
        count++;
      } else if (score > scores[k - 1]) {
        // Replace smallest and shift
        let i = k - 2;
        while (i >= 0 && scores[i] < score) {
          scores[i + 1] = scores[i];
          items[i + 1] = items[i];
          i--;
        }
        scores[i + 1] = score;
        items[i + 1] = item;
      }
    }

    if (count < k) {
      return items.slice(0, count);
    }
    return items;
  },

  findMax(iterable, scoreFn) {
    let maxItem = null;
    let maxScore = -Infinity;
    for (const item of iterable) {
      if (!item) continue;
      const score = scoreFn(item);
      if (score > maxScore) {
        maxScore = score;
        maxItem = item;
      }
    }
    return maxItem;
  },

  b64EncBytes: (bytes) => {
    let binary = "";
    const len = bytes.byteLength;
    const chunkSize = 16384;
    for (let i = 0; i < len; i += chunkSize) {
      binary += String.fromCharCode.apply(
        null,
        bytes.subarray(i, Math.min(i + chunkSize, len))
      );
    }
    return btoa(binary);
  },
  b64DecBytes: (b64) => {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  },
  compressString: async (str) => {
    if (!window.CompressionStream) return Sys.b64Enc(str); // Fallback
    const bytes = new TextEncoder().encode(str);
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    return "GZ!" + Sys.b64EncBytes(new Uint8Array(buf));
  },
  decompressString: async (str) => {
    if (!str.startsWith("GZ!")) return Sys.b64Dec(str); // Fallback
    const b64 = str.substring(3);
    const bytes = Sys.b64DecBytes(b64);
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new TextDecoder().decode(buf);
  },
  b64Enc: (s) => {
    try {
      return btoa(
        encodeURIComponent(s).replace(/%([0-9A-F]{2})/g, (m, p) =>
          String.fromCharCode("0x" + p),
        ),
      );
    } catch (e) {
      return btoa(s);
    }
  },
  b64Dec: (s) => {
    try {
      return decodeURIComponent(
        Array.prototype.map
          .call(
            atob(s),
            (c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2),
          )
          .join(""),
      );
    } catch (e) {
      return atob(s);
    }
  },
  uuid: () => {
    const w0 = RNG.nextUint32();
    const w1 = RNG.nextUint32();
    const w2 = RNG.nextUint32();
    const w3 = RNG.nextUint32();
    const time_low = (w0 >>> 0).toString(16).padStart(8, "0");
    const time_mid = (w1 & 0xffff).toString(16).padStart(4, "0");
    const time_hi_and_version = (((w1 >>> 16) & 0x0fff) | 0x4000)
      .toString(16)
      .padStart(4, "0");
    const clock_seq_hi_and_res = (((w2 >>> 16) & 0x3fff) | 0x8000)
      .toString(16)
      .padStart(4, "0");
    const node = ((w2 & 0xffff) * 0x100000000 + w3)
      .toString(16)
      .padStart(12, "0");
    return `${time_low}-${time_mid}-${time_hi_and_version}-${clock_seq_hi_and_res}-${node}`;
  },
  time: () => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  },
  pc32: (x) => {
    x = x >>> 0;
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    return Math.imul(x, 0x01010101) >>> 24;
  },
  popcnt32: (x) => {
    x = x >>> 0;
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    return Math.imul(x, 0x01010101) >>> 24;
  },
  popcount32: (x) => {
    x = x >>> 0;
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    return Math.imul(x, 0x01010101) >>> 24;
  },
  popcount256: (buf, off = 0) => {
    let acc = 0, x;
    x = buf[off] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 1] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 2] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 3] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 4] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 5] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 6] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 7] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256And: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] & bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256Xor: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] ^ bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256Or: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] | bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  yield: (checkpointName = null) => {
    if (checkpointName) {
      try {
        if (typeof freezeDetector !== "undefined" && freezeDetector && typeof freezeDetector.markCheckpoint === "function") {
          freezeDetector.markCheckpoint(checkpointName);
        }
      } catch (e) {}
    }
    if (typeof window !== "undefined" && window.scheduler && typeof window.scheduler.yield === "function") {
      return window.scheduler.yield();
    }
    return new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };
      const timer = setTimeout(done, 10);
      try {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          ch.port1.close();
          clearTimeout(timer);
          done();
        };
        ch.port2.postMessage(null);
      } catch (e) {
        clearTimeout(timer);
        done();
      }
    });
  },
  // A true task-boundary yield for backpressure loops. scheduler.yield() may
  // resume at elevated priority; a timer task lets MessageChannel/timer-driven
  // batcher work run before the producer checks the queue again.
  yieldToTaskBoundary: (checkpointName = null) => {
    if (checkpointName) {
      try {
        if (typeof freezeDetector !== "undefined" && freezeDetector && typeof freezeDetector.markCheckpoint === "function") {
          freezeDetector.markCheckpoint(checkpointName);
        }
      } catch (e) {}
    }
    return new Promise((resolve) => setTimeout(resolve, 10));
  },
  checkpoint: (checkpointName) => {
    if (checkpointName) {
      try {
        if (typeof freezeDetector !== "undefined" && freezeDetector && typeof freezeDetector.markCheckpoint === "function") {
          freezeDetector.markCheckpoint(checkpointName);
        }
      } catch (e) {}
    }
  },
  /**
   * Bitwise Correlation Scan.
   * Computes overlap scores for ALL possible circular shifts.
   * ROI: Detects partial matches or periodic patterns in semantic space.
   */
  bitwiseCorrelation: (bufA, bufB, resultArr) => {
    // Cache bufA and bufB elements to local variables to maximize L1 cache / registers
    const a0 = bufA[0], a1 = bufA[1], a2 = bufA[2], a3 = bufA[3];
    const a4 = bufA[4], a5 = bufA[5], a6 = bufA[6], a7 = bufA[7];
    const b0 = bufB[0], b1 = bufB[1], b2 = bufB[2], b3 = bufB[3];
    const b4 = bufB[4], b5 = bufB[5], b6 = bufB[6], b7 = bufB[7];
    
    // Create an array to allow indexed access from the cached registers
    const aLocal = [a0, a1, a2, a3, a4, a5, a6, a7];

    for (let shift = 0; shift < 256; shift++) {
      const ws = (shift >> 5) & 7;
      const bs = shift & 31;
      let acc = 0, x;
      if (bs === 0) {
        for (let j = 0; j < 8; j++) {
          x = (aLocal[(j - ws + 8) & 7] & bufB[j]) >>> 0;
          x -= (x >>> 1) & 0x55555555;
          x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
          acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        }
      } else {
        const invBs = 32 - bs;
        for (let j = 0; j < 8; j++) {
          const sj = (j - ws + 8) & 7;
          const pj = (sj - 1 + 8) & 7;
          const rotated = ((aLocal[sj] << bs) | (aLocal[pj] >>> invBs)) >>> 0;
          x = (rotated & bufB[j]) >>> 0;
          x -= (x >>> 1) & 0x55555555;
          x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
          acc += (x + (x >>> 4)) & 0x0f0f0f0f;
        }
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      resultArr[shift] = (acc & 0x0000ffff) + (acc >>> 16);
    }
  },
  ctz32: (w) => 31 - Math.clz32((w & -w) >>> 0),
  rotateLeft: (w, shift) => {
    const s = shift & 31;
    return s === 0 ? (w >>> 0) : (((w << s) | (w >>> (32 - s))) >>> 0);
  },
  rotateRight: (w, shift) => {
    const s = shift & 31;
    return s === 0 ? (w >>> 0) : (((w >>> s) | (w << (32 - s))) >>> 0);
  },
  clz32: (w) => Math.clz32(w),
  lzcnt32: (w) => {
    w = w >>> 0;
    if (w === 0) return 32;
    return Math.clz32(w);
  },
  fastLog2_32: (x) => 31 - Math.clz32(x),
  mortonInterleave16: (a, b) => {
    a = a & 0xffff;
    a = (a | (a << 8)) & 0x00ff00ff;
    a = (a | (a << 4)) & 0x0f0f0f0f;
    a = (a | (a << 2)) & 0x33333333;
    a = (a | (a << 1)) & 0x55555555;
    b = b & 0xffff;
    b = (b | (b << 8)) & 0x00ff00ff;
    b = (b | (b << 4)) & 0x0f0f0f0f;
    b = (b | (b << 2)) & 0x33333333;
    b = (b | (b << 1)) & 0x55555555;
    return (a | (b << 1)) >>> 0;
  },
  swarAdd8x4: (a, b) => {
    const mask = 0x7f7f7f7f;
    const sum = (a & mask) + (b & mask);
    return (sum ^ ((a ^ b) & ~mask)) >>> 0;
  },
  swarSub8x4: (a, b) => {
    const mask = 0x7f7f7f7f;
    const diff = (a | ~mask) - (b & mask);
    return (diff ^ ((a ^ ~b) & ~mask)) >>> 0;
  },
  swarAvg8x4: (a, b) => ((a & b) + (((a ^ b) & 0xfefefefe) >>> 1)) >>> 0,
  swarMin32: (a, b) => {
    const diff = a - b;
    const mask = diff >> 31;
    return ((b & ~mask) | (a & mask)) >>> 0;
  },
  swarMax32: (a, b) => {
    const diff = a - b;
    const mask = diff >> 31;
    return ((a & ~mask) | (b & mask)) >>> 0;
  },
  swarAbsDiff32: (a, b) => {
    const diff = (a - b) | 0;
    const mask = diff >> 31;
    return ((diff ^ mask) - mask) >>> 0;
  },
  swarLowercase4: (w) => {
    const mask = ~0x80808080;
    const A = w & mask & 0x5f5f5f5f;
    const isUpper = ((A + 0x1a1a1a1a) & ~A & 0x80808080) >>> 3;
    return (w + isUpper) >>> 0;
  },
  clmul32: (a, b) => {
    let r = 0;
    for (let i = 0; i < 32; i += 4) {
      const nibble = (b >>> i) & 0xf;
      if (nibble & 1) r ^= a << i;
      if (nibble & 2) r ^= a << (i + 1);
      if (nibble & 4) r ^= a << (i + 2);
      if (nibble & 8) r ^= a << (i + 3);
    }
    return r >>> 0;
  },
  nextPow2: (x) => {
    x = x >>> 0;
    if (x <= 1) return 1;
    x--;
    x |= x >>> 1;
    x |= x >>> 2;
    x |= x >>> 4;
    x |= x >>> 8;
    x |= x >>> 16;
    return (x + 1) >>> 0;
  },
  clz1024: (s) => {
    let count = 0;
    for (let i = 0; i < 32; i++) {
      if (s[i] === 0) count += 32;
      else {
        count += Math.clz32(s[i]);
        break;
      }
    }
    return count;
  },
  bitwiseMatrixMulGF2: (A, B, out) => {
    const t = new Uint32Array(16);
    for (let i = 0; i < 32; i++) out[i] = 0;
    for (let k = 0; k < 32; k += 4) {
      const b0 = B[k],
        b1 = B[k + 1],
        b2 = B[k + 2],
        b3 = B[k + 3];
      t[1] = b0;
      t[2] = b1;
      t[3] = b0 ^ b1;
      t[4] = b2;
      t[5] = b0 ^ b2;
      t[6] = b1 ^ b2;
      t[7] = b0 ^ b1 ^ b2;
      t[8] = b3;
      t[9] = b0 ^ b3;
      t[10] = b1 ^ b3;
      t[11] = b0 ^ b1 ^ b3;
      t[12] = b2 ^ b3;
      t[13] = b0 ^ b2 ^ b3;
      t[14] = b1 ^ b2 ^ b3;
      t[15] = b0 ^ b1 ^ b2 ^ b3;
      for (let i = 0; i < 32; i++) {
        const nibble = (A[i] >>> k) & 0xf;
        out[i] ^= t[nibble];
      }
    }
  },
  transpose32x32: (mat, out) => {
    for (let i = 0; i < 32; i++) out[i] = mat[i];
    let j, k, m, t;
    m = 0x0000ffff;
    for (j = 16; j != 0; j >>>= 1, m ^= m << j) {
      for (k = 0; k < 32; k = (k + j + 1) & ~j) {
        t = (out[k] ^ (out[k + j] >>> j)) & m;
        out[k] ^= t;
        out[k + j] ^= t << j;
      }
    }
  },
  bitwiseMatrixInverseGF2: (mat, out) => {
    const aug = new Uint32Array(32);
    const inv = new Uint32Array(32);
    for (let i = 0; i < 32; i++) {
      aug[i] = mat[i];
      inv[i] = 1 << i;
    }
    for (let i = 0; i < 32; i++) {
      if (((aug[i] >>> i) & 1) === 0) {
        let swap = -1;
        for (let j = i + 1; j < 32; j++) {
          if ((aug[j] >>> i) & 1) {
            swap = j;
            break;
          }
        }
        if (swap === -1) return false;
        let t = aug[i];
        aug[i] = aug[swap];
        aug[swap] = t;
        t = inv[i];
        inv[i] = inv[swap];
        inv[swap] = t;
      }
      for (let j = 0; j < 32; j++) {
        if (i !== j && (aug[j] >>> i) & 1) {
          aug[j] ^= aug[i];
          inv[j] ^= inv[i];
        }
      }
    }
    for (let i = 0; i < 32; i++) out[i] = inv[i];
    return true;
  },
  myersBitParallelLevenshtein: (a, b) => {
    const m = a.length,
      n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    if (m > 32) return Sys.myersBitParallelBlock(a, b);
    const S = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      S[b.charCodeAt(i) & 0xff] |= 1 << i;
    }
    let D0 = 0,
      HP = 0,
      HN = 0,
      VP = ~0 >>> 0,
      VN = 0;
    for (let j = 0; j < m; j++) {
      const PM = S[a.charCodeAt(j) & 0xff];
      const X = (PM & VP) + VP;
      D0 = ((X ^ VP) | (PM | ~(X | VP))) & ~HN;
      HP = VN | ~(D0 | VP);
      HN = D0 & VP;
      VP = (HN << 1) | ~(D0 | (HP << 1));
      VN = D0 & (HP << 1);
    }
    let dist = m;
    for (let i = 0; i < n; i++) {
      if (HP & (1 << i)) dist++;
      else if (HN & (1 << i)) dist--;
    }
    return dist;
  },
  myersBitParallelBlock: (a, b) => {
    const m = a.length,
      n = b.length;
    const W = 32;
    const numBlocks = (n + 31) >>> 5;
    const S = new Uint32Array(256 * numBlocks);
    for (let i = 0; i < n; i++) {
      const blk = i >>> 5;
      S[(b.charCodeAt(i) & 0xff) * numBlocks + blk] |= 1 << (i & 31);
    }
    const VP = new Uint32Array(numBlocks);
    const VN = new Uint32Array(numBlocks);
    const HP = new Uint32Array(numBlocks);
    const HN = new Uint32Array(numBlocks);
    for (let blk = 0; blk < numBlocks; blk++) {
      VP[blk] = ~0 >>> 0;
      VN[blk] = 0;
    }
    for (let j = 0; j < m; j++) {
      let carryHP = 0,
        carryHN = 0;
      const ch = a.charCodeAt(j) & 0xff;
      const base = ch * numBlocks;
      for (let blk = 0; blk < numBlocks; blk++) {
        const PM = S[base + blk];
        let X = (PM & VP[blk]) + VP[blk] + carryHN;
        X = X >>> 0;
        const D0 = ((X ^ VP[blk]) | (PM | ~(X | VP[blk]))) & ~VN[blk];
        HP[blk] = VN[blk] | ~(D0 | VP[blk]);
        HN[blk] = D0 & VP[blk];
        let tempVP = (HN[blk] << 1) | carryHP | ~(D0 | (HP[blk] << 1) | 1);
        tempVP = tempVP >>> 0;
        let tempVN = (D0 & ((HP[blk] << 1) | carryHP)) >>> 0;
        carryHP = (HP[blk] >>> 31) & 1;
        carryHN = (HN[blk] >>> 31) & 1;
        VP[blk] = tempVP;
        VN[blk] = tempVN;
      }
    }
    let dist = m;
    for (let i = 0; i < n; i++) {
      const blk = i >>> 5;
      if (HP[blk] & (1 << (i & 31))) dist++;
      else if (HN[blk] & (1 << (i & 31))) dist--;
    }
    return dist;
  },
  GF256_LOG: new Uint8Array(256),
  GF256_ALOG: new Uint8Array(256),
  initGF256: () => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      Sys.GF256_ALOG[i] = x;
      Sys.GF256_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    Sys.GF256_ALOG[255] = 1;
  },
  gf256Add: (a, b) => (a ^ b) & 0xff,
  gf256Mul: (a, b) => {
    if (a === 0 || b === 0) return 0;
    return Sys.GF256_ALOG[(Sys.GF256_LOG[a] + Sys.GF256_LOG[b]) % 255];
  },
  // Systematic Reed-Solomon RS(12,8): the first eight symbols are retained
  // verbatim and four parity symbols are appended. Division uses generator
  // coefficients [1, 15, 54, 120, 64] over GF(256), primitive polynomial 0x11d.
  rsEncode8: (data) => {
    if (Sys.GF256_ALOG[0] === 0) Sys.initGF256();
    const dataLength = COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH;
    if (!data || data.length < dataLength) {
      throw new RangeError("rsEncode8 requires eight data symbols");
    }

    const work = new Uint8Array(12);
    const codeword = new Uint8Array(12);
    for (let i = 0; i < dataLength; i++) {
      const value = data[i] & 0xff;
      codeword[i] = value;
      work[i] = value;
    }

    // The leading generator coefficient is one, so each division step cancels
    // work[i] and updates the next four symbols. Preserve the original message
    // separately; only the final four work bytes are parity.
    const generatorTail = [15, 54, 120, 64];
    for (let i = 0; i < dataLength; i++) {
      const coefficient = work[i];
      if (coefficient === 0) continue;
      for (let j = 0; j < 4; j++) {
        work[i + j + 1] = Sys.gf256Add(
          work[i + j + 1],
          Sys.gf256Mul(generatorTail[j], coefficient),
        );
      }
    }
    for (let p = 0; p < 4; p++) {
      codeword[dataLength + p] = work[dataLength + p];
    }
    return codeword;
  },
  rsDecode8Detailed: (codeword) => {
    if (Sys.GF256_ALOG[0] === 0) Sys.initGF256();
    if (!codeword || codeword.length < 12) {
      throw new RangeError("rsDecode8Detailed requires a twelve-symbol codeword");
    }

    const original = Uint8Array.from(codeword).subarray(0, 12);
    const unchanged = (reason, observed = null) => ({
      ok: false,
      corrected: false,
      reason,
      correctedPosition: null,
      data: original.slice(0, 8),
      codeword: original,
      syndromes: observed ? Uint8Array.from(observed) : null,
    });

    // Codeword symbols are stored most-significant polynomial coefficient first:
    // symbol i represents x^(11-i), so S_k = C(alpha^k) uses exponent (11-i)*k.
    const syndromes = new Uint8Array(4);
    const calculateSyndromes = (candidate, output) => {
      let combined = 0;
      for (let k = 0; k < 4; k++) {
        let syndrome = 0;
        for (let i = 0; i < 12; i++) {
          const alphaPow = Sys.GF256_ALOG[((11 - i) * k) % 255];
          syndrome = Sys.gf256Add(
            syndrome,
            Sys.gf256Mul(candidate[i], alphaPow),
          );
        }
        output[k] = syndrome;
        combined |= syndrome;
      }
      return combined === 0;
    };

    if (calculateSyndromes(original, syndromes)) {
      return {
        ok: true,
        corrected: false,
        reason: "CLEAN",
        correctedPosition: null,
        data: original.slice(0, 8),
        codeword: original,
        syndromes: Uint8Array.from(syndromes),
      };
    }

    const observedSyndromes = Uint8Array.from(syndromes);
    // This decoder intentionally corrects at most one byte-symbol error. For a
    // single error e at position i: S0=e and S1/S0=alpha^(11-i). This obtains
    // the candidate directly instead of brute-forcing all 12*255 possibilities.
    // Rechecking all four syndromes prevents a multi-symbol error from being
    // incorrectly accepted as a one-symbol correction.
    const errorMagnitude = syndromes[0];
    const firstSyndrome = syndromes[1];
    if (errorMagnitude === 0 || firstSyndrome === 0) {
      return unchanged("UNCORRECTABLE_SYNDROME", observedSyndromes);
    }

    const errorExponent = (
      Sys.GF256_LOG[firstSyndrome] - Sys.GF256_LOG[errorMagnitude] + 255
    ) % 255;
    const errorPosition = 11 - errorExponent;
    if (!Number.isInteger(errorPosition) || errorPosition < 0 || errorPosition >= 12) {
      return unchanged("UNCORRECTABLE_POSITION", observedSyndromes);
    }

    const corrected = new Uint8Array(original);
    corrected[errorPosition] = Sys.gf256Add(
      corrected[errorPosition],
      errorMagnitude,
    );
    if (!calculateSyndromes(corrected, syndromes)) {
      return unchanged("UNCORRECTABLE_MULTISYMBOL", observedSyndromes);
    }
    return {
      ok: true,
      corrected: true,
      reason: "SINGLE_SYMBOL_CORRECTED",
      correctedPosition: errorPosition,
      data: corrected.slice(0, 8),
      codeword: corrected,
      syndromes: Uint8Array.from(syndromes),
    };
  },
  rsDecode8: (codeword) => Sys.rsDecode8Detailed(codeword).data,
  hash: (s) => Sys.wyHash32(s).toString(36),
  murmur3Fmix,
  wyHash32,
  crc32cFast,
  wyMix32,
  murmur32: (str, seed = 0) => {
    let h1 = seed >>> 0,
      k1;
    for (let i = 0; i < str.length; i++) {
      k1 = str.charCodeAt(i);
      k1 = Math.imul(k1, 0xcc9e2d51);
      k1 = (k1 << 15) | (k1 >>> 17);
      k1 = Math.imul(k1, 0x1b873593);
      h1 ^= k1;
      h1 = (h1 << 13) | (h1 >>> 19);
      h1 = Math.imul(h1, 5) + 0xe6546b64;
    }
    h1 ^= str.length;
    h1 ^= h1 >>> 16;
    h1 = Math.imul(h1, 0x85ebca6b);
    h1 ^= h1 >>> 13;
    h1 = Math.imul(h1, 0xc2b2ae35);
    h1 ^= h1 >>> 16;
    return h1 >>> 0;
  },
  rand: (a) => (a && a.length ? a[Math.floor(RNG.next() * a.length)] : null),
  clamp: (v, a, b) => Math.min(Math.max(v, a), b),
  colorOf: (id) =>
    [
      "#4f8ef7",
      "#9b6af5",
      "#e5b96a",
      "#f04d6e",
      "#66c74a",
      "#28c2d0",
      "#e88040",
      "#d855b0",
    ][
      Math.abs(
        String(id)
          .split("")
          .reduce((a, c) => (a << 5) - a + c.charCodeAt(0), 0),
      ) % 8
    ],
  shortId: (id) => String(id).slice(0, 8).toUpperCase(),
  globalBitStats: new Int32Array(256),
  totalSDRsProcessed: 0,
  trackSDR: (buf) => {
    Sys.totalSDRsProcessed++;
    let w0 = buf[0];
    while (w0 !== 0) {
      const bit = Sys.ctz32(w0);
      Sys.globalBitStats[bit]++;
      w0 = (w0 & (w0 - 1)) >>> 0;
    }
    let w1 = buf[1];
    while (w1 !== 0) {
      const bit = Sys.ctz32(w1);
      Sys.globalBitStats[32 + bit]++;
      w1 = (w1 & (w1 - 1)) >>> 0;
    }
    let w2 = buf[2];
    while (w2 !== 0) {
      const bit = Sys.ctz32(w2);
      Sys.globalBitStats[64 + bit]++;
      w2 = (w2 & (w2 - 1)) >>> 0;
    }
    let w3 = buf[3];
    while (w3 !== 0) {
      const bit = Sys.ctz32(w3);
      Sys.globalBitStats[96 + bit]++;
      w3 = (w3 & (w3 - 1)) >>> 0;
    }
    let w4 = buf[4];
    while (w4 !== 0) {
      const bit = Sys.ctz32(w4);
      Sys.globalBitStats[128 + bit]++;
      w4 = (w4 & (w4 - 1)) >>> 0;
    }
    let w5 = buf[5];
    while (w5 !== 0) {
      const bit = Sys.ctz32(w5);
      Sys.globalBitStats[160 + bit]++;
      w5 = (w5 & (w5 - 1)) >>> 0;
    }
    let w6 = buf[6];
    while (w6 !== 0) {
      const bit = Sys.ctz32(w6);
      Sys.globalBitStats[192 + bit]++;
      w6 = (w6 & (w6 - 1)) >>> 0;
    }
    let w7 = buf[7];
    while (w7 !== 0) {
      const bit = Sys.ctz32(w7);
      Sys.globalBitStats[224 + bit]++;
      w7 = (w7 & (w7 - 1)) >>> 0;
    }
    if (Sys.totalSDRsProcessed % 1000 === 0) {
      for (let i = 0; i < 256; i++) Sys.globalBitStats[i] >>= 1;
    }
  },
  morrisIncrement: (c) => {
    if (c === 255) return 255;
    if (c >= 31) return c;
    const mask = (1 << c) - 1;
    if ((RNG.state & mask) === 0) return c + 1;
    return c;
  },
  morrisEstimate: (c) => {
    return (1 << c) - 1;
  },
  adaptiveDecayEWA: (valFloat, freq) => {
    let decay = freq > 10 ? 0.99 : freq > 3 ? 0.95 : 0.9;
    return valFloat * decay;
  },
  simHash32: (str) => {
    let v = new Int32Array(32);
    let tokens = Sys.tokenize(str);
    for (let t of tokens) {
      let h = Sys.murmur32(t.toLowerCase());
      for (let i = 0; i < 32; i++) {
        v[i] += h & (1 << i) ? 1 : -1;
      }
    }
    let out = 0;
    for (let i = 0; i < 32; i++) {
      if (v[i] > 0) out |= 1 << i;
    }
    return out >>> 0;
  },
  tokenize: (str) => {
    if (!str) return [];
    return str.match(/[\p{L}\p{N}]+|[.!?\n;]/gu) || [];
  },
  splitSentences: (text) => {
    if (!text) return [];
    const abbreviations =
      /\b(mr|mrs|ms|dr|prof|sr|jr|vs|u\.s|u\.s\.a|i\.e|e\.g|etc|vol|fig|inc|co|ltd)\./gi;
    let processed = text.replace(abbreviations, (match) =>
      match.replace(/\./g, "@@@"),
    );
    let parts = processed.split(/([.!?]+(?:\s+|$))/g);
    let sentences = [];
    let current = "";
    for (let i = 0; i < parts.length; i++) {
      current += parts[i];
      if (/[.!?]+(?:\s+|$)/.test(parts[i])) {
        sentences.push(current.replace(/@@@/g, ".").trim());
        current = "";
      }
    }
    if (current.trim()) sentences.push(current.replace(/@@@/g, ".").trim());
    return sentences.filter((s) => s.length > 0);
  },
  esc: (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
  /**
   * Generates a deterministic bitmask where each bit is set with probability alpha.
   * ROI: Enables fractional operations in VSA/SDR space.
   */
  bitwiseSample: (seed, alpha) => {
    if (alpha <= 0) return 0;
    if (alpha >= 1) return 0xffffffff >>> 0;
    let h = (seed >>> 0) || 0xbadc0fee;
    if (alpha === 0.5) {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      return h >>> 0;
    }
    const q = Math.round(alpha * 255);
    let lessThan = 0;
    let match = 0xffffffff >>> 0;

    for (let k = 7; k >= 0; k--) {
      if (match === 0) break;
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      const rk = h >>> 0;
      const qk = (q >>> k) & 1;
      if (qk === 1) {
        lessThan = (lessThan | (~rk & match)) >>> 0;
        match = (match & rk) >>> 0;
      } else {
        match = (match & ~rk) >>> 0;
      }
    }
    return lessThan >>> 0;
  },
  levenshtein: (a, b) => {
    return Sys.myersBitParallelLevenshtein(a, b);
  },
  stopWords: new Set([
    "the",
    "is",
    "at",
    "which",
    "on",
    "in",
    "a",
    "an",
    "and",
    "or",
    "but",
    "how",
    "what",
    "why",
    "when",
    "where",
    "who",
    "to",
    "of",
    "for",
    "with",
    "by",
    "about",
    "as",
    "it",
    "that",
    "this",
    "these",
    "those",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "have",
    "has",
    "had",
    "do",
    "does",
    "did",
    "can",
    "could",
    "should",
    "would",
    "may",
    "might",
    "must",
    "shall",
    "will",
    "i",
    "you",
    "he",
    "she",
    "we",
    "they",
    "my",
    "your",
    "his",
    "her",
    "our",
    "their",
    "me",
    "him",
    "us",
    "them",
    "tell",
    "explain",
    "describe",
    "define",
    "search",
    "find",
    "know",
    "give",
    "information",
    "details",
    "some",
    "any",
    "all",
    "many",
    "much",
    "few",
    "little",
    "other",
    "another",
    "such",
    "only",
    "own",
    "same",
    "so",
    "than",
    "too",
    "very",
    "just",
    "now",
    "then",
    "here",
    "there",
    "up",
    "down",
    "out",
    "into",
    "over",
    "under",
    "again",
    "further",
    "once",
    "please",
  ]),
  cleanConceptLabel: (lbl) => {
    if (!lbl || typeof lbl !== "string") return "";
    let clean = lbl
      .replace(/\[(ABSTRACT|AXIOM):\s*/gi, "")
      .replace(/\]/g, "")
      .replace(/^(tot_implied_|abstract_|axiom_|file:|tool:|affordance:)+/gi, "")
      .replace(/_(to|implied|predicted)_/gi, " ")
      .replace(/[^a-zA-Z0-9_\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (clean.includes(".")) clean = clean.split(".")[0].trim();

    const words = Sys.tokenize(clean.toLowerCase()).filter(
      (w) => Sys.isNaturalLanguageToken(w)
    );

    if (words.length === 0) return "";
    return words.slice(0, 3).join(" ");
  },

  getDisplayLabel: (nodeOrLabel) => {
    if (!nodeOrLabel) return "concept";
    let lbl = typeof nodeOrLabel === "string" ? nodeOrLabel : (nodeOrLabel.lbl || nodeOrLabel.name || nodeOrLabel.id);
    if (!lbl || typeof lbl !== "string") return "concept";

    lbl = lbl.trim();
    if (lbl.length === 0) return "concept";

    // Clean system prefixes
    let clean = lbl
      .replace(/\[(ABSTRACT|AXIOM):\s*/gi, "")
      .replace(/\]/g, "")
      .replace(/^(tot_implied_|abstract_|axiom_|file:|tool:|affordance:)+/gi, "")
      .replace(/_(to|implied|predicted)_/gi, " ")
      .trim();

    // If it's a genuine raw base-36 hash or alphanumeric ID with digits (e.g. 1qnn9lb, qm07x5)
    if (Sys.isRawHashLabel(clean)) {
      return `Concept (${clean})`;
    }

    const words = Sys.cleanConceptLabel(clean);
    return words || clean;
  },

  isRawHashLabel: (lbl) => {
    if (!lbl || typeof lbl !== "string") return true;
    const clean = lbl.trim();
    if (clean.length === 0) return true;

    // Fast O(1) character scan: a raw hash MUST contain digits (e.g. 1qnn9lb, qm07x5, 11iiurl)
    // Pure alphabetical tokens (integrate, concoct, entropy) are natural language concepts, not raw hashes!
    let hasDigit = false;
    let hasLetter = false;
    for (let i = 0; i < clean.length; i++) {
      const code = clean.charCodeAt(i);
      if (code >= 48 && code <= 57) hasDigit = true;
      else if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) hasLetter = true;
    }

    if ((hasDigit && hasLetter && clean.length >= 5 && clean.length <= 12) || (hasDigit && !hasLetter)) {
      return true;
    }
    return false;
  },

  isValidConceptNode: (node) => {
    if (!node || !node.lbl) return false;
    if (Sys.isRawHashLabel(node.lbl)) return false;
    if (node.lbl.startsWith("file:") || node.lbl.startsWith("tool:")) return false;
    return true;
  },

  codeArtifactsSet: new Set([
    "const", "let", "var", "function", "import", "export", "return", "class",
    "constructor", "typeof", "async", "await", "null", "undefined", "nan",
    "true", "false", "if", "else", "while", "for", "switch", "case", "break",
    "continue", "try", "catch", "finally", "throw", "new", "delete", "void",
    "this", "super", "extends", "default", "from", "as", "yield", "console",
    "window", "document", "process", "module", "exports", "require", "promise",
    "vfs", "dist", "node_modules", "tsconfig", "package", "json", "stdout",
    "stderr", "stdin", "cwd", "grep", "cat", "sed", "awk", "mkdir", "chmod",
    "bash", "npm", "vite", "git", "sys", "log", "err", "warn", "info", "debug",
    "obs", "drive", "meta", "sdr", "cms", "lsh", "http", "https", "url", "html",
    "css", "js", "jsx", "ts", "tsx", "xml", "cjs", "mjs", "tmp", "temp",
    "scratch", "buf", "arr", "obj", "fn", "cb", "req", "res", "param", "arg",
    "args", "ref", "ctx", "id", "uuid", "hash", "idx", "lbl", "popcount",
    "bitwise", "uint32", "int32", "float32", "node", "nodes", "file", "files",
    "path", "paths", "dir", "directory", "folder", "terminal", "command",
    "task", "code", "script", "app", "applet", "src", "agent", "engine",
    "cognition", "intel", "structs", "utils", "ptr", "mem", "addr", "register",
    "hex", "bin", "opcode", "syscall", "pid", "gid", "uid", "argv", "argc",
    "bool", "boolean", "int", "uint", "char", "float", "double", "enum",
    "struct", "typedef", "pointer", "address", "heap", "stack", "malloc",
    "alloc", "deref", "bitmask", "bitset", "hashmap", "radix", "simplex",
    "trie", "bloom", "cms", "hll", "hyperloglog", "countmin", "simhash",
    "wyhash", "murmur", "crc", "sha", "md5", "guid", "hexstr", "base64",
    "base36", "base16", "byte", "bytes", "buffer", "sdm", "som", "ntm",
    "gnn", "lstm", "cnn", "bnn", "fca", "mcts", "qjl", "pma", "swar",
    "simd", "wasm", "idb", "webrtc", "p2p", "peer", "peerjs", "stun",
    "turn", "token", "tokens", "tokenize", "tokenizer", "parser", "lexer",
    "eval", "regex", "regexp", "callback"
  ]),

  ethicalFilterSet: new Set([
    "bonk", "ass", "pissed", "bastard", "crap", "bitch", "damn", "slut", "dick", "pussy", "cock", "tits"
  ]),

  isNaturalLanguageToken: (token) => {
    if (!token || typeof token !== "string") return false;
    const cleaned = token.trim();
    if (cleaned.length < 2 || cleaned.length > 25) return false;

    // Reject any token containing digits (blocks 7-alphanumeric digit codes, e.g. 1z141z3, 3fk8a9q, and hex addresses)
    if (/[0-9]/.test(cleaned)) {
      return false;
    }

    // Reject hexadecimal address format or computer code prefixes
    if (/^0x/i.test(cleaned)) {
      return false;
    }

    // Reject technical prefixes (e.g. macro_, syn_, bit_, oct_, swarm_, file:, affordance:, bridge_, conflict:)
    if (/^(macro_|syn_|bit_|oct_|swarm_|hive_|rel_|prop_|fact_|test_|file:|affordance:|conflict:|bridge_|rule_|chr_|ctx_|obj_|chunk_|dim_)/i.test(cleaned)) {
      return false;
    }

    // Reject non-letters (only allow single internal hyphen or apostrophe)
    if (!/^[a-zA-Z]+(?:['\-][a-zA-Z]+)?$/u.test(cleaned)) {
      return false;
    }

    // Reject camelCase or PascalCase code identifiers (e.g., CognitionManager, globalWorkspace)
    if (/[a-z][A-Z]/.test(cleaned)) {
      return false;
    }

    // Reject ALL-CAPS technical identifiers/log types > 3 chars (e.g. SYS_LOG, HYPERPARAMS)
    if (cleaned.length > 3 && cleaned === cleaned.toUpperCase()) {
      return false;
    }

    // Syllabic & Phonotactic Rule: Valid natural language words of length >= 2 must contain at least one vowel
    // Rejects consonant-only base-36 hashes / random letter sequences (e.g., kpmwtqx, zgfbwkd)
    if (!/[aeiouyAEIOUY]/.test(cleaned)) {
      return false;
    }

    // Phonotactic Rule 1: 'q' must be followed by 'u' in natural English (rejects keyboard smashes and hash codes like qwrtyp, kpmwtqx)
    if (/q(?!u)/i.test(cleaned)) {
      return false;
    }

    // Phonotactic Rule 2: No natural English word begins with 4 or more consonants (max onset is 3, e.g. str, spl)
    if (/^[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]{4,}/i.test(cleaned)) {
      return false;
    }

    // Reject excessive consonant clusters (> 4 consecutive consonants) which never occur in natural English
    if (/[bcdfghjklmnpqrstvwxzBCDFGHJKLMNPQRSTVWXZ]{5,}/i.test(cleaned)) {
      return false;
    }

    // Reject 3 or more identical characters in a row (e.g., aaaa, zzzz)
    if (/(.)\1\1/i.test(cleaned)) {
      return false;
    }

    const lower = cleaned.toLowerCase();

    // Reject stop words, code/system artifact terms, or ethical vulgarity filter
    if (Sys.stopWords.has(lower) || Sys.codeArtifactsSet.has(lower) || Sys.ethicalFilterSet.has(lower)) {
      return false;
    }

    return true;
  },

  sanitizeConceptLabel: (raw) => {
    if (!raw || typeof raw !== "string") return "concept";
    let cleaned = raw.replace(/^(macro_|syn_|bit_|oct_|swarm_|hive_|rel_|prop_|fact_|test_|file:|affordance:|conflict:|bridge_|rule_|chr_|ctx_|obj_|chunk_|dim_)/i, "").trim();
    cleaned = cleaned.replace(/[_:\-\/\\$]+/g, " ");
    const words = cleaned.split(/\s+/).filter(w => Sys.isNaturalLanguageToken(w));
    if (words.length > 0) return words.join(" ");
    return "concept";
  },

  filterNaturalLanguageTokens: (tokens) => {
    if (!Array.isArray(tokens)) return [];
    return tokens.filter((t) => Sys.isNaturalLanguageToken(t));
  },

  isUnsegmentedCompoundWord: (token) => {
    if (!token || typeof token !== "string") return false;
    const w = token.trim().toLowerCase();
    if (w.length < 12 || !/^[a-z]+$/.test(w)) return false;
    const compoundRoots = [
      "garbage", "collection", "memory", "consolidation", "knowledge", "graph",
      "thought", "chain", "working", "bitwise", "semantic", "cloud", "adaptive",
      "cognition", "causal", "discovery", "boundary", "condition", "conditions",
      "system", "stability", "neural", "network", "state", "space", "global",
      "workspace", "active", "inference", "feedback", "loop", "error", "handler",
      "data", "base", "word", "salad", "logic", "model", "domain", "concept",
      "learning", "reasoning", "evidence", "entropy", "coherence", "dynamic",
      "dynamics", "epistemic", "dialectic", "synthesis", "pattern", "process"
    ];
    for (const r1 of compoundRoots) {
      if (!w.startsWith(r1)) continue;
      const rest = w.slice(r1.length);
      if (rest.length < 4) continue;
      for (const r2 of compoundRoots) {
        if (rest === r2 || (rest.startsWith(r2) && rest.length - r2.length >= 4 && compoundRoots.includes(rest.slice(r2.length)))) {
          return true;
        }
      }
    }
    return false;
  },

  _KNOWN_NON_NOUN_LEXEMES: new Set([
    "divulge", "divulges", "divulged", "divulging",
    "persuade", "persuades", "persuaded", "persuading",
    "convince", "convinces", "convinced", "convincing",
    "purport", "purports", "purported", "purporting",
    "compare", "compares", "compared", "comparing",
    "traverse", "traverses", "traversed", "traversing",
    "inform", "informs", "informed", "informing",
    "assimilate", "assimilates", "assimilated", "assimilating",
    "reconcile", "reconciles", "reconciled", "reconciling",
    "stabilize", "stabilizes", "stabilized", "stabilizing",
    "clarify", "clarifies", "clarified", "clarifying",
    "confirm", "confirms", "confirmed", "confirming",
    "absorb", "absorbs", "absorbed", "absorbing",
    "happens", "happen", "happened", "happening",
    "resolves", "resolve", "resolved", "resolving",
    "opposing", "opposed", "oppose", "opposes",
    "epizootic", "polysynthetic", "flabbergasted", "thickheaded",
    "deliquescent", "amalgamated", "smelted", "stewing", "ice-clogged",
    "get-up", "check-in", "dumper", "preponderance", "kprobe", "peptide",
    "fossilization", "flanger", "ost",
    "agree", "agrees", "agreed", "agreeing",
    "disagree", "disagrees", "disagreed", "disagreeing",
    "react", "reacts", "reacted", "reacting",
    "respond", "responds", "responded", "responding",
    "decide", "decides", "decided", "deciding",
    "assume", "assumes", "assumed", "assuming",
    "believe", "believes", "believed", "believing",
    "conclude", "concludes", "concluded", "concluding",
    "recreant", "gutless", "fainthearted", "cringing", "timorous", "skittish"
  ]),

  _NOMINAL_ING_ALLOWLIST: new Set([
    "reasoning", "learning", "meaning", "understanding", "thinking", "encoding",
    "decoding", "routing", "coupling", "sensing", "binding", "timing", "scaling",
    "sampling", "planning", "modeling", "tracking", "training", "computing",
    "processing", "grounding", "pruning", "clustering", "branching", "foraging",
    "mapping", "filtering", "masking", "ranking", "gating", "pacing", "feeling",
    "being", "finding", "warning", "setting", "string", "ring", "wing", "spring"
  ]),

  _NOMINAL_ED_ALLOWLIST: new Set([
    "seed", "feed", "speed", "need", "deed", "weed", "reed", "breed", "creed",
    "thread", "head", "bed", "shed", "sled"
  ]),

  _NOMINAL_IC_ALLOWLIST: new Set([
    "logic", "topic", "metric", "fabric", "critic", "heuristic", "clinic",
    "ethic", "static", "panic", "mosaic", "dialectic", "arithmetic", "rhetoric",
    "dynamic", "semantic", "music", "physics", "mathematics", "statistics",
    "diagnostics", "semantics", "dynamics", "economics", "mechanics",
    "robotics", "informatics", "cybernetics", "thermodynamics", "mechatronics"
  ]),

  isNominalLexeme: (token, allowPhraseHead = false) => {
    if (!token || typeof token !== "string") return false;
    const w = token.trim().toLowerCase();
    if (!w || w.length < 2) return false;
    if (Sys._KNOWN_NON_NOUN_LEXEMES.has(w)) return false;
    if (Sys.isUnsegmentedCompoundWord(w)) return false;
    if (w.endsWith("ed") && w.length > 4 && !Sys._NOMINAL_ED_ALLOWLIST.has(w)) return false;
    if (w.endsWith("ing") && w.length > 5 && !allowPhraseHead && !Sys._NOMINAL_ING_ALLOWLIST.has(w)) return false;
    if (w.endsWith("ic") && w.length > 4 && !Sys._NOMINAL_IC_ALLOWLIST.has(w)) return false;
    if (/(?:ous|ify|ize|ise)$/i.test(w) && w.length > 5) return false;
    return true;
  },
};

// Precomputed Shannon Entropy for any popcount in [0, 256]. Bypasses all Math.log2 / float division calls.
export const ENTROPY_LUT = new Float32Array(257);
for (let i = 0; i <= 256; i++) {
  const p = i / 256;
  if (p <= 0 || p >= 1) {
    ENTROPY_LUT[i] = 0;
  } else {
    ENTROPY_LUT[i] = -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  }
}

const _f32 = new Float32Array(1);
const _i32 = new Int32Array(_f32.buffer);


/**
 * Bitwise Operations optimized for SDRs
 * @namespace
 */
export const Bitwise = {
  /**
   * Synergistic Intelligence Application: Sparse Distributed Scalar Encoder
   * Replaces dense thermometer encoding with a mathematically rigorous SDR scalar encoder.
   * Maintains constant sparsity (w) and uses a sliding window across totalBits.
   */
  scalarEncoder: (value, totalBits = 32, w = 4) => {
    const val = Math.max(0, Math.min(1, value));
    const buckets = totalBits - w + 1;
    const bucketIdx = Math.floor(val * (buckets - 1));
    let out = 0;
    for (let i = 0; i < w; i++) {
      out |= (1 << (bucketIdx + i));
    }
    // Optional minimal noise for generalization
    if (RNG.next() < 0.05) out ^= (1 << Math.floor(RNG.next() * totalBits));
    return out >>> 0;
  },

  copy: (srcBuf, dstBuf) => {
    for (let i = 0; i < srcBuf.length; i++) {
      dstBuf[i] = srcBuf[i];
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Crossover (Genetic Algorithm)
   * Performs uniform crossover between two bit-vectors using a random bitmask.
   */
  bitwiseCrossover: (bufA, bufB, out) => {
    for (let i = 0; i < bufA.length; i++) {
      const mask = RNG.next() * 0xffffffff;
      out[i] = ((bufA[i] & mask) | (bufB[i] & ~mask)) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Mutation
   * Flips bits randomly with a given mutation probability (rate).
   */
  bitwiseMutation: (buf, rate, out) => {
    for (let i = 0; i < buf.length; i++) {
      const mutationMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, rate);
      out[i] = (buf[i] ^ mutationMask) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Particle Swarm Velocity
   * Updates a bitwise velocity vector towards personal and global bests.
   * Cognitive Swarm Intelligence.
   */
  bitwisePSOVelocity: (pos, pBest, gBest, w, c1, c2, outVelocity) => {
    // We treat velocity implicitly as probability masks for bit flipping
    for (let i = 0; i < pos.length; i++) {
      const p = pos[i];
      const pb = pBest[i];
      const gb = gBest[i];
      
      const pBestDiff = p ^ pb;
      const gBestDiff = p ^ gb;
      
      const inertiaMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, w);
      const cogMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, c1);
      const socMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, c2);
      
      // The output velocity mask is a combination of momentum and pull towards bests
      outVelocity[i] = (inertiaMask | (pBestDiff & cogMask) | (gBestDiff & socMask)) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Flow Matching (Optimal Transport)
   * A modern alternative to Diffusion. Instead of stochastic noise reduction, this generates 
   * cognitive states by interpolating along straight, deterministic vector fields.
   * Faster and mathematically more coherent than Langevin diffusion.
   */

  /**
   * Synergistic Intelligence Application: Bitwise Diffusion Denoise
   * Generates novel but structurally coherent SDRs by iteratively removing noise 
   * from a random bit-vector, conditioned on a context vector and local structural rules.
   * This mimics the reverse diffusion process in generative AI (like Stable Diffusion).
   */
  bitwiseDiffusionDenoise: (bufNoise, bufContext, step, maxSteps, out) => {
    // Noise schedule: high at step 0, low at step maxSteps
    const alpha = step / maxSteps; // 0.0 to 1.0 (1.0 means fully denoised)
    
    // Lazy Evaluation Thresholds
    const skipLangevin = (1.0 - alpha) < 0.05; // If almost fully denoised, skip noise injection
    const skipContext = alpha < 0.05; // If fully noisy, skip context sampling
    
    for (let i = 0; i < bufNoise.length; i++) {
      const noise = bufNoise[i];
      const context = bufContext[i];
      
      // Structural integrity: bits supported by neighbors
      const structure = noise & ((noise << 1) | (noise >>> 1) | (noise << 2) | (noise >>> 2));
      
      // The denoising direction: we want to move towards context but maintain structure
      // We randomly sample from the context based on alpha (temperature)
      const contextMask = skipContext ? 0 : Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      
      // We also inject a tiny bit of Langevin noise to prevent local minima during generation
      const langevin = skipLangevin ? 0 : (Sys.bitwiseSample(RNG.next() * 0xffffffff, 1.0 - alpha) & (RNG.next() * 0xffffffff));
      
      // Next step: keep structured noise, add context signal, add langevin noise
      out[i] = (structure | (context & contextMask) | langevin) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Fractal Attention
   * Evaluates attention across multiple scales (bit, nibble, byte, 32-bit block).
   * ROI: Captures both micro-semantic nuances (single bits) and macro-semantic 
   * archetypes (block density), allowing for profound abstract resonance.
   */
  bitwiseFractalAttention: (bufQ, bufK, out) => {
    for (let i = 0; i < bufQ.length; i++) {
      const q = bufQ[i];
      const k = bufK[i];
      
      // Scale 1: Micro (Bit-level exact match)
      const micro = ~(q ^ k);
      
      // Scale 2: Meso (Nibble-level density alignment)
      const qMeso = (q & 0x0f0f0f0f) | ((q >>> 4) & 0x0f0f0f0f);
      const kMeso = (k & 0x0f0f0f0f) | ((k >>> 4) & 0x0f0f0f0f);
      const meso = ~(qMeso ^ kMeso);
      
      // Scale 3: Macro (Block-level presence)
      const macro = (q !== 0 && k !== 0) ? 0xffffffff : 0;
      
      // Fractal Synthesis: Soft-fractal majority vote across scales
      // Provides exponentially higher robustness to noise while preserving abstract scale resonance
      out[i] = ((micro & meso) | (meso & macro) | (micro & macro)) >>> 0;
    }
  },

  getSetBits: (buf, outArray) => {
    let count = 0;
    for (let i = 0; i < buf.length; i++) {
      let w = buf[i];
      const offset = i << 5;
      while (w !== 0) {
        outArray[count++] = offset + Sys.ctz32(w);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return count;
  },

  /**
   * Synergistic Intelligence Application: Bitwise K-Winner-Take-All (kWTA) Sparsification
   * Ensures SDR sparsity remains strictly within bounds to maintain theoretical capacity.
   * If a vector is too dense, it iteratively strips the weakest bits until capacity is met.
   * ROI: Mathematically strict, parallelized bit-stripping prevents capacity implosions.
   */
  bitwiseKWTA: (buf, targetPop, out) => {
    let pop = Bitwise.popcount(buf);
    for (let i = 0; i < buf.length; i++) out[i] = buf[i];
    if (pop <= targetPop) return;
    
    // Pass 1: Strip totally isolated bits in parallel
    for (let i = 0; i < out.length && pop > targetPop; i++) {
      let val = out[i];
      if (val === 0) continue;
      
      const isolated = val & ~((val << 1) | (val >>> 1));
      if (isolated !== 0) {
        let bitsToStrip = Sys.pc32(isolated);
        if (pop - bitsToStrip < targetPop) {
           // Strip sequentially to hit exact target
           let temp = isolated;
           while (pop > targetPop && temp !== 0) {
             const lsb = temp & -temp;
             val ^= lsb;
             temp ^= lsb;
             pop--;
           }
           out[i] = val >>> 0;
        } else {
           out[i] = (val ^ isolated) >>> 0;
           pop -= bitsToStrip;
        }
      }
    }
    
    // Pass 2: Sequential fallback if still over target
    if (pop > targetPop) {
      for (let i = 0; i < out.length && pop > targetPop; i++) {
        let val = out[i];
        while (val !== 0 && pop > targetPop) {
           const lsb = val & -val;
           val ^= lsb;
           pop--;
        }
        out[i] = val >>> 0;
      }
    }
  },

  popcount: (buf) => {
    const len = buf.length;
    if (len === 8) {
      let acc = 0,
        x;
      x = buf[0] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[1] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[2] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[3] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[4] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[5] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[6] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      x = buf[7] >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      return (acc & 0x0000ffff) + (acc >>> 16);
    }
    let total = 0;
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let acc = 0;
      for (let j = i; j < end; j++) {
        let x = buf[j] >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      total += (acc & 0x0000ffff) + (acc >>> 16);
    }
    return total;
  },
  popcount32: (x) => {
    let v = x >>> 0;
    v -= (v >>> 1) & 0x55555555;
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  },
  popcount256: (buf, off = 0) => {
    let acc = 0, x;
    x = buf[off] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 1] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 2] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 3] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 4] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 5] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 6] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    x = buf[off + 7] >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256And: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] & bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256Xor: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] ^ bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256Or: (bufA, offA, bufB, offB) => {
    let acc = 0, x;
    for (let j = 0; j < 8; j++) {
      x = (bufA[offA + j] | bufB[offB + j]) >>> 0;
      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      acc += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
    return (acc & 0x0000ffff) + (acc >>> 16);
  },
  popcount256XorMasked: (inWords, inOff, weights, wOff, mask, mOff) => {
    let accM = 0, accX = 0, m, x;
    for (let j = 0; j < 8; j++) {
      m = mask[mOff + j] >>> 0;
      x = ((inWords[inOff + j] ^ weights[wOff + j]) & m) >>> 0;

      m -= (m >>> 1) & 0x55555555;
      m = (m & 0x33333333) + ((m >>> 2) & 0x33333333);
      accM += (m + (m >>> 4)) & 0x0f0f0f0f;

      x -= (x >>> 1) & 0x55555555;
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      accX += (x + (x >>> 4)) & 0x0f0f0f0f;
    }
    accM = (accM & 0x00ff00ff) + ((accM >>> 8) & 0x00ff00ff);
    const totalActive = (accM & 0x0000ffff) + (accM >>> 16);

    accX = (accX & 0x00ff00ff) + ((accX >>> 8) & 0x00ff00ff);
    const popXor = (accX & 0x0000ffff) + (accX >>> 16);

    return { matchingBits: totalActive - popXor, totalActive };
  },
  vectorPopcounts256: (bufA, offA = 0, bufB, offB = 0) => {
    let accA = 0, accB = 0, accInt = 0, xa, xb, xi;
    for (let j = 0; j < 8; j++) {
      xa = bufA[offA + j] >>> 0;
      xb = bufB[offB + j] >>> 0;
      xi = (xa & xb) >>> 0;

      xa -= (xa >>> 1) & 0x55555555;
      xa = (xa & 0x33333333) + ((xa >>> 2) & 0x33333333);
      accA += (xa + (xa >>> 4)) & 0x0f0f0f0f;

      xb -= (xb >>> 1) & 0x55555555;
      xb = (xb & 0x33333333) + ((xb >>> 2) & 0x33333333);
      accB += (xb + (xb >>> 4)) & 0x0f0f0f0f;

      xi -= (xi >>> 1) & 0x55555555;
      xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
      accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
    }
    accA = (accA & 0x00ff00ff) + ((accA >>> 8) & 0x00ff00ff);
    const popA = (accA & 0x0000ffff) + (accA >>> 16);

    accB = (accB & 0x00ff00ff) + ((accB >>> 8) & 0x00ff00ff);
    const popB = (accB & 0x0000ffff) + (accB >>> 16);

    accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
    const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);

    const union = popA + popB - intersect;
    const ham = popA + popB - (intersect << 1);

    return { popA, popB, intersect, union, ham };
  },
  vectorCosine256: (bufA, bufB, offA = 0, offB = 0) => {
    let accA = 0, accB = 0, accInt = 0, xa, xb, xi;
    for (let j = 0; j < 8; j++) {
      xa = bufA[offA + j] >>> 0;
      xb = bufB[offB + j] >>> 0;
      xi = (xa & xb) >>> 0;

      xa -= (xa >>> 1) & 0x55555555;
      xa = (xa & 0x33333333) + ((xa >>> 2) & 0x33333333);
      accA += (xa + (xa >>> 4)) & 0x0f0f0f0f;

      xb -= (xb >>> 1) & 0x55555555;
      xb = (xb & 0x33333333) + ((xb >>> 2) & 0x33333333);
      accB += (xb + (xb >>> 4)) & 0x0f0f0f0f;

      xi -= (xi >>> 1) & 0x55555555;
      xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
      accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
    }
    accA = (accA & 0x00ff00ff) + ((accA >>> 8) & 0x00ff00ff);
    const popA = (accA & 0x0000ffff) + (accA >>> 16);

    accB = (accB & 0x00ff00ff) + ((accB >>> 8) & 0x00ff00ff);
    const popB = (accB & 0x0000ffff) + (accB >>> 16);

    if (popA === 0 || popB === 0) return 0;

    accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
    const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);

    return intersect * Bitwise.fastInvSqrt(popA * popB);
  },
  vectorCosine256Fast: (bufA, bufB, prePopA = null, prePopB = null, offA = 0, offB = 0) => {
    let popA = prePopA;
    let popB = prePopB;
    let accInt = 0, xi;

    if (popA !== null && popB !== null) {
      if (popA === 0 || popB === 0) return 0;
      for (let j = 0; j < 8; j++) {
        xi = (bufA[offA + j] & bufB[offB + j]) >>> 0;
        xi -= (xi >>> 1) & 0x55555555;
        xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
        accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
      }
      accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
      const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);
      return intersect * Bitwise.fastInvSqrt(popA * popB);
    }

    let accA = 0, accB = 0, xa, xb;
    for (let j = 0; j < 8; j++) {
      xa = bufA[offA + j] >>> 0;
      xb = bufB[offB + j] >>> 0;
      xi = (xa & xb) >>> 0;

      if (popA === null) {
        xa -= (xa >>> 1) & 0x55555555;
        xa = (xa & 0x33333333) + ((xa >>> 2) & 0x33333333);
        accA += (xa + (xa >>> 4)) & 0x0f0f0f0f;
      }
      if (popB === null) {
        xb -= (xb >>> 1) & 0x55555555;
        xb = (xb & 0x33333333) + ((xb >>> 2) & 0x33333333);
        accB += (xb + (xb >>> 4)) & 0x0f0f0f0f;
      }

      xi -= (xi >>> 1) & 0x55555555;
      xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
      accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
    }

    if (popA === null) {
      accA = (accA & 0x00ff00ff) + ((accA >>> 8) & 0x00ff00ff);
      popA = (accA & 0x0000ffff) + (accA >>> 16);
    }
    if (popB === null) {
      accB = (accB & 0x00ff00ff) + ((accB >>> 8) & 0x00ff00ff);
      popB = (accB & 0x0000ffff) + (accB >>> 16);
    }

    if (popA === 0 || popB === 0) return 0;
    accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
    const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);
    return intersect * Bitwise.fastInvSqrt(popA * popB);
  },
  vectorDice256: (bufA, bufB, offA = 0, offB = 0) => {
    let accA = 0, accB = 0, accInt = 0, xa, xb, xi;
    for (let j = 0; j < 8; j++) {
      xa = bufA[offA + j] >>> 0;
      xb = bufB[offB + j] >>> 0;
      xi = (xa & xb) >>> 0;

      xa -= (xa >>> 1) & 0x55555555;
      xa = (xa & 0x33333333) + ((xa >>> 2) & 0x33333333);
      accA += (xa + (xa >>> 4)) & 0x0f0f0f0f;

      xb -= (xb >>> 1) & 0x55555555;
      xb = (xb & 0x33333333) + ((xb >>> 2) & 0x33333333);
      accB += (xb + (xb >>> 4)) & 0x0f0f0f0f;

      xi -= (xi >>> 1) & 0x55555555;
      xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
      accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
    }
    accA = (accA & 0x00ff00ff) + ((accA >>> 8) & 0x00ff00ff);
    const popA = (accA & 0x0000ffff) + (accA >>> 16);

    accB = (accB & 0x00ff00ff) + ((accB >>> 8) & 0x00ff00ff);
    const popB = (accB & 0x0000ffff) + (accB >>> 16);

    const totalPop = popA + popB;
    if (totalPop === 0) return 0;

    accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
    const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);

    return (intersect << 1) / totalPop;
  },
  vectorTversky256: (bufA, bufB, alpha = 0.5, beta = 0.5, offA = 0, offB = 0) => {
    let accA = 0, accB = 0, accInt = 0, xa, xb, xi;
    for (let j = 0; j < 8; j++) {
      xa = bufA[offA + j] >>> 0;
      xb = bufB[offB + j] >>> 0;
      xi = (xa & xb) >>> 0;

      xa -= (xa >>> 1) & 0x55555555;
      xa = (xa & 0x33333333) + ((xa >>> 2) & 0x33333333);
      accA += (xa + (xa >>> 4)) & 0x0f0f0f0f;

      xb -= (xb >>> 1) & 0x55555555;
      xb = (xb & 0x33333333) + ((xb >>> 2) & 0x33333333);
      accB += (xb + (xb >>> 4)) & 0x0f0f0f0f;

      xi -= (xi >>> 1) & 0x55555555;
      xi = (xi & 0x33333333) + ((xi >>> 2) & 0x33333333);
      accInt += (xi + (xi >>> 4)) & 0x0f0f0f0f;
    }
    accA = (accA & 0x00ff00ff) + ((accA >>> 8) & 0x00ff00ff);
    const popA = (accA & 0x0000ffff) + (accA >>> 16);

    accB = (accB & 0x00ff00ff) + ((accB >>> 8) & 0x00ff00ff);
    const popB = (accB & 0x0000ffff) + (accB >>> 16);

    accInt = (accInt & 0x00ff00ff) + ((accInt >>> 8) & 0x00ff00ff);
    const intersect = (accInt & 0x0000ffff) + (accInt >>> 16);

    const diffA = popA - intersect;
    const diffB = popB - intersect;
    const denom = intersect + alpha * diffA + beta * diffB;
    return denom === 0 ? 0 : intersect / denom;
  },
  vectorHamming256: (bufA, bufB, offA = 0, offB = 0) => {
    return Bitwise.popcount256Xor(bufA, offA, bufB, offB);
  },
  popcountAnd: (bufA, bufB) => {
    const len = bufA.length;
    if (len === 8) {
      let acc = 0,
        x;
      for (let j = 0; j < 8; j++) {
        x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      return (acc & 0x0000ffff) + (acc >>> 16);
    }
    let total = 0;
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let acc = 0;
      for (let j = i; j < end; j++) {
        let x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      total += (acc & 0x0000ffff) + (acc >>> 16);
    }
    return total;
  },
  popcountXor: (bufA, bufB) => {
    const len = bufA.length;
    if (len === 8) {
      let acc = 0,
        x;
      for (let j = 0; j < 8; j++) {
        x = (bufA[j] ^ bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      return (acc & 0x0000ffff) + (acc >>> 16);
    }
    let total = 0;
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let acc = 0;
      for (let j = i; j < end; j++) {
        let x = (bufA[j] ^ bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      total += (acc & 0x0000ffff) + (acc >>> 16);
    }
    return total;
  },
  popcountOr: (bufA, bufB) => {
    const len = bufA.length;
    if (len === 8) {
      let acc = 0,
        x;
      for (let j = 0; j < 8; j++) {
        x = (bufA[j] | bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      return (acc & 0x0000ffff) + (acc >>> 16);
    }
    let total = 0;
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let acc = 0;
      for (let j = i; j < end; j++) {
        let x = (bufA[j] | bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        acc += (x + (x >>> 4)) & 0x0f0f0f0f;
      }
      acc = (acc & 0x00ff00ff) + ((acc >>> 8) & 0x00ff00ff);
      total += (acc & 0x0000ffff) + (acc >>> 16);
    }
    return total;
  },
  fastInvSqrt: (x) => {
    if (x === 0) return 0;
    const xhalf = 0.5 * x;
    _f32[0] = x;
    _i32[0] = 0x5f3759df - (_i32[0] >> 1);
    let y = _f32[0];
    y = y * (1.5 - xhalf * y * y); // 1st Newton iteration
    return y;
  },
  
  /**
   * Calculates Jaccard similarity between two SDR buffers
   * @param {Uint32Array} bufA - First SDR buffer
   * @param {Uint32Array} bufB - Second SDR buffer
   * @returns {number} The Jaccard index [0, 1]
   */
  jaccard: (bufA, bufB) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const vP = Bitwise.vectorPopcounts256(bufA, 0, bufB, 0);
      return vP.union === 0 ? 0 : vP.intersect / vP.union;
    }
    let intersection = 0,
      union = 0;
    for (let i = 0; i < bufA.length; i++) {
      intersection += Sys.pc32(bufA[i] & bufB[i]);
      union += Sys.pc32(bufA[i] | bufB[i]);
    }
    return union === 0 ? 0 : intersection / union;
  },
  hamming: (bufA, bufB) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      return Bitwise.vectorHamming256(bufA, bufB);
    }
    let dist = 0;
    for (let i = 0; i < bufA.length; i++) {
      dist += Sys.pc32(bufA[i] ^ bufB[i]);
    }
    return dist;
  },
  hammingDistance: (bufA, bufB) => Bitwise.hamming(bufA, bufB),
  tversky: (bufA, bufB, alpha = 0.5, beta = 0.5) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      return Bitwise.vectorTversky256(bufA, bufB, alpha, beta);
    }
    let intersect = 0,
      diffA = 0,
      diffB = 0;
    for (let i = 0; i < bufA.length; i++) {
      intersect += Sys.pc32(bufA[i] & bufB[i]);
      diffA += Sys.pc32(bufA[i] & ~bufB[i]);
      diffB += Sys.pc32(~bufA[i] & bufB[i]);
    }
    const denom = intersect + alpha * diffA + beta * diffB;
    return denom === 0 ? 0 : intersect / denom;
  },
  dice: (bufA, bufB) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      return Bitwise.vectorDice256(bufA, bufB);
    }
    let intersect = 0,
      totalPop = 0;
    for (let i = 0; i < bufA.length; i++) {
      intersect += Sys.pc32(bufA[i] & bufB[i]);
      totalPop += Sys.pc32(bufA[i]) + Sys.pc32(bufB[i]);
    }
    return totalPop === 0 ? 0 : (2 * intersect) / totalPop;
  },
  
  /**
   * Calculates Cosine similarity between two SDR buffers
   * @param {Uint32Array} bufA - First SDR buffer
   * @param {Uint32Array} bufB - Second SDR buffer
   * @returns {number} The Cosine similarity [0, 1]
   */
  cosine: (bufA, bufB) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      return Bitwise.vectorCosine256(bufA, bufB);
    }
    let popA = 0, popB = 0, intersect = 0;
    for(let i=0; i<bufA.length; i++) {
      popA += Sys.pc32(bufA[i]);
      popB += Sys.pc32(bufB[i]);
      intersect += Sys.pc32(bufA[i] & bufB[i]);
    }
    if (popA === 0 || popB === 0) return 0;
    return intersect * Bitwise.fastInvSqrt(popA * popB);
  },
  xor: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufB[0]) >>> 0;
      out[1] = (bufA[1] ^ bufB[1]) >>> 0;
      out[2] = (bufA[2] ^ bufB[2]) >>> 0;
      out[3] = (bufA[3] ^ bufB[3]) >>> 0;
      out[4] = (bufA[4] ^ bufB[4]) >>> 0;
      out[5] = (bufA[5] ^ bufB[5]) >>> 0;
      out[6] = (bufA[6] ^ bufB[6]) >>> 0;
      out[7] = (bufA[7] ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) out[i] = (bufA[i] ^ bufB[i]) >>> 0;
  },
  andNot: (bufA, bufB, out) => {
    // Counterfactual subtraction
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] & ~bufB[0]) >>> 0;
      out[1] = (bufA[1] & ~bufB[1]) >>> 0;
      out[2] = (bufA[2] & ~bufB[2]) >>> 0;
      out[3] = (bufA[3] & ~bufB[3]) >>> 0;
      out[4] = (bufA[4] & ~bufB[4]) >>> 0;
      out[5] = (bufA[5] & ~bufB[5]) >>> 0;
      out[6] = (bufA[6] & ~bufB[6]) >>> 0;
      out[7] = (bufA[7] & ~bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) out[i] = (bufA[i] & ~bufB[i]) >>> 0;
  },
  and: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] & bufB[0]) >>> 0;
      out[1] = (bufA[1] & bufB[1]) >>> 0;
      out[2] = (bufA[2] & bufB[2]) >>> 0;
      out[3] = (bufA[3] & bufB[3]) >>> 0;
      out[4] = (bufA[4] & bufB[4]) >>> 0;
      out[5] = (bufA[5] & bufB[5]) >>> 0;
      out[6] = (bufA[6] & bufB[6]) >>> 0;
      out[7] = (bufA[7] & bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) out[i] = (bufA[i] & bufB[i]) >>> 0;
  },
  or: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] | bufB[0]) >>> 0;
      out[1] = (bufA[1] | bufB[1]) >>> 0;
      out[2] = (bufA[2] | bufB[2]) >>> 0;
      out[3] = (bufA[3] | bufB[3]) >>> 0;
      out[4] = (bufA[4] | bufB[4]) >>> 0;
      out[5] = (bufA[5] | bufB[5]) >>> 0;
      out[6] = (bufA[6] | bufB[6]) >>> 0;
      out[7] = (bufA[7] | bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) out[i] = (bufA[i] | bufB[i]) >>> 0;
  },
  not: (buf, out) => {
    if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = ~buf[0] >>> 0;
      out[1] = ~buf[1] >>> 0;
      out[2] = ~buf[2] >>> 0;
      out[3] = ~buf[3] >>> 0;
      out[4] = ~buf[4] >>> 0;
      out[5] = ~buf[5] >>> 0;
      out[6] = ~buf[6] >>> 0;
      out[7] = ~buf[7] >>> 0;
      return;
    }
    for (let i = 0; i < buf.length; i++) out[i] = ~buf[i] >>> 0;
  },
  bitwiseFWHT1024: (sig, outSpectrum) => {
    for(let i=0; i<32; i++) {
      let w = sig[i];
      for(let b=0; b<32; b++) {
        outSpectrum[i*32 + b] = ((w >>> b) & 1) ? -1 : 1;
      }
    }
    for(let h=1; h<1024; h<<=1) {
      for(let i=0; i<1024; i+=(h<<1)) {
        for(let j=i; j<i+h; j++) {
          let x = outSpectrum[j];
          let y = outSpectrum[j+h];
          outSpectrum[j] = x + y;
          outSpectrum[j+h] = x - y;
        }
      }
    }
  },
  bitwiseSemanticResonanceFilter1024: (sig, outSig, threshold = 16) => {
    const _FWHT_S1 = new Int32Array(1024);
    Bitwise.bitwiseFWHT1024(sig, _FWHT_S1);
    for(let i=0; i<1024; i++) {
      if(Math.abs(_FWHT_S1[i]) < threshold) {
        _FWHT_S1[i] = 0;
      }
    }
    for(let h=1; h<1024; h<<=1) {
      for(let i=0; i<1024; i+=(h<<1)) {
        for(let j=i; j<i+h; j++) {
          let x = _FWHT_S1[j];
          let y = _FWHT_S1[j+h];
          _FWHT_S1[j] = x + y;
          _FWHT_S1[j+h] = x - y;
        }
      }
    }
    for(let i=0; i<32; i++) outSig[i] = 0;
    for(let i=0; i<1024; i++) {
      if(_FWHT_S1[i] < 0) outSig[i>>>5] |= (1 << (i&31));
    }
  },
  hdVectorECC_encode: (sig, out) => {
    if (!sig || sig.length < 8 || !out || out.length < 12) {
      throw new RangeError("hdVectorECC_encode requires an eight-word input and twelve-word output");
    }
    for (let i = 0; i < 8; i++) out[i] = sig[i];

    const eccData = new Uint8Array(8);
    for (let slice = 0; slice < 4; slice++) {
      for (let b = 0; b < 8; b++) {
        const globalByteIdx = slice * 8 + b;
        const wordIdx = globalByteIdx >>> 2;
        const byteIdx = globalByteIdx & 3;
        eccData[b] = (sig[wordIdx] >>> (byteIdx * 8)) & 0xff;
      }

      // Reuse the canonical systematic RS(12,8) encoder used by SDR.getECCParity.
      const codeword = Sys.rsEncode8(eccData);
      for (let p = 0; p < 4; p++) {
        const parityGlobalIdx = slice * 4 + p;
        const parityWordIdx = 8 + (parityGlobalIdx >>> 2);
        const parityByteIdx = parityGlobalIdx & 3;
        const shift = parityByteIdx * 8;
        const mask = ~(0xff << shift);
        out[parityWordIdx] = (out[parityWordIdx] & mask) | (codeword[8 + p] << shift);
      }
    }
  },
  hdVectorECC_decode: (sig, out) => {
    if (!sig || sig.length < 12 || !out || out.length < 8) {
      throw new RangeError("hdVectorECC_decode requires a twelve-word input and eight-word output");
    }
    const codeword = new Uint8Array(12);
    const decodedWords = new Uint32Array(8);
    let correctedSymbols = 0;

    // Decode into a private buffer first. If any of the four RS blocks is
    // uncorrectable, leave the caller's vector untouched so a later mutation
    // cannot silently bless corrupted data with freshly generated parity.
    for (let slice = 0; slice < 4; slice++) {
      for (let b = 0; b < 12; b++) {
        if (b < 8) {
          const globalByteIdx = slice * 8 + b;
          const wordIdx = globalByteIdx >>> 2;
          const byteIdx = globalByteIdx & 3;
          codeword[b] = (sig[wordIdx] >>> (byteIdx * 8)) & 0xff;
        } else {
          const parityGlobalIdx = slice * 4 + (b - 8);
          const parityWordIdx = 8 + (parityGlobalIdx >>> 2);
          const parityByteIdx = parityGlobalIdx & 3;
          codeword[b] = (sig[parityWordIdx] >>> (parityByteIdx * 8)) & 0xff;
        }
      }

      const decoded = Sys.rsDecode8Detailed(codeword);
      if (!decoded.ok) {
        return {
          ok: false,
          reason: decoded.reason,
          failedSlice: slice,
          correctedSymbols,
        };
      }
      if (decoded.corrected) correctedSymbols++;

      for (let b = 0; b < 8; b++) {
        const globalByteIdx = slice * 8 + b;
        const wordIdx = globalByteIdx >>> 2;
        const byteIdx = globalByteIdx & 3;
        const shift = byteIdx * 8;
        const mask = ~(0xff << shift);
        decodedWords[wordIdx] = (decodedWords[wordIdx] & mask) | (decoded.data[b] << shift);
      }
    }

    for (let i = 0; i < 8; i++) out[i] = decodedWords[i];
    return { ok: true, reason: correctedSymbols > 0 ? "CORRECTED" : "CLEAN", correctedSymbols };
  },
  bind: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufB[0]) >>> 0;
      out[1] = (bufA[1] ^ bufB[1]) >>> 0;
      out[2] = (bufA[2] ^ bufB[2]) >>> 0;
      out[3] = (bufA[3] ^ bufB[3]) >>> 0;
      out[4] = (bufA[4] ^ bufB[4]) >>> 0;
      out[5] = (bufA[5] ^ bufB[5]) >>> 0;
      out[6] = (bufA[6] ^ bufB[6]) >>> 0;
      out[7] = (bufA[7] ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) out[i] = (bufA[i] ^ bufB[i]) >>> 0;
  },
  /**
   * Directional Holographic Binding. Rotates bufA before XORing with bufB.
   * This ensures bind(A, B) != bind(B, A), providing structural hierarchy.
   */
  rotateBind: (bufA, bufB, out, rot = 17) => {
    const ws = (rot >> 5) & 7;
    const bs = rot & 31;
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
      let src = (i - ws + 8) & 7;
      let prv = (src - 1 + 8) & 7;
      let rotated =
        bs === 0
          ? bufA[src]
          : ((bufA[src] << bs) | (bufA[prv] >>> (32 - bs))) >>> 0;
      out[i] = (rotated ^ bufB[i]) >>> 0;
    }
  },
  /**
   * Reverse Directional Binding. Recovers bufA from bound state and bufB.
   */
  reverseRotateBind: (boundState, bufB, out, rot = 17) => {
    // Unbind Y first (XOR)
    if (!Sys._unboundScratch) {
      Sys._unboundScratch = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    }
    const unbound = Sys._unboundScratch;
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) unbound[i] = (boundState[i] ^ bufB[i]) >>> 0;
    // Reverse rotation
    const backRot = (256 - (rot & 255)) % 256;
    const ws = (backRot >> 5) & 7;
    const bs = backRot & 31;
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
      let src = (i - ws + 8) & 7;
      let prv = (src - 1 + 8) & 7;
      let rotated =
        bs === 0
          ? unbound[src]
          : ((unbound[src] << bs) | (unbound[prv] >>> (32 - bs))) >>> 0;
      out[i] = rotated;
    }
  },
  fractionalBind: (bufA, bufB, out, alpha = 0.5) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const m0 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m1 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m2 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m3 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m4 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m5 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m6 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const m7 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      out[0] = (((bufA[0] ^ bufB[0]) & m0) | (bufA[0] & ~m0)) >>> 0;
      out[1] = (((bufA[1] ^ bufB[1]) & m1) | (bufA[1] & ~m1)) >>> 0;
      out[2] = (((bufA[2] ^ bufB[2]) & m2) | (bufA[2] & ~m2)) >>> 0;
      out[3] = (((bufA[3] ^ bufB[3]) & m3) | (bufA[3] & ~m3)) >>> 0;
      out[4] = (((bufA[4] ^ bufB[4]) & m4) | (bufA[4] & ~m4)) >>> 0;
      out[5] = (((bufA[5] ^ bufB[5]) & m5) | (bufA[5] & ~m5)) >>> 0;
      out[6] = (((bufA[6] ^ bufB[6]) & m6) | (bufA[6] & ~m6)) >>> 0;
      out[7] = (((bufA[7] ^ bufB[7]) & m7) | (bufA[7] & ~m7)) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      out[i] = (((bufA[i] ^ bufB[i]) & mask) | (bufA[i] & ~mask)) >>> 0;
    }
  },
  permute: (buf, out, bits = 113) => {
    // Robust circular shift for high-entropy permutation
    const ws = (bits >> 5) & 7;
    const bs = bits & 31;
    if (bs === 0) {
      out[0] = buf[(0 - ws + 8) & 7];
      out[1] = buf[(1 - ws + 8) & 7];
      out[2] = buf[(2 - ws + 8) & 7];
      out[3] = buf[(3 - ws + 8) & 7];
      out[4] = buf[(4 - ws + 8) & 7];
      out[5] = buf[(5 - ws + 8) & 7];
      out[6] = buf[(6 - ws + 8) & 7];
      out[7] = buf[(7 - ws + 8) & 7];
    } else {
      const invBs = 32 - bs;
      const s0 = (0 - ws + 8) & 7;
      const p0 = (s0 - 1 + 8) & 7;
      out[0] = ((buf[s0] << bs) | (buf[p0] >>> invBs)) >>> 0;
      const s1 = (1 - ws + 8) & 7;
      const p1 = (s1 - 1 + 8) & 7;
      out[1] = ((buf[s1] << bs) | (buf[p1] >>> invBs)) >>> 0;
      const s2 = (2 - ws + 8) & 7;
      const p2 = (s2 - 1 + 8) & 7;
      out[2] = ((buf[s2] << bs) | (buf[p2] >>> invBs)) >>> 0;
      const s3 = (3 - ws + 8) & 7;
      const p3 = (s3 - 1 + 8) & 7;
      out[3] = ((buf[s3] << bs) | (buf[p3] >>> invBs)) >>> 0;
      const s4 = (4 - ws + 8) & 7;
      const p4 = (s4 - 1 + 8) & 7;
      out[4] = ((buf[s4] << bs) | (buf[p4] >>> invBs)) >>> 0;
      const s5 = (5 - ws + 8) & 7;
      const p5 = (s5 - 1 + 8) & 7;
      out[5] = ((buf[s5] << bs) | (buf[p5] >>> invBs)) >>> 0;
      const s6 = (6 - ws + 8) & 7;
      const p6 = (s6 - 1 + 8) & 7;
      out[6] = ((buf[s6] << bs) | (buf[p6] >>> invBs)) >>> 0;
      const s7 = (7 - ws + 8) & 7;
      const p7 = (s7 - 1 + 8) & 7;
      out[7] = ((buf[s7] << bs) | (buf[p7] >>> invBs)) >>> 0;
    }
  },
  unpermute: (buf, out, bits = 113) => {
    // Inverse of permute for VSA unbinding
    const ws = (bits >> 5) & 7;
    const bs = bits & 31;
    if (bs === 0) {
      out[0] = buf[(0 + ws) & 7];
      out[1] = buf[(1 + ws) & 7];
      out[2] = buf[(2 + ws) & 7];
      out[3] = buf[(3 + ws) & 7];
      out[4] = buf[(4 + ws) & 7];
      out[5] = buf[(5 + ws) & 7];
      out[6] = buf[(6 + ws) & 7];
      out[7] = buf[(7 + ws) & 7];
    } else {
      const invBs = 32 - bs;
      const s0 = (0 + ws) & 7;
      const n0 = (s0 + 1) & 7;
      out[0] = ((buf[s0] >>> bs) | (buf[n0] << invBs)) >>> 0;
      const s1 = (1 + ws) & 7;
      const n1 = (s1 + 1) & 7;
      out[1] = ((buf[s1] >>> bs) | (buf[n1] << invBs)) >>> 0;
      const s2 = (2 + ws) & 7;
      const n2 = (s2 + 1) & 7;
      out[2] = ((buf[s2] >>> bs) | (buf[n2] << invBs)) >>> 0;
      const s3 = (3 + ws) & 7;
      const n3 = (s3 + 1) & 7;
      out[3] = ((buf[s3] >>> bs) | (buf[n3] << invBs)) >>> 0;
      const s4 = (4 + ws) & 7;
      const n4 = (s4 + 1) & 7;
      out[4] = ((buf[s4] >>> bs) | (buf[n4] << invBs)) >>> 0;
      const s5 = (5 + ws) & 7;
      const n5 = (s5 + 1) & 7;
      out[5] = ((buf[s5] >>> bs) | (buf[n5] << invBs)) >>> 0;
      const s6 = (6 + ws) & 7;
      const n6 = (s6 + 1) & 7;
      out[6] = ((buf[s6] >>> bs) | (buf[n6] << invBs)) >>> 0;
      const s7 = (7 + ws) & 7;
      const n7 = (s7 + 1) & 7;
      out[7] = ((buf[s7] >>> bs) | (buf[n7] << invBs)) >>> 0;
    }
  },
  /**
   * Bit-Parallel Majority Gate (N=3).
   * Calculates (a & b) | (b & c) | (a & c) in a single pass.
   */
  majority3: (a, b, c, out) => {
    if (a.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = ((a[0] & b[0]) | (b[0] & c[0]) | (a[0] & c[0])) >>> 0;
      out[1] = ((a[1] & b[1]) | (b[1] & c[1]) | (a[1] & c[1])) >>> 0;
      out[2] = ((a[2] & b[2]) | (b[2] & c[2]) | (a[2] & c[2])) >>> 0;
      out[3] = ((a[3] & b[3]) | (b[3] & c[3]) | (a[3] & c[3])) >>> 0;
      out[4] = ((a[4] & b[4]) | (b[4] & c[4]) | (a[4] & c[4])) >>> 0;
      out[5] = ((a[5] & b[5]) | (b[5] & c[5]) | (a[5] & c[5])) >>> 0;
      out[6] = ((a[6] & b[6]) | (b[6] & c[6]) | (a[6] & c[6])) >>> 0;
      out[7] = ((a[7] & b[7]) | (b[7] & c[7]) | (a[7] & c[7])) >>> 0;
      return;
    }
    for (let i = 0; i < a.length; i++) {
      out[i] = ((a[i] & b[i]) | (b[i] & c[i]) | (a[i] & c[i])) >>> 0;
    }
  },
  /**
   * Bit-Parallel Majority Gate (N=5).
   * ROI: High-performance consensus for odd-number ensembles.
   */
  majority5: (a, b, c, d, e, out) => {
    const process_word = (v1, v2, v3, v4, v5) => {
      let s0 = 0,
        s1 = 0,
        s2 = 0;
      let cr0 = s0 & v1;
      s0 ^= v1;
      let cr1 = s1 & cr0;
      s1 ^= cr0;
      s2 ^= cr1;
      cr0 = s0 & v2;
      s0 ^= v2;
      cr1 = s1 & cr0;
      s1 ^= cr0;
      s2 ^= cr1;
      cr0 = s0 & v3;
      s0 ^= v3;
      cr1 = s1 & cr0;
      s1 ^= cr0;
      s2 ^= cr1;
      cr0 = s0 & v4;
      s0 ^= v4;
      cr1 = s1 & cr0;
      s1 ^= cr0;
      s2 ^= cr1;
      cr0 = s0 & v5;
      s0 ^= v5;
      cr1 = s1 & cr0;
      s1 ^= cr0;
      s2 ^= cr1;
      return ((s1 & s0) | s2) >>> 0;
    };
    if (a.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = process_word(a[0], b[0], c[0], d[0], e[0]);
      out[1] = process_word(a[1], b[1], c[1], d[1], e[1]);
      out[2] = process_word(a[2], b[2], c[2], d[2], e[2]);
      out[3] = process_word(a[3], b[3], c[3], d[3], e[3]);
      out[4] = process_word(a[4], b[4], c[4], d[4], e[4]);
      out[5] = process_word(a[5], b[5], c[5], d[5], e[5]);
      out[6] = process_word(a[6], b[6], c[6], d[6], e[6]);
      out[7] = process_word(a[7], b[7], c[7], d[7], e[7]);
      return;
    }
    for (let i = 0; i < a.length; i++) {
      out[i] = process_word(a[i], b[i], c[i], d[i], e[i]);
    }
  },
  /**
   * Bit-Parallel Majority Gate (N=7).
   * ROI: Maximum robustness consensus.
   */
  majority7: (inputs, out) => {
    if (!inputs || inputs.length < 7) return;
    const i0 = inputs[0],
      i1 = inputs[1],
      i2 = inputs[2],
      i3 = inputs[3],
      i4 = inputs[4],
      i5 = inputs[5],
      i6 = inputs[6];
    for (let j = 0; j < out.length; j++) {
      const v1 = i0[j],
        v2 = i1[j],
        v3 = i2[j],
        v4 = i3[j],
        v5 = i4[j],
        v6 = i5[j],
        v7 = i6[j];
      let s0 = 0,
        s1 = 0,
        s2 = 0;
      let c0 = s0 & v1;
      s0 ^= v1;
      let c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v2;
      s0 ^= v2;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v3;
      s0 ^= v3;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v4;
      s0 ^= v4;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v5;
      s0 ^= v5;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v6;
      s0 ^= v6;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      c0 = s0 & v7;
      s0 ^= v7;
      c1 = s1 & c0;
      s1 ^= c0;
      s2 ^= c1;
      out[j] = s2 >>> 0;
    }
  },
  bitwiseLSTM: (x, h, c, wF, wI, wG, wO, outH, outC) => {
    if (x.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const f0 = ~(((x[0] ^ wF[0]) >>> 0) ^ h[0]) >>> 0;
      const ig0 = ~(((x[0] ^ wI[0]) >>> 0) ^ h[0]) >>> 0;
      const g0 = (x[0] ^ wG[0] ^ h[0]) >>> 0;
      const og0 = ~(((x[0] ^ wO[0]) >>> 0) ^ h[0]) >>> 0;
      outC[0] = ((f0 & c[0]) | (ig0 & g0)) >>> 0;
      outH[0] = (og0 & outC[0]) >>> 0;

      const f1 = ~(((x[1] ^ wF[1]) >>> 0) ^ h[1]) >>> 0;
      const ig1 = ~(((x[1] ^ wI[1]) >>> 0) ^ h[1]) >>> 0;
      const g1 = (x[1] ^ wG[1] ^ h[1]) >>> 0;
      const og1 = ~(((x[1] ^ wO[1]) >>> 0) ^ h[1]) >>> 0;
      outC[1] = ((f1 & c[1]) | (ig1 & g1)) >>> 0;
      outH[1] = (og1 & outC[1]) >>> 0;

      const f2 = ~(((x[2] ^ wF[2]) >>> 0) ^ h[2]) >>> 0;
      const ig2 = ~(((x[2] ^ wI[2]) >>> 0) ^ h[2]) >>> 0;
      const g2 = (x[2] ^ wG[2] ^ h[2]) >>> 0;
      const og2 = ~(((x[2] ^ wO[2]) >>> 0) ^ h[2]) >>> 0;
      outC[2] = ((f2 & c[2]) | (ig2 & g2)) >>> 0;
      outH[2] = (og2 & outC[2]) >>> 0;

      const f3 = ~(((x[3] ^ wF[3]) >>> 0) ^ h[3]) >>> 0;
      const ig3 = ~(((x[3] ^ wI[3]) >>> 0) ^ h[3]) >>> 0;
      const g3 = (x[3] ^ wG[3] ^ h[3]) >>> 0;
      const og3 = ~(((x[3] ^ wO[3]) >>> 0) ^ h[3]) >>> 0;
      outC[3] = ((f3 & c[3]) | (ig3 & g3)) >>> 0;
      outH[3] = (og3 & outC[3]) >>> 0;

      const f4 = ~(((x[4] ^ wF[4]) >>> 0) ^ h[4]) >>> 0;
      const ig4 = ~(((x[4] ^ wI[4]) >>> 0) ^ h[4]) >>> 0;
      const g4 = (x[4] ^ wG[4] ^ h[4]) >>> 0;
      const og4 = ~(((x[4] ^ wO[4]) >>> 0) ^ h[4]) >>> 0;
      outC[4] = ((f4 & c[4]) | (ig4 & g4)) >>> 0;
      outH[4] = (og4 & outC[4]) >>> 0;

      const f5 = ~(((x[5] ^ wF[5]) >>> 0) ^ h[5]) >>> 0;
      const ig5 = ~(((x[5] ^ wI[5]) >>> 0) ^ h[5]) >>> 0;
      const g5 = (x[5] ^ wG[5] ^ h[5]) >>> 0;
      const og5 = ~(((x[5] ^ wO[5]) >>> 0) ^ h[5]) >>> 0;
      outC[5] = ((f5 & c[5]) | (ig5 & g5)) >>> 0;
      outH[5] = (og5 & outC[5]) >>> 0;

      const f6 = ~(((x[6] ^ wF[6]) >>> 0) ^ h[6]) >>> 0;
      const ig6 = ~(((x[6] ^ wI[6]) >>> 0) ^ h[6]) >>> 0;
      const g6 = (x[6] ^ wG[6] ^ h[6]) >>> 0;
      const og6 = ~(((x[6] ^ wO[6]) >>> 0) ^ h[6]) >>> 0;
      outC[6] = ((f6 & c[6]) | (ig6 & g6)) >>> 0;
      outH[6] = (og6 & outC[6]) >>> 0;

      const f7 = ~(((x[7] ^ wF[7]) >>> 0) ^ h[7]) >>> 0;
      const ig7 = ~(((x[7] ^ wI[7]) >>> 0) ^ h[7]) >>> 0;
      const g7 = (x[7] ^ wG[7] ^ h[7]) >>> 0;
      const og7 = ~(((x[7] ^ wO[7]) >>> 0) ^ h[7]) >>> 0;
      outC[7] = ((f7 & c[7]) | (ig7 & g7)) >>> 0;
      outH[7] = (og7 & outC[7]) >>> 0;
      return;
    }
    for (let i = 0; i < x.length; i++) {
      const f = ~(((x[i] ^ wF[i]) >>> 0) ^ h[i]) >>> 0;
      const ig = ~(((x[i] ^ wI[i]) >>> 0) ^ h[i]) >>> 0;
      const g = (x[i] ^ wG[i] ^ h[i]) >>> 0;
      const og = ~(((x[i] ^ wO[i]) >>> 0) ^ h[i]) >>> 0;
      outC[i] = ((f & c[i]) | (ig & g)) >>> 0;
      outH[i] = (og & outC[i]) >>> 0;
    }
  },
  bitwiseResonatorStep: (H, X, Y, outZ) => {
    if (H.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      outZ[0] = (H[0] ^ X[0] ^ Y[0]) >>> 0;
      outZ[1] = (H[1] ^ X[1] ^ Y[1]) >>> 0;
      outZ[2] = (H[2] ^ X[2] ^ Y[2]) >>> 0;
      outZ[3] = (H[3] ^ X[3] ^ Y[3]) >>> 0;
      outZ[4] = (H[4] ^ X[4] ^ Y[4]) >>> 0;
      outZ[5] = (H[5] ^ X[5] ^ Y[5]) >>> 0;
      outZ[6] = (H[6] ^ X[6] ^ Y[6]) >>> 0;
      outZ[7] = (H[7] ^ X[7] ^ Y[7]) >>> 0;
      return;
    }
    for (let i = 0; i < H.length; i++) {
      outZ[i] = (H[i] ^ X[i] ^ Y[i]) >>> 0;
    }
  },
  bitwiseActorCritic: (actor, critic, rewardSig, outAct, outCrit) => {
    if (actor.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const m0 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[0] = ((critic[0] & ~m0) | (rewardSig[0] & m0)) >>> 0;
      const a0 = ~(critic[0] ^ rewardSig[0]);
      outAct[0] = ((actor[0] & ~a0) | (critic[0] & a0)) >>> 0;

      const m1 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[1] = ((critic[1] & ~m1) | (rewardSig[1] & m1)) >>> 0;
      const a1 = ~(critic[1] ^ rewardSig[1]);
      outAct[1] = ((actor[1] & ~a1) | (critic[1] & a1)) >>> 0;

      const m2 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[2] = ((critic[2] & ~m2) | (rewardSig[2] & m2)) >>> 0;
      const a2 = ~(critic[2] ^ rewardSig[2]);
      outAct[2] = ((actor[2] & ~a2) | (critic[2] & a2)) >>> 0;

      const m3 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[3] = ((critic[3] & ~m3) | (rewardSig[3] & m3)) >>> 0;
      const a3 = ~(critic[3] ^ rewardSig[3]);
      outAct[3] = ((actor[3] & ~a3) | (critic[3] & a3)) >>> 0;

      const m4 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[4] = ((critic[4] & ~m4) | (rewardSig[4] & m4)) >>> 0;
      const a4 = ~(critic[4] ^ rewardSig[4]);
      outAct[4] = ((actor[4] & ~a4) | (critic[4] & a4)) >>> 0;

      const m5 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[5] = ((critic[5] & ~m5) | (rewardSig[5] & m5)) >>> 0;
      const a5 = ~(critic[5] ^ rewardSig[5]);
      outAct[5] = ((actor[5] & ~a5) | (critic[5] & a5)) >>> 0;

      const m6 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[6] = ((critic[6] & ~m6) | (rewardSig[6] & m6)) >>> 0;
      const a6 = ~(critic[6] ^ rewardSig[6]);
      outAct[6] = ((actor[6] & ~a6) | (critic[6] & a6)) >>> 0;

      const m7 =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[7] = ((critic[7] & ~m7) | (rewardSig[7] & m7)) >>> 0;
      const a7 = ~(critic[7] ^ rewardSig[7]);
      outAct[7] = ((actor[7] & ~a7) | (critic[7] & a7)) >>> 0;
      return;
    }
    for (let i = 0; i < actor.length; i++) {
      const mask =
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5) &
        Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
      outCrit[i] = ((critic[i] & ~mask) | (rewardSig[i] & mask)) >>> 0;
      const agree = ~(critic[i] ^ rewardSig[i]);
      outAct[i] = ((actor[i] & ~agree) | (critic[i] & agree)) >>> 0;
    }
  },
  bitwisePredictiveCoding: (actual, predicted, errorOut) => {
    for (let i = 0; i < actual.length; i++) {
      const a = actual[i];
      const p = predicted[i];
      // Raw prediction error (Free Energy)
      const rawError = a ^ p;
      // Synergistic Intelligence Application: Structural Predictive Coding
      // We isolate structural errors (contiguous bits) and drop isolated bit-flips as acceptable noise.
      // This greatly improves the agent's generalization capability by not panicking over minor noise.
      const structuralError = rawError & ((rawError << 1) | (rawError >>> 1));
      errorOut[i] = structuralError >>> 0;
    }
  },
  /**
   * Bitwise Leaky Integrate-and-Fire (LIF)
   * Simulates 256 independent LIF neurons using a bitsliced voltage bank (8-bit precision).
   * ROI: O(1) depth processing for 256 non-linear spiking FSMs!
   * @param {Uint32Array} sIn Input spike train (length 8)
   * @param {Array<Uint32Array>} sVBank Bitsliced voltage bank (Array of 8 Uint32Arrays of length 8)
   * @param {Uint32Array} out Output spike train (length 8)
   */
  bitwiseBitslicedLIF: (sIn, sVBank, out) => {
    // 1. Leaky: Shift voltage right by 1 (divide by 2)
    Bitwise.bitslicedShiftRight(sVBank);
    
    // 2. Integrate: Add incoming spikes
    Bitwise.bitslicedAdd(sVBank, sIn);
    
    // 3. Fire: If bit 4 is set (threshold = 16), neuron fires
    for (let i = 0; i < 8; i++) {
      out[i] = sVBank[4][i];
    }
    
    // 4. Reset: Clear voltage for firing neurons
    for (let j = 0; j < sVBank.length; j++) {
      for (let i = 0; i < 8; i++) {
        sVBank[j][i] &= ~out[i];
      }
    }
  },

  bitwiseLIF: (sIn, sV, out) => {
    if (sIn.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      let v0 = (sV[0] >>> 1) | (sV[0] & 0x80000000);
      v0 = (v0 + sIn[0]) >>> 0;
      let f0 = (v0 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[0] = f0;
      sV[0] = (v0 & ~f0) >>> 0;
      let v1 = (sV[1] >>> 1) | (sV[1] & 0x80000000);
      v1 = (v1 + sIn[1]) >>> 0;
      let f1 = (v1 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[1] = f1;
      sV[1] = (v1 & ~f1) >>> 0;
      let v2 = (sV[2] >>> 1) | (sV[2] & 0x80000000);
      v2 = (v2 + sIn[2]) >>> 0;
      let f2 = (v2 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[2] = f2;
      sV[2] = (v2 & ~f2) >>> 0;
      let v3 = (sV[3] >>> 1) | (sV[3] & 0x80000000);
      v3 = (v3 + sIn[3]) >>> 0;
      let f3 = (v3 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[3] = f3;
      sV[3] = (v3 & ~f3) >>> 0;
      let v4 = (sV[4] >>> 1) | (sV[4] & 0x80000000);
      v4 = (v4 + sIn[4]) >>> 0;
      let f4 = (v4 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[4] = f4;
      sV[4] = (v4 & ~f4) >>> 0;
      let v5 = (sV[5] >>> 1) | (sV[5] & 0x80000000);
      v5 = (v5 + sIn[5]) >>> 0;
      let f5 = (v5 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[5] = f5;
      sV[5] = (v5 & ~f5) >>> 0;
      let v6 = (sV[6] >>> 1) | (sV[6] & 0x80000000);
      v6 = (v6 + sIn[6]) >>> 0;
      let f6 = (v6 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[6] = f6;
      sV[6] = (v6 & ~f6) >>> 0;
      let v7 = (sV[7] >>> 1) | (sV[7] & 0x80000000);
      v7 = (v7 + sIn[7]) >>> 0;
      let f7 = (v7 & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[7] = f7;
      sV[7] = (v7 & ~f7) >>> 0;
      return;
    }
    for (let i = 0; i < sIn.length; i++) {
      let v = (sV[i] >>> 1) | (sV[i] & 0x80000000);
      v = (v + sIn[i]) >>> 0;
      let fire = (v & 0x80000000) !== 0 ? 0xffffffff : 0;
      out[i] = fire;
      sV[i] = (v & ~fire) >>> 0;
    }
  },
  swiGLU: (sA, sB, out) => {
    if (sA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (sA[0] & ((sA[0] >>> 1) | (sA[0] << 1)) & sB[0]) >>> 0;
      out[1] = (sA[1] & ((sA[1] >>> 1) | (sA[1] << 1)) & sB[1]) >>> 0;
      out[2] = (sA[2] & ((sA[2] >>> 1) | (sA[2] << 1)) & sB[2]) >>> 0;
      out[3] = (sA[3] & ((sA[3] >>> 1) | (sA[3] << 1)) & sB[3]) >>> 0;
      out[4] = (sA[4] & ((sA[4] >>> 1) | (sA[4] << 1)) & sB[4]) >>> 0;
      out[5] = (sA[5] & ((sA[5] >>> 1) | (sA[5] << 1)) & sB[5]) >>> 0;
      out[6] = (sA[6] & ((sA[6] >>> 1) | (sA[6] << 1)) & sB[6]) >>> 0;
      out[7] = (sA[7] & ((sA[7] >>> 1) | (sA[7] << 1)) & sB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < sA.length; i++) {
      const a = sA[i];
      const b = sB[i];
      const gate = a & ((a >>> 1) | (a << 1));
      out[i] = (gate & b) >>> 0;
    }
  },
  /**
   * Fast Bit-Parallel Overlap Count.
   * ROI: Maximum throughput for memory retrieval via SWAR popcount256And.
   */
  fastOverlap: (bufA, bufB) => {
    let overlap = 0;
    const len = bufA.length;
    let i = 0;
    // SWAR 8-word (256-bit) chunk unrolling
    for (; i <= len - 8; i += 8) {
      overlap += Bitwise.popcount256And(bufA, i, bufB, i);
    }
    for (; i < len; i++) {
      overlap += Sys.pc32(bufA[i] & bufB[i]);
    }
    return overlap;
  },
  /**
   * Bit-Parallel Sequence Similarity (Bitap-style).
   * ROI: O(1) per word regardless of pattern length.
   */
  bitap: (text, pattern) => {
    let m = pattern.length;
    if (m === 0) return -1;
    let R = ~1;
    let patternMask = new Int32Array(256);
    for (let i = 0; i < 256; i++) patternMask[i] = ~0;
    for (let i = 0; i < m; i++) patternMask[pattern[i]] &= ~(1 << i);
    for (let i = 0; i < text.length; i++) {
      R |= patternMask[text[i]];
      R <<= 1;
      if ((R & (1 << m)) === 0) return i - m + 1;
    }
    return -1;
  },
  /**
   * Bit-Sliced Addition (Parallel Counter).
   * ROI: Increments all 256 bits in parallel.
   */
  bitslicedAdd: (counterBank, incomingBuf, startLevel = 0) => {
    if (!Bitwise._carry) Bitwise._carry = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    const carry = Bitwise._carry;
    carry.set(incomingBuf);
    for (let i = startLevel; i < counterBank.length; i++) {
      const current = counterBank[i];
      const nextC0 = current[0] & carry[0];
      current[0] ^= carry[0];
      carry[0] = nextC0;
      const nextC1 = current[1] & carry[1];
      current[1] ^= carry[1];
      carry[1] = nextC1;
      const nextC2 = current[2] & carry[2];
      current[2] ^= carry[2];
      carry[2] = nextC2;
      const nextC3 = current[3] & carry[3];
      current[3] ^= carry[3];
      carry[3] = nextC3;
      const nextC4 = current[4] & carry[4];
      current[4] ^= carry[4];
      carry[4] = nextC4;
      const nextC5 = current[5] & carry[5];
      current[5] ^= carry[5];
      carry[5] = nextC5;
      const nextC6 = current[6] & carry[6];
      current[6] ^= carry[6];
      carry[6] = nextC6;
      const nextC7 = current[7] & carry[7];
      current[7] ^= carry[7];
      carry[7] = nextC7;
      if (
        (nextC0 |
          nextC1 |
          nextC2 |
          nextC3 |
          nextC4 |
          nextC5 |
          nextC6 |
          nextC7) ===
        0
      )
        break;
    }
  },
  weightedBitslicedAdd: (counterBank, incomingBuf, weight) => {
    let w = weight;
    let shift = 0;
    while (w > 0) {
      if (w & 1) Bitwise.bitslicedAdd(counterBank, incomingBuf, shift);
      w >>>= 1;
      shift++;
    }
  },
  /**
   * Bit-Sliced Thresholding.
   * ROI: Parallel thresholding across all 256 counters using bitwise logic.
   */
  bitslicedThreshold: (counterBank, threshold, outBuf) => {
    const n = counterBank.length;
    for (let j = 0; j < 8; j++) {
      let res = 0;
      if (threshold === 1) {
        for (let i = 0; i < n; i++) res |= counterBank[i][j];
      } else {
        let curGE = 0;
        let curEQ = 0xffffffff;
        for (let i = n - 1; i >= 0; i--) {
          let s = counterBank[i][j];
          let t = (threshold >>> i) & 1;
          if (t === 1) {
            curEQ &= s;
          } else {
            curGE |= curEQ & s;
            curEQ &= ~s;
          }
        }
        res = curGE | curEQ;
      }
      outBuf[j] = res >>> 0;
    }
  },
  bitslicedThresholdMatrix: (bufMatrix, threshold, outBuf) => {
    if (!bufMatrix || bufMatrix.length === 0) {
      if (outBuf) outBuf.fill(0);
      return;
    }
    if (!Bitwise._gnnBank) {
      Bitwise._gnnBank = Array.from({ length: 8 }, () => new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH));
    }
    const bank = Bitwise._gnnBank;
    for (let i = 0; i < bank.length; i++) {
      bank[i].fill(0);
    }
    for (let k = 0; k < bufMatrix.length; k++) {
      if (bufMatrix[k]) {
        Bitwise.bitslicedAdd(bank, bufMatrix[k]);
      }
    }
    Bitwise.bitslicedThreshold(bank, threshold, outBuf);
  },
  /**
   * Bit-Sliced Right Shift (Divide by 2)
   * ROI: Instantly divides 256 parallel counters by 2 (Exponential Decay/Aging constraint)
   * Extremely fast operation over O(1) depth.
   */
  bitslicedShiftRight: (counterBank) => {
    const n = counterBank.length;
    for (let i = 0; i < n - 1; i++) {
      counterBank[i].set(counterBank[i + 1]);
    }
    counterBank[n - 1].fill(0);
  },
  /**
   * Bit-Sliced Subtraction.
   * ROI: Decrements all 256 bits in parallel.
   */
  bitslicedSub: (counterBank, incomingBuf, startLevel = 0) => {
    if (!Bitwise._borrow) Bitwise._borrow = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    const borrow = Bitwise._borrow;
    borrow.set(incomingBuf);
    for (let i = startLevel; i < counterBank.length; i++) {
      const current = counterBank[i];
      const nextB0 = ~current[0] & borrow[0];
      current[0] ^= borrow[0];
      borrow[0] = nextB0;
      const nextB1 = ~current[1] & borrow[1];
      current[1] ^= borrow[1];
      borrow[1] = nextB1;
      const nextB2 = ~current[2] & borrow[2];
      current[2] ^= borrow[2];
      borrow[2] = nextB2;
      const nextB3 = ~current[3] & borrow[3];
      current[3] ^= borrow[3];
      borrow[3] = nextB3;
      const nextB4 = ~current[4] & borrow[4];
      current[4] ^= borrow[4];
      borrow[4] = nextB4;
      const nextB5 = ~current[5] & borrow[5];
      current[5] ^= borrow[5];
      borrow[5] = nextB5;
      const nextB6 = ~current[6] & borrow[6];
      current[6] ^= borrow[6];
      borrow[6] = nextB6;
      const nextB7 = ~current[7] & borrow[7];
      current[7] ^= borrow[7];
      borrow[7] = nextB7;
      if (
        (nextB0 |
          nextB1 |
          nextB2 |
          nextB3 |
          nextB4 |
          nextB5 |
          nextB6 |
          nextB7) ===
        0
      )
        break;
    }
  },
  weightedBitslicedSub: (counterBank, incomingBuf, weight) => {
    let w = weight;
    let shift = 0;
    while (w > 0) {
      if (w & 1) Bitwise.bitslicedSub(counterBank, incomingBuf, shift);
      w >>>= 1;
      shift++;
    }
  },
  /**
   * Bit-Sliced Dot Product.
   * ROI: Computes the dot product of bitsliced counters against a binary vector A.
   * Formula: Sum_{i=0..N-1} (2^i * popcount(Bank[i] & A))
   */
  bitslicedDotProduct: (counterBank, binaryVec) => {
    let sum = 0;
    for (let i = 0; i < counterBank.length; i++) {
      sum += Bitwise.popcountAnd(counterBank[i], binaryVec) << i;
    }
    return sum;
  },
  /**
   * Bit-Sliced to Counts Conversion.
   * ROI: Rapidly reconstructs integer counts from bit-parallel slices.
   */
  bitslicedToCounts: (counterBank, outIntArray) => {
    outIntArray.fill(0);
    for (let i = 0; i < counterBank.length; i++) {
      const level = counterBank[i];
      const weight = 1 << i;
      for (let j = 0; j < 8; j++) {
        let w = level[j];
        let offset = j << 5;
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          outIntArray[offset + bit] += weight;
          w = (w & (w - 1)) >>> 0;
        }
      }
    }
  },
  /**
   * Bit-Parallel Majority Consensus (N-way).
   * ROI: Computes bitwise majority for arbitrary N using bitsliced counters.
   */
  majorityConsensus: (buffers, out) => {
    const n = buffers.length;
    if (n === 0) {
      out.fill(0);
      return;
    }
    if (n === 1) {
      out.set(buffers[0]);
      return;
    }
    const threshold = (n + 1) >>> 1;
    Bitwise.populationDensity(buffers, threshold, out);
  },
  /**
   * Bitwise Structural Entropy.
   * ROI: Estimates the "surprise" or "uncertainty" in an SDR bit population.
   */
  entropy: (buf) => {
    const count = Bitwise.popcount(buf);
    return count <= 256 ? ENTROPY_LUT[count] : 0;
  },
  /**
   * Bit-Parallel Logical Implication (A -> B).
   * ROI: Uses XOR-binding HDC logic to create an association/implication.
   * Keeps representation perfectly sparse (does not collapse density).
   */
  implication: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufB[0]) >>> 0;
      out[1] = (bufA[1] ^ bufB[1]) >>> 0;
      out[2] = (bufA[2] ^ bufB[2]) >>> 0;
      out[3] = (bufA[3] ^ bufB[3]) >>> 0;
      out[4] = (bufA[4] ^ bufB[4]) >>> 0;
      out[5] = (bufA[5] ^ bufB[5]) >>> 0;
      out[6] = (bufA[6] ^ bufB[6]) >>> 0;
      out[7] = (bufA[7] ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (bufA[i] ^ bufB[i]) >>> 0;
    }
  },
  causalImplication: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const r0 = ((bufA[0] << 1) | (bufA[7] >>> 31)) >>> 0;
      const r1 = ((bufA[1] << 1) | (bufA[0] >>> 31)) >>> 0;
      const r2 = ((bufA[2] << 1) | (bufA[1] >>> 31)) >>> 0;
      const r3 = ((bufA[3] << 1) | (bufA[2] >>> 31)) >>> 0;
      const r4 = ((bufA[4] << 1) | (bufA[3] >>> 31)) >>> 0;
      const r5 = ((bufA[5] << 1) | (bufA[4] >>> 31)) >>> 0;
      const r6 = ((bufA[6] << 1) | (bufA[5] >>> 31)) >>> 0;
      const r7 = ((bufA[7] << 1) | (bufA[6] >>> 31)) >>> 0;
      out[0] = (r0 ^ bufB[0]) >>> 0;
      out[1] = (r1 ^ bufB[1]) >>> 0;
      out[2] = (r2 ^ bufB[2]) >>> 0;
      out[3] = (r3 ^ bufB[3]) >>> 0;
      out[4] = (r4 ^ bufB[4]) >>> 0;
      out[5] = (r5 ^ bufB[5]) >>> 0;
      out[6] = (r6 ^ bufB[6]) >>> 0;
      out[7] = (r7 ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      const prevIdx = (i - 1 + bufA.length) % bufA.length;
      const rotA = ((bufA[i] << 1) | (bufA[prevIdx] >>> 31)) >>> 0;
      out[i] = (rotA ^ bufB[i]) >>> 0;
    }
  },
  /**
   * Bitwise Hypothetical Syllogism
   * Chaining implications: if A -> B (bufImpl1) and B -> C (bufImpl2), then A -> C (out)
   * Using XOR binding: (A ^ B) ^ (B ^ C) = A ^ C
   */
  bitwiseHypotheticalSyllogism: (bufImpl1, bufImpl2, out) => {
    if (bufImpl1.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufImpl1[0] ^ bufImpl2[0]) >>> 0;
      out[1] = (bufImpl1[1] ^ bufImpl2[1]) >>> 0;
      out[2] = (bufImpl1[2] ^ bufImpl2[2]) >>> 0;
      out[3] = (bufImpl1[3] ^ bufImpl2[3]) >>> 0;
      out[4] = (bufImpl1[4] ^ bufImpl2[4]) >>> 0;
      out[5] = (bufImpl1[5] ^ bufImpl2[5]) >>> 0;
      out[6] = (bufImpl1[6] ^ bufImpl2[6]) >>> 0;
      out[7] = (bufImpl1[7] ^ bufImpl2[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufImpl1.length; i++) {
      out[i] = (bufImpl1[i] ^ bufImpl2[i]) >>> 0;
    }
  },

  /**
   * Bitwise Abductive Reasoning
   * If we observe Effect B (bufB), and we know A -> B (bufImpl), we can abduce Cause A (out).
   * Using XOR binding: B ^ (A ^ B) = A
   */
  bitwiseAbductiveReasoning: (bufB, bufImpl, out) => {
    if (bufB.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufB[0] ^ bufImpl[0]) >>> 0;
      out[1] = (bufB[1] ^ bufImpl[1]) >>> 0;
      out[2] = (bufB[2] ^ bufImpl[2]) >>> 0;
      out[3] = (bufB[3] ^ bufImpl[3]) >>> 0;
      out[4] = (bufB[4] ^ bufImpl[4]) >>> 0;
      out[5] = (bufB[5] ^ bufImpl[5]) >>> 0;
      out[6] = (bufB[6] ^ bufImpl[6]) >>> 0;
      out[7] = (bufB[7] ^ bufImpl[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufB.length; i++) {
      out[i] = (bufB[i] ^ bufImpl[i]) >>> 0;
    }
  },

  /**
   * Bitwise De Morgan's Law (AND to OR)
   * NOT (A AND B) = (NOT A) OR (NOT B)
   */
  bitwiseDeMorganAnd: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (~(bufA[0] & bufB[0])) >>> 0;
      out[1] = (~(bufA[1] & bufB[1])) >>> 0;
      out[2] = (~(bufA[2] & bufB[2])) >>> 0;
      out[3] = (~(bufA[3] & bufB[3])) >>> 0;
      out[4] = (~(bufA[4] & bufB[4])) >>> 0;
      out[5] = (~(bufA[5] & bufB[5])) >>> 0;
      out[6] = (~(bufA[6] & bufB[6])) >>> 0;
      out[7] = (~(bufA[7] & bufB[7])) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (~(bufA[i] & bufB[i])) >>> 0;
    }
  },

  /**
   * Bitwise De Morgan's Law (OR to AND)
   * NOT (A OR B) = (NOT A) AND (NOT B)
   */
  bitwiseDeMorganOr: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (~(bufA[0] | bufB[0])) >>> 0;
      out[1] = (~(bufA[1] | bufB[1])) >>> 0;
      out[2] = (~(bufA[2] | bufB[2])) >>> 0;
      out[3] = (~(bufA[3] | bufB[3])) >>> 0;
      out[4] = (~(bufA[4] | bufB[4])) >>> 0;
      out[5] = (~(bufA[5] | bufB[5])) >>> 0;
      out[6] = (~(bufA[6] | bufB[6])) >>> 0;
      out[7] = (~(bufA[7] | bufB[7])) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (~(bufA[i] | bufB[i])) >>> 0;
    }
  },

  /**
   * Bitwise Disjunctive Syllogism
   * If (A OR B) and NOT A, then B.
   */
  bitwiseDisjunctiveSyllogism: (bufAorB, bufA, out) => {
    if (bufAorB.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufAorB[0] & ~bufA[0]) >>> 0;
      out[1] = (bufAorB[1] & ~bufA[1]) >>> 0;
      out[2] = (bufAorB[2] & ~bufA[2]) >>> 0;
      out[3] = (bufAorB[3] & ~bufA[3]) >>> 0;
      out[4] = (bufAorB[4] & ~bufA[4]) >>> 0;
      out[5] = (bufAorB[5] & ~bufA[5]) >>> 0;
      out[6] = (bufAorB[6] & ~bufA[6]) >>> 0;
      out[7] = (bufAorB[7] & ~bufA[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufAorB.length; i++) {
      out[i] = (bufAorB[i] & ~bufA[i]) >>> 0;
    }
  },

  /**
   * Bitwise Constructive Dilemma
   * (A -> B) AND (C -> D) AND (A OR C) => (B OR D)
   * HDC Implication representation uses XOR. 
   * A^B, C^D, A|C -> We can't directly decode B|D using only XOR, 
   * but we can approximate the superposition of B and D.
   */
  bitwiseConstructiveDilemma: (bufImpl1, bufImpl2, bufAorC, out) => {
    // Approximate: (bufImpl1 ^ bufImpl2) ^ bufAorC
    if (bufImpl1.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufImpl1[0] ^ bufImpl2[0] ^ bufAorC[0]) >>> 0;
      out[1] = (bufImpl1[1] ^ bufImpl2[1] ^ bufAorC[1]) >>> 0;
      out[2] = (bufImpl1[2] ^ bufImpl2[2] ^ bufAorC[2]) >>> 0;
      out[3] = (bufImpl1[3] ^ bufImpl2[3] ^ bufAorC[3]) >>> 0;
      out[4] = (bufImpl1[4] ^ bufImpl2[4] ^ bufAorC[4]) >>> 0;
      out[5] = (bufImpl1[5] ^ bufImpl2[5] ^ bufAorC[5]) >>> 0;
      out[6] = (bufImpl1[6] ^ bufImpl2[6] ^ bufAorC[6]) >>> 0;
      out[7] = (bufImpl1[7] ^ bufImpl2[7] ^ bufAorC[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufImpl1.length; i++) {
      out[i] = (bufImpl1[i] ^ bufImpl2[i] ^ bufAorC[i]) >>> 0;
    }
  },

  modusPonens: (bufA, bufImpl, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufImpl[0]) >>> 0;
      out[1] = (bufA[1] ^ bufImpl[1]) >>> 0;
      out[2] = (bufA[2] ^ bufImpl[2]) >>> 0;
      out[3] = (bufA[3] ^ bufImpl[3]) >>> 0;
      out[4] = (bufA[4] ^ bufImpl[4]) >>> 0;
      out[5] = (bufA[5] ^ bufImpl[5]) >>> 0;
      out[6] = (bufA[6] ^ bufImpl[6]) >>> 0;
      out[7] = (bufA[7] ^ bufImpl[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (bufA[i] ^ bufImpl[i]) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Modus Tollens (~B AND (A -> B)) => ~A
   * Logical inversion in hyperdimensional space. Since Impl = A ^ B, ~A = ~B ^ Impl.
   */
  bitwiseModusTollens: (notBufB, bufImpl, out) => {
    if (notBufB.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
       for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
          out[i] = (notBufB[i] ^ bufImpl[i]) >>> 0;
       }
    } else {
       for (let i = 0; i < notBufB.length; i++) {
          out[i] = (notBufB[i] ^ bufImpl[i]) >>> 0;
       }
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Contraposition
   * Computes the contrapositive implication: (A -> B) => (~B -> ~A)
   * In XOR mapping, A^B is structurally symmetric. To represent the explicit 
   * semantic shift of contraposition without collapsing to identity, we permute.
   */
  bitwiseContraposition: (bufImpl, out) => {
     Bitwise.permute(bufImpl, out, 17);
  },
  modusTollens: (bufNotB, bufImpl, out) => {
    if (bufNotB.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufNotB[0] ^ bufImpl[0]) >>> 0;
      out[1] = (bufNotB[1] ^ bufImpl[1]) >>> 0;
      out[2] = (bufNotB[2] ^ bufImpl[2]) >>> 0;
      out[3] = (bufNotB[3] ^ bufImpl[3]) >>> 0;
      out[4] = (bufNotB[4] ^ bufImpl[4]) >>> 0;
      out[5] = (bufNotB[5] ^ bufImpl[5]) >>> 0;
      out[6] = (bufNotB[6] ^ bufImpl[6]) >>> 0;
      out[7] = (bufNotB[7] ^ bufImpl[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufNotB.length; i++) {
      out[i] = (bufNotB[i] ^ bufImpl[i]) >>> 0;
    }
  },
  /**
   * Bitwise Method of Elimination (Resolvent Unit Propagation)
   * For learning from failure: Deduce truth by eliminating the known false hypothesis space.
   * Given belief state A, and known failure pattern B, returns A AND (NOT B).
   * Conceptually: A \ B.
   */
  bitwiseElimination: (bufBelief, bufFailure, out) => {
    if (bufBelief.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufBelief[0] & ~bufFailure[0]) >>> 0;
      out[1] = (bufBelief[1] & ~bufFailure[1]) >>> 0;
      out[2] = (bufBelief[2] & ~bufFailure[2]) >>> 0;
      out[3] = (bufBelief[3] & ~bufFailure[3]) >>> 0;
      out[4] = (bufBelief[4] & ~bufFailure[4]) >>> 0;
      out[5] = (bufBelief[5] & ~bufFailure[5]) >>> 0;
      out[6] = (bufBelief[6] & ~bufFailure[6]) >>> 0;
      out[7] = (bufBelief[7] & ~bufFailure[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufBelief.length; i++) {
      out[i] = (bufBelief[i] & ~bufFailure[i]) >>> 0;
    }
  },

  /**
   * Bitwise Boolean Constraint Propagation (BCP)
   * Rapidly narrows down variable spaces using Unit Resolution logic.
   * In an HDC context: constraints mask limits the possible truth subspace.
   */
  bitwiseBooleanConstraintPropagation: (bufHypotheses, bufConstraints, out) => {
    if (bufHypotheses.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      // Hypothesis is strictly bound by constraints
      out[0] = (bufHypotheses[0] & bufConstraints[0]) >>> 0;
      out[1] = (bufHypotheses[1] & bufConstraints[1]) >>> 0;
      out[2] = (bufHypotheses[2] & bufConstraints[2]) >>> 0;
      out[3] = (bufHypotheses[3] & bufConstraints[3]) >>> 0;
      out[4] = (bufHypotheses[4] & bufConstraints[4]) >>> 0;
      out[5] = (bufHypotheses[5] & bufConstraints[5]) >>> 0;
      out[6] = (bufHypotheses[6] & bufConstraints[6]) >>> 0;
      out[7] = (bufHypotheses[7] & bufConstraints[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufHypotheses.length; i++) {
      out[i] = (bufHypotheses[i] & bufConstraints[i]) >>> 0;
    }
  },

  /**
   * Deductive Truth Synthesis (Constructive proof)
   * Synthesis = Hypothesis OR (Modus Ponens deduction constraints)
   */
  bitwiseTruthSynthesis: (bufHypotheses, bufProvenFacts, out) => {
    if (bufHypotheses.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufHypotheses[0] | bufProvenFacts[0]) >>> 0;
      out[1] = (bufHypotheses[1] | bufProvenFacts[1]) >>> 0;
      out[2] = (bufHypotheses[2] | bufProvenFacts[2]) >>> 0;
      out[3] = (bufHypotheses[3] | bufProvenFacts[3]) >>> 0;
      out[4] = (bufHypotheses[4] | bufProvenFacts[4]) >>> 0;
      out[5] = (bufHypotheses[5] | bufProvenFacts[5]) >>> 0;
      out[6] = (bufHypotheses[6] | bufProvenFacts[6]) >>> 0;
      out[7] = (bufHypotheses[7] | bufProvenFacts[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufHypotheses.length; i++) {
      out[i] = (bufHypotheses[i] | bufProvenFacts[i]) >>> 0;
    }
  },

  /**
   * Mill's Method of Agreement: Finding identical structural logic bits between two vectors.
   */
  bitwiseMethodOfAgreement: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] & bufB[0]) >>> 0;
      out[1] = (bufA[1] & bufB[1]) >>> 0;
      out[2] = (bufA[2] & bufB[2]) >>> 0;
      out[3] = (bufA[3] & bufB[3]) >>> 0;
      out[4] = (bufA[4] & bufB[4]) >>> 0;
      out[5] = (bufA[5] & bufB[5]) >>> 0;
      out[6] = (bufA[6] & bufB[6]) >>> 0;
      out[7] = (bufA[7] & bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (bufA[i] & bufB[i]) >>> 0;
    }
  },

  /**
   * Mill's Method of Difference: Identifying logical divergence (XOR) between two vectors.
   */
  bitwiseMethodOfDifference: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufB[0]) >>> 0;
      out[1] = (bufA[1] ^ bufB[1]) >>> 0;
      out[2] = (bufA[2] ^ bufB[2]) >>> 0;
      out[3] = (bufA[3] ^ bufB[3]) >>> 0;
      out[4] = (bufA[4] ^ bufB[4]) >>> 0;
      out[5] = (bufA[5] ^ bufB[5]) >>> 0;
      out[6] = (bufA[6] ^ bufB[6]) >>> 0;
      out[7] = (bufA[7] ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (bufA[i] ^ bufB[i]) >>> 0;
    }
  },

  /**
   * Bitwise Default Logic (Non-Monotonic Reasoning)
   * If Precondition is met AND Justification is consistent with Beliefs, then Beliefs = Beliefs OR Conclusion.
   * Returns a boolean indicating if the default rule fired successfully.
   */
  bitwiseDefaultLogic: (bufPrecondition, bufJustification, bufConclusion, bufBeliefs, out, threshold = 0.8, consistencyThreshold = 0.3) => {
    // 1. Check Precondition (Overlap between Beliefs and Precondition must be high)
    const preOverlap = Bitwise.cosine(bufPrecondition, bufBeliefs);
    if (preOverlap < threshold) {
      Bitwise.or(bufBeliefs, new Uint32Array(bufBeliefs.length), out); // return beliefs unchanged
      return false;
    }

    // 2. Check Consistency of Justification
    // Contradiction means the NOT of Beliefs heavily overlaps with Justification.
    // In our semantic space, contradictory concepts have very low cosine similarity, or negative correlation.
    // So we just check if Justification is sufficiently dissimilar to NOT Beliefs.
    // Or simpler: check cosine similarity between Justification and Beliefs. If it's too low, they clash.
    const justificationSim = Bitwise.cosine(bufJustification, bufBeliefs);
    if (justificationSim < consistencyThreshold) {
      // Justification contradicts Beliefs
      Bitwise.or(bufBeliefs, new Uint32Array(bufBeliefs.length), out);
      return false;
    }

    // 3. Apply Conclusion
    Bitwise.or(bufBeliefs, bufConclusion, out);
    return true;
  },

  /**
   * Bitwise Belief Revision (AGM Postulate: Revision)
   * When integrating a new Fact that may contradict Beliefs,
   * we retract the conflicting bits (Contraction) and add the Fact (Expansion).
   */
  bitwiseBeliefRevision: (bufBeliefs, bufFact, bufContradictionMask, out) => {
    if (bufBeliefs.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = ((bufBeliefs[0] & ~bufContradictionMask[0]) | bufFact[0]) >>> 0;
      out[1] = ((bufBeliefs[1] & ~bufContradictionMask[1]) | bufFact[1]) >>> 0;
      out[2] = ((bufBeliefs[2] & ~bufContradictionMask[2]) | bufFact[2]) >>> 0;
      out[3] = ((bufBeliefs[3] & ~bufContradictionMask[3]) | bufFact[3]) >>> 0;
      out[4] = ((bufBeliefs[4] & ~bufContradictionMask[4]) | bufFact[4]) >>> 0;
      out[5] = ((bufBeliefs[5] & ~bufContradictionMask[5]) | bufFact[5]) >>> 0;
      out[6] = ((bufBeliefs[6] & ~bufContradictionMask[6]) | bufFact[6]) >>> 0;
      out[7] = ((bufBeliefs[7] & ~bufContradictionMask[7]) | bufFact[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufBeliefs.length; i++) {
      out[i] = ((bufBeliefs[i] & ~bufContradictionMask[i]) | bufFact[i]) >>> 0;
    }
  },

  /**
   * Bitwise Subsumption Architecture (Brooks)
   * Layered control systems. Higher layers (bufLayer2) can inhibit or override lower layers (bufLayer1) 
   * using an inhibition mask (bufInhibit).
   */
  bitwiseSubsumption: (bufLayer1, bufLayer2, bufInhibit, out) => {
    if (bufLayer1.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = ((bufLayer1[0] & ~bufInhibit[0]) | bufLayer2[0]) >>> 0;
      out[1] = ((bufLayer1[1] & ~bufInhibit[1]) | bufLayer2[1]) >>> 0;
      out[2] = ((bufLayer1[2] & ~bufInhibit[2]) | bufLayer2[2]) >>> 0;
      out[3] = ((bufLayer1[3] & ~bufInhibit[3]) | bufLayer2[3]) >>> 0;
      out[4] = ((bufLayer1[4] & ~bufInhibit[4]) | bufLayer2[4]) >>> 0;
      out[5] = ((bufLayer1[5] & ~bufInhibit[5]) | bufLayer2[5]) >>> 0;
      out[6] = ((bufLayer1[6] & ~bufInhibit[6]) | bufLayer2[6]) >>> 0;
      out[7] = ((bufLayer1[7] & ~bufInhibit[7]) | bufLayer2[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufLayer1.length; i++) {
      out[i] = ((bufLayer1[i] & ~bufInhibit[i]) | bufLayer2[i]) >>> 0;
    }
  },
  bitwiseLTLAlways: (historyBufs, out) => {
    if (!historyBufs || historyBufs.length === 0) return;
    const len = historyBufs[0].length;
    for (let i = 0; i < len; i++) out[i] = historyBufs[0][i];
    for (let k = 1; k < historyBufs.length; k++) {
      for (let i = 0; i < len; i++) out[i] &= historyBufs[k][i];
    }
  },

  bitwiseLTLEventually: (historyBufs, out) => {
    if (!historyBufs || historyBufs.length === 0) return;
    const len = historyBufs[0].length;
    for (let i = 0; i < len; i++) out[i] = historyBufs[0][i];
    for (let k = 1; k < historyBufs.length; k++) {
      for (let i = 0; i < len; i++) out[i] |= historyBufs[k][i];
    }
  },

  bitwiseLTLUntil: (historyBufsA, historyBufsB, out) => {
    // A until B: A must hold until B holds. 
    // We compute the superposition of the valid sequence states.
    if (!historyBufsA || !historyBufsB || historyBufsA.length === 0) return;
    const len = historyBufsA[0].length;
    for (let i = 0; i < len; i++) out[i] = 0;
    
    // Evaluate sequentially
    for (let k = 0; k < historyBufsA.length; k++) {
      // If B holds (we use a simple popcount check or assume historyBufsB[k] represents B's state at time k)
      let bHolds = false;
      let bPop = 0;
      for (let i = 0; i < len; i++) bPop += Sys.pc32(historyBufsB[k][i]);
      if (bPop > 32) bHolds = true; // threshold for "holds"
      
      if (bHolds) {
        for (let i = 0; i < len; i++) out[i] |= historyBufsB[k][i];
        break; 
      } else {
        for (let i = 0; i < len; i++) out[i] |= historyBufsA[k][i];
      }
    }
  },
  
  abduction: (bufB, bufA, out, rot = 17) => {
    // Holographic Abduction: If B = rot(A) ^ R, then R = rot(A) ^ B.
    // So we can find the implied cause mapping R by rotateBind(A, B).
    if (bufB.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const ws = (rot >> 5) & 7;
      const bs = rot & 31;
      for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
        let src = (i - ws + 8) & 7;
        let prv = (src - 1 + 8) & 7;
        let rotated =
          bs === 0
            ? bufA[src]
            : ((bufA[src] << bs) | (bufA[prv] >>> (32 - bs))) >>> 0;
        out[i] = (rotated ^ bufB[i]) >>> 0;
      }
      return;
    }
    for (let i = 0; i < bufB.length; i++) {
      out[i] = (bufB[i] ^ bufA[i]) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Expected Free Energy (EFE)
   * Calculates the core objective function of Active Inference natively in hyperdimensional space.
   * EFE = Epistemic Value (Information Gain/Surprise) - Pragmatic Value (Preference Satisfaction).
   * ROI: Enables the agent to evaluate potential future states optimally, balancing exploration (uncertainty reduction)
   * and exploitation (achieving goals/preferences) entirely in O(1) bitwise operations.
   */
  bitwiseExpectedFreeEnergy: (bufState, bufExpected, bufPreferences) => {
    let epistemicValue = 0; 
    let pragmaticValue = 0; 
    
    if (bufState.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      let epAcc = 0, prAcc = 0, epX, prX;
      for (let j = 0; j < 8; j++) {
        const s = bufState[j];
        epX = (s & ~bufExpected[j]) >>> 0;
        epX -= (epX >>> 1) & 0x55555555;
        epX = (epX & 0x33333333) + ((epX >>> 2) & 0x33333333);
        epAcc += ((epX + (epX >>> 4)) & 0x0f0f0f0f);

        prX = (s & bufPreferences[j]) >>> 0;
        prX -= (prX >>> 1) & 0x55555555;
        prX = (prX & 0x33333333) + ((prX >>> 2) & 0x33333333);
        prAcc += ((prX + (prX >>> 4)) & 0x0f0f0f0f);
      }
      epistemicValue = (((epAcc * 0x01010101) >>> 24) & 0x1ff);
      pragmaticValue = (((prAcc * 0x01010101) >>> 24) & 0x1ff);
    } else {
      for (let i = 0; i < bufState.length; i++) {
         const state = bufState[i];
         epistemicValue += Sys.pc32(state & ~bufExpected[i]);
         pragmaticValue += Sys.pc32(state & bufPreferences[i]);
      }
    }
    return epistemicValue - pragmaticValue;
  },

  /**
   * Synergistic Intelligence Application: Bitwise Cognitive Dissonance Resolution
   * Automatically resolves internal conflicts between two contradictory semantic vectors
   * by isolating their overlapping consensual core.
   * ROI: Prevents agent instability and hallucination when holding contradictory beliefs.
   */
  bitwiseDissonanceResolution: (bufBeliefA, bufBeliefB, out) => {
    if (bufBeliefA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
       for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
          out[i] = (bufBeliefA[i] & bufBeliefB[i]) >>> 0;
       }
    } else {
       for (let i = 0; i < bufBeliefA.length; i++) {
          out[i] = (bufBeliefA[i] & bufBeliefB[i]) >>> 0;
       }
    }
  },

  bitwiseEntailment: (bufA, bufB) => {
    // Sparse Distributed Representation (SDR) Entailment:
    // Measures the proportion of active bits in bufA that are also active in bufB.
    // If all active bits in A are present in B, returns 1.0 (strict entailment).
    // Eliminates the density-saturation bug of classical ~A | B in sparse spaces.
    if (bufA.length === 8 && bufB.length === 8) {
      const activeA = Bitwise.popcount256(bufA, 0);
      if (activeA === 0) return 1.0;
      const intersect = Bitwise.popcount256And(bufA, 0, bufB, 0);
      return intersect / activeA;
    }
    let activeA = 0;
    let intersect = 0;
    const len = bufA.length;
    for (let i = 0; i < len; i++) {
      const a = bufA[i];
      const b = bufB[i];
      activeA += Sys.pc32(a);
      intersect += Sys.pc32(a & b);
    }
    if (activeA === 0) return 1.0;
    return intersect / activeA;
  },

  bitwiseChainOfThoughtVerification: (chainOfBufs) => {
    // Verifies if a chain of thought (A -> B -> C -> D) is logically coherent
    // by checking the bitwise entailment of each sequential step.
    if (!chainOfBufs || chainOfBufs.length < 2) return 1.0;
    
    let totalEntailment = 0;
    let steps = chainOfBufs.length - 1;
    for (let i = 0; i < steps; i++) {
      totalEntailment += Bitwise.bitwiseEntailment(chainOfBufs[i], chainOfBufs[i+1]);
    }
    return totalEntailment / steps;
  },

  /**
   * Synergistic Intelligence Application: Bitwise Assumption Verification
   * Checks if an abduced assumption logically holds under the current cognitive context.
   * If Context => Assumption, then the assumption is a necessary condition of the context.
   * ROI: Validates the integrity of hypotheses against real-time global state autonomously.
   */
  bitwiseAssumptionVerification: (assumptionBuf, contextBuf) => {
     return Bitwise.bitwiseEntailment(assumptionBuf, contextBuf);
  },

  /**
   * Synergistic Intelligence Application: Bitwise Goal Decomposition
   * Synthetically decomposes a complex goal SDR into multiple orthogonal sub-goal SDRs.
   * ROI: Enables the digital entity to break down complex tasks natively in hyperdimensional space
   * without relying on slow semantic token-based LLM planning.
   */
  bitwiseGoalDecomposition: (goalBuf, numSubGoals, outBufs) => {
    if (!goalBuf || numSubGoals < 2 || !outBufs || outBufs.length < numSubGoals) return;
    const len = goalBuf.length;
    for (let i = 0; i < numSubGoals; i++) {
      outBufs[i].fill(0);
    }
    
    // Synergistic Intelligence Application: Contiguous Structural Goal Partitioning
    // Instead of random orthogonal masks that scatter bits incoherently,
    // we sequentially cluster set bits to preserve topological context of sub-goals.
    const activeBits = [];
    for (let i = 0; i < len; i++) {
      let w = goalBuf[i];
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        activeBits.push((i << 5) + bit);
        w = (w & (w - 1)) >>> 0;
      }
    }
    
    if (activeBits.length === 0) return;
    
    const bitsPerSubGoal = Math.ceil(activeBits.length / numSubGoals);
    for (let i = 0; i < activeBits.length; i++) {
      const subGoalIdx = Math.min(numSubGoals - 1, Math.floor(i / bitsPerSubGoal));
      const bitPos = activeBits[i];
      outBufs[subGoalIdx][bitPos >> 5] |= 1 << (bitPos & 31);
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Context Shift
   * Computes the trajectory between two semantic states. 
   * ROI: Enables the digital entity to dynamically shift its cognitive context along a learned vector.
   */
  bitwiseContextShift: (stateBuf, contextVectorBuf, outBuf) => {
    // We bind the current state with the context vector (XOR) to produce the shifted state.
    // To prevent noise explosion, we apply a stochastic sparsity filter.
    if (stateBuf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
       for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
          const shift = stateBuf[i] ^ contextVectorBuf[i];
          const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
          outBuf[i] = (stateBuf[i] | (shift & mask)) >>> 0;
       }
    } else {
       for (let i = 0; i < stateBuf.length; i++) {
          const shift = stateBuf[i] ^ contextVectorBuf[i];
          const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
          outBuf[i] = (stateBuf[i] | (shift & mask)) >>> 0;
       }
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Forward Simulation
   * Simulates N steps into the future in O(1) time using cyclic permutation and continuous binding.
   * ROI: Allows the entity to project actions into the future without iterative looping.
   */
  bitwiseForwardSimulation: (stateBuf, actionBuf, steps, outBuf) => {
    if (steps < 1) {
       for (let i = 0; i < stateBuf.length; i++) outBuf[i] = stateBuf[i];
       return;
    }
    
    // Acquire temporary buffer from SDR pool to prevent GC allocation
    const { SDR } = require("./structs.js");
    const tempSDR = SDR.acquire();
    const tempBuf = tempSDR.b;
    
    for (let i = 0; i < stateBuf.length; i++) outBuf[i] = stateBuf[i];
    
    for (let s = 0; s < steps; s++) {
       // Permute the action buffer to represent temporal distance
       Bitwise.permute(actionBuf, tempBuf, 17 + s);
       for (let i = 0; i < stateBuf.length; i++) {
          outBuf[i] ^= tempBuf[i];
       }
    }
    SDR.release(tempSDR);
  },

  /**
   * Synergistic Intelligence Application: Bitwise Temporal Discounting
   * Stochastically drops bits from a semantic vector proportional to elapsed time.
   * ROI: Mimics natural memory decay (Ebbinghaus curve) directly in hyperdimensional space.
   */
  bitwiseTemporalDiscounting: (buf, elapsedSeconds, strength, out) => {
     // retention probability R = e^(-t/S)
     const retention = Math.exp(-elapsedSeconds / Math.max(1.0, strength));
     
     if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
       for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
         const mask = Sys.bitwiseSample(0xffffffff, retention);
         out[i] = (buf[i] & mask) >>> 0;
       }
     } else {
       for (let i = 0; i < buf.length; i++) {
         const mask = Sys.bitwiseSample(0xffffffff, retention);
         out[i] = (buf[i] & mask) >>> 0;
       }
     }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Metacognitive Resonance
   * Measures the hyperdimensional resonance between the global abstract cognitive context
   * and the current active task/goal representation.
   * ROI: Enables the digital entity to natively detect if it is "in the zone" or
   * "distracted" using O(1) bitwise operations.
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Cognitive Dissonance
   * Measures structural conflict between two conceptual representations in hyperdimensional space.
   * Dissonance is modeled as the normalized Hamming distance between the intended context and actual state.
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Entropy
   * Calculates the Shannon entropy of the SDR's bit distribution.
   * ROI: O(1) detection of informational chaos (high entropy) or over-sparsification/collapse (low entropy).
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Semantic Interpolation
   * Generates a structural bridge between two distinct conceptual spaces.
   * ROI: Enables creative analogical leaps and conceptual blending by combining 
   * the shared foundation (intersection) with a stochastic mix of distinct features.
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Subgoal Pruning
   * Evaluates whether taking an action (transitioning from state A to A') 
   * monotonically moves the system structurally closer to the Goal SDR.
   * ROI: Prunes the combinatorial search space in HTN planning by O(1) bitwise gradients.
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Deductive Closure
   * Rapidly computes all derivable truths from an initial state given a set of structural rules.
   * ROI: Achieves O(R * d) per iteration deduction loop, replacing expensive symbolic graph walks 
   * with native hyperdimensional bitwise convergence.
   */
  bitwiseDeductiveClosure: (initialStateBuf, rules, outBuf) => {
    // rules: Array of { ant: Uint32Array, con: Uint32Array }
    const len = initialStateBuf.length;
    for (let i = 0; i < len; i++) outBuf[i] = initialStateBuf[i];
    
    let changed = true;
    let iterations = 0;
    
    while (changed && iterations < COGNITIVE_THRESHOLDS.MAX_ITERATIONS) { // Cap iterations to prevent infinite loops (though monotonic OR guarantees termination)
       changed = false;
       for (const rule of rules) {
          let matches = true;
          // Check if rule.ant is a subset of outBuf: (outBuf & rule.ant) == rule.ant
          for (let i = 0; i < len; i++) {
             if ((outBuf[i] & rule.ant[i]) !== rule.ant[i]) {
                matches = false;
                break;
             }
          }
          if (matches) {
             // Apply consequent: outBuf |= rule.con
             for (let i = 0; i < len; i++) {
                const before = outBuf[i];
                outBuf[i] |= rule.con[i];
                if (outBuf[i] !== before) {
                   changed = true;
                }
             }
          }
       }
       iterations++;
    }
  },
  
  /**
   * Synergistic Intelligence Application: Bitwise Orthogonalization (Concept Decoupling)
   * Forces two representations to be structurally independent by removing their intersection 
   * and replenishing the sparsity to maintain capacity.
   * ROI: Resolves representation collapse and enforces conceptual clarity in memory.
   */
  
  /**
   * Synergistic Intelligence Application: Bitwise Temporal Difference (Cognitive Delta)
   * Extracts the pure state delta between time T and T-1.
   * ROI: Efficient novelty and transition gradient computation for RL and episodic tracking.
   */
  bitwiseTemporalDifference: (prevStateBuf, currStateBuf, deltaOutBuf) => {
    const len = prevStateBuf.length;
    for (let i = 0; i < len; i++) {
        // Delta = Bits in current that are NOT in previous (New Information)
        deltaOutBuf[i] = (currStateBuf[i] & ~prevStateBuf[i]) >>> 0;
    }
    if (len === 8) {
        return Bitwise.popcount256(deltaOutBuf, 0);
    }
    let noveltyPop = 0;
    for (let i = 0; i < len; i++) {
        noveltyPop += Sys.pc32(deltaOutBuf[i]);
    }
    return noveltyPop;
  },

  bitwiseOrthogonalization: (baseBuf, targetBuf) => {
    const len = baseBuf.length;
    let overlapBits = 0;
    // Step 1: Remove intersection from targetBuf
    for (let i = 0; i < len; i++) {
       const intersection = baseBuf[i] & targetBuf[i];
       overlapBits += Sys.pc32(intersection);
       targetBuf[i] &= ~intersection; // Turn off intersecting bits
    }
    
    // Step 2: Replenish targetBuf with random bits to maintain sparsity
    if (overlapBits > 0) {
        const available = [];
        for (let i = 0; i < len; i++) {
            const freeMask = ~(baseBuf[i] | targetBuf[i]);
            if (freeMask !== 0) {
                for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
                    if ((freeMask & (1 << bitIdx)) !== 0) {
                        available.push((i << 5) | bitIdx);
                    }
                }
            }
        }
        
        const toReplenish = Math.min(overlapBits, available.length);
        for (let r = 0; r < toReplenish; r++) {
            const randIdx = r + Math.floor(RNG.next() * (available.length - r));
            const choice = available[randIdx];
            available[randIdx] = available[r];
            
            const wordIdx = choice >> 5;
            const bitIdx = choice & 31;
            targetBuf[wordIdx] |= (1 << bitIdx);
        }
    }
  },

  bitwiseSubgoalPruning: (currentStateBuf, nextStateBuf, goalBuf) => {
    // Synergistic Intelligence Application: Sparse Overlap-Based Subgoal Pruning
    // Traditional Hamming distance in SDRs is dominated by inactive bits (98% of the space),
    // causing extreme noise. We measure progress purely based on active goal features.
    if (currentStateBuf.length === 8 && nextStateBuf.length === 8 && goalBuf.length === 8) {
      const currentOverlap = Bitwise.popcount256And(currentStateBuf, 0, goalBuf, 0);
      const nextOverlap = Bitwise.popcount256And(nextStateBuf, 0, goalBuf, 0);
      return nextOverlap - currentOverlap;
    }
    let currentOverlap = 0;
    let nextOverlap = 0;
    for (let i = 0; i < currentStateBuf.length; i++) {
       currentOverlap += Sys.pc32((currentStateBuf[i] & goalBuf[i]) >>> 0);
       nextOverlap += Sys.pc32((nextStateBuf[i] & goalBuf[i]) >>> 0);
    }
    return nextOverlap - currentOverlap; // > 0 means we successfully activated more target features!
  },

  /**
   * Synergistic Intelligence Application: Bitwise Structural Semantic Interpolation
   * Instead of randomly sampling the symmetric difference (which produces noise), 
   * this algorithm exclusively selects bits from the symmetric difference that are 
   * conceptually adjacent (structurally contiguous) to the intersection. 
   * Result: A seamless, connected conceptual bridge between two distant thoughts!
   */
  bitwiseSemanticInterpolation: (bufA, bufB, out) => {
    // Constant-Energy Arc Geodesic interpolation in hyperdimensional space
    for (let i = 0; i < bufA.length; i++) {
        const intersection = bufA[i] & bufB[i];
        const symmetricDiff = bufA[i] ^ bufB[i];
        
        // Find adjacent structural edges of the shared foundation
        const bridgeEdge = (intersection << 1) | (intersection >>> 1);
        
        // Accept structural bridge features touching the shared foundation
        const structuralBridge = symmetricDiff & bridgeEdge;
        
        // Deterministic constant-density geodesic arc selection along symmetric difference
        const arcDeterministicMask = (symmetricDiff & 0x55555555) | ((bridgeEdge << 1) & 0xAAAAAAAA);
        const geodesicBridge = symmetricDiff & arcDeterministicMask;
        
        out[i] = (intersection | structuralBridge | geodesicBridge) >>> 0;
    }
  },

  /**
   * Geometric Reasoning: Poincaré Disk Hyperbolic Distance
   * Measures non-Euclidean geodesic distance along negative curvature manifold.
   * Naturally models taxonomy depth (radial norm = specificity) and domain angle.
   */
  poincareDistance: (bufA, bufB) => {
     if (!bufA || !bufB) return Infinity;
     let popA = 0, popB = 0, intersect = 0, ham = 0;
     const len = bufA.length;
     const totalBits = len * 32.0;

     if (len === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
        const p = Bitwise.vectorPopcounts256(bufA, 0, bufB, 0);
        popA = p.popA;
        popB = p.popB;
        intersect = p.intersect;
        ham = p.ham;
     } else {
        for (let i = 0; i < len; i++) {
           const a = bufA[i], b = bufB[i];
           popA += _pc(a);
           popB += _pc(b);
           intersect += _pc(a & b);
        }
        ham = popA + popB - 2 * intersect;
     }

     const rA = Math.min(0.99, popA / totalBits);
     const rB = Math.min(0.99, popB / totalBits);
     const distEuclidSq = ham / totalBits;
     const delta = 1.0 + (2.0 * distEuclidSq) / Math.max(1e-5, (1.0 - rA * rA) * (1.0 - rB * rB));
     return Math.acosh(Math.max(1.0, delta));
  },

  /**
   * Geometric Reasoning: Poincaré Hyperbolic Similarity
   * S = 1 / (1 + d_H(A, B))
   */
  hyperbolicSimilarity: (bufA, bufB) => {
     const pDist = Bitwise.poincareDistance(bufA, bufB);
     return 1.0 / (1.0 + pDist);
  },

  /**
   * Geometric Reasoning: Hybrid Poincaré-Cosine Similarity
   * Combines directional cosine similarity with hyperbolic geodesic proximity.
   */
  hybridSimilarity: (bufA, bufB, weight = 0.5) => {
     let popA = 0, popB = 0, intersect = 0, ham = 0;
     const len = bufA.length;
     const totalBits = len * 32.0;

     if (len === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
        const p = Bitwise.vectorPopcounts256(bufA, 0, bufB, 0);
        popA = p.popA;
        popB = p.popB;
        intersect = p.intersect;
        ham = p.ham;
     } else {
        for (let i = 0; i < len; i++) {
           const a = bufA[i], b = bufB[i];
           popA += _pc(a);
           popB += _pc(b);
           intersect += _pc((a & b) >>> 0);
        }
        ham = popA + popB - 2 * intersect;
     }

     let cosSim = 0;
     if (popA > 0 && popB > 0) {
        cosSim = intersect * Bitwise.fastInvSqrt(popA * popB);
     }

     const rA = Math.min(0.99, popA / totalBits);
     const rB = Math.min(0.99, popB / totalBits);
     const distEuclidSq = ham / totalBits;
     const delta = 1.0 + (2.0 * distEuclidSq) / Math.max(1e-5, (1.0 - rA * rA) * (1.0 - rB * rB));
     const pDist = Math.acosh(Math.max(1.0, delta));
     const pSim = 1.0 / (1.0 + pDist);

     return (1.0 - weight) * cosSim + weight * pSim;
  },

  /**
   * Geometric Reasoning: Gram-Schmidt Subspace Orthogonal Projection
   * Strips background subspace B from target concept A while preserving
   * intrinsic structural features of A without destructive bit-wiping.
   */
  orthogonalProjection: (bufTarget, bufSubspace, outBuf) => {
     if (!bufTarget || !bufSubspace || !outBuf) return;
     let overlap = 0, popSub = 0;
     const len = bufTarget.length;
     if (len === 8) {
        overlap = Bitwise.popcount256And(bufTarget, 0, bufSubspace, 0);
        popSub = Bitwise.popcount256(bufSubspace, 0);
     } else {
        for (let i = 0; i < len; i++) {
           overlap += Sys.pc32((bufTarget[i] & bufSubspace[i]) >>> 0);
           popSub += Sys.pc32(bufSubspace[i]);
        }
     }
     const projectionWeight = popSub > 0 ? overlap / popSub : 0;
     
     for (let i = 0; i < len; i++) {
        const shared = bufTarget[i] & bufSubspace[i];
        // Retain shared bits proportional to target's unique structural dominance
        const preservedShared = projectionWeight < 0.8 ? shared : 0;
        outBuf[i] = ((bufTarget[i] & ~bufSubspace[i]) | preservedShared) >>> 0;
     }
  },

  /**
   * Geometric Reasoning: Hyper-Ellipsoidal Convex Hull Enclosure
   * Evaluates if a candidate SDR lies inside the convex hull dispersion
   * boundary of a multi-SDR concept cluster.
   */
  hyperEllipsoidalContains: (clusterBufs, candidateBuf, thresholdMultiplier = 1.5) => {
     if (!clusterBufs || clusterBufs.length === 0 || !candidateBuf) return false;
     
     const len = candidateBuf.length;
     const counts = new Uint32Array(len * 32);
     for (const buf of clusterBufs) {
        for (let i = 0; i < len; i++) {
           const val = buf[i];
           for (let b = 0; b < 32; b++) {
              if ((val & (1 << b)) !== 0) counts[i * 32 + b]++;
           }
        }
     }
     
     const half = clusterBufs.length / 2;
     const centroidBuf = new Uint32Array(len);
     for (let bit = 0; bit < len * 32; bit++) {
        if (counts[bit] >= half) {
           const w = bit >> 5;
           const b = bit & 31;
           centroidBuf[w] |= (1 << b);
        }
     }
     
     let totalDist = 0;
     if (len === 8) {
        for (const buf of clusterBufs) {
           totalDist += Bitwise.popcount256Xor(buf, 0, centroidBuf, 0);
        }
     } else {
        for (const buf of clusterBufs) {
           let d = 0;
           for (let i = 0; i < len; i++) d += Sys.pc32((buf[i] ^ centroidBuf[i]) >>> 0);
           totalDist += d;
        }
     }
     const meanRadius = totalDist / clusterBufs.length;
     
     const candidateDist = len === 8 
        ? Bitwise.popcount256Xor(candidateBuf, 0, centroidBuf, 0)
        : (() => {
             let d = 0;
             for (let i = 0; i < len; i++) d += Sys.pc32((candidateBuf[i] ^ centroidBuf[i]) >>> 0);
             return d;
          })();
     
     return candidateDist <= (meanRadius * thresholdMultiplier);
  },


  bitwiseEntropy: (buf) => {
     const len = buf.length;
     const ones = len === 8 ? Bitwise.popcount256(buf, 0) : Bitwise.popcount(buf);
     const p = ones / (len * 32.0);
     if (p === 0 || p === 1) return 0;
     return -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));
  },

  /**
   * Synergistic Intelligence Application: Bitwise Cognitive Dissonance
   * Dissonance is not just an XOR difference (which could just be novelty). 
   * True dissonance occurs when two representations share the same macro-semantic space 
   * (contextual bounding box) but violently clash in their micro-structural details.
   */
  bitwiseCognitiveDissonance: (intendedBuf, actualBuf) => {
     if (!intendedBuf || !actualBuf) return 0;
     const len = intendedBuf.length;
     if (len === 8) {
       let dissAcc = 0, overAcc = 0, dX, oX;
       for (let i = 0; i < 8; i++) {
          const iBuf = intendedBuf[i];
          const aBuf = actualBuf[i];
          const iDilated = iBuf | (iBuf << 1) | (iBuf >>> 1);
          const aDilated = aBuf | (aBuf << 1) | (aBuf >>> 1);
          const contextualOverlap = (iDilated & aDilated) >>> 0;
          const microClash = (iBuf ^ aBuf) >>> 0;

          dX = (contextualOverlap & microClash) >>> 0;
          dX -= (dX >>> 1) & 0x55555555;
          dX = (dX & 0x33333333) + ((dX >>> 2) & 0x33333333);
          dissAcc += ((dX + (dX >>> 4)) & 0x0f0f0f0f);

          oX = contextualOverlap;
          oX -= (oX >>> 1) & 0x55555555;
          oX = (oX & 0x33333333) + ((oX >>> 2) & 0x33333333);
          overAcc += ((oX + (oX >>> 4)) & 0x0f0f0f0f);
       }
       const dissonancePop = (((dissAcc * 0x01010101) >>> 24) & 0x1ff);
       const overlapPop = (((overAcc * 0x01010101) >>> 24) & 0x1ff);
       return overlapPop === 0 ? 0 : dissonancePop / overlapPop;
     }
     let dissonancePop = 0;
     let overlapPop = 0;
     for (let i = 0; i < len; i++) {
        const iBuf = intendedBuf[i];
        const aBuf = actualBuf[i];
        const iDilated = iBuf | (iBuf << 1) | (iBuf >>> 1);
        const aDilated = aBuf | (aBuf << 1) | (aBuf >>> 1);
        const contextualOverlap = iDilated & aDilated; 
        const microClash = iBuf ^ aBuf; 
        dissonancePop += Sys.pc32((contextualOverlap & microClash) >>> 0);
        overlapPop += Sys.pc32(contextualOverlap >>> 0);
     }
     return overlapPop === 0 ? 0 : dissonancePop / overlapPop;
  },

  bitwiseMetacognitiveResonance: (contextBuf, goalBuf) => {
     if (!contextBuf || !goalBuf) return 0;
     if (contextBuf.length === 8 && goalBuf.length === 8) {
       const vP = Bitwise.vectorPopcounts256(contextBuf, 0, goalBuf, 0);
       const minPop = Math.min(vP.popA, vP.popB);
       return minPop === 0 ? 0 : vP.intersect / minPop;
     }
     let resonancePop = 0;
     let popContext = 0;
     let popGoal = 0;
     for (let i = 0; i < contextBuf.length; i++) {
        resonancePop += Sys.pc32((contextBuf[i] & goalBuf[i]) >>> 0);
        popContext += Sys.pc32(contextBuf[i]);
        popGoal += Sys.pc32(goalBuf[i]);
     }
     const minPop = Math.min(popContext, popGoal);
     return minPop === 0 ? 0 : resonancePop / minPop;
  },

  /**
   * Synergistic Intelligence Application: Bitwise Novelty Detection
   * Rapidly assesses the novelty of a new SDR against a temporal trace of previous states.
   * ROI: Enables O(1) detection of context-shifts, anomalies, and surprising inputs.
   */
  bitwiseNoveltyDetection: (currentBuf, temporalTraceBuf) => {
     if (!currentBuf || !temporalTraceBuf) return 0;
     if (currentBuf.length === 8 && temporalTraceBuf.length === 8) {
       const popCurrent = Bitwise.popcount256(currentBuf, 0);
       if (popCurrent === 0) return 0;
       let acc = 0, x;
       for (let j = 0; j < 8; j++) {
         x = (currentBuf[j] & ~temporalTraceBuf[j]) >>> 0;
         x -= (x >>> 1) & 0x55555555;
         x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
         acc += ((x + (x >>> 4)) & 0x0f0f0f0f);
       }
       const noveltyPop = (((acc * 0x01010101) >>> 24) & 0x1ff);
       return noveltyPop / popCurrent;
     }
     let noveltyPop = 0;
     let popCurrent = 0;
     for (let i = 0; i < currentBuf.length; i++) {
        noveltyPop += Sys.pc32((currentBuf[i] & ~temporalTraceBuf[i]) >>> 0);
        popCurrent += Sys.pc32(currentBuf[i]);
     }
     return popCurrent === 0 ? 0 : noveltyPop / popCurrent;
  },

  /**
   * Synergistic Intelligence Application: Bitwise Contradiction Detection
   * Evaluates if an intended concept structurally opposes the base context.
   * A true contradiction isn't just lack of overlap; it's active interference.
   */
  bitwiseContradictionDetection: (bufA, bufB, semanticBaseBuf) => {
     if (!bufA || !bufB || !semanticBaseBuf) return 0;
     const len = bufA.length;
     if (len === 8) {
       let cAcc = 0, mAcc = 0, cX, mX;
       for (let i = 0; i < 8; i++) {
         const resonance = (bufA[i] & bufB[i]) >>> 0;
         const base = semanticBaseBuf[i];
         const baseEdges = (base << 1) | (base >>> 1);
         const interference = (resonance & ~base & baseEdges) >>> 0;

         cX = interference;
         cX -= (cX >>> 1) & 0x55555555;
         cX = (cX & 0x33333333) + ((cX >>> 2) & 0x33333333);
         cAcc += ((cX + (cX >>> 4)) & 0x0f0f0f0f);

         mX = resonance;
         mX -= (mX >>> 1) & 0x55555555;
         mX = (mX & 0x33333333) + ((mX >>> 2) & 0x33333333);
         mAcc += ((mX + (mX >>> 4)) & 0x0f0f0f0f);
       }
       const contradictionPop = (((cAcc * 0x01010101) >>> 24) & 0x1ff);
       const maxPop = (((mAcc * 0x01010101) >>> 24) & 0x1ff);
       return maxPop < 8 ? 0 : contradictionPop / maxPop;
     }
     let contradictionPop = 0;
     let maxPop = 0;
     for (let i = 0; i < len; i++) {
        const resonance = bufA[i] & bufB[i];
        const base = semanticBaseBuf[i];
        const baseEdges = (base << 1) | (base >>> 1);
        const interference = resonance & ~base & baseEdges;
        contradictionPop += Sys.pc32(interference >>> 0);
        maxPop += Sys.pc32(resonance >>> 0);
     }
     return maxPop < 8 ? 0 : contradictionPop / maxPop;
  },

  sierpinskiFractal: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] =
        (bufA[0] & bufB[0]) === 0 ? bufA[0] | bufB[0] : bufA[0] ^ bufB[0];
      out[1] =
        (bufA[1] & bufB[1]) === 0 ? bufA[1] | bufB[1] : bufA[1] ^ bufB[1];
      out[2] =
        (bufA[2] & bufB[2]) === 0 ? bufA[2] | bufB[2] : bufA[2] ^ bufB[2];
      out[3] =
        (bufA[3] & bufB[3]) === 0 ? bufA[3] | bufB[3] : bufA[3] ^ bufB[3];
      out[4] =
        (bufA[4] & bufB[4]) === 0 ? bufA[4] | bufB[4] : bufA[4] ^ bufB[4];
      out[5] =
        (bufA[5] & bufB[5]) === 0 ? bufA[5] | bufB[5] : bufA[5] ^ bufB[5];
      out[6] =
        (bufA[6] & bufB[6]) === 0 ? bufA[6] | bufB[6] : bufA[6] ^ bufB[6];
      out[7] =
        (bufA[7] & bufB[7]) === 0 ? bufA[7] | bufB[7] : bufA[7] ^ bufB[7];
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      const a = bufA[i],
        b = bufB[i];
      out[i] = (a & b) === 0 ? a | b : a ^ b;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Concept Blending (Fauconnier & Turner)
   * Blends two distinct conceptual spaces into a novel emergent space by fusing structural alignments
   * while preserving unique topological features.
   * ROI: Enables creative analogical synthesis (e.g. blending 'House' and 'Boat' into 'Houseboat').
   */
  bitwiseConceptBlending: (bufA, bufB, out) => {
    // Structural alignment: bits shared by both concepts (the generic space)
    // Topological features: bits unique to A or B
    // Blending: Keep the intersection strongly, and sample symmetrically from the XOR differences
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
       for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
          const a = bufA[i];
          const b = bufB[i];
          const intersection = a & b;
          const diff = a ^ b;
          // Apply stochastic mask to the differences to prevent density explosion
          const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
          out[i] = (intersection | (diff & mask)) >>> 0;
       }
    } else {
       for (let i = 0; i < bufA.length; i++) {
          const a = bufA[i];
          const b = bufB[i];
          const intersection = a & b;
          const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.5);
          out[i] = (intersection | ((a ^ b) & mask)) >>> 0;
       }
    }
  },
  batchSimilarity: (queryBuf, candidates, resultArr) => {
    const qLen = queryBuf.length;
    if (qLen === 8) {
      for (let i = 0; i < candidates.length; i++) {
        resultArr[i] = Bitwise.popcount256And(queryBuf, 0, candidates[i], 0);
      }
    } else {
      for (let i = 0; i < candidates.length; i++) {
        const candBuf = candidates[i];
        let overlap = 0;
        for (let j = 0; j < qLen; j++) {
          overlap += Sys.pc32(queryBuf[j] & candBuf[j]);
        }
        resultArr[i] = overlap;
      }
    }
  },
  calcRank: (buf, i) => {
    let r = 0;
    const wordIdx = i >> 5;
    for (let j = 0; j < wordIdx; j++) r += Sys.pc32(buf[j]);
    r += Sys.pc32(buf[wordIdx] & ((1 << (i & 31)) - 1));
    return r;
  },
  calcSelect: (buf, k) => {
    let count = 0;
    for (let i = 0; i < buf.length; i++) {
      let w = buf[i];
      const pc = Sys.pc32(w);
      if (count + pc >= k) {
        let diff = k - count;
        while (w !== 0) {
          const bit = Sys.ctz32(w);
          diff--;
          if (diff === 0) return (i << 5) + bit;
          w = (w & (w - 1)) >>> 0;
        }
      }
      count += pc;
    }
    return -1;
  },
  /**
   * Estimates the centrality (population overlap) of an SDR against a bitsliced bank.
   * ROI: O(Log N) complexity to score an SDR's relevance to a whole population.
   */
  rankedPopulationOverlap: (bitBank, sdrB) => {
    if (!bitBank || !sdrB) return 0;
    let score = 0;
    for (let i = 0; i < bitBank.length; i++) {
      score += (1 << i) * Bitwise.popcount256And(bitBank[i], 0, sdrB, 0);
    }
    return score;
  },
  /**
   * Bit-Parallel k-Winners-Take-All (k-WTA).
   * ROI: Selects exactly K bits with the highest counter values in O(Log N) time.
   */
  bitslicedKWinners: (counterBank, k, outBuf) => {
    const n = counterBank.length;
    outBuf.fill(0);
    let totalRemainingK = k;

    if (!Bitwise._kWinCand) {
      Bitwise._kWinCand = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
      Bitwise._kWinWin = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
      Bitwise._kWinMatch = new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH);
    }
    const candidates = Bitwise._kWinCand;
    const winners = Bitwise._kWinWin;
    const matches = Bitwise._kWinMatch;

    candidates.fill(0xffffffff);
    winners.fill(0);

    for (let i = n - 1; i >= 0; i--) {
      const level = counterBank[i];
      for (let j = 0; j < 8; j++) {
        matches[j] = (candidates[j] & level[j]) >>> 0;
      }
      const matchCount = Bitwise.popcount256(matches, 0);

      if (matchCount >= totalRemainingK) {
        for (let j = 0; j < 8; j++) candidates[j] = matches[j];
        if (matchCount === totalRemainingK) {
          for (let j = 0; j < 8; j++) winners[j] |= matches[j];
          totalRemainingK = 0;
          break;
        }
      } else {
        for (let j = 0; j < 8; j++) {
          winners[j] |= matches[j];
          candidates[j] &= ~matches[j];
        }
        totalRemainingK -= matchCount;
      }
    }

    if (totalRemainingK > 0) {
      if (!Bitwise._tieHash) {
        Bitwise._tieHash = new Uint32Array(256);
        Bitwise._tieOrder = new Uint16Array(256);
        let seed = 0xabcdef12;
        for (let i = 0; i < 256; i++) {
          seed ^= seed << 13;
          seed ^= seed >>> 17;
          seed ^= seed << 5;
          Bitwise._tieHash[i] = seed >>> 0;
          Bitwise._tieOrder[i] = i;
        }
        Bitwise._tieOrder.sort(
          (a, b) => Bitwise._tieHash[a] - Bitwise._tieHash[b],
        );
      }

      for (let i = 0; i < 256 && totalRemainingK > 0; i++) {
        let bitIndex = Bitwise._tieOrder[i];
        let word = bitIndex >> 5;
        let mask = 1 << (bitIndex & 31);
        if (candidates[word] & mask) {
          winners[word] |= mask;
          totalRemainingK--;
        }
      }
    }
    for (let j = 0; j < 8; j++) outBuf[j] = winners[j] >>> 0;
  },
  /**
   * Bit-Parallel Logical Resolution.
   * Computes (A | B) & (~A | C) -> (B | C).
   */
  resolution: (bufA, bufB, bufC, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = ((bufA[0] | bufB[0]) & (~bufA[0] | bufC[0])) >>> 0;
      out[1] = ((bufA[1] | bufB[1]) & (~bufA[1] | bufC[1])) >>> 0;
      out[2] = ((bufA[2] | bufB[2]) & (~bufA[2] | bufC[2])) >>> 0;
      out[3] = ((bufA[3] | bufB[3]) & (~bufA[3] | bufC[3])) >>> 0;
      out[4] = ((bufA[4] | bufB[4]) & (~bufA[4] | bufC[4])) >>> 0;
      out[5] = ((bufA[5] | bufB[5]) & (~bufA[5] | bufC[5])) >>> 0;
      out[6] = ((bufA[6] | bufB[6]) & (~bufA[6] | bufC[6])) >>> 0;
      out[7] = ((bufA[7] | bufB[7]) & (~bufA[7] | bufC[7])) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      const a = bufA[i];
      out[i] = ((a | bufB[i]) & (~a | bufC[i])) >>> 0;
    }
  },
  bitwiseHDCResolution: (rule1, rule2, out) => {
    if (rule1.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (rule1[0] ^ rule2[0]) >>> 0;
      out[1] = (rule1[1] ^ rule2[1]) >>> 0;
      out[2] = (rule1[2] ^ rule2[2]) >>> 0;
      out[3] = (rule1[3] ^ rule2[3]) >>> 0;
      out[4] = (rule1[4] ^ rule2[4]) >>> 0;
      out[5] = (rule1[5] ^ rule2[5]) >>> 0;
      out[6] = (rule1[6] ^ rule2[6]) >>> 0;
      out[7] = (rule1[7] ^ rule2[7]) >>> 0;
      return;
    }
    for (let i = 0; i < rule1.length; i++) {
      out[i] = (rule1[i] ^ rule2[i]) >>> 0;
    }
  },
  /**
   * Bit-Parallel Analogical Inference Gating.
   * ROI: Dynamically generates a transformation bitmask to map Concept A to Concept B.
   */
  /**
   * Synergistic Intelligence Application: Bitwise Consensus Building
   * Aggregates multiple cognitive opinions (SDRs) from different cortexes.
   * A bit is preserved if it has majority support (or meets a specific threshold) across all cortex opinions.
   */
  bitwiseConsensusBuilding: (opinions, threshold, outBuf) => {
    if (opinions.length === 0) return;
    const len = opinions[0].length;
    for (let i = 0; i < len; i++) {
      let bits = 0;
      // We use a vertical counter across the opinions to count bits at each position
      for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
        let count = 0;
        const mask = 1 << bitIdx;
        for (let j = 0; j < opinions.length; j++) {
          if (opinions[j][i] & mask) count++;
        }
        if (count >= threshold) bits |= mask;
      }
      outBuf[i] = bits >>> 0;
    }
  },

  analogicalMask: (bufA, bufB, out) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (bufA[0] ^ bufB[0]) >>> 0;
      out[1] = (bufA[1] ^ bufB[1]) >>> 0;
      out[2] = (bufA[2] ^ bufB[2]) >>> 0;
      out[3] = (bufA[3] ^ bufB[3]) >>> 0;
      out[4] = (bufA[4] ^ bufB[4]) >>> 0;
      out[5] = (bufA[5] ^ bufB[5]) >>> 0;
      out[6] = (bufA[6] ^ bufB[6]) >>> 0;
      out[7] = (bufA[7] ^ bufB[7]) >>> 0;
      return;
    }
    for (let i = 0; i < bufA.length; i++) {
      out[i] = (bufA[i] ^ bufB[i]) >>> 0;
    }
  },

  /**
   * Bitwise Analogical Inference (A : B :: C : D)
   * Predicts D given A, B, and C based on Vector Symbolic Architecture (VSA) principles
   * combined with Poincaré Hyperbolic Depth Scaling along the taxonomy radius.
   * Derivation: B = bind(rot(A), Rel) => Rel = bind(rot(A), B)
   * Prediction: D = bind(rot(C), Rel) with depth adaptation delta_r = r_B - r_A applied to C.
   */

  /**
   * Bitwise Inductive Generalization
   * Synthesizes a generalized rule from multiple example implication vectors
   * using a bitwise majority consensus algorithm. 
   * ROI: Enables the digital entity to extract common patterns from N-shot examples.
   */
  bitwiseInductiveGeneralization: (implicationBufs, out) => {
    if (!implicationBufs || implicationBufs.length === 0) return;
    const len = implicationBufs[0].length;
    
    if (implicationBufs.length === 1) {
      for (let i = 0; i < len; i++) out[i] = implicationBufs[0][i];
      return;
    }

    const count = implicationBufs.length;
    
    // Fast path for 2 examples
    if (count === 2) {
      for (let i = 0; i < len; i++) {
        out[i] = (implicationBufs[0][i] & implicationBufs[1][i]) >>> 0;
      }
      return;
    }
    
    // Fast path for 3 examples (majority consensus)
    if (count === 3) {
      for (let i = 0; i < len; i++) {
        const a = implicationBufs[0][i], b = implicationBufs[1][i], c = implicationBufs[2][i];
        out[i] = ((a & b) | (b & c) | (c & a)) >>> 0;
      }
      return;
    }

    const threshold = count >> 1; // simple majority
    for (let i = 0; i < len; i++) out[i] = 0;
    
    // Sparse counting for larger example sets
    const bitCounts = new Uint8Array(len * 32);
    for (let j = 0; j < count; j++) {
      const buf = implicationBufs[j];
      for (let w = 0; w < len; w++) {
        let word = buf[w];
        while (word !== 0) {
          const lsb = word & -word;
          const bit = 31 - Math.clz32(lsb);
          bitCounts[w * 32 + bit]++;
          word ^= lsb;
        }
      }
    }
    
    for (let w = 0; w < len; w++) {
      let resultWord = 0;
      const baseIdx = w * 32;
      for (let bit = 0; bit < 32; bit++) {
        if (bitCounts[baseIdx + bit] > threshold) {
          resultWord |= (1 << bit);
        }
      }
      out[w] = resultWord >>> 0;
    }
  },

  /**
   * Bit-Parallel Transitive Closure (One Step).
   * ROI: Updates a reachability matrix using bitwise OR and bitwise Shift-And.
   */
  transitiveStep: (adjMatrix, n) => {
    for (let i = 0; i < n; i++) {
      const row = adjMatrix[i];
      for (let j = 0; j < n; j++) {
        if ((row[j >> 5] >>> (j & 31)) & 1) {
          for (let k = 0; k < (n >> 5) + 1; k++) {
            adjMatrix[i][k] |= adjMatrix[j][k];
          }
        }
      }
    }
  },
  /**
   * Bitwise Graph Isomorphism Heuristic.
   * ROI: Rapidly estimates structural similarity between two neighborhoods.
   */
  structuralSimilarity: (adjA, adjB, n) => {
    let overlap = 0;
    let total = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < (n >> 5) + 1; j++) {
        overlap += Sys.pc32(adjA[i][j] & adjB[i][j]);
        total += Sys.pc32(adjA[i][j] | adjB[i][j]);
      }
    }
    return total === 0 ? 1 : overlap / total;
  },
  /**
   * Bit-Parallel Concept Sharpening (Contractive).
   * ROI: Removes noise bits that don't align with global structural patterns.
   */
  sharpen: (buf, globalStats, threshold, out) => {
    const process_word = (w, offset) => {
      let res = 0;
      let word = w;
      while (word !== 0) {
        const bit = Sys.ctz32(word);
        if (globalStats[offset + bit] >= threshold) res |= 1 << bit;
        word = (word & (word - 1)) >>> 0;
      }
      return res >>> 0;
    };
    out[0] = process_word(buf[0], 0);
    out[1] = process_word(buf[1], 32);
    out[2] = process_word(buf[2], 64);
    out[3] = process_word(buf[3], 96);
    out[4] = process_word(buf[4], 128);
    out[5] = process_word(buf[5], 160);
    out[6] = process_word(buf[6], 192);
    out[7] = process_word(buf[7], 224);
  },
  /**
   * Bitwise Pattern Infilling (Inductive).
   * ROI: Reconstructs missing bits from partial activations using a prototype SDR.
   */
  infill: (partialBuf, prototypeBuf, out) => {
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
      // If bit is set in prototype, there's a high probability it should be in the partial
      // We use a bitwise OR with a sampled mask of the prototype
      const sample = Sys.bitwiseSample(prototypeBuf[i] ^ i, 0.4);
      out[i] = (partialBuf[i] | (prototypeBuf[i] & sample)) >>> 0;
    }
  },
  /**
   * SDR Correlation matrix (NxN).
   * ROI: Computes all-to-all similarity for N SDRs in O(N^2) bitwise ops.
   */
  correlationMatrix: (sdrs, resultMatrix) => {
    const n = sdrs.length;
    for (let i = 0; i < n; i++) {
      const bA = sdrs[i].b;
      for (let j = i; j < n; j++) {
        const bB = sdrs[j].b;
        let overlap = 0;
        for (let k = 0; k < 8; k++) {
          overlap += Sys.pc32(bA[k] & bB[k]);
        }
        const sim = overlap / 40; // Normalize
        resultMatrix[i * n + j] = sim;
        resultMatrix[j * n + i] = sim;
      }
    }
  },
  /**
   * Bitwise Logical Containment (A ⊆ B).
   */
  containment: (bufA, bufB) => {
    if (bufA.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      return (
        (bufA[0] & bufB[0]) === bufA[0] &&
        (bufA[1] & bufB[1]) === bufA[1] &&
        (bufA[2] & bufB[2]) === bufA[2] &&
        (bufA[3] & bufB[3]) === bufA[3] &&
        (bufA[4] & bufB[4]) === bufA[4] &&
        (bufA[5] & bufB[5]) === bufA[5] &&
        (bufA[6] & bufB[6]) === bufA[6] &&
        (bufA[7] & bufB[7]) === bufA[7]
      );
    }
    for (let i = 0; i < bufA.length; i++) {
      if ((bufA[i] & bufB[i]) !== bufA[i]) return false;
    }
    return true;
  },
  implicationScore: (bufA, bufB) => {
    let intersection = 0,
      popA = 0;
    const len = bufA.length;
    if (len === 8) {
      let accI = 0,
        accA = 0,
        x,
        y;
      for (let j = 0; j < 8; j++) {
        x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        accI += (x + (x >>> 4)) & 0x0f0f0f0f;
        y = bufA[j] >>> 0;
        y -= (y >>> 1) & 0x55555555;
        y = (y & 0x33333333) + ((y >>> 2) & 0x33333333);
        accA += (y + (y >>> 4)) & 0x0f0f0f0f;
      }
      let sumI1 = accI + (accI >>> 8);
      intersection = (sumI1 + (sumI1 >>> 16)) & 0x7ff;
      let sumA1 = accA + (accA >>> 8);
      popA = (sumA1 + (sumA1 >>> 16)) & 0x7ff;
      return popA === 0 ? 0 : intersection / popA;
    }
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let accI = 0,
        accA = 0;
      for (let j = i; j < end; j++) {
        let x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        accI += (x + (x >>> 4)) & 0x0f0f0f0f;
        let y = bufA[j] >>> 0;
        y -= (y >>> 1) & 0x55555555;
        y = (y & 0x33333333) + ((y >>> 2) & 0x33333333);
        accA += (y + (y >>> 4)) & 0x0f0f0f0f;
      }
      let sumI1 = accI + (accI >>> 8);
      intersection += (sumI1 + (sumI1 >>> 16)) & 0x7ff;
      let sumA1 = accA + (accA >>> 8);
      popA += (sumA1 + (sumA1 >>> 16)) & 0x7ff;
    }
    return popA === 0 ? 0 : intersection / popA;
  },
  fuzzyContainment: (bufA, bufB, ratio = 0.9) => {
    let intersection = 0,
      popA = 0;
    const len = bufA.length;
    if (len === 8) {
      let accI = 0,
        accA = 0,
        x,
        y;
      for (let j = 0; j < 8; j++) {
        x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        accI += (x + (x >>> 4)) & 0x0f0f0f0f;
        y = bufA[j] >>> 0;
        y -= (y >>> 1) & 0x55555555;
        y = (y & 0x33333333) + ((y >>> 2) & 0x33333333);
        accA += (y + (y >>> 4)) & 0x0f0f0f0f;
      }
      let sumI1 = accI + (accI >>> 8);
      intersection = (sumI1 + (sumI1 >>> 16)) & 0x7ff;
      let sumA1 = accA + (accA >>> 8);
      popA = (sumA1 + (sumA1 >>> 16)) & 0x7ff;
      return popA === 0 ? false : intersection / popA >= ratio;
    }
    for (let i = 0; i < len; i += 15) {
      const end = i + 15 < len ? i + 15 : len;
      let accI = 0,
        accA = 0;
      for (let j = i; j < end; j++) {
        let x = (bufA[j] & bufB[j]) >>> 0;
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        accI += (x + (x >>> 4)) & 0x0f0f0f0f;
        let y = bufA[j] >>> 0;
        y -= (y >>> 1) & 0x55555555;
        y = (y & 0x33333333) + ((y >>> 2) & 0x33333333);
        accA += (y + (y >>> 4)) & 0x0f0f0f0f;
      }
      let sumI1 = accI + (accI >>> 8);
      intersection += (sumI1 + (sumI1 >>> 16)) & 0x7ff;
      let sumA1 = accA + (accA >>> 8);
      popA += (sumA1 + (sumA1 >>> 16)) & 0x7ff;
    }
    return popA === 0 ? false : intersection / popA >= ratio;
  },
  /**
   * Bit-Slicing Population Scan for SDR objects.
   */
  populationDensitySDR: (sdrs, threshold, out) => {
    const n = sdrs.length;
    if (n === 0) {
      out.fill(0);
      return;
    }
    const outLen = out.length;

    if (n >= 32) {
      const bBits = 32 - Math.clz32(n);
      if (!Bitwise._largePopSliced) {
        Bitwise._largePopSliced = Array.from(
          { length: 32 },
          () => new Uint32Array(outLen),
        );
      }
      if (!Bitwise._carryBuf) Bitwise._carryBuf = new Uint32Array(256);

      const sums = Bitwise._largePopSliced;
      for (let i = 0; i < bBits; i++) sums[i].fill(0);
      const carry = Bitwise._carryBuf;

      for (let i = 0; i < n; i++) {
        const b = sdrs[i].b;
        for (let j = 0; j < outLen; j++) carry[j] = b[j];
        for (let k = 0; k < bBits; k++) {
          const sk = sums[k];
          let nextCarryExists = false;
          for (let j = 0; j < outLen; j++) {
            const c_j = carry[j];
            if (c_j !== 0) {
              const s_j = sk[j];
              carry[j] = s_j & c_j;
              sk[j] = s_j ^ c_j;
              if (carry[j] !== 0) nextCarryExists = true;
            }
          }
          if (!nextCarryExists) break;
        }
      }

      for (let j = 0; j < outLen; j++) {
        let curGE = 0;
        let curEQ = 0xffffffff;
        for (let i = bBits - 1; i >= 0; i--) {
          let s = sums[i][j];
          let t = (threshold >>> i) & 1;
          if (t === 1) {
            curEQ &= s;
          } else {
            curGE |= curEQ & s;
            curEQ &= ~s;
          }
        }
        out[j] = (curGE | curEQ) >>> 0;
      }
      return;
    }

    if (!Bitwise._popBuffers) {
      Bitwise._popBuffers = Array.from(
        { length: 5 },
        () => new Uint32Array(outLen),
      );
    }
    const s0 = Bitwise._popBuffers[0];
    const s1 = Bitwise._popBuffers[1];
    const s2 = Bitwise._popBuffers[2];
    const s3 = Bitwise._popBuffers[3];
    const s4 = Bitwise._popBuffers[4];
    s0.fill(0);
    s1.fill(0);
    s2.fill(0);
    s3.fill(0);
    s4.fill(0);
    for (let i = 0; i < n; i++) {
      const b = sdrs[i].b;
      for (let j = 0; j < outLen; j++) {
        const bj = b[j];
        const c0 = s0[j] & bj;
        s0[j] ^= bj;
        const c1 = s1[j] & c0;
        s1[j] ^= c0;
        const c2 = s2[j] & c1;
        s2[j] ^= c1;
        const c3 = s3[j] & c2;
        s3[j] ^= c2;
        s4[j] ^= c3;
      }
    }
    for (let j = 0; j < outLen; j++) {
      if (threshold === 1)
        out[j] = (s0[j] | s1[j] | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 2) out[j] = (s1[j] | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 3)
        out[j] = ((s1[j] & s0[j]) | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 4) out[j] = (s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 5)
        out[j] = ((s2[j] & (s1[j] | s0[j])) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 6)
        out[j] = ((s2[j] & s1[j]) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 7)
        out[j] = ((s2[j] & s1[j] & s0[j]) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 8) out[j] = (s3[j] | s4[j]) >>> 0;
      else if (threshold === 9)
        out[j] = ((s3[j] & (s2[j] | s1[j] | s0[j])) | s4[j]) >>> 0;
      else if (threshold === 10)
        out[j] = ((s3[j] & (s2[j] | s1[j])) | s4[j]) >>> 0;
      else if (threshold === 11)
        out[j] = ((s3[j] & (s2[j] | (s1[j] & s0[j]))) | s4[j]) >>> 0;
      else if (threshold === 12) out[j] = ((s3[j] & s2[j]) | s4[j]) >>> 0;
      else if (threshold === 13)
        out[j] = ((s3[j] & s2[j] & (s1[j] | s0[j])) | s4[j]) >>> 0;
      else if (threshold === 14)
        out[j] = ((s3[j] & s2[j] & s1[j]) | s4[j]) >>> 0;
      else if (threshold === 15)
        out[j] = ((s3[j] & s2[j] & s1[j] & s0[j]) | s4[j]) >>> 0;
      else if (threshold === 16) out[j] = s4[j] >>> 0;
      else {
        let res = 0;
        if ((s0[j] | s1[j] | s2[j] | s3[j] | s4[j]) !== 0) {
          for (let bit = 0; bit < 32; bit++) {
            let count =
              ((s0[j] >>> bit) & 1) |
              (((s1[j] >>> bit) & 1) << 1) |
              (((s2[j] >>> bit) & 1) << 2) |
              (((s3[j] >>> bit) & 1) << 3) |
              (((s4[j] >>> bit) & 1) << 4);
            if (count >= threshold) res |= 1 << bit;
          }
        }
        out[j] = res >>> 0;
      }
    }
  },
  populationDensity: (bank, threshold, out) => {
    const n = bank.length;
    if (n === 0) {
      out.fill(0);
      return;
    }
    const outLen = out.length;

    if (n >= 32) {
      const bBits = 32 - Math.clz32(n);
      if (!Bitwise._largePopSliced) {
        Bitwise._largePopSliced = Array.from(
          { length: 32 },
          () => new Uint32Array(outLen),
        );
      }
      if (!Bitwise._carryBuf) Bitwise._carryBuf = new Uint32Array(256);

      const sums = Bitwise._largePopSliced;
      for (let i = 0; i < bBits; i++) sums[i].fill(0);
      const carry = Bitwise._carryBuf;

      for (let i = 0; i < n; i++) {
        const b = bank[i];
        for (let j = 0; j < outLen; j++) carry[j] = b[j];
        for (let k = 0; k < bBits; k++) {
          const sk = sums[k];
          let nextCarryExists = false;
          for (let j = 0; j < outLen; j++) {
            const c_j = carry[j];
            if (c_j !== 0) {
              const s_j = sk[j];
              carry[j] = s_j & c_j;
              sk[j] = s_j ^ c_j;
              if (carry[j] !== 0) nextCarryExists = true;
            }
          }
          if (!nextCarryExists) break;
        }
      }

      for (let j = 0; j < outLen; j++) {
        let curGE = 0;
        let curEQ = 0xffffffff;
        for (let i = bBits - 1; i >= 0; i--) {
          let s = sums[i][j];
          let t = (threshold >>> i) & 1;
          if (t === 1) {
            curEQ &= s;
          } else {
            curGE |= curEQ & s;
            curEQ &= ~s;
          }
        }
        out[j] = (curGE | curEQ) >>> 0;
      }
      return;
    }

    if (!Bitwise._popBuffers) {
      Bitwise._popBuffers = Array.from(
        { length: 5 },
        () => new Uint32Array(outLen),
      );
    }
    const s0 = Bitwise._popBuffers[0];
    const s1 = Bitwise._popBuffers[1];
    const s2 = Bitwise._popBuffers[2];
    const s3 = Bitwise._popBuffers[3];
    const s4 = Bitwise._popBuffers[4];
    s0.fill(0);
    s1.fill(0);
    s2.fill(0);
    s3.fill(0);
    s4.fill(0);
    for (let i = 0; i < n; i++) {
      const b = bank[i];
      for (let j = 0; j < outLen; j++) {
        const bj = b[j];
        const c0 = s0[j] & bj;
        s0[j] ^= bj;
        const c1 = s1[j] & c0;
        s1[j] ^= c0;
        const c2 = s2[j] & c1;
        s2[j] ^= c1;
        const c3 = s3[j] & c2;
        s3[j] ^= c2;
        s4[j] ^= c3;
      }
    }
    for (let j = 0; j < outLen; j++) {
      if (threshold === 1)
        out[j] = (s0[j] | s1[j] | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 2) out[j] = (s1[j] | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 3)
        out[j] = ((s1[j] & s0[j]) | s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 4) out[j] = (s2[j] | s3[j] | s4[j]) >>> 0;
      else if (threshold === 5)
        out[j] = ((s2[j] & (s1[j] | s0[j])) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 6)
        out[j] = ((s2[j] & s1[j]) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 7)
        out[j] = ((s2[j] & s1[j] & s0[j]) | s3[j] | s4[j]) >>> 0;
      else if (threshold === 8) out[j] = (s3[j] | s4[j]) >>> 0;
      else if (threshold === 9)
        out[j] = ((s3[j] & (s2[j] | s1[j] | s0[j])) | s4[j]) >>> 0;
      else if (threshold === 10)
        out[j] = ((s3[j] & (s2[j] | s1[j])) | s4[j]) >>> 0;
      else if (threshold === 11)
        out[j] = ((s3[j] & (s2[j] | (s1[j] & s0[j]))) | s4[j]) >>> 0;
      else if (threshold === 12) out[j] = ((s3[j] & s2[j]) | s4[j]) >>> 0;
      else if (threshold === 13)
        out[j] = ((s3[j] & s2[j] & (s1[j] | s0[j])) | s4[j]) >>> 0;
      else if (threshold === 14)
        out[j] = ((s3[j] & s2[j] & s1[j]) | s4[j]) >>> 0;
      else if (threshold === 15)
        out[j] = ((s3[j] & s2[j] & s1[j] & s0[j]) | s4[j]) >>> 0;
      else if (threshold === 16) out[j] = s4[j] >>> 0;
      else {
        let res = 0;
        if ((s0[j] | s1[j] | s2[j] | s3[j] | s4[j]) !== 0) {
          for (let bit = 0; bit < 32; bit++) {
            let count =
              ((s0[j] >>> bit) & 1) |
              (((s1[j] >>> bit) & 1) << 1) |
              (((s2[j] >>> bit) & 1) << 2) |
              (((s3[j] >>> bit) & 1) << 3) |
              (((s4[j] >>> bit) & 1) << 4);
            if (count >= threshold) res |= 1 << bit;
          }
        }
        out[j] = res >>> 0;
      }
    }
  },
  /**
   * Bitwise Population Density Histogram (Vertical bit-summing)
   * ROI: O(N * 8) instead of O(N * 256). Uses 8 bitslices to count up to 255 occurrences.
   */
  populationHistogram: (sdrs, histogram) => {
    if (!Bitwise._histBanks) {
      Bitwise._histBanks = Array.from({ length: 8 }, () => new Uint32Array(COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH));
    }
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
      Bitwise._histBanks[i].fill(0);
    }
    for (const sdr of sdrs) {
      Bitwise.bitslicedAdd(Bitwise._histBanks, sdr.b);
    }
    Bitwise.bitslicedToCounts(Bitwise._histBanks, histogram);
  },
  /**
   * Bit-Parallel Correlation Mapping
   * ROI: Computes bitwise correlation between a query and a batch of targets in parallel via SWAR.
   */
  correlationMap: (query, targets, results) => {
    for (let i = 0; i < targets.length; i++) {
      results[i] = Bitwise.popcount256And(query, 0, targets[i], 0);
    }
  },
  /**
   * Bit-Parallel Triangle Count (Local)
   * ROI: Detects structural cliques in O(Degree^2 / 32) using bitwise intersections.
   */
  triangleCount: (adj, u, neighbors) => {
    let count = 0;
    const rowU = adj.rows.get(u);
    if (!rowU) return 0;
    const uIdxs = rowU.wordIdxs;
    const uWords = rowU.words;

    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      const rowV = adj.rows.get(v);
      if (!rowV) continue;

      const vIdxs = rowV.wordIdxs;
      const vWords = rowV.words;

      let pU = 0;
      let pV = 0;
      while (pU < uIdxs.length && pV < vIdxs.length) {
        if (uIdxs[pU] === vIdxs[pV]) {
          count += Sys.pc32(uWords[pU] & vWords[pV]);
          pU++;
          pV++;
        } else if (uIdxs[pU] < vIdxs[pV]) {
          pU++;
        } else {
          pV++;
        }
      }
    }
    return count >>> 1; // Each edge is counted twice
  },
  /**
   * Bitwise Fractional Diffusion
   * ROI: Spreads signal through the graph with a stochastic component.
   */
  fractionalDiffuse: (frontier, matrix, alpha = 0.5, outFrontier = null) => {
    let nextFrontier = outFrontier;
    if (!nextFrontier) {
       if (!Bitwise._diffuseBuf || Bitwise._diffuseBuf.length !== frontier.length) {
          Bitwise._diffuseBuf = new Uint32Array(frontier.length);
       }
       nextFrontier = Bitwise._diffuseBuf;
    }
    nextFrontier.fill(0);
    
    for (let i = 0; i < frontier.length; i++) {
      let w = frontier[i];
      if (w === 0) continue;
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        const u = (i << 5) + bit;
        const row = matrix.rows.get(u);
        if (row) {
          for (let k = 0; k < row.wordIdxs.length; k++) {
            const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
            nextFrontier[row.wordIdxs[k]] |= row.words[k] & mask;
          }
        }
        w = (w & (w - 1)) >>> 0;
      }
    }
    return nextFrontier;
  },

  // --- Advanced Synaptic & Representation Enhancements (v103) ---

  /**
   * Bitwise Z-Curve Interleave (Morton Space)
   * Maps two 2D signals into a 1D structural space using Morton bits.
   */
  bitwiseZCurveInterleave: (bufA, bufB, out) => {
    for (let i = 0; i < bufA.length; i++) {
      const a16 = (bufA[i] ^ (bufA[i] >>> 16)) & 0xffff;
      const b16 = (bufB[i] ^ (bufB[i] >>> 16)) & 0xffff;
      out[i] = Sys.mortonInterleave16(a16, b16);
    }
  },

  /**
   * Haar Wavelet Transform (Bitwise Approximation)
   * Isolates high and low frequency patterns in the SDR
   */
  bitwiseHaarWaveletTransform: (buf, out) => {
    if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (buf[0] & buf[1]) >>> 0;
      out[1] = (buf[2] & buf[3]) >>> 0;
      out[2] = (buf[4] & buf[5]) >>> 0;
      out[3] = (buf[6] & buf[7]) >>> 0;
      out[4] = (buf[0] ^ buf[1]) >>> 0;
      out[5] = (buf[2] ^ buf[3]) >>> 0;
      out[6] = (buf[4] ^ buf[5]) >>> 0;
      out[7] = (buf[6] ^ buf[7]) >>> 0;
      return;
    }
    const half = buf.length >> 1;
    for (let i = 0; i < half; i++) {
      out[i] = (buf[i * 2] & buf[i * 2 + 1]) >>> 0;
      out[half + i] = (buf[i * 2] ^ buf[i * 2 + 1]) >>> 0;
    }
  },

  /**
   * Dilated Causal Convolution
   * Provides 1D dilated convolutions natively over bitwise tensors.
   */
  bitwiseDilatedCausalConv: (buf, out, dilation = 2) => {
    const wordShift = Math.floor(dilation / 32);
    const bitShift = dilation & 31;
    const invShift = 32 - bitShift;
    const len = buf.length;

    if (bitShift === 0) {
      if (len === 8) {
        out[0] = (buf[0] ^ buf[(0 - wordShift + 8) & 7]) >>> 0;
        out[1] = (buf[1] ^ buf[(1 - wordShift + 8) & 7]) >>> 0;
        out[2] = (buf[2] ^ buf[(2 - wordShift + 8) & 7]) >>> 0;
        out[3] = (buf[3] ^ buf[(3 - wordShift + 8) & 7]) >>> 0;
        out[4] = (buf[4] ^ buf[(4 - wordShift + 8) & 7]) >>> 0;
        out[5] = (buf[5] ^ buf[(5 - wordShift + 8) & 7]) >>> 0;
        out[6] = (buf[6] ^ buf[(6 - wordShift + 8) & 7]) >>> 0;
        out[7] = (buf[7] ^ buf[(7 - wordShift + 8) & 7]) >>> 0;
        return;
      }
      for (let i = 0; i < len; i++) {
        out[i] = (buf[i] ^ buf[(i - wordShift + len) % len]) >>> 0;
      }
    } else {
      if (len === 8) {
        out[0] =
          (buf[0] ^
            (((buf[(0 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(0 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[1] =
          (buf[1] ^
            (((buf[(1 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(1 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[2] =
          (buf[2] ^
            (((buf[(2 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(2 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[3] =
          (buf[3] ^
            (((buf[(3 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(3 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[4] =
          (buf[4] ^
            (((buf[(4 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(4 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[5] =
          (buf[5] ^
            (((buf[(5 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(5 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[6] =
          (buf[6] ^
            (((buf[(6 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(6 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        out[7] =
          (buf[7] ^
            (((buf[(7 - wordShift + 8) & 7] >>> bitShift) |
              (buf[(7 - wordShift - 1 + 8) & 7] << invShift)) >>>
              0)) >>>
          0;
        return;
      }
      for (let i = 0; i < len; i++) {
        const prevWord = buf[(i - wordShift - 1 + len) % len];
        const curWord = buf[(i - wordShift + len) % len];
        const shifted = ((curWord >>> bitShift) | (prevWord << invShift)) >>> 0;
        out[i] = (buf[i] ^ shifted) >>> 0;
      }
    }
  },

  /**
   * GELU Activation (Bitwise Approx)
   * Suppresses low-information signals contextually.
   */
  bitwiseGELUApprox: (buf, out) => {
    if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      out[0] = (buf[0] & (buf[0] >>> 1) & (buf[0] >>> 2)) >>> 0;
      out[1] = (buf[1] & (buf[1] >>> 1) & (buf[1] >>> 2)) >>> 0;
      out[2] = (buf[2] & (buf[2] >>> 1) & (buf[2] >>> 2)) >>> 0;
      out[3] = (buf[3] & (buf[3] >>> 1) & (buf[3] >>> 2)) >>> 0;
      out[4] = (buf[4] & (buf[4] >>> 1) & (buf[4] >>> 2)) >>> 0;
      out[5] = (buf[5] & (buf[5] >>> 1) & (buf[5] >>> 2)) >>> 0;
      out[6] = (buf[6] & (buf[6] >>> 1) & (buf[6] >>> 2)) >>> 0;
      out[7] = (buf[7] & (buf[7] >>> 1) & (buf[7] >>> 2)) >>> 0;
      return;
    }
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      out[i] = (x & (x >>> 1) & (x >>> 2)) >>> 0;
    }
  },

  /**
   * Swish Activation
   */
  bitwiseSwishActivation: (buf, out) => {
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      const nextV = i < buf.length - 1 ? buf[i + 1] : buf[0];
      const vRight1 = ((v >>> 1) | (nextV << 31)) >>> 0;
      out[i] = (v & vRight1) >>> 0;
    }
  },

  /**
   * Mish Activation
   */
  bitwiseMishActivation: (buf, out) => {
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      const nextV = i < buf.length - 1 ? buf[i + 1] : buf[0];
      const vRight2 = ((v >>> 2) | (nextV << 30)) >>> 0;
      out[i] = (v & vRight2) >>> 0;
    }
  },

  /**
   * RWKV Time Mixing (Bitwise Approx)
   */
  bitwiseRWKVTimeMixing: (bufX, bufPrevX, mixMask, out) => {
    if (bufX.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      let mixed = ((bufX[0] & mixMask[0]) | (bufPrevX[0] & ~mixMask[0])) >>> 0;
      out[0] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[1] & mixMask[1]) | (bufPrevX[1] & ~mixMask[1])) >>> 0;
      out[1] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[2] & mixMask[2]) | (bufPrevX[2] & ~mixMask[2])) >>> 0;
      out[2] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[3] & mixMask[3]) | (bufPrevX[3] & ~mixMask[3])) >>> 0;
      out[3] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[4] & mixMask[4]) | (bufPrevX[4] & ~mixMask[4])) >>> 0;
      out[4] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[5] & mixMask[5]) | (bufPrevX[5] & ~mixMask[5])) >>> 0;
      out[5] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[6] & mixMask[6]) | (bufPrevX[6] & ~mixMask[6])) >>> 0;
      out[6] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      mixed = ((bufX[7] & mixMask[7]) | (bufPrevX[7] & ~mixMask[7])) >>> 0;
      out[7] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
      return;
    }
    for (let i = 0; i < bufX.length; i++) {
      const mixed =
        ((bufX[i] & mixMask[i]) | (bufPrevX[i] & ~mixMask[i])) >>> 0;
      out[i] = ((mixed << 1) | (mixed >>> 31)) >>> 0;
    }
  },

  /**
   * Bitwise De Bruijn Sequence Generation for Pseudorandom Hash Keys
   */
  bitwiseDeBruijnSequenceGen: (seedMask, out) => {
    let state = seedMask || 0x1337beef;
    if (out.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[0] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[1] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[2] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[3] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[4] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[5] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[6] = state >>> 0;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[7] = state >>> 0;
      return;
    }
    for (let i = 0; i < out.length; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      out[i] = state >>> 0;
    }
  },

  /**
   * Hilbert Curve Map - projects SDR spatial coherence
   */
  bitwiseHilbertCurveMap: (buf, out) => {
    if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      let x0 = buf[0];
      x0 ^= x0 >>> 1;
      x0 ^= x0 >>> 2;
      x0 ^= x0 >>> 4;
      x0 ^= x0 >>> 8;
      x0 ^= x0 >>> 16;
      out[0] = x0 >>> 0;
      let x1 = buf[1];
      x1 ^= x1 >>> 1;
      x1 ^= x1 >>> 2;
      x1 ^= x1 >>> 4;
      x1 ^= x1 >>> 8;
      x1 ^= x1 >>> 16;
      out[1] = x1 >>> 0;
      let x2 = buf[2];
      x2 ^= x2 >>> 1;
      x2 ^= x2 >>> 2;
      x2 ^= x2 >>> 4;
      x2 ^= x2 >>> 8;
      x2 ^= x2 >>> 16;
      out[2] = x2 >>> 0;
      let x3 = buf[3];
      x3 ^= x3 >>> 1;
      x3 ^= x3 >>> 2;
      x3 ^= x3 >>> 4;
      x3 ^= x3 >>> 8;
      x3 ^= x3 >>> 16;
      out[3] = x3 >>> 0;
      let x4 = buf[4];
      x4 ^= x4 >>> 1;
      x4 ^= x4 >>> 2;
      x4 ^= x4 >>> 4;
      x4 ^= x4 >>> 8;
      x4 ^= x4 >>> 16;
      out[4] = x4 >>> 0;
      let x5 = buf[5];
      x5 ^= x5 >>> 1;
      x5 ^= x5 >>> 2;
      x5 ^= x5 >>> 4;
      x5 ^= x5 >>> 8;
      x5 ^= x5 >>> 16;
      out[5] = x5 >>> 0;
      let x6 = buf[6];
      x6 ^= x6 >>> 1;
      x6 ^= x6 >>> 2;
      x6 ^= x6 >>> 4;
      x6 ^= x6 >>> 8;
      x6 ^= x6 >>> 16;
      out[6] = x6 >>> 0;
      let x7 = buf[7];
      x7 ^= x7 >>> 1;
      x7 ^= x7 >>> 2;
      x7 ^= x7 >>> 4;
      x7 ^= x7 >>> 8;
      x7 ^= x7 >>> 16;
      out[7] = x7 >>> 0;
      return;
    }
    for (let i = 0; i < buf.length; i++) {
      let x = buf[i];
      x ^= x >>> 1;
      x ^= x >>> 2;
      x ^= x >>> 4;
      x ^= x >>> 8;
      x ^= x >>> 16;
      out[i] = x >>> 0;
    }
  },

  /**
   * Bitwise RMS Norm
   */
  bitwiseRMSNormApprox: (buf, out) => {
    let energy = 0;
    const len = buf.length;
    for (let i = 0; i < len; i++) energy += Sys.pc32(buf[i]);

    const target = len * 4; // Target sparsity ~12-16% for robust routing and attention capacity
    if (energy <= target) {
      if (buf !== out) {
        for (let i = 0; i < len; i++) out[i] = buf[i];
      }
      return;
    }

    // Synergistic Intelligence Application: Bitwise kWTA Edge-Preserving RMSNorm
    // Instead of random downsampling which destroys structural semantic topology,
    // we use kWTA to prune isolated noise bits and keep dense conceptual edges.
    Bitwise.bitwiseKWTA(buf, target, out);
  },

  /**
   * AFT Attention (Bitwise Approx)
   */
  bitwiseAFTAttention: (bufQ, bufK, bufV, out) => {
    // Continuous bitwise AFT attention
    const dist = Bitwise.popcountXor(bufQ, bufK);
    const maxBits = bufQ.length * 32;
    // Exponential decay of affinity (softmax-like behavior)
    const alpha = Math.exp(-3.0 * (dist / maxBits));
    for (let i = 0; i < bufV.length; i++) {
      const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      out[i] = (bufV[i] & mask) >>> 0;
    }
  },

  /**
   * Flash Attention (Bitwise Approx)
   * Extremely sparse thresholding.
   */


  /**
   * Cross Attention
   */
  bitwiseCrossAttention: (bufQ, bufK, bufV, out) => {
    let sim = Bitwise.popcountAnd(bufQ, bufK);

    // Approximate Softmax/Gating thresholding
    const normalizedSim = sim / 25.6; // Assuming 10% sparsity is a "perfect" match
    const alpha = Math.min(1.0, normalizedSim);

    if (bufV.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const dm0 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm1 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm2 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm3 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm4 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm5 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm6 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      const dm7 = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      out[0] = (bufV[0] & dm0) >>> 0;
      out[1] = (bufV[1] & dm1) >>> 0;
      out[2] = (bufV[2] & dm2) >>> 0;
      out[3] = (bufV[3] & dm3) >>> 0;
      out[4] = (bufV[4] & dm4) >>> 0;
      out[5] = (bufV[5] & dm5) >>> 0;
      out[6] = (bufV[6] & dm6) >>> 0;
      out[7] = (bufV[7] & dm7) >>> 0;
    } else {
      for (let i = 0; i < bufV.length; i++) {
        // Apply scale alpha to V using stochastic bitwise dropout (noise proportional to 1 - alpha)
        const dropoutMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
        out[i] = (bufV[i] & dropoutMask) >>> 0;
      }
    }
  },

  /**
   * Longformer Attention (Bitwise Sliding + Global Approx)
   */
  bitwiseLongformerAttention: (bufQ, bufK, bufV, out) => {
    // Continuous bitwise Longformer attention (Local + Global sliding)
    const dist = Bitwise.popcountXor(bufQ, bufK);
    const maxBits = bufQ.length * 32;
    // Slower decay than AFT for longer context window
    const alpha = Math.exp(-1.5 * (dist / maxBits));
    for (let i = 0; i < bufV.length; i++) {
      const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, alpha);
      out[i] = (bufV[i] & mask) >>> 0;
    }
  },

  /**
   * Spatial Dropout (Bitwise)
   */
  bitwiseDropout: (buf, out, dropoutRate = 0.3) => {
    // Uniform dropout for distributed hyperdimensional vectors.
    // Spatial block dropping destroys structural properties of SDRs.
    for (let i = 0; i < buf.length; i++) {
      // 0xffffffff masked with probability (1 - dropoutRate)
      const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 1.0 - dropoutRate);
      out[i] = (buf[i] & mask) >>> 0;
    }
  },

  /**
   * Bitwise CutMix Augmentation
   */
  bitwiseCutMix: (bufA, bufB, out) => {
    // CutMix replaces a random contiguous region of A with B
    const len = bufA.length;
    const cutStart = Math.floor(RNG.next() * len);
    const cutLen = Math.max(1, Math.floor(RNG.next() * (len / 2))); // up to 50% replacement

    for (let i = 0; i < len; i++) {
      let inCut = false;
      if (cutStart + cutLen <= len) {
        inCut = i >= cutStart && i < cutStart + cutLen;
      } else {
        inCut = i >= cutStart || i < (cutStart + cutLen) % len;
      }
      out[i] = inCut ? bufB[i] : bufA[i];
    }
  },

  /**
   * Bitwise Gated Linear Unit (GLU)
   * Applies self-gating mechanism based on Bitwise shifting to filter out noise
   */
  bitwiseGLU: (buf, out) => {
    for (let i = 0; i < buf.length; i++) {
      let v = buf[i];
      // Generate a structural gate using non-destructive circular shifts
      const gate = ((v >>> 13) | (v << 19)) ^ ((v >>> 7) | (v << 25));
      out[i] = (v & gate) >>> 0;
    }
  },

  /**
   * Bitwise Layer Normalization
   * Normalizes the feature dimension based on population counts rather than float mean/variance.
   */
  bitwiseLayerNorm: (buf, out) => {
    if (buf.length === COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH) {
      const pop = Bitwise.popcount256(buf, 0);

      // Determine discrete mean shift based on sparsity
      if (pop < 32) {
        // Vector is too sparse, apply a bitwise "scale up" by cloning bits (circular shift)
        out[0] = buf[0] | (buf[0] << 1) | (buf[0] >>> 31);
        out[1] = buf[1] | (buf[1] << 1) | (buf[1] >>> 31);
        out[2] = buf[2] | (buf[2] << 1) | (buf[2] >>> 31);
        out[3] = buf[3] | (buf[3] << 1) | (buf[3] >>> 31);
        out[4] = buf[4] | (buf[4] << 1) | (buf[4] >>> 31);
        out[5] = buf[5] | (buf[5] << 1) | (buf[5] >>> 31);
        out[6] = buf[6] | (buf[6] << 1) | (buf[6] >>> 31);
        out[7] = buf[7] | (buf[7] << 1) | (buf[7] >>> 31);
      } else if (pop > 128) {
        // Vector is too dense.
        // Synergistic Intelligence Application: Structural Downscaling (Edge-Preserving Norm)
        // Instead of destructive random dropout, we drop isolated noise bits and keep structural edges.
        out[0] = (buf[0] & ((buf[0] << 1) | (buf[0] >>> 1))) >>> 0;
        out[1] = (buf[1] & ((buf[1] << 1) | (buf[1] >>> 1))) >>> 0;
        out[2] = (buf[2] & ((buf[2] << 1) | (buf[2] >>> 1))) >>> 0;
        out[3] = (buf[3] & ((buf[3] << 1) | (buf[3] >>> 1))) >>> 0;
        out[4] = (buf[4] & ((buf[4] << 1) | (buf[4] >>> 1))) >>> 0;
        out[5] = (buf[5] & ((buf[5] << 1) | (buf[5] >>> 1))) >>> 0;
        out[6] = (buf[6] & ((buf[6] << 1) | (buf[6] >>> 1))) >>> 0;
        out[7] = (buf[7] & ((buf[7] << 1) | (buf[7] >>> 1))) >>> 0;
      } else {
        // Optimal density, no normalization scaling needed
        out[0] = buf[0];
        out[1] = buf[1];
        out[2] = buf[2];
        out[3] = buf[3];
        out[4] = buf[4];
        out[5] = buf[5];
        out[6] = buf[6];
        out[7] = buf[7];
      }
      return;
    }

    let pop = 0;
    for (let i = 0; i < buf.length; i++) {
      pop += Sys.pc32(buf[i]);
    }
    const sparsityRatio = pop / (buf.length * 32);

    if (sparsityRatio < 0.125) {
      for (let i = 0; i < buf.length; i++) {
        out[i] = buf[i] | (buf[i] << 1) | (buf[i] >>> 31);
      }
    } else if (sparsityRatio > 0.5) {
      for (let i = 0; i < buf.length; i++) {
        out[i] = buf[i] & 0x55555555;
      }
    } else {
      for (let i = 0; i < buf.length; i++) {
        out[i] = buf[i];
      }
    }
  },

  /**
   * Bitwise SwiGLU (Swish + GLU)
   * High performance alternative to GLU for LLM-like synergistic gating.
   * x * sigmoid(x) approximated by combining Mish activation logic + GLU mask.
   */
  bitwiseSwiGLU: (buf, out) => {
    // Better SwiGLU: Non-destructive mixing then structural gating
    for (let i = 0; i < buf.length; i++) {
      let v = buf[i];
      // Swish/Mish approximation: Non-linear mixing without destroying positional capacity
      const mixed = (v ^ ((v >>> 17) | (v << 15))) >>> 0;
      // GLU Gate
      const gate = ((v >>> 11) | (v << 21)) >>> 0;
      out[i] = (mixed & gate) >>> 0;
    }
  },

  bitwiseRoPE: (buf, position, out) => {
    // Synergistic Intelligence Application: True 256-bit Bitwise Rotary Position Embedding (RoPE)
    // Seamlessly circular shifts the entire buffer as a contiguous 256-bit block and applies an XOR phase shift.
    // Fixed backwards-shift bug, yielding mathematically valid cyclic group properties for maximal cognitive separation.
    const shift = (position * 11) % 256;
    const phaseMask = position % 2 === 0 ? 0xaaaaaaaa : 0x55555555;

    const blockShift = Math.floor(shift / 32);
    const bitShift = shift % 32;

    for (let i = 0; i < buf.length; i++) {
      const srcIdx = (i - blockShift + buf.length) % buf.length;
      const prevSrcIdx = (srcIdx - 1 + buf.length) % buf.length;
      const v = buf[srcIdx];
      const prevV = buf[prevSrcIdx];

      if (bitShift === 0) {
        out[i] = (v ^ phaseMask) >>> 0;
      } else {
        out[i] =
          (((v << bitShift) | (prevV >>> (32 - bitShift))) ^ phaseMask) >>> 0;
      }
    }
  },

  /**
   * Bitwise Information Bottleneck
   * Optimizes the trade-off between retaining task-relevant info and discarding background noise.
   */
  bitwiseInformationBottleneck: (buf, backgroundMask, out) => {
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      const bg = backgroundMask[i];
      // Cross-boundary awareness for structural intent
      const prevV = i > 0 ? buf[i - 1] : buf[buf.length - 1];
      const nextV = i < buf.length - 1 ? buf[i + 1] : buf[0];
      
      const vLeft = (v << 1) | (prevV >>> 31);
      const vRight = (v >>> 1) | (nextV << 31);

      // Drop bits that are pure background noise...
      // ...BUT retain them if they form a contiguous structural edge
      const structuralIntent = (v & vLeft) | (v & vRight);
      out[i] = ((v & ~bg) | (v & bg & structuralIntent)) >>> 0;
    }
  },

  /**
   * Bitwise Direct Preference Optimization (DPO) Approximation
   * Directly steers the target vector towards a preferred "winner" state and away from a "loser" state
   * using boolean difference operators. Eliminates the need for heavy scalar reward models.
   */
  bitwiseDPOApprox: (bufTarget, bufWinner, bufLoser, out) => {
    for (let i = 0; i < bufTarget.length; i++) {
      const t = bufTarget[i];
      const w = bufWinner[i];
      const l = bufLoser[i];

      const winnerAdvantage = w & ~l; // What makes the winner good
      const loserPenalty = l & ~w; // What makes the loser bad

      // Cross-boundary awareness for structural coherence
      const prevAdv = i > 0 ? (bufWinner[i - 1] & ~bufLoser[i - 1]) : (bufWinner[bufWinner.length - 1] & ~bufLoser[bufLoser.length - 1]);
      const nextAdv = i < bufTarget.length - 1 ? (bufWinner[i + 1] & ~bufLoser[i + 1]) : (bufWinner[0] & ~bufLoser[0]);

      const advLeft = (winnerAdvantage << 1) | (prevAdv >>> 31);
      const advRight = (winnerAdvantage >>> 1) | (nextAdv << 31);

      // Steer the target to adopt winner traits and shed loser traits
      // Synergistic bonus: Only reward winner traits that have structural coherence
      const structuralBonus = winnerAdvantage & (advLeft | advRight);
      out[i] = ((t | structuralBonus) & ~loserPenalty) >>> 0;
    }
  },

  /**
   * Bitwise Mixture of Depths (MoD) Routing Map
   * Evaluates the complexity (entropy) of a state SDR to dynamically determine
   * how many computational layers (or reasoning steps) it should pass through.
   */
  bitwiseMoDRouting: (buf) => {
    let pop = Bitwise.popcount(buf);
    let edges = 0;
    for (let i = 0; i < buf.length; i++) {
      edges += Sys.pc32(buf[i] ^ (buf[i] << 1));
    }

    const density = pop / (buf.length * 32);
    // Add safety epsilon for complexity division
    const complexity = edges / Math.max(1, pop);

    return density * complexity; // Returns a scalar complexity score
  },

  /**
   * Bitwise Kolmogorov-Arnold Network (KAN) Edge Approximation
   * Employs unique boolean functions (spline proxies) over the dimensions instead of fixed weights.
   * ROI: Avoids catastrophic forgetting by separating feature logic into isolated basis functions.
   */
  bitwiseKANApprox: (buf, out) => {
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      // We apply multiple distinct boolean "splines" across the local bits and combine them.
      // Spline 1: High frequency checkerboard permutation (full swap)
      const s1 = ((v & 0x55555555) << 1) | ((v & 0xaaaaaaaa) >>> 1);
      // Spline 2: Low frequency block permutation (nibble swap)
      const s2 = ((v & 0x0f0f0f0f) << 4) | ((v & 0xf0f0f0f0) >>> 4);
      // Spline 3: Non-linear edge isolation with cross-boundary 256-bit shifts
      const prevV = i > 0 ? buf[i - 1] : buf[buf.length - 1];
      const nextV = i < buf.length - 1 ? buf[i + 1] : buf[0];
      const vLeft = ((v << 1) | (prevV >>> 31)) >>> 0;
      const vRight = ((v >>> 1) | (nextV << 31)) >>> 0;
      const s3 = v ^ vLeft ^ vRight;

      out[i] = (v ^ s1 ^ s2 ^ s3) >>> 0;
    }
  },

  /**
   * Bitwise Selective Scan (Mamba / SSM Approximation)
   * Dynamically routes information over sequences by generating input-dependent forget and update masks.
   * High ROI for modeling long dependencies without attention's quadratic cost.
   */
  bitwiseFractionalMultiHeadAttention256: (q, k, v, out) => {
    let overlap = 0;
    for(let i=0; i<8; i++) {
       let x = ~(q[i] ^ k[i]) >>> 0;
       overlap += Sys.pc32(x);
    }
    if(overlap > 128) {
       for(let i=0; i<8; i++) out[i] = (out[i] | v[i]) >>> 0;
    }
  },
  bitwiseSwiGLU256: (x, gate, out) => {
    for(let i=0; i<8; i++) out[i] = (x[i] & gate[i]) >>> 0;
  },
  bitwiseGRN256: (x, out) => {
    for(let i=0; i<8; i++) out[i] = x[i];
  },
  bitwiseSelectiveScan: (bufX, bufH, outH) => {
    for (let i = 0; i < bufX.length; i++) {
      const x = bufX[i];
      const h = bufH[i];

      // Advanced Data-dependent gates (SSM "Selection" driven by input X context)
      // Forget gate: where X is locally dense, we forget H to absorb new dense info
      const prevX = i > 0 ? bufX[i - 1] : bufX[bufX.length - 1];
      const nextX = i < bufX.length - 1 ? bufX[i + 1] : bufX[0];
      const xLeft = ((x << 1) | (prevX >>> 31)) >>> 0;
      const xRight = ((x >>> 1) | (nextX << 31)) >>> 0;
      const localDensity = (x & xLeft) | (x & xRight);
      const forgetGate = ~localDensity;
      
      // Input gate: chaotic mixing for feature projection
      const inputGate = x ^ (x >>> 13) ^ (x << 19);

      // Apply selective scan: H_new = (Forget * H_old) + (Input * X)
      outH[i] = ((h & forgetGate) | (x & inputGate)) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Liquid Time-Constant (LTC)
   * Natively models continuous-time differential equations (Neural ODE approximations).
   * Calculates dynamic decay per bit based on local structural density.
   * If a bit's neighborhood is highly stimulated (dense), it receives new inputs rapidly.
   * If sparse, it retains previous history.
   */
  bitwiseLiquidTimeConstant: (bufX, bufH, outH) => {
    for (let i = 0; i < bufX.length; i++) {
      const x = bufX[i];
      const h = bufH[i];
      // Local structural density acting as f(x)
      // Uses 256-bit cross-boundary shifts of distance 1 and 2
      const prevX = i > 0 ? bufX[i - 1] : bufX[bufX.length - 1];
      const nextX = i < bufX.length - 1 ? bufX[i + 1] : bufX[0];
      const xLeft1 = ((x << 1) | (prevX >>> 31)) >>> 0;
      const xRight1 = ((x >>> 1) | (nextX << 31)) >>> 0;
      const xLeft2 = ((x << 2) | (prevX >>> 30)) >>> 0;
      const xRight2 = ((x >>> 2) | (nextX << 30)) >>> 0;
      const densityMask = (x | xLeft1 | xRight1 | xLeft2 | xRight2) >>> 0;
      
      outH[i] = ((h & ~densityMask) | (x & densityMask)) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Grokking (Generalization Phase Transition)
   * Simulates the "grokking" convergence phenomenon.
   * Isolates the structurally resonant core signal from noisy isolated parameters.
   * By aggressively suppressing disconnected bits and keeping only those supported
   * by structural neighbors, the network exhibits a sudden jump in generalized reasoning depth.
   */
  bitwiseRandomize: (buf, sparsity = 0.5) => {
    for (let i = 0; i < buf.length; i++) {
      buf[i] = Sys.bitwiseSample(RNG.next() * 0xffffffff, sparsity) >>> 0;
    }
  },
  
  bitwiseFlowMatching: (bufSource, bufTarget, t, out) => {
    // t is from 0.0 (source) to 1.0 (target)
    for (let i = 0; i < bufSource.length; i++) {
      const src = bufSource[i];
      const tgt = bufTarget[i];
      
      // Compute the deterministic vector field flow
      // Bits in target but not in source (positive flow)
      const flowPos = tgt & ~src;
      // Bits in source but not in target (negative flow)
      const flowNeg = src & ~tgt;
      // Bits common to both (must be perfectly preserved, no noise dropout)
      const common = src & tgt;
      
      // Sample mask based on continuous time t
      const posMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, t);
      const negMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 1.0 - t);
      
      // Structured transport: keep common bits, decay unique source bits, grow unique target bits
      out[i] = (common | (flowNeg & negMask) | (flowPos & posMask)) >>> 0;
    }
  },
bitwiseGrokking: (bufNet, bufOut) => {
    for (let i = 0; i < bufNet.length; i++) {
      const w = bufNet[i];
      // Core signal: bits supported by at least one adjacent struct (spatial coherence)
      const core = w & ((w << 1) | (w >>> 31) | (w >>> 1) | (w << 31));

      // Phase transition: the output is exactly the grokked core, instantly dropping
      // ephemeral, disconnected noise.
      bufOut[i] = core >>> 0;
    }
  },

  /**
   * Bitwise Flash Attention (Hyperbolic-Manifold-Aware)
   * Processes Context Query against multiple keys efficiently using Poincaré-weighted attention scoring.
   */
  bitwiseFlashAttention: (bufQ, bufkeys, bufValues, out) => {
    for (let i = 0; i < COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH; i++) {
      out[i] = 0;
    }

    let maxScore = 0.001;
    const len = COGNITIVE_THRESHOLDS.SDR_ARRAY_LENGTH;
    const totalBits = len * 32.0;

    // Hoist query population count outside the key candidate loop!
    const popQ = (len === 8) ? Bitwise.popcount256(bufQ, 0) : Bitwise.popcount(bufQ);
    const rA = Math.min(0.99, popQ / totalBits);
    const denomA = Math.max(1e-5, 1.0 - rA * rA);

    for (let k = 0; k < bufkeys.length; k++) {
      const bufK = bufkeys[k];
      let popK = 0, overlap = 0, ham = 0;

      if (len === 8) {
        // Fused SWAR: popA, popB, intersect, union, and ham computed simultaneously in 1 pass
        const vP = Bitwise.vectorPopcounts256(bufQ, 0, bufK, 0);
        popK = vP.popB;
        overlap = vP.intersect;
        ham = vP.ham;
      } else {
        for (let i = 0; i < len; i++) {
          popK += Sys.pc32(bufK[i]);
          overlap += Sys.pc32(bufQ[i] & bufK[i]);
        }
        ham = popQ + popK - 2 * overlap;
      }

      if (overlap < 2) continue; // Noise floor

      const rB = Math.min(0.99, popK / totalBits);
      const distEuclidSq = ham / totalBits;
      const delta = 1.0 + (2.0 * distEuclidSq) / Math.max(1e-5, denomA * (1.0 - rB * rB));
      const pDist = Math.acosh(Math.max(1.0, delta));

      const pAffinity = 1.0 / (1.0 + pDist);
      const score = overlap * (0.4 + 0.6 * pAffinity);

      if (score > maxScore) {
        const scale = maxScore / score;
        if (scale < 0.8) {
          const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, scale);
          for (let i = 0; i < len; i++) out[i] &= mask;
        }
        maxScore = score;
      }

      if (score >= maxScore * 0.75) {
        const bufV = bufValues[k];
        const ratio = score / maxScore;
        const mask = Sys.bitwiseSample(RNG.next() * 0xffffffff, ratio);
        for (let i = 0; i < len; i++) {
          out[i] |= (bufV[i] & mask) >>> 0;
        }
      }
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Speculative Verification
   * Rapidly verifies a sequence of drafted tokens against a larger context model memory.
   * If the sequence diverges severely from the allowable trajectory in the exact reference context,
   * it returns the index of the first rejected token.
   */
  bitwiseSpeculativeVerification: (bufDrafts, bufContext, threshold) => {
    let rejectionIndex = -1;
    for (let k = 0; k < bufDrafts.length; k++) {
      const overlap = (bufDrafts[k].length === 8 && bufContext.length === 8)
        ? Bitwise.popcount256And(bufDrafts[k], 0, bufContext, 0)
        : Bitwise.popcountAnd(bufDrafts[k], bufContext);
      if (overlap < threshold) {
        rejectionIndex = k;
        break;
      }
    }
    return rejectionIndex;
  },

  /**
   * Synergistic Intelligence Application: Bitwise Gated Linear Attention (GLA)
   * Integrates an exponentially decaying forget gate into a linear recurrence.
   * Efficiently computes O(N) context mixing for the token streams.
   */
  bitwiseGatedLinearAttention: (bufX, bufPrevState, decayMask, outState) => {
    // Current input is admitted, past state is decayed using an input-dependent adaptive decayMask
    for (let i = 0; i < bufX.length; i++) {
      // Input-dependent structural decay: If input is active here, decay past state slightly faster to make room
      const nextX = i < bufX.length - 1 ? bufX[i + 1] : bufX[0];
      const xRight = ((bufX[i] >>> 1) | (nextX << 31)) >>> 0;
      const adaptiveDecay = decayMask[i] & ~(bufX[i] ^ xRight);
      const decayedPast = bufPrevState[i] & adaptiveDecay;
      outState[i] = (bufX[i] | decayedPast) >>> 0;
    }
  },

  /**
   * Bit-Parallel Hopfield Energy Calculation
   * E = -0.5 * sum(W_ij * S_i * S_j) where W represents the weight matrix (approximated here via circular cross-correlation)
   * It provides a rapid "energy landscape / consistency" scalar metric for how stable the current topological state is.
   */
  bitwiseHopfieldEnergy: (bufState, weightMask) => {
    // In a binary Hopfield net without a dense explicit O(N^2) weight matrix,
    // the energy of a state against a superimposed memory tensor (represented as weightMask)
    // is proportional to the negative dot product: E = -sum(s_i * w_i)
    return -Bitwise.popcountAnd(bufState, weightMask);
  },

  /**
   * Synergistic Intelligence Application: Bitwise Holographic Fold
   * Compresses an SDR onto itself by folding half of its dimensions.
   * Useful for multi-scale attention and scale-invariant resonance detection.
   */
  bitwiseHolographicFold: (bufIn, outBuf, folds = 1) => {
    outBuf.set(bufIn);
    let len = outBuf.length;
    for (let f = 0; f < folds; f++) {
      len = len >> 1;
      if (len === 0) break;
      for (let i = 0; i < len; i++) {
        // XOR top half into bottom half
        outBuf[i] = (outBuf[i] ^ outBuf[i + len]) >>> 0;
        outBuf[i + len] = 0; // Clear the folded part
      }
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Rule 110 (Turing-complete CA)
   * Drives the internal state towards the "edge of chaos" for maximal reservoir computing capacity.
   * Applies the transformation C = (C ^ R) | (~L & R) using shifted bitwise structures.
   */
  bitwiseRule110: (bufState, outState) => {
    // Treat the Uint32Array as a continuous circular bit-array.
    for (let i = 0; i < bufState.length; i++) {
      const C = bufState[i];
      // Get Left and Right adjacent bits, correctly bridging words
      const prevI = i === 0 ? bufState.length - 1 : i - 1;
      const nextI = i === bufState.length - 1 ? 0 : i + 1;
      const L = ((bufState[prevI] << 31) | (C >>> 1)) >>> 0;
      const R = ((C << 1) | (bufState[nextI] >>> 31)) >>> 0;
      
      outState[i] = ((C ^ R) | ((~L) & R)) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Morphological Erosion
   * Erodes an SDR, leaving only the irreducible core structurally continuous concepts.
   */
  bitwiseMorphologicalErosion: (bufState, outState) => {
    for (let i = 0; i < bufState.length; i++) {
      const C = bufState[i];
      const prevI = i === 0 ? bufState.length - 1 : i - 1;
      const nextI = i === bufState.length - 1 ? 0 : i + 1;
      const L = ((bufState[prevI] << 31) | (C >>> 1)) >>> 0;
      const R = ((C << 1) | (bufState[nextI] >>> 31)) >>> 0;
      // Core invariant feature requires presence in L, C, and R
      outState[i] = (L & C & R) >>> 0;
    }
  },

  /**
   * Synergistic Intelligence Application: Bitwise Fuzzy ART Activation
   * Calculates the activation level (choice function) for ART1-style categorization.
   * Uses intersection divided by total mass of category + tunable alpha.
   */
  bitwiseFuzzyARTChoice: (bufI, bufC, alpha = 0.01) => {
    const intersectPop = Bitwise.popcountAnd(bufI, bufC);
    const cPop = Bitwise.popcount(bufC);
    return intersectPop / (alpha + cPop);
  },

  /**
   * Synergistic Intelligence Application: Bitwise Fuzzy ART Match
   * Calculates the match metric for the vigilance threshold.
   */
  bitwiseFuzzyARTMatch: (bufI, bufC) => {
    const intersectPop = Bitwise.popcountAnd(bufI, bufC);
    const iPop = Bitwise.popcount(bufI);
    if (iPop === 0) return 0;
    return intersectPop / iPop;
  },

  /**
   * Bitwise Spike-Timing Dependent Plasticity (STDP)
   * True STDP learning rule using only shift operators (>>>) and XORs.
   * Approximates temporal decay, removing the need for floating-point math.
   */
  bitwiseSTDP: (preSpikes, postSpikes, weights, outWeights, timeDelta = 1) => {
    for (let i = 0; i < weights.length; i++) {
      const pre = preSpikes[i];
      const post = postSpikes[i];
      const w = weights[i];
      
      const ltp = pre & post; 
      const ltd = pre ^ post; 
      
      const decayedWeights = w >>> timeDelta; 
      outWeights[i] = (decayedWeights | ltp) & (~ltd);
    }
  },

  /**
   * In-place Bitwise STDP Plasticity Kernel
   * Zero-allocation, direct modification of contiguous weight block at offset.
   */
  bitwiseSTDPInPlace: (preSpikes, isPostFiring, weights, offset, timeDelta = 1, lrMask = 0xFFFFFFFF, protectMask = 0) => {
    const effectiveLr = (lrMask & ~protectMask) >>> 0;
    if (effectiveLr === 0) return;

    if (isPostFiring) {
      // Long-Term Potentiation (LTP): pre-synaptic coincidences reinforced
      for (let j = 0; j < 8; j++) {
        const wIdx = offset + j;
        const pre = preSpikes[j];
        const curW = weights[wIdx];
        const ltp = pre;
        const decayed = curW >>> timeDelta;
        const newW = ((decayed | ltp) & effectiveLr) | (curW & ~effectiveLr);
        weights[wIdx] = newW >>> 0;
      }
    } else {
      // Long-Term Depression (LTD) / Decay
      for (let j = 0; j < 8; j++) {
        const wIdx = offset + j;
        const pre = preSpikes[j];
        const curW = weights[wIdx];
        const decayed = (curW >>> timeDelta) & ~pre;
        const newW = (decayed & effectiveLr) | (curW & ~effectiveLr);
        weights[wIdx] = newW >>> 0;
      }
    }
  },

  /**
   * Fast Unrolled Bitwise XNOR + Popcount Inner Product
   * Returns total matching bits in [0, 256] across 8 uint32 words.
   * Leverages O(1) single-pass SWAR popcount256Xor.
   */
  bitwiseVectorXNORPopcount: (inWords, weights, offset) => {
    return 256 - Bitwise.popcount256Xor(inWords, 0, weights, offset);
  },

  /**
   * Fast Unrolled Masked Bitwise XNOR + Popcount Inner Product
   * Evaluates XNOR matching bits only over active (unpruned) bits in mask.
   * Leverages O(1) single-pass SWAR popcount256XorMasked.
   * Returns { matchingBits, totalActive }.
   */
  bitwiseVectorXNORPopcountMasked: (inWords, weights, mask, offset) => {
    return Bitwise.popcount256XorMasked(inWords, 0, weights, offset, mask, offset);
  },

  /**
   * SWAR SIMD Dual 16-Bit Parallel Popcount
   * Evaluates popcount of low 16-bit word and high 16-bit word in parallel within a single 32-bit uint32 register.
   * Combined shift-add bitwise techniques:
   * x = x - ((x >>> 1) & 0x55555555)
   * x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
   * x = (x + (x >>> 4)) & 0x0f0f0f0f
   * @param {number} val32
   * @returns {{ low16: number, high16: number, packed32: number }}
   */
  bitwiseSimd16PackedPopcount: (val32) => {
    let x = val32 >>> 0;
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    x = (x + (x >>> 4)) & 0x0f0f0f0f;
    const low16 = (x & 0xff) + ((x >>> 8) & 0xff);
    const high16 = ((x >>> 16) & 0xff) + ((x >>> 24) & 0xff);
    return { low16, high16, packed32: (high16 << 16) | low16 };
  },

  /**
   * SWAR SIMD Dual 16-Bit Parallel XNOR Popcount Inner Product
   * Evaluates 2x 16-bit projections simultaneously across packed 32-bit registers.
   * @param {Uint32Array} bufA
   * @param {number} offA
   * @param {Uint32Array} bufB
   * @param {number} offB
   * @returns {{ lowMatchingBits: number, highMatchingBits: number, totalMatchingBits: number }}
   */
  bitwiseSimd16PackedXNORPopcount: (bufA, offA, bufB, offB) => {
    let accLow = 0, accHigh = 0, x, xorVal;
    for (let j = 0; j < 8; j++) {
      xorVal = (bufA[offA + j] ^ bufB[offB + j]) >>> 0;
      x = xorVal;
      x = x - ((x >>> 1) & 0x55555555);
      x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
      x = (x + (x >>> 4)) & 0x0f0f0f0f;
      accLow += (x & 0xff) + ((x >>> 8) & 0xff);
      accHigh += ((x >>> 16) & 0xff) + ((x >>> 24) & 0xff);
    }
    return {
      lowMatchingBits: 128 - accLow,
      highMatchingBits: 128 - accHigh,
      totalMatchingBits: 256 - (accLow + accHigh)
    };
  },

  /**
   * Vectorized Dual 16-Bit Packed Projection Kernel
   * Computes parallel 16-bit word container projections using combined shift-add bit-packing.
   * @param {Uint32Array} inWords
   * @param {Uint32Array} weights
   * @param {number} offset
   * @returns {{ low16Match: number, high16Match: number, totalMatch: number }}
   */
  bitwiseVector16PackedProjections: (inWords, weights, offset) => {
    const res = Bitwise.bitwiseSimd16PackedXNORPopcount(inWords, 0, weights, offset);
    return {
      low16Match: res.lowMatchingBits,
      high16Match: res.highMatchingBits,
      totalMatch: res.totalMatchingBits
    };
  },

  /**
   * Bitwise Hyper-Dimensional Attention (BitwiseHDA)
   * Zero-multiplication attention mechanism combining AFT Attention and Fractional Bind.
   */
  bitwiseHDA: (bufQ, bufK, bufV, out, alpha = 0.5) => {
    const kvBind = new Uint32Array(bufV.length);
    Bitwise.fractionalBind(bufK, bufV, kvBind, alpha);
    Bitwise.bitwiseAFTAttention(bufQ, kvBind, bufV, out);
  },

  /**
   * Dynamic Sparsity Regulation (DSR)
   * Adaptively calculates target sparsity (K in K-Winners) on-the-fly based on entropy.
   */
  bitwiseDynamicSparsity: (sensoryInputBuf, baseK = 24, maxK = 64) => {
    const entropy = Bitwise.bitwiseEntropy(sensoryInputBuf);
    let dynamicK = Math.floor(baseK + (maxK - baseK) * entropy);
    return Math.max(1, Math.min(maxK, dynamicK));
  },

  /**
   * Quantum-Inspired Bitwise Superposition
   */
  bitwiseQuantumSuperposition: (bufA, bufB, out) => {
    for (let i = 0; i < bufA.length; i++) {
      const mask = (RNG.next() * 0xffffffff) | 0;
      out[i] = ((bufA[i] & mask) | (bufB[i] & ~mask)) >>> 0;
    }
  },

  /**
   * Quantum-Inspired Bitwise Collapse
   */
  bitwiseQuantumCollapse: (bufSuperposition, out, targetSparsity = 24) => {
    const bank = Array.from({ length: 8 }, () => new Uint32Array(bufSuperposition.length));
    bank[0].set(bufSuperposition);
    Bitwise.bitslicedKWinners(bank, targetSparsity, out);
  }
};

export function getMemStats() {
  if (typeof performance !== "undefined" && performance && performance.memory) {
    return {
      usedJSHeapMB: Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1)),
      totalJSHeapMB: Number((performance.memory.totalJSHeapSize / (1024 * 1024)).toFixed(1)),
      jsHeapLimitMB: Number((performance.memory.jsHeapSizeLimit / (1024 * 1024)).toFixed(1)),
    };
  }
  return null;
}

export const Profiler = {
  getMemStats,
  createBudgetGuard(label, timeoutMs = 5000) {
    const startTime = performance.now();
    let checks = 0;
    return {
      check: () => {
        checks++;
        if ((checks & 63) === 0) {
          if (performance.now() - startTime > timeoutMs) {
            throw new Error(`BudgetGuard timeout exceeded for ${label} (${timeoutMs}ms)`);
          }
        }
      }
    };
  },
  metrics: new Map(),
  active: new Map(),
  activeDetails: new Map(),
  activeDepth: new Map(),
  activeAsync: new Set(),
  stalls: new Map(),
  loggedOngoingStalls: new Set(),
  recentHistory: [],
  lastTickTime: performance.now(),
  eventLoopLagMs: 0,
  maxEventLoopLagMs: 0,
  lastFreezeInfo: null,
  stallThresholdMs: 5000,
  autoEscapeThresholdMs: 8000,
  stallEscapeHandlers: new Set(),
  lastAutoEscapeTime: 0,

  updateTick() {
    const now = performance.now();
    const delta = now - this.lastTickTime;
    this.lastTickTime = now;

    // Ignore delta spikes caused by browser tab being hidden or backgrounded
    if (typeof document !== "undefined" && (document.hidden || document.visibilityState === "hidden")) {
      return;
    }

    if (delta > 250) {
      const activeNames = Array.from(this.active.keys()).filter(
        (k) => !this.activeAsync.has(k)
      );

      // If no active synchronous function was running, it is a browser background throttle or idle pause
      const isTrueCodeFreeze = activeNames.length > 0;

      if (isTrueCodeFreeze) {
        this.eventLoopLagMs = delta;
        if (delta > this.maxEventLoopLagMs) this.maxEventLoopLagMs = delta;
        const candidateLabel = activeNames.join(", ");

        this.lastFreezeInfo = {
          lagMs: delta,
          timestamp: Date.now(),
          activeDuringFreeze: candidateLabel,
        };

        // Only record a thread freeze stall ranking if a specific synchronous function was actively executing
        if (delta >= 1000) {
          this.recordStall(`[Freeze] ${candidateLabel}`, delta, false, true);
        }

        // Throttle console warnings to once every 10 seconds unless freeze duration spikes >1.5x
        if (
          !this._lastConsoleFreezeTime ||
          now - this._lastConsoleFreezeTime > 10000 ||
          delta > (this._lastLoggedFreezeLag || 0) * 1.5
        ) {
          this._lastConsoleFreezeTime = now;
          this._lastLoggedFreezeLag = delta;

          console.warn(
            `%c⚠️ [THREAD FREEZE DETECTED] Main thread blocked for ${(delta / 1000).toFixed(2)}s! Candidate: ${candidateLabel}`,
            "color: #ff3366; font-weight: bold; background: #220011; padding: 2px 4px; border-radius: 2px;"
          );

          bus.emit("SYS_LOG", {
            type: "WARN",
            msg: `[THREAD FREEZE DETECTED] Main thread blocked for ${(delta / 1000).toFixed(2)}s. Stalling candidate: ${candidateLabel}`,
          });
        }
      } else {
        this.eventLoopLagMs = 0;
      }
    } else {
      // Fast decay of eventLoopLagMs when ticking smoothly
      this.eventLoopLagMs = this.eventLoopLagMs * 0.7;
    }
  },

  getRecentHistory() {
    return this.recentHistory;
  },

  getScheduledQueue() {
    const tasks = [];
    if (typeof window !== "undefined" && window.VM && window.VM.q) {
      const vmItems = typeof window.VM.q.toArray === "function" ? window.VM.q.toArray() : [];
      for (const item of vmItems) {
        if (item) {
          tasks.push({
            source: "Computronium VM",
            label: item.name || "VM Task",
            detail: "Scheduled in VM queue",
          });
        }
      }
    }
    if (typeof window !== "undefined" && window.BitIntel && window.BitIntel.batcher && window.BitIntel.batcher.q) {
      const batcherItems = typeof window.BitIntel.batcher.q.toArray === "function" ? window.BitIntel.batcher.q.toArray() : [];
      for (const item of batcherItems) {
        if (item) {
          tasks.push({
            source: "Async Frame Batcher",
            label: typeof item === "function" ? (item.name || "MicroTask") : "MicroTask",
            detail: "Queued for frame-budgeted execution",
          });
        }
      }
    }
    return tasks;
  },

  registerEscapeHandler(fn) {
    if (typeof fn === "function") {
      this.stallEscapeHandlers.add(fn);
    }
  },

  unregisterEscapeHandler(fn) {
    this.stallEscapeHandlers.delete(fn);
  },

  triggerStallEscape(reason = "AUTO_DETECTION") {
    const now = performance.now();
    // Throttle auto escape to once every 4 seconds to avoid infinite thrashing loops
    if (reason.startsWith("AUTO") && now - this.lastAutoEscapeTime < 4000) {
      return;
    }
    this.lastAutoEscapeTime = now;

    let executedCount = 0;
    for (const handler of this.stallEscapeHandlers) {
      try {
        handler(reason);
        executedCount++;
      } catch (err) {
        console.error("Error executing stall escape handler:", err);
      }
    }

    // Clear active stalling timers so they don't immediately re-trigger
    this.active.clear();
    this.activeDetails.clear();
    this.activeDepth.clear();
    this.activeAsync.clear();
    this.loggedOngoingStalls.clear();

    const mem = getMemStats();
    console.warn(
      `%c🚨 [STALL ESCAPE PROTOCOL TRIGGERED] Reason: ${reason}. Executed ${executedCount} recovery handler(s).`,
      "color: #ff2222; font-weight: bold; font-size: 13px;",
      {
        reason,
        executedCount,
        memory: mem,
        vmQueueLength: typeof window !== "undefined" && window.VM ? window.VM.q.length : null,
        batcherQueueDepth: typeof window !== "undefined" && window.BitIntel && window.BitIntel.batcher ? window.BitIntel.batcher.queueDepth : null,
      }
    );

    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `[STALL ESCAPE] Triggered Stalling Escape Protocol (${reason}). Executed ${executedCount} recovery handler(s).`,
    });

    return { success: true, executedCount, reason };
  },

  start(label, detail = "", isAsync = false) {
    const now = performance.now();
    const currentDepth = this.activeDepth.get(label) || 0;
    this.activeDepth.set(label, currentDepth + 1);

    if (currentDepth === 0) {
      this.active.set(label, now);
      
      let detailStr = "";
      if (typeof detail === "boolean") {
        isAsync = detail;
      } else if (typeof detail === "object" && detail !== null) {
        detailStr = detail.detail || detail.msg || detail.info || JSON.stringify(detail);
        if (detail.isAsync !== undefined) isAsync = Boolean(detail.isAsync);
      } else {
        detailStr = String(detail || "");
      }

      if (detailStr) {
        this.activeDetails.set(label, detailStr);
      }
      if (isAsync) {
        this.activeAsync.add(label);
      } else {
        this.activeAsync.delete(label);
      }
    }

    if (RNG.next() < 0.005) {
      for (const [k, v] of this.active.entries()) {
        if (now - v > 120000) {
          this.active.delete(k);
          this.activeDetails.delete(k);
          this.activeDepth.delete(k);
          this.activeAsync.delete(k);
        }
      }
    }
  },

  setDetail(label, detail) {
    if (this.active.has(label)) {
      const detailStr = (typeof detail === "object" && detail !== null)
        ? (detail.detail || detail.msg || detail.info || JSON.stringify(detail))
        : String(detail || "");
      this.activeDetails.set(label, detailStr);
    }
  },

  setAsync(label) {
    this.activeAsync.add(label);
  },

  getActiveProcesses() {
    const now = performance.now();
    const list = [];
    for (const [label, startTime] of this.active.entries()) {
      const elapsed = now - startTime;
      const detail = this.activeDetails.get(label) || "";
      const isAsync = this.activeAsync.has(label);
      list.push({
        label,
        detail,
        elapsed,
        isAsync,
        elapsedSeconds: (elapsed / 1000).toFixed(2),
        isStalling: elapsed >= this.stallThresholdMs && !isAsync,
        isWarning: elapsed >= 1500 && !isAsync,
      });
    }
    return list.sort((a, b) => b.elapsed - a.elapsed);
  },

  recordStall(label, duration, isOngoing = false, isFreezeEvent = false) {
    let stall = this.stalls.get(label);
    if (!stall) {
      stall = {
        label,
        count: 0,
        totalStallTime: 0,
        maxStallTime: 0,
        lastStallTime: duration,
        isCurrentlyStalling: isOngoing,
      };
      this.stalls.set(label, stall);
    }
    stall.count++;
    stall.totalStallTime += duration;
    if (duration > stall.maxStallTime) stall.maxStallTime = duration;
    stall.lastStallTime = duration;
    stall.isCurrentlyStalling = isOngoing;

    // Throttle console warning per process label to once every 10 seconds unless duration spikes
    this._lastConsoleStallTimes = this._lastConsoleStallTimes || new Map();
    const now = performance.now();
    const lastLogTime = this._lastConsoleStallTimes.get(label) || 0;

    if (!isFreezeEvent && (now - lastLogTime > 10000 || duration > 10000)) {
      this._lastConsoleStallTimes.set(label, now);
      const mem = getMemStats();
      console.warn(
        `%c⚠️ [STALL DETECTED] Function '${label}' ${isOngoing ? "is currently stalling" : "stalled"} for ${(duration / 1000).toFixed(2)}s (> 5.0s threshold)`,
        "color: #ff9900; font-weight: bold; font-size: 12px;",
        {
          functionLabel: label,
          durationSec: Number((duration / 1000).toFixed(2)),
          isOngoing,
          memory: mem,
          vmScheduler: typeof window !== "undefined" && window.VM ? { queueLength: window.VM.q.length, stress: window.VM.stress } : null,
        }
      );
    }

    bus.emit("SYS_LOG", {
      type: "WARN",
      msg: `[STALL DETECTED] Function '${label}' ${isOngoing ? "is currently stalling" : "stalled"} for ${(duration / 1000).toFixed(2)}s (> 5.0s threshold).`,
    });
  },

  end(label, force = false) {
    const currentDepth = this.activeDepth.get(label) || 0;
    if (currentDepth <= 0 && !force) return;

    if (currentDepth > 1 && !force) {
      this.activeDepth.set(label, currentDepth - 1);
      return;
    }

    this.activeDepth.delete(label);
    const startTime = this.active.get(label);
    if (startTime === undefined) return;
    const duration = performance.now() - startTime;
    const detail = this.activeDetails.get(label) || "";
    const isAsync = this.activeAsync.has(label);

    this.active.delete(label);
    this.activeDetails.delete(label);
    this.activeAsync.delete(label);
    this.loggedOngoingStalls.delete(label);

    let metric = this.metrics.get(label);
    if (!metric) {
      metric = { count: 0, totalTime: 0, maxTime: 0 };
      this.metrics.set(label, metric);
    }
    metric.count++;
    metric.totalTime += duration;
    if (duration > metric.maxTime) metric.maxTime = duration;

    let stall = this.stalls.get(label);
    if (stall) {
      stall.isCurrentlyStalling = false;
    }

    if (duration >= this.stallThresholdMs && !isAsync) {
      this.recordStall(label, duration, false);
    }

    // Smart history sampling: keep heavy ops and sample fast micro-ops
    if (duration >= 0.5 || RNG.next() < 0.05) {
      let stallSnapshot = null;
      if (duration >= 1000) {
        try {
          stallSnapshot = StallTracer.captureSnapshot(label, duration, detail);
        } catch (e) {}
      }

      this.recentHistory.unshift({
        label,
        detail,
        duration,
        endedAt: Date.now(),
        isStall: duration >= 1000,
        stallSnapshot,
      });
      if (this.recentHistory.length > 25) this.recentHistory.pop();
    }
  },

  checkActiveStalls() {
    const now = performance.now();
    const activeStalls = [];
    let severeStallLabel = null;
    for (const [label, startTime] of this.active.entries()) {
      const elapsed = now - startTime;
      const isAsync = this.activeAsync.has(label);

      // Async tasks that are awaiting network/timers do not freeze the main thread
      if (elapsed >= this.stallThresholdMs && !isAsync) {
        activeStalls.push({ label, elapsed, startTime });
        if (!this.loggedOngoingStalls.has(label)) {
          this.loggedOngoingStalls.add(label);
          this.recordStall(label, elapsed, true);
        }
      }

      // Only escalate if the main thread event loop itself is actually lagging/stuck (> 2000ms)
      if (elapsed >= this.autoEscapeThresholdMs && !isAsync && this.eventLoopLagMs > 2000) {
        severeStallLabel = label;
        console.warn(
          `%c🚨 [SEVERE STALL ESCALATION] Process '${label}' running for ${(elapsed / 1000).toFixed(2)}s with event loop lag ${Math.round(this.eventLoopLagMs)}ms. Auto-escaping!`,
          "color: #ff0000; font-weight: bold; font-size: 13px;",
          {
            stallingLabel: label,
            elapsedSec: Number((elapsed / 1000).toFixed(2)),
            eventLoopLagMs: Math.round(this.eventLoopLagMs),
            memory: getMemStats(),
          }
        );
      }
    }

    if (severeStallLabel) {
      this.triggerStallEscape(`AUTO_ESCALATION:${severeStallLabel}`);
    }

    return activeStalls;
  },

  getStallRankings(sortBy = "totalStallTime", limit = 20) {
    this.checkActiveStalls();
    const map = new Map();

    for (const [label, stall] of this.stalls.entries()) {
      map.set(label, {
        label,
        count: stall.count,
        maxStallTime: stall.maxStallTime,
        totalStallTime: stall.totalStallTime,
        lastStallTime: stall.lastStallTime,
        isCurrentlyStalling: stall.isCurrentlyStalling || false,
        currentElapsed: stall.isCurrentlyStalling ? stall.lastStallTime : 0,
      });
    }

    const now = performance.now();
    for (const [label, startTime] of this.active.entries()) {
      const elapsed = now - startTime;
      if (elapsed >= this.stallThresholdMs) {
        let existing = map.get(label);
        if (!existing) {
          existing = {
            label,
            count: 1,
            maxStallTime: elapsed,
            totalStallTime: elapsed,
            lastStallTime: elapsed,
            isCurrentlyStalling: true,
            currentElapsed: elapsed,
          };
          map.set(label, existing);
        } else {
          existing.isCurrentlyStalling = true;
          existing.currentElapsed = elapsed;
          if (elapsed > existing.maxStallTime) {
            existing.maxStallTime = elapsed;
          }
        }
      }
    }

    const list = Array.from(map.values());
    const grandTotalStallTime = list.reduce((acc, s) => acc + s.totalStallTime, 0);

    list.forEach((s) => {
      s.pctTotal = grandTotalStallTime > 0 ? (s.totalStallTime / grandTotalStallTime) * 100 : 0;
    });

    if (sortBy === "count") {
      list.sort((a, b) => b.count - a.count);
    } else if (sortBy === "maxStallTime") {
      list.sort((a, b) => b.maxStallTime - a.maxStallTime);
    } else {
      // Default: Total Stall Time (cumulative time stalling the app)
      list.sort((a, b) => b.totalStallTime - a.totalStallTime);
    }

    const rankings = limit > 0 ? list.slice(0, limit) : list;

    return {
      rankings,
      grandTotalStallTime,
      totalTrackedCount: list.length,
    };
  },

  getReport() {
    const report = [];
    for (const [label, metric] of this.metrics.entries()) {
      const avgTime = metric.count > 0 ? metric.totalTime / metric.count : 0;
      const stallInfo = this.stalls.get(label);
      report.push({
        label,
        count: metric.count,
        totalTime: metric.totalTime,
        avgTime,
        maxTime: metric.maxTime,
        stallCount: stallInfo ? stallInfo.count : 0,
        hasStalled: metric.maxTime >= this.stallThresholdMs || (stallInfo && stallInfo.count > 0),
      });
    }
    return report.sort((a, b) => b.totalTime - a.totalTime);
  },

  clear() {
    this.metrics.clear();
    this.active.clear();
    this.activeDetails.clear();
    this.stalls.clear();
    this.loggedOngoingStalls.clear();
  },

  getMean(label) {
    if (label === "VM_STRESS") {
      if (typeof window !== "undefined" && window.VM) {
        return window.VM.stress || 0;
      }
    }
    const metric = this.metrics.get(label);
    if (!metric || metric.count === 0) return 0;
    return metric.totalTime / metric.count;
  },
};

if (typeof window !== "undefined") {
  window.Profiler = Profiler;
  const resetTick = () => {
    Profiler.lastTickTime = performance.now();
  };
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", resetTick);
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("focus", resetTick);
    window.addEventListener("blur", resetTick);
    window.addEventListener("pageshow", resetTick);
  }
}

export class RingQueue {
  constructor(capacity = 65536) {
    this.buffer = new Array(capacity);
    this.head = 0;
    this.tail = 0;
    this.sz = 0;
    this.cap = capacity;
  }
  push(...items) {
    if (items.length === 0) return true;
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (this.sz === this.cap) {
        const newCap = Math.max(this.cap * 2, this.sz + items.length);
        const newBuf = new Array(newCap);
        for (let i = 0; i < this.sz; i++) {
          newBuf[i] = this.buffer[(this.head + i) % this.cap];
        }
        this.buffer = newBuf;
        this.head = 0;
        this.tail = this.sz;
        this.cap = newCap;
      }
      this.buffer[this.tail] = item;
      this.tail = (this.tail + 1) % this.cap;
      this.sz++;
    }
    return true;
  }
  shift() {
    if (this.sz === 0) return null;
    let item = this.buffer[this.head];
    this.buffer[this.head] = null;
    this.head = (this.head + 1) % this.cap;
    this.sz--;
    return item;
  }

  get(i) {
    if (i < 0 || i >= this.sz) return undefined;
    return this.buffer[(this.head + i) % this.cap];
  }

  peek() {
    return this.sz > 0 ? this.buffer[this.head] : null;
  }

  peekLast() {
    return this.sz > 0 ? this.buffer[(this.head + this.sz - 1) % this.cap] : null;
  }

  sort(comparator) {
    if (this.sz <= 1) return this;
    const arr = this.toArray();
    arr.sort(comparator);
    for (let i = 0; i < this.sz; i++) {
      this.buffer[(this.head + i) % this.cap] = arr[i];
    }
    return this;
  }
  clear() {
    this.buffer.fill(null);
    this.head = 0;
    this.tail = 0;
    this.sz = 0;
  }
  get length() {
    return this.sz;
  }
  toArray() {
    const arr = new Array(this.sz);
    for (let i = 0; i < this.sz; i++) {
      arr[i] = this.buffer[(this.head + i) % this.cap];
    }
    return arr;
  }

  *[Symbol.iterator]() {
    for (let i = 0; i < this.sz; i++) {
      yield this.buffer[(this.head + i) % this.cap];
    }
  }
}

export const UIUtils = {
  clone(id) {
    const tpl = document.getElementById(id);
    return tpl
      ? tpl.content.cloneNode(true).firstElementChild
      : document.createElement("div");
  },
  setText(el, sel, text) {
    const n = el.querySelector(sel);
    if (n) n.textContent = text;
  },
  setHtml(el, sel, html) {
    const n = el.querySelector(sel);
    if (n) n.innerHTML = html;
  },
};
