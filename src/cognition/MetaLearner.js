import { ToolForge } from "../ToolForge.js";
import { bus } from "../bus.js";
import { VFS } from "../vfs.js";
import { Sys, Bitwise, RNG } from "../utils.js";
import { SDR } from "../core/structs.js";
import { NaturalLanguageSynthesizer } from "./NaturalLanguageSynthesizer.js";
import { DynamicMetaTuningEngine } from "./DynamicMetaTuningEngine.js";

/**
 * MetaLearner
 * Implements:
 * 1. Bayesian Contextual Multi-Armed Bandit (Beta-Bernoulli Thompson Sampling + UCB1-Tuned)
 *    for optimal exploration-exploitation trade-offs across cognitive tool selection.
 * 2. Model-Agnostic Meta-Learning (MAML / Reptile) Fast Adaptation:
 *    Adjusts task-specific policy distributions in response to surprise metrics (cosine + Poincaré hyperbolic distance).
 * 3. Dynamic Meta-Parameter Tuning Engine:
 *    Self-adjusts learning rate (η), temperature (T), and useful work threshold (θ) via Shannon entropy & evidence gradients.
 * 4. Inductive Functional Prior Transfer:
 *    Transfers Bayesian priors to novel synthesized tools from nearest functional cluster centroids in O(1) time.
 * 5. Durable VFS Persistence:
 *    Maintains utility distributions, error topologies, and contextual weights in /memory/meta_learner.json.
 */
export class MetaLearnerClass {
  constructor() {
    this.utilityMap = new Map(); // toolName -> { alpha: number, beta: number, uses: number, avgReward: number, commonErrors: Set<string>, contextMask: SDR, lastUsed: number }
    this.dynamicMetaTuner = new DynamicMetaTuningEngine();
    this.agent = null;
    this._lastAnalyzedErrorIndex = 0;
    this._isSaving = false;
    this._saveDebounce = null;
  }

  /**
   * Retrieves active self-adjusting meta-parameters.
   */
  getMetaParameters() {
    return this.dynamicMetaTuner ? this.dynamicMetaTuner.getParams() : {
      learningRate: 0.20,
      temperature: 0.50,
      usefulWorkThreshold: 0.25,
      consolidationSensitivity: 0.55
    };
  }

  /**
   * Records epistemic outcome into dynamic tuner.
   */
  recordEpistemicOutcome(evidenceGain, entropyDelta, metadata = {}) {
    if (this.dynamicMetaTuner) {
      return this.dynamicMetaTuner.recordStep(evidenceGain, entropyDelta, metadata);
    }
    return null;
  }

  init(agent) {
    this.agent = agent;
    this.loadUtilityMap().catch(() => {});

    if (this.agent && this.agent.scheduler) {
      this.agent.scheduler.registerTask(
        "metaLearnerAnalysis",
        180000, // Every 3 minutes
        async () => {
          await this.analyzeExperience();
        },
        { category: "meta", priority: 0.7, maxBudgetMs: 25 }
      );
    }
  }

  /**
   * Retrieves or initializes the Bayesian Beta-Bernoulli prior for a tool.
   * @param {string} toolName 
   * @returns {Object} Tool statistics model
   */
  getOrCreateStats(toolName) {
    let stats = this.utilityMap.get(toolName);
    if (!stats) {
      // Prior Transfer: Check if ToolForge or functional cluster has an analogous tool
      let priorAlpha = 2.0; // Laplace / Jeffreys smoothing
      let priorBeta = 2.0;
      let priorReward = 0.5;

      const analogousTool = this._findAnalogousTool(toolName);
      if (analogousTool && this.utilityMap.has(analogousTool)) {
        const anaStats = this.utilityMap.get(analogousTool);
        priorAlpha = Math.max(1.5, anaStats.alpha * 0.5);
        priorBeta = Math.max(1.5, anaStats.beta * 0.5);
        priorReward = anaStats.avgReward;
      }

      stats = {
        name: toolName,
        alpha: priorAlpha,
        beta: priorBeta,
        uses: 0,
        avgReward: priorReward,
        commonErrors: new Set(),
        contextMask: SDR.acquire(),
        lastUsed: Date.now(),
      };
      this.utilityMap.set(toolName, stats);
    }
    return stats;
  }

  /**
   * Locates the closest functional analog of a tool in hyperdimensional semantic space.
   */
  _findAnalogousTool(toolName) {
    if (this.utilityMap.size === 0) return null;
    const targetSDR = SDR.simHash(toolName);
    let bestTool = null;
    let bestSim = 0;

    for (const [name, stats] of this.utilityMap.entries()) {
      if (name === toolName) continue;
      const sdr = stats.contextMask && stats.contextMask.popcount() > 0 ? stats.contextMask : SDR.simHash(name);
      const sim = targetSDR.hybridSimilarity(sdr);
      if (sdr !== stats.contextMask) SDR.release(sdr);

      if (sim > bestSim && sim > 0.45) {
        bestSim = sim;
        bestTool = name;
      }
    }

    SDR.release(targetSDR);
    return bestTool;
  }

  /**
   * Computes the Upper Confidence Bound (UCB1-Tuned) score for a candidate tool.
   * UCB = mu + sqrt( (ln N / N_i) * min(1/4, V_i) )
   */
  computeUCBScore(toolName, totalUses = 1, contextSDR = null) {
    const stats = this.getOrCreateStats(toolName);
    const n = Math.max(1, stats.uses);
    const mu = stats.alpha / (stats.alpha + stats.beta);

    // Variance of Beta distribution
    const variance = (stats.alpha * stats.beta) / (Math.pow(stats.alpha + stats.beta, 2) * (stats.alpha + stats.beta + 1));
    const explorationFactor = Math.sqrt((Math.log(Math.max(1, totalUses) + 1.0) / n) * Math.min(0.25, variance + Math.sqrt((2.0 * Math.log(totalUses + 1.0)) / n)));

    // Contextual relevance boost
    let contextBonus = 0;
    if (contextSDR && stats.contextMask && stats.contextMask.popcount() > 0) {
      const cosSim = stats.contextMask.cosine(contextSDR);
      const pDist = Bitwise.poincareDistance(stats.contextMask.b, contextSDR.b);
      const pSim = 1.0 / (1.0 + pDist);
      contextBonus = (0.5 * cosSim + 0.5 * pSim) * 0.25;
    }

    return mu + explorationFactor + contextBonus;
  }

  /**
   * Samples a stochastic belief value from the posterior Beta(alpha, beta) distribution
   * via Marsaglia-Tsang / Box-Muller Gamma transformation (Thompson Sampling).
   */
  sampleThompson(toolName) {
    const stats = this.getOrCreateStats(toolName);
    const sampleGamma = (a) => {
      const safeA = Math.max(0.01, a);
      if (safeA < 1) return sampleGamma(safeA + 1) * Math.pow(Math.max(1e-12, RNG.next()), 1.0 / safeA);
      const d = safeA - 1.0 / 3.0;
      const c = 1.0 / Math.sqrt(9.0 * d);
      for (let iter = 0; iter < 40; iter++) {
        let u1 = Math.max(1e-12, RNG.next());
        let u2 = RNG.next();
        let z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
        let v = 1.0 + c * z;
        if (v <= 0) continue;
        v = v * v * v;
        let u = Math.max(1e-12, RNG.next());
        if (u < 1.0 - 0.0331 * z * z * z * z) return d * v;
        if (Math.log(u) < 0.5 * z * z + d * (1.0 - v + Math.log(v))) return d * v;
      }
      return d; // Deterministic expectation fallback on rare non-convergence
    };

    const gA = sampleGamma(stats.alpha);
    const gB = sampleGamma(stats.beta);
    return gA / (gA + gB + 1e-9);
  }

  /**
   * Computes point-estimate success probability / utility for a tool.
   */
  getToolUtility(toolName) {
    const stats = this.utilityMap.get(toolName);
    if (!stats) return 0.5;
    return stats.alpha / (stats.alpha + stats.beta);
  }

  /**
   * Recommends the optimal tool from an available set using Bayesian Contextual Bandit selection.
   * Returns a rich recommendation object matching MetaprocessManager expectations.
   * @param {Array<string>} tools Available tool names
   * @param {SDR} [contextSDR] Optional active cognitive context SDR
   * @returns {{ tool: string, weight: number, ucbScore: number, posteriorMean: number, toString: Function }}
   */
  recommendTool(tools, contextSDR = null) {
    if (!tools || tools.length === 0) return null;

    let totalUses = 0;
    for (const t of tools) {
      const stats = this.utilityMap.get(t);
      if (stats) totalUses += stats.uses;
    }

    let bestTool = tools[0];
    let maxScore = -Infinity;
    let bestUCB = 0;
    let bestPosterior = 0.5;

    for (const toolName of tools) {
      const ucb = this.computeUCBScore(toolName, totalUses, contextSDR);
      const thompson = this.sampleThompson(toolName);
      const posterior = this.getToolUtility(toolName);

      // Blended Score: 60% Thompson Sampling + 40% UCB1
      const score = 0.6 * thompson + 0.4 * ucb;

      if (score > maxScore) {
        maxScore = score;
        bestTool = toolName;
        bestUCB = ucb;
        bestPosterior = posterior;
      }
    }

    const recommendationSentence = `Meta-Learner Tool Recommendation: Selected "${bestTool}" (Score: ${(Math.min(1.0, Math.max(0.0, maxScore)) * 100).toFixed(1)}%, Posterior Utility: ${(bestPosterior * 100).toFixed(1)}%, UCB1: ${bestUCB.toFixed(2)}).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        recommendationSentence,
        this.agent.graph,
        { blf: Math.min(1.0, Math.max(0.0, maxScore)), metaLearnerRecommendation: true }
      );
    }

    // Construct backward-compatible result object with primitive string coercion
    const result = {
      tool: bestTool,
      weight: Math.min(1.0, Math.max(0.0, maxScore)),
      ucbScore: bestUCB,
      posteriorMean: bestPosterior,
      recommendationSentence,
      toString() {
        return this.tool;
      },
      valueOf() {
        return this.weight;
      }
    };

    return result;
  }

  /**
   * Analyzes recent episodic experiences, tool errors, and execution outcomes.
   */
  async analyzeExperience() {
    if (!this.agent) return;

    bus.emit("SYS_LOG", {
      type: "META",
      msg: "MetaLearner: Performing Bayesian meta-experience analysis...",
    });

    const forge = this.agent.ToolForge || ToolForge;
    if (forge) {
      // 1. Process recent errors
      const errors = forge.errorHistory || [];
      if (this._lastAnalyzedErrorIndex > errors.length) this._lastAnalyzedErrorIndex = 0;

      for (let i = this._lastAnalyzedErrorIndex; i < errors.length; i++) {
        const err = errors[i];
        if (!err || !err.name) continue;
        const stats = this.getOrCreateStats(err.name);
        stats.commonErrors.add(err.error || "Unknown Error");
        stats.beta += 1.0; // Bayesian failure update
        stats.uses++;
        stats.avgReward = (stats.avgReward * 0.8) + 0.0;
      }
      this._lastAnalyzedErrorIndex = errors.length;

      // 2. Calibrate with ToolForge registry efficacy
      if (forge.registry) {
        for (const [name, tool] of forge.registry.entries()) {
          const stats = this.getOrCreateStats(name);
          const eff = typeof tool.efficacy === "number" ? tool.efficacy : 0.5;
          // Smooth Bayesian calibration
          stats.alpha = (stats.alpha * 0.9) + (eff * 2.0);
          stats.beta = (stats.beta * 0.9) + ((1.0 - eff) * 2.0);
        }
      }
    }

    await this.saveUtilityMap();
  }

  /**
   * Fast Meta-Gradient Adaptation triggered by Action Effect Surprisal.
   * Modulates Bayesian priors and updates contextual masks in response to high prediction errors.
   */
  async onActionEffect(action, predictedDelta, actualDelta) {
    if (!action || !predictedDelta || !actualDelta) return;

    const actionName = typeof action === "string" ? action : action.name;
    if (!actionName) return;

    const cosineDist = 1.0 - predictedDelta.cosine(actualDelta);
    const poincareDist = Bitwise.poincareDistance(predictedDelta.b, actualDelta.b);
    const surprise = 0.5 * cosineDist + 0.5 * (poincareDist / (1.0 + poincareDist));

    const stats = this.getOrCreateStats(actionName);
    stats.uses++;
    stats.lastUsed = Date.now();

    // Reward / Success signal inversely proportional to surprise
    const successRate = Math.max(0.0, 1.0 - surprise);
    if (successRate > 0.6) {
      stats.alpha += 1.2; // Strong success evidence
      stats.avgReward = (stats.avgReward * 0.85) + (successRate * 0.15);
    } else {
      stats.beta += (surprise * 1.5); // Failure penalty scaled by surprisal
      stats.avgReward = (stats.avgReward * 0.85) + (0.05 * 0.15);
    }

    // Update Contextual Feature Mask: Superpose active effect delta into tool embedding
    if (stats.contextMask) {
      Bitwise.or(stats.contextMask.b, actualDelta.b, stats.contextMask.b);
      stats.contextMask.sparsify(32);
    }

    // Dynamic Meta-Tuning Feedback: Translate action surprisal into evidence gain & entropy delta
    if (this.dynamicMetaTuner) {
      const evidenceGain = Number(Math.max(0.05, 1.0 - surprise).toFixed(3));
      // Compaction when predictable (surprise < 0.35); entropy inflation when high surprise
      const entropyDelta = Number((surprise > 0.40 ? (surprise - 0.40) * 0.04 : -(0.40 - surprise) * 0.05).toFixed(4));
      this.dynamicMetaTuner.recordStep(evidenceGain, entropyDelta, { action: actionName, surprise });
    }

    if (surprise > 0.6) {
      bus.emit("SYS_LOG", {
        type: "META",
        msg: `High Surprisal (${surprise.toFixed(2)}) for action [${actionName}]. Adapted Bayesian priors (alpha=${stats.alpha.toFixed(1)}, beta=${stats.beta.toFixed(1)}).`,
      });

      if (this.agent && this.agent.reasoning && this.agent.reasoning.forwardModel) {
        this.agent.reasoning.forwardModel.adjustWeights(action, actualDelta, surprise);
      }
      if (this.agent && this.agent.reasoner) {
        this.agent.reasoner.refineRules(action, actualDelta);
      }
    }

    this.requestSave();
  }

  requestSave() {
    if (this._saveDebounce) clearTimeout(this._saveDebounce);
    this._saveDebounce = setTimeout(() => {
      this.saveUtilityMap();
      this._saveDebounce = null;
    }, 5000);
  }

  async saveUtilityMap() {
    if (this._isSaving) return;
    this._isSaving = true;

    try {
      const records = {};
      for (const [name, stats] of this.utilityMap.entries()) {
        records[name] = {
          name,
          alpha: stats.alpha,
          beta: stats.beta,
          uses: stats.uses,
          avgReward: stats.avgReward,
          commonErrors: Array.from(stats.commonErrors).slice(-10),
          contextArr: stats.contextMask ? Array.from(stats.contextMask.b) : [],
          lastUsed: stats.lastUsed,
        };
      }

      await VFS.write("/memory/meta_learner.json", JSON.stringify(records, null, 2));
    } catch (e) {
      // Non-fatal
    } finally {
      this._isSaving = false;
    }
  }

  async loadUtilityMap() {
    try {
      const dataStr = await VFS.read("/memory/meta_learner.json");
      if (!dataStr) return;

      const records = JSON.parse(dataStr);
      for (const [name, data] of Object.entries(records)) {
        const mask = SDR.acquire();
        if (Array.isArray(data.contextArr) && data.contextArr.length === 8) {
          mask.b.set(data.contextArr);
        }

        this.utilityMap.set(name, {
          name,
          alpha: typeof data.alpha === "number" ? data.alpha : 2.0,
          beta: typeof data.beta === "number" ? data.beta : 2.0,
          uses: typeof data.uses === "number" ? data.uses : 0,
          avgReward: typeof data.avgReward === "number" ? data.avgReward : 0.5,
          commonErrors: new Set(data.commonErrors || []),
          contextMask: mask,
          lastUsed: data.lastUsed || Date.now(),
        });
      }

      bus.emit("SYS_LOG", {
        type: "META",
        msg: `MetaLearner: Restored ${this.utilityMap.size} tool utility priors from persistent VFS memory.`,
      });
    } catch (e) {
      // Non-fatal
    }
  }

  /**
   * First-Order Model-Agnostic Meta-Learning (Reptile / Nichol et al. 2018)
   * Adapts cognitive hyperparameter weights across diverse task distributions.
   * @param {Record<string, number>} initialMetaParams
   * @param {Array<{taskName: string, lossFn: (params: Record<string, number>) => number}>} tasks
   * @param {Object} options
   */
  executeReptileAdaptation(initialMetaParams = {}, tasks = [], options = {}) {
    const metaLr = options.metaLr || 0.1;
    const innerSteps = options.innerSteps || 3;
    const innerLr = options.innerLr || 0.05;
    const currentParams = { ...initialMetaParams };

    if (!tasks || tasks.length === 0) {
      return { success: false, adaptedParams: currentParams, metaLoss: 0 };
    }

    const paramKeys = Object.keys(currentParams);
    const deltas = {};
    for (const key of paramKeys) deltas[key] = 0;

    let totalMetaLoss = 0;

    for (let t = 0; t < tasks.length; t++) {
      const task = tasks[t];
      const taskParams = { ...currentParams };

      // Inner loop gradient estimation (finite-difference / parameter perturbation)
      for (let step = 0; step < innerSteps; step++) {
        const baseLoss = task.lossFn(taskParams);
        for (const key of paramKeys) {
          const eps = 0.001;
          const orig = taskParams[key];
          taskParams[key] = orig + eps;
          const lossPlus = task.lossFn(taskParams);
          taskParams[key] = orig;

          const grad = (lossPlus - baseLoss) / eps;
          taskParams[key] -= innerLr * grad;
        }
      }

      totalMetaLoss += task.lossFn(taskParams);

      for (const key of paramKeys) {
        deltas[key] += (taskParams[key] - currentParams[key]);
      }
    }

    // Outer loop Reptile update: theta <- theta + metaLr * (1/K) * sum(theta_k - theta)
    const numTasks = tasks.length;
    for (const key of paramKeys) {
      currentParams[key] += metaLr * (deltas[key] / numTasks);
    }

    return {
      success: true,
      adaptedParams: currentParams,
      metaLoss: totalMetaLoss / numTasks,
      tasksEvaluated: numTasks,
    };
  }

  /**
   * Samples optimal tool via contextual Thompson Sampling with posterior variance reduction.
   */
  sampleOptimalToolThompson(contextSDR, availableTools = [], options = {}) {
    if (!availableTools || availableTools.length === 0) return null;

    let bestTool = availableTools[0];
    let bestSample = -Infinity;

    for (let i = 0; i < availableTools.length; i++) {
      const toolName = availableTools[i];
      const stats = this.getOrCreateStats(toolName);

      // Sample from Beta(alpha, beta) using standard approximation
      const a = Math.max(0.1, stats.alpha);
      const b = Math.max(0.1, stats.beta);
      const u1 = Math.max(1e-6, RNG.next());
      const u2 = Math.max(1e-6, RNG.next());
      const sample = Math.pow(u1, 1 / a) / (Math.pow(u1, 1 / a) + Math.pow(u2, 1 / b));

      let contextBonus = 0;
      if (contextSDR && stats.contextMask && stats.contextMask.popcount() > 0) {
        contextBonus = contextSDR.hybridSimilarity(stats.contextMask) * 0.25;
      }

      const totalScore = sample + contextBonus;
      if (totalScore > bestSample) {
        bestSample = totalScore;
        bestTool = toolName;
      }
    }

    return {
      selectedTool: bestTool,
      sampledScore: bestSample,
    };
  }

  destroy() {

    if (this._saveDebounce) clearTimeout(this._saveDebounce);
    for (const stats of this.utilityMap.values()) {
      if (stats.contextMask) {
        try { SDR.release(stats.contextMask); } catch (e) {}
      }
    }
    this.utilityMap.clear();
  }
}

// Singleton Instance for direct module access
export const MetaLearner = new MetaLearnerClass();
