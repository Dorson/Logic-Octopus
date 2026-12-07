import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../utils.js";

/**
 * BitwiseCompositionalBinder
 * Implements Hyperdimensional Vector Symbolic Role-Value Compositional Binding.
 * Allows binding complex relational structures:
 *   Compound = (Role_1 ⊗ Value_1) ⊕ (Role_2 ⊗ Value_2) ⊕ (Role_3 ⊗ Value_3)
 * Supports zero-latency role extraction and unbinding via inverse bit shifts.
 */
export class BitwiseCompositionalBinder {
  /**
   * Binds a role and a value SDR using bitwise circular permutations and XOR.
   * @param {SDR} roleSDR
   * @param {SDR} valueSDR
   * @returns {SDR} Bound SDR
   */
  static bindRoleValue(roleSDR, valueSDR) {
    if (!roleSDR || !valueSDR) return SDR.acquire();
    const bound = SDR.acquire();
    const rb = roleSDR.b;
    const vb = valueSDR.b;
    const ob = bound.b;

    for (let i = 0; i < 8; i++) {
      const shift = (i * 5 + 3) % 32;
      const rotValue = ((vb[i] << shift) | (vb[i] >>> (32 - shift))) >>> 0;
      ob[i] = (rb[i] ^ rotValue) >>> 0;
    }
    return bound;
  }

  /**
   * Unbinds a value SDR from a bound role-value structure given the role SDR.
   * @param {SDR} boundSDR
   * @param {SDR} roleSDR
   * @returns {SDR} Unbound Value SDR
   */
  static unbindValue(boundSDR, roleSDR) {
    if (!boundSDR || !roleSDR) return SDR.acquire();
    const unbound = SDR.acquire();
    const bb = boundSDR.b;
    const rb = roleSDR.b;
    const ob = unbound.b;

    for (let i = 0; i < 8; i++) {
      const shift = (i * 5 + 3) % 32;
      const xored = (bb[i] ^ rb[i]) >>> 0;
      // Inverse rotation
      ob[i] = ((xored >>> shift) | (xored << (32 - shift))) >>> 0;
    }
    return unbound;
  }

  // Canonical Thematic Role Constants and Permutation Offsets
  static ROLE_NAMES = Object.freeze(["AGENT", "ACTION", "PATIENT", "RECIPIENT", "CONTEXT"]);
  static ROLE_SHIFTS = Object.freeze({
    AGENT: 17,
    ACTION: 43,
    PATIENT: 79,
    RECIPIENT: 113,
    CONTEXT: 151
  });

  static _roleBases = null;

  /**
   * Returns precomputed static orthogonal canonical role basis SDRs.
   * Pairwise Hamming distance is ~128 bits across the 256-bit hyper-space.
   */
  static getRoleBases() {
    if (this._roleBases) return this._roleBases;
    const map = new Map();
    const seeds = {
      AGENT: 0x9e3779b9,
      ACTION: 0x85ebca6b,
      PATIENT: 0xc2b2ae35,
      RECIPIENT: 0x27d4eb2f,
      CONTEXT: 0x165667b1
    };

    for (const role of this.ROLE_NAMES) {
      const sdr = SDR.acquire();
      let seed = seeds[role];
      for (let w = 0; w < 8; w++) {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        sdr.b[w] = seed >>> 0;
      }
      map.set(role, sdr);
    }

    this._roleBases = map;
    return map;
  }

  /**
   * Deterministically projects any standard concept SDR (sparse or dense)
   * into an exact 256-bit dense holographic representation (~50% bits set).
   * @param {SDR} sdr Source concept SDR
   * @returns {SDR} Dense holographic vector
   */
  static toHologram(sdr) {
    if (!sdr || !sdr.b) return SDR.acquire();
    const dense = SDR.acquire();
    let h1 = 0x811c9dc5;
    let h2 = 0x1337beef;
    const sb = sdr.b;
    const db = dense.b;

    for (let w = 0; w < 8; w++) {
      h1 = (h1 ^ sb[w] ^ (w * 0x9e3779b9)) >>> 0;
      h1 = Math.imul(h1 ^ (h1 >>> 16), 0x85ebca6b) >>> 0;
      h2 = (h2 ^ sb[w] ^ (w * 0x7feb352d)) >>> 0;
      h2 = Math.imul(h2 ^ (h2 >>> 13), 0xc2b2ae35) >>> 0;
    }

    for (let w = 0; w < 8; w++) {
      h1 = Math.imul(h1 ^ (h1 >>> 15), 0x5f356495) >>> 0;
      h2 = Math.imul(h2 ^ (h2 >>> 11), 0x7feb352d) >>> 0;
      db[w] = (h1 ^ (h2 << (w * 4))) >>> 0;
    }

    return dense;
  }

  /**
   * Binds a canonical role with a concept filler hologram using involution bitwise permutation.
   * B = R ⊕ circShift(F, sigma)
   * @param {SDR} roleSDR Canonical role basis SDR
   * @param {SDR} fillerHologram Concept filler holographic SDR
   * @param {number} shift Role permutation shift
   * @returns {SDR} Bound SDR
   */
  static bindRoleFiller(roleSDR, fillerHologram, shift) {
    if (!roleSDR || !fillerHologram) return SDR.acquire();
    const bound = SDR.acquire();
    const shifted = fillerHologram.circShift(shift);
    const rb = roleSDR.b;
    const sb = shifted.b;
    const bb = bound.b;

    for (let w = 0; w < 8; w++) {
      bb[w] = (rb[w] ^ sb[w]) >>> 0;
    }

    SDR.release(shifted);
    return bound;
  }

  /**
   * Exact dual unbinding operator:
   * Recovers filler candidate F* from composite sentence hologram S:
   * F* = invCircShift(S ⊕ R, sigma) = circShift(S ⊕ R, 256 - sigma)
   * @param {SDR} sentenceHologram Composite sentence holographic SDR
   * @param {SDR} roleSDR Canonical role basis SDR
   * @param {number} shift Role permutation shift
   * @returns {SDR} Unbound candidate SDR
   */
  static unbindRole(sentenceHologram, roleSDR, shift) {
    if (!sentenceHologram || !roleSDR) return SDR.acquire();
    const xored = SDR.acquire();
    const sb = sentenceHologram.b;
    const rb = roleSDR.b;
    const xb = xored.b;

    for (let w = 0; w < 8; w++) {
      xb[w] = (sb[w] ^ rb[w]) >>> 0;
    }

    const unbound = xored.circShift((256 - (shift & 255)) & 255);
    SDR.release(xored);
    return unbound;
  }

  /**
   * Coordinate-wise Bitwise Majority Gate for 5 bound vectors:
   * Evaluates bitwise 3-out-of-5 majority across all 256 bit dimensions in parallel.
   * @param {SDR[]} boundVectors Array of 5 bound SDRs
   * @returns {SDR} Superposed sentence hologram
   */
  static majorityBundle5(boundVectors) {
    const out = SDR.acquire();
    if (!boundVectors || boundVectors.length === 0) return out;
    if (boundVectors.length < 5) {
      // Fallback for fewer than 5 bound vectors: bitwise XOR superposition
      for (const b of boundVectors) {
        if (b && b.b) {
          for (let w = 0; w < 8; w++) out.b[w] ^= b.b[w];
        }
      }
      return out;
    }

    const ob = out.b;
    const b0 = boundVectors[0].b;
    const b1 = boundVectors[1].b;
    const b2 = boundVectors[2].b;
    const b3 = boundVectors[3].b;
    const b4 = boundVectors[4].b;

    for (let w = 0; w < 8; w++) {
      const a = b0[w], b = b1[w], c = b2[w], d = b3[w], e = b4[w];
      const ab = a & b;
      const cd = c & d;
      const ae = a & e;
      const be = b & e;
      const de = d & e;

      ob[w] = (
        (ab & (c | d | e)) |
        (cd & (a | b | e)) |
        (ae & (b | c | d)) |
        (be & (c | d)) |
        (de & (a | b | c)) |
        ((a | b) & (c | d) & e)
      ) >>> 0;
    }

    return out;
  }

  /**
   * Composes a thematic role map into a unified holographic sentence SDR.
   * @param {Record<string, SDR|string>} roleFillerMap Map of role -> SDR or concept string
   * @returns {SDR} Unified holographic sentence SDR
   */
  static composeSentenceHologram(roleFillerMap) {
    if (!roleFillerMap) return SDR.acquire();
    const roles = this.getRoleBases();
    const boundList = [];
    const tempsToRelease = [];

    for (const roleName of this.ROLE_NAMES) {
      const roleSDR = roles.get(roleName);
      let filler = roleFillerMap[roleName] || roleFillerMap[roleName.toLowerCase()];
      if (!filler) {
        // Fallback default token for unspecified role to maintain canonical 5-vector balance
        filler = `EMPTY_${roleName}`;
      }

      let fillerSDR;
      if (typeof filler === "string") {
        fillerSDR = SDR.simHash(filler);
        tempsToRelease.push(fillerSDR);
      } else {
        fillerSDR = filler;
      }

      const fillerHologram = this.toHologram(fillerSDR);
      tempsToRelease.push(fillerHologram);

      const shift = this.ROLE_SHIFTS[roleName];
      const bound = this.bindRoleFiller(roleSDR, fillerHologram, shift);
      boundList.push(bound);
    }

    const sentenceHologram = this.majorityBundle5(boundList);

    for (const b of boundList) SDR.release(b);
    for (const t of tempsToRelease) SDR.release(t);

    return sentenceHologram;
  }

  /**
   * Queries a sentence hologram for the filler of a specific thematic role.
   * @param {SDR} sentenceHologram Sentence holographic SDR
   * @param {string} roleName One of "AGENT", "ACTION", "PATIENT", "RECIPIENT", "CONTEXT"
   * @param {Array<{ id: any, label: string, sdr?: SDR }>} candidateList Candidate concepts
   * @returns {{ concept: any, hammingDistance: number, confidence: number }|null}
   */
  static querySentenceRole(sentenceHologram, roleName, candidateList) {
    if (!sentenceHologram || !roleName || !candidateList || candidateList.length === 0) return null;
    const upperRole = roleName.toUpperCase();
    const roles = this.getRoleBases();
    const roleSDR = roles.get(upperRole);
    const shift = this.ROLE_SHIFTS[upperRole];
    if (!roleSDR || shift === undefined) return null;

    const unbound = this.unbindRole(sentenceHologram, roleSDR, shift);
    let bestCandidate = candidateList[0];
    let minHamming = 256;
    const ub = unbound.b;

    for (let i = 0; i < candidateList.length; i++) {
      const cand = candidateList[i];
      let candHologram = null;
      let shouldRelease = false;

      if (cand.hologram && cand.hologram.b) {
        candHologram = cand.hologram;
      } else if (cand.sdr && cand.sdr.b) {
        candHologram = this.toHologram(cand.sdr);
        shouldRelease = true;
      } else if (typeof cand.label === "string") {
        const sdr = SDR.simHash(cand.label);
        candHologram = this.toHologram(sdr);
        SDR.release(sdr);
        shouldRelease = true;
      }

      if (!candHologram) continue;

      const cb = candHologram.b;
      let ham = 0;
      for (let w = 0; w < 8; w++) {
        let diff = (ub[w] ^ cb[w]) >>> 0;
        diff = diff - ((diff >>> 1) & 0x55555555);
        diff = (diff & 0x33333333) + ((diff >>> 2) & 0x33333333);
        ham += (((diff + (diff >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
      }

      if (shouldRelease) SDR.release(candHologram);

      if (ham < minHamming) {
        minHamming = ham;
        bestCandidate = cand;
        if (ham === 0) break;
      }
    }

    SDR.release(unbound);
    const confidence = Math.max(0, Math.min(1, (128 - minHamming) / 64));
    return { concept: bestCandidate, hammingDistance: minHamming, confidence };
  }

  /**
   * Composes multiple Role-Value pairs into a single bound compound SDR.
   * Pairs = [{ role: SDR|string, value: SDR|string }]
   */
  static composeTuples(pairs) {
    if (!pairs || pairs.length === 0) return SDR.acquire();

    const boundList = [];
    for (const pair of pairs) {
      const rSDR = typeof pair.role === "string" ? SDR.simHash(`ROLE_${pair.role}`) : pair.role;
      const vSDR = typeof pair.value === "string" ? SDR.simHash(`VAL_${pair.value}`) : pair.value;

      const bound = BitwiseCompositionalBinder.bindRoleValue(rSDR, vSDR);
      boundList.push(bound);

      if (typeof pair.role === "string") SDR.release(rSDR);
      if (typeof pair.value === "string") SDR.release(vSDR);
    }

    // Bundle all bound role-value representations into a unified compound SDR
    const compound = SDR.bundle(boundList, 0.3);
    for (const b of boundList) SDR.release(b);

    return compound;
  }
}
