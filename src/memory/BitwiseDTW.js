import { Sys, RNG, Bitwise } from "../utils.js";
import { FastBitSet, SDR } from "../core/structs.js";

/**
 * Bitwise Dynamic Time Warping (DTW).
 * Evaluates semantic sequence alignment of high-dimensional traces.
 */
export class BitwiseDTW {
  /**
   * Compute DTW distance between two arrays of SDRs.
   * @param {SDR[]} seqA
   * @param {SDR[]} seqB
   * @returns {number} The normalized DTW distance (0.0 to 1.0)
   */
  static distance(seqA, seqB, window = null) {
    const numA = seqA.length;
    const numB = seqB.length;
    if (numA === 0 || numB === 0) return 1.0;

    // Sakoe-Chiba Band Window Size: Defaults to 10% of max length, or min 3.
    // Constrains the warping path to prevent pathological alignment and reduces time complexity to O(N*W)
    let w = window !== null ? window : Math.max(3, Math.ceil(Math.max(numA, numB) * 0.1));
    w = Math.max(w, Math.abs(numA - numB)); // Window must be at least the difference in lengths

    // O(M) memory DTW using two rows.
    let prevRow = new Int32Array(numB + 1);
    let currRow = new Int32Array(numB + 1);

    prevRow.fill(999999);
    currRow.fill(999999);
    prevRow[0] = 0;

    for (let i = 1; i <= numA; i++) {
      currRow.fill(999999); // Reset currRow
      
      // Apply Sakoe-Chiba band limits
      const jStart = Math.max(1, i - w);
      const jEnd = Math.min(numB, i + w);

      for (let j = jStart; j <= jEnd; j++) {
        // Cost function: Hamming distance (0 to 256)
        let cost = Bitwise.hamming(seqA[i - 1].b, seqB[j - 1].b);

        let minPath = Math.min(
          prevRow[j], // Insertion
          currRow[j - 1], // Deletion
          prevRow[j - 1]  // Match
        );

        currRow[j] = cost + minPath;
      }

      // Swap rows
      let temp = prevRow;
      prevRow = currRow;
      currRow = temp;
    }

    // prevRow now contains the results of the last (numA-th) iteration
    const finalCost = prevRow[numB];
    const normalized = finalCost / (Math.max(numA, numB) * 256);
    return Math.min(1.0, normalized);
  }
}
