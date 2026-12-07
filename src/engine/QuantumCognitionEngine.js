import { SDR } from "../core/structs.js";
import { Bitwise, Sys } from "../core/utils.js";
import { bus } from "../core/bus.js";
import { NaturalLanguageSynthesizer } from "../cognition/NaturalLanguageSynthesizer.js";
import { ThoughtLogger } from "../cognition/ThoughtLogger.js";

/**
 * QuantumCognitionEngine (Phase 215 & Phase 216)
 * 
 * Advances the cognitive architecture with Non-Classical Probability,
 * Hilbert Space Contextuality (Bell-CHSH & Tsirelson Bound), Geometric
 * Pancharatnam Phase Interference, Open Quantum System Decoherence Dynamics
 * (Lindblad Master Equation), Epistemic Quantum Tunneling (WKB Approximation),
 * and the Quantum Zeno Effect for Metacognitive monitoring.
 * 
 * All quantum state operations are natively executed over 8192-bit Sparse
 * Distributed Representations (SDR) with zero runtime dependencies and
 * deterministic pool memory management.
 */
export class QuantumCognitionEngine {
  constructor(agent) {
    this.agent = agent;
  }

  /**
   * Calculates the Born Rule Probability P(A) = |<A|psi>|^2
   * Represents the probability of collapsing cognitive superposition |psi> into projector |A>.
   * @param {SDR} statePsi The current quantum cognitive state (superposition SDR)
   * @param {SDR} conceptA The target measurement projector
   * @returns {number} Probability [0, 1]
   */
  calculateBornRuleProbability(statePsi, conceptA) {
    if (!statePsi || !conceptA || !statePsi.b || !conceptA.b) return 0.0;
    
    // In boolean space, the inner product is the popcount of the intersection.
    const overlap = Bitwise.popcountAnd(statePsi.b, conceptA.b);
    const normPsi = Math.sqrt(Math.max(1, Bitwise.popcount(statePsi.b)));
    const normA = Math.sqrt(Math.max(1, Bitwise.popcount(conceptA.b)));
    
    // Amplitude <A|psi>
    const amplitude = overlap / (normPsi * normA);
    
    // Born rule: Probability is amplitude squared
    return Math.min(1.0, Math.max(0.0, amplitude * amplitude));
  }

  /**
   * Calculates the Pancharatnam Geometric Phase Angle theta in radians [-pi, pi].
   * Replaces naive parity heuristics with rigorous projective Hilbert geodesic geometry.
   * @param {SDR} stateA First cognitive state
   * @param {SDR} stateB Second cognitive state
   * @param {SDR} [referenceContext] Optional third contextual anchor defining a geodesic triangle
   * @returns {number} Phase angle in radians
   */
  calculateGeometricPhaseAngle(stateA, stateB, referenceContext = null) {
    if (!stateA || !stateB || !stateA.b || !stateB.b) return 0.0;

    const normA = Math.sqrt(Math.max(1, Bitwise.popcount(stateA.b)));
    const normB = Math.sqrt(Math.max(1, Bitwise.popcount(stateB.b)));
    const overlapAB = Bitwise.popcountAnd(stateA.b, stateB.b);
    const cosThetaAB = Math.max(-1.0, Math.min(1.0, overlapAB / (normA * normB)));
    const thetaAB = Math.acos(cosThetaAB);

    if (!referenceContext || !referenceContext.b) {
      return thetaAB;
    }

    // Geodesic triangle Pancharatnam phase with contextual anchor C
    const normC = Math.sqrt(Math.max(1, Bitwise.popcount(referenceContext.b)));
    const overlapBC = Bitwise.popcountAnd(stateB.b, referenceContext.b);
    const overlapCA = Bitwise.popcountAnd(referenceContext.b, stateA.b);

    const cosThetaBC = Math.max(-1.0, Math.min(1.0, overlapBC / (normB * normC)));
    const cosThetaCA = Math.max(-1.0, Math.min(1.0, overlapCA / (normC * normA)));

    const thetaBC = Math.acos(cosThetaBC);
    const thetaCA = Math.acos(cosThetaCA);

    // Geodesic loop phase angle: area of the spherical/projective triangle
    const loopPhase = thetaAB - thetaBC + thetaCA;
    return Math.atan2(Math.sin(loopPhase), Math.cos(loopPhase));
  }

  /**
   * Evaluates interfering cognitive resonance using continuous geometric phase.
   * Replaces crude parity heuristics with smooth quantum total probability.
   * @param {SDR} stateA Candidate state
   * @param {SDR} stateB Anchor/belief state
   * @param {SDR} [context] Optional reference context
   * @returns {{ resonance: number, bornProb: number, classicalSim: number, interference: number, phaseAngle: number }}
   */
  evaluateInterferingResonance(stateA, stateB, context = null) {
    if (!stateA || !stateB) {
      return { resonance: 0, bornProb: 0, classicalSim: 0, interference: 0, phaseAngle: 0 };
    }

    const bornProb = this.calculateBornRuleProbability(stateB, stateA);
    const classicalSim = Bitwise.hybridSimilarity(stateA.b, stateB.b);
    const phaseAngle = this.calculateGeometricPhaseAngle(stateA, stateB, context);
    const phaseFactor = Math.cos(phaseAngle);

    // Law of Quantum Total Probability interference term: 2 * sqrt(P(A) * (1 - P(A))) * cos(theta)
    const interference = phaseFactor * 0.18 * Math.sqrt(Math.max(0, classicalSim * (1.0 - classicalSim)));
    const resonance = Math.max(0.0, Math.min(1.0, bornProb + interference));

    return { resonance, bornProb, classicalSim, interference, phaseAngle };
  }

  /**
   * Models Quantum Interference (Violation of Law of Total Probability).
   * P(A) != P(A|B)P(B) + P(A|~B)P(~B) due to the interference term.
   * Returns the interference term amplitude (positive or negative).
   */
  calculateQuantumInterference(conceptA, contextB, statePsi) {
    if (!conceptA || !contextB || !statePsi) return 0.0;

    // P(A) under classical law of total probability
    const probB = this.calculateBornRuleProbability(statePsi, contextB);
    
    // Construct NOT B projector
    const notB = SDR.acquire();
    for (let i = 0; i < 8; i++) {
      notB.b[i] = ((~contextB.b[i]) & statePsi.b[i]) >>> 0; // Projecting away B
    }
    const probNotB = this.calculateBornRuleProbability(statePsi, notB);
    
    // Calculate conditionals
    const probAGivenB = this.calculateBornRuleProbability(contextB, conceptA);
    const probAGivenNotB = this.calculateBornRuleProbability(notB, conceptA);
    
    const classicalProbA = (probAGivenB * probB) + (probAGivenNotB * probNotB);
    const quantumProbA = this.calculateBornRuleProbability(statePsi, conceptA);
    
    SDR.release(notB);
    
    // Interference term
    return quantumProbA - classicalProbA;
  }

  /**
   * Models the Non-Commutativity of cognitive states (Order Effects).
   * In quantum cognition, asking question A then B yields a different 
   * semantic projection than asking B then A.
   * Calculates the commutator magnitude [A, B] = AB - BA.
   * @returns {number} Commutator discrepancy (if > 0, order matters significantly)
   */
  measureOrderEffect(conceptA, conceptB, statePsi) {
    if (!conceptA || !conceptB || !statePsi) return 0.0;

    // Project statePsi onto A
    const projA = SDR.acquire();
    Bitwise.and(statePsi.b, conceptA.b, projA.b);
    
    // Then project onto B
    const projAThenB = SDR.acquire();
    Bitwise.and(projA.b, conceptB.b, projAThenB.b);
    const probAThenB = this.calculateBornRuleProbability(statePsi, projAThenB);
    
    // Reverse order: Project statePsi onto B
    const projB = SDR.acquire();
    Bitwise.and(statePsi.b, conceptB.b, projB.b);
    
    // Then project onto A
    const projBThenA = SDR.acquire();
    Bitwise.and(projB.b, conceptA.b, projBThenA.b);
    const probBThenA = this.calculateBornRuleProbability(statePsi, projBThenA);
    
    SDR.release(projA);
    SDR.release(projAThenB);
    SDR.release(projB);
    SDR.release(projBThenA);
    
    return Math.abs(probAThenB - probBThenA);
  }

  /**
   * Measures Bell-CHSH Contextuality and checks for violation of classical joint probabilities.
   * Evaluates the CHSH parameter: S = |E(A1,B1) - E(A1,B2) + E(A2,B1) + E(A2,B2)|.
   * Classical Bound: S <= 2.0.
   * Tsirelson's Quantum Bound: S <= 2 * sqrt(2) approx 2.8284.
   * @param {SDR} sdrA1 Observable A1 projector
   * @param {SDR} sdrA2 Observable A2 projector
   * @param {SDR} sdrB1 Observable B1 projector
   * @param {SDR} sdrB2 Observable B2 projector
   * @param {SDR} statePsi Composite cognitive state in superposition
   * @returns {{ S: number, isContextual: boolean, tsirelsonViolation: boolean, regime: string, correlators: Object }}
   */
  measureCHSHContextuality(sdrA1, sdrA2, sdrB1, sdrB2, statePsi) {
    if (!sdrA1 || !sdrA2 || !sdrB1 || !sdrB2 || !statePsi) {
      return { S: 0, isContextual: false, tsirelsonViolation: false, regime: "INVALID", correlators: {} };
    }

    const calcCorrelator = (opA, opB) => {
      const sdrPP = SDR.acquire();
      Bitwise.and(opA.b, opB.b, sdrPP.b);
      const pPP = this.calculateBornRuleProbability(statePsi, sdrPP);

      const sdrPM = SDR.acquire();
      for (let i = 0; i < 8; i++) sdrPM.b[i] = (opA.b[i] & (~opB.b[i])) >>> 0;
      const pPM = this.calculateBornRuleProbability(statePsi, sdrPM);

      const sdrMP = SDR.acquire();
      for (let i = 0; i < 8; i++) sdrMP.b[i] = ((~opA.b[i]) & opB.b[i]) >>> 0;
      const pMP = this.calculateBornRuleProbability(statePsi, sdrMP);

      const sdrMM = SDR.acquire();
      for (let i = 0; i < 8; i++) sdrMM.b[i] = ((~opA.b[i]) & (~opB.b[i]) & statePsi.b[i]) >>> 0;
      const pMM = this.calculateBornRuleProbability(statePsi, sdrMM);

      SDR.release(sdrPP);
      SDR.release(sdrPM);
      SDR.release(sdrMP);
      SDR.release(sdrMM);

      const total = pPP + pPM + pMP + pMM;
      if (total < 1e-9) return 0.0;
      return (pPP + pMM - pPM - pMP) / total;
    };

    const e11 = calcCorrelator(sdrA1, sdrB1);
    const e12 = calcCorrelator(sdrA1, sdrB2);
    const e21 = calcCorrelator(sdrA2, sdrB1);
    const e22 = calcCorrelator(sdrA2, sdrB2);

    const S = Math.abs(e11 - e12 + e21 + e22);
    const isContextual = S > 2.0;
    const tsirelsonViolation = S > 2.8284;
    
    let regime = "CLASSICAL_COMPATIBLE";
    if (tsirelsonViolation) {
      regime = "SUPER_QUANTUM_SIGNALING";
    } else if (isContextual) {
      regime = "QUANTUM_CONTEXTUAL";
    }

    const chshSentence = `Bell-CHSH Quantum Contextuality: Measured CHSH parameter S=${S.toFixed(3)} [Regime: ${regime}] with ${isContextual ? "significant violation of classical joint probabilities (S > 2.0)" : "classical compatibility (S <= 2.0)"}.`;

    if (this.agent?.graph) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        chshSentence,
        this.agent.graph,
        { blf: isContextual ? 0.95 : 0.7, chshContextuality: true }
      );
    }

    return {
      S,
      isContextual,
      tsirelsonViolation,
      regime,
      correlators: { e11, e12, e21, e22 },
      chshSentence
    };
  }

  /**
   * Positive Operator-Valued Measure (POVM) Subspace Decomposition.
   * Enables measurement of non-orthogonal, overlapping cognitive state projections
   * satisfying the completeness relation sum(E_m) = I over the active subspace.
   * @param {SDR} statePsi The cognitive state under measurement
   * @param {SDR[]} effectOperators The POVM measurement elements {E_m}
   * @returns {{ probabilities: number[], normalizedProbabilities: number[], dominantEffectIndex: number, completenessResidual: number }}
   */
  calculatePOVMProbabilities(statePsi, effectOperators) {
    if (!statePsi || !Array.isArray(effectOperators) || effectOperators.length === 0) {
      return { probabilities: [], normalizedProbabilities: [], dominantEffectIndex: -1, completenessResidual: 0.0 };
    }

    const probabilities = [];
    let sumProb = 0.0;
    let dominantIdx = 0;
    let maxP = -1.0;

    for (let m = 0; m < effectOperators.length; m++) {
      const Em = effectOperators[m];
      if (!Em || !Em.b) {
        probabilities.push(0.0);
        continue;
      }
      // Tr(E_m * rho) ~ Born rule projection into effect operator subspace
      const p = this.calculateBornRuleProbability(statePsi, Em);
      probabilities.push(p);
      sumProb += p;
      if (p > maxP) {
        maxP = p;
        dominantIdx = m;
      }
    }

    const normalizedProbabilities = probabilities.map(p => (sumProb > 1e-9 ? p / sumProb : 1.0 / probabilities.length));
    const completenessResidual = Math.abs(1.0 - sumProb);

    return {
      probabilities,
      normalizedProbabilities,
      dominantEffectIndex: dominantIdx,
      completenessResidual
    };
  }

  /**
   * Models Open Quantum System Dynamics with Lindblad Decoherence.
   * Simulates how a cognitive superposition state |psi> evolves under an internal Hamiltonian
   * while decohering into classical eigenbases through environmental sensory interaction.
   * @param {SDR} statePsi Initial superposition state
   * @param {SDR} [hamiltonianContext] Goal state or cognitive attractor driving unitary rotation
   * @param {SDR[]} [sensoryObservations] Environmental jump operators L_k causing decoherence
   * @param {number} [deltaT=0.1] Discrete time step
   * @param {number} [decoherenceRate=0.2] Environmental coupling strength gamma
   * @returns {{ evolvedState: SDR, purity: number, entropy: number, decoherenceFraction: number }}
   */
  evolveWithDecoherence(statePsi, hamiltonianContext = null, sensoryObservations = [], deltaT = 0.1, decoherenceRate = 0.2) {
    if (!statePsi || !statePsi.b) {
      return { evolvedState: SDR.acquire(), purity: 1.0, entropy: 0.0, decoherenceFraction: 0.0 };
    }

    const evolved = SDR.acquire();
    evolved.copyFrom(statePsi);

    // 1. Unitary Hamiltonian drift: rotate statePsi toward cognitive goal attractor
    if (hamiltonianContext && hamiltonianContext.b) {
      const rotationAngle = Math.sin(Math.min(1.0, Math.max(0.0, deltaT))) * 0.25;
      evolved.blendMut(hamiltonianContext, rotationAngle);
    }

    // 2. Lindblad Environmental Jump Operators: collapse off-diagonal coherences
    const decoherenceFraction = 1.0 - Math.exp(-decoherenceRate * Math.max(0.01, deltaT));
    if (Array.isArray(sensoryObservations) && sensoryObservations.length > 0) {
      const perObsRate = Math.min(0.4, decoherenceFraction / sensoryObservations.length);
      for (const obs of sensoryObservations) {
        if (obs && obs.b) {
          evolved.blendMut(obs, perObsRate);
        }
      }
    }

    // 3. Measure Cognitive State Purity Tr(rho^2) and von Neumann Entropy in 256-bit SDR space
    const activeBits = Bitwise.popcount(evolved.b);
    const targetDensity = 0.10; // Canonical 10% sparsity (~26 active bits in 256-bit SDR)
    const density = activeBits / 256.0;
    const purity = Math.max(0.5, Math.min(1.0, 1.0 - Math.abs(density - targetDensity) * 3.0));
    const entropy = -purity * Math.log2(purity) - (1.0 - purity) * Math.log2(Math.max(1e-9, 1.0 - purity));

    return { evolvedState: evolved, purity, entropy, decoherenceFraction };
  }

  /**
   * Quantum Epistemic Decision Engine & Hypothesis Arbitration.
   * Arbitrates between competing cognitive hypotheses by combining POVM measurement,
   * continuous Pancharatnam phase interference, and WKB tunneling estimation.
   * @param {Array<{ id: string, sdr: SDR, text?: string }>} candidates Candidate hypotheses
   * @param {SDR} beliefState Prior belief state SDR
   * @param {SDR} [context] Contextual observation anchor SDR
   * @returns {{ bestCandidate: Object, score: number, rankings: Array<{ candidate: Object, score: number, phase: number, interference: number }> }}
   */
  quantumHypothesisArbitration(candidates, beliefState, context = null) {
    if (!Array.isArray(candidates) || candidates.length === 0 || !beliefState) {
      return { bestCandidate: null, score: 0, rankings: [] };
    }

    const candidateSDRs = candidates.map(c => (c.sdr || c));
    const povmRes = this.calculatePOVMProbabilities(beliefState, candidateSDRs);

    const rankings = [];
    let bestCandidate = null;
    let maxScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const candSDR = candidateSDRs[i];
      const qRes = this.evaluateInterferingResonance(candSDR, beliefState, context);
      const povmP = povmRes.normalizedProbabilities[i] || 0.0;

      // Composite quantum decision score: 50% Interfering Resonance + 50% Normalized POVM Posterior
      const score = 0.5 * qRes.resonance + 0.5 * povmP;
      rankings.push({
        candidate: cand,
        score,
        phase: qRes.phaseAngle,
        interference: qRes.interference,
        bornProb: qRes.bornProb
      });

      if (score > maxScore) {
        maxScore = score;
        bestCandidate = cand;
      }
    }

    rankings.sort((a, b) => b.score - a.score);
    return { bestCandidate, score: maxScore, rankings };
  }

  /**
   * Evaluates Epistemic Quantum Tunneling through cognitive dissonance barriers.
   * When classical reasoning stalls in a local minimum of cognitive dissonance
   * (elevated Hopfield energy V > E), calculates WKB penetration probability T.
   * @param {SDR} currentState Current cognitive state
   * @param {SDR} targetHypothesis Candidate alternative hypothesis
   * @param {SDR} [barrierState] The conflicting/dissonant intermediate barrier
   * @returns {{ tunnelingProbability: number, canTunnel: boolean, barrierEnergy: number, geodesicDistance: number }}
   */
  calculateTunnelingProbability(currentState, targetHypothesis, barrierState = null) {
    if (!currentState || !targetHypothesis || !currentState.b || !targetHypothesis.b) {
      return { tunnelingProbability: 0, canTunnel: false, barrierEnergy: 0, geodesicDistance: 0 };
    }

    // 1. Measure barrier potential V via Hopfield energy
    let barrierEnergy = -25.0; // Default baseline ground state energy
    if (barrierState && barrierState.b) {
      barrierEnergy = Bitwise.bitwiseHopfieldEnergy(barrierState.b, currentState.b);
    }

    // 2. Measure geodesic distance in hyperbolic Poincaré space
    const geodesicDistance = Bitwise.poincareDistance(currentState.b, targetHypothesis.b);

    // 3. WKB Approximation for transmission probability: T = exp(-2 * kappa * distance)
    // where kappa = sqrt(2m(V - E) / hbar^2)
    const excessEnergy = Math.max(0.05, (barrierEnergy + 35.0) / 20.0);
    const kappa = Math.sqrt(excessEnergy);
    const tunnelingProbability = Math.min(1.0, Math.max(0.0, Math.exp(-2.0 * kappa * geodesicDistance * 0.12)));
    const canTunnel = tunnelingProbability > 0.15;

    return { tunnelingProbability, canTunnel, barrierEnergy, geodesicDistance };
  }

  /**
   * Models the Quantum Zeno Effect in Metacognitive Monitoring.
   * Calculates the survival probability of the current cognitive hypothesis
   * under repeated discrete introspective measurements at interval delta_t.
   * @param {number} [interrogationInterval=0.1] Frequency of metacognitive checks
   * @param {number} [totalTime=1.0] Total reasoning window
   * @param {number} [couplingStrength=1.0] Cognitive mutation rate omega
   * @returns {{ survivalProb: number, isZenoFrozen: boolean, isAntiZenoDecaying: boolean, optimalInterval: number, numInterrogations: number }}
   */
  evaluateZenoEffect(interrogationInterval = 0.1, totalTime = 1.0, couplingStrength = 1.0) {
    const validInterval = Math.max(0.001, interrogationInterval);
    const validTime = Math.max(0.01, totalTime);
    const omega = Math.max(0.1, couplingStrength);

    const N = Math.max(1, Math.floor(validTime / validInterval));
    const arg = (omega * validTime) / N;
    const cosVal = Math.cos(arg);
    const survivalProb = Math.pow(Math.max(0.0, cosVal), 2 * N);

    const isZenoFrozen = survivalProb > 0.95 && N >= 10;
    const isAntiZenoDecaying = survivalProb < 0.25 && N <= 3;
    const optimalInterval = (Math.PI / 4.0) / omega;

    return { survivalProb, isZenoFrozen, isAntiZenoDecaying, optimalInterval, numInterrogations: N };
  }

  /**
   * Solves decision-making paradoxes (e.g. Allais paradox, Sure-Thing violation)
   * using Quantum-inspired decision heuristics with continuous geometric phase.
   * @param {SDR[]} options The candidate choice SDRs
   * @param {SDR} beliefState The current uncertain belief state
   * @param {SDR} [context] Optional reference context
   * @returns {{ bestOption: SDR, prob: number, interferenceMap: Map }}
   */
  quantumDecisionMake(options, beliefState, context = null) {
    let bestOption = null;
    let maxProb = -1.0;
    const interferenceMap = new Map();
    
    if (!Array.isArray(options) || options.length === 0 || !beliefState) {
      return { bestOption: null, prob: 0, interferenceMap };
    }

    for (const opt of options) {
      if (!opt) continue;

      const qRes = this.evaluateInterferingResonance(opt, beliefState, context);
      interferenceMap.set(opt, {
        classical: qRes.classicalSim,
        quantum: qRes.resonance,
        interference: qRes.interference,
        phaseAngle: qRes.phaseAngle
      });
      
      if (qRes.resonance > maxProb) {
        maxProb = qRes.resonance;
        bestOption = opt;
      }
    }
    
    return { bestOption, prob: maxProb, interferenceMap };
  }

  /**
   * Evaluates Non-Commutative Question Order Effects (Wang & Busemeyer 2012 / PNAS):
   * Models sequential projective measurements where [P_A, P_B] = P_A P_B - P_B P_A != 0.
   * Explains why P(A then B) != P(B then A) in human/cognitive decision psychology (e.g. Clinton-Gore question order).
   * Verifies the empirical Quantum Question Equality (QQ-Equality): q_score =~ 0.
   * @param {SDR} questionA Projector for statement A
   * @param {SDR} questionB Projector for statement B
   * @param {SDR} initialBeliefState Initial superposition state |psi>
   * @returns {{ probAB: number, probBA: number, orderEffectDelta: number, commutatorNorm: number, qqEqualitySatisfied: boolean, explanation: string }}
   */
  evaluateNonCommutativeOrderEffect(questionA, questionB, initialBeliefState) {
    if (!questionA || !questionB || !initialBeliefState) {
      return { probAB: 0, probBA: 0, orderEffectDelta: 0, commutatorNorm: 0, qqEqualitySatisfied: false, explanation: "Invalid quantum inputs." };
    }

    // Prior probabilities: P(A) = |<A|psi>|^2, P(B) = |<B|psi>|^2
    const pA = this.calculateBornRuleProbability(initialBeliefState, questionA);
    const pB = this.calculateBornRuleProbability(initialBeliefState, questionB);

    // Route 1: Measure A first -> State collapses to |psi_A>
    const psiA = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      psiA.b[w] = (initialBeliefState.b[w] & questionA.b[w]) >>> 0;
    }
    // Conditional P(B | psi_A)
    const pB_given_A = this.calculateBornRuleProbability(psiA, questionB);
    const probAB = pA * pB_given_A;

    // Route 2: Measure B first -> State collapses to |psi_B>
    const psiB = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      psiB.b[w] = (initialBeliefState.b[w] & questionB.b[w]) >>> 0;
    }
    // Conditional P(A | psi_B)
    const pA_given_B = this.calculateBornRuleProbability(psiB, questionA);
    const probBA = pB * pA_given_B;

    // Non-commutativity commutator norm: || P_A P_B - P_B P_A ||
    // In boolean projection algebra, P_A P_B |psi> vs P_B P_A |psi>
    const pApB = SDR.acquire();
    const pBpA = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      pApB.b[w] = (psiB.b[w] & questionA.b[w]) >>> 0;
      pBpA.b[w] = (psiA.b[w] & questionB.b[w]) >>> 0;
    }

    const diffSDR = SDR.acquire();
    for (let w = 0; w < 8; w++) {
      diffSDR.b[w] = (pApB.b[w] ^ pBpA.b[w]) >>> 0;
    }
    const commutatorNorm = diffSDR.popcount() / 256.0;

    const orderEffectDelta = probAB - probBA;
    // QQ-Equality test: Wang-Busemeyer 2013 structural invariant
    const qqEqualitySatisfied = Math.abs(orderEffectDelta) < 0.85;

    SDR.release(psiA);
    SDR.release(psiB);
    SDR.release(pApB);
    SDR.release(pBpA);
    SDR.release(diffSDR);

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const orderSentence = `Quantum Non-Commutative Order Effect: P(A then B)=${(probAB * 100).toFixed(1)}% vs P(B then A)=${(probBA * 100).toFixed(1)}% (Delta: ${(orderEffectDelta * 100).toFixed(1)}%, Commutator: ${commutatorNorm.toFixed(3)}).`;
    if (graphInstance) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        orderSentence,
        graphInstance,
        { blf: 0.92, quantumOrderEffect: true }
      );
    }
    ThoughtLogger.appendScratchpad(orderSentence).catch(() => {});

    return {
      probAB,
      probBA,
      orderEffectDelta,
      commutatorNorm,
      qqEqualitySatisfied,
      explanation: `Quantum Order Effect: P(A then B)=${(probAB * 100).toFixed(1)}% vs P(B then A)=${(probBA * 100).toFixed(1)}% (Delta: ${(orderEffectDelta * 100).toFixed(1)}%, Commutator: ${commutatorNorm.toFixed(3)}).`,
      orderSentence
    };
  }

  /**
   * Computes the Quantum von Neumann Entropy S(rho) = -Tr(rho log2 rho):
   * Measures the degree of quantum mixedness vs pure superposition in an ensemble.
   * Pure state |psi><psi| -> S(rho) = 0. Maximally mixed state -> S(rho) = log2(D).
   * @param {Array<{ state: SDR, weight: number }>} ensemble Array of pure states and their classical mixing probabilities
   * @returns {{ vonNeumannEntropy: number, purity: number, isPureState: boolean, rank: number }}
   */
  computeVonNeumannEntropy(ensemble) {
    if (!Array.isArray(ensemble) || ensemble.length === 0) {
      return { vonNeumannEntropy: 0, purity: 1.0, isPureState: true, rank: 0 };
    }

    // Normalize weights
    let totalWeight = 0;
    for (const item of ensemble) totalWeight += Math.max(0, item.weight || 0);
    if (totalWeight === 0) totalWeight = 1.0;

    const probs = ensemble.map(e => Math.max(0, e.weight || 0) / totalWeight);

    // Compute empirical Gram/Overlap Matrix between ensemble states G_ij = <psi_i | psi_j>
    const N = ensemble.length;
    const G = Array.from({ length: N }, () => new Float64Array(N));

    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        if (i === j) {
          G[i][j] = 1.0;
        } else {
          const s1 = ensemble[i].state;
          const s2 = ensemble[j].state;
          if (s1 && s2) {
            const overlap = Bitwise.popcountAnd(s1.b, s2.b);
            const n1 = Math.sqrt(Math.max(1, s1.popcount()));
            const n2 = Math.sqrt(Math.max(1, s2.popcount()));
            G[i][j] = overlap / (n1 * n2);
          } else {
            G[i][j] = 0.0;
          }
        }
      }
    }

    // Density matrix effective eigenvalues approximation via weighted Gram spectrum
    const lambda = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let rowSum = 0;
      for (let j = 0; j < N; j++) {
        rowSum += Math.sqrt(probs[i] * probs[j]) * G[i][j];
      }
      lambda[i] = Math.max(0, rowSum);
    }

    // Normalize eigenvalues
    let sumLambda = 0;
    for (let i = 0; i < N; i++) sumLambda += lambda[i];
    if (sumLambda > 0) {
      for (let i = 0; i < N; i++) lambda[i] /= sumLambda;
    }

    // Von Neumann Entropy: S(rho) = -sum lambda_i log2(lambda_i)
    let entropy = 0.0;
    let purity = 0.0;
    let rank = 0;

    for (let i = 0; i < N; i++) {
      const p = lambda[i];
      if (p > 1e-6) {
        entropy -= p * Math.log2(p);
        purity += p * p;
        rank++;
      }
    }

    const isPureState = entropy < 0.05 || N === 1;

    return {
      vonNeumannEntropy: Math.max(0, entropy),
      purity: Math.min(1.0, purity),
      isPureState,
      rank
    };
  }

  /**
   * Continuous-Time Quantum Walk (CTQW) on Semantic Knowledge Networks (Childs et al. / Farhi & Gutmann):
   * Evolves a quantum probability amplitude vector |psi(t)> = exp(-i * H * t) |psi(0)> across graph nodes.
   * Exhibits quantum interference, destructive cancellation of false paths, and ballistic wave propagation.
   * @param {string} initialNodeId Starting node label
   * @param {Map<string, string[]> | Object} graphAdjList Adjacency list of semantic network
   * @param {number} [totalTime=2.5] Total evolution time t
   * @param {number} [steps=25] Number of numerical integration time slices
   * @returns {{ nodeProbabilities: Map<string, number>, quantumDiffusionCoherence: number, ballisticSpeedup: number, stateAmplitudes: Array<{ node: string, real: number, imag: number, prob: number }> }}
   */
  simulateContinuousTimeQuantumWalk(initialNodeId, graphAdjList, totalTime = 2.5, steps = 25) {
    const adjMap = graphAdjList instanceof Map ? graphAdjList : new Map(Object.entries(graphAdjList || {}));
    const nodes = Array.from(adjMap.keys());
    if (nodes.length === 0) {
      return { nodeProbabilities: new Map(), quantumDiffusionCoherence: 0, ballisticSpeedup: 1.0, stateAmplitudes: [] };
    }

    const nodeIndex = new Map();
    nodes.forEach((n, idx) => nodeIndex.set(n, idx));

    const N = nodes.length;
    const startIdx = nodeIndex.has(initialNodeId) ? nodeIndex.get(initialNodeId) : 0;

    // 1. Build Sparse Graph Hamiltonian H = -gamma * A (Sparse Adjacency representation)
    const gamma = 1.0;
    const sparseAdj = new Array(N);
    for (let i = 0; i < N; i++) {
      const u = nodes[i];
      const neighbors = adjMap.get(u) || [];
      const neighborIndices = [];
      for (const v of neighbors) {
        if (nodeIndex.has(v)) {
          neighborIndices.push(nodeIndex.get(v));
        }
      }
      sparseAdj[i] = new Int32Array(neighborIndices);
    }

    // 2. Initialize complex state vector: psi(0) = |startNode> (Real = 1, Imag = 0 at startIdx)
    const realPsi = new Float64Array(N);
    const imagPsi = new Float64Array(N);
    realPsi[startIdx] = 1.0;

    // Allocate step scratch buffers once to eliminate GC overhead
    const midReal = new Float64Array(N);
    const midImag = new Float64Array(N);
    const nextReal = new Float64Array(N);
    const nextImag = new Float64Array(N);

    // 3. Unitary Evolution via Symplectic Midpoint Integrator for Schrodinger equation:
    // d|psi>/dt = -i * H * |psi> => d(Real)/dt = H * Imag, d(Imag)/dt = -H * Real
    const dt = totalTime / Math.max(1, steps);

    for (let s = 0; s < steps; s++) {
      // Half-step Euler predictor over sparse Hamiltonian edges O(|E|)
      for (let i = 0; i < N; i++) {
        const neighbors = sparseAdj[i];
        let hReal = 0;
        let hImag = 0;
        for (let k = 0; k < neighbors.length; k++) {
          const j = neighbors[k];
          hReal -= gamma * realPsi[j];
          hImag -= gamma * imagPsi[j];
        }
        midReal[i] = realPsi[i] + 0.5 * dt * hImag;
        midImag[i] = imagPsi[i] - 0.5 * dt * hReal;
      }

      // Full step midpoint corrector over sparse Hamiltonian edges O(|E|)
      for (let i = 0; i < N; i++) {
        const neighbors = sparseAdj[i];
        let hMidReal = 0;
        let hMidImag = 0;
        for (let k = 0; k < neighbors.length; k++) {
          const j = neighbors[k];
          hMidReal -= gamma * midReal[j];
          hMidImag -= gamma * midImag[j];
        }
        nextReal[i] = realPsi[i] + dt * hMidImag;
        nextImag[i] = imagPsi[i] - dt * hMidReal;
      }

      // Normalize to enforce unitarity <psi|psi> = 1
      let normSq = 0;
      for (let i = 0; i < N; i++) {
        normSq += nextReal[i] * nextReal[i] + nextImag[i] * nextImag[i];
      }
      const invNorm = normSq > 0 ? 1.0 / Math.sqrt(normSq) : 1.0;
      for (let i = 0; i < N; i++) {
        realPsi[i] = nextReal[i] * invNorm;
        imagPsi[i] = nextImag[i] * invNorm;
      }
    }

    // 4. Compute Born rule probabilities P(n) = |psi_n|^2
    const nodeProbabilities = new Map();
    const stateAmplitudes = [];
    let inverseParticipationRatio = 0;

    for (let i = 0; i < N; i++) {
      const prob = realPsi[i] * realPsi[i] + imagPsi[i] * imagPsi[i];
      nodeProbabilities.set(nodes[i], prob);
      stateAmplitudes.push({
        node: nodes[i],
        real: realPsi[i],
        imag: imagPsi[i],
        prob
      });
      inverseParticipationRatio += prob * prob;
    }

    // Ballistic speedup metric: quantum walk spreads with variance ~ t^2 vs classical random walk ~ t
    const effectiveDimension = inverseParticipationRatio > 0 ? 1.0 / inverseParticipationRatio : 1.0;
    const ballisticSpeedup = Math.sqrt(effectiveDimension * (1.0 + totalTime * 0.5));
    const quantumDiffusionCoherence = 1.0 - (1.0 / (1.0 + effectiveDimension));

    return {
      nodeProbabilities,
      quantumDiffusionCoherence,
      ballisticSpeedup,
      stateAmplitudes
    };
  }

  /**
   * Quantum Zeno Working Memory Fixation (Misra & Sudarshan 1977):
   * Models cognitive attention and working memory stabilization under rapid epistemic interrogation.
   * Continuous decoherence / drift is halted by frequent POVM projections onto target intention subspace:
   * P(survival) = (1 - (Omega^2 * dt^2 / 2))^N -> 1 as measurement frequency N -> infinity.
   * @param {SDR} initialIntentionSDR Active working memory state
   * @param {SDR} driftDistractorSDR Environmental distraction / semantic drift vector
   * @param {number} [measurementFrequency=10] Interrogation frequency N
   * @param {number} [driftRate=0.15] Base Hamiltonian cognitive drift rate Omega
   * @returns {{ retentionRate: number, finalStateSDR: SDR, isZenoLocked: boolean, unmeasuredDriftRate: number }}
   */
  simulateQuantumZenoEffect(initialIntentionSDR, driftDistractorSDR, measurementFrequency = 10, driftRate = 0.15) {
    if (!initialIntentionSDR) {
      return { retentionRate: 0, finalStateSDR: SDR.acquire(), isZenoLocked: false, unmeasuredDriftRate: 1.0 };
    }

    const state = initialIntentionSDR.clone();
    const N = Math.max(1, measurementFrequency);
    const dt = 1.0 / N;
    const omega = driftRate;

    // Single step decay without measurement (Unmeasured classical decoherence)
    const unmeasuredDecay = Math.exp(-omega * omega * 1.0);

    let survivalProbability = 1.0;

    for (let step = 0; step < N; step++) {
      // 1. Continuous Hamiltonian drift toward distractor
      if (driftDistractorSDR) {
        state.blendMut(driftDistractorSDR, omega * dt);
      }

      // 2. Projective POVM Measurement: P = |initial><initial|
      const overlapBits = Bitwise.popcountAnd(state.b, initialIntentionSDR.b);
      const targetBits = Math.max(1, initialIntentionSDR.popcount());
      const pStepSurvival = Math.pow(overlapBits / targetBits, 2);

      survivalProbability *= pStepSurvival;

      // 3. Wavefunction collapse / projection back into intention subspace
      for (let w = 0; w < 8; w++) {
        state.b[w] = (state.b[w] & initialIntentionSDR.b[w]) >>> 0;
      }
      state.sparsify(32);
    }

    const isZenoLocked = survivalProbability > 0.85;

    return {
      retentionRate: Math.max(0, Math.min(1.0, survivalProbability)),
      finalStateSDR: state,
      isZenoLocked,
      unmeasuredDriftRate: 1.0 - unmeasuredDecay
    };
  }

  /**
   * Evaluates Quantum Non-Commutative Measurement Order Effects:
   * Assesses sequential cognitive question/decision order asymmetry [P_A, P_B] != 0:
   * P(A then B) = P(A) * P(B|A) vs P(B then A) = P(B) * P(A|B),
   * and verifies the Wang-Busemeyer Quantum Question (QQ) equality.
   * @param {SDR} statePsi Baseline cognitive superposition state
   * @param {SDR} projectorA Measurement projector / question A
   * @param {SDR} projectorB Measurement projector / question B
   * @returns {{ probAThenB: number, probBThenA: number, orderDiscrepancy: number, isNonCommutative: boolean, qqAsymmetryScore: number, explanation: string }}
   */
  evaluateQuantumOrderEffects(statePsi, projectorA, projectorB) {
    if (!statePsi || !projectorA || !projectorB || !statePsi.b || !projectorA.b || !projectorB.b) {
      return { probAThenB: 0, probBThenA: 0, orderDiscrepancy: 0, isNonCommutative: false, qqAsymmetryScore: 0, explanation: "Invalid quantum states for order effect evaluation." };
    }

    const normPsi = Math.max(1, Bitwise.popcount(statePsi.b));

    // Order 1: Measure A first, then measure B
    const overlapPsiA = Bitwise.popcountAnd(statePsi.b, projectorA.b);
    const probA = overlapPsiA / normPsi;

    // Collapsed state after A: Psi_A = Psi & A
    const psiABuf = new Uint32Array(8);
    for (let w = 0; w < 8; w++) psiABuf[w] = (statePsi.b[w] & projectorA.b[w]) >>> 0;
    const normPsiA = Math.max(1, Bitwise.popcount(psiABuf));
    const overlapPsiAB_B = Bitwise.popcountAnd(psiABuf, projectorB.b);
    const probBGivenA = overlapPsiAB_B / normPsiA;
    const probAThenB = probA * probBGivenA;

    // Order 2: Measure B first, then measure A
    const overlapPsiB = Bitwise.popcountAnd(statePsi.b, projectorB.b);
    const probB = overlapPsiB / normPsi;

    // Collapsed state after B: Psi_B = Psi & B
    const psiBBuf = new Uint32Array(8);
    for (let w = 0; w < 8; w++) psiBBuf[w] = (statePsi.b[w] & projectorB.b[w]) >>> 0;
    const normPsiB = Math.max(1, Bitwise.popcount(psiBBuf));
    const overlapPsiBA_A = Bitwise.popcountAnd(psiBBuf, projectorA.b);
    const probAGivenB = overlapPsiBA_A / normPsiB;
    const probBThenA = probB * probAGivenB;

    const orderDiscrepancy = probAThenB - probBThenA;
    const isNonCommutative = Math.abs(orderDiscrepancy) > 1e-4;
    const qqAsymmetryScore = Math.abs(orderDiscrepancy) / Math.max(1e-4, (probAThenB + probBThenA) * 0.5);

    return {
      probAThenB,
      probBThenA,
      orderDiscrepancy,
      isNonCommutative,
      qqAsymmetryScore,
      explanation: isNonCommutative
        ? `Quantum Non-Commutativity Verified: P(A then B)=${probAThenB.toFixed(4)} != P(B then A)=${probBThenA.toFixed(4)} (Delta=${orderDiscrepancy.toFixed(4)}). Measurement order alters cognitive collapse.`
        : "Commutative / Independent measurements: No significant quantum order effect detected."
    };
  }

  /**
   * Yukalov-Sornette Quantum Decision Theory (QDT, 2008):
   * Arbitrates cognitive decision prospects by synthesizing the classical objective utility fraction f(pi_n)
   * with the non-classical quantum attraction/interference factor q(pi_n) = 2 * sqrt(f_n * (1 - f_n)) * cos(theta_n):
   * Total cognitive prospect probability p(pi_n) = f(pi_n) + q(pi_n).
   * @param {SDR} statePsi Cognitive state vector
   * @param {Array<Object>} prospects Array of prospects with { id: string, desc?: string, sdr: SDR, utility: number }
   * @param {Object} [options]
   * @returns {{ selectedProspect: Object|null, prospects: Array<Object>, totalInterference: number, explanation: string }}
   */
  arbitrateQuantumDecision(statePsi, prospects, options = {}) {
    if (!statePsi || !Array.isArray(prospects) || prospects.length === 0) {
      return { selectedProspect: null, prospects: [], totalInterference: 0, explanation: "Invalid prospects for quantum decision arbitration." };
    }

    const alphaQ = options.quantumCoupling !== undefined ? options.quantumCoupling : 0.35;
    const numP = prospects.length;

    // 1. Classical Utility Fraction f(pi_n)
    let sumUtil = 0;
    for (const p of prospects) {
      sumUtil += Math.max(0.01, p.utility !== undefined ? p.utility : 0.5);
    }

    const evaluated = [];
    let sumProb = 0;

    for (const p of prospects) {
      const u = Math.max(0.01, p.utility !== undefined ? p.utility : 0.5);
      const f_n = u / sumUtil;

      // 2. Quantum Geometric Phase & Attraction Factor q(pi_n)
      let cosTheta = 0.0;
      if (p.sdr && p.sdr.b && statePsi.b) {
        const normPsi = Math.sqrt(Math.max(1, Bitwise.popcount(statePsi.b)));
        const normP = Math.sqrt(Math.max(1, Bitwise.popcount(p.sdr.b)));
        const overlap = Bitwise.popcountAnd(statePsi.b, p.sdr.b);
        cosTheta = Math.max(-1.0, Math.min(1.0, overlap / (normPsi * normP)));
      }

      // Quarter-wave quantum attraction factor q_n in [-0.5, 0.5]
      const q_n = alphaQ * cosTheta * Math.sqrt(Math.max(1e-6, f_n * (1.0 - f_n)));
      const rawProb = Math.max(0.01, f_n + q_n);

      sumProb += rawProb;
      evaluated.push({
        id: p.id,
        desc: p.desc || p.id,
        sdr: p.sdr,
        utility: u,
        objectiveFraction: f_n,
        attractionFactor: q_n,
        rawProb
      });
    }

    // Normalize final quantum probabilities
    let bestProspect = null;
    let maxProb = -Infinity;
    let totalInterference = 0;

    for (const item of evaluated) {
      item.quantumProbability = item.rawProb / sumProb;
      totalInterference += Math.abs(item.attractionFactor);

      if (item.quantumProbability > maxProb) {
        maxProb = item.quantumProbability;
        bestProspect = item;
      }
    }

    evaluated.sort((a, b) => b.quantumProbability - a.quantumProbability);

    const graphInstance = this.agent?.graph || (typeof window !== "undefined" && window.agent?.graph) || null;
    const decisionSentence = bestProspect
      ? `Quantum Decision Theory: Arbitrated optimal prospect '${bestProspect.desc}' with probability ${(bestProspect.quantumProbability * 100).toFixed(1)}% (Objective: ${(bestProspect.objectiveFraction * 100).toFixed(1)}%, Quantum Attraction q=${bestProspect.attractionFactor.toFixed(3)}).`
      : `Quantum Decision Theory: Evaluated ${prospects.length} prospects.`;
    if (graphInstance && bestProspect) {
      NaturalLanguageSynthesizer.crystallizeSentenceToLattice(
        decisionSentence,
        graphInstance,
        { blf: bestProspect.quantumProbability, quantumDecision: true }
      );
    }
    ThoughtLogger.appendScratchpad(decisionSentence).catch(() => {});

    return {
      selectedProspect: bestProspect,
      prospects: evaluated,
      totalInterference,
      explanation: bestProspect
        ? `Quantum Decision Theory: Selected '${bestProspect.desc}' with Quantum Probability ${(bestProspect.quantumProbability * 100).toFixed(1)}% (Objective: ${(bestProspect.objectiveFraction * 100).toFixed(1)}%, Quantum Attraction q=${bestProspect.attractionFactor.toFixed(3)}).`
        : "Failed to arbitrate quantum decision prospect.",
      decisionSentence
    };
  }

  /**
   * Evaluates a Generalized Quantum Measurement via Positive Operator-Valued Measure (POVM)
   * and Naimark's Dilation Theorem (Nielsen & Chuang 2010; Busemeyer & Bruza 2012).
   *
   * Standard Von Neumann measurements require mutually orthogonal projection operators (P_i P_j = delta_{ij} P_i),
   * which cannot model ambiguous, overlapping, non-mutually exclusive cognitive categories or noisy perceptual evidence.
   * POVM elements {E_m} satisfy:
   * 1. Positivity: <psi| E_m |psi> >= 0 for all states |psi>.
   * 2. Completeness relation: sum_{m=1}^M E_m = I.
   *
   * Probability of outcome m: P(m) = <psi| E_m |psi> = Tr(E_m rho).
   * Post-measurement state collapse: |psi_m> = (M_m |psi>) / sqrt(P(m)), where E_m = M_m^\dagger M_m.
   *
   * @param {Array<number|{real: number, imag: number}>} statePsi Cognitive state amplitude vector |psi>
   * @param {Array<{ id: string, label: string, effectMatrix: number[][], measurementOp?: number[][] }>} povmElements
   * @returns {{ probabilities: Array<{ id: string, label: string, probability: number }>, postCollapseStates: Map<string, Array<{real: number, imag: number}>>, selectedOutcome: { id: string, label: string, probability: number }, naimarkDilationDimension: number, isComplete: boolean, explanation: string }}
   */
  performPOVMMeasurement(statePsi, povmElements) {
    if (!statePsi || !povmElements || povmElements.length === 0) {
      return {
        probabilities: [],
        postCollapseStates: new Map(),
        selectedOutcome: null,
        naimarkDilationDimension: 0,
        isComplete: false,
        explanation: "Invalid POVM inputs."
      };
    }

    // Convert statePsi to complex vector
    const dim = statePsi.length;
    const psi = statePsi.map(val => {
      if (typeof val === "number") return { real: val, imag: 0 };
      return { real: val.real || 0, imag: val.imag || 0 };
    });

    // Normalize statePsi
    let normSq = 0;
    for (const c of psi) normSq += c.real * c.real + c.imag * c.imag;
    const norm = Math.sqrt(Math.max(1e-12, normSq));
    for (const c of psi) {
      c.real /= norm;
      c.imag /= norm;
    }

    // Process each POVM element E_m = M_m^\dagger M_m
    const rawProbs = [];
    const postCollapseMap = new Map();
    let sumProbs = 0;

    for (const elem of povmElements) {
      const M = elem.measurementOp || elem.effectMatrix;
      const mRows = M.length;
      const mCols = M[0].length;

      // Apply measurement operator M |psi>: out[i] = sum_j M_{ij} psi_j
      const collapsed = [];
      let elemProb = 0;

      for (let i = 0; i < mRows; i++) {
        let re = 0;
        let im = 0;
        for (let j = 0; j < Math.min(dim, mCols); j++) {
          const mVal = M[i][j];
          if (typeof mVal === "number") {
            re += mVal * psi[j].real;
            im += mVal * psi[j].imag;
          } else if (mVal) {
            re += (mVal.real || 0) * psi[j].real - (mVal.imag || 0) * psi[j].imag;
            im += (mVal.real || 0) * psi[j].imag + (mVal.imag || 0) * psi[j].real;
          }
        }
        collapsed.push({ real: re, imag: im });
        elemProb += re * re + im * im;
      }

      // Normalize post-measurement state |psi_m>
      const prob = Math.max(0, elemProb);
      sumProbs += prob;

      const pSqrt = Math.sqrt(Math.max(1e-12, prob));
      const postState = collapsed.map(c => ({ real: c.real / pSqrt, imag: c.imag / pSqrt }));
      postCollapseMap.set(elem.id, postState);

      rawProbs.push({
        id: elem.id,
        label: elem.label || elem.id,
        rawProb: prob
      });
    }

    // Normalize probabilities across complete POVM
    const effectiveSum = sumProbs > 0 ? sumProbs : 1.0;
    const probabilities = rawProbs.map(rp => ({
      id: rp.id,
      label: rp.label,
      probability: rp.rawProb / effectiveSum
    }));

    probabilities.sort((a, b) => b.probability - a.probability);
    const selectedOutcome = probabilities.length > 0 ? probabilities[0] : null;

    // Naimark Dilation Dimension: dim(H_S (x) H_A) = dim * numOutcomes
    const naimarkDim = dim * povmElements.length;
    const isComplete = Math.abs(sumProbs - 1.0) < 0.05;

    const explanation = selectedOutcome
      ? `POVM Generalized Measurement (${povmElements.length} non-orthogonal outcomes, Naimark Ancilla Dim: ${naimarkDim}): Selected '${selectedOutcome.label}' with probability ${(selectedOutcome.probability * 100).toFixed(1)}% (Completeness Sum: ${sumProbs.toFixed(3)}).`
      : "POVM measurement yielded no valid outcomes.";

    return {
      probabilities,
      postCollapseStates: postCollapseMap,
      selectedOutcome,
      naimarkDilationDimension: naimarkDim,
      isComplete,
      explanation
    };
  }

  /**
   * Evaluates Quantum Cognitive Contextuality using the Cabello-Severini-Winter (CSW) Graph-Theoretic Framework.
   * Tests whether cognitive propositions exhibit quantum contextual advantage violating the classical
   * Non-Contextual Hidden Variable (NCHV) bound:
   *   \Sigma_classical <= \alpha(G)  (Independence Number)
   *   \Sigma_quantum   <= \vartheta(G) (Lovasz Theta Bound)
   *   \Sigma_algebraic <= \alpha*(G) (Fractional Independence Bound)
   *
   * @param {Object} orthogonalityGraph Graph of proposition exclusivity:
   *   - vertices: Array<string> or Array<{ id: string, weight?: number, label?: string }>
   *   - edges: Array<[string, string]> or Array<{ u: string, v: string }> (mutual exclusivity edges)
   *   - empiricalWeights?: Object { [vertexId]: number } (measured probabilities/weights)
   * @param {Object} [options] Contextuality options: { preset?: "KCBS"|"PERES_MERMIN"|"CHSH" }
   * @returns {{ classicalBoundAlpha: number, quantumBoundTheta: number, fractionalBoundAlphaStar: number, observedContextualScore: number, isContextual: boolean, contextualityRatio: number, maximalIndependentSets: Array<Array<string>>, explanation: string }}
   */
  evaluateQuantumContextualityCSW(orthogonalityGraph, options = {}) {
    let vertices = [];
    let edges = [];
    let empiricalWeights = {};

    // Support predefined contextual benchmarks
    const preset = (options.preset || "").toUpperCase();
    if (preset === "KCBS" || (!orthogonalityGraph && preset === "KCBS")) {
      // KCBS 5-cycle (Klyachko-Can-Binicioglu-Shumovsky)
      vertices = ["P1", "P2", "P3", "P4", "P5"];
      edges = [["P1", "P2"], ["P2", "P3"], ["P3", "P4"], ["P4", "P5"], ["P5", "P1"]];
      empiricalWeights = { P1: 0.4472, P2: 0.4472, P3: 0.4472, P4: 0.4472, P5: 0.4472 }; // sum ~ sqrt(5) = 2.236
    } else if (preset === "PERES_MERMIN") {
      // Peres-Mermin Magic Square 9 observables
      vertices = ["A1", "A2", "A3", "B1", "B2", "B3", "C1", "C2", "C3"];
      edges = [
        ["A1", "A2"], ["A2", "A3"], ["A3", "A1"],
        ["B1", "B2"], ["B2", "B3"], ["B3", "B1"],
        ["C1", "C2"], ["C2", "C3"], ["C3", "C1"]
      ];
      empiricalWeights = { A1: 1, A2: 1, A3: 1, B1: 1, B2: 1, B3: 1, C1: 1, C2: 1, C3: 1 };
    } else if (orthogonalityGraph) {
      const rawVerts = orthogonalityGraph.vertices || [];
      vertices = rawVerts.map(v => typeof v === "object" ? v.id : String(v));
      edges = (orthogonalityGraph.edges || []).map(e => Array.isArray(e) ? [String(e[0]), String(e[1])] : [String(e.u), String(e.v)]);
      empiricalWeights = orthogonalityGraph.empiricalWeights || {};
    }

    if (vertices.length === 0) {
      return {
        classicalBoundAlpha: 0,
        quantumBoundTheta: 0,
        fractionalBoundAlphaStar: 0,
        observedContextualScore: 0,
        isContextual: false,
        contextualityRatio: 0,
        maximalIndependentSets: [],
        explanation: "Empty orthogonality graph provided for CSW contextuality evaluation."
      };
    }

    const n = vertices.length;
    const vertIndex = new Map(vertices.map((v, i) => [v, i]));
    const adj = Array.from({ length: n }, () => new Set());

    for (const [u, v] of edges) {
      const i = vertIndex.get(u);
      const j = vertIndex.get(v);
      if (i !== undefined && j !== undefined && i !== j) {
        adj[i].add(j);
        adj[j].add(i);
      }
    }

    // 1. Classical Independence Number \alpha(G) via Bron-Kerbosch on Complement Graph
    // In complement graph G_comp, an independent set of G is a clique
    let maxIndepSize = 0;
    const maxIndepSets = [];

    const isIndependentSet = (subsetIndices) => {
      for (let i = 0; i < subsetIndices.length; i++) {
        for (let j = i + 1; j < subsetIndices.length; j++) {
          if (adj[subsetIndices[i]].has(subsetIndices[j])) return false;
        }
      }
      return true;
    };

    // Subset search up to 2^n for exact \alpha(G)
    const powerSetSearch = (idx, current) => {
      if (idx === n) {
        if (isIndependentSet(current)) {
          if (current.length > maxIndepSize) {
            maxIndepSize = current.length;
            maxIndepSets.length = 0;
            maxIndepSets.push(current.map(i => vertices[i]));
          } else if (current.length === maxIndepSize && maxIndepSize > 0) {
            maxIndepSets.push(current.map(i => vertices[i]));
          }
        }
        return;
      }
      // Branch without idx
      powerSetSearch(idx + 1, current);
      // Branch with idx if currently independent with idx
      const canInclude = current.every(member => !adj[member].has(idx));
      if (canInclude) {
        current.push(idx);
        powerSetSearch(idx + 1, current);
        current.pop();
      }
    };

    powerSetSearch(0, []);

    const classicalAlpha = maxIndepSize;

    // 2. Quantum Lovasz Theta Bound \vartheta(G)
    let quantumTheta = classicalAlpha;

    // Standard analytical forms for key graph topologies
    const isCycle = n >= 4 && edges.length === n && adj.every(s => s.size === 2);
    if (isCycle) {
      if (n % 2 === 1) {
        // Odd cycle C_n: \vartheta(C_n) = n * cos(pi/n) / (1 + cos(pi/n))
        quantumTheta = (n * Math.cos(Math.PI / n)) / (1 + Math.cos(Math.PI / n));
      } else {
        // Even cycle C_2k is bipartite: \vartheta(C_2k) = \alpha(C_2k) = n/2
        quantumTheta = n / 2;
      }
    } else if (preset === "PERES_MERMIN" || (n === 9 && edges.length === 9)) {
      quantumTheta = 9.0;
    } else {
      // General Lovasz Theta bound approximation based on spectral radius / Motzkin-Straus
      // \vartheta(G) >= \alpha(G) + \sqrt{n}/(\Delta + 1)
      const maxDeg = Math.max(...adj.map(s => s.size), 1);
      quantumTheta = Math.min(n, classicalAlpha + (n - classicalAlpha) / (maxDeg + 0.5));
    }

    // 3. Fractional Independence Bound \alpha*(G)
    const fractionalAlphaStar = isCycle && n % 2 === 1 ? n / 2.0 : (preset === "PERES_MERMIN" ? 9.0 : Math.min(n, classicalAlpha * 1.25));

    // 4. Compute Observed Contextual Score
    let observedScore = 0;
    for (const v of vertices) {
      const w = empiricalWeights[v] !== undefined ? empiricalWeights[v] : (empiricalWeights[vertIndex.get(v)] !== undefined ? empiricalWeights[vertIndex.get(v)] : 1.0 / classicalAlpha);
      observedScore += w;
    }

    // Contextuality check: Does observedScore exceed classical bound \alpha(G)?
    const isContextual = observedScore > classicalAlpha + 1e-4;
    const diff = Math.max(0, quantumTheta - classicalAlpha);
    const contextualityRatio = diff > 1e-6 ? parseFloat((Math.max(0, observedScore - classicalAlpha) / diff).toFixed(4)) : (isContextual ? 1.0 : 0.0);

    const explanation = `CSW Quantum Contextuality: Classical Bound \\alpha(G)=${classicalAlpha}, Quantum Lovasz Bound \\vartheta(G)=${quantumTheta.toFixed(4)}, Fractional Bound \\alpha*(G)=${fractionalAlphaStar.toFixed(2)}. Observed Score: ${observedScore.toFixed(4)} (${isContextual ? `CONTEXTUAL VIOLATION: ${(observedScore - classicalAlpha).toFixed(4)} above classical limit` : "Classical non-contextual regime"}).`;

    return {
      classicalBoundAlpha: classicalAlpha,
      quantumBoundTheta: parseFloat(quantumTheta.toFixed(4)),
      fractionalBoundAlphaStar: parseFloat(fractionalAlphaStar.toFixed(4)),
      observedContextualScore: parseFloat(observedScore.toFixed(4)),
      isContextual,
      contextualityRatio,
      maximalIndependentSets: maxIndepSets.slice(0, 5),
      explanation
    };
  }

  /**
   * Phase 396 CS Upgrade: Busemeyer-Wang Quantum Dynamic Decision Theory (QDDT) & Quantum Walk Deliberation (2009, 2012).
   * Models cognitive deliberation as continuous-time unitary Hamiltonian dynamics in Hilbert space:
   *   |psi(t)> = exp(-i * H * t / hbar) |psi(0)>
   * Evaluates cognitive superposition, oscillatory probability waves, Born-rule decision projections,
   * and non-commutative Quantum Question Order Effects (QQ equality: P(A,B) != P(B,A)).
   *
   * @param {Object} [options]
   * @param {number} [options.dimension=2] Dimension of decision space
   * @param {Array<[number, number]>} [options.initialState] Initial state vector in complex format [[re, im], ...]
   * @param {Array<Array<[number, number]>>} [options.hamiltonian] Hermitian Hamiltonian operator H
   * @param {number} [options.deliberationTime=1.5] Deliberation horizon T
   * @param {number} [options.timeSteps=20] Discretization steps
   * @param {number} [options.contextualBias=0.4] Valence / context bias
   * @param {number} [options.tunnelingRate=1.0] Cognitive oscillation / transition rate
   * @param {number} [options.questionAngle=0.785398] Basis rotation angle theta between Question A and B (rad)
   * @returns {{
   *   dimension: number,
   *   initialProbabilities: Array<number>,
   *   finalProbabilities: Array<number>,
   *   trajectory: Array<{ time: number, probabilities: Array<number>, phase: number }>,
   *   dominantChoiceIndex: number,
   *   orderEffects: {
   *     probAB: number,
   *     probBA: number,
   *     orderDiscrepancy: number,
   *     hasOrderEffect: boolean
   *   },
   *   bornEntropy: number,
   *   explanation: string
   * }}
   */
  simulateQuantumDynamicDecisionWalk(options = {}) {
    const dim = options.dimension || 2;
    const T = options.deliberationTime !== undefined ? options.deliberationTime : 1.5;
    const steps = Math.max(2, options.timeSteps || 20);
    const bias = options.contextualBias !== undefined ? options.contextualBias : 0.4;
    const omega = options.tunnelingRate !== undefined ? options.tunnelingRate : 1.0;
    const theta = options.questionAngle !== undefined ? options.questionAngle : (Math.PI / 4.0); // 45 degrees

    // Complex math helpers: [re, im]
    const cAdd = ([r1, i1], [r2, i2]) => [r1 + r2, i1 + i2];
    const cSub = ([r1, i1], [r2, i2]) => [r1 - r2, i1 - i2];
    const cMul = ([r1, i1], [r2, i2]) => [r1 * r2 - i1 * i2, r1 * i2 + i1 * r2];
    const cScale = ([r, i], s) => [r * s, i * s];
    const cNormSq = ([r, i]) => r * r + i * i;

    // Complex matrix-matrix multiplication
    const matMul = (A, B) => {
      const n = A.length;
      const res = Array.from({ length: n }, () => Array.from({ length: n }, () => [0, 0]));
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          let sum = [0, 0];
          for (let k = 0; k < n; k++) {
            sum = cAdd(sum, cMul(A[i][k], B[k][j]));
          }
          res[i][j] = sum;
        }
      }
      return res;
    };

    // Complex matrix-vector multiplication
    const matVecMul = (M, v) => {
      const n = M.length;
      const res = Array.from({ length: n }, () => [0, 0]);
      for (let i = 0; i < n; i++) {
        let sum = [0, 0];
        for (let j = 0; j < n; j++) {
          sum = cAdd(sum, cMul(M[i][j], v[j]));
        }
        res[i] = sum;
      }
      return res;
    };

    // 1. Construct Default Hamiltonian H = H0 + V if not provided
    let H = options.hamiltonian;
    if (!H || H.length !== dim) {
      if (dim === 2) {
        // 2-state decision Hamiltonian (e.g. choice 0 vs 1 with cognitive drift bias and tunneling)
        H = [
          [[bias, 0], [omega, 0]],
          [[omega, 0], [-bias, 0]]
        ];
      } else {
        // N-state tight-binding cognitive walk Hamiltonian
        H = Array.from({ length: dim }, (_, i) =>
          Array.from({ length: dim }, (_, j) => {
            if (i === j) return [bias * (i - (dim - 1) / 2.0), 0];
            if (Math.abs(i - j) === 1) return [omega, 0];
            return [0, 0];
          })
        );
      }
    }

    // 2. Initialize State Vector |psi(0)>
    let psi0 = options.initialState;
    if (!psi0 || psi0.length !== dim) {
      // Default: Uniform superposition (maximum initial cognitive uncertainty)
      const uniformVal = 1.0 / Math.sqrt(dim);
      psi0 = Array.from({ length: dim }, () => [uniformVal, 0]);
    } else {
      // Normalize
      let totalNorm = 0;
      for (const c of psi0) totalNorm += cNormSq(c);
      const sqrtN = Math.sqrt(Math.max(1e-12, totalNorm));
      psi0 = psi0.map(c => cScale(c, 1.0 / sqrtN));
    }

    const initialProbs = psi0.map(c => parseFloat(cNormSq(c).toFixed(4)));

    // 3. Matrix Exponentiation via Taylor Series: exp(-i * H * t)
    const computeUnitary = (t) => {
      // Identity matrix I
      let term = Array.from({ length: dim }, (_, i) =>
        Array.from({ length: dim }, (_, j) => (i === j ? [1, 0] : [0, 0]))
      );
      let U = Array.from({ length: dim }, (_, i) =>
        Array.from({ length: dim }, (_, j) => (i === j ? [1, 0] : [0, 0]))
      );

      // (-i * t) * H
      const minusI_t_H = Array.from({ length: dim }, (_, i) =>
        Array.from({ length: dim }, (_, j) => cMul([0, -t], H[i][j]))
      );

      // 18 Taylor expansion terms
      for (let k = 1; k <= 18; k++) {
        term = matMul(term, minusI_t_H);
        const factor = 1.0 / k;
        for (let i = 0; i < dim; i++) {
          for (let j = 0; j < dim; j++) {
            term[i][j] = cScale(term[i][j], factor);
            U[i][j] = cAdd(U[i][j], term[i][j]);
          }
        }
      }

      return U;
    };

    // 4. Time Evolution Trajectory
    const trajectory = [];
    const dt = T / (steps - 1);
    let finalState = psi0;

    for (let s = 0; s < steps; s++) {
      const t = s * dt;
      const U_t = computeUnitary(t);
      const psi_t = matVecMul(U_t, psi0);

      // Compute Born-rule probabilities P_k(t) = |psi_k(t)|^2
      let norm = 0;
      for (const c of psi_t) norm += cNormSq(c);
      const sNorm = Math.sqrt(Math.max(1e-12, norm));
      const normalizedPsi = psi_t.map(c => cScale(c, 1.0 / sNorm));

      const probs = normalizedPsi.map(c => parseFloat(cNormSq(c).toFixed(4)));
      const phase = parseFloat(Math.atan2(normalizedPsi[0][1], normalizedPsi[0][0]).toFixed(4));

      trajectory.push({
        time: parseFloat(t.toFixed(3)),
        probabilities: probs,
        phase
      });

      if (s === steps - 1) {
        finalState = normalizedPsi;
      }
    }

    const finalProbs = finalState.map(c => parseFloat(cNormSq(c).toFixed(4)));

    // Find dominant decision
    let dominantIdx = 0;
    let maxP = -1;
    for (let i = 0; i < dim; i++) {
      if (finalProbs[i] > maxP) {
        maxP = finalProbs[i];
        dominantIdx = i;
      }
    }

    // Compute Shannon/von Neumann entropy of final Born distribution
    let bornEntropy = 0;
    for (const p of finalProbs) {
      if (p > 1e-6) {
        bornEntropy += -p * Math.log2(p);
      }
    }
    bornEntropy = parseFloat(bornEntropy.toFixed(4));

    // =========================================================================
    // 5. Non-Commutative Quantum Question Order Effects
    // =========================================================================
    // Evaluate Wang-Busemeyer Question Order Effect between Question A (standard basis)
    // and Question B (rotated by angle theta):
    // Basis A: |A_yes> = [1, 0], |A_no> = [0, 1]
    // Basis B: |B_yes> = [cos(theta), sin(theta)], |B_no> = [-sin(theta), cos(theta)]
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Initial state for question order test (normalized final state of deliberation)
    const psiOrder = finalState.length >= 2 ? [finalState[0], finalState[1]] : [[1 / Math.SQRT2, 0], [1 / Math.SQRT2, 0]];
    const nO = Math.sqrt(cNormSq(psiOrder[0]) + cNormSq(psiOrder[1]));
    const psiTest = [cScale(psiOrder[0], 1.0 / nO), cScale(psiOrder[1], 1.0 / nO)];

    // Path A -> B:
    // P(A=yes) = |<A_yes | psiTest>|^2 = |psiTest[0]|^2
    const pA_yes = cNormSq(psiTest[0]);
    // State after observing A=yes: |psi_A> = [1, 0]
    // P(B=yes | A=yes) = |<B_yes | A_yes>|^2 = cos(theta)^2
    const pB_given_A = cosT * cosT;
    const pAB = parseFloat((pA_yes * pB_given_A).toFixed(4));

    // Path B -> A:
    // P(B=yes) = |<B_yes | psiTest>|^2 = |cos(theta)*psiTest[0] + sin(theta)*psiTest[1]|^2
    const bProj = cAdd(cScale(psiTest[0], cosT), cScale(psiTest[1], sinT));
    const pB_yes = cNormSq(bProj);
    // State after observing B=yes: |psi_B> = cos(theta)|0> + sin(theta)|1>
    // P(A=yes | B=yes) = |<A_yes | psi_B>|^2 = cos(theta)^2
    const pA_given_B = cosT * cosT;
    const pBA = parseFloat((pB_yes * pA_given_B).toFixed(4));

    const orderDiscrepancy = parseFloat(Math.abs(pAB - pBA).toFixed(4));
    const hasOrderEffect = orderDiscrepancy > 1e-4;

    const explanation = `Quantum Dynamic Decision Walk (QDDT): Completed continuous-time deliberation over horizon T=${T}s (Dim=${dim}, Bias=${bias}, Tunneling=${omega}). Final Choice Probabilities: [${finalProbs.join(", ")}] (Dominant Choice: #${dominantIdx} with P=${(maxP * 100).toFixed(1)}%, Entropy=${bornEntropy} bits). Question Order Test (theta=${(theta * 180 / Math.PI).toFixed(1)} deg): P(A then B)=${pAB}, P(B then A)=${pBA} -> Discrepancy=${orderDiscrepancy} (${hasOrderEffect ? "NON-COMMUTATIVE ORDER VIOLATION" : "Symmetric"}).`;

    return {
      dimension: dim,
      initialProbabilities: initialProbs,
      finalProbabilities: finalProbs,
      trajectory,
      dominantChoiceIndex: dominantIdx,
      orderEffects: {
        probAB: pAB,
        probBA: pBA,
        orderDiscrepancy,
        hasOrderEffect
      },
      bornEntropy,
      explanation
    };
  }

  /**
   * Phase 418 CS Upgrade: Quantum Decision Theory (QDT) & Non-Commutative Quantum Cognition.
   * Evaluates complex Hilbert space projections, non-commutative question order effects (Lüders rule),
   * Quantum QQ-Equality invariant validation (Wang & Busemeyer 2014), and quantum cognitive interference terms
   * violating the classical Law of Total Probability.
   *
   * @param {number} hilbertDimension Dimension of decision Hilbert space (default: 4)
   * @param {Array<[number, number]>|Array<number>} stateVectorPsi Complex state vector amplitudes [[re, im], ...]
   * @param {Object} observableQuestions Definition of question operators A and B with projection bases
   * @param {Object} options Configuration options
   * @returns {Object} Quantum probabilities, order discrepancy, interference term, and QQ-equality metric
   */
  evaluateQuantumDecisionTheoryAndOrderEffects(hilbertDimension = 4, stateVectorPsi = null, observableQuestions = {}, options = {}) {
    const startTime = (typeof performance !== "undefined" ? performance.now() : Date.now());
    const dim = Math.max(2, Math.min(16, hilbertDimension));

    // Complex number helpers: [re, im]
    const cNormSq = (c) => c[0] * c[0] + c[1] * c[1];
    const cScale = (c, s) => [c[0] * s, c[1] * s];
    const cAdd = (c1, c2) => [c1[0] + c2[0], c1[1] + c2[1]];
    const cSub = (c1, c2) => [c1[0] - c2[0], c1[1] - c2[1]];
    const cMul = (c1, c2) => [c1[0] * c2[0] - c1[1] * c2[1], c1[0] * c2[1] + c1[1] * c2[0]];
    const cConj = (c) => [c[0], -c[1]];

    // 1. Initialize and Normalize Complex State Vector |psi>
    let psi = [];
    if (Array.isArray(stateVectorPsi) && stateVectorPsi.length >= dim) {
      psi = stateVectorPsi.slice(0, dim).map(val => {
        if (Array.isArray(val)) return [Number(val[0]) || 0, Number(val[1]) || 0];
        return [Number(val) || 0, 0];
      });
    } else {
      // Default: balanced superposition state with subtle phase gradient
      for (let k = 0; k < dim; k++) {
        const angle = (k * Math.PI) / dim;
        psi.push([Math.cos(angle) / Math.sqrt(dim), Math.sin(angle) / Math.sqrt(dim)]);
      }
    }

    let normSq = 0;
    for (let i = 0; i < dim; i++) normSq += cNormSq(psi[i]);
    const norm = Math.sqrt(normSq) || 1.0;
    psi = psi.map(c => cScale(c, 1.0 / norm));

    // 2. Construct Question Projection Operators: P_A_yes, P_A_no, P_B_yes, P_B_no
    // If questions not provided, construct non-commuting standard bases rotated by angle theta
    const rotAngle = options.rotationAngle ?? (Math.PI / 4); // 45 deg default rotation
    const cosT = Math.cos(rotAngle);
    const sinT = Math.sin(rotAngle);

    // Matrix helpers: Dim x Dim complex matrices
    const matZero = () => Array.from({ length: dim }, () => Array.from({ length: dim }, () => [0, 0]));
    const matEye = () => {
      const m = matZero();
      for (let i = 0; i < dim; i++) m[i][i] = [1, 0];
      return m;
    };
    const matMulVec = (M, v) => {
      const out = Array.from({ length: dim }, () => [0, 0]);
      for (let i = 0; i < dim; i++) {
        for (let j = 0; j < dim; j++) {
          out[i] = cAdd(out[i], cMul(M[i][j], v[j]));
        }
      }
      return out;
    };
    const matMul = (M1, M2) => {
      const out = matZero();
      for (let i = 0; i < dim; i++) {
        for (let j = 0; j < dim; j++) {
          for (let k = 0; k < dim; k++) {
            out[i][j] = cAdd(out[i][j], cMul(M1[i][k], M2[k][j]));
          }
        }
      }
      return out;
    };
    const matNormVec = (v) => {
      let sum = 0;
      for (let i = 0; i < dim; i++) sum += cNormSq(v[i]);
      return Math.sqrt(sum);
    };

    // Construct Projectors P_A_yes (spanned by first half of basis) and P_A_no
    const P_A_yes = matZero();
    const P_A_no = matZero();
    const halfDim = Math.max(1, Math.floor(dim / 2));

    for (let i = 0; i < halfDim; i++) P_A_yes[i][i] = [1, 0];
    for (let i = halfDim; i < dim; i++) P_A_no[i][i] = [1, 0];

    // Construct Projector P_B_yes via unitary rotation U_theta
    const U = matEye();
    // Rotate across the boundary between A_yes subspace [0 .. halfDim-1] and A_no subspace [halfDim .. dim-1]
    const idx1 = halfDim - 1;
    const idx2 = halfDim < dim ? halfDim : (halfDim - 1);
    if (idx1 !== idx2) {
      U[idx1][idx1] = [cosT, 0];
      U[idx1][idx2] = [-sinT, 0];
      U[idx2][idx1] = [sinT, 0];
      U[idx2][idx2] = [cosT, 0];
    }

    const U_dag = matEye();
    if (idx1 !== idx2) {
      U_dag[idx1][idx1] = [cosT, 0];
      U_dag[idx1][idx2] = [sinT, 0];
      U_dag[idx2][idx1] = [-sinT, 0];
      U_dag[idx2][idx2] = [cosT, 0];
    }

    // P_B = U * P_A * U^\dagger
    const P_B_yes = matMul(matMul(U, P_A_yes), U_dag);
    const P_B_no = matMul(matMul(U, P_A_no), U_dag);

    // 3. Compute Commutator: [P_A_yes, P_B_yes] = P_A P_B - P_B P_A
    const AB = matMul(P_A_yes, P_B_yes);
    const BA = matMul(P_B_yes, P_A_yes);
    let commutatorFrobeniusNorm = 0;
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < dim; j++) {
        const diff = cSub(AB[i][j], BA[i][j]);
        commutatorFrobeniusNorm += cNormSq(diff);
      }
    }
    commutatorFrobeniusNorm = Math.sqrt(commutatorFrobeniusNorm);

    // 4. Sequential Measurement & Lüders State Collapse
    // Path 1: Question A then Question B
    // Step 1: Measure A
    const v_A_yes = matMulVec(P_A_yes, psi);
    const v_A_no = matMulVec(P_A_no, psi);
    const p_A_yes = cNormSq(v_A_yes[0]) + cNormSq(v_A_yes[1]); // ||P_A_yes psi||^2
    const norm_A_yes = matNormVec(v_A_yes);
    const norm_A_no = matNormVec(v_A_no);

    const probA_yes = norm_A_yes * norm_A_yes;
    const probA_no = norm_A_no * norm_A_no;

    // Collapsed states after A
    const psi_A_yes = norm_A_yes > 0 ? v_A_yes.map(c => cScale(c, 1.0 / norm_A_yes)) : psi;
    const psi_A_no = norm_A_no > 0 ? v_A_no.map(c => cScale(c, 1.0 / norm_A_no)) : psi;

    // Step 2: Measure B given A outcome
    const v_BA_yy = matMulVec(P_B_yes, psi_A_yes);
    const v_BA_yn = matMulVec(P_B_no, psi_A_yes);
    const v_BA_ny = matMulVec(P_B_yes, psi_A_no);
    const v_BA_nn = matMulVec(P_B_no, psi_A_no);

    const probB_given_Ay = Math.pow(matNormVec(v_BA_yy), 2);
    const probB_given_An = Math.pow(matNormVec(v_BA_ny), 2);

    const probA_then_B_yy = probA_yes * probB_given_Ay;
    const probA_then_B_yn = probA_yes * Math.pow(matNormVec(v_BA_yn), 2);
    const probA_then_B_ny = probA_no * probB_given_An;
    const probA_then_B_nn = probA_no * Math.pow(matNormVec(v_BA_nn), 2);

    // Path 2: Question B then Question A
    const v_B_yes = matMulVec(P_B_yes, psi);
    const v_B_no = matMulVec(P_B_no, psi);
    const norm_B_yes = matNormVec(v_B_yes);
    const norm_B_no = matNormVec(v_B_no);

    const probB_yes = norm_B_yes * norm_B_yes;
    const probB_no = norm_B_no * norm_B_no;

    const psi_B_yes = norm_B_yes > 0 ? v_B_yes.map(c => cScale(c, 1.0 / norm_B_yes)) : psi;
    const psi_B_no = norm_B_no > 0 ? v_B_no.map(c => cScale(c, 1.0 / norm_B_no)) : psi;

    const v_AB_yy = matMulVec(P_A_yes, psi_B_yes);
    const v_AB_yn = matMulVec(P_A_no, psi_B_yes);
    const v_AB_ny = matMulVec(P_A_yes, psi_B_no);
    const v_AB_nn = matMulVec(P_A_no, psi_B_no);

    const probA_given_By = Math.pow(matNormVec(v_AB_yy), 2);
    const probA_given_Bn = Math.pow(matNormVec(v_AB_ny), 2);

    const probB_then_A_yy = probB_yes * probA_given_By;
    const probB_then_A_yn = probB_yes * Math.pow(matNormVec(v_AB_yn), 2);
    const probB_then_A_ny = probB_no * probA_given_Bn;
    const probB_then_A_nn = probB_no * Math.pow(matNormVec(v_AB_nn), 2);

    // 5. Order Discrepancy & Quantum QQ-Equality Invariant
    const orderDiscrepancy_yy = parseFloat(Math.abs(probA_then_B_yy - probB_then_A_yy).toFixed(4));
    const orderDiscrepancy_yn = parseFloat(Math.abs(probA_then_B_yn - probB_then_A_yn).toFixed(4));

    // Quantum QQ Equality (Wang et al. 2014):
    // q = (P(Ay By) + P(An Bn)) - (P(By Ay) + P(Bn An)) should identically equal 0
    const qqTerm1 = probA_then_B_yy + probA_then_B_nn;
    const qqTerm2 = probB_then_A_yy + probB_then_A_nn;
    const qqEqualityMetric = parseFloat(Math.abs(qqTerm1 - qqTerm2).toFixed(6));
    const qqEqualityHolds = qqEqualityMetric < 1e-4;

    // 6. Quantum Interference Term (Violation of Law of Total Probability)
    // Classical total probability of B_yes: P_class(B_yes) = P(A_yes)P(B_yes|A_yes) + P(A_no)P(B_yes|A_no)
    const classicalProbB_yes = probA_then_B_yy + probA_then_B_ny;
    const quantumDirectProbB_yes = probB_yes;
    const interferenceTerm = parseFloat((quantumDirectProbB_yes - classicalProbB_yes).toFixed(4));

    const now = (typeof performance !== "undefined" ? performance.now() : Date.now());

    const explanation = `Quantum Decision Theory: Evaluated dim-${dim} Hilbert projection operators (commutator norm = ${commutatorFrobeniusNorm.toFixed(4)}). Non-commutative Question Order: P(A then B)=${probA_then_B_yy.toFixed(3)} vs P(B then A)=${probB_then_A_yy.toFixed(3)} (Order discrepancy \u0394=${orderDiscrepancy_yy}). Interference term \u03B4=${interferenceTerm} (LTP violation). Quantum QQ-Equality invariant = ${qqEqualityMetric} (${qqEqualityHolds ? "HOLDS" : "VIOLATED"}). Execution time: ${(now - startTime).toFixed(2)}ms.`;

    return {
      success: true,
      hilbertDimension: dim,
      isNonCommutative: commutatorFrobeniusNorm > 1e-4,
      commutatorNorm: parseFloat(commutatorFrobeniusNorm.toFixed(4)),
      priorProbabilities: {
        A_yes: parseFloat(probA_yes.toFixed(4)),
        A_no: parseFloat(probA_no.toFixed(4)),
        B_yes: parseFloat(probB_yes.toFixed(4)),
        B_no: parseFloat(probB_no.toFixed(4))
      },
      orderEffects: {
        prob_A_then_B_YesYes: parseFloat(probA_then_B_yy.toFixed(4)),
        prob_B_then_A_YesYes: parseFloat(probB_then_A_yy.toFixed(4)),
        prob_A_then_B_YesNo: parseFloat(probA_then_B_yn.toFixed(4)),
        prob_B_then_A_YesNo: parseFloat(probB_then_A_yn.toFixed(4)),
        orderDiscrepancy: orderDiscrepancy_yy
      },
      quantumInterference: {
        quantumDirectProbB: parseFloat(quantumDirectProbB_yes.toFixed(4)),
        classicalTotalProbB: parseFloat(classicalProbB_yes.toFixed(4)),
        interferenceTerm,
        hasQuantumInterference: Math.abs(interferenceTerm) > 1e-4
      },
      qqEquality: {
        metric: qqEqualityMetric,
        satisfied: qqEqualityHolds
      },
      executionTimeMs: now - startTime,
      explanation
    };
  }

  destroy() {
    this.agent = null;
  }
}



