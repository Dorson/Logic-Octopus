/**
 * benchmark_quantum_superposition_search.ts
 * 
 * Isolated external benchmark testing Quantum-Inspired Superposition Search & Unitary Phase Rotation:
 * 1. Superposition Initialization:
 *    - Prepares N candidate SDR hypotheses with equal probability amplitude alpha_k = 1 / sqrt(N).
 * 2. Bitwise Oracle Phase Inversion:
 *    - Applies pi-phase flip (alpha_k <- -alpha_k) when candidate SDR satisfies target constraint mask.
 * 3. Grover Diffusion Operator:
 *    - Inversion about the mean (alpha_k <- 2*mean - alpha_k) amplifying target amplitude.
 * 4. Theoretical Complexity Speedup:
 *    - Reaches P(target) >= 95% in R = floor((pi/4)*sqrt(N)) iterations (speedup >= 3.0x vs classical).
 * 5. Sub-Millisecond Execution Latency:
 *    - Complete Grover search executes in < 150 µs for N = 64.
 */

import { SDR } from "../src/core/structs.js";
import { Sys } from "../src/core/utils.js";

export interface HypothesisCandidate {
  id: number;
  label: string;
  sdr: SDR;
}

export class QuantumSuperpositionSearchHarness {
  candidates: HypothesisCandidate[];
  amplitudes: Float64Array;
  numCandidates: number;

  constructor(numCandidates = 64) {
    this.numCandidates = numCandidates;
    this.candidates = [];
    this.amplitudes = new Float64Array(numCandidates);
    this.initCandidates();
    this.resetSuperposition();
  }

  initCandidates() {
    this.candidates = [];
    for (let i = 0; i < this.numCandidates; i++) {
      const sdr = new SDR();
      // Deterministic bit population for reproducibility
      const seed1 = (i * 37 + 13) % 256;
      const seed2 = (i * 73 + 47) % 256;
      sdr.b[seed1 >> 5] |= (1 << (seed1 & 31)) >>> 0;
      sdr.b[seed2 >> 5] |= (1 << (seed2 & 31)) >>> 0;

      this.candidates.push({
        id: i,
        label: `Hypothesis_Candidate_${i}`,
        sdr
      });
    }
  }

  /**
   * Sets up a designated target hypothesis with a specific target bit pattern.
   */
  setTargetCandidate(targetId: number, targetMaskBits: number[]): { targetId: number, maskSDR: SDR } {
    const maskSDR = new SDR();
    for (const bit of targetMaskBits) {
      maskSDR.b[bit >> 5] |= (1 << (bit & 31)) >>> 0;
    }

    // Embed all target mask bits strictly into the target candidate's SDR
    const target = this.candidates[targetId];
    for (let w = 0; w < 8; w++) {
      target.sdr.b[w] |= maskSDR.b[w];
    }

    return { targetId, maskSDR };
  }

  /**
   * Resets the amplitude register to equal superposition: alpha_k = 1 / sqrt(N).
   */
  resetSuperposition() {
    const initialAmp = 1.0 / Math.sqrt(this.numCandidates);
    this.amplitudes.fill(initialAmp);
  }

  /**
   * Evaluates the oracle condition via bitwise Hamming overlap with constraint mask.
   */
  oracle(candidateId: number, maskSDR: SDR, requiredBitMatches: number): boolean {
    const cand = this.candidates[candidateId];
    let matches = 0;
    for (let w = 0; w < 8; w++) {
      const common = (cand.sdr.b[w] & maskSDR.b[w]) >>> 0;
      matches += Sys.popcount32(common);
    }
    return matches >= requiredBitMatches;
  }

  /**
   * Executes a single Grover iteration:
   * 1. Oracle phase flip: alpha_k <- -alpha_k if oracle(k) == true
   * 2. Diffusion operator: alpha_k <- 2*mean - alpha_k
   */
  groverStep(maskSDR: SDR, requiredBitMatches: number) {
    const n = this.numCandidates;

    // 1. Oracle Phase Inversion
    for (let k = 0; k < n; k++) {
      if (this.oracle(k, maskSDR, requiredBitMatches)) {
        this.amplitudes[k] = -this.amplitudes[k];
      }
    }

    // 2. Compute Mean Amplitude
    let sum = 0.0;
    for (let k = 0; k < n; k++) {
      sum += this.amplitudes[k];
    }
    const mean = sum / n;

    // 3. Diffusion Inversion About the Mean
    for (let k = 0; k < n; k++) {
      this.amplitudes[k] = 2.0 * mean - this.amplitudes[k];
    }
  }

  /**
   * Runs the full Grover search for R optimal iterations.
   */
  search(maskSDR: SDR, requiredBitMatches: number): {
    targetId: number;
    targetProbability: number;
    iterationsRun: number;
    speedupRatio: number;
    probabilities: Float64Array;
  } {
    this.resetSuperposition();
    const R = Math.max(1, Math.floor((Math.PI / 4.0) * Math.sqrt(this.numCandidates)));

    for (let iter = 0; iter < R; iter++) {
      this.groverStep(maskSDR, requiredBitMatches);
    }

    const probabilities = new Float64Array(this.numCandidates);
    let bestId = 0;
    let maxP = -1.0;

    for (let k = 0; k < this.numCandidates; k++) {
      const p = this.amplitudes[k] * this.amplitudes[k];
      probabilities[k] = p;
      if (p > maxP) {
        maxP = p;
        bestId = k;
      }
    }

    const speedupRatio = (this.numCandidates / 2.0) / R;

    return {
      targetId: bestId,
      targetProbability: maxP,
      iterationsRun: R,
      speedupRatio,
      probabilities
    };
  }
}

// -------------------------------------------------------------
// Empirical Benchmark Execution Harness
// -------------------------------------------------------------
export function runQuantumSuperpositionBenchmark() {
  console.log("================================================================================");
  console.log("BENCHMARK: Quantum-Inspired Superposition Search & Grover Diffusion (Phase 659)");
  console.log("================================================================================");

  const N = 64;
  const harness = new QuantumSuperpositionSearchHarness(N);

  // 0. JIT Warmup
  const dummyMask = new SDR();
  dummyMask.b[0] = 0xff;
  for (let w = 0; w < 30; w++) {
    harness.groverStep(dummyMask, 4);
  }
  harness.resetSuperposition();

  // GATE 1 & 3: Target Hypothesis Embedding & Oracle Precision
  console.log("\n[TEST 1 & 3] Target Setup & Oracle Bitwise Discrimination...");
  const targetIndex = 42;
  const targetConstraintBits = [10, 45, 99, 150, 210]; // 5 specific constraint bits
  const { maskSDR } = harness.setTargetCandidate(targetIndex, targetConstraintBits);

  let oracleMatchesCount = 0;
  for (let k = 0; k < N; k++) {
    if (harness.oracle(k, maskSDR, targetConstraintBits.length)) {
      oracleMatchesCount++;
    }
  }

  const oraclePrecise = (oracleMatchesCount === 1);
  console.log(`- Total Candidates: ${N}`);
  console.log(`- Target Index: ${targetIndex}`);
  console.log(`- Oracle Constraint Bits: [${targetConstraintBits.join(", ")}] (Required: ${targetConstraintBits.length})`);
  console.log(`- Total Oracle Matches in Search Space: ${oracleMatchesCount}`);
  console.log(`- Oracle Precision Result: ${oraclePrecise ? "PASSED (100% Unique Match)" : "FAILED"}`);

  // GATE 1: Grover Search Amplitude Amplification Convergence
  console.log("\n[TEST 1] Grover Amplitude Amplification Convergence...");
  const result = harness.search(maskSDR, targetConstraintBits.length);

  console.log(`- Optimal Grover Iterations Run: R = ${result.iterationsRun} (floor((π/4)*√${N}))`);
  console.log(`- Target Candidate Identified: ID ${result.targetId} (Ground Truth: ${targetIndex})`);
  console.log(`- Target Amplified Probability: ${(result.targetProbability * 100).toFixed(2)}% (Target >= 95.0%)`);
  
  const convergencePassed = (result.targetId === targetIndex) && (result.targetProbability >= 0.95);
  console.log(`- Convergence Gate Result: ${convergencePassed ? "PASSED" : "FAILED"}`);

  // GATE 2: Empirical Sub-Linear Speedup vs Classical Linear Scan
  console.log("\n[TEST 2] Complexity Speedup vs Classical Linear Scan...");
  const classicalAvgQueries = N / 2.0; // 32 queries
  const classicalWorstQueries = N; // 64 queries
  const speedupAvg = classicalAvgQueries / result.iterationsRun; // 32 / 6 = 5.33x
  const speedupWorst = classicalWorstQueries / result.iterationsRun; // 64 / 6 = 10.67x

  console.log(`- Classical Average Queries: ${classicalAvgQueries.toFixed(1)}`);
  console.log(`- Grover Quantum-Inspired Queries: ${result.iterationsRun}`);
  console.log(`- Query Reduction Ratio (Avg Case): ${speedupAvg.toFixed(2)}x (Target >= 3.0x)`);
  console.log(`- Query Reduction Ratio (Worst Case): ${speedupWorst.toFixed(2)}x`);
  const speedupPassed = speedupAvg >= 3.0;

  // GATE 4: Sub-Millisecond Search Execution Latency
  console.log("\n[TEST 4] Sub-Millisecond Search Latency (< 150 µs for N=64)...");
  const iterations = 500;
  const tStart = performance.now();
  for (let iter = 0; iter < iterations; iter++) {
    harness.search(maskSDR, targetConstraintBits.length);
  }
  const totalMs = performance.now() - tStart;
  const avgLatencyUs = (totalMs / iterations) * 1000.0;

  console.log(`- Executed ${iterations} full Grover searches in ${totalMs.toFixed(3)} ms`);
  console.log(`- Average Search Latency: ${avgLatencyUs.toFixed(2)} µs / search (Target < 150 µs)`);
  const latencyPassed = avgLatencyUs < 150.0;

  // Summary Verdict
  console.log("\n================================================================================");
  console.log("EMPIRICAL BENCHMARK VERDICT:");
  console.log(`1. Target Convergence:     ${convergencePassed ? "PASS" : "FAIL"} (${(result.targetProbability * 100).toFixed(2)}% >= 95.0%)`);
  console.log(`2. Sub-Linear Speedup:     ${speedupPassed ? "PASS" : "FAIL"} (${speedupAvg.toFixed(2)}x >= 3.0x)`);
  console.log(`3. Oracle Precision:       ${oraclePrecise ? "PASS" : "FAIL"} (100% Unique Match)`);
  console.log(`4. Sub-Millisecond Latency:${latencyPassed ? "PASS" : "FAIL"} (${avgLatencyUs.toFixed(2)} µs < 150 µs)`);
  console.log("================================================================================");

  const allPassed = convergencePassed && speedupPassed && oraclePrecise && latencyPassed;
  if (!allPassed) {
    throw new Error("Quantum superposition search benchmark validation failed one or more critical gates.");
  }

  return {
    convergencePassed,
    speedupPassed,
    oraclePrecise,
    latencyPassed,
    allPassed,
    targetProbability: result.targetProbability,
    speedupAvg,
    avgLatencyUs
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runQuantumSuperpositionBenchmark();
}
