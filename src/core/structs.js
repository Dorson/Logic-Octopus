import { RNG } from "../utils.js";
import { Sys, RNG as ImportedRNG, Bitwise } from "./utils.js";

// Circular dependency proof wrapper
const getRNG = () => {
  if (ImportedRNG && typeof ImportedRNG.nextUint32 === "function") {
    return ImportedRNG;
  }
  if (
    typeof window !== "undefined" &&
    RNG &&
    typeof RNG.nextUint32 === "function"
  ) {
    return RNG;
  }
  return getRNG._fallback;
};
getRNG._fallback = {
  state: 0x1337beef,
  nextUint32() {
    let x = getRNG._fallback.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    getRNG._fallback.state = x >>> 0 || 0x1337beef;
    return getRNG._fallback.state;
  },
  next() {
    return getRNG._fallback.nextUint32() / 4294967296;
  },
};

// Optimized BitSet
export class FastBitSet {
  constructor(size) {
    this.size = size;
    this.words = new Uint32Array(Math.ceil(size / 32));
  }
  set(i) {
    this.words[i >> 5] |= 1 << (i & 31);
  }
  clear(i) {
    this.words[i >> 5] &= ~(1 << (i & 31));
  }
  has(i) {
    return (this.words[i >> 5] & (1 << (i & 31))) !== 0;
  }
  nextClear(start = 0) {
    const sw = start >> 5;
    for (let i = sw; i < this.words.length; i++) {
      let w = ~this.words[i] >>> 0;
      if (i === sw) w &= (0xffffffff << (start & 31)) >>> 0;
      if (w !== 0) {
        const bit = Sys.ctz32(w);
        const idx = (i << 5) + bit;
        return idx < this.size ? idx : -1;
      }
    }
    return -1;
  }
  intersectionMut(other) {
    for (let i = 0; i < this.words.length; i++) this.words[i] &= other.words[i];
  }
  unionMut(other) {
    for (let i = 0; i < this.words.length; i++) this.words[i] |= other.words[i];
  }
  popcount() {
    let c = 0;
    const len = this.words.length;
    let i = 0;
    for (; i <= len - 8; i += 8) {
      c += Bitwise.popcount256(this.words, i);
    }
    for (; i < len; i++) c += Sys.pc32(this.words[i]);
    return c;
  }
}

const HLL_POW2 = new Float64Array(33);
for (let i = 0; i <= 32; i++) HLL_POW2[i] = 1.0 / (1 << i);

export class HyperLogLog {
  constructor(b = 12) {
    this.b = b;
    this.m = 1 << b;
    this.M = new Uint8Array(this.m);
    this.alpha = 0.7213 / (1 + 1.079 / this.m);
  }
  add(str) {
    const h = Sys.wyHash32(str);
    const idx = h >>> (32 - this.b);
    const w = (h << this.b) >>> 0;
    const rho = w === 0 ? 33 - this.b : Math.clz32(w) + 1;
    if (rho > this.M[idx]) this.M[idx] = rho;
  }
  count() {
    let sum = 0, zeros = 0;
    for (let i = 0; i < this.m; i++) {
      sum += HLL_POW2[this.M[i]];
      if (this.M[i] === 0) zeros++;
    }
    let E = (this.alpha * this.m * this.m) / sum;
    if (E <= 2.5 * this.m && zeros > 0) {
      E = this.m * Math.log(this.m / zeros);
    }
    return Math.round(E);
  }
  serialize() { return this.M.slice(); }
  deserialize(arr) {
    if (arr && arr.length === this.m) {
      if (arr instanceof Uint8Array) this.M.set(arr);
      else this.M.set(new Uint8Array(arr));
    }
  }
}

export class BloomFilter {
  constructor(size = 4096) {
    this.bits = new Uint32Array(size >> 5);
    this.size = size;
    this._q = 0;
  }
  _hashes(k) {
    let h1 = typeof k === 'string' ? Sys.wyHash32(k) : Sys.murmur3Fmix(k);
    let h2 = Sys.murmur3Fmix(h1);
    return [
      h1,
      h2,
      (h1 + h2) >>> 0
    ];
  }
  add(k) {
    for (const h of this._hashes(k))
      this.bits[(h % this.size) >> 5] |= 1 << (h & 31);
  }
  has(k) {
    this._q++;
    return this._hashes(k).every(
      (h) => (this.bits[(h % this.size) >> 5] >> (h & 31)) & 1,
    );
  }
  get load() {
    let s = 0;
    const len = this.bits.length;
    let i = 0;
    for (; i <= len - 8; i += 8) {
      s += Bitwise.popcount256(this.bits, i);
    }
    for (; i < len; i++) s += Sys.pc32(this.bits[i]);
    return s / this.size;
  }
  exportHead(words = 32) {
    let res = new Uint32Array(words);
    for (let i = 0; i < this.bits.length; i++) {
      res[i % words] |= this.bits[i];
    }
    return Array.from(res);
  }
}

export class ScalableBloomFilter {
  constructor(initialSize = 4096, growthFactor = 2, maxLoad = 0.8) {
    this.filters = [new BloomFilter(initialSize)];
    this.growthFactor = growthFactor;
    this.maxLoad = maxLoad;
    this.currentSize = initialSize;
  }
  add(k) {
    let active = this.filters[this.filters.length - 1];
    if (active.load > this.maxLoad) {
      this.currentSize *= this.growthFactor;
      active = new BloomFilter(this.currentSize);
      this.filters.push(active);
    }
    active.add(k);
  }
  has(k) {
    for (let i = this.filters.length - 1; i >= 0; i--) {
      if (this.filters[i].has(k)) return true;
    }
    return false;
  }
  get load() {
    return this.filters[this.filters.length - 1].load;
  }
  exportHead(words = 32) {
    let res = new Uint32Array(words);
    for (let f of this.filters) {
      let head = f.exportHead(words);
      for (let i = 0; i < words; i++) res[i] |= head[i] || 0;
    }
    return Array.from(res);
  }
}

function nextPow2(x) {
  x = x >>> 0; if (x <= 1) return 1;
  x--; x |= x>>>1; x |= x>>>2; x |= x>>>4; x |= x>>>8; x |= x>>>16;
  return (x + 1) >>> 0;
}

export class SemanticCuckooFilter {
 constructor(capacity = 8192, bucketSize = 4, maxKicks = 500) {
   this.capacity = nextPow2(capacity); this.bucketSize = bucketSize; this.maxKicks = maxKicks;
   this.buckets = new Uint16Array(this.capacity * this.bucketSize); this.count = 0;
 }
 _hash(x) { return typeof x === 'string' ? Sys.wyHash32(x) : Sys.murmur3Fmix(x) >>> 0; }
 _fingerprint(hash) { let fp = hash & 0xFFFF; fp += (fp === 0 ? 1 : 0); return fp; }
 _idx1(hash) { return hash & (this.capacity - 1); }
 _idx2(idx1, fp) { return (idx1 ^ Sys.murmur3Fmix(fp)) & (this.capacity - 1); }

 add(x, utilityFn = null) {
   const hash = this._hash(x), fp = this._fingerprint(hash);
   let i1 = this._idx1(hash), i2 = this._idx2(i1, fp);

   for(let b=0; b<this.bucketSize; b++) {
     if(this.buckets[i1 * this.bucketSize + b] === 0) { this.buckets[i1 * this.bucketSize + b] = fp; this.count++; return true; }
   }
   for(let b=0; b<this.bucketSize; b++) {
     if(this.buckets[i2 * this.bucketSize + b] === 0) { this.buckets[i2 * this.bucketSize + b] = fp; this.count++; return true; }
   }

   let curIdx = RNG.chance(0x7fffffff) ? i1 : i2; let curFp = fp;
   for(let n=0; n<this.maxKicks; n++) {
     const b = Math.floor(RNG.next() * this.bucketSize);
     const tmp = this.buckets[curIdx * this.bucketSize + b];
     this.buckets[curIdx * this.bucketSize + b] = curFp; curFp = tmp; curIdx = this._idx2(curIdx, curFp);
     for(let b2=0; b2<this.bucketSize; b2++) {
       if(this.buckets[curIdx * this.bucketSize + b2] === 0) { this.buckets[curIdx * this.bucketSize + b2] = curFp; this.count++; return true; }
     }
   }
   if (utilityFn) {
     let lowestUtil = Infinity; let lowestIdx = -1; let lowestB = -1;
     for(let b=0; b<this.bucketSize; b++) {
       let u1 = utilityFn(this.buckets[i1 * this.bucketSize + b]);
       if(u1 < lowestUtil) { lowestUtil = u1; lowestIdx = i1; lowestB = b; }
       let u2 = utilityFn(this.buckets[i2 * this.bucketSize + b]);
       if(u2 < lowestUtil) { lowestUtil = u2; lowestIdx = i2; lowestB = b; }
     }
     if(lowestIdx !== -1) {
       this.buckets[lowestIdx * this.bucketSize + lowestB] = curFp;
       return true; 
     }
   }
   this.count--; 
   return true; 
 }
 contains(x) {
   const hash = this._hash(x), fp = this._fingerprint(hash), i1 = this._idx1(hash), i2 = this._idx2(i1, fp);
   for(let b=0; b<this.bucketSize; b++) {
     if(this.buckets[i1 * this.bucketSize + b] === fp) return true;
     if(this.buckets[i2 * this.bucketSize + b] === fp) return true;
   }
   return false;
 }
 delete(x) {
   const hash = this._hash(x), fp = this._fingerprint(hash), i1 = this._idx1(hash), i2 = this._idx2(i1, fp);
   for(let b=0; b<this.bucketSize; b++) {
     if(this.buckets[i1 * this.bucketSize + b] === fp) { this.buckets[i1 * this.bucketSize + b] = 0; this.count--; return true; }
     if(this.buckets[i2 * this.bucketSize + b] === fp) { this.buckets[i2 * this.bucketSize + b] = 0; this.count--; return true; }
   }
   return false;
 }
}

export class CountMinSketch {
  constructor(width=16384, depth=4) {
    this.w = nextPow2(width);
    this.d = depth;
    this.table = new Uint32Array((this.w * this.d) >>> 2);
    this.tot = 0;
  }
  add(k) {
    let hash = typeof k === 'string' ? Sys.wyHash32(k) : Sys.murmur3Fmix(k);
    this.tot++;
    for(let i=0; i<this.d; i++) {
      let idx = (hash ^ Sys.murmur3Fmix(Math.imul(i, 0x9E3779B9)>>>0)) & (this.w - 1);
      let wordIdx = (i * this.w + idx) >>> 2; let byteShift = ((idx & 3) << 3);
      let val = (this.table[wordIdx] >>> byteShift) & 0xFF;
      if(val < 255) this.table[wordIdx] += (1 << byteShift);
    }
  }
  query(k) {
    let hash = typeof k === 'string' ? Sys.wyHash32(k) : Sys.murmur3Fmix(k);
    let min = 255;
    for(let i=0; i<this.d; i++) {
      let idx = (hash ^ Sys.murmur3Fmix(Math.imul(i, 0x9E3779B9)>>>0)) & (this.w - 1);
      let wordIdx = (i * this.w + idx) >>> 2; let byteShift = ((idx & 3) << 3);
      let val = (this.table[wordIdx] >>> byteShift) & 0xFF;
      if (val < min) min = val;
    }
    return min;
  }
  queryHashes(h1, h2) {
    // For consistency with older code that called queryHashes(h1, h2)
    let min = 255;
    for(let i=0; i<this.d; i++) {
      let idx = (h1 ^ Sys.murmur3Fmix(Math.imul(i, h2 || 0x9E3779B9)>>>0)) & (this.w - 1);
      let wordIdx = (i * this.w + idx) >>> 2; let byteShift = ((idx & 3) << 3);
      let val = (this.table[wordIdx] >>> byteShift) & 0xFF;
      if (val < min) min = val;
    }
    return min;
  }
  decay() {
    for(let i=0; i<this.table.length; i+=4) {
      this.table[i] = ((this.table[i] & 0xFEFEFEFE) >>> 1) >>> 0;
      if (i + 1 < this.table.length) this.table[i+1] = ((this.table[i+1] & 0xFEFEFEFE) >>> 1) >>> 0;
      if (i + 2 < this.table.length) this.table[i+2] = ((this.table[i+2] & 0xFEFEFEFE) >>> 1) >>> 0;
      if (i + 3 < this.table.length) this.table[i+3] = ((this.table[i+3] & 0xFEFEFEFE) >>> 1) >>> 0;
    }
  }
}

export class MinHash {
  constructor(k = 64) {
    this.k = k;
    this.seeds = new Uint32Array(k);
    for (let i = 0; i < k; i++) this.seeds[i] = getRNG().nextUint32() | 0;
  }
  sig(text) {
    const tks = Sys.tokenize(String(text).toLowerCase());
    const s = new Uint32Array(this.k).fill(0xffffffff);
    if (!tks.length) return s;
    for (let t of tks) {
      for (let i = 0; i < this.k; i++) {
        let h = Sys.murmur32(t, this.seeds[i]);
        if (h < s[i]) s[i] = h;
      }
    }
    return s;
  }
  jaccard(s1, s2) {
    let m = 0;
    for (let i = 0; i < this.k; i++) if (s1[i] === s2[i]) m++;
    return m / this.k;
  }
}

export class BitwiseRadixTrie {
  /**
   * Initialize a new SDR from the shared static ArrayBuffer registry.
   */
  constructor() {
    this.root = { children: new Map(), isWord: false, f: 0 };
  }
  insert(w, f = 1) {
    let n = this.root;
    for (let i = 0; i < w.length; i++) {
      let c = w[i];
      if (!n.children.has(c))
        n.children.set(c, { children: new Map(), isWord: false, f: 0 });
      n = n.children.get(c);
    }
    n.isWord = true;
    n.f += f;
  }
  search(prefix) {
    let n = this.root;
    for (let i = 0; i < prefix.length; i++) {
      let c = prefix[i];
      if (!n.children.has(c)) return [];
      n = n.children.get(c);
    }
    return this._coll(n, prefix).sort((a, b) => b.f - a.f);
  }
  _coll(n, p, res = []) {
    if (n.isWord) res.push({ w: p, f: n.f });
    for (let [c, child] of n.children.entries()) this._coll(child, p + c, res);
    return res;
  }
}

export class SDRDecisionTree {
  constructor(maxDepth = 16, maxItems = 10) {
    this.root = this._createNode(0);
    this.maxDepth = maxDepth;
    this.maxItems = maxItems;
  }

  _createNode(depth) {
    return {
      depth,
      splitBit: Math.floor(getRNG().next() * 256),
      left: null,
      right: null,
      items: []
    };
  }

  _getBit(sdr, bitIndex) {
    return (sdr.b[bitIndex >> 5] >>> (bitIndex & 31)) & 1;
  }

  insert(id, sdr) {
    let node = this.root;
    while (node.left || node.right) {
      if (this._getBit(sdr, node.splitBit) === 0) {
        if (!node.left) node.left = this._createNode(node.depth + 1);
        node = node.left;
      } else {
        if (!node.right) node.right = this._createNode(node.depth + 1);
        node = node.right;
      }
    }

    const cloned = new SDR();
    cloned.copyFrom(sdr);
    node.items.push({ id, sdr: cloned });

    if (node.items.length > this.maxItems && node.depth < this.maxDepth) {
      node.left = this._createNode(node.depth + 1);
      node.right = this._createNode(node.depth + 1);
      
      let bestBit = node.splitBit;
      let bestDiff = node.items.length;
      for (let attempt = 0; attempt < 5; attempt++) {
        const testBit = Math.floor(getRNG().next() * 256);
        let leftCount = 0;
        for (const item of node.items) {
          if (this._getBit(item.sdr, testBit) === 0) leftCount++;
        }
        const diff = Math.abs(leftCount - (node.items.length - leftCount));
        if (diff < bestDiff) {
          bestDiff = diff;
          bestBit = testBit;
        }
        if (diff <= 1) break;
      }
      node.splitBit = bestBit;

      for (const item of node.items) {
        if (this._getBit(item.sdr, node.splitBit) === 0)
          node.left.items.push(item);
        else node.right.items.push(item);
      }
      node.items = [];
    }
  }

  search(sdr) {
    let node = this.root;
    while (node.left || node.right) {
      if (this._getBit(sdr, node.splitBit) === 0) {
        if (!node.left) return [];
        node = node.left;
      } else {
        if (!node.right) return [];
        node = node.right;
      }
    }
    return node.items.map((x) => x.id);
  }

  clear() {
    this.root = this._createNode(0);
  }
}

export class BitwiseSemanticForest {
  constructor(numTrees = 8, maxDepth = 16, maxItems = 10) {
    this.trees = [];
    this.numTrees = numTrees;
    for (let i = 0; i < numTrees; i++) {
      this.trees.push(new SDRDecisionTree(maxDepth, maxItems));
    }
  }

  insert(id, sdr) {
    for (let i = 0; i < this.numTrees; i++) {
      this.trees[i].insert(id, sdr);
    }
  }

  search(sdr, maxCandidates = 40) {
    const candidateCounts = new Map();
    for (let i = 0; i < this.numTrees; i++) {
      const results = this.trees[i].search(sdr);
      for (let j = 0; j < results.length; j++) {
        const res = results[j];
        candidateCounts.set(res, (candidateCounts.get(res) || 0) + 1);
        if (candidateCounts.size >= maxCandidates * 3) break;
      }
    }
    return Array.from(candidateCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxCandidates)
      .map(entry => entry[0]);
  }

  clear() {
    for (let i = 0; i < this.numTrees; i++) {
      this.trees[i].clear();
    }
  }
}
export const BYTE_POPCOUNT = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = 0, v = i;
  while (v > 0) {
    if (v & 1) c++;
    v >>= 1;
  }
  BYTE_POPCOUNT[i] = c;
}

export class LSHIndex {
  constructor(bands = 4, bitsPerBand = 10) {
    this.bands = bands;
    this.bitsPerBand = bitsPerBand;
    this.tables = Array.from({ length: bands }, () => new Map());
    this.projections = [];
    this._initProjections();
    this._insCount = 0;
    this.denseBuckets = new Set();
    this.shadowTables = null;
    this.shadowProjections = null;
    this.shadowBands = 0;
    this._hashBuf = new Uint32Array(32);
    this._locs = new Map(); // id -> Int32Array(bands * 2) storing [h, idx] per band
    this._shadowLocs = null;
    // IDs removed during an asynchronous rebuild must not be reintroduced by
    // the rebuild's original node snapshot. A subsequent live insert clears it.
    this._shadowRemovedIds = null;
  }
  _initProjections() {
    this.projections = this._generateProjections(this.bands);
  }
  _generateProjections(bands) {
    const projections = [];
    for (let b = 0; b < bands; b++) {
      const words = new Uint8Array(this.bitsPerBand);
      const masks = new Int32Array(this.bitsPerBand);
      const pairs = new Int32Array(this.bitsPerBand * 2);
      for (let i = 0; i < this.bitsPerBand; i++) {
        const idx = Math.floor(getRNG().next() * 256);
        const wIdx = idx >> 5;
        const mask = 1 << (idx & 31);
        words[i] = wIdx;
        masks[i] = mask;
        pairs[i * 2] = wIdx;
        pairs[i * 2 + 1] = mask;
      }
      projections.push({ words, masks, pairs });
    }
    return projections;
  }
  _hash(sdr, band) {
    return this._hashWithProjections(sdr, band, this.projections);
  }
  _hashWithProjections(sdr, band, projections) {
    const proj = projections[band];
    if (!proj) return 0;
    const pairs = proj.pairs;
    const sb = sdr.b;
    const bitLen = proj.words.length;
    let h = 0;
    for (let i = 0; i < bitLen; i++) {
      const pIdx = i << 1;
      if ((sb[pairs[pIdx]] & pairs[pIdx + 1]) !== 0) {
        h |= (1 << i);
      }
    }
    return h;
  }
  _hashAll(sdr, outBuf = null) {
    const buf = outBuf || this._hashBuf;
    const sb = sdr.b;
    const projections = this.projections;
    const numBands = this.bands;
    for (let b = 0; b < numBands; b++) {
      const proj = projections[b];
      if (!proj) {
        buf[b] = 0;
        continue;
      }
      const pairs = proj.pairs;
      const bitLen = proj.words.length;
      let h = 0;
      for (let i = 0; i < bitLen; i++) {
        const pIdx = i << 1;
        if ((sb[pairs[pIdx]] & pairs[pIdx + 1]) !== 0) {
          h |= (1 << i);
        }
      }
      buf[b] = h;
    }
    return buf;
  }
  _removeAt(
    b,
    h,
    idx,
    id,
    tables = this.tables,
    locs = this._locs,
    updateDenseBuckets = tables === this.tables
  ) {
    const table = tables[b];
    const bucket = table?.get(h);
    if (!bucket || idx < 0 || idx >= bucket.length) return false;
    const itm = bucket[idx];
    const itmId = (itm && itm.id !== undefined) ? itm.id : itm;
    if (itmId !== id) return false;

    const lastIdx = bucket.length - 1;
    if (idx !== lastIdx) {
      const moved = bucket[lastIdx];
      bucket[idx] = moved;
      const movedId = (moved && moved.id !== undefined) ? moved.id : moved;
      const movedLoc = locs?.get(movedId);
      if (movedLoc && (b << 1) + 1 < movedLoc.length) {
        movedLoc[b << 1] = h;
        movedLoc[(b << 1) + 1] = idx;
      }
    }
    bucket.pop();

    if (bucket.length === 0) {
      table.delete(h);
      if (updateDenseBuckets) this.denseBuckets.delete(`${b}:${h}`);
    } else if (updateDenseBuckets && bucket.length < 3) {
      this.denseBuckets.delete(`${b}:${h}`);
    } else if (updateDenseBuckets && bucket.length < 20) {
      this.denseBuckets.add(`${b}:${h}`);
    }
    return true;
  }

  _removeShadowIdFromBand(b, id) {
    if (!this.shadowTables || !this._shadowLocs) return false;
    const loc = this._shadowLocs.get(id);
    let removed = false;

    if (loc && (b << 1) + 1 < loc.length) {
      const h = loc[b << 1];
      const idx = loc[(b << 1) + 1];
      if (h !== -1 && idx >= 0) {
        removed = this._removeAt(
          b, h, idx, id, this.shadowTables, this._shadowLocs, false
        );
      }
    }

    // Recover from a stale position or an earlier duplicate. Search only this
    // ID's band, and use swap-delete so other shadow location records stay valid.
    const table = this.shadowTables[b];
    for (const [h, bucket] of table.entries()) {
      for (let i = bucket.length - 1; i >= 0; i--) {
        const item = bucket[i];
        const itemId = (item && item.id !== undefined) ? item.id : item;
        if (itemId === id) {
          if (this._removeAt(
            b, h, i, id, this.shadowTables, this._shadowLocs, false
          )) {
            removed = true;
          }
        }
      }
    }
    return removed;
  }
  insert(id, sdr) {
    const pop = (sdr && typeof sdr.popcount === "function") ? sdr.popcount() : 0;
    const sig = sdr ? (((sdr.b[0] ^ sdr.b[3] ^ sdr.b[7]) >>> 0) & 0xFF) : 0;
    const mask = sdr ? ((sdr.b[0] ^ sdr.b[4]) >>> 0) : 0;
    const entry = { id, pop, sig, mask };

    const hashes = (sdr && sdr.b) ? this._hashAll(sdr, this._hashBuf) : null;
    let loc = this._locs.get(id);
    if (!loc || loc.length !== this.bands * 2) {
      loc = new Int32Array(this.bands * 2);
      loc.fill(-1);
      this._locs.set(id, loc);
    }

    for (let b = 0; b < this.bands; b++) {
      const h = hashes ? hashes[b] : 0;
      const off = b << 1;
      const oldH = loc[off];
      const oldIdx = loc[off + 1];

      if (oldH === h && oldIdx >= 0) {
        const existingBucket = this.tables[b].get(h);
        if (existingBucket && oldIdx < existingBucket.length) {
          const itm = existingBucket[oldIdx];
          if (itm && (itm.id !== undefined ? itm.id === id : itm === id)) {
            existingBucket[oldIdx] = entry;
            continue;
          }
        }
      } else if (oldH !== -1 && oldIdx >= 0) {
        this._removeAt(b, oldH, oldIdx, id);
      }

      let bucket = this.tables[b].get(h);
      if (!bucket) {
        bucket = [];
        this.tables[b].set(h, bucket);
      }
      const newIdx = bucket.length;
      bucket.push(entry);
      loc[off] = h;
      loc[off + 1] = newIdx;

      if (bucket.length >= 3 && bucket.length < 20) {
        this.denseBuckets.add(`${b}:${h}`);
      } else if (bucket.length >= 20) {
        this.denseBuckets.delete(`${b}:${h}`);
      }
    }
    if (this.shadowTables) {
      // A live re-insert supersedes a deletion marker from the current rebuild.
      if (this._shadowRemovedIds) this._shadowRemovedIds.delete(id);
      this.insertShadow(id, sdr);
    }
  }
  prepareRebuild(newBands) {
    this.shadowBands = newBands || this.bands;
    this.shadowTables = Array.from(
      { length: this.shadowBands },
      () => new Map(),
    );
    this.shadowProjections = this._generateProjections(this.shadowBands);
    this._shadowLocs = new Map();
    this._shadowRemovedIds = new Set();
  }
  insertShadow(id, sdr) {
    if (!this.shadowTables) return;
    // The rebuild iterates a snapshot of node objects. If a node was deleted
    // after that snapshot was captured, do not resurrect its old entry.
    if (this._shadowRemovedIds?.has(id)) return;

    const pop = (sdr && typeof sdr.popcount === "function") ? sdr.popcount() : 0;
    const sig = sdr ? (((sdr.b[0] ^ sdr.b[3] ^ sdr.b[7]) >>> 0) & 0xFF) : 0;
    const mask = sdr ? ((sdr.b[0] ^ sdr.b[4]) >>> 0) : 0;
    const entry = { id, pop, sig, mask };

    if (!this._shadowLocs) this._shadowLocs = new Map();
    let loc = this._shadowLocs.get(id);
    if (!loc || loc.length !== this.shadowBands * 2) {
      loc = new Int32Array(this.shadowBands * 2);
      loc.fill(-1);
      this._shadowLocs.set(id, loc);
    }

    for (let b = 0; b < this.shadowBands; b++) {
      const h = (sdr && sdr.b)
        ? this._hashWithProjections(sdr, b, this.shadowProjections)
        : 0;
      const off = b << 1;
      const oldH = loc[off];
      const oldIdx = loc[off + 1];

      if (oldH !== -1 && oldIdx >= 0) {
        const oldBucket = this.shadowTables[b].get(oldH);
        const oldItem = oldBucket && oldBucket[oldIdx];
        const oldItemId = (oldItem && oldItem.id !== undefined) ? oldItem.id : oldItem;

        if (oldH === h && oldItemId === id) {
          oldBucket[oldIdx] = entry;
          continue;
        }

        // Hash changes on an update: remove the previous location before
        // inserting the new one. _removeAt keeps a swapped entry's location current.
        this._removeShadowIdFromBand(b, id);
      }

      let bucket = this.shadowTables[b].get(h);
      if (!bucket) {
        bucket = [];
        this.shadowTables[b].set(h, bucket);
      }

      // Recover idempotently if the location record was stale but an entry
      // already exists in the destination bucket.
      let existingIndex = -1;
      for (let i = bucket.length - 1; i >= 0; i--) {
        const item = bucket[i];
        const itemId = (item && item.id !== undefined) ? item.id : item;
        if (itemId === id) {
          if (existingIndex === -1) {
            existingIndex = i;
          } else {
            this._removeAt(
              b, h, i, id, this.shadowTables, this._shadowLocs, false
            );
          }
        }
      }
      if (existingIndex >= 0) {
        bucket = this.shadowTables[b].get(h);
        bucket[existingIndex] = entry;
        loc[off] = h;
        loc[off + 1] = existingIndex;
        continue;
      }

      const newIdx = bucket.length;
      bucket.push(entry);
      loc[off] = h;
      loc[off + 1] = newIdx;
    }
  }
  commitRebuild() {
    if (!this.shadowTables) return;
    this.bands = this.shadowBands;
    this.tables = this.shadowTables;
    this.projections = this.shadowProjections;
    this._locs = this._shadowLocs || new Map();
    this.shadowTables = null;
    this.shadowProjections = null;
    this._shadowLocs = null;
    this._shadowRemovedIds = null;
    this.denseBuckets.clear();
    for (let b = 0; b < this.bands; b++) {
      for (const [h, bucket] of this.tables[b].entries()) {
        if (bucket.length >= 3 && bucket.length < 20) {
          this.denseBuckets.add(`${b}:${h}`);
          if (this.denseBuckets.size >= 512) break;
        }
      }
      if (this.denseBuckets.size >= 512) break;
    }
  }
  remove(id, sdr) {
    const loc = this._locs.get(id);
    if (loc) {
      const limitBands = Math.min(this.bands, loc.length >> 1);
      for (let b = 0; b < limitBands; b++) {
        const off = b << 1;
        const h = loc[off];
        const idx = loc[off + 1];
        if (h !== -1 && idx >= 0) {
          if (!this._removeAt(b, h, idx, id) && sdr && sdr.b) {
            const fallbackH = this._hash(sdr, b);
            const bucket = this.tables[b].get(fallbackH);
            if (bucket) {
              for (let i = bucket.length - 1; i >= 0; i--) {
                const itm = bucket[i];
                const itmId = (itm && itm.id !== undefined) ? itm.id : itm;
                if (itmId === id) this._removeAt(b, fallbackH, i, id);
              }
            }
          }
        }
      }
      this._locs.delete(id);
    } else if (sdr && sdr.b) {
      const hashes = this._hashAll(sdr, this._hashBuf);
      for (let b = 0; b < this.bands; b++) {
        const h = hashes[b];
        const bucket = this.tables[b].get(h);
        if (bucket) {
          for (let i = bucket.length - 1; i >= 0; i--) {
            const itm = bucket[i];
            const itmId = (itm && itm.id !== undefined) ? itm.id : itm;
            if (itmId === id) this._removeAt(b, h, i, id);
          }
        }
      }
    }

    if (this.shadowTables) {
      if (!this._shadowRemovedIds) this._shadowRemovedIds = new Set();
      this._shadowRemovedIds.add(id);
      for (let b = 0; b < this.shadowBands; b++) {
        this._removeShadowIdFromBand(b, id);
      }
      this._shadowLocs?.delete(id);
    }
  }
  query(sdr, limit = 30) {
    const cands = [];
    const seen = new Set();
    const hashes = this._hashBuf;
    const queryPop = (sdr && typeof sdr.popcount === "function") ? sdr.popcount() : 0;
    const querySig = sdr ? (((sdr.b[0] ^ sdr.b[3] ^ sdr.b[7]) >>> 0) & 0xFF) : 0;
    const queryMask = sdr ? ((sdr.b[0] ^ sdr.b[4]) >>> 0) : 0;

    // Vectorized single-pass hash calculation for all bands
    this._hashAll(sdr, hashes);

    for (let b = 0; b < this.bands; b++) {
      this._collect(b, hashes[b], cands, seen, limit, queryPop, querySig, queryMask);
      if (cands.length >= limit * 2) break;
    }
    if (cands.length < limit) {
      for (let b = 0; b < this.bands; b++) {
        const baseH = hashes[b];
        const bitCount = this.bitsPerBand;
        for (let i = 0; i < bitCount; i++) {
          this._collect(b, baseH ^ (1 << i), cands, seen, limit, queryPop, querySig, queryMask);
          if (cands.length >= limit * 3) break;
        }
        if (cands.length >= limit * 3) break;
      }
    }
    cands.sort((a, b) => b.score - a.score);
    return cands.slice(0, limit * 2).map((c) => c.id);
  }
  _collect(b, h, cands, seen, limit, queryPop = 0, querySig = 0, queryMask = 0) {
    const bucket = this.tables[b].get(h);
    if (bucket) {
      const len = bucket.length;
      for (let i = 0; i < len; i++) {
        const item = bucket[i];
        const id = (item && item.id !== undefined) ? item.id : item;
        if (!seen.has(id)) {
          // Multi-Resolution Bit-Sign & Popcount Early-Pruning with O(1) BYTE_POPCOUNT Table Lookup
          if (item && item.pop !== undefined && queryPop > 0) {
            const popDelta = Math.abs(item.pop - queryPop);
            // Hamming distance is lower bounded by popcount delta
            if (popDelta > 64) continue;
          }
          if (item && item.sig !== undefined && querySig > 0) {
            const sigDiff = (item.sig ^ querySig) & 0xFF;
            if (BYTE_POPCOUNT[sigDiff] > 6) continue;
          }
          seen.add(id);
          const score = (item && item.mask !== undefined && queryMask !== 0)
            ? Sys.pc32(queryMask & item.mask)
            : 0;
          cands.push({ id, score });
          if (cands.length >= limit * 4) return;
        }
      }
    }
  }
  resize(newBands) {
    const targetBands = Math.max(1, Math.min(16, newBands));
    if (targetBands === this.bands) return;
    this.prepareRebuild(targetBands);
  }
  clear() {
    this.tables.forEach((t) => t.clear());
    this._locs.clear();
    if (this._shadowLocs) this._shadowLocs.clear();
    this._insCount = 0;
    this.denseBuckets.clear();
  }
  get totalBuckets() {
    return this.tables.reduce((s, t) => s + t.size, 0);
  }
}

export class HierarchicalLSHIndex {
  constructor(
    levels = [
      { bands: 8, bits: 14 },
      { bands: 4, bits: 10 },
      { bands: 2, bits: 6 },
    ],
  ) {
    this.levels = levels.map((l) => new LSHIndex(l.bands, l.bits));
  }
  insert(id, sdr) {
    for (let l of this.levels) l.insert(id, sdr);
  }

  prepareRebuild() {
    for (let l of this.levels) l.prepareRebuild();
  }
  insertShadow(id, sdr) {
    for (let l of this.levels) l.insertShadow(id, sdr);
  }
  commitRebuild() {
    for (let l of this.levels) l.commitRebuild();
  }
  remove(id, sdr) {
    for (let l of this.levels) l.remove(id, sdr);
  }
  query(sdr, limit = 30) {
    const cands = [];
    const seen = new Set();
    // Coarse-to-fine multi-resolution cascade: Fine -> Medium -> Coarse
    for (let i = 0; i < this.levels.length; i++) {
      const levelCands = this.levels[i].query(sdr, limit);
      for (let j = 0; j < levelCands.length; j++) {
        const c = levelCands[j];
        if (!seen.has(c)) {
          seen.add(c);
          cands.push(c);
        }
      }
      if (cands.length >= limit) break;
    }
    return cands.slice(0, limit);
  }
  clear() {
    for (let l of this.levels) l.clear();
  }
  _hash(sdr, band = 0) {
    if (this.levels && this.levels[0] && typeof this.levels[0]._hash === "function") {
      return this.levels[0]._hash(sdr, band);
    }
    return 0;
  }
  get tables() {
    return this.levels && this.levels[0] ? this.levels[0].tables : [];
  }
  get denseBuckets() {
    return this.levels && this.levels[0] ? this.levels[0].denseBuckets : new Set();
  }
  get totalBuckets() {
    return this.levels.reduce((sum, l) => sum + l.totalBuckets, 0);
  }
}

/**
 * Step 176: Inverted Index for Hybrid Retrieval.
 * Maps keywords to a list of entity IDs for high-speed lookup.
 */
export class InvertedIndex {
  constructor() {
    this.index = new Map(); // word -> FastBitSet
    this.idMap = new Map(); // id -> bitIndex
    this.revIdMap = [];
  }

  _getBitIdx(id) {
    if (!this.idMap.has(id)) {
      const idx = this.revIdMap.length;
      this.idMap.set(id, idx);
      this.revIdMap.push(id);
      return idx;
    }
    return this.idMap.get(id);
  }

  add(id, text) {
    if (!text) return;
    const bitIdx = this._getBitIdx(id);
    const tokens = text.toLowerCase().split(/[^a-z0-9]+/);
    for (const t of tokens) {
      if (t.length < 3) continue;
      if (!this.index.has(t)) this.index.set(t, new FastBitSet(10000));
      this.index.get(t).set(bitIdx);
    }
  }

  query(text, maxMatches = 30) {
    if (!text) return [];
    const tokens = text.toLowerCase().split(/[^a-z0-9]+/);
    let results = null;
    for (const t of tokens) {
      if (t.length < 3) continue;
      const matches = this.index.get(t);
      if (!matches) continue;
      if (results === null) {
        results = new FastBitSet(10000);
        results.unionMut(matches);
      } else {
        results.intersectionMut(matches);
      }
    }

    if (!results) return [];
    const ids = [];
    const len = this.revIdMap.length;
    for (let i = 0; i < len; i++) {
      if (results.has(i)) {
        ids.push(this.revIdMap[i]);
        if (ids.length >= maxMatches) break;
      }
    }
    return ids;
  }

  remove(id) {
    const bitIdx = this.idMap.get(id);
    if (bitIdx === undefined) return;
    for (const bits of this.index.values()) {
      bits.clear(bitIdx);
    }
  }

  clear() {
    this.index.clear();
    this.idMap.clear();
    this.revIdMap = [];
  }
}



/**
 * Sparse Distributed Representation (SDR)
 * @typedef {Object} SDRType
 * @property {Uint32Array} b - Active bits
 * @property {Uint32Array} i - Inhibitory bits
 * @property {BigUint64Array} b64 - 64-bit view
 * @property {BigUint64Array} i64 - 64-bit view
 * @property {number} modality - Sensory modality
 * @property {number} complexity - Shannon entropy approx
 */

/**
 * @implements {SDRType}
 */
/**
 * Sparse Distributed Representation (SDR).
 * Core holographic memory primitive.
 */
export class SDR {
  static _bufferPool = new (typeof SharedArrayBuffer !== "undefined" ? SharedArrayBuffer : ArrayBuffer)(8192 * 8 * 4 * 2); // 8192 SDRs, 8 Uint32s per b and i arrays
  static _bufferOffset = 0;

  constructor() {
    if (SDR._bufferOffset < 8192) {
      const byteOffset = SDR._bufferOffset * 8 * 4 * 2;
      this.b = new Uint32Array(SDR._bufferPool, byteOffset, 8);
      this.i = new Uint32Array(SDR._bufferPool, byteOffset + 8 * 4, 8);
      SDR._bufferOffset++;
    } else {
      this.b = new Uint32Array(8);
      this.i = new Uint32Array(8);
    }
    this.modality = 0;
    this.complexity = 0.5;
    this._pop = -1;
    this.phases = new Float32Array(8);
    for (let p = 0; p < 8; p++) {
      this.phases[p] = ((this.b[p] & 0xffff) / 65535.0) * Math.PI * 2.0;
    }
  }


  static _pool = [];
  static _poolMax = 8192;
  static _wasmModule = null;
  static WASM_ENABLED = false;

  static async initWasm(wasmPath = null) {
    if (SDR.WASM_ENABLED && SDR._wasmModule) return true;
    if (typeof fetch !== "function" || typeof WebAssembly === "undefined") {
      SDR._wasmModule = null;
      SDR.WASM_ENABLED = false;
      return false;
    }

    const candidates = [];
    if (wasmPath) candidates.push(wasmPath);
    if (typeof document !== "undefined" && document.baseURI) {
      // Raw source-branch Pages serves public/ as a visible folder. Vite copies
      // public/ contents to the site root for a compiled deployment.
      candidates.push(new URL("public/simd.wasm", document.baseURI).href);
      candidates.push(new URL("simd.wasm", document.baseURI).href);
    } else {
      candidates.push("public/simd.wasm", "simd.wasm");
    }

    for (const url of [...new Set(candidates)]) {
      try {
        const response = await fetch(url);
        if (!response.ok) continue;

        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (
          bytes.length < 8 ||
          bytes[0] !== 0x00 ||
          bytes[1] !== 0x61 ||
          bytes[2] !== 0x73 ||
          bytes[3] !== 0x6d
        ) {
          continue;
        }

        const module = await WebAssembly.instantiate(buffer, {});
        const exports = module.instance.exports;
        const hasCallableExport = Object.values(exports).some(
          (value) => typeof value === "function"
        );

        // An empty, valid WASM module is not a SIMD accelerator. Do not mark
        // acceleration enabled unless the module exposes callable operations.
        if (!hasCallableExport) {
          console.warn(
            `WASM module at ${url} has no callable exports; native JS/SWAR remains active.`
          );
          // This repository currently carries an empty WASM shell, not a SIMD
          // implementation. Do not fetch a second, known-missing deployment path.
          SDR._wasmModule = null;
          SDR.WASM_ENABLED = false;
          return false;
        }

        SDR._wasmModule = exports;
        SDR.WASM_ENABLED = true;
        return true;
      } catch (error) {
        console.warn(`WASM candidate failed (${url}); trying the next path.`, error);
      }
    }

    SDR._wasmModule = null;
    SDR.WASM_ENABLED = false;
    return false;
  }

  static {
    for (let i = 0; i < 2048; i++) {
      const s = new SDR();
      s._pooled = true;
      SDR._pool.push(s);
    }
  }

  /**
   * Fast Walsh-Hadamard Transform (FWHT) - O(N log N)
   * Pre-quantization conditioning to smear signal and outliers.
   */
  static fwht(a) {
    const n = a.length;
    for (let h = 1; h < n; h <<= 1) {
      for (let i = 0; i < n; i += h << 1) {
        for (let j = i; j < i + h; j++) {
          const x = a[j];
          const y = a[j + h];
          a[j] = x + y;
          a[j + h] = x - y;
        }
      }
    }
  }

  /**
   * Acquire a pre-allocated SDR from the memory pool.
   * @returns {SDR} An initialized SDR instance.
   */
  static acquire() {
    if (SDR._pool.length > 0) {
      const s = SDR._pool.pop();
      s._pooled = false;
      s.modality = 0;
      s.complexity = 0.5;
      s._pop = -1;
      s.b.fill(0);
      s.i.fill(0);
      return s;
    }
    const s = new SDR();
    s._pooled = false;
    return s;
  }

  /**
   * Binds two SDRs via XOR vector symbolic architecture.
   * @param {SDR} a
   * @param {SDR} b
   * @returns {SDR} Bound SDR instance
   */
  static bind(a, b) {
    if (!a) return b ? b.clone() : SDR.acquire();
    if (!b) return a.clone();
    return a.bind(b);
  }
  static release(sdr) {
    if (sdr && sdr instanceof SDR && !sdr._pooled && SDR._pool.length < SDR._poolMax) {
      sdr._pooled = true;
      SDR._pool.push(sdr);
    }
  }

  /**
   * Performs majority-vote de-aliasing across superposed SDRs.
   * Cancels out spurious bit-collision noise in vector symbolic hyperdimensional bundles.
   * Synergistic Intelligence Application: Bitwise SWAR Consensus
   * O(1) complexity for triad bundles (analogies) and O(Sparsity) for large bundles.
   */
  static dealias(sdrs, thresholdRatio = 0.5) {
    const out = SDR.acquire();
    if (!sdrs || sdrs.length === 0) return out;
    if (sdrs.length === 1) {
      out.copyFrom(sdrs[0]);
      return out;
    }
    
    // Fast path for Analogies (Triad consensus)
    if (sdrs.length === 3 && thresholdRatio <= 0.67) {
      const a = sdrs[0].b, b = sdrs[1].b, c = sdrs[2].b;
      for (let w = 0; w < 8; w++) {
        out.b[w] = ((a[w] & b[w]) | (b[w] & c[w]) | (c[w] & a[w])) >>> 0;
      }
      return out;
    }
    
    // Fast path for 2-bundles
    if (sdrs.length === 2) {
      const a = sdrs[0].b, b = sdrs[1].b;
      const isAnd = thresholdRatio > 0.5;
      for (let w = 0; w < 8; w++) {
        out.b[w] = (isAnd ? (a[w] & b[w]) : (a[w] | b[w])) >>> 0;
      }
      return out;
    }

    // Sparse SWAR counting for larger bundles
    const threshold = Math.ceil(sdrs.length * thresholdRatio);
    const counts = new Uint8Array(256);
    
    for (let i = 0; i < sdrs.length; i++) {
      const b = sdrs[i].b;
      for (let w = 0; w < 8; w++) {
        let word = b[w];
        while (word !== 0) {
          const lsb = word & -word;
          const bit = 31 - Math.clz32(lsb);
          counts[w * 32 + bit]++;
          word ^= lsb;
        }
      }
    }
    
    for (let w = 0; w < 8; w++) {
      let wordRes = 0;
      const offset = w * 32;
      for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
        if (counts[offset + bitIdx] >= threshold) {
          wordRes |= (1 << bitIdx);
        }
      }
      out.b[w] = wordRes >>> 0;
    }
    return out;
  }
  static withTemp(fn) {
    const s = SDR.acquire();
    try {
      return fn(s);
    } finally {
      SDR.release(s);
    }
  }
  static async withTempAsync(fn) {
    const s = SDR.acquire();
    try {
      return await fn(s);
    } finally {
      SDR.release(s);
    }
  }

  static from(other) {
    const s = SDR.acquire();
    s.b.set(other.b);if (other.i) s.i.set(other.i);s.modality = other.modality || 0;
    s.complexity = other.complexity || 0.5;
    return s;
  }
  static overlap(a, b) {
    if (!a || !b) return 0;
    return a.intersectionCount(b);
  }
  copyFrom(other) {
    this.b.set(other.b);
    if (other.i) this.i.set(other.i);
  }
  
  clone() {
    return SDR.from(this);
  }
  set(bitIndex) {
    if (bitIndex >= 0 && bitIndex < 256) {
      this.b[bitIndex >> 5] |= 1 << (bitIndex & 31);
      this._pop = -1;
    }
    return this;
  }
  setBit(bitIndex) {
    return this.set(bitIndex);
  }
  clear(bitIndex) {
    if (bitIndex === undefined) {
      this.b.fill(0);
      this._pop = 0;
      return this;
    }
    if (bitIndex >= 0 && bitIndex < 256) {
      this.b[bitIndex >> 5] &= ~(1 << (bitIndex & 31));
      this._pop = -1;
    }
    return this;
  }
  has(bitIndex) {
    if (bitIndex >= 0 && bitIndex < 256) {
      return ((this.b[bitIndex >> 5] >>> (bitIndex & 31)) & 1) !== 0;
    }
    return false;
  }
  orMut(o) {
    Bitwise.or(this.b, o.b, this.b);
    return this.sparsify();
  }
  blendMut(o, alpha = 0.2) {
    const ob = o.b;
    const mb = this.b;
    const hash = this.hash();
    const mask0 = Sys.bitwiseSample(hash ^ 0, alpha);
    const mask1 = Sys.bitwiseSample(hash ^ 1, alpha);
    const mask2 = Sys.bitwiseSample(hash ^ 2, alpha);
    const mask3 = Sys.bitwiseSample(hash ^ 3, alpha);
    const mask4 = Sys.bitwiseSample(hash ^ 4, alpha);
    const mask5 = Sys.bitwiseSample(hash ^ 5, alpha);
    const mask6 = Sys.bitwiseSample(hash ^ 6, alpha);
    const mask7 = Sys.bitwiseSample(hash ^ 7, alpha);

    mb[0] = ((mb[0] & ~mask0) | (ob[0] & mask0)) >>> 0;
    mb[1] = ((mb[1] & ~mask1) | (ob[1] & mask1)) >>> 0;
    mb[2] = ((mb[2] & ~mask2) | (ob[2] & mask2)) >>> 0;
    mb[3] = ((mb[3] & ~mask3) | (ob[3] & mask3)) >>> 0;
    mb[4] = ((mb[4] & ~mask4) | (ob[4] & mask4)) >>> 0;
    mb[5] = ((mb[5] & ~mask5) | (ob[5] & mask5)) >>> 0;
    mb[6] = ((mb[6] & ~mask6) | (ob[6] & mask6)) >>> 0;
    mb[7] = ((mb[7] & ~mask7) | (ob[7] & mask7)) >>> 0;

    return this.sparsify();
  }
  delta(other) {
    const s = SDR.acquire();
    const tb = this.b;
    const ob = other.b;
    const sb = s.b;
    sb[0] = (tb[0] ^ ob[0]) & ob[0];
    sb[1] = (tb[1] ^ ob[1]) & ob[1];
    sb[2] = (tb[2] ^ ob[2]) & ob[2];
    sb[3] = (tb[3] ^ ob[3]) & ob[3];
    sb[4] = (tb[4] ^ ob[4]) & ob[4];
    sb[5] = (tb[5] ^ ob[5]) & ob[5];
    sb[6] = (tb[6] ^ ob[6]) & ob[6];
    sb[7] = (tb[7] ^ ob[7]) & ob[7];
    return s;
  }
  matchesCategory(mask) {
    return (this.b[0] & mask) !== 0;
  }

  // Step 140: Sparsity Enforcement (Bug 24)
  static TARGET_SPARSITY = 0.06; // ~15 bits out of 256
  static MAX_BITS = 20;

  sparsify(maxBits = null) {
    if (maxBits === null) {
      maxBits = Math.floor(10 + this.complexity * 30);
    }
    const count = this.popcount();
    if (count <= maxBits) return this;

    if (!SDR._rankOrder) {
      const hashes = new Uint32Array(256);
      let seed = 0x811c9dc5;
      for (let i = 0; i < 256; i++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        hashes[i] = seed >>> 0;
      }
      SDR._rankOrder = new Uint16Array(256);
      for (let i = 0; i < 256; i++) SDR._rankOrder[i] = i;
      SDR._rankOrder.sort((a, b) => hashes[a] - hashes[b]);
    }

    if (!SDR._sparsifyBuffer) {
      SDR._sparsifyBuffer = new Uint32Array(8);
    }
    const newB = SDR._sparsifyBuffer;
    newB[0] = 0; newB[1] = 0; newB[2] = 0; newB[3] = 0;
    newB[4] = 0; newB[5] = 0; newB[6] = 0; newB[7] = 0;

    let added = 0;
    for (let i = 0; i < 256 && added < maxBits; i++) {
      const bit = SDR._rankOrder[i];
      const wordIdx = bit >> 5;
      const bitIdx = bit & 31;
      if ((this.b[wordIdx] >>> bitIdx) & 1) {
        newB[wordIdx] |= 1 << bitIdx;
        added++;
      }
    }

    this.b[0] = newB[0];
    this.b[1] = newB[1];
    this.b[2] = newB[2];
    this.b[3] = newB[3];
    this.b[4] = newB[4];
    this.b[5] = newB[5];
    this.b[6] = newB[6];
    this.b[7] = newB[7];

    Sys.trackSDR(this.b);
    return this;
  }

  /**
   * Turbo-Quantum Sign-Binarization (Sign-TQ)
   * Converts a high-precision vector (e.g. counts buffer) into a 1-bit SDR using QJL principles.
   */
  static signBinarize(vector, targetSDR, useHadamard = true) {
    if (useHadamard) {
      SDR.fwht(vector);
    }

    targetSDR.b.fill(0);
    targetSDR.i.fill(0);

    for (let i = 0; i < 8; i++) {
      let bv = 0,
        iv = 0;
      const offset = i << 5;
      for (let j = 0; j < 32; j++) {
        const val = vector[offset + j];
        if (val > 0) bv |= 1 << j;
        else if (val < 0) iv |= 1 << j;
      }
      targetSDR.b[i] = bv >>> 0;
      targetSDR.i[i] = iv >>> 0;
    }
    return targetSDR;
  }

  static simHash(text) {
    if (!SDR._cache) SDR._cache = new Map();
    const cached = SDR._cache.get(text);
    if (cached) {
      SDR._cache.delete(text);
      SDR._cache.set(text, cached);
      return SDR.from(cached);
    }

    const s = SDR.acquire();
    SDR.simHashMut(text, s);

    if (SDR._cache.size >= 1024) {
      const firstKey = SDR._cache.keys().next().value;
      const oldestSdr = SDR._cache.get(firstKey);
      SDR._cache.delete(firstKey);
      if (oldestSdr) SDR.release(oldestSdr);
    }
    SDR._cache.set(text, s.clone());
    return s;
  }

  static simHashMut(text, targetSDR) {
    let tokens = Array.isArray(text)
      ? text
      : Sys.tokenize(String(text).toLowerCase()).filter(
          (t) => !Sys.stopWords.has(t),
        );
    if (tokens.length > 256) {
      tokens = tokens.slice(0, 256);
    }
    const n = tokens.length;
    if (n === 0) {
      targetSDR.b.fill(0);
      return targetSDR;
    }

    targetSDR.complexity = Math.min(1.0, n * 0.1 + 0.3);

    // ROI: Bit-Parallel Hash Accumulation using a pool-allocated Bitsliced Bank
    if (!SDR._simBank)
      SDR._simBank = Array.from({ length: 12 }, () => new Uint32Array(8));
    for (let i = 0; i < 12; i++) SDR._simBank[i].fill(0);

    if (!SDR._simTempHash) {
      SDR._simTempHash = new Uint32Array(8);
    }
    const tempHash = SDR._simTempHash;
    const seeds = [
      0x1337, 0xbabe, 0xdead, 0xbeef, 0xcafe, 0xface, 0xfeed, 0xbad1,
    ];

    for (let t of tokens) {
      for (let i = 0; i < 8; i++) {
        tempHash[i] = Sys.murmur32(t, seeds[i]);
      }
      Bitwise.bitslicedAdd(SDR._simBank, tempHash);
    }

    let maxBits = Math.floor(10 + targetSDR.complexity * 30);
    Bitwise.bitslicedKWinners(SDR._simBank, maxBits, targetSDR.b);

    return targetSDR;
  }
  static clearSimHashCache() {
    if (SDR._cache) {
      for (const s of SDR._cache.values()) {
        SDR.release(s);
      }
      SDR._cache.clear();
    }
  }
  repair(transformer, contextSDR, threshold = 0.5) {
    if (!transformer || !contextSDR) return this;
    const prediction = transformer.predict(contextSDR);
    // Bundle the observed SDR with the prediction to "clean" it
    // This keeps bits that are both observed and predicted,
    // and potentially adds bits that are strongly predicted but missing.
    const repaired = SDR.bundle([this, prediction], threshold);
    this.b.set(repaired.b);
    this.i.set(repaired.i);
    return this;
  }

  /**
   * Fast Bitwise Majority Gate for 3 SDRs.
   * ROI: Extremely fast semantic bundling using optimized Sys call.
   */
  static fastMajority3(a, b, c) {
    const s = SDR.acquire();
    Bitwise.majority3(a.b, b.b, c.b, s.b);
    return s.sparsify();
  }

  /**
   * Fast Bitwise Majority Gate for 7 SDRs.
   * ROI: Extremely fast consensus using optimized Bitwise call.
   */
  static fastMajority7(sdrs) {
    const s = SDR.acquire();
    if (sdrs.length < 7) return SDR.bundle(sdrs, 0.5);
    Bitwise.majority7(
      sdrs.map((sdr) => sdr.b),
      s.b,
    );
    return s.sparsify();
  }

  /**
   * Estimates Bitwise Entropy.
   * ROI: Detects if an SDR is over-saturated (noise) or under-saturated (dead).
   */
  entropy() {
    return Bitwise.entropy(this.b);
  }

  /**
   * Entropy-Guided Adaptive Sparsification.
   * ROI: Dynamically adjusts sparsity to maintain information density.
   * Based on Shannon entropy of the bit distribution.
   */
  adaptiveSparsify() {
    const h = this.entropy();
    // Target higher sparsity for high-entropy (noisy) signals
    const targetN = Math.floor(Sys.clamp(h * 40, 20, 80));
    return this.sparsify(targetN);
  }

  /**
   * Informational Sparsification.
   * ROI: Prunes "common" bits to maximize information gain.
   * Acts as a bitwise TF-IDF mechanism.
   */
  informationalSparsify(maxBits = 40) {
    const count = this.popcount();
    if (count <= maxBits) return this;

    if (!SDR._infoBitsArray) {
      SDR._infoBitsArray = new Uint16Array(256);
    }
    const bits = SDR._infoBitsArray;
    let idx = 0;
    for (let i = 0; i < 8; i++) {
      let w = this.b[i];
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        bits[idx++] = (i << 5) + bit;
        w = (w & (w - 1)) >>> 0;
      }
    }

    // Sort by global frequency (ascending: rare first) using a subarray view
    const activeBits = bits.subarray(0, count);
    activeBits.sort((a, b) => Sys.globalBitStats[a] - Sys.globalBitStats[b]);

    if (!SDR._sparsifyBuffer) {
      SDR._sparsifyBuffer = new Uint32Array(8);
    }
    const newB = SDR._sparsifyBuffer;
    newB[0] = 0; newB[1] = 0; newB[2] = 0; newB[3] = 0;
    newB[4] = 0; newB[5] = 0; newB[6] = 0; newB[7] = 0;

    for (let i = 0; i < maxBits; i++) {
      const bit = activeBits[i];
      newB[bit >> 5] |= 1 << (bit & 31);
    }

    this.b[0] = newB[0];
    this.b[1] = newB[1];
    this.b[2] = newB[2];
    this.b[3] = newB[3];
    this.b[4] = newB[4];
    this.b[5] = newB[5];
    this.b[6] = newB[6];
    this.b[7] = newB[7];

    Sys.trackSDR(this.b);
    return this;
  }

  /**
   * Returns an array of bit indices (0..255) that are set in this SDR.
   * @returns {number[]}
   */
  getActiveBits() {
    const bits = [];
    for (let i = 0; i < 8; i++) {
      let w = this.b[i];
      while (w !== 0) {
        const bit = Sys.ctz32(w);
        bits.push((i << 5) + bit);
        w = (w & (w - 1)) >>> 0;
      }
    }
    return bits;
  }

  getOnBits() {
    return this.getActiveBits();
  }

  /**
   * Samples a random bit index that is currently SET in this SDR.
   */
  pickRandomBit(seed) {
    const count = this.popcount();
    if (count === 0) return -1;
    let s = seed !== undefined ? seed : (getRNG().next() * 0xffffffff) >>> 0;
    const targetRank = (s % count) + 1;
    return Bitwise.calcSelect(this.b, targetRank);
  }

  bitwiseEliminationMut(failureSDR) {
    Bitwise.bitwiseElimination(this.b, failureSDR.b, this.b);
    return this;
  }

  bitwiseBooleanConstraintPropagationMut(constraintsSDR) {
    Bitwise.bitwiseBooleanConstraintPropagation(
      this.b,
      constraintsSDR.b,
      this.b,
    );
    return this;
  }

  bitwiseTruthSynthesisMut(provenFactsSDR) {
    Bitwise.bitwiseTruthSynthesis(this.b, provenFactsSDR.b, this.b);
    return this;
  }

  bitwiseMethodOfAgreementMut(factSDR) {
    Bitwise.bitwiseMethodOfAgreement(this.b, factSDR.b, this.b);
    return this;
  }

  bitwiseHypotheticalSyllogismMut(implSDR2) {
    Bitwise.bitwiseHypotheticalSyllogism(this.b, implSDR2.b, this.b);
    return this;
  }

  bitwiseAbductiveReasoningMut(implSDR) {
    Bitwise.bitwiseAbductiveReasoning(this.b, implSDR.b, this.b);
    return this;
  }

  bitwiseMethodOfDifferenceMut(factSDR) {
    Bitwise.bitwiseMethodOfDifference(this.b, factSDR.b, this.b);
    return this;
  }

  /**
   * Semantic Inversion: Inverts the bits within the active conceptual sub-space.
   * Helps in learning from failure when a fact was reversed.
   */
  bitwiseInversionMut(maskSDR) {
    const mb = this.b;
    if (maskSDR) {
      const ob = maskSDR.b;
      mb[0] ^= ob[0];
      mb[1] ^= ob[1];
      mb[2] ^= ob[2];
      mb[3] ^= ob[3];
      mb[4] ^= ob[4];
      mb[5] ^= ob[5];
      mb[6] ^= ob[6];
      mb[7] ^= ob[7];
    } else {
      mb[0] = ~mb[0];
      mb[1] = ~mb[1];
      mb[2] = ~mb[2];
      mb[3] = ~mb[3];
      mb[4] = ~mb[4];
      mb[5] = ~mb[5];
      mb[6] = ~mb[6];
      mb[7] = ~mb[7];
    }
    return this;
  }

  /**
   * Semantic Convolution (Bitwise Dilation).
   * Blurs the SDR by binding it with its own shifted versions.
   * ROI: Increases error tolerance in memory lookups.
   */
  dilate(radius = 1) {
    const s = this.clone();
    for (let i = 1; i <= radius; i++) {
      const left = this.circShift(i);
      const right = this.circShift(256 - i);
      for (let j = 0; j < 8; j++) {
        s.b[j] |= left.b[j] | right.b[j];
      }
      SDR.release(left);
      SDR.release(right);
    }
    return s.sparsify();
  }

  /**
   * Morphological Erosion
   * Removes isolated semantic features, amplifying the core structure.
   * Useful for strict categorization matching.
   */
  erode(radius = 1) {
    const s = this.clone();
    for (let i = 1; i <= radius; i++) {
      const left = this.circShift(i);
      const right = this.circShift(256 - i);
      for (let j = 0; j < 8; j++) {
        s.b[j] &= left.b[j] & right.b[j];
      }
      SDR.release(left);
      SDR.release(right);
    }
    return s; // Erode tends to reduce bits, no need to sparsify further usually
  }

  /**
   * Bitwise Internal Entropy (Structural Complexity)
   * ROI: Measures how "fractal" the bit distribution is by comparing it to shifted versions.
   */
  structuralComplexity() {
    let score = 0;
    for (const shift of [7, 13, 29, 67, 127]) {
      const shifted = this.circShift(shift);
      score += this.cosine(shifted);
      SDR.release(shifted);
    }
    return score / 5;
  }

  /**
   * Bitwise Hyper-Projection.
   * ROI: Projects the 256-bit space into a 1024-bit virtual space using bitwise mappings.
   * Useful for extreme-resolution classification.
   */
  project(seeds = [0x1337, 0xcafe, 0xdead, 0xbeef]) {
    const out = new Uint32Array(32); // 1024 bits
    for (let i = 0; i < seeds.length; i++) {
      const permuted = this.circShift(seeds[i] & 255);
      for (let j = 0; j < 8; j++) {
        out[i * 8 + j] = permuted.b[j];
      }
      SDR.release(permuted);
    }
    return out;
  }

  static getStaticBitBank() {
    if (!SDR._staticBitBank) {
      SDR._staticBitBank = Array.from({ length: 8 }, () => new Uint32Array(8));
    }
    const bank = SDR._staticBitBank;
    for (let i = 0; i < 8; i++) {
      bank[i].fill(0);
    }
    return bank;
  }

  static centroid(sdrs) {
    if (!sdrs || sdrs.length === 0) return SDR.acquire();
    const validSdrs = [];
    for (let i = 0; i < sdrs.length; i++) {
      if (sdrs[i] && sdrs[i].b) {
        validSdrs.push(sdrs[i]);
      }
    }
    const s = SDR.acquire();
    if (validSdrs.length === 0) return s;

    // Use bitsliced K-winners to perfectly preserve dimensional
    // exact representation and avoid sparse space dilution
    const bitBank = SDR.getStaticBitBank();
    for (const valid of validSdrs) {
      Bitwise.bitslicedAdd(bitBank, valid.b);
    }

    // We assume 24 is our ideal system sparsity target for exact semantic representation
    Bitwise.bitslicedKWinners(bitBank, 24, s.b);
    return s.adaptiveSparsify();
  }
  static bundle(sdrs, threshold = 0.5) {
    if (!sdrs || sdrs.length === 0) return SDR.acquire();
    const validSdrs = sdrs.filter((s) => s && s.b);
    if (validSdrs.length === 0) return SDR.acquire();

    const s = SDR.acquire();
    const nThreshold = Math.ceil(threshold * validSdrs.length);
    Bitwise.populationDensitySDR(validSdrs, nThreshold, s.b);
    return s.adaptiveSparsify();
  }

  static superposeSparsify(sdrs, k = 24) {
    if (!sdrs || sdrs.length === 0) return SDR.acquire();
    if (sdrs.length === 1) return sdrs[0].clone();

    // Bitsliced accumulator guarantees perfect dimensional tracking
    // Up to 255 parallel SDR superpositions without overflow
    const bitBank = SDR.getStaticBitBank();
    for (const sdr of sdrs) {
      if (sdr && sdr.b) {
        Bitwise.bitslicedAdd(bitBank, sdr.b);
      }
    }

    const s = SDR.acquire();
    // K-Winners enforces strict population density natively
    Bitwise.bitslicedKWinners(bitBank, k, s.b);
    return s.adaptiveSparsify(); // Fallback safety limit
  }

  rotate(bits) {
    SDR.withTemp((temp) => {
      this.circShiftMut(bits, temp);
      this.b.set(temp.b);
    });
    return this;
  }

  circularShift(bits) {
    return this.rotate(bits);
  }

  circShift(bits) {
    bits = bits & 255;
    if (bits === 0) return this.clone();
    const s = SDR.acquire();
    const ws = bits >> 5;
    const bs = bits & 31;
    const tb = this.b;
    const sb = s.b;
    if (bs === 0) {
      sb[0] = tb[(0 - ws + 8) & 7];
      sb[1] = tb[(1 - ws + 8) & 7];
      sb[2] = tb[(2 - ws + 8) & 7];
      sb[3] = tb[(3 - ws + 8) & 7];
      sb[4] = tb[(4 - ws + 8) & 7];
      sb[5] = tb[(5 - ws + 8) & 7];
      sb[6] = tb[(6 - ws + 8) & 7];
      sb[7] = tb[(7 - ws + 8) & 7];
    } else {
      const invBs = 32 - bs;
      const s0 = (0 - ws + 8) & 7;
      const p0 = (s0 - 1 + 8) & 7;
      const s1 = (1 - ws + 8) & 7;
      const p1 = (s1 - 1 + 8) & 7;
      const s2 = (2 - ws + 8) & 7;
      const p2 = (s2 - 1 + 8) & 7;
      const s3 = (3 - ws + 8) & 7;
      const p3 = (s3 - 1 + 8) & 7;
      const s4 = (4 - ws + 8) & 7;
      const p4 = (s4 - 1 + 8) & 7;
      const s5 = (5 - ws + 8) & 7;
      const p5 = (s5 - 1 + 8) & 7;
      const s6 = (6 - ws + 8) & 7;
      const p6 = (s6 - 1 + 8) & 7;
      const s7 = (7 - ws + 8) & 7;
      const p7 = (s7 - 1 + 8) & 7;
      sb[0] = ((tb[s0] << bs) | (tb[p0] >>> invBs)) >>> 0;
      sb[1] = ((tb[s1] << bs) | (tb[p1] >>> invBs)) >>> 0;
      sb[2] = ((tb[s2] << bs) | (tb[p2] >>> invBs)) >>> 0;
      sb[3] = ((tb[s3] << bs) | (tb[p3] >>> invBs)) >>> 0;
      sb[4] = ((tb[s4] << bs) | (tb[p4] >>> invBs)) >>> 0;
      sb[5] = ((tb[s5] << bs) | (tb[p5] >>> invBs)) >>> 0;
      sb[6] = ((tb[s6] << bs) | (tb[p6] >>> invBs)) >>> 0;
      sb[7] = ((tb[s7] << bs) | (tb[p7] >>> invBs)) >>> 0;
    }
    return s;
  }
  circShiftMut(bits, targetSDR) {
    bits = bits & 255;
    const tb = this.b;
    const targetB = targetSDR.b;
    if (bits === 0) {
      targetB[0] = tb[0];
      targetB[1] = tb[1];
      targetB[2] = tb[2];
      targetB[3] = tb[3];
      targetB[4] = tb[4];
      targetB[5] = tb[5];
      targetB[6] = tb[6];
      targetB[7] = tb[7];
      return targetSDR;
    }
    const ws = bits >> 5;
    const bs = bits & 31;
    if (bs === 0) {
      targetB[0] = tb[(0 - ws + 8) & 7];
      targetB[1] = tb[(1 - ws + 8) & 7];
      targetB[2] = tb[(2 - ws + 8) & 7];
      targetB[3] = tb[(3 - ws + 8) & 7];
      targetB[4] = tb[(4 - ws + 8) & 7];
      targetB[5] = tb[(5 - ws + 8) & 7];
      targetB[6] = tb[(6 - ws + 8) & 7];
      targetB[7] = tb[(7 - ws + 8) & 7];
    } else {
      const invBs = 32 - bs;
      const s0 = (0 - ws + 8) & 7;
      const p0 = (s0 - 1 + 8) & 7;
      const s1 = (1 - ws + 8) & 7;
      const p1 = (s1 - 1 + 8) & 7;
      const s2 = (2 - ws + 8) & 7;
      const p2 = (s2 - 1 + 8) & 7;
      const s3 = (3 - ws + 8) & 7;
      const p3 = (s3 - 1 + 8) & 7;
      const s4 = (4 - ws + 8) & 7;
      const p4 = (s4 - 1 + 8) & 7;
      const s5 = (5 - ws + 8) & 7;
      const p5 = (s5 - 1 + 8) & 7;
      const s6 = (6 - ws + 8) & 7;
      const p6 = (s6 - 1 + 8) & 7;
      const s7 = (7 - ws + 8) & 7;
      const p7 = (s7 - 1 + 8) & 7;
      targetB[0] = ((tb[s0] << bs) | (tb[p0] >>> invBs)) >>> 0;
      targetB[1] = ((tb[s1] << bs) | (tb[p1] >>> invBs)) >>> 0;
      targetB[2] = ((tb[s2] << bs) | (tb[p2] >>> invBs)) >>> 0;
      targetB[3] = ((tb[s3] << bs) | (tb[p3] >>> invBs)) >>> 0;
      targetB[4] = ((tb[s4] << bs) | (tb[p4] >>> invBs)) >>> 0;
      targetB[5] = ((tb[s5] << bs) | (tb[p5] >>> invBs)) >>> 0;
      targetB[6] = ((tb[s6] << bs) | (tb[p6] >>> invBs)) >>> 0;
      targetB[7] = ((tb[s7] << bs) | (tb[p7] >>> invBs)) >>> 0;
    }
    return targetSDR;
  }
  static sequence(tokens) {
    let s = SDR.acquire();
    const limit = Math.min(tokens.length, 64);
    SDR.withTemp((tempSDR) => {
      for (let i = 0; i < limit; i++) {
        let tSdr = SDR.simHash(tokens[i]);
        tSdr.circShiftMut(i * 13, tempSDR);
        s.bindMut(tempSDR);
        SDR.release(tSdr);
      }
    });
    return s;
  }

  static sentence(wordSDRs) {
    let s = SDR.acquire();
    SDR.withTemp((tempSDR) => {
      for (let i = 0; i < wordSDRs.length; i++) {
        wordSDRs[i].circShiftMut(i * 17, tempSDR);
        s.bindMut(tempSDR);
      }
    });
    return s;
  }

  static paragraph(sentenceSDRs) {
    let s = SDR.acquire();
    SDR.withTemp((tempSDR) => {
      for (let i = 0; i < sentenceSDRs.length; i++) {
        sentenceSDRs[i].circShiftMut(i * 23, tempSDR);
        s.bindMut(tempSDR);
      }
    });
    return s;
  }

  static analogy(sdrA, sdrB, sdrC) {
    const s = SDR.acquire();
    const sb = s.b;
    const si = s.i;
    const ab = sdrA.b;
    const ai = sdrA.i;
    const bb = sdrB.b;
    const bi = sdrB.i;
    const cb = sdrC.b;
    const ci = sdrC.i;
    for(let w = 0; w < 8; w++) {
      sb[w] = (ab[w] ^ bb[w] ^ cb[w]) >>> 0;
      si[w] = (ai[w] ^ bi[w] ^ ci[w]) >>> 0;
    }
    return s;
  }
  static derivative(sdrA, sdrB) {
    const s = SDR.acquire();
    const ab = sdrA.b;
    const bb = sdrB.b;
    const sb = s.b;
    sb[0] = (ab[0] ^ bb[0]) >>> 0;
    sb[1] = (ab[1] ^ bb[1]) >>> 0;
    sb[2] = (ab[2] ^ bb[2]) >>> 0;
    sb[3] = (ab[3] ^ bb[3]) >>> 0;
    sb[4] = (ab[4] ^ bb[4]) >>> 0;
    sb[5] = (ab[5] ^ bb[5]) >>> 0;
    sb[6] = (ab[6] ^ bb[6]) >>> 0;
    sb[7] = (ab[7] ^ bb[7]) >>> 0;
    return s;
  }

  fractionalBind(otherSDR, alpha = 0.5) {
    const s = SDR.acquire();
    const mask = Sys.bitwiseSample(getRNG().next() * 0xffffffff, alpha);
    const tb = this.b;
    const ob = otherSDR.b;
    const sb = s.b;
    sb[0] = (((tb[0] ^ ob[0]) & mask) | (tb[0] & ~mask)) >>> 0;
    sb[1] = (((tb[1] ^ ob[1]) & mask) | (tb[1] & ~mask)) >>> 0;
    sb[2] = (((tb[2] ^ ob[2]) & mask) | (tb[2] & ~mask)) >>> 0;
    sb[3] = (((tb[3] ^ ob[3]) & mask) | (tb[3] & ~mask)) >>> 0;
    sb[4] = (((tb[4] ^ ob[4]) & mask) | (tb[4] & ~mask)) >>> 0;
    sb[5] = (((tb[5] ^ ob[5]) & mask) | (tb[5] & ~mask)) >>> 0;
    sb[6] = (((tb[6] ^ ob[6]) & mask) | (tb[6] & ~mask)) >>> 0;
    sb[7] = (((tb[7] ^ ob[7]) & mask) | (tb[7] & ~mask)) >>> 0;
    return s;
  }

  /**
   * Fractal Knowledge Compression: Recursively folds SDRs to represent hierarchies.
   * Each level uses a different circular shift to maintain structural identity.
   */
  static fractalFold(sdrs, sparsity = 40, level = 0) {
    if (!sdrs || sdrs.length === 0) return SDR.acquire();
    if (sdrs.length === 1) return sdrs[0].clone();

    // Use bit-parallel addition + K-winners to perfectly preserve dimensional sparsity
    const bitBank = Array.from({ length: 8 }, () => new Uint32Array(8));

    SDR.withTemp((temp) => {
      // Use prime number shifts for each level to minimize collisions
      const shiftBase = [31, 67, 127, 191, 23, 47, 79, 101][level % 8];

      for (let i = 0; i < sdrs.length; i++) {
        const sdr = sdrs[i];
        // If the input is an array, it's a nested level, fold it first
        const targetSdr = Array.isArray(sdr)
          ? SDR.fractalFold(sdr, sparsity, level + 1)
          : sdr;

        targetSdr.circShiftMut(((i + 1) * shiftBase) & 255, temp);
        Bitwise.bitslicedAdd(bitBank, temp.b);
      }
    });

    const folded = SDR.acquire();
    Bitwise.bitslicedKWinners(bitBank, sparsity, folded.b);
    return folded.adaptiveSparsify();
  }

  static decodeSequence(sequenceSDR, index, shiftAmount = 13) {
    const backShift = (256 - ((index * shiftAmount) % 256)) % 256;
    return sequenceSDR.circShift(backShift);
  }

  static decodeSentence(sentenceSDR, index) {
    return SDR.decodeSequence(sentenceSDR, index, 17);
  }

  static decodeParagraph(paragraphSDR, index) {
    return SDR.decodeSequence(paragraphSDR, index, 23);
  }
  attention(maskSdr) {
    const s = SDR.acquire();
    const tb = this.b;
    const mb = maskSdr.b;
    const mi = maskSdr.i;
    const sb = s.b;
    if (mi) {
      sb[0] = (tb[0] & mb[0] & ~mi[0]) >>> 0;
      sb[1] = (tb[1] & mb[1] & ~mi[1]) >>> 0;
      sb[2] = (tb[2] & mb[2] & ~mi[2]) >>> 0;
      sb[3] = (tb[3] & mb[3] & ~mi[3]) >>> 0;
      sb[4] = (tb[4] & mb[4] & ~mi[4]) >>> 0;
      sb[5] = (tb[5] & mb[5] & ~mi[5]) >>> 0;
      sb[6] = (tb[6] & mb[6] & ~mi[6]) >>> 0;
      sb[7] = (tb[7] & mb[7] & ~mi[7]) >>> 0;
    } else {
      sb[0] = (tb[0] & mb[0]) >>> 0;
      sb[1] = (tb[1] & mb[1]) >>> 0;
      sb[2] = (tb[2] & mb[2]) >>> 0;
      sb[3] = (tb[3] & mb[3]) >>> 0;
      sb[4] = (tb[4] & mb[4]) >>> 0;
      sb[5] = (tb[5] & mb[5]) >>> 0;
      sb[6] = (tb[6] & mb[6]) >>> 0;
      sb[7] = (tb[7] & mb[7]) >>> 0;
    }
    return s;
  }
  intersectionCount(o) {
    const intB = Bitwise.popcountAnd(this.b, o.b);
    const ti = this.i, oi = o.i;
    if ((ti[0] | ti[1] | ti[2] | ti[3] | ti[4] | ti[5] | ti[6] | ti[7] |
         oi[0] | oi[1] | oi[2] | oi[3] | oi[4] | oi[5] | oi[6] | oi[7]) === 0) {
      return intB;
    }
    return (
      intB -
      Bitwise.popcountAnd(ti, o.b) -
      Bitwise.popcountAnd(this.b, oi)
    );
  }
  tversky(o, alpha = 0.5, beta = 0.5) {
    return Bitwise.tversky(this.b, o.b, alpha, beta);
  }
  dice(o) {
    return Bitwise.dice(this.b, o.b);
  }
  cosine(o) {
    const ti = this.i, oi = o.i;
    if ((ti[0] | ti[1] | ti[2] | ti[3] | ti[4] | ti[5] | ti[6] | ti[7] |
         oi[0] | oi[1] | oi[2] | oi[3] | oi[4] | oi[5] | oi[6] | oi[7]) === 0) {
      return Bitwise.cosine(this.b, o.b);
    }
    const int =
      Bitwise.popcountAnd(this.b, o.b) -
      Bitwise.popcountAnd(ti, o.b) -
      Bitwise.popcountAnd(this.b, oi);
    const popA = Bitwise.popcount(this.b) + Bitwise.popcount(ti);
    const popB = Bitwise.popcount(o.b) + Bitwise.popcount(oi);

    if (popA === 0 || popB === 0) return 0;
    return int * Bitwise.fastInvSqrt(popA * popB);
  }
  poincareDistance(o) {
    if (!o || !o.b) return Infinity;
    return Bitwise.poincareDistance(this.b, o.b);
  }
  hyperbolicSimilarity(o) {
    const pDist = this.poincareDistance(o);
    return 1.0 / (1.0 + pDist);
  }
  hybridSimilarity(o, weight = 0.5) {
    return Bitwise.hybridSimilarity(this.b, o.b, weight);
  }
  quantumPhaseSimilarity(o) {
    if (!o || !o.b) return 0;
    const bitSim = this.hybridSimilarity(o, 0.5);
    const p1 = this.phases || new Float32Array(8);
    const p2 = o.phases || new Float32Array(8);
    let phaseCosSum = 0;
    for (let p = 0; p < 8; p++) {
      phaseCosSum += Math.cos(p1[p] - p2[p]);
    }
    const meanPhaseCos = Math.max(0, phaseCosSum / 8.0);
    return bitSim * meanPhaseCos;
  }
  cosineSimilarity(o) {
    return this.hybridSimilarity(o);
  }
  implication(o) {
    const int =
      Bitwise.popcountAnd(this.b, o.b) -
      Bitwise.popcountAnd(this.i, o.b) -
      Bitwise.popcountAnd(this.b, o.i);
    const popA = Bitwise.popcount(this.b) + Bitwise.popcount(this.i);
    if (popA === 0) return 0;
    return int / popA;
  }
  jaccard(o) {
    const int =
      Bitwise.popcountAnd(this.b, o.b) -
      Bitwise.popcountAnd(this.i, o.b) -
      Bitwise.popcountAnd(this.b, o.i);
    const uni =
      Bitwise.popcountOr(this.b, o.b) + Bitwise.popcountOr(this.i, o.i);
    return uni === 0 ? 1 : int / uni;
  }
  batchCosine(candidates) {
    const n = candidates.length;
    const results = new Float32Array(n);
    const popA = Bitwise.popcount(this.b) + Bitwise.popcount(this.i);

    if (popA === 0) return results;

    for (let i = 0; i < n; i++) {
      const o = candidates[i];
      if (!o || !o.b) {
        results[i] = 0;
        continue;
      }

      const int =
        Bitwise.popcountAnd(this.b, o.b) -
        Bitwise.popcountAnd(this.i, o.b) -
        Bitwise.popcountAnd(this.b, o.i);
      const popB = Bitwise.popcount(o.b) + Bitwise.popcount(o.i);

      if (popB === 0) {
        results[i] = 0;
        continue;
      }

      results[i] = Math.max(0, int * Bitwise.fastInvSqrt(popA * popB));
    }
    return results;
  }
  resonance(o) {
    return (
      Bitwise.popcountAnd(this.b, o.b) -
      Bitwise.popcountAnd(this.i, o.b) -
      Bitwise.popcountAnd(this.b, o.i)
    );
  }
  or(o) {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    const ob = o.b;
    for(let w = 0; w < 8; w++) {
      sb[w] = (tb[w] | ob[w]) >>> 0;
    }
    return s.sparsify();
  }
  and(o) {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    const ob = o.b;
    for(let w = 0; w < 8; w++) {
      sb[w] = (tb[w] & ob[w]) >>> 0;
    }
    return s;
  }
  andMut(o) {
    const tb = this.b;
    const ob = o.b;
    for(let w = 0; w < 8; w++) {
      tb[w] = (tb[w] & ob[w]) >>> 0;
    }
    return this;
  }
  xor(o) {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    const ob = o.b;
    for(let w = 0; w < 8; w++) {
      sb[w] = (tb[w] ^ ob[w]) >>> 0;
    }
    return s.sparsify();
  }
  xorMut(o) {
    const tb = this.b;
    const ob = o.b;
    for(let w = 0; w < 8; w++) {
      tb[w] = (tb[w] ^ ob[w]) >>> 0;
    }
    return this.sparsify();
  }
  not() {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    for(let w = 0; w < 8; w++) {
      sb[w] = (~tb[w]) >>> 0;
    }
    return s.sparsify();
  }
  bind(o) {
    const s = SDR.acquire();
    const sb = s.b;
    const si = s.i;
    const tb = this.b;
    const ti = this.i;
    const ob = o.b;
    const oi = o.i;
    for(let w = 0; w < 8; w++) {
      sb[w] = (tb[w] ^ ob[w]) >>> 0;
      si[w] = (ti[w] ^ oi[w]) >>> 0;
    }
    return s.sparsify();
  }

  /**
   * Synergistic Intelligence Application: Bitwise Z-Curve Spatial Binding
   * We bind two vectors by interleaving their bits structurally,
   * preserving deep topological coherence instead of destructive XOR hashing.
   */
  bindSpatial(o) {
    const s = SDR.acquire();
    Bitwise.bitwiseZCurveInterleave(this.b, o.b, s.b);
    // Ensure inhibitory context propagates
    Bitwise.bitwiseZCurveInterleave(this.i, o.i, s.i);
    return s.sparsify();
  }

  bindMut(o) {
    const tb = this.b;
    const ti = this.i;
    const ob = o.b;
    const oi = o.i;
    for(let w = 0; w < 8; w++) {
      tb[w] = (tb[w] ^ ob[w]) >>> 0;
      ti[w] = (ti[w] ^ oi[w]) >>> 0;
    }
    return this.sparsify();
  }
  // Step 202: Advanced Structural Binding
  extract(o) {
    return this.bind(o);
  }

  /**
   * Directional Binding: rotate this vector before binding with another.
   * This allows for asymmetrical relationships (e.g. A->B != B->A).
   */
  rotateBind(o, rot = 17) {
    const s = SDR.acquire();
    const ws = (rot >> 5) & 7;
    const bs = rot & 31;

    for (let i = 0; i < 8; i++) {
      let src = (i - ws + 8) & 7;
      let prv = (src - 1 + 8) & 7;
      let rotated =
        bs === 0
          ? this.b[src]
          : ((this.b[src] << bs) | (this.b[prv] >>> (32 - bs))) >>> 0;
      s.b[i] = (rotated ^ o.b[i]) >>> 0;
    }
    return s.sparsify();
  }

  /**
   * Reverse of rotateBind: unbind o, then rotate back.
   */
  extractRotated(o, rot = 17) {
    const unbound = this.bind(o);
    const res = unbound.circShift(256 - (rot & 255));
    SDR.release(unbound);
    return res;
  }

  /**
   * Fractional Blending.
   * bits from 'this' are preserved with p(1-alpha), bits from 'o' with p(alpha).
   */
  blend(o, alpha = 0.5) {
    const s = SDR.acquire();
    const ob = o.b;
    const mb = this.b;
    const sb = s.b;
    const hash = this.hash();
    const mask0 = Sys.bitwiseSample(hash ^ 0, alpha);
    const mask1 = Sys.bitwiseSample(hash ^ 1, alpha);
    const mask2 = Sys.bitwiseSample(hash ^ 2, alpha);
    const mask3 = Sys.bitwiseSample(hash ^ 3, alpha);
    const mask4 = Sys.bitwiseSample(hash ^ 4, alpha);
    const mask5 = Sys.bitwiseSample(hash ^ 5, alpha);
    const mask6 = Sys.bitwiseSample(hash ^ 6, alpha);
    const mask7 = Sys.bitwiseSample(hash ^ 7, alpha);

    sb[0] = ((mb[0] & ~mask0) | (ob[0] & mask0)) >>> 0;
    sb[1] = ((mb[1] & ~mask1) | (ob[1] & mask1)) >>> 0;
    sb[2] = ((mb[2] & ~mask2) | (ob[2] & mask2)) >>> 0;
    sb[3] = ((mb[3] & ~mask3) | (ob[3] & mask3)) >>> 0;
    sb[4] = ((mb[4] & ~mask4) | (ob[4] & mask4)) >>> 0;
    sb[5] = ((mb[5] & ~mask5) | (ob[5] & mask5)) >>> 0;
    sb[6] = ((mb[6] & ~mask6) | (ob[6] & mask6)) >>> 0;
    sb[7] = ((mb[7] & ~mask7) | (ob[7] & mask7)) >>> 0;

    return s.sparsify();
  }

  /**
   * Bit-Parallel Similarity Scan.
   */
  static bulkOverlap(query, candidates, resultArr) {
    Bitwise.batchSimilarity(
      query.b,
      candidates.map((c) => c.b),
      resultArr,
    );
  }

  permute() {
    return this.circShift(113);
  }

  unpermute() {
    return this.circShift(143);
  }

  /**
   * Bitwise Logical Inversion.
   * ROI: Essential for negative logic and contrasting semantic spaces.
   */
  complement() {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    sb[0] = ~tb[0] >>> 0;
    sb[1] = ~tb[1] >>> 0;
    sb[2] = ~tb[2] >>> 0;
    sb[3] = ~tb[3] >>> 0;
    sb[4] = ~tb[4] >>> 0;
    sb[5] = ~tb[5] >>> 0;
    sb[6] = ~tb[6] >>> 0;
    sb[7] = ~tb[7] >>> 0;
    return s.sparsify();
  }

  /**
   * Bitwise Set Difference (this MINUS o).
   * ROI: Identity subtraction for identifying unique semantic features.
   */
  diff(o) {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    const ob = o.b;
    sb[0] = (tb[0] & ~ob[0]) >>> 0;
    sb[1] = (tb[1] & ~ob[1]) >>> 0;
    sb[2] = (tb[2] & ~ob[2]) >>> 0;
    sb[3] = (tb[3] & ~ob[3]) >>> 0;
    sb[4] = (tb[4] & ~ob[4]) >>> 0;
    sb[5] = (tb[5] & ~ob[5]) >>> 0;
    sb[6] = (tb[6] & ~ob[6]) >>> 0;
    sb[7] = (tb[7] & ~ob[7]) >>> 0;
    return s.sparsify();
  }

  /**
   * Hyper-Vector XOR Masking.
   * ROI: High-security semantic obfuscation or unique key binding.
   */
  mask(keySDR) {
    const s = SDR.acquire();
    const sb = s.b;
    const tb = this.b;
    const kb = keySDR.b;
    sb[0] = (tb[0] ^ kb[0]) >>> 0;
    sb[1] = (tb[1] ^ kb[1]) >>> 0;
    sb[2] = (tb[2] ^ kb[2]) >>> 0;
    sb[3] = (tb[3] ^ kb[3]) >>> 0;
    sb[4] = (tb[4] ^ kb[4]) >>> 0;
    sb[5] = (tb[5] ^ kb[5]) >>> 0;
    sb[6] = (tb[6] ^ kb[6]) >>> 0;
    sb[7] = (tb[7] ^ kb[7]) >>> 0;
    return s.sparsify();
  }

  roleFiller(role) {
    let roleShifted = role.permute();
    const res = this.bind(roleShifted);
    SDR.release(roleShifted);
    return res;
  }
  moveTowards(targetSDR, rate = 0.1) {
    if (!targetSDR || !targetSDR.b) return;
    const rng = getRNG();
    for (let i = 0; i < 8; i++) {
       let mask = 0;
       for (let b = 0; b < 32; b++) {
          if (rng.next() < rate) mask |= (1 << b);
       }
       this.b[i] = ((this.b[i] & ~mask) | (targetSDR.b[i] & mask)) >>> 0;
    }
  }
  mutate(r = 0.05) {
    for (let i = 1; i < 8; i++)
      if (getRNG().next() < r)
        this.b[i] = (this.b[i] ^ (1 << ((getRNG().next() * 32) | 0))) >>> 0;
  }
  getECCParity() {
    const dataBytes = new Uint8Array(32);
    const db = dataBytes;
    const b = this.b;
    const w0 = b[0];
    db[0] = w0 & 0xff;
    db[1] = (w0 >>> 8) & 0xff;
    db[2] = (w0 >>> 16) & 0xff;
    db[3] = (w0 >>> 24) & 0xff;
    const w1 = b[1];
    db[4] = w1 & 0xff;
    db[5] = (w1 >>> 8) & 0xff;
    db[6] = (w1 >>> 16) & 0xff;
    db[7] = (w1 >>> 24) & 0xff;
    const w2 = b[2];
    db[8] = w2 & 0xff;
    db[9] = (w2 >>> 8) & 0xff;
    db[10] = (w2 >>> 16) & 0xff;
    db[11] = (w2 >>> 24) & 0xff;
    const w3 = b[3];
    db[12] = w3 & 0xff;
    db[13] = (w3 >>> 8) & 0xff;
    db[14] = (w3 >>> 16) & 0xff;
    db[15] = (w3 >>> 24) & 0xff;
    const w4 = b[4];
    db[16] = w4 & 0xff;
    db[17] = (w4 >>> 8) & 0xff;
    db[18] = (w4 >>> 16) & 0xff;
    db[19] = (w4 >>> 24) & 0xff;
    const w5 = b[5];
    db[20] = w5 & 0xff;
    db[21] = (w5 >>> 8) & 0xff;
    db[22] = (w5 >>> 16) & 0xff;
    db[23] = (w5 >>> 24) & 0xff;
    const w6 = b[6];
    db[24] = w6 & 0xff;
    db[25] = (w6 >>> 8) & 0xff;
    db[26] = (w6 >>> 16) & 0xff;
    db[27] = (w6 >>> 24) & 0xff;
    const w7 = b[7];
    db[28] = w7 & 0xff;
    db[29] = (w7 >>> 8) & 0xff;
    db[30] = (w7 >>> 16) & 0xff;
    db[31] = (w7 >>> 24) & 0xff;
    const parity = new Uint8Array(16);
    for (let slice = 0; slice < 4; slice++) {
      const chunk = dataBytes.slice(slice * 8, slice * 8 + 8);
      const codeword = Sys.rsEncode8(chunk);
      for (let p = 0; p < 4; p++) {
        parity[slice * 4 + p] = codeword[8 + p];
      }
    }
    return parity;
  }
  repairWithParity(parityBytes) {
    if (!parityBytes) return this;
    const codeword = new Uint8Array(12);
    const outputBytes = new Uint8Array(32);
    for (let slice = 0; slice < 4; slice++) {
      for (let i = 0; i < 8; i++) {
        const byteIdx = slice * 8 + i;
        const wordIdx = byteIdx >> 2;
        const shift = (byteIdx & 3) << 3;
        codeword[i] = (this.b[wordIdx] >>> shift) & 0xff;
      }
      for (let p = 0; p < 4; p++) {
        codeword[8 + p] = parityBytes[slice * 4 + p];
      }
      const corrected = Sys.rsDecode8(codeword);
      for (let i = 0; i < 8; i++) {
        outputBytes[slice * 8 + i] = corrected[i];
      }
    }
    for (let i = 0; i < 8; i++) {
      this.b[i] =
        (outputBytes[i * 4] |
          (outputBytes[i * 4 + 1] << 8) |
          (outputBytes[i * 4 + 2] << 16) |
          (outputBytes[i * 4 + 3] << 24)) >>>
        0;
    }
    return this;
  }
  setMicroFeature(bitIndex, value) {
    if (bitIndex < 0 || bitIndex > 31) return this;
    if (value) this.b[0] = (this.b[0] | (1 << bitIndex)) >>> 0;
    else this.b[0] = (this.b[0] & ~(1 << bitIndex)) >>> 0;
    return this;
  }
  categorize(categoryName) {
    let bit = -1;
    switch (categoryName) {
      case "tool":
        bit = 8;
        break;
      case "concept":
        bit = 9;
        break;
      case "goal":
        bit = 10;
        break;
      case "memory":
        bit = 11;
        break;
      case "synth":
        bit = 12;
        break;
      case "action":
        bit = 13;
        break;
      case "user":
        bit = 14;
        break;
      case "system":
        bit = 15;
        break;
    }
    if (bit !== -1) this.b[0] = (this.b[0] | (1 << bit)) >>> 0;
    return this;
  }
  getMicroFeature(bitIndex) {
    if (bitIndex < 0 || bitIndex > 31) return false;
    return ((this.b[0] >>> bitIndex) & 1) === 1;
  }
  hash() {
    let h = 0x811c9dc5;
    const b = this.b;
    h ^= b[0];
    h = Math.imul(h, 0x01000193);
    h ^= b[1];
    h = Math.imul(h, 0x01000193);
    h ^= b[2];
    h = Math.imul(h, 0x01000193);
    h ^= b[3];
    h = Math.imul(h, 0x01000193);
    h ^= b[4];
    h = Math.imul(h, 0x01000193);
    h ^= b[5];
    h = Math.imul(h, 0x01000193);
    h ^= b[6];
    h = Math.imul(h, 0x01000193);
    h ^= b[7];
    h = Math.imul(h, 0x01000193);
    return h >>> 0;
  }
  isZero() {
    const b = this.b;
    return (b[0] | b[1] | b[2] | b[3] | b[4] | b[5] | b[6] | b[7]) === 0;
  }
  isEmpty() {
    return this.isZero();
  }
  popcount() {
    if (this._pop >= 0) return this._pop;
    this._pop = Bitwise.popcount256(this.b, 0);
    return this._pop;
  }

  static thermometer(value, max_val = 100, min_val = 0) {
    const sdr = SDR.acquire();
    let ratio = (value - min_val) / (max_val - min_val);
    ratio = Math.max(0, Math.min(1, ratio));
    const targetBits = Math.floor(ratio * 256);
    let bitsSet = 0;
    for (let i = 0; i < 8 && bitsSet < targetBits; i++) {
      let word = 0;
      for (let bit = 0; bit < 32 && bitsSet < targetBits; bit++) {
        word |= 1 << bit;
        bitsSet++;
      }
      sdr.b[i] = word >>> 0;
    }
    return sdr;
  }
}

/**
 * MinHeap (Priority Queue) Implementation
 * Provides O(1) minimum retrieval and O(log N) insertion/extraction.
 * Crucial for O(V log V) pathfinding (A*, Dijkstra) and stochastic priority sampling.
 */
export class MinHeap {
  constructor(comparator = (a, b) => a - b) {
    this.heap = [];
    this.compare = comparator;
  }

  size() {
    return this.heap.length;
  }

  isEmpty() {
    return this.size() === 0;
  }

  peek() {
    return this.size() > 0 ? this.heap[0] : null;
  }

  push(value) {
    this.heap.push(value);
    this._siftUp();
  }

  pop() {
    if (this.size() === 0) return null;
    if (this.size() === 1) return this.heap.pop();
    
    const min = this.heap[0];
    this.heap[0] = this.heap.pop();
    this._siftDown();
    return min;
  }

  _siftUp() {
    let nodeIdx = this.size() - 1;
    while (nodeIdx > 0) {
      const parentIdx = (nodeIdx - 1) >>> 1;
      if (this.compare(this.heap[nodeIdx], this.heap[parentIdx]) >= 0) break;
      
      const temp = this.heap[nodeIdx];
      this.heap[nodeIdx] = this.heap[parentIdx];
      this.heap[parentIdx] = temp;
      nodeIdx = parentIdx;
    }
  }

  _siftDown() {
    let nodeIdx = 0;
    const length = this.size();
    
    while (true) {
      const leftChildIdx = (nodeIdx << 1) + 1;
      const rightChildIdx = (nodeIdx << 1) + 2;
      let smallestIdx = nodeIdx;

      if (leftChildIdx < length && this.compare(this.heap[leftChildIdx], this.heap[smallestIdx]) < 0) {
        smallestIdx = leftChildIdx;
      }
      if (rightChildIdx < length && this.compare(this.heap[rightChildIdx], this.heap[smallestIdx]) < 0) {
        smallestIdx = rightChildIdx;
      }

      if (smallestIdx === nodeIdx) break;

      const temp = this.heap[nodeIdx];
      this.heap[nodeIdx] = this.heap[smallestIdx];
      this.heap[smallestIdx] = temp;
      nodeIdx = smallestIdx;
    }
  }
}
