import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseProximalCausal.js
 * 
 * Phase 433 CS Upgrade: Non-Parametric Proximal Causal Inference & Deconfounding
 * (Miao, Geng & Tchetgen Tchetgen 2018, Tchetgen Tchetgen et al. 2020, Cui et al. 2023).
 * 
 * Identifies and deconfounds Average Causal Effects (ACE) and interventional probabilities P(Y | do(A=a))
 * in the presence of unmeasured latent confounders U using negative control exposure proxies (Z)
 * and negative control outcome proxies (W). Solves Fredholm integral equations of the first kind:
 *   E[Y | Z, A] = E[h(W, A) | Z, A]
 * via Tikhonov-regularized bridge function inversion and influence curve variance estimation.
 */

export class BitwiseProximalCausal {
  constructor(agent = null) {
    this.agent = agent;
  }

  /**
   * Solves Proximal Causal Inference to estimate the deconfounded Average Causal Effect (ACE).
   * 
   * @param {string} treatmentA Name of binary treatment variable (0 or 1)
   * @param {string} outcomeY Name of outcome variable
   * @param {string} treatmentProxyZ Name of negative control exposure (treatment proxy)
   * @param {string} outcomeProxyW Name of negative control outcome (outcome proxy)
   * @param {Array<Object>} observationalData Observational sample records
   * @param {Object} options Configuration parameters (ridgePenalty, basisOrder, etc.)
   * @returns {Object} Deconfounded ACE, counterfactual expectations E[Y(1)], E[Y(0)], naive confounded effect, and bridge parameters
   */
  solveProximalCausalInference(
    treatmentA = "A",
    outcomeY = "Y",
    treatmentProxyZ = "Z",
    outcomeProxyW = "W",
    observationalData = [],
    options = {}
  ) {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const {
      ridgePenalty = 1e-4,
      basisFunctions = "linear", // "linear", "polynomial", "discrete"
      confidenceLevel = 0.95
    } = options;

    if (!Array.isArray(observationalData) || observationalData.length < 4) {
      return {
        success: false,
        error: "Insufficient observational data (minimum 4 samples required)",
        treatmentA,
        outcomeY
      };
    }

    const N = observationalData.length;

    // 1. Extract and sanitize variables
    const sampleRows = [];
    for (let i = 0; i < N; i++) {
      const row = observationalData[i];
      const a = Number(row[treatmentA]);
      const y = Number(row[outcomeY]);
      const z = Number(row[treatmentProxyZ]);
      const w = Number(row[outcomeProxyW]);

      if (!isNaN(a) && !isNaN(y) && !isNaN(z) && !isNaN(w)) {
        sampleRows.push({ a: a >= 0.5 ? 1 : 0, y, z, w, original: row });
      }
    }

    const validN = sampleRows.length;
    if (validN < 4) {
      return {
        success: false,
        error: "Valid numerical records below threshold",
        validCount: validN
      };
    }

    // 2. Compute Naive Confounded Associations: E[Y | A=1] - E[Y | A=0]
    const treatedSamples = sampleRows.filter(r => r.a === 1);
    const controlSamples = sampleRows.filter(r => r.a === 0);

    const naiveMeanY1 = treatedSamples.length > 0
      ? treatedSamples.reduce((sum, r) => sum + r.y, 0) / treatedSamples.length
      : 0;
    const naiveMeanY0 = controlSamples.length > 0
      ? controlSamples.reduce((sum, r) => sum + r.y, 0) / controlSamples.length
      : 0;
    const naiveConfoundedEffect = naiveMeanY1 - naiveMeanY0;

    // 3. Construct Feature Basis Maps for Z and W
    // For general continuous/discrete variables: [1, w, w^2] or [1, w]
    const getBasisW = (w) => {
      if (basisFunctions === "polynomial") {
        return [1.0, w, w * w];
      }
      return [1.0, w];
    };

    const getBasisZ = (z) => {
      if (basisFunctions === "polynomial") {
        return [1.0, z, z * z];
      }
      return [1.0, z];
    };

    const dW = getBasisW(0).length;
    const dZ = getBasisZ(0).length;

    // Helper: Matrix Transpose & Multiplication
    const matMul = (A, B) => {
      const rowsA = A.length;
      const colsA = A[0].length;
      const colsB = B[0].length;
      const C = Array.from({ length: rowsA }, () => new Float64Array(colsB));
      for (let i = 0; i < rowsA; i++) {
        for (let k = 0; k < colsA; k++) {
          const aik = A[i][k];
          for (let j = 0; j < colsB; j++) {
            C[i][j] += aik * B[k][j];
          }
        }
      }
      return C;
    };

    const matVecMul = (A, v) => {
      const rows = A.length;
      const cols = A[0].length;
      const out = new Float64Array(rows);
      for (let i = 0; i < rows; i++) {
        let sum = 0;
        for (let j = 0; j < cols; j++) {
          sum += A[i][j] * v[j];
        }
        out[i] = sum;
      }
      return out;
    };

    // Helper: Invert square matrix (Gauss-Jordan with partial pivoting)
    const invertSquareMatrix = (matrix, reg = 1e-4) => {
      const n = matrix.length;
      const A = Array.from({ length: n }, (v, i) => {
        const row = new Float64Array(n);
        for (let j = 0; j < n; j++) row[j] = matrix[i][j] + (i === j ? reg : 0);
        return row;
      });

      const inv = Array.from({ length: n }, (v, i) => {
        const row = new Float64Array(n);
        row[i] = 1.0;
        return row;
      });

      for (let i = 0; i < n; i++) {
        let maxRow = i;
        for (let k = i + 1; k < n; k++) {
          if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
        }
        if (maxRow !== i) {
          const tmpA = A[i]; A[i] = A[maxRow]; A[maxRow] = tmpA;
          const tmpInv = inv[i]; inv[i] = inv[maxRow]; inv[maxRow] = tmpInv;
        }

        const pivot = A[i][i] || 1e-8;
        for (let j = 0; j < n; j++) {
          A[i][j] /= pivot;
          inv[i][j] /= pivot;
        }

        for (let k = 0; k < n; k++) {
          if (k === i) continue;
          const factor = A[k][i];
          for (let j = 0; j < n; j++) {
            A[k][j] -= factor * A[i][j];
            inv[k][j] -= factor * inv[i][j];
          }
        }
      }

      return inv;
    };

    // 4. Solve the Proximal Bridge Function for each treatment level a in {0, 1}
    // Equation: E[Phi(Z) Phi(W)^T | A=a] beta_a = E[Phi(Z) Y | A=a]
    const bridgeCoeffs = {};
    const counterfactualMeans = {};

    for (const aVal of [0, 1]) {
      const subset = sampleRows.filter(r => r.a === aVal);
      if (subset.length < 2) {
        // Fallback to naive if sparse
        counterfactualMeans[aVal] = aVal === 1 ? naiveMeanY1 : naiveMeanY0;
        bridgeCoeffs[aVal] = [counterfactualMeans[aVal]];
        continue;
      }

      const subN = subset.length;
      // Matrix M_ZW = (1/subN) sum_i Phi(Z_i) Phi(W_i)^T
      const M_ZW = Array.from({ length: dZ }, () => new Float64Array(dW));
      // Vector V_ZY = (1/subN) sum_i Phi(Z_i) Y_i
      const V_ZY = new Float64Array(dZ);

      for (const row of subset) {
        const phiZ = getBasisZ(row.z);
        const phiW = getBasisW(row.w);
        for (let i = 0; i < dZ; i++) {
          V_ZY[i] += phiZ[i] * row.y;
          for (let j = 0; j < dW; j++) {
            M_ZW[i][j] += phiZ[i] * phiW[j];
          }
        }
      }

      for (let i = 0; i < dZ; i++) {
        V_ZY[i] /= subN;
        for (let j = 0; j < dW; j++) {
          M_ZW[i][j] /= subN;
        }
      }

      // Solve via Normal Equations: (M_ZW^T M_ZW + lambda I) beta_a = M_ZW^T V_ZY
      const M_ZW_T = Array.from({ length: dW }, (v, j) => {
        const row = new Float64Array(dZ);
        for (let i = 0; i < dZ; i++) row[i] = M_ZW[i][j];
        return row;
      });

      const Gram = matMul(M_ZW_T, M_ZW);
      const RHS = matVecMul(M_ZW_T, V_ZY);
      const GramInv = invertSquareMatrix(Gram, ridgePenalty);
      const beta_a = matVecMul(GramInv, RHS);

      bridgeCoeffs[aVal] = Array.from(beta_a);

      // Evaluate E[Y(a)] = (1 / validN) sum_{all i} h(W_i, a)
      let expectedYa = 0;
      for (const row of sampleRows) {
        const phiW = getBasisW(row.w);
        let h_val = 0;
        for (let j = 0; j < dW; j++) {
          h_val += beta_a[j] * phiW[j];
        }
        expectedYa += h_val;
      }
      counterfactualMeans[aVal] = expectedYa / validN;
    }

    const deconfoundedACE = counterfactualMeans[1] - counterfactualMeans[0];
    const latentConfoundingBias = naiveConfoundedEffect - deconfoundedACE;

    // 5. Asymptotic Standard Error and Influence Curve
    let icSumSquares = 0;
    for (const row of sampleRows) {
      const phiW = getBasisW(row.w);
      let h1 = 0, h0 = 0;
      for (let j = 0; j < dW; j++) {
        h1 += (bridgeCoeffs[1][j] || 0) * phiW[j];
        h0 += (bridgeCoeffs[0][j] || 0) * phiW[j];
      }
      const indDiff = (h1 - h0) - deconfoundedACE;
      icSumSquares += indDiff * indDiff;
    }

    const varianceACE = icSumSquares / (validN * Math.max(1, validN - 1));
    const standardErrorACE = Math.sqrt(Math.max(1e-12, varianceACE));

    // Z-critical value for 95% confidence = 1.96
    const zCrit = confidenceLevel === 0.99 ? 2.576 : (confidenceLevel === 0.90 ? 1.645 : 1.96);
    const ciLower = deconfoundedACE - zCrit * standardErrorACE;
    const ciUpper = deconfoundedACE + zCrit * standardErrorACE;
    const pValue = 2 * (1 - this._normalCdf(Math.abs(deconfoundedACE) / Math.max(1e-9, standardErrorACE)));

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const causalSentence = `Deconfounded proximal causal law: Treatment "${treatmentA}" causes outcome "${outcomeY}" with Average Causal Effect ACE=${deconfoundedACE.toFixed(3)} (p=${pValue.toFixed(4)}, confounding bias removed: ${latentConfoundingBias.toFixed(3)}).`;

    if (this.agent?.graph && pValue < (1 - confidenceLevel)) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        causalSentence,
        this.agent.graph,
        { blf: 0.92, proximalCausal: true }
      );
    }

    const explanation = `Proximal Causal Inference (Miao et al. 2018): Deconfounded Average Causal Effect ACE = ${deconfoundedACE.toFixed(4)} (95% CI: [${ciLower.toFixed(4)}, ${ciUpper.toFixed(4)}], p=${pValue.toFixed(4)}). Naive confounded estimate = ${naiveConfoundedEffect.toFixed(4)} (Unmeasured confounding bias: ${latentConfoundingBias.toFixed(4)}). Bridge function inverted using negative controls Z='${treatmentProxyZ}' and W='${outcomeProxyW}' across ${validN} records in ${executionTimeMs.toFixed(2)}ms.`;

    return {
      success: true,
      treatmentA,
      outcomeY,
      treatmentProxyZ,
      outcomeProxyW,
      ace: deconfoundedACE,
      deconfoundedACE,
      counterfactualMeanY1: counterfactualMeans[1],
      counterfactualMeanY0: counterfactualMeans[0],
      naiveConfoundedEffect,
      latentConfoundingBias,
      standardError: standardErrorACE,
      confidenceInterval: [ciLower, ciUpper],
      pValue,
      isStatisticallySignificant: pValue < (1 - confidenceLevel),
      bridgeCoeffs,
      sampleSize: validN,
      executionTimeMs,
      explanation,
      causalSentence
    };
  }

  _normalCdf(x) {
    // Standard normal CDF approximation (Abramowitz & Stegun formula 7.1.26)
    const t = 1.0 / (1.0 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804014327 * Math.exp(-x * x / 2.0);
    const prob = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x >= 0 ? 1.0 - prob : prob;
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}
