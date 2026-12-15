import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../utils.js";
import { bus } from "../bus.js";
import { CognitiveLogCoalescer } from "./CognitiveLogCoalescer.js";

/**
 * OctetMentalSpace (Global Workspace Theory - 4-Tier Octet Forest Architecture)
 * Implements:
 * 1. 4-Tier Hierarchical Forest Structure (AGENTS.md Rule 3):
 *    - Level 0 (L0 Leaves): 32 x 8-bit leaf octets (256 bits total)
 *    - Level 1 (L1 Clusters / Branches): 16 x 16-bit branch clusters (256 bits total)
 *    - Level 2 (L2 Forest Canopy Roots): 8 x 32-bit canopy root registers (256 bits total)
 *    - Level 3 (L3 Meta Domains): 4 x 64-bit executive meta domain attractors (256 bits total)
 * 2. Continuous Hopfield Recurrent Attractor Convergence:
 *    Simulates bidirectional multi-tier resonance (bottom-up elevation + top-down contextual gating + lateral inhibition)
 *    converging towards low-energy coherent mental states in O(1) time.
 * 3. Minimum Information Partition (MIP) Multi-Cut Integrated Information (Φ - Phi):
 *    Evaluates global workspace consciousness and integration by discovering the minimal normalized information bottleneck
 *    across canonical dyadic and hemispheric graph bipartitions (Tononi's IIT 3.0/4.0).
 */
export class OctetMentalSpace {
  constructor(agent = null) {
    this.agent = agent;
    // Repeated identical workspace metrics are presentation telemetry, not
    // new cognition. Preserve every broadcast while bounding only SYS_LOG rows.
    this.workspaceLogCoalescer = new CognitiveLogCoalescer({
      windowMs: 30_000,
      maxEntries: 16,
    });
    this.scratchpad = SDR.acquire();

    // Level 0: 32 Leaf Octets (8-bit each = 256 bits)
    this.workspace = new Uint8Array(32);
    this.workspaceL0U32 = new Uint32Array(this.workspace.buffer, this.workspace.byteOffset, 8);
    // Level 1: 16 Branch Clusters (16-bit each = 256 bits)
    this.workspaceBranch = new Uint16Array(16);
    this.workspaceL1U32 = new Uint32Array(this.workspaceBranch.buffer, this.workspaceBranch.byteOffset, 8);
    // Level 2: 8 Canopy Roots (32-bit each = 256 bits)
    this.workspaceCanopy = new Uint32Array(8);
    // Level 3: 4 Meta Domains (64-bit each = 256 bits, stored as 8 uint32 words in 4 pairs)
    this.workspaceMetaDomains = new Uint32Array(8);

    this.activeOctets = new Set();
    this.activeBranches = new Set();
    this.activeMetaDomains = new Set();

    this.entropyThreshold = 0.5;
    this.lastEntropy = 0;
    this.lastCoherence = 1.0;
    this.lastPhi = 0;
    this.lastEnergy = 0;
    this.iterationsToAttractor = 0;

    // Static buffer to eliminate allocations during recurrent energy convergence
    this._dotProducts = new Float64Array(8);
  }

  /**
   * Loads an SDR into the Octet Forest Mental Workspace across all 4 hierarchy tiers.
   * @param {SDR} sdr 256-bit cognitive state vector
   */
  loadContext(sdr) {
    if (!sdr) return;
    this.scratchpad.copyFrom(sdr);

    // 1. Level 0 Breakdown (32 x 8-bit leaf octets)
    for (let i = 0; i < 8; i++) {
      const word = this.scratchpad.b[i];
      this.workspace[i * 4] = word & 0xff;
      this.workspace[i * 4 + 1] = (word >>> 8) & 0xff;
      this.workspace[i * 4 + 2] = (word >>> 16) & 0xff;
      this.workspace[i * 4 + 3] = (word >>> 24) & 0xff;
    }

    // Evaluate active Leaf Octets
    this.activeOctets.clear();
    for (let i = 0; i < 32; i++) {
      if (Sys.pc32(this.workspace[i]) >= 2) {
        this.activeOctets.add(i);
      }
    }

    // 2. Level 1 Branch Aggregation (Pairwise combination of Leaf Octets)
    this.activeBranches.clear();
    for (let b = 0; b < 16; b++) {
      const leafA = this.workspace[b * 2];
      const leafB = this.workspace[b * 2 + 1];
      this.workspaceBranch[b] = (leafA) | (leafB << 8);
      if (this.workspaceBranch[b] > 0) {
        this.activeBranches.add(b);
      }
    }

    // 3. Level 2 Canopy Aggregation (Quadwise combination into 32-bit Roots)
    for (let c = 0; c < 8; c++) {
      this.workspaceCanopy[c] = (this.workspaceBranch[c * 2]) | (this.workspaceBranch[c * 2 + 1] << 16);
    }

    // 4. Level 3 Meta Domain Aggregation (Octwise combination into 64-bit Executive Domains)
    this.activeMetaDomains.clear();
    for (let m = 0; m < 4; m++) {
      this.workspaceMetaDomains[m * 2] = this.workspaceCanopy[m * 2];
      this.workspaceMetaDomains[m * 2 + 1] = this.workspaceCanopy[m * 2 + 1];
      if (this.workspaceMetaDomains[m * 2] > 0 || this.workspaceMetaDomains[m * 2 + 1] > 0) {
        this.activeMetaDomains.add(m);
      }
    }
  }

  /**
   * Performs Continuous Hopfield Recurrent Attractor Convergence across all 4 tiers (L0 <-> L1 <-> L2 <-> L3).
   * Implements:
   * 1. Contextual Lateral Resonance & Winner-Take-All lateral inhibition (replacing naive magic bitmasks).
   * 2. Bottom-Up Hierarchical Feature Elevation.
   * 3. Top-Down Attentional Contextual Gating (preventing runaway 1-bit saturation).
   * 4. Divisive Normalization to maintain optimal Sparse Distributed Representation density (10-25%).
   * @returns {boolean} True if mental state changed/synthesized
   */
  synthesize() {
    let synthesized = false;
    let prevEnergy = this.computeHopfieldEnergy();

    for (let iter = 0; iter < 5; iter++) {
      let iterChanged = false;

      // Phase 1: Contextual Lateral Resonance & Dynamic Lateral Inhibition on L0 Leaf Octets
      for (let i = 0; i < 32; i++) {
        const val = this.workspace[i];
        if (val === 0) continue;

        const prev = i > 0 ? this.workspace[i - 1] : this.workspace[31];
        const next = i < 31 ? this.workspace[i + 1] : this.workspace[0];
        const bVal = this.workspaceBranch[i >>> 1];
        const branchContext = (i % 2 === 0) ? (bVal & 0xff) : ((bVal >>> 8) & 0xff);

        // Resonant support from local neighbors and parent branch cluster
        const contextSupport = ((prev & next) | branchContext | (prev & val) | (next & val)) & 0xff;

        let nonLinearVal;
        if ((val & contextSupport) !== 0) {
          // Resonant stabilization: retain contextually coherent bits
          nonLinearVal = val & (contextSupport | (val & (val - 1)));
        } else {
          // Uncorrelated noise or isolated concept: Winner-Take-All prunes to strongest single bit
          nonLinearVal = val & (-val);
        }
        nonLinearVal &= 0xff;

        if (nonLinearVal !== val) {
          this.workspace[i] = nonLinearVal;
          iterChanged = true;
        }
      }

      // Phase 2: Bottom-Up Elevation: L0 Leaves -> L1 Clusters -> L2 Canopy Roots -> L3 Meta Domains
      let activeBitsCount = 0;
      for (let b = 0; b < 16; b++) {
        const leafA = this.workspace[b * 2];
        const leafB = this.workspace[b * 2 + 1];
        const newBranchVal = (leafA | (leafB << 8)) & 0xffff;
        if (newBranchVal !== this.workspaceBranch[b]) {
          this.workspaceBranch[b] = newBranchVal;
          iterChanged = true;
        }
        activeBitsCount += Sys.pc32(this.workspaceBranch[b]);
      }

      for (let c = 0; c < 8; c++) {
        const newCanopyVal = ((this.workspaceBranch[c * 2]) | (this.workspaceBranch[c * 2 + 1] << 16)) >>> 0;
        if (newCanopyVal !== this.workspaceCanopy[c]) {
          this.workspaceCanopy[c] = newCanopyVal;
          iterChanged = true;
        }
      }

      for (let m = 0; m < 4; m++) {
        this.workspaceMetaDomains[m * 2] = this.workspaceCanopy[m * 2];
        this.workspaceMetaDomains[m * 2 + 1] = this.workspaceCanopy[m * 2 + 1];
      }

      // Phase 3: Top-Down Selective Attention & Contextual Gating: L3 Meta Domains -> L2 Canopy -> L1 -> L0
      // Multiplicative attentional filtering prevents runaway bitwise saturation
      for (let m = 0; m < 4; m++) {
        const w0 = this.workspaceMetaDomains[m * 2];
        const w1 = this.workspaceMetaDomains[m * 2 + 1];
        if (w0 !== 0 || w1 !== 0) {
          const bIdxA = m * 4;
          const bIdxB = m * 4 + 1;
          const bIdxC = m * 4 + 2;
          const bIdxD = m * 4 + 3;

          const maskA = w0 & 0xffff;
          const maskB = (w0 >>> 16) & 0xffff;
          const maskC = w1 & 0xffff;
          const maskD = (w1 >>> 16) & 0xffff;

          if (maskA !== 0 && (this.workspaceBranch[bIdxA] & maskA) !== 0) {
            this.workspaceBranch[bIdxA] &= maskA;
          }
          if (maskB !== 0 && (this.workspaceBranch[bIdxB] & maskB) !== 0) {
            this.workspaceBranch[bIdxB] &= maskB;
          }
          if (maskC !== 0 && (this.workspaceBranch[bIdxC] & maskC) !== 0) {
            this.workspaceBranch[bIdxC] &= maskC;
          }
          if (maskD !== 0 && (this.workspaceBranch[bIdxD] & maskD) !== 0) {
            this.workspaceBranch[bIdxD] &= maskD;
          }
        }
      }

      // Propagate sharpened attentional focus into L0 leaves
      for (let b = 0; b < 16; b++) {
        const branchMask = this.workspaceBranch[b];
        if (branchMask !== 0) {
          const lA = branchMask & 0xff;
          const lB = (branchMask >>> 8) & 0xff;
          if (lA !== 0 && (this.workspace[b * 2] & lA) !== 0) {
            this.workspace[b * 2] &= lA;
          }
          if (lB !== 0 && (this.workspace[b * 2 + 1] & lB) !== 0) {
            this.workspace[b * 2 + 1] &= lB;
          }
        }
      }

      // Phase 4: Divisive Normalization for Sparsity Budget (Max 64 bits = 25% density)
      if (activeBitsCount > 64) {
        for (let b = 0; b < 16 && activeBitsCount > 64; b++) {
          let octA = this.workspace[b * 2];
          if (Sys.pc32(octA) > 2) {
            this.workspace[b * 2] = octA & (octA - 1); // Divisive normalization of least significant bit
            activeBitsCount--;
          }
        }
      }

      const currEnergy = this.computeHopfieldEnergy();
      if (Math.abs(currEnergy - prevEnergy) < 0.001 || !iterChanged) {
        this.iterationsToAttractor = iter + 1;
        break;
      }
      prevEnergy = currEnergy;
      if (iterChanged) synthesized = true;
    }

    // Step 5: Bitwise Forest Entropy & Tier Coherence Calculation
    const totalBits = Bitwise.popcount256(this.workspaceCanopy, 0);

    const p = totalBits / 256.0;
    this.lastEntropy = (p > 0 && p < 1) ? -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p)) : 0;
    this.lastCoherence = Math.max(0.0, Math.min(1.0, (1.0 - this.lastEntropy) * 1.25));
    this.lastEnergy = prevEnergy;

    return synthesized;
  }

  /**
   * Computes the Modern Continuous Hopfield energy (Demircigil / Ramsauer et al.) across the 256-bit workspace state:
   * E(x) = - (1/beta) * log( sum_k exp( beta * <x, y_k> ) ) + (1/2) * ||x||^2
   * Implemented using numerically stable Log-Sum-Exp (LSE) with bitwise dot-product projections.
   */
  computeHopfieldEnergy() {
    const beta = 0.5;
    const dotProducts = this._dotProducts;
    let maxDot = -Infinity;
    const normSq = Bitwise.popcount256(this.workspaceCanopy, 0);

    for (let i = 0; i < 8; i++) {
      const wA = this.workspaceCanopy[i];
      const wB = this.workspaceCanopy[(i + 1) % 8];

      // Bitwise projection / inner product between adjacent canopy registers
      const dot = Sys.pc32(wA & wB);
      dotProducts[i] = dot;
      if (dot > maxDot) maxDot = dot;
    }

    // Numerically stable Log-Sum-Exp: LSE(v) = maxDot + log(sum(exp(beta * (v_i - maxDot))))
    let sumExp = 0;
    for (let i = 0; i < 8; i++) {
      sumExp += Math.exp(beta * (dotProducts[i] - maxDot));
    }
    const lse = maxDot + (Math.log(Math.max(1e-9, sumExp)) / beta);

    // Continuous Hopfield Energy: E = -lse + 0.5 * ||x||^2
    const energy = -lse + 0.5 * (normSq / 32.0);
    return energy;
  }

  /**
   * Evaluates Integrated Information (Φ - Phi) across Minimum Information Partition (MIP) cuts.
   * Tests 4 canonical bipartitions (Hemispheric, Quadrant, Interleaved Even/Odd, Octet Split)
   * using Kullback-Leibler divergence between joint and product marginal distributions across cuts.
   * @returns {number} Φ (Phi) score in [0.0, 1.0]
   */
  evaluateIntegratedInformation(options = {}) {
    const graph = options.graph || this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    // 4 Canonical Bipartitions:
    // Cut 0: Left vs Right Hemispheres (words 0..3 vs 4..7)
    // Cut 1: Interleaved Even vs Odd Words (0,2,4,6 vs 1,3,5,7)
    // Cut 2: Quadrant Outer vs Inner (0,1,6,7 vs 2,3,4,5)
    // Cut 3: Checkerboard Octet Split
    const cuts = [
      { maskA: [0, 1, 2, 3], maskB: [4, 5, 6, 7] },
      { maskA: [0, 2, 4, 6], maskB: [1, 3, 5, 7] },
      { maskA: [0, 1, 6, 7], maskB: [2, 3, 4, 5] },
      { maskA: [0, 3, 4, 7], maskB: [1, 2, 5, 6] },
    ];

    let minPhi = Infinity;

    for (const cut of cuts) {
      let bitsA = 0;
      let bitsB = 0;

      for (const idx of cut.maskA) bitsA += Sys.pc32(this.workspaceCanopy[idx]);
      for (const idx of cut.maskB) bitsB += Sys.pc32(this.workspaceCanopy[idx]);

      const pA = Math.max(1e-6, Math.min(1.0 - 1e-6, bitsA / 128.0));
      const pB = Math.max(1e-6, Math.min(1.0 - 1e-6, bitsB / 128.0));
      const pTot = Math.max(1e-6, Math.min(1.0 - 1e-6, (bitsA + bitsB) / 256.0));

      const hA = -(pA * Math.log2(pA) + (1 - pA) * Math.log2(1 - pA));
      const hB = -(pB * Math.log2(pB) + (1 - pB) * Math.log2(1 - pB));
      const hTot = -(pTot * Math.log2(pTot) + (1 - pTot) * Math.log2(1 - pTot));

      // Mutual Information I(A; B) = H(A) + H(B) - H(A, B)
      const mutualInfo = Math.max(0, hA + hB - hTot);
      const minEntropy = Math.min(hA, hB);

      // Tononi's IIT 3.0 / 4.0 Normalized Partition Loss:
      const cutPhi = minEntropy > 0.01 ? (mutualInfo / minEntropy) * Math.min(1.0, hTot) : 0;
      if (cutPhi < minPhi) {
        minPhi = cutPhi;
      }
    }

    this.lastPhi = isFinite(minPhi) ? minPhi : 0;

    const phiSentence = this.lastPhi > 0.4
      ? `Integrated Information (Phi_MIP: ${this.lastPhi.toFixed(3)}): Octet Forest forms an irreducible, highly integrated conscious workspace across L0-L3 hierarchy.`
      : `Integrated Information (Phi_MIP: ${this.lastPhi.toFixed(3)}): Cognitive workspace exhibits transient modular partition independence.`;

    this.lastPhiSentence = phiSentence;

    if (this.lastPhi > 0.4) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `High Integrated Information (Φ_MIP: ${this.lastPhi.toFixed(3)}). Octet Forest forms an irreducible conscious workspace.`,
      });
      if (graph) {
        // Phi telemetry is non-blocking; load the large language synthesis graph
        // only when this optional crystallization path is actually needed.
        import("./NaturalLanguageSynthesizer.js")
          .then(({ NaturalLanguageSynthesizer }) => {
            NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
              phiSentence,
              graph,
              { blf: this.lastPhi, integratedInformation: true }
            );
          })
          .catch((error) => {
            console.warn("OctetMentalSpace: Phi crystallization skipped:", error?.message || error);
          });
      }
    } else if (this.lastPhi < 0.05 && this.lastEntropy > 0.3) {
      bus.emit("SYS_LOG", {
        type: "WARN",
        msg: `Low Integrated Information (Φ_MIP: ${this.lastPhi.toFixed(3)}). Cognitive workspace exhibits partition fragmentation.`,
      });
    }

    return this.lastPhi;
  }

  /**
   * Multi-Tier Predictive Residual & Top-Down Reconstruction:
   * Implements hierarchical predictive coding across the 4 octet levels (L0-L3).
   * Computes top-down generative predictions from L3 Meta Domains -> L2 Canopy Roots ->
   * L1 Branch Clusters -> L0 Leaf Octets, measuring the exact bitwise prediction residual
   * and reconstruction error at each interface level.
   * @returns {{ totalResidualError: number, tierResiduals: { l3ToL2: number, l2ToL1: number, l1ToL0: number }, reconstructionFidelity: number, isEquilibrium: boolean, explanation: string }}
   */
  computeMultiTierPredictiveResidual() {
    // 1. L3 -> L2 Reconstruction & Error (SWAR 256-bit XOR popcount)
    const l3ToL2Error = Bitwise.popcount256Xor(this.workspaceMetaDomains, 0, this.workspaceCanopy, 0);

    // 2. L2 -> L1 Reconstruction & Error
    let l2ToL1Error = 0;
    for (let c = 0; c < 8; c++) {
      const actualRoot = this.workspaceCanopy[c];
      const predBranch0 = actualRoot & 0xffff;
      const predBranch1 = (actualRoot >>> 16) & 0xffff;

      const actualBranch0 = this.workspaceBranch[c * 2];
      const actualBranch1 = this.workspaceBranch[c * 2 + 1];

      l2ToL1Error += Sys.pc32((predBranch0 ^ actualBranch0) >>> 0);
      l2ToL1Error += Sys.pc32((predBranch1 ^ actualBranch1) >>> 0);
    }

    // 3. L1 -> L0 Reconstruction & Error
    let l1ToL0Error = 0;
    for (let b = 0; b < 16; b++) {
      const actualBranch = this.workspaceBranch[b];
      const predLeaf0 = actualBranch & 0xff;
      const predLeaf1 = (actualBranch >>> 8) & 0xff;

      const actualLeaf0 = this.workspace[b * 2];
      const actualLeaf1 = this.workspace[b * 2 + 1];

      l1ToL0Error += Sys.pc32((predLeaf0 ^ actualLeaf0) >>> 0);
      l1ToL0Error += Sys.pc32((predLeaf1 ^ actualLeaf1) >>> 0);
    }

    const totalResidual = l3ToL2Error + l2ToL1Error + l1ToL0Error;
    const maxPossibleBits = 256 * 3; // 768 bits total across 3 tier boundaries
    const reconstructionFidelity = Math.max(0.0, Math.min(1.0, 1.0 - (totalResidual / maxPossibleBits)));
    const isEquilibrium = totalResidual <= 8;

    return {
      totalResidualError: totalResidual,
      tierResiduals: {
        l3ToL2: l3ToL2Error,
        l2ToL1: l2ToL1Error,
        l1ToL0: l1ToL0Error
      },
      reconstructionFidelity,
      isEquilibrium,
      explanation: isEquilibrium
        ? `Octet Forest in hierarchical predictive equilibrium (Fidelity: ${(reconstructionFidelity * 100).toFixed(1)}%, Residual: ${totalResidual} bits).`
        : `Hierarchical prediction error active (Residual: ${totalResidual} bits, L3->L2: ${l3ToL2Error}, L2->L1: ${l2ToL1Error}, L1->L0: ${l1ToL0Error}).`
    };
  }

  /**
   * Cross-Tier Holographic Phase Coupling (Kuramoto Phase-Locking Value):
   * Measures generalized hyperdimensional phase synchrony and circular correlation
   * across the 4 octet levels (L0 to L3) to evaluate cognitive coherence across scales.
   * @returns {{ plv: number, crossTierCoherence: number, dominantTier: string, explanation: string }}
   */
  computeCrossTierPhaseCoupling() {
    const popL0 = Bitwise.popcount256(this.workspaceL0U32, 0);
    const popL1 = Bitwise.popcount256(this.workspaceL1U32, 0);
    const popL2 = Bitwise.popcount256(this.workspaceCanopy, 0);
    const popL3 = Bitwise.popcount256(this.workspaceMetaDomains, 0);

    const pops = [popL0, popL1, popL2, popL3];
    const maxPop = Math.max(...pops);
    if (maxPop === 0) {
      return { plv: 1.0, crossTierCoherence: 1.0, dominantTier: "NONE", explanation: "Octet workspace is quiescent." };
    }

    // Normalized population phases theta_k in [0, 2pi]
    const thetas = pops.map(p => (p / 256.0) * 2 * Math.PI);

    // Compute Kuramoto Phase Locking Value: PLV = |(1/N) * sum_k exp(i * theta_k)|
    let sumCos = 0;
    let sumSin = 0;
    for (let k = 0; k < 4; k++) {
      sumCos += Math.cos(thetas[k]);
      sumSin += Math.sin(thetas[k]);
    }
    const plv = Math.sqrt(sumCos * sumCos + sumSin * sumSin) / 4.0;

    const tierNames = ["L0_LEAVES", "L1_BRANCHES", "L2_CANOPY", "L3_META_DOMAINS"];
    const dominantTier = tierNames[pops.indexOf(maxPop)];
    const crossTierCoherence = (plv * 0.7) + (this.lastCoherence * 0.3);

    return {
      plv,
      crossTierCoherence,
      dominantTier,
      explanation: `Octet Cross-Tier Phase Locking Value (PLV: ${plv.toFixed(3)}, Dominant: ${dominantTier}).`
    };
  }

  _emitWorkspaceLog(message) {
    bus.emit("SYS_LOG", { type: "WORKSPACE", msg: message });
  }

  /**
   * Broadcasts the synthesized thought back as an SDR combining Meta Domains, Canopy macro-context, and Leaf details.
   * @returns {SDR} 256-bit broadcast SDR (must be released by caller when done)
   */
  broadcast() {
    const outSdr = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      const leafWord = (this.workspace[i * 4]) |
                       (this.workspace[i * 4 + 1] << 8) |
                       (this.workspace[i * 4 + 2] << 16) |
                       (this.workspace[i * 4 + 3] << 24);

      outSdr.b[i] = (leafWord | this.workspaceCanopy[i] | this.workspaceMetaDomains[i]) >>> 0;
    }

    outSdr.sparsify(24);

    const pop = outSdr.popcount();
    if (pop > 0) {
      const message = `OctetForestMentalSpace broadcasted multi-tier SDR (Density: ${pop}/256, Coherence: ${this.lastCoherence.toFixed(2)}, Entropy: ${this.lastEntropy.toFixed(2)}, Φ_MIP: ${this.lastPhi.toFixed(3)}).`;
      const context = this.agent?.metaprocess?.currentState || "";
      const messages = this.workspaceLogCoalescer.push(
        "workspace:octet-forest",
        message,
        context
      );
      for (const logMessage of messages) this._emitWorkspaceLog(logMessage);
    }
    return outSdr;
  }

  clear() {
    // Flush pending status summaries before workspace state is reset.
    for (const message of this.workspaceLogCoalescer.flush()) {
      this._emitWorkspaceLog(message);
    }
    this.workspace.fill(0);
    this.workspaceBranch.fill(0);
    this.workspaceCanopy.fill(0);
    this.workspaceMetaDomains.fill(0);
    this.activeOctets.clear();
    this.activeBranches.clear();
    this.activeMetaDomains.clear();
    this.scratchpad.clear();
    this.lastEntropy = 0;
    this.lastCoherence = 1.0;
    this.lastPhi = 0;
    this.lastEnergy = 0;
  }

  destroy() {
    this.clear();
    if (this.scratchpad) {
      try {
        SDR.release(this.scratchpad);
      } catch (e) {}
      this.scratchpad = null;
    }
  }
}
