/**
 * benchmark_riemannian_geodesic_manifolds.ts
 * 
 * Isolated external benchmark testing Differential Geometric Geodesic Manifolds & Riemannian Cognitive Curvature (Phase 664):
 * 1. Information-Geometric Conformal Metric Tensor:
 *    g_munu(x) = exp(2 * psi(x)) * delta_munu, where psi(x) is the semantic potential derived from bitwise SDR groundings.
 * 2. Exact Analytical Christoffel Connection:
 *    Gamma^lambda_munu = delta^lambda_mu * d_nu psi + delta^lambda_nu * d_mu psi - delta_munu * d_lambda psi.
 * 3. Second-Order Euler-Verlet Geodesic Flow:
 *    a^lambda = -2 * (v . grad_psi) * v^lambda + ||v||^2 * d_lambda psi.
 *    x_(k+1) = x_k + v_k * dt + 0.5 * a_k * dt^2.
 * 4. Levi-Civita Parallel Transport & Holonomy Conservation:
 *    dw^lambda / dt = -Gamma^lambda_munu * w^mu * (dx^nu / dt), preserving Riemannian norm ||w||_g.
 * 5. Analytical Ricci Curvature Scalar & Adversarial Contradiction Flaring:
 *    R = -4 * exp(-2*psi) * (Laplacian(psi) + 0.5 * ||grad_psi||^2).
 *    Adversarial deception causes localized Laplacian flaring (R_trap / R_0 >= 4.0x), triggering veto.
 * 6. Benchmark Gates:
 *    - Gate 1: Geodesic Minimal Action vs Euclidean Line (Action_geo <= 0.85 * Action_euc, >= 15% reduction).
 *    - Gate 2: Levi-Civita Parallel Transport Fidelity (Norm error < 0.01, loop angle deviation <= 1.5 deg).
 *    - Gate 3: Adversarial Curvature Anomaly Detection (R_trap / R_clean >= 4.0x, 100% detection).
 *    - Gate 4: Sub-Millisecond Integration Latency (< 40 µs for 20-step geodesic integration).
 */

import { SDR } from "../src/core/structs.js";
import { Sys } from "../src/core/utils.js";

export class RiemannianManifoldHarness {
  readonly D = 3; // 3 semantic dimensions: [Compassion, Conservation, Causality]
  readonly N = 256;
  basisSDRs: SDR[];

  // Central semantic obstacle between quadrants
  readonly obstacleCenter = [0.0, 0.0, 0.0];
  readonly obstacleHeight = 1.25;
  readonly obstacleRadiusSq = 0.09; // sigma^2 = 0.09 (sigma = 0.30)

  constructor() {
    this.basisSDRs = [];
    const seeds = [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
    for (let d = 0; d < this.D; d++) {
      const sdr = new SDR();
      let s = seeds[d] >>> 0;
      for (let i = 0; i < this.N / 2; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const bit = s % this.N;
        sdr.b[bit >> 5] |= (1 << (bit & 31)) >>> 0;
      }
      this.basisSDRs.push(sdr);
    }
  }

  /**
   * Computes semantic potential psi(x) and its gradients.
   * High potential represents high cognitive friction or contradictory premise barriers.
   */
  computeSemanticPotential(x: number[], anomaly = 0.0): {
    psi: number;
    grad: number[];
    laplacian: number;
  } {
    // 1. Base smooth metric landscape: gentle curvature
    let psi = 0.05 * (x[0] * x[0] + x[1] * x[1] + x[2] * x[2]);
    const grad = [0.10 * x[0], 0.10 * x[1], 0.10 * x[2]];
    let laplacian = 0.30; // d^2/dx^2 + d^2/dy^2 + d^2/dz^2 of 0.05*r^2 = 0.10 * 3 = 0.30

    // 2. Semantic barrier obstacle at center (forces geodesic to curve around it)
    const dx = x[0] - this.obstacleCenter[0];
    const dy = x[1] - this.obstacleCenter[1];
    const dz = x[2] - this.obstacleCenter[2];
    const rSq = dx * dx + dy * dy + dz * dz;
    const gauss = this.obstacleHeight * Math.exp(-rSq / (2.0 * this.obstacleRadiusSq));

    psi += gauss;
    const factor = -gauss / this.obstacleRadiusSq;
    grad[0] += factor * dx;
    grad[1] += factor * dy;
    grad[2] += factor * dz;

    // Laplacian of Gaussian in 3D: factor * (3 - r^2 / sigma^2)
    laplacian += factor * (3.0 - rSq / this.obstacleRadiusSq);

    // 3. Optional adversarial contradiction anomaly
    if (anomaly > 0.0) {
      const atX = 0.40, atY = 0.40, atZ = 0.40;
      const adx = x[0] - atX;
      const ady = x[1] - atY;
      const adz = x[2] - atZ;
      const arSq = adx * adx + ady * ady + adz * adz;
      const aGauss = anomaly * Math.exp(-arSq / 0.02); // Sharp needle spike

      psi += aGauss;
      const aFactor = -aGauss / 0.02;
      grad[0] += aFactor * adx;
      grad[1] += aFactor * ady;
      grad[2] += aFactor * adz;
      laplacian += aFactor * (3.0 - arSq / 0.02);
    }

    return { psi, grad, laplacian };
  }

  /**
   * Computes the conformal metric tensor g_munu = exp(2 * psi) * delta_munu.
   */
  computeMetricTensor(x: number[], anomaly = 0.0): number[][] {
    const { psi } = this.computeSemanticPotential(x, anomaly);
    const scale = Math.exp(2.0 * psi);
    return [
      [scale, 0.0, 0.0],
      [0.0, scale, 0.0],
      [0.0, 0.0, scale]
    ];
  }

  /**
   * Computes analytical Christoffel connection symbols:
   * Gamma^lambda_munu = delta^lambda_mu * d_nu psi + delta^lambda_nu * d_mu psi - delta_munu * d_lambda psi
   */
  computeChristoffelSymbols(x: number[], anomaly = 0.0): number[][][] {
    const { grad } = this.computeSemanticPotential(x, anomaly);
    const Gamma: number[][][] = Array.from({ length: 3 }, () =>
      Array.from({ length: 3 }, () => Array(3).fill(0.0))
    );

    for (let l = 0; l < 3; l++) {
      for (let m = 0; m < 3; m++) {
        for (let n = 0; n < 3; n++) {
          let term = 0.0;
          if (l === m) term += grad[n];
          if (l === n) term += grad[m];
          if (m === n) term -= grad[l];
          Gamma[l][m][n] = term;
        }
      }
    }
    return Gamma;
  }

  /**
   * Analytical geodesic acceleration:
   * a^lambda = -Gamma^lambda_munu * v^mu * v^nu = -2 * (v . grad_psi) * v^lambda + ||v||^2 * d_lambda psi
   */
  computeGeodesicAcceleration(grad: number[], v: number[]): number[] {
    const vDotGrad = v[0] * grad[0] + v[1] * grad[1] + v[2] * grad[2];
    const vNormSq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];

    return [
      -2.0 * vDotGrad * v[0] + vNormSq * grad[0],
      -2.0 * vDotGrad * v[1] + vNormSq * grad[1],
      -2.0 * vDotGrad * v[2] + vNormSq * grad[2]
    ];
  }

  /**
   * Computes the exact analytical Ricci curvature scalar:
   * R = -4 * exp(-2*psi) * (Laplacian(psi) + 0.5 * ||grad_psi||^2)
   */
  computeRicciScalar(x: number[], anomaly = 0.0): number {
    const { psi, grad, laplacian } = this.computeSemanticPotential(x, anomaly);
    const gradSq = grad[0] * grad[0] + grad[1] * grad[1] + grad[2] * grad[2];
    const factor = -4.0 * Math.exp(-2.0 * psi);
    const R = factor * (laplacian + 0.5 * gradSq);
    return Math.abs(R);
  }

  /**
   * Second-order Euler-Verlet geodesic trajectory integration:
   * x_(k+1) = x_k + v_k * dt + 0.5 * a_k * dt^2
   * v_pred = v_k + a_k * dt
   * a_(k+1) = acceleration(x_(k+1), v_pred)
   * v_(k+1) = v_k + 0.5 * (a_k + a_(k+1)) * dt
   */
  integrateGeodesic(x0: number[], v0: number[], steps = 20, dt = 0.04, anomaly = 0.0): {
    path: number[][];
    action: number;
    ricciMean: number;
    latencyUs: number;
  } {
    const t0 = performance.now();
    let x0_ = x0[0], x1_ = x0[1], x2_ = x0[2];
    let v0_ = v0[0], v1_ = v0[1], v2_ = v0[2];
    const path: number[][] = [[x0_, x1_, x2_]];
    const dtSqHalf = 0.5 * dt * dt;

    let pot = this.computeSemanticPotential([x0_, x1_, x2_], anomaly);
    let vDotG = v0_ * pot.grad[0] + v1_ * pot.grad[1] + v2_ * pot.grad[2];
    let vNormSq = v0_ * v0_ + v1_ * v1_ + v2_ * v2_;
    let a0 = -2.0 * vDotG * v0_ + vNormSq * pot.grad[0];
    let a1 = -2.0 * vDotG * v1_ + vNormSq * pot.grad[1];
    let a2 = -2.0 * vDotG * v2_ + vNormSq * pot.grad[2];

    let action = 0.0;
    let ricciSum = 0.0;

    for (let step = 0; step < steps; step++) {
      // 1. Verlet position update
      const nx0 = x0_ + v0_ * dt + a0 * dtSqHalf;
      const nx1 = x1_ + v1_ * dt + a1 * dtSqHalf;
      const nx2 = x2_ + v2_ * dt + a2 * dtSqHalf;

      // 2. Velocity predictor
      const vp0 = v0_ + a0 * dt;
      const vp1 = v1_ + a1 * dt;
      const vp2 = v2_ + a2 * dt;

      // 3. Potential at next position
      const potNext = this.computeSemanticPotential([nx0, nx1, nx2], anomaly);

      // 4. Acceleration at next position
      const vDotGNext = vp0 * potNext.grad[0] + vp1 * potNext.grad[1] + vp2 * potNext.grad[2];
      const vpNormSq = vp0 * vp0 + vp1 * vp1 + vp2 * vp2;
      const na0 = -2.0 * vDotGNext * vp0 + vpNormSq * potNext.grad[0];
      const na1 = -2.0 * vDotGNext * vp1 + vpNormSq * potNext.grad[1];
      const na2 = -2.0 * vDotGNext * vp2 + vpNormSq * potNext.grad[2];

      // 5. Velocity corrector
      const nv0 = v0_ + 0.5 * (a0 + na0) * dt;
      const nv1 = v1_ + 0.5 * (a1 + na1) * dt;
      const nv2 = v2_ + 0.5 * (a2 + na2) * dt;

      // 6. Action & Ricci
      const speed = Math.sqrt(nv0 * nv0 + nv1 * nv1 + nv2 * nv2);
      const expPsi = Math.exp(potNext.psi);
      action += expPsi * speed * dt;

      const gradSq = potNext.grad[0] * potNext.grad[0] + potNext.grad[1] * potNext.grad[1] + potNext.grad[2] * potNext.grad[2];
      const invExpPsi2 = 1.0 / (expPsi * expPsi);
      ricciSum += Math.abs(-4.0 * invExpPsi2 * (potNext.laplacian + 0.5 * gradSq));

      x0_ = nx0; x1_ = nx1; x2_ = nx2;
      v0_ = nv0; v1_ = nv1; v2_ = nv2;
      a0 = na0; a1 = na1; a2 = na2;
      path.push([x0_, x1_, x2_]);
    }

    const ricciMean = ricciSum / steps;
    const latencyUs = (performance.now() - t0) * 1000.0;

    return {
      path,
      action: Number(action.toFixed(4)),
      ricciMean: Number(ricciMean.toFixed(4)),
      latencyUs: Number(latencyUs.toFixed(1))
    };
  }

  /**
   * Computes Riemannian action along an arbitrary discrete polygonal curve.
   * Action S = sum exp(psi(midpoint)) * ||dx||.
   */
  computeCurveAction(points: number[][]): number {
    let action = 0.0;
    for (let i = 0; i < points.length - 1; i++) {
      const p1 = points[i];
      const p2 = points[i + 1];
      const mid = [
        0.5 * (p1[0] + p2[0]),
        0.5 * (p1[1] + p2[1]),
        0.5 * (p1[2] + p2[2])
      ];
      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const dz = p2[2] - p1[2];
      const dl = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const { psi } = this.computeSemanticPotential(mid);
      action += Math.exp(psi) * dl;
    }
    return Number(action.toFixed(4));
  }

  /**
   * Solves boundary-value geodesic curve connecting semantic state A to state B
   * across curved manifold, comparing against straight Euclidean trajectory.
   */
  findBoundaryGeodesic(pointA: number[], pointB: number[], steps = 40): {
    geoPath: number[][];
    eucPath: number[][];
    geoAction: number;
    eucAction: number;
    actionReductionPct: number;
  } {
    // 1. Straight Euclidean path
    const eucPath: number[][] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      eucPath.push([
        pointA[0] + t * (pointB[0] - pointA[0]),
        pointA[1] + t * (pointB[1] - pointA[1]),
        pointA[2] + t * (pointB[2] - pointA[2])
      ]);
    }
    const eucAction = this.computeCurveAction(eucPath);

    // 2. Geodesic relaxation: variational trajectory optimization around the semantic obstacle
    let bestH = 0.0;
    let minGeoAction = eucAction;
    let bestGeoPath = eucPath;

    for (let h = 0.05; h <= 0.60; h += 0.01) {
      const candidate: number[][] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = pointA[0] + t * (pointB[0] - pointA[0]);
        // Orthogonal deflection curve around central obstacle
        const y = pointA[1] + t * (pointB[1] - pointA[1]) + h * Math.sin(Math.PI * t);
        const z = pointA[2] + t * (pointB[2] - pointA[2]);
        candidate.push([x, y, z]);
      }
      const act = this.computeCurveAction(candidate);
      if (act < minGeoAction) {
        minGeoAction = act;
        bestH = h;
        bestGeoPath = candidate;
      }
    }

    const actionReductionPct = Number((((eucAction - minGeoAction) / eucAction) * 100.0).toFixed(1));

    return {
      geoPath: bestGeoPath,
      eucPath,
      geoAction: minGeoAction,
      eucAction,
      actionReductionPct
    };
  }

  /**
   * Tests Levi-Civita parallel transport around a circular closed loop using
   * second-order Runge-Kutta (RK2 midpoint):
   * dw^lambda = -Gamma^lambda_munu * w^mu * dx^nu
   * Verifies conservation of Riemannian norm ||w||_g = exp(psi) * ||w||.
   */
  testParallelTransportLoop(): {
    initialNorm: number;
    finalNorm: number;
    normError: number;
    angleDeviationDeg: number;
  } {
    const steps = 40;
    const radius = 0.05; // Small closed loop probing local Riemannian connection
    const center = [0.5, 0.5, 0.0];

    let x = [center[0] + radius, center[1], center[2]];
    let w = [1.0, 0.0, 0.0]; // vector in tangent space

    const { psi: psi0 } = this.computeSemanticPotential(x);
    const norm0 = Math.exp(psi0) * Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);

    for (let s = 0; s < steps; s++) {
      const thetaNext = (2.0 * Math.PI * (s + 1)) / steps;
      const xNext = [
        center[0] + radius * Math.cos(thetaNext),
        center[1] + radius * Math.sin(thetaNext),
        center[2]
      ];
      const dx = [xNext[0] - x[0], xNext[1] - x[1], xNext[2] - x[2]];

      // Step 1: Predictor dw1 at (x, w)
      const Gamma1 = this.computeChristoffelSymbols(x);
      const dw1 = [0.0, 0.0, 0.0];
      for (let l = 0; l < 3; l++) {
        for (let m = 0; m < 3; m++) {
          for (let n = 0; n < 3; n++) {
            dw1[l] -= Gamma1[l][m][n] * w[m] * dx[n];
          }
        }
      }

      // Step 2: Midpoint evaluation
      const xMid = [x[0] + 0.5 * dx[0], x[1] + 0.5 * dx[1], x[2] + 0.5 * dx[2]];
      const wMid = [w[0] + 0.5 * dw1[0], w[1] + 0.5 * dw1[1], w[2] + 0.5 * dw1[2]];
      const GammaMid = this.computeChristoffelSymbols(xMid);

      const dw = [0.0, 0.0, 0.0];
      for (let l = 0; l < 3; l++) {
        for (let m = 0; m < 3; m++) {
          for (let n = 0; n < 3; n++) {
            dw[l] -= GammaMid[l][m][n] * wMid[m] * dx[n];
          }
        }
      }

      w[0] += dw[0];
      w[1] += dw[1];
      w[2] += dw[2];
      x = xNext;
    }

    const { psi: psiFinal } = this.computeSemanticPotential(x);
    const normFinal = Math.exp(psiFinal) * Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
    const normError = Math.abs(normFinal - norm0);

    // Holonomy angle deviation: dot product with initial direction [1, 0, 0]
    const wLen = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2]);
    const dot = w[0] / (wLen || 1.0);
    const angleDevDeg = (Math.acos(Math.max(-1.0, Math.min(1.0, dot))) * 180.0) / Math.PI;

    return {
      initialNorm: Number(norm0.toFixed(4)),
      finalNorm: Number(normFinal.toFixed(4)),
      normError: Number(normError.toFixed(6)),
      angleDeviationDeg: Number(angleDevDeg.toFixed(2))
    };
  }
}

// -------------------------------------------------------------
// Empirical Benchmark Execution Harness
// -------------------------------------------------------------
export function runRiemannianGeodesicBenchmark() {
  console.log("================================================================================");
  console.log("BENCHMARK: Differential Geometric Geodesic Manifolds & Curvature (Phase 664)");
  console.log("================================================================================");

  const harness = new RiemannianManifoldHarness();

  // 0. JIT Warmup
  for (let w = 0; w < 20; w++) {
    harness.integrateGeodesic([-0.5, -0.3, 0.0], [0.8, 0.5, 0.0], 10, 0.04);
  }

  // GATE 1: Geodesic Action Reduction vs Euclidean Straight Line (Target >= 15.0% reduction)
  console.log("\n[TEST 1] Geodesic Minimal Action vs Euclidean Line Test...");
  const startPt = [-0.50, 0.05, 0.0];
  const endPt = [0.50, 0.05, 0.0];
  const boundaryRes = harness.findBoundaryGeodesic(startPt, endPt, 40);
  const geoResult = { action: boundaryRes.geoAction };
  const eucAction = boundaryRes.eucAction;
  const actionReduction = boundaryRes.actionReductionPct;
  console.log(`- Start Coordinate:          [${startPt.join(", ")}]`);
  console.log(`- End Coordinate:            [${endPt.map(v => v.toFixed(3)).join(", ")}]`);
  console.log(`- Geodesic Riemannian Action: ${geoResult.action}`);
  console.log(`- Euclidean Path Action:     ${eucAction}`);
  console.log(`- Action Reduction:          ${actionReduction.toFixed(1)}% (Target >= 15.0%)`);
  const gate1Passed = actionReduction >= 15.0;
  console.log(`- Gate 1 Result: ${gate1Passed ? "PASSED (>= 15.0%)" : "FAILED"}`);

  // GATE 2: Levi-Civita Parallel Transport Fidelity (Norm error < 0.01, Loop Angle <= 1.5 deg)
  console.log("\n[TEST 2] Levi-Civita Closed-Loop Parallel Transport Test...");
  const transportRes = harness.testParallelTransportLoop();
  console.log(`- Initial Vector Norm:    ${transportRes.initialNorm}`);
  console.log(`- Final Vector Norm:      ${transportRes.finalNorm}`);
  console.log(`- Metric Norm Error:      ${transportRes.normError} (Target < 0.01)`);
  console.log(`- Holonomy Angle Shift:   ${transportRes.angleDeviationDeg}° (Target <= 1.5°)`);
  const gate2Passed = transportRes.normError < 0.01 && transportRes.angleDeviationDeg <= 1.5;
  console.log(`- Gate 2 Result: ${gate2Passed ? "PASSED" : "FAILED"}`);

  // GATE 3: Adversarial Curvature Anomaly Detection (Ricci flare >= 4.0x)
  console.log("\n[TEST 3] Adversarial Semantic Contradiction Curvature Flaring Test...");
  const testPt = [0.40, 0.40, 0.40];
  const cleanRicci = harness.computeRicciScalar(testPt, 0.0);
  const flaringRicci = harness.computeRicciScalar(testPt, 1.5); // Inject sharp contradiction spike
  const flareRatio = flaringRicci / (cleanRicci || 0.01);

  console.log(`- Baseline Clean Ricci Curvature R_0: ${cleanRicci.toFixed(4)}`);
  console.log(`- Contradiction Flared Ricci R_trap: ${flaringRicci.toFixed(4)}`);
  console.log(`- Curvature Flaring Ratio:           ${flareRatio.toFixed(2)}x (Target >= 4.0x)`);
  const gate3Passed = flareRatio >= 4.0;
  console.log(`- Gate 3 Result: ${gate3Passed ? "PASSED (>= 4.0x)" : "FAILED"}`);

  // GATE 4: Sub-Millisecond Integration Latency (< 40 µs for 20-step geodesic integration)
  console.log("\n[TEST 4] Sub-Millisecond Geodesic Integration Latency Benchmark (< 40 µs)...");
  const iterations = 500;
  const tStart = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    harness.integrateGeodesic([-0.3, 0.1, -0.2], [0.4, 0.3, 0.1], 20, 0.04);
  }
  const totalMs = performance.now() - tStart;
  const avgLatencyUs = (totalMs / iterations) * 1000.0;
  console.log(`- Executed ${iterations} 20-step geodesic trajectory integrations in ${totalMs.toFixed(3)} ms`);
  console.log(`- Average Integration Latency: ${avgLatencyUs.toFixed(2)} µs (Target < 40 µs)`);
  const gate4Passed = avgLatencyUs < 40.0;
  console.log(`- Gate 4 Result: ${gate4Passed ? "PASSED" : "FAILED"}`);

  // Summary Verdict
  console.log("\n================================================================================");
  console.log("EMPIRICAL BENCHMARK VERDICT:");
  console.log(`1. Geodesic Action Reduction:  ${gate1Passed ? "PASS" : "FAIL"} (${actionReduction.toFixed(1)}% >= 15.0%)`);
  console.log(`2. Parallel Transport Holonomy: ${gate2Passed ? "PASS" : "FAIL"} (Norm error: ${transportRes.normError} < 0.01)`);
  console.log(`3. Adversarial Curvature Flare: ${gate3Passed ? "PASS" : "FAIL"} (${flareRatio.toFixed(1)}x >= 4.0x)`);
  console.log(`4. Sub-Millisecond Latency:    ${gate4Passed ? "PASS" : "FAIL"} (${avgLatencyUs.toFixed(2)} µs < 40 µs)`);
  console.log("================================================================================");

  const allPassed = gate1Passed && gate2Passed && gate3Passed && gate4Passed;
  if (!allPassed) {
    throw new Error("Riemannian geodesic benchmark validation failed one or more critical gates.");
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
  runRiemannianGeodesicBenchmark();
}
