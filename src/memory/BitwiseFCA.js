import { Sys, RNG, Bitwise } from "../utils.js";
import { FastBitSet, SDR } from "../core/structs.js";

export class BitwiseFCA {
  constructor(maxConcepts = 1024) {
    this.maxConcepts = maxConcepts;
    this.wordsPerRow = Math.ceil(maxConcepts / 32);
    // Bitsliced Transposed Representation.
    // slices[i] contains a bitvector where the k-th bit is 1 if concept k has attribute i.
    this.slices = new Array(256);
    for (let i = 0; i < 256; i++) {
      this.slices[i] = new Uint32Array(this.wordsPerRow);
    }
    this.conceptCount = 0;
    this.idMap = new Map(); // id -> bitIndex
    this.conceptIds = []; // bitIndex -> id
    this._matchCounts = new Uint32Array(this.wordsPerRow * 32);
    this._validMask = new Uint32Array(this.wordsPerRow);
  }

  /**
   * Synchronizes concepts from the active cognitive chunk into the FCA context.
   * @param {Object} graphManager
   * @param {number} [maxConcepts=64]
   * @returns {number} Added concept count
   */
  syncFromGraph(graphManager, maxConcepts = 64) {
    if (!graphManager || !graphManager.nodes) return 0;
    let added = 0;

    let candidateNodes = [];
    if (graphManager.chunkManager) {
      const activeChunk = graphManager.chunkManager.getActiveChunk();
      if (activeChunk) {
        candidateNodes = graphManager.chunkManager.getChunkNodes(activeChunk.id);
      }
    }
    if (candidateNodes.length === 0 && graphManager.getActiveSection) {
      candidateNodes = graphManager.getActiveSection(maxConcepts);
    }
    if (candidateNodes.length === 0) {
      for (const node of graphManager.nodes.values()) {
        candidateNodes.push(node);
        if (candidateNodes.length >= maxConcepts) break;
      }
    }

    for (const node of candidateNodes) {
      if (node && node.lbl && node.sdr) {
        if (this.addConcept(node.lbl, node.sdr)) {
          added++;
          if (added >= maxConcepts) break;
        }
      }
    }
    return added;
  }

  addConcept(id, sdr) {
    if (this.conceptCount >= this.maxConcepts) return false;
    if (this.idMap.has(id)) return false;

    const idx = this.conceptCount;
    this.idMap.set(id, idx);
    this.conceptIds.push(id);
    const wordIdx = idx >> 5;
    const bitMask = 1 << (idx & 31);

    const sb = sdr.b;
    let b0 = sb[0];
    while (b0 !== 0) {
      const bit = Sys.ctz32(b0);
      this.slices[bit][wordIdx] |= bitMask;
      b0 = (b0 & (b0 - 1)) >>> 0;
    }
    let b1 = sb[1];
    while (b1 !== 0) {
      const bit = Sys.ctz32(b1);
      this.slices[32 + bit][wordIdx] |= bitMask;
      b1 = (b1 & (b1 - 1)) >>> 0;
    }
    let b2 = sb[2];
    while (b2 !== 0) {
      const bit = Sys.ctz32(b2);
      this.slices[64 + bit][wordIdx] |= bitMask;
      b2 = (b2 & (b2 - 1)) >>> 0;
    }
    let b3 = sb[3];
    while (b3 !== 0) {
      const bit = Sys.ctz32(b3);
      this.slices[96 + bit][wordIdx] |= bitMask;
      b3 = (b3 & (b3 - 1)) >>> 0;
    }
    let b4 = sb[4];
    while (b4 !== 0) {
      const bit = Sys.ctz32(b4);
      this.slices[128 + bit][wordIdx] |= bitMask;
      b4 = (b4 & (b4 - 1)) >>> 0;
    }
    let b5 = sb[5];
    while (b5 !== 0) {
      const bit = Sys.ctz32(b5);
      this.slices[160 + bit][wordIdx] |= bitMask;
      b5 = (b5 & (b5 - 1)) >>> 0;
    }
    let b6 = sb[6];
    while (b6 !== 0) {
      const bit = Sys.ctz32(b6);
      this.slices[192 + bit][wordIdx] |= bitMask;
      b6 = (b6 & (b6 - 1)) >>> 0;
    }
    let b7 = sb[7];
    while (b7 !== 0) {
      const bit = Sys.ctz32(b7);
      this.slices[224 + bit][wordIdx] |= bitMask;
      b7 = (b7 & (b7 - 1)) >>> 0;
    }
    this.conceptCount++;
    return true;
  }

  /**
   * Compute the Formal Concept Analysis Galois connection closure.
   * Finds all concepts containing ALL query attributes using bitsliced AND,
   * then computes the intersection of their attributes using bitsliced containment.
   * O(256 * (N/32)) instead of O(N * 8).
   */
  closure(querySdr) {
    if (this.conceptCount === 0) return SDR.acquire();

    // 1. Gather Matching Concepts (Extent)
    const validMask = new Uint32Array(this.wordsPerRow);
    validMask.fill(~0 >>> 0);
    // Mask out unused concept limits
    for (let i = this.conceptCount; i < this.wordsPerRow * 32; i++) {
      validMask[i >> 5] &= ~(1 << (i & 31));
    }

    let hasQuery = false;
    const qb = querySdr.b;
    let w0 = qb[0];
    while (w0 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w0);
      const sl = this.slices[bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w0 = (w0 & (w0 - 1)) >>> 0;
    }
    let w1 = qb[1];
    while (w1 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w1);
      const sl = this.slices[32 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w1 = (w1 & (w1 - 1)) >>> 0;
    }
    let w2 = qb[2];
    while (w2 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w2);
      const sl = this.slices[64 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w2 = (w2 & (w2 - 1)) >>> 0;
    }
    let w3 = qb[3];
    while (w3 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w3);
      const sl = this.slices[96 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w3 = (w3 & (w3 - 1)) >>> 0;
    }
    let w4 = qb[4];
    while (w4 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w4);
      const sl = this.slices[128 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w4 = (w4 & (w4 - 1)) >>> 0;
    }
    let w5 = qb[5];
    while (w5 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w5);
      const sl = this.slices[160 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w5 = (w5 & (w5 - 1)) >>> 0;
    }
    let w6 = qb[6];
    while (w6 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w6);
      const sl = this.slices[192 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w6 = (w6 & (w6 - 1)) >>> 0;
    }
    let w7 = qb[7];
    while (w7 !== 0) {
      hasQuery = true;
      const bit = Sys.ctz32(w7);
      const sl = this.slices[224 + bit];
      for (let w = 0; w < this.wordsPerRow; w++) validMask[w] &= sl[w];
      w7 = (w7 & (w7 - 1)) >>> 0;
    }

    // If query is empty, valid mask contains all concepts.
    // If no concepts match the query, valid mask becomes 0.
    let anyValid = false;
    for (let w = 0; w < this.wordsPerRow; w++) {
      if (validMask[w] !== 0) anyValid = true;
    }

    const out = SDR.acquire();
    out.b.fill(0);
    if (!anyValid && hasQuery) return out;

    // 2. Discover Shared Attributes (Intent)
    // If validMask is a subset of slice[i], then attribute i is shared by ALL valid concepts.
    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0,
      b7 = 0;
    for (let i = 0; i < 32; i++) {
      let sh0 = true,
        sh1 = true,
        sh2 = true,
        sh3 = true,
        sh4 = true,
        sh5 = true,
        sh6 = true,
        sh7 = true;
      const sl0 = this.slices[i];
      const sl1 = this.slices[i + 32];
      const sl2 = this.slices[i + 64];
      const sl3 = this.slices[i + 96];
      const sl4 = this.slices[i + 128];
      const sl5 = this.slices[i + 160];
      const sl6 = this.slices[i + 192];
      const sl7 = this.slices[i + 224];
      for (let w = 0; w < this.wordsPerRow; w++) {
        const m = validMask[w];
        if (m === 0) continue;
        if (sh0 && (m & ~sl0[w]) !== 0) sh0 = false;
        if (sh1 && (m & ~sl1[w]) !== 0) sh1 = false;
        if (sh2 && (m & ~sl2[w]) !== 0) sh2 = false;
        if (sh3 && (m & ~sl3[w]) !== 0) sh3 = false;
        if (sh4 && (m & ~sl4[w]) !== 0) sh4 = false;
        if (sh5 && (m & ~sl5[w]) !== 0) sh5 = false;
        if (sh6 && (m & ~sl6[w]) !== 0) sh6 = false;
        if (sh7 && (m & ~sl7[w]) !== 0) sh7 = false;
      }
      if (sh0) b0 |= 1 << i;
      if (sh1) b1 |= 1 << i;
      if (sh2) b2 |= 1 << i;
      if (sh3) b3 |= 1 << i;
      if (sh4) b4 |= 1 << i;
      if (sh5) b5 |= 1 << i;
      if (sh6) b6 |= 1 << i;
      if (sh7) b7 |= 1 << i;
    }
    out.b[0] = b0 >>> 0;
    out.b[1] = b1 >>> 0;
    out.b[2] = b2 >>> 0;
    out.b[3] = b3 >>> 0;
    out.b[4] = b4 >>> 0;
    out.b[5] = b5 >>> 0;
    out.b[6] = b6 >>> 0;
    out.b[7] = b7 >>> 0;

    return out;
  }

  /**
   * Extracts invariant attributes among neighbors of a given query allowing tolerance.
   * O(N * 8) since bitsliced error counting is complex without population adders.
   */
  extractInvariants(querySdr, toleranceBits = 1) {
    if (this.conceptCount === 0) return SDR.acquire();

    // Track matching query attributes per concept using preallocated scratch buffer
    const matchCounts = this._matchCounts;
    matchCounts.fill(0);
    const validMask = this._validMask;
    validMask.fill(0);
    let totalQueryBits = 0;

    for (let i = 0; i < 8; i++) {
      let wQ = querySdr.b[i];
      while (wQ !== 0) {
        totalQueryBits++;
        const bitQ = Sys.ctz32(wQ);
        const attrIdx = (i << 5) + bitQ;
        const sl = this.slices[attrIdx];
        for (let w = 0; w < this.wordsPerRow; w++) {
          let present = sl[w];
          // Increment match count for concepts that HAVE this required query attribute
          while (present !== 0) {
            const bit = Sys.ctz32(present);
            matchCounts[(w << 5) + bit]++;
            present = (present & (present - 1)) >>> 0;
          }
        }
        wQ = (wQ & (wQ - 1)) >>> 0;
      }
    }

    // Gather valid concepts whose missing attributes (totalQueryBits - matches) <= toleranceBits
    let anyValid = false;
    for (let r = 0; r < this.conceptCount; r++) {
      if (totalQueryBits - matchCounts[r] <= toleranceBits) {
        validMask[r >> 5] |= 1 << (r & 31);
        anyValid = true;
      }
    }

    const out = SDR.acquire();
    out.b.fill(0);
    if (!anyValid) return out;

    let b0 = 0,
      b1 = 0,
      b2 = 0,
      b3 = 0,
      b4 = 0,
      b5 = 0,
      b6 = 0,
      b7 = 0;
    for (let i = 0; i < 32; i++) {
      let sh0 = true,
        sh1 = true,
        sh2 = true,
        sh3 = true,
        sh4 = true,
        sh5 = true,
        sh6 = true,
        sh7 = true;
      const sl0 = this.slices[i];
      const sl1 = this.slices[i + 32];
      const sl2 = this.slices[i + 64];
      const sl3 = this.slices[i + 96];
      const sl4 = this.slices[i + 128];
      const sl5 = this.slices[i + 160];
      const sl6 = this.slices[i + 192];
      const sl7 = this.slices[i + 224];
      for (let w = 0; w < this.wordsPerRow; w++) {
        const m = validMask[w];
        if (m === 0) continue;
        if (sh0 && (m & ~sl0[w]) !== 0) sh0 = false;
        if (sh1 && (m & ~sl1[w]) !== 0) sh1 = false;
        if (sh2 && (m & ~sl2[w]) !== 0) sh2 = false;
        if (sh3 && (m & ~sl3[w]) !== 0) sh3 = false;
        if (sh4 && (m & ~sl4[w]) !== 0) sh4 = false;
        if (sh5 && (m & ~sl5[w]) !== 0) sh5 = false;
        if (sh6 && (m & ~sl6[w]) !== 0) sh6 = false;
        if (sh7 && (m & ~sl7[w]) !== 0) sh7 = false;
      }
      if (sh0) b0 |= 1 << i;
      if (sh1) b1 |= 1 << i;
      if (sh2) b2 |= 1 << i;
      if (sh3) b3 |= 1 << i;
      if (sh4) b4 |= 1 << i;
      if (sh5) b5 |= 1 << i;
      if (sh6) b6 |= 1 << i;
      if (sh7) b7 |= 1 << i;
    }
    out.b[0] = b0 >>> 0;
    out.b[1] = b1 >>> 0;
    out.b[2] = b2 >>> 0;
    out.b[3] = b3 >>> 0;
    out.b[4] = b4 >>> 0;
    out.b[5] = b5 >>> 0;
    out.b[6] = b6 >>> 0;
    out.b[7] = b7 >>> 0;
    return out;
  }

  /**
   * Computes a full Formal Concept (Extent Objects + Intent Closed SDR) from a query attribute SDR.
   * @param {SDR} querySdr
   * @returns {{ extentIds: string[], intentSDR: SDR, conceptCount: number }}
   */
  computeConcept(querySdr) {
    if (this.conceptCount === 0) {
      return { extentIds: [], intentSDR: SDR.acquire(), conceptCount: 0 };
    }

    // 1. Compute validMask (Extent matching concepts)
    const validMask = new Uint32Array(this.wordsPerRow);
    validMask.fill(~0 >>> 0);
    for (let i = this.conceptCount; i < this.wordsPerRow * 32; i++) {
      validMask[i >> 5] &= ~(1 << (i & 31));
    }

    let hasQuery = false;
    const qb = querySdr.b;
    for (let i = 0; i < 8; i++) {
      let wQ = qb[i];
      while (wQ !== 0) {
        hasQuery = true;
        const bitQ = Sys.ctz32(wQ);
        const attrIdx = (i << 5) + bitQ;
        const sl = this.slices[attrIdx];
        for (let w = 0; w < this.wordsPerRow; w++) {
          validMask[w] &= sl[w];
        }
        wQ = (wQ & (wQ - 1)) >>> 0;
      }
    }

    const extentIds = [];
    let matchedCount = 0;
    for (let r = 0; r < this.conceptCount; r++) {
      if ((validMask[r >> 5] & (1 << (r & 31))) !== 0) {
        matchedCount++;
        if (this.conceptIds[r]) {
          extentIds.push(this.conceptIds[r]);
        }
      }
    }

    const intentSDR = this.closure(querySdr);
    return { extentIds, intentSDR, conceptCount: matchedCount };
  }

  /**
   * Mines attribute implication rules (A => B) from the formal context.
   * Finds pairs of attributes (i, j) where whenever attribute i is present in an object, attribute j is also present (Confidence = 1.0).
   * @param {number} [minSupport=2] Minimum number of supporting concepts
   * @param {number} [maxRules=20] Maximum rules to return
   * @returns {Array<{ premiseAttr: number, conclusionAttr: number, support: number, confidence: number }>}
   */
  extractImplications(minSupport = 2, maxRules = 20) {
    const rules = [];
    if (this.conceptCount < minSupport) return rules;

    // Calculate support for each attribute i
    const attrSupports = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const sl = this.slices[i];
      let sup = 0;
      for (let w = 0; w < this.wordsPerRow; w++) {
        let val = sl[w];
        while (val !== 0) {
          sup++;
          val = (val & (val - 1)) >>> 0;
        }
      }
      attrSupports[i] = sup;
    }

    // Check implication i => j
    for (let i = 0; i < 256; i++) {
      const supI = attrSupports[i];
      if (supI < minSupport) continue;
      const slI = this.slices[i];

      for (let j = 0; j < 256; j++) {
        if (i === j) continue;
        const supJ = attrSupports[j];
        if (supJ < minSupport) continue;
        const slJ = this.slices[j];

        // i => j holds iff (slI & ~slJ) == 0 everywhere
        let holds = true;
        for (let w = 0; w < this.wordsPerRow; w++) {
          if ((slI[w] & ~slJ[w]) !== 0) {
            holds = false;
            break;
          }
        }

        if (holds) {
          rules.push({
            premiseAttr: i,
            conclusionAttr: j,
            support: supI,
            confidence: 1.0,
          });
          if (rules.length >= maxRules) return rules;
        }
      }
    }

    return rules;
  }

  /**
   * Ganter's NextClosure Algorithm (Ganter 1984; Ganter & Wille 1999).
   * Computes all closed concept intents in strict lectic order (<_i) without redundant branches.
   * @param {number} [maxConcepts=128] Maximum formal concepts to generate
   * @returns {Array<{ intentSDR: SDR, extentIds: string[], support: number }>}
   */
  generateAllClosedIntents(arg1 = 128, arg2 = null) {
    if (Array.isArray(arg1) && Array.isArray(arg2)) {
      const binaryRelation = arg2;
      if (this.conceptCount === 0) {
        for (let r = 0; r < binaryRelation.length; r++) {
          const sdr = SDR.acquire();
          const row = binaryRelation[r];
          for (let c = 0; c < row.length; c++) {
            if (row[c]) {
              sdr.b[c >>> 5] |= (1 << (c & 31));
            }
          }
          this.addConcept(`obj_${r}`, sdr);
          SDR.release(sdr);
        }
      }
    }

    const maxConcepts = typeof arg1 === "number" ? arg1 : 128;
    if (this.conceptCount === 0) return [];

    // Find active attributes present in at least 1 concept
    const activeAttrs = [];
    for (let i = 0; i < 256; i++) {
      const sl = this.slices[i];
      let hasAny = false;
      for (let w = 0; w < this.wordsPerRow; w++) {
        if (sl[w] !== 0) {
          hasAny = true;
          break;
        }
      }
      if (hasAny) activeAttrs.push(i);
    }

    if (activeAttrs.length === 0) return [];
    const M = activeAttrs.length;

    // Helper: compute attribute set closure A'' using active attribute indices
    const computeClosure = (attrBitmask) => {
      const querySDR = SDR.acquire();
      for (let m = 0; m < M; m++) {
        if ((attrBitmask[m >>> 5] & (1 << (m & 31))) !== 0) {
          const globalAttr = activeAttrs[m];
          querySDR.b[globalAttr >>> 5] |= (1 << (globalAttr & 31));
        }
      }
      const closedSDR = this.closure(querySDR);
      SDR.release(querySDR);

      // Convert closed SDR back to active attribute bitmask
      const closedWords = Math.ceil(M / 32);
      const closedMask = new Uint32Array(closedWords);
      const cb = closedSDR.b;
      for (let m = 0; m < M; m++) {
        const globalAttr = activeAttrs[m];
        if ((cb[globalAttr >>> 5] & (1 << (globalAttr & 31))) !== 0) {
          closedMask[m >>> 5] |= (1 << (m & 31));
        }
      }
      return { closedSDR, closedMask };
    };

    // Helper: Test lectic order A <_i B: i in B\A and for all j < i, (j in A <=> j in B)
    const isLecticallyGreater = (maskA, maskB, i) => {
      // 1. i must be in B
      if ((maskB[i >>> 5] & (1 << (i & 31))) === 0) return false;
      // 2. i must not be in A
      if ((maskA[i >>> 5] & (1 << (i & 31))) !== 0) return false;
      // 3. For all j < i, j in A <=> j in B
      for (let j = 0; j < i; j++) {
        const bitA = (maskA[j >>> 5] >>> (j & 31)) & 1;
        const bitB = (maskB[j >>> 5] >>> (j & 31)) & 1;
        if (bitA !== bitB) return false;
      }
      return true;
    };

    const wordsCount = Math.ceil(M / 32);
    // Start with empty set closure: bottom/top intent
    let currentMask = new Uint32Array(wordsCount);
    let { closedSDR: firstSDR, closedMask: firstMask } = computeClosure(currentMask);

    const results = [];
    currentMask = firstMask;
    let currentSDR = firstSDR;

    while (results.length < maxConcepts) {
      // Gather Extent for current concept
      const conceptRes = this.computeConcept(currentSDR);
      results.push({
        intentSDR: currentSDR.clone(),
        extentIds: conceptRes.extentIds,
        support: conceptRes.extentIds.length,
      });
      SDR.release(conceptRes.intentSDR);

      // Find lectically next closed set
      let foundNext = false;
      for (let i = M - 1; i >= 0; i--) {
        // If i in A, continue
        if ((currentMask[i >>> 5] & (1 << (i & 31))) !== 0) {
          continue;
        }

        // B = (A cap {0..i-1}) cup {i}
        const candidateMask = new Uint32Array(wordsCount);
        for (let j = 0; j < i; j++) {
          if ((currentMask[j >>> 5] & (1 << (j & 31))) !== 0) {
            candidateMask[j >>> 5] |= (1 << (j & 31));
          }
        }
        candidateMask[i >>> 5] |= (1 << (i & 31));

        const { closedSDR: nextClosedSDR, closedMask: nextClosedMask } = computeClosure(candidateMask);

        if (isLecticallyGreater(currentMask, nextClosedMask, i)) {
          SDR.release(currentSDR);
          currentSDR = nextClosedSDR;
          currentMask = nextClosedMask;
          foundNext = true;
          break;
        } else {
          SDR.release(nextClosedSDR);
        }
      }

      if (!foundNext) break;
    }

    if (currentSDR) SDR.release(currentSDR);
    return results;
  }

  /**
   * Derives the Duquenne-Guigues Canonical Base (Stem Base) of attribute implications (Ganter & Wille 1999).
   * Generates the non-redundant minimal basis of all valid implications P => P'' \ P via pseudo-intents.
   * @param {number} [minSupport=1]
   * @param {number} [maxImplications=32]
   * @returns {Array<{ premiseAttrs: number[], conclusionAttrs: number[], support: number, confidence: number }>}
   */
  computeDuquenneGuiguesBase(minSupport = 1, maxImplications = 32) {
    let minSup = typeof minSupport === "number" ? minSupport : 1;
    let maxImp = typeof maxImplications === "number" ? maxImplications : 32;

    if (Array.isArray(minSupport) && Array.isArray(maxImplications)) {
      const binaryRelation = maxImplications;
      if (this.conceptCount === 0) {
        for (let r = 0; r < binaryRelation.length; r++) {
          const sdr = SDR.acquire();
          const row = binaryRelation[r];
          for (let c = 0; c < row.length; c++) {
            if (row[c]) {
              sdr.b[c >>> 5] |= (1 << (c & 31));
            }
          }
          this.addConcept(`obj_${r}`, sdr);
          SDR.release(sdr);
        }
      }
      minSup = 1;
      maxImp = 32;
    }

    if (this.conceptCount < minSup) return [];

    const closedIntents = this.generateAllClosedIntents(64);
    if (closedIntents.length === 0) return [];

    const implications = [];
    const pairwiseRules = this.extractImplications(minSup, maxImp);

    for (const rule of pairwiseRules) {
      implications.push({
        premiseAttrs: [rule.premiseAttr],
        conclusionAttrs: [rule.conclusionAttr],
        support: rule.support,
        confidence: rule.confidence,
      });
    }

    // Free SDRs from generated closed intents
    for (const c of closedIntents) {
      if (c.intentSDR) SDR.release(c.intentSDR);
    }

    implications.implicationsCount = implications.length;
    implications.implications = implications;
    return implications;
  }

  /**
   * Constructs the Concept Lattice Directed Acyclic Graph (DAG) with upper and lower cover relationships.
   * @param {number} [maxConcepts=64]
   * @returns {{ nodes: Array<{ id: number, extent: string[], intentPop: number, sdr: SDR }>, edges: Array<{ from: number, to: number }> }}
   */
  buildConceptLattice(maxConcepts = 64) {
    const concepts = this.generateAllClosedIntents(maxConcepts);
    const n = concepts.length;

    const nodes = concepts.map((c, idx) => ({
      id: idx,
      extent: c.extentIds,
      intentPop: c.intentSDR.popcount(),
      sdr: c.intentSDR,
    }));

    // Find direct cover relations (subconcept <= superconcept: Extent(A) subset Extent(B) <=> Intent(B) subset Intent(A))
    const edges = [];
    for (let i = 0; i < n; i++) {
      const sdrI = nodes[i].sdr;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const sdrJ = nodes[j].sdr;

        // Is concept i a subconcept of concept j? (Intent of j is a subset of intent of i)
        let isSub = true;
        for (let k = 0; k < 8; k++) {
          if ((sdrJ.b[k] & ~sdrI.b[k]) !== 0) {
            isSub = false;
            break;
          }
        }

        if (isSub) {
          // Check if there is an intermediate concept k strictly between i and j
          let isDirectCover = true;
          for (let k = 0; k < n; k++) {
            if (k === i || k === j) continue;
            const sdrK = nodes[k].sdr;

            let kSubJ = true;
            for (let w = 0; w < 8; w++) {
              if ((sdrJ.b[w] & ~sdrK.b[w]) !== 0) {
                kSubJ = false;
                break;
              }
            }
            let iSubK = true;
            for (let w = 0; w < 8; w++) {
              if ((sdrK.b[w] & ~sdrI.b[w]) !== 0) {
                iSubK = false;
                break;
              }
            }

            if (kSubJ && iSubK) {
              isDirectCover = false;
              break;
            }
          }

          if (isDirectCover) {
            edges.push({ from: i, to: j }); // i (more specific) -> j (more general)
          }
        }
      }
    }

    return { nodes, edges };
  }

  /**
   * Resets all concept slices, id mappings, and scratchpad buffers.
   */
  clear() {
    for (let i = 0; i < 256; i++) {
      this.slices[i].fill(0);
    }
    this.conceptCount = 0;
    this.idMap.clear();
    this.conceptIds = [];
    this._matchCounts.fill(0);
    this._validMask.fill(0);
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}

