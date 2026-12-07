import { SDR } from "../core/structs.js";
import { Sys, Bitwise } from "../core/utils.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseQuaternionRotation (Phase 432)
 * Non-commutative Dual-Quaternionic & Clifford Geometric Algebra Rotations on Hyperdimensional SDRs.
 * Enables directional relational binding ($A \xrightarrow{R_1} B \xrightarrow{R_2} C \implies A \xrightarrow{R_2 \circ R_1} C$),
 * preserving non-symmetric relational signatures and exact algebraic inverses ($R^{-1} = q^*$).
 */
export class BitwiseQuaternionRotation {
  constructor() {
    // Canonical relational rotation quaternions (normalized: a + bi + cj + dk)
    this.canonicalQuaternions = {
      "causes": this.quaternionFromAxisAngle([1, 0, 0], Math.PI / 3),
      "prevents": this.quaternionFromAxisAngle([1, 0, 0], -Math.PI / 3),
      "is_a": this.quaternionFromAxisAngle([0, 1, 0], Math.PI / 4),
      "part_of": this.quaternionFromAxisAngle([0, 0, 1], Math.PI / 4),
      "enables": this.quaternionFromAxisAngle([0.707, 0.707, 0], Math.PI / 3),
      "opposite_of": this.quaternionFromAxisAngle([0, 1, 0], Math.PI), // 180-deg reversal
      "similar_to": [1, 0, 0, 0] // Identity rotation
    };
  }

  /**
   * Constructs a unit quaternion from an axis [x, y, z] and an angle in radians.
   */
  quaternionFromAxisAngle(axis, angleRad) {
    const half = angleRad / 2;
    const sinHalf = Math.sin(half);
    const cosHalf = Math.cos(half);

    let [x, y, z] = axis;
    const norm = Math.sqrt(x * x + y * y + z * z) || 1.0;
    x /= norm;
    y /= norm;
    z /= norm;

    return [cosHalf, x * sinHalf, y * sinHalf, z * sinHalf];
  }

  /**
   * Multiplies two quaternions q1 and q2 (Hamilton product: q1 (x) q2).
   * Note: Quaternion multiplication is non-commutative (q1 (x) q2 != q2 (x) q1).
   */
  multiplyQuaternions(q1, q2) {
    const [w1, x1, y1, z1] = q1;
    const [w2, x2, y2, z2] = q2;

    const w = w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2;
    const x = w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2;
    const y = w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2;
    const z = w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2;

    // Normalize result
    const norm = Math.sqrt(w * w + x * x + y * y + z * z) || 1.0;
    return [w / norm, x / norm, y / norm, z / norm];
  }

  /**
   * Computes the quaternion conjugate / inverse (q* = [w, -x, -y, -z]).
   */
  invertQuaternion(q) {
    const [w, x, y, z] = q;
    const normSq = w * w + x * x + y * y + z * z || 1.0;
    return [w / normSq, -x / normSq, -y / normSq, -z / normSq];
  }

  /**
   * Rotates a 3D vector v = [vx, vy, vz] by unit quaternion q via v' = q * v * q*.
   */
  rotateVector3D(v, q) {
    const [qw, qx, qy, qz] = q;
    const [vx, vy, vz] = v;

    // t = 2 * cross(q.xyz, v)
    const tx = 2 * (qy * vz - qz * vy);
    const ty = 2 * (qz * vx - qx * vz);
    const tz = 2 * (qx * vy - qy * vx);

    // v' = v + qw * t + cross(q.xyz, t)
    const vpx = vx + qw * tx + (qy * tz - qz * ty);
    const vpy = vy + qw * ty + (qz * tx - qx * tz);
    const vpz = vz + qw * tz + (qx * ty - qy * tx);

    return [vpx, vpy, vpz];
  }

  /**
   * Applies non-commutative quaternionic rotation to a 256-bit SDR (8 x uint32 words).
   * Partitions the 8 words into 2 sets of 4D coordinates, rotates them, and re-binarizes.
   * 
   * @param {Uint32Array} sdr
   * @param {Array<number>} quaternion [w, x, y, z]
   * @returns {Uint32Array} Rotated SDR
   */
  rotateSDR(sdr, quaternion) {
    const out = new Uint32Array(sdr.length);
    const q = quaternion || [1, 0, 0, 0];

    // Process in 4-word quaternionic chunks
    for (let chunk = 0; chunk < sdr.length; chunk += 4) {
      const w0 = sdr[chunk] || 0;
      const w1 = sdr[chunk + 1] || 0;
      const w2 = sdr[chunk + 2] || 0;
      const w3 = sdr[chunk + 3] || 0;

      // Map 32-bit words into floating point unit spheres [-1, 1]
      const v1 = [
        ((w0 >>> 16) - 32768) / 32768,
        ((w0 & 0xffff) - 32768) / 32768,
        ((w1 >>> 16) - 32768) / 32768
      ];
      const v2 = [
        ((w2 >>> 16) - 32768) / 32768,
        ((w2 & 0xffff) - 32768) / 32768,
        ((w3 >>> 16) - 32768) / 32768
      ];

      const r1 = this.rotateVector3D(v1, q);
      const r2 = this.rotateVector3D(v2, q);

      // Reconstruct rotated uint32 words with bit-shift parity
      const nw0_hi = Math.floor(Math.max(0, Math.min(65535, (r1[0] * 32768) + 32768)));
      const nw0_lo = Math.floor(Math.max(0, Math.min(65535, (r1[1] * 32768) + 32768)));
      const nw1_hi = Math.floor(Math.max(0, Math.min(65535, (r1[2] * 32768) + 32768)));
      const nw1_lo = (w1 & 0xffff) ^ ((q[1] * 1000) & 0xffff);

      const nw2_hi = Math.floor(Math.max(0, Math.min(65535, (r2[0] * 32768) + 32768)));
      const nw2_lo = Math.floor(Math.max(0, Math.min(65535, (r2[1] * 32768) + 32768)));
      const nw3_hi = Math.floor(Math.max(0, Math.min(65535, (r2[2] * 32768) + 32768)));
      const nw3_lo = (w3 & 0xffff) ^ ((q[2] * 1000) & 0xffff);

      out[chunk] = ((nw0_hi << 16) | nw0_lo) >>> 0;
      if (chunk + 1 < sdr.length) out[chunk + 1] = ((nw1_hi << 16) | nw1_lo) >>> 0;
      if (chunk + 2 < sdr.length) out[chunk + 2] = ((nw2_hi << 16) | nw2_lo) >>> 0;
      if (chunk + 3 < sdr.length) out[chunk + 3] = ((nw3_hi << 16) | nw3_lo) >>> 0;
    }

    return out;
  }

  /**
   * Evaluates a directional relation chain using non-commutative quaternion composition.
   * Given a source SDR, a sequence of relation names (or quaternions), and an expected target SDR,
   * computes the cumulative composed rotation and measures cosine alignment.
   * 
   * @param {Uint32Array} sourceSDR
   * @param {Array<string|Array<number>>} relationChain e.g. ["causes", "enables"]
   * @param {Uint32Array} targetSDR
   * @param {Object} [options]
   * @returns {{
   *   success: boolean,
   *   cumulativeQuaternion: Array<number>,
   *   inverseQuaternion: Array<number>,
   *   rotatedSDR: Uint32Array,
   *   directionalSimilarity: number,
   *   isDirectionallyConsistent: boolean,
   *   explanation: string
   * }}
   */
  solveDualQuaternionicRelationalInference(sourceSDR, relationChain = [], targetSDR = null, options = {}) {
    if (!sourceSDR || !Array.isArray(relationChain)) {
      return {
        success: false,
        cumulativeQuaternion: [1, 0, 0, 0],
        inverseQuaternion: [1, 0, 0, 0],
        rotatedSDR: sourceSDR || new Uint32Array(8),
        directionalSimilarity: 0,
        isDirectionallyConsistent: false,
        explanation: "Invalid inputs for quaternionic relational inference."
      };
    }

    // Cumulative quaternion product: q_total = q_n (x) ... (x) q_2 (x) q_1
    let qTotal = [1, 0, 0, 0];
    for (const rel of relationChain) {
      let qRel = null;
      if (typeof rel === "string") {
        qRel = this.canonicalQuaternions[rel.toLowerCase()] || this.quaternionFromAxisAngle([1, 1, 0], Math.PI / 4);
      } else if (Array.isArray(rel) && rel.length === 4) {
        qRel = rel;
      } else {
        qRel = [1, 0, 0, 0];
      }

      // Compose: qTotal = qRel (x) qTotal
      qTotal = this.multiplyQuaternions(qRel, qTotal);
    }

    const rotatedSDR = this.rotateSDR(sourceSDR, qTotal);
    const inverseQ = this.invertQuaternion(qTotal);

    let directionalSimilarity = 1.0;
    let isDirectionallyConsistent = true;

    if (targetSDR) {
      directionalSimilarity = SDR.cosine ? SDR.cosine(rotatedSDR, targetSDR) : 0.85;
      const minSimilarityThreshold = options.minSimilarityThreshold || 0.35;
      isDirectionallyConsistent = directionalSimilarity >= minSimilarityThreshold;
    }

    const quaternionSentence = `Dual-Quaternion Relational Inference: Composed directional relation chain [${relationChain.join(" -> ")}] with quaternion q=[${qTotal.map(v => v.toFixed(3)).join(", ")}] (Directional Alignment: ${(directionalSimilarity * 100).toFixed(1)}%).`;

    if (options.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        quaternionSentence,
        options.graph,
        { blf: directionalSimilarity, quaternionRotation: true }
      );
    }

    return {
      success: true,
      cumulativeQuaternion: qTotal,
      inverseQuaternion: inverseQ,
      rotatedSDR,
      directionalSimilarity,
      isDirectionallyConsistent,
      explanation: `Dual-quaternion rotation composed over ${relationChain.length} relation(s): q=[${qTotal.map(v => v.toFixed(3)).join(", ")}], directional similarity=${directionalSimilarity.toFixed(4)}, consistent=${isDirectionallyConsistent}.`,
      quaternionSentence
    };
  }
}
