import { SDR } from "../structs.js";
import { Bitwise, RNG, Profiler } from "../utils.js";
import { ToolForge } from "../ToolForge.js";
import { bus } from "../bus.js";

class MCTSNode {
  constructor(stateSDR, actionName, parent) {
    this.stateSDR = stateSDR;
    this.actionName = actionName;
    this.parent = parent;
    this.children = [];
    this.visits = 0;
    this.value = 0;
    this.amafVisits = 0;
    this.amafValue = 0;
    this.isFullyExpanded = false;
  }

  isTerminal(goalSDR) {
    // If resonance is extremely high, we've reached the goal mentally
    if (!this.stateSDR || !goalSDR) return true;
    return Bitwise.bitwiseMetacognitiveResonance(this.stateSDR.b, goalSDR.b) > 0.85;
  }
}

/**
 * Bitwise Monte Carlo Tree Search (MCTS)
 * Explores potential action trajectories natively in bit-space with Transposition Table DAG caching,
 * Dynamic RAVE (Rapid Action Value Estimation) minimum-variance weighting,
 * and Information-Directed Epistemic Exploration bonuses.
 */
export class BitwiseMCTS {
  constructor(agent, forwardModel) {
    this.agent = agent;
    this.forwardModel = forwardModel;
    // Base heuristic boundaries (dynamically scaled during planning)
    this.baseMaxSimulations = 20; 
    this.baseMaxDepth = 3;
    this.explorationConstant = 1.414;
    this.gamma = 0.85; // Temporal reward discount factor
    this.transpositionTable = new Map(); // hash -> { visits: number, value: number }
    this.raveB = 0.05; // RAVE equivalence bias parameter
    this.epistemicBonusWeight = 0.35;
    this.lastRootNode = null;
  }

  /**
   * Plans a sequence of actions to reach the goalSDR.
   */
  plan(initialStateSDR, goalSDR) {
    if (!initialStateSDR || !goalSDR || !this.forwardModel) return [];
    
    this.transpositionTable.clear();
    const budgetGuard = Profiler && typeof Profiler.createBudgetGuard === "function" ? Profiler.createBudgetGuard("BitwiseMCTS.plan", 5000) : null;
    
    // Subtree Warm-Starting: reuse previous search tree if root matches initialState
    let rootNode = null;
    if (this.lastRootNode && this.lastRootNode.stateSDR) {
      const matchSim = this.lastRootNode.stateSDR.hybridSimilarity(initialStateSDR);
      if (matchSim > 0.85) {
        rootNode = this.lastRootNode;
        rootNode.parent = null;
        this.lastRootNode = null;
      }
    }

    if (!rootNode) {
      if (this.lastRootNode) {
        this._cleanupNode(this.lastRootNode);
        this.lastRootNode = null;
      }
      rootNode = new MCTSNode(initialStateSDR.clone(), null, null);
    }

    const actionSpace = Array.from(ToolForge.registry.keys());
    
    if (actionSpace.length === 0) {
      this._cleanupNode(rootNode);
      return [];
    }

    // Dynamic Cognitive Budgeting based on Epistemic Gap
    let dynamicSimulations = this.baseMaxSimulations;
    this.currentMaxDepth = this.baseMaxDepth;

    if (this.agent && this.agent.reasoning && this.agent.reasoning.metacognitiveEngine) {
        const uncertainty = this.agent.reasoning.metacognitiveEngine.calculateEpistemicUncertainty();
        const initialSim = initialStateSDR.hybridSimilarity(goalSDR);
        const distance = 1.0 - initialSim;
        
        // Deepen search and widen simulations for highly uncertain or distant goals
        if (distance > 0.7 || uncertainty > 0.6) {
           dynamicSimulations = Math.min(80, this.baseMaxSimulations + Math.floor(distance * 40));
           this.currentMaxDepth = Math.min(6, this.baseMaxDepth + 2);
        } else if (distance < 0.3) {
           dynamicSimulations = Math.max(10, this.baseMaxSimulations - 5);
           this.currentMaxDepth = Math.max(2, this.baseMaxDepth - 1);
        }
    }
    
    try {
      for (let i = 0; i < dynamicSimulations; i++) {
         if (budgetGuard) budgetGuard.check();
         let node = this.select(rootNode, goalSDR);
         
         if (!node.isTerminal(goalSDR)) {
             if (node.visits > 0 || node === rootNode) {
                if (!node.isFullyExpanded) {
                    this.expand(node, actionSpace, goalSDR);
                }
                if (node.children.length > 0) {
                    // MCTS invariant: Prioritize simulating from unvisited children first
                    const unvisited = node.children.filter(c => c.visits === 0);
                    if (unvisited.length > 0) {
                        node = unvisited[0];
                    } else {
                        node = node.children[0]; 
                    }
                }
             }
         }
         
         const simResult = this.simulate(node, goalSDR, actionSpace);
         this.backpropagate(node, simResult.value, simResult.actionsTaken);

         // Early stopping when confident policy arm has emerged
         if (i >= 8 && rootNode.children.length > 0) {
           const topChild = rootNode.children.reduce((max, c) => (c.visits > max.visits ? c : max), rootNode.children[0]);
           if (topChild.visits >= 5 && (topChild.value / topChild.visits) > 0.75) {
             break;
           }
         }
      }
      
      // Extract best plan sequence
      return this.extractBestPlan(rootNode);
    } catch (e) {
      this._cleanupNode(rootNode);
      throw e;
    }
  }
  
  select(node, goalSDR) {
     let iters = 0;
     while (node.children.length > 0 && node.isFullyExpanded && iters++ < 5000) {
         let bestScore = -Infinity;
         let bestChild = null;
         const totalVisitsSqrt = Math.sqrt(Math.max(1, node.visits));
         
         for (const child of node.children) {
             // Dynamic RAVE (Rapid Action Value Estimation) Blended Scoring
             let priorGoalScore = 0.5;
             let ttVisits = 0;
             let ttValue = 0;
             let epistemicGain = 0;

             if (child.stateSDR) {
                if (goalSDR) {
                  priorGoalScore = child.stateSDR.hybridSimilarity(goalSDR);
                }
                const h = child.stateSDR.hash();
                const ttEntry = this.transpositionTable.get(h);
                if (ttEntry) {
                  ttVisits = ttEntry.visits;
                  ttValue = ttEntry.value;
                }

                // Epistemic uncertainty evaluation from predictive coding
                if (this.agent && this.agent.activeInference && this.agent.activeInference.predictiveCoding) {
                  epistemicGain = this.agent.activeInference.predictiveCoding.computeExpectedInformationGain(child.stateSDR);
                }
             }

             const effectiveVisits = child.visits + ttVisits;
             const effectiveValue = child.value + ttValue;
             const qValue = effectiveVisits > 0 ? effectiveValue / effectiveVisits : priorGoalScore;

             // Minimum-Variance RAVE Weight: beta = N_tilde / (N + N_tilde + 4 * b^2 * N * N_tilde)
             const n = effectiveVisits;
             const nTilde = child.amafVisits;
             let beta = 0;
             if (nTilde > 0) {
               const bSq = this.raveB * this.raveB;
               const denom = n + nTilde + (4.0 * bSq * n * nTilde);
               beta = denom > 1e-4 ? Math.max(0, Math.min(1.0, nTilde / denom)) : 0;
             }

             const qAmaf = child.amafVisits > 0 ? (child.amafValue / child.amafVisits) : qValue;
             const qBlended = (1.0 - beta) * qValue + beta * qAmaf;

             // Information-Directed Epistemic Bonus
             const epistemicBonus = (this.epistemicBonusWeight * epistemicGain) / Math.sqrt(1 + child.visits);

             const ucb1 = qBlended + 
                          this.explorationConstant * priorGoalScore * (totalVisitsSqrt / (1 + child.visits)) +
                          epistemicBonus;
                          
             if (ucb1 > bestScore) {
                 bestScore = ucb1;
                 bestChild = child;
             }
         }
         
         if (bestChild) node = bestChild;
         else break;
     }
     return node;
  }
  
  expand(node, actionSpace, goalSDR) {
      if (node.isFullyExpanded || node.children.length >= actionSpace.length) {
         node.isFullyExpanded = true;
         return;
      }
      
      // Progressive widening: limit branching factor as a sub-linear function of visits
      const maxBranching = Math.min(actionSpace.length, Math.max(2, Math.floor(2 * Math.pow(node.visits + 1, 0.5))));
      if (node.children.length >= maxBranching) {
         return;
      }

      // Identify unexpanded actions
      const expandedActions = new Set(node.children.map(c => c.actionName));
      let unexpanded = actionSpace.filter(a => !expandedActions.has(a));
      
      if (unexpanded.length === 0) {
          node.isFullyExpanded = true;
          return;
      }
      
      // Candidate filtering: Evaluate at most 6 unexpanded candidate actions to maintain O(1) frame time
      const maxCandidateEvals = Math.min(6, unexpanded.length);
      let candidatesToEval = unexpanded;
      if (unexpanded.length > maxCandidateEvals) {
        // Semantic Importance-Weighted Candidate Filtering
        // Replaces dumb strided sampling with heuristic topological relevance
        const scoredUnexpanded = unexpanded.map(a => {
           const actionSDR = SDR.simHash(a);
           let rel = 0.01;
           if (goalSDR) {
               rel += actionSDR.hybridSimilarity(goalSDR);
           }
           if (node.stateSDR) {
               rel += actionSDR.hybridSimilarity(node.stateSDR) * 0.5;
           }
           SDR.release(actionSDR);
           return { action: a, score: rel };
        });
        scoredUnexpanded.sort((x, y) => y.score - x.score);
        candidatesToEval = scoredUnexpanded.slice(0, maxCandidateEvals).map(x => x.action);
      }

      let bestAction = null;
      let bestScore = -Infinity;
      let bestPredictionSdr = null;

      for (let i = 0; i < candidatesToEval.length; i++) {
        const a = candidatesToEval[i];
        const pred = this.forwardModel.simulate(node.stateSDR, a, "");
        let score = (pred && pred.sdr) ? (pred.confidence || 0.5) : 0.1;
        if (pred && pred.sdr && goalSDR) {
          score += pred.sdr.hybridSimilarity(goalSDR) * 0.5;
        }

        if (score > bestScore || bestAction === null) {
          bestScore = score;
          bestAction = a;
          if (bestPredictionSdr) SDR.release(bestPredictionSdr);
          bestPredictionSdr = pred && pred.sdr ? pred.sdr : null;
        } else if (pred && pred.sdr) {
          SDR.release(pred.sdr);
        }
      }

      // Expand top promising branch
      const actionToExpand = bestAction || unexpanded[0];
      
      let nextStateSDR;
      if (bestPredictionSdr) {
        nextStateSDR = bestPredictionSdr; // Transfer ownership
      } else {
        nextStateSDR = node.stateSDR.clone();
        const actionHash = SDR.simHash(actionToExpand);
        nextStateSDR.blendMut(actionHash, 0.2);
        SDR.release(actionHash);
      }
      
      const childNode = new MCTSNode(nextStateSDR, actionToExpand, node);
      
      // Verify transition assumption via AssumptionVerificationEngine (silent mode in simulation loop)
      if (this.agent && this.agent.assumptionVerifier) {
          const verifyRes = this.agent.assumptionVerifier.verifyAssumption(`MCTS_Action_${actionToExpand}`, nextStateSDR, { silent: true });
          if (!verifyRes.verified) {
              childNode.value -= 0.5; // Penalize false assumption trajectory
          }
      }

      node.children.push(childNode);
      node.isFullyExpanded = node.children.length >= actionSpace.length;
  }
  
  simulate(node, goalSDR, actionSpace) {
      let currentState = node.stateSDR.clone();
      let depth = 0;
      let cumulativeDiscountedReturn = 0;
      let currentDiscount = 1.0;
      let prevSim = currentState.hybridSimilarity(goalSDR);
      const actionsTaken = [];
      
      while (depth < (this.currentMaxDepth || this.baseMaxDepth)) {
          const res = Bitwise.bitwiseMetacognitiveResonance(currentState.b, goalSDR.b);
          if (res > 0.85) {
              cumulativeDiscountedReturn += currentDiscount * 1.0; // Terminal goal arrival bonus
              break;
          }
          
          // Policy-Guided Action Rollout using Fast Forward Model Prior
          let chosenAction = actionSpace[0];
          let bestSimPred = null;

          if (actionSpace.length > 1) {
             const numSamples = Math.min(2, actionSpace.length);
             const sampledCandidates = new Array(numSamples);
             if (numSamples === actionSpace.length) {
               for (let i = 0; i < numSamples; i++) sampledCandidates[i] = actionSpace[i];
             } else {
               // Semantic Importance-Weighted Action Rollout Sampling
               // Replaces dumb uniform random sampling with contextual softmax extraction
               const scoredActions = actionSpace.map(a => {
                  const actionSDR = SDR.simHash(a);
                  let rel = 0.01;
                  if (goalSDR) rel += actionSDR.hybridSimilarity(goalSDR);
                  if (currentState) rel += actionSDR.hybridSimilarity(currentState) * 0.5;
                  SDR.release(actionSDR);
                  return { action: a, score: rel };
               });
               
               scoredActions.sort((x, y) => y.score - x.score);
               const candidates = scoredActions.slice(0, Math.min(8, scoredActions.length));
               
               let totalScore = 0;
               for (let i = 0; i < candidates.length; i++) totalScore += candidates[i].score;
               
               for (let sIdx = 0; sIdx < numSamples; sIdx++) {
                  let roll = RNG.next() * totalScore;
                  let selected = candidates[0].action;
                  for (let i = 0; i < candidates.length; i++) {
                     roll -= candidates[i].score;
                     if (roll <= 0) {
                        selected = candidates[i].action;
                        totalScore -= candidates[i].score;
                        candidates[i].score = 0; 
                        break;
                     }
                  }
                  sampledCandidates[sIdx] = selected;
               }
             }

             let bestScore = -Infinity;
             for (const act of sampledCandidates) {
                const pred = this.forwardModel.simulate(currentState, act, "");
                let candidateSdr = pred && pred.sdr ? pred.sdr : null;
                let tempHash = null;
                if (!candidateSdr) {
                   tempHash = SDR.simHash(act);
                   candidateSdr = currentState.clone();
                   candidateSdr.blendMut(tempHash, 0.2);
                }
                const score = candidateSdr.hybridSimilarity(goalSDR);
                if (score > bestScore) {
                   bestScore = score;
                   chosenAction = act;
                   if (bestSimPred) SDR.release(bestSimPred);
                   bestSimPred = pred && pred.sdr ? pred.sdr : candidateSdr.clone();
                }
                if (tempHash) SDR.release(tempHash);
                if (pred && pred.sdr) {
                   if (pred.sdr !== bestSimPred) SDR.release(pred.sdr);
                } else {
                   SDR.release(candidateSdr);
                }
             }
          }
          
          actionsTaken.push(chosenAction);

          if (bestSimPred) {
              currentState.copyFrom(bestSimPred);
              SDR.release(bestSimPred);
          } else {
              const prediction = this.forwardModel.simulate(currentState, chosenAction, "");
              if (prediction && prediction.sdr) {
                  currentState.copyFrom(prediction.sdr);
                  SDR.release(prediction.sdr);
              } else {
                  const actionHash = SDR.simHash(chosenAction);
                  currentState.blendMut(actionHash, 0.2);
                  SDR.release(actionHash);
              }
          }

          const currSim = currentState.hybridSimilarity(goalSDR);
          const stepReward = Math.max(0, currSim - prevSim);
          cumulativeDiscountedReturn += currentDiscount * stepReward;
          currentDiscount *= this.gamma;
          prevSim = currSim;
          depth++;
      }
      
      const finalResonance = Bitwise.bitwiseMetacognitiveResonance(currentState.b, goalSDR.b);
      cumulativeDiscountedReturn += currentDiscount * finalResonance;
      SDR.release(currentState);
      return {
        value: cumulativeDiscountedReturn,
        actionsTaken
      };
  }
  
  backpropagate(node, value, actionsTaken = []) {
      let curr = node;
      const actionsSet = actionsTaken.length > 0 ? new Set(actionsTaken) : null;
      let iters = 0;
      while (curr !== null && iters++ < 5000) {
          curr.visits += 1;
          curr.value += value;
          
          // Update Transposition Table DAG cache
          if (curr.stateSDR) {
            const h = curr.stateSDR.hash();
            const entry = this.transpositionTable.get(h) || { visits: 0, value: 0 };
            entry.visits += 1;
            entry.value += value;
            this.transpositionTable.set(h, entry);
          }

          // AMAF (All-Moves-As-First) update for sibling branches that match actions in the rollout
          if (curr.parent && actionsSet) {
            for (const sibling of curr.parent.children) {
              if (sibling !== curr && actionsSet.has(sibling.actionName)) {
                sibling.amafVisits += 1;
                sibling.amafValue += value;
              }
            }
          }
          curr = curr.parent;
      }
  }
  
  extractBestPlan(rootNode) {
      const plan = [];
      let current = rootNode;
      let nextRootForWarmStart = null;
      
      let iters = 0;
      while (current.children.length > 0 && iters++ < 5000) {
          let mostVisited = current.children[0];
          for (let i = 1; i < current.children.length; i++) {
              if (current.children[i].visits > mostVisited.visits) {
                  mostVisited = current.children[i];
              }
          }
          
          if (mostVisited.actionName) {
              plan.push(mostVisited.actionName);
          }
          if (!nextRootForWarmStart) {
            nextRootForWarmStart = mostVisited;
          }
          current = mostVisited;
      }
      
      // Detach and save best direct child for warm-starting next planning cycle
      if (nextRootForWarmStart) {
        // Clean up sibling branches
        for (const child of rootNode.children) {
          if (child !== nextRootForWarmStart) {
            this._cleanupNode(child);
          }
        }
        rootNode.children = [];
        if (rootNode.stateSDR) SDR.release(rootNode.stateSDR);
        nextRootForWarmStart.parent = null;
        this.lastRootNode = nextRootForWarmStart;
      } else {
        this._cleanupNode(rootNode);
        this.lastRootNode = null;
      }

      return plan;
  }
  
  _cleanupNode(node) {
      if (node.stateSDR) SDR.release(node.stateSDR);
      for (const child of node.children) {
          this._cleanupNode(child);
      }
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    if (this.lastRootNode) {
      this._cleanupNode(this.lastRootNode);
      this.lastRootNode = null;
    }
    this.transpositionTable.clear();
    this.agent = null;
    this.forwardModel = null;
  }
}
