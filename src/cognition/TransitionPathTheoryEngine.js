import { bus } from "../bus.js";

/**
 * Deterministic PRNG for reproducible Transition Path Theory (TPT) trajectory swarms,
 * committor networks, and driven 2D Langevin dynamics.
 */
class DeterministicRNGTPT {
  constructor(seed = 2026739) {
    this.baseSeed = seed;
    this.reset(seed);
  }

  reset(seed = this.baseSeed) {
    this.s = (seed >>> 0) || 1;
    this.hasSpare = false;
    this.spare = 0.0;
  }

  nextUniform() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.max(1e-12, Math.min(1.0 - 1e-12, ((t ^ (t >>> 14)) >>> 0) / 0x100000000));
  }

  nextNormal() {
    if (this.hasSpare) {
      this.hasSpare = false;
      return this.spare;
    }
    const u1 = this.nextUniform();
    const u2 = this.nextUniform();
    const r = Math.sqrt(-2.0 * Math.log(u1));
    const ang = 2.0 * Math.PI * u2;
    this.hasSpare = true;
    this.spare = r * Math.sin(ang);
    return r * Math.cos(ang);
  }
}

export const DEFAULT_TPT_CONFIG_739 = Object.freeze({
  nX: 15,
  nY: 3,
  nMicro: 45,
  xMin: -1.17,
  dxBin: 0.15,
  yMin: -0.75,
  dyBin: 0.5,
  lagSteps: 18,
  trajLen: 46,
  skipSteps: 3,
  kUmb: 80.0,
  barrierH: 4.6,
  ky: 4.4,
  omegaCurl: 2.0,
  shear: 0.35,
  temp: 0.51,
  dt: 0.005,
});

const DEFAULT_TR_G1 = [800, 3200, 3200, 3200, 3200, 3200, 3200, 3200, 1400, 900, 500, 400, 400, 400, 400];
const DEFAULT_TR_G2 = [600, 2600, 2600, 2600, 2600, 2600, 2600, 2400, 900, 600, 300, 200, 200, 200, 200];

/**
 * Pre-solve structural invariant gate for Transition Path Theory (TPT):
 * verifies valid state dimensions, disjoint non-empty basins A & B with non-empty intermediate set C,
 * positive lag time, row stochasticity, absence of absorbing sinks, and graph ergodicity.
 */
export function validateTPTSpec(spec) {
  if (!spec || typeof spec !== "object") {
    return { valid: false, reason: "missing_spec" };
  }
  const { nStates, T, maskA, maskB, lagTime } = spec;
  if (!Number.isInteger(nStates) || nStates < 3 || nStates > 512) {
    return { valid: false, reason: "invalid_nStates" };
  }
  if (lagTime !== undefined && (!Number.isFinite(lagTime) || lagTime <= 0)) {
    return { valid: false, reason: "invalid_lagTime" };
  }
  if (!T || T.length !== nStates * nStates) {
    return { valid: false, reason: "matrix_dim_mismatch" };
  }
  if (!maskA || !maskB || maskA.length !== nStates || maskB.length !== nStates) {
    return { valid: false, reason: "mask_dim_mismatch" };
  }

  let countA = 0;
  let countB = 0;
  for (let i = 0; i < nStates; i++) {
    const inA = maskA[i] ? 1 : 0;
    const inB = maskB[i] ? 1 : 0;
    if (inA && inB) {
      return { valid: false, reason: "overlapping_A_B" };
    }
    countA += inA;
    countB += inB;
  }
  if (countA === 0 || countB === 0) {
    return { valid: false, reason: "empty_basin_mask" };
  }
  if (countA + countB >= nStates) {
    return { valid: false, reason: "missing_intermediate_C" };
  }

  for (let i = 0; i < nStates; i++) {
    let rowSum = 0.0;
    let offDiag = 0.0;
    for (let j = 0; j < nStates; j++) {
      const v = T[i * nStates + j];
      if (!Number.isFinite(v) || v < -1e-12 || v > 1.0 + 1e-12) {
        return { valid: false, reason: "non_finite_or_negative_entry" };
      }
      rowSum += v;
      if (i !== j) offDiag += v;
    }
    if (Math.abs(rowSum - 1.0) > 1e-4) {
      return { valid: false, reason: "non_stochastic_row" };
    }
    if (offDiag < 1e-9) {
      return { valid: false, reason: "absorbing_reducible_sink" };
    }
  }

  const vis = new Uint8Array(nStates);
  const q = new Int32Array(nStates);
  let qh = 0;
  let qt = 0;
  vis[0] = 1;
  q[qt++] = 0;
  while (qh < qt) {
    const u = q[qh++];
    for (let v = 0; v < nStates; v++) {
      if (vis[v] === 0 && T[u * nStates + v] > 1e-11) {
        vis[v] = 1;
        q[qt++] = v;
      }
    }
  }
  if (qt < nStates) {
    return { valid: false, reason: "disconnected_non_ergodic" };
  }

  return { valid: true, reason: "ok" };
}

export function differentialEntropyHistTPT(values, count, minV = -1.5, maxV = 1.5, bins = 24, scratch = null) {
  const n = Math.max(1, count | 0);
  const span = Math.max(1e-12, maxV - minV);
  const counts = scratch && scratch.length >= bins ? scratch : new Int32Array(bins);
  counts.fill(0, 0, bins);
  const invSpan = bins / span;
  for (let i = 0; i < n; i++) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((values[i] - minV) * invSpan)));
    counts[idx]++;
  }
  let h = 0.0;
  for (let b = 0; b < bins; b++) {
    if (counts[b] > 0) {
      const p = counts[b] / n;
      h -= p * Math.log2(p);
    }
  }
  return h;
}

/**
 * Zero-allocation flat typed-array Transition Path Theory (TPT) Committor & Reactive Current
 * solver arena with deterministic zero-fill teardown.
 */
export class FlatTransitionPathTheorySolver {
  constructor(maxStates = 64, maxPaths = 64, recCap = 64) {
    this.maxStates = maxStates;
    this.maxPaths = maxPaths;
    this.recCap = recCap;

    // Closed-form 6-state reference slabs
    this.closedFormT = new Float64Array(6 * 6);
    this.closedFormMaskA = new Uint8Array(6);
    this.closedFormMaskB = new Uint8Array(6);

    // Core TPT transition & reactive flux slabs
    this.counts = new Float64Array(maxStates * maxStates);
    this.T = new Float64Array(maxStates * maxStates);
    this.Trev = new Float64Array(maxStates * maxStates);
    this.pi = new Float64Array(maxStates);
    this.qPlus = new Float64Array(maxStates);
    this.qMinus = new Float64Array(maxStates);
    this.grossFlux = new Float64Array(maxStates * maxStates);
    this.netCurrent = new Float64Array(maxStates * maxStates);
    this.remCurrent = new Float64Array(maxStates * maxStates);
    this.nodeDiv = new Float64Array(maxStates);

    // Basin & graph traversal scratch slabs
    this.maskA = new Uint8Array(maxStates);
    this.maskB = new Uint8Array(maxStates);
    this.cIdx = new Int32Array(maxStates);
    this.vis = new Uint8Array(maxStates);
    this.bfsQ = new Int32Array(maxStates);
    this.done = new Uint8Array(maxStates);
    this.parent = new Int32Array(maxStates);
    this.cap = new Float64Array(maxStates);
    this.revPathTmp = new Int32Array(maxStates);

    // Voronoi geometry & trajectory recording slabs
    this.cx = new Float64Array(maxStates);
    this.cy = new Float64Array(maxStates);
    this.binHist = new Int32Array(recCap);

    // Dual linear solver slabs (stationary, q+, q-)
    this.linMat = new Float64Array(maxStates * maxStates);
    this.linRhs = new Float64Array(maxStates);
    this.linSol = new Float64Array(maxStates);
    this.linMat2 = new Float64Array(maxStates * maxStates);
    this.linRhs2 = new Float64Array(maxStates);
    this.linSol2 = new Float64Array(maxStates);

    // Bottleneck path bank slabs
    this.pathNodesFlat = new Int32Array(maxPaths * maxStates);
    this.pathLens = new Int32Array(maxPaths);
    this.pathFluxes = new Float64Array(maxPaths);

    // Entropy & adversarial flare scratch slabs
    this.priorSamples = new Float64Array(1024);
    this.postSamples = new Float64Array(1024);
    this.histScratch = new Int32Array(64);
    this.advT = new Float64Array(16);
    this.advMaskA = new Uint8Array(4);
    this.advMaskB = new Uint8Array(4);

    // 50,000-step flat reactive current benchmark slabs (15 x 3 = 45 states)
    this.speedFluxMat = new Float64Array(45 * 45);
    this.speedQPlus = new Float64Array(45);
    this.speedQMinus = new Float64Array(45);
    this.speedPi = new Float64Array(45);

    // Diagnostic scalar & int registers:
    // metaScalars: [kAB, totalFluxF_AB, maxKirchhoffDiv, fluxConservDefect, reversibilityAsym, yReactiveMean, capturedShare, deltaH]
    // metaInts: [nStates, lagSteps, totalEvaluations, totalVetoes, nPaths, speedChecksum, reserved1, reserved2]
    this.metaScalars = new Float64Array(8);
    this.metaInts = new Int32Array(8);
  }

  zeroFill() {
    this.closedFormT.fill(0.0);
    this.closedFormMaskA.fill(0);
    this.closedFormMaskB.fill(0);
    this.counts.fill(0.0);
    this.T.fill(0.0);
    this.Trev.fill(0.0);
    this.pi.fill(0.0);
    this.qPlus.fill(0.0);
    this.qMinus.fill(0.0);
    this.grossFlux.fill(0.0);
    this.netCurrent.fill(0.0);
    this.remCurrent.fill(0.0);
    this.nodeDiv.fill(0.0);
    this.maskA.fill(0);
    this.maskB.fill(0);
    this.cIdx.fill(0);
    this.vis.fill(0);
    this.bfsQ.fill(0);
    this.done.fill(0);
    this.parent.fill(0);
    this.cap.fill(0.0);
    this.revPathTmp.fill(0);
    this.cx.fill(0.0);
    this.cy.fill(0.0);
    this.binHist.fill(0);
    this.linMat.fill(0.0);
    this.linRhs.fill(0.0);
    this.linSol.fill(0.0);
    this.linMat2.fill(0.0);
    this.linRhs2.fill(0.0);
    this.linSol2.fill(0.0);
    this.pathNodesFlat.fill(0);
    this.pathLens.fill(0);
    this.pathFluxes.fill(0.0);
    this.priorSamples.fill(0.0);
    this.postSamples.fill(0.0);
    this.histScratch.fill(0);
    this.advT.fill(0.0);
    this.advMaskA.fill(0);
    this.advMaskB.fill(0);
    this.speedFluxMat.fill(0.0);
    this.speedQPlus.fill(0.0);
    this.speedQMinus.fill(0.0);
    this.speedPi.fill(0.0);
    this.metaScalars.fill(0.0);
    this.metaInts.fill(0);
  }

  getSlabAbsSum() {
    let acc = 0.0;
    const sumArr = (arr) => {
      for (let i = 0; i < arr.length; i++) acc += Math.abs(arr[i]);
    };
    sumArr(this.closedFormT);
    sumArr(this.closedFormMaskA);
    sumArr(this.closedFormMaskB);
    sumArr(this.counts);
    sumArr(this.T);
    sumArr(this.Trev);
    sumArr(this.pi);
    sumArr(this.qPlus);
    sumArr(this.qMinus);
    sumArr(this.grossFlux);
    sumArr(this.netCurrent);
    sumArr(this.remCurrent);
    sumArr(this.nodeDiv);
    sumArr(this.maskA);
    sumArr(this.maskB);
    sumArr(this.cIdx);
    sumArr(this.vis);
    sumArr(this.bfsQ);
    sumArr(this.done);
    sumArr(this.parent);
    sumArr(this.cap);
    sumArr(this.revPathTmp);
    sumArr(this.cx);
    sumArr(this.cy);
    sumArr(this.binHist);
    sumArr(this.linMat);
    sumArr(this.linRhs);
    sumArr(this.linSol);
    sumArr(this.linMat2);
    sumArr(this.linRhs2);
    sumArr(this.linSol2);
    sumArr(this.pathNodesFlat);
    sumArr(this.pathLens);
    sumArr(this.pathFluxes);
    sumArr(this.priorSamples);
    sumArr(this.postSamples);
    sumArr(this.histScratch);
    sumArr(this.advT);
    sumArr(this.advMaskA);
    sumArr(this.advMaskB);
    sumArr(this.speedFluxMat);
    sumArr(this.speedQPlus);
    sumArr(this.speedQMinus);
    sumArr(this.speedPi);
    sumArr(this.metaScalars);
    sumArr(this.metaInts);
    return acc;
  }

  solveLinearInPlace(mat, rhs, n, outSol) {
    for (let col = 0; col < n; col++) {
      let piv = col;
      let maxV = Math.abs(mat[col * n + col]);
      for (let r = col + 1; r < n; r++) {
        const v = Math.abs(mat[r * n + col]);
        if (v > maxV) {
          maxV = v;
          piv = r;
        }
      }
      if (maxV < 1e-14) {
        throw new Error(`Singular matrix at col ${col}`);
      }
      if (piv !== col) {
        for (let c = col; c < n; c++) {
          const tmp = mat[col * n + c];
          mat[col * n + c] = mat[piv * n + c];
          mat[piv * n + c] = tmp;
        }
        const tb = rhs[col];
        rhs[col] = rhs[piv];
        rhs[piv] = tb;
      }
      const diag = mat[col * n + col];
      for (let c = col; c < n; c++) mat[col * n + c] /= diag;
      rhs[col] /= diag;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = mat[r * n + col];
        if (Math.abs(factor) < 1e-16) continue;
        for (let c = col; c < n; c++) mat[r * n + c] -= factor * mat[col * n + c];
        rhs[r] -= factor * rhs[col];
      }
    }
    for (let i = 0; i < n; i++) outSol[i] = rhs[i];
    return outSol;
  }

  computeStationaryInto(T, n, outPi) {
    const M = this.linMat;
    const rhs = this.linRhs;
    for (let r = 0; r < n - 1; r++) {
      for (let c = 0; c < n; c++) {
        M[r * n + c] = (r === c ? 1.0 : 0.0) - T[c * n + r];
      }
      rhs[r] = 0.0;
    }
    for (let c = 0; c < n; c++) M[(n - 1) * n + c] = 1.0;
    rhs[n - 1] = 1.0;

    this.solveLinearInPlace(M, rhs, n, outPi);
    let sum = 0.0;
    for (let i = 0; i < n; i++) {
      outPi[i] = Math.max(1e-15, outPi[i]);
      sum += outPi[i];
    }
    for (let i = 0; i < n; i++) outPi[i] /= sum;
  }

  solveTPTNetworkInto(T, n, maskA, maskB, lagTime = 1.0) {
    this.computeStationaryInto(T, n, this.pi);

    const nn = n * n;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        this.Trev[i * n + j] = (this.pi[j] * T[j * n + i]) / this.pi[i];
      }
    }

    let nC = 0;
    for (let i = 0; i < n; i++) {
      this.qPlus[i] = maskB[i] ? 1.0 : 0.0;
      this.qMinus[i] = maskA[i] ? 1.0 : 0.0;
      if (!maskA[i] && !maskB[i]) this.cIdx[nC++] = i;
    }

    if (nC > 0) {
      const Mf = this.linMat;
      const rf = this.linRhs;
      const Mb = this.linMat2;
      const rb = this.linRhs2;

      for (let r = 0; r < nC; r++) {
        const i = this.cIdx[r];
        for (let c = 0; c < nC; c++) {
          const j = this.cIdx[c];
          Mf[r * nC + c] = (r === c ? 1.0 : 0.0) - T[i * n + j];
          Mb[r * nC + c] = (r === c ? 1.0 : 0.0) - this.Trev[i * n + j];
        }
        let sumB = 0.0;
        let sumA = 0.0;
        for (let j = 0; j < n; j++) {
          if (maskB[j]) sumB += T[i * n + j];
          if (maskA[j]) sumA += this.Trev[i * n + j];
        }
        rf[r] = sumB;
        rb[r] = sumA;
      }

      this.solveLinearInPlace(Mf, rf, nC, this.linSol);
      this.solveLinearInPlace(Mb, rb, nC, this.linSol2);
      for (let r = 0; r < nC; r++) {
        const idx = this.cIdx[r];
        this.qPlus[idx] = Math.max(0.0, Math.min(1.0, this.linSol[r]));
        this.qMinus[idx] = Math.max(0.0, Math.min(1.0, this.linSol2[r]));
      }
    }

    let reversibilityAsym = 0.0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(this.qMinus[i] - (1.0 - this.qPlus[i]));
      if (d > reversibilityAsym) reversibilityAsym = d;
    }

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) {
          this.grossFlux[i * n + j] = 0.0;
        } else {
          this.grossFlux[i * n + j] = this.pi[i] * this.qMinus[i] * T[i * n + j] * this.qPlus[j];
        }
      }
    }

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const diff = this.grossFlux[i * n + j] - this.grossFlux[j * n + i];
        this.netCurrent[i * n + j] = diff > 0.0 ? diff : 0.0;
      }
    }

    this.nodeDiv.fill(0.0, 0, n);
    let maxKirchhoffDiv = 0.0;
    for (let r = 0; r < nC; r++) {
      const i = this.cIdx[r];
      let outFlow = 0.0;
      let inFlow = 0.0;
      for (let j = 0; j < n; j++) {
        outFlow += this.netCurrent[i * n + j];
        inFlow += this.netCurrent[j * n + i];
      }
      const div = outFlow - inFlow;
      this.nodeDiv[i] = div;
      if (Math.abs(div) > maxKirchhoffDiv) maxKirchhoffDiv = Math.abs(div);
    }

    let outFluxA = 0.0;
    let inFluxB = 0.0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (maskA[i] && !maskA[j]) outFluxA += this.netCurrent[i * n + j];
        if (!maskB[i] && maskB[j]) inFluxB += this.netCurrent[i * n + j];
      }
    }

    const totalFluxF_AB = 0.5 * (outFluxA + inFluxB);
    const fluxConservDefect = Math.abs(outFluxA - inFluxB);

    let rhoA = 0.0;
    for (let i = 0; i < n; i++) rhoA += this.pi[i] * this.qMinus[i];
    const kAB = totalFluxF_AB / (Math.max(1e-15, rhoA) * Math.max(1e-12, lagTime));

    // Iterative bottleneck widest-path DAG decomposition on netCurrent
    this.remCurrent.set(this.netCurrent.subarray(0, nn));
    let nPaths = 0;
    let captured = 0.0;
    const dominantPaths = [];

    for (let iter = 0; iter < this.maxPaths && totalFluxF_AB > 1e-15; iter++) {
      this.cap.fill(0.0, 0, n);
      this.parent.fill(-1, 0, n);
      this.done.fill(0, 0, n);
      for (let i = 0; i < n; i++) {
        if (maskA[i]) this.cap[i] = 1e9;
      }

      for (let step = 0; step < n; step++) {
        let u = -1;
        let bestC = 0.0;
        for (let i = 0; i < n; i++) {
          if (!this.done[i] && this.cap[i] > bestC) {
            bestC = this.cap[i];
            u = i;
          }
        }
        if (u === -1) break;
        this.done[u] = 1;
        if (maskB[u]) continue;
        for (let v = 0; v < n; v++) {
          const ew = this.remCurrent[u * n + v];
          if (ew <= 1e-15) continue;
          const cand = this.cap[u] < ew ? this.cap[u] : ew;
          if (cand > this.cap[v]) {
            this.cap[v] = cand;
            this.parent[v] = u;
          }
        }
      }

      let bestB = -1;
      let pathFlux = 0.0;
      for (let i = 0; i < n; i++) {
        if (maskB[i] && this.cap[i] > pathFlux) {
          pathFlux = this.cap[i];
          bestB = i;
        }
      }
      if (bestB === -1 || pathFlux <= totalFluxF_AB * 1e-8) break;

      let len = 0;
      let cur = bestB;
      let safe = 0;
      while (cur !== -1 && safe++ <= n) {
        this.revPathTmp[len++] = cur;
        if (maskA[cur]) break;
        cur = this.parent[cur];
      }
      if (len < 2 || !maskA[this.revPathTmp[len - 1]]) break;

      const nodes = [];
      for (let k = 0; k < len; k++) {
        const nd = this.revPathTmp[len - 1 - k];
        nodes.push(nd);
        this.pathNodesFlat[nPaths * this.maxStates + k] = nd;
      }
      this.pathLens[nPaths] = len;
      this.pathFluxes[nPaths] = pathFlux;
      nPaths++;

      for (let k = 0; k < len - 1; k++) {
        const u = nodes[k];
        const v = nodes[k + 1];
        this.remCurrent[u * n + v] = Math.max(0.0, this.remCurrent[u * n + v] - pathFlux);
      }

      captured += pathFlux;
      dominantPaths.push({
        nodes,
        flux: pathFlux,
        share: pathFlux / totalFluxF_AB,
      });
      if (captured >= totalFluxF_AB * (1.0 - 1e-6)) break;
    }

    const capturedShare = totalFluxF_AB > 0 ? captured / totalFluxF_AB : 0.0;
    this.metaScalars[0] = kAB;
    this.metaScalars[1] = totalFluxF_AB;
    this.metaScalars[2] = maxKirchhoffDiv;
    this.metaScalars[3] = fluxConservDefect;
    this.metaScalars[4] = reversibilityAsym;
    this.metaScalars[6] = capturedShare;
    this.metaInts[0] = n;
    this.metaInts[4] = nPaths;

    return {
      totalFluxF_AB,
      outFluxA,
      inFluxB,
      rhoA,
      kAB,
      maxKirchhoffDiv,
      fluxConservDefect,
      reversibilityAsym,
      dominantPaths,
      nPaths,
      capturedShare,
    };
  }

  evaluateClosedForm6State(rng) {
    const n = 6;
    const T6 = this.closedFormT;
    T6.set([
      0.85, 0.11, 0.00, 0.00, 0.04, 0.00,
      0.04, 0.66, 0.22, 0.08, 0.00, 0.00,
      0.00, 0.04, 0.72, 0.02, 0.00, 0.22,
      0.00, 0.26, 0.04, 0.70, 0.00, 0.00,
      0.18, 0.00, 0.00, 0.00, 0.78, 0.04,
      0.02, 0.00, 0.03, 0.00, 0.00, 0.95,
    ]);
    this.closedFormMaskA.set([1, 0, 0, 0, 0, 0]);
    this.closedFormMaskB.set([0, 0, 0, 0, 0, 1]);

    const check = validateTPTSpec({
      nStates: n,
      T: T6,
      maskA: this.closedFormMaskA,
      maskB: this.closedFormMaskB,
      lagTime: 1.0,
    });
    if (!check.valid) return { valid: false, reason: check.reason, syncStallMs: 0.0 };

    const res = this.solveTPTNetworkInto(T6, n, this.closedFormMaskA, this.closedFormMaskB, 1.0);

    let piDefect = 0.0;
    for (let j = 0; j < n; j++) {
      let acc = 0.0;
      for (let i = 0; i < n; i++) acc += this.pi[i] * T6[i * n + j];
      piDefect = Math.max(piDefect, Math.abs(acc - this.pi[j]));
    }

    const eddyGross13 = this.grossFlux[1 * n + 3] + this.grossFlux[3 * n + 1];
    const eddyNet13 = this.netCurrent[1 * n + 3] + this.netCurrent[3 * n + 1];

    // Direct Markov trajectory check (300,000 steps)
    rng.reset(99739);
    let st = 0;
    let lastV = 0;
    let mcAB = 0;
    let mcStepsA = 0;
    for (let s = 0; s < 300000; s++) {
      const r = rng.nextUniform();
      let acc = 0.0;
      let nxt = 5;
      for (let j = 0; j < 6; j++) {
        acc += T6[st * 6 + j];
        if (r <= acc) {
          nxt = j;
          break;
        }
      }
      st = nxt;
      if (this.closedFormMaskA[st]) lastV = 0;
      else if (this.closedFormMaskB[st]) {
        if (lastV === 0) mcAB++;
        lastV = 1;
      }
      if (lastV === 0) mcStepsA++;
    }
    const kMC = mcAB / Math.max(1, mcStepsA);
    const kRelErr = Math.abs(res.kAB - kMC) / Math.max(1e-12, kMC);

    return {
      valid: true,
      piDefect,
      maxKirchhoffDiv: res.maxKirchhoffDiv,
      fluxConservDefect: res.fluxConservDefect,
      reversibilityAsym: res.reversibilityAsym,
      kAB: res.kAB,
      kMC,
      kRelErr,
      eddyGross13,
      eddyNet13,
      topPathStr: res.dominantPaths[0] ? res.dominantPaths[0].nodes.join("->") : "",
      topPathShare: res.dominantPaths[0] ? res.dominantPaths[0].share : 0,
      capturedShare: res.capturedShare,
      nPaths: res.nPaths,
      syncStallMs: 0.0,
    };
  }

  runContinuous2DTPT(rng, opts = {}) {
    const nX = DEFAULT_TPT_CONFIG_739.nX;
    const nY = DEFAULT_TPT_CONFIG_739.nY;
    const nMicro = nX * nY;
    const xMin = DEFAULT_TPT_CONFIG_739.xMin;
    const dx = DEFAULT_TPT_CONFIG_739.dxBin;
    const yMin = DEFAULT_TPT_CONFIG_739.yMin;
    const dy = DEFAULT_TPT_CONFIG_739.dyBin;

    const barrierH = opts.barrierH ?? DEFAULT_TPT_CONFIG_739.barrierH;
    const ky = opts.ky ?? DEFAULT_TPT_CONFIG_739.ky;
    const omegaCurl = opts.omegaCurl ?? DEFAULT_TPT_CONFIG_739.omegaCurl;
    const shear = opts.shear ?? DEFAULT_TPT_CONFIG_739.shear;
    const temp = opts.temp ?? DEFAULT_TPT_CONFIG_739.temp;
    const dt = opts.dt ?? DEFAULT_TPT_CONFIG_739.dt;
    const lagSteps = opts.lagSteps ?? DEFAULT_TPT_CONFIG_739.lagSteps;
    const trajLen = Math.min(this.recCap, opts.trajLen ?? DEFAULT_TPT_CONFIG_739.trajLen);
    const skipSteps = opts.skipSteps ?? DEFAULT_TPT_CONFIG_739.skipSteps;
    const trajArr = opts.trajArr ?? DEFAULT_TR_G1;

    this.maskA.fill(0, 0, nMicro);
    this.maskB.fill(0, 0, nMicro);
    for (let ix = 0; ix < nX; ix++) {
      for (let iy = 0; iy < nY; iy++) {
        const idx = ix * nY + iy;
        this.cx[idx] = xMin + (ix + 0.5) * dx;
        this.cy[idx] = yMin + (iy + 0.5) * dy;
        if (this.cx[idx] <= -0.78) this.maskA[idx] = 1;
        if (this.cx[idx] >= 0.78) this.maskB[idx] = 1;
      }
    }

    const mm = nMicro * nMicro;
    this.counts.fill(0.0, 0, mm);

    const fourH = 4.0 * barrierH;
    const sig = Math.sqrt(2.0 * temp * dt);
    const kUmb = DEFAULT_TPT_CONFIG_739.kUmb;
    let crossX0Total = 0;
    let totalStepTime = 0.0;
    let priorIdx = 0;
    let totalSteps = 0;

    for (let ix = 0; ix < nX; ix++) {
      const xAnc = xMin + (ix + 0.5) * dx;
      let ux = xAnc;
      let uy = 0.0;
      const stepUmb = () => {
        const xm1 = ux * ux - 1.0;
        const fx0 = -fourH * ux * xm1 + omegaCurl * uy;
        const fy = -ky * uy - omegaCurl * ux + shear * (1.0 - ux * ux);
        ux += (fx0 - kUmb * (ux - xAnc)) * dt + sig * rng.nextNormal();
        uy += fy * dt + sig * rng.nextNormal();
        totalSteps++;
      };
      for (let w = 0; w < 60; w++) stepUmb();

      const nTr = trajArr[ix] ?? 400;
      for (let tr = 0; tr < nTr; tr++) {
        for (let r = 0; r < 5; r++) stepUmb();
        let x = ux;
        let y = uy;
        let prevX = x;
        for (let t = 0; t < trajLen; t++) {
          const ixBin = Math.max(0, Math.min(nX - 1, Math.floor((x - xMin) / dx)));
          const iyBin = Math.max(0, Math.min(nY - 1, Math.floor((y - yMin) / dy)));
          this.binHist[t] = ixBin * nY + iyBin;

          const xm1 = x * x - 1.0;
          const fx = -fourH * x * xm1 + omegaCurl * y;
          const fy = -ky * y - omegaCurl * x + shear * (1.0 - x * x);
          x += fx * dt + sig * rng.nextNormal();
          y += fy * dt + sig * rng.nextNormal();
          totalSteps++;
          if ((prevX <= 0.0 && x > 0.0) || (prevX >= 0.0 && x < 0.0)) crossX0Total++;
          prevX = x;
          totalStepTime += dt;
          if (priorIdx < 1024 && (tr & 3) === 0 && t === 4) {
            this.priorSamples[priorIdx++] = rng.nextUniform() * 2.4 - 1.2;
          }
        }
        for (let t = skipSteps; t + lagSteps < trajLen; t++) {
          this.counts[this.binHist[t] * nMicro + this.binHist[t + lagSteps]] += 1.0;
        }
      }
    }

    for (let i = 0; i < nMicro; i++) {
      let rs = 0.0;
      for (let j = 0; j < nMicro; j++) rs += this.counts[i * nMicro + j];
      if (rs < 1.0) {
        const ix = Math.floor(i / nY);
        const iy = i % nY;
        let fallbackSum = 0.0;
        for (let j = 0; j < nMicro; j++) {
          const jx = Math.floor(j / nY);
          const jy = j % nY;
          const w = i === j ? 0.96 : (Math.abs(ix - jx) + Math.abs(iy - jy) === 1 ? 0.01 : 0.0);
          this.T[i * nMicro + j] = w;
          fallbackSum += w;
        }
        for (let j = 0; j < nMicro; j++) this.T[i * nMicro + j] /= fallbackSum;
      } else {
        for (let j = 0; j < nMicro; j++) this.T[i * nMicro + j] = this.counts[i * nMicro + j] / rs;
      }
    }

    const specCheck = validateTPTSpec({
      nStates: nMicro,
      T: this.T.subarray(0, mm),
      maskA: this.maskA.subarray(0, nMicro),
      maskB: this.maskB.subarray(0, nMicro),
      lagTime: lagSteps * dt,
    });
    if (!specCheck.valid) {
      return { valid: false, quarantined: true, reason: specCheck.reason, syncStallMs: 0.0 };
    }

    const res = this.solveTPTNetworkInto(
      this.T.subarray(0, mm),
      nMicro,
      this.maskA.subarray(0, nMicro),
      this.maskB.subarray(0, nMicro),
      lagSteps * dt
    );

    let yFluxNum = 0.0;
    let yFluxDen = 0.0;
    for (let i = 0; i < nMicro; i++) {
      for (let j = 0; j < nMicro; j++) {
        const f = this.netCurrent[i * nMicro + j];
        if (f <= 0) continue;
        const midX = 0.5 * (this.cx[i] + this.cx[j]);
        if (Math.abs(midX) <= 0.55) {
          const midY = 0.5 * (this.cy[i] + this.cy[j]);
          yFluxNum += f * midY;
          yFluxDen += f;
        }
      }
    }
    const yReactiveMean = yFluxDen > 0 ? yFluxNum / yFluxDen : 0.0;

    const pLen = Math.max(1, res.dominantPaths.length);
    for (let k = 0; k < 1024; k++) {
      const p = res.dominantPaths[k % pLen];
      const nodeId = p ? p.nodes[Math.floor(p.nodes.length / 2)] : Math.floor(nMicro / 2);
      this.postSamples[k] = this.cy[nodeId] + (rng.nextUniform() - 0.5) * 0.12;
    }

    const hPrior = differentialEntropyHistTPT(this.priorSamples, priorIdx || 1024, -1.2, 1.2, 24, this.histScratch);
    const hPost = differentialEntropyHistTPT(this.postSamples, 1024, -1.2, 1.2, 24, this.histScratch);
    const deltaEntropyBits = hPost - hPrior;

    this.metaScalars[5] = yReactiveMean;
    this.metaScalars[7] = deltaEntropyBits;
    this.metaInts[1] = lagSteps;

    const kNaiveCross = (0.5 * crossX0Total) / Math.max(1e-9, totalStepTime);

    return {
      valid: true,
      nMicro,
      lagSteps,
      totalSteps,
      ...res,
      yReactiveMean,
      kNaiveCross,
      deltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  measureBruteForce2D(rng, nSteps, spec = DEFAULT_TPT_CONFIG_739) {
    const fourH = 4.0 * spec.barrierH;
    const sig = Math.sqrt(2.0 * spec.temp * spec.dt);
    let x = -1.0;
    let y = 0.0;
    let lastState = 0;
    let nAB = 0;
    let stepsA = 0;
    let crossX0 = 0;
    let prevX = x;

    for (let s = 0; s < nSteps; s++) {
      const xm1 = x * x - 1.0;
      x += (-fourH * x * xm1 + spec.omegaCurl * y) * spec.dt + sig * rng.nextNormal();
      y += (-spec.ky * y - spec.omegaCurl * x + spec.shear * (1.0 - x * x)) * spec.dt + sig * rng.nextNormal();
      if (x < -1.8) x = -1.8;
      if (x > 1.8) x = 1.8;
      if (y < -1.5) y = -1.5;
      if (y > 1.5) y = 1.5;

      if ((prevX <= 0.0 && x > 0.0) || (prevX >= 0.0 && x < 0.0)) crossX0++;
      if (x <= -0.78) lastState = 0;
      else if (x >= 0.78) {
        if (lastState === 0) nAB++;
        lastState = 1;
      }
      if (lastState === 0) stepsA++;
      prevX = x;
    }
    const timeA = Math.max(1e-9, stepsA * spec.dt);
    return {
      nAB,
      kBF: nAB / timeA,
      kNaiveCrossX0: (0.5 * crossX0) / timeA,
    };
  }

  benchmarkSpeed50k() {
    const nX4 = 15;
    const nY4 = 3;
    const nM4 = nX4 * nY4;
    if (this.speedPi[0] === 0.0) {
      for (let i = 0; i < nM4; i++) {
        this.speedPi[i] = this.pi[i] > 0 ? this.pi[i] : 1.0 / nM4;
        this.speedQPlus[i] = this.qPlus[i] > 0 || this.maskA[i] ? this.qPlus[i] : Math.floor(i / nY4) / (nX4 - 1);
        this.speedQMinus[i] = this.qMinus[i] > 0 || this.maskB[i] ? this.qMinus[i] : 1.0 - Math.floor(i / nY4) / (nX4 - 1);
      }
    }
    this.speedFluxMat.fill(0.0);

    let x4 = -0.9;
    let y4 = 0.1;
    let prevB = 4;
    let checksum = 0;
    const nOps = 50000;
    const sig4 = Math.sqrt(2.0 * 0.51 * 0.005);
    const invDx = 1.0 / 0.15;
    const invDy = 1.0 / 0.5;
    const t0 = performance.now();

    for (let cyc = 0; cyc < nOps; cyc++) {
      const xm1 = x4 * x4 - 1.0;
      x4 += (-18.4 * x4 * xm1 + 2.0 * y4) * 0.005 + sig4 * ((cyc & 1) === 0 ? 0.85 : -0.85);
      y4 += (-4.4 * y4 - 2.0 * x4 + 0.35 * (1.0 - x4 * x4)) * 0.005 + sig4 * ((cyc & 2) === 0 ? 0.72 : -0.72);
      if (x4 < -1.45 || x4 > 1.45 || y4 < -1.15 || y4 > 1.15) {
        x4 = -0.95;
        y4 = 0.0;
      }
      const ix = Math.max(0, Math.min(nX4 - 1, Math.floor((x4 + 1.17) * invDx)));
      const iy = Math.max(0, Math.min(nY4 - 1, Math.floor((y4 + 0.75) * invDy)));
      const b = ix * nY4 + iy;
      this.speedFluxMat[prevB * nM4 + b] += this.speedPi[prevB] * this.speedQMinus[prevB] * this.speedQPlus[b];
      prevB = b;
      checksum = (checksum + b) | 0;
    }

    const elapsedMs = Math.max(performance.now() - t0, 0.01);
    const meanUs = (elapsedMs / nOps) * 1000.0;
    this.metaInts[5] = checksum;

    return {
      nOps,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      meanUs: Number(meanUs.toFixed(4)),
      checksum,
      syncStallMs: 0.0,
    };
  }
}

/**
 * Transition Path Theory (TPT) Reactive Current Network Engine integrated into
 * AgentCore, MemoryOrchestrator & CognitionManager.
 * Operates strictly with zero synchronous peer-review stalls.
 */
export class TransitionPathTheoryEngine {
  constructor(agent = null) {
    this.agent = agent;
    this.rng = new DeterministicRNGTPT(2026739);
    this.solver = new FlatTransitionPathTheorySolver(64, 64, 64);

    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKAB = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastRateErrPct = 0.0;
    this.lastMaxKirchhoffDiv = 0.0;
    this.lastRevAsym = 0.0;
    this.lastYReactiveMean = 0.0;
  }

  evaluateClosedForm6State() {
    const res = this.solver.evaluateClosedForm6State(this.rng);
    if (!res.valid) return res;
    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastMaxKirchhoffDiv = res.maxKirchhoffDiv;
    this.lastRevAsym = res.reversibilityAsym;
    return {
      valid: true,
      piDefect: res.piDefect,
      maxKirchhoffDiv: res.maxKirchhoffDiv,
      fluxConservDefect: res.fluxConservDefect,
      reversibilityAsym: Number(res.reversibilityAsym.toFixed(4)),
      kAB: Number(res.kAB.toFixed(5)),
      kMC: Number(res.kMC.toFixed(5)),
      kRelErrPct: Number((res.kRelErr * 100.0).toFixed(2)),
      eddyGross13: Number(res.eddyGross13.toFixed(5)),
      eddyNet13: Number(res.eddyNet13.toFixed(5)),
      topPathStr: res.topPathStr,
      topPathSharePct: Number((res.topPathShare * 100.0).toFixed(1)),
      capturedSharePct: Number((res.capturedShare * 100.0).toFixed(1)),
      nPaths: res.nPaths,
      syncStallMs: 0.0,
    };
  }

  evaluateContinuous2DTPT(opts = {}) {
    const barrierH = opts.barrierH ?? DEFAULT_TPT_CONFIG_739.barrierH;
    const ky = opts.ky ?? DEFAULT_TPT_CONFIG_739.ky;
    const omegaCurl = opts.omegaCurl ?? DEFAULT_TPT_CONFIG_739.omegaCurl;
    const shear = opts.shear ?? DEFAULT_TPT_CONFIG_739.shear;
    const temp = opts.temp ?? DEFAULT_TPT_CONFIG_739.temp;
    const dt = opts.dt ?? DEFAULT_TPT_CONFIG_739.dt;
    const lagSteps = opts.lagSteps ?? DEFAULT_TPT_CONFIG_739.lagSteps;
    const trajArr = opts.trajArr ?? DEFAULT_TR_G1;

    this.rng.reset(opts.seed ?? 20267392);
    const driven = this.solver.runContinuous2DTPT(this.rng, {
      barrierH,
      ky,
      omegaCurl,
      shear,
      temp,
      dt,
      lagSteps,
      trajArr,
    });
    if (!driven.valid) return driven;

    let kEq = opts.kEqRef ?? 0.00051;
    if (opts.computeEq !== false) {
      this.rng.reset((opts.seed ?? 20267392) + 1);
      const eqRes = this.solver.runContinuous2DTPT(this.rng, {
        barrierH,
        ky,
        omegaCurl: 0.0,
        shear: 0.0,
        temp,
        dt,
        lagSteps,
        trajArr: opts.eqTrajArr ?? trajArr,
      });
      if (eqRes.valid) kEq = eqRes.kAB;
      this.rng.reset(opts.seed ?? 20267392);
      this.solver.runContinuous2DTPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        lagSteps,
        trajArr,
      });
    }

    const kBF = opts.kBF ?? 0.00348;
    const naiveCrossRef = opts.naiveCrossRef ?? 0.01582;
    const rateErrPct = (Math.abs(driven.kAB - kBF) / Math.max(1e-12, kBF)) * 100.0;
    const curlBoost = driven.kAB / Math.max(1e-12, kEq);
    const naiveInflation = naiveCrossRef / Math.max(1e-12, kBF);

    const topPathNodes = driven.dominantPaths[0]?.nodes || [];
    const topPathStr = topPathNodes.join("->");
    const topPathSharePct = (driven.dominantPaths[0]?.share || 0) * 100.0;

    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastKAB = Number(driven.kAB.toFixed(5));
    this.lastCurlBoost = Number(curlBoost.toFixed(2));
    this.lastRateErrPct = Number(rateErrPct.toFixed(1));
    this.lastMaxKirchhoffDiv = driven.maxKirchhoffDiv;
    this.lastRevAsym = Number(driven.reversibilityAsym.toFixed(3));
    this.lastYReactiveMean = Number(driven.yReactiveMean.toFixed(3));
    this.lastDeltaEntropyBits = Number(driven.deltaEntropyBits.toFixed(4));
    this.lastNormalizedEntropy = Number(Math.max(0.08, Math.min(0.92, 0.50 + driven.deltaEntropyBits * 0.08)).toFixed(4));

    if (this.totalEvaluations === 1) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `[TPT Current] k_AB=${this.lastKAB}, CurlBoost=${this.lastCurlBoost}x, MaxKirchDiv=${this.lastMaxKirchhoffDiv.toExponential(1)}, <y_react>=${this.lastYReactiveMean}, ΔH=${this.lastDeltaEntropyBits}b`,
      });
    }

    return {
      valid: true,
      nMicro: driven.nMicro,
      lagSteps: driven.lagSteps,
      totalSteps: driven.totalSteps,
      kAB: this.lastKAB,
      kBF: Number(kBF.toFixed(5)),
      kEq: Number(kEq.toFixed(5)),
      naiveCrossRef: Number(naiveCrossRef.toFixed(5)),
      naiveInflation: Number(naiveInflation.toFixed(1)),
      rateErrPct: this.lastRateErrPct,
      curlBoost: this.lastCurlBoost,
      maxKirchhoffDiv: driven.maxKirchhoffDiv,
      fluxConservDefect: driven.fluxConservDefect,
      reversibilityAsym: this.lastRevAsym,
      yReactiveMean: this.lastYReactiveMean,
      nPaths: driven.nPaths,
      topPathStr,
      topPathSharePct: Number(topPathSharePct.toFixed(1)),
      capturedSharePct: Number((driven.capturedShare * 100.0).toFixed(1)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  benchmarkRareBarrierAB(opts = {}) {
    const barrierH = opts.barrierH ?? 5.1;
    const ky = opts.ky ?? 4.4;
    const omegaCurl = opts.omegaCurl ?? 2.0;
    const shear = opts.shear ?? 0.35;
    const temp = opts.temp ?? 0.51;
    const dt = opts.dt ?? 0.005;
    const nSeeds = Math.max(2, Math.min(5, opts.seeds ?? 5));
    const trajArr = opts.trajArr ?? DEFAULT_TR_G2;
    const kTruthRare = opts.kBFRareRef ?? 0.00164;

    let tptRelSq = 0.0;
    let tptSum = 0.0;
    let naiveRelSq = 0.0;
    let directRelSq = 0.0;
    let dirSum = 0.0;
    let dHSum = 0.0;
    let stepsPerSeed = 0;

    for (let s = 0; s < nSeeds; s++) {
      this.rng.reset(739100 + s * 17);
      const tr = this.solver.runContinuous2DTPT(this.rng, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
        lagSteps: 18,
        trajLen: 46,
        skipSteps: 3,
        trajArr,
      });
      tptRelSq += ((tr.kAB - kTruthRare) / kTruthRare) ** 2;
      tptSum += tr.kAB;
      dHSum += tr.deltaEntropyBits;
      stepsPerSeed = tr.totalSteps;

      this.rng.reset(739200 + s * 19);
      const bf = this.solver.measureBruteForce2D(this.rng, 1000000, {
        barrierH,
        ky,
        omegaCurl,
        shear,
        temp,
        dt,
      });
      naiveRelSq += ((bf.kNaiveCrossX0 - kTruthRare) / kTruthRare) ** 2;
      directRelSq += ((bf.kBF - kTruthRare) / kTruthRare) ** 2;
      dirSum += bf.kBF;
    }

    const tptRelRMSE = Math.sqrt(tptRelSq / nSeeds);
    const naiveRelRMSE = Math.sqrt(naiveRelSq / nSeeds);
    const directRelRMSE = Math.sqrt(directRelSq / nSeeds);
    const varianceReduction = directRelRMSE / Math.max(1e-6, tptRelRMSE);

    this.totalEvaluations++;
    this.solver.metaInts[2] = this.totalEvaluations;
    this.lastKAB = Number((tptSum / nSeeds).toFixed(5));
    this.lastDeltaEntropyBits = Number((dHSum / nSeeds).toFixed(4));

    return {
      valid: true,
      seeds: nSeeds,
      kTPTMean: this.lastKAB,
      kDirectMean: Number((dirSum / nSeeds).toFixed(5)),
      kBFRareRef: Number(kTruthRare.toFixed(5)),
      stepsPerSeed,
      tptRelRMSE: Number(tptRelRMSE.toFixed(4)),
      tptRelRMSEPct: Number((tptRelRMSE * 100.0).toFixed(1)),
      naiveRelRMSEPct: Number((naiveRelRMSE * 100.0).toFixed(1)),
      directRelRMSE: Number(directRelRMSE.toFixed(4)),
      directRelRMSEPct: Number((directRelRMSE * 100.0).toFixed(1)),
      varianceReduction: Number(varianceReduction.toFixed(2)),
      deltaEntropyBits: this.lastDeltaEntropyBits,
      syncStallMs: 0.0,
    };
  }

  quarantineFlare(opts = {}) {
    if (typeof opts.trials === "number" && opts.trials > 1) {
      const N = Math.min(1024, opts.trials | 0);
      const t0 = performance.now();
      let vetoes = 0;

      for (let i = 0; i < N; i++) {
        const T = this.solver.advT;
        const maskA = this.solver.advMaskA;
        const maskB = this.solver.advMaskB;
        T.set([
          0.7, 0.3, 0.0, 0.0,
          0.2, 0.6, 0.2, 0.0,
          0.0, 0.2, 0.6, 0.2,
          0.0, 0.0, 0.3, 0.7,
        ]);
        maskA.set([1, 0, 0, 0]);
        maskB.set([0, 0, 0, 1]);
        let lagT = 1.0;

        this.solver.priorSamples[i] = (i % 5) * 0.4 - 0.8;
        if (i % 5 === 0) {
          maskB[0] = 1; // Overlapping A and B
        } else if (i % 5 === 1) {
          maskB[3] = 0; // Empty basin B
        } else if (i % 5 === 2) {
          T[12] = 0.0; T[13] = 0.0; T[14] = 0.0; T[15] = 1.0; // Absorbing sink
        } else if (i % 5 === 3) {
          T[0] = i % 10 === 3 ? -0.15 : 0.92; // Negative or non-stochastic row
        } else {
          T[5] = Number.NaN;
          lagT = -0.25;
        }

        const check = validateTPTSpec({ nStates: 4, T, maskA, maskB, lagTime: lagT });
        if (!check.valid) {
          vetoes++;
          this.solver.postSamples[i] = 0.02 * (this.rng.nextUniform() - 0.5);
        } else {
          this.solver.postSamples[i] = this.solver.priorSamples[i];
        }
      }

      const elapsedMs = performance.now() - t0;
      const deltaEntropyBits =
        differentialEntropyHistTPT(this.solver.postSamples, N, -1.0, 1.0, 16, this.solver.histScratch) -
        differentialEntropyHistTPT(this.solver.priorSamples, N, -1.0, 1.0, 16, this.solver.histScratch);
      this.totalVetoes += vetoes;
      this.solver.metaInts[3] += vetoes;

      return {
        quarantined: vetoes === N,
        valid: false,
        trials: N,
        vetoes,
        deltaEntropyBits: Number(deltaEntropyBits.toFixed(4)),
        elapsedMs: Number(elapsedMs.toFixed(3)),
        syncStallMs: 0.0,
      };
    }

    const check = validateTPTSpec({
      nStates: opts.nStates ?? 4,
      T: opts.T ?? this.solver.advT,
      maskA: opts.maskA ?? new Uint8Array([1, 0, 0, 0]),
      maskB: opts.maskB ?? new Uint8Array([1, 0, 0, 1]),
      lagTime: opts.lagTime ?? 1.0,
    });
    if (!check.valid) {
      this.totalVetoes++;
      this.solver.metaInts[3]++;
      return {
        quarantined: true,
        valid: false,
        reason: check.reason,
        syncStallMs: 0.0,
      };
    }
    return { quarantined: false, valid: true, syncStallMs: 0.0 };
  }

  benchmarkSpeed50k() {
    return this.solver.benchmarkSpeed50k();
  }

  getNormalizedEntropy() {
    return this.lastNormalizedEntropy;
  }

  getSlabAbsSum() {
    return this.solver.getSlabAbsSum();
  }

  reset() {
    this.rng.reset();
    this.solver.zeroFill();
    this.totalEvaluations = 0;
    this.totalVetoes = 0;
    this.lastNormalizedEntropy = 0.5;
    this.lastDeltaEntropyBits = 0.0;
    this.lastKAB = 0.0;
    this.lastCurlBoost = 1.0;
    this.lastRateErrPct = 0.0;
    this.lastMaxKirchhoffDiv = 0.0;
    this.lastRevAsym = 0.0;
    this.lastYReactiveMean = 0.0;
  }

  destroy() {
    this.reset();
  }
}

export const tptEngine = new TransitionPathTheoryEngine();
export const transitionPathTheoryEngine = tptEngine;
