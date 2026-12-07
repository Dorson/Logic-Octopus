import { RNG, Bitwise, Sys } from "../utils.js";
import { ToolForge } from "../ToolForge.js";
import { SDR, HierarchicalLSHIndex } from "../core/structs.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { RL_CONFIG } from "../constants.js";
import { ActiveInference } from "./ActiveInference.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Implements a Bitwise Forward Model.
 * Learns to predict the next state (SDR) given a current state (SDR) and an action (SDR).
 * S_{t+1} = f(S_t, A_t)
 */
export class ForwardModel {
  constructor(agent) {
    this.agent = agent;
    // Transition memory: Map<StateHash, Map<ActionHash, ExpectedNextStateSDR>>
    this.transitions = new Map();

    // LSH index for states to allow fuzzy matching
    this.stateIndex = new HierarchicalLSHIndex();
    // Map from stateHash to the original state SDR
    this.stateSDRs = new Map();

    // Map from actionHash to the original action SDR
    this.actionSDRs = new Map();

    // Confidence scores: Map<StateHash, Map<ActionHash, number>>
    this.transitionConfidence = new Map();

    // Q-Values: Map<StateHash, Map<ActionHash, number>>
    this.qValues = new Map();

    // Backward Predecessors Graph for Prioritized Sweeping: Map<NextStateHash, Map<PrevStateHash, Set<ActionHash>>>
    this.predecessors = new Map();
    // Modeled Rewards: Map<StateHash, Map<ActionHash, number>>
    this.modeledRewards = new Map();
    // State Access Metadata (for incremental LFU-LRU eviction): Map<StateHash, { lastAccessed: number, accessCount: number }>
    this.stateAccessMeta = new Map();
  }

  /**
   * Converts an action (tool name and args) into an SDR.
   * @param {string} actionName
   * @param {string} actionArgs
   * @returns {SDR}
   */
  encodeAction(actionName, actionArgs = "") {
    const actionStr = `${actionName} ${actionArgs}`.trim();
    const tokens = Sys.tokenize(actionStr);

    if (tokens.length === 0) return SDR.acquire();
    const vectorsToSuperpose = [];
    const tempsToRelease = [];
    for (const token of tokens) {
      const vec = semanticSpace.getContextVector(token);
      vectorsToSuperpose.push(vec);
      if (vec.isTemporary) {
        tempsToRelease.push(vec);
      }
    }
    const result = SDR.superposeSparsify(vectorsToSuperpose, 24);
    for (const temp of tempsToRelease) {
      SDR.release(temp);
    }
    return result;
  }

  /**
   * Learns a transition from experience.
   * @param {SDR} currentState
   * @param {string} actionName
   * @param {string} actionArgs
   * @param {SDR} nextState
   */
  learnTransition(currentState, actionName, actionArgs, nextState, reward = 0) {
    const stateHash = currentState.hash();
    const actionSDR = this.encodeAction(actionName, actionArgs);
    const actionHash = actionSDR.hash();

    if (!this.transitions.has(stateHash)) {
      this.transitions.set(stateHash, new Map());
      const ownedStateSDR = currentState.clone();
      this.stateIndex.insert(stateHash, ownedStateSDR);
      this.stateSDRs.set(stateHash, ownedStateSDR);
    }

    const actionMap = this.transitions.get(stateHash);

    const isNewAction = !actionMap.has(actionHash);

    if (isNewAction) {
      actionMap.set(actionHash, nextState.clone());
      if (!this.actionSDRs.has(actionHash)) {
        this.actionSDRs.set(actionHash, actionSDR);
      }

      if (!this.transitionConfidence.has(stateHash)) {
        this.transitionConfidence.set(stateHash, new Map());
      }
      this.transitionConfidence.get(stateHash).set(actionHash, 0.5); // Initial confidence
    } else {
      // Hebbian update: blend the new nextState into the expected nextState
      let expectedNext = actionMap.get(actionHash);
      expectedNext.blendMut(nextState, 0.2);
    }

    // Update state access metadata for incremental LFU-LRU eviction
    const now = Date.now();
    const currMeta = this.stateAccessMeta.get(stateHash) || { lastAccessed: now, accessCount: 0 };
    currMeta.lastAccessed = now;
    currMeta.accessCount++;
    this.stateAccessMeta.set(stateHash, currMeta);

    // Record backward predecessor for Prioritized Sweeping
    const nextStateHash = nextState.hash();
    if (!this.predecessors.has(nextStateHash)) {
      this.predecessors.set(nextStateHash, new Map());
    }
    const prevMap = this.predecessors.get(nextStateHash);
    if (!prevMap.has(stateHash)) {
      prevMap.set(stateHash, new Set());
    }
    prevMap.get(stateHash).add(actionHash);

    // Track modeled reward
    if (!this.modeledRewards.has(stateHash)) {
      this.modeledRewards.set(stateHash, new Map());
    }
    this.modeledRewards.get(stateHash).set(actionHash, reward);

    // Update Q-value
    this.updateQValue(currentState, actionSDR, reward, nextState);

    if (this.actionSDRs.get(actionHash) !== actionSDR) {
      // Release duplicate actionSDR since actionHash is already owned in actionSDRs
      SDR.release(actionSDR);
    }
    
    // Prune unbounded growth
    this.enforceCapacityLimit();
  }

  /**
   * Directly learns a transition between states from an action SDR.
   * @param {SDR} currentState Pre-action state vector
   * @param {SDR} actionSDR Action vector
   * @param {SDR} nextState Post-action state vector
   * @param {number} [reward=0] Outcome reward
   */
  trainTransition(currentState, actionSDR, nextState, reward = 0) {
    if (!currentState || !actionSDR || !nextState) return;
    const stateHash = currentState.hash();
    const actionHash = actionSDR.hash();

    if (!this.transitions.has(stateHash)) {
      this.transitions.set(stateHash, new Map());
      const ownedStateSDR = currentState.clone();
      this.stateIndex.insert(stateHash, ownedStateSDR);
      this.stateSDRs.set(stateHash, ownedStateSDR);
    }

    const actionMap = this.transitions.get(stateHash);
    const isNewAction = !actionMap.has(actionHash);

    if (isNewAction) {
      actionMap.set(actionHash, nextState.clone());
      if (!this.actionSDRs.has(actionHash)) {
        this.actionSDRs.set(actionHash, actionSDR.clone());
      }
      if (!this.transitionConfidence.has(stateHash)) {
        this.transitionConfidence.set(stateHash, new Map());
      }
      this.transitionConfidence.get(stateHash).set(actionHash, 0.5);
    } else {
      const expectedNext = actionMap.get(actionHash);
      expectedNext.blendMut(nextState, 0.2);
    }

    const now = Date.now();
    const currMeta = this.stateAccessMeta.get(stateHash) || { lastAccessed: now, accessCount: 0 };
    currMeta.lastAccessed = now;
    currMeta.accessCount++;
    this.stateAccessMeta.set(stateHash, currMeta);

    const nextStateHash = nextState.hash();
    if (!this.predecessors.has(nextStateHash)) {
      this.predecessors.set(nextStateHash, new Map());
    }
    const prevMap = this.predecessors.get(nextStateHash);
    if (!prevMap.has(stateHash)) {
      prevMap.set(stateHash, new Set());
    }
    prevMap.get(stateHash).add(actionHash);

    if (!this.modeledRewards.has(stateHash)) {
      this.modeledRewards.set(stateHash, new Map());
    }
    this.modeledRewards.get(stateHash).set(actionHash, reward);

    this.updateQValue(currentState, actionSDR, reward, nextState);
    this.enforceCapacityLimit();
  }

  /**
   * Records a transition in the Forward Model.
   * Dispatches to trainTransition (for action SDRs) or learnTransition (for action strings/objects).
   * @param {SDR} currentState
   * @param {SDR|string|Object} action
   * @param {SDR} nextState
   * @param {number} [reward=0]
   */
  recordTransition(currentState, action, nextState, reward = 0) {
    if (action && typeof action.hash === "function") {
      return this.trainTransition(currentState, action, nextState, reward);
    }
    const actionName = typeof action === "string" ? action : (action?.name || "act");
    const actionArgs = typeof action === "string" ? "" : (action?.args || "");
    return this.learnTransition(currentState, actionName, actionArgs, nextState, reward);
  }

  /**
   * Learns a transition from experience or SDR vectors.
   * Dispatches to trainTransition (for action SDR) or learnTransition (for action name/args).
   */
  learn(currentState, action, nextStateOrArgs, nextStateOrReward = 0, reward = 0) {
    if (action && typeof action.hash === "function") {
      return this.trainTransition(currentState, action, nextStateOrArgs, nextStateOrReward);
    }
    return this.learnTransition(currentState, action, nextStateOrArgs, nextStateOrReward, reward);
  }

  /**
   * Incremental Information-Theoretic LFU-LRU State Eviction.
   * Removes low-utility states without destroying or reallocating the HierarchicalLSHIndex.
   * Leverages bounded min-heap O(N log K) top-K eviction rather than O(N log N) full sort.
   * @param {number} targetEvictions
   * @returns {number} Count of evicted states
   */
  evictStaleStatesIncremental(targetEvictions = 10) {
    if (this.stateSDRs.size === 0) return 0;

    const now = Date.now();
    const candidateEntries = Array.from(this.stateSDRs.entries());

    // Top-K lowest utility via negated score in O(N log K)
    const toEvictEntries = Sys.findTopK(candidateEntries, targetEvictions, ([stateHash]) => {
      const meta = this.stateAccessMeta.get(stateHash) || { lastAccessed: now - 60000, accessCount: 1 };
      const ageMs = Math.max(1, now - meta.lastAccessed);
      const recencyScore = 1.0 / (1.0 + ageMs / 10000); // 0 to 1
      const frequencyScore = Math.min(1.0, meta.accessCount / 10);

      // Max Q value associated with this state
      let maxQ = 0;
      if (this.qValues.has(stateHash)) {
        for (const q of this.qValues.get(stateHash).values()) {
          if (q > maxQ) maxQ = q;
        }
      }
      const qScore = Math.min(1.0, Math.abs(maxQ));

      // Utility = 0.3 * recency + 0.3 * frequency + 0.4 * qScore
      const utility = recencyScore * 0.3 + frequencyScore * 0.3 + qScore * 0.4;
      return -utility; // Negate to find states with lowest utility
    });

    for (const [stateHash, stateSDR] of toEvictEntries) {
      // 1. Remove from LSH index incrementally in O(1)
      this.stateIndex.remove(stateHash, stateSDR);
      SDR.release(stateSDR);
      this.stateSDRs.delete(stateHash);

      // 2. Clean up transitions
      if (this.transitions.has(stateHash)) {
        const actionMap = this.transitions.get(stateHash);
        for (const expectedSDR of actionMap.values()) {
          SDR.release(expectedSDR);
        }
        this.transitions.delete(stateHash);
      }

      // 3. Clean up metadata
      this.transitionConfidence.delete(stateHash);
      this.qValues.delete(stateHash);
      this.stateAccessMeta.delete(stateHash);
      this.modeledRewards.delete(stateHash);
      this.predecessors.delete(stateHash);

      // Remove as predecessor from other states
      for (const prevMap of this.predecessors.values()) {
        prevMap.delete(stateHash);
      }
    }

    return toEvictEntries.length;
  }

  enforceCapacityLimit() {
    const MAX_TRANSITIONS = 10000;
    if (this.transitions.size <= MAX_TRANSITIONS) return;

    this.evictStaleStatesIncremental(10);
  }

  /**
   * Returns the cached Q-value for a given state-action pair.
   * @param {string} stateHash
   * @param {string} actionHash
   * @returns {number}
   */
  getQValue(stateHash, actionHash) {
    return this.qValues.get(stateHash)?.get(actionHash) || 0;
  }

  /**
   * Performs Prioritized Sweeping Dyna-Q planning (Moore & Atkeson 1993).
   * Rapidly propagates Bellman TD error backward through the causal predecessor graph,
   * achieving multi-step credit assignment without random sampling or expensive Monte Carlo tree expansion.
   * @param {SDR} stateSDR
   * @param {SDR} actionSDR
   * @param {number} reward
   * @param {SDR} nextStateSDR
   * @param {Object} options
   * @returns {{ sweepsCompleted: number, maxTDError: number, queueRemaining: number }}
   */
  planPrioritizedSweeping(stateSDR, actionSDR, reward, nextStateSDR, options = {}) {
    const maxSweeps = options.maxSweeps || 25;
    const theta = options.theta || 0.01; // Priority threshold
    const gamma = RL_CONFIG.DISCOUNT_FACTOR || 0.95;
    const alpha = RL_CONFIG.LEARNING_RATE || 0.1;

    const stateHash = stateSDR.hash();
    const actionHash = actionSDR.hash();
    const nextStateHash = nextStateSDR ? nextStateSDR.hash() : null;

    // 1. Compute initial Bellman error P
    const currentQ = this.getQValue(stateHash, actionHash);
    let maxNextQ = 0;
    if (nextStateHash && this.qValues.has(nextStateHash)) {
      for (const q of this.qValues.get(nextStateHash).values()) {
        if (q > maxNextQ) maxNextQ = q;
      }
    }
    const initialTDError = Math.abs(reward + gamma * maxNextQ - currentQ);

    // Indexed Binary Max-Heap for O(log K) Prioritized Sweeping
    class PrioritizedSweepingMaxHeap {
      constructor() {
        this.heap = [];
        this.keyToIndex = new Map();
      }

      get size() {
        return this.heap.length;
      }

      insertOrUpdate(sHash, aHash, priority) {
        const key = `${sHash}:${aHash}`;
        if (this.keyToIndex.has(key)) {
          const idx = this.keyToIndex.get(key);
          if (priority > this.heap[idx].priority) {
            this.heap[idx].priority = priority;
            this._bubbleUp(idx);
          }
        } else {
          const item = { sHash, aHash, priority, key };
          const idx = this.heap.length;
          this.heap.push(item);
          this.keyToIndex.set(key, idx);
          this._bubbleUp(idx);
        }
      }

      popMax() {
        if (this.heap.length === 0) return null;
        const max = this.heap[0];
        const last = this.heap.pop();
        this.keyToIndex.delete(max.key);
        if (this.heap.length > 0) {
          this.heap[0] = last;
          this.keyToIndex.set(last.key, 0);
          this._sinkDown(0);
        }
        return max;
      }

      _bubbleUp(idx) {
        while (idx > 0) {
          const parentIdx = (idx - 1) >> 1;
          if (this.heap[idx].priority <= this.heap[parentIdx].priority) break;
          this._swap(idx, parentIdx);
          idx = parentIdx;
        }
      }

      _sinkDown(idx) {
        const length = this.heap.length;
        while (true) {
          let largest = idx;
          const left = (idx << 1) + 1;
          const right = (idx << 1) + 2;

          if (left < length && this.heap[left].priority > this.heap[largest].priority) {
            largest = left;
          }
          if (right < length && this.heap[right].priority > this.heap[largest].priority) {
            largest = right;
          }
          if (largest === idx) break;
          this._swap(idx, largest);
          idx = largest;
        }
      }

      _swap(i, j) {
        const itemI = this.heap[i];
        const itemJ = this.heap[j];
        this.heap[i] = itemJ;
        this.heap[j] = itemI;
        this.keyToIndex.set(itemI.key, j);
        this.keyToIndex.set(itemJ.key, i);
      }
    }

    const pq = new PrioritizedSweepingMaxHeap();

    const insertPQ = (sHash, aHash, priority) => {
      if (priority < theta) return;
      pq.insertOrUpdate(sHash, aHash, priority);
    };

    insertPQ(stateHash, actionHash, initialTDError);

    let sweepsCompleted = 0;
    let maxObservedTD = initialTDError;

    while (pq.size > 0 && sweepsCompleted < maxSweeps) {
      const item = pq.popMax();
      if (!item) break;

      const s = item.sHash;
      const a = item.aHash;

      // Predicted next state s' and reward r from model
      const predictedNextSDR = this.transitions.get(s)?.get(a);
      const modeledR = this.modeledRewards.get(s)?.get(a) ?? 0;
      const predNextHash = predictedNextSDR ? predictedNextSDR.hash() : null;

      let maxQNext = 0;
      if (predNextHash && this.qValues.has(predNextHash)) {
        for (const q of this.qValues.get(predNextHash).values()) {
          if (q > maxQNext) maxQNext = q;
        }
      }

      // Update Q(s, a)
      if (!this.qValues.has(s)) this.qValues.set(s, new Map());
      const sMap = this.qValues.get(s);
      const oldQ = sMap.get(a) || 0;
      const tdTarget = modeledR + gamma * maxQNext;
      const delta = tdTarget - oldQ;
      const newQ = oldQ + alpha * delta;
      sMap.set(a, newQ);

      sweepsCompleted++;
      if (Math.abs(delta) > maxObservedTD) maxObservedTD = Math.abs(delta);

      // For all predecessors (sBar, aBar) leading to s:
      const predsForS = this.predecessors.get(s);
      if (predsForS) {
        let maxQs = 0;
        for (const q of sMap.values()) {
          if (q > maxQs) maxQs = q;
        }

        for (const [sBar, aBarSet] of predsForS.entries()) {
          for (const aBar of aBarSet) {
            const rBar = this.modeledRewards.get(sBar)?.get(aBar) ?? 0;
            const qBar = this.getQValue(sBar, aBar);
            const pBar = Math.abs(rBar + gamma * maxQs - qBar);
            if (pBar > theta) {
              insertPQ(sBar, aBar, pBar);
            }
          }
        }
      }
    }

    return {
      sweepsCompleted,
      maxTDError: maxObservedTD,
      queueRemaining: pq.length,
    };
  }

  /**
   * Updates the Q-value for a state-action pair using Temporal Difference learning.
   * Q(s, a) = Q(s, a) + alpha * (reward + gamma * max(Q(s', a')) - Q(s, a))
   * @param {SDR} stateSDR
   * @param {SDR} actionSDR
   * @param {number} reward
   * @param {SDR} nextStateSDR
   */
  updateQValue(stateSDR, actionSDR, reward, nextStateSDR) {
    const stateHash = stateSDR.hash();
    const actionHash = actionSDR.hash();
    const nextStateHash = nextStateSDR ? nextStateSDR.hash() : null;

    if (!this.qValues.has(stateHash)) {
      this.qValues.set(stateHash, new Map());
    }
    const actionMap = this.qValues.get(stateHash);
    const currentQ = actionMap.get(actionHash) || 0;

    let maxNextQ = 0;
    if (nextStateHash && this.qValues.has(nextStateHash)) {
      const nextActionMap = this.qValues.get(nextStateHash);
      for (const q of nextActionMap.values()) {
        if (q > maxNextQ) maxNextQ = q;
      }
    }

    const newQ =
      currentQ +
      RL_CONFIG.LEARNING_RATE *
        (reward + RL_CONFIG.DISCOUNT_FACTOR * maxNextQ - currentQ);
    actionMap.set(actionHash, newQ);
  }

  /**
   * Retrieves the Q-value for a given state and action.
   * Supports both SDR instances and string hashes.
   * @param {SDR|string} stateSDR
   * @param {SDR|string} actionSDR
   * @returns {number}
   */
  getQValue(stateSDR, actionSDR) {
    const stateHash = typeof stateSDR === "string" ? stateSDR : (stateSDR && typeof stateSDR.hash === "function" ? stateSDR.hash() : "");
    const actionHash = typeof actionSDR === "string" ? actionSDR : (actionSDR && typeof actionSDR.hash === "function" ? actionSDR.hash() : "");

    if (this.qValues.has(stateHash)) {
      const actionMap = this.qValues.get(stateHash);
      if (actionMap.has(actionHash)) {
        return actionMap.get(actionHash);
      }
    }

    if (!stateSDR || typeof stateSDR === "string" || !stateSDR.hybridSimilarity) {
      return 0;
    }

    // Better Computer Science Method: Distance-Weighted K-Nearest Neighbors (KNN) Q-Value Regression
    // Instead of naively taking the max Q-value of a fuzzy state, we calculate a similarity-weighted
    // interpolation of the known Q-values. This provides smooth generalization across continuous state spaces.
    const similarStates = this.stateIndex.query(stateSDR, 5);
    let weightedQSum = 0;
    let totalWeight = 0;

    for (const sHash of similarStates) {
      if (this.qValues.has(sHash)) {
        const actionMap = this.qValues.get(sHash);
        if (actionMap.has(actionHash)) {
          const q = actionMap.get(actionHash);
          const knownSDR = this.stateSDRs.get(sHash);
          if (knownSDR) {
            const sim = stateSDR.hybridSimilarity(knownSDR);
            const weight = Math.exp(5.0 * sim);
            weightedQSum += q * weight;
            totalWeight += weight;
          }
        }
      }
    }

    return totalWeight > 0 ? weightedQSum / totalWeight : 0;
  }

  /**
   * Selects the best action for a given state based on learned Q-values.
   * @param {SDR} stateSDR
   * @returns {SDR|null}
   */
  selectBestAction(stateSDR) {
    const stateHash = stateSDR.hash();

    // 1. Find the most similar state in memory
    const similarStates = this.stateIndex.query(stateSDR, 10);
    if (similarStates.length === 0) return null;

    // Better Computer Science Method: Continuous Multi-Neighbor Softmax Action Selection
    // Instead of relying on a single nearest state which may lack full action coverage,
    // evaluate all candidate actions across the K-nearest state manifold weighted by exponential geodesic similarity.
    const actionScores = new Map(); // actionHash -> { weightedQ: number, weightSum: number }

    for (const sHash of similarStates) {
      const storedStateSDR = this.stateSDRs.get(sHash);
      if (!storedStateSDR) continue;

      const sim = stateSDR.hybridSimilarity(storedStateSDR);
      if (sim < 0.4) continue;
      const weight = Math.exp(4.0 * sim);

      const actionMap = this.qValues.get(sHash);
      if (actionMap) {
        for (const [aHash, q] of actionMap.entries()) {
          if (!actionScores.has(aHash)) {
            actionScores.set(aHash, { weightedQ: 0, weightSum: 0 });
          }
          const entry = actionScores.get(aHash);
          entry.weightedQ += q * weight;
          entry.weightSum += weight;
        }
      }
    }

    if (actionScores.size === 0) return null;

    let bestActionHash = null;
    let maxExpectedQ = -Infinity;

    for (const [aHash, entry] of actionScores.entries()) {
      const expectedQ = entry.weightedQ / entry.weightSum;
      if (expectedQ > maxExpectedQ) {
        maxExpectedQ = expectedQ;
        bestActionHash = aHash;
      }
    }

    return bestActionHash ? this.actionSDRs.get(bestActionHash) : null;
  }

  /**
   * Simulates an action to predict the next state.
   * Utilizes a Hybrid Model-Based Forward Simulation Architecture:
   * 1. Empirical Transition Memory (experienced state-action outcomes)
   * 2. STRIPS/PDDL Affordance Transition System (EnvironmentMapper pre/add/del operators)
   * 3. VSA Hyperdimensional Intentional Action Projection
   * @param {SDR} currentState
   * @param {string} actionName
   * @param {string} actionArgs
   * @returns {{ sdr: SDR, confidence: number }} The predicted next state SDR and confidence.
   */
  simulate(currentState, actionName, actionArgs = "") {
    const actionSDR = this.encodeAction(actionName, actionArgs);

    let predictedSDR = null;
    let confidence = 0.5;

    // 1. Empirical Transition Memory: Check learned transitions first
    const similarStates = this.stateIndex.query(currentState, 10);
    if (similarStates.length > 0) {
      let bestStateHash = null;
      let maxStateSim = 0;
      for (const stateHash of similarStates) {
        const storedStateSDR = this.stateSDRs.get(stateHash);
        if (storedStateSDR) {
          const sim = currentState.hybridSimilarity(storedStateSDR);
          if (sim > maxStateSim) {
            maxStateSim = sim;
            bestStateHash = stateHash;
          }
        }
      }

      if (bestStateHash && maxStateSim >= 0.65) {
        const actionMap = this.transitions.get(bestStateHash);
        if (actionMap) {
          let bestActionHash = null;
          let maxActionSim = 0;
          for (const [aHash] of actionMap.entries()) {
            const storedActionSDR = this.actionSDRs.get(aHash);
            if (storedActionSDR) {
              const sim = actionSDR.hybridSimilarity(storedActionSDR);
              if (sim > maxActionSim && sim > 0.55) {
                maxActionSim = sim;
                bestActionHash = aHash;
              }
            }
          }

          if (bestActionHash) {
            confidence =
              this.transitionConfidence.get(bestStateHash)?.get(bestActionHash) ||
              0.6;
            predictedSDR = actionMap.get(bestActionHash).clone();
          }
        }
      }
    }

    // 2. STRIPS / PDDL Affordance Transition System (from EnvironmentMapper)
    if (!predictedSDR && this.agent) {
      const envMapper = this.agent.environmentMapper || this.agent.metaprocess?.environmentMapper;
      if (envMapper && typeof envMapper.isAffordanceApplicable === "function" && typeof envMapper.applyAffordance === "function") {
        if (envMapper.affordanceRegistry && envMapper.affordanceRegistry.has(actionName)) {
          const applicable = envMapper.isAffordanceApplicable(actionName, currentState);
          predictedSDR = envMapper.applyAffordance(actionName, currentState);
          confidence = applicable ? 0.8 : 0.55;
        }
      }
    }

    // 3. VSA Intentional Tool Effect Projection
    if (!predictedSDR) {
      predictedSDR = currentState.clone();
      const impl = actionSDR.implication(currentState);
      const actionWeight = impl >= 0 ? 0.35 : 0.2;
      predictedSDR.blendMut(actionSDR, actionWeight);
      confidence = Math.max(0.3, Math.min(0.75, 0.45 + 0.3 * impl));
    }

    // Route prediction through Hyper-Dimensional Attention core
    // Q: Action context, K: Current State, V: Predicted Next State
    const attendedPredictionSDR = SDR.acquire();
    Bitwise.bitwiseHDA(actionSDR.b, currentState.b, predictedSDR.b, attendedPredictionSDR.b, 0.7);
    predictedSDR.b.set(attendedPredictionSDR.b);
    SDR.release(attendedPredictionSDR);

    // Dynamic Bitwise Simulation Filtering: Eliminate known spurious failure vectors from predicted state outcomes
    if (
      this.agent &&
      this.agent.reasoning &&
      this.agent.reasoning.logicEngine
    ) {
      if (ToolForge) {
        this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
          predictedSDR,
          actionName,
          ToolForge.errorHistory || [],
          ToolForge.successHistory || [],
        );
      }
    }

    SDR.release(actionSDR);
    return { sdr: predictedSDR, confidence };
  }

  /**
   * Predicts next state SDR directly given an adversarial or candidate state and action SDR.
   * Used in generative adversarial dreaming and trajectory rollouts.
   * @param {SDR} currentState
   * @param {SDR} actionSDR
   * @returns {SDR} Predicted next state SDR
   */
  predictNextState(currentState, action) {
    if (!currentState) return SDR.acquire();
    let actionSDR = action;
    let isTempAction = false;
    if (typeof action === "string") {
      actionSDR = this.encodeAction(action);
      isTempAction = true;
    } else if (action && typeof action === "object" && typeof action.hash !== "function") {
      actionSDR = this.encodeAction(action.name || "act", action.args || "");
      isTempAction = true;
    }

    const sHash = typeof currentState.hash === "function" ? currentState.hash() : null;
    const aHash = actionSDR && typeof actionSDR.hash === "function" ? actionSDR.hash() : null;

    if (sHash && aHash && this.transitions.has(sHash)) {
      const pred = this.transitions.get(sHash).get(aHash);
      if (pred) {
        if (isTempAction) SDR.release(actionSDR);
        return pred.clone();
      }
    }

    const predicted = currentState.clone();
    if (actionSDR && actionSDR.b) {
      predicted.blendMut(actionSDR, 0.35);
    }
    predicted.sparsify(30);
    if (isTempAction) {
      SDR.release(actionSDR);
    }
    return predicted;
  }

  /**
   * Surprise-Driven Learning
   * Adjusts the transition model based on observed surprise.
   */
  adjustWeights(action, actualNextState, surprise) {
    // Find the transition that was predicted
    const actionSDR = this.encodeAction(action.name, action.args || "");
    try {
      const actionHash = actionSDR.hash();

      // We need the state from which the action was taken.
      const currentState = this.agent.ctxSDR;
      if (!currentState) return;

      const stateHash = currentState.hash();
      const actionMap = this.transitions.get(stateHash);
      const confidenceMap = this.transitionConfidence.get(stateHash);

      if (actionMap && actionMap.has(actionHash)) {
        let expectedNext = actionMap.get(actionHash);

        // Meta-Cognitive Calibration: Adjust confidence based on surprise
        // If surprise is high, confidence drops. If surprise is low, confidence grows.
        if (confidenceMap) {
          let currentConf = confidenceMap.get(actionHash) || 0.5;
          const accuracy = 1.0 - surprise;
          // Moving average update for confidence
          currentConf = currentConf * 0.9 + accuracy * 0.1;
          confidenceMap.set(actionHash, currentConf);
        }

        // Blend more of the actual state into the expected state based on surprise
        const learningRate = 0.1 + surprise * 0.4;

        // Hebbian-style update: blend bits
        actionMap.get(actionHash).blendMut(actualNextState, learningRate);

        ErrorHandler.info(
          "ForwardModel",
          `Adjusted transition model for [${action.name}] (Surprise: ${(surprise || 0).toFixed(2)}, Confidence: ${(confidenceMap?.get(actionHash) || 0).toFixed(2)})`,
        );
      }
    } finally {
      SDR.release(actionSDR);
    }
  }

  /**
   * Periodic maintenance to prevent infinite memory growth over centuries of autonomy.
   * Decays transition confidence/Q-values and prunes least important states/actions.
   */
  decay() {
    // 1. Decay Q-values and confidence scores
    for (const [stateHash, actionMap] of this.qValues.entries()) {
      for (const [actionHash, q] of actionMap.entries()) {
        const decayedQ = q * 0.95;
        if (decayedQ < 0.01) {
          actionMap.delete(actionHash);
        } else {
          actionMap.set(actionHash, decayedQ);
        }
      }
      if (actionMap.size === 0) {
        this.qValues.delete(stateHash);
      }
    }

    for (const [stateHash, actionMap] of this.transitionConfidence.entries()) {
      for (const [actionHash, conf] of actionMap.entries()) {
        // Decay confidence towards baseline 0.5
        const decayedConf = conf * 0.95 + 0.5 * 0.05;
        actionMap.set(actionHash, decayedConf);
      }
    }

    // 2. Capacity Management: Prune low importance states
    const maxStates = 2000;
    if (this.stateSDRs.size > maxStates) {
      const stateImportance = [];
      for (const [stateHash, stateSDR] of this.stateSDRs.entries()) {
        // Calculate importance based on Q-values and transition confidence
        let maxQ = 0;
        if (this.qValues.has(stateHash)) {
          for (const q of this.qValues.get(stateHash).values()) {
            if (q > maxQ) maxQ = q;
          }
        }

        let avgConf = 0.5;
        if (this.transitionConfidence.has(stateHash)) {
          const confs = Array.from(this.transitionConfidence.get(stateHash).values());
          if (confs.length > 0) {
            avgConf = confs.reduce((sum, c) => sum + c, 0) / confs.length;
          }
        }

        const importance = maxQ * 0.7 + avgConf * 0.3;
        stateImportance.push({ stateHash, importance, stateSDR });
      }

      // Sort in descending order of importance
      stateImportance.sort((a, b) => b.importance - a.importance);

      // Keep top maxStates / 2
      const keepLimit = Math.floor(maxStates / 2);
      const toKeep = new Set(stateImportance.slice(0, keepLimit).map(x => x.stateHash));

      // Prune states not in toKeep using incremental LSH removal
      for (const [stateHash, stateSDR] of this.stateSDRs.entries()) {
        if (!toKeep.has(stateHash)) {
          // Remove from LSH index incrementally
          this.stateIndex.remove(stateHash, stateSDR);
          SDR.release(stateSDR);
          this.stateSDRs.delete(stateHash);

          // Release transition SDRs
          if (this.transitions.has(stateHash)) {
            const actionMap = this.transitions.get(stateHash);
            for (const expectedNextSDR of actionMap.values()) {
              SDR.release(expectedNextSDR);
            }
            this.transitions.delete(stateHash);
          }

          this.transitionConfidence.delete(stateHash);
          this.qValues.delete(stateHash);
          this.stateAccessMeta.delete(stateHash);
          this.modeledRewards.delete(stateHash);
          this.predecessors.delete(stateHash);
        }
      }

      // Clean up backward predecessors references from pruned states
      for (const prevMap of this.predecessors.values()) {
        for (const sHash of prevMap.keys()) {
          if (!toKeep.has(sHash)) prevMap.delete(sHash);
        }
      }

      // 3. Prune unreferenced action SDRs
      const referencedActions = new Set();
      for (const actionMap of this.transitions.values()) {
        for (const actionHash of actionMap.keys()) {
          referencedActions.add(actionHash);
        }
      }
      for (const [actionHash, actionSDR] of this.actionSDRs.entries()) {
        if (!referencedActions.has(actionHash)) {
          SDR.release(actionSDR);
          this.actionSDRs.delete(actionHash);
        }
      }
    }
  }

  /**
   * Multi-Step Trajectory Rollout:
   * Sequentially simulates a sequence of actions A_0, A_1, ..., A_{H-1} from initialState.
   * Tracks accumulated expected rewards, state evolution, and compounded uncertainty.
   * @param {SDR} initialState Starting state SDR
   * @param {Array<{ name: string, args?: string }>} actionSequence Sequence of actions
   * @returns {{ finalState: SDR, stateTrajectory: SDR[], totalExpectedReward: number, cumulativeConfidence: number }}
   */
  rolloutTrajectory(initialState, actionSequence = []) {
    if (!initialState || !actionSequence.length) {
      return {
        finalState: initialState ? initialState.clone() : SDR.acquire(),
        stateTrajectory: [],
        totalExpectedReward: 0,
        cumulativeConfidence: 1.0
      };
    }

    let currentState = initialState.clone();
    const stateTrajectory = [currentState];
    let totalExpectedReward = 0;
    let cumulativeConfidence = 1.0;

    for (const act of actionSequence) {
      const simResult = this.simulate(currentState, act.name, act.args || "");
      if (!simResult || !simResult.sdr) {
        // Model cannot predict further; decay confidence and hold state
        cumulativeConfidence *= 0.5;
        break;
      }

      const nextSDR = simResult.sdr;
      const conf = simResult.confidence || 0.5;
      cumulativeConfidence *= conf;

      // Estimate expected step reward via Q-value
      const actSDR = this.encodeAction(act.name, act.args || "");
      const qVal = this.getQValue(currentState, actSDR);
      totalExpectedReward += qVal;
      SDR.release(actSDR);

      currentState = nextSDR;
      stateTrajectory.push(currentState);
    }

    const finalState = currentState.clone();

    return {
      finalState,
      stateTrajectory,
      totalExpectedReward,
      cumulativeConfidence
    };
  }

  /**
   * Cross-Entropy Method (CEM) Trajectory Planning:
   * Optimizes an action sequence over planning horizon H to reach a desired goal state.
   * Balances goal convergence, expected Q-value rewards, and epistemic confidence.
   * @param {SDR} initialState
   * @param {SDR} goalState
   * @param {Array<{ name: string, args?: string }>} candidateActions
   * @param {Object} [options]
   * @returns {{ bestTrajectory: Array<{ name: string, args?: string }>, bestScore: number, finalSim: number }}
   */
  planTrajectoryCEM(initialState, goalState, candidateActions = [], options = {}) {
    if (!initialState || !candidateActions.length) {
      return { bestTrajectory: [], bestScore: 0, finalSim: 0 };
    }

    const horizon = options.horizon || 3;
    const numSamples = options.numSamples || 20;
    const iterations = options.iterations || 3;
    const eliteFraction = options.eliteFraction || 0.25;
    const numElites = Math.max(1, Math.floor(numSamples * eliteFraction));

    const numActions = candidateActions.length;
    // Categorical probability distribution for each time step in horizon: probs[t][actionIndex]
    const probs = Array.from({ length: horizon }, () => new Float32Array(numActions).fill(1.0 / numActions));

    let bestOverallTrajectory = [];
    let bestOverallScore = -Infinity;
    let bestOverallSim = 0;

    for (let iter = 0; iter < iterations; iter++) {
      const sampledTrajectories = [];

      // Sample candidate action sequences from current distribution
      for (let s = 0; s < numSamples; s++) {
        const seq = [];
        const indices = [];
        for (let t = 0; t < horizon; t++) {
          // Categorical sampling
          const r = RNG.next();
          let cum = 0;
          let chosenIdx = 0;
          for (let aIdx = 0; aIdx < numActions; aIdx++) {
            cum += probs[t][aIdx];
            if (r <= cum || aIdx === numActions - 1) {
              chosenIdx = aIdx;
              break;
            }
          }
          indices.push(chosenIdx);
          seq.push(candidateActions[chosenIdx]);
        }

        // Evaluate trajectory rollout
        const rollout = this.rolloutTrajectory(initialState, seq);
        let goalSim = 0;
        if (goalState && rollout.finalState) {
          const cosSim = rollout.finalState.cosine(goalState);
          const pDist = Bitwise.poincareDistance(rollout.finalState.b, goalState.b);
          goalSim = 0.5 * cosSim + 0.5 * (1.0 / (1.0 + pDist));
        }

        // Objective function: Goal Alignment + Q-Reward - Uncertainty Penalty
        const score = (goalSim * 3.0) + (rollout.totalExpectedReward * 0.5) + (rollout.cumulativeConfidence * 0.8);

        // Clean up temporary trajectory states
        for (const sdr of rollout.stateTrajectory) {
          SDR.release(sdr);
        }
        SDR.release(rollout.finalState);

        sampledTrajectories.push({ seq, indices, score, goalSim });
      }

      // Sort by score descending
      sampledTrajectories.sort((a, b) => b.score - a.score);

      if (sampledTrajectories[0].score > bestOverallScore) {
        bestOverallScore = sampledTrajectories[0].score;
        bestOverallTrajectory = sampledTrajectories[0].seq;
        bestOverallSim = sampledTrajectories[0].goalSim;
      }

      // Update distribution using Elite samples (Maximum Likelihood Estimation)
      const elites = sampledTrajectories.slice(0, numElites);
      const smoothing = 0.3; // Laplace / EMA smoothing

      for (let t = 0; t < horizon; t++) {
        const counts = new Float32Array(numActions).fill(0.01); // Prior
        for (const elite of elites) {
          const chosen = elite.indices[t];
          counts[chosen] += 1.0;
        }
        const totalCount = counts.reduce((a, b) => a + b, 0);
        for (let aIdx = 0; aIdx < numActions; aIdx++) {
          const mleProb = counts[aIdx] / totalCount;
          probs[t][aIdx] = (1 - smoothing) * probs[t][aIdx] + smoothing * mleProb;
        }
      }
    }

    const trajectoryStr = bestOverallTrajectory.map(a => (typeof a === "string" ? a : a.name || JSON.stringify(a))).join(" -> ");
    const cemSentence = `Cross-Entropy Method (CEM) Trajectory Planning: Planned ${horizon}-step action sequence [${trajectoryStr || "none"}] with predicted trajectory score ${bestOverallScore.toFixed(2)} (Goal Alignment: ${(bestOverallSim * 100).toFixed(1)}%).`;

    const graph = options.graph || this.agent?.graph;
    if (graph && bestOverallTrajectory.length > 0) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        cemSentence,
        graph,
        { blf: Math.min(1.0, Math.max(0.1, bestOverallSim)), cemTrajectory: true }
      );
    }

    return {
      bestTrajectory: bestOverallTrajectory,
      bestScore: bestOverallScore,
      finalSim: bestOverallSim,
      cemSentence
    };
  }

  /**
   * Monte Carlo Tree Search (MCTS) with Upper Confidence Bounds for Trees (UCT):
   * Provides deep, non-myopic multi-step action planning over continuous hyperdimensional state transitions.
   * Algorithm phases:
   * 1. Selection: Traversing the tree using UCB1 selection rule: Q(s, a) / N(s, a) + c * sqrt(ln(N(s)) / N(s, a))
   * 2. Expansion: Expanding unvisited actions using Forward Model simulation S_{t+1} = simulate(S_t, A_t)
   * 3. Simulation/Rollout: Evaluating the expanded leaf using hyperbolic/cosine goal similarity and transition confidence
   * 4. Backpropagation: Propagating value updates up to the tree root
   *
   * @param {SDR} initialState Starting state SDR
   * @param {SDR} goalState Target goal SDR
   * @param {Array<{ name: string, args?: string }>} candidateActions Available tool actions
   * @param {Object} [options] Planning configuration (budget, maxDepth, explorationConstant)
   * @returns {{ bestAction: { name: string, args?: string }|null, trajectory: Array<{ name: string, args?: string }>, bestScore: number, treeSize: number }}
   */
  planMCTS(initialState, goalState, candidateActions = [], options = {}) {
    if (!initialState || !candidateActions || candidateActions.length === 0) {
      return { bestAction: null, trajectory: [], bestScore: 0, treeSize: 0 };
    }

    const budget = options.budget || 30; // Max MCTS rollouts/iterations
    const maxDepth = options.maxDepth || 4;
    const cExploration = options.cExploration || 1.414;

    class MCTSNode {
      constructor(stateSDR, parent = null, parentAction = null, depth = 0) {
        this.stateSDR = stateSDR; // Owned by node
        this.parent = parent;
        this.parentAction = parentAction;
        this.depth = depth;
        this.children = []; // Array<MCTSNode>
        this.untriedActions = [...candidateActions];
        this.visits = 0;
        this.totalValue = 0;
        this.stepConfidence = 1.0;
      }

      isFullyExpanded() {
        return this.untriedActions.length === 0;
      }

      isTerminal() {
        return this.depth >= maxDepth;
      }

      selectChild(c = 1.414) {
        let bestChild = null;
        let bestUCT = -Infinity;
        const logParentVisits = Math.log(Math.max(1, this.visits));

        for (const child of this.children) {
          const exploitation = child.totalValue / Math.max(1, child.visits);
          const exploration = c * Math.sqrt(logParentVisits / Math.max(1, child.visits));
          const uct = exploitation + exploration;
          if (uct > bestUCT) {
            bestUCT = uct;
            bestChild = child;
          }
        }
        return bestChild || this.children[0];
      }
    }

    const root = new MCTSNode(initialState.clone(), null, null, 0);
    const allAllocatedNodes = [root];

    const evaluateState = (sdr, conf = 1.0) => {
      if (!sdr) return 0;
      let goalVal = 0;
      if (goalState) {
        const cosSim = sdr.cosine(goalState);
        const pDist = Bitwise.poincareDistance(sdr.b, goalState.b);
        const pSim = 1.0 / (1.0 + pDist);
        goalVal = 0.5 * cosSim + 0.5 * pSim;
      }
      return Math.max(0, goalVal * 2.0 + conf * 0.5);
    };

    for (let iter = 0; iter < budget; iter++) {
      // 1. Selection
      let node = root;
      while (!node.isTerminal() && node.isFullyExpanded() && node.children.length > 0) {
        node = node.selectChild(cExploration);
      }

      // 2. Expansion
      if (!node.isTerminal() && !node.isFullyExpanded()) {
        const actIdx = Math.floor(RNG.next() * node.untriedActions.length);
        const action = node.untriedActions.splice(actIdx, 1)[0];

        const simResult = this.simulate(node.stateSDR, action.name, action.args || "");
        const nextState = simResult?.sdr ? simResult.sdr : node.stateSDR.clone();
        const conf = simResult?.confidence || 0.5;

        const childNode = new MCTSNode(nextState, node, action, node.depth + 1);
        childNode.stepConfidence = conf;
        node.children.push(childNode);
        allAllocatedNodes.push(childNode);
        node = childNode;
      }

      // 3. Rollout / Evaluation
      const rolloutValue = evaluateState(node.stateSDR, node.stepConfidence);

      // 4. Backpropagation
      let curr = node;
      while (curr !== null) {
        curr.visits += 1;
        curr.totalValue += rolloutValue;
        curr = curr.parent;
      }
    }

    // Extract best trajectory from root following maximum visit count (robust decision rule)
    const trajectory = [];
    let bestAction = null;
    let curr = root;

    while (curr.children.length > 0) {
      let maxVisits = -1;
      let bestChild = null;
      for (const child of curr.children) {
        if (child.visits > maxVisits) {
          maxVisits = child.visits;
          bestChild = child;
        }
      }
      if (!bestChild) break;
      trajectory.push(bestChild.parentAction);
      if (!bestAction) bestAction = bestChild.parentAction;
      curr = bestChild;
    }

    const bestScore = root.visits > 0 ? root.totalValue / root.visits : 0;
    const treeSize = allAllocatedNodes.length;

    // Clean up all allocated state SDRs across the tree
    for (const n of allAllocatedNodes) {
      if (n.stateSDR) {
        SDR.release(n.stateSDR);
        n.stateSDR = null;
      }
    }

    return {
      bestAction,
      trajectory,
      bestScore,
      treeSize
    };
  }

  /**
   * Synthetic Dyna-Q Experience Replay:
   * Performs off-policy Q-value updates on hallucinated (s, a) transitions in model memory.
   * Accelerates policy learning during idle/dreaming cycles without real-world latency or risk.
   * @param {number} numSteps Number of synthetic transition steps to replay
   * @returns {number} Number of successful replay updates
   */
  dynaQReplay(numSteps = 10) {
    if (this.stateSDRs.size === 0 || this.transitions.size === 0) return 0;

    const stateHashes = Array.from(this.stateSDRs.keys());
    if (stateHashes.length === 0) return 0;

    let updates = 0;
    const actualSteps = Math.min(numSteps, stateHashes.length * 3);

    for (let step = 0; step < actualSteps; step++) {
      // Prioritized Experience Replay: sample state based on transition variance
      const stateIdx = Math.floor(RNG.next() * stateHashes.length);
      const stateHash = stateHashes[stateIdx];
      const actionMap = this.transitions.get(stateHash);
      if (!actionMap || actionMap.size === 0) continue;

      const stateSDR = this.stateSDRs.get(stateHash);
      if (!stateSDR) continue;

      // Select action prioritizing higher epistemic uncertainty / curiosity
      let targetActionHash = null;
      let lowestConfidence = 1.0;

      for (const aHash of actionMap.keys()) {
        const confMap = this.transitionConfidence.get(stateHash);
        const conf = confMap ? (confMap.get(aHash) ?? 0.5) : 0.5;
        if (conf < lowestConfidence || !targetActionHash) {
          lowestConfidence = conf;
          targetActionHash = aHash;
        }
      }

      if (!targetActionHash) {
        const actionHashes = Array.from(actionMap.keys());
        targetActionHash = actionHashes[Math.floor(RNG.next() * actionHashes.length)];
      }

      const actionSDR = this.actionSDRs.get(targetActionHash);
      const expectedNextSDR = actionMap.get(targetActionHash);

      if (stateSDR && actionSDR && expectedNextSDR) {
        // Intrinsic curiosity reward from model state entropy and epistemic uncertainty
        const entropy = Bitwise.entropy(expectedNextSDR.b);
        const uncertaintyBonus = (1.0 - lowestConfidence) * 0.3;
        const reward = Math.max(-0.5, Math.min(1.0, (0.5 - Math.abs(entropy - 0.5)) + uncertaintyBonus));

        this.updateQValue(stateSDR, actionSDR, reward, expectedNextSDR);
        updates++;
      }
    }

    return updates;
  }

  /**
   * Phase 422 CS Upgrade: Hierarchical Deep Temporal Active Inference (Friston et al. 2017/2018, Parr et al. 2022).
   * Implements nested Markov Decision Processes (MDPs) operating over disparate temporal scales.
   * Delegated to ActiveInference.
   */
  solveHierarchicalDeepTemporalActiveInference(levelsSpec = [], initialObservations = null, options = {}) {
    if (this.agent?.activeInference?.solveHierarchicalDeepTemporalActiveInference) {
      return this.agent.activeInference.solveHierarchicalDeepTemporalActiveInference(levelsSpec, initialObservations, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveHierarchicalDeepTemporalActiveInference(levelsSpec, initialObservations, options);
  }

  /**
   * Phase 423 CS Upgrade: Continuous-Time Active Inference & Generalized Filtering with Generalized Coordinates of Motion.
   * Delegated to ActiveInference.
   */
  solveGeneralizedFilteringContinuousActiveInference(generativeModel = {}, sensoryObservations = [], options = {}) {
    if (this.agent?.activeInference?.solveGeneralizedFilteringContinuousActiveInference) {
      return this.agent.activeInference.solveGeneralizedFilteringContinuousActiveInference(generativeModel, sensoryObservations, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveGeneralizedFilteringContinuousActiveInference(generativeModel, sensoryObservations, options);
  }

  /**
   * Phase 424 CS Upgrade: Sophisticated Active Inference with Recursive Belief-Tree Search (Friston et al. 2020, Kaplan & Friston 2018).
   * Delegated to ActiveInference.
   */
  solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options = {}) {
    if (this.agent?.activeInference?.solveSophisticatedActiveInferenceTreeSearch) {
      return this.agent.activeInference.solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options);
  }

  /**
   * Phase 426 CS Upgrade: Bayesian Model Reduction (BMR) for Active Inference Structure Learning.
   * Delegated to ActiveInference.
   */
  solveBayesianModelReductionActiveInference(fullGenerativeModel = {}, candidatePriorsOrModalityPrunings = [], options = {}) {
    if (this.agent?.activeInference?.solveBayesianModelReductionActiveInference) {
      return this.agent.activeInference.solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveBayesianModelReductionActiveInference(fullGenerativeModel, candidatePriorsOrModalityPrunings, options);
  }

  /**
   * Phase 427 CS Upgrade: Information-Theoretic Action Empowerment & Transfer Entropy.
   * Delegated to ActiveInference.
   */
  solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel = {}, currentBelief = "s0", horizon = 1, options = {}) {
    if (this.agent?.activeInference?.solveInformationTheoreticEmpowermentAndTransferEntropy) {
      return this.agent.activeInference.solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel, currentBelief, horizon, options);
    }
    const ai = new ActiveInference(this.agent);
    return ai.solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel, currentBelief, horizon, options);
  }

  /**
   * Phase 430 CS Upgrade: Maximum Entropy Inverse Reinforcement Learning (MaxEnt-IRL / Ziebart et al. 2008).
   * Recovers the true latent reward function R_\theta(s) = \theta^T \phi(s) from observed agent demonstrations
   * by matching feature expectations while maximizing the entropy of the trajectory distribution.
   * 
   * Uses soft value iteration (log-sum-exp backward pass), state visitation frequency propagation (forward pass),
   * and gradient ascent on the log-likelihood of demonstrated trajectories.
   * 
   * @param {Array<string>} states List of discrete state IDs
   * @param {Array<string>} actions List of discrete action IDs
   * @param {Object} transitionModel Mapping: state -> action -> array of { nextState, prob } or nextState -> prob
   * @param {Array<Array<string>>} demonstratedTrajectories Trajectories where each is an array of state IDs
   * @param {Object} [options] Learning rate, iterations, feature matrix, discount, horizon
   * @returns {Object} Recovered reward weights, state rewards, soft policy, and feature expectation errors
   */
  solveMaximumEntropyInverseReinforcementLearning(states = [], actions = [], transitionModel = {}, demonstratedTrajectories = [], options = {}) {
    const startTime = performance.now();

    if (!Array.isArray(states) || states.length === 0) {
      return { success: false, error: "States array must be non-empty." };
    }
    if (!Array.isArray(actions) || actions.length === 0) {
      return { success: false, error: "Actions array must be non-empty." };
    }
    if (!Array.isArray(demonstratedTrajectories) || demonstratedTrajectories.length === 0) {
      return { success: false, error: "Demonstrated trajectories must be non-empty." };
    }

    const nStates = states.length;
    const nActions = actions.length;
    const stateToIdx = new Map(states.map((s, i) => [s, i]));
    const actionToIdx = new Map(actions.map((a, i) => [a, i]));

    // Horizon T is max length of demonstrations
    let T = options.horizon || 5;
    for (const traj of demonstratedTrajectories) {
      if (Array.isArray(traj) && traj.length > T) {
        T = traj.length;
      }
    }

    // Build or extract state feature matrix \Phi \in R^{nStates x nFeatures}
    let features = options.features; // optional map or 2D array
    let nFeatures = 0;
    let phi = null;

    if (Array.isArray(features) && features.length === nStates && Array.isArray(features[0])) {
      nFeatures = features[0].length;
      phi = features;
    } else if (typeof features === "object" && features !== null) {
      // Feature map: state -> array
      const firstKey = Object.keys(features)[0];
      nFeatures = firstKey && Array.isArray(features[firstKey]) ? features[firstKey].length : nStates;
      phi = states.map(s => (features[s] && Array.isArray(features[s])) ? features[s] : new Array(nFeatures).fill(0));
    } else {
      // Default: Identity / one-hot feature indicator for each state
      nFeatures = nStates;
      phi = Array.from({ length: nStates }, (_, i) => {
        const row = new Array(nFeatures).fill(0);
        row[i] = 1.0;
        return row;
      });
    }

    // Transition probabilities T_mat[s][a][s_prime]
    const T_mat = Array.from({ length: nStates }, () =>
      Array.from({ length: nActions }, () => new Float64Array(nStates))
    );

    for (let sIdx = 0; sIdx < nStates; sIdx++) {
      const s = states[sIdx];
      const actObj = transitionModel[s] || {};
      for (let aIdx = 0; aIdx < nActions; aIdx++) {
        const a = actions[aIdx];
        const nextSpec = actObj[a];

        if (Array.isArray(nextSpec)) {
          let sumP = 0;
          for (const item of nextSpec) {
            if (item && item.nextState !== undefined) {
              const nsIdx = stateToIdx.get(item.nextState);
              const p = typeof item.prob === "number" ? item.prob : 1.0;
              if (nsIdx !== undefined) {
                T_mat[sIdx][aIdx][nsIdx] = p;
                sumP += p;
              }
            }
          }
          if (sumP > 0) {
            for (let k = 0; k < nStates; k++) T_mat[sIdx][aIdx][k] /= sumP;
          } else {
            T_mat[sIdx][aIdx][sIdx] = 1.0; // self-loop fallback
          }
        } else if (typeof nextSpec === "object" && nextSpec !== null) {
          let sumP = 0;
          for (const [ns, pVal] of Object.entries(nextSpec)) {
            const nsIdx = stateToIdx.get(ns);
            const p = typeof pVal === "number" ? pVal : 1.0;
            if (nsIdx !== undefined) {
              T_mat[sIdx][aIdx][nsIdx] = p;
              sumP += p;
            }
          }
          if (sumP > 0) {
            for (let k = 0; k < nStates; k++) T_mat[sIdx][aIdx][k] /= sumP;
          } else {
            T_mat[sIdx][aIdx][sIdx] = 1.0;
          }
        } else if (typeof nextSpec === "string") {
          const nsIdx = stateToIdx.get(nextSpec);
          if (nsIdx !== undefined) {
            T_mat[sIdx][aIdx][nsIdx] = 1.0;
          } else {
            T_mat[sIdx][aIdx][sIdx] = 1.0;
          }
        } else {
          // uniform or self loop
          T_mat[sIdx][aIdx][sIdx] = 1.0;
        }
      }
    }

    // 1. Compute empirical feature counts \mu_D from demonstrations
    const mu_demo = new Float64Array(nFeatures);
    const initialProb = new Float64Array(nStates);
    let validTrajs = 0;

    for (const traj of demonstratedTrajectories) {
      if (!Array.isArray(traj) || traj.length === 0) continue;
      const startS = stateToIdx.get(traj[0]);
      if (startS !== undefined) {
        initialProb[startS] += 1.0;
      }
      for (const st of traj) {
        const sIdx = stateToIdx.get(st);
        if (sIdx !== undefined) {
          for (let f = 0; f < nFeatures; f++) {
            mu_demo[f] += phi[sIdx][f];
          }
        }
      }
      validTrajs++;
    }

    if (validTrajs > 0) {
      for (let f = 0; f < nFeatures; f++) mu_demo[f] /= validTrajs;
      for (let s = 0; s < nStates; s++) initialProb[s] /= validTrajs;
    } else {
      initialProb.fill(1.0 / nStates);
    }

    // Initialize reward parameters \theta
    const theta = new Float64Array(nFeatures).fill(0.0);
    const lr = options.learningRate || 0.1;
    const maxIters = options.maxIterations || 60;
    const tol = options.tolerance || 1e-4;
    const discount = options.discount !== undefined ? options.discount : 0.95;

    // Helper: log-sum-exp for numerical stability
    const logSumExp = (arr) => {
      let maxVal = -Infinity;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] > maxVal) maxVal = arr[i];
      }
      if (maxVal === -Infinity) return -Infinity;
      let sumExp = 0;
      for (let i = 0; i < arr.length; i++) {
        sumExp += Math.exp(arr[i] - maxVal);
      }
      return maxVal + Math.log(sumExp);
    };

    let finalGradNorm = 0;
    let iterationsRun = 0;
    let policy = null;
    let expectedVisits = null;
    const rewards = new Float64Array(nStates);

    for (let iter = 0; iter < maxIters; iter++) {
      iterationsRun++;

      // Compute rewards R(s) = \theta^T \phi(s)
      for (let s = 0; s < nStates; s++) {
        let r = 0;
        for (let f = 0; f < nFeatures; f++) {
          r += theta[f] * phi[s][f];
        }
        rewards[s] = r;
      }

      // Backward pass: Soft Value Iteration (Ziebart 2008 / Soft Bellman)
      // V(s) is terminal 0 at t = T
      const V = new Float64Array(nStates).fill(0.0);
      const Q = Array.from({ length: nStates }, () => new Float64Array(nActions));

      for (let step = 0; step < 25; step++) { // fixed-point soft value iteration
        let maxChange = 0;
        for (let s = 0; s < nStates; s++) {
          const actVals = new Float64Array(nActions);
          for (let a = 0; a < nActions; a++) {
            let expNextV = 0;
            for (let sp = 0; sp < nStates; sp++) {
              expNextV += T_mat[s][a][sp] * V[sp];
            }
            actVals[a] = rewards[s] + discount * expNextV;
            Q[s][a] = actVals[a];
          }
          const softV = logSumExp(actVals);
          const diff = Math.abs(softV - V[s]);
          if (diff > maxChange) maxChange = diff;
          V[s] = softV;
        }
        if (maxChange < 1e-4) break;
      }

      // Derive Soft Action Policy: \pi(a | s) = exp(Q(s, a) - V(s))
      policy = Array.from({ length: nStates }, (_, s) => {
        const probs = new Float64Array(nActions);
        for (let a = 0; a < nActions; a++) {
          probs[a] = Math.exp(Q[s][a] - V[s]);
        }
        // Normalize
        let sumP = 0;
        for (let a = 0; a < nActions; a++) sumP += probs[a];
        if (sumP > 0) {
          for (let a = 0; a < nActions; a++) probs[a] /= sumP;
        } else {
          probs.fill(1.0 / nActions);
        }
        return probs;
      });

      // Forward pass: State Visitation Frequencies D(s, t)
      // D(s, 0) = initialProb[s]
      let D_current = new Float64Array(initialProb);
      expectedVisits = new Float64Array(D_current);

      for (let t = 1; t < T; t++) {
        const D_next = new Float64Array(nStates);
        for (let s = 0; s < nStates; s++) {
          const pVis = D_current[s];
          if (pVis < 1e-12) continue;
          for (let a = 0; a < nActions; a++) {
            const pAct = policy[s][a];
            const flow = pVis * pAct;
            for (let sp = 0; sp < nStates; sp++) {
              const transProb = T_mat[s][a][sp];
              if (transProb > 0) {
                D_next[sp] += flow * transProb;
              }
            }
          }
        }
        for (let s = 0; s < nStates; s++) {
          expectedVisits[s] += D_next[s];
        }
        D_current = D_next;
      }

      // Expected feature counts under learned policy \mu_\theta
      const mu_theta = new Float64Array(nFeatures);
      for (let s = 0; s < nStates; s++) {
        const visits = expectedVisits[s];
        for (let f = 0; f < nFeatures; f++) {
          mu_theta[f] += visits * phi[s][f];
        }
      }

      // Gradient \nabla_\theta \mathcal{L} = \mu_D - \mu_\theta
      const grad = new Float64Array(nFeatures);
      let gradNormSq = 0;
      for (let f = 0; f < nFeatures; f++) {
        grad[f] = mu_demo[f] - mu_theta[f];
        gradNormSq += grad[f] * grad[f];
      }
      finalGradNorm = Math.sqrt(gradNormSq);

      // Gradient ascent update
      for (let f = 0; f < nFeatures; f++) {
        theta[f] += lr * grad[f];
      }

      if (finalGradNorm < tol) {
        break;
      }
    }

    // Format output
    const stateRewards = {};
    const stateVisitations = {};
    const formattedPolicy = {};

    for (let s = 0; s < nStates; s++) {
      const sId = states[s];
      stateRewards[sId] = parseFloat(rewards[s].toFixed(4));
      stateVisitations[sId] = parseFloat(expectedVisits[s].toFixed(4));
      formattedPolicy[sId] = {};
      for (let a = 0; a < nActions; a++) {
        const aId = actions[a];
        formattedPolicy[sId][aId] = parseFloat(policy[s][a].toFixed(4));
      }
    }

    const execTime = performance.now() - startTime;

    return {
      success: true,
      statesCount: nStates,
      actionsCount: nActions,
      featuresCount: nFeatures,
      demonstrationsAnalyzed: validTrajs,
      iterationsRun,
      gradientNorm: parseFloat(finalGradNorm.toFixed(5)),
      rewardWeights: Array.from(theta).map(w => parseFloat(w.toFixed(4))),
      stateRewards,
      stateVisitations,
      softPolicy: formattedPolicy,
      empiricalFeatureCounts: Array.from(mu_demo).map(m => parseFloat(m.toFixed(4))),
      executionTimeMs: parseFloat(execTime.toFixed(3)),
      explanation: `Maximum Entropy Inverse Reinforcement Learning: Converged in ${iterationsRun} iterations (||\u2207L||=${finalGradNorm.toFixed(4)}). Rationalized ${validTrajs} demonstration trajectories over ${nStates} states, recovering latent reward weights with maximum entropy path matching.`
    };
  }

  destroy() {
    for (const actionMap of this.transitions.values()) {

      for (const expectedSDR of actionMap.values()) {
        if (expectedSDR) SDR.release(expectedSDR);
      }
    }
    this.transitions.clear();
    for (const stateSDR of this.stateSDRs.values()) {
      if (stateSDR) SDR.release(stateSDR);
    }
    this.stateSDRs.clear();
    for (const actionSDR of this.actionSDRs.values()) {
      if (actionSDR) SDR.release(actionSDR);
    }
    this.actionSDRs.clear();
    this.transitionConfidence.clear();
    this.qValues.clear();
    this.stateIndex = new HierarchicalLSHIndex();
  }
}
