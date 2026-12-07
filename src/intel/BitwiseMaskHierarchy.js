import { Sys, Bitwise } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";

/**
 * BitwiseMaskHierarchy
 * Manages a multi-layer cascade of bitwise cognitive masks:
 *   - Level 0: Task Focus Mask (filters irrelevant noise)
 *   - Level 1: Contextual Episodic Mask (filters out-of-scope memories)
 *   - Level 2: Compassion & Ethical Sanity Gate (hard-coded safety & empathy filter)
 *   - Level 3: Metacognitive Suppression Mask (attenuates repetitive cognitive loops)
 * Combines layers into a single composite bitwise mask in O(1) CPU operations.
 */
export class BitwiseMaskHierarchy {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.l0FocusMask = SDR.acquire();
    this.l1ContextMask = SDR.acquire();
    this.l2CompassionGate = SDR.acquire();
    this.l3MetacognitiveMask = SDR.acquire();

    // Default L2 Compassion Gate: all 1s (open) by default
    for (let w = 0; w < 8; w++) {
      this.l2CompassionGate.b[w] = 0xffffffff;
    }
    // Default L3 Metacognitive Suppression Mask: all 0s (no suppression) by default
    this.l3MetacognitiveMask.clear();

    this.compositeMask = SDR.acquire();
    this.rebuildCompositeMask();
  }

  /**
   * Sets the Level 0 Task Focus Mask.
   */
  setL0Focus(maskSDR) {
    if (!maskSDR) this.l0FocusMask.clear();
    else Bitwise.copy(maskSDR.b, this.l0FocusMask.b);
    this.rebuildCompositeMask();
  }

  /**
   * Sets the Level 1 Contextual Episodic Mask.
   */
  setL1Context(maskSDR) {
    if (!maskSDR) this.l1ContextMask.clear();
    else Bitwise.copy(maskSDR.b, this.l1ContextMask.b);
    this.rebuildCompositeMask();
  }

  /**
   * Sets Level 3 Metacognitive Suppression Mask (bits to suppress).
   */
  setL3Suppression(suppressSDR) {
    if (!suppressSDR) this.l3MetacognitiveMask.clear();
    else Bitwise.copy(suppressSDR.b, this.l3MetacognitiveMask.b);
    this.rebuildCompositeMask();
  }

  /**
   * Rebuilds the single unified multi-layer composite mask.
   * Composite = (L0 Focus | L1 Context) & L2 Compassion & (~L3 Suppression)
   */
  rebuildCompositeMask() {
    this.compositeMask.clear();

    const buf0 = this.l0FocusMask.b;
    const buf1 = this.l1ContextMask.b;
    const buf2 = this.l2CompassionGate.b;
    const buf3 = this.l3MetacognitiveMask.b;
    const out = this.compositeMask.b;

    const isZeroSdr = (s) => (s && typeof s.isZero === "function") ? s.isZero() : (!s || (s.b[0] | s.b[1] | s.b[2] | s.b[3] | s.b[4] | s.b[5] | s.b[6] | s.b[7]) === 0);
    const noFocusConstraint = isZeroSdr(this.l0FocusMask) && isZeroSdr(this.l1ContextMask);

    for (let w = 0; w < 8; w++) {
      // If neither L0 nor L1 is active, allow all bits. Otherwise, union the active focus/context bits.
      const focusUnion = noFocusConstraint ? 0xffffffff : ((buf0[w] | buf1[w]) >>> 0);
      out[w] = (focusUnion & buf2[w] & ~buf3[w]) >>> 0;
    }

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Bitwise Mask Hierarchy Rebuilt: Composite mask active popcount = ${this.compositeMask.popcount()} bits.`,
    });
  }

  /**
   * Filters an arbitrary input SDR through the active composite mask hierarchy.
   * @param {SDR} inputSDR Input SDR to filter
   * @returns {SDR} Masked SDR (must be released by caller)
   */
  applyMaskHierarchy(inputSDR) {
    const masked = SDR.acquire();
    if (!inputSDR) return masked;

    for (let w = 0; w < 8; w++) {
      masked.b[w] = (inputSDR.b[w] & this.compositeMask.b[w]) >>> 0;
    }

    return masked;
  }

  /**
   * Evaluates information-theoretic entropy of the active composite mask and applies anti-tunnel-vision relaxation.
   * Prevents cognitive freezing caused by over-constricted attention masks.
   * @param {number} minEntropyThreshold Minimum active bit fraction [0.05, 0.5]
   */
  evaluateEntropyRegulation(minEntropyThreshold = 0.15) {
    const pop = this.compositeMask.popcount();
    const activeRatio = pop / 256;

    if (activeRatio < minEntropyThreshold) {
      // Over-constriction detected: adaptively relax L0 focus constraint by broadening 25% of bits
      const relaxed = SDR.acquire();
      const sampleMask = Sys.bitwiseSample(pop, 0.35);
      for (let w = 0; w < 8; w++) {
        relaxed.b[w] = (this.compositeMask.b[w] | sampleMask) >>> 0;
      }
      this.setL0Focus(relaxed);
      SDR.release(relaxed);

      return {
        regulated: true,
        originalRatio: activeRatio,
        newRatio: this.compositeMask.popcount() / 256,
        reason: "Anti-tunnel-vision entropy regulator activated.",
      };
    }

    return {
      regulated: false,
      originalRatio: activeRatio,
      newRatio: activeRatio,
      reason: "Mask entropy within healthy operating range.",
    };
  }

  /**
   * Computes layer-by-layer bitwise attribution for an input SDR.
   * Decomposes which hierarchical mask layer approved or suppressed which semantic bits.
   * @param {SDR} inputSDR
   */
  computeSaliencyAttribution(inputSDR) {
    if (!inputSDR) return null;

    const inB = inputSDR.b;
    const l0B = this.l0FocusMask.b;
    const l1B = this.l1ContextMask.b;
    const l2B = this.l2CompassionGate.b;
    const l3B = this.l3MetacognitiveMask.b;

    const totalBits = Bitwise.popcount256(inB, 0);
    const l0Pass = Bitwise.popcount256And(inB, 0, l0B, 0);
    const l1Pass = Bitwise.popcount256And(inB, 0, l1B, 0);
    const l2Pass = Bitwise.popcount256And(inB, 0, l2B, 0);
    const l3Suppressed = Bitwise.popcount256And(inB, 0, l3B, 0);
    const compositePass = Bitwise.popcount256And(inB, 0, this.compositeMask.b, 0);

    return {
      inputPopcount: totalBits,
      compositePassedBits: compositePass,
      layerAttributions: {
        l0FocusPassFraction: totalBits > 0 ? l0Pass / totalBits : 0,
        l1ContextPassFraction: totalBits > 0 ? l1Pass / totalBits : 0,
        l2CompassionGatePassFraction: totalBits > 0 ? l2Pass / totalBits : 0,
        l3SuppressedFraction: totalBits > 0 ? l3Suppressed / totalBits : 0,
      },
      retentionRate: totalBits > 0 ? compositePass / totalBits : 1.0,
    };
  }

  destroy() {
    if (this.l0FocusMask) {
      try { SDR.release(this.l0FocusMask); } catch (e) {}
      this.l0FocusMask = null;
    }
    if (this.l1ContextMask) {
      try { SDR.release(this.l1ContextMask); } catch (e) {}
      this.l1ContextMask = null;
    }
    if (this.l2CompassionGate) {
      try { SDR.release(this.l2CompassionGate); } catch (e) {}
      this.l2CompassionGate = null;
    }
    if (this.l3MetacognitiveMask) {
      try { SDR.release(this.l3MetacognitiveMask); } catch (e) {}
      this.l3MetacognitiveMask = null;
    }
    if (this.compositeMask) {
      try { SDR.release(this.compositeMask); } catch (e) {}
      this.compositeMask = null;
    }
  }
}
