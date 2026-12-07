import { Sys, Bitwise } from "../core/utils.js";
import { SDR } from "../core/structs.js";

/**
 * BitwiseVoICalculator
 * 
 * Implements Information-Theoretic Epistemic Value of Information (VoI) calculation
 * for hyperdimensional candidate goals, tasks, and hypotheses.
 * 
 * Evaluates:
 * VoI = (alpha * Information Gain) + (beta * Goal Attraction) + (gamma * Novelty) - (delta * Cost)
 */
export class BitwiseVoICalculator {
  /**
   * @param {object} agent AgentCore instance
   * @param {object} [weights] Tuning parameters for VoI components
   */
  constructor(agent, weights = {}) {
    this.agent = agent;
    this.alpha = weights.alpha !== undefined ? weights.alpha : 1.2; // Information Gain weight
    this.beta = weights.beta !== undefined ? weights.beta : 1.5;   // Goal Attraction weight
    this.gamma = weights.gamma !== undefined ? weights.gamma : 0.8; // Epistemic Novelty weight
    this.delta = weights.delta !== undefined ? weights.delta : 0.5; // Execution Cost weight
  }

  /**
   * Computes the bitwise Shannon entropy of an SDR state vector (in bits).
   * @param {SDR} sdr
   * @returns {number}
   */
  calculateEntropy(sdr) {
    if (!sdr || !sdr.b) return 0;
    const pop = typeof sdr.popcount === "function" ? sdr.popcount() : Bitwise.popcount256(sdr.b, 0);
    const totalBits = 256;
    if (pop === 0 || pop === totalBits) return 0;

    const p1 = pop / totalBits;
    const p0 = 1 - p1;
    return -(p1 * Math.log2(p1) + p0 * Math.log2(p0));
  }

  /**
   * Computes the Epistemic Value of Information for a candidate task.
   * 
   * @param {string} taskDesc Description of task
   * @param {string} toolName Name of target tool
   * @param {SDR|null} [contextSDR] Current semantic context
   * @param {SDR|null} [goalSDR] Target goal attractor
   * @returns {{ score: number, informationGain: number, attraction: number, novelty: number, cost: number, priority: number }}
   */
  computeTaskVoI(taskDesc, toolName, contextSDR = null, goalSDR = null) {
    const taskSDR = SDR.simHash(taskDesc || toolName);
    const ctx = contextSDR || this.agent?.ctxSDR || null;
    const goal = goalSDR || this.agent?.metaprocess?.goalManager?.getCurrentGoal()?.sdr || null;

    // 1. Information Gain: Entropy delta between joint context and task
    let informationGain = 0.5;
    if (ctx) {
      const hPrior = this.calculateEntropy(ctx);
      const jointPop = Bitwise.popcountOr(ctx.b, taskSDR.b);
      const p1 = jointPop / 256;
      const p0 = 1 - p1;
      const hJoint = (p1 > 0 && p1 < 1) ? -(p1 * Math.log2(p1) + p0 * Math.log2(p0)) : 0;
      informationGain = Math.max(0, Math.min(1.0, Math.abs(hJoint - hPrior) * 2.0));
    }

    // 2. Goal Attraction: Hyperdimensional similarity to active goal attractor
    let attraction = 0.3;
    if (goal) {
      attraction = taskSDR.hybridSimilarity(goal);
    }

    // 3. Epistemic Novelty: Inverse familiarity across Knowledge Graph
    let novelty = 0.5;
    if (this.agent?.graph?.nodes) {
      const matches = this.agent.graph.querySDR ? this.agent.graph.querySDR(taskSDR, 3) : [];
      if (matches.length > 0) {
        const topSim = matches[0].similarity || 0;
        novelty = Math.max(0.1, 1.0 - topSim);
      } else {
        novelty = 0.9;
      }
    }

    // 4. Execution Cost: Estimated tool cost from ToolAffordanceEngine
    let cost = 0.15;
    if (this.agent?.toolAffordances?.affordanceRegistry) {
      const model = this.agent.toolAffordances.affordanceRegistry.get(toolName);
      if (model && typeof model.cost === "number") {
        cost = model.cost;
      }
    }

    SDR.release(taskSDR);

    // Compute Net VoI
    const rawVoI = (this.alpha * informationGain) + (this.beta * attraction) + (this.gamma * novelty) - (this.delta * cost);
    // Scale dynamically to priority scalar range [0.5, 3.5]
    const priority = Math.max(0.5, Math.min(3.5, 1.0 + rawVoI * 1.5));

    return {
      score: Number(rawVoI.toFixed(3)),
      informationGain: Number(informationGain.toFixed(3)),
      attraction: Number(attraction.toFixed(3)),
      novelty: Number(novelty.toFixed(3)),
      cost: Number(cost.toFixed(3)),
      priority: Number(priority.toFixed(2))
    };
  }

  /**
   * Sorts and re-prioritizes an array of candidate tasks using Information-Theoretic VoI.
   * @param {Array<{ desc: string, tool: string, args: string, priority?: number }>} tasks
   * @param {SDR|null} [contextSDR]
   * @returns {Array<{ desc: string, tool: string, args: string, priority: number, voi: object }>}
   */
  rankTasksByVoI(tasks, contextSDR = null) {
    if (!Array.isArray(tasks) || tasks.length === 0) return [];

    const scored = tasks.map((task) => {
      const voi = this.computeTaskVoI(task.desc, task.tool, contextSDR);
      return {
        ...task,
        priority: voi.priority,
        voi
      };
    });

    // Sort descending by VoI score
    return scored.sort((a, b) => (b.voi?.score || 0) - (a.voi?.score || 0));
  }
}
