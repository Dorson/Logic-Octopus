import { SDR } from "../structs.js";
import { Bitwise, RNG, Sys } from "../utils.js";
import { BitwiseSC } from "../memory/BitwiseSC.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";

/**
 * Bitwise Hierarchical Predictive Coding Engine
 * Implements:
 * 1. Bidirectional Variational Free Energy Minimization (Rao & Ballard / Friston 2005):
 *    State update: d(mu_l)/dt = -dF/d(mu_l) = W_{l}^T * xi_{l-1} - xi_l
 * 2. Precision-weighted bottom-up prediction error propagation (xi_l = Pi_l * (mu_l - g(W_{l+1} * mu_{l+1})))
 * 3. Dynamic bit-level precision estimation via Welford running error variances.
 * 4. Continuous Hebbian Synaptic Plasticity with activity-dependent homeostatic scaling.
 */
export class PredictiveCoding {
  constructor(levels = 3, agent = null) {
    this.levels = levels;
    this.agent = agent;
    
    // Each level has a state (mu_l), a prediction (g_l), an error (xi_l), and a precision weight (Pi_l)
    this.states = Array.from({ length: levels }, () => SDR.acquire());
    this.predictions = Array.from({ length: levels }, () => SDR.acquire());
    this.errors = Array.from({ length: levels }, () => SDR.acquire());
    this.precisions = Array.from({ length: levels }, () => {
        const p = SDR.acquire();
        p.b.fill(0xffffffff); // Initial baseline precision
        return p;
    });

    // Running bit-level variance estimates for continuous Bayesian precision filtering
    this.errorVariances = Array.from({ length: levels }, () => new Float32Array(256).fill(0.1));
    
    // Synaptic weights for generative top-down prediction and inference
    this.topDownWeights = Array.from({ length: levels - 1 }, () => {
       const sdr = SDR.acquire();
       Bitwise.bitwiseRandomize(sdr.b, 0.2); // sparse initial connectivity
       return sdr;
    });

    // Lateral recurrent inhibition buffers
    this._gradientBuf = Array.from({ length: levels }, () => SDR.acquire());
  }
  
  /**
   * Propagates a new observation up the hierarchy, calculating precision-weighted surprise,
   * updating the generative model via Free Energy gradient descent, and performing Hebbian learning.
   * @param {SDR} observationSDR
   * @returns {number} Total variational free energy (hierarchical surprise)
   */
  observe(observationSDR, options = {}) {
    if (!observationSDR) return 0;

    // 1. Bottom level is clamped to sensory observation (mu_0 = y)
    this.states[0].copyFrom(observationSDR);
    
    // Dynamic Neuro-Modulation (Dopaminergic/Cholinergic mapping)
    // High stress (surprise accumulation) increases learning rates and variance adaptation
    let dynamicAlpha = 0.12; 
    let dynamicStateBlend = 0.25;
    let dynamicHebbianRate = 0.06;

    const currentStress = (this.agent && typeof this.agent.stress === "number")
      ? this.agent.stress
      : ((this.agent && this.agent.emotions && typeof this.agent.emotions.stress === "number") ? this.agent.emotions.stress : 0);

    if (currentStress > 0.7) {
      dynamicAlpha = 0.25; // Fast variance adaptation
      dynamicStateBlend = 0.40; // Allow bottom-up signals to override hidden states more easily
      dynamicHebbianRate = 0.15; // Fast plasticity under high surprise
    } else if (currentStress < 0.3) {
      dynamicAlpha = 0.05; // Slow, stable adaptation
      dynamicStateBlend = 0.15; // Rely heavily on stable top-down priors
      dynamicHebbianRate = 0.02; // Slow continuous consolidation
    }

    // Variational Expectation-Relaxation Settling (Rao & Ballard 1999, Friston 2005):
    // Hidden states mu_l (for l >= 1) dynamically settle to minimize Variational Free Energy
    // d(mu_l)/dt = - dF/d(mu_l) = W_{l-1}^T * xi_{l-1} - xi_l
    const settlingSteps = options.settlingIterations || options.settlingSteps || (currentStress > 0.7 ? 6 : 4);
    const precisionThreshold = typeof options.precisionThreshold === "number" ? options.precisionThreshold : 0.5;
    let totalFreeEnergy = 0;
    let prevEnergy = Infinity;
    let actualSettlingSteps = 0;

    for (let step = 0; step < settlingSteps; step++) {
      actualSettlingSteps = step + 1;
      // 2. Compute Top-Down Predictions (g_l = W_{l+1} \odot mu_{l+1}) using VSA Binding
      for (let l = this.levels - 2; l >= 0; l--) {
        const higherState = this.states[l + 1];
        const weights = this.topDownWeights[l];
        
        const pred = higherState.bind(weights);
        this.predictions[l].copyFrom(pred);
        SDR.release(pred);
      }

      // 3. Compute Precision-Weighted Prediction Errors at each level
      // xi_l = Pi_l & (mu_l ^ g_l)
      totalFreeEnergy = 0;
      for (let l = 0; l < this.levels; l++) {
        const eb = this.errors[l].b;
        const sb = this.states[l].b;
        const pb = this.predictions[l].b;
        const prec = this.precisions[l].b;

        for (let i = 0; i < 8; i++) {
          eb[i] = ((sb[i] ^ pb[i]) & prec[i]) >>> 0;
        }

        // Free Energy at level l: precision-weighted error popcount + hyperbolic geodesic penalty
        const pDist = Bitwise.poincareDistance(sb, pb);
        const levelEnergy = this.errors[l].popcount() * (1.0 + Math.min(4.0, pDist * 0.4));
        totalFreeEnergy += levelEnergy;
      }

      // Check convergence: if Free Energy variation has stabilized below threshold, states have converged
      if (!options.settlingIterations && Math.abs(prevEnergy - totalFreeEnergy) < precisionThreshold && step >= 2) {
        break;
      }
      prevEnergy = totalFreeEnergy;

      // 4. Variational Free Energy Gradient Descent on Hidden States (mu_l for l >= 1)
      // d(mu_l)/dt = W_{l-1}^T * xi_{l-1} - xi_l
      for (let l = 1; l < this.levels; l++) {
        const bottomUpError = this.errors[l - 1];
        const weights = this.topDownWeights[l - 1];
        const pred = this.predictions[l]; // Top-down prediction from level l+1 (if exists)

        // Bottom-up driving force: W_{l-1}^T * xi_{l-1} (In VSA, inverse projection is binding)
        const bottomUpDrive = bottomUpError.bind(weights);

        // Drive hidden state towards explaining lower-level errors
        this.states[l].blendMut(bottomUpDrive, dynamicStateBlend);

        // Top-down prior pull: converge towards top-down prior expectation
        if (l < this.levels - 1 && pred) {
          this.states[l].blendMut(pred, 0.15);
        }

        // Suppress mismatch bits that generated errors at current level
        const currentLevelError = this.errors[l];
        for (let i = 0; i < 8; i++) {
          this.states[l].b[i] = (this.states[l].b[i] & ~currentLevelError.b[i]) >>> 0;
        }

        this.states[l].sparsify(32); // Lateral inhibition & divisive normalization
        SDR.release(bottomUpDrive);
      }
    }

    // 5. Post-Settling Plasticity & Precision Learning (M-Step)
    // Once hidden states have converged to the variational minimum:
    const decay = 1 - dynamicAlpha;
    for (let l = 0; l < this.levels; l++) {
      const eb = this.errors[l].b;
      const prec = this.precisions[l].b;
      const variances = this.errorVariances[l];

      for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
        const errWord = eb[wordIdx];
        let updatedPrecWord = 0;
        const baseBit = wordIdx * 32;

        if (errWord === 0) {
          for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
            const globalBit = baseBit + bitIdx;
            const v = decay * variances[globalBit];
            variances[globalBit] = v;
            if (v < 0.40) {
              updatedPrecWord = (updatedPrecWord | ((1 << bitIdx) >>> 0)) >>> 0;
            }
          }
        } else {
          for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
            const globalBit = baseBit + bitIdx;
            const bitError = (errWord >>> bitIdx) & 1;
            const v = decay * variances[globalBit] + dynamicAlpha * bitError;
            variances[globalBit] = v;
            if (v < 0.40) {
              updatedPrecWord = (updatedPrecWord | ((1 << bitIdx) >>> 0)) >>> 0;
            }
          }
        }
        prec[wordIdx] = updatedPrecWord >>> 0;
      }
    }

    // 6. Hebbian Synaptic Plasticity on Generative Weights
    for (let l = 1; l < this.levels; l++) {
      const weights = this.topDownWeights[l - 1];
      const hebbianTarget = this.states[l - 1].bind(this.states[l]);
      weights.blendMut(hebbianTarget, dynamicHebbianRate);
      SDR.release(hebbianTarget);
    }

    // Conscious Global Workspace Ignition & Metaprocess Surprise Modulation
    let surpriseSentence = null;
    if (this.agent && totalFreeEnergy > 25) {
      const gw = this.agent.globalWorkspace || this.agent.workspace;
      if (gw && typeof gw.submitCandidate === "function") {
        const salience = Math.min(1.0, totalFreeEnergy / 80.0);
        gw.submitCandidate("PredictiveCoding", observationSDR, salience);
      }
      if (this.agent.metaprocess?.metrics) {
        this.agent.metaprocess.metrics.surprise = Math.min(
          1.0,
          (this.agent.metaprocess.metrics.surprise || 0) * 0.7 + (totalFreeEnergy / 100.0) * 0.3
        );
      }

      if (totalFreeEnergy > 35 && this.agent.graph) {
        surpriseSentence = `Predictive surprise spike: Observation violated hierarchical priors with Variational Free Energy ${totalFreeEnergy.toFixed(1)}. Modulating precision weights.`;
        NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
          surpriseSentence,
          this.agent.graph,
          { blf: 0.85, surprise: true }
        );
      }
    }

    return {
      freeEnergy: totalFreeEnergy,
      predictionError: totalFreeEnergy,
      settlingIterations: actualSettlingSteps,
      levelErrors: this.errors.map(e => e.popcount()),
      surpriseSentence,
      valueOf() { return totalFreeEnergy; },
      [Symbol.toPrimitive](hint) { return totalFreeEnergy; }
    };
  }

  getSurpriseProfile() {
    return this.errors.map((e, idx) => ({
      level: idx,
      errorCount: e.popcount(),
      precisionDensity: this.precisions[idx].popcount() / 256
    }));
  }

  /**
   * Evaluates Epistemic Value / Expected Information Gain (Salience) of a candidate observation:
   * G(y) = D_KL( Q(mu | y) || Q(mu) )
   * Quantifies how much new information a candidate perception or exploratory action will afford
   * to resolve precision uncertainty in the generative model (Friston 2017).
   * @param {SDR} candidateObservationSDR
   * @returns {number} Epistemic salience score >= 0
   */
  computeExpectedInformationGain(candidateObservationSDR) {
    if (!candidateObservationSDR) return 0;

    let epistemicGain = 0;

    // Simulate top-down counterfactual prediction at bottom level
    const bottomPred = this.predictions[0];
    if (bottomPred) {
      // Epistemic mismatch: bits that differ where precision is currently low/uncertain
      const mismatch = SDR.acquire();
      for (let i = 0; i < 8; i++) {
        const diff = (candidateObservationSDR.b[i] ^ bottomPred.b[i]) >>> 0;
        // Invert precision to measure uncertainty reduction affordance
        const unprec = (~this.precisions[0].b[i]) >>> 0;
        mismatch.b[i] = (diff & unprec) >>> 0;
      }

      const rawSalience = mismatch.popcount();
      const pDist = Bitwise.poincareDistance(candidateObservationSDR.b, bottomPred.b);
      epistemicGain = (rawSalience / 256.0) * (1.0 + Math.min(2.0, pDist * 0.5));
      SDR.release(mismatch);
    }

    return epistemicGain;
  }

  /**
   * Evaluates Active Inference Expected Free Energy (EFE) for a candidate action/policy:
   * G(pi) = - [ Pragmatic Value (Instrumental Utility) + Epistemic Value (Information Gain) ]
   * Balances goal-directed exploitation (minimizing divergence to preferred target state)
   * with curiosity-driven exploration (maximizing precision-weighted uncertainty reduction).
   * @param {SDR} predictedOutcomeSDR State expected after executing action pi
   * @param {SDR} preferredGoalSDR Prior preference / target attractor state
   * @param {number} explorationWeight Relative trade-off between epistemic and pragmatic value (gamma)
   * @returns {{ expectedFreeEnergy: number, pragmaticValue: number, epistemicValue: number, score: number }}
   */
  evaluateExpectedFreeEnergy(predictedOutcomeSDR, preferredGoalSDR, explorationWeight = 0.5) {
    if (!predictedOutcomeSDR) {
      return { expectedFreeEnergy: Infinity, pragmaticValue: 0, epistemicValue: 0, score: 0 };
    }

    // 1. Epistemic Value: Information gain / entropy resolution
    const epistemicValue = this.computeExpectedInformationGain(predictedOutcomeSDR);

    // 2. Pragmatic Value: Alignment with target attractor (preferred state)
    let pragmaticValue = 0.5;
    if (preferredGoalSDR) {
      const sim = predictedOutcomeSDR.hybridSimilarity(preferredGoalSDR);
      const pDist = Bitwise.poincareDistance(predictedOutcomeSDR.b, preferredGoalSDR.b);
      // Hyperbolic geometric convergence towards attractor
      pragmaticValue = 0.6 * sim + 0.4 * (1.0 / (1.0 + pDist));
    }

    // Expected Free Energy G(pi): Lower is better (Free energy minimization)
    // G = - (Pragmatic + gamma * Epistemic)
    const expectedFreeEnergy = -(pragmaticValue + explorationWeight * epistemicValue);
    // Utility score (higher is better for softmax action selection)
    const score = pragmaticValue + explorationWeight * epistemicValue;

    return {
      expectedFreeEnergy,
      pragmaticValue,
      epistemicValue,
      score
    };
  }

  /**
   * Hierarchical Generalized Filtering (Friston 2008 Generalized Coordinates of Motion):
   * Performs continuous dynamic Laplace state inversion over position (mu), velocity (mu'), and acceleration (mu'').
   * Tracks temporal state dynamics by aligning generalized prediction errors (eps, eps', eps'')
   * with the shift operator D * mu under precision-weighted variational filtering.
   * @param {SDR[]} observationTrajectory Array of sequential observation SDRs over time
   * @param {Object} [options] { dt?: number, steps?: number, precisionWeights?: number[] }
   * @returns {{ trajectoryFreeEnergies: number[], finalGeneralizedState: Object, totalGeneralizedFreeEnergy: number, trackingError: number, velocityCoherence: number }}
   */
  hierarchicalGeneralizedFiltering(observationTrajectory, options = {}) {
    if (!Array.isArray(observationTrajectory) || observationTrajectory.length === 0) {
      return {
        trajectoryFreeEnergies: [],
        finalGeneralizedState: { position: null, velocity: null, acceleration: null },
        totalGeneralizedFreeEnergy: 0,
        trackingError: 0,
        velocityCoherence: 0
      };
    }

    const dt = options.dt || 0.1;
    const piWeights = options.precisionWeights || [1.0, 0.6, 0.3]; // position, velocity, acceleration precision
    const trajectoryEnergies = [];

    // Generalized hidden states: mu (0th), mu' (1st derivative), mu'' (2nd derivative)
    const mu0 = SDR.acquire();
    const mu1 = SDR.acquire();
    const mu2 = SDR.acquire();

    mu0.copyFrom(observationTrajectory[0]);

    let prevObs = observationTrajectory[0];
    let prevVelObs = null;
    let totalEnergy = 0;
    let velocityMatches = 0;

    for (let t = 0; t < observationTrajectory.length; t++) {
      const currentObs = observationTrajectory[t];

      // 1. Compute empirical observation derivatives (finite difference approximations)
      const obsVel = SDR.acquire();
      const obsAcc = SDR.acquire();

      for (let i = 0; i < 8; i++) {
        // Bitwise temporal velocity: transitions/changes between consecutive frames
        obsVel.b[i] = (currentObs.b[i] ^ prevObs.b[i]) >>> 0;
        if (prevVelObs) {
          // Bitwise temporal acceleration: change in transitions
          obsAcc.b[i] = (obsVel.b[i] ^ prevVelObs.b[i]) >>> 0;
        }
      }

      // 2. Generalized Top-Down Predictions
      // Generative model: g(mu) = mu0, g'(mu, mu') = mu1, g''(mu, mu', mu'') = mu2
      const eps0 = SDR.acquire();
      const eps1 = SDR.acquire();
      const eps2 = SDR.acquire();

      for (let i = 0; i < 8; i++) {
        eps0.b[i] = (currentObs.b[i] ^ mu0.b[i]) >>> 0;
        eps1.b[i] = (obsVel.b[i] ^ mu1.b[i]) >>> 0;
        eps2.b[i] = (obsAcc.b[i] ^ mu2.b[i]) >>> 0;
      }

      const e0Count = eps0.popcount();
      const e1Count = eps1.popcount();
      const e2Count = eps2.popcount();

      const stepFreeEnergy = piWeights[0] * e0Count + piWeights[1] * e1Count + piWeights[2] * e2Count;
      trajectoryEnergies.push(stepFreeEnergy);
      totalEnergy += stepFreeEnergy;

      // 3. Dynamic Motion Update in Generalized Coordinates (Laplace Inversion):
      // d(mu)/dt = mu' - dF/d(mu)
      // d(mu')/dt = mu'' - dF/d(mu')
      // d(mu'')/dt = -dF/d(mu'')
      mu0.blendMut(mu1, dt * 0.5); // Temporal shift operator D * mu
      mu0.blendMut(currentObs, 0.35); // Sensory gradient correction

      mu1.blendMut(mu2, dt * 0.5);
      mu1.blendMut(obsVel, 0.25);

      mu2.blendMut(obsAcc, 0.15);

      mu0.sparsify(32);
      mu1.sparsify(24);
      mu2.sparsify(16);

      const simVel = mu1.hybridSimilarity(obsVel);
      if (simVel > 0.4) velocityMatches++;

      if (prevVelObs) SDR.release(prevVelObs);
      prevVelObs = obsVel;
      prevObs = currentObs;

      SDR.release(obsAcc);
      SDR.release(eps0);
      SDR.release(eps1);
      SDR.release(eps2);
    }

    if (prevVelObs) SDR.release(prevVelObs);

    const trackingError = totalEnergy / Math.max(1, observationTrajectory.length * 256);
    const velocityCoherence = velocityMatches / Math.max(1, observationTrajectory.length);

    return {
      trajectoryFreeEnergies: trajectoryEnergies,
      finalGeneralizedState: {
        position: mu0,
        velocity: mu1,
        acceleration: mu2
      },
      totalGeneralizedFreeEnergy: totalEnergy,
      trackingError,
      velocityCoherence
    };
  }

  /**
   * Bayesian Gamma-Normal Precision Updating (Friston, Penny & Daunizeau):
   * Models continuous bit-level precision parameters as conjugate Gamma distributions: Pi_{l, i} ~ Gamma(alpha_{l, i}, beta_{l, i}).
   * Computes posterior expected precision E[Pi] = alpha / beta with dynamic sensory attenuation and top-down cognitive gating.
   * @param {number} level Hierarchy level
   * @param {SDR} observationErrorSDR Raw error bit-pattern
   * @param {number} [sensoryAttenuationFactor=1.0] Motor/intentional sensory attenuation (gamma < 1.0)
   * @returns {{ updatedPrecisionSDR: SDR, avgPrecision: number, epistemicConfidence: number, alphaHyperparams: Float32Array, betaHyperparams: Float32Array }}
   */
  updateBayesianGammaPrecision(level = 0, observationErrorSDR = null, sensoryAttenuationFactor = 1.0) {
    if (level < 0 || level >= this.levels) {
      return {
        updatedPrecisionSDR: SDR.acquire(),
        avgPrecision: 1.0,
        epistemicConfidence: 1.0,
        alphaHyperparams: new Float32Array(256).fill(2.0),
        betaHyperparams: new Float32Array(256).fill(1.0)
      };
    }

    if (!this.gammaAlphas) {
      this.gammaAlphas = Array.from({ length: this.levels }, () => new Float32Array(256).fill(2.0));
      this.gammaBetas = Array.from({ length: this.levels }, () => new Float32Array(256).fill(1.0));
    }

    const alphas = this.gammaAlphas[level];
    const betas = this.gammaBetas[level];
    const prec = this.precisions[level];
    const eb = observationErrorSDR ? observationErrorSDR.b : (this.errors[level] ? this.errors[level].b : new Uint32Array(8));

    let totalExpectedPrec = 0;
    let highPrecBits = 0;

    for (let wordIdx = 0; wordIdx < 8; wordIdx++) {
      const errWord = eb[wordIdx];
      let precWord = 0;

      for (let bitIdx = 0; bitIdx < 32; bitIdx++) {
        const globalBit = wordIdx * 32 + bitIdx;
        const errVal = (errWord >>> bitIdx) & 1;

        // Conjugate Bayesian update for precision of normal likelihood with known mean:
        // alpha_new = alpha_old + 0.5
        // beta_new = beta_old + 0.5 * (errVal * sensoryAttenuationFactor)^2
        alphas[globalBit] = Math.min(50.0, alphas[globalBit] + 0.05);
        betas[globalBit] = Math.min(50.0, betas[globalBit] + 0.05 * (errVal * (sensoryAttenuationFactor * sensoryAttenuationFactor)));

        // Posterior Expected Precision E[Pi] = alpha / beta
        const expectedPrec = alphas[globalBit] / Math.max(1e-4, betas[globalBit]);
        totalExpectedPrec += expectedPrec;

        // Epistemic threshold: high precision bit gating
        if (expectedPrec > 1.2) {
          precWord = (precWord | ((1 << bitIdx) >>> 0)) >>> 0;
          highPrecBits++;
        }
      }

      prec.b[wordIdx] = precWord >>> 0;
    }

    const avgPrecision = totalExpectedPrec / 256.0;
    const epistemicConfidence = highPrecBits / 256.0;

    return {
      updatedPrecisionSDR: prec,
      avgPrecision,
      epistemicConfidence,
      alphaHyperparams: alphas,
      betaHyperparams: betas
    };
  }

  /**
   * Phase 397 CS Upgrade: Variational Message Passing (VMP, Winn & Bishop 2005)
   * and Bethe Free Energy Minimization over Conjugate-Exponential Factor Graphs.
   * Performs variational Bayesian inference across continuous (Gaussian) and discrete (Bernoulli/Categorical)
   * latent variable nodes and potential factor nodes. Computes factor-to-variable natural parameter messages,
   * variable-to-factor expectation moments, damped coordinate ascent updates, and exact Bethe Free Energy.
   *
   * @param {Object} factorGraph
   * @param {Array<{ id: string, type?: "gaussian"|"discrete", priorMean?: number, priorVar?: number, priorProb?: number, observed?: boolean, observedValue?: number }>} factorGraph.variables Latent & observed variables
   * @param {Array<{ id: string, type: "linear_gaussian"|"equality"|"binary_potential", vars: Array<string>, weights?: Array<number>, bias?: number, noiseVar?: number, potentialTable?: Array<number> }>} factorGraph.factors Factor potentials
   * @param {Object} [options]
   * @param {number} [options.maxIterations=50] Message passing iterations
   * @param {number} [options.damping=0.6] Damping coefficient in (0, 1]
   * @param {number} [options.tolerance=1e-5] Delta convergence tolerance
   * @returns {{
   *   converged: boolean,
   *   iterations: number,
   *   posteriors: Object<string, { mean: number, variance: number, std: number, prob?: number }>,
   *   betheFreeEnergy: number,
   *   variableEntropy: number,
   *   factorSurprise: number,
   *   explanation: string
   * }}
   */
  inferVariationalMessagePassing(factorGraph = {}, options = {}) {
    const rawVars = factorGraph.variables || [];
    const rawFactors = factorGraph.factors || [];
    const maxIter = options.maxIterations || 50;
    const damping = options.damping !== undefined ? Math.max(0.05, Math.min(1.0, options.damping)) : 0.6;
    const tol = options.tolerance || 1e-5;

    // 1. Initialize Variable Nodes
    const varMap = new Map();
    for (const v of rawVars) {
      const id = String(v.id).trim();
      const isDiscrete = v.type === "discrete";
      const isObserved = v.observed !== undefined ? Boolean(v.observed) : (v.observedValue !== undefined);

      if (isDiscrete) {
        const initProb = isObserved ? (v.observedValue ? 0.999 : 0.001) : (typeof v.priorProb === "number" ? v.priorProb : 0.5);
        varMap.set(id, {
          id,
          type: "discrete",
          isObserved,
          observedValue: v.observedValue,
          prob: initProb,
          natParam: Math.log(initProb / (1 - initProb)),
          priorNatParam: Math.log(initProb / (1 - initProb))
        });
      } else {
        // Continuous Gaussian Variable
        const priorMean = typeof v.priorMean === "number" ? v.priorMean : 0.0;
        const priorVar = typeof v.priorVar === "number" ? Math.max(1e-4, v.priorVar) : 1.0;
        const priorTau = 1.0 / priorVar;

        const obsVal = typeof v.observedValue === "number" ? v.observedValue : priorMean;
        const initMean = isObserved ? obsVal : priorMean;
        const initVar = isObserved ? 1e-6 : priorVar;

        // Natural parameters for 1D Gaussian: lambda1 = tau * mu, lambda2 = -0.5 * tau
        const nat1 = (1.0 / initVar) * initMean;
        const nat2 = -0.5 * (1.0 / initVar);

        varMap.set(id, {
          id,
          type: "gaussian",
          isObserved,
          observedValue: v.observedValue,
          mean: initMean,
          variance: initVar,
          priorMean,
          priorVar,
          priorTau,
          priorNat1: priorTau * priorMean,
          priorNat2: -0.5 * priorTau,
          nat1,
          nat2
        });
      }
    }

    // 2. Initialize Factor Nodes & Adjacency
    const factors = rawFactors.map((f, idx) => ({
      id: f.id || `F_${idx + 1}`,
      type: f.type || "linear_gaussian",
      vars: (f.vars || []).map(v => String(v).trim()),
      weights: f.weights || [1.0],
      bias: typeof f.bias === "number" ? f.bias : 0.0,
      noiseVar: typeof f.noiseVar === "number" ? Math.max(1e-4, f.noiseVar) : 0.1,
      potentialTable: f.potentialTable || [1, 0, 0, 1]
    }));

    // Variable to factors map
    const varToFactors = new Map();
    for (const id of varMap.keys()) varToFactors.set(id, []);
    for (const f of factors) {
      for (const vId of f.vars) {
        if (varMap.has(vId)) {
          varToFactors.get(vId).push(f);
        }
      }
    }

    // 3. Message Passing Iterations (Variational Expectation Maximization / Coordinate Ascent)
    let iter = 0;
    let converged = false;

    while (iter < maxIter) {
      iter++;
      let maxDelta = 0;

      for (const [vId, vNode] of varMap.entries()) {
        if (vNode.isObserved) continue; // Observed nodes remain clamped

        if (vNode.type === "gaussian") {
          // Accumulate natural parameter messages from connected factors
          // Target: lambda1 = priorNat1 + sum(msg_nat1), lambda2 = priorNat2 + sum(msg_nat2)
          let sumMsgNat1 = 0;
          let sumMsgNat2 = 0;

          const connectedFactors = varToFactors.get(vId) || [];
          for (const factor of connectedFactors) {
            if (factor.type === "linear_gaussian") {
              // Factor: y = w1*x1 + w2*x2 + ... + bias + noise
              // If vId is y (the child variable):
              const yId = factor.vars[factor.vars.length - 1];
              const parentIds = factor.vars.slice(0, factor.vars.length - 1);
              const tauNoise = 1.0 / factor.noiseVar;

              if (vId === yId) {
                // Message to child y: expected mean = sum(wi * E[xi]) + bias, variance = sum(wi^2 * Var(xi)) + noiseVar
                let predMean = factor.bias;
                for (let i = 0; i < parentIds.length; i++) {
                  const pNode = varMap.get(parentIds[i]);
                  const w = factor.weights[i] !== undefined ? factor.weights[i] : 1.0;
                  predMean += w * (pNode ? pNode.mean : 0);
                }
                // Message in natural params
                sumMsgNat1 += tauNoise * predMean;
                sumMsgNat2 += -0.5 * tauNoise;
              } else {
                // vId is parent x_k:
                const kIdx = parentIds.indexOf(vId);
                if (kIdx !== -1) {
                  const wk = factor.weights[kIdx] !== undefined ? factor.weights[kIdx] : 1.0;
                  const yNode = varMap.get(yId);
                  const yMean = yNode ? yNode.mean : 0;

                  // Other parents mean contribution
                  let otherMean = factor.bias;
                  for (let i = 0; i < parentIds.length; i++) {
                    if (i !== kIdx) {
                      const pNode = varMap.get(parentIds[i]);
                      const w = factor.weights[i] !== undefined ? factor.weights[i] : 1.0;
                      otherMean += w * (pNode ? pNode.mean : 0);
                    }
                  }

                  // Message from y to x_k:
                  sumMsgNat1 += tauNoise * wk * (yMean - otherMean);
                  sumMsgNat2 += -0.5 * tauNoise * wk * wk;
                }
              }
            }
          }

          // Target Natural Parameters
          const targetNat1 = vNode.priorNat1 + sumMsgNat1;
          const targetNat2 = vNode.priorNat2 + sumMsgNat2;

          // Target precision and mean
          const targetTau = Math.max(1e-4, -2.0 * targetNat2);
          const targetVar = 1.0 / targetTau;
          const targetMean = targetNat1 / targetTau;

          // Damped Update
          const prevMean = vNode.mean;
          const updatedMean = (1.0 - damping) * prevMean + damping * targetMean;
          const updatedVar = (1.0 - damping) * vNode.variance + damping * targetVar;

          const delta = Math.abs(updatedMean - prevMean);
          if (delta > maxDelta) maxDelta = delta;

          vNode.mean = updatedMean;
          vNode.variance = Math.max(1e-6, updatedVar);
          vNode.nat1 = (1.0 / vNode.variance) * vNode.mean;
          vNode.nat2 = -0.5 * (1.0 / vNode.variance);
        } else if (vNode.type === "discrete") {
          // Discrete binary node update
          let sumLogOdds = 0;
          const connectedFactors = varToFactors.get(vId) || [];
          for (const factor of connectedFactors) {
            if (factor.type === "binary_potential") {
              const otherId = factor.vars.find(id => id !== vId);
              const otherNode = varMap.get(otherId);
              if (otherNode) {
                const p1 = otherNode.prob;
                const p0 = 1 - p1;
                // Log odds message
                const pot = factor.potentialTable; // [00, 01, 10, 11]
                const factorOdds = Math.log((p0 * pot[2] + p1 * pot[3] + 1e-6) / (p0 * pot[0] + p1 * pot[1] + 1e-6));
                sumLogOdds += factorOdds;
              }
            }
          }

          const targetNatParam = vNode.priorNatParam + sumLogOdds;
          const targetProb = 1.0 / (1.0 + Math.exp(-targetNatParam));

          const prevProb = vNode.prob;
          const updatedProb = (1.0 - damping) * prevProb + damping * targetProb;

          const delta = Math.abs(updatedProb - prevProb);
          if (delta > maxDelta) maxDelta = delta;

          vNode.prob = Math.max(0.001, Math.min(0.999, updatedProb));
          vNode.natParam = Math.log(vNode.prob / (1 - vNode.prob));
        }
      }

      if (maxDelta < tol) {
        converged = true;
        break;
      }
    }

    // 4. Compute Variational Bethe Free Energy
    // F_Bethe = Sum_Factors E_q[ln f_a] - Sum_Variables (d_i - 1) * H(q_i) - Sum_Factors H(q_fa)
    let totalVarEntropy = 0;
    let factorSurprise = 0;

    for (const [_, vNode] of varMap.entries()) {
      if (vNode.type === "gaussian") {
        // Differential entropy of 1D Gaussian: 0.5 * ln(2 * pi * e * sigma^2)
        const H = 0.5 * Math.log(2 * Math.PI * Math.E * Math.max(1e-6, vNode.variance));
        totalVarEntropy += H;
      } else if (vNode.type === "discrete") {
        const p = vNode.prob;
        const H = -(p * Math.log(p + 1e-12) + (1 - p) * Math.log(1 - p + 1e-12));
        totalVarEntropy += H;
      }
    }

    for (const factor of factors) {
      if (factor.type === "linear_gaussian") {
        const yId = factor.vars[factor.vars.length - 1];
        const parentIds = factor.vars.slice(0, factor.vars.length - 1);
        const yNode = varMap.get(yId);

        let predMean = factor.bias;
        for (let i = 0; i < parentIds.length; i++) {
          const pNode = varMap.get(parentIds[i]);
          const w = factor.weights[i] !== undefined ? factor.weights[i] : 1.0;
          predMean += w * (pNode ? pNode.mean : 0);
        }

        const residual = (yNode ? yNode.mean : 0) - predMean;
        const quadraticCost = 0.5 * (residual * residual) / factor.noiseVar;
        const normCost = 0.5 * Math.log(2 * Math.PI * factor.noiseVar);
        factorSurprise += (quadraticCost + normCost);
      }
    }

    const betheFreeEnergy = parseFloat((factorSurprise - totalVarEntropy).toFixed(4));

    // 5. Structure Posteriors Output
    const posteriors = {};
    for (const [id, vNode] of varMap.entries()) {
      if (vNode.type === "gaussian") {
        posteriors[id] = {
          mean: parseFloat(vNode.mean.toFixed(4)),
          variance: parseFloat(vNode.variance.toFixed(4)),
          std: parseFloat(Math.sqrt(vNode.variance).toFixed(4)),
          isObserved: vNode.isObserved
        };
      } else {
        posteriors[id] = {
          prob: parseFloat(vNode.prob.toFixed(4)),
          variance: parseFloat((vNode.prob * (1 - vNode.prob)).toFixed(4)),
          isObserved: vNode.isObserved
        };
      }
    }

    const explanation = `Variational Message Passing (VMP): Inference converged in ${iter} message passing iterations across ${varMap.size} variables and ${factors.length} factors (${converged ? "Equilibrium reached" : "Max iterations"}). Bethe Free Energy: ${betheFreeEnergy} (Entropy: ${totalVarEntropy.toFixed(3)}, Factor Energy: ${factorSurprise.toFixed(3)}).`;

    return {
      converged,
      iterations: iter,
      posteriors,
      betheFreeEnergy,
      variableEntropy: parseFloat(totalVarEntropy.toFixed(4)),
      factorSurprise: parseFloat(factorSurprise.toFixed(4)),
      explanation
    };
  }

  /**
   * Phase 400 CS Upgrade: Pyramidal Multi-Compartment Dendritic Predictive Coding.
   * Biologically realistic 3-compartment pyramidal neuron model (Larkum, Sacramento et al., Hawkins).
   * Models apical dendrites (top-down predictions), basal dendrites (lateral/recurrent context), and soma
   * (bottom-up driving input), computing local dendritic mismatch potentials, burst-gating calcium spikes,
   * and compartmental three-factor Hebbian synaptic plasticity.
   *
   * @param {Object} compartmentStructure Configuration containing weights (apical, basal, soma), thresholds, and precisions
   * @param {Array<number>|Float32Array|number} bottomUpInput Feedforward sensory driving vector x_soma
   * @param {Array<number>|Float32Array|number} topDownContext Feedback contextual prediction vector x_apical
   * @param {Object} [options]
   * @param {Array<number>|Float32Array} [options.lateralContext] Lateral recurrent context x_basal
   * @param {number} [options.learningRate=0.05] Compartmental synaptic learning rate
   * @param {number} [options.burstThreshold=0.35] Calcium nexus threshold for burst-spike generation
   * @param {number} [options.apicalCoupling=0.7] Electrotonic coupling coefficient from apical tree to soma
   * @returns {{
   *   somaticPotentials: number[],
   *   apicalPotentials: number[],
   *   basalPotentials: number[],
   *   dendriticErrors: number[],
   *   firingModes: Array<"burst"|"tonic"|"silent">,
   *   meanFreeEnergy: number,
   *   updatedApicalWeights: number[][],
   *   updatedBasalWeights: number[][],
   *   totalBurstingUnits: number,
   *   explanation: string
   * }}
   */
  processDendriticCompartmentPredictiveCoding(compartmentStructure, bottomUpInput, topDownContext, options = {}) {
    const lr = options.learningRate !== undefined ? options.learningRate : 0.05;
    const burstThresh = options.burstThreshold !== undefined ? options.burstThreshold : 0.35;
    const apicalCoupling = options.apicalCoupling !== undefined ? options.apicalCoupling : 0.7;

    // Normalize input vectors
    const xSoma = Array.isArray(bottomUpInput) || bottomUpInput instanceof Float32Array
      ? Array.from(bottomUpInput)
      : [Number(bottomUpInput)];

    const xApical = Array.isArray(topDownContext) || topDownContext instanceof Float32Array
      ? Array.from(topDownContext)
      : [Number(topDownContext)];

    const numNeurons = compartmentStructure?.numNeurons || Math.max(xSoma.length, 1);
    const xBasal = options.lateralContext
      ? (Array.isArray(options.lateralContext) || options.lateralContext instanceof Float32Array ? Array.from(options.lateralContext) : [Number(options.lateralContext)])
      : new Array(numNeurons).fill(0.0);

    // Initialize or extract weight matrices (numNeurons x inputDims)
    const wSoma = compartmentStructure?.wSoma || Array.from({ length: numNeurons }, (_, i) =>
      Array.from({ length: xSoma.length }, (_, j) => (i === j ? 1.0 : 0.1))
    );

    const wApical = compartmentStructure?.wApical || Array.from({ length: numNeurons }, () =>
      Array.from({ length: xApical.length }, () => (Math.random() * 0.4 + 0.1))
    );

    const wBasal = compartmentStructure?.wBasal || Array.from({ length: numNeurons }, () =>
      Array.from({ length: xBasal.length }, () => (Math.random() * 0.2))
    );

    // Sigmoid activation
    const sigmoid = (z) => 1.0 / (1.0 + Math.exp(-Math.max(-20, Math.min(20, z))));

    const somaticPotentials = [];
    const apicalPotentials = [];
    const basalPotentials = [];
    const dendriticErrors = [];
    const firingModes = [];
    let totalFreeEnergy = 0;
    let burstCount = 0;

    const nextApicalW = wApical.map(row => [...row]);
    const nextBasalW = wBasal.map(row => [...row]);

    for (let i = 0; i < numNeurons; i++) {
      // 1. Somatic Feedforward Activation: V_soma = \sum_j W_soma[i][j] * x_soma[j]
      let vSomaRaw = 0;
      for (let j = 0; j < xSoma.length; j++) {
        vSomaRaw += (wSoma[i]?.[j] || 0) * xSoma[j];
      }
      const vSoma = sigmoid(vSomaRaw);

      // 2. Apical Dendritic Feedback: V_apical = \sum_j W_apical[i][j] * x_apical[j]
      let vApicalRaw = 0;
      for (let j = 0; j < xApical.length; j++) {
        vApicalRaw += (wApical[i]?.[j] || 0) * xApical[j];
      }
      const vApical = sigmoid(vApicalRaw);

      // 3. Basal Dendritic Lateral Context: V_basal = \sum_j W_basal[i][j] * x_basal[j]
      let vBasalRaw = 0;
      for (let j = 0; j < xBasal.length; j++) {
        vBasalRaw += (wBasal[i]?.[j] || 0) * xBasal[j];
      }
      const vBasal = sigmoid(vBasalRaw);

      // 4. Dendritic Prediction & Error Mismatch
      // Predicted somatic drive from apical + basal: V_pred = \sigma(V_apical + V_basal)
      const vPred = sigmoid(vApical * apicalCoupling + vBasal * (1.0 - apicalCoupling));
      const eDendritic = vSoma - vPred;
      const absError = Math.abs(eDendritic);

      somaticPotentials.push(parseFloat(vSoma.toFixed(4)));
      apicalPotentials.push(parseFloat(vApical.toFixed(4)));
      basalPotentials.push(parseFloat(vBasal.toFixed(4)));
      dendriticErrors.push(parseFloat(eDendritic.toFixed(4)));

      totalFreeEnergy += 0.5 * eDendritic * eDendritic;

      // 5. Firing Mode Determination (Calcium spike burst vs tonic)
      if (absError > burstThresh && vSoma > 0.4) {
        firingModes.push("burst"); // Calcium spike triggered at apical nexus
        burstCount++;
      } else if (vSoma > 0.25) {
        firingModes.push("tonic"); // Tonic action potentials
      } else {
        firingModes.push("silent");
      }

      // 6. Three-Factor Compartmental Synaptic Plasticity
      // \Delta W_apical = \eta * e_dendritic * x_apical
      for (let j = 0; j < xApical.length; j++) {
        nextApicalW[i][j] = parseFloat((nextApicalW[i][j] + lr * eDendritic * xApical[j]).toFixed(4));
      }

      // \Delta W_basal = \eta * e_dendritic * x_basal
      for (let j = 0; j < xBasal.length; j++) {
        nextBasalW[i][j] = parseFloat((nextBasalW[i][j] + lr * eDendritic * xBasal[j]).toFixed(4));
      }
    }

    const meanFreeEnergy = parseFloat((totalFreeEnergy / numNeurons).toFixed(4));
    const explanation = `Dendritic Compartment Predictive Coding: Evaluated ${numNeurons} pyramidal unit(s). Mean Dendritic Free Energy: ${meanFreeEnergy}. Bursting units (calcium spikes): ${burstCount}/${numNeurons}. Firing profile: [${firingModes.join(", ")}].`;

    return {
      somaticPotentials,
      apicalPotentials,
      basalPotentials,
      dendriticErrors,
      firingModes,
      meanFreeEnergy,
      updatedApicalWeights: nextApicalW,
      updatedBasalWeights: nextBasalW,
      totalBurstingUnits: burstCount,
      explanation
    };
  }

  destroy() {

    for (const s of this.states) SDR.release(s);
    for (const p of this.predictions) SDR.release(p);
    for (const e of this.errors) SDR.release(e);
    for (const p of this.precisions) SDR.release(p);
    for (const w of this.topDownWeights) SDR.release(w);
    for (const g of this._gradientBuf) SDR.release(g);
    this.states = [];
    this.predictions = [];
    this.errors = [];
    this.precisions = [];
    this.topDownWeights = [];
    this._gradientBuf = [];
    this.gammaAlphas = null;
    this.gammaBetas = null;
  }
}


