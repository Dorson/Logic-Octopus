import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { BitwiseGrammarClassifier, bitwiseGrammarClassifier } from "./BitwiseGrammarClassifier.js";

/**
 * SemanticTensorPathEngine
 * 
 * Implements Vector Symbolic Architecture (VSA / MAP) multidimensional tensor path chains:
 * 1. Role-Shifted XOR Tensor Binding:
 *    Tensor = rol(S, 1) ⊕ rol(V, 2) ⊕ rol(O, 3) ⊕ rol(M, 4) ⊕ rol(L, 5)
 * 2. Exact Bitwise Role Unbinding:
 *    Each role is reconstructed by cancelling every other supplied role binding
 *    before inverse rotation; optional Modifier and Locator terms are never
 *    silently left in the recovered vector.
 * 3. Multi-Hop Hierarchical Thought Paths:
 *    Chains consecutive thought steps into higher-order epistemic paths:
 *    Path = T_1 ⊕ rol(T_2, 4) ⊕ rol(T_3, 8)
 * 4. Deterministic Pool Safety:
 *    Guarantees strict SDR pool acquisition and release without memory leaks.
 */
export class SemanticTensorPathEngine {
  constructor(classifier = null) {
    this.classifier = classifier;
    this.boundTensorHistory = [];
    this.maxHistory = 32;
  }

  /**
   * Circular left shift of 256-bit SDR by k 32-bit words.
   * @param {SDR} sdr
   * @param {number} shift
   * @returns {SDR} Newly acquired shifted SDR (caller must release)
   */
  static rotateSDR(sdr, shift) {
    const out = SDR.acquire();
    const len = 8;
    const s = ((shift % len) + len) % len;
    for (let i = 0; i < len; i++) {
      out.b[(i + s) % len] = sdr.b[i];
    }
    return out;
  }

  /**
   * Circular right shift of 256-bit SDR by k 32-bit words (exact inverse of rotateSDR).
   * @param {SDR} sdr
   * @param {number} shift
   * @returns {SDR} Newly acquired unshifted SDR (caller must release)
   */
  static unrotateSDR(sdr, shift) {
    return this.rotateSDR(sdr, -shift);
  }

  /**
   * Computes the bitwise Shannon entropy of an SDR vector (in bits).
   * @param {SDR} sdr
   * @returns {number}
   */
  static computeSDREntropy(sdr) {
    if (!sdr) return 0.0;
    const ones = sdr.popcount();
    const total = 256;
    if (ones === 0 || ones === total) return 0.0;
    const p1 = ones / total;
    const p0 = 1.0 - p1;
    return -(p1 * Math.log2(p1) + p0 * Math.log2(p0));
  }

  /**
   * Binds Subject, Verb, and Object SDRs into a compositional semantic tensor.
   * @param {SDR} sSDR
   * @param {SDR} vSDR
   * @param {SDR} oSDR
   * @param {SDR} [mSDR] Optional modifier SDR
   * @param {SDR} [lSDR] Optional locator SDR
   * @returns {SDR} Bound tensor SDR (caller must release)
   */
  static bindTriple(sSDR, vSDR, oSDR, mSDR = null, lSDR = null) {
    const rotS = this.rotateSDR(sSDR, 1);
    const rotV = this.rotateSDR(vSDR, 2);
    const rotO = this.rotateSDR(oSDR, 3);
    const rotM = mSDR ? this.rotateSDR(mSDR, 4) : null;
    const rotL = lSDR ? this.rotateSDR(lSDR, 5) : null;

    const tensor = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      let val = rotS.b[i] ^ rotV.b[i] ^ rotO.b[i];
      if (rotM) val ^= rotM.b[i];
      if (rotL) val ^= rotL.b[i];
      tensor.b[i] = val;
    }

    SDR.release(rotS);
    SDR.release(rotV);
    SDR.release(rotO);
    if (rotM) SDR.release(rotM);
    if (rotL) SDR.release(rotL);
    return tensor;
  }

  /**
   * Cancels known role bindings and inversely rotates the requested role.
   *
   * For role shift r, ROL(x, r)[i] = x[(i-r) mod 8]. XOR binding is its own
   * inverse, but every other encoded role must be supplied to cancel its term.
   *
   * @param {SDR} tensor
   * @param {number} targetShift
   * @param {Array<[SDR, number]>} boundRoles Role SDR and encoder rotation pairs.
   * @returns {SDR} Reconstructed role SDR (caller must release).
   */
  static _unbindRole(tensor, targetShift, boundRoles) {
    if (!tensor?.b || tensor.b.length !== 8) {
      throw new TypeError("unbindRole requires a 256-bit tensor SDR.");
    }
    for (const [roleSDR] of boundRoles) {
      if (!roleSDR?.b || roleSDR.b.length !== 8) {
        throw new TypeError("unbindRole requires every other encoded role SDR.");
      }
    }

    const unrotated = SDR.acquire();
    try {
      for (let wordIndex = 0; wordIndex < 8; wordIndex++) {
        let value = tensor.b[wordIndex] >>> 0;
        for (const [roleSDR, roleShift] of boundRoles) {
          const shift = ((roleShift % 8) + 8) % 8;
          const sourceIndex = (wordIndex - shift + 8) % 8;
          value ^= roleSDR.b[sourceIndex];
        }
        unrotated.b[wordIndex] = value >>> 0;
      }
      return this.unrotateSDR(unrotated, targetShift);
    } finally {
      SDR.release(unrotated);
    }
  }

  /**
   * Reconstructs Object from Tensor + Subject + Verb, optionally cancelling
   * Modifier and Locator when those roles were included during binding.
   *
   * @param {SDR} tensor
   * @param {SDR} sSDR
   * @param {SDR} vSDR
   * @param {SDR|null} [mSDR]
   * @param {SDR|null} [lSDR]
   */
  static unbindObject(tensor, sSDR, vSDR, mSDR = null, lSDR = null) {
    const roles = [[sSDR, 1], [vSDR, 2]];
    if (mSDR) roles.push([mSDR, 4]);
    if (lSDR) roles.push([lSDR, 5]);
    return this._unbindRole(tensor, 3, roles);
  }

  /**
   * Reconstructs Subject from Tensor + Verb + Object, optionally cancelling
   * Modifier and Locator when those roles were included during binding.
   *
   * @param {SDR} tensor
   * @param {SDR} vSDR
   * @param {SDR} oSDR
   * @param {SDR|null} [mSDR]
   * @param {SDR|null} [lSDR]
   */
  static unbindSubject(tensor, vSDR, oSDR, mSDR = null, lSDR = null) {
    const roles = [[vSDR, 2], [oSDR, 3]];
    if (mSDR) roles.push([mSDR, 4]);
    if (lSDR) roles.push([lSDR, 5]);
    return this._unbindRole(tensor, 1, roles);
  }

  /**
   * Reconstructs Verb from Tensor + Subject + Object, optionally cancelling
   * Modifier and Locator when those roles were included during binding.
   *
   * @param {SDR} tensor
   * @param {SDR} sSDR
   * @param {SDR} oSDR
   * @param {SDR|null} [mSDR]
   * @param {SDR|null} [lSDR]
   */
  static unbindVerb(tensor, sSDR, oSDR, mSDR = null, lSDR = null) {
    const roles = [[sSDR, 1], [oSDR, 3]];
    if (mSDR) roles.push([mSDR, 4]);
    if (lSDR) roles.push([lSDR, 5]);
    return this._unbindRole(tensor, 2, roles);
  }

  /**
   * Reconstructs Modifier from Tensor + Subject + Verb + Object, optionally
   * cancelling Locator when that role was included during binding.
   *
   * @param {SDR} tensor
   * @param {SDR} sSDR
   * @param {SDR} vSDR
   * @param {SDR} oSDR
   * @param {SDR|null} [lSDR]
   */
  static unbindModifier(tensor, sSDR, vSDR, oSDR, lSDR = null) {
    const roles = [[sSDR, 1], [vSDR, 2], [oSDR, 3]];
    if (lSDR) roles.push([lSDR, 5]);
    return this._unbindRole(tensor, 4, roles);
  }

  /**
   * Reconstructs Locator from Tensor + Subject + Verb + Object, optionally
   * cancelling Modifier when that role was included during binding.
   *
   * @param {SDR} tensor
   * @param {SDR} sSDR
   * @param {SDR} vSDR
   * @param {SDR} oSDR
   * @param {SDR|null} [mSDR]
   */
  static unbindLocator(tensor, sSDR, vSDR, oSDR, mSDR = null) {
    const roles = [[sSDR, 1], [vSDR, 2], [oSDR, 3]];
    if (mSDR) roles.push([mSDR, 4]);
    return this._unbindRole(tensor, 5, roles);
  }

  /**
   * Chains a sequence of thought tensors into a multi-hop hierarchical tensor path.
   * Path = T_1 ⊕ rol(T_2, 4) ⊕ rol(T_3, 8) ...
   * @param {SDR[]} tensors
   * @returns {SDR} Path tensor SDR (caller must release)
   */
  static chainThoughtPath(tensors) {
    const pathTensor = SDR.acquire();
    if (!Array.isArray(tensors) || tensors.length === 0) return pathTensor;

    for (let idx = 0; idx < tensors.length; idx++) {
      const shift = (idx * 4) % 8;
      const rot = this.rotateSDR(tensors[idx], shift);
      for (let i = 0; i < 8; i++) {
        pathTensor.b[i] ^= rot.b[i];
      }
      SDR.release(rot);
    }

    return pathTensor;
  }

  /**
   * Parses a natural language assertion, generates role SDRs, and binds into a semantic tensor.
   * @param {string} sentence
   * @returns {{ structure: object, tensor: SDR, entropy: number }}
   */
  encodeSentenceToTensor(sentence) {
    const cls = this.classifier || bitwiseGrammarClassifier;
    const structure = cls ? cls.classifySentence(sentence) : { subject: "entity", verb: "relates", object: "context" };

    const sSDR = SDR.simHash(structure.subject);
    const vSDR = SDR.simHash(structure.verb);
    const oSDR = SDR.simHash(structure.object);
    const mSDR = structure.modifier ? SDR.simHash(structure.modifier) : null;
    const lSDR = structure.locator ? SDR.simHash(structure.locator) : null;

    const tensor = SemanticTensorPathEngine.bindTriple(sSDR, vSDR, oSDR, mSDR, lSDR);
    const entropy = SemanticTensorPathEngine.computeSDREntropy(tensor);

    SDR.release(sSDR);
    SDR.release(vSDR);
    SDR.release(oSDR);
    if (mSDR) SDR.release(mSDR);
    if (lSDR) SDR.release(lSDR);

    const record = {
      structure,
      tensorHash: tensor.b[0] ^ tensor.b[1],
      entropy: Number(entropy.toFixed(4)),
      timestamp: Date.now()
    };

    this.boundTensorHistory.push(record);
    if (this.boundTensorHistory.length > this.maxHistory) {
      this.boundTensorHistory.shift();
    }

    bus.emit("SEMANTIC_TENSOR_BOUND", {
      structure,
      entropy: record.entropy,
      timestamp: record.timestamp
    });

    return {
      structure,
      tensor,
      entropy: record.entropy
    };
  }
}

export const semanticTensorPathEngine = new SemanticTensorPathEngine();
