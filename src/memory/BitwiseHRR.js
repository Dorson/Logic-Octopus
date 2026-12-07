import { SDR } from "../structs.js";
import { Bitwise } from "../utils.js";

/**
 * Bitwise Holographic Reduced Representations (HRR).
 * Uses Circular Convolution equivalents for binding and involution for unbinding.
 */
export class BitwiseHRR {
  /**
   * Binds two SDRs together using Bitwise Circular Convolution (rotate-bind).
   */
  static bind(sdrA, sdrB) {
    const out = SDR.acquire();
    const ab = sdrA.b;
    const bb = sdrB.b;
    const ob = out.b;
    
    // Efficient pseudo-convolution using XOR and cyclic shifts
    for (let i = 0; i < 8; i++) {
       const shiftAmount = (i * 3 + 7) % 32;
       const rotatedB = ((bb[i] << shiftAmount) | (bb[i] >>> (32 - shiftAmount))) >>> 0;
       ob[i] = (ab[i] ^ rotatedB) >>> 0;
    }
    
    return out;
  }
  
  /**
   * Unbinds sdrA when given boundSdr and sdrB (ob = ab ^ rot(bb) => ab = ob ^ rot(bb)).
   */
  static unbindRight(boundSdr, sdrB) {
    const out = SDR.acquire();
    const ob = boundSdr.b;
    const bb = sdrB.b;
    const ab = out.b;
    
    for (let i = 0; i < 8; i++) {
       const shiftAmount = (i * 3 + 7) % 32;
       const rotatedB = ((bb[i] << shiftAmount) | (bb[i] >>> (32 - shiftAmount))) >>> 0;
       ab[i] = (ob[i] ^ rotatedB) >>> 0;
    }
    
    return out;
  }

  /**
   * Unbinds sdrB when given boundSdr and sdrA (ob = ab ^ rot(bb) => bb = invrot(ob ^ ab)).
   */
  static unbindLeft(boundSdr, sdrA) {
    const out = SDR.acquire();
    const bb = boundSdr.b;
    const ab = sdrA.b;
    const ob = out.b;
    
    for (let i = 0; i < 8; i++) {
       const shiftAmount = (i * 3 + 7) % 32;
       const xored = (bb[i] ^ ab[i]) >>> 0;
       // Inverse rotate
       ob[i] = ((xored >>> shiftAmount) | (xored << (32 - shiftAmount))) >>> 0;
    }
    
    return out;
  }

  /**
   * Default unbind (delegates to unbindLeft for backward compatibility).
   */
  static unbind(boundSdr, sdrA) {
    return this.unbindLeft(boundSdr, sdrA);
  }
}

