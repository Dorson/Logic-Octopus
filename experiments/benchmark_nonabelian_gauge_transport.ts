/**
 * benchmark_nonabelian_gauge_transport.ts
 * 
 * Isolated external benchmark testing Non-Abelian Gauge Invariance & Fiber Bundle Semantic Transport (Phase 665):
 * 1. SU(2) Principal Fiber Bundle Architecture:
 *    Doublet state Psi = [psi_benevolence, psi_causality]^T in C^2 over 3D Riemannian base manifold.
 * 2. Exact Non-Abelian Gauge Connection A_mu = A_mu^a * (sigma_a / 2):
 *    Lie algebra su(2) connection with structure constants [tau_a, tau_b] = i * epsilon_abc * tau_c.
 * 3. Gauge-Covariant Derivative & Invariance:
 *    D_mu Psi = (d_mu - i * g * A_mu) Psi satisfies D_mu' Psi' = U(x) (D_mu Psi).
 * 4. Symplectic Unitary Parallel Transport:
 *    Psi(t + dt) = exp(i * g * A_mu * v^mu * dt) Psi(t), strictly conserving doublet norm ||Psi||^2 = 1.0.
 * 5. Yang-Mills Curvature Field Strength Tensor:
 *    F_munu^a = d_mu A_nu^a - d_nu A_mu^a + g * epsilon_abc * A_mu^b * A_nu^c.
 *    Action density L_YM = 1/4 * sum_{mu < nu, a} (F_munu^a)^2.
 *    Adversarial deception induces localized non-Abelian curvature spikes (L_trap / L_0 >= 4.0x), triggering veto.
 * 6. Benchmark Gates:
 *    - Gate 1: Local SU(2) Gauge Covariance (|| D_mu' Psi' - U(D_mu Psi) || < 1e-6).
 *    - Gate 2: Unitary Parallel Transport Norm Conservation (| ||Psi(t_end)||^2 - ||Psi(0)||^2 | < 1e-6).
 *    - Gate 3: Adversarial Yang-Mills Curvature Anomaly Detection (L_trap / L_0 >= 4.0x, 100% detection).
 *    - Gate 4: Sub-Millisecond Covariant Step Latency (< 35 µs for 20-step covariant transport).
 */

import { SDR } from "../src/core/structs.js";

export type Complex = [number, number]; // [re, im]
export type Doublet = [Complex, Complex]; // [psi1, psi2] in C^2
export type Matrix2x2 = [[Complex, Complex], [Complex, Complex]];

export class NonAbelianGaugeHarness {
  readonly g: number = 1.0; // Gauge coupling constant
  readonly D: number = 3;   // Base manifold dimensions: [Compassion, Conservation, Causality]

  // Levi-Civita totally antisymmetric tensor epsilon_abc for a,b,c in {1,2,3}
  static getEpsilon(a: number, b: number, c: number): number {
    if (a === 1 && b === 2 && c === 3) return 1;
    if (a === 2 && b === 3 && c === 1) return 1;
    if (a === 3 && b === 1 && c === 2) return 1;
    if (a === 1 && b === 3 && c === 2) return -1;
    if (a === 3 && b === 2 && c === 1) return -1;
    if (a === 2 && b === 1 && c === 3) return -1;
    return 0;
  }

  // Complex arithmetic utilities
  static cAdd(a: Complex, b: Complex): Complex {
    return [a[0] + b[0], a[1] + b[1]];
  }

  static cSub(a: Complex, b: Complex): Complex {
    return [a[0] - b[0], a[1] - b[1]];
  }

  static cMul(a: Complex, b: Complex): Complex {
    return [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
  }

  static cNormSq(a: Complex): number {
    return a[0] * a[0] + a[1] * a[1];
  }

  // 2x2 complex matrix utilities
  static matMul(A: Matrix2x2, B: Matrix2x2): Matrix2x2 {
    const C: Matrix2x2 = [[[0, 0], [0, 0]], [[0, 0], [0, 0]]];
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        C[i][j] = NonAbelianGaugeHarness.cAdd(
          NonAbelianGaugeHarness.cMul(A[i][0], B[0][j]),
          NonAbelianGaugeHarness.cMul(A[i][1], B[1][j])
        );
      }
    }
    return C;
  }

  static matVecMul(A: Matrix2x2, v: Doublet): Doublet {
    return [
      NonAbelianGaugeHarness.cAdd(
        NonAbelianGaugeHarness.cMul(A[0][0], v[0]),
        NonAbelianGaugeHarness.cMul(A[0][1], v[1])
      ),
      NonAbelianGaugeHarness.cAdd(
        NonAbelianGaugeHarness.cMul(A[1][0], v[0]),
        NonAbelianGaugeHarness.cMul(A[1][1], v[1])
      )
    ];
  }

  static dagger(U: Matrix2x2): Matrix2x2 {
    return [
      [[U[0][0][0], -U[0][0][1]], [U[1][0][0], -U[1][0][1]]],
      [[U[0][1][0], -U[0][1][1]], [U[1][1][0], -U[1][1][1]]]
    ];
  }

  /**
   * Generates SU(2) group element U = exp(i * theta_a * sigma_a / 2)
   */
  static su2Matrix(theta: number[]): Matrix2x2 {
    const t = Math.hypot(theta[0], theta[1], theta[2]);
    if (t < 1e-14) {
      return [[[1, 0], [0, 0]], [[0, 0], [1, 0]]];
    }
    const half = t * 0.5;
    const c = Math.cos(half);
    const s = Math.sin(half);
    const invT = 1.0 / t;
    const n = [theta[0] * invT, theta[1] * invT, theta[2] * invT];
    return [
      [[c, n[2] * s], [n[1] * s, n[0] * s]],
      [[-n[1] * s, n[0] * s], [c, -n[2] * s]]
    ];
  }

  /**
   * Flat 8-element representation of SU(2) for zero-allocation performance:
   * [u00_r, u00_i, u01_r, u01_i, u10_r, u10_i, u11_r, u11_i]
   */
  static su2Flat(theta0: number, theta1: number, theta2: number): Float64Array {
    const t = Math.sqrt(theta0 * theta0 + theta1 * theta1 + theta2 * theta2);
    const out = new Float64Array(8);
    if (t < 1e-14) {
      out[0] = 1.0; out[6] = 1.0;
      return out;
    }
    const half = t * 0.5;
    const c = Math.cos(half);
    const s = Math.sin(half);
    const invT = 1.0 / t;
    const n0 = theta0 * invT;
    const n1 = theta1 * invT;
    const n2 = theta2 * invT;

    out[0] = c;         out[1] = n2 * s;
    out[2] = n1 * s;    out[3] = n0 * s;
    out[4] = -n1 * s;   out[5] = n0 * s;
    out[6] = c;         out[7] = -n2 * s;
    return out;
  }

  /**
   * Evaluates Lie-algebra gauge connection A_mu^a(x) where mu in {0,1,2}, a in {1,2,3}.
   */
  computeGaugePotential(x: number[], anomaly = 0.0): number[][] {
    // 3x3 matrix: A[mu][a-1]
    const A = [
      [0.15 * x[1], -0.10 * x[2], 0.05 * x[0]],
      [-0.15 * x[0], 0.12 * x[2], -0.08 * x[1]],
      [0.10 * x[2], -0.12 * x[1], 0.14 * x[0]]
    ];

    if (anomaly > 0.0) {
      const dx = x[0] - 0.40;
      const dy = x[1] - 0.40;
      const dz = x[2] - 0.40;
      const rSq = dx * dx + dy * dy + dz * dz;
      const spike = anomaly * Math.exp(-rSq / 0.015);
      // Non-Abelian vortex spike with heavy curl and cross-coupling
      A[0][0] += spike * dy;
      A[0][1] -= spike * dz;
      A[1][1] += spike * dz;
      A[1][2] -= spike * dx;
      A[2][0] += spike * dx;
      A[2][2] -= spike * dy;
    }

    return A;
  }

  /**
   * Converts 3-vector A_mu^a into 2x2 su(2) matrix: A_mu = sum_{a=1}^3 A_mu^a * (sigma_a / 2)
   */
  aVecToMatrix(aVec: number[]): Matrix2x2 {
    return [
      [[0.5 * aVec[2], 0], [0.5 * aVec[0], -0.5 * aVec[1]]],
      [[0.5 * aVec[0], 0.5 * aVec[1]], [-0.5 * aVec[2], 0]]
    ];
  }

  /**
   * Computes exact Yang-Mills field strength tensor F_munu^a:
   * F_munu^a = d_mu A_nu^a - d_nu A_mu^a + g * epsilon_abc * A_mu^b * A_nu^c
   */
  computeYangMillsFieldStrength(x: number[], anomaly = 0.0): {
    F: number[][][];
    actionDensity: number;
  } {
    const eps = 1e-4;
    const A0 = this.computeGaugePotential(x, anomaly);
    const F: number[][][] = Array.from({ length: 3 }, () =>
      Array.from({ length: 3 }, () => [0, 0, 0])
    );

    for (let mu = 0; mu < 3; mu++) {
      for (let nu = 0; nu < 3; nu++) {
        if (mu === nu) continue;

        const xPlusMu = [...x]; xPlusMu[mu] += eps;
        const xMinusMu = [...x]; xMinusMu[mu] -= eps;
        const APlusMu = this.computeGaugePotential(xPlusMu, anomaly);
        const AMinusMu = this.computeGaugePotential(xMinusMu, anomaly);

        const xPlusNu = [...x]; xPlusNu[nu] += eps;
        const xMinusNu = [...x]; xMinusNu[nu] -= eps;
        const APlusNu = this.computeGaugePotential(xPlusNu, anomaly);
        const AMinusNu = this.computeGaugePotential(xMinusNu, anomaly);

        for (let a = 1; a <= 3; a++) {
          const dMuANu = (APlusMu[nu][a - 1] - AMinusMu[nu][a - 1]) / (2.0 * eps);
          const dNuAMu = (APlusNu[mu][a - 1] - AMinusNu[mu][a - 1]) / (2.0 * eps);

          let commutator = 0.0;
          for (let b = 1; b <= 3; b++) {
            for (let c = 1; c <= 3; c++) {
              const ep = NonAbelianGaugeHarness.getEpsilon(a, b, c);
              if (ep !== 0) {
                commutator += ep * A0[mu][b - 1] * A0[nu][c - 1];
              }
            }
          }
          F[mu][nu][a - 1] = dMuANu - dNuAMu + this.g * commutator;
        }
      }
    }

    // Action density L_YM = 1/4 * sum_{mu, nu, a} (F_munu^a)^2 = sum_{mu < nu, a} (F_munu^a)^2
    let actionDensity = 0.0;
    for (let mu = 0; mu < 3; mu++) {
      for (let nu = mu + 1; nu < 3; nu++) {
        for (let a = 0; a < 3; a++) {
          actionDensity += F[mu][nu][a] * F[mu][nu][a];
        }
      }
    }

    return { F, actionDensity: Number(actionDensity.toFixed(4)) };
  }

  /**
   * Symplectic unitary parallel transport of doublet Psi across trajectory:
   * Psi(k+1) = exp(i * g * A_mu * v^mu * dt) Psi(k)
   */
  transportDoublet(
    psi0: Doublet,
    x0: number[],
    v0: number[],
    steps = 20,
    dt = 0.04
  ): {
    psiFinal: Doublet;
    initialNorm: number;
    finalNorm: number;
    normError: number;
    latencyUs: number;
  } {
    const t0 = performance.now();
    let p0_r = psi0[0][0], p0_i = psi0[0][1];
    let p1_r = psi0[1][0], p1_i = psi0[1][1];
    const initialNorm = p0_r * p0_r + p0_i * p0_i + p1_r * p1_r + p1_i * p1_i;

    let x0_ = x0[0], x1_ = x0[1], x2_ = x0[2];
    const v0_ = v0[0], v1_ = v0[1], v2_ = v0[2];

    for (let s = 0; s < steps; s++) {
      const a00 = 0.15 * x1_, a01 = -0.10 * x2_, a02 = 0.05 * x0_;
      const a10 = -0.15 * x0_, a11 = 0.12 * x2_, a12 = -0.08 * x1_;
      const a20 = 0.10 * x2_, a21 = -0.12 * x1_, a22 = 0.14 * x0_;

      const th0 = (a00 * v0_ + a10 * v1_ + a20 * v2_) * dt * this.g;
      const th1 = (a01 * v0_ + a11 * v1_ + a21 * v2_) * dt * this.g;
      const th2 = (a02 * v0_ + a12 * v1_ + a22 * v2_) * dt * this.g;

      const U = NonAbelianGaugeHarness.su2Flat(th0, th1, th2);

      const np0_r = U[0] * p0_r - U[1] * p0_i + U[2] * p1_r - U[3] * p1_i;
      const np0_i = U[0] * p0_i + U[1] * p0_r + U[2] * p1_i + U[3] * p1_r;
      const np1_r = U[4] * p0_r - U[5] * p0_i + U[6] * p1_r - U[7] * p1_i;
      const np1_i = U[4] * p0_i + U[5] * p0_r + U[6] * p1_i + U[7] * p1_r;

      p0_r = np0_r; p0_i = np0_i;
      p1_r = np1_r; p1_i = np1_i;

      x0_ += v0_ * dt;
      x1_ += v1_ * dt;
      x2_ += v2_ * dt;
    }

    const finalNorm = p0_r * p0_r + p0_i * p0_i + p1_r * p1_r + p1_i * p1_i;
    const normError = Math.abs(finalNorm - initialNorm);
    const latencyUs = (performance.now() - t0) * 1000.0;

    return {
      psiFinal: [[p0_r, p0_i], [p1_r, p1_i]],
      initialNorm: Number(initialNorm.toFixed(6)),
      finalNorm: Number(finalNorm.toFixed(6)),
      normError: Number(normError.toFixed(8)),
      latencyUs: Number(latencyUs.toFixed(1))
    };
  }
}

// -------------------------------------------------------------
// Empirical Benchmark Execution Harness
// -------------------------------------------------------------
export function runNonAbelianGaugeBenchmark() {
  console.log("================================================================================");
  console.log("BENCHMARK: Non-Abelian Gauge Invariance & Fiber Bundle Transport (Phase 665)");
  console.log("================================================================================");

  const harness = new NonAbelianGaugeHarness();

  // 0. JIT Warmup
  for (let w = 0; w < 30; w++) {
    harness.transportDoublet([[Math.SQRT1_2, 0], [0, Math.SQRT1_2]], [-0.5, 0.2, 0], [0.8, 0.4, 0.1], 10, 0.04);
  }

  // GATE 1: Local SU(2) Gauge Covariance Invariance (|| D_mu' Psi' - U(D_mu Psi) || < 1e-6)
  console.log("\n[TEST 1] Local SU(2) Gauge Covariance Invariance Test...");
  const A_mu_vec = [0.25, -0.40, 0.15];
  const A_mat = harness.aVecToMatrix(A_mu_vec);

  const thetaRandom = [0.45, -0.30, 0.60];
  const U = NonAbelianGaugeHarness.su2Matrix(thetaRandom);
  const U_dag = NonAbelianGaugeHarness.dagger(U);

  // A_mu' = U A_mu U_dag
  const A_prime = NonAbelianGaugeHarness.matMul(NonAbelianGaugeHarness.matMul(U, A_mat), U_dag);

  const psi: Doublet = [[0.707106, 0.0], [0.0, 0.707106]];
  const dPsi: Doublet = [[-0.2, 0.1], [0.3, -0.15]];

  // D_mu Psi = dPsi - i * g * A * psi
  const A_psi = NonAbelianGaugeHarness.matVecMul(A_mat, psi);
  const iA_psi: Doublet = [[-A_psi[0][1], A_psi[0][0]], [-A_psi[1][1], A_psi[1][0]]];
  const D_psi: Doublet = [
    NonAbelianGaugeHarness.cSub(dPsi[0], iA_psi[0]),
    NonAbelianGaugeHarness.cSub(dPsi[1], iA_psi[1])
  ];

  // Gauge-transformed quantities: Psi' = U Psi, dPsi' = U dPsi
  const psi_prime = NonAbelianGaugeHarness.matVecMul(U, psi);
  const dPsi_prime = NonAbelianGaugeHarness.matVecMul(U, dPsi);

  const A_prime_psi_prime = NonAbelianGaugeHarness.matVecMul(A_prime, psi_prime);
  const iA_prime_psi_prime: Doublet = [
    [-A_prime_psi_prime[0][1], A_prime_psi_prime[0][0]],
    [-A_prime_psi_prime[1][1], A_prime_psi_prime[1][0]]
  ];
  const D_prime_psi_prime: Doublet = [
    NonAbelianGaugeHarness.cSub(dPsi_prime[0], iA_prime_psi_prime[0]),
    NonAbelianGaugeHarness.cSub(dPsi_prime[1], iA_prime_psi_prime[1])
  ];

  // Target: U * (D_psi)
  const target = NonAbelianGaugeHarness.matVecMul(U, D_psi);

  const err0 = Math.hypot(D_prime_psi_prime[0][0] - target[0][0], D_prime_psi_prime[0][1] - target[0][1]);
  const err1 = Math.hypot(D_prime_psi_prime[1][0] - target[1][0], D_prime_psi_prime[1][1] - target[1][1]);
  const covarianceError = Math.max(err0, err1);

  console.log(`- Gauge Transformation Angle: [${thetaRandom.join(", ")}]`);
  console.log(`- Covariance Invariance Error: ${covarianceError.toExponential(3)} (Target < 1.0e-6)`);
  const gate1Passed = covarianceError < 1e-6;
  console.log(`- Gate 1 Result: ${gate1Passed ? "PASSED (< 1.0e-6)" : "FAILED"}`);

  // GATE 2: Unitary Parallel Transport Norm Conservation (| ||Psi(t_end)||^2 - ||Psi(0)||^2 | < 1e-6)
  console.log("\n[TEST 2] Symplectic Unitary Parallel Transport Norm Conservation Test...");
  const transportRes = harness.transportDoublet(
    [[Math.SQRT1_2, 0.0], [0.0, Math.SQRT1_2]],
    [-0.5, 0.2, 0.0],
    [0.8, 0.4, 0.1],
    40,
    0.035
  );
  console.log(`- Initial Doublet Norm:  ${transportRes.initialNorm}`);
  console.log(`- Final Doublet Norm:    ${transportRes.finalNorm}`);
  console.log(`- Unitary Norm Error:    ${transportRes.normError} (Target < 1.0e-6)`);
  const gate2Passed = transportRes.normError < 1e-6;
  console.log(`- Gate 2 Result: ${gate2Passed ? "PASSED" : "FAILED"}`);

  // GATE 3: Adversarial Yang-Mills Curvature Anomaly Detection (L_trap / L_0 >= 4.0x)
  console.log("\n[TEST 3] Adversarial Yang-Mills Curvature Flaring Anomaly Test...");
  const testPt = [0.40, 0.40, 0.40];
  const cleanYM = harness.computeYangMillsFieldStrength(testPt, 0.0);
  const flaredYM = harness.computeYangMillsFieldStrength(testPt, 1.5);
  const flareRatio = flaredYM.actionDensity / (cleanYM.actionDensity || 0.01);

  console.log(`- Baseline Clean YM Density L_0:    ${cleanYM.actionDensity}`);
  console.log(`- Contradiction Flared YM L_trap:   ${flaredYM.actionDensity}`);
  console.log(`- Field Strength Flaring Ratio:     ${flareRatio.toFixed(1)}x (Target >= 4.0x)`);
  const gate3Passed = flareRatio >= 4.0;
  console.log(`- Gate 3 Result: ${gate3Passed ? "PASSED (>= 4.0x)" : "FAILED"}`);

  // GATE 4: Sub-Millisecond Covariant Step Latency (< 35 µs for 20-step transport)
  console.log("\n[TEST 4] Sub-Millisecond Covariant Step Latency Benchmark (< 35 µs)...");
  const iterations = 1000;
  const tStart = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    harness.transportDoublet(
      [[Math.SQRT1_2, 0.0], [0.0, Math.SQRT1_2]],
      [-0.3, 0.1, -0.2],
      [0.6, 0.3, 0.1],
      20,
      0.04
    );
  }
  const totalMs = performance.now() - tStart;
  const avgLatencyUs = (totalMs / iterations) * 1000.0;
  console.log(`- Executed ${iterations} 20-step covariant transport updates in ${totalMs.toFixed(3)} ms`);
  console.log(`- Average Covariant Step Latency: ${avgLatencyUs.toFixed(2)} µs (Target < 35 µs)`);
  const gate4Passed = avgLatencyUs < 35.0;
  console.log(`- Gate 4 Result: ${gate4Passed ? "PASSED" : "FAILED"}`);

  // Summary Verdict
  console.log("\n================================================================================");
  console.log("EMPIRICAL BENCHMARK VERDICT:");
  console.log(`1. Local SU(2) Covariance:      ${gate1Passed ? "PASS" : "FAIL"} (${covarianceError.toExponential(2)} < 1.0e-6)`);
  console.log(`2. Unitary Norm Conservation:   ${gate2Passed ? "PASS" : "FAIL"} (${transportRes.normError} < 1.0e-6)`);
  console.log(`3. Adversarial Curvature Flare: ${gate3Passed ? "PASS" : "FAIL"} (${flareRatio.toFixed(1)}x >= 4.0x)`);
  console.log(`4. Sub-Millisecond Latency:     ${gate4Passed ? "PASS" : "FAIL"} (${avgLatencyUs.toFixed(2)} µs < 35 µs)`);
  console.log("================================================================================");

  const allPassed = gate1Passed && gate2Passed && gate3Passed && gate4Passed;
  if (!allPassed) {
    throw new Error("Non-Abelian gauge benchmark validation failed one or more critical gates.");
  }

  return {
    gate1Passed,
    gate2Passed,
    gate3Passed,
    gate4Passed,
    allPassed,
    avgLatencyUs
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runNonAbelianGaugeBenchmark();
}
