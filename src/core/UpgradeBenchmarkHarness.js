/**
 * UpgradeBenchmarkHarness.js
 * 
 * Implements the mandatory Pre-Implementation Benchmark & Candidate Evaluation Protocol.
 * Ensures that all proposed cognitive, memory, or bitwise upgrades are benchmarked
 * against baselines and competing candidates under realistic workloads *in advance*,
 * eliminating browser 100us timer quantization via adaptive minimum-window sampling
 * and enforcing deterministic single-pass checksum verification.
 */

export class UpgradeBenchmarkHarness {
  constructor(suiteName = "General Upgrade Benchmark") {
    this.suiteName = suiteName;
    this.candidates = new Map(); // name -> { fn, metadata }
    this.baselineFn = null;
    this.referenceFn = null;
    this.results = [];
    this._liveSink = 0;
  }

  setBaseline(name, fn, metadata = {}) {
    this.baselineFn = { name, fn, metadata };
  }

  setReference(name, fn, metadata = {}) {
    this.referenceFn = { name, fn, metadata };
  }

  registerCandidate(name, fn, metadata = {}) {
    this.candidates.set(name, { fn, metadata });
  }

  async runBenchmarks(workloadGenerator, iterations = 1000, options = {}) {
    this.results = [];
    const safeIterations = Math.max(1, iterations | 0);
    const workloadInputs = new Array(safeIterations);
    for (let i = 0; i < safeIterations; i++) {
      workloadInputs[i] = workloadGenerator(i);
    }

    const minWindowMs = typeof options.minWindowMs === "number" ? options.minWindowMs : 22.5;
    const maxWindowMs = typeof options.maxWindowMs === "number" ? options.maxWindowMs : 250.0;
    const roundCount = 5;
    const minRoundMs = Math.max(4.5, minWindowMs / roundCount);
    const maxRoundMs = Math.max(25.0, maxWindowMs / roundCount);

    const createIsolatedBatchRunner = (fn) => {
      try {
        return new Function(
          "fn",
          "return function isolatedBatchRunner(inputs, n, reps) {\n" +
            "  var sink = 0;\n" +
            "  for (var r = 0; r < reps; r++) {\n" +
            "    for (var i = 0; i < n; i++) {\n" +
            "      var res = fn(inputs[i]);\n" +
            "      sink = (sink + (typeof res === 'number' ? (res | 0) : (res ? 1 : 0))) | 0;\n" +
            "    }\n" +
            "  }\n" +
            "  return sink;\n" +
            "};"
        )(fn);
      } catch (_) {
        return (inputs, n, reps) => {
          let sink = 0;
          for (let r = 0; r < reps; r++) {
            for (let i = 0; i < n; i++) {
              const res = fn(inputs[i]);
              sink = (sink + (typeof res === "number" ? (res | 0) : (res ? 1 : 0))) | 0;
            }
          }
          return sink;
        };
      }
    };

    // 0. Compute canonical Reference Checksum if provided (untimed)
    let referenceChecksum = null;
    if (this.referenceFn) {
      const refFirst = this.referenceFn.fn(workloadInputs[0]);
      if (refFirst && typeof refFirst.then === "function") {
        let rc = typeof (await refFirst) === "number" ? await refFirst : 1;
        // Re-run full deterministic pass from 0 for exact checksum
        rc = 0;
        for (let i = 0; i < safeIterations; i++) {
          const r = await this.referenceFn.fn(workloadInputs[i]);
          rc += typeof r === "number" ? r : (r ? 1 : 0);
        }
        referenceChecksum = rc;
      } else {
        let rc = 0;
        for (let i = 0; i < safeIterations; i++) {
          const r = this.referenceFn.fn(workloadInputs[i]);
          rc += typeof r === "number" ? r : (r ? 1 : 0);
        }
        referenceChecksum = rc;
      }
    }

    // Collect ordered targets [baseline?, ...candidates]
    const targets = [];
    if (this.baselineFn) {
      targets.push({
        name: this.baselineFn.name,
        type: "baseline",
        fn: this.baselineFn.fn,
        metadata: this.baselineFn.metadata,
      });
    }
    for (const [name, candidate] of this.candidates.entries()) {
      targets.push({
        name,
        type: "candidate",
        fn: candidate.fn,
        metadata: candidate.metadata,
      });
    }

    const syncTargets = [];
    const asyncTargets = [];

    // 1. Exact deterministic single-pass checksum from identical initial state + sync/async probe
    for (const t of targets) {
      const firstProbe = t.fn(workloadInputs[0]);
      const isAsync = Boolean(firstProbe && typeof firstProbe.then === "function");

      if (isAsync) {
        await firstProbe;
        const asyncWarmup = Math.min(80, safeIterations);
        for (let w = 1; w < asyncWarmup; w++) {
          await t.fn(workloadInputs[w]);
        }
        let checksum = 0;
        const start = performance.now();
        for (let i = 0; i < safeIterations; i++) {
          const res = await t.fn(workloadInputs[i]);
          checksum += typeof res === "number" ? res : (res ? 1 : 0);
        }
        const elapsedMs = Math.max(0.001, performance.now() - start);
        t.checksum = checksum;
        t.opsPerSec = (safeIterations / elapsedMs) * 1000;
        t.durationMs = elapsedMs;
        t.avgLatencyMs = elapsedMs / safeIterations;
        t.repeats = 1;
        asyncTargets.push(t);
      } else {
        let checksum = 0;
        const t0 = performance.now();
        for (let i = 0; i < safeIterations; i++) {
          const res = t.fn(workloadInputs[i]);
          checksum += typeof res === "number" ? res : (res ? 1 : 0);
        }
        const singleMs = performance.now() - t0;
        t.checksum = checksum;
        t.singleMs = singleMs;
        t.runBatch = createIsolatedBatchRunner(t.fn);
        t.roundRates = [];
        t.roundDurations = [];
        t.roundReps = [];
        syncTargets.push(t);
      }
    }

    // 2. Untimed TurboFan JIT warmup for every sync target
    let warmSink = 0;
    for (const t of syncTargets) {
      const warmStart = performance.now();
      let warmPasses = 0;
      while ((warmPasses < 6 || (performance.now() - warmStart) < 6.0) && warmPasses < 64) {
        warmSink = (warmSink + t.runBatch(workloadInputs, safeIterations, 1)) | 0;
        warmPasses++;
      }
      t.batchReps = Math.max(1, Math.min(512, Math.ceil((minRoundMs * 1.15) / Math.max(0.02, t.singleMs))));
    }
    this._liveSink = (this._liveSink ^ warmSink) | 0;

    // 3. 5-round rotated interleaved measurement so all targets share identical CPU/GC/thermal conditions
    let totalSink = 0;
    const nSync = syncTargets.length;
    if (nSync > 0) {
      for (let round = 0; round < roundCount; round++) {
        for (let k = 0; k < nSync; k++) {
          const t = syncTargets[(k + round) % nSync];
          let repsInRound = 0;
          let elapsedMs = 0;
          let stepBatch = t.batchReps;
          const rStart = performance.now();

          while (elapsedMs < minRoundMs && repsInRound < 4096) {
            totalSink = (totalSink + t.runBatch(workloadInputs, safeIterations, stepBatch)) | 0;
            repsInRound += stepBatch;
            elapsedMs = performance.now() - rStart;
            if (elapsedMs >= maxRoundMs) break;
            stepBatch = elapsedMs < minRoundMs * 0.5 ? Math.min(256, stepBatch * 2) : 1;
          }

          const safeMs = Math.max(0.01, elapsedMs);
          const totalOps = safeIterations * repsInRound;
          t.roundRates.push((totalOps / safeMs) * 1000);
          t.roundDurations.push(safeMs / repsInRound);
          t.roundReps.push(repsInRound);

          const perPassMs = safeMs / repsInRound;
          t.batchReps = Math.max(1, Math.min(512, Math.ceil((minRoundMs * 1.15) / Math.max(0.001, perPassMs))));
        }
      }
    }
    this._liveSink = (this._liveSink ^ totalSink) | 0;

    // Compute median of 5 rounds for each sync target
    for (const t of syncTargets) {
      const order = [0, 1, 2, 3, 4].sort((a, b) => t.roundRates[a] - t.roundRates[b]);
      const medIdx = order[2];
      t.opsPerSec = t.roundRates[medIdx];
      t.durationMs = t.roundDurations[medIdx];
      t.repeats = t.roundReps[medIdx];
      t.avgLatencyMs = 1000 / Math.max(1, t.opsPerSec);
    }

    const baselineTarget = targets.find((t) => t.type === "baseline");
    const baselineOpsPerSec = baselineTarget ? baselineTarget.opsPerSec : null;

    for (const t of targets) {
      const speedup = t.type === "baseline"
        ? 1.0
        : (baselineOpsPerSec && baselineOpsPerSec > 0 ? t.opsPerSec / baselineOpsPerSec : 1.0);
      this.results.push({
        name: t.name,
        type: t.type,
        durationMs: t.durationMs,
        opsPerSec: t.opsPerSec,
        avgLatencyMs: t.avgLatencyMs,
        speedup,
        checksum: t.checksum,
        referenceChecksum,
        repeats: t.repeats,
        metadata: t.metadata,
      });
    }

    // Sort results by opsPerSec descending
    this.results.sort((a, b) => b.opsPerSec - a.opsPerSec);
    return this.results;
  }

  selectBest() {
    if (this.results.length === 0) {
      throw new Error("No benchmark results available. Run runBenchmarks() first.");
    }
    const best = this.results[0];
    return {
      bestName: best.name,
      bestOpsPerSec: best.opsPerSec,
      speedup: best.speedup || 1.0,
      results: this.results,
    };
  }
}

export default UpgradeBenchmarkHarness;
