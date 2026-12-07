import { Sys, RNG, Bitwise } from "../utils.js";
import { FastBitSet, SDR } from "../core/structs.js";

export class BitwiseSC {
  /**
   * Stochastic Computing Bipolar Multiplication.
   * In bipolar SC (+1 represented by 1, -1 represented by 0), multiplication is exactly XNOR!
   * ROI: Lightning fast non-linear continuous multiplication using one bitwise cycle.
   */
  static multiplyBipolar(sdrA, sdrB) {
    const out = SDR.acquire();
    const ob = out.b;
    const ab = sdrA.b;
    const bb = sdrB.b;
    ob[0] = ~(ab[0] ^ bb[0]) >>> 0;
    ob[1] = ~(ab[1] ^ bb[1]) >>> 0;
    ob[2] = ~(ab[2] ^ bb[2]) >>> 0;
    ob[3] = ~(ab[3] ^ bb[3]) >>> 0;
    ob[4] = ~(ab[4] ^ bb[4]) >>> 0;
    ob[5] = ~(ab[5] ^ bb[5]) >>> 0;
    ob[6] = ~(ab[6] ^ bb[6]) >>> 0;
    ob[7] = ~(ab[7] ^ bb[7]) >>> 0;
    return out;
  }

  /**
   * Stochastic Computing Unipolar Multiplication.
   * In unipolar SC (0 to 1 represented by probability of 1), multiplication is exactly AND!
   */
  static multiplyUnipolar(sdrA, sdrB) {
    const out = SDR.acquire();
    const ob = out.b;
    const ab = sdrA.b;
    const bb = sdrB.b;
    ob[0] = (ab[0] & bb[0]) >>> 0;
    ob[1] = (ab[1] & bb[1]) >>> 0;
    ob[2] = (ab[2] & bb[2]) >>> 0;
    ob[3] = (ab[3] & bb[3]) >>> 0;
    ob[4] = (ab[4] & bb[4]) >>> 0;
    ob[5] = (ab[5] & bb[5]) >>> 0;
    ob[6] = (ab[6] & bb[6]) >>> 0;
    ob[7] = (ab[7] & bb[7]) >>> 0;
    return out;
  }

  /**
   * Stochastic Computing MAC (Multiply-Accumulate).
   * Computes (A * B) + C stochastically.
   */
  static mac(sdrA, sdrB, sdrC) {
    const out = SDR.acquire();
    const ob = out.b;
    const ab = sdrA.b;
    const bb = sdrB.b;
    const cb = sdrC.b;
    const smp = Sys.bitwiseSample;
    const r = RNG.next;
    for (let w = 0; w < 8; w++) {
      const s = smp(r() * 0xffffffff, 0.5);
      ob[w] = ((ab[w] & bb[w] & s) | (cb[w] & ~s)) >>> 0;
    }
    return out;
  }

  /**
   * Stochastic Computing Tanh Approximation.
   * Evaluates a non-linear Tanh-like saturation on an SDR via an 8-state bitwise FSM.
   * Enhances reasoning by applying continuous-like activation functions to binary concepts.
   */
  static tanh(sdr, numPasses = 3) {
    const out = SDR.acquire();
    if (!BitwiseSC._C0) {
      BitwiseSC._C0 = new Uint32Array(8);
      BitwiseSC._C1 = new Uint32Array(8);
      BitwiseSC._C2 = new Uint32Array(8);
    }

    const c0 = BitwiseSC._C0;
    const c1 = BitwiseSC._C1;
    const c2 = BitwiseSC._C2;

    // Initialize state to 4 (binary 100) for all 256 dimensions
    c0.fill(0);
    c1.fill(0);
    c2.fill(0xffffffff);

    // We run multiple passes over the same vector to simulate a bitstream's history
    for (let p = 0; p < numPasses; p++) {
      const sb = sdr.b;
      for (let w = 0; w < 8; w++) {
        const wIn = sb[w];
        const nm = ~(c2[w] & c1[w] & c0[w]);
        const inc = wIn & nm;
        const t0 = c0[w] ^ inc;
        const t1 = c1[w] ^ (c0[w] & inc);
        const t2 = c2[w] ^ (c1[w] & c0[w] & inc);
        const not_min = t2 | t1 | t0;
        const dec = ~wIn & not_min;
        c0[w] = (t0 ^ dec) >>> 0;
        c1[w] = (t1 ^ (~t0 & dec)) >>> 0;
        c2[w] = (t2 ^ (~t1 & ~t0 & dec)) >>> 0;
      }
    }

    const smp = Sys.bitwiseSample;
    const rn = RNG.next;
    for (let w = 0; w < 8; w++) {
      const gt4 = c2[w] & (c1[w] | c0[w]);
      const eq4 = c2[w] & ~c1[w] & ~c0[w];
      out.b[w] = (gt4 | (eq4 & smp(rn() * 0xffffffff, 0.5))) >>> 0;
    }
    return out;
  }

  /**
   * Stochastic Addition (Multiplexed Probabilistic Sum).
   * Simulates A + B bounded dynamically by a stochastic selector.
   */
  static add(sdrA, sdrB) {
    const out = SDR.acquire();
    const ob = out.b;
    const ab = sdrA.b;
    const bb = sdrB.b;
    const smp = Sys.bitwiseSample;
    const r = RNG.next;
    for (let w = 0; w < 8; w++) {
      const s = smp(r() * 0xffffffff, 0.5);
      ob[w] = ((ab[w] & s) | (bb[w] & ~s)) >>> 0;
    }
    return out;
  }
}
