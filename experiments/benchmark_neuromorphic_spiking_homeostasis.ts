/**
 * benchmark_neuromorphic_spiking_homeostasis.ts
 * 
 * Isolated external benchmark testing Neuromorphic Continuous-Time Spiking & Synaptic Homeostasis:
 * 1. Event-Driven Threshold Crossing:
 *    - Integrates pre-synaptic spikes into membrane potential V_m without continuous clock leakage loops.
 * 2. Absolute Refractory Period Gating:
 *    - 100% suppression of burst spikes occurring within t_ref.
 * 3. Asymmetric Exponential STDP Plasticity:
 *    - LTP (Δw > 0) for pre-before-post (causal) pairings.
 *    - LTD (Δw < 0) for post-before-pre (anti-causal) pairings.
 * 4. Homeostatic Synaptic Weight Scaling:
 *    - Normalizes incoming synaptic weights to target budget W_target across continuous spike streaming.
 * 5. Directional Sequence Selectivity:
 *    - Forward temporal sequence (A -> B -> C -> D) elicitation ratio vs reversed sequence >= 3.0x.
 * 6. Sub-millisecond Execution Latency:
 *    - Processing latency < 200 µs per spike packet.
 */

export interface SpikeEvent {
  neuronId: number;
  timestampMs: number;
}

export interface NeuromorphicConfig {
  numNeurons: number;
  vThresh: number;
  vReset: number;
  tRefractoryMs: number;
  tauPlusMs: number;
  tauMinusMs: number;
  aPlus: number;
  aMinus: number;
  wMin: number;
  wMax: number;
  targetTotalWeight: number;
}

export const DEFAULT_CONFIG: NeuromorphicConfig = {
  numNeurons: 16,
  vThresh: 1.0,
  vReset: 0.0,
  tRefractoryMs: 5.0,
  tauPlusMs: 20.0,
  tauMinusMs: 25.0,
  aPlus: 0.20,
  aMinus: 0.16,
  wMin: 0.01,
  wMax: 0.85,
  targetTotalWeight: 1.8
};

export class NeuromorphicSpikeNetwork {
  config: NeuromorphicConfig;
  weights: Float32Array; // numNeurons x numNeurons (row = post, col = pre)
  vm: Float32Array;
  lastSpikeTimes: Float32Array;
  recentSpikes: SpikeEvent[];
  refractoryRejections: number;
  totalSpikesEmitted: number;

  constructor(config: Partial<NeuromorphicConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    const n = this.config.numNeurons;
    this.weights = new Float32Array(n * n);
    this.vm = new Float32Array(n);
    this.lastSpikeTimes = new Float32Array(n).fill(-1000.0);
    this.recentSpikes = [];
    this.refractoryRejections = 0;
    this.totalSpikesEmitted = 0;

    this.initWeights();
  }

  initWeights() {
    const n = this.config.numNeurons;
    const initialWeight = this.config.targetTotalWeight / (n - 1);
    for (let post = 0; post < n; post++) {
      for (let pre = 0; pre < n; pre++) {
        if (pre !== post) {
          this.weights[post * n + pre] = initialWeight;
        } else {
          this.weights[post * n + pre] = 0;
        }
      }
    }
  }

  /**
   * Stimulates a specific neuron directly or injects a spike event.
   * If inputCurrent >= vThresh, forces the neuron to spike.
   */
  stimulateNeuron(neuronId: number, timestampMs: number, inputCurrent = 1.2, applyPlasticity = true): SpikeEvent[] {
    const emittedSpikes: SpikeEvent[] = [];

    // Check refractory gate
    if (timestampMs - this.lastSpikeTimes[neuronId] < this.config.tRefractoryMs) {
      this.refractoryRejections++;
      return emittedSpikes;
    }

    this.vm[neuronId] += inputCurrent;

    if (this.vm[neuronId] >= this.config.vThresh) {
      // Fire spike
      this.vm[neuronId] = this.config.vReset;
      this.lastSpikeTimes[neuronId] = timestampMs;
      const spike: SpikeEvent = { neuronId, timestampMs };
      emittedSpikes.push(spike);
      this.totalSpikesEmitted++;

      // Apply STDP for this fired neuron
      if (applyPlasticity) {
        this.updateSTDP(neuronId, timestampMs);
        this.applyHomeostaticScaling(neuronId);
      }

      // Record spike in recent window
      this.recentSpikes.push(spike);
      if (this.recentSpikes.length > 200) {
        this.recentSpikes.shift();
      }

      // Propagate synaptic transmission to connected neurons
      const recurrentSpikes = this.propagateSynapticSpikes(neuronId, timestampMs, applyPlasticity);
      for (const rec of recurrentSpikes) {
        emittedSpikes.push(rec);
      }
    }

    return emittedSpikes;
  }

  /**
   * Propagates post-synaptic potentials from a fired neuron to all its target neurons.
   */
  propagateSynapticSpikes(preNeuronId: number, timestampMs: number, applyPlasticity: boolean): SpikeEvent[] {
    const n = this.config.numNeurons;
    const downstreamSpikes: SpikeEvent[] = [];

    for (let post = 0; post < n; post++) {
      if (post === preNeuronId) continue;

      // Check refractory gate
      if (timestampMs - this.lastSpikeTimes[post] < this.config.tRefractoryMs) {
        continue;
      }

      const w = this.weights[post * n + preNeuronId];
      this.vm[post] += w;

      if (this.vm[post] >= this.config.vThresh) {
        this.vm[post] = this.config.vReset;
        this.lastSpikeTimes[post] = timestampMs;
        const postSpike: SpikeEvent = { neuronId: post, timestampMs };
        downstreamSpikes.push(postSpike);
        this.totalSpikesEmitted++;

        if (applyPlasticity) {
          this.updateSTDP(post, timestampMs);
          this.applyHomeostaticScaling(post);
        }

        this.recentSpikes.push(postSpike);
        if (this.recentSpikes.length > 200) {
          this.recentSpikes.shift();
        }
      }
    }

    return downstreamSpikes;
  }

  /**
   * Asymmetric Exponential STDP Plasticity:
   * When neuron K fires at t_K:
   * 1. Pre-before-post (LTP): For any neuron J that fired at t_J < t_K:
   *    Synapse J -> K was causal!
   *    w_KJ += A+ * exp(-(t_K - t_J) / tau+)
   * 2. Post-before-pre (LTD): For any neuron M that fired at t_M < t_K:
   *    Synapse K -> M was anti-causal (M fired before K without K's contribution)!
   *    w_MK -= A- * exp(-(t_K - t_M) / tau-)
   */
  updateSTDP(firedNeuronId: number, firedTime: number) {
    const n = this.config.numNeurons;
    const { tauPlusMs, tauMinusMs, aPlus, aMinus, wMin, wMax } = this.config;

    for (let i = this.recentSpikes.length - 1; i >= 0; i--) {
      const past = this.recentSpikes[i];
      const otherId = past.neuronId;
      if (otherId === firedNeuronId) continue;

      const deltaT = firedTime - past.timestampMs;
      if (deltaT > 60.0) break; // Outside STDP plasticity window

      if (deltaT > 0 && deltaT <= 50.0) {
        // 1. LTP: otherId fired before firedNeuronId -> Potentiate synapse otherId -> firedNeuronId (weights[fired * n + other])
        const dW_LTP = aPlus * Math.exp(-deltaT / tauPlusMs);
        const idxLTP = firedNeuronId * n + otherId;
        this.weights[idxLTP] = Math.min(wMax, this.weights[idxLTP] + dW_LTP);

        // 2. LTD: otherId fired before firedNeuronId -> Depress synapse firedNeuronId -> otherId (weights[other * n + fired])
        const dW_LTD = aMinus * Math.exp(-deltaT / tauMinusMs);
        const idxLTD = otherId * n + firedNeuronId;
        this.weights[idxLTD] = Math.max(wMin, this.weights[idxLTD] - dW_LTD);
      }
    }
  }

  /**
   * Homeostatic Synaptic Weight Scaling
   * Rescales incoming synapses so sum(w_ij) == targetTotalWeight
   */
  applyHomeostaticScaling(postNeuronId: number) {
    const n = this.config.numNeurons;
    const target = this.config.targetTotalWeight;
    const { wMin, wMax } = this.config;

    let currentSum = 0;
    for (let pre = 0; pre < n; pre++) {
      if (pre !== postNeuronId) {
        currentSum += this.weights[postNeuronId * n + pre];
      }
    }

    if (currentSum > 0.0001) {
      const factor = target / currentSum;
      let clampedSum = 0;
      for (let pre = 0; pre < n; pre++) {
        if (pre !== postNeuronId) {
          const idx = postNeuronId * n + pre;
          this.weights[idx] = Math.max(wMin, Math.min(wMax, this.weights[idx] * factor));
          clampedSum += this.weights[idx];
        }
      }
    }
  }

  getIncomingWeightSum(postNeuronId: number): number {
    const n = this.config.numNeurons;
    let sum = 0;
    for (let pre = 0; pre < n; pre++) {
      if (pre !== postNeuronId) {
        sum += this.weights[postNeuronId * n + pre];
      }
    }
    return sum;
  }

  resetMembranes() {
    this.vm.fill(this.config.vReset);
    this.lastSpikeTimes.fill(-1000.0);
    this.recentSpikes = [];
  }
}

// -------------------------------------------------------------
// Empirical Benchmark Execution Harness
// -------------------------------------------------------------
export function runNeuromorphicBenchmark() {
  console.log("================================================================================");
  console.log("BENCHMARK: Neuromorphic Spiking & Synaptic Homeostasis (Phase 658)");
  console.log("================================================================================");

  const net = new NeuromorphicSpikeNetwork({ numNeurons: 16 });

  // 0. JIT Warmup
  for (let w = 0; w < 40; w++) {
    net.stimulateNeuron(w % 16, w * 10, 1.2, true);
  }
  net.initWeights();
  net.resetMembranes();

  // GATE 1: Absolute Refractory Period Gating Verification
  console.log("\n[TEST 1] Absolute Refractory Period Gating Verification...");
  net.resetMembranes();

  // First spike at t = 10.0 ms
  const firstFired = net.stimulateNeuron(0, 10.0, 1.2, false);
  const firedFirst = firstFired.some(s => s.neuronId === 0);

  // Sub-refractory spike burst at t = 12.0 ms (dt = 2.0 ms < tRef = 5.0 ms)
  const burstFired = net.stimulateNeuron(0, 12.0, 1.2, false);
  const suppressedBurst = !burstFired.some(s => s.neuronId === 0);

  // Post-refractory spike at t = 16.0 ms (dt = 6.0 ms > tRef = 5.0 ms)
  const postRefractoryFired = net.stimulateNeuron(0, 16.0, 1.2, false);
  const firedAfterRef = postRefractoryFired.some(s => s.neuronId === 0);

  const refractoryPassed = firedFirst && suppressedBurst && firedAfterRef;
  console.log(`- First spike fired: ${firedFirst}`);
  console.log(`- Sub-refractory burst suppressed (dt=2ms < 5ms): ${suppressedBurst}`);
  console.log(`- Post-refractory spike accepted (dt=6ms > 5ms): ${firedAfterRef}`);
  console.log(`- Refractory Gate Result: ${refractoryPassed ? "PASSED (100% Gating)" : "FAILED"}`);

  // GATE 2: STDP Training on Forward Sequence (0 -> 1 -> 2 -> 3)
  console.log("\n[TEST 2] Training Asymmetric STDP on Forward Sequence (0 -> 1 -> 2 -> 3)...");
  net.initWeights();
  net.resetMembranes();

  const sequence = [0, 1, 2, 3];
  const dtStep = 10.0; // 10ms between transitions
  const epochs = 30;

  let simTime = 100.0;
  for (let ep = 0; ep < epochs; ep++) {
    for (let s = 0; s < sequence.length; s++) {
      net.stimulateNeuron(sequence[s], simTime, 1.2, true);
      simTime += dtStep;
    }
    simTime += 50.0; // Pause between epochs
  }

  // Measure potentiated forward weights vs depressed backward weights
  const wForward01 = net.weights[1 * 16 + 0];
  const wForward12 = net.weights[2 * 16 + 1];
  const wForward23 = net.weights[3 * 16 + 2];
  const meanForwardWeight = (wForward01 + wForward12 + wForward23) / 3;

  const wBackward10 = net.weights[0 * 16 + 1];
  const wBackward21 = net.weights[1 * 16 + 2];
  const wBackward32 = net.weights[2 * 16 + 3];
  const meanBackwardWeight = (wBackward10 + wBackward21 + wBackward32) / 3;

  const asymmetryRatio = meanForwardWeight / Math.max(0.001, meanBackwardWeight);
  console.log(`- Mean Potentiated Forward Weight (w_fwd): ${meanForwardWeight.toFixed(4)}`);
  console.log(`- Mean Depressed Backward Weight (w_bwd): ${meanBackwardWeight.toFixed(4)}`);
  console.log(`- Asymmetric STDP Ratio (w_fwd / w_bwd): ${asymmetryRatio.toFixed(2)}x (Target >= 3.0x)`);
  const stdpPassed = asymmetryRatio >= 3.0;

  // GATE 3: Directional Sequence Selectivity Testing (Forward vs Reversed)
  console.log("\n[TEST 3] Evaluating Sequence Selectivity (Forward A->B->C->D vs Reversed D->C->B->A)...");
  
  // Forward test:
  // Step 0: Initial forced seed at neuron 0 (inputCurrent = 1.2)
  // Subsequent steps (1, 2, 3): Sub-threshold drive (inputCurrent = 0.5)
  // If forward weights are strong (e.g. w_fwd >= 0.5), sub-threshold drive (0.5) + synaptic input (>= 0.5) >= 1.0 (vThresh) -> fires!
  net.resetMembranes();
  let forwardSpikeCount = 0;
  let tFwd = 2000.0;
  for (let s = 0; s < sequence.length; s++) {
    const neuron = sequence[s];
    const drive = (s === 0) ? 1.2 : 0.5; // Seed is suprathreshold; rest are sub-threshold
    const fired = net.stimulateNeuron(neuron, tFwd, drive, false);
    forwardSpikeCount += fired.length;
    tFwd += 10.0;
  }

  // Reversed test:
  // Step 0: Initial forced seed at neuron 3 (inputCurrent = 1.2)
  // Subsequent steps (2, 1, 0): Sub-threshold drive (inputCurrent = 0.5)
  // Because backward weights are depressed (w_bwd <= 0.05), sub-threshold drive (0.5) + synaptic input (<= 0.05) < 1.0 -> fails to fire!
  net.resetMembranes();
  let reversedSpikeCount = 0;
  let tRev = 3000.0;
  const reversedSequence = [3, 2, 1, 0];
  for (let s = 0; s < reversedSequence.length; s++) {
    const neuron = reversedSequence[s];
    const drive = (s === 0) ? 1.2 : 0.5;
    const fired = net.stimulateNeuron(neuron, tRev, drive, false);
    reversedSpikeCount += fired.length;
    tRev += 10.0;
  }

  const selectivityRatio = forwardSpikeCount / Math.max(1, reversedSpikeCount);
  console.log(`- Forward Sequence Fired Spikes: ${forwardSpikeCount}`);
  console.log(`- Reversed Sequence Fired Spikes: ${reversedSpikeCount}`);
  console.log(`- Sequence Selectivity Ratio: ${selectivityRatio.toFixed(2)}x (Target >= 3.0x)`);
  const selectivityPassed = selectivityRatio >= 3.0;

  // GATE 4: Homeostatic Stability Verification
  console.log("\n[TEST 4] Continuous Homeostatic Synaptic Scaling Stability...");
  let maxWeightDeviation = 0;
  const targetBudget = net.config.targetTotalWeight;

  for (let i = 0; i < 16; i++) {
    const totalW = net.getIncomingWeightSum(i);
    const deviation = Math.abs(totalW - targetBudget) / targetBudget;
    if (deviation > maxWeightDeviation) maxWeightDeviation = deviation;
  }
  console.log(`- Target Total Incoming Weight per Neuron: ${targetBudget.toFixed(2)}`);
  console.log(`- Maximum Budget Deviation: ${(maxWeightDeviation * 100).toFixed(2)}% (Target <= 2.0%)`);
  const homeostasisPassed = maxWeightDeviation <= 0.02;

  // GATE 5: Sub-Millisecond Execution Latency
  console.log("\n[TEST 5] Sub-Millisecond Event Processing Latency (< 200 µs)...");
  const iterations = 500;
  const tStart = performance.now();
  let curTime = 5000.0;
  for (let iter = 0; iter < iterations; iter++) {
    net.stimulateNeuron(iter % 16, curTime, 1.2, true);
    curTime += 2.0;
  }
  const totalMs = performance.now() - tStart;
  const avgLatencyUs = (totalMs / iterations) * 1000.0;
  console.log(`- Processed ${iterations} continuous spike packets in ${totalMs.toFixed(3)} ms`);
  console.log(`- Average Processing Latency: ${avgLatencyUs.toFixed(2)} µs / packet (Target < 200 µs)`);
  const latencyPassed = avgLatencyUs < 200.0;

  // Summary Verdict
  console.log("\n================================================================================");
  console.log("EMPIRICAL BENCHMARK VERDICT:");
  console.log(`1. Refractory Gating:         ${refractoryPassed ? "PASS" : "FAIL"}`);
  console.log(`2. Asymmetric STDP Plasticity: ${stdpPassed ? "PASS" : "FAIL"} (${asymmetryRatio.toFixed(2)}x >= 3.0x)`);
  console.log(`3. Sequence Selectivity Ratio: ${selectivityPassed ? "PASS" : "FAIL"} (${selectivityRatio.toFixed(2)}x >= 3.0x)`);
  console.log(`4. Homeostatic Weight Scaling: ${homeostasisPassed ? "PASS" : "FAIL"} (${(maxWeightDeviation * 100).toFixed(2)}% <= 2.0%)`);
  console.log(`5. Sub-Millisecond Latency:    ${latencyPassed ? "PASS" : "FAIL"} (${avgLatencyUs.toFixed(2)} µs < 200 µs)`);
  console.log("================================================================================");

  const allPassed = refractoryPassed && stdpPassed && selectivityPassed && homeostasisPassed && latencyPassed;
  if (!allPassed) {
    throw new Error("Neuromorphic benchmark validation failed one or more critical gates.");
  }
  return {
    refractoryPassed,
    asymmetryRatio,
    selectivityRatio,
    maxWeightDeviation,
    avgLatencyUs,
    allPassed
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runNeuromorphicBenchmark();
}
