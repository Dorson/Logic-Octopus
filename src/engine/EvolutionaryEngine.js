import { Bitwise, RNG, Sys } from "../core/utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { BitIntel } from "../BitIntel.js";
import { BitwiseSelfOptimizer } from "./BitwiseSelfOptimizer.js";
import { ProbabilisticEngine } from "./ProbabilisticEngine.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

/**
 * Evolutionary Engine (MAP-Elites Quality-Diversity Genetic Algorithm)
 * Evolves diverse, high-performing semantic states (SDRs) by maintaining a Multi-dimensional Archive
 * of Phenotypic Elites (MAP-Elites) across a 2D behavioral niche grid:
 * - Dimension 1: Bit Sparsity / Density (0.05 to 0.45)
 * - Dimension 2: Bitwise Structural Shannon Entropy (0.1 to 0.9)
 * Prevents premature convergence to local extrema and discovers novel creative concepts.
 */
export class EvolutionaryEngine {
  constructor(agent) {
    this.agent = agent;
    this.populationSize = 64;
    this.generations = 12;
    // Adaptive parameters will be calculated based on cognitive load and graph size
    this.mutationRate = 0.05; 
    this.gridSize = 5; 
  }

  /**
   * Computes the 2D phenotypic behavioral descriptor for an SDR:
   * (sparsityBin, entropyBin) in range [0, gridSize - 1].
   */
  _computeDescriptor(sdr, currentGridSize) {
    if (!sdr || !sdr.b) return { sBin: 0, eBin: 0, sparsity: 0, entropy: 0 };
    const pop = sdr.popcount();
    const sparsity = pop / 256.0;
    const entropy = sdr.entropy ? sdr.entropy() : 0.5;

    // Discretize into grid bins using dynamic currentGridSize
    const sBin = Math.max(0, Math.min(currentGridSize - 1, Math.floor((sparsity - 0.05) / 0.40 * currentGridSize)));
    const eBin = Math.max(0, Math.min(currentGridSize - 1, Math.floor((entropy - 0.10) / 0.80 * currentGridSize)));

    return { sBin, eBin, sparsity, entropy };
  }

  /**
   * Evolves a population of SDRs to discover diverse novel concepts across the MAP-Elites grid.
   */
  async evolveNovelConcepts() {
    if (!this.agent.graph || this.agent.graph.nodes.size < 10) return;

    // Adaptive Data-Driven Parameter Optimization
    // Scale the MAP-Elites niche resolution based on available knowledge volume
    const nodeCount = this.agent.graph.nodes.size;
    let adaptiveGridSize = 5;
    if (nodeCount > 500) adaptiveGridSize = 8;
    else if (nodeCount > 200) adaptiveGridSize = 6;
    
    // Scale mutation rate based on semantic density
    const baseMutationRate = (this.agent.stress || 0.5) < 0.4 ? 0.03 : 0.08;

    // 1. Initialize MAP-Elites Grid (adaptiveGridSize x adaptiveGridSize)
    const archive = Array.from({ length: adaptiveGridSize }, () => new Array(adaptiveGridSize).fill(null));

    // Seed sample nodes from the knowledge graph
    const sampleNodes = [];
    const seenNodeIds = new Set();

    if (this.agent.graph.activeNodeSet && this.agent.graph.activeNodeSet.size > 0) {
      for (const id of this.agent.graph.activeNodeSet) {
        const n = this.agent.graph.nodes.get(id);
        if (n && n.sdr && !seenNodeIds.has(n.id)) {
          sampleNodes.push(n);
          seenNodeIds.add(n.id);
        }
        if (sampleNodes.length >= 100) break;
      }
    }
    if (sampleNodes.length < 10 && this.agent.graph.nodeIds) {
      const ids = this.agent.graph.nodeIds;
      const allValid = [];
      for (let i = 0; i < ids.length; i++) {
         const n = this.agent.graph.nodes.get(ids[i]);
         if (n && n.sdr && !seenNodeIds.has(n.id)) {
           allValid.push(n);
         }
      }
      const topSample = Sys.findTopK(allValid, 100, n => (n.act || 0) + RNG.next() * 0.5);
      for (const n of topSample) {
        sampleNodes.push(n);
        seenNodeIds.add(n.id);
      }
    }
    sampleNodes.sort((a, b) => (b.blf || 0) - (a.blf || 0));

    // 2. Define the Fitness Context (The current focal thought or unresolved goal)
    let contextSDR = null;
    let isAllocatedContext = false;
    if (this.agent.goals && this.agent.goals.activeGoals.length > 0) {
        const goal = this.agent.goals.activeGoals[0];
        const actionSDR = this.agent.reasoning?.forwardModel?.encodeAction(goal.type, goal.target);
        if (actionSDR) {
          contextSDR = actionSDR;
          isAllocatedContext = true;
        } else if (sampleNodes.length > 0) {
          contextSDR = sampleNodes[0].sdr;
        }
    } else if (sampleNodes.length > 0) {
        contextSDR = sampleNodes[0].sdr;
    }

    if (!contextSDR) return;

    // Helper to evaluate fitness of an SDR
    const evaluateFitness = (sdr) => {
      const resonance = sdr.hybridSimilarity(contextSDR);
      const ones = Bitwise.popcount(sdr.b);
      const sparsityTarget = 0.15 * 256; // ~38 bits
      const sparsityPenalty = Math.abs(ones - sparsityTarget) / sparsityTarget;
      return resonance - (sparsityPenalty * 0.4);
    };

    // Populate initial MAP-Elites archive from seeds
    for (const node of sampleNodes) {
      const sdr = node.sdr.clone();
      const fitness = evaluateFitness(sdr);
      const desc = this._computeDescriptor(sdr, adaptiveGridSize);

      if (!archive[desc.sBin][desc.eBin] || fitness > archive[desc.sBin][desc.eBin].fitness) {
        if (archive[desc.sBin][desc.eBin]) SDR.release(archive[desc.sBin][desc.eBin].sdr);
        archive[desc.sBin][desc.eBin] = { sdr, fitness, desc };
      } else {
        SDR.release(sdr);
      }
    }

    // 3. MAP-Elites Evolutionary Iterations
    let adaptiveMutation = baseMutationRate;

    for (let g = 0; g < this.generations; g++) {
      // Gather all occupied elite cells
      const occupiedElites = [];
      for (let s = 0; s < adaptiveGridSize; s++) {
        for (let e = 0; e < adaptiveGridSize; e++) {
          if (archive[s][e]) occupiedElites.push(archive[s][e]);
        }
      }

      if (occupiedElites.length === 0) break;

      // Adjust adaptive mutation based on grid occupancy diversity
      const coverage = occupiedElites.length / (adaptiveGridSize * adaptiveGridSize);
      if (coverage < 0.3) {
        adaptiveMutation = Math.min(0.20, adaptiveMutation * 1.3); // High mutation to discover new niches
      } else {
        adaptiveMutation = Math.max(0.02, adaptiveMutation * 0.9); // Exploit filled niches
      }

      // Generate offspring by sampling parents from diverse niches
      const offspringBatch = [];
      for (let i = 0; i < this.populationSize; i++) {
        const parentA = occupiedElites[Math.floor(RNG.next() * occupiedElites.length)].sdr;
        const parentB = occupiedElites[Math.floor(RNG.next() * occupiedElites.length)].sdr;

        const child = SDR.acquire();
        Bitwise.bitwiseCrossover(parentA.b, parentB.b, child.b);
        Bitwise.bitwiseMutation(child.b, adaptiveMutation, child.b);
        child.sparsify(30);

        offspringBatch.push(child);
      }

      // Place offspring into MAP-Elites niches
      for (const child of offspringBatch) {
        const fitness = evaluateFitness(child);
        const desc = this._computeDescriptor(child, adaptiveGridSize);

        const currentElite = archive[desc.sBin][desc.eBin];
        if (!currentElite || fitness > currentElite.fitness) {
          if (currentElite) SDR.release(currentElite.sdr);
          archive[desc.sBin][desc.eBin] = { sdr: child, fitness, desc };
        } else {
          SDR.release(child);
        }
      }
    }

    // 4. Ingest the top elite concepts across different niches into the semantic graph
    const allFinalElites = [];
    for (let s = 0; s < adaptiveGridSize; s++) {
      for (let e = 0; e < adaptiveGridSize; e++) {
        if (archive[s][e]) allFinalElites.push(archive[s][e]);
      }
    }

    allFinalElites.sort((a, b) => b.fitness - a.fitness);

    // Take top 2 elite concepts from distinct niches
    const topElites = allFinalElites.slice(0, 2);

    for (const elite of topElites) {
      if (elite.fitness > 0.35) {
        const novelId = Sys.hash("EVOLVED_MAP_" + Date.now() + "_" + RNG.next());
        
        let label = "Evolved Concept";
        const nearestIds = [];
        if (BitIntel && BitIntel.lsh) {
          const cands = BitIntel.lsh.query(elite.sdr, 3);
          const candidateLabels = [];
          for (const cId of cands) {
            const node = this.agent.graph.nodes.get(cId);
            if (node && node.lbl && Sys.isValidConceptNode(node)) {
              candidateLabels.push(Sys.getDisplayLabel(node));
              nearestIds.push(node.id);
            }
          }
          if (candidateLabels.length >= 2) {
            label = `Synthesis(${candidateLabels[0]} ~ ${candidateLabels[1]})`;
          } else if (candidateLabels.length === 1) {
            label = `Variant(${candidateLabels[0]})`;
          } else {
            label = `Evolved Concept (${novelId})`;
          }
        }
        if (!label) {
          label = `Evolved Concept (${novelId})`;
        }

        const newNode = {
            id: novelId,
            lbl: label,
            sdr: elite.sdr.clone(),
            act: 1.0,
            blf: 0.65,
            isAbstract: true
        };
        this.agent.graph.setNode(novelId, newNode);

        for (const nId of nearestIds) {
          const neighbor = this.agent.graph.nodes.get(nId);
          if (neighbor) {
            this.agent.graph.addNeighbor(newNode, neighbor.id, neighbor.lbl, "evolved_from");
          }
        }

        if (BitIntel && BitIntel.lsh) {
          BitIntel.lsh.insert(novelId, elite.sdr);
        }
        if (BitIntel.art) {
          BitIntel.art.process(elite.sdr);
        }

        bus.emit("SYS_LOG", {
            type: "META",
            msg: `MAP-Elites Evolution: Synthesized [${label}] (Niche: [${elite.desc.sBin},${elite.desc.eBin}], Fitness: ${elite.fitness.toFixed(2)}).`
        });
      }
    }

    // Cleanup archive SDRs
    for (let s = 0; s < adaptiveGridSize; s++) {
      for (let e = 0; e < adaptiveGridSize; e++) {
        if (archive[s][e]) {
          SDR.release(archive[s][e].sdr);
        }
      }
    }

    if (isAllocatedContext && contextSDR) SDR.release(contextSDR);
  }

  /**
   * Fast Non-Dominated Sorting Genetic Algorithm II (NSGA-II) (Deb et al. 2002 / IEEE TEVC):
   * Evolves a population of hyperdimensional SDR concepts across multiple conflicting epistemic objectives:
   * 1. f_1: Semantic Novelty / Orthogonality to existing knowledge base
   * 2. f_2: Structural Coherence / Optimal bit sparsity
   * 3. f_3: Goal / Context Relevance
   * Computes Pareto-optimal ranking fronts and crowding distance metric.
   * @param {Array<SDR>} seedSDRs Initial seed population
   * @param {SDR} contextGoalSDR Target cognitive goal context
   * @param {Object} [options] { populationSize: number, generations: number, mutationRate: number }
   * @returns {{ paretoFront: Array<{ sdr: SDR, rank: number, crowdingDistance: number, objectives: { novelty: number, coherence: number, relevance: number } }>, totalFronts: number, bestTradeoff: Object }}
   */
  evolveParetoFrontNSGA2(seedSDRs = [], contextGoalSDR = null, options = {}) {
    const popSize = options.populationSize || 20;
    const generations = options.generations || 4;
    const mutRate = options.mutationRate || 0.05;

    // 1. Initialize population
    let population = [];
    if (Array.isArray(seedSDRs) && seedSDRs.length > 0) {
      for (const s of seedSDRs) {
        if (population.length < popSize) {
          population.push({ sdr: SDR.from(s) });
        }
      }
    }

    while (population.length < popSize) {
      const s = SDR.acquire();
      for (let w = 0; w < 8; w++) s.b[w] = (RNG.next() * 0xFFFFFFFF) >>> 0;
      s.sparsify(32);
      population.push({ sdr: s });
    }

    // Objective evaluation helper
    const evaluateObjectives = (ind) => {
      const sdr = ind.sdr;
      const pop = sdr.popcount();

      // f_1: Coherence (target sparsity ~32/256 = 0.125)
      const sparsityDev = Math.abs(pop - 32) / 32.0;
      const coherence = Math.max(0, 1.0 - sparsityDev);

      // f_2: Goal Relevance
      let relevance = 0.5;
      if (contextGoalSDR) {
        relevance = sdr.hybridSimilarity(contextGoalSDR);
      }

      // f_3: Novelty / Distance
      const entropy = sdr.entropy ? sdr.entropy() : 0.5;
      const novelty = Math.max(0, Math.min(1.0, entropy));

      return { novelty, coherence, relevance };
    };

    // Fast non-dominated sorting
    const fastNonDominatedSort = (pop) => {
      for (const p of pop) {
        p.objectives = evaluateObjectives(p);
        p.dominatedSet = [];
        p.dominationCount = 0;
      }

      const fronts = [[]];

      for (let i = 0; i < pop.length; i++) {
        const p = pop[i];
        for (let j = 0; j < pop.length; j++) {
          if (i === j) continue;
          const q = pop[j];

          const pDominatesQ = (
            p.objectives.novelty >= q.objectives.novelty &&
            p.objectives.coherence >= q.objectives.coherence &&
            p.objectives.relevance >= q.objectives.relevance &&
            (p.objectives.novelty > q.objectives.novelty ||
             p.objectives.coherence > q.objectives.coherence ||
             p.objectives.relevance > q.objectives.relevance)
          );

          const qDominatesP = (
            q.objectives.novelty >= p.objectives.novelty &&
            q.objectives.coherence >= p.objectives.coherence &&
            q.objectives.relevance >= p.objectives.relevance &&
            (q.objectives.novelty > p.objectives.novelty ||
             q.objectives.coherence > p.objectives.coherence ||
             q.objectives.relevance > p.objectives.relevance)
          );

          if (pDominatesQ) {
            p.dominatedSet.push(q);
          } else if (qDominatesP) {
            p.dominationCount++;
          }
        }

        if (p.dominationCount === 0) {
          p.rank = 1;
          fronts[0].push(p);
        }
      }

      let currentFrontIdx = 0;
      while (fronts[currentFrontIdx] && fronts[currentFrontIdx].length > 0) {
        const nextFront = [];
        for (const p of fronts[currentFrontIdx]) {
          for (const q of p.dominatedSet) {
            q.dominationCount--;
            if (q.dominationCount === 0) {
              q.rank = currentFrontIdx + 2;
              nextFront.push(q);
            }
          }
        }
        currentFrontIdx++;
        if (nextFront.length > 0) fronts.push(nextFront);
      }

      return fronts;
    };

    // Crowding distance assignment
    const assignCrowdingDistance = (front) => {
      const l = front.length;
      if (l === 0) return;
      for (const p of front) p.crowdingDistance = 0;

      const objKeys = ["novelty", "coherence", "relevance"];
      for (const obj of objKeys) {
        front.sort((a, b) => a.objectives[obj] - b.objectives[obj]);
        front[0].crowdingDistance = Infinity;
        front[l - 1].crowdingDistance = Infinity;

        const objMin = front[0].objectives[obj];
        const objMax = front[l - 1].objectives[obj];
        const denom = objMax - objMin;

        if (denom > 1e-6) {
          for (let i = 1; i < l - 1; i++) {
            if (front[i].crowdingDistance !== Infinity) {
              front[i].crowdingDistance += (front[i + 1].objectives[obj] - front[i - 1].objectives[obj]) / denom;
            }
          }
        }
      }
    };

    // Evolution Generations
    for (let gen = 0; gen < generations; gen++) {
      const fronts = fastNonDominatedSort(population);
      for (const f of fronts) assignCrowdingDistance(f);

      // Binary tournament selection & offspring generation
      const offspring = [];
      while (offspring.length < popSize) {
        const p1 = population[Math.floor(RNG.next() * population.length)];
        const p2 = population[Math.floor(RNG.next() * population.length)];

        // Recombination (Bitwise crossover)
        const childSDR = SDR.acquire();
        const mask = (RNG.next() * 0xFFFFFFFF) >>> 0;
        for (let w = 0; w < 8; w++) {
          childSDR.b[w] = ((p1.sdr.b[w] & mask) | (p2.sdr.b[w] & ~mask)) >>> 0;
        }

        // Mutation
        for (let w = 0; w < 8; w++) {
          if (RNG.next() < mutRate) {
            childSDR.b[w] ^= (1 << Math.floor(RNG.next() * 32)) >>> 0;
          }
        }
        childSDR.sparsify(32);
        offspring.push({ sdr: childSDR });
      }

      // Combine parents + offspring (size 2N)
      const combined = [...population, ...offspring];
      const combinedFronts = fastNonDominatedSort(combined);

      // Select top N individuals
      const newPop = [];
      for (const front of combinedFronts) {
        assignCrowdingDistance(front);
        if (newPop.length + front.length <= popSize) {
          for (const ind of front) newPop.push(ind);
        } else {
          // Sort by crowding distance in descending order
          front.sort((a, b) => b.crowdingDistance - a.crowdingDistance);
          const needed = popSize - newPop.length;
          for (let i = 0; i < needed; i++) newPop.push(front[i]);
          break;
        }
      }

      // Release unselected SDRs
      const keptSet = new Set(newPop.map(p => p.sdr));
      for (const ind of combined) {
        if (!keptSet.has(ind.sdr)) {
          SDR.release(ind.sdr);
        }
      }
      population = newPop;
    }

    // Final sorting
    const finalFronts = fastNonDominatedSort(population);
    for (const f of finalFronts) assignCrowdingDistance(f);

    const paretoFront = (finalFronts[0] || []).map(ind => ({
      sdr: ind.sdr,
      rank: ind.rank || 1,
      crowdingDistance: ind.crowdingDistance || 0,
      objectives: ind.objectives
    }));

    // Find best balanced trade-off point in Pareto front
    let bestTradeoff = paretoFront[0] || null;
    let maxCompositeScore = -Infinity;

    for (const ind of paretoFront) {
      const composite = (ind.objectives.novelty + ind.objectives.coherence + ind.objectives.relevance) / 3.0;
      if (composite > maxCompositeScore) {
        maxCompositeScore = composite;
        bestTradeoff = ind;
      }
    }

    const paretoSentence = bestTradeoff
      ? `NSGA-II Pareto Optimization: Evolved ${paretoFront.length} non-dominated concepts across ${finalFronts.length} fronts. Best trade-off achieves Novelty: ${(bestTradeoff.objectives.novelty * 100).toFixed(1)}%, Coherence: ${(bestTradeoff.objectives.coherence * 100).toFixed(1)}%, Relevance: ${(bestTradeoff.objectives.relevance * 100).toFixed(1)}%.`
      : `NSGA-II Pareto Optimization: No non-dominated solutions evolved.`;

    if (this.agent?.graph && bestTradeoff) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        paretoSentence,
        this.agent.graph,
        { blf: 0.9, nsga2Pareto: true }
      );
    }
    ThoughtLogger.appendScratchpad(paretoSentence).catch(() => {});

    return {
      paretoFront,
      totalFronts: finalFronts.length,
      bestTradeoff,
      paretoSentence
    };
  }

  /**
   * Lexicase Selection (Specter et al. 2012 / Helmuth et al. 2014):
   * Parent selection method for evolutionary algorithms that does not aggregate fitness across test cases.
   * Instead, it randomly shuffles test cases and sequentially filters the population until one individual remains.
   * Highly effective at preserving behavioral diversity and specialized hyperdimensional SDR concepts.
   * @param {Array<SDR>} population Array of candidate SDRs
   * @param {Array<Function>} testCases Array of scoring functions: (sdr) => number
   * @param {Object} [options] { populationSize: number, generations: number, mutationRate: number }
   * @returns {{ eliteSDR: SDR, generationHistory: Array<Object> }}
   */
  evolveLexicaseSelection(seedSDRs = [], testCases = [], options = {}) {
    if (!Array.isArray(testCases) || testCases.length === 0) {
      return { eliteSDR: null, generationHistory: [] };
    }

    const popSize = options.populationSize || 20;
    const generations = options.generations || 5;
    const mutRate = options.mutationRate || 0.05;
    const history = [];

    // 1. Initialize population
    let population = [];
    if (Array.isArray(seedSDRs) && seedSDRs.length > 0) {
      for (const s of seedSDRs) {
        if (population.length < popSize) {
          population.push({ sdr: SDR.from(s) });
        }
      }
    }

    while (population.length < popSize) {
      const s = SDR.acquire();
      for (let w = 0; w < 8; w++) s.b[w] = (RNG.next() * 0xFFFFFFFF) >>> 0;
      s.sparsify(32);
      population.push({ sdr: s });
    }

    // Lexicase Selection Helper
    const selectParentLexicase = (currentPop) => {
      let candidates = [...currentPop];
      let cases = [...testCases];

      // Shuffle test cases (Fisher-Yates)
      for (let i = cases.length - 1; i > 0; i--) {
        const j = Math.floor(RNG.next() * (i + 1));
        [cases[i], cases[j]] = [cases[j], cases[i]];
      }

      for (const tc of cases) {
        if (candidates.length <= 1) break;
        
        let maxScore = -Infinity;
        for (const ind of candidates) {
          ind._tempScore = tc(ind.sdr);
          if (ind._tempScore > maxScore) maxScore = ind._tempScore;
        }

        // Keep only candidates that match the exact max score for this case
        // (Epsilon-lexicase could use a margin, but standard lexicase is strict)
        candidates = candidates.filter(ind => ind._tempScore >= maxScore - 1e-6);
      }

      // If multiple candidates tie all shuffled cases, pick randomly
      return candidates[Math.floor(RNG.next() * candidates.length)];
    };

    let bestOverall = null;

    for (let gen = 0; gen < generations; gen++) {
      const offspring = [];
      let maxPopSum = 0;
      let generationBest = null;

      while (offspring.length < popSize) {
        const p1 = selectParentLexicase(population);
        const p2 = selectParentLexicase(population);

        // Bitwise Recombination (Uniform Crossover)
        const childSDR = SDR.acquire();
        const mask = (RNG.next() * 0xFFFFFFFF) >>> 0;
        for (let w = 0; w < 8; w++) {
          childSDR.b[w] = ((p1.sdr.b[w] & mask) | (p2.sdr.b[w] & ~mask)) >>> 0;
        }

        // Bitwise Mutation
        for (let w = 0; w < 8; w++) {
          if (RNG.next() < mutRate) {
            childSDR.b[w] ^= (1 << Math.floor(RNG.next() * 32)) >>> 0;
          }
        }
        childSDR.sparsify(32);
        offspring.push({ sdr: childSDR });

        // Evaluate aggregate score for tracking
        let childSum = 0;
        for (const tc of testCases) {
          childSum += tc(childSDR);
        }
        if (childSum > maxPopSum) {
          maxPopSum = childSum;
          generationBest = childSDR;
        }
      }

      history.push({ generation: gen, maxAggregateScore: maxPopSum });
      if (!bestOverall || maxPopSum > bestOverall.score) {
        if (bestOverall) SDR.release(bestOverall.sdr);
        bestOverall = { sdr: SDR.from(generationBest), score: maxPopSum };
      }

      // Replace population completely
      for (const p of population) {
        SDR.release(p.sdr);
      }
      population = offspring;
    }

    // Cleanup final population
    for (const p of population) {
      SDR.release(p.sdr);
    }

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const lexicaseSentence = bestOverall
      ? `Lexicase Selection: Evolved specialized concept individual across ${testCases.length} test case objectives (Best Aggregate Score: ${bestOverall.score.toFixed(2)}).`
      : `Lexicase Selection: Completed selection across ${testCases.length} test cases.`;
    if (graphInstance && bestOverall) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        lexicaseSentence,
        graphInstance,
        { blf: 0.90, lexicaseSelection: true }
      );
    }
    ThoughtLogger.appendScratchpad(lexicaseSentence).catch(() => {});

    return { eliteSDR: bestOverall ? bestOverall.sdr : null, generationHistory: history, lexicaseSentence };
  }

  /**
   * Phase 420 CS Upgrade: Gaussian Process Bayesian Optimization (GP-BO).
   * Sample-efficient black-box optimization for evolutionary meta-parameters and search spaces.
   * Delegated to BitwiseSelfOptimizer.
   */
  solveBayesianOptimization(searchDomain = {}, objectiveEvaluatorOrHistory = null, options = {}) {
    if (this.agent?.optimizer?.solveBayesianOptimization) {
      return this.agent.optimizer.solveBayesianOptimization(searchDomain, objectiveEvaluatorOrHistory, options);
    }
    const opt = new BitwiseSelfOptimizer(this.agent);
    return opt.solveBayesianOptimization(searchDomain, objectiveEvaluatorOrHistory, options);
  }

  /**
   * Phase 424 CS Upgrade: Tree-structured Parzen Estimators (TPE) for Bayesian Optimization.
   * Delegated to ProbabilisticEngine.
   */
  solveTreeStructuredParzenEstimatorTPE(parameterSpace = {}, evaluationHistory = [], objectiveFunction = null, options = {}) {
    if (this.agent?.probabilistic?.solveTreeStructuredParzenEstimatorTPE) {
      return this.agent.probabilistic.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
    }
    if (this.agent?.probabilisticEngine?.solveTreeStructuredParzenEstimatorTPE) {
      return this.agent.probabilisticEngine.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
    }
    const pe = new ProbabilisticEngine(this.agent);
    return pe.solveTreeStructuredParzenEstimatorTPE(parameterSpace, evaluationHistory, objectiveFunction, options);
  }

  /**
   * Phase 425 CS Upgrade: Covariance Matrix Adaptation Evolution Strategy (CMA-ES / Hansen & Ostermeier 2001, Hansen 2006, 2016).
   * State-of-the-art continuous black-box optimization utilizing weighted recombination (\mu/\mu_w),
   * Cumulative Step-size Adaptation (CSA path length control p_\sigma), and rank-\mu + rank-1
   * Covariance Matrix Adaptation (p_c, C) with robust spectral matrix decomposition.
   *
   * @param {Function|Array<Object>} objectiveFunctionOrSamples Black-box objective function f(x) or pre-computed samples
   * @param {number} dimension Dimension N of continuous search space
   * @param {Array<number>} [initialMean=null] Starting point m_0 (default: 0 vector)
   * @param {number} [initialSigma=0.5] Initial coordinate step-size \sigma_0
   * @param {Object} [options={}] Configuration { maxGenerations, populationSize, targetFitness, mode: "minimize"|"maximize", bounds: [min, max] }
   * @returns {Object} Optimal parameters x*, best fitness value, convergence history, covariance condition number, and evolution trajectory
   */
  solveCovarianceMatrixAdaptationCMAES(objectiveFunctionOrSamples, dimension, initialMean = null, initialSigma = 0.5, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const N = Number(dimension) || 2;
    const {
      maxGenerations = Math.min(100, Math.max(10, 15 * N)),
      targetFitness = null,
      mode = "minimize",
      bounds = null, // e.g. [-5, 5]
      tolerance = 1e-8
    } = options;

    const isMinimize = mode === "minimize";

    // Standard CMA-ES Strategy Constants (Hansen 2016):
    const lambda = options.populationSize || Math.max(4 + Math.floor(3 * Math.log(N)), 8);
    const mu = Math.floor(lambda / 2);

    // Recombination weights w_i = ln(mu + 0.5) - ln(i)
    let rawWeights = [];
    let sumW = 0;
    for (let i = 1; i <= mu; i++) {
      const w = Math.log(mu + 0.5) - Math.log(i);
      rawWeights.push(w);
      sumW += w;
    }
    const weights = rawWeights.map(w => w / sumW);

    // Variance effective selection mass: mu_eff = (\sum w_i)^2 / \sum w_i^2 = 1 / \sum w_i^2
    let sumSqW = 0;
    for (let i = 0; i < mu; i++) sumSqW += weights[i] * weights[i];
    const muEff = 1.0 / sumSqW;

    // Adaptation constants
    const c_sigma = (muEff + 2) / (N + muEff + 5);
    const d_sigma = 1 + 2 * Math.max(0, Math.sqrt((muEff - 1) / (N + 1)) - 1) + c_sigma;
    const c_c = (4 + muEff / N) / (N + 4 + 2 * muEff / N);
    const c_1 = 2 / (Math.pow(N + 1.3, 2) + muEff);
    const c_mu = Math.min(1 - c_1, 2 * (muEff - 2 + 1 / muEff) / (Math.pow(N + 2, 2) + muEff));
    const chiN = Math.sqrt(N) * (1 - 1 / (4 * N) + 1 / (21 * N * N));

    // Initialize State
    let mean = initialMean ? Float64Array.from(initialMean) : new Float64Array(N).fill(0);
    let sigma = Math.max(1e-4, Number(initialSigma) || 0.5);
    let p_sigma = new Float64Array(N);
    let p_c = new Float64Array(N);

    // Covariance Matrix C = I_N
    let C = Array.from({ length: N }, (v, r) => {
      const row = new Float64Array(N);
      row[r] = 1.0;
      return row;
    });

    // Spectral Eigendecomposition C = B * D^2 * B^T
    let B = Array.from({ length: N }, (v, r) => {
      const row = new Float64Array(N);
      row[r] = 1.0;
      return row;
    });
    let D = new Float64Array(N).fill(1.0); // Diagonal eigenvalues of C^(1/2)

    // Helper: Matrix-Vector multiplication
    const matVec = (M, v) => {
      const out = new Float64Array(N);
      for (let r = 0; r < N; r++) {
        let s = 0;
        for (let c = 0; c < N; c++) s += M[r][c] * v[c];
        out[r] = s;
      }
      return out;
    };

    // Helper: Standard Gaussian RNG Box-Muller
    const randn = () => {
      let u = 0, v = 0;
      while (u === 0) u = Math.random();
      while (v === 0) v = Math.random();
      return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
    };

    // Helper: Approximate Jacobi Eigendecomposition for symmetric C
    const updateEigendecomposition = () => {
      // Initialize B as identity, copy C
      const A = Array.from({ length: N }, (v, r) => Float64Array.from(C[r]));
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) B[r][c] = (r === c ? 1.0 : 0.0);
      }

      for (let sweep = 0; sweep < 25; sweep++) {
        let maxOffDiag = 0;
        for (let i = 0; i < N - 1; i++) {
          for (let j = i + 1; j < N; j++) {
            maxOffDiag = Math.max(maxOffDiag, Math.abs(A[i][j]));
          }
        }
        if (maxOffDiag < 1e-12) break;

        for (let p = 0; p < N - 1; p++) {
          for (let q = p + 1; q < N; q++) {
            const apq = A[p][q];
            if (Math.abs(apq) < 1e-14) continue;

            const app = A[p][p];
            const aqq = A[q][q];
            const theta = (aqq - app) / (2.0 * apq);
            const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(1.0 + theta * theta));
            const c = 1.0 / Math.sqrt(1.0 + t * t);
            const s = t * c;
            const tau = s / (1.0 + c);

            A[p][p] -= t * apq;
            A[q][q] += t * apq;
            A[p][q] = 0;
            A[q][p] = 0;

            for (let r = 0; r < N; r++) {
              if (r !== p && r !== q) {
                const arp = A[r][p];
                const arq = A[r][q];
                A[r][p] -= s * (arq + tau * arp);
                A[p][r] = A[r][p];
                A[r][q] += s * (arp - tau * arq);
                A[q][r] = A[r][q];
              }
              const brp = B[r][p];
              const brq = B[r][q];
              B[r][p] -= s * (brq + tau * brp);
              B[r][q] += s * (brp - tau * brq);
            }
          }
        }
      }

      for (let i = 0; i < N; i++) {
        D[i] = Math.sqrt(Math.max(1e-14, A[i][i]));
      }
    };

    // Default objective if none passed: Sphere or Rosenbrock function
    const evaluateFitness = (x) => {
      if (typeof objectiveFunctionOrSamples === "function") {
        return Number(objectiveFunctionOrSamples(Array.from(x)));
      }
      // Sphere function baseline: \sum x_i^2
      let sum = 0;
      for (let i = 0; i < N; i++) sum += (x[i] - 1.0) * (x[i] - 1.0);
      return sum;
    };

    let bestSolution = Float64Array.from(mean);
    let bestFitness = isMinimize ? Infinity : -Infinity;
    const history = [];

    let eigenEvalInterval = Math.max(1, Math.floor(lambda / (10 * N)));
    let evaluationsCount = 0;

    // Evolution Loop
    for (let gen = 0; gen < maxGenerations; gen++) {
      if (gen % eigenEvalInterval === 0) {
        updateEigendecomposition();
      }

      const population = [];

      // 1. Sample Offspring: x_k = mean + \sigma * B * D * z_k
      for (let k = 0; k < lambda; k++) {
        const z = new Float64Array(N);
        for (let i = 0; i < N; i++) z[i] = randn();

        // y = B * (D .* z)
        const Dz = new Float64Array(N);
        for (let i = 0; i < N; i++) Dz[i] = D[i] * z[i];
        const y = matVec(B, Dz);

        const x = new Float64Array(N);
        for (let i = 0; i < N; i++) {
          x[i] = mean[i] + sigma * y[i];
          if (bounds && Array.isArray(bounds) && bounds.length === 2) {
            x[i] = Math.max(bounds[0], Math.min(bounds[1], x[i]));
          }
        }

        const fitness = evaluateFitness(x);
        evaluationsCount++;

        population.push({ x, y, z, fitness });
      }

      // 2. Sort Offspring by Selection Rank
      population.sort((a, b) => (isMinimize ? a.fitness - b.fitness : b.fitness - a.fitness));

      const genBest = population[0];
      const isBetter = isMinimize ? genBest.fitness < bestFitness : genBest.fitness > bestFitness;
      if (isBetter) {
        bestFitness = genBest.fitness;
        bestSolution = Float64Array.from(genBest.x);
      }

      history.push({
        generation: gen + 1,
        bestFitness: parseFloat(genBest.fitness.toFixed(6)),
        globalBestFitness: parseFloat(bestFitness.toFixed(6)),
        sigma: parseFloat(sigma.toFixed(6))
      });

      // Check convergence criteria
      if (targetFitness !== null && (isMinimize ? bestFitness <= targetFitness : bestFitness >= targetFitness)) {
        break;
      }
      if (sigma < tolerance) {
        break;
      }

      // 3. Selection and Recombination: Update Mean m = m + \sigma * y_w
      const y_w = new Float64Array(N);
      for (let i = 0; i < mu; i++) {
        const pop_i = population[i];
        const w = weights[i];
        for (let j = 0; j < N; j++) {
          y_w[j] += w * pop_i.y[j];
        }
      }

      for (let j = 0; j < N; j++) {
        mean[j] += sigma * y_w[j];
      }

      // 4. Cumulative Step-size Adaptation (CSA)
      // C^(-1/2) * y_w = B * D^(-1) * B^T * y_w
      const Bt_yw = new Float64Array(N);
      for (let r = 0; r < N; r++) {
        let s = 0;
        for (let c = 0; c < N; c++) s += B[c][r] * y_w[c];
        Bt_yw[r] = s / Math.max(1e-12, D[r]);
      }
      const invSqrtC_yw = matVec(B, Bt_yw);

      const sqrtC_sig = Math.sqrt(c_sigma * (2 - c_sigma) * muEff);
      for (let j = 0; j < N; j++) {
        p_sigma[j] = (1 - c_sigma) * p_sigma[j] + sqrtC_sig * invSqrtC_yw[j];
      }

      let normP_sig = 0;
      for (let j = 0; j < N; j++) normP_sig += p_sigma[j] * p_sigma[j];
      normP_sig = Math.sqrt(normP_sig);

      sigma *= Math.exp((c_sigma / d_sigma) * (normP_sig / chiN - 1));

      // 5. Covariance Matrix Adaptation (CMA)
      const h_sigma_cond = normP_sig / Math.sqrt(1 - Math.pow(1 - c_sigma, 2 * (gen + 1))) < (1.4 + 2 / (N + 1)) * chiN;
      const h_sigma = h_sigma_cond ? 1 : 0;

      const sqrtC_c = Math.sqrt(c_c * (2 - c_c) * muEff);
      for (let j = 0; j < N; j++) {
        p_c[j] = (1 - c_c) * p_c[j] + h_sigma * sqrtC_c * y_w[j];
      }

      // Rank-1 update + Rank-\mu update
      const delta_h = (1 - h_sigma) * c_c * (2 - c_c);
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          let rankMuSum = 0;
          for (let i = 0; i < mu; i++) {
            rankMuSum += weights[i] * population[i].y[r] * population[i].y[c];
          }

          C[r][c] = (1 - c_1 - c_mu) * C[r][c]
            + c_1 * (p_c[r] * p_c[c] + delta_h * C[r][c])
            + c_mu * rankMuSum;
        }
      }
    }

    // Compute final condition number of C: (max(D) / min(D))^2
    let maxD = -Infinity, minD = Infinity;
    for (let i = 0; i < N; i++) {
      if (D[i] > maxD) maxD = D[i];
      if (D[i] < minD) minD = D[i];
    }
    const conditionNumber = Math.pow(maxD / Math.max(1e-12, minD), 2);

    const executionTimeMs = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime;

    const explanation = `CMA-ES (Covariance Matrix Adaptation Evolution Strategy): Completed ${history.length} generations (${evaluationsCount} function evaluations) in ${dimension}D continuous space in ${executionTimeMs.toFixed(2)}ms. Best ${mode} fitness: ${bestFitness.toFixed(6)}. Final step-size \sigma: ${sigma.toExponential(4)}, Covariance condition number: ${conditionNumber.toFixed(2)}.`;

    return {
      success: true,
      bestSolution: Array.from(bestSolution).map(v => parseFloat(v.toFixed(6))),
      bestFitness: parseFloat(bestFitness.toFixed(6)),
      generationsExecuted: history.length,
      evaluationsCount,
      finalSigma: parseFloat(sigma.toFixed(6)),
      covarianceConditionNumber: parseFloat(conditionNumber.toFixed(4)),
      generationHistory: history,
      executionTimeMs,
      explanation
    };
  }

  /**
   * Complete lifecycle destruction.
   */
  destroy() {
    this.agent = null;
  }
}



