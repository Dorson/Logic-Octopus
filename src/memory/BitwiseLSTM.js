import { Sys, RNG, Bitwise } from "../utils.js";
import { FastBitSet, SDR } from "../core/structs.js";
import { BitwiseSC } from "./BitwiseSC.js";

export class BitwiseLSTM {
  constructor() {
    this.wF = SDR.acquire(); // Forget weights
    this.wI = SDR.acquire(); // Input weights
    this.wG = SDR.acquire(); // Cell weights (Candidate)
    this.wO = SDR.acquire(); // Output weights

    this.cellState = SDR.acquire(); // C_t
    this.hiddenState = SDR.acquire(); // H_t

    // Randomly initialize weights
    const wfb = this.wF.b;
    const wib = this.wI.b;
    const wgb = this.wG.b;
    const wob = this.wO.b;
    const bs = Sys.bitwiseSample;
    const rm = RNG.next.bind(RNG);
    for (let w = 0; w < 8; w++) {
      wfb[w] = bs(rm() * 0xffffffff, 0.5);
      wib[w] = bs(rm() * 0xffffffff, 0.5);
      wgb[w] = bs(rm() * 0xffffffff, 0.5);
      wob[w] = bs(rm() * 0xffffffff, 0.5);
    }
  }

  reset() {
    this.cellState.b.fill(0);
    this.hiddenState.b.fill(0);
  }

  forward(inputSDR) {
    const outCell = SDR.acquire();
    const outHidden = SDR.acquire();

    // ROI: Apply Stochastic Computing for non-linear gating instead of simple XOR/XNOR.
    // This natively preserves the high sparsity (1-5%) of SDRs over thousands of recurrent cycles
    // preventing the "density explosion" typical of bitwise recurrent networks.

    // Prepare concatenated input for Stochastic Tanh Candidate evaluation
    const mix = SDR.acquire();
    const mb = mix.b;
    const isb = inputSDR.b;
    const wgb = this.wG.b;
    const hsb = this.hiddenState.b;
    for (let w = 0; w < 8; w++) {
      mb[w] = ((isb[w] ^ wgb[w]) & hsb[w]) >>> 0;
    }
    const gState = BitwiseSC.tanh(mix, 2); // Stochastic Tanh smoothing!

    const csb = this.cellState.b;
    const wfb = this.wF.b;
    const wib = this.wI.b;
    const wob = this.wO.b;
    const gsb = gState.b;
    const ocb = outCell.b;
    const ohb = outHidden.b;

    for (let i = 0; i < 8; i++) {
      const x = isb[i];
      const h = hsb[i];
      const c = csb[i];

      // Random jitter to prevent mode-collapse
      const noiseMask = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.05);

      // Forget Gate (sparsity preserving routing)
      const f = (x & wfb[i]) | (h & ~wfb[i]);

      // Input Gate (sparsity preserving routing)
      const ig = (x & wib[i]) | (h & ~wib[i]);

      const g = gsb[i];

      // New Cell State (C_t = f_t * C_t-1 + i_t * g_t)
      const candidateCell = ((f & c) | (ig & g)) >>> 0;

      // Compute density of candidate update
      const densityMask =
        candidateCell | (candidateCell << 1) | (candidateCell >>> 31);
      ocb[i] = ((c & ~densityMask) | (candidateCell & densityMask)) >>> 0;

      // Add slight stochastic mutation to prevent attractor collapse
      ocb[i] ^= noiseMask;
    }
    
    // New Hidden State (H_t = o_t * tanh(C_t))
    const cTanh = BitwiseSC.tanh(outCell, 2);
    const ctb = cTanh.b;
    
    for (let i = 0; i < 8; i++) {
      const x = isb[i];
      const h = hsb[i];
      const og = (x & wob[i]) | (h & ~wob[i]);
      ohb[i] = (og & ctb[i]) >>> 0;
    }

    SDR.release(mix);
    SDR.release(gState);
    SDR.release(cTanh);
    SDR.release(this.cellState);
    SDR.release(this.hiddenState);

    // Sparsify to forcefully bounds-check density explosion
    this.cellState = outCell.sparsify();
    this.hiddenState = outHidden.sparsify();

    return {
      h: this.hiddenState.clone(),
      c: this.cellState.clone(),
    };
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    if (this.wF) {
      try { SDR.release(this.wF); } catch (e) {}
      this.wF = null;
    }
    if (this.wI) {
      try { SDR.release(this.wI); } catch (e) {}
      this.wI = null;
    }
    if (this.wG) {
      try { SDR.release(this.wG); } catch (e) {}
      this.wG = null;
    }
    if (this.wO) {
      try { SDR.release(this.wO); } catch (e) {}
      this.wO = null;
    }
    if (this.cellState) {
      try { SDR.release(this.cellState); } catch (e) {}
      this.cellState = null;
    }
    if (this.hiddenState) {
      try { SDR.release(this.hiddenState); } catch (e) {}
      this.hiddenState = null;
    }
  }
}
