/**
 * MultiScaleTemporalEngine.js
 *
 * Implements a 3-tier multi-scale temporal hierarchy for cognitive dynamics:
 * 1. Fast Tier (τ_fast ≈ 200ms): Transient hebbian firing, working memory spikes, rapid exponential decay.
 * 2. Intermediate Tier (τ_mid ≈ 10-30s): Focused thought chain episodes, thematic working attention.
 * 3. Slow Tier (τ_slow ≈ minutes/hours): Invariant attractor basins, crystallized principles with high inertia.
 *
 * Computes Epistemic Boundary Gap Tension G(i) to steer autonomous thought selection
 * toward unexplored boundary gaps between fast observations and slow attractors,
 * preventing rumination while guaranteeing long-horizon wisdom accumulation without noise degradation.
 */

import { SDR } from "../core/structs.js";
import { Sys } from "../core/utils.js";

export class MultiScaleTemporalEngine {
  constructor(options = {}) {
    this.decayFast = options.decayFast || 0.60;
    this.decayMid = options.decayMid || 0.15;
    this.decaySlow = options.decaySlow || 0.02;
    this.consolidationThreshold = options.consolidationThreshold || 0.55;

    // Map of cleanConcept -> { fast, mid, slow, stability, lastUpdate }
    this.nodes = new Map();
    this.maxNodes = options.maxNodes || 2048;
    this.lastStepTime = Date.now();
  }

  /**
   * Retrieves or initializes multi-scale temporal state for a concept.
   * @param {string} concept
   * @returns {{ fast: number, mid: number, slow: number, stability: number, lastUpdate: number }}
   */
  getOrCreate(concept) {
    if (!concept || typeof concept !== "string") return null;
    const clean = concept.trim().toLowerCase();
    let state = this.nodes.get(clean);
    if (!state) {
      if (this.nodes.size >= this.maxNodes) {
        // Evict least active non-consolidated transient node
        let evictKey = null;
        let minEnergy = Infinity;
        for (const [k, v] of this.nodes.entries()) {
          if (v.slow < 0.1) {
            const energy = v.fast + v.mid;
            if (energy < minEnergy) {
              minEnergy = energy;
              evictKey = k;
            }
          }
        }
        if (evictKey) this.nodes.delete(evictKey);
      }

      state = {
        fast: 0,
        mid: 0,
        slow: 0,
        stability: 0,
        lastUpdate: Date.now()
      };
      this.nodes.set(clean, state);
    }
    return state;
  }

  /**
   * Records a fast activation spike (e.g. from sensory input, graph traversal, or thought formulation).
   * @param {string} concept
   * @param {number} [intensity=1.0]
   */
  recordActivation(concept, intensity = 1.0) {
    const state = this.getOrCreate(concept);
    if (!state) return;
    state.fast = Math.min(1.0, state.fast + intensity);
    state.lastUpdate = Date.now();
  }

  /**
   * Advances the multi-scale leaky integration differential dynamics.
   * @param {number} [dtSec] Elapsed time in seconds; defaults to actual time elapsed.
   */
  stepTemporalDynamics(dtSec = null) {
    const now = Date.now();
    const actualDt = dtSec !== null ? dtSec : Math.min(5.0, (now - this.lastStepTime) / 1000);
    this.lastStepTime = now;
    if (actualDt <= 0) return;

    for (const [_, state] of this.nodes) {
      // 1. Fast decay: rapid dissipation of transient hebbian spikes
      state.fast = Math.max(0, state.fast * Math.exp(-this.decayFast * actualDt));

      // 2. Mid integration: accumulates sustained fast activity into thematic working episode
      const midInput = state.fast * 0.45;
      state.mid = Math.max(0, (state.mid + midInput) * Math.exp(-this.decayMid * actualDt));

      // 3. Slow attractor consolidation: requires mid-level coherence above threshold
      if (state.mid > this.consolidationThreshold) {
        const slowInput = (state.mid - this.consolidationThreshold) * 0.35;
        state.slow = Math.min(1.0, state.slow + slowInput);
      } else {
        state.slow = Math.max(0, state.slow * Math.exp(-this.decaySlow * actualDt));
      }

      // Stability metric: ratio of slow invariant attractor energy to total energy
      const totalEnergy = state.fast + state.mid + state.slow;
      state.stability = totalEnergy > 0 ? Number((state.slow / totalEnergy).toFixed(3)) : 0;
    }
  }

  /**
   * Detects active Epistemic Boundary Gaps where mid-tier inquiry is developing
   * but slow-scale attractor consolidation is not yet complete.
   *
   * @param {Object} [graph] Agent knowledge graph manager
   * @param {number} [topK=5]
   * @returns {Array<{ concept: string, gapTension: number, fast: number, mid: number, slow: number, state: string }>}
   */
  detectEpistemicBoundaryGaps(graph = null, topK = 5) {
    this.stepTemporalDynamics();
    const results = [];

    for (const [concept, state] of this.nodes.entries()) {
      // Gap Tension peaks when mid-tier evidence is accumulating but slow attractor is not yet formed
      const divergence = Math.abs(state.fast - state.slow);
      const gapTension = divergence * state.mid * (1.0 - state.stability);

      let classification = "QUIESCENT";
      if (state.slow >= 0.70) classification = "CONSOLIDATED_ATTRACTOR";
      else if (gapTension >= 0.12) classification = "FRONTIER_EPISTEMIC_GAP";
      else if (state.fast > 0.40 && state.mid < 0.30) classification = "TRANSIENT_SPIKE";

      // Filter out non-natural words or internal system tokens
      if (concept.startsWith("tool:") || concept.startsWith("file:") || concept.includes("Module") || concept.includes("Engine")) {
        continue;
      }

      results.push({
        concept,
        gapTension: Number(gapTension.toFixed(4)),
        fast: Number(state.fast.toFixed(3)),
        mid: Number(state.mid.toFixed(3)),
        slow: Number(state.slow.toFixed(3)),
        state: classification
      });
    }

    results.sort((a, b) => b.gapTension - a.gapTension);
    return results.slice(0, topK);
  }

  /**
   * Retrieves all consolidated invariant attractors.
   * @returns {Array<{ concept: string, slow: number, stability: number }>}
   */
  getConsolidatedAttractors() {
    const attractors = [];
    for (const [concept, state] of this.nodes.entries()) {
      if (state.slow >= 0.65) {
        attractors.push({ concept, slow: state.slow, stability: state.stability });
      }
    }
    return attractors.sort((a, b) => b.slow - a.slow);
  }

  /**
   * Gets multi-scale state for a specific concept.
   * @param {string} concept
   * @returns {{ fast: number, mid: number, slow: number, stability: number }|null}
   */
  getAttractorState(concept) {
    if (!concept) return null;
    return this.nodes.get(concept.trim().toLowerCase()) || null;
  }
}
