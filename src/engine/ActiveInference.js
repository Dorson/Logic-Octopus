import { BitwiseSemanticCloud } from "../intel/BitwiseSemanticCloud.js";
import { SDR, MinHeap } from "../structs.js";
import { bus } from "../bus.js";
import { semanticSpace } from "../core/SemanticSpace.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { BitIntel } from "../BitIntel.js";
import { RNG, Bitwise, Sys } from "../utils.js";
import { ToolForge } from "../ToolForge.js";
import { PredictiveCoding } from "./PredictiveCoding.js";
import { BufferPool } from "../core/BufferPool.js";
import { CognitiveSwarmEngine } from "./CognitiveSwarmEngine.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

/**
 * Implements Bitwise Active Inference (Free Energy Principle).
 * The AI maintains a generative model of expected SDRs.
 * When an observation (SDR) arrives, it calculates "Surprise" (Free Energy).
 * High surprise triggers epistemic actions (curiosity/information gathering).
 */
export class ActiveInference {
  constructor(agent) {
    this.agent = agent;
    this.expectedState = SDR.acquire(); // The predicted next state
    this.transitionMatrix = new Map(); // Maps current SDR hash to expected next SDR
    this.confidenceMatrix = new Map(); // Maps current SDR hash to confidence score
    this.surpriseThreshold = 0.85; // Jaccard distance threshold for high surprise
    this.lastStateHash = null;
    this.lastRelationSDR = null;
    this._errorBuf = new Uint32Array(8); // Zero-allocation buffer for predictive coding
    this.predictiveCoding = new PredictiveCoding(3, agent);
  }

  /**
   * Observes a new state, calculates surprise, and updates the generative model.
   * @param {string} textInput The raw text observation.
   * @returns {object} { surprise: number, epistemicAction: string|null }
   */
  observe(textInput) {
    // 1. Convert observation to SDR using semantic space
    let tokens = Sys.tokenize(textInput);
    if (tokens.length > 64) tokens = tokens.slice(0, 64);
    if (tokens.length === 0) return { surprise: 0, epistemicAction: null };

    // Use semantic space to extract the holistic sentence web SDR for the observation
    const sentenceWeb = semanticSpace.getSentenceWebVector(tokens);
    const tokenSDRs = tokens.map((token) =>
      semanticSpace.getContextualizedWordVector(token, tokens, this.lastContextSDR)
    );
    let currentSDR = SDR.superposeSparsify([sentenceWeb, ...tokenSDRs], 24);
    SDR.release(sentenceWeb);
    tokenSDRs.forEach((s) => SDR.release(s));

    // 2. Calculate Surprise (Free Energy)
    let surprise = this.calculateSurprise(currentSDR);

    // Integrate Octet Semantic Cloud coherence into Active Inference surprise
    if (this.agent && this.agent.graph) {
       const validTokens = tokens.filter(t => t.length > 2);
       if (validTokens.length > 1) {
          const cloudCoherence = BitwiseSemanticCloud.evaluateSentenceCloudCoherence(validTokens, this.agent.graph);
          // Low semantic cloud coherence increases unexpected free energy / surprise
          if (cloudCoherence < 0.2) {
             surprise += (0.2 - cloudCoherence) * 0.5;
          }
       }
    }
    
    // Deep Hierarchical Predictive Coding (O(1) continuous state inference)
    const deepSurprise = this.predictiveCoding.observe(currentSDR);
    if (deepSurprise > 20) {
        bus.emit("SYS_LOG", { type: "META", msg: `Deep Predictive Coding Surprise: ${deepSurprise}` });
    }

    // 3. Causal Back-Projection: Update generative model based on error
    if (surprise > 0.1) {
      if (BitIntel.transformer) {
        // If we had a prediction, and it was somewhat wrong, back-project the error
        if (this.expectedState.popcount() > 0 && this.lastContextSDR) {
          BitIntel.transformer.backProject(
            this.lastContextSDR,
            currentSDR,
            this.expectedState,
          );
        }
      }

      // Meta-Cognitive Calibration: Calibrate Neuro-Symbolic Reasoner
      const nsr = this.agent.reasoning?.logicEngine?.nsr;
      if (nsr && this.lastContextSDR && this.lastRelationSDR) {
        nsr.calibrate(this.lastContextSDR, this.lastRelationSDR, currentSDR);
      }
    }

    // 4. Generate Epistemic Action if surprise is high
    let epistemicAction = null;
    if (surprise > this.surpriseThreshold) {
      ErrorHandler.info(
        "ActiveInference",
        `High Surprise Detected: ${(surprise || 0).toFixed(2)} for input: "${textInput.substring(0, 30)}..."`,
      );
      epistemicAction = this.generateEpistemicAction(textInput, tokens);
    }

    // 5. Update Generative Model (Learning)
    const currentHash = currentSDR.hash();
    if (this.lastStateHash) {
      // Update transition matrix: lastState -> currentState
      if (!this.transitionMatrix.has(this.lastStateHash)) {
        this.transitionMatrix.set(this.lastStateHash, SDR.acquire());
        this.confidenceMatrix.set(this.lastStateHash, 0.5);
      }

      // Meta-Cognitive Calibration: Adjust confidence based on surprise
      let currentConf = this.confidenceMatrix.get(this.lastStateHash) || 0.5;
      const accuracy = 1.0 - surprise;
      this.confidenceMatrix.set(
        this.lastStateHash,
        currentConf * 0.9 + accuracy * 0.1,
      );

      // Hebbian-like update: blend the current SDR into the expected next SDR for the last state
      let expectedNext = this.transitionMatrix.get(this.lastStateHash);
      // Use bitwise moving average (blendMut) to prevent saturation
      expectedNext.blendMut(currentSDR, 0.2);

      // Self-verification: Train Tsetlin machine to recognize reliable logic states
      if (BitIntel.tsetlin && this.lastContextSDR) {
        BitIntel.tsetlin.learn(this.lastContextSDR, accuracy > 0.5 ? 1 : 0);
      }
    }

    // 6. Predict next state
    if (this.expectedState) {
      SDR.release(this.expectedState);
    }

    if (this.transitionMatrix.has(currentHash)) {
      // Apply Dynamic Scaleable Context Constraints to predictions
      const nextPredicted = this.transitionMatrix.get(currentHash);
      this.expectedState = nextPredicted.clone();

      if (this.agent.ctxSDR) {
        this.expectedState.bitwiseBooleanConstraintPropagationMut(
          this.agent.ctxSDR,
        );
      }

      // Check if expected state is failure prone and eliminate known spurious vectors
      if (this.agent.reasoning && this.agent.reasoning.logicEngine) {
        this.agent.reasoning.logicEngine.synthesizeTruthFromFailure(
          this.expectedState,
          "INFERENCE_PREDICTION",
          ToolForge.errorHistory || [],
          ToolForge.successHistory || [],
        );
      }
    } else {
      this.expectedState = SDR.acquire(); // No prediction
    }

    this.lastStateHash = currentHash;
    if (this.lastContextSDR && this.lastContextSDR !== currentSDR) {
      SDR.release(this.lastContextSDR);
    }
    this.lastContextSDR = currentSDR; // Store for next back-projection

    // Set default relation for temporal transitions
    const nsr = this.agent.reasoning?.logicEngine?.nsr;
    if (nsr) {
      this.lastRelationSDR = nsr.getRelationVector("causes");
    }

    // Prune unbounded growth (Phase 7 fix)
    this.enforceCapacityLimit();

    return { surprise, epistemicAction };
  }

  enforceCapacityLimit() {
    const MAX_TRANSITIONS = 10000;
    const currentSize = this.transitionMatrix.size;
    if (currentSize <= MAX_TRANSITIONS) return;

    // Prune overage plus a 5% buffer to prevent constant GC thrashing
    const overage = currentSize - MAX_TRANSITIONS;
    const pruneTarget = overage + Math.floor(MAX_TRANSITIONS * 0.05);
    
    // Fast O(N) Partial Selection for deterministic low-confidence pruning
    const entries = Array.from(this.confidenceMatrix.entries());
    if (entries.length <= pruneTarget) {
      for (const [stateHash] of entries) {
        const expectedSDR = this.transitionMatrix.get(stateHash);
        if (expectedSDR) SDR.release(expectedSDR);
        this.transitionMatrix.delete(stateHash);
        this.confidenceMatrix.delete(stateHash);
      }
      return;
    }

    // Quickselect partition to find the k-th smallest element in O(N) average time
    let left = 0;
    let right = entries.length - 1;
    const k = pruneTarget - 1;

    while (left < right) {
      const pivotIdx = left + Math.floor(RNG.next() * (right - left + 1));
      const pivotVal = entries[pivotIdx][1];
      // Swap pivot to right
      [entries[pivotIdx], entries[right]] = [entries[right], entries[pivotIdx]];

      let storeIdx = left;
      for (let i = left; i < right; i++) {
        if (entries[i][1] <= pivotVal) {
          [entries[i], entries[storeIdx]] = [entries[storeIdx], entries[i]];
          storeIdx++;
        }
      }
      [entries[storeIdx], entries[right]] = [entries[right], entries[storeIdx]];

      if (storeIdx === k) {
        break;
      } else if (storeIdx < k) {
        left = storeIdx + 1;
      } else {
        right = storeIdx - 1;
      }
    }

    for (let i = 0; i < pruneTarget; i++) {
      const stateHash = entries[i][0];
      const expectedSDR = this.transitionMatrix.get(stateHash);
      if (expectedSDR) {
        SDR.release(expectedSDR);
      }
      this.transitionMatrix.delete(stateHash);
      this.confidenceMatrix.delete(stateHash);
    }
  }

  /**
   * Calculates surprise (Variational Free Energy) for a given SDR state.
   * Grounded in Friston's Free Energy Principle: F = Accuracy Error + Complexity Divergence.
   * @param {SDR} stateSdr
   * @returns {number} Surprise in [0.0, 1.0]
   */
  calculateSurprise(stateSdr) {
    if (!stateSdr || this.expectedState.popcount() === 0) return 0;

    // 1. LSTM temporal context trace for dynamic anomaly scaling
    let temporalMultiplier = 1.0;
    if (BitIntel.lstm) {
      const lstmState = BitIntel.lstm.forward(stateSdr);
      const anomalyScale =
        BitIntel.lstm.wG.cosine(lstmState.h) > 0.5 ? 0.8 : 1.2;
      temporalMultiplier = anomalyScale;
      if (lstmState.h) SDR.release(lstmState.h);
      if (lstmState.c) SDR.release(lstmState.c);
    }

    // 2. Self-verification via Tsetlin Truth Evaluation
    let truthConfidence = 0.5;
    if (BitIntel.tsetlin) {
      const truthScore = BitIntel.tsetlin.forward(stateSdr);
      truthConfidence = truthScore > 0 ? 1.0 : truthScore < 0 ? 0.0 : 0.5;
    }

    // 3. Precision (Inverse Variance) of Sensory Prediction Error
    const precision = 0.5 + truthConfidence * 0.5;

    // 4. Bit-Level Sensory Prediction Error (Accuracy Term)
    const errorBuf = this._errorBuf;
    Bitwise.bitwisePredictiveCoding(stateSdr.b, this.expectedState.b, errorBuf);

    let precisionWeightedError = 0;
    for (let i = 0; i < errorBuf.length; i++) {
      precisionWeightedError += Sys.pc32(errorBuf[i]) * precision;
    }

    const activeBits = Math.max(1, stateSdr.popcount());
    const sensorySurprise = Math.min(1.0, precisionWeightedError / activeBits);

    // 5. Complexity / Geodesic Divergence (KL + Poincaré Hyperbolic Geodesic Distance)
    const geodesicDivergence = 1.0 - this.expectedState.hybridSimilarity(stateSdr);
    const poincareDist = Bitwise.poincareDistance(stateSdr.b, this.expectedState.b);
    const normalizedPoincare = Math.min(1.0, poincareDist / 3.0);

    // Dynamic precision weighting: higher sensory precision increases weight of direct bitwise error
    const wSensory = precision / (precision + 0.5);
    const wComplexity = 1.0 - wSensory;

    const variationalFreeEnergy =
      (sensorySurprise * wSensory) +
      (((geodesicDivergence * 0.6) + (normalizedPoincare * 0.4)) * wComplexity);

    // 6. Adjust surprise based on Tsetlin validation and Temporal sequence bounds
    return Math.min(
      1.0,
      variationalFreeEnergy * temporalMultiplier * (1.5 - truthConfidence * 0.4)
    );
  }

  /**
   * Specifically detects anomalous logic patterns by checking if a conclusion
   * contradicts the current world model (expected state).
   * @param {string} conclusion The logical conclusion to test.
   * @param {SDR} contextSdr The context in which the deduction was made.
   * @returns {number} Surprise value (0 to 1).
   */
  surprise(conclusion, contextSdr) {
    const tokens = Sys.tokenize(conclusion);
    
    const tokenSDRs = tokens.map(t => semanticSpace.getContextVector(t));
    let conclusionSdr = SDR.superposeSparsify(tokenSDRs, 24);
    for (const ts of tokenSDRs) {
      if (ts && ts.isTemporary) SDR.release(ts);
    }

    // If context is provided, bind it to the conclusion to see how it fits the current model
    if (contextSdr && contextSdr.popcount() > 0) {
      conclusionSdr.bindMut(contextSdr);
      conclusionSdr.sparsify(24);
    }

    const s = this.calculateSurprise(conclusionSdr);
    SDR.release(conclusionSdr);

    if (s > this.surpriseThreshold) {
      ErrorHandler.warn(
        "ActiveInference",
        `Anomalous logic pattern detected! Surprise: ${(s || 0).toFixed(2)} for conclusion: "${conclusion}"`,
      );
    }
    return s;
  }

  /**
   * Step 112: Counterfactual Simulation
   * Simulates alternative pasts and futures ("What if I had used tool X instead of Y?").
   * Uses the BitwiseTransformer for more accurate sequence prediction if available.
   * @param {string} takenAction The action that was actually taken.
   * @param {string} alternativeAction The action to simulate.
   * @param {SDR} contextSDR The context in which the action was taken.
   * @returns {object} { predictedDelta: SDR, expectedSurprise: number, predictedNextState: SDR, isPredictedNextStateShared: boolean }
   */
  simulateCounterfactual(takenAction, alternativeAction, contextSDR) {
    const fm = this.agent.reasoning?.forwardModel;
    const transformer = BitIntel.transformer;

    let predictedNextState = null;
    let isPredictedNextStateShared = false;

    // Step 112a: Zero-Copy Topological Simulation
    // If we have access to the graph, we can clone a proxy boundary to simulate topological mutations
    let proxyGraph = null;
    if (this.agent && this.agent.graph) {
      // Find the closest node to the current context
      const closestNodes = this.agent.graph.search(contextSDR, 1);
      if (closestNodes && closestNodes.length > 0) {
        proxyGraph = this.agent.graph.cloneSubNetwork(closestNodes[0].id, 2);
      }
    }

    if (transformer && RNG.next() < 0.8) {
      // Use transformer for sequence prediction
      // We need to encode the action into the context
      const actionSDR = fm
        ? fm.encodeAction(alternativeAction)
        : SDR.simHash(alternativeAction);
      const boundContext = contextSDR.bind(actionSDR);
      predictedNextState = transformer.predict(boundContext);
      SDR.release(boundContext);
      SDR.release(actionSDR);
    } else if (fm) {
      // Fallback to Forward Model
      const result = fm.simulate(contextSDR, alternativeAction);
      if (result) {
        predictedNextState = result.sdr;
        isPredictedNextStateShared = true;
      }
    }

    // Step 112b: Apply topological what-if mutation to proxy
    if (proxyGraph && predictedNextState) {
       // Simulate adding a relationship in the proxy
       // (This tests the hypothetical structure without mutating real memory)
       const keys = Array.from(proxyGraph.boundaryIds);
       if (keys.length > 0) {
         proxyGraph.overrideNode(keys[0], { lbl: "Simulated_" + alternativeAction });
       }
       // We can evaluate the entropy of the proxy structure here if needed
       proxyGraph.release(); // Clean up zero-copy wrapper
    }

    if (!predictedNextState) return null;

    // Calculate expected surprise compared to the actual expected state
    let expectedSurprise = 0;
    if (this.expectedState && this.expectedState.popcount() > 0) {
      const sim = this.expectedState.hybridSimilarity(predictedNextState);
      expectedSurprise = 1.0 - sim;
    }

    // Calculate predicted delta (difference from current context)
    const predictedDelta = contextSDR.xor(predictedNextState);

    return {
      predictedDelta,
      expectedSurprise,
      predictedNextState,
      isPredictedNextStateShared,
    };
  }

  /**
   * Generates an epistemic action (curiosity-driven question or search) to resolve uncertainty.
   * @param {string} textInput
   * @param {string[]} tokens
   */
  generateEpistemicAction(textInput, tokens) {
    // Better Computer Science Method: Expected Free Energy Minimization (Information Gain)
    // Replaces crude token magnitude counting with formal Epistemic Value calculation.
    // Evaluates which concept causes the most dissonance in the expected generative model,
    // formulating a targeted query that maximizes Information Gain (IG).

    if (!tokens || tokens.length === 0) return null;
    
    let maxInformationGain = -Infinity;
    let targetConcept = null;
    let anomalyType = "novelty";

    for (const token of tokens) {
        if (token.length < 3) continue;
        
        const vec = semanticSpace.getContextVector(token);
        const isTemp = !!(vec && vec.isTemporary);
        const pop = vec ? vec.popcount() : 0;
        if (pop === 0) {
          if (isTemp) SDR.release(vec);
          continue;
        }

        // Utilize deep Hierarchical Predictive Coding to compute rigorous Expected Information Gain
        // G(y) = D_KL( Q(mu | y) || Q(mu) )
        let klDivergence = 1.0;
        if (this.predictiveCoding) {
            klDivergence = this.predictiveCoding.computeExpectedInformationGain(vec);
        } else if (this.expectedState && this.expectedState.popcount() > 0) {
            // Fallback to shallow VSA intersection approximation
            const intersection = vec.overlap(this.expectedState);
            const probExpected = intersection / pop;
            if (probExpected > 0 && probExpected < 1) {
                 klDivergence = -Math.log2(probExpected); 
            } else if (probExpected === 0) {
                 klDivergence = 5.0; // High structural dissonance
            }
        }

        // Incorporate PageRank / Eigenvector centrality via graph topology
        let centrality = 1.0;
        if (this.agent && this.agent.graph) {
            const nodeId = Sys.hash(token);
            const node = this.agent.graph.nodes.get(nodeId);
            if (node) {
                centrality = 1.0 + Math.log2((node.oIds?.length || 0) + 1);
            }
        }
        
        // Final Epistemic Value incorporates structural surprise, density, and centrality
        const epistemicValue = klDivergence * centrality * (256.0 / (pop + 1));
        
        if (epistemicValue > maxInformationGain) {
            maxInformationGain = epistemicValue;
            targetConcept = token;
            anomalyType = (klDivergence > 3.0 && centrality > 2.0) ? "contradiction" : "novelty";
        }

        if (isTemp) {
          SDR.release(vec);
        }
    }

    if (!targetConcept) return null;

    if (maxInformationGain > 1.0) { // Scaled threshold for predictive coding output
      if (anomalyType === "contradiction") {
        const frame = {
          action: "clarify",
          agent: "user",
          theme: targetConcept,
          recipient: "agent",
          modality: "inquiry"
        };
        const synth = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
        return synth && synth.length > 10
          ? `Structural divergence detected: ${synth}`
          : `I noticed a structural contradiction regarding "${targetConcept}". Could you clarify how it relates in this context?`;
      } else {
        const frame = {
          action: "elaborate",
          agent: "user",
          theme: targetConcept,
          recipient: "agent",
          modality: "inquiry"
        };
        const synth = NaturalLanguageSynthesizer.realizeSemanticFrame(frame);
        return synth && synth.length > 10
          ? `Epistemic gap identified: ${synth}`
          : `I have an epistemic gap regarding "${targetConcept}". Could you define or elaborate on its relational role?`;
      }
    }

    return null;
  }

  /**
   * Plans a sequence of actions to reach a goal state using A* search.
   * @param {SDR} goalSDR The target state.
   * @param {SDR} currentSDR The starting state.
   * @param {number} maxSteps Maximum planning depth.
   * @returns {Array} List of actions to take.
   */
  plan(goalSDR, currentSDR, maxSteps = 5) {
    if (!goalSDR || !currentSDR || !this.agent.reasoning.forwardModel)
      return [];

    const forwardModel = this.agent.reasoning.forwardModel;
    const ToolForge = this.agent.ToolForge;
    const tools = ToolForge ? Array.from(ToolForge.registry.keys()) : [];

    // Contextual Filtering setup
    const attentionMask = (this.agent.attention && this.agent.attention.mask) ? this.agent.attention.mask : null;
    const filteredTools = [];
    if (BitIntel) {
       for (const toolName of tools) {
          if (!["web_search", "fs_list", "hive_mind_resonance", "agent_swarm_query"].includes(toolName)) {
             if (attentionMask) {
                 const tSdr = BitIntel.encode(toolName);
                 const overlap = Bitwise.popcount256And(tSdr.b, 0, attentionMask, 0);
                 SDR.release(tSdr);
                 if (overlap >= 2) filteredTools.push(toolName);
             } else {
                 filteredTools.push(toolName);
             }
          }
       }
    }
    const finalTools = filteredTools.length > 0 ? filteredTools : tools.filter(t => !["web_search", "fs_list", "hive_mind_resonance", "agent_swarm_query"].includes(t));

    // Admissible Predictive Reachability Check:
    // Evaluate initial goal proximity and 1-step maximal progress bound across available tools
    const initialSim = currentSDR.hybridSimilarity(goalSDR);
    if (initialSim >= 0.85) {
      // Goal is already satisfied by current state
      return [];
    }

    if (forwardModel && finalTools.length > 0) {
      let maxProgressSim = initialSim;
      const sampleLimit = Math.min(finalTools.length, 8);
      for (let i = 0; i < sampleLimit; i++) {
        const tool = finalTools[i];
        const res = forwardModel.simulate(currentSDR, tool, "");
        if (res && res.sdr) {
          const sim = res.sdr.hybridSimilarity(goalSDR);
          if (sim > maxProgressSim) maxProgressSim = sim;
          SDR.release(res.sdr);
        }
      }

      // If state is completely orthogonal, no action produces non-zero progress, and maxSteps <= 1, abort early
      if (initialSim < 0.02 && maxProgressSim < 0.02 && maxSteps <= 1) {
        bus.emit("SYS_LOG", {
          type: "META",
          msg: `Predictive Reachability Bound indicates goal is orthogonal and unreachable within 1 step (Sim: ${maxProgressSim.toFixed(2)}).`
        });
        return [];
      }
    }

    // A* Search via MinHeap Priority Queue O(log N)
    const openSet = new MinHeap((a, b) => a.f - b.f);
    openSet.push({
      state: currentSDR,
      path: [],
      g: 0,
      h: 1.0 - initialSim,
      f: 1.0 - initialSim,
      confidence: 1.0,
    });

    let closedSet = new Set();
    let bestPath = [];
    let maxSimilarity = initialSim;

    const allocatedSDRs = [];
    let iterations = 0;
    const MAX_ITERATIONS = 50; // Safety limit to prevent excessive computation

    while (!openSet.isEmpty() && iterations < MAX_ITERATIONS) {
      iterations++;
      
      const current = openSet.pop();
      if (!current) break;

      const stateHash = current.state.hash();
      if (closedSet.has(stateHash)) continue;
      closedSet.add(stateHash);

      if (current.path.length >= maxSteps) continue;

      for (const toolName of finalTools) {
        const result = forwardModel.simulate(current.state, toolName, "");
        if (result) {
          const predictedNext = result.sdr;
          allocatedSDRs.push(predictedNext);
          const stepConfidence = result.confidence;
          const totalConfidence = current.confidence * stepConfidence;

          const sim = predictedNext.hybridSimilarity(goalSDR);
          let h = 1.0 - sim;
          // Synergistic Intelligence Application: Bitwise Subgoal Pruning
          // Evaluates whether the predicted state actually moved closer to the goal structurally.
          const pruningDelta = Bitwise.bitwiseSubgoalPruning(current.state.b, predictedNext.b, goalSDR.b);
          if (pruningDelta < -2) {
              // The action moved us structurally further away from the goal in hyperdimensional space.
              // We heavily penalize the heuristic to prune this search path.
              h += 10.0;
           } else if (pruningDelta > 2) {
              // Structural convergence detected.
              h -= 5.0;
          }

          let g = current.g + 1;
          
          // Synergistic Intelligence Application: Surprise / Anomaly Detection Pruning
          // If the predicted state deviates too heavily from the agent's expected prior (high free energy / surprise),
          // we penalize the heuristic.
          const stateSurprise = this.calculateSurprise(predictedNext);
          if (stateSurprise > 0.6) {
             h += (stateSurprise * 5.0); 
          }


          // Incorporate Q-value into the heuristic
          const actionSDR = forwardModel.encodeAction(toolName, "");
          const qValue = forwardModel.getQValue(current.state, actionSDR);
          SDR.release(actionSDR);

          // Synergistic Intelligence Application: Expected Free Energy (Active Inference)
          // Integrates epistemic value (novelty/uncertainty resolution) with pragmatic value (goal satisfaction).
          const efe = Bitwise.bitwiseExpectedFreeEnergy(predictedNext.b, current.state.b, goalSDR.b);

          // f = g + h, but we also penalize low confidence and reward high Q-values, and minimize free energy
          const f = g + h + (1.0 - totalConfidence) * 2.0 - qValue * 0.5 + efe * 0.05;

          const newPath = [...current.path, toolName];

          if (sim > maxSimilarity) {
            maxSimilarity = sim;
            bestPath = newPath;
          }

          if (sim > 0.95) {
            // Goal reached!
            ErrorHandler.info(
              "ActiveInference",
              `Goal reached in ${newPath.length} steps! Path: ${newPath.join(" -> ")}`,
            );
            for (const s of allocatedSDRs) SDR.release(s);
            return newPath;
          }

          openSet.push({
            state: predictedNext,
            path: newPath,
            g,
            h,
            f,
            confidence: totalConfidence,
          });
        }
      }
    }

    if (bestPath.length > 0) {
      ErrorHandler.info(
        "ActiveInference",
        `Best plan found (Sim: ${(maxSimilarity || 0).toFixed(2)}): ${bestPath.join(" -> ")}`,
      );
    }

    for (const s of allocatedSDRs) SDR.release(s);
    return bestPath;
  }

  /**
   * Friston's Variational Free Energy Dynamic Inversion (FEP Perception):
   * Infers posterior hidden state beliefs q(s) by minimizing Variational Free Energy:
   * F = Complexity - Accuracy = D_KL(q(s) || D(s)) - E_q[ln A(o, s)]
   * Updates state beliefs via gradient descent with softmax marginalization.
   * @param {number[]} observationVector One-hot or soft observation vector o (M x 1)
   * @param {number[][]} likelihoodMatrixA Observation likelihood matrix A (M x N, where A[o][s] = P(o|s))
   * @param {number[]} priorDistributionD Prior state beliefs D (N x 1)
   * @param {Object} [options] { maxIter: 16, lr: 0.5, convergenceTol: 1e-4 }
   * @returns {{ posteriorBelief: number[], freeEnergy: number, accuracy: number, complexity: number, iterations: number, explanation: string }}
   */
  inferHiddenStatesFEP(observationVector, likelihoodMatrixA, priorDistributionD, options = {}) {
    if (!Array.isArray(observationVector) || !Array.isArray(likelihoodMatrixA) || !Array.isArray(priorDistributionD)) {
      return { posteriorBelief: [], freeEnergy: 0, accuracy: 0, complexity: 0, iterations: 0, explanation: "Invalid FEP matrices." };
    }

    const numStates = priorDistributionD.length;
    const numObs = observationVector.length;
    const maxIter = options.maxIter || 16;
    const lr = options.lr || 0.5;
    const tol = options.convergenceTol || 1e-4;

    // Initialize q(s) from prior D
    let q = priorDistributionD.map(p => Math.max(1e-6, p));
    const sumD = q.reduce((a, b) => a + b, 0);
    q = q.map(p => p / sumD);

    // Compute observation log-likelihood vector ln_A_o = sum_m o[m] * ln A[m][s]
    const ln_A_o = new Float64Array(numStates);
    for (let s = 0; s < numStates; s++) {
      let sumLogLik = 0;
      for (let o = 0; o < numObs; o++) {
        const p_o_given_s = Math.max(1e-8, (likelihoodMatrixA[o] && likelihoodMatrixA[o][s]) || 1e-8);
        const obsWeight = observationVector[o] || 0;
        sumLogLik += obsWeight * Math.log(p_o_given_s);
      }
      ln_A_o[s] = sumLogLik;
    }

    const ln_D = priorDistributionD.map(p => Math.log(Math.max(1e-8, p)));

    let iterations = 0;
    let prevF = Infinity;
    let finalF = 0;
    let finalAccuracy = 0;
    let finalComplexity = 0;

    for (let iter = 0; iter < maxIter; iter++) {
      iterations++;

      // Gradient update in log-space: v_s = ln D(s) + ln A(o, s)
      const targetLogQ = new Float64Array(numStates);
      let maxLog = -Infinity;
      for (let s = 0; s < numStates; s++) {
        targetLogQ[s] = (1.0 - lr) * Math.log(Math.max(1e-8, q[s])) + lr * (ln_D[s] + ln_A_o[s]);
        if (targetLogQ[s] > maxLog) maxLog = targetLogQ[s];
      }

      // Softmax normalization for numerical stability
      let sumExp = 0;
      const newQ = new Float64Array(numStates);
      for (let s = 0; s < numStates; s++) {
        newQ[s] = Math.exp(targetLogQ[s] - maxLog);
        sumExp += newQ[s];
      }
      for (let s = 0; s < numStates; s++) {
        newQ[s] /= sumExp;
      }

      // Compute Free Energy Components
      let accuracy = 0;
      let complexity = 0;
      for (let s = 0; s < numStates; s++) {
        accuracy += newQ[s] * ln_A_o[s];
        complexity += newQ[s] * Math.log(Math.max(1e-8, newQ[s]) / Math.max(1e-8, priorDistributionD[s]));
      }

      const F = complexity - accuracy;
      finalF = F;
      finalAccuracy = accuracy;
      finalComplexity = complexity;

      if (Math.abs(prevF - F) < tol) {
        q = Array.from(newQ);
        break;
      }

      prevF = F;
      q = Array.from(newQ);
    }

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const fepSentence = `Variational Free Energy Inversion: Converged in ${iterations} iteration(s) (Free Energy F=${finalF.toFixed(3)}, Accuracy: ${finalAccuracy.toFixed(3)}, Complexity: ${finalComplexity.toFixed(3)}).`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        fepSentence,
        graphInstance,
        { blf: 0.95, freeEnergyPrinciple: true }
      );
    }
    ThoughtLogger.appendScratchpad(fepSentence).catch(() => {});

    return {
      posteriorBelief: q,
      freeEnergy: finalF,
      accuracy: finalAccuracy,
      complexity: finalComplexity,
      iterations,
      explanation: `FEP Variational Inversion converged in ${iterations} iters: Free Energy F=${finalF.toFixed(3)} (Accuracy: ${finalAccuracy.toFixed(3)}, Complexity: ${finalComplexity.toFixed(3)}).`,
      fepSentence
    };
  }

  /**
   * Epistemic Active Exploration Policy Evaluation (Expected Free Energy G):
   * Evaluates candidate policies by decomposing G(pi) into Epistemic Value (information gain / curiosity)
   * and Pragmatic Value (prior preference realization).
   * G(pi) = - EpistemicValue - PragmaticValue
   * @param {Array<{ name: string, transitionMatrixB: number[][] }>} candidatePolicies
   * @param {number[][]} likelihoodMatrixA Observation likelihood matrix (M x N)
   * @param {number[]} priorPreferencesC Prior preference distribution over observations (M x 1)
   * @param {number[]} currentBeliefQ Current posterior state belief q(s) (N x 1)
   * @returns {{ evaluatedPolicies: Array<Object>, optimalPolicy: string, minExpectedFreeEnergy: number, explanation: string }}
   */
  evaluateEpistemicPolicyValue(candidatePolicies, likelihoodMatrixA, priorPreferencesC, currentBeliefQ) {
    if (!Array.isArray(candidatePolicies) || candidatePolicies.length === 0) {
      return { evaluatedPolicies: [], optimalPolicy: "", minExpectedFreeEnergy: 0, explanation: "No policies to evaluate." };
    }

    const numObs = likelihoodMatrixA.length;
    const numStates = currentBeliefQ.length;

    const evaluated = candidatePolicies.map(policy => {
      const B = policy.transitionMatrixB; // N x N state transition matrix for policy pi
      // 1. Predict next state distribution q(s_next | pi) = B * q(s)
      const qNext = new Float64Array(numStates);
      for (let sNext = 0; sNext < numStates; sNext++) {
        let sum = 0;
        for (let sCurr = 0; sCurr < numStates; sCurr++) {
          const transP = (B && B[sNext] && B[sNext][sCurr]) || (sNext === sCurr ? 1.0 : 0.0);
          sum += transP * currentBeliefQ[sCurr];
        }
        qNext[sNext] = sum;
      }

      // 2. Predict next observation distribution q(o_next | pi) = A * qNext
      const qObsNext = new Float64Array(numObs);
      for (let o = 0; o < numObs; o++) {
        let sum = 0;
        for (let s = 0; s < numStates; s++) {
          sum += (likelihoodMatrixA[o][s] || 0) * qNext[s];
        }
        qObsNext[o] = Math.max(1e-8, sum);
      }

      // 3. Pragmatic Value: E_q(o)[ ln C(o) ] (Preference fulfillment)
      let pragmaticValue = 0;
      for (let o = 0; o < numObs; o++) {
        const c_o = Math.max(1e-8, (priorPreferencesC && priorPreferencesC[o]) || (1.0 / numObs));
        pragmaticValue += qObsNext[o] * Math.log(c_o);
      }

      // 4. Epistemic Value (Mutual Information / Information Gain): I(S; O | pi) = H(O|pi) - E_q(s)[ H(O|s) ]
      let entropyObs = 0;
      for (let o = 0; o < numObs; o++) {
        entropyObs -= qObsNext[o] * Math.log(qObsNext[o]);
      }

      let expectedCondEntropy = 0;
      for (let s = 0; s < numStates; s++) {
        let condH = 0;
        for (let o = 0; o < numObs; o++) {
          const p_o_s = Math.max(1e-8, likelihoodMatrixA[o][s] || 1e-8);
          condH -= p_o_s * Math.log(p_o_s);
        }
        expectedCondEntropy += qNext[s] * condH;
      }
      const epistemicValue = Math.max(0, entropyObs - expectedCondEntropy);

      // Total Expected Free Energy G(pi) = - EpistemicValue - PragmaticValue
      const G = -epistemicValue - pragmaticValue;

      return {
        name: policy.name,
        expectedFreeEnergy: G,
        epistemicValue,
        pragmaticValue,
        predictedStateBelief: Array.from(qNext),
        predictedObsBelief: Array.from(qObsNext)
      };
    });

    evaluated.sort((a, b) => a.expectedFreeEnergy - b.expectedFreeEnergy);
    const optimal = evaluated[0];

    const policySentence = `Active Inference Policy: Selected '${optimal.name}' minimizing Expected Free Energy (G=${optimal.expectedFreeEnergy.toFixed(3)}, Epistemic: ${optimal.epistemicValue.toFixed(3)}, Pragmatic: ${optimal.pragmaticValue.toFixed(3)}).`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        policySentence,
        this.agent.graph,
        { blf: 0.92, activeInferencePolicy: true }
      );
    }
    ThoughtLogger.appendScratchpad(policySentence).catch(() => {});

    return {
      evaluatedPolicies: evaluated,
      optimalPolicy: optimal.name,
      minExpectedFreeEnergy: optimal.expectedFreeEnergy,
      explanation: `Active Inference Policy Arbitration: Selected '${optimal.name}' (G=${optimal.expectedFreeEnergy.toFixed(3)}, Epistemic Value: ${optimal.epistemicValue.toFixed(3)}, Pragmatic Value: ${optimal.pragmaticValue.toFixed(3)}).`,
      policySentence
    };
  }

  /**
   * Multi-Step Horizon Active Inference Planning (Friston et al. 2017):
   * Recursively evaluates multi-step action trajectories over a planning horizon H,
   * computing discounted cumulative Expected Free Energy G(pi) = sum_{tau=1}^H gamma_d^{tau-1} G(pi, tau),
   * and arbitrating the optimal action sequence via precision-weighted Softmax policy selection P(pi) = sigma(-gamma * G(pi)).
   * @param {Array<number>} initialBelief Initial state prior distribution q(s_0)
   * @param {Object} generativeModel { actions: string[], transitionTensorB: Object, likelihoodMatrixA: Array<Array<number>>, priorPreferencesC: Array<number> }
   * @param {number} [horizon=3] Planning depth horizon H
   * @param {Object} [options]
   * @returns {{ optimalTrajectory: Array<string>, optimalAction: string, minTrajectoryEFE: number, policyPosterior: Array<Object>, explanation: string }}
   */
  planMultiStepActiveInference(initialBelief, generativeModel, horizon = 3, options = {}) {
    if (!Array.isArray(initialBelief) || !generativeModel || !Array.isArray(generativeModel.actions) || generativeModel.actions.length === 0) {
      return {
        optimalTrajectory: [],
        optimalAction: null,
        minTrajectoryEFE: 0,
        policyPosterior: [],
        explanation: "Invalid generative model or initial belief for multi-step active inference planning."
      };
    }

    const { actions, transitionTensorB, likelihoodMatrixA, priorPreferencesC } = generativeModel;
    const numStates = initialBelief.length;
    const numObs = Array.isArray(likelihoodMatrixA) ? likelihoodMatrixA.length : numStates;
    const precisionGamma = options.precisionGamma !== undefined ? options.precisionGamma : 1.0;
    const discountFactor = options.discountFactor !== undefined ? options.discountFactor : 0.9;
    const depthH = Math.max(1, Math.min(5, horizon));

    // Helper: evaluate single step EFE
    const evaluateStepEFE = (qState, action) => {
      const B_mat = transitionTensorB && transitionTensorB[action] ? transitionTensorB[action] : null;
      const qNext = new Float64Array(numStates);

      if (B_mat) {
        for (let sNext = 0; sNext < numStates; sNext++) {
          let sum = 0;
          for (let sCurr = 0; sCurr < numStates; sCurr++) {
            sum += (B_mat[sNext] ? (B_mat[sNext][sCurr] || 0) : 0) * qState[sCurr];
          }
          qNext[sNext] = sum;
        }
      } else {
        qNext.set(qState);
      }

      // Normalize qNext
      let totalQ = 0;
      for (let s = 0; s < numStates; s++) totalQ += qNext[s];
      if (totalQ > 0) {
        for (let s = 0; s < numStates; s++) qNext[s] /= totalQ;
      } else {
        qNext.fill(1.0 / numStates);
      }

      // Predicted observation distribution q(o) = A * q(s)
      const qObs = new Float64Array(numObs);
      for (let o = 0; o < numObs; o++) {
        let sum = 0;
        for (let s = 0; s < numStates; s++) {
          sum += (likelihoodMatrixA && likelihoodMatrixA[o] ? (likelihoodMatrixA[o][s] || 0) : 0) * qNext[s];
        }
        qObs[o] = Math.max(1e-8, sum);
      }

      // Normalize qObs
      let totalObs = 0;
      for (let o = 0; o < numObs; o++) totalObs += qObs[o];
      if (totalObs > 0) {
        for (let o = 0; o < numObs; o++) qObs[o] /= totalObs;
      } else {
        qObs.fill(1.0 / numObs);
      }

      // Pragmatic Value: E_q(o)[ ln C(o) ]
      let pragmaticVal = 0;
      for (let o = 0; o < numObs; o++) {
        const c_o = Math.max(1e-8, (priorPreferencesC && priorPreferencesC[o]) || (1.0 / numObs));
        pragmaticVal += qObs[o] * Math.log(c_o);
      }

      // Epistemic Value: H(O|pi) - E_q(s)[ H(O|s) ]
      let hObs = 0;
      for (let o = 0; o < numObs; o++) {
        hObs -= qObs[o] * Math.log(qObs[o]);
      }

      let expCondH = 0;
      for (let s = 0; s < numStates; s++) {
        let condH = 0;
        for (let o = 0; o < numObs; o++) {
          const p_o_s = Math.max(1e-8, (likelihoodMatrixA && likelihoodMatrixA[o] ? (likelihoodMatrixA[o][s] || 1e-8) : 1e-8));
          condH -= p_o_s * Math.log(p_o_s);
        }
        expCondH += qNext[s] * condH;
      }
      const epistemicVal = Math.max(0, hObs - expCondH);
      const stepG = -epistemicVal - pragmaticVal;

      return {
        nextStateBelief: qNext,
        stepG,
        epistemicVal,
        pragmaticVal
      };
    };

    // Recursive trajectory search
    const trajectories = [];

    const recurseTrajectory = (currentTrajectory, currentBelief, currentDiscount, cumEFE, cumEpistemic, cumPragmatic, depth) => {
      if (depth === depthH) {
        trajectories.push({
          trajectory: [...currentTrajectory],
          cumulativeEFE: cumEFE,
          totalEpistemic: cumEpistemic,
          totalPragmatic: cumPragmatic
        });
        return;
      }

      for (const act of actions) {
        const { nextStateBelief, stepG, epistemicVal, pragmaticVal } = evaluateStepEFE(currentBelief, act);
        currentTrajectory.push(act);
        recurseTrajectory(
          currentTrajectory,
          nextStateBelief,
          currentDiscount * discountFactor,
          cumEFE + currentDiscount * stepG,
          cumEpistemic + currentDiscount * epistemicVal,
          cumPragmatic + currentDiscount * pragmaticVal,
          depth + 1
        );
        currentTrajectory.pop();
      }
    };

    recurseTrajectory([], initialBelief, 1.0, 0, 0, 0, 0);

    // Compute Softmax policy posterior
    let maxNegG = -Infinity;
    for (const t of trajectories) {
      const score = -precisionGamma * t.cumulativeEFE;
      if (score > maxNegG) maxNegG = score;
    }

    let sumExp = 0;
    for (const t of trajectories) {
      t.weight = Math.exp(-precisionGamma * t.cumulativeEFE - maxNegG);
      sumExp += t.weight;
    }

    for (const t of trajectories) {
      t.probability = sumExp > 0 ? t.weight / sumExp : 1.0 / trajectories.length;
    }

    trajectories.sort((a, b) => a.cumulativeEFE - b.cumulativeEFE);
    const optimal = trajectories[0];

    return {
      optimalTrajectory: optimal.trajectory,
      optimalAction: optimal.trajectory[0] || null,
      minTrajectoryEFE: optimal.cumulativeEFE,
      policyPosterior: trajectories.map(t => ({
        trajectory: t.trajectory,
        efe: t.cumulativeEFE,
        probability: t.probability,
        epistemicTotal: t.totalEpistemic,
        pragmaticTotal: t.totalPragmatic
      })),
      explanation: `Multi-Step Active Inference (${depthH}-step horizon): Optimal policy trajectory [${optimal.trajectory.join(" -> ")}] with discounted EFE G=${optimal.cumulativeEFE.toFixed(3)} (P=${(optimal.probability * 100).toFixed(1)}%, Epistemic: ${optimal.totalEpistemic.toFixed(3)}, Pragmatic: ${optimal.totalPragmatic.toFixed(3)}).`
    };
  }

  /**
   * Evaluates Expected Free Energy (EFE) for discrete action policies.
   * G(a) = - PragmaticValue - EpistemicValue = D_KL(Q(s'|a) || C(s'))
   * @param {Array<{ id: string, prob: number }> | Object} initialStates
   * @param {Array<{ action: string, transitionProbs: Array<{ nextState: string, prob: number }> }>} candidateActions
   * @param {Object | Array<{ state: string, prob: number }>} priorPreferences
   * @param {Object} [options]
   * @returns {{ evaluatedActions: Array<Object>, bestAction: Object, minEFE: number, explanation: string }}
   */
  evaluateExpectedFreeEnergy(initialStates, candidateActions, priorPreferences, options = {}) {
    if (!Array.isArray(candidateActions) || candidateActions.length === 0) {
      return { evaluatedActions: [], bestAction: null, minEFE: 0, explanation: "No actions to evaluate." };
    }

    // Standardize initial states map
    const priorStateMap = new Map();
    if (Array.isArray(initialStates)) {
      for (const s of initialStates) {
        if (s && s.id !== undefined) {
          priorStateMap.set(s.id, s.prob !== undefined ? s.prob : 1.0);
        }
      }
    } else if (initialStates && typeof initialStates === "object") {
      for (const [k, v] of Object.entries(initialStates)) {
        priorStateMap.set(k, Number(v) || 0);
      }
    }

    // Standardize prior preferences C(s)
    const prefMap = new Map();
    if (priorPreferences && typeof priorPreferences === "object" && !Array.isArray(priorPreferences)) {
      for (const [k, v] of Object.entries(priorPreferences)) {
        prefMap.set(k, Math.max(1e-12, Number(v) || 0));
      }
    } else if (Array.isArray(priorPreferences)) {
      for (const p of priorPreferences) {
        if (p && p.state !== undefined) {
          prefMap.set(p.state, Math.max(1e-12, Number(p.prob) || 0));
        }
      }
    }

    // Normalize preferences
    let sumPref = 0;
    for (const v of prefMap.values()) sumPref += v;
    if (sumPref > 0) {
      for (const [k, v] of prefMap.entries()) {
        prefMap.set(k, v / sumPref);
      }
    }

    const evaluated = candidateActions.map(candidate => {
      const actionName = candidate.action || candidate.name || "unknown";
      const trans = candidate.transitionProbs || [];

      // Compute predicted next state distribution Q(s' | a)
      const nextDist = new Map();
      let totalProb = 0;

      for (const tp of trans) {
        const nextState = tp.nextState || tp.state || tp.id;
        const prob = Math.max(0, Number(tp.prob) || 0);
        nextDist.set(nextState, (nextDist.get(nextState) || 0) + prob);
        totalProb += prob;
      }

      // Normalize next distribution
      if (totalProb > 0) {
        for (const [s, p] of nextDist.entries()) {
          nextDist.set(s, p / totalProb);
        }
      }

      // 1. Pragmatic Value: E_Q[ln C(s')]
      let pragmaticValue = 0;
      // 2. Epistemic Value (State Entropy / Information Value): -E_Q[ln Q(s')]
      let epistemicValue = 0;
      // 3. Direct KL divergence D_KL(Q(s'|a) || C(s'))
      let klDivergence = 0;

      for (const [s, q_s] of nextDist.entries()) {
        if (q_s <= 0) continue;
        const c_s = prefMap.get(s) || 1e-6;
        
        pragmaticValue += q_s * Math.log(c_s);
        epistemicValue -= q_s * Math.log(q_s);
        klDivergence += q_s * Math.log(q_s / c_s);
      }

      // Expected Free Energy G(a) = - EpistemicValue - PragmaticValue = KL(Q||C)
      const efe = klDivergence;

      const predObj = {};
      for (const [s, p] of nextDist.entries()) {
        predObj[s] = p;
      }

      return {
        action: actionName,
        EFE: efe,
        expectedFreeEnergy: efe,
        pragmaticValue,
        epistemicValue,
        predictedDistribution: predObj
      };
    });

    evaluated.sort((a, b) => a.EFE - b.EFE);
    const best = evaluated[0] || null;

    return {
      evaluatedActions: evaluated,
      bestAction: best,
      minEFE: best ? best.EFE : 0,
      explanation: best ? `Active Inference EFE: Selected action '${best.action}' with minimal Expected Free Energy G=${best.EFE.toFixed(3)}.` : "No best action found."
    };
  }

  /**
   * Discrete POMDP Active Inference Policy Planning (Friston et al. 2016/2017).
   * Solves multi-step policy selection over horizon H evaluating Expected Free Energy (EFE),
   * decomposed into Instrumental Risk (Pragmatic Value) and Epistemic Ambiguity / Information Gain,
   * coupled with Bayesian belief updating for hidden states.
   *
   * @param {Object} generativeModel The POMDP specification:
   *        - states: string[] Hidden state labels
   *        - observations: string[] Observation labels
   *        - actions: string[] Controllable action labels
   *        - A: 2D array or Map/Object P(o | s) (likelihood mapping)
   *        - B: 3D array or Map/Object P(s_next | s_prev, a) (transition dynamics)
   *        - C: Array or Map/Object P(o) or ln P(o) (preferred sensory observations)
   *        - D: Array or Map/Object P(s_1) (initial state priors)
   * @param {Object} [options]
   *        - horizon: number Planning horizon H (default 2)
   *        - gamma: number Precision temperature gamma (default 4.0)
   *        - observation: string Actual observed sensory outcome for posterior state update
   * @returns {{ policies: Array<Object>, bestPolicy: string[], selectedAction: string, actionProbabilities: Object, updatedStateBelief: Object, minEFE: number, explanation: string }}
   */
  solvePOMDPActiveInference(generativeModel, options = {}) {
    if (!generativeModel) {
      throw new Error("Generative model required for POMDP Active Inference.");
    }

    const states = generativeModel.states || [];
    const observations = generativeModel.observations || [];
    const actions = generativeModel.actions || [];
    const S = states.length;
    const O = observations.length;
    const A_actions = actions.length;

    if (S === 0 || O === 0 || A_actions === 0) {
      throw new Error("Generative model must specify non-empty states, observations, and actions.");
    }

    const horizon = Math.max(1, Math.min(5, options.horizon || 2));
    const gamma = options.gamma !== undefined ? options.gamma : 4.0;
    const eps = 1e-12;

    // 1. Parse and normalize A matrix: A[oIdx][sIdx] = P(o | s)
    const A_mat = Array.from({ length: O }, () => new Float64Array(S));
    for (let s = 0; s < S; s++) {
      const sName = states[s];
      let colSum = 0;
      for (let o = 0; o < O; o++) {
        const oName = observations[o];
        let val = 0;
        if (Array.isArray(generativeModel.A) && generativeModel.A[o] && generativeModel.A[o][s] !== undefined) {
          val = Number(generativeModel.A[o][s]) || 0;
        } else if (generativeModel.A && typeof generativeModel.A === "object") {
          if (generativeModel.A[oName] && generativeModel.A[oName][sName] !== undefined) {
            val = Number(generativeModel.A[oName][sName]) || 0;
          } else if (generativeModel.A[sName] && generativeModel.A[sName][oName] !== undefined) {
            val = Number(generativeModel.A[sName][oName]) || 0;
          }
        }
        A_mat[o][s] = Math.max(eps, val);
        colSum += A_mat[o][s];
      }
      // Normalize column
      for (let o = 0; o < O; o++) {
        A_mat[o][s] /= colSum;
      }
    }

    // 2. Parse and normalize B tensor: B[aIdx][sNextIdx][sPrevIdx] = P(s_next | s_prev, a)
    const B_tensor = Array.from({ length: A_actions }, () =>
      Array.from({ length: S }, () => new Float64Array(S))
    );

    for (let a = 0; a < A_actions; a++) {
      const aName = actions[a];
      for (let sPrev = 0; sPrev < S; sPrev++) {
        const sPrevName = states[sPrev];
        let colSum = 0;
        for (let sNext = 0; sNext < S; sNext++) {
          const sNextName = states[sNext];
          let val = 0;
          if (Array.isArray(generativeModel.B) && generativeModel.B[a] && generativeModel.B[a][sNext] && generativeModel.B[a][sNext][sPrev] !== undefined) {
            val = Number(generativeModel.B[a][sNext][sPrev]) || 0;
          } else if (generativeModel.B && typeof generativeModel.B === "object") {
            const aMap = generativeModel.B[aName] || generativeModel.B[a];
            if (aMap) {
              if (Array.isArray(aMap) && aMap[sNext] && aMap[sNext][sPrev] !== undefined) {
                val = Number(aMap[sNext][sPrev]) || 0;
              } else if (aMap[sPrevName] && aMap[sPrevName][sNextName] !== undefined) {
                val = Number(aMap[sPrevName][sNextName]) || 0;
              }
            }
          }
          B_tensor[a][sNext][sPrev] = Math.max(eps, val);
          colSum += B_tensor[a][sNext][sPrev];
        }
        for (let sNext = 0; sNext < S; sNext++) {
          B_tensor[a][sNext][sPrev] /= colSum;
        }
      }
    }

    // 3. Parse and normalize C vector: Preferred sensory observations P(o)
    const C_vec = new Float64Array(O);
    let sumC = 0;
    for (let o = 0; o < O; o++) {
      const oName = observations[o];
      let val = 1.0;
      if (Array.isArray(generativeModel.C) && generativeModel.C[o] !== undefined) {
        val = Number(generativeModel.C[o]) || 0;
      } else if (generativeModel.C && typeof generativeModel.C === "object") {
        if (generativeModel.C[oName] !== undefined) {
          val = Number(generativeModel.C[oName]) || 0;
        }
      }
      C_vec[o] = Math.max(eps, val);
      sumC += C_vec[o];
    }
    for (let o = 0; o < O; o++) C_vec[o] /= sumC;

    // 4. Parse and normalize D vector: Prior initial state beliefs P(s_1)
    const D_vec = new Float64Array(S);
    let sumD = 0;
    for (let s = 0; s < S; s++) {
      const sName = states[s];
      let val = 1.0;
      if (Array.isArray(generativeModel.D) && generativeModel.D[s] !== undefined) {
        val = Number(generativeModel.D[s]) || 0;
      } else if (generativeModel.D && typeof generativeModel.D === "object") {
        if (generativeModel.D[sName] !== undefined) {
          val = Number(generativeModel.D[sName]) || 0;
        }
      }
      D_vec[s] = Math.max(eps, val);
      sumD += D_vec[s];
    }
    for (let s = 0; s < S; s++) D_vec[s] /= sumD;

    // 5. Bayesian state update if actual sensory observation is provided: Q(s) \propto A[o_obs, s] * D[s]
    const updatedStateBelief = new Float64Array(S);
    if (options.observation !== undefined) {
      const obsIdx = observations.indexOf(options.observation);
      if (obsIdx >= 0) {
        let postSum = 0;
        for (let s = 0; s < S; s++) {
          updatedStateBelief[s] = A_mat[obsIdx][s] * D_vec[s];
          postSum += updatedStateBelief[s];
        }
        for (let s = 0; s < S; s++) {
          updatedStateBelief[s] = postSum > 0 ? updatedStateBelief[s] / postSum : 1 / S;
        }
      } else {
        updatedStateBelief.set(D_vec);
      }
    } else {
      updatedStateBelief.set(D_vec);
    }

    // 6. Generate all candidate policies of length H: \Pi = A^H
    const generatePolicies = (currentHorizon) => {
      let pols = actions.map(a => [a]);
      for (let h = 1; h < currentHorizon; h++) {
        const nextPols = [];
        for (const p of pols) {
          for (const a of actions) {
            nextPols.push([...p, a]);
          }
        }
        pols = nextPols;
      }
      return pols;
    };

    const candidatePolicies = generatePolicies(horizon);

    // 7. Evaluate Expected Free Energy (EFE) G(\pi) for each policy
    const evaluatedPolicies = [];

    for (const policy of candidatePolicies) {
      let cumulativeEFE = 0;
      let cumulativePragmatic = 0;
      let cumulativeAmbiguity = 0;
      let cumulativeMutualInfo = 0;

      // Initial state belief at tau = 0 is updatedStateBelief
      let currentBelief = new Float64Array(updatedStateBelief);

      for (let tau = 0; tau < horizon; tau++) {
        const actionStr = policy[tau];
        const aIdx = actions.indexOf(actionStr);

        // Predict next hidden state belief: Q(s_{tau+1} | \pi) = B(a_tau) * Q(s_tau | \pi)
        const nextBelief = new Float64Array(S);
        for (let sNext = 0; sNext < S; sNext++) {
          let sum = 0;
          for (let sPrev = 0; sPrev < S; sPrev++) {
            sum += B_tensor[aIdx][sNext][sPrev] * currentBelief[sPrev];
          }
          nextBelief[sNext] = Math.max(eps, sum);
        }

        // Predict sensory observation: Q(o_{tau+1} | \pi) = A * Q(s_{tau+1} | \pi)
        const predictedObs = new Float64Array(O);
        for (let o = 0; o < O; o++) {
          let sum = 0;
          for (let s = 0; s < S; s++) {
            sum += A_mat[o][s] * nextBelief[s];
          }
          predictedObs[o] = Math.max(eps, sum);
        }

        // 1. Pragmatic Risk: D_KL(Q(o) || P_C(o)) = \sum Q(o) * (ln Q(o) - ln C(o))
        let pragmaticRisk = 0;
        let obsEntropy = 0;
        for (let o = 0; o < O; o++) {
          const q_o = predictedObs[o];
          const c_o = C_vec[o];
          pragmaticRisk += q_o * Math.log(q_o / c_o);
          obsEntropy -= q_o * Math.log(q_o);
        }

        // 2. Epistemic Ambiguity: \sum_s Q(s) * H(A_{:, s})
        let ambiguity = 0;
        for (let s = 0; s < S; s++) {
          let condEntropy = 0;
          for (let o = 0; o < O; o++) {
            const p_os = A_mat[o][s];
            condEntropy -= p_os * Math.log(p_os);
          }
          ambiguity += nextBelief[s] * condEntropy;
        }

        // Mutual Information: I(o; s) = H[Q(o)] - Ambiguity
        const mutualInfo = Math.max(0, obsEntropy - ambiguity);

        // Expected Free Energy at step tau: G(pi, tau) = PragmaticRisk + Ambiguity
        const stepEFE = pragmaticRisk + ambiguity;

        cumulativeEFE += stepEFE;
        cumulativePragmatic += pragmaticRisk;
        cumulativeAmbiguity += ambiguity;
        cumulativeMutualInfo += mutualInfo;

        currentBelief = nextBelief;
      }

      evaluatedPolicies.push({
        policy,
        policyString: policy.join(" -> "),
        EFE: parseFloat(cumulativeEFE.toFixed(4)),
        pragmaticRisk: parseFloat(cumulativePragmatic.toFixed(4)),
        epistemicAmbiguity: parseFloat(cumulativeAmbiguity.toFixed(4)),
        mutualInformation: parseFloat(cumulativeMutualInfo.toFixed(4)),
        posteriorProb: 0 // populated next
      });
    }

    // 8. Softmax over policies: P(\pi) = softmax(-\gamma * G(\pi))
    const minG = Math.min(...evaluatedPolicies.map(p => p.EFE));
    let sumExp = 0;
    for (const p of evaluatedPolicies) {
      const expVal = Math.exp(-gamma * (p.EFE - minG));
      p.posteriorProb = expVal;
      sumExp += expVal;
    }
    for (const p of evaluatedPolicies) {
      p.posteriorProb = parseFloat((p.posteriorProb / sumExp).toFixed(4));
    }

    // Sort policies by ascending EFE (descending posterior probability)
    evaluatedPolicies.sort((a, b) => a.EFE - b.EFE);

    // 9. Marginal action selection for first step: P(a_1) = \sum_{\pi_1 = a_1} P(\pi)
    const actionProbabilities = {};
    for (const a of actions) actionProbabilities[a] = 0;
    for (const p of evaluatedPolicies) {
      const firstAction = p.policy[0];
      actionProbabilities[firstAction] += p.posteriorProb;
    }
    for (const a of actions) {
      actionProbabilities[a] = parseFloat(actionProbabilities[a].toFixed(4));
    }

    const bestPolicy = evaluatedPolicies[0] || null;
    const selectedAction = bestPolicy ? bestPolicy.policy[0] : actions[0];

    const updatedBeliefObj = {};
    for (let s = 0; s < S; s++) {
      updatedBeliefObj[states[s]] = parseFloat(updatedStateBelief[s].toFixed(4));
    }

    return {
      policies: evaluatedPolicies,
      bestPolicy: bestPolicy ? bestPolicy.policy : [],
      selectedAction,
      actionProbabilities,
      updatedStateBelief: updatedBeliefObj,
      minEFE: bestPolicy ? bestPolicy.EFE : 0,
      explanation: `POMDP Active Inference: Evaluated ${evaluatedPolicies.length} policies of horizon H=${horizon}. Selected optimal policy [${bestPolicy ? bestPolicy.policyString : ""}] with min EFE G=${bestPolicy ? bestPolicy.EFE : 0} (Pragmatic Risk: ${bestPolicy ? bestPolicy.pragmaticRisk : 0}, Epistemic Ambiguity: ${bestPolicy ? bestPolicy.epistemicAmbiguity : 0}, Mutual Info: ${bestPolicy ? bestPolicy.mutualInformation : 0}). Next immediate action: '${selectedAction}'.`
    };
  }

  /**
   * Phase 399 CS Upgrade: Hierarchical Generalized Active Inference with Continuous Dynamics & Laplace Approximation.
   * Minimizes Variational Free Energy F over continuous generalized coordinates of motion (position \mu, velocity \mu')
   * using precision-weighted prediction errors, hierarchical message passing, and gradient descent state/action updates.
   *
   * @param {Object} generativeModel Specification of hierarchical layers, generative functions (g, f), and precisions (\Pi_y, \Pi_x)
   * @param {Array<number>|number} observations Continuous sensory inputs y (or generalized inputs [y, y'])
   * @param {Object} [options]
   * @param {number} [options.dt=0.05] Integration step size
   * @param {number} [options.maxSteps=100] Maximum gradient descent relaxation steps
   * @param {number} [options.tolerance=1e-5] Convergence tolerance on dF/dt
   * @param {number} [options.actionLearningRate=0.1] Motor reflex action update rate
   * @returns {{
   *   freeEnergy: number,
   *   inferredStates: Array<{ layer: number, mu: number, muPrime: number }>,
   *   sensoryPredictionError: number,
   *   statePredictionErrors: number[],
   *   selectedAction: number,
   *   converged: boolean,
   *   steps: number,
   *   trajectory: Array<{ step: number, freeEnergy: number, action: number }>,
   *   explanation: string
   * }}
   */
  inferHierarchicalGeneralizedFreeEnergy(generativeModel, observations, options = {}) {
    const dt = options.dt !== undefined ? options.dt : 0.05;
    const maxSteps = options.maxSteps || 100;
    const tol = options.tolerance || 1e-5;
    const lrAction = options.actionLearningRate || 0.1;

    // Format observations y = [y0, y1] (sensory value and velocity)
    const y = Array.isArray(observations) ? observations : [Number(observations), 0];
    const y0 = y[0];
    const y1 = y.length > 1 ? y[1] : 0;

    // Generative Model Specifications:
    // Layer 1 (Sensory level): g(mu_1) = predicted y
    // Layer 2 (Hidden causes): f(mu_2) = predicted mu_1 dynamics
    const gFn = generativeModel?.g || ((mu1) => mu1);
    const dg_dmu = generativeModel?.dg_dmu || ((mu1) => 1.0);
    const fFn = generativeModel?.f || ((mu2) => mu2);
    const df_dmu = generativeModel?.df_dmu || ((mu2) => 1.0);

    // Precisions (inverse variances)
    const pi_y = generativeModel?.precisions?.y !== undefined ? generativeModel.precisions.y : 2.0;
    const pi_x1 = generativeModel?.precisions?.x1 !== undefined ? generativeModel.precisions.x1 : 1.0;
    const pi_x2 = generativeModel?.precisions?.x2 !== undefined ? generativeModel.precisions.x2 : 0.5;

    // Prior cause at top layer
    const eta_top = generativeModel?.priorMean !== undefined ? generativeModel.priorMean : 0;

    // Action-to-sensory transfer (dy / da)
    const dy_da = generativeModel?.dy_da !== undefined ? generativeModel.dy_da : 1.0;

    // Initial state estimates (generalized coordinates)
    let mu1 = generativeModel?.initialStates?.mu1 !== undefined ? generativeModel.initialStates.mu1 : y0;
    let mu1_p = generativeModel?.initialStates?.mu1_p !== undefined ? generativeModel.initialStates.mu1_p : 0;
    let mu2 = generativeModel?.initialStates?.mu2 !== undefined ? generativeModel.initialStates.mu2 : eta_top;
    let mu2_p = generativeModel?.initialStates?.mu2_p !== undefined ? generativeModel.initialStates.mu2_p : 0;

    let action = generativeModel?.initialAction !== undefined ? generativeModel.initialAction : 0;

    let converged = false;
    let stepCount = 0;
    let prevF = Infinity;
    const trajectory = [];

    let finalXi_y = 0;
    let finalXi_x1 = 0;
    let finalXi_x2 = 0;
    let currentF = 0;

    for (let step = 0; step < maxSteps; step++) {
      stepCount++;

      // 1. Current effective sensory input (influenced by action)
      const sensoryY = y0 + dy_da * action;

      // 2. Precision-weighted prediction errors
      // Sensory prediction error: \xi_y = \Pi_y * (sensoryY - g(\mu_1))
      const pred_y = gFn(mu1);
      const xi_y = pi_y * (sensoryY - pred_y);

      // Level 1 state prediction error: \xi_x1 = \Pi_x1 * (\mu_1' - f(\mu_2))
      const pred_mu1_p = fFn(mu2);
      const xi_x1 = pi_x1 * (mu1_p - pred_mu1_p);

      // Level 2 top prior prediction error: \xi_x2 = \Pi_x2 * (\mu_2 - \eta_top)
      const xi_x2 = pi_x2 * (mu2 - eta_top);

      finalXi_y = xi_y;
      finalXi_x1 = xi_x1;
      finalXi_x2 = xi_x2;

      // 3. Variational Free Energy F (Laplace sum-of-squares under Gaussian assumptions)
      currentF = 0.5 * (
        (xi_y * xi_y) / pi_y +
        (xi_x1 * xi_x1) / pi_x1 +
        (xi_x2 * xi_x2) / pi_x2
      ) - 0.5 * (Math.log(pi_y) + Math.log(pi_x1) + Math.log(pi_x2));

      trajectory.push({
        step,
        freeEnergy: parseFloat(currentF.toFixed(4)),
        action: parseFloat(action.toFixed(4)),
        mu1: parseFloat(mu1.toFixed(4)),
        mu2: parseFloat(mu2.toFixed(4))
      });

      // Check convergence
      if (Math.abs(currentF - prevF) < tol) {
        converged = true;
        break;
      }
      prevF = currentF;

      // 4. Generalized Gradient Dynamics (Friston continuous update equations):
      // \dot{\mu}_1 = \mu_1' + (\partial g / \partial \mu_1) * \xi_y
      const d_mu1 = mu1_p + dg_dmu(mu1) * xi_y;

      // \dot{\mu}_1' = - \xi_x1
      const d_mu1_p = -xi_x1;

      // \dot{\mu}_2 = \mu_2' + (\partial f / \partial \mu_2) * \xi_x1 - \xi_x2
      const d_mu2 = mu2_p + df_dmu(mu2) * xi_x1 - xi_x2;

      // \dot{\mu}_2' = - \Pi_x2 * mu2_p (damping)
      const d_mu2_p = -0.5 * mu2_p;

      // 5. Motor reflex action update: \dot{a} = - \partial F / \partial a = (\partial y / \partial a) * \xi_y
      const d_action = dy_da * xi_y;

      // State integration (Euler update)
      mu1 += d_mu1 * dt;
      mu1_p += d_mu1_p * dt;
      mu2 += d_mu2 * dt;
      mu2_p += d_mu2_p * dt;

      // Action integration
      action -= d_action * dt * lrAction;
    }

    const explanation = `Generalized Hierarchical Active Inference: Converged in ${stepCount} step(s) with Variational Free Energy F=${currentF.toFixed(4)}. Inferred states: Layer 1 (mu1=${mu1.toFixed(3)}, mu1'=${mu1_p.toFixed(3)}), Layer 2 (mu2=${mu2.toFixed(3)}). Reflex action a=${action.toFixed(3)} (Sensory error xi_y=${finalXi_y.toFixed(4)}).`;

    return {
      freeEnergy: parseFloat(currentF.toFixed(4)),
      inferredStates: [
        { layer: 1, mu: parseFloat(mu1.toFixed(4)), muPrime: parseFloat(mu1_p.toFixed(4)) },
        { layer: 2, mu: parseFloat(mu2.toFixed(4)), muPrime: parseFloat(mu2_p.toFixed(4)) }
      ],
      sensoryPredictionError: parseFloat(finalXi_y.toFixed(4)),
      statePredictionErrors: [parseFloat(finalXi_x1.toFixed(4)), parseFloat(finalXi_x2.toFixed(4))],
      selectedAction: parseFloat(action.toFixed(4)),
      converged,
      steps: stepCount,
      trajectory: trajectory.slice(0, 10),
      explanation
    };
  }

  /**
   * Phase 409 CS Upgrade: Active Inference Expected Free Energy (EFE) POMDP Planning & Curiosity-Driven Epistemic Action Selection.
   * Evaluates candidate policies \pi = (a_1, ..., a_H) across POMDP generative models <A, B, C, D> (Friston et al. 2015, Parr & Friston 2019),
   * decomposing EFE into Pragmatic Risk D_KL(Q(o) || C) and Epistemic Ambiguity E_Q(s)[H(A)], computing Mutual Information Information Gain,
   * and synthesizing precision-weighted Boltzmann policy posteriors P(\pi) = \sigma(-\gamma G).
   *
   * @param {Array<Array<number>>|Object} observationModelA Matrix A (N_o x N_s): P(o | s)
   * @param {Array<Array<Array<number>>>|Object} transitionModelB Tensor B: P(s_{t+1} | s_t, a)
   * @param {Array<number>|Object} preferenceDistC Vector C (N_o): Target observation prior distribution P(o)
   * @param {Array<number>|Object} initialBeliefD Vector D (N_s): Initial state prior belief P(s_0)
   * @param {Array<Array<number|string>>|Array<Object>} candidatePolicies Candidate action sequences
   * @param {Object} [options] Hyperparameters (precisionGamma, epistemicWeight, pragmaticWeight, actionNames)
   * @returns {Object}
   */
  evaluateExpectedFreeEnergyPOMDP(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, candidatePolicies = [], options = {}) {
    const precisionGamma = options.precisionGamma !== undefined ? options.precisionGamma : 1.0;
    const epistemicWeight = options.epistemicWeight !== undefined ? options.epistemicWeight : 1.0;
    const pragmaticWeight = options.pragmaticWeight !== undefined ? options.pragmaticWeight : 1.0;
    const actionNames = options.actionNames || [];

    // Helper: Normalize 1D probability distribution
    const normalize1D = (arr) => {
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += Math.max(1e-12, arr[i]);
      return arr.map(v => Math.max(1e-12, v) / sum);
    };

    // 1. Format Matrix A (N_o x N_s)
    let A = []; // A[o][s]
    if (Array.isArray(observationModelA)) {
      A = observationModelA.map(row => normalize1D(row));
    } else if (typeof observationModelA === "object" && observationModelA !== null) {
      if (Array.isArray(observationModelA.matrix)) {
        A = observationModelA.matrix.map(row => normalize1D(row));
      }
    }
    const numObservations = A.length;
    const numStates = A[0] ? A[0].length : 0;

    if (numObservations === 0 || numStates === 0) {
      throw new Error("ActiveInference EFE: Observation model A must be a valid non-empty N_o x N_s matrix.");
    }

    // 2. Format Transition Tensor B (N_s x N_s x N_a)
    // B[a][next_s][curr_s]
    let B = {}; // actionKey -> 2D matrix [next_s][curr_s]
    if (Array.isArray(transitionModelB)) {
      // Array of 2D matrices per action index
      for (let a = 0; a < transitionModelB.length; a++) {
        B[a] = transitionModelB[a];
      }
    } else if (typeof transitionModelB === "object" && transitionModelB !== null) {
      B = transitionModelB;
    }

    // 3. Format Target Preferences C (N_o) and State Prior D (N_s)
    let C = [];
    if (Array.isArray(preferenceDistC)) {
      C = normalize1D(preferenceDistC);
    } else if (typeof preferenceDistC === "object" && preferenceDistC !== null) {
      C = normalize1D(Object.values(preferenceDistC));
    } else {
      C = normalize1D(new Array(numObservations).fill(1 / numObservations));
    }

    let D = [];
    if (Array.isArray(initialBeliefD)) {
      D = normalize1D(initialBeliefD);
    } else if (typeof initialBeliefD === "object" && initialBeliefD !== null) {
      D = normalize1D(Object.values(initialBeliefD));
    } else {
      D = normalize1D(new Array(numStates).fill(1 / numStates));
    }

    // 4. Matrix Multiplication Helpers
    const matVecMul = (mat, vec) => {
      const res = new Array(mat.length).fill(0);
      for (let r = 0; r < mat.length; r++) {
        let sum = 0;
        for (let c = 0; c < vec.length; c++) {
          sum += (mat[r][c] || 0) * vec[c];
        }
        res[r] = sum;
      }
      return normalize1D(res);
    };

    // Transition helper: Q(s_{t+1}) = B(a) * Q(s_t)
    const applyTransition = (bMatrix, stateVec) => {
      if (!bMatrix) return [...stateVec];
      return matVecMul(bMatrix, stateVec);
    };

    // Observation helper: Q(o_t) = A * Q(s_t)
    const predictObservation = (stateVec) => {
      return matVecMul(A, stateVec);
    };

    // 5. Evaluate Expected Free Energy G(\pi) for each Policy
    const policyEvaluations = [];

    // Ensure candidatePolicies is structured
    let policiesToTest = candidatePolicies;
    if (!Array.isArray(policiesToTest) || policiesToTest.length === 0) {
      // Default: 1-step actions from B keys
      const actionKeys = Object.keys(B);
      policiesToTest = actionKeys.map(k => [k]);
    }

    for (let pIdx = 0; pIdx < policiesToTest.length; pIdx++) {
      const pol = policiesToTest[pIdx];
      const actions = Array.isArray(pol) ? pol : (pol.actions || [pol.action || pol.id]);
      const policyId = (typeof pol === "object" && pol.id) ? pol.id : `Policy_${pIdx + 1}:[${actions.join("->")}]`;

      let totalEFE = 0.0;
      let totalPragmaticCost = 0.0;
      let totalEpistemicGain = 0.0;
      let totalAmbiguity = 0.0;
      let totalDklRisk = 0.0;

      let currentBelief = [...D];
      const stepBreakdown = [];

      for (let tau = 0; tau < actions.length; tau++) {
        const a = actions[tau];
        const bMat = B[a] !== undefined ? B[a] : (B[Number(a)] || Object.values(B)[0]);

        // State belief rollout
        const nextBelief = applyTransition(bMat, currentBelief);
        // Predicted observation rollout
        const predObs = predictObservation(nextBelief);

        // a) Pragmatic Risk: D_KL(Q(o_tau | \pi) || C) = \sum_o Q(o) * (ln Q(o) - ln C(o))
        let stepDklRisk = 0.0;
        let stepInstrumentalValue = 0.0; // \sum_o Q(o) * ln C(o)
        for (let o = 0; o < numObservations; o++) {
          const q_o = Math.max(1e-12, predObs[o]);
          const c_o = Math.max(1e-12, C[o]);
          stepDklRisk += q_o * (Math.log(q_o) - Math.log(c_o));
          stepInstrumentalValue += q_o * Math.log(c_o);
        }

        // b) Ambiguity: \mathbb{E}_{Q(s)} [H(A_{., s})] = \sum_s Q(s) * ( - \sum_o A_{o,s} ln A_{o,s} )
        let stepAmbiguity = 0.0;
        for (let s = 0; s < numStates; s++) {
          let colEntropy = 0.0;
          for (let o = 0; o < numObservations; o++) {
            const a_os = Math.max(1e-12, A[o][s]);
            colEntropy -= a_os * Math.log(a_os);
          }
          stepAmbiguity += Math.max(1e-12, nextBelief[s]) * colEntropy;
        }

        // c) Total Observation Entropy: H(Q(o_tau | \pi))
        let stepObsEntropy = 0.0;
        for (let o = 0; o < numObservations; o++) {
          const q_o = Math.max(1e-12, predObs[o]);
          stepObsEntropy -= q_o * Math.log(q_o);
        }

        // d) Epistemic Information Gain / Mutual Information: I(S; O | \pi) = H(Q(o)) - Ambiguity
        const stepInfoGain = Math.max(0, stepObsEntropy - stepAmbiguity);

        // Expected Free Energy at step \tau:
        // G = \beta_pragmatic * D_KL(Q(o) || C) + \beta_ambiguity * Ambiguity - \beta_epistemic * InfoGain
        // Standard Friston formulation: G(\pi, \tau) = D_KL(Q(o) || C) + Ambiguity = - InfoGain - \sum Q(o) ln C(o)
        const stepEFE = (pragmaticWeight * stepDklRisk) + (1.0 * stepAmbiguity) - (epistemicWeight * stepInfoGain);

        totalEFE += stepEFE;
        totalPragmaticCost += stepDklRisk;
        totalEpistemicGain += stepInfoGain;
        totalAmbiguity += stepAmbiguity;
        totalDklRisk += stepDklRisk;

        stepBreakdown.push({
          step: tau + 1,
          action: a,
          actionName: actionNames[a] || String(a),
          stateBelief: nextBelief.map(v => parseFloat(v.toFixed(4))),
          predictedObs: predObs.map(v => parseFloat(v.toFixed(4))),
          stepEFE: parseFloat(stepEFE.toFixed(4)),
          epistemicInfoGain: parseFloat(stepInfoGain.toFixed(4)),
          pragmaticRisk: parseFloat(stepDklRisk.toFixed(4)),
          ambiguity: parseFloat(stepAmbiguity.toFixed(4))
        });

        currentBelief = nextBelief;
      }

      policyEvaluations.push({
        policyId,
        actions,
        horizon: actions.length,
        expectedFreeEnergy: parseFloat(totalEFE.toFixed(4)),
        pragmaticRisk: parseFloat(totalPragmaticCost.toFixed(4)),
        epistemicGain: parseFloat(totalEpistemicGain.toFixed(4)),
        totalAmbiguity: parseFloat(totalAmbiguity.toFixed(4)),
        stepBreakdown
      });
    }

    // 6. Compute Precision-Weighted Boltzmann Policy Posteriors P(\pi) = \sigma(-\gamma * G)
    const minG = Math.min(...policyEvaluations.map(p => p.expectedFreeEnergy));
    let totalBoltzmann = 0.0;
    for (const p of policyEvaluations) {
      // Shift for numerical stability
      const logit = -precisionGamma * (p.expectedFreeEnergy - minG);
      p._boltzmann = Math.exp(Math.max(-50, Math.min(50, logit)));
      totalBoltzmann += p._boltzmann;
    }

    for (const p of policyEvaluations) {
      p.policyProbability = totalBoltzmann > 0
        ? parseFloat((p._boltzmann / totalBoltzmann).toFixed(4))
        : parseFloat((1.0 / policyEvaluations.length).toFixed(4));
      delete p._boltzmann;
    }

    // Sort by lowest EFE / highest policy probability
    policyEvaluations.sort((a, b) => a.expectedFreeEnergy - b.expectedFreeEnergy || b.policyProbability - a.policyProbability);

    const optimalPolicy = policyEvaluations[0];
    const selectedAction = optimalPolicy.actions[0];
    const selectedActionName = actionNames[selectedAction] || String(selectedAction);

    const explanation = `POMDP Active Inference Policy Planning: Evaluated ${policyEvaluations.length} candidate policies over precision \\gamma=${precisionGamma}. Optimal policy "${optimalPolicy.policyId}" selected with P(\\pi)=${(optimalPolicy.policyProbability * 100).toFixed(2)}% (EFE G=${optimalPolicy.expectedFreeEnergy}, EpistemicGain=${optimalPolicy.epistemicGain}, PragmaticRisk=${optimalPolicy.pragmaticRisk}). Selected first action: "${selectedActionName}".`;
    const policySentence = `Active Inference Policy: Selected optimal policy [${optimalPolicy.policyId || optimalPolicy.name || selectedActionName}] with expected free energy G=${optimalPolicy.expectedFreeEnergy}.`;

    return {
      success: true,
      optimalPolicy,
      selectedAction,
      selectedActionName,
      candidatePolicies: policyEvaluations,
      precisionGamma,
      epistemicWeight,
      pragmaticWeight,
      numStates,
      numObservations,
      explanation,
      policySentence
    };
  }

  evaluatePolicyExpectedFreeEnergy(beliefD, policies, A, B, C, options = {}) {
    const formattedPolicies = Array.isArray(policies) ? policies.map(p => ({
      id: p.name || p.id || `policy_${p.actionIdx !== undefined ? p.actionIdx : 0}`,
      policyId: p.name || p.id || `policy_${p.actionIdx !== undefined ? p.actionIdx : 0}`,
      name: p.name || p.id || `policy_${p.actionIdx !== undefined ? p.actionIdx : 0}`,
      actions: p.actions || [p.actionIdx !== undefined ? p.actionIdx : 0]
    })) : [];
    return this.evaluateExpectedFreeEnergyPOMDP(A, B, C, beliefD, formattedPolicies, options);
  }

  /**
   * Phase 417 CS Upgrade: Maximum Causal Entropy Inverse Reinforcement Learning (MaxEnt IRL).
   * Learns unobserved reward weights \theta and latent intentional preferences from observed expert
   * behavior trajectories without reward engineering, using soft Bellman value iteration and
   * gradient matching \nabla_\theta \mathcal{L} = \mu_{\text{expert}} - \mathbb{E}_{\pi_\theta}[\mu].
   *
   * @param {string[]|number[]} states Discrete state space S
   * @param {string[]|number[]} actions Discrete action space A
   * @param {Object|Array} transitionModel Transition dynamics T(s, a, s') -> probability
   * @param {Array<Array<string|number>>} expertTrajectories Observed expert sequences of states or state-actions
   * @param {Object|Array<Array<number>>} featureMatrix State feature vectors \phi(s) \in \mathbb{R}^K
   * @param {Object} options Configuration { learningRate, epochs, discountFactor, horizon, regularization }
   * @returns {Object} Inferred reward weights \theta, recovered state rewards, soft policy, and gradient metrics
   */
  solveMaximumEntropyInverseReinforcementLearning(states = [], actions = [], transitionModel = {}, expertTrajectories = [], featureMatrix = {}, options = {}) {
    const numStates = states.length;
    const numActions = actions.length;
    if (numStates === 0 || numActions === 0 || expertTrajectories.length === 0) {
      return {
        success: false,
        error: "Insufficient parameters for MaxEnt IRL: states, actions, and expertTrajectories required."
      };
    }

    const stateMap = new Map();
    states.forEach((s, idx) => stateMap.set(String(s), idx));

    const actionMap = new Map();
    actions.forEach((a, idx) => actionMap.set(String(a), idx));

    const learningRate = options.learningRate ?? 0.05;
    const epochs = options.epochs ?? 40;
    const discount = options.discountFactor ?? 0.95;
    const avgTrajLen = expertTrajectories.length > 0 ? Math.max(1, Math.round(expertTrajectories.reduce((acc, t) => acc + (Array.isArray(t) ? t.length : 1), 0) / expertTrajectories.length)) : 15;
    const horizon = options.horizon ?? avgTrajLen;
    const l2Reg = options.regularization ?? 0.01;

    // 1. Build Feature Matrix Phi (|S| x K)
    let numFeatures = 0;
    const phi = [];
    for (let sIdx = 0; sIdx < numStates; sIdx++) {
      const sKey = String(states[sIdx]);
      let feat = [];
      if (Array.isArray(featureMatrix)) {
        feat = featureMatrix[sIdx] || [1.0];
      } else if (featureMatrix && typeof featureMatrix === "object") {
        feat = featureMatrix[sKey] || [1.0];
      } else {
        // Default 1-hot feature representation
        feat = new Array(numStates).fill(0);
        feat[sIdx] = 1.0;
      }
      numFeatures = Math.max(numFeatures, feat.length);
      phi.push(feat);
    }
    // Pad feature dimensions if needed
    for (let sIdx = 0; sIdx < numStates; sIdx++) {
      while (phi[sIdx].length < numFeatures) phi[sIdx].push(0.0);
    }

    // 2. Compute Empirical Expert Feature Expectations \mu_E
    const muExpert = new Array(numFeatures).fill(0.0);
    const initialProb0 = new Array(numStates).fill(0.0);

    for (const traj of expertTrajectories) {
      if (!Array.isArray(traj) || traj.length === 0) continue;
      const startState = typeof traj[0] === "object" ? traj[0].state : traj[0];
      const s0Idx = stateMap.get(String(startState));
      if (s0Idx !== undefined) {
        initialProb0[s0Idx] += 1.0;
      }

      let stepGamma = 1.0;
      for (let t = 0; t < traj.length; t++) {
        const item = traj[t];
        const sVal = typeof item === "object" ? item.state : item;
        const sIdx = stateMap.get(String(sVal));
        if (sIdx !== undefined) {
          for (let k = 0; k < numFeatures; k++) {
            muExpert[k] += stepGamma * phi[sIdx][k];
          }
        }
        stepGamma *= discount;
      }
    }

    const trajCount = Math.max(1, expertTrajectories.length);
    for (let k = 0; k < numFeatures; k++) muExpert[k] /= trajCount;
    const totalP0 = initialProb0.reduce((acc, v) => acc + v, 0) || 1.0;
    for (let s = 0; s < numStates; s++) initialProb0[s] /= totalP0;

    // Helper to get transition probability T(s, a, s')
    const getTransition = (sIdx, aIdx, nextIdx) => {
      const sKey = String(states[sIdx]);
      const aKey = String(actions[aIdx]);
      const nextKey = String(states[nextIdx]);

      if (typeof transitionModel === "function") {
        return transitionModel(sKey, aKey, nextKey);
      }
      if (Array.isArray(transitionModel)) {
        return transitionModel[sIdx]?.[aIdx]?.[nextIdx] ?? 0.0;
      }
      if (typeof transitionModel === "object" && transitionModel !== null) {
        if (transitionModel[sKey]?.[aKey]?.[nextKey] !== undefined) {
          return transitionModel[sKey][aKey][nextKey];
        }
        if (transitionModel[`${sKey},${aKey},${nextKey}`] !== undefined) {
          return transitionModel[`${sKey},${aKey},${nextKey}`];
        }
      }
      // Uniform fallback
      return 1.0 / numStates;
    };

    // 3. Initialize Reward Weights \theta
    let theta = new Array(numFeatures).fill(0.0);
    // Seed with small normalized prior if provided
    if (options.priorWeights && Array.isArray(options.priorWeights)) {
      for (let k = 0; k < Math.min(numFeatures, options.priorWeights.length); k++) {
        theta[k] = options.priorWeights[k];
      }
    }

    let lastGradNorm = 0.0;
    let finalRewards = new Array(numStates).fill(0.0);
    let finalPolicy = [];

    // 4. Maximum Causal Entropy IRL Gradient Ascent Loop
    for (let epoch = 0; epoch < epochs; epoch++) {
      // a. Compute current reward for each state: R(s) = \theta^T \phi(s)
      for (let s = 0; s < numStates; s++) {
        let r = 0.0;
        for (let k = 0; k < numFeatures; k++) {
          r += theta[k] * phi[s][k];
        }
        finalRewards[s] = r;
      }

      // b. Soft Backward Value Iteration: V(s) = log \sum_a exp(Q(s, a))
      let V = new Array(numStates).fill(0.0);
      const Q = Array.from({ length: numStates }, () => new Array(numActions).fill(0.0));

      for (let iter = 0; iter < 20; iter++) {
        const nextV = new Array(numStates).fill(0.0);
        for (let s = 0; s < numStates; s++) {
          let maxLogit = -Infinity;
          for (let a = 0; a < numActions; a++) {
            let expNextVal = 0.0;
            for (let nextS = 0; nextS < numStates; nextS++) {
              const prob = getTransition(s, a, nextS);
              if (prob > 0) expNextVal += prob * V[nextS];
            }
            Q[s][a] = finalRewards[s] + discount * expNextVal;
            if (Q[s][a] > maxLogit) maxLogit = Q[s][a];
          }

          // Numerically stable Log-Sum-Exp: log(\sum_a exp(Q(s, a) - max)) + max
          let sumExp = 0.0;
          for (let a = 0; a < numActions; a++) {
            sumExp += Math.exp(Math.max(-50, Math.min(50, Q[s][a] - maxLogit)));
          }
          nextV[s] = maxLogit + Math.log(Math.max(1e-12, sumExp));
        }
        V = nextV;
      }

      // c. Derive Soft Policy \pi(a | s) = exp(Q(s, a) - V(s))
      const policy = Array.from({ length: numStates }, () => new Array(numActions).fill(0.0));
      for (let s = 0; s < numStates; s++) {
        let sumP = 0.0;
        for (let a = 0; a < numActions; a++) {
          policy[s][a] = Math.exp(Math.max(-50, Math.min(50, Q[s][a] - V[s])));
          sumP += policy[s][a];
        }
        for (let a = 0; a < numActions; a++) {
          policy[s][a] = sumP > 0 ? policy[s][a] / sumP : 1.0 / numActions;
        }
      }
      finalPolicy = policy;

      // d. Forward State Frequency Propagation: D(s)
      let D = [...initialProb0];
      const DTotal = new Array(numStates).fill(0.0);
      let tGamma = 1.0;

      for (let t = 0; t < horizon; t++) {
        for (let s = 0; s < numStates; s++) {
          DTotal[s] += tGamma * D[s];
        }

        const nextD = new Array(numStates).fill(0.0);
        for (let s = 0; s < numStates; s++) {
          if (D[s] <= 0) continue;
          for (let a = 0; a < numActions; a++) {
            const pAction = policy[s][a];
            if (pAction <= 0) continue;
            for (let nextS = 0; nextS < numStates; nextS++) {
              const transProb = getTransition(s, a, nextS);
              if (transProb > 0) {
                nextD[nextS] += D[s] * pAction * transProb;
              }
            }
          }
        }
        D = nextD;
        tGamma *= discount;
      }

      // e. Synthesize Expected Feature Counts: \mu_\theta = \sum_s D(s) \phi(s)
      const muModel = new Array(numFeatures).fill(0.0);
      for (let s = 0; s < numStates; s++) {
        for (let k = 0; k < numFeatures; k++) {
          muModel[k] += DTotal[s] * phi[s][k];
        }
      }

      // f. Compute Gradient: \nabla_\theta \mathcal{L} = \mu_E - \mu_\theta - \lambda \theta
      const gradient = new Array(numFeatures).fill(0.0);
      let gradNormSq = 0.0;
      for (let k = 0; k < numFeatures; k++) {
        gradient[k] = (muExpert[k] - muModel[k]) - l2Reg * theta[k];
        gradNormSq += gradient[k] * gradient[k];
      }
      lastGradNorm = Math.sqrt(gradNormSq);

      // g. Update Parameters \theta
      for (let k = 0; k < numFeatures; k++) {
        theta[k] += learningRate * gradient[k];
      }

      // Early stop if gradient converged
      if (lastGradNorm < 1e-4) break;
    }

    // 5. Structure Named Output
    const stateRewards = {};
    states.forEach((s, idx) => {
      stateRewards[String(s)] = parseFloat(finalRewards[idx].toFixed(4));
    });

    const softPolicyMap = {};
    states.forEach((s, sIdx) => {
      const aMap = {};
      actions.forEach((a, aIdx) => {
        aMap[String(a)] = parseFloat(finalPolicy[sIdx][aIdx].toFixed(4));
      });
      softPolicyMap[String(s)] = aMap;
    });

    const explanation = `MaxEnt Inverse RL converged over ${epochs} epochs (final ||\\nabla \\mathcal{L}||=${lastGradNorm.toFixed(5)}). Inferred ${numFeatures} reward parameters \\theta across ${numStates} states from ${expertTrajectories.length} expert demonstrations.`;

    return {
      success: true,
      rewardWeightsTheta: theta.map(v => parseFloat(v.toFixed(4))),
      stateRewards,
      softPolicy: softPolicyMap,
      expertFeatureExpectations: muExpert.map(v => parseFloat(v.toFixed(4))),
      finalGradientNorm: parseFloat(lastGradNorm.toFixed(5)),
      numStates,
      numActions,
      numFeatures,
      explanation
    };
  }

  /**
   * Phase 422 CS Upgrade: Hierarchical Deep Temporal Active Inference (Friston et al. 2017/2018, Parr et al. 2022).
   * Implements nested Markov Decision Processes (MDPs) operating over disparate temporal scales:
   * 1. Multi-tier generative model: Level L (strategic) down to Level 0 (operational/sensorimotor).
   * 2. Bidirectional message passing: descending empirical priors D^(l-1) and ascending prediction errors.
   * 3. Variational Free Energy (VFE) minimization for state belief updating across nested layers.
   * 4. Expected Free Energy (EFE, G) policy selection balancing epistemic value (salience/info gain)
   *    and instrumental pragmatic value (prior preference satisfaction).
   * 
   * @param {Array<Object>} levelsSpec Specifications for each hierarchy level [level0, level1, ...]
   * @param {Array|Object} initialObservations Sensory observations at level 0
   * @param {Object} options Configuration options { policyPrecisionGamma, planningHorizon, iterations }
   * @returns {Object} Nested policy selections, state trajectories, hierarchical free energies, and explanation
   */
  solveHierarchicalDeepTemporalActiveInference(levelsSpec = [], initialObservations = null, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const gamma = options.policyPrecisionGamma || 2.0;
    const numIter = options.iterations || 16;

    // Default 2-level hierarchy if none provided
    const specs = Array.isArray(levelsSpec) && levelsSpec.length > 0 ? levelsSpec : [
      {
        name: "Sensorimotor Level 0 (Fast / Operational)",
        states: ["idle", "approaching", "interacting", "completed"],
        observations: ["obs_idle", "obs_near", "obs_engaged", "obs_success"],
        actions: ["wait", "step_forward", "engage"],
        temporalScale: 1
      },
      {
        name: "Executive Level 1 (Slow / Strategic)",
        states: ["explore_area", "acquire_target", "secure_goal"],
        observations: ["subgoal_explore", "subgoal_target", "subgoal_secured"],
        actions: ["plan_explore", "plan_target", "plan_secure"],
        temporalScale: 3
      }
    ];

    const numLevels = specs.length;

    // Helper: Softmax
    const softmax = (vec, temp = 1.0) => {
      const maxVal = Math.max(...vec);
      const exps = vec.map(v => Math.exp((v - maxVal) / temp));
      const sum = exps.reduce((a, b) => a + b, 0) || 1e-12;
      return exps.map(e => e / sum);
    };

    // Helper: KL Divergence D_KL(Q || P)
    const klDivergence = (q, p) => {
      let kl = 0;
      for (let i = 0; i < q.length; i++) {
        if (q[i] > 1e-12) {
          const pVal = Math.max(1e-12, p[i] || 1e-12);
          kl += q[i] * Math.log(q[i] / pVal);
        }
      }
      return Math.max(0, kl);
    };

    // Helper: Shannon Entropy H(Q)
    const entropy = (q) => {
      let h = 0;
      for (const val of q) {
        if (val > 1e-12) h -= val * Math.log(val);
      }
      return h;
    };

    // Instantiate and normalize generative matrices for each level
    const parsedLevels = specs.map((lvl, lIdx) => {
      const states = lvl.states || [`s0`, `s1`, `s2`];
      const observations = lvl.observations || [`o0`, `o1`, `o2`];
      const actions = lvl.actions || [`a0`, `a1`];
      const Ns = states.length;
      const No = observations.length;
      const Na = actions.length;
      const temporalScale = lvl.temporalScale || (lIdx === 0 ? 1 : 2);

      // A matrix: P(o | s) size [No][Ns]
      let A = lvl.A;
      if (!A || !Array.isArray(A) || A.length !== No) {
        // Construct standard identity/informative likelihood
        A = Array.from({ length: No }, (_, o) =>
          Array.from({ length: Ns }, (_, s) => (o === Math.min(s, No - 1) ? 0.85 : 0.15 / Math.max(1, No - 1)))
        );
      }
      // Normalize columns of A: sum_o A[o][s] = 1
      for (let s = 0; s < Ns; s++) {
        let sumCol = 0;
        for (let o = 0; o < No; o++) sumCol += A[o][s];
        sumCol = sumCol || 1;
        for (let o = 0; o < No; o++) A[o][s] /= sumCol;
      }

      // B matrix: P(s_{t+1} | s_t, a) size [Na][Ns][Ns]
      let B = lvl.B;
      if (!B || !Array.isArray(B) || B.length !== Na) {
        B = Array.from({ length: Na }, (_, a) =>
          Array.from({ length: Ns }, (_, sNext) =>
            Array.from({ length: Ns }, (_, sCurr) => {
              const target = Math.min(Ns - 1, sCurr + a);
              return sNext === target ? 0.8 : (1 - 0.8) / Math.max(1, Ns - 1);
            })
          )
        );
      }
      // Normalize columns of B for each action: sum_{sNext} B[a][sNext][sCurr] = 1
      for (let a = 0; a < Na; a++) {
        for (let sCurr = 0; sCurr < Ns; sCurr++) {
          let sumCol = 0;
          for (let sNext = 0; sNext < Ns; sNext++) sumCol += B[a][sNext][sCurr];
          sumCol = sumCol || 1;
          for (let sNext = 0; sNext < Ns; sNext++) B[a][sNext][sCurr] /= sumCol;
        }
      }

      // C vector: Prior preferences over observations ln P(o)
      let C = lvl.C;
      if (!C || !Array.isArray(C) || C.length !== No) {
        // Prefer later/goal observations
        C = Array.from({ length: No }, (_, o) => (o === No - 1 ? 2.5 : 0.0));
      }
      // Convert C to probability distribution P_C
      const pC = softmax(C, 1.0);

      // D vector: Prior over initial states P(s_1)
      let D = lvl.D;
      if (!D || !Array.isArray(D) || D.length !== Ns) {
        D = Array.from({ length: Ns }, (_, s) => (s === 0 ? 0.9 : 0.1 / Math.max(1, Ns - 1)));
      }
      const sumD = D.reduce((a, b) => a + b, 0) || 1;
      D = D.map(v => v / sumD);

      return {
        name: lvl.name || `Level ${lIdx}`,
        states,
        observations,
        actions,
        Ns,
        No,
        Na,
        temporalScale,
        A,
        B,
        C,
        pC,
        D,
        // Current beliefs Q(s) initialized to D
        beliefQ: [...D]
      };
    });

    // Handle initial sensory observations at Level 0
    let sensoryObsIdx = 0;
    if (initialObservations !== null && initialObservations !== undefined) {
      if (typeof initialObservations === "number") {
        sensoryObsIdx = Math.max(0, Math.min(parsedLevels[0].No - 1, initialObservations));
      } else if (typeof initialObservations === "string") {
        const found = parsedLevels[0].observations.indexOf(initialObservations);
        if (found !== -1) sensoryObsIdx = found;
      } else if (Array.isArray(initialObservations) && initialObservations.length > 0) {
        const first = initialObservations[0];
        if (typeof first === "number") sensoryObsIdx = Math.max(0, Math.min(parsedLevels[0].No - 1, first));
        else if (typeof first === "string") {
          const found = parsedLevels[0].observations.indexOf(first);
          if (found !== -1) sensoryObsIdx = found;
        }
      }
    }

    // Belief Updating via Bidirectional Message Passing
    // Level 0 gets bottom-up sensory observation:
    const level0 = parsedLevels[0];
    const obsLikelihood0 = new Array(level0.Ns).fill(0);
    for (let s = 0; s < level0.Ns; s++) {
      obsLikelihood0[s] = level0.A[sensoryObsIdx][s];
    }

    // Variational updates across levels
    const levelVFE = new Array(numLevels).fill(0);
    const messagesTopDown = [];
    const messagesBottomUp = [];

    for (let iter = 0; iter < numIter; iter++) {
      // 1. Bottom-up pass (from level 0 to L-1)
      for (let l = 0; l < numLevels; l++) {
        const curLvl = parsedLevels[l];
        const logPrior = curLvl.D.map(p => Math.log(Math.max(1e-12, p)));
        const logLikelihood = new Array(curLvl.Ns).fill(0);

        if (l === 0) {
          for (let s = 0; s < curLvl.Ns; s++) {
            logLikelihood[s] = Math.log(Math.max(1e-12, curLvl.A[sensoryObsIdx][s]));
          }
        } else {
          // Bottom-up message from level l-1 belief: Q(S^(l-1)) projected through A^(l)
          const lowerLvl = parsedLevels[l - 1];
          const bottomUpEvidence = new Array(curLvl.Ns).fill(0);
          for (let s = 0; s < curLvl.Ns; s++) {
            let sumEvidence = 0;
            for (let o = 0; o < Math.min(curLvl.No, lowerLvl.Ns); o++) {
              sumEvidence += curLvl.A[o][s] * lowerLvl.beliefQ[o];
            }
            bottomUpEvidence[s] = Math.log(Math.max(1e-12, sumEvidence));
          }
          for (let s = 0; s < curLvl.Ns; s++) logLikelihood[s] = bottomUpEvidence[s];
          if (iter === numIter - 1) {
            messagesBottomUp.push({ fromLevel: l - 1, toLevel: l, energy: parseFloat(bottomUpEvidence.reduce((a, b) => a + b, 0).toFixed(3)) });
          }
        }

        // Variational update: ln Q(s) = ln D(s) + ln P(o | s)
        const unnormLogQ = new Array(curLvl.Ns).fill(0);
        for (let s = 0; s < curLvl.Ns; s++) {
          unnormLogQ[s] = logPrior[s] + logLikelihood[s];
        }
        curLvl.beliefQ = softmax(unnormLogQ);
      }

      // 2. Top-down pass (from level L-1 down to 0)
      for (let l = numLevels - 1; l >= 1; l--) {
        const higherLvl = parsedLevels[l];
        const lowerLvl = parsedLevels[l - 1];

        // Descending empirical prior: D^(l-1) is modulated by higher level belief Q(S^(l))
        // Top-down predicted outcome: P(O^(l)) = A^(l) * Q(S^(l))
        const predictedLowerPrior = new Array(lowerLvl.Ns).fill(0);
        for (let o = 0; o < Math.min(higherLvl.No, lowerLvl.Ns); o++) {
          let pred = 0;
          for (let s = 0; s < higherLvl.Ns; s++) {
            pred += higherLvl.A[o][s] * higherLvl.beliefQ[s];
          }
          predictedLowerPrior[o] = Math.max(1e-12, pred);
        }

        // Normalize descending prior
        const sumPred = predictedLowerPrior.reduce((a, b) => a + b, 0) || 1;
        for (let i = 0; i < lowerLvl.Ns; i++) {
          lowerLvl.D[i] = 0.5 * lowerLvl.D[i] + 0.5 * (predictedLowerPrior[i] / sumPred);
        }

        if (iter === numIter - 1) {
          messagesTopDown.push({ fromLevel: l, toLevel: l - 1, projectedPrior: predictedLowerPrior.map(p => parseFloat(p.toFixed(4))) });
        }
      }
    }

    // Compute Variational Free Energy F for each level: F = D_KL(Q(s) || D(s)) - E_Q[ln P(o | s)]
    let totalHierarchicalVFE = 0;
    for (let l = 0; l < numLevels; l++) {
      const cur = parsedLevels[l];
      const kl = klDivergence(cur.beliefQ, cur.D);
      let expectedLogLik = 0;
      if (l === 0) {
        for (let s = 0; s < cur.Ns; s++) {
          expectedLogLik += cur.beliefQ[s] * Math.log(Math.max(1e-12, cur.A[sensoryObsIdx][s]));
        }
      } else {
        const lower = parsedLevels[l - 1];
        for (let s = 0; s < cur.Ns; s++) {
          for (let o = 0; o < Math.min(cur.No, lower.Ns); o++) {
            expectedLogLik += cur.beliefQ[s] * cur.A[o][s] * Math.log(Math.max(1e-12, cur.A[o][s]));
          }
        }
      }
      const vfe = Math.max(0, kl - expectedLogLik);
      levelVFE[l] = parseFloat(vfe.toFixed(4));
      totalHierarchicalVFE += vfe;
    }

    // 3. Expected Free Energy (EFE, G) & Policy Evaluation at Each Level
    // G(pi) = Pragmatic Risk + Epistemic Ambiguity
    // Pragmatic Risk: D_KL( Q(o | pi) || P_C(o) )
    // Epistemic Value: - E_{Q(s|pi)} [ H( A_{., s} ) ]
    const levelPolicyDecisions = [];

    for (let l = 0; l < numLevels; l++) {
      const cur = parsedLevels[l];
      const efeScores = [];
      const pragmaticScores = [];
      const epistemicScores = [];

      for (let a = 0; a < cur.Na; a++) {
        // Transition: predicted next state Q(s' | pi) = B[a] * Q(s)
        const qNextState = new Array(cur.Ns).fill(0);
        for (let sNext = 0; sNext < cur.Ns; sNext++) {
          let sumTrans = 0;
          for (let sCurr = 0; sCurr < cur.Ns; sCurr++) {
            sumTrans += cur.B[a][sNext][sCurr] * cur.beliefQ[sCurr];
          }
          qNextState[sNext] = sumTrans;
        }

        // Predicted observation Q(o' | pi) = A * Q(s' | pi)
        const qNextObs = new Array(cur.No).fill(0);
        for (let o = 0; o < cur.No; o++) {
          let sumObs = 0;
          for (let sNext = 0; sNext < cur.Ns; sNext++) {
            sumObs += cur.A[o][sNext] * qNextState[sNext];
          }
          qNextObs[o] = sumObs;
        }

        // 1. Pragmatic Value / Risk: D_KL(Q(o' | pi) || P_C)
        const pragmaticRisk = klDivergence(qNextObs, cur.pC);

        // 2. Epistemic Value / Ambiguity: Expected entropy of likelihood columns
        let expectedAmbiguity = 0;
        for (let s = 0; s < cur.Ns; s++) {
          const colLikelihood = cur.A.map(row => row[s]);
          expectedAmbiguity += qNextState[s] * entropy(colLikelihood);
        }

        // Total Expected Free Energy G = Risk + Ambiguity
        const totalG = pragmaticRisk + expectedAmbiguity;
        efeScores.push(totalG);
        pragmaticScores.push(pragmaticRisk);
        epistemicScores.push(expectedAmbiguity);
      }

      // Policy distribution P(pi) = softmax(-gamma * G)
      const negG = efeScores.map(g => -gamma * g);
      const policyPosterior = softmax(negG, 1.0);

      // Best policy
      let bestAIdx = 0;
      for (let a = 1; a < cur.Na; a++) {
        if (policyPosterior[a] > policyPosterior[bestAIdx]) bestAIdx = a;
      }

      levelPolicyDecisions.push({
        levelIndex: l,
        levelName: cur.name,
        temporalScale: cur.temporalScale,
        actions: cur.actions,
        selectedAction: cur.actions[bestAIdx],
        selectedActionIndex: bestAIdx,
        policyPosterior: policyPosterior.map(p => parseFloat(p.toFixed(4))),
        expectedFreeEnergies: efeScores.map(g => parseFloat(g.toFixed(4))),
        pragmaticRisk: pragmaticScores.map(r => parseFloat(r.toFixed(4))),
        epistemicAmbiguity: epistemicScores.map(e => parseFloat(e.toFixed(4))),
        stateBeliefQ: cur.beliefQ.map(q => parseFloat(q.toFixed(4))),
        variationalFreeEnergy: levelVFE[l]
      });
    }

    // 4. Nested Temporal Trajectory Simulation
    // Multi-tier temporal rollout: Level 1 (slow) selects strategic action, Level 0 executes nested steps
    const simulationTrajectory = [];
    const slowLvl = parsedLevels[numLevels - 1];
    const fastLvl = parsedLevels[0];
    const slowPlan = levelPolicyDecisions[numLevels - 1].selectedAction;

    let simState0 = 0;
    for (let step = 0; step < slowLvl.temporalScale; step++) {
      const bestFastAction = levelPolicyDecisions[0].selectedAction;
      const nextSimState = Math.min(fastLvl.Ns - 1, simState0 + (step === 0 ? 1 : 0));
      simulationTrajectory.push({
        macroStep: 1,
        microStep: step + 1,
        strategicGoal: slowPlan,
        tacticalAction: bestFastAction,
        currentState: fastLvl.states[simState0],
        nextState: fastLvl.states[nextSimState]
      });
      simState0 = nextSimState;
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Hierarchical Deep Temporal Active Inference: Coordinated ${numLevels} nested temporal level(s) in ${executionTimeMs.toFixed(2)}ms. Total Hierarchical VFE: ${totalHierarchicalVFE.toFixed(3)}. Strategic Level '${slowLvl.name}' selected '${levelPolicyDecisions[numLevels - 1].selectedAction}', governing ${slowLvl.temporalScale} micro-steps at Operational Level '${fastLvl.name}' (action: '${levelPolicyDecisions[0].selectedAction}').`;

    return {
      success: true,
      numLevels,
      hierarchicalFreeEnergy: parseFloat(totalHierarchicalVFE.toFixed(4)),
      levelDecisions: levelPolicyDecisions,
      simulationTrajectory,
      messagesTopDown,
      messagesBottomUp,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 423 CS Upgrade: Continuous-Time Active Inference & Generalized Filtering with Generalized Coordinates of Motion.
   * Implements continuous dynamic state estimation and motor control via the Laplace approximation of Variational Free Energy.
   *
   * @param {Object} generativeModel Continuous generative model specification (g(mu), f(mu), precisions)
   * @param {Array<number|Array<number>>} sensoryObservations Continuous observation stream or target attractor
   * @param {Object} options Configuration parameters (dt, steps, generalizedOrder, precisions, learningRates)
   * @returns {Object} Converged internal states, free energy trajectory, prediction errors, action trajectory, and diagnostics
   */
  solveGeneralizedFilteringContinuousActiveInference(generativeModel = {}, sensoryObservations = [], options = {}) {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();

    let genModel = generativeModel || {};
    let obsStream = sensoryObservations || [];
    let opts = options || {};

    if (Array.isArray(generativeModel) && !Array.isArray(sensoryObservations)) {
      obsStream = generativeModel;
      genModel = sensoryObservations || {};
      opts = options || {};
    }

    const dt = opts.dt || opts.timeStepDt || 0.05;
    const totalSteps = opts.steps || (Array.isArray(obsStream) && obsStream.length > 0 ? obsStream.length : 30);
    const order = Math.max(1, Math.min(4, opts.generalizedOrder || 2)); // 1=pos, 2=pos+vel, 3=pos+vel+acc
    const stateDim = opts.stateDim || 1;
    const obsDim = opts.obsDim || 1;

    // Precision parameters (sensory precision Pi_y and internal dynamic precision Pi_s)
    const sensoryPrecision = opts.sensoryPrecision || genModel.sensoryPrecision || 4.0;
    const statePrecision = opts.statePrecision || genModel.statePrecision || 2.0;
    const learningRateMu = opts.learningRateMu || opts.kappaMu || opts.learningRate || 0.8;
    const learningRateAction = opts.learningRateAction || opts.kappaAction || 0.5;

    // Target attractor / goal state in generalized coordinates (if specified)
    const targetState = opts.targetState || genModel.targetState || 0.0;
    const dampingCoeff = opts.damping || genModel.damping || 1.2;
    const stiffnessCoeff = opts.stiffness || genModel.stiffness || 2.0;

    // Generative functions:
    // g(mu) maps internal hidden state to sensory prediction
    const g_fn = typeof genModel.g === "function" 
      ? genModel.g 
      : (mu) => (Array.isArray(mu) ? mu[0] : Number(mu) || 0);

    // f(mu, a) specifies intrinsic state dynamics / attractor
    const f_fn = typeof genModel.f === "function"
      ? genModel.f
      : (mu, vel, act = 0) => -stiffnessCoeff * (mu - targetState) - dampingCoeff * vel + act;

    // Initial true environmental state and internal beliefs in generalized coordinates
    // True state [x, x', x'']
    let trueState = Array.isArray(genModel.initialTrueState) 
      ? [...genModel.initialTrueState] 
      : [Number(genModel.initialTrueState) || 1.5, 0.0, 0.0];
    while (trueState.length < 3) trueState.push(0.0);

    // Internal conditional expectations \tilde{\mu} = [\mu, \mu', \mu'']
    let muGen = Array.isArray(genModel.initialBelief)
      ? [...genModel.initialBelief]
      : [Number(genModel.initialBelief) || 0.0, 0.0, 0.0];
    while (muGen.length < 3) muGen.push(0.0);

    // Continuous motor action a(t)
    let action = Number(genModel.initialAction) || 0.0;

    // Simulation log history
    const trajectory = [];
    const freeEnergyHistory = [];
    const sensoryErrorHistory = [];
    const motionErrorHistory = [];
    const actionHistory = [];

    for (let t = 0; t < totalSteps; t++) {
      // 1. Determine current continuous sensory observation y(t)
      let currentObs;
      if (Array.isArray(obsStream) && t < obsStream.length) {
        const obsItem = obsStream[t];
        currentObs = typeof obsItem === "number" ? obsItem : (Array.isArray(obsItem) ? obsItem[0] : Number(obsItem?.y ?? obsItem?.value) || 0);
      } else {
        // Continuous physical generative process with sensory noise and action feedback
        const sensoryNoise = (RNG.next() - 0.5) * 0.02;
        currentObs = trueState[0] + sensoryNoise;
      }

      // Sensory generalized coordinates \tilde{y} = [y, y', y'']
      const prevObs = trajectory.length > 0 ? trajectory[trajectory.length - 1].observation : currentObs;
      const obsVel = (currentObs - prevObs) / dt;
      const obsAcc = trajectory.length > 1 ? (obsVel - trajectory[trajectory.length - 1].obsVelocity) / dt : 0.0;
      const yGen = [currentObs, obsVel, obsAcc];

      // 2. Compute Generalized Prediction Errors:
      // Sensory Prediction Error: \tilde{\varepsilon}_y = \tilde{y} - \tilde{g}(\tilde{\mu})
      const predY0 = g_fn(muGen[0]);
      const predY1 = muGen[1]; // first generalized derivative
      const predY2 = muGen[2]; // second generalized derivative

      const epsY = [
        yGen[0] - predY0,
        yGen[1] - predY1,
        yGen[2] - predY2
      ];

      // Dynamic / Motion Prediction Error: \tilde{\varepsilon}_s = D\tilde{\mu} - \tilde{f}(\tilde{\mu})
      // where D is the derivative operator: D[\mu, \mu', \mu''] = [\mu', \mu'', 0]
      const dynF0 = f_fn(muGen[0], muGen[1], action);
      const epsS = [
        muGen[1] - dynF0,
        muGen[2] - (-stiffnessCoeff * muGen[1] - dampingCoeff * muGen[2]),
        0.0
      ];

      // 3. Evaluate Laplace-encoded Variational Free Energy:
      // F = 0.5 * eps_y^T * Pi_y * eps_y + 0.5 * eps_s^T * Pi_s * eps_s - 0.5 ln|Pi_y| - 0.5 ln|Pi_s|
      let vfe = 0.5 * sensoryPrecision * (epsY[0] * epsY[0] + (order > 1 ? epsY[1] * epsY[1] : 0))
              + 0.5 * statePrecision * (epsS[0] * epsS[0] + (order > 1 ? epsS[1] * epsS[1] : 0));

      // Add log precision normalization
      vfe -= 0.5 * Math.log(Math.max(1e-6, sensoryPrecision)) + 0.5 * Math.log(Math.max(1e-6, statePrecision));
      vfe = Math.max(0, vfe);

      // 4. Perceptual Inference Update:
      // \dot{\tilde{\mu}} = D\tilde{\mu} - \kappa_\mu \nabla_{\tilde{\mu}} F
      // Gradient of F w.r.t \mu:
      // \partial F / \partial \mu_0 = - sensoryPrecision * epsY[0] * (dg/d\mu) - statePrecision * epsS[0] * (df/d\mu)
      // For standard linear observation dg/d\mu = 1, and df/d\mu = -stiffness
      const dg_dmu = 1.0;
      const df_dmu = -stiffnessCoeff;
      const df_dvel = -dampingCoeff;

      const gradF_mu0 = -sensoryPrecision * epsY[0] * dg_dmu - statePrecision * epsS[0] * df_dmu;
      const gradF_mu1 = -sensoryPrecision * epsY[1] - statePrecision * epsS[0] * df_dvel + statePrecision * epsS[0]; // adjoint term
      const gradF_mu2 = -sensoryPrecision * epsY[2] + statePrecision * epsS[1];

      // Motion dynamics with Free Energy gradient descent:
      const dMu0 = muGen[1] - learningRateMu * gradF_mu0;
      const dMu1 = muGen[2] - learningRateMu * gradF_mu1;
      const dMu2 = 0.0 - learningRateMu * gradF_mu2;

      // Integrate internal beliefs \tilde{\mu}
      muGen[0] += dMu0 * dt;
      muGen[1] += dMu1 * dt;
      muGen[2] += dMu2 * dt;

      // 5. Active Motor Reflex Arc Update:
      // \dot{a} = - \kappa_a \nabla_a F = - \kappa_a (\partial \tilde{y} / \partial a)^T \Pi_y \tilde{\varepsilon}_y
      // Sensory feedback reflex loop minimizes prediction error via environmental action
      const da = -learningRateAction * sensoryPrecision * epsY[0] * 1.2;
      action += da * dt;
      action = Math.max(-10.0, Math.min(10.0, action)); // bounded motor torque

      // 6. Environmental Generative Process Integration (True physical dynamics):
      // \ddot{x} = -stiffness * (x - targetState) - damping * \dot{x} + action
      const trueAcc = -stiffnessCoeff * (trueState[0] - targetState) - dampingCoeff * trueState[1] + action;
      trueState[2] = trueAcc;
      trueState[1] += trueAcc * dt;
      trueState[0] += trueState[1] * dt;

      // Store telemetry
      trajectory.push({
        time: parseFloat((t * dt).toFixed(3)),
        step: t + 1,
        trueState: parseFloat(trueState[0].toFixed(4)),
        trueVelocity: parseFloat(trueState[1].toFixed(4)),
        observation: parseFloat(currentObs.toFixed(4)),
        obsVelocity: parseFloat(obsVel.toFixed(4)),
        beliefPosition: parseFloat(muGen[0].toFixed(4)),
        beliefVelocity: parseFloat(muGen[1].toFixed(4)),
        beliefAcceleration: parseFloat(muGen[2].toFixed(4)),
        sensoryError: parseFloat(epsY[0].toFixed(4)),
        motionError: parseFloat(epsS[0].toFixed(4)),
        action: parseFloat(action.toFixed(4)),
        variationalFreeEnergy: parseFloat(vfe.toFixed(4))
      });

      freeEnergyHistory.push(parseFloat(vfe.toFixed(4)));
      sensoryErrorHistory.push(parseFloat(epsY[0].toFixed(4)));
      motionErrorHistory.push(parseFloat(epsS[0].toFixed(4)));
      actionHistory.push(parseFloat(action.toFixed(4)));
    }

    const initialVFE = freeEnergyHistory[0] || 0;
    const finalVFE = freeEnergyHistory[freeEnergyHistory.length - 1] || 0;
    const freeEnergySuppressionRatio = initialVFE > 0 ? (initialVFE - finalVFE) / initialVFE : 0;
    const finalBelief = {
      position: parseFloat(muGen[0].toFixed(4)),
      velocity: parseFloat(muGen[1].toFixed(4)),
      acceleration: parseFloat(muGen[2].toFixed(4))
    };
    const finalTrue = {
      position: parseFloat(trueState[0].toFixed(4)),
      velocity: parseFloat(trueState[1].toFixed(4))
    };

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Continuous Active Inference & Generalized Filtering: Evaluated ${totalSteps} time steps (dt=${dt}s, order=${order}) in ${executionTimeMs.toFixed(2)}ms. Variational Free Energy suppressed from ${initialVFE.toFixed(3)} to ${finalVFE.toFixed(3)} (${(freeEnergySuppressionRatio * 100).toFixed(1)}% reduction). Final belief mu=[${finalBelief.position}, ${finalBelief.velocity}], converged toward attractor ${targetState} with active control a=${action.toFixed(3)}.`;

    return {
      success: true,
      generalizedOrder: order,
      totalSteps,
      timeStepsExecuted: totalSteps,
      dt,
      initialVFE,
      finalVFE,
      totalVariationalFreeEnergy: freeEnergyHistory.reduce((a, b) => a + b, 0),
      freeEnergySuppressionRatio: parseFloat(freeEnergySuppressionRatio.toFixed(4)),
      finalBelief,
      finalTrueState: finalTrue,
      finalAction: parseFloat(action.toFixed(4)),
      trajectory,
      estimatedTrajectory: trajectory,
      freeEnergyHistory,
      sensoryErrorHistory,
      motionErrorHistory,
      actionHistory,
      actionsExecuted: actionHistory,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 424 CS Upgrade: Sophisticated Active Inference with Recursive Belief-Tree Search (Friston et al. 2020, Kaplan & Friston 2018).
   * Models counterfactual future belief states Q(s_{\tau+1} | o_{\tau+1}) conditioned on hypothetical future observations,
   * performing recursive backward induction / expectimax over belief spaces to resolve epistemic chaining and long-horizon curiosity.
   *
   * @param {Array<Array<number>>|Object} observationModelA Matrix A (N_o x N_s): P(o | s)
   * @param {Array<Array<Array<number>>>|Object} transitionModelB Tensor B: P(s_{t+1} | s_t, a)
   * @param {Array<number>|Object} preferenceDistC Vector C: Target observation preferences P(o)
   * @param {Array<number>|Object} initialBeliefD Vector D: Current state belief b_0 = P(s_0)
   * @param {Object} [options={}] Configuration { searchDepth, branchingFactor, precisionGamma, epistemicWeight, pragmaticWeight, actionNames, stateNames, observationNames }
   * @returns {Object} Optimal recursive policy tree, evaluated root actions, expected free energy values, and epistemic information value
   */
  solveSophisticatedActiveInferenceTreeSearch(observationModelA, transitionModelB, preferenceDistC, initialBeliefD, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const {
      searchDepth = 3,
      precisionGamma = 2.0,
      epistemicWeight = 1.0,
      pragmaticWeight = 1.0,
      actionNames = [],
      stateNames = [],
      observationNames = [],
      pruningThreshold = 1e-4
    } = options;

    // Helper: Normalize 1D probability distribution
    const normalize1D = (arr) => {
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += Math.max(1e-12, arr[i]);
      return arr.map(v => Math.max(1e-12, v) / sum);
    };

    // 1. Format Matrix A (N_o x N_s)
    let A = [];
    if (Array.isArray(observationModelA)) {
      A = observationModelA.map(row => normalize1D(row));
    } else if (typeof observationModelA === "object" && observationModelA !== null) {
      if (Array.isArray(observationModelA.matrix)) {
        A = observationModelA.matrix.map(row => normalize1D(row));
      }
    }
    const No = A.length;
    const Ns = A[0] ? A[0].length : 0;

    if (No === 0 || Ns === 0) {
      return { success: false, error: "Observation model A must be a valid non-empty N_o x N_s matrix." };
    }

    // 2. Format Transition Tensor B (Na x Ns x Ns)
    let B = [];
    let actKeys = [];
    if (Array.isArray(transitionModelB)) {
      B = transitionModelB;
      actKeys = transitionModelB.map((_, idx) => String(idx));
    } else if (typeof transitionModelB === "object" && transitionModelB !== null) {
      actKeys = Object.keys(transitionModelB);
      B = actKeys.map(k => transitionModelB[k]);
    }
    const Na = B.length;
    if (Na === 0) {
      return { success: false, error: "Transition tensor B must specify at least one action matrix." };
    }

    // 3. Format Preferences C and Initial Belief D
    let C = [];
    if (Array.isArray(preferenceDistC)) {
      C = normalize1D(preferenceDistC);
    } else if (typeof preferenceDistC === "object" && preferenceDistC !== null) {
      C = normalize1D(Object.values(preferenceDistC));
    } else {
      C = normalize1D(new Array(No).fill(1 / No));
    }

    let D = [];
    if (Array.isArray(initialBeliefD)) {
      D = normalize1D(initialBeliefD);
    } else if (typeof initialBeliefD === "object" && initialBeliefD !== null) {
      D = normalize1D(Object.values(initialBeliefD));
    } else {
      D = normalize1D(new Array(Ns).fill(1 / Ns));
    }

    // Matrix-vector operations
    const matVecMul = (mat, vec) => {
      const res = new Array(mat.length).fill(0);
      for (let r = 0; r < mat.length; r++) {
        let sum = 0;
        for (let c = 0; c < vec.length; c++) {
          sum += (mat[r][c] || 0) * vec[c];
        }
        res[r] = sum;
      }
      return normalize1D(res);
    };

    // Calculate immediate 1-step Expected Free Energy G_step(b, a, o_pred, b_next)
    // G = pragmaticCost + ambiguity - epistemicGain
    const computeStepEFE = (stateBelief, actionIdx) => {
      const bMat = B[actionIdx];
      // Propagated state belief prior to observation: \tilde{b} = B(a) * b
      const statePrior = matVecMul(bMat, stateBelief);

      // Predicted observation distribution: Q(o) = A * \tilde{b}
      const predObs = matVecMul(A, statePrior);

      // a) Pragmatic Risk: D_KL(Q(o) || C)
      let pragmaticRisk = 0;
      for (let o = 0; o < No; o++) {
        const qo = Math.max(1e-12, predObs[o]);
        const co = Math.max(1e-12, C[o]);
        pragmaticRisk += qo * (Math.log(qo) - Math.log(co));
      }

      // b) Ambiguity: E_{Q(s)} [H(A_{., s})]
      let ambiguity = 0;
      for (let s = 0; s < Ns; s++) {
        let colH = 0;
        for (let o = 0; o < No; o++) {
          const aos = Math.max(1e-12, A[o][s]);
          colH -= aos * Math.log(aos);
        }
        ambiguity += Math.max(1e-12, statePrior[s]) * colH;
      }

      // c) Observation Entropy: H(Q(o))
      let obsEntropy = 0;
      for (let o = 0; o < No; o++) {
        const qo = Math.max(1e-12, predObs[o]);
        obsEntropy -= qo * Math.log(qo);
      }

      // d) Epistemic Mutual Information: I(S; O) = H(Q(o)) - Ambiguity
      const epistemicInfoGain = Math.max(0, obsEntropy - ambiguity);

      const immediateEFE = (pragmaticWeight * pragmaticRisk) + (1.0 * ambiguity) - (epistemicWeight * epistemicInfoGain);

      return {
        immediateEFE,
        pragmaticRisk,
        epistemicInfoGain,
        ambiguity,
        statePrior,
        predObs
      };
    };

    // Bayesian Belief Update upon hypothetical observation o: b'(s | o) \propto A[o][s] * \tilde{b}[s]
    const updateBeliefHypothetical = (statePrior, obsIdx) => {
      const unnormalized = new Array(Ns).fill(0);
      for (let s = 0; s < Ns; s++) {
        unnormalized[s] = (A[obsIdx][s] || 1e-12) * statePrior[s];
      }
      return normalize1D(unnormalized);
    };

    let totalNodesEvaluated = 0;

    // Recursive Sophisticated Belief-Tree Search (Expectimax over counterfactual beliefs)
    const recursiveBeliefSearch = (currentBelief, depthRemaining) => {
      totalNodesEvaluated++;

      if (depthRemaining <= 0) {
        return {
          minEFE: 0,
          bestAction: null,
          actionValues: [],
          tree: null
        };
      }

      const actionEvaluations = [];

      for (let a = 0; a < Na; a++) {
        const stepStats = computeStepEFE(currentBelief, a);
        let futureExpectedEFE = 0;
        const hypotheticalBranches = [];

        if (depthRemaining > 1) {
          // Average over all possible future observations o \sim Q(o | \tilde{b})
          for (let o = 0; o < No; o++) {
            const pObs = stepStats.predObs[o];
            if (pObs < pruningThreshold) continue; // Branch pruning

            // Recursive posterior belief state Q(s_{t+1} | o)
            const futureBelief = updateBeliefHypothetical(stepStats.statePrior, o);
            const futureSubtree = recursiveBeliefSearch(futureBelief, depthRemaining - 1);

            futureExpectedEFE += pObs * futureSubtree.minEFE;

            hypotheticalBranches.push({
              hypotheticalObs: o,
              obsProb: parseFloat(pObs.toFixed(4)),
              posteriorBelief: futureBelief.map(b => parseFloat(b.toFixed(4))),
              branchMinEFE: parseFloat(futureSubtree.minEFE.toFixed(4)),
              childBestAction: futureSubtree.bestAction
            });
          }
        }

        const cumulativeEFE = stepStats.immediateEFE + futureExpectedEFE;

        actionEvaluations.push({
          actionIndex: a,
          actionKey: actKeys[a],
          actionName: actionNames[a] || actKeys[a] || `Action_${a}`,
          cumulativeEFE: parseFloat(cumulativeEFE.toFixed(4)),
          immediateEFE: parseFloat(stepStats.immediateEFE.toFixed(4)),
          futureExpectedEFE: parseFloat(futureExpectedEFE.toFixed(4)),
          pragmaticRisk: parseFloat(stepStats.pragmaticRisk.toFixed(4)),
          epistemicInfoGain: parseFloat(stepStats.epistemicInfoGain.toFixed(4)),
          ambiguity: parseFloat(stepStats.ambiguity.toFixed(4)),
          hypotheticalBranches: hypotheticalBranches.slice(0, 4) // Store top branches
        });
      }

      // Sort actions by lowest cumulative EFE
      actionEvaluations.sort((a, b) => a.cumulativeEFE - b.cumulativeEFE);
      const bestActionEval = actionEvaluations[0];

      return {
        minEFE: bestActionEval.cumulativeEFE,
        bestAction: bestActionEval.actionKey,
        bestActionName: bestActionEval.actionName,
        actionEvaluations
      };
    };

    // Execute root-level tree search
    const treeResult = recursiveBeliefSearch(D, searchDepth);

    // Compute Softmax Boltzmann Action Posteriors at Root: P(a) = \sigma(-\gamma * G(a))
    const minG = treeResult.actionEvaluations[0].cumulativeEFE;
    let sumExp = 0;
    for (const act of treeResult.actionEvaluations) {
      act.boltzmannWeight = Math.exp(-precisionGamma * (act.cumulativeEFE - minG));
      sumExp += act.boltzmannWeight;
    }
    for (const act of treeResult.actionEvaluations) {
      act.actionProbability = parseFloat((act.boltzmannWeight / (sumExp || 1e-12)).toFixed(4));
      delete act.boltzmannWeight;
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const explanation = `Sophisticated Active Inference Belief-Tree Search (Horizon H=${searchDepth}): Evaluated ${totalNodesEvaluated} counterfactual belief nodes across ${Na} actions and ${No} observations in ${executionTimeMs.toFixed(2)}ms. Selected optimal root action: '${treeResult.bestActionName}' (EFE G=${treeResult.minEFE.toFixed(4)}, P(a)=${(treeResult.actionEvaluations[0].actionProbability * 100).toFixed(2)}%, Epistemic Gain=${treeResult.actionEvaluations[0].epistemicInfoGain.toFixed(4)}, Pragmatic Risk=${treeResult.actionEvaluations[0].pragmaticRisk.toFixed(4)}).`;

    return {
      success: true,
      searchDepth,
      totalNodesEvaluated,
      selectedAction: treeResult.bestAction,
      selectedActionName: treeResult.bestActionName,
      minEFE: treeResult.minEFE,
      rootActionEvaluations: treeResult.actionEvaluations,
      initialBelief: D.map(d => parseFloat(d.toFixed(4))),
      targetPreferences: C.map(c => parseFloat(c.toFixed(4))),
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 425 CS Upgrade: Decentralized Macro-Action Dec-POMDP Resolution via Dec-MCTS.
   * Delegated to CognitiveSwarmEngine.
   */
  solveDecentralizedMacroActionDecPOMDP(decPOMDPModel = {}, initialBelief = {}, horizon = 4, options = {}) {
    if (this.agent?.cognitiveSwarmEngine?.solveDecentralizedMacroActionDecPOMDP) {
      return this.agent.cognitiveSwarmEngine.solveDecentralizedMacroActionDecPOMDP(decPOMDPModel, initialBelief, horizon, options);
    }
    if (this.agent?.swarmEngine?.solveDecentralizedMacroActionDecPOMDP) {
      return this.agent.swarmEngine.solveDecentralizedMacroActionDecPOMDP(decPOMDPModel, initialBelief, horizon, options);
    }
    const cse = new CognitiveSwarmEngine(this.agent);
    return cse.solveDecentralizedMacroActionDecPOMDP(decPOMDPModel, initialBelief, horizon, options);
  }

  /**
   * Phase 426 CS Upgrade: Bayesian Model Reduction (BMR / Friston et al. 2016, 2018) for Active Inference Structure Learning.
   * Analytically computes the Free Energy / Log Evidence and reduced parameter posteriors for alternative priors,
   * pruned transition pathways, and reduced sensory modalities without re-sampling or refitting.
   *
   * @param {Object} fullGenerativeModel Full generative model with Dirichlet concentration matrices { A, B, C, D, priorA, priorB, priorD }
   * @param {Array<Object>} candidatePriorsOrModalityPrunings Array of candidate reduced hypotheses { id: string, reducedPriorA, reducedPriorB, reducedPriorD, prunedModalities }
   * @param {Object} [options={}] Configuration { computeBMA: true, occamThreshold: 0.0 }
   * @returns {Object} Relative Free Energies (Delta F), posterior model probabilities P(m|y), Bayesian Model Average (BMA), and optimal model selection
   */
  solveBayesianModelReductionActiveInference(fullGenerativeModel = {}, candidatePriorsOrModalityPrunings = [], options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const {
      computeBMA = true,
      occamThreshold = 0.0
    } = options;

    // Accurate Lanczos approximation for log-gamma ln(Gamma(x))
    const logGamma = (z) => {
      if (z <= 0) return 0;
      const c = [
        0.99999999999980993, 676.5203681218851, -1259.1392167224028,
        771.32342877765313, -176.61502916214059, 12.507343278686905,
        -0.138571095857209, 9.9843695780195716e-6, 1.5056327351493116e-7
      ];
      const g = 7;
      let x = c[0];
      for (let i = 1; i < c.length; i++) {
        x += c[i] / (z + i - 1);
      }
      const t = z + g - 0.5;
      return 0.5 * Math.log(2 * Math.PI) + (z - 0.5) * Math.log(t) - t + Math.log(x);
    };

    // Calculate Dirichlet Log Evidence / Free Energy for a parameter concentration vector/matrix
    // ln B(alpha) = sum ln Gamma(alpha_i) - ln Gamma(sum alpha_i)
    const logDirichletBeta = (alphaArray) => {
      let sumAlpha = 0;
      let sumLogGamma = 0;
      for (let i = 0; i < alphaArray.length; i++) {
        const a = Math.max(1e-4, Number(alphaArray[i]) || 1.0);
        sumAlpha += a;
        sumLogGamma += logGamma(a);
      }
      return sumLogGamma - logGamma(sumAlpha);
    };

    // Extract Dirichlet concentrations of Full Model (Posterior & Prior)
    const fullPostA = fullGenerativeModel.A || [1, 1, 1];
    const fullPriorA = fullGenerativeModel.priorA || Array(fullPostA.length).fill(1.0);

    const fullPostB = fullGenerativeModel.B || [1, 1];
    const fullPriorB = fullGenerativeModel.priorB || Array(fullPostB.length).fill(1.0);

    const fullPostD = fullGenerativeModel.D || [1, 1];
    const fullPriorD = fullGenerativeModel.priorD || Array(fullPostD.length).fill(1.0);

    // Compute Delta F for a single Dirichlet component
    // Delta F = [ln B(alpha_red) - ln B(alpha_full)] - [ln B(alpha0_red) - ln B(alpha0_full)]
    const computeComponentDeltaF = (postFull, priorFull, priorRed) => {
      const postRed = new Float64Array(postFull.length);
      for (let i = 0; i < postFull.length; i++) {
        // Analytical BMR update: postRed = postFull + priorRed - priorFull
        postRed[i] = Math.max(1e-4, postFull[i] + (priorRed[i] ?? 1.0) - (priorFull[i] ?? 1.0));
      }

      const term1 = logDirichletBeta(postRed) - logDirichletBeta(postFull);
      const term2 = logDirichletBeta(priorRed) - logDirichletBeta(priorFull);

      const deltaF = term1 - term2;
      return { deltaF, postRed: Array.from(postRed) };
    };

    const candidates = Array.isArray(candidatePriorsOrModalityPrunings) && candidatePriorsOrModalityPrunings.length > 0
      ? candidatePriorsOrModalityPrunings
      : [
          { id: "full_model", priorA: fullPriorA, priorB: fullPriorB, priorD: fullPriorD },
          { id: "sparse_priors", priorA: fullPriorA.map(v => Math.max(0.1, v * 0.5)), priorB: fullPriorB, priorD: fullPriorD }
        ];

    const modelEvaluations = [];
    let bestModel = null;
    let maxDeltaF = -Infinity;

    for (const cand of candidates) {
      const redPriorA = cand.reducedPriorA || cand.priorA || fullPriorA;
      const redPriorB = cand.reducedPriorB || cand.priorB || fullPriorB;
      const redPriorD = cand.reducedPriorD || cand.priorD || fullPriorD;

      const evalA = computeComponentDeltaF(fullPostA, fullPriorA, redPriorA);
      const evalB = computeComponentDeltaF(fullPostB, fullPriorB, redPriorB);
      const evalD = computeComponentDeltaF(fullPostD, fullPriorD, redPriorD);

      const totalDeltaF = evalA.deltaF + evalB.deltaF + evalD.deltaF;

      const evalRecord = {
        modelId: cand.id || `reduced_model_${modelEvaluations.length + 1}`,
        deltaF: parseFloat(totalDeltaF.toFixed(4)),
        deltaF_A: parseFloat(evalA.deltaF.toFixed(4)),
        deltaF_B: parseFloat(evalB.deltaF.toFixed(4)),
        deltaF_D: parseFloat(evalD.deltaF.toFixed(4)),
        reducedPostA: evalA.postRed,
        reducedPostB: evalB.postRed,
        reducedPostD: evalD.postRed,
        prunedModalities: cand.prunedModalities || []
      };

      modelEvaluations.push(evalRecord);

      if (totalDeltaF > maxDeltaF) {
        maxDeltaF = totalDeltaF;
        bestModel = evalRecord;
      }
    }

    // Softmax normalization over Delta F to compute posterior model probabilities P(m_k | y)
    let maxF = -Infinity;
    for (const m of modelEvaluations) {
      if (m.deltaF > maxF) maxF = m.deltaF;
    }

    let expSum = 0;
    for (const m of modelEvaluations) {
      m.unnormProb = Math.exp(m.deltaF - maxF);
      expSum += m.unnormProb;
    }

    for (const m of modelEvaluations) {
      m.posteriorProbability = parseFloat((m.unnormProb / expSum).toFixed(4));
      delete m.unnormProb;
    }

    // Bayesian Model Averaging (BMA)
    let bmaA = null;
    if (computeBMA && modelEvaluations.length > 0) {
      bmaA = new Float64Array(fullPostA.length);
      for (const m of modelEvaluations) {
        for (let i = 0; i < fullPostA.length; i++) {
          bmaA[i] += m.posteriorProbability * m.reducedPostA[i];
        }
      }
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Bayesian Model Reduction (BMR): Evaluated ${modelEvaluations.length} generative models analytically in ${executionTimeMs.toFixed(2)}ms. Optimal model: '${bestModel?.modelId}' with Free Energy gain Delta F = ${bestModel?.deltaF.toFixed(3)} (Posterior prob = ${(bestModel?.posteriorProbability * 100).toFixed(1)}%).`;

    return {
      success: true,
      bestModelId: bestModel?.modelId,
      bestDeltaF: bestModel?.deltaF,
      modelEvaluations,
      bayesianModelAverageA: bmaA ? Array.from(bmaA) : null,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 427 CS Upgrade: Information-Theoretic Action Empowerment & Transfer Entropy (Klyubin et al. 2005, Schreiber 2000).
   * Computes action empowerment E(s) = max_p(a) I(A; S' | s) via the Blahut-Arimoto channel capacity algorithm,
   * alongside non-linear directed Transfer Entropy T_{X -> Y} quantifying causal epistemic flow between time-series signals.
   *
   * @param {Object} transitionModel State transition distributions P(s' | s, a) { states: Array<string>, actions: Array<string>, transitions: Object<state, Object<action, Object<state, number>>> }
   * @param {string|Object} currentBelief Current state or belief distribution { [state]: number }
   * @param {number} [horizon=1] Action sequence horizon
   * @param {Object} [options={}] Configuration { signalX: Array<number>, signalY: Array<number>, maxIterations: 100, tolerance: 1e-5 }
   * @returns {Object} Empowerment E(s) in bits, optimal action distribution p*(a), reachability matrix, and directed Transfer Entropy metrics
   */
  solveInformationTheoreticEmpowermentAndTransferEntropy(transitionModel = {}, currentBelief = "s0", horizon = 1, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const states = transitionModel.states || ["s0", "s1", "s2"];
    const actions = transitionModel.actions || ["a0", "a1"];
    const transitions = transitionModel.transitions || {};
    const {
      signalX = null,
      signalY = null,
      maxIterations = 100,
      tolerance = 1e-6
    } = options;

    const numStates = states.length;
    const numActions = actions.length;

    // 1. Construct Channel Transition Matrix W[a, s'] = P(S' = s' | A = a, S = s_curr)
    const startState = typeof currentBelief === "string" ? currentBelief : states[0];
    const W = []; // numActions x numStates

    for (let a = 0; a < numActions; a++) {
      const act = actions[a];
      const row = new Float64Array(numStates);
      const trans = transitions[startState]?.[act] || {};
      let sum = 0;
      for (let s = 0; s < numStates; s++) {
        const p = Number(trans[states[s]]) || (1.0 / numStates);
        row[s] = p;
        sum += p;
      }
      for (let s = 0; s < numStates; s++) {
        row[s] /= (sum > 0 ? sum : 1.0);
      }
      W.push(row);
    }

    // 2. Blahut-Arimoto Algorithm for Channel Capacity C = max_p(a) I(A; S')
    // Initialize uniform input distribution p(a) = 1 / |A|
    let p = new Float64Array(numActions).fill(1.0 / numActions);
    let empowermentBits = 0.0;
    let iterations = 0;

    for (let iter = 0; iter < maxIterations; iter++) {
      iterations++;
      // Step A: compute posterior q(a | s') = p(a) * W[a, s'] / sum_a' p(a') * W[a', s']
      // Marginal output distribution p(s') = sum_a p(a) * W[a, s']
      const pOutput = new Float64Array(numStates);
      for (let s = 0; s < numStates; s++) {
        for (let a = 0; a < numActions; a++) {
          pOutput[s] += p[a] * W[a][s];
        }
      }

      // Step B: compute exponents c(a) = exp( sum_s' W[a, s'] * log2( W[a, s'] / pOutput[s'] ) )
      const c = new Float64Array(numActions);
      for (let a = 0; a < numActions; a++) {
        let sumLog = 0;
        for (let s = 0; s < numStates; s++) {
          if (W[a][s] > 1e-12 && pOutput[s] > 1e-12) {
            sumLog += W[a][s] * Math.log2(W[a][s] / pOutput[s]);
          }
        }
        c[a] = Math.exp(sumLog);
      }

      // Step C: update input distribution p(a) = p(a) * c(a) / sum_a' p(a') * c(a')
      const nextP = new Float64Array(numActions);
      let sumP = 0;
      for (let a = 0; a < numActions; a++) {
        nextP[a] = p[a] * c[a];
        sumP += nextP[a];
      }

      let maxDiff = 0;
      for (let a = 0; a < numActions; a++) {
        nextP[a] /= (sumP > 0 ? sumP : 1.0);
        const diff = Math.abs(nextP[a] - p[a]);
        if (diff > maxDiff) maxDiff = diff;
      }

      p = nextP;

      // Compute current Mutual Information I(A; S')
      let mi = 0;
      for (let a = 0; a < numActions; a++) {
        for (let s = 0; s < numStates; s++) {
          if (W[a][s] > 1e-12 && pOutput[s] > 1e-12 && p[a] > 1e-12) {
            mi += p[a] * W[a][s] * Math.log2(W[a][s] / pOutput[s]);
          }
        }
      }
      empowermentBits = Math.max(0, mi);

      if (maxDiff < tolerance) break;
    }

    const optimalActionPolicy = {};
    for (let a = 0; a < numActions; a++) {
      optimalActionPolicy[actions[a]] = parseFloat(p[a].toFixed(4));
    }

    // 3. Directed Transfer Entropy Calculation T_{X -> Y} (Schreiber 2000)
    let transferEntropy_XtoY = 0.0;
    let transferEntropy_YtoX = 0.0;
    let netCausalDirectionality = 0.0;

    if (Array.isArray(signalX) && Array.isArray(signalY) && signalX.length > 5 && signalY.length > 5) {
      const N = Math.min(signalX.length, signalY.length);
      // Discretize continuous signals into binary/tertiary bins
      const binX = new Int8Array(N);
      const binY = new Int8Array(N);

      let meanX = 0, meanY = 0;
      for (let i = 0; i < N; i++) {
        meanX += signalX[i];
        meanY += signalY[i];
      }
      meanX /= N;
      meanY /= N;

      for (let i = 0; i < N; i++) {
        binX[i] = signalX[i] >= meanX ? 1 : 0;
        binY[i] = signalY[i] >= meanY ? 1 : 0;
      }

      // Count joint distributions for T_{X -> Y}: p(y_{t+1}, y_t, x_t)
      const count_yyx = new Map(); // "y_next,y_curr,x_curr"
      const count_yx = new Map();  // "y_curr,x_curr"
      const count_yy = new Map();  // "y_next,y_curr"
      const count_y = new Map();   // "y_curr"
      const totalSamples = N - 1;

      for (let t = 0; t < totalSamples; t++) {
        const yn = binY[t + 1], yc = binY[t], xc = binX[t];
        const k_yyx = `${yn},${yc},${xc}`;
        const k_yx = `${yc},${xc}`;
        const k_yy = `${yn},${yc}`;
        const k_y = `${yc}`;

        count_yyx.set(k_yyx, (count_yyx.get(k_yyx) || 0) + 1);
        count_yx.set(k_yx, (count_yx.get(k_yx) || 0) + 1);
        count_yy.set(k_yy, (count_yy.get(k_yy) || 0) + 1);
        count_y.set(k_y, (count_y.get(k_y) || 0) + 1);
      }

      for (const [k_yyx, count] of count_yyx.entries()) {
        const [yn, yc, xc] = k_yyx.split(",").map(Number);
        const p_yyx = count / totalSamples;
        const p_yx = (count_yx.get(`${yc},${xc}`) || 1) / totalSamples;
        const p_yy = (count_yy.get(`${yn},${yc}`) || 1) / totalSamples;
        const p_y = (count_y.get(`${yc}`) || 1) / totalSamples;

        const p_yNext_given_yx = p_yyx / p_yx;
        const p_yNext_given_y = p_yy / p_y;

        if (p_yNext_given_yx > 1e-9 && p_yNext_given_y > 1e-9) {
          transferEntropy_XtoY += p_yyx * Math.log2(p_yNext_given_yx / p_yNext_given_y);
        }
      }
      transferEntropy_XtoY = Math.max(0, transferEntropy_XtoY);

      // Reverse direction T_{Y -> X}
      const count_xxy = new Map();
      const count_xy = new Map();
      const count_xx = new Map();
      const count_x = new Map();

      for (let t = 0; t < totalSamples; t++) {
        const xn = binX[t + 1], xc = binX[t], yc = binY[t];
        const k_xxy = `${xn},${xc},${yc}`;
        const k_xy = `${xc},${yc}`;
        const k_xx = `${xn},${xc}`;
        const k_x = `${xc}`;

        count_xxy.set(k_xxy, (count_xxy.get(k_xxy) || 0) + 1);
        count_xy.set(k_xy, (count_xy.get(k_xy) || 0) + 1);
        count_xx.set(k_xx, (count_xx.get(k_xx) || 0) + 1);
        count_x.set(k_x, (count_x.get(k_x) || 0) + 1);
      }

      for (const [k_xxy, count] of count_xxy.entries()) {
        const [xn, xc, yc] = k_xxy.split(",").map(Number);
        const p_xxy = count / totalSamples;
        const p_xy = (count_xy.get(`${xc},${yc}`) || 1) / totalSamples;
        const p_xx = (count_xx.get(`${xn},${xc}`) || 1) / totalSamples;
        const p_x = (count_x.get(`${xc}`) || 1) / totalSamples;

        const p_xNext_given_xy = p_xxy / p_xy;
        const p_xNext_given_x = p_xx / p_x;

        if (p_xNext_given_xy > 1e-9 && p_xNext_given_x > 1e-9) {
          transferEntropy_YtoX += p_xxy * Math.log2(p_xNext_given_xy / p_xNext_given_x);
        }
      }
      transferEntropy_YtoX = Math.max(0, transferEntropy_YtoX);
      netCausalDirectionality = transferEntropy_XtoY - transferEntropy_YtoX;
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `Information-Theoretic Empowerment (Blahut-Arimoto): Evaluated state '${startState}' over ${numActions} action(s) -> ${numStates} state(s). Channel Capacity / Empowerment E(s) = ${empowermentBits.toFixed(4)} bits (${iterations} iterations). Transfer Entropy: T_{X->Y} = ${transferEntropy_XtoY.toFixed(4)} bits, T_{Y->X} = ${transferEntropy_YtoX.toFixed(4)} bits, Net Causality = ${netCausalDirectionality.toFixed(4)} in ${executionTimeMs.toFixed(2)}ms.`;

    return {
      success: true,
      empowermentBits: parseFloat(empowermentBits.toFixed(4)),
      optimalActionPolicy,
      iterations,
      startState,
      transferEntropy: {
        X_to_Y: parseFloat(transferEntropy_XtoY.toFixed(4)),
        Y_to_X: parseFloat(transferEntropy_YtoX.toFixed(4)),
        netCausalDirectionality: parseFloat(netCausalDirectionality.toFixed(4))
      },
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 434 CS Upgrade: Sequential Monte Carlo (SMC) Particle Smoothing & Multimodal Belief Filtering.
   * Grounded in Doucet, Godsill & Andrieu (2000), Gordon, Salmond & Smith (1993), and Kitagawa (1996).
   *
   * Formulates forward particle filtering with Systematic Resampling and backward smoothing recursion
   * to accurately track non-Gaussian multimodal belief states in non-linear dynamic POMDPs.
   *
   * @param {Object|Function} transitionModel P(x_t | x_{t-1}, u_{t-1}) or transition matrix
   * @param {Object|Function} observationModel P(y_t | x_t) or emission matrix
   * @param {Array<any>} observations Sequence of observations Y_{1:T}
   * @param {number} numParticles Number of Monte Carlo particles N (default 100)
   * @param {Object} options Configuration parameters (stateSpace, actions, resamplingThreshold)
   * @returns {Object} Filtered beliefs, smoothed trajectories, ESS trajectory, multimodal cluster peaks, and free energy surprise
   */
  solveParticleSmoothingAndMultimodalBeliefFiltering(
    transitionModel = {},
    observationModel = {},
    observations = [],
    numParticles = 100,
    options = {}
  ) {
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const {
      stateSpace = ["state0", "state1", "state2"],
      initialBelief = null,
      resamplingThreshold = 0.5, // Resample when ESS < N * threshold
      actions = []
    } = options;

    const T = observations.length;
    const numStates = stateSpace.length;
    const stateToIndex = new Map();
    stateSpace.forEach((s, idx) => stateToIndex.set(s, idx));

    const N = Math.max(10, Math.min(2000, numParticles));
    const essThreshold = N * resamplingThreshold;

    // Helper: sample from categorical distribution
    const sampleCategorical = (probs) => {
      const r = Math.random();
      let cum = 0;
      for (let i = 0; i < probs.length; i++) {
        cum += probs[i];
        if (r <= cum || i === probs.length - 1) return i;
      }
      return probs.length - 1;
    };

    // Helper: evaluate transition probability P(x_next | x_curr, u)
    const getTransitionProb = (xNextIdx, xCurrIdx, act = null) => {
      const xNext = stateSpace[xNextIdx];
      const xCurr = stateSpace[xCurrIdx];

      if (typeof transitionModel === "function") {
        return Math.max(1e-12, Number(transitionModel(xNext, xCurr, act)) || 0);
      }
      if (typeof transitionModel === "object" && transitionModel !== null) {
        if (act && transitionModel[act] && transitionModel[act][xCurr] && transitionModel[act][xCurr][xNext] !== undefined) {
          return Math.max(1e-12, Number(transitionModel[act][xCurr][xNext]));
        }
        if (transitionModel[xCurr] && transitionModel[xCurr][xNext] !== undefined) {
          return Math.max(1e-12, Number(transitionModel[xCurr][xNext]));
        }
        const key = `${xCurr}->${xNext}`;
        if (transitionModel[key] !== undefined) {
          return Math.max(1e-12, Number(transitionModel[key]));
        }
      }
      // Uniform fallback
      return 1.0 / numStates;
    };

    // Helper: evaluate observation likelihood P(y | x)
    const getObservationLikelihood = (obs, xIdx) => {
      const state = stateSpace[xIdx];
      if (typeof observationModel === "function") {
        return Math.max(1e-12, Number(observationModel(obs, state)) || 0);
      }
      if (typeof observationModel === "object" && observationModel !== null) {
        if (observationModel[state] && observationModel[state][obs] !== undefined) {
          return Math.max(1e-12, Number(observationModel[state][obs]));
        }
        const key = `${state}->${obs}`;
        if (observationModel[key] !== undefined) {
          return Math.max(1e-12, Number(observationModel[key]));
        }
      }
      // String or numeric distance fallback
      if (String(obs) === String(state)) return 0.9;
      return 0.1 / Math.max(1, numStates - 1);
    };

    // Initial prior distribution
    const initProbs = new Float64Array(numStates);
    if (initialBelief && typeof initialBelief === "object") {
      let sumP = 0;
      for (let i = 0; i < numStates; i++) {
        const val = Number(initialBelief[stateSpace[i]]) || 0;
        initProbs[i] = Math.max(0, val);
        sumP += initProbs[i];
      }
      if (sumP > 0) {
        for (let i = 0; i < numStates; i++) initProbs[i] /= sumP;
      } else {
        initProbs.fill(1.0 / numStates);
      }
    } else {
      initProbs.fill(1.0 / numStates);
    }

    // Initialize particles: particles[t][i] = stateIndex
    const particleStates = Array.from({ length: T + 1 }, () => new Int32Array(N));
    const particleWeights = Array.from({ length: T + 1 }, () => new Float64Array(N).fill(1.0 / N));
    const essTrajectory = new Float64Array(T + 1);
    const resamplingEvents = [];

    // t = 0 particles
    for (let i = 0; i < N; i++) {
      particleStates[0][i] = sampleCategorical(initProbs);
    }
    essTrajectory[0] = N;

    // Systematic Resampling operator
    const systematicResample = (states, weights) => {
      const newStates = new Int32Array(N);
      const cumWeights = new Float64Array(N);
      cumWeights[0] = weights[0];
      for (let i = 1; i < N; i++) {
        cumWeights[i] = cumWeights[i - 1] + weights[i];
      }

      const u0 = Math.random() / N;
      let j = 0;
      for (let i = 0; i < N; i++) {
        const target = u0 + i / N;
        while (j < N - 1 && target > cumWeights[j]) {
          j++;
        }
        newStates[i] = states[j];
      }
      return newStates;
    };

    // 1. Forward Sequential Importance Resampling (SIR)
    for (let t = 1; t <= T; t++) {
      const obs = observations[t - 1];
      const act = actions[t - 1] || null;

      // Propagation step: sample x_t^(i) ~ P(x_t | x_{t-1}^(i))
      for (let i = 0; i < N; i++) {
        const prevIdx = particleStates[t - 1][i];
        const transProbs = new Float64Array(numStates);
        for (let s = 0; s < numStates; s++) {
          transProbs[s] = getTransitionProb(s, prevIdx, act);
        }
        // Normalize transition
        let sumTrans = 0;
        for (let s = 0; s < numStates; s++) sumTrans += transProbs[s];
        if (sumTrans > 0) {
          for (let s = 0; s < numStates; s++) transProbs[s] /= sumTrans;
        }

        const nextIdx = sampleCategorical(transProbs);
        particleStates[t][i] = nextIdx;

        // Weight update with observation likelihood
        const likelihood = getObservationLikelihood(obs, nextIdx);
        particleWeights[t][i] = particleWeights[t - 1][i] * likelihood;
      }

      // Normalize weights
      let totalW = 0;
      for (let i = 0; i < N; i++) totalW += particleWeights[t][i];
      if (totalW > 0) {
        for (let i = 0; i < N; i++) particleWeights[t][i] /= totalW;
      } else {
        particleWeights[t].fill(1.0 / N);
      }

      // Compute Effective Sample Size ESS
      let sumSqW = 0;
      for (let i = 0; i < N; i++) sumSqW += particleWeights[t][i] * particleWeights[t][i];
      const ess = sumSqW > 0 ? 1.0 / sumSqW : 1.0;
      essTrajectory[t] = parseFloat(ess.toFixed(2));

      // Resampling if ESS degenerates
      if (ess < essThreshold) {
        particleStates[t] = systematicResample(particleStates[t], particleWeights[t]);
        particleWeights[t].fill(1.0 / N);
        resamplingEvents.push(t);
      }
    }

    // 2. Backward Recursion Particle Smoother (Doucet et al. 2000)
    // smoothedWeights[t][i] = w_{t|T}^{(i)}
    const smoothedWeights = Array.from({ length: T + 1 }, () => new Float64Array(N));
    smoothedWeights[T].set(particleWeights[T]);

    for (let t = T - 1; t >= 0; t--) {
      const act = actions[t] || null;

      for (let i = 0; i < N; i++) {
        const x_t_i = particleStates[t][i];
        let smoothedSum = 0;

        for (let j = 0; j < N; j++) {
          const x_next_j = particleStates[t + 1][j];
          const w_next_smoothed = smoothedWeights[t + 1][j];
          if (w_next_smoothed <= 1e-12) continue;

          // Denominator: sum_{k=1}^N w_t^(k) * P(x_{t+1}^j | x_t^k)
          let denom = 0;
          for (let k = 0; k < N; k++) {
            const x_t_k = particleStates[t][k];
            denom += particleWeights[t][k] * getTransitionProb(x_next_j, x_t_k, act);
          }

          if (denom > 1e-12) {
            const trans_i_j = getTransitionProb(x_next_j, x_t_i, act);
            smoothedSum += w_next_smoothed * (trans_i_j / denom);
          }
        }

        smoothedWeights[t][i] = particleWeights[t][i] * smoothedSum;
      }

      // Normalize smoothed weights
      let totalSW = 0;
      for (let i = 0; i < N; i++) totalSW += smoothedWeights[t][i];
      if (totalSW > 0) {
        for (let i = 0; i < N; i++) smoothedWeights[t][i] /= totalSW;
      } else {
        smoothedWeights[t].set(particleWeights[t]);
      }
    }

    // 3. Compute Filtered and Smoothed Marginal State Distributions across Time
    const filteredBeliefs = [];
    const smoothedBeliefs = [];

    for (let t = 0; t <= T; t++) {
      const filtDist = {};
      const smoothDist = {};
      for (const s of stateSpace) {
        filtDist[s] = 0;
        smoothDist[s] = 0;
      }

      for (let i = 0; i < N; i++) {
        const stateName = stateSpace[particleStates[t][i]];
        filtDist[stateName] += particleWeights[t][i];
        smoothDist[stateName] += smoothedWeights[t][i];
      }

      // Format decimals
      for (const s of stateSpace) {
        filtDist[s] = parseFloat(filtDist[s].toFixed(4));
        smoothDist[s] = parseFloat(smoothDist[s].toFixed(4));
      }

      filteredBeliefs.push(filtDist);
      smoothedBeliefs.push(smoothDist);
    }

    // 4. Multimodal Peak Detection at Final Time T
    const finalSmoothedDist = smoothedBeliefs[T];
    const multimodalPeaks = Object.entries(finalSmoothedDist)
      .filter(([_, prob]) => prob >= 0.15)
      .sort((a, b) => b[1] - a[1])
      .map(([state, prob]) => ({ state, probability: prob }));

    // Epistemic Entropy / Free Energy Surprise reduction
    const computeEntropy = (dist) => {
      let ent = 0;
      for (const p of Object.values(dist)) {
        if (p > 1e-6) ent -= p * Math.log2(p);
      }
      return parseFloat(ent.toFixed(4));
    };

    const initialEntropy = computeEntropy(smoothedBeliefs[0]);
    const finalEntropy = computeEntropy(smoothedBeliefs[T]);
    const informationGainBits = parseFloat((initialEntropy - finalEntropy).toFixed(4));

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const explanation = `SMC Particle Smoothing (Doucet 2000, Kitagawa 1996): Filtered and smoothed ${T} observation steps with N=${N} particles in ${executionTimeMs.toFixed(2)}ms. Resampling triggered at steps [${resamplingEvents.join(", ")}]. Final belief contains ${multimodalPeaks.length} mode(s): [${multimodalPeaks.map(m => `${m.state}: ${(m.probability * 100).toFixed(1)}%`).join(", ")}]. Information gain = ${informationGainBits} bits.`;

    return {
      success: true,
      numParticles: N,
      timeHorizon: T,
      stateSpace,
      filteredBeliefs,
      smoothedBeliefs,
      effectiveSampleSizes: Array.from(essTrajectory),
      resamplingEvents,
      multimodalPeaks,
      informationGainBits,
      executionTimeMs,
      explanation
    };
  }

  destroy() {

    if (this.expectedState) {
      SDR.release(this.expectedState);

      this.expectedState = null;
    }
    for (const sdr of this.transitionMatrix.values()) {
      if (sdr) SDR.release(sdr);
    }
    this.transitionMatrix.clear();
    this.confidenceMatrix.clear();
    if (this.lastContextSDR) {
      SDR.release(this.lastContextSDR);
      this.lastContextSDR = null;
    }
    if (this.predictiveCoding && typeof this.predictiveCoding.destroy === "function") {
      this.predictiveCoding.destroy();
    }
  }
}

