import { SDR } from "../structs.js";
import { Bitwise } from "../utils.js";

/**
 * Synergistic Intelligence Application: Bitwise Adaptive Resonance Theory (ART1)
 * Solves the Stability-Plasticity Dilemma natively in Hyperdimensional Space.
 * Features Branch-and-Bound Popcount bounds and early choice pruning to achieve
 * sub-microsecond category matching without brute-force scanning.
 */
export class BitwiseART {
  constructor(vigilance = 0.7, maxCategories = 1000) {
    this.vigilance = vigilance;
    this.maxCategories = maxCategories;
    this.categories = []; // Array of { id, sdr, pop, mass }
    this.nextId = 1;
  }

  /**
   * Processes a new input SDR, returning the assigned category ID.
   * Employs mathematical upper-bound pruning:
   * 1. Match >= vigilance requires |I & C| >= ceil(vigilance * |I|).
   *    Since |I & C| <= |C|, any category with |C| < minMatchPop is skipped instantly.
   * 2. Choice <= min(|I|, |C|) / (alpha + |C|). Any category where maxPossibleChoice <= bestChoice is skipped.
   */
  process(inputSDR) {
    if (!inputSDR || !inputSDR.b) return -1;
    const inputBuf = inputSDR.b;
    const inputPop = Bitwise.popcount(inputBuf);
    if (inputPop === 0) return -1;

    let bestChoice = -1;
    let bestCategory = null;
    const alpha = 0.01;
    const vigilance = this.vigilance;
    const minIntersect = Math.ceil(vigilance * inputPop);

    const numCategories = this.categories.length;
    for (let i = 0; i < numCategories; i++) {
      const cat = this.categories[i];
      const catPop = cat.pop;

      // Mathematical Pruning 1: Can this category ever resonate?
      if (catPop < minIntersect) continue;

      // Mathematical Pruning 2: Can this category beat current best choice?
      const maxPossibleIntersect = inputPop < catPop ? inputPop : catPop;
      const maxPossibleChoice = maxPossibleIntersect / (alpha + catPop);
      if (maxPossibleChoice <= bestChoice) continue;

      // Compute actual bitwise intersection and hyperbolic geodesic resonance
      const intersectPop = Bitwise.popcountAnd(inputBuf, cat.sdr.b);
      if (intersectPop >= minIntersect) {
        const pDist = Bitwise.poincareDistance(inputBuf, cat.sdr.b);
        const pAffinity = 1.0 / (1.0 + pDist);
        const choice = (intersectPop / (alpha + catPop)) * (0.5 + 0.5 * pAffinity);
        if (choice > bestChoice) {
          bestChoice = choice;
          bestCategory = cat;
        }
      }
    }

    // Learning Phase: In-place morphological plastic shift (stability-plasticity balance)
    if (bestCategory) {
      bestCategory.sdr.blendMut(inputSDR, 0.2);
      bestCategory.pop = Bitwise.popcount(bestCategory.sdr.b);
      bestCategory.mass++;
      return bestCategory.id;
    }

    // Uncommitted Node: Create new category
    if (this.categories.length < this.maxCategories) {
      const newCat = {
        id: this.nextId++,
        sdr: inputSDR.clone(),
        pop: inputPop,
        mass: 1,
      };
      this.categories.push(newCat);
      return newCat.id;
    } else {
      // Capacity reached: overwrite lowest mass category
      let lowestMassIdx = 0;
      let minMass = this.categories[0].mass;
      for (let i = 1; i < this.categories.length; i++) {
        if (this.categories[i].mass < minMass) {
          minMass = this.categories[i].mass;
          lowestMassIdx = i;
        }
      }
      const replaced = this.categories[lowestMassIdx];
      replaced.sdr.b.set(inputBuf);
      replaced.pop = inputPop;
      replaced.mass = 1;
      return replaced.id;
    }
  }

  clear() {
    for (let i = 0; i < this.categories.length; i++) {
      const cat = this.categories[i];
      if (cat && cat.sdr) {
        SDR.release(cat.sdr);
      }
    }
    this.categories = [];
    this.nextId = 1;
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    this.clear();
  }
}


