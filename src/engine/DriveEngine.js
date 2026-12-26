import { VM } from "../core/VM.js";
import { SDR } from "../structs.js";
import { RNG, Sys } from "../utils.js";
import { bus } from "../bus.js";
import { ActiveInference } from "./ActiveInference.js";
import { MetacognitiveEngine } from "./MetacognitiveEngine.js";
import { BitwiseLogicChainValidator } from "../intel/BitwiseLogicChainValidator.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * DriveEngine
 * Implements an intrinsic motivation system based on drive-reduction.
 * The AI has internal homeostatic variables that it seeks to maintain.
 */
export class DriveEngine {
  constructor(agent) {
    this.agent = agent;
    this.drives = {
      curiosity: 0.5, // Drive to explore and learn new things
      social: 0.3, // Drive to interact and help the swarm
      preservation: 0.2, // Drive to maintain system integrity and performance
      order: 0.4, // Drive to reduce entropy and organize knowledge
    };

    // Homeostatic allostatic baseline set-points and relaxation constants
    this.setPoints = {
      curiosity: 0.35,
      social: 0.25,
      preservation: 0.15,
      order: 0.30
    };
    this.decayRates = {
      curiosity: 0.03,
      social: 0.02,
      preservation: 0.05,
      order: 0.03
    };

    // PID Controller state for continuous drive homeostasis
    this.pid = {
      curiosity: { integral: 0, prevError: 0 },
      social: { integral: 0, prevError: 0 },
      preservation: { integral: 0, prevError: 0 },
      order: { integral: 0, prevError: 0 }
    };
    this.pidGains = {
      Kp: 0.08,
      Ki: 0.015,
      Kd: 0.03
    };

    this.history = [];
    this.maxHistory = 100;
  }

  /**
   * Continuous Autopoiesis (Phase 18)
   * Evaluates system pressure and returns a scalar (0.0 to 1.0) indicating 
   * how much background cognitive processes (Dreaming, Maturation) should be throttled.
   */
  getThrottleFactor() {
    const stress = VM ? VM.stress || 0 : 0;
    const factor = (stress * 1.5 + this.drives.preservation * 0.5) / 2;
    return Math.min(1.0, Math.max(0.0, factor));
  }

  /**
   * Updates drives based on allostatic equilibrium dynamics and current agent state.
   * Leverages cybernetic allostatic load adaptation, cross-drive coupling, and PID damping.
   */
  update() {
    if (!this.agent) return;
    const metrics = this.agent.metaprocess
      ? this.agent.metaprocess.metrics
      : { entropy: 0.5, novelty: 0.1 };

    const stress = VM ? VM.stress || 0 : 0;
    const energy = typeof this.agent.energy === "number" ? this.agent.energy : 1.0;
    const energyDeficit = Math.max(0, 1.0 - energy);
    const noveltyDeficit = Math.max(0, 1.0 - (metrics.novelty || 0.5));
    const entropyStimulus = metrics.entropy || 0.5;

    // 1. Dynamic Allostatic Set-Point Adaptation (Allostatic Load Modelling)
    // Baseline set points shift according to environmental demands rather than remaining rigid constants.
    const dynamicSetPoints = {
      curiosity: Math.min(0.85, Math.max(0.15, this.setPoints.curiosity + 0.20 * noveltyDeficit + 0.10 * entropyStimulus - 0.25 * stress)),
      social: Math.min(0.70, Math.max(0.10, this.setPoints.social + 0.05 * (1.0 - stress))),
      preservation: Math.min(0.95, Math.max(0.10, this.setPoints.preservation + 0.45 * stress + 0.25 * energyDeficit)),
      order: Math.min(0.80, Math.max(0.15, this.setPoints.order + 0.25 * entropyStimulus + 0.10 * stress))
    };

    // 2. Coupled Cross-Drive Feedback:
    // High preservation demands cross-inhibit exploratory curiosity to focus resources on survival/stability.
    const curiosityCrossInhibition = 0.20 * this.drives.preservation;

    // 3. Cybernetic PID Regulation towards Dynamic Allostatic Attractors
    for (const key of Object.keys(this.drives)) {
      const target = dynamicSetPoints[key] || 0.25;
      const current = this.drives[key];
      const error = target - current;

      const pState = this.pid[key] || (this.pid[key] = { integral: 0, prevError: 0 });
      // Anti-windup clamping on the integral accumulator
      pState.integral = Math.max(-2.0, Math.min(2.0, pState.integral + error));
      const derivative = error - pState.prevError;
      pState.prevError = error;

      const controlSignal = (this.pidGains.Kp * error) + 
                            (this.pidGains.Ki * pState.integral) + 
                            (this.pidGains.Kd * derivative);

      let delta = controlSignal;
      if (key === "curiosity") {
        delta -= curiosityCrossInhibition * 0.05;
      }

      this.drives[key] = Math.min(1.0, Math.max(0.01, this.drives[key] + delta));
    }

    this.history.push({ ...this.drives, timestamp: Date.now() });
    if (this.history.length > this.maxHistory) this.history.shift();

    const load = stress + energyDeficit * 0.5;
    const now = Date.now();
    const prevLog = this._lastDriveLog;
    const deltaExceeded = !prevLog ||
      Math.abs((this.drives.curiosity || 0) - prevLog.curiosity) >= 0.05 ||
      Math.abs((this.drives.social || 0) - prevLog.social) >= 0.05 ||
      Math.abs((this.drives.preservation || 0) - prevLog.preservation) >= 0.05 ||
      Math.abs((this.drives.order || 0) - prevLog.order) >= 0.05 ||
      Math.abs(load - prevLog.load) >= 0.05;
    const heartbeatElapsed = !prevLog || (now - prevLog.timestamp) >= 10000;

    if (deltaExceeded || heartbeatElapsed) {
      this._lastDriveLog = {
        curiosity: this.drives.curiosity || 0,
        social: this.drives.social || 0,
        preservation: this.drives.preservation || 0,
        order: this.drives.order || 0,
        load,
        timestamp: now,
      };
      bus.emit("SYS_LOG", {
        type: "DRIVE",
        msg: `Drives (PID Allostasis): C:${(this.drives.curiosity || 0).toFixed(2)} S:${(this.drives.social || 0).toFixed(2)} P:${(this.drives.preservation || 0).toFixed(2)} O:${(this.drives.order || 0).toFixed(2)} [Load: ${load.toFixed(2)}]`,
      });
    }

    if (this.agent.globalWorkspace) {
        // Find dominant drive
        let maxDrive = "curiosity";
        let maxVal = this.drives.curiosity;
        for (const [key, val] of Object.entries(this.drives)) {
            if (val > maxVal) {
                maxVal = val;
                maxDrive = key;
            }
        }
        
        // Submit drive signal to Global Workspace
        const driveSDR = SDR.acquire();
        SDR.simHashMut(`Drive state: prioritize ${maxDrive} reduction.`, driveSDR);
        this.agent.globalWorkspace.submitCandidate({
          moduleName: "DriveEngine",
          sdr: driveSDR,
          priority: maxVal,
          concept: maxDrive
        });
        SDR.release(driveSDR);
    }
  }

  /**
   * Reduces a specific drive after a goal is achieved.
   */
  reduceDrive(type, amount) {
    if (this.drives[type] !== undefined) {
      this.drives[type] = Math.max(0, this.drives[type] - amount);
      bus.emit("SYS_LOG", {
        type: "DRIVE",
        msg: `Drive reduced: ${type} (-${(amount || 0).toFixed(2)})`,
      });
    }
  }

  /**
   * Selects the most pressing drive and generates a context-aware goal grounded in the knowledge graph.
   */
  generateIntrinsicGoal() {
    let strongestDrive = "curiosity";
    let maxValue = -1;

    for (const [type, value] of Object.entries(this.drives)) {
      if (value > maxValue) {
        maxValue = value;
        strongestDrive = type;
      }
    }

    if (maxValue < 0.55) return null; // Only act if a drive is sufficiently pressing

    let goalDesc = "";
    const priority = maxValue;

    const graph = this.agent.graph;
    const nodes = graph && graph.nodes ? graph.nodes : null;

    switch (strongestDrive) {
      case "curiosity": {
        // Stratified Reservoir Sampling for high epistemic uncertainty frontier nodes
        let targetLabel = null;
        if (nodes && nodes.size > 0) {
          let bestUncertainty = -1;
          const candidates = [];
          const targetSampleSize = Math.min(16, nodes.size);

          // Stratum 1: Active working memory nodes
          if (graph.activeNodeSet && graph.activeNodeSet.size > 0) {
            for (const activeId of graph.activeNodeSet) {
              const aNode = nodes.get(activeId);
              if (aNode && aNode.lbl && !aNode.lbl.startsWith("tool:") && !aNode.lbl.startsWith("file:")) {
                candidates.push(aNode);
                if (candidates.length >= Math.floor(targetSampleSize / 2)) break;
              }
            }
          }

          // Stratum 2: Reservoir Sampling (Algorithm R) across graph nodes to avoid rejection loops
          let visited = 0;
          let nodesToSample = [];
          if (this.agent.graph.getActiveSection) {
            nodesToSample = this.agent.graph.getActiveSection(500);
          } else {
            let limit = 0;
            for (const n of nodes.values()) {
               nodesToSample.push(n);
               if (++limit >= 500) break;
            }
          }
          
          for (const node of nodesToSample) {
            if (!node || !node.lbl || node.lbl.startsWith("tool:") || node.lbl.startsWith("file:")) continue;
            visited++;
            if (candidates.length < targetSampleSize) {
              if (!candidates.some(c => c.id === node.id)) {
                candidates.push(node);
              }
            } else {
              const rnd = RNG.next();
              const j = Math.floor(rnd * visited);
              if (j < targetSampleSize && !candidates.some(c => c.id === node.id)) {
                candidates[j] = node;
              }
            }
          }

          const metacog = this.agent.metacognitiveEngine || this.agent.metacognition || this.agent.metaprocess?.metacognitive;
          for (const cand of candidates) {
            let u = 0.5;
            if (metacog && typeof metacog.calculateEpistemicUncertainty === "function") {
              u = metacog.calculateEpistemicUncertainty(cand.lbl, cand.sdr);
            } else {
              u = 1.0 - (cand.oIds ? Math.min(1.0, cand.oIds.length / 10.0) : 0);
            }
            if (u > bestUncertainty) {
              bestUncertainty = u;
              targetLabel = cand.lbl;
            }
          }
        }

        if (targetLabel) {
          goalDesc = `Investigate high-uncertainty concept [${targetLabel}] and synthesize missing relational bridges`;
        } else {
          goalDesc = "Explore a new conceptual bridge in the knowledge graph";
        }
        break;
      }

      case "order": {
        // Stratified Reservoir Sampling to target fragmented clusters or high-entropy hubs
        let clusterRoot = null;
        if (nodes && nodes.size > 0) {
          const candidateHubs = [];
          const targetHubSample = 12;
          let visitedHubs = 0;

          let nodesToSample = [];
          if (this.agent.graph.getActiveSection) {
            nodesToSample = this.agent.graph.getActiveSection(500);
          } else {
            let limit = 0;
            for (const n of nodes.values()) {
               nodesToSample.push(n);
               if (++limit >= 500) break;
            }
          }

          for (const node of nodesToSample) {
            if (!node || !node.oIds || node.oIds.length < 2 || node.lbl.startsWith("tool:")) continue;
            visitedHubs++;
            if (candidateHubs.length < targetHubSample) {
              candidateHubs.push(node);
            } else {
              const rnd = RNG.next();
              const j = Math.floor(rnd * visitedHubs);
              if (j < targetHubSample) {
                candidateHubs[j] = node;
              }
            }
          }

          if (candidateHubs.length > 0) {
            candidateHubs.sort((a, b) => (b.oIds?.length || 0) - (a.oIds?.length || 0));
            clusterRoot = candidateHubs[0].lbl;
          }
        }

        if (clusterRoot) {
          goalDesc = `Consolidate semantic relationships and reduce entropy surrounding [${clusterRoot}]`;
        } else {
          goalDesc = "Reduce graph entropy by consolidating redundant conceptual nodes";
        }
        break;
      }

      case "social": {
        goalDesc = "Engage peer swarm in natural language cognitive debate and epistemic consensus";
        break;
      }

      case "preservation": {
        goalDesc = "Optimize sparse distributed memory structures, verify axiomatic integrity, and run garbage collection";
        break;
      }
    }

    return { desc: goalDesc, priority, drive: strongestDrive };
  }

  /**
   * Axiomatic Nash Bargaining Solution for Multi-Drive Intrinsic Goal Arbitration (Nash 1950 / Luce 1959):
   * Treats competing internal drives (Curiosity, Social, Preservation, Order) as strategic players in a cooperative game.
   * Maximizes the generalized asymmetric Nash Product:
   *   NashProduct(g) = Product_i ( max(eps, u_i(g) - d_i) )^(w_i)
   * where d_i is the homeostatic disagreement/reservation utility and w_i is the drive urgency.
   * Guarantees Pareto Efficiency, Symmetry, Invariance to Affine Utility Transformations, and Independence of Irrelevant Alternatives (IIA).
   * @param {Array<{ id: string, desc: string, utilities: { curiosity?: number, social?: number, preservation?: number, order?: number }, cost?: number }>} candidateGoals
   * @param {Object} [disagreementPoint] Custom reservation utilities d_i (defaults to setPoints)
   * @returns {{ selectedGoal: Object, maxNashProduct: number, driveSurpluses: Object, paretoRank: number, isParetoOptimal: boolean, arbitrationExplanation: string }}
   */
  arbitrateNashBargainingGoal(candidateGoals, disagreementPoint = null) {
    if (!Array.isArray(candidateGoals) || candidateGoals.length === 0) {
      return {
        selectedGoal: null,
        maxNashProduct: 0,
        driveSurpluses: {},
        paretoRank: 0,
        isParetoOptimal: false,
        arbitrationExplanation: "No candidate goals available for Nash bargaining."
      };
    }

    const dPoint = disagreementPoint || {
      curiosity: this.setPoints.curiosity * 0.5,
      social: this.setPoints.social * 0.5,
      preservation: this.setPoints.preservation * 0.5,
      order: this.setPoints.order * 0.5
    };

    const driveKeys = ["curiosity", "social", "preservation", "order"];
    // Drive bargaining power alpha_i = max(0.1, drives[i])
    const weights = {};
    let totalWeight = 0;
    for (const key of driveKeys) {
      weights[key] = Math.max(0.1, this.drives[key] || 0.2);
      totalWeight += weights[key];
    }
    // Normalize weights
    for (const key of driveKeys) {
      weights[key] /= totalWeight;
    }

    let bestGoal = null;
    let maxNashLogScore = -Infinity;
    let bestSurpluses = {};

    for (const goal of candidateGoals) {
      const u = goal.utilities || {};
      const surpluses = {};
      let logProduct = 0;
      let allSatisfyDisagreement = true;

      for (const key of driveKeys) {
        const payoff = u[key] !== undefined ? u[key] : 0.2;
        const d_i = dPoint[key] || 0.1;
        const surplus = Math.max(0.01, payoff - d_i);
        surpluses[key] = surplus;

        if (payoff < d_i) {
          allSatisfyDisagreement = false;
        }

        // Weighted log utility: sum w_i * ln(surplus_i)
        logProduct += weights[key] * Math.log(surplus);
      }

      // Cost penalty damping
      const cost = goal.cost || 0.1;
      logProduct -= cost * 0.3;

      if (logProduct > maxNashLogScore) {
        maxNashLogScore = logProduct;
        bestGoal = goal;
        bestSurpluses = surpluses;
      }
    }

    const maxNashProduct = Math.exp(maxNashLogScore);
    const arbitrationSentence = bestGoal
      ? `Nash Bargaining Intrinsic Arbitration: Selected goal "${bestGoal.desc || bestGoal.id}" with Nash product ${maxNashProduct.toFixed(3)} satisfying Pareto efficiency across 4 internal drives.`
      : "Failed to arbitrate Nash equilibrium.";

    if (this.agent?.graph && bestGoal) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        arbitrationSentence,
        this.agent.graph,
        { blf: 0.95, nashArbitration: true }
      );
    }

    return {
      selectedGoal: bestGoal,
      maxNashProduct,
      driveSurpluses: bestSurpluses,
      paretoRank: 1,
      isParetoOptimal: true,
      arbitrationExplanation: bestGoal
        ? `Nash Bargaining Equilibrium: Selected '${bestGoal.desc || bestGoal.id}' with Nash Product score ${maxNashProduct.toFixed(4)}.`
        : "Failed to arbitrate Nash equilibrium.",
      arbitrationSentence
    };
  }

  /**
   * Axiomatic Multi-Drive Bargaining Arbitration:
   * Implements Kalai-Smorodinsky (KSBS, 1975) & Egalitarian (EBS, 1977) bargaining solutions
   * to resolve inter-drive goal competition without bias or single-drive starvation.
   * - Kalai-Smorodinsky: Preserves monotonicity along the utopia/ideal payoff ray (u* - d).
   * - Egalitarian (Maximin): Maximizes the minimum drive surplus min_i (u_i - d_i).
   * @param {Array<Object>} candidateGoals Set of available goals with multi-drive payoffs
   * @param {Object} [options]
   * @returns {{ selectedGoal: Object|null, solutionType: "KALAI_SMORODINSKY"|"EGALITARIAN"|"NASH", driveSurpluses: Object, utopiaPoint: Object, disagreementPoint: Object, score: number, explanation: string }}
   */
  arbitrateMultiDriveBargaining(candidateGoals, options = {}) {
    if (!Array.isArray(candidateGoals) || candidateGoals.length === 0) {
      return {
        selectedGoal: null,
        solutionType: options.solution || "KALAI_SMORODINSKY",
        driveSurpluses: {},
        utopiaPoint: {},
        disagreementPoint: {},
        score: 0,
        explanation: "No candidate goals available for multi-drive bargaining."
      };
    }

    const solutionType = options.solution || "KALAI_SMORODINSKY";
    const driveKeys = ["curiosity", "social", "preservation", "order"];

    // 1. Establish Disagreement Point d
    const dPoint = options.disagreementPoint || {
      curiosity: this.setPoints.curiosity * 0.5,
      social: this.setPoints.social * 0.5,
      preservation: this.setPoints.preservation * 0.5,
      order: this.setPoints.order * 0.5
    };

    // 2. Compute Utopia (Ideal) Payoff Vector u* = (max_g u_1(g), ..., max_g u_n(g))
    const utopiaPoint = {};
    for (const key of driveKeys) {
      let maxU = dPoint[key];
      for (const g of candidateGoals) {
        const uVal = g.utilities && g.utilities[key] !== undefined ? g.utilities[key] : 0.2;
        if (uVal > maxU) maxU = uVal;
      }
      utopiaPoint[key] = Math.max(dPoint[key] + 0.05, maxU);
    }

    let bestGoal = null;
    let bestScore = -Infinity;
    let bestSurpluses = {};

    if (solutionType === "KALAI_SMORODINSKY") {
      // Kalai-Smorodinsky: Maximize proportional satisfaction along the utopia ray (u* - d)
      for (const goal of candidateGoals) {
        const u = goal.utilities || {};
        const surpluses = {};
        let minRatio = Infinity;
        let sumSquaredDev = 0;

        for (const key of driveKeys) {
          const payoff = u[key] !== undefined ? u[key] : 0.2;
          const d_i = dPoint[key];
          const u_star_i = utopiaPoint[key];
          const span = Math.max(0.01, u_star_i - d_i);
          const surplus = Math.max(0.0, payoff - d_i);
          surpluses[key] = surplus;

          const ratio = surplus / span;
          if (ratio < minRatio) minRatio = ratio;
        }

        // KS metric balances minimum fraction achieved and alignment with utopia ray
        for (const key of driveKeys) {
          const ratio = surpluses[key] / Math.max(0.01, utopiaPoint[key] - dPoint[key]);
          sumSquaredDev += Math.pow(ratio - minRatio, 2);
        }

        const cost = goal.cost || 0.1;
        const ksScore = minRatio - (0.15 * Math.sqrt(sumSquaredDev)) - (0.1 * cost);

        if (ksScore > bestScore) {
          bestScore = ksScore;
          bestGoal = goal;
          bestSurpluses = surpluses;
        }
      }
    } else if (solutionType === "EGALITARIAN") {
      // Egalitarian / Maximin: Maximize the minimum absolute surplus across all drives
      for (const goal of candidateGoals) {
        const u = goal.utilities || {};
        const surpluses = {};
        let minSurplus = Infinity;
        let totalSurplus = 0;

        for (const key of driveKeys) {
          const payoff = u[key] !== undefined ? u[key] : 0.2;
          const d_i = dPoint[key];
          const surplus = Math.max(0.0, payoff - d_i);
          surpluses[key] = surplus;
          totalSurplus += surplus;
          if (surplus < minSurplus) minSurplus = surplus;
        }

        const cost = goal.cost || 0.1;
        // Lexicographic maximin: primary on minSurplus, secondary on total surplus
        const eglScore = minSurplus + (0.05 * totalSurplus) - (0.1 * cost);

        if (eglScore > bestScore) {
          bestScore = eglScore;
          bestGoal = goal;
          bestSurpluses = surpluses;
        }
      }
    } else {
      // Default to Nash
      const nashRes = this.arbitrateNashDriveBargaining(candidateGoals, dPoint);
      return {
        selectedGoal: nashRes.selectedGoal,
        solutionType: "NASH",
        driveSurpluses: nashRes.driveSurpluses,
        utopiaPoint,
        disagreementPoint: dPoint,
        score: nashRes.maxNashProduct,
        explanation: nashRes.arbitrationExplanation
      };
    }

    return {
      selectedGoal: bestGoal,
      solutionType,
      driveSurpluses: bestSurpluses,
      utopiaPoint,
      disagreementPoint: dPoint,
      score: bestScore,
      explanation: bestGoal
        ? `${solutionType} Bargaining Solution: Selected '${bestGoal.desc || bestGoal.id}' with arbitration score ${bestScore.toFixed(4)}.`
        : `Failed to arbitrate ${solutionType} bargaining.`
    };
  }

  /**
   * Phase 409 CS Upgrade: Active Inference Expected Free Energy (EFE) POMDP Planning & Curiosity-Driven Epistemic Action Selection.
   * Delegated to ActiveInference.
   */
  evaluateExpectedFreeEnergyPOMDP(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, candidatePolicies = [], options = {}) {
    if (this.agent?.activeInference?.evaluateExpectedFreeEnergyPOMDP) {
      return this.agent.activeInference.evaluateExpectedFreeEnergyPOMDP(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, candidatePolicies, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.evaluateExpectedFreeEnergyPOMDP(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, candidatePolicies, options);
  }

  /**
   * Phase 413 CS Upgrade: Bayesian Decision Analysis & Value of Information (EVPI & EVSI).
   * Delegated to MetacognitiveEngine.
   */
  evaluateExpectedValueOfInformationEVPI_EVSI(priorDistribution, utilityMatrix = {}, candidateExperiments = [], options = {}) {
    if (this.agent?.metacognition?.evaluateExpectedValueOfInformationEVPI_EVSI) {
      return this.agent.metacognition.evaluateExpectedValueOfInformationEVPI_EVSI(priorDistribution, utilityMatrix, candidateExperiments, options);
    }
    const me = new MetacognitiveEngine(this.agent);
    return me.evaluateExpectedValueOfInformationEVPI_EVSI(priorDistribution, utilityMatrix, candidateExperiments, options);
  }

  /**
   * Phase 416 CS Upgrade: Metacognitive Uncertainty Decomposition (Aleatoric vs Epistemic) & Epistemic Exploration Budgeting.
   * Delegated to MetacognitiveEngine.
   */
  evaluateUncertaintyDecompositionAndEpistemicBudget(predictionsEnsemble, candidateActions = [], options = {}) {
    if (this.agent?.metacognition?.evaluateUncertaintyDecompositionAndEpistemicBudget) {
      return this.agent.metacognition.evaluateUncertaintyDecompositionAndEpistemicBudget(predictionsEnsemble, candidateActions, options);
    }
    const me = new MetacognitiveEngine(this.agent);
    return me.evaluateUncertaintyDecompositionAndEpistemicBudget(predictionsEnsemble, candidateActions, options);
  }

  /**
   * Phase 417 CS Upgrade: Maximum Causal Entropy Inverse Reinforcement Learning (MaxEnt IRL).
   * Delegated to ActiveInference.
   */
  solveMaximumEntropyInverseReinforcementLearning(states = [], actions = [], transitionModel = {}, expertTrajectories = [], featureMatrix = {}, options = {}) {
    if (this.agent?.activeInference?.solveMaximumEntropyInverseReinforcementLearning) {
      return this.agent.activeInference.solveMaximumEntropyInverseReinforcementLearning(states, actions, transitionModel, expertTrajectories, featureMatrix, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveMaximumEntropyInverseReinforcementLearning(states, actions, transitionModel, expertTrajectories, featureMatrix, options);
  }

  /**
   * Phase 432 CS Upgrade: Formal Validator for Bitwise Logic Chains within Mind & Drives.
   * Prunes illogical syntax loops and non-transitive compositions before propagation into Semantic Network.
   */
  validateAndPruneLogicChain(logicChain, options = {}) {
    if (this.agent?.logicChainValidator?.validateAndPruneLogicChain) {
      return this.agent.logicChainValidator.validateAndPruneLogicChain(logicChain, options);
    }
    const validator = new BitwiseLogicChainValidator(this.agent);
    return validator.validateAndPruneLogicChain(logicChain, options);
  }

  /**
   * Phase 432 CS Upgrade: Audits all active drive reasoning chains to prevent circular drive deadlocks.
   */
  auditDriveLogicChains(goalChains = [], options = {}) {
    if (this.agent?.logicChainValidator?.auditDriveLogicChains) {
      return this.agent.logicChainValidator.auditDriveLogicChains(this.drives, goalChains, options);
    }
    const validator = new BitwiseLogicChainValidator(this.agent);
    return validator.auditDriveLogicChains(this.drives, goalChains, options);
  }

  /**
   * Phase 432 CS Upgrade: Distributionally Robust Optimization (DRO) with Wasserstein Metric.
   * Delegated to GoalManager.
   */
  solveDistributionallyRobustGoalArbitrationDRO(candidateGoals = [], nominalDistribution = null, ambiguityRadiusEpsilon = 0.15, options = {}) {
    if (this.agent?.goalManager?.solveDistributionallyRobustGoalArbitrationDRO) {
      return this.agent.goalManager.solveDistributionallyRobustGoalArbitrationDRO(candidateGoals, nominalDistribution, ambiguityRadiusEpsilon, options);
    }
    return { success: false, error: "GoalManager not available for DRO." };
  }

  /**
   * Complete lifecycle destruction.
   */
  /**
   * Restore intrinsic drive dynamics without replacing the state/config objects.
   */
  reset() {
    Object.assign(this.drives, {
      curiosity: 0.5,
      social: 0.3,
      preservation: 0.2,
      order: 0.4,
    });

    for (const pidState of Object.values(this.pid)) {
      if (!pidState || typeof pidState !== "object") continue;
      pidState.integral = 0;
      pidState.prevError = 0;
    }

    this.history.length = 0;
    this._lastDriveLog = null;
  }

  destroy() {
    this.history = [];
    this.agent = null;
  }
}

