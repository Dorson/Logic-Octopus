import { SDR } from "../structs.js";
import { Sys, RNG, Bitwise } from "../utils.js";
import { BitwiseSC } from "./BitwiseSC.js";

/**
 * Bitwise Echo State Network (Reservoir Computing / Liquid State Machine).
 * Maintains a sparse, fixed recurrent reservoir of bitwise states with asymptotic echo decay.
 * Projects inputs into the high-dimensional reservoir and tracks dynamic spatio-temporal trajectories.
 */
export class BitwiseEchoStateNetwork {
  constructor(reservoirSize = 8, spectralRadius = 0.85) {
    this.numWords = reservoirSize; // In 32-bit words (e.g., 8 words = 256 bits)
    this.spectralRadius = spectralRadius;
    this.leakyRate = 0.35; // Leaky integration constant
    
    this.state = SDR.acquire();
    this.nextState = SDR.acquire();
    
    // Fixed Sparse Random Reservoir Matrix
    // Modulate mask density according to desired spectral radius to ensure Echo State Property
    const density = Math.max(0.05, Math.min(0.25, spectralRadius * 0.15));
    this.reservoirMasks = Array.from({ length: 16 }, () => {
      const mask = new Uint32Array(this.numWords);
      for(let i=0; i<this.numWords; i++) mask[i] = Sys.bitwiseSample(RNG.next() * 0xffffffff, density);
      return mask;
    });
    
    // Input projection mask
    this.inputMask = new Uint32Array(this.numWords);
    for(let i=0; i<this.numWords; i++) this.inputMask[i] = Sys.bitwiseSample(RNG.next() * 0xffffffff, 0.4);
  }

  /**
   * Resets the internal reservoir state.
   */
  reset() {
    if (this.state) this.state.b.fill(0);
    if (this.nextState) this.nextState.b.fill(0);
  }

  /**
   * Steps the reservoir forward in time with a new input SDR.
   */
  step(inputSdr) {
    if (!inputSdr) return this.state;
    const sb = this.state.b;
    const nsb = this.nextState.b;
    const ib = inputSdr.b;
    const numWords = this.numWords;
    
    // 1. Input Projection (Stochastic Hyperdimensional Expansion)
    const inputProj = new Uint32Array(numWords);
    for (let i = 0; i < numWords; i++) {
       inputProj[i] = (ib[i] ^ this.inputMask[i]) >>> 0;
    }
    
    // 2. Reservoir Recurrence (Echo mixing across spatial registers & bitwise majority accumulation)
    // Counts active votes per bit across the reservoir masks + input projection
    const voteAccumulators = Array.from({ length: numWords }, () => new Uint8Array(32));
    
    // Add input projection votes (weight = 2)
    for (let i = 0; i < numWords; i++) {
      let word = inputProj[i];
      while (word !== 0) {
        const bit = Sys.ctz32(word);
        voteAccumulators[i][bit] += 2;
        word = (word & (word - 1)) >>> 0;
      }
    }

    // Add recurrent reservoir votes
    const numMasks = this.reservoirMasks.length;
    for (let k = 0; k < numMasks; k++) {
      const mask = this.reservoirMasks[k];
      const shiftL = (k * 3 + 7) % 31 + 1;
      const shiftR = (k * 5 + 11) % 31 + 1;

      for (let i = 0; i < numWords; i++) {
        const prevI = i > 0 ? sb[i - 1] : sb[numWords - 1];
        const nextI = i < numWords - 1 ? sb[i + 1] : sb[0];
        
        // Cellular non-linear permutation: cross-register diffusion & circular bit rotation
        const rotL = ((sb[i] << shiftL) | (prevI >>> (32 - shiftL))) >>> 0;
        const rotR = ((sb[i] >>> shiftR) | (nextI << (32 - shiftR))) >>> 0;
        const mixed = (rotL ^ rotR ^ sb[i]) >>> 0;
        
        // Apply sparse recurrent connectivity mask
        let activeRec = (mixed & mask[i]) >>> 0;
        while (activeRec !== 0) {
          const bit = Sys.ctz32(activeRec);
          voteAccumulators[i][bit] += 1;
          activeRec = (activeRec & (activeRec - 1)) >>> 0;
        }
      }
    }
    
    // Threshold accumulated votes into nextState candidate SDR
    // Threshold adapts based on spectralRadius
    const voteThreshold = Math.max(1, Math.floor(numMasks * 0.15 * (1.0 / Math.max(0.1, this.spectralRadius))));
    for (let i = 0; i < numWords; i++) {
      let word = 0;
      const acc = voteAccumulators[i];
      for (let b = 0; b < 32; b++) {
        if (acc[b] >= voteThreshold) {
          word = (word | ((1 << b) >>> 0)) >>> 0;
        }
      }
      nsb[i] = word;
    }
    
    // 3. Liquid Time Constant & Leaky Integration
    Bitwise.bitwiseLiquidTimeConstant(nsb, sb, sb);
    
    // 4. Sparsify to maintain stability and prevent reservoir saturation
    this.state.sparsify(28); 
    
    return this.state;
  }
  
  readout() {
    return this.state.clone();
  }

  destroy() {
    if (this.state) {
      SDR.release(this.state);
      this.state = null;
    }
    if (this.nextState) {
      SDR.release(this.nextState);
      this.nextState = null;
    }
  }
}

