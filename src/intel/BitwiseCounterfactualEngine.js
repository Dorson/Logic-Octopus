import { Sys, Bitwise, RNG } from "../utils.js";
import { SDR } from "../core/structs.js";
import { bus } from "../bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * BitwiseCounterfactualEngine
 * Implements Judea Pearl's Structural Causal Model (SCM) 3-Step Counterfactual Framework:
 * 1. Abduction: Infers exogenous background state U = (Context ⊖ Evidence) consistent with factual context.
 * 2. Action / Intervention: Applies do(X = x*) via orthogonal subspace projection and causal edge severing.
 * 3. Prediction: Computes counterfactual outcome state Y_{X=x*}(u) under background context U.
 * 
 * Also evaluates Pearl's Probabilities of Causation:
 * - PN: Probability of Necessity P(Y_{x'} = y' | X = x, Y = y)
 * - PS: Probability of Sufficiency P(Y_x = y | X = x', Y = y')
 * - PNS: Probability of Necessity and Sufficiency
 */
export class BitwiseCounterfactualEngine {
  constructor(orchestrator) {
    this.orchestrator = orchestrator;
    this.simulatedBranches = new Map(); // branchId -> { premise, stateSDR, energy, score, timestamp }
  }

  /**
   * Simulates a counterfactual intervention premise ("What if premise X were true instead of factual premise?").
   * Follows Pearl's 3-step Abduction-Action-Prediction SCM algorithm.
   * @param {string|SDR} premise Premise statement or SDR representation
   * @param {SDR} currentContextSDR Active working memory / context SDR
   * @param {Array<string>} alternativeActions List of alternative candidate actions/consequences
   * @param {Object} [options] Optional factual state and target outcome definitions
   * @returns {Object} Counterfactual simulation analysis (optimalBranch, energyDelta, surpriseDelta, score, causation)
   */
  simulateCounterfactualBranch(premise, currentContextSDR, alternativeActions = [], options = {}) {
    const premiseSDR = typeof premise === "string" ? SDR.simHash(premise) : premise;
    let baseCtx = currentContextSDR;
    let acquiredBase = false;
    if (!baseCtx) {
      baseCtx = SDR.acquire();
      acquiredBase = true;
    }

    // Step 1: ABDUCTION (Infer exogenous background state U)
    // Project out any contradictory or factual-specific features to isolate background noise U
    const exogenousU = SDR.acquire();
    if (options.factualEvidenceSDR) {
      exogenousU.copyFrom(baseCtx);
      exogenousU.bitwiseEliminationMut(options.factualEvidenceSDR);
    } else {
      exogenousU.copyFrom(baseCtx);
    }

    // Step 2: ACTION / INTERVENTION (Mutilate model: do(X = premise))
    // Orthogonal projection cleans contradictory base context components before grafting premise
    const branchSDR = SDR.acquire();
    Bitwise.orthogonalProjection(exogenousU.b, premiseSDR.b, branchSDR.b);
    for (let i = 0; i < branchSDR.b.length; i++) {
      branchSDR.b[i] = (branchSDR.b[i] | premiseSDR.b[i]) >>> 0;
    }

    // Calculate baseline energy & cognitive dissonance before intervention
    const baseEnergy = Bitwise.bitwiseHopfieldEnergy(baseCtx.b, baseCtx.b);
    const branchEnergy = Bitwise.bitwiseHopfieldEnergy(branchSDR.b, exogenousU.b);
    const energyDelta = branchEnergy - baseEnergy;

    const evaluationResults = [];

    // Step 3: PREDICTION (Compute counterfactual outcome trajectories under U)
    for (let i = 0; i < alternativeActions.length; i++) {
      const act = alternativeActions[i];
      const actSDR = SDR.simHash(act);

      // Bind action SDR with counterfactual branch SDR
      const outcomeSDR = branchSDR.bind(actSDR);

      // Compute surprise and cognitive dissonance of the outcome against exogenous background
      const dissonance = Bitwise.bitwiseCognitiveDissonance(outcomeSDR.b, exogenousU.b);
      const entailment = Bitwise.bitwiseAssumptionVerification(outcomeSDR.b, branchSDR.b);
      const poincareDist = Bitwise.poincareDistance(outcomeSDR.b, branchSDR.b);

      // Hyperbolic stability metric
      const hyperbolicCoherence = Math.max(0.01, 1.0 / (1.0 + poincareDist * 0.3));
      const stabilityScore = (entailment * 0.5 + hyperbolicCoherence * 0.5) * (1.0 - dissonance * 0.7);

      evaluationResults.push({
        action: act,
        dissonance,
        entailment,
        poincareDist,
        stabilityScore,
        outcomeSDR,
      });

      SDR.release(actSDR);
    }

    // Identify optimal counterfactual trajectory
    evaluationResults.sort((a, b) => b.stabilityScore - a.stabilityScore);
    const bestBranch = evaluationResults[0] || { action: "default", stabilityScore: 0.5 };

    // Step 4: Calculate Pearl's Probabilities of Causation (PN, PS, PNS) if outcome is specified
    let probabilitiesOfCausation = null;
    if (options.targetOutcomeSDR) {
      probabilitiesOfCausation = this.calculateProbabilitiesOfCausation(
        premiseSDR,
        options.factualEvidenceSDR || baseCtx,
        options.targetOutcomeSDR,
        bestBranch.outcomeSDR || branchSDR
      );
    }

    // Cache branch in simulated branches table (up to 64 branches)
    const branchKey = typeof premise === "string" ? premise : `branch_${Date.now()}`;
    if (this.simulatedBranches.size > 64) {
      const oldestKey = this.simulatedBranches.keys().next().value;
      if (oldestKey) this.simulatedBranches.delete(oldestKey);
    }
    this.simulatedBranches.set(branchKey, {
      premise: branchKey,
      bestAction: bestBranch.action,
      energyDelta,
      stabilityScore: bestBranch.stabilityScore,
      timestamp: Date.now()
    });

    const premiseLabel = typeof premise === "string" ? premise : "sdr_premise";
    const counterfactualSentence = `Counterfactual analysis: Had "${premiseLabel}" occurred, optimal trajectory "${bestBranch.action}" achieves stability ${bestBranch.stabilityScore.toFixed(2)} (Energy Delta: ${energyDelta.toFixed(2)}).`;

    bus.emit("SYS_LOG", {
      type: "LOGIC",
      msg: `Pearl Counterfactual Simulation: ${counterfactualSentence}`,
    });

    if (this.orchestrator?.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        counterfactualSentence,
        this.orchestrator.agent.graph,
        { blf: 0.88, counterfactual: true }
      );
    }

    // Cleanup allocated temp SDRs
    for (const r of evaluationResults) {
      if (r.outcomeSDR) SDR.release(r.outcomeSDR);
    }
    if (typeof premise === "string") SDR.release(premiseSDR);
    SDR.release(branchSDR);
    SDR.release(exogenousU);
    if (acquiredBase) SDR.release(baseCtx);

    return {
      premiseLabel,
      energyDelta,
      bestTrajectory: bestBranch.action,
      stabilityScore: bestBranch.stabilityScore,
      evaluatedTrajectories: evaluationResults.length,
      causation: probabilitiesOfCausation,
      counterfactualSentence,
    };
  }

  /**
   * Computes Judea Pearl's Probabilities of Causation:
   * - PN (Probability of Necessity): P(Y_{x'} = 0 | X = 1, Y = 1)
   * - PS (Probability of Sufficiency): P(Y_x = 1 | X = 0, Y = 0)
   * - PNS (Probability of Necessity and Sufficiency)
   */
  calculateProbabilitiesOfCausation(intervenedXSDR, factualXSDR, factualYSDR, counterfactualYSDR) {
    if (!intervenedXSDR || !factualXSDR || !factualYSDR || !counterfactualYSDR) {
      return { pn: 0.5, ps: 0.5, pns: 0.5 };
    }

    // Necessity: How much does changing X from factual to counterfactual change Y?
    const factualOverlap = Bitwise.bitwiseAssumptionVerification(factualYSDR.b, factualXSDR.b);
    const counterfactualDivergence = Bitwise.bitwiseCognitiveDissonance(counterfactualYSDR.b, factualYSDR.b);
    
    const pn = Math.max(0.01, Math.min(0.99, counterfactualDivergence * factualOverlap));
    
    // Sufficiency: How strongly does the intervened X entail the target counterfactual Y?
    const entailment = Bitwise.bitwiseAssumptionVerification(counterfactualYSDR.b, intervenedXSDR.b);
    const ps = Math.max(0.01, Math.min(0.99, entailment));

    // PNS: Joint lower bound under monotonicity
    const pns = Math.max(0.0, Math.min(pn, ps));

    return {
      pn,
      ps,
      pns,
      interpretation: pn > 0.6 && ps > 0.6 ? "Strong Necessary and Sufficient Cause" :
                     pn > 0.6 ? "Necessary Cause" :
                     ps > 0.6 ? "Sufficient Cause" : "Weak/Spurious Association"
    };
  }

  /**
   * Simulates a multi-step recursive counterfactual scenario chain:
   * e.g. ["What if X happened?", "Then what if Y happened?"]
   * @param {string[]} premiseChain Array of sequential what-if premises
   * @param {SDR} baseContextSDR Starting context
   * @returns {Object[]} Sequential step results
   */
  simulateCounterfactualChain(premiseChain = [], baseContextSDR) {
    if (!Array.isArray(premiseChain) || premiseChain.length === 0) return [];
    const results = [];
    let currentCtx = baseContextSDR ? baseContextSDR.clone() : SDR.acquire();

    for (let i = 0; i < premiseChain.length; i++) {
      const premise = premiseChain[i];
      const stepRes = this.simulateCounterfactualBranch(premise, currentCtx, ["continue", "revert", "adapt"]);
      results.push({ step: i + 1, premise, ...stepRes });

      // Update currentCtx for next step
      const pSdr = SDR.simHash(premise);
      const nextCtx = currentCtx.bind(pSdr);
      SDR.release(currentCtx);
      SDR.release(pSdr);
      currentCtx = nextCtx;
    }

    SDR.release(currentCtx);
    return results;
  }

  /**
   * Evaluates Pearl's Exact 3-Step Structural Causal Model (SCM) Counterfactual:
   * "Given factual evidence e, what would query variable Y have been if we had done X = x*?"
   * (Judea Pearl 2000, 2009 "Causality", Chapter 7; Balke & Pearl 1994)
   * 
   * 1. ABDUCTION: Invert structural equations under factual evidence e to deduce exact background noise U.
   * 2. ACTION: Mutilate model M into M_x* by clamping intervened variables X = x* and severing incoming parents.
   * 3. PREDICTION: Propagate abducted background context U through mutilated equations in topological order to compute Y_{X=x*}(u).
   * 
   * @param {Object} scm Structural Causal Model { variables: string[], equations: Object, exogenousPriors?: Object }
   * @param {Object} evidence Factual observations { [varName]: number }
   * @param {Object} intervention Hypothetical intervention { [varName]: number }
   * @param {string|string[]} queryVars Query variable name(s)
   * @param {Object} [options] Optional target goal condition, tolerance, etc.
   * @returns {Object} Full counterfactual analysis (counterfactualState, factualState, abductedExogenous, contrasts, queryResults, goalSatisfied, explanation)
   */
  solveStructuralCounterfactual(scm, evidence = {}, intervention = {}, queryVars = [], options = {}) {
    if (!scm || !scm.variables || !scm.equations) {
      throw new Error("Invalid SCM: 'variables' array and 'equations' mapping are required.");
    }

    const variables = [...scm.variables];
    const equations = scm.equations;
    const exogenousPriors = scm.exogenousPriors || {};

    // 1. Topological Sort of Causal DAG
    const inDegree = new Map();
    const adjList = new Map();
    for (const v of variables) {
      inDegree.set(v, 0);
      adjList.set(v, []);
    }

    for (const [v, eq] of Object.entries(equations)) {
      const parents = eq.parents || [];
      inDegree.set(v, parents.length);
      for (const p of parents) {
        if (!adjList.has(p)) adjList.set(p, []);
        adjList.get(p).push(v);
      }
    }

    const topoOrder = [];
    const queue = [];
    for (const [v, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(v);
    }

    let qHead = 0;
    while (qHead < queue.length) {
      const u = queue[qHead++];
      topoOrder.push(u);
      for (const next of adjList.get(u) || []) {
        inDegree.set(next, inDegree.get(next) - 1);
        if (inDegree.get(next) === 0) {
          queue.push(next);
        }
      }
    }

    if (topoOrder.length !== variables.length) {
      throw new Error("SCM graph contains cycles; topological sort requires a Directed Acyclic Graph (DAG).");
    }

    // 2. Reconstruct Complete Factual State
    const factualState = { ...evidence };
    for (const v of topoOrder) {
      if (factualState[v] === undefined) {
        const eq = equations[v];
        if (!eq) {
          factualState[v] = exogenousPriors[v] !== undefined ? exogenousPriors[v] : 0.0;
        } else {
          const parentVals = {};
          for (const p of eq.parents || []) {
            parentVals[p] = factualState[p] !== undefined ? factualState[p] : 0.0;
          }
          const defaultU = exogenousPriors[`U_${v}`] !== undefined ? exogenousPriors[`U_${v}`] :
                           (exogenousPriors[v] !== undefined ? exogenousPriors[v] : 0.0);
          if (typeof eq.evaluate === "function") {
            factualState[v] = eq.evaluate(parentVals, defaultU);
          } else if (eq.weights) {
            let sum = eq.bias || 0.0;
            for (const [p, w] of Object.entries(eq.weights)) {
              sum += w * (parentVals[p] || 0.0);
            }
            factualState[v] = sum + defaultU;
          } else {
            factualState[v] = defaultU;
          }
        }
      }
    }

    // 3. STEP 1: ABDUCTION (Infer exogenous background state U from factual evidence)
    const abductedU = {};
    for (const v of variables) {
      const eq = equations[v];
      const factualVal = factualState[v];
      const parentVals = {};
      for (const p of (eq ? eq.parents || [] : [])) {
        parentVals[p] = factualState[p] !== undefined ? factualState[p] : 0.0;
      }

      if (!eq) {
        abductedU[v] = factualVal;
      } else if (typeof eq.invert === "function") {
        abductedU[v] = eq.invert(factualVal, parentVals);
      } else if (typeof eq.evaluate === "function") {
        // Default additive noise assumption: V = f(Pa) + U => U = V - f(Pa, 0)
        const deterministicBase = eq.evaluate(parentVals, 0.0);
        abductedU[v] = factualVal - deterministicBase;
      } else if (eq.weights) {
        let linearBase = eq.bias || 0.0;
        for (const [p, w] of Object.entries(eq.weights)) {
          linearBase += w * (parentVals[p] || 0.0);
        }
        abductedU[v] = factualVal - linearBase;
      } else {
        abductedU[v] = factualVal;
      }
    }

    // 4. STEP 2: ACTION (Mutilate model: clamp intervened variables X = x*)
    // 5. STEP 3: PREDICTION (Evaluate counterfactual state under abducted U)
    const counterfactualState = {};
    const intervenedSet = new Set(Object.keys(intervention));

    for (const v of topoOrder) {
      if (intervenedSet.has(v)) {
        // Intervened: clamp to intervention value, severing parents and U
        counterfactualState[v] = Number(intervention[v]);
      } else {
        const eq = equations[v];
        const uVal = abductedU[v] !== undefined ? abductedU[v] : 0.0;
        const parentVals = {};
        for (const p of (eq ? eq.parents || [] : [])) {
          parentVals[p] = counterfactualState[p] !== undefined ? counterfactualState[p] : 0.0;
        }

        if (!eq) {
          counterfactualState[v] = uVal;
        } else if (typeof eq.evaluate === "function") {
          counterfactualState[v] = eq.evaluate(parentVals, uVal);
        } else if (eq.weights) {
          let sum = eq.bias || 0.0;
          for (const [p, w] of Object.entries(eq.weights)) {
            sum += w * (parentVals[p] || 0.0);
          }
          counterfactualState[v] = sum + uVal;
        } else {
          counterfactualState[v] = uVal;
        }
      }
    }

    // 6. Compute Contrasts & Query Variable Results
    const queries = Array.isArray(queryVars) ? queryVars : [queryVars];
    const queryResults = {};
    const contrasts = {};

    for (const q of queries) {
      if (q && counterfactualState[q] !== undefined) {
        const cfVal = counterfactualState[q];
        const factVal = factualState[q];
        const diff = cfVal - factVal;
        queryResults[q] = {
          factual: factVal,
          counterfactual: cfVal,
          difference: diff
        };
      }
    }

    for (const v of variables) {
      contrasts[v] = {
        factual: factualState[v],
        counterfactual: counterfactualState[v],
        delta: counterfactualState[v] - factualState[v]
      };
    }

    // 7. Evaluate Goal Condition if specified
    let goalSatisfied = true;
    if (typeof options.targetCondition === "function") {
      goalSatisfied = Boolean(options.targetCondition(counterfactualState));
    }

    // Format descriptive explanation
    const intSummary = Object.entries(intervention).map(([k, v]) => `do(${k} = ${v})`).join(", ");
    const querySummary = queries.map(q => {
      const qr = queryResults[q];
      if (!qr) return "";
      return `${q}: factual = ${qr.factual.toFixed(3)}, counterfactual = ${qr.counterfactual.toFixed(3)} (delta = ${qr.difference >= 0 ? "+" : ""}${qr.difference.toFixed(3)})`;
    }).filter(Boolean).join("; ");

    const explanation = `Pearl SCM 3-Step Counterfactual: Under factual evidence [${Object.entries(evidence).map(([k, v]) => `${k}=${v}`).join(", ")}] and hypothetical intervention [${intSummary}], abducted exogenous context U=[${Object.entries(abductedU).map(([k, v]) => `${k}:${v.toFixed(2)}`).join(", ")}]. Query outcomes: ${querySummary}.`;

    return {
      counterfactualState,
      factualState,
      abductedExogenous: abductedU,
      contrasts,
      queryResults,
      goalSatisfied,
      explanation
    };
  }

  /**
   * Evaluates and ranks candidate abductive hypotheses for unexplained anomalous observations.
   * Utilizes Minimum Description Length (MDL) & Bayesian Occam Factor to balance empirical explanatory coverage vs hypothesis complexity.
   * @param {string[]|SDR} observedAnomalies List of observed anomalous propositions or composite SDR
   * @param {Array<{id: string, premise: string, consequences?: string[], complexity?: number}>} candidateHypotheses
   * @param {Object} [options]
   */
  rankAbductiveExplanations(observedAnomalies, candidateHypotheses = [], options = {}) {
    if (!candidateHypotheses || candidateHypotheses.length === 0) {
      return { optimalHypothesis: null, rankedHypotheses: [], explanationSummary: "No hypotheses provided." };
    }

    // Build composite observation SDR
    let obsSDR;
    let releaseObs = false;
    if (observedAnomalies instanceof SDR) {
      obsSDR = observedAnomalies;
    } else if (Array.isArray(observedAnomalies)) {
      obsSDR = SDR.acquire();
      releaseObs = true;
      for (const item of observedAnomalies) {
        const itemSdr = SDR.simHash(String(item));
        for (let j = 0; j < 8; j++) obsSDR.b[j] = (obsSDR.b[j] | itemSdr.b[j]) >>> 0;
        SDR.release(itemSdr);
      }
      obsSDR.adaptiveSparsify();
    } else {
      obsSDR = SDR.acquire();
      releaseObs = true;
    }

    const lambdaOccam = options.lambdaOccam !== undefined ? options.lambdaOccam : 0.35;
    const rankedHypotheses = [];

    for (let i = 0; i < candidateHypotheses.length; i++) {
      const hyp = candidateHypotheses[i];
      const hypSDR = SDR.simHash(hyp.premise || hyp.id);

      // Build predicted consequence SDR
      const predSDR = SDR.acquire();
      predSDR.copyFrom(hypSDR);
      if (Array.isArray(hyp.consequences)) {
        for (const c of hyp.consequences) {
          const cSdr = SDR.simHash(String(c));
          for (let j = 0; j < 8; j++) predSDR.b[j] = (predSDR.b[j] | cSdr.b[j]) >>> 0;
          SDR.release(cSdr);
        }
      }
      predSDR.adaptiveSparsify();

      // 1. Empirical Likelihood & Explanatory Coverage
      const coverage = Bitwise.bitwiseAssumptionVerification(obsSDR.b, predSDR.b);
      const similarity = obsSDR.hybridSimilarity(predSDR);
      const explanatoryLikelihood = Math.max(0.01, coverage * 0.6 + similarity * 0.4);

      // 2. Kolmogorov Complexity Proxy & Occam Penalty
      const premiseLength = (hyp.premise || hyp.id).length;
      const consequenceCount = Array.isArray(hyp.consequences) ? hyp.consequences.length : 1;
      const explicitComplexity = hyp.complexity !== undefined ? hyp.complexity : (premiseLength * 0.02 + consequenceCount * 0.5);
      const sdrEntropy = predSDR.popcount() / 256;
      const complexityPenalty = explicitComplexity + sdrEntropy * 0.5;

      // 3. Minimum Description Length (MDL) Score: Lower is better (Description bits = -log2(P(E|H)) + lambda * K(H))
      const logLikelihoodBits = -Math.log2(explanatoryLikelihood);
      const mdlBits = logLikelihoodBits + lambdaOccam * complexityPenalty;

      // 4. Posterior Epistemic Score (Higher is better in [0, 1])
      const epistemicScore = explanatoryLikelihood / (1.0 + lambdaOccam * complexityPenalty);

      // 5. Residual Anomaly
      const residualSDR = SDR.acquire();
      residualSDR.copyFrom(obsSDR);
      residualSDR.bitwiseEliminationMut(predSDR);
      const residualUnexplainedRatio = residualSDR.popcount() / Math.max(1, obsSDR.popcount());

      rankedHypotheses.push({
        id: hyp.id,
        premise: hyp.premise,
        explanatoryLikelihood,
        coverage,
        complexityPenalty,
        mdlBits,
        epistemicScore,
        residualUnexplainedRatio,
      });

      SDR.release(hypSDR);
      SDR.release(predSDR);
      SDR.release(residualSDR);
    }

    if (releaseObs) SDR.release(obsSDR);

    // Rank by epistemic score descending (and MDL bits ascending)
    rankedHypotheses.sort((a, b) => b.epistemicScore - a.epistemicScore);
    const optimal = rankedHypotheses[0] || null;

    return {
      optimalHypothesis: optimal,
      rankedHypotheses,
      totalEvaluated: rankedHypotheses.length,
      explanationSummary: optimal
        ? `Abductive Inference: Optimal hypothesis '${optimal.id}' explains anomalies with ${(optimal.coverage * 100).toFixed(1)}% coverage, MDL = ${optimal.mdlBits.toFixed(2)} bits (Epistemic Score: ${optimal.epistemicScore.toFixed(3)}).`
        : "No valid hypothesis found.",
    };
  }

  destroy() {
    this.simulatedBranches.clear();
  }
}

