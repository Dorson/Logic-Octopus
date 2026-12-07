import { Sys } from "../utils.js";
import { SDR } from "../structs.js";
import { bus } from "../bus.js";

const UI = {
  log: (type, msg) => bus.emit("SYS_LOG", { type, msg }),
};

export class HierarchicalMemory {
  constructor(agent, bitIntel) {
    this.agent = agent;
    this.bitIntel = bitIntel;
    this.wordBuffer = [];
    this.tokenBuffer = [];
    this.sentenceBuffer = [];
    this.delimiters = new Set([".", "!", "?", "\n", ";"]);
    this.nodes = new Map(); // Store composite nodes here to prevent main graph pollution
    this.maxNodes = 1000;
  }

  /**
   * Rational Analysis of Memory (Anderson & Schooler ACT-R Model):
   * Computes base-level activation A_i = ln(sum (t - t_k)^-d) + beta_i + sum_j W_j S_ji
   * @param {Object} node Memory chunk node
   * @param {SDR} [contextSDR] Current working memory context SDR
   * @param {number} [d=0.5] Power-law decay exponent
   * @returns {number} Activation level A_i in (-inf, +inf)
   */
  computeRationalActivation(node, contextSDR = null, d = 0.5) {
    if (!node) return -Infinity;
    const now = Date.now();
    const accesses = node.accessHistory || [node.born || now];

    // Base-level log odds: ln( sum_{k=1}^n (t - t_k)^-d )
    let sumDecayed = 0;
    for (const t of accesses) {
      const elapsedSec = Math.max(0.05, (now - t) / 1000.0);
      sumDecayed += Math.pow(elapsedSec, -d);
    }
    const baseLevel = Math.log(Math.max(1e-6, sumDecayed));
    const priorOffset = (node.blf !== undefined ? node.blf : 0.5) * 2.0;

    // Contextual associative spread: S_ji
    let associativeSpread = 0;
    if (contextSDR && node.sdr) {
      const sim = contextSDR.hybridSimilarity(node.sdr);
      associativeSpread = sim * 1.5;
    }

    return baseLevel + priorOffset + associativeSpread;
  }

  _recordAccess(node) {
    if (!node) return;
    if (!node.accessHistory) node.accessHistory = [];
    node.accessHistory.push(Date.now());
    if (node.accessHistory.length > 20) {
      node.accessHistory.shift();
    }
  }

  _evictOldest() {
    if (this.nodes.size <= this.maxNodes) return;
    const toRemoveCount = Math.max(1, Math.floor(this.maxNodes * 0.1));
    const entries = Array.from(this.nodes.values());
    const contextSDR = this.agent?.workingMemory?.contextSDR || null;

    // Rank by ACT-R rational activation (lowest activation evicted first)
    entries.sort((a, b) => {
      const actA = this.computeRationalActivation(a, contextSDR);
      const actB = this.computeRationalActivation(b, contextSDR);
      return actA - actB;
    });

    for (let i = 0; i < toRemoveCount && i < entries.length; i++) {
      const n = entries[i];
      if (n) {
        if (this.bitIntel?.lsh && n.sdr) {
          try {
            this.bitIntel.lsh.remove(n.id, n.sdr);
          } catch (e) {}
        }
        if (n.sdr) {
          try {
            SDR.release(n.sdr);
          } catch (e) {}
        }
        this.nodes.delete(n.id);
      }
    }
  }

  ingest(token, sdr) {
    if (!token) return;
    if (this.delimiters.has(token)) {
      this.tokenBuffer.push(token);
      this.processSentence();
      return;
    }

    if (sdr) {
      this.wordBuffer.push(sdr);
      this.tokenBuffer.push(token);
      const lastChar = token.slice(-1);
      if (this.delimiters.has(lastChar)) {
        this.processSentence();
        return;
      }
      if (this.wordBuffer.length > 20) this.processSentence(); // Cap sentence length
    }
  }

  processSentence() {
    if (this.wordBuffer.length < 3) {
      // Ignore very short sentences
      this.wordBuffer = [];
      this.tokenBuffer = [];
      return;
    }

    const sentenceSDR = SDR.sentence(this.wordBuffer);
    let sentenceText = this.tokenBuffer.join(" ");
    sentenceText = sentenceText.replace(/\s+([.!?\n;])/g, "$1");

    const id = Sys.hash(sentenceText);
    const now = Date.now();
    const node = {
      id,
      lbl: sentenceText,
      sdr: sentenceSDR,
      blf: 0.5,
      act: 1,
      ft: 128,
      fp: 255,
      oIds: [],
      oNames: [],
      flags: 64,
      born: now,
      accessHistory: [now],
      isCore: false,
    };
    this.nodes.set(id, node);
    if (this.bitIntel?.lsh) {
      this.bitIntel.lsh.insert(id, sentenceSDR); // Index for retrieval
    }

    if (this.lastSentenceId) {
      // We can't use adjMatrix for these as they aren't in the main graph.
      // Just store sequentially in oIds if needed, or rely on LSH.
      const lastNode = this.nodes.get(this.lastSentenceId);
      if (lastNode) {
        lastNode.oIds.push(id);
        lastNode.oNames.push(sentenceText);
      }
    }
    this.lastSentenceId = id;

    this.sentenceBuffer.push({ sdr: sentenceSDR, id: id, text: sentenceText });
    this.wordBuffer = [];
    this.tokenBuffer = [];

    this._evictOldest();

    if (this.sentenceBuffer.length >= 5) {
      this.processParagraph();
    }
  }

  processParagraph() {
    if (this.sentenceBuffer.length < 2) {
      this.sentenceBuffer = [];
      return;
    }

    const sdrs = this.sentenceBuffer.map((x) => x.sdr);
    const paraSDR = SDR.paragraph(sdrs);

    const paraText = this.sentenceBuffer.map((x) => x.text).join(" ");
    const lbl = paraText.substring(0, 100) + "...";
    const id = Sys.hash(lbl);
    const now = Date.now();

    const node = {
      id,
      lbl,
      sdr: paraSDR,
      blf: 0.6,
      act: 1,
      ft: 128,
      fp: 255,
      oIds: [],
      oNames: [],
      flags: 128,
      born: now,
      accessHistory: [now],
      isCore: false,
      fullText: paraText,
    };
    this.nodes.set(id, node);
    if (this.bitIntel?.lsh) {
      this.bitIntel.lsh.insert(id, paraSDR);
    }

    // Link sentences to paragraph
    this.sentenceBuffer.forEach((sent) => {
      const sentNode = this.nodes.get(sent.id);
      if (sentNode) {
        sentNode.oIds.push(id);
        sentNode.oNames.push(lbl);
      }
    });

    this.sentenceBuffer = [];
    this._evictOldest();
    UI.log("MEM", `Chunked paragraph: ${node.lbl}`);
  }

  /**
   * Fuzzy ART (Adaptive Resonance Theory) Episodic Clustering:
   * Performs real-time fast-commit slow-recode category learning with match-based vigilance gating.
   * Prevents catastrophic forgetting by creating new categories when vigilance threshold rho is violated.
   * @param {SDR} inputSDR Input pattern
   * @param {string} label Episodic memory label
   * @param {Object} [options] { rho?: number, alpha?: number, beta?: number }
   * @returns {{ categoryId: string, isNewCategory: boolean, resonanceMatch: number, prototypeSdr: SDR, explanation: string }}
   */
  adaptiveResonanceCluster(inputSDR, label = "", options = {}) {
    if (!this.artCategories) {
      this.artCategories = new Map(); // catId -> { id, prototype: SDR, exemplarCount: number, items: Array<string> }
      this._artCatCounter = 0;
    }

    const _countBits = (sdr) => {
      if (!sdr || !sdr.b) return 0;
      let count = 0;
      for (let i = 0; i < sdr.b.length; i++) {
        let x = sdr.b[i] >>> 0;
        x = x - ((x >>> 1) & 0x55555555);
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        count += Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
      }
      return count;
    };

    const rho = options.rho !== undefined ? options.rho : 0.65; // Vigilance parameter [0, 1]
    const alpha = options.alpha !== undefined ? options.alpha : 0.01; // Choice parameter
    const beta = options.beta !== undefined ? options.beta : 0.8; // Learning rate

    const inputWeight = _countBits(inputSDR);
    if (inputWeight === 0) {
      return { categoryId: "cat_empty", isNewCategory: false, resonanceMatch: 0, prototypeSdr: null, explanation: "Empty input SDR." };
    }

    // 1. Category Choice: Compute T_j = |I ^ w_j| / (alpha + |w_j|)
    const categoryChoices = [];
    for (const cat of this.artCategories.values()) {
      const intersectionSdr = inputSDR.and(cat.prototype);
      const intersectionWeight = _countBits(intersectionSdr);
      const protoWeight = _countBits(cat.prototype);

      const choiceT = intersectionWeight / (alpha + protoWeight);
      const matchDegree = intersectionWeight / inputWeight;

      categoryChoices.push({
        cat,
        choiceT,
        matchDegree,
        intersectionSdr
      });
    }

    // Sort categories in descending order of activation T_j
    categoryChoices.sort((a, b) => b.choiceT - a.choiceT);

    // 2. Vigilance Test & Resonance Search
    let resonantChoice = null;
    for (const choice of categoryChoices) {
      if (choice.matchDegree >= rho) {
        // Vigilance passed -> Resonance!
        resonantChoice = choice;
        break;
      }
      // Mismatch Reset: Inhibit choice and try next
      if (choice.intersectionSdr) SDR.release(choice.intersectionSdr);
    }

    if (resonantChoice) {
      // 3. Slow-Recode / Fast-Commit Prototype Update
      const cat = resonantChoice.cat;
      const updatedProto = SDR.acquire();
      // Bitwise recoding with learning rate beta
      for (let i = 0; i < cat.prototype.b.length; i++) {
        const intersectionWord = inputSDR.b[i] & cat.prototype.b[i];
        if (beta >= 0.5) {
          updatedProto.b[i] = intersectionWord;
        } else {
          updatedProto.b[i] = cat.prototype.b[i];
        }
      }

      SDR.release(cat.prototype);
      cat.prototype = updatedProto;
      cat.exemplarCount++;
      if (label) cat.items.push(label);
      if (resonantChoice.intersectionSdr) SDR.release(resonantChoice.intersectionSdr);

      return {
        categoryId: cat.id,
        isNewCategory: false,
        resonanceMatch: resonantChoice.matchDegree,
        prototypeSdr: cat.prototype,
        explanation: `Resonance Achieved: Pattern matched Category [${cat.id}] with ${(resonantChoice.matchDegree * 100).toFixed(1)}% match (Vigilance rho: ${rho}).`
      };
    }

    // Clean up remaining allocated intersection SDRs
    for (const c of categoryChoices) {
      if (c.intersectionSdr) SDR.release(c.intersectionSdr);
    }

    // 4. Allocate New ART Category
    const newCatId = `art_cat_${++this._artCatCounter}`;
    const newProto = SDR.from(inputSDR);
    const newCat = {
      id: newCatId,
      prototype: newProto,
      exemplarCount: 1,
      items: label ? [label] : []
    };
    this.artCategories.set(newCatId, newCat);

    return {
      categoryId: newCatId,
      isNewCategory: true,
      resonanceMatch: 1.0,
      prototypeSdr: newProto,
      explanation: `Mismatch Reset: Vigilance test failed across all existing clusters. Committed new Category [${newCatId}].`
    };
  }

  /**
   * Retrieves episodic items matching top-down ART cognitive resonance.
   * @param {SDR} querySDR
   * @param {Object} [options] { rho?: number }
   * @returns {{ matches: Array<Object>, topCategory: Object|null, vigilancePassed: boolean }}
   */
  retrieveByResonance(querySDR, options = {}) {
    if (!this.artCategories || this.artCategories.size === 0 || !querySDR) {
      return { matches: [], topCategory: null, vigilancePassed: false };
    }

    const _countBits = (sdr) => {
      if (!sdr || !sdr.b) return 0;
      let count = 0;
      for (let i = 0; i < sdr.b.length; i++) {
        let x = sdr.b[i] >>> 0;
        x = x - ((x >>> 1) & 0x55555555);
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        count += Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
      }
      return count;
    };

    const rho = options.rho !== undefined ? options.rho : 0.5;
    const queryWeight = _countBits(querySDR);
    if (queryWeight === 0) return { matches: [], topCategory: null, vigilancePassed: false };

    const matches = [];
    for (const cat of this.artCategories.values()) {
      const intersectionSdr = querySDR.and(cat.prototype);
      const intersectionWeight = _countBits(intersectionSdr);
      const matchDegree = intersectionWeight / queryWeight;
      const sim = querySDR.hybridSimilarity(cat.prototype);
      SDR.release(intersectionSdr);

      if (matchDegree >= rho || sim >= rho) {
        matches.push({
          categoryId: cat.id,
          matchDegree,
          similarity: sim,
          exemplarCount: cat.exemplarCount,
          items: cat.items
        });
      }
    }

    matches.sort((a, b) => b.matchDegree - a.matchDegree);
    const topCategory = matches[0] || null;

    return {
      matches,
      topCategory,
      vigilancePassed: matches.length > 0
    };
  }

  /**
   * Retrieves memory chunks ranked by Anderson & Schooler Rational Base-Level Activation.
   * @param {SDR} querySDR Query SDR pattern
   * @param {Object} [options] Options { topK?: number, threshold?: number, d?: number }
   * @returns {Array<{ node: Object, activation: number, similarity: number }>}
   */
  retrieveByRationalActivation(querySDR, options = {}) {
    if (!querySDR || this.nodes.size === 0) return [];
    const topK = options.topK || 5;
    const threshold = options.threshold !== undefined ? options.threshold : -5.0;
    const d = options.d !== undefined ? options.d : 0.5;

    const scored = [];
    for (const node of this.nodes.values()) {
      if (!node || !node.sdr) continue;
      const sim = querySDR.hybridSimilarity(node.sdr);
      const act = this.computeRationalActivation(node, querySDR, d);
      if (act >= threshold) {
        scored.push({ node, activation: act, similarity: sim });
      }
    }

    scored.sort((a, b) => b.activation - a.activation);
    const results = scored.slice(0, topK);

    // Record access for retrieved nodes
    for (const r of results) {
      this._recordAccess(r.node);
    }

    return results;
  }

  destroy() {
    if (this.artCategories) {
      for (const cat of this.artCategories.values()) {
        if (cat.prototype) {
          try {
            SDR.release(cat.prototype);
          } catch (e) {}
        }
      }
      this.artCategories.clear();
    }
    for (const node of this.nodes.values()) {
      if (node && node.sdr) {
        try {
          SDR.release(node.sdr);
        } catch (e) {}
      }
    }
    this.nodes.clear();
    for (const s of this.sentenceBuffer) {
      if (s && s.sdr) {
        try {
          SDR.release(s.sdr);
        } catch (e) {}
      }
    }
    this.sentenceBuffer = [];
    this.wordBuffer = [];
    this.tokenBuffer = [];
  }
}
