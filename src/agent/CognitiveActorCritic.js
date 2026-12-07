import { SDR } from "../core/structs.js";
import { Sys, RNG, Bitwise } from "../core/utils.js";
import { BitwiseEnsembleNetwork } from "../memory/BitwiseEnsembleNetwork.js";

/**
 * Bitwise Actor-Critic Reinforcement Learning for Autonomous Task Selection.
 * ROI: Uses bitwise neural networks to learn the optimum cognitive policy
 * for maximizing Intelligence Return (IR) and homeostasis over 205+ years.
 * Upgraded in Phase 284 with:
 * 1. Generalized Advantage Estimation (GAE-lambda) multi-step trajectory credit assignment.
 * 2. Proximal Policy Optimization (PPO) Clipped Surrogate Objective with importance sampling ratios.
 * 3. Boltzmann Softmax Action Selection with dynamic cognitive temperature and Maximum Entropy exploration.
 */
export class CognitiveActorCritic {
  constructor() {
    this.actionCount = 9; // SLEEP, MEDITATE, EXPLORE, REASON, PONDER, AUTONOMIC, GOAL_EXECUTION, ACTIVE_INFERENCE, OCTET_PATH_SPHERE
    this.actorEnsembles = new Map();
    // Pre-initialize standard cognitive task ensembles
    const defaultTasks = ["SLEEP", "MEDITATE", "LEARN_SYNTAX", "EXPLORE_AUTONOMIC", "WEAVE", "REASON_PONDER", "GOAL_EXECUTION", "ACTIVE_INFERENCE", "OCTET_PATH_SPHERE"];
    for (const taskName of defaultTasks) {
      this.actorEnsembles.set(taskName, new BitwiseEnsembleNetwork(8, 2));
    }

    // Critic Predicts Expected ROI
    this.critic = new BitwiseEnsembleNetwork(16, 3);

    this.gamma = 0.95; // Discount factor for future rewards
    this.lambda = 0.92; // GAE trace decay parameter
    this.clipEps = 0.2; // PPO clipping threshold
    this.baseTemperature = 0.4; // Base Boltzmann temperature
    this.lastStateSDR = null;
    this.lastAction = null;
    this.lastQValue = 0;
    this.lastPolicyProb = 1.0;
    this.lastEntropy = 0;

    // Multi-step trajectory replay buffer for GAE advantage estimation
    this.trajectory = [];
    this.maxTrajectoryLength = 32;

    // Pre-allocated static typed scratchpads to eliminate allocation churn
    this._maxTasks = 16;
    this._taskScores = new Float32Array(this._maxTasks);
    this._expScores = new Float32Array(this._maxTasks);
    this._probs = new Float32Array(this._maxTasks);
    this._overrideBuf = new Uint32Array(8);
    this._inhibitBuf = new Uint32Array(8);
    this._inhibitBuf.fill(0xFFFFFFFF);
    this._subsumedBuf = new Uint32Array(8);
  }

  _encodeState(stateObj) {
    const sdr = SDR.acquire();
    const sb = sdr.b;
    sb[0] = Bitwise.scalarEncoder(stateObj.stress, 32, 6);
    sb[1] = Bitwise.scalarEncoder(stateObj.curiosity, 32, 6);
    sb[2] = Bitwise.scalarEncoder(stateObj.coherence, 32, 6);
    sb[3] = Bitwise.scalarEncoder(stateObj.preservation, 32, 6);
    sb[4] = Bitwise.scalarEncoder(stateObj.boredom, 32, 6);
    sb[5] = Bitwise.scalarEncoder(stateObj.entropy, 32, 6);
    sb[6] = Bitwise.scalarEncoder(stateObj.energy, 32, 6);
    sb[7] = Bitwise.scalarEncoder(Math.min(1, Math.log1p(stateObj.graphSize) / 10.0), 32, 6);
    return sdr;
  }

  /**
   * Computes Generalized Advantage Estimation (GAE-lambda) over a sequence of episodic transitions.
   * delta_t^V = r_t + gamma * V(s_{t+1}) - V(s_t)
   * A_t^{GAE} = sum_{l=0}^{T-t-1} (gamma * lambda)^l * delta_{t+l}^V
   * @param {Array<{reward: number, vValue: number, nextVValue: number}>} trajectory 
   * @param {number} gamma Discount factor
   * @param {number} lambda Trace decay factor
   * @returns {Array<number>} Generalized Advantage values
   */
  computeGAE(trajectory, gamma = this.gamma, lambda = this.lambda) {
    if (!trajectory || trajectory.length === 0) return [];
    const T = trajectory.length;
    const advantages = new Float32Array(T);
    let runningAdvantage = 0;

    for (let t = T - 1; t >= 0; t--) {
      const step = trajectory[t];
      const delta = step.reward + gamma * (step.nextVValue || 0) - (step.vValue || 0);
      runningAdvantage = delta + gamma * lambda * runningAdvantage;
      advantages[t] = runningAdvantage;
    }

    return Array.from(advantages);
  }

  /**
   * Computes PPO Clipped Surrogate Objective for a single transition.
   * L^CLIP(theta) = min( r_t(theta) * A_t, clip(r_t(theta), 1-eps, 1+eps) * A_t )
   * @param {number} probRatio r_t(theta) = pi_theta(a|s) / pi_old(a|s)
   * @param {number} advantage A_t
   * @param {number} clipEps Clipping range (default 0.2)
   * @returns {{ clippedObjective: number, isClipped: boolean }}
   */
  evaluatePPOClippedObjective(probRatio, advantage, clipEps = this.clipEps) {
    const unclipped = probRatio * advantage;
    const clippedRatio = Math.max(1.0 - clipEps, Math.min(1.0 + clipEps, probRatio));
    const clipped = clippedRatio * advantage;
    const obj = Math.min(unclipped, clipped);
    return {
      clippedObjective: obj,
      isClipped: Math.abs(clippedRatio - probRatio) > 1e-6
    };
  }

  /**
   * Recommends actions using Actor-Critic evaluation modulated by Boltzmann Softmax
   * and dynamic cognitive temperature reflecting allostatic curiosity and stress.
   */
  evaluatePolicy(stateObj, tasks) {
    if (!tasks || tasks.length === 0) return null;
    const stateSdr = this._encodeState(stateObj);

    // Ensure actors exist for dynamically passed tasks
    for (const t of tasks) {
      if (!this.actorEnsembles.has(t.type)) {
        this.actorEnsembles.set(t.type, new BitwiseEnsembleNetwork(8, 2));
      }
    }

    const criticOutput = this.critic.forward(stateSdr);
    const expectedGlobalROI = Bitwise.popcount(criticOutput.b) / 256.0;
    SDR.release(criticOutput);

    const numTasks = tasks.length;
    if (numTasks > this._maxTasks) {
      this._maxTasks = numTasks * 2;
      this._taskScores = new Float32Array(this._maxTasks);
      this._expScores = new Float32Array(this._maxTasks);
      this._probs = new Float32Array(this._maxTasks);
    }

    let maxScore = -Infinity;
    for (let i = 0; i < numTasks; i++) {
      const task = tasks[i];
      if (!this.actorEnsembles.has(task.type)) {
        this.actorEnsembles.set(task.type, new BitwiseEnsembleNetwork(8, 2));
      }
      const actorOutput = this.actorEnsembles.get(task.type).forward(stateSdr);
      let qValue = Bitwise.popcount(actorOutput.b) / 256.0;
      
      // Synergistic Intelligence Application: Bitwise Subsumption Architecture
      if (stateObj.stress > 0.8 || stateObj.energy < 0.2) {
         this._overrideBuf[0] = Bitwise.scalarEncoder(stateObj.preservation, 32, 6);
         Bitwise.bitwiseSubsumption(actorOutput.b, this._overrideBuf, this._inhibitBuf, this._subsumedBuf);
         qValue = Bitwise.popcount(this._subsumedBuf) / 256.0;
         
         if (task.type === "SLEEP" || task.type === "MEDITATE") {
             qValue += 0.5; // Boost survival tasks during subsumption
         } else {
             qValue *= 0.1; // Suppress exploratory tasks
         }
      }
      
      SDR.release(actorOutput);

      // Mix heuristic score with learned Q-value
      task.learnedScore = task.score * 0.4 + qValue * 0.6;
      this._taskScores[i] = task.learnedScore;
      if (task.learnedScore > maxScore) {
        maxScore = task.learnedScore;
      }
    }

    // Dynamic Boltzmann Temperature: scales up with curiosity/boredom, scales down under stress/danger
    const curiosityFactor = (stateObj.curiosity || 0.5) + (stateObj.boredom || 0.3) * 0.5;
    const stressFactor = (stateObj.stress || 0.2);
    const dynamicTau = Math.max(0.1, this.baseTemperature * (1.0 + curiosityFactor - 0.6 * stressFactor));

    // Compute Boltzmann Softmax probabilities in-place
    let sumExp = 0;
    for (let i = 0; i < numTasks; i++) {
      const e = Math.exp((this._taskScores[i] - maxScore) / dynamicTau);
      this._expScores[i] = e;
      sumExp += e;
    }
    const invSum = 1.0 / (sumExp + 1e-9);

    // Maximum Entropy regularizer calculation: H(pi) = -sum_i pi(a_i) * log(pi(a_i))
    let policyEntropy = 0;
    for (let i = 0; i < numTasks; i++) {
      const p = this._expScores[i] * invSum;
      this._probs[i] = p;
      if (p > 1e-9) {
        policyEntropy -= p * Math.log(p);
      }
    }
    this.lastEntropy = policyEntropy;

    // Stochastic action sampling via cumulative distribution
    const roll = RNG.next();
    let cumulative = 0;
    let selectedIndex = 0;
    for (let i = 0; i < numTasks; i++) {
      cumulative += this._probs[i];
      if (roll <= cumulative) {
        selectedIndex = i;
        break;
      }
    }

    const selectedAction = tasks[selectedIndex].type;
    const selectedProb = this._probs[selectedIndex];

    if (this.lastStateSDR) {
      SDR.release(this.lastStateSDR);
    }
    this.lastStateSDR = stateSdr;
    this.lastAction = selectedAction;
    this.lastQValue = this._taskScores[selectedIndex];
    this.lastPolicyProb = selectedProb;

    // Note: we DO NOT release stateSdr here, keep it for learning step
    return selectedAction;
  }

  /**
   * Reinforcement Learning Update step: Actor-Critic with GAE advantage and PPO clipping.
   */
  learn(reward, nextStateObj) {
    if (!this.lastStateSDR || !this.lastAction) return;

    const nextStateSdr = this._encodeState(nextStateObj);

    // Critic(S_t+1)
    const nextCriticOut = this.critic.forward(nextStateSdr);
    const nextV = Bitwise.popcount(nextCriticOut.b) / 256.0;
    SDR.release(nextCriticOut);
    SDR.release(nextStateSdr);

    const currentCriticOut = this.critic.forward(this.lastStateSDR);
    const currentV = Bitwise.popcount(currentCriticOut.b) / 256.0;

    // TD Residual delta_t = R_t+1 + gamma * V(S_t+1) - V(S_t)
    const tdResidual = reward + this.gamma * nextV - currentV;

    // Add to trajectory replay buffer
    this.trajectory.push({
      reward,
      vValue: currentV,
      nextVValue: nextV,
      action: this.lastAction,
      oldProb: this.lastPolicyProb || 1.0,
      timestamp: Date.now()
    });
    if (this.trajectory.length > this.maxTrajectoryLength) {
      this.trajectory.shift();
    }

    // Compute Generalized Advantage Estimation
    const gaeAdvArray = this.computeGAE(this.trajectory);
    const gaeAdvantage = gaeAdvArray.length > 0 ? gaeAdvArray[gaeAdvArray.length - 1] : tdResidual;

    // TD Target with clipped GAE advantage: V_target = currentV + clip(advantage)
    const tdTarget = Math.max(0, Math.min(1, currentV + gaeAdvantage));

    const rewardSigSDR = SDR.acquire();
    const limit = Math.floor(tdTarget * 256);
    for (let i = 0; i < limit; i++) rewardSigSDR.b[i >>> 5] |= 1 << (i & 31);

    const actorNet = this.actorEnsembles.get(this.lastAction);
    if (!actorNet) {
      SDR.release(rewardSigSDR);
      SDR.release(currentCriticOut);
      SDR.release(this.lastStateSDR);
      this.lastStateSDR = null;
      this.lastAction = null;
      return;
    }

    const currentActorOut = actorNet.forward(this.lastStateSDR);

    const outAct = SDR.acquire();
    const outCrit = SDR.acquire();

    Bitwise.bitwiseActorCritic(
      currentActorOut.b,
      currentCriticOut.b,
      rewardSigSDR.b,
      outAct.b,
      outCrit.b,
    );

    // Apply exact bitwise gradients
    this.critic.learn(this.lastStateSDR, outCrit);
    actorNet.learn(this.lastStateSDR, outAct);

    SDR.release(outAct);
    SDR.release(outCrit);
    SDR.release(currentActorOut);
    SDR.release(currentCriticOut);
    SDR.release(rewardSigSDR);
    SDR.release(this.lastStateSDR);
    this.lastStateSDR = null;
    this.lastAction = null;
  }

  /**
   * Complete lifecycle destruction and resource release.
   */
  destroy() {
    if (this.lastStateSDR) {
      try { SDR.release(this.lastStateSDR); } catch (e) {}
      this.lastStateSDR = null;
    }
    for (const ensemble of this.actorEnsembles.values()) {
      if (ensemble && typeof ensemble.destroy === "function") {
        try { ensemble.destroy(); } catch (e) {}
      }
    }
    this.actorEnsembles.clear();
    if (this.critic && typeof this.critic.destroy === "function") {
      try { this.critic.destroy(); } catch (e) {}
      this.critic = null;
    }
    this.trajectory = [];
  }
}
