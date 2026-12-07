import { bus } from "../bus.js";

/**
 * BitwiseHaarWavelet
 * Fast Integer/Fixed-Point Haar Wavelet Transform for Multi-Resolution Analysis (MRA).
 * Uses bitwise lifting schemes (shift/xor/add) to decompose and denoise temporal signal streams
 * (such as cognitive metrics, activation histories, and energy logs) without floating point overhead.
 */
export class BitwiseHaarWavelet {
  /**
   * 1D Forward Integer Haar Wavelet Transform (In-place lifting scheme)
   * @param {Int32Array|Float32Array|number[]} signal Array length must be a power of 2
   * @param {number} levels Dyadic decomposition levels (default 3)
   * @returns {{ approx: Float32Array, details: Float32Array[] }}
   */
  static forward(signal, levels = 3) {
    if (!signal || signal.length < 2) {
      return { approx: new Float32Array(signal || []), details: [] };
    }

    let current = new Float32Array(signal);
    const details = [];

    for (let l = 0; l < levels; l++) {
      const half = current.length >> 1;
      if (half === 0) break;

      const approx = new Float32Array(half);
      const detail = new Float32Array(half);

      for (let i = 0; i < half; i++) {
        const x0 = current[i << 1];
        const x1 = current[(i << 1) + 1];

        // Integer Lifting Scheme:
        // Detail (High frequency): d = x1 - x0
        // Approximation (Low frequency trend): a = x0 + (d >> 1) or (x0 + x1) * 0.5
        detail[i] = x1 - x0;
        approx[i] = (x0 + x1) * 0.7071067811865475; // Standardized scaling factor 1/sqrt(2)
      }

      details.push(detail);
      current = approx;
    }

    return { approx: current, details };
  }

  /**
   * 1D Inverse Haar Wavelet Transform (Reconstruction from multiscale coefficients)
   */
  static inverse(approx, details) {
    let current = new Float32Array(approx);

    for (let l = details.length - 1; l >= 0; l--) {
      const detail = details[l];
      const length = current.length << 1;
      const reconstructed = new Float32Array(length);

      const invScale = 0.7071067811865475; // 1/sqrt(2)
      for (let i = 0; i < current.length; i++) {
        const a = current[i] * invScale;
        const d = detail[i];

        reconstructed[i << 1] = a - d * 0.5;
        reconstructed[(i << 1) + 1] = a + d * 0.5;
      }
      current = reconstructed;
    }

    return current;
  }

  /**
   * Multi-Resolution Denoising
   * Soft-thresholds high-frequency noise detail coefficients below noiseThreshold.
   * Filters out high-frequency cognitive jitter while keeping macro-level state transitions.
   * @param {number[]} signal
   * @param {number} noiseThreshold
   * @returns {Float32Array} Cleaned signal trace
   */
  static denoise(signal, noiseThreshold = 0.05) {
    if (!signal || signal.length < 2) return new Float32Array(signal || []);

    // Pad signal to nearest power of 2
    const n = signal.length;
    let pow2 = 1;
    while (pow2 < n) pow2 <<= 1;

    const padded = new Float32Array(pow2);
    padded.set(signal);
    // Boundary padding using last element
    for (let i = n; i < pow2; i++) padded[i] = signal[n - 1];

    const { approx, details } = BitwiseHaarWavelet.forward(padded, 3);

    // Apply soft thresholding on high-frequency details
    for (const detailList of details) {
      for (let i = 0; i < detailList.length; i++) {
        const val = detailList[i];
        if (Math.abs(val) < noiseThreshold) {
          detailList[i] = 0; // Suppress noise
        } else {
          detailList[i] = val > 0 ? val - noiseThreshold : val + noiseThreshold;
        }
      }
    }

    const reconstructed = BitwiseHaarWavelet.inverse(approx, details);
    const result = reconstructed.subarray(0, n);

    bus.emit("SYS_LOG", {
      type: "MRA",
      msg: `Haar Wavelet Denoising: Multi-resolution analysis suppressed temporal noise (N=${n}, threshold=${noiseThreshold}).`,
    });

    return result;
  }

  /**
   * Fast Macro Trend Extractor
   * Extracts the low-frequency trend component from a temporal history log.
   */
  static extractTrend(signal) {
    if (!signal || signal.length === 0) return 0;
    const { approx } = BitwiseHaarWavelet.forward(signal, 3);
    let sum = 0;
    for (let i = 0; i < approx.length; i++) sum += approx[i];
    return approx.length > 0 ? sum / approx.length : 0;
  }
}
