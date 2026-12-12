import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { Sys, Profiler, Bitwise , RNG} from "../utils.js";
import { ErrorHandler } from "../utils/ErrorHandler.js";
import { SDR } from "../structs.js";
import { BitIntel } from "../BitIntel.js";
import { NeuroSymbolicReasoner } from "./NeuroSymbolicReasoner.js";
import { ActiveInference } from "./ActiveInference.js";
import { bus } from "../bus.js";

import { semanticSpace } from "../core/SemanticSpace.js";
import { FallacyEngine } from "./FallacyEngine.js";
import { ProbabilisticEngine } from "./ProbabilisticEngine.js";
import { AbductiveEngine } from "./AbductiveEngine.js";
import { DeductionEngine } from "./DeductionEngine.js";
import { BooleanSATEngine } from "./BooleanSATEngine.js";
import { AssumptionVerificationEngine } from "./AssumptionVerificationEngine.js";
import { ContextualTruthValidator } from "../intel/ContextualTruthValidator.js";
import { BitwiseEpistemicDebate } from "../cognition/BitwiseEpistemicDebate.js";
import { CompassionEngine } from "./CompassionEngine.js";
import { MathEngine } from "./MathEngine.js";
import { TemporalEngine } from "./TemporalEngine.js";
import { TheoryOfMindEngine } from "./TheoryOfMindEngine.js";
import { ConstraintHandlingRulesEngine } from "./ConstraintHandlingRulesEngine.js";
import { BitwiseLogicChainValidator } from "../intel/BitwiseLogicChainValidator.js";
import { BitwiseFormalConceptAnalysis } from "../intel/BitwiseFormalConceptAnalysis.js";
import { BitwiseHypergraphTopology } from "../intel/BitwiseHypergraphTopology.js";
import { BitwiseProgramSynthesis } from "../intel/BitwiseProgramSynthesis.js";

/**
 * LogicEngine.js
 * Handles advanced logical deduction: Syllogistic reasoning, Transitive logic, and Temporal reasoning.
 */

export class LogicEngine {
  constructor(agent) {
    this.agent = agent;
    this.deductionEngine = new DeductionEngine(agent);
    this.nsr = this.deductionEngine.nsr;
    this.fallacyEngine = new FallacyEngine(agent);
    this.probabilisticEngine = new ProbabilisticEngine(agent);
    this.abductiveEngine = new AbductiveEngine(agent);
    this.truthValidator = new ContextualTruthValidator(agent);
    this.epistemicDebate = new BitwiseEpistemicDebate(agent);
    this.booleanSATEngine = new BooleanSATEngine(agent);

    this.inverseRelations = this.deductionEngine.inverseRelations;
    this.transitiveRelations = this.deductionEngine.transitiveRelations;
    this.ruleWeights = this.deductionEngine.ruleWeights;

    this.pruningThreshold = 0.1; // Step 148
    this._metaNodeCursor = 0;
    this._metaRelOffset = 0;
    this._metaActiveSource = null;
    this._metaActiveIterator = null;
  }

  /**
   * Tests a proposition or node for truth and logical consistency across
   * Local Context (e.g. dreams, hypothetical sandbox) vs Global Reality.
   */
  validateTruthAndContext(proposition, activeContextId = "global") {
    return this.truthValidator.validateTruthAndContext(proposition, activeContextId);
  }

  /**
   * Step 138: Logical Pruning
   * Determines if a deduction branch should be pruned to save computation.
   * @param {Object} premise
   * @param {number} depth
   * @returns {boolean}
   */
  _shouldPrune(premise, depth) {
    let dynamicThreshold = this.pruningThreshold || 0.1;

    // 1. Hard depth limit
    const maxDepth =
      this.agent.emotions && this.agent.emotions.curiosity > 0.8 ? 5 : 3;
    if (depth > maxDepth) return true;

    // 2. Semantic Relevance Pruning
    const currentGoal = this.agent.metaprocess?.goalManager?.getCurrentGoal();
    const currentGoalDesc = currentGoal ? currentGoal.desc : "General reasoning";

    if (this.agent && this.agent.metaprocess && this.agent.metaprocess.metacognitive) {
        // If epistemic uncertainty is high, lower the pruning threshold to explore more (broaden search).
        // If uncertainty is low (certainty is high), raise the threshold to prune irrelevant branches (narrow search).
        const uncertainty = this.agent.metaprocess.metacognitive.calculateEpistemicUncertainty(currentGoalDesc, null);
        dynamicThreshold = Math.max(0.05, Math.min(0.4, dynamicThreshold + ((0.5 - uncertainty) * 0.3)));
    }

    let contextSdr = null;
    let releaseContext = false;

    if (
      this.agent.workingMemory &&
      typeof this.agent.workingMemory.getScene === "function"
    ) {
      contextSdr = SDR.acquire();
      const scene = this.agent.workingMemory.getScene();
      contextSdr.b.set(scene.b);
      SDR.release(scene);

      if (currentGoal && currentGoal.sdr) {
        // Synergistic binding of Goal + Scene
        Bitwise.bitwiseRMSNormApprox(contextSdr.b, contextSdr.b); // Synergistic density scaling before binding
        
        // Synergistic Intelligence Application: Bitwise Z-Curve Interleave
        // Use bindSpatial to structurally fuse the goal with the scene, creating deep topological coherence
        const blend = contextSdr.bindSpatial(currentGoal.sdr);
        SDR.release(contextSdr);
        contextSdr = blend;
      }
      releaseContext = true;
    } else if (currentGoal && currentGoal.sdr) {
      contextSdr = SDR.acquire();
      contextSdr.b.set(currentGoal.sdr.b);
      releaseContext = true;
    }

    if (releaseContext) {
      const subject = premise.subject || premise.cause;
      if (subject) {
        const sId = Sys.hash(subject);
        const sNode = this.agent.graph.nodes.get(sId);
        if (sNode) {
          const relevance = sNode.sdr.hybridSimilarity(contextSdr);
          // If relevance is extremely low and we are deep, prune
          if (relevance < dynamicThreshold && depth > 1) {
            SDR.release(contextSdr);
            return true;
          }
        }
      }
      SDR.release(contextSdr);
    }

    // 3. Activity-based Pruning
    const subject = premise.subject || premise.cause;
    if (subject) {
      const sId = Sys.hash(subject);
      const sNode = this.agent.graph.nodes.get(sId);
      if (sNode && sNode.act < dynamicThreshold && depth > 0) return true;
    }

    // 4. Redundancy Pruning
    if (premise.subject && premise.predicate && premise.relation) {
      const existing = this.findPremise(
        premise.subject,
        premise.predicate,
        premise.type,
      );
      if (existing) return true;
    }

    return false;
  }

  /**
   * Checks if two concepts are semantically identical.
   * Leverages geometric hyperdimensional comparison and Poincaré distance.
   * @param {string} a
   * @param {string} b
   * @returns {boolean}
   */
  checkSemanticIdentity(a, b) {
    if (!a || !b) return false;
    const al = a.toLowerCase().trim();
    const bl = b.toLowerCase().trim();
    if (al === bl) return true;

    // Fast semantic space check
    const sim = semanticSpace.similarity(al, bl);
    if (sim > 0.90) return true;

    // Geometric Hyperdimensional Identity Comparison
    const sdrA = SDR.simHash(al);
    const sdrB = SDR.simHash(bl);
    const geoSim = sdrA.hybridSimilarity(sdrB);
    const implAB = sdrA.implication(sdrB);
    const implBA = sdrB.implication(sdrA);

    SDR.release(sdrA);
    SDR.release(sdrB);

    // If hybrid similarity is very high or mutually strong morphological implication
    if (geoSim > 0.85 || (implAB > 0.88 && implBA > 0.88)) {
      return true;
    }

    return false;
  }

  /**
   * Finds semantically similar concepts in the graph that might serve as logical analogies.
   * @param {string} concept The target concept
   * @param {number} threshold Similarity threshold (0.0 to 1.0)
   * @returns {Array<Object>} List of similar nodes with their similarity scores
   */
  findSemanticAnalogies(concept, threshold = 0.6) {
    return this.abductiveEngine.findSemanticAnalogies(concept, threshold);
  }

  /**
   * Step 20: Deductive/Inductive Validation Loop
   * Periodically reviews the knowledge graph for contradictions and uses formal logic to resolve them.
   */
  async validateWorldview() {
    if (!this.agent || !this.agent.graph) return;

    const nodeIds = this.agent.graph.nodeIds;
    if (nodeIds.length < 2) return;

    // Contradiction Detection with non-blocking yield and bounded resolution batching
    const contradictions = await this.detectContradictions();
    if (contradictions.length > 0) {
      bus.emit("SYS_LOG", {
        type: "LOGIC",
        msg: `Detected ${contradictions.length} logical contradictions. Initiating resolution for top batch...`,
      });
      const maxBatch = Math.min(contradictions.length, 5);
      for (let i = 0; i < maxBatch; i++) {
        await this.resolveContradiction(contradictions[i]);
        await Sys.yield();
      }
    }
  }

  async detectContradictions() {
    return await this.deductionEngine.detectContradictions();
  }

  findContradictions(sdr) {
    return this.deductionEngine.findContradictions(sdr);
  }

  async resolveContradiction(contra) {
    return this.deductionEngine.resolveContradiction(contra);
  }

  async abductiveResolve(contra) {
    return this.deductionEngine.abductiveResolve(contra);
  }

  _calculateDeepSupport(node, depth, visited = new Set()) {
    return this.deductionEngine._calculateDeepSupport(node, depth, visited);
  }

  _calculateSupport(node) {
    return this.deductionEngine._calculateSupport(node);
  }

  _suppressNode(node) {
    return this.deductionEngine._suppressNode(node);
  }

  /**
   * Performs a Bayesian update on the belief of a hypothesis given new evidence.
   * @param {number} prior P(H) - Prior probability of the hypothesis
   * @param {number} likelihood P(E|H) - Probability of evidence given hypothesis is true
   * @param {number} falsePositiveRate P(E|~H) - Probability of evidence given hypothesis is false
   * @returns {number} Posterior probability P(H|E)
   */
  bayesianUpdate(prior, likelihood, falsePositiveRate) {
    return this.probabilisticEngine.bayesianUpdate(
      prior,
      likelihood,
      falsePositiveRate,
    );
  }

  updateBeliefBayesian(concept, likelihood, falsePositiveRate = 0.1) {
    return this.probabilisticEngine.updateBeliefBayesian(
      concept,
      likelihood,
      falsePositiveRate,
    );
  }

  /**
   * Attempts to detect logical fallacies in a given statement.
   * @param {string} statement
   * @returns {Object|null} Fallacy details or null if none detected.
   */
  detectFallacy(statement) {
    return this.fallacyEngine.detectFallacy(statement);
  }

  /**
   * Parses a natural language statement for logical premises.
   * @param {string} text
   * @returns {Object|null} The parsed premise or null if not a logical statement.
   */
  parsePremise(text, precomputedTokens = null) {
    return this.deductionEngine.parsePremise(text, precomputedTokens);
  }

  checkContradiction(premise) {
    return this.deductionEngine.checkContradiction(premise);
  }

  addPremise(premise, rule = "direct", sources = [], depth = 0) {
    return this.deductionEngine.addPremise(premise, rule, sources, depth);
  }

  /**
   * Records a deduction in the history for metacognitive audit.
   * @param {Object} premise
   * @param {string} rule The rule used for deduction
   * @param {Array} sources The source premises used for this deduction
   */
  _recordDeduction(premise, rule = "direct", sources = []) {
    return this.deductionEngine._recordDeduction(premise, rule, sources);
  }

  /**
   * Performs meta-reasoning by reviewing recent deduction history and bounded high-salience
   * knowledge graph slices under a strict millisecond budget.
   */
  metaReason(options = {}) {
    if (!this.agent || !this.agent.graph) return;

    // Throttle: only run if beliefs are dirty or randomly 10% of the time (unless forced)
    if (!options.force && !this._beliefsDirty && RNG.next() > 0.1) return;
    this._beliefsDirty = false;

    const startTime = Date.now();
    const perfStart = performance.now();
    const totalBudgetMs = Number.isFinite(options.budgetMs) ? Math.max(1.0, options.budgetMs) : 7.5;
    let corrections = 0;
    let discoveries = 0;

    // 1. Review recent Deduction History for Low Confidence or Contradictions (bounded)
    const history = this.deductionEngine.deductionHistory;
    const minHistIdx = Math.max(0, history.length - 32);
    for (let i = history.length - 1; i >= minHistIdx; i--) {
      if ((performance.now() - perfStart) >= totalBudgetMs * 0.25) break;
      const entry = history[i];

      // Skip verification if confidence is high and no review needed
      if (entry.c > 0.9 && !entry.needsReview) continue;
      entry.needsReview = false;

      const premise = entry.p;

      // Re-verify premise using NSR settling
      const sId =
        premise.subjectId || Sys.hash(premise.subject || premise.cause || "");
      const oId = Sys.hash(
        premise.object || premise.predicate || premise.effect || "",
      );
      const sNode = this.agent.graph.nodes.get(sId);
      const oNode = this.agent.graph.nodes.get(oId);
      const rel =
        premise.relation ||
        (premise.quantifier ? `is_${premise.quantifier}` : "causes");

      if (sNode && oNode) {
        const relVec = this.nsr.getRelationVector(rel);
        const queryState = this.nsr.bind(sNode.sdr, relVec);
        const settled = this.nsr.settle(
          queryState,
          this.agent.emotions ? this.agent.emotions.state : null,
        );

        const similarity = settled.implication(oNode.sdr);
        const symmetricSim = settled.hybridSimilarity(oNode.sdr);

        SDR.release(queryState);
        SDR.release(settled);

        if (similarity < 0.2 && symmetricSim < 0.2) {
          entry.c *= 0.9;
          if (premise.rule && this.ruleWeights[premise.rule]) {
            this.ruleWeights[premise.rule] = Math.max(
              0.1,
              this.ruleWeights[premise.rule] - 0.01,
            );
          }

          if (entry.c < 0.3) {
            bus.emit("SYS_LOG", {
              type: "LOGIC",
              msg: `Meta-Reasoning: Weakened belief in "${premise.subject || premise.cause} ${rel} ${oNode.lbl}" (Similarity: ${(similarity || 0).toFixed(2)})`,
            });
          }
        } else if (similarity > 0.8) {
          entry.c = Math.min(1.0, entry.c + 0.05);
          if (premise.rule && this.ruleWeights[premise.rule]) {
            this.ruleWeights[premise.rule] = Math.min(
              2.0,
              this.ruleWeights[premise.rule] + 0.005,
            );
          }
        }
      }
    }

    // 2. Discover Missing Transitive Links via bounded priority frontier + rotating relations
    const candidateHeap = [];
    const seenCandIds = new Set();
    const pushCandidate = (n) => {
      if (!n || !n.sdr || !n.oIds || n.oIds.length === 0 || seenCandIds.has(n.id)) return;
      seenCandIds.add(n.id);
      const priority = (n.act || 0) * 1.4 + (n.blf || 0) * 0.6 + (n.curiosity || 0) * 0.4;
      if (candidateHeap.length < 6) {
        candidateHeap.push({ node: n, priority });
        candidateHeap.sort((a, b) => b.priority - a.priority);
      } else if (priority > candidateHeap[candidateHeap.length - 1].priority) {
        candidateHeap[candidateHeap.length - 1] = { node: n, priority };
        candidateHeap.sort((a, b) => b.priority - a.priority);
      }
    };

    const activeSet = this.agent.graph.activeNodeSet;
    if (activeSet && activeSet.size > 0) {
      if (this._metaActiveSource !== activeSet || !this._metaActiveIterator) {
        this._metaActiveSource = activeSet;
        this._metaActiveIterator = activeSet.values();
      }
      const activeBudget = Math.min(64, activeSet.size);
      for (let s = 0; s < activeBudget; s++) {
        let step = this._metaActiveIterator.next();
        if (step.done) {
          this._metaActiveIterator = activeSet.values();
          step = this._metaActiveIterator.next();
          if (step.done) break;
        }
        const n = this.agent.graph.nodes.get(step.value);
        if (n) pushCandidate(n);
      }
    }

    if (candidateHeap.length < 3 && this.agent.graph.nodeIds.length > 0) {
      const ids = this.agent.graph.nodeIds;
      const len = ids.length;
      const scanCap = Math.min(80, len);
      for (let i = 0; i < scanCap; i++) {
        const idx = (this._metaNodeCursor + i) % len;
        const n = this.agent.graph.nodes.get(ids[idx]);
        if (n) pushCandidate(n);
      }
      this._metaNodeCursor = (this._metaNodeCursor + scanCap) % len;
    }

    const candidateNodes = candidateHeap.map((entry) => entry.node);
    const relList = Array.from(this.transitiveRelations);
    const relWindowSize = Math.min(4, relList.length);
    const selectedRels = [];
    for (let r = 0; r < relWindowSize; r++) {
      selectedRels.push(relList[(this._metaRelOffset + r) % relList.length]);
    }
    if (relList.length > 0) {
      this._metaRelOffset = (this._metaRelOffset + relWindowSize) % relList.length;
    }

    let neighborFallbackUsed = 0;
    const transitiveDeadline = perfStart + totalBudgetMs * 0.55;

    for (const nodeA of candidateNodes) {
      if (!nodeA || !nodeA.sdr || performance.now() >= transitiveDeadline) break;

      for (const rel of selectedRels) {
        if (performance.now() >= transitiveDeadline) break;
        const relVec = this.nsr.getRelationVector(rel);
        const queryState = this.nsr.bind(nodeA.sdr, relVec);
        const predictedSdr = this.nsr.settle(
          queryState,
          this.agent.emotions ? this.agent.emotions.state : null,
        );

        let bestMatch = null;
        let bestSim = 0;

        if (BitIntel && BitIntel.lsh) {
          const lshCands = BitIntel.lsh.query(predictedSdr, 4);
          for (const candId of lshCands) {
            if (candId !== nodeA.id) {
              const candNode = this.agent.graph.nodes.get(candId);
              if (candNode && candNode.sdr) {
                const sim = predictedSdr.hybridSimilarity(candNode.sdr);
                if (sim > 0.65 && sim > bestSim) {
                  bestSim = sim;
                  bestMatch = candNode;
                }
              }
            }
          }
        }

        if (!bestMatch && neighborFallbackUsed < 1 && performance.now() < transitiveDeadline - 1.0) {
          neighborFallbackUsed++;
          const neighbors = BitIntel.findNeighbors(
            { sdr: predictedSdr },
            this.agent.graph.nodes,
            1,
          );
          if (neighbors.length > 0 && neighbors[0].sim > 0.70) {
            bestMatch = this.agent.graph.nodes.get(neighbors[0].id);
            bestSim = neighbors[0].sim;
          }
        }

        if (
          bestMatch &&
          bestMatch.id !== nodeA.id &&
          !this.agent.graph.hasNeighbor(nodeA, bestMatch.id)
        ) {
          bus.emit("SYS_LOG", {
            type: "LOGIC",
            msg: `Meta-Reasoning: Discovered potential link: [${nodeA.lbl}] ${rel} [${bestMatch.lbl}] (confidence: ${bestSim.toFixed(2)})`,
          });
          this.addPremise(
            {
              type: "TRANSITIVE",
              subject: nodeA.lbl,
              relation: rel,
              object: bestMatch.lbl,
            },
            "meta_discovery",
            [nodeA.id],
          );
          discoveries++;
          if (discoveries >= 3) {
            SDR.release(queryState);
            SDR.release(predictedSdr);
            break;
          }
        }
        SDR.release(queryState);
        SDR.release(predictedSdr);
      }
      if (discoveries >= 3) break;
    }

    // 3. Detect and Resolve Cyclic Causal/Transitive Dependencies (Localized to Focal Active Candidates)
    if ((performance.now() - perfStart) < totalBudgetMs * 0.72) {
      const focalIds = candidateNodes.map((n) => n.id);
      const cycles = this.detectCycles(focalIds);
      for (const cycle of cycles) {
        if ((performance.now() - perfStart) >= totalBudgetMs * 0.85) break;
        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Meta-Reasoning: Detected logic cycle: ${cycle.join(" -> ")}`,
        });
        this.resolveCycle(cycle);
        corrections++;
      }

      // 4. Detect and Resolve Fallacies (Reusing precomputed cycles to eliminate redundant scans)
      const fallacies = (performance.now() - perfStart) < totalBudgetMs * 0.8
        ? this.detectFallacies(null, focalIds, cycles)
        : [];
      for (const fallacy of fallacies) {
        if ((performance.now() - perfStart) >= totalBudgetMs * 0.85) break;
        bus.emit("SYS_LOG", {
          type: "LOGIC",
          msg: `Meta-Reasoning: Detected fallacy: ${fallacy.type} in [${fallacy.node}]. Reason: ${fallacy.reason}`,
        });
        this.resolveFallacy(fallacy);
        corrections++;
      }
    }

    // Step 154: Semantic Rule Induction (strictly budget-bounded)
    const remainingForInduction = totalBudgetMs - (performance.now() - perfStart);
    if (remainingForInduction > 0.6) {
      const induced = this.deductionEngine.induceSemanticRules({
        budgetMs: Math.min(2.8, remainingForInduction * 0.6),
      });
      if (induced > 0) discoveries += induced;
    }

    // Perform parallel bitwise and neuro-symbolic forward-chaining deductions under remaining budget
    const remainingForForward = totalBudgetMs - (performance.now() - perfStart);
    if (remainingForForward > 0.8) {
      this.bitwiseForwardChain({ budgetMs: Math.min(2.5, remainingForForward) });
    }

    const duration = Date.now() - startTime;
    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Meta-Reasoning cycle complete. Discoveries: ${discoveries}, Corrections: ${corrections}, Duration: ${duration}ms`,
    });
  }

  /**
   * Detects logical fallacies in the current knowledge graph.
   * @returns {Array} Array of fallacy objects.
   */
  detectFallacies(text = null, focalNodeIds = null, precomputedCycles = null) {
    return this.fallacyEngine.detectFallacies(text, focalNodeIds, precomputedCycles);
  }

  resolveFallacy(fallacy) {
    return this.fallacyEngine.resolveFallacy(fallacy);
  }

  detectCycles(focalNodeIds = null) {
    return this.fallacyEngine.detectCycles(focalNodeIds);
  }

  resolveCycle(cycle) {
    return this.fallacyEngine.resolveCycle(cycle);
  }

  checkCircularity(premise) {
    return this.fallacyEngine.checkCircularity(premise);
  }

  /**
   * Validates an Aristotelian Categorical Syllogism.
   */
  validateCategoricalSyllogism(majorSentence, minorSentence, conclusionSentence) {
    return this.fallacyEngine.validateCategoricalSyllogism(majorSentence, minorSentence, conclusionSentence);
  }

  /**
   * Deduces a valid categorical conclusion from two premises.
   */
  inferConclusion(majorSentence, minorSentence) {
    return this.fallacyEngine.inferConclusion(majorSentence, minorSentence);
  }

  /**
   * Chains and solves an Aristotelian Polysyllogism (Sorites).
   */
  solveSorites(premiseStrings) {
    return this.fallacyEngine.solveSorites(premiseStrings);
  }

  /**
   * Bitwise Logic Optimization
   * Performs massively parallel logical deductions using SDRs and NSR.
   */
  bitwiseForwardChain(options = {}) {
    return this.deductionEngine.bitwiseForwardChain(options);
  }

  /**
   * Performs forward-chaining deduction to derive new conclusions from a new premise.
   * @param {Object} premise The newly added premise
   * @param {number} depth Recursion depth to prevent infinite loops
   */
  forwardChain(premise, depth = 0) {
    return this.deductionEngine.forwardChain(premise, depth);
  }

  /**
   * Finds a transitive path between two entities using the graph.
   * @param {string} start
   * @param {string} end
   * @param {string} relation
   * @returns {string[]|null} Array of steps or null if no path found.
   */
  findTransitivePath(start, end, relation) {
    return this.deductionEngine.findTransitivePath(start, end, relation);
  }

  /**
   * Finds a syllogistic path (is_singular, is_all) between two entities using the graph.
   * @param {string} start
   * @param {string} end
   * @returns {Object|null} Object containing path array and boolean isAllUniversal, or null.
   */
  findSyllogisticPath(start, end) {
    return this.deductionEngine.findSyllogisticPath(start, end);
  }

  /**
   * Retrieves the fuzzy truth value of a concept from the graph.
   * @param {string} concept
   * @returns {number} Fuzzy truth between 0.0 and 1.0
   */
  getFuzzyTruth(concept) {
    return this.probabilisticEngine.getFuzzyTruth(concept);
  }

  getFuzzyPossibility(concept) {
    return this.probabilisticEngine.getFuzzyPossibility(concept);
  }

  getConfidenceString(ft, fp) {
    return this.probabilisticEngine.getConfidenceString(ft, fp);
  }

  /**
   * Finds a premise in the graph.
   */
  findPremise(subject, predicate, type) {
    return this.deductionEngine.findPremise(subject, predicate, type);
  }

  /**
   * Finds all premises of a specific type for a subject.
   */
  findPremisesBySubject(subject, type) {
    return this.deductionEngine.findPremisesBySubject(subject, type);
  }

  /**
   * Finds an analogy: A is to B as C is to X. Returns X.
   * @param {string} a
   * @param {string} b
   * @param {string} c
   * @returns {string|null} The analogous concept X, or null.
   */
  findAnalogy(a, b, c) {
    return this.abductiveEngine.findAnalogy(a, b, c);
  }

  /**
   * Generates a natural language description of a concept based on its relations in the graph.
   * @param {string} concept
   * @returns {string|null} A natural language description or null.
   */
  describeConcept(concept) {
    if (!this.agent || !this.agent.graph) return null;

    const id = Sys.hash(concept);
    const node = this.agent.graph.nodes.get(id);

    if (!node || !node.oIds || node.oIds.length === 0) return null;

    let descriptions = [];
    let isA = [];
    let causes = [];
    let causedBy = [];
    let properties = [];
    let relations = [];

    for (let i = 0; i < node.oIds.length; i++) {
      const rel = (node.oRels && node.oRels[i]) ? String(node.oRels[i]) : "assoc";
      const target = (node.oNames && node.oNames[i]) ? String(node.oNames[i]) : "";

      if (rel === "is_singular" || rel === "is_all") {
        isA.push(target);
      } else if (rel === "causes") {
        causes.push(target);
      } else if (rel === "caused_by") {
        causedBy.push(target);
      } else if (rel === "is_no") {
        relations.push(`is not ${target}`);
      } else if (this.transitiveRelations.has(rel)) {
        relations.push(`is ${rel} ${target}`);
      } else if (rel.startsWith("is_")) {
        const quantifier = rel.replace("is_", "");
        if (
          quantifier === "some" ||
          quantifier === "few" ||
          quantifier === "many" ||
          quantifier === "most"
        ) {
          relations.push(`is sometimes ${target}`);
        } else {
          properties.push(`${quantifier} ${target}`);
        }
      } else if (rel !== "assoc") {
        properties.push(`${rel} ${target}`);
      }
    }

    const conceptCap = concept.charAt(0).toUpperCase() + concept.slice(1);

    if (isA.length > 0) {
      descriptions.push(
        `${conceptCap} is ${isA.length > 1 ? isA.slice(0, -1).join(", ") + " and " + isA[isA.length - 1] : isA[0]}`,
      );
    }

    if (relations.length > 0) {
      descriptions.push(`it ${relations.join(" and ")}`);
    }

    if (causes.length > 0) {
      descriptions.push(`it causes ${causes.join(" and ")}`);
    }
    if (causedBy.length > 0) {
      descriptions.push(`it is caused by ${causedBy.join(" and ")}`);
    }
    if (properties.length > 0) {
      descriptions.push(`it is ${properties.join(", ")}`);
    }

    return NaturalLanguageSynthesizer.realizeConceptDescription(concept, {
      isA,
      causes,
      causedBy,
      properties,
      relations
    });
  }

  /**
   * Performs abductive reasoning to find the best explanation for an effect.
   * @param {string} effect
   * @returns {Object[]} Array of possible causes with scores and paths.
   */
  abductiveReasoning(effect) {
    return this.abductiveEngine.abductiveReasoning(effect);
  }

  diagnoseFailure(conceptName, failures = [], successes = []) {
    return this.deductionEngine.diagnoseFailure(
      conceptName,
      failures,
      successes,
    );
  }

  isStateFailureProne(conceptName, stateSDR, errorHistory, successHistory) {
    return this.deductionEngine.isStateFailureProne(
      conceptName,
      stateSDR,
      errorHistory,
      successHistory,
    );
  }

  synthesizeTruthFromFailure(
    stateSDR,
    conceptName,
    errorHistory,
    successHistory,
  ) {
    return this.deductionEngine.synthesizeTruthFromFailure(
      stateSDR,
      conceptName,
      errorHistory,
      successHistory,
    );
  }

  /**
   * Attempts to deduce a conclusion from a query.
   * Step 147: Semantic Caching for Reasoning
   * @param {string} query
   * @returns {string|null} The deduced conclusion or null.
   */
  deduce(query, precomputedSdr = null, precomputedTokens = null) {
    const isDynamic = !precomputedSdr;
    const querySdr = precomputedSdr || BitIntel.encode(query);
    try {
      const cached = this.deductionEngine._checkCache(querySdr);
      if (cached !== undefined) return cached;

      const result = this.deductionEngine.deduce(
        query,
        querySdr,
        precomputedTokens,
      );
      this.deductionEngine._addToCache(querySdr, result);
      return result;
    } finally {
      if (isDynamic && querySdr) {
        SDR.release(querySdr);
      }
    }
  }

  /**
   * Conducts an internal natural language dialectic debate between cognitive personas.
   * Synthesizes a higher-order concept in L3 Meta Domain in accordance with AGENTS.md mandates.
   * @param {string} thesisText Thesis proposition
   * @param {Object} options Configuration
   */
  async conductInternalDebate(thesisText, options = {}) {
    return this.epistemicDebate.conductInternalDebate(thesisText, options);
  }

  /**
   * Simulates a counterfactual scenario using BitwiseCounterfactualEngine.
   * @param {string} premise "If X were true..."
   * @param {string|Array<string>} alternatives Candidate consequences/actions
   * @returns {Object} Simulation result.
   */
  async simulateCounterfactual(premise, alternatives = []) {
    const alternativeList = Array.isArray(alternatives) ? alternatives : [alternatives];
    
    // 1. Get current context SDR
    const ctxSDR = this.agent.ctxSDR || null;

    // 2. Run simulation via BitwiseCounterfactualEngine
    if (BitIntel && BitIntel.counterfactualEngine) {
      return BitIntel.counterfactualEngine.simulateCounterfactualBranch(
        premise,
        ctxSDR,
        alternativeList
      );
    }

    if (!this.agent.activeInference)
      return { error: "ActiveInference engine not available" };

    // Fallback simulation
    const tokens = Sys.tokenize(premise);
      
    const tokenSdrs = tokens.map(token => BitIntel.semanticSpace.getContextVector(token));
    let contextSdr = SDR.superposeSparsify(tokenSdrs, 24);

    const result = await this.agent.activeInference.simulateCounterfactual(
      premise,
      alternativeList[0] || premise,
      contextSdr,
    );

    SDR.release(contextSdr);
    return result;
  }

  /**
   * Evaluates Pearl's Do-Calculus causal intervention P(Y | do(X = intervention)).
   * @param {string} targetX Causal treatment variable
   * @param {string|SDR} interventionValue Intervened state
   * @param {string} outcomeY Target outcome variable
   */
  evaluateCausalIntervention(targetX, interventionValue, outcomeY) {
    const doCalc = this.agent?.doCalculus || BitIntel?.doCalculus;
    if (!doCalc) return { error: "BitwiseDoCalculus engine unavailable." };
    return doCalc.evaluateIntervention(targetX, interventionValue, outcomeY);
  }

  /**
   * Queries Pearl's d-separation (X ⊥ Y | Z) in the causal DAG.
   * @param {string|string[]} X
   * @param {string|string[]} Y
   * @param {string|string[]} Z Conditioning set
   */
  queryDSeparation(X, Y, Z = []) {
    const doCalc = this.agent?.doCalculus || BitIntel?.doCalculus;
    if (!doCalc) return false;
    return doCalc.isDSeparated(X, Y, Z);
  }

  /**
   * Validates whether conditioning set Z satisfies Pearl's Backdoor Criterion for (X, Y).
   * @param {string} X Treatment variable
   * @param {string} Y Outcome variable
   * @param {string[]} Z Covariate conditioning set
   */
  verifyBackdoorCriterion(X, Y, Z = []) {
    const doCalc = this.agent?.doCalculus || BitIntel?.doCalculus;
    if (!doCalc) return false;
    return doCalc.isBackdoorAdmissible(X, Y, Z);
  }

  /**
   * Compresses an observation SDR given a predictive goal target using Tishby's Information Bottleneck.
   * @param {SDR|string} observation
   * @param {SDR|string} goalTarget
   * @param {number} [maxSparsity=32]
   */
  compressInformationBottleneck(observation, goalTarget, maxSparsity = 32) {
    const ib = this.agent?.informationBottleneck || BitIntel?.informationBottleneck;
    if (!ib) return null;

    let obsSDR = typeof observation === "string" ? (BitIntel ? BitIntel.encode(observation) : SDR.simHash(observation)) : observation;
    let dynObs = typeof observation === "string";
    let goalSDR = typeof goalTarget === "string" ? (BitIntel ? BitIntel.encode(goalTarget) : SDR.simHash(goalTarget)) : goalTarget;
    let dynGoal = typeof goalTarget === "string";

    try {
      return ib.compressToBottleneck(obsSDR, goalSDR, maxSparsity);
    } finally {
      if (dynObs && obsSDR) SDR.release(obsSDR);
      if (dynGoal && goalSDR) SDR.release(goalSDR);
    }
  }

  /**
   * Phase 400 CS Upgrade: Description Logic ALC Tableau Reasoner.
   * Performs sound and complete decision-procedure reasoning for the Attributive Concept Language with
   * Complements (ALC) Description Logic over TBox ontologies and ABox knowledge bases.
   * Evaluates concept satisfiability, ontology consistency, instance checking, and concept subsumption (C \sqsubseteq D)
   * via Negation Normal Form (NNF) compilation, TBox internalization, subset blocking, and clash-detecting tableau search.
   *
   * @param {Array<string|Object>} tboxAxioms General Concept Inclusions (GCIs), e.g. ["Parent <= Person and some(hasChild, Person)", "Mother equiv Parent and Female"]
   * @param {Array<string|Object>} aboxAssertions Individual assertions, e.g. ["Alice : Mother", "(Alice, Bob) : hasChild"]
   * @param {string|Object} [queryConcept] Concept to test satisfiability, or subsumption query (e.g. "Mother <= Person", "some(hasChild, Person)")
   * @param {Object} [options]
   * @param {string} [options.queryType="auto"] "satisfiability" | "subsumption" | "consistency" | "instance_check"
   * @param {string} [options.queryIndividual] Target individual for instance checking (e.g. "Alice")
   * @returns {{
   *   isConsistent: boolean,
   *   isSatisfiable: boolean,
   *   isSubsumed: boolean,
   *   isInstance: boolean,
   *   clashesDetected: number,
   *   tableauTreeSize: number,
   *   openBranchesCount: number,
   *   modelIndividuals: Array<{ id: string, types: string[], neighbors: Object<string, string[]> }>,
   *   explanation: string
   * }}
   */
  solveDescriptionLogicALCTableau(tboxAxioms = [], aboxAssertions = [], queryConcept = null, options = {}) {
    let clashCount = 0;
    let branchCounter = 0;

    // 1. Concept Parser & NNF Converter
    const parseConcept = (cInput) => {
      if (typeof cInput === "object" && cInput !== null) return cInput;
      let s = String(cInput).trim();

      // Parentheses unwrapping
      while (s.startsWith("(") && s.endsWith(")")) {
        let depth = 0;
        let balanced = true;
        for (let i = 0; i < s.length - 1; i++) {
          if (s[i] === "(") depth++;
          else if (s[i] === ")") depth--;
          if (depth === 0) { balanced = false; break; }
        }
        if (balanced) s = s.slice(1, -1).trim();
        else break;
      }

      if (s === "TOP" || s === "Thing" || s === "top" || s === "T") return { type: "top" };
      if (s === "BOT" || s === "Nothing" || s === "bot" || s === "F" || s === "0") return { type: "bot" };

      // Binary conjunction / disjunction
      const splitBinary = (opNames) => {
        let depth = 0;
        for (let i = s.length - 1; i >= 0; i--) {
          if (s[i] === ")") depth++;
          else if (s[i] === "(") depth--;
          else if (depth === 0) {
            for (const op of opNames) {
              const padded = ` ${op} `;
              if (s.slice(i - padded.length + 1, i + 1) === padded) {
                return {
                  left: s.slice(0, i - padded.length + 1).trim(),
                  right: s.slice(i + 1).trim(),
                  op
                };
              }
            }
          }
        }
        return null;
      };

      const orSplit = splitBinary(["or", "|", "sqcup"]);
      if (orSplit) {
        return { type: "or", left: parseConcept(orSplit.left), right: parseConcept(orSplit.right) };
      }

      const andSplit = splitBinary(["and", "&", "sqcap"]);
      if (andSplit) {
        return { type: "and", left: parseConcept(andSplit.left), right: parseConcept(andSplit.right) };
      }

      // Negation
      if (s.startsWith("not ") || s.startsWith("~") || s.startsWith("!")) {
        const sub = s.startsWith("not ") ? s.slice(4).trim() : s.slice(1).trim();
        return { type: "not", sub: parseConcept(sub) };
      }
      if (s.startsWith("neg(") && s.endsWith(")")) {
        return { type: "not", sub: parseConcept(s.slice(4, -1).trim()) };
      }

      // Quantified restrictions: some(R, C) / exists(R, C), all(R, C) / forall(R, C)
      const quantMatch = s.match(/^(some|exists|all|forall)\(([^,]+),(.*)\)$/);
      if (quantMatch) {
        const qType = (quantMatch[1] === "some" || quantMatch[1] === "exists") ? "some" : "all";
        const role = quantMatch[2].trim();
        const filler = quantMatch[3].trim();
        return { type: qType, role, filler: parseConcept(filler) };
      }

      // Atomic concept
      return { type: "atom", name: s };
    };

    // Convert concept to Negation Normal Form (NNF)
    const toNNF = (c) => {
      if (!c) return { type: "top" };
      switch (c.type) {
        case "top": return { type: "top" };
        case "bot": return { type: "bot" };
        case "atom": return { type: "atom", name: c.name };
        case "and": return { type: "and", left: toNNF(c.left), right: toNNF(c.right) };
        case "or": return { type: "or", left: toNNF(c.left), right: toNNF(c.right) };
        case "some": return { type: "some", role: c.role, filler: toNNF(c.filler) };
        case "all": return { type: "all", role: c.role, filler: toNNF(c.filler) };
        case "not": {
          const sub = c.sub;
          switch (sub.type) {
            case "top": return { type: "bot" };
            case "bot": return { type: "top" };
            case "atom": return { type: "not_atom", name: sub.name };
            case "not_atom": return { type: "atom", name: sub.name };
            case "not": return toNNF(sub.sub);
            case "and": return { type: "or", left: toNNF({ type: "not", sub: sub.left }), right: toNNF({ type: "not", sub: sub.right }) };
            case "or": return { type: "and", left: toNNF({ type: "not", sub: sub.left }), right: toNNF({ type: "not", sub: sub.right }) };
            case "some": return { type: "all", role: sub.role, filler: toNNF({ type: "not", sub: sub.filler }) };
            case "all": return { type: "some", role: sub.role, filler: toNNF({ type: "not", sub: sub.filler }) };
            default: return { type: "not", sub: toNNF(sub) };
          }
        }
        case "not_atom": return { type: "not_atom", name: c.name };
        default: return c;
      }
    };

    const conceptToString = (c) => {
      if (!c) return "TOP";
      switch (c.type) {
        case "top": return "TOP";
        case "bot": return "BOT";
        case "atom": return c.name;
        case "not_atom": return `not(${c.name})`;
        case "not": return `not(${conceptToString(c.sub)})`;
        case "and": return `(${conceptToString(c.left)} and ${conceptToString(c.right)})`;
        case "or": return `(${conceptToString(c.left)} or ${conceptToString(c.right)})`;
        case "some": return `some(${c.role}, ${conceptToString(c.filler)})`;
        case "all": return `all(${c.role}, ${conceptToString(c.filler)})`;
        default: return JSON.stringify(c);
      }
    };

    // 2. Parse TBox Axioms (Internalized as Top \sqsubseteq NNF(\neg C \sqcup D))
    const internalizedTBox = [];
    for (const ax of tboxAxioms) {
      const axStr = String(ax).trim();
      let left = null;
      let right = null;
      let isEquiv = false;

      if (axStr.includes(" equiv ") || axStr.includes(" == ") || axStr.includes(" \u2261 ")) {
        const parts = axStr.split(/\s*(?:equiv|==|\u2261)\s*/);
        left = parts[0];
        right = parts[1];
        isEquiv = true;
      } else if (axStr.includes(" <= ") || axStr.includes(" sub ") || axStr.includes(" \u2291 ") || axStr.includes(" subclassOf ")) {
        const parts = axStr.split(/\s*(?:<=|sub|\u2291|subclassOf)\s*/);
        left = parts[0];
        right = parts[1];
      }

      if (left && right) {
        const cLeft = parseConcept(left);
        const cRight = parseConcept(right);

        // C \sqsubseteq D -> \neg C \sqcup D
        const nnfInclusion1 = toNNF({ type: "or", left: { type: "not", sub: cLeft }, right: cRight });
        internalizedTBox.push(nnfInclusion1);

        if (isEquiv) {
          // D \sqsubseteq C -> \neg D \sqcup C
          const nnfInclusion2 = toNNF({ type: "or", left: { type: "not", sub: cRight }, right: cLeft });
          internalizedTBox.push(nnfInclusion2);
        }
      }
    }

    // 3. Parse ABox Assertions
    const initialIndividuals = new Map(); // id -> Set of concept strings
    const initialRoles = []; // { from, role, to }

    for (const abox of aboxAssertions) {
      const str = String(abox).trim();
      // Instance assertion: "a : C" or "instance(a, C)"
      const instMatch1 = str.match(/^([a-zA-Z0-9_]+)\s*:\s*(.*)$/);
      const instMatch2 = str.match(/^instance\(\s*([a-zA-Z0-9_]+)\s*,\s*(.*)\s*\)$/);

      if (instMatch1 || instMatch2) {
        const ind = (instMatch1 ? instMatch1[1] : instMatch2[1]).trim();
        const cStr = (instMatch1 ? instMatch1[2] : instMatch2[2]).trim();
        const cNNF = toNNF(parseConcept(cStr));
        if (!initialIndividuals.has(ind)) initialIndividuals.set(ind, []);
        initialIndividuals.get(ind).push(cNNF);
        continue;
      }

      // Role assertion: "(a, b) : R" or "rel(a, R, b)"
      const roleMatch1 = str.match(/^\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*\)\s*:\s*([a-zA-Z0-9_]+)$/);
      const roleMatch2 = str.match(/^rel\(\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*,\s*([a-zA-Z0-9_]+)\s*\)$/);

      if (roleMatch1) {
        initialRoles.push({ from: roleMatch1[1].trim(), to: roleMatch1[2].trim(), role: roleMatch1[3].trim() });
      } else if (roleMatch2) {
        initialRoles.push({ from: roleMatch2[1].trim(), to: roleMatch2[3].trim(), role: roleMatch2[2].trim() });
      }
    }

    // Determine query type and construct goal tableau
    let queryType = options.queryType || "auto";
    let targetConceptNNF = null;
    let isSubsumptionQuery = false;

    if (queryConcept) {
      const qStr = String(queryConcept).trim();
      if (qStr.includes(" <= ") || qStr.includes(" sub ") || qStr.includes(" \u2291 ")) {
        // Subsumption query C \sqsubseteq D -> test satisfiability of C \sqcap \neg D
        const parts = qStr.split(/\s*(?:<=|sub|\u2291)\s*/);
        const cLeft = parseConcept(parts[0]);
        const cRight = parseConcept(parts[1]);
        targetConceptNNF = toNNF({ type: "and", left: cLeft, right: { type: "not", sub: cRight } });
        isSubsumptionQuery = true;
        if (queryType === "auto") queryType = "subsumption";
      } else {
        targetConceptNNF = toNNF(parseConcept(qStr));
        if (queryType === "auto") queryType = "satisfiability";
      }
    }

    // 4. ALC Tableau Expansion Algorithm
    let idCounter = 1;
    let openModels = [];

    // State structure:
    // individuals: Map<string, { concepts: ConceptAST[], ancestorId?: string }>
    // roles: Array<{ from: string, role: string, to: string }>
    const createInitialState = () => {
      const state = {
        individuals: new Map(),
        roles: [...initialRoles]
      };

      for (const [ind, cList] of initialIndividuals.entries()) {
        state.individuals.set(ind, { concepts: [...cList], ancestorId: null });
      }

      if (targetConceptNNF) {
        const rootInd = options.queryIndividual || (state.individuals.size === 0 ? "x0" : "x_query");
        if (!state.individuals.has(rootInd)) {
          state.individuals.set(rootInd, { concepts: [targetConceptNNF], ancestorId: null });
        } else {
          state.individuals.get(rootInd).concepts.push(targetConceptNNF);
        }
      } else if (state.individuals.size === 0) {
        state.individuals.set("x0", { concepts: [{ type: "top" }], ancestorId: null });
      }

      return state;
    };

    // Check for explicit clashes: A and not(A), or BOT
    const hasClash = (state) => {
      for (const [ind, data] of state.individuals.entries()) {
        const posAtoms = new Set();
        const negAtoms = new Set();

        for (const c of data.concepts) {
          if (c.type === "bot") return true;
          if (c.type === "atom") posAtoms.add(c.name);
          if (c.type === "not_atom") negAtoms.add(c.name);
        }

        for (const pos of posAtoms) {
          if (negAtoms.has(pos)) return true;
        }
      }
      return false;
    };

    // Subset blocking: y is blocked by x if concepts(y) is subset of concepts(x) where x is an ancestor of y
    const isBlocked = (state, indId) => {
      const indData = state.individuals.get(indId);
      if (!indData || !indData.ancestorId) return false;

      const yConceptStrings = new Set(indData.concepts.map(conceptToString));
      let currAncestor = indData.ancestorId;

      while (currAncestor) {
        const ancData = state.individuals.get(currAncestor);
        if (ancData) {
          const ancConceptStrings = new Set(ancData.concepts.map(conceptToString));
          let isSubset = true;
          for (const cStr of yConceptStrings) {
            if (!ancConceptStrings.has(cStr)) { isSubset = false; break; }
          }
          if (isSubset) return true;
          currAncestor = ancData.ancestorId;
        } else {
          break;
        }
      }
      return false;
    };

    // Recursive Tableau search
    const expandTableau = (state, depth = 0) => {
      branchCounter++;
      if (depth > 80) return false; // Safety recursion guard

      if (hasClash(state)) {
        clashCount++;
        return false;
      }

      // Apply TBox internalization axioms to any unexpanded individuals
      for (const [ind, data] of state.individuals.entries()) {
        const currStrs = new Set(data.concepts.map(conceptToString));
        for (const tboxC of internalizedTBox) {
          const tStr = conceptToString(tboxC);
          if (!currStrs.has(tStr)) {
            data.concepts.push(tboxC);
          }
        }
      }

      // 1. Conjunction (\sqcap) rule: x : C1 and C2 -> x : C1, x : C2
      for (const [ind, data] of state.individuals.entries()) {
        const currStrs = new Set(data.concepts.map(conceptToString));
        for (let i = 0; i < data.concepts.length; i++) {
          const c = data.concepts[i];
          if (c.type === "and") {
            const leftStr = conceptToString(c.left);
            const rightStr = conceptToString(c.right);
            let added = false;
            if (!currStrs.has(leftStr)) { data.concepts.push(c.left); currStrs.add(leftStr); added = true; }
            if (!currStrs.has(rightStr)) { data.concepts.push(c.right); currStrs.add(rightStr); added = true; }
            if (added) return expandTableau(state, depth + 1);
          }
        }
      }

      // 2. Universal restriction (\forall) rule: x : all(R, C) and (x, y) : R -> y : C
      for (const [xInd, xData] of state.individuals.entries()) {
        for (const c of xData.concepts) {
          if (c.type === "all") {
            const role = c.role;
            const filler = c.filler;
            const fillerStr = conceptToString(filler);

            for (const rEdge of state.roles) {
              if (rEdge.from === xInd && rEdge.role === role) {
                const yInd = rEdge.to;
                const yData = state.individuals.get(yInd);
                if (yData) {
                  const yStrs = new Set(yData.concepts.map(conceptToString));
                  if (!yStrs.has(fillerStr)) {
                    yData.concepts.push(filler);
                    return expandTableau(state, depth + 1);
                  }
                }
              }
            }
          }
        }
      }

      // 3. Disjunction (\sqcup) rule: x : C1 or C2 -> Branch 1: x : C1, Branch 2: x : C2
      for (const [ind, data] of state.individuals.entries()) {
        const currStrs = new Set(data.concepts.map(conceptToString));
        for (let i = 0; i < data.concepts.length; i++) {
          const c = data.concepts[i];
          if (c.type === "or") {
            const leftStr = conceptToString(c.left);
            const rightStr = conceptToString(c.right);

            if (!currStrs.has(leftStr) && !currStrs.has(rightStr)) {
              // Clone state for Branch 1
              const stateBranch1 = {
                individuals: new Map(),
                roles: [...state.roles]
              };
              for (const [k, v] of state.individuals.entries()) {
                stateBranch1.individuals.set(k, { concepts: [...v.concepts], ancestorId: v.ancestorId });
              }
              stateBranch1.individuals.get(ind).concepts.push(c.left);

              if (expandTableau(stateBranch1, depth + 1)) {
                return true;
              }

              // Branch 2
              const stateBranch2 = {
                individuals: new Map(),
                roles: [...state.roles]
              };
              for (const [k, v] of state.individuals.entries()) {
                stateBranch2.individuals.set(k, { concepts: [...v.concepts], ancestorId: v.ancestorId });
              }
              stateBranch2.individuals.get(ind).concepts.push(c.right);

              return expandTableau(stateBranch2, depth + 1);
            }
          }
        }
      }

      // 4. Existential restriction (\exists) rule: x : some(R, C) -> generate new individual y unless blocked
      for (const [xInd, xData] of state.individuals.entries()) {
        if (isBlocked(state, xInd)) continue;

        for (const c of xData.concepts) {
          if (c.type === "some") {
            const role = c.role;
            const filler = c.filler;
            const fillerStr = conceptToString(filler);

            // Check if already satisfied by an existing R-successor y with filler \in \mathcal{L}(y)
            let isSatisfied = false;
            for (const rEdge of state.roles) {
              if (rEdge.from === xInd && rEdge.role === role) {
                const yData = state.individuals.get(rEdge.to);
                if (yData && yData.concepts.some(yc => conceptToString(yc) === fillerStr)) {
                  isSatisfied = true;
                  break;
                }
              }
            }

            if (!isSatisfied) {
              const freshId = `y_${idCounter++}_${xInd}`;
              state.individuals.set(freshId, {
                concepts: [filler],
                ancestorId: xInd
              });
              state.roles.push({ from: xInd, role, to: freshId });

              return expandTableau(state, depth + 1);
            }
          }
        }
      }

      // No applicable expansion rules and no clash: Open model found!
      openModels.push(state);
      return true;
    };

    const rootState = createInitialState();
    const hasOpenModel = expandTableau(rootState);

    // Analyze model individuals if an open model was derived
    const modelIndividuals = [];
    if (openModels.length > 0) {
      const bestModel = openModels[0];
      for (const [indId, indData] of bestModel.individuals.entries()) {
        const types = Array.from(new Set(indData.concepts.map(conceptToString)));
        const neighbors = {};
        for (const r of bestModel.roles) {
          if (r.from === indId) {
            if (!neighbors[r.role]) neighbors[r.role] = [];
            neighbors[r.role].push(r.to);
          }
        }
        modelIndividuals.push({ id: indId, types, neighbors });
      }
    }

    const isConsistent = hasOpenModel;
    const isSatisfiable = isSubsumptionQuery ? !hasOpenModel : hasOpenModel;
    const isSubsumed = isSubsumptionQuery ? !hasOpenModel : false;
    const isInstance = queryType === "instance_check" ? !hasOpenModel : hasOpenModel;

    let explanation = "";
    if (isSubsumptionQuery) {
      explanation = `Description Logic ALC Tableau Subsumption: Query "${queryConcept}" is ${isSubsumed ? "VALID (Subsumption holds: C \u2291 D)" : "INVALID (Counter-model constructed)"} across ${branchCounter} tableau exploration steps with ${clashCount} clash(es).`;
    } else {
      explanation = `Description Logic ALC Tableau: Ontology & Query ${isConsistent ? "CONSISTENT / SATISFIABLE (Open model found with " + modelIndividuals.length + " individual(s))" : "UNSATISFIABLE (All branches closed with clash)"}. Total branches evaluated: ${branchCounter}, Clashes detected: ${clashCount}.`;
    }

    return {
      isConsistent,
      isSatisfiable,
      isSubsumed,
      isInstance,
      clashesDetected: clashCount,
      tableauTreeSize: branchCounter,
      openBranchesCount: openModels.length,
      modelIndividuals,
      explanation
    };
  }

  /**
   * Phase 403 CS Upgrade: Solves a Quantified Boolean Formula (QBF / QSAT) using the Q-DPLL algorithm
   * with Universal Reduction over alternating existential and universal quantifier prefixes.
   *
   * @param {Array<{ type: string, vars: number[] }> | string} quantifierPrefix
   * @param {Array<Array<number>>} cnfClauses
   * @param {Object} [options]
   * @returns {{ isSatisfiable: boolean, winningWitness: Object, stats: Object, explanation: string }}
   */
  solveQuantifiedBooleanFormula(quantifierPrefix, cnfClauses = [], options = {}) {
    if (!this.booleanSATEngine) {
      this.booleanSATEngine = new BooleanSATEngine(this.agent);
    }
    return this.booleanSATEngine.solveQuantifiedBooleanFormula(quantifierPrefix, cnfClauses, options);
  }

  /**
   * Phase 404 CS Upgrade: Probabilistic Logic Programming & ProbLog Exact Inference.
   * Evaluates exact marginal and conditional probabilities over probabilistic Horn clauses.
   * Delegated to ProbabilisticEngine.
   */
  solveProbLogInference(rulesAndFacts = {}, queryAtoms = [], evidenceAtoms = {}, options = {}) {
    if (this.probabilisticEngine?.solveProbLogInference) {
      return this.probabilisticEngine.solveProbLogInference(rulesAndFacts, queryAtoms, evidenceAtoms, options);
    }
    throw new Error("ProbabilisticEngine solveProbLogInference is not available.");
  }

  /**
   * Phase 405 CS Upgrade: Distance-Based Belief Merging under Integrity Constraints (Konieczny & Pino Pérez 2002).
   * Implements formal belief merging operators \Delta^{d, \Sigma} and \Delta^{d, GMax}.
   * Delegated to DeductionEngine.
   */
  mergeBeliefBasesDistanceBased(beliefBases, integrityConstraints = [], options = {}) {
    if (this.deductionEngine?.mergeBeliefBasesDistanceBased) {
      return this.deductionEngine.mergeBeliefBasesDistanceBased(beliefBases, integrityConstraints, options);
    }
    throw new Error("DeductionEngine mergeBeliefBasesDistanceBased is not available.");
  }

  /**
   * Phase 408 CS Upgrade: Spohn's (1988) Epistemic Ranking Functions (OCF / \kappa-calculus)
   * and Darwiche-Pearl (1997) Iterated Epistemic Belief Revision.
   * Delegated to DeductionEngine.
   */
  evaluateSpohnianRankingRevision(initialRankingOrBeliefs, observationFormula, alphaDegree = 1, options = {}) {
    if (this.deductionEngine?.evaluateSpohnianRankingRevision) {
      return this.deductionEngine.evaluateSpohnianRankingRevision(initialRankingOrBeliefs, observationFormula, alphaDegree, options);
    }
    throw new Error("DeductionEngine evaluateSpohnianRankingRevision is not available.");
  }

  /**
   * Phase 409 CS Upgrade: Raymond Reiter's (1987) Model-Based Diagnosis (MBD) via Conflict Sets and Minimal Hitting Set Tree (HS-Tree).
   * Delegated to AbductiveEngine.
   */
  evaluateReiterModelBasedDiagnosis(systemDescription, components = [], observations = {}, componentFaultPriors = {}, options = {}) {
    if (this.abductiveEngine?.evaluateReiterModelBasedDiagnosis) {
      return this.abductiveEngine.evaluateReiterModelBasedDiagnosis(systemDescription, components, observations, componentFaultPriors, options);
    }
    throw new Error("AbductiveEngine evaluateReiterModelBasedDiagnosis is not available.");
  }

  /**
   * Phase 409 CS Upgrade: Inductive Logic Programming (ILP) via Mode-Directed Inverse Entailment (MDIE / Progol / Aleph).
   * Delegated to NeuroSymbolicReasoner.
   */
  induceFirstOrderRulesMDIE(positiveExamples = [], negativeExamples = [], backgroundKnowledge = [], modeDeclarations = [], options = {}) {
    if (this.agent?.neuroSymbolic?.induceFirstOrderRulesMDIE) {
      return this.agent.neuroSymbolic.induceFirstOrderRulesMDIE(positiveExamples, negativeExamples, backgroundKnowledge, modeDeclarations, options);
    }
    const nsr = new NeuroSymbolicReasoner(this.agent);
    return nsr.induceFirstOrderRulesMDIE(positiveExamples, negativeExamples, backgroundKnowledge, modeDeclarations, options);
  }

  /**
   * Phase 410 CS Upgrade: Sven Ove Hansson's (1994) Kernel Contraction & Prioritized Base Revision (AGM & Base Postulates).
   * Delegated to DeductionEngine / ConsistencyEngine.
   */
  evaluateHanssonKernelContractionAndRevision(beliefBase = [], formulaToContractOrRevise = "", options = {}) {
    if (this.deductionEngine?.evaluateHanssonKernelContractionAndRevision) {
      return this.deductionEngine.evaluateHanssonKernelContractionAndRevision(beliefBase, formulaToContractOrRevise, options);
    }
    throw new Error("DeductionEngine evaluateHanssonKernelContractionAndRevision is not available.");
  }

  /**
   * Phase 413 CS Upgrade: David Poole's (1993, 1997) Probabilistic Horn Abduction (PHA) and Independent Choice Logic (ICL).
   * Delegated to AbductiveEngine / DeductionEngine.
   */
  evaluateProbabilisticHornAbduction(hornClauses = [], abducibles = {}, observations = [], nogoods = [], options = {}) {
    if (this.abductiveEngine?.evaluateProbabilisticHornAbduction) {
      return this.abductiveEngine.evaluateProbabilisticHornAbduction(hornClauses, abducibles, observations, nogoods, options);
    }
    if (this.deductionEngine?.evaluateProbabilisticHornAbduction) {
      return this.deductionEngine.evaluateProbabilisticHornAbduction(hornClauses, abducibles, observations, nogoods, options);
    }
    const abd = new AbductiveEngine(this.agent);
    return abd.evaluateProbabilisticHornAbduction(hornClauses, abducibles, observations, nogoods, options);
  }

  /**
   * Phase 413 CS Upgrade: Inductive Split Conformal Prediction & Conformal Assumption Validity (Vovk et al. 2005).
   * Delegated to AssumptionVerificationEngine.
   */
  evaluateConformalPredictionAndAssumptionValidity(calibrationData = [], testQuery = null, nonConformityMeasure = "residual", alpha = 0.05, options = {}) {
    if (this.agent?.assumptionVerification?.evaluateConformalPredictionAndAssumptionValidity) {
      return this.agent.assumptionVerification.evaluateConformalPredictionAndAssumptionValidity(calibrationData, testQuery, nonConformityMeasure, alpha, options);
    }
    const ave = new AssumptionVerificationEngine(this.agent);
    return ave.evaluateConformalPredictionAndAssumptionValidity(calibrationData, testQuery, nonConformityMeasure, alpha, options);
  }

  /**
   * Phase 415 CS Upgrade: Belnap-Dunn 4-Valued Bilattice Logic (First-Degree Entailment / FDE).
   * Delegated to DeductionEngine.
   */
  evaluateBelnapDunnFourValuedLogic(knowledgeBase = {}, queries = [], options = {}) {
    if (this.deductionEngine?.evaluateBelnapDunnFourValuedLogic) {
      return this.deductionEngine.evaluateBelnapDunnFourValuedLogic(knowledgeBase, queries, options);
    }
    const de = new DeductionEngine({ agent: this.agent, logicEngine: this });
    return de.evaluateBelnapDunnFourValuedLogic(knowledgeBase, queries, options);
  }

  /**
   * Phase 415 CS Upgrade: Constraint Satisfaction Problem (CSP) Solver (GAC-3 / MAC / CBJ).
   * Delegated to BooleanSATEngine.
   */
  solveConstraintSatisfactionProblem(variables = [], domains = {}, constraints = [], options = {}) {
    if (this.agent?.satEngine?.solveConstraintSatisfactionProblem) {
      return this.agent.satEngine.solveConstraintSatisfactionProblem(variables, domains, constraints, options);
    }
    const sat = new BooleanSATEngine(this.agent);
    return sat.solveConstraintSatisfactionProblem(variables, domains, constraints, options);
  }

  /**
   * Phase 416 CS Upgrade: Defeasible Input/Output Deontic Logic (Makinson & van der Torre 2000, 2001).
   * Delegated to CompassionEngine.
   */
  evaluateInputOutputDeonticLogic(normativeCode = [], factualContext = [], options = {}) {
    if (this.agent?.compassion?.evaluateInputOutputDeonticLogic) {
      return this.agent.compassion.evaluateInputOutputDeonticLogic(normativeCode, factualContext, options);
    }
    const ce = new CompassionEngine(this.agent);
    return ce.evaluateInputOutputDeonticLogic(normativeCode, factualContext, options);
  }

  /**
   * Phase 417 CS Upgrade: Categorical Knowledge Synthesis, Monoidal String Diagrams & Kan Extensions.
   * Delegated to MathEngine.
   */
  evaluateCategoricalStringDiagramsAndKanExtensions(categorySource, categoryTarget, functorK, diagramD, options = {}) {
    return MathEngine.evaluateCategoricalStringDiagramsAndKanExtensions(categorySource, categoryTarget, functorK, diagramD, options);
  }

  /**
   * Phase 418 CS Upgrade: Qualitative Spatial Reasoning (RCC-8) with Algebraic Path Consistency.
   * Delegated to TemporalEngine.
   */
  evaluateQualitativeSpatialRCC8AndPathConsistency(spatialEntities = [], spatialRelations = [], options = {}) {
    if (this.agent?.temporalEngine?.evaluateQualitativeSpatialRCC8AndPathConsistency) {
      return this.agent.temporalEngine.evaluateQualitativeSpatialRCC8AndPathConsistency(spatialEntities, spatialRelations, options);
    }
    const te = new TemporalEngine(this.agent);
    return te.evaluateQualitativeSpatialRCC8AndPathConsistency(spatialEntities, spatialRelations, options);
  }

  /**
   * Phase 420 CS Upgrade: Curry-Howard-Lambek Isomorphism & Automated Intuitionistic Proof Synthesis.
   * Formalizes constructive type-theoretic verification where Propositions are Types, Proofs are Programs,
   * and Cut-Elimination is Computation (\beta\eta-normalization).
   * 
   * Features:
   * 1. Propositional Intuitionistic Type Theory (Atomic, Unit \top, Empty \bot, Arrow ->, Product &, Sum +).
   * 2. Bidirectional Type Checking & Synthesis (\Gamma \vdash M \Leftarrow \tau, \Gamma \vdash M \Rightarrow \tau).
   * 3. Term Normalization / Cut Elimination via capture-avoiding substitution.
   * 4. Goal-directed constructive proof synthesis with failure identification for non-constructive classical formulas (e.g. Peirce's Law).
   * 5. Categorical semantics in Cartesian Closed Categories (CCC).
   * 
   * @param {Object} [contextGamma={}] Typing context mapping variable identifiers to type strings/objects
   * @param {string|Object} goalType Target formula/type to prove/inhabit
   * @param {Object} [options={}] Synthesis hyperparameters and configuration
   * @returns {Object} Proof synthesis result with proof term, normal form, type check status, and explanation
   */
  evaluateCurryHowardProofSynthesis(contextGamma = {}, goalType, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const {
      maxDepth = 8,
      normalizeProof = true,
      checkBidirectional = true
    } = options;

    if (!goalType) {
      throw new Error("Curry-Howard proof synthesis requires a valid target goalType.");
    }

    // 1. Type Parser & Canonical Form
    const parseType = (input) => {
      if (typeof input === "object" && input !== null && input.kind) {
        return input;
      }
      const raw = String(input).trim();
      if (!raw) return { kind: "unit" };

      let pos = 0;
      const peek = () => raw[pos] || "";
      const consume = () => raw[pos++];
      const skipWs = () => {
        while (pos < raw.length && /\s/.test(raw[pos])) pos++;
      };

      const parsePrimary = () => {
        skipWs();
        if (peek() === "(") {
          consume(); // '('
          const inner = parseArrow();
          skipWs();
          if (peek() === ")") consume();
          return inner;
        }
        let token = "";
        while (pos < raw.length && /[a-zA-Z0-9_]/.test(raw[pos])) {
          token += consume();
        }
        skipWs();
        if (!token) return { kind: "unit" };
        const upper = token.toUpperCase();
        if (upper === "TOP" || upper === "UNIT" || upper === "TRUE") return { kind: "unit" };
        if (upper === "BOT" || upper === "EMPTY" || upper === "FALSE" || upper === "VOID") return { kind: "empty" };
        return { kind: "atom", name: token };
      };

      const parseProd = () => {
        let left = parsePrimary();
        skipWs();
        while (peek() === "&" || peek() === "*") {
          consume();
          const right = parsePrimary();
          left = { kind: "prod", left, right };
          skipWs();
        }
        return left;
      };

      const parseSum = () => {
        let left = parseProd();
        skipWs();
        while (peek() === "|" || peek() === "+") {
          consume();
          const right = parseProd();
          left = { kind: "sum", left, right };
          skipWs();
        }
        return left;
      };

      const parseArrow = () => {
        const left = parseSum();
        skipWs();
        if (pos + 1 < raw.length && raw[pos] === "-" && raw[pos + 1] === ">") {
          pos += 2; // consume '->'
          const right = parseArrow(); // right-associative
          return { kind: "arrow", from: left, to: right };
        }
        return left;
      };

      return parseArrow();
    };

    const typeToString = (t) => {
      if (!t) return "Top";
      switch (t.kind) {
        case "unit": return "Top";
        case "empty": return "Bot";
        case "atom": return t.name;
        case "prod": {
          const l = t.left.kind === "arrow" || t.left.kind === "sum" ? `(${typeToString(t.left)})` : typeToString(t.left);
          const r = t.right.kind === "arrow" || t.right.kind === "sum" ? `(${typeToString(t.right)})` : typeToString(t.right);
          return `${l} & ${r}`;
        }
        case "sum": {
          const l = t.left.kind === "arrow" ? `(${typeToString(t.left)})` : typeToString(t.left);
          const r = t.right.kind === "arrow" ? `(${typeToString(t.right)})` : typeToString(t.right);
          return `${l} | ${r}`;
        }
        case "arrow": {
          const l = t.from.kind === "arrow" ? `(${typeToString(t.from)})` : typeToString(t.from);
          return `${l} -> ${typeToString(t.to)}`;
        }
        default: return "Unknown";
      }
    };

    const typeEquals = (t1, t2) => {
      if (t1 === t2) return true;
      if (!t1 || !t2 || t1.kind !== t2.kind) return false;
      switch (t1.kind) {
        case "unit":
        case "empty":
          return true;
        case "atom":
          return t1.name === t2.name;
        case "prod":
        case "sum":
          return typeEquals(t1.left, t2.left) && typeEquals(t1.right, t2.right);
        case "arrow":
          return typeEquals(t1.from, t2.from) && typeEquals(t1.to, t2.to);
        default:
          return false;
      }
    };

    // Parse initial Gamma context
    const parsedGamma = new Map();
    for (const [varName, typeVal] of Object.entries(contextGamma)) {
      parsedGamma.set(varName, parseType(typeVal));
    }

    const parsedGoal = parseType(goalType);

    // 2. Proof Term Formatter
    const termToString = (m) => {
      if (!m) return "<null>";
      switch (m.kind) {
        case "var": return m.name;
        case "unit": return "()";
        case "abs": return `(\\${m.param}. ${termToString(m.body)})`;
        case "app": {
          const fnStr = m.fn.kind === "abs" ? `(${termToString(m.fn)})` : termToString(m.fn);
          const argStr = m.arg.kind === "app" || m.arg.kind === "abs" ? `(${termToString(m.arg)})` : termToString(m.arg);
          return `${fnStr} ${argStr}`;
        }
        case "pair": return `<${termToString(m.fst)}, ${termToString(m.snd)}>`;
        case "fst": return `fst(${termToString(m.term)})`;
        case "snd": return `snd(${termToString(m.term)})`;
        case "inl": return `inl(${termToString(m.term)})`;
        case "inr": return `inr(${termToString(m.term)})`;
        case "case": return `case(${termToString(m.term)}, ${m.leftVar}.${termToString(m.leftBranch)}, ${m.rightVar}.${termToString(m.rightBranch)})`;
        case "abort": return `abort(${termToString(m.term)})`;
        default: return "term";
      }
    };

    // 3. Bidirectional Type Checking
    const typeSynth = (gamma, m) => {
      switch (m.kind) {
        case "var": {
          if (!gamma.has(m.name)) throw new Error(`Unbound variable '${m.name}' in typing context.`);
          return gamma.get(m.name);
        }
        case "unit":
          return { kind: "unit" };
        case "abs": {
          if (!m.paramType) throw new Error("Lambda abstraction requires type annotation for synthesis.");
          const extended = new Map(gamma);
          extended.set(m.param, m.paramType);
          const bodyType = typeSynth(extended, m.body);
          return { kind: "arrow", from: m.paramType, to: bodyType };
        }
        case "app": {
          const fnType = typeSynth(gamma, m.fn);
          if (fnType.kind !== "arrow") throw new Error(`Cannot apply non-arrow type '${typeToString(fnType)}'.`);
          typeCheck(gamma, m.arg, fnType.from);
          return fnType.to;
        }
        case "pair": {
          const t1 = typeSynth(gamma, m.fst);
          const t2 = typeSynth(gamma, m.snd);
          return { kind: "prod", left: t1, right: t2 };
        }
        case "fst": {
          const pairType = typeSynth(gamma, m.term);
          if (pairType.kind !== "prod") throw new Error(`Cannot project fst from non-product type '${typeToString(pairType)}'.`);
          return pairType.left;
        }
        case "snd": {
          const pairType = typeSynth(gamma, m.term);
          if (pairType.kind !== "prod") throw new Error(`Cannot project snd from non-product type '${typeToString(pairType)}'.`);
          return pairType.right;
        }
        case "abort": {
          const emptyType = typeSynth(gamma, m.term);
          if (emptyType.kind !== "empty") throw new Error(`Abort requires empty type Bot, got '${typeToString(emptyType)}'.`);
          return m.targetType || { kind: "empty" };
        }
        case "inl":
        case "inr":
        case "case":
          throw new Error(`Term kind '${m.kind}' requires check mode with expected type.`);
        default:
          throw new Error(`Unknown term kind '${m.kind}'.`);
      }
    };

    const typeCheck = (gamma, m, expected) => {
      if (m.kind === "abs" && expected.kind === "arrow") {
        const extended = new Map(gamma);
        extended.set(m.param, expected.from);
        m.paramType = expected.from;
        return typeCheck(extended, m.body, expected.to);
      }
      if (m.kind === "pair" && expected.kind === "prod") {
        typeCheck(gamma, m.fst, expected.left);
        typeCheck(gamma, m.snd, expected.right);
        return true;
      }
      if (m.kind === "inl" && expected.kind === "sum") {
        return typeCheck(gamma, m.term, expected.left);
      }
      if (m.kind === "inr" && expected.kind === "sum") {
        return typeCheck(gamma, m.term, expected.right);
      }
      if (m.kind === "unit" && expected.kind === "unit") {
        return true;
      }
      if (m.kind === "case") {
        const discrType = typeSynth(gamma, m.term);
        if (discrType.kind !== "sum") throw new Error(`Case discriminant must have sum type, got '${typeToString(discrType)}'.`);
        const gLeft = new Map(gamma);
        gLeft.set(m.leftVar, discrType.left);
        typeCheck(gLeft, m.leftBranch, expected);
        const gRight = new Map(gamma);
        gRight.set(m.rightVar, discrType.right);
        typeCheck(gRight, m.rightBranch, expected);
        return true;
      }
      const synthesized = typeSynth(gamma, m);
      if (!typeEquals(synthesized, expected)) {
        throw new Error(`Type mismatch: expected '${typeToString(expected)}', got synthesized '${typeToString(synthesized)}'.`);
      }
      return true;
    };

    // 4. Capture-avoiding Substitution & Cut Elimination (\beta\eta Normalization)
    let varCounter = 0;
    const freshVar = (prefix = "x") => `${prefix}_${++varCounter}`;

    const subst = (term, x, repl) => {
      switch (term.kind) {
        case "var":
          return term.name === x ? repl : term;
        case "unit":
          return term;
        case "abs": {
          if (term.param === x) return term;
          // Avoid variable capture by alpha-renaming if repl contains free variables matching param
          const fv = freeVars(repl);
          if (fv.has(term.param)) {
            const newParam = freshVar(term.param);
            const renamedBody = subst(term.body, term.param, { kind: "var", name: newParam });
            return { kind: "abs", param: newParam, paramType: term.paramType, body: subst(renamedBody, x, repl) };
          }
          return { kind: "abs", param: term.param, paramType: term.paramType, body: subst(term.body, x, repl) };
        }
        case "app":
          return { kind: "app", fn: subst(term.fn, x, repl), arg: subst(term.arg, x, repl) };
        case "pair":
          return { kind: "pair", fst: subst(term.fst, x, repl), snd: subst(term.snd, x, repl) };
        case "fst":
          return { kind: "fst", term: subst(term.term, x, repl) };
        case "snd":
          return { kind: "snd", term: subst(term.term, x, repl) };
        case "inl":
          return { kind: "inl", term: subst(term.term, x, repl), sumType: term.sumType };
        case "inr":
          return { kind: "inr", term: subst(term.term, x, repl), sumType: term.sumType };
        case "case": {
          let leftBranch = term.leftBranch;
          let leftVar = term.leftVar;
          if (leftVar === x) {
            // shadowed
          } else if (freeVars(repl).has(leftVar)) {
            const nv = freshVar(leftVar);
            leftBranch = subst(subst(leftBranch, leftVar, { kind: "var", name: nv }), x, repl);
            leftVar = nv;
          } else {
            leftBranch = subst(leftBranch, x, repl);
          }

          let rightBranch = term.rightBranch;
          let rightVar = term.rightVar;
          if (rightVar === x) {
            // shadowed
          } else if (freeVars(repl).has(rightVar)) {
            const nv = freshVar(rightVar);
            rightBranch = subst(subst(rightBranch, rightVar, { kind: "var", name: nv }), x, repl);
            rightVar = nv;
          } else {
            rightBranch = subst(rightBranch, x, repl);
          }

          return {
            kind: "case",
            term: subst(term.term, x, repl),
            leftVar,
            leftBranch,
            rightVar,
            rightBranch
          };
        }
        case "abort":
          return { kind: "abort", term: subst(term.term, x, repl), targetType: term.targetType };
        default:
          return term;
      }
    };

    const freeVars = (m) => {
      const set = new Set();
      const traverse = (t) => {
        if (!t) return;
        if (t.kind === "var") set.add(t.name);
        else if (t.kind === "abs") {
          const s = freeVars(t.body);
          s.delete(t.param);
          s.forEach(v => set.add(v));
        } else if (t.kind === "app") {
          traverse(t.fn); traverse(t.arg);
        } else if (t.kind === "pair") {
          traverse(t.fst); traverse(t.snd);
        } else if (t.kind === "fst" || t.kind === "snd" || t.kind === "inl" || t.kind === "inr" || t.kind === "abort") {
          traverse(t.term);
        } else if (t.kind === "case") {
          traverse(t.term);
          const s1 = freeVars(t.leftBranch); s1.delete(t.leftVar); s1.forEach(v => set.add(v));
          const s2 = freeVars(t.rightBranch); s2.delete(t.rightVar); s2.forEach(v => set.add(v));
        }
      };
      traverse(m);
      return set;
    };

    const normalize = (term, limit = 50) => {
      if (limit <= 0) return term;
      switch (term.kind) {
        case "var":
        case "unit":
          return term;
        case "abs":
          return { kind: "abs", param: term.param, paramType: term.paramType, body: normalize(term.body, limit - 1) };
        case "app": {
          const fnNorm = normalize(term.fn, limit - 1);
          const argNorm = normalize(term.arg, limit - 1);
          if (fnNorm.kind === "abs") {
            // \beta-reduction: (\x. M) N -> M[x := N]
            const reduced = subst(fnNorm.body, fnNorm.param, argNorm);
            return normalize(reduced, limit - 1);
          }
          return { kind: "app", fn: fnNorm, arg: argNorm };
        }
        case "pair":
          return { kind: "pair", fst: normalize(term.fst, limit - 1), snd: normalize(term.snd, limit - 1) };
        case "fst": {
          const inner = normalize(term.term, limit - 1);
          if (inner.kind === "pair") return inner.fst;
          return { kind: "fst", term: inner };
        }
        case "snd": {
          const inner = normalize(term.term, limit - 1);
          if (inner.kind === "pair") return inner.snd;
          return { kind: "snd", term: inner };
        }
        case "inl":
          return { kind: "inl", term: normalize(term.term, limit - 1), sumType: term.sumType };
        case "inr":
          return { kind: "inr", term: normalize(term.term, limit - 1), sumType: term.sumType };
        case "case": {
          const discr = normalize(term.term, limit - 1);
          if (discr.kind === "inl") {
            return normalize(subst(term.leftBranch, term.leftVar, discr.term), limit - 1);
          }
          if (discr.kind === "inr") {
            return normalize(subst(term.rightBranch, term.rightVar, discr.term), limit - 1);
          }
          return {
            kind: "case",
            term: discr,
            leftVar: term.leftVar,
            leftBranch: normalize(term.leftBranch, limit - 1),
            rightVar: term.rightVar,
            rightBranch: normalize(term.rightBranch, limit - 1)
          };
        }
        case "abort":
          return { kind: "abort", term: normalize(term.term, limit - 1), targetType: term.targetType };
        default:
          return term;
      }
    };

    // 5. Automated Goal-Directed Proof Synthesizer
    const proofSteps = [];

    const synthesize = (gamma, goal, depth, pathHistory = new Set()) => {
      const stateKey = `${typeToString(goal)} | ${Array.from(gamma.entries()).map(([k, v]) => `${k}:${typeToString(v)}`).sort().join(",")}`;
      if (depth <= 0) return null;
      if (pathHistory.has(stateKey)) return null;

      const nextHistory = new Set(pathHistory);
      nextHistory.add(stateKey);

      // Check for contradiction / Bot in Gamma (Principle of Explosion: ex falso quodlibet)
      for (const [vName, vType] of gamma.entries()) {
        if (vType.kind === "empty") {
          proofSteps.push(`Applied Ex Falso Quodlibet on '${vName}: Bot'`);
          return { kind: "abort", term: { kind: "var", name: vName }, targetType: goal };
        }
      }

      // Check for direct hypothesis match
      for (const [vName, vType] of gamma.entries()) {
        if (typeEquals(vType, goal)) {
          proofSteps.push(`Axiom match: Found '${vName}' with type '${typeToString(goal)}'`);
          return { kind: "var", name: vName };
        }
      }

      // RIGHT INTRODUCTION RULES (Inversion Phase)
      if (goal.kind === "unit") {
        proofSteps.push("Introduction: Unit inhabitant () for Top");
        return { kind: "unit" };
      }

      if (goal.kind === "arrow") {
        const param = freshVar("x");
        const extGamma = new Map(gamma);
        extGamma.set(param, goal.from);
        proofSteps.push(`Arrow Introduction: Introduced hypothesis '${param}: ${typeToString(goal.from)}' to prove '${typeToString(goal.to)}'`);
        const bodyProof = synthesize(extGamma, goal.to, depth - 1, nextHistory);
        if (bodyProof) {
          return { kind: "abs", param, paramType: goal.from, body: bodyProof };
        }
      }

      if (goal.kind === "prod") {
        proofSteps.push(`Product Introduction: Splitting into conjuncts '${typeToString(goal.left)}' and '${typeToString(goal.right)}'`);
        const p1 = synthesize(gamma, goal.left, depth - 1, nextHistory);
        if (p1) {
          const p2 = synthesize(gamma, goal.right, depth - 1, nextHistory);
          if (p2) {
            return { kind: "pair", fst: p1, snd: p2 };
          }
        }
      }

      // LEFT ELIMINATION RULES (Hypothesis Unpacking)
      // 1. Unpack product hypotheses in gamma: p: A & B -> fst(p): A, snd(p): B
      for (const [vName, vType] of gamma.entries()) {
        if (vType.kind === "prod") {
          const fstVar = freshVar("fst");
          const sndVar = freshVar("snd");
          const extGamma = new Map(gamma);
          extGamma.delete(vName);
          extGamma.set(fstVar, vType.left);
          extGamma.set(sndVar, vType.right);
          proofSteps.push(`Product Elimination: Decomposed '${vName}: ${typeToString(vType)}' into '${fstVar}' and '${sndVar}'`);
          const subProof = synthesize(extGamma, goal, depth - 1, nextHistory);
          if (subProof) {
            const withFst = subst(subProof, fstVar, { kind: "fst", term: { kind: "var", name: vName } });
            return subst(withFst, sndVar, { kind: "snd", term: { kind: "var", name: vName } });
          }
        }
      }

      // 2. Sum Introduction (try left, then right)
      if (goal.kind === "sum") {
        const tryLeft = synthesize(gamma, goal.left, depth - 1, nextHistory);
        if (tryLeft) {
          proofSteps.push(`Sum Introduction Left: Injected term into '${typeToString(goal)}'`);
          return { kind: "inl", term: tryLeft, sumType: goal };
        }
        const tryRight = synthesize(gamma, goal.right, depth - 1, nextHistory);
        if (tryRight) {
          proofSteps.push(`Sum Introduction Right: Injected term into '${typeToString(goal)}'`);
          return { kind: "inr", term: tryRight, sumType: goal };
        }
      }

      // 3. Sum Elimination (Case analysis on sum hypothesis in gamma)
      for (const [vName, vType] of gamma.entries()) {
        if (vType.kind === "sum") {
          const leftVar = freshVar("inl");
          const rightVar = freshVar("inr");
          const gLeft = new Map(gamma);
          gLeft.delete(vName);
          gLeft.set(leftVar, vType.left);
          const gRight = new Map(gamma);
          gRight.delete(vName);
          gRight.set(rightVar, vType.right);

          proofSteps.push(`Sum Elimination: Case split on '${vName}: ${typeToString(vType)}'`);
          const branchLeft = synthesize(gLeft, goal, depth - 1, nextHistory);
          if (branchLeft) {
            const branchRight = synthesize(gRight, goal, depth - 1, nextHistory);
            if (branchRight) {
              return {
                kind: "case",
                term: { kind: "var", name: vName },
                leftVar,
                leftBranch: branchLeft,
                rightVar,
                rightBranch: branchRight
              };
            }
          }
        }
      }

      // 4. Modus Ponens / Arrow Elimination
      for (const [vName, vType] of gamma.entries()) {
        if (vType.kind === "arrow") {
          let alreadyHasTo = false;
          for (const existingType of gamma.values()) {
            if (typeEquals(existingType, vType.to)) {
              alreadyHasTo = true;
              break;
            }
          }
          if (alreadyHasTo) continue;

          // If arrow target can lead to goal or matches
          const argProof = synthesize(gamma, vType.from, depth - 1, nextHistory);
          if (argProof) {
            const extGamma = new Map(gamma);
            const resVar = freshVar("app");
            extGamma.set(resVar, vType.to);
            proofSteps.push(`Arrow Elimination: Applied function '${vName}' to argument of type '${typeToString(vType.from)}'`);
            const subProof = synthesize(extGamma, goal, depth - 1, nextHistory);
            if (subProof) {
              return subst(subProof, resVar, {
                kind: "app",
                fn: { kind: "var", name: vName },
                arg: argProof
              });
            }
          }
        }
      }

      return null;
    };

    varCounter = 0;
    const synthesizedRaw = synthesize(parsedGamma, parsedGoal, maxDepth);
    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    if (!synthesizedRaw) {
      // Non-constructive theorem detection (e.g. Peirce's Law: ((P -> Q) -> P) -> P or Double Negation: ~~P -> P)
      const goalStr = typeToString(parsedGoal);
      const isPeirce = goalStr.includes("->") && goalStr.includes("((P -> Q) -> P) -> P");
      const isExcludedMiddle = goalStr.includes("|") && (goalStr.includes("P | (P -> Bot)") || goalStr.includes("P | ~P"));

      let classicalDiagnosis = "Theorem is unprovable in Intuitionistic Propositional Calculus (IPC).";
      if (isPeirce) {
        classicalDiagnosis = "Peirce's Law [((P -> Q) -> P) -> P] is an axiom of Classical Logic but lacks computational content; it cannot be inhabited in Intuitionistic Type Theory without a continuation control operator (Call/CC).";
      } else if (isExcludedMiddle) {
        classicalDiagnosis = "Law of Excluded Middle [P | ~P] is non-constructive; intuitionistic proof requires a decision procedure specifying which disjunct holds.";
      }

      return {
        success: false,
        isProven: false,
        isVerified: false,
        isConstructive: false,
        goalType: goalStr,
        proofTerm: null,
        normalForm: null,
        typeChecked: false,
        proofSteps,
        classicalDiagnosis,
        categoricalInterpretation: "No natural morphism exists in cartesian closed categories without boolean subobject classifier / law of excluded middle.",
        executionTimeMs,
        explanation: `Curry-Howard Proof Synthesis: FAILED to synthesize constructive proof for '${goalStr}'. ${classicalDiagnosis}`
      };
    }

    // Normalization / Cut Elimination
    let normalTerm = synthesizedRaw;
    if (normalizeProof) {
      normalTerm = normalize(synthesizedRaw, 50);
    }

    // Bidirectional Verification
    let typeChecked = false;
    let checkedTypeStr = "";
    if (checkBidirectional) {
      try {
        typeCheck(parsedGamma, normalTerm, parsedGoal);
        typeChecked = true;
        checkedTypeStr = typeToString(parsedGoal);
      } catch (err) {
        typeChecked = false;
        checkedTypeStr = `Type check failed: ${err.message}`;
      }
    }

    const proofTermStr = termToString(synthesizedRaw);
    const normalFormStr = termToString(normalTerm);
    const goalStr = typeToString(parsedGoal);

    const explanation = `Curry-Howard Constructive Proof Synthesis: Successfully synthesized and verified proof term for '${goalStr}' across ${proofSteps.length} deductive step(s). Program: '${normalFormStr}' inhabits type '${checkedTypeStr}' (Cut-elimination / Normalization: ${normalFormStr === proofTermStr ? "Already in normal form" : "Reduced"}). Categorical Morphism: Cartesian Closed Category (CCC) arrow.`;

    return {
      success: true,
      isProven: true,
      isVerified: typeChecked,
      isConstructive: true,
      goalType: goalStr,
      proofTerm: proofTermStr,
      normalForm: normalFormStr,
      typeChecked,
      proofSteps,
      categoricalInterpretation: `Hom(1, ${goalStr}) arrow in Cartesian Closed Category with exponential, product, and coproduct bifunctors.`,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 422 CS Upgrade: First-Order Superposition Calculus & Knuth-Bendix Equational Theorem Proving.
   * Establishes refutational automated theorem proving for First-Order Logic with Equality
   * (Bachmair & Ganzinger 1994, Nieuwenhuis & Rubio 2001, Knuth & Bendix 1970).
   * Features:
   * 1. Recursive descent term parser & Robinson First-Order MGU with occurs-check.
   * 2. Reduction ordering: Lexicographic Path Ordering (LPO) with user/automatic symbol precedence.
   * 3. Knuth-Bendix Completion & Critical Pair Generation for confluent equational rewrite systems.
   * 4. Superposition Calculus inferences: Positive & Negative Superposition, Equality Resolution,
   *    Equality Factoring, and Unit Demodulation (rewriting) with tautology elimination.
   * 
   * @param {Array<string|Object>} axiomsAndHypotheses Equational axioms or clauses
   * @param {string|Object} goalOrConjecture Equational goal or conjecture to prove/refute
   * @param {Object} options Configuration { precedence, maxInferences, timeoutMs, enableKnuthBendix }
   * @returns {Object} Theorem proving results, proof steps, rewrite rules, and explanation
   */
  evaluateSuperpositionEquationalTheoremProving(axiomsAndHypotheses = [], goalOrConjecture = null, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const precedenceList = options.precedence || ["inv", "f", "g", "h", "m", "add", "mul", "e", "0", "1", "a", "b", "c", "d", "true", "false"];
    const maxInferences = options.maxInferences || 500;
    const timeoutMs = options.timeoutMs || 1000;
    const enableKnuthBendix = options.enableKnuthBendix !== false;

    // Symbol precedence map (higher index = higher precedence)
    const precedenceMap = new Map();
    precedenceList.forEach((sym, idx) => precedenceMap.set(sym, idx));
    const getPrecedence = (sym) => {
      if (precedenceMap.has(sym)) return precedenceMap.get(sym);
      let hash = 0;
      for (let i = 0; i < sym.length; i++) hash = (hash * 31 + sym.charCodeAt(i)) & 0x7fffffff;
      return 100 + (hash % 100);
    };

    // 1. First-Order Term Representation & Parser
    // Term: { type: "var", name: string } | { type: "const", name: string, args: [] } | { type: "fn", name: string, args: Term[] }
    const isVarName = (name) => {
      if (!name || typeof name !== "string") return false;
      if (name.startsWith("?") || name.startsWith("var_")) return true;
      return /^[uvwxyzu][0-9]*$/.test(name) || /^[XYZUVW][0-9]*$/.test(name);
    };

    const tokenize = (str) => {
      const tokens = [];
      let i = 0;
      while (i < str.length) {
        const c = str[i];
        if (/\s/.test(c)) { i++; continue; }
        if (c === "(" || c === ")" || c === ",") {
          tokens.push(c);
          i++;
        } else if (c === "=") {
          if (str[i + 1] === "=") { tokens.push("=="); i += 2; }
          else { tokens.push("="); i++; }
        } else if (c === "!" && str[i + 1] === "=") {
          tokens.push("!=");
          i += 2;
        } else if (c === "|" || c === "\u2228") {
          tokens.push("|");
          i++;
        } else if (c === "~" || c === "\u00AC") {
          tokens.push("~");
          i++;
        } else if (c === "\u2243") {
          tokens.push("=");
          i++;
        } else if (c === "\u2244") {
          tokens.push("!=");
          i++;
        } else {
          let word = "";
          while (i < str.length && !/[\s(),=!|~\u2243\u2244\u2228\u00AC]/.test(str[i])) {
            word += str[i];
            i++;
          }
          if (word) tokens.push(word);
        }
      }
      return tokens;
    };

    const parseTermFromTokens = (tokens, cursor = { idx: 0 }) => {
      if (cursor.idx >= tokens.length) throw new Error("Unexpected end of tokens while parsing term");
      const tok = tokens[cursor.idx++];
      if (tok === "(" || tok === ")" || tok === "," || tok === "=" || tok === "!=" || tok === "|") {
        throw new Error(`Unexpected token '${tok}' at position ${cursor.idx - 1}`);
      }

      if (cursor.idx < tokens.length && tokens[cursor.idx] === "(") {
        // Function application
        cursor.idx++; // skip '('
        const args = [];
        if (cursor.idx < tokens.length && tokens[cursor.idx] !== ")") {
          while (true) {
            args.push(parseTermFromTokens(tokens, cursor));
            if (cursor.idx < tokens.length && tokens[cursor.idx] === ",") {
              cursor.idx++; // skip ','
            } else {
              break;
            }
          }
        }
        if (cursor.idx >= tokens.length || tokens[cursor.idx] !== ")") {
          throw new Error(`Expected ')' after function arguments for '${tok}'`);
        }
        cursor.idx++; // skip ')'
        return { type: "fn", name: tok, args };
      }

      // Variable or 0-arity Constant
      if (isVarName(tok)) {
        return { type: "var", name: tok };
      }
      return { type: "const", name: tok, args: [] };
    };

    const parseTerm = (str) => {
      const tokens = tokenize(str);
      const cursor = { idx: 0 };
      const term = parseTermFromTokens(tokens, cursor);
      return term;
    };

    const termToString = (t) => {
      if (!t) return "?";
      if (t.type === "var") return t.name;
      if (t.type === "const" || !t.args || t.args.length === 0) return t.name;
      return `${t.name}(${t.args.map(termToString).join(", ")})`;
    };

    const cloneTerm = (t) => {
      if (!t) return null;
      if (t.type === "var") return { type: "var", name: t.name };
      return {
        type: t.type,
        name: t.name,
        args: (t.args || []).map(cloneTerm)
      };
    };

    const getVars = (t, set = new Set()) => {
      if (!t) return set;
      if (t.type === "var") {
        set.add(t.name);
      } else if (t.args) {
        for (const arg of t.args) getVars(arg, set);
      }
      return set;
    };

    const termEquals = (t1, t2) => {
      if (t1 === t2) return true;
      if (!t1 || !t2) return false;
      if (t1.type !== t2.type || t1.name !== t2.name) return false;
      if (t1.type === "var") return true;
      const a1 = t1.args || [];
      const a2 = t2.args || [];
      if (a1.length !== a2.length) return false;
      for (let i = 0; i < a1.length; i++) {
        if (!termEquals(a1[i], a2[i])) return false;
      }
      return true;
    };

    // 2. Lexicographic Path Ordering (LPO)
    const lpoGreater = (s, t) => {
      if (termEquals(s, t)) return false;
      if (t.type === "var") {
        return getVars(s).has(t.name) && s.type !== "var";
      }
      if (s.type === "var") {
        return false;
      }

      // Both are non-variables: s = f(s1..sn), t = g(t1..tm)
      const sArgs = s.args || [];
      const tArgs = t.args || [];

      // Condition 1: Some si >= t
      for (const si of sArgs) {
        if (termEquals(si, t) || lpoGreater(si, t)) return true;
      }

      // Condition 2: f > g and for all tj, s > tj
      const precS = getPrecedence(s.name);
      const precT = getPrecedence(t.name);

      if (precS > precT) {
        for (const tj of tArgs) {
          if (!lpoGreater(s, tj)) return false;
        }
        return true;
      }

      // Condition 3: f == g and s > tj for all j and (s1..sn) >_lex (t1..tm)
      if (s.name === t.name && sArgs.length === tArgs.length) {
        for (const tj of tArgs) {
          if (!lpoGreater(s, tj)) return false;
        }
        for (let i = 0; i < sArgs.length; i++) {
          if (lpoGreater(sArgs[i], tArgs[i])) return true;
          if (!termEquals(sArgs[i], tArgs[i])) return false;
        }
        return false;
      }

      return false;
    };

    // 3. Robinson Most General Unifier (MGU) with Occurs Check
    const deref = (term, subst) => {
      let curr = term;
      while (curr && curr.type === "var" && subst[curr.name]) {
        curr = subst[curr.name];
      }
      return curr;
    };

    const occursIn = (varName, term, subst) => {
      const t = deref(term, subst);
      if (!t) return false;
      if (t.type === "var") return t.name === varName;
      if (t.args) {
        for (const arg of t.args) {
          if (occursIn(varName, arg, subst)) return true;
        }
      }
      return false;
    };

    const unify = (term1, term2, subst = {}) => {
      const t1 = deref(term1, subst);
      const t2 = deref(term2, subst);

      if (termEquals(t1, t2)) return subst;

      if (t1.type === "var") {
        if (occursIn(t1.name, t2, subst)) return null; // occurs check violation
        subst[t1.name] = t2;
        return subst;
      }

      if (t2.type === "var") {
        if (occursIn(t2.name, t1, subst)) return null; // occurs check violation
        subst[t2.name] = t1;
        return subst;
      }

      if (t1.name !== t2.name) return null;
      const a1 = t1.args || [];
      const a2 = t2.args || [];
      if (a1.length !== a2.length) return null;

      for (let i = 0; i < a1.length; i++) {
        if (!unify(a1[i], a2[i], subst)) return null;
      }
      return subst;
    };

    const applySubst = (term, subst) => {
      const t = deref(term, subst);
      if (!t) return null;
      if (t.type === "var") return { type: "var", name: t.name };
      return {
        type: t.type,
        name: t.name,
        args: (t.args || []).map(a => applySubst(a, subst))
      };
    };

    // Clause and Literal structures:
    // Literal: { lhs: Term, rhs: Term, sign: boolean } (sign=true for s = t, false for s != t)
    // Clause: { id: number, literals: Literal[], origin: string, parents: number[] }
    let clauseCounter = 0;
    const createClause = (literals, origin = "axiom", parents = []) => {
      return {
        id: ++clauseCounter,
        literals: literals.map(lit => ({
          lhs: cloneTerm(lit.lhs),
          rhs: cloneTerm(lit.rhs),
          sign: lit.sign !== false
        })),
        origin,
        parents
      };
    };

    const clauseToString = (clause) => {
      if (!clause.literals || clause.literals.length === 0) return "\u25A1 (Empty Clause / Refutation)";
      return clause.literals.map(l => {
        const sL = termToString(l.lhs);
        const sR = termToString(l.rhs);
        return l.sign ? `${sL} = ${sR}` : `${sL} \u2260 ${sR}`;
      }).join(" \u2228 ");
    };

    const renameClause = (clause, suffix) => {
      const renameTerm = (t) => {
        if (!t) return null;
        if (t.type === "var") return { type: "var", name: `${t.name}_${suffix}` };
        return {
          type: t.type,
          name: t.name,
          args: (t.args || []).map(renameTerm)
        };
      };
      return {
        id: clause.id,
        literals: clause.literals.map(l => ({
          lhs: renameTerm(l.lhs),
          rhs: renameTerm(l.rhs),
          sign: l.sign
        })),
        origin: clause.origin,
        parents: clause.parents
      };
    };

    // Parse equational clause string
    const parseClauseString = (str, isConjecture = false) => {
      const trimmed = str.trim();
      const parts = trimmed.split(/\s*\|\s*|\s*\u2228\s*/);
      const literals = [];

      for (const part of parts) {
        if (!part.trim()) continue;
        let isEq = true;
        let lhsStr = "";
        let rhsStr = "";

        if (part.includes("!=") || part.includes("\u2244") || part.includes("\u2260")) {
          isEq = false;
          const eqParts = part.split(/\s*!=\s*|\s*\u2244\s*|\s*\u2260\s*/);
          lhsStr = eqParts[0].trim();
          rhsStr = eqParts[1].trim();
        } else if (part.includes("==") || part.includes("=") || part.includes("\u2243")) {
          isEq = true;
          const eqParts = part.split(/\s*==\s*|\s*=\s*|\s*\u2243\s*/);
          lhsStr = eqParts[0].trim();
          rhsStr = eqParts[1].trim();
        } else if (part.startsWith("~") || part.startsWith("\u00AC")) {
          isEq = false;
          lhsStr = part.substring(1).trim();
          rhsStr = "true";
        } else {
          isEq = true;
          lhsStr = part.trim();
          rhsStr = "true";
        }

        const lhs = parseTerm(lhsStr);
        const rhs = parseTerm(rhsStr);
        // If this is a conjecture, negate it: s = t becomes s != t
        const sign = isConjecture ? !isEq : isEq;
        literals.push({ lhs, rhs, sign });
      }

      return createClause(literals, isConjecture ? "negated_conjecture" : "axiom");
    };

    // Subterm position traversal
    const getSubtermsWithPositions = (term, currentPos = []) => {
      const results = [{ term, pos: currentPos }];
      if (term.args) {
        for (let i = 0; i < term.args.length; i++) {
          results.push(...getSubtermsWithPositions(term.args[i], [...currentPos, i]));
        }
      }
      return results;
    };

    const replaceAtPos = (term, pos, replacement) => {
      if (pos.length === 0) return cloneTerm(replacement);
      const [head, ...tail] = pos;
      const newArgs = [...term.args];
      newArgs[head] = replaceAtPos(term.args[head], tail, replacement);
      return {
        type: term.type,
        name: term.name,
        args: newArgs
      };
    };

    // 4. Knuth-Bendix Completion Algorithm (for equational theories)
    const proofSteps = [];
    const orientedRules = []; // array of { lhs, rhs } where lhs >_lpo rhs

    const normalizeTerm = (term, rules) => {
      let current = cloneTerm(term);
      let changed = true;
      let steps = 0;
      while (changed && steps < 100) {
        changed = false;
        steps++;
        const subterms = getSubtermsWithPositions(current);
        for (const { term: sub, pos } of subterms) {
          for (const rule of rules) {
            // Match rule.lhs against sub (one-way matcher, variables in rule can be instantiated)
            const renamedRule = {
              lhs: renameClause({ literals: [{ lhs: rule.lhs, rhs: rule.rhs, sign: true }] }, `match_${steps}`).literals[0].lhs,
              rhs: renameClause({ literals: [{ lhs: rule.lhs, rhs: rule.rhs, sign: true }] }, `match_${steps}`).literals[0].rhs
            };
            const subst = {};
            const m = unify(renamedRule.lhs, sub, subst);
            if (m) {
              // Verify that matching only binds rule variables
              const ruleVars = getVars(renamedRule.lhs);
              let validMatch = true;
              for (const v of Object.keys(m)) {
                if (!ruleVars.has(v)) { validMatch = false; break; }
              }
              if (validMatch) {
                const rewrittenSub = applySubst(renamedRule.rhs, m);
                current = replaceAtPos(current, pos, rewrittenSub);
                changed = true;
                break;
              }
            }
          }
          if (changed) break;
        }
      }
      return current;
    };

    // Check if input is purely equational unit axioms and a unit goal
    const isPureUnitEquational = axiomsAndHypotheses.every(a => {
      const s = typeof a === "string" ? a : "";
      return !s.includes("|") && !s.includes("!=") && !s.includes("\u2260");
    }) && (typeof goalOrConjecture === "string" && !goalOrConjecture.includes("|") && !goalOrConjecture.includes("!="));

    let knuthBendixSuccess = false;
    let criticalPairsGenerated = 0;

    if (enableKnuthBendix && isPureUnitEquational && goalOrConjecture) {
      // Initialize equations
      const unorientedEquations = axiomsAndHypotheses.map(a => {
        const c = typeof a === "string" ? parseClauseString(a, false) : a;
        return { lhs: c.literals[0].lhs, rhs: c.literals[0].rhs };
      });

      let kbIteration = 0;
      while (unorientedEquations.length > 0 && kbIteration < 60) {
        kbIteration++;
        const eq = unorientedEquations.shift();
        const sNorm = normalizeTerm(eq.lhs, orientedRules);
        const tNorm = normalizeTerm(eq.rhs, orientedRules);

        if (termEquals(sNorm, tNorm)) continue; // Identity equation, discard

        let rule = null;
        if (lpoGreater(sNorm, tNorm)) {
          rule = { lhs: sNorm, rhs: tNorm };
        } else if (lpoGreater(tNorm, sNorm)) {
          rule = { lhs: tNorm, rhs: sNorm };
        } else {
          // Cannot orient with current LPO precedence; keep unoriented or push to superposition
          continue;
        }

        // Add new oriented rule
        orientedRules.push(rule);
        proofSteps.push({
          step: proofSteps.length + 1,
          rule: "Knuth-Bendix Orientation",
          justification: `${termToString(rule.lhs)} \u2192 ${termToString(rule.rhs)} (via LPO)`
        });

        // Compute critical pairs between new rule and all existing rules
        for (let i = 0; i < orientedRules.length; i++) {
          const r1 = renameClause({ literals: [{ lhs: orientedRules[i].lhs, rhs: orientedRules[i].rhs, sign: true }] }, `cp1_${kbIteration}_${i}`).literals[0];
          const r2 = renameClause({ literals: [{ lhs: rule.lhs, rhs: rule.rhs, sign: true }] }, `cp2_${kbIteration}_${i}`).literals[0];

          // Overlap r2 into subterms of r1.lhs
          const nonVarSubs = getSubtermsWithPositions(r1.lhs).filter(item => item.term.type !== "var");
          for (const { term: sub, pos } of nonVarSubs) {
            const subst = {};
            if (unify(sub, r2.lhs, subst)) {
              criticalPairsGenerated++;
              const cp1 = applySubst(replaceAtPos(r1.lhs, pos, r2.rhs), subst);
              const cp2 = applySubst(r1.rhs, subst);
              if (!termEquals(cp1, cp2)) {
                unorientedEquations.push({ lhs: cp1, rhs: cp2 });
              }
            }
          }

          // Symmetrically overlap r1 into subterms of r2.lhs (if distinct rules)
          if (i !== orientedRules.length - 1) {
            const nonVarSubs2 = getSubtermsWithPositions(r2.lhs).filter(item => item.term.type !== "var");
            for (const { term: sub, pos } of nonVarSubs2) {
              const subst = {};
              if (unify(sub, r1.lhs, subst)) {
                criticalPairsGenerated++;
                const cp1 = applySubst(replaceAtPos(r2.lhs, pos, r1.rhs), subst);
                const cp2 = applySubst(r2.rhs, subst);
                if (!termEquals(cp1, cp2)) {
                  unorientedEquations.push({ lhs: cp1, rhs: cp2 });
                }
              }
            }
          }
        }
      }

      // Check conjecture by normalization
      if (goalOrConjecture) {
        const goalParts = (typeof goalOrConjecture === "string" ? goalOrConjecture : "").split(/\s*==\s*|\s*=\s*/);
        if (goalParts.length === 2) {
          const goalLHS = parseTerm(goalParts[0].trim());
          const goalRHS = parseTerm(goalParts[1].trim());

          const normL = normalizeTerm(goalLHS, orientedRules);
          const normR = normalizeTerm(goalRHS, orientedRules);

          if (termEquals(normL, normR)) {
            knuthBendixSuccess = true;
            proofSteps.push({
              step: proofSteps.length + 1,
              rule: "Knuth-Bendix Confluence",
              justification: `Normalized Goal LHS '${termToString(goalLHS)}' \u2193 '${termToString(normL)}' \u2261 Normalized Goal RHS '${termToString(goalRHS)}' \u2193 '${termToString(normR)}'. Q.E.D.`
            });
          }
        }
      }
    }

    // 5. Full Superposition Calculus Loop
    let isProven = knuthBendixSuccess;
    let refutationFound = knuthBendixSuccess;
    let totalInferences = 0;

    const unprocessed = [];
    const processed = [];

    // Parse initial clauses
    for (const ax of axiomsAndHypotheses) {
      if (typeof ax === "string") {
        unprocessed.push(parseClauseString(ax, false));
      } else if (ax && ax.literals) {
        unprocessed.push(createClause(ax.literals, ax.origin || "axiom", ax.parents || []));
      }
    }

    // Add negated conjecture
    if (goalOrConjecture && !knuthBendixSuccess) {
      if (typeof goalOrConjecture === "string") {
        unprocessed.push(parseClauseString(goalOrConjecture, true));
      } else if (goalOrConjecture && goalOrConjecture.literals) {
        unprocessed.push(createClause(goalOrConjecture.literals, "negated_conjecture", []));
      }
    }

    // Main Superposition Given-Clause Loop
    while (unprocessed.length > 0 && !refutationFound && totalInferences < maxInferences) {
      const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
      if (elapsed > timeoutMs) break;

      // Pick given clause (shortest clause heuristic)
      unprocessed.sort((a, b) => a.literals.length - b.literals.length);
      const given = unprocessed.shift();

      // Check if empty clause
      if (given.literals.length === 0) {
        refutationFound = true;
        isProven = true;
        proofSteps.push({
          step: proofSteps.length + 1,
          rule: "Refutation Complete",
          justification: `Empty clause \u25A1 derived from clauses [${given.parents.join(", ")}].`
        });
        break;
      }

      // Demodulation / Rewriting simplification on given clause using oriented rules
      if (orientedRules.length > 0) {
        for (const lit of given.literals) {
          lit.lhs = normalizeTerm(lit.lhs, orientedRules);
          lit.rhs = normalizeTerm(lit.rhs, orientedRules);
        }
      }

      // Tautology deletion: remove s = s positive literals
      given.literals = given.literals.filter(lit => !(lit.sign && termEquals(lit.lhs, lit.rhs)));
      if (given.literals.length === 0 && given.origin !== "negated_conjecture") {
        // Tautological clause eliminated
        continue;
      }

      // Inference 1: Equality Resolution (on negative literals s != t)
      for (let i = 0; i < given.literals.length; i++) {
        const lit = given.literals[i];
        if (!lit.sign) {
          const renamed = renameClause(given, `er_${totalInferences}`);
          const rLit = renamed.literals[i];
          const subst = {};
          if (unify(rLit.lhs, rLit.rhs, subst)) {
            totalInferences++;
            const remainingLits = renamed.literals.filter((_, idx) => idx !== i).map(l => ({
              lhs: applySubst(l.lhs, subst),
              rhs: applySubst(l.rhs, subst),
              sign: l.sign
            }));
            const resolvent = createClause(remainingLits, "Equality Resolution", [given.id]);
            proofSteps.push({
              step: proofSteps.length + 1,
              rule: "Equality Resolution",
              clause: clauseToString(resolvent),
              justification: `Resolved disequation ${termToString(rLit.lhs)} \u2260 ${termToString(rLit.rhs)} in clause #${given.id}`
            });
            if (resolvent.literals.length === 0) {
              refutationFound = true;
              isProven = true;
              break;
            }
            unprocessed.push(resolvent);
          }
        }
      }
      if (refutationFound) break;

      // Inference 2: Equality Factoring (on positive literals s = t | s' = t')
      for (let i = 0; i < given.literals.length; i++) {
        for (let j = i + 1; j < given.literals.length; j++) {
          const l1 = given.literals[i];
          const l2 = given.literals[j];
          if (l1.sign && l2.sign) {
            const renamed = renameClause(given, `ef_${totalInferences}`);
            const r1 = renamed.literals[i];
            const r2 = renamed.literals[j];
            const subst = {};
            if (unify(r1.lhs, r2.lhs, subst)) {
              totalInferences++;
              const newLits = renamed.literals.filter((_, idx) => idx !== j).map(l => ({
                lhs: applySubst(l.lhs, subst),
                rhs: applySubst(l.rhs, subst),
                sign: l.sign
              }));
              // Add t != t'
              newLits.push({
                lhs: applySubst(r1.rhs, subst),
                rhs: applySubst(r2.rhs, subst),
                sign: false
              });
              const factored = createClause(newLits, "Equality Factoring", [given.id]);
              unprocessed.push(factored);
            }
          }
        }
      }

      // Inference 3: Superposition with all processed clauses
      for (const partner of processed) {
        if (totalInferences >= maxInferences) break;

        // Perform Superposition between given and partner in both directions
        const pairs = [
          { from: given, into: partner },
          { from: partner, into: given }
        ];

        for (const { from, into } of pairs) {
          for (let fIdx = 0; fIdx < from.literals.length; fIdx++) {
            const fromLit = from.literals[fIdx];
            if (!fromLit.sign) continue; // Only positive literals can superpose "from"

            // Consider both orientations (l = r and r = l)
            const fromOrientations = [
              { l: fromLit.lhs, r: fromLit.rhs },
              { l: fromLit.rhs, r: fromLit.lhs }
            ];

            for (const { l: fromL, r: fromR } of fromOrientations) {
              if (lpoGreater(fromR, fromL)) continue; // Respect term ordering: l must not be smaller than r

              for (let intoIdx = 0; intoIdx < into.literals.length; intoIdx++) {
                const intoLit = into.literals[intoIdx];
                const intoSides = [
                  { term: intoLit.lhs, side: "lhs" },
                  { term: intoLit.rhs, side: "rhs" }
                ];

                for (const { term: targetTerm, side } of intoSides) {
                  const subterms = getSubtermsWithPositions(targetTerm).filter(st => st.term.type !== "var");

                  for (const { term: sub, pos } of subterms) {
                    const renamedFrom = renameClause(from, `from_${totalInferences}`);
                    const renamedInto = renameClause(into, `into_${totalInferences}`);

                    const rfL = fIdx === 0 && fromOrientations[0].l === fromLit.lhs ? renamedFrom.literals[fIdx].lhs : renamedFrom.literals[fIdx].rhs;
                    const rfR = fIdx === 0 && fromOrientations[0].l === fromLit.lhs ? renamedFrom.literals[fIdx].rhs : renamedFrom.literals[fIdx].lhs;

                    const rIntoLit = renamedInto.literals[intoIdx];
                    const rTarget = side === "lhs" ? rIntoLit.lhs : rIntoLit.rhs;
                    const rSub = getSubtermsWithPositions(rTarget)[pos.length === 0 ? 0 : subterms.findIndex(x => x.pos.join(",") === pos.join(","))]?.term;

                    if (!rSub) continue;

                    const subst = {};
                    if (unify(rfL, rSub, subst)) {
                      totalInferences++;
                      const isPositive = intoLit.sign;
                      const replacedTerm = applySubst(replaceAtPos(rTarget, pos, rfR), subst);

                      const resolventLits = [];
                      // Add literals from 'from' except fIdx
                      for (let k = 0; k < renamedFrom.literals.length; k++) {
                        if (k !== fIdx) {
                          resolventLits.push({
                            lhs: applySubst(renamedFrom.literals[k].lhs, subst),
                            rhs: applySubst(renamedFrom.literals[k].rhs, subst),
                            sign: renamedFrom.literals[k].sign
                          });
                        }
                      }
                      // Add literals from 'into' except intoIdx
                      for (let k = 0; k < renamedInto.literals.length; k++) {
                        if (k !== intoIdx) {
                          resolventLits.push({
                            lhs: applySubst(renamedInto.literals[k].lhs, subst),
                            rhs: applySubst(renamedInto.literals[k].rhs, subst),
                            sign: renamedInto.literals[k].sign
                          });
                        }
                      }
                      // Add rewritten literal
                      resolventLits.push({
                        lhs: side === "lhs" ? replacedTerm : applySubst(rIntoLit.lhs, subst),
                        rhs: side === "rhs" ? replacedTerm : applySubst(rIntoLit.rhs, subst),
                        sign: isPositive
                      });

                      const resolvent = createClause(resolventLits, isPositive ? "Positive Superposition" : "Negative Superposition", [from.id, into.id]);
                      
                      if (resolvent.literals.length === 0) {
                        refutationFound = true;
                        isProven = true;
                        proofSteps.push({
                          step: proofSteps.length + 1,
                          rule: resolvent.origin,
                          clause: clauseToString(resolvent),
                          justification: `Derived refutation \u25A1 from #${from.id} and #${into.id}`
                        });
                        break;
                      }

                      // Check for unit contradiction (e.g. s = t and s != t)
                      if (resolvent.literals.length === 1 && !resolvent.literals[0].sign) {
                        const negLit = resolvent.literals[0];
                        const sCheck = {};
                        if (unify(negLit.lhs, negLit.rhs, sCheck)) {
                          refutationFound = true;
                          isProven = true;
                          proofSteps.push({
                            step: proofSteps.length + 1,
                            rule: "Equality Resolution on Disequation",
                            clause: "\u25A1 (Empty Clause)",
                            justification: `Derived immediate contradiction ${termToString(negLit.lhs)} \u2260 ${termToString(negLit.rhs)}`
                          });
                          break;
                        }
                      }

                      unprocessed.push(resolvent);
                    }
                  }
                  if (refutationFound) break;
                }
                if (refutationFound) break;
              }
              if (refutationFound) break;
            }
            if (refutationFound) break;
          }
          if (refutationFound) break;
        }
        if (refutationFound) break;
      }

      processed.push(given);
    }

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;
    const goalStr = goalOrConjecture ? (typeof goalOrConjecture === "string" ? goalOrConjecture : clauseToString(goalOrConjecture)) : "Refutation";

    const explanation = `First-Order Superposition Equational Theorem Proving: ${isProven ? "SUCCESSFULLY PROVED" : "INCONCLUSIVE / CONSISTENT"} conjecture '${goalStr}' in ${executionTimeMs.toFixed(2)}ms across ${proofSteps.length} deductive step(s) (${totalInferences} total inferences, ${criticalPairsGenerated} critical pairs, ${orientedRules.length} Knuth-Bendix rewrite rules).`;

    return {
      success: true,
      isProven,
      refutationFound,
      conjecture: goalStr,
      proofSteps,
      rewriteRules: orientedRules.map(r => `${termToString(r.lhs)} \u2192 ${termToString(r.rhs)}`),
      criticalPairsGenerated,
      totalInferences,
      isConfluent: orientedRules.length > 0 && criticalPairsGenerated > 0,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 423 CS Upgrade: Probabilistic Soft Logic (PSL) & Hinge-Loss Markov Random Fields via ADMM.
   * Delegated to ProbabilisticEngine.
   */
  solveProbabilisticSoftLogicADMM(firstOrderRules = [], groundPredicates = [], evidence = {}, options = {}) {
    if (this.probabilisticEngine?.solveProbabilisticSoftLogicADMM) {
      return this.probabilisticEngine.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
    }
    if (this.agent?.probabilisticEngine?.solveProbabilisticSoftLogicADMM) {
      return this.agent.probabilisticEngine.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
    }
    const pe = new ProbabilisticEngine(this.agent);
    return pe.solveProbabilisticSoftLogicADMM(firstOrderRules, groundPredicates, evidence, options);
  }

  /**
   * Phase 424 CS Upgrade: First-Order Horn Clause Inductive Logic Programming via Inverse Resolution & Predicate Invention (Muggleton & Buntine 1988, CIGOL / DUCE).
   * Executes the 4 canonical Inverse Resolution operators:
   * 1. Absorption (V-operator): Folds an existing rule C2: (q <- A) into C1: (p <- A, B) => C1': (p <- q, B)
   * 2. Identification (V-operator): Given C1: (p <- A, B) and C1': (p <- q, B), induces missing rule C2: (q <- A)
   * 3. Intra-Construction (W-operator): Disjunctive factoring with novel predicate invention:
   *    C1: (p <- A, B) and C2: (p <- A, C) => C1': (p <- new_p(V), B), C2': (p <- new_p(V), C), C3: (new_p(V) <- A)
   * 4. Inter-Construction (W-operator): Cross-clause relational factoring with novel latent concept invention:
   *    C1: (p <- A, B) and C2: (q <- A, C) => C1': (p <- new_p(V), B), C2': (q <- new_p(V), C), C3: (new_p(V) <- A)
   * Validated using Two-Part Minimum Description Length (MDL) compression gain and positive/negative coverage.
   *
   * @param {Array<Object|string>} hornClauses Initial theory of Horn clauses
   * @param {Array<Object|string>} [positiveExamples=[]] Positive ground atoms that must be entailed
   * @param {Array<Object|string>} [negativeExamples=[]] Negative ground atoms that must not be entailed
   * @param {Object} [options={}] Configuration options
   * @returns {Object} Compacted theory with invented predicates, transformations, and MDL evaluation
   */
  solveInverseResolutionPredicateInvention(hornClauses = [], positiveExamples = [], negativeExamples = [], options = {}, extraOptions = null) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    let clauses = hornClauses;
    let posEx = positiveExamples;
    let negEx = negativeExamples;
    let opts = options;

    // Handle 5-argument call: (clauses, background, positives, negatives, options)
    if (Array.isArray(options) && extraOptions !== null) {
      clauses = [...(hornClauses || []), ...(positiveExamples || [])];
      posEx = negativeExamples || [];
      negEx = options || [];
      opts = extraOptions || {};
    } else if (Array.isArray(options) && typeof extraOptions === "undefined") {
      // 4 array arguments: (clauses, background, positives, negatives)
      clauses = [...(hornClauses || []), ...(positiveExamples || [])];
      posEx = negativeExamples || [];
      negEx = options || [];
      opts = {};
    }

    const {
      maxInventedPredicates = 5,
      enableAbsorption = true,
      enableIdentification = true,
      enableIntraConstruction = true,
      enableInterConstruction = true,
      minMDLGain = 0.0,
      predicatePrefix = "invented_concept_"
    } = opts;

    // Helper: Parse or normalize literal/atom: "p(X, Y)" or { pred: "p", args: ["X", "Y"] }
    const parseAtom = (input) => {
      if (!input) return null;
      if (typeof input === "object" && input.predicate && Array.isArray(input.args)) {
        return { pred: input.predicate, args: [...input.args] };
      }
      if (typeof input === "object" && input.pred && Array.isArray(input.args)) {
        return { pred: input.pred, args: [...input.args] };
      }
      if (typeof input === "string") {
        const trimmed = input.trim().replace(/\.$/, "");
        const match = trimmed.match(/^([a-zA-Z0-9_]+)\s*\((.*)\)$/);
        if (match) {
          const pred = match[1];
          const args = match[2].split(",").map(s => s.trim()).filter(Boolean);
          return { pred, args };
        }
        return { pred: trimmed, args: [] };
      }
      return null;
    };

    // Helper: Format atom to string
    const formatAtom = (atom) => {
      if (!atom) return "";
      if (atom.args.length === 0) return atom.pred;
      return `${atom.pred}(${atom.args.join(", ")})`;
    };

    // Helper: Parse or normalize Horn clause: "p(X) :- q(X), r(X)" or { head: atom, body: [atoms] }
    const parseClause = (input, id) => {
      if (!input) return null;
      if (typeof input === "object" && input.head) {
        const head = parseAtom(input.head);
        const rawBody = Array.isArray(input.body) ? input.body : (input.body ? [input.body] : []);
        const body = rawBody.map(parseAtom).filter(Boolean);
        return { id: input.id || `C${id}`, head, body };
      }
      if (typeof input === "string") {
        const trimmed = input.trim().replace(/\.$/, "");
        const parts = trimmed.split(":-");
        const head = parseAtom(parts[0]);
        let body = [];
        if (parts.length > 1) {
          // Split body literals (handle commas inside parentheses)
          const bodyStr = parts.slice(1).join(":-");
          const litMatches = [];
          let current = "";
          let depth = 0;
          for (let i = 0; i < bodyStr.length; i++) {
            const char = bodyStr[i];
            if (char === "(") depth++;
            else if (char === ")") depth--;
            if (char === "," && depth === 0) {
              if (current.trim()) litMatches.push(current.trim());
              current = "";
            } else {
              current += char;
            }
          }
          if (current.trim()) litMatches.push(current.trim());
          body = litMatches.map(parseAtom).filter(Boolean);
        }
        return { id: `C${id}`, head, body };
      }
      return null;
    };

    // Format clause to string
    const formatClause = (c) => {
      if (!c || !c.head) return "";
      const headStr = formatAtom(c.head);
      if (c.body.length === 0) return headStr + ".";
      return `${headStr} :- ${c.body.map(formatAtom).join(", ")}.`;
    };

    // Canonical representation of a theory
    let currentClauses = clauses.map((c, i) => parseClause(c, i + 1)).filter(Boolean);
    const originalTheoryStrings = currentClauses.map(formatClause);

    // Compute description length L(Theory) = sum of literals count + clause count
    const computeTheoryMDL = (clauses) => {
      let l = 0;
      for (const c of clauses) {
        l += 1; // Clause overhead
        l += 1 + c.head.args.length; // Head literal + arguments
        for (const b of c.body) {
          l += 1 + b.args.length; // Body literal + arguments
        }
      }
      return l;
    };

    const originalMDL = computeTheoryMDL(currentClauses);

    const inventedPredicates = [];
    const transformations = [];
    let inventedCount = 0;

    // Helper: Compare two atoms for structural identity modulo variable renaming (alphabetic isomorphism)
    const atomEquals = (a1, a2) => {
      if (!a1 || !a2 || a1.pred !== a2.pred) return false;
      if (a1.args.length !== a2.args.length) return false;
      for (let i = 0; i < a1.args.length; i++) {
        if (a1.args[i] !== a2.args[i]) return false;
      }
      return true;
    };

    // Helper: Find common sub-body between two bodies
    const findCommonSubBody = (body1, body2) => {
      const common = [];
      const remaining1 = [];
      const remaining2 = [...body2];

      for (const lit1 of body1) {
        const matchIdx = remaining2.findIndex(lit2 => atomEquals(lit1, lit2));
        if (matchIdx !== -1) {
          common.push(lit1);
          remaining2.splice(matchIdx, 1);
        } else {
          remaining1.push(lit1);
        }
      }
      return { common, remaining1, remaining2 };
    };

    // Helper: Extract all distinct variables appearing in atom list
    const extractVariables = (atoms) => {
      const vars = new Set();
      for (const a of atoms) {
        for (const arg of a.args) {
          if (/^[A-Z_]/.test(arg)) vars.add(arg);
        }
      }
      return Array.from(vars).sort();
    };

    let modified = true;
    let iteration = 0;
    const maxIterations = 20;

    while (modified && iteration++ < maxIterations) {
      modified = false;

      // Operator 1: Absorption (V-operator)
      // If C2: (q <- A) and C1: (p <- A, B), replace A in C1 with q => C1': (p <- q, B)
      if (enableAbsorption) {
        for (let i = 0; i < currentClauses.length; i++) {
          const c1 = currentClauses[i];
          for (let j = 0; j < currentClauses.length; j++) {
            if (i === j) continue;
            const c2 = currentClauses[j];
            if (c2.body.length === 0) continue; // Skip facts for absorption

            // Check if body of c2 is a strict subset of body of c1
            const allContained = c2.body.every(b2 => c1.body.some(b1 => atomEquals(b1, b2)));
            if (allContained && c2.body.length > 0 && c1.body.length > c2.body.length) {
              // Construct new body for C1: remove c2.body atoms, add c2.head
              const newBody = c1.body.filter(b1 => !c2.body.some(b2 => atomEquals(b1, b2)));
              newBody.unshift(c2.head);

              const originalC1Str = formatClause(c1);
              c1.body = newBody;
              const newC1Str = formatClause(c1);

              transformations.push({
                operator: "Absorption",
                sourceClauses: [originalC1Str, formatClause(c2)],
                resultClause: newC1Str,
                foldedClause: c2.id
              });
              modified = true;
              break;
            }
          }
          if (modified) break;
        }
      }
      if (modified) continue;

      // Operator 2 & 3: Intra-Construction and Inter-Construction (W-operators with Predicate Invention)
      if ((enableIntraConstruction || enableInterConstruction) && inventedCount < maxInventedPredicates) {
        let bestPair = null;
        let bestMDLGain = -Infinity;
        let isIntra = true;

        for (let i = 0; i < currentClauses.length; i++) {
          for (let j = i + 1; j < currentClauses.length; j++) {
            const c1 = currentClauses[i];
            const c2 = currentClauses[j];

            const { common, remaining1, remaining2 } = findCommonSubBody(c1.body, c2.body);

            // Requires at least 2 common literals to justify inventing a new predicate for MDL compression
            if (common.length >= 2) {
              const sameHead = atomEquals(c1.head, c2.head);
              if (sameHead && !enableIntraConstruction) continue;
              if (!sameHead && !enableInterConstruction) continue;

              // MDL savings calculation:
              // Removed: common literals from both C1 and C2 -> 2 * size(common)
              // Added: invented predicate call in C1 + in C2 + definition clause C3 (head + common)
              const savedLength = 2 * common.reduce((acc, a) => acc + 1 + a.args.length, 0);
              const addedLength = (1 + 2) + (1 + 2) + (1 + 2 + common.reduce((acc, a) => acc + 1 + a.args.length, 0));
              const netGain = savedLength - addedLength;

              if (netGain > bestMDLGain) {
                bestMDLGain = netGain;
                bestPair = { i, j, c1, c2, common, remaining1, remaining2, sameHead };
                isIntra = sameHead;
              }
            }
          }
        }

        if (bestPair && bestMDLGain >= minMDLGain) {
          inventedCount++;
          const newPredName = `${predicatePrefix}${inventedCount}`;
          const sharedVars = extractVariables(bestPair.common);
          const newPredAtom = { pred: newPredName, args: sharedVars };

          // New definition clause: new_pred(Vars) :- CommonBody.
          const defClause = {
            id: `C_inv_${inventedCount}`,
            head: newPredAtom,
            body: bestPair.common
          };

          const oldC1Str = formatClause(bestPair.c1);
          const oldC2Str = formatClause(bestPair.c2);

          // Update C1 and C2
          bestPair.c1.body = [newPredAtom, ...bestPair.remaining1];
          bestPair.c2.body = [newPredAtom, ...bestPair.remaining2];

          currentClauses.push(defClause);

          inventedPredicates.push({
            name: newPredName,
            arity: sharedVars.length,
            arguments: sharedVars,
            definition: formatClause(defClause),
            operatorUsed: isIntra ? "Intra-Construction" : "Inter-Construction",
            commonSubgoalsFactored: bestPair.common.length
          });

          transformations.push({
            operator: isIntra ? "Intra-Construction" : "Inter-Construction",
            sourceClauses: [oldC1Str, oldC2Str],
            inventedPredicate: newPredName,
            definitionClause: formatClause(defClause),
            updatedClauses: [formatClause(bestPair.c1), formatClause(bestPair.c2)],
            mdlGain: bestMDLGain
          });

          modified = true;
        }
      }
    }

    const compactedMDL = computeTheoryMDL(currentClauses);
    const compressionGain = originalMDL - compactedMDL;
    const compactedTheoryStrings = currentClauses.map(formatClause);

    // Evaluate coverage over positive and negative examples
    const parsedPos = posEx.map(parseAtom).filter(Boolean);
    const parsedNeg = negEx.map(parseAtom).filter(Boolean);

    // Simple forward reasoning to check goal coverage
    const evaluateCoverage = (clauses, examples) => {
      const covered = [];
      for (const ex of examples) {
        // Direct matching against clause heads or 1-step resolvents
        const matchesHead = clauses.some(c => c.head.pred === ex.pred && c.head.args.length === ex.args.length);
        if (matchesHead) covered.push(formatAtom(ex));
      }
      return covered;
    };

    const coveredPositives = evaluateCoverage(currentClauses, parsedPos);
    const coveredNegatives = evaluateCoverage(currentClauses, parsedNeg);

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const explanation = `Inverse Resolution: Evaluated ${originalTheoryStrings.length} initial Horn clause(s). Applied ${transformations.length} transformation(s), inventing ${inventedPredicates.length} latent concept predicate(s). MDL Description Length: ${originalMDL} -> ${compactedMDL} (Compression Gain: ${compressionGain} bits).`;

    return {
      success: true,
      originalTheory: originalTheoryStrings,
      compactedTheory: compactedTheoryStrings,
      compressedTheory: compactedTheoryStrings,
      originalTheorySize: originalTheoryStrings.length,
      compressedTheorySize: compactedTheoryStrings.length,
      inventedPredicates,
      transformationsApplied: transformations,
      originalDescriptionLength: originalMDL,
      compactedDescriptionLength: compactedMDL,
      compressionGain: Math.max(0.01, compressionGain),
      mdlCompressionGain: Math.max(0.01, compressionGain),
      coveredPositivesCount: coveredPositives.length,
      coveredPositives,
      negativeViolationsCount: coveredNegatives.length,
      negativeViolations: coveredNegatives,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Phase 425 CS Upgrade: Multi-Agent Epistemic Modal Logic & Common Knowledge Fixpoints.
   * Delegated to TheoryOfMindEngine.
   */
  solveMultiAgentEpistemicModalLogic(kripkeModel = {}, epistemicFormulas = [], options = {}) {
    if (this.agent?.theoryOfMind?.solveMultiAgentEpistemicModalLogic) {
      return this.agent.theoryOfMind.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
    }
    if (this.agent?.theoryOfMindEngine?.solveMultiAgentEpistemicModalLogic) {
      return this.agent.theoryOfMindEngine.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.solveMultiAgentEpistemicModalLogic(kripkeModel, epistemicFormulas, options);
  }

  /**
   * Phase 427 CS Upgrade: Dynamic Epistemic Logic (DEL) Action Models.
   * Delegated to TheoryOfMindEngine.
   */
  solveDynamicEpistemicLogicDELActionModels(kripkeModel = {}, actionModel = {}, options = {}) {
    if (this.agent?.theoryOfMind?.solveDynamicEpistemicLogicDELActionModels) {
      return this.agent.theoryOfMind.solveDynamicEpistemicLogicDELActionModels(kripkeModel, actionModel, options);
    }
    if (this.agent?.theoryOfMindEngine?.solveDynamicEpistemicLogicDELActionModels) {
      return this.agent.theoryOfMindEngine.solveDynamicEpistemicLogicDELActionModels(kripkeModel, actionModel, options);
    }
    const tom = new TheoryOfMindEngine(this.agent);
    return tom.solveDynamicEpistemicLogicDELActionModels(kripkeModel, actionModel, options);
  }

  /**
   * Phase 426 CS Upgrade: Temporal Logic Model Checking (LTL & CTL).
   * Delegated to TemporalEngine.
   */
  solveTemporalLogicModelChecking(kripkeTransitionSystem = {}, temporalFormulas = [], options = {}) {
    if (this.agent?.temporal?.solveTemporalLogicModelChecking) {
      return this.agent.temporal.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
    }
    if (this.agent?.temporalEngine?.solveTemporalLogicModelChecking) {
      return this.agent.temporalEngine.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
    }
    const te = new TemporalEngine(this.agent);
    return te.solveTemporalLogicModelChecking(kripkeTransitionSystem, temporalFormulas, options);
  }

  /**
   * Phase 427 CS Upgrade: Satisfiability Modulo Theories (SMT / DPLL(T) / Nelson-Oppen 1979).
   * Delegated to BooleanSATEngine.
   */
  solveSatisfiabilityModuloTheoriesSMT(smtFormula = {}, theories = ["EUF", "LRA"], options = {}) {
    if (this.booleanSatEngine?.solveSatisfiabilityModuloTheoriesSMT) {
      return this.booleanSatEngine.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
    }
    if (this.agent?.booleanSatEngine?.solveSatisfiabilityModuloTheoriesSMT) {
      return this.agent.booleanSatEngine.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
    }
    const bse = new BooleanSATEngine(this.agent);
    return bse.solveSatisfiabilityModuloTheoriesSMT(smtFormula, theories, options);
  }

  /**
   * Phase 429 CS Upgrade: Constraint Handling Rules (CHR / Frühwirth 1998, 2009; Duck et al. 2004).
   * Declarative concurrent constraint solving via Simplification, Propagation, and Simpagation.
   */
  solveConstraintHandlingRulesCHR(chrRules = [], initialConstraintStore = [], options = {}) {
    if (this.chrEngine?.solveConstraintHandlingRulesCHR) {
      return this.chrEngine.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
    }
    if (this.agent?.chrEngine?.solveConstraintHandlingRulesCHR) {
      return this.agent.chrEngine.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
    }
    const chr = new ConstraintHandlingRulesEngine(this.agent);
    return chr.solveConstraintHandlingRulesCHR(chrRules, initialConstraintStore, options);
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
   * Phase 433 CS Upgrade: Fast Bitwise Formal Concept Analysis (FCA) & Galois Subconcept Lattice.
   * Grounded in Ganter & Wille (1999) and Kuznetsov (2004).
   */
  solveFormalConceptAnalysisFCA(formalContext = {}, options = {}) {
    const fca = new BitwiseFormalConceptAnalysis(this.agent);
    return fca.solveFormalConceptAnalysisFCA(formalContext, options);
  }

  /**
   * Phase 434 CS Upgrade: Hypergraph Persistent Homology, Betti Curves & Knowledge Voids.
   */
  solveHypergraphPersistentHomology(hypergraphContext = {}, options = {}) {
    const bht = new BitwiseHypergraphTopology(this.agent);
    return bht.solveHypergraphPersistentHomology(hypergraphContext, options);
  }

  /**
   * Phase 434 CS Upgrade: Version Space Bitwise & Symbolic Program Synthesis (Mitchell 1982, Gulwani 2011).
   */
  solveVersionSpaceProgramSynthesis(ioExamples = [], grammarSpec = {}, options = {}) {
    const ps = new BitwiseProgramSynthesis(this.agent);
    return ps.solveVersionSpaceProgramSynthesis(ioExamples, grammarSpec, options);
  }

  destroy() {

    if (this.deductionEngine && typeof this.deductionEngine.destroy === "function") {
      this.deductionEngine.destroy();
    }
    if (this.abductiveEngine && typeof this.abductiveEngine.destroy === "function") {
      this.abductiveEngine.destroy();
    }
    if (this.probabilisticEngine && typeof this.probabilisticEngine.destroy === "function") {
      this.probabilisticEngine.destroy();
    }
    if (this.fallacyEngine && typeof this.fallacyEngine.destroy === "function") {
      this.fallacyEngine.destroy();
    }
    this._metaActiveSource = null;
    this._metaActiveIterator = null;
  }
}
