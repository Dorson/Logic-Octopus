import { SDR } from "../core/structs.js";

/**
 * Low-level semantic tensor primitives.
 *
 * Kept independent of the grammar classifier and QA layer so the syntax
 * disambiguator and the higher-level tensor engine can share exact operations
 * without forming an ES-module initialization cycle.
 */

const WORDS = 8;

export function rotateSemanticSDR(sdr, shift) {
  if (!sdr?.b || sdr.b.length !== WORDS) {
    throw new TypeError("rotateSemanticSDR requires a 256-bit SDR.");
  }
  const out = SDR.acquire();
  const normalized = ((shift % WORDS) + WORDS) % WORDS;
  for (let index = 0; index < WORDS; index++) {
    out.b[(index + normalized) % WORDS] = sdr.b[index];
  }
  return out;
}

export function unrotateSemanticSDR(sdr, shift) {
  return rotateSemanticSDR(sdr, -shift);
}

export function bindSemanticTriple(sSDR, vSDR, oSDR, mSDR = null, lSDR = null) {
  const rotS = rotateSemanticSDR(sSDR, 1);
  const rotV = rotateSemanticSDR(vSDR, 2);
  const rotO = rotateSemanticSDR(oSDR, 3);
  const rotM = mSDR ? rotateSemanticSDR(mSDR, 4) : null;
  const rotL = lSDR ? rotateSemanticSDR(lSDR, 5) : null;

  const tensor = SDR.acquire();
  try {
    for (let word = 0; word < WORDS; word++) {
      let value = rotS.b[word] ^ rotV.b[word] ^ rotO.b[word];
      if (rotM) value ^= rotM.b[word];
      if (rotL) value ^= rotL.b[word];
      tensor.b[word] = value >>> 0;
    }
    return tensor;
  } catch (error) {
    SDR.release(tensor);
    throw error;
  } finally {
    SDR.release(rotS);
    SDR.release(rotV);
    SDR.release(rotO);
    if (rotM) SDR.release(rotM);
    if (rotL) SDR.release(rotL);
  }
}


/**
 * Reconstructs one role from an XOR-bound semantic tensor by cancelling all
 * other known role bindings and selecting the inverse-rotated target word.
 *
 * The target role is recoverable only when every other encoded role filler is
 * supplied. Unknown XOR terms cannot be inferred or safely ignored.
 *
 * @param {SDR} tensor
 * @param {number} targetShift
 * @param {Array<[SDR, number]>} boundRoles
 * @returns {SDR} Reconstructed target SDR; caller must release it.
 */
export function unbindSemanticRole(tensor, targetShift, boundRoles) {
  if (!tensor?.b || tensor.b.length !== WORDS) {
    throw new TypeError("unbindSemanticRole requires a 256-bit tensor SDR.");
  }
  if (!Array.isArray(boundRoles)) {
    throw new TypeError("unbindSemanticRole requires the known bound role list.");
  }
  for (const [roleSDR] of boundRoles) {
    if (!roleSDR?.b || roleSDR.b.length !== WORDS) {
      throw new TypeError("unbindSemanticRole requires every other encoded role SDR.");
    }
  }

  const out = SDR.acquire();
  try {
    const targetRotation = ((targetShift % WORDS) + WORDS) % WORDS;
    for (let outputWord = 0; outputWord < WORDS; outputWord++) {
      // The target role was rotated left by targetRotation during encoding.
      const tensorWord = (outputWord + targetRotation) % WORDS;
      let value = tensor.b[tensorWord] >>> 0;
      for (const [roleSDR, roleShift] of boundRoles) {
        const shift = ((roleShift % WORDS) + WORDS) % WORDS;
        const sourceWord = (tensorWord - shift + WORDS) % WORDS;
        value ^= roleSDR.b[sourceWord];
      }
      out.b[outputWord] = value >>> 0;
    }
    return out;
  } catch (error) {
    SDR.release(out);
    throw error;
  }
}
