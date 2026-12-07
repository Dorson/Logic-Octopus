import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";

/**
 * Bitwise Resonator Network (Hyperdimensional Computing).
 * Solves the factorization problem (Binding / Unbinding) in O(L * I) where L is dictionary size and I is iterations.
 * High-performance bit-parallel execution for breaking down composite cognitive structures.
 */
export class BitwiseResonatorNetwork {
  constructor(maxIterations = 10, threshold = 0.8) {
    this.maxIterations = maxIterations;
    this.threshold = threshold;
    this._xBuf = new Uint32Array(8);
    this._yBuf = new Uint32Array(8);
    this._zBuf = new Uint32Array(8);
    this._sBuf = new Uint32Array(8);
    this._pBuf = new Uint32Array(8);
    this._oBuf = new Uint32Array(8);
    this._temp1 = new Uint32Array(8);
    this._temp2 = new Uint32Array(8);
  }

  /**
   * Resonates upon a complex scene representation S (created by Superposition or Binding)
   * and attempts to factorize it into constituent cognitive roles and fillers.
   * S \approx (X_1 * Y_1) + (X_2 * Y_2)
   *
   * @param {SDR} sceneSDR The composite scene
   * @param {Array<SDR>} codebookX Allowed factors for the first term
   * @param {Array<SDR>} codebookY Allowed factors for the second term
   * @returns {Object|null} The dominating factor pair
   */
  factorize(sceneSDR, codebookX, codebookY) {
    if (
      !codebookX ||
      !codebookY ||
      codebookX.length === 0 ||
      codebookY.length === 0
    )
      return null;

    const xBuf = this._xBuf;
    const yBuf = this._yBuf;
    const zBuf = this._zBuf;

    // Initialize estimates with random superposition of codebook
    this._superpose(codebookX, xBuf);
    this._superpose(codebookY, yBuf);

    let converged = false;
    let iter = 0;
    let bestX = null;
    let bestY = null;

    while (iter < this.maxIterations && !converged) {
      // Unbind Y from Scene to estimate X. Scene = bind(X, Y) -> X = reverseRotateBind(Scene, Y)
      Bitwise.reverseRotateBind(sceneSDR.b, yBuf, zBuf, 17);
      let matchX = this._nearestNeighbor(zBuf, codebookX);
      if (!matchX) break;

      // Unbind X from Scene to estimate Y. Scene = bind(X, Y) -> Y = bind(Scene, rotate(X))
      Bitwise.rotateBind(matchX.sdr ? matchX.sdr.b : matchX.b, sceneSDR.b, zBuf, 17);
      let matchY = this._nearestNeighbor(zBuf, codebookY);
      if (!matchY) break;

      // Output masking update to state
      const mxb = matchX.sdr ? matchX.sdr.b : matchX.b;
      const myb = matchY.sdr ? matchY.sdr.b : matchY.b;
      for (let i = 0; i < 8; i++) {
        xBuf[i] = mxb[i];
        yBuf[i] = myb[i];
      }

      // Check convergence
      if (bestX === matchX && bestY === matchY) {
        converged = true;
        break;
      }

      bestX = matchX;
      bestY = matchY;
      iter++;
    }

    if (bestX && bestY) {
      return {
        role: bestX,
        filler: bestY,
        confidence: Math.max(0.1, 1.0 - (iter / this.maxIterations) * 0.5),
        iterations: iter + 1,
        converged,
      };
    }
    return null; // Failed to factorize clearly
  }

  /**
   * Factorizes a 3-way bound composite SDR into Subject, Predicate, and Object factors.
   * Scene = bind(S, bind(P, O))
   * @param {SDR} sceneSDR
   * @param {Array<SDR|Object>} codebookSubj
   * @param {Array<SDR|Object>} codebookPred
   * @param {Array<SDR|Object>} codebookObj
   * @returns {{ subject: any, predicate: any, object: any, confidence: number, iterations: number, converged: boolean }|null}
   */
  factorizeTriplet(sceneSDR, codebookSubj, codebookPred, codebookObj) {
    if (!sceneSDR || !codebookSubj?.length || !codebookPred?.length || !codebookObj?.length) {
      return null;
    }

    const sBuf = this._sBuf;
    const pBuf = this._pBuf;
    const oBuf = this._oBuf;
    const temp1 = this._temp1;
    const temp2 = this._temp2;

    this._superpose(codebookSubj, sBuf);
    this._superpose(codebookPred, pBuf);
    this._superpose(codebookObj, oBuf);

    let converged = false;
    let iter = 0;
    let bestS = null;
    let bestP = null;
    let bestO = null;

    while (iter < this.maxIterations && !converged) {
      // 1. Unbind (P * O) from Scene to estimate S
      Bitwise.rotateBind(pBuf, oBuf, temp1, 11);
      Bitwise.reverseRotateBind(sceneSDR.b, temp1, temp2, 17);
      const matchS = this._nearestNeighbor(temp2, codebookSubj);
      if (!matchS) break;

      // 2. Unbind (S * O) from Scene to estimate P
      const sb = matchS.sdr ? matchS.sdr.b : matchS.b;
      Bitwise.reverseRotateBind(sceneSDR.b, sb, temp1, 17);
      Bitwise.reverseRotateBind(temp1, oBuf, temp2, 11);
      const matchP = this._nearestNeighbor(temp2, codebookPred);
      if (!matchP) break;

      // 3. Unbind (S * P) from Scene to estimate O
      const pb = matchP.sdr ? matchP.sdr.b : matchP.b;
      Bitwise.reverseRotateBind(sceneSDR.b, sb, temp1, 17);
      Bitwise.rotateBind(pb, temp1, temp2, 11);
      const matchO = this._nearestNeighbor(temp2, codebookObj);
      if (!matchO) break;

      const ob = matchO.sdr ? matchO.sdr.b : matchO.b;
      for (let i = 0; i < 8; i++) {
        sBuf[i] = sb[i];
        pBuf[i] = pb[i];
        oBuf[i] = ob[i];
      }

      if (bestS === matchS && bestP === matchP && bestO === matchO) {
        converged = true;
        break;
      }

      bestS = matchS;
      bestP = matchP;
      bestO = matchO;
      iter++;
    }

    if (bestS && bestP && bestO) {
      return {
        subject: bestS,
        predicate: bestP,
        object: bestO,
        confidence: Math.max(0.1, 1.0 - (iter / this.maxIterations) * 0.5),
        iterations: iter + 1,
        converged,
      };
    }
    return null;
  }

  /**
   * Factorizes a composite bound SDR against all nodes in the GraphManager.
   * @param {SDR} sceneSDR
   * @param {Object} graphManager
   * @returns {Object|null}
   */
  factorizeFromGraph(sceneSDR, graphManager) {
    if (!graphManager || !graphManager.nodes || !sceneSDR) return null;
    
    let candidates = [];
    if (graphManager.chunkManager) {
      candidates = graphManager.chunkManager.getLocalizedCandidates(sceneSDR, 128);
    } else {
      let count = 0;
      for (const node of graphManager.nodes.values()) {
        if (node.sdr) {
          candidates.push(node);
          count++;
          if (count >= 128) break;
        }
      }
    }

    if (candidates.length === 0) return null;

    return this.factorize(sceneSDR, candidates, candidates);
  }

  /**
   * Factorizes a 3-way bound composite SDR (Subject, Predicate, Object) against the GraphManager.
   * @param {SDR} sceneSDR
   * @param {Object} graphManager
   * @returns {{ subject: any, predicate: any, object: any, confidence: number, iterations: number, converged: boolean }|null}
   */
  factorizeTripletFromGraph(sceneSDR, graphManager) {
    if (!graphManager || !graphManager.nodes || !sceneSDR) return null;

    let candidates = [];
    if (graphManager.chunkManager) {
      candidates = graphManager.chunkManager.getLocalizedCandidates(sceneSDR, 128);
    } else {
      let count = 0;
      for (const node of graphManager.nodes.values()) {
        if (node.sdr) {
          candidates.push(node);
          count++;
          if (count >= 128) break;
        }
      }
    }

    if (candidates.length === 0) return null;
    return this.factorizeTriplet(sceneSDR, candidates, candidates, candidates);
  }

  _superpose(sdrs, outBuf) {
    if (sdrs.length === 0) return;

    // Instead of majority consensus (which collapses highly sparse vectors to 0),
    // use a bitsliced accumulator followed by K-Winners-Take-All to strictly maintain sparsity.
    if (!this.bitBank) {
      this.bitBank = Array.from({ length: 8 }, () => new Uint32Array(8));
    }
    for (let i = 0; i < 8; i++) this.bitBank[i].fill(0);

    for (const c of sdrs) {
      const sdr = c.sdr || c;
      if (sdr && sdr.b) {
        Bitwise.bitslicedAdd(this.bitBank, sdr.b);
      }
    }

    // Target sparsity for SDRs is roughly 15-40 bits. We pick 24 as a good generic sparse activation.
    Bitwise.bitslicedKWinners(this.bitBank, 24, outBuf);
  }

  _nearestNeighbor(queryBuf, codebook) {
    let best = null;
    let bestSim = -1;
    for (const candidate of codebook) {
      const sdr = candidate.sdr || candidate;
      if (!sdr || !sdr.b) continue;
      const sim = Bitwise.hybridSimilarity(queryBuf, sdr.b);
      if (sim > bestSim) {
        bestSim = sim;
        best = candidate;
        if (sim >= 0.98) break; // Early termination on near-exact match
      }
    }
    if (bestSim > 0.05) {
      // Minimum activation bound
      return best;
    }
    return null;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this._xBuf.fill(0);
    this._yBuf.fill(0);
    this._zBuf.fill(0);
    this._sBuf.fill(0);
    this._pBuf.fill(0);
    this._oBuf.fill(0);
    this._temp1.fill(0);
    this._temp2.fill(0);
    if (this.bitBank) {
      for (let i = 0; i < 8; i++) this.bitBank[i].fill(0);
    }
  }
}
